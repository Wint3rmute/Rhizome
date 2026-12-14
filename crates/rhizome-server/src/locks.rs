//! Per-project edit locks (proposal 0004, server half).
//!
//! One editor per project at a time: the first client to edit a project holds
//! its lock, everyone else reads and follows. Locks live only in server
//! memory — a restart frees every project — and the UI is never trusted, so
//! the write paths (0004.2) enforce them server-side.
//!
//! A lock is a short lease plus an idle timer:
//!
//! * **Lease** (`LEASE_DURATION`): renewed by the holder's heartbeats while
//!   its tab is open. A crashed tab stops heartbeating, so the project frees
//!   itself when the lease runs out.
//! * **Idle release** (`IDLE_TIMEOUT`): the lock also frees after a minute
//!   without edits, so an abandoned tab does not block the project. Heartbeats
//!   renew the lease but never touch the idle timer — only real edits do
//!   (0004.2), which is what makes an abandoned-yet-open tab let go.
//!
//! The holder is a session, not a username (proposal 0007): a
//! [`Holder`](crate::locks::Holder) pairs the id that tells holders apart — a
//! browser session plus its tab, or one MCP session — with the display name
//! everyone else is shown. Two tabs of one person, or a person and their agent,
//! therefore hold locks separately, and renaming yourself no longer strands a
//! lock you hold. There is no override — a stuck lock clears itself.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use crate::accounts::Actor;

/// How long one acquisition or heartbeat holds a project.
pub const LEASE_DURATION: Duration = Duration::from_secs(15);

/// No edits for this long frees a project, even while heartbeats arrive.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// Who holds (or asks for) a lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Holder {
    /// Tells holders apart: `<session>#<tab>` for a browser tab, `mcp#…` for
    /// an MCP session. Never shown to other clients.
    pub id: String,
    /// The name shown to everyone else: the display name chosen in the
    /// browser or of the account, and for MCP clients `AI` (folder mode) or
    /// the token owner's name with the client's (`Ada via claude-code`).
    pub name: String,
    /// The account behind the holder, in database mode; saves are credited
    /// to it.
    pub actor: Option<Actor>,
}

impl Holder {
    /// A holder without an account, as folder mode has them.
    #[must_use]
    pub fn new(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            actor: None,
        }
    }

    /// Whether the holder is an MCP session, i.e. an AI agent, rather than a
    /// browser tab: its id is `mcp` or starts with `mcp#`. Browser ids start
    /// with a hex session id, so they never match.
    #[must_use]
    pub fn is_mcp(&self) -> bool {
        self.id == "mcp" || self.id.starts_with("mcp#")
    }
}

/// One held project lock.
#[derive(Debug, Clone)]
struct Lock {
    /// Who holds the project.
    holder: Holder,
    /// Names this hold: from the moment the project was taken until it was
    /// let go. Saves record it, so one editing session reads as one entry in
    /// the project's history.
    hold: String,
    /// When the lease runs out without a heartbeat.
    lease_expires: Instant,
    /// When the holder last edited (acquiring counts as an edit).
    last_edit: Instant,
}

impl Lock {
    /// Whether the lock still blocks other users at `now`.
    fn live(&self, now: Instant) -> bool {
        now < self.lease_expires && now.saturating_duration_since(self.last_edit) < IDLE_TIMEOUT
    }
}

/// The instant a lease taken at `now` runs out, falling back to `now`
/// itself on overflow (which would mean the clock is centuries out) rather
/// than panicking.
fn lease_expiry(now: Instant) -> Instant {
    now.checked_add(LEASE_DURATION).unwrap_or(now)
}

/// A new hold id: random hex, or the current time if the system has no
/// randomness to give (ids only need to tell one project's holds apart).
fn new_hold() -> String {
    crate::sessions::random_hex(HOLD_BYTES).unwrap_or_else(|_| {
        let nanos = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_nanos());
        format!("t{nanos:x}")
    })
}

/// Random bytes in a hold id (16 hex characters).
const HOLD_BYTES: usize = 8;

/// What is reported to watchers polling a project's state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LockInfo {
    /// Who holds the project.
    pub holder: Holder,
    /// Names this hold (see [`LockManager::acquire`]); the same for every
    /// renewal of it.
    pub hold: String,
    /// When the lease runs out without another heartbeat.
    pub expires_at: SystemTime,
}

/// The outcome of trying to take a project's lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AcquireOutcome {
    /// The project was free (or its lock had lapsed) and is now held.
    Acquired,
    /// The same holder already held it; the lease was renewed.
    Renewed,
    /// Someone else holds it.
    Refused {
        /// Who holds the project.
        holder: Holder,
    },
}

/// The outcome of a heartbeat from the lock holder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HeartbeatOutcome {
    /// The lease was renewed.
    Renewed,
    /// The project is not held by this holder; carries the current holder,
    /// if any. The client must re-acquire through the lock endpoint.
    NotHeld {
        /// Who holds the project, or `None` when it is free.
        holder: Option<Holder>,
    },
}

/// In-memory holder of every project's lock, shared across handlers.
#[derive(Debug, Clone, Default)]
pub struct LockManager {
    /// Project id to its lock; entries are pruned once they lapse.
    inner: Arc<Mutex<HashMap<String, Lock>>>,
}

impl LockManager {
    /// Creates an empty manager: no project is locked.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Takes (or renews) the lock on `project` for `holder` at this
    /// instant. A renewal also picks up the holder's current display name.
    #[must_use]
    pub fn acquire(&self, project: &str, holder: &Holder) -> AcquireOutcome {
        self.acquire_at(project, holder, Instant::now())
    }

    /// Takes (or renews) the lock on `project` for `holder` at `now`.
    fn acquire_at(&self, project: &str, holder: &Holder, now: Instant) -> AcquireOutcome {
        let mut locks = self.lock_or_poisoned();
        match locks.get(project).cloned() {
            Some(lock) if lock.live(now) && lock.holder.id != holder.id => {
                return AcquireOutcome::Refused {
                    holder: lock.holder,
                };
            }
            Some(lock) if lock.live(now) => {
                locks.insert(
                    project.to_owned(),
                    Lock {
                        holder: holder.clone(),
                        hold: lock.hold,
                        lease_expires: lease_expiry(now),
                        last_edit: lock.last_edit,
                    },
                );
                return AcquireOutcome::Renewed;
            }
            _ => {}
        }
        // Free, expired, or idle: a new hold, and acquiring counts as the
        // first edit.
        locks.insert(
            project.to_owned(),
            Lock {
                holder: holder.clone(),
                hold: new_hold(),
                lease_expires: lease_expiry(now),
                last_edit: now,
            },
        );
        AcquireOutcome::Acquired
    }

    /// Renews the lease on `project` for `holder` without touching the idle
    /// timer: heartbeats keep a live tab's lock, but never rescue an idle
    /// one. Like a renewal, it picks up the holder's current display name.
    #[must_use]
    pub fn heartbeat(&self, project: &str, holder: &Holder) -> HeartbeatOutcome {
        self.heartbeat_at(project, holder, Instant::now())
    }

    /// Renews the lease on `project` for `holder` at `now`.
    fn heartbeat_at(&self, project: &str, holder: &Holder, now: Instant) -> HeartbeatOutcome {
        let mut locks = self.lock_or_poisoned();
        let outcome = match locks.get(project).cloned() {
            Some(lock) if lock.live(now) && lock.holder.id == holder.id => {
                locks.insert(
                    project.to_owned(),
                    Lock {
                        holder: holder.clone(),
                        hold: lock.hold,
                        lease_expires: lease_expiry(now),
                        last_edit: lock.last_edit,
                    },
                );
                HeartbeatOutcome::Renewed
            }
            Some(lock) if lock.live(now) => HeartbeatOutcome::NotHeld {
                holder: Some(lock.holder),
            },
            _ => {
                locks.remove(project);
                HeartbeatOutcome::NotHeld { holder: None }
            }
        };
        drop(locks);
        outcome
    }

    /// Reports who holds `project`, if anyone, at this instant.
    #[must_use]
    pub fn get(&self, project: &str) -> Option<LockInfo> {
        self.get_at(project, Instant::now())
    }
    /// Reports who holds `project`, if anyone, at `now`, pruning lapsed
    /// entries so idle and expired locks free their project on read.
    fn get_at(&self, project: &str, now: Instant) -> Option<LockInfo> {
        let mut locks = self.lock_or_poisoned();
        let lock = locks.get(project).cloned()?;
        if !lock.live(now) {
            locks.remove(project);
            drop(locks);
            return None;
        }
        let remaining = lock.lease_expires.saturating_duration_since(now);
        drop(locks);
        // `checked_add` only overflows centuries out; either way the expiry
        // is a hint and the live-lock check above is authoritative.
        let expires_at = SystemTime::now()
            .checked_add(remaining)
            .unwrap_or_else(SystemTime::now);
        Some(LockInfo {
            holder: lock.holder,
            hold: lock.hold,
            expires_at,
        })
    }

    /// Locks the map, carrying a poisoned mutex through rather than
    /// deadlocking the server on a previous panic.
    fn lock_or_poisoned(&self) -> std::sync::MutexGuard<'_, HashMap<String, Lock>> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Records an edit by the holder: resets the idle timer so an actively
    /// edited project never frees itself. Heartbeats deliberately do not do
    /// this (see [`LockManager::heartbeat`]). Returns whether the project
    /// was held by `holder` — edits from anyone else, or on a free project,
    /// change nothing.
    #[must_use]
    pub fn note_edit(&self, project: &str, holder: &Holder) -> bool {
        self.note_edit_at(project, holder, Instant::now())
    }

    /// Records an edit by the holder at `now`.
    fn note_edit_at(&self, project: &str, holder: &Holder, now: Instant) -> bool {
        let mut locks = self.lock_or_poisoned();
        let outcome = match locks.get(project).cloned() {
            Some(lock) if lock.live(now) && lock.holder.id == holder.id => {
                locks.insert(
                    project.to_owned(),
                    Lock {
                        holder: lock.holder,
                        hold: lock.hold,
                        lease_expires: lock.lease_expires,
                        last_edit: now,
                    },
                );
                true
            }
            _ => false,
        };
        drop(locks);
        outcome
    }

    /// Frees `project` unconditionally. Used after a guarded delete: the
    /// project is gone, so any lock on it is meaningless and must not block
    /// re-creating the same address.
    pub fn release(&self, project: &str) {
        let mut locks = self.lock_or_poisoned();
        locks.remove(project);
        drop(locks);
    }

    /// Frees `project` when `holder` holds it (for example on tab close), so
    /// the address is immediately reusable instead of waiting out the lease.
    /// Anyone else's live lock is left alone — there is no force-unlock.
    /// Lapsed entries are pruned like everywhere else.
    #[must_use]
    pub fn release_if_held_by(&self, project: &str, holder: &Holder) -> bool {
        let now = Instant::now();
        let mut locks = self.lock_or_poisoned();
        let outcome = match locks.get(project).cloned() {
            Some(lock) if lock.live(now) && lock.holder.id == holder.id => {
                locks.remove(project);
                true
            }
            Some(lock) if lock.live(now) => false,
            _ => {
                locks.remove(project);
                false
            }
        };
        drop(locks);
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A holder whose id and display name are both `name`.
    fn h(name: &str) -> Holder {
        Holder::new(name.to_owned(), name.to_owned())
    }

    /// One manager with `project` held by `user` at `start`.
    fn held_at(project: &str, user: &str, start: Instant) -> LockManager {
        let manager = LockManager::new();
        assert!(matches!(
            manager.acquire_at(project, &h(user), start),
            AcquireOutcome::Acquired
        ));
        manager
    }

    #[test]
    fn a_hold_keeps_its_id_until_the_project_is_let_go() {
        let manager = LockManager::new();
        let _ = manager.acquire("drone", &h("alice"));
        let first = manager.get("drone").unwrap().hold;
        assert_eq!(first.len(), 2 * HOLD_BYTES);

        let _ = manager.acquire("drone", &h("alice"));
        let _ = manager.heartbeat("drone", &h("alice"));
        let _ = manager.note_edit("drone", &h("alice"));
        assert_eq!(manager.get("drone").unwrap().hold, first);

        assert!(manager.release_if_held_by("drone", &h("alice")));
        let _ = manager.acquire("drone", &h("alice"));
        assert_ne!(manager.get("drone").unwrap().hold, first);
    }

    #[test]
    fn mcp_holders_are_told_from_browser_tabs() {
        assert!(h("mcp").is_mcp());
        assert!(h("mcp#0123abcd").is_mcp());
        assert!(!h("4f2a9c#tab-1").is_mcp());
        assert!(!h("mcpx").is_mcp());
    }

    #[test]
    fn acquire_on_a_free_project_is_acquired() {
        let manager = LockManager::new();
        assert!(manager.get("drone").is_none());

        assert!(matches!(
            manager.acquire("drone", &h("alice")),
            AcquireOutcome::Acquired
        ));

        let info = manager.get("drone").expect("project must be locked");
        assert_eq!(info.holder, h("alice"));
        assert!(info.expires_at > SystemTime::now());
    }

    #[test]
    fn another_user_is_refused_with_the_holder_named() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(matches!(
            manager.acquire_at("drone", &h("bob"), start),
            AcquireOutcome::Refused { ref holder } if holder.name == "alice"
        ));
        // The refusal changes nothing.
        assert_eq!(manager.get_at("drone", start).unwrap().holder.name, "alice");
    }

    #[test]
    fn same_user_reacquire_renews_the_lease() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(matches!(
            manager.acquire_at("drone", &h("alice"), start + Duration::from_secs(5)),
            AcquireOutcome::Renewed
        ));

        // The original 15s lease would have lapsed at start + 15s; renewed at
        // start + 5s it lives until start + 20s.
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(16))
                .is_some()
        );
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(21))
                .is_none()
        );
    }

    #[test]
    fn an_expired_lease_frees_the_project() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(matches!(
            manager.acquire_at(
                "drone",
                &h("bob"),
                start + LEASE_DURATION + Duration::from_secs(1)
            ),
            AcquireOutcome::Acquired
        ));
        assert_eq!(
            manager
                .get_at("drone", start + LEASE_DURATION + Duration::from_secs(1))
                .unwrap()
                .holder
                .name,
            "bob"
        );
    }

    #[test]
    fn idle_release_frees_the_project_despite_heartbeats() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        // Heartbeats keep renewing the lease (each within the previous one) …
        assert!(matches!(
            manager.heartbeat_at("drone", &h("alice"), start + Duration::from_secs(10)),
            HeartbeatOutcome::Renewed
        ));
        assert!(matches!(
            manager.heartbeat_at("drone", &h("alice"), start + Duration::from_secs(20)),
            HeartbeatOutcome::Renewed
        ));

        // … but a minute without edits still frees the project.
        let idle = start + IDLE_TIMEOUT + Duration::from_secs(1);
        assert!(manager.get_at("drone", idle).is_none());
        assert!(matches!(
            manager.acquire_at("drone", &h("bob"), idle),
            AcquireOutcome::Acquired
        ));
    }

    #[test]
    fn heartbeat_does_not_reset_the_idle_timer() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        // Keep the lease alive with steady heartbeats.
        for secs in [10, 20, 30, 40, 50] {
            assert!(matches!(
                manager.heartbeat_at("drone", &h("alice"), start + Duration::from_secs(secs)),
                HeartbeatOutcome::Renewed
            ));
        }
        // Still live at 55s: the lease runs to 65s and only 55s passed
        // without an edit …
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(55))
                .is_some()
        );
        // … but idle at 61s even though the lease would run to 65s.
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(61))
                .is_none()
        );
    }

    #[test]
    fn heartbeat_by_someone_else_is_not_held() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(matches!(
            manager.heartbeat_at("drone", &h("bob"), start),
            HeartbeatOutcome::NotHeld { ref holder } if holder.as_ref().map(|h| h.name.as_str()) == Some("alice")
        ));
    }

    #[test]
    fn heartbeat_on_a_free_project_is_not_held() {
        let manager = LockManager::new();
        assert!(matches!(
            manager.heartbeat("drone", &h("alice")),
            HeartbeatOutcome::NotHeld { holder: None }
        ));
    }

    #[test]
    fn heartbeat_after_expiry_is_not_held_and_prunes() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        let after = start + LEASE_DURATION + Duration::from_secs(1);
        assert!(matches!(
            manager.heartbeat_at("drone", &h("alice"), after),
            HeartbeatOutcome::NotHeld { holder: None }
        ));
        assert!(manager.get_at("drone", after).is_none());
    }

    #[test]
    fn note_edit_resets_the_idle_timer_for_the_holder() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        // Keep the lease alive with steady heartbeats, as a live tab would.
        for secs in [10, 20, 30, 40, 50] {
            assert!(matches!(
                manager.heartbeat_at("drone", &h("alice"), start + Duration::from_secs(secs)),
                HeartbeatOutcome::Renewed
            ));
        }
        // An edit at 55s keeps the project alive past the original
        // start + 60s idle cutoff …
        assert!(manager.note_edit_at("drone", &h("alice"), start + Duration::from_secs(55)));
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(61))
                .is_some()
        );
        // … until a minute passes without another one.
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(116))
                .is_none()
        );
    }

    #[test]
    fn note_edit_ignores_strangers_and_free_projects() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(!manager.note_edit_at("drone", &h("bob"), start + Duration::from_secs(55)));
        assert!(!manager.note_edit_at("web-app", &h("alice"), start + Duration::from_secs(55)));
        // The stranger's edit changed nothing: still idle at 61s.
        assert!(
            manager
                .get_at("drone", start + Duration::from_secs(61))
                .is_none()
        );
    }

    #[test]
    fn note_edit_on_a_lapsed_lock_changes_nothing() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        // Past the lease: the lock is gone, so there is nothing to stamp —
        // the writer must re-acquire first (which every write path does).
        let after = start + LEASE_DURATION + Duration::from_secs(1);
        assert!(!manager.note_edit_at("drone", &h("alice"), after));
        assert!(manager.get_at("drone", after).is_none());
    }

    #[test]
    fn release_frees_the_project_for_anyone() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        manager.release("drone");
        assert!(manager.get_at("drone", start).is_none());
        assert!(matches!(
            manager.acquire_at("drone", &h("bob"), start),
            AcquireOutcome::Acquired
        ));
        // Releasing a free project is a no-op.
        manager.release("drone");
    }

    #[test]
    fn release_if_held_by_frees_only_the_holders_lock() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        // A stranger cannot release someone else's live lock.
        assert!(!manager.release_if_held_by("drone", &h("bob")));
        assert_eq!(manager.get_at("drone", start).unwrap().holder.name, "alice");

        // The holder frees it immediately — no waiting out the lease.
        assert!(manager.release_if_held_by("drone", &h("alice")));
        assert!(manager.get_at("drone", start).is_none());
        assert!(matches!(
            manager.acquire_at("drone", &h("bob"), start),
            AcquireOutcome::Acquired
        ));

        // … and so does the next holder. Releasing a free project reports
        // nothing to free.
        assert!(manager.release_if_held_by("drone", &h("bob")));
        assert!(!manager.release_if_held_by("drone", &h("bob")));
    }

    #[test]
    fn locks_are_per_project() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);

        assert!(matches!(
            manager.acquire_at("web-app", &h("bob"), start),
            AcquireOutcome::Acquired
        ));
        assert_eq!(manager.get_at("drone", start).unwrap().holder.name, "alice");
        assert_eq!(manager.get_at("web-app", start).unwrap().holder.name, "bob");
    }

    #[test]
    fn two_tabs_of_one_session_hold_separately() {
        // The holder is the session plus its tab (proposal 0007): a second
        // tab of the same person is refused like anyone else, naming the
        // same display name …
        let start = Instant::now();
        let manager = LockManager::new();
        let first = Holder::new("session-1#tab-a".to_owned(), "alice".to_owned());
        let second = Holder::new("session-1#tab-b".to_owned(), "alice".to_owned());
        assert!(matches!(
            manager.acquire_at("drone", &first, start),
            AcquireOutcome::Acquired
        ));
        assert!(matches!(
            manager.acquire_at("drone", &second, start),
            AcquireOutcome::Refused { ref holder } if holder.id == first.id
        ));
        // … while the holding tab renews its own lock.
        assert!(matches!(
            manager.acquire_at("drone", &first, start + Duration::from_secs(1)),
            AcquireOutcome::Renewed
        ));
    }

    #[test]
    fn a_renamed_holder_keeps_its_lock_and_shows_the_new_name() {
        let start = Instant::now();
        let manager = held_at("drone", "alice", start);
        let renamed = Holder::new("alice".to_owned(), "Alice Liddell".to_owned());

        assert!(matches!(
            manager.heartbeat_at("drone", &renamed, start + Duration::from_secs(1)),
            HeartbeatOutcome::Renewed
        ));
        assert_eq!(
            manager.get_at("drone", start).unwrap().holder.name,
            "Alice Liddell"
        );
        assert!(manager.note_edit_at("drone", &renamed, start + Duration::from_secs(2)));
    }
}
