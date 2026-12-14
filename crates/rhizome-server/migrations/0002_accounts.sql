-- Accounts, sessions and access tokens (proposal 0007, task 0007.3).
--
-- Secrets are never stored: sessions, access tokens and sign-in links keep
-- the hex SHA-256 of their random token, so a copy of the database cannot be
-- used to sign in.
--
-- Timestamps are RFC 3339 strings in UTC with milliseconds, so they compare
-- as text.

CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    -- Used in URLs (`/projects/<handle>/…`) and for mentions. Lowercase
    -- letters and digits in runs joined by single hyphens.
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    email TEXT,
    is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    -- Created silently for a visitor's first edit; a real account still.
    is_guest INTEGER NOT NULL DEFAULT 0 CHECK (is_guest IN (0, 1)),
    created_at TEXT NOT NULL,
    -- Set while the account is deactivated: it cannot sign in, and its
    -- sessions and access tokens no longer work. Nothing else changes.
    deactivated_at TEXT
) STRICT;

-- How a user signs in: a login provider and the provider's stable id for
-- them. Filled by the login providers (0007.9).
CREATE TABLE identities (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (provider, subject)
) STRICT;

CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    -- Hex SHA-256 of the `rhizome_session` cookie's token.
    token_hash TEXT NOT NULL UNIQUE,
    -- Not a secret: lock holders are built from it (`<public_id>#<tab>`).
    public_id TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    -- Moves forward with use: 30 days after the session was last seen.
    expires_at TEXT NOT NULL,
    revoked_at TEXT
) STRICT;

CREATE INDEX sessions_user ON sessions (user_id);

-- Personal access tokens (`rhz_pat_…`) for MCP clients and scripts.
CREATE TABLE access_tokens (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL CHECK (scope IN ('read', 'write')),
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    expires_at TEXT,
    revoked_at TEXT
) STRICT;

CREATE INDEX access_tokens_user ON access_tokens (user_id);

-- One-time links that sign a browser in as a user, made by
-- `rhizome users add` and `rhizome users sign-in-link`.
CREATE TABLE sign_in_links (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
) STRICT;

-- Who saved a revision: the account, and the session or access token it
-- came through. `author` keeps the name shown at the time ("Ada via
-- claude-code"); `client` is the MCP client's name from `initialize`.
ALTER TABLE revisions ADD COLUMN author_id INTEGER REFERENCES users (id);
ALTER TABLE revisions ADD COLUMN session_id INTEGER REFERENCES sessions (id) ON DELETE SET NULL;
ALTER TABLE revisions ADD COLUMN token_id INTEGER REFERENCES access_tokens (id) ON DELETE SET NULL;
ALTER TABLE revisions ADD COLUMN client TEXT;
