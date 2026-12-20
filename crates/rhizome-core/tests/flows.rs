use rhizome_core::{
    DiagnosticCode, FlowDefinition, FlowHighlight, FlowStep, FlowZoom, Source, compile,
    format_flow, is_flow_source, parse_flows, parse_views, serialize_flows, serialize_model,
};

const DRONE_FLOW: &str = include_str!("../../../examples/drone/flows/mission-signal-check.hcl");
const DRONE_PROJECTED_VIEW: &str =
    include_str!("../../../examples/drone/views/mission-projected.hcl");

#[test]
fn drone_flow_round_trip_preserves_step_order_markdown_and_references() {
    let flows = parse_flows(DRONE_FLOW).expect("drone Flow should parse");
    assert_eq!(flows.len(), 1);

    let flow = &flows[0];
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
    assert_eq!(sensor.view, "flight-controller");
    assert_eq!(
        sensor.description,
        "The MCU reads the **IMU** over SPI.\nIt reads the **barometer** over I2C.\n"
    );
    let highlight = sensor.highlight.as_ref().expect("sensor highlights");
    assert_eq!(
        highlight.instances,
        [
            "quadcopter/drone/flight-controller/mcu",
            "quadcopter/drone/flight-controller/imu",
            "quadcopter/drone/flight-controller/barometer",
        ]
    );
    assert_eq!(
        highlight.connections,
        [
            "quadcopter/drone/flight-controller/spi-imu",
            "quadcopter/drone/flight-controller/i2c-baro",
        ]
    );

    let serialized = serialize_flows(&flows);
    assert!(serialized.contains("description = <<-MD"), "{serialized}");
    let reparsed = parse_flows(&serialized).expect("serialized Flow should parse");
    assert_eq!(reparsed, flows);
    assert_eq!(serialize_flows(&reparsed), serialized);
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
    let flows = parse_flows(
        r#"
flow "empty" {
  step "first" {
    view = "overview"
  }
}
"#,
    )
    .expect("minimal Flow should parse");

    assert_eq!(flows[0].full_name, "");
    assert_eq!(flows[0].description, "");
    assert_eq!(flows[0].steps[0].full_name, "");
    assert_eq!(flows[0].steps[0].description, "");
    assert_eq!(flows[0].steps[0].highlight, None);

    let serialized = serialize_flows(&flows);
    assert_eq!(parse_flows(&serialized).expect("reparse"), flows);
}

#[test]
fn reordered_steps_keep_their_new_reading_order() {
    let mut flows = parse_flows(DRONE_FLOW).expect("drone Flow should parse");
    flows[0].steps.swap(0, 5);

    let serialized = serialize_flows(&flows);
    let reparsed = parse_flows(&serialized).expect("reordered Flow should parse");
    assert_eq!(reparsed, flows);
    assert_eq!(reparsed[0].steps[0].label, "video-output");
    assert_eq!(reparsed[0].steps[5].label, "overview");
}

#[test]
fn empty_highlight_block_remains_present() {
    let flows = parse_flows(
        r#"
flow "empty-highlight" {
  step "first" {
    view = "overview"
    highlight {}
  }
}
"#,
    )
    .expect("empty highlight should parse");

    assert_eq!(flows[0].steps[0].highlight, Some(FlowHighlight::default()));
    let serialized = serialize_flows(&flows);
    assert!(serialized.contains("highlight {"), "{serialized}");
    assert_eq!(parse_flows(&serialized).expect("reparse"), flows);
}

#[test]
fn heredoc_and_quoted_descriptions_keep_their_line_endings() {
    let flows = parse_flows(
        r#"
flow "markdown" {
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

    assert_eq!(flows[0].description, "quoted\n");
    assert_eq!(flows[0].steps[0].description, "line\n");
    assert_eq!(flows[0].steps[1].description, "line\n");

    let serialized = serialize_flows(&flows);
    assert!(serialized.contains("description = <<-MD"), "{serialized}");
    assert_eq!(parse_flows(&serialized).expect("reparse"), flows);
}

#[test]
fn parser_rejects_unknown_structure_with_a_line() {
    let cases = [
        (
            "top-level attribute",
            "mystery = true\nflow \"f\" {}\n",
            "unexpected top-level attribute 'mystery'",
            1,
        ),
        (
            "top-level block",
            "flow \"f\" {}\n\nstep \"s\" {}\n",
            "unexpected top-level block 'step'",
            3,
        ),
        (
            "unknown Flow attribute",
            "flow \"f\" {\n  mystery = true\n}\n",
            "mystery",
            1,
        ),
        (
            "unknown Flow block",
            "flow \"f\" {\n  stage \"s\" {}\n}\n",
            "unexpected block type 'stage' inside flow `f`",
            2,
        ),
        (
            "unknown step block",
            "flow \"f\" {\n  step \"s\" {\n    view = \"v\"\n    highlite {}\n  }\n}\n",
            "unexpected block type 'highlite' inside step `s`",
            4,
        ),
        (
            "duplicate highlight",
            "flow \"f\" {\n  step \"s\" {\n    view = \"v\"\n    highlight {}\n    highlight {}\n  }\n}\n",
            "more than one highlight",
            5,
        ),
        (
            "flow label count",
            "flow \"f\" \"extra\" {}\n",
            "flow block must have exactly one label",
            1,
        ),
        (
            "step label count",
            "flow \"f\" {\n  step \"s\" \"extra\" {}\n}\n",
            "step block must have exactly one label",
            2,
        ),
        (
            "highlight label",
            "flow \"f\" {\n  step \"s\" {\n    highlight \"x\" {}\n  }\n}\n",
            "highlight block does not take a label",
            3,
        ),
        (
            "highlight child",
            "flow \"f\" {\n  step \"s\" {\n    highlight {\n      note {}\n    }\n  }\n}\n",
            "unexpected block type 'note' inside highlight",
            4,
        ),
    ];

    for (name, hcl, expected, line) in cases {
        let error = parse_flows(hcl).expect_err(name);
        assert!(
            error.message.contains(expected),
            "{name}: expected {expected:?} in {:?}",
            error.message
        );
        assert_eq!(error.line, Some(line), "{name}: wrong error line");
    }
}

#[test]
fn missing_view_parses_as_empty_for_later_diagnostics() {
    let flows = parse_flows("flow \"f\" {\n  step \"s\" {}\n}\n").expect("parse");
    assert_eq!(flows[0].steps[0].view, "");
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
    let flows = parse_flows(
        r#"
flow "markers" {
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

    assert_eq!(flows[0].description, "flow ${name} %{ if ok }");
    assert_eq!(flows[0].steps[0].description, "${name} %{ if ok }\n");
    assert_eq!(flows[0].steps[1].description, "step ${name} %{ if ok }");

    let serialized = serialize_flows(&flows);
    assert!(serialized.contains("$${name}"), "{serialized}");
    assert!(serialized.contains("%%{ if ok }"), "{serialized}");
    assert_eq!(parse_flows(&serialized).expect("reparse"), flows);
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
    assert_eq!(
        with_flow
            .diagnostics
            .iter()
            .map(|diagnostic| {
                (
                    diagnostic.code,
                    diagnostic.file.as_deref(),
                    diagnostic.line,
                    diagnostic.message.as_str(),
                )
            })
            .collect::<Vec<_>>(),
        baseline
            .diagnostics
            .iter()
            .map(|diagnostic| {
                (
                    diagnostic.code,
                    diagnostic.file.as_deref(),
                    diagnostic.line,
                    diagnostic.message.as_str(),
                )
            })
            .collect::<Vec<_>>()
    );
}

#[test]
fn indented_markdown_descriptions_round_trip_without_losing_indentation() {
    for description in [
        "    code block\n    second line\n",
        "\tfirst\n\tsecond\n",
        "  indented\n\n  after a blank line\n",
        "  partly\nindented\n",
    ] {
        let flows = vec![FlowDefinition {
            label: "indent".to_owned(),
            steps: vec![FlowStep {
                label: "step".to_owned(),
                view: "overview".to_owned(),
                description: description.to_owned(),
                ..FlowStep::default()
            }],
            ..FlowDefinition::default()
        }];
        let serialized = serialize_flows(&flows);
        let reparsed = parse_flows(&serialized).expect("reparse");
        assert_eq!(
            reparsed[0].steps[0].description, description,
            "{serialized}"
        );
    }
}

#[test]
fn format_flow_writes_the_drone_example_byte_for_byte() {
    let flows = parse_flows(DRONE_FLOW).expect("drone Flow should parse");
    assert_eq!(format_flow(&flows[0]), DRONE_FLOW);
}

#[test]
fn format_flow_keeps_a_reorder_and_skips_defaults() {
    let mut flow = parse_flows(DRONE_FLOW).expect("drone Flow should parse")[0].clone();
    flow.steps.swap(0, 4);
    flow.steps[1].highlight = Some(FlowHighlight::default());
    flow.steps[2].full_name = String::new();
    flow.steps[2].description = String::new();

    let text = format_flow(&flow);
    assert!(!text.contains("highlight {}"), "{text}");
    assert!(!text.contains("full_name   = \"\""), "{text}");

    let reparsed = parse_flows(&text).expect("formatted Flow should parse");
    let mut expected = flow.clone();
    expected.steps[1].highlight = None;
    assert_eq!(reparsed, vec![expected]);
    assert_eq!(reparsed[0].steps[0].label, "sensor-input");
    assert_eq!(
        reparsed[0].steps[0].description,
        "The MCU reads the **IMU** over SPI.\nIt reads the **barometer** over I2C.\n"
    );
    assert_eq!(format_flow(&reparsed[0]), text);
}

#[test]
fn format_flow_writes_a_new_flow_with_one_bare_step() {
    let flow = FlowDefinition {
        label: "new-flow".to_owned(),
        full_name: "New Flow".to_owned(),
        steps: vec![FlowStep {
            label: "step-1".to_owned(),
            view: "mission".to_owned(),
            ..FlowStep::default()
        }],
        ..FlowDefinition::default()
    };
    assert_eq!(
        format_flow(&flow),
        "flow \"new-flow\" {\n  full_name   = \"New Flow\"\n\n  step \"step-1\" {\n    view        = \"mission\"\n  }\n}\n"
    );
}

#[test]
fn flow_step_zoom_round_trips_and_is_checked() {
    let text = "flow \"z\" {\n  step \"near\" {\n    view        = \"mission\"\n    zoom        = 2.5\n  }\n  step \"fit\" {\n    view        = \"mission\"\n    zoom        = 1\n  }\n}\n";
    let flows = parse_flows(text).expect("parse");
    assert_eq!(flows[0].steps[0].zoom, FlowZoom::new(2.5));
    assert_eq!(flows[0].steps[1].zoom, FlowZoom::new(1.0));
    // 1.0 is the fit: written back without it.
    assert_eq!(
        format_flow(&flows[0]),
        "flow \"z\" {\n  step \"near\" {\n    view        = \"mission\"\n    zoom        = 2.5\n  }\n\n  step \"fit\" {\n    view        = \"mission\"\n  }\n}\n"
    );
    for bad in ["0.4", "10.5", "-1"] {
        let err = parse_flows(&format!(
            "flow \"z\" {{\n  step \"s\" {{\n    zoom = {bad}\n  }}\n}}\n"
        ))
        .expect_err("out of range");
        assert!(err.to_string().contains("between 0.5 and 10"), "{err}");
    }
}
