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
//! What a socket may pass on can change while it is open. A signed-out
//! session or a deactivated account pokes every socket
//! ([`Hub::sessions_changed`]) to check its own session, and a change of
//! members or visibility makes the project's subscribers read it again as
//! themselves ([`Notice::Refresh`]).
//!
//! In folder mode the data folder can also change under the server (a git
//! pull, a text editor). While a project has subscribers its folder is
//! watched with `notify`: after a burst of file events settles, the hub
//! reads the project's version again and announces a save only when it
//! differs from the last one announced, so the server's own writes (which
//! the watcher sees too) are not announced twice. A folder that is gone
//! reads as a deletion.
//!
//! Each socket also tells the hub who is looking at the projects it follows
//! ([`Viewer`]): the hub keeps that list per project and announces
//! [`Notice::Presence`] whenever it changes, and each socket sends its tab
//! the list as that tab's person sees it (see [`crate::live_api`]).
//!
//! Locks live in server memory and lapse without anyone asking (a lease runs
//! out, a holder goes idle), so a sweeper re-reads the lock of every
//! subscribed project once a second and announces the ones that changed.
//!
//! Rhizome runs as one process, so the hub is in memory: one
//! [`tokio::sync::broadcast`] channel per subscribed project, created on the
//! first subscription and dropped with the last.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use notify::Watcher as _;
use tokio::sync::{broadcast, mpsc, watch};
use tokio::task::JoinHandle;

use crate::locks::LockInfo;
use crate::storage::ProjectError;
use crate::store::{ProjectAddress, Store};
use crate::threads::Cursors;

/// Notices one project's channel holds for a slow subscriber before it
/// lags (and then gets a fresh snapshot instead).
const CHANNEL_CAPACITY: usize = 64;

/// How often the sweeper looks for locks that changed on their own.
pub(crate) const SWEEP_INTERVAL: Duration = Duration::from_secs(1);

/// How long a project folder must stay quiet after a file event before its
/// version is read again: a git pull or an editor's save is a burst.
pub(crate) const FOLDER_SETTLE: Duration = Duration::from_millis(200);

/// The files one save changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Change {
    /// The version the save replaced.
    pub previous: String,
    /// The files changed or deleted.
    pub paths: Vec<String>,
}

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
        /// Which files it changed, when the save named them (a patch), so
        /// a tab at the version before can fetch just those.
        change: Option<Change>,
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
    /// Who views the project changed: read [`Hub::viewers`].
    Presence,
}

/// One socket looking at a project, as others are told about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Viewer {
    /// Who it is, the same for every tab of one person: the account, or the
    /// session without one.
    pub(crate) person: String,
    /// The name shown.
    pub(crate) name: String,
    /// Whether the account is a guest's.
    pub(crate) guest: bool,
    /// What the tab shows, for the tooltip (`Modeling › drone.hcl`).
    pub(crate) view: Option<String>,
    /// Whether the tab is in the background.
    pub(crate) hidden: bool,
    /// The lock holder id of the tab, to tell whether it holds the lock.
    pub(crate) holder: Option<String>,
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
    /// The version as last announced (or read when the watch started).
    version: Option<String>,
    /// Who views the project, by socket.
    viewers: HashMap<u64, Viewer>,
    /// The folder watch, in folder mode. Dropped with the channel.
    _folder: Option<FolderWatch>,
}

/// A watch on one project's folder: the `notify` watcher and the task that
/// turns its events into notices. Dropping it stops both.
struct FolderWatch {
    /// Kept alive for as long as the folder is watched.
    _watcher: notify::RecommendedWatcher,
    /// Settles the events and reads the version.
    task: JoinHandle<()>,
}

impl std::fmt::Debug for FolderWatch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FolderWatch")
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        self.task.abort();
    }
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
    /// Counts what may have ended someone's session; every socket of a
    /// signed-in account watches it.
    sessions: watch::Sender<u64>,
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
        let (sessions, _) = watch::channel(0);
        Self {
            inner: Arc::new(Inner {
                store,
                channels: Mutex::new(HashMap::new()),
                shutdown,
                sweeper: OnceLock::new(),
                inbox,
                sessions,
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
        // The first subscriber starts the folder watch, outside the lock:
        // a recursive watch walks the folder.
        let folder = if self.has_subscribers(project) {
            None
        } else {
            self.inner
                .store
                .project_dir(project)
                .and_then(|dir| self.watch_folder(project, &dir))
        };
        let mut channels = self.channels();
        let channel = channels.entry(project.clone()).or_insert_with(|| Channel {
            sender: broadcast::channel(CHANNEL_CAPACITY).0,
            subscribers: 0,
            lock,
            cursors: None,
            version: None,
            viewers: HashMap::new(),
            _folder: folder,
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
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project) {
            if let Notice::Saved { version, .. } = &notice {
                channel.version = Some(version.clone());
            }
            // An error means every receiver is gone: nobody to tell.
            let _ = channel.sender.send(notice);
        }
    }

    /// Starts watching `project`'s folder `dir`, or logs why it cannot.
    fn watch_folder(&self, project: &ProjectAddress, dir: &Path) -> Option<FolderWatch> {
        let (events, mut quiet) = mpsc::unbounded_channel::<()>();
        let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
            // Access events (a read) change nothing; everything else may.
            if event.is_ok_and(|event| !event.kind.is_access()) {
                let _ = events.send(());
            }
        });
        let mut watcher = match watcher {
            Ok(watcher) => watcher,
            Err(err) => {
                tracing::warn!(%project, %err, "cannot watch a project folder");
                return None;
            }
        };
        if let Err(err) = watcher.watch(dir, notify::RecursiveMode::Recursive) {
            tracing::warn!(%project, %err, "cannot watch a project folder");
            return None;
        }
        let hub = self.clone();
        let project = project.clone();
        let task = tokio::spawn(async move {
            // No version is read up front: an edit racing that read would be
            // lost. A first event that changed nothing announces the version
            // the tabs already have, which they ignore.
            while quiet.recv().await.is_some() {
                // Wait for the burst to settle.
                while tokio::time::timeout(FOLDER_SETTLE, quiet.recv()).await == Ok(Some(())) {}
                hub.check_folder(&project).await;
            }
        });
        Some(FolderWatch {
            _watcher: watcher,
            task,
        })
    }

    /// The version of `project` as last announced, if any was.
    fn announced_version(&self, project: &ProjectAddress) -> Option<String> {
        self.channels().get(project)?.version.clone()
    }

    /// Records `version` as `project`'s and, when it moved, announces it as
    /// a save nobody's tab made (`by` matches no holder). Answers `false`,
    /// doing nothing, when a save was announced since `before`: `version` was
    /// read before or during it, and may be that save's own or older.
    fn folder_version(
        &self,
        project: &ProjectAddress,
        before: Option<&String>,
        version: String,
    ) -> bool {
        let mut channels = self.channels();
        let Some(channel) = channels.get_mut(project) else {
            return true;
        };
        if channel.version.as_ref() != before {
            return false;
        }
        if channel.version.as_ref() == Some(&version) {
            return true;
        }
        channel.version = Some(version.clone());
        let sender = channel.sender.clone();
        drop(channels);
        let _ = sender.send(Notice::Saved {
            version,
            by: String::new(),
            change: None,
        });
        true
    }

    /// Reads `project`'s version after its folder changed and announces a
    /// save when it moved, or a deletion when the folder is gone.
    async fn check_folder(&self, project: &ProjectAddress) {
        loop {
            let before = self.announced_version(project);
            match self.inner.store.project_version(project, None).await {
                Ok(version) => {
                    if self.folder_version(project, before.as_ref(), version) {
                        return;
                    }
                    // A save went through meanwhile: read again.
                }
                Err(ProjectError::Unknown(_)) => {
                    self.publish(project, Notice::Deleted);
                    return;
                }
                Err(err) => {
                    tracing::warn!(%project, %err, "cannot read a watched project's version");
                    return;
                }
            }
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

    /// Records what socket `socket` shows of `project`, announcing it when
    /// it changed.
    pub(crate) fn set_viewer(&self, project: &ProjectAddress, socket: u64, viewer: Viewer) {
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project)
            && channel.viewers.get(&socket) != Some(&viewer)
        {
            channel.viewers.insert(socket, viewer);
            let _ = channel.sender.send(Notice::Presence);
        }
    }

    /// Forgets socket `socket` as a viewer of `project`.
    pub(crate) fn remove_viewer(&self, project: &ProjectAddress, socket: u64) {
        let mut channels = self.channels();
        if let Some(channel) = channels.get_mut(project)
            && channel.viewers.remove(&socket).is_some()
        {
            let _ = channel.sender.send(Notice::Presence);
        }
    }

    /// Who views `project`, by socket.
    pub(crate) fn viewers(&self, project: &ProjectAddress) -> Vec<(u64, Viewer)> {
        self.channels()
            .get(project)
            .map(|channel| {
                channel
                    .viewers
                    .iter()
                    .map(|(socket, viewer)| (*socket, viewer.clone()))
                    .collect()
            })
            .unwrap_or_default()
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

    /// Tells every open socket that a session may have ended (someone signed
    /// out, or their account was deactivated): each checks its own before it
    /// passes anything else on.
    pub(crate) fn sessions_changed(&self) {
        self.inner
            .sessions
            .send_modify(|count| *count = count.wrapping_add(1));
    }

    /// What a socket watches to learn of [`Hub::sessions_changed`].
    pub(crate) fn sessions_signal(&self) -> watch::Receiver<u64> {
        self.inner.sessions.subscribe()
    }

    /// Tells the subscribers of every project that their role on it may have
    /// changed ([`Notice::Refresh`]): a group's members changed, which can
    /// reach any project the group is a member of.
    pub(crate) fn access_changed(&self) {
        for channel in self.channels().values() {
            let _ = channel.sender.send(Notice::Refresh);
        }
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

    /// Waits up to 2 s for the next notice.
    async fn next(sub: &mut Subscription) -> Notice {
        tokio::time::timeout(Duration::from_secs(2), sub.receiver.recv())
            .await
            .expect("a notice within 2 s")
            .unwrap()
    }

    #[tokio::test]
    async fn an_edit_outside_the_app_is_announced_once_it_settles() {
        let (tmp, store, hub) = hub();
        let mut sub = hub.subscribe(&drone());

        let main = tmp.path().join("drone/main.hcl");
        for text in ["system \"a\" {}\n", "system \"b\" {}\n"] {
            std::fs::write(&main, text).unwrap();
        }
        let version = store.project_version(&drone(), None).await.unwrap();
        assert_eq!(
            next(&mut sub).await,
            Notice::Saved {
                version,
                by: String::new(),
                change: None
            }
        );
        // The burst was one change.
        tokio::time::sleep(FOLDER_SETTLE * 2).await;
        assert!(sub.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_save_already_announced_is_not_announced_again() {
        let (tmp, store, hub) = hub();
        let mut sub = hub.subscribe(&drone());

        // As the server saves: the file changes and the save is announced.
        std::fs::write(tmp.path().join("drone/main.hcl"), "system \"c\" {}\n").unwrap();
        let version = store.project_version(&drone(), None).await.unwrap();
        let saved = Notice::Saved {
            version,
            by: "alice#tab".to_owned(),
            change: None,
        };
        hub.publish(&drone(), saved.clone());

        assert_eq!(next(&mut sub).await, saved);
        tokio::time::sleep(FOLDER_SETTLE * 3).await;
        assert!(sub.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_version_read_before_a_save_was_announced_is_not_news() {
        let (_tmp, _store, hub) = hub();
        let mut sub = hub.subscribe(&drone());
        let saved = |version: &str| Notice::Saved {
            version: version.to_owned(),
            by: "alice#tab".to_owned(),
            change: None,
        };
        hub.publish(&drone(), saved("v1"));
        let before = hub.announced_version(&drone());
        hub.publish(&drone(), saved("v2"));

        assert!(!hub.folder_version(&drone(), before.as_ref(), "v1".to_owned()));
        assert_eq!(next(&mut sub).await, saved("v1"));
        assert_eq!(next(&mut sub).await, saved("v2"));
        assert!(sub.receiver.try_recv().is_err());
        // Nothing happened in between: it is.
        let before = hub.announced_version(&drone());
        assert!(hub.folder_version(&drone(), before.as_ref(), "v3".to_owned()));
        assert!(matches!(next(&mut sub).await, Notice::Saved { version, .. } if version == "v3"));
    }

    #[tokio::test]
    async fn a_folder_removed_outside_the_app_is_a_deletion() {
        let (tmp, _store, hub) = hub();
        let mut sub = hub.subscribe(&drone());

        std::fs::rename(tmp.path().join("drone"), tmp.path().join("quad")).unwrap();

        assert_eq!(next(&mut sub).await, Notice::Deleted);
    }

    #[tokio::test]
    async fn shutting_down_signals_every_listener() {
        let (_tmp, _store, hub) = hub();
        let mut signal = hub.shutdown_signal();
        hub.shut_down();
        until_shut_down(&mut signal).await;
    }
}
