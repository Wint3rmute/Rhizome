//! Database mode's deletion of activity feed entries.

use sqlx::SqliteConnection;

use super::{DatabaseStore, Denied, io};
use crate::access::Action;
use crate::events::{self, Event, Kind, Origin};
use crate::locks::Holder;
use crate::store::{ManageError, ProjectAddress};

/// Lets the transaction `tx` change or delete events, until
/// [`lock_events`]. Events are append-only otherwise (see migration 0009).
pub(super) async fn unlock_events(tx: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO events_maintenance (id) VALUES (1)")
        .execute(tx)
        .await
        .map(|_| ())
}

/// Seals the events again. Always call it before committing; a rolled-back
/// transaction needs nothing.
pub(super) async fn lock_events(tx: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM events_maintenance")
        .execute(tx)
        .await
        .map(|_| ())
}

impl DatabaseStore {
    /// Deletes every event about the project with row id `project_id`, and
    /// the notifications they caused. Returns whose inboxes changed.
    pub(super) async fn erase_trail(
        tx: &mut SqliteConnection,
        project_id: i64,
    ) -> Result<Vec<i64>, sqlx::Error> {
        unlock_events(tx).await?;
        let notified = sqlx::query_scalar(
            "DELETE FROM notifications
             WHERE event_id IN (SELECT id FROM events WHERE project_id = ?)
             RETURNING user_id",
        )
        .bind(project_id)
        .fetch_all(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM events WHERE project_id = ?")
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
        lock_events(tx).await?;
        Ok(notified)
    }

    /// See [`crate::store::Store::delete_activity_event`].
    pub(super) async fn remove_event(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        event: i64,
    ) -> Result<(), ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _, _) = self
            .authorized(project, holder.actor.as_ref(), Action::Manage)
            .await
            .map_err(|denied: Denied| denied.manage(project))?;
        let kind: Option<String> =
            sqlx::query_scalar("SELECT kind FROM events WHERE id = ? AND project_id = ?")
                .bind(event)
                .bind(row.id)
                .fetch_optional(&self.pool)
                .await
                .map_err(io)?;
        let Some(kind) = kind else {
            return Err(ManageError::Missing(format!(
                "`{project}` has no activity entry {event}"
            )));
        };
        // Saves are the project's history: revisions point at them.
        if kind == Kind::ProjectSaved.as_str() || kind == Kind::ProjectCreated.as_str() {
            return Err(ManageError::Invalid(
                "saves are part of the project's history and cannot be deleted".to_owned(),
            ));
        }
        let mut tx = self.pool.begin().await.map_err(io)?;
        // Recorded first: ids are not reused while a newer event exists, and
        // pollers compare ids. Only that and what kind of entry went, never
        // what it said.
        let record = Event::new(Kind::EventDeleted)
            .project(row.id, project)
            .with("event", event)
            .with("kind", kind);
        events::record(&mut tx, &Origin::of(holder), record)
            .await
            .map_err(io)?;
        unlock_events(&mut tx).await.map_err(io)?;
        let notified: Vec<i64> =
            sqlx::query_scalar("DELETE FROM notifications WHERE event_id = ? RETURNING user_id")
                .bind(event)
                .fetch_all(&mut *tx)
                .await
                .map_err(io)?;
        sqlx::query("DELETE FROM events WHERE id = ?")
            .bind(event)
            .execute(&mut *tx)
            .await
            .map_err(io)?;
        lock_events(&mut tx).await.map_err(io)?;
        tx.commit().await.map_err(io)?;
        self.inboxes.changed(notified);
        Ok(())
    }
}
