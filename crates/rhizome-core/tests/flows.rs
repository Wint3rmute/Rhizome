use rhizome_core::{
    DiagnosticCode, FlowDefinition, FlowHighlight, FlowParseError, FlowStep, FlowZoom, Source,
    compile, format_flow, is_flow_source, parse_flow, parse_views, serialize_model,
};

/// The Flow of `hcl`, as the file `flows/tour.hcl` holds it.
fn parse(hcl: &str) -> Result<FlowDefinition, FlowParseError> {
    parse_flow(hcl, "tour")
}

const DRONE_FLOW: &str = include_str!("../../../examples/drone/flows/mission-signal-check.hcl");
const DRONE_PROJECTED_VIEW: &str =
    include_str!("../../../examples/drone/views/mission-projected.hcl");

#[test]
fn drone_flow_round_trip_preserves_step_order_markdown_and_references() {
    let flow = parse_flow(DRONE_FLOW, "mission-signal-check").expect("drone Flow should parse");
    assert_eq!(flow.label, "mission-signal-check");
    assert_eq!(flow.full_name, "Drone mission signal check");
    assert_eq!(
        flow.description,
        "Follow control, sensor and video links across the drone systems."
    );
    assert_eq!(
        flow.steps
            .iter()
            .map(|step| step.label.as_str())
            .collect::<Vec<_>>(),
        [
            "overview",
            "control-link",
            "receiver-control",
            "motor-output",
            "sensor-input",
            "video-output",
        ]
    );

    let sensor = &flow.steps[4];
    assert_eq!(sensor.view.as_deref(), Some("flight-controller"));
    assert_eq!(
        sensor.description,
        "The MCU reads the **IMU** over SPI.\nIt reads the **barometer** over I2C.\n"
    );
    let highlight = sensor.highlight.as_ref().expect("sensor highlights");
    assert_eq!(
        highlight.instances,
        [
            "mission/drone/flight-controller/mcu",
            "mission/drone/flight-controller/imu",
            "mission/drone/flight-controller/barometer",
        ]
    );
    assert_eq!(
        highlight.connections,
        [
            "mission/drone/flight-controller/spi-imu",
            "mission/drone/flight-controller/i2c-baro",
        ]
    );

    let serialized = format_flow(&flow);
    assert_eq!(serialized, DRONE_FLOW);
    let reparsed =
        parse_flow(&serialized, "mission-signal-check").expect("serialized Flow should parse");
    assert_eq!(reparsed, flow);
    assert_eq!(format_flow(&reparsed), serialized);
}

#[test]
fn drone_projected_view_fixture_parses() {
    let views = parse_views(DRONE_PROJECTED_VIEW).expect("mission-projected should parse");
    assert_eq!(views.len(), 1);
    assert_eq!(views[0].label, "mission-projected");
    assert_eq!(views[0].nodes.len(), 2);
}

#[test]
fn flow_defaults_round_trip_without_inventing_highlights() {
    let flow = parse(
        r#"
flow {
  step "first" {
    view = "overview"
  }
}
"#,
    )
    .expect("minimal Flow should parse");

    assert_eq!(flow.label, "tour");
    assert_eq!(flow.full_name, "");
    assert_eq!(flow.description, "");
    assert_eq!(flow.steps[0].full_name, "");
    assert_eq!(flow.steps[0].description, "");
    assert_eq!(flow.steps[0].highlight, None);

    let serialized = format_flow(&flow);
    assert_eq!(parse(&serialized).expect("reparse"), flow);
}

#[test]
fn reordered_steps_keep_their_new_reading_order() {
    let mut flow = parse(DRONE_FLOW).expect("drone Flow should parse");
    flow.steps.swap(0, 5);

    let serialized = format_flow(&flow);
    let reparsed = parse(&serialized).expect("reordered Flow should parse");
    assert_eq!(reparsed, flow);
    assert_eq!(reparsed.steps[0].label, "video-output");
    assert_eq!(reparsed.steps[5].label, "overview");
}

#[test]
fn an_empty_highlight_block_parses_and_the_formatter_drops_it() {
    let flow = parse(
        r#"
flow {
  step "first" {
    view = "overview"
    highlight {}
  }
}
"#,
    )
    .expect("empty highlight should parse");

    assert_eq!(flow.steps[0].highlight, Some(FlowHighlight::default()));
    let serialized = format_flow(&flow);
    assert!(!serialized.contains("highlight"), "{serialized}");
    assert_eq!(
        parse(&serialized).expect("reparse").steps[0].highlight,
        None
    );
}

#[test]
fn heredoc_and_quoted_descriptions_keep_their_line_endings() {
    let flow = parse(
        r#"
flow {
  description = "quoted\n"

  step "heredoc" {
    view = "overview"
    description = <<-MD
      line
    MD
  }

  step "quoted" {
    view = "overview"
    description = "line\n"
  }
}
"#,
    )
    .expect("Markdown descriptions should parse");

    assert_eq!(flow.description, "quoted\n");
    assert_eq!(flow.steps[0].description, "line\n");
    assert_eq!(flow.steps[1].description, "line\n");

    let serialized = format_flow(&flow);
    assert!(serialized.contains("description = <<-MD"), "{serialized}");
    assert_eq!(parse(&serialized).expect("reparse"), flow);
}

#[test]
fn parser_rejects_unknown_structure_with_a_line() {
    let cases = [
        (
            "top-level attribute",
            "mystery = true\nflow {}\n",
            "unexpected top-level attribute 'mystery'",
            1,
        ),
        (
            "top-level block",
            "flow {}\n\nstep \"s\" {}\n",
            "unexpected top-level block 'step'",
            3,
        ),
        (
            "unknown Flow attribute",
            "flow {\n  mystery = true\n}\n",
            "mystery",
            1,
        ),
        (
            "unknown Flow block",
            "flow {\n  stage \"s\" {}\n}\n",
            "unexpected block type 'stage' inside flow `tour`",
            2,
        ),
        (
            "unknown step block",
            "flow {\n  step \"s\" {\n    view = \"v\"\n    highlite {}\n  }\n}\n",
            "unexpected block type 'highlite' inside step `s`",
            4,
        ),
        (
            "duplicate highlight",
            "flow {\n  step \"s\" {\n    view = \"v\"\n    highlight {}\n    highlight {}\n  }\n}\n",
            "more than one highlight",
            5,
        ),
        (
            "flow label",
            "flow \"extra\" {}\n",
            "the `flow` block takes no label",
            1,
        ),
        (
            "second flow",
            "flow {}\n\nflow {}\n",
            "exactly one `flow` block",
            3,
        ),
        ("no flow", "", "must hold one `flow` block", 0),
        (
            "empty step label",
            "flow {\n  step \"\" {}\n}\n",
            "must not be empty or contain `/`",
            2,
        ),
        (
            "step label with a slash",
            "flow {\n  step \"a/b\" {}\n}\n",
            "must not be empty or contain `/`",
            2,
        ),
        (
            "step label count",
            "flow {\n  step \"s\" \"extra\" {}\n}\n",
            "step block must have exactly one label",
            2,
        ),
        (
            "highlight label",
            "flow {\n  step \"s\" {\n    highlight \"x\" {}\n  }\n}\n",
            "highlight block does not take a label",
            3,
        ),
        (
            "highlight child",
            "flow {\n  step \"s\" {\n    highlight {\n      note {}\n    }\n  }\n}\n",
            "unexpected block type 'note' inside highlight",
            4,
        ),
    ];

    for (name, hcl, expected, line) in cases {
        let error = parse(hcl).expect_err(name);
        assert!(
            error.message.contains(expected),
            "{name}: expected {expected:?} in {:?}",
            error.message
        );
        assert_eq!(
            error.line,
            (line > 0).then_some(line),
            "{name}: wrong error line"
        );
    }
}

#[test]
fn missing_view_parses_as_empty_for_later_diagnostics() {
    let flow = parse("flow {\n  step \"s\" {}\n}\n").expect("parse");
    assert_eq!(flow.steps[0].view, None);
}

#[test]
fn flow_classification_is_root_relative_and_preserves_other_sources() {
    assert!(is_flow_source("flows/mission.hcl"));
    assert!(is_flow_source("./flows/mission.hcl"));
    for path in [
        "/tmp/flows/project/main.hcl",
        "views/flows/overview.hcl",
        "/tmp/project/views/flows/overview.hcl",
        "examples/drone/flows/mission.hcl",
        "flows/nested/mission.hcl",
        "flows/mission.md",
    ] {
        assert!(!is_flow_source(path), "{path} must not be a Flow source");
    }

    let absolute = compile(&[Source {
        filename: "/tmp/flows/project/main.hcl".to_owned(),
        content: "system \"main\" {}\n".to_owned(),
    }]);
    assert!(
        absolute
            .diagnostics
            .iter()
            .all(|diagnostic| !diagnostic.is_error())
    );
    let model = absolute
        .model
        .expect("absolute main.hcl should still compile");
    assert!(serialize_model(&model).contains("system \"main\""));

    let nested_view = compile(&[
        Source {
            filename: "main.hcl".to_owned(),
            content: "system \"main\" {}\n".to_owned(),
        },
        Source {
            filename: "views/flows/overview.hcl".to_owned(),
            content: "view \"overview\" { system = \"missing\" }\n".to_owned(),
        },
    ]);
    assert!(
        nested_view
            .diagnostics
            .iter()
            .any(|diagnostic| diagnostic.code == DiagnosticCode::E006),
        "views/flows/ must retain normal view validation: {:?}",
        nested_view.diagnostics
    );
}

#[test]
fn markdown_template_markers_round_trip_as_literal_text() {
    let flow = parse(
        r#"
flow {
  description = "flow $${name} %%{ if ok }"

  step "heredoc" {
    view = "overview"
    description = <<-MD
      $${name} %%{ if ok }
    MD
  }

  step "quoted" {
    view = "overview"
    description = "step $${name} %%{ if ok }"
  }
}
"#,
    )
    .expect("escaped template markers should parse");

    assert_eq!(flow.description, "flow ${name} %{ if ok }");
    assert_eq!(flow.steps[0].description, "${name} %{ if ok }\n");
    assert_eq!(flow.steps[1].description, "step ${name} %{ if ok }");

    let serialized = format_flow(&flow);
    assert!(serialized.contains("$${name}"), "{serialized}");
    assert!(serialized.contains("%%{ if ok }"), "{serialized}");
    assert_eq!(parse(&serialized).expect("reparse"), flow);
}

#[test]
fn flow_sources_do_not_change_model_compilation() {
    let main = Source {
        filename: "main.hcl".to_owned(),
        content: "system \"main\" {}\n".to_owned(),
    };
    let baseline = compile(std::slice::from_ref(&main));
    let with_flow = compile(&[
        main,
        Source {
            filename: "flows/mission-signal-check.hcl".to_owned(),
            content: DRONE_FLOW.to_owned(),
        },
    ]);

    assert_eq!(
        with_flow.model.as_ref().map(serialize_model),
        baseline.model.as_ref().map(serialize_model)
    );
    // The Flow's own diagnostics (its views do not exist here) are the only
    // difference.
    let flow_file = std::path::Path::new("flows/mission-signal-check.hcl");
    let others: Vec<_> = with_flow
        .diagnostics
        .iter()
        .filter(|diagnostic| diagnostic.file.as_deref() != Some(flow_file))
        .map(|diagnostic| (diagnostic.code, diagnostic.message.as_str()))
        .collect();
    let baseline: Vec<_> = baseline
        .diagnostics
        .iter()
        .map(|diagnostic| (diagnostic.code, diagnostic.message.as_str()))
        .collect();
    assert_eq!(others, baseline);
}

#[test]
fn indented_markdown_descriptions_round_trip_without_losing_indentation() {
    for description in [
        "    code block\n    second line\n",
        "\tfirst\n\tsecond\n",
        "  indented\n\n  after a blank line\n",
        "  partly\nindented\n",
    ] {
        let flow = FlowDefinition {
            label: "tour".to_owned(),
            steps: vec![FlowStep {
                label: "step".to_owned(),
                view: Some("overview".to_owned()),
                description: description.to_owned(),
                ..FlowStep::default()
            }],
            ..FlowDefinition::default()
        };
        let serialized = format_flow(&flow);
        let reparsed = parse(&serialized).expect("reparse");
        assert_eq!(reparsed.steps[0].description, description, "{serialized}");
    }
}

#[test]
fn format_flow_writes_the_drone_example_byte_for_byte() {
    let flow = parse(DRONE_FLOW).expect("drone Flow should parse");
    assert_eq!(format_flow(&flow), DRONE_FLOW);
}

#[test]
fn format_flow_keeps_a_reorder_and_skips_defaults() {
    let mut flow = parse(DRONE_FLOW).expect("drone Flow should parse");
    flow.steps.swap(0, 4);
    flow.steps[1].highlight = Some(FlowHighlight::default());
    flow.steps[2].full_name = String::new();
    flow.steps[2].description = String::new();

    let text = format_flow(&flow);
    assert!(!text.contains("highlight {}"), "{text}");
    assert!(!text.contains("full_name   = \"\""), "{text}");

    let reparsed = parse(&text).expect("formatted Flow should parse");
    let mut expected = flow.clone();
    expected.steps[1].highlight = None;
    assert_eq!(reparsed, expected);
    assert_eq!(reparsed.steps[0].label, "sensor-input");
    assert_eq!(
        reparsed.steps[0].description,
        "The MCU reads the **IMU** over SPI.\nIt reads the **barometer** over I2C.\n"
    );
    assert_eq!(format_flow(&reparsed), text);
}

#[test]
fn format_flow_writes_a_new_flow_with_one_bare_step() {
    let flow = FlowDefinition {
        label: "new-flow".to_owned(),
        full_name: "New Flow".to_owned(),
        steps: vec![FlowStep {
            label: "step-1".to_owned(),
            view: Some("mission".to_owned()),
            ..FlowStep::default()
        }],
        ..FlowDefinition::default()
    };
    assert_eq!(
        format_flow(&flow),
        "flow {\n  full_name   = \"New Flow\"\n\n  step \"step-1\" {\n    view        = \"mission\"\n  }\n}\n"
    );
}

#[test]
fn flow_step_zoom_round_trips_and_is_checked() {
    let text = "flow {\n  step \"near\" {\n    view        = \"mission\"\n    zoom        = 2.5\n  }\n  step \"fit\" {\n    view        = \"mission\"\n    zoom        = 1\n  }\n}\n";
    let flow = parse(text).expect("parse");
    assert_eq!(flow.steps[0].zoom, FlowZoom::new(2.5));
    assert_eq!(flow.steps[1].zoom, FlowZoom::new(1.0));
    // 1.0 is the fit: written back without it.
    assert_eq!(
        format_flow(&flow),
        "flow {\n  step \"near\" {\n    view        = \"mission\"\n    zoom        = 2.5\n  }\n\n  step \"fit\" {\n    view        = \"mission\"\n  }\n}\n"
    );
    // Out-of-range zooms are refused when a Flow comes in as data, too.
    assert!(serde_json::from_value::<FlowZoom>(serde_json::json!(1e9)).is_err());
    assert!(serde_json::from_value::<FlowZoom>(serde_json::json!(0)).is_err());
    assert_eq!(
        serde_json::from_value::<FlowZoom>(serde_json::json!(2.5)).ok(),
        FlowZoom::new(2.5)
    );
    for bad in ["0.4", "10.5", "-1"] {
        let err = parse(&format!(
            "flow {{\n  step \"s\" {{\n    zoom = {bad}\n  }}\n}}\n"
        ))
        .expect_err("out of range");
        assert!(err.to_string().contains("between 0.5 and 10"), "{err}");
    }
}

// ── Flow diagnostics (E023–E026, W025–W027) ───────────────────────────────────

const MODEL: &str = r#"
component "box" {
  leaf = true
  port "p" {}
}

# Its `a` has the same key as the one in the system.
component "s" {
  instance "a" { source = "box" }
}

system "s" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }
  instance "c" { source = "box" }

  connection "ab" {
    from = "a/p"
    to   = "b/p"
  }

  connection "bc" {
    from = "b/p"
    to   = "c/p"
  }
}

system "other" {
  instance "x" { source = "box" }
}
"#;

const VIEW: &str = r#"
view "main" {
  system = "s"

  node "s/a" {
    x = 0
    y = 0
  }

  node "s/b" {
    x = 100
    y = 0
  }
}
"#;

/// Compiles the model, the `main` view and one Flow file `flows/<name>.hcl`,
/// and returns the Flow file's diagnostics as `(code, message)`.
fn flow_diagnostics(name: &str, flow: &str) -> Vec<(String, String)> {
    let path = format!("flows/{name}.hcl");
    let sources = [
        Source {
            filename: "main.hcl".to_owned(),
            content: MODEL.to_owned(),
        },
        Source {
            filename: "views/main.hcl".to_owned(),
            content: VIEW.to_owned(),
        },
        Source {
            filename: path.clone(),
            content: flow.to_owned(),
        },
    ];
    let result = compile(&sources);
    assert!(result.model.is_some(), "{:?}", result.diagnostics);
    result
        .diagnostics
        .iter()
        .filter(|d| d.file.as_deref() == Some(std::path::Path::new(&path)))
        .map(|d| (d.code.code.to_owned(), d.message.clone()))
        .collect()
}

fn codes(diagnostics: &[(String, String)]) -> Vec<&str> {
    diagnostics.iter().map(|(code, _)| code.as_str()).collect()
}

#[test]
fn the_drone_flow_has_no_diagnostics() {
    let project = rhizome_core::example_projects()
        .iter()
        .find(|project| project.id == "drone")
        .expect("drone example");
    let sources: Vec<Source> = project
        .files
        .iter()
        .filter(|file| {
            rhizome_core::is_project_source(std::path::Path::new(file.path))
                || is_flow_source(file.path)
        })
        .map(|file| Source {
            filename: file.path.to_owned(),
            content: file.content.to_owned(),
        })
        .collect();
    assert!(sources.iter().any(|s| is_flow_source(&s.filename)));
    let result = compile(&sources);
    let flow_diagnostics: Vec<_> = result
        .diagnostics
        .iter()
        .filter(|d| d.file.as_ref().is_some_and(|f| f.starts_with("flows")))
        .collect();
    assert!(flow_diagnostics.is_empty(), "{flow_diagnostics:?}");
}

#[test]
fn a_complete_flow_is_clean() {
    let diagnostics = flow_diagnostics(
        "tour",
        r#"flow {
  step "start" {
    view        = "main"
    description = "Look at it."

    highlight {
      instances   = ["s/a"]
      connections = ["s/ab"]
    }
  }
}
"#,
    );
    assert_eq!(diagnostics, Vec::new());
}

#[test]
fn e023_two_flows_in_one_file() {
    let diagnostics = flow_diagnostics("tour", "flow {}\n\nflow {}\n");
    assert_eq!(codes(&diagnostics), ["E023"]);
}

#[test]
fn e023_a_flow_block_with_a_label_or_no_flow_block() {
    let labeled = flow_diagnostics("tour", "flow \"tour\" {}\n");
    assert_eq!(codes(&labeled), ["E023"]);
    let none = flow_diagnostics("tour", "");
    assert_eq!(codes(&none), ["E023"]);
}

#[test]
fn e024_a_repeated_step_label() {
    let diagnostics = flow_diagnostics(
        "tour",
        r#"flow {
  step "a" {
    view        = "main"
    description = "One."
  }

  step "a" {
    view        = "main"
    description = "Two."
  }
}
"#,
    );
    assert_eq!(codes(&diagnostics), ["E024"]);
}

#[test]
fn e025_a_step_without_a_view_or_with_an_unknown_one() {
    let diagnostics = flow_diagnostics(
        "tour",
        r#"flow {
  step "none" {
    description = "No view."
  }

  step "unknown" {
    view        = "nowhere"
    description = "Unknown view."
    highlight {
      instances = ["s/missing"]
    }
  }
}
"#,
    );
    // Target checks are skipped when the view is missing.
    assert_eq!(codes(&diagnostics), ["E025", "E025"]);
}

#[test]
fn e026_a_highlight_that_names_nothing_in_the_views_system() {
    let diagnostics = flow_diagnostics(
        "tour",
        r#"flow {
  step "wrong" {
    view        = "main"
    description = "Wrong names."

    highlight {
      instances   = ["s/nope", "other/x"]
      connections = ["s/nope", "s/a"]
    }
  }
}
"#,
    );
    assert_eq!(codes(&diagnostics), ["E026", "E026", "E026", "E026"]);
}

#[test]
fn w025_and_w026_an_empty_flow_and_an_undescribed_step() {
    let empty = flow_diagnostics("tour", "flow {}\n");
    assert_eq!(codes(&empty), ["W025"]);

    let bare = flow_diagnostics(
        "tour",
        "flow {\n  step \"a\" {\n    view = \"main\"\n  }\n}\n",
    );
    assert_eq!(codes(&bare), ["W026"]);
}

#[test]
fn w027_a_highlight_the_view_does_not_show() {
    let diagnostics = flow_diagnostics(
        "tour",
        r#"flow {
  step "hidden" {
    view        = "main"
    description = "Not placed."

    highlight {
      instances   = ["s/c"]
      connections = ["s/bc"]
    }
  }
}
"#,
    );
    // `s/c` is not placed, so neither it nor the route to it is drawn.
    assert_eq!(codes(&diagnostics), ["W027", "W027"]);
}

#[test]
fn a_flow_file_that_does_not_parse_is_e000_and_keeps_the_model() {
    let diagnostics = flow_diagnostics("tour", "flow {\n  unknown = 1\n}\n");
    assert_eq!(codes(&diagnostics), ["E000"]);
}
