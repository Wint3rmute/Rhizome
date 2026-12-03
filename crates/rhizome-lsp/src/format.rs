//! Whole-document formatting: replace an HCL model file with its canonical
//! projection (the same text `rhizome fmt` would write to `system.hcl`).
//!
//! Only the sole model source file of a project formats: with several model
//! files the canonical text is their merge, which must not be written back
//! into one of them, and view/docs files are layout or prose, never model.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Canonical text for the open buffer at `path`, or `None` when formatting
/// does not apply (not a model file, several model files, a broken model, or
/// the buffer is already canonical).
#[must_use]
pub fn format_document(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
    path: &Path,
) -> Option<String> {
    if path.extension().is_some_and(|ext| ext != "hcl") {
        return None;
    }
    if rhizome_core::is_view_source(&path.to_string_lossy())
        || rhizome_core::is_docs_source(&path.to_string_lossy())
    {
        return None;
    }
    if model_files(root, open) != HashSet::from([path.to_path_buf()]) {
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

/// Every model source file: on-disk `.hcl` outside `views/` and `docs/`,
/// plus open buffers in the same shape.
fn model_files(
    root: &Path,
    open: &HashMap<PathBuf, String, impl std::hash::BuildHasher>,
) -> HashSet<PathBuf> {
    let mut files: HashSet<PathBuf> = walkdir::WalkDir::new(root)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| entry.path().to_path_buf())
        .filter(|path| {
            path.extension().is_some_and(|ext| ext == "hcl")
                && !rhizome_core::is_view_source(&path.to_string_lossy())
                && !rhizome_core::is_docs_source(&path.to_string_lossy())
        })
        .collect();
    files.extend(
        open.keys()
            .filter(|path| {
                path.extension().is_some_and(|ext| ext == "hcl")
                    && !rhizome_core::is_view_source(&path.to_string_lossy())
                    && !rhizome_core::is_docs_source(&path.to_string_lossy())
            })
            .cloned(),
    );
    files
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
    fn multi_file_projects_do_not_format() {
        let dir = tempfile::tempdir().expect("tempdir creates");
        let first = dir.path().join("a.hcl");
        let second = dir.path().join("b.hcl");
        write(
            &first,
            "component \"a\" {\n  full_name = \"A\"\n  leaf = true\n}\n",
        );
        write(
            &second,
            "component \"b\" {\n  full_name = \"B\"\n  leaf = true\n}\n",
        );
        let open = HashMap::new();
        assert!(format_document(dir.path(), &open, &first).is_none());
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
