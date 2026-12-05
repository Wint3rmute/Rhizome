//! `rename_system`: rename a system and rewrite every reference to it, as one
//! atomic op.
//!
//! Inside the model a system is named only by absolute paths: a connection
//! endpoint or a `realized_by` entry spelled `/system/...`. Relative paths
//! never name the system, so they stay as they are. Instances keep their
//! labels, but every component key under the system (`system/instance/...`)
//! changes with it, so the op reports those keys ([`ComponentRename`]) for
//! re-keying view `node` blocks, plus one [`SystemRename`] for the views bound
//! to the system (`system = "..."`), which
//! [`rename_systems_in_views`] rewrites.

use serde::{Deserialize, Serialize};

use super::rename_instance::{changed_keys, component_keys};
use super::{ApplyOutcome, LoggedAction, MutationError, find_system, idle};
use crate::parse::{RawConnection, RawFile};
use crate::{parse_views, serialize_views};

/// One system label that a `rename_system` changed. Views bound to `from`
/// (`system = "from"`) are re-bound to `to`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemRename {
    /// The system's label before the rename.
    pub from: String,
    /// The system's label after the rename.
    pub to: String,
}

/// Rename the system `path` (a bare label) to `new_label`.
///
/// A path containing `/`, an unknown system, or an unchanged label is an idle
/// refusal. An empty label, a label containing `/`, or one another system
/// already uses is refused with an error.
pub(super) fn rename_system(
    raw: &mut RawFile,
    path: &str,
    new_label: &str,
) -> Result<ApplyOutcome, MutationError> {
    if new_label.trim().is_empty() {
        return Err(MutationError::InvalidInput(
            "system name must not be empty".to_owned(),
        ));
    }
    if new_label.contains('/') {
        return Err(MutationError::InvalidInput(format!(
            "system name `{new_label}` must not contain `/`"
        )));
    }
    if path.is_empty() || path.contains('/') {
        return Ok(idle());
    }
    let old_label = path;
    if old_label == new_label {
        return Ok(idle());
    }
    let Some(index) = find_system(raw, old_label) else {
        return Ok(idle());
    };
    if find_system(raw, new_label).is_some() {
        return Err(MutationError::InvalidInput(format!(
            "a system named `{new_label}` already exists"
        )));
    }

    let keys_before = component_keys(raw);
    if let Some(system) = raw.systems.get_mut(index) {
        new_label.clone_into(&mut system.label);
    }
    // Absolute paths name the system as their first segment, from any scope.
    let connections = raw
        .systems
        .iter_mut()
        .flat_map(|s| s.inner.connections.iter_mut())
        .chain(
            raw.components
                .iter_mut()
                .flat_map(|c| c.inner.connections.iter_mut()),
        );
    for connection in connections {
        rewrite_connection(&mut connection.inner, old_label, new_label);
    }
    let component_renames = keys_before
        .zip(component_keys(raw))
        .map(|(before, after)| changed_keys(&before, &after))
        .unwrap_or_default();

    Ok(ApplyOutcome {
        component_renames,
        system_renames: vec![SystemRename {
            from: old_label.to_owned(),
            to: new_label.to_owned(),
        }],
        ..super::applied(vec![LoggedAction::RenameSystem {
            path: old_label.to_owned(),
            new_label: new_label.to_owned(),
        }])
    })
}

fn rewrite_connection(connection: &mut RawConnection, old: &str, new: &str) {
    for endpoint in [&mut connection.from, &mut connection.to]
        .into_iter()
        .flatten()
    {
        if let Some(rewritten) = rewrite_absolute(endpoint, old, new) {
            *endpoint = rewritten;
        }
    }
    for entry in &mut connection.realized_by {
        if let Some(rewritten) = rewrite_absolute(entry, old, new) {
            *entry = rewritten;
        }
    }
}

/// `/old/rest` becomes `/new/rest` (and `/old` becomes `/new`). Anything else,
/// relative paths included, is left alone.
fn rewrite_absolute(path: &str, old: &str, new: &str) -> Option<String> {
    let rest = path.trim().strip_prefix('/')?;
    let rest = rest.trim_start_matches('/');
    let (first, tail) = rest.split_once('/').unwrap_or((rest, ""));
    if first != old {
        return None;
    }
    Some(if tail.is_empty() {
        format!("/{new}")
    } else {
        format!("/{new}/{tail}")
    })
}

/// Re-bind the views of one view file after a system rename: every view whose
/// `system` names a renamed system follows it. Node keys are re-keyed
/// separately, with [`rename_components_in_views`](super::rename_components_in_views).
///
/// Returns the rewritten canonical HCL, or `None` when nothing in the file
/// changed (so callers write nothing).
///
/// # Errors
///
/// Returns the parse error when `hcl` is not a valid views file.
pub fn rename_systems_in_views(
    hcl: &str,
    renames: &[SystemRename],
) -> anyhow::Result<Option<String>> {
    if renames.is_empty() {
        return Ok(None);
    }
    let mut views = parse_views(hcl)?;
    let mut changed = false;
    for view in &mut views {
        if let Some(rename) = renames.iter().find(|r| r.from == view.system) {
            view.system.clone_from(&rename.to);
            changed = true;
        }
    }
    Ok(changed.then(|| serialize_views(&views)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diagnostics::DiagnosticCode;
    use crate::mutation::{
        ComponentRename, ModelOp, MutationResult, mutate_to_hcl, rename_components_in_views,
    };
    use crate::{Diagnostic, compile, parse_views};

    /// `home` places a `pair` (with a nested `cell`) and a `box`, and connects
    /// them with relative and absolute endpoints; `away` points into `home`
    /// with absolute paths only where the resolver allows it (its own tree).
    const MODEL: &str = r#"
protocol "wire" {}

component "box" {
  leaf = true
  port "x" {
    protocol = "wire"
    role = "sender"
    external = true
  }
  port "y" {
    protocol = "wire"
    role = "receiver"
    external = true
  }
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
  instance "other" { source = "box" }

  connection "direct" {
    from = "solo/x"
    to = "other/y"
  }

  connection "absolute" {
    from = "/home/other/x"
    to = "/home/solo/y"
    realized_by = ["/home/direct"]
  }
}

system "away" {
  instance "b" { source = "box" }
}
"#;

    fn try_rename(
        content: &str,
        path: &str,
        new_label: &str,
    ) -> Result<MutationResult, Vec<Diagnostic>> {
        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_system",
            "path": path,
            "newLabel": new_label,
        }))
        .expect("op JSON must parse");
        mutate_to_hcl("main.hcl", content, &op)
    }

    fn rename(content: &str, path: &str, new_label: &str) -> MutationResult {
        try_rename(content, path, new_label).expect("rename must not be refused")
    }

    fn applied_hcl(result: MutationResult) -> String {
        assert!(result.applied, "rename should apply");
        result.hcl.expect("applied ops carry HCL")
    }

    fn diagnostic_codes(hcl: &str) -> Vec<DiagnosticCode> {
        let source = crate::Source {
            filename: "main.hcl".to_owned(),
            content: hcl.to_owned(),
        };
        compile(&[source])
            .diagnostics
            .iter()
            .map(|d| d.code)
            .collect()
    }

    #[test]
    fn renames_the_system_and_its_absolute_paths() {
        let hcl = applied_hcl(rename(MODEL, "home", "house"));
        assert!(hcl.contains(r#"system "house""#), "{hcl}");
        assert!(!hcl.contains(r#"system "home""#), "{hcl}");
        assert!(hcl.contains(r#""/house/other/x""#), "{hcl}");
        assert!(hcl.contains(r#""/house/solo/y""#), "{hcl}");
        assert!(hcl.contains(r#""/house/direct""#), "{hcl}");
        assert!(!hcl.contains("/home"), "{hcl}");
        // The serializer writes every endpoint absolute, so relative ones
        // follow too; instances and the other system stay.
        assert!(hcl.contains(r#""/house/solo/x""#), "{hcl}");
        assert!(hcl.contains(r#"instance "p""#), "{hcl}");
        assert!(hcl.contains(r#"system "away""#), "{hcl}");
    }

    #[test]
    fn rename_adds_no_diagnostics() {
        let before = diagnostic_codes(MODEL);
        let hcl = applied_hcl(rename(MODEL, "home", "house"));
        assert_eq!(diagnostic_codes(&hcl), before);
    }

    #[test]
    fn reports_every_key_under_the_system_and_the_system_itself() {
        let result = rename(MODEL, "home", "house");
        let mut pairs: Vec<(&str, &str)> = result
            .component_renames
            .iter()
            .map(|r| (r.from.as_str(), r.to.as_str()))
            .collect();
        pairs.sort_unstable();
        assert_eq!(
            pairs,
            [
                ("home/other", "house/other"),
                ("home/p", "house/p"),
                ("home/p/l", "house/p/l"),
                ("home/p/l/core", "house/p/l/core"),
                ("home/p/r", "house/p/r"),
                ("home/solo", "house/solo"),
            ]
        );
        assert_eq!(
            result.system_renames,
            vec![SystemRename {
                from: "home".to_owned(),
                to: "house".to_owned(),
            }]
        );
        assert_eq!(
            result.actions,
            vec![LoggedAction::RenameSystem {
                path: "home".to_owned(),
                new_label: "house".to_owned(),
            }]
        );
    }

    #[test]
    fn a_same_named_definition_is_left_alone() {
        const SHARED: &str = r#"
component "home" {
  leaf = true
}

system "home" {
  instance "h" { source = "home" }
}
"#;
        let hcl = applied_hcl(rename(SHARED, "home", "house"));
        assert!(hcl.contains(r#"system "house""#), "{hcl}");
        assert!(hcl.contains(r#"component "home""#), "{hcl}");
        assert!(hcl.contains(r#"source = "home""#), "{hcl}");
    }

    #[test]
    fn refuses_empty_slashed_and_taken_names() {
        for bad in ["", "  ", "a/b", "away"] {
            let refused = try_rename(MODEL, "home", bad)
                .expect_err("bad names are refused with a diagnostic");
            assert_eq!(
                refused.iter().map(|d| d.code).collect::<Vec<_>>(),
                [DiagnosticCode::E000],
                "{bad:?}"
            );
        }
    }

    #[test]
    fn unknown_and_unchanged_names_and_paths_are_idle() {
        for (path, new_label) in [
            ("nope", "x"),
            ("home", "home"),
            ("home/p", "q"),
            ("box", "crate"),
            ("", "x"),
        ] {
            let result = try_rename(MODEL, path, new_label).expect("idle, not an error");
            assert!(!result.applied, "{path} -> {new_label}");
            assert!(result.hcl.is_none());
            assert_eq!(result.system_renames, []);
        }
    }

    #[test]
    fn op_and_logged_action_use_the_action_log_shape() {
        let action = LoggedAction::RenameSystem {
            path: "home".to_owned(),
            new_label: "house".to_owned(),
        };
        let json = serde_json::to_value(&action).expect("serialize");
        assert_eq!(json["op"], "rename_system");
        assert_eq!(json["path"], "home");
        assert_eq!(json["newLabel"], "house");

        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_system", "path": "home", "newLabel": "house",
        }))
        .expect("op parses");
        assert!(matches!(op, ModelOp::RenameSystem { .. }));
    }

    const VIEWS: &str = r#"
view "main" {
  system = "home"

  node "home/p" {
    x = 10
    y = 20
  }

  node "/home/solo" {
    x = 30
    y = 40
  }
}
"#;

    #[test]
    fn views_follow_the_system_and_its_keys() {
        let result = rename(MODEL, "home", "house");
        let rebound = rename_systems_in_views(VIEWS, &result.system_renames)
            .expect("valid views")
            .expect("the view is bound to the renamed system");
        let rekeyed = rename_components_in_views(&rebound, &result.component_renames)
            .expect("valid views")
            .expect("nodes changed");
        let views = parse_views(&rekeyed).expect("rewritten views parse");
        let view = views.first().expect("one view");
        assert_eq!(view.system, "house");
        let mut keys: Vec<&str> = view.nodes.iter().map(|n| n.component.as_str()).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["/house/solo", "house/p"]);
    }

    #[test]
    fn views_over_other_systems_are_untouched() {
        let renames = [SystemRename {
            from: "away".to_owned(),
            to: "far".to_owned(),
        }];
        assert_eq!(
            rename_systems_in_views(VIEWS, &renames).expect("valid"),
            None
        );
        assert_eq!(rename_systems_in_views(VIEWS, &[]).expect("valid"), None);
        let unrelated: [ComponentRename; 0] = [];
        assert_eq!(
            rename_components_in_views(VIEWS, &unrelated).expect("valid"),
            None
        );
    }

    #[test]
    fn rewrite_absolute_only_touches_the_first_segment() {
        assert_eq!(
            rewrite_absolute("/home/a/p", "home", "h"),
            Some("/h/a/p".to_owned())
        );
        assert_eq!(
            rewrite_absolute("/home", "home", "h"),
            Some("/h".to_owned())
        );
        assert_eq!(rewrite_absolute("/homely/a", "home", "h"), None);
        assert_eq!(rewrite_absolute("home/a", "home", "h"), None);
        assert_eq!(rewrite_absolute("/away/home/p", "home", "h"), None);
    }
}
