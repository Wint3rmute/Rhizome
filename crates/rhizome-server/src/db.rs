//! The SQLite database behind database mode (proposal 0007).
//!
//! One file holds every project, its content and its history. The schema
//! lives in `crates/rhizome-server/migrations/` and is applied when the
//! database is opened, so a new data dir starts with an empty, current
//! database.

use std::path::Path;
use std::time::Duration;

use anyhow::Context as _;
use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use tracing::info;

/// The migrations in `crates/rhizome-server/migrations/`, embedded at compile
/// time.
static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// How long a connection waits for another writer before giving up.
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// The connection settings every database-mode connection uses: write-ahead
/// logging so reads never wait for the writer, enforced foreign keys and a
/// busy timeout.
fn options() -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .foreign_keys(true)
        .busy_timeout(BUSY_TIMEOUT)
}

/// Opens (creating it if needed) the database at `path` and brings its schema
/// up to date.
///
/// # Errors
///
/// Returns an error when the file cannot be opened or a migration fails.
pub async fn open(path: &Path) -> anyhow::Result<SqlitePool> {
    let pool = SqlitePoolOptions::new()
        .connect_with(options().filename(path).create_if_missing(true))
        .await
        .with_context(|| format!("failed to open the database at {}", path.display()))?;
    migrate(&pool).await?;
    crate::model_diffs::backfill(&pool)
        .await
        .context("failed to compute the model diffs of earlier revisions")?;
    Ok(pool)
}

/// Opens a private in-memory database with the current schema, for tests.
///
/// # Errors
///
/// Returns an error when a migration fails.
pub async fn open_in_memory() -> anyhow::Result<SqlitePool> {
    // One connection that never idles out: every connection to `:memory:` is
    // its own database, and the database is gone when its connection closes.
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .min_connections(1)
        .idle_timeout(None)
        .max_lifetime(None)
        .connect_with(options().in_memory(true))
        .await
        .context("failed to open an in-memory database")?;
    migrate(&pool).await?;
    Ok(pool)
}

/// Applies the pending migrations, logging each one at info level.
async fn migrate(pool: &SqlitePool) -> anyhow::Result<()> {
    let applied = applied_versions(pool).await?;
    let pending: Vec<_> = MIGRATOR
        .iter()
        .filter(|m| !m.migration_type.is_down_migration() && !applied.contains(&m.version))
        .collect();
    for migration in &pending {
        info!(
            version = migration.version,
            description = %migration.description,
            "applying database migration"
        );
    }
    MIGRATOR
        .run(pool)
        .await
        .context("failed to apply the database migrations")?;
    if pending.is_empty() {
        info!("database schema is up to date");
    } else {
        info!(count = pending.len(), "applied database migrations");
    }
    Ok(())
}

/// Versions already recorded in `_sqlx_migrations` (none on a fresh database).
async fn applied_versions(pool: &SqlitePool) -> anyhow::Result<Vec<i64>> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(pool)
    .await
    .context("failed to inspect the database schema")?;
    if !exists {
        return Ok(Vec::new());
    }
    sqlx::query_scalar("SELECT version FROM _sqlx_migrations WHERE success = 1")
        .fetch_all(pool)
        .await
        .context("failed to read the applied database migrations")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_new_database_gets_the_schema() {
        let tmp = tempfile::tempdir().unwrap();
        let pool = open(&tmp.path().join("rhizome.db")).await.unwrap();
        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' ORDER BY name",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(
            tables,
            [
                "access_tokens",
                "baselines",
                "blobs",
                "comments",
                "embed_links",
                "events",
                "events_maintenance",
                "group_members",
                "groups",
                "identities",
                "instance_settings",
                "notifications",
                "project_members",
                "project_redirects",
                "projects",
                "revision_files",
                "revisions",
                "sessions",
                "sign_in_links",
                "threads",
                "users",
            ]
        );
    }

    #[tokio::test]
    async fn connections_use_wal_and_foreign_keys() {
        let tmp = tempfile::tempdir().unwrap();
        let pool = open(&tmp.path().join("rhizome.db")).await.unwrap();
        let journal: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&pool)
            .await
            .unwrap();
        let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(journal, "wal");
        assert_eq!(foreign_keys, 1);
    }

    #[tokio::test]
    async fn reopening_keeps_the_data() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("rhizome.db");
        let pool = open(&path).await.unwrap();
        sqlx::query("INSERT INTO blobs (sha256, content) VALUES ('x', 'y')")
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
        let pool = open(&path).await.unwrap();
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM blobs")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 1);
    }
}
