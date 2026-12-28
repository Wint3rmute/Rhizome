//! Wasm smoke tests – run with:
//!   just test-wasm

// `#[wasm_bindgen_test]` is not recognised by clippy's test detection, so the
// `allow-*-in-tests` settings in clippy.toml do not apply to this file.
#![allow(clippy::expect_used)]
#![allow(clippy::unwrap_used)]
#![allow(clippy::indexing_slicing)]

use wasm_bindgen::JsValue;
use wasm_bindgen_test::wasm_bindgen_test;

fn sources_to_js(sources: &[rhizome_core::Source]) -> JsValue {
    serde_wasm_bindgen::to_value(sources).expect("sources serialization should not fail")
}

fn valid_sources() -> Vec<rhizome_core::Source> {
    vec![
        rhizome_core::Source {
            filename: "project.hcl".to_string(),
            content: r#"project {
  name    = "test"
  version = "0.1.0"
  authors = []
}"#
            .to_string(),
        },
        rhizome_core::Source {
            filename: "main.hcl".to_string(),
            content: r#"
                component "server" {
                    full_name = "HTTP server"
                    icon        = "server"
                    color       = "green"
                    border      = "dashed"
                    font        = "bold"
                    tags        = []
                    leaf        = true
                }

                system "web" {
                    full_name = "Simple web system"
                    tags        = []

                    instance "server" { source = "server" }
                }
            "#
            .to_string(),
        },
    ]
}

#[wasm_bindgen_test]
fn compile_valid_sources_returns_no_errors() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    assert_eq!(result.error_count(), 0, "expected no errors");
    assert!(result.model().is_some(), "expected a model to be present");
}

#[wasm_bindgen_test]
fn diagnostics_returns_typed_wrappers() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    let diags = result.diagnostics();
    // Valid sources should produce no error diagnostics.
    for d in &diags {
        assert_ne!(d.level(), "Error", "unexpected error: {}", d.message());
    }
}

#[wasm_bindgen_test]
fn components_returns_typed_wrappers() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    let model = result.model().expect("expected a model to be present");
    let comps = model.components();
    assert!(!comps.is_empty(), "expected at least one component");
    let server = comps
        .iter()
        .find(|c: &&rhizome_wasm::ComponentJS| c.label() == "server")
        .expect("expected component 'server'");
    assert!(server.leaf(), "server should be a leaf component");
    assert_eq!(server.full_name(), "HTTP server");
    assert_eq!(server.icon(), Some("server".to_string()));
    assert_eq!(server.color(), Some("green".to_string()));
    assert_eq!(server.border(), Some("dashed".to_string()));
    assert_eq!(server.font(), Some("bold".to_string()));
}

#[wasm_bindgen_test]
fn component_visual_attributes_default_to_none() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&[rhizome_core::Source {
        filename: "main.hcl".to_string(),
        content: r#"component "plain" {
    leaf = true
}

system "bare" {
    instance "plain" { source = "plain" }
}
"#
        .to_string(),
    }]))
    .expect("compile_sources should not return a JsError");

    let model = result.model().expect("expected a model to be present");
    let comps = model.components();
    let plain = comps
        .iter()
        .find(|c: &&rhizome_wasm::ComponentJS| c.label() == "plain")
        .expect("expected component 'plain'");
    assert_eq!(plain.color(), None);
    assert_eq!(plain.border(), None);
    assert_eq!(plain.font(), None);
}

#[wasm_bindgen_test]
fn score_returns_typed_wrapper() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    let model = result.model().expect("expected a model to be present");
    let score = model.score();
    assert_eq!(score.project_name(), "test");
    // overall_percentage is a f64 in [0, 100]
    let pct = score.overall_percentage();
    assert!(
        (0.0..=100.0).contains(&pct),
        "overall_percentage out of range: {pct}"
    );
}

#[wasm_bindgen_test]
fn project_returns_typed_wrapper() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    let model = result.model().expect("expected a model to be present");
    let project = model.project();
    assert_eq!(project.name(), "test");
    assert_eq!(project.version(), "0.1.0");
}

#[wasm_bindgen_test]
fn model_is_none_on_error() {
    let sources = vec![rhizome_core::Source {
        filename: "bad.hcl".to_string(),
        content: "this is not valid HCL {{{{".to_string(),
    }];

    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&sources))
        .expect("compile_sources should not return a JsError");

    assert!(
        result.model().is_none(),
        "expected no model when compilation failed"
    );
}

#[wasm_bindgen_test]
fn diagram_view_errors_do_not_clear_the_model() {
    let sources = vec![
        rhizome_core::Source {
            filename: "main.hcl".to_string(),
            content: r#"system "s" { full_name = "d" }"#.to_string(),
        },
        rhizome_core::Source {
            filename: "views/overview.hcl".to_string(),
            content: r#"view "a" { system = "s" }
view "b" { system = "s" }"#
                .to_string(),
        },
    ];

    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&sources))
        .expect("compile should not return a JsError");

    assert_eq!(result.error_count(), 1, "expected one E016 error");
    assert!(
        result.diagnostics().iter().any(|d| d.code() == "E016"),
        "expected E016 through the WASM boundary"
    );
    let e016 = result
        .diagnostics()
        .into_iter()
        .find(|d| d.code() == "E016")
        .expect("E016 present");
    assert!(e016.anchor_line() >= 1, "anchor line is 1-based");
    assert!(
        e016.hover().starts_with("**[E016]**"),
        "hover markdown comes from rhizome-core"
    );
    assert!(
        result.model().is_some(),
        "view errors must not clear the resolved model"
    );
}

#[wasm_bindgen_test]
fn protocols_and_ports_return_typed_wrappers() {
    let sources = vec![rhizome_core::Source {
        filename: "main.hcl".to_string(),
        content: r#"
                protocol "http" {
                    full_name = "HTTP protocol"
                    tags        = ["web"]
                    roles       = ["provider", "consumer"]

                    message "request" {
                        field "url" { type = "string" }
                    }
                }

                component "server" {
                    leaf = true
                    port "api" {
                        protocol = "http"
                        role     = "provider"
                        external = true
                        required = false
                    }
                }
            "#
        .to_string(),
    }];

    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&sources))
        .expect("compile should succeed");
    assert_eq!(result.error_count(), 0);

    let model = result.model().expect("model should be present");

    let protos = model.protocols();
    assert_eq!(protos.len(), 1);
    assert_eq!(protos[0].label(), "http");
    assert_eq!(protos[0].full_name(), "HTTP protocol");
    assert_eq!(protos[0].tags(), vec!["web"]);
    assert_eq!(protos[0].roles(), vec!["provider", "consumer"]);

    let ports = model.ports();
    assert_eq!(ports.len(), 1);
    assert_eq!(ports[0].label(), "api");
    assert_eq!(ports[0].protocol(), "http");
    assert_eq!(ports[0].role(), Some("provider".to_string()));
    assert!(ports[0].external());
    assert!(!ports[0].required());
}

#[wasm_bindgen_test]
fn compile_invalid_hcl_returns_error_diagnostic() {
    let sources = vec![rhizome_core::Source {
        filename: "bad.hcl".to_string(),
        content: "this is not valid HCL {{{{".to_string(),
    }];

    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&sources))
        .expect("compile_sources should not return a JsError");

    assert!(
        result.error_count() > 0,
        "expected at least one error diagnostic"
    );
    assert!(result.model().is_none());
}

#[wasm_bindgen_test]
fn compile_sources_rejects_non_array_input() {
    let bad = JsValue::from_str("not an array");

    let err = rhizome_wasm::CompileResultJS::compile(bad);
    assert!(err.is_err(), "should return a JsError for non-array input");
}

#[wasm_bindgen_test]
fn model_serialization_via_wasm() {
    let result = rhizome_wasm::CompileResultJS::compile(sources_to_js(&valid_sources()))
        .expect("compile_sources should not return a JsError");

    let model = result.model().expect("expected model");
    let hcl = model.to_hcl();
    assert!(hcl.contains("system \"web\""));
    assert!(hcl.contains("component \"server\""));

    let top_level_hcl = rhizome_wasm::serialize_model(&model);
    assert_eq!(hcl, top_level_hcl);

    // JSON round-trip
    let json = model.to_json().expect("to_json should succeed");
    let model_from_json =
        rhizome_wasm::ModelJS::from_json(&json).expect("from_json should succeed");
    assert_eq!(model.to_hcl(), model_from_json.to_hcl());
}

#[wasm_bindgen_test]
fn get_empty_project_matches_the_core_seed() {
    let js_val = rhizome_wasm::get_empty_project().expect("should return the seed");
    let seed: rhizome_wasm::EmptyProjectJS =
        serde_wasm_bindgen::from_value(js_val).expect("should deserialize the seed");

    assert_eq!(seed.main_file, "main.hcl");
    assert_eq!(
        seed.main_content,
        rhizome_core::empty_project::EMPTY_PROJECT_HCL
    );
    assert_eq!(seed.dirs, vec!["docs".to_owned()]);
}

#[wasm_bindgen_test]
fn get_example_projects_returns_all_embedded_examples() {
    let js_val = rhizome_wasm::get_example_projects().expect("should return examples");
    let examples: Vec<rhizome_wasm::ExampleProjectJS> =
        serde_wasm_bindgen::from_value(js_val).expect("should deserialize examples");

    assert!(examples.len() >= 6);
    let apollo = examples
        .iter()
        .find(|e| e.id == "apollo-11")
        .expect("apollo-11 should exist");
    assert_eq!(apollo.name, "Apollo 11 Mission Stack");
    assert!(!apollo.files.is_empty(), "apollo-11 should have files");
}

#[wasm_bindgen_test]
fn views_serialization_and_parsing_via_wasm() {
    let views_hcl = r#"view "main" {
  full_name = "Main diagram"
  system      = "web"

  filter {
    max_level = 1
  }

  node "server" {
    x          = 150
    y          = 220
    width      = 120
    height     = 80
    text_align = "center"
  }
}
"#;

    let parsed_js =
        rhizome_wasm::parse_views(views_hcl).expect("parse_views via WASM should succeed");
    let serialized_hcl =
        rhizome_wasm::serialize_views(parsed_js).expect("serialize_views via WASM should succeed");

    assert!(serialized_hcl.contains("view \"main\""));
    assert!(serialized_hcl.contains("node \"server\""));
    assert!(serialized_hcl.contains("x          = 150"));
}

#[wasm_bindgen_test]
fn annotations_round_trip_through_wasm_boundary() {
    // Regression: annotations were silently dropped by serialize_views when
    // the compiled wasm pkg predates annotation support in rhizome-core (serde
    // ignores unknown JS fields). This test pins the JS<->Rust boundary: a
    // JsValue carrying annotations must serialize to HCL and parse back.
    let view = rhizome_core::ViewDefinition {
        label: "main".to_string(),
        full_name: String::new(),
        tags: Vec::new(),
        system: "web".to_string(),
        filter: rhizome_core::ViewFilterDefinition::default(),
        nodes: Vec::new(),
        connections: Vec::new(),
        annotations: vec![rhizome_core::Annotation {
            text: "New note".to_string(),
            x: 12.5,
            y: -3.0,
            scale: 1.5,
        }],
        line: rhizome_core::SourceLine::default(),
    };
    let js = serde_wasm_bindgen::to_value(&vec![view]).expect("to_value should succeed");
    let hcl = rhizome_wasm::serialize_views(js).expect("serialize_views should succeed");
    assert!(
        hcl.contains("annotation {"),
        "annotation block must be serialized: {hcl}"
    );
    assert!(hcl.contains("New note"));
    assert!(hcl.contains("scale = 1.5"));

    let parsed = rhizome_wasm::parse_views(&hcl).expect("parse_views should succeed");
    let reparsed: Vec<rhizome_core::ViewDefinition> =
        serde_wasm_bindgen::from_value(parsed).expect("from_value should succeed");
    assert_eq!(reparsed.len(), 1);
    assert_eq!(reparsed[0].annotations.len(), 1);
    assert_eq!(reparsed[0].annotations[0].text, "New note");
    assert!((reparsed[0].annotations[0].x - 12.5).abs() < 1e-9);
    assert!((reparsed[0].annotations[0].scale - 1.5).abs() < 1e-9);
}

#[wasm_bindgen_test]
fn flows_serialization_and_parsing_via_wasm() {
    let hcl = include_str!("../../../examples/drone/flows/mission-signal-check.hcl");
    let parsed_js =
        rhizome_wasm::parse_flow(hcl, "mission-signal-check").expect("parse_flow should succeed");
    let flow: rhizome_core::FlowDefinition =
        serde_wasm_bindgen::from_value(parsed_js).expect("Flow should deserialize from JS");

    assert_eq!(flow.label, "mission-signal-check");
    assert_eq!(flow.steps.len(), 6);
    assert_eq!(flow.steps[0].label, "overview");
    assert_eq!(flow.steps[5].label, "video-output");
    assert_eq!(
        flow.steps[4].description,
        "The MCU reads the **IMU** over SPI.\nIt reads the **barometer** over I2C.\n"
    );

    let js = serde_wasm_bindgen::to_value(&flow).expect("Flow should serialize to JS");
    let serialized = rhizome_wasm::format_flow(js).expect("format_flow should succeed");
    let reparsed_js = rhizome_wasm::parse_flow(&serialized, "mission-signal-check")
        .expect("reparse should succeed");
    let reparsed: rhizome_core::FlowDefinition =
        serde_wasm_bindgen::from_value(reparsed_js).expect("reparsed Flow should deserialize");
    assert_eq!(reparsed, flow);
}

#[wasm_bindgen_test]
fn a_flow_with_an_out_of_range_zoom_is_refused_via_wasm() {
    let flow = rhizome_core::FlowDefinition {
        label: "tour".to_owned(),
        steps: vec![rhizome_core::FlowStep {
            label: "a".to_owned(),
            view: Some("main".to_owned()),
            zoom: Some(rhizome_core::FlowZoom(1e9)),
            ..rhizome_core::FlowStep::default()
        }],
        ..rhizome_core::FlowDefinition::default()
    };
    let flow = serde_wasm_bindgen::to_value(&flow).expect("Flow should serialize to JS");
    assert!(rhizome_wasm::format_flow(flow).is_err());
}

#[wasm_bindgen_test]
fn format_flow_via_wasm_writes_the_drone_flow_unchanged() {
    let hcl = include_str!("../../../examples/drone/flows/mission-signal-check.hcl");
    let flow =
        rhizome_core::parse_flow(hcl, "mission-signal-check").expect("drone Flow should parse");
    let js = serde_wasm_bindgen::to_value(&flow).expect("Flow should serialize to JS");
    let text = rhizome_wasm::format_flow(js).expect("format_flow should succeed");
    assert_eq!(text, hcl);
}

/// The package has fonts without the shapes of their letters.
#[wasm_bindgen_test]
fn a_note_is_laid_out_via_wasm() {
    let note = rhizome_wasm::draw_note("AVATAR `imu`").expect("a note should be laid out");
    let get = |value: &JsValue, name: &str| {
        js_sys::Reflect::get(value, &name.into()).expect("a drawing should be an object")
    };
    let texts = js_sys::Array::from(&get(&note, "texts"));
    let code = get(&get(&texts.get(1), "at"), "x").as_f64().unwrap();
    // In font sizes, 3.7422 for the letters and 0.2814 for the space.
    assert!((code / 12.0 - 4.0236).abs() < 0.001, "{code}");
    assert_eq!(js_sys::Array::from(&get(&note, "grounds")).length(), 1);
}
