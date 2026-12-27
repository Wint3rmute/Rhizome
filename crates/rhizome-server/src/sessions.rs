//! Browser sessions and who sent a request (proposal 0007).
//!
//! A browser gets a session the first time it sends a request that changes
//! something (taking a lock, saving, renaming, deleting): a random token in
//! the `rhizome_session` cookie. Each tab adds its own id in
//! [`TAB_HEADER`](crate::sessions::TAB_HEADER), so the lock holder is the
//! session plus the tab ([`Caller::holder`](crate::sessions::Caller::holder)).
//! Letting go of a lock (`…/release`) never creates one.
//!
//! The two server modes keep sessions differently
//! ([`Sessions`](crate::sessions::Sessions)):
//!
//! * **Folder mode** has no accounts. Sessions live in server memory and
//!   carry the display name the browser keeps in `localStorage` and sends as
//!   [`NAME_HEADER`](crate::sessions::NAME_HEADER). A restart forgets every
//!   session, the same way it frees every lock: the browser's next mutating
//!   request silently gets a new one.
//! * **Database mode** keeps sessions in the database (see
//!   [`crate::accounts`]), each belonging to an account. A visitor without
//!   a session silently gets a guest account with its first mutating
//!   request, named after the browser's display name.
//!
//! Every mutating request must carry the
//! [`CSRF_HEADER`](crate::sessions::CSRF_HEADER). The server sends no CORS
//! headers, so another site cannot add it, and a form posted from another
//! site cannot act with the visitor's cookie.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;

use crate::accounts::{AccountError, Accounts, Actor, SignInMethod, User};
use crate::events::Origin;
use crate::locks::Holder;
use crate::usage::Usage;

/// The cookie holding the session token.
pub const SESSION_COOKIE: &str = "rhizome_session";

/// Request header naming the browser tab, so two tabs of one session hold
/// locks separately.
pub const TAB_HEADER: &str = "x-rhizome-tab";

/// Request header carrying the display name chosen in the browser,
/// percent-encoded (`encodeURIComponent`) so any name fits in a header. In
/// database mode it only names a new guest account.
pub const NAME_HEADER: &str = "x-rhizome-name";

/// Request header every mutating request must carry, with any value.
pub const CSRF_HEADER: &str = "x-rhizome-csrf";

/// A session unused for this long is forgotten.
pub const SESSION_IDLE_TIMEOUT: Duration = Duration::from_hours(30 * 24);

/// Longest display name kept, in characters; longer names are cut.
const MAX_NAME_CHARS: usize = crate::accounts::MAX_NAME_CHARS;

/// Longest tab id accepted, in characters.
const MAX_TAB_CHARS: usize = 64;

/// Random bytes in a session token (64 hex characters).
const TOKEN_BYTES: usize = 32;

/// Random bytes in a session's public id (16 hex characters).
const PUBLIC_ID_BYTES: usize = 8;

/// One browser session of folder mode.
#[derive(Debug, Clone)]
struct MemorySession {
    /// The public id lock holders are built from. Unlike the token it is not
    /// a secret, but it is never shown to other clients either.
    id: String,
    /// The display name the browser last sent, if any.
    name: Option<String>,
    /// When the session was last used.
    last_seen: Instant,
}

/// The signed-in side of a [`Caller`] in database mode.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedIn {
    /// The account.
    pub user: User,
    /// The session's row id.
    pub session_id: i64,
}

/// Who sent a request: the session, its display name and the tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Caller {
    /// The session's public id.
    pub session: String,
    /// The display name shown to other clients.
    pub name: String,
    /// The tab id from [`TAB_HEADER`], when the request named one.
    pub tab: Option<String>,
    /// The account and session in database mode; `None` in folder mode.
    pub account: Option<SignedIn>,
    /// The session token to set as the cookie on the response: a session
    /// created for this request, or one whose lifetime moved.
    new_token: Option<String>,
}

impl Caller {
    /// The lock holder for this request: the session plus the tab, shown
    /// under the display name, with the account behind it in database mode.
    #[must_use]
    pub fn holder(&self) -> Holder {
        let id = self.tab.as_ref().map_or_else(
            || self.session.clone(),
            |tab| format!("{}#{tab}", self.session),
        );
        Holder {
            id,
            name: self.name.clone(),
            actor: self.actor(),
        }
    }

    /// The account and session behind the request, in database mode: who
    /// reads are checked for.
    #[must_use]
    pub fn actor(&self) -> Option<Actor> {
        self.account.as_ref().map(|account| Actor {
            user_id: account.user.id,
            handle: account.user.handle.clone(),
            session_id: Some(account.session_id),
            token_id: None,
            client: None,
        })
    }

    /// Who acts in this request, for the audit trail: the account and
    /// session, on the web.
    #[must_use]
    pub fn origin(&self) -> Origin {
        Origin::web(self.actor())
    }

    /// The signed-in account, in database mode.
    #[must_use]
    pub fn user(&self) -> Option<&User> {
        self.account.as_ref().map(|account| &account.user)
    }

    /// The username the request with `headers` came signed in as. `None` in
    /// folder mode, and when the request had no valid session and this one
    /// was created for it.
    fn username(&self, headers: &HeaderMap) -> Option<&str> {
        // A renewed session keeps the token the request came with.
        let created = self.new_token.is_some() && self.new_token != session_token(headers);
        self.user()
            .filter(|_| !created)
            .map(|user| user.handle.as_str())
    }
}

/// Where sessions live: server memory in folder mode, the database in
/// database mode.
#[derive(Debug, Clone)]
pub enum Sessions {
    /// Folder mode: no accounts.
    Memory(MemorySessions),
    /// Database mode: every session belongs to an account.
    Database(Accounts),
}

impl Sessions {
    /// The caller of a request with `headers`: the session the cookie names,
    /// or, when `create` and there is none, a new one (in database mode with
    /// a new guest account).
    ///
    /// # Errors
    ///
    /// Fails when the database or the random generator does.
    pub async fn resolve(
        &self,
        headers: &HeaderMap,
        create: bool,
    ) -> Result<Option<Caller>, AccountError> {
        match self {
            Self::Memory(sessions) if create => Ok(Some(sessions.find_or_create(headers)?)),
            Self::Memory(sessions) => Ok(sessions.find(headers)),
            Self::Database(accounts) => database_caller(accounts, headers, create).await,
        }
    }
}

/// The caller of a database-mode request (see [`Sessions::resolve`]).
async fn database_caller(
    accounts: &Accounts,
    headers: &HeaderMap,
    create: bool,
) -> Result<Option<Caller>, AccountError> {
    if let Some(token) = session_token(headers)
        && let Some(session) = accounts.session(&token).await?
    {
        let renewed = session.renewed.then_some(token);
        return Ok(Some(signed_in_caller(
            session.public_id,
            session.user,
            session.id,
            headers,
            renewed,
        )));
    }
    if !create {
        return Ok(None);
    }
    let user = accounts
        .create_guest(display_name(headers).as_deref())
        .await?;
    let new = accounts.start_session(&user, SignInMethod::Guest).await?;
    tracing::info!(handle = %user.handle, "created a guest account");
    Ok(Some(signed_in_caller(
        new.session.public_id,
        user,
        new.session.id,
        headers,
        Some(new.token),
    )))
}

/// The caller signed in as `user` through session `session_id`.
fn signed_in_caller(
    public_id: String,
    user: User,
    session_id: i64,
    headers: &HeaderMap,
    new_token: Option<String>,
) -> Caller {
    Caller {
        session: public_id,
        name: user.display_name.clone(),
        tab: tab_id(headers),
        account: Some(SignedIn { user, session_id }),
        new_token,
    }
}

/// Every live folder-mode session, shared across handlers.
#[derive(Debug, Clone, Default)]
pub struct MemorySessions {
    /// Session token to its session.
    inner: Arc<Mutex<HashMap<String, MemorySession>>>,
}

impl MemorySessions {
    /// Creates an empty store.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The session the request's cookie names, without creating one. Picks
    /// up the display name the request carries.
    #[must_use]
    pub fn find(&self, headers: &HeaderMap) -> Option<Caller> {
        self.find_at(headers, Instant::now())
    }

    /// [`MemorySessions::find`] at `now`.
    fn find_at(&self, headers: &HeaderMap, now: Instant) -> Option<Caller> {
        let token = session_token(headers)?;
        let mut sessions = self.lock_or_poisoned();
        let session = sessions.get_mut(&token)?;
        if now.saturating_duration_since(session.last_seen) >= SESSION_IDLE_TIMEOUT {
            sessions.remove(&token);
            return None;
        }
        session.last_seen = now;
        if let Some(name) = display_name(headers) {
            session.name = Some(name);
        }
        let caller = caller_of(session, headers, None);
        drop(sessions);
        Some(caller)
    }

    /// The request's session, created when the cookie names none (or one
    /// this server does not know, for example after a restart).
    ///
    /// # Errors
    ///
    /// Fails only when the system's random number generator does, since a
    /// session token must not be guessable.
    pub fn find_or_create(&self, headers: &HeaderMap) -> Result<Caller, getrandom::Error> {
        self.find_or_create_at(headers, Instant::now())
    }

    /// [`MemorySessions::find_or_create`] at `now`.
    fn find_or_create_at(
        &self,
        headers: &HeaderMap,
        now: Instant,
    ) -> Result<Caller, getrandom::Error> {
        if let Some(caller) = self.find_at(headers, now) {
            return Ok(caller);
        }
        let token = random_hex(TOKEN_BYTES)?;
        let session = MemorySession {
            id: random_hex(PUBLIC_ID_BYTES)?,
            name: display_name(headers),
            last_seen: now,
        };
        let caller = caller_of(&session, headers, Some(token.clone()));
        let mut sessions = self.lock_or_poisoned();
        sessions
            .retain(|_, kept| now.saturating_duration_since(kept.last_seen) < SESSION_IDLE_TIMEOUT);
        sessions.insert(token, session);
        drop(sessions);
        Ok(caller)
    }

    /// Locks the map, carrying a poisoned mutex through rather than
    /// deadlocking the server on a previous panic.
    fn lock_or_poisoned(&self) -> std::sync::MutexGuard<'_, HashMap<String, MemorySession>> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Builds the caller for a folder-mode `session` from the request's tab
/// header.
fn caller_of(session: &MemorySession, headers: &HeaderMap, new_token: Option<String>) -> Caller {
    let name = session.name.clone().unwrap_or_else(|| {
        let short: String = session.id.chars().take(8).collect();
        format!("guest-{short}")
    });
    Caller {
        session: session.id.clone(),
        name,
        tab: tab_id(headers),
        account: None,
        new_token,
    }
}

/// The session token from the request's `Cookie` headers, if any.
pub(crate) fn session_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(name, _)| *name == SESSION_COOKIE)
        .map(|(_, value)| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

/// The display name from [`NAME_HEADER`]: percent-decoded, trimmed, cut to
/// [`MAX_NAME_CHARS`]. `None` when absent, blank or not UTF-8.
fn display_name(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(NAME_HEADER)?.to_str().ok()?;
    let decoded = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .ok()?;
    let trimmed = decoded.trim();
    (!trimmed.is_empty()).then(|| trimmed.chars().take(MAX_NAME_CHARS).collect())
}

/// The tab id from [`TAB_HEADER`], when it is a [valid](valid_tab) one.
fn tab_id(headers: &HeaderMap) -> Option<String> {
    valid_tab(headers.get(TAB_HEADER)?.to_str().ok()?)
}

/// `raw` as a tab id, when it is 1 to [`MAX_TAB_CHARS`] ASCII letters,
/// digits, `-` or `_` (surrounding blanks ignored). The live socket gets
/// the tab in a message rather than a header and checks it the same way.
pub(crate) fn valid_tab(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let valid = !raw.is_empty()
        && raw.len() <= MAX_TAB_CHARS
        && raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    valid.then(|| raw.to_owned())
}

/// `bytes` random bytes from the system generator, as lowercase hex.
pub(crate) fn random_hex(bytes: usize) -> Result<String, getrandom::Error> {
    const HEX: [u8; 16] = *b"0123456789abcdef";
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer)?;
    let mut out = String::with_capacity(bytes.saturating_mul(2));
    for byte in buffer {
        for nibble in [byte >> 4, byte & 0x0f] {
            out.push(char::from(
                HEX.get(usize::from(nibble)).copied().unwrap_or(b'0'),
            ));
        }
    }
    Ok(out)
}

/// Whether the request reached the server over HTTPS through a proxy
/// (`x-forwarded-proto: https`, as on Fly).
fn behind_https(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"))
}

/// The `Set-Cookie` value for a session `token`. `Secure` behind HTTPS
/// ([`behind_https`]), so the cookie still works on a plain-HTTP
/// `localhost`.
pub(crate) fn session_cookie(token: &str, headers: &HeaderMap) -> Option<HeaderValue> {
    let max_age = SESSION_IDLE_TIMEOUT.as_secs();
    cookie_value(token, max_age, headers)
}

/// The `Set-Cookie` value that removes the session cookie (signing out).
pub(crate) fn cleared_session_cookie(headers: &HeaderMap) -> Option<HeaderValue> {
    cookie_value("", 0, headers)
}

/// A `Set-Cookie` value for the session cookie.
fn cookie_value(token: &str, max_age: u64, headers: &HeaderMap) -> Option<HeaderValue> {
    let mut cookie =
        format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}");
    if behind_https(headers) {
        cookie.push_str("; Secure");
    }
    HeaderValue::from_str(&cookie).ok()
}

/// Whether `method` only reads.
fn is_read(method: &Method) -> bool {
    method == Method::GET || method == Method::HEAD
}

/// Whether a mutating request to `path` may start a session (and in
/// database mode a guest account). Letting go of a lock needs none, and the
/// sign-in routes make their own.
fn creates_identity(path: &str) -> bool {
    !(path.ends_with("/release")
        || path.starts_with("/api/auth/")
        || path.starts_with("/api/admin/")
        || path == "/api/setup")
}

/// Whether the request carries the [`CSRF_HEADER`].
fn has_csrf(headers: &HeaderMap) -> bool {
    headers
        .get(CSRF_HEADER)
        .is_some_and(|value| !value.is_empty())
}

/// A plain-text answer with `status`.
fn plain(status: StatusCode, body: &'static str) -> Response {
    let mut response = Response::new(axum::body::Body::from(body));
    *response.status_mut() = status;
    response
}

/// Middleware that attaches the [`Caller`] to the request.
///
/// Mutating requests without the [`CSRF_HEADER`] are refused with 403.
/// Reads (`GET`, `HEAD`) only look a session up; everything else gets one,
/// created on first use (except letting go of a lock and the sign-in and
/// admin routes), and the cookie of a new or renewed session is set on the
/// response. Each request is recorded in `usage`, for the account it came
/// signed in as or as anonymous.
pub async fn layer(
    State((sessions, usage)): State<(Sessions, Usage)>,
    mut request: Request,
    next: Next,
) -> Response {
    let mutating = !is_read(request.method());
    if mutating && !has_csrf(request.headers()) {
        usage.record(None);
        return plain(
            StatusCode::FORBIDDEN,
            "missing the x-rhizome-csrf header: changes must come from the Rhizome app",
        );
    }
    let create = mutating && creates_identity(request.uri().path());
    let caller = match sessions.resolve(request.headers(), create).await {
        Ok(caller) => caller,
        Err(err) => {
            usage.record(None);
            tracing::error!(%err, "cannot look up or create a session");
            return plain(
                StatusCode::INTERNAL_SERVER_ERROR,
                "cannot look up or create a session",
            );
        }
    };
    usage.record(
        caller
            .as_ref()
            .and_then(|caller| caller.username(request.headers())),
    );
    let cookie = caller.as_ref().and_then(|caller| {
        caller
            .new_token
            .as_deref()
            .and_then(|token| session_cookie(token, request.headers()))
    });
    if let Some(caller) = caller {
        request.extensions_mut().insert(caller);
    }
    let mut response = next.run(request).await;
    if let Some(cookie) = cookie {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Headers carrying `pairs`.
    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_str(value).unwrap());
        }
        map
    }

    /// The cookie header that sends `caller`'s new session back.
    fn cookie_of(caller: &Caller) -> String {
        format!("{SESSION_COOKIE}={}", caller.new_token.as_ref().unwrap())
    }

    #[test]
    fn a_request_without_a_cookie_gets_a_new_session() {
        let sessions = MemorySessions::new();
        assert!(sessions.find(&HeaderMap::new()).is_none());

        let caller = sessions.find_or_create(&HeaderMap::new()).unwrap();
        assert_eq!(caller.session.len(), PUBLIC_ID_BYTES * 2);
        assert_eq!(caller.new_token.as_ref().unwrap().len(), TOKEN_BYTES * 2);
        assert!(caller.name.starts_with("guest-"), "{}", caller.name);

        // The cookie finds it again, and creates nothing new.
        let again = sessions
            .find_or_create(&headers(&[("cookie", &cookie_of(&caller))]))
            .unwrap();
        assert_eq!(again.session, caller.session);
        assert_eq!(again.new_token, None);
    }

    #[test]
    fn an_unknown_token_gets_a_fresh_session() {
        let sessions = MemorySessions::new();
        let stale = headers(&[("cookie", "rhizome_session=forgotten-by-a-restart")]);
        assert!(sessions.find(&stale).is_none());
        let caller = sessions.find_or_create(&stale).unwrap();
        assert!(caller.new_token.is_some());
    }

    #[test]
    fn the_session_cookie_is_found_among_others() {
        let sessions = MemorySessions::new();
        let caller = sessions.find_or_create(&HeaderMap::new()).unwrap();
        let cookie = format!("theme=dark; {}; other=1", cookie_of(&caller));
        let found = sessions.find(&headers(&[("cookie", &cookie)])).unwrap();
        assert_eq!(found.session, caller.session);
    }

    #[test]
    fn the_display_name_is_decoded_kept_and_updated() {
        let sessions = MemorySessions::new();
        let caller = sessions
            .find_or_create(&headers(&[(
                NAME_HEADER,
                "Mateusz%20%C5%81%20%F0%9F%9A%80",
            )]))
            .unwrap();
        assert_eq!(caller.name, "Mateusz Ł 🚀");

        // Later requests without the header keep it …
        let cookie = cookie_of(&caller);
        let found = sessions.find(&headers(&[("cookie", &cookie)])).unwrap();
        assert_eq!(found.name, "Mateusz Ł 🚀");

        // … and a renamed browser renames the session.
        let renamed = sessions
            .find(&headers(&[("cookie", &cookie), (NAME_HEADER, "Ada")]))
            .unwrap();
        assert_eq!(renamed.name, "Ada");
        assert_eq!(renamed.session, caller.session);
    }

    #[test]
    fn blank_bad_and_long_names_are_handled() {
        let sessions = MemorySessions::new();
        for raw in ["", "   ", "%FF%FE"] {
            let caller = sessions
                .find_or_create(&headers(&[(NAME_HEADER, raw)]))
                .unwrap();
            assert!(
                caller.name.starts_with("guest-"),
                "{raw:?}: {}",
                caller.name
            );
        }
        let long = "x".repeat(MAX_NAME_CHARS + 50);
        let caller = sessions
            .find_or_create(&headers(&[(NAME_HEADER, &long)]))
            .unwrap();
        assert_eq!(caller.name.chars().count(), MAX_NAME_CHARS);
    }

    #[test]
    fn the_holder_is_the_session_plus_the_tab() {
        let sessions = MemorySessions::new();
        let caller = sessions
            .find_or_create(&headers(&[(NAME_HEADER, "alice")]))
            .unwrap();
        let cookie = cookie_of(&caller);

        let tab_a = sessions
            .find(&headers(&[("cookie", &cookie), (TAB_HEADER, "tab-a")]))
            .unwrap()
            .holder();
        let tab_b = sessions
            .find(&headers(&[("cookie", &cookie), (TAB_HEADER, "tab_b")]))
            .unwrap()
            .holder();
        assert_eq!(tab_a.id, format!("{}#tab-a", caller.session));
        assert_eq!(tab_a.name, "alice");
        assert_ne!(tab_a.id, tab_b.id);

        // No tab (or a malformed one) holds as the bare session.
        for tab in [None, Some("has space"), Some("a#b")] {
            let mut pairs = vec![("cookie", cookie.as_str())];
            if let Some(tab) = tab {
                pairs.push((TAB_HEADER, tab));
            }
            let holder = sessions.find(&headers(&pairs)).unwrap().holder();
            assert_eq!(holder.id, caller.session, "{tab:?}");
        }
    }

    #[test]
    fn idle_sessions_are_forgotten() {
        let sessions = MemorySessions::new();
        let start = Instant::now();
        let caller = sessions
            .find_or_create_at(&HeaderMap::new(), start)
            .unwrap();
        let cookie = headers(&[("cookie", &cookie_of(&caller))]);

        // Use keeps it alive …
        let later = start
            + SESSION_IDLE_TIMEOUT
                .checked_sub(Duration::from_secs(1))
                .unwrap();
        assert!(sessions.find_at(&cookie, later).is_some());
        // … and a long silence ends it.
        let silent = later + SESSION_IDLE_TIMEOUT;
        assert!(sessions.find_at(&cookie, silent).is_none());
    }

    #[test]
    fn new_sessions_prune_idle_ones() {
        let sessions = MemorySessions::new();
        let start = Instant::now();
        let _old = sessions
            .find_or_create_at(&HeaderMap::new(), start)
            .unwrap();
        let _fresh = sessions
            .find_or_create_at(&HeaderMap::new(), start + SESSION_IDLE_TIMEOUT)
            .unwrap();
        assert_eq!(sessions.lock_or_poisoned().len(), 1);
    }

    #[test]
    fn the_cookie_is_http_only_and_secure_behind_https() {
        let plain = session_cookie("t0k3n", &HeaderMap::new()).unwrap();
        let plain = plain.to_str().unwrap();
        assert!(plain.starts_with("rhizome_session=t0k3n; "), "{plain}");
        assert!(plain.contains("HttpOnly"), "{plain}");
        assert!(plain.contains("SameSite=Lax"), "{plain}");
        assert!(!plain.contains("Secure"), "{plain}");

        let proxied = session_cookie("t0k3n", &headers(&[("x-forwarded-proto", "https")])).unwrap();
        assert!(proxied.to_str().unwrap().ends_with("; Secure"));
    }
}
