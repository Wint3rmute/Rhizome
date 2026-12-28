//! The colours of the web app's themes.

/// The colours of a picture.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Theme {
    /// Dark on a light ground.
    #[default]
    Light,
    /// Light on a dark ground.
    Dark,
    /// Neon colours on a dark ground.
    Netrunner,
}

/// The colours of a theme that pictures are drawn with, by their names in
/// `design/tokens.json`.
#[derive(Debug)]
pub(crate) struct Palette {
    /// The canvas, and the inside of a box.
    pub(crate) bg: &'static str,
    /// Behind a name tag.
    pub(crate) surface: &'static str,
    /// Behind code in a note.
    pub(crate) sunken: &'static str,
    /// Outlines and connections.
    pub(crate) line_strong: &'static str,
    pub(crate) grid_line: &'static str,
    /// Text.
    pub(crate) ink: &'static str,
    /// Text that says less.
    pub(crate) muted: &'static str,
    /// What the reader has picked.
    pub(crate) accent: &'static str,
    /// Links in notes.
    pub(crate) accent_fill: &'static str,
    pub(crate) warning: &'static str,
    /// Behind the name of what others wait for.
    pub(crate) warning_tint: &'static str,
    pub(crate) success: &'static str,
    // The colours that components can have.
    blue: &'static str,
    teal: &'static str,
    green: &'static str,
    amber: &'static str,
    red: &'static str,
    violet: &'static str,
    magenta: &'static str,
}

// `LIGHT`, `DARK` and `NETRUNNER`. Written by `build.rs`.
include!(concat!(env!("OUT_DIR"), "/palettes.rs"));

impl Theme {
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Netrunner => "netrunner",
        }
    }
}

impl Palette {
    pub(crate) const fn of(theme: Theme) -> &'static Self {
        match theme {
            Theme::Light => &LIGHT,
            Theme::Dark => &DARK,
            Theme::Netrunner => &NETRUNNER,
        }
    }

    /// The colour that a component has in the model, if it is one of the model
    /// colours.
    pub(crate) fn model(&self, color: Option<&str>) -> Option<&'static str> {
        match color? {
            "blue" => Some(self.blue),
            "teal" => Some(self.teal),
            "green" => Some(self.green),
            "amber" => Some(self.amber),
            "red" => Some(self.red),
            "violet" => Some(self.violet),
            "magenta" => Some(self.magenta),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rhizome_core::model::MODEL_COLORS;

    #[test]
    fn every_theme_has_every_colour() {
        for theme in [Theme::Light, Theme::Dark, Theme::Netrunner] {
            let palette = Palette::of(theme);
            let used = [
                palette.bg,
                palette.surface,
                palette.sunken,
                palette.line_strong,
                palette.grid_line,
                palette.ink,
                palette.muted,
                palette.accent,
                palette.accent_fill,
                palette.warning,
                palette.warning_tint,
                palette.success,
            ];
            let model = MODEL_COLORS.map(|name| palette.model(Some(name)).unwrap());
            for color in used.iter().chain(&model) {
                assert!(color.starts_with('#') && color.len() == 7, "{color:?}");
            }
        }
    }

    #[test]
    fn a_theme_has_its_own_values() {
        let ground = |theme| Palette::of(theme).bg;
        assert_eq!(ground(Theme::Light), "#f7f7f7");
        assert_eq!(ground(Theme::Dark), "#0a0a0a");
        let text = |theme| Palette::of(theme).ink;
        assert_ne!(text(Theme::Dark), text(Theme::Netrunner));
    }

    #[test]
    fn only_model_colours_are_drawn() {
        let palette = Palette::of(Theme::Light);
        assert_eq!(palette.model(Some("blue")), Some("#2769c6"));
        for other in [None, Some(""), Some("default"), Some("ink"), Some("theme")] {
            assert_eq!(palette.model(other), None, "{other:?}");
        }
    }
}
