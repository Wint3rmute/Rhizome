//! The embed link routes of the HTTP API (proposal 0007, task 0007.8): a
//! project's embed links for its Editors, what one link shows for anyone
//! who has it, and the instance settings for admins, whose switch turns
//! embed links off. Folder mode has none of them and answers 404.

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get};
use axum::{Extension, Json, Router};
use serde_json::{Value, json};

use crate::account_api::{account_error_response, accounts_of, admin};
use crate::embeds::{EMBED_TOKEN_PREFIX, EmbedView, NewEmbedLink};
use crate::server::{
    AppState, address_of, error_response, files_json, json_body, manage_error_response,
    message_response, viewer_of,
};
use crate::sessions::Caller;
use crate::settings::{InstanceSettings, SettingsChange};
use crate::store::{ManageError, ProjectAddress};

/// The project routes for embed links, under `/api/projects/{namespace}/{slug}`.
pub(crate) fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/projects/{namespace}/{slug}/embed-links",
            get(list_links).post(create_link),
        )
        .route(
            "/api/projects/{namespace}/{slug}/embed-links/{id}",
            delete(revoke_link),
        )
}

/// The settings as the API answers them.
fn settings_json(settings: InstanceSettings) -> Value {
    json!({ "settings": settings })
}

/// Handles `GET /api/projects/{namespace}/{slug}/embed-links`: the
/// project's embed links that are not revoked, newest first. Editors only.
/// Answers `{ links }`.
async fn list_links(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state.store.embed_links(&address, viewer.as_ref()).await {
        Ok(links) => Json(json!({ "links": links })).into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `POST /api/projects/{namespace}/{slug}/embed-links`: makes an
/// embed link (`{ view, baseline?, expiresInDays? }`). Editors only, while
/// embed links are on. Answers 201 `{ token, link }`; the token is shown
/// only this once.
async fn create_link(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<NewEmbedLink>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let link = match json_body(payload) {
        Ok(link) => link,
        Err((status, message)) => return error_response(status, message),
    };
    match state
        .store
        .create_embed_link(&address, &caller.holder(), link)
        .await
    {
        Ok((token, link)) => (
            StatusCode::CREATED,
            Json(json!({ "token": token, "link": link })),
        )
            .into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}/embed-links/{id}`:
/// revokes an embed link, which stops working at once. Editors only.
/// Answers 204.
async fn revoke_link(
    State(state): State<AppState>,
    Path((namespace, slug, id)): Path<(String, String, i64)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    match state
        .store
        .revoke_embed_link(&address, &caller.holder(), id)
        .await
    {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => manage_error_response(err),
    }
}

/// The embed link token a request carries as `Authorization: Bearer
/// rhz_share_…`.
fn bearer(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|token| token.starts_with(EMBED_TOKEN_PREFIX))
}

/// What an embed link shows, as `GET /api/embed` answers it.
fn embed_json(view: &EmbedView) -> Value {
    json!({
        "project": {
            "id": view.project.to_string(),
            "namespace": view.project.namespace,
            "slug": view.project.slug,
            "name": view.name,
        },
        "view": view.view,
        "path": view.path,
        "revision": view.revision,
        "baseline": view.baseline,
        "files": files_json(&view.files),
    })
}

/// Handles `GET /api/embed`: what the embed link whose token the request
/// sends as `Authorization: Bearer rhz_share_…` shows: `{ project, view,
/// path, revision, baseline, files }`, where `files` holds `main.hcl` and
/// the view's file at the state the link pins. 401 for a missing, unknown,
/// revoked or expired token (and every other reason a link stops working),
/// 404 when its view is gone. Never cached.
pub(crate) async fn embed(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let refused = || {
        (
            StatusCode::UNAUTHORIZED,
            [
                (header::WWW_AUTHENTICATE, "Bearer realm=\"rhizome\""),
                (header::CACHE_CONTROL, "no-store"),
            ],
            Json(json!({
                "message": "this embed link does not work: it was revoked, it expired, or its project is gone",
            })),
        )
            .into_response()
    };
    let Some(token) = bearer(&headers) else {
        return if state.store.accounts().is_some() {
            refused()
        } else {
            manage_error_response(ManageError::Unsupported)
        };
    };
    match state.store.embed_view(token).await {
        Ok(Some(view)) => (
            [(header::CACHE_CONTROL, "no-store")],
            Json(embed_json(&view)),
        )
            .into_response(),
        Ok(None) => refused(),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `GET /api/admin/settings`: the instance's settings, as
/// `{ settings: { embedLinks } }`. Admins only.
pub(crate) async fn settings(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    if let Err(refused) = admin(caller.as_ref()) {
        return refused.into_response();
    }
    match accounts.settings().await {
        Ok(settings) => Json(settings_json(settings)).into_response(),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `PATCH /api/admin/settings`: changes the settings the body
/// names (`{ embedLinks? }`) and answers them all. Admins only.
pub(crate) async fn update_settings(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    payload: Result<Json<SettingsChange>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    if let Err(refused) = admin(caller.as_ref()) {
        return refused.into_response();
    }
    let change = match json_body(payload) {
        Ok(change) => change,
        Err((status, message)) => return error_response(status, message),
    };
    let Some(caller) = caller else {
        return message_response(StatusCode::UNAUTHORIZED, "sign in first");
    };
    match accounts.update_settings(change, &caller.origin()).await {
        Ok(settings) => Json(settings_json(settings)).into_response(),
        Err(err) => account_error_response(&err),
    }
}
