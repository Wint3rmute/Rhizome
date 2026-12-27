use super::validators::Runner;
use super::*;
use crate::{is_script_module, is_validator_source};
use std::collections::BTreeSet;
use std::path::Path;

const MODEL: &str = r#"
project {
  name    = "demo"
  authors = ["Ada"]
}

protocol "i2c" {
  full_name = "I2C bus"
  roles     = ["provider", "consumer"]
  leaf      = true

  message "reading" {
    field "celsius" {
      type = "float32"
      unit = "C"
    }
  }
}

component "sensor" {
  full_name = "Temperature sensor"
  tags      = ["electronics"]
  leaf      = true

  port "bus" {
    protocol = "i2c"
    role     = "provider"
  }
}

component "mcu" {
  leaf = true

  port "bus" {
    protocol = "i2c"
    role     = "consumer"
  }
}

component "board" {
  instance "sensor" { source = "sensor" }
  instance "mcu" { source = "mcu" }

  connection "readings" {
    from = "sensor/bus"
    to   = "mcu/bus"
  }
}

system "station" {
  instance "main-board" { source = "board" }
}
"#;

fn source(filename: &str, content: &str) -> Source {
    Source {
        filename: filename.to_owned(),
        content: content.to_owned(),
    }
}

/// The line of [`MODEL`] that holds `text`.
fn line_of(text: &str) -> u32 {
    let line = MODEL.lines().zip(1..).find(|(line, _)| line.contains(text));
    line.expect("in the model").1
}

/// Runs `code` as `scripts/test.js` on [`MODEL`].
fn run(code: &str) -> ScriptRun {
    run_script(
        "",
        &[
            source("main.hcl", MODEL),
            source("docs/sensor.md", "# Sensor\n"),
            source("scripts/test.js", code),
        ],
        "scripts/test.js",
    )
}

/// What `code` prints, one string per `console` call.
fn printed(code: &str) -> Vec<String> {
    let run = run(code);
    assert_eq!(run.problems, [], "{code}");
    assert!(run.passed);
    run.log.into_iter().map(|entry| entry.text).collect()
}

/// The only problem `code` ends with.
fn problem(code: &str) -> ScriptProblem {
    let run = run(code);
    assert!(!run.passed, "{code}");
    let [problem] = run.problems.as_slice() else {
        panic!("expected one problem: {:?}", run.problems);
    };
    problem.clone()
}

#[test]
fn a_script_reads_the_model() {
    assert_eq!(
        printed(
            r"
            console.log(project.name, project.authors);
            console.log(project.systems.join(), project.components.join());
            console.log(project.instances.join(' '));
            const [readings] = project.connections;
            console.log(`${readings}: ${readings.from} to ${readings.to} over ${readings.protocol}`);
            const sensor = readings.from.instance;
            console.log(sensor.parent, sensor.definition.fullName, sensor.docs);
            console.log(sensor.ports[0].owner === sensor, readings.parent === sensor.parent);
            const [field] = readings.protocol.messages[0].fields;
            console.log(field.label, field.type, field.unit);
            "
        ),
        [
            "demo [\n  \"Ada\"\n]",
            "station sensor,mcu,board",
            "station/main-board station/main-board/sensor station/main-board/mcu",
            "station/main-board/readings: station/main-board/sensor/bus to station/main-board/mcu/bus over i2c",
            "station/main-board Temperature sensor # Sensor\n",
            "true true",
            "celsius float32 C",
        ]
    );
}

#[test]
fn a_project_without_a_name_has_the_one_it_is_called_by() {
    let name_in = |hcl| {
        let sources = [
            source("main.hcl", hcl),
            source("scripts/a.js", "console.log(project.name)"),
        ];
        run_script("airframe", &sources, "scripts/a.js").log[0]
            .text
            .clone()
    };
    assert_eq!(name_in("system \"s\" {}"), "airframe");
    assert_eq!(name_in(MODEL), "demo");
}

#[test]
fn documentation_does_not_depend_on_the_order_of_the_files() {
    let docs_of = |names: &[&str]| {
        let mut sources = vec![
            source("main.hcl", MODEL),
            source("scripts/a.js", "console.log(project.components[0].docs)"),
        ];
        sources.extend(names.iter().map(|name| source(name, name)));
        run_script("", &sources, "scripts/a.js").log[0].text.clone()
    };
    let [z, a, direct] = ["docs/z/sensor.md", "docs/a/sensor.md", "docs/sensor.md"];
    assert_eq!(docs_of(&[z, a]), a);
    assert_eq!(docs_of(&[a, z]), a);
    assert_eq!(docs_of(&[a, direct, z]), direct);
}

#[test]
fn documentation_is_handed_over_once_however_many_instances_there_are() {
    let project = Project::new(
        "",
        &[
            source("main.hcl", MODEL),
            source("docs/sensor.md", "# Sensor"),
        ],
    );
    let data = serde_json::to_string(&project.model().unwrap().data).unwrap();
    assert_eq!(data.matches("# Sensor").count(), 1);
}

#[test]
fn elements_print_and_serialize_with_references_as_paths() {
    let printed_json = printed("console.log(JSON.stringify(project.components[0]))");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&printed_json[0]).unwrap(),
        serde_json::json!({
            "kind": "component",
            "label": "sensor",
            "path": "sensor",
            "fullName": "Temperature sensor",
            "tags": ["electronics"],
            "file": "main.hcl",
            "line": line_of("component \"sensor\""),
            "icon": null,
            "level": 1,
            "leaf": true,
            "docs": "# Sensor\n",
            "parent": null,
            "definition": null,
            "instances": [],
            "ports": ["sensor/bus"],
            "connections": [],
        })
    );
    assert_eq!(
        printed("console.log({ all: project.systems, one: project.systems[0] }, undefined, 1n)"),
        ["{\n  \"all\": [\n    \"station\"\n  ],\n  \"one\": \"station\"\n} undefined 1"]
    );
}

#[test]
fn the_model_is_read_only() {
    for code in [
        "project.name = 'x'",
        "project.systems.push(1)",
        "project.components[0].label = 'x'",
        "project.components[0].tags.push('x')",
        "project.protocols[0].messages[0].fields[0].unit = 'K'",
    ] {
        let message = problem(code).message;
        assert!(message.starts_with("TypeError: "), "{code}: {message}");
    }
}

#[test]
fn reported_problems_point_at_the_element() {
    let run = run(r"
        report.warning('no level');
        report.error('needs a shield', project.instances[1]);
    ");
    assert!(!run.passed);
    assert_eq!(
        run.problems,
        [
            ScriptProblem {
                level: ScriptLevel::Warning,
                ..ScriptProblem::error("no level")
            },
            ScriptProblem {
                element: Some("station/main-board/sensor".to_owned()),
                file: Some("main.hcl".to_owned()),
                line: Some(line_of("instance \"sensor\"")),
                ..ScriptProblem::error("needs a shield")
            },
        ]
    );
}

#[test]
fn warnings_alone_pass() {
    let run = run("report.warning('hm')");
    assert!(run.passed);
    assert_eq!(run.problems.len(), 1);
}

#[test]
fn every_kind_of_element_has_its_place() {
    let run = run(r"
        const { systems, components, instances, connections, protocols } = project;
        const parts = [...systems, ...components, ...instances];
        const ports = parts.flatMap((part) => part.ports ?? []);
        const messages = protocols.flatMap((protocol) => protocol.messages);
        for (const element of [...parts, ...ports, ...connections, ...protocols, ...messages]) {
          const { kind, path, file, line } = element;
          report.warning(`${kind} ${path} ${file}:${line}`, element);
        }
    ");
    let mut kinds = BTreeSet::new();
    for problem in run.problems {
        let (kind, place) = problem.message.split_once(' ').unwrap();
        kinds.insert(kind.to_owned());
        let ScriptProblem {
            element: Some(element),
            file: Some(file),
            line: Some(line),
            ..
        } = &problem
        else {
            panic!("{problem:?}");
        };
        assert_eq!(place, format!("{element} {file}:{line}"));
    }
    assert_eq!(
        Vec::from_iter(kinds),
        [
            "component",
            "connection",
            "instance",
            "message",
            "port",
            "protocol",
            "system"
        ]
    );
}

#[test]
fn reporting_on_something_else_is_an_error() {
    for code in [
        "\nreport.error('x', 'station')",
        // Not even on what looks like an element: other parts of Rhizome read
        // the file that a problem names.
        "const fake = { file: { value: '/dev/zero' }, line: { value: 1 } };
         report.error('x', Object.create(project.systems[0], fake))",
        "const fake = { path: 'station', file: '/dev/zero', line: 1 };
         report.error('x', Object.setPrototypeOf(fake, Object.getPrototypeOf(project.systems[0])))",
        "const fake = new project.systems[0].constructor();
         report.error('x', Object.assign(fake, { file: '/dev/zero', line: 1 }))",
        "const fake = { get: (_, key) => (key === 'file' ? '/dev/zero' : 1) };
         report.error('x', new Proxy(project.systems[0], fake))",
    ] {
        assert_eq!(
            problem(code),
            ScriptProblem {
                file: Some("scripts/test.js".to_owned()),
                line: Some(2),
                ..ScriptProblem::error(
                    "TypeError: report.error(message, element): the element must be part of \
                     `project`"
                )
            },
            "{code}"
        );
    }
}

#[test]
fn a_script_cannot_send_a_problem_elsewhere() {
    // The worst it can do to the API is to name another element, or none.
    let run = run(r"
        Map.prototype.has = () => true;
        for (const number of [0, 1e9, undefined, '/dev/zero']) {
          Map.prototype.get = () => number;
          report.warning('x', { path: 'x', file: '/dev/zero', line: 1 });
        }
    ");
    let places: Vec<_> = run.problems.iter().map(|p| p.file.as_deref()).collect();
    let [main, script] = ["main.hcl", "scripts/test.js"].map(Some);
    assert_eq!(places, [main, None, None, script]);
}

#[test]
fn an_exception_fails_the_script_on_its_line() {
    let at = |line, message: &str| ScriptProblem {
        file: Some("scripts/test.js".to_owned()),
        line,
        ..ScriptProblem::error(message)
    };
    assert_eq!(
        problem("const a = 1;\nthrow new Error('mass budget exceeded');"),
        at(Some(2), "mass budget exceeded")
    );
    assert_eq!(
        problem("\n\nnope()"),
        at(Some(3), "ReferenceError: nope is not defined")
    );
    assert_eq!(problem("throw 'plain'"), at(None, "plain"));
    let syntax = problem("const ok = 1;\nconst = 2;");
    assert!(syntax.message.starts_with("SyntaxError: "), "{syntax:?}");
    assert_eq!(syntax.line, Some(2));
}

#[test]
fn what_a_script_said_before_it_failed_is_kept() {
    let run = run("console.log('one'); report.warning('two'); throw new Error('three')");
    assert_eq!(run.log.len(), 1);
    let messages: Vec<_> = run.problems.iter().map(|p| p.message.as_str()).collect();
    assert_eq!(messages, ["two", "three"]);
}

#[test]
fn async_code_runs_to_its_end() {
    assert_eq!(
        printed(
            "const later = async () => { await null; console.log('later') };
             later();
             await Promise.resolve();
             console.log('now');"
        ),
        ["later", "now"]
    );
    assert_eq!(
        problem("(async () => { await null; throw new Error('lost') })()").message,
        "lost"
    );
    assert_eq!(problem("await null; throw new Error('top')").message, "top");
    assert_eq!(
        printed("const p = Promise.reject(new Error('x')); await p.catch(() => {})"),
        [""; 0]
    );
    // A reason that is dealt with is the script's own business.
    assert_eq!(
        printed(
            "const reason = { toString() { report.error('asked for'); return 'x'; } };
             try { await Promise.reject(reason) } catch {}"
        ),
        [""; 0]
    );
    assert_eq!(
        problem("await new Promise(() => {})").message,
        "the script waits for a promise that never settles"
    );
}

#[test]
fn files_are_returned() {
    let run = run(r"
        output.file('parts.csv', 'a,b');
        output.file('model.json', { systems: project.systems });
        output.file('parts.csv', 'a,b,c');
    ");
    assert_eq!(
        run.files,
        [
            ScriptOutputFile {
                name: "parts.csv".to_owned(),
                content: "a,b,c".to_owned()
            },
            ScriptOutputFile {
                name: "model.json".to_owned(),
                content: "{\n  \"systems\": [\n    {".to_owned()
                    + run.files[1].content.split_once("[\n    {").unwrap().1
            },
        ]
    );
    for name in ["", "../x", "a\\\\b"] {
        let message = problem(&format!("output.file('{name}', '')")).message;
        assert!(message.contains("is not a file name"), "{message}");
    }
}

#[test]
fn nothing_outside_the_model_is_within_reach() {
    assert_eq!(
        printed(
            "console.log(Object.getOwnPropertyNames(globalThis).filter((name) =>
               /^(fetch|require|process|std|os|performance|XMLHttpRequest|WeakRef|setTimeout|host)$/
                 .test(name)).length)"
        ),
        ["0"]
    );
    for code in ["Date.now()", "new Date()", "Math.random()"] {
        let message = problem(code).message;
        assert!(message.contains("the same result on every run"), "{code}");
    }
    let message = problem("import 'fs'").message;
    assert!(message.contains("fs"), "{message}");
}

/// A script that would never end, or take the program down with it.
#[derive(Deserialize)]
struct Runaway {
    name: String,
    code: String,
    /// The problem it has to end with.
    message: String,
}

/// `web/src/scripts/runaway.test.ts` runs the same ones in WebAssembly.
fn runaways() -> Vec<Runaway> {
    serde_json::from_str(include_str!("../../tests/scripts/runaway.json")).unwrap()
}

#[test]
fn a_runaway_script_fails_with_an_error() {
    for Runaway {
        name,
        code,
        message,
    } in runaways()
    {
        let run = run(&code);
        assert!(!run.passed, "{name}");
        assert_eq!(run.problems.len(), 1, "{name}: {:?}", run.problems);
        let problem = &run.problems[0];
        assert_eq!(problem.message, message, "{name}");
        assert_eq!(problem.level, ScriptLevel::Error, "{name}");
        assert_eq!(problem.file.as_deref(), Some("scripts/test.js"), "{name}");
    }
}

#[test]
fn a_runaway_validator_is_a_compiler_warning() {
    for Runaway {
        name,
        code,
        message,
    } in runaways()
    {
        // What it found before counts, and so do the validators after it.
        let first = format!("report.error('first'); {code}");
        let warnings: Vec<String> = validated(
            "",
            &[
                ("main.hcl", MODEL),
                ("scripts/validators/a.js", &first),
                ("scripts/validators/b.js", "report.error('second');"),
            ],
        );
        let [first, runaway, second] = warnings.as_slice() else {
            panic!("{name}: {warnings:?}");
        };
        assert_eq!(first, "W028 scripts/validators/a.js first");
        assert!(
            runaway.starts_with("W028 scripts/validators/a.js"),
            "{runaway}"
        );
        let end = format!(" {message}");
        assert!(runaway.ends_with(&end), "{name}: {runaway}");
        assert_eq!(second, "W028 scripts/validators/b.js second");
    }
}

#[test]
fn a_script_with_slow_steps_is_stopped_in_time() {
    let script = source(
        "scripts/a.js",
        "console.log('started'); for (;;) 'x'.repeat(1e5).toUpperCase();",
    );
    let project = Project::new("", &[source("main.hcl", MODEL), script.clone()]);
    let limits = Limits {
        time: Duration::ZERO,
        ..LIMITS
    };
    let run = project.model().unwrap().run(&script, limits);
    assert!(!run.passed);
    assert_eq!(
        run.problems[0].message,
        "the script was stopped because the time limit of 30 seconds was reached"
    );
    assert_eq!(run.problems[0].file.as_deref(), Some("scripts/a.js"));
    assert_eq!(run.problems[0].line, Some(1));
    assert_eq!(run.log[0].text, "started");
}

#[test]
fn problems_without_an_end_are_too_much_output() {
    let mut problems = run("for (;;) report.warning('', project.systems[0]);").problems;
    let last = problems.pop().unwrap();
    assert_eq!(last.message, "the script's output is larger than 4 MB");
    assert!((40_000..65_000).contains(&problems.len()));
}

#[test]
fn a_script_has_its_memory_to_itself() {
    // Less than the model and the engine's own objects take.
    let limits = Limits {
        memory: 50_000,
        ..LIMITS
    };
    let run = |code| {
        let script = source("scripts/a.js", code);
        let project = Project::new("", &[source("main.hcl", MODEL), script.clone()]);
        project.model().unwrap().run(&script, limits)
    };
    let small = run("console.log(project.instances.length)");
    assert_eq!(small.problems, []);
    assert_eq!(small.log[0].text, "3");

    let large = run("\nconst all = new Array(1e4).fill(0);");
    let [problem] = large.problems.as_slice() else {
        panic!("one problem: {:?}", large.problems);
    };
    assert_eq!(
        problem.message,
        "the script was stopped because it used more than 0 MB of memory"
    );
    assert_eq!(problem.file.as_deref(), Some("scripts/a.js"));
    assert_eq!(problem.line, Some(2));
}

#[test]
fn a_script_can_nest_calls_and_recover_from_too_many() {
    let depth = printed(
        "let depth = 0;
         const again = () => { depth += 1; again(); };
         try { again(); } catch (error) { console.log(error.name); }
         console.log(depth);",
    );
    assert_eq!(depth[0], "RangeError");
    let depth: u32 = depth[1].parse().unwrap();
    assert!((200..400).contains(&depth), "{depth}");
}

#[test]
fn text_that_is_not_unicode_is_repaired() {
    assert_eq!(printed(r"console.log('a\ud800b')"), ["a\u{fffd}b"]);
}

#[test]
fn a_model_with_errors_is_not_run() {
    let run = run_script(
        "",
        &[
            source("main.hcl", "system \"s\" {\n  nope\n}"),
            source("scripts/a.js", "console.log(1)"),
        ],
        "scripts/a.js",
    );
    assert!(!run.passed);
    assert_eq!(run.log, []);
    assert!(
        run.problems[0]
            .message
            .starts_with("the script did not run")
    );
    assert_eq!(run.problems[0].file.as_deref(), Some("main.hcl"));
}

#[test]
fn a_project_without_a_model_is_not_run() {
    let sources = [source("scripts/validators/a.js", "report.error('ran')")];
    let run = run_script("", &sources, "scripts/validators/a.js");
    assert_eq!(
        run.problems[0].message,
        "the script did not run: the project has no `main.hcl`"
    );
    assert!(run_validators(Path::new(""), &sources).is_empty());
}

#[test]
fn only_scripts_are_run() {
    for path in ["scripts/missing.js", "main.hcl"] {
        let run = run_script("", &[source("main.hcl", MODEL)], path);
        assert_eq!(
            run.problems[0].message,
            format!("there is no script `{path}`")
        );
    }
    assert!(is_script_source("scripts/a.js"));
    assert!(is_script_module("scripts/a.js"));
    assert!(is_script_module("scripts/a/b.js"));
    assert!(!is_script_source("scripts/a/b.js"));
    for path in [
        "a.js",
        "scripts/.a.js",
        "scripts/.a/b.js",
        "scripts/a.ts",
        "x/scripts/a.js",
    ] {
        assert!(!is_script_source(path), "{path}");
        assert!(!is_script_module(path), "{path}");
    }
}

/// Runs `scripts/a.js`, the first of `files`, all named below `scripts/`.
fn run_files(files: &[(&str, &str)]) -> ScriptRun {
    let mut sources = vec![source("main.hcl", MODEL)];
    for (name, code) in files {
        sources.push(source(&format!("scripts/{name}"), code));
    }
    run_script("", &sources, "scripts/a.js")
}

/// The problem that ended the run, as `file:line message`.
fn failure(files: &[(&str, &str)]) -> String {
    let run = run_files(files);
    assert!(!run.passed);
    let [problem] = run.problems.as_slice() else {
        panic!("one problem: {:?}", run.problems);
    };
    format!(
        "{}:{} {}",
        problem.file.as_deref().unwrap_or("?"),
        problem
            .line
            .map_or_else(|| "?".to_owned(), |l| l.to_string()),
        problem.message
    )
}

#[test]
fn scripts_share_code() {
    let run = run_files(&[
        (
            "a.js",
            "import twice, { name } from './lib/b.js';
             import * as c from './c.js';
             const { late } = await import('./lib/../lib/late.js');
             console.log(twice(21), name, c.name === name, late);",
        ),
        (
            "lib/b.js",
            "import { factor } from '../c.js';
             console.log('b sees', project.name);
             export { name } from '../c.js';
             export default (x) => x * factor;",
        ),
        (
            "c.js",
            "console.log('c');
             export const factor = 2;
             export const name = 'shared';",
        ),
        ("lib/late.js", "export const late = await 'later';"),
    ]);
    assert_eq!(run.problems, []);
    let log: Vec<&str> = run.log.iter().map(|entry| entry.text.as_str()).collect();
    // Every file is evaluated once, in the order of the imports.
    assert_eq!(log, ["c", "b sees demo", "42 shared true later"]);
}

#[test]
fn files_can_import_each_other() {
    let run = run_files(&[
        (
            "a.js",
            "import { b } from './b.js'; export const a = () => 1; console.log(b());",
        ),
        (
            "b.js",
            "import { a } from './a.js'; export const b = () => a() + 1;",
        ),
    ]);
    assert_eq!(run.problems, []);
    assert_eq!(run.log[0].text, "2");
}

#[test]
fn a_script_can_speak_while_an_exception_is_made() {
    let run = run(
        "Object.defineProperty(Error.prototype, 'message', { set() { console.log('hi'); } });
         output.file('not/a/name', '');",
    );
    assert!(!run.passed);
    assert_eq!(run.log[0].text, "hi");
}

#[test]
fn an_exception_with_half_a_character_keeps_its_text() {
    let half = "'\u{1f680} drone'.slice(1)";
    for thrown in [format!("new Error({half})"), half.to_owned()] {
        let run = run(&format!("throw {thrown};"));
        let message = &run.problems[0].message;
        assert!(message.ends_with("\u{fffd} drone"), "{message}");
    }
}

#[test]
fn an_exception_points_into_the_file_it_comes_from() {
    let import = "\nimport { f } from './lib/b.js';\nf();";
    assert_eq!(
        failure(&[
            ("a.js", import),
            (
                "lib/b.js",
                "export const f = () => {\n  throw new Error('no');\n};"
            ),
        ]),
        "scripts/lib/b.js:2 no"
    );
    assert_eq!(
        failure(&[
            ("a.js", import),
            (
                "lib/b.js",
                "\n\nexport const f = 1; throw new Error('top');"
            )
        ]),
        "scripts/lib/b.js:3 top"
    );
    let syntax = failure(&[("a.js", import), ("lib/b.js", "\nexport const = 1;")]);
    assert!(
        syntax.starts_with("scripts/lib/b.js:2 SyntaxError: "),
        "{syntax}"
    );
    // Whatever signs of a stack trace the names of files and functions hold.
    for name in ["lib/function (copy).js", "at (1:2:3).js", "f (scripts/a.js"] {
        let import = format!("import {{ f }} from './{name}';\nf['a (b:1:2)']();");
        let code = "export const f = {\n  'a (b:1:2)'() {\n    throw new Error('no');\n  },\n};";
        assert_eq!(
            failure(&[("a.js", &import), (name, code)]),
            format!("scripts/{name}:3 no")
        );
        assert_eq!(
            failure(&[
                ("a.js", &import),
                (name, "\nthrow new Error('top'); export const f = 1;")
            ]),
            format!("scripts/{name}:2 top")
        );
    }
}

#[test]
fn an_import_that_leads_nowhere_says_why() {
    let b = ("lib/b.js", "export const b = 1;");
    for (import, expected) in [
        (
            "import { b } from './lib/c.js';",
            "cannot import `./lib/c.js`: there is no script file `scripts/lib/c.js`",
        ),
        (
            "import { b } from \"./lib/b\";",
            "cannot import `./lib/b`: there is no script file `scripts/lib/b`: \
             did you mean \"./lib/b.js\"?",
        ),
        (
            "import '../../../main.hcl';",
            "cannot import `../../../main.hcl`: there is no script file `main.hcl`",
        ),
        (
            "import _ from 'lodash';",
            "cannot import `lodash`: a script can only import files of the project's \
             `scripts/` folder, by a relative path such as \"./lib/units.js\"",
        ),
        (
            "await import('./no.js');",
            "cannot import `./no.js`: there is no script file `scripts/no.js`",
        ),
    ] {
        let code = format!("// First\n{import}");
        assert_eq!(
            failure(&[("a.js", &code), b]),
            format!("scripts/a.js:2 {expected}")
        );
    }
    let missing = failure(&[("a.js", "\nimport { c } from './lib/b.js';"), b]);
    assert!(
        missing.contains("Could not find export 'c' in module 'scripts/lib/b.js'"),
        "{missing}"
    );
    let caught = run_files(&[(
        "a.js",
        "try { await import('./no.js') } catch (e) { console.log(e.message) }",
    )]);
    assert!(caught.passed);
}

#[test]
fn the_compiler_ignores_scripts() {
    let result = compile(&[source("main.hcl", MODEL), source("scripts/a.js", "not hcl")]);
    assert!(result.model.is_some());
    assert!(!result.diagnostics.iter().any(Diagnostic::is_error));
}

/// `warnings` as `code file:line message`.
fn lines(warnings: Vec<Diagnostic>) -> Vec<String> {
    warnings
        .into_iter()
        .map(|d| {
            let file = d.file.unwrap().to_string_lossy().into_owned();
            let line = d.line.map(|line| format!(":{line}")).unwrap_or_default();
            format!("{} {file}{line} {}", d.code, d.message)
        })
        .collect()
}

/// The validators' warnings on `files` in the project directory `root`.
fn validated(root: &str, files: &[(&str, &str)]) -> Vec<String> {
    let sources: Vec<Source> = files
        .iter()
        .map(|(name, content)| source(&format!("{root}{name}"), content))
        .collect();
    lines(run_validators(Path::new(root), &sources))
}

#[test]
fn every_problem_of_a_validator_is_a_warning() {
    let files = [
        ("main.hcl", MODEL),
        (
            "scripts/validators/tags.js",
            r#"import { untagged } from "./lib/tags.js";
               for (const part of untagged(project.components)) {
                 report.error(`${part} has no tags`, part);
               }
               report.warning("tags are not final");"#,
        ),
        (
            "scripts/validators/lib/tags.js",
            "export const untagged = (parts) => parts.filter((part) => part.tags.length === 0);",
        ),
        (
            "scripts/validators/a-version.js",
            "// Not finished\nthrow new Error('no version');",
        ),
        ("scripts/validators/passes.js", "console.log('fine');"),
        ("scripts/not-a-validator.js", "report.error('not run');"),
    ];
    let mcu = line_of("component \"mcu\"");
    let board = line_of("component \"board\"");
    for root in ["", "some/dir/"] {
        assert_eq!(
            validated(root, &files),
            [
                format!(
                    "W028 {root}scripts/validators/a-version.js:2 \
                     no version"
                ),
                format!("W028 {root}main.hcl:{mcu} mcu has no tags (`scripts/validators/tags.js`)"),
                format!(
                    "W028 {root}main.hcl:{board} board has no tags (`scripts/validators/tags.js`)"
                ),
                format!(
                    "W028 {root}scripts/validators/tags.js \
                     tags are not final"
                ),
            ],
        );
    }
}

#[test]
fn a_warning_is_one_line_of_text() {
    let code = r"report.error('\n first\r\n\n  second\u001b[31m '); throw new Error('\n');";
    assert_eq!(
        validated(
            "",
            &[("main.hcl", MODEL), ("scripts/validators/a.js", code)]
        ),
        [
            "W028 scripts/validators/a.js first second [31m",
            "W028 scripts/validators/a.js:1 failed without a message",
        ]
    );
}

#[test]
fn a_validator_cannot_flood_the_other_warnings() {
    let code = "for (let i = 1; i <= 150; i += 1) report.warning(`${i}`); console.log('');
                throw new Error('é'.repeat(2000));";
    let files = [("main.hcl", MODEL), ("scripts/validators/a.js", code)];
    let warnings = validated("", &files);
    let [listed @ .., last, more] = warnings.as_slice() else {
        panic!("no warnings");
    };
    assert_eq!(listed.len(), 100);
    assert_eq!(listed[99], "W028 scripts/validators/a.js 100");
    let cut = "é".repeat(1000);
    assert_eq!(*last, format!("W028 scripts/validators/a.js:2 {cut}…"));
    assert_eq!(
        more,
        "W028 scripts/validators/a.js this validator found more problems: 50 are not listed"
    );

    // The web app runs one at a time and gets no more than it lists.
    let path = "scripts/validators/a.js";
    let run = run_validator("", &files.map(|(name, text)| source(name, text)), path);
    assert_eq!((run.problems.len(), run.log.len()), (102, 0));
    assert_eq!(lines(validator_warnings(path, &run)), warnings);
}

#[test]
fn a_validator_sees_the_name_of_the_directory() {
    let files = [
        ("main.hcl", "system \"s\" {}"),
        ("scripts/validators/a.js", "report.warning(project.name);"),
    ];
    // The tests run in the folder of this crate.
    for (root, name) in [("some/airframe/", "airframe"), ("./", "rhizome-core")] {
        assert_eq!(
            validated(root, &files),
            [format!("W028 {root}scripts/validators/a.js {name}")]
        );
    }
}

#[test]
fn validators_share_the_time_of_one_script() {
    let slow = "for (;;) 'x'.repeat(2e3).toUpperCase();";
    let sources = [
        source("main.hcl", MODEL),
        source("scripts/validators/a.js", "report.warning('fine');"),
        source("scripts/validators/b.js", slow),
        source("scripts/validators/c.js", "report.warning('not run');"),
        source("scripts/validators/d.js", "report.warning('not run');"),
    ];
    let project = Project::new("", &sources);
    let limits = Limits {
        time: Duration::from_millis(500),
        ..LIMITS
    };
    let [_, validators @ ..] = sources;
    let warnings = Runner::new().run(project, validators.to_vec(), limits);
    assert_eq!(
        lines(warnings),
        [
            "W028 scripts/validators/a.js fine",
            "W028 scripts/validators/b.js:1 the script was stopped because the time limit of \
             30 seconds was reached",
            "W028 scripts/validators/c.js this validator and 1 more did not run: a project can \
             have 100 validators, which share 30 seconds",
        ]
    );
}

#[test]
fn a_validator_that_cannot_be_stopped_is_left_behind() {
    // The engine does not look at the clock before this is done, which takes
    // some seconds.
    let endless = "const all = []; all.length = 3e8; all.reverse();";
    let runner = Runner::new();
    let run = || {
        let validators = [
            source("scripts/validators/a.js", "report.warning('fine');"),
            source("scripts/validators/b.js", endless),
            source("scripts/validators/c.js", ""),
        ];
        let limits = Limits {
            time: Duration::from_millis(100),
            ..LIMITS
        };
        let project = Project::new("", &[source("main.hcl", MODEL)]);
        lines(runner.run(project, validators.to_vec(), limits))
    };
    assert_eq!(
        run(),
        [
            "W028 scripts/validators/a.js fine",
            "W028 scripts/validators/b.js the script was stopped because the time limit of \
             30 seconds was reached",
            "W028 scripts/validators/c.js this validator did not run: a project can have \
             100 validators, which share 30 seconds",
        ]
    );
    assert_eq!(
        run(),
        [
            "W028 scripts/validators/b.js no validator ran: this one is still running from \
             before and cannot be stopped. Restart Rhizome to end it"
        ]
    );
}

#[test]
fn a_project_has_a_limited_number_of_validators() {
    let names: Vec<_> = (1..=101)
        .map(|number| format!("scripts/validators/{number:03}.js"))
        .collect();
    let mut files: Vec<_> = names
        .iter()
        .map(|name| (name.as_str(), "report.warning('ran');"))
        .collect();
    files.push(("main.hcl", MODEL));
    let warnings = validated("", &files);
    let [ran @ .., skipped] = warnings.as_slice() else {
        panic!("no warnings");
    };
    assert_eq!(ran.len(), 100);
    assert!(ran.iter().all(|warning| warning.ends_with(".js ran")));
    assert_eq!(
        skipped,
        "W028 scripts/validators/101.js this validator did not run: a project can have \
         100 validators, which share 30 seconds"
    );
}

#[test]
fn validators_do_not_run_on_a_model_with_errors() {
    let files = [
        (
            "main.hcl",
            "component \"a\" { instance \"b\" { source = \"c\" } }",
        ),
        ("scripts/validators/fails.js", "throw new Error('no');"),
    ];
    assert_eq!(validated("", &files), [""; 0]);
}

#[test]
fn a_validator_can_be_run_by_itself() {
    let run = run_script(
        "",
        &[
            source("main.hcl", MODEL),
            source("scripts/validators/a.js", "console.log('ran');"),
        ],
        "scripts/validators/a.js",
    );
    assert!(run.passed);
    assert_eq!(run.log[0].text, "ran");

    assert!(is_validator_source("scripts/validators/a.js"));
    for path in [
        "scripts/a.js",
        "scripts/validators/lib/a.js",
        "scripts/validators/a.md",
        "scripts/lib/validators/a.js",
        "validators/a.js",
        "scripts/validators/.a.js",
    ] {
        assert!(!is_validator_source(path), "{path}");
    }
}
