//! Hover text: one diagnostic's message plus its full `SPEC/diagnostics`
//! reference document (the same text `rhizome explain` would print).

use std::path::Path;

/// Markdown hover body for one diagnostic: its code and message, then the
/// full reference doc below a separator.
#[must_use]
pub fn hover_markdown(diagnostic: &rhizome_core::Diagnostic) -> String {
    format!(
        "**[{}]** {}\n\n---\n\n{}",
        diagnostic.code,
        diagnostic.message,
        diagnostic.code.doc()
    )
}

/// Answer a `textDocument/hover` request: compile `root` with open buffers
/// overlaid and hover the diagnostic on 1-based `line` in `path`, if any.
///
/// Pure over the filesystem except for reading `path` when it has no open
/// buffer (same fallback as diagnostics publishing).
pub fn hover_at_request(
    root: &std::path::Path,
    open: &std::collections::HashMap<std::path::PathBuf, String, impl std::hash::BuildHasher>,
    warning_level: rhizome_core::WarningLevel,
    path: &std::path::Path,
    line_one_based: u32,
) -> Option<lsp_types::Hover> {
    let diagnostics = crate::compile_with_overlay(root, open, warning_level);
    let lines = crate::file_lines(path, open);
    hover_at(&diagnostics, path, line_one_based, |line| {
        lines
            .as_ref()
            .and_then(|known| crate::line_text_at(known, line))
    })
}

/// Hover for the first diagnostic on 1-based `line` in `path`, if any.
///
/// Diagnostics without a line hover on line 1, mirroring their publish
/// anchor at the top of the file. `get_line_text` resolves a 1-based line to
/// its text for the hover range; without it the range is zero-width.
pub fn hover_at(
    diagnostics: &[rhizome_core::Diagnostic],
    path: &Path,
    line_one_based: u32,
    get_line_text: impl Fn(u32) -> Option<String>,
) -> Option<lsp_types::Hover> {
    let diagnostic = diagnostics.iter().find(|diagnostic| {
        diagnostic.file.as_deref() == Some(path)
            && diagnostic
                .line
                .map_or(line_one_based == 1, |line| line == line_one_based)
    })?;
    let anchor = diagnostic.line.unwrap_or(1);
    let line_text = get_line_text(anchor);
    Some(lsp_types::Hover {
        contents: lsp_types::HoverContents::Markup(lsp_types::MarkupContent {
            kind: lsp_types::MarkupKind::Markdown,
            value: hover_markdown(diagnostic),
        }),
        range: Some(crate::line_to_range(anchor, line_text.as_deref())),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn diagnostic(
        file: Option<&str>,
        line: Option<u32>,
        code: rhizome_core::DiagnosticCode,
        message: &str,
    ) -> rhizome_core::Diagnostic {
        let mut diagnostic = if code.is_error() {
            rhizome_core::Diagnostic::error(code, message)
        } else {
            rhizome_core::Diagnostic::warning(code, message)
        };
        if let Some(file) = file {
            diagnostic.file = Some(PathBuf::from(file));
            diagnostic.line = line;
        }
        diagnostic
    }

    #[test]
    fn hover_shows_message_and_reference_doc() {
        let diagnostics = vec![diagnostic(
            Some("system.hcl"),
            Some(2),
            rhizome_core::DiagnosticCode::W001,
            "component `x` is non-leaf but has no child components",
        )];
        let hover = hover_at(&diagnostics, Path::new("system.hcl"), 2, |_| {
            Some(String::from("component \"x\" {"))
        })
        .expect("diagnostic on that line hovers");
        let lsp_types::HoverContents::Markup(content) = hover.contents else {
            panic!("hover is markdown");
        };
        assert!(content.value.contains("[W001]"));
        assert!(content.value.contains("non-leaf"));
        assert!(content.value.contains("# W001"));
        assert_eq!(
            hover.range.expect("hover has a range").start.line,
            1,
            "1-based line 2 hovers zero-based line 1"
        );
    }

    #[test]
    fn hover_ignores_other_files_and_lines() {
        let diagnostics = vec![diagnostic(
            Some("a.hcl"),
            Some(1),
            rhizome_core::DiagnosticCode::E001,
            "duplicate",
        )];
        assert!(hover_at(&diagnostics, Path::new("b.hcl"), 1, |_| None).is_none());
        assert!(hover_at(&diagnostics, Path::new("a.hcl"), 2, |_| None).is_none());
    }

    #[test]
    fn hover_without_a_line_anchor_still_hovers_its_line() {
        let diagnostics = vec![diagnostic(
            Some("views/empty.hcl"),
            None,
            rhizome_core::DiagnosticCode::E016,
            "no view",
        )];
        // A line-less diagnostic anchors at its file top (line 1) for hover,
        // mirroring its publish anchor.
        let hover = hover_at(&diagnostics, Path::new("views/empty.hcl"), 1, |_| None)
            .expect("line-less diagnostic hovers on line 1");
        let lsp_types::HoverContents::Markup(content) = hover.contents else {
            panic!("hover is markdown");
        };
        assert!(content.value.contains("[E016]"));
        assert!(hover_at(&diagnostics, Path::new("views/empty.hcl"), 2, |_| None).is_none());
    }
}
