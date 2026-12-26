//! Validators: the scripts under `scripts/validators/`, whose problems are
//! compiler warnings.

use std::path::{Path, PathBuf};

use super::{LIMITS, Project, ScriptRun};
use crate::{Diagnostic, DiagnosticCode, Source, is_validator_source, relative_name};

/// Runs every validator among `sources` ([`is_validator_source`]) and returns
/// what they found: one [`DiagnosticCode::W028`] for each problem, validators
/// in the order of their names.
///
/// [`compile`](crate::compile) does not do this, because it also runs in the
/// web server, which must not run scripts. Call it next to `compile`, with the
/// scripts ([`script_files`](crate::script_files)) among the sources.
///
/// The names of `sources` start with `root`, the project's directory (empty
/// when they are relative to the project), and so do the diagnostics'. Scripts
/// see project-relative names.
///
/// Validators only run on a model without errors. The compiler reports those.
#[must_use]
#[tracing::instrument(skip_all, fields(source_count = sources.len()))]
pub fn run_validators(root: &Path, sources: &[Source]) -> Vec<Diagnostic> {
    let mut sources: Vec<Source> = sources
        .iter()
        .filter_map(|source| {
            Some(Source {
                filename: relative_name(root, Path::new(&source.filename))?,
                content: source.content.clone(),
            })
        })
        .collect();
    sources.sort_by(|a, b| a.filename.cmp(&b.filename));
    let validators: Vec<&Source> = sources
        .iter()
        .filter(|source| is_validator_source(&source.filename))
        .collect();
    if validators.is_empty() {
        return Vec::new();
    }
    let project = Project::new(&sources);
    let Ok(model) = project.model() else {
        return Vec::new();
    };
    validators
        .into_iter()
        .flat_map(|validator| {
            let run = model.run(validator, LIMITS);
            validator_warnings(&validator.filename, run)
        })
        .map(|mut warning| {
            warning.file = warning.file.map(|file| root.join(file));
            warning
        })
        .collect()
}

/// `text` without line breaks and other control characters. A diagnostic takes
/// one line, and the CLI prints it to a terminal, which would obey them.
fn one_line(text: &str) -> String {
    let parts = text.split(char::is_control).map(str::trim);
    let parts: Vec<&str> = parts.filter(|part| !part.is_empty()).collect();
    parts.join(" ")
}

/// The problems of `run`, a run of `validator`, as compiler warnings: one
/// [`DiagnosticCode::W028`] each. They name project-relative files, and the
/// validator in the message when they point elsewhere.
///
/// For callers that run validators one by one with
/// [`run_script`](crate::run_script); [`run_validators`] does both.
#[must_use]
pub fn validator_warnings(validator: &str, run: ScriptRun) -> Vec<Diagnostic> {
    run.problems
        .into_iter()
        .map(|problem| {
            let mut message = one_line(&problem.message);
            if message.is_empty() {
                "failed without a message".clone_into(&mut message);
            }
            let file = problem.file.as_deref().unwrap_or(validator);
            if file != validator {
                message = format!("{message} (`{validator}`)");
            }
            Diagnostic {
                file: Some(PathBuf::from(file)),
                line: problem.line,
                ..Diagnostic::warning(DiagnosticCode::W028, message)
            }
        })
        .collect()
}
