//! Validators: the scripts under `scripts/validators/`, whose problems are
//! compiler warnings.

use std::collections::VecDeque;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use super::{LIMITS, Limits, Project, Reached, ScriptProblem, ScriptRun, countdown, run_script};
use crate::{
    Diagnostic, DiagnosticCode, Source, directory_name, is_validator_source, relative_name,
};

/// How many validators of a project run. They start by themselves for everyone
/// who opens it, so neither their number nor their time is without a limit. The
/// web app has the same number (`web/src/ProjectModel.svelte.ts`).
const MAX_VALIDATORS: usize = 100;

/// How much longer validators are waited for than they have. The engine stops
/// most of them by itself in that time, and then what they reported is known.
const GRACE: Duration = Duration::from_secs(1);

/// How many problems of one validator are warnings, and the last one, which may
/// say why the validator was stopped.
const MAX_WARNINGS: usize = 100;

/// How many characters of a problem's message a warning has.
const MAX_MESSAGE: usize = 1_000;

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
/// see project-relative names, and the directory's as the project's unless its
/// `project` block gives it one.
///
/// Validators only run on a model without errors, which the compiler reports,
/// and not without a [`PROJECT_MARKER`](crate::PROJECT_MARKER). They have the
/// time of one script altogether, whatever they do; [`skipped_validators`]
/// reports those that do not get to run.
#[must_use]
#[tracing::instrument(skip_all, fields(source_count = sources.len()))]
pub fn run_validators(root: &Path, sources: &[Source]) -> Vec<Diagnostic> {
    static RUNNER: Runner = Runner::new();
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
    let validators: Vec<Source> = sources
        .iter()
        .filter(|source| is_validator_source(&source.filename))
        .cloned()
        .collect();
    if validators.is_empty() {
        return Vec::new();
    }
    let project = Project::new(&directory_name(root), &sources);
    RUNNER
        .run(project, validators, LIMITS)
        .into_iter()
        .map(|mut warning| {
            warning.file = warning.file.map(|file| root.join(file));
            warning
        })
        .collect()
}

/// Runs validators on a thread of their own, like the web app does in a worker
/// (`web/src/scripts/runScript.ts`).
///
/// The engine cannot be stopped inside its built-in functions, of which some
/// never end (`[].join.call({ length: 2 ** 53 })`). Neither can a thread, so it
/// is left behind when the time is up. While it is still running, no validator
/// does: each change in an editor or `rhizome watch` could add another one.
pub(super) struct Runner {
    left_behind: Mutex<Vec<(String, JoinHandle<()>)>>,
}

impl Runner {
    pub(super) const fn new() -> Self {
        Self {
            left_behind: Mutex::new(Vec::new()),
        }
    }

    /// The validators that are still running although nobody waits for them.
    fn left_behind(&self) -> MutexGuard<'_, Vec<(String, JoinHandle<()>)>> {
        let validators = self.left_behind.lock();
        let mut validators = validators.unwrap_or_else(PoisonError::into_inner);
        validators.retain(|(_, thread)| !thread.is_finished());
        validators
    }

    /// Runs `validators` one after the other, all of them within the time of
    /// `limits`, and returns their warnings.
    pub(super) fn run(
        &self,
        project: Project,
        validators: Vec<Source>,
        limits: Limits,
    ) -> Vec<Diagnostic> {
        let mut waiting: VecDeque<String> = validators.iter().map(|v| v.filename.clone()).collect();
        let left_behind = self.left_behind();
        if !left_behind.is_empty() {
            let problem = ScriptProblem::error(
                "no validator ran: this one is still running from before and cannot be stopped. \
                 Restart Rhizome to end it",
            );
            let validators = left_behind.iter();
            return validators
                .map(|(validator, _)| warning(validator, &problem))
                .collect();
        }
        drop(left_behind);

        let time_left = countdown(limits.time.saturating_add(GRACE));
        let (report, reports) = mpsc::channel();
        let work = move || run_all(&project, &validators, limits, &report);
        let thread = match thread::Builder::new().spawn(work) {
            Ok(thread) => thread,
            Err(error) => {
                let problem = ScriptProblem::error(format!("no validator ran: {error}"));
                let first = waiting.front();
                return first.map(|v| warning(v, &problem)).into_iter().collect();
            }
        };
        let mut warnings = Vec::new();
        loop {
            match reports.recv_timeout(time_left()) {
                Ok(found) => warnings.extend(found),
                Err(RecvTimeoutError::Disconnected) => return warnings,
                Err(RecvTimeoutError::Timeout) => break,
            }
            waiting.pop_front();
        }
        if let Some(validator) = waiting.pop_front() {
            let problem = ScriptProblem::error(Reached::Time.to_string());
            warnings.push(warning(&validator, &problem));
            self.left_behind().push((validator, thread));
        }
        warnings.extend(skipped_validators(waiting.into_iter()));
        warnings
    }
}

/// Runs `validators` and reports the warnings of one after the other, and then
/// of those that did not run. There are none if the model has errors.
fn run_all(
    project: &Project,
    validators: &[Source],
    limits: Limits,
    report: &Sender<Vec<Diagnostic>>,
) {
    let Ok(model) = project.model() else {
        return;
    };
    let time_left = countdown(limits.time);
    let mut ran = 0_usize;
    for validator in validators.iter().take(MAX_VALIDATORS) {
        let time = time_left();
        if time.is_zero() {
            break;
        }
        // Whatever a script does to the engine is a problem of that script.
        let run = catch_unwind(AssertUnwindSafe(|| {
            model.run(validator, Limits { time, ..limits })
        }));
        let run = run.unwrap_or_else(|_| {
            ScriptRun::failed(ScriptProblem::error("the script broke the script engine"))
        });
        let warnings = validator_warnings(&validator.filename, &condensed(run));
        if report.send(warnings).is_err() {
            // Nobody waits for this thread any more.
            return;
        }
        ran = ran.saturating_add(1);
    }
    let skipped = validators.iter().skip(ran).map(|v| &v.filename);
    let _ = report.send(skipped_validators(skipped).into_iter().collect());
}

/// The compiler warning for `validators` that did not run because there are too
/// many or the others took too long, if there are any.
///
/// For callers that run validators one by one, like [`validator_warnings`].
#[must_use]
pub fn skipped_validators(
    mut validators: impl Iterator<Item = impl Into<PathBuf>>,
) -> Option<Diagnostic> {
    let first = validators.next()?;
    let more = match validators.count() {
        0 => String::new(),
        count => format!(" and {count} more"),
    };
    let message = format!(
        "this validator{more} did not run: a project can have {MAX_VALIDATORS} validators, \
         which share {} seconds",
        LIMITS.time.as_secs()
    );
    Some(Diagnostic {
        file: Some(first.into()),
        ..Diagnostic::warning(DiagnosticCode::W028, message)
    })
}

/// The start of `text` without line breaks and other control characters. A
/// diagnostic takes one line, and the CLI prints it to a terminal, which would
/// obey them.
fn one_line(text: &str) -> String {
    let parts = text.split(char::is_control).map(str::trim);
    let parts: Vec<&str> = parts.filter(|part| !part.is_empty()).collect();
    let mut line = parts.join(" ");
    if let Some((end, _)) = line.char_indices().nth(MAX_MESSAGE) {
        line.truncate(end);
        line.push('…');
    }
    line
}

/// Runs the validator `path` like [`run_script`](crate::run_script), and returns
/// what [`validator_warnings`] needs of its run.
#[must_use]
pub fn run_validator(name: &str, sources: &[Source], path: &str) -> ScriptRun {
    condensed(run_script(name, sources, path))
}

/// `run` without what a validator printed and generated, and without the
/// problems that are too many: one more says how many they were.
fn condensed(run: ScriptRun) -> ScriptRun {
    let last = run.problems.len().saturating_sub(1);
    let left_out = last.saturating_sub(MAX_WARNINGS);
    let mut problems: Vec<ScriptProblem> = (0..)
        .zip(run.problems)
        .filter(|(index, _)| *index < MAX_WARNINGS || *index == last)
        .map(|(_, problem)| ScriptProblem {
            message: one_line(&problem.message),
            ..problem
        })
        .collect();
    if left_out > 0 {
        let message = format!("this validator found more problems: {left_out} are not listed");
        problems.push(ScriptProblem::error(message));
    }
    ScriptRun {
        passed: run.passed,
        problems,
        ..ScriptRun::default()
    }
}

/// The problems of `run`, a run of `validator`, as compiler warnings: one
/// [`DiagnosticCode::W028`] each.
///
/// They name project-relative files, and the validator in the message when they
/// point elsewhere.
///
/// For callers that run validators one by one with [`run_validator`];
/// [`run_validators`] does both.
#[must_use]
pub fn validator_warnings(validator: &str, run: &ScriptRun) -> Vec<Diagnostic> {
    let problems = run.problems.iter();
    problems
        .map(|problem| warning(validator, problem))
        .collect()
}

fn warning(validator: &str, problem: &ScriptProblem) -> Diagnostic {
    let mut message = one_line(&problem.message);
    if message.is_empty() {
        "failed without a message".clone_into(&mut message);
    }
    let file = problem.file.as_deref().unwrap_or(validator);
    if file != validator {
        message = format!("{message} (`{}`)", one_line(validator));
    }
    Diagnostic {
        file: Some(PathBuf::from(file)),
        line: problem.line,
        ..Diagnostic::warning(DiagnosticCode::W028, message)
    }
}
