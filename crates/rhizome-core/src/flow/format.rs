//! The canonical text of a Flow file.

use std::fmt::Write as _;

use crate::hcl_util::escape_string;
use crate::model::{FlowDefinition, FlowHighlight, FlowStep};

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
    let view = step.view.is_some();
    if let Some(view) = &step.view {
        write_flow_attr(out, "    ", "view", &escape_flow_string(view));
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
