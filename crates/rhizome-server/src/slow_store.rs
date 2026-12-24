//! A store for tests in which saving one project takes as long as the test
//! wants.

use rhizome_core::Source;
use tokio::sync::Semaphore;

use crate::access::Visibility;
use crate::accounts::Actor;
use crate::locks::{Holder, LockInfo};
use crate::storage::{
    CreateProjectError, DeleteProjectError, FileEdit, FileWriteError, FileWriteResult,
    MutateProjectError, ProjectEntry, ProjectError, ProjectFileJson, ReadFileError,
    RenameProjectError, WriteProjectError,
};
use crate::store::{
    FolderStore, LockOutcome, ProjectAddress, ProjectSnapshot, ProjectSummary, ReleaseOutcome,
    Store,
};

/// Folder mode, but a save of the project `slow` waits for the test.
#[derive(Debug)]
pub(crate) struct SlowStore {
    /// Where the projects are.
    inner: FolderStore,
    /// The project whose saves wait.
    slow: ProjectAddress,
    /// One permit for each such save that began.
    pub(crate) began: Semaphore,
    /// Each permit lets one of them go on.
    pub(crate) go_on: Semaphore,
}

impl SlowStore {
    /// Projects in `data_dir`; saves of `slow` wait.
    pub(crate) fn new(data_dir: std::path::PathBuf, slow: &str) -> Self {
        Self {
            inner: FolderStore::new(data_dir),
            slow: ProjectAddress::local(slow),
            began: Semaphore::new(0),
            go_on: Semaphore::new(0),
        }
    }

    /// Waits for the test when `project` is the slow one.
    async fn delay(&self, project: &ProjectAddress) {
        if *project == self.slow {
            self.began.add_permits(1);
            self.go_on.acquire().await.unwrap().forget();
        }
    }
}

#[async_trait::async_trait]
impl Store for SlowStore {
    fn mode(&self) -> &'static str {
        self.inner.mode()
    }

    async fn list_projects(&self, viewer: Option<&Actor>) -> anyhow::Result<Vec<ProjectSummary>> {
        self.inner.list_projects(viewer).await
    }

    async fn project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        self.inner.project(project, viewer).await
    }

    async fn read_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSnapshot, ProjectError> {
        self.inner.read_project(project, viewer).await
    }

    async fn project_version(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<String, ProjectError> {
        self.inner.project_version(project, viewer).await
    }

    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo> {
        self.inner.lock_info(project)
    }

    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        self.inner.acquire_lock(project, holder).await
    }

    async fn heartbeat(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        self.inner.heartbeat(project, holder).await
    }

    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError> {
        self.inner.release_lock(project, holder).await
    }

    async fn save_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
        hints: serde_json::Map<String, serde_json::Value>,
        visibility: Option<Visibility>,
    ) -> Result<String, WriteProjectError> {
        self.delay(project).await;
        self.inner
            .save_project(project, holder, base_version, files, hints, visibility)
            .await
    }

    async fn rename_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        name: &str,
    ) -> Result<ProjectSummary, RenameProjectError> {
        self.inner.rename_project(project, holder, name).await
    }

    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError> {
        self.inner.delete_project(project, holder).await
    }

    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError> {
        self.inner.create_project(project, holder).await
    }

    async fn project_entries(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<ProjectEntry>>, std::io::Error> {
        self.inner.project_entries(project, viewer).await
    }

    async fn project_sources(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Vec<Source>>, std::io::Error> {
        self.inner.project_sources(project, viewer).await
    }

    async fn read_file(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        path: &str,
        max_bytes: u64,
    ) -> Result<String, ReadFileError> {
        self.inner.read_file(project, viewer, path, max_bytes).await
    }

    async fn create_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        content: &str,
        version: Option<&str>,
    ) -> Result<FileWriteResult, FileWriteError> {
        self.inner
            .create_file(project, holder, path, content, version)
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
        self.inner
            .edit_file(project, holder, path, edits, version)
            .await
    }

    async fn mutate(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        op: rhizome_core::mutation::ModelOp,
    ) -> Result<rhizome_core::mutation::MutationResult, MutateProjectError> {
        self.inner.mutate(project, holder, op).await
    }
}
