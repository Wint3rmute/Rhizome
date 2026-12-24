//! Database mode's history (task 0007.6): listing revisions, reading a
//! project as it was at one, restoring one as a new revision, and
//! baselines.

use serde_json::{Map, Value};

use super::{DatabaseStore, Denied, Head, ProjectRow, Target, files_of, io, now, tree_of};
use crate::access::{Action, Role};
use crate::accounts::{Actor, is_unique_violation};
use crate::events::{self, Event, EventActor, Kind, Origin};
use crate::history::{At, Baseline, NewBaseline, PastSnapshot, RevisionInfo, RevisionPage};
use crate::locks::Holder;
use crate::model_diffs;
use crate::storage;
use crate::store::{ManageError, ProjectAddress, ProjectSnapshot};

/// The longest baseline name, in characters.
const MAX_NAME: usize = 100;

/// The longest baseline description, in characters.
const MAX_DESCRIPTION: usize = 2000;

/// One row of the revision listing.
struct RevisionRow {
    /// See [`RevisionInfo::number`].
    number: i64,
    /// See [`RevisionInfo::created_at`].
    created_at: String,
    /// See [`RevisionInfo::author_name`].
    author: String,
    /// See [`RevisionInfo::via`].
    via: String,
    /// See [`RevisionInfo::agent`].
    agent: bool,
    /// See [`RevisionInfo::client`].
    client: Option<String>,
    /// See [`RevisionInfo::hold`].
    edit_hold: Option<String>,
    /// The author's handle.
    handle: Option<String>,
    /// The author's display name now.
    display_name: Option<String>,
    /// The save's audit event payload, as stored JSON text.
    payload: Option<String>,
    /// See [`RevisionInfo::model_diff`], as stored JSON text.
    model_diff: Option<String>,
}

impl From<RevisionRow> for RevisionInfo {
    fn from(row: RevisionRow) -> Self {
        Self {
            number: row.number,
            created_at: row.created_at,
            author: actor(row.handle, row.display_name),
            author_name: row.author,
            via: row.via,
            agent: row.agent,
            client: row.client,
            hold: row.edit_hold,
            details: row
                .payload
                .and_then(|payload| serde_json::from_str(&payload).ok())
                .unwrap_or_else(|| Value::Object(Map::new())),
            model_diff: model_diffs::from_json(row.model_diff.as_deref()),
        }
    }
}

/// One row of `baselines` with its author.
struct BaselineRow {
    /// See [`Baseline::slug`].
    slug: String,
    /// See [`Baseline::name`].
    name: String,
    /// See [`Baseline::description`].
    description: String,
    /// See [`Baseline::revision`].
    revision: i64,
    /// See [`Baseline::created_at`].
    created_at: String,
    /// The author's handle.
    handle: Option<String>,
    /// The author's display name now.
    display_name: Option<String>,
}

impl From<BaselineRow> for Baseline {
    fn from(row: BaselineRow) -> Self {
        Self {
            slug: row.slug,
            name: row.name,
            description: row.description,
            revision: row.revision,
            author: actor(row.handle, row.display_name),
            created_at: row.created_at,
        }
    }
}

/// The account with `handle` and `display_name`, when both are known.
fn actor(handle: Option<String>, display_name: Option<String>) -> Option<EventActor> {
    handle
        .zip(display_name)
        .map(|(handle, display_name)| EventActor {
            handle,
            display_name,
        })
}

/// The refusal for a revision `project` does not have.
fn no_revision(project: &ProjectAddress, number: i64) -> ManageError {
    ManageError::Missing(format!("`{project}` has no revision {number}"))
}

/// The refusal for a baseline `project` does not have.
fn no_baseline(project: &ProjectAddress, slug: &str) -> ManageError {
    ManageError::Missing(format!("`{project}` has no baseline `{slug}`"))
}

/// The name, description and slug of a baseline about to be created, or
/// why they are refused.
fn checked(baseline: &NewBaseline) -> Result<(String, String, String), ManageError> {
    let name = baseline.name.trim();
    if name.chars().count() > MAX_NAME {
        return Err(ManageError::Invalid(format!(
            "a baseline name has at most {MAX_NAME} characters"
        )));
    }
    let Some(slug) = storage::project_slug(name) else {
        return Err(ManageError::Invalid(
            "a baseline name needs a letter or a digit".to_owned(),
        ));
    };
    let description = baseline.description.trim();
    if description.chars().count() > MAX_DESCRIPTION {
        return Err(ManageError::Invalid(format!(
            "a baseline description has at most {MAX_DESCRIPTION} characters"
        )));
    }
    Ok((name.to_owned(), description.to_owned(), slug))
}

impl DatabaseStore {
    /// The live project at `project` with `viewer`'s role, when it allows
    /// `action`, as a management refusal otherwise.
    async fn history_row(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        action: Action,
    ) -> Result<(ProjectRow, Role), ManageError> {
        let (row, _, role) = self
            .authorized(project, viewer, action)
            .await
            .map_err(|denied: Denied| denied.manage(project))?;
        Ok((row, role))
    }

    /// The baseline with `slug` of the project with row id `project_id`.
    async fn find_baseline(
        &self,
        project_id: i64,
        slug: &str,
    ) -> Result<Option<Baseline>, sqlx::Error> {
        let row = sqlx::query_as!(
            BaselineRow,
            r#"SELECT b.slug, b.name, b.description, b.revision, b.created_at,
                      u.handle AS "handle?", u.display_name AS "display_name?"
               FROM baselines b LEFT JOIN users u ON u.id = b.author_id
               WHERE b.project_id = ? AND b.slug = ?"#,
            project_id,
            slug,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(Baseline::from))
    }

    /// The revision `at` names in `row`, with the baseline when it names
    /// one.
    pub(super) async fn resolve(
        &self,
        row: &ProjectRow,
        at: &At,
    ) -> Result<(i64, Option<Baseline>), ManageError> {
        match at {
            At::Head => Ok((row.head_revision, None)),
            At::Revision(number) if (1..=row.head_revision).contains(number) => Ok((*number, None)),
            At::Revision(number) => Err(no_revision(&row.address(), *number)),
            At::Baseline(slug) => {
                let baseline = self
                    .find_baseline(row.id, slug)
                    .await
                    .map_err(io)?
                    .ok_or_else(|| no_baseline(&row.address(), slug))?;
                Ok((baseline.revision, Some(baseline)))
            }
        }
    }

    /// The tree of `project` at `at`, read by `viewer`, with the project's
    /// row and their role on it.
    async fn tree_of_state(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        at: &At,
    ) -> Result<(ProjectRow, Role, Head, i64, Option<Baseline>), ManageError> {
        let (row, role) = self.history_row(project, viewer, Action::Read).await?;
        let (number, baseline) = self.resolve(&row, at).await?;
        let tree = self.tree_at(row.id, number).await.map_err(io)?;
        Ok((row, role, tree, number, baseline))
    }

    /// See [`crate::store::Store::revisions`].
    pub(super) async fn list_revisions(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        page: RevisionPage,
    ) -> Result<Vec<RevisionInfo>, ManageError> {
        let (row, _) = self.history_row(project, viewer, Action::Read).await?;
        let below = page.below();
        let count = page.count();
        let rows = sqlx::query_as!(
            RevisionRow,
            r#"SELECT r.number, r.created_at, r.author, r.via, r.agent AS "agent: bool", r.client,
                      r.edit_hold, u.handle AS "handle?", u.display_name AS "display_name?",
                      e.payload AS "payload?", r.model_diff AS "model_diff?"
               FROM revisions r
               LEFT JOIN users u ON u.id = r.author_id
               LEFT JOIN events e
                 ON e.project_id = r.project_id AND e.revision = r.number
                AND e.kind IN ('project.created', 'project.saved')
               WHERE r.project_id = ?1 AND r.number < ?2
               ORDER BY r.number DESC LIMIT ?3"#,
            row.id,
            below,
            count,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        Ok(rows.into_iter().map(RevisionInfo::from).collect())
    }

    /// See [`crate::store::Store::revision`].
    pub(super) async fn one_revision(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        number: i64,
    ) -> Result<RevisionInfo, ManageError> {
        let page = RevisionPage {
            before: Some(number.saturating_add(1)),
            limit: 1,
        };
        self.list_revisions(project, viewer, page)
            .await?
            .into_iter()
            .find(|revision| revision.number == number)
            .ok_or_else(|| no_revision(project, number))
    }

    /// See [`crate::store::Store::read_project_at`].
    pub(super) async fn snapshot_at(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
        at: &At,
    ) -> Result<PastSnapshot, ManageError> {
        let (row, role, tree, revision, baseline) = self.tree_of_state(project, viewer, at).await?;
        Ok(PastSnapshot {
            snapshot: ProjectSnapshot {
                summary: row.summary(role),
                version: row.version(),
                files: files_of(tree),
            },
            revision,
            baseline,
        })
    }

    /// See [`crate::store::Store::restore_revision`].
    pub(super) async fn restore(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        number: i64,
    ) -> Result<String, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _) = self
            .history_row(project, holder.actor.as_ref(), Action::Edit)
            .await?;
        if !(1..=row.head_revision).contains(&number) {
            return Err(no_revision(project, number));
        }
        self.take_lock(project, holder)
            .map_err(|name| ManageError::Locked { holder: name })?;
        let head = self.head(&row).await.map_err(io)?;
        let tree = tree_of(&self.tree_at(row.id, number).await.map_err(io)?);
        // The head already holds that content: nothing to add.
        if tree_of(&head) == tree {
            return Ok(row.version());
        }
        let mut details = Map::new();
        details.insert(
            "label".to_owned(),
            Value::from(format!("Restore revision {number}")),
        );
        details.insert("restoredFrom".to_owned(), Value::from(number));
        let version = self
            .commit(
                project,
                Target::Existing(&row),
                holder,
                (&head, &tree),
                details,
            )
            .await
            .map_err(io)?;
        Ok(version)
    }

    /// See [`crate::store::Store::baselines`].
    pub(super) async fn list_baselines(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Baseline>, ManageError> {
        let (row, _) = self.history_row(project, viewer, Action::Read).await?;
        let rows = sqlx::query_as!(
            BaselineRow,
            r#"SELECT b.slug, b.name, b.description, b.revision, b.created_at,
                      u.handle AS "handle?", u.display_name AS "display_name?"
               FROM baselines b LEFT JOIN users u ON u.id = b.author_id
               WHERE b.project_id = ?
               ORDER BY b.revision DESC, b.id DESC"#,
            row.id,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        Ok(rows.into_iter().map(Baseline::from).collect())
    }

    /// See [`crate::store::Store::create_baseline`].
    pub(super) async fn add_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        baseline: NewBaseline,
    ) -> Result<Baseline, ManageError> {
        let (name, description, slug) = checked(&baseline)?;
        let _writing = self.writer.lock().await;
        let actor = holder.actor.as_ref();
        let (row, _) = self.history_row(project, actor, Action::Edit).await?;
        let revision = baseline.revision.unwrap_or(row.head_revision);
        if !(1..=row.head_revision).contains(&revision) {
            return Err(no_revision(project, revision));
        }
        let now = now();
        let author_id = actor.map(|actor| actor.user_id);
        let mut tx = self.pool.begin().await.map_err(io)?;
        let inserted = sqlx::query!(
            "INSERT INTO baselines (project_id, slug, name, description, revision, author_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)",
            row.id,
            slug,
            name,
            description,
            revision,
            author_id,
            now,
        )
        .execute(&mut *tx)
        .await;
        if let Err(err) = inserted {
            return Err(if is_unique_violation(&err) {
                ManageError::Exists(format!("{project}@{slug}"))
            } else {
                io(err).into()
            });
        }
        let event = Event::new(Kind::BaselineCreated)
            .project(row.id, project)
            .with("slug", slug.clone())
            .with("name", name)
            .with("revision", revision);
        events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        self.find_baseline(row.id, &slug)
            .await
            .map_err(io)?
            .ok_or_else(|| no_baseline(project, &slug))
    }

    /// See [`crate::store::Store::delete_baseline`].
    pub(super) async fn remove_baseline(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        slug: &str,
    ) -> Result<(), ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _) = self
            .history_row(project, holder.actor.as_ref(), Action::Manage)
            .await?;
        let baseline = self
            .find_baseline(row.id, slug)
            .await
            .map_err(io)?
            .ok_or_else(|| no_baseline(project, slug))?;
        let mut tx = self.pool.begin().await.map_err(io)?;
        sqlx::query!(
            "DELETE FROM baselines WHERE project_id = ? AND slug = ?",
            row.id,
            slug,
        )
        .execute(&mut *tx)
        .await
        .map_err(io)?;
        let event = Event::new(Kind::BaselineDeleted)
            .project(row.id, project)
            .with("slug", baseline.slug)
            .with("name", baseline.name)
            .with("revision", baseline.revision);
        events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Map, json};

    use super::super::tests::{
        DEMO_MODEL, actor, agent, at, content, dir, drone, file, grant, number_of, project_kinds,
        store, store_with_drone, tab, version_now,
    };
    use super::*;
    use crate::access::Role;
    use crate::store::Store;

    /// `alice/drone` with a second revision that changes `main.hcl`, saved
    /// by alice under the label "Add a pump".
    async fn drone_at_two() -> DatabaseStore {
        let store = store_with_drone().await;
        let mut hints = Map::new();
        hints.insert("label".to_owned(), json!("Add a pump"));
        let version = store
            .save_project(
                &drone(),
                &tab("alice"),
                Some(version_now(&store, &drone()).await),
                vec![
                    file("main.hcl", "system \"pump\" {}\n"),
                    dir("views"),
                    file("views/main.hcl", "view \"main\" {\n  system = \"q\"\n}\n"),
                ],
                hints,
                None,
            )
            .await
            .unwrap();
        assert_eq!(number_of(&version), "2");
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        store
    }

    /// The content of `path` in `project` as it was at `at`.
    async fn content_at(store: &DatabaseStore, at: &At, path: &str) -> String {
        let past = store.read_project_at(&drone(), None, at).await.unwrap();
        past.snapshot
            .files
            .into_iter()
            .find(|file| file.path == path)
            .and_then(|file| file.content)
            .unwrap()
    }

    /// A baseline to create, named `name`, of `revision`.
    fn baseline(name: &str, revision: Option<i64>) -> NewBaseline {
        NewBaseline {
            name: name.to_owned(),
            description: "Reviewed".to_owned(),
            revision,
        }
    }

    #[tokio::test]
    async fn revisions_list_newest_first_with_what_each_save_did() {
        let store = drone_at_two().await;
        let page = RevisionPage {
            before: None,
            limit: 50,
        };
        let revisions = store.revisions(&drone(), None, page).await.unwrap();
        let numbers: Vec<i64> = revisions.iter().map(|revision| revision.number).collect();
        assert_eq!(numbers, [2, 1]);
        let newest = &revisions[0];
        assert_eq!(
            newest.author.as_ref().map(|a| a.handle.as_str()),
            Some("alice")
        );
        assert_eq!(newest.via, "web");
        assert_eq!(newest.details["label"], json!("Add a pump"));
        assert_eq!(newest.details["files"]["changed"], json!(["main.hcl"]));
        assert_eq!(revisions[1].details["files"]["added"][0], json!("main.hcl"));

        let older = RevisionPage {
            before: Some(2),
            limit: 1,
        };
        let page = store.revisions(&drone(), None, older).await.unwrap();
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].number, 1);
        assert_eq!(store.revision(&drone(), None, 2).await.unwrap(), *newest);
        assert!(matches!(
            store.revision(&drone(), None, 3).await,
            Err(ManageError::Missing(_))
        ));
    }

    #[tokio::test]
    async fn a_past_revision_reads_as_it_was() {
        let store = drone_at_two().await;
        let past = store
            .read_project_at(&drone(), None, &At::Revision(1))
            .await
            .unwrap();
        assert_eq!(past.revision, 1);
        assert_eq!(past.baseline, None);
        // Saves are based on the head, whatever was read.
        assert_eq!(number_of(&past.snapshot.version), "2");
        assert_eq!(
            content_at(&store, &At::Revision(1), "main.hcl").await,
            "system \"q\" {}\n"
        );
        assert_eq!(
            content_at(&store, &At::Head, "main.hcl").await,
            "system \"pump\" {}\n"
        );
        for missing in [0, 3] {
            assert!(matches!(
                store
                    .read_project_at(&drone(), None, &At::Revision(missing))
                    .await,
                Err(ManageError::Missing(_))
            ));
        }
        assert!(matches!(
            store
                .read_project_at(&at("nothing"), None, &At::Revision(1))
                .await,
            Err(ManageError::Unknown(_))
        ));
    }

    #[tokio::test]
    async fn restoring_adds_a_revision_with_the_old_content() {
        let store = drone_at_two().await;
        let version = store
            .restore_revision(&drone(), &tab("alice"), 1)
            .await
            .unwrap();
        assert_eq!(number_of(&version), "3");
        assert_eq!(
            content(&store, &drone(), "main.hcl").await,
            "system \"q\" {}\n"
        );
        let restored = store.revision(&drone(), None, 3).await.unwrap();
        assert_eq!(restored.details["restoredFrom"], json!(1));
        assert_eq!(restored.details["label"], json!("Restore revision 1"));
        // History is kept: revision 2 still reads as it was.
        assert_eq!(
            content_at(&store, &At::Revision(2), "main.hcl").await,
            "system \"pump\" {}\n"
        );
        // The head already holds revision 1's content: nothing to add.
        let version = store
            .restore_revision(&drone(), &tab("alice"), 1)
            .await
            .unwrap();
        assert_eq!(number_of(&version), "3");
        assert!(matches!(
            store.restore_revision(&drone(), &tab("alice"), 9).await,
            Err(ManageError::Missing(_))
        ));
    }

    #[tokio::test]
    async fn restoring_needs_the_editor_role_and_a_free_project() {
        let store = drone_at_two().await;
        store
            .set_visibility(&drone(), &tab("alice"), crate::access::Visibility::Private)
            .await
            .unwrap();
        assert!(matches!(
            store.restore_revision(&drone(), &tab("bob"), 1).await,
            Err(ManageError::Unknown(_))
        ));
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert!(matches!(
            store.restore_revision(&drone(), &tab("bob"), 1).await,
            Err(ManageError::Forbidden(_))
        ));
        grant(&store, &drone(), "bob", Role::Editor).await;
        let _ = store.acquire_lock(&drone(), &tab("alice")).await.unwrap();
        assert!(matches!(
            store.restore_revision(&drone(), &tab("bob"), 1).await,
            Err(ManageError::Locked { .. })
        ));
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        let version = store
            .restore_revision(&drone(), &tab("bob"), 1)
            .await
            .unwrap();
        assert_eq!(number_of(&version), "3");
    }

    #[tokio::test]
    async fn baselines_pin_a_revision_by_name() {
        let store = drone_at_two().await;
        let pdr = store
            .create_baseline(&drone(), &tab("alice"), baseline("PDR baseline", Some(1)))
            .await
            .unwrap();
        assert_eq!(pdr.slug, "pdr-baseline");
        assert_eq!(pdr.revision, 1);
        assert_eq!(pdr.description, "Reviewed");
        assert_eq!(
            pdr.author.as_ref().map(|a| a.handle.as_str()),
            Some("alice")
        );
        // Without a revision, a baseline pins the head.
        let cdr = store
            .create_baseline(&drone(), &tab("alice"), baseline("CDR", None))
            .await
            .unwrap();
        assert_eq!(cdr.revision, 2);
        let listed = store.baselines(&drone(), None).await.unwrap();
        assert_eq!(listed, [cdr, pdr.clone()]);

        let at_pdr = At::Baseline("pdr-baseline".to_owned());
        assert_eq!(
            content_at(&store, &at_pdr, "main.hcl").await,
            "system \"q\" {}\n"
        );
        let past = store
            .read_project_at(&drone(), None, &at_pdr)
            .await
            .unwrap();
        assert_eq!((past.revision, past.baseline), (1, Some(pdr)));
        assert!(matches!(
            store
                .read_project_at(&drone(), None, &At::Baseline("srr".to_owned()))
                .await,
            Err(ManageError::Missing(_))
        ));
    }

    /// Creates a baseline of `alice/drone` as alice.
    async fn create(
        store: &DatabaseStore,
        name: &str,
        revision: Option<i64>,
    ) -> Result<Baseline, ManageError> {
        store
            .create_baseline(&drone(), &tab("alice"), baseline(name, revision))
            .await
    }

    #[tokio::test]
    async fn baselines_are_checked_and_never_change() {
        let store = drone_at_two().await;
        create(&store, "PDR", Some(1)).await.unwrap();
        assert!(matches!(
            create(&store, "pdr", Some(2)).await,
            Err(ManageError::Exists(_))
        ));
        assert!(matches!(
            create(&store, "!!!", None).await,
            Err(ManageError::Invalid(_))
        ));
        assert!(matches!(
            create(&store, &"x".repeat(101), None).await,
            Err(ManageError::Invalid(_))
        ));
        assert!(matches!(
            create(&store, "SRR", Some(3)).await,
            Err(ManageError::Missing(_))
        ));
        let changed = sqlx::query("UPDATE baselines SET revision = 2")
            .execute(&store.pool)
            .await;
        assert!(changed.is_err());
    }

    #[tokio::test]
    async fn editors_create_baselines_and_owners_delete_them() {
        let store = drone_at_two().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert!(matches!(
            store
                .create_baseline(&drone(), &tab("bob"), baseline("PDR", None))
                .await,
            Err(ManageError::Forbidden(_))
        ));
        grant(&store, &drone(), "bob", Role::Editor).await;
        store
            .create_baseline(&drone(), &tab("bob"), baseline("PDR", None))
            .await
            .unwrap();
        assert!(matches!(
            store.delete_baseline(&drone(), &tab("bob"), "pdr").await,
            Err(ManageError::Forbidden(_))
        ));
        store
            .delete_baseline(&drone(), &tab("alice"), "pdr")
            .await
            .unwrap();
        assert!(matches!(
            store.delete_baseline(&drone(), &tab("alice"), "pdr").await,
            Err(ManageError::Missing(_))
        ));
        assert_eq!(store.baselines(&drone(), None).await.unwrap(), []);
        let kinds = project_kinds(&store, "alice/drone").await;
        assert!(kinds.ends_with(&["baseline.created".to_owned(), "baseline.deleted".to_owned()]));
    }

    #[tokio::test]
    async fn a_project_deleted_for_good_takes_its_baselines_along() {
        let store = drone_at_two().await;
        store
            .create_baseline(&drone(), &tab("alice"), baseline("PDR", Some(1)))
            .await
            .unwrap();
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        store
            .purge_project(&drone(), tab("alice").actor.as_ref())
            .await
            .unwrap();
        let left: i64 = sqlx::query_scalar("SELECT count(*) FROM baselines")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert_eq!(left, 0);
    }

    /// The changes of revision `number` of `project`, as lines.
    async fn model_changes(
        store: &DatabaseStore,
        project: &ProjectAddress,
        number: i64,
    ) -> Vec<String> {
        let revision = store.revision(project, None, number).await.unwrap();
        assert!(revision.model_diff.comparable, "{revision:?}");
        revision
            .model_diff
            .changes
            .iter()
            .map(ToString::to_string)
            .collect()
    }

    #[tokio::test]
    async fn every_revision_stores_what_it_changed_in_model_terms() {
        let store = drone_at_two().await;
        assert_eq!(model_changes(&store, &drone(), 1).await, ["added system q"]);
        // No hints say `q` became `pump`: the system is gone and another new.
        assert_eq!(
            model_changes(&store, &drone(), 2).await,
            ["added system pump", "removed system q"]
        );
    }

    #[tokio::test]
    async fn an_mcp_model_operation_gets_a_summary_with_its_renames() {
        let store = store().await;
        let demo = at("demo");
        store
            .write_project(
                &demo,
                &tab("alice"),
                None,
                vec![file("main.hcl", DEMO_MODEL)],
            )
            .await
            .unwrap();
        let _ = store.release_lock(&demo, &tab("alice")).await.unwrap();
        store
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
        // The rename effects the operation reported pair the two names; the
        // instance keeps its label and follows its definition.
        assert_eq!(
            model_changes(&store, &demo, 2).await,
            ["renamed component router to gateway"]
        );
    }

    #[tokio::test]
    async fn an_mcp_file_edit_gets_a_summary_too() {
        let store = drone_at_two().await;
        store
            .create_file(
                &drone(),
                &agent(),
                "main.hcl",
                "system \"pump\" {}\nsystem \"valve\" {}\n",
                Some(&storage::file_version("system \"pump\" {}\n")),
            )
            .await
            .unwrap();
        assert_eq!(
            model_changes(&store, &drone(), 3).await,
            ["added system valve"]
        );
    }

    #[tokio::test]
    async fn earlier_revisions_get_their_diffs_when_the_server_starts() {
        let store = drone_at_two().await;
        let before = model_changes(&store, &drone(), 2).await;
        sqlx::query("UPDATE revisions SET model_diff = NULL")
            .execute(&store.pool)
            .await
            .unwrap();
        model_diffs::backfill(&store.pool).await.unwrap();
        assert_eq!(model_changes(&store, &drone(), 1).await, ["added system q"]);
        assert_eq!(model_changes(&store, &drone(), 2).await, before);
        let missing: i64 =
            sqlx::query_scalar("SELECT count(*) FROM revisions WHERE model_diff IS NULL")
                .fetch_one(&store.pool)
                .await
                .unwrap();
        assert_eq!(missing, 0);
    }

    #[tokio::test]
    async fn the_activity_feed_sums_the_model_changes_of_a_session() {
        let store = store().await;
        let project = at("demo");
        store
            .write_project(
                &project,
                &tab("alice"),
                None,
                vec![file("main.hcl", DEMO_MODEL)],
            )
            .await
            .unwrap();
        // No hints at all: the summary comes from the model diffs.
        store
            .write_project(
                &project,
                &tab("alice"),
                Some(version_now(&store, &project).await),
                vec![file(
                    "main.hcl",
                    &format!("{DEMO_MODEL}system \"lab\" {{}}\n"),
                )],
            )
            .await
            .unwrap();
        let page = events::Page {
            before: None,
            limit: 50,
        };
        let alice = Some(actor("alice", None));
        let feed = store
            .activity(&project, alice.as_ref(), page)
            .await
            .unwrap();
        let events::ActivityEntry::Edits(session) = &feed.entries[0] else {
            panic!("{feed:?}");
        };
        assert_eq!(session.saves, 2);
        assert_eq!(session.labels, Vec::<String>::new());
        // Revision 1 added the whole model (8 entities), revision 2 a system.
        assert_eq!(session.changes.added, 9, "{session:?}");
        assert_eq!(session.changes.total(), 9);
        assert_eq!(session.highlights.len(), 9);
        assert_eq!(
            session
                .highlights
                .last()
                .map(ToString::to_string)
                .as_deref(),
            Some("added system lab")
        );
    }

    #[tokio::test]
    async fn folder_mode_keeps_no_history() {
        let dir = tempfile::tempdir().unwrap();
        let folder = crate::store::FolderStore::new(dir.path().to_path_buf());
        let page = RevisionPage {
            before: None,
            limit: 1,
        };
        assert!(matches!(
            folder.revisions(&drone(), None, page).await,
            Err(ManageError::Unsupported)
        ));
        assert!(matches!(
            folder
                .read_project_at(&drone(), None, &At::Revision(1))
                .await,
            Err(ManageError::Unsupported)
        ));
    }
}
