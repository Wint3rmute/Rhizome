//! The activity routes of the HTTP API (proposal 0007, task 0007.5): a
//! project's activity feed and the instance-wide audit trail for admins.
//! Both read the `events` table (see [`crate::events`]); folder mode keeps
//! none and answers 404.

use axum::Extension;
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use crate::account_api::{account_error_response, accounts_of, admin};
use crate::events::Page;
use crate::server::{AppState, address_of, manage_error_response, unreadable_response, viewer_of};
use crate::sessions::Caller;

/// Events one page holds unless the request asks for another count.
const DEFAULT_PAGE: i64 = 50;

/// The query of `GET …/activity` and `GET /api/admin/events`.
#[derive(Debug, Default, serde::Deserialize)]
pub(crate) struct EventsQuery {
    /// Only events older than this one (the `next` of the previous page).
    before: Option<i64>,
    /// How many events to read, 1 to [`crate::events::MAX_PAGE`].
    limit: Option<i64>,
    /// Only events whose kind starts with this (`auth.`); the trail only.
    kind: Option<String>,
}

impl EventsQuery {
    /// The page the query asks for.
    fn page(&self) -> Page {
        Page {
            before: self.before,
            limit: self.limit.unwrap_or(DEFAULT_PAGE),
        }
    }
}

/// Handles `GET /api/projects/{namespace}/{slug}/activity`: a page of the
/// project's activity feed for whoever may read the project, newest first,
/// with saves grouped by edit hold. Answers `{ entries, next }`.
pub(crate) async fn project_activity(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
    Query(query): Query<EventsQuery>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state
        .store
        .activity(&address, viewer.as_ref(), query.page())
        .await
    {
        Ok(activity) => Json(activity).into_response(),
        Err(err) => unreadable_response(&state, &address, viewer.as_ref(), "/activity", &err).await,
    }
}

/// Handles `GET /api/admin/events`: a page of the instance's audit trail,
/// newest first, optionally only `?kind=` prefixes such as `auth.`. Admins
/// only. Answers `{ events, next }`.
pub(crate) async fn audit_trail(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    Query(query): Query<EventsQuery>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    if let Err(refused) = admin(caller.as_ref()) {
        return refused.into_response();
    }
    let page = query.page();
    let kind = query.kind.as_deref().filter(|kind| !kind.is_empty());
    match accounts.audit_trail(kind, page).await {
        Ok(events) => {
            let full = i64::try_from(events.len()).is_ok_and(|read| read >= page.count());
            let next = full.then(|| events.last().map(|event| event.id)).flatten();
            Json(json!({ "events": events, "next": next })).into_response()
        }
        Err(err) => account_error_response(&err),
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}/activity/{event}`:
/// removes one entry of the project's feed. Owners and instance admins only.
/// Answers 204.
pub(crate) async fn delete_event(
    State(state): State<AppState>,
    Path((namespace, slug, event)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = address_of((namespace, slug));
    match state
        .store
        .delete_activity_event(&address, &caller.holder(), event)
        .await
    {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => manage_error_response(err),
    }
}
