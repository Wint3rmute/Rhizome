//! The storage boundary (proposal 0007).
//!
//! Every server mode keeps its projects behind [`Store`](crate::store::Store),
//! and the HTTP handlers and the MCP tools both call it, the way they already
//! share the lock manager. Folder mode
//! ([`FolderStore`](crate::store::FolderStore)) is the only implementation so
//! far: one plain directory per project (see [`crate::storage`]), all of them
//! in the [`LOCAL_NAMESPACE`](crate::store::LOCAL_NAMESPACE).
//!
//! The trait is async for database mode; the folder store runs its
//! filesystem work on tokio's blocking pool, so callers never block the
//! runtime.
//!
//! Every operation names who asks: reads take the viewer (the
//! [`Actor`](crate::accounts::Actor) behind the request, `None` for an
//! anonymous one) and writes the lock [`Holder`](crate::locks::Holder),
//! which carries the actor. In database mode the store checks their role on
//! the project ([`crate::access`]) before anything else, so
//! the HTTP API and the MCP tools follow the same rules. A project the
//! viewer may not see answers as unknown. Folder mode has no accounts and
//! lets everyone do everything.

use std::fmt;
use std::path::PathBuf;

use async_trait::async_trait;
use rhizome_core::Source;

use crate::access::{Role, Visibility};
use crate::accounts::Actor;
use crate::embeds::{EmbedLink, EmbedView, NewEmbedLink};
use crate::history::{At, Baseline, NewBaseline, PastSnapshot, RevisionInfo, RevisionPage};
use crate::inboxes::Inboxes;
use crate::locks::{AcquireOutcome, HeartbeatOutcome, Holder, LockInfo, LockManager};
use crate::storage::{
    self, CreateProjectError, DeleteProjectError, FileEdit, FileWriteError, FileWriteResult,
    MutateProjectError, ProjectEntry, ProjectError, ProjectFile, ProjectFileJson, ReadFileError,
    RenameProjectError, WriteProjectError,
};
use crate::threads::{Cursors, Inbox, NewThread, Thread};

/// The namespace of every project in folder mode (and in the browser-only
/// app): `/projects/local/<slug>`.
pub const LOCAL_NAMESPACE: &str = "local";

/// Where a project lives: its namespace and its slug. Written
/// `<namespace>/<slug>`, which is both its URL (`/projects/local/drone`)
/// and its MCP project id (`local/drone`).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ProjectAddress {
    /// The user, group or `local` namespace the project lives in.
    pub namespace: String,
    /// The project's slug within the namespace.
    pub slug: String,
}

impl ProjectAddress {
    /// An address from its parts.
    #[must_use]
    pub fn new(namespace: impl Into<String>, slug: impl Into<String>) -> Self {
        Self {
            namespace: namespace.into(),
            slug: slug.into(),
        }
    }

    /// The address of `slug` in the [`LOCAL_NAMESPACE`].
    #[must_use]
    pub fn local(slug: impl Into<String>) -> Self {
        Self::new(LOCAL_NAMESPACE, slug)
    }

    /// Parses `<namespace>/<slug>`; `None` unless there are exactly two
    /// non-empty parts.
    #[must_use]
    pub fn parse(id: &str) -> Option<Self> {
        let (namespace, slug) = id.split_once('/')?;
        if namespace.is_empty() || slug.is_empty() || slug.contains('/') {
            return None;
        }
        Some(Self::new(namespace, slug))
    }
}

impl fmt::Display for ProjectAddress {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}", self.namespace, self.slug)
    }
}

/// One project as listed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSummary {
    /// User or group display name supplied by database project listings.
    pub namespace_display_name: Option<String>,
    /// Where the project lives.
    pub address: ProjectAddress,
    /// Its display name.
    pub name: String,
    /// When it was created, RFC 3339.
    pub created_at: String,
    /// When it last changed, RFC 3339.
    pub updated_at: String,
    /// Who may see it besides its members. Always public in folder mode.
    pub visibility: Visibility,
    /// The viewer's role on it. Always Owner in folder mode.
    pub role: Role,
}

/// A project in the trash (database mode): it is listed only there, and its
/// address stays reserved until it is restored or deleted for good.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrashedProject {
    /// What the project is.
    pub summary: ProjectSummary,
    /// When it was moved to the trash, RFC 3339.
    pub deleted_at: String,
}

/// One project with its whole tree, as `GET /api/projects/{p}/files` reads
/// it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectSnapshot {
    /// What the project is.
    pub summary: ProjectSummary,
    /// The version a save names as its base.
    pub version: String,
    /// Every directory and file, parents first.
    pub files: Vec<ProjectFile>,
}

/// What [`Store::patch_project`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Patched {
    /// The version the changes were applied to.
    pub previous: String,
    /// The project's version after them.
    pub version: String,
    /// The files changed or deleted, normalized and sorted.
    pub paths: Vec<String>,
}

/// `files` (a stored tree) with `changes` applied, as a whole tree to save,
/// and the paths changed.
///
/// # Errors
///
/// [`WriteProjectError::Malformed`] when a path is not a writable project
/// path or names a directory.
pub(crate) fn apply_changes(
    files: Vec<ProjectFile>,
    changes: Vec<(String, Option<String>)>,
) -> Result<(Vec<ProjectFileJson>, Vec<String>), WriteProjectError> {
    let mut tree: std::collections::BTreeMap<String, Option<String>> = files
        .into_iter()
        .map(|file| (file.path, file.content))
        .collect();
    let mut paths = std::collections::BTreeSet::new();
    for (raw, content) in changes {
        let path = match storage::normalize_relative(&raw) {
            Ok(path) if !path.is_empty() => path,
            _ => {
                return Err(WriteProjectError::Malformed(format!(
                    "path `{raw}` is not a file inside the project"
                )));
            }
        };
        if matches!(tree.get(&path), Some(None)) {
            return Err(WriteProjectError::Malformed(format!(
                "`{path}` is a directory, not a file"
            )));
        }
        match content {
            Some(content) => {
                let mut parent = path.as_str();
                while let Some((dir, _)) = parent.rsplit_once('/') {
                    tree.entry(dir.to_owned()).or_insert(None);
                    parent = dir;
                }
                tree.insert(path.clone(), Some(content));
            }
            None => {
                tree.remove(&path);
            }
        }
        if !paths.insert(path) {
            return Err(WriteProjectError::Malformed(format!(
                "two changes name the file `{raw}`"
            )));
        }
    }
    let files = tree
        .into_iter()
        .map(|(path, content)| ProjectFileJson { path, content })
        .collect();
    Ok((files, paths.into_iter().collect()))
}

/// Saves `snapshot` with `changes` applied: the second half of
/// [`Store::patch_project`]. The tree comes from the snapshot, so the save is
/// based on the snapshot's version. When `base_version` names another one it
/// is refused, even if the project is back at that version by now: the files
/// the patch does not name would come from the snapshot in between.
async fn save_patch<S: Store + ?Sized>(
    store: &S,
    project: &ProjectAddress,
    holder: &Holder,
    (snapshot, base_version): (ProjectSnapshot, Option<String>),
    changes: Vec<(String, Option<String>)>,
    hints: serde_json::Map<String, serde_json::Value>,
) -> Result<Patched, WriteProjectError> {
    let (files, paths) = apply_changes(snapshot.files, changes)?;
    let previous = if base_version.is_none_or(|base| base == snapshot.version) {
        snapshot.version
    } else {
        // No project is at this version. The store refuses it like any
        // stale save, after the checks that come first (access, the lock).
        String::new()
    };
    let version = store
        .save_project(project, holder, Some(previous.clone()), files, hints, None)
        .await?;
    Ok(Patched {
        previous,
        version,
        paths,
    })
}

/// The answer to taking or renewing a lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LockOutcome {
    /// The caller holds the project now.
    Held {
        /// The lock, as watchers see it.
        lock: LockInfo,
        /// The project's version, so the holder can chain its first save.
        version: String,
    },
    /// Someone else holds the project; carries who, or `None` when a
    /// heartbeat found the project free (the caller must take the lock
    /// again).
    Refused {
        /// Who holds the project, if anyone.
        holder: Option<Holder>,
    },
    /// The caller may see the project but not edit it, so it may not take
    /// the lock; carries why.
    Forbidden(String),
}

/// The answer to letting go of a lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReleaseOutcome {
    /// The project is free now, or was already.
    Released,
    /// Someone else holds it, and keeps holding it: there is no
    /// force-unlock.
    HeldByOther {
        /// Who holds the project.
        holder: Holder,
    },
}

/// Who a project grants a role to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemberKind {
    /// A person.
    User,
    /// A group, for everyone in it.
    Group,
}

impl MemberKind {
    /// The name the API uses.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::Group => "group",
        }
    }
}

/// A person or group a project grants a role to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectMember {
    /// A person or a group.
    pub kind: MemberKind,
    /// Their handle.
    pub handle: String,
    /// Their name.
    pub display_name: String,
    /// The role granted.
    pub role: Role,
    /// Whether the person's account is deactivated (never for a group).
    pub deactivated: bool,
}

/// Why managing a project (visibility, members, transfers, handle renames)
/// failed.
#[derive(Debug, thiserror::Error)]
pub enum ManageError {
    /// No project with this address, or one the caller may not see.
    #[error("unknown project `{0}`")]
    Unknown(String),
    /// No user or group has the username.
    #[error("no user or group has the username `{0}`")]
    UnknownHandle(String),
    /// No revision or baseline answers to what was asked for; carries
    /// which.
    #[error("{0}")]
    Missing(String),
    /// The caller may not do this; carries why.
    #[error("{0}")]
    Forbidden(String),
    /// The request is not valid; carries why.
    #[error("{0}")]
    Invalid(String),
    /// The target address or handle is taken.
    #[error("`{0}` is taken")]
    Exists(String),
    /// A project in the trash holds the target address.
    #[error("project `{0}` is in the trash: restore it or delete it for good first")]
    Trashed(String),
    /// Someone else holds a lock the change needs; carries their name.
    #[error("project is locked by `{holder}`")]
    Locked {
        /// The display name of whoever holds the lock.
        holder: String,
    },
    /// Folder mode has no accounts, members, visibility or history.
    #[error("folder mode has no accounts or history")]
    Unsupported,
    /// The storage failed.
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

/// Where projects live: one implementation per server mode.
#[async_trait]
pub trait Store: Send + Sync + fmt::Debug {
    /// The mode `GET /api/instance` reports: `folder` or `database`.
    fn mode(&self) -> &'static str;

    /// The accounts, in database mode; folder mode has none.
    fn accounts(&self) -> Option<crate::accounts::Accounts> {
        None
    }

    /// The SQLite pool, in database mode; folder mode has none.
    fn database_pool(&self) -> Option<&sqlx::SqlitePool> {
        None
    }

    /// The directory holding `project`'s files, when the store keeps them
    /// as plain files that other programs can change (folder mode), so live
    /// updates can watch it. `None` elsewhere.
    fn project_dir(&self, _project: &ProjectAddress) -> Option<std::path::PathBuf> {
        None
    }

    /// Every project `viewer` can see, sorted by address.
    async fn list_projects(&self, viewer: Option<&Actor>) -> anyhow::Result<Vec<ProjectSummary>>;

    /// One project's metadata.
    async fn project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError>;

    /// One project's whole tree with contents.
    async fn read_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSnapshot, ProjectError>;

    /// The project's version, also for directories that are not a project
    /// yet (a save can create one).
    async fn project_version(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<String, ProjectError>;

    /// Where the project that used to live at `project` lives now, when it
    /// was renamed or moved and `viewer` can see it. Only database mode
    /// keeps old addresses.
    async fn moved_to(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> anyhow::Result<Option<ProjectAddress>> {
        Ok(None)
    }

    /// Who holds the project, if anyone.
    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo>;

    /// Takes or renews the project's lock for `holder`.
    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError>;

    /// Renews `holder`'s lease without counting as an edit.
    async fn heartbeat(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError>;

    /// Frees the project when `holder` holds it.
    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError>;

    /// Replaces the project's tree with `files`, creating the project when
    /// needed; returns the new version. `hints` say what the save did (the
    /// web app's undo label, logged actions and renames) for the audit
    /// trail, already checked by [`crate::events::save_hints`]; folder mode
    /// keeps no trail and ignores them. `visibility` is who may see the
    /// project when this save creates it ([`Visibility::DEFAULT`] when
    /// absent); any other save leaves it as it is, and folder mode has none.
    async fn save_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
        hints: serde_json::Map<String, serde_json::Value>,
        visibility: Option<Visibility>,
    ) -> Result<String, WriteProjectError>;

    /// [`Store::save_project`] without hints or a visibility.
    async fn write_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
    ) -> Result<String, WriteProjectError> {
        self.save_project(
            project,
            holder,
            base_version,
            files,
            serde_json::Map::new(),
            None,
        )
        .await
    }

    /// Changes only the files in `changes` (a path to its new content, or
    /// `None` to delete it) and leaves the rest of the tree as it is:
    /// [`Store::save_project`] with the stored tree and the changes applied,
    /// so the lock, the version check, the revision and the audit trail are
    /// those of a whole save. Directories a new file needs are added. The
    /// save is always checked against the version of the tree read here,
    /// so a write that slipped in between is refused rather than
    /// overwritten; a `base_version` has to be that same version. The
    /// project must exist.
    async fn patch_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        changes: Vec<(String, Option<String>)>,
        hints: serde_json::Map<String, serde_json::Value>,
    ) -> Result<Patched, WriteProjectError> {
        let snapshot = self
            .read_project(project, holder.actor.as_ref())
            .await
            .map_err(|err| match err {
                ProjectError::Unknown(name) => WriteProjectError::Unknown(name),
                ProjectError::Io(err) => WriteProjectError::Io(err),
            })?;
        save_patch(
            self,
            project,
            holder,
            (snapshot, base_version),
            changes,
            hints,
        )
        .await
    }

    /// Renames the project to `name`, which also moves it to the address
    /// derived from the name.
    async fn rename_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        name: &str,
    ) -> Result<ProjectSummary, RenameProjectError>;

    /// Deletes the project: for good in folder mode, to the trash in
    /// database mode.
    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError>;

    /// The projects in the trash that `viewer` owns, most recently deleted
    /// first. Folder mode deletes for good, so its trash is always empty.
    async fn trashed_projects(
        &self,
        _viewer: Option<&Actor>,
    ) -> anyhow::Result<Vec<TrashedProject>> {
        Ok(Vec::new())
    }

    /// Takes a project out of the trash, as it was when it was deleted.
    /// Only its owners can.
    async fn restore_project(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        Err(ProjectError::Unknown(project.to_string()))
    }

    /// Deletes a project in the trash for good, with its history, which
    /// frees its address. Only its owners can.
    async fn purge_project(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<(), ProjectError> {
        Err(ProjectError::Unknown(project.to_string()))
    }

    /// A page of the project's activity feed, newest first: saves grouped
    /// into editing sessions, and renames, moves, visibility changes and,
    /// for owners, membership changes. Folder mode keeps no history.
    async fn activity(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
        _page: crate::events::Page,
    ) -> Result<crate::events::Activity, ProjectError> {
        Err(ProjectError::Unknown(project.to_string()))
    }

    /// A page of the project's revisions, newest first: those numbered
    /// below `page.before`. Folder mode keeps no history.
    async fn revisions(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
        _page: RevisionPage,
    ) -> Result<Vec<RevisionInfo>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// One revision of the project.
    async fn revision(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
        _number: i64,
    ) -> Result<RevisionInfo, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// The project's whole tree as it was at `at`.
    async fn read_project_at(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
        _at: &At,
    ) -> Result<PastSnapshot, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Saves revision `number`'s content as a new revision; history is
    /// never rewritten. Needs the Editor role and the lock, like a save.
    /// Returns the new version.
    async fn restore_revision(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _number: i64,
    ) -> Result<String, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// The project's baselines, newest first.
    async fn baselines(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Vec<Baseline>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Creates a baseline. Editors can.
    async fn create_baseline(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _baseline: NewBaseline,
    ) -> Result<Baseline, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Deletes the baseline with `slug`. Only the project's owners can.
    async fn delete_baseline(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _slug: &str,
    ) -> Result<(), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// The project's embed links that are not revoked, expired ones
    /// included, newest first. Editors can.
    async fn embed_links(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Vec<EmbedLink>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Makes an embed link to one of the project's views, answering its
    /// token (shown only this once) and the link. Editors can, while the
    /// instance allows embed links.
    async fn create_embed_link(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _link: NewEmbedLink,
    ) -> Result<(String, EmbedLink), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Revokes the project's embed link `id`. Editors can.
    async fn revoke_embed_link(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _id: i64,
    ) -> Result<(), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// What the embed link with token `token` shows, recording its use;
    /// `None` when it does not work: unknown, revoked, expired, its creator
    /// deactivated or no longer an Editor, its project or baseline gone, or
    /// embed links turned off.
    async fn embed_view(&self, _token: &str) -> Result<Option<EmbedView>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// What a poll compares to see whether the project's threads or its
    /// activity changed: the newest event of each, or `None` where nothing
    /// keeps them (folder mode).
    async fn cursors(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Option<Cursors>, ManageError> {
        Ok(None)
    }

    /// The project's threads, on every view, oldest first. Anyone who can
    /// read the project can read them.
    async fn threads(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Vec<Thread>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Starts a thread on a view. Anyone signed in who can read the project
    /// can; it takes no lock.
    async fn create_thread(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _thread: NewThread,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Replies in thread `thread`. Answers the thread.
    async fn reply_to_thread(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _thread: i64,
        _body: String,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Replaces a pin's anchor on the same view. Only the thread author can move it.
    async fn move_thread(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _thread: i64,
        _anchor: crate::threads::Anchor,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Resolves or reopens thread `thread`. Answers the thread.
    async fn resolve_thread(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _thread: i64,
        _resolved: bool,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Changes comment `comment`'s text. Only its author can. Answers its
    /// thread.
    async fn edit_comment(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _comment: i64,
        _body: String,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Deletes comment `comment`. Only the project's owners (and instance
    /// admins) can.
    /// Answers its thread.
    async fn delete_comment(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _comment: i64,
    ) -> Result<Thread, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Deletes one entry of the project's activity feed, and the inbox
    /// entries pointing at it. Only the project's owners and instance
    /// admins can; saves cannot be deleted. Records that it happened, never
    /// what the entry said.
    async fn delete_activity_event(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _event: i64,
    ) -> Result<(), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// A page of `actor`'s inbox, newest first.
    async fn inbox(
        &self,
        _actor: &Actor,
        _page: crate::events::Page,
    ) -> Result<Inbox, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// How many of `actor`'s notifications are unread.
    async fn unread(&self, _actor: &Actor) -> Result<i64, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Where to learn that an account's inbox changed; `None` for a store
    /// without inboxes.
    fn inboxes(&self) -> Option<&Inboxes> {
        None
    }

    /// Marks `actor`'s notifications `ids` read, or all of them for
    /// `None`. Answers how many stay unread.
    async fn mark_read(&self, _actor: &Actor, _ids: Option<Vec<i64>>) -> Result<i64, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Changes who may see the project. Only its owners can.
    async fn set_visibility(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _visibility: Visibility,
    ) -> Result<ProjectSummary, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Moves the project to another namespace (the caller's or a group they
    /// own), keeping its slug. Only its owners can.
    async fn transfer_project(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _namespace: &str,
    ) -> Result<ProjectSummary, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// The people and groups the project grants roles to. Only its owners
    /// see them.
    async fn members(
        &self,
        _project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Vec<ProjectMember>, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Grants `role` to the user or group with `handle`, or changes their
    /// role. Only the project's owners can.
    async fn set_member(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _handle: &str,
        _role: Role,
    ) -> Result<(), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Takes back what the project grants the user or group with `handle`;
    /// `false` when it granted them nothing. Only its owners can.
    async fn remove_member(
        &self,
        _project: &ProjectAddress,
        _holder: &Holder,
        _handle: &str,
    ) -> Result<bool, ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Renames a user's or group's handle to `new`, which moves every
    /// project in its namespace along and leaves their old addresses as
    /// redirects. Who may rename is the caller's to check.
    async fn rename_namespace(
        &self,
        _old: &str,
        _new: &str,
        _holder: &Holder,
    ) -> Result<(), ManageError> {
        Err(ManageError::Unsupported)
    }

    /// Creates a project seeded with the empty-project layout; returns its
    /// version.
    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError>;

    /// The project's directories and files without contents, or `None` when
    /// it does not exist (or `viewer` may not see it).
    async fn project_entries(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error>;

    /// The project's compile sources, or `None` when it does not exist (or
    /// `viewer` may not see it).
    async fn project_sources(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<Source>>, std::io::Error>;

    /// One file of the project, whole, up to `max_bytes`.
    async fn read_file(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        path: &str,
        max_bytes: u64,
    ) -> Result<String, ReadFileError>;

    /// Creates a file or overwrites one whole (compare-and-swap on
    /// `version`).
    async fn create_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        content: &str,
        version: Option<&str>,
    ) -> Result<FileWriteResult, FileWriteError>;

    /// Applies exact-span replacements to one file (compare-and-swap on
    /// `version`).
    async fn edit_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        edits: &[FileEdit],
        version: &str,
    ) -> Result<FileWriteResult, FileWriteError>;

    /// Applies one model operation to the project's `main.hcl`.
    async fn mutate(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        op: rhizome_core::mutation::ModelOp,
    ) -> Result<rhizome_core::mutation::MutationResult, MutateProjectError>;
}

/// Folder mode: one plain directory per project in a data dir, every project
/// in the [`LOCAL_NAMESPACE`], with locks in memory.
#[derive(Debug, Clone)]
pub struct FolderStore {
    /// The directory holding one directory per project.
    data_dir: PathBuf,
    /// Who holds which project, keyed by slug.
    locks: LockManager,
}

impl FolderStore {
    /// A store over the project directories in `data_dir`.
    #[must_use]
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            locks: LockManager::new(),
        }
    }
}

/// The slug of `project` when it is in the [`LOCAL_NAMESPACE`], the only one
/// folder mode serves.
fn local_slug(project: &ProjectAddress) -> Option<String> {
    (project.namespace == LOCAL_NAMESPACE).then(|| project.slug.clone())
}

/// Runs blocking filesystem work on tokio's blocking pool. A worker that
/// panicked reports as an I/O error.
async fn blocking<T, E>(work: impl FnOnce() -> Result<T, E> + Send + 'static) -> Result<T, E>
where
    T: Send + 'static,
    E: From<std::io::Error> + Send + 'static,
{
    match tokio::task::spawn_blocking(work).await {
        Ok(result) => result,
        Err(err) => Err(E::from(std::io::Error::other(format!(
            "storage worker failed: {err}"
        )))),
    }
}

/// The summary of a folder project.
fn summary_of(meta: storage::ProjectMeta) -> ProjectSummary {
    ProjectSummary {
        address: ProjectAddress::local(meta.slug),
        namespace_display_name: None,
        name: meta.name,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
        visibility: Visibility::Public,
        role: Role::Owner,
    }
}

#[async_trait]
impl Store for FolderStore {
    fn mode(&self) -> &'static str {
        "folder"
    }

    fn project_dir(&self, project: &ProjectAddress) -> Option<std::path::PathBuf> {
        local_slug(project)
            .filter(|slug| storage::is_address(slug))
            .map(|slug| self.data_dir.join(slug))
    }

    async fn list_projects(&self, _viewer: Option<&Actor>) -> anyhow::Result<Vec<ProjectSummary>> {
        let data_dir = self.data_dir.clone();
        let listed = tokio::task::spawn_blocking(move || storage::list_projects(&data_dir)).await?;
        Ok(listed?.into_iter().map(summary_of).collect())
    }

    async fn project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        self.read_project(project, viewer)
            .await
            .map(|snapshot| snapshot.summary)
    }

    async fn read_project(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<ProjectSnapshot, ProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(ProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let address = project.clone();
        blocking(
            move || match storage::read_project_files(&data_dir, &slug)? {
                Some(read) => Ok(ProjectSnapshot {
                    summary: summary_of(read.meta),
                    version: read.version,
                    files: read.files,
                }),
                None => Err(ProjectError::Unknown(address.to_string())),
            },
        )
        .await
    }

    async fn project_version(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<String, ProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(ProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        blocking(move || storage::project_version(&data_dir, &slug)).await
    }

    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo> {
        self.locks.get(&local_slug(project)?)
    }

    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(ProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || {
            storage::resolve_project_dir(&data_dir, &slug)?;
            match locks.acquire(&slug, &holder) {
                AcquireOutcome::Acquired | AcquireOutcome::Renewed => {}
                AcquireOutcome::Refused { holder } => {
                    return Ok(LockOutcome::Refused {
                        holder: Some(holder),
                    });
                }
            }
            held(&data_dir, &locks, &slug)
        })
        .await
    }

    async fn heartbeat(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(ProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || {
            storage::resolve_project_dir(&data_dir, &slug)?;
            match locks.heartbeat(&slug, &holder) {
                HeartbeatOutcome::Renewed => held(&data_dir, &locks, &slug),
                HeartbeatOutcome::NotHeld { holder } => Ok(LockOutcome::Refused { holder }),
            }
        })
        .await
    }

    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(ProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || {
            storage::resolve_project_dir(&data_dir, &slug)?;
            if locks.release_if_held_by(&slug, &holder) {
                return Ok(ReleaseOutcome::Released);
            }
            Ok(locks.get(&slug).map_or(ReleaseOutcome::Released, |info| {
                ReleaseOutcome::HeldByOther {
                    holder: info.holder,
                }
            }))
        })
        .await
    }

    async fn save_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
        _hints: serde_json::Map<String, serde_json::Value>,
        _visibility: Option<Visibility>,
    ) -> Result<String, WriteProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(WriteProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || {
            storage::write_project(
                &data_dir,
                &locks,
                &slug,
                &holder,
                base_version.as_deref(),
                &files,
            )
        })
        .await
    }

    async fn rename_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        name: &str,
    ) -> Result<ProjectSummary, RenameProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(RenameProjectError::Unknown(project.to_string()));
        };
        let Some(new_slug) = storage::project_slug(name) else {
            return Err(RenameProjectError::InvalidName(name.to_owned()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || {
            storage::rename_project(&data_dir, &locks, &slug, &holder, &new_slug)?;
            match storage::read_project_files(&data_dir, &new_slug)? {
                Some(read) => Ok(summary_of(read.meta)),
                None => Err(RenameProjectError::Unknown(new_slug)),
            }
        })
        .await
    }

    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(DeleteProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || storage::delete_project(&data_dir, &locks, &slug, &holder)).await
    }

    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(CreateProjectError::InvalidId(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || storage::create_project(&data_dir, &locks, &slug, &holder)).await
    }

    async fn project_entries(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error> {
        let Some(slug) = local_slug(project) else {
            return Ok(None);
        };
        let data_dir = self.data_dir.clone();
        blocking(move || storage::project_entries(&data_dir, &slug)).await
    }

    async fn project_sources(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
    ) -> Result<Option<Vec<Source>>, std::io::Error> {
        let Some(slug) = local_slug(project) else {
            return Ok(None);
        };
        let data_dir = self.data_dir.clone();
        blocking(move || storage::project_sources(&data_dir, &slug)).await
    }

    async fn read_file(
        &self,
        project: &ProjectAddress,
        _viewer: Option<&Actor>,
        path: &str,
        max_bytes: u64,
    ) -> Result<String, ReadFileError> {
        let Some(slug) = local_slug(project) else {
            return Err(ReadFileError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let path = path.to_owned();
        blocking(move || storage::read_file(&data_dir, &slug, &path, max_bytes)).await
    }

    async fn create_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        content: &str,
        version: Option<&str>,
    ) -> Result<FileWriteResult, FileWriteError> {
        let Some(slug) = local_slug(project) else {
            return Err(FileWriteError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        let path = path.to_owned();
        let content = content.to_owned();
        let version = version.map(ToOwned::to_owned);
        blocking(move || {
            storage::create_file(
                &data_dir,
                &locks,
                &slug,
                &holder,
                &path,
                &content,
                version.as_deref(),
            )
        })
        .await
    }

    async fn edit_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        edits: &[FileEdit],
        version: &str,
    ) -> Result<FileWriteResult, FileWriteError> {
        let Some(slug) = local_slug(project) else {
            return Err(FileWriteError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        let path = path.to_owned();
        let edits = edits.to_vec();
        let version = version.to_owned();
        blocking(move || {
            storage::edit_file(&data_dir, &locks, &slug, &holder, &path, &edits, &version)
        })
        .await
    }

    async fn mutate(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        op: rhizome_core::mutation::ModelOp,
    ) -> Result<rhizome_core::mutation::MutationResult, MutateProjectError> {
        let Some(slug) = local_slug(project) else {
            return Err(MutateProjectError::Unknown(project.to_string()));
        };
        let data_dir = self.data_dir.clone();
        let locks = self.locks.clone();
        let holder = holder.clone();
        blocking(move || storage::mutate_project(&data_dir, &locks, &slug, &holder, &op)).await
    }
}

/// The lock `slug` is held under, with the project's version: what a
/// successful lock or heartbeat answers.
fn held(
    data_dir: &std::path::Path,
    locks: &LockManager,
    slug: &str,
) -> Result<LockOutcome, ProjectError> {
    let version = storage::project_version(data_dir, slug)?;
    // No lock left means its lease ran out between the two calls.
    Ok(locks
        .get(slug)
        .map_or(LockOutcome::Refused { holder: None }, |lock| {
            LockOutcome::Held { lock, version }
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A holder whose id and display name are both `name`.
    fn who(name: &str) -> Holder {
        Holder::new(name.to_owned(), name.to_owned())
    }

    /// A folder store over a data dir holding one `drone` project.
    fn store_with_drone() -> (tempfile::TempDir, FolderStore) {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("drone/views")).unwrap();
        std::fs::write(tmp.path().join("drone/main.hcl"), "system \"q\" {}\n").unwrap();
        let store = FolderStore::new(tmp.path().to_path_buf());
        (tmp, store)
    }

    #[test]
    fn addresses_parse_and_print_as_namespace_slash_slug() {
        let address = ProjectAddress::parse("local/drone").unwrap();
        assert_eq!(address, ProjectAddress::local("drone"));
        assert_eq!(address.to_string(), "local/drone");
        for bad in ["drone", "/drone", "local/", "local/a/b", ""] {
            assert_eq!(ProjectAddress::parse(bad), None, "{bad:?}");
        }
    }

    #[tokio::test]
    async fn folder_mode_serves_the_local_namespace_only() {
        let (_tmp, store) = store_with_drone();
        let listed = store.list_projects(None).await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].address, ProjectAddress::local("drone"));

        let elsewhere = ProjectAddress::new("mateusz", "drone");
        assert!(matches!(
            store.read_project(&elsewhere, None).await,
            Err(ProjectError::Unknown(ref id)) if id == "mateusz/drone"
        ));
        assert!(matches!(
            store.acquire_lock(&elsewhere, &who("alice")).await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(store.lock_info(&elsewhere).is_none());
        assert!(
            store
                .project_entries(&elsewhere, None)
                .await
                .unwrap()
                .is_none()
        );
    }

    #[tokio::test]
    async fn a_patch_changes_only_the_files_it_names() {
        let (tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");
        std::fs::write(tmp.path().join("drone/views/a.hcl"), "a\n").unwrap();
        std::fs::write(tmp.path().join("drone/views/b.hcl"), "b\n").unwrap();
        let before = store.project_version(&drone, None).await.unwrap();

        let patched = store
            .patch_project(
                &drone,
                &who("alice"),
                Some(before.clone()),
                vec![
                    ("views/a.hcl".to_owned(), Some("a2\n".to_owned())),
                    ("./views/b.hcl".to_owned(), None),
                    ("docs/new.md".to_owned(), Some("# New\n".to_owned())),
                ],
                serde_json::Map::new(),
            )
            .await
            .unwrap();

        assert_eq!(patched.previous, before);
        assert_eq!(
            patched.version,
            store.project_version(&drone, None).await.unwrap()
        );
        assert_ne!(patched.version, before);
        assert_eq!(patched.paths, ["docs/new.md", "views/a.hcl", "views/b.hcl"]);
        let dir = tmp.path().join("drone");
        assert_eq!(
            std::fs::read_to_string(dir.join("main.hcl")).unwrap(),
            "system \"q\" {}\n"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("views/a.hcl")).unwrap(),
            "a2\n"
        );
        assert!(!dir.join("views/b.hcl").exists());
        assert!(dir.join("views").is_dir());
        assert_eq!(
            std::fs::read_to_string(dir.join("docs/new.md")).unwrap(),
            "# New\n"
        );
    }

    /// Bytes no text file holds.
    const BINARY: &[u8] = &[0x89, b'P', b'N', b'G', 0xff, 0xfe, 0x00];

    #[tokio::test]
    async fn a_save_leaves_files_the_app_cannot_show_alone() {
        let (tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");
        let dir = tmp.path().join("drone");
        std::fs::create_dir_all(dir.join("media/raw")).unwrap();
        std::fs::write(dir.join("logo.png"), BINARY).unwrap();
        std::fs::write(dir.join("media/raw/photo.jpg"), BINARY).unwrap();
        std::fs::write(dir.join("media/raw/.keep"), "").unwrap();
        std::fs::write(dir.join("media/notes.md"), "n\n").unwrap();
        std::fs::write(dir.join("old.md"), "o\n").unwrap();
        let kept = || {
            for path in ["logo.png", "media/raw/photo.jpg"] {
                assert_eq!(std::fs::read(dir.join(path)).unwrap(), BINARY, "{path}");
            }
            assert!(dir.join("media/raw/.keep").exists());
        };

        for changes in [
            vec![("main.hcl".to_owned(), Some("system \"r\" {}\n".to_owned()))],
            vec![],
            vec![("old.md".to_owned(), None)],
        ] {
            store
                .patch_project(&drone, &who("alice"), None, changes, serde_json::Map::new())
                .await
                .unwrap();
            kept();
        }
        assert!(!dir.join("old.md").exists());

        // A whole-tree save that does not list their directory either.
        let main = ProjectFileJson {
            path: "main.hcl".to_owned(),
            content: Some("system \"r\" {}\n".to_owned()),
        };
        store
            .write_project(&drone, &who("alice"), None, vec![main])
            .await
            .unwrap();
        kept();
        assert!(!dir.join("media/notes.md").exists());
        assert!(!dir.join("views").exists());
    }

    #[tokio::test]
    async fn a_save_does_not_replace_a_file_the_app_cannot_show() {
        let (tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");
        let dir = tmp.path().join("drone");
        std::fs::write(dir.join("logo.png"), BINARY).unwrap();
        std::fs::create_dir(dir.join("media")).unwrap();
        std::fs::write(dir.join("media/photo.jpg"), BINARY).unwrap();
        for path in ["logo.png", "logo.png/a.md", "media"] {
            let changes = vec![
                (path.to_owned(), Some("text".to_owned())),
                ("main.hcl".to_owned(), Some("changed\n".to_owned())),
            ];
            assert!(
                matches!(
                    store
                        .patch_project(&drone, &who("alice"), None, changes, serde_json::Map::new())
                        .await,
                    Err(WriteProjectError::Malformed(_))
                ),
                "{path}"
            );
        }
        assert_eq!(std::fs::read(dir.join("logo.png")).unwrap(), BINARY);
        // A refused save changes nothing else either.
        assert_eq!(
            std::fs::read_to_string(dir.join("main.hcl")).unwrap(),
            "system \"q\" {}\n"
        );
    }

    #[tokio::test]
    async fn a_patch_never_brings_back_files_from_a_moment_in_between() {
        let (tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");
        let main = tmp.path().join("drone/main.hcl");
        let original = std::fs::read_to_string(&main).unwrap();
        let base = store.project_version(&drone, None).await.unwrap();

        // Changed on disk, read by the patch, then changed back.
        std::fs::write(&main, "in between\n").unwrap();
        let snapshot = store.read_project(&drone, None).await.unwrap();
        std::fs::write(&main, &original).unwrap();

        let saved = save_patch(
            &store,
            &drone,
            &who("alice"),
            (snapshot, Some(base.clone())),
            vec![("notes.md".to_owned(), Some("n\n".to_owned()))],
            serde_json::Map::new(),
        )
        .await;
        assert!(
            matches!(saved, Err(WriteProjectError::StaleVersion { ref current }) if *current == base),
            "{saved:?}"
        );
        assert_eq!(std::fs::read_to_string(&main).unwrap(), original);
    }

    #[tokio::test]
    async fn a_patch_is_refused_like_a_save() {
        let (_tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");
        let change = || vec![("main.hcl".to_owned(), Some("x\n".to_owned()))];

        assert!(matches!(
            store
                .patch_project(
                    &drone,
                    &who("alice"),
                    Some("old".to_owned()),
                    change(),
                    serde_json::Map::new()
                )
                .await,
            Err(WriteProjectError::StaleVersion { .. })
        ));
        store.acquire_lock(&drone, &who("alice")).await.unwrap();
        assert!(matches!(
            store
                .patch_project(&drone, &who("bob"), None, change(), serde_json::Map::new())
                .await,
            Err(WriteProjectError::Locked { .. })
        ));
        for (path, content) in [
            ("views", Some("x")),
            ("../escape.hcl", Some("x")),
            (".git/config", None),
            ("", None),
        ] {
            assert!(
                matches!(
                    store
                        .patch_project(
                            &drone,
                            &who("alice"),
                            None,
                            vec![(path.to_owned(), content.map(str::to_owned))],
                            serde_json::Map::new(),
                        )
                        .await,
                    Err(WriteProjectError::Malformed(_))
                ),
                "{path:?}"
            );
        }
        assert!(matches!(
            store
                .patch_project(
                    &ProjectAddress::local("nowhere"),
                    &who("alice"),
                    None,
                    change(),
                    serde_json::Map::new()
                )
                .await,
            Err(WriteProjectError::Unknown(_))
        ));
    }

    #[tokio::test]
    async fn locks_answer_with_the_holder_and_the_version() {
        let (_tmp, store) = store_with_drone();
        let drone = ProjectAddress::local("drone");

        let LockOutcome::Held { lock, version } =
            store.acquire_lock(&drone, &who("alice")).await.unwrap()
        else {
            panic!("a free project is taken");
        };
        assert_eq!(lock.holder, who("alice"));
        assert_eq!(version, store.project_version(&drone, None).await.unwrap());

        assert_eq!(
            store.acquire_lock(&drone, &who("bob")).await.unwrap(),
            LockOutcome::Refused {
                holder: Some(who("alice"))
            }
        );
        assert!(matches!(
            store.heartbeat(&drone, &who("alice")).await.unwrap(),
            LockOutcome::Held { .. }
        ));
        assert_eq!(
            store.release_lock(&drone, &who("bob")).await.unwrap(),
            ReleaseOutcome::HeldByOther {
                holder: who("alice")
            }
        );
        assert_eq!(
            store.release_lock(&drone, &who("alice")).await.unwrap(),
            ReleaseOutcome::Released
        );
        assert_eq!(
            store.heartbeat(&drone, &who("alice")).await.unwrap(),
            LockOutcome::Refused { holder: None }
        );
    }

    #[tokio::test]
    async fn a_rename_answers_with_the_new_address() {
        let (tmp, store) = store_with_drone();
        let renamed = store
            .rename_project(
                &ProjectAddress::local("drone"),
                &who("alice"),
                "Quad Copter",
            )
            .await
            .unwrap();
        assert_eq!(renamed.address, ProjectAddress::local("quad-copter"));
        assert_eq!(renamed.name, "quad-copter");
        assert!(tmp.path().join("quad-copter/main.hcl").is_file());

        assert!(matches!(
            store
                .rename_project(&ProjectAddress::local("quad-copter"), &who("alice"), "???")
                .await,
            Err(RenameProjectError::InvalidName(_))
        ));
    }
}
