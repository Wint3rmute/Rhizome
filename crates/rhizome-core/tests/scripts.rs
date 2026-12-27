//! Scripts have the same result on every platform: the runs in
//! `scripts/runs.json` are checked here with the engine in this binary, and by
//! `web/src/scripts/parity.test.ts` with the one in the WASM package.

use std::collections::BTreeMap;
use std::path::Path;

use rhizome_core::{ScriptRun, Source, example_projects, is_script_source, run_script};

/// Set to `1` to rewrite `scripts/runs.json` instead of failing.
const UPDATE_ENV: &str = "RHIZOME_UPDATE_SCRIPT_RUNS";

/// Every example's scripts, and `language.js` in the drone example.
fn runs() -> BTreeMap<String, ScriptRun> {
    let mut runs = BTreeMap::new();
    for example in example_projects() {
        let mut sources: Vec<Source> = example
            .files
            .iter()
            .map(|file| Source {
                filename: file.path.to_owned(),
                content: file.content.to_owned(),
            })
            .collect();
        if example.id == "drone" {
            sources.push(Source {
                filename: "scripts/language.js".to_owned(),
                content: include_str!("scripts/language.js").to_owned(),
            });
        }
        for source in &sources {
            let path = &source.filename;
            if is_script_source(path) {
                let run = run_script(example.id, &sources, path);
                runs.insert(format!("{}/{path}", example.id), run);
            }
        }
    }
    runs
}

#[test]
fn scripts_have_the_recorded_results() {
    let runs = runs();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/scripts/runs.json");
    if std::env::var(UPDATE_ENV).is_ok_and(|value| value == "1") {
        let json = serde_json::to_string_pretty(&runs).unwrap();
        std::fs::write(&path, json + "\n").unwrap();
    }
    let recorded = std::fs::read_to_string(&path).unwrap();
    let recorded: BTreeMap<String, ScriptRun> = serde_json::from_str(&recorded).unwrap();
    assert_eq!(
        runs, recorded,
        "set {UPDATE_ENV}=1 to record the new results"
    );
}
