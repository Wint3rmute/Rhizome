//! Whole-document formatting: replace an HCL model file with its canonical
//! projection (the same text `rhizome fmt` would write to `main.hcl`).
//!
//! Only the project marker (`main.hcl`) formats: view and docs files are
//! layout or prose, never model, and any other file is not part of the
//! project at all. The marker check lives in
//! [`Server::handle_formatting`](crate::server::Server); this module only
//! compares a cached model against the current buffer.

/// Canonical text for a cached model, or `None` when already canonical.
///
/// Formatting reuses the server's cached compile instead of recompiling:
/// the model is identical with or without views.
#[must_use]
pub(crate) fn format_cached(model: Option<&rhizome_core::Model>, current: &str) -> Option<String> {
    let model = model?;
    let canonical = rhizome_core::serialize_model(model);
    (canonical != current).then_some(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Compile `content` as a single `main.hcl` and return its model, if any.
    fn model_of(content: &str) -> Option<rhizome_core::Model> {
        let sources = vec![rhizome_core::Source {
            filename: String::from("main.hcl"),
            content: content.to_owned(),
        }];
        rhizome_core::compile(&sources).model
    }

    #[test]
    fn formats_a_messy_single_file_project() {
        let messy = "system \"main\"{full_name=\"Main system\"}\n";
        let model = model_of(messy).expect("messy still resolves");
        let formatted = format_cached(Some(&model), messy).expect("formats");
        assert!(formatted.contains("system \"main\""), "{formatted}");
        assert!(formatted.contains("full_name"), "{formatted}");
        // Formatting is idempotent: the canonical text formats to itself.
        assert!(format_cached(Some(&model), &formatted).is_none());
    }

    #[test]
    fn already_canonical_formats_to_nothing() {
        let messy = "system \"main\"{full_name=\"Main system\"}\n";
        let model = model_of(messy).expect("messy still resolves");
        let formatted = format_cached(Some(&model), messy).expect("formats once");
        // The canonical text is a fixed point.
        let again = model_of(&formatted).expect("canonical resolves");
        assert!(format_cached(Some(&again), &formatted).is_none());
    }

    #[test]
    fn broken_models_do_not_format() {
        let broken = "system \"main\" { unknown = 1 }\n";
        let model = model_of(broken);
        assert!(model.is_none(), "broken model does not resolve");
        assert!(format_cached(model.as_ref(), broken).is_none());
    }
}
