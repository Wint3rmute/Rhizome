//! The [`Store`] that announces its changes: every successful write is
//! published to the project's subscribers through the [`Hub`].
//!
//! HTTP handlers and MCP tools share one `Arc<dyn Store>`, and the server
//! hands them this wrapper, so a save through the web app, an MCP edit and a
//! membership change all reach open tabs the same way, and no handler has to
//! remember to publish. Reads pass straight through.
//!
//! Writes that record an event (a save, a comment, a new member, …) also
//! announce the project's new cursors, and the ones that can reach someone's
//! inbox (comments, roles, marking read) poke every socket to re-read its
//! unread count.
//!
//! It forwards every method of the trait, including the ones with a default
//! body: a forgotten one would quietly answer the default ("folder mode
//! has no history") instead of the wrapped store's. `clippy::missing_trait_methods`
//! is denied on the impl so that a new trait method cannot be missed.

use std::sync::Arc;

use async_trait::async_trait;
use rhizome_core::Source;

use crate::access::{Role, Visibility};
use crate::accounts::Actor;
use crate::embeds::{EmbedLink, EmbedView, NewEmbedLink};
use crate::history::{At, Baseline, NewBaseline, PastSnapshot, RevisionInfo, RevisionPage};
use crate::live::{Change, Hub, Notice};
use crate::locks::{Holder, LockInfo};
use crate::storage::{
    CreateProjectError, DeleteProjectError, FileEdit, FileWriteError, FileWriteResult,
    MutateProjectError, ProjectEntry, ProjectError, ProjectFileJson, ReadFileError,
    RenameProjectError, WriteProjectError,
};
use crate::store::{
    LockOutcome, ManageError, Patched, ProjectAddress, ProjectMember, ProjectSnapshot,
    ProjectSummary, ReleaseOutcome, Store, TrashedProject,
};
use crate::threads::{Cursors, Inbox, NewThread, Thread};

/// A [`Store`] that tells the [`Hub`] about every change it makes.
#[derive(Debug)]
pub(crate) struct LiveStore {
    /// The store doing the work.
    inner: Arc<dyn Store>,
    /// Where changes are announced.
    hub: Hub,
}

impl LiveStore {
    /// Wraps `inner`, with a new hub reading its locks.
    pub(crate) fn new(inner: Arc<dyn Store>) -> Self {
        let hub = Hub::new(Arc::clone(&inner));
        Self { inner, hub }
    }

    /// The hub the store announces to.
    pub(crate) fn hub(&self) -> Hub {
        self.hub.clone()
    }

    /// Announces a save by `holder` that left `project` at `version`, and
    /// the lock, which a save can take.
    fn saved(&self, project: &ProjectAddress, holder: &Holder, version: String) {
        self.announce(project, holder, version, None);
    }

    /// [`LiveStore::saved`], naming the files the save changed when known.
    fn announce(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        version: String,
        change: Option<Change>,
    ) {
        self.hub.publish(
            project,
            Notice::Saved {
                version,
                by: holder.id.clone(),
                change,
            },
        );
        self.hub.publish_lock(project);
    }

    /// [`LiveStore::saved`] for writes that do not answer the project's
    /// version: reads it, unless nobody listens.
    async fn saved_now(&self, project: &ProjectAddress, holder: &Holder) {
        if !self.hub.has_subscribers(project) {
            return;
        }
        match self
            .inner
            .project_version(project, holder.actor.as_ref())
            .await
        {
            Ok(version) => {
                self.saved(project, holder, version);
                self.recorded(project, holder.actor.as_ref()).await;
            }
            // The write went through; subscribers catch up on the next
            // notice or reconnect.
            Err(err) => tracing::warn!(%project, %err, "cannot read the version to announce"),
        }
    }

    /// Announces `project`'s newest events after a write that may have
    /// recorded one, read as `actor` (who just wrote, so may read them).
    /// Does nothing when nobody listens or the store keeps no events.
    async fn recorded(&self, project: &ProjectAddress, actor: Option<&Actor>) {
        if !self.hub.has_subscribers(project) {
            return;
        }
        match self.inner.cursors(project, actor).await {
            Ok(Some(cursors)) => self.hub.publish_cursors(project, cursors),
            Ok(None) => {}
            // The write went through; subscribers catch up on reconnect.
            Err(err) => tracing::warn!(%project, %err, "cannot read the cursors to announce"),
        }
    }

    /// [`LiveStore::recorded`] for a thread or comment change, which can
    /// also notify people: their sockets re-read their inbox.
    async fn commented(&self, project: &ProjectAddress, holder: &Holder) {
        self.recorded(project, holder.actor.as_ref()).await;
        self.hub.inbox_changed();
    }

    /// Announces that `project` now lives at `to`.
    fn moved(&self, project: &ProjectAddress, to: &ProjectAddress) {
        if project != to {
            self.hub.publish(project, Notice::Moved { to: to.clone() });
        }
    }
}

#[async_trait]
#[deny(clippy::missing_trait_methods)]
impl Store for LiveStore {
    fn mode(&self) -> &'static str {
        self.inner.mode()
    }

    fn accounts(&self) -> Option<crate::accounts::Accounts> {
        self.inner.accounts()
    }

    fn database_pool(&self) -> Option<&sqlx::SqlitePool> {
        self.inner.database_pool()
    }

    fn project_dir(&self, project: &ProjectAddress) -> Option<std::path::PathBuf> {
        self.inner.project_dir(project)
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

    async fn moved_to(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> anyhow::Result<Option<ProjectAddress>> {
        self.inner.moved_to(project, viewer).await
    }

    fn lock_info(&self, project: &ProjectAddress) -> Option<LockInfo> {
        self.inner.lock_info(project)
    }

    async fn acquire_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let outcome = self.inner.acquire_lock(project, holder).await;
        self.hub.publish_lock(project);
        outcome
    }

    async fn heartbeat(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<LockOutcome, ProjectError> {
        let outcome = self.inner.heartbeat(project, holder).await;
        // A refused heartbeat means the lock lapsed or moved on.
        self.hub.publish_lock(project);
        outcome
    }

    async fn release_lock(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<ReleaseOutcome, ProjectError> {
        let outcome = self.inner.release_lock(project, holder).await;
        self.hub.publish_lock(project);
        outcome
    }

    async fn save_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
        hints: serde_json::Map<String, serde_json::Value>,
    ) -> Result<String, WriteProjectError> {
        let version = self
            .inner
            .save_project(project, holder, base_version, files, hints)
            .await?;
        self.saved(project, holder, version.clone());
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(version)
    }

    async fn patch_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        changes: Vec<(String, Option<String>)>,
        hints: serde_json::Map<String, serde_json::Value>,
    ) -> Result<Patched, WriteProjectError> {
        let patched = self
            .inner
            .patch_project(project, holder, base_version, changes, hints)
            .await?;
        let change = Change {
            previous: patched.previous.clone(),
            paths: patched.paths.clone(),
        };
        self.announce(project, holder, patched.version.clone(), Some(change));
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(patched)
    }

    async fn write_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        base_version: Option<String>,
        files: Vec<ProjectFileJson>,
    ) -> Result<String, WriteProjectError> {
        let version = self
            .inner
            .write_project(project, holder, base_version, files)
            .await?;
        self.saved(project, holder, version.clone());
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(version)
    }

    async fn rename_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        name: &str,
    ) -> Result<ProjectSummary, RenameProjectError> {
        let summary = self.inner.rename_project(project, holder, name).await?;
        self.moved(project, &summary.address);
        self.hub.publish_lock(project);
        Ok(summary)
    }

    async fn delete_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<(), DeleteProjectError> {
        self.inner.delete_project(project, holder).await?;
        self.hub.publish(project, Notice::Deleted);
        self.hub.publish_lock(project);
        Ok(())
    }

    async fn trashed_projects(
        &self,
        viewer: Option<&Actor>,
    ) -> anyhow::Result<Vec<TrashedProject>> {
        self.inner.trashed_projects(viewer).await
    }

    async fn restore_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectSummary, ProjectError> {
        let summary = self.inner.restore_project(project, viewer).await?;
        self.hub.publish(project, Notice::Refresh);
        Ok(summary)
    }

    async fn purge_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<(), ProjectError> {
        self.inner.purge_project(project, viewer).await?;
        self.hub.publish(project, Notice::Deleted);
        Ok(())
    }

    async fn activity(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        page: crate::events::Page,
    ) -> Result<crate::events::Activity, ProjectError> {
        self.inner.activity(project, viewer, page).await
    }

    async fn revisions(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        page: RevisionPage,
    ) -> Result<Vec<RevisionInfo>, ManageError> {
        self.inner.revisions(project, viewer, page).await
    }

    async fn revision(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        number: i64,
    ) -> Result<RevisionInfo, ManageError> {
        self.inner.revision(project, viewer, number).await
    }

    async fn read_project_at(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        at: &At,
    ) -> Result<PastSnapshot, ManageError> {
        self.inner.read_project_at(project, viewer, at).await
    }

    async fn restore_revision(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        number: i64,
    ) -> Result<String, ManageError> {
        let version = self.inner.restore_revision(project, holder, number).await?;
        self.saved(project, holder, version.clone());
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(version)
    }

    async fn baselines(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Baseline>, ManageError> {
        self.inner.baselines(project, viewer).await
    }

    async fn create_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        baseline: NewBaseline,
    ) -> Result<Baseline, ManageError> {
        let baseline = self
            .inner
            .create_baseline(project, holder, baseline)
            .await?;
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(baseline)
    }

    async fn delete_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        slug: &str,
    ) -> Result<(), ManageError> {
        self.inner.delete_baseline(project, holder, slug).await?;
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(())
    }

    async fn embed_links(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<EmbedLink>, ManageError> {
        self.inner.embed_links(project, viewer).await
    }

    async fn create_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        link: NewEmbedLink,
    ) -> Result<(String, EmbedLink), ManageError> {
        let created = self.inner.create_embed_link(project, holder, link).await?;
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(created)
    }

    async fn revoke_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        id: i64,
    ) -> Result<(), ManageError> {
        self.inner.revoke_embed_link(project, holder, id).await?;
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(())
    }

    async fn embed_view(&self, token: &str) -> Result<Option<EmbedView>, ManageError> {
        self.inner.embed_view(token).await
    }

    async fn cursors(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Option<Cursors>, ManageError> {
        self.inner.cursors(project, viewer).await
    }

    async fn threads(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Thread>, ManageError> {
        self.inner.threads(project, viewer).await
    }

    async fn create_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: NewThread,
    ) -> Result<Thread, ManageError> {
        let thread = self.inner.create_thread(project, holder, thread).await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn reply_to_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        body: String,
    ) -> Result<Thread, ManageError> {
        let thread = self
            .inner
            .reply_to_thread(project, holder, thread, body)
            .await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn move_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        anchor: crate::threads::Anchor,
    ) -> Result<Thread, ManageError> {
        let thread = self
            .inner
            .move_thread(project, holder, thread, anchor)
            .await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn resolve_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        resolved: bool,
    ) -> Result<Thread, ManageError> {
        let thread = self
            .inner
            .resolve_thread(project, holder, thread, resolved)
            .await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn edit_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
        body: String,
    ) -> Result<Thread, ManageError> {
        let thread = self
            .inner
            .edit_comment(project, holder, comment, body)
            .await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn delete_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
    ) -> Result<Thread, ManageError> {
        let thread = self.inner.delete_comment(project, holder, comment).await?;
        self.commented(project, holder).await;
        Ok(thread)
    }

    async fn delete_activity_event(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        event: i64,
    ) -> Result<(), ManageError> {
        self.inner
            .delete_activity_event(project, holder, event)
            .await?;
        self.commented(project, holder).await;
        Ok(())
    }

    async fn inbox(&self, actor: &Actor, page: crate::events::Page) -> Result<Inbox, ManageError> {
        self.inner.inbox(actor, page).await
    }

    async fn mark_read(&self, actor: &Actor, ids: Option<Vec<i64>>) -> Result<i64, ManageError> {
        let unread = self.inner.mark_read(actor, ids).await?;
        self.hub.inbox_changed();
        Ok(unread)
    }

    async fn set_visibility(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        visibility: Visibility,
    ) -> Result<ProjectSummary, ManageError> {
        let summary = self
            .inner
            .set_visibility(project, holder, visibility)
            .await?;
        self.hub.publish(project, Notice::Refresh);
        Ok(summary)
    }

    async fn transfer_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        namespace: &str,
    ) -> Result<ProjectSummary, ManageError> {
        let summary = self
            .inner
            .transfer_project(project, holder, namespace)
            .await?;
        self.moved(project, &summary.address);
        self.hub.publish_lock(project);
        Ok(summary)
    }

    async fn members(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<ProjectMember>, ManageError> {
        self.inner.members(project, viewer).await
    }

    async fn set_member(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        handle: &str,
        role: Role,
    ) -> Result<(), ManageError> {
        self.inner.set_member(project, holder, handle, role).await?;
        self.hub.publish(project, Notice::Refresh);
        // A new role notifies its member.
        self.hub.inbox_changed();
        Ok(())
    }

    async fn remove_member(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        handle: &str,
    ) -> Result<bool, ManageError> {
        let removed = self.inner.remove_member(project, holder, handle).await?;
        if removed {
            self.hub.publish(project, Notice::Refresh);
        }
        Ok(removed)
    }

    async fn rename_namespace(
        &self,
        old: &str,
        new: &str,
        holder: &Holder,
    ) -> Result<(), ManageError> {
        self.inner.rename_namespace(old, new, holder).await?;
        self.hub.publish_namespace_moved(old, new);
        Ok(())
    }

    async fn create_project(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
    ) -> Result<String, CreateProjectError> {
        let version = self.inner.create_project(project, holder).await?;
        self.saved(project, holder, version.clone());
        self.recorded(project, holder.actor.as_ref()).await;
        Ok(version)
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
        let result = self
            .inner
            .create_file(project, holder, path, content, version)
            .await?;
        self.saved_now(project, holder).await;
        Ok(result)
    }

    async fn edit_file(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        path: &str,
        edits: &[FileEdit],
        version: &str,
    ) -> Result<FileWriteResult, FileWriteError> {
        let result = self
            .inner
            .edit_file(project, holder, path, edits, version)
            .await?;
        self.saved_now(project, holder).await;
        Ok(result)
    }

    async fn mutate(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        op: rhizome_core::mutation::ModelOp,
    ) -> Result<rhizome_core::mutation::MutationResult, MutateProjectError> {
        let result = self.inner.mutate(project, holder, op).await?;
        self.saved_now(project, holder).await;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::FolderStore;

    fn drone() -> ProjectAddress {
        ProjectAddress::local("drone")
    }

    /// An agent's MCP session, as `mcp::mcp_holder` names one.
    fn agent() -> Holder {
        Holder::new("mcp#0123456789abcdef", "AI")
    }

    /// A live store over a folder data dir holding `drone`.
    fn live() -> (tempfile::TempDir, LiveStore) {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("drone")).unwrap();
        std::fs::write(tmp.path().join("drone/main.hcl"), "system \"q\" {}\n").unwrap();
        let store = LiveStore::new(Arc::new(FolderStore::new(tmp.path().to_path_buf())));
        (tmp, store)
    }

    /// The next two notices: a write's `Saved` and the lock it took. The
    /// lock sweeper may notice the lock before the write announces it, so
    /// the two can come in either order.
    async fn saved_and_lock(sub: &mut crate::live::Subscription) -> (Notice, Option<LockInfo>) {
        let first = sub.receiver.recv().await.unwrap();
        let second = sub.receiver.recv().await.unwrap();
        match (first, second) {
            (Notice::Lock(lock), saved) | (saved, Notice::Lock(lock)) => (saved, lock),
            other => panic!("expected a save and a lock, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn an_agents_file_write_is_announced_with_the_new_version() {
        let (_tmp, store) = live();
        let mut sub = store.hub().subscribe(&drone());

        store
            .create_file(&drone(), &agent(), "docs/notes.md", "# Notes\n", None)
            .await
            .unwrap();

        let version = store.project_version(&drone(), None).await.unwrap();
        let (saved, lock) = saved_and_lock(&mut sub).await;
        assert_eq!(
            saved,
            Notice::Saved {
                version,
                by: agent().id,
                change: None
            }
        );
        // The write took the lock for the agent.
        assert_eq!(lock.map(|info| info.holder), Some(agent()));
    }

    #[tokio::test]
    async fn a_patch_is_announced_with_the_files_it_changed() {
        let (_tmp, store) = live();
        let before = store.project_version(&drone(), None).await.unwrap();
        let mut sub = store.hub().subscribe(&drone());

        let patched = store
            .patch_project(
                &drone(),
                &agent(),
                None,
                vec![(
                    "views/main.hcl".to_owned(),
                    Some("view \"v\" {}\n".to_owned()),
                )],
                serde_json::Map::new(),
            )
            .await
            .unwrap();

        let (saved, _lock) = saved_and_lock(&mut sub).await;
        assert_eq!(
            saved,
            Notice::Saved {
                version: patched.version,
                by: agent().id,
                change: Some(Change {
                    previous: before,
                    paths: vec!["views/main.hcl".to_owned()],
                }),
            }
        );
        assert!(sub.receiver.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_save_is_announced_once() {
        let (_tmp, store) = live();
        let mut sub = store.hub().subscribe(&drone());
        let files = vec![ProjectFileJson {
            path: "main.hcl".to_owned(),
            content: Some("system \"r\" {}\n".to_owned()),
        }];

        let version = store
            .write_project(&drone(), &agent(), None, files)
            .await
            .unwrap();

        let (saved, lock) = saved_and_lock(&mut sub).await;
        assert_eq!(
            saved,
            Notice::Saved {
                version,
                by: agent().id,
                change: None
            }
        );
        assert!(lock.is_some());
        assert!(sub.receiver.try_recv().is_err());
    }
}
