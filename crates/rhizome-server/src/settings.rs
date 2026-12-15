//! Instance settings (proposal 0007).
//!
//! What an admin changes without a redeploy. They live in the
//! `instance_settings` table, one row per key with a JSON value; a key
//! without a row has its default.
//!
//! So far there is one, the switch that turns embed links off (task
//! 0007.8). Guests, default visibility, group creation and login providers
//! join it in task 0007.9.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sqlx::{SqliteConnection, SqlitePool};

/// The key of [`InstanceSettings::embed_links`].
const EMBED_LINKS: &str = "embed_links";

/// The instance's settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceSettings {
    /// Whether embed links work. Off, existing links stop working and no
    /// new ones can be made; turning it back on revives them.
    pub embed_links: bool,
}

impl Default for InstanceSettings {
    fn default() -> Self {
        Self { embed_links: true }
    }
}

/// A change to the settings: the ones it names, the rest stay.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsChange {
    /// See [`InstanceSettings::embed_links`].
    pub embed_links: Option<bool>,
}

impl SettingsChange {
    /// The change as `(key, JSON value)` pairs.
    fn entries(self) -> Vec<(&'static str, Value)> {
        let mut entries = Vec::new();
        if let Some(on) = self.embed_links {
            entries.push((EMBED_LINKS, Value::Bool(on)));
        }
        entries
    }

    /// Whether it changes nothing.
    #[must_use]
    pub fn is_empty(self) -> bool {
        self.entries().is_empty()
    }

    /// The change as an event's details (`{ embedLinks: false }`).
    #[must_use]
    pub fn details(self) -> Map<String, Value> {
        let mut details = Map::new();
        if let Some(on) = self.embed_links {
            details.insert("embedLinks".to_owned(), Value::Bool(on));
        }
        details
    }
}

/// The settings as stored, with defaults for keys without a row.
///
/// # Errors
///
/// Returns an error when the database fails.
pub(crate) async fn read(pool: &SqlitePool) -> Result<InstanceSettings, sqlx::Error> {
    let rows = sqlx::query!("SELECT key, value FROM instance_settings")
        .fetch_all(pool)
        .await?;
    let mut settings = InstanceSettings::default();
    for row in rows {
        let value: Option<Value> = serde_json::from_str(&row.value).ok();
        if row.key == EMBED_LINKS
            && let Some(Value::Bool(on)) = value
        {
            settings.embed_links = on;
        }
    }
    Ok(settings)
}

/// Stores `change`, inside the caller's transaction.
///
/// # Errors
///
/// Returns an error when the database fails.
pub(crate) async fn write(
    tx: &mut SqliteConnection,
    change: SettingsChange,
) -> Result<(), sqlx::Error> {
    for (key, value) in change.entries() {
        let value = value.to_string();
        sqlx::query!(
            "INSERT INTO instance_settings (key, value) VALUES (?, ?)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            key,
            value,
        )
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}
