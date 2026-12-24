//! Database mode (proposal 0007): every project, its content and its history
//! in one SQLite database (see [`crate::db`]).
//!
//! A project's content is a tree of directories and files. Every save stores
//! the whole tree as a new revision whose files point at blobs keyed by the
//! SHA-256 of their content, so a save adds blobs only for the files that
//! changed, and every earlier revision stays readable. The project's version
//! is its newest (head) revision's number and what tells the project from any
//! other at the same address; a save names the version it started from, and a
//! save based on an older one, or on another project, is refused.
//!
//! Locks stay in memory, as in folder mode, keyed by the project's address,
//! and every revision records the lock hold it was saved under. One writer
//! at a time: each read-check-write runs under one async mutex, so two saves
//! based on the same revision cannot both land.
//!
//! Deleting a project moves it to the trash: it disappears from every read
//! but keeps its address until it is restored or deleted for good.
//!
//! A project is created in its creator's namespace, the handle of their
//! account (see [`crate::accounts`]), or in a group they own, and every
//! revision is credited to the account that saved it, with the session or
//! access token it came through. Until projects get names of their own, a
//! project's name is its slug, as in folder mode.
//!
//! Every operation checks the caller's role on the project first
//! ([`crate::access`]): reading needs Viewer, editing Editor and managing
//! (members, visibility, rename, transfer, delete, restore) Owner. A project
//! the caller may not see answers as unknown. Renaming or moving a project,
//! and renaming the user or group whose namespace it is in, leaves its old
//! address in `project_redirects`.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::SystemTime;

use async_trait::async_trait;
use rhizome_core::Source;
use sha2::{Digest as _, Sha256};
use sqlx::SqlitePool;
use tokio::sync::Mutex;

use serde_json::{Map, Value};

use crate::access::{AccessContext, Action, Role, Visibility};
use crate::accounts::{
    AccountError, Accounts, Actor, Namespace, check_handle, is_unique_violation,
};
use crate::embeds::{EmbedLink, EmbedView, NewEmbedLink};
use crate::events::{self, Event, Kind, Origin};
use crate::history::{At, Baseline, NewBaseline, PastSnapshot, RevisionInfo, RevisionPage};
use crate::inboxes::Inboxes;
use crate::locks::{AcquireOutcome, HeartbeatOutcome, Holder, LockInfo, LockManager};
use crate::model_diffs;
use crate::storage::{
    self, ConfinedPathError, CreateProjectError, DeleteProjectError, FileEdit, FileWriteError,
    FileWriteResult, MutateProjectError, NO_PROJECT_VERSION, ProjectEntry, ProjectError,
    ProjectFile, ProjectFileJson, ReadFileError, RenameProjectError, WriteProjectError,
};
use crate::threads::{Cursors, Inbox, NewThread, Reason, Thread};
mod activity;
mod embeds;
mod history;
mod threads;

use crate::store::{
    LockOutcome, ManageError, MemberKind, ProjectAddress, ProjectMember, ProjectSnapshot,
    ProjectSummary, ReleaseOutcome, Store, TrashedProject,
};

/// One row of `projects`.
#[derive(Debug, Clone)]
struct ProjectRow {
    /// The row id revisions point at.
    id: i64,
    /// The namespace the project lives in.
    namespace: String,
    /// The project's slug within the namespace.
    slug: String,
    /// The display name.
    name: String,
    /// The newest revision's number: the project's version.
    head_revision: i64,
    /// When the project was created, RFC 3339.
    created_at: String,
    /// When it last changed, RFC 3339.
    updated_at: String,
    /// When it was moved to the trash, if it is there.
    deleted_at: Option<String>,
    /// Who may see it besides its members.
    visibility: String,
}

impl ProjectRow {
    /// Where the project lives.
    fn address(&self) -> ProjectAddress {
        ProjectAddress::new(&self.namespace, &self.slug)
    }

    /// Who may see it besides its members; private if the column holds
    /// anything unexpected.
    fn visibility(&self) -> Visibility {
        Visibility::parse(&self.visibility).unwrap_or(Visibility::Private)
    }

    /// `context`'s role on the project, if they may see it.
    fn role(&self, context: &AccessContext) -> Option<Role> {
        context.role(self.id, &self.namespace, self.visibility())
    }

    /// The project as listed to someone with `role` on it.
    fn summary(&self, role: Role) -> ProjectSummary {
        ProjectSummary {
            address: self.address(),
            namespace_display_name: None,
            name: self.name.clone(),
            created_at: self.created_at.clone(),
            updated_at: self.updated_at.clone(),
            visibility: self.visibility(),
            role,
        }
    }

    /// The version a save names as its base.
    fn version(&self) -> String {
        version_of(self.id, &self.created_at, self.head_revision)
    }
}

/// The version of a project at its revision `number`: the number, then what
/// tells this project from any other one that is or was at the same address.
/// The row id alone does not, since the id of a project deleted for good can
/// be given out again.
fn version_of(id: i64, created_at: &str, number: i64) -> String {
    let identity = storage::file_version(&format!("{id} {created_at}"));
    format!("{number}-{identity}")
}

/// One entry of a project's head revision.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    /// The file's content, or `None` for a directory.
    content: Option<String>,
    /// The number of the revision that gave the entry its content.
    changed_in: i64,
    /// When that revision was saved, RFC 3339.
    changed_at: String,
}

/// A project's tree as its head revision holds it: path to entry, sorted
/// by path, so parents come before their children.
type Head = BTreeMap<String, Entry>;

/// A tree about to be saved: path to a file's content, or `None` for a
/// directory.
type Tree = model_diffs::Tree;

/// Which files a save adds, changes and removes, as the audit trail
/// records them (directories left out).
fn file_changes(old: &Head, tree: &Tree) -> Value {
    let files = |paths: Vec<&String>| Value::from(paths.into_iter().cloned().collect::<Vec<_>>());
    let added = tree
        .iter()
        .filter(|(path, content)| content.is_some() && !old.contains_key(*path))
        .map(|(path, _)| path)
        .collect();
    let changed = tree
        .iter()
        .filter(|(path, content)| {
            content.is_some()
                && old
                    .get(*path)
                    .is_some_and(|entry| entry.content != **content)
        })
        .map(|(path, _)| path)
        .collect();
    let removed = old
        .iter()
        .filter(|(path, entry)| entry.content.is_some() && !tree.contains_key(*path))
        .map(|(path, _)| path)
        .collect();
    serde_json::json!({ "added": files(added), "changed": files(changed), "removed": files(removed) })
}

/// A save's details naming the MCP tool that made it.
fn tool_details(tool: &str) -> Map<String, Value> {
    let mut details = Map::new();
    details.insert("tool".to_owned(), Value::from(tool));
    details
}

/// The name of the model operation `result` applied, from the actions it
/// logged (`rename_component`).
fn op_name(result: &rhizome_core::mutation::MutationResult) -> String {
    result
        .actions
        .first()
        .and_then(|action| serde_json::to_value(action).ok())
        .and_then(|action| action.get("op").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| "update_model".to_owned())
}

/// The tree `head` holds, without its history.
fn tree_of(head: &Head) -> Tree {
    head.iter()
        .map(|(path, entry)| (path.clone(), entry.content.clone()))
        .collect()
}

/// The ancestors of a `/`-separated path, nearest first: `a/b/c` yields
/// `a/b`, then `a`.
fn ancestors(path: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(path.rsplit_once('/').map(|(dir, _)| dir), |dir| {
        dir.rsplit_once('/').map(|(parent, _)| parent)
    })
}

/// The current time, RFC 3339 with milliseconds.
fn now() -> String {
    storage::format_rfc3339_millis(storage::millis_since_epoch(SystemTime::now()))
}

/// The hex SHA-256 of `content`: its blob key.
fn sha256_hex(content: &str) -> String {
    use std::fmt::Write as _;
    Sha256::digest(content.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut hex, byte| {
            // Writing into a String cannot fail.
            let _ = write!(hex, "{byte:02x}");
            hex
        })
}

/// A database failure, as the storage errors carry it.
fn io(err: sqlx::Error) -> std::io::Error {
    std::io::Error::other(err)
}

/// An account lookup failure, as the storage errors carry it.
fn account_io(err: AccountError) -> std::io::Error {
    std::io::Error::other(err)
}

/// What a commit saves to.
#[derive(Clone, Copy)]
enum Target<'a> {
    /// The project in this row, as its next revision.
    Existing(&'a ProjectRow),
    /// A new project, seen by whom this says.
    New(Visibility),
}

/// Why `context` may not create a project at `project`, if they may not:
/// new projects go in the creator's own namespace (the handle of their
/// account) or in a group they own.
fn refuse_creation(project: &ProjectAddress, context: &AccessContext) -> Option<String> {
    match &context.person {
        None => Some("creating a project needs an account".to_owned()),
        Some(_) if context.may_create_in(&project.namespace) => None,
        Some(person) => Some(format!(
            "`{project}` is not in your namespace or a group you own: create projects as `{}/<slug>`",
            person.handle
        )),
    }
}

/// Why an operation on a project was refused.
#[derive(Debug)]
enum Denied {
    /// The caller may not see the project, or there is none: it answers as
    /// unknown.
    Hidden,
    /// The caller sees the project but lacks the role; carries why.
    Forbidden(String),
    /// The database failed.
    Io(std::io::Error),
}

impl Denied {
    /// The refusal for `action` on `project` by someone whose role is too
    /// low.
    fn too_low(project: &ProjectAddress, action: Action) -> Self {
        Self::Forbidden(match action {
            Action::Read => format!("you cannot see `{project}`"),
            Action::Edit => format!(
                "you can view `{project}` but not edit it: ask one of its owners for the Editor role"
            ),
            Action::Manage => format!("only the owners of `{project}` can do this"),
        })
    }
}

impl Denied {
    /// The refusal as one of the storage errors: `unknown` when the project
    /// is hidden, `forbidden` when the role is too low.
    fn into_error<E: From<std::io::Error>>(
        self,
        project: &ProjectAddress,
        unknown: impl FnOnce(String) -> E,
        forbidden: impl FnOnce(String) -> E,
    ) -> E {
        match self {
            Self::Hidden => unknown(project.to_string()),
            Self::Forbidden(reason) => forbidden(reason),
            Self::Io(err) => E::from(err),
        }
    }

    /// A refused read or lock: anything but a database failure answers as
    /// an unknown project.
    fn unknown(self, project: &ProjectAddress) -> ProjectError {
        self.into_error(project, ProjectError::Unknown, ProjectError::Unknown)
    }

    /// A refused management operation.
    fn manage(self, project: &ProjectAddress) -> ManageError {
        self.into_error(project, ManageError::Unknown, ManageError::Forbidden)
    }

    /// A refused file write, as the file tools report it.
    fn file_write(self, project: &ProjectAddress) -> FileWriteError {
        self.into_error(project, FileWriteError::Unknown, FileWriteError::Refused)
    }
}

/// `context`'s role on `row`, when it allows `action`.
///
/// # Errors
///
/// Returns [`Denied::Hidden`] when they may not see the project and
/// [`Denied::Forbidden`] when their role is too low.
fn allowed(row: &ProjectRow, context: &AccessContext, action: Action) -> Result<Role, Denied> {
    let role = row.role(context).ok_or(Denied::Hidden)?;
    if role < action.needs() {
        return Err(Denied::too_low(&row.address(), action));
    }
    Ok(role)
}

/// Validates the entries of a whole-tree save into the tree to store, by
/// folder mode's rules: paths are confined to the project, duplicates are
/// refused, and every file's ancestors must be listed as directories. A
/// directory's missing ancestors are added, as creating it on disk would.
///
/// # Errors
///
/// Returns [`WriteProjectError::Malformed`] for unwritable paths.
fn plan_tree(files: &[ProjectFileJson]) -> Result<Tree, WriteProjectError> {
    let mut tree = Tree::new();
    for file in files {
        let path = storage::normalize_relative(&file.path).map_err(|err| match err {
            ConfinedPathError::Outside => WriteProjectError::Malformed(format!(
                "path `{}` must be relative and stay inside the project",
                file.path
            )),
            ConfinedPathError::Excluded => WriteProjectError::Malformed(format!(
                "path `{}` traverses a hidden entry or symlink",
                file.path
            )),
        })?;
        if path.is_empty() {
            return Err(WriteProjectError::Malformed(
                "path must not be the project root itself".to_owned(),
            ));
        }
        if tree.insert(path.clone(), file.content.clone()).is_some() {
            return Err(WriteProjectError::Malformed(format!(
                "two entries resolve to the same path `{path}`"
            )));
        }
    }
    let mut missing = Vec::new();
    for (path, content) in &tree {
        for dir in ancestors(path) {
            match (tree.get(dir), content) {
                (Some(None), _) => {}
                (Some(Some(_)), _) => {
                    return Err(WriteProjectError::Malformed(format!(
                        "parent `{dir}` of `{path}` is a file, not a directory"
                    )));
                }
                (None, Some(_)) => {
                    return Err(WriteProjectError::Malformed(format!(
                        "file `{path}` has no parent directory entry for `{dir}`"
                    )));
                }
                (None, None) => missing.push(dir.to_owned()),
            }
        }
    }
    tree.extend(missing.into_iter().map(|dir| (dir, None)));
    Ok(tree)
}

/// Puts `content` at `path` in `tree`, adding its missing parent
/// directories.
///
/// # Errors
///
/// Returns [`FileWriteError::Refused`] when a parent is a file.
fn put_file(tree: &mut Tree, path: &str, content: String) -> Result<(), FileWriteError> {
    for dir in ancestors(path) {
        match tree.get(dir) {
            Some(None) => {}
            Some(Some(_)) => {
                return Err(FileWriteError::Refused(format!(
                    "parent `{dir}` of `{path}` is a file, not a directory"
                )));
            }
            None => {
                tree.insert(dir.to_owned(), None);
            }
        }
    }
    tree.insert(path.to_owned(), Some(content));
    Ok(())
}

/// The entries of `head` as a read answers them, parents first.
fn files_of(head: Head) -> Vec<ProjectFile> {
    head.into_iter()
        .map(|(path, entry)| {
            let updated_at = entry.content.is_some().then_some(entry.changed_at);
            ProjectFile {
                path,
                content: entry.content,
                updated_at,
            }
        })
        .collect()
}

/// The compile sources in `head` (see [`storage::is_compile_source`]).
fn sources_of(head: &Head) -> Vec<Source> {
    head.iter()
        .filter_map(|(path, entry)| {
            let content = entry.content.as_ref()?;
            storage::is_compile_source(path).then(|| Source {
                filename: path.clone(),
                content: content.clone(),
            })
        })
        .collect()
}

/// Database mode: every project, its content and its history in SQLite, with
/// locks in memory.
#[derive(Debug, Clone)]
pub struct DatabaseStore {
    /// The database.
    pool: SqlitePool,
    /// The accounts in the same database.
    accounts: Accounts,
    /// Who holds which project, keyed by address.
    locks: LockManager,
    /// Held across every read-check-write: one writer at a time.
    writer: Arc<Mutex<()>>,
    /// Tells the sockets of an account that its inbox changed.
    inboxes: Arc<Inboxes>,
}

impl DatabaseStore {
    /// A store over `pool`, whose schema is current (see [`crate::db`]).
    #[must_use]
    pub fn new(pool: SqlitePool) -> Self {
        Self {
            accounts: Accounts::new(pool.clone()),
            pool,
            locks: LockManager::new(),
            writer: Arc::new(Mutex::new(())),
            inboxes: Arc::default(),
        }
    }

    /// The project at `project`, in the trash or not.
    async fn find(&self, project: &ProjectAddress) -> Result<Option<ProjectRow>, sqlx::Error> {
        sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at,
                    visibility
             FROM projects WHERE namespace = ? AND slug = ?",
            project.namespace,
            project.slug,
        )
        .fetch_optional(&self.pool)
        .await
    }

    /// The project at `project`, unless it is in the trash.
    async fn live(&self, project: &ProjectAddress) -> Result<Option<ProjectRow>, sqlx::Error> {
        Ok(self
            .find(project)
            .await?
            .filter(|row| row.deleted_at.is_none()))
    }

    /// The tree of `row`'s head revision.
    async fn head(&self, row: &ProjectRow) -> Result<Head, sqlx::Error> {
        self.tree_at(row.id, row.head_revision).await
    }

    /// The tree of revision `number` of the project with row id
    /// `project_id`; empty when there is no such revision.
    async fn tree_at(&self, project_id: i64, number: i64) -> Result<Head, sqlx::Error> {
        let entries = sqlx::query!(
            r#"SELECT rf.path, b.content AS "content?", rf.changed_in, changed.created_at AS changed_at
               FROM revisions head
               JOIN revision_files rf ON rf.revision_id = head.id
               LEFT JOIN blobs b ON b.sha256 = rf.blob
               JOIN revisions changed
                 ON changed.project_id = head.project_id AND changed.number = rf.changed_in
               WHERE head.project_id = ? AND head.number = ?"#,
            project_id,
            number,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(entries
            .into_iter()
            .map(|entry| {
                (
                    entry.path,
                    Entry {
                        content: entry.content,
                        changed_in: entry.changed_in,
                        changed_at: entry.changed_at,
                    },
                )
            })
            .collect())
    }

    /// What `viewer`'s roles depend on.
    async fn context(&self, viewer: Option<&Actor>) -> Result<AccessContext, std::io::Error> {
        self.accounts
            .access_context(viewer.map(|actor| actor.user_id))
            .await
            .map_err(account_io)
    }

    /// The live project at `project` with `viewer`'s context and role, when
    /// that role allows `action`.
    ///
    /// # Errors
    ///
    /// Returns [`Denied::Hidden`] when there is no such project or the
    /// viewer may not see it, and [`Denied::Forbidden`] when they see it
    /// but their role is too low.
    async fn authorized(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        action: Action,
    ) -> Result<(ProjectRow, AccessContext, Role), Denied> {
        let row = self
            .live(project)
            .await
            .map_err(|err| Denied::Io(io(err)))?
            .ok_or(Denied::Hidden)?;
        let context = self.context(viewer).await.map_err(Denied::Io)?;
        let role = allowed(&row, &context, action)?;
        Ok((row, context, role))
    }

    /// Like [`Self::authorized`], also reading the head tree.
    async fn authorized_with_head(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        action: Action,
    ) -> Result<(ProjectRow, Role, Head), Denied> {
        let (row, _, role) = self.authorized(project, viewer, action).await?;
        let head = self.head(&row).await.map_err(|err| Denied::Io(io(err)))?;
        Ok((row, role, head))
    }

    /// Drops the redirect at `address`, inside `tx`: a project lives there
    /// now.
    async fn drop_redirect(
        tx: &mut sqlx::SqliteConnection,
        address: &ProjectAddress,
    ) -> Result<(), sqlx::Error> {
        sqlx::query!(
            "DELETE FROM project_redirects WHERE namespace = ? AND slug = ?",
            address.namespace,
            address.slug,
        )
        .execute(&mut *tx)
        .await?;
        Ok(())
    }

    /// Records `old` as an address of project `project_id` and drops any
    /// redirect at `new`, where the project lives now, inside `tx`.
    async fn redirect(
        tx: &mut sqlx::SqliteConnection,
        project_id: i64,
        old: &ProjectAddress,
        new: &ProjectAddress,
        now: &str,
    ) -> Result<(), sqlx::Error> {
        Self::drop_redirect(tx, new).await?;
        sqlx::query!(
            "INSERT INTO project_redirects (namespace, slug, project_id, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT (namespace, slug) DO UPDATE
             SET project_id = excluded.project_id, created_at = excluded.created_at",
            old.namespace,
            old.slug,
            project_id,
            now,
        )
        .execute(&mut *tx)
        .await?;
        Ok(())
    }

    /// Moves project `row` to `target` (its name follows the slug) and
    /// leaves its old address behind as a redirect, recording it as `kind`
    /// done by `origin`.
    async fn relocate(
        &self,
        row: &ProjectRow,
        target: &ProjectAddress,
        now: &str,
        (origin, kind): (&Origin, Kind),
    ) -> Result<(), sqlx::Error> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!(
            "UPDATE projects SET namespace = ?, slug = ?, name = ?, updated_at = ? WHERE id = ?",
            target.namespace,
            target.slug,
            target.slug,
            now,
            row.id,
        )
        .execute(&mut *tx)
        .await?;
        Self::redirect(&mut tx, row.id, &row.address(), target, now).await?;
        let event = Event::new(kind)
            .project(row.id, target)
            .with("from", row.address().to_string())
            .with("to", target.to_string());
        events::record(&mut tx, origin, event).await?;
        tx.commit().await
    }

    /// The project in the trash at `project`, when `viewer` owns it: only
    /// owners see their trash.
    ///
    /// # Errors
    ///
    /// Returns [`ProjectError::Unknown`] otherwise.
    async fn trashed(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectRow, ProjectError> {
        let row = self
            .find(project)
            .await
            .map_err(io)?
            .filter(|row| row.deleted_at.is_some())
            .ok_or_else(|| ProjectError::Unknown(project.to_string()))?;
        let context = self.context(viewer).await?;
        if row.role(&context) != Some(Role::Owner) {
            return Err(ProjectError::Unknown(project.to_string()));
        }
        Ok(row)
    }

    /// The user or group with `handle`, to grant a role on `row` to.
    ///
    /// # Errors
    ///
    /// Returns [`ManageError::UnknownHandle`] when there is none and
    /// [`ManageError::Invalid`] for the namespace the project is in, whose
    /// owners own it already.
    async fn member(&self, row: &ProjectRow, handle: &str) -> Result<Namespace, ManageError> {
        let member = self
            .accounts
            .namespace(handle)
            .await
            .map_err(account_io)?
            .ok_or_else(|| ManageError::UnknownHandle(handle.to_owned()))?;
        if member.handle() == row.namespace {
            return Err(ManageError::Invalid(format!(
                "`{}` is in the `{handle}` namespace: its owners own it already",
                row.address()
            )));
        }
        Ok(member)
    }

    /// The display name of whoever other than `holder` holds `address`.
    fn held_elsewhere(&self, address: &ProjectAddress, holder: &Holder) -> Option<String> {
        self.locks
            .get(&address.to_string())
            .filter(|info| info.holder.id != holder.id)
            .map(|info| info.holder.name)
    }

    /// Takes (or renews) `project`'s lock for `holder`, as every write does
    /// first; `Err` carries the display name of whoever holds it instead.
    fn take_lock(&self, project: &ProjectAddress, holder: &Holder) -> Result<(), String> {
        match self.locks.acquire(&project.to_string(), holder) {
            AcquireOutcome::Acquired | AcquireOutcome::Renewed => Ok(()),
            AcquireOutcome::Refused { holder } => Err(holder.name),
        }
    }

    /// Lists `tree`'s entries as revision `revision_id` (number `number`),
    /// inside `tx`, adding the blobs it needs. Entries unchanged since `old`
    /// keep the revision they last changed in.
    async fn store_tree(
        tx: &mut sqlx::SqliteConnection,
        revision_id: i64,
        number: i64,
        old: &Head,
        tree: &Tree,
    ) -> Result<(), sqlx::Error> {
        for (path, content) in tree {
            let blob = match content {
                Some(content) => {
                    let sha = sha256_hex(content);
                    sqlx::query!(
                        "INSERT OR IGNORE INTO blobs (sha256, content) VALUES (?, ?)",
                        sha,
                        content,
                    )
                    .execute(&mut *tx)
                    .await?;
                    Some(sha)
                }
                None => None,
            };
            let changed_in = old
                .get(path)
                .filter(|entry| entry.content == *content)
                .map_or(number, |entry| entry.changed_in);
            sqlx::query!(
                "INSERT INTO revision_files (revision_id, path, blob, changed_in) VALUES (?, ?, ?, ?)",
                revision_id,
                path,
                blob,
                changed_in,
            )
            .execute(&mut *tx)
            .await?;
        }
        Ok(())
    }

    /// Saves `tree` as `project`'s next revision, by `holder`, creating the
    /// project when `target` says it is new. `old` is the head the tree
    /// replaces, so unchanged files keep the revision they last changed in.
    /// The save's event carries `details` (what the save did, from the web
    /// app's hints or the MCP tool) and the files it changed. Restarts the
    /// holder's idle timer and returns the project's new version.
    async fn commit(
        &self,
        project: &ProjectAddress,
        target: Target<'_>,
        holder: &Holder,
        (old, tree): (&Head, &Tree),
        details: Map<String, Value>,
    ) -> Result<String, sqlx::Error> {
        let key = project.to_string();
        let now = now();
        let hold = self
            .locks
            .get(&key)
            .filter(|lock| lock.holder.id == holder.id)
            .map(|lock| lock.hold);
        let (via, agent) = if holder.is_mcp() {
            ("mcp", 1_i64)
        } else {
            ("web", 0_i64)
        };

        let mut tx = self.pool.begin().await?;
        let (project_id, created_at, number, kind) = match target {
            Target::Existing(row) => {
                let number = row.head_revision.saturating_add(1);
                (row.id, row.created_at.as_str(), number, Kind::ProjectSaved)
            }
            Target::New(visibility) => {
                let visibility = visibility.as_str();
                let id = sqlx::query_scalar!(
                    "INSERT INTO projects (namespace, slug, name, head_revision, created_at, updated_at,
                                           visibility)
                     VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING id",
                    project.namespace,
                    project.slug,
                    project.slug,
                    now,
                    now,
                    visibility,
                )
                .fetch_one(&mut *tx)
                .await?;
                // A project that comes to live here takes the address over
                // from any project that used to.
                Self::drop_redirect(&mut tx, project).await?;
                (id, now.as_str(), 1, Kind::ProjectCreated)
            }
        };
        let actor = holder.actor.as_ref();
        let author_id = actor.map(|actor| actor.user_id);
        let session_id = actor.and_then(|actor| actor.session_id);
        let token_id = actor.and_then(|actor| actor.token_id);
        let client = actor.and_then(|actor| actor.client.as_deref());
        // What the save changed in model terms, against the revision before.
        let model_diff = model_diffs::to_json(&model_diffs::diff_trees(
            &tree_of(old),
            tree,
            &model_diffs::renames_of(&details),
        ));
        let revision_id = sqlx::query_scalar!(
            "INSERT INTO revisions (project_id, number, author, holder, via, agent, edit_hold, created_at,
                                    author_id, session_id, token_id, client, model_diff)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id AS \"id!\"",
            project_id,
            number,
            holder.name,
            holder.id,
            via,
            agent,
            hold,
            now,
            author_id,
            session_id,
            token_id,
            client,
            model_diff,
        )
        .fetch_one(&mut *tx)
        .await?;
        Self::store_tree(&mut tx, revision_id, number, old, tree).await?;
        threads::follow_save(&mut tx, project_id, &details, tree).await?;
        sqlx::query!(
            "UPDATE projects SET head_revision = ?, updated_at = ? WHERE id = ?",
            number,
            now,
            project_id,
        )
        .execute(&mut *tx)
        .await?;
        let event = Event::new(kind)
            .project(project_id, project)
            .revision(number)
            .with_all(details)
            .with("files", file_changes(old, tree));
        events::record(&mut tx, &Origin::of(holder), event).await?;
        tx.commit().await?;

        let _ = self.locks.note_edit(&key, holder);
        Ok(version_of(project_id, created_at, number))
    }

    /// The lock `project` is held under, with the project's version: what a
    /// successful lock or heartbeat answers.
    fn held(&self, project: &ProjectAddress, row: &ProjectRow) -> LockOutcome {
        // No lock left means its lease ran out between the two calls.
        self.locks
            .get(&project.to_string())
            .map_or(LockOutcome::Refused { holder: None }, |lock| {
                LockOutcome::Held {
                    lock,
                    version: row.version(),
                }
            })
    }
}

#[async_trait]
impl Store for DatabaseStore {
    fn mode(&self) -> &'static str {
        "database"
    }

    fn accounts(&self) -> Option<Accounts> {
        Some(self.accounts.clone())
    }

    fn database_pool(&self) -> Option<&SqlitePool> {
        Some(&self.pool)
    }

    async fn list_projects(&self, viewer: Option<&Actor>) -> anyhow::Result<Vec<ProjectSummary>> {
        let context = self.context(viewer).await?;
        let rows = sqlx::query!(
            r#"SELECT p.id, p.namespace, p.slug, p.name, p.created_at, p.updated_at, p.visibility,
                      COALESCE(u.display_name, g.display_name) AS "namespace_display_name?"
               FROM projects p
               LEFT JOIN users u ON u.handle = p.namespace
               LEFT JOIN groups g ON g.handle = p.namespace
               WHERE p.deleted_at IS NULL ORDER BY p.namespace, p.slug"#,
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let visibility = Visibility::parse(&row.visibility).unwrap_or(Visibility::Private);
                let role = context.role(row.id, &row.namespace, visibility)?;
                Some(ProjectSummary {
                    address: ProjectAddress::new(&row.namespace, &row.slug),
                    namespace_display_name: row.namespace_display_name,
                    name: row.name,
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    visibility,
                    role,
                })
            })
            .collect())
    }

    async fn project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        let (row, _, role) = self
            .authorized(project, viewer, Action::Read)
            .await
            .map_err(|denied| denied.unknown(project))?;
        Ok(row.summary(role))
    }

    async fn read_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSnapshot, ProjectError> {
        let (row, role, head) = self
            .authorized_with_head(project, viewer, Action::Read)
            .await
            .map_err(|denied| denied.unknown(project))?;
        Ok(ProjectSnapshot {
            summary: row.summary(role),
            version: row.version(),
            files: files_of(head),
        })
    }

    async fn project_version(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<String, ProjectError> {
        let (row, _, _) = self
            .authorized(project, viewer, Action::Read)
            .await
            .map_err(|denied| denied.unknown(project))?;
        Ok(row.version())
    }

    async fn moved_to(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> anyhow::Result<Option<ProjectAddress>> {
        let row = sqlx::query_as!(
            ProjectRow,
            "SELECT p.id, p.namespace, p.slug, p.name, p.head_revision, p.created_at, p.updated_at,
                    p.deleted_at, p.visibility
             FROM project_redirects r JOIN projects p ON p.id = r.project_id
             WHERE r.namespace = ? AND r.slug = ? AND p.deleted_at IS NULL",
            project.namespace,
            project.slug,
        )
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let context = self.context(viewer).await?;
        Ok(row.role(&context).map(|_| row.address()))
    }

    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo> {
        self.locks.get(&project.to_string())
    }

    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let row = match self
            .authorized(project, holder.actor.as_ref(), Action::Edit)
            .await
        {
            Ok((row, _, _)) => row,
            Err(Denied::Forbidden(reason)) => return Ok(LockOutcome::Forbidden(reason)),
            Err(denied) => return Err(denied.unknown(project)),
        };
        if let AcquireOutcome::Refused { holder } = self.locks.acquire(&project.to_string(), holder)
        {
            return Ok(LockOutcome::Refused {
                holder: Some(holder),
            });
        }
        Ok(self.held(project, &row))
    }

    async fn heartbeat(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let key = project.to_string();
        let row = match self
            .authorized(project, holder.actor.as_ref(), Action::Edit)
            .await
        {
            Ok((row, _, _)) => row,
            // Someone who lost the Editor role (or the project) while
            // holding it lets go at their next heartbeat.
            Err(Denied::Forbidden(reason)) => {
                let _ = self.locks.release_if_held_by(&key, holder);
                return Ok(LockOutcome::Forbidden(reason));
            }
            Err(Denied::Hidden) => {
                let _ = self.locks.release_if_held_by(&key, holder);
                return Err(ProjectError::Unknown(key));
            }
            Err(Denied::Io(err)) => return Err(ProjectError::Io(err)),
        };
        match self.locks.heartbeat(&key, holder) {
            HeartbeatOutcome::Renewed => Ok(self.held(project, &row)),
            HeartbeatOutcome::NotHeld { holder } => Ok(LockOutcome::Refused { holder }),
        }
    }

    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError> {
        let key = project.to_string();
        // Letting go of one's own lock is always fine; who else holds the
        // project is only for those who may see it.
        let released = self.locks.release_if_held_by(&key, holder);
        self.authorized(project, holder.actor.as_ref(), Action::Read)
            .await
            .map_err(|denied| denied.unknown(project))?;
        if released {
            return Ok(ReleaseOutcome::Released);
        }
        Ok(self
            .locks
            .get(&key)
            .map_or(ReleaseOutcome::Released, |info| {
                ReleaseOutcome::HeldByOther {
                    holder: info.holder,
                }
            }))
    }

    async fn save_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
        hints: Map<String, Value>,
        visibility: Option<Visibility>,
    ) -> Result<String, WriteProjectError> {
        let tree = plan_tree(&files)?;
        let _writing = self.writer.lock().await;
        let existing = self.find(project).await.map_err(io)?;
        let context = self.context(holder.actor.as_ref()).await?;
        match &existing {
            Some(row) if row.deleted_at.is_none() => {
                allowed(row, &context, Action::Edit).map_err(|denied| {
                    denied.into_error(
                        project,
                        WriteProjectError::Unknown,
                        WriteProjectError::Forbidden,
                    )
                })?;
            }
            None if !storage::is_address(&project.slug) => {
                return Err(WriteProjectError::Unknown(project.to_string()));
            }
            // A save based on some version of the project never creates it:
            // it was deleted for good or moved since.
            None if base_version
                .as_ref()
                .is_some_and(|base| base != NO_PROJECT_VERSION) =>
            {
                return Err(WriteProjectError::StaleVersion {
                    current: NO_PROJECT_VERSION.to_owned(),
                });
            }
            Some(_) | None => {
                if let Some(reason) = refuse_creation(project, &context) {
                    return Err(WriteProjectError::Forbidden(reason));
                }
                if existing.is_some() {
                    return Err(WriteProjectError::Trashed(project.to_string()));
                }
            }
        }
        self.take_lock(project, holder)
            .map_err(|name| WriteProjectError::Locked {
                project: project.to_string(),
                holder: name,
            })?;
        let current = existing
            .as_ref()
            .map_or_else(|| NO_PROJECT_VERSION.to_owned(), ProjectRow::version);
        if base_version.is_some_and(|base| base != current) {
            return Err(WriteProjectError::StaleVersion { current });
        }
        let head = match &existing {
            Some(row) => self.head(row).await.map_err(io)?,
            None => Head::new(),
        };
        // A save that changes nothing adds no revision.
        if existing.is_some() && tree_of(&head) == tree {
            let _ = self.locks.note_edit(&project.to_string(), holder);
            return Ok(current);
        }
        let target = existing.as_ref().map_or_else(
            || Target::New(visibility.unwrap_or(Visibility::DEFAULT)),
            Target::Existing,
        );
        let version = self
            .commit(project, target, holder, (&head, &tree), hints)
            .await
            .map_err(io)?;
        Ok(version)
    }

    async fn rename_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        name: &str,
    ) -> Result<ProjectSummary, RenameProjectError> {
        let Some(new_slug) = storage::project_slug(name) else {
            return Err(RenameProjectError::InvalidName(name.to_owned()));
        };
        let _writing = self.writer.lock().await;
        let (row, _, role) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| {
                denied.into_error(
                    project,
                    RenameProjectError::Unknown,
                    RenameProjectError::Forbidden,
                )
            })?;
        let target = ProjectAddress::new(&project.namespace, &new_slug);
        if target == *project {
            return self.held_elsewhere(project, holder).map_or_else(
                || Ok(row.summary(role)),
                |name| Err(RenameProjectError::Locked { holder: name }),
            );
        }
        if let Some(name) = self.held_elsewhere(&target, holder) {
            return Err(RenameProjectError::Locked { holder: name });
        }
        match self.find(&target).await.map_err(io)? {
            Some(taken) if taken.deleted_at.is_some() => {
                return Err(RenameProjectError::Trashed(new_slug));
            }
            Some(_) => return Err(RenameProjectError::Exists(new_slug)),
            None => {}
        }
        self.take_lock(project, holder)
            .map_err(|name| RenameProjectError::Locked { holder: name })?;
        let now = now();
        let moved = self
            .relocate(
                &row,
                &target,
                &now,
                (&Origin::of(holder), Kind::ProjectRenamed),
            )
            .await;
        // The project has moved (or failed to): the new address starts free.
        self.locks.release(&project.to_string());
        moved.map_err(io)?;
        Ok(ProjectSummary {
            address: target,
            namespace_display_name: None,
            name: new_slug,
            created_at: row.created_at.clone(),
            updated_at: now,
            visibility: row.visibility(),
            role,
        })
    }

    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError> {
        let _writing = self.writer.lock().await;
        let (row, _, _) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| {
                denied.into_error(
                    project,
                    DeleteProjectError::Unknown,
                    DeleteProjectError::Forbidden,
                )
            })?;
        self.take_lock(project, holder)
            .map_err(|name| DeleteProjectError::Locked { holder: name })?;
        let deleted = async {
            let now = now();
            let mut tx = self.pool.begin().await?;
            sqlx::query!(
                "UPDATE projects SET deleted_at = ? WHERE id = ?",
                now,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
            let event = Event::new(Kind::ProjectDeleted).project(row.id, project);
            events::record(&mut tx, &Origin::of(holder), event).await?;
            tx.commit().await
        }
        .await;
        self.locks.release(&project.to_string());
        deleted.map_err(io)?;
        Ok(())
    }

    async fn trashed_projects(
        &self,
        viewer: Option<&Actor>,
    ) -> anyhow::Result<Vec<TrashedProject>> {
        let context = self.context(viewer).await?;
        let rows = sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at,
                    visibility
             FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, namespace, slug",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter(|row| row.role(&context) == Some(Role::Owner))
            .filter_map(|row| {
                let deleted_at = row.deleted_at.clone()?;
                Some(TrashedProject {
                    summary: row.summary(Role::Owner),
                    deleted_at,
                })
            })
            .collect())
    }

    async fn restore_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        let _writing = self.writer.lock().await;
        let row = self.trashed(project, viewer).await?;
        let mut tx = self.pool.begin().await.map_err(io)?;
        sqlx::query!("UPDATE projects SET deleted_at = NULL WHERE id = ?", row.id)
            .execute(&mut *tx)
            .await
            .map_err(io)?;
        let event = Event::new(Kind::ProjectRestored).project(row.id, project);
        events::record(&mut tx, &Origin::of_actor(viewer), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        Ok(row.summary(Role::Owner))
    }

    async fn purge_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<(), ProjectError> {
        let _writing = self.writer.lock().await;
        let row = self.trashed(project, viewer).await?;
        let mut tx = self.pool.begin().await.map_err(io)?;
        // Revisions, their file lists, grants and redirects go with the
        // project (ON DELETE CASCADE); blobs no other revision uses go after
        // them.
        sqlx::query!("DELETE FROM projects WHERE id = ?", row.id)
            .execute(&mut *tx)
            .await
            .map_err(io)?;
        sqlx::query!(
            "DELETE FROM blobs WHERE NOT EXISTS
             (SELECT 1 FROM revision_files rf WHERE rf.blob = blobs.sha256)"
        )
        .execute(&mut *tx)
        .await
        .map_err(io)?;
        // Recorded first: event ids are not reused while a newer event
        // exists. It names the address but not the project's id, which the
        // next new project may get.
        let event = Event::new(Kind::ProjectPurged).purged_project(project);
        events::record(&mut tx, &Origin::of_actor(viewer), event)
            .await
            .map_err(io)?;
        let notified = Self::erase_trail(&mut tx, row.id).await.map_err(io)?;
        tx.commit().await.map_err(io)?;
        self.inboxes.changed(notified);
        Ok(())
    }

    async fn activity(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        page: events::Page,
    ) -> Result<events::Activity, ProjectError> {
        let (row, _, role) = self
            .authorized(project, viewer, Action::Read)
            .await
            .map_err(|denied| denied.unknown(project))?;
        let records = events::project_events(&self.pool, row.id, role == Role::Owner, page)
            .await
            .map_err(io)?;
        Ok(events::Activity::of(records, page))
    }

    async fn revisions(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        page: RevisionPage,
    ) -> Result<Vec<RevisionInfo>, ManageError> {
        self.list_revisions(project, viewer, page).await
    }

    async fn revision(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        number: i64,
    ) -> Result<RevisionInfo, ManageError> {
        self.one_revision(project, viewer, number).await
    }

    async fn read_project_at(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        at: &At,
    ) -> Result<PastSnapshot, ManageError> {
        self.snapshot_at(project, viewer, at).await
    }

    async fn restore_revision(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        number: i64,
    ) -> Result<String, ManageError> {
        self.restore(project, holder, number).await
    }

    async fn baselines(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Baseline>, ManageError> {
        self.list_baselines(project, viewer).await
    }

    async fn create_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        baseline: NewBaseline,
    ) -> Result<Baseline, ManageError> {
        self.add_baseline(project, holder, baseline).await
    }

    async fn delete_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        slug: &str,
    ) -> Result<(), ManageError> {
        self.remove_baseline(project, holder, slug).await
    }

    async fn cursors(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Cursors>, ManageError> {
        self.thread_cursors(project, viewer).await.map(Some)
    }

    async fn embed_links(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<EmbedLink>, ManageError> {
        self.list_embed_links(project, viewer).await
    }

    async fn create_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        link: NewEmbedLink,
    ) -> Result<(String, EmbedLink), ManageError> {
        self.add_embed_link(project, holder, link).await
    }

    async fn revoke_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        id: i64,
    ) -> Result<(), ManageError> {
        self.remove_embed_link(project, holder, id).await
    }

    async fn embed_view(&self, token: &str) -> Result<Option<EmbedView>, ManageError> {
        self.read_embed(token).await
    }

    async fn threads(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Thread>, ManageError> {
        self.list_threads(project, viewer).await
    }

    async fn create_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: NewThread,
    ) -> Result<Thread, ManageError> {
        self.start_thread(project, holder, thread).await
    }

    async fn reply_to_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        body: String,
    ) -> Result<Thread, ManageError> {
        self.add_reply(project, holder, thread, &body).await
    }

    async fn move_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        anchor: crate::threads::Anchor,
    ) -> Result<Thread, ManageError> {
        self.set_anchor(project, holder, thread, anchor).await
    }

    async fn resolve_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        resolved: bool,
    ) -> Result<Thread, ManageError> {
        self.set_resolved(project, holder, thread, resolved).await
    }

    async fn edit_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
        body: String,
    ) -> Result<Thread, ManageError> {
        self.change_comment(project, holder, comment, &body).await
    }

    async fn delete_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
    ) -> Result<Thread, ManageError> {
        self.remove_comment(project, holder, comment).await
    }

    async fn delete_activity_event(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        event: i64,
    ) -> Result<(), ManageError> {
        self.remove_event(project, holder, event).await
    }

    async fn inbox(&self, actor: &Actor, page: events::Page) -> Result<Inbox, ManageError> {
        self.read_inbox(actor, page).await
    }

    async fn mark_read(&self, actor: &Actor, ids: Option<Vec<i64>>) -> Result<i64, ManageError> {
        self.mark_inbox_read(actor, ids).await
    }

    async fn unread(&self, actor: &Actor) -> Result<i64, ManageError> {
        self.count_unread(actor.user_id).await
    }

    fn inboxes(&self) -> Option<&Inboxes> {
        Some(&self.inboxes)
    }

    async fn set_visibility(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        visibility: Visibility,
    ) -> Result<ProjectSummary, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _, role) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| denied.manage(project))?;
        let name = visibility.as_str();
        if row.visibility != name {
            let mut tx = self.pool.begin().await.map_err(io)?;
            sqlx::query!(
                "UPDATE projects SET visibility = ? WHERE id = ?",
                name,
                row.id,
            )
            .execute(&mut *tx)
            .await
            .map_err(io)?;
            let event = Event::new(Kind::ProjectVisibilityChanged)
                .project(row.id, project)
                .with("from", row.visibility.clone())
                .with("to", name);
            events::record(&mut tx, &Origin::of(holder), event)
                .await
                .map_err(io)?;
            tx.commit().await.map_err(io)?;
        }
        Ok(ProjectSummary {
            visibility,
            ..row.summary(role)
        })
    }

    async fn transfer_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        namespace: &str,
    ) -> Result<ProjectSummary, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, context, role) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| denied.manage(project))?;
        if namespace == project.namespace {
            return Ok(row.summary(role));
        }
        if !context.may_create_in(namespace) {
            return Err(ManageError::Forbidden(format!(
                "you can move projects only to your own namespace or a group you own, not `{namespace}`"
            )));
        }
        let target = ProjectAddress::new(namespace, &project.slug);
        for address in [project, &target] {
            if let Some(name) = self.held_elsewhere(address, holder) {
                return Err(ManageError::Locked { holder: name });
            }
        }
        match self.find(&target).await.map_err(io)? {
            Some(taken) if taken.deleted_at.is_some() => {
                return Err(ManageError::Trashed(target.to_string()));
            }
            Some(_) => return Err(ManageError::Exists(target.to_string())),
            None => {}
        }
        let now = now();
        let moved = self
            .relocate(
                &row,
                &target,
                &now,
                (&Origin::of(holder), Kind::ProjectMoved),
            )
            .await;
        self.locks.release(&project.to_string());
        moved.map_err(io)?;
        Ok(ProjectSummary {
            address: target,
            updated_at: now,
            // They own the namespace it moved to.
            role: Role::Owner,
            ..row.summary(role)
        })
    }

    async fn members(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<ProjectMember>, ManageError> {
        let (row, _, _) = self
            .authorized(project, viewer, Action::Manage)
            .await
            .map_err(|denied| denied.manage(project))?;
        let users = sqlx::query!(
            r#"SELECT u.handle, u.display_name, m.role, u.deactivated_at IS NOT NULL AS "deactivated: bool"
               FROM project_members m JOIN users u ON u.id = m.user_id
               WHERE m.project_id = ?"#,
            row.id,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        let groups = sqlx::query!(
            "SELECT g.handle, g.display_name, m.role
             FROM project_members m JOIN groups g ON g.id = m.group_id
             WHERE m.project_id = ?",
            row.id,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        let mut members: Vec<ProjectMember> = users
            .into_iter()
            .map(|user| ProjectMember {
                kind: MemberKind::User,
                handle: user.handle,
                display_name: user.display_name,
                role: Role::parse(&user.role).unwrap_or(Role::Viewer),
                deactivated: user.deactivated,
            })
            .chain(groups.into_iter().map(|group| ProjectMember {
                kind: MemberKind::Group,
                handle: group.handle,
                display_name: group.display_name,
                role: Role::parse(&group.role).unwrap_or(Role::Viewer),
                deactivated: false,
            }))
            .collect();
        // Owners first, then by handle.
        members.sort_by(|a, b| b.role.cmp(&a.role).then_with(|| a.handle.cmp(&b.handle)));
        Ok(members)
    }

    async fn set_member(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        handle: &str,
        role: Role,
    ) -> Result<(), ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _, _) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| denied.manage(project))?;
        let member = self.member(&row, handle).await?;
        let name = role.as_str();
        let now = now();
        let mut tx = self.pool.begin().await.map_err(io)?;
        let (kind, before) = match &member {
            Namespace::User(user) => {
                let before = sqlx::query_scalar!(
                    "SELECT role FROM project_members WHERE project_id = ? AND user_id = ?",
                    row.id,
                    user.id,
                )
                .fetch_optional(&mut *tx)
                .await
                .map_err(io)?;
                sqlx::query!(
                    "INSERT INTO project_members (project_id, user_id, role, created_at)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role",
                    row.id,
                    user.id,
                    name,
                    now,
                )
                .execute(&mut *tx)
                .await
                .map_err(io)?;
                (MemberKind::User, before)
            }
            Namespace::Group(group) => {
                let before = sqlx::query_scalar!(
                    "SELECT role FROM project_members WHERE project_id = ? AND group_id = ?",
                    row.id,
                    group.id,
                )
                .fetch_optional(&mut *tx)
                .await
                .map_err(io)?;
                sqlx::query!(
                    "INSERT INTO project_members (project_id, group_id, role, created_at)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT (project_id, group_id) DO UPDATE SET role = excluded.role",
                    row.id,
                    group.id,
                    name,
                    now,
                )
                .execute(&mut *tx)
                .await
                .map_err(io)?;
                (MemberKind::Group, before)
            }
        };
        let mut notified = None;
        if before.as_deref() != Some(name) {
            let event = Event::new(Kind::MemberRoleChanged)
                .project(row.id, project)
                .with("member", member.handle())
                .with("memberKind", kind.as_str())
                .with("from", before)
                .with("to", name);
            let event_id = events::record(&mut tx, &Origin::of(holder), event)
                .await
                .map_err(io)?;
            // A person given a role hears about it; a group's members do
            // not, as nobody named them.
            if let Namespace::User(user) = &member {
                let by_self = holder
                    .actor
                    .as_ref()
                    .is_some_and(|actor| actor.user_id == user.id);
                if !by_self {
                    threads::notify(&mut tx, user.id, Reason::Member, event_id)
                        .await
                        .map_err(io)?;
                    notified = Some(user.id);
                }
            }
        }
        tx.commit().await.map_err(io)?;
        self.inboxes.changed(notified);
        Ok(())
    }

    async fn remove_member(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        handle: &str,
    ) -> Result<bool, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _, _) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied| denied.manage(project))?;
        let member = self.member(&row, handle).await?;
        let mut tx = self.pool.begin().await.map_err(io)?;
        let (kind, removed) = match &member {
            Namespace::User(user) => (
                MemberKind::User,
                sqlx::query!(
                    "DELETE FROM project_members WHERE project_id = ? AND user_id = ?",
                    row.id,
                    user.id,
                )
                .execute(&mut *tx)
                .await
                .map_err(io)?,
            ),
            Namespace::Group(group) => (
                MemberKind::Group,
                sqlx::query!(
                    "DELETE FROM project_members WHERE project_id = ? AND group_id = ?",
                    row.id,
                    group.id,
                )
                .execute(&mut *tx)
                .await
                .map_err(io)?,
            ),
        };
        if removed.rows_affected() == 0 {
            return Ok(false);
        }
        let event = Event::new(Kind::MemberRemoved)
            .project(row.id, project)
            .with("member", member.handle())
            .with("memberKind", kind.as_str());
        events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        Ok(true)
    }

    async fn rename_namespace(
        &self,
        old: &str,
        new: &str,
        holder: &Holder,
    ) -> Result<(), ManageError> {
        check_handle(new).map_err(|err| ManageError::Invalid(err.to_string()))?;
        let _writing = self.writer.lock().await;
        let namespace = self
            .accounts
            .namespace(old)
            .await
            .map_err(account_io)?
            .ok_or_else(|| ManageError::UnknownHandle(old.to_owned()))?;
        if old == new {
            return Ok(());
        }
        let rows = sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at,
                    visibility
             FROM projects WHERE namespace = ?",
            old,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        for row in &rows {
            if let Some(name) = self.held_elsewhere(&row.address(), holder) {
                return Err(ManageError::Locked { holder: name });
            }
        }
        let now = now();
        let mut tx = self.pool.begin().await.map_err(io)?;
        let renamed = match &namespace {
            Namespace::User(user) => {
                sqlx::query!("UPDATE users SET handle = ? WHERE id = ?", new, user.id)
                    .execute(&mut *tx)
                    .await
            }
            Namespace::Group(group) => {
                sqlx::query!("UPDATE groups SET handle = ? WHERE id = ?", new, group.id)
                    .execute(&mut *tx)
                    .await
            }
        };
        if let Err(err) = renamed {
            return Err(if is_unique_violation(&err) {
                ManageError::Exists(new.to_owned())
            } else {
                ManageError::Io(io(err))
            });
        }
        // The namespace is someone else's now: the old addresses of whoever
        // had the handle before point nowhere.
        sqlx::query!("DELETE FROM project_redirects WHERE namespace = ?", new)
            .execute(&mut *tx)
            .await
            .map_err(io)?;
        sqlx::query!(
            "UPDATE projects SET namespace = ? WHERE namespace = ?",
            new,
            old,
        )
        .execute(&mut *tx)
        .await
        .map_err(io)?;
        let origin = Origin::of(holder);
        let (kind, group) = match &namespace {
            Namespace::User(_) => (Kind::UserHandleChanged, None),
            Namespace::Group(group) => (Kind::GroupHandleChanged, Some(group.id)),
        };
        let mut event = Event::new(kind).with("from", old).with("to", new);
        if let Some(id) = group {
            event = event.group(id);
        }
        events::record(&mut tx, &origin, event).await.map_err(io)?;
        for row in &rows {
            let target = ProjectAddress::new(new, &row.slug);
            Self::redirect(&mut tx, row.id, &row.address(), &target, &now)
                .await
                .map_err(io)?;
            let event = Event::new(Kind::ProjectMoved)
                .project(row.id, &target)
                .with("from", row.address().to_string())
                .with("to", target.to_string());
            events::record(&mut tx, &origin, event).await.map_err(io)?;
        }
        tx.commit().await.map_err(io)?;
        for row in &rows {
            self.locks.release(&row.address().to_string());
        }
        Ok(())
    }

    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError> {
        use rhizome_core::empty_project::{
            EMPTY_PROJECT_DIRS, EMPTY_PROJECT_HCL, EMPTY_PROJECT_MAIN_FILE,
        };

        if !storage::is_address(&project.slug) {
            return Err(CreateProjectError::InvalidId(project.to_string()));
        }
        let context = self.context(holder.actor.as_ref()).await?;
        if let Some(reason) = refuse_creation(project, &context) {
            return Err(CreateProjectError::Forbidden(reason));
        }
        let _writing = self.writer.lock().await;
        match self.find(project).await.map_err(io)? {
            Some(row) if row.deleted_at.is_some() => {
                return Err(CreateProjectError::Trashed(project.to_string()));
            }
            Some(_) => return Err(CreateProjectError::Exists(project.to_string())),
            None => {}
        }
        self.take_lock(project, holder)
            .map_err(|name| CreateProjectError::Locked {
                project: project.to_string(),
                holder: name,
            })?;
        let mut tree = Tree::new();
        tree.insert(
            EMPTY_PROJECT_MAIN_FILE.to_owned(),
            Some(EMPTY_PROJECT_HCL.to_owned()),
        );
        tree.extend(
            EMPTY_PROJECT_DIRS
                .iter()
                .map(|dir| ((*dir).to_owned(), None)),
        );
        let details = tool_details("create_project");
        let version = self
            .commit(
                project,
                Target::New(Visibility::DEFAULT),
                holder,
                (&Head::new(), &tree),
                details,
            )
            .await
            .map_err(io)?;
        Ok(version)
    }

    async fn project_entries(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error> {
        let head = match self
            .authorized_with_head(project, viewer, Action::Read)
            .await
        {
            Ok((_, _, head)) => head,
            Err(Denied::Io(err)) => return Err(err),
            Err(Denied::Hidden | Denied::Forbidden(_)) => return Ok(None),
        };
        Ok(Some(
            head.into_iter()
                .map(|(path, entry)| match entry.content {
                    None => ProjectEntry::Dir { path },
                    Some(content) => ProjectEntry::File {
                        path,
                        revision: u64::try_from(entry.changed_in).unwrap_or(0),
                        version: storage::file_version(&content),
                    },
                })
                .collect(),
        ))
    }

    async fn project_sources(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<Source>>, std::io::Error> {
        match self
            .authorized_with_head(project, viewer, Action::Read)
            .await
        {
            Ok((_, _, head)) => Ok(Some(sources_of(&head))),
            Err(Denied::Io(err)) => Err(err),
            Err(Denied::Hidden | Denied::Forbidden(_)) => Ok(None),
        }
    }

    async fn read_file(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        path: &str,
        max_bytes: u64,
    ) -> Result<String, ReadFileError> {
        let (_, _, head) = self
            .authorized_with_head(project, viewer, Action::Read)
            .await
            .map_err(|denied| {
                denied.into_error(project, ReadFileError::Unknown, ReadFileError::Unknown)
            })?;
        let normalized = storage::normalize_relative(path)
            .map_err(|err| ReadFileError::Refused(err.to_string()))?;
        let Some(entry) = head.get(&normalized) else {
            return Err(ReadFileError::Refused("cannot read path".to_owned()));
        };
        let Some(content) = &entry.content else {
            return Err(ReadFileError::Refused(
                "path is not a regular file".to_owned(),
            ));
        };
        let len = u64::try_from(content.len()).unwrap_or(u64::MAX);
        if len > max_bytes {
            return Err(ReadFileError::Refused(format!(
                "file is {len} bytes, over the {max_bytes}-byte read limit"
            )));
        }
        Ok(content.clone())
    }

    async fn create_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        content: &str,
        version: Option<&str>,
    ) -> Result<FileWriteResult, FileWriteError> {
        let _writing = self.writer.lock().await;
        let (row, _, head) = self
            .authorized_with_head(project, holder.actor.as_ref(), Action::Edit)
            .await
            .map_err(|denied| denied.file_write(project))?;
        self.take_lock(project, holder)
            .map_err(|name| FileWriteError::Locked { holder: name })?;
        let normalized = storage::normalize_relative(path)
            .map_err(|err| FileWriteError::Refused(err.to_string()))?;
        if normalized.is_empty() {
            return Err(FileWriteError::not_a_file(path));
        }
        match head.get(&normalized).map(|entry| &entry.content) {
            Some(None) => return Err(FileWriteError::not_a_file(path)),
            Some(Some(current)) => storage::check_overwrite(path, current, version)?,
            None => {}
        }
        let warnings = storage::validate_proposed_content(&sources_of(&head), &normalized, content)
            .map_err(FileWriteError::Invalid)?;
        let mut tree = tree_of(&head);
        put_file(&mut tree, &normalized, content.to_owned())?;
        self.commit(
            project,
            Target::Existing(&row),
            holder,
            (&head, &tree),
            tool_details("create_file"),
        )
        .await
        .map_err(io)?;
        Ok(FileWriteResult {
            version: storage::file_version(content),
            total_lines: content.lines().count(),
            warnings,
        })
    }

    async fn edit_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        edits: &[FileEdit],
        version: &str,
    ) -> Result<FileWriteResult, FileWriteError> {
        let _writing = self.writer.lock().await;
        let (row, _, head) = self
            .authorized_with_head(project, holder.actor.as_ref(), Action::Edit)
            .await
            .map_err(|denied| denied.file_write(project))?;
        self.take_lock(project, holder)
            .map_err(|name| FileWriteError::Locked { holder: name })?;
        let normalized = storage::normalize_relative(path)
            .map_err(|err| FileWriteError::Refused(err.to_string()))?;
        let current = match head.get(&normalized).map(|entry| &entry.content) {
            Some(Some(current)) => current.clone(),
            Some(None) => return Err(FileWriteError::not_a_file(path)),
            None => return Err(FileWriteError::unknown_file(path)),
        };
        let updated = storage::apply_edits(path, current, edits, version)?;
        let warnings =
            storage::validate_proposed_content(&sources_of(&head), &normalized, &updated)
                .map_err(FileWriteError::Invalid)?;
        let mut tree = tree_of(&head);
        tree.insert(normalized, Some(updated.clone()));
        self.commit(
            project,
            Target::Existing(&row),
            holder,
            (&head, &tree),
            tool_details("edit_file"),
        )
        .await
        .map_err(io)?;
        Ok(FileWriteResult {
            version: storage::file_version(&updated),
            total_lines: updated.lines().count(),
            warnings,
        })
    }

    async fn mutate(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        op: rhizome_core::mutation::ModelOp,
    ) -> Result<rhizome_core::mutation::MutationResult, MutateProjectError> {
        let _writing = self.writer.lock().await;
        let (row, _, head) = self
            .authorized_with_head(project, holder.actor.as_ref(), Action::Edit)
            .await
            .map_err(|denied| {
                denied.into_error(
                    project,
                    MutateProjectError::Unknown,
                    MutateProjectError::Forbidden,
                )
            })?;
        self.take_lock(project, holder)
            .map_err(|name| MutateProjectError::Locked { holder: name })?;

        let filename = rhizome_core::PROJECT_MARKER;
        let Some(content) = head.get(filename).and_then(|entry| entry.content.as_ref()) else {
            return Err(MutateProjectError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("no {filename} in project"),
            )));
        };
        let result = match rhizome_core::mutate_to_hcl(filename, content, &op) {
            Ok(result) if result.applied => result,
            Ok(_) => return Err(MutateProjectError::NotApplied),
            Err(diagnostics) => return Err(MutateProjectError::Refused(diagnostics)),
        };
        let Some(hcl) = result.hcl.clone() else {
            return Err(MutateProjectError::NotApplied);
        };

        let mut tree = tree_of(&head);
        tree.insert(filename.to_owned(), Some(hcl));
        // A rename carries over to the views and Flows and moves the renamed
        // entity's documentation, as in folder mode.
        let files = head
            .iter()
            .filter_map(|(path, entry)| Some((path.as_str(), entry.content.as_deref()?)));
        for (path, file) in storage::renamed_files(files, &result.renames) {
            tree.insert(path, Some(file));
        }
        let paths = head
            .iter()
            .filter(|(_, entry)| entry.content.is_some())
            .map(|(path, _)| path.as_str());
        for (from, to) in storage::doc_moves(paths, &result.renames) {
            if tree.contains_key(&to) {
                continue;
            }
            if let Some(Some(doc)) = tree.remove(&from) {
                tree.insert(to, Some(doc));
            }
        }

        let mut details = tool_details(&op_name(&result));
        details.insert(
            "actions".to_owned(),
            serde_json::to_value(&result.actions).unwrap_or_default(),
        );
        if !result.renames.is_empty() {
            details.insert(
                "renames".to_owned(),
                serde_json::to_value(&result.renames).unwrap_or_default(),
            );
        }
        self.commit(
            project,
            Target::Existing(&row),
            holder,
            (&head, &tree),
            details,
        )
        .await
        .map_err(io)?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::Actor;
    use serde_json::json;

    /// The revision's number in a project's version.
    pub(super) fn number_of(version: &str) -> &str {
        version.split_once('-').unwrap().0
    }

    /// The version of `project` now.
    pub(super) async fn version_now(store: &DatabaseStore, project: &ProjectAddress) -> String {
        store.project_version(project, None).await.unwrap()
    }

    /// The row id of the account [`store`] makes for `name`.
    pub(super) fn user_id(name: &str) -> i64 {
        match name {
            "alice" => 1,
            "bob" => 2,
            "carol" => 3,
            _ => panic!("no account for {name}"),
        }
    }

    /// The account behind a holder of `name`.
    pub(super) fn actor(name: &str, client: Option<&str>) -> Actor {
        Actor {
            user_id: user_id(name),
            handle: name.to_owned(),
            session_id: None,
            token_id: None,
            client: client.map(ToOwned::to_owned),
        }
    }

    /// A browser tab of `name`.
    pub(super) fn tab(name: &str) -> Holder {
        Holder {
            actor: Some(actor(name, None)),
            ..Holder::new(format!("{name}-session#tab"), name.to_owned())
        }
    }

    /// An MCP session of alice's, through claude-code.
    pub(super) fn agent() -> Holder {
        Holder {
            actor: Some(actor("alice", Some("claude-code"))),
            ..Holder::new("mcp#0123456789abcdef", "alice via claude-code")
        }
    }

    /// `alice/<slug>`.
    pub(super) fn at(slug: &str) -> ProjectAddress {
        ProjectAddress::new("alice", slug)
    }

    /// A directory entry of a whole-tree save.
    pub(super) fn dir(path: &str) -> ProjectFileJson {
        ProjectFileJson {
            path: path.to_owned(),
            content: None,
        }
    }

    /// A file entry of a whole-tree save.
    pub(super) fn file(path: &str, content: &str) -> ProjectFileJson {
        ProjectFileJson {
            path: path.to_owned(),
            content: Some(content.to_owned()),
        }
    }

    /// `alice/drone`.
    pub(super) fn drone() -> ProjectAddress {
        at("drone")
    }

    /// The model of the `demo` project: two definitions in one system.
    pub(super) const DEMO_MODEL: &str = r#"component "router" {
  leaf = true
  port "link" {}
}
component "pc" {
  leaf = true
  port "eth" {}
}
system "demo" {
  instance "router" { source = "router" }
  instance "pc" { source = "pc" }
  connection "ethernet" {
    from = "pc/eth"
    to   = "router/link"
  }
}
"#;

    /// A view of `demo` placing the router.
    pub(super) const DEMO_VIEW: &str = r#"view "main" {
  system = "demo"
  node "demo/router" {
    x = 0
    y = 0
  }
}
"#;

    /// An in-memory store with the accounts `alice`, `bob` and `carol`.
    pub(super) async fn store() -> DatabaseStore {
        with_accounts(DatabaseStore::new(
            crate::db::open_in_memory().await.unwrap(),
        ))
        .await
    }

    /// `store` with the accounts `alice`, `bob` and `carol` (an admin), as
    /// [`user_id`] numbers them.
    async fn with_accounts(store: DatabaseStore) -> DatabaseStore {
        for name in ["alice", "bob", "carol"] {
            let admin = name == "carol";
            let user = store
                .accounts
                .create_user(name, name, admin, &Origin::system())
                .await
                .unwrap();
            assert_eq!(user.id, user_id(name));
        }
        store
    }

    /// An in-memory store holding `alice/drone`, saved once by alice.
    pub(super) async fn store_with_drone() -> DatabaseStore {
        let store = store().await;
        let version = store
            .write_project(
                &drone(),
                &tab("alice"),
                None,
                vec![
                    file("main.hcl", "system \"q\" {}\n"),
                    dir("views"),
                    file("views/main.hcl", "view \"main\" {\n  system = \"q\"\n}\n"),
                ],
            )
            .await
            .unwrap();
        assert_eq!(number_of(&version), "1");
        // Saving took the lock; let go so others can write.
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        store
    }

    /// A revision as the `revisions` table records it.
    #[derive(Debug, PartialEq, Eq, sqlx::FromRow)]
    struct Revision {
        number: i64,
        author: String,
        holder: String,
        via: String,
        agent: i64,
        edit_hold: Option<String>,
        author_id: Option<i64>,
        client: Option<String>,
    }

    /// Every revision of `project`, oldest first.
    async fn revisions(store: &DatabaseStore, project: &ProjectAddress) -> Vec<Revision> {
        sqlx::query_as(
            "SELECT r.number, r.author, r.holder, r.via, r.agent, r.edit_hold, r.author_id, r.client
             FROM revisions r JOIN projects p ON p.id = r.project_id
             WHERE p.namespace = ? AND p.slug = ? ORDER BY r.number",
        )
        .bind(&project.namespace)
        .bind(&project.slug)
        .fetch_all(&store.pool)
        .await
        .unwrap()
    }

    /// How many blobs the database holds.
    async fn blob_count(store: &DatabaseStore) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM blobs")
            .fetch_one(&store.pool)
            .await
            .unwrap()
    }

    /// Grants `name` `role` on `project`, as alice, who owns it.
    pub(super) async fn grant(
        store: &DatabaseStore,
        project: &ProjectAddress,
        name: &str,
        role: Role,
    ) {
        store
            .set_member(project, &tab("alice"), name, role)
            .await
            .unwrap();
    }

    /// Makes `project` `visibility`, as alice, who owns it.
    pub(super) async fn make(
        store: &DatabaseStore,
        project: &ProjectAddress,
        visibility: Visibility,
    ) {
        store
            .set_visibility(project, &tab("alice"), visibility)
            .await
            .unwrap();
    }

    /// The account named `name`.
    pub(super) async fn user(store: &DatabaseStore, name: &str) -> crate::accounts::User {
        store.accounts.user(user_id(name)).await.unwrap().unwrap()
    }

    /// The group `crew`, made by carol (only admins create groups) and
    /// handed to alice as its only owner.
    pub(super) async fn crew_owned_by_alice(store: &DatabaseStore) -> crate::accounts::Group {
        let carol = user(store, "carol").await;
        let crew = store
            .accounts
            .create_group(&carol, "crew", "Crew", &Origin::system())
            .await
            .unwrap();
        store
            .accounts
            .set_group_member(
                &crew,
                &user(store, "alice").await,
                crate::access::GroupRole::Owner,
                &Origin::system(),
            )
            .await
            .unwrap();
        assert!(
            store
                .accounts
                .remove_group_member(&crew, &carol, &Origin::system())
                .await
                .unwrap()
        );
        crew
    }

    /// The content of `path` in `project`'s head.
    pub(super) async fn content(
        store: &DatabaseStore,
        project: &ProjectAddress,
        path: &str,
    ) -> String {
        store
            .read_file(project, None, path, u64::MAX)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn the_first_save_creates_the_project_at_revision_one() {
        let store = store_with_drone().await;
        let listed = store.list_projects(None).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].address, drone());
        assert_eq!(listed[0].name, "drone");

        let snapshot = store.read_project(&drone(), None).await.unwrap();
        assert_eq!(number_of(&snapshot.version), "1");
        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["main.hcl", "views", "views/main.hcl"]);
        assert!(snapshot.files[0].updated_at.is_some());
        assert_eq!(snapshot.files[1].updated_at, None);
        assert_eq!(
            number_of(&store.project_version(&drone(), None).await.unwrap()),
            "1"
        );
    }

    #[tokio::test]
    async fn every_save_is_a_revision_recording_who_saved_it() {
        let store = store_with_drone().await;
        let alice = tab("alice");
        let LockOutcome::Held { lock, version } =
            store.acquire_lock(&drone(), &alice).await.unwrap()
        else {
            panic!("alice holds drone");
        };
        assert_eq!(number_of(&version), "1");
        let version = store
            .write_project(
                &drone(),
                &alice,
                Some(version),
                vec![file("main.hcl", "system \"r\" {}\n")],
            )
            .await
            .unwrap();
        assert_eq!(number_of(&version), "2");

        let history = revisions(&store, &drone()).await;
        assert_eq!(history.len(), 2);
        assert_eq!(
            history[1],
            Revision {
                number: 2,
                author: "alice".to_owned(),
                holder: "alice-session#tab".to_owned(),
                via: "web".to_owned(),
                agent: 0,
                edit_hold: Some(lock.hold),
                author_id: Some(user_id("alice")),
                client: None,
            }
        );
        // Entries left out of a save are gone from the head, not from history.
        assert_eq!(
            store
                .project_entries(&drone(), None)
                .await
                .unwrap()
                .unwrap(),
            [ProjectEntry::File {
                path: "main.hcl".to_owned(),
                revision: 2,
                version: storage::file_version("system \"r\" {}\n"),
            }]
        );
    }

    #[tokio::test]
    async fn a_save_based_on_an_older_revision_is_refused() {
        let store = store_with_drone().await;
        let (address, alice) = (drone(), tab("alice"));
        let save = |base: &str, model: &str| {
            store.write_project(
                &address,
                &alice,
                Some(base.to_owned()),
                vec![file("main.hcl", model)],
            )
        };
        let base = version_now(&store, &drone()).await;
        let saved = save(&base, "system \"a\" {}\n").await.unwrap();
        assert_eq!(number_of(&saved), "2");
        assert!(matches!(
            save(&base, "system \"b\" {}\n").await,
            Err(WriteProjectError::StaleVersion { ref current }) if number_of(current) == "2"
        ));
        assert_eq!(
            content(&store, &drone(), "main.hcl").await,
            "system \"a\" {}\n"
        );
    }

    #[tokio::test]
    async fn a_save_that_changes_nothing_adds_no_revision() {
        let store = store_with_drone().await;
        let snapshot = store.read_project(&drone(), None).await.unwrap();
        let files = snapshot
            .files
            .iter()
            .map(|f| ProjectFileJson {
                path: f.path.clone(),
                content: f.content.clone(),
            })
            .collect();
        let version = store
            .write_project(
                &drone(),
                &tab("alice"),
                Some(version_now(&store, &drone()).await),
                files,
            )
            .await
            .unwrap();
        assert_eq!(number_of(&version), "1");
        assert_eq!(revisions(&store, &drone()).await.len(), 1);
    }

    #[tokio::test]
    async fn unchanged_files_share_their_blob_and_keep_their_revision() {
        let store = store_with_drone().await;
        assert_eq!(blob_count(&store).await, 2);
        store
            .write_project(
                &drone(),
                &tab("alice"),
                None,
                vec![
                    file("main.hcl", "system \"q\" {}\n"),
                    dir("views"),
                    file("views/main.hcl", "view \"main\" {\n  system = \"r\"\n}\n"),
                ],
            )
            .await
            .unwrap();
        // One new blob, for the one file that changed.
        assert_eq!(blob_count(&store).await, 3);
        let entries = store
            .project_entries(&drone(), None)
            .await
            .unwrap()
            .unwrap();
        let revision_of = |wanted: &str| {
            entries.iter().find_map(|entry| match entry {
                ProjectEntry::File { path, revision, .. } if path == wanted => Some(*revision),
                _ => None,
            })
        };
        assert_eq!(revision_of("main.hcl"), Some(1));
        assert_eq!(revision_of("views/main.hcl"), Some(2));
    }

    #[tokio::test]
    async fn a_patch_is_one_revision_that_leaves_the_other_files_alone() {
        let store = store_with_drone().await;
        let base = version_now(&store, &drone()).await;
        let patched = store
            .patch_project(
                &drone(),
                &tab("alice"),
                Some(base.clone()),
                vec![(
                    "views/main.hcl".to_owned(),
                    Some("view \"main\" {\n  system = \"r\"\n}\n".to_owned()),
                )],
                Map::new(),
            )
            .await
            .unwrap();
        assert_eq!(
            (patched.previous.as_str(), number_of(&patched.version)),
            (base.as_str(), "2")
        );
        assert_eq!(revisions(&store, &drone()).await.len(), 2);
        let entries = store
            .project_entries(&drone(), None)
            .await
            .unwrap()
            .unwrap();
        let revision_of = |wanted: &str| {
            entries.iter().find_map(|entry| match entry {
                ProjectEntry::File { path, revision, .. } if path == wanted => Some(*revision),
                _ => None,
            })
        };
        assert_eq!(revision_of("main.hcl"), Some(1));
        assert_eq!(revision_of("views/main.hcl"), Some(2));
        assert!(matches!(
            store
                .patch_project(&drone(), &tab("alice"), Some(base), vec![], Map::new())
                .await,
            Err(WriteProjectError::StaleVersion { ref current }) if number_of(current) == "2"
        ));
    }

    #[tokio::test]
    async fn saves_are_refused_while_someone_else_holds_the_project() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Editor).await;
        let _ = store.acquire_lock(&drone(), &tab("alice")).await.unwrap();
        assert!(matches!(
            store
                .write_project(&drone(), &tab("bob"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Locked { ref holder, .. }) if holder == "alice"
        ));
        assert!(matches!(
            store
                .create_file(&drone(), &agent(), "docs/q.md", "# Q\n", None)
                .await,
            Err(FileWriteError::Locked { ref holder }) if holder == "alice"
        ));
        assert_eq!(revisions(&store, &drone()).await.len(), 1);
    }

    #[tokio::test]
    async fn malformed_trees_are_refused() {
        let store = store().await;
        for files in [
            vec![file("../escape.hcl", "")],
            vec![file("/abs.hcl", "")],
            vec![file(".git/config", "")],
            vec![file("views/main.hcl", "")],
            vec![file("main.hcl", ""), file("./main.hcl", "")],
            vec![file("main.hcl", ""), file("main.hcl/x", "")],
            vec![dir(".")],
        ] {
            assert!(
                matches!(
                    store
                        .write_project(&drone(), &tab("alice"), None, files.clone())
                        .await,
                    Err(WriteProjectError::Malformed(_))
                ),
                "{files:?}"
            );
        }
        assert_eq!(store.list_projects(None).await.unwrap(), []);
    }

    #[tokio::test]
    async fn a_directory_brings_its_parents() {
        let store = store().await;
        store
            .write_project(&drone(), &tab("alice"), None, vec![dir("docs/net")])
            .await
            .unwrap();
        let snapshot = store.read_project(&drone(), None).await.unwrap();
        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["docs", "docs/net"]);
    }

    #[tokio::test]
    async fn new_projects_go_in_their_creators_namespace() {
        let store = store().await;
        let bobs = ProjectAddress::new("bob", "drone");
        assert!(matches!(
            store
                .write_project(&bobs, &tab("alice"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Forbidden(_))
        ));
        assert!(matches!(
            store.create_project(&bobs, &agent()).await,
            Err(CreateProjectError::Forbidden(_))
        ));
        for namespace in ["local", "alice"] {
            let nobody = Holder::new("anonymous#tab", "anonymous");
            assert!(matches!(
                store
                    .create_project(&ProjectAddress::new(namespace, "x"), &nobody)
                    .await,
                Err(CreateProjectError::Forbidden(_))
            ));
        }
        assert!(matches!(
            store.create_project(&at("Not A Slug"), &agent()).await,
            Err(CreateProjectError::InvalidId(_))
        ));

        // Once created, only its owner and those they let in may edit it.
        store
            .write_project(&bobs, &tab("bob"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        let _ = store.release_lock(&bobs, &tab("bob")).await.unwrap();
        assert!(matches!(
            store
                .write_project(&bobs, &tab("alice"), None, vec![file("main.hcl", "x")])
                .await,
            Err(WriteProjectError::Forbidden(_))
        ));
        store
            .set_member(&bobs, &tab("bob"), "alice", Role::Editor)
            .await
            .unwrap();
        store
            .write_project(&bobs, &tab("alice"), None, vec![file("main.hcl", "x")])
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn mcp_saves_are_recorded_as_an_agents() {
        let store = store().await;
        let version = store.create_project(&drone(), &agent()).await.unwrap();
        assert_eq!(number_of(&version), "1");
        assert!(matches!(
            store.create_project(&drone(), &agent()).await,
            Err(CreateProjectError::Exists(_))
        ));
        let history = revisions(&store, &drone()).await;
        assert_eq!(history[0].via, "mcp");
        assert_eq!(history[0].agent, 1);
        assert_eq!(history[0].author, "alice via claude-code");
        assert_eq!(history[0].author_id, Some(user_id("alice")));
        assert_eq!(history[0].client.as_deref(), Some("claude-code"));
        assert_eq!(
            content(&store, &drone(), "main.hcl").await,
            rhizome_core::empty_project::EMPTY_PROJECT_HCL
        );
    }

    #[tokio::test]
    async fn file_tools_write_new_revisions() {
        let store = store_with_drone().await;
        let created = store
            .create_file(&drone(), &agent(), "docs/notes/q.md", "# Q\n", None)
            .await
            .unwrap();
        assert_eq!(created.version, storage::file_version("# Q\n"));
        assert_eq!(
            number_of(&store.project_version(&drone(), None).await.unwrap()),
            "2"
        );
        // The missing parents came along.
        let snapshot = store.read_project(&drone(), None).await.unwrap();
        assert!(
            snapshot
                .files
                .iter()
                .any(|f| f.path == "docs/notes" && f.content.is_none())
        );

        assert!(matches!(
            store
                .create_file(&drone(), &agent(), "docs/notes/q.md", "# R\n", None)
                .await,
            Err(FileWriteError::Refused(_))
        ));
        let edited = store
            .edit_file(
                &drone(),
                &agent(),
                "docs/notes/q.md",
                &[FileEdit {
                    old_text: "Q".to_owned(),
                    new_text: "Quad".to_owned(),
                }],
                &created.version,
            )
            .await
            .unwrap();
        assert_eq!(edited.total_lines, 1);
        assert_eq!(
            content(&store, &drone(), "docs/notes/q.md").await,
            "# Quad\n"
        );
        assert_eq!(
            number_of(&store.project_version(&drone(), None).await.unwrap()),
            "3"
        );

        // A stale version and a broken model are refused without a revision.
        assert!(matches!(
            store
                .edit_file(
                    &drone(),
                    &agent(),
                    "docs/notes/q.md",
                    &[FileEdit {
                        old_text: "Quad".to_owned(),
                        new_text: "Q".to_owned(),
                    }],
                    &created.version
                )
                .await,
            Err(FileWriteError::Refused(_))
        ));
        let model_version = storage::file_version(&content(&store, &drone(), "main.hcl").await);
        assert!(matches!(
            store
                .create_file(
                    &drone(),
                    &agent(),
                    "main.hcl",
                    "system {",
                    Some(&model_version)
                )
                .await,
            Err(FileWriteError::Invalid(_))
        ));
        assert!(matches!(
            store
                .edit_file(&drone(), &agent(), "missing.md", &[], "x")
                .await,
            Err(FileWriteError::Refused(_))
        ));
        assert_eq!(
            number_of(&store.project_version(&drone(), None).await.unwrap()),
            "3"
        );
    }

    #[tokio::test]
    async fn read_file_is_confined_to_the_projects_files() {
        let store = store_with_drone().await;
        for (path, expected) in [
            ("../x", "path must be relative and stay inside the project"),
            (".hidden", "path traverses a hidden entry or symlink"),
            ("views", "path is not a regular file"),
            ("nope.md", "cannot read path"),
        ] {
            match store.read_file(&drone(), None, path, u64::MAX).await {
                Err(ReadFileError::Refused(message)) => assert_eq!(message, expected),
                other => panic!("{path}: {other:?}"),
            }
        }
        assert!(matches!(
            store.read_file(&drone(), None, "main.hcl", 3).await,
            Err(ReadFileError::Refused(_))
        ));
    }

    #[tokio::test]
    async fn a_model_rename_follows_into_views_and_docs_in_one_revision() {
        let store = store().await;
        store
            .write_project(
                &at("demo"),
                &tab("alice"),
                None,
                vec![
                    file("main.hcl", DEMO_MODEL),
                    dir("views"),
                    file("views/main.hcl", DEMO_VIEW),
                    dir("docs"),
                    file("docs/router.md", "# Router\n"),
                ],
            )
            .await
            .unwrap();
        let demo = at("demo");
        let _ = store.release_lock(&demo, &tab("alice")).await.unwrap();
        let result = store
            .mutate(
                &demo,
                &agent(),
                rhizome_core::mutation::ModelOp::RenameComponent {
                    path: "router".to_owned(),
                    new_label: "gateway".to_owned(),
                },
            )
            .await
            .unwrap();
        assert!(result.applied);
        assert!(
            content(&store, &demo, "main.hcl")
                .await
                .contains(r#"component "gateway""#)
        );
        assert_eq!(
            content(&store, &demo, "docs/gateway.md").await,
            "# Router\n"
        );
        assert!(
            store
                .read_file(&demo, None, "docs/router.md", u64::MAX)
                .await
                .is_err()
        );
        assert_eq!(
            number_of(&store.project_version(&demo, None).await.unwrap()),
            "2"
        );

        store
            .mutate(
                &demo,
                &agent(),
                rhizome_core::mutation::ModelOp::RenameSystem {
                    path: "demo".to_owned(),
                    new_label: "lab".to_owned(),
                },
            )
            .await
            .unwrap();
        let view = content(&store, &demo, "views/main.hcl").await;
        assert!(view.contains(r#"node "lab/router""#), "{view}");
        assert_eq!(
            number_of(&store.project_version(&demo, None).await.unwrap()),
            "3"
        );

        // A refused op leaves the project as it was.
        assert!(matches!(
            store
                .mutate(
                    &demo,
                    &agent(),
                    rhizome_core::mutation::ModelOp::RenameComponent {
                        path: "nope".to_owned(),
                        new_label: "x".to_owned(),
                    },
                )
                .await,
            Err(MutateProjectError::NotApplied | MutateProjectError::Refused(_))
        ));
        assert_eq!(
            number_of(&store.project_version(&demo, None).await.unwrap()),
            "3"
        );
    }

    #[tokio::test]
    async fn a_rename_moves_the_project_with_its_history() {
        let store = store_with_drone().await;
        let renamed = store
            .rename_project(&drone(), &tab("alice"), "Quad Copter")
            .await
            .unwrap();
        assert_eq!(renamed.address, at("quad-copter"));
        assert!(store.read_project(&drone(), None).await.is_err());
        let quad = at("quad-copter");
        assert_eq!(
            number_of(&store.project_version(&quad, None).await.unwrap()),
            "1"
        );
        assert_eq!(revisions(&store, &quad).await.len(), 1);
        // The old address is free again; the new one starts unlocked.
        assert!(store.lock_info(&drone()).is_none());
        assert!(store.lock_info(&quad).is_none());

        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        grant(&store, &drone(), "bob", Role::Editor).await;
        let _ = store.acquire_lock(&drone(), &tab("bob")).await.unwrap();
        assert!(matches!(
            store.rename_project(&quad, &tab("alice"), "drone").await,
            Err(RenameProjectError::Locked { ref holder }) if holder == "bob"
        ));
        let _ = store.release_lock(&drone(), &tab("bob")).await.unwrap();
        assert!(matches!(
            store.rename_project(&quad, &tab("alice"), "drone").await,
            Err(RenameProjectError::Exists(ref slug)) if slug == "drone"
        ));
        assert!(matches!(
            store.rename_project(&quad, &tab("alice"), "???").await,
            Err(RenameProjectError::InvalidName(_))
        ));
    }

    #[tokio::test]
    async fn a_deleted_project_waits_in_the_trash_until_restored() {
        let store = store_with_drone().await;
        store.delete_project(&drone(), &tab("alice")).await.unwrap();

        assert_eq!(store.list_projects(None).await.unwrap(), []);
        assert!(matches!(
            store.read_project(&drone(), None).await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(
            store
                .project_entries(&drone(), None)
                .await
                .unwrap()
                .is_none()
        );
        assert!(store.lock_info(&drone()).is_none());
        let trashed = store
            .trashed_projects(Some(&actor("alice", None)))
            .await
            .unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(trashed[0].summary.address, drone());

        // The address stays reserved, and only its owner learns why.
        assert!(matches!(
            store
                .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Trashed(_))
        ));
        assert!(matches!(
            store
                .write_project(&drone(), &tab("bob"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Forbidden(_))
        ));
        assert_eq!(store.trashed_projects(None).await.unwrap(), []);
        assert_eq!(
            store
                .trashed_projects(Some(&actor("bob", None)))
                .await
                .unwrap(),
            []
        );
        assert!(matches!(
            store
                .restore_project(&drone(), Some(&actor("bob", None)))
                .await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(matches!(
            store.create_project(&drone(), &agent()).await,
            Err(CreateProjectError::Trashed(_))
        ));
        store
            .write_project(
                &at("other"),
                &tab("alice"),
                None,
                vec![file("main.hcl", "")],
            )
            .await
            .unwrap();
        assert!(matches!(
            store
                .rename_project(&at("other"), &tab("alice"), "drone")
                .await,
            Err(RenameProjectError::Trashed(_))
        ));

        let restored = store
            .restore_project(&drone(), Some(&actor("alice", None)))
            .await
            .unwrap();
        assert_eq!(restored.address, drone());
        assert_eq!(
            store
                .trashed_projects(Some(&actor("alice", None)))
                .await
                .unwrap(),
            []
        );
        let snapshot = store.read_project(&drone(), None).await.unwrap();
        assert_eq!(number_of(&snapshot.version), "1");
        assert_eq!(snapshot.files.len(), 3);
        assert!(matches!(
            store
                .restore_project(&drone(), Some(&actor("alice", None)))
                .await,
            Err(ProjectError::Unknown(_))
        ));
    }

    #[tokio::test]
    async fn deleting_for_good_frees_the_address_and_the_content() {
        let store = store_with_drone().await;
        assert!(matches!(
            store
                .purge_project(&drone(), Some(&actor("alice", None)))
                .await,
            Err(ProjectError::Unknown(_))
        ));
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        store
            .purge_project(&drone(), Some(&actor("alice", None)))
            .await
            .unwrap();
        assert_eq!(
            store
                .trashed_projects(Some(&actor("alice", None)))
                .await
                .unwrap(),
            []
        );
        assert_eq!(blob_count(&store).await, 0);

        let version = store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        assert_eq!(number_of(&version), "1");
    }

    #[tokio::test]
    async fn a_held_project_cannot_be_deleted_by_someone_else() {
        let store = store_with_drone().await;
        assert!(matches!(
            store.delete_project(&drone(), &tab("bob")).await,
            Err(DeleteProjectError::Forbidden(_))
        ));
        grant(&store, &drone(), "bob", Role::Owner).await;
        let _ = store.acquire_lock(&drone(), &tab("alice")).await.unwrap();
        assert!(matches!(
            store.delete_project(&drone(), &tab("bob")).await,
            Err(DeleteProjectError::Locked { ref holder }) if holder == "alice"
        ));
        assert_eq!(store.list_projects(None).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn projects_survive_a_restart() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("rhizome.db");
        let store = with_accounts(DatabaseStore::new(crate::db::open(&path).await.unwrap())).await;
        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "x")])
            .await
            .unwrap();
        store.pool.close().await;

        let store = DatabaseStore::new(crate::db::open(&path).await.unwrap());
        assert_eq!(content(&store, &drone(), "main.hcl").await, "x");
        assert_eq!(
            number_of(&store.project_version(&drone(), None).await.unwrap()),
            "1"
        );
    }

    #[tokio::test]
    async fn flow_files_are_compile_sources() {
        let store = store_with_drone().await;
        store
            .write_project(
                &drone(),
                &tab("alice"),
                Some(version_now(&store, &drone()).await),
                vec![
                    file("main.hcl", "system \"q\" {}\n"),
                    dir("flows"),
                    file("flows/tour.hcl", "flow {}\n"),
                    dir("flows/nested"),
                    file("flows/nested/other.hcl", "flow {}\n"),
                    file("notes.hcl", ""),
                ],
            )
            .await
            .unwrap();

        let sources = store
            .project_sources(&drone(), Some(&actor("alice", None)))
            .await
            .unwrap()
            .unwrap();
        let names: Vec<&str> = sources.iter().map(|s| s.filename.as_str()).collect();
        assert_eq!(names, ["flows/tour.hcl", "main.hcl"]);
    }

    #[tokio::test]
    async fn private_projects_are_hidden_from_everyone_without_a_role() {
        let store = store_with_drone().await;
        make(&store, &drone(), Visibility::Private).await;
        let bob = actor("bob", None);
        for viewer in [None, Some(&bob)] {
            assert_eq!(store.list_projects(viewer).await.unwrap(), []);
            assert!(matches!(
                store.read_project(&drone(), viewer).await,
                Err(ProjectError::Unknown(_))
            ));
            assert!(matches!(
                store
                    .read_file(&drone(), viewer, "main.hcl", u64::MAX)
                    .await,
                Err(ReadFileError::Unknown(_))
            ));
            assert!(
                store
                    .project_entries(&drone(), viewer)
                    .await
                    .unwrap()
                    .is_none()
            );
            assert!(
                store
                    .project_sources(&drone(), viewer)
                    .await
                    .unwrap()
                    .is_none()
            );
        }
        // Writing, locking and managing answer as if there were no project.
        assert!(matches!(
            store.acquire_lock(&drone(), &tab("bob")).await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(matches!(
            store
                .write_project(&drone(), &tab("bob"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Unknown(_))
        ));
        assert!(matches!(
            store.members(&drone(), Some(&bob)).await,
            Err(ManageError::Unknown(_))
        ));
        // Its owner sees and lists it as before.
        let listed = store
            .list_projects(Some(&actor("alice", None)))
            .await
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].visibility, Visibility::Private);
        assert_eq!(listed[0].role, Role::Owner);
    }

    #[tokio::test]
    async fn internal_projects_are_for_everyone_signed_in() {
        let store = store_with_drone().await;
        make(&store, &drone(), Visibility::Internal).await;
        assert_eq!(store.list_projects(None).await.unwrap(), []);
        assert!(store.read_project(&drone(), None).await.is_err());
        let bob = actor("bob", None);
        let listed = store.list_projects(Some(&bob)).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].role, Role::Viewer);
        assert!(
            store
                .read_file(&drone(), Some(&bob), "main.hcl", u64::MAX)
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn viewers_read_but_only_editors_take_the_lock() {
        let store = store_with_drone().await;
        make(&store, &drone(), Visibility::Private).await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        let bob = actor("bob", None);
        assert_eq!(
            store.project(&drone(), Some(&bob)).await.unwrap().role,
            Role::Viewer
        );
        assert!(matches!(
            store.acquire_lock(&drone(), &tab("bob")).await,
            Ok(LockOutcome::Forbidden(ref reason)) if reason.contains("Editor role")
        ));
        assert!(store.lock_info(&drone()).is_none());
        assert!(matches!(
            store
                .write_project(&drone(), &tab("bob"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Forbidden(_))
        ));
        assert!(matches!(
            store
                .create_file(&drone(), &tab("bob"), "docs/q.md", "# Q\n", None)
                .await,
            Err(FileWriteError::Refused(_))
        ));
        let op = rhizome_core::mutation::ModelOp::AddSystem {
            label: "rover".to_owned(),
            full_name: String::new(),
        };
        assert!(matches!(
            store.mutate(&drone(), &tab("bob"), op).await,
            Err(MutateProjectError::Forbidden(_))
        ));

        // An Editor edits, but does not manage.
        grant(&store, &drone(), "bob", Role::Editor).await;
        assert!(matches!(
            store.acquire_lock(&drone(), &tab("bob")).await,
            Ok(LockOutcome::Held { .. })
        ));
        assert!(matches!(
            store.rename_project(&drone(), &tab("bob"), "quad").await,
            Err(RenameProjectError::Forbidden(_))
        ));
        assert!(matches!(
            store.delete_project(&drone(), &tab("bob")).await,
            Err(DeleteProjectError::Forbidden(_))
        ));
        assert!(matches!(
            store
                .set_visibility(&drone(), &tab("bob"), Visibility::Public)
                .await,
            Err(ManageError::Forbidden(_))
        ));
        assert!(matches!(
            store.members(&drone(), Some(&bob)).await,
            Err(ManageError::Forbidden(_))
        ));

        // Lowered to Viewer, they let go at the next heartbeat.
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert!(matches!(
            store.heartbeat(&drone(), &tab("bob")).await,
            Ok(LockOutcome::Forbidden(_))
        ));
        assert!(store.lock_info(&drone()).is_none());
    }

    #[tokio::test]
    async fn owners_manage_who_has_which_role() {
        let store = store_with_drone().await;
        let alice = actor("alice", None);
        assert_eq!(store.members(&drone(), Some(&alice)).await.unwrap(), []);
        grant(&store, &drone(), "bob", Role::Editor).await;
        // Granting again changes the role.
        grant(&store, &drone(), "bob", Role::Owner).await;
        let members = store.members(&drone(), Some(&alice)).await.unwrap();
        assert_eq!(members.len(), 1);
        assert_eq!(members[0].kind, MemberKind::User);
        assert_eq!(members[0].handle, "bob");
        assert_eq!(members[0].role, Role::Owner);
        // An Owner by grant manages too.
        store
            .set_member(&drone(), &tab("bob"), "carol", Role::Viewer)
            .await
            .unwrap();
        assert_eq!(
            store.members(&drone(), Some(&alice)).await.unwrap().len(),
            2
        );

        assert!(matches!(
            store
                .set_member(&drone(), &tab("alice"), "nobody", Role::Viewer)
                .await,
            Err(ManageError::UnknownHandle(_))
        ));
        assert!(matches!(
            store
                .set_member(&drone(), &tab("alice"), "alice", Role::Viewer)
                .await,
            Err(ManageError::Invalid(_))
        ));
        assert!(
            store
                .remove_member(&drone(), &tab("alice"), "carol")
                .await
                .unwrap()
        );
        assert!(
            !store
                .remove_member(&drone(), &tab("alice"), "carol")
                .await
                .unwrap()
        );
    }

    #[tokio::test]
    async fn admins_are_owners_of_every_project() {
        let store = store_with_drone().await;
        make(&store, &drone(), Visibility::Private).await;
        let carol = actor("carol", None);
        let listed = store.list_projects(Some(&carol)).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].role, Role::Owner);
        assert!(matches!(
            store.acquire_lock(&drone(), &tab("carol")).await,
            Ok(LockOutcome::Held { .. })
        ));
        let op = rhizome_core::mutation::ModelOp::AddSystem {
            label: "admin-edit".to_owned(),
            full_name: String::new(),
        };
        store.mutate(&drone(), &tab("carol"), op).await.unwrap();
        let _ = store.release_lock(&drone(), &tab("carol")).await.unwrap();
        store
            .set_visibility(&drone(), &tab("carol"), Visibility::Internal)
            .await
            .unwrap();

        store.delete_project(&drone(), &tab("carol")).await.unwrap();
        let trashed = store.trashed_projects(Some(&carol)).await.unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(trashed[0].summary.role, Role::Owner);
        store.restore_project(&drone(), Some(&carol)).await.unwrap();
        store.delete_project(&drone(), &tab("carol")).await.unwrap();
        store.purge_project(&drone(), Some(&carol)).await.unwrap();
        assert_eq!(store.trashed_projects(Some(&carol)).await.unwrap(), []);
        assert_eq!(blob_count(&store).await, 0);
    }

    #[tokio::test]
    async fn groups_own_projects_and_share_them_with_their_members() {
        let store = store_with_drone().await;
        let crew = crew_owned_by_alice(&store).await;
        store
            .accounts
            .set_group_member(
                &crew,
                &user(&store, "bob").await,
                crate::access::GroupRole::Member,
                &Origin::system(),
            )
            .await
            .unwrap();
        let rover = ProjectAddress::new("crew", "rover");

        // Group owners create projects in the group; members do not.
        assert!(matches!(
            store.create_project(&rover, &tab("bob")).await,
            Err(CreateProjectError::Forbidden(_))
        ));
        store.create_project(&rover, &tab("alice")).await.unwrap();
        let _ = store.release_lock(&rover, &tab("alice")).await.unwrap();
        make(&store, &rover, Visibility::Private).await;

        // Members get the group's default role, Editor unless lowered.
        let bob = actor("bob", None);
        assert_eq!(
            store.project(&rover, Some(&bob)).await.unwrap().role,
            Role::Editor
        );
        assert!(matches!(
            store
                .set_visibility(&rover, &tab("bob"), Visibility::Public)
                .await,
            Err(ManageError::Forbidden(_))
        ));
        store
            .accounts
            .update_group(&crew, None, Some(Role::Viewer), &Origin::system())
            .await
            .unwrap();
        assert_eq!(
            store.project(&rover, Some(&bob)).await.unwrap().role,
            Role::Viewer
        );
        assert!(store.project(&rover, None).await.is_err());

        // A project can grant a role to a whole group.
        make(&store, &drone(), Visibility::Private).await;
        assert!(store.project(&drone(), Some(&bob)).await.is_err());
        grant(&store, &drone(), "crew", Role::Editor).await;
        assert_eq!(
            store.project(&drone(), Some(&bob)).await.unwrap().role,
            Role::Editor
        );
        let members = store
            .members(&drone(), Some(&actor("alice", None)))
            .await
            .unwrap();
        assert_eq!(members[0].kind, MemberKind::Group);
    }

    #[tokio::test]
    async fn renamed_and_moved_projects_redirect_from_their_old_addresses() {
        let store = store_with_drone().await;
        let alice = actor("alice", None);
        crew_owned_by_alice(&store).await;
        let quad = at("quad");
        store
            .rename_project(&drone(), &tab("alice"), "quad")
            .await
            .unwrap();
        assert_eq!(
            store.moved_to(&drone(), None).await.unwrap(),
            Some(quad.clone())
        );

        // A move keeps the slug, and every old address follows.
        let moved = store
            .transfer_project(&quad, &tab("alice"), "crew")
            .await
            .unwrap();
        let crew_quad = ProjectAddress::new("crew", "quad");
        assert_eq!(moved.address, crew_quad);
        assert_eq!(moved.role, Role::Owner);
        assert_eq!(
            store.moved_to(&drone(), None).await.unwrap(),
            Some(crew_quad.clone())
        );
        assert_eq!(
            store.moved_to(&quad, None).await.unwrap(),
            Some(crew_quad.clone())
        );
        assert_eq!(
            number_of(&store.project_version(&crew_quad, None).await.unwrap()),
            "1"
        );

        // Only to namespaces the caller owns.
        assert!(matches!(
            store
                .transfer_project(&crew_quad, &tab("alice"), "bob")
                .await,
            Err(ManageError::Forbidden(_))
        ));
        assert!(matches!(
            store.transfer_project(&crew_quad, &tab("bob"), "bob").await,
            Err(ManageError::Forbidden(_))
        ));

        // Who cannot see the project does not learn where it went.
        make(&store, &crew_quad, Visibility::Private).await;
        assert_eq!(store.moved_to(&drone(), None).await.unwrap(), None);
        assert_eq!(
            store.moved_to(&drone(), Some(&alice)).await.unwrap(),
            Some(crew_quad.clone())
        );

        // A new project at an old address takes it over.
        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        assert_eq!(store.moved_to(&drone(), Some(&alice)).await.unwrap(), None);
        assert_eq!(
            store.moved_to(&quad, Some(&alice)).await.unwrap(),
            Some(crew_quad)
        );
    }

    #[tokio::test]
    async fn renaming_a_handle_moves_its_projects_along() {
        let store = store_with_drone().await;
        store
            .rename_namespace("alice", "ada", &tab("alice"))
            .await
            .unwrap();
        let moved = ProjectAddress::new("ada", "drone");
        assert_eq!(
            store.moved_to(&drone(), None).await.unwrap(),
            Some(moved.clone())
        );
        assert_eq!(
            store
                .accounts
                .user(user_id("alice"))
                .await
                .unwrap()
                .unwrap()
                .handle,
            "ada"
        );
        let ada = Actor {
            handle: "ada".to_owned(),
            ..actor("alice", None)
        };
        assert_eq!(
            store.project(&moved, Some(&ada)).await.unwrap().role,
            Role::Owner
        );

        // Taken handles are refused, and so are projects someone else holds.
        assert!(matches!(
            store.rename_namespace("ada", "bob", &tab("alice")).await,
            Err(ManageError::Exists(_))
        ));
        assert!(matches!(
            store
                .rename_namespace("ada", "Not Valid", &tab("alice"))
                .await,
            Err(ManageError::Invalid(_))
        ));
        grant(&store, &moved, "bob", Role::Editor).await;
        let _ = store.acquire_lock(&moved, &tab("bob")).await.unwrap();
        assert!(matches!(
            store.rename_namespace("ada", "alice", &tab("alice")).await,
            Err(ManageError::Locked { ref holder }) if holder == "bob"
        ));
    }

    /// Every event on the instance, oldest first.
    async fn trail(store: &DatabaseStore) -> Vec<events::EventRecord> {
        let page = events::Page {
            before: None,
            limit: events::MAX_PAGE,
        };
        let mut records = events::trail(&store.pool, None, page).await.unwrap();
        records.reverse();
        records
    }

    /// The kinds of the events about `project`, oldest first.
    pub(super) async fn project_kinds(store: &DatabaseStore, project: &str) -> Vec<String> {
        trail(store)
            .await
            .into_iter()
            .filter(|record| record.project.as_deref() == Some(project))
            .map(|record| record.kind)
            .collect()
    }

    /// Saves `drone` twice, then changes its visibility, members, name and
    /// place, all as alice.
    async fn change_drone_in_every_way(store: &DatabaseStore) {
        let mut hints = Map::new();
        hints.insert("label".to_owned(), json!("Add component"));
        store
            .save_project(
                &drone(),
                &tab("alice"),
                None,
                vec![file("main.hcl", "")],
                hints,
                None,
            )
            .await
            .unwrap();
        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "x")])
            .await
            .unwrap();
        store
            .set_visibility(&drone(), &tab("alice"), Visibility::Private)
            .await
            .unwrap();
        store
            .set_member(&drone(), &tab("alice"), "bob", Role::Editor)
            .await
            .unwrap();
        store
            .set_member(&drone(), &tab("alice"), "bob", Role::Viewer)
            .await
            .unwrap();
        store
            .remove_member(&drone(), &tab("alice"), "bob")
            .await
            .unwrap();
        store
            .rename_project(&drone(), &tab("alice"), "quad")
            .await
            .unwrap();
        store
            .delete_project(&at("quad"), &tab("alice"))
            .await
            .unwrap();
        let alice = Some(actor("alice", None));
        store
            .restore_project(&at("quad"), alice.as_ref())
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn every_change_to_a_project_is_recorded_with_who_made_it() {
        let store = store().await;
        change_drone_in_every_way(&store).await;
        let records = trail(&store).await;
        let kinds: Vec<&str> = records
            .iter()
            .filter(|record| record.project.is_some())
            .map(|record| record.kind.as_str())
            .collect();
        assert_eq!(
            kinds,
            [
                "project.created",
                "project.saved",
                "project.visibility_changed",
                "member.role_changed",
                "member.role_changed",
                "member.removed",
                "project.renamed",
                "project.deleted",
                "project.restored",
            ]
        );
        let projects = records.iter().filter(|record| record.project.is_some());
        for record in projects {
            assert_eq!(record.actor.as_ref().unwrap().handle, "alice", "{record:?}");
            assert_eq!((record.via.as_str(), record.agent), ("web", false));
        }
        let project = |kind: &str| {
            records
                .iter()
                .find(|record| record.kind == kind)
                .cloned()
                .unwrap()
        };
        let created = project("project.created");
        assert_eq!(created.revision, Some(1));
        assert_eq!(created.payload["label"], json!("Add component"));
        assert_eq!(created.payload["files"]["added"], json!(["main.hcl"]));
        assert!(created.hold.is_some());
        let saved = project("project.saved");
        assert_eq!(saved.revision, Some(2));
        assert_eq!(saved.payload["files"]["changed"], json!(["main.hcl"]));
        assert_eq!(saved.hold, created.hold);
        assert_eq!(
            project("project.visibility_changed").payload,
            json!({ "from": "public", "to": "private" })
        );
        assert_eq!(
            project("member.role_changed").payload,
            json!({ "member": "bob", "memberKind": "user", "from": null, "to": "editor" })
        );
        assert_eq!(
            project("project.renamed").payload,
            json!({ "from": "alice/drone", "to": "alice/quad" })
        );
        assert_eq!(
            project("project.renamed").project.as_deref(),
            Some("alice/quad")
        );
    }

    #[tokio::test]
    async fn mcp_edits_are_recorded_as_an_agents_with_the_tool() {
        let store = store().await;
        store.create_project(&drone(), &agent()).await.unwrap();
        let entries = store.project_entries(&drone(), None).await.unwrap();
        assert!(entries.is_some());
        store
            .create_file(&drone(), &agent(), "docs/esc.md", "ESC", None)
            .await
            .unwrap();
        let records = trail(&store).await;
        let saves: Vec<_> = records
            .iter()
            .filter(|record| record.project.is_some())
            .collect();
        assert_eq!(saves.len(), 2);
        for save in &saves {
            assert_eq!((save.via.as_str(), save.agent), ("mcp", true));
            assert_eq!(save.client.as_deref(), Some("claude-code"));
        }
        assert_eq!(saves[0].payload["tool"], json!("create_project"));
        assert_eq!(saves[1].payload["tool"], json!("create_file"));
        assert_eq!(saves[1].payload["files"]["added"], json!(["docs/esc.md"]));
    }

    #[tokio::test]
    async fn a_model_operation_records_its_actions() {
        let store = store_with_drone().await;
        let op: rhizome_core::mutation::ModelOp = serde_json::from_value(json!({
            "kind": "rename_system", "path": "q", "newLabel": "quad"
        }))
        .unwrap();
        store.mutate(&drone(), &tab("alice"), op).await.unwrap();
        let records = trail(&store).await;
        let last = records.last().unwrap();
        assert_eq!(last.kind, "project.saved");
        assert_eq!(last.payload["tool"], json!("rename_system"));
        assert_eq!(last.payload["actions"][0]["op"], json!("rename_system"));
        assert!(last.payload["renames"].is_array(), "{:?}", last.payload);
    }

    #[tokio::test]
    async fn moves_and_handle_renames_are_recorded_for_every_project() {
        let store = store().await;
        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        store
            .rename_namespace("alice", "ally", &tab("alice"))
            .await
            .unwrap();
        let records = trail(&store).await;
        let renamed = records
            .iter()
            .find(|record| record.kind == "user.handle_changed")
            .unwrap();
        assert_eq!(renamed.payload, json!({ "from": "alice", "to": "ally" }));
        assert_eq!(
            project_kinds(&store, "ally/drone").await,
            ["project.moved"],
            "the move names the new address"
        );
    }

    #[tokio::test]
    async fn the_activity_feed_groups_saves_and_hides_membership_from_non_owners() {
        let store = store().await;
        for content in ["a", "b", "c"] {
            store
                .write_project(
                    &drone(),
                    &tab("alice"),
                    None,
                    vec![file("main.hcl", content)],
                )
                .await
                .unwrap();
        }
        store
            .set_member(&drone(), &tab("alice"), "bob", Role::Viewer)
            .await
            .unwrap();
        let page = events::Page {
            before: None,
            limit: 50,
        };
        let alice = Some(actor("alice", None));
        let owners = store
            .activity(&drone(), alice.as_ref(), page)
            .await
            .unwrap();
        assert_eq!(owners.entries.len(), 2, "{owners:?}");
        assert!(
            matches!(&owners.entries[0], events::ActivityEntry::Event(event) if event.kind == "member.role_changed")
        );
        let events::ActivityEntry::Edits(session) = &owners.entries[1] else {
            panic!("{owners:?}");
        };
        assert_eq!(session.saves, 3);
        assert!(session.created);
        assert_eq!(
            (session.first_revision, session.last_revision),
            (Some(1), Some(3))
        );
        assert_eq!(owners.next, None);

        let bob = Some(actor("bob", None));
        let viewers = store.activity(&drone(), bob.as_ref(), page).await.unwrap();
        assert_eq!(viewers.entries.len(), 1, "{viewers:?}");

        store
            .set_visibility(&drone(), &tab("alice"), Visibility::Private)
            .await
            .unwrap();
        store
            .remove_member(&drone(), &tab("alice"), "bob")
            .await
            .unwrap();
        assert!(matches!(
            store.activity(&drone(), bob.as_ref(), page).await,
            Err(ProjectError::Unknown(_))
        ));

        let small = events::Page {
            before: None,
            limit: 2,
        };
        let first = store
            .activity(&drone(), alice.as_ref(), small)
            .await
            .unwrap();
        let next = first.next.expect("more to read");
        let rest = store
            .activity(
                &drone(),
                alice.as_ref(),
                events::Page {
                    before: Some(next),
                    limit: 50,
                },
            )
            .await
            .unwrap();
        assert_ne!(rest.entries, []);
    }

    #[tokio::test]
    async fn purging_a_project_leaves_only_the_purge_in_the_trail() {
        let store = store_with_drone().await;
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        let alice = Some(actor("alice", None));
        store.purge_project(&drone(), alice.as_ref()).await.unwrap();
        assert_eq!(
            project_kinds(&store, "alice/drone").await,
            ["project.purged"]
        );
        let changed = sqlx::query("UPDATE events SET kind = 'x'")
            .execute(&store.pool)
            .await;
        assert!(changed.is_err());
        let deleted = sqlx::query("DELETE FROM events").execute(&store.pool).await;
        assert!(deleted.is_err());
    }

    /// The kinds in the activity feed of `drone`, saves included.
    async fn drone_feed(store: &DatabaseStore) -> Vec<String> {
        let page = events::Page {
            before: None,
            limit: events::MAX_PAGE,
        };
        let alice = actor("alice", None);
        let activity = store.activity(&drone(), Some(&alice), page).await.unwrap();
        activity
            .entries
            .into_iter()
            .map(|entry| match entry {
                events::ActivityEntry::Edits(_) => "edits".to_owned(),
                events::ActivityEntry::Event(event) => event.kind,
            })
            .collect()
    }

    #[tokio::test]
    async fn a_new_project_does_not_inherit_the_activity_of_a_purged_one() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        let alice = Some(actor("alice", None));
        store.purge_project(&drone(), alice.as_ref()).await.unwrap();
        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        assert_eq!(drone_feed(&store).await, ["edits"]);
    }

    #[tokio::test]
    async fn upgrading_removes_the_trail_of_projects_purged_earlier() {
        let store = store_with_drone().await;
        let pool = &store.pool;
        let live: i64 = sqlx::query_scalar("SELECT id FROM projects")
            .fetch_one(pool)
            .await
            .unwrap();
        let kept = trail(&store).await.len();
        // As an earlier server left it: an event of a purged project whose id
        // the live one reused, its purge, and a purged id nobody reused.
        sqlx::query(
            "INSERT INTO events (id, at, via, agent, project_id, project, kind)
             VALUES (-3, '', 'web', 0, ?1, 'alice/old', 'comment.created'),
                    (-2, '', 'web', 0, ?1, 'alice/old', 'project.purged'),
                    (-1, '', 'web', 0, ?1 + 1, 'alice/gone', 'project.saved')",
        )
        .bind(live)
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO notifications (user_id, reason, event_id, created_at)
             VALUES (?, 'mention', -3, '')",
        )
        .bind(user_id("alice"))
        .execute(pool)
        .await
        .unwrap();

        sqlx::raw_sql(include_str!("../migrations/0010_drop_purged_trails.sql"))
            .execute(pool)
            .await
            .unwrap();

        assert_eq!(project_kinds(&store, "alice/old").await, ["project.purged"]);
        assert_eq!(project_kinds(&store, "alice/gone").await, [""; 0]);
        assert_eq!(trail(&store).await.len(), kept + 1);
        let left: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM notifications n
             WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = n.event_id)",
        )
        .fetch_one(pool)
        .await
        .unwrap();
        assert_eq!(left, 0);
    }
}
