//! The history routes of the HTTP API (proposal 0007, task 0007.6): a
//! project's revisions, reading it at a past revision or baseline, restoring
//! a revision, and baselines. Folder mode keeps no history and answers 404.

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Extension, Json, Router};
use serde_json::{Value, json};

use crate::accounts::Actor;
use crate::history::{At, NewBaseline, RevisionPage};
use crate::server::{
    AppState, address_of, error_response, json_body, manage_error_response, snapshot_json,
    viewer_of,
};
use crate::sessions::Caller;
use crate::store::ProjectAddress;

/// Revisions one page holds unless the request asks for another count.
const DEFAULT_PAGE: i64 = 50;

/// The history routes, under `/api/projects/{namespace}/{slug}`.
pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/projects/{namespace}/{slug}/revisions",
            get(list_revisions),
        )
        .route(
            "/api/projects/{namespace}/{slug}/revisions/{number}",
            get(revision),
        )
        .route(
            "/api/projects/{namespace}/{slug}/revisions/{number}/restore",
            post(restore_revision),
        )
        .route(
            "/api/projects/{namespace}/{slug}/baselines",
            get(list_baselines).post(create_baseline),
        )
        .route(
            "/api/projects/{namespace}/{slug}/baselines/{baseline}",
            axum::routing::delete(delete_baseline),
        )
}

/// The query naming a past state: `?revision=<n>` or `?baseline=<slug>`.
#[derive(Debug, Default, serde::Deserialize)]
pub(crate) struct StateQuery {
    /// A revision number.
    revision: Option<i64>,
    /// A baseline's slug.
    baseline: Option<String>,
}

impl StateQuery {
    /// The state the query names; the head when it names none.
    ///
    /// # Errors
    ///
    /// Returns why when it names both.
    pub(crate) fn at(self) -> Result<At, String> {
        At::of(self.revision, self.baseline.filter(|slug| !slug.is_empty()))
    }
}

/// The answer of `GET …/files?revision=` or `?baseline=`: the project's
/// tree at that state, plus `revision` (the number read) and `baseline`
/// when one was named.
pub(crate) async fn past_files(
    state: &AppState,
    address: &ProjectAddress,
    viewer: Option<&Actor>,
    at: &At,
) -> Response {
    match state.store.read_project_at(address, viewer, at).await {
        Ok(past) => {
            let mut body = snapshot_json(&past.snapshot);
            body.insert("revision".to_owned(), json!(past.revision));
            body.insert("baseline".to_owned(), json!(past.baseline));
            Json(Value::Object(body)).into_response()
        }
        Err(err) => manage_error_response(err),
    }
}

/// The query of `GET …/revisions`.
#[derive(Debug, Default, serde::Deserialize)]
struct RevisionsQuery {
    /// Only revisions numbered below this one (the `next` of the previous
    /// page).
    before: Option<i64>,
    /// How many revisions to read, 1 to [`crate::events::MAX_PAGE`].
    limit: Option<i64>,
}

/// Handles `GET /api/projects/{namespace}/{slug}/revisions`: a page of the
/// project's revisions, newest first. Answers `{ revisions, next }`, where
/// `next` is the `before` of the next page, or `null` on the last one.
async fn list_revisions(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
    Query(query): Query<RevisionsQuery>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    let page = RevisionPage {
        before: query.before,
        limit: query.limit.unwrap_or(DEFAULT_PAGE),
    };
    match state.store.revisions(&address, viewer.as_ref(), page).await {
        Ok(revisions) => {
            let last = revisions.last().map(|revision| revision.number);
            // Revision 1 is the first: below it there is nothing.
            let next = last.filter(|&number| number > 1);
            Json(json!({ "revisions": revisions, "next": next })).into_response()
        }
        Err(err) => manage_error_response(err),
    }
}

/// Handles `GET /api/projects/{namespace}/{slug}/revisions/{number}`.
async fn revision(
    State(state): State<AppState>,
    Path((namespace, slug, number)): Path<(String, String, i64)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state
        .store
        .revision(&address, viewer.as_ref(), number)
        .await
    {
        Ok(revision) => Json(revision).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `POST /api/projects/{namespace}/{slug}/revisions/{number}/restore`:
/// saves that revision's content as a new revision, under the caller's
/// lock (taken when the project is free). Editors can. Answers
/// `{ version }`.
async fn restore_revision(
    State(state): State<AppState>,
    Path((namespace, slug, number)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    match state
        .store
        .restore_revision(&address, &caller.holder(), number)
        .await
    {
        Ok(version) => Json(json!({ "version": version })).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `GET /api/projects/{namespace}/{slug}/baselines`: the project's
/// baselines, newest revision first. Answers `{ baselines }`.
async fn list_baselines(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state.store.baselines(&address, viewer.as_ref()).await {
        Ok(baselines) => Json(json!({ "baselines": baselines })).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The body of `POST …/baselines`.
#[derive(Debug, serde::Deserialize)]
struct BaselineRequest {
    /// The baseline's name.
    name: String,
    /// What it is for.
    #[serde(default)]
    description: String,
    /// The revision to pin; the head when left out.
    revision: Option<i64>,
}

/// Handles `POST /api/projects/{namespace}/{slug}/baselines`: creates a
/// baseline. Editors can. Answers 201 with the baseline, 409 `{ exists }`
/// when the project has one with the same slug.
async fn create_baseline(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<BaselineRequest>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let baseline = NewBaseline {
        name: request.name,
        description: request.description,
        revision: request.revision,
    };
    match state
        .store
        .create_baseline(&address, &caller.holder(), baseline)
        .await
    {
        Ok(baseline) => (StatusCode::CREATED, Json(baseline)).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}/baselines/{baseline}`.
/// Only the project's owners can. Answers 204.
async fn delete_baseline(
    State(state): State<AppState>,
    Path((namespace, slug, baseline)): Path<(String, String, String)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    match state
        .store
        .delete_baseline(&address, &caller.holder(), &baseline)
        .await
    {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => manage_error_response(err),
    }
}
