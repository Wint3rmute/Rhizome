//! The group and handle routes of the HTTP API (proposal 0007, task
//! 0007.4): creating groups, their members and settings, and looking up the
//! users and groups behind handles, for namespace pages and member pickers.
//!
//! A group is a namespace several people share. Its owners manage its
//! members and settings and own its projects; its members get the group's
//! default role (Editor or Viewer) on them. Anyone signed in may create a
//! group and becomes its first owner; like every mutating request, creating
//! one makes a guest account for a visitor without one.
//!
//! Only database mode has groups; folder mode answers these routes with
//! 404. The routes are registered in [`crate::server`], behind the session
//! layer ([`crate::sessions::layer`]).

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use serde_json::{Value, json};

use crate::access::{GroupRole, Role};
use crate::account_api::{account_error_response, accounts_of, signed_in, user_json};
use crate::accounts::{AccountError, Accounts, Group, GroupMember, Namespace, User};
use crate::server::{AppState, error_response, json_body, manage_error_response, message_response};
use crate::sessions::Caller;

/// Most handles one search answers with.
const SEARCH_LIMIT: u32 = 10;

/// A group as the API shows it, with the caller's role in it (`null` when
/// they are not in it).
fn group_json(group: &Group, your_role: Option<GroupRole>) -> Value {
    json!({
        "kind": "group",
        "handle": group.handle,
        "displayName": group.display_name,
        "defaultRole": group.default_role.as_str(),
        "createdAt": group.created_at,
        "yourRole": your_role.map(GroupRole::as_str),
    })
}

/// A person in a group as the API shows them.
fn group_member_json(member: &GroupMember) -> Value {
    json!({
        "user": user_json(&member.user),
        "role": member.role.as_str(),
    })
}

/// What a handle names, as the API shows it: `kind` (`user` or `group`),
/// `handle` and `displayName`, plus `deactivated` for a user.
fn namespace_json(namespace: &Namespace) -> Value {
    match namespace {
        Namespace::User(user) => json!({
            "kind": "user",
            "handle": user.handle,
            "displayName": user.display_name,
            "deactivated": !user.is_active(),
        }),
        Namespace::Group(group) => json!({
            "kind": "group",
            "handle": group.handle,
            "displayName": group.display_name,
            "deactivated": false,
        }),
    }
}

/// Why a group request is refused before it changes anything.
#[derive(Debug)]
enum Refused {
    /// A status and a message, answered as `{ message }`.
    Message(StatusCode, String),
    /// An account lookup failed.
    Account(AccountError),
}

impl IntoResponse for Refused {
    fn into_response(self) -> Response {
        match self {
            Self::Message(status, message) => message_response(status, message),
            Self::Account(err) => account_error_response(&err),
        }
    }
}

impl From<AccountError> for Refused {
    fn from(err: AccountError) -> Self {
        Self::Account(err)
    }
}

/// The group with `handle`; 404 when there is none.
async fn find_group(accounts: &Accounts, handle: &str) -> Result<Group, Refused> {
    accounts.group(handle).await?.ok_or_else(|| {
        Refused::Message(
            StatusCode::NOT_FOUND,
            format!("no group has the username `{handle}`"),
        )
    })
}

/// `user`'s role in `group`, if they are signed in and in it.
async fn role_in(
    accounts: &Accounts,
    group: &Group,
    user: Option<&User>,
) -> Result<Option<GroupRole>, AccountError> {
    let Some(user) = user else {
        return Ok(None);
    };
    accounts.group_role(group, user.id).await
}

/// The caller's account when they own `group`: 401 without an account, 403
/// for anyone else.
async fn group_owner<'caller>(
    accounts: &Accounts,
    group: &Group,
    caller: &'caller Caller,
) -> Result<&'caller User, Refused> {
    let user = signed_in(Some(caller))
        .map_err(|refusal| Refused::Message(refusal.status, refusal.message.to_owned()))?;
    match role_in(accounts, group, Some(user)).await? {
        Some(GroupRole::Owner) => Ok(user),
        _ => Err(Refused::Message(
            StatusCode::FORBIDDEN,
            format!("only the owners of `{}` can do this", group.handle),
        )),
    }
}

/// Handles `GET /api/groups`: the caller's groups, by handle, each with
/// their role in it. Empty without an account.
pub(crate) async fn my_groups(
    State(state): State<AppState>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    let Some(user) = caller.as_ref().and_then(Caller::user) else {
        return Json(json!({ "groups": [] })).into_response();
    };
    match accounts.groups_of(user.id).await {
        Ok(groups) => {
            let groups: Vec<Value> = groups
                .iter()
                .map(|(group, role)| group_json(group, Some(*role)))
                .collect();
            Json(json!({ "groups": groups })).into_response()
        }
        Err(err) => account_error_response(&err),
    }
}

/// Body of `POST /api/groups`.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreateGroupRequest {
    /// The group's handle: its namespace, `/projects/<handle>`.
    handle: String,
    /// The name shown; the username when absent.
    display_name: Option<String>,
}

/// Handles `POST /api/groups`: creates a group owned by the caller and
/// answers 201 with it. The handle must be free for users and groups alike.
pub(crate) async fn create_group(
    State(state): State<AppState>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<CreateGroupRequest>, JsonRejection>,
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
    let name = request.display_name.as_deref().unwrap_or(&request.handle);
    match accounts
        .create_group(user, &request.handle, name, &caller.origin())
        .await
    {
        Ok(group) => (
            StatusCode::CREATED,
            Json(group_json(&group, Some(GroupRole::Owner))),
        )
            .into_response(),
        Err(err) => account_error_response(&err),
    }
}

/// Handles `GET /api/groups/{handle}`: the group, the caller's role in it
/// and, for its members, who else is in it (owners first).
pub(crate) async fn group(
    State(state): State<AppState>,
    Path(handle): Path<String>,
    caller: Option<Extension<Caller>>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let caller = caller.map(|Extension(caller)| caller);
    let user = caller.as_ref().and_then(Caller::user);
    let group = match find_group(&accounts, &handle).await {
        Ok(group) => group,
        Err(refused) => return refused.into_response(),
    };
    let role = match role_in(&accounts, &group, user).await {
        Ok(role) => role,
        Err(err) => return account_error_response(&err),
    };
    let mut body = group_json(&group, role);
    // Who is in a group is for its members (and admins) to see.
    if role.is_some() || user.is_some_and(|user| user.is_admin) {
        match accounts.group_members(&group).await {
            Ok(members) => {
                let members: Vec<Value> = members.iter().map(group_member_json).collect();
                if let Some(object) = body.as_object_mut() {
                    object.insert("members".to_owned(), Value::Array(members));
                }
            }
            Err(err) => return account_error_response(&err),
        }
    }
    Json(body).into_response()
}

/// Body of `PATCH /api/groups/{handle}`.
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateGroupRequest {
    /// The new name shown, if it changes.
    display_name: Option<String>,
    /// The role members get on the group's projects: `editor` or `viewer`.
    default_role: Option<String>,
    /// The new handle, if it changes. Every project in the group's
    /// namespace moves along, and their old addresses redirect.
    handle: Option<String>,
}

/// Handles `PATCH /api/groups/{handle}`: changes the group's name, its
/// members' default role or its handle, and answers with the group. Only
/// its owners can.
pub(crate) async fn update_group(
    State(state): State<AppState>,
    Path(handle): Path<String>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<UpdateGroupRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let group = match find_group(&accounts, &handle).await {
        Ok(group) => group,
        Err(refused) => return refused.into_response(),
    };
    if let Err(refused) = group_owner(&accounts, &group, &caller).await {
        return refused.into_response();
    }
    let default_role = match request.default_role.as_deref().map(Role::parse) {
        Some(None | Some(Role::Owner)) => {
            return message_response(
                StatusCode::BAD_REQUEST,
                "a group's default role must be `viewer` or `editor`",
            );
        }
        Some(Some(role)) => Some(role),
        None => None,
    };
    let mut group = match accounts
        .update_group(
            &group,
            request.display_name.as_deref(),
            default_role,
            &caller.origin(),
        )
        .await
    {
        Ok(group) => group,
        Err(err) => return account_error_response(&err),
    };
    if default_role.is_some() {
        state.hub.access_changed();
    }
    if let Some(new) = request.handle.filter(|new| *new != group.handle) {
        if let Err(err) = state
            .store
            .rename_namespace(&group.handle, &new, &caller.holder())
            .await
        {
            return manage_error_response(err);
        }
        group.handle = new;
    }
    Json(group_json(&group, Some(GroupRole::Owner))).into_response()
}

/// Body of `PUT /api/groups/{handle}/members`.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct GroupMemberRequest {
    /// The person to add or change.
    handle: String,
    /// `owner` or `member`.
    role: String,
}

/// Handles `PUT /api/groups/{handle}/members`: adds a person to the group
/// or changes their role, and answers with the members. Only its owners
/// can, and the last owner stays one (409).
pub(crate) async fn set_group_member(
    State(state): State<AppState>,
    Path(handle): Path<String>,
    Extension(caller): Extension<Caller>,
    payload: Result<Json<GroupMemberRequest>, JsonRejection>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let request = match json_body(payload) {
        Ok(request) => request,
        Err((status, message)) => return error_response(status, message),
    };
    let Some(role) = GroupRole::parse(&request.role) else {
        return message_response(
            StatusCode::BAD_REQUEST,
            "a group role must be `owner` or `member`",
        );
    };
    let group = match find_group(&accounts, &handle).await {
        Ok(group) => group,
        Err(refused) => return refused.into_response(),
    };
    if let Err(refused) = group_owner(&accounts, &group, &caller).await {
        return refused.into_response();
    }
    let user = match accounts.user_by_handle(&request.handle).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            return message_response(
                StatusCode::NOT_FOUND,
                format!("no account has the username `{}`", request.handle),
            );
        }
        Err(err) => return account_error_response(&err),
    };
    if let Err(err) = accounts
        .set_group_member(&group, &user, role, &caller.origin())
        .await
    {
        return account_error_response(&err);
    }
    state.hub.access_changed();
    members_response(&accounts, &group).await
}

/// The members of `group`: `{ members }`, owners first.
async fn members_response(accounts: &Accounts, group: &Group) -> Response {
    match accounts.group_members(group).await {
        Ok(members) => {
            let members: Vec<Value> = members.iter().map(group_member_json).collect();
            Json(json!({ "members": members })).into_response()
        }
        Err(err) => account_error_response(&err),
    }
}

/// Handles `DELETE /api/groups/{handle}/members/{user}`: takes a person out
/// of the group. Its owners can take anyone out, and members can leave; the
/// last owner stays (409). 404 when the person is not in the group.
pub(crate) async fn remove_group_member(
    State(state): State<AppState>,
    Path((handle, member)): Path<(String, String)>,
    Extension(caller): Extension<Caller>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    let group = match find_group(&accounts, &handle).await {
        Ok(group) => group,
        Err(refused) => return refused.into_response(),
    };
    let leaving = caller.user().is_some_and(|user| user.handle == member);
    if !leaving && let Err(refused) = group_owner(&accounts, &group, &caller).await {
        return refused.into_response();
    }
    let user = match accounts.user_by_handle(&member).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            return message_response(
                StatusCode::NOT_FOUND,
                format!("no account has the username `{member}`"),
            );
        }
        Err(err) => return account_error_response(&err),
    };
    match accounts
        .remove_group_member(&group, &user, &caller.origin())
        .await
    {
        Ok(true) => {
            state.hub.access_changed();
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(false) => message_response(
            StatusCode::NOT_FOUND,
            format!("`{member}` is not in `{}`", group.handle),
        ),
        Err(err) => account_error_response(&err),
    }
}

/// Query of `GET /api/handles`.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct SearchQuery {
    /// What handles or names start with.
    #[serde(default)]
    q: String,
}

/// Handles `GET /api/handles?q=`: up to ten users and groups whose handle or
/// name starts with `q`, by handle, for member pickers. Deactivated
/// accounts are left out.
pub(crate) async fn search_handles(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    if query.q.trim().is_empty() {
        return Json(json!({ "handles": [] })).into_response();
    }
    match accounts.search_handles(&query.q, SEARCH_LIMIT).await {
        Ok(found) => {
            let handles: Vec<Value> = found.iter().map(namespace_json).collect();
            Json(json!({ "handles": handles })).into_response()
        }
        Err(err) => account_error_response(&err),
    }
}

/// Handles `GET /api/handles/{handle}`: the user or group behind a handle,
/// for its namespace page (`/projects/<handle>`). 404 when there is none.
pub(crate) async fn handle(State(state): State<AppState>, Path(handle): Path<String>) -> Response {
    let accounts = match accounts_of(&state) {
        Ok(accounts) => accounts,
        Err(refused) => return refused.into_response(),
    };
    match accounts.namespace(&handle).await {
        Ok(Some(namespace)) => Json(namespace_json(&namespace)).into_response(),
        Ok(None) => message_response(
            StatusCode::NOT_FOUND,
            format!("no user or group has the username `{handle}`"),
        ),
        Err(err) => account_error_response(&err),
    }
}
