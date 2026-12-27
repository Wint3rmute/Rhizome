//! The colours of the web app's themes.

use rhizome_core::model::MODEL_COLORS;

/// One line for each colour: its name in the web app's style sheet, then its
/// value in every theme. Written by `web/src/rustAssets.test.ts`.
const COLORS: &str = include_str!("../assets/colors.txt");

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

/// The values of a theme's colours, by what they are used for.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Palette {
    theme: Theme,
    /// The canvas, and the inside of a box.
    pub(crate) ground: &'static str,
    pub(crate) grid: &'static str,
    /// Outlines and connections.
    pub(crate) line: &'static str,
    pub(crate) text: &'static str,
    /// Text that says less.
    pub(crate) muted: &'static str,
    /// What the reader has picked.
    pub(crate) accent: &'static str,
    pub(crate) warning: &'static str,
    pub(crate) success: &'static str,
    /// Links in notes.
    pub(crate) link: &'static str,
    /// Behind a name tag.
    pub(crate) tag: &'static str,
    /// Behind the name of what others wait for.
    pub(crate) blocker: &'static str,
    /// Behind code in a note.
    pub(crate) code: &'static str,
}

impl Theme {
    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Netrunner => "netrunner",
        }
    }

    fn color(self, name: &str) -> Option<&'static str> {
        // The first line names the themes.
        let mut lines = COLORS.lines().map(|line| line.split(' '));
        let column = lines.next()?.position(|theme| theme == self.name())?;
        lines
            .find(|cells| cells.clone().next() == Some(name))?
            .nth(column)
    }
}

impl Palette {
    pub(crate) fn of(theme: Theme) -> Self {
        let color = |name| theme.color(name).unwrap_or_default();
        Self {
            theme,
            ground: color("bg"),
            grid: color("grid-line"),
            line: color("line-strong"),
            text: color("ink"),
            muted: color("muted"),
            accent: color("accent"),
            warning: color("warning"),
            success: color("success"),
            link: color("accent-fill"),
            tag: color("surface"),
            blocker: color("warning-tint"),
            code: color("sunken"),
        }
    }

    /// The colour that a component has in the model, if it is one of the model
    /// colours.
    pub(crate) fn model(&self, color: Option<&str>) -> Option<&'static str> {
        color
            .filter(|color| MODEL_COLORS.contains(color))
            .and_then(|color| self.theme.color(color))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_theme_has_every_colour() {
        for theme in [Theme::Light, Theme::Dark, Theme::Netrunner] {
            let palette = Palette::of(theme);
            let used = [
                palette.ground,
                palette.grid,
                palette.line,
                palette.text,
                palette.muted,
                palette.accent,
                palette.warning,
                palette.success,
                palette.link,
                palette.tag,
                palette.blocker,
                palette.code,
            ];
            let model = MODEL_COLORS.map(|name| palette.model(Some(name)).unwrap());
            for color in used.iter().chain(&model) {
                assert!(color.starts_with('#') && color.len() == 7, "{color:?}");
            }
        }
    }

    #[test]
    fn a_theme_has_its_own_values() {
        let ground = |theme| Palette::of(theme).ground;
        assert_eq!(ground(Theme::Light), "#f7f7f7");
        assert_eq!(ground(Theme::Dark), "#0a0a0a");
        let text = |theme| Palette::of(theme).text;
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
