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

pub mod definition;
pub mod format;
pub mod hover;
pub mod server;
pub mod symbols;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Returns `true` when `dir` is a Rhizome project root: it directly contains
/// the project marker (`main.hcl`).
///
/// There is no search of subdirectories or parent directories — this mirrors
/// `rhizome-cli`'s `load_sources`, which refuses a directory without the
/// marker.
#[must_use]
pub fn is_rhizome_project(dir: &Path) -> bool {
    dir.join(rhizome_core::PROJECT_MARKER).is_file()
}

/// Returns `true` when `path` is a file of the project rooted at `root`.
///
/// That means the marker, a `views/**.hcl` view or a `docs/**.md` document
/// (see [`rhizome_core::is_project_source`]). Anything else — including paths
/// outside `root` — is not part of the project and is never compiled.
#[must_use]
pub fn is_project_file(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .is_ok_and(rhizome_core::is_project_source)
}

/// Length of `text` in LSP UTF-16 code units (what `character` offsets count).
#[must_use]
pub fn utf16_len(text: &str) -> u32 {
    u32::try_from(text.encode_utf16().count()).unwrap_or(u32::MAX)
}

/// Whole-line [`lsp_types::Range`] for a 1-based Rhizome line.
///
/// `line_text` is the text of that line when the server has it (open buffer
/// or file on disk); the end character is its UTF-16 length so squiggles span
/// the line. Without it the range is zero-width at the line start — still a
/// valid anchor, just less visible.
#[must_use]
pub fn line_to_range(line_one_based: u32, line_text: Option<&str>) -> lsp_types::Range {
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
pub fn diagnostic_severity(
    diagnostic: &rhizome_core::Diagnostic,
) -> Option<lsp_types::DiagnosticSeverity> {
    if diagnostic.is_error() {
        Some(lsp_types::DiagnosticSeverity::ERROR)
    } else if diagnostic.is_warning() {
        Some(lsp_types::DiagnosticSeverity::WARNING)
    } else {
        // `Level::{Note, Help}` are not emitted today; surface them as hints
        // so a future caller does not silently drop them.
        Some(lsp_types::DiagnosticSeverity::HINT)
    }
}

/// Convert one core diagnostic to LSP, or `None` when it names no file.
///
/// Diagnostics without a line anchor at `(0,0)` — the top of their file —
/// so view files with no `view` block still surface somewhere.
#[must_use]
pub fn diagnostic_to_lsp(
    diagnostic: &rhizome_core::Diagnostic,
    line_text: Option<&str>,
) -> Option<lsp_types::Diagnostic> {
    diagnostic.file.as_ref()?;
    let range = diagnostic.line.map_or(
        lsp_types::Range {
            start: lsp_types::Position {
                line: 0,
                character: 0,
            },
            end: lsp_types::Position {
                line: 0,
                character: 0,
            },
        },
        |line| line_to_range(line, line_text),
    );
    Some(lsp_types::Diagnostic {
        range,
        severity: diagnostic_severity(diagnostic),
        code: Some(lsp_types::NumberOrString::String(
            diagnostic.code.to_string(),
        )),
        source: Some(String::from("rhizome")),
        message: format!("[{}] {}", diagnostic.code, diagnostic.message),
        ..Default::default()
    })
}

/// All LSP diagnostics for `target_file`, whole-line (v0).
///
/// `get_line_text` resolves a 1-based line to its text for end-column
/// computation; return `None` when the line is unknown.
pub fn diagnostics_for_file(
    diagnostics: &[rhizome_core::Diagnostic],
    target_file: &Path,
    get_line_text: impl Fn(u32) -> Option<String>,
) -> Vec<lsp_types::Diagnostic> {
    diagnostics
        .iter()
        .filter(|diagnostic| {
            diagnostic
                .file
                .as_ref()
                .is_some_and(|file| file.as_path() == target_file)
        })
        .filter_map(|diagnostic| {
            let line_text = diagnostic.line.and_then(&get_line_text);
            diagnostic_to_lsp(diagnostic, line_text.as_deref())
        })
        .collect()
}

/// Group diagnostics by the file they point at; file-less (project-wide)
/// diagnostics are skipped.
#[must_use]
pub fn group_diagnostics_by_file(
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

/// Lines of `path`: the open buffer when present, else the file on disk.
/// Returns `None` when neither is readable.
#[must_use]
pub fn file_lines(
    path: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
) -> Option<Vec<String>> {
    if let Some(buffer) = open.get(path) {
        return Some(buffer.lines().map(str::to_owned).collect());
    }
    std::fs::read_to_string(path)
        .ok()
        .map(|content| content.lines().map(str::to_owned).collect())
}

/// Text of a 1-based line, or `None` when out of range.
#[must_use]
pub fn line_text_at(lines: &[String], line_one_based: u32) -> Option<String> {
    let index = usize::try_from(line_one_based.saturating_sub(1)).ok()?;
    lines.get(index).cloned()
}

/// Build [`rhizome_core::Source`]s for `root` with open buffers overlaid.
///
/// Mirrors `rhizome-cli`'s `load_sources`: the project files only — the
/// marker, `views/**.hcl` and `docs/**.md` (checked for W018 by filename);
/// see [`is_project_file`]. Open buffers replace disk content; open project
/// files not yet on disk are added. Buffers of any other file are ignored.
#[must_use]
pub fn sources_with_overlay(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
) -> Vec<rhizome_core::Source> {
    // Only the marker and the `views/` and `docs/` trees can hold project
    // files, so those are the only places walked.
    let mut on_disk: Vec<PathBuf> = vec![root.join(rhizome_core::PROJECT_MARKER)];
    for subdir in ["views", "docs"] {
        on_disk.extend(
            walkdir::WalkDir::new(root.join(subdir))
                .into_iter()
                .filter_map(Result::ok)
                .filter(|entry| entry.file_type().is_file())
                .map(|entry| entry.path().to_path_buf()),
        );
    }
    on_disk.retain(|path| path.is_file() && is_project_file(root, path));
    on_disk.sort();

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
        .filter(|(path, _)| !seen.contains(*path) && is_project_file(root, path))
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

/// Compile `root` with open buffers overlaid, returning all diagnostics.
#[must_use]
pub fn compile_with_overlay(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
    warning_level: rhizome_core::WarningLevel,
) -> Vec<rhizome_core::Diagnostic> {
    compile_model_with_overlay(root, open, warning_level).diagnostics
}

/// Compile `root` with open buffers overlaid, keeping the resolved model.
///
/// An empty workspace compiles to an empty result (no diagnostics, no
/// model) instead of erroring, so a project that is still being created
/// simply has nothing to jump to yet.
#[must_use]
pub fn compile_model_with_overlay(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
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
    fn diagnostics_for_file_filters_by_path() {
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
        let markers = diagnostics_for_file(&diagnostics, Path::new("/proj/a.hcl"), |_| {
            Some(String::from("x"))
        });
        assert_eq!(markers.len(), 1);
        assert!(markers[0].message.contains('a'));
    }

    #[test]
    fn is_rhizome_project_needs_the_marker_at_the_root() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        assert!(!is_rhizome_project(dir.path()));
        std::fs::write(dir.path().join("notes.md"), "# hi").expect("write creates");
        // Other `.hcl` files — at the root or nested — do not make a project.
        std::fs::write(dir.path().join("system.hcl"), "system \"a\" {}").expect("write creates");
        std::fs::create_dir(dir.path().join("nested")).expect("dir creates");
        std::fs::write(dir.path().join("nested/main.hcl"), "system \"a\" {}")
            .expect("write creates");
        assert!(!is_rhizome_project(dir.path()));
        std::fs::write(dir.path().join("main.hcl"), "system \"a\" {}").expect("write creates");
        assert!(is_rhizome_project(dir.path()));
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
        let diagnostics =
            compile_with_overlay(dir.path(), &open, rhizome_core::WarningLevel::Component);
        assert!(
            diagnostics
                .iter()
                .any(|diagnostic| diagnostic.file.as_deref() == Some(path.as_path())),
            "expected a diagnostic for {path:?}, got {diagnostics:?}"
        );
    }
}
