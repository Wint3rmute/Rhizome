//! The icons that components can have: the Lucide set of the web app.

/// One line for each icon: its name and its SVG elements, on a grid of 24 by
/// 24. Written by `web/src/rustAssets.test.ts`.
const ICONS: &str = include_str!("../assets/icons.txt");

/// What a component with an unknown icon is drawn with.
const UNKNOWN: &str = "package";

/// The SVG elements of the icon called `name`.
pub(crate) fn elements(name: &str) -> &'static str {
    find(name.trim())
        .or_else(|| find(UNKNOWN))
        .unwrap_or_default()
}

fn find(name: &str) -> Option<&'static str> {
    let mut lines = ICONS.lines().filter_map(|line| line.split_once(' '));
    lines.find_map(|(icon, elements)| (icon == name).then_some(elements))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_icon_is_found_by_its_name() {
        assert_eq!(elements("minus"), r#"<path d="M5 12h14"/>"#);
        assert_eq!(elements(" minus "), elements("minus"));
        assert_ne!(elements("cpu"), elements("package"));
    }

    #[test]
    fn an_unknown_icon_is_drawn_as_a_package() {
        assert_ne!(elements("package"), "");
        for name in ["no-such-icon", "minu", "", "minus <path"] {
            assert_eq!(elements(name), elements("package"), "{name}");
        }
    }
}
