//! Canonical, deterministic HCL serialization and parsing for system models and views.
//!
//! Converts a resolved [`Model`] or [`ViewDefinition`] list into clean, human-readable HCL strings.
//!
//! # Guarantees
//!
//! 1. **Determinism**: Sibling entities (systems, components, ports, connections,
//!    messages, fields, views, nodes) are serialized in sorted order by label,
//!    ensuring identical output across runs.
//! 2. **Round-trip stability (Idempotency)**:
//!    - `serialize_model(compile(serialize_model(model))) == serialize_model(model)`
//!    - `serialize_views(parse_views(serialize_views(views))) == serialize_views(views)`
//! 3. **Pure model & view separation**: architectural entities are serialized into
//!    system model files, while view definitions and visual layout coordinates are
//!    serialized into individual `views/<label>.hcl` files (one view per file).

use std::fmt::Write as _;

use crate::model::{
    Annotation, BorderStyle, Component, ComponentKind, ComponentParent, Connection,
    ConnectionEndpoint, ConnectionLayout, ConnectionSide, Field, FlowDefinition, FlowHighlight,
    FlowStep, FlowZoom, FontSize, Message, Model, NodeLayout, Port, PortLayout, Project, Protocol,
    SourceLine, System, ViewDefinition, ViewFilterDefinition,
};
use anyhow::Context;
use hcl::edit::Span as _;
use serde::Deserialize;

// ── Model Serialization ───────────────────────────────────────────────────────

/// Serializes a resolved [`Model`] into a canonical, formatted HCL string.
///
/// Components are emitted as standalone top-level definitions, never inlined
/// under a parent:
///
/// - A component instantiated via `source = "<label>"` is emitted once as
///   `component "<label>"` (its definition label, not its instance path).
/// - An inline component (no `source`) is emitted under its qualified path.
///
/// Systems and parent components reference their children via
/// `source = "<label-or-path>"`. This keeps the model flat and stable across
/// multi-system reuse instead of inlining clones or renaming definitions to
/// their instantiation paths.
#[must_use]
pub fn serialize_model(model: &Model) -> String {
    let mut out = String::new();

    // 1. Project block (if any non-default field is present)
    if should_serialize_project(&model.project) {
        serialize_project(&mut out, &model.project);
    }

    // 2. Protocol blocks (sorted by label for determinism)
    let mut protocols: Vec<&Protocol> = model.protocols.iter().collect();
    protocols.sort_by(|a, b| a.label.cmp(&b.label));

    for proto in &protocols {
        if !out.is_empty() {
            out.push('\n');
        }
        serialize_protocol(&mut out, proto, model);
    }

    // 3. Component definitions. Each reusable top-level definition
    // (`model.definitions`, kind: Definition) is emitted once as a standalone
    // `component` block keyed by its own label. Instances never get their own
    // definition block — they reference a definition via `source` inside a
    // system/component below.
    let mut definitions: Vec<&Component> = model
        .definitions
        .iter()
        .filter_map(|id| model.component(*id))
        .collect();
    definitions.sort_by(|a, b| a.label.cmp(&b.label));

    for comp in &definitions {
        if !out.is_empty() {
            out.push('\n');
        }
        serialize_component_def(&mut out, comp, model);
    }

    // 4. System blocks (sorted by label for determinism).
    let mut systems: Vec<&System> = model.systems.iter().collect();
    systems.sort_by(|a, b| a.label.cmp(&b.label));

    for (i, sys) in systems.iter().enumerate() {
        if !out.is_empty() {
            out.push('\n');
        }
        serialize_system(&mut out, sys, model);
        if i.saturating_add(1) < systems.len() {
            out.push('\n');
        }
    }

    out
}

fn should_serialize_project(project: &Project) -> bool {
    !project.name.is_empty()
        || (!project.version.is_empty() && project.version != "0.0.0")
        || !project.authors.is_empty()
        || project.full_name.is_some()
        || project.description.is_some()
}

fn serialize_project(out: &mut String, project: &Project) {
    out.push_str("project {\n");
    if !project.name.is_empty() {
        let _ = writeln!(out, "  name    = {}", escape_string(&project.name));
    }
    if let Some(full_name) = &project.full_name {
        let _ = writeln!(out, "  full_name   = {}", escape_string(full_name));
    }
    if let Some(description) = &project.description {
        let _ = writeln!(out, "  description = {}", escape_string(description));
    }
    if !project.version.is_empty() && project.version != "0.0.0" {
        let _ = writeln!(out, "  version = {}", escape_string(&project.version));
    }
    if !project.authors.is_empty() {
        let _ = writeln!(out, "  authors = {}", format_string_list(&project.authors));
    }
    out.push_str("}\n");
}

fn serialize_system(out: &mut String, sys: &System, model: &Model) {
    let _ = writeln!(out, "system {} {{", escape_string(&sys.label));

    let indent = "  ";

    if !sys.full_name.is_empty() {
        let _ = writeln!(out, "{indent}full_name = {}", escape_string(&sys.full_name));
    }
    if let Some(icon) = sys.icon.as_deref().filter(|s| !s.is_empty()) {
        let _ = writeln!(out, "{indent}icon        = {}", escape_string(icon));
    }
    if !sys.tags.is_empty() {
        let _ = writeln!(
            out,
            "{indent}tags        = {}",
            format_string_list(&sys.tags)
        );
    }
    // Systems are implicitly level 0 (SPEC.md §2.2) — never emitted.

    // Direct child components: instances are emitted as `instance` blocks using
    // their `source` reference; inline components (rare) as `component` blocks.
    let mut child_comps: Vec<&Component> = sys
        .components
        .iter()
        .filter_map(|id| model.component(*id))
        .collect();
    child_comps.sort_by(|a, b| a.label.cmp(&b.label));

    for comp in child_comps {
        out.push('\n');
        if comp.kind == ComponentKind::Instance {
            let src = comp.source.clone().unwrap_or_default();
            let _ = writeln!(
                out,
                "{indent}instance {} {{ source = {} }}",
                escape_string(&comp.label),
                escape_string(&src)
            );
        } else {
            let _ = writeln!(
                out,
                "{indent}component {} {{ source = {} }}",
                escape_string(&comp.label),
                escape_string(&component_ref(comp, model))
            );
        }
    }

    // System-level connections (sorted by label)
    let mut child_conns: Vec<&Connection> = sys
        .connections
        .iter()
        .filter_map(|id| model.connection(*id))
        .collect();
    child_conns.sort_by(|a, b| a.label.cmp(&b.label));

    for conn in child_conns {
        out.push('\n');
        // Systems are implicitly level 0 (SPEC.md §2.2).
        serialize_connection(out, conn, model, 1, 0);
    }

    out.push_str("}\n");
}

/// Serializes a single component as a standalone top-level definition. The
/// definition is keyed by its `source` label when the component is an instance
/// of a shared definition, otherwise by its qualified path. Children are
/// referenced via `source` pointing at their own standalone definitions rather
/// than inlined.
fn serialize_component_def(out: &mut String, comp: &Component, model: &Model) {
    // A definition is keyed by its own label (it has no source).
    let label = comp.label.clone();
    let _ = writeln!(out, "component {} {{", escape_string(&label));

    let indent = "  ";

    if !comp.full_name.is_empty() {
        let _ = writeln!(
            out,
            "{indent}full_name = {}",
            escape_string(&comp.full_name)
        );
    }
    if let Some(icon) = comp.icon.as_deref().filter(|s| !s.is_empty()) {
        let _ = writeln!(out, "{indent}icon        = {}", escape_string(icon));
    }
    if let Some(color) = comp.color.as_deref().filter(|s| !s.is_empty()) {
        let _ = writeln!(out, "{indent}color       = {}", escape_string(color));
    }
    if let Some(border) = comp.border
        && border != BorderStyle::Solid
    {
        let _ = writeln!(
            out,
            "{indent}border      = {}",
            escape_string(border.as_str())
        );
    }
    if let Some(font) = comp.font.as_deref().filter(|s| !s.is_empty()) {
        let _ = writeln!(out, "{indent}font        = {}", escape_string(font));
    }
    if !comp.tags.is_empty() {
        let _ = writeln!(
            out,
            "{indent}tags        = {}",
            format_string_list(&comp.tags)
        );
    }
    if comp.level != 1 {
        let _ = writeln!(out, "{indent}level       = {}", comp.level);
    }
    if comp.leaf {
        let _ = writeln!(out, "{indent}leaf        = true");
    }

    // Ports (sorted by label)
    let mut ports: Vec<&Port> = comp.ports.iter().filter_map(|id| model.port(*id)).collect();
    ports.sort_by(|a, b| a.label.cmp(&b.label));

    for port in ports {
        out.push('\n');
        serialize_port(out, port, 1);
    }

    // Child components: instances as `instance` blocks (via their `source`),
    // inline components as `component` blocks.
    let mut child_comps: Vec<&Component> = comp
        .children
        .iter()
        .filter_map(|id| model.component(*id))
        .collect();
    child_comps.sort_by(|a, b| a.label.cmp(&b.label));

    for child in child_comps {
        out.push('\n');
        if child.kind == ComponentKind::Instance {
            let src = child.source.clone().unwrap_or_default();
            let _ = writeln!(
                out,
                "{indent}instance {} {{ source = {} }}",
                escape_string(&child.label),
                escape_string(&src)
            );
        } else {
            let _ = writeln!(
                out,
                "{indent}component {} {{ source = {} }}",
                escape_string(&child.label),
                escape_string(&component_ref(child, model))
            );
        }
    }

    // Internal connections (sorted by label)
    let mut child_conns: Vec<&Connection> = comp
        .connections
        .iter()
        .filter_map(|id| model.connection(*id))
        .collect();
    child_conns.sort_by(|a, b| a.label.cmp(&b.label));

    for conn in child_conns {
        out.push('\n');
        serialize_connection(out, conn, model, 1, comp.level);
    }

    out.push_str("}\n");
}

/// Builds the qualified path of a component from its root system, e.g.
/// `airborne/plane/engine` (no leading slash). The root system label is
/// included so the path is globally unique across systems — this is the
/// component's identity used as its top-level definition label.
fn component_path(comp: &Component, model: &Model) -> String {
    let mut segments: Vec<String> = Vec::new();
    let mut current = comp;
    loop {
        segments.push(current.label.clone());
        match current.parent {
            Some(ComponentParent::Component(parent)) => {
                let Some(parent_comp) = model.component(parent) else {
                    break;
                };
                current = parent_comp;
            }
            Some(ComponentParent::System(sid)) => {
                if let Some(system) = model.system(sid) {
                    segments.push(system.label.clone());
                }
                break;
            }
            // A top-level reusable definition (or an internal component of one)
            // has no placement path — its path is just its own label chain.
            None => break,
        }
    }
    segments.reverse();
    segments.join("/")
}

/// Returns the reference used to point at a component from a parent or system:
/// its `source` definition label when it is an instance of a shared definition,
/// otherwise its qualified path.
fn component_ref(comp: &Component, model: &Model) -> String {
    comp.source
        .clone()
        .unwrap_or_else(|| component_path(comp, model))
}

fn serialize_port(out: &mut String, port: &Port, depth: usize) {
    let indent = "  ".repeat(depth);
    let _ = writeln!(out, "{indent}port {} {{", escape_string(&port.label));

    let inner_indent = "  ".repeat(depth.saturating_add(1));

    if !port.full_name.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}full_name = {}",
            escape_string(&port.full_name)
        );
    }
    // Inferred proxy ports round-trip as written (omitted `protocol`/`role`);
    // emitting the inherited values would make them explicit on re-parse.
    if !port.inferred {
        if !port.protocol.is_empty() {
            let _ = writeln!(
                out,
                "{inner_indent}protocol    = {}",
                escape_string(&port.protocol)
            );
        }
        if let Some(role_str) = &port.role {
            let _ = writeln!(
                out,
                "{inner_indent}role        = {}",
                escape_string(role_str)
            );
        }
    }

    if !port.tags.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}tags        = {}",
            format_string_list(&port.tags)
        );
    }
    if port.external {
        let _ = writeln!(out, "{inner_indent}external    = true");
    }
    if !port.required {
        let _ = writeln!(out, "{inner_indent}required    = false");
    }

    let _ = writeln!(out, "{indent}}}");
}

fn serialize_protocol(out: &mut String, proto: &Protocol, model: &Model) {
    let _ = writeln!(out, "protocol {} {{", escape_string(&proto.label));

    if !proto.full_name.is_empty() {
        let _ = writeln!(out, "  full_name = {}", escape_string(&proto.full_name));
    }
    if !proto.tags.is_empty() {
        let _ = writeln!(out, "  tags        = {}", format_string_list(&proto.tags));
    }
    if !proto.roles.is_empty() {
        let _ = writeln!(out, "  roles       = {}", format_string_list(&proto.roles));
    }
    if proto.leaf {
        let _ = writeln!(out, "  leaf        = true");
    }
    if !proto.encapsulates.is_empty() {
        let _ = writeln!(
            out,
            "  encapsulates = {}",
            format_string_list(&sorted_strings(&proto.encapsulates))
        );
    }

    let mut messages: Vec<&Message> = proto
        .messages
        .iter()
        .filter_map(|id| model.message(*id))
        .collect();
    messages.sort_by(|a, b| a.label.cmp(&b.label));

    for msg in messages {
        out.push('\n');
        serialize_message(out, msg, model, 1, 0);
    }

    out.push_str("}\n");
}

fn serialize_message(
    out: &mut String,
    msg: &Message,
    model: &Model,
    depth: usize,
    parent_level: i32,
) {
    let indent = "  ".repeat(depth);
    let _ = writeln!(out, "{indent}message {} {{", escape_string(&msg.label));

    let inner_indent = "  ".repeat(depth.saturating_add(1));

    if !msg.full_name.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}full_name = {}",
            escape_string(&msg.full_name)
        );
    }
    if !msg.tags.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}tags        = {}",
            format_string_list(&msg.tags)
        );
    }
    if msg.level != parent_level {
        let _ = writeln!(out, "{inner_indent}level       = {}", msg.level);
    }

    // Fields (sorted by label)
    let mut fields: Vec<&Field> = msg
        .fields
        .iter()
        .filter_map(|id| model.field(*id))
        .collect();
    fields.sort_by(|a, b| a.label.cmp(&b.label));

    for field in fields {
        out.push('\n');
        serialize_field(out, field, depth.saturating_add(1));
    }

    let _ = writeln!(out, "{indent}}}");
}

fn serialize_field(out: &mut String, field: &Field, depth: usize) {
    let indent = "  ".repeat(depth);
    let _ = writeln!(out, "{indent}field {} {{", escape_string(&field.label));

    let inner_indent = "  ".repeat(depth.saturating_add(1));

    let _ = writeln!(
        out,
        "{inner_indent}type        = {}",
        escape_string(&field.field_type)
    );
    if !field.full_name.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}full_name = {}",
            escape_string(&field.full_name)
        );
    }
    if !field.unit.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}unit        = {}",
            escape_string(&field.unit)
        );
    }
    if field.required {
        let _ = writeln!(out, "{inner_indent}required    = true");
    }

    let _ = writeln!(out, "{indent}}}");
}

fn serialize_connection(
    out: &mut String,
    conn: &Connection,
    model: &Model,
    depth: usize,
    parent_level: i32,
) {
    let indent = "  ".repeat(depth);
    let _ = writeln!(out, "{indent}connection {} {{", escape_string(&conn.label));

    let inner_indent = "  ".repeat(depth.saturating_add(1));

    if !conn.full_name.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}full_name  = {}",
            escape_string(&conn.full_name)
        );
    }
    if !conn.tags.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}tags         = {}",
            format_string_list(&conn.tags)
        );
    }
    if conn.level != parent_level.saturating_add(1) {
        let _ = writeln!(out, "{inner_indent}level        = {}", conn.level);
    }

    let from_str = endpoint_path(&conn.from, model);
    let _ = writeln!(
        out,
        "{inner_indent}from         = {}",
        escape_string(&from_str)
    );

    let to_str = endpoint_path(&conn.to, model);
    let _ = writeln!(
        out,
        "{inner_indent}to           = {}",
        escape_string(&to_str)
    );

    if !conn.realized_by.is_empty() {
        let _ = writeln!(
            out,
            "{inner_indent}realized_by  = {}",
            format_string_list(&sorted_strings(&conn.realized_by))
        );
    }

    let _ = writeln!(out, "{indent}}}");
}

/// Builds an absolute, scope-independent path to a connection endpoint, e.g.
/// `/system/comp/child/port`. Walking up the parent chain from the endpoint
/// component to its root system guarantees the path resolves identically on
/// re-parse regardless of the connection's own scope (a relative label like
/// `agc/port` would break for deeply-nested endpoints — see the nested
/// connection roundtrip regression test).
///
/// Endpoints rooted in a reusable definition (top-level `component`, no
/// placement parent) have no system in their chain; these are emitted as a
/// relative path (no leading slash) so they re-parse as definition-local
/// references rather than being mistaken for a `/system/...` absolute path.
fn endpoint_path(endpoint: &ConnectionEndpoint, model: &Model) -> String {
    // Self endpoints (`./port`, delegation only) round-trip as written.
    if endpoint.is_self
        && let Some(pid) = endpoint.port
        && let Some(port) = model.port(pid)
    {
        return format!("./{}", port.label);
    }
    let mut segments: Vec<String> = Vec::new();
    let mut definition_rooted = false;

    if let Some(pid) = endpoint.port
        && let Some(port) = model.port(pid)
    {
        segments.push(port.label.clone());
    }

    let mut current = endpoint.component;
    while let Some(comp) = model.component(current) {
        let label = comp.label.clone();
        let parent = comp.parent;
        segments.push(label);
        match parent {
            Some(ComponentParent::Component(parent)) => current = parent,
            Some(ComponentParent::System(sid)) => {
                let system_label = model
                    .system(sid)
                    .map(|s| s.label.clone())
                    .unwrap_or_default();
                segments.push(system_label);
                break;
            }
            // A top-level reusable definition (or an internal component of one)
            // has no placement path — its path is just its own label chain, and
            // stays relative.
            None => {
                definition_rooted = true;
                break;
            }
        }
    }

    segments.reverse();
    if definition_rooted {
        // The endpoint lives inside a reusable definition's scope. Its path
        // must be relative to that definition (drop the definition's own label,
        // which is the scope root and is not a child of itself), so the
        // reference resolves within the definition body.
        if segments.len() > 1 {
            segments.remove(0);
        }
        segments.join("/")
    } else {
        format!("/{}", segments.join("/"))
    }
}

// ── Views and Layout Serialization ────────────────────────────────────────────

/// Helper to serialize a single [`ViewDefinition`] into canonical HCL.
#[must_use]
pub fn serialize_views(views: &[ViewDefinition]) -> String {
    let mut out = String::new();
    let mut sorted_views: Vec<&ViewDefinition> = views.iter().collect();
    sorted_views.sort_by(|a, b| a.label.cmp(&b.label));

    for (i, view) in sorted_views.iter().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        serialize_single_view(&mut out, view);
    }

    out
}

fn serialize_single_view(out: &mut String, view: &ViewDefinition) {
    let _ = writeln!(out, "view {} {{", escape_string(&view.label));

    if !view.full_name.is_empty() {
        let _ = writeln!(out, "  full_name = {}", escape_string(&view.full_name));
    }
    if !view.tags.is_empty() {
        let _ = writeln!(out, "  tags        = {}", format_string_list(&view.tags));
    }
    if !view.system.is_empty() {
        let _ = writeln!(out, "  system      = {}", escape_string(&view.system));
    }

    if should_serialize_filter(&view.filter) {
        out.push('\n');
        serialize_view_filter(out, &view.filter);
    }

    let mut sorted_nodes: Vec<&NodeLayout> = view.nodes.iter().collect();
    sorted_nodes.sort_by(|a, b| a.component.cmp(&b.component));

    for node in sorted_nodes {
        out.push('\n');
        serialize_node_layout(out, node);
    }

    let mut sorted_conns: Vec<&ConnectionLayout> = view.connections.iter().collect();
    sorted_conns.sort_by(|a, b| a.connection.cmp(&b.connection));

    for conn in sorted_conns {
        out.push('\n');
        serialize_connection_layout(out, conn);
    }

    let mut sorted_anns: Vec<&Annotation> = view.annotations.iter().collect();
    sorted_anns.sort_by(|a, b| a.text.cmp(&b.text));

    for ann in sorted_anns {
        out.push('\n');
        serialize_annotation(out, ann);
    }

    out.push_str("}\n");
}

const fn should_serialize_filter(filter: &ViewFilterDefinition) -> bool {
    !filter.include_tags.is_empty()
        || !filter.exclude_tags.is_empty()
        || filter.max_level.is_some()
        || !filter.components.is_empty()
        || filter.show_messages.is_some()
}

fn serialize_view_filter(out: &mut String, filter: &ViewFilterDefinition) {
    out.push_str("  filter {\n");
    if !filter.include_tags.is_empty() {
        let _ = writeln!(
            out,
            "    include_tags  = {}",
            format_string_list(&filter.include_tags)
        );
    }
    if !filter.exclude_tags.is_empty() {
        let _ = writeln!(
            out,
            "    exclude_tags  = {}",
            format_string_list(&filter.exclude_tags)
        );
    }
    if let Some(max_level) = filter.max_level {
        let _ = writeln!(out, "    max_level     = {max_level}");
    }
    if !filter.components.is_empty() {
        let _ = writeln!(
            out,
            "    components    = {}",
            format_string_list(&filter.components)
        );
    }
    if let Some(show_messages) = filter.show_messages {
        let _ = writeln!(out, "    show_messages = {show_messages}");
    }
    out.push_str("  }\n");
}

fn serialize_node_layout(out: &mut String, node: &NodeLayout) {
    let _ = writeln!(out, "  node {} {{", escape_string(&node.component));
    let _ = writeln!(out, "    x          = {}", format_number(node.x));
    let _ = writeln!(out, "    y          = {}", format_number(node.y));
    if let Some(w) = node.width {
        let _ = writeln!(out, "    width      = {}", format_number(w));
    }
    if let Some(h) = node.height {
        let _ = writeln!(out, "    height     = {}", format_number(h));
    }
    if let Some(ref align) = node.text_align {
        let _ = writeln!(out, "    text_align = {}", escape_string(align));
    }
    if let Some(size) = node.font_size {
        let _ = writeln!(out, "    font_size  = {}", escape_string(size.as_str()));
    }
    let mut sorted_ports: Vec<&PortLayout> = node.ports.iter().collect();
    sorted_ports.sort_by(|a, b| a.port.cmp(&b.port));
    for port in sorted_ports {
        out.push('\n');
        let _ = writeln!(out, "    port {} {{", escape_string(&port.port));
        // Align `=` with the longest key present, as for other blocks.
        let pad = if port.visible { " " } else { "" };
        if let Some(side) = port.side {
            let _ = writeln!(out, "      side   {pad}= {}", escape_string(side.as_str()));
            let _ = writeln!(out, "      offset {pad}= {}", format_number(port.offset));
        }
        if port.visible {
            let _ = writeln!(out, "      visible = true");
        }
        out.push_str("    }\n");
    }
    out.push_str("  }\n");
}

fn serialize_connection_layout(out: &mut String, conn: &ConnectionLayout) {
    let _ = writeln!(out, "  connection {} {{", escape_string(&conn.connection));
    if conn.hidden {
        let _ = writeln!(out, "    hidden = true");
    }
    out.push_str("  }\n");
}

/// Serialize one annotation block: `annotation { x y text scale }`.
fn serialize_annotation(out: &mut String, ann: &Annotation) {
    let _ = writeln!(out, "  annotation {{");
    let _ = writeln!(out, "    x     = {}", format_number(ann.x));
    let _ = writeln!(out, "    y     = {}", format_number(ann.y));
    let _ = writeln!(out, "    text  = {}", escape_string(&ann.text));
    // Only emit scale when it differs from the 100% default, keeping
    // canonical output stable for the common case.
    if (ann.scale - 1.0).abs() > f64::EPSILON {
        let _ = writeln!(out, "    scale = {}", format_number(ann.scale));
    }
    out.push_str("  }\n");
}

fn format_number(n: f64) -> String {
    if n.fract() == 0.0 && n.is_finite() {
        // The value is a finite whole number. Clamp to the i64 range so the
        // float-to-int cast cannot overflow. std provides no TryFrom<f64> for
        // i64, so an `as` cast is the only available conversion here; the
        // clamp above makes it safe.
        #[allow(clippy::as_conversions, clippy::cast_possible_truncation)]
        let as_int = n.clamp(-9.223_372_036_854_776E18, 9.223_372_036_854_776E18) as i64;
        format!("{as_int}")
    } else {
        format!("{n}")
    }
}

// ── Flow Serialization ────────────────────────────────────────────────────────

/// Canonical text of one Flow file (`flows/<id>.hcl`), as the Flow editor
/// writes it.
///
/// The `flow` block carries no label: the file name is the Flow's id, and
/// `full_name` is its title ([`FlowDefinition::label`] is not written).
///
/// Steps keep their order and Markdown descriptions keep their text (multi-line
/// ones as heredocs). Defaults are skipped: empty names and descriptions, and a
/// `highlight` block with nothing in it. A highlight list with more than one
/// entry is written one entry per line. Comments are not kept, since the input
/// is the parsed Flow.
#[must_use]
pub fn format_flow(flow: &FlowDefinition) -> String {
    let mut flow = flow.clone();
    for step in &mut flow.steps {
        if step
            .highlight
            .as_ref()
            .is_some_and(|h| h.instances.is_empty() && h.connections.is_empty())
        {
            step.highlight = None;
        }
    }
    let mut out = String::new();
    serialize_flow(&mut out, &flow);
    out
}

fn serialize_flow(out: &mut String, flow: &FlowDefinition) {
    out.push_str("flow {\n");

    let full_name = !flow.full_name.is_empty();
    if full_name {
        write_flow_attr(out, "  ", "full_name", &escape_flow_string(&flow.full_name));
    }
    let description = !flow.description.is_empty();
    if description {
        write_flow_markdown(out, "  ", "description", &flow.description);
    }

    if !flow.steps.is_empty() {
        if full_name || description {
            out.push('\n');
        }
        for (i, step) in flow.steps.iter().enumerate() {
            if i > 0 {
                out.push('\n');
            }
            serialize_flow_step(out, step);
        }
    }

    out.push_str("}\n");
}

fn serialize_flow_step(out: &mut String, step: &FlowStep) {
    let _ = writeln!(out, "  step {} {{", escape_flow_string(&step.label));

    let full_name = !step.full_name.is_empty();
    if full_name {
        write_flow_attr(
            out,
            "    ",
            "full_name",
            &escape_flow_string(&step.full_name),
        );
    }
    let view = !step.view.is_empty();
    if view {
        write_flow_attr(out, "    ", "view", &escape_flow_string(&step.view));
    }
    // 1.0 is the default framing: left out, like the other defaults.
    let zoom = step.zoom.filter(|zoom| (zoom.0 - 1.0).abs() > f64::EPSILON);
    if let Some(zoom) = zoom {
        write_flow_attr(out, "    ", "zoom", &zoom.0.to_string());
    }
    let description = !step.description.is_empty();
    if description {
        write_flow_markdown(out, "    ", "description", &step.description);
    }

    if let Some(highlight) = &step.highlight {
        if full_name || view || zoom.is_some() || description {
            out.push('\n');
        }
        serialize_flow_highlight(out, highlight);
    }

    out.push_str("  }\n");
}

fn serialize_flow_highlight(out: &mut String, highlight: &FlowHighlight) {
    out.push_str("    highlight {\n");
    for (key, items) in [
        ("instances", &highlight.instances),
        ("connections", &highlight.connections),
    ] {
        if items.is_empty() {
            continue;
        }
        if items.len() > 1 {
            write_flow_attr(out, "      ", key, "[");
            for item in items {
                let _ = writeln!(out, "        {},", escape_flow_string(item));
            }
            out.push_str("      ]\n");
        } else {
            write_flow_attr(out, "      ", key, &format_flow_string_list(items));
        }
    }
    out.push_str("    }\n");
}

/// Writes `key = value` with the keys aligned to the flow block's common
/// 11-character column (`connections`/`description` are the longest keys).
fn write_flow_attr(out: &mut String, indent: &str, key: &str, value: &str) {
    let _ = writeln!(out, "{indent}{key:<11} = {value}");
}

/// Escapes a Flow string for HCL, including literal template markers so
/// `${...}` and `%{...}` survive a parse/serialize round trip.
fn escape_flow_string(value: &str) -> String {
    escape_string(hcl_primitives::template::escape_markers(value).as_ref())
}

/// Formats a Flow string list with template-marker-safe entries.
fn format_flow_string_list(items: &[String]) -> String {
    let escaped: Vec<String> = items.iter().map(|item| escape_flow_string(item)).collect();
    format!("[{}]", escaped.join(", "))
}

/// Writes a Markdown description: a heredoc when the text is multi-line and
/// ends with a newline (so it round-trips exactly and stays readable), and a
/// quoted string otherwise. Template markers are escaped in both forms.
///
/// A `<<-` heredoc strips the indentation its lines share, so text whose every
/// line is indented (e.g. a lone Markdown code block) stays a quoted string.
fn write_flow_markdown(out: &mut String, indent: &str, key: &str, value: &str) {
    let value = hcl_primitives::template::escape_markers(value);
    let value = value.as_ref();
    let has_unindented_line = value
        .lines()
        .any(|line| line.starts_with(|c: char| !c.is_whitespace()));
    if value.contains('\n') && value.ends_with('\n') && !value.contains('\r') && has_unindented_line
    {
        let mut delimiter = "MD".to_owned();
        while value.lines().any(|line| line.trim() == delimiter) {
            delimiter.push('_');
        }
        let _ = writeln!(out, "{indent}{key:<11} = <<-{delimiter}");
        let body = value.strip_suffix('\n').unwrap_or(value);
        for line in body.split('\n') {
            if line.is_empty() {
                out.push('\n');
            } else {
                let _ = writeln!(out, "{indent}  {line}");
            }
        }
        let _ = writeln!(out, "{indent}{delimiter}");
    } else {
        write_flow_attr(out, indent, key, &escape_string(value));
    }
}

// ── Views Parsing ─────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawViewAttrs {
    full_name: Option<String>,
    tags: Option<Vec<String>>,
    system: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawFilterAttrs {
    include_tags: Option<Vec<String>>,
    exclude_tags: Option<Vec<String>>,
    max_level: Option<i32>,
    components: Option<Vec<String>>,
    show_messages: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawNodeAttrs {
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    text_align: Option<String>,
    font_size: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawConnectionLayoutAttrs {
    hidden: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawPortLayoutAttrs {
    side: Option<String>,
    offset: Option<f64>,
    visible: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawAnnotationAttrs {
    x: Option<f64>,
    y: Option<f64>,
    text: Option<String>,
    scale: Option<f64>,
}

fn parse_side(s: Option<&str>) -> Option<ConnectionSide> {
    match s {
        Some("top") => Some(ConnectionSide::Top),
        Some("bottom") => Some(ConnectionSide::Bottom),
        Some("left") => Some(ConnectionSide::Left),
        Some("right") => Some(ConnectionSide::Right),
        _ => None,
    }
}

/// Parses a node's `font_size` attribute. Unlike port sides, an unknown size
/// is an error: it is typed by hand, and silently drawing it at the default
/// size would hide the typo.
fn parse_font_size(s: Option<&str>) -> anyhow::Result<Option<FontSize>> {
    s.map(|value| {
        FontSize::parse(value).ok_or_else(|| {
            anyhow::anyhow!(
                "unknown font_size {value:?}: expected one of {}",
                FontSize::ALL.map(|size| size.as_str()).join(", ")
            )
        })
    })
    .transpose()
}

/// Parses nested `port` blocks of a view `node` block into [`PortLayout`]s.
/// Unknown sides are treated as absent, so a newer side value round-trips as
/// the role default rather than failing the whole view.
fn parse_port_layouts(body: &hcl::Body) -> anyhow::Result<Vec<PortLayout>> {
    let mut ports = Vec::new();
    for port_block in body.blocks() {
        if port_block.identifier() != "port" {
            continue;
        }
        let port_label = port_block
            .labels()
            .first()
            .map(|l| l.as_str().to_owned())
            .ok_or_else(|| anyhow::anyhow!("port layout block is missing a label"))?;
        let pa: RawPortLayoutAttrs = view_attrs(
            port_block.body(),
            "failed to deserialize port layout attributes",
        )?;
        let side = parse_side(pa.side.as_deref());
        let visible = pa.visible.unwrap_or(false);
        // A block that neither pins a spot nor shows the port carries no
        // information; drop it so it round-trips as absent.
        if side.is_some() || visible {
            ports.push(PortLayout {
                port: port_label,
                side,
                offset: pa.offset.unwrap_or(0.5).clamp(0.0, 1.0),
                visible,
            });
        }
    }
    Ok(ports)
}

/// Deserialize attribute-only fields from a view block body, stripping child
/// blocks so `deny_unknown_fields` only rejects unknown attributes.
fn view_attrs<T: for<'de> serde::Deserialize<'de>>(
    body: &hcl::Body,
    ctx: &str,
) -> anyhow::Result<T> {
    let filtered: hcl::Body = body.attributes().cloned().collect::<Vec<_>>().into();
    hcl::from_body(filtered).context(ctx.to_owned())
}

/// A views file that does not parse, with the 1-based line it failed at when
/// known (the syntax error, or the block that does not read as a view).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ViewParseError {
    /// What went wrong.
    pub message: String,
    /// Line of the error in the parsed text.
    pub line: Option<u32>,
}

impl std::fmt::Display for ViewParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ViewParseError {}

/// The 1-based line of `block`'s identifier in `text`.
fn block_line(text: &str, block: &hcl::edit::structure::Block) -> SourceLine {
    let line = block.ident.span().and_then(|span| {
        let newlines = text.get(..span.start)?.matches('\n').count();
        u32::try_from(newlines.saturating_add(1)).ok()
    });
    SourceLine(line)
}

/// The first label of `block`, or an error naming the block type.
fn block_label(block: &hcl::edit::structure::Block, what: &str) -> anyhow::Result<String> {
    block
        .labels
        .first()
        .map(|l| l.as_str().to_owned())
        .ok_or_else(|| anyhow::anyhow!("{what} block is missing a label"))
}

/// Parses an HCL string representing a view file (`views/<label>.hcl`) into a vector of [`ViewDefinition`]s.
///
/// Each view, node and filter records the line of its block (see
/// [`SourceLine`]), so view diagnostics can point at it.
///
/// # Errors
///
/// Returns a [`ViewParseError`] if the HCL cannot be parsed or a block does
/// not read as a view (e.g. a `view` or `node` block is missing its label),
/// with the line of the syntax error or of that block.
pub fn parse_views(hcl_str: &str) -> Result<Vec<ViewDefinition>, ViewParseError> {
    let body = hcl::edit::parser::parse_body(hcl_str).map_err(|e| ViewParseError {
        message: format!("failed to parse HCL for views: {e}"),
        line: u32::try_from(e.location().line()).ok(),
    })?;
    let mut views = Vec::new();
    for block in body.blocks() {
        if block.ident.as_str() == "view" {
            views.push(parse_view(hcl_str, block)?);
        }
    }
    Ok(views)
}

/// Parse one `view` block. Errors carry the line of the innermost block that
/// failed.
fn parse_view(
    text: &str,
    block: &hcl::edit::structure::Block,
) -> Result<ViewDefinition, ViewParseError> {
    let line = block_line(text, block);
    let at = |line: SourceLine| {
        move |e: anyhow::Error| ViewParseError {
            message: format!("{e:#}"),
            line: line.0,
        }
    };
    let label = block_label(block, "view").map_err(at(line))?;
    let body: hcl::Body = block.body.clone().into();
    let attrs: RawViewAttrs =
        view_attrs(&body, "failed to deserialize view attributes").map_err(at(line))?;

    let mut filter = ViewFilterDefinition::default();
    let mut nodes = Vec::new();
    let mut connections = Vec::new();
    let mut annotations = Vec::new();

    for child in block.body.blocks() {
        let child_line = block_line(text, child);
        let child_body: hcl::Body = child.body.clone().into();
        match child.ident.as_str() {
            "filter" => {
                let fa: RawFilterAttrs =
                    view_attrs(&child_body, "failed to deserialize filter attributes")
                        .map_err(at(child_line))?;
                filter = ViewFilterDefinition {
                    include_tags: fa.include_tags.unwrap_or_default(),
                    exclude_tags: fa.exclude_tags.unwrap_or_default(),
                    max_level: fa.max_level,
                    components: fa.components.unwrap_or_default(),
                    show_messages: fa.show_messages,
                    line: child_line,
                };
            }
            "node" => {
                let node_label = block_label(child, "node").map_err(at(child_line))?;
                let na: RawNodeAttrs =
                    view_attrs(&child_body, "failed to deserialize node attributes")
                        .map_err(at(child_line))?;
                let ports = parse_port_layouts(&child_body).map_err(at(child_line))?;
                let font_size = parse_font_size(na.font_size.as_deref()).map_err(at(child_line))?;
                nodes.push(NodeLayout {
                    component: node_label,
                    x: na.x.unwrap_or(0.0),
                    y: na.y.unwrap_or(0.0),
                    width: na.width,
                    height: na.height,
                    text_align: na.text_align,
                    font_size,
                    ports,
                    line: child_line,
                });
            }
            "connection" => {
                let conn_label = block_label(child, "connection layout").map_err(at(child_line))?;
                let ca: RawConnectionLayoutAttrs = view_attrs(
                    &child_body,
                    "failed to deserialize connection layout attributes",
                )
                .map_err(at(child_line))?;
                connections.push(ConnectionLayout {
                    connection: conn_label,
                    hidden: ca.hidden.unwrap_or(false),
                });
            }
            "annotation" => {
                let aa: RawAnnotationAttrs =
                    view_attrs(&child_body, "failed to deserialize annotation attributes")
                        .map_err(at(child_line))?;
                annotations.push(Annotation {
                    text: aa.text.unwrap_or_default(),
                    x: aa.x.unwrap_or(0.0),
                    y: aa.y.unwrap_or(0.0),
                    scale: aa.scale.unwrap_or(1.0),
                });
            }
            _ => {}
        }
    }

    Ok(ViewDefinition {
        label,
        full_name: attrs.full_name.unwrap_or_default(),
        tags: attrs.tags.unwrap_or_default(),
        system: attrs.system.unwrap_or_default(),
        filter,
        nodes,
        connections,
        annotations,
        line,
    })
}

// ── Flow Parsing ──────────────────────────────────────────────────────────────

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawFlowAttrs {
    full_name: Option<String>,
    description: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawFlowStepAttrs {
    full_name: Option<String>,
    view: Option<String>,
    description: Option<String>,
    zoom: Option<f64>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawFlowHighlightAttrs {
    instances: Option<Vec<String>>,
    connections: Option<Vec<String>>,
}

/// Returns a Markdown description with literal template markers decoded.
///
/// hcl-rs already decodes `$${...}` / `%%{...}` in quoted strings, but keeps
/// those escapes in heredoc values. The heredoc's trailing newline is kept so
/// [`format_flow`] can emit a heredoc again.
fn markdown_description(
    block: &hcl::edit::structure::Block,
    parsed: Option<String>,
) -> Option<String> {
    let attribute = block
        .body
        .attributes()
        .find(|attribute| attribute.has_key("description"))?;
    let hcl::edit::expr::Expression::HeredocTemplate(_) = &attribute.value else {
        return parsed;
    };

    let parsed = parsed?;
    Some(hcl_primitives::template::unescape_markers(&parsed).into_owned())
}

/// What kind of mistake a Flow file holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlowParseErrorKind {
    /// The text is not valid HCL, or a block or attribute inside the `flow`
    /// does not read as a Flow.
    Syntax,
    /// The file is not one unlabeled `flow` block (nothing else at the top
    /// level, no second Flow, no label): diagnostic E023.
    FileShape,
}

/// A Flow file that does not parse, with the 1-based line it failed at when
/// known (the syntax error, or the block that does not read as a flow).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FlowParseError {
    /// What went wrong.
    pub message: String,
    /// Line of the error in the parsed text.
    pub line: Option<u32>,
    /// Which kind of mistake it is.
    pub kind: FlowParseErrorKind,
}

impl std::fmt::Display for FlowParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for FlowParseError {}

/// Parses an HCL string representing a Flow file (`flows/<id>.hcl`) into its
/// [`FlowDefinition`].
///
/// A Flow file is exactly one `flow` block with no label. The file name is the
/// Flow's id, which the caller passes as `label`; the block's `full_name` is
/// its title. The Flow, each step and each highlight record the line of their
/// block (see [`SourceLine`]) for later diagnostics, and steps keep their
/// declared reading order.
///
/// # Errors
///
/// Returns a [`FlowParseError`] if the HCL cannot be parsed, the file has
/// top-level attributes, blocks other than one `flow`, or a `flow` with a
/// label (kind [`FlowParseErrorKind::FileShape`]); or a block does not read as
/// a flow (e.g. a `step` block does not have exactly one label, a step label
/// is empty or holds `/`, or a block has an unknown attribute), a `highlight`
/// block has a label or child blocks, or a step declares more than one
/// `highlight` block.
pub fn parse_flow(hcl_str: &str, label: &str) -> Result<FlowDefinition, FlowParseError> {
    let shape = |message: String, line: Option<u32>| FlowParseError {
        message,
        line,
        kind: FlowParseErrorKind::FileShape,
    };
    let body = hcl::edit::parser::parse_body(hcl_str).map_err(|e| FlowParseError {
        message: format!("failed to parse HCL for flows: {e}"),
        line: u32::try_from(e.location().line()).ok(),
        kind: FlowParseErrorKind::Syntax,
    })?;

    if let Some(attribute) = body.attributes().next() {
        let line = attribute.span().and_then(|span| {
            let newlines = hcl_str.get(..span.start)?.matches('\n').count();
            u32::try_from(newlines.saturating_add(1)).ok()
        });
        return Err(shape(
            format!(
                "unexpected top-level attribute '{}' in Flow file",
                attribute.key.as_str()
            ),
            line,
        ));
    }

    let mut flow: Option<FlowDefinition> = None;
    for block in body.blocks() {
        let line = block_line(hcl_str, block);
        if block.ident.as_str() != "flow" {
            return Err(shape(
                format!(
                    "unexpected top-level block '{}' in Flow file; expected 'flow'",
                    block.ident.as_str()
                ),
                line.0,
            ));
        }
        if flow.is_some() {
            return Err(shape(
                "a Flow file holds exactly one `flow` block; give each Flow its own file"
                    .to_owned(),
                line.0,
            ));
        }
        if !block.labels.is_empty() {
            return Err(shape(
                "the `flow` block takes no label: the file name is the Flow's id, and `full_name` its title"
                    .to_owned(),
                line.0,
            ));
        }
        flow = Some(parse_flow_block(hcl_str, block, label)?);
    }
    flow.ok_or_else(|| shape("a Flow file must hold one `flow` block".to_owned(), None))
}

/// The label of a `step` block, which must have exactly one: not empty, and
/// without the `/` that separates path segments.
fn flow_step_label(block: &hcl::edit::structure::Block) -> anyhow::Result<String> {
    if block.labels.len() != 1 {
        anyhow::bail!("step block must have exactly one label");
    }
    let label = block_label(block, "step")?;
    if label.is_empty() || label.contains('/') {
        anyhow::bail!("step label {label:?} must not be empty or contain `/`");
    }
    Ok(label)
}

/// A [`FlowParseErrorKind::Syntax`] error at `line`.
const fn flow_error(message: String, line: SourceLine) -> FlowParseError {
    FlowParseError {
        message,
        line: line.0,
        kind: FlowParseErrorKind::Syntax,
    }
}

/// Turns an attribute-deserialization failure into a [`FlowParseError`] at
/// `line`.
fn flow_error_at(line: SourceLine) -> impl Fn(anyhow::Error) -> FlowParseError {
    move |e| flow_error(format!("{e:#}"), line)
}

/// Parse the `flow` block of the file whose id is `label`. Errors carry the
/// line of the innermost block that failed.
fn parse_flow_block(
    text: &str,
    block: &hcl::edit::structure::Block,
    label: &str,
) -> Result<FlowDefinition, FlowParseError> {
    let line = block_line(text, block);
    let body: hcl::Body = block.body.clone().into();
    let attrs: RawFlowAttrs =
        view_attrs(&body, "failed to deserialize flow attributes").map_err(flow_error_at(line))?;

    let mut steps = Vec::new();
    for child in block.body.blocks() {
        match child.ident.as_str() {
            "step" => steps.push(parse_flow_step(text, child)?),
            other => {
                return Err(flow_error(
                    format!("unexpected block type '{other}' inside flow `{label}`"),
                    block_line(text, child),
                ));
            }
        }
    }

    Ok(FlowDefinition {
        label: label.to_owned(),
        full_name: attrs.full_name.unwrap_or_default(),
        description: markdown_description(block, attrs.description).unwrap_or_default(),
        steps,
        line,
    })
}

/// Parse one `step` block of a flow.
fn parse_flow_step(
    text: &str,
    block: &hcl::edit::structure::Block,
) -> Result<FlowStep, FlowParseError> {
    let line = block_line(text, block);
    let label = flow_step_label(block).map_err(flow_error_at(line))?;
    let body: hcl::Body = block.body.clone().into();
    let attrs: RawFlowStepAttrs =
        view_attrs(&body, "failed to deserialize step attributes").map_err(flow_error_at(line))?;

    let zoom = match attrs.zoom {
        None => None,
        Some(value) => Some(FlowZoom::new(value).ok_or_else(|| {
            flow_error(
                format!(
                    "step {label:?} has zoom {value}; it must be between {} and {}",
                    FlowZoom::MIN,
                    FlowZoom::MAX
                ),
                line,
            )
        })?),
    };

    let mut highlight: Option<FlowHighlight> = None;
    for child in block.body.blocks() {
        let child_line = block_line(text, child);
        match child.ident.as_str() {
            "highlight" => {
                if highlight.is_some() {
                    return Err(flow_error(
                        format!("step {label:?} has more than one highlight block"),
                        child_line,
                    ));
                }
                highlight = Some(parse_flow_highlight(text, child)?);
            }
            other => {
                return Err(flow_error(
                    format!("unexpected block type '{other}' inside step `{label}`"),
                    child_line,
                ));
            }
        }
    }

    Ok(FlowStep {
        label,
        full_name: attrs.full_name.unwrap_or_default(),
        view: attrs.view.unwrap_or_default(),
        description: markdown_description(block, attrs.description).unwrap_or_default(),
        highlight,
        zoom,
        line,
    })
}

/// Parse the `highlight` block of a flow step.
fn parse_flow_highlight(
    text: &str,
    block: &hcl::edit::structure::Block,
) -> Result<FlowHighlight, FlowParseError> {
    let line = block_line(text, block);
    if !block.labels.is_empty() {
        return Err(flow_error(
            "highlight block does not take a label".to_owned(),
            line,
        ));
    }
    if let Some(child) = block.body.blocks().next() {
        return Err(flow_error(
            format!(
                "unexpected block type '{}' inside highlight",
                child.ident.as_str()
            ),
            block_line(text, child),
        ));
    }

    let body: hcl::Body = block.body.clone().into();
    let attrs: RawFlowHighlightAttrs =
        view_attrs(&body, "failed to deserialize highlight attributes")
            .map_err(flow_error_at(line))?;
    Ok(FlowHighlight {
        instances: attrs.instances.unwrap_or_default(),
        connections: attrs.connections.unwrap_or_default(),
        line,
    })
}

// ── Shared formatting helpers ─────────────────────────────────────────────────

fn escape_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len().saturating_add(2));
    out.push('"');
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            _ => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Returns the entries sorted, for canonical list output.
fn sorted_strings(items: &[String]) -> Vec<String> {
    let mut sorted = items.to_vec();
    sorted.sort();
    sorted
}

fn format_string_list(items: &[String]) -> String {
    let escaped: Vec<String> = items.iter().map(|s| escape_string(s)).collect();
    format!("[{}]", escaped.join(", "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{CompileResult, Source, compile};
    use std::fs;
    use std::path::Path;
    use walkdir::WalkDir;

    fn compile_dir(dir: &Path) -> CompileResult {
        let mut sources: Vec<Source> = WalkDir::new(dir)
            .into_iter()
            .filter_map(std::result::Result::ok)
            .filter(|entry| {
                entry.file_type().is_file()
                    && entry.path().extension().is_some_and(|ext| ext == "hcl")
                    && !entry
                        .path()
                        .strip_prefix(dir)
                        .is_ok_and(|path| crate::is_flow_source(&path.to_string_lossy()))
            })
            .map(|entry| Source {
                filename: entry.path().to_string_lossy().into_owned(),
                content: fs::read_to_string(entry.path()).expect("should read test HCL"),
            })
            .collect();
        sources.sort_by(|left, right| left.filename.cmp(&right.filename));
        compile(&sources)
    }

    #[test]
    fn test_minimal_system_roundtrip() {
        let hcl = r#"project {
  name    = "mini"
  version = "1.0.0"
}

protocol "proto" {
  full_name = "A protocol"

  message "m1" {
    full_name = "Message 1"

    field "f1" {
      type        = "uint32"
      full_name = "Field 1"
    }
  }
}

component "comp-a" {
  leaf = true

  port "p1" {
    full_name = "Port 1"
    protocol    = "proto"
    role        = "provider"
  }
}

component "comp-b" {
  leaf = true

  port "p2" {
    protocol    = "proto"
    role        = "consumer"
  }
}

system "demo" {
  full_name = "A demo system"
  tags        = ["demo"]

  instance "comp-a" {
    source = "comp-a"
  }

  instance "comp-b" {
    source = "comp-b"
  }

  connection "c1" {
    full_name = "Link"
    from        = "comp-a/p1"
    to          = "comp-b/p2"
  }
}
"#;

        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model should resolve");

        let serialized1 = serialize_model(&model1);

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(res2.diagnostics.iter().all(|d| !d.is_error()));
        let model2 = res2.model.expect("model should resolve second time");

        let serialized2 = serialize_model(&model2);

        assert_eq!(serialized1, serialized2, "serialization must be idempotent");
    }

    #[test]
    fn project_full_name_and_description_roundtrip() {
        let hcl = r#"project {
  name        = "demo"
  full_name   = "Demo \"Project\""
  description = "Shows how a project describes itself"
}

system "main" {}
"#;
        let res = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res.diagnostics.iter().all(|d| !d.is_error()),
            "{:?}",
            res.diagnostics
        );
        let model = res.model.expect("model should resolve");
        assert_eq!(model.project.full_name.as_deref(), Some("Demo \"Project\""));
        assert_eq!(
            model.project.description.as_deref(),
            Some("Shows how a project describes itself")
        );

        let serialized = serialize_model(&model);
        let again = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized,
        }])
        .model
        .expect("serialized model should resolve");
        assert_eq!(again.project.full_name, model.project.full_name);
        assert_eq!(again.project.description, model.project.description);
    }

    #[test]
    fn test_deep_hierarchy_and_escaping_roundtrip() {
        let hcl = r#"project {
  name    = "deep-system \"quotes\" and \\ slashes"
  version = "2.1.0"
  authors = ["Alice \"The Architect\"", "Bob"]
}

protocol "pcie" {
  full_name = "PCIe protocol"

  message "telemetry" {
    full_name = "Diagnostics & status"
    level       = 3

    field "err_count" {
      type        = "uint32"
      full_name = "Error count"
      required    = true
    }

    field "temperature" {
      type        = "float32"
      full_name = "Die temperature"
      unit        = "degC"
    }
  }
}

system "root-sys" {
  full_name = "A \"complex\" system with\nmultiple lines"
  tags        = ["tag-a", "tag-b"]

  component "sub-system" {
    full_name = "Intermediate subsystem"
    level       = 2

    component "leaf-node" {
      full_name = "Deep leaf"
      tags        = ["hw"]
      leaf        = true

      port "data-port" {
        full_name = "High-speed serial"
        protocol    = "pcie"
        role        = "peer"
        tags        = ["bus"]
      }
    }

    component "peer-node" {
      leaf        = true

      port "data-port" {
        protocol    = "pcie"
        role        = "peer"
      }
    }

    connection "pcie-link" {
      full_name  = "Internal PCIe bus"
      from         = "leaf-node/data-port"
      to           = "peer-node/data-port"
    }
  }
}
"#;

        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model1 should resolve");

        let serialized1 = serialize_model(&model1);

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res2: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("model2 should resolve");

        let serialized2 = serialize_model(&model2);
        assert_eq!(
            serialized1, serialized2,
            "deep hierarchy must be idempotent"
        );
    }

    #[test]
    fn test_protocol_and_port_attributes_roundtrip() {
        let hcl = r#"protocol "telemetry" {
  full_name = "Telemetry streaming protocol"
  tags        = ["data", "telemetry"]
  roles       = ["provider", "consumer"]

  message "status" {
    full_name = "System status packet"

    field "battery_mv" {
      type        = "uint32"
      full_name = "Battery millivolts"
      unit        = "mV"
    }

    field "uptime_sec" {
      type        = "uint64"
      full_name = "Uptime in seconds"
      unit        = "s"
      required    = true
    }
  }
}

system "monitored-device" {
  component "hub" {
    leaf        = true

    port "telem-in" {
      full_name = "Telemetry input"
      protocol    = "telemetry"
      role        = "consumer"
      external    = true
    }

    port "debug-port" {
      role        = "peer"
      external    = true
      required    = false
    }
  }
}
"#;

        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model1 should resolve");

        let serialized1 = serialize_model(&model1);

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res2: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("model2 should resolve");

        let serialized2 = serialize_model(&model2);
        assert_eq!(
            serialized1, serialized2,
            "protocol and port attributes serialization must be idempotent"
        );
    }

    /// Compile `hcl` and serialize it, failing the test on any error.
    fn canonical(hcl: &str) -> String {
        let res = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res.diagnostics.iter().all(|d| !d.is_error()),
            "errors: {:?}",
            res.diagnostics
        );
        serialize_model(&res.model.expect("model should resolve"))
    }

    const REALIZATION_SRC: &str = r#"protocol "fund-transfer" {}

protocol "http" {
  leaf         = false
  encapsulates = ["tls", "fund-transfer"]
}

protocol "ip" {
  leaf = true
}

component "bank" {
  leaf = true

  port "payment" {
    protocol = "fund-transfer"
  }
  port "http" {
    protocol = "http"
  }
  port "ip" {
    protocol = "ip"
  }
}

system "banking" {
  instance "bank-a" {
    source = "bank"
  }
  instance "bank-b" {
    source = "bank"
  }

  connection "fund-transfer" {
    from        = "bank-a/payment"
    to          = "bank-b/payment"
    realized_by = ["ip-packet", "http-request"]
  }
  connection "http-request" {
    from = "bank-a/http"
    to   = "bank-b/http"
  }
  connection "ip-packet" {
    from = "bank-a/ip"
    to   = "bank-b/ip"
  }
}
"#;

    #[test]
    fn test_protocol_leaf_and_encapsulates_serialized_sorted() {
        let out = canonical(REALIZATION_SRC);

        // `leaf = false` is the default and is omitted, `leaf = true` is kept.
        assert!(
            !out.contains("leaf        = false"),
            "default leaf must be omitted:\n{out}"
        );
        assert!(
            out.contains("protocol \"ip\" {\n  leaf        = true\n}"),
            "leaf = true must be emitted:\n{out}"
        );
        // Entries are sorted.
        assert!(
            out.contains("  encapsulates = [\"fund-transfer\", \"tls\"]"),
            "encapsulates must be emitted sorted:\n{out}"
        );
    }

    #[test]
    fn test_connection_realized_by_serialized_sorted() {
        let out = canonical(REALIZATION_SRC);
        assert!(
            out.contains("realized_by  = [\"http-request\", \"ip-packet\"]"),
            "realized_by must be emitted sorted:\n{out}"
        );
        assert_eq!(
            out.matches("realized_by").count(),
            1,
            "only the connection that declares it emits it:\n{out}"
        );
    }

    #[test]
    fn test_realization_attributes_roundtrip_idempotent() {
        let once = canonical(REALIZATION_SRC);
        let twice = canonical(&once);
        assert_eq!(once, twice, "serialization must be idempotent");
    }

    #[test]
    fn test_realized_by_keeps_non_sibling_entries_verbatim() {
        let src = r#"component "stack" {
  leaf = true

  port "p" {}
}

system "s" {
  instance "n" {
    source = "stack"
  }
  instance "m" {
    source = "stack"
  }

  connection "top" {
    from        = "n/p"
    to          = "m/p"
    realized_by = ["/s/low", "./low2", "low3"]
  }
  connection "low" {
    from = "n/p"
    to   = "m/p"
  }
  connection "low2" {
    from = "n/p"
    to   = "m/p"
  }
  connection "low3" {
    from = "n/p"
    to   = "m/p"
  }
}
"#;
        let out = canonical(src);
        assert!(
            out.contains("realized_by  = [\"./low2\", \"/s/low\", \"low3\"]"),
            "raw entries must be kept and sorted:\n{out}"
        );
        assert_eq!(out, canonical(&out));
    }

    #[test]
    fn test_realized_by_inside_component_roundtrip() {
        let src = r#"component "part" {
  leaf = true

  port "p" {}
}

component "stack" {
  port "p" {}

  instance "a" {
    source = "part"
  }
  instance "b" {
    source = "part"
  }

  connection "top" {
    from        = "a/p"
    to          = "b/p"
    realized_by = ["low"]
  }
  connection "low" {
    from = "a/p"
    to   = "b/p"
  }
}

system "s" {
  instance "n" {
    source = "stack"
  }
}
"#;
        let once = canonical(src);
        assert!(
            once.contains("realized_by  = [\"low\"]"),
            "realized_by lost:\n{once}"
        );
        assert_eq!(once, canonical(&once));
    }

    #[test]
    fn test_canonical_output_without_new_attributes_has_none() {
        let src = r#"protocol "p" {}

component "c" {
  leaf = true

  port "x" {
    protocol = "p"
  }
}

system "s" {
  instance "a" {
    source = "c"
  }
  instance "b" {
    source = "c"
  }

  connection "link" {
    from = "a/x"
    to   = "b/x"
  }
}
"#;
        let out = canonical(src);
        assert!(!out.contains("encapsulates"), "{out}");
        assert!(!out.contains("realized_by"), "{out}");
        // Component `leaf = true` is allowed, but the protocol must stay bare.
        assert!(out.starts_with("protocol \"p\" {\n}\n"), "{out}");
    }

    #[test]
    fn test_component_visual_attributes_roundtrip() {
        let src = r#"component "danger" {
    color  = "red"
    border = "dashed"
    font   = "bold"
}
system "style-demo" {
  instance "danger" {
    source = "danger"
  }
}
"#;

        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: src.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model1 should resolve");
        let serialized1 = serialize_model(&model1);

        // The visual attributes survive serialization.
        assert!(serialized1.contains("color       = \"red\""));
        assert!(serialized1.contains("border      = \"dashed\""));
        assert!(serialized1.contains("font        = \"bold\""));

        // The plain component omits them entirely (defaults).
        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res2: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("model2 should resolve");
        let serialized2 = serialize_model(&model2);
        assert_eq!(
            serialized1, serialized2,
            "visual attribute serialization must be idempotent"
        );
    }

    #[test]
    fn test_delegation_connection_roundtrip() {
        // A delegation edge (`./api`) must round-trip as written and stay
        // idempotent: the self endpoint re-resolves to the owner's own port.
        let hcl = r#"component "reverse-proxy" {
  leaf = true
  port "http" {
    protocol = "rest"
    role = "provider"
    external = true
  }
}
component "weather-service" {
  port "api" {
    external = true
  }
  instance "proxy" {
    source = "reverse-proxy"
  }
  connection "api-delegation" {
    from = "./api"
    to   = "proxy/http"
  }
}
"#;
        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model1 should resolve");
        let serialized1 = serialize_model(&model1);
        assert!(
            serialized1.contains("from         = \"./api\""),
            "self endpoint must round-trip as ./api, got:\n{serialized1}"
        );
        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "errors recompiling serialized delegation model: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("model2 should resolve");
        let serialized2 = serialize_model(&model2);
        assert_eq!(
            serialized1, serialized2,
            "delegation serialization must be idempotent"
        );
    }

    #[test]
    fn test_nested_connection_roundtrip() {
        // A connection at the system level referencing a deeply-nested
        // component (cm/agc/rcs-commands) must round-trip. Regression test for
        // the serializer emitting endpoint labels without their full scope
        // path, which broke resolution on re-parse (E011).
        let hcl = r#"component "agc" {
  port "rcs-commands" {
    role = "provider"
  }
}
component "rcs-quads" {
  port "driver-signals" {
    role = "consumer"
  }
}
component "cm" {
  instance "agc" {
    source = "agc"
  }
}
component "sm" {
  instance "rcs-quads" {
    source = "rcs-quads"
  }
}
system "apollo" {
  instance "cm" {
    source = "cm"
  }
  instance "sm" {
    source = "sm"
  }

  connection "cm-agc-to-sm-rcs" {
    from = "cm/agc/rcs-commands"
    to   = "sm/rcs-quads/driver-signals"
  }
}
"#;

        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors in res1: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("model1 should resolve");
        let serialized1 = serialize_model(&model1);

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized1.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "errors recompiling serialized nested-connection model: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("model2 should resolve");
        let serialized2 = serialize_model(&model2);
        assert_eq!(
            serialized1, serialized2,
            "nested-connection serialization must be idempotent"
        );
    }

    #[test]
    fn test_examples_idempotent_roundtrip() {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let workspace_dir = manifest_dir
            .parent()
            .and_then(|p| p.parent())
            .expect("should find workspace root");
        let examples_dir = workspace_dir.join("examples");

        for example_name in [
            "drone",
            "software-house",
            "web-app",
            "homelab",
            "apollo-11",
            "weather-service",
        ] {
            let example_path = examples_dir.join(example_name);
            if !example_path.exists() {
                continue;
            }

            let initial_result = compile_dir(&example_path);
            let model0 = initial_result
                .model
                .unwrap_or_else(|| panic!("failed to compile example {example_name}"));

            let serialized1 = serialize_model(&model0);

            let result1 = compile(&[Source {
                filename: "main.hcl".to_string(),
                content: serialized1.clone(),
            }]);
            assert!(
                result1.diagnostics.iter().all(|d| !d.is_error()),
                "errors compiling serialized {} model: {:?}",
                example_name,
                result1.diagnostics
            );
            let model1 = result1.model.expect("recompiled model should be available");

            let serialized2 = serialize_model(&model1);

            assert_eq!(
                serialized1, serialized2,
                "idempotency failed for example {example_name}"
            );
        }
    }

    #[test]
    fn test_views_roundtrip_with_nodes() {
        let hcl = r#"view "overview" {
  full_name = "Full overview"
  tags        = ["arch", "top"]
  system      = "quadcopter"

  filter {
    include_tags  = ["core"]
    exclude_tags  = ["debug"]
    max_level     = 2
    components    = ["fc", "esc"]
    show_messages = true
  }

  node "battery" {
    x          = 100
    y          = 250
    width      = 140
    height     = 90
    text_align = "center"
  }

  node "fc/mcu" {
    x          = 320.5
    y          = 150
    width      = 160
    height     = 100
    text_align = "top-left"
  }
}
"#;

        let parsed1 = parse_views(hcl).expect("should parse views HCL");
        assert_eq!(parsed1.len(), 1);
        let serialized1 = serialize_views(&parsed1);
        assert_eq!(serialized1, hcl);

        let parsed2 = parse_views(&serialized1).expect("should parse serialized views");
        assert_eq!(parsed1, parsed2);
    }

    #[test]
    fn node_font_size_round_trips_through_views_hcl() {
        let hcl = r#"view "overview" {
  system      = "s"

  node "battery" {
    x          = 100
    y          = 250
    text_align = "center"
    font_size  = "xl"
  }

  node "esc" {
    x          = 300
    y          = 250
    font_size  = "small"
  }

  node "fc" {
    x          = 500
    y          = 250
  }
}
"#;

        let parsed = parse_views(hcl).expect("should parse views HCL with font sizes");
        let sizes: Vec<_> = parsed[0].nodes.iter().map(|n| n.font_size).collect();
        assert_eq!(sizes, vec![Some(FontSize::Xl), Some(FontSize::Small), None]);
        assert_eq!(serialize_views(&parsed), hcl);
    }

    #[test]
    fn every_font_size_parses_from_its_hcl_name() {
        for (name, size) in [
            ("small", FontSize::Small),
            ("medium", FontSize::Medium),
            ("large", FontSize::Large),
            ("xl", FontSize::Xl),
        ] {
            let hcl = format!(
                "view \"v\" {{\n  system = \"s\"\n  node \"a\" {{\n    x = 0\n    y = 0\n    font_size = \"{name}\"\n  }}\n}}\n"
            );
            let parsed = parse_views(&hcl).expect("known font size should parse");
            assert_eq!(parsed[0].nodes[0].font_size, Some(size));
        }
    }

    #[test]
    fn unknown_font_size_is_rejected() {
        let hcl = r#"view "v" {
  system = "s"
  node "a" {
    x         = 0
    y         = 0
    font_size = "huge"
  }
}
"#;
        let err = parse_views(hcl).expect_err("unknown font size should fail");
        let message = format!("{err:#}");
        assert!(message.contains("unknown font_size \"huge\""), "{message}");
        assert!(message.contains("small, medium, large, xl"), "{message}");
    }

    #[test]
    fn port_layout_round_trips_through_views_hcl() {
        let hcl = r#"view "overview" {
  system      = "s"

  node "fc" {
    x          = 100
    y          = 200

    port "in" {
      side   = "left"
      offset = 0.25
    }

    port "out" {
      side   = "right"
      offset = 0.75
    }
  }
}
"#;

        let parsed1 = parse_views(hcl).expect("should parse views HCL with ports");
        assert_eq!(parsed1.len(), 1);
        let node = &parsed1[0].nodes[0];
        assert_eq!(node.component, "fc");
        assert_eq!(node.ports.len(), 2);
        assert_eq!(node.ports[0].port, "in");
        assert_eq!(node.ports[0].side, Some(crate::model::ConnectionSide::Left));
        assert!((node.ports[0].offset - 0.25).abs() < f64::EPSILON);
        let serialized1 = serialize_views(&parsed1);
        assert_eq!(serialized1, hcl);

        let parsed2 = parse_views(&serialized1).expect("should parse serialized views");
        assert_eq!(parsed1, parsed2);
    }

    #[test]
    fn port_visibility_round_trips_through_views_hcl() {
        let hcl = r#"view "overview" {
  system      = "s"

  node "fc" {
    x          = 100
    y          = 200

    port "debug" {
      visible = true
    }

    port "out" {
      side    = "right"
      offset  = 0.75
      visible = true
    }
  }
}
"#;

        let parsed1 = parse_views(hcl).expect("should parse views HCL with visible ports");
        let node = &parsed1[0].nodes[0];
        assert_eq!(node.ports.len(), 2);
        assert_eq!(node.ports[0].port, "debug");
        assert_eq!(node.ports[0].side, None);
        assert!(node.ports[0].visible);
        assert_eq!(
            node.ports[1].side,
            Some(crate::model::ConnectionSide::Right)
        );
        assert!(node.ports[1].visible);
        let serialized1 = serialize_views(&parsed1);
        assert_eq!(serialized1, hcl);
        assert_eq!(parse_views(&serialized1).expect("reparse"), parsed1);
    }

    #[test]
    fn port_block_without_side_or_visibility_is_dropped() {
        let hcl = r#"view "main" {
  system = "s"
  node "a" {
    x = 1
    y = 2
    port "p" {
      visible = false
    }
  }
}"#;
        let parsed = parse_views(hcl).expect("should parse");
        assert_eq!(parsed[0].nodes[0].ports, vec![]);
    }

    #[test]
    fn port_layout_with_unknown_side_is_skipped() {
        let hcl = r#"view "main" {
  system = "s"
  node "a" {
    x = 1
    y = 2
    port "p" {
      side   = "diagonal"
      offset = 0.5
    }
  }
}"#;
        let parsed = parse_views(hcl).expect("unknown port side should not fail");
        assert_eq!(parsed.len(), 1);
        assert!(
            parsed[0].nodes[0].ports.is_empty(),
            "{:?}",
            parsed[0].nodes[0].ports
        );
    }

    #[test]
    fn port_layout_offset_is_clamped_to_unit_range() {
        let hcl = r#"view "main" {
  system = "s"
  node "a" {
    x = 1
    y = 2
    port "p" {
      side   = "top"
      offset = 5
    }
  }
}"#;
        let parsed = parse_views(hcl).expect("should parse");
        assert!((parsed[0].nodes[0].ports[0].offset - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn test_example_views_roundtrip() {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let workspace_dir = manifest_dir
            .parent()
            .and_then(|p| p.parent())
            .expect("should find workspace root");
        let examples_dir = workspace_dir.join("examples");

        for example_name in [
            "drone",
            "software-house",
            "web-app",
            "homelab",
            "weather-service",
        ] {
            let views_dir = examples_dir.join(example_name).join("views");
            if !views_dir.exists() {
                continue;
            }
            let mut view_paths: Vec<std::path::PathBuf> = fs::read_dir(&views_dir)
                .expect("should read views dir")
                .filter_map(std::result::Result::ok)
                .map(|entry| entry.path())
                .filter(|path| path.extension().is_some_and(|ext| ext == "hcl"))
                .collect();
            view_paths.sort();

            for view_path in view_paths {
                let content = fs::read_to_string(&view_path).expect("should read view");
                let parsed1 = parse_views(&content)
                    .unwrap_or_else(|e| panic!("failed parsing {}: {e}", view_path.display()));
                let serialized1 = serialize_views(&parsed1);
                let parsed2 = parse_views(&serialized1).unwrap_or_else(|e| {
                    panic!("failed parsing re-serialized {}: {e}", view_path.display())
                });
                assert_eq!(
                    parsed1,
                    parsed2,
                    "views mismatch for {}",
                    view_path.display()
                );
                let serialized2 = serialize_views(&parsed2);
                assert_eq!(
                    serialized1,
                    serialized2,
                    "views serialization idempotency failed for {}",
                    view_path.display()
                );
            }
        }
    }

    #[test]
    fn test_flat_serialization_multi_system_reuse() {
        // A component reused across two systems must serialize as standalone
        // top-level definitions with `source` references, never inlined.
        let hcl = r#"
component "engine" {
    full_name = "shared engine"
    leaf = true
}
system "airborne" {
    instance "plane" {
        source = "engine"
    }
}
system "hangar" {
    instance "plane" {
        source = "engine"
    }
}
"#;
        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("should resolve");
        let serialized = serialize_model(&model1);

        // The shared definition is emitted once under its own label, not the
        // instance paths.
        assert!(
            serialized.contains("component \"engine\" {"),
            "{serialized}"
        );
        assert!(
            !serialized.contains("component \"airborne/plane\" {"),
            "definition wrongly keyed by instance path:\n{serialized}"
        );
        // Systems reference their children via instance blocks pointing at the
        // shared definition.
        assert!(
            serialized.contains("instance \"plane\" { source = \"engine\" }"),
            "{serialized}"
        );

        // Round-trip: recompiling the flat output yields the same systems.
        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized,
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "recompile errors: {:?}",
            res2.diagnostics
        );
        // No orphan top-level components: every emitted definition is
        // referenced by a source somewhere.
        assert!(
            res2.diagnostics.iter().all(|d| d.code.code != "W012"),
            "unexpected W012: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("should re-resolve");
        assert_eq!(model2.systems.len(), 2);
        assert_eq!(model2.systems[0].components.len(), 1);
        assert_eq!(model2.systems[1].components.len(), 1);
    }

    #[test]
    fn test_definition_label_preserved_across_instantiation() {
        // A component defined once and instantiated under a system must keep
        // its *definition* label (`satellite`), not be renamed to the instance
        // path (`main/satellite`).
        let hcl = r#"
component "satellite" {
    full_name = "a satellite"
    leaf = true
}
system "main" {
    instance "satellite" {
        source = "satellite"
    }
}
"#;
        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors: {:?}",
            res1.diagnostics
        );
        let serialized = serialize_model(&res1.model.expect("should resolve"));

        // The definition must be emitted under its own label, not the instance
        // path. The instance under `main` must reference it via source.
        assert!(
            serialized.contains("component \"satellite\" {"),
            "definition renamed to instance path:\n{serialized}"
        );
        assert!(
            serialized.contains("instance \"satellite\" { source = \"satellite\" }"),
            "instance should source the definition:\n{serialized}"
        );
        // The definition must not be keyed by the instantiation path.
        assert!(
            !serialized.contains("component \"main/satellite\" {"),
            "definition wrongly keyed by instance path:\n{serialized}"
        );

        // Round-trip must be stable: idempotent serialization keeps the
        // definition label.
        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "recompile errors: {:?}",
            res2.diagnostics
        );
        let serialized2 = serialize_model(&res2.model.expect("should re-resolve"));
        assert_eq!(serialized, serialized2, "serialization must be idempotent");
    }

    #[test]
    fn test_flat_serialization_redundant_siblings() {
        // Redundant avionics: two instances of the same definition under one
        // parent must each serialize as their own standalone definition keyed
        // by path, and round-trip without inlining.
        let hcl = r#"
component "avionics" {
    full_name = "shared avionics"
    leaf = true
}
system "plane" {
    instance "left-avionics" {
        source = "avionics"
    }
    instance "right-avionics" {
        source = "avionics"
    }
}
"#;
        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "errors: {:?}",
            res1.diagnostics
        );
        let model1 = res1.model.expect("should resolve");
        let serialized = serialize_model(&model1);

        // The shared definition is emitted once under its own label, and both
        // instances reference it via source.
        assert!(
            serialized.contains("component \"avionics\" {"),
            "{serialized}"
        );
        assert!(
            !serialized.contains("component \"plane/left-avionics\" {"),
            "definition wrongly keyed by instance path:\n{serialized}"
        );
        assert!(
            serialized.contains("instance \"left-avionics\" { source = \"avionics\" }"),
            "left instance should source the shared definition:\n{serialized}"
        );
        assert!(
            serialized.contains("instance \"right-avionics\" { source = \"avionics\" }"),
            "right instance should source the shared definition:\n{serialized}"
        );

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized,
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "recompile errors: {:?}",
            res2.diagnostics
        );
        let model2 = res2.model.expect("should re-resolve");
        assert_eq!(model2.systems[0].components.len(), 2);
    }

    #[test]
    fn test_connection_from_child_to_sibling_and_sibling_child() {
        // Regression: a connection from a child component (radio inside
        // satellite) to a sibling top-level component (ground-station), plus a
        // connection from radio to obc (both children of satellite), must
        // round-trip without E002 (undefined component).
        let hcl = r#"
component "radio" {
    leaf = true

    port "sig" {}
}
component "obc" {
    leaf = true

    port "sig" {}
}
component "ground-station" {
    leaf = true

    port "sig" {}
}
component "satellite" {
    instance "radio" { source = "radio" }
    instance "obc" { source = "obc" }
}
system "main" {
    instance "satellite" { source = "satellite" }
    instance "ground-station" { source = "ground-station" }

    connection "radio-ground-station" {
        from = "satellite/radio/sig"
        to   = "ground-station/sig"
    }
    connection "radio-obc" {
        from = "satellite/radio/sig"
        to   = "satellite/obc/sig"
    }
}
"#;
        let res1 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: hcl.to_string(),
        }]);
        assert!(
            res1.diagnostics.iter().all(|d| !d.is_error()),
            "initial errors: {:?}",
            res1.diagnostics
        );
        let serialized = serialize_model(&res1.model.expect("should resolve"));

        let res2 = compile(&[Source {
            filename: "main.hcl".to_string(),
            content: serialized.clone(),
        }]);
        assert!(
            res2.diagnostics.iter().all(|d| !d.is_error()),
            "recompile errors: {:?}\nserialized:\n{serialized}",
            res2.diagnostics
        );
    }

    #[test]
    fn annotations_round_trip_through_views_hcl() {
        let hcl = r#"view "overview" {
  system = "s"
  annotation {
    x    = 12.5
    y    = -3
    text = "First line\nSecond line"
  }
  annotation {
    x    = 0
    y    = 100
    text = "Standalone note"
    scale = 1.5
  }
}
"#;
        let views = parse_views(hcl).expect("parse annotations");
        assert_eq!(views.len(), 1);
        let view = &views[0];
        assert_eq!(view.annotations.len(), 2, "two annotations expected");
        assert!(
            (view.annotations[0].x - 12.5).abs() < 1e-9,
            "x={}",
            view.annotations[0].x
        );
        assert!(
            (view.annotations[0].y + 3.0).abs() < 1e-9,
            "y={}",
            view.annotations[0].y
        );
        assert_eq!(view.annotations[0].text, "First line\nSecond line");
        // Default scale (absent in HCL) is 1.0 (100%); explicit scale parses.
        assert!(
            (view.annotations[0].scale - 1.0).abs() < 1e-9,
            "default scale should be 1.0, got {}",
            view.annotations[0].scale
        );
        assert!(
            (view.annotations[1].scale - 1.5).abs() < 1e-9,
            "explicit scale should parse, got {}",
            view.annotations[1].scale
        );
        assert_eq!(view.annotations[1].text, "Standalone note");

        // Serialize back and re-parse: idempotent round trip, sorted by text,
        // and the default scale is not emitted (canonical stability).
        let serialized = serialize_views(&views);
        assert!(
            serialized.contains("scale = 1.5"),
            "non-default scale emitted: {serialized}"
        );
        let reparsed = parse_views(&serialized).expect("reparse");
        assert_eq!(reparsed, views, "annotation round trip must be stable");
        assert!(serialized.contains("annotation {"));
    }

    #[test]
    fn unknown_attr_on_view_is_error() {
        let hcl = r#"view "main" { system = "s" descripton = "typo" }"#;
        let err = parse_views(hcl).expect_err("unknown view attr should fail");
        let full = format!("{err:#}");
        assert!(
            full.contains("descripton"),
            "should name unknown key, got: {full}"
        );
    }

    #[test]
    fn unknown_attr_on_view_node_is_error() {
        let hcl = r#"view "main" { system = "s" node "a" { x = 1 typo = 2 } }"#;
        let err = parse_views(hcl).expect_err("unknown node attr should fail");
        let full = format!("{err:#}");
        assert!(full.contains("typo"), "got: {full}");
    }

    #[test]
    fn hidden_connection_round_trips_through_views_hcl() {
        let hcl = r#"view "overview" {
  system = "s"

  connection "fc-to-prop" {
    hidden = true
  }
}
"#;
        let views = parse_views(hcl).expect("parse hidden connection");
        assert_eq!(views.len(), 1);
        assert_eq!(views[0].connections.len(), 1);
        assert_eq!(views[0].connections[0].connection, "fc-to-prop");
        assert!(
            views[0].connections[0].hidden,
            "hidden should parse as true"
        );
        let serialized = serialize_views(&views);
        assert!(
            serialized.contains("hidden = true"),
            "hidden=true emitted: {serialized}"
        );
        let reparsed = parse_views(&serialized).expect("reparse");
        assert_eq!(reparsed, views, "hidden round trip must be stable");
    }

    #[test]
    fn hidden_false_is_omitted_from_canonical_hcl() {
        let views = vec![ViewDefinition {
            label: "overview".to_owned(),
            full_name: String::new(),
            tags: vec![],
            system: "s".to_owned(),
            filter: ViewFilterDefinition::default(),
            nodes: vec![],
            connections: vec![ConnectionLayout {
                connection: "fc-to-prop".to_owned(),
                hidden: false,
            }],
            annotations: vec![],
            line: SourceLine::default(),
        }];
        let serialized = serialize_views(&views);
        assert!(
            !serialized.contains("hidden"),
            "hidden=false omitted: {serialized}"
        );
        let reparsed = parse_views(&serialized).expect("reparse");
        assert_eq!(reparsed, views, "hidden=false round trip must be stable");
    }
}
