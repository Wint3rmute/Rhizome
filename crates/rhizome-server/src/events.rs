//! The audit trail and the activity feed (proposal 0007, task 0007.5).
//!
//! Every change in database mode appends one row to `events`, in the same
//! transaction as the change. The row names who acted
//! ([`Origin`](crate::events::Origin): the account, the session or access
//! token, web, MCP, the command line or the system, and whether an agent
//! acted), what it happened to (a project or a group), the revision it
//! created, the [`Kind`](crate::events::Kind) of change and kind-specific
//! details as JSON. The table's triggers refuse changes and deletions, except
//! where the server unlocks it on purpose: deleting a comment or a feed
//! entry, and purging a project, which erases its trail.
//!
//! Two readers sit on top: a project's activity feed, where consecutive saves
//! made under one edit hold read as one editing session
//! ([`group_activity`](crate::events::group_activity)), and the
//! instance-wide trail admins see.

use std::time::SystemTime;

use rhizome_core::{ChangeCounts, ModelChange, ModelDiff};
use serde::Serialize;
use serde_json::{Map, Value};
use sqlx::{SqliteConnection, SqlitePool};

use crate::accounts::{Actor, stamp};
use crate::locks::Holder;
use crate::store::ProjectAddress;

/// Most events one read answers.
pub const MAX_PAGE: i64 = 200;

/// Most labels an editing session lists; the rest are counted.
const MAX_SESSION_LABELS: usize = 8;

/// Most model changes an editing session lists; the rest are counted.
pub const MAX_SESSION_CHANGES: usize = 12;

/// How a change was made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Via {
    /// The web app.
    #[default]
    Web,
    /// An MCP client.
    Mcp,
    /// The `rhizome` command line on the server.
    Cli,
    /// The server itself.
    System,
}

impl Via {
    /// The name stored in `events.via` and `revisions.via`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Web => "web",
            Self::Mcp => "mcp",
            Self::Cli => "cli",
            Self::System => "system",
        }
    }
}

/// Who acted, and through what.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Origin {
    /// The account, with the session or access token it came through. `None`
    /// for the system, the command line and unknown visitors.
    pub actor: Option<Actor>,
    /// How the change was made.
    pub via: Via,
    /// Whether an AI agent acted.
    pub agent: bool,
}

impl Origin {
    /// The server itself.
    #[must_use]
    pub const fn system() -> Self {
        Self {
            actor: None,
            via: Via::System,
            agent: false,
        }
    }

    /// The `rhizome` command line, run by whoever can reach the data dir.
    #[must_use]
    pub const fn cli() -> Self {
        Self {
            actor: None,
            via: Via::Cli,
            agent: false,
        }
    }

    /// A web request by `actor`, or by a visitor without an account.
    #[must_use]
    pub const fn web(actor: Option<Actor>) -> Self {
        Self {
            actor,
            via: Via::Web,
            agent: false,
        }
    }

    /// A request by `actor`: an MCP client's when it came with an access
    /// token, the web app's otherwise.
    #[must_use]
    pub fn of_actor(actor: Option<&Actor>) -> Self {
        let mcp = actor.is_some_and(|actor| actor.token_id.is_some());
        Self {
            actor: actor.cloned(),
            via: if mcp { Via::Mcp } else { Via::Web },
            agent: mcp,
        }
    }

    /// Whoever acts as lock `holder`: MCP sessions are agents.
    #[must_use]
    pub fn of(holder: &Holder) -> Self {
        let mcp = holder.is_mcp();
        Self {
            actor: holder.actor.clone(),
            via: if mcp { Via::Mcp } else { Via::Web },
            agent: mcp,
        }
    }
}

/// What happened. Stored as its dotted name (`project.saved`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A project was created, with its first revision.
    ProjectCreated,
    /// A save made a new revision.
    ProjectSaved,
    /// A project got a new name, and with it a new address.
    ProjectRenamed,
    /// A project moved to another namespace, or its namespace was renamed.
    ProjectMoved,
    /// Who may see a project changed.
    ProjectVisibilityChanged,
    /// A project went to the trash.
    ProjectDeleted,
    /// A project came back from the trash.
    ProjectRestored,
    /// A project in the trash was deleted for good.
    ProjectPurged,
    /// A baseline was created.
    BaselineCreated,
    /// A baseline was deleted.
    BaselineDeleted,
    /// An embed link to one of a project's views was created.
    EmbedLinkCreated,
    /// An embed link was revoked.
    EmbedLinkRevoked,
    /// Someone started a thread on a view.
    ThreadCreated,
    /// The author moved a thread pin.
    ThreadMoved,
    /// A thread was resolved.
    ThreadResolved,
    /// A resolved thread was reopened.
    ThreadReopened,
    /// Someone replied in a thread.
    CommentCreated,
    /// A comment's text was changed.
    CommentEdited,
    /// A comment was deleted.
    CommentDeleted,
    /// A project granted someone a role, or another one.
    MemberRoleChanged,
    /// A project took back what it granted someone.
    MemberRemoved,
    /// A group was created.
    GroupCreated,
    /// A group's display name or default role changed.
    GroupUpdated,
    /// A group's handle changed.
    GroupHandleChanged,
    /// Someone joined a group or got another role in it.
    GroupMemberRoleChanged,
    /// Someone left a group.
    GroupMemberRemoved,
    /// An account was created.
    UserCreated,
    /// An account's display name changed.
    UserRenamed,
    /// An account's handle changed.
    UserHandleChanged,
    /// An account was deactivated.
    UserDeactivated,
    /// An account was reactivated.
    UserReactivated,
    /// Someone signed in.
    Login,
    /// A sign-in was refused.
    LoginFailed,
    /// Someone signed out.
    Logout,
    /// A one-time sign-in link was made.
    SignInLinkCreated,
    /// An access token was created.
    TokenCreated,
    /// An access token was revoked.
    TokenRevoked,
    /// An admin changed the instance's settings.
    SettingsChanged,
    /// An owner or admin deleted an entry of a project's activity feed.
    EventDeleted,
}

impl Kind {
    /// The name stored in `events.kind`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ProjectCreated => "project.created",
            Self::ProjectSaved => "project.saved",
            Self::ProjectRenamed => "project.renamed",
            Self::ProjectMoved => "project.moved",
            Self::ProjectVisibilityChanged => "project.visibility_changed",
            Self::ProjectDeleted => "project.deleted",
            Self::ProjectRestored => "project.restored",
            Self::ProjectPurged => "project.purged",
            Self::BaselineCreated => "baseline.created",
            Self::BaselineDeleted => "baseline.deleted",
            Self::EmbedLinkCreated => "embed_link.created",
            Self::EmbedLinkRevoked => "embed_link.revoked",
            Self::ThreadCreated => "thread.created",
            Self::ThreadMoved => "thread.moved",
            Self::ThreadResolved => "thread.resolved",
            Self::ThreadReopened => "thread.reopened",
            Self::CommentCreated => "comment.created",
            Self::CommentEdited => "comment.edited",
            Self::CommentDeleted => "comment.deleted",
            Self::MemberRoleChanged => "member.role_changed",
            Self::MemberRemoved => "member.removed",
            Self::GroupCreated => "group.created",
            Self::GroupUpdated => "group.updated",
            Self::GroupHandleChanged => "group.handle_changed",
            Self::GroupMemberRoleChanged => "group.member_role_changed",
            Self::GroupMemberRemoved => "group.member_removed",
            Self::UserCreated => "user.created",
            Self::UserRenamed => "user.renamed",
            Self::UserHandleChanged => "user.handle_changed",
            Self::UserDeactivated => "user.deactivated",
            Self::UserReactivated => "user.reactivated",
            Self::Login => "auth.login",
            Self::LoginFailed => "auth.login_failed",
            Self::Logout => "auth.logout",
            Self::SignInLinkCreated => "auth.link_created",
            Self::TokenCreated => "token.created",
            Self::TokenRevoked => "token.revoked",
            Self::SettingsChanged => "settings.changed",
            Self::EventDeleted => "admin.event_deleted",
        }
    }
}

/// One event to append, built up from its [`Kind`].
#[derive(Debug, Clone)]
pub struct Event {
    /// What happened.
    kind: Kind,
    /// The project's row id, unless it is gone, and its address at the time.
    project: Option<(Option<i64>, String)>,
    /// The group's row id.
    group: Option<i64>,
    /// The revision the change created.
    revision: Option<i64>,
    /// Kind-specific details.
    payload: Map<String, Value>,
}

impl Event {
    /// An event of `kind` about nothing in particular, with no details.
    #[must_use]
    pub fn new(kind: Kind) -> Self {
        Self {
            kind,
            project: None,
            group: None,
            revision: None,
            payload: Map::new(),
        }
    }

    /// About the project with row id `id`, now at `address`.
    #[must_use]
    pub fn project(mut self, id: i64, address: &ProjectAddress) -> Self {
        self.project = Some((Some(id), address.to_string()));
        self
    }

    /// About a project that was at `address` and is deleted for good, so it
    /// has no row id any more.
    #[must_use]
    pub fn purged_project(mut self, address: &ProjectAddress) -> Self {
        self.project = Some((None, address.to_string()));
        self
    }

    /// About the group with row id `id`.
    #[must_use]
    pub const fn group(mut self, id: i64) -> Self {
        self.group = Some(id);
        self
    }

    /// The change created revision `number`.
    #[must_use]
    pub const fn revision(mut self, number: i64) -> Self {
        self.revision = Some(number);
        self
    }

    /// Adds `key` to the details.
    #[must_use]
    pub fn with(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.payload.insert(key.to_owned(), value.into());
        self
    }

    /// Adds every entry of `details` to the details.
    #[must_use]
    pub fn with_all(mut self, details: Map<String, Value>) -> Self {
        self.payload.extend(details);
        self
    }

    /// What happened.
    #[must_use]
    pub const fn kind(&self) -> Kind {
        self.kind
    }
}

/// Appends `event`, done by `origin`, on `conn`: inside the transaction of
/// the change it records. Returns the event's id.
///
/// # Errors
///
/// Returns an error when the database fails.
pub async fn record(
    conn: &mut SqliteConnection,
    origin: &Origin,
    event: Event,
) -> Result<i64, sqlx::Error> {
    let at = stamp(SystemTime::now());
    let actor = origin.actor.as_ref();
    let actor_id = actor.map(|actor| actor.user_id);
    let session_id = actor.and_then(|actor| actor.session_id);
    let token_id = actor.and_then(|actor| actor.token_id);
    let client = actor.and_then(|actor| actor.client.as_deref());
    let via = origin.via.as_str();
    let agent = i64::from(origin.agent);
    let (project_id, project) = event.project.unzip();
    let project_id = project_id.flatten();
    let kind = event.kind.as_str();
    let payload = Value::Object(event.payload).to_string();
    sqlx::query_scalar!(
        "INSERT INTO events (at, actor_id, session_id, token_id, via, agent, client,
                             project_id, project, group_id, revision, kind, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        at,
        actor_id,
        session_id,
        token_id,
        via,
        agent,
        client,
        project_id,
        project,
        event.group,
        event.revision,
        kind,
        payload,
    )
    .fetch_one(conn)
    .await
}

/// Longest undo label kept, in characters.
const MAX_LABEL_CHARS: usize = 200;

/// Most entries kept of each list in a save's hints.
const MAX_HINT_ENTRIES: usize = 200;

/// Largest hints kept whole, in bytes of JSON; larger ones keep only their
/// label.
const MAX_HINTS_BYTES: usize = 64 * 1024;

/// The details of a web save's `hints` worth keeping.
///
/// They are `label` (the undo label, a string), `actions` (the core's logged
/// actions), `renames` (rename effects) and `moved` (view files moved, old
/// path to new). Anything else, and anything of the wrong shape, is dropped:
/// the hints come from the browser and only describe the save, they never
/// change it.
#[must_use]
pub fn save_hints(hints: Option<Value>) -> Map<String, Value> {
    let Some(Value::Object(hints)) = hints else {
        return Map::new();
    };
    let mut kept = Map::new();
    if let Some(Value::String(label)) = hints.get("label") {
        let label: String = label.trim().chars().take(MAX_LABEL_CHARS).collect();
        if !label.is_empty() {
            kept.insert("label".to_owned(), Value::String(label));
        }
    }
    for key in ["actions", "renames"] {
        if let Some(Value::Array(entries)) = hints.get(key) {
            let entries: Vec<Value> = entries
                .iter()
                .filter(|entry| entry.is_object())
                .take(MAX_HINT_ENTRIES)
                .cloned()
                .collect();
            if !entries.is_empty() {
                kept.insert(key.to_owned(), Value::Array(entries));
            }
        }
    }
    if let Some(Value::Object(moved)) = hints.get("moved") {
        let moved: Map<String, Value> = moved
            .iter()
            .filter(|(_, to)| to.is_string())
            .take(MAX_HINT_ENTRIES)
            .map(|(from, to)| (from.clone(), to.clone()))
            .collect();
        if !moved.is_empty() {
            kept.insert("moved".to_owned(), Value::Object(moved));
        }
    }
    if Value::Object(kept.clone()).to_string().len() > MAX_HINTS_BYTES {
        kept.retain(|key, _| key == "label");
    }
    kept
}

/// Who acted, as the feed and the trail show them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventActor {
    /// Their handle.
    pub handle: String,
    /// Their display name now.
    pub display_name: String,
}

/// One stored event, as the feed and the trail read it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventRecord {
    /// Its place in the trail.
    pub id: i64,
    /// When it happened.
    pub at: String,
    /// What happened (`project.saved`).
    pub kind: String,
    /// Who acted; `None` for the system, the command line and unknown
    /// visitors.
    pub actor: Option<EventActor>,
    /// `web`, `mcp`, `cli` or `system`.
    pub via: String,
    /// Whether an AI agent acted.
    pub agent: bool,
    /// The MCP client's name.
    pub client: Option<String>,
    /// The name of the access token it acted through.
    pub token: Option<String>,
    /// The project's address at the time.
    pub project: Option<String>,
    /// The group's handle now.
    pub group: Option<String>,
    /// The revision it created.
    pub revision: Option<i64>,
    /// The edit hold the revision was saved under.
    #[serde(skip)]
    pub hold: Option<String>,
    /// What the revision changed in model terms, for a save.
    #[serde(skip)]
    pub model: Option<ModelDiff>,
    /// Kind-specific details.
    pub payload: Value,
}

/// A row of the reading queries, before its payload is parsed.
struct EventRow {
    /// See [`EventRecord::id`].
    id: i64,
    /// See [`EventRecord::at`].
    at: String,
    /// See [`EventRecord::kind`].
    kind: String,
    /// The actor's handle.
    handle: Option<String>,
    /// The actor's display name.
    display_name: Option<String>,
    /// See [`EventRecord::via`].
    via: String,
    /// See [`EventRecord::agent`].
    agent: bool,
    /// See [`EventRecord::client`].
    client: Option<String>,
    /// See [`EventRecord::token`].
    token: Option<String>,
    /// See [`EventRecord::project`].
    project: Option<String>,
    /// See [`EventRecord::group`].
    group_handle: Option<String>,
    /// See [`EventRecord::revision`].
    revision: Option<i64>,
    /// See [`EventRecord::hold`].
    hold: Option<String>,
    /// See [`EventRecord::model`], as stored JSON text.
    model_diff: Option<String>,
    /// The details as stored JSON text.
    payload: String,
}

impl From<EventRow> for EventRecord {
    fn from(row: EventRow) -> Self {
        let actor = row
            .handle
            .zip(row.display_name)
            .map(|(handle, display_name)| EventActor {
                handle,
                display_name,
            });
        Self {
            id: row.id,
            at: row.at,
            kind: row.kind,
            actor,
            via: row.via,
            agent: row.agent,
            client: row.client,
            token: row.token,
            project: row.project,
            group: row.group_handle,
            revision: row.revision,
            hold: row.hold,
            model: row
                .model_diff
                .as_deref()
                .map(|json| crate::model_diffs::from_json(Some(json))),
            payload: serde_json::from_str(&row.payload).unwrap_or_default(),
        }
    }
}

/// Which events a read answers: the newest `limit` (at most [`MAX_PAGE`])
/// before event `before`, newest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Page {
    /// Only events older than this one; the newest when `None`.
    pub before: Option<i64>,
    /// How many.
    pub limit: i64,
}

impl Page {
    /// The id to read below.
    pub(crate) fn below(self) -> i64 {
        self.before.unwrap_or(i64::MAX)
    }

    /// The row count to read, clamped to 1 ..= [`MAX_PAGE`].
    #[must_use]
    pub const fn count(self) -> i64 {
        if self.limit < 1 {
            1
        } else if self.limit > MAX_PAGE {
            MAX_PAGE
        } else {
            self.limit
        }
    }
}

/// The events about the project with row id `project_id`, newest first.
/// Membership changes only when `with_members`: only owners see who has
/// which role.
///
/// # Errors
///
/// Returns an error when the database fails.
pub async fn project_events(
    pool: &SqlitePool,
    project_id: i64,
    with_members: bool,
    page: Page,
) -> Result<Vec<EventRecord>, sqlx::Error> {
    let below = page.below();
    let count = page.count();
    let rows = sqlx::query_as!(
        EventRow,
        r#"SELECT e.id AS "id!", e.at, e.kind, u.handle AS "handle?", u.display_name AS "display_name?",
                  e.via, e.agent AS "agent: bool", e.client, t.name AS "token?", e.project,
                  g.handle AS "group_handle?", e.revision, r.edit_hold AS "hold?",
                  r.model_diff AS "model_diff?", e.payload
           FROM events e
           LEFT JOIN users u ON u.id = e.actor_id
           LEFT JOIN access_tokens t ON t.id = e.token_id
           LEFT JOIN groups g ON g.id = e.group_id
           LEFT JOIN revisions r ON r.project_id = e.project_id AND r.number = e.revision
           WHERE e.project_id = ?1 AND e.id < ?2 AND (?3 OR e.kind NOT LIKE 'member.%')
           ORDER BY e.id DESC LIMIT ?4"#,
        project_id,
        below,
        with_members,
        count,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(EventRecord::from).collect())
}

/// Every event on the instance, newest first, optionally only those whose
/// kind starts with `kind` (`auth.` for every sign-in event).
///
/// # Errors
///
/// Returns an error when the database fails.
pub async fn trail(
    pool: &SqlitePool,
    kind: Option<&str>,
    page: Page,
) -> Result<Vec<EventRecord>, sqlx::Error> {
    let below = page.below();
    let count = page.count();
    let prefix = kind.unwrap_or_default();
    let rows = sqlx::query_as!(
        EventRow,
        r#"SELECT e.id AS "id!", e.at, e.kind, u.handle AS "handle?", u.display_name AS "display_name?",
                  e.via, e.agent AS "agent: bool", e.client, t.name AS "token?", e.project,
                  g.handle AS "group_handle?", e.revision, r.edit_hold AS "hold?",
                  r.model_diff AS "model_diff?", e.payload
           FROM events e
           LEFT JOIN users u ON u.id = e.actor_id
           LEFT JOIN access_tokens t ON t.id = e.token_id
           LEFT JOIN groups g ON g.id = e.group_id
           LEFT JOIN revisions r ON r.project_id = e.project_id AND r.number = e.revision
           WHERE e.id < ?1 AND substr(e.kind, 1, length(?2)) = ?2
           ORDER BY e.id DESC LIMIT ?3"#,
        below,
        prefix,
        count,
    )
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().map(EventRecord::from).collect())
}

/// Consecutive saves by one account under one edit hold: one entry of the
/// activity feed ("Ada edited drone: 14 changes, 10:02 to 10:19").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditSession {
    /// Who saved.
    pub actor: Option<EventActor>,
    /// `web` or `mcp`.
    pub via: String,
    /// Whether an AI agent saved.
    pub agent: bool,
    /// The MCP client's name.
    pub client: Option<String>,
    /// The first save's time.
    pub from: String,
    /// The last save's time.
    pub to: String,
    /// The first revision saved.
    pub first_revision: Option<i64>,
    /// The last revision saved.
    pub last_revision: Option<i64>,
    /// How many saves.
    pub saves: usize,
    /// Whether the first save created the project.
    pub created: bool,
    /// What the saves did, from the web app's undo labels and the MCP tools'
    /// names, oldest first, without repeats, at most a few. A hint of the
    /// client: [`EditSession::changes`] is what the server worked out.
    pub labels: Vec<String>,
    /// What the saves changed in model terms, summed over the session. Worked
    /// out by the server from the revisions' model diffs, so it covers MCP
    /// edits and does not depend on the client's hints.
    pub changes: ChangeCounts,
    /// The first changes of the session, oldest first, at most
    /// [`MAX_SESSION_CHANGES`]; `changes` counts them all.
    pub highlights: Vec<ModelChange>,
    /// The oldest event's id: the cursor to read further back from.
    pub first_event: i64,
    /// The newest event's id.
    pub last_event: i64,
}

/// One entry of the activity feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ActivityEntry {
    /// Saves, grouped by edit hold.
    Edits(EditSession),
    /// Anything else: a rename, a move, a membership change…
    Event(EventRecord),
}

/// A page of a project's activity feed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Activity {
    /// The entries, newest first.
    pub entries: Vec<ActivityEntry>,
    /// The event to read further back from (`before`), when there may be
    /// more.
    pub next: Option<i64>,
}

impl Activity {
    /// The feed page for `records`, read for `page`.
    #[must_use]
    pub fn of(records: Vec<EventRecord>, page: Page) -> Self {
        let full = i64::try_from(records.len()).is_ok_and(|read| read >= page.count());
        let next = full
            .then(|| records.last().map(|record| record.id))
            .flatten();
        Self {
            entries: group_activity(records),
            next,
        }
    }
}

/// Whether `record` is a save.
fn is_save(record: &EventRecord) -> bool {
    record.kind == Kind::ProjectSaved.as_str() || record.kind == Kind::ProjectCreated.as_str()
}

/// What a save did, in words: the web app's undo label, or the MCP tool.
fn save_label(record: &EventRecord) -> Option<String> {
    ["label", "tool"]
        .iter()
        .find_map(|key| record.payload.get(key).and_then(Value::as_str))
        .map(str::to_owned)
}

/// Whether save `record` continues `session`: the same account, the same
/// way, under the same edit hold.
fn continues(session: &EditSession, hold: Option<&str>, record: &EventRecord) -> bool {
    hold.is_some()
        && record.hold.as_deref() == hold
        && record.actor == session.actor
        && record.via == session.via
}

/// The feed's entries for `records` (newest first, as read): consecutive
/// saves under one edit hold become one [`EditSession`], everything else
/// stays one entry each.
#[must_use]
pub fn group_activity(records: Vec<EventRecord>) -> Vec<ActivityEntry> {
    let mut entries: Vec<ActivityEntry> = Vec::new();
    // The hold of the session the last entry is, if it is one.
    let mut open_hold: Option<String> = None;
    for record in records {
        if !is_save(&record) {
            open_hold = None;
            entries.push(ActivityEntry::Event(record));
            continue;
        }
        let label = save_label(&record);
        let created = record.kind == Kind::ProjectCreated.as_str();
        if let Some(ActivityEntry::Edits(session)) = entries.last_mut()
            && continues(session, open_hold.as_deref(), &record)
        {
            // Older than everything in the session so far.
            session.from.clone_from(&record.at);
            session.first_revision = record.revision.or(session.first_revision);
            session.saves = session.saves.saturating_add(1);
            session.created |= created;
            session.first_event = record.id;
            if let Some(model) = &record.model {
                session.changes = session.changes.plus(model.counts());
                let mut older = model.changes.clone();
                older.append(&mut session.highlights);
                older.truncate(MAX_SESSION_CHANGES);
                session.highlights = older;
            }
            if let Some(label) = label
                && !session.labels.contains(&label)
            {
                session.labels.insert(0, label);
                session.labels.truncate(MAX_SESSION_LABELS);
            }
            continue;
        }
        open_hold.clone_from(&record.hold);
        let (changes, highlights) = record.model.as_ref().map_or_else(
            || (ChangeCounts::default(), Vec::new()),
            |model| {
                let mut highlights = model.changes.clone();
                highlights.truncate(MAX_SESSION_CHANGES);
                (model.counts(), highlights)
            },
        );
        entries.push(ActivityEntry::Edits(EditSession {
            actor: record.actor,
            via: record.via,
            agent: record.agent,
            client: record.client,
            from: record.at.clone(),
            to: record.at,
            first_revision: record.revision,
            last_revision: record.revision,
            saves: 1,
            created,
            labels: label.into_iter().collect(),
            changes,
            highlights,
            first_event: record.id,
            last_event: record.id,
        }));
    }
    entries
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A stored event for the grouping tests.
    fn record(
        id: i64,
        kind: Kind,
        who: &str,
        hold: Option<&str>,
        label: Option<&str>,
    ) -> EventRecord {
        EventRecord {
            id,
            at: format!("2026-12-13T10:{id:02}:00.000Z"),
            kind: kind.as_str().to_owned(),
            actor: Some(EventActor {
                handle: who.to_owned(),
                display_name: who.to_owned(),
            }),
            via: "web".to_owned(),
            agent: false,
            client: None,
            token: None,
            project: Some("ada/drone".to_owned()),
            group: None,
            revision: matches!(kind, Kind::ProjectSaved | Kind::ProjectCreated).then_some(id),
            hold: hold.map(str::to_owned),
            model: None,
            payload: label.map_or_else(|| json!({}), |label| json!({ "label": label })),
        }
    }

    #[test]
    fn saves_under_one_hold_read_as_one_editing_session() {
        // Newest first, as read.
        let records = vec![
            record(6, Kind::ProjectSaved, "ada", Some("h2"), Some("Move node")),
            record(5, Kind::ProjectSaved, "ada", Some("h2"), None),
            record(4, Kind::ProjectRenamed, "ada", None, None),
            record(
                3,
                Kind::ProjectSaved,
                "ada",
                Some("h1"),
                Some("Rename component"),
            ),
            record(
                2,
                Kind::ProjectSaved,
                "ada",
                Some("h1"),
                Some("Add component"),
            ),
            record(
                1,
                Kind::ProjectCreated,
                "ada",
                Some("h1"),
                Some("Add component"),
            ),
        ];
        let entries = group_activity(records);
        assert_eq!(entries.len(), 3);
        let ActivityEntry::Edits(newest) = &entries[0] else {
            panic!("{:?}", entries[0]);
        };
        assert_eq!(newest.saves, 2);
        assert_eq!(
            (newest.first_revision, newest.last_revision),
            (Some(5), Some(6))
        );
        assert_eq!(newest.labels, ["Move node"]);
        assert!(!newest.created);
        assert!(
            matches!(&entries[1], ActivityEntry::Event(event) if event.kind == "project.renamed")
        );
        let ActivityEntry::Edits(first) = &entries[2] else {
            panic!("{:?}", entries[2]);
        };
        assert_eq!(first.saves, 3);
        assert!(first.created);
        assert_eq!(first.labels, ["Add component", "Rename component"]);
        assert_eq!(
            (first.from.as_str(), first.to.as_str()),
            ("2026-12-13T10:01:00.000Z", "2026-12-13T10:03:00.000Z")
        );
        assert_eq!((first.first_event, first.last_event), (1, 3));
    }

    #[test]
    fn other_people_and_other_holds_start_new_sessions() {
        let records = vec![
            record(4, Kind::ProjectSaved, "bob", Some("h1"), None),
            record(3, Kind::ProjectSaved, "ada", Some("h2"), None),
            record(2, Kind::ProjectSaved, "ada", None, None),
            record(1, Kind::ProjectSaved, "ada", None, None),
        ];
        let entries = group_activity(records);
        assert_eq!(entries.len(), 4, "{entries:?}");
    }

    #[test]
    fn a_session_lists_a_few_labels() {
        let labels: Vec<String> = (1..=12).map(|n| format!("Step {n}")).collect();
        let records = labels
            .iter()
            .enumerate()
            .rev()
            .map(|(n, label)| {
                let id = i64::try_from(n).unwrap() + 1;
                record(id, Kind::ProjectSaved, "ada", Some("h"), Some(label))
            })
            .collect();
        let entries = group_activity(records);
        let ActivityEntry::Edits(session) = &entries[0] else {
            panic!();
        };
        assert_eq!(session.saves, 12);
        assert_eq!(session.labels.len(), MAX_SESSION_LABELS);
        assert_eq!(session.labels[0], "Step 1");
    }
}
