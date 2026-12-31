//! Integration tests that exercise the CLI pipeline end-to-end against the
//! worked examples shipped with the repository.

// Integration test crates are not compiled with `#[cfg(test)]`, so the
// `allow-expect-in-tests` setting in clippy.toml does not apply here.
#![allow(clippy::expect_used)]
#![allow(clippy::unwrap_used)]

use clap::Parser as _;
use rhizome_cli::cli::{Cli, run};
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

#[test]
fn build_examples_exit_0() {
    // Every example under `examples/`: the list is generated from that
    // directory by rhizome-core's build script, so a new example is covered
    // without touching this test.
    let examples = rhizome_core::example_projects();
    assert!(!examples.is_empty(), "no embedded example projects");
    for example in examples.iter().map(|project| project.id) {
        let cli = parse_args(&[
            "build",
            example_dir(example).to_str().unwrap(),
            "--no-color",
        ]);
        let code = run(&cli);
        assert_eq!(code, 0, "{example} build should exit 0");
    }
}

#[test]
fn render_draws_every_view_of_the_examples() {
    let out = tempfile::tempdir().expect("tempdir");
    for example in rhizome_core::example_projects() {
        let pictures = out.path().join(example.id);
        let cli = parse_args(&[
            "render",
            example_dir(example.id).to_str().unwrap(),
            "--out",
            pictures.to_str().unwrap(),
        ]);
        assert_eq!(run(&cli), 0, "{} render should exit 0", example.id);

        let is_view = |path: &&str| path.starts_with("views/");
        let views = example.files.iter().map(|file| file.path).filter(is_view);
        let drawn = std::fs::read_dir(&pictures).expect("pictures").count();
        assert_eq!(drawn, views.count(), "pictures of {}", example.id);
    }
}

/// Runs `rhizome render` on a project and answers the exit code, the standard
/// output and the standard error.
fn render(project: &std::path::Path, args: &[&str]) -> (Option<i32>, String, String) {
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_rhizome"))
        .arg("render")
        .arg(project)
        .args(args)
        .output()
        .expect("rhizome runs");
    let text = |bytes| String::from_utf8(bytes).expect("UTF-8");
    (
        output.status.code(),
        text(output.stdout),
        text(output.stderr),
    )
}

#[test]
fn render_reports_warnings_and_fails_on_them_with_strict() {
    let drone = example_dir("drone");
    let out = tempfile::tempdir().expect("tempdir");
    let file = out.path().join("quadcopter.svg");
    let args = [
        "--view",
        "quadcopter",
        "--out",
        out.path().to_str().unwrap(),
    ];
    let paths = format!("{}\n", file.display());

    let (code, stdout, stderr) = render(&drone, &args);
    assert_eq!((code, &stdout), (Some(0), &paths));
    assert!(stderr.contains("⚠ W"), "{stderr}");
    assert!(stderr.contains("\n0 errors, "), "{stderr}");

    let (code, stdout, strict) = render(&drone, &[&args[..], &["--strict"]].concat());
    assert_eq!((code, &stdout, &strict), (Some(1), &paths, &stderr));
}

#[test]
fn render_answers_in_json() {
    let drone = example_dir("drone");
    let out = tempfile::tempdir().expect("tempdir");
    let json = |args: &[&str]| {
        let args = [&["--json", "--out", out.path().to_str().unwrap()], args].concat();
        let (code, stdout, stderr) = render(&drone, &args);
        assert_eq!(stderr, "");
        let json: serde_json::Value = serde_json::from_str(&stdout).expect("JSON");
        (code, json)
    };
    let count = |json: &serde_json::Value, key: &str| json[key].as_array().unwrap().len();

    let (code, all) = json(&["--view", "quadcopter"]);
    assert_eq!(code, Some(0));
    let file = out.path().join("quadcopter.svg");
    assert_eq!(all["files"], serde_json::json!([file]));
    assert_eq!(count(&all, "errors"), 0);
    assert!(count(&all, "warnings") > 0);
    assert_eq!(all["warning_level"], "component");
    assert_eq!(all.get("score"), None);

    let level = ["--view", "quadcopter", "--warning-level", "business"];
    let (_, fewer) = json(&level);
    assert!(count(&fewer, "warnings") < count(&all, "warnings"));

    let (code, failed) = json(&["--view", "nowhere"]);
    assert_eq!(code, Some(1));
    assert_eq!(failed["files"], serde_json::json!([]));
    assert_eq!(count(&failed, "errors"), 1);
    assert_eq!(failed["errors"][0]["code"], "E000");
    let message = failed["errors"][0]["message"].as_str().unwrap();
    assert!(
        message.starts_with("no view is called `nowhere`"),
        "{message}"
    );
}

#[test]
fn check_drone_exits_0() {
    let cli = parse_args(&[
        "check",
        example_dir("drone").to_str().unwrap(),
        "--no-color",
    ]);
    let code = run(&cli);
    assert_eq!(code, 0, "drone check should exit 0 (warnings only)");
}

#[test]
fn check_drone_strict_exits_1() {
    let cli = parse_args(&[
        "check",
        example_dir("drone").to_str().unwrap(),
        "--strict",
        "--no-color",
    ]);
    let code = run(&cli);
    assert_eq!(code, 1, "drone check --strict should exit 1 (has warnings)");
}

/// The folder's name stands in for a missing one, also when it is not in the
/// path that Rhizome is given, and validators see the same one.
#[test]
fn a_project_without_a_name_is_called_after_its_folder() {
    let dir = tempfile::tempdir().expect("tempdir");
    let project = dir.path().join("airframe");
    let validators = project.join("scripts/validators");
    std::fs::create_dir_all(&validators).expect("mkdir");
    std::fs::write(project.join("main.hcl"), "system \"s\" {}\n").expect("write main.hcl");
    std::fs::write(
        validators.join("name.js"),
        "report.warning(`called ${project.name}`);",
    )
    .expect("write validator");

    for path in [".", project.to_str().unwrap()] {
        let output = std::process::Command::new(env!("CARGO_BIN_EXE_rhizome"))
            .args(["score", "--json", path])
            .current_dir(&project)
            .output()
            .expect("rhizome runs");
        let json: serde_json::Value = serde_json::from_slice(&output.stdout).expect("JSON");
        assert_eq!(json["score"]["system"], "airframe", "{path}");
        let warnings = json["warnings"].to_string();
        assert!(warnings.contains("called airframe"), "{path}: {warnings}");
    }
}

#[test]
fn check_invalid_path_exits_1() {
    let cli = parse_args(&[
        "check",
        "/nonexistent/path/that/does/not/exist",
        "--no-color",
    ]);
    let code = run(&cli);
    assert_eq!(code, 1, "invalid path should exit 1");
}

// ── watch ─────────────────────────────────────────────────────────────────────

/// Copy all `.hcl` files from `src` directory (non-recursively) to `dst`.
fn copy_hcl_files(src: &std::path::Path, dst: &std::path::Path) {
    for entry in std::fs::read_dir(src).expect("read dir") {
        let entry = entry.expect("dir entry");
        if entry.path().extension().is_some_and(|e| e == "hcl") {
            std::fs::copy(entry.path(), dst.join(entry.file_name())).expect("copy hcl");
        }
    }
}

/// Spawn `rhizome watch <dir> --no-color`, modify an `.hcl`
/// file after the initial build, assert that the build output is printed a
/// second time (proving the watcher re-triggered the pipeline), then kill the
/// process.
#[test]
fn watch_reruns_build_on_hcl_change() {
    use std::time::Duration;

    let tmp_project = tempfile::tempdir().expect("tempdir project");

    copy_hcl_files(&example_dir("drone"), tmp_project.path());

    let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_rhizome"))
        .args(["watch", tmp_project.path().to_str().unwrap(), "--no-color"])
        .stderr(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .spawn()
        .expect("failed to spawn rhizome watch");

    // Wait long enough for the initial build to complete and stabilise.
    std::thread::sleep(Duration::from_millis(1500));

    // Touch `main.hcl` to trigger a rebuild.
    let project_hcl = tmp_project.path().join("main.hcl");
    let content = std::fs::read_to_string(&project_hcl).expect("read main.hcl");
    std::fs::write(&project_hcl, format!("{content}\n// watch-test trigger\n"))
        .expect("write main.hcl");

    // Wait for the rebuild.
    std::thread::sleep(Duration::from_millis(1500));

    // Terminate and collect output.
    child.kill().expect("kill");
    let output = child.wait_with_output().expect("wait_with_output");
    let stderr = String::from_utf8_lossy(&output.stderr);

    // The "Watching …" banner must appear.
    assert!(
        stderr.contains("Watching"),
        "expected watching banner in stderr:\n{stderr}"
    );

    // The drone example always emits warnings, so each build cycle writes at
    // least one "W0xx" diagnostic line to stderr.  Two cycles means the marker
    // should appear at least twice.
    let cycles = stderr.matches("W0").count();
    assert!(
        cycles >= 2,
        "expected build output from ≥2 cycles (W0xx markers: {cycles}):\n{stderr}"
    );
}

/// `rhizome watch` on a project, killed when the test is over.
struct Watch {
    child: std::process::Child,
    /// What it prints to stderr.
    lines: std::sync::mpsc::Receiver<String>,
}

impl Watch {
    fn start(project: &std::path::Path) -> Self {
        use std::io::BufRead as _;

        let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_rhizome"))
            .args(["watch", project.to_str().unwrap(), "--no-color"])
            .stderr(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .expect("failed to spawn rhizome watch");
        let stderr = child.stderr.take().expect("piped stderr");
        let (sender, lines) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for line in std::io::BufReader::new(stderr).lines() {
                let _ = sender.send(line.expect("stderr is UTF-8"));
            }
        });
        Self { child, lines }
    }

    /// Waits for the build that prints `text`.
    fn wait_for(&self, text: &str) {
        let mut seen = String::new();
        while !seen.contains(text) {
            let line = self.lines.recv_timeout(std::time::Duration::from_secs(20));
            assert!(line.is_ok(), "no `{text}` in:\n{seen}");
            seen.extend(line);
            seen.push('\n');
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Scripts count from the moment there are any, also in a folder that takes the
/// place of another.
#[test]
fn watch_follows_the_scripts_folder() {
    let project = tempfile::tempdir().expect("tempdir project");
    let root = project.path();
    std::fs::write(root.join("main.hcl"), "system \"s\" {}\n").expect("write main.hcl");
    let write_validator = |folder: &str, says: &str| {
        let validators = root.join(folder).join("validators");
        std::fs::create_dir_all(&validators).expect("mkdir");
        std::fs::write(
            validators.join("a.js"),
            format!("report.error(\"{says}\");\n"),
        )
        .expect("write validator");
    };

    let watch = Watch::start(root);
    watch.wait_for("0 errors");
    write_validator("scripts", "from a new folder");
    watch.wait_for("from a new folder");
    write_validator("scripts", "edited");
    watch.wait_for("edited");

    write_validator("other", "from another folder");
    std::fs::rename(root.join("scripts"), root.join("old")).expect("rename");
    std::fs::rename(root.join("other"), root.join("scripts")).expect("rename");
    watch.wait_for("from another folder");
    write_validator("scripts", "edited again");
    watch.wait_for("edited again");

    // A folder of scripts moves as a whole.
    let validators = root.join("scripts/validators");
    std::fs::rename(&validators, root.join("scripts/off")).expect("rename");
    write_validator("old", "not watched");
    watch.wait_for("0 errors, 2 warnings");
    std::fs::rename(root.join("scripts/off"), &validators).expect("rename");
    watch.wait_for("edited again");
}

#[test]
fn watch_stops_cleanly_on_ctrl_c() {
    let project = tempfile::tempdir().expect("tempdir project");
    std::fs::write(project.path().join("main.hcl"), "system \"s\" {}\n").expect("write main.hcl");

    let mut watch = Watch::start(project.path());
    watch.wait_for("0 errors");
    let interrupt = std::process::Command::new("sh")
        .args(["-c", "kill -INT \"$0\"", &watch.child.id().to_string()])
        .status()
        .expect("sh runs");
    assert!(interrupt.success());

    watch.wait_for("Stopped watching.");
    assert!(watch.child.wait().expect("wait").success());
}

/// Write one LSP message (`Content-Length` framing) to `stdin`.
fn send_lsp(stdin: &mut impl std::io::Write, message: &serde_json::Value) {
    let body = message.to_string();
    write!(stdin, "Content-Length: {}\r\n\r\n{body}", body.len()).expect("write LSP message");
    stdin.flush().expect("flush LSP message");
}

/// `rhizome lsp` exits once the client sends `shutdown` then `exit`, so
/// editors do not have to kill it.
#[test]
fn lsp_exits_after_shutdown_and_exit() {
    use std::time::{Duration, Instant};

    let project = tempfile::tempdir().expect("tempdir project");
    let root_uri = format!("file://{}", project.path().display());
    let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_rhizome"))
        .arg("lsp")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .expect("failed to spawn rhizome lsp");
    let mut stdin = child.stdin.take().expect("piped stdin");
    send_lsp(
        &mut stdin,
        &serde_json::json!({"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"capabilities": {}, "rootUri": root_uri}}),
    );
    send_lsp(
        &mut stdin,
        &serde_json::json!({"jsonrpc": "2.0", "method": "initialized", "params": {}}),
    );
    send_lsp(
        &mut stdin,
        &serde_json::json!({"jsonrpc": "2.0", "id": 2, "method": "shutdown"}),
    );
    send_lsp(
        &mut stdin,
        &serde_json::json!({"jsonrpc": "2.0", "method": "exit"}),
    );

    let deadline = Instant::now() + Duration::from_secs(10);
    let status = loop {
        if let Some(status) = child.try_wait().expect("poll child") {
            break Some(status);
        }
        if Instant::now() > deadline {
            child.kill().expect("kill hung server");
            break None;
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let status = status.expect("rhizome lsp did not exit within 10s of `exit`");
    assert!(status.success(), "rhizome lsp exited with {status}");
}
