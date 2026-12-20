//! The thread and inbox routes of the HTTP API (proposal 0007, task
//! 0007.7): threads on a project's views, their comments, and the signed-in
//! account's notifications. Folder mode has neither and answers 404.

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Extension, Json, Router};
use serde_json::json;

use crate::events::Page;
use crate::server::{
    AppState, address_of, error_response, json_body, manage_error_response, viewer_of,
};
use crate::sessions::Caller;
use crate::store::{ManageError, ProjectAddress};
use crate::threads::NewThread;

/// Notifications one page holds unless the request asks for another count.
const DEFAULT_PAGE: i64 = 30;

/// The thread and inbox routes.
pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/projects/{namespace}/{slug}/threads",
            get(list_threads).post(create_thread),
        )
        .route(
            "/api/projects/{namespace}/{slug}/threads/{thread}",
            patch(update_thread),
        )
        .route(
            "/api/projects/{namespace}/{slug}/threads/{thread}/comments",
            post(reply),
        )
        .route(
            "/api/projects/{namespace}/{slug}/comments/{comment}",
            patch(edit_comment).delete(delete_comment),
        )
        .route("/api/me/notifications", get(inbox).patch(mark_read))
}

/// Handles `GET /api/projects/{namespace}/{slug}/threads`: every thread of
/// the project with its comments, oldest first. Answers `{ threads }`.
async fn list_threads(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state.store.threads(&address, viewer.as_ref()).await {
        Ok(threads) => Json(json!({ "threads": threads })).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `POST /api/projects/{namespace}/{slug}/threads`: starts a thread
/// (`{ view, anchor, body }`). Answers 201 with the thread.
async fn create_thread(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<NewThread>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let thread = match json_body(payload) {
        Ok(thread) => thread,
        Err((status, message)) => return error_response(status, message),
    };
    match state
        .store
        .create_thread(&address, &caller.holder(), thread)
        .await
    {
        Ok(thread) => (StatusCode::CREATED, Json(thread)).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The body of `POST …/comments` and `PATCH …/comments/{id}`.
#[derive(Debug, serde::Deserialize)]
struct CommentRequest {
    /// The comment's Markdown.
    body: String,
}

/// Handles `POST /api/projects/{namespace}/{slug}/threads/{thread}/comments`:
/// replies in a thread. Answers 201 with the thread.
async fn reply(
    State(state): State<AppState>,
    Path((namespace, slug, thread)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<CommentRequest>, JsonRejection>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    match state
        .store
        .reply_to_thread(&address, &caller.holder(), thread, request.body)
        .await
    {
        Ok(thread) => (StatusCode::CREATED, Json(thread)).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The body of `PATCH …/threads/{thread}`.
#[derive(Debug, serde::Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum ThreadUpdate {
    /// Resolve or reopen a thread.
    Resolve {
        /// Whether the thread should be resolved.
        resolved: bool,
    },
    /// Move a thread on its view.
    Move {
        /// The replacement point or node on this view.
        anchor: crate::threads::Anchor,
    },
}

/// Handles `PATCH /api/projects/{namespace}/{slug}/threads/{thread}`:
/// moves, resolves or reopens a thread. Answers the thread.
async fn update_thread(
    State(state): State<AppState>,
    Path((namespace, slug, thread)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<ThreadUpdate>, JsonRejection>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    let update = match json_body(payload) {
        Ok(update) => update,
        Err((status, message)) => return error_response(status, message),
    };
    let holder = caller.holder();
    let result = match update {
        ThreadUpdate::Resolve { resolved } => {
            state
                .store
                .resolve_thread(&address, &holder, thread, resolved)
                .await
        }
        ThreadUpdate::Move { anchor } => {
            state
                .store
                .move_thread(&address, &holder, thread, anchor)
                .await
        }
    };
    match result {
        Ok(thread) => Json(thread).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `PATCH /api/projects/{namespace}/{slug}/comments/{comment}`:
/// changes a comment's text. Only its author can. Answers its thread.
async fn edit_comment(
    State(state): State<AppState>,
    Path((namespace, slug, comment)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<CommentRequest>, JsonRejection>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    match state
        .store
        .edit_comment(&address, &caller.holder(), comment, request.body)
        .await
    {
        Ok(thread) => Json(thread).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}/comments/{comment}`.
/// Only the project's owners and instance admins can. Answers its thread.
async fn delete_comment(
    State(state): State<AppState>,
    Path((namespace, slug, comment)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    match state
        .store
        .delete_comment(&address, &caller.holder(), comment)
        .await
    {
        Ok(thread) => Json(thread).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The query of `GET /api/me/notifications`.
#[derive(Debug, Default, serde::Deserialize)]
struct InboxQuery {
    /// Only notifications older than this one (the `next` of the previous
    /// page).
    before: Option<i64>,
    /// How many, 1 to [`crate::events::MAX_PAGE`].
    limit: Option<i64>,
}

/// Handles `GET /api/me/notifications`: a page of the caller's inbox,
/// newest first. Answers `{ notifications, unread, next }`; someone not
/// signed in has an empty one.
async fn inbox(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    Query(query): Query<InboxQuery>,
) -> Response {
    let caller = caller.map(|Extension(caller)| caller);
    let Some(actor) = caller.as_ref().and_then(Caller::actor) else {
        return Json(json!({ "notifications": [], "unread": 0, "next": null })).into_response();
    };
    let page = Page {
        before: query.before,
        limit: query.limit.unwrap_or(DEFAULT_PAGE),
    };
    match state.store.inbox(&actor, page).await {
        Ok(inbox) => Json(inbox).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The body of `PATCH /api/me/notifications`.
#[derive(Debug, serde::Deserialize)]
struct MarkRead {
    /// The notifications to mark read; every one when left out.
    ids: Option<Vec<i64>>,
}

/// Handles `PATCH /api/me/notifications`: marks notifications read.
/// Answers `{ unread }`.
async fn mark_read(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    payload: Result<Json<MarkRead>, JsonRejection>,
) -> Response {
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let caller = caller.map(|Extension(caller)| caller);
    let Some(actor) = caller.as_ref().and_then(Caller::actor) else {
        return manage_error_response(ManageError::Forbidden(
            "sign in to read notifications".to_owned(),
        ));
    };
    match state.store.mark_read(&actor, request.ids).await {
        Ok(unread) => Json(json!({ "unread": unread })).into_response(),
        Err(err) => manage_error_response(err),
    }
}
