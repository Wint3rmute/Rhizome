//! Diagnostics for Flow files (`flows/*.hcl`), proposal 0008.
//!
//! A Flow names a view by label and highlights instances and connections of
//! that view's system. Nothing else in the compiler looks at those names, so
//! this is where a broken one is reported, even when nobody opens the Flow:
//!
//! - **E023**: the file is not exactly one `flow` block without a label (the
//!   file name is the Flow's id).
//! - **E024**: two steps of a Flow share a label.
//! - **E025**: a step names no view, or a view that does not exist.
//! - **E026**: a highlight names nothing of the requested kind in its view's
//!   system.
//! - **W025**: a Flow has no steps.
//! - **W026**: a step has no description.
//! - **W027**: a highlight exists, but the saved view does not show it.
//!
//! Visibility is judged on the saved view alone, by the rules that views are
//! drawn with ([`ViewScope`]).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::FlowParseErrorKind;
use crate::diagnostics::{Diagnostic, DiagnosticCode};
use crate::model::{FlowDefinition, FlowStep, Model, SourceLine, ViewDefinition};
use crate::view::ViewScope;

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
    // The file name is the Flow's id.
    let id = Path::new(filename)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    let flow = match crate::parse_flow(content, &id) {
        Ok(flow) => flow,
        Err(error) => {
            let code = match error.kind {
                FlowParseErrorKind::FileShape => DiagnosticCode::E023,
                FlowParseErrorKind::Syntax => DiagnosticCode::E000,
            };
            return vec![diagnostic(
                code,
                &file,
                SourceLine(error.line),
                format!("{filename}: {}", error.message),
            )];
        }
    };
    let mut diagnostics = Vec::new();
    validate_flow(model, views, &flow, &file, &mut diagnostics);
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
    let Some(named) = &step.view else {
        diagnostics.push(diagnostic(
            DiagnosticCode::E025,
            file,
            step.line,
            format!("{at} does not name a view"),
        ));
        return;
    };
    let Some(view) = views.get(named) else {
        diagnostics.push(diagnostic(
            DiagnosticCode::E025,
            file,
            step.line,
            format!("{at} names the view `{named}`, which does not exist"),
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
        let shown = scope.component(key).map(|id| scope.places(id));
        match shown {
            None => diagnostics.push(diagnostic(
                DiagnosticCode::E026,
                file,
                highlight.line,
                format!(
                    "{at} highlights the instance `{key}`, which is not in the system `{}` of view `{}`",
                    view.system, view.label
                ),
            )),
            Some(false) => diagnostics.push(diagnostic(
                DiagnosticCode::W027,
                file,
                highlight.line,
                format!(
                    "{at} highlights the instance `{key}`, which view `{}` does not place",
                    view.label
                ),
            )),
            Some(true) => {}
        }
    }
    let addresses = model.connection_addresses();
    for path in &highlight.connections {
        let shown = addresses
            .iter()
            .zip(&model.connections)
            .find(|(address, connection)| {
                *address == path && scope.contains(connection.from.component)
            })
            .map(|(_, connection)| !scope.hides(connection) && scope.ends(connection).is_some());
        match shown {
            None => diagnostics.push(diagnostic(
                DiagnosticCode::E026,
                file,
                highlight.line,
                format!(
                    "{at} highlights the connection `{path}`, which is not in the system `{}` of view `{}`",
                    view.system, view.label
                ),
            )),
            Some(false) => diagnostics.push(diagnostic(
                DiagnosticCode::W027,
                file,
                highlight.line,
                format!(
                    "{at} highlights the connection `{path}`, which view `{}` does not draw",
                    view.label
                ),
            )),
            Some(true) => {}
        }
    }
}

fn diagnostic(code: DiagnosticCode, file: &Path, line: SourceLine, message: String) -> Diagnostic {
    Diagnostic {
        target: None,
        code,
        file: Some(file.to_path_buf()),
        line: line.0,
        message,
    }
}
