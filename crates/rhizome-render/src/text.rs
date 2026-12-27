//! Text as shapes, set in the two typefaces of the web app. A picture carries
//! the shapes, so it looks the same where these fonts are not installed.

use crate::PictureError;
use harfrust::font::Font;
use harfrust::font::glyph::outline::{DrawMemory, DrawOptions, SvgSink};
use harfrust::font::metrics::Decoration;
use harfrust::{Buffer, Direction, GlyphId, ShapeOptions, ShaperFont};

const INTER: &[u8] = include_bytes!("../assets/Inter.ttf");
const JETBRAINS_MONO: &[u8] = include_bytes!("../assets/JetBrainsMono.ttf");

/// A typeface in a weight.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Face {
    Sans,
    SansBold,
    Mono,
    MonoBold,
}

/// The fonts of a picture.
pub(crate) struct Fonts {
    sans: Font,
    sans_bold: Font,
    mono: Font,
    mono_bold: Font,
}

/// A line of text, ready to be drawn. Lengths are in font sizes.
#[derive(Debug, Default)]
pub(crate) struct Line {
    pub(crate) pieces: Vec<Piece>,
    pub(crate) width: f64,
}

/// A part of a line that is in one font.
#[derive(Debug)]
pub(crate) struct Piece {
    pub(crate) face: Face,
    /// Distance from the start of the line.
    pub(crate) x: f64,
    pub(crate) glyphs: Vec<Glyph>,
}

/// A letter in its place. Lengths are in font units, with `y` pointing up.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Glyph {
    pub(crate) id: GlyphId,
    /// Distance from the start of the piece.
    pub(crate) x: i32,
    pub(crate) y: i32,
}

/// A line under or through a text. Lengths are in font sizes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Stroke {
    /// Distance from the baseline down to its top.
    pub(crate) top: f64,
    pub(crate) thickness: f64,
}

impl Face {
    pub(crate) const fn new(mono: bool, bold: bool) -> Self {
        match (mono, bold) {
            (false, false) => Self::Sans,
            (false, true) => Self::SansBold,
            (true, false) => Self::Mono,
            (true, true) => Self::MonoBold,
        }
    }

    /// The other typeface in the same weight.
    const fn other(self) -> Self {
        match self {
            Self::Sans => Self::Mono,
            Self::SansBold => Self::MonoBold,
            Self::Mono => Self::Sans,
            Self::MonoBold => Self::SansBold,
        }
    }

    pub(crate) const fn name(self) -> &'static str {
        match self {
            Self::Sans => "sans",
            Self::SansBold => "sans-bold",
            Self::Mono => "mono",
            Self::MonoBold => "mono-bold",
        }
    }

    /// The slant of italics in degrees. Inter's own have this one. The web app
    /// has only upright letters for code, and this is how browsers slant them.
    pub(crate) const fn slant(self) -> f64 {
        match self {
            Self::Sans | Self::SansBold => 9.4,
            Self::Mono | Self::MonoBold => 14.0,
        }
    }
}

impl Fonts {
    pub(crate) fn load() -> Result<Self, PictureError> {
        let font = |data: &'static [u8], weight: f32| {
            let font = Font::new(data, 0).ok_or(PictureError::Font)?;
            let instance = font.instance_builder().variations([("wght", weight)]);
            Ok(instance.build())
        };
        Ok(Self {
            sans: font(INTER, 400.0)?,
            sans_bold: font(INTER, 700.0)?,
            mono: font(JETBRAINS_MONO, 400.0)?,
            mono_bold: font(JETBRAINS_MONO, 700.0)?,
        })
    }

    const fn get(&self, face: Face) -> &Font {
        match face {
            Face::Sans => &self.sans,
            Face::SansBold => &self.sans_bold,
            Face::Mono => &self.mono,
            Face::MonoBold => &self.mono_bold,
        }
    }

    /// How many font units a font size has.
    pub(crate) fn units(&self, face: Face) -> f64 {
        f64::from(self.get(face).units_per_em())
    }

    /// Sets `text` in `face`. A letter that it lacks comes from the other
    /// typeface, and one that both lack is an empty box.
    pub(crate) fn set(&self, text: &str, face: Face) -> Result<Line, PictureError> {
        let mut line = Line::default();
        for (face, text) in self.runs(text, face) {
            let mut buffer = Buffer::new();
            buffer.push_str(&text);
            buffer.set_direction(Direction::LeftToRight);
            buffer.guess_segment_properties();
            let font = ShaperFont::new(self.get(face));
            harfrust::shape(&font, &mut buffer, ShapeOptions::new())
                .map_err(|_| PictureError::Font)?;

            let mut end = 0_i32;
            let mut glyphs = Vec::with_capacity(buffer.len());
            for (info, position) in buffer.glyph_infos().iter().zip(buffer.glyph_positions()) {
                glyphs.push(Glyph {
                    id: GlyphId::new(info.glyph_id),
                    x: end.saturating_add(position.x_offset),
                    y: position.y_offset,
                });
                end = end.saturating_add(position.x_advance);
            }
            line.pieces.push(Piece {
                face,
                x: line.width,
                glyphs,
            });
            line.width += f64::from(end) / self.units(face);
        }
        Ok(line)
    }

    /// `text` in parts that a single font can draw, without its control
    /// characters.
    fn runs(&self, text: &str, face: Face) -> Vec<(Face, String)> {
        let has = |face, letter| self.get(face).charmap().map_unicode(letter).is_some();
        let mut runs: Vec<(Face, String)> = Vec::new();
        for letter in text.chars().filter(|letter| !letter.is_control()) {
            let from_other = !has(face, letter) && has(face.other(), letter);
            let face = if from_other { face.other() } else { face };
            match runs.last_mut() {
                Some((last, run)) if *last == face => run.push(letter),
                _ => runs.push((face, letter.into())),
            }
        }
        runs
    }

    /// The shape of a letter as an SVG path in font units, with `y` pointing
    /// up. Empty for a space.
    pub(crate) fn outline(&self, face: Face, glyph: GlyphId) -> Result<String, PictureError> {
        let mut path = SvgSink::with_precision(0);
        if let Some(outline) = self.get(face).outline_glyphs().get(glyph) {
            outline
                .draw(&DrawOptions::new(), DrawMemory::Scratch, &mut path)
                .map_err(|_| PictureError::Font)?;
        }
        Ok(path.into())
    }

    pub(crate) fn underline(&self, face: Face) -> Stroke {
        self.stroke(face, self.get(face).style_metrics().underline)
    }

    pub(crate) fn strike(&self, face: Face) -> Stroke {
        self.stroke(face, self.get(face).style_metrics().strike_through)
    }

    fn stroke(&self, face: Face, decoration: Option<Decoration>) -> Stroke {
        let Decoration {
            position,
            thickness,
        } = decoration.unwrap_or_default();
        Stroke {
            top: -position.to_f64() / self.units(face),
            thickness: thickness.to_f64() / self.units(face),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn width(text: &str, face: Face) -> f64 {
        Fonts::load().unwrap().set(text, face).unwrap().width
    }

    /// The expected widths are what Chromium answers for the web app's fonts.
    #[test]
    fn a_text_is_as_wide_as_in_the_browser() {
        for (text, face, expected) in [
            ("Telemetry downlink", Face::Sans, 9.2241),
            ("Telemetry downlink", Face::SansBold, 9.6353),
            // Closer together than the same letters alone.
            ("AVATAR", Face::Sans, 3.7422),
            ("1:1 (10–20%)", Face::Sans, 5.8726),
            ("a -> b", Face::Sans, 2.6904),
            ("imu", Face::Mono, 1.8),
            ("a->b != c", Face::MonoBold, 5.4),
        ] {
            let width = width(text, face);
            assert!((width - expected).abs() < 0.001, "{text}: {width}");
        }
    }

    #[test]
    fn letters_follow_each_other() {
        let fonts = Fonts::load().unwrap();
        let line = fonts.set("i m", Face::Mono).unwrap();
        let [piece] = &line.pieces[..] else { panic!() };
        let places: Vec<(i32, i32)> = piece.glyphs.iter().map(|g| (g.x, g.y)).collect();
        assert_eq!(places, [(0, 0), (600, 0), (1200, 0)]);
        assert!((fonts.units(Face::Mono) - 1000.0).abs() < f64::EPSILON);
    }

    #[test]
    fn a_missing_letter_comes_from_the_other_typeface() {
        let fonts = Fonts::load().unwrap();
        let set = |text| fonts.set(text, Face::Sans).unwrap();
        // Inter has no lines to draw boxes with.
        let line = set("a│b");
        let faces: Vec<Face> = line.pieces.iter().map(|piece| piece.face).collect();
        assert_eq!(faces, [Face::Sans, Face::Mono, Face::Sans]);
        assert!(line.pieces[2].x > line.pieces[1].x);

        // Neither has this one.
        let line = set("a字");
        assert_eq!(line.pieces.len(), 1);
        let glyph = line.pieces[0].glyphs[1].id;
        assert_eq!(glyph, GlyphId::new(0));
        assert_ne!(fonts.outline(Face::Sans, glyph).unwrap(), "");
    }

    #[test]
    fn a_letter_is_a_path_and_a_space_is_nothing() {
        let fonts = Fonts::load().unwrap();
        let shape = |text, face| {
            let line = fonts.set(text, face).unwrap();
            fonts.outline(face, line.pieces[0].glyphs[0].id).unwrap()
        };
        assert!(shape("I", Face::Sans).starts_with('M'));
        assert_ne!(shape("I", Face::Sans), shape("I", Face::SansBold));
        assert_eq!(shape(" ", Face::Sans), "");
    }

    #[test]
    fn a_line_runs_under_or_through_the_letters() {
        let fonts = Fonts::load().unwrap();
        for face in [Face::Sans, Face::MonoBold] {
            let (under, through) = (fonts.underline(face), fonts.strike(face));
            assert!(under.top > 0.0 && under.top < 0.3, "{under:?}");
            assert!(through.top < -0.2 && through.top > -0.5, "{through:?}");
            assert!(under.thickness > 0.02 && through.thickness > 0.02);
        }
    }
}
