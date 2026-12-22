//! What Flow steps name outside their own file, and keeping it in step.
//!
//! A Flow step names a view by label (`view = "quadcopter"`), instances by
//! component key (`system/a/b`) and connections by `scope/label`, where the
//! scope is the key of the component or the label of the system that
//! declares the connection. Renames and deletions elsewhere in the project
//! change what those names point at:
//!
//! - [`rewrite_flow_refs`] rewrites the names in one Flow file in place,
//!   keeping its comments and layout: only the strings that change are
//!   touched. [`crate::apply_renames_to_flows`] (model renames) and
//!   [`rename_view_in_flows`] (view renames) are built on it.
//! - [`flow_steps_using`] lists the steps that name a view, a component (or
//!   anything inside it) or a connection, so a delete can say what it
//!   leaves behind. [`removed_flow_targets`] finds what a model change took
//!   away.

use std::collections::HashSet;

use hcl::edit::expr::Expression;
use hcl::edit::structure::{Block, Body};
use serde::{Deserialize, Serialize};

use crate::model::Model;
use crate::parse_flow;

/// Which kind of name a Flow step holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlowRefKind {
    /// `view = "<label>"`.
    View,
    /// An entry of `highlight { instances = [...] }`: a component key.
    Instance,
    /// An entry of `highlight { connections = [...] }`: `scope/label`.
    Connection,
}

/// Rewrites the names the steps of one Flow file hold. `rename` gets each
/// name with its kind and answers the new name, or `None` to keep it.
///
/// Only the strings that change are rewritten: comments, layout and every
/// other value keep their text. Returns `None` when nothing changed (so
/// callers write nothing).
///
/// # Errors
///
/// Returns the parse error when `hcl` is not valid HCL.
pub fn rewrite_flow_refs(
    hcl: &str,
    mut rename: impl FnMut(FlowRefKind, &str) -> Option<String>,
) -> anyhow::Result<Option<String>> {
    let mut body = hcl::edit::parser::parse_body(hcl)
        .map_err(|e| anyhow::anyhow!("failed to parse HCL for flows: {e}"))?;
    let mut changed = false;
    for flow in body.blocks_mut().filter(|b| b.has_ident("flow")) {
        for step in flow.body.blocks_mut().filter(|b| b.has_ident("step")) {
            changed |= rewrite_step(step, &mut rename);
        }
    }
    Ok(changed.then(|| body.to_string()))
}

fn rewrite_step(
    step: &mut Block,
    rename: &mut impl FnMut(FlowRefKind, &str) -> Option<String>,
) -> bool {
    let mut changed = false;
    if let Some(mut view) = step.body.get_attribute_mut("view") {
        changed |= rewrite_string(view.value_mut(), FlowRefKind::View, rename);
    }
    for highlight in step.body.blocks_mut().filter(|b| b.has_ident("highlight")) {
        changed |= rewrite_list(
            &mut highlight.body,
            "instances",
            FlowRefKind::Instance,
            rename,
        );
        changed |= rewrite_list(
            &mut highlight.body,
            "connections",
            FlowRefKind::Connection,
            rename,
        );
    }
    changed
}

fn rewrite_list(
    body: &mut Body,
    key: &str,
    kind: FlowRefKind,
    rename: &mut impl FnMut(FlowRefKind, &str) -> Option<String>,
) -> bool {
    let Some(mut attribute) = body.get_attribute_mut(key) else {
        return false;
    };
    let Expression::Array(items) = attribute.value_mut() else {
        return false;
    };
    let mut changed = false;
    for item in items.iter_mut() {
        changed |= rewrite_string(item, kind, rename);
    }
    changed
}

fn rewrite_string(
    value: &mut Expression,
    kind: FlowRefKind,
    rename: &mut impl FnMut(FlowRefKind, &str) -> Option<String>,
) -> bool {
    let Expression::String(text) = value else {
        return false;
    };
    match rename(kind, text.value()) {
        Some(next) if next != *text.value() => {
            *text.value_mut() = next;
            true
        }
        _ => false,
    }
}

/// Points every step of one Flow file that opens view `from` at view `to`.
///
/// Returns `None` when no step names `from`.
///
/// # Errors
///
/// Returns the parse error when `hcl` is not valid HCL.
pub fn rename_view_in_flows(hcl: &str, from: &str, to: &str) -> anyhow::Result<Option<String>> {
    rewrite_flow_refs(hcl, |kind, name| {
        (kind == FlowRefKind::View && name == from).then(|| to.to_owned())
    })
}

/// Something a Flow step can name, as a delete removes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "name", rename_all = "snake_case")]
pub enum FlowTarget {
    /// A view, by label.
    View(String),
    /// A component by key, or a system by label: it, every instance inside
    /// it, and every connection declared inside it.
    Component(String),
    /// A connection, by `scope/label`.
    Connection(String),
}

impl FlowTarget {
    /// Whether the name a step holds (of `kind`) points at this target.
    fn names(&self, kind: FlowRefKind, name: &str) -> bool {
        let name = name.trim_start_matches('/');
        match (self, kind) {
            (Self::View(label), FlowRefKind::View) => name == label,
            (Self::Component(key), FlowRefKind::Instance) => suffix_within(name, key).is_some(),
            (Self::Component(key), FlowRefKind::Connection) => name
                .rsplit_once('/')
                .is_some_and(|(scope, _)| suffix_within(scope, key).is_some()),
            (Self::Connection(path), FlowRefKind::Connection) => name == path,
            _ => false,
        }
    }
}

/// What follows `ancestor` in `key` when `key` is `ancestor` or lies inside
/// it: empty, or starting with `/`.
pub(crate) fn suffix_within<'a>(key: &'a str, ancestor: &str) -> Option<&'a str> {
    key.strip_prefix(ancestor.trim_start_matches('/'))
        .filter(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// One Flow step that names something a delete removes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlowStepUse {
    /// The Flow's label.
    pub flow: String,
    /// The Flow's display name: its `full_name`, or its label.
    pub flow_name: String,
    /// The step's label.
    pub step: String,
    /// The step's display title: its `full_name`, or its label.
    pub step_title: String,
    /// The names the step holds that point at the targets, in file order.
    pub refs: Vec<String>,
}

/// The steps of the Flow file with id `label` (its file name without
/// `.hcl`) that open or highlight any of `targets`, in reading order.
///
/// # Errors
///
/// Returns the parse error when `hcl` is not a valid Flow file.
pub fn flow_steps_using(
    hcl: &str,
    label: &str,
    targets: &[FlowTarget],
) -> anyhow::Result<Vec<FlowStepUse>> {
    let flow = parse_flow(hcl, label).map_err(|e| anyhow::anyhow!("{}", e.message))?;
    let mut uses = Vec::new();
    for step in &flow.steps {
        let instances = step.highlight.iter().flat_map(|h| &h.instances);
        let connections = step.highlight.iter().flat_map(|h| &h.connections);
        let refs: Vec<String> = step
            .view
            .iter()
            .map(|name| (FlowRefKind::View, name))
            .chain(instances.map(|name| (FlowRefKind::Instance, name)))
            .chain(connections.map(|name| (FlowRefKind::Connection, name)))
            .filter(|(kind, name)| targets.iter().any(|t| t.names(*kind, name)))
            .map(|(_, name)| name.clone())
            .collect();
        if refs.is_empty() {
            continue;
        }
        uses.push(FlowStepUse {
            flow: flow.label.clone(),
            flow_name: display_name(&flow.full_name, &flow.label),
            step: step.label.clone(),
            step_title: display_name(&step.full_name, &step.label),
            refs,
        });
    }
    Ok(uses)
}

/// What Flow steps can address in `before` and no longer can in `after`.
///
/// Each component key and each connection address (`scope/label`) that the
/// change took away, so a delete can list the steps it leaves pointing at
/// nothing.
#[must_use]
pub fn removed_flow_targets(before: &Model, after: &Model) -> Vec<FlowTarget> {
    let kept_keys: HashSet<String> = after.component_keys().into_iter().collect();
    let kept_connections: HashSet<String> = after.connection_addresses().into_iter().collect();
    let mut targets: Vec<FlowTarget> = before
        .component_keys()
        .into_iter()
        .filter(|key| !kept_keys.contains(key))
        .map(FlowTarget::Component)
        .collect();
    targets.extend(
        before
            .connection_addresses()
            .into_iter()
            .filter(|path| !path.is_empty() && !kept_connections.contains(path))
            .map(FlowTarget::Connection),
    );
    targets
}

/// [`removed_flow_targets`] for an edit that takes the model file from
/// `before` to `after`. Empty when either does not resolve.
#[must_use]
pub fn removed_flow_targets_between(before: &str, after: &str) -> Vec<FlowTarget> {
    let model = |content: &str| {
        crate::model_of_sources(&[crate::Source {
            filename: crate::PROJECT_MARKER.to_owned(),
            content: content.to_owned(),
        }])
    };
    match (model(before), model(after)) {
        (Some(before), Some(after)) => removed_flow_targets(&before, &after),
        _ => Vec::new(),
    }
}

fn display_name(full_name: &str, label: &str) -> String {
    let name = full_name.trim();
    if name.is_empty() {
        label.to_owned()
    } else {
        name.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Flow file with comments, odd spacing and a heredoc, which a rename
    /// must leave as it is.
    const FLOW: &str = r#"# The tour of the drone.
flow {
  full_name = "Drone tour"

  // Start wide.
  step "start" {
    view = "mission" # the whole mission
  }

  step "link" {
    full_name   = "The control link"
    view        = "quadcopter"
    description = <<-MD
      Keep **this** text.
    MD

    highlight {
      instances   = [
        "quadcopter/drone/fc",   # the flight controller
        "quadcopter/drone/fc/mcu",
      ]
      connections = ["quadcopter/drone/rc-link", "quadcopter/drone/fc/spi"]
    }
  }
}
"#;

    #[test]
    fn rename_view_rewrites_only_the_matching_view_names() {
        let renamed = rename_view_in_flows(FLOW, "quadcopter", "quad")
            .expect("valid")
            .expect("changed");
        assert_eq!(
            renamed,
            FLOW.replace(r#"view        = "quadcopter""#, r#"view        = "quad""#)
        );
    }

    #[test]
    fn a_view_no_step_opens_changes_nothing() {
        assert_eq!(
            rename_view_in_flows(FLOW, "elsewhere", "x").expect("valid"),
            None
        );
    }

    #[test]
    fn rewrite_reports_every_name_with_its_kind() {
        let mut seen = Vec::new();
        let unchanged = rewrite_flow_refs(FLOW, |kind, name| {
            seen.push((kind, name.to_owned()));
            None
        })
        .expect("valid");
        assert_eq!(unchanged, None);
        assert_eq!(
            seen,
            vec![
                (FlowRefKind::View, "mission".to_owned()),
                (FlowRefKind::View, "quadcopter".to_owned()),
                (FlowRefKind::Instance, "quadcopter/drone/fc".to_owned()),
                (FlowRefKind::Instance, "quadcopter/drone/fc/mcu".to_owned()),
                (
                    FlowRefKind::Connection,
                    "quadcopter/drone/rc-link".to_owned()
                ),
                (
                    FlowRefKind::Connection,
                    "quadcopter/drone/fc/spi".to_owned()
                ),
            ]
        );
    }

    #[test]
    fn invalid_hcl_is_an_error() {
        assert!(rename_view_in_flows("flow {", "a", "b").is_err());
    }

    #[test]
    fn steps_using_a_view() {
        let uses =
            flow_steps_using(FLOW, "tour", &[FlowTarget::View("mission".into())]).expect("valid");
        assert_eq!(
            uses,
            vec![FlowStepUse {
                flow: "tour".into(),
                flow_name: "Drone tour".into(),
                step: "start".into(),
                step_title: "start".into(),
                refs: vec!["mission".into()],
            }]
        );
    }

    #[test]
    fn steps_using_a_component_cover_what_is_inside_it() {
        let uses = flow_steps_using(
            FLOW,
            "tour",
            &[FlowTarget::Component("quadcopter/drone/fc".into())],
        )
        .expect("valid");
        assert_eq!(uses.len(), 1);
        assert_eq!(uses[0].step_title, "The control link");
        assert_eq!(
            uses[0].refs,
            vec![
                "quadcopter/drone/fc",
                "quadcopter/drone/fc/mcu",
                "quadcopter/drone/fc/spi",
            ]
        );
        // A key that only shares a prefix is another component.
        assert_eq!(
            flow_steps_using(
                FLOW,
                "tour",
                &[FlowTarget::Component("quadcopter/drone/f".into())]
            )
            .expect("valid"),
            Vec::new()
        );
    }

    #[test]
    fn steps_using_a_system_cover_everything_in_it() {
        let uses = flow_steps_using(FLOW, "tour", &[FlowTarget::Component("quadcopter".into())])
            .expect("valid");
        assert_eq!(uses.len(), 1);
        assert_eq!(uses[0].refs.len(), 4);
    }

    #[test]
    fn steps_using_a_connection() {
        let uses = flow_steps_using(
            FLOW,
            "tour",
            &[FlowTarget::Connection("quadcopter/drone/rc-link".into())],
        )
        .expect("valid");
        assert_eq!(uses.len(), 1);
        assert_eq!(uses[0].refs, vec!["quadcopter/drone/rc-link"]);
    }

    #[test]
    fn removed_targets_name_what_a_delete_took_away() {
        let model = |hcl: &str| {
            crate::compile(&[crate::Source {
                filename: "main.hcl".into(),
                content: hcl.into(),
            }])
            .model
            .expect("model")
        };
        let before = model(
            r#"
component "box" {
  leaf = true
  port "p" {}
}
system "s" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }
  connection "ab" {
    from = "a/p"
    to = "b/p"
  }
}
"#,
        );
        let after = model(
            r#"
component "box" {
  leaf = true
  port "p" {}
}
system "s" {
  instance "a" { source = "box" }
}
"#,
        );
        assert_eq!(
            removed_flow_targets(&before, &after),
            vec![
                FlowTarget::Component("s/b".into()),
                FlowTarget::Connection("s/ab".into()),
            ]
        );
        assert_eq!(removed_flow_targets(&before, &before), Vec::new());
    }

    /// A connection in the system (`ab`), one in a component placed once
    /// (`wire`) and one in a definition placed twice (`inner`).
    const SCOPES: &str = r#"
component "box" {
  leaf = true
  port "p" {}
}
component "rig" {
  instance "x" { source = "box" }
  instance "y" { source = "box" }
  connection "wire" {
    from = "x/p"
    to = "y/p"
  }
}
component "unit" {
  instance "x" { source = "box" }
  instance "y" { source = "box" }
  connection "inner" {
    from = "x/p"
    to = "y/p"
  }
}
system "s" {
  instance "a" { source = "box" }
  instance "rig" { source = "rig" }
  instance "u1" { source = "unit" }
  instance "u2" { source = "unit" }
  connection "ab" {
    from = "a/p"
    to = "rig/x/p"
  }
}
"#;

    #[test]
    fn rename_and_delete_agree_on_a_connections_address() {
        use crate::mutation::{ModelOp, RenameEffect, mutate_to_hcl};

        for (scope_path, label, addresses) in [
            ("s", "ab", &["s/ab"][..]),
            // A definition's connection is also known under the definition's
            // own name, which both report.
            ("s/rig", "wire", &["rig/wire", "s/rig/wire"][..]),
            ("s/u2", "inner", &["s/u1/inner", "s/u2/inner", "unit/inner"]),
        ] {
            let renamed = mutate_to_hcl(
                "main.hcl",
                SCOPES,
                &ModelOp::RenameConnection {
                    scope_path: scope_path.into(),
                    label: label.into(),
                    new_label: "renamed".into(),
                },
            )
            .expect("rename applies");
            let mut by_rename: Vec<String> = renamed
                .renames
                .into_iter()
                .filter_map(|effect| match effect {
                    RenameEffect::ConnectionPath { from, .. } => Some(from),
                    _ => None,
                })
                .collect();
            by_rename.sort();

            let deleted = mutate_to_hcl(
                "main.hcl",
                SCOPES,
                &ModelOp::DeleteConnectionByLabel {
                    label: label.into(),
                    scope_path: Some(scope_path.into()),
                    remove_ports: false,
                    ports: None,
                },
            )
            .expect("delete applies");
            let mut by_delete: Vec<String> =
                removed_flow_targets_between(SCOPES, &deleted.hcl.expect("applied"))
                    .into_iter()
                    .filter_map(|target| match target {
                        FlowTarget::Connection(path) => Some(path),
                        _ => None,
                    })
                    .collect();
            by_delete.sort();

            assert_eq!(by_rename, addresses, "rename of `{label}`");
            assert_eq!(by_delete, addresses, "delete of `{label}`");
        }
    }

    #[test]
    fn flow_targets_travel_as_tagged_json() {
        let target: FlowTarget =
            serde_json::from_str(r#"{"kind":"connection","name":"a/b"}"#).expect("json");
        assert_eq!(target, FlowTarget::Connection("a/b".into()));
    }
}
