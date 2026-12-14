-- Threads on views and notifications (proposal 0007, task 0007.7).
--
-- People discuss a system where they look at it: on a view. A thread belongs
-- to one view of a project (by the view's label, which is also its file
-- name) and is anchored to a point, a node or a connection of that view. It
-- holds comments: the first one opens it, the rest are replies, one level
-- deep. Threads live only here, never in view files.
--
-- Anchors follow renames in the same transaction as the save that renames.
-- A thread whose view, node or connection is gone keeps its last position
-- and is marked outdated.
--
-- Notifications are an inbox per account: a mention, a reply in a thread
-- you take part in, or being given a role on a project. Each points to the
-- event that caused it.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE threads (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    -- The view's label.
    view TEXT NOT NULL,
    anchor TEXT NOT NULL CHECK (anchor IN ('point', 'node', 'connection')),
    -- Where the pin sits, in canvas world units: the point itself, or the
    -- last position of the node spot or connection, kept for when it goes.
    x REAL NOT NULL,
    y REAL NOT NULL,
    -- A node anchor: the node's key (`quadcopter/drone/esc`) and the spot
    -- clicked, as a fraction of the node's width and height.
    node TEXT,
    fx REAL,
    fy REAL,
    -- A connection anchor: the system it belongs to and its label there.
    system TEXT,
    connection TEXT,
    -- Its view, node or connection is gone.
    outdated INTEGER NOT NULL DEFAULT 0 CHECK (outdated IN (0, 1)),
    -- The head revision when it was started, to show how it looked then.
    revision INTEGER NOT NULL,
    author_id INTEGER REFERENCES users (id),
    created_at TEXT NOT NULL,
    -- Set while resolved.
    resolved_at TEXT,
    resolved_by INTEGER REFERENCES users (id),
    CHECK (anchor != 'node' OR (node IS NOT NULL AND fx IS NOT NULL AND fy IS NOT NULL)),
    CHECK (anchor != 'connection' OR (system IS NOT NULL AND connection IS NOT NULL))
) STRICT;

CREATE INDEX threads_project ON threads (project_id, view);

CREATE TABLE comments (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL REFERENCES threads (id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users (id),
    -- Markdown.
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    edited_at TEXT,
    -- A deleted comment keeps its place in the thread with no body.
    deleted_at TEXT
) STRICT;

CREATE INDEX comments_thread ON comments (thread_id, id);

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Why it reached them: `mention`, `reply` or `member`.
    reason TEXT NOT NULL CHECK (reason IN ('mention', 'reply', 'member')),
    -- The event that caused it (`events.id`).
    event_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT,
    UNIQUE (user_id, event_id)
) STRICT;

CREATE INDEX notifications_user ON notifications (user_id, id);
