//! Live project updates: the hub that tells open tabs what changed.
//!
//! Tabs used to poll `GET …/state` every few seconds to see whether a
//! project changed, so a follower saw an edit up to four seconds late. Now
//! each tab keeps one WebSocket open (`GET /api/live`, see
//! [`crate::live_api`]) and subscribes to the projects it shows. Whenever a
//! project changes, the [`Hub`](crate::live::Hub) broadcasts a
//! [`Notice`](crate::live::Notice) to its subscribers.
//!
//! Notices carry the *current* value of what changed, never a diff to
//! replay: a subscriber that missed some (it lagged, or its socket dropped)
//! asks for a fresh snapshot and is up to date again. Notices come from
//! [`LiveStore`](crate::live_store::LiveStore), which wraps the
//! [`Store`](crate::store::Store) every HTTP handler and MCP tool shares, so
//! every write path publishes without the handlers knowing.
//!
//! Threads, comments and the activity feed are announced as the project's
//! newest event ids ([`Notice::Cursors`]), which the tab compares with what
//! it shows. The inbox belongs to an account, not a project: whenever a
//! write may have changed someone's notifications the hub pokes every open
//! socket ([`Hub::inbox_changed`]), and each socket of a signed-in account
//! re-reads its own unread count and tells its tab when it moved.
//!
//! Locks live in server memory and lapse without anyone asking (a lease runs
//! out, a holder goes idle), so a sweeper re-reads the lock of every
//! subscribed project once a second and announces the ones that changed.
//!
//! Rhizome runs as one process, so the hub is in memory: one
//! [`tokio::sync::broadcast`] channel per subscribed project, created on the
//! first subscription and dropped with the last.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use tokio::sync::{broadcast, watch};

use crate::locks::LockInfo;
use crate::store::{ProjectAddress, Store};
use crate::threads::Cursors;

/// Notices one project's channel holds for a slow subscriber before it
/// lags (and then gets a fresh snapshot instead).
const CHANNEL_CAPACITY: usize = 64;

/// How often the sweeper looks for locks that changed on their own.
pub(crate) const SWEEP_INTERVAL: Duration = Duration::from_secs(1);

/// What happened to a project, as its subscribers are told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Notice {
    /// A save made a new version.
    Saved {
        /// The project's version after the save.
        version: String,
        /// The lock holder id of whoever saved (see
        /// [`Holder::id`](crate::locks::Holder::id)), so the socket can
        /// tell the saving tab that the save was its own.
        by: String,
    },
    /// Someone took or let go of the lock, or it lapsed.
    Lock(Option<LockInfo>),
    /// The project now lives at another address.
    Moved {
        /// Its new address.
        to: ProjectAddress,
    },
    /// The project was deleted (or, in database mode, moved to the trash).
    Deleted,
    /// Who may see the project, or with which role, may have changed: every
    /// subscriber reads the project again as itself.
    Refresh,
    /// A thread, a comment or the activity feed changed: the project's
    /// newest events now stand here.
    Cursors(Cursors),
}

/// The lock as the sweeper compares it: the holder and the hold, but not
/// the lease's end, which moves with every heartbeat.
type LockKey = Option<(String, String)>;

/// The part of a lock that says who holds it.
fn lock_key(info: &LockInfo) -> (String, String) {
    (info.holder.id.clone(), info.hold.clone())
}

/// One subscribed project.
#[derive(Debug)]
struct Channel {
    /// Where its notices go.
    sender: broadcast::Sender<Notice>,
    /// How many subscriptions are open.
    subscribers: usize,
    /// The lock as last announced.
    lock: LockKey,
    /// The cursors as last announced, if any were.
    cursors: Option<Cursors>,
}

/// The state every clone of a [`Hub`] shares.
#[derive(Debug)]
struct Inner {
    /// Where locks are read: the store the [`LiveStore`] wraps.
    ///
    /// [`LiveStore`]: crate::live_store::LiveStore
    store: Arc<dyn Store>,
    /// One channel per subscribed project.
    channels: Mutex<HashMap<ProjectAddress, Channel>>,
    /// Flips to `true` when the server shuts down, which closes every socket.
    shutdown: watch::Sender<bool>,
    /// Set once the sweeper runs.
    sweeper: OnceLock<()>,
    /// Counts writes that may have changed someone's inbox; every socket of
    /// a signed-in account watches it.
    inbox: watch::Sender<u64>,
}

/// Fans project changes out to the open sockets. Cheap to clone.
#[derive(Debug, Clone)]
pub(crate) struct Hub {
    /// The channels, the store and the shutdown signal, shared by clones.
    inner: Arc<Inner>,
}

impl Hub {
    /// A hub reading locks from `store`.
    pub(crate) fn new(store: Arc<dyn Store>) -> Self {
        let (shutdown, _) = watch::channel(false);
        let (inbox, _) = watch::channel(0);
        Self {
            inner: Arc::new(Inner {
                store,
                channels: Mutex::new(HashMap::new()),
                shutdown,
                sweeper: OnceLock::new(),
                inbox,
            }),
        }
    }

    /// Locks the channel map, carrying a poisoned mutex through rather than
    /// taking the server down after an earlier panic.
    fn channels(&self) -> MutexGuard<'_, HashMap<ProjectAddress, Channel>> {
        self.inner
            .channels
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Subscribes to `project`'s notices until the subscription is dropped.
    /// Starts the lock sweeper on first use, so it needs a tokio runtime.
    pub(crate) fn subscribe(&self, project: &ProjectAddress) -> Subscription {
        self.start_sweeper();
        let lock = self.inner.store.lock_info(project).as_ref().map(lock_key);
        let mut channels = self.channels();
        let channel = channels.entry(project.clone()).or_insert_with(|| Channel {
            sender: broadcast::channel(CHANNEL_CAPACITY).0,
            subscribers: 0,
            lock,
            cursors: None,
        });
        channel.subscribers = channel.subscribers.saturating_add(1);
        let receiver = channel.sender.subscribe();
        drop(channels);
        Subscription {
            receiver,
            hub: self.clone(),
            project: project.clone(),
        }
    }

    /// Ends one subscription to `project`, dropping its channel with the
    /// last.
    fn unsubscribe(&self, project: &ProjectAddress) {
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project) {
            channel.subscribers = channel.subscribers.saturating_sub(1);
            if channel.subscribers == 0 {
                channels.remove(project);
            }
        }
    }

    /// Whether anyone listens to `project`, so publishers can skip work
    /// nobody would see.
    pub(crate) fn has_subscribers(&self, project: &ProjectAddress) -> bool {
        self.channels().contains_key(project)
    }

    /// Tells `project`'s subscribers about `notice`; nothing when there are
    /// none.
    pub(crate) fn publish(&self, project: &ProjectAddress, notice: Notice) {
        let channels = self.channels();
        if let Some(channel) = channels.get(project) {
            // An error means every receiver is gone: nobody to tell.
            let _ = channel.sender.send(notice);
        }
    }

    /// Re-reads `project`'s lock and announces it when the holder changed
    /// since the last announcement.
    pub(crate) fn publish_lock(&self, project: &ProjectAddress) {
        let info = self.inner.store.lock_info(project);
        let key = info.as_ref().map(lock_key);
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project)
            && channel.lock != key
        {
            channel.lock = key;
            let _ = channel.sender.send(Notice::Lock(info));
        }
    }

    /// Announces `project`'s cursors when they moved since the last
    /// announcement.
    pub(crate) fn publish_cursors(&self, project: &ProjectAddress, cursors: Cursors) {
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project)
            && channel.cursors != Some(cursors)
        {
            channel.cursors = Some(cursors);
            let _ = channel.sender.send(Notice::Cursors(cursors));
        }
    }

    /// Tells every open socket that someone's inbox may have changed.
    pub(crate) fn inbox_changed(&self) {
        self.inner
            .inbox
            .send_modify(|count| *count = count.wrapping_add(1));
    }

    /// What a socket watches to learn of [`Hub::inbox_changed`].
    pub(crate) fn inbox_signal(&self) -> watch::Receiver<u64> {
        self.inner.inbox.subscribe()
    }

    /// Tells the subscribers of every project in namespace `old` that it
    /// moved to namespace `new`, keeping its slug.
    pub(crate) fn publish_namespace_moved(&self, old: &str, new: &str) {
        let channels = self.channels();
        for (address, channel) in channels.iter() {
            if address.namespace == old {
                let to = ProjectAddress::new(new, address.slug.clone());
                let _ = channel.sender.send(Notice::Moved { to });
            }
        }
    }

    /// Re-reads the lock of every subscribed project, announcing changes.
    pub(crate) fn sweep(&self) {
        let subscribed: Vec<ProjectAddress> = self.channels().keys().cloned().collect();
        for project in &subscribed {
            self.publish_lock(project);
        }
    }

    /// Starts the sweeper once; it stops when the server shuts down.
    fn start_sweeper(&self) {
        self.inner.sweeper.get_or_init(|| {
            let hub = self.clone();
            let mut shutdown = self.shutdown_signal();
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(SWEEP_INTERVAL);
                tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                loop {
                    tokio::select! {
                        _ = tick.tick() => hub.sweep(),
                        () = until_shut_down(&mut shutdown) => break,
                    }
                }
            });
        });
    }

    /// Closes every socket: the server is shutting down, and a graceful
    /// shutdown waits for open connections.
    pub(crate) fn shut_down(&self) {
        self.inner.shutdown.send_replace(true);
    }

    /// What [`until_shut_down`] waits on.
    pub(crate) fn shutdown_signal(&self) -> watch::Receiver<bool> {
        self.inner.shutdown.subscribe()
    }

    /// How many projects have subscribers, for tests.
    #[cfg(test)]
    pub(crate) fn channel_count(&self) -> usize {
        self.channels().len()
    }
}

/// Resolves once the server shuts down (see [`Hub::shut_down`]).
pub(crate) async fn until_shut_down(signal: &mut watch::Receiver<bool>) {
    // An error means the hub is gone, which is a shutdown too. The guard
    // `wait_for` answers is dropped here, so callers stay `Send`.
    let _ = signal.wait_for(|down| *down).await;
}

/// An open subscription to one project's notices. Dropping it unsubscribes.
#[derive(Debug)]
pub(crate) struct Subscription {
    /// The notices, in order. Lags when the subscriber falls behind by more
    /// than the channel holds.
    pub(crate) receiver: broadcast::Receiver<Notice>,
    /// The hub to unsubscribe from.
    hub: Hub,
    /// The project followed.
    project: ProjectAddress,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.hub.unsubscribe(&self.project);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::locks::Holder;
    use crate::store::{FolderStore, LockOutcome};

    fn drone() -> ProjectAddress {
        ProjectAddress::local("drone")
    }

    fn tab(name: &str) -> Holder {
        Holder::new(format!("{name}#tab"), name)
    }

    /// A hub over a folder store holding the drone example.
    fn hub() -> (tempfile::TempDir, Arc<dyn Store>, Hub) {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("drone")).unwrap();
        std::fs::write(tmp.path().join("drone/main.hcl"), "").unwrap();
        let store: Arc<dyn Store> = Arc::new(FolderStore::new(tmp.path().to_path_buf()));
        let hub = Hub::new(Arc::clone(&store));
        (tmp, store, hub)
    }

    #[tokio::test]
    async fn subscribers_get_what_is_published_and_others_do_not() {
        let (_tmp, _store, hub) = hub();
        let mut drone_sub = hub.subscribe(&drone());
        let mut other = hub.subscribe(&ProjectAddress::local("other"));

        hub.publish(&drone(), Notice::Deleted);

        assert_eq!(drone_sub.receiver.recv().await.unwrap(), Notice::Deleted);
        assert!(other.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn the_last_subscription_dropped_removes_the_channel() {
        let (_tmp, _store, hub) = hub();
        let first = hub.subscribe(&drone());
        let second = hub.subscribe(&drone());
        assert!(hub.has_subscribers(&drone()));

        drop(first);
        assert!(hub.has_subscribers(&drone()));
        drop(second);
        assert!(!hub.has_subscribers(&drone()));
        assert_eq!(hub.channel_count(), 0);
        // Publishing to nobody is a no-op.
        hub.publish(&drone(), Notice::Deleted);
    }

    #[tokio::test]
    async fn a_lock_is_announced_once_per_change_of_holder() {
        let (_tmp, store, hub) = hub();
        let mut sub = hub.subscribe(&drone());
        // Nothing changed since subscribing: nothing to say.
        hub.publish_lock(&drone());
        assert!(sub.receiver.try_recv().is_err());

        let outcome = store.acquire_lock(&drone(), &tab("alice")).await.unwrap();
        assert!(matches!(outcome, LockOutcome::Held { .. }));
        hub.publish_lock(&drone());
        hub.publish_lock(&drone());
        let Notice::Lock(Some(info)) = sub.receiver.recv().await.unwrap() else {
            panic!("expected a lock notice");
        };
        assert_eq!(info.holder.name, "alice");
        // A heartbeat moves the lease, not the holder: no second notice.
        let _ = store.heartbeat(&drone(), &tab("alice")).await.unwrap();
        hub.sweep();
        assert!(sub.receiver.try_recv().is_err());

        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        hub.sweep();
        assert_eq!(sub.receiver.recv().await.unwrap(), Notice::Lock(None));
    }

    #[tokio::test]
    async fn cursors_are_announced_once_per_change() {
        let (_tmp, _store, hub) = hub();
        let mut sub = hub.subscribe(&drone());
        let first = Cursors {
            threads: 3,
            activity: 4,
        };

        hub.publish_cursors(&drone(), first);
        hub.publish_cursors(&drone(), first);
        assert_eq!(sub.receiver.recv().await.unwrap(), Notice::Cursors(first));
        assert!(sub.receiver.try_recv().is_err());

        let next = Cursors {
            threads: 3,
            activity: 5,
        };
        hub.publish_cursors(&drone(), next);
        assert_eq!(sub.receiver.recv().await.unwrap(), Notice::Cursors(next));
    }

    #[tokio::test]
    async fn an_inbox_change_wakes_every_watcher() {
        let (_tmp, _store, hub) = hub();
        let mut first = hub.inbox_signal();
        let mut second = hub.inbox_signal();
        assert!(!first.has_changed().unwrap());

        hub.inbox_changed();

        first.changed().await.unwrap();
        second.changed().await.unwrap();
    }

    #[tokio::test]
    async fn a_namespace_rename_moves_every_subscribed_project_in_it() {
        let (_tmp, _store, hub) = hub();
        let mut in_old = hub.subscribe(&ProjectAddress::new("ada", "drone"));
        let mut elsewhere = hub.subscribe(&ProjectAddress::new("bob", "drone"));

        hub.publish_namespace_moved("ada", "lovelace");

        assert_eq!(
            in_old.receiver.recv().await.unwrap(),
            Notice::Moved {
                to: ProjectAddress::new("lovelace", "drone")
            }
        );
        assert!(elsewhere.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn shutting_down_signals_every_listener() {
        let (_tmp, _store, hub) = hub();
        let mut signal = hub.shutdown_signal();
        hub.shut_down();
        until_shut_down(&mut signal).await;
    }
}
