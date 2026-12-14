-- Baselines (proposal 0007, task 0007.6).
--
-- A baseline is a named, frozen revision of a project, such as "PDR" at
-- revision 318: the review baselines of MBSE work (SRR, PDR, CDR). It has a
-- name, a slug for URLs (`?baseline=pdr`), a description and the revision it
-- pins. Editors create baselines and Owners delete them; nobody changes one
-- once it exists, which the trigger at the end enforces.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE baselines (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    -- Derived from the name, unique within the project.
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    -- The number of the revision it pins.
    revision INTEGER NOT NULL,
    -- Who created it.
    author_id INTEGER REFERENCES users (id),
    created_at TEXT NOT NULL,
    UNIQUE (project_id, slug),
    FOREIGN KEY (project_id, revision) REFERENCES revisions (project_id, number)
) STRICT;

CREATE TRIGGER baselines_never_change
BEFORE UPDATE ON baselines
BEGIN
    SELECT RAISE(ABORT, 'baselines cannot be changed');
END;

-- The History page reads each revision's save event.
CREATE INDEX events_project_revision ON events (project_id, revision);
