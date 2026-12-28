//! Turns the tables in `assets/` into Rust. Part of the build script, and of
//! the crate's tests.

use std::collections::BTreeMap;
use std::fmt::Write as _;

/// The colours that pictures are drawn with. Each is a field of `Palette`.
const COLORS: [&str; 19] = [
    "bg",
    "surface",
    "sunken",
    "line-strong",
    "grid-line",
    "ink",
    "muted",
    "accent",
    "accent-fill",
    "warning",
    "warning-tint",
    "success",
    "blue",
    "teal",
    "green",
    "amber",
    "red",
    "violet",
    "magenta",
];

/// A `Palette` for each theme, from a table with a line for each colour: its
/// name, then its value in every theme. The first line names the themes.
pub(crate) fn palettes(table: &str) -> Result<String, String> {
    let mut lines = table.lines();
    let themes = lines.next().and_then(|line| line.strip_prefix("theme "));
    let themes: Vec<&str> = themes.ok_or("it names no themes")?.split(' ').collect();
    let mut colors = BTreeMap::new();
    for line in lines {
        let mut cells = line.split(' ');
        let name = cells.next().unwrap_or_default();
        let values: Vec<&str> = cells.collect();
        if values.len() != themes.len() {
            let needed = themes.len();
            return Err(format!("the colour `{name}` needs {needed} values"));
        }
        if let Some(value) = values.iter().find(|value| !is_color(value)) {
            return Err(format!("the colour `{name}` has the value `{value}`"));
        }
        if colors.insert(name, values).is_some() {
            return Err(format!("the colour `{name}` is there twice"));
        }
    }
    let mut code = String::new();
    for (column, theme) in themes.iter().enumerate() {
        let theme = theme.to_uppercase();
        let _ = writeln!(code, "static {theme}: Palette = Palette {{");
        for name in COLORS {
            let value = colors.get(name).and_then(|values| values.get(column));
            let value = value.ok_or_else(|| format!("the colour `{name}` is missing"))?;
            let field = name.replace('-', "_");
            let _ = writeln!(code, "    {field}: {value:?},");
        }
        code.push_str("};\n");
    }
    Ok(code)
}

/// Whether `value` is a colour like `#0a5cff`.
fn is_color(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|digits| {
        digits.len() == 6
            && digits
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// The icons sorted by name, from a table with a line for each: its name, then
/// its SVG elements.
pub(crate) fn icons(table: &str) -> Result<String, String> {
    let mut icons = BTreeMap::new();
    for line in table.lines() {
        let Some((name, elements)) = line.split_once(' ') else {
            return Err(format!("the icon `{line}` has no elements"));
        };
        if icons.insert(name, elements).is_some() {
            return Err(format!("the icon `{name}` is there twice"));
        }
    }
    let mut code = String::from("static ICONS: &[(&str, &str)] = &[\n");
    for icon in icons {
        let _ = writeln!(code, "    {icon:?},");
    }
    code.push_str("];\n");
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A table with all colours that pictures are drawn with.
    fn colors() -> String {
        let rows = COLORS.map(|name| format!("{name} #f7f7f7 #0a0a0a\n"));
        format!("theme light dark\n{}", rows.concat())
    }

    #[test]
    fn every_theme_becomes_a_palette() {
        let table = colors().replace("bg #f7f7f7", "bg #fafafa") + "line #e3e3e3 #232323\n";
        let code = palettes(&table).unwrap();
        let (light, dark) = code
            .split_once("static DARK: Palette = Palette {\n")
            .unwrap();
        assert!(light.starts_with("static LIGHT: Palette = Palette {\n"));
        assert!(light.contains("    bg: \"#fafafa\",\n    surface: \"#f7f7f7\",\n"));
        assert!(dark.contains("    line_strong: \"#0a0a0a\",\n"));
        // Pictures use none of the other colours in the table.
        assert!(!code.contains(" line:"));
    }

    #[test]
    fn a_colour_that_is_wrong_or_missing_is_an_error() {
        for (line, problem) in [
            ("", "`muted` is missing"),
            ("muted #5c5c5c\n", "`muted` needs 2 values"),
            ("muted #5c5c5c #a3a3a3 #a3a69c\n", "`muted` needs 2 values"),
            ("muted #5c5c5c #a3a\n", "`muted` has the value `#a3a`"),
            ("muted #5c5c5c #A3A3A3\n", "`muted` has the value `#A3A3A3`"),
            ("muted #5c5c5c a3a3a3a\n", "`muted` has the value `a3a3a3a`"),
            (
                "muted #5c5c5c #a3a3a3\nmuted #5c5c5c #a3a3a3\n",
                "`muted` is there twice",
            ),
        ] {
            let table = colors().replace("muted #f7f7f7 #0a0a0a\n", line);
            assert!(palettes(&table).unwrap_err().contains(problem), "{line:?}");
        }
        assert!(palettes("").unwrap_err().contains("no themes"));
    }

    #[test]
    fn icons_are_sorted_by_name() {
        let code = icons("link-2 <path d=\"M9 17H7\"/>\nlink <path/>\na-arrow-up <path/>\n");
        let expected = r#"static ICONS: &[(&str, &str)] = &[
    ("a-arrow-up", "<path/>"),
    ("link", "<path/>"),
    ("link-2", "<path d=\"M9 17H7\"/>"),
];
"#;
        assert_eq!(code.unwrap(), expected);
    }

    #[test]
    fn an_icon_that_is_there_twice_or_empty_is_an_error() {
        for (table, problem) in [
            (
                "link <path/>\nminus <path/>\nlink <rect/>\n",
                "`link` is there twice",
            ),
            ("link <path/>\nminus\n", "`minus` has no elements"),
        ] {
            assert!(icons(table).unwrap_err().contains(problem), "{table:?}");
        }
    }
}
