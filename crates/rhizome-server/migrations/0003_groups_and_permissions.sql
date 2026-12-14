-- Groups, project visibility, project members and redirects (proposal 0007,
-- task 0007.4).
--
-- Users and groups share one namespace of handles: a project lives at
-- `<handle>/<slug>`, where the handle is its owner's, a user's or a group's.
-- Timestamps are RFC 3339 strings in UTC with milliseconds.

CREATE TABLE groups (
    id INTEGER PRIMARY KEY,
    -- Unique across users and groups (see the triggers below).
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    -- The role members get on the group's projects. Group owners are always
    -- project owners.
    default_role TEXT NOT NULL DEFAULT 'editor' CHECK (default_role IN ('viewer', 'editor')),
    created_at TEXT NOT NULL
) STRICT;

CREATE TABLE group_members (
    group_id INTEGER NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Owners manage the group and its projects; members get the default role.
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    created_at TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id)
) STRICT;

CREATE INDEX group_members_user ON group_members (user_id);

-- One namespace of handles: a user cannot take a group's handle, nor a group
-- a user's. The message is what the server looks for.
CREATE TRIGGER users_handle_free BEFORE INSERT ON users
WHEN EXISTS (SELECT 1 FROM groups WHERE handle = NEW.handle)
BEGIN
    SELECT RAISE(ABORT, 'handle taken');
END;

CREATE TRIGGER users_handle_rename_free BEFORE UPDATE OF handle ON users
WHEN EXISTS (SELECT 1 FROM groups WHERE handle = NEW.handle)
BEGIN
    SELECT RAISE(ABORT, 'handle taken');
END;

CREATE TRIGGER groups_handle_free BEFORE INSERT ON groups
WHEN EXISTS (SELECT 1 FROM users WHERE handle = NEW.handle)
BEGIN
    SELECT RAISE(ABORT, 'handle taken');
END;

CREATE TRIGGER groups_handle_rename_free BEFORE UPDATE OF handle ON groups
WHEN EXISTS (SELECT 1 FROM users WHERE handle = NEW.handle)
BEGIN
    SELECT RAISE(ABORT, 'handle taken');
END;

-- Who may see a project besides its members: `private` (members only),
-- `internal` (every signed-in account) or `public` (anyone).
ALTER TABLE projects ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('private', 'internal', 'public'));

-- People and groups added to a project, besides the owner of its namespace.
CREATE TABLE project_members (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users (id) ON DELETE CASCADE,
    group_id INTEGER REFERENCES groups (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'owner')),
    created_at TEXT NOT NULL,
    -- Either a person or a group, never both.
    CHECK ((user_id IS NULL) <> (group_id IS NULL)),
    UNIQUE (project_id, user_id),
    UNIQUE (project_id, group_id)
) STRICT;

CREATE INDEX project_members_user ON project_members (user_id);
CREATE INDEX project_members_group ON project_members (group_id);

-- Where a project used to live: renaming a project, a user or a group and
-- moving a project to another namespace leave its old address here, so old
-- links keep working. A project that comes to live at an address takes it
-- over (the redirect is dropped).
CREATE TABLE project_redirects (
    namespace TEXT NOT NULL,
    slug TEXT NOT NULL,
    project_id INTEGER NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (namespace, slug)
) STRICT;

CREATE INDEX project_redirects_project ON project_redirects (project_id);
