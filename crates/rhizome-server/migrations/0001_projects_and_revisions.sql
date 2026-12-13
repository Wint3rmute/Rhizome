-- Projects, their content and their history (proposal 0007, task 0007.2).
--
-- Content is stored the way git stores it: each distinct file content is one
-- blob, keyed by its SHA-256, and each revision lists its files, so a save
-- adds blobs only for the files that changed. Every revision is kept.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    -- `local` until accounts and groups exist (0007.3, 0007.4).
    namespace TEXT NOT NULL,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    -- The newest revision's number, which is the project's version.
    head_revision INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    -- Set while the project is in the trash. Its address stays reserved
    -- until it is restored or purged.
    deleted_at TEXT,
    UNIQUE (namespace, slug)
) STRICT;

CREATE INDEX projects_deleted_at ON projects (deleted_at);

CREATE TABLE blobs (
    -- Hex SHA-256 of the content.
    sha256 TEXT PRIMARY KEY,
    content TEXT NOT NULL
) STRICT;

CREATE TABLE revisions (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    -- 1 for the first save, then one more per save.
    number INTEGER NOT NULL,
    -- Who saved it: their display name until accounts exist (0007.3).
    author TEXT NOT NULL,
    -- The lock holder that saved it: a browser session and tab, or an MCP
    -- session.
    holder TEXT NOT NULL,
    -- How the save was made.
    via TEXT NOT NULL CHECK (via IN ('web', 'mcp', 'cli', 'system')),
    -- Whether an AI agent made the save.
    agent INTEGER NOT NULL CHECK (agent IN (0, 1)),
    -- The lock hold the save was made under, so one editing session reads
    -- as one entry.
    edit_hold TEXT,
    label TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, number)
) STRICT;

CREATE TABLE revision_files (
    revision_id INTEGER NOT NULL REFERENCES revisions (id) ON DELETE CASCADE,
    -- Project-relative, `/`-separated.
    path TEXT NOT NULL,
    -- The file's content, or NULL for a directory.
    blob TEXT REFERENCES blobs (sha256),
    -- The number of the revision that gave the entry its current content:
    -- when the file last changed.
    changed_in INTEGER NOT NULL,
    PRIMARY KEY (revision_id, path)
) STRICT;
