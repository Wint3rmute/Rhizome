//! Database mode's embed links (task 0007.8): making, listing and revoking
//! them, and reading what one shows.

use std::time::{Duration, SystemTime};

use super::{DatabaseStore, Denied, Head, ProjectRow, files_of, io, threads::view_label};
use crate::access::{Action, Role};
use crate::accounts::{Actor, hash_secret, stamp};
use crate::embeds::{EMBED_TOKEN_PREFIX, EmbedLink, EmbedView, MAX_EMBED_DAYS, NewEmbedLink};
use crate::events::{self, Event, EventActor, Kind, Origin};
use crate::history::At;
use crate::locks::Holder;
use crate::sessions::random_hex;
use crate::store::{ManageError, ProjectAddress};

/// The random bytes in a token, after its prefix.
const SECRET_BYTES: usize = 32;

/// A link's last use is recorded at most this often.
const TOUCH_INTERVAL: Duration = Duration::from_secs(60);

/// The model file every embed reads besides its view.
const MAIN_FILE: &str = "main.hcl";

/// The refusal for creating links while an admin turned them off.
const TURNED_OFF: &str = "an admin turned embed links off for this instance";

/// One row of `embed_links` with its creator.
struct LinkRow {
    /// See [`EmbedLink::id`].
    id: i64,
    /// See [`EmbedLink::view`].
    view: String,
    /// See [`EmbedLink::baseline`].
    baseline: Option<String>,
    /// See [`EmbedLink::created_at`].
    created_at: String,
    /// See [`EmbedLink::expires_at`].
    expires_at: Option<String>,
    /// See [`EmbedLink::last_used_at`].
    last_used_at: Option<String>,
    /// The creator's handle.
    handle: String,
    /// The creator's display name now.
    display_name: String,
}

impl From<LinkRow> for EmbedLink {
    fn from(row: LinkRow) -> Self {
        Self {
            id: row.id,
            view: row.view,
            baseline: row.baseline,
            creator: Some(EventActor {
                handle: row.handle,
                display_name: row.display_name,
            }),
            created_at: row.created_at,
            expires_at: row.expires_at,
            last_used_at: row.last_used_at,
        }
    }
}

/// The view file of `head` whose label is `view`: the first by path when
/// several folders hold one.
fn view_file<'a>(head: &'a Head, view: &str) -> Option<&'a str> {
    head.iter()
        .find(|(path, entry)| entry.content.is_some() && view_label(path) == Some(view))
        .map(|(path, _)| path.as_str())
}

/// The expiry of a link that works for `days`, or why that is refused.
fn expiry(days: Option<u64>) -> Result<Option<String>, ManageError> {
    match days {
        None => Ok(None),
        Some(days @ 1..=MAX_EMBED_DAYS) => Ok(SystemTime::now()
            .checked_add(Duration::from_hours(days.saturating_mul(24)))
            .map(stamp)),
        Some(_) => Err(ManageError::Invalid(format!(
            "expiresInDays must be between 1 and {MAX_EMBED_DAYS}"
        ))),
    }
}

impl DatabaseStore {
    /// The live project at `project` when `viewer` may edit it.
    async fn embed_project(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<ProjectRow, ManageError> {
        let (row, _, _) = self
            .authorized(project, viewer, Action::Edit)
            .await
            .map_err(|denied: Denied| denied.manage(project))?;
        Ok(row)
    }

    /// The link with `id` of the project with row id `project_id`.
    async fn find_link(&self, project_id: i64, id: i64) -> Result<Option<EmbedLink>, sqlx::Error> {
        let row = sqlx::query_as!(
            LinkRow,
            r#"SELECT e.id AS "id!", e.view, e.baseline, e.created_at, e.expires_at, e.last_used_at,
                      u.handle, u.display_name
               FROM embed_links e JOIN users u ON u.id = e.creator_id
               WHERE e.project_id = ? AND e.id = ?"#,
            project_id,
            id,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(EmbedLink::from))
    }

    /// See [`crate::store::Store::embed_links`].
    pub(super) async fn list_embed_links(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<EmbedLink>, ManageError> {
        let row = self.embed_project(project, viewer).await?;
        let rows = sqlx::query_as!(
            LinkRow,
            r#"SELECT e.id AS "id!", e.view, e.baseline, e.created_at, e.expires_at, e.last_used_at,
                      u.handle, u.display_name
               FROM embed_links e JOIN users u ON u.id = e.creator_id
               WHERE e.project_id = ? AND e.revoked_at IS NULL
               ORDER BY e.created_at DESC, e.id DESC"#,
            row.id,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        Ok(rows.into_iter().map(EmbedLink::from).collect())
    }

    /// See [`crate::store::Store::create_embed_link`].
    pub(super) async fn add_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        link: NewEmbedLink,
    ) -> Result<(String, EmbedLink), ManageError> {
        let expires_at = expiry(link.expires_in_days)?;
        let view = link.view.trim().to_owned();
        if view.is_empty() {
            return Err(ManageError::Invalid(
                "an embed link needs the view it shows".to_owned(),
            ));
        }
        let baseline = link
            .baseline
            .map(|slug| slug.trim().to_owned())
            .filter(|slug| !slug.is_empty());
        let Some(creator) = holder.actor.as_ref() else {
            return Err(ManageError::Forbidden(
                "embed links need an account: sign in first".to_owned(),
            ));
        };
        let row = self.embed_project(project, Some(creator)).await?;
        let settings = self.accounts.settings().await.map_err(super::account_io)?;
        if !settings.embed_links {
            return Err(ManageError::Forbidden(TURNED_OFF.to_owned()));
        }
        let at = baseline.clone().map_or(At::Head, At::Baseline);
        let (number, _) = self.resolve(&row, &at).await?;
        let head = self.tree_at(row.id, number).await.map_err(io)?;
        if view_file(&head, &view).is_none() {
            return Err(ManageError::Missing(format!(
                "`{project}` has no view `{view}`"
            )));
        }
        let token = format!(
            "{EMBED_TOKEN_PREFIX}{}",
            random_hex(SECRET_BYTES).map_err(|err| std::io::Error::other(err.to_string()))?
        );
        let hash = hash_secret(&token);
        let now = super::now();
        let mut tx = self.pool.begin().await.map_err(io)?;
        let id = sqlx::query_scalar!(
            r#"INSERT INTO embed_links (project_id, token_hash, view, baseline, creator_id, created_at, expires_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               RETURNING id AS "id!""#,
            row.id,
            hash,
            view,
            baseline,
            creator.user_id,
            now,
            expires_at,
        )
        .fetch_one(&mut *tx)
        .await
        .map_err(io)?;
        let event = Event::new(Kind::EmbedLinkCreated)
            .project(row.id, project)
            .with("id", id)
            .with("view", view.as_str())
            .with("baseline", baseline)
            .with("expiresAt", expires_at);
        events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        let link = self
            .find_link(row.id, id)
            .await
            .map_err(io)?
            .ok_or_else(|| ManageError::Missing(format!("`{project}` has no embed link {id}")))?;
        Ok((token, link))
    }

    /// See [`crate::store::Store::revoke_embed_link`].
    pub(super) async fn remove_embed_link(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        id: i64,
    ) -> Result<(), ManageError> {
        let row = self.embed_project(project, holder.actor.as_ref()).await?;
        let now = super::now();
        let mut tx = self.pool.begin().await.map_err(io)?;
        let revoked = sqlx::query_scalar!(
            "UPDATE embed_links SET revoked_at = ?
             WHERE id = ? AND project_id = ? AND revoked_at IS NULL
             RETURNING view",
            now,
            id,
            row.id,
        )
        .fetch_optional(&mut *tx)
        .await
        .map_err(io)?;
        let Some(view) = revoked else {
            return Err(ManageError::Missing(format!(
                "`{project}` has no embed link {id}"
            )));
        };
        let event = Event::new(Kind::EmbedLinkRevoked)
            .project(row.id, project)
            .with("id", id)
            .with("view", view);
        events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        tx.commit().await.map_err(io)?;
        Ok(())
    }

    /// See [`crate::store::Store::embed_view`].
    pub(super) async fn read_embed(&self, token: &str) -> Result<Option<EmbedView>, ManageError> {
        self.read_embed_at(token, SystemTime::now()).await
    }

    /// [`Self::read_embed`] at `now`.
    pub(super) async fn read_embed_at(
        &self,
        token: &str,
        now: SystemTime,
    ) -> Result<Option<EmbedView>, ManageError> {
        if !token.starts_with(EMBED_TOKEN_PREFIX) {
            return Ok(None);
        }
        let hash = hash_secret(token);
        let now_stamp = stamp(now);
        let Some(found) = sqlx::query!(
            r#"SELECT e.id AS "id!", e.view, e.baseline, e.creator_id, e.last_used_at,
                      p.namespace, p.slug
               FROM embed_links e
               JOIN projects p ON p.id = e.project_id
               JOIN users u ON u.id = e.creator_id
               WHERE e.token_hash = ? AND e.revoked_at IS NULL
                 AND (e.expires_at IS NULL OR e.expires_at > ?)
                 AND u.deactivated_at IS NULL AND p.deleted_at IS NULL"#,
            hash,
            now_stamp,
        )
        .fetch_optional(&self.pool)
        .await
        .map_err(io)?
        else {
            return Ok(None);
        };
        let settings = self.accounts.settings().await.map_err(super::account_io)?;
        if !settings.embed_links {
            return Ok(None);
        }
        let address = ProjectAddress::new(found.namespace, found.slug);
        let Some(row) = self.live(&address).await.map_err(io)? else {
            return Ok(None);
        };
        // The creator must still be able to make the link: an Editor.
        let creator = self
            .accounts
            .access_context(Some(found.creator_id))
            .await
            .map_err(super::account_io)?;
        if row.role(&creator).is_none_or(|role| role < Role::Editor) {
            return Ok(None);
        }
        let at = found.baseline.clone().map_or(At::Head, At::Baseline);
        let (revision, baseline) = match self.resolve(&row, &at).await {
            Ok(resolved) => resolved,
            // The baseline it pins was deleted.
            Err(ManageError::Missing(_)) => return Ok(None),
            Err(err) => return Err(err),
        };
        let mut head = self.tree_at(row.id, revision).await.map_err(io)?;
        let Some(path) = view_file(&head, &found.view).map(str::to_owned) else {
            return Err(ManageError::Missing(format!(
                "`{address}` has no view `{}` any more",
                found.view
            )));
        };
        head.retain(|entry, _| entry == MAIN_FILE || *entry == path);
        let stale = found
            .last_used_at
            .as_ref()
            .is_none_or(|used| *used < stamp(now.checked_sub(TOUCH_INTERVAL).unwrap_or(now)));
        if stale {
            sqlx::query!(
                "UPDATE embed_links SET last_used_at = ? WHERE id = ?",
                now_stamp,
                found.id,
            )
            .execute(&self.pool)
            .await
            .map_err(io)?;
        }
        Ok(Some(EmbedView {
            project: address,
            name: row.name.clone(),
            view: found.view,
            path,
            revision,
            baseline,
            files: files_of(head),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{
        dir, drone, file, grant, make, project_kinds, store_with_drone, tab, version_now,
    };
    use super::*;
    use crate::access::Visibility;
    use crate::history::NewBaseline;
    use crate::settings::SettingsChange;
    use crate::store::Store;

    /// A link to `view` of the newest revision, for good.
    fn to(view: &str) -> NewEmbedLink {
        NewEmbedLink {
            view: view.to_owned(),
            baseline: None,
            expires_in_days: None,
        }
    }

    /// `alice/drone`, private, with a second view file and a doc, saved
    /// as revision 2.
    async fn private_drone() -> DatabaseStore {
        let store = store_with_drone().await;
        let base = version_now(&store, &drone()).await;
        make(&store, &drone(), Visibility::Private).await;
        store
            .save_project(
                &drone(),
                &tab("alice"),
                Some(base),
                vec![
                    file("main.hcl", "system \"q\" {}\n"),
                    dir("views"),
                    file("views/main.hcl", "view \"main\" {\n  system = \"q\"\n}\n"),
                    dir("views/more"),
                    file(
                        "views/more/power.hcl",
                        "view \"power\" {\n  system = \"q\"\n}\n",
                    ),
                    dir("docs"),
                    file("docs/q.md", "# Secret notes\n"),
                ],
                serde_json::Map::new(),
                None,
            )
            .await
            .unwrap();
        let _ = store.release_lock(&drone(), &tab("alice")).await.unwrap();
        store
    }

    /// The paths an embed answers.
    fn paths(view: &EmbedView) -> Vec<&str> {
        view.files.iter().map(|file| file.path.as_str()).collect()
    }

    #[tokio::test]
    async fn a_link_reads_only_main_and_its_view_of_a_private_project() {
        let store = private_drone().await;
        let (token, link) = store
            .create_embed_link(&drone(), &tab("alice"), to("power"))
            .await
            .unwrap();
        assert!(token.starts_with("rhz_share_"));
        assert_eq!(link.view, "power");
        assert_eq!(link.creator.as_ref().unwrap().handle, "alice");
        // Only its hash is stored.
        let stored: String = sqlx::query_scalar("SELECT token_hash FROM embed_links")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert_eq!(stored, hash_secret(&token));
        assert_ne!(stored, token);

        let view = store.embed_view(&token).await.unwrap().unwrap();
        assert_eq!(view.project, drone());
        assert_eq!(view.path, "views/more/power.hcl");
        assert_eq!(view.revision, 2);
        assert_eq!(paths(&view), ["main.hcl", "views/more/power.hcl"]);
        // An anonymous visitor still cannot see the project.
        assert!(store.read_project(&drone(), None).await.is_err());
        assert!(store.embed_view("rhz_share_nope").await.unwrap().is_none());
        assert!(store.embed_view("rhz_pat_nope").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn a_link_follows_the_newest_revision_or_stays_on_its_baseline() {
        let store = private_drone().await;
        store
            .create_baseline(
                &drone(),
                &tab("alice"),
                NewBaseline {
                    name: "PDR".to_owned(),
                    description: String::new(),
                    revision: Some(1),
                },
            )
            .await
            .unwrap();
        let (latest, _) = store
            .create_embed_link(&drone(), &tab("alice"), to("main"))
            .await
            .unwrap();
        let pinned = NewEmbedLink {
            baseline: Some("pdr".to_owned()),
            ..to("main")
        };
        let (reviewed, link) = store
            .create_embed_link(&drone(), &tab("alice"), pinned)
            .await
            .unwrap();
        assert_eq!(link.baseline.as_deref(), Some("pdr"));
        assert_eq!(
            store.embed_view(&latest).await.unwrap().unwrap().revision,
            2
        );
        let view = store.embed_view(&reviewed).await.unwrap().unwrap();
        assert_eq!(view.revision, 1);
        assert_eq!(view.baseline.unwrap().slug, "pdr");
        // A view the baseline does not have cannot be linked there.
        let missing = NewEmbedLink {
            baseline: Some("pdr".to_owned()),
            ..to("power")
        };
        assert!(matches!(
            store
                .create_embed_link(&drone(), &tab("alice"), missing)
                .await,
            Err(ManageError::Missing(_))
        ));
        // Deleting the baseline stops the link pinned to it.
        store
            .delete_baseline(&drone(), &tab("alice"), "pdr")
            .await
            .unwrap();
        assert!(store.embed_view(&reviewed).await.unwrap().is_none());
        assert!(store.embed_view(&latest).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn only_editors_make_list_and_revoke_links() {
        let store = private_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert!(matches!(
            store
                .create_embed_link(&drone(), &tab("bob"), to("main"))
                .await,
            Err(ManageError::Forbidden(_))
        ));
        assert!(matches!(
            store.embed_links(&drone(), None).await,
            Err(ManageError::Unknown(_))
        ));
        assert!(matches!(
            store
                .create_embed_link(&drone(), &tab("alice"), to("nope"))
                .await,
            Err(ManageError::Missing(_))
        ));
        let days = NewEmbedLink {
            expires_in_days: Some(0),
            ..to("main")
        };
        assert!(matches!(
            store.create_embed_link(&drone(), &tab("alice"), days).await,
            Err(ManageError::Invalid(_))
        ));

        grant(&store, &drone(), "bob", Role::Editor).await;
        let (token, link) = store
            .create_embed_link(&drone(), &tab("bob"), to("main"))
            .await
            .unwrap();
        let listed = store
            .embed_links(&drone(), tab("alice").actor.as_ref())
            .await
            .unwrap();
        assert_eq!(listed, std::slice::from_ref(&link));
        store
            .revoke_embed_link(&drone(), &tab("alice"), link.id)
            .await
            .unwrap();
        assert!(store.embed_view(&token).await.unwrap().is_none());
        let left = store
            .embed_links(&drone(), tab("alice").actor.as_ref())
            .await
            .unwrap();
        assert_eq!(left, []);
        assert!(matches!(
            store
                .revoke_embed_link(&drone(), &tab("alice"), link.id)
                .await,
            Err(ManageError::Missing(_))
        ));
        let kinds = project_kinds(&store, "alice/drone").await;
        assert!(kinds.contains(&"embed_link.created".to_owned()));
        assert!(kinds.contains(&"embed_link.revoked".to_owned()));
    }

    #[tokio::test]
    async fn a_link_stops_when_its_creator_loses_access_or_is_deactivated() {
        let store = private_drone().await;
        grant(&store, &drone(), "bob", Role::Editor).await;
        let (token, _) = store
            .create_embed_link(&drone(), &tab("bob"), to("main"))
            .await
            .unwrap();
        assert!(store.embed_view(&token).await.unwrap().is_some());
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert!(store.embed_view(&token).await.unwrap().is_none());
        grant(&store, &drone(), "bob", Role::Editor).await;
        assert!(store.embed_view(&token).await.unwrap().is_some());
        store
            .accounts
            .set_active("bob", false, &Origin::system())
            .await
            .unwrap();
        assert!(store.embed_view(&token).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn a_link_stops_when_it_expires_or_its_project_is_deleted() {
        let store = private_drone().await;
        let week = NewEmbedLink {
            expires_in_days: Some(7),
            ..to("main")
        };
        let (token, link) = store
            .create_embed_link(&drone(), &tab("alice"), week)
            .await
            .unwrap();
        assert!(link.expires_at.is_some());
        let now = SystemTime::now();
        let later = now + Duration::from_hours(8 * 24);
        assert!(store.read_embed_at(&token, now).await.unwrap().is_some());
        assert!(store.read_embed_at(&token, later).await.unwrap().is_none());
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        assert!(store.embed_view(&token).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn an_admin_turns_embed_links_off_and_on() {
        let store = private_drone().await;
        let (token, _) = store
            .create_embed_link(&drone(), &tab("alice"), to("main"))
            .await
            .unwrap();
        let off = SettingsChange {
            embed_links: Some(false),
        };
        let settings = store
            .accounts
            .update_settings(off, &Origin::system())
            .await
            .unwrap();
        assert!(!settings.embed_links);
        assert!(store.embed_view(&token).await.unwrap().is_none());
        assert!(matches!(
            store
                .create_embed_link(&drone(), &tab("alice"), to("main"))
                .await,
            Err(ManageError::Forbidden(_))
        ));
        let on = SettingsChange {
            embed_links: Some(true),
        };
        store
            .accounts
            .update_settings(on, &Origin::system())
            .await
            .unwrap();
        assert!(store.embed_view(&token).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn using_a_link_records_its_last_use_at_most_once_a_minute() {
        let store = private_drone().await;
        let (token, link) = store
            .create_embed_link(&drone(), &tab("alice"), to("main"))
            .await
            .unwrap();
        assert_eq!(link.last_used_at, None);
        let now = SystemTime::now();
        store.read_embed_at(&token, now).await.unwrap().unwrap();
        let soon = now + Duration::from_secs(10);
        store.read_embed_at(&token, soon).await.unwrap().unwrap();
        let used = store
            .embed_links(&drone(), tab("alice").actor.as_ref())
            .await
            .unwrap()
            .remove(0)
            .last_used_at;
        assert_eq!(used, Some(stamp(now)));
    }
}
