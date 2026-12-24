//! Database mode's threads on views and inbox (task 0007.7): starting,
//! replying to, resolving and editing threads, anchors that follow a save's
//! renames, and the notifications mentions, replies and new roles send.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value};
use sqlx::SqliteConnection;

use super::{DatabaseStore, Denied, ProjectRow, Tree, account_io, io, now};
use crate::access::{Action, Role, Visibility};
use crate::accounts::Actor;
use crate::events::{self, Event, EventActor, EventRecord, Kind, Origin, Page};
use crate::locks::Holder;
use crate::store::{ManageError, ProjectAddress};
use crate::threads::{
    Anchor, AnchorColumns, Comment, Cursors, Inbox, MAX_BODY, NewThread, Notification, Reason,
    Thread, mentions, send_email,
};

/// The size a node is drawn at when its view gives none.
const DEFAULT_NODE_SIZE: f64 = 100.0;

/// One row of `threads`, with its author and resolver.
struct ThreadRow {
    /// See [`Thread::id`].
    id: i64,
    /// See [`Thread::view`].
    view: String,
    /// `point`, `node` or `connection`.
    anchor: String,
    /// The pin's position.
    x: f64,
    /// See `x`.
    y: f64,
    /// A node anchor's key.
    node: Option<String>,
    /// A node anchor's horizontal fraction.
    fx: Option<f64>,
    /// A node anchor's vertical fraction.
    fy: Option<f64>,
    /// A connection anchor's system.
    system: Option<String>,
    /// A connection anchor's label.
    connection: Option<String>,
    /// See [`Thread::outdated`].
    outdated: bool,
    /// See [`Thread::revision`].
    revision: i64,
    /// See [`Thread::created_at`].
    created_at: String,
    /// See [`Thread::resolved_at`].
    resolved_at: Option<String>,
    /// The author's handle.
    handle: Option<String>,
    /// The author's display name.
    display_name: Option<String>,
    /// The resolver's handle.
    resolver_handle: Option<String>,
    /// The resolver's display name.
    resolver_name: Option<String>,
}

impl ThreadRow {
    /// The anchor the row stores.
    fn anchor(&self) -> Anchor {
        Anchor::from_columns(AnchorColumns {
            kind: self.anchor.clone(),
            x: self.x,
            y: self.y,
            node: self.node.clone(),
            fx: self.fx,
            fy: self.fy,
            system: self.system.clone(),
            connection: self.connection.clone(),
        })
    }

    /// The thread, with `comments`.
    fn into_thread(self, comments: Vec<Comment>) -> Thread {
        let anchor = self.anchor();
        Thread {
            id: self.id,
            view: self.view,
            anchor,
            outdated: self.outdated,
            revision: self.revision,
            author: actor_of(self.handle, self.display_name),
            created_at: self.created_at,
            resolved_at: self.resolved_at,
            resolved_by: actor_of(self.resolver_handle, self.resolver_name),
            comments,
        }
    }
}

/// One row of `comments`, with its author.
struct CommentRow {
    /// See [`Comment::id`].
    id: i64,
    /// The thread it belongs to.
    thread_id: i64,
    /// See [`Comment::body`].
    body: String,
    /// See [`Comment::created_at`].
    created_at: String,
    /// See [`Comment::edited_at`].
    edited_at: Option<String>,
    /// See [`Comment::deleted_at`].
    deleted_at: Option<String>,
    /// The author's handle.
    handle: Option<String>,
    /// The author's display name.
    display_name: Option<String>,
}

impl From<CommentRow> for Comment {
    fn from(row: CommentRow) -> Self {
        let deleted = row.deleted_at.is_some();
        Self {
            id: row.id,
            author: actor_of(row.handle, row.display_name),
            body: (!deleted).then_some(row.body),
            created_at: row.created_at,
            edited_at: row.edited_at,
            deleted_at: row.deleted_at,
        }
    }
}

/// An account as threads show it, when there is one.
fn actor_of(handle: Option<String>, display_name: Option<String>) -> Option<EventActor> {
    handle
        .zip(display_name)
        .map(|(handle, display_name)| EventActor {
            handle,
            display_name,
        })
}

/// A comment's Markdown, trimmed, when it is neither blank nor too long.
fn checked_body(body: &str) -> Result<String, ManageError> {
    let body = body.trim();
    if body.is_empty() {
        return Err(ManageError::Invalid("a comment needs some text".to_owned()));
    }
    if body.chars().count() > MAX_BODY {
        return Err(ManageError::Invalid(format!(
            "a comment holds at most {MAX_BODY} characters"
        )));
    }
    Ok(body.to_owned())
}

/// The first line of a comment, shortened, for events and the inbox.
fn excerpt(body: &str) -> String {
    let line = body
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or_default();
    let mut short: String = line.trim().chars().take(140).collect();
    if line.trim().chars().count() > 140 {
        short.push('…');
    }
    short
}

/// The view label a view file's path stands for: its name without folders
/// and `.hcl`, or `None` for anything else.
pub(super) fn view_label(path: &str) -> Option<&str> {
    if !rhizome_core::is_view_source(path) {
        return None;
    }
    let name = path.rsplit('/').next()?;
    name.strip_suffix(".hcl")
}

/// A thread anchor's key for a node: view files may prefix it with `/`.
fn node_key(key: &str) -> &str {
    key.trim_start_matches('/')
}

/// The anchor with only the fields a request may set, checked.
fn checked_anchor(anchor: Anchor) -> Result<Anchor, ManageError> {
    let finite = |values: &[f64]| values.iter().all(|value| value.is_finite());
    let fraction = |value: f64| value.clamp(0.0, 1.0);
    match anchor {
        Anchor::Point { x, y } if finite(&[x, y]) => Ok(Anchor::Point { x, y }),
        Anchor::Node { node, fx, fy, x, y }
            if finite(&[fx, fy, x, y]) && !node.trim().is_empty() =>
        {
            Ok(Anchor::Node {
                node: node_key(node.trim()).to_owned(),
                fx: fraction(fx),
                fy: fraction(fy),
                x,
                y,
            })
        }
        Anchor::Connection {
            system,
            connection,
            x,
            y,
        } if finite(&[x, y]) && !system.trim().is_empty() && !connection.trim().is_empty() => {
            Ok(Anchor::Connection {
                system: system.trim().to_owned(),
                connection: connection.trim().to_owned(),
                x,
                y,
            })
        }
        _ => Err(ManageError::Invalid(
            "an anchor needs finite coordinates and, for a node or connection, its name".to_owned(),
        )),
    }
}

/// A thread that is not there, or not in this project.
fn no_thread(project: &ProjectAddress, id: i64) -> ManageError {
    ManageError::Missing(format!("`{project}` has no thread {id}"))
}

/// A comment that is not there, or not in this project.
fn no_comment(project: &ProjectAddress, id: i64) -> ManageError {
    ManageError::Missing(format!("`{project}` has no comment {id}"))
}

/// What a mutation of a thread records besides its own rows: the event, and
/// who it notifies. [`DatabaseStore::commit_change`] writes both in the mutation's
/// transaction, so none can leave either out.
struct Change {
    /// The thread the mutation touched, which is read back afterwards.
    thread: i64,
    /// What happened, not yet tied to its project.
    event: Event,
    /// Who the event notifies, and why.
    recipients: Vec<(i64, Reason)>,
}

impl DatabaseStore {
    /// The project at `project` when `viewer` may do `action` on it, with
    /// their role.
    async fn thread_project(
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

    /// The project at `project` and the account behind `holder`, when they
    /// may comment there: signed in, and able to read it.
    async fn commenting<'h>(
        &self,
        project: &ProjectAddress,
        holder: &'h Holder,
    ) -> Result<(ProjectRow, Role, &'h Actor), ManageError> {
        let Some(actor) = holder.actor.as_ref() else {
            return Err(ManageError::Forbidden("sign in to comment".to_owned()));
        };
        let (row, context, role) = self
            .authorized(project, Some(actor), Action::Read)
            .await
            .map_err(|denied: Denied| denied.manage(project))?;
        // Anyone may read a public project, but only people who signed in
        // may discuss it: a guest needs a role of their own there.
        let own_role = context.role(row.id, &row.namespace, Visibility::Private);
        if row.visibility() == Visibility::Public && own_role.is_none() {
            let guest = self
                .accounts
                .user(actor.user_id)
                .await
                .map_err(account_io)
                .map_err(ManageError::from)?
                .is_none_or(|user| user.is_guest);
            if guest {
                return Err(ManageError::Forbidden("sign in to comment".to_owned()));
            }
        }
        Ok((row, role, actor))
    }

    /// The comments of the threads `ids`, oldest first, by thread.
    async fn comments_of(&self, ids: &[i64]) -> Result<BTreeMap<i64, Vec<Comment>>, sqlx::Error> {
        let ids = Value::from(ids.to_vec()).to_string();
        let rows = sqlx::query_as!(
            CommentRow,
            r#"SELECT c.id AS "id!", c.thread_id, c.body, c.created_at, c.edited_at, c.deleted_at,
                      u.handle AS "handle?", u.display_name AS "display_name?"
               FROM comments c LEFT JOIN users u ON u.id = c.author_id
               WHERE c.thread_id IN (SELECT value FROM json_each(?))
               ORDER BY c.id"#,
            ids,
        )
        .fetch_all(&self.pool)
        .await?;
        let mut by_thread: BTreeMap<i64, Vec<Comment>> = BTreeMap::new();
        for row in rows {
            by_thread.entry(row.thread_id).or_default().push(row.into());
        }
        Ok(by_thread)
    }

    /// The threads of the project with row id `project_id`, with their
    /// comments, oldest first: only thread `only` when it is given.
    async fn load_threads(
        &self,
        project_id: i64,
        only: Option<i64>,
    ) -> Result<Vec<Thread>, sqlx::Error> {
        let rows = sqlx::query_as!(
            ThreadRow,
            r#"SELECT t.id AS "id!", t.view, t.anchor, t.x, t.y, t.node, t.fx, t.fy, t.system, t.connection,
                      t.outdated AS "outdated: bool", t.revision, t.created_at, t.resolved_at,
                      u.handle AS "handle?", u.display_name AS "display_name?",
                      r.handle AS "resolver_handle?", r.display_name AS "resolver_name?"
               FROM threads t
               LEFT JOIN users u ON u.id = t.author_id
               LEFT JOIN users r ON r.id = t.resolved_by
               WHERE t.project_id = ?1 AND (?2 IS NULL OR t.id = ?2)
               ORDER BY t.id"#,
            project_id,
            only,
        )
        .fetch_all(&self.pool)
        .await?;
        let ids: Vec<i64> = rows.iter().map(|row| row.id).collect();
        let mut comments = self.comments_of(&ids).await?;
        Ok(rows
            .into_iter()
            .map(|row| {
                let own = comments.remove(&row.id).unwrap_or_default();
                row.into_thread(own)
            })
            .collect())
    }

    /// The thread `id` of the project at `project`, whose row id is
    /// `project_id`; a missing thread is an error.
    async fn thread_in(
        &self,
        project: &ProjectAddress,
        project_id: i64,
        id: i64,
    ) -> Result<Thread, ManageError> {
        self.load_threads(project_id, Some(id))
            .await
            .map_err(io)?
            .pop()
            .ok_or_else(|| no_thread(project, id))
    }

    /// Runs one mutation of a project's threads: `write` changes the rows
    /// in a transaction and says what it did, the event and its
    /// notifications are recorded in that same transaction, and the thread
    /// it touched is read back after the commit.
    async fn commit_change(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        project_id: i64,
        write: impl AsyncFnOnce(&mut SqliteConnection) -> Result<Change, ManageError>,
    ) -> Result<Thread, ManageError> {
        let mut tx = self.pool.begin().await.map_err(io)?;
        let change = write(&mut tx).await?;
        let event = change.event.project(project_id, project);
        let event_id = events::record(&mut tx, &Origin::of(holder), event)
            .await
            .map_err(io)?;
        for (user, reason) in &change.recipients {
            notify(&mut tx, *user, *reason, event_id)
                .await
                .map_err(io)?;
        }
        tx.commit().await.map_err(io)?;
        self.inboxes
            .changed(change.recipients.iter().map(|(user, _)| *user));
        self.thread_in(project, project_id, change.thread).await
    }

    /// See [`crate::store::Store::threads`].
    pub(super) async fn list_threads(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Vec<Thread>, ManageError> {
        let (row, _) = self.thread_project(project, viewer, Action::Read).await?;
        Ok(self.load_threads(row.id, None).await.map_err(io)?)
    }

    /// See [`crate::store::Store::cursors`].
    pub(super) async fn thread_cursors(
        &self,
        project: &ProjectAddress,
        viewer: Option<&Actor>,
    ) -> Result<Cursors, ManageError> {
        let (row, _) = self.thread_project(project, viewer, Action::Read).await?;
        let cursors = sqlx::query!(
            r#"SELECT COALESCE(MAX(CASE WHEN kind LIKE 'thread.%' OR kind LIKE 'comment.%' THEN id END), 0) AS "threads!: i64",
                      COALESCE(MAX(id), 0) AS "activity!: i64"
               FROM events WHERE project_id = ?"#,
            row.id,
        )
        .fetch_one(&self.pool)
        .await
        .map_err(io)?;
        Ok(Cursors {
            threads: cursors.threads,
            activity: cursors.activity,
        })
    }

    /// See [`crate::store::Store::create_thread`].
    pub(super) async fn start_thread(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: NewThread,
    ) -> Result<Thread, ManageError> {
        let body = checked_body(&thread.body)?;
        let anchor = checked_anchor(thread.anchor)?;
        let view = thread.view.trim().to_owned();
        if view.is_empty() {
            return Err(ManageError::Invalid(
                "a thread needs the view it is on".to_owned(),
            ));
        }
        let _writing = self.writer.lock().await;
        let (row, _, actor) = self.commenting(project, holder).await?;
        let recipients = self.recipients(&row, None, actor.user_id, &body).await?;
        let now = now();
        let columns = anchor.columns();
        self.commit_change(project, holder, row.id, async |tx| {
            let thread_id = sqlx::query_scalar!(
                "INSERT INTO threads (project_id, view, anchor, x, y, node, fx, fy, system, connection,
                                      revision, author_id, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id AS \"id!\"",
                row.id,
                view,
                columns.kind,
                columns.x,
                columns.y,
                columns.node,
                columns.fx,
                columns.fy,
                columns.system,
                columns.connection,
                row.head_revision,
                actor.user_id,
                now,
            )
            .fetch_one(&mut *tx)
            .await
            .map_err(io)?;
            let comment_id = insert_comment(tx, thread_id, actor.user_id, &body, &now)
                .await
                .map_err(io)?;
            let event = Event::new(Kind::ThreadCreated)
                .with("thread", thread_id)
                .with("comment", comment_id)
                .with("view", view.as_str())
                .with("excerpt", excerpt(&body));
            Ok(Change {
                thread: thread_id,
                event,
                recipients,
            })
        })
        .await
    }

    /// See [`crate::store::Store::reply_to_thread`].
    pub(super) async fn add_reply(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        body: &str,
    ) -> Result<Thread, ManageError> {
        let body = checked_body(body)?;
        let _writing = self.writer.lock().await;
        let (row, _, actor) = self.commenting(project, holder).await?;
        let existing = self.thread_in(project, row.id, thread).await?;
        let recipients = self
            .recipients(&row, Some(thread), actor.user_id, &body)
            .await?;
        let now = now();
        self.commit_change(project, holder, row.id, async |tx| {
            let comment_id = insert_comment(tx, thread, actor.user_id, &body, &now)
                .await
                .map_err(io)?;
            let event = Event::new(Kind::CommentCreated)
                .with("thread", thread)
                .with("comment", comment_id)
                .with("view", existing.view.as_str())
                .with("excerpt", excerpt(&body));
            Ok(Change {
                thread,
                event,
                recipients,
            })
        })
        .await
    }

    /// See [`crate::store::Store::move_thread`].
    pub(super) async fn set_anchor(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        anchor: Anchor,
    ) -> Result<Thread, ManageError> {
        let anchor = checked_anchor(anchor)?;
        if matches!(anchor, Anchor::Connection { .. }) {
            return Err(ManageError::Invalid(
                "drop a thread on a node or a point".to_owned(),
            ));
        }
        let _writing = self.writer.lock().await;
        let (row, _, actor) = self.commenting(project, holder).await?;
        let columns = anchor.columns();
        self.commit_change(project, holder, row.id, async |tx| {
            let view = sqlx::query_scalar!(
                "UPDATE threads SET anchor = ?, x = ?, y = ?, node = ?, fx = ?, fy = ?,
                                    system = NULL, connection = NULL, outdated = 0
                 WHERE project_id = ? AND id = ? AND author_id = ? RETURNING view",
                columns.kind,
                columns.x,
                columns.y,
                columns.node,
                columns.fx,
                columns.fy,
                row.id,
                thread,
                actor.user_id,
            )
            .fetch_optional(&mut *tx)
            .await
            .map_err(io)?
            .ok_or_else(|| {
                ManageError::Forbidden("only its author can move a thread".to_owned())
            })?;
            let event = Event::new(Kind::ThreadMoved)
                .with("thread", thread)
                .with("view", view.as_str());
            Ok(Change {
                thread,
                event,
                recipients: Vec::new(),
            })
        })
        .await
    }

    /// See [`crate::store::Store::resolve_thread`].
    pub(super) async fn set_resolved(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        thread: i64,
        resolved: bool,
    ) -> Result<Thread, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, _, actor) = self.commenting(project, holder).await?;
        let existing = self.thread_in(project, row.id, thread).await?;
        if existing.resolved_at.is_some() == resolved {
            return Ok(existing);
        }
        let (at, by, kind) = if resolved {
            (Some(now()), Some(actor.user_id), Kind::ThreadResolved)
        } else {
            (None, None, Kind::ThreadReopened)
        };
        self.commit_change(project, holder, row.id, async |tx| {
            sqlx::query!(
                "UPDATE threads SET resolved_at = ?, resolved_by = ? WHERE id = ?",
                at,
                by,
                thread,
            )
            .execute(&mut *tx)
            .await
            .map_err(io)?;
            let event = Event::new(kind)
                .with("thread", thread)
                .with("view", existing.view.as_str());
            Ok(Change {
                thread,
                event,
                recipients: Vec::new(),
            })
        })
        .await
    }

    /// The thread and author of comment `comment` in the project with row
    /// id `project_id`, and whether it is deleted.
    async fn comment_owner(
        &self,
        project_id: i64,
        comment: i64,
    ) -> Result<Option<(i64, Option<i64>, String, bool)>, sqlx::Error> {
        let row = sqlx::query!(
            r#"SELECT c.thread_id, c.author_id, c.body, c.deleted_at IS NOT NULL AS "deleted!: bool"
               FROM comments c JOIN threads t ON t.id = c.thread_id
               WHERE c.id = ? AND t.project_id = ?"#,
            comment,
            project_id,
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|row| (row.thread_id, row.author_id, row.body, row.deleted)))
    }

    /// See [`crate::store::Store::edit_comment`].
    pub(super) async fn change_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
        body: &str,
    ) -> Result<Thread, ManageError> {
        let body = checked_body(body)?;
        let _writing = self.writer.lock().await;
        let (row, _, actor) = self.commenting(project, holder).await?;
        let (thread, author, previous, deleted) = self
            .comment_owner(row.id, comment)
            .await
            .map_err(io)?
            .filter(|(_, _, _, deleted)| !deleted)
            .ok_or_else(|| no_comment(project, comment))?;
        debug_assert!(!deleted);
        if author != Some(actor.user_id) {
            return Err(ManageError::Forbidden(
                "only its author can change a comment".to_owned(),
            ));
        }
        if previous == body {
            return self.thread_in(project, row.id, thread).await;
        }
        let now = now();
        self.commit_change(project, holder, row.id, async |tx| {
            sqlx::query!(
                "UPDATE comments SET body = ?, edited_at = ? WHERE id = ?",
                body,
                now,
                comment,
            )
            .execute(&mut *tx)
            .await
            .map_err(io)?;
            let event = Event::new(Kind::CommentEdited)
                .with("thread", thread)
                .with("comment", comment)
                .with("excerpt", excerpt(&body));
            Ok(Change {
                thread,
                event,
                recipients: Vec::new(),
            })
        })
        .await
    }

    /// See [`crate::store::Store::delete_comment`].
    pub(super) async fn remove_comment(
        &self,
        project: &ProjectAddress,
        holder: &Holder,
        comment: i64,
    ) -> Result<Thread, ManageError> {
        let _writing = self.writer.lock().await;
        let (row, role, _) = self.commenting(project, holder).await?;
        let (thread, ..) = self
            .comment_owner(row.id, comment)
            .await
            .map_err(io)?
            .filter(|(_, _, _, deleted)| !deleted)
            .ok_or_else(|| no_comment(project, comment))?;
        if role != Role::Owner {
            return Err(ManageError::Forbidden(
                "only the project's owners can delete a comment".to_owned(),
            ));
        }
        let now = now();
        self.commit_change(project, holder, row.id, async |tx| {
            sqlx::query!(
                "UPDATE comments SET body = '', deleted_at = ? WHERE id = ?",
                now,
                comment,
            )
            .execute(&mut *tx)
            .await
            .map_err(io)?;
            // The text must not survive in the activity feed or the inboxes:
            // drop it from every event that quotes this comment.
            super::activity::unlock_events(tx).await.map_err(io)?;
            sqlx::query(
                "UPDATE events SET payload = json_remove(payload, '$.excerpt', '$.previous')
                 WHERE project_id = ? AND json_extract(payload, '$.comment') = ?",
            )
            .bind(row.id)
            .bind(comment)
            .execute(&mut *tx)
            .await
            .map_err(io)?;
            super::activity::lock_events(tx).await.map_err(io)?;
            // Carries no text, so the feed never shows what was removed.
            let event = Event::new(Kind::CommentDeleted)
                .with("thread", thread)
                .with("comment", comment);
            Ok(Change {
                thread,
                event,
                recipients: Vec::new(),
            })
        })
        .await
    }

    /// Who a new comment by `author` notifies, and why: everyone it
    /// @mentions (a group's every member) who can read the project, then
    /// everyone else who took part in `thread`. Never the author. Read
    /// before the comment's transaction opens.
    async fn recipients(
        &self,
        row: &ProjectRow,
        thread: Option<i64>,
        author: i64,
        body: &str,
    ) -> Result<Vec<(i64, Reason)>, ManageError> {
        let handles = Value::from(mentions(body)).to_string();
        let mentioned = sqlx::query_scalar!(
            r#"SELECT u.id AS "id!" FROM users u
               WHERE u.deactivated_at IS NULL AND u.handle IN (SELECT value FROM json_each(?1))
               UNION
               SELECT m.user_id AS "id!" FROM group_members m JOIN groups g ON g.id = m.group_id
               JOIN users u ON u.id = m.user_id
               WHERE u.deactivated_at IS NULL AND g.handle IN (SELECT value FROM json_each(?1))"#,
            handles,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        let thread = thread.unwrap_or(0);
        let taking_part = sqlx::query_scalar!(
            r#"SELECT DISTINCT author_id AS "id!" FROM comments
               WHERE thread_id = ? AND author_id IS NOT NULL AND deleted_at IS NULL"#,
            thread,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        let mut done = BTreeSet::from([author]);
        let mut candidates = Vec::new();
        for (reason, people) in [(Reason::Mention, mentioned), (Reason::Reply, taking_part)] {
            for user in people {
                if done.insert(user) {
                    candidates.push((user, reason));
                }
            }
        }
        // One read of everyone's access, not one per candidate.
        let ids: Vec<i64> = candidates.iter().map(|(user, _)| *user).collect();
        let contexts = self
            .accounts
            .access_contexts(&ids)
            .await
            .map_err(account_io)?;
        Ok(candidates
            .into_iter()
            .filter(|(user, _)| {
                contexts
                    .get(user)
                    .is_some_and(|context| row.role(context).is_some())
            })
            .collect())
    }

    /// See [`crate::store::Store::inbox`].
    pub(super) async fn read_inbox(&self, actor: &Actor, page: Page) -> Result<Inbox, ManageError> {
        let below = page.below();
        let count = page.count();
        let rows = sqlx::query!(
            r#"SELECT n.id AS "id!", n.reason, n.read_at IS NOT NULL AS "read!: bool",
                      e.id AS "event_id!", e.at, e.kind, u.handle AS "handle?", u.display_name AS "display_name?",
                      e.via, e.agent AS "agent: bool", e.client, e.project, e.revision, e.payload
               FROM notifications n
               JOIN events e ON e.id = n.event_id
               LEFT JOIN users u ON u.id = e.actor_id
               WHERE n.user_id = ? AND n.id < ?
               ORDER BY n.id DESC LIMIT ?"#,
            actor.user_id,
            below,
            count,
        )
        .fetch_all(&self.pool)
        .await
        .map_err(io)?;
        let unread = self.count_unread(actor.user_id).await?;
        let full = i64::try_from(rows.len()).unwrap_or(i64::MAX) >= count;
        let notifications: Vec<Notification> = rows
            .into_iter()
            .map(|row| Notification {
                id: row.id,
                reason: Reason::parse(&row.reason).unwrap_or(Reason::Mention),
                read: row.read,
                event: EventRecord {
                    id: row.event_id,
                    at: row.at,
                    kind: row.kind,
                    actor: actor_of(row.handle, row.display_name),
                    via: row.via,
                    agent: row.agent,
                    client: row.client,
                    token: None,
                    project: row.project,
                    group: None,
                    revision: row.revision,
                    hold: None,
                    model: None,
                    payload: serde_json::from_str(&row.payload).unwrap_or_default(),
                },
            })
            .collect();
        let next = if full {
            notifications.last().map(|last| last.id)
        } else {
            None
        };
        Ok(Inbox {
            notifications,
            unread,
            next,
        })
    }

    /// See [`crate::store::Store::mark_read`].
    pub(super) async fn mark_inbox_read(
        &self,
        actor: &Actor,
        ids: Option<Vec<i64>>,
    ) -> Result<i64, ManageError> {
        let now = now();
        match ids {
            None => {
                sqlx::query!(
                    "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
                    now,
                    actor.user_id,
                )
                .execute(&self.pool)
                .await
                .map_err(io)?;
            }
            Some(ids) => {
                let ids = Value::from(ids).to_string();
                sqlx::query!(
                    "UPDATE notifications SET read_at = ?
                     WHERE user_id = ? AND read_at IS NULL AND id IN (SELECT value FROM json_each(?))",
                    now,
                    actor.user_id,
                    ids,
                )
                .execute(&self.pool)
                .await
                .map_err(io)?;
            }
        }
        self.inboxes.changed([actor.user_id]);
        self.count_unread(actor.user_id).await
    }

    /// How many of `user`'s notifications are unread.
    pub(super) async fn count_unread(&self, user: i64) -> Result<i64, ManageError> {
        sqlx::query_scalar!(
            r#"SELECT COUNT(*) AS "count!: i64" FROM notifications WHERE user_id = ? AND read_at IS NULL"#,
            user,
        )
        .fetch_one(&self.pool)
        .await
        .map_err(io)
        .map_err(ManageError::from)
    }
}

/// Appends a comment to thread `thread`, returning its id.
async fn insert_comment(
    tx: &mut SqliteConnection,
    thread: i64,
    author: i64,
    body: &str,
    now: &str,
) -> Result<i64, sqlx::Error> {
    sqlx::query_scalar!(
        "INSERT INTO comments (thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?) RETURNING id AS \"id!\"",
        thread,
        author,
        body,
        now,
    )
    .fetch_one(tx)
    .await
}

/// Puts event `event` in `user`'s inbox for `reason`, and hands it to
/// [`send_email`] when they have an address.
pub(super) async fn notify(
    tx: &mut SqliteConnection,
    user: i64,
    reason: Reason,
    event: i64,
) -> Result<(), sqlx::Error> {
    let now = now();
    let reason_name = reason.as_str();
    let inserted = sqlx::query!(
        "INSERT OR IGNORE INTO notifications (user_id, reason, event_id, created_at) VALUES (?, ?, ?, ?)",
        user,
        reason_name,
        event,
        now,
    )
    .execute(&mut *tx)
    .await?;
    if inserted.rows_affected() == 0 {
        return Ok(());
    }
    let email = sqlx::query_scalar!("SELECT email FROM users WHERE id = ?", user)
        .fetch_optional(&mut *tx)
        .await?
        .flatten();
    if let Some(email) = email {
        let subject = match reason {
            Reason::Mention => "You were mentioned in Rhizome",
            Reason::Reply => "New reply in a Rhizome thread",
            Reason::Member => "You have a new role in Rhizome",
        };
        send_email(&email, subject, "Open Rhizome to read it.");
    }
    Ok(())
}

/// Moves the threads of the project with row id `project_id` along with a
/// save: view files it moved (`details.moved`), renames it made
/// (`details.renames`), then marks every thread whose view, node or
/// connection the saved `tree` no longer has as outdated (and clears that
/// mark when it is back), keeping each node pin's position current.
pub(super) async fn follow_save(
    tx: &mut SqliteConnection,
    project_id: i64,
    details: &Map<String, Value>,
    tree: &Tree,
) -> Result<(), sqlx::Error> {
    let any = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM threads WHERE project_id = ?) AS "any!: bool""#,
        project_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if !any {
        return Ok(());
    }
    follow_moves(tx, project_id, details).await?;
    follow_renames(tx, project_id, details).await?;
    check_anchors(tx, project_id, tree).await
}

/// Re-labels threads on view files the save moved.
async fn follow_moves(
    tx: &mut SqliteConnection,
    project_id: i64,
    details: &Map<String, Value>,
) -> Result<(), sqlx::Error> {
    let Some(Value::Object(moved)) = details.get("moved") else {
        return Ok(());
    };
    for (from, to) in moved {
        let (Some(from), Some(to)) = (view_label(from), to.as_str().and_then(view_label)) else {
            continue;
        };
        if from == to {
            continue;
        }
        sqlx::query!(
            "UPDATE threads SET view = ? WHERE project_id = ? AND view = ?",
            to,
            project_id,
            from,
        )
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

/// Re-keys node and connection anchors the save's renames changed.
async fn follow_renames(
    tx: &mut SqliteConnection,
    project_id: i64,
    details: &Map<String, Value>,
) -> Result<(), sqlx::Error> {
    let Some(renames) = details.get("renames") else {
        return Ok(());
    };
    let renames: Vec<rhizome_core::RenameEffect> =
        serde_json::from_value(renames.clone()).unwrap_or_default();
    for rename in renames {
        match rename {
            rhizome_core::RenameEffect::Node { from, to } => {
                let (from, to) = (node_key(&from), node_key(&to));
                sqlx::query!(
                    "UPDATE threads SET node = ? WHERE project_id = ? AND node = ?",
                    to,
                    project_id,
                    from,
                )
                .execute(&mut *tx)
                .await?;
            }
            rhizome_core::RenameEffect::System { from, to } => {
                sqlx::query!(
                    "UPDATE threads SET system = ? WHERE project_id = ? AND system = ?",
                    to,
                    project_id,
                    from,
                )
                .execute(&mut *tx)
                .await?;
            }
            rhizome_core::RenameEffect::Connection { system, from, to } => {
                sqlx::query!(
                    "UPDATE threads SET connection = ? WHERE project_id = ? AND system = ? AND connection = ?",
                    to,
                    project_id,
                    system,
                    from,
                )
                .execute(&mut *tx)
                .await?;
            }
            _ => {}
        }
    }
    Ok(())
}

/// A thread's anchor as [`check_anchors`] reads it.
struct AnchorRow {
    /// The thread's id.
    id: i64,
    /// Its view's label.
    view: String,
    /// `point`, `node` or `connection`.
    anchor: String,
    /// The pin's position.
    x: f64,
    /// See `x`.
    y: f64,
    /// A node anchor's key.
    node: Option<String>,
    /// A node anchor's fractions.
    fx: Option<f64>,
    /// See `fx`.
    fy: Option<f64>,
    /// A connection anchor's system.
    system: Option<String>,
    /// A connection anchor's label.
    connection: Option<String>,
    /// Whether it is marked outdated now.
    outdated: bool,
}

impl AnchorRow {
    /// The anchor the row stores.
    fn anchor(&self) -> Anchor {
        Anchor::from_columns(AnchorColumns {
            kind: self.anchor.clone(),
            x: self.x,
            y: self.y,
            node: self.node.clone(),
            fx: self.fx,
            fy: self.fy,
            system: self.system.clone(),
            connection: self.connection.clone(),
        })
    }
}

/// The connections each system of `tree`'s model has, by system label; empty
/// when the model does not compile.
fn connections_of(tree: &Tree) -> BTreeMap<String, BTreeSet<String>> {
    let sources: Vec<rhizome_core::Source> = tree
        .iter()
        .filter_map(|(path, content)| {
            let content = content.as_ref()?;
            rhizome_core::is_project_source(std::path::Path::new(path)).then(|| {
                rhizome_core::Source {
                    filename: path.clone(),
                    content: content.clone(),
                }
            })
        })
        .collect();
    let Some(model) = rhizome_core::compile(&sources).model else {
        return BTreeMap::new();
    };
    model
        .systems
        .iter()
        .map(|system| {
            let labels = system
                .connections
                .iter()
                .filter_map(|id| model.connections.get(id.0).map(|conn| conn.label.clone()))
                .collect();
            (system.label.clone(), labels)
        })
        .collect()
}

/// Marks threads whose anchor `tree` no longer has as outdated, clears the
/// mark of those whose anchor is back, and moves node pins with their node.
async fn check_anchors(
    tx: &mut SqliteConnection,
    project_id: i64,
    tree: &Tree,
) -> Result<(), sqlx::Error> {
    let rows = sqlx::query_as!(
        AnchorRow,
        r#"SELECT id AS "id!", view, anchor, x, y, node, fx, fy, system, connection, outdated AS "outdated: bool"
           FROM threads WHERE project_id = ?"#,
        project_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    let wanted: BTreeSet<&str> = rows.iter().map(|row| row.view.as_str()).collect();
    let mut views = BTreeMap::new();
    for (path, content) in tree {
        let (Some(label), Some(content)) = (view_label(path), content.as_ref()) else {
            continue;
        };
        if !wanted.contains(label) {
            continue;
        }
        if let Ok(parsed) = rhizome_core::parse_views(content) {
            for view in parsed {
                views.insert(view.label.clone(), view);
            }
        }
    }
    let connections = if rows.iter().any(|row| row.anchor == "connection") {
        connections_of(tree)
    } else {
        BTreeMap::new()
    };
    for row in rows {
        let view = views.get(&row.view);
        let mut position = None;
        let present = match (row.anchor(), view) {
            (_, None) => false,
            (Anchor::Node { node, fx, fy, .. }, Some(view)) => {
                let key = node_key(&node);
                let found = view.nodes.iter().find(|n| node_key(&n.component) == key);
                if let Some(found) = found {
                    let width = found.width.unwrap_or(DEFAULT_NODE_SIZE);
                    let height = found.height.unwrap_or(DEFAULT_NODE_SIZE);
                    position = Some((fx.mul_add(width, found.x), fy.mul_add(height, found.y)));
                }
                found.is_some()
            }
            (
                Anchor::Connection {
                    system, connection, ..
                },
                Some(view),
            ) => {
                view.system == system
                    && connections
                        .get(&system)
                        .is_some_and(|labels| labels.contains(&connection))
            }
            _ => true,
        };
        let outdated = !present;
        if let Some((x, y)) = position {
            sqlx::query!(
                "UPDATE threads SET x = ?, y = ?, outdated = 0 WHERE id = ?",
                x,
                y,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
        } else if outdated != row.outdated {
            sqlx::query!(
                "UPDATE threads SET outdated = ? WHERE id = ?",
                outdated,
                row.id,
            )
            .execute(&mut *tx)
            .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::{Map, json};

    use super::super::tests::{
        DEMO_MODEL, DEMO_VIEW, agent, at, crew_owned_by_alice, dir, drone, file, grant, make,
        project_kinds, store, store_with_drone, tab, user, version_now,
    };
    use super::*;
    use crate::store::Store;

    // The same cases are asserted in `web/src/threads/threads.test.ts`.
    #[test]
    fn node_key_strips_the_leading_slash() {
        for (key, expected) in [
            ("/quadcopter/drone", "quadcopter/drone"),
            ("quadcopter/drone", "quadcopter/drone"),
            ("//drone", "drone"),
            ("", ""),
        ] {
            assert_eq!(node_key(key), expected);
        }
    }

    // The same cases are asserted in `web/src/threads/threads.test.ts`.
    #[test]
    fn view_labels_name_the_view_file() {
        assert_eq!(view_label("views/drone.hcl"), Some("drone"));
        assert_eq!(view_label("views/more/power.hcl"), Some("power"));
        assert_eq!(view_label("model.hcl"), None);
    }

    /// A thread on `alice/drone`'s view `main` at a point.
    fn on_main(body: &str) -> NewThread {
        NewThread {
            view: "main".to_owned(),
            anchor: Anchor::Point { x: 10.0, y: 20.0 },
            body: body.to_owned(),
        }
    }

    /// The reasons in `name`'s inbox, newest first, and how many are unread.
    async fn inbox_of(store: &DatabaseStore, name: &str) -> (Vec<Reason>, i64) {
        let actor = tab(name).actor.unwrap();
        let inbox = store
            .inbox(
                &actor,
                Page {
                    before: None,
                    limit: 50,
                },
            )
            .await
            .unwrap();
        (
            inbox.notifications.iter().map(|n| n.reason).collect(),
            inbox.unread,
        )
    }

    #[tokio::test]
    async fn only_the_thread_author_can_reanchor_even_when_an_owner_asks() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        let started = store
            .create_thread(&drone(), &tab("bob"), on_main("Move me"))
            .await
            .unwrap();
        let node = Anchor::Node {
            node: "battery".to_owned(),
            fx: 0.25,
            fy: 0.75,
            x: 25.0,
            y: 75.0,
        };
        assert!(matches!(
            store
                .move_thread(&drone(), &tab("alice"), started.id, node.clone())
                .await,
            Err(ManageError::Forbidden(_))
        ));
        let moved = store
            .move_thread(&drone(), &tab("bob"), started.id, node.clone())
            .await
            .unwrap();
        assert_eq!(moved.anchor, node);
        let point = Anchor::Point { x: -15.0, y: 42.0 };
        let moved = store
            .move_thread(&drone(), &tab("bob"), started.id, point.clone())
            .await
            .unwrap();
        assert_eq!(moved.anchor, point);
        assert_eq!(moved.comments, started.comments);
        assert_eq!(moved.revision, started.revision);
        assert!(!moved.outdated);
    }

    /// The project's activity feed as the text a reader gets.
    async fn feed_text(store: &DatabaseStore, viewer: &str) -> String {
        let feed = store
            .activity(
                &drone(),
                Some(&tab(viewer).actor.unwrap()),
                Page {
                    before: None,
                    limit: 100,
                },
            )
            .await
            .unwrap();
        serde_json::to_string(&feed).unwrap()
    }

    #[tokio::test]
    async fn edited_and_deleted_comment_text_never_reaches_the_feed() {
        let store = store_with_drone().await;
        make(&store, &drone(), Visibility::Public).await;
        let started = store
            .create_thread(&drone(), &tab("bob"), on_main("old secret text"))
            .await
            .unwrap();
        let first = started.comments[0].id;
        store
            .edit_comment(&drone(), &tab("bob"), first, "newer secret text".to_owned())
            .await
            .unwrap();
        // The edit event carries no old text.
        assert!(!feed_text(&store, "bob").await.contains("previous"));
        store
            .delete_comment(&drone(), &tab("alice"), first)
            .await
            .unwrap();
        let after = feed_text(&store, "bob").await;
        assert!(!after.contains("secret text"), "{after}");
        assert!(after.contains("comment.deleted"));
    }

    #[tokio::test]
    async fn owners_and_admins_delete_feed_entries_without_leaving_their_text() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        let started = store
            .create_thread(&drone(), &tab("bob"), on_main("hello feed"))
            .await
            .unwrap();
        let entry = sqlx::query_scalar::<_, i64>(
            "SELECT id FROM events WHERE kind = 'thread.created' AND project_id IS NOT NULL",
        )
        .fetch_one(&store.pool)
        .await
        .unwrap();
        assert_eq!(started.comments.len(), 1);
        // A viewer cannot; neither can a save be deleted.
        assert!(matches!(
            store
                .delete_activity_event(&drone(), &tab("bob"), entry)
                .await,
            Err(ManageError::Forbidden(_))
        ));
        let save = sqlx::query_scalar::<_, i64>(
            "SELECT id FROM events WHERE kind IN ('project.saved', 'project.created') LIMIT 1",
        )
        .fetch_one(&store.pool)
        .await
        .unwrap();
        assert!(matches!(
            store
                .delete_activity_event(&drone(), &tab("alice"), save)
                .await,
            Err(ManageError::Invalid(_))
        ));
        // Instance admins are owners everywhere.
        store
            .delete_activity_event(&drone(), &tab("carol"), entry)
            .await
            .unwrap();
        assert!(matches!(
            store
                .delete_activity_event(&drone(), &tab("alice"), entry)
                .await,
            Err(ManageError::Missing(_))
        ));
        let feed = feed_text(&store, "alice").await;
        assert!(!feed.contains("hello feed"));
        assert!(feed.contains("admin.event_deleted"));
        // It says what kind of entry went, not what it said.
        assert!(feed.contains("thread.created"));
        let (_, unread) = inbox_of(&store, "alice").await;
        assert_eq!(unread, 0);
    }

    #[tokio::test]
    async fn purging_a_project_empties_its_notifications() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        store
            .create_thread(&drone(), &tab("alice"), on_main("@bob look"))
            .await
            .unwrap();
        store.delete_project(&drone(), &tab("alice")).await.unwrap();
        let id = user(&store, "bob").await.id;
        let watched = Store::inboxes(&store).unwrap().watch(id);
        let alice = tab("alice").actor;
        store.purge_project(&drone(), alice.as_ref()).await.unwrap();
        assert!(watched.has_changed().unwrap());
        assert_eq!(inbox_of(&store, "bob").await, (vec![], 0));
        let stored: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications")
            .fetch_one(&store.pool)
            .await
            .unwrap();
        assert_eq!(stored, 0);
    }

    #[tokio::test]
    async fn threads_are_started_replied_to_resolved_and_edited() {
        let store = store_with_drone().await;
        grant(&store, &drone(), "bob", Role::Viewer).await;
        let started = store
            .create_thread(&drone(), &tab("alice"), on_main("Is this **right**?"))
            .await
            .unwrap();
        assert_eq!(started.view, "main");
        assert_eq!(started.revision, 1);
        assert_eq!(started.anchor, Anchor::Point { x: 10.0, y: 20.0 });
        assert_eq!(started.comments.len(), 1);

        // Viewers comment; nobody needs the lock.
        let replied = store
            .reply_to_thread(
                &drone(),
                &tab("bob"),
                started.id,
                " Looks fine \n".to_owned(),
            )
            .await
            .unwrap();
        assert_eq!(replied.comments[1].body.as_deref(), Some("Looks fine"));
        let resolved = store
            .resolve_thread(&drone(), &tab("bob"), started.id, true)
            .await
            .unwrap();
        assert_eq!(resolved.resolved_by.unwrap().handle, "bob");
        let reopened = store
            .resolve_thread(&drone(), &tab("alice"), started.id, false)
            .await
            .unwrap();
        assert!(reopened.resolved_at.is_none());

        // Only its author changes a comment; only owners delete one.
        let first = started.comments[0].id;
        let reply = replied.comments[1].id;
        assert!(matches!(
            store
                .edit_comment(&drone(), &tab("bob"), first, "mine now".to_owned())
                .await,
            Err(ManageError::Forbidden(_))
        ));
        let edited = store
            .edit_comment(&drone(), &tab("alice"), first, "Is this right?".to_owned())
            .await
            .unwrap();
        assert!(edited.comments[0].edited_at.is_some());
        // Deleting is for owners: not even the author may.
        assert!(matches!(
            store.delete_comment(&drone(), &tab("bob"), reply).await,
            Err(ManageError::Forbidden(_))
        ));
        let deleted = store
            .delete_comment(&drone(), &tab("alice"), reply)
            .await
            .unwrap();
        assert_eq!(deleted.comments[1].body, None);
        assert!(deleted.comments[1].deleted_at.is_some());

        let listed = store
            .threads(&drone(), Some(&tab("bob").actor.unwrap()))
            .await
            .unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].comments.len(), 2);
        let kinds = project_kinds(&store, "alice/drone").await;
        for kind in [
            "thread.created",
            "comment.created",
            "thread.resolved",
            "thread.reopened",
            "comment.edited",
            "comment.deleted",
        ] {
            assert!(kinds.iter().any(|k| k == kind), "{kind} in {kinds:?}");
        }
        let cursors = store.cursors(&drone(), None).await.unwrap().unwrap();
        assert!(cursors.threads > 0 && cursors.activity >= cursors.threads);
    }

    #[tokio::test]
    async fn only_people_who_can_read_a_project_may_discuss_it() {
        let store = store_with_drone().await;
        let anonymous = Holder::new("visitor", "Visitor");
        assert!(matches!(
            store
                .create_thread(&drone(), &anonymous, on_main("hi"))
                .await,
            Err(ManageError::Forbidden(_))
        ));
        // Anyone reads a public project, but a guest may not discuss it.
        let guest = store.accounts.create_guest(None).await.unwrap();
        let guest = Holder {
            actor: Some(Actor {
                user_id: guest.id,
                handle: guest.handle,
                session_id: None,
                token_id: None,
                client: None,
            }),
            ..Holder::new("guest", "Guest")
        };
        assert!(matches!(
            store.create_thread(&drone(), &guest, on_main("hi")).await,
            Err(ManageError::Forbidden(_))
        ));
        store
            .create_thread(&drone(), &tab("bob"), on_main("hi"))
            .await
            .unwrap();
        make(&store, &drone(), Visibility::Private).await;
        assert!(matches!(
            store
                .create_thread(&drone(), &tab("bob"), on_main("hi"))
                .await,
            Err(ManageError::Unknown(_))
        ));
        assert!(matches!(
            store
                .create_thread(&drone(), &tab("alice"), on_main("  "))
                .await,
            Err(ManageError::Invalid(_))
        ));
        assert!(matches!(
            store
                .reply_to_thread(&drone(), &tab("alice"), 999, "hi".to_owned())
                .await,
            Err(ManageError::Missing(_))
        ));
    }

    #[tokio::test]
    async fn mentions_replies_and_new_roles_reach_the_inbox() {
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
        grant(&store, &drone(), "bob", Role::Viewer).await;
        assert_eq!(inbox_of(&store, "bob").await, (vec![Reason::Member], 1));

        // Each change wakes the people it reaches, and nobody else.
        let mut watched = Vec::new();
        for name in ["alice", "bob", "carol"] {
            let id = user(&store, name).await.id;
            watched.push(Store::inboxes(&store).unwrap().watch(id));
        }
        let mut woken = move || -> Vec<bool> {
            watched
                .iter_mut()
                .map(|inbox| {
                    let changed = inbox.has_changed().unwrap();
                    inbox.mark_unchanged();
                    changed
                })
                .collect()
        };
        assert_eq!(woken(), [false, false, false]);

        // carol is an admin, who reads every project; @nobody is no one.
        let thread = store
            .create_thread(
                &drone(),
                &tab("alice"),
                on_main("@carol and @crew, see this. @nobody @alice"),
            )
            .await
            .unwrap();
        assert_eq!(
            inbox_of(&store, "bob").await,
            (vec![Reason::Mention, Reason::Member], 2)
        );
        assert_eq!(inbox_of(&store, "carol").await, (vec![Reason::Mention], 1));
        assert_eq!(inbox_of(&store, "alice").await, (vec![], 0));
        assert_eq!(woken(), [false, true, true]);

        // A reply reaches everyone taking part, not its author.
        store
            .reply_to_thread(&drone(), &tab("bob"), thread.id, "On it".to_owned())
            .await
            .unwrap();
        assert_eq!(inbox_of(&store, "alice").await, (vec![Reason::Reply], 1));
        assert_eq!(woken(), [true, false, false]);
        store
            .reply_to_thread(&drone(), &tab("alice"), thread.id, "Thanks".to_owned())
            .await
            .unwrap();
        assert_eq!(inbox_of(&store, "bob").await.1, 3);

        let bob = tab("bob").actor.unwrap();
        let inbox = store
            .inbox(
                &bob,
                Page {
                    before: None,
                    limit: 1,
                },
            )
            .await
            .unwrap();
        assert_eq!(inbox.notifications[0].event.kind, "comment.created");
        assert_eq!(inbox.notifications[0].event.payload["excerpt"], "Thanks");
        let next = inbox.next.unwrap();
        assert_eq!(store.mark_read(&bob, Some(vec![next])).await.unwrap(), 2);
        assert_eq!(store.mark_read(&bob, None).await.unwrap(), 0);
        assert_eq!(woken(), [false, true, false]);
    }

    /// `alice/demo` with a thread on the router node and one on the
    /// ethernet connection of its view `main`; answers their ids.
    async fn demo_with_threads(store: &DatabaseStore) -> (i64, i64) {
        let demo = at("demo");
        store
            .write_project(
                &demo,
                &tab("alice"),
                None,
                vec![
                    file("main.hcl", DEMO_MODEL),
                    dir("views"),
                    file("views/main.hcl", DEMO_VIEW),
                ],
            )
            .await
            .unwrap();
        let _ = store.release_lock(&demo, &tab("alice")).await.unwrap();
        let on = |anchor: Anchor| NewThread {
            view: "main".to_owned(),
            anchor,
            body: "here".to_owned(),
        };
        let node = store
            .create_thread(
                &demo,
                &tab("alice"),
                on(Anchor::Node {
                    node: "/demo/router".to_owned(),
                    fx: 0.25,
                    fy: 2.0,
                    x: 0.0,
                    y: 0.0,
                }),
            )
            .await
            .unwrap();
        assert_eq!(
            node.anchor,
            Anchor::Node {
                node: "demo/router".to_owned(),
                fx: 0.25,
                fy: 1.0,
                x: 0.0,
                y: 0.0
            }
        );
        let wire = store
            .create_thread(
                &demo,
                &tab("alice"),
                on(Anchor::Connection {
                    system: "demo".to_owned(),
                    connection: "ethernet".to_owned(),
                    x: 5.0,
                    y: 5.0,
                }),
            )
            .await
            .unwrap();

        (node.id, wire.id)
    }

    #[tokio::test]
    async fn anchors_follow_renames_and_go_outdated_with_what_they_pin() {
        let store = store().await;
        let demo = at("demo");
        let (node_id, wire_id) = demo_with_threads(&store).await;
        // MCP renames move the anchors in the same save.
        for op in [
            rhizome_core::mutation::ModelOp::RenameComponent {
                path: "router".to_owned(),
                new_label: "gateway".to_owned(),
            },
            rhizome_core::mutation::ModelOp::RenameSystem {
                path: "demo".to_owned(),
                new_label: "lab".to_owned(),
            },
        ] {
            assert!(store.mutate(&demo, &agent(), op).await.unwrap().applied);
        }
        let _ = store.release_lock(&demo, &agent()).await.unwrap();
        let threads = store
            .threads(&demo, Some(&tab("alice").actor.unwrap()))
            .await
            .unwrap();
        let found = |id: i64| threads.iter().find(|t| t.id == id).unwrap().clone();
        let Anchor::Node {
            node: key, x, y, ..
        } = found(node_id).anchor
        else {
            panic!("a node anchor");
        };
        assert_eq!(key, "lab/router");
        // The router sits at 0, 0 with the default 100 × 100 size.
        assert_eq!((x, y), (25.0, 100.0));
        assert!(!found(node_id).outdated);
        let Anchor::Connection { system, .. } = found(wire_id).anchor else {
            panic!("a connection anchor");
        };
        assert_eq!(system, "lab");
        assert!(!found(wire_id).outdated);

        // A web save moving the view file carries the threads along; one
        // that drops the node leaves its thread outdated where it was.
        let model = store
            .read_file(&demo, None, "main.hcl", u64::MAX)
            .await
            .unwrap();
        let mut hints = Map::new();
        hints.insert(
            "moved".to_owned(),
            json!({ "views/main.hcl": "views/lan.hcl" }),
        );
        store
            .save_project(
                &demo,
                &tab("alice"),
                Some(version_now(&store, &demo).await),
                vec![
                    file("main.hcl", &model),
                    dir("views"),
                    file("views/lan.hcl", "view \"lan\" {\n  system = \"lab\"\n}\n"),
                ],
                hints,
                None,
            )
            .await
            .unwrap();
        let threads = store
            .threads(&demo, Some(&tab("alice").actor.unwrap()))
            .await
            .unwrap();
        assert!(threads.iter().all(|t| t.view == "lan"));
        let node = threads.iter().find(|t| t.id == node_id).unwrap();
        assert!(node.outdated);
        assert_eq!(node.anchor.position(), (25.0, 100.0));
        assert!(!threads.iter().find(|t| t.id == wire_id).unwrap().outdated);
    }
}
