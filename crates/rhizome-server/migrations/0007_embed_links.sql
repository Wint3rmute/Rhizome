-- Embed links and instance settings (proposal 0007, task 0007.8).
--
-- An embed link lets anyone who has it view one view of a project in an
-- iframe on another site, such as a Confluence page, without signing in. Its
-- token (`rhz_share_…`) travels in the link's fragment and is sent as a
-- bearer token; only its SHA-256 is stored. It reads `main.hcl` and the
-- view's file, at the newest revision or at a baseline, and nothing else.
--
-- A link stops working when it is revoked, when it expires, when its creator
-- is deactivated or can no longer edit the project, or when an admin turns
-- embed links off for the instance.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE embed_links (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    -- The view's label: its file's name under `views/` without `.hcl`.
    view TEXT NOT NULL,
    -- The baseline it shows, by slug; the newest revision when NULL. A
    -- link whose baseline was deleted stops working.
    baseline TEXT,
    creator_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    last_used_at TEXT,
    revoked_at TEXT
) STRICT;

CREATE INDEX embed_links_project ON embed_links (project_id);

-- Settings an admin changes without a redeploy, one row per key with a
-- JSON value. A key without a row has its default.
CREATE TABLE instance_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;
