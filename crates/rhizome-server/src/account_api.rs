//! The account routes of the HTTP API (proposal 0007, task 0007.3): who is
//! asking, renaming yourself, personal access tokens, signing out, the
//! one-time setup link that makes the first admin, sign-in links, and the
//! admins' list of accounts with deactivation.
//!
//! Only database mode has accounts; folder mode answers these routes (except
//! `GET /api/me`) with 404. The routes are registered in
//! [`crate::server`], behind the session layer
//! ([`crate::sessions::layer`]).

use std::time::{Duration, SystemTime};

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde_json::{Value, json};

use crate::accounts::{AccessToken, AccountError, Accounts, Scope, SetupError, SignInMethod, User};
use crate::server::{AppState, error_response, json_body, manage_error_response};
use crate::sessions::{self, Caller};

/// Longest lifetime a new access token can be given, in days.
const MAX_TOKEN_DAYS: u64 = 366;

/// An account as the API shows it. Never the row id or the email: other
/// people see this too.
#[must_use]
pub(crate) fn user_json(user: &User) -> Value {
    json!({
        "handle": user.handle,
        "displayName": user.display_name,
        "isAdmin": user.is_admin,
        "isGuest": user.is_guest,
        "deactivated": !user.is_active(),
        "createdAt": user.created_at,
    })
}

/// An access token as its owner sees it, without the secret.
fn token_json(token: &AccessToken) -> Value {
    json!({
        "id": token.id,
        "name": token.name,
        "scope": token.scope.as_str(),
        "createdAt": token.created_at,
        "lastUsedAt": token.last_used_at,
        "expiresAt": token.expires_at,
    })
}

/// A JSON refusal: `{ message }` with `status`.
fn refusal(status: StatusCode, message: impl Into<String>) -> Response {
    (status, Json(json!({ "message": message.into() }))).into_response()
}

/// The answer for a failed account operation.
pub(crate) fn account_error_response(err: &AccountError) -> Response {
    match err {
        AccountError::InvalidHandle(_)
        | AccountError::Reserved(_)
        | AccountError::BlankName
        | AccountError::InvalidDefaultRole => refusal(StatusCode::BAD_REQUEST, err.to_string()),
        AccountError::AdminsOnly => refusal(StatusCode::FORBIDDEN, err.to_string()),
        AccountError::Taken(_) | AccountError::LastOwner => {
            refusal(StatusCode::CONFLICT, err.to_string())
        }
        AccountError::UnknownUser(_)
        | AccountError::UnknownGroup(_)
        | AccountError::UnknownHandle(_) => refusal(StatusCode::NOT_FOUND, err.to_string()),
        AccountError::Database(_) | AccountError::Random(_) => {
            tracing::error!(%err, "account operation failed");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "account operation failed",
            )
        }
    }
}

/// Why a request is refused before it does anything: a status and a
/// message, answered as `{ message }`.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Refusal {
    /// The status to answer with.
    pub(crate) status: StatusCode,
    /// Why.
    pub(crate) message: &'static str,
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        refusal(self.status, self.message)
    }
}

/// The accounts, or 404 in folder mode, which has none.
pub(crate) fn accounts_of(state: &AppState) -> Result<Accounts, Refusal> {
    state.store.accounts().ok_or(Refusal {
        status: StatusCode::NOT_FOUND,
        message: "accounts exist only in database mode",
    })
}

/// The caller's account, or 401 when the request has none.
pub(crate) fn signed_in(caller: Option<&Caller>) -> Result<&User, Refusal> {
    caller.and_then(Caller::user).ok_or(Refusal {
        status: StatusCode::UNAUTHORIZED,
        message: "this needs an account: sign in first",
    })
}

/// Handles `GET /api/me`: the caller's account (`null` without one, and
/// always in folder mode) and the display name of the caller's session.
pub(crate) async fn me(caller: Option<Extension<Caller>>) -> Json<Value> {
    let caller = caller.map(|Extension(caller)| caller);
    Json(me_json(caller.as_ref()))
}

/// The body `GET /api/me` answers for `caller`.
fn me_json(caller: Option<&Caller>) -> Value {
    json!({
        "user": caller.and_then(Caller::user).map(user_json),
        "displayName": caller.map(|caller| caller.name.clone()),
    })
}

/// Body of `PATCH /api/me`.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateMeRequest {
    /// The new display name, if it changes.
    display_name: Option<String>,
    /// The new handle, if it changes. Every project in the caller's
    /// namespace moves along, and their old addresses redirect.
    handle: Option<String>,
}

/// Handles `PATCH /api/me`: renames the caller's account (its display name,
/// its handle or both). Like every mutating request it makes a guest
/// account for a visitor without one, so `{}` is how the app gets an
/// account before it creates a project in its namespace. Answers like
/// `GET /api/me`.
pub(crate) async fn update_me(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<UpdateMeRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let user = match signed_in(Some(&caller)) {
        Ok(user) => user.clone(),
        Err(refused) => return refused.into_response(),
    };
    if request.display_name.is_none() && request.handle.is_none() {
        return Json(me_json(Some(&caller))).into_response();
    }
    if let Some(handle) = &request.handle
        && let Err(err) = state
            .store
            .rename_namespace(&user.handle, handle, &caller.holder())
            .await
    {
        return manage_error_response(err);
    }
    let renamed = match &request.display_name {
        Some(name) => accounts
            .rename(user.id, name, &caller.origin())
            .await
            .map(Some),
        None => accounts.user(user.id).await,
    };
    match renamed {
        Ok(Some(user)) => Json(json!({
            "user": user_json(&user),
            "displayName": user.display_name,
        }))
        .into_response(),
        Ok(None) => account_error_response(&AccountError::UnknownUser(user.handle)),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `GET /api/me/tokens`: the caller's access tokens, newest first.
pub(crate) async fn list_tokens(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    let Some(user) = caller.as_ref().and_then(Caller::user) else {
        return Json(json!({ "tokens": [] })).into_response();
    };
    match accounts.tokens(user).await {
        Ok(tokens) => Json(json!({
            "tokens": tokens.iter().map(token_json).collect::<Vec<_>>(),
        }))
        .into_response(),
        Err(err) => account_error_response(&err),
    }
}

/// Body of `POST /api/me/tokens`.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreateTokenRequest {
    /// What the token is for, shown in the list.
    name: String,
    /// `read` or `write`.
    scope: String,
    /// Days until the token stops working, 1 to 366; never when absent.
    expires_in_days: Option<u64>,
}

/// Handles `POST /api/me/tokens`: creates an access token and answers 201
/// with its secret (`token`, shown this once) and the token as listed
/// (`accessToken`).
pub(crate) async fn create_token(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<CreateTokenRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let user = match signed_in(Some(&caller)) {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    let Some(scope) = Scope::parse(&request.scope) else {
        return refusal(StatusCode::BAD_REQUEST, "scope must be `read` or `write`");
    };
    let expires_at = match request.expires_in_days {
        None => None,
        Some(days @ 1..=MAX_TOKEN_DAYS) => {
            SystemTime::now().checked_add(Duration::from_hours(days.saturating_mul(24)))
        }
        Some(_) => {
            return refusal(
                StatusCode::BAD_REQUEST,
                format!("expiresInDays must be between 1 and {MAX_TOKEN_DAYS}"),
            );
        }
    };
    match accounts
        .create_token(user, &request.name, scope, expires_at, &caller.origin())
        .await
    {
        Ok((secret, token)) => (
            StatusCode::CREATED,
            Json(json!({ "token": secret, "accessToken": token_json(&token) })),
        )
            .into_response(),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `DELETE /api/me/tokens/{id}`: revokes one of the caller's access
/// tokens. 404 when they have no such live token.
pub(crate) async fn revoke_token(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    Path(id): Path<i64>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let user = match signed_in(Some(&caller)) {
        Ok(user) => user,
        Err(refused) => return refused.into_response(),
    };
    match accounts.revoke_token(user, id, &caller.origin()).await {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => refusal(StatusCode::NOT_FOUND, "no such access token"),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `POST /api/auth/logout`: ends the session the cookie names and
/// removes the cookie. A guest who signs out cannot come back to their
/// account.
pub(crate) async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    if let Some(token) = sessions::session_token(&headers)
        && let Err(err) = accounts.end_session(&token).await
    {
        return account_error_response(&err);
    }
    state.hub.sessions_changed();
    with_cookie(
        StatusCode::NO_CONTENT.into_response(),
        sessions::cleared_session_cookie(&headers),
    )
}

/// Body of `POST /api/auth/link`.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct UseLinkRequest {
    /// The token from the sign-in link.
    token: String,
}

/// Handles `POST /api/auth/link/peek`: answers who the one-time sign-in link
/// `token` signs in, without using it up, like `GET /api/me`. 400 when the
/// link is unknown, used, expired or its account is deactivated.
pub(crate) async fn peek_link(
    State(state): State<AppState>,
    payload: Result<Json<UseLinkRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    match accounts.peek_sign_in_link(request.token.trim()).await {
        Ok(Some(user)) => Json(json!({
            "user": user_json(&user),
            "displayName": user.display_name,
        }))
        .into_response(),
        Ok(None) => refusal(
            StatusCode::BAD_REQUEST,
            "the sign-in link is not valid: it works once, for 24 hours, and not for a deactivated account",
        ),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `POST /api/auth/link`: signs the browser in with a one-time
/// sign-in link from `rhizome users`, ending the session it had, and answers
/// like `GET /api/me`. 400 when the link is unknown, used, expired or its
/// account is deactivated.
pub(crate) async fn use_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<UseLinkRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    match accounts.use_sign_in_link(request.token.trim()).await {
        Ok(Some(user)) => {
            sign_in(
                &state,
                &accounts,
                &headers,
                user,
                (StatusCode::OK, SignInMethod::SignInLink),
            )
            .await
        }
        Ok(None) => refusal(
            StatusCode::BAD_REQUEST,
            "the sign-in link is not valid: it works once, for 24 hours, and not for a deactivated account",
        ),
        Err(err) => account_error_response(&err),
    }
}

/// Body of `POST /api/setup`.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupRequest {
    /// The token from the setup link the server printed.
    token: String,
    /// The first admin's handle.
    handle: String,
    /// The first admin's display name.
    display_name: String,
}

/// Handles `POST /api/setup`: uses the one-time setup link to create the
/// first admin account and signs the browser in as it (answering 201 like
/// `GET /api/me`). 403 when the link is wrong or used up, or an admin
/// already exists.
pub(crate) async fn setup(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<SetupRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    match accounts
        .claim_setup(
            request.token.trim(),
            request.handle.trim(),
            &request.display_name,
        )
        .await
    {
        Ok(user) => {
            tracing::info!(handle = %user.handle, "created the first admin account");
            sign_in(
                &state,
                &accounts,
                &headers,
                user,
                (StatusCode::CREATED, SignInMethod::Setup),
            )
            .await
        }
        Err(err @ SetupError::InvalidLink) => refusal(StatusCode::FORBIDDEN, err.to_string()),
        Err(SetupError::Account(err)) => account_error_response(&err),
    }
}

/// Starts a session for `user`, ending the one the request's cookie named,
/// and answers `status` like `GET /api/me` with the new cookie.
async fn sign_in(
    state: &AppState,
    accounts: &Accounts,
    headers: &HeaderMap,
    user: User,
    (status, method): (StatusCode, SignInMethod),
) -> Response {
    if let Some(old) = sessions::session_token(headers)
        && let Err(err) = accounts.end_session(&old).await
    {
        return account_error_response(&err);
    }
    state.hub.sessions_changed();
    match accounts.start_session(&user, method).await {
        Ok(new) => with_cookie(
            (
                status,
                Json(json!({
                    "user": user_json(&user),
                    "displayName": user.display_name,
                })),
            )
                .into_response(),
            sessions::session_cookie(&new.token, headers),
        ),
        Err(err) => account_error_response(&err),
    }
}

/// `response` with `cookie` set, if any.
fn with_cookie(mut response: Response, cookie: Option<header::HeaderValue>) -> Response {
    if let Some(cookie) = cookie {
        response.headers_mut().append(header::SET_COOKIE, cookie);
    }
    response
}

/// The caller's account when it is an admin's; 403 otherwise.
pub(crate) fn admin(caller: Option<&Caller>) -> Result<&User, Refusal> {
    let user = signed_in(caller)?;
    if user.is_admin {
        Ok(user)
    } else {
        Err(Refusal {
            status: StatusCode::FORBIDDEN,
            message: "only admins can do this",
        })
    }
}

/// Handles `GET /api/admin/users`: every account, by handle. Admins only.
pub(crate) async fn list_users(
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
    match accounts.users().await {
        Ok(users) => Json(json!({
            "users": users.iter().map(user_json).collect::<Vec<_>>(),
        }))
        .into_response(),
        Err(err) => account_error_response(&err),
    }
}

/// Body of `PATCH /api/admin/users/{handle}`.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct UpdateUserRequest {
    /// `false` deactivates the account, `true` reactivates it.
    active: bool,
}

/// Handles `PATCH /api/admin/users/{handle}`: deactivates or reactivates an
/// account. Deactivating ends its sessions and revokes its access tokens at
/// once. Admins only, and not on their own account.
pub(crate) async fn update_user(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
    Path(handle): Path<String>,
    payload: Result<Json<UpdateUserRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let caller = caller.map(|Extension(caller)| caller);
    let Some(caller) = caller else {
        return refusal(
            StatusCode::UNAUTHORIZED,
            "this needs an account: sign in first",
        );
    };
    let me = match admin(Some(&caller)) {
        Ok(me) => me,
        Err(refused) => return refused.into_response(),
    };
    if me.handle == handle && !request.active {
        return refusal(
            StatusCode::BAD_REQUEST,
            "you cannot deactivate your own account",
        );
    }
    match accounts
        .set_active(&handle, request.active, &caller.origin())
        .await
    {
        Ok(user) => {
            state.hub.sessions_changed();
            tracing::info!(
                handle = %user.handle,
                by = %me.handle,
                active = request.active,
                "changed whether an account is active"
            );
            Json(user_json(&user)).into_response()
        }
        Err(err) => account_error_response(&err),
    }
}
