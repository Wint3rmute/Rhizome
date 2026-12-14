//! Database mode (proposal 0007): every project, its content and its history
//! in one SQLite database (see [`crate::db`]).
//!
//! A project's content is a tree of directories and files. Every save stores
//! the whole tree as a new revision whose files point at blobs keyed by the
//! SHA-256 of their content, so a save adds blobs only for the files that
//! changed, and every earlier revision stays readable. The project's version
//! is its newest (head) revision's number; a save names the revision it
//! started from, and a save based on an older one is refused.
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
//! account (see [`crate::accounts`]), and every revision is credited to the
//! account that saved it, with the session or access token it came through.
//! Until projects get names of their own, a project's name is its slug, as
//! in folder mode.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::SystemTime;

use async_trait::async_trait;
use rhizome_core::Source;
use sha2::{Digest as _, Sha256};
use sqlx::SqlitePool;
use tokio::sync::Mutex;

use crate::accounts::Accounts;
use crate::locks::{AcquireOutcome, HeartbeatOutcome, Holder, LockInfo, LockManager};
use crate::storage::{
    self, ConfinedPathError, CreateProjectError, DeleteProjectError, FileEdit, FileWriteError,
    FileWriteResult, MutateProjectError, ProjectEntry, ProjectError, ProjectFile, ProjectFileJson,
    ReadFileError, RenameProjectError, WriteProjectError,
};
use crate::store::{
    LockOutcome, ProjectAddress, ProjectSnapshot, ProjectSummary, ReleaseOutcome, Store,
    TrashedProject,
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
}

impl ProjectRow {
    /// The project as listed.
    fn summary(&self) -> ProjectSummary {
        ProjectSummary {
            address: ProjectAddress::new(&self.namespace, &self.slug),
            name: self.name.clone(),
            created_at: self.created_at.clone(),
            updated_at: self.updated_at.clone(),
        }
    }

    /// The version a save names as its base: the head revision's number.
    fn version(&self) -> String {
        self.head_revision.to_string()
    }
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
type Tree = BTreeMap<String, Option<String>>;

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

/// Why `holder` may not create a project at `project`, if they may not:
/// new projects go in the creator's own namespace, the handle of the account
/// behind the holder, with a slug that is a valid address.
fn refuse_creation(project: &ProjectAddress, holder: &Holder) -> Option<String> {
    match &holder.actor {
        None => Some("creating a project needs an account".to_owned()),
        Some(actor) if actor.handle != project.namespace => Some(format!(
            "`{project}` is not in your namespace: create projects as `{}/<slug>`",
            actor.handle
        )),
        Some(_) => None,
    }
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

/// The compile sources in `head`: `main.hcl`, `views/**.hcl` and
/// `docs/**.md`, as the CLI discovers them.
fn sources_of(head: &Head) -> Vec<Source> {
    head.iter()
        .filter_map(|(path, entry)| {
            let content = entry.content.as_ref()?;
            rhizome_core::is_project_source(std::path::Path::new(path)).then(|| Source {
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
        }
    }

    /// The project at `project`, in the trash or not.
    async fn find(&self, project: &ProjectAddress) -> Result<Option<ProjectRow>, sqlx::Error> {
        sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at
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

    /// The live project at `project`.
    ///
    /// # Errors
    ///
    /// Returns [`ProjectError::Unknown`] when there is none.
    async fn existing(&self, project: &ProjectAddress) -> Result<ProjectRow, ProjectError> {
        self.live(project)
            .await
            .map_err(io)?
            .ok_or_else(|| ProjectError::Unknown(project.to_string()))
    }

    /// The tree of `row`'s head revision.
    async fn head(&self, row: &ProjectRow) -> Result<Head, sqlx::Error> {
        let entries = sqlx::query!(
            r#"SELECT rf.path, b.content AS "content?", rf.changed_in, changed.created_at AS changed_at
               FROM revisions head
               JOIN revision_files rf ON rf.revision_id = head.id
               LEFT JOIN blobs b ON b.sha256 = rf.blob
               JOIN revisions changed
                 ON changed.project_id = head.project_id AND changed.number = rf.changed_in
               WHERE head.project_id = ? AND head.number = ?"#,
            row.id,
            row.head_revision,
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

    /// The live project at `project` with its head tree.
    ///
    /// # Errors
    ///
    /// Returns [`ProjectError::Unknown`] when there is none.
    async fn existing_with_head(
        &self,
        project: &ProjectAddress,
    ) -> Result<(ProjectRow, Head), ProjectError> {
        let row = self.existing(project).await?;
        let head = self.head(&row).await.map_err(io)?;
        Ok((row, head))
    }

    /// Takes (or renews) `project`'s lock for `holder`, as every write does
    /// first; `Err` carries the display name of whoever holds it instead.
    fn take_lock(&self, project: &ProjectAddress, holder: &Holder) -> Result<(), String> {
        match self.locks.acquire(&project.to_string(), holder) {
            AcquireOutcome::Acquired | AcquireOutcome::Renewed => Ok(()),
            AcquireOutcome::Refused { holder } => Err(holder.name),
        }
    }

    /// Saves `tree` as `project`'s next revision, by `holder`, creating the
    /// project when `existing` is `None`. `old` is the head the tree
    /// replaces, so unchanged files keep the revision they last changed in.
    /// Restarts the holder's idle timer and returns the new revision's
    /// number.
    async fn commit(
        &self,
        project: &ProjectAddress,
        existing: Option<&ProjectRow>,
        holder: &Holder,
        old: &Head,
        tree: &Tree,
    ) -> Result<i64, sqlx::Error> {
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
        let (project_id, number) = if let Some(row) = existing {
            (row.id, row.head_revision.saturating_add(1))
        } else {
            let id = sqlx::query_scalar!(
                "INSERT INTO projects (namespace, slug, name, head_revision, created_at, updated_at)
                 VALUES (?, ?, ?, 0, ?, ?) RETURNING id",
                project.namespace,
                project.slug,
                project.slug,
                now,
                now,
            )
            .fetch_one(&mut *tx)
            .await?;
            (id, 1)
        };
        let actor = holder.actor.as_ref();
        let author_id = actor.map(|actor| actor.user_id);
        let session_id = actor.and_then(|actor| actor.session_id);
        let token_id = actor.and_then(|actor| actor.token_id);
        let client = actor.and_then(|actor| actor.client.as_deref());
        let revision_id = sqlx::query_scalar!(
            "INSERT INTO revisions (project_id, number, author, holder, via, agent, edit_hold, created_at,
                                    author_id, session_id, token_id, client)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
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
        )
        .fetch_one(&mut *tx)
        .await?;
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
        sqlx::query!(
            "UPDATE projects SET head_revision = ?, updated_at = ? WHERE id = ?",
            number,
            now,
            project_id,
        )
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;

        let _ = self.locks.note_edit(&key, holder);
        Ok(number)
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

    async fn list_projects(&self) -> anyhow::Result<Vec<ProjectSummary>> {
        let rows = sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at
             FROM projects WHERE deleted_at IS NULL ORDER BY namespace, slug",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.iter().map(ProjectRow::summary).collect())
    }

    async fn project(&self, project: &ProjectAddress) -> Result<ProjectSummary, ProjectError> {
        Ok(self.existing(project).await?.summary())
    }

    async fn read_project(
        &self,
        project: &ProjectAddress,
    ) -> Result<ProjectSnapshot, ProjectError> {
        let (row, head) = self.existing_with_head(project).await?;
        let files = head
            .into_iter()
            .map(|(path, entry)| {
                let updated_at = entry.content.is_some().then_some(entry.changed_at);
                ProjectFile {
                    path,
                    content: entry.content,
                    updated_at,
                }
            })
            .collect();
        Ok(ProjectSnapshot {
            summary: row.summary(),
            version: row.version(),
            files,
        })
    }

    async fn project_version(&self, project: &ProjectAddress) -> Result<String, ProjectError> {
        Ok(self.existing(project).await?.version())
    }

    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo> {
        self.locks.get(&project.to_string())
    }

    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let row = self.existing(project).await?;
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
        let row = self.existing(project).await?;
        match self.locks.heartbeat(&project.to_string(), holder) {
            HeartbeatOutcome::Renewed => Ok(self.held(project, &row)),
            HeartbeatOutcome::NotHeld { holder } => Ok(LockOutcome::Refused { holder }),
        }
    }

    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError> {
        self.existing(project).await?;
        let key = project.to_string();
        if self.locks.release_if_held_by(&key, holder) {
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

    async fn write_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
    ) -> Result<String, WriteProjectError> {
        let tree = plan_tree(&files)?;
        let _writing = self.writer.lock().await;
        let existing = self.find(project).await.map_err(io)?;
        match &existing {
            Some(row) if row.deleted_at.is_some() => {
                return Err(WriteProjectError::Trashed(project.to_string()));
            }
            None if !storage::is_address(&project.slug) => {
                return Err(WriteProjectError::Unknown(project.to_string()));
            }
            None => {
                if let Some(reason) = refuse_creation(project, holder) {
                    return Err(WriteProjectError::Forbidden(reason));
                }
            }
            Some(_) => {}
        }
        self.take_lock(project, holder)
            .map_err(|name| WriteProjectError::Locked {
                project: project.to_string(),
                holder: name,
            })?;
        // A project that does not exist yet is at revision 0.
        let current = existing
            .as_ref()
            .map_or_else(|| "0".to_owned(), ProjectRow::version);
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
        let number = self
            .commit(project, existing.as_ref(), holder, &head, &tree)
            .await
            .map_err(io)?;
        Ok(number.to_string())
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
        let Some(row) = self.live(project).await.map_err(io)? else {
            return Err(RenameProjectError::Unknown(project.to_string()));
        };
        let target = ProjectAddress::new(&project.namespace, &new_slug);
        let held_elsewhere = |address: &ProjectAddress| {
            self.locks
                .get(&address.to_string())
                .filter(|info| info.holder.id != holder.id)
                .map(|info| info.holder.name)
        };
        if target == *project {
            return held_elsewhere(project).map_or_else(
                || Ok(row.summary()),
                |name| Err(RenameProjectError::Locked { holder: name }),
            );
        }
        if let Some(name) = held_elsewhere(&target) {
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
        let renamed = sqlx::query!(
            "UPDATE projects SET slug = ?, name = ?, updated_at = ? WHERE id = ?",
            new_slug,
            new_slug,
            now,
            row.id,
        )
        .execute(&self.pool)
        .await;
        // The project has moved (or failed to): the new address starts free.
        self.locks.release(&project.to_string());
        renamed.map_err(io)?;
        Ok(ProjectSummary {
            address: target,
            name: new_slug,
            created_at: row.created_at,
            updated_at: now,
        })
    }

    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError> {
        let _writing = self.writer.lock().await;
        let Some(row) = self.live(project).await.map_err(io)? else {
            return Err(DeleteProjectError::Unknown(project.to_string()));
        };
        self.take_lock(project, holder)
            .map_err(|name| DeleteProjectError::Locked { holder: name })?;
        let now = now();
        let deleted = sqlx::query!(
            "UPDATE projects SET deleted_at = ? WHERE id = ?",
            now,
            row.id,
        )
        .execute(&self.pool)
        .await;
        self.locks.release(&project.to_string());
        deleted.map_err(io)?;
        Ok(())
    }

    async fn trashed_projects(&self) -> anyhow::Result<Vec<TrashedProject>> {
        let rows = sqlx::query_as!(
            ProjectRow,
            "SELECT id, namespace, slug, name, head_revision, created_at, updated_at, deleted_at
             FROM projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, namespace, slug",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let deleted_at = row.deleted_at.clone()?;
                Some(TrashedProject {
                    summary: row.summary(),
                    deleted_at,
                })
            })
            .collect())
    }

    async fn restore_project(
        &self,
        project: &ProjectAddress,
    ) -> Result<ProjectSummary, ProjectError> {
        let _writing = self.writer.lock().await;
        let row = self
            .find(project)
            .await
            .map_err(io)?
            .filter(|row| row.deleted_at.is_some())
            .ok_or_else(|| ProjectError::Unknown(project.to_string()))?;
        sqlx::query!("UPDATE projects SET deleted_at = NULL WHERE id = ?", row.id)
            .execute(&self.pool)
            .await
            .map_err(io)?;
        Ok(row.summary())
    }

    async fn purge_project(&self, project: &ProjectAddress) -> Result<(), ProjectError> {
        let _writing = self.writer.lock().await;
        let row = self
            .find(project)
            .await
            .map_err(io)?
            .filter(|row| row.deleted_at.is_some())
            .ok_or_else(|| ProjectError::Unknown(project.to_string()))?;
        let mut tx = self.pool.begin().await.map_err(io)?;
        // Revisions and their file lists go with the project (ON DELETE
        // CASCADE); blobs no other revision uses go after them.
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
        tx.commit().await.map_err(io)?;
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
        if let Some(reason) = refuse_creation(project, holder) {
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
        let number = self
            .commit(project, None, holder, &Head::new(), &tree)
            .await
            .map_err(io)?;
        Ok(number.to_string())
    }

    async fn project_entries(
        &self,
        project: &ProjectAddress,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error> {
        let Some(row) = self.live(project).await.map_err(io)? else {
            return Ok(None);
        };
        let head = self.head(&row).await.map_err(io)?;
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
    ) -> Result<Option<Vec<Source>>, std::io::Error> {
        let Some(row) = self.live(project).await.map_err(io)? else {
            return Ok(None);
        };
        let head = self.head(&row).await.map_err(io)?;
        Ok(Some(sources_of(&head)))
    }

    async fn read_file(
        &self,
        project: &ProjectAddress,
        path: &str,
        max_bytes: u64,
    ) -> Result<String, ReadFileError> {
        let (_, head) = self
            .existing_with_head(project)
            .await
            .map_err(|err| match err {
                ProjectError::Unknown(id) => ReadFileError::Unknown(id),
                ProjectError::Io(err) => ReadFileError::Io(err),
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
        let (row, head) = self
            .existing_with_head(project)
            .await
            .map_err(file_project_error)?;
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
        self.commit(project, Some(&row), holder, &head, &tree)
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
        let (row, head) = self
            .existing_with_head(project)
            .await
            .map_err(file_project_error)?;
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
        self.commit(project, Some(&row), holder, &head, &tree)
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
        let (row, head) = self
            .existing_with_head(project)
            .await
            .map_err(|err| match err {
                ProjectError::Unknown(id) => MutateProjectError::Unknown(id),
                ProjectError::Io(err) => MutateProjectError::Io(err),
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
        // A rename carries over to the views and moves the renamed entity's
        // documentation, as in folder mode.
        let files = head
            .iter()
            .filter_map(|(path, entry)| Some((path.as_str(), entry.content.as_deref()?)));
        for (path, view) in storage::renamed_views(files, &result.renames) {
            tree.insert(path, Some(view));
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

        self.commit(project, Some(&row), holder, &head, &tree)
            .await
            .map_err(io)?;
        Ok(result)
    }
}

/// A project lookup failure, as the file tools report it.
fn file_project_error(err: ProjectError) -> FileWriteError {
    match err {
        ProjectError::Unknown(id) => FileWriteError::Unknown(id),
        ProjectError::Io(err) => FileWriteError::Io(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::accounts::Actor;

    /// The row id of the account [`store`] makes for `name`.
    fn user_id(name: &str) -> i64 {
        match name {
            "alice" => 1,
            "bob" => 2,
            _ => panic!("no account for {name}"),
        }
    }

    /// The account behind a holder of `name`.
    fn actor(name: &str, client: Option<&str>) -> Actor {
        Actor {
            user_id: user_id(name),
            handle: name.to_owned(),
            session_id: None,
            token_id: None,
            client: client.map(ToOwned::to_owned),
        }
    }

    /// A browser tab of `name`.
    fn tab(name: &str) -> Holder {
        Holder {
            actor: Some(actor(name, None)),
            ..Holder::new(format!("{name}-session#tab"), name.to_owned())
        }
    }

    /// An MCP session of alice's, through claude-code.
    fn agent() -> Holder {
        Holder {
            actor: Some(actor("alice", Some("claude-code"))),
            ..Holder::new("mcp#0123456789abcdef", "alice via claude-code")
        }
    }

    /// `alice/<slug>`.
    fn at(slug: &str) -> ProjectAddress {
        ProjectAddress::new("alice", slug)
    }

    /// A directory entry of a whole-tree save.
    fn dir(path: &str) -> ProjectFileJson {
        ProjectFileJson {
            path: path.to_owned(),
            content: None,
        }
    }

    /// A file entry of a whole-tree save.
    fn file(path: &str, content: &str) -> ProjectFileJson {
        ProjectFileJson {
            path: path.to_owned(),
            content: Some(content.to_owned()),
        }
    }

    /// `alice/drone`.
    fn drone() -> ProjectAddress {
        at("drone")
    }

    /// The model of the `demo` project: two definitions in one system.
    const DEMO_MODEL: &str = r#"component "router" {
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
    const DEMO_VIEW: &str = r#"view "main" {
  system = "demo"
  node "demo/router" {
    x = 0
    y = 0
  }
}
"#;

    /// An in-memory store with the accounts `alice` and `bob`.
    async fn store() -> DatabaseStore {
        with_accounts(DatabaseStore::new(
            crate::db::open_in_memory().await.unwrap(),
        ))
        .await
    }

    /// `store` with the accounts `alice` and `bob`, as [`user_id`] numbers
    /// them.
    async fn with_accounts(store: DatabaseStore) -> DatabaseStore {
        for name in ["alice", "bob"] {
            let user = store.accounts.create_user(name, name, false).await.unwrap();
            assert_eq!(user.id, user_id(name));
        }
        store
    }

    /// An in-memory store holding `alice/drone`, saved once by alice.
    async fn store_with_drone() -> DatabaseStore {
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
        assert_eq!(version, "1");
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

    /// The content of `path` in `project`'s head.
    async fn content(store: &DatabaseStore, project: &ProjectAddress, path: &str) -> String {
        store.read_file(project, path, u64::MAX).await.unwrap()
    }

    #[tokio::test]
    async fn the_first_save_creates_the_project_at_revision_one() {
        let store = store_with_drone().await;
        let listed = store.list_projects().await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].address, drone());
        assert_eq!(listed[0].name, "drone");

        let snapshot = store.read_project(&drone()).await.unwrap();
        assert_eq!(snapshot.version, "1");
        let paths: Vec<&str> = snapshot.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["main.hcl", "views", "views/main.hcl"]);
        assert!(snapshot.files[0].updated_at.is_some());
        assert_eq!(snapshot.files[1].updated_at, None);
        assert_eq!(store.project_version(&drone()).await.unwrap(), "1");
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
        assert_eq!(version, "1");
        let version = store
            .write_project(
                &drone(),
                &alice,
                Some(version),
                vec![file("main.hcl", "system \"r\" {}\n")],
            )
            .await
            .unwrap();
        assert_eq!(version, "2");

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
            store.project_entries(&drone()).await.unwrap().unwrap(),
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
        assert_eq!(save("1", "system \"a\" {}\n").await.unwrap(), "2");
        assert!(matches!(
            save("1", "system \"b\" {}\n").await,
            Err(WriteProjectError::StaleVersion { ref current }) if current == "2"
        ));
        assert_eq!(
            content(&store, &drone(), "main.hcl").await,
            "system \"a\" {}\n"
        );
    }

    #[tokio::test]
    async fn a_save_that_changes_nothing_adds_no_revision() {
        let store = store_with_drone().await;
        let snapshot = store.read_project(&drone()).await.unwrap();
        let files = snapshot
            .files
            .iter()
            .map(|f| ProjectFileJson {
                path: f.path.clone(),
                content: f.content.clone(),
            })
            .collect();
        let version = store
            .write_project(&drone(), &tab("alice"), Some("1".to_owned()), files)
            .await
            .unwrap();
        assert_eq!(version, "1");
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
        let entries = store.project_entries(&drone()).await.unwrap().unwrap();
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
    async fn saves_are_refused_while_someone_else_holds_the_project() {
        let store = store_with_drone().await;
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
        assert_eq!(store.list_projects().await.unwrap(), []);
    }

    #[tokio::test]
    async fn a_directory_brings_its_parents() {
        let store = store().await;
        store
            .write_project(&drone(), &tab("alice"), None, vec![dir("docs/net")])
            .await
            .unwrap();
        let snapshot = store.read_project(&drone()).await.unwrap();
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

        // Once created, anyone may edit it (permissions come with groups).
        store
            .write_project(&bobs, &tab("bob"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        let _ = store.release_lock(&bobs, &tab("bob")).await.unwrap();
        store
            .write_project(&bobs, &tab("alice"), None, vec![file("main.hcl", "x")])
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn mcp_saves_are_recorded_as_an_agents() {
        let store = store().await;
        let version = store.create_project(&drone(), &agent()).await.unwrap();
        assert_eq!(version, "1");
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
        assert_eq!(store.project_version(&drone()).await.unwrap(), "2");
        // The missing parents came along.
        let snapshot = store.read_project(&drone()).await.unwrap();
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
        assert_eq!(store.project_version(&drone()).await.unwrap(), "3");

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
        assert_eq!(store.project_version(&drone()).await.unwrap(), "3");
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
            match store.read_file(&drone(), path, u64::MAX).await {
                Err(ReadFileError::Refused(message)) => assert_eq!(message, expected),
                other => panic!("{path}: {other:?}"),
            }
        }
        assert!(matches!(
            store.read_file(&drone(), "main.hcl", 3).await,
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
                .read_file(&demo, "docs/router.md", u64::MAX)
                .await
                .is_err()
        );
        assert_eq!(store.project_version(&demo).await.unwrap(), "2");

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
        assert_eq!(store.project_version(&demo).await.unwrap(), "3");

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
        assert_eq!(store.project_version(&demo).await.unwrap(), "3");
    }

    #[tokio::test]
    async fn a_rename_moves_the_project_with_its_history() {
        let store = store_with_drone().await;
        let renamed = store
            .rename_project(&drone(), &tab("alice"), "Quad Copter")
            .await
            .unwrap();
        assert_eq!(renamed.address, at("quad-copter"));
        assert!(store.read_project(&drone()).await.is_err());
        let quad = at("quad-copter");
        assert_eq!(store.project_version(&quad).await.unwrap(), "1");
        assert_eq!(revisions(&store, &quad).await.len(), 1);
        // The old address is free again; the new one starts unlocked.
        assert!(store.lock_info(&drone()).is_none());
        assert!(store.lock_info(&quad).is_none());

        store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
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

        assert_eq!(store.list_projects().await.unwrap(), []);
        assert!(matches!(
            store.read_project(&drone()).await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(store.project_entries(&drone()).await.unwrap().is_none());
        assert!(store.lock_info(&drone()).is_none());
        let trashed = store.trashed_projects().await.unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(trashed[0].summary.address, drone());

        // The address stays reserved.
        assert!(matches!(
            store
                .write_project(&drone(), &tab("bob"), None, vec![file("main.hcl", "")])
                .await,
            Err(WriteProjectError::Trashed(_))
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

        let restored = store.restore_project(&drone()).await.unwrap();
        assert_eq!(restored.address, drone());
        assert_eq!(store.trashed_projects().await.unwrap(), []);
        let snapshot = store.read_project(&drone()).await.unwrap();
        assert_eq!(snapshot.version, "1");
        assert_eq!(snapshot.files.len(), 3);
        assert!(matches!(
            store.restore_project(&drone()).await,
            Err(ProjectError::Unknown(_))
        ));
    }

    #[tokio::test]
    async fn deleting_for_good_frees_the_address_and_the_content() {
        let store = store_with_drone().await;
        assert!(matches!(
            store.purge_project(&drone()).await,
            Err(ProjectError::Unknown(_))
        ));
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        store.purge_project(&drone()).await.unwrap();
        assert_eq!(store.trashed_projects().await.unwrap(), []);
        assert_eq!(blob_count(&store).await, 0);

        let version = store
            .write_project(&drone(), &tab("alice"), None, vec![file("main.hcl", "")])
            .await
            .unwrap();
        assert_eq!(version, "1");
    }

    #[tokio::test]
    async fn a_held_project_cannot_be_deleted_by_someone_else() {
        let store = store_with_drone().await;
        let _ = store.acquire_lock(&drone(), &tab("alice")).await.unwrap();
        assert!(matches!(
            store.delete_project(&drone(), &tab("bob")).await,
            Err(DeleteProjectError::Locked { ref holder }) if holder == "alice"
        ));
        assert_eq!(store.list_projects().await.unwrap().len(), 1);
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
        assert_eq!(store.project_version(&drone()).await.unwrap(), "1");
    }
}
