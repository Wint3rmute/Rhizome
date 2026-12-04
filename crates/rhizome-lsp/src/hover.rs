//! Hover text: diagnostic messages plus their full `SPEC/diagnostics`
//! reference documents (the same text `rhizome explain` would print).

use std::path::Path;

/// Hover for every diagnostic on 1-based `line` in `path`, if any.
///
/// Diagnostics without a line hover on line 1, mirroring their publish
/// anchor at the top of the file. `get_line_text` resolves a 1-based line to
/// its text for the hover range; without it the range is zero-width. When
/// several diagnostics share the line their markdown bodies are joined so
/// none is hidden behind the first.
pub(crate) fn hover_at(
    diagnostics: &[rhizome_core::Diagnostic],
    path: &Path,
    line_one_based: u32,
    get_line_text: impl Fn(u32) -> Option<String>,
) -> Option<lsp_types::Hover> {
    let matching: Vec<&rhizome_core::Diagnostic> = diagnostics
        .iter()
        .filter(|diagnostic| {
            diagnostic.file.as_deref() == Some(path) && diagnostic.anchor_line() == line_one_based
        })
        .collect();
    let first = matching.first()?;
    let anchor = first.anchor_line();
    let line_text = get_line_text(anchor);
    let combined = matching
        .iter()
        .map(|diagnostic| diagnostic.hover_markdown())
        .collect::<Vec<String>>()
        .join("\n\n---\n\n");
    Some(lsp_types::Hover {
        contents: lsp_types::HoverContents::Markup(lsp_types::MarkupContent {
            kind: lsp_types::MarkupKind::Markdown,
            value: combined,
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
            Some("main.hcl"),
            Some(2),
            rhizome_core::DiagnosticCode::W001,
            "component `x` is non-leaf but has no child components",
        )];
        let hover = hover_at(&diagnostics, Path::new("main.hcl"), 2, |_| {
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

    #[test]
    fn hover_shows_every_diagnostic_on_the_line() {
        let diagnostics = vec![
            diagnostic(
                Some("main.hcl"),
                Some(2),
                rhizome_core::DiagnosticCode::W001,
                "first",
            ),
            diagnostic(
                Some("main.hcl"),
                Some(2),
                rhizome_core::DiagnosticCode::E001,
                "second",
            ),
        ];
        let hover = hover_at(&diagnostics, Path::new("main.hcl"), 2, |_| {
            Some(String::from("component \"x\" {"))
        })
        .expect("diagnostics on that line hover");
        let lsp_types::HoverContents::Markup(content) = hover.contents else {
            panic!("hover is markdown");
        };
        assert!(content.value.contains("[W001]"), "first diagnostic shows");
        assert!(content.value.contains("[E001]"), "second diagnostic shows");
    }
}
