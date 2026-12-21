//! Diagnostics for Flow files (`flows/*.hcl`), proposal 0008.
//!
//! A Flow names a view by label and highlights instances and connections of
//! that view's system. Nothing else in the compiler looks at those names, so
//! this is where a broken one is reported, even when nobody opens the Flow:
//!
//! - **E023**: the file does not hold exactly one Flow, or its label differs
//!   from the file name.
//! - **E024**: two steps of a Flow share a label.
//! - **E025**: a step names no view, or a view that does not exist.
//! - **E026**: a highlight names nothing of the requested kind in its view's
//!   system.
//! - **W025**: a Flow has no steps.
//! - **W026**: a step has no description.
//! - **W027**: a highlight exists, but the saved view does not show it.
//!
//! Visibility is judged on the saved view alone (placed nodes, hidden
//! connections), the same rules the player applies: a connection whose ends
//! sit inside placed ancestors is drawn between them, and a route that would
//! start and end on one node (or on a node and its descendant) is not drawn.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::diagnostics::{Diagnostic, DiagnosticCode};
use crate::model::{
    ComponentId, ComponentParent, ConnectionId, FlowDefinition, FlowStep, Model, SourceLine,
    ViewDefinition,
};

/// Diagnoses the Flow file `filename` (`flows/<label>.hcl`) with `content`,
/// against the compiled `model` and the project's saved `views` by label.
///
/// A file that does not parse is reported as **E000**, as a view file is.
#[must_use]
pub(crate) fn validate_flow_file(
    model: &Model,
    views: &HashMap<String, ViewDefinition>,
    filename: &str,
    content: &str,
) -> Vec<Diagnostic> {
    let file = PathBuf::from(filename);
    let flows = match crate::parse_flows(content) {
        Ok(flows) => flows,
        Err(error) => {
            return vec![diagnostic(
                DiagnosticCode::E000,
                &file,
                SourceLine(error.line),
                format!("{filename}: {}", error.message),
            )];
        }
    };
    let mut diagnostics = Vec::new();
    let [flow] = flows.as_slice() else {
        let line = flows.get(1).map(|flow| flow.line).unwrap_or_default();
        diagnostics.push(diagnostic(
            DiagnosticCode::E023,
            &file,
            line,
            format!(
                "{filename}: must contain exactly one `flow` block, found {}",
                flows.len()
            ),
        ));
        return diagnostics;
    };
    let stem = Path::new(filename)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    if flow.label != stem {
        diagnostics.push(diagnostic(
            DiagnosticCode::E023,
            &file,
            flow.line,
            format!(
                "{filename}: flow label `{}` does not match filename stem `{stem}`",
                flow.label
            ),
        ));
    }
    validate_flow(model, views, flow, &file, &mut diagnostics);
    diagnostics
}

fn validate_flow(
    model: &Model,
    views: &HashMap<String, ViewDefinition>,
    flow: &FlowDefinition,
    file: &Path,
    diagnostics: &mut Vec<Diagnostic>,
) {
    if flow.steps.is_empty() {
        diagnostics.push(diagnostic(
            DiagnosticCode::W025,
            file,
            flow.line,
            format!("flow `{}` has no steps", flow.label),
        ));
    }
    let mut seen = HashSet::new();
    for step in &flow.steps {
        if !seen.insert(step.label.as_str()) {
            diagnostics.push(diagnostic(
                DiagnosticCode::E024,
                file,
                step.line,
                format!(
                    "flow `{}` has more than one step labeled `{}`",
                    flow.label, step.label
                ),
            ));
        }
        if step.description.trim().is_empty() {
            diagnostics.push(diagnostic(
                DiagnosticCode::W026,
                file,
                step.line,
                format!(
                    "flow `{}` step `{}` has no description",
                    flow.label, step.label
                ),
            ));
        }
        validate_step(model, views, flow, step, file, diagnostics);
    }
}

fn validate_step(
    model: &Model,
    views: &HashMap<String, ViewDefinition>,
    flow: &FlowDefinition,
    step: &FlowStep,
    file: &Path,
    diagnostics: &mut Vec<Diagnostic>,
) {
    let at = format!("flow `{}` step `{}`", flow.label, step.label);
    if step.view.is_empty() {
        diagnostics.push(diagnostic(
            DiagnosticCode::E025,
            file,
            step.line,
            format!("{at} does not name a view"),
        ));
        return;
    }
    let Some(view) = views.get(&step.view) else {
        diagnostics.push(diagnostic(
            DiagnosticCode::E025,
            file,
            step.line,
            format!("{at} names the view `{}`, which does not exist", step.view),
        ));
        return;
    };
    // A view that names no known system has nothing to resolve against; the
    // view's own diagnostics already say so.
    if !model.systems.iter().any(|s| s.label == view.system) {
        return;
    }
    let Some(highlight) = &step.highlight else {
        return;
    };
    let scope = ViewScope::new(model, view);
    for key in &highlight.instances {
        match scope.instance(key) {
            Target::Missing => diagnostics.push(diagnostic(
                DiagnosticCode::E026,
                file,
                highlight.line,
                format!(
                    "{at} highlights the instance `{key}`, which is not in the system `{}` of view `{}`",
                    view.system, view.label
                ),
            )),
            Target::Hidden => diagnostics.push(diagnostic(
                DiagnosticCode::W027,
                file,
                highlight.line,
                format!(
                    "{at} highlights the instance `{key}`, which view `{}` does not place",
                    view.label
                ),
            )),
            Target::Shown => {}
        }
    }
    for path in &highlight.connections {
        match scope.connection(path) {
            Target::Missing => diagnostics.push(diagnostic(
                DiagnosticCode::E026,
                file,
                highlight.line,
                format!(
                    "{at} highlights the connection `{path}`, which is not in the system `{}` of view `{}`",
                    view.system, view.label
                ),
            )),
            Target::Hidden => diagnostics.push(diagnostic(
                DiagnosticCode::W027,
                file,
                highlight.line,
                format!(
                    "{at} highlights the connection `{path}`, which view `{}` does not draw",
                    view.label
                ),
            )),
            Target::Shown => {}
        }
    }
}

/// What a view makes of a name a step holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Target {
    /// Names nothing in the view's system.
    Missing,
    /// Exists, but the saved view does not show it.
    Hidden,
    /// Drawn in the view.
    Shown,
}

/// A view over the model: which components it places and which connections
/// it hides, resolved once for all of a step's highlights.
struct ViewScope<'a> {
    model: &'a Model,
    prefix: String,
    keys: Vec<String>,
    placed: HashSet<usize>,
    hidden: HashSet<&'a str>,
}

impl<'a> ViewScope<'a> {
    fn new(model: &'a Model, view: &'a ViewDefinition) -> Self {
        let keys = model.component_keys();
        let placed = view
            .nodes
            .iter()
            .filter_map(|node| {
                let key = node.component.trim_start_matches('/');
                keys.iter().position(|candidate| candidate == key)
            })
            .collect();
        Self {
            model,
            prefix: format!("{}/", view.system),
            keys,
            placed,
            hidden: view
                .connections
                .iter()
                .filter(|layout| layout.hidden)
                .map(|layout| layout.connection.as_str())
                .collect(),
        }
    }

    fn in_system(&self, index: usize) -> bool {
        self.keys
            .get(index)
            .is_some_and(|key| key.starts_with(&self.prefix))
    }

    fn instance(&self, key: &str) -> Target {
        let Some(index) = self.keys.iter().position(|candidate| candidate == key) else {
            return Target::Missing;
        };
        if !self.in_system(index) {
            return Target::Missing;
        }
        if self.placed.contains(&index) {
            Target::Shown
        } else {
            Target::Hidden
        }
    }

    fn connection(&self, path: &str) -> Target {
        if !path.starts_with(&self.prefix) {
            return Target::Missing;
        }
        let found = (0..self.model.connections.len())
            .map(ConnectionId)
            .find(|id| {
                self.model
                    .connection_ref(*id)
                    .is_some_and(|r| format!("{}/{}", r.scope_path, r.label) == path)
            });
        let Some(id) = found else {
            return Target::Missing;
        };
        if self.is_drawn(id) {
            Target::Shown
        } else {
            Target::Hidden
        }
    }

    /// Walks from `owner` up to the first placed component of the system,
    /// counting the steps taken (0 means the component itself is placed).
    fn visible_ancestor(&self, owner: ComponentId) -> Option<(usize, usize)> {
        let mut current = owner.0;
        let mut depth = 0;
        let mut visited = HashSet::new();
        loop {
            if !visited.insert(current) {
                return None;
            }
            if self.placed.contains(&current) && self.in_system(current) {
                return Some((current, depth));
            }
            match self.model.components.get(current)?.parent? {
                ComponentParent::Component(parent) => current = parent.0,
                ComponentParent::System(_) => return None,
            }
            depth = depth.saturating_add(1);
        }
    }

    /// Whether `ancestor` lies strictly above `node`.
    fn is_ancestor_of(&self, ancestor: usize, node: usize) -> bool {
        let mut visited = HashSet::new();
        let mut current = self
            .model
            .components
            .get(node)
            .and_then(|component| component.parent);
        while let Some(ComponentParent::Component(parent)) = current {
            if parent.0 == ancestor {
                return true;
            }
            if !visited.insert(parent.0) {
                return false;
            }
            current = self
                .model
                .components
                .get(parent.0)
                .and_then(|component| component.parent);
        }
        false
    }

    /// The projection rules of the Modeling canvas (`connectionProjection.ts`):
    /// both ends need a placed ancestor; a delegation edge needs both ends
    /// placed themselves; a projected route must join two unrelated nodes;
    /// and the view may hide a (non-delegation) connection by name.
    fn is_drawn(&self, id: ConnectionId) -> bool {
        let Some(connection) = self.model.connection(id) else {
            return false;
        };
        let from = self.visible_ancestor(connection.from.component);
        let to = self.visible_ancestor(connection.to.component);
        let (Some((from, from_depth)), Some((to, to_depth))) = (from, to) else {
            return false;
        };
        if connection.is_delegation {
            return from_depth == 0 && to_depth == 0;
        }
        if self.hidden.contains(connection.label.as_str()) {
            return false;
        }
        if from_depth == 0 && to_depth == 0 {
            return true;
        }
        from != to && !self.is_ancestor_of(from, to) && !self.is_ancestor_of(to, from)
    }
}

fn diagnostic(code: DiagnosticCode, file: &Path, line: SourceLine, message: String) -> Diagnostic {
    Diagnostic {
        code,
        file: Some(file.to_path_buf()),
        line: line.0,
        message,
    }
}
