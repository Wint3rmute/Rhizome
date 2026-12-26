//! `rhizome-lsp` — dead-simple Language Server Protocol frontend for `rhizome-core`.
//!
//! v0 maps each [`rhizome_core::Diagnostic`] to a whole-line LSP diagnostic:
//! the 1-based [`rhizome_core::Diagnostic::line`] becomes a zero-based
//! [`lsp_types::Range`] covering that line. Diagnostics without a line anchor
//! at the top of their file; diagnostics without a file are skipped (they are
//! project-wide and have nowhere to publish).
//!
//! The crate owns no parsing or validation logic: it walks the workspace,
//! overlays open buffers, calls [`rhizome_core::compile_with_warning_level`],
//! and converts the result. The stdio server loop lives in [`server`].

#![deny(missing_docs)]
#![deny(clippy::missing_docs_in_private_items)]

pub(crate) mod definition;
pub(crate) mod format;
pub(crate) mod hover;
pub mod server;
pub(crate) mod symbols;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Returns `true` when `path` is a file of the project rooted at `root`.
///
/// That means the marker, a `views/**.hcl` view or a `docs/**.md` document
/// (see [`rhizome_core::is_project_source`]). Anything else — including paths
/// outside `root` — is not part of the project and is never compiled.
#[must_use]
pub(crate) fn is_project_file(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .is_ok_and(rhizome_core::is_project_source)
}

/// Canonicalize `path`, falling back to the original when it does not exist
/// (a new unsaved buffer) or cannot be resolved.
///
/// Symlinked workspace roots (macOS `/tmp` → `/private/tmp`, for example)
/// would otherwise never match the editor's `didOpen` URIs byte for byte.
#[must_use]
pub(crate) fn canonicalize(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Length of `text` in LSP UTF-16 code units (what `character` offsets count).
#[must_use]
pub(crate) fn utf16_len(text: &str) -> u32 {
    u32::try_from(text.encode_utf16().count()).unwrap_or(u32::MAX)
}

/// Whole-line [`lsp_types::Range`] for a 1-based Rhizome line.
///
/// `line_text` is the text of that line when the server has it (open buffer
/// or file on disk); the end character is its UTF-16 length so squiggles span
/// the line. Without it the range is zero-width at the line start — still a
/// valid anchor, just less visible.
#[must_use]
pub(crate) fn line_to_range(line_one_based: u32, line_text: Option<&str>) -> lsp_types::Range {
    let line = line_one_based.saturating_sub(1);
    let end_character = line_text.map_or(0, utf16_len);
    lsp_types::Range {
        start: lsp_types::Position { line, character: 0 },
        end: lsp_types::Position {
            line,
            character: end_character,
        },
    }
}

/// LSP severity for a core diagnostic.
#[must_use]
pub(crate) fn diagnostic_severity(
    diagnostic: &rhizome_core::Diagnostic,
) -> lsp_types::DiagnosticSeverity {
    if diagnostic.is_error() {
        lsp_types::DiagnosticSeverity::ERROR
    } else if diagnostic.is_warning() {
        lsp_types::DiagnosticSeverity::WARNING
    } else {
        // `Level::{Note, Help}` are not emitted today; surface them as hints
        // so a future caller does not silently drop them.
        lsp_types::DiagnosticSeverity::HINT
    }
}

/// Convert one core diagnostic to LSP, or `None` when it names no file.
///
/// Diagnostics without a line anchor at `(0,0)` — the top of their file —
/// so view files with no `view` block still surface somewhere.
#[must_use]
pub(crate) fn diagnostic_to_lsp(
    diagnostic: &rhizome_core::Diagnostic,
    line_text: Option<&str>,
) -> Option<lsp_types::Diagnostic> {
    diagnostic.file.as_ref()?;
    let range = diagnostic
        .line
        .map_or_else(lsp_types::Range::default, |line| {
            line_to_range(line, line_text)
        });
    Some(lsp_types::Diagnostic {
        range,
        severity: Some(diagnostic_severity(diagnostic)),
        code: Some(lsp_types::NumberOrString::String(
            diagnostic.code.to_string(),
        )),
        source: Some(String::from("rhizome")),
        message: format!("[{}] {}", diagnostic.code, diagnostic.message),
        ..Default::default()
    })
}

/// Group diagnostics by the file they point at; file-less (project-wide)
/// diagnostics are skipped.
#[must_use]
pub(crate) fn group_diagnostics_by_file(
    diagnostics: &[rhizome_core::Diagnostic],
) -> HashMap<PathBuf, Vec<&rhizome_core::Diagnostic>> {
    let mut grouped: HashMap<PathBuf, Vec<&rhizome_core::Diagnostic>> = HashMap::new();
    for diagnostic in diagnostics {
        if let Some(file) = diagnostic.file.as_ref() {
            grouped.entry(file.clone()).or_default().push(diagnostic);
        }
    }
    grouped
}

/// Text of a 1-based line inside `text`, or `None` when out of range.
///
/// Working from the single server read keeps the trailing newline intact
/// for the parser while still slicing lines for ranges. Like
/// `str::lines`, a trailing `\r` is stripped.
#[must_use]
pub(crate) fn line_in_text(text: &str, line_one_based: u32) -> Option<String> {
    let index = usize::try_from(line_one_based.saturating_sub(1)).ok()?;
    text.lines().nth(index).map(str::to_owned)
}

/// Build [`rhizome_core::Source`]s for `root` with open buffers overlaid.
///
/// Mirrors `rhizome-cli`'s `load_sources`: the project files only — the
/// marker, `views/**.hcl` and `docs/**.md` (checked for W018 by filename);
/// see [`is_project_file`]. Open buffers replace disk content; open project
/// files not yet on disk are added. Buffers of any other file are ignored.
#[must_use]
pub(crate) fn sources_with_overlay(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
) -> Vec<rhizome_core::Source> {
    overlay(rhizome_core::project_files(root), open, |path| {
        is_project_file(root, path)
    })
}

/// The project's scripts and the files they can import, with open buffers
/// overlaid like [`sources_with_overlay`]. Only validators read them.
#[must_use]
pub(crate) fn scripts_with_overlay(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
) -> Vec<rhizome_core::Source> {
    overlay(rhizome_core::script_files(root), open, |path| {
        rhizome_core::is_script_file(root, path)
    })
}

/// The files `on_disk`, open buffers in place of their content, and after them
/// the open buffers of files that `belongs` accepts and that are not on disk.
fn overlay(
    on_disk: Vec<PathBuf>,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
    belongs: impl Fn(&Path) -> bool,
) -> Vec<rhizome_core::Source> {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut sources = Vec::new();
    for path in on_disk {
        seen.insert(path.clone());
        if let Some(buffer) = open.get(&path) {
            sources.push(rhizome_core::Source {
                filename: path.display().to_string(),
                content: buffer.clone(),
            });
        } else if let Ok(content) = std::fs::read_to_string(&path) {
            sources.push(rhizome_core::Source {
                filename: path.display().to_string(),
                content,
            });
        }
    }
    // Buffers for project files not on disk yet (new files).
    let mut extra: Vec<(&PathBuf, &String)> = open
        .iter()
        .filter(|(path, _)| !seen.contains(*path) && belongs(path))
        .collect();
    extra.sort_by(|a, b| a.0.cmp(b.0));
    for (path, buffer) in extra {
        sources.push(rhizome_core::Source {
            filename: path.display().to_string(),
            content: buffer.clone(),
        });
    }
    sources
}

/// Compile `root` with open buffers overlaid, keeping the resolved model.
///
/// An empty workspace compiles to an empty result (no diagnostics, no
/// model) instead of erroring, so a project that is still being created
/// simply has nothing to jump to yet.
///
/// Only the server's cache uses this; tests compile through
/// [`rhizome_core`] directly.
#[cfg(test)]
#[must_use]
pub(crate) fn compile_model_with_overlay_for_tests(
    root: &Path,
    open: &HashMap<PathBuf, String>,
    warning_level: rhizome_core::WarningLevel,
) -> rhizome_core::CompileResult {
    let sources = sources_with_overlay(root, open);
    if sources.is_empty() {
        return rhizome_core::CompileResult {
            model: None,
            diagnostics: Vec::new(),
        };
    }
    rhizome_core::compile_with_warning_level(&sources, warning_level)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn diagnostic(
        file: Option<&str>,
        line: Option<u32>,
        code: rhizome_core::DiagnosticCode,
        message: &str,
    ) -> rhizome_core::Diagnostic {
        let location = file.map(|file| rhizome_core::SourceLocation {
            file: PathBuf::from(file),
            line: line.unwrap_or(1),
        });
        let diagnostic = if code.is_error() {
            rhizome_core::Diagnostic::error(code, message)
        } else {
            rhizome_core::Diagnostic::warning(code, message)
        };
        diagnostic.at(location.as_ref())
    }

    #[test]
    fn line_to_range_is_zero_based_and_spans_the_line() {
        let range = line_to_range(1, Some("system \"main\" {"));
        assert_eq!(range.start.line, 0);
        assert_eq!(range.start.character, 0);
        assert_eq!(range.end.line, 0);
        assert_eq!(range.end.character, 15);

        let range = line_to_range(14, Some("x"));
        assert_eq!((range.start.line, range.end.line), (13, 13));
    }

    #[test]
    fn line_to_range_without_text_is_zero_width() {
        let range = line_to_range(3, None);
        assert_eq!(range.start.line, 2);
        assert_eq!(range.start.character, 0);
        assert_eq!(range.end.character, 0);
    }

    #[test]
    fn utf16_len_counts_code_units() {
        assert_eq!(utf16_len("abc"), 3);
        // `é` is one UTF-16 unit, the emoji is a surrogate pair.
        assert_eq!(utf16_len("é"), 1);
        assert_eq!(utf16_len("🦀"), 2);
    }

    #[test]
    fn diagnostic_to_lsp_maps_severity_code_and_range() {
        let error = diagnostic(
            Some("/proj/main.hcl"),
            Some(2),
            rhizome_core::DiagnosticCode::E001,
            "duplicate",
        );
        let converted =
            diagnostic_to_lsp(&error, Some("system \"a\" {")).expect("error with a file converts");
        assert_eq!(
            converted.severity,
            Some(lsp_types::DiagnosticSeverity::ERROR)
        );
        assert_eq!(converted.range.start.line, 1);
        assert_eq!(
            converted.code,
            Some(lsp_types::NumberOrString::String(String::from("E001")))
        );
        assert!(converted.message.contains("[E001]"));
    }

    #[test]
    fn diagnostic_without_file_is_skipped() {
        let project_wide = rhizome_core::Diagnostic::error(
            rhizome_core::DiagnosticCode::E000,
            "multiple files define system blocks",
        );
        assert!(diagnostic_to_lsp(&project_wide, None).is_none());
    }

    #[test]
    fn diagnostic_without_line_anchors_at_file_top() {
        let no_line = diagnostic(
            Some("/proj/views/empty.hcl"),
            None,
            rhizome_core::DiagnosticCode::E016,
            "no view",
        );
        let converted = diagnostic_to_lsp(&no_line, None).expect("file diagnostic converts");
        assert_eq!(converted.range.start.line, 0);
        assert_eq!(converted.range.end.line, 0);
    }

    #[test]
    fn grouped_diagnostics_filter_by_path() {
        let diagnostics = vec![
            diagnostic(
                Some("/proj/a.hcl"),
                Some(1),
                rhizome_core::DiagnosticCode::W001,
                "a",
            ),
            diagnostic(
                Some("/proj/b.hcl"),
                Some(1),
                rhizome_core::DiagnosticCode::W001,
                "b",
            ),
        ];
        let grouped = group_diagnostics_by_file(&diagnostics);
        assert_eq!(grouped.len(), 2);
        let markers: Vec<lsp_types::Diagnostic> = grouped
            .get(Path::new("/proj/a.hcl"))
            .into_iter()
            .flatten()
            .filter_map(|diagnostic| diagnostic_to_lsp(diagnostic, Some("x")))
            .collect();
        assert_eq!(markers.len(), 1);
        assert!(markers[0].message.contains('a'));
    }

    #[test]
    fn line_in_text_slices_without_round_tripping() {
        let text = "a\r\nb\nc";
        // `lines()` strips the `\r`, but the parser sees the full `text`
        // (no `join("\n")` round trip), so `\r` and the final newline survive.
        assert_eq!(line_in_text(text, 1).as_deref(), Some("a"));
        assert_eq!(line_in_text(text, 2).as_deref(), Some("b"));
        assert_eq!(line_in_text(text, 3).as_deref(), Some("c"));
        assert_eq!(line_in_text(text, 4), None);
    }

    #[test]
    fn sources_ignore_files_outside_the_project() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let root = dir.path();
        std::fs::write(root.join("main.hcl"), "system \"a\" {}").expect("write creates");
        std::fs::create_dir_all(root.join("views")).expect("dir creates");
        std::fs::write(root.join("views/v.hcl"), "view \"v\" {}").expect("write creates");
        std::fs::create_dir_all(root.join("docs")).expect("dir creates");
        std::fs::write(root.join("docs/a.md"), "# a").expect("write creates");
        // Strays: another model file, a nested project, a Terraform module.
        std::fs::write(root.join("system.hcl"), "system \"b\" {}").expect("write creates");
        std::fs::create_dir_all(root.join("infra/nested")).expect("dir creates");
        std::fs::write(root.join("infra/nested/main.hcl"), "x").expect("write creates");
        std::fs::write(root.join("infra/main.tf.hcl"), "x").expect("write creates");
        let mut open = HashMap::new();
        open.insert(root.join("scratch.hcl"), String::from("system \"c\" {}"));

        let mut names: Vec<String> = sources_with_overlay(root, &open)
            .into_iter()
            .map(|source| {
                Path::new(&source.filename)
                    .strip_prefix(root)
                    .expect("inside root")
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        names.sort();
        assert_eq!(names, ["docs/a.md", "main.hcl", "views/v.hcl"]);
    }

    #[test]
    fn sources_overlay_prefers_open_buffers_and_adds_new_files() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let on_disk = dir.path().join("main.hcl");
        std::fs::write(&on_disk, "system \"a\" {}").expect("write creates");
        let mut open = HashMap::new();
        open.insert(on_disk.clone(), String::from("system \"b\" {}"));
        let unsaved = dir.path().join("views/extra.hcl");
        open.insert(unsaved, String::from("view \"c\" {}"));

        let sources = sources_with_overlay(dir.path(), &open);
        assert_eq!(sources.len(), 2);
        let edited = sources
            .iter()
            .find(|source| source.filename == on_disk.display().to_string())
            .expect("edited file present");
        assert_eq!(edited.content, "system \"b\" {}");
    }

    #[test]
    fn compile_overlay_reports_diagnostics_for_open_buffers() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let path = dir.path().join("main.hcl");
        std::fs::write(&path, "system \"a\" {\n}\n").expect("write creates");
        let mut open = HashMap::new();
        open.insert(
            path.clone(),
            String::from("system \"a\" {\n  unknown_attr = 1\n}\n"),
        );
        let result = compile_model_with_overlay_for_tests(
            dir.path(),
            &open,
            rhizome_core::WarningLevel::Component,
        );
        assert!(
            result
                .diagnostics
                .iter()
                .any(|diagnostic| diagnostic.file.as_deref() == Some(path.as_path())),
            "expected a diagnostic for {path:?}, got {:?}",
            result.diagnostics
        );
    }
}
