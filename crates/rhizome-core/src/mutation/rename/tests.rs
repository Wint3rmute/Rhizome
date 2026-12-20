//! The rename engine: first the rules every kind shares (one conformance
//! table), then how each kind finds its references, then the effects and how
//! views follow them.

use serde_json::json;

use super::*;
use crate::diagnostics::DiagnosticCode;
use crate::mutation::{MutationResult, mutate_to_hcl};
use crate::{Diagnostic, compile, parse_views};

/// `home` places a `pair` (with a nested `cell`) and two `box`es, wired with
/// relative and absolute endpoints and an absolute `realized_by`. The `box`
/// ports speak `wire`, which `frame` encapsulates.
const MODEL: &str = r#"
protocol "wire" {}

protocol "frame" {
  encapsulates = ["wire"]
}

component "box" {
  leaf = true
  port "x" {
    protocol = "wire"
    role = "sender"
    external = true
  }
  port "y" {
    protocol = "wire"
    role = "receiver"
    external = true
  }
}

component "cell" {
  instance "core" { source = "box" }
}

component "pair" {
  instance "l" { source = "cell" }
  instance "r" { source = "box" }
}

system "home" {
  instance "p" { source = "pair" }
  instance "solo" { source = "box" }
  instance "other" { source = "box" }

  connection "direct" {
    from = "solo/x"
    to = "other/y"
  }

  connection "absolute" {
    from = "/home/other/x"
    to = "/home/solo/y"
    realized_by = ["/home/direct"]
  }
}

system "away" {
  instance "b" { source = "box" }
}
"#;

/// `bank` declares `low` and `mid` (realized by `low`). `region` holds a
/// `bank` and realizes `trunk` by its `low`. System `banking` holds both and
/// realizes `tls` by `bank-a`'s `low`. System `other` has its own `wire`,
/// which `spare` realizes.
const BANKS: &str = r#"
component "stack" {
  leaf = true
  port "p" {}
}

component "bank" {
  port "p" {}

  instance "stack" { source = "stack" }

  connection "low" {
    from = "stack/p"
    to   = "stack/p"
  }

  connection "mid" {
    from        = "stack/p"
    to          = "stack/p"
    realized_by = ["low"]
  }
}

component "region" {
  instance "bank-x" { source = "bank" }

  connection "trunk" {
    from        = "bank-x/p"
    to          = "bank-x/p"
    realized_by = ["bank-x/low"]
  }
}

system "banking" {
  instance "bank-a" { source = "bank" }
  instance "north" { source = "region" }
  instance "ext" { source = "stack" }

  connection "tls" {
    from        = "bank-a/p"
    to          = "ext/p"
    realized_by = ["/banking/bank-a/low"]
  }
}

system "other" {
  instance "ext" { source = "stack" }

  connection "wire" {
    from = "ext/p"
    to   = "ext/p"
  }

  connection "spare" {
    from        = "ext/p"
    to          = "ext/p"
    realized_by = ["wire"]
  }
}
"#;

/// `outer` nests a `leafy` as `inner`; both systems place an `outer` and wire
/// its inner port from the system, three levels down.
const NESTED: &str = r#"
component "leafy" {
  leaf = true
  port "p" {}
}

component "outer" {
  instance "inner" { source = "leafy" }
}

system "s" {
  instance "outer" { source = "outer" }
  instance "other" { source = "leafy" }

  connection "deep" {
    from = "outer/inner/p"
    to   = "other/p"
  }
}

system "t" {
  instance "outer" { source = "outer" }
  instance "other" { source = "leafy" }

  connection "deeper" {
    from = "/t/outer/inner/p"
    to   = "other/p"
  }
}
"#;

const WEATHER: &str = include_str!("../../../../../examples/weather-service/main.hcl");

// ── Helpers ───────────────────────────────────────────────────────────────────

fn system(path: &str, new_label: &str) -> ModelOp {
    op(json!({"kind": "rename_system", "path": path, "newLabel": new_label}))
}

fn component(path: &str, new_label: &str) -> ModelOp {
    op(json!({"kind": "rename_component", "path": path, "newLabel": new_label}))
}

fn instance(path: &str, new_label: &str) -> ModelOp {
    op(json!({"kind": "rename_instance", "path": path, "newLabel": new_label}))
}

fn port(component: &str, label: &str, new_label: &str) -> ModelOp {
    op(json!({
        "kind": "rename_port", "component": component, "label": label, "newLabel": new_label,
    }))
}

fn connection(scope_path: &str, label: &str, new_label: &str) -> ModelOp {
    op(json!({
        "kind": "rename_connection", "scopePath": scope_path, "label": label, "newLabel": new_label,
    }))
}

fn protocol(path: &str, new_label: &str) -> ModelOp {
    op(json!({"kind": "rename_protocol", "path": path, "newLabel": new_label}))
}

fn op(json: serde_json::Value) -> ModelOp {
    serde_json::from_value(json).expect("op JSON must parse")
}

fn try_apply(content: &str, op: &ModelOp) -> Result<MutationResult, Vec<Diagnostic>> {
    mutate_to_hcl("main.hcl", content, op)
}

fn apply(content: &str, op: &ModelOp) -> MutationResult {
    let result = try_apply(content, op).expect("rename must not be refused");
    assert!(result.applied, "{op:?} should apply");
    result
}

fn renamed_hcl(content: &str, op: &ModelOp) -> String {
    apply(content, op).hcl.expect("applied ops carry HCL")
}

/// The diagnostic codes a compile of `hcl` reports, sorted (warnings are
/// ordered by label, which a rename changes).
fn diagnostic_codes(hcl: &str) -> Vec<DiagnosticCode> {
    let source = crate::Source {
        filename: "main.hcl".to_owned(),
        content: hcl.to_owned(),
    };
    let mut codes: Vec<DiagnosticCode> = compile(&[source])
        .diagnostics
        .iter()
        .map(|d| d.code)
        .collect();
    codes.sort_unstable_by_key(|c| c.code);
    codes
}

fn node(from: &str, to: &str) -> RenameEffect {
    RenameEffect::Node {
        from: from.to_owned(),
        to: to.to_owned(),
    }
}

fn connection_path(from: &str, to: &str) -> RenameEffect {
    RenameEffect::ConnectionPath {
        from: from.to_owned(),
        to: to.to_owned(),
    }
}

fn doc(from: &str, to: &str) -> RenameEffect {
    RenameEffect::Doc {
        from: from.to_owned(),
        to: to.to_owned(),
    }
}

/// `(from, to)` of every `Node` effect, sorted.
fn nodes(result: &MutationResult) -> Vec<(&str, &str)> {
    let mut pairs: Vec<(&str, &str)> = result
        .renames
        .iter()
        .filter_map(|r| match r {
            RenameEffect::Node { from, to } => Some((from.as_str(), to.as_str())),
            _ => None,
        })
        .collect();
    pairs.sort_unstable();
    pairs
}

// ── Shared rules: one table for every kind ────────────────────────────────────

/// One rename per kind against [`MODEL`].
struct Case {
    /// The rename op for a new label.
    rename: fn(&str) -> ModelOp,
    /// The entity's current label.
    label: &'static str,
    /// A label already taken in the entity's namespace.
    taken: &'static str,
    /// How the declaration starts in canonical HCL (`system`, `port`, …).
    block: &'static str,
    /// The noun messages use for the kind.
    noun: &'static str,
}

fn cases() -> [Case; 6] {
    [
        Case {
            rename: |l| system("home", l),
            label: "home",
            taken: "away",
            block: "system",
            noun: "system",
        },
        Case {
            rename: |l| component("box", l),
            label: "box",
            taken: "cell",
            block: "component",
            noun: "component",
        },
        Case {
            rename: |l| instance("home/p", l),
            label: "p",
            taken: "solo",
            block: "instance",
            noun: "instance",
        },
        Case {
            rename: |l| port("box", "x", l),
            label: "x",
            taken: "y",
            block: "port",
            noun: "port",
        },
        Case {
            rename: |l| connection("home", "direct", l),
            label: "direct",
            taken: "absolute",
            block: "connection",
            noun: "connection",
        },
        Case {
            rename: |l| protocol("wire", l),
            label: "wire",
            taken: "frame",
            block: "protocol",
            noun: "protocol",
        },
    ]
}

#[test]
fn every_kind_relabels_logs_one_action_and_adds_no_diagnostics() {
    let before = diagnostic_codes(MODEL);
    for case in cases() {
        let result = apply(MODEL, &(case.rename)("renamed"));
        assert_eq!(result.actions.len(), 1, "{}", case.noun);
        let hcl = result.hcl.expect("applied ops carry HCL");
        assert!(
            hcl.contains(&format!(r#"{} "renamed""#, case.block)),
            "{}: {hcl}",
            case.noun
        );
        assert_eq!(diagnostic_codes(&hcl), before, "{}", case.noun);
    }
}

#[test]
fn every_kind_refuses_empty_slashed_and_taken_names_with_e000() {
    for case in cases() {
        for bad in ["", "  ", "a/b", case.taken] {
            let refused = try_apply(MODEL, &(case.rename)(bad)).expect_err("refused");
            assert_eq!(
                refused.iter().map(|d| d.code).collect::<Vec<_>>(),
                [DiagnosticCode::E000],
                "{} {bad:?}",
                case.noun
            );
            let message = &refused[0].message;
            assert!(message.contains(case.noun), "{message}");
        }
    }
}

#[test]
fn every_kind_is_idle_when_the_label_is_unchanged() {
    for case in cases() {
        let result = try_apply(MODEL, &(case.rename)(case.label)).expect("idle");
        assert!(!result.applied, "{}", case.noun);
        assert!(result.hcl.is_none());
        assert_eq!(result.actions, []);
        assert_eq!(result.renames, []);
    }
}

#[test]
fn addresses_naming_nothing_of_the_kind_are_idle() {
    for op in [
        system("nope", "x"),
        system("home/p", "x"),
        system("box", "x"),
        system("", "x"),
        component("nope", "x"),
        component("home/p", "x"),
        component("pair/l", "x"),
        component("home", "x"),
        instance("home/nope", "x"),
        instance("box", "x"),
        instance("nope/p", "x"),
        port("nope", "x", "z"),
        port("box", "nope", "z"),
        port("home/nope", "x", "z"),
        connection("nope", "direct", "x"),
        connection("home", "nope", "x"),
        connection("away/b", "direct", "x"),
        protocol("nope", "x"),
        protocol("box", "x"),
        protocol("home/p", "x"),
        protocol("", "x"),
    ] {
        let result = try_apply(MODEL, &op).expect("idle, not an error");
        assert!(!result.applied, "{op:?}");
        assert!(result.hcl.is_none());
        assert_eq!(result.renames, []);
    }
}

#[test]
fn ops_and_logged_actions_use_the_action_log_shape() {
    let cases = [
        json!({"kind": "rename_system", "path": "home", "newLabel": "house"}),
        json!({"kind": "rename_component", "path": "box", "newLabel": "cube"}),
        json!({"kind": "rename_instance", "path": "home/p", "newLabel": "q"}),
        json!({"kind": "rename_port", "component": "box", "label": "x", "newLabel": "z"}),
        json!({"kind": "rename_connection", "scopePath": "home", "label": "direct", "newLabel": "z"}),
        json!({"kind": "rename_protocol", "path": "wire", "newLabel": "bus"}),
    ];
    for case in cases {
        let result = apply(MODEL, &op(case.clone()));
        let mut logged = serde_json::to_value(&result.actions[0]).expect("serialize");
        let mut expected = case;
        expected["op"] = expected["kind"].take();
        expected.as_object_mut().expect("object").remove("kind");
        logged.as_object_mut().expect("object").remove("kind");
        assert_eq!(logged, expected);
    }
}

// ── Systems ───────────────────────────────────────────────────────────────────

#[test]
fn a_system_rename_rewrites_its_absolute_paths() {
    let hcl = renamed_hcl(MODEL, &system("home", "house"));
    assert!(hcl.contains(r#"system "house""#), "{hcl}");
    assert!(hcl.contains(r#""/house/other/x""#), "{hcl}");
    assert!(hcl.contains(r#""/house/direct""#), "{hcl}");
    assert!(!hcl.contains("/home"), "{hcl}");
    assert!(hcl.contains(r#"system "away""#), "{hcl}");
}

#[test]
fn a_system_rename_rebinds_views_rekeys_every_node_and_moves_its_doc() {
    let result = apply(MODEL, &system("home", "house"));
    assert_eq!(
        result.renames,
        [
            RenameEffect::System {
                from: "home".to_owned(),
                to: "house".to_owned(),
            },
            node("home/other", "house/other"),
            node("home/p", "house/p"),
            node("home/p/l", "house/p/l"),
            node("home/p/l/core", "house/p/l/core"),
            node("home/p/r", "house/p/r"),
            node("home/solo", "house/solo"),
            connection_path("home/absolute", "house/absolute"),
            connection_path("home/direct", "house/direct"),
            doc("home", "house"),
        ]
    );
}

#[test]
fn a_definition_sharing_the_label_keeps_its_name_and_the_doc() {
    const SHARED: &str = r#"
component "home" {
  leaf = true
}

system "home" {
  instance "h" { source = "home" }
}
"#;
    let result = apply(SHARED, &system("home", "house"));
    assert!(
        !result
            .renames
            .iter()
            .any(|r| matches!(r, RenameEffect::Doc { .. }))
    );
    let hcl = result.hcl.expect("hcl");
    assert!(hcl.contains(r#"system "house""#), "{hcl}");
    assert!(hcl.contains(r#"component "home""#), "{hcl}");
    assert!(hcl.contains(r#"source = "home""#), "{hcl}");

    let result = apply(SHARED, &component("home", "house"));
    assert!(
        !result
            .renames
            .iter()
            .any(|r| matches!(r, RenameEffect::Doc { .. }))
    );
}

// ── Definitions ───────────────────────────────────────────────────────────────

#[test]
fn a_definition_rename_rewrites_every_source() {
    let hcl = renamed_hcl(MODEL, &component("box", "cube"));
    assert!(hcl.contains(r#"component "cube""#), "{hcl}");
    assert!(!hcl.contains(r#"component "box""#), "{hcl}");
    assert!(hcl.contains(r#"source = "cube""#), "{hcl}");
    assert!(!hcl.contains(r#"source = "box""#), "{hcl}");
}

#[test]
fn a_definition_rename_rekeys_the_definition_and_its_children() {
    let result = apply(MODEL, &component("box", "cube"));
    assert_eq!(result.renames, [node("box", "cube"), doc("box", "cube")]);
    let result = apply(MODEL, &component("cell", "unit"));
    assert_eq!(
        result.renames,
        [
            node("cell", "unit"),
            node("cell/core", "unit/core"),
            doc("cell", "unit")
        ]
    );
}

// ── Instances ─────────────────────────────────────────────────────────────────

#[test]
fn a_placed_instance_rename_rekeys_it_and_its_descendants() {
    let result = apply(MODEL, &instance("home/p", "q"));
    assert_eq!(
        nodes(&result),
        [
            ("home/p", "home/q"),
            ("home/p/l", "home/q/l"),
            ("home/p/l/core", "home/q/l/core"),
            ("home/p/r", "home/q/r"),
        ]
    );
    assert_eq!(filter_components(&result), [("home", "p", "q", false)]);
    assert!(
        !result
            .renames
            .iter()
            .any(|r| matches!(r, RenameEffect::Doc { .. })),
        "no doc moves"
    );
}

#[test]
fn an_instance_rename_inside_a_definition_rekeys_every_copy() {
    let result = apply(MODEL, &instance("pair/l", "left"));
    assert_eq!(
        nodes(&result),
        [
            ("home/p/l", "home/p/left"),
            ("home/p/l/core", "home/p/left/core"),
            ("pair/l", "pair/left"),
            ("pair/l/core", "pair/left/core"),
        ]
    );
}

#[test]
fn an_instance_rename_rewrites_every_spelling_of_its_endpoints() {
    let cases = [
        ("a/p", "b/p", "demo/a", "z", "/demo/z/p", "/demo/b/p"),
        (
            "/demo/a/p",
            "/demo/b/p",
            "demo/a",
            "z",
            "/demo/z/p",
            "/demo/b/p",
        ),
        ("./a/p", "./b/p", "demo/a", "z", "/demo/z/p", "/demo/b/p"),
        ("a/p", "b/p", "demo/b", "y", "/demo/a/p", "/demo/y/p"),
    ];
    for (from, to, path, new_label, expect_from, expect_to) in cases {
        let content = format!(
            r#"
component "cpu" {{
  leaf = true
  port "p" {{}}
}}
system "demo" {{
  instance "a" {{ source = "cpu" }}
  instance "b" {{ source = "cpu" }}
  connection "link" {{
    from = "{from}"
    to = "{to}"
  }}
}}
"#
        );
        let hcl = renamed_hcl(&content, &instance(path, new_label));
        assert!(hcl.contains(expect_from), "{from}: {hcl}");
        assert!(hcl.contains(expect_to), "{to}: {hcl}");
    }
}

#[test]
fn a_nested_instance_rename_rewrites_every_system_placing_it() {
    // Addressed through either placement or through its definition, the
    // `instance` block is the same, so both systems' endpoints follow.
    for path in ["s/outer/inner", "t/outer/inner", "outer/inner"] {
        let result = apply(NESTED, &instance(path, "core"));
        let pairs = nodes(&result);
        assert!(
            pairs.contains(&("s/outer/inner", "s/outer/core")),
            "{pairs:?}"
        );
        assert!(
            pairs.contains(&("t/outer/inner", "t/outer/core")),
            "{pairs:?}"
        );
        let hcl = result.hcl.expect("hcl");
        assert!(hcl.contains("/s/outer/core/p"), "{path}: {hcl}");
        assert!(hcl.contains("/t/outer/core/p"), "{path}: {hcl}");
        assert!(!hcl.contains("inner"), "{path}: {hcl}");
        assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(NESTED), "{path}");
    }
}

#[test]
fn a_same_named_instance_elsewhere_is_left_alone() {
    // `s/other` and `t/other` are different `instance` blocks.
    let hcl = renamed_hcl(NESTED, &instance("s/other", "peer"));
    assert!(hcl.contains("/s/peer/p"), "{hcl}");
    assert!(hcl.contains("/t/other/p"), "{hcl}");
}

#[test]
fn an_instance_rename_rewrites_realized_by_through_it() {
    let hcl = renamed_hcl(BANKS, &instance("banking/bank-a", "bank-b"));
    assert!(hcl.contains(r#"["/banking/bank-b/low"]"#), "{hcl}");
    let hcl = renamed_hcl(BANKS, &instance("region/bank-x", "bank-y"));
    assert!(hcl.contains(r#"["bank-y/low"]"#), "{hcl}");
    assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(BANKS));
}

// ── Ports ─────────────────────────────────────────────────────────────────────

#[test]
fn a_port_rename_rewrites_endpoints_through_every_copy() {
    let result = apply(NESTED, &port("leafy", "p", "q"));
    let mut components: Vec<&str> = result
        .renames
        .iter()
        .filter_map(|r| match r {
            RenameEffect::Port { component, .. } => Some(component.as_str()),
            _ => None,
        })
        .collect();
    components.sort_unstable();
    assert_eq!(
        components,
        [
            "leafy",
            "outer/inner",
            "s/other",
            "s/outer/inner",
            "t/other",
            "t/outer/inner"
        ]
    );
    let hcl = result.hcl.expect("hcl");
    assert!(hcl.contains(r#""/s/outer/inner/q""#), "{hcl}");
    assert!(hcl.contains(r#""/t/outer/inner/q""#), "{hcl}");
    assert!(hcl.contains(r#""/s/other/q""#), "{hcl}");
}

#[test]
fn an_instance_path_renames_the_port_on_its_definition() {
    let result = apply(MODEL, &port("home/solo", "x", "out"));
    assert_eq!(
        result.actions,
        [LoggedAction::RenamePort {
            component: "box".to_owned(),
            label: "x".to_owned(),
            new_label: "out".to_owned(),
        }]
    );
    let hcl = result.hcl.expect("hcl");
    assert!(hcl.contains(r#""/home/solo/out""#), "{hcl}");
    assert!(hcl.contains(r#""/home/other/out""#), "{hcl}");
}

#[test]
fn a_port_rename_follows_delegations_but_not_a_same_named_port() {
    // `reverse-proxy/http` is wired by its own `./http` delegation and by
    // `proxy/http` inside `weather-service`. `listener` also has a port
    // `http`, reached as `listener/http`, which must stay.
    let hcl = renamed_hcl(WEATHER, &port("reverse-proxy", "http", "https"));
    assert!(hcl.contains(r#"from         = "./https""#), "{hcl}");
    assert!(hcl.contains(r#"to           = "proxy/https""#), "{hcl}");
    assert!(hcl.contains(r#"to           = "listener/http""#), "{hcl}");
    assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(WEATHER));

    let hcl = renamed_hcl(WEATHER, &port("listener", "http", "socket"));
    assert!(hcl.contains(r#"to           = "listener/socket""#), "{hcl}");
    assert!(hcl.contains(r#"from         = "./http""#), "{hcl}");

    let hcl = renamed_hcl(WEATHER, &port("weather-service", "api", "rest"));
    assert!(hcl.contains(r#""/app/weather-service/rest""#), "{hcl}");
    assert!(hcl.contains(r#"from         = "./rest""#), "{hcl}");
    assert!(hcl.contains(r#""/app/user/out""#), "{hcl}");
}

#[test]
fn dropping_a_connected_port_from_the_list_names_the_connection() {
    let update = |ports: serde_json::Value| {
        op(json!({"kind": "update_component", "path": "box", "patch": {"ports": ports}}))
    };
    let refused = try_apply(MODEL, &update(json!([{"label": "x"}]))).expect_err("refused");
    assert_eq!(refused.len(), 1);
    assert_eq!(refused[0].code, DiagnosticCode::E000);
    assert!(
        refused[0].message.contains("connection `absolute`")
            && refused[0].message.contains("port `y`"),
        "{}",
        refused[0].message
    );

    let unconnected = r#"
component "box" {
  leaf = true
  port "x" {}
  port "y" {}
}
"#;
    let result = try_apply(unconnected, &update(json!([{"label": "x"}]))).expect("applies");
    assert!(result.applied);
}

// ── Connections ───────────────────────────────────────────────────────────────

#[test]
fn a_connection_rename_rewrites_same_scope_realized_by() {
    let hcl = renamed_hcl(BANKS, &connection("other", "wire", "cable"));
    assert!(hcl.contains(r#"connection "cable""#), "{hcl}");
    assert!(hcl.contains(r#"realized_by  = ["cable"]"#), "{hcl}");
}

#[test]
fn a_connection_rename_through_an_instance_rewrites_every_reference() {
    let result = apply(BANKS, &connection("banking/bank-a", "low", "base"));
    assert_eq!(
        result.actions,
        [LoggedAction::RenameConnection {
            scope_path: "banking/bank-a".to_owned(),
            label: "low".to_owned(),
            new_label: "base".to_owned(),
        }]
    );
    let hcl = result.hcl.expect("hcl");
    assert!(!hcl.contains(r#"connection "low""#), "{hcl}");
    assert!(hcl.contains(r#"realized_by  = ["base"]"#), "{hcl}");
    assert!(hcl.contains(r#"realized_by  = ["bank-x/base"]"#), "{hcl}");
    assert!(
        hcl.contains(r#"realized_by  = ["/banking/bank-a/base"]"#),
        "{hcl}"
    );
    // `spare` realizes another system's connection.
    assert!(hcl.contains(r#"realized_by  = ["wire"]"#), "{hcl}");
    assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(BANKS));
}

#[test]
fn a_connection_rename_reports_each_system_holding_a_copy() {
    let result = apply(BANKS, &connection("bank", "low", "base"));
    assert_eq!(
        result.renames,
        [
            RenameEffect::Connection {
                system: "banking".to_owned(),
                from: "low".to_owned(),
                to: "base".to_owned(),
            },
            // Flows address every copy by its scope.
            connection_path("bank/low", "bank/base"),
            connection_path("banking/bank-a/low", "banking/bank-a/base"),
            connection_path("banking/north/bank-x/low", "banking/north/bank-x/base"),
            connection_path("region/bank-x/low", "region/bank-x/base"),
        ]
    );
}

#[test]
fn a_delegation_edge_can_be_renamed() {
    let hcl = renamed_hcl(
        WEATHER,
        &connection("reverse-proxy", "http-delegation", "front"),
    );
    assert!(hcl.contains(r#"connection "front""#), "{hcl}");
    assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(WEATHER));
}

// ── Protocols ─────────────────────────────────────────────────────────────────

#[test]
fn a_protocol_rename_rewrites_ports_and_encapsulates() {
    let result = apply(MODEL, &protocol("wire", "bus"));
    // Views and docs never name a protocol.
    assert_eq!(result.renames, []);
    let hcl = result.hcl.expect("hcl");
    assert!(hcl.contains(r#"protocol "bus""#), "{hcl}");
    assert_eq!(hcl.matches(r#"= "bus""#).count(), 2, "{hcl}");
    assert!(hcl.contains(r#"["bus"]"#), "{hcl}");
    assert!(!hcl.contains("wire"), "{hcl}");
}

#[test]
fn a_protocol_rename_keeps_the_example_valid() {
    // The resolver only warns about an unknown protocol (`W014`, `W022`), so
    // a missed reference would land silently: the diagnostics must not move.
    let hcl = renamed_hcl(WEATHER, &protocol("rest", "http-api"));
    assert!(hcl.contains(r#"protocol "http-api""#), "{hcl}");
    assert!(!hcl.contains(r#""rest""#), "{hcl}");
    assert_eq!(diagnostic_codes(&hcl), diagnostic_codes(WEATHER));
}

#[test]
fn protocol_users_name_ports_and_carriers_but_not_the_protocol_itself() {
    let raw = crate::parse::parse_file(MODEL, std::path::Path::new("main.hcl")).expect("parses");
    assert_eq!(
        protocol_users(&raw, "wire"),
        ["port `x` of `box`", "port `y` of `box`", "protocol `frame`"]
    );
    assert_eq!(protocol_users(&raw, "frame"), Vec::<String>::new());
}

// ── Views ─────────────────────────────────────────────────────────────────────

const VIEWS: &str = r#"
view "home" {
  system = "home"

  node "home/p" {
    x = 10
    y = 20
  }

  node "/home/p/l" {
    x = 30
    y = 40
  }

  node "home/solo" {
    x = 50
    y = 60

    port "x" {
      side = "left"
    }

    port "y" {
      visible = true
    }
  }

  node "home/other" {
    x = 70
    y = 80

    port "x" {
      visible = true
    }
  }

  connection "direct" {
    hidden = true
  }
}

view "away" {
  system = "away"

  connection "direct" {
    hidden = true
  }
}
"#;

fn rewritten(renames: &[RenameEffect]) -> Vec<crate::ViewDefinition> {
    let hcl = apply_renames_to_views(VIEWS, renames)
        .expect("valid views")
        .expect("views changed");
    parse_views(&hcl).expect("rewritten views parse")
}

fn view<'a>(views: &'a [crate::ViewDefinition], label: &str) -> &'a crate::ViewDefinition {
    views.iter().find(|v| v.label == label).expect("view")
}

#[test]
fn views_follow_a_system_rename() {
    let views = rewritten(&apply(MODEL, &system("home", "house")).renames);
    let home = view(&views, "home");
    assert_eq!(home.system, "house");
    let mut keys: Vec<(&str, f64)> = home
        .nodes
        .iter()
        .map(|n| (n.component.as_str(), n.x))
        .collect();
    keys.sort_by_key(|k| k.0);
    assert_eq!(
        keys,
        [
            ("/house/p/l", 30.0),
            ("house/other", 70.0),
            ("house/p", 10.0),
            ("house/solo", 50.0)
        ]
    );
    assert_eq!(view(&views, "away").system, "away");
}

#[test]
fn views_rename_only_the_renamed_ports_blocks() {
    let renames = [RenameEffect::Port {
        component: "home/solo".to_owned(),
        from: "x".to_owned(),
        to: "out".to_owned(),
    }];
    let views = rewritten(&renames);
    let ports = |key: &str| -> Vec<(String, bool)> {
        view(&views, "home")
            .nodes
            .iter()
            .find(|n| n.component == key)
            .expect("node")
            .ports
            .iter()
            .map(|p| (p.port.clone(), p.side.is_some()))
            .collect()
    };
    assert_eq!(
        ports("home/solo"),
        [("out".to_owned(), true), ("y".to_owned(), false)]
    );
    assert_eq!(ports("home/other"), [("x".to_owned(), false)]);
}

#[test]
fn views_rename_connections_only_over_a_system_holding_a_copy() {
    let views = rewritten(&apply(MODEL, &connection("home", "direct", "link")).renames);
    let names = |label: &str| -> Vec<String> {
        view(&views, label)
            .connections
            .iter()
            .map(|c| c.connection.clone())
            .collect()
    };
    assert_eq!(names("home"), ["link"]);
    assert_eq!(names("away"), ["direct"]);
}

#[test]
fn views_keep_a_block_that_already_has_the_new_name() {
    let renames = [
        RenameEffect::Port {
            component: "home/solo".to_owned(),
            from: "x".to_owned(),
            to: "y".to_owned(),
        },
        RenameEffect::Connection {
            system: "home".to_owned(),
            from: "direct".to_owned(),
            to: "direct".to_owned(),
        },
    ];
    assert_eq!(
        apply_renames_to_views(VIEWS, &renames).expect("valid"),
        None
    );
}

#[test]
fn views_without_renamed_blocks_are_left_untouched() {
    for renames in [
        Vec::new(),
        vec![node("home/nope", "home/other-nope")],
        vec![doc("home", "house")],
        vec![RenameEffect::System {
            from: "nope".to_owned(),
            to: "x".to_owned(),
        }],
    ] {
        assert_eq!(
            apply_renames_to_views(VIEWS, &renames).expect("valid"),
            None,
            "{renames:?}"
        );
    }
    assert!(apply_renames_to_views("view {", &[node("a", "b")]).is_err());
}

/// `(system, from, to, kept)` of every `FilterComponent` effect, sorted.
fn filter_components(result: &MutationResult) -> Vec<(&str, &str, &str, bool)> {
    let mut found: Vec<(&str, &str, &str, bool)> = result
        .renames
        .iter()
        .filter_map(|r| match r {
            RenameEffect::FilterComponent {
                system,
                from,
                to,
                kept,
            } => Some((system.as_str(), from.as_str(), to.as_str(), *kept)),
            _ => None,
        })
        .collect();
    found.sort_unstable();
    found
}

fn filter_component(system: &str, from: &str, to: &str, kept: bool) -> RenameEffect {
    RenameEffect::FilterComponent {
        system: system.to_owned(),
        from: from.to_owned(),
        to: to.to_owned(),
        kept,
    }
}

#[test]
fn an_instance_rename_reports_its_label_to_view_filters() {
    assert_eq!(
        filter_components(&apply(MODEL, &instance("home/solo", "single"))),
        [("home", "solo", "single", false)]
    );
}

#[test]
fn a_nested_instance_rename_reports_its_label_in_every_system_placing_it() {
    assert_eq!(
        filter_components(&apply(NESTED, &instance("outer/inner", "core"))),
        [("s", "inner", "core", false), ("t", "inner", "core", false)]
    );
}

#[test]
fn a_label_still_carried_in_the_system_is_kept_in_view_filters() {
    let model = r#"
component "leaf" {
  leaf = true
}

component "a" {
  instance "x" { source = "leaf" }
}

component "b" {
  instance "x" { source = "leaf" }
}

system "s" {
  instance "a" { source = "a" }
  instance "b" { source = "b" }
}
"#;
    assert_eq!(
        filter_components(&apply(model, &instance("a/x", "y"))),
        [("s", "x", "y", true)]
    );
}

#[test]
fn definition_and_system_renames_leave_view_filters_alone() {
    for op in [component("box", "crate"), system("home", "house")] {
        assert_eq!(filter_components(&apply(MODEL, &op)), [], "{op:?}");
    }
}

const FILTERED_VIEWS: &str = r#"
view "home" {
  system = "home"

  filter {
    components = ["solo", "p"]
  }
}

view "away" {
  system = "away"

  filter {
    components = ["solo"]
  }
}
"#;

/// The `filter.components` list of each view in [`FILTERED_VIEWS`] after
/// `renames`, or `None` when nothing changed.
fn listed(renames: &[RenameEffect]) -> Option<Vec<(String, Vec<String>)>> {
    let hcl = apply_renames_to_views(FILTERED_VIEWS, renames).expect("valid views")?;
    Some(
        parse_views(&hcl)
            .expect("rewritten views parse")
            .into_iter()
            .map(|v| (v.label, v.filter.components))
            .collect(),
    )
}

/// The expected lists, in the serializer's view order (by label).
fn lists(home: &[&str], away: &[&str]) -> Vec<(String, Vec<String>)> {
    let owned = |labels: &[&str]| labels.iter().map(|l| (*l).to_owned()).collect();
    vec![
        ("away".to_owned(), owned(away)),
        ("home".to_owned(), owned(home)),
    ]
}

#[test]
fn view_filters_follow_an_instance_rename_over_their_system() {
    let renames = apply(MODEL, &instance("home/solo", "single")).renames;
    assert_eq!(listed(&renames), Some(lists(&["single", "p"], &["solo"])));
}

#[test]
fn view_filters_list_the_new_label_next_to_a_kept_one() {
    assert_eq!(
        listed(&[filter_component("home", "solo", "single", true)]),
        Some(lists(&["solo", "p", "single"], &["solo"]))
    );
}

#[test]
fn view_filters_already_listing_the_new_label_drop_the_old_one() {
    assert_eq!(
        listed(&[filter_component("home", "solo", "p", false)]),
        Some(lists(&["p"], &["solo"]))
    );
    assert_eq!(listed(&[filter_component("home", "solo", "p", true)]), None);
}

#[test]
fn view_filters_not_listing_the_label_are_left_untouched() {
    assert_eq!(
        listed(&[filter_component("home", "other", "x", false)]),
        None
    );
}

#[test]
fn effects_serialize_tagged_by_kind() {
    let json = serde_json::to_value(RenameEffect::Port {
        component: "home/solo".to_owned(),
        from: "x".to_owned(),
        to: "out".to_owned(),
    })
    .expect("serialize");
    assert_eq!(
        json,
        json!({"kind": "port", "component": "home/solo", "from": "x", "to": "out"})
    );
}

#[test]
fn replace_segment_keeps_the_rest_of_the_spelling() {
    assert_eq!(replace_segment("/home/a/p", 0, "h"), "/h/a/p");
    assert_eq!(replace_segment("./a/p", 1, "z"), "./z/p");
    assert_eq!(replace_segment("../a/p", 2, "q"), "../a/q");
    assert_eq!(replace_segment("a//p", 1, "q"), "a//q");
}

// ── Flows follow ──────────────────────────────────────────────────────────────

/// A Flow over `home` with comments, a heredoc and a leading `/`, which a
/// rename must leave as it is apart from the names it rewrites.
const FLOW: &str = r#"# A tour of home.
flow "tour" {
  full_name = "Home tour"

  step "pair" {
    view        = "home" // the whole system
    description = <<-MD
      The **pair** and its cell.
    MD

    highlight {
      instances   = [
        "home/p",      # the pair
        "home/p/l",
        "/home/p/l/core",
      ]
      connections = ["home/direct", "/home/absolute"]
    }
  }

  step "away" {
    view = "away"

    highlight {
      instances = ["away/b"]
    }
  }
}
"#;

fn flow_after(renames: &[RenameEffect]) -> Option<String> {
    apply_renames_to_flows(FLOW, renames).expect("valid flow")
}

#[test]
fn flows_follow_an_instance_rename_and_keep_their_comments() {
    let renamed = flow_after(&apply(MODEL, &instance("home/p", "duo")).renames);
    assert_eq!(
        renamed.as_deref(),
        Some(
            FLOW.replace(r#""home/p","#, r#""home/duo","#)
                .replace(r#""home/p/l","#, r#""home/duo/l","#)
                .replace(r#""/home/p/l/core","#, r#""/home/duo/l/core","#)
                .as_str()
        )
    );
}

#[test]
fn flows_follow_a_system_rename() {
    let renamed = flow_after(&apply(MODEL, &system("home", "house")).renames).expect("changed");
    assert!(!renamed.contains("home/"), "{renamed}");
    assert!(renamed.contains(r#""/house/p/l/core""#), "{renamed}");
    assert!(
        renamed.contains(r#"["house/direct", "/house/absolute"]"#),
        "{renamed}"
    );
    // A view is not a system: its label stays.
    assert!(renamed.contains(r#"view        = "home""#), "{renamed}");
    assert!(renamed.contains(r#"["away/b"]"#), "{renamed}");
}

#[test]
fn flows_follow_a_connection_rename() {
    let renamed = flow_after(&apply(MODEL, &connection("home", "direct", "link")).renames);
    assert_eq!(
        renamed.as_deref(),
        Some(FLOW.replace(r#""home/direct""#, r#""home/link""#).as_str())
    );
}

#[test]
fn flows_follow_a_reparented_instance_and_what_is_inside_it() {
    const MOVABLE: &str = r#"
component "leaf" {
  leaf = true
  port "p" {}
}

component "pair" {
  instance "a" { source = "leaf" }
  instance "b" { source = "leaf" }

  connection "ab" {
    from = "a/p"
    to = "b/p"
  }
}

component "group" {}

system "s" {
  instance "x" { source = "pair" }
  instance "g" { source = "group" }
}
"#;
    const MOVING_FLOW: &str = r#"flow "move" {
  step "x" {
    view = "s"

    highlight {
      instances   = ["s/x", "s/x/a", "s/g"]
      connections = ["s/x/ab", "pair/ab"]
    }
  }
}
"#;
    let result = apply(
        MOVABLE,
        &op(json!({"kind": "reparent_instance", "sourcePath": "s/x", "targetParentPath": "s/g"})),
    );
    assert_eq!(
        result.renames,
        [
            node("s/x", "s/g/x"),
            node("s/x/a", "s/g/x/a"),
            node("s/x/b", "s/g/x/b"),
            connection_path("s/x/ab", "s/g/x/ab"),
        ]
    );
    let renamed = apply_renames_to_flows(MOVING_FLOW, &result.renames)
        .expect("valid flow")
        .expect("changed");
    assert_eq!(
        renamed,
        MOVING_FLOW
            .replace(
                r#"["s/x", "s/x/a", "s/g"]"#,
                r#"["s/g/x", "s/g/x/a", "s/g"]"#
            )
            .replace(r#""s/x/ab""#, r#""s/g/x/ab""#)
    );
}

#[test]
fn flows_without_renamed_names_are_left_untouched() {
    for renames in [
        Vec::new(),
        vec![doc("home", "house")],
        vec![node("home/nope", "home/other-nope")],
        vec![connection_path("away/direct", "away/link")],
    ] {
        assert_eq!(flow_after(&renames), None, "{renames:?}");
    }
    assert!(apply_renames_to_flows("flow {", &[node("a", "b")]).is_err());
}
