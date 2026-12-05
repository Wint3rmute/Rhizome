//! `rename_component`: rename a top-level component definition and rewrite
//! every `source` that names it, as one atomic op.
//!
//! Definitions are global: an `instance` block names its definition with a
//! bare `source = "label"` from any system or any other definition. So unlike
//! an instance rename (which rewrites endpoints in one scope), the references
//! to rewrite are found by a plain label match over every instance in the raw
//! tree — no resolution needed, and a same-named system is left alone.
//!
//! Views key placed nodes by component key (`system/instance/...`), which does
//! not change when a definition is renamed. Only bare definition nodes
//! (`node "cpu"`) name the definition itself, so the op reports a single
//! [`ComponentRename`] (`from`/`to` are the bare labels) for re-keying those
//! with [`rename_components_in_views`](super::rename_components_in_views).

use super::{ApplyOutcome, ComponentRename, LoggedAction, MutationError, find_definition, idle};
use crate::parse::RawFile;

/// Rename the top-level definition `path` (a bare label) to `new_label`.
///
/// A path containing `/` (an instance path — use `rename_instance` for those),
/// an unknown definition, or an unchanged label is an idle refusal. An empty
/// label, a label containing `/`, or one another definition already uses is
/// refused with an error.
pub(super) fn rename_component(
    raw: &mut RawFile,
    path: &str,
    new_label: &str,
) -> Result<ApplyOutcome, MutationError> {
    if new_label.trim().is_empty() {
        return Err(MutationError::InvalidInput(
            "component name must not be empty".to_owned(),
        ));
    }
    if new_label.contains('/') {
        return Err(MutationError::InvalidInput(format!(
            "component name `{new_label}` must not contain `/`"
        )));
    }
    // Only bare labels address definitions; instance paths belong to
    // `rename_instance`.
    if path.is_empty() || path.contains('/') {
        return Ok(idle());
    }
    let old_label = path;
    if old_label == new_label {
        return Ok(idle());
    }
    let Some(index) = find_definition(raw, old_label) else {
        return Ok(idle());
    };
    if find_definition(raw, new_label).is_some() {
        return Err(MutationError::InvalidInput(format!(
            "a component named `{new_label}` already exists"
        )));
    }

    // Rewrite every `source` that names the old definition, in systems and in
    // other definitions.
    for system in &mut raw.systems {
        for instance in &mut system.inner.instances {
            if instance.inner.source.as_deref() == Some(old_label) {
                instance.inner.source = Some(new_label.to_owned());
            }
        }
    }
    for component in &mut raw.components {
        for instance in &mut component.inner.instances {
            if instance.inner.source.as_deref() == Some(old_label) {
                instance.inner.source = Some(new_label.to_owned());
            }
        }
    }
    // Rename the definition block itself.
    if let Some(definition) = raw.components.get_mut(index) {
        new_label.clone_into(&mut definition.label);
    }

    Ok(ApplyOutcome {
        applied: true,
        path: None,
        actions: vec![LoggedAction::RenameComponent {
            path: old_label.to_owned(),
            new_label: new_label.to_owned(),
        }],
        port_renames: Vec::new(),
        connection_renames: Vec::new(),
        component_renames: vec![ComponentRename {
            from: old_label.to_owned(),
            to: new_label.to_owned(),
        }],
        system_renames: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::diagnostics::DiagnosticCode;
    use crate::mutation::{ModelOp, MutationResult, mutate_to_hcl};
    use crate::{Diagnostic, compile};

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

    fn try_rename(
        content: &str,
        path: &str,
        new_label: &str,
    ) -> Result<MutationResult, Vec<Diagnostic>> {
        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_component",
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
    fn renames_the_definition_and_every_source() {
        let hcl = applied_hcl(rename(MODEL, "box", "cube"));
        assert!(hcl.contains(r#"component "cube""#), "{hcl}");
        assert!(!hcl.contains(r#"component "box""#), "{hcl}");
        assert!(hcl.contains(r#"source = "cube""#), "{hcl}");
        assert!(!hcl.contains(r#"source = "box""#), "{hcl}");
        // Unrelated definitions stay.
        assert!(hcl.contains(r#"component "cell""#), "{hcl}");
        assert!(hcl.contains(r#"component "pair""#), "{hcl}");
    }

    #[test]
    fn rename_adds_no_diagnostics() {
        let before = diagnostic_codes(MODEL);
        for label in ["box", "cell", "pair"] {
            let hcl = applied_hcl(rename(MODEL, label, &format!("{label}-new")));
            assert_eq!(diagnostic_codes(&hcl), before, "{label}");
        }
    }

    #[test]
    fn reports_a_bare_rename_for_view_rekeying() {
        let result = rename(MODEL, "box", "cube");
        assert_eq!(
            result.component_renames,
            vec![ComponentRename {
                from: "box".to_owned(),
                to: "cube".to_owned(),
            }]
        );
        assert_eq!(
            result.actions,
            vec![LoggedAction::RenameComponent {
                path: "box".to_owned(),
                new_label: "cube".to_owned(),
            }]
        );
    }

    #[test]
    fn refuses_empty_slashed_and_taken_names() {
        for bad in ["", "  ", "a/b", "cell"] {
            let refused =
                try_rename(MODEL, "box", bad).expect_err("bad names are refused with a diagnostic");
            assert_eq!(
                refused.iter().map(|d| d.code).collect::<Vec<_>>(),
                [DiagnosticCode::E000],
                "{bad:?}"
            );
        }
    }

    #[test]
    fn unknown_and_unchanged_names_and_instance_paths_are_idle() {
        for (path, new_label) in [
            ("nope", "x"),
            ("box", "box"),
            ("home/p", "q"),
            ("pair/l", "left"),
            ("", "x"),
        ] {
            let result = try_rename(MODEL, path, new_label).expect("idle, not an error");
            assert!(!result.applied, "{path} -> {new_label}");
            assert!(result.hcl.is_none());
            assert_eq!(result.component_renames, []);
        }
    }

    #[test]
    fn op_and_logged_action_use_the_action_log_shape() {
        let action = LoggedAction::RenameComponent {
            path: "box".to_owned(),
            new_label: "cube".to_owned(),
        };
        let json = serde_json::to_value(&action).expect("serialize");
        assert_eq!(json["op"], "rename_component");
        assert_eq!(json["path"], "box");
        assert_eq!(json["newLabel"], "cube");

        let op: ModelOp = serde_json::from_value(serde_json::json!({
            "kind": "rename_component", "path": "box", "newLabel": "cube",
        }))
        .expect("op parses");
        assert!(matches!(op, ModelOp::RenameComponent { .. }));
    }

    #[test]
    fn views_rekey_bare_definition_nodes() {
        use crate::mutation::rename_components_in_views;
        use crate::parse_views;

        const VIEWS: &str = r#"
view "main" {
  system = "home"

  node "box" {
    x = 10
    y = 20
  }

  node "home/p" {
    x = 30
    y = 40
  }
}
"#;
        let renames = rename(MODEL, "box", "cube").component_renames;
        let hcl = rename_components_in_views(VIEWS, &renames)
            .expect("valid views")
            .expect("the bare node changed");
        let views = parse_views(&hcl).expect("rewritten views parse");
        let keys: Vec<&str> = views[0]
            .nodes
            .iter()
            .map(|n| n.component.as_str())
            .collect();
        assert!(keys.contains(&"cube"), "{keys:?}");
        assert!(!keys.contains(&"box"), "{keys:?}");
        assert!(keys.contains(&"home/p"), "{keys:?}");
    }
}
