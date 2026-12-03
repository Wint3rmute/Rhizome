//! What a `rename_instance` (and a bare `rename_component`) changes outside
//! the model file: every view keys its `node` blocks by component key
//! (`system/instance/child`), so renaming an instance changes the key of that
//! instance and of everything below it, in every copy when the instance sits
//! inside a reusable definition. Renaming a definition only re-keys bare
//! definition nodes (`node "cpu"`).

use serde::{Deserialize, Serialize};

use crate::parse::RawFile;
use crate::{parse_views, resolve, serialize_views};

/// One component key that a rename changed (`Model::component_keys`, the keys
/// views use for their `node` blocks).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ComponentRename {
    /// The component's key before the rename.
    pub from: String,
    /// The component's key after the rename.
    pub to: String,
}

/// Every component key of `raw`, in component order, or `None` when the model
/// does not resolve.
pub(super) fn component_keys(raw: &RawFile) -> Option<Vec<String>> {
    resolve::resolve(raw.clone())
        .ok()
        .map(|(model, _)| model.component_keys())
}

/// The keys that changed between `before` and `after`.
///
/// A rename relabels one instance block in place, so the resolved components
/// keep their order and index `i` is the same component on both sides. When
/// the counts differ the model changed shape, and nothing is reported rather
/// than pairing the wrong components.
pub(super) fn changed_keys(before: &[String], after: &[String]) -> Vec<ComponentRename> {
    if before.len() != after.len() {
        return Vec::new();
    }
    before
        .iter()
        .zip(after)
        .filter(|(from, to)| from != to)
        .map(|(from, to)| ComponentRename {
            from: from.clone(),
            to: to.clone(),
        })
        .collect()
}

/// Re-key the `node` blocks of one view file after a component rename. A
/// node keeps its leading `/` if it had one.
///
/// Returns the rewritten canonical HCL, or `None` when nothing in the file
/// changed (so callers write nothing).
///
/// # Errors
///
/// Returns the parse error when `hcl` is not a valid views file.
pub fn rename_components_in_views(
    hcl: &str,
    renames: &[ComponentRename],
) -> anyhow::Result<Option<String>> {
    if renames.is_empty() {
        return Ok(None);
    }
    let mut views = parse_views(hcl)?;
    let mut changed = false;
    for view in &mut views {
        for node in &mut view.nodes {
            let (slash, key) = match node.component.strip_prefix('/') {
                Some(key) => ("/", key),
                None => ("", node.component.as_str()),
            };
            if let Some(rename) = renames.iter().find(|r| r.from == key) {
                node.component = format!("{slash}{}", rename.to);
                changed = true;
            }
        }
    }
    Ok(changed.then(|| serialize_views(&views)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mutation::{ModelOp, MutationResult, mutate_to_hcl};

    /// `pair` holds `l` (with a child `core`) and `r`; system `home` places
    /// `pair` as `p` and a `box` as `solo`.
    const MODEL: &str = r#"
component "box" {
  leaf = true
  port "x" {}
}

component "cell" {
  instance "core" { source = "box" }
}

component "pair" {
  instance "l" { source = "cell" }
  instance "r" { source = "box" }
}

system "home" {
  instance "p" { source = "pair" }
  instance "solo" { source = "box" }
}
"#;

    fn rename(path: &str, new_label: &str) -> MutationResult {
        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_instance", "path": path, "newLabel": new_label,
        }))
        .expect("op parses");
        mutate_to_hcl("system.hcl", MODEL, &op).expect("rename applies")
    }

    fn pairs(result: &MutationResult) -> Vec<(&str, &str)> {
        let mut pairs: Vec<(&str, &str)> = result
            .component_renames
            .iter()
            .map(|r| (r.from.as_str(), r.to.as_str()))
            .collect();
        pairs.sort_unstable();
        pairs
    }

    #[test]
    fn renaming_a_placed_instance_reports_it_and_its_descendants() {
        let result = rename("home/p", "q");
        assert!(result.applied);
        assert_eq!(
            pairs(&result),
            [
                ("home/p", "home/q"),
                ("home/p/l", "home/q/l"),
                ("home/p/l/core", "home/q/l/core"),
                ("home/p/r", "home/q/r"),
            ]
        );
    }

    #[test]
    fn renaming_inside_a_definition_reports_every_copy() {
        let result = rename("pair/l", "left");
        assert!(result.applied);
        let pairs = pairs(&result);
        assert!(pairs.contains(&("home/p/l", "home/p/left")), "{pairs:?}");
        assert!(
            pairs.contains(&("home/p/l/core", "home/p/left/core")),
            "{pairs:?}"
        );
        assert!(
            !pairs.iter().any(|(from, _)| from.contains("solo")),
            "{pairs:?}"
        );
    }

    #[test]
    fn a_refused_or_idle_rename_reports_nothing() {
        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_instance", "path": "home/nope", "newLabel": "x",
        }))
        .expect("op parses");
        let result = mutate_to_hcl("system.hcl", MODEL, &op).expect("idle");
        assert!(!result.applied);
        assert_eq!(result.component_renames, []);
    }

    #[test]
    fn changed_keys_refuses_to_pair_models_of_different_shape() {
        let before = ["a".to_owned(), "b".to_owned()];
        let after = ["a".to_owned()];
        assert_eq!(changed_keys(&before, &after), []);
    }

    const VIEW: &str = r#"
view "main" {
  system = "home"

  node "home/p" {
    x = 10
    y = 20

    port "x" {
      side = "left"
    }
  }

  node "/home/p/l" {
    x = 30
    y = 40
  }

  node "home/solo" {
    x = 50
    y = 60
  }
}
"#;

    #[test]
    fn views_rekey_renamed_nodes_and_keep_their_layout() {
        let renames = rename("home/p", "q").component_renames;
        let hcl = rename_components_in_views(VIEW, &renames)
            .expect("valid view")
            .expect("nodes changed");
        let views = parse_views(&hcl).expect("rewritten view parses");
        // Canonical output sorts nodes by key.
        let nodes: Vec<(&str, f64, usize)> = views[0]
            .nodes
            .iter()
            .map(|n| (n.component.as_str(), n.x, n.ports.len()))
            .collect();
        assert_eq!(
            nodes,
            [
                ("/home/q/l", 30.0, 0),
                ("home/q", 10.0, 1),
                ("home/solo", 50.0, 0)
            ]
        );
    }

    #[test]
    fn views_without_renamed_nodes_are_left_untouched() {
        let renames = vec![ComponentRename {
            from: "home/nope".to_owned(),
            to: "home/other".to_owned(),
        }];
        assert_eq!(
            rename_components_in_views(VIEW, &renames).expect("valid"),
            None
        );
        assert_eq!(rename_components_in_views(VIEW, &[]).expect("valid"), None);
        assert!(rename_components_in_views("view {", &renames).is_err());
    }
}
