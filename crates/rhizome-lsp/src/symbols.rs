//! Document outline: every labeled block as a nesting [`lsp_types::DocumentSymbol`].
//!
//! Ranges are whole lines (v0, like diagnostics): a symbol spans from its
//! identifier line to its block's last line, and the selection is the
//! identifier line. Kinds are presentational only.

use hcl::edit::Span as _;
use hcl::edit::structure::Block;

/// 1-based line containing byte `offset` (`text.len()` clamps to the last line).
///
/// Offsets come from the HCL parser, so they sit on character boundaries;
/// anything else reads as the start of the text.
#[must_use]
pub(crate) fn offset_to_line(text: &str, offset: usize) -> u32 {
    let newlines = text
        .get(..offset.min(text.len()))
        .map_or(0, |prefix| prefix.matches('\n').count());
    u32::try_from(newlines.saturating_add(1)).unwrap_or(u32::MAX)
}

/// Presentational [`lsp_types::SymbolKind`] for a block type, if it belongs
/// in the outline.
#[must_use]
pub(crate) fn symbol_kind(ident: &str) -> Option<lsp_types::SymbolKind> {
    match ident {
        "system" => Some(lsp_types::SymbolKind::NAMESPACE),
        "component" => Some(lsp_types::SymbolKind::CLASS),
        "instance" | "node" => Some(lsp_types::SymbolKind::VARIABLE),
        "port" | "filter" => Some(lsp_types::SymbolKind::PROPERTY),
        "connection" => Some(lsp_types::SymbolKind::OBJECT),
        "protocol" => Some(lsp_types::SymbolKind::INTERFACE),
        "message" => Some(lsp_types::SymbolKind::STRUCT),
        "field" => Some(lsp_types::SymbolKind::FIELD),
        "view" => Some(lsp_types::SymbolKind::MODULE),
        _ => None,
    }
}

/// Outline of `text`: one symbol per labeled block, nested by block.
/// Unparseable text outlines to nothing.
#[must_use]
pub(crate) fn document_symbols(text: &str) -> Vec<lsp_types::DocumentSymbol> {
    let Ok(body) = hcl::edit::parser::parse_body(text) else {
        return Vec::new();
    };
    body.blocks()
        .filter_map(|block| block_symbol(text, block))
        .collect()
}

/// One block as a symbol, with known child blocks nested.
///
/// The `deprecated` field is required by the struct literal even though
/// `tags` replaces it, hence the scoped allow.
#[allow(deprecated)]
fn block_symbol(text: &str, block: &Block) -> Option<lsp_types::DocumentSymbol> {
    let ident = block.ident.as_str();
    let kind = symbol_kind(ident)?;
    let label = block
        .labels
        .first()
        .map(hcl::edit::structure::BlockLabel::as_str)?;
    let start = block.ident.span().map_or(0, |span| span.start);
    let end = block.span().map_or(start, |span| span.end);
    let start_line = offset_to_line(text, start);
    let end_line = offset_to_line(text, end).max(start_line);
    let children: Vec<lsp_types::DocumentSymbol> = block
        .body
        .blocks()
        .filter_map(|child| block_symbol(text, child))
        .collect();
    Some(lsp_types::DocumentSymbol {
        name: label.to_owned(),
        detail: Some(ident.to_owned()),
        kind,
        tags: None,
        deprecated: None,
        range: lsp_types::Range {
            start: lsp_types::Position {
                line: start_line.saturating_sub(1),
                character: 0,
            },
            end: lsp_types::Position {
                line: end_line.saturating_sub(1),
                character: line_len_utf16(text, end_line),
            },
        },
        selection_range: lsp_types::Range {
            start: lsp_types::Position {
                line: start_line.saturating_sub(1),
                character: 0,
            },
            end: lsp_types::Position {
                line: start_line.saturating_sub(1),
                character: line_len_utf16(text, start_line),
            },
        },
        children: (!children.is_empty()).then_some(children),
    })
}

/// Length of a 1-based line in LSP UTF-16 code units, or 0 when out of range.
fn line_len_utf16(text: &str, line_one_based: u32) -> u32 {
    let index = usize::try_from(line_one_based.saturating_sub(1)).unwrap_or(usize::MAX);
    text.lines().nth(index).map_or(0, crate::utf16_len)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MODEL: &str = "system \"s\" {\n  full_name = \"S\"\n  instance \"a\" {\n    source = \"def\"\n  }\n  connection \"link\" {\n    from = \"a/p\"\n    to = \"a/q\"\n  }\n}\ncomponent \"def\" {\n  full_name = \"D\"\n  leaf = true\n  port \"p\" {\n  }\n}\nprotocol \"proto\" {\n  message \"m\" {\n    field \"f\" {\n      type = \"string\"\n    }\n  }\n}\n";

    #[test]
    fn outlines_blocks_nested_by_body() {
        let symbols = document_symbols(MODEL);
        assert_eq!(symbols.len(), 3);
        let system = &symbols[0];
        assert_eq!(system.name, "s");
        assert_eq!(system.kind, lsp_types::SymbolKind::NAMESPACE);
        assert_eq!(system.range.start.line, 0);
        assert_eq!(system.range.end.line, 9);
        let children: Vec<&str> = system
            .children
            .as_deref()
            .unwrap_or(&[])
            .iter()
            .map(|child| child.name.as_str())
            .collect();
        assert_eq!(children, vec!["a", "link"]);
        assert_eq!(
            system.children.as_deref().unwrap_or(&[])[0].kind,
            lsp_types::SymbolKind::VARIABLE
        );
        let protocol = &symbols[2];
        assert_eq!(protocol.kind, lsp_types::SymbolKind::INTERFACE);
        let message = &protocol.children.as_deref().unwrap_or(&[])[0];
        assert_eq!(message.kind, lsp_types::SymbolKind::STRUCT);
        let field = &message.children.as_deref().unwrap_or(&[])[0];
        assert_eq!(field.name, "f");
        assert_eq!(field.kind, lsp_types::SymbolKind::FIELD);
    }

    #[test]
    fn selection_is_the_identifier_line() {
        let symbols = document_symbols(MODEL);
        let component = &symbols[1];
        assert_eq!(component.name, "def");
        assert_eq!(component.selection_range.start.line, 10);
        assert_eq!(component.selection_range.end.line, 10);
        assert!(component.selection_range.end.character > 0);
    }

    #[test]
    fn views_outline_too() {
        let symbols =
            document_symbols("view \"main\" {\n  system = \"s\"\n  node \"s/a\" {\n  }\n}\n");
        assert_eq!(symbols.len(), 1);
        assert_eq!(symbols[0].kind, lsp_types::SymbolKind::MODULE);
        assert_eq!(symbols[0].children.as_deref().unwrap_or(&[])[0].name, "s/a");
    }

    #[test]
    fn broken_text_outlines_to_nothing() {
        assert!(
            document_symbols("system \"s\" {{{{").is_empty(),
            "unparseable text has no outline"
        );
    }

    #[test]
    fn offset_to_line_counts_newlines() {
        assert_eq!(offset_to_line("ab\ncd\n", 0), 1);
        assert_eq!(offset_to_line("ab\ncd\n", 3), 2);
        assert_eq!(offset_to_line("ab\ncd\n", 99), 3);
    }
}
