//! Project scripts: `JavaScript` files under `scripts/` that check the model
//! or generate something from it (`SPEC/scripts.md`).
//!
//! [`run_script`] evaluates one with `QuickJS`, which is compiled into this
//! crate, [`run_validators`] all of those that belong to compiling the project.
//! The web app calls them in the browser, through WebAssembly, the CLI and the
//! language server natively. No route of the web server may call them: scripts
//! are its users' code, and the engine is C code that would run in the server's
//! own process.
//!
//! A script sees the model through the objects `api.js` builds, can import the
//! other files under `scripts/` (`modules.rs`) and has no way to reach files,
//! the network or the clock. What it does comes back as a [`ScriptRun`].
//!
//! The result depends on nothing but the sources: what differs between runs
//! (`Date`, `Math.random()`) is not there, every platform computes with the
//! same math functions (`math.rs`), and the limit on how much a script may do
//! counts the engine's steps. Some steps take long (copying a large string is
//! one), so there is also a limit on time, which only such scripts reach.
//!
//! A script that reaches a limit has failed, like one that throws: it must
//! never take the program down or leave the caller without a [`ScriptRun`].

mod math;
mod memory;
mod model_data;
mod modules;
mod validators;

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::Duration;

use rquickjs::context::{EvalOptions, intrinsic};
use rquickjs::{
    CatchResultExt as _, CaughtError, Coerced, Context, Ctx, Exception, Function, Module, Object,
    Persistent, Runtime, Value,
};
use serde::{Deserialize, Serialize};

use crate::{
    CompileResult, Diagnostic, PROJECT_MARKER, Source, compile, is_docs_source, is_script_source,
};
use memory::{Limited, Memory};
use model_data::{ModelData, Place};
use modules::Modules;
pub use validators::{run_validator, run_validators, skipped_validators, validator_warnings};

/// `api.js`, which evaluates to a function of the model and the host.
const API: &str = include_str!("api.js");

/// `TypeScript` declarations of what a script can use.
pub const SCRIPT_API_TYPES: &str = include_str!("api.d.ts");

/// The name `api.js` has in stack traces.
const API_FILE: &str = "rhizome";

const MEGABYTE: usize = 1024 * 1024;

/// How much a script may do before it is stopped.
#[derive(Clone, Copy)]
struct Limits {
    /// How often the engine may ask whether to go on. It asks every 10,000 loop
    /// turns and calls.
    interrupts: u32,
    /// How long it may take. The engine has to ask for this to be noticed.
    time: Duration,
    /// Bytes it may allocate, on top of what the model takes.
    memory: usize,
}

/// 50 million loop turns and calls, which is the same wherever the script runs,
/// and enough time that scripts reach that limit first.
const LIMITS: Limits = Limits {
    interrupts: 5_000,
    time: Duration::from_secs(30),
    memory: 64 * MEGABYTE,
};

/// Stack a script may use, for at least 230 nested calls.
///
/// Running out of the real stack would end the whole program instead of
/// raising an exception. The smallest one is that of a Web Worker in Safari:
/// 512 KiB, of which a call takes four times what the engine counts, since it
/// only sees the stack that WebAssembly programs manage themselves. The native
/// limit allows a few more calls, so that a script that works in the browser
/// works everywhere.
const MAX_STACK: usize = if cfg!(target_arch = "wasm32") {
    64 * 1024
} else {
    256 * 1024
};

/// Bytes a script may print, report and write altogether.
const MAX_OUTPUT: usize = 4 * MEGABYTE;

/// What each line, problem and file counts on top of its text. Empty ones take
/// memory as well.
const ENTRY_OUTPUT: usize = 64;

/// How serious something a script said is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum ScriptLevel {
    /// Plain output (`console.log`).
    Log,
    /// Worth a look; the script still passes.
    Warning,
    /// The script fails.
    Error,
}

/// Something wrong: reported by the script (`report.error`, `report.warning`)
/// or an exception it did not catch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ScriptProblem {
    /// [`ScriptLevel::Error`] or [`ScriptLevel::Warning`].
    pub level: ScriptLevel,
    /// What is wrong.
    pub message: String,
    /// Path of the model element it is about, if the script named one.
    pub element: Option<String>,
    /// File to look at: where the element is declared, or the script itself
    /// for an exception.
    pub file: Option<String>,
    /// 1-based line in [`Self::file`].
    pub line: Option<u32>,
}

impl ScriptProblem {
    fn error(message: impl Into<String>) -> Self {
        Self {
            level: ScriptLevel::Error,
            message: message.into(),
            element: None,
            file: None,
            line: None,
        }
    }
}

/// One `console` call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ScriptLogEntry {
    /// How it was printed.
    pub level: ScriptLevel,
    /// The printed text.
    pub text: String,
}

/// A file the script generated (`output.file`). It is part of the result and
/// not saved anywhere.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ScriptOutputFile {
    /// File name, without a directory.
    pub name: String,
    /// The text of the file.
    pub content: String,
}

/// What running a script came to.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ScriptRun {
    /// Whether the script ended without any error-level problem.
    pub passed: bool,
    /// Problems, in the order they were found.
    pub problems: Vec<ScriptProblem>,
    /// `console` output, in order.
    pub log: Vec<ScriptLogEntry>,
    /// Generated files, in the order they were first written.
    pub files: Vec<ScriptOutputFile>,
}

impl ScriptRun {
    fn failed(problem: ScriptProblem) -> Self {
        Self {
            problems: vec![problem],
            ..Self::default()
        }
    }
}

/// Runs the script `path` (`scripts/<name>.js`, one of `sources`) on the model
/// that `sources` compile to. `name` is what the project is called unless its
/// `project` block gives it one.
///
/// It can import the other files under `scripts/`. Files that are no part of
/// the model (views, Flows, a README) may be among the sources and make no
/// difference, nor does the order of the sources.
///
/// Whatever goes wrong is part of the result: a script that throws, one that
/// does not end, a model with errors.
#[must_use]
#[tracing::instrument(skip(sources), fields(source_count = sources.len()))]
pub fn run_script(name: &str, sources: &[Source], path: &str) -> ScriptRun {
    let Some(script) = sources
        .iter()
        .find(|source| source.filename == path && is_script_source(path))
    else {
        return ScriptRun::failed(ScriptProblem::error(format!("there is no script `{path}`")));
    };

    let project = Project::new(name, sources);
    match project.model() {
        Ok(model) => model.run(script, LIMITS),
        Err(problem) => ScriptRun::failed(problem),
    }
}

/// A project as scripts work with it.
struct Project {
    modules: Modules,
    /// What the model is made of and documented with.
    sources: Vec<Source>,
    compiled: CompileResult,
}

/// A [`Project`] whose model compiles.
struct ScriptModel<'a> {
    modules: &'a Modules,
    data: ModelData<'a>,
}

impl Project {
    fn new(name: &str, sources: &[Source]) -> Self {
        let modules = Modules::new(sources);
        let sources: Vec<Source> = sources
            .iter()
            .filter(|source| source.filename == PROJECT_MARKER || is_docs_source(&source.filename))
            .cloned()
            .collect();
        let mut compiled = compile(&sources);
        if let Some(model) = &mut compiled.model
            && model.project.name.is_empty()
        {
            name.clone_into(&mut model.project.name);
        }
        Self {
            modules,
            sources,
            compiled,
        }
    }

    /// The model, or why scripts cannot run on it.
    fn model(&self) -> Result<ScriptModel<'_>, ScriptProblem> {
        // Without its file, there would be an empty model.
        if !self.sources.iter().any(|s| s.filename == PROJECT_MARKER) {
            return Err(ScriptProblem::error(format!(
                "the script did not run: the project has no `{PROJECT_MARKER}`"
            )));
        }
        let CompileResult { model, diagnostics } = &self.compiled;
        let error = diagnostics.iter().find(|d| d.is_error());
        match (model.as_ref(), error) {
            (Some(model), None) => Ok(ScriptModel {
                modules: &self.modules,
                data: ModelData::new(model, &self.sources),
            }),
            (_, error) => Err(model_has_errors(error)),
        }
    }
}

impl ScriptModel<'_> {
    /// Runs `script` to its end.
    fn run(&self, script: &Source, limits: Limits) -> ScriptRun {
        let recorder = Rc::new(RefCell::new(Recorder::default()));
        if let Err(problem) = execute(script, self.modules, &self.data, limits, &recorder) {
            recorder.borrow_mut().run.problems.push(problem);
        }
        let mut run = recorder.take().run;
        run.passed = run.problems.iter().all(|p| p.level != ScriptLevel::Error);
        run
    }
}

/// Scripts only see models that compile.
fn model_has_errors(error: Option<&Diagnostic>) -> ScriptProblem {
    let mut problem = ScriptProblem::error("the script did not run: the model has errors");
    if let Some(error) = error {
        problem.message = format!("{}: {}", problem.message, error.message);
        problem.file = error
            .file
            .as_ref()
            .map(|f| f.to_string_lossy().into_owned());
        problem.line = error.line;
    }
    problem
}

/// What a script has said so far. Lives on the Rust side, so that it survives
/// a script that is stopped or runs out of memory.
#[derive(Default)]
struct Recorder {
    run: ScriptRun,
    size: usize,
}

impl Recorder {
    /// Counts an entry of `texts`.
    fn count(&mut self, texts: &[&str]) {
        self.size = texts
            .iter()
            .map(|text| text.len())
            .fold(self.size, usize::saturating_add)
            .saturating_add(ENTRY_OUTPUT);
    }

    const fn is_full(&self) -> bool {
        self.size > MAX_OUTPUT
    }

    /// Makes room for an entry of `texts`, or says why there is none.
    fn grow(&mut self, texts: &[&str]) -> Result<(), String> {
        self.count(texts);
        if self.is_full() {
            return Err(Reached::Output.to_string());
        }
        Ok(())
    }

    fn log(&mut self, level: &str, text: String) -> Result<(), String> {
        self.grow(&[&text])?;
        let level = level_named(level);
        self.run.log.push(ScriptLogEntry { level, text });
        Ok(())
    }

    fn problem(&mut self, problem: ScriptProblem) -> Result<(), String> {
        let element = problem.element.as_deref().unwrap_or_default();
        let file = problem.file.as_deref().unwrap_or_default();
        self.grow(&[&problem.message, element, file])?;
        self.run.problems.push(problem);
        Ok(())
    }

    /// Writing a file again replaces it.
    fn file(&mut self, name: String, content: String) -> Result<(), String> {
        if name.is_empty() || name.contains(['/', '\\']) {
            return Err(format!(
                "`{name}` is not a file name: give one without a directory, such as \"parts.csv\""
            ));
        }
        self.grow(&[&name, &content])?;
        if let Some(file) = self.run.files.iter_mut().find(|file| file.name == name) {
            file.content = content;
        } else {
            self.run.files.push(ScriptOutputFile { name, content });
        }
        Ok(())
    }
}

/// The level `api.js` calls `name`.
fn level_named(name: &str) -> ScriptLevel {
    match name {
        "error" => ScriptLevel::Error,
        "warning" => ScriptLevel::Warning,
        _ => ScriptLevel::Log,
    }
}

/// The parts of the language a script gets: all but `Date`, `performance` and
/// `WeakRef`, which would let it tell two runs apart.
type Language = (
    intrinsic::Eval,
    intrinsic::RegExpCompiler,
    intrinsic::RegExp,
    intrinsic::Json,
    intrinsic::Proxy,
    intrinsic::MapSet,
    intrinsic::TypedArrays,
    intrinsic::Promise,
);

/// Runs `script` to its end; the error is the exception that stopped it.
fn execute(
    script: &Source,
    modules: &Modules,
    data: &ModelData<'_>,
    limits: Limits,
    recorder: &Rc<RefCell<Recorder>>,
) -> Result<(), ScriptProblem> {
    let memory = Memory::new();
    let runtime = Runtime::new_with_alloc(Limited(Rc::clone(&memory)))
        .map_err(|e| ScriptProblem::error(e.to_string()))?;
    runtime.set_max_stack_size(MAX_STACK);
    runtime.set_loader(modules.clone(), modules.clone());
    let context =
        Context::custom::<Language>(&runtime).map_err(|e| ScriptProblem::error(e.to_string()))?;

    context.with(|ctx| {
        install_api(&ctx, data, recorder)
            .catch(&ctx)
            .map_err(|e| describe(&e, &script.filename, modules))
    })?;

    // Set from here on: only what the script itself takes and does counts, not
    // the model, which is as large as the project makes it.
    memory.allow(limits.memory);
    let reached = Rc::new(Cell::new(None));
    let limit = Rc::clone(&reached);
    let said = Rc::clone(recorder);
    let time_left = countdown(limits.time);
    let mut interrupts = 0_u32;
    runtime.set_interrupt_handler(Some(Box::new(move || {
        interrupts = interrupts.saturating_add(1);
        if limit.get().is_none() {
            if interrupts > limits.interrupts {
                limit.set(Some(Reached::Steps));
            } else if time_left().is_zero() {
                limit.set(Some(Reached::Time));
            } else if said.borrow().is_full() {
                limit.set(Some(Reached::Output));
            }
        }
        limit.get().is_some()
    })));
    let rejections = Rejections::default();
    rejections.track(&runtime);

    let result = context.with(|ctx| evaluate(&ctx, script, modules, &rejections));
    if let Err(problem) = &result {
        recorder.borrow_mut().count(&[&problem.message]);
    }
    // Asked for here, since no exception may have come out of the script.
    let memory = memory.exceeded().then_some(Reached::Memory(limits.memory));
    let output = recorder.borrow().is_full().then_some(Reached::Output);
    let Some(reached) = reached.get().or(memory).or(output) else {
        return result;
    };
    // The exception that ended the script says where it was.
    let place = result.err();
    let line = place.as_ref().and_then(|problem| problem.line);
    let file = place.and_then(|problem| problem.file);
    Err(ScriptProblem {
        file: file.or_else(|| Some(script.filename.clone())),
        line,
        ..ScriptProblem::error(reached.to_string())
    })
}

/// The limit a script reached. It has failed then, whatever it does next. Too
/// many nested calls are an exception like any other, which it can recover from.
#[derive(Debug, Clone, Copy, thiserror::Error)]
enum Reached {
    #[error("the script was stopped because it did not finish: is there a loop without an end?")]
    Steps,
    #[error("the script was stopped because the time limit of {} seconds was reached", LIMITS.time.as_secs())]
    Time,
    #[error("the script was stopped because it used more than {} MB of memory", .0 / MEGABYTE)]
    Memory(usize),
    #[error("the script's output is larger than {} MB", MAX_OUTPUT / MEGABYTE)]
    Output,
}

/// Tells how much of `time` is left since this call.
#[cfg(not(target_arch = "wasm32"))]
fn countdown(time: Duration) -> impl Fn() -> Duration {
    let start = std::time::Instant::now();
    move || time.saturating_sub(start.elapsed())
}

/// WebAssembly has no clock to ask. There, the web app ends the worker the
/// script runs in (`web/src/scripts/runScript.ts`).
#[cfg(target_arch = "wasm32")]
const fn countdown(time: Duration) -> impl Fn() -> Duration {
    move || time
}

/// Has `recorder` record something, and throws the reason if it does not.
///
/// It is free again by then. Making an exception can run code of the script, a
/// setter of `Error.prototype`, which may have something to say as well.
fn record(
    ctx: &Ctx<'_>,
    recorder: &RefCell<Recorder>,
    something: impl FnOnce(&mut Recorder) -> Result<(), String>,
) -> rquickjs::Result<()> {
    let outcome = something(&mut recorder.borrow_mut());
    outcome.map_err(|reason| Exception::throw_message(ctx, &reason))
}

/// Leaves the globals of `api.js` in `ctx`.
fn install_api<'js>(
    ctx: &Ctx<'js>,
    data: &ModelData<'_>,
    recorder: &Rc<RefCell<Recorder>>,
) -> rquickjs::Result<()> {
    let host = Object::new(ctx.clone())?;
    let to = Rc::clone(recorder);
    host.set(
        "log",
        Function::new(ctx.clone(), move |ctx, level: String, text| {
            record(&ctx, &to, |recorder| recorder.log(&level, text))
        })?,
    )?;
    // A script only says which element a problem is about. Where that one is
    // comes from the model: other parts of Rhizome read the file it names.
    let places = data.places();
    let to = Rc::clone(recorder);
    host.set(
        "problem",
        Function::new(
            ctx.clone(),
            move |ctx, level: String, message, element: Option<usize>| {
                let place = element.and_then(|number| places.get(number));
                let Place { path, file, line } = place.cloned().unwrap_or_default();
                let problem = ScriptProblem {
                    level: level_named(&level),
                    message,
                    element: path,
                    file,
                    line,
                };
                record(&ctx, &to, |recorder| recorder.problem(problem))
            },
        )?,
    )?;
    let to = Rc::clone(recorder);
    host.set(
        "file",
        Function::new(ctx.clone(), move |ctx, name, content| {
            record(&ctx, &to, |recorder| recorder.file(name, content))
        })?,
    )?;

    let json = serde_json::to_string(data).map_err(|e| {
        Exception::throw_message(ctx, &format!("the model could not be handed over: {e}"))
    })?;
    let mut options = EvalOptions::default();
    options.filename = Some(API_FILE.to_owned());
    let install: Function<'js> = ctx.eval_with_options(API, options)?;
    install.call((ctx.json_parse(json)?, host))
}

/// Evaluates `script` as a module, then runs what it left to do later.
fn evaluate<'js>(
    ctx: &Ctx<'js>,
    script: &Source,
    modules: &Modules,
    rejections: &Rejections,
) -> Result<(), ScriptProblem> {
    let path = script.filename.as_str();
    let module = Module::evaluate(ctx.clone(), path, script.content.as_str())
        .catch(ctx)
        .map_err(|e| describe(&e, path, modules))?;
    if let Err(error) = ctx.drain_jobs() {
        let thrown = error
            .into_value(ctx)
            .map_or_else(|e| e, |value| ctx.throw(value));
        return Err(describe(
            &CaughtError::from_error(ctx, thrown),
            path,
            modules,
        ));
    }
    // Taken first: they must not outlive the runtime.
    let rejected = rejections.take(ctx, module.as_value());
    let Some(result) = module.result::<Value<'js>>() else {
        return Err(ScriptProblem {
            file: Some(path.to_owned()),
            ..ScriptProblem::error("the script waits for a promise that never settles")
        });
    };
    result
        .and_then(|_| rejected.map_or(Ok(()), |reason| Err(ctx.throw(reason))))
        .catch(ctx)
        .map_err(|e| describe(&e, path, modules))
}

/// A value of a script, kept outside of the engine.
type Kept = Persistent<Value<'static>>;

/// Promises that were rejected without anyone handling it, such as an `async`
/// function that is called without `await` and throws. Such a script must not
/// pass.
///
/// Each has its number and what it was rejected with. These are the script's
/// own values and count as its memory, so there cannot be too many.
#[derive(Default, Clone)]
struct Rejections(Rc<RefCell<HashMap<Kept, (usize, Kept)>>>);

impl Rejections {
    fn track(&self, runtime: &Runtime) {
        let Self(rejected) = self.clone();
        let count = Cell::new(0_usize);
        runtime.set_host_promise_rejection_tracker(Some(Box::new(
            move |ctx, promise, reason, handled| {
                let promise = Persistent::save(&ctx, promise);
                if handled {
                    rejected.borrow_mut().remove(&promise);
                    return;
                }
                count.set(count.get().saturating_add(1));
                let reason = Persistent::save(&ctx, reason);
                rejected.borrow_mut().insert(promise, (count.get(), reason));
            },
        )));
    }

    /// What the first promise left over was rejected with, apart from the one
    /// of `module` itself.
    fn take<'js>(&self, ctx: &Ctx<'js>, module: &Value<'js>) -> Option<Value<'js>> {
        let mut rejected = self.0.take();
        rejected.remove(&Persistent::save(ctx, module.clone()));
        let (_, reason) = rejected.into_values().min_by_key(|(number, _)| *number)?;
        reason.restore(ctx).ok()
    }
}

/// An exception that `path` did not catch, as a problem on the line it was
/// thrown from, in `path` or a file it imports.
fn describe(error: &CaughtError<'_>, path: &str, modules: &Modules) -> ScriptProblem {
    // A string can hold half of a character, when a script cuts one in two.
    let text = |value: rquickjs::Result<Coerced<rquickjs::String<'_>>>| {
        value.and_then(|text| text.to_string_lossy()).ok()
    };
    let (message, stack) = match error {
        CaughtError::Exception(exception) => {
            let text = |key: &str| text(exception.get(key));
            let message = text("message").unwrap_or_default();
            // `throw new Error("…")` is how a script fails on purpose, so its
            // words stand alone.
            let message = match text("name") {
                Some(name) if name != "Error" => format!("{name}: {message}"),
                _ => message,
            };
            (message, text("stack"))
        }
        CaughtError::Value(value) => {
            let text = text(value.get());
            (text.unwrap_or_else(|| "unknown error".to_owned()), None)
        }
        CaughtError::Error(error) => (error.to_string(), None),
    };
    let (file, line) = stack
        .and_then(|stack| modules.place_in(&stack))
        .map_or_else(
            || (path.to_owned(), None),
            |(file, line)| (file, Some(line)),
        );
    ScriptProblem {
        file: Some(file),
        line,
        ..ScriptProblem::error(message)
    }
}

/// The clock `QuickJS` asks for in a browser, where it has no system to ask.
/// Scripts have no `Date`, so it only seeds the engine's hash tables.
#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
#[unsafe(no_mangle)]
extern "C" fn __rquickjs_host_now_us() -> f64 {
    0.0
}

#[cfg(test)]
mod tests;
