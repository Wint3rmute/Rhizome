//! HTTP server layer built on axum.
//!
//! This module owns the axum router: every route the `rhizome web` subcommand
//! exposes — liveness, the instance and project API, MCP, and the embedded
//! frontend — is assembled here, so handlers can be exercised in-process with
//! `tower::ServiceExt::oneshot` without binding a socket.
//!
//! Projects are addressed as `/api/projects/{namespace}/{slug}` (proposal
//! 0007). Folder mode serves the `local` namespace only; in database mode a
//! namespace is a user's or a group's handle, and the store checks the
//! caller's role on every project it touches ([`crate::access`]).

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context as _;
use axum::body::{Body, Bytes};
use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, FromRequest, FromRequestParts, Path, Query, Request, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json, Router, middleware, routing::get, routing::post};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use rust_embed::EmbeddedFile;
use serde_json::{Map, Value, json};
use tower_http::trace::{DefaultMakeSpan, DefaultOnResponse, TraceLayer};
use tracing::Level;

use crate::access::{Role, Visibility};
use crate::accounts::Actor;
use crate::assets::StaticAssets;
use crate::database::DatabaseStore;
use crate::history::At;
use crate::live::Hub;
use crate::live_store::LiveStore;
use crate::locks::{Holder, LockInfo};
use crate::mcp::RhizomeMcp;
use crate::save_chain::{SaveChains, SaveTurn};
use crate::sessions::{self, Caller, MemorySessions, Sessions};
use crate::settings::InstanceSettings;
use crate::store::{
    FolderStore, LockOutcome, ManageError, ProjectAddress, ProjectMember, ProjectSnapshot,
    ProjectSummary, ReleaseOutcome, Store,
};
use crate::usage::Usage;
use crate::{
    account_api, activity_api, ard, events, group_api, history_api, llms, origin, sentry, storage,
};

/// Shared axum state: where projects live and where browser errors go.
#[derive(Clone)]
pub(crate) struct AppState {
    /// The projects, behind the storage boundary HTTP and MCP share.
    pub(crate) store: Arc<dyn Store>,
    /// Where `/api/sentry` forwards envelopes; `None` logs them instead.
    sentry: Option<sentry::Endpoint>,
    /// The origin of the web app's pages, when it is configured.
    pub(crate) public_origin: Option<origin::PublicOrigin>,
    /// Where the store announces changes to the open live sockets.
    pub(crate) hub: Hub,
    /// The web app's recent saves; those of one project take turns.
    saves: Arc<SaveChains>,
}

/// The file database mode keeps in its data dir.
pub const DATABASE_FILE: &str = "rhizome.db";

/// Where `rhizome web` keeps its projects.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    /// Folder mode: one plain directory per project in this directory.
    Folder(PathBuf),
    /// Database mode (the default): every project and its history in the
    /// SQLite database [`DATABASE_FILE`] in this data dir, created on first
    /// start.
    Database(PathBuf),
}

impl Mode {
    /// Opens the store this mode serves.
    ///
    /// # Errors
    ///
    /// Returns an error when the data dir cannot be created or the database
    /// cannot be opened.
    pub async fn store(&self) -> anyhow::Result<Arc<dyn Store>> {
        match self {
            Self::Folder(dir) => Ok(Arc::new(FolderStore::new(dir.clone()))),
            Self::Database(data_dir) => {
                tokio::fs::create_dir_all(data_dir).await.with_context(|| {
                    format!("failed to create the data dir {}", data_dir.display())
                })?;
                let pool = crate::db::open(&data_dir.join(DATABASE_FILE)).await?;
                Ok(Arc::new(DatabaseStore::new(pool)))
            }
        }
    }
}

/// Builds the complete axum router for a folder-mode server over `data_dir`.
///
/// Keep the router in this module as the single place that registers
/// routes; the binary only binds a listener and hands it to
/// [`axum::serve()`].
pub fn app(data_dir: PathBuf) -> Router {
    app_with_sentry(data_dir, None)
}

/// Like [`app`], with a Sentry endpoint.
///
/// Browser envelopes are forwarded to it (`RHIZOME_SENTRY_ENDPOINT`). With `None` they are only logged, so the same
/// binary can be tested and shipped without tests reporting to Sentry.
pub fn app_with_sentry(data_dir: PathBuf, sentry: Option<sentry::Endpoint>) -> Router {
    app_with_store(Arc::new(FolderStore::new(data_dir)), sentry)
}

/// Builds the router over any [`Store`]. HTTP handlers and MCP tools share
/// it, so an edit through MCP and an edit through the web contend on the
/// same per-project locks (proposal 0004).
pub fn app_with_store(store: Arc<dyn Store>, sentry: Option<sentry::Endpoint>) -> Router {
    live_app(store, sentry, None, Usage::default()).0
}

/// [`app_with_store`], with the hub its live sockets listen to, so the
/// server can close them when it shuts down. The store is wrapped in a
/// [`LiveStore`] here, before the HTTP handlers and the MCP tools get it,
/// so every change made through either is announced. The authentication
/// middlewares record who sent each request in `usage`.
pub(crate) fn live_app(
    store: Arc<dyn Store>,
    sentry: Option<sentry::Endpoint>,
    public_origin: Option<origin::PublicOrigin>,
    usage: Usage,
) -> (Router, Hub) {
    crate::metrics::handle();
    let live = LiveStore::new(store);
    let hub = live.hub();
    let store: Arc<dyn Store> = Arc::new(live);
    // The routes that know who is calling: reads look the session up,
    // writes get one created on first use (see `sessions::layer`).
    let sessions = store.accounts().map_or_else(
        || Sessions::Memory(MemorySessions::new()),
        Sessions::Database,
    );
    let projects = Router::new()
        .merge(account_routes())
        .route("/api/projects", get(list_projects))
        .route(
            "/api/projects/{namespace}/{slug}",
            get(project_metadata)
                .patch(update_project)
                .delete(delete_project),
        )
        .route(
            "/api/projects/{namespace}/{slug}/members",
            get(list_members).put(set_member),
        )
        .route(
            "/api/projects/{namespace}/{slug}/members/{handle}",
            axum::routing::delete(remove_member),
        )
        .route(
            "/api/projects/{namespace}/{slug}/files",
            get(read_project_files)
                .put(write_project_files)
                .patch(patch_project_files),
        )
        .route("/api/live", get(crate::live_api::live))
        .merge(history_api::routes())
        .merge(crate::threads_api::routes())
        .merge(crate::embeds_api::routes())
        .route(
            "/api/projects/{namespace}/{slug}/activity",
            get(activity_api::project_activity),
        )
        .route(
            "/api/projects/{namespace}/{slug}/activity/{event}",
            axum::routing::delete(activity_api::delete_event),
        )
        .route("/api/projects/{namespace}/{slug}/lock", post(acquire_lock))
        .route(
            "/api/projects/{namespace}/{slug}/release",
            post(release_lock),
        )
        .route("/api/trash", get(list_trash))
        .route(
            "/api/trash/{namespace}/{slug}",
            axum::routing::delete(purge_project),
        )
        .route(
            "/api/trash/{namespace}/{slug}/restore",
            post(restore_project),
        )
        .route_layer(middleware::from_fn_with_state(
            (sessions, usage.clone()),
            sessions::layer,
        ))
        // Responses depend on who is asking and what changed since: a browser
        // must never cache them (a cached 410 kept an address blocked after
        // its project was deleted for good).
        .layer(middleware::map_response(no_store));
    let mcp = mcp_routes(&store, usage);
    let router = Router::new()
        .route("/healthz", get(healthz))
        .route("/api/version", get(version))
        .route("/api/welcome-banner", get(welcome_banner))
        .route("/api/instance", get(instance))
        .route("/api/embed", get(crate::embeds_api::embed))
        .route("/llms.txt", get(llms_txt))
        .route("/.well-known/ard.json", get(ard_json))
        .merge(projects)
        .route(
            "/api/sentry",
            post(sentry_tunnel).layer(DefaultBodyLimit::max(SENTRY_ENVELOPE_LIMIT)),
        )
        .merge(mcp)
        .fallback(get(spa_fallback))
        .with_state(AppState {
            store,
            sentry,
            public_origin,
            hub: hub.clone(),
            saves: Arc::default(),
        })
        .layer(middleware::from_fn(crate::metrics::track_metrics))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(DefaultMakeSpan::new().level(Level::INFO))
                .on_response(DefaultOnResponse::new().level(Level::INFO)),
        );
    (router, hub)
}

/// The MCP endpoint over `store`. MCP clients sign in with an access token
/// in database mode.
fn mcp_routes(store: &Arc<dyn Store>, usage: Usage) -> Router<AppState> {
    let mcp_store = Arc::clone(store);
    let mcp = StreamableHttpService::new(
        move || Ok(RhizomeMcp::new(Arc::clone(&mcp_store))),
        Arc::new(LocalSessionManager::default()),
        StreamableHttpServerConfig::default().with_allowed_hosts([
            "localhost",
            "127.0.0.1",
            "::1",
            rhizome_core::PUBLIC_HOST,
        ]),
    );
    Router::new()
        .nest_service("/mcp", mcp)
        .layer(middleware::from_fn_with_state(
            (store.accounts(), usage),
            crate::mcp::authenticate,
        ))
}

/// Marks a response as not cacheable, so the browser always asks the server
/// again for the per-project and account routes.
async fn no_store(response: Response) -> Response {
    let mut response = response;
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

/// The account, group and handle routes, which know who is calling (see
/// [`account_api`] and [`group_api`]).
fn account_routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/me",
            get(account_api::me).patch(account_api::update_me),
        )
        .route(
            "/api/me/tokens",
            get(account_api::list_tokens).post(account_api::create_token),
        )
        .route(
            "/api/me/tokens/{id}",
            axum::routing::delete(account_api::revoke_token),
        )
        .route("/api/auth/logout", post(account_api::logout))
        .route("/api/auth/link", post(account_api::use_link))
        .route("/api/auth/link/peek", post(account_api::peek_link))
        .route("/api/setup", post(account_api::setup))
        .route("/api/admin/users", get(account_api::list_users))
        .route("/api/admin/events", get(activity_api::audit_trail))
        .route(
            "/api/admin/settings",
            get(crate::embeds_api::settings).patch(crate::embeds_api::update_settings),
        )
        .route(
            "/api/admin/users/{handle}",
            axum::routing::patch(account_api::update_user),
        )
        .route(
            "/api/groups",
            get(group_api::my_groups).post(group_api::create_group),
        )
        .route(
            "/api/groups/{handle}",
            get(group_api::group).patch(group_api::update_group),
        )
        .route(
            "/api/groups/{handle}/members",
            axum::routing::put(group_api::set_group_member),
        )
        .route(
            "/api/groups/{handle}/members/{user}",
            axum::routing::delete(group_api::remove_group_member),
        )
        .route("/api/handles", get(group_api::search_handles))
        .route("/api/handles/{handle}", get(group_api::handle))
}

/// Handles `GET /llms.txt`: the generated index for LLM clients.
async fn llms_txt() -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        llms::render(),
    )
        .into_response()
}

/// Handles `GET /.well-known/ard.json`: the generated agentic resource
/// discovery manifest.
async fn ard_json() -> Response {
    (
        [
            (header::CONTENT_TYPE, "application/json"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        ard::render(),
    )
        .into_response()
}

/// Handles `GET /healthz`, used by orchestrators/tests to probe liveness.
async fn healthz() -> &'static str {
    "ok"
}

/// Largest Sentry envelope accepted by `/api/sentry`. Session Replay chunks
/// and profiles can exceed axum's 2 MB default.
const SENTRY_ENVELOPE_LIMIT: usize = 10 * 1024 * 1024;

/// Tunnel endpoint the browser SDK posts envelopes to (`tunnel` option). The
/// envelope is checked to belong to our Sentry project, then forwarded as-is;
/// Sentry's status is passed back so the SDK can back off on rate limits.
async fn sentry_tunnel(State(state): State<AppState>, body: Bytes) -> Response {
    let Some(endpoint) = &state.sentry else {
        return sentry::log_payload(&body).into_response();
    };
    if let Err(error) = sentry::check_envelope(&body, endpoint) {
        tracing::warn!(%error, "rejected sentry envelope");
        return (StatusCode::BAD_REQUEST, error.to_string()).into_response();
    }
    sentry::answer(sentry::forward(endpoint, body).await).into_response()
}

/// The commit this binary was built from, injected by the build (see
/// `nix/backend.nix`). Local builds have no injected value and report `dev`.
const GIT_SHA: &str = match option_env!("RHIZOME_GIT_SHA") {
    Some(sha) => sha,
    None => "dev",
};

/// Release tag this binary was built from, if any (see `nix/backend.nix`).
/// Empty for untagged commits and local builds; CI tag builds inject it via
/// `RHIZOME_GIT_TAG` (see `flake.nix` and `.github/workflows/app.yml`).
const GIT_TAG: &str = match option_env!("RHIZOME_GIT_TAG") {
    Some(tag) => tag,
    None => "",
};

/// Hash on the server so dismissal also works on plain HTTP origins.
fn welcome_banner_payload(markdown: &str) -> Value {
    if markdown.trim().is_empty() {
        return Value::Null;
    }
    json!({ "markdown": markdown, "hash": crate::accounts::hash_secret(markdown) })
}

/// Serves the configured Markdown or JSON null when the banner is disabled.
async fn welcome_banner() -> Json<Value> {
    let markdown = std::env::var("RHIZOME_WELCOME_BANNER").unwrap_or_default();
    Json(welcome_banner_payload(&markdown))
}

/// Builds the `GET /api/version` payload: the build commit plus the release
/// tag when built from a tagged commit (omitted otherwise).
fn version_payload(sha: &str, tag: &str) -> Value {
    if tag.is_empty() {
        serde_json::json!({ "git_sha": sha })
    } else {
        serde_json::json!({ "git_sha": sha, "git_tag": tag })
    }
}

/// Handles `GET /api/version`: the commit (and release tag, if any) the
/// running server was built from.
async fn version() -> Json<Value> {
    Json(version_payload(GIT_SHA, GIT_TAG))
}

/// Handles `GET /api/instance`: which mode the server runs in, which
/// features are on and which login providers exist, so the web app can hide
/// what the mode lacks. Folder mode has no accounts, history or threads;
/// database mode has accounts, with guests as the only way in so far, and
/// `embedLinks` while an admin leaves embed links on.
async fn instance(State(state): State<AppState>) -> Json<Value> {
    let accounts = state.store.accounts();
    let mut features = Vec::new();
    if let Some(accounts) = &accounts {
        features.push("accounts");
        let settings = accounts.settings().await.unwrap_or_else(|err| {
            tracing::error!(%err, "failed to read the instance settings");
            InstanceSettings::default()
        });
        if settings.embed_links {
            features.push("embedLinks");
        }
    }
    let accounts = accounts.is_some();
    Json(json!({
        "mode": state.store.mode(),
        "features": features,
        "loginProviders": if accounts { vec!["guest"] } else { Vec::new() },
    }))
}

/// A project's address as its route names it.
pub(crate) fn address_of((namespace, slug): (String, String)) -> ProjectAddress {
    ProjectAddress::new(namespace, slug)
}

/// The project a route names (`{namespace}/{slug}`), and the number of the
/// thread or comment it names after them, if any. A request whose path does
/// not fit is answered 400 before the handler runs.
pub(crate) struct ProjectPath {
    /// The project.
    pub address: ProjectAddress,
    /// The id the route ends in, `0` on a route without one (ids start at 1).
    pub item: i64,
}

impl<S: Send + Sync> FromRequestParts<S> for ProjectPath {
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Path(params) = Path::<Vec<(String, String)>>::from_request_parts(parts, state)
            .await
            .map_err(IntoResponse::into_response)?;
        let named = |key: &str| {
            params
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value.clone())
        };
        let (Some(namespace), Some(slug)) = (named("namespace"), named("slug")) else {
            return Err(error_response(StatusCode::BAD_REQUEST, "invalid project"));
        };
        let item = params
            .iter()
            .find(|(name, _)| !matches!(name.as_str(), "namespace" | "slug"))
            .map_or(Ok(0), |(_, value)| value.parse())
            .map_err(|_| error_response(StatusCode::BAD_REQUEST, "invalid id"))?;
        Ok(Self {
            address: ProjectAddress::new(namespace, slug),
            item,
        })
    }
}

/// The account behind `caller`, whose role on a project reads are checked
/// for; `None` for an anonymous visitor and in folder mode.
pub(crate) fn viewer_of(caller: Option<&Caller>) -> Option<Actor> {
    caller.and_then(Caller::actor)
}

/// A project as the API describes it: its address (`id`, also split into
/// `namespace` and `slug`), display name, timestamps, who may see it
/// (`visibility`) and the caller's `role` on it.
pub(crate) fn project_json(summary: &ProjectSummary) -> Map<String, Value> {
    let mut project = Map::new();
    project.insert("id".to_owned(), json!(summary.address.to_string()));
    project.insert("namespace".to_owned(), json!(summary.address.namespace));
    if let Some(name) = &summary.namespace_display_name {
        project.insert("namespaceDisplayName".to_owned(), json!(name));
    }
    project.insert("slug".to_owned(), json!(summary.address.slug));
    project.insert("name".to_owned(), json!(summary.name));
    project.insert("createdAt".to_owned(), json!(summary.created_at));
    project.insert("updatedAt".to_owned(), json!(summary.updated_at));
    project.insert("visibility".to_owned(), json!(summary.visibility.as_str()));
    project.insert("role".to_owned(), json!(summary.role.as_str()));
    project
}

/// Who holds a project, as every lock-aware answer reports it: `lockedBy`
/// (the holder's display name, or `null`), `lockExpiresAt` while held, and
/// `lockedByYou`, whether the calling tab is the holder.
pub(crate) fn lock_fields(lock: Option<&LockInfo>, caller: Option<&Caller>) -> Map<String, Value> {
    let mut fields = Map::new();
    if let Some(info) = lock {
        let yours = caller.is_some_and(|caller| caller.holder().id == info.holder.id);
        fields.insert("lockedBy".to_owned(), json!(info.holder.name));
        fields.insert(
            "lockExpiresAt".to_owned(),
            lock_expiry_response(info.expires_at),
        );
        fields.insert("lockedByYou".to_owned(), json!(yours));
    } else {
        fields.insert("lockedBy".to_owned(), Value::Null);
        fields.insert("lockedByYou".to_owned(), json!(false));
    }
    fields
}

/// A JSON refusal: `{ message }` with `status`.
pub(crate) fn message_response(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({ "message": message.into() }))).into_response()
}

/// A 409 refusal naming whoever holds `address`.
fn locked_response(address: &ProjectAddress, holder: &str) -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({
            "lockedBy": holder,
            "lockedByYou": false,
            "message": format!("project `{address}` is locked by `{holder}`"),
        })),
    )
        .into_response()
}

/// A 409 refusal for an address a project in the trash holds: `exists`
/// names the address and `inTrash` says why it is taken.
fn trashed_response(address: &str) -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({
            "exists": address,
            "inTrash": true,
            "message": format!("project `{address}` is in the trash: restore it or delete it for good first"),
        })),
    )
        .into_response()
}

/// The answer for a project that could not be read: 404 when it does not
/// exist (or the caller may not see it), 500 (logged) when the storage
/// failed.
fn project_error_response(err: &storage::ProjectError) -> Response {
    match err {
        storage::ProjectError::Unknown(_) => {
            error_response(StatusCode::NOT_FOUND, "unknown project")
        }
        storage::ProjectError::Io(err) => {
            tracing::error!(?err, "failed to read project");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "failed to read project")
        }
    }
}

/// A 308 to the API path of `moved` (plus `suffix`, such as `/files`):
/// where a renamed or moved project lives now. `movedTo` names it.
fn moved_response(moved: &ProjectAddress, suffix: &str) -> Response {
    (
        StatusCode::PERMANENT_REDIRECT,
        [(header::LOCATION, format!("/api/projects/{moved}{suffix}"))],
        Json(json!({
            "movedTo": moved.to_string(),
            "message": format!("the project moved to `{moved}`"),
        })),
    )
        .into_response()
}

/// The answer for a project that could not be read at `address`: a 308 to
/// its new address (plus `suffix`) when it was renamed or moved and
/// `viewer` can see it there, the plain refusal otherwise.
pub(crate) async fn unreadable_response(
    state: &AppState,
    address: &ProjectAddress,
    viewer: Option<&Actor>,
    suffix: &str,
    err: &storage::ProjectError,
) -> Response {
    if matches!(err, storage::ProjectError::Unknown(_)) {
        match state.store.moved_to(address, viewer).await {
            Ok(Some(moved)) => return moved_response(&moved, suffix),
            Ok(None) => {}
            Err(err) => tracing::error!(?err, "failed to look up a moved project"),
        }
    }
    project_error_response(err)
}

/// The answer for a failed management operation (visibility, members,
/// transfers, handle renames).
pub(crate) fn manage_error_response(err: ManageError) -> Response {
    match err {
        ManageError::Unknown(_) => error_response(StatusCode::NOT_FOUND, "unknown project"),
        ManageError::UnknownHandle(_) | ManageError::Missing(_) => {
            message_response(StatusCode::NOT_FOUND, err.to_string())
        }
        ManageError::Forbidden(message) => message_response(StatusCode::FORBIDDEN, message),
        ManageError::Invalid(message) => message_response(StatusCode::BAD_REQUEST, message),
        ManageError::Exists(ref taken) => (
            StatusCode::CONFLICT,
            Json(json!({ "exists": taken, "message": err.to_string() })),
        )
            .into_response(),
        ManageError::Trashed(address) => trashed_response(&address),
        ManageError::Locked { ref holder } => (
            StatusCode::CONFLICT,
            Json(json!({
                "lockedBy": holder,
                "lockedByYou": false,
                "message": err.to_string(),
            })),
        )
            .into_response(),
        ManageError::Unsupported => message_response(
            StatusCode::NOT_FOUND,
            "folder mode has no accounts, members, visibility or history",
        ),
        ManageError::Io(err) => {
            tracing::error!(?err, "failed to manage a project");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to manage the project",
            )
        }
    }
}

/// Query of `GET /api/projects`.
#[derive(Debug, Default, serde::Deserialize)]
struct ListProjectsQuery {
    /// Only the projects in this namespace.
    namespace: Option<String>,
    /// Only the projects whose name or address contains this, case ignored.
    q: Option<String>,
}

/// Handles `GET /api/projects`: every project the caller can see (in one
/// namespace with `?namespace=`, matching `?q=`), with its lock state. Only
/// metadata: files load one project at a time.
async fn list_projects(
    State(state): State<AppState>,
    Query(query): Query<ListProjectsQuery>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    let needle = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .map(str::to_lowercase);
    match state.store.list_projects(viewer.as_ref()).await {
        Ok(projects) => {
            let projects: Vec<Value> = projects
                .iter()
                .filter(|summary| {
                    query
                        .namespace
                        .as_ref()
                        .is_none_or(|namespace| summary.address.namespace == *namespace)
                })
                .filter(|summary| {
                    needle.as_ref().is_none_or(|needle| {
                        summary.name.to_lowercase().contains(needle)
                            || summary.address.to_string().contains(needle)
                    })
                })
                .map(|summary| {
                    let mut project = project_json(summary);
                    project.extend(lock_fields(
                        state.store.lock_info(&summary.address).as_ref(),
                        caller.as_ref(),
                    ));
                    Value::Object(project)
                })
                .collect();
            Json(json!({ "projects": projects })).into_response()
        }
        Err(err) => {
            tracing::error!(?err, "failed to list projects");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "failed to list projects")
        }
    }
}

/// Handles `GET /api/projects/{namespace}/{slug}`: the project's metadata,
/// version and lock state. A renamed or moved project answers 308 to its new
/// address.
async fn project_metadata(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let caller = caller.map(|Extension(caller)| caller);
    let viewer = viewer_of(caller.as_ref());
    match state.store.read_project(&address, viewer.as_ref()).await {
        Ok(snapshot) => {
            let mut project = project_json(&snapshot.summary);
            project.insert("version".to_owned(), json!(snapshot.version));
            project.extend(lock_fields(
                state.store.lock_info(&address).as_ref(),
                caller.as_ref(),
            ));
            Json(Value::Object(project)).into_response()
        }
        Err(storage::ProjectError::Unknown(_))
            if in_trash(&state, &address, viewer.as_ref()).await =>
        {
            (
                StatusCode::GONE,
                Json(json!({
                    "inTrash": true,
                    "message": format!("project `{address}` is in the trash"),
                })),
            )
                .into_response()
        }
        Err(err) => unreadable_response(&state, &address, viewer.as_ref(), "", &err).await,
    }
}

/// Whether a project in `viewer`'s trash holds `address`.
async fn in_trash(state: &AppState, address: &ProjectAddress, viewer: Option<&Actor>) -> bool {
    match state.store.trashed_projects(viewer).await {
        Ok(trashed) => trashed
            .iter()
            .any(|project| project.summary.address == *address),
        Err(err) => {
            tracing::error!(?err, "failed to list the trash");
            false
        }
    }
}

/// The paths a `GET …/files` query asks for, one `path=` each, or `None` for
/// the whole tree. A path that is not spelled the way the tree spells it would
/// never match and read as missing, so it is refused.
fn wanted_paths(query: Vec<(String, String)>) -> Result<Option<BTreeSet<String>>, String> {
    let mut wanted = BTreeSet::new();
    for (key, path) in query {
        if key != "path" {
            continue;
        }
        if path.is_empty() || storage::normalize_relative(&path).as_ref() != Ok(&path) {
            return Err(format!("`{path}` is not the path of a project file"));
        }
        wanted.insert(path);
    }
    Ok((!wanted.is_empty()).then_some(wanted))
}

/// Handles `GET /api/projects/{namespace}/{slug}/files`: the project's whole
/// tree with contents, in the shape `PUT` takes back (`path`, plus `content`
/// for files), and the version a save names as its base. `?path=` (once
/// per path) answers only those entries of the head, and lists the ones that
/// do not exist as `missing`: what a tab that knows which files a save
/// changed fetches. A renamed or moved project answers 308 to its new address.
async fn read_project_files(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
    Query(query): Query<history_api::StateQuery>,
    Query(only): Query<Vec<(String, String)>>,
) -> Response {
    let address = address_of(path);
    let viewer = caller.and_then(|Extension(caller)| caller.actor());
    let at = match query.at() {
        Ok(at) => at,
        Err(message) => return message_response(StatusCode::BAD_REQUEST, message),
    };
    if at != At::Head {
        return history_api::past_files(&state, &address, viewer.as_ref(), &at).await;
    }
    let wanted = match wanted_paths(only) {
        Ok(wanted) => wanted,
        Err(message) => return message_response(StatusCode::BAD_REQUEST, message),
    };
    match state.store.read_project(&address, viewer.as_ref()).await {
        Ok(mut snapshot) => {
            let Some(mut wanted) = wanted else {
                let mut body = snapshot_json(&snapshot);
                if let Some(mark) = state.saves.creation(&address, &snapshot.version) {
                    body.insert("creation".to_owned(), json!(mark));
                }
                return Json(body).into_response();
            };
            snapshot.files.retain(|file| wanted.remove(&file.path));
            let mut body = snapshot_json(&snapshot);
            body.insert("missing".to_owned(), json!(wanted));
            Json(body).into_response()
        }
        Err(err) => unreadable_response(&state, &address, viewer.as_ref(), "/files", &err).await,
    }
}

/// A project's tree as `GET …/files` answers it: `project`, `version` (the
/// head's) and `files`, each with its `path` and, for files, `content` and
/// `updatedAt`.
pub(crate) fn snapshot_json(snapshot: &ProjectSnapshot) -> Map<String, Value> {
    let mut body = Map::new();
    body.insert(
        "project".to_owned(),
        Value::Object(project_json(&snapshot.summary)),
    );
    body.insert("version".to_owned(), json!(snapshot.version));
    body.insert("files".to_owned(), files_json(&snapshot.files));
    body
}

/// A tree's entries as reads answer them: each with its `path` and, for
/// files, `content` and `updatedAt`.
pub(crate) fn files_json(files: &[storage::ProjectFile]) -> Value {
    files
        .iter()
        .map(|file| {
            let mut entry = Map::new();
            entry.insert("path".to_owned(), json!(file.path));
            if let Some(content) = &file.content {
                entry.insert("content".to_owned(), json!(content));
            }
            if let Some(updated_at) = &file.updated_at {
                entry.insert("updatedAt".to_owned(), json!(updated_at));
            }
            Value::Object(entry)
        })
        .collect()
}

/// The JSON body of a request, or why it is refused: 415 when the request
/// does not say `Content-Type: application/json`, 400 when the body is not
/// the JSON the route expects.
pub(crate) fn json_body<T>(
    payload: Result<Json<T>, JsonRejection>,
) -> Result<T, (StatusCode, &'static str)> {
    match payload {
        Ok(Json(body)) => Ok(body),
        Err(JsonRejection::MissingJsonContentType(_)) => Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "expected Content-Type: application/json",
        )),
        Err(err) => {
            tracing::debug!(?err, "rejected JSON payload");
            Err((StatusCode::BAD_REQUEST, "invalid JSON"))
        }
    }
}

/// A request's JSON body, refused as [`json_body`] says before the handler
/// runs.
pub(crate) struct ApiJson<T>(pub T);

impl<S: Send + Sync, T: serde::de::DeserializeOwned> FromRequest<S> for ApiJson<T> {
    type Rejection = Response;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        json_body(Json::<T>::from_request(request, state).await)
            .map(Self)
            .map_err(|(status, message)| error_response(status, message))
    }
}

/// Body of `PUT /api/projects/{namespace}/{slug}/files`: the whole tree of
/// one project. `content` set means a file, absent means a directory; paths
/// are project-relative.
#[derive(Debug, serde::Deserialize)]
struct WriteFilesRequest {
    /// The version the writer based its edit on (in database mode, the
    /// number of the revision it started from), from `GET .../files`, the
    /// previous save or a lock response. `None` skips the check (lock-only).
    base_revision: Option<String>,
    /// Whether an earlier save of the same tab may still be under way (the
    /// page is closing): `base_revision` then also stands for the versions
    /// that tab's own saves made out of it.
    #[serde(default)]
    in_flight: bool,
    /// Every file and directory the project should hold; entries absent
    /// from the payload are deleted.
    files: Vec<storage::ProjectFileJson>,
    /// What the writer calls this save, when it creates the project:
    /// `GET .../files` answers it back.
    #[serde(default)]
    creation: Option<String>,
    /// Who may see the project when this save creates it: `private`,
    /// `internal` or `public`, the default (database mode).
    #[serde(default)]
    visibility: Option<String>,
    /// What the save did, for the audit trail: the undo label, the logged
    /// model actions, the rename effects and the view files moved.
    #[serde(default)]
    hints: Option<Value>,
}

/// Handles `PUT /api/projects/{namespace}/{slug}/files`: replaces one
/// project's tree with the payload, creating the project when it does not
/// exist yet. The lock is taken first (free projects are auto-acquired;
/// held-by-other is 409 naming the holder), then an optional base-version
/// check, then the write — only this project's directory is ever touched.
/// A base version of a project that is gone is stale (409): a page that still shows
/// a project deleted or moved elsewhere cannot bring it back.
/// Saving needs the Editor role (403 otherwise), creating a project an
/// address in the caller's namespace or a group they own.
async fn write_project_files(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<WriteFilesRequest>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let visibility = match request.visibility.as_deref().map(Visibility::parse) {
        Some(None) => return unknown_visibility_response(),
        Some(visibility) => visibility,
        None => None,
    };
    let holder = caller.holder();
    let mut turn = state.saves.turn(&address).await;
    let base = request
        .base_revision
        .map(|base| saved_base(&turn, &holder, base, request.in_flight));
    let written = state
        .store
        .save_project(
            &address,
            &holder,
            base.clone(),
            request.files,
            events::save_hints(request.hints),
            visibility,
        )
        .await;
    if let (Some(previous), Ok(version)) = (base, &written) {
        turn.note(&holder.id, &previous, version);
        turn.note_creation(request.creation, &previous, version);
    }
    drop(turn);
    saved_response(&state, &address, &caller, written)
}

/// The version a save has to replace: `base`, or what the tab's own saves
/// made out of it when one may be in flight (see [`SaveChains`]).
fn saved_base(turn: &SaveTurn<'_>, holder: &Holder, base: String, in_flight: bool) -> String {
    if in_flight {
        turn.follow(&holder.id, base)
    } else {
        base
    }
}

/// Body of `PATCH /api/projects/{namespace}/{slug}/files`: only the files
/// that changed.
#[derive(Debug, serde::Deserialize)]
struct PatchFilesRequest {
    /// As in [`WriteFilesRequest`]; `None` checks against the version the
    /// server reads before applying the changes.
    base_revision: Option<String>,
    /// As in [`WriteFilesRequest`].
    #[serde(default)]
    in_flight: bool,
    /// Each changed file's new content, or `null` to delete it.
    changes: std::collections::BTreeMap<String, Option<String>>,
    /// As in [`WriteFilesRequest`].
    #[serde(default)]
    hints: Option<Value>,
}

/// Handles `PATCH /api/projects/{namespace}/{slug}/files`: writes only the
/// files named, as a whole save of the tree with those applied (the lock,
/// the version check, the revision and the answer are those of `PUT`). The
/// project must exist; `PUT` creates one.
async fn patch_project_files(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<PatchFilesRequest>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let holder = caller.holder();
    let mut turn = state.saves.turn(&address).await;
    let base = request
        .base_revision
        .map(|base| saved_base(&turn, &holder, base, request.in_flight));
    let written = state
        .store
        .patch_project(
            &address,
            &holder,
            base,
            request.changes.into_iter().collect(),
            events::save_hints(request.hints),
        )
        .await
        .map(|patched| {
            turn.note(&holder.id, &patched.previous, &patched.version);
            patched.version
        });
    drop(turn);
    saved_response(&state, &address, &caller, written)
}

/// The answer to a save: the lock and the new version, or why it was
/// refused.
fn saved_response(
    state: &AppState,
    address: &ProjectAddress,
    caller: &Caller,
    written: Result<String, storage::WriteProjectError>,
) -> Response {
    match written {
        Ok(version) => {
            let mut body = lock_fields(state.store.lock_info(address).as_ref(), Some(caller));
            body.insert("version".to_owned(), json!(version));
            (StatusCode::OK, Json(Value::Object(body))).into_response()
        }
        Err(storage::WriteProjectError::Unknown(_)) => {
            error_response(StatusCode::NOT_FOUND, "unknown project")
        }
        Err(storage::WriteProjectError::Locked { holder, .. }) => {
            locked_response(address, &holder)
        }
        Err(storage::WriteProjectError::StaleVersion { current }) => (
            StatusCode::CONFLICT,
            Json(json!({
                "version": current,
                "message": format!("project `{address}` changed since it was read; re-read and retry"),
            })),
        )
            .into_response(),
        Err(storage::WriteProjectError::Trashed(_)) => trashed_response(&address.to_string()),
        Err(storage::WriteProjectError::Forbidden(message)) => {
            message_response(StatusCode::FORBIDDEN, message)
        }
        Err(storage::WriteProjectError::Malformed(message)) => {
            (StatusCode::BAD_REQUEST, message).into_response()
        }
        Err(storage::WriteProjectError::Io(err)) => {
            tracing::error!(?err, "failed to write project");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "failed to write project")
        }
    }
}

/// The answer to a visibility that does not exist.
fn unknown_visibility_response() -> Response {
    message_response(
        StatusCode::BAD_REQUEST,
        "visibility must be `private`, `internal` or `public`",
    )
}

/// Body of `PATCH /api/projects/{namespace}/{slug}`: what changes, each
/// part optional, applied in this order.
#[derive(Debug, serde::Deserialize)]
struct UpdateProjectRequest {
    /// Who may see the project besides its members: `private`, `internal`
    /// or `public` (database mode).
    visibility: Option<String>,
    /// The namespace to move the project to: the caller's own or a group
    /// they own (database mode).
    namespace: Option<String>,
    /// The project's new display name; its address follows from it.
    name: Option<String>,
}

/// Handles `PATCH /api/projects/{namespace}/{slug}`: changes the project's
/// visibility, moves it to another namespace, and renames it, in that
/// order, answering with the project as it is after. Only its owners can.
/// A rename moves the project to the address derived from the new name;
/// unlike a delete plus a create, everything the server keeps for the
/// project moves along (in folder mode: the whole directory, hidden files
/// included). Its old address redirects to the new one (database mode).
/// The parts are applied one by one, so a refused rename leaves an earlier
/// visibility change or move in place.
async fn update_project(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<UpdateProjectRequest>, JsonRejection>,
) -> Response {
    let mut address = address_of(path);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    if request.visibility.is_none() && request.namespace.is_none() && request.name.is_none() {
        return message_response(
            StatusCode::BAD_REQUEST,
            "nothing to change: send `name`, `visibility` or `namespace`",
        );
    }
    let holder = caller.holder();
    let mut updated = None;
    if let Some(visibility) = request.visibility {
        let Some(visibility) = Visibility::parse(&visibility) else {
            return unknown_visibility_response();
        };
        match state
            .store
            .set_visibility(&address, &holder, visibility)
            .await
        {
            Ok(summary) => updated = Some(summary),
            Err(err) => return manage_error_response(err),
        }
    }
    if let Some(namespace) = request.namespace {
        match state
            .store
            .transfer_project(&address, &holder, &namespace)
            .await
        {
            Ok(summary) => {
                address = summary.address.clone();
                updated = Some(summary);
            }
            Err(err) => return manage_error_response(err),
        }
    }
    if let Some(name) = request.name {
        match state.store.rename_project(&address, &holder, &name).await {
            Ok(summary) => {
                if summary.address != address {
                    state.saves.left(&address);
                }
                updated = Some(summary);
            }
            Err(err) => return rename_error_response(&address, err),
        }
    }
    updated.map_or_else(
        || message_response(StatusCode::BAD_REQUEST, "nothing to change"),
        |summary| Json(Value::Object(project_json(&summary))).into_response(),
    )
}

/// The answer for a refused rename of `address`.
fn rename_error_response(address: &ProjectAddress, err: storage::RenameProjectError) -> Response {
    match err {
        storage::RenameProjectError::Unknown(_) => {
            error_response(StatusCode::NOT_FOUND, "unknown project")
        }
        err @ storage::RenameProjectError::InvalidName(_) => {
            (StatusCode::BAD_REQUEST, err.to_string()).into_response()
        }
        storage::RenameProjectError::Exists(slug) => (
            StatusCode::CONFLICT,
            Json(json!({
                "exists": format!("{}/{slug}", address.namespace),
                "message": format!("a project already uses the address `{}/{slug}`", address.namespace),
            })),
        )
            .into_response(),
        storage::RenameProjectError::Trashed(slug) => {
            trashed_response(&format!("{}/{slug}", address.namespace))
        }
        storage::RenameProjectError::Locked { holder } => locked_response(address, &holder),
        storage::RenameProjectError::Forbidden(message) => {
            message_response(StatusCode::FORBIDDEN, message)
        }
        storage::RenameProjectError::Io(err) => {
            tracing::error!(?err, "failed to rename project");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "failed to rename project")
        }
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}`: removes the project
/// (to the trash in database mode). Only its owners can. The lock is taken
/// first (free projects are auto-acquired; held-by-other is 409 naming the
/// holder), and freed after, so the address is immediately reusable.
async fn delete_project(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = address_of(path);
    match state.store.delete_project(&address, &caller.holder()).await {
        Ok(()) => {
            state.saves.left(&address);
            StatusCode::NO_CONTENT.into_response()
        }
        Err(storage::DeleteProjectError::Unknown(_)) => {
            error_response(StatusCode::NOT_FOUND, "unknown project")
        }
        Err(storage::DeleteProjectError::Locked { holder }) => locked_response(&address, &holder),
        Err(storage::DeleteProjectError::Forbidden(message)) => {
            message_response(StatusCode::FORBIDDEN, message)
        }
        Err(storage::DeleteProjectError::Io(err)) => {
            tracing::error!(?err, "failed to delete project");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to delete project",
            )
        }
    }
}

/// A person or group a project grants a role to, as the API shows them.
fn member_json(member: &ProjectMember) -> Value {
    json!({
        "kind": member.kind.as_str(),
        "handle": member.handle,
        "displayName": member.display_name,
        "role": member.role.as_str(),
        "deactivated": member.deactivated,
    })
}

/// The members of `address` as `viewer` sees them: `{ members }`.
async fn members_response(
    state: &AppState,
    address: &ProjectAddress,
    viewer: Option<&Actor>,
) -> Response {
    match state.store.members(address, viewer).await {
        Ok(members) => {
            let members: Vec<Value> = members.iter().map(member_json).collect();
            Json(json!({ "members": members })).into_response()
        }
        Err(err) => manage_error_response(err),
    }
}

/// Handles `GET /api/projects/{namespace}/{slug}/members`: the people and
/// groups the project grants roles to, owners first. Only its owners see
/// them (database mode).
async fn list_members(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let viewer = caller.and_then(|Extension(caller)| caller.actor());
    members_response(&state, &address, viewer.as_ref()).await
}

/// Body of `PUT /api/projects/{namespace}/{slug}/members`.
#[derive(Debug, serde::Deserialize)]
struct MemberRequest {
    /// The user or group to grant the role to.
    handle: String,
    /// `viewer`, `editor` or `owner`.
    role: String,
}

/// Handles `PUT /api/projects/{namespace}/{slug}/members`: grants a user or
/// group a role on the project, or changes theirs, and answers with the
/// members. Only the project's owners can.
async fn set_member(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<MemberRequest>, JsonRejection>,
) -> Response {
    let address = address_of(path);
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let Some(role) = Role::parse(&request.role) else {
        return message_response(
            StatusCode::BAD_REQUEST,
            "role must be `viewer`, `editor` or `owner`",
        );
    };
    let holder = caller.holder();
    match state
        .store
        .set_member(&address, &holder, &request.handle, role)
        .await
    {
        Ok(()) => members_response(&state, &address, holder.actor.as_ref()).await,
        Err(err) => manage_error_response(err),
    }
}

/// Handles `DELETE /api/projects/{namespace}/{slug}/members/{handle}`: takes
/// back what the project grants the user or group. Only the project's
/// owners can. 404 when it granted them nothing.
async fn remove_member(
    State(state): State<AppState>,
    Path((namespace, slug, handle)): Path<(String, String, String)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = ProjectAddress::new(namespace, slug);
    match state
        .store
        .remove_member(&address, &caller.holder(), &handle)
        .await
    {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => message_response(
            StatusCode::NOT_FOUND,
            format!("`{address}` grants `{handle}` no role"),
        ),
        Err(err) => manage_error_response(err),
    }
}

/// Handles `GET /api/trash`: the caller's projects in the trash (those they
/// own), most recently deleted first, each with its `deletedAt`. Only
/// database mode has a trash; folder mode deletes for good, so its list is
/// always empty.
async fn list_trash(State(state): State<AppState>, caller: Option<Extension<Caller>>) -> Response {
    let viewer = caller.and_then(|Extension(caller)| caller.actor());
    match state.store.trashed_projects(viewer.as_ref()).await {
        Ok(trashed) => {
            let projects: Vec<Value> = trashed
                .iter()
                .map(|project| {
                    let mut entry = project_json(&project.summary);
                    entry.insert("deletedAt".to_owned(), json!(project.deleted_at));
                    Value::Object(entry)
                })
                .collect();
            Json(json!({ "projects": projects })).into_response()
        }
        Err(err) => {
            tracing::error!(?err, "failed to list the trash");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to list the trash",
            )
        }
    }
}

/// Handles `POST /api/trash/{namespace}/{slug}/restore`: takes the project
/// out of the trash, as it was when it was deleted, and answers with it. 404
/// when no project in the caller's trash has this address.
async fn restore_project(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let viewer = caller.and_then(|Extension(caller)| caller.actor());
    match state.store.restore_project(&address, viewer.as_ref()).await {
        Ok(summary) => Json(Value::Object(project_json(&summary))).into_response(),
        Err(err) => project_error_response(&err),
    }
}

/// Handles `DELETE /api/trash/{namespace}/{slug}`: deletes the project in
/// the trash for good, with its history, which frees its address. 404 when
/// no project in the caller's trash has this address.
async fn purge_project(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    let viewer = caller.and_then(|Extension(caller)| caller.actor());
    match state.store.purge_project(&address, viewer.as_ref()).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(err) => project_error_response(&err),
    }
}

/// Formats a lock expiry for API responses.
fn lock_expiry_response(expires_at: std::time::SystemTime) -> Value {
    Value::String(storage::format_rfc3339_millis(storage::millis_since_epoch(
        expires_at,
    )))
}

/// Why a project's state could not be read.
#[derive(Debug)]
pub(crate) enum StateError {
    /// The project is unknown, or the caller may not see it.
    Unreadable(storage::ProjectError),
    /// Its threads and activity cursors could not be read.
    Manage(ManageError),
}

/// What a watcher needs to follow a project: its address (`id`), the
/// caller's `role` on it and its short `version`, who holds its lock, if
/// anyone, and whether that is the calling tab, plus the newest thread and
/// activity events (`threads`, `activity`) where the store keeps them: the
/// live socket's `state` message.
pub(crate) async fn project_state_fields(
    store: &dyn Store,
    address: &ProjectAddress,
    caller: Option<&Caller>,
) -> Result<Map<String, Value>, StateError> {
    let viewer = viewer_of(caller);
    let summary = store
        .project(address, viewer.as_ref())
        .await
        .map_err(StateError::Unreadable)?;
    let version = store
        .project_version(address, viewer.as_ref())
        .await
        .map_err(StateError::Unreadable)?;
    let mut body = Map::new();
    body.insert("id".to_owned(), json!(address.to_string()));
    body.insert("role".to_owned(), json!(summary.role.as_str()));
    body.insert("version".to_owned(), Value::String(version));
    body.extend(lock_fields(store.lock_info(address).as_ref(), caller));
    if let Some(cursors) = store
        .cursors(address, viewer.as_ref())
        .await
        .map_err(StateError::Manage)?
    {
        body.insert("threads".to_owned(), json!(cursors.threads));
        body.insert("activity".to_owned(), json!(cursors.activity));
    }
    Ok(body)
}

/// The answer to a lock request: the lock and the version when
/// the caller holds the project, 409 naming the holder otherwise, 403 when
/// the caller may view the project but not edit it.
fn lock_outcome_response(
    address: &ProjectAddress,
    caller: Option<&Caller>,
    outcome: LockOutcome,
) -> Response {
    match outcome {
        LockOutcome::Held { lock, version } => {
            let mut body = lock_fields(Some(&lock), caller);
            body.insert("version".to_owned(), json!(version));
            (StatusCode::OK, Json(Value::Object(body))).into_response()
        }
        LockOutcome::Refused {
            holder: Some(holder),
        } => locked_response(address, &holder.name),
        LockOutcome::Refused { holder: None } => (
            StatusCode::CONFLICT,
            Json(json!({
                "lockedBy": null,
                "lockedByYou": false,
                "message": format!("project `{address}` is not held by you; take the lock again"),
            })),
        )
            .into_response(),
        LockOutcome::Forbidden(message) => message_response(StatusCode::FORBIDDEN, message),
    }
}

/// Handles `POST /api/projects/{namespace}/{slug}/lock`: takes (or renews)
/// the project's lock for the calling tab. Held by someone else, the edit is
/// refused with 409 naming the holder; only Editors may take it (403).
/// Successes also carry the project's current version, so the new holder
/// can chain its first write without another round trip (0004.2).
async fn acquire_lock(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let address = address_of(path);
    match state.store.acquire_lock(&address, &caller.holder()).await {
        Ok(outcome) => lock_outcome_response(&address, Some(&caller), outcome),
        Err(err) => project_error_response(&err),
    }
}

/// Handles `POST /api/projects/{namespace}/{slug}/release`: frees the
/// project when the calling tab holds it — a closing tab's goodbye, so the
/// address is immediately reusable instead of waiting out the lease. Anyone
/// else's live lock is left alone (409 naming the holder): there is no
/// force-unlock. Releasing a free project is a no-op.
async fn release_lock(
    State(state): State<AppState>,
    Path(path): Path<(String, String)>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let address = address_of(path);
    // Without a session nothing is held, so nothing is let go.
    let holder = caller.map_or_else(|| Holder::new("", ""), |Extension(caller)| caller.holder());
    match state.store.release_lock(&address, &holder).await {
        Ok(ReleaseOutcome::Released) => StatusCode::NO_CONTENT.into_response(),
        Ok(ReleaseOutcome::HeldByOther { holder }) => locked_response(&address, &holder.name),
        Err(err) => project_error_response(&err),
    }
}

/// Serves the embedded frontend: real files as-is, everything else gets
/// the SPA shell (`404.html`) so client-side routes work at any path.
/// `/api/*` paths are never the shell — they 404 until a handler exists.
async fn spa_fallback(uri: Uri, headers: HeaderMap) -> Response {
    let path = uri.path();
    if path.starts_with("/api/") {
        return error_response(StatusCode::NOT_FOUND, "not found");
    }
    serve_path(path, &headers)
}

/// Serves `path` from the embedded assets. Any path that isn't a real
/// embedded file gets the SPA shell — the client router decides whether a
/// route is valid and renders its own 404. We deliberately don't try to
/// guess which paths are "real" routes: client-side routes can contain
/// dots in path segments (e.g. `/diagrams/embed/main.hcl`), so a
/// "contains a dot ⇒ 404" heuristic would break them.
fn serve_path(path: &str, headers: &HeaderMap) -> Response {
    let relative = path.trim_start_matches('/');
    if relative.is_empty() {
        return spa_shell(headers);
    }
    if let Some(file) = StaticAssets::get(relative) {
        return asset_response(file, relative, headers);
    }
    spa_shell(headers)
}

/// The SPA shell page — the app entry the frontend build emits as
/// `404.html` (there is no `index.html` in a pure-SPA build).
fn spa_shell(headers: &HeaderMap) -> Response {
    StaticAssets::get("404.html").map_or_else(
        || error_response(StatusCode::NOT_FOUND, "frontend not embedded"),
        |file| asset_response(file, "404.html", headers),
    )
}

/// Builds a response for one embedded file with its guessed mime type.
/// Hashed `_app` assets are immutable; the shell is revalidated. Sends the
/// compressed copy the frontend build made of the file (`precompress` in
/// `web/sveltekit.config.ts`), if there is one the browser accepts.
///
/// HTML documents additionally carry `Document-Policy: js-profiling`: the
/// browser JS self-profiler (see `web/src/hooks.client.ts`) only starts when
/// the document response includes it. Dev documents go through `SvelteKit`'s
/// `hooks.server.ts`, which sets the same header there.
fn asset_response(file: EmbeddedFile, path: &str, headers: &HeaderMap) -> Response {
    let cache_control = if path.starts_with("_app/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let content_type = mime_guess::from_path(path).first_or_octet_stream();
    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, content_type.as_ref())
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::VARY, "accept-encoding");
    let compressed = [("br", "br"), ("gzip", "gz")]
        .into_iter()
        .filter(|(encoding, _)| accepts_encoding(headers, encoding))
        .find_map(|(encoding, extension)| {
            Some((encoding, StaticAssets::get(&format!("{path}.{extension}"))?))
        });
    let file = if let Some((encoding, compressed)) = compressed {
        builder = builder.header(header::CONTENT_ENCODING, encoding);
        compressed
    } else {
        file
    };
    if content_type == mime_guess::mime::TEXT_HTML {
        builder = builder.header("Document-Policy", "js-profiling");
    }
    match builder.body(Body::from(file.data.into_owned())) {
        Ok(response) => response,
        Err(err) => {
            tracing::error!(?err, "failed to build asset response");
            error_response(StatusCode::INTERNAL_SERVER_ERROR, "internal server error")
        }
    }
}

/// Whether the `Accept-Encoding` header names `encoding`, and not with `q=0`.
fn accepts_encoding(headers: &HeaderMap, encoding: &str) -> bool {
    headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|item| {
            let (name, quality) = item.split_once(';').unwrap_or((item, ""));
            let refused = quality
                .trim()
                .strip_prefix("q=")
                .and_then(|q| q.parse::<f32>().ok())
                .is_some_and(|q| q <= 0.0);
            name.trim().eq_ignore_ascii_case(encoding) && !refused
        })
}

/// Plain-text error response, used for paths outside the served app.
pub(crate) fn error_response(status: StatusCode, body: &'static str) -> Response {
    let builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8");
    match builder.body(Body::from(body)) {
        Ok(response) => response,
        Err(err) => {
            tracing::error!(?err, "failed to build error response");
            Response::new(Body::from(body))
        }
    }
}

/// Logs the one-time link that makes the first admin, while the instance
/// has no admin (proposal 0007). It works until it is used or the server
/// restarts; each start prints a new one.
async fn print_setup_link(accounts: &crate::accounts::Accounts, addr: &str) -> anyhow::Result<()> {
    if let Some(token) = accounts
        .setup_token()
        .await
        .context("failed to check for an admin account")?
    {
        let path = format!("/setup#{token}");
        let local = addr
            .rsplit_once(':')
            .map(|(_, port)| format!("http://localhost:{port}{path}"))
            .unwrap_or_default();
        tracing::warn!(
            %path,
            %local,
            "no admin account yet: open this one-time setup link on this server to create the first admin"
        );
    }
    Ok(())
}

/// Opens `mode`'s store, binds the HTTP listener to `addr` and the internal
/// Prometheus metrics listener to `metrics_addr`, and serves both until a
/// termination signal arrives.
///
/// The metrics endpoint lives on its own listener so a reverse proxy in front
/// of `addr` does not expose it publicly.
///
/// # Errors
///
/// Returns an error if the store cannot be opened, either listener cannot
/// bind to its address, or serving fails after bind.
pub async fn run(
    addr: &str,
    metrics_addr: &str,
    mode: Mode,
    sentry: Option<sentry::Endpoint>,
    public_origin: Option<origin::PublicOrigin>,
) -> anyhow::Result<()> {
    let store = mode.store().await?;
    if let Some(accounts) = store.accounts() {
        print_setup_link(&accounts, addr).await?;
    }
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let metrics_listener = tokio::net::TcpListener::bind(metrics_addr).await?;
    let usage = Usage::default();
    let metrics = crate::metrics::router(Arc::clone(&store), usage.clone());
    match &mode {
        Mode::Folder(folder) => {
            tracing::info!(%addr, folder = %folder.display(), mode = "folder", "rhizome web listening");
        }
        Mode::Database(data_dir) => {
            let database = data_dir.join(DATABASE_FILE);
            tracing::info!(%addr, database = %database.display(), mode = "database", "rhizome web listening");
        }
    }
    let metrics_addr = metrics_listener.local_addr()?;
    tracing::info!(%metrics_addr, "rhizome metrics listening");
    if sentry.is_none() {
        sentry::warn_not_forwarded();
    }

    let metrics_server = tokio::spawn(async move {
        if let Err(err) = axum::serve(metrics_listener, metrics).await {
            tracing::error!(?err, "metrics server failed");
        }
    });

    // Wait for a termination signal (SIGINT / SIGTERM) and then shut the
    // server down gracefully. Running as PID 1 (the container's init), the
    // kernel does NOT apply default dispositions to us, so SIGINT/SIGTERM
    // would otherwise be silently dropped — that's why running the image
    // locally with `docker run` didn't react to Ctrl-C.
    let (app, hub) = live_app(store, sentry, public_origin, usage);
    // A graceful shutdown waits for every open connection, and a live
    // socket stays open for as long as its tab: close them first.
    let shutdown = async move {
        crate::signal::shutdown_signal().await;
        hub.shut_down();
    };
    let result = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown)
        .await;
    metrics_server.abort();
    result?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::Origin;
    use axum::body::Body;
    use axum::http::header;
    use axum::http::{Request, StatusCode};
    use serde_json::json;
    use tower::ServiceExt as _;

    fn app_at(tmp: &tempfile::TempDir) -> Router {
        app(tmp.path().to_path_buf())
    }

    /// App with a Sentry endpoint configured, so envelopes are validated and
    /// forwarded rather than only logged.
    fn sentry_app(tmp: &tempfile::TempDir) -> Router {
        let endpoint =
            sentry::Endpoint::parse("https://o1.ingest.sentry.io/api/42/envelope/").unwrap();
        app_with_sentry(tmp.path().to_path_buf(), Some(endpoint))
    }

    #[tokio::test]
    async fn healthz_returns_200_and_ok() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .uri("/healthz")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(&body[..], b"ok");
    }

    #[tokio::test]
    async fn version_reports_the_build_commit() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .uri("/api/version")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), 1024)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json, version_payload(GIT_SHA, GIT_TAG));
        assert!(!GIT_SHA.is_empty(), "{GIT_SHA:?}");
    }

    #[test]
    fn welcome_banner_ignores_blank_content_and_hashes_exact_markdown() {
        assert_eq!(welcome_banner_payload(""), Value::Null);
        assert_eq!(welcome_banner_payload("  \n"), Value::Null);
        let banner = welcome_banner_payload("**Hello**");
        assert_eq!(banner["markdown"], "**Hello**");
        assert_ne!(
            banner["hash"],
            welcome_banner_payload("**Hello**\n")["hash"]
        );
    }

    #[test]
    fn version_payload_omits_tag_when_untagged() {
        assert_eq!(
            version_payload("05eeb57", ""),
            json!({ "git_sha": "05eeb57" })
        );
    }

    #[test]
    fn version_payload_includes_tag_for_tagged_builds() {
        assert_eq!(
            version_payload("a37bd15", "0.10.0"),
            json!({ "git_sha": "a37bd15", "git_tag": "0.10.0" })
        );
    }

    #[tokio::test]
    async fn client_routes_fall_back_to_spa_shell() {
        // Table-driven consolidation of the former unknown_route,
        // deep_client_route, and dot_in_segment fallback tests: same
        // 200 + text/html assertion, only the URI differs. Mirrors the
        // existing loop in spa_shell_carries_document_policy_for_profiling.
        // The last URI covers a client-side route whose path contains a dot
        // in a segment (here the `main.hcl` file name) — it must still get
        // the SPA shell, not a missing-asset error.
        for uri in [
            "/nope",
            "/projects/staging/diagrams",
            "/projects/04e58d81-8bc3-4cc6-9a04-b9da48b996bb/diagrams/embed/main.hcl",
        ] {
            let tmp = tempfile::tempdir().unwrap();
            let response = app_at(&tmp)
                .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "uri: {uri}");
            assert_content_type(&response, "text/html");
        }
    }

    #[tokio::test]
    async fn llms_txt_is_served_as_plain_text() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(Request::get("/llms.txt").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CONTENT_TYPE],
            "text/plain; charset=utf-8"
        );
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let text = String::from_utf8(body.to_vec()).unwrap();
        assert!(text.starts_with("# Rhizome"));
        assert!(text.contains("`fetch_projects`"));
    }

    #[tokio::test]
    async fn ard_manifest_is_served_as_json() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::get("/.well-known/ard.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let manifest: Value = serde_json::from_slice(&body).unwrap();
        assert!(manifest["entries"].is_array());
    }

    #[tokio::test]
    async fn root_serves_spa_shell() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_content_type(&response, "text/html");
        let body = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        assert!(!body.is_empty());
    }

    #[tokio::test]
    async fn spa_shell_carries_document_policy_for_profiling() {
        // The browser JS self-profiler only starts when the document response
        // carries `Document-Policy: js-profiling` (see
        // `web/src/hooks.client.ts`). Every path that serves the SPA shell is
        // a document, so all of them must carry it.
        let tmp = tempfile::tempdir().unwrap();
        for uri in ["/", "/nope", "/projects/staging/diagrams"] {
            let response = app_at(&tmp)
                .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers().get("Document-Policy").unwrap(),
                "js-profiling",
                "missing Document-Policy header on {uri}",
            );
        }
    }

    #[tokio::test]
    async fn unknown_api_path_returns_404() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .uri("/api/nope")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn sentry_tunnel_rejects_envelope_for_another_project() {
        let tmp = tempfile::tempdir().unwrap();
        let response = sentry_app(&tmp)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/sentry")
                    .header(header::CONTENT_TYPE, "application/x-sentry-envelope")
                    .body(Body::from(
                        "{\"dsn\":\"https://key@o1.ingest.sentry.io/1\"}\n{}",
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn sentry_tunnel_only_accepts_post() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .method("GET")
                    .uri("/api/sentry")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    }

    #[tokio::test]
    async fn sentry_tunnel_accepts_envelope_larger_than_axum_default_limit() {
        let tmp = tempfile::tempdir().unwrap();
        let body = vec![b'x'; 3 * 1024 * 1024];
        let response = sentry_app(&tmp)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/sentry")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        // Past axum's 2 MB default, so the 10 MB route limit must let it through
        // to the handler, which rejects it as an invalid envelope.
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn sentry_tunnel_without_endpoint_logs_and_accepts() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/sentry")
                    .body(Body::from(
                        "{\"dsn\":\"https://key@o1.ingest.sentry.io/1\"}\n{}",
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[cfg(rhizome_has_embedded_assets)]
    #[tokio::test]
    async fn embedded_asset_is_served_with_its_mime_type() {
        let tmp = tempfile::tempdir().unwrap();
        let response = app_at(&tmp)
            .oneshot(
                Request::builder()
                    .uri("/_app/version.json")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_content_type(&response, "application/json");
        // Hashed _app assets are immutable and cacheable long-term.
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            "public, max-age=31536000, immutable"
        );
    }

    #[test]
    fn accept_encoding_names_what_the_browser_takes() {
        for (header, brotli, gzip) in [
            ("gzip, deflate, br, zstd", true, true),
            ("gzip, deflate", false, true),
            ("BR;q=1.0, gzip;q=0", true, false),
            ("identity", false, false),
            ("", false, false),
        ] {
            let headers = HeaderMap::from_iter([(
                header::ACCEPT_ENCODING,
                header::HeaderValue::from_static(header),
            )]);
            assert_eq!(accepts_encoding(&headers, "br"), brotli, "{header:?}");
            assert_eq!(accepts_encoding(&headers, "gzip"), gzip, "{header:?}");
        }
    }

    #[cfg(rhizome_has_embedded_assets)]
    #[tokio::test]
    async fn embedded_asset_is_served_compressed_when_accepted() {
        let tmp = tempfile::tempdir().unwrap();
        for (accept, encoding, file) in [
            ("gzip, br", Some("br"), "404.html.br"),
            ("gzip", Some("gzip"), "404.html.gz"),
            ("identity", None, "404.html"),
        ] {
            let response = app_at(&tmp)
                .oneshot(
                    Request::get("/projects")
                        .header(header::ACCEPT_ENCODING, accept)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_content_type(&response, "text/html");
            assert_eq!(response.headers()[header::VARY], "accept-encoding");
            assert_eq!(
                response
                    .headers()
                    .get(header::CONTENT_ENCODING)
                    .map(|value| value.to_str().unwrap()),
                encoding
            );
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            assert_eq!(body, StaticAssets::get(file).unwrap().data.as_ref());
        }
    }

    // ── Instance, sessions and the project API (proposal 0007) ──────────

    /// A data dir holding one `drone` project with a model source and a view.
    fn data_dir_with_drone() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("drone/views")).unwrap();
        std::fs::write(
            tmp.path().join("drone/main.hcl"),
            "system \"quadcopter\" {}\n",
        )
        .unwrap();
        std::fs::write(
            tmp.path().join("drone/views/main.hcl"),
            "view \"main\" {}\n",
        )
        .unwrap();
        tmp
    }

    /// One browser tab talking to the app: the session cookie (once the
    /// server set one), the tab id and the display name it sends.
    struct Tab {
        /// The app under test; every request goes through a clone of it.
        app: Router,
        /// `rhizome_session=<token>`, once the server set it.
        cookie: Option<String>,
        /// The `x-rhizome-tab` value.
        id: String,
        /// The `x-rhizome-name` value (sent raw: tests use ASCII names).
        name: String,
    }

    impl Tab {
        /// A tab of a new browser, named `name`.
        fn new(app: &Router, name: &str) -> Self {
            Self {
                app: app.clone(),
                cookie: None,
                id: format!("{name}-tab"),
                name: name.to_owned(),
            }
        }

        /// Another tab of the same browser: same session, its own tab id.
        fn sibling(&self, tab: &str) -> Self {
            Self {
                app: self.app.clone(),
                cookie: self.cookie.clone(),
                id: tab.to_owned(),
                name: self.name.clone(),
            }
        }

        /// Sends `method uri` (with a JSON `body`, if any) as this tab and
        /// keeps the session cookie the server sets.
        async fn send(&mut self, method: &str, uri: &str, body: Option<&Value>) -> Response {
            let mut builder = Request::builder()
                .method(method)
                .uri(uri)
                .header(sessions::TAB_HEADER, &self.id)
                .header(sessions::NAME_HEADER, &self.name)
                .header(sessions::CSRF_HEADER, "1");
            if let Some(cookie) = &self.cookie {
                builder = builder.header(header::COOKIE, cookie);
            }
            let request = match body {
                Some(body) => builder
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(body.to_string()))
                    .unwrap(),
                None => builder.body(Body::empty()).unwrap(),
            };
            let response = self.app.clone().oneshot(request).await.unwrap();
            if let Some(set) = response.headers().get(header::SET_COOKIE) {
                let pair = set.to_str().unwrap().split(';').next().unwrap();
                self.cookie = Some(pair.to_owned());
            }
            response
        }
    }

    impl Tab {
        /// The handle of this browser's account (database mode), making a
        /// guest account first when it has none, as the app does before it
        /// creates a project.
        async fn handle(&mut self) -> String {
            let me = self.send("PATCH", "/api/me", Some(&json!({}))).await;
            assert_eq!(me.status(), StatusCode::OK);
            body_json(me).await["user"]["handle"]
                .as_str()
                .unwrap()
                .to_owned()
        }
    }

    /// A plain `GET` without any session.
    async fn anonymous_get(app: &Router, uri: &str) -> Response {
        app.clone()
            .oneshot(Request::builder().uri(uri).body(Body::empty()).unwrap())
            .await
            .unwrap()
    }

    /// Reads a whole response body as JSON.
    async fn body_json(response: Response) -> Value {
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn instance_reports_folder_mode_without_accounts() {
        let tmp = tempfile::tempdir().unwrap();
        let response = anonymous_get(&app_at(&tmp), "/api/instance").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            body_json(response).await,
            json!({ "mode": "folder", "features": [], "loginProviders": [] })
        );
    }

    /// An app in database mode over a fresh data dir in `tmp`, the way
    /// `rhizome web` starts by default.
    async fn database_app(tmp: &tempfile::TempDir) -> Router {
        let store = Mode::Database(tmp.path().join("data"))
            .store()
            .await
            .unwrap();
        app_with_store(store, None)
    }

    #[tokio::test]
    async fn database_mode_creates_its_database_in_the_data_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        assert!(tmp.path().join("data").join(DATABASE_FILE).is_file());
        let response = anonymous_get(&app, "/api/instance").await;
        assert_eq!(body_json(response).await["mode"], json!("database"));
    }

    #[tokio::test]
    async fn database_saves_count_revisions_and_refuse_stale_bases() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let handle = alice.handle().await;
        let project = format!("/api/projects/{handle}/drone");

        let missing = alice.send("GET", &project, None).await;
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
        let files = json!([{ "path": "main.hcl", "content": "system \"q\" {}\n" }]);
        let created = alice
            .send(
                "PUT",
                &format!("{project}/files"),
                Some(&json!({ "files": files })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::OK);
        let created = body_json(created).await;
        assert_eq!(revision_in(&created), "1");

        let saved = alice
            .send(
                "PUT",
                &format!("{project}/files"),
                Some(&json!({
                    "base_revision": created["version"],
                    "files": [{ "path": "main.hcl", "content": "system \"r\" {}\n" }],
                })),
            )
            .await;
        assert_eq!(revision_in(&body_json(saved).await), "2");

        let stale = alice
            .send(
                "PUT",
                &format!("{project}/files"),
                Some(&json!({ "base_revision": created["version"], "files": files })),
            )
            .await;
        assert_eq!(stale.status(), StatusCode::CONFLICT);
        assert_eq!(revision_in(&body_json(stale).await), "2");

        let polled = alice.send("GET", &project, None).await;
        assert_eq!(revision_in(&body_json(polled).await), "2");
    }

    /// The number of the revision that `body`, an answer of a database
    /// server, names as the project's version.
    fn revision_in(body: &Value) -> &str {
        body["version"].as_str().unwrap().split_once('-').unwrap().0
    }

    /// The `PUT …/files` body of a project holding an empty `main.hcl`.
    fn empty_project() -> Value {
        json!({ "files": [{ "path": "main.hcl", "content": "" }] })
    }

    #[tokio::test]
    async fn visibility_decides_who_sees_a_project_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let mut bob = Tab::new(&app, "bob");
        let handle = alice.handle().await;
        bob.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        let files = format!("{project}/files");
        let saved = alice.send("PUT", &files, Some(&empty_project())).await;
        assert_eq!(saved.status(), StatusCode::OK);
        alice
            .send("POST", &format!("{project}/release"), None)
            .await;

        // New projects are public: anyone reads them, only owners edit.
        let read = body_json(anonymous_get(&app, &project).await).await;
        assert_eq!(read["visibility"], json!("public"));
        assert_eq!(read["role"], json!("viewer"));
        let mine = body_json(alice.send("GET", &project, None).await).await;
        assert_eq!(mine["role"], json!("owner"));
        let lock = bob.send("POST", &format!("{project}/lock"), None).await;
        assert_eq!(lock.status(), StatusCode::FORBIDDEN);
        assert!(
            body_json(lock).await["message"]
                .as_str()
                .unwrap()
                .contains("Editor role")
        );
        let save = bob.send("PUT", &files, Some(&empty_project())).await;
        assert_eq!(save.status(), StatusCode::FORBIDDEN);

        // Internal: every signed-in account, guests included.
        let changed = alice
            .send(
                "PATCH",
                &project,
                Some(&json!({ "visibility": "internal" })),
            )
            .await;
        assert_eq!(body_json(changed).await["visibility"], json!("internal"));
        assert_eq!(
            anonymous_get(&app, &project).await.status(),
            StatusCode::NOT_FOUND
        );
        let listed = body_json(anonymous_get(&app, "/api/projects").await).await;
        assert_eq!(listed["projects"], json!([]));
        assert_eq!(
            bob.send("GET", &project, None).await.status(),
            StatusCode::OK
        );

        // Private: only the people and groups it grants a role.
        alice
            .send("PATCH", &project, Some(&json!({ "visibility": "private" })))
            .await;
        for uri in [project.clone(), files.clone()] {
            let hidden = bob.send("GET", &uri, None).await;
            assert_eq!(hidden.status(), StatusCode::NOT_FOUND, "{uri}");
        }
        let listed = body_json(bob.send("GET", "/api/projects", None).await).await;
        assert_eq!(listed["projects"], json!([]));
        let invalid = alice
            .send("PATCH", &project, Some(&json!({ "visibility": "secret" })))
            .await;
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn the_save_that_creates_a_project_sets_its_visibility() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let handle = alice.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        let files = format!("{project}/files");
        let save = |visibility: &str, content: &str| {
            json!({
                "files": [{ "path": "main.hcl", "content": content }],
                "visibility": visibility,
            })
        };

        let invalid = alice.send("PUT", &files, Some(&save("secret", ""))).await;
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
        assert_eq!(
            alice.send("GET", &project, None).await.status(),
            StatusCode::NOT_FOUND
        );

        let created = alice.send("PUT", &files, Some(&save("internal", ""))).await;
        assert_eq!(created.status(), StatusCode::OK);
        let read = body_json(alice.send("GET", &project, None).await).await;
        assert_eq!(read["visibility"], json!("internal"));
        assert_eq!(
            anonymous_get(&app, &project).await.status(),
            StatusCode::NOT_FOUND
        );

        // Only `PATCH`, which is for owners, changes it afterwards.
        let saved = alice
            .send("PUT", &files, Some(&save("public", "system \"q\" {}\n")))
            .await;
        assert_eq!(saved.status(), StatusCode::OK);
        let read = body_json(alice.send("GET", &project, None).await).await;
        assert_eq!(read["visibility"], json!("internal"));
    }

    #[tokio::test]
    async fn owners_grant_roles_on_their_projects_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let mut bob = Tab::new(&app, "bob");
        let handle = alice.handle().await;
        let bobs_handle = bob.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        alice
            .send("PUT", &format!("{project}/files"), Some(&empty_project()))
            .await;
        alice
            .send("POST", &format!("{project}/release"), None)
            .await;
        alice
            .send("PATCH", &project, Some(&json!({ "visibility": "private" })))
            .await;

        let members = format!("{project}/members");
        let granted = alice
            .send(
                "PUT",
                &members,
                Some(&json!({ "handle": bobs_handle, "role": "editor" })),
            )
            .await;
        assert_eq!(granted.status(), StatusCode::OK);
        let granted = body_json(granted).await;
        assert_eq!(granted["members"][0]["handle"], json!(bobs_handle));
        assert_eq!(granted["members"][0]["kind"], json!("user"));
        assert_eq!(granted["members"][0]["role"], json!("editor"));
        let seen = body_json(bob.send("GET", &project, None).await).await;
        assert_eq!(seen["role"], json!("editor"));
        let lock = bob.send("POST", &format!("{project}/lock"), None).await;
        assert_eq!(lock.status(), StatusCode::OK);
        bob.send("POST", &format!("{project}/release"), None).await;

        // Editors edit, but managing is for owners.
        let managed = bob
            .send("PATCH", &project, Some(&json!({ "visibility": "public" })))
            .await;
        assert_eq!(managed.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            bob.send("GET", &members, None).await.status(),
            StatusCode::FORBIDDEN
        );
        let unknown = alice
            .send(
                "PUT",
                &members,
                Some(&json!({ "handle": "nobody", "role": "viewer" })),
            )
            .await;
        assert_eq!(unknown.status(), StatusCode::NOT_FOUND);

        let removed = alice
            .send("DELETE", &format!("{members}/{bobs_handle}"), None)
            .await;
        assert_eq!(removed.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            bob.send("GET", &project, None).await.status(),
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn renamed_projects_and_handles_redirect_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let handle = alice.handle().await;
        let drone = format!("/api/projects/{handle}/drone");
        alice
            .send("PUT", &format!("{drone}/files"), Some(&empty_project()))
            .await;
        let renamed = alice
            .send("PATCH", &drone, Some(&json!({ "name": "Quad" })))
            .await;
        assert_eq!(
            body_json(renamed).await["id"],
            json!(format!("{handle}/quad"))
        );

        for suffix in ["", "/files"] {
            let moved = anonymous_get(&app, &format!("{drone}{suffix}")).await;
            assert_eq!(moved.status(), StatusCode::PERMANENT_REDIRECT, "{suffix}");
            assert_eq!(
                moved.headers()[header::LOCATION],
                format!("/api/projects/{handle}/quad{suffix}")
            );
            assert_eq!(
                body_json(moved).await["movedTo"],
                json!(format!("{handle}/quad"))
            );
        }

        // A new handle takes the namespace's projects along.
        let me = alice
            .send("PATCH", "/api/me", Some(&json!({ "handle": "ada" })))
            .await;
        assert_eq!(me.status(), StatusCode::OK);
        assert_eq!(body_json(me).await["user"]["handle"], json!("ada"));
        let moved = anonymous_get(&app, &drone).await;
        assert_eq!(moved.headers()[header::LOCATION], "/api/projects/ada/quad");
        let state = body_json(anonymous_get(&app, "/api/projects/ada/quad").await).await;
        assert_eq!(state["id"], json!("ada/quad"));
        assert_eq!(state["role"], json!("viewer"));

        let mut bob = Tab::new(&app, "bob");
        bob.handle().await;
        let taken = bob
            .send("PATCH", "/api/me", Some(&json!({ "handle": "ada" })))
            .await;
        assert_eq!(taken.status(), StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn only_admins_create_groups_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut bob = Tab::new(&app, "bob");
        bob.handle().await;
        let refused = bob
            .send("POST", "/api/groups", Some(&json!({ "handle": "bobs" })))
            .await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            body_json(refused).await["message"],
            json!("only admins can create groups")
        );
        let mut ada = admin_tab(&store, &app).await;
        let created = ada
            .send("POST", "/api/groups", Some(&json!({ "handle": "bobs" })))
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
    }

    #[tokio::test]
    async fn the_activity_feed_shows_editing_sessions_with_their_labels() {
        let tmp = tempfile::tempdir().unwrap();
        let (_, app) = database_store_and_app(&tmp).await;
        let mut ada = Tab::new(&app, "ada");
        let handle = ada.handle().await;
        let files = format!("/api/projects/{handle}/drone/files");
        for (content, label) in [("a", "Add component"), ("b", "Rename component")] {
            let saved = ada
                .send(
                    "PUT",
                    &files,
                    Some(&json!({
                        "files": [{ "path": "main.hcl", "content": content }],
                        "hints": {
                            "label": label,
                            "actions": [{ "op": "add_system", "label": "q" }],
                            "secret": "dropped",
                        },
                    })),
                )
                .await;
            assert_eq!(saved.status(), StatusCode::OK);
        }
        let feed = ada
            .send(
                "GET",
                &format!("/api/projects/{handle}/drone/activity"),
                None,
            )
            .await;
        assert_eq!(feed.status(), StatusCode::OK);
        let feed = body_json(feed).await;
        assert_eq!(feed["next"], json!(null));
        let entries = feed["entries"].as_array().unwrap();
        assert_eq!(entries.len(), 1, "{feed}");
        assert_eq!(entries[0]["type"], json!("edits"));
        assert_eq!(entries[0]["saves"], json!(2));
        assert_eq!(entries[0]["created"], json!(true));
        assert_eq!(
            entries[0]["labels"],
            json!(["Add component", "Rename component"])
        );
        assert_eq!(entries[0]["actor"]["handle"], json!(handle));

        let patched = ada
            .send(
                "PATCH",
                &format!("/api/projects/{handle}/drone"),
                Some(&json!({ "visibility": "private" })),
            )
            .await;
        assert_eq!(patched.status(), StatusCode::OK);
        let stranger = anonymous_get(&app, &format!("/api/projects/{handle}/drone/activity")).await;
        assert_eq!(stranger.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn revisions_and_the_feed_summarise_model_changes_without_hints() {
        let tmp = tempfile::tempdir().unwrap();
        let (_, app) = database_store_and_app(&tmp).await;
        let mut ada = Tab::new(&app, "ada");
        let handle = ada.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        save_main(&mut ada, &project, "system \"q\" {}\n").await;
        save_main(
            &mut ada,
            &project,
            "system \"q\" {\n  full_name = \"Quad\"\n}\n",
        )
        .await;

        let listed = ada.send("GET", &format!("{project}/revisions"), None).await;
        let listed = body_json(listed).await;
        assert_eq!(
            listed["revisions"][0]["modelDiff"],
            json!({
                "comparable": true,
                "changes": [{
                    "entity": "system",
                    "path": "q",
                    "change": "changed",
                    "fields": ["full_name"]
                }]
            })
        );
        assert_eq!(
            listed["revisions"][1]["modelDiff"]["changes"][0]["change"],
            json!("added")
        );

        let feed = ada.send("GET", &format!("{project}/activity"), None).await;
        let feed = body_json(feed).await;
        let session = &feed["entries"][0];
        assert_eq!(session["labels"], json!([]), "{feed}");
        assert_eq!(
            session["changes"],
            json!({ "added": 1, "removed": 0, "changed": 1, "renamed": 0 })
        );
        assert_eq!(session["highlights"][0]["path"], json!("q"));
    }

    #[tokio::test]
    async fn folder_mode_has_no_activity_feed() {
        let tmp = data_dir_with_drone();
        let response = anonymous_get(&app_at(&tmp), "/api/projects/local/drone/activity").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    /// Saves `main.hcl` with `content` in `project` (created on the
    /// first save) through `tab`.
    async fn save_main(tab: &mut Tab, project: &str, content: &str) {
        let saved = tab
            .send(
                "PUT",
                &format!("{project}/files"),
                Some(&json!({ "files": [{ "path": "main.hcl", "content": content }] })),
            )
            .await;
        assert_eq!(saved.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn history_lists_reads_and_restores_revisions() {
        let tmp = tempfile::tempdir().unwrap();
        let (_, app) = database_store_and_app(&tmp).await;
        let mut ada = Tab::new(&app, "ada");
        let handle = ada.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        save_main(&mut ada, &project, "one").await;
        save_main(&mut ada, &project, "two").await;

        let listed = ada.send("GET", &format!("{project}/revisions"), None).await;
        assert_eq!(listed.status(), StatusCode::OK);
        let listed = body_json(listed).await;
        assert_eq!(listed["revisions"][0]["number"], json!(2));
        assert_eq!(listed["revisions"][0]["author"]["handle"], json!(handle));
        assert_eq!(listed["next"], json!(null));
        let paged = ada
            .send("GET", &format!("{project}/revisions?limit=1"), None)
            .await;
        assert_eq!(body_json(paged).await["next"], json!(2));
        let one = ada
            .send("GET", &format!("{project}/revisions/1"), None)
            .await;
        assert_eq!(body_json(one).await["number"], json!(1));
        let none = ada
            .send("GET", &format!("{project}/revisions/7"), None)
            .await;
        assert_eq!(none.status(), StatusCode::NOT_FOUND);

        let past = ada
            .send("GET", &format!("{project}/files?revision=1"), None)
            .await;
        assert_eq!(past.status(), StatusCode::OK);
        let past = body_json(past).await;
        assert_eq!(past["revision"], json!(1));
        assert_eq!(revision_in(&past), "2");
        assert_eq!(past["files"][0]["content"], json!("one"));
        let both = ada
            .send(
                "GET",
                &format!("{project}/files?revision=1&baseline=x"),
                None,
            )
            .await;
        assert_eq!(both.status(), StatusCode::BAD_REQUEST);

        let restored = ada
            .send("POST", &format!("{project}/revisions/1/restore"), None)
            .await;
        assert_eq!(restored.status(), StatusCode::OK);
        assert_eq!(revision_in(&body_json(restored).await), "3");
        let head = ada.send("GET", &format!("{project}/files"), None).await;
        let head = body_json(head).await;
        assert_eq!(head["files"][0]["content"], json!("one"));
        assert_eq!(head.get("revision"), None);
    }

    #[tokio::test]
    async fn baselines_are_created_read_and_deleted_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let (_, app) = database_store_and_app(&tmp).await;
        let mut ada = Tab::new(&app, "ada");
        let handle = ada.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        save_main(&mut ada, &project, "one").await;
        save_main(&mut ada, &project, "two").await;

        let created = ada
            .send(
                "POST",
                &format!("{project}/baselines"),
                Some(&json!({ "name": "PDR", "description": "Preliminary", "revision": 1 })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        let created = body_json(created).await;
        assert_eq!(created["slug"], json!("pdr"));
        assert_eq!(created["revision"], json!(1));
        let again = ada
            .send(
                "POST",
                &format!("{project}/baselines"),
                Some(&json!({ "name": "pdr" })),
            )
            .await;
        assert_eq!(again.status(), StatusCode::CONFLICT);

        let listed = ada.send("GET", &format!("{project}/baselines"), None).await;
        assert_eq!(body_json(listed).await["baselines"], json!([created]));
        let past = ada
            .send("GET", &format!("{project}/files?baseline=pdr"), None)
            .await;
        let past = body_json(past).await;
        assert_eq!(past["revision"], json!(1));
        assert_eq!(past["baseline"]["name"], json!("PDR"));
        assert_eq!(past["files"][0]["content"], json!("one"));

        let deleted = ada
            .send("DELETE", &format!("{project}/baselines/pdr"), None)
            .await;
        assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
        let gone = ada
            .send("GET", &format!("{project}/files?baseline=pdr"), None)
            .await;
        assert_eq!(gone.status(), StatusCode::NOT_FOUND);
    }

    /// A `GET` that sends `token` as a bearer token, without a session.
    async fn bearer_get(app: &Router, uri: &str, token: &str) -> Response {
        app.clone()
            .oneshot(
                Request::builder()
                    .uri(uri)
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn embed_links_show_one_view_of_a_private_project_until_revoked() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut ada = admin_tab(&store, &app).await;
        let project = "/api/projects/ada/drone";
        let files = json!([
            { "path": "main.hcl", "content": "system \"q\" {}\n" },
            { "path": "views" },
            { "path": "views/drone.hcl", "content": "view \"drone\" {\n  system = \"q\"\n}\n" },
            { "path": "views/secret.hcl", "content": "view \"secret\" {\n  system = \"q\"\n}\n" },
            { "path": "docs" },
            { "path": "docs/q.md", "content": "# Secret\n" },
        ]);
        let saved = ada
            .send(
                "PUT",
                &format!("{project}/files"),
                Some(&json!({ "files": files })),
            )
            .await;
        assert_eq!(saved.status(), StatusCode::OK);
        let private = ada
            .send("PATCH", project, Some(&json!({ "visibility": "private" })))
            .await;
        assert_eq!(private.status(), StatusCode::OK);

        let created = ada
            .send(
                "POST",
                &format!("{project}/embed-links"),
                Some(&json!({ "view": "drone", "expiresInDays": 30 })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        let created = body_json(created).await;
        let token = created["token"].as_str().unwrap().to_owned();
        assert!(token.starts_with("rhz_share_"));
        let id = created["link"]["id"].as_i64().unwrap();
        assert_eq!(created["link"]["view"], json!("drone"));
        assert!(created["link"]["expiresAt"].is_string());
        let listed = ada
            .send("GET", &format!("{project}/embed-links"), None)
            .await;
        assert_eq!(
            body_json(listed).await["links"],
            json!([created["link"].clone()])
        );

        // The link reads main.hcl and its view, and nothing else.
        let shown = bearer_get(&app, "/api/embed", &token).await;
        assert_eq!(shown.status(), StatusCode::OK);
        assert_eq!(shown.headers()[header::CACHE_CONTROL], "no-store");
        let shown = body_json(shown).await;
        assert_eq!(shown["project"]["id"], json!("ada/drone"));
        assert_eq!(shown["path"], json!("views/drone.hcl"));
        let paths: Vec<&str> = shown["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|file| file["path"].as_str().unwrap())
            .collect();
        assert_eq!(paths, ["main.hcl", "views/drone.hcl"]);
        // The token opens nothing else of the project.
        for route in ["/files", "/threads", "/embed-links", ""] {
            let refused = bearer_get(&app, &format!("{project}{route}"), &token).await;
            assert_eq!(refused.status(), StatusCode::NOT_FOUND, "{route}");
        }
        let anonymous = anonymous_get(&app, "/api/embed").await;
        assert_eq!(anonymous.status(), StatusCode::UNAUTHORIZED);

        // Strangers cannot list or revoke the links.
        let mut bob = Tab::new(&app, "bob");
        let _ = bob.handle().await;
        let hidden = bob
            .send("GET", &format!("{project}/embed-links"), None)
            .await;
        assert_eq!(hidden.status(), StatusCode::NOT_FOUND);

        let revoked = ada
            .send("DELETE", &format!("{project}/embed-links/{id}"), None)
            .await;
        assert_eq!(revoked.status(), StatusCode::NO_CONTENT);
        let stopped = bearer_get(&app, "/api/embed", &token).await;
        assert_eq!(stopped.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn admins_turn_embed_links_off_in_the_instance_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut ada = admin_tab(&store, &app).await;
        let read = ada.send("GET", "/api/admin/settings", None).await;
        assert_eq!(
            body_json(read).await,
            json!({ "settings": { "embedLinks": true } })
        );
        let mut bob = Tab::new(&app, "bob");
        let _ = bob.handle().await;
        let refused = bob
            .send(
                "PATCH",
                "/api/admin/settings",
                Some(&json!({ "embedLinks": false })),
            )
            .await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);

        let off = ada
            .send(
                "PATCH",
                "/api/admin/settings",
                Some(&json!({ "embedLinks": false })),
            )
            .await;
        assert_eq!(
            body_json(off).await,
            json!({ "settings": { "embedLinks": false } })
        );
        let instance = body_json(anonymous_get(&app, "/api/instance").await).await;
        assert_eq!(instance["features"], json!(["accounts"]));
        let trail = ada
            .send("GET", "/api/admin/events?kind=settings.", None)
            .await;
        assert_eq!(
            body_json(trail).await["events"][0]["payload"],
            json!({ "embedLinks": false })
        );
    }

    #[tokio::test]
    async fn threads_and_the_inbox_work_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let (_, app) = database_store_and_app(&tmp).await;
        let mut ada = Tab::new(&app, "ada");
        let handle = ada.handle().await;
        let mut bob = Tab::new(&app, "bob");
        let bobs_handle = bob.handle().await;
        let project = format!("/api/projects/{handle}/drone");
        save_main(&mut ada, &project, "one").await;

        let started = ada
            .send(
                "POST",
                &format!("{project}/threads"),
                Some(&json!({
                    "view": "main",
                    "anchor": { "kind": "point", "x": 1.5, "y": -2 },
                    "body": format!("@{bobs_handle} what do you think?"),
                })),
            )
            .await;
        assert_eq!(started.status(), StatusCode::CREATED);
        let started = body_json(started).await;
        let thread = started["id"].as_i64().unwrap();
        assert_eq!(
            started["anchor"],
            json!({ "kind": "point", "x": 1.5, "y": -2.0 })
        );
        assert_eq!(started["comments"][0]["author"]["handle"], json!(handle));

        // bob was mentioned, but a guest needs a role to answer on a public
        // project.
        let inbox = body_json(bob.send("GET", "/api/me/notifications", None).await).await;
        assert_eq!(inbox["unread"], json!(1));
        assert_eq!(inbox["notifications"][0]["reason"], json!("mention"));
        let comments = format!("{project}/threads/{thread}/comments");
        let refused = bob
            .send("POST", &comments, Some(&json!({ "body": "hi" })))
            .await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        ada.send(
            "PUT",
            &format!("{project}/members"),
            Some(&json!({ "handle": bobs_handle, "role": "viewer" })),
        )
        .await;
        let replied = bob
            .send("POST", &comments, Some(&json!({ "body": "Fine" })))
            .await;
        assert_eq!(replied.status(), StatusCode::CREATED);
        let reply = body_json(replied).await["comments"][1]["id"]
            .as_i64()
            .unwrap();

        let resolved = ada
            .send(
                "PATCH",
                &format!("{project}/threads/{thread}"),
                Some(&json!({ "resolved": true })),
            )
            .await;
        assert_eq!(
            body_json(resolved).await["resolvedBy"]["handle"],
            json!(handle)
        );
        let edit = format!("{project}/comments/{reply}");
        let not_yours = ada
            .send("PATCH", &edit, Some(&json!({ "body": "x" })))
            .await;
        assert_eq!(not_yours.status(), StatusCode::FORBIDDEN);
        let deleted = bob.send("DELETE", &edit, None).await;
        assert_eq!(body_json(deleted).await["comments"][1]["body"], json!(null));

        let listed = body_json(ada.send("GET", &format!("{project}/threads"), None).await).await;
        assert_eq!(listed["threads"].as_array().unwrap().len(), 1);
        let inbox = body_json(ada.send("GET", "/api/me/notifications", None).await).await;
        assert_eq!(inbox["notifications"][0]["reason"], json!("reply"));
        let read = ada
            .send("PATCH", "/api/me/notifications", Some(&json!({})))
            .await;
        assert_eq!(body_json(read).await["unread"], json!(0));
    }

    #[tokio::test]
    async fn folder_mode_has_no_threads() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let threads = anonymous_get(&app, "/api/projects/local/drone/threads").await;
        assert_eq!(threads.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn folder_mode_has_no_embed_links() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        for uri in ["/api/projects/local/drone/embed-links", "/api/embed"] {
            let response = anonymous_get(&app, uri).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{uri}");
        }
        let token = bearer_get(&app, "/api/embed", "rhz_share_x").await;
        assert_eq!(token.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn folder_mode_has_no_history() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        for uri in [
            "/api/projects/local/drone/revisions",
            "/api/projects/local/drone/baselines",
            "/api/projects/local/drone/files?revision=1",
        ] {
            let response = anonymous_get(&app, uri).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{uri}");
        }
        let head = anonymous_get(&app, "/api/projects/local/drone/files").await;
        assert_eq!(head.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn only_admins_read_the_audit_trail() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut bob = Tab::new(&app, "bob");
        bob.handle().await;
        let refused = bob.send("GET", "/api/admin/events", None).await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        let mut ada = admin_tab(&store, &app).await;
        let trail = ada.send("GET", "/api/admin/events?kind=auth.", None).await;
        assert_eq!(trail.status(), StatusCode::OK);
        let trail = body_json(trail).await;
        let kinds: Vec<&str> = trail["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        // Newest first: ada's setup sign-in, then bob's guest sign-in.
        assert_eq!(kinds, ["auth.login", "auth.login"]);
        assert_eq!(trail["events"][0]["actor"]["handle"], json!("ada"));
        assert_eq!(trail["events"][0]["payload"]["method"], json!("setup"));
        let paged = ada.send("GET", "/api/admin/events?limit=1", None).await;
        let paged = body_json(paged).await;
        assert_eq!(paged["events"].as_array().unwrap().len(), 1);
        assert!(paged["next"].is_i64());
    }

    #[tokio::test]
    async fn groups_hold_projects_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        // Only admins create groups.
        let mut alice = admin_tab(&store, &app).await;
        let mut bob = Tab::new(&app, "bob");
        let handle = alice.handle().await;
        let bobs_handle = bob.handle().await;

        let created = alice
            .send(
                "POST",
                "/api/groups",
                Some(&json!({ "handle": "crew", "displayName": "The Crew" })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        let created = body_json(created).await;
        assert_eq!(created["yourRole"], json!("owner"));
        assert_eq!(created["defaultRole"], json!("editor"));
        let again = alice
            .send("POST", "/api/groups", Some(&json!({ "handle": "crew" })))
            .await;
        assert_eq!(again.status(), StatusCode::CONFLICT);
        let added = alice
            .send(
                "PUT",
                "/api/groups/crew/members",
                Some(&json!({ "handle": bobs_handle, "role": "member" })),
            )
            .await;
        assert_eq!(added.status(), StatusCode::OK);
        let added = body_json(added).await;
        assert_eq!(added["members"].as_array().unwrap().len(), 2);

        // Group owners create the group's projects; members edit them.
        let rover = "/api/projects/crew/rover";
        let saved = alice
            .send("PUT", &format!("{rover}/files"), Some(&empty_project()))
            .await;
        assert_eq!(saved.status(), StatusCode::OK);
        let listed = body_json(bob.send("GET", "/api/projects?namespace=crew", None).await).await;
        assert_eq!(listed["projects"][0]["namespaceDisplayName"], "The Crew");
        alice.send("POST", &format!("{rover}/release"), None).await;
        let refused = bob
            .send(
                "PUT",
                "/api/projects/crew/other/files",
                Some(&empty_project()),
            )
            .await;
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        alice
            .send("PATCH", rover, Some(&json!({ "visibility": "private" })))
            .await;
        let seen = body_json(bob.send("GET", rover, None).await).await;
        assert_eq!(seen["role"], json!("editor"));
        let listed = body_json(bob.send("GET", "/api/projects?namespace=crew", None).await).await;
        assert_eq!(listed["projects"].as_array().unwrap().len(), 1);

        let groups = body_json(bob.send("GET", "/api/groups", None).await).await;
        assert_eq!(groups["groups"][0]["handle"], json!("crew"));
        assert_eq!(groups["groups"][0]["yourRole"], json!("member"));
        let outside = body_json(anonymous_get(&app, "/api/groups/crew").await).await;
        assert_eq!(outside["displayName"], json!("The Crew"));
        assert!(outside.get("members").is_none());
        let inside = body_json(bob.send("GET", "/api/groups/crew", None).await).await;
        assert_eq!(inside["members"].as_array().unwrap().len(), 2);

        // Only owners change the group; the last owner stays.
        let lowered = bob
            .send(
                "PATCH",
                "/api/groups/crew",
                Some(&json!({ "defaultRole": "viewer" })),
            )
            .await;
        assert_eq!(lowered.status(), StatusCode::FORBIDDEN);
        let lowered = alice
            .send(
                "PATCH",
                "/api/groups/crew",
                Some(&json!({ "defaultRole": "viewer" })),
            )
            .await;
        assert_eq!(body_json(lowered).await["defaultRole"], json!("viewer"));
        let seen = body_json(bob.send("GET", rover, None).await).await;
        assert_eq!(seen["role"], json!("viewer"));
        let last = alice
            .send(
                "DELETE",
                &format!("/api/groups/crew/members/{handle}"),
                None,
            )
            .await;
        assert_eq!(last.status(), StatusCode::CONFLICT);
        let left = bob
            .send(
                "DELETE",
                &format!("/api/groups/crew/members/{bobs_handle}"),
                None,
            )
            .await;
        assert_eq!(left.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            bob.send("GET", rover, None).await.status(),
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn projects_move_between_namespaces_over_http() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut alice = admin_tab(&store, &app).await;
        let handle = alice.handle().await;
        alice
            .send("POST", "/api/groups", Some(&json!({ "handle": "crew" })))
            .await;
        let rover = "/api/projects/crew/rover";
        alice
            .send("PUT", &format!("{rover}/files"), Some(&empty_project()))
            .await;
        alice.send("POST", &format!("{rover}/release"), None).await;
        let found = body_json(anonymous_get(&app, "/api/handles?q=CR").await).await;
        assert_eq!(found["handles"][0]["kind"], json!("group"));
        let named = body_json(anonymous_get(&app, &format!("/api/handles/{handle}")).await).await;
        assert_eq!(named["kind"], json!("user"));

        // Projects move between namespaces, and so do group handles.
        let drone = format!("/api/projects/{handle}/drone");
        alice
            .send("PUT", &format!("{drone}/files"), Some(&empty_project()))
            .await;
        alice.send("POST", &format!("{drone}/release"), None).await;
        let moved = alice
            .send("PATCH", &drone, Some(&json!({ "namespace": "crew" })))
            .await;
        assert_eq!(body_json(moved).await["id"], json!("crew/drone"));
        let renamed = alice
            .send(
                "PATCH",
                "/api/groups/crew",
                Some(&json!({ "handle": "team" })),
            )
            .await;
        assert_eq!(body_json(renamed).await["handle"], json!("team"));
        let old = anonymous_get(&app, &drone).await;
        assert_eq!(old.headers()[header::LOCATION], "/api/projects/team/drone");
        let old = alice.send("GET", rover, None).await;
        assert_eq!(old.headers()[header::LOCATION], "/api/projects/team/rover");
    }

    #[tokio::test]
    async fn deleted_projects_can_be_restored_from_the_trash() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let handle = alice.handle().await;
        let id = format!("{handle}/drone");
        let project = format!("/api/projects/{id}");
        let files = json!({ "files": [{ "path": "main.hcl", "content": "" }] });
        alice
            .send("PUT", &format!("{project}/files"), Some(&files))
            .await;

        let deleted = alice.send("DELETE", &project, None).await;
        assert_eq!(deleted.status(), StatusCode::NO_CONTENT);
        let listed = body_json(anonymous_get(&app, "/api/projects").await).await;
        assert_eq!(listed["projects"], json!([]));
        // Its owners learn it is in the trash; to everyone else it is gone.
        let gone = alice.send("GET", &project, None).await;
        assert_eq!(gone.status(), StatusCode::GONE);
        // A browser must not reuse a 410 after the project is deleted for
        // good, or its address stays blocked.
        assert_eq!(gone.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(body_json(gone).await["inTrash"], json!(true));
        let unknown = anonymous_get(&app, &project).await;
        assert_eq!(unknown.status(), StatusCode::NOT_FOUND);

        // The address stays reserved while the project is in the trash.
        let taken = alice
            .send("PUT", &format!("{project}/files"), Some(&files))
            .await;
        assert_eq!(taken.status(), StatusCode::CONFLICT);
        assert_eq!(
            body_json(taken).await,
            json!({
                "exists": id,
                "inTrash": true,
                "message": format!("project `{id}` is in the trash: restore it or delete it for good first"),
            })
        );

        let trash = body_json(alice.send("GET", "/api/trash", None).await).await;
        assert_eq!(trash["projects"][0]["id"], json!(id));
        let others = body_json(anonymous_get(&app, "/api/trash").await).await;
        assert_eq!(others["projects"], json!([]));
        assert!(trash["projects"][0]["deletedAt"].is_string());

        let restored = alice
            .send("POST", &format!("/api/trash/{id}/restore"), None)
            .await;
        assert_eq!(restored.status(), StatusCode::OK);
        assert_eq!(body_json(restored).await["id"], json!(id));
        let back = anonymous_get(&app, &project).await;
        assert_eq!(back.status(), StatusCode::OK);
        assert_eq!(revision_in(&body_json(back).await), "1");

        alice.send("DELETE", &project, None).await;
        let purged = alice
            .send("DELETE", &format!("/api/trash/{id}"), None)
            .await;
        assert_eq!(purged.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            anonymous_get(&app, &project).await.status(),
            StatusCode::NOT_FOUND
        );
        let again = alice
            .send("DELETE", &format!("/api/trash/{id}"), None)
            .await;
        assert_eq!(again.status(), StatusCode::NOT_FOUND);
    }

    /// A database-mode store over a fresh data dir in `tmp` and the app
    /// over it.
    async fn database_store_and_app(tmp: &tempfile::TempDir) -> (Arc<dyn Store>, Router) {
        let store = Mode::Database(tmp.path().join("data"))
            .store()
            .await
            .unwrap();
        let app = app_with_store(Arc::clone(&store), None);
        (store, app)
    }

    /// Signs `tab` in as the first admin, `ada`, through the setup link.
    async fn admin_tab(store: &Arc<dyn Store>, app: &Router) -> Tab {
        let token = store
            .accounts()
            .unwrap()
            .setup_token()
            .await
            .unwrap()
            .unwrap();
        let mut ada = Tab::new(app, "ada-browser");
        let created = ada
            .send(
                "POST",
                "/api/setup",
                Some(&json!({ "token": token, "handle": "ada", "displayName": "Ada" })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        ada
    }

    #[tokio::test]
    async fn database_mode_reports_accounts_with_guests() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let response = anonymous_get(&app, "/api/instance").await;
        assert_eq!(
            body_json(response).await,
            json!({ "mode": "database", "features": ["accounts", "embedLinks"], "loginProviders": ["guest"] })
        );
    }

    #[tokio::test]
    async fn visitors_get_a_guest_account_with_their_first_change() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut visitor = Tab::new(&app, "Grace");

        // Reading makes no account.
        let me = visitor.send("GET", "/api/me", None).await;
        assert!(me.headers().get(header::SET_COOKIE).is_none());
        assert_eq!(
            body_json(me).await,
            json!({ "user": null, "displayName": null })
        );
        assert_eq!(
            body_json(anonymous_get(&app, "/api/me/tokens").await).await,
            json!({ "tokens": [] })
        );

        // The first change does, named after the browser's display name.
        let handle = visitor.handle().await;
        assert!(handle.starts_with("guest-"), "{handle}");
        let cookie = visitor.cookie.clone().unwrap();
        let me = body_json(visitor.send("GET", "/api/me", None).await).await;
        assert_eq!(me["user"]["handle"], json!(handle));
        assert_eq!(me["user"]["displayName"], json!("Grace"));
        assert_eq!(me["user"]["isGuest"], json!(true));
        assert_eq!(me["user"]["isAdmin"], json!(false));
        assert_eq!(me["user"]["deactivated"], json!(false));
        assert_eq!(me["displayName"], json!("Grace"));

        // The account's name wins over the browser's from then on …
        visitor.name = "Someone Else".to_owned();
        let me = body_json(visitor.send("GET", "/api/me", None).await).await;
        assert_eq!(me["displayName"], json!("Grace"));
        // … and renaming goes through the account.
        let renamed = visitor
            .send(
                "PATCH",
                "/api/me",
                Some(&json!({ "displayName": " Grace H. " })),
            )
            .await;
        assert_eq!(
            body_json(renamed).await["user"]["displayName"],
            json!("Grace H.")
        );
        let blank = visitor
            .send("PATCH", "/api/me", Some(&json!({ "displayName": " " })))
            .await;
        assert_eq!(blank.status(), StatusCode::BAD_REQUEST);
        assert_eq!(visitor.cookie.as_deref(), Some(cookie.as_str()));

        // Letting go of a lock never makes an account.
        let mut stranger = Tab::new(&app, "stranger");
        let released = stranger
            .send(
                "POST",
                &format!("/api/projects/{handle}/drone/release"),
                None,
            )
            .await;
        assert_eq!(released.status(), StatusCode::NOT_FOUND);
        assert!(stranger.cookie.is_none());
    }

    #[tokio::test]
    async fn new_projects_go_in_their_creators_namespace() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let mut bob = Tab::new(&app, "bob");
        let alices = alice.handle().await;
        let _ = bob.handle().await;
        let files = json!({ "files": [{ "path": "main.hcl", "content": "" }] });
        for namespace in ["local", alices.as_str()] {
            let refused = bob
                .send(
                    "PUT",
                    &format!("/api/projects/{namespace}/drone/files"),
                    Some(&files),
                )
                .await;
            assert_eq!(refused.status(), StatusCode::FORBIDDEN, "{namespace}");
            assert!(
                body_json(refused).await["message"]
                    .as_str()
                    .unwrap()
                    .contains("not in your namespace"),
            );
        }
        let created = alice
            .send(
                "PUT",
                &format!("/api/projects/{alices}/drone/files"),
                Some(&files),
            )
            .await;
        assert_eq!(created.status(), StatusCode::OK);
        let listed = body_json(anonymous_get(&app, "/api/projects").await).await;
        assert_eq!(
            listed["projects"][0]["id"],
            json!(format!("{alices}/drone"))
        );
    }

    #[tokio::test]
    async fn mutating_requests_need_the_csrf_header() {
        let tmp = data_dir_with_drone();
        let folder = app_at(&tmp);
        let db_tmp = tempfile::tempdir().unwrap();
        let database = database_app(&db_tmp).await;
        for (app, uri) in [
            (&folder, "/api/projects/local/drone/lock"),
            (&database, "/api/me/tokens"),
        ] {
            let request = Request::builder()
                .method("POST")
                .uri(uri)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "name": "x", "scope": "read" }).to_string(),
                ))
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), StatusCode::FORBIDDEN, "{uri}");
            assert!(response.headers().get(header::SET_COOKIE).is_none());
        }
        let state = anonymous_get(&folder, "/api/projects/local/drone").await;
        assert_eq!(body_json(state).await["lockedBy"], Value::Null);
    }

    #[tokio::test]
    async fn access_tokens_are_created_listed_and_revoked() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut alice = Tab::new(&app, "alice");
        let created = alice
            .send(
                "POST",
                "/api/me/tokens",
                Some(&json!({ "name": "laptop", "scope": "write", "expiresInDays": 30 })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        let created = body_json(created).await;
        let secret = created["token"].as_str().unwrap().to_owned();
        assert!(secret.starts_with("rhz_pat_"));
        let token = &created["accessToken"];
        assert_eq!(token["name"], json!("laptop"));
        assert_eq!(token["scope"], json!("write"));
        assert!(token["expiresAt"].is_string());
        assert_eq!(token["lastUsedAt"], Value::Null);
        let used = store
            .accounts()
            .unwrap()
            .token(&secret)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(used.user.display_name, "alice");

        let listed = body_json(alice.send("GET", "/api/me/tokens", None).await).await;
        assert_eq!(listed["tokens"].as_array().unwrap().len(), 1);
        assert!(
            listed["tokens"][0].get("token").is_none(),
            "never the secret again"
        );
        assert!(listed["tokens"][0]["lastUsedAt"].is_string());

        for bad in [
            json!({ "name": "x", "scope": "admin" }),
            json!({ "name": " ", "scope": "read" }),
            json!({ "name": "x", "scope": "read", "expiresInDays": 0 }),
            json!({ "name": "x", "scope": "read", "expiresInDays": 400 }),
        ] {
            let refused = alice.send("POST", "/api/me/tokens", Some(&bad)).await;
            assert_eq!(refused.status(), StatusCode::BAD_REQUEST, "{bad}");
        }

        // Nobody else can revoke it; its owner can.
        let id = token["id"].as_i64().unwrap();
        let mut bob = Tab::new(&app, "bob");
        let _ = bob.handle().await;
        let uri = format!("/api/me/tokens/{id}");
        assert_eq!(
            bob.send("DELETE", &uri, None).await.status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            alice.send("DELETE", &uri, None).await.status(),
            StatusCode::NO_CONTENT
        );
        assert!(
            store
                .accounts()
                .unwrap()
                .token(&secret)
                .await
                .unwrap()
                .is_none()
        );
        let listed = body_json(alice.send("GET", "/api/me/tokens", None).await).await;
        assert_eq!(listed["tokens"], json!([]));
    }

    #[tokio::test]
    async fn the_setup_link_creates_the_first_admin_once() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut guest = Tab::new(&app, "guest");
        let _ = guest.handle().await;
        let wrong = guest
            .send(
                "POST",
                "/api/setup",
                Some(&json!({ "token": "nope", "handle": "ada", "displayName": "Ada" })),
            )
            .await;
        assert_eq!(wrong.status(), StatusCode::FORBIDDEN);

        let token = store
            .accounts()
            .unwrap()
            .setup_token()
            .await
            .unwrap()
            .unwrap();
        let reserved = guest
            .send(
                "POST",
                "/api/setup",
                Some(&json!({ "token": token, "handle": "admin", "displayName": "Ada" })),
            )
            .await;
        assert_eq!(reserved.status(), StatusCode::BAD_REQUEST);

        let old_cookie = guest.cookie.clone();
        let created = guest
            .send(
                "POST",
                "/api/setup",
                Some(&json!({ "token": token, "handle": "ada", "displayName": "Ada" })),
            )
            .await;
        assert_eq!(created.status(), StatusCode::CREATED);
        assert_ne!(guest.cookie, old_cookie, "signed in as the admin");
        let me = body_json(guest.send("GET", "/api/me", None).await).await;
        assert_eq!(me["user"]["handle"], json!("ada"));
        assert_eq!(me["user"]["isAdmin"], json!(true));
        assert_eq!(me["user"]["isGuest"], json!(false));

        let mut other = Tab::new(&app, "other");
        let again = other
            .send(
                "POST",
                "/api/setup",
                Some(&json!({ "token": token, "handle": "eve", "displayName": "Eve" })),
            )
            .await;
        assert_eq!(again.status(), StatusCode::FORBIDDEN);
        assert!(other.cookie.is_none());
    }

    #[tokio::test]
    async fn sign_in_links_and_logout() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let accounts = store.accounts().unwrap();
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let link = accounts
            .create_sign_in_link(&ada, &Origin::system())
            .await
            .unwrap();

        let mut browser = Tab::new(&app, "browser");
        let peeked = browser
            .send(
                "POST",
                "/api/auth/link/peek",
                Some(&json!({ "token": link })),
            )
            .await;
        assert_eq!(peeked.status(), StatusCode::OK);
        assert_eq!(body_json(peeked).await["user"]["handle"], json!("ada"));
        let invalid_peek = browser
            .send(
                "POST",
                "/api/auth/link/peek",
                Some(&json!({ "token": "wrong" })),
            )
            .await;
        assert_eq!(invalid_peek.status(), StatusCode::BAD_REQUEST);
        let signed_in = browser
            .send("POST", "/api/auth/link", Some(&json!({ "token": link })))
            .await;
        assert_eq!(signed_in.status(), StatusCode::OK);
        assert_eq!(body_json(signed_in).await["user"]["handle"], json!("ada"));
        let used = Tab::new(&app, "elsewhere")
            .send("POST", "/api/auth/link", Some(&json!({ "token": link })))
            .await;
        assert_eq!(used.status(), StatusCode::BAD_REQUEST);

        let out = browser.send("POST", "/api/auth/logout", None).await;
        assert_eq!(out.status(), StatusCode::NO_CONTENT);
        let cleared = out.headers().get(header::SET_COOKIE).unwrap();
        assert!(cleared.to_str().unwrap().contains("Max-Age=0"));
        let me = body_json(browser.send("GET", "/api/me", None).await).await;
        assert_eq!(me["user"], Value::Null);
    }

    #[tokio::test]
    async fn admins_deactivate_and_reactivate_accounts() {
        let tmp = tempfile::tempdir().unwrap();
        let (store, app) = database_store_and_app(&tmp).await;
        let mut ada = admin_tab(&store, &app).await;
        let mut bob = Tab::new(&app, "Bob");
        let bobs = bob.handle().await;
        let created = bob
            .send(
                "POST",
                "/api/me/tokens",
                Some(&json!({ "name": "agent", "scope": "write" })),
            )
            .await;
        let secret = body_json(created).await["token"]
            .as_str()
            .unwrap()
            .to_owned();

        // Only admins see and change accounts.
        assert_eq!(
            bob.send("GET", "/api/admin/users", None).await.status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            anonymous_get(&app, "/api/admin/users").await.status(),
            StatusCode::UNAUTHORIZED
        );
        let visitor = Tab::new(&app, "Eve")
            .send(
                "PATCH",
                &format!("/api/admin/users/{bobs}"),
                Some(&json!({ "active": false })),
            )
            .await;
        assert_eq!(visitor.status(), StatusCode::UNAUTHORIZED);
        let users = body_json(ada.send("GET", "/api/admin/users", None).await).await;
        let handles: Vec<&str> = users["users"]
            .as_array()
            .unwrap()
            .iter()
            .map(|user| user["handle"].as_str().unwrap())
            .collect();
        assert_eq!(handles, ["ada", bobs.as_str()]);
        let own = ada
            .send(
                "PATCH",
                "/api/admin/users/ada",
                Some(&json!({ "active": false })),
            )
            .await;
        assert_eq!(own.status(), StatusCode::BAD_REQUEST);
        let unknown = ada
            .send(
                "PATCH",
                "/api/admin/users/nobody",
                Some(&json!({ "active": false })),
            )
            .await;
        assert_eq!(unknown.status(), StatusCode::NOT_FOUND);

        let uri = format!("/api/admin/users/{bobs}");
        let deactivated = ada
            .send("PATCH", &uri, Some(&json!({ "active": false })))
            .await;
        assert_eq!(deactivated.status(), StatusCode::OK);
        assert_eq!(body_json(deactivated).await["deactivated"], json!(true));
        // Bob's session and token stop working at once …
        let me = body_json(bob.send("GET", "/api/me", None).await).await;
        assert_eq!(me["user"], Value::Null);
        let accounts = store.accounts().unwrap();
        assert!(accounts.token(&secret).await.unwrap().is_none());
        // … and the badge shows wherever the account is listed.
        let users = body_json(ada.send("GET", "/api/admin/users", None).await).await;
        assert_eq!(users["users"][1]["deactivated"], json!(true));

        let reactivated = ada
            .send("PATCH", &uri, Some(&json!({ "active": true })))
            .await;
        assert_eq!(body_json(reactivated).await["deactivated"], json!(false));
    }

    #[tokio::test]
    async fn folder_mode_has_no_accounts() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        for (method, uri, body) in [
            ("PATCH", "/api/me", json!({})),
            ("GET", "/api/me/tokens", json!(null)),
            ("POST", "/api/auth/logout", json!(null)),
            (
                "POST",
                "/api/setup",
                json!({ "token": "t", "handle": "a", "displayName": "a" }),
            ),
            ("GET", "/api/admin/users", json!(null)),
        ] {
            let body = (!body.is_null()).then_some(&body);
            let response = alice.send(method, uri, body).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{method} {uri}");
        }
    }

    #[tokio::test]
    async fn folder_mode_has_an_empty_trash() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let trash = body_json(anonymous_get(&app, "/api/trash").await).await;
        assert_eq!(trash, json!({ "projects": [] }));
        let mut alice = Tab::new(&app, "alice");
        let restore = alice
            .send("POST", "/api/trash/local/drone/restore", None)
            .await;
        assert_eq!(restore.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn me_reports_the_display_name_of_the_session() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);

        // No session yet: anonymous, and a read creates none.
        let mut alice = Tab::new(&app, "alice");
        let response = alice.send("GET", "/api/me", None).await;
        assert!(response.headers().get(header::SET_COOKIE).is_none());
        assert_eq!(
            body_json(response).await,
            json!({ "user": null, "displayName": null })
        );

        // The first write creates the session, with an HttpOnly cookie …
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let cookie = response.headers().get(header::SET_COOKIE).unwrap();
        assert!(cookie.to_str().unwrap().contains("HttpOnly"));

        // … which later requests send back, without getting a new one.
        let response = alice.send("GET", "/api/me", None).await;
        assert!(response.headers().get(header::SET_COOKIE).is_none());
        assert_eq!(
            body_json(response).await,
            json!({ "user": null, "displayName": "alice" })
        );
        let response = alice
            .send("POST", "/api/projects/local/drone/release", None)
            .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert!(response.headers().get(header::SET_COOKIE).is_none());
    }

    #[tokio::test]
    async fn the_whole_vfs_endpoint_is_gone() {
        let tmp = data_dir_with_drone();
        let response = anonymous_get(&app_at(&tmp), "/api/vfs").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn list_projects_lists_metadata_and_locks_without_files() {
        let tmp = tempfile::tempdir().unwrap();
        let app = app_at(&tmp);
        let response = anonymous_get(&app, "/api/projects").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(body_json(response).await, json!({ "projects": [] }));

        let tmp = data_dir_with_drone();
        // A stray file at the data-dir root is not a project.
        std::fs::write(tmp.path().join("README.md"), "readme\n").unwrap();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;

        let listed = body_json(alice.send("GET", "/api/projects", None).await).await;
        let projects = listed["projects"].as_array().unwrap();
        assert_eq!(projects.len(), 1);
        let drone = &projects[0];
        assert_eq!(drone["id"], json!("local/drone"));
        assert_eq!(drone["namespace"], json!("local"));
        assert_eq!(drone["slug"], json!("drone"));
        assert_eq!(drone["name"], json!("drone"));
        assert!(drone["createdAt"].as_str().is_some());
        assert!(drone["updatedAt"].as_str().is_some());
        assert_eq!(drone["lockedBy"], json!("alice"));
        assert_eq!(drone["lockedByYou"], json!(true));
        assert!(drone.get("files").is_none() && drone.get("nodes").is_none());

        // Someone else sees the lock as not theirs.
        let anonymous = body_json(anonymous_get(&app, "/api/projects").await).await;
        assert_eq!(anonymous["projects"][0]["lockedByYou"], json!(false));
    }

    #[tokio::test]
    async fn files_load_per_project_in_the_shape_a_save_takes() {
        let tmp = tempfile::tempdir().unwrap();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let payload = json!({
            "files": [
                { "path": "main.hcl", "content": "system \"drone\" {}\n" },
                { "path": "views" },
                { "path": "views/main.hcl", "content": "view \"main\" {}\n" },
            ]
        });

        let response = alice
            .send("PUT", "/api/projects/local/p1/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let saved = body_json(response).await;
        assert_eq!(saved["lockedBy"], json!("alice"));
        assert_eq!(saved["lockedByYou"], json!(true));
        assert!(saved["lockExpiresAt"].as_str().is_some(), "{saved}");
        assert_eq!(
            saved["version"],
            json!(storage::project_version(tmp.path(), "p1").unwrap())
        );
        // The payload landed as real files, addressed by path.
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("p1/views/main.hcl")).unwrap(),
            "view \"main\" {}\n"
        );

        let response = anonymous_get(&app, "/api/projects/local/p1/files").await;
        assert_eq!(response.status(), StatusCode::OK);
        let loaded = body_json(response).await;
        assert_eq!(loaded["version"], saved["version"]);
        assert_eq!(loaded["project"]["id"], json!("local/p1"));
        let files = loaded["files"].as_array().unwrap();
        let round_trip: Vec<Value> = files
            .iter()
            .map(|file| {
                let mut file = file.clone();
                file.as_object_mut().unwrap().remove("updatedAt");
                file
            })
            .collect();
        assert_eq!(Value::Array(round_trip), payload["files"]);
        assert!(files[0]["updatedAt"].as_str().is_some());

        let response = anonymous_get(&app, "/api/projects/local/ghost/files").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn project_metadata_reports_the_version_and_the_lock() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let response = anonymous_get(&app, "/api/projects/local/drone").await;
        assert_eq!(response.status(), StatusCode::OK);
        let project = body_json(response).await;
        assert_eq!(project["id"], json!("local/drone"));
        assert_eq!(
            project["version"],
            json!(storage::project_version(tmp.path(), "drone").unwrap())
        );
        assert_eq!(project["lockedBy"], json!(null));
        assert!(project.get("files").is_none());

        let response = anonymous_get(&app, "/api/projects/local/ghost").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn other_namespaces_are_unknown_in_folder_mode() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        for uri in [
            "/api/projects/mateusz/drone",
            "/api/projects/mateusz/drone/files",
        ] {
            let response = anonymous_get(&app, uri).await;
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{uri}");
        }
        let mut alice = Tab::new(&app, "alice");
        let payload = json!({ "files": [{ "path": "main.hcl", "content": "x" }] });
        let response = alice
            .send("PUT", "/api/projects/mateusz/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let response = alice
            .send("POST", "/api/projects/mateusz/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(!tmp.path().join("mateusz").exists());
    }

    #[tokio::test]
    async fn put_files_refuses_a_strangers_write_and_leaves_the_disk_untouched() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let before = std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap();

        // Alice takes the lock …
        let mut alice = Tab::new(&app, "alice");
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        // … so Bob's write is refused with Alice named, byte-identical.
        let mut bob = Tab::new(&app, "bob");
        let payload = json!({
            "files": [{ "path": "main.hcl", "content": "system \"hijacked\" {}\n" }]
        });
        let response = bob
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let refused = body_json(response).await;
        assert_eq!(refused["lockedBy"], json!("alice"));
        assert_eq!(refused["lockedByYou"], json!(false));
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            before,
            "a refused write must leave the file untouched"
        );
    }

    #[tokio::test]
    async fn two_tabs_of_one_session_hold_the_lock_separately() {
        // The holder is the session plus the tab (proposal 0007): Alice's
        // second tab follows her first like anyone else would.
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut first = Tab::new(&app, "alice");
        let response = first
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        let mut second = first.sibling("second-tab");
        let payload = json!({ "files": [{ "path": "main.hcl", "content": "x" }] });
        let response = second
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["lockedBy"], json!("alice"));

        let state = body_json(second.send("GET", "/api/projects/local/drone", None).await).await;
        assert_eq!(state["lockedBy"], json!("alice"));
        assert_eq!(state["lockedByYou"], json!(false));
        let state = body_json(first.send("GET", "/api/projects/local/drone", None).await).await;
        assert_eq!(state["lockedByYou"], json!(true));
    }

    #[tokio::test]
    async fn renaming_yourself_keeps_your_lock() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut tab = Tab::new(&app, "alice");
        tab.send("POST", "/api/projects/local/drone/lock", None)
            .await;

        tab.name = "Alice Liddell".to_owned();
        let response = tab
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let renewed = body_json(response).await;
        assert_eq!(renewed["lockedBy"], json!("Alice Liddell"));
        assert_eq!(renewed["lockedByYou"], json!(true));
    }

    #[tokio::test]
    async fn put_files_refuses_a_stale_base_revision() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let stale = storage::project_version(tmp.path(), "drone").unwrap();
        // An outside edit moves the version …
        std::fs::write(
            tmp.path().join("drone/main.hcl"),
            "system \"edited-elsewhere\" {}\n",
        )
        .unwrap();
        let current = storage::project_version(tmp.path(), "drone").unwrap();

        let payload = json!({
            "base_revision": stale,
            "files": [{ "path": "main.hcl", "content": "system \"mine\" {}\n" }],
        });
        let response = alice
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        let body = body_json(response).await;
        assert_eq!(body["version"], json!(current));
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            "system \"edited-elsewhere\" {}\n"
        );

        // … and the fresh version applies — the refused write never gave the
        // auto-acquired lock away.
        let payload = json!({
            "base_revision": body["version"].as_str().unwrap(),
            "files": [{ "path": "main.hcl", "content": "system \"mine\" {}\n" }],
        });
        let response = alice
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            "system \"mine\" {}\n"
        );
    }

    #[tokio::test]
    async fn patch_files_writes_only_the_named_files_and_get_reads_them_back() {
        let tmp = data_dir_with_drone();
        std::fs::create_dir_all(tmp.path().join("drone/views")).unwrap();
        std::fs::write(tmp.path().join("drone/views/a.hcl"), "a\n").unwrap();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let base = storage::project_version(tmp.path(), "drone").unwrap();
        let main = std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap();

        let payload = json!({
            "base_revision": base,
            "changes": { "views/a.hcl": "a2\n", "views/b.hcl": "b\n" },
        });
        let response = alice
            .send("PATCH", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_json(response).await;
        let version = storage::project_version(tmp.path(), "drone").unwrap();
        assert_eq!(body["version"], json!(version));
        assert_eq!(body["lockedByYou"], json!(true));
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            main
        );

        // Another tab asks for just those files; one of them is gone by now.
        let payload = json!({ "base_revision": version, "changes": { "views/b.hcl": null } });
        let response = alice
            .send("PATCH", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert!(!tmp.path().join("drone/views/b.hcl").exists());
        let response = alice
            .send(
                "GET",
                "/api/projects/local/drone/files?path=views%2Fa.hcl&path=views%2Fb.hcl",
                None,
            )
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_json(response).await;
        assert_eq!(
            body["files"]
                .as_array()
                .unwrap()
                .iter()
                .map(|file| (
                    file["path"].as_str().unwrap(),
                    file["content"].as_str().unwrap()
                ))
                .collect::<Vec<_>>(),
            [("views/a.hcl", "a2\n")]
        );
        assert_eq!(body["missing"], json!(["views/b.hcl"]));
        assert_eq!(
            body["version"],
            json!(storage::project_version(tmp.path(), "drone").unwrap())
        );

        // Paths that could not match what the tree holds are refused, not
        // reported as missing.
        for query in ["./views/a.hcl", "views//a.hcl", "", "main.hcl&path=../x"] {
            let response = alice
                .send(
                    "GET",
                    &format!("/api/projects/local/drone/files?path={query}"),
                    None,
                )
                .await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{query}");
        }

        // A stale base is refused as with PUT.
        let payload = json!({ "base_revision": base, "changes": { "views/a.hcl": "x\n" } });
        let response = alice
            .send("PATCH", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        // A project that does not exist is not created by a patch.
        let payload = json!({ "changes": { "main.hcl": "x\n" } });
        let response = alice
            .send("PATCH", "/api/projects/local/nowhere/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        assert!(!tmp.path().join("nowhere").exists());
    }

    /// A tab with a project of two files, in folder and in database mode:
    /// the project's namespace in the API and its version.
    async fn saved_projects(tmp: &tempfile::TempDir) -> Vec<(Tab, String, String)> {
        let folder = tempfile::tempdir_in(tmp.path()).unwrap();
        let mut projects = Vec::new();
        for (app, database) in [(app_at(&folder), false), (database_app(tmp).await, true)] {
            let mut tab = Tab::new(&app, "alice");
            let namespace = if database {
                tab.handle().await
            } else {
                "local".to_owned()
            };
            let namespace = format!("/api/projects/{namespace}");
            let payload = json!({ "files": [
                { "path": "main.hcl", "content": "system \"q\" {}\n" },
                { "path": "a.md", "content": "a\n" },
            ]});
            let saved = tab
                .send("PUT", &format!("{namespace}/drone/files"), Some(&payload))
                .await;
            assert_eq!(saved.status(), StatusCode::OK);
            let version = body_json(saved).await["version"]
                .as_str()
                .unwrap()
                .to_owned();
            projects.push((tab, namespace, version));
        }
        // It goes with `tmp`.
        let _ = folder.keep();
        projects
    }

    /// Patches `a.md` to `content` on top of `base`: the answer's status and
    /// the version it names.
    async fn patch_a(
        tab: &mut Tab,
        project: &str,
        (base, in_flight): (&str, bool),
        content: &str,
    ) -> (StatusCode, String) {
        let payload = json!({
            "base_revision": base,
            "in_flight": in_flight,
            "changes": { "a.md": content },
        });
        let response = tab
            .send("PATCH", &format!("{project}/files"), Some(&payload))
            .await;
        let status = response.status();
        let version = body_json(response).await["version"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        (status, version)
    }

    #[tokio::test]
    async fn a_rename_keeps_the_version() {
        let tmp = tempfile::tempdir().unwrap();
        for (mut tab, namespace, version) in saved_projects(&tmp).await {
            let renamed = tab
                .send(
                    "PATCH",
                    &format!("{namespace}/drone"),
                    Some(&json!({ "name": "Quad" })),
                )
                .await;
            assert_eq!(renamed.status(), StatusCode::OK);
            let quad = format!("{namespace}/quad");
            let (status, _) = patch_a(&mut tab, &quad, (&version, false), "b\n").await;
            assert_eq!(status, StatusCode::OK, "{namespace}");
            let (status, _) = patch_a(&mut tab, &quad, (&version, false), "c\n").await;
            assert_eq!(status, StatusCode::CONFLICT, "{namespace}");
        }
    }

    #[tokio::test]
    async fn the_last_save_of_a_closing_tab_follows_its_own_saves_only() {
        let tmp = tempfile::tempdir().unwrap();
        for (mut tab, namespace, base) in saved_projects(&tmp).await {
            let drone = format!("{namespace}/drone");
            // The save in flight landed; the closing page does not know.
            let (status, _) = patch_a(&mut tab, &drone, (&base, false), "b\n").await;
            assert_eq!(status, StatusCode::OK);
            let (status, _) = patch_a(&mut tab, &drone, (&base, false), "c\n").await;
            assert_eq!(status, StatusCode::CONFLICT);
            let (status, last) = patch_a(&mut tab, &drone, (&base, true), "c\n").await;
            assert_eq!(status, StatusCode::OK, "{namespace}");

            // Another tab saves in between: that save stays.
            tab.send("POST", &format!("{drone}/release"), None).await;
            let mut other = tab.sibling("other-tab");
            let (status, theirs) = patch_a(&mut other, &drone, (&last, false), "theirs\n").await;
            assert_eq!(status, StatusCode::OK);
            other.send("POST", &format!("{drone}/release"), None).await;
            for base in [&base, &last] {
                let (status, current) = patch_a(&mut tab, &drone, (base, true), "d\n").await;
                assert_eq!(status, StatusCode::CONFLICT, "{namespace}");
                assert_eq!(current, theirs);
            }
        }
    }

    #[tokio::test]
    async fn a_stale_tab_does_not_save_into_a_new_project_at_the_old_address() {
        let tmp = tempfile::tempdir().unwrap();
        let app = database_app(&tmp).await;
        let mut stale = Tab::new(&app, "alice");
        let namespace = format!("/api/projects/{}", stale.handle().await);
        let mut other = stale.sibling("other-tab");
        let files = |text: &str| json!([{ "path": "main.hcl", "content": text }]);
        // Gone from its address: renamed, or deleted for good, which frees
        // its row id as well.
        for gone in ["renamed", "purged"] {
            let project = format!("{namespace}/{gone}");
            let url = format!("{project}/files");
            let created = stale
                .send("PUT", &url, Some(&json!({ "files": files("old\n") })))
                .await;
            let first = body_json(created).await["version"].clone();
            // A save of the stale tab, so that its chain leads on from `first`.
            let saved = json!({ "base_revision": first, "files": files("old 2\n") });
            let second = body_json(stale.send("PUT", &url, Some(&saved)).await).await;
            stale
                .send("POST", &format!("{project}/release"), None)
                .await;

            let moved = if gone == "renamed" {
                let name = json!({ "name": "Quad" });
                other.send("PATCH", &project, Some(&name)).await
            } else {
                other.send("DELETE", &project, None).await;
                let trashed = project.replace("/projects/", "/trash/");
                other.send("DELETE", &trashed, None).await
            };
            assert!(moved.status().is_success(), "{gone}");
            // As many saves as the old one had.
            let created = other
                .send("PUT", &url, Some(&json!({ "files": files("new\n") })))
                .await;
            assert_eq!(created.status(), StatusCode::OK, "{gone}");
            let version = body_json(created).await["version"].clone();
            let saved = json!({ "base_revision": version, "files": files("new 2\n") });
            let current = body_json(other.send("PUT", &url, Some(&saved)).await).await;
            other
                .send("POST", &format!("{project}/release"), None)
                .await;

            for base in [&first, &second["version"]] {
                for in_flight in [false, true] {
                    let mut save = json!({
                        "base_revision": base,
                        "in_flight": in_flight,
                        "files": files("stale\n"),
                    });
                    let put = stale.send("PUT", &url, Some(&save)).await;
                    assert_eq!(put.status(), StatusCode::CONFLICT, "{gone}");
                    assert_eq!(body_json(put).await["version"], current["version"]);
                    save["changes"] = json!({ "main.hcl": "stale\n" });
                    let patch = stale.send("PATCH", &url, Some(&save)).await;
                    assert_eq!(patch.status(), StatusCode::CONFLICT, "{gone}");
                }
            }
            let now = body_json(stale.send("GET", &url, None).await).await;
            assert_eq!(now["files"][0]["content"], json!("new 2\n"), "{gone}");
        }
    }

    #[tokio::test]
    async fn creating_a_project_never_replaces_one() {
        let tmp = tempfile::tempdir().unwrap();
        for (mut tab, namespace, version) in saved_projects(&tmp).await {
            let save = json!({
                "base_revision": "0",
                "files": [{ "path": "main.hcl", "content": "system \"mine\" {}\n" }],
            });
            let url = format!("{namespace}/drone/files");
            let refused = tab.send("PUT", &url, Some(&save)).await;
            assert_eq!(refused.status(), StatusCode::CONFLICT, "{namespace}");
            assert_eq!(body_json(refused).await["version"], json!(version));

            let url = format!("{namespace}/new/files");
            let created = tab.send("PUT", &url, Some(&save)).await;
            assert_eq!(created.status(), StatusCode::OK, "{namespace}");
            // Its page closes before the answer: the next save follows it.
            let mut next = save.clone();
            next["in_flight"] = json!(true);
            next["files"][0]["content"] = json!("system \"mine2\" {}\n");
            let saved = tab.send("PUT", &url, Some(&next)).await;
            assert_eq!(saved.status(), StatusCode::OK, "{namespace}");
        }
    }

    #[tokio::test]
    async fn a_project_tells_which_save_created_it() {
        let tmp = tempfile::tempdir().unwrap();
        for (mut tab, namespace, _) in saved_projects(&tmp).await {
            let project = format!("{namespace}/new");
            let url = format!("{project}/files");
            let save = |mark: &str| {
                json!({
                    "base_revision": "0",
                    "creation": mark,
                    "files": [{ "path": "main.hcl", "content": "system \"q\" {}\n" }],
                })
            };
            let mut other = tab.sibling("other-tab");
            let created = tab.send("PUT", &url, Some(&save("mine"))).await;
            assert_eq!(created.status(), StatusCode::OK, "{namespace}");
            tab.send("POST", &format!("{project}/release"), None).await;
            // The one that comes too late, and later saves, change nothing.
            let refused = other.send("PUT", &url, Some(&save("theirs"))).await;
            assert_eq!(refused.status(), StatusCode::CONFLICT, "{namespace}");
            let edit = json!({ "changes": { "a.md": "a\n" } });
            let edited = other.send("PATCH", &url, Some(&edit)).await;
            assert_eq!(edited.status(), StatusCode::OK, "{namespace}");
            let read = body_json(tab.send("GET", &url, None).await).await;
            assert_eq!(read["creation"], json!("mine"), "{namespace}");

            // Another project at the same address is not that one.
            let name = json!({ "name": "Moved" });
            let moved = other.send("PATCH", &project, Some(&name)).await;
            assert_eq!(moved.status(), StatusCode::OK, "{namespace}");
            let created = other.send("PUT", &url, Some(&save("theirs"))).await;
            assert_eq!(created.status(), StatusCode::OK, "{namespace}");
            let read = body_json(tab.send("GET", &url, None).await).await;
            assert_eq!(read["creation"], json!("theirs"), "{namespace}");
            let deleted = other.send("DELETE", &project, None).await;
            assert_eq!(deleted.status(), StatusCode::NO_CONTENT, "{namespace}");
        }
    }

    #[tokio::test]
    async fn a_slow_save_holds_up_only_its_own_project() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Arc::new(crate::slow_store::SlowStore::new(
            tmp.path().to_path_buf(),
            "slow",
        ));
        let shared: Arc<dyn Store> = Arc::<crate::slow_store::SlowStore>::clone(&store);
        let app = app_with_store(shared, None);
        let mut tab = Tab::new(&app, "alice");
        // Its session, so that every save below comes from the same tab.
        let url = |project: &str| format!("/api/projects/local/{project}/files");
        let save = |text: &str| {
            json!({
                "base_revision": "0",
                "in_flight": true,
                "files": [{ "path": "main.hcl", "content": text }],
            })
        };
        let first = tab.send("PUT", &url("first"), Some(&save("a\n"))).await;
        assert_eq!(first.status(), StatusCode::OK);

        // Two saves of the slow project, the second waiting for the first.
        let mut waiting = Vec::new();
        for text in ["one\n", "two\n"] {
            let mut again = tab.sibling(&tab.id);
            let (url, body) = (url("slow"), save(text));
            waiting.push(tokio::spawn(async move {
                again.send("PUT", &url, Some(&body)).await.status()
            }));
            if text == "one\n" {
                store.began.acquire().await.unwrap().forget();
            }
        }
        let patience = std::time::Duration::from_secs(10);
        let mut other = tab.sibling("other-tab");
        for (method, body) in [
            ("PUT", save("b\n")),
            ("PATCH", json!({ "changes": { "a.md": "a\n" } })),
        ] {
            let url = url("other");
            let answer = other.send(method, &url, Some(&body));
            let answered = tokio::time::timeout(patience, answer).await;
            assert_eq!(answered.expect("waited").status(), StatusCode::OK);
        }
        // The second one has not reached the storage: it is checked against
        // what the first one made.
        assert_eq!(store.began.available_permits(), 0);
        store.go_on.add_permits(2);
        for answer in waiting {
            assert_eq!(answer.await.unwrap(), StatusCode::OK);
        }
        let main = std::fs::read_to_string(tmp.path().join("slow/main.hcl")).unwrap();
        assert_eq!(main, "two\n");
    }

    #[tokio::test]
    async fn a_save_based_on_a_project_that_is_gone_does_not_bring_it_back() {
        let tmp = tempfile::tempdir().unwrap();
        for (mut tab, namespace, version) in saved_projects(&tmp).await {
            let renamed = tab
                .send(
                    "PATCH",
                    &format!("{namespace}/drone"),
                    Some(&json!({ "name": "Quad" })),
                )
                .await;
            assert_eq!(renamed.status(), StatusCode::OK);
            let payload = json!({
                "base_revision": version,
                "files": [{ "path": "main.hcl", "content": "system \"q\" {}\n" }],
            });
            let saved = tab
                .send("PUT", &format!("{namespace}/drone/files"), Some(&payload))
                .await;
            assert_eq!(saved.status(), StatusCode::CONFLICT, "{namespace}");
            // Nothing is left at the old address, not even a lock.
            let old = tab
                .sibling("other-tab")
                .send(
                    "PUT",
                    &format!("{namespace}/drone/files"),
                    Some(&json!({ "files": payload["files"] })),
                )
                .await;
            assert_eq!(old.status(), StatusCode::OK, "{namespace}");
        }
    }

    #[tokio::test]
    async fn partial_saves_and_reads_carry_files_of_any_name() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        for path in ["__proto__", "two\nlines.md", "q\"uo,te [é] #&%.md"] {
            for content in [Some("one"), Some("two"), None] {
                let response = alice
                    .send(
                        "PATCH",
                        "/api/projects/local/drone/files",
                        Some(&json!({ "changes": { path: content } })),
                    )
                    .await;
                assert_eq!(response.status(), StatusCode::OK, "{path}");
                let query: String = url::form_urlencoded::byte_serialize(path.as_bytes()).collect();
                let uri = format!("/api/projects/local/drone/files?path={query}");
                let body = body_json(alice.send("GET", &uri, None).await).await;
                let read = (&body["files"][0]["path"], &body["files"][0]["content"]);
                if content.is_some() {
                    assert_eq!(read, (&json!(path), &json!(content)));
                    assert_eq!(body["missing"], json!([]));
                } else {
                    assert_eq!(body["files"], json!([]));
                    assert_eq!(body["missing"], json!([path]));
                }
            }
        }
        // One file under two spellings: which content counts is unclear.
        let payload = json!({ "changes": { "a.md": "1", "./a.md": "2" } });
        let response = alice
            .send("PATCH", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn put_files_rejects_unwritable_paths_and_bad_payloads() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let before = std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap();
        for files in [
            json!([{ "path": "../escape.hcl", "content": "x" }]),
            json!([{ "path": "/etc/passwd", "content": "x" }]),
            json!([{ "path": "views/.hidden", "content": "x" }]),
            // A file whose parent directory is not listed.
            json!([{ "path": "views/main.hcl", "content": "x" }]),
            // A parent that is a file, not a directory.
            json!([
                { "path": "views", "content": "x" },
                { "path": "views/main.hcl", "content": "y" },
            ]),
            // Two entries for one path.
            json!([
                { "path": "dup.hcl", "content": "x" },
                { "path": "dup.hcl", "content": "y" },
            ]),
        ] {
            let response = alice
                .send(
                    "PUT",
                    "/api/projects/local/drone/files",
                    Some(&json!({ "files": files })),
                )
                .await;
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "files: {files}");
        }

        // Invalid JSON and a bad address are refused too.
        let response = alice
            .send(
                "PUT",
                "/api/projects/local/drone/files",
                Some(&json!("not an object")),
            )
            .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        let response = alice
            .send(
                "PUT",
                "/api/projects/local/Not_An_Address/files",
                Some(&json!({ "files": [] })),
            )
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            before,
            "refused writes must leave the tree untouched"
        );
    }

    #[tokio::test]
    async fn json_bodies_need_a_json_content_type() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let before = std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap();
        for (method, uri, body) in [
            (
                "PUT",
                "/api/projects/local/drone/files",
                json!({ "files": [{ "path": "main.hcl", "content": "changed" }] }),
            ),
            (
                "PATCH",
                "/api/projects/local/drone",
                json!({ "name": "Apollo" }),
            ),
        ] {
            let request = Request::builder()
                .method(method)
                .uri(uri)
                .header(sessions::TAB_HEADER, "tab-1")
                .header(sessions::NAME_HEADER, "alice")
                .header(sessions::CSRF_HEADER, "1")
                .body(Body::from(body.to_string()))
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "{method} {uri}"
            );
        }
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("drone/main.hcl")).unwrap(),
            before,
        );
        assert!(tmp.path().join("drone").is_dir(), "the rename was refused");
    }

    #[tokio::test]
    async fn put_files_leaves_sibling_projects_alone() {
        let tmp = data_dir_with_drone();
        std::fs::create_dir_all(tmp.path().join("web-app")).unwrap();
        std::fs::write(tmp.path().join("web-app/main.hcl"), "system \"web\" {}\n").unwrap();
        let web_before = std::fs::read_to_string(tmp.path().join("web-app/main.hcl")).unwrap();

        // A payload that drops every file still only manages `drone`.
        let payload = json!({
            "files": [{ "path": "main.hcl", "content": "system \"q\" {}\n" }]
        });
        let mut alice = Tab::new(&app_at(&tmp), "alice");
        let response = alice
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        assert!(!tmp.path().join("drone/views").exists());
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("web-app/main.hcl")).unwrap(),
            web_before
        );
    }

    #[tokio::test]
    async fn rename_moves_the_project_with_everything_in_it() {
        let tmp = data_dir_with_drone();
        std::fs::create_dir_all(tmp.path().join("drone/.git")).unwrap();
        std::fs::write(tmp.path().join("drone/.git/HEAD"), "ref\n").unwrap();
        let app = app_at(&tmp);
        let version = storage::project_version(tmp.path(), "drone").unwrap();

        let mut alice = Tab::new(&app, "alice");
        let response = alice
            .send(
                "PATCH",
                "/api/projects/local/drone",
                Some(&json!({ "name": "Quad Copter" })),
            )
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let renamed = body_json(response).await;
        assert_eq!(renamed["id"], json!("local/quad-copter"));
        assert_eq!(renamed["slug"], json!("quad-copter"));

        // One move, not a delete plus a create: the content and the files
        // the web app never sees are all still there.
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("quad-copter/.git/HEAD")).unwrap(),
            "ref\n"
        );
        let state = body_json(anonymous_get(&app, "/api/projects/local/quad-copter").await).await;
        assert_eq!(state["version"], json!(version));
        assert_eq!(state["lockedBy"], json!(null));
        let response = anonymous_get(&app, "/api/projects/local/drone").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn rename_refuses_taken_unusable_unknown_and_locked() {
        let tmp = data_dir_with_drone();
        std::fs::create_dir_all(tmp.path().join("apollo")).unwrap();
        std::fs::write(tmp.path().join("apollo/main.hcl"), "system \"a\" {}\n").unwrap();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let rename = |name: &str| json!({ "name": name });

        let response = alice
            .send(
                "PATCH",
                "/api/projects/local/drone",
                Some(&rename("Apollo")),
            )
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["exists"], json!("local/apollo"));

        let response = alice
            .send("PATCH", "/api/projects/local/drone", Some(&rename("!!!")))
            .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);

        let response = alice
            .send(
                "PATCH",
                "/api/projects/local/ghost",
                Some(&rename("Spirit")),
            )
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let response = alice
            .send("PATCH", "/api/projects/local/drone", Some(&json!({})))
            .await;
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);

        let mut bob = Tab::new(&app, "bob");
        bob.send("POST", "/api/projects/local/drone/lock", None)
            .await;
        let response = alice
            .send("PATCH", "/api/projects/local/drone", Some(&rename("Quad")))
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["lockedBy"], json!("bob"));
        assert!(tmp.path().join("drone/main.hcl").is_file());
    }

    #[tokio::test]
    async fn delete_project_removes_the_directory_and_frees_the_lock() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");

        let response = alice
            .send("DELETE", "/api/projects/local/drone", None)
            .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert!(!tmp.path().join("drone").exists());

        // State is gone too, and the address is immediately reusable.
        let response = anonymous_get(&app, "/api/projects/local/drone").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let payload = json!({
            "files": [{ "path": "main.hcl", "content": "system \"again\" {}\n" }]
        });
        let mut bob = Tab::new(&app, "bob");
        let response = bob
            .send("PUT", "/api/projects/local/drone/files", Some(&payload))
            .await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn delete_project_refuses_strangers_and_unknown_projects() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        let mut bob = Tab::new(&app, "bob");
        let response = bob.send("DELETE", "/api/projects/local/drone", None).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["lockedBy"], json!("alice"));
        assert!(tmp.path().join("drone").is_dir());

        let response = alice
            .send("DELETE", "/api/projects/local/ghost", None)
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn project_state_returns_version_and_no_lock_for_a_free_project() {
        let tmp = data_dir_with_drone();
        let response = anonymous_get(&app_at(&tmp), "/api/projects/local/drone").await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_json(response).await;
        assert_eq!(
            body["version"],
            json!(storage::project_version(tmp.path(), "drone").unwrap())
        );
        assert_eq!(body["lockedBy"], json!(null));
        assert_eq!(body["lockedByYou"], json!(false));
        assert!(body.get("lockExpiresAt").is_none());
    }

    #[tokio::test]
    async fn project_state_is_404_for_an_unknown_project() {
        let tmp = data_dir_with_drone();
        let response = anonymous_get(&app_at(&tmp), "/api/projects/local/ghost").await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn lock_acquire_reports_the_holder_and_refuses_strangers() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");

        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = body_json(response).await;
        assert_eq!(body["lockedBy"], json!("alice"));
        assert_eq!(body["lockedByYou"], json!(true));
        assert!(
            body["lockExpiresAt"]
                .as_str()
                .is_some_and(|expires| expires.contains('T')),
            "expiry must be a timestamp: {body}"
        );
        assert_eq!(
            body["version"],
            json!(storage::project_version(tmp.path(), "drone").unwrap())
        );

        let mut bob = Tab::new(&app, "bob");
        let response = bob
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["lockedBy"], json!("alice"));

        let body = body_json(anonymous_get(&app, "/api/projects/local/drone").await).await;
        assert_eq!(body["lockedBy"], json!("alice"));
        assert!(body["lockExpiresAt"].as_str().is_some());

        // The holder renews instead of refusing itself.
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn lock_is_404_for_an_unknown_project() {
        let tmp = data_dir_with_drone();
        let mut alice = Tab::new(&app_at(&tmp), "alice");
        let response = alice
            .send("POST", "/api/projects/local/ghost/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn release_lock_frees_the_holders_project_immediately() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");

        // Alice holds it …
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        // … and her goodbye frees it at once: no waiting out the lease.
        let response = alice
            .send("POST", "/api/projects/local/drone/release", None)
            .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);

        // Bob takes it right away.
        let mut bob = Tab::new(&app, "bob");
        let response = bob
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(body_json(response).await["lockedBy"], json!("bob"));
    }

    #[tokio::test]
    async fn release_lock_leaves_other_holders_and_free_projects_alone() {
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let mut alice = Tab::new(&app, "alice");

        // Releasing a free project is a no-op …
        let response = alice
            .send("POST", "/api/projects/local/drone/release", None)
            .await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);

        // … while someone else's live lock refuses with their name: there is
        // no force-unlock.
        let response = alice
            .send("POST", "/api/projects/local/drone/lock", None)
            .await;
        assert_eq!(response.status(), StatusCode::OK);

        let mut bob = Tab::new(&app, "bob");
        let response = bob
            .send("POST", "/api/projects/local/drone/release", None)
            .await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(body_json(response).await["lockedBy"], json!("alice"));

        // Unknown projects are refused as usual.
        let response = alice
            .send("POST", "/api/projects/local/ghost/release", None)
            .await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn state_version_moves_after_an_outside_edit() {
        // Edits made outside the web app are not covered by locks, but they
        // still show up to watchers as a version change.
        let tmp = data_dir_with_drone();
        let app = app_at(&tmp);
        let state = || async {
            let response = anonymous_get(&app, "/api/projects/local/drone").await;
            assert_eq!(response.status(), StatusCode::OK);
            body_json(response).await
        };

        let before = state().await;
        std::fs::write(
            tmp.path().join("drone/main.hcl"),
            "system \"edited-elsewhere\" {}\n",
        )
        .unwrap();
        let after = state().await;
        assert_ne!(before["version"], after["version"]);
    }

    fn assert_content_type(response: &axum::response::Response, expected: &str) {
        let value = response
            .headers()
            .get(header::CONTENT_TYPE)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(
            value.starts_with(expected),
            "expected content-type to start with {expected:?}, got {value:?}"
        );
    }
}
