-- The audit trail (proposal 0007, task 0007.5).
--
-- One append-only row for everything that happens on the instance: saves,
-- renames, moves, visibility and membership changes, sign-ins and failed
-- sign-ins, access tokens, deactivations. Each row is written in the same
-- transaction as the change it records.
--
-- The trail outlives what it talks about: a project deleted for good keeps
-- the events that name it. The ids below are therefore plain numbers with no
-- foreign keys (an `ON DELETE` action would change rows the triggers at the
-- end forbid changing), and `project` keeps the address the project had at
-- the time.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    -- The account that acted (`users.id`), or NULL for the system, the
    -- command line and visitors nobody knows yet (a failed sign-in).
    actor_id INTEGER,
    -- The browser session (`sessions.id`) or access token
    -- (`access_tokens.id`) it acted through.
    session_id INTEGER,
    token_id INTEGER,
    via TEXT NOT NULL CHECK (via IN ('web', 'mcp', 'cli', 'system')),
    -- Whether an AI agent acted, and the MCP client's name.
    agent INTEGER NOT NULL CHECK (agent IN (0, 1)),
    client TEXT,
    -- What it happened to, if anything: `projects.id` with the address the
    -- project had then, or `groups.id`.
    project_id INTEGER,
    project TEXT,
    group_id INTEGER,
    -- The number of the revision it created, if any.
    revision INTEGER,
    -- For example `project.saved`, `member.role_changed`, `auth.login`.
    kind TEXT NOT NULL,
    -- Kind-specific details.
    payload TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload))
) STRICT;

CREATE INDEX events_project ON events (project_id, id);
CREATE INDEX events_kind ON events (kind, id);

CREATE TRIGGER events_never_change BEFORE UPDATE ON events
BEGIN
    SELECT RAISE(ABORT, 'events are append-only');
END;

CREATE TRIGGER events_never_go BEFORE DELETE ON events
BEGIN
    SELECT RAISE(ABORT, 'events are append-only');
END;
