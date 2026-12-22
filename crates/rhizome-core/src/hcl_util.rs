//! What the view and Flow parsers and writers share: reading a block's
//! attributes and line, and quoting a string.

use anyhow::Context as _;
use hcl::edit::Span as _;

use crate::model::SourceLine;

/// Deserialize attribute-only fields from a block body, stripping child
/// blocks so `deny_unknown_fields` only rejects unknown attributes.
pub(crate) fn block_attrs<T: for<'de> serde::Deserialize<'de>>(
    body: &hcl::Body,
    ctx: &str,
) -> anyhow::Result<T> {
    let filtered: hcl::Body = body.attributes().cloned().collect::<Vec<_>>().into();
    hcl::from_body(filtered).context(ctx.to_owned())
}

/// The 1-based line of `block`'s identifier in `text`.
pub(crate) fn block_line(text: &str, block: &hcl::edit::structure::Block) -> SourceLine {
    let line = block.ident.span().and_then(|span| {
        let newlines = text.get(..span.start)?.matches('\n').count();
        u32::try_from(newlines.saturating_add(1)).ok()
    });
    SourceLine(line)
}

pub(crate) fn escape_string(s: &str) -> String {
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

/// The first label of `block`, or an error naming the block type.
pub(crate) fn block_label(
    block: &hcl::edit::structure::Block,
    what: &str,
) -> anyhow::Result<String> {
    block
        .labels
        .first()
        .map(|l| l.as_str().to_owned())
        .ok_or_else(|| anyhow::anyhow!("{what} block is missing a label"))
}
