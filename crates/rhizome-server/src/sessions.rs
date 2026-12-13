//! Browser sessions for folder mode (proposal 0007).
//!
//! Folder mode has no accounts. A browser gets a session the first time it
//! sends a request that needs an identity (taking a lock, saving, renaming,
//! deleting): a random token in the `rhizome_session` cookie, mapped to a
//! session kept in server memory. The session carries the display name the
//! browser keeps in `localStorage` and sends as
//! [`NAME_HEADER`](crate::sessions::NAME_HEADER), and each tab adds its own id
//! in [`TAB_HEADER`](crate::sessions::TAB_HEADER), so the lock holder is the
//! session plus the tab ([`Caller::holder`](crate::sessions::Caller::holder)).
//!
//! A restart forgets every session, the same way it frees every lock: the
//! browser's next mutating request silently gets a new session. Sessions idle
//! for [`SESSION_IDLE_TIMEOUT`](crate::sessions::SESSION_IDLE_TIMEOUT) are
//! dropped.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, header};
use axum::middleware::Next;
use axum::response::Response;

use crate::locks::Holder;

/// The cookie holding the session token.
pub const SESSION_COOKIE: &str = "rhizome_session";

/// Request header naming the browser tab, so two tabs of one session hold
/// locks separately.
pub const TAB_HEADER: &str = "x-rhizome-tab";

/// Request header carrying the display name chosen in the browser,
/// percent-encoded (`encodeURIComponent`) so any name fits in a header.
pub const NAME_HEADER: &str = "x-rhizome-name";

/// A session unused for this long is forgotten.
pub const SESSION_IDLE_TIMEOUT: Duration = Duration::from_hours(30 * 24);

/// Longest display name kept, in characters; longer names are cut.
const MAX_NAME_CHARS: usize = 100;

/// Longest tab id accepted, in characters.
const MAX_TAB_CHARS: usize = 64;

/// Random bytes in a session token (64 hex characters).
const TOKEN_BYTES: usize = 32;

/// Random bytes in a session's public id (16 hex characters).
const PUBLIC_ID_BYTES: usize = 8;

/// One browser session.
#[derive(Debug, Clone)]
struct Session {
    /// The public id lock holders are built from. Unlike the token it is not
    /// a secret, but it is never shown to other clients either.
    id: String,
    /// The display name the browser last sent, if any.
    name: Option<String>,
    /// When the session was last used.
    last_seen: Instant,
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
    /// The token of a session created for this request, to be set as the
    /// cookie on the response.
    new_token: Option<String>,
}

impl Caller {
    /// The lock holder for this request: the session plus the tab, shown
    /// under the display name.
    #[must_use]
    pub fn holder(&self) -> Holder {
        let id = self.tab.as_ref().map_or_else(
            || self.session.clone(),
            |tab| format!("{}#{tab}", self.session),
        );
        Holder {
            id,
            name: self.name.clone(),
        }
    }
}

/// Every live browser session, shared across handlers.
#[derive(Debug, Clone, Default)]
pub struct Sessions {
    /// Session token to its session.
    inner: Arc<Mutex<HashMap<String, Session>>>,
}

impl Sessions {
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

    /// [`Sessions::find`] at `now`.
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

    /// [`Sessions::find_or_create`] at `now`.
    fn find_or_create_at(
        &self,
        headers: &HeaderMap,
        now: Instant,
    ) -> Result<Caller, getrandom::Error> {
        if let Some(caller) = self.find_at(headers, now) {
            return Ok(caller);
        }
        let token = random_hex(TOKEN_BYTES)?;
        let session = Session {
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
    fn lock_or_poisoned(&self) -> std::sync::MutexGuard<'_, HashMap<String, Session>> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Builds the caller for `session` from the request's tab header.
fn caller_of(session: &Session, headers: &HeaderMap, new_token: Option<String>) -> Caller {
    let name = session.name.clone().unwrap_or_else(|| {
        let short: String = session.id.chars().take(8).collect();
        format!("guest-{short}")
    });
    Caller {
        session: session.id.clone(),
        name,
        tab: tab_id(headers),
        new_token,
    }
}

/// The session token from the request's `Cookie` headers, if any.
fn session_token(headers: &HeaderMap) -> Option<String> {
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

/// The tab id from [`TAB_HEADER`], when it is 1 to [`MAX_TAB_CHARS`] ASCII
/// letters, digits, `-` or `_`.
fn tab_id(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(TAB_HEADER)?.to_str().ok()?.trim();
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

/// The `Set-Cookie` value for a new session `token`. `Secure` when the
/// request reached the server over HTTPS through a proxy
/// (`x-forwarded-proto: https`, as on Fly), so the cookie still works on a
/// plain-HTTP `localhost`.
fn session_cookie(token: &str, headers: &HeaderMap) -> Option<HeaderValue> {
    let secure = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|proto| proto.trim().eq_ignore_ascii_case("https"));
    let max_age = SESSION_IDLE_TIMEOUT.as_secs();
    let mut cookie =
        format!("{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}");
    if secure {
        cookie.push_str("; Secure");
    }
    HeaderValue::from_str(&cookie).ok()
}

/// Middleware that attaches the [`Caller`] to the request.
///
/// Reads (`GET`, `HEAD`) only look a session up; everything else gets one,
/// created on first use, and a new session's cookie is set on the response.
pub async fn layer(State(sessions): State<Sessions>, mut request: Request, next: Next) -> Response {
    let reading = request.method() == Method::GET || request.method() == Method::HEAD;
    let caller = if reading {
        sessions.find(request.headers())
    } else {
        match sessions.find_or_create(request.headers()) {
            Ok(caller) => Some(caller),
            Err(err) => {
                tracing::error!(%err, "cannot create a session");
                let mut response = Response::new(axum::body::Body::from("cannot create a session"));
                *response.status_mut() = axum::http::StatusCode::INTERNAL_SERVER_ERROR;
                return response;
            }
        }
    };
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
        let sessions = Sessions::new();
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
        let sessions = Sessions::new();
        let stale = headers(&[("cookie", "rhizome_session=forgotten-by-a-restart")]);
        assert!(sessions.find(&stale).is_none());
        let caller = sessions.find_or_create(&stale).unwrap();
        assert!(caller.new_token.is_some());
    }

    #[test]
    fn the_session_cookie_is_found_among_others() {
        let sessions = Sessions::new();
        let caller = sessions.find_or_create(&HeaderMap::new()).unwrap();
        let cookie = format!("theme=dark; {}; other=1", cookie_of(&caller));
        let found = sessions.find(&headers(&[("cookie", &cookie)])).unwrap();
        assert_eq!(found.session, caller.session);
    }

    #[test]
    fn the_display_name_is_decoded_kept_and_updated() {
        let sessions = Sessions::new();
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
        let sessions = Sessions::new();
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
        let sessions = Sessions::new();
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
        let sessions = Sessions::new();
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
        let sessions = Sessions::new();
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
