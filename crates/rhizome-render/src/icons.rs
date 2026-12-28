//! The icons that components can have: the Lucide set of the web app.

// `ICONS`, sorted by name: every icon with its SVG elements, on a grid of 24 by
// 24. Written by `build.rs`.
include!(concat!(env!("OUT_DIR"), "/icons.rs"));

/// What a component with an unknown icon is drawn with.
const UNKNOWN: &str = "package";

/// The SVG elements of the icon called `name`.
pub(crate) fn elements(name: &str) -> &'static str {
    find(name.trim())
        .or_else(|| find(UNKNOWN))
        .unwrap_or_default()
}

fn find(name: &str) -> Option<&'static str> {
    let place = ICONS.binary_search_by(|(icon, _)| (*icon).cmp(name));
    let (_, elements) = ICONS.get(place.ok()?)?;
    Some(elements)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_icon_is_found_by_its_name() {
        assert_eq!(elements("minus"), r#"<path d="M5 12h14"/>"#);
        assert_eq!(elements(" minus "), elements("minus"));
        for (name, shape) in ICONS {
            assert_eq!(find(name), Some(*shape), "{name}");
        }
    }

    #[test]
    fn an_unknown_icon_is_drawn_as_a_package() {
        assert_ne!(elements("package"), "");
        for name in ["no-such-icon", "minu", "", "minus <path", "MINUS", "zzz"] {
            assert_eq!(find(name), None, "{name}");
            assert_eq!(elements(name), elements("package"), "{name}");
        }
    }

    #[test]
    fn icons_are_sorted_and_have_names_of_their_own() {
        assert!(ICONS.len() > 2000);
        for pair in ICONS.windows(2) {
            assert!(pair[0].0 < pair[1].0, "{pair:?}");
        }
    }
}
