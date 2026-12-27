//! How many API requests each caller has made lately, kept in memory only.
//!
//! The authentication middlewares ([`crate::sessions::layer`] for the web API,
//! [`crate::mcp::authenticate`] for MCP) record every request here, under the
//! account's username or, without a valid session or access token, under one
//! shared anonymous key. Each key holds the number of requests and the time of
//! the last one. A request that comes more than
//! [`RESET_AFTER`](crate::usage::RESET_AFTER) after the previous one of its key
//! starts the count again from one.
//!
//! Nothing here limits anyone: the counts are only published as Prometheus
//! metrics (see [`Usage::render`](crate::usage::Usage::render)). A restart forgets them.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// A caller's count starts again once it sent nothing for longer than this.
pub const RESET_AFTER: Duration = Duration::from_hours(1);

/// A caller is forgotten once it sent nothing for longer than this, so the
/// map holds recent callers only. It is longer than [`RESET_AFTER`] so that
/// scrapes in between see the count at zero: Prometheus would otherwise miss
/// a count that starts again at the value it had before.
const FORGET_AFTER: Duration = Duration::from_hours(2);

/// Counter of requests from signed-in accounts, labelled by username.
const AUTHENTICATED_REQUESTS_TOTAL: &str = "rhizome_authenticated_requests_total";

/// Counter of requests without a valid session or access token.
const UNAUTHENTICATED_REQUESTS_TOTAL: &str = "rhizome_unauthenticated_requests_total";

/// Whose requests are counted together.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum Key {
    /// The account with this username.
    User(String),
    /// Everyone who is not signed in.
    Anonymous,
}

/// What is known about one [`Key`].
#[derive(Debug, Clone, Copy)]
struct Count {
    /// Requests since the count last started.
    requests: u64,
    /// When the last request came.
    last_request: Instant,
}

impl Count {
    /// Whether the last request is longer ago than `age` at `now`.
    fn older_than(&self, age: Duration, now: Instant) -> bool {
        now.saturating_duration_since(self.last_request) > age
    }

    /// The requests that still count at `now`.
    fn requests_at(&self, now: Instant) -> u64 {
        if self.older_than(RESET_AFTER, now) {
            0
        } else {
            self.requests
        }
    }
}

/// The request counts of every recent caller. Clones share them.
#[derive(Debug, Clone, Default)]
pub struct Usage {
    /// The count of each caller.
    counts: Arc<Mutex<HashMap<Key, Count>>>,
}

impl Usage {
    /// Counts a request from the account `username`, or from someone who is
    /// not signed in when it is `None`.
    pub fn record(&self, username: Option<&str>) {
        self.record_at(username, Instant::now());
    }

    /// [`Usage::record`] at `now`.
    fn record_at(&self, username: Option<&str>, now: Instant) {
        let key = username.map_or(Key::Anonymous, |name| Key::User(name.to_owned()));
        let mut counts = self.lock_or_poisoned();
        if !counts.contains_key(&key) {
            counts.retain(|_, count| !count.older_than(FORGET_AFTER, now));
        }
        let count = counts.entry(key).or_insert(Count {
            requests: 0,
            last_request: now,
        });
        count.requests = count.requests_at(now).saturating_add(1);
        count.last_request = now;
        drop(counts);
    }

    /// The counts in the Prometheus text format.
    ///
    /// They are counters that go back to zero when a caller's count resets,
    /// which `rate()` and `increase()` expect. The `metrics` crate's counters
    /// can neither go back nor disappear, so the text is written here.
    #[must_use]
    pub fn render(&self) -> String {
        self.render_at(Instant::now())
    }

    /// [`Usage::render`] at `now`.
    fn render_at(&self, now: Instant) -> String {
        let mut anonymous = 0;
        let mut users = Vec::new();
        let mut counts = self.lock_or_poisoned();
        counts.retain(|_, count| !count.older_than(FORGET_AFTER, now));
        for (key, count) in counts.iter() {
            let requests = count.requests_at(now);
            match key {
                Key::User(username) => users.push((username.clone(), requests)),
                Key::Anonymous => anonymous = requests,
            }
        }
        drop(counts);
        users.sort();

        let mut text = format!(
            "# HELP {AUTHENTICATED_REQUESTS_TOTAL} API requests from each signed-in account, reset after an hour without one.\n\
             # TYPE {AUTHENTICATED_REQUESTS_TOTAL} counter\n"
        );
        for (username, requests) in users {
            // Usernames are lowercase letters, digits and hyphens, so they
            // need no escaping. Writing into a String cannot fail.
            let _ = writeln!(
                text,
                "{AUTHENTICATED_REQUESTS_TOTAL}{{username=\"{username}\"}} {requests}"
            );
        }
        let _ = writeln!(
            text,
            "\n# HELP {UNAUTHENTICATED_REQUESTS_TOTAL} API requests from callers who are not signed in, reset after an hour without one.\n\
             # TYPE {UNAUTHENTICATED_REQUESTS_TOTAL} counter\n\
             {UNAUTHENTICATED_REQUESTS_TOTAL} {anonymous}"
        );
        text
    }

    /// Locks the map, carrying a poisoned mutex through rather than failing
    /// every request after a previous panic.
    fn lock_or_poisoned(&self) -> MutexGuard<'_, HashMap<Key, Count>> {
        self.counts.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::{Scope, SignInMethod};
    use crate::database::DatabaseStore;
    use crate::events::Origin;
    use crate::store::{FolderStore, Store};
    use axum::Router;
    use axum::body::Body;
    use axum::http::{Request, StatusCode, header};
    use tower::ServiceExt as _;

    /// The samples `usage` publishes at `now`, without the comments.
    fn samples_at(usage: &Usage, now: Instant) -> Vec<String> {
        usage
            .render_at(now)
            .lines()
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .map(str::to_owned)
            .collect()
    }

    /// The sample line of `username` (`None`: not signed in).
    fn sample(username: Option<&str>, requests: u64) -> String {
        username.map_or_else(
            || format!("rhizome_unauthenticated_requests_total {requests}"),
            |name| {
                format!("rhizome_authenticated_requests_total{{username=\"{name}\"}} {requests}")
            },
        )
    }

    #[test]
    fn requests_are_counted_per_username_and_apart_for_anonymous_callers() {
        let usage = Usage::default();
        let now = Instant::now();
        assert_eq!(samples_at(&usage, now), [sample(None, 0)]);
        // A user may be called "anonymous" without being mixed up.
        for username in [
            Some("bob"),
            Some("ada"),
            None,
            Some("ada"),
            Some("anonymous"),
        ] {
            usage.record_at(username, now);
        }
        assert_eq!(
            samples_at(&usage, now),
            [
                sample(Some("ada"), 2),
                sample(Some("anonymous"), 1),
                sample(Some("bob"), 1),
                sample(None, 1),
            ]
        );
    }

    #[test]
    fn a_count_starts_again_only_after_more_than_an_hour_without_requests() {
        let usage = Usage::default();
        let start = Instant::now();
        let second = Duration::from_secs(1);
        for username in [Some("ada"), None] {
            usage.record_at(username, start);
            usage.record_at(username, start);
        }

        // Exactly an hour is not over it, and each request restarts the wait.
        let later = start + RESET_AFTER;
        usage.record_at(Some("ada"), later);
        let latest = later + RESET_AFTER;
        usage.record_at(Some("ada"), latest);
        assert_eq!(
            samples_at(&usage, latest),
            [sample(Some("ada"), 4), sample(None, 0)]
        );

        // Past the hour the count reads zero, then the next request is one.
        let idle = latest + RESET_AFTER + second;
        assert_eq!(
            samples_at(&usage, idle),
            [sample(Some("ada"), 0), sample(None, 0)]
        );
        usage.record_at(Some("ada"), idle);
        usage.record_at(None, idle);
        assert_eq!(
            samples_at(&usage, idle),
            [sample(Some("ada"), 1), sample(None, 1)]
        );
    }

    #[test]
    fn callers_gone_for_long_are_forgotten() {
        let start = Instant::now();
        let gone = start + FORGET_AFTER + Duration::from_secs(1);

        let scraped = Usage::default();
        scraped.record_at(Some("ada"), start);
        assert_eq!(samples_at(&scraped, gone), [sample(None, 0)]);

        // Also on a server nobody scrapes.
        let unscraped = Usage::default();
        unscraped.record_at(Some("ada"), start);
        unscraped.record_at(Some("bob"), gone);
        assert_eq!(unscraped.lock_or_poisoned().len(), 1);
    }

    /// Sends `method uri` with `headers` and returns the response's status
    /// and session cookie, if it sets one.
    async fn call(
        app: &Router,
        method: &str,
        uri: &str,
        headers: &[(&str, &str)],
    ) -> (StatusCode, Option<String>) {
        let mut request = Request::builder().method(method).uri(uri);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::from("{}")).unwrap())
            .await
            .unwrap();
        let cookie = response
            .headers()
            .get(header::SET_COOKIE)
            .and_then(|value| value.to_str().unwrap().split(';').next())
            .map(str::to_owned);
        (response.status(), cookie)
    }

    /// The router over `store`, with the usage it records and the samples
    /// its metrics listener serves.
    fn app(store: &Arc<dyn Store>) -> (Router, Router) {
        let usage = Usage::default();
        let (app, _) = crate::server::live_app(Arc::clone(store), None, None, usage.clone());
        (app, crate::metrics::router(Arc::clone(store), usage))
    }

    /// The caller samples `GET /metrics` answers with.
    async fn scraped(metrics: &Router) -> Vec<String> {
        let request = Request::builder()
            .uri("/metrics")
            .body(Body::empty())
            .unwrap();
        let response = metrics.clone().oneshot(request).await.unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        String::from_utf8(bytes.to_vec())
            .unwrap()
            .lines()
            .filter(|line| {
                line.starts_with(AUTHENTICATED_REQUESTS_TOTAL)
                    || line.starts_with(UNAUTHENTICATED_REQUESTS_TOTAL)
            })
            .map(str::to_owned)
            .collect()
    }

    #[tokio::test]
    async fn api_and_mcp_requests_are_recorded_for_whoever_is_signed_in() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open(&dir.path().join("rhizome.db"))
            .await
            .unwrap();
        let store: Arc<dyn Store> = Arc::new(DatabaseStore::new(pool));
        let accounts = store.accounts().unwrap();
        let system = Origin::system();
        let ada = accounts
            .create_user("ada", "Ada", false, &system)
            .await
            .unwrap();
        let session = accounts
            .start_session(&ada, SignInMethod::SignInLink)
            .await
            .unwrap();
        let (secret, _) = accounts
            .create_token(&ada, "agent", Scope::Read, None, &system)
            .await
            .unwrap();
        let cookie = format!("rhizome_session={}", session.token);
        let cookie = [("cookie", cookie.as_str())];
        let bearer = format!("Bearer {secret}");
        let (app, metrics) = app(&store);

        // Signed in on the web (also when the answer is an error) and with
        // an access token on MCP.
        call(&app, "GET", "/api/me", &cookie).await;
        let missing = call(&app, "GET", "/api/projects/ada/missing", &cookie).await;
        assert_eq!(missing.0, StatusCode::NOT_FOUND);
        call(&app, "GET", "/mcp", &[("authorization", &bearer)]).await;

        // Not signed in: no cookie, an unknown one, no token, a wrong one,
        // and a change refused before its session is looked up.
        call(&app, "GET", "/api/me", &[]).await;
        call(&app, "GET", "/api/me", &[("cookie", "rhizome_session=no")]).await;
        call(&app, "GET", "/mcp", &[]).await;
        let wrong = call(&app, "GET", "/mcp", &[("authorization", "Bearer no")]).await;
        assert_eq!(wrong.0, StatusCode::UNAUTHORIZED);
        let refused = call(&app, "PATCH", "/api/me", &cookie).await;
        assert_eq!(refused.0, StatusCode::FORBIDDEN);

        // Routes that never look at who is calling are not counted.
        call(&app, "GET", "/healthz", &cookie).await;

        assert_eq!(
            scraped(&metrics).await,
            [sample(Some("ada"), 3), sample(None, 5)]
        );
    }

    #[tokio::test]
    async fn the_request_that_makes_a_guest_account_is_anonymous() {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open(&dir.path().join("rhizome.db"))
            .await
            .unwrap();
        let store: Arc<dyn Store> = Arc::new(DatabaseStore::new(pool));
        let (app, metrics) = app(&store);

        let change = [
            ("x-rhizome-csrf", "1"),
            ("content-type", "application/json"),
        ];
        let (status, cookie) = call(&app, "PATCH", "/api/me", &change).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(scraped(&metrics).await, [sample(None, 1)]);

        // From then on the guest is a user like any other.
        call(&app, "GET", "/api/me", &[("cookie", &cookie.unwrap())]).await;
        let users = store.accounts().unwrap().users().await.unwrap();
        assert_eq!(
            scraped(&metrics).await,
            [sample(Some(&users[0].handle), 1), sample(None, 1)]
        );
    }

    #[tokio::test]
    async fn folder_mode_has_no_accounts_so_everyone_is_anonymous() {
        let dir = tempfile::tempdir().unwrap();
        let store: Arc<dyn Store> = Arc::new(FolderStore::new(dir.path().to_path_buf()));
        let (app, metrics) = app(&store);
        let change = [("x-rhizome-csrf", "1")];
        call(&app, "POST", "/api/projects/local/x/lock", &change).await;
        call(&app, "GET", "/mcp", &[]).await;
        assert_eq!(scraped(&metrics).await, [sample(None, 2)]);
    }
}
