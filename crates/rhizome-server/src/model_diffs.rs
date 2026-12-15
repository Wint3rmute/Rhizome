//! Model diffs of revisions (proposal 0007, task 0007.10).
//!
//! Every revision stores what it changed in model terms
//! ([`rhizome_core::ModelDiff`]), computed when it is saved by comparing the
//! model of its tree with the model of the revision before. The pairing of
//! renamed entities uses the rename effects the save reported, whether they
//! came from the web app's hints or from an MCP model operation.
//!
//! Revisions saved before the diffs existed are filled in at start-up by
//! [`backfill`], so every revision has one.

use std::collections::BTreeMap;

use rhizome_core::{ModelDiff, RenameEffect, Source};
use serde_json::{Map, Value};
use sqlx::{Row as _, SqlitePool};
use tracing::info;

/// A project's tree: path to a file's content, or `None` for a directory.
pub(crate) type Tree = BTreeMap<String, Option<String>>;

/// The project files in `tree`: the model, the views and the docs.
fn sources_of(tree: &Tree) -> Vec<Source> {
    tree.iter()
        .filter_map(|(path, content)| {
            let content = content.as_ref()?;
            rhizome_core::is_project_source(std::path::Path::new(path)).then(|| Source {
                filename: path.clone(),
                content: content.clone(),
            })
        })
        .collect()
}

/// The rename effects a save's `details` carry (`renames`); entries of the
/// wrong shape are skipped.
pub(crate) fn renames_of(details: &Map<String, Value>) -> Vec<RenameEffect> {
    details
        .get("renames")
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .filter_map(|entry| serde_json::from_value(entry.clone()).ok())
                .collect()
        })
        .unwrap_or_default()
}

/// What changed in model terms between `old` and `new`, given the save's
/// rename effects.
pub(crate) fn diff_trees(old: &Tree, new: &Tree, renames: &[RenameEffect]) -> ModelDiff {
    rhizome_core::diff_sources(&sources_of(old), &sources_of(new), renames)
}

/// `diff` as the JSON text stored in `revisions.model_diff`.
pub(crate) fn to_json(diff: &ModelDiff) -> String {
    serde_json::to_string(diff)
        .unwrap_or_else(|_| "{\"comparable\":false,\"changes\":[]}".to_owned())
}

/// The diff stored as `json`; incomparable when there is none or it does not
/// parse.
pub(crate) fn from_json(json: Option<&str>) -> ModelDiff {
    json.and_then(|json| serde_json::from_str(json).ok())
        .unwrap_or_else(ModelDiff::incomparable)
}

/// The tree of the revision with row id `revision_id`.
async fn load_tree(pool: &SqlitePool, revision_id: i64) -> Result<Tree, sqlx::Error> {
    let rows = sqlx::query(
        "SELECT rf.path AS path, b.content AS content
         FROM revision_files rf LEFT JOIN blobs b ON b.sha256 = rf.blob
         WHERE rf.revision_id = ?",
    )
    .bind(revision_id)
    .fetch_all(pool)
    .await?;
    rows.iter()
        .map(|row| Ok((row.try_get("path")?, row.try_get("content")?)))
        .collect()
}

/// Computes and stores the diff of every revision that has none, oldest
/// first: what revisions saved before the diffs existed need. Does nothing
/// when every revision has one, which is the case from the second start on.
///
/// # Errors
///
/// Returns an error when the database fails.
pub(crate) async fn backfill(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let pending = sqlx::query(
        "SELECT id, project_id, number FROM revisions WHERE model_diff IS NULL
         ORDER BY project_id, number",
    )
    .fetch_all(pool)
    .await?;
    if pending.is_empty() {
        return Ok(());
    }
    info!(
        revisions = pending.len(),
        "computing model diffs of earlier revisions"
    );
    for row in &pending {
        let id: i64 = row.try_get("id")?;
        let project_id: i64 = row.try_get("project_id")?;
        let number: i64 = row.try_get("number")?;
        let new = load_tree(pool, id).await?;
        let previous = sqlx::query_scalar::<_, i64>(
            "SELECT id FROM revisions WHERE project_id = ? AND number < ?
             ORDER BY number DESC LIMIT 1",
        )
        .bind(project_id)
        .bind(number)
        .fetch_optional(pool)
        .await?;
        let old = match previous {
            Some(previous) => load_tree(pool, previous).await?,
            None => Tree::new(),
        };
        let payload = sqlx::query_scalar::<_, String>(
            "SELECT payload FROM events
             WHERE project_id = ? AND revision = ? AND kind IN ('project.created', 'project.saved')
             ORDER BY id LIMIT 1",
        )
        .bind(project_id)
        .bind(number)
        .fetch_optional(pool)
        .await?;
        let details = payload
            .and_then(|payload| serde_json::from_str::<Map<String, Value>>(&payload).ok())
            .unwrap_or_default();
        let diff = to_json(&diff_trees(&old, &new, &renames_of(&details)));
        sqlx::query("UPDATE revisions SET model_diff = ? WHERE id = ?")
            .bind(diff)
            .bind(id)
            .execute(pool)
            .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A tree with `main.hcl` holding `hcl`.
    fn tree(hcl: &str) -> Tree {
        Tree::from([("main.hcl".to_owned(), Some(hcl.to_owned()))])
    }

    const BEFORE: &str = "component \"battery\" {\n  full_name = \"Battery\"\n}\n";

    #[test]
    fn the_first_revision_adds_everything() {
        let diff = diff_trees(&Tree::new(), &tree(BEFORE), &[]);
        assert!(diff.comparable);
        assert_eq!(diff.counts().added, 1, "{diff:?}");
    }

    #[test]
    fn files_that_are_not_the_model_change_nothing() {
        let mut after = tree(BEFORE);
        after.insert("docs".to_owned(), None);
        after.insert("docs/battery.md".to_owned(), Some("# Battery".to_owned()));
        assert!(diff_trees(&tree(BEFORE), &after, &[]).is_empty());
    }

    #[test]
    fn a_model_that_does_not_resolve_is_incomparable() {
        let diff = diff_trees(&tree(BEFORE), &tree("component {"), &[]);
        assert!(!diff.comparable);
        assert!(diff.is_empty());
    }

    #[test]
    fn renames_are_read_from_the_details_and_bad_entries_skipped() {
        let details = json!({
            "renames": [
                { "kind": "node", "from": "battery", "to": "power-pack" },
                { "kind": "nonsense" },
                "text"
            ]
        });
        let Value::Object(details) = details else {
            panic!("an object");
        };
        assert_eq!(
            renames_of(&details),
            [RenameEffect::Node {
                from: "battery".to_owned(),
                to: "power-pack".to_owned()
            }]
        );
        assert_eq!(renames_of(&Map::new()), Vec::<RenameEffect>::new());
    }

    #[test]
    fn stored_diffs_round_trip() {
        let diff = diff_trees(&Tree::new(), &tree(BEFORE), &[]);
        assert_eq!(from_json(Some(&to_json(&diff))), diff);
        assert!(!from_json(None).comparable);
        assert!(!from_json(Some("not json")).comparable);
    }
}
