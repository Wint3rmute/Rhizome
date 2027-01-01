//! Command-line interface: argument parsing, pipeline orchestration, and output
//! formatting.

use std::fs;
use std::io::{IsTerminal, Write as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use anyhow::Context as _;
use clap::{Parser, Subcommand};
use rhizome_server::events::Origin;
use tokio::signal::unix::{SignalKind, signal};

use rhizome_core::{
    CategoryScore, Diagnostic, DiagnosticCode, Model, ScoreReport, Source, WarningLevel,
    is_view_source, serialize_model,
};

use crate::render::{RenderArgs, run_render};

// ── CLI argument types ───────────────────────────────────────────────────────

/// MBSE model checker.
#[derive(Parser, Debug)]
#[command(name = "rhizome", version = rhizome_core::VERSION, about = "MBSE model checker")]
pub struct Cli {
    /// Subcommand to run (defaults to `build`).
    #[command(subcommand)]
    pub command: Option<Command>,

    /// Path to the project directory (must contain main.hcl) (used when no subcommand given).
    #[arg(default_value = ".")]
    pub path: PathBuf,

    /// Treat warnings as errors.
    #[arg(long, global = true)]
    pub strict: bool,

    /// JSON output for CI/CD.
    #[arg(long, global = true)]
    pub json: bool,

    /// Disable colored output.
    #[arg(long, global = true)]
    pub no_color: bool,

    /// Minimum warning level to report: `business`, `architectural`, or
    /// `component`. Warnings are cumulative, so a lower level reports fewer of
    /// them; errors are always reported. Ignored by `fmt`.
    #[arg(long, global = true, value_name = "LEVEL", default_value_t = WarningLevel::Component)]
    pub warning_level: WarningLevel,
}

/// Available subcommands.
#[derive(Subcommand, Debug, Clone, PartialEq, Eq)]
pub enum Command {
    /// Parse all .hcl files, validate, print errors/warnings.
    Check {
        /// Path to the project directory (must contain main.hcl).
        #[arg(default_value = ".")]
        path: PathBuf,
    },
    /// Run check, then print the completion report.
    Score {
        /// Path to the project directory (must contain main.hcl).
        #[arg(default_value = ".")]
        path: PathBuf,
    },
    /// Run check + score in sequence (default).
    Build {
        /// Path to the project directory (must contain main.hcl).
        #[arg(default_value = ".")]
        path: PathBuf,
    },
    /// Canonically format the model .hcl files in place (or, with --check,
    /// only verify formatting without writing).
    Fmt {
        /// Path to the project directory (must contain main.hcl).
        #[arg(default_value = ".")]
        path: PathBuf,
        /// Verify formatting without making any filesystem changes; exit
        /// non-zero if files need formatting.
        #[arg(long)]
        check: bool,
    },
    /// Run check + score, then watch for .hcl changes and re-run.
    Watch {
        /// Path to the project directory (must contain main.hcl).
        #[arg(default_value = ".")]
        path: PathBuf,
    },
    /// Serve the web editor over HTTP (frontend + project API).
    Web {
        /// Address to bind the HTTP server to.
        #[arg(long, env = "RHIZOME_ADDR", default_value = "127.0.0.1:3000")]
        addr: String,
        /// Address to bind the internal Prometheus metrics listener
        /// (`GET /metrics`) to.
        #[arg(long, env = "RHIZOME_METRICS_ADDR", default_value = "0.0.0.0:9091")]
        metrics_addr: String,
        /// Directory holding the database (`rhizome.db`) every project and
        /// its history live in. Created on first start.
        #[arg(long, env = "RHIZOME_DATA_DIR", default_value = "rhizome-data")]
        data_dir: PathBuf,
        /// Serve this directory in folder mode instead: one plain
        /// sub-directory per project, which you can edit on disk and in the
        /// browser at the same time. No database is used.
        #[arg(long)]
        folder: Option<PathBuf>,
        /// Sentry envelope URL (`https://<host>/api/<project>/envelope/`) that
        /// browser events are forwarded to. Unset: events are only logged, at
        /// debug level.
        #[arg(long, env = "RHIZOME_SENTRY_ENDPOINT", value_parser = rhizome_server::sentry::Endpoint::parse)]
        sentry_endpoint: Option<rhizome_server::sentry::Endpoint>,
        /// The URL people open the web app at (`https://rhizome.example`).
        /// Live updates are served only to pages from there. Unset: worked
        /// out from each request, which behind an HTTPS proxy needs its
        /// `x-forwarded-proto` header.
        #[arg(long, env = "RHIZOME_PUBLIC_URL", value_parser = rhizome_server::origin::PublicOrigin::parse)]
        public_url: Option<rhizome_server::origin::PublicOrigin>,
    },
    /// Show what changed in the model between two project directories:
    /// the systems, components, ports, connections and protocols added,
    /// removed, changed or renamed. Made for reviewing models in pull
    /// requests, with the base branch checked out next to the branch.
    Diff {
        /// The project directory to compare from (must contain main.hcl).
        before: PathBuf,
        /// The project directory to compare to (must contain main.hcl).
        after: PathBuf,
    },
    /// Draw views and connection breakdowns as SVG or PNG files.
    Render(RenderArgs),
    /// Serve diagnostics over stdio as a Language Server (whole-line, v0).
    Lsp,
    /// Manage the accounts of a database-mode instance (`rhizome web`
    /// without `--folder`). Works while the server runs.
    Users {
        /// Directory holding the database (`rhizome.db`), as for `rhizome
        /// web`. Created when it does not exist yet.
        #[arg(
            long,
            env = "RHIZOME_DATA_DIR",
            default_value = "rhizome-data",
            global = true
        )]
        data_dir: PathBuf,
        /// What to do.
        #[command(subcommand)]
        action: UsersAction,
    },
}

/// What `rhizome users` does.
#[derive(Subcommand, Debug, Clone, PartialEq, Eq)]
pub enum UsersAction {
    /// List every account.
    List,
    /// Create an account and print a one-time link that signs a browser in
    /// as it.
    Add {
        /// The username: lowercase letters and digits, in runs joined by
        /// single hyphens. Used in URLs (`/projects/<username>/…`).
        #[arg(value_name = "USERNAME")]
        handle: String,
        /// The display name (defaults to the username).
        #[arg(long)]
        name: Option<String>,
        /// Make the account an instance admin.
        #[arg(long)]
        admin: bool,
    },
    /// Print a new one-time sign-in link for an account.
    SignInLink {
        /// The account's username.
        #[arg(value_name = "USERNAME")]
        handle: String,
    },
    /// Deactivate an account: it can no longer sign in, and its sessions and
    /// access tokens stop working. Nothing is erased.
    Deactivate {
        /// The account's username.
        #[arg(value_name = "USERNAME")]
        handle: String,
    },
    /// Reactivate a deactivated account.
    Reactivate {
        /// The account's username.
        #[arg(value_name = "USERNAME")]
        handle: String,
    },
}

/// Effective command kind (without the path).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CommandKind {
    /// Parse all .hcl files, validate, print errors/warnings.
    Check,
    /// Run check, then print the completion report.
    Score,
    /// Run check + score in sequence (default).
    Build,
    /// Canonically format the model .hcl files (or verify with --check).
    Fmt,
    /// Watch for .hcl changes and re-run Build automatically.
    Watch,
}

impl Cli {
    /// Returns the effective command kind and the project path.
    const fn effective(&self) -> (CommandKind, &PathBuf) {
        match &self.command {
            Some(Command::Check { path }) => (CommandKind::Check, path),
            Some(Command::Score { path }) => (CommandKind::Score, path),
            Some(Command::Build { path }) => (CommandKind::Build, path),
            Some(Command::Fmt { path, .. }) => (CommandKind::Fmt, path),
            Some(Command::Watch { path }) => (CommandKind::Watch, path),
            Some(
                Command::Web { .. }
                | Command::Lsp
                | Command::Users { .. }
                | Command::Diff { .. }
                | Command::Render(_),
            )
            | None => (CommandKind::Build, &self.path),
        }
    }
}

// ── I/O helpers ───────────────────────────────────────────────────────────────

/// Load the project rooted at `dir` as compile-ready [`Source`]s.
///
/// `dir` must directly contain the project marker (`main.hcl`); there is no
/// search up or down the tree for one. The project is the marker plus every
/// `.hcl` file under `views/` and every Markdown file under `docs/` (checked
/// for W018 by filename only — their content is loaded verbatim but never
/// parsed). Flow files (`flows/*.hcl`) are added for their diagnostics. Any
/// other file under `dir` is not part of the project and is ignored, per
/// [`rhizome_core::is_project_source`].
///
/// Files are sorted by path so that the compilation order is deterministic.
fn load_sources(dir: &Path) -> anyhow::Result<Vec<Source>> {
    if !dir.join(rhizome_core::PROJECT_MARKER).is_file() {
        anyhow::bail!(
            "no {} found in {}",
            rhizome_core::PROJECT_MARKER,
            dir.display()
        );
    }

    let files = rhizome_core::project_files(dir);

    let mut sources = Vec::new();
    for path in &files {
        let content = std::fs::read_to_string(path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        sources.push(Source {
            filename: path.display().to_string(),
            content,
        });
    }
    // The compiler only knows Flow files by their project-relative name.
    for path in rhizome_core::flow_files(dir) {
        let content = std::fs::read_to_string(&path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        let relative = path.strip_prefix(dir).unwrap_or(&path);
        sources.push(Source {
            filename: relative.display().to_string(),
            content,
        });
    }
    Ok(sources)
}

/// What the validators of the project in `dir` (`scripts/validators/`) find
/// wrong with it, `sources` being its other files. A script that cannot be read
/// is an error.
fn validate(dir: &Path, sources: &[Source]) -> anyhow::Result<Vec<Diagnostic>> {
    if !dir.join("scripts/validators").is_dir() {
        return Ok(Vec::new());
    }
    let mut sources = sources.to_vec();
    for path in rhizome_core::script_files(dir) {
        let content = std::fs::read_to_string(&path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        sources.push(Source {
            filename: path.display().to_string(),
            content,
        });
    }
    Ok(rhizome_core::run_validators(dir, &sources))
}

// ── Color helper ─────────────────────────────────────────────────────────────

/// Returns `true` when ANSI colors should be used.
fn use_color(cli: &Cli) -> bool {
    if cli.no_color {
        return false;
    }
    if std::env::var_os("NO_COLOR").is_some() {
        return false;
    }
    std::io::stdout().is_terminal()
}

// ── Diagnostic formatting ────────────────────────────────────────────────────

use owo_colors::OwoColorize;

/// `text` without the characters that a terminal obeys: files and labels of a
/// project can have them in their names.
fn printable(text: &str) -> String {
    text.replace(
        |c: char| c.is_control() && !matches!(c, '\n' | '\t'),
        "\u{fffd}",
    )
}

/// Format a single [`Diagnostic`] as a human-readable line.
fn format_diagnostic(d: &Diagnostic, color: bool) -> String {
    let location = match (&d.file, d.line) {
        (Some(f), Some(l)) => printable(&format!("{}:{l}", f.display())),
        (Some(f), None) => printable(&f.display().to_string()),
        _ => String::new(),
    };
    let message = printable(&d.message);

    if !color {
        let icon = if d.is_error() { "✗" } else { "⚠" };
        return if location.is_empty() {
            format!("{} {}  {}", icon, d.code, message)
        } else {
            format!("{} {}  {}  {}", icon, d.code, location, message)
        };
    }

    // Colourise: red for errors, yellow for warnings.
    if d.is_error() {
        if location.is_empty() {
            format!("{} {}  {}", "✗".red(), d.code.red(), message)
        } else {
            format!("{} {}  {}  {}", "✗".red(), d.code.red(), location, message)
        }
    } else if location.is_empty() {
        format!("{} {}  {}", "⚠".yellow(), d.code.yellow(), message)
    } else {
        format!(
            "{} {}  {}  {}",
            "⚠".yellow(),
            d.code.yellow(),
            location,
            message
        )
    }
}

/// Serialise `value` as pretty JSON on stdout. If serialisation fails (which
/// should be impossible for our output types), fall back to a minimal valid
/// JSON error payload instead of panicking.
fn print_json<T: serde::Serialize>(value: &T, warning_level: WarningLevel) {
    match serde_json::to_string_pretty(value) {
        Ok(s) => println!("{s}"),
        Err(e) => println!(
            "{{\"errors\": [{{\"code\": \"E000\", \"file\": \"\", \"line\": null, \"message\": \"JSON serialisation failed: {e}\"}}], \"warnings\": [], \"warning_level\": \"{warning_level}\", \"score\": null}}"
        ),
    }
}

/// Print the summary line, e.g. `1 error, 2 warnings — aborting (fix errors to continue)`.
fn format_summary(errors: usize, warnings: usize, has_errors: bool) -> String {
    let e_word = if errors == 1 { "error" } else { "errors" };
    let w_word = if warnings == 1 { "warning" } else { "warnings" };
    let base = format!("{errors} {e_word}, {warnings} {w_word}");
    if has_errors {
        format!("{base} — aborting (fix errors to continue)")
    } else {
        base
    }
}

// ── JSON output types ────────────────────────────────────────────────────────

/// JSON representation of a diagnostic.
#[derive(serde::Serialize)]
struct JsonDiagnostic {
    /// Diagnostic code.
    code: String,
    /// Source file path.
    file: String,
    /// Source line number.
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<u32>,
    /// Human-readable message.
    message: String,
}

/// JSON representation of a category score.
#[derive(serde::Serialize)]
struct JsonCategoryScore {
    /// Number of complete entities.
    complete: usize,
    /// Total number of entities.
    total: usize,
}

/// JSON representation of the overall score.
#[derive(serde::Serialize)]
struct JsonOverallScore {
    /// Number of complete entities.
    complete: usize,
    /// Total number of entities.
    total: usize,
    /// Percentage complete (0.0 – 100.0).
    percent: f64,
}

/// JSON representation of the score report.
#[derive(serde::Serialize)]
struct JsonScore {
    /// Project/system name.
    system: String,
    /// Component scoring.
    components: JsonCategoryScore,
    /// Port scoring.
    ports: JsonCategoryScore,
    /// Connection scoring.
    connections: JsonCategoryScore,
    /// Message scoring.
    messages: JsonCategoryScore,
    /// Overall scoring.
    overall: JsonOverallScore,
}

/// Top-level JSON output object.
#[derive(serde::Serialize)]
struct JsonOutput {
    /// Error diagnostics.
    errors: Vec<JsonDiagnostic>,
    /// Warning diagnostics.
    warnings: Vec<JsonDiagnostic>,
    /// Warning level the warnings were filtered to.
    warning_level: String,
    /// Score report (present only if check passed).
    #[serde(skip_serializing_if = "Option::is_none")]
    score: Option<JsonScore>,
    /// The files that `render` wrote (present only for that command).
    #[serde(skip_serializing_if = "Option::is_none")]
    files: Option<Vec<String>>,
}

impl From<&CategoryScore> for JsonCategoryScore {
    fn from(score: &CategoryScore) -> Self {
        Self {
            complete: score.complete,
            total: score.total(),
        }
    }
}

impl From<&ScoreReport> for JsonScore {
    fn from(report: &ScoreReport) -> Self {
        Self {
            system: report.project_name.clone(),
            components: (&report.components).into(),
            ports: (&report.ports).into(),
            connections: (&report.connections).into(),
            messages: (&report.messages).into(),
            overall: JsonOverallScore {
                complete: report.overall_complete(),
                total: report.overall_total(),
                // Round to one decimal place for clean JSON output.
                percent: (report.overall_percentage() * 10.0).round() / 10.0,
            },
        }
    }
}

/// Convert a [`Diagnostic`] to its JSON representation.
fn to_json_diagnostic(d: &Diagnostic) -> JsonDiagnostic {
    JsonDiagnostic {
        code: d.code.to_string(),
        file: d
            .file
            .as_ref()
            .map(|f| f.display().to_string())
            .unwrap_or_default(),
        line: d.line,
        message: d.message.clone(),
    }
}

// ── Pipeline ─────────────────────────────────────────────────────────────────

/// A project as `check` finds it.
pub(crate) struct Checked {
    /// Its files, without the scripts.
    pub(crate) sources: Vec<Source>,
    /// There can be one next to errors in the view files.
    pub(crate) model: Option<Model>,
    /// Without the warnings below the requested level.
    pub(crate) diagnostics: Vec<Diagnostic>,
}

impl Checked {
    /// Whether the project has no errors.
    pub(crate) fn passed(&self) -> bool {
        !self.diagnostics.iter().any(Diagnostic::is_error)
    }
}

/// What a command makes out of a project that it has checked.
#[derive(Default)]
pub(crate) struct Results {
    /// The completion report.
    pub(crate) score: Option<ScoreReport>,
    /// The files it wrote.
    pub(crate) files: Option<Vec<PathBuf>>,
}

/// Compiles the project in `dir` and runs its validators. A project that cannot
/// be read has one error.
///
/// Warnings below `level` are dropped here, not at print time, so every
/// downstream count (summary line, `--strict`, JSON) sees one set.
pub(crate) fn check(dir: &Path, level: WarningLevel) -> Checked {
    let loaded = load_sources(dir).and_then(|sources| {
        let warnings = validate(dir, &sources)?;
        Ok((sources, warnings))
    });
    let (sources, validator_warnings) = match loaded {
        Ok(loaded) => loaded,
        Err(e) => {
            return Checked {
                sources: Vec::new(),
                model: None,
                diagnostics: vec![Diagnostic::error(DiagnosticCode::E000, format!("{e:#}"))],
            };
        }
    };

    let result = rhizome_core::compile_with_warning_level(&sources, level);
    let mut model = result.model;
    if let Some(model) = &mut model
        && model.project.name.is_empty()
    {
        // The compiler does not know the folder when its path is `.`.
        model.project.name = rhizome_core::directory_name(dir);
    }
    let mut diagnostics = result.diagnostics;
    diagnostics.extend(
        validator_warnings
            .into_iter()
            .filter(|warning| level.reports(warning.code)),
    );
    Checked {
        sources,
        model,
        diagnostics,
    }
}

/// Prints what a command found and made, and returns its exit code.
pub(crate) fn report(cli: &Cli, diagnostics: &[Diagnostic], results: &Results, color: bool) -> i32 {
    let (errors, warnings): (Vec<&Diagnostic>, Vec<&Diagnostic>) =
        diagnostics.iter().partition(|d| d.is_error());

    if cli.json {
        let json = |found: &[&Diagnostic]| found.iter().map(|d| to_json_diagnostic(d)).collect();
        let files = results.files.as_ref().map(|files| {
            let paths = files.iter().map(|file| file.display().to_string());
            paths.collect()
        });
        let output = JsonOutput {
            errors: json(&errors),
            warnings: json(&warnings),
            warning_level: cli.warning_level.to_string(),
            score: results.score.as_ref().map(JsonScore::from),
            files,
        };
        print_json(&output, cli.warning_level);
    } else {
        for d in diagnostics {
            eprintln!("{}", format_diagnostic(d, color));
        }
        if !diagnostics.is_empty() {
            let summary = format_summary(errors.len(), warnings.len(), !errors.is_empty());
            eprintln!("{summary}");
        }
        if let Some(score) = &results.score {
            println!("{score}");
        }
        for file in results.files.iter().flatten() {
            println!("{}", printable(&file.display().to_string()));
        }
    }

    // Under --strict, warnings count as errors for exit code purposes.
    i32::from(!errors.is_empty() || (cli.strict && !warnings.is_empty()))
}

/// Run the CLI pipeline and return the process exit code.
fn run_pipeline(cli: &Cli, cmd: CommandKind, path: &Path, color: bool) -> i32 {
    let checked = check(path, cli.warning_level);
    let score = if checked.passed() && matches!(cmd, CommandKind::Score | CommandKind::Build) {
        checked.model.as_ref().map(rhizome_core::score)
    } else {
        None
    };
    let results = Results { score, files: None };
    report(cli, &checked.diagnostics, &results, color)
}

// ── fmt ───────────────────────────────────────────────────────────────────────

/// Canonically format the system model in `project_dir` (or, with `--check`,
/// verify it without writing).
///
/// Loads the project, compiles the system model, and rewrites the canonical
/// `main.hcl` in place (atomic, will not clobber on compile errors). View
/// files (`views/*.hcl`) are ignored:
/// `rhizome fmt` neither reads, writes, nor reformats them. Returns an exit code:
/// 0 formatted/already-correct, 1 if `--check` found the file unformatted (or a
/// hard error occurred).
fn run_fmt(cli: &Cli, path: &Path, _color: bool) -> i32 {
    let check = matches!(cli.command, Some(Command::Fmt { check: true, .. }));
    let Some(out) = format_project(path) else {
        eprintln!("rhizome fmt: compile failed; no files modified");
        return 1;
    };

    let model_path = path.join(rhizome_core::PROJECT_MARKER);
    let needs_model = read_if_absent(&model_path).is_none_or(|cur| cur != out.system);

    if !needs_model {
        if check {
            // Already formatted.
            return 0;
        }
        println!("rhizome fmt: already formatted");
        return 0;
    }

    if check {
        // Print a human-readable diff of the changes that would be made.
        eprintln!("rhizome fmt: files would be reformatted:");
        let cur = read_if_absent(&model_path).unwrap_or_default();
        eprintln!(
            "{}",
            unified_diff(rhizome_core::PROJECT_MARKER, &cur, &out.system)
        );
        return 1;
    }

    // Write atomically.
    if atomic_write(&model_path, &out.system).is_err() {
        eprintln!("rhizome fmt: cannot write {}", model_path.display());
        return 1;
    }

    println!(
        "rhizome fmt: 1 file reformatted ({})",
        rhizome_core::PROJECT_MARKER
    );
    0
}

/// Canonical output of a project's system model.
struct FormattedProject {
    /// Canonical system model HCL.
    system: String,
}

/// Compile a project's system model and produce its canonical (formatted)
/// projection. View files are excluded from compilation entirely.
fn format_project(path: &Path) -> Option<FormattedProject> {
    let sources: Vec<Source> = load_sources(path)
        .ok()?
        .into_iter()
        .filter(|source| !is_view_source(&source.filename))
        .collect();
    let result = rhizome_core::compile(&sources);
    if result.diagnostics.iter().any(Diagnostic::is_error) || result.model.is_none() {
        return None;
    }
    let model = result.model?;
    Some(FormattedProject {
        system: serialize_model(&model),
    })
}

/// Atomically write `content` to `path` (temp file + rename).
fn atomic_write(path: &Path, content: &str) -> anyhow::Result<()> {
    let tmp = path.with_extension("hcl.tmp");
    fs::write(&tmp, content).with_context(|| format!("write {}", tmp.display()))?;
    fs::rename(&tmp, path).with_context(|| format!("rename {} into place", path.display()))?;
    Ok(())
}

/// Read `path` if it exists, else `None`.
fn read_if_absent(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok()
}

/// Build a git-style unified diff between `old` and `new` for `filename`.
fn unified_diff(filename: &str, old: &str, new: &str) -> String {
    similar::TextDiff::from_lines(old, new)
        .unified_diff()
        .header(filename, filename)
        .to_string()
}

// ── Public entry point ────────────────────────────────────────────────────────

/// Dispatch to the appropriate pipeline based on the parsed CLI command.
#[must_use]
pub fn run(cli: &Cli) -> i32 {
    if let Some(Command::Web {
        addr,
        metrics_addr,
        data_dir,
        folder,
        sentry_endpoint,
        public_url,
    }) = &cli.command
    {
        return run_web(
            addr,
            metrics_addr,
            web_mode(data_dir, folder.as_deref()),
            sentry_endpoint.clone(),
            public_url.clone(),
        );
    }
    if matches!(cli.command, Some(Command::Lsp)) {
        return run_lsp(cli);
    }
    if let Some(Command::Diff { before, after }) = &cli.command {
        return run_diff(cli, before, after, use_color(cli));
    }
    if let Some(Command::Render(args)) = &cli.command {
        return run_render(cli, args, use_color(cli));
    }
    if let Some(Command::Users { data_dir, action }) = &cli.command {
        return run_users(data_dir, action);
    }

    let color = use_color(cli);
    let (cmd, path) = cli.effective();

    if cmd == CommandKind::Watch {
        let running = Arc::new(AtomicBool::new(true));
        stop_on_interrupt(Arc::clone(&running));
        return run_watch(cli, path, color, &running);
    }

    if cmd == CommandKind::Fmt {
        return run_fmt(cli, path, color);
    }

    run_pipeline(cli, cmd, path, color)
}

/// Run the stdio Language Server (the `rhizome lsp` subcommand).
fn run_lsp(cli: &Cli) -> i32 {
    match rhizome_lsp::server::run_stdio_server(cli.warning_level) {
        Ok(()) => 0,
        Err(err) => {
            eprintln!("lsp server exited with an error: {err:#}");
            1
        }
    }
}

/// The mode `rhizome web` serves in: folder mode over `--folder` when it is
/// given, database mode in the data dir otherwise.
fn web_mode(data_dir: &Path, folder: Option<&Path>) -> rhizome_server::server::Mode {
    use rhizome_server::server::Mode;
    folder.map_or_else(
        || Mode::Database(data_dir.to_path_buf()),
        |folder| Mode::Folder(folder.to_path_buf()),
    )
}

/// Run the HTTP server (the `rhizome web` subcommand).
fn run_web(
    addr: &str,
    metrics_addr: &str,
    mode: rhizome_server::server::Mode,
    sentry_endpoint: Option<rhizome_server::sentry::Endpoint>,
    public_url: Option<rhizome_server::origin::PublicOrigin>,
) -> i32 {
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("failed to start tokio runtime: {err}");
            return 1;
        }
    };

    match runtime.block_on(rhizome_server::server::run(
        addr,
        metrics_addr,
        mode,
        sentry_endpoint,
        public_url,
    )) {
        Ok(()) => 0,
        Err(err) => {
            tracing::error!(err = format!("{err:#}"), "server exited with an error");
            1
        }
    }
}

// ── diff ──────────────────────────────────────────────────────────────────────

/// The model of the project in `dir`.
///
/// # Errors
///
/// Returns why when `dir` is no project or its model does not resolve.
fn load_model(dir: &Path) -> anyhow::Result<rhizome_core::Model> {
    let sources = load_sources(dir)?;
    rhizome_core::model_of_sources(&sources).with_context(|| {
        format!(
            "the model in {} does not resolve; run `rhizome check` on it",
            dir.display()
        )
    })
}

/// What changed in the model from the project in `before` to the one in
/// `after`.
///
/// # Errors
///
/// Returns why when either directory is no project or has no resolving
/// model.
fn diff_projects(before: &Path, after: &Path) -> anyhow::Result<rhizome_core::ModelDiff> {
    let before = load_model(before)?;
    let after = load_model(after)?;
    Ok(rhizome_core::diff_models(&before, &after))
}

/// The lines `rhizome diff` prints for `diff`: one per changed entity, then
/// a count.
fn format_diff(diff: &rhizome_core::ModelDiff, color: bool) -> String {
    use rhizome_core::ChangeKind;
    if diff.is_empty() {
        return "no model changes".to_owned();
    }
    let mut lines: Vec<String> = diff
        .changes
        .iter()
        .map(|change| {
            let entity = change.entity.name();
            let path = &change.path;
            let fields = change.fields.join(", ");
            match change.change {
                ChangeKind::Added => {
                    let line = format!("+ {entity} {path}");
                    if color {
                        line.green().to_string()
                    } else {
                        line
                    }
                }
                ChangeKind::Removed => {
                    let line = format!("- {entity} {path}");
                    if color { line.red().to_string() } else { line }
                }
                ChangeKind::Changed => {
                    let line = format!("~ {entity} {path} ({fields})");
                    if color {
                        line.yellow().to_string()
                    } else {
                        line
                    }
                }
                ChangeKind::Renamed => {
                    let from = change.from.as_deref().unwrap_or_default();
                    let also = if fields.is_empty() {
                        String::new()
                    } else {
                        format!(" ({fields})")
                    };
                    let line = format!("> {entity} {from} -> {path}{also}");
                    if color {
                        line.yellow().to_string()
                    } else {
                        line
                    }
                }
            }
        })
        .collect();
    let counts = diff.counts();
    lines.push(format!(
        "{} added, {} removed, {} changed, {} renamed",
        counts.added, counts.removed, counts.changed, counts.renamed
    ));
    lines.join("\n")
}

/// Run `rhizome diff`: prints the model changes from `before` to `after`,
/// as JSON with `--json`. Differences are not a failure: the exit code is 1
/// only when a directory cannot be compared.
fn run_diff(cli: &Cli, before: &Path, after: &Path, color: bool) -> i32 {
    match diff_projects(before, after) {
        Ok(diff) => {
            if cli.json {
                print_json(&diff, cli.warning_level);
            } else {
                println!("{}", format_diff(&diff, color));
            }
            0
        }
        Err(err) => {
            eprintln!("rhizome diff: {err:#}");
            1
        }
    }
}

// ── Users ─────────────────────────────────────────────────────────────────────

/// Run `rhizome users` against the database in `data_dir`.
fn run_users(data_dir: &Path, action: &UsersAction) -> i32 {
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(err) => {
            eprintln!("failed to start tokio runtime: {err}");
            return 1;
        }
    };
    let mut stdout = std::io::stdout().lock();
    match runtime.block_on(users(data_dir, action, &mut stdout)) {
        Ok(()) => 0,
        Err(err) => {
            eprintln!("error: {err:#}");
            1
        }
    }
}

/// Carries out `action` on the accounts in `data_dir`'s database, writing
/// what a script needs (the account list, a sign-in link) to `out`.
async fn users(
    data_dir: &Path,
    action: &UsersAction,
    out: &mut impl std::io::Write,
) -> anyhow::Result<()> {
    let store = rhizome_server::server::Mode::Database(data_dir.to_path_buf())
        .store()
        .await?;
    let accounts = store
        .accounts()
        .context("database mode always has accounts")?;
    match action {
        UsersAction::List => {
            for user in accounts.users().await? {
                let mut flags = Vec::new();
                if user.is_admin {
                    flags.push("admin");
                }
                if user.is_guest {
                    flags.push("guest");
                }
                if !user.is_active() {
                    flags.push("deactivated");
                }
                writeln!(
                    out,
                    "{}\t{}\t{}",
                    user.handle,
                    user.display_name,
                    flags.join(",")
                )?;
            }
        }
        UsersAction::Add {
            handle,
            name,
            admin,
        } => {
            let user = accounts
                .create_user(
                    handle,
                    name.as_deref().unwrap_or(handle),
                    *admin,
                    &Origin::cli(),
                )
                .await?;
            eprintln!(
                "Created the account `{}`{}.",
                user.handle,
                if user.is_admin { " (admin)" } else { "" }
            );
            print_sign_in_link(&accounts, &user, out).await?;
        }
        UsersAction::SignInLink { handle } => {
            let user = accounts
                .user_by_handle(handle)
                .await?
                .with_context(|| format!("no account has the username `{handle}`"))?;
            anyhow::ensure!(
                user.is_active(),
                "the account `{handle}` is deactivated: reactivate it first"
            );
            print_sign_in_link(&accounts, &user, out).await?;
        }
        UsersAction::Deactivate { handle } => {
            accounts.set_active(handle, false, &Origin::cli()).await?;
            eprintln!("Deactivated `{handle}`: its sessions and access tokens no longer work.");
        }
        UsersAction::Reactivate { handle } => {
            accounts.set_active(handle, true, &Origin::cli()).await?;
            eprintln!("Reactivated `{handle}`: send them a sign-in link to come back.");
        }
    }
    Ok(())
}

/// Prints a new one-time sign-in link for `user`: the path to open on the
/// server, on `out`, with how to use it on stderr.
async fn print_sign_in_link(
    accounts: &rhizome_server::accounts::Accounts,
    user: &rhizome_server::accounts::User,
    out: &mut impl std::io::Write,
) -> anyhow::Result<()> {
    let token = accounts.create_sign_in_link(user, &Origin::cli()).await?;
    eprintln!(
        "Open this path on the Rhizome server within 24 hours to sign in as `{}` (it works once):",
        user.handle
    );
    writeln!(out, "/sign-in#{token}")?;
    Ok(())
}

// ── Watch ─────────────────────────────────────────────────────────────────────

/// Clears `running` on Ctrl-C. The signal is taken over before this returns,
/// so no later Ctrl-C ends the process by itself. If the system refuses, Ctrl-C
/// keeps doing that.
fn stop_on_interrupt(running: Arc<AtomicBool>) {
    let Ok(runtime) = tokio::runtime::Runtime::new() else {
        return;
    };
    let Ok(mut interrupt) = runtime.block_on(async { signal(SignalKind::interrupt()) }) else {
        return;
    };
    std::thread::spawn(move || {
        runtime.block_on(interrupt.recv());
        running.store(false, Ordering::SeqCst);
    });
}

/// Run the build pipeline once, then re-run it every time an `.hcl` file in
/// `path` or a script under its `scripts/` is created, modified, or deleted.
/// Exits cleanly on Ctrl-C.
fn run_watch(cli: &Cli, path: &Path, color: bool, running: &Arc<AtomicBool>) -> i32 {
    use notify::{RecursiveMode, Watcher as _};
    // Debounce window: events arriving within this period count as one save.
    const DEBOUNCE: Duration = Duration::from_millis(200);
    // Poll interval used when no events arrive.
    const POLL: Duration = Duration::from_millis(100);

    if color {
        use owo_colors::OwoColorize as _;
        eprintln!("Watching {} for changes…", path.display().cyan());
    } else {
        eprintln!("Watching {} for changes…", path.display());
    }

    // Set up the file-system watcher, before the initial build so that no later
    // change is missed. Some platforms name files by their canonical paths.
    let root = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let scripts = root.join("scripts");
    let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();

    let mut watcher = match notify::recommended_watcher(tx) {
        Ok(w) => w,
        Err(e) => {
            eprintln!("Error: cannot create file watcher: {e}");
            return 1;
        }
    };
    if let Err(e) = watcher
        .watch(&root, RecursiveMode::NonRecursive)
        .and_then(|()| watch_scripts(&mut watcher, &scripts))
    {
        eprintln!("Error: cannot watch {}: {e}", path.display());
        return 1;
    }

    // Initial build.
    run_pipeline(cli, CommandKind::Build, path, color);

    while running.load(Ordering::SeqCst) {
        match rx.recv_timeout(POLL) {
            Ok(Ok(event)) if is_source_event(&event, &scripts) => {
                // Consume any additional events that arrive within the debounce window
                // so a single logical save does not trigger multiple rebuilds.
                let mut events = drain_debounce(&rx, DEBOUNCE);
                events.push(event);
                // The folder may be new, or another one than before.
                let rewatched = if events.iter().any(|event| event.paths.contains(&scripts)) {
                    watch_scripts(&mut watcher, &scripts)
                } else {
                    Ok(())
                };
                // Clear the terminal before each rebuild for a clean view.
                // Flush stdout immediately so the clear fires before any stderr
                // diagnostic output (stderr is unbuffered; stdout is not).
                print!("\x1B[2J\x1B[1;1H");
                let _ = std::io::stdout().flush();
                run_pipeline(cli, CommandKind::Build, path, color);
                if let Err(e) = rewatched {
                    eprintln!("Error: cannot watch {}: {e}", scripts.display());
                }
            }
            Ok(_) | Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    if color {
        use owo_colors::OwoColorize as _;
        eprintln!("{}", "Stopped watching.".dimmed());
    } else {
        eprintln!("Stopped watching.");
    }
    0
}

/// Watch the folder `scripts` as it is now, if there is one.
fn watch_scripts(watcher: &mut impl notify::Watcher, scripts: &Path) -> notify::Result<()> {
    // Fails when there was none before.
    let _ = watcher.unwatch(scripts);
    if scripts.is_dir() {
        watcher.watch(scripts, notify::RecursiveMode::Recursive)?;
    }
    Ok(())
}

/// Return `true` if `event` is a create/modify/remove on an `.hcl` file, a
/// script or a folder of scripts, which comes and goes with all that is in it.
fn is_source_event(event: &notify::Event, scripts: &Path) -> bool {
    use notify::EventKind::{Create, Modify, Remove};
    matches!(event.kind, Create(_) | Modify(_) | Remove(_))
        && event.paths.iter().any(|path| {
            path.extension().map_or_else(
                || path.starts_with(scripts),
                |ext| ext == "hcl" || ext == "js",
            )
        })
}

/// Drain the watch receiver for `window` to batch rapid successive events.
/// Returns the additional events consumed.
fn drain_debounce(
    rx: &mpsc::Receiver<notify::Result<notify::Event>>,
    window: Duration,
) -> Vec<notify::Event> {
    let Some(deadline) = Instant::now().checked_add(window) else {
        return Vec::new();
    };
    let mut events = Vec::new();
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        match rx.recv_timeout(remaining) {
            Ok(event) => events.extend(event),
            Err(_) => break,
        }
    }
    events
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use clap::{CommandFactory, Parser};
    use std::path::PathBuf;

    /// Helper: path to an example directory.
    fn example_dir(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../examples")
            .join(name)
    }

    /// Helper: build a [`Cli`] from a list of string arguments.
    fn parse_args(args: &[&str]) -> Cli {
        let mut full = vec!["rhizome"];
        full.extend_from_slice(args);
        Cli::parse_from(full)
    }

    // ── diagnostic formatting ─────────────────────────────────────────────

    #[test]
    fn version_flag_reports_the_build() {
        assert_eq!(
            Cli::command().render_version(),
            format!("rhizome {}\n", rhizome_core::VERSION)
        );
    }

    #[test]
    fn format_error_no_color() {
        let d = Diagnostic::error(DiagnosticCode::E002, "test error message");
        let out = format_diagnostic(&d, false);
        assert!(out.contains("✗"));
        assert!(out.contains("E002"));
        assert!(out.contains("test error message"));
    }

    #[test]
    fn format_warning_no_color() {
        let d = Diagnostic::warning(DiagnosticCode::W001, "test warning");
        let out = format_diagnostic(&d, false);
        assert!(out.contains("⚠"));
        assert!(out.contains("W001"));
        assert!(out.contains("test warning"));
    }

    #[test]
    fn format_diagnostic_with_file_and_line() {
        let d = Diagnostic {
            target: None,
            code: DiagnosticCode::E002,
            file: Some(PathBuf::from("connections.hcl")),
            line: Some(14),
            message: "test message".to_owned(),
        };
        let out = format_diagnostic(&d, false);
        assert!(out.contains("connections.hcl:14"));
    }

    #[test]
    fn a_terminal_gets_no_control_characters_from_a_project() {
        let d = Diagnostic {
            target: None,
            code: DiagnosticCode::W028,
            file: Some(PathBuf::from("scripts/\u{1b}[31mred.js")),
            line: Some(1),
            message: "a \u{1b}]0;title\u{7} on\n\ttwo lines".to_owned(),
        };
        assert_eq!(
            format_diagnostic(&d, false),
            "⚠ W028  scripts/\u{fffd}[31mred.js:1  a \u{fffd}]0;title\u{fffd} on\n\ttwo lines"
        );
    }

    #[test]
    fn format_summary_with_errors() {
        let out = format_summary(1, 2, true);
        assert!(out.contains("1 error, 2 warnings"));
        assert!(out.contains("aborting"));
    }

    #[test]
    fn format_summary_no_errors() {
        let out = format_summary(0, 3, false);
        assert!(out.contains("0 errors, 3 warnings"));
        assert!(!out.contains("aborting"));
    }

    // ── CLI parsing ───────────────────────────────────────────────────────

    #[test]
    fn parse_default_command() {
        let cli = parse_args(&["examples/drone"]);
        assert!(cli.command.is_none());
        assert_eq!(cli.path, PathBuf::from("examples/drone"));
    }

    #[test]
    fn parse_build_subcommand() {
        let cli = parse_args(&["build", "examples/drone"]);
        assert!(
            matches!(cli.command, Some(Command::Build { .. })),
            "expected Build subcommand"
        );
    }

    #[test]
    fn parse_check_subcommand_with_strict() {
        let cli = parse_args(&["check", "examples/drone", "--strict"]);
        assert!(matches!(cli.command, Some(Command::Check { .. })));
        assert!(cli.strict);
    }

    #[test]
    fn parse_fmt_subcommand() {
        let cli = parse_args(&["fmt", "examples/drone"]);
        assert!(matches!(
            cli.command,
            Some(Command::Fmt { check: false, .. })
        ));
        assert!(
            matches!(cli.command, Some(Command::Fmt { .. })),
            "expected Fmt subcommand"
        );
    }

    #[test]
    fn parse_fmt_check_flag() {
        let cli = parse_args(&["fmt", "examples/drone", "--check"]);
        assert!(matches!(
            cli.command,
            Some(Command::Fmt { check: true, .. })
        ));
    }

    #[test]
    fn parse_json_flag() {
        let cli = parse_args(&["--json", "examples/drone"]);
        assert!(cli.json);
    }

    #[test]
    fn parse_web_subcommand() {
        let cli = parse_args(&["web"]);
        let Some(Command::Web {
            addr,
            metrics_addr,
            data_dir,
            ..
        }) = &cli.command
        else {
            panic!("expected Web subcommand");
        };
        assert_eq!(addr, "127.0.0.1:3000");
        assert_eq!(metrics_addr, "0.0.0.0:9091");
        assert_eq!(data_dir, &PathBuf::from("rhizome-data"));

        let cli = parse_args(&[
            "web",
            "--addr",
            "0.0.0.0:8080",
            "--metrics-addr",
            "127.0.0.1:9092",
            "--data-dir",
            "/data",
        ]);
        let Some(Command::Web {
            addr,
            metrics_addr,
            data_dir,
            ..
        }) = &cli.command
        else {
            panic!("expected Web subcommand");
        };
        assert_eq!(addr, "0.0.0.0:8080");
        assert_eq!(metrics_addr, "127.0.0.1:9092");
        assert_eq!(data_dir, &PathBuf::from("/data"));
    }

    #[test]
    fn web_public_url_is_an_origin() {
        let cli = parse_args(&["web", "--public-url", "https://rhizome.example"]);
        let Some(Command::Web { public_url, .. }) = &cli.command else {
            panic!("expected Web subcommand");
        };
        let expected = rhizome_server::origin::PublicOrigin::parse("https://rhizome.example");
        assert_eq!(public_url.clone(), expected.ok());
        let path = [
            "rhizome",
            "web",
            "--public-url",
            "https://rhizome.example/app",
        ];
        assert!(Cli::try_parse_from(path).is_err());
    }

    #[test]
    fn web_folder_selects_the_directory_to_serve() {
        let cli = parse_args(&["web"]);
        let Some(Command::Web { folder, .. }) = &cli.command else {
            panic!("expected Web subcommand");
        };
        assert_eq!(folder, &None);

        let cli = parse_args(&["web", "--folder", "examples"]);
        let Some(Command::Web { folder, .. }) = &cli.command else {
            panic!("expected Web subcommand");
        };
        assert_eq!(folder.as_deref(), Some(Path::new("examples")));
    }

    #[test]
    fn web_defaults_to_database_mode_in_the_data_dir() {
        use rhizome_server::server::Mode;
        assert_eq!(
            web_mode(Path::new("/data"), None),
            Mode::Database(PathBuf::from("/data"))
        );
        assert_eq!(
            web_mode(Path::new("/data"), Some(Path::new("examples"))),
            Mode::Folder(PathBuf::from("examples"))
        );
    }

    #[test]
    fn parse_diff_subcommand() {
        let cli = parse_args(&["diff", "base", "head"]);
        assert_eq!(
            cli.command,
            Some(Command::Diff {
                before: PathBuf::from("base"),
                after: PathBuf::from("head"),
            })
        );
    }

    /// A project directory holding `main.hcl` with `hcl`.
    fn project_with(hcl: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("main.hcl"), hcl).unwrap();
        dir
    }

    const BATTERY: &str =
        "component \"battery\" {\n  full_name = \"Battery\"\n  tags = [\"power\"]\n}\n";

    #[test]
    fn diff_of_a_project_with_itself_is_empty() {
        let dir = example_dir("drone");
        let diff = diff_projects(&dir, &dir).unwrap();
        assert!(diff.comparable && diff.is_empty(), "{diff:?}");
        assert_eq!(format_diff(&diff, false), "no model changes");
    }

    #[test]
    fn diff_lists_added_removed_and_changed_entities() {
        let before = project_with(BATTERY);
        let after = project_with(&format!(
            "{}component \"charger\" {{}}\n",
            BATTERY.replace("[\"power\"]", "[\"power\", \"main\"]")
        ));
        let diff = diff_projects(before.path(), after.path()).unwrap();
        assert_eq!(
            format_diff(&diff, false),
            "~ component battery (tags)\n+ component charger\n\
             1 added, 0 removed, 1 changed, 0 renamed"
        );
        let reversed = diff_projects(after.path(), before.path()).unwrap();
        assert!(format_diff(&reversed, false).contains("- component charger"));
    }

    #[test]
    fn diff_needs_two_projects_whose_models_resolve() {
        let good = project_with(BATTERY);
        let empty = tempfile::tempdir().unwrap();
        let err = diff_projects(good.path(), empty.path()).unwrap_err();
        assert!(format!("{err:#}").contains("no main.hcl"), "{err:#}");
        let broken = project_with("component {");
        let err = diff_projects(good.path(), broken.path()).unwrap_err();
        assert!(format!("{err:#}").contains("does not resolve"), "{err:#}");
    }

    #[test]
    fn run_diff_succeeds_even_when_the_models_differ() {
        let before = project_with(BATTERY);
        let after = project_with("");
        let cli = parse_args(&["diff", "a", "b"]);
        assert_eq!(run_diff(&cli, before.path(), after.path(), false), 0);
        assert_eq!(
            run_diff(&cli, before.path(), Path::new("/nonexistent"), false),
            1
        );
    }

    #[test]
    fn parse_users_subcommand() {
        let cli = parse_args(&["users", "add", "ada", "--admin", "--data-dir", "/data"]);
        assert_eq!(
            cli.command,
            Some(Command::Users {
                data_dir: PathBuf::from("/data"),
                action: UsersAction::Add {
                    handle: "ada".to_owned(),
                    name: None,
                    admin: true,
                },
            })
        );
    }

    /// Runs `rhizome users <action>` on `data_dir` and returns its stdout.
    fn users_output(data_dir: &Path, action: &UsersAction) -> anyhow::Result<String> {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let mut out = Vec::new();
        runtime.block_on(users(data_dir, action, &mut out))?;
        Ok(String::from_utf8(out).unwrap())
    }

    #[test]
    fn users_add_list_link_and_deactivate() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        let link = users_output(
            &data,
            &UsersAction::Add {
                handle: "ada".to_owned(),
                name: Some("Ada Lovelace".to_owned()),
                admin: true,
            },
        )
        .unwrap();
        assert!(link.starts_with("/sign-in#"), "{link}");
        assert!(data.join("rhizome.db").is_file());

        let taken = users_output(
            &data,
            &UsersAction::Add {
                handle: "ada".to_owned(),
                name: None,
                admin: false,
            },
        );
        assert!(taken.unwrap_err().to_string().contains("taken"));
        users_output(
            &data,
            &UsersAction::Add {
                handle: "bob".to_owned(),
                name: None,
                admin: false,
            },
        )
        .unwrap();

        let deactivate = UsersAction::Deactivate {
            handle: "bob".to_owned(),
        };
        users_output(&data, &deactivate).unwrap();
        assert_eq!(
            users_output(&data, &UsersAction::List).unwrap(),
            "ada\tAda Lovelace\tadmin\nbob\tbob\tdeactivated\n"
        );
        let refused = users_output(
            &data,
            &UsersAction::SignInLink {
                handle: "bob".to_owned(),
            },
        );
        assert!(refused.unwrap_err().to_string().contains("deactivated"));

        users_output(
            &data,
            &UsersAction::Reactivate {
                handle: "bob".to_owned(),
            },
        )
        .unwrap();
        let link = users_output(
            &data,
            &UsersAction::SignInLink {
                handle: "bob".to_owned(),
            },
        )
        .unwrap();
        assert!(link.starts_with("/sign-in#"), "{link}");
        assert!(
            users_output(
                &data,
                &UsersAction::SignInLink {
                    handle: "nobody".to_owned(),
                },
            )
            .is_err()
        );
    }

    #[test]
    fn parse_lsp_subcommand() {
        let cli = parse_args(&["lsp"]);
        assert!(
            matches!(cli.command, Some(Command::Lsp)),
            "expected Lsp subcommand"
        );
    }

    // ── pipeline (unit-level) ─────────────────────────────────────────────

    #[test]
    fn run_check_drone_exit_0() {
        let cli = parse_args(&[
            "check",
            example_dir("drone").to_str().unwrap(),
            "--no-color",
        ]);
        let code = run(&cli);
        assert_eq!(code, 0, "drone check should exit 0 (warnings only)");
    }

    #[test]
    fn run_strict_drone_exit_1() {
        let cli = parse_args(&[
            "check",
            example_dir("drone").to_str().unwrap(),
            "--strict",
            "--no-color",
        ]);
        let code = run(&cli);
        assert_eq!(code, 1, "drone check --strict should exit 1 (has warnings)");
    }

    #[test]
    fn run_invalid_path_exit_1() {
        let cli = parse_args(&[
            "check",
            "/nonexistent/path/that/does/not/exist",
            "--no-color",
        ]);
        let code = run(&cli);
        assert_eq!(code, 1, "invalid path should exit 1");
    }

    // ── warning levels ────────────────────────────────────────────────────

    #[test]
    fn parse_warning_level_defaults_to_component() {
        let cli = parse_args(&["examples/drone"]);
        assert_eq!(cli.warning_level, WarningLevel::Component);
    }

    #[test]
    fn parse_warning_level_accepts_every_level() {
        for level in WarningLevel::ALL {
            let level_arg = level.to_string();
            let cli = parse_args(&["check", "examples/drone", "--warning-level", &level_arg]);
            assert_eq!(cli.warning_level, level, "--warning-level {level_arg}");
        }
    }

    #[test]
    fn parse_warning_level_rejects_unknown_level() {
        let result = Cli::try_parse_from(["rhizome", "check", "--warning-level", "verbose", "."]);
        assert!(
            result.is_err(),
            "an unknown warning level must be rejected at parse time"
        );
    }

    #[test]
    fn load_sources_requires_the_marker_at_the_root() {
        let dir = tempfile::tempdir().expect("tempdir");
        // Neither another model file nor a nested project makes a project.
        std::fs::write(dir.path().join("system.hcl"), "system \"s\" {}").expect("write");
        std::fs::create_dir(dir.path().join("nested")).expect("mkdir");
        std::fs::write(dir.path().join("nested/main.hcl"), "system \"s\" {}").expect("write");

        let err = load_sources(dir.path()).expect_err("no main.hcl at the root");
        assert!(err.to_string().contains("no main.hcl found"), "{err}");
    }

    #[test]
    fn load_sources_takes_only_the_marker_views_and_docs() {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path();
        std::fs::write(root.join("main.hcl"), "system \"s\" {}").expect("write");
        std::fs::create_dir_all(root.join("views")).expect("mkdir");
        std::fs::write(root.join("views/v.hcl"), "view \"v\" {}").expect("write");
        std::fs::create_dir_all(root.join("docs")).expect("mkdir");
        std::fs::write(root.join("docs/s.md"), "# s").expect("write");
        // Strays that must not be compiled.
        std::fs::write(root.join("system.hcl"), "system \"s\" {}").expect("write");
        std::fs::write(root.join("README.md"), "# readme").expect("write");
        std::fs::create_dir_all(root.join("infra")).expect("mkdir");
        std::fs::write(root.join("infra/main.hcl"), "system \"s\" {}").expect("write");

        let names: Vec<String> = load_sources(root)
            .expect("loads")
            .into_iter()
            .map(|source| {
                Path::new(&source.filename)
                    .strip_prefix(root)
                    .expect("inside root")
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(names, ["docs/s.md", "main.hcl", "views/v.hcl"]);
    }

    #[test]
    fn load_sources_adds_flow_files_by_project_relative_name() {
        let dir = project_with_system_hcl("system \"s\" {}");
        let root = dir.path();
        std::fs::create_dir_all(root.join("flows/nested")).expect("mkdir");
        std::fs::write(root.join("flows/tour.hcl"), "flow {}").expect("write");
        std::fs::write(root.join("flows/nested/x.hcl"), "flow {}").expect("write");
        std::fs::write(root.join("flows/notes.md"), "# notes").expect("write");

        let sources = load_sources(root).expect("loads");
        let flows: Vec<&str> = sources
            .iter()
            .map(|source| source.filename.as_str())
            .filter(|name| name.contains("flows"))
            .collect();
        assert_eq!(flows, ["flows/tour.hcl"]);
        // The compiler sees the Flow: it has no steps (W025).
        let result = rhizome_core::compile(&sources);
        assert!(
            result
                .diagnostics
                .iter()
                .any(|d| d.code == rhizome_core::DiagnosticCode::W025),
            "{:?}",
            result.diagnostics
        );
    }

    /// Writes `hcl` as the only `main.hcl` of a fresh temporary project.
    fn project_with_system_hcl(hcl: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("main.hcl"), hcl).expect("write main.hcl");
        dir
    }

    /// Runs `check --strict` at `level`; warnings alone decide the exit code.
    fn check_strict_at(dir: &Path, level: WarningLevel) -> i32 {
        let level_arg = level.to_string();
        let cli = parse_args(&[
            "check",
            dir.to_str().expect("test paths are UTF-8"),
            "--strict",
            "--no-color",
            "--warning-level",
            &level_arg,
        ]);
        run(&cli)
    }

    #[test]
    fn check_reports_what_validators_find() {
        let dir = project_with_system_hcl("component \"motor\" {\n  leaf = true\n}\n");
        let scripts = dir.path().join("scripts");
        std::fs::create_dir_all(scripts.join("validators")).expect("scripts dir creates");
        let write = |name: &str, code: &str| {
            std::fs::write(scripts.join(name), code).expect("script writes");
        };
        write(
            "lib.js",
            "export const tagged = (part) => part.tags.length > 0;",
        );
        write("not-a-validator.js", "report.error('not run');");
        write("validators/tags.js", "");
        let level = WarningLevel::Business;
        assert_eq!(check_strict_at(dir.path(), level), 0, "nothing found");

        write(
            "validators/tags.js",
            "import { tagged } from '../lib.js';
             for (const part of project.components) {
               if (!tagged(part)) report.error(`${part} has no tags`, part);
             }",
        );
        let sources = load_sources(dir.path()).expect("loads");
        let warnings: Vec<String> = validate(dir.path(), &sources)
            .expect("scripts are readable")
            .iter()
            .map(|warning| format_diagnostic(warning, false))
            .collect();
        let main = dir.path().join("main.hcl");
        assert_eq!(
            warnings,
            [format!(
                "⚠ W028  {}:1  motor has no tags (`scripts/validators/tags.js`)",
                main.display()
            )]
        );
        // A warning: it only fails the check with `--strict`.
        assert_eq!(check_strict_at(dir.path(), level), 1);
        let path = dir.path().to_str().expect("test paths are UTF-8");
        assert_eq!(run(&parse_args(&["check", path, "--no-color"])), 0);
    }

    /// Raises exactly one architectural warning: W003 for the unwired instance.
    const ARCHITECTURAL_ONLY: &str = r#"component "c" {
  leaf        = true
  full_name = "d"
}

system "s" {
  full_name = "d"
  instance "i" { source = "c" }
}
"#;

    /// Raises only component-level warnings: a protocol without messages
    /// (W011). Both instances are wired, so no W003. The connection names
    /// ports on a leaf protocol with matching protocols, so it is complete
    /// and raises no architectural W019.
    const COMPONENT_ONLY: &str = r#"protocol "bus" {
  full_name = "d"
  leaf      = true
}

component "c" {
  full_name = "d"
  leaf        = true

  port "p" {
    protocol = "bus"
    role     = "r"
  }
}

system "s" {
  full_name = "d"

  instance "i" { source = "c" }
  instance "j" { source = "c" }

  connection "l" {
    full_name = "d"
    from        = "i/p"
    to          = "j/p"
  }
}
"#;

    #[test]
    fn business_level_suppresses_everything_below_it() {
        let architectural = project_with_system_hcl(ARCHITECTURAL_ONLY);
        let component = project_with_system_hcl(COMPONENT_ONLY);
        assert_eq!(
            check_strict_at(architectural.path(), WarningLevel::Business),
            0,
            "business level must hide W003"
        );
        assert_eq!(
            check_strict_at(component.path(), WarningLevel::Business),
            0,
            "business level must hide W011"
        );
    }

    #[test]
    fn architectural_level_reports_architectural_but_not_component_warnings() {
        let architectural = project_with_system_hcl(ARCHITECTURAL_ONLY);
        let component = project_with_system_hcl(COMPONENT_ONLY);
        assert_eq!(
            check_strict_at(architectural.path(), WarningLevel::Architectural),
            1,
            "architectural level must report W003"
        );
        assert_eq!(
            check_strict_at(component.path(), WarningLevel::Architectural),
            0,
            "architectural level must hide W011"
        );
    }

    #[test]
    fn component_level_reports_every_warning() {
        let architectural = project_with_system_hcl(ARCHITECTURAL_ONLY);
        let component = project_with_system_hcl(COMPONENT_ONLY);
        assert_eq!(
            check_strict_at(architectural.path(), WarningLevel::Component),
            1,
            "component level must report W003"
        );
        assert_eq!(
            check_strict_at(component.path(), WarningLevel::Component),
            1,
            "component level must report W011"
        );
    }

    #[test]
    fn errors_are_reported_regardless_of_warning_level() {
        let dir = project_with_system_hcl(
            "system \"s\" {\n  instance \"a\" {\n    source = \"missing\"\n  }\n}\n",
        );
        for level in WarningLevel::ALL {
            assert_eq!(
                check_strict_at(dir.path(), level),
                1,
                "E014 must survive the {level} warning level"
            );
        }
    }

    // ── fmt command ───────────────────────────────────────────────────────

    /// Write a minimal project into a temp dir (main.hcl with messy
    /// whitespace) and return its path.
    fn messy_project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(
            dir.path().join("main.hcl"),
            "project {\n  name = \"fmt-test\"\n}\n\nprotocol \"sig\" {\n  \n  full_name = \"x\"\n}\n\n\ncomponent \"a\" {\n  \t\tleaf = true\nfull_name = \"A\"\n}\n",
        )
        .expect("write messy main.hcl");
        dir
    }

    #[test]
    fn fmt_check_no_op_when_already_formatted() {
        let dir = tempfile::tempdir().expect("tempdir");
        // This is the canonical output of serializer for a minimal project
        // (note the aligned `name    =`). An already-formatted project must
        // make `--check` exit 0.
        std::fs::write(
            dir.path().join("main.hcl"),
            "project {\n  name    = \"fmt-test\"\n}\n",
        )
        .expect("write clean main.hcl");
        let cli = parse_args(&["fmt", dir.path().to_str().unwrap(), "--check", "--no-color"]);
        // Should not fail (exit 0) because the input is already canonical.
        let code = run(&cli);
        assert_eq!(code, 0, "--check on formatted project should exit 0");
    }

    #[test]
    fn fmt_check_detects_messy_and_formats() {
        let dir = messy_project();
        let check_cli = parse_args(&["fmt", dir.path().to_str().unwrap(), "--check", "--no-color"]);
        let code = run(&check_cli);
        assert_eq!(code, 1, "--check should fail on messy formatting");

        // Now actually format.
        let fmt_cli = parse_args(&["fmt", dir.path().to_str().unwrap(), "--no-color"]);
        let code = run(&fmt_cli);
        assert_eq!(code, 0, "fmt should exit 0 after writing");

        // And check should pass now.
        let check_cli2 =
            parse_args(&["fmt", dir.path().to_str().unwrap(), "--check", "--no-color"]);
        assert_eq!(run(&check_cli2), 0, "--check should pass after formatting");

        // The canonical file should round-trip: reformatting is idempotent.
        let again = parse_args(&["fmt", dir.path().to_str().unwrap(), "--no-color"]);
        assert_eq!(run(&again), 0);
        let check3 = parse_args(&["fmt", dir.path().to_str().unwrap(), "--check", "--no-color"]);
        assert_eq!(run(&check3), 0, "second check after second fmt stays clean");
    }

    #[test]
    fn fmt_does_not_write_on_compile_error() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("main.hcl"), "this is not hcl").expect("write broken hcl");
        let cli = parse_args(&["fmt", dir.path().to_str().unwrap(), "--no-color"]);
        let code = run(&cli);
        assert_eq!(code, 1, "fmt on compile error should exit 1");
    }

    #[test]
    fn fmt_ignores_view_files() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(dir.path().join("views")).expect("mkdir views");
        // A diagram file holding two views would fail compilation, but `fmt`
        // must ignore view files entirely.
        let diagram = "view \"a\" { system = \"s\" }\nview \"b\" { system = \"s\" }\n";
        std::fs::write(dir.path().join("views/overview.hcl"), diagram).expect("write diagram");
        std::fs::write(
            dir.path().join("main.hcl"),
            "system \"s\" { full_name = \"d\" }\n",
        )
        .expect("write system");

        let cli = parse_args(&["fmt", dir.path().to_str().unwrap(), "--no-color"]);
        assert_eq!(
            run(&cli),
            0,
            "fmt must succeed despite an invalid view file"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("views/overview.hcl")).unwrap(),
            diagram,
            "fmt must not touch diagram files"
        );
    }

    // ── watch command ─────────────────────────────────────────────────────

    #[test]
    fn parse_watch_subcommand() {
        let cli = parse_args(&["watch", "examples/drone"]);
        assert!(
            matches!(cli.command, Some(Command::Watch { .. })),
            "expected Watch subcommand"
        );
    }

    #[test]
    fn debounce_drains_rapid_events() {
        use std::sync::mpsc;
        use std::time::Duration;

        let (tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();

        // Pre-fill the channel with 5 events before the window starts.
        for _ in 0..5 {
            tx.send(Ok(notify::Event::new(notify::EventKind::Any)))
                .unwrap();
        }
        drop(tx); // close sender so recv_timeout returns Disconnected when empty

        let drained = drain_debounce(&rx, Duration::from_millis(50));
        assert_eq!(drained.len(), 5, "all 5 rapid events should be consumed");
        assert!(
            rx.try_recv().is_err(),
            "channel should be empty after drain"
        );
    }

    #[test]
    fn debounce_does_not_block_past_window() {
        use std::sync::mpsc;
        use std::time::{Duration, Instant};

        // Empty channel — drain should return promptly after the window.
        let (_tx, rx) = mpsc::channel::<notify::Result<notify::Event>>();
        let start = Instant::now();
        let drained = drain_debounce(&rx, Duration::from_millis(50));
        let elapsed = start.elapsed();

        assert!(drained.is_empty(), "nothing to drain");
        // Should exit in roughly the window duration (allow generous slack).
        assert!(
            elapsed < Duration::from_millis(500),
            "drain took too long: {elapsed:?}"
        );
    }
}
