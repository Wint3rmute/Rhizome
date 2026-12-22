//! Accounts, sessions and access tokens for database mode (proposal 0007,
//! task 0007.3).
//!
//! Every person who changes something has an account. A visitor without a
//! session silently gets a guest account the first time they edit or create
//! something (see [`crate::sessions`]); guests are real accounts that own
//! their projects. Other accounts come from the one-time setup link, which
//! makes the first admin, and from `rhizome users add`.
//!
//! Sessions live in the database behind the `rhizome_session` cookie, which
//! holds a random token; only its SHA-256 is stored. A session expires
//! [`SESSION_IDLE_TIMEOUT`](crate::sessions::SESSION_IDLE_TIMEOUT) after its
//! last use. Personal access tokens (`rhz_pat_…`) are for MCP clients and
//! scripts, and are stored the same way.
//!
//! A deactivated account cannot sign in: its sessions, access tokens and
//! sign-in links stop working at once. Nothing is erased, and an admin can
//! reactivate it.
//!
//! Groups (task 0007.4) share the namespace of handles with users: a handle
//! names one user or one group. A group has owners, who manage it and own
//! its projects, and members, who get the group's default role on them.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use sha2::{Digest as _, Sha256};
use sqlx::SqlitePool;

use crate::access::{AccessContext, GroupRole, Person, Role};
use crate::events::{self, Event, EventRecord, Kind, Origin, Page, Via};
use crate::sessions::{SESSION_IDLE_TIMEOUT, random_hex};
use crate::settings::{self, InstanceSettings, SettingsChange};
use crate::storage;

/// Handles nobody can take, because they collide with routes or modes:
/// `local` is the namespace of folder mode, the others are pages.
pub const RESERVED_HANDLES: [&str; 4] = ["local", "new", "settings", "admin"];

/// Longest handle, in characters.
pub const MAX_HANDLE_CHARS: usize = 39;

/// Longest display name or token name kept, in characters.
pub const MAX_NAME_CHARS: usize = 100;

/// Every personal access token starts with this.
pub const TOKEN_PREFIX: &str = "rhz_pat_";

/// How long a sign-in link made by `rhizome users` works.
pub const SIGN_IN_LINK_LIFETIME: Duration = Duration::from_hours(24);

/// A session's or token's last use is written at most this often, so
/// polling does not turn every read into a write.
const TOUCH_INTERVAL: Duration = Duration::from_secs(60);

/// Random bytes in a session token, an access token or a link (64 hex
/// characters).
const SECRET_BYTES: usize = 32;

/// Random bytes in a session's public id (16 hex characters).
const PUBLIC_ID_BYTES: usize = 8;

/// Random bytes in a guest's handle suffix (`guest-` and 8 hex characters).
const GUEST_SUFFIX_BYTES: usize = 4;

/// How often a guest handle is drawn again when the drawn one is taken.
const GUEST_HANDLE_ATTEMPTS: usize = 8;

/// An account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct User {
    /// The row id other tables point at; never shown in URLs.
    pub id: i64,
    /// Used in URLs and for mentions.
    pub handle: String,
    /// The name shown to everyone.
    pub display_name: String,
    /// An optional email address.
    pub email: Option<String>,
    /// Whether the account is an instance admin.
    pub is_admin: bool,
    /// Whether the account was created silently for a visitor.
    pub is_guest: bool,
    /// When the account was created, RFC 3339.
    pub created_at: String,
    /// When the account was deactivated, if it is.
    pub deactivated_at: Option<String>,
}

impl User {
    /// Whether the account can sign in and act.
    #[must_use]
    pub const fn is_active(&self) -> bool {
        self.deactivated_at.is_none()
    }
}

/// A group: a namespace several people share. Groups do not nest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    /// The row id other tables point at; never shown in URLs.
    pub id: i64,
    /// Used in URLs, like a user's handle.
    pub handle: String,
    /// The name shown to everyone.
    pub display_name: String,
    /// The role members get on the group's projects: Editor or Viewer.
    pub default_role: Role,
    /// When the group was created, RFC 3339.
    pub created_at: String,
}

/// A person in a group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupMember {
    /// The person.
    pub user: User,
    /// Their role in the group.
    pub role: GroupRole,
}

/// What a handle names: a user or a group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Namespace {
    /// A person's namespace.
    User(User),
    /// A group's namespace.
    Group(Group),
}

impl Namespace {
    /// The handle.
    #[must_use]
    pub fn handle(&self) -> &str {
        match self {
            Self::User(user) => &user.handle,
            Self::Group(group) => &group.handle,
        }
    }

    /// The name shown.
    #[must_use]
    pub fn display_name(&self) -> &str {
        match self {
            Self::User(user) => &user.display_name,
            Self::Group(group) => &group.display_name,
        }
    }
}

/// Who acts behind a lock holder in database mode: the account, and the
/// session or access token the request came through. Saves record it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actor {
    /// The account's row id.
    pub user_id: i64,
    /// The account's handle, which is also its namespace.
    pub handle: String,
    /// The browser session, for web requests.
    pub session_id: Option<i64>,
    /// The access token, for MCP requests.
    pub token_id: Option<i64>,
    /// The MCP client's name from `initialize`, for MCP requests.
    pub client: Option<String>,
}

/// How someone signs in, as the audit trail records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignInMethod {
    /// A visitor's first change made them a guest account.
    Guest,
    /// A one-time sign-in link from `rhizome users`.
    SignInLink,
    /// The one-time setup link that makes the first admin.
    Setup,
    /// A personal access token (MCP).
    Token,
}

impl SignInMethod {
    /// The name the trail stores.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Guest => "guest",
            Self::SignInLink => "sign-in-link",
            Self::Setup => "setup",
            Self::Token => "token",
        }
    }
}

/// `user` acting through the browser session with row id `session_id`.
#[must_use]
pub fn actor_of(user: &User, session_id: Option<i64>) -> Actor {
    Actor {
        user_id: user.id,
        handle: user.handle.clone(),
        session_id,
        token_id: None,
        client: None,
    }
}

/// A signed-in browser session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    /// The row id revisions point at.
    pub id: i64,
    /// Not a secret: lock holders are built from it.
    pub public_id: String,
    /// Whose session it is.
    pub user: User,
    /// Whether this use moved the session's expiry, so the cookie should be
    /// sent again with the new lifetime.
    pub renewed: bool,
}

/// A session just started: the token to put in the cookie, and the session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSession {
    /// The cookie's token. Only its hash is stored.
    pub token: String,
    /// The session.
    pub session: Session,
}

/// What an access token may do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// Read what the owner can read.
    Read,
    /// Also edit what the owner can edit.
    Write,
}

impl Scope {
    /// The scope as the API and the database spell it.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Read => "read",
            Self::Write => "write",
        }
    }

    /// Parses `read` or `write`.
    #[must_use]
    pub fn parse(scope: &str) -> Option<Self> {
        match scope {
            "read" => Some(Self::Read),
            "write" => Some(Self::Write),
            _ => None,
        }
    }
}

/// A personal access token, without its secret.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessToken {
    /// The row id the API names it by.
    pub id: i64,
    /// What its owner called it.
    pub name: String,
    /// What it may do.
    pub scope: Scope,
    /// When it was created, RFC 3339.
    pub created_at: String,
    /// When it was last used, to the minute.
    pub last_used_at: Option<String>,
    /// When it stops working, if ever.
    pub expires_at: Option<String>,
}

/// An access token in use, with its owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenUse {
    /// The token.
    pub token: AccessToken,
    /// Its owner.
    pub user: User,
}

/// Why an account operation failed.
#[derive(Debug, thiserror::Error)]
pub enum AccountError {
    /// The handle is not lowercase letters and digits in runs joined by
    /// single hyphens, or too long.
    #[error(
        "`{0}` is not a valid username: use up to 39 lowercase letters and digits, in runs joined by single hyphens"
    )]
    InvalidHandle(String),
    /// The handle collides with a route or a mode.
    #[error("the username `{0}` is reserved")]
    Reserved(String),
    /// Another account has the username.
    #[error("the username `{0}` is taken")]
    Taken(String),
    /// A display name or token name was blank.
    #[error("the name must not be blank")]
    BlankName,
    /// No account has the username.
    #[error("no account has the username `{0}`")]
    UnknownUser(String),
    /// No group has the username.
    #[error("no group has the username `{0}`")]
    UnknownGroup(String),
    /// Neither a user nor a group has the username.
    #[error("no user or group has the username `{0}`")]
    UnknownHandle(String),
    /// The change would leave a group without an owner.
    #[error("a group needs at least one owner: make someone else an owner first")]
    LastOwner,
    /// Only instance admins create groups.
    #[error("only admins can create groups")]
    AdminsOnly,
    /// A group's default role must be `viewer` or `editor`.
    #[error("a group's default role must be `viewer` or `editor`")]
    InvalidDefaultRole,
    /// The database failed.
    #[error(transparent)]
    Database(#[from] sqlx::Error),
    /// The system has no randomness to give, so no secret can be made.
    #[error("cannot make a secret token: {0}")]
    Random(#[from] getrandom::Error),
}

/// Why claiming the first admin failed.
#[derive(Debug, thiserror::Error)]
pub enum SetupError {
    /// The setup link is wrong or used up, or an admin already exists.
    #[error("the setup link is not valid: it works once, and only while the instance has no admin")]
    InvalidLink,
    /// The account could not be made.
    #[error(transparent)]
    Account(#[from] AccountError),
}

/// One row of `users`, as the queries read it.
#[derive(Debug)]
struct UserRow {
    /// See [`User::id`].
    id: i64,
    /// See [`User::handle`].
    handle: String,
    /// See [`User::display_name`].
    display_name: String,
    /// See [`User::email`].
    email: Option<String>,
    /// See [`User::is_admin`].
    is_admin: bool,
    /// See [`User::is_guest`].
    is_guest: bool,
    /// See [`User::created_at`].
    created_at: String,
    /// See [`User::deactivated_at`].
    deactivated_at: Option<String>,
}

impl From<UserRow> for User {
    fn from(row: UserRow) -> Self {
        Self {
            id: row.id,
            handle: row.handle,
            display_name: row.display_name,
            email: row.email,
            is_admin: row.is_admin,
            is_guest: row.is_guest,
            created_at: row.created_at,
            deactivated_at: row.deactivated_at,
        }
    }
}

/// One row of `access_tokens`, as the queries read it.
#[derive(Debug)]
struct TokenRow {
    /// See [`AccessToken::id`].
    id: i64,
    /// See [`AccessToken::name`].
    name: String,
    /// See [`AccessToken::scope`].
    scope: String,
    /// See [`AccessToken::created_at`].
    created_at: String,
    /// See [`AccessToken::last_used_at`].
    last_used_at: Option<String>,
    /// See [`AccessToken::expires_at`].
    expires_at: Option<String>,
}

impl TokenRow {
    /// The token, reading an unknown scope as `read`, the narrower one.
    fn token(self) -> AccessToken {
        AccessToken {
            id: self.id,
            name: self.name,
            scope: Scope::parse(&self.scope).unwrap_or(Scope::Read),
            created_at: self.created_at,
            last_used_at: self.last_used_at,
            expires_at: self.expires_at,
        }
    }
}

/// `time` as RFC 3339 with milliseconds, the way every table stores times.
#[must_use]
pub fn stamp(time: SystemTime) -> String {
    storage::format_rfc3339_millis(storage::millis_since_epoch(time))
}

/// `time` plus `delta`, or `time` itself on overflow.
fn after(time: SystemTime, delta: Duration) -> SystemTime {
    time.checked_add(delta).unwrap_or(time)
}

/// `time` minus `delta`, or the epoch on underflow.
fn before(time: SystemTime, delta: Duration) -> SystemTime {
    time.checked_sub(delta).unwrap_or(SystemTime::UNIX_EPOCH)
}

/// The hex SHA-256 of a secret: what the database keeps instead of it.
#[must_use]
pub fn hash_secret(secret: &str) -> String {
    use std::fmt::Write as _;
    Sha256::digest(secret.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut hex, byte| {
            // Writing into a String cannot fail.
            let _ = write!(hex, "{byte:02x}");
            hex
        })
}

/// Checks a handle someone chose.
///
/// # Errors
///
/// Returns [`AccountError::InvalidHandle`] or [`AccountError::Reserved`].
pub fn check_handle(handle: &str) -> Result<(), AccountError> {
    if !storage::is_address(handle) || handle.chars().count() > MAX_HANDLE_CHARS {
        return Err(AccountError::InvalidHandle(handle.to_owned()));
    }
    if RESERVED_HANDLES.contains(&handle) {
        return Err(AccountError::Reserved(handle.to_owned()));
    }
    Ok(())
}

/// A display name or token name: trimmed and cut to [`MAX_NAME_CHARS`].
///
/// # Errors
///
/// Returns [`AccountError::BlankName`] when nothing is left.
pub fn clean_name(name: &str) -> Result<String, AccountError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AccountError::BlankName);
    }
    Ok(trimmed.chars().take(MAX_NAME_CHARS).collect())
}

/// Whether `err` says a handle is taken: a `UNIQUE` violation, or the
/// trigger that keeps users' and groups' handles apart (migration 0003).
pub(crate) fn is_unique_violation(err: &sqlx::Error) -> bool {
    err.as_database_error()
        .is_some_and(|err| err.is_unique_violation() || err.message().contains(HANDLE_TAKEN))
}

/// The message of the triggers that keep users' and groups' handles apart.
const HANDLE_TAKEN: &str = "handle taken";

/// Refuses, inside `tx`, a change that would leave group `group_id` without
/// an owner: demoting or removing `user_id` when they are its only owner.
async fn refuse_last_owner(
    tx: &mut sqlx::SqliteConnection,
    group_id: i64,
    user_id: i64,
) -> Result<(), AccountError> {
    let owners = sqlx::query!(
        "SELECT user_id FROM group_members WHERE group_id = ? AND role = 'owner'",
        group_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    if owners.len() == 1 && owners.iter().all(|owner| owner.user_id == user_id) {
        return Err(AccountError::LastOwner);
    }
    Ok(())
}

/// One row of `groups`, as the queries read it.
#[derive(Debug)]
struct GroupRow {
    /// See [`Group::id`].
    id: i64,
    /// See [`Group::handle`].
    handle: String,
    /// See [`Group::display_name`].
    display_name: String,
    /// See [`Group::default_role`].
    default_role: String,
    /// See [`Group::created_at`].
    created_at: String,
}

impl From<GroupRow> for Group {
    fn from(row: GroupRow) -> Self {
        Self {
            id: row.id,
            handle: row.handle,
            display_name: row.display_name,
            // The schema allows only `viewer` and `editor`.
            default_role: Role::parse(&row.default_role).unwrap_or(Role::Viewer),
            created_at: row.created_at,
        }
    }
}

/// Accounts, sessions, access tokens and sign-in links in the database, plus
/// the setup link while the instance has no admin.
#[derive(Debug, Clone)]
pub struct Accounts {
    /// The database.
    pool: SqlitePool,
    /// The hash of the one-time setup link's token, while one is out. Kept in
    /// memory only: a restart prints a new link.
    setup: Arc<Mutex<Option<String>>>,
}

impl Accounts {
    /// Accounts in `pool`, whose schema is current (see [`crate::db`]).
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self {
            pool,
            setup: Arc::new(Mutex::new(None)),
        }
    }

    // ── Users ───────────────────────────────────────────────────────────

    /// The account with `handle`, deactivated or not.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn user_by_handle(&self, handle: &str) -> Result<Option<User>, AccountError> {
        let row = sqlx::query_as!(
            UserRow,
            r#"SELECT id, handle, display_name, email, is_admin AS "is_admin: bool",
                      is_guest AS "is_guest: bool", created_at, deactivated_at
               FROM users WHERE handle = ?"#,
            handle,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(User::from))
    }

    /// The account with row id `id`.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn user(&self, id: i64) -> Result<Option<User>, AccountError> {
        let row = sqlx::query_as!(
            UserRow,
            r#"SELECT id, handle, display_name, email, is_admin AS "is_admin: bool",
                      is_guest AS "is_guest: bool", created_at, deactivated_at
               FROM users WHERE id = ?"#,
            id,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(User::from))
    }

    /// Every account, by handle.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn users(&self) -> Result<Vec<User>, AccountError> {
        let rows = sqlx::query_as!(
            UserRow,
            r#"SELECT id, handle, display_name, email, is_admin AS "is_admin: bool",
                      is_guest AS "is_guest: bool", created_at, deactivated_at
               FROM users ORDER BY handle"#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(User::from).collect())
    }

    /// Creates an account with a chosen handle.
    ///
    /// # Errors
    ///
    /// Returns an error for an unusable or taken handle, a blank display name
    /// or a database failure.
    pub async fn create_user(
        &self,
        handle: &str,
        display_name: &str,
        is_admin: bool,
        by: &Origin,
    ) -> Result<User, AccountError> {
        check_handle(handle)?;
        let display_name = clean_name(display_name)?;
        self.insert_user(handle, &display_name, is_admin, false, Some(by))
            .await
    }

    /// Creates a guest account for a visitor, named `display_name` (the name
    /// the browser chose) or else after its handle, `guest-` and 8 random
    /// hex characters.
    ///
    /// # Errors
    ///
    /// Returns an error when the database or the random generator fails.
    pub async fn create_guest(&self, display_name: Option<&str>) -> Result<User, AccountError> {
        let mut attempts = 0;
        loop {
            let handle = format!("guest-{}", random_hex(GUEST_SUFFIX_BYTES)?);
            let name = display_name
                .and_then(|name| clean_name(name).ok())
                .unwrap_or_else(|| handle.clone());
            match self.insert_user(&handle, &name, false, true, None).await {
                Err(AccountError::Taken(_)) if attempts < GUEST_HANDLE_ATTEMPTS => {
                    attempts = attempts.saturating_add(1);
                }
                result => return result,
            }
        }
    }

    /// Inserts an account whose handle and name are already checked, made
    /// `by` someone or, when `None`, by the person it is for, on the web.
    async fn insert_user(
        &self,
        handle: &str,
        display_name: &str,
        is_admin: bool,
        is_guest: bool,
        by: Option<&Origin>,
    ) -> Result<User, AccountError> {
        let now = stamp(SystemTime::now());
        let mut tx = self.pool.begin().await?;
        let inserted = sqlx::query_as!(
            UserRow,
            r#"INSERT INTO users (handle, display_name, is_admin, is_guest, created_at)
               VALUES (?, ?, ?, ?, ?)
               RETURNING id, handle, display_name, email, is_admin AS "is_admin: bool",
                         is_guest AS "is_guest: bool", created_at, deactivated_at"#,
            handle,
            display_name,
            is_admin,
            is_guest,
            now,
        )
        .fetch_one(&mut *tx)
        .await;
        let user = match inserted {
            Ok(row) => User::from(row),
            Err(err) if is_unique_violation(&err) => {
                return Err(AccountError::Taken(handle.to_owned()));
            }
            Err(err) => return Err(err.into()),
        };
        let origin = by
            .cloned()
            .unwrap_or_else(|| Origin::web(Some(actor_of(&user, None))));
        let event = Event::new(Kind::UserCreated)
            .with("user", user.handle.clone())
            .with("admin", user.is_admin)
            .with("guest", user.is_guest);
        events::record(&mut tx, &origin, event).await?;
        tx.commit().await?;
        Ok(user)
    }

    /// Renames the account with row id `id`.
    ///
    /// # Errors
    ///
    /// Returns an error for a blank name, an unknown account or a database
    /// failure.
    pub async fn rename(
        &self,
        id: i64,
        display_name: &str,
        by: &Origin,
    ) -> Result<User, AccountError> {
        let display_name = clean_name(display_name)?;
        let mut tx = self.pool.begin().await?;
        let user = sqlx::query_as!(
            UserRow,
            r#"UPDATE users SET display_name = ? WHERE id = ?
               RETURNING id, handle, display_name, email, is_admin AS "is_admin: bool",
                         is_guest AS "is_guest: bool", created_at, deactivated_at"#,
            display_name,
            id,
        )
        .fetch_optional(&mut *tx)
        .await?
        .map(User::from)
        .ok_or_else(|| AccountError::UnknownUser(id.to_string()))?;
        let event = Event::new(Kind::UserRenamed)
            .with("user", user.handle.clone())
            .with("displayName", user.display_name.clone());
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok(user)
    }

    /// Deactivates (`active` false) or reactivates the account with
    /// `handle`. Deactivating revokes every session, access token and
    /// unused sign-in link of the account, in the same transaction;
    /// reactivating brings none of them back.
    ///
    /// # Errors
    ///
    /// Returns an error for an unknown handle or a database failure.
    pub async fn set_active(
        &self,
        handle: &str,
        active: bool,
        by: &Origin,
    ) -> Result<User, AccountError> {
        let now = stamp(SystemTime::now());
        let mut tx = self.pool.begin().await?;
        let deactivated_at = (!active).then(|| now.clone());
        let row = sqlx::query_as!(
            UserRow,
            r#"UPDATE users
               SET deactivated_at = CASE WHEN ?1 IS NULL THEN NULL ELSE COALESCE(deactivated_at, ?1) END
               WHERE handle = ?2
               RETURNING id, handle, display_name, email, is_admin AS "is_admin: bool",
                         is_guest AS "is_guest: bool", created_at, deactivated_at"#,
            deactivated_at,
            handle,
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AccountError::UnknownUser(handle.to_owned()))?;
        if !active {
            sqlx::query!(
                "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                now,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
            sqlx::query!(
                "UPDATE access_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                now,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
            sqlx::query!(
                "UPDATE sign_in_links SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
                now,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
        }
        let kind = if active {
            Kind::UserReactivated
        } else {
            Kind::UserDeactivated
        };
        events::record(
            &mut tx,
            by,
            Event::new(kind).with("user", row.handle.clone()),
        )
        .await?;
        tx.commit().await?;
        Ok(row.into())
    }

    /// Whether an active admin account exists.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn has_admin(&self) -> Result<bool, AccountError> {
        let admins = sqlx::query_scalar!(
            "SELECT COUNT(*) FROM users WHERE is_admin = 1 AND deactivated_at IS NULL"
        )
        .fetch_one(&self.pool)
        .await?;
        Ok(admins > 0)
    }

    // ── Sessions ────────────────────────────────────────────────────────

    /// Starts a session for `user`.
    ///
    /// # Errors
    ///
    /// Returns an error when the database or the random generator fails.
    pub async fn start_session(
        &self,
        user: &User,
        method: SignInMethod,
    ) -> Result<NewSession, AccountError> {
        self.start_session_at(user, method, SystemTime::now()).await
    }

    /// [`Accounts::start_session`] at `now`.
    async fn start_session_at(
        &self,
        user: &User,
        method: SignInMethod,
        now: SystemTime,
    ) -> Result<NewSession, AccountError> {
        let token = random_hex(SECRET_BYTES)?;
        let public_id = random_hex(PUBLIC_ID_BYTES)?;
        let hash = hash_secret(&token);
        let created = stamp(now);
        let expires = stamp(after(now, SESSION_IDLE_TIMEOUT));
        let mut tx = self.pool.begin().await?;
        let id = sqlx::query_scalar!(
            "INSERT INTO sessions (token_hash, public_id, user_id, created_at, last_seen_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?) RETURNING id AS \"id!\"",
            hash,
            public_id,
            user.id,
            created,
            created,
            expires,
        )
        .fetch_one(&mut *tx)
        .await?;
        let origin = Origin::web(Some(actor_of(user, Some(id))));
        let event = Event::new(Kind::Login).with("method", method.as_str());
        events::record(&mut tx, &origin, event).await?;
        tx.commit().await?;
        Ok(NewSession {
            token,
            session: Session {
                id,
                public_id,
                user: user.clone(),
                renewed: false,
            },
        })
    }

    /// The live session the cookie `token` names: not revoked, not expired,
    /// of an active account. Moves its expiry forward, at most once a
    /// minute.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn session(&self, token: &str) -> Result<Option<Session>, AccountError> {
        self.session_at(token, SystemTime::now()).await
    }

    /// [`Accounts::session`] at `now`.
    async fn session_at(
        &self,
        token: &str,
        now: SystemTime,
    ) -> Result<Option<Session>, AccountError> {
        let hash = hash_secret(token);
        let now_stamp = stamp(now);
        let Some(found) = sqlx::query!(
            r#"SELECT s.id AS session_id, s.public_id, s.last_seen_at,
                      u.id, u.handle, u.display_name, u.email,
                      u.is_admin AS "is_admin: bool", u.is_guest AS "is_guest: bool",
                      u.created_at, u.deactivated_at
               FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
                 AND u.deactivated_at IS NULL"#,
            hash,
            now_stamp,
        )
        .fetch_optional(&self.pool)
        .await?
        else {
            return Ok(None);
        };
        let renewed = found.last_seen_at < stamp(before(now, TOUCH_INTERVAL));
        if renewed {
            let expires = stamp(after(now, SESSION_IDLE_TIMEOUT));
            sqlx::query!(
                "UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?",
                now_stamp,
                expires,
                found.session_id,
            )
            .execute(&self.pool)
            .await?;
        }
        Ok(Some(Session {
            id: found.session_id,
            public_id: found.public_id,
            user: User {
                id: found.id,
                handle: found.handle,
                display_name: found.display_name,
                email: found.email,
                is_admin: found.is_admin,
                is_guest: found.is_guest,
                created_at: found.created_at,
                deactivated_at: found.deactivated_at,
            },
            renewed,
        }))
    }

    /// The account of the live session `session_id` as it is now, or `None`
    /// once the session ended, expired, or its account was deactivated.
    /// Unlike [`Accounts::session`] this does not count as using the session.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub(crate) async fn session_user(&self, session_id: i64) -> Result<Option<User>, AccountError> {
        let now = stamp(SystemTime::now());
        let row = sqlx::query_as!(
            UserRow,
            r#"SELECT u.id, u.handle, u.display_name, u.email,
                      u.is_admin AS "is_admin: bool", u.is_guest AS "is_guest: bool",
                      u.created_at, u.deactivated_at
               FROM sessions s JOIN users u ON u.id = s.user_id
               WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ?
                 AND u.deactivated_at IS NULL"#,
            session_id,
            now,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(User::from))
    }

    /// Ends the session the cookie `token` names (signing out). Unknown or
    /// already ended sessions are left alone.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn end_session(&self, token: &str) -> Result<(), AccountError> {
        let hash = hash_secret(token);
        let now = stamp(SystemTime::now());
        let mut tx = self.pool.begin().await?;
        let ended = sqlx::query!(
            r#"UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL
               RETURNING id AS "id!", user_id"#,
            now,
            hash,
        )
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(ended) = ended {
            let actor = Actor {
                user_id: ended.user_id,
                handle: String::new(),
                session_id: Some(ended.id),
                token_id: None,
                client: None,
            };
            events::record(&mut tx, &Origin::web(Some(actor)), Event::new(Kind::Logout)).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    // ── Access tokens ───────────────────────────────────────────────────

    /// Creates an access token for `user`; returns its secret (shown once,
    /// only its hash is kept) and the token.
    ///
    /// # Errors
    ///
    /// Returns an error for a blank name or when the database or the random
    /// generator fails.
    pub async fn create_token(
        &self,
        user: &User,
        name: &str,
        scope: Scope,
        expires_at: Option<SystemTime>,
        by: &Origin,
    ) -> Result<(String, AccessToken), AccountError> {
        let name = clean_name(name)?;
        let secret = format!("{TOKEN_PREFIX}{}", random_hex(SECRET_BYTES)?);
        let hash = hash_secret(&secret);
        let now = stamp(SystemTime::now());
        let scope_text = scope.as_str();
        let expires = expires_at.map(stamp);
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query_as!(
            TokenRow,
            "INSERT INTO access_tokens (user_id, name, token_hash, scope, created_at, expires_at)
             VALUES (?, ?, ?, ?, ?, ?)
             RETURNING id AS \"id!\", name, scope, created_at, last_used_at, expires_at",
            user.id,
            name,
            hash,
            scope_text,
            now,
            expires,
        )
        .fetch_one(&mut *tx)
        .await?;
        let event = Event::new(Kind::TokenCreated)
            .with("name", row.name.clone())
            .with("scope", scope_text)
            .with("expiresAt", row.expires_at.clone());
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok((secret, row.token()))
    }

    /// `user`'s access tokens that are not revoked, newest first (expired
    /// ones included, so their owner sees why they stopped working).
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn tokens(&self, user: &User) -> Result<Vec<AccessToken>, AccountError> {
        let rows = sqlx::query_as!(
            TokenRow,
            "SELECT id, name, scope, created_at, last_used_at, expires_at FROM access_tokens
             WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC, id DESC",
            user.id,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(TokenRow::token).collect())
    }

    /// Revokes `user`'s access token `id`; `false` when they have no such
    /// live token.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn revoke_token(
        &self,
        user: &User,
        id: i64,
        by: &Origin,
    ) -> Result<bool, AccountError> {
        let now = stamp(SystemTime::now());
        let mut tx = self.pool.begin().await?;
        let revoked = sqlx::query_scalar!(
            "UPDATE access_tokens SET revoked_at = ?
             WHERE id = ? AND user_id = ? AND revoked_at IS NULL
             RETURNING name",
            now,
            id,
            user.id,
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some(name) = revoked else {
            return Ok(false);
        };
        events::record(
            &mut tx,
            by,
            Event::new(Kind::TokenRevoked).with("name", name),
        )
        .await?;
        tx.commit().await?;
        Ok(true)
    }

    /// The live access token `secret` names, with its owner: not revoked,
    /// not expired, of an active account. Records its use, at most once a
    /// minute.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn token(&self, secret: &str) -> Result<Option<TokenUse>, AccountError> {
        self.token_at(secret, SystemTime::now()).await
    }

    /// [`Accounts::token`] at `now`.
    async fn token_at(
        &self,
        secret: &str,
        now: SystemTime,
    ) -> Result<Option<TokenUse>, AccountError> {
        if !secret.starts_with(TOKEN_PREFIX) {
            self.refused(SignInMethod::Token, Via::Mcp).await?;
            return Ok(None);
        }
        let hash = hash_secret(secret);
        let now_stamp = stamp(now);
        let Some(found) = sqlx::query!(
            r#"SELECT t.id AS "token_id!", t.name, t.scope, t.created_at AS token_created_at,
                      t.last_used_at, t.expires_at,
                      u.id, u.handle, u.display_name, u.email,
                      u.is_admin AS "is_admin: bool", u.is_guest AS "is_guest: bool",
                      u.created_at, u.deactivated_at
               FROM access_tokens t JOIN users u ON u.id = t.user_id
               WHERE t.token_hash = ? AND t.revoked_at IS NULL
                 AND (t.expires_at IS NULL OR t.expires_at > ?)
                 AND u.deactivated_at IS NULL"#,
            hash,
            now_stamp,
        )
        .fetch_optional(&self.pool)
        .await?
        else {
            self.refused(SignInMethod::Token, Via::Mcp).await?;
            return Ok(None);
        };
        let stale = found
            .last_used_at
            .as_ref()
            .is_none_or(|used| *used < stamp(before(now, TOUCH_INTERVAL)));
        let last_used_at = if stale {
            sqlx::query!(
                "UPDATE access_tokens SET last_used_at = ? WHERE id = ?",
                now_stamp,
                found.token_id,
            )
            .execute(&self.pool)
            .await?;
            Some(now_stamp)
        } else {
            found.last_used_at
        };
        Ok(Some(TokenUse {
            token: TokenRow {
                id: found.token_id,
                name: found.name,
                scope: found.scope,
                created_at: found.token_created_at,
                last_used_at,
                expires_at: found.expires_at,
            }
            .token(),
            user: User {
                id: found.id,
                handle: found.handle,
                display_name: found.display_name,
                email: found.email,
                is_admin: found.is_admin,
                is_guest: found.is_guest,
                created_at: found.created_at,
                deactivated_at: found.deactivated_at,
            },
        }))
    }

    // ── Instance settings ───────────────────────────────────────────────

    /// The instance's settings.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn settings(&self) -> Result<InstanceSettings, AccountError> {
        Ok(settings::read(&self.pool).await?)
    }

    /// Applies `change` to the instance's settings and answers them.
    ///
    /// Changing them is an admin's job, which the caller checks. A change
    /// that changes nothing records no event.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn update_settings(
        &self,
        change: SettingsChange,
        by: &Origin,
    ) -> Result<InstanceSettings, AccountError> {
        if !change.is_empty() {
            let mut tx = self.pool.begin().await?;
            settings::write(&mut tx, change).await?;
            let event = Event::new(Kind::SettingsChanged).with_all(change.details());
            events::record(&mut tx, by, event).await?;
            tx.commit().await?;
        }
        self.settings().await
    }

    // ── Sign-in links ───────────────────────────────────────────────────

    /// Makes a one-time link that signs a browser in as `user`, valid for
    /// [`SIGN_IN_LINK_LIFETIME`]; returns its token.
    ///
    /// # Errors
    ///
    /// Returns an error when the database or the random generator fails.
    pub async fn create_sign_in_link(
        &self,
        user: &User,
        by: &Origin,
    ) -> Result<String, AccountError> {
        let token = random_hex(SECRET_BYTES)?;
        let hash = hash_secret(&token);
        let now = SystemTime::now();
        let created = stamp(now);
        let expires = stamp(after(now, SIGN_IN_LINK_LIFETIME));
        let mut tx = self.pool.begin().await?;
        sqlx::query!(
            "INSERT INTO sign_in_links (user_id, token_hash, created_at, expires_at)
             VALUES (?, ?, ?, ?)",
            user.id,
            hash,
            created,
            expires,
        )
        .execute(&mut *tx)
        .await?;
        let event = Event::new(Kind::SignInLinkCreated).with("user", user.handle.clone());
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok(token)
    }

    /// Answers whose sign-in link `token` is without using it up; `None`
    /// when it is unknown, used, expired or its account is deactivated.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn peek_sign_in_link(&self, token: &str) -> Result<Option<User>, AccountError> {
        let hash = hash_secret(token);
        let now = stamp(SystemTime::now());
        let row = sqlx::query_as!(
            UserRow,
            r#"SELECT u.id, u.handle, u.display_name, u.email, u.is_admin AS "is_admin: bool",
                      u.is_guest AS "is_guest: bool", u.created_at, u.deactivated_at
               FROM sign_in_links l
               JOIN users u ON u.id = l.user_id
               WHERE l.token_hash = ? AND l.used_at IS NULL AND l.expires_at > ?
                 AND u.deactivated_at IS NULL"#,
            hash,
            now,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(User::from))
    }

    /// Uses up the sign-in link `token` and answers whose it is; `None` when
    /// it is unknown, used, expired or its account is deactivated.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn use_sign_in_link(&self, token: &str) -> Result<Option<User>, AccountError> {
        let hash = hash_secret(token);
        let now = stamp(SystemTime::now());
        let user_id = sqlx::query_scalar!(
            "UPDATE sign_in_links SET used_at = ?1
             WHERE token_hash = ?2 AND used_at IS NULL AND expires_at > ?1
             RETURNING user_id AS \"user_id!\"",
            now,
            hash,
        )
        .fetch_optional(&self.pool)
        .await?;
        let user = match user_id {
            Some(user_id) => self.user(user_id).await?.filter(User::is_active),
            None => None,
        };
        if user.is_none() {
            self.refused(SignInMethod::SignInLink, Via::Web).await?;
        }
        Ok(user)
    }

    // ── Groups ──────────────────────────────────────────────────────────

    /// Creates a group with `handle`, owned by `owner`.
    ///
    /// # Errors
    ///
    /// Returns an error when `owner` is not an admin (only admins create
    /// groups), for an invalid, reserved or taken handle (a user's or a
    /// group's), a blank name or a database failure.
    pub async fn create_group(
        &self,
        owner: &User,
        handle: &str,
        display_name: &str,
        by: &Origin,
    ) -> Result<Group, AccountError> {
        if !owner.is_admin {
            return Err(AccountError::AdminsOnly);
        }
        check_handle(handle)?;
        let display_name = clean_name(display_name)?;
        let now = stamp(SystemTime::now());
        let mut tx = self.pool.begin().await?;
        let inserted = sqlx::query_as!(
            GroupRow,
            "INSERT INTO groups (handle, display_name, created_at) VALUES (?, ?, ?)
             RETURNING id, handle, display_name, default_role, created_at",
            handle,
            display_name,
            now,
        )
        .fetch_one(&mut *tx)
        .await;
        let group = match inserted {
            Ok(row) => Group::from(row),
            Err(err) if is_unique_violation(&err) => {
                return Err(AccountError::Taken(handle.to_owned()));
            }
            Err(err) => return Err(err.into()),
        };
        let role = GroupRole::Owner.as_str();
        sqlx::query!(
            "INSERT INTO group_members (group_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
            group.id,
            owner.id,
            role,
            now,
        )
        .execute(&mut *tx)
        .await?;
        let event = Event::new(Kind::GroupCreated)
            .group(group.id)
            .with("handle", group.handle.clone())
            .with("displayName", group.display_name.clone());
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok(group)
    }

    /// The group with `handle`.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn group(&self, handle: &str) -> Result<Option<Group>, AccountError> {
        let row = sqlx::query_as!(
            GroupRow,
            "SELECT id, handle, display_name, default_role, created_at FROM groups WHERE handle = ?",
            handle,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(Group::from))
    }

    /// The groups `user_id` belongs to, with their role in each, by handle.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn groups_of(&self, user_id: i64) -> Result<Vec<(Group, GroupRole)>, AccountError> {
        let rows = sqlx::query!(
            "SELECT g.id, g.handle, g.display_name, g.default_role, g.created_at, gm.role
             FROM group_members gm JOIN groups g ON g.id = gm.group_id
             WHERE gm.user_id = ? ORDER BY g.handle",
            user_id,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|row| {
                let group = Group::from(GroupRow {
                    id: row.id,
                    handle: row.handle,
                    display_name: row.display_name,
                    default_role: row.default_role,
                    created_at: row.created_at,
                });
                (
                    group,
                    GroupRole::parse(&row.role).unwrap_or(GroupRole::Member),
                )
            })
            .collect())
    }

    /// The people in `group`: owners first, then by handle.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn group_members(&self, group: &Group) -> Result<Vec<GroupMember>, AccountError> {
        let rows = sqlx::query!(
            r#"SELECT u.id, u.handle, u.display_name, u.email, u.is_admin AS "is_admin: bool",
                      u.is_guest AS "is_guest: bool", u.created_at, u.deactivated_at, gm.role
               FROM group_members gm JOIN users u ON u.id = gm.user_id
               WHERE gm.group_id = ?
               ORDER BY gm.role = 'owner' DESC, u.handle"#,
            group.id,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|row| GroupMember {
                role: GroupRole::parse(&row.role).unwrap_or(GroupRole::Member),
                user: User::from(UserRow {
                    id: row.id,
                    handle: row.handle,
                    display_name: row.display_name,
                    email: row.email,
                    is_admin: row.is_admin,
                    is_guest: row.is_guest,
                    created_at: row.created_at,
                    deactivated_at: row.deactivated_at,
                }),
            })
            .collect())
    }

    /// `user_id`'s role in `group`, if they belong to it.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn group_role(
        &self,
        group: &Group,
        user_id: i64,
    ) -> Result<Option<GroupRole>, AccountError> {
        let role = sqlx::query_scalar!(
            "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
            group.id,
            user_id,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(role.as_deref().and_then(GroupRole::parse))
    }

    /// Adds `user` to `group` with `role`, or changes their role.
    ///
    /// # Errors
    ///
    /// Returns [`AccountError::LastOwner`] when this would demote the
    /// group's only owner, or an error when the database fails.
    pub async fn set_group_member(
        &self,
        group: &Group,
        user: &User,
        role: GroupRole,
        by: &Origin,
    ) -> Result<(), AccountError> {
        let mut tx = self.pool.begin().await?;
        if role != GroupRole::Owner {
            refuse_last_owner(&mut tx, group.id, user.id).await?;
        }
        let before = sqlx::query_scalar!(
            "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
            group.id,
            user.id,
        )
        .fetch_optional(&mut *tx)
        .await?;
        let now = stamp(SystemTime::now());
        let name = role.as_str();
        sqlx::query!(
            "INSERT INTO group_members (group_id, user_id, role, created_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (group_id, user_id) DO UPDATE SET role = excluded.role",
            group.id,
            user.id,
            name,
            now,
        )
        .execute(&mut *tx)
        .await?;
        if before.as_deref() != Some(name) {
            let event = Event::new(Kind::GroupMemberRoleChanged)
                .group(group.id)
                .with("member", user.handle.clone())
                .with("from", before)
                .with("to", name);
            events::record(&mut tx, by, event).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Takes `user` out of `group`; `false` when they were not in it.
    ///
    /// # Errors
    ///
    /// Returns [`AccountError::LastOwner`] for the group's only owner, or an
    /// error when the database fails.
    pub async fn remove_group_member(
        &self,
        group: &Group,
        user: &User,
        by: &Origin,
    ) -> Result<bool, AccountError> {
        let mut tx = self.pool.begin().await?;
        refuse_last_owner(&mut tx, group.id, user.id).await?;
        let removed = sqlx::query!(
            "DELETE FROM group_members WHERE group_id = ? AND user_id = ?",
            group.id,
            user.id,
        )
        .execute(&mut *tx)
        .await?;
        if removed.rows_affected() == 0 {
            return Ok(false);
        }
        let event = Event::new(Kind::GroupMemberRemoved)
            .group(group.id)
            .with("member", user.handle.clone());
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok(true)
    }

    /// Changes `group`'s display name and the role its members get.
    ///
    /// # Errors
    ///
    /// Returns an error for a blank name, an Owner default role or a
    /// database failure.
    pub async fn update_group(
        &self,
        group: &Group,
        display_name: Option<&str>,
        default_role: Option<Role>,
        by: &Origin,
    ) -> Result<Group, AccountError> {
        if default_role == Some(Role::Owner) {
            return Err(AccountError::InvalidDefaultRole);
        }
        let display_name = display_name.map(clean_name).transpose()?;
        let default_role = default_role.map(Role::as_str);
        let mut tx = self.pool.begin().await?;
        let updated = sqlx::query_as!(
            GroupRow,
            "UPDATE groups SET display_name = COALESCE(?, display_name),
                               default_role = COALESCE(?, default_role)
             WHERE id = ?
             RETURNING id, handle, display_name, default_role, created_at",
            display_name,
            default_role,
            group.id,
        )
        .fetch_optional(&mut *tx)
        .await?
        .map(Group::from)
        .ok_or_else(|| AccountError::UnknownGroup(group.handle.clone()))?;
        let mut event = Event::new(Kind::GroupUpdated).group(group.id);
        if let Some(name) = display_name {
            event = event.with("displayName", name);
        }
        if let Some(role) = default_role {
            event = event.with("defaultRole", role);
        }
        events::record(&mut tx, by, event).await?;
        tx.commit().await?;
        Ok(updated)
    }

    // ── Namespaces and access ───────────────────────────────────────────

    /// What `handle` names: a user, a group, or nothing.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn namespace(&self, handle: &str) -> Result<Option<Namespace>, AccountError> {
        if let Some(user) = self.user_by_handle(handle).await? {
            return Ok(Some(Namespace::User(user)));
        }
        Ok(self.group(handle).await?.map(Namespace::Group))
    }

    /// Users and groups whose handle or name starts with `query` (case
    /// ignored), for member pickers: at most `limit`, by handle. Deactivated
    /// accounts are left out.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn search_handles(
        &self,
        query: &str,
        limit: u32,
    ) -> Result<Vec<Namespace>, AccountError> {
        let pattern = format!(
            "{}%",
            query
                .trim()
                .to_lowercase()
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        let users = sqlx::query_as!(
            UserRow,
            r#"SELECT id, handle, display_name, email, is_admin AS "is_admin: bool",
                      is_guest AS "is_guest: bool", created_at, deactivated_at
               FROM users
               WHERE deactivated_at IS NULL
                 AND (handle LIKE ?1 ESCAPE '\' OR lower(display_name) LIKE ?1 ESCAPE '\')
               ORDER BY handle LIMIT ?2"#,
            pattern,
            limit,
        )
        .fetch_all(&self.pool)
        .await?;
        let groups = sqlx::query_as!(
            GroupRow,
            r#"SELECT id, handle, display_name, default_role, created_at FROM groups
               WHERE handle LIKE ?1 ESCAPE '\' OR lower(display_name) LIKE ?1 ESCAPE '\'
               ORDER BY handle LIMIT ?2"#,
            pattern,
            limit,
        )
        .fetch_all(&self.pool)
        .await?;
        let mut found: Vec<Namespace> = users
            .into_iter()
            .map(|row| Namespace::User(row.into()))
            .chain(groups.into_iter().map(|row| Namespace::Group(row.into())))
            .collect();
        found.sort_by(|a, b| a.handle().cmp(b.handle()));
        found.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
        Ok(found)
    }

    /// What `user_id`'s roles on projects depend on (see
    /// [`crate::access`]). `None`, an unknown id and a deactivated account
    /// all get the anonymous context.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn access_context(
        &self,
        user_id: Option<i64>,
    ) -> Result<AccessContext, AccountError> {
        let Some(id) = user_id else {
            return Ok(AccessContext::anonymous());
        };
        let mut contexts = self.access_contexts(&[id]).await?;
        Ok(contexts.remove(&id).unwrap_or_default())
    }

    /// [`Self::access_context`] of every account in `ids` at once, by id,
    /// in a fixed number of queries. Unknown ids and deactivated accounts
    /// get the anonymous context.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn access_contexts(
        &self,
        ids: &[i64],
    ) -> Result<HashMap<i64, AccessContext>, AccountError> {
        let ids_json = serde_json::Value::from(ids.to_vec()).to_string();
        let mut contexts: HashMap<i64, AccessContext> = ids
            .iter()
            .map(|id| (*id, AccessContext::anonymous()))
            .collect();
        let users = sqlx::query!(
            r#"SELECT id AS "id!", handle, is_admin AS "is_admin: bool"
               FROM users
               WHERE deactivated_at IS NULL AND id IN (SELECT value FROM json_each(?))"#,
            ids_json,
        )
        .fetch_all(&self.pool)
        .await?;
        for user in users {
            contexts.insert(
                user.id,
                AccessContext {
                    person: Some(Person {
                        id: user.id,
                        handle: user.handle,
                        is_admin: user.is_admin,
                    }),
                    ..AccessContext::default()
                },
            );
        }
        let memberships = sqlx::query!(
            r#"SELECT gm.user_id, g.handle, g.default_role, gm.role
               FROM group_members gm JOIN groups g ON g.id = gm.group_id
               WHERE gm.user_id IN (SELECT value FROM json_each(?))
               ORDER BY g.handle"#,
            ids_json,
        )
        .fetch_all(&self.pool)
        .await?;
        for membership in memberships {
            let Some(context) = contexts.get_mut(&membership.user_id) else {
                continue;
            };
            if context.person.is_none() {
                continue;
            }
            let on_projects = match GroupRole::parse(&membership.role).unwrap_or(GroupRole::Member)
            {
                GroupRole::Owner => {
                    context.owned_groups.push(membership.handle.clone());
                    Role::Owner
                }
                // The schema allows only `viewer` and `editor`.
                GroupRole::Member => Role::parse(&membership.default_role).unwrap_or(Role::Viewer),
            };
            context.namespaces.insert(membership.handle, on_projects);
        }
        let grants = sqlx::query!(
            r#"SELECT user_id AS "user_id!", project_id, role FROM project_members
               WHERE user_id IN (SELECT value FROM json_each(?1))
               UNION ALL
               SELECT gm.user_id, pm.project_id, pm.role
               FROM project_members pm JOIN group_members gm ON gm.group_id = pm.group_id
               WHERE gm.user_id IN (SELECT value FROM json_each(?1))"#,
            ids_json,
        )
        .fetch_all(&self.pool)
        .await?;
        for grant in grants {
            let (Some(context), Some(role)) =
                (contexts.get_mut(&grant.user_id), Role::parse(&grant.role))
            else {
                continue;
            };
            if context.person.is_some() {
                let best = context.grants.entry(grant.project_id).or_insert(role);
                *best = (*best).max(role);
            }
        }
        Ok(contexts)
    }

    // ── The first admin ─────────────────────────────────────────────────

    /// A new one-time setup link token when the instance has no active
    /// admin, replacing any earlier one; `None` once an admin exists.
    ///
    /// # Errors
    ///
    /// Returns an error when the database or the random generator fails.
    pub async fn setup_token(&self) -> Result<Option<String>, AccountError> {
        if self.has_admin().await? {
            return Ok(None);
        }
        let token = random_hex(SECRET_BYTES)?;
        *self.setup_slot() = Some(hash_secret(&token));
        Ok(Some(token))
    }

    /// Uses up the setup link `token` to create the first admin account,
    /// with `handle` and `display_name`.
    ///
    /// # Errors
    ///
    /// Returns [`SetupError::InvalidLink`] when the token is not the current
    /// setup link or an admin exists already, and an account error when the
    /// account cannot be made (the link then still works).
    pub async fn claim_setup(
        &self,
        token: &str,
        handle: &str,
        display_name: &str,
    ) -> Result<User, SetupError> {
        let hash = hash_secret(token);
        if self.setup_slot().as_deref() != Some(hash.as_str()) {
            self.refused(SignInMethod::Setup, Via::Web).await?;
            return Err(SetupError::InvalidLink);
        }
        if self.has_admin().await? {
            *self.setup_slot() = None;
            self.refused(SignInMethod::Setup, Via::Web).await?;
            return Err(SetupError::InvalidLink);
        }
        check_handle(handle)?;
        let display_name = clean_name(display_name)?;
        let user = self
            .insert_user(handle, &display_name, true, false, None)
            .await?;
        let mut slot = self.setup_slot();
        // Another claim may have won the race between the checks and here.
        if slot.as_deref() != Some(hash.as_str()) {
            drop(slot);
            return Err(SetupError::InvalidLink);
        }
        *slot = None;
        drop(slot);
        Ok(user)
    }

    /// Records a refused sign-in by `method`, through `via`.
    async fn refused(&self, method: SignInMethod, via: Via) -> Result<(), AccountError> {
        let origin = Origin {
            actor: None,
            via,
            agent: false,
        };
        let event = Event::new(Kind::LoginFailed).with("method", method.as_str());
        let mut conn = self.pool.acquire().await?;
        events::record(&mut conn, &origin, event).await?;
        Ok(())
    }

    /// The instance's audit trail, newest first: every event, or those
    /// whose kind starts with `kind`. For admins.
    ///
    /// # Errors
    ///
    /// Returns an error when the database fails.
    pub async fn audit_trail(
        &self,
        kind: Option<&str>,
        page: Page,
    ) -> Result<Vec<EventRecord>, AccountError> {
        Ok(events::trail(&self.pool, kind, page).await?)
    }

    /// The setup link slot, carrying a poisoned mutex through.
    fn setup_slot(&self) -> std::sync::MutexGuard<'_, Option<String>> {
        self.setup
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Accounts over a fresh in-memory database.
    async fn accounts() -> Accounts {
        Accounts::new(crate::db::open_in_memory().await.unwrap())
    }

    #[tokio::test]
    async fn handles_are_checked_reserved_and_unique() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        assert_eq!(ada.handle, "ada");
        assert_eq!(ada.display_name, "Ada");
        assert!(!ada.is_admin && !ada.is_guest && ada.is_active());

        for bad in ["", "Ada", "a_b", "-a", "a--b", &"a".repeat(40)] {
            assert!(
                matches!(
                    accounts
                        .create_user(bad, "x", false, &Origin::system())
                        .await,
                    Err(AccountError::InvalidHandle(_))
                ),
                "{bad:?}"
            );
        }
        for reserved in RESERVED_HANDLES {
            assert!(matches!(
                accounts
                    .create_user(reserved, "x", false, &Origin::system())
                    .await,
                Err(AccountError::Reserved(_))
            ));
        }
        assert!(matches!(
            accounts.create_user("ada", "Other", false, &Origin::system()).await,
            Err(AccountError::Taken(handle)) if handle == "ada"
        ));
        assert!(matches!(
            accounts
                .create_user("bob", "  ", false, &Origin::system())
                .await,
            Err(AccountError::BlankName)
        ));
        assert_eq!(
            accounts.user_by_handle("ada").await.unwrap(),
            Some(ada.clone())
        );
        assert_eq!(accounts.user(ada.id).await.unwrap(), Some(ada));
    }

    #[tokio::test]
    async fn guests_get_a_generated_handle_and_the_browsers_name() {
        let accounts = accounts().await;
        let named = accounts.create_guest(Some("  Ada  ")).await.unwrap();
        assert!(named.is_guest && !named.is_admin);
        assert_eq!(named.display_name, "Ada");
        assert!(named.handle.starts_with("guest-"), "{}", named.handle);
        assert_eq!(named.handle.len(), "guest-".len() + 8);
        check_handle(&named.handle).unwrap();

        let unnamed = accounts.create_guest(None).await.unwrap();
        assert_eq!(unnamed.display_name, unnamed.handle);
        let blank = accounts.create_guest(Some(" ")).await.unwrap();
        assert_eq!(blank.display_name, blank.handle);
        assert_ne!(named.handle, unnamed.handle);
    }

    #[tokio::test]
    async fn sessions_find_their_user_slide_and_end() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let start = SystemTime::now();
        let new = accounts
            .start_session_at(&ada, SignInMethod::Guest, start)
            .await
            .unwrap();
        assert_eq!(new.token.len(), SECRET_BYTES * 2);
        assert_eq!(new.session.public_id.len(), PUBLIC_ID_BYTES * 2);

        // Only the hash is stored.
        let stored: String = sqlx::query_scalar("SELECT token_hash FROM sessions")
            .fetch_one(&accounts.pool)
            .await
            .unwrap();
        assert_eq!(stored, hash_secret(&new.token));
        assert_ne!(stored, new.token);

        let found = accounts
            .session_at(&new.token, start)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(found.user, ada);
        assert_eq!(found.id, new.session.id);
        assert!(!found.renewed, "used within the minute");
        assert!(accounts.session_at("wrong", start).await.unwrap().is_none());

        // Use keeps it alive past the first 30 days …
        let later = after(
            start,
            SESSION_IDLE_TIMEOUT
                .checked_sub(Duration::from_secs(10))
                .unwrap(),
        );
        let renewed = accounts
            .session_at(&new.token, later)
            .await
            .unwrap()
            .unwrap();
        assert!(renewed.renewed);
        let past_first_expiry = after(
            start,
            SESSION_IDLE_TIMEOUT
                .checked_add(Duration::from_secs(10))
                .unwrap(),
        );
        assert!(
            accounts
                .session_at(&new.token, past_first_expiry)
                .await
                .unwrap()
                .is_some()
        );
        // … and 30 silent days end it.
        let silent = after(past_first_expiry, SESSION_IDLE_TIMEOUT);
        assert!(
            accounts
                .session_at(&new.token, silent)
                .await
                .unwrap()
                .is_none()
        );

        // Signing out ends it at once.
        let other = accounts
            .start_session(&ada, SignInMethod::Guest)
            .await
            .unwrap();
        accounts.end_session(&other.token).await.unwrap();
        assert!(accounts.session(&other.token).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn access_tokens_are_hashed_scoped_listed_and_revoked() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let bob = accounts
            .create_user("bob", "Bob", false, &Origin::system())
            .await
            .unwrap();
        let (secret, token) = accounts
            .create_token(&ada, " laptop ", Scope::Write, None, &Origin::system())
            .await
            .unwrap();
        assert!(secret.starts_with(TOKEN_PREFIX));
        assert_eq!(token.name, "laptop");
        assert_eq!(token.scope, Scope::Write);
        assert_eq!(token.last_used_at, None);

        let used = accounts.token(&secret).await.unwrap().unwrap();
        assert_eq!(used.user, ada);
        assert_eq!(used.token.id, token.id);
        assert!(used.token.last_used_at.is_some());
        assert!(accounts.token("rhz_pat_nope").await.unwrap().is_none());
        assert!(accounts.token("not-a-token").await.unwrap().is_none());

        let (_, read) = accounts
            .create_token(&ada, "ci", Scope::Read, None, &Origin::system())
            .await
            .unwrap();
        let listed = accounts.tokens(&ada).await.unwrap();
        assert_eq!(
            listed.iter().map(|token| token.id).collect::<Vec<_>>(),
            [read.id, token.id]
        );
        assert_eq!(accounts.tokens(&bob).await.unwrap(), []);

        // Only the owner revokes, and a revoked token stops working.
        assert!(
            !accounts
                .revoke_token(&bob, token.id, &Origin::system())
                .await
                .unwrap()
        );
        assert!(
            accounts
                .revoke_token(&ada, token.id, &Origin::system())
                .await
                .unwrap()
        );
        assert!(
            !accounts
                .revoke_token(&ada, token.id, &Origin::system())
                .await
                .unwrap()
        );
        assert!(accounts.token(&secret).await.unwrap().is_none());
        assert_eq!(accounts.tokens(&ada).await.unwrap(), [read]);

        assert!(matches!(
            accounts
                .create_token(&ada, "", Scope::Read, None, &Origin::system())
                .await,
            Err(AccountError::BlankName)
        ));
    }

    #[tokio::test]
    async fn expired_tokens_stop_working() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let now = SystemTime::now();
        let (secret, _) = accounts
            .create_token(
                &ada,
                "short",
                Scope::Read,
                Some(after(now, Duration::from_hours(1))),
                &Origin::system(),
            )
            .await
            .unwrap();
        assert!(accounts.token_at(&secret, now).await.unwrap().is_some());
        let later = after(now, Duration::from_hours(2));
        assert!(accounts.token_at(&secret, later).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn deactivation_revokes_sessions_tokens_and_links_and_reactivation_restores_sign_in() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let session = accounts
            .start_session(&ada, SignInMethod::Guest)
            .await
            .unwrap();
        let (secret, _) = accounts
            .create_token(&ada, "agent", Scope::Write, None, &Origin::system())
            .await
            .unwrap();
        let link = accounts
            .create_sign_in_link(&ada, &Origin::system())
            .await
            .unwrap();

        let deactivated = accounts
            .set_active("ada", false, &Origin::system())
            .await
            .unwrap();
        assert!(!deactivated.is_active());
        assert!(accounts.session(&session.token).await.unwrap().is_none());
        assert!(accounts.token(&secret).await.unwrap().is_none());
        assert!(accounts.use_sign_in_link(&link).await.unwrap().is_none());
        // Nothing is erased.
        assert_eq!(
            accounts
                .user_by_handle("ada")
                .await
                .unwrap()
                .unwrap()
                .display_name,
            "Ada"
        );

        // Deactivating twice keeps the first time.
        let again = accounts
            .set_active("ada", false, &Origin::system())
            .await
            .unwrap();
        assert_eq!(again.deactivated_at, deactivated.deactivated_at);

        let reactivated = accounts
            .set_active("ada", true, &Origin::system())
            .await
            .unwrap();
        assert!(reactivated.is_active());
        // The old secrets stay revoked; new ones work.
        assert!(accounts.session(&session.token).await.unwrap().is_none());
        assert!(accounts.token(&secret).await.unwrap().is_none());
        let fresh = accounts
            .create_sign_in_link(&reactivated, &Origin::system())
            .await
            .unwrap();
        assert_eq!(
            accounts.use_sign_in_link(&fresh).await.unwrap(),
            Some(reactivated)
        );

        assert!(matches!(
            accounts
                .set_active("nobody", false, &Origin::system())
                .await,
            Err(AccountError::UnknownUser(_))
        ));
    }

    #[tokio::test]
    async fn sign_in_links_work_once() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let link = accounts
            .create_sign_in_link(&ada, &Origin::system())
            .await
            .unwrap();
        assert_eq!(
            accounts.peek_sign_in_link(&link).await.unwrap(),
            Some(ada.clone())
        );
        assert_eq!(
            accounts.peek_sign_in_link(&link).await.unwrap(),
            Some(ada.clone())
        );
        assert_eq!(accounts.peek_sign_in_link("wrong").await.unwrap(), None);
        assert_eq!(accounts.use_sign_in_link(&link).await.unwrap(), Some(ada));
        assert_eq!(accounts.peek_sign_in_link(&link).await.unwrap(), None);
        assert_eq!(accounts.use_sign_in_link(&link).await.unwrap(), None);
        assert_eq!(accounts.use_sign_in_link("wrong").await.unwrap(), None);
    }

    #[tokio::test]
    async fn the_setup_link_makes_the_first_admin_once() {
        let accounts = accounts().await;
        assert!(!accounts.has_admin().await.unwrap());
        let first = accounts.setup_token().await.unwrap().unwrap();
        // A new link replaces the old one.
        let token = accounts.setup_token().await.unwrap().unwrap();
        assert!(matches!(
            accounts.claim_setup(&first, "ada", "Ada").await,
            Err(SetupError::InvalidLink)
        ));
        // A refused account leaves the link usable.
        assert!(matches!(
            accounts.claim_setup(&token, "admin", "Ada").await,
            Err(SetupError::Account(AccountError::Reserved(_)))
        ));

        let admin = accounts.claim_setup(&token, "ada", "Ada").await.unwrap();
        assert!(admin.is_admin && !admin.is_guest);
        assert!(accounts.has_admin().await.unwrap());
        assert!(matches!(
            accounts.claim_setup(&token, "bob", "Bob").await,
            Err(SetupError::InvalidLink)
        ));
        assert_eq!(accounts.setup_token().await.unwrap(), None);
    }

    #[tokio::test]
    async fn display_names_can_change() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::system())
            .await
            .unwrap();
        let renamed = accounts
            .rename(ada.id, "Ada L.", &Origin::system())
            .await
            .unwrap();
        assert_eq!(renamed.display_name, "Ada L.");
        assert!(matches!(
            accounts.rename(ada.id, " ", &Origin::system()).await,
            Err(AccountError::BlankName)
        ));
        assert!(matches!(
            accounts.rename(9999, "x", &Origin::system()).await,
            Err(AccountError::UnknownUser(_))
        ));
    }

    /// The kinds on the instance's trail, oldest first.
    async fn trail_kinds(accounts: &Accounts) -> Vec<String> {
        let page = Page {
            before: None,
            limit: events::MAX_PAGE,
        };
        let mut kinds: Vec<String> = accounts
            .audit_trail(None, page)
            .await
            .unwrap()
            .into_iter()
            .map(|event| event.kind)
            .collect();
        kinds.reverse();
        kinds
    }

    #[tokio::test]
    async fn sign_ins_tokens_and_deactivations_are_on_the_trail() {
        let accounts = accounts().await;
        let ada = accounts
            .create_user("ada", "Ada", false, &Origin::cli())
            .await
            .unwrap();
        let link = accounts
            .create_sign_in_link(&ada, &Origin::cli())
            .await
            .unwrap();
        assert!(accounts.use_sign_in_link(&link).await.unwrap().is_some());
        let session = accounts
            .start_session(&ada, SignInMethod::SignInLink)
            .await
            .unwrap();
        let by_ada = Origin::web(Some(actor_of(&ada, Some(session.session.id))));
        let (secret, token) = accounts
            .create_token(&ada, "laptop", Scope::Write, None, &by_ada)
            .await
            .unwrap();
        assert!(accounts.token(&secret).await.unwrap().is_some());
        assert!(accounts.token("rhz_pat_nope").await.unwrap().is_none());
        assert!(accounts.use_sign_in_link(&link).await.unwrap().is_none());
        assert!(
            accounts
                .revoke_token(&ada, token.id, &by_ada)
                .await
                .unwrap()
        );
        accounts.rename(ada.id, "Ada L.", &by_ada).await.unwrap();
        accounts.end_session(&session.token).await.unwrap();
        accounts
            .set_active("ada", false, &Origin::cli())
            .await
            .unwrap();
        accounts
            .set_active("ada", true, &Origin::cli())
            .await
            .unwrap();
        assert_eq!(
            trail_kinds(&accounts).await,
            [
                "user.created",
                "auth.link_created",
                "auth.login",
                "token.created",
                "auth.login_failed",
                "auth.login_failed",
                "token.revoked",
                "user.renamed",
                "auth.logout",
                "user.deactivated",
                "user.reactivated",
            ]
        );
        let page = Page {
            before: None,
            limit: events::MAX_PAGE,
        };
        let failed = accounts
            .audit_trail(Some("auth.login_failed"), page)
            .await
            .unwrap();
        assert_eq!(failed.len(), 2);
        assert_eq!(
            failed[0].payload["method"],
            serde_json::json!("sign-in-link")
        );
        assert_eq!(failed[1].payload["method"], serde_json::json!("token"));
        assert_eq!(failed[1].via, "mcp");
        assert!(failed.iter().all(|event| event.actor.is_none()));
        let login = accounts
            .audit_trail(Some("auth.login"), page)
            .await
            .unwrap();
        let login = login
            .iter()
            .find(|event| event.kind == "auth.login")
            .unwrap();
        assert_eq!(login.actor.as_ref().unwrap().handle, "ada");
        assert_eq!(login.payload["method"], serde_json::json!("sign-in-link"));
    }

    #[tokio::test]
    async fn guests_and_groups_are_on_the_trail() {
        let accounts = accounts().await;
        let guest = accounts.create_guest(Some("Grace")).await.unwrap();
        let admin = accounts
            .create_user("root", "Root", true, &Origin::cli())
            .await
            .unwrap();
        let by_admin = Origin::web(Some(actor_of(&admin, None)));
        let crew = accounts
            .create_group(&admin, "crew", "Crew", &by_admin)
            .await
            .unwrap();
        accounts
            .set_group_member(&crew, &guest, GroupRole::Member, &by_admin)
            .await
            .unwrap();
        accounts
            .update_group(&crew, None, Some(Role::Viewer), &by_admin)
            .await
            .unwrap();
        accounts
            .remove_group_member(&crew, &guest, &by_admin)
            .await
            .unwrap();
        assert_eq!(
            trail_kinds(&accounts).await,
            [
                "user.created",
                "user.created",
                "group.created",
                "group.member_role_changed",
                "group.updated",
                "group.member_removed",
            ]
        );
        let page = Page {
            before: None,
            limit: events::MAX_PAGE,
        };
        let trail = accounts.audit_trail(Some("group."), page).await.unwrap();
        assert!(
            trail
                .iter()
                .all(|event| event.group.as_deref() == Some("crew"))
        );
        let guests = accounts.audit_trail(Some("user."), page).await.unwrap();
        let made = guests.last().unwrap();
        assert_eq!(made.actor.as_ref().unwrap().handle, guest.handle);
        assert_eq!(made.payload["guest"], serde_json::json!(true));
    }
}
