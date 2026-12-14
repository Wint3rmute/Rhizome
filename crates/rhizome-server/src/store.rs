//! The storage boundary (proposal 0007).
//!
//! Every server mode keeps its projects behind [`Store`](crate::store::Store),
//! and the HTTP handlers and the MCP tools both call it, the way they already
//! share the lock manager. Folder mode
//! ([`FolderStore`](crate::store::FolderStore)) is the only implementation so
//! far: one plain directory per project (see [`crate::storage`]), all of them
//! in the [`LOCAL_NAMESPACE`](crate::store::LOCAL_NAMESPACE).
//!
//! The trait is async for the database mode to come; the folder store runs
//! its filesystem work on tokio's blocking pool, so callers never block the
//! runtime.

use std::fmt;
use std::path::PathBuf;

use async_trait::async_trait;
use rhizome_core::Source;

use crate::locks::{AcquireOutcome, HeartbeatOutcome, Holder, LockInfo, LockManager};
use crate::storage::{
    self, CreateProjectError, DeleteProjectError, FileEdit, FileWriteError, FileWriteResult,
    MutateProjectError, ProjectEntry, ProjectError, ProjectFile, ProjectFileJson, ReadFileError,
    RenameProjectError, WriteProjectError,
};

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
    /// Where the project lives.
    pub address: ProjectAddress,
    /// Its display name.
    pub name: String,
    /// When it was created, RFC 3339.
    pub created_at: String,
    /// When it last changed, RFC 3339.
    pub updated_at: String,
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

/// Where projects live: one implementation per server mode.
#[async_trait]
pub trait Store: Send + Sync + fmt::Debug {
    /// The mode `GET /api/instance` reports: `folder` or `database`.
    fn mode(&self) -> &'static str;

    /// The accounts, in database mode; folder mode has none.
    fn accounts(&self) -> Option<crate::accounts::Accounts> {
        None
    }

    /// Every project, sorted by address.
    async fn list_projects(&self) -> anyhow::Result<Vec<ProjectSummary>>;

    /// One project's metadata.
    async fn project(&self, project: &ProjectAddress) -> Result<ProjectSummary, ProjectError>;

    /// One project's whole tree with contents.
    async fn read_project(&self, project: &ProjectAddress)
    -> Result<ProjectSnapshot, ProjectError>;

    /// The project's version, also for directories that are not a project
    /// yet (a save can create one).
    async fn project_version(&self, project: &ProjectAddress) -> Result<String, ProjectError>;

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
    /// needed; returns the new version.
    async fn write_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
    ) -> Result<String, WriteProjectError>;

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

    /// The projects in the trash, most recently deleted first. Folder mode
    /// deletes for good, so its trash is always empty.
    async fn trashed_projects(&self) -> anyhow::Result<Vec<TrashedProject>> {
        Ok(Vec::new())
    }

    /// Takes a project out of the trash, as it was when it was deleted.
    async fn restore_project(
        &self,
        project: &ProjectAddress,
    ) -> Result<ProjectSummary, ProjectError> {
        Err(ProjectError::Unknown(project.to_string()))
    }

    /// Deletes a project in the trash for good, with its history, which
    /// frees its address.
    async fn purge_project(&self, project: &ProjectAddress) -> Result<(), ProjectError> {
        Err(ProjectError::Unknown(project.to_string()))
    }

    /// Creates a project seeded with the empty-project layout; returns its
    /// version.
    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError>;

    /// The project's directories and files without contents, or `None` when
    /// it does not exist.
    async fn project_entries(
        &self,
        project: &ProjectAddress,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error>;

    /// The project's compile sources, or `None` when it does not exist.
    async fn project_sources(
        &self,
        project: &ProjectAddress,
    ) -> Result<Option<Vec<Source>>, std::io::Error>;

    /// One file of the project, whole, up to `max_bytes`.
    async fn read_file(
        &self,
        project: &ProjectAddress,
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
        name: meta.name,
        created_at: meta.created_at,
        updated_at: meta.updated_at,
    }
}

#[async_trait]
impl Store for FolderStore {
    fn mode(&self) -> &'static str {
        "folder"
    }

    async fn list_projects(&self) -> anyhow::Result<Vec<ProjectSummary>> {
        let data_dir = self.data_dir.clone();
        let listed = tokio::task::spawn_blocking(move || storage::list_projects(&data_dir)).await?;
        Ok(listed?.into_iter().map(summary_of).collect())
    }

    async fn project(&self, project: &ProjectAddress) -> Result<ProjectSummary, ProjectError> {
        self.read_project(project)
            .await
            .map(|snapshot| snapshot.summary)
    }

    async fn read_project(
        &self,
        project: &ProjectAddress,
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

    async fn project_version(&self, project: &ProjectAddress) -> Result<String, ProjectError> {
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

    async fn write_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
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
        let listed = store.list_projects().await.unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].address, ProjectAddress::local("drone"));

        let elsewhere = ProjectAddress::new("mateusz", "drone");
        assert!(matches!(
            store.read_project(&elsewhere).await,
            Err(ProjectError::Unknown(ref id)) if id == "mateusz/drone"
        ));
        assert!(matches!(
            store.acquire_lock(&elsewhere, &who("alice")).await,
            Err(ProjectError::Unknown(_))
        ));
        assert!(store.lock_info(&elsewhere).is_none());
        assert!(store.project_entries(&elsewhere).await.unwrap().is_none());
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
        assert_eq!(version, store.project_version(&drone).await.unwrap());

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
