//! Whole-document formatting: replace an HCL model file with its canonical
//! projection (the same text `rhizome fmt` would write to `main.hcl`).
//!
//! Only the project marker (`main.hcl`) formats: view and docs files are
//! layout or prose, never model, and any other file is not part of the
//! project at all.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// Canonical text for the open buffer at `path`, or `None` when formatting
/// does not apply (not the project's `main.hcl`, a broken model, or the
/// buffer is already canonical).
#[must_use]
pub fn format_document(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
    path: &Path,
) -> Option<String> {
    if path != root.join(rhizome_core::PROJECT_MARKER) {
        return None;
    }
    let sources: Vec<rhizome_core::Source> = crate::sources_with_overlay(root, open)
        .into_iter()
        .filter(|source| !rhizome_core::is_view_source(&source.filename))
        .collect();
    let canonical = rhizome_core::canonical_model_text(&sources)?;
    let current = open
        .get(path)
        .cloned()
        .or_else(|| std::fs::read_to_string(path).ok())?;
    (canonical != current).then_some(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, content: &str) {
        std::fs::write(path, content).expect("fixture writes");
    }

    #[test]
    fn formats_a_messy_single_file_project() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let path = dir.path().join("main.hcl");
        write(&path, "system \"main\"{full_name=\"Main system\"}\n");
        let open = HashMap::new();
        let formatted = format_document(dir.path(), &open, &path).expect("formats");
        assert!(formatted.contains("system \"main\""), "{formatted}");
        assert!(formatted.contains("full_name"), "{formatted}");
        // Formatting is idempotent: the canonical text formats to itself.
        let mut open = HashMap::new();
        open.insert(path.clone(), formatted);
        assert!(format_document(dir.path(), &open, &path).is_none());
    }

    #[test]
    fn already_canonical_formats_to_nothing() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let path = dir.path().join("main.hcl");
        write(&path, "system \"main\"{full_name=\"Main system\"}\n");
        let open = HashMap::new();
        let formatted = format_document(dir.path(), &open, &path).expect("formats once");
        // The canonical text is a fixed point (read back from disk, no overlay).
        write(&path, &formatted);
        assert!(format_document(dir.path(), &open, &path).is_none());
    }

    #[test]
    fn broken_models_do_not_format() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let path = dir.path().join("main.hcl");
        write(&path, "system \"main\" { unknown = 1 }\n");
        let open = HashMap::new();
        assert!(format_document(dir.path(), &open, &path).is_none());
    }

    #[test]
    fn files_other_than_the_marker_do_not_format() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        write(
            &dir.path().join("main.hcl"),
            "system \"main\"{full_name=\"Main system\"}\n",
        );
        let stray = dir.path().join("a.hcl");
        write(&stray, "component \"a\"{full_name=\"A\"\nleaf=true}\n");
        let open = HashMap::new();
        assert!(format_document(dir.path(), &open, &stray).is_none());
    }

    #[test]
    fn views_and_docs_never_format() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let views = dir.path().join("views");
        std::fs::create_dir(&views).expect("fixture dir creates");
        let view = views.join("main.hcl");
        write(&view, "view \"main\" {\n  system = \"main\"\n}\n");
        let open = HashMap::new();
        assert!(format_document(dir.path(), &open, &view).is_none());
    }
}
