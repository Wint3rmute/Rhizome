//! `GET /api/live`: the WebSocket that carries live project updates.
//!
//! Each tab opens one socket and subscribes to the projects it shows. Reads
//! and writes stay on the REST API; the socket only tells the tab *when*
//! something changed, and what the change left behind.
//!
//! Messages are JSON objects with a `type`. The tab sends:
//!
//! * `{"type":"hello","tab":"…"}`: which tab this is, since a browser
//!   cannot put the tab header on a WebSocket. The tab decides
//!   `lockedByYou` and `yours`.
//! * `{"type":"subscribe","project":"<namespace>/<slug>"}` and
//!   `{"type":"unsubscribe","project":"…"}`.
//! * `{"type":"ping"}`, answered with `{"type":"pong"}`.
//! * `{"type":"presence","name":"…","hidden":false,"project":"…","view":"…"}`:
//!   the tab's display name (used without an account), whether it is in the
//!   background and what it shows of `project`, for others' list of who is
//!   viewing. A view is told to the viewers of its own project alone;
//!   `subscribe` takes one too.
//!
//! The server sends:
//!
//! * `welcome {session, account, unread?}` once the socket opens: whether
//!   the request came with a session, and the handle of its account (null
//!   without one). A tab that had none yet sees
//!   `lockedByYou` false until it reconnects with the session its first
//!   change creates. `unread` is the account's unread notification count,
//!   for a signed-in account in database mode.
//! * `inbox {unread}` whenever that count changes. It names no project:
//!   the inbox belongs to the account.
//! * `state {project, …}`: everything about the project a tab follows (see
//!   [`project_state_fields`]), right after a subscription and whenever the
//!   tab might have missed something.
//! * `saved {project, version, yours}`, `lock {project, lockedBy,
//!   lockedByYou, lockExpiresAt}`, `moved {project, to}` and
//!   `deleted {project}` as they happen.
//! * `cursors {project, threads, activity}` when a thread, a comment or
//!   the activity feed changed: the newest event of each, as `state` has
//!   them.
//! * `unavailable {project}` when the tab may not, or no longer, see the
//!   project. The subscription ends with it, as it does with `moved` and
//!   `deleted`.
//! * `presence {project, viewers}` on subscribing and whenever who views the
//!   project, or the lock, changes: one entry per person other than the
//!   tab's own, `{name, guest, view, hidden, holding}`. A person is hidden
//!   only when all their tabs are; `holding` marks the lock holder. Only
//!   tabs with a session appear.
//! * `error {message}` for a message it did not understand.
//!
//! While a socket is open, the server renews the lease of every lock its
//! tab holds on a followed project, so the tab sends no heartbeats. Once the
//! socket closes, the lease ([`LEASE_DURATION`]) runs out on its own: a tab
//! that reconnects within it keeps the lock, a closed one frees the project.
//! Only edits reset the idle release.
//!
//! [`LEASE_DURATION`]: crate::locks::LEASE_DURATION
//!
//! The upgrade goes through the session layer like every read, so the
//! cookie says who is asking. That is only true for as long as the session
//! is: the socket checks it whenever one may have ended (see
//! [`Hub::sessions_changed`]) and every [`SESSION_CHECK`], and closes with
//! [`SIGNED_OUT`] once it did, letting go of the locks of its tab. The tab
//! then reconnects as whoever it is by now. When access cannot be checked,
//! the socket closes too rather than go on without knowing.
//!
//! A WebSocket cannot carry the CSRF header
//! either, so an upgrade from a page on another origin is refused
//! (cross-site WebSocket hijacking).

use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::accounts::Actor;
use crate::live::{Hub, Notice, Viewer, until_shut_down};
use crate::locks::Holder;
use crate::server::{AppState, StateError, lock_fields, message_response, project_state_fields};
use crate::sessions::{Caller, valid_tab};
use crate::storage::ProjectError;
use crate::store::ProjectAddress;

/// How often the server pings an idle socket. Proxies (Fly's among them)
/// drop connections that stay silent for too long.
const PING_INTERVAL: Duration = Duration::from_secs(25);

/// A socket that sends nothing for this long, not even the pong browsers
/// answer pings with, is closed as dead.
const IDLE_LIMIT: Duration = Duration::from_secs(60);

/// How often an open socket renews its tab's leases, well inside
/// [`LEASE_DURATION`](crate::locks::LEASE_DURATION).
#[cfg(not(test))]
const LEASE_RENEWAL: Duration = Duration::from_secs(5);
/// Tests wait for renewals in real time.
#[cfg(test)]
const LEASE_RENEWAL: Duration = Duration::from_millis(100);

/// How often an open socket checks that its session still lives. Whatever
/// ends one in this process is noticed at once; this is for sessions that
/// expire and accounts deactivated with `rhizome users`.
#[cfg(not(test))]
const SESSION_CHECK: Duration = Duration::from_secs(30);
/// Tests wait for the check in real time.
#[cfg(test)]
const SESSION_CHECK: Duration = Duration::from_millis(500);

/// How long a socket waits after its account's inbox changed before it counts
/// what is unread, so that a burst of changes is counted once.
const INBOX_SETTLE: Duration = Duration::from_millis(100);

/// How long a socket waits before it counts again after that failed.
#[cfg(not(test))]
const INBOX_RETRY: Duration = Duration::from_secs(5);
/// Tests wait for the retry in real time.
#[cfg(test)]
const INBOX_RETRY: Duration = Duration::from_millis(200);

/// The largest message a tab may send. Its messages are a few short fields.
const MAX_MESSAGE_BYTES: usize = 4 * 1024;

/// The most projects one socket follows at once.
const MAX_SUBSCRIPTIONS: usize = 16;

/// Deliveries waiting for the socket before the subscriptions wait too.
const OUTBOX_CAPACITY: usize = 64;

/// The longest display name or view a tab may report, in characters.
const MAX_PRESENCE_TEXT: usize = 120;

/// Numbers the sockets, so a viewer is known by its socket.
static NEXT_SOCKET: AtomicU64 = AtomicU64::new(1);

/// The close code sent when the server shuts down: "service restart", so
/// the tab reconnects.
const SERVICE_RESTART: u16 = 1012;

/// The close code sent when the socket's session ended: the tab reconnects
/// at once, as whoever it is by now.
const SIGNED_OUT: u16 = 4401;

/// The close code sent when the server cannot tell whether the socket may go
/// on ("internal error"): the tab reconnects after a while.
const INTERNAL_ERROR: u16 = 1011;

/// Gauge of open live sockets.
pub(crate) const LIVE_SOCKETS_METRIC: &str = "rhizome_live_sockets";

/// Handles `GET /api/live`: upgrades to the live socket.
pub(crate) async fn live(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !same_origin(&headers) {
        return message_response(
            StatusCode::FORBIDDEN,
            "live updates are only served to the Rhizome app",
        );
    }
    let caller = caller.map(|Extension(caller)| caller);
    upgrade
        .max_message_size(MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| serve(socket, state, caller))
}

/// Whether the upgrade comes from a page on this server's own origin: the
/// same scheme, host and port. An upgrade without an `Origin` header does
/// not come from a browser page, so it cannot ride on a visitor's cookie,
/// and is let through.
///
/// The server itself speaks plain HTTP. A proxy that serves it over HTTPS
/// says so in `x-forwarded-proto`, which a page cannot set on a WebSocket.
/// Without that header the scheme is not known, and only the host and the
/// port are compared, each origin with its own scheme's default port.
fn same_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN) else {
        return true;
    };
    let host = headers
        .get(header::HOST)
        .and_then(|host| host.to_str().ok());
    let origin = origin
        .to_str()
        .ok()
        .and_then(|origin| url::Url::parse(origin).ok());
    let (Some(host), Some(origin)) = (host, origin) else {
        return false;
    };
    let Some(name) = origin.host_str() else {
        return false;
    };
    let forwarded = headers
        .get("x-forwarded-proto")
        .and_then(|proto| proto.to_str().ok())
        // The first one is what the browser used.
        .and_then(|proto| proto.split(',').next());
    if forwarded.is_some_and(|proto| !proto.trim().eq_ignore_ascii_case(origin.scheme())) {
        return false;
    }
    let host = host.trim();
    let bare = origin.port().is_none() && host.eq_ignore_ascii_case(name);
    let with_port = origin
        .port_or_known_default()
        .is_some_and(|port| host.eq_ignore_ascii_case(&format!("{name}:{port}")));
    bare || with_port
}

/// What a tab sends.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum ClientMessage {
    /// Names the tab.
    Hello {
        /// The tab id, as `x-rhizome-tab` carries it.
        tab: Option<String>,
    },
    /// Starts following a project.
    Subscribe {
        /// `<namespace>/<slug>`.
        project: String,
        /// What the tab shows of it.
        view: Option<String>,
    },
    /// Stops following a project.
    Unsubscribe {
        /// `<namespace>/<slug>`.
        project: String,
    },
    /// Asks for a pong.
    Ping,
    /// What the tab shows, for others' list of who is viewing.
    Presence {
        /// The tab's display name, used without an account.
        name: Option<String>,
        /// The project `view` is about, `<namespace>/<slug>`. Its viewers
        /// alone are told the view; without it, or when the tab does not
        /// follow it, nobody is.
        project: Option<String>,
        /// What the tab shows of `project`.
        view: Option<String>,
        /// Whether the tab is in the background.
        #[serde(default)]
        hidden: bool,
    },
}

/// What a subscription hands the socket.
#[derive(Debug)]
enum Delivery {
    /// A notice, in order.
    Notice(Notice),
    /// Notices were lost: read the project again.
    Lagged,
}

/// A delivery on its way to the socket.
#[derive(Debug)]
struct Parcel {
    /// The project it is about.
    project: ProjectAddress,
    /// The number of the task that sent it (see [`Following`]).
    forwarder: u64,
    /// What it brings.
    delivery: Delivery,
}

/// One followed project: the task that hands its notices to the socket.
/// Dropping it ends the subscription.
#[derive(Debug)]
struct Following {
    /// The task's number: what an earlier task of the same project still
    /// has queued is stale.
    forwarder: u64,
    /// The forwarding task.
    task: JoinHandle<()>,
    /// What the tab shows of the project, which only its viewers are told.
    view: Option<String>,
}

impl Drop for Following {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Why the socket stops.
#[derive(Debug)]
struct Closed;

/// One open socket: who is on the other end and what they follow.
struct Connection {
    /// The server state, for reads.
    state: AppState,
    /// Who opened the socket, with the tab from `hello`.
    caller: Option<Caller>,
    /// The followed projects.
    subscriptions: HashMap<ProjectAddress, Following>,
    /// How many forwarding tasks were started, which numbers them.
    forwarders: u64,
    /// Where the forwarding tasks deliver.
    outbox: mpsc::Sender<Parcel>,
    /// The account's unread count as last sent, if any was.
    unread: Option<i64>,
    /// When to count what is unread (again), if at all.
    count_at: Option<tokio::time::Instant>,
    /// This socket's number among the viewers.
    id: u64,
    /// What the tab last said it shows.
    presence: Presence,
}

/// What a tab says about itself for the list of who is viewing, whichever
/// project it is. What it shows belongs to one project (see [`Following`]).
#[derive(Debug, Default)]
struct Presence {
    /// Its display name.
    name: Option<String>,
    /// Whether it is in the background.
    hidden: bool,
}

/// `text` trimmed and cut to [`MAX_PRESENCE_TEXT`] characters; `None` when
/// empty.
fn presence_text(text: Option<String>) -> Option<String> {
    let text = text?;
    let text: String = text.trim().chars().take(MAX_PRESENCE_TEXT).collect();
    (!text.is_empty()).then_some(text)
}

/// One person viewing a project, as a tab is told.
#[derive(Debug, Default)]
struct Person {
    /// The name shown.
    name: String,
    /// Whether it is a guest account.
    guest: bool,
    /// What one of their visible tabs (or any, when all are hidden) shows.
    view: Option<String>,
    /// Whether all their tabs are in the background.
    hidden: bool,
    /// Whether one of their tabs holds the lock.
    holding: bool,
}

/// Counts an open socket in the gauge until dropped.
struct OpenSocket;

impl OpenSocket {
    /// Counts one more open socket.
    fn new() -> Self {
        metrics::gauge!(LIVE_SOCKETS_METRIC).increment(1.0);
        Self
    }
}

impl Drop for OpenSocket {
    fn drop(&mut self) {
        metrics::gauge!(LIVE_SOCKETS_METRIC).decrement(1.0);
    }
}

/// Runs one socket until the tab goes away or the server shuts down.
async fn serve(mut socket: WebSocket, state: AppState, caller: Option<Caller>) {
    let _open = OpenSocket::new();
    let (outbox, mut inbox) = mpsc::channel(OUTBOX_CAPACITY);
    let mut connection = Connection {
        state,
        caller,
        subscriptions: HashMap::new(),
        forwarders: 0,
        outbox,
        unread: None,
        count_at: None,
        id: NEXT_SOCKET.fetch_add(1, Ordering::Relaxed),
        presence: Presence::default(),
    };
    // Watch before reading, so a change in between is not lost.
    let mut signals = Signals {
        inbox: connection.watch_inbox(),
        sessions: connection.state.hub.sessions_signal(),
        shutdown: connection.state.hub.shutdown_signal(),
    };
    if signals.inbox.is_some() {
        connection.unread = connection.read_unread().await;
    }
    let mut welcome = Map::from_iter([
        ("type".to_owned(), json!("welcome")),
        ("session".to_owned(), json!(connection.caller.is_some())),
        ("account".to_owned(), json!(connection.handle_of_account())),
    ]);
    if let Some(unread) = connection.unread {
        welcome.insert("unread".to_owned(), json!(unread));
    }
    let welcome = Value::Object(welcome);
    if send(&mut socket, &welcome).await.is_ok() {
        let _ = connection.run(&mut socket, &mut inbox, &mut signals).await;
    }
    for (project, _) in connection.subscriptions.drain() {
        connection.state.hub.remove_viewer(&project, connection.id);
    }
}

/// What a socket watches besides the projects it follows.
struct Signals {
    /// The account's inbox changed; `None` for a caller without one.
    inbox: Option<tokio::sync::watch::Receiver<()>>,
    /// Someone's session may have ended.
    sessions: tokio::sync::watch::Receiver<u64>,
    /// The server shuts down.
    shutdown: tokio::sync::watch::Receiver<bool>,
}

impl Connection {
    /// The socket's main loop.
    async fn run(
        &mut self,
        socket: &mut WebSocket,
        inbox: &mut mpsc::Receiver<Parcel>,
        signals: &mut Signals,
    ) -> Result<(), Closed> {
        let mut ping = tokio::time::interval(PING_INTERVAL);
        // The first ping goes out one interval from now, not at once.
        ping.reset();
        let mut heard = Instant::now();
        let mut renewal = tokio::time::interval(LEASE_RENEWAL);
        renewal.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut session_check = tokio::time::interval(SESSION_CHECK);
        session_check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                // In order: nothing is passed on before a session that may
                // have ended is checked.
                biased;
                Ok(()) = signals.sessions.changed() => self.check_session(socket).await?,
                _ = session_check.tick() => self.check_session(socket).await?,
                () = until_shut_down(&mut signals.shutdown) => {
                    return Err(close(socket, SERVICE_RESTART, "the server is restarting").await);
                }
                _ = renewal.tick() => self.renew_leases().await,
                message = socket.recv() => {
                    let Some(Ok(message)) = message else { return Err(Closed) };
                    heard = Instant::now();
                    match message {
                        Message::Text(text) => self.handle(socket, text.as_str()).await?,
                        Message::Binary(_) => {
                            error(socket, "messages are JSON text").await?;
                        }
                        Message::Ping(_) | Message::Pong(_) => {}
                        Message::Close(_) => return Ok(()),
                    }
                }
                Some(parcel) = inbox.recv() => {
                    self.deliver(socket, parcel).await?;
                }
                () = until_changed(&mut signals.inbox) => {
                    // Not pushed back by the next change, so that a steady
                    // stream of them is still counted.
                    self.count_in(INBOX_SETTLE);
                }
                () = until(self.count_at) => self.send_unread(socket).await?,
                _ = ping.tick() => {
                    if heard.elapsed() > IDLE_LIMIT {
                        return Err(Closed);
                    }
                    socket.send(Message::Ping(Bytes::default())).await.map_err(|_| Closed)?;
                }
            }
        }
    }

    /// Renews the lease of every lock this tab holds on a project it
    /// follows. The renewal keeps the lock's holder as the lock has it: the
    /// socket cannot carry the tab's display name, so its own would replace
    /// the name others see.
    async fn renew_leases(&self) {
        for project in self.subscriptions.keys() {
            self.renew_lease(project).await;
        }
    }

    /// Renews the lease on `project` when this tab holds it. Whoever may not
    /// edit it any more lets go of the lock instead.
    async fn renew_lease(&self, project: &ProjectAddress) {
        if let Some(holder) = self.held(project)
            && let Err(err) = self.state.store.heartbeat(project, &holder).await
        {
            tracing::warn!(%project, %err, "cannot renew a lease for a live socket");
        }
    }

    /// The lock's holder when it is this tab that holds `project`.
    fn held(&self, project: &ProjectAddress) -> Option<Holder> {
        let caller = self.caller.as_ref().filter(|caller| caller.tab.is_some())?;
        let lock = self.state.store.lock_info(project)?;
        (lock.holder.id == caller.holder().id).then_some(lock.holder)
    }

    /// The handle of the account behind the socket, if any.
    fn handle_of_account(&self) -> Option<&str> {
        Some(&self.caller.as_ref()?.account.as_ref()?.user.handle)
    }

    /// Checks that the session the socket came with still lives, picking up
    /// changes of its account. Closes the socket when it does not, or when
    /// that cannot be told.
    async fn check_session(&mut self, socket: &mut WebSocket) -> Result<(), Closed> {
        let Some(accounts) = self.state.store.accounts() else {
            return Ok(());
        };
        let Some(caller) = &mut self.caller else {
            return Ok(());
        };
        let Some(account) = &mut caller.account else {
            return Ok(());
        };
        match accounts.session_user(account.session_id).await {
            Ok(Some(user)) => {
                if account.user != user {
                    caller.name.clone_from(&user.display_name);
                    account.user = user;
                    self.announce_everywhere();
                }
                Ok(())
            }
            Ok(None) => {
                for project in self.subscriptions.keys() {
                    // Ignoring the answer: letting go comes first, and it
                    // only fails to read a project the account cannot see.
                    if let Some(holder) = self.held(project) {
                        let _ = self.state.store.release_lock(project, &holder).await;
                    }
                }
                Err(close(socket, SIGNED_OUT, "the session ended").await)
            }
            Err(err) => {
                tracing::error!(%err, "cannot check the session of a live socket");
                Err(close(socket, INTERNAL_ERROR, "cannot check the session").await)
            }
        }
    }

    /// What to watch to learn that the caller's inbox changed, or `None`
    /// when they have no inbox (signed out, folder mode).
    fn watch_inbox(&self) -> Option<tokio::sync::watch::Receiver<()>> {
        let account = self.caller.as_ref()?.account.as_ref()?;
        Some(self.state.store.inboxes()?.watch(account.user.id))
    }

    /// Counts what is unread `wait` from now, unless that is due already.
    fn count_in(&mut self, wait: Duration) {
        if self.count_at.is_none() {
            self.count_at = tokio::time::Instant::now().checked_add(wait);
        }
    }

    /// The caller's unread notification count. When it cannot be read, that
    /// is `None` and tried again after [`INBOX_RETRY`].
    async fn read_unread(&mut self) -> Option<i64> {
        self.count_at = None;
        let actor: Actor = self.caller.as_ref().and_then(Caller::actor)?;
        match self.state.store.unread(&actor).await {
            Ok(unread) => Some(unread),
            Err(err) => {
                tracing::warn!(%err, "cannot count what is unread for a live socket");
                self.count_in(INBOX_RETRY);
                None
            }
        }
    }

    /// Counts what is unread again and tells the tab when that moved.
    async fn send_unread(&mut self, socket: &mut WebSocket) -> Result<(), Closed> {
        let Some(unread) = self.read_unread().await else {
            return Ok(());
        };
        if self.unread == Some(unread) {
            return Ok(());
        }
        self.unread = Some(unread);
        send(socket, &json!({"type": "inbox", "unread": unread})).await
    }

    /// Acts on one message from the tab.
    async fn handle(&mut self, socket: &mut WebSocket, text: &str) -> Result<(), Closed> {
        let message = match serde_json::from_str::<ClientMessage>(text) {
            Ok(message) => message,
            Err(err) => return error(socket, &format!("unexpected message: {err}")).await,
        };
        match message {
            ClientMessage::Hello { tab } => {
                if let Some(caller) = &mut self.caller {
                    caller.tab = tab.as_deref().and_then(valid_tab);
                }
                // `lockedByYou` may read differently for the named tab.
                let followed: Vec<ProjectAddress> = self.subscriptions.keys().cloned().collect();
                self.renew_leases().await;
                for project in followed {
                    self.send_state(socket, &project).await?;
                }
                self.announce_everywhere();
                Ok(())
            }
            ClientMessage::Subscribe { project, view } => {
                let Some(project) = ProjectAddress::parse(&project) else {
                    return error(socket, "a project is `<namespace>/<slug>`").await;
                };
                self.subscribe(socket, project, presence_text(view)).await
            }
            ClientMessage::Unsubscribe { project } => {
                if let Some(project) = ProjectAddress::parse(&project) {
                    self.unsubscribe(&project);
                }
                Ok(())
            }
            ClientMessage::Ping => send(socket, &json!({"type": "pong"})).await,
            ClientMessage::Presence {
                name,
                project,
                view,
                hidden,
            } => {
                self.presence = Presence {
                    name: presence_text(name),
                    hidden,
                };
                let project = project.as_deref().and_then(ProjectAddress::parse);
                if let Some(project) = project
                    && let Some(following) = self.subscriptions.get_mut(&project)
                {
                    following.view = presence_text(view);
                }
                self.announce_everywhere();
                Ok(())
            }
        }
    }

    /// Starts following `project`, then sends its state. Subscribing first
    /// means a change between the two is never lost, at worst told twice.
    /// A tab that comes back holding the lock may be seconds from losing it,
    /// so its lease is renewed at once, not at the next [`LEASE_RENEWAL`].
    async fn subscribe(
        &mut self,
        socket: &mut WebSocket,
        project: ProjectAddress,
        view: Option<String>,
    ) -> Result<(), Closed> {
        if let Some(following) = self.subscriptions.get_mut(&project) {
            following.view = view;
        } else {
            if self.subscriptions.len() >= MAX_SUBSCRIPTIONS {
                return error(socket, "too many projects followed on one socket").await;
            }
            self.forward(&project, view);
        }
        self.renew_lease(&project).await;
        self.send_state(socket, &project).await?;
        // The state may have ended the subscription (no access).
        if self.subscriptions.contains_key(&project) {
            self.announce(&project);
            self.send_presence(socket, &project).await?;
        }
        Ok(())
    }

    /// Hands `project`'s notices from now on to the socket. What an earlier
    /// task of the same project still has queued is dropped.
    fn forward(&mut self, project: &ProjectAddress, view: Option<String>) {
        self.forwarders = self.forwarders.wrapping_add(1);
        let following = Following {
            forwarder: self.forwarders,
            task: forward(
                &self.state.hub,
                project,
                self.forwarders,
                self.outbox.clone(),
            ),
            view,
        };
        self.subscriptions.insert(project.clone(), following);
    }

    /// Reads `project` again for a tab that missed some of its notices. The
    /// ones still queued are older than what is read now and would undo it,
    /// so following starts over first.
    async fn recover(
        &mut self,
        socket: &mut WebSocket,
        project: &ProjectAddress,
    ) -> Result<(), Closed> {
        let following = self.subscriptions.get_mut(project);
        let view = following.and_then(|following| following.view.take());
        self.forward(project, view);
        self.send_state(socket, project).await?;
        // The state may have ended the subscription (no access).
        if self.subscriptions.contains_key(project) {
            self.send_presence(socket, project).await?;
        }
        Ok(())
    }

    /// Stops following `project`.
    fn unsubscribe(&mut self, project: &ProjectAddress) {
        if self.subscriptions.remove(project).is_some() {
            self.state.hub.remove_viewer(project, self.id);
        }
    }

    /// This tab as the other viewers of `project` see it, when it has a
    /// session.
    fn viewer(&self, project: &ProjectAddress) -> Option<Viewer> {
        let caller = self.caller.as_ref()?;
        let (person, name, guest) = caller.account.as_ref().map_or_else(
            || {
                let name = self
                    .presence
                    .name
                    .clone()
                    .unwrap_or_else(|| caller.name.clone());
                (format!("session:{}", caller.session), name, false)
            },
            |account| {
                (
                    format!("user:{}", account.user.id),
                    account.user.display_name.clone(),
                    account.user.is_guest,
                )
            },
        );
        Some(Viewer {
            person,
            name,
            guest,
            view: self
                .subscriptions
                .get(project)
                .and_then(|following| following.view.clone()),
            hidden: self.presence.hidden,
            holder: caller.tab.is_some().then(|| caller.holder().id),
        })
    }

    /// Tells the hub what this tab shows of `project`.
    fn announce(&self, project: &ProjectAddress) {
        if let Some(viewer) = self.viewer(project) {
            self.state.hub.set_viewer(project, self.id, viewer);
        }
    }

    /// [`Connection::announce`] for every followed project.
    fn announce_everywhere(&self) {
        for project in self.subscriptions.keys() {
            self.announce(project);
        }
    }

    /// Sends who else views `project`: one entry per person, without this
    /// tab's own, sorted by name.
    async fn send_presence(
        &self,
        socket: &mut WebSocket,
        project: &ProjectAddress,
    ) -> Result<(), Closed> {
        let me = self.viewer(project).map(|viewer| viewer.person);
        let holder = self
            .state
            .store
            .lock_info(project)
            .map(|lock| lock.holder.id);
        let mut people: BTreeMap<String, Person> = BTreeMap::new();
        let mut viewers = self.state.hub.viewers(project);
        // Visible tabs first, so a person's view is one they look at.
        viewers.sort_by_key(|(socket, viewer)| (viewer.hidden, *socket));
        for (_, viewer) in viewers {
            if Some(&viewer.person) == me.as_ref() {
                continue;
            }
            let holding = holder.is_some() && viewer.holder == holder;
            let person = people.entry(viewer.person).or_insert_with(|| Person {
                name: viewer.name,
                guest: viewer.guest,
                view: viewer.view.clone(),
                hidden: true,
                holding: false,
            });
            person.hidden &= viewer.hidden;
            person.holding |= holding;
            if person.view.is_none() {
                person.view = viewer.view;
            }
        }
        let mut people: Vec<Person> = people.into_values().collect();
        people.sort_by(|a, b| a.name.cmp(&b.name));
        let viewers: Vec<Value> = people
            .into_iter()
            .map(|person| {
                json!({
                    "name": person.name,
                    "guest": person.guest,
                    "view": person.view,
                    "hidden": person.hidden,
                    "holding": person.holding,
                })
            })
            .collect();
        let fields = Map::from_iter([("viewers".to_owned(), json!(viewers))]);
        send(socket, &message("presence", project, fields)).await
    }

    /// Sends `project`'s state as this caller sees it, or, when they may
    /// not see it, where it went or that it is unavailable, ending the
    /// subscription.
    async fn send_state(
        &mut self,
        socket: &mut WebSocket,
        project: &ProjectAddress,
    ) -> Result<(), Closed> {
        let store = Arc::clone(&self.state.store);
        match project_state_fields(store.as_ref(), project, self.caller.as_ref()).await {
            Ok(fields) => send(socket, &message("state", project, fields)).await,
            Err(StateError::Unreadable(ProjectError::Unknown(_))) => {
                self.send_gone(socket, project).await
            }
            // Whether the caller may (still) see the project is not known.
            Err(StateError::Unreadable(err)) => {
                tracing::error!(%project, %err, "cannot read a project for a live socket");
                Err(close(socket, INTERNAL_ERROR, "cannot read the project").await)
            }
            Err(StateError::Manage(err)) => {
                tracing::error!(%project, %err, "cannot read a project's state for a live socket");
                Err(close(socket, INTERNAL_ERROR, "cannot read the project's state").await)
            }
        }
    }

    /// Ends the subscription to `project`, which this caller cannot see (any
    /// more) at that address, and tells the tab where it went, when they may
    /// see it there.
    async fn send_gone(
        &mut self,
        socket: &mut WebSocket,
        project: &ProjectAddress,
    ) -> Result<(), Closed> {
        self.unsubscribe(project);
        let viewer = self.caller.as_ref().and_then(Caller::actor);
        match self.state.store.moved_to(project, viewer.as_ref()).await {
            Ok(Some(to)) => send(socket, &moved(project, &to)).await,
            Ok(None) => send(socket, &message("unavailable", project, Map::new())).await,
            Err(err) => {
                tracing::error!(%project, ?err, "failed to look up a moved project");
                send(socket, &message("unavailable", project, Map::new())).await
            }
        }
    }

    /// Passes one delivery on to the tab, personalised for it.
    async fn deliver(&mut self, socket: &mut WebSocket, parcel: Parcel) -> Result<(), Closed> {
        let Parcel {
            project,
            forwarder,
            delivery,
        } = parcel;
        // A delivery that raced an unsubscribe or a recovery is stale.
        let current = self.subscriptions.get(&project);
        if current.is_none_or(|following| following.forwarder != forwarder) {
            return Ok(());
        }
        let notice = match delivery {
            Delivery::Notice(notice) => notice,
            Delivery::Lagged => return self.recover(socket, &project).await,
        };
        match notice {
            Notice::Saved {
                version,
                by,
                change,
            } => {
                let yours = self
                    .caller
                    .as_ref()
                    .is_some_and(|caller| caller.holder().id == by);
                let mut fields = Map::from_iter([
                    ("version".to_owned(), json!(version)),
                    ("yours".to_owned(), json!(yours)),
                ]);
                if let Some(change) = change {
                    fields.insert("previous".to_owned(), json!(change.previous));
                    fields.insert("paths".to_owned(), json!(change.paths));
                }
                send(socket, &message("saved", &project, fields)).await
            }
            Notice::Lock(info) => {
                let fields = lock_fields(info.as_ref(), self.caller.as_ref());
                send(socket, &message("lock", &project, fields)).await?;
                // Who holds it shows in the list of viewers too.
                self.send_presence(socket, &project).await
            }
            Notice::Presence => self.send_presence(socket, &project).await,
            Notice::Moved { to } => {
                // It may have moved out of the caller's sight.
                let viewer = self.caller.as_ref().and_then(Caller::actor);
                if self.state.store.project(&to, viewer.as_ref()).await.is_ok() {
                    self.unsubscribe(&project);
                    send(socket, &moved(&project, &to)).await
                } else {
                    self.send_gone(socket, &project).await
                }
            }
            Notice::Deleted => {
                self.unsubscribe(&project);
                send(socket, &message("deleted", &project, Map::new())).await
            }
            Notice::Refresh => {
                // An Editor made a Viewer lets go of the lock at once.
                self.renew_lease(&project).await;
                self.send_state(socket, &project).await
            }
            Notice::Cursors(cursors) => {
                let fields = Map::from_iter([
                    ("threads".to_owned(), json!(cursors.threads)),
                    ("activity".to_owned(), json!(cursors.activity)),
                ]);
                send(socket, &message("cursors", &project, fields)).await
            }
        }
    }
}

/// Waits for the next change of an inbox, for ever without one.
async fn until_changed(inbox: &mut Option<tokio::sync::watch::Receiver<()>>) {
    if let Some(changes) = inbox
        && changes.changed().await.is_ok()
    {
        return;
    }
    std::future::pending::<()>().await;
}

/// Waits until `at`, for ever without one.
async fn until(at: Option<tokio::time::Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

/// Starts the task that hands `project`'s notices to the socket's outbox.
/// Aborting it ends the subscription.
fn forward(
    hub: &Hub,
    project: &ProjectAddress,
    forwarder: u64,
    outbox: mpsc::Sender<Parcel>,
) -> JoinHandle<()> {
    let mut subscription = hub.subscribe(project);
    let project = project.clone();
    tokio::spawn(async move {
        loop {
            let delivery = match subscription.receiver.recv().await {
                Ok(notice) => Delivery::Notice(notice),
                Err(RecvError::Lagged(_)) => Delivery::Lagged,
                Err(RecvError::Closed) => return,
            };
            let parcel = Parcel {
                project: project.clone(),
                forwarder,
                delivery,
            };
            if outbox.send(parcel).await.is_err() {
                return;
            }
        }
    })
}

/// A server message: `type`, `project` and `fields`.
fn message(kind: &str, project: &ProjectAddress, fields: Map<String, Value>) -> Value {
    let mut body = Map::from_iter([
        ("type".to_owned(), json!(kind)),
        ("project".to_owned(), json!(project.to_string())),
    ]);
    body.extend(fields);
    Value::Object(body)
}

/// The news that `project` now lives at `to`.
fn moved(project: &ProjectAddress, to: &ProjectAddress) -> Value {
    let fields = Map::from_iter([("to".to_owned(), json!(to.to_string()))]);
    message("moved", project, fields)
}

/// Closes the socket with `code` and `reason`.
async fn close(socket: &mut WebSocket, code: u16, reason: &'static str) -> Closed {
    let frame = CloseFrame {
        code,
        reason: Utf8Bytes::from_static(reason),
    };
    let _ = socket.send(Message::Close(Some(frame))).await;
    Closed
}

/// Sends `value` as a text message.
async fn send(socket: &mut WebSocket, value: &Value) -> Result<(), Closed> {
    socket
        .send(Message::text(value.to_string()))
        .await
        .map_err(|_| Closed)
}

/// Tells the tab its message was not understood; the socket stays open.
async fn error(socket: &mut WebSocket, text: &str) -> Result<(), Closed> {
    send(socket, &json!({"type": "error", "message": text})).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::body::Body;
    use axum::http::{HeaderValue, Request};
    use futures_util::{SinkExt as _, StreamExt as _};
    use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
    use tokio_tungstenite::tungstenite::{self, Message as WireMessage};
    use tower::ServiceExt as _;

    use crate::server::{Mode, live_app};
    use crate::sessions::{CSRF_HEADER, NAME_HEADER, TAB_HEADER};

    fn headers(pairs: &[(header::HeaderName, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.insert(name.clone(), HeaderValue::from_str(value).unwrap());
        }
        map
    }

    #[test]
    fn only_pages_of_this_origin_may_open_a_socket() {
        let same = |origin: &str, host: &str| {
            same_origin(&headers(&[(header::ORIGIN, origin), (header::HOST, host)]))
        };
        assert!(same("http://localhost:8080", "localhost:8080"));
        assert!(same("https://rhizome.example", "rhizome.example"));
        assert!(same("https://rhizome.example", "rhizome.example:443"));
        assert!(same("https://Rhizome.Example", "rhizome.example"));
        assert!(same("http://[::1]:8080", "[::1]:8080"));

        assert!(!same("https://evil.example", "rhizome.example"));
        assert!(!same("https://rhizome.example.evil", "rhizome.example"));
        assert!(!same("http://localhost:5173", "localhost:8080"));
        assert!(!same("null", "rhizome.example"));
        assert!(!same_origin(&headers(&[(
            header::ORIGIN,
            "https://rhizome.example"
        )])));
        // Behind a proxy the scheme has to match too.
        let proxied = |origin: &str, proto: &str| {
            let mut map = headers(&[(header::ORIGIN, origin), (header::HOST, "rhizome.example")]);
            map.insert("x-forwarded-proto", HeaderValue::from_str(proto).unwrap());
            same_origin(&map)
        };
        assert!(proxied("https://rhizome.example", "https"));
        assert!(proxied("https://rhizome.example", "HTTPS, http"));
        assert!(proxied("http://rhizome.example", "http"));
        assert!(!proxied("http://rhizome.example", "https"));
        assert!(!proxied("https://rhizome.example", "http"));
        // Not a browser page: nothing to hijack.
        assert!(same_origin(&headers(&[(header::HOST, "rhizome.example")])));
    }

    /// The app served on a free local port, with its hub.
    struct Server {
        app: Router,
        hub: Hub,
        store: Arc<dyn crate::store::Store>,
        port: u16,
    }

    impl Server {
        async fn start(store: Arc<dyn crate::store::Store>) -> Self {
            let (app, hub) = live_app(Arc::clone(&store), None);
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            tokio::spawn(axum::serve(listener, app.clone()).into_future());
            Self {
                app,
                hub,
                store,
                port,
            }
        }

        /// Folder mode over a data dir holding `drone`.
        async fn folder(tmp: &tempfile::TempDir) -> Self {
            std::fs::create_dir_all(tmp.path().join("drone")).unwrap();
            std::fs::write(tmp.path().join("drone/main.hcl"), "system \"q\" {}\n").unwrap();
            Self::start(Arc::new(crate::store::FolderStore::new(
                tmp.path().to_path_buf(),
            )))
            .await
        }

        /// Database mode over a fresh data dir in `tmp`.
        async fn database(tmp: &tempfile::TempDir) -> Self {
            Self::start(
                Mode::Database(tmp.path().join("data"))
                    .store()
                    .await
                    .unwrap(),
            )
            .await
        }

        fn origin(&self) -> String {
            format!("http://127.0.0.1:{}", self.port)
        }
    }

    /// One browser tab: its session cookie (once it has one) and tab id.
    struct Tab {
        app: Router,
        cookie: Option<String>,
        id: String,
    }

    impl Tab {
        fn new(server: &Server, name: &str) -> Self {
            Self {
                app: server.app.clone(),
                cookie: None,
                id: format!("{name}-tab"),
            }
        }

        /// Sends a REST request as this tab, keeping the cookie it gets.
        async fn send(
            &mut self,
            method: &str,
            uri: &str,
            body: Option<Value>,
        ) -> (StatusCode, Value) {
            let mut builder = Request::builder()
                .method(method)
                .uri(uri)
                .header(TAB_HEADER, &self.id)
                .header(NAME_HEADER, self.id.trim_end_matches("-tab"))
                .header(CSRF_HEADER, "1")
                .header(header::CONTENT_TYPE, "application/json");
            if let Some(cookie) = &self.cookie {
                builder = builder.header(header::COOKIE, cookie);
            }
            let body = body.map_or_else(Body::empty, |body| Body::from(body.to_string()));
            let response = self
                .app
                .clone()
                .oneshot(builder.body(body).unwrap())
                .await
                .unwrap();
            if let Some(set) = response.headers().get(header::SET_COOKIE) {
                self.cookie = Some(set.to_str().unwrap().split(';').next().unwrap().to_owned());
            }
            let status = response.status();
            let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
                .await
                .unwrap();
            (
                status,
                serde_json::from_slice(&bytes).unwrap_or(Value::Null),
            )
        }

        /// The handle of this browser's account (database mode), making a
        /// guest account first.
        async fn handle(&mut self) -> String {
            let (status, me) = self.send("PATCH", "/api/me", Some(json!({}))).await;
            assert_eq!(status, StatusCode::OK);
            me["user"]["handle"].as_str().unwrap().to_owned()
        }

        /// Opens this tab's live socket, leaving the welcome unread.
        async fn open_raw(&self, server: &Server) -> Socket {
            let mut request = format!("ws://127.0.0.1:{}/api/live", server.port)
                .into_client_request()
                .unwrap();
            let wire = request.headers_mut();
            wire.insert(header::ORIGIN, server.origin().parse().unwrap());
            if let Some(cookie) = &self.cookie {
                wire.insert(header::COOKIE, cookie.parse().unwrap());
            }
            let (stream, _) = tokio_tungstenite::connect_async(request).await.unwrap();
            Socket { stream }
        }

        /// Opens this tab's live socket, says hello and reads the welcome.
        async fn open(&self, server: &Server) -> Socket {
            let mut socket = self.open_raw(server).await;
            let welcome = socket.next().await;
            assert_eq!(welcome["type"], json!("welcome"));
            assert_eq!(welcome["session"], json!(self.cookie.is_some()));
            socket.send(json!({"type": "hello", "tab": self.id})).await;
            socket
        }
    }

    type Stream = tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >;

    /// A test's end of a live socket.
    struct Socket {
        stream: Stream,
    }

    impl Socket {
        async fn send(&mut self, value: Value) {
            self.stream
                .send(WireMessage::text(value.to_string()))
                .await
                .unwrap();
        }

        /// The next JSON message other than a `presence` list, which comes
        /// with every subscription and lock change (see
        /// [`Socket::next_presence`]); fails after 5 s.
        async fn next(&mut self) -> Value {
            loop {
                let message = self.next_any().await;
                if message["type"] != json!("presence") {
                    return message;
                }
            }
        }

        /// The next `presence` list's viewers, skipping anything else.
        async fn next_presence(&mut self) -> Value {
            loop {
                let message = self.next_any().await;
                if message["type"] == json!("presence") {
                    return message["viewers"].clone();
                }
            }
        }

        /// The next JSON message, skipping pings; fails after 5 s.
        async fn next_any(&mut self) -> Value {
            let wait = async {
                loop {
                    match self.stream.next().await.unwrap().unwrap() {
                        WireMessage::Text(text) => return serde_json::from_str(&text).unwrap(),
                        WireMessage::Ping(_) | WireMessage::Pong(_) => {}
                        other => panic!("unexpected frame {other:?}"),
                    }
                }
            };
            tokio::time::timeout(Duration::from_secs(5), wait)
                .await
                .expect("a message within 5 s")
        }

        /// The next message that is not a `lock`: a rename or delete
        /// takes the lock for a moment, and the sweeper may catch it.
        async fn next_but_lock(&mut self) -> Value {
            loop {
                let message = self.next().await;
                if message["type"] != json!("lock") {
                    return message;
                }
            }
        }

        /// Subscribes to `project` and answers its first `state`.
        async fn follow(&mut self, project: &str) -> Value {
            self.send(json!({"type": "subscribe", "project": project}))
                .await;
            self.next().await
        }

        /// Asserts nothing arrives for a moment.
        /// (`presence` lists aside, which follow every lock change).
        async fn quiet(&mut self) {
            loop {
                let next =
                    tokio::time::timeout(Duration::from_millis(200), self.stream.next()).await;
                let Ok(frame) = next else { return };
                if let Some(Ok(WireMessage::Text(text))) = &frame
                    && serde_json::from_str::<Value>(text).unwrap()["type"] == json!("presence")
                {
                    continue;
                }
                panic!("unexpected message {frame:?}");
            }
        }

        /// Reads `presence` lists until one satisfies `wanted`, and answers
        /// it; earlier lists may still be on their way.
        async fn presence_where(&mut self, mut wanted: impl FnMut(&Value) -> bool) -> Value {
            loop {
                let viewers = self.next_presence().await;
                if wanted(&viewers) {
                    return viewers;
                }
            }
        }
    }

    #[tokio::test]
    async fn a_watcher_follows_the_editors_lock_and_saves() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let mut alice = Tab::new(&server, "alice");
        let bob = Tab::new(&server, "bob");

        let mut watcher = bob.open(&server).await;
        let state = watcher.follow("local/drone").await;
        assert_eq!(state["type"], json!("state"));
        assert_eq!(state["project"], json!("local/drone"));
        assert_eq!(state["lockedBy"], json!(null));
        // Folder mode keeps no threads, so it has no cursors either.
        assert!(state.get("threads").is_none());
        let first = state["version"].as_str().unwrap().to_owned();

        let (status, _) = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(status, StatusCode::OK);
        let lock = watcher.next().await;
        assert_eq!(
            (
                lock["type"].clone(),
                lock["lockedBy"].clone(),
                lock["lockedByYou"].clone()
            ),
            (json!("lock"), json!("alice"), json!(false))
        );

        // The editor's own socket knows the lock and the save are hers.
        let mut editor = alice.open(&server).await;
        assert_eq!(
            editor.follow("local/drone").await["lockedByYou"],
            json!(true)
        );
        let files = json!({ "files": [{ "path": "main.hcl", "content": "system \"q2\" {}\n" }] });
        let (status, saved) = alice
            .send("PUT", "/api/projects/local/drone/files", Some(files))
            .await;
        assert_eq!(status, StatusCode::OK);
        let version = saved["version"].clone();
        assert_ne!(version, json!(first));
        for (socket, yours) in [(&mut watcher, false), (&mut editor, true)] {
            let notice = socket.next().await;
            assert_eq!(notice["type"], json!("saved"));
            assert_eq!(notice["version"], version);
            assert_eq!(notice["yours"], json!(yours));
        }

        alice
            .send("POST", "/api/projects/local/drone/release", None)
            .await;
        assert_eq!(watcher.next().await["lockedBy"], json!(null));
        watcher.quiet().await;
    }

    #[tokio::test]
    async fn watchers_learn_of_renames_and_deletes() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let mut alice = Tab::new(&server, "alice");
        let mut watcher = Tab::new(&server, "bob").open(&server).await;
        watcher.follow("local/drone").await;

        let (status, _) = alice
            .send(
                "PATCH",
                "/api/projects/local/drone",
                Some(json!({ "name": "Quad" })),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        let moved = watcher.next_but_lock().await;
        assert_eq!(moved["type"], json!("moved"));
        assert_eq!(moved["to"], json!("local/quad"));

        assert_eq!(watcher.follow("local/quad").await["type"], json!("state"));
        let (status, _) = alice.send("DELETE", "/api/projects/local/quad", None).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert_eq!(watcher.next_but_lock().await["type"], json!("deleted"));
        // Both subscriptions ended with the news.
        watcher.quiet().await;
        assert_eq!(server.hub.channel_count(), 0);

        // Following what does not exist says so.
        let unknown = watcher.follow("local/ghost").await;
        assert_eq!(
            (unknown["type"].clone(), unknown["project"].clone()),
            (json!("unavailable"), json!("local/ghost"))
        );
    }

    #[tokio::test]
    async fn viewers_see_the_lock_and_lose_the_project_with_their_role() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut alice = Tab::new(&server, "alice");
        let mut bob = Tab::new(&server, "bob");
        let handle = alice.handle().await;
        let bobs = bob.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        let files = json!({ "files": [{ "path": "main.hcl", "content": "" }] });
        assert_eq!(
            alice
                .send("PUT", &format!("{project}/files"), Some(files))
                .await
                .0,
            StatusCode::OK
        );
        alice
            .send("PATCH", &project, Some(json!({ "visibility": "private" })))
            .await;
        let members = format!("{project}/members");
        alice
            .send(
                "PUT",
                &members,
                Some(json!({ "handle": bobs, "role": "viewer" })),
            )
            .await;

        let mut watcher = bob.open(&server).await;
        let state = watcher.follow(&format!("{handle}/drone")).await;
        assert_eq!(state["role"], json!("viewer"));
        assert_eq!(state["lockedBy"], json!("alice"));
        assert_eq!(state["lockedByYou"], json!(false));
        assert_eq!(state["threads"], json!(0));

        // A page of another site cannot follow it with Bob's cookie.
        let mut forged = format!("ws://127.0.0.1:{}/api/live", server.port)
            .into_client_request()
            .unwrap();
        forged
            .headers_mut()
            .insert(header::ORIGIN, "https://evil.example".parse().unwrap());
        forged
            .headers_mut()
            .insert(header::COOKIE, bob.cookie.clone().unwrap().parse().unwrap());
        match tokio_tungstenite::connect_async(forged).await {
            Err(tungstenite::Error::Http(response)) => {
                assert_eq!(response.status(), StatusCode::FORBIDDEN);
            }
            other => panic!("expected a refusal, got {other:?}"),
        }

        // A new role reads as a new state; no role at all ends it.
        alice
            .send(
                "PUT",
                &members,
                Some(json!({ "handle": bobs, "role": "editor" })),
            )
            .await;
        // The new role also notifies Bob, on the account's own channel, so
        // the two messages come in no set order.
        let (first, second) = (watcher.next().await, watcher.next().await);
        let (state, inbox) = if first["type"] == json!("inbox") {
            (second, first)
        } else {
            (first, second)
        };
        assert_eq!(state["role"], json!("editor"));
        // The viewer role notified him already.
        assert_eq!(inbox, json!({"type": "inbox", "unread": 2}));
        let (status, _) = alice
            .send("DELETE", &format!("{members}/{bobs}"), None)
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert_eq!(watcher.next().await["type"], json!("unavailable"));
        watcher.quiet().await;
    }

    #[tokio::test]
    async fn comments_reach_the_thread_list_and_the_inbox_at_once() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = Tab::new(&server, "ada");
        let mut bob = Tab::new(&server, "bob");
        let handle = ada.handle().await;
        let bobs = bob.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        let files = json!({ "files": [{ "path": "main.hcl", "content": "" }] });
        assert_eq!(
            ada.send("PUT", &format!("{project}/files"), Some(files))
                .await
                .0,
            StatusCode::OK
        );
        ada.send("POST", &format!("{project}/release"), None).await;

        let mut socket = Tab::open_raw(&bob, &server).await;
        let welcome = socket.next().await;
        assert_eq!(welcome["unread"], json!(0));
        socket.send(json!({"type": "hello", "tab": bob.id})).await;
        let state = socket.follow(&format!("{handle}/drone")).await;
        let before = state["threads"].as_i64().unwrap();

        let thread = json!({
            "view": "main",
            "anchor": { "kind": "point", "x": 1, "y": 2 },
            "body": format!("@{bobs} have a look"),
        });
        let (status, _) = ada
            .send("POST", &format!("{project}/threads"), Some(thread))
            .await;
        assert_eq!(status, StatusCode::CREATED);
        let mut got = HashMap::new();
        while got.len() < 2 {
            let message = socket.next_but_lock().await;
            got.insert(message["type"].as_str().unwrap().to_owned(), message);
        }
        let cursors = &got["cursors"];
        assert_eq!(cursors["project"], json!(format!("{handle}/drone")));
        assert!(cursors["threads"].as_i64().unwrap() > before);
        assert_eq!(cursors["activity"], cursors["threads"]);
        assert_eq!(got["inbox"]["unread"], json!(1));

        // Reading it moves the count back; an unchanged count says nothing.
        let (status, _) = bob
            .send("PATCH", "/api/me/notifications", Some(json!({})))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(socket.next().await, json!({"type": "inbox", "unread": 0}));
        bob.send("PATCH", "/api/me/notifications", Some(json!({})))
            .await;
        socket.quiet().await;
    }

    #[tokio::test]
    async fn an_unread_count_that_cannot_be_read_is_read_again() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = Tab::new(&server, "ada");
        ada.handle().await;
        let pool = server.store.database_pool().unwrap();
        let rename = |from: &str, to: &str| format!("ALTER TABLE {from} RENAME TO {to}");
        sqlx::raw_sql(sqlx::AssertSqlSafe(rename("notifications", "away")))
            .execute(pool)
            .await
            .unwrap();

        let mut socket = ada.open_raw(&server).await;
        let welcome = socket.next().await;
        assert_eq!(welcome["type"], json!("welcome"));
        assert!(welcome.get("unread").is_none());

        sqlx::raw_sql(sqlx::AssertSqlSafe(rename("away", "notifications")))
            .execute(pool)
            .await
            .unwrap();
        assert_eq!(socket.next().await, json!({"type": "inbox", "unread": 0}));
        socket.quiet().await;
    }

    #[tokio::test]
    async fn an_open_socket_keeps_its_tabs_lease_and_a_closed_one_lets_it_lapse() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let drone = ProjectAddress::local("drone");
        let mut alice = Tab::new(&server, "alice");
        let (status, _) = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(status, StatusCode::OK);
        // The lock keeps an `Instant`; its wall-clock reading wobbles by
        // microseconds, so "unchanged" means within a few milliseconds.
        let expiry = || server.store.lock_info(&drone).unwrap().expires_at;
        let same = |a: std::time::SystemTime, b: std::time::SystemTime| {
            let gap = a.duration_since(b).unwrap_or_else(|err| err.duration());
            gap < Duration::from_millis(20)
        };
        let taken = expiry();

        // Bob follows too, but renews only what his tab holds: nothing.
        let mut watcher = Tab::new(&server, "bob").open(&server).await;
        watcher.follow("local/drone").await;
        tokio::time::sleep(LEASE_RENEWAL * 3).await;
        assert!(same(expiry(), taken));

        let mut socket = alice.open(&server).await;
        socket.follow("local/drone").await;
        tokio::time::sleep(LEASE_RENEWAL * 3).await;
        let renewed = expiry();
        assert!(renewed > taken + LEASE_RENEWAL * 2);
        // The socket names no one: the lock keeps the name the tab gave.
        assert_eq!(server.store.lock_info(&drone).unwrap().holder.name, "alice");

        socket.stream.close(None).await.unwrap();
        tokio::time::sleep(LEASE_RENEWAL * 3).await;
        let last = expiry();
        tokio::time::sleep(LEASE_RENEWAL * 3).await;
        assert!(same(expiry(), last));
    }

    #[tokio::test]
    async fn a_returning_holders_lease_is_renewed_with_the_subscription() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let drone = ProjectAddress::local("drone");
        let mut alice = Tab::new(&server, "alice");
        alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        let taken = server.store.lock_info(&drone).unwrap().expires_at;
        // Right after a renewal tick: the next one is a whole period away.
        let mut socket = alice.open(&server).await;
        tokio::time::sleep(LEASE_RENEWAL + LEASE_RENEWAL / 4).await;
        let state = socket.follow("local/drone").await;
        assert_eq!(state["lockedByYou"], json!(true));
        let renewed = server.store.lock_info(&drone).unwrap().expires_at;
        assert!(renewed >= taken + LEASE_RENEWAL);
    }

    #[tokio::test]
    async fn a_tab_that_missed_notices_gets_the_newest_state_and_nothing_older() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let drone = ProjectAddress::local("drone");
        let mut watcher = Tab::new(&server, "bob").open(&server).await;
        let version = watcher.follow("local/drone").await["version"].clone();
        assert_eq!(watcher.next_presence().await, json!([]));

        // A viewer arrives, then more notices than any buffer holds, all
        // before the socket gets to run.
        let ada = crate::live::Viewer {
            person: "session:ada".to_owned(),
            name: "Ada".to_owned(),
            guest: false,
            view: None,
            hidden: false,
            holder: None,
        };
        server.hub.set_viewer(&drone, u64::MAX, ada);
        for n in 0..300 {
            let notice = Notice::Saved {
                version: format!("old-{n}"),
                by: "someone".to_owned(),
                change: None,
            };
            server.hub.publish(&drone, notice);
        }

        let state = watcher.next_any().await;
        assert_eq!(state["type"], json!("state"), "{state}");
        assert_eq!(state["version"], version);
        assert_eq!(watcher.next_presence().await[0]["name"], json!("Ada"));
        watcher.silent().await;

        // It goes on following.
        let notice = Notice::Saved {
            version: "new".to_owned(),
            by: "someone".to_owned(),
            change: None,
        };
        server.hub.publish(&drone, notice);
        assert_eq!(watcher.next().await["version"], json!("new"));
    }

    #[tokio::test]
    async fn each_tab_sees_who_else_views_the_project() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = Tab::new(&server, "ada");
        let mut bob = Tab::new(&server, "bob");
        let handle = ada.handle().await;
        bob.handle().await;
        let files = json!({ "files": [{ "path": "main.hcl", "content": "" }] });
        let (status, _) = ada
            .send(
                "PUT",
                &format!("/api/projects/{handle}/drone/files"),
                Some(files),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        let project = format!("{handle}/drone");

        // Alone: nobody else.
        let mut adas = ada.open(&server).await;
        adas.follow(&project).await;
        assert_eq!(adas.next_presence().await, json!([]));

        // Bob arrives: each sees the other, and Bob sees Ada holds the lock.
        let mut bobs = bob.open(&server).await;
        bobs.follow(&project).await;
        assert_eq!(
            bobs.next_presence().await,
            json!([{ "name": "ada", "guest": true, "view": null, "hidden": false, "holding": true }])
        );
        adas.presence_where(|viewers| viewers[0]["name"] == json!("bob"))
            .await;

        // Bob says what he shows, then puts the tab in the background.
        bobs.send(json!({
            "type": "presence",
            "project": project,
            "view": "Modeling › main",
            "hidden": true,
        }))
        .await;
        adas.presence_where(|viewers| {
            viewers[0]["view"] == json!("Modeling › main") && viewers[0]["hidden"] == json!(true)
        })
        .await;

        // A second tab of Ada's is still one Ada, and still not herself.
        let mut second = ada.open(&server).await;
        second.follow(&project).await;
        let seen = second.next_presence().await;
        assert_eq!(seen.as_array().unwrap().len(), 1);
        assert_eq!(seen[0]["name"], json!("bob"));
        let seen = bobs.next_presence().await;
        assert_eq!(seen.as_array().unwrap().len(), 1);

        // Bob leaves.
        drop(bobs);
        adas.presence_where(|viewers| viewers == &json!([])).await;
    }

    #[tokio::test]
    async fn what_a_tab_shows_of_one_project_stays_out_of_the_others() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        std::fs::create_dir_all(tmp.path().join("shared")).unwrap();
        std::fs::write(tmp.path().join("shared/main.hcl"), "").unwrap();
        let mut ada = Tab::new(&server, "ada");
        let mut bob = Tab::new(&server, "bob");
        // Any write gives a tab its session.
        for (tab, project) in [(&mut ada, "drone"), (&mut bob, "shared")] {
            let lock = format!("/api/projects/local/{project}/lock");
            assert_eq!(tab.send("POST", &lock, None).await.0, StatusCode::OK);
        }
        let mut bobs = bob.open(&server).await;
        bobs.follow("local/shared").await;
        assert_eq!(bobs.next_presence().await, json!([]));

        // Ada shows a file of her drone, then goes to the shared project on
        // the same socket, and says what she shows there only later.
        let mut adas = ada.open(&server).await;
        adas.send(json!({
            "type": "subscribe",
            "project": "local/drone",
            "view": "Code › secret.hcl",
        }))
        .await;
        adas.send(json!({"type": "unsubscribe", "project": "local/drone"}))
            .await;
        adas.follow("local/shared").await;
        // Both at once, as a tab may: each keeps its own view.
        adas.follow("local/drone").await;
        for (project, view) in [
            ("local/drone", "Code › secret.hcl"),
            ("local/shared", "Overview"),
            ("local/drone", "Modeling › secret.hcl"),
        ] {
            adas.send(json!({"type": "presence", "project": project, "view": view}))
                .await;
        }
        // Of no project: nobody is told.
        adas.send(json!({"type": "presence", "view": "Code › secret.hcl"}))
            .await;
        adas.send(json!({"type": "presence", "hidden": true})).await;

        // Everything Bob is told of Ada, until the last of it.
        let mut views = Vec::new();
        bobs.presence_where(|viewers| {
            views.push(viewers[0]["view"].clone());
            viewers[0]["hidden"] == json!(true)
        })
        .await;
        assert!(
            views
                .iter()
                .all(|view| view == &Value::Null || view == &json!("Overview")),
            "{views:?}"
        );
        assert_eq!(views.last(), Some(&json!("Overview")));
        let drones = server.hub.viewers(&ProjectAddress::local("drone"));
        assert_eq!(drones[0].1.view.as_deref(), Some("Modeling › secret.hcl"));
    }

    /// Creates `<namespace>/drone` as `owner`, private, and frees its lock.
    async fn private_drone(owner: &mut Tab, namespace: &str) -> String {
        let project = format!("/api/projects/{namespace}/drone");
        save_drone(owner, &project, "").await;
        let (status, _) = owner
            .send("PATCH", &project, Some(json!({ "visibility": "private" })))
            .await;
        assert_eq!(status, StatusCode::OK);
        project
    }

    /// A tab signed in as the first admin, who may create groups.
    async fn admin(server: &Server) -> Tab {
        let accounts = server.store.accounts().unwrap();
        let token = accounts.setup_token().await.unwrap().unwrap();
        let mut ada = Tab::new(server, "ada");
        let setup = json!({ "token": token, "handle": "ada", "displayName": "Ada" });
        let (status, _) = ada.send("POST", "/api/setup", Some(setup)).await;
        assert_eq!(status, StatusCode::CREATED);
        ada
    }

    /// Saves `main.hcl` as `content` and lets go of the lock.
    async fn save_drone(tab: &mut Tab, project: &str, content: &str) {
        let files = json!({ "files": [{ "path": "main.hcl", "content": content }] });
        let (status, body) = tab
            .send("PUT", &format!("{project}/files"), Some(files))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        tab.send("POST", &format!("{project}/release"), None).await;
    }

    impl Socket {
        /// Asserts nothing at all arrives for a moment, `presence` included.
        async fn silent(&mut self) {
            let next = tokio::time::timeout(Duration::from_millis(300), self.stream.next()).await;
            assert!(next.is_err(), "unexpected message {next:?}");
        }

        /// Reads until the server closes the socket, and answers the code.
        async fn closed(&mut self) -> u16 {
            let wait = async {
                loop {
                    if let WireMessage::Close(frame) = self.stream.next().await.unwrap().unwrap() {
                        return frame.unwrap().code.into();
                    }
                }
            };
            tokio::time::timeout(Duration::from_secs(5), wait)
                .await
                .expect("a close within 5 s")
        }
    }

    #[tokio::test]
    async fn leaving_a_group_ends_the_view_of_its_private_projects() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = admin(&server).await;
        let mut bob = Tab::new(&server, "bob");
        let bobs = bob.handle().await;
        ada.send("POST", "/api/groups", Some(json!({ "handle": "crew" })))
            .await;
        let (status, _) = ada
            .send(
                "PUT",
                "/api/groups/crew/members",
                Some(json!({ "handle": bobs, "role": "member" })),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        let project = private_drone(&mut ada, "crew").await;

        let mut watcher = bob.open(&server).await;
        assert_eq!(watcher.follow("crew/drone").await["type"], json!("state"));
        assert_eq!(watcher.next_presence().await, json!([]));

        let (status, _) = ada
            .send("DELETE", &format!("/api/groups/crew/members/{bobs}"), None)
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert_eq!(watcher.next().await["type"], json!("unavailable"));
        // Neither saves nor who is there reach him any more.
        save_drone(&mut ada, &project, "system \"q\" {}\n").await;
        let mut adas = ada.open(&server).await;
        adas.follow("crew/drone").await;
        assert_eq!(adas.next_presence().await, json!([]));
        watcher.silent().await;
    }

    #[tokio::test]
    async fn an_ended_session_closes_its_sockets_and_frees_its_locks() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        for by_admin in [false, true] {
            let mut ada = Tab::new(&server, "ada");
            let handle = ada.handle().await;
            private_drone(&mut ada, &handle).await;
            let drone = ProjectAddress::new(&handle, "drone");
            let (status, _) = ada
                .send("POST", &format!("/api/projects/{handle}/drone/lock"), None)
                .await;
            assert_eq!(status, StatusCode::OK);
            let mut socket = ada.open(&server).await;
            let state = socket.follow(&format!("{handle}/drone")).await;
            assert_eq!(state["lockedByYou"], json!(true));

            if by_admin {
                // As `rhizome users deactivate` does, outside the server.
                let accounts = server.store.accounts().unwrap();
                let by = crate::events::Origin::web(None);
                accounts.set_active(&handle, false, &by).await.unwrap();
            } else {
                // From another tab of the same browser.
                let mut other = Tab::new(&server, "other");
                other.cookie = ada.cookie.clone();
                let (status, _) = other.send("POST", "/api/auth/logout", None).await;
                assert_eq!(status, StatusCode::NO_CONTENT);
            }
            assert_eq!(socket.closed().await, SIGNED_OUT);
            assert!(server.store.lock_info(&drone).is_none());

            // Coming back with the dead cookie is coming back as a visitor.
            let mut again = ada.open_raw(&server).await;
            let welcome = again.next().await;
            assert_eq!(welcome["session"], json!(false));
            assert_eq!(welcome["account"], json!(null));
            let gone = again.follow(&format!("{handle}/drone")).await;
            assert_eq!(gone["type"], json!("unavailable"));
        }
    }

    #[tokio::test]
    async fn an_editor_made_a_viewer_lets_go_of_the_lock_at_once() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = Tab::new(&server, "ada");
        let mut bob = Tab::new(&server, "bob");
        let handle = ada.handle().await;
        let bobs = bob.handle().await;
        let project = private_drone(&mut ada, &handle).await;
        let members = format!("{project}/members");
        ada.send(
            "PUT",
            &members,
            Some(json!({ "handle": bobs, "role": "editor" })),
        )
        .await;
        bob.send("POST", &format!("{project}/lock"), None).await;
        let mut socket = bob.open(&server).await;
        let state = socket.follow(&format!("{handle}/drone")).await;
        assert_eq!(state["lockedByYou"], json!(true));

        ada.send(
            "PUT",
            &members,
            Some(json!({ "handle": bobs, "role": "viewer" })),
        )
        .await;
        let state = loop {
            let message = socket.next().await;
            if message["type"] == json!("state") {
                break message;
            }
        };
        assert_eq!(state["role"], json!("viewer"));
        assert_eq!(state["lockedBy"], json!(null));
        // Editing goes on for whoever still may.
        save_drone(&mut ada, &project, "system \"q\" {}\n").await;
    }

    #[tokio::test]
    async fn a_move_out_of_sight_does_not_say_where_to() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::database(&tmp).await;
        let mut ada = admin(&server).await;
        let mut bob = Tab::new(&server, "bob");
        let bobs = bob.handle().await;
        for (group, member) in [("crew", true), ("secret", false)] {
            ada.send("POST", "/api/groups", Some(json!({ "handle": group })))
                .await;
            if member {
                ada.send(
                    "PUT",
                    &format!("/api/groups/{group}/members"),
                    Some(json!({ "handle": bobs, "role": "member" })),
                )
                .await;
            }
        }
        let project = private_drone(&mut ada, "crew").await;
        let mut watcher = bob.open(&server).await;
        assert_eq!(watcher.follow("crew/drone").await["type"], json!("state"));
        let mut adas = ada.open(&server).await;
        adas.follow("crew/drone").await;

        let (status, _) = ada
            .send("PATCH", &project, Some(json!({ "namespace": "secret" })))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            watcher.next_but_lock().await,
            json!({ "type": "unavailable", "project": "crew/drone" })
        );
        assert_eq!(adas.next_but_lock().await["to"], json!("secret/drone"));
    }

    #[tokio::test]
    async fn a_shutdown_closes_every_socket_for_a_reconnect() {
        let tmp = tempfile::tempdir().unwrap();
        let server = Server::folder(&tmp).await;
        let mut socket = Tab::new(&server, "bob").open(&server).await;
        socket.send(json!({"type": "ping"})).await;
        assert_eq!(socket.next().await["type"], json!("pong"));
        socket.send(json!({"type": "shout"})).await;
        assert_eq!(socket.next().await["type"], json!("error"));

        server.hub.shut_down();
        let frame = tokio::time::timeout(Duration::from_secs(5), socket.stream.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let WireMessage::Close(Some(close)) = frame else {
            panic!("expected a close frame, got {frame:?}");
        };
        assert_eq!(u16::from(close.code), SERVICE_RESTART);
    }
}
