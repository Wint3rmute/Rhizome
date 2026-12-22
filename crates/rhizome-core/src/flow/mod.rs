//! Flow files (`flows/*.hcl`, proposal 0008): parsing them ([`parse_flow`]),
//! writing them ([`format_flow`]), the names their steps hold ([`refs`]) and
//! their diagnostics ([`validate`]).

mod format;
pub mod refs;
pub mod validate;

pub use format::format_flow;

use hcl::edit::Span as _;
use serde::Deserialize;

use crate::hcl_util::{block_attrs, block_label, block_line};
use crate::model::{FlowDefinition, FlowHighlight, FlowStep, FlowZoom, SourceLine};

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
        block_attrs(&body, "failed to deserialize flow attributes").map_err(flow_error_at(line))?;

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
        block_attrs(&body, "failed to deserialize step attributes").map_err(flow_error_at(line))?;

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
        block_attrs(&body, "failed to deserialize highlight attributes")
            .map_err(flow_error_at(line))?;
    Ok(FlowHighlight {
        instances: attrs.instances.unwrap_or_default(),
        connections: attrs.connections.unwrap_or_default(),
        line,
    })
}
