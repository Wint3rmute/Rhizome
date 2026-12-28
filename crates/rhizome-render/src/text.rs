//! Sets text in the two typefaces of the web app. That takes no rasterizer, and
//! without the feature `pictures` not even the shapes of the letters.

use crate::FontError;
use crate::geometry::{Point, Rect};
use crate::tag::is_wide;
#[cfg(feature = "pictures")]
use harfrust::GlyphId;
use harfrust::font::Font;
#[cfg(feature = "pictures")]
use harfrust::font::glyph::outline::{DrawMemory, DrawOptions, SvgSink};
use harfrust::font::metrics::Decoration;
use harfrust::{Buffer, Direction, ShapeOptions, ShaperFont};
use std::sync::OnceLock;

#[cfg(feature = "pictures")]
const INTER: &[u8] = include_bytes!("../assets/Inter.ttf");
#[cfg(feature = "pictures")]
const JETBRAINS_MONO: &[u8] = include_bytes!("../assets/JetBrainsMono.ttf");
// Without the shapes of the letters. Written by `build.rs`.
#[cfg(not(feature = "pictures"))]
const INTER: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/Inter.ttf"));
#[cfg(not(feature = "pictures"))]
const JETBRAINS_MONO: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/JetBrainsMono.ttf"));

/// Joins letters into one, such as two emoji.
const JOINER: char = '\u{200d}';

/// A typeface in a weight.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Face {
    /// Inter.
    Sans,
    /// The same in bold.
    SansBold,
    /// The font of code and names, `JetBrains Mono`.
    Mono,
    /// The same in bold.
    MonoBold,
}

/// The typefaces.
pub(crate) struct Fonts {
    sans: Font,
    sans_bold: Font,
    mono: Font,
    mono_bold: Font,
}

/// A line of text, ready to be drawn. Lengths are in font sizes.
#[derive(Clone, Debug, Default)]
pub struct Line {
    /// Its parts, from left to right.
    pub pieces: Vec<Piece>,
    /// The width of all of them.
    pub width: f64,
}

/// A part of a line that is in one font.
#[derive(Clone, Debug)]
pub struct Piece {
    /// The font.
    pub face: Face,
    /// Distance from the start of the line.
    pub x: f64,
    /// Its letters.
    pub glyphs: Vec<Glyph>,
}

/// A letter in its place. Lengths are in font units, with `y` pointing up.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Glyph {
    /// Its number in the font. An empty box has 0.
    pub id: u32,
    /// Distance from the start of the piece.
    pub x: i32,
    /// Distance from the baseline.
    pub y: i32,
}

/// How far letters reach from the baseline. Lengths are in font sizes.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Reach {
    pub(crate) above: f64,
    pub(crate) below: f64,
}

/// A line under or through a text. Lengths are in font sizes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Stroke {
    /// Distance from the baseline down to its top.
    pub(crate) top: f64,
    pub(crate) thickness: f64,
}

impl Stroke {
    /// Where the line is for a text in `size` that starts at `at` and is as
    /// wide as `width` says, in font sizes.
    pub(crate) fn along(self, at: Point, width: f64, size: f64) -> Rect {
        let down = self.top * size;
        Rect {
            x: at.x,
            y: at.y + down,
            width: width * size,
            height: self.thickness * size,
        }
    }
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

    #[cfg(feature = "pictures")]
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
    /// The fonts, which are read once.
    pub(crate) fn get() -> Result<&'static Self, FontError> {
        static FONTS: OnceLock<Option<Fonts>> = OnceLock::new();
        let fonts = FONTS.get_or_init(|| Self::of(INTER, JETBRAINS_MONO).ok());
        fonts.as_ref().ok_or(FontError)
    }

    /// Reads the two font files.
    fn of(inter: &'static [u8], jetbrains_mono: &'static [u8]) -> Result<Self, FontError> {
        let font = |data: &'static [u8], weight: f32| {
            let font = Font::new(data, 0).ok_or(FontError)?;
            let instance = font.instance_builder().variations([("wght", weight)]);
            Ok(instance.build())
        };
        Ok(Self {
            sans: font(inter, 400.0)?,
            sans_bold: font(inter, 700.0)?,
            mono: font(jetbrains_mono, 400.0)?,
            mono_bold: font(jetbrains_mono, 700.0)?,
        })
    }

    const fn font(&self, face: Face) -> &Font {
        match face {
            Face::Sans => &self.sans,
            Face::SansBold => &self.sans_bold,
            Face::Mono => &self.mono,
            Face::MonoBold => &self.mono_bold,
        }
    }

    /// How many font units a font size has.
    pub(crate) fn units(&self, face: Face) -> f64 {
        f64::from(self.font(face).units_per_em())
    }

    /// Sets `text` in `face`. A letter that it lacks comes from the other
    /// typeface. One that both lack is an empty box about as wide as it would
    /// be in another font.
    pub(crate) fn set(&self, text: &str, face: Face) -> Result<Line, FontError> {
        let mut line = Line::default();
        for (face, text) in self.runs(text, face) {
            let mut buffer = Buffer::new();
            buffer.push_str(&text);
            buffer.set_direction(Direction::LeftToRight);
            buffer.guess_segment_properties();
            let font = ShaperFont::new(self.font(face));
            harfrust::shape(&font, &mut buffer, ShapeOptions::new()).map_err(|_| FontError)?;

            let units = self.units(face);
            let mut end = 0_i32;
            let mut last_cluster = None;
            let mut glyphs = Vec::with_capacity(buffer.len());
            for (info, position) in buffer.glyph_infos().iter().zip(buffer.glyph_positions()) {
                glyphs.push(Glyph {
                    id: info.glyph_id,
                    x: end.saturating_add(position.x_offset),
                    y: position.y_offset,
                });
                let advance = if info.glyph_id == 0 {
                    // What is one letter to the reader has one cluster: an emoji
                    // made of others, or a letter with its accents.
                    let start = usize::try_from(info.cluster).ok();
                    let letter = start.and_then(|start| text.get(start..)?.chars().next());
                    letter
                        .filter(|_| last_cluster != Some(info.cluster))
                        .map_or(0, guessed_width)
                        .saturating_mul(self.font(face).units_per_em().into())
                        .saturating_div(100)
                } else {
                    position.x_advance
                };
                last_cluster = Some(info.cluster);
                end = end.saturating_add(advance);
            }
            line.pieces.push(Piece {
                face,
                x: line.width,
                glyphs,
            });
            line.width += f64::from(end) / units;
        }
        Ok(line)
    }

    /// `text` in parts that a single font can draw, without its control
    /// characters.
    fn runs(&self, text: &str, face: Face) -> Vec<(Face, String)> {
        let has = |face, letter| self.font(face).charmap().map_unicode(letter).is_some();
        let mut runs: Vec<(Face, String)> = Vec::new();
        for letter in text.chars().filter(|letter| !letter.is_control()) {
            let from_other = !has(face, letter) && has(face.other(), letter);
            let face = if from_other { face.other() } else { face };
            match runs.last_mut() {
                Some((last, run)) if *last == face || letter == JOINER => run.push(letter),
                _ => runs.push((face, letter.into())),
            }
        }
        runs
    }

    /// How far the letters of `line`, which was set in `face`, can reach.
    pub(crate) fn reach(&self, line: &Line, face: Face) -> Reach {
        let faces = line.pieces.iter().map(|piece| piece.face).chain([face]);
        faces.fold(Reach::default(), |reach, face| {
            let line = self.font(face).metrics().hhea_line.unwrap_or_default();
            let units = self.units(face);
            Reach {
                above: reach.above.max(line.ascender.to_f64() / units),
                below: reach.below.max(-line.descender.to_f64() / units),
            }
        })
    }

    /// The shape of a letter as an SVG path in font units, with `y` pointing
    /// up. Empty for a space.
    #[cfg(feature = "pictures")]
    pub(crate) fn outline(&self, face: Face, glyph: u32) -> Result<String, FontError> {
        let mut path = SvgSink::with_precision(0);
        if let Some(outline) = self.font(face).outline_glyphs().get(GlyphId::new(glyph)) {
            outline
                .draw(&DrawOptions::new(), DrawMemory::Scratch, &mut path)
                .map_err(|_| FontError)?;
        }
        Ok(path.into())
    }

    pub(crate) fn underline(&self, face: Face) -> Stroke {
        self.stroke(face, self.font(face).style_metrics().underline)
    }

    pub(crate) fn strike(&self, face: Face) -> Stroke {
        self.stroke(face, self.font(face).style_metrics().strike_through)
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

/// How wide a letter probably is in a font that has it, in hundredths of the
/// font size.
const fn guessed_width(letter: char) -> i32 {
    match letter {
        // Emoji are wider than the letters of East Asia.
        '\u{1f000}'..='\u{1ffff}' => 125,
        _ if is_wide(letter) => 100,
        _ => 60,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn width(text: &str, face: Face) -> f64 {
        Fonts::get().unwrap().set(text, face).unwrap().width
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
        let fonts = Fonts::get().unwrap();
        let line = fonts.set("i m", Face::Mono).unwrap();
        let [piece] = &line.pieces[..] else { panic!() };
        let places: Vec<(i32, i32)> = piece.glyphs.iter().map(|g| (g.x, g.y)).collect();
        assert_eq!(places, [(0, 0), (600, 0), (1200, 0)]);
        assert!((fonts.units(Face::Mono) - 1000.0).abs() < f64::EPSILON);
    }

    #[cfg(feature = "pictures")]
    #[test]
    fn a_missing_letter_comes_from_the_other_typeface() {
        let fonts = Fonts::get().unwrap();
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
        assert_eq!(glyph, 0);
        assert_ne!(fonts.outline(Face::Sans, glyph).unwrap(), "");
    }

    #[cfg(feature = "pictures")]
    #[test]
    fn a_letter_is_a_path_and_a_space_is_nothing() {
        let fonts = Fonts::get().unwrap();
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
        let fonts = Fonts::get().unwrap();
        for face in [Face::Sans, Face::MonoBold] {
            let (under, through) = (fonts.underline(face), fonts.strike(face));
            assert!(under.top > 0.0 && under.top < 0.3, "{under:?}");
            assert!(through.top < -0.2 && through.top > -0.5, "{through:?}");
            assert!(under.thickness > 0.02 && through.thickness > 0.02);
        }
    }

    /// Without the feature `pictures`, text is laid out with these fonts.
    #[cfg(feature = "pictures")]
    #[test]
    fn a_font_without_shapes_sets_a_text_the_same() {
        let layout = |font| -> &'static [u8] { crate::fonts::without_shapes(font).unwrap().leak() };
        let [inter, mono] = [INTER, JETBRAINS_MONO].map(layout);
        assert!(inter.len() < INTER.len() / 3 && mono.len() < JETBRAINS_MONO.len() / 3);
        let (full, layout) = (Fonts::get().unwrap(), Fonts::of(inter, mono).unwrap());
        let letters: String = ('\u{20}'..'\u{3000}').collect();
        for text in [
            &letters,
            "AVATAR 1:1 -> != e\u{301} ffi — «Žluťoučký» Ελλάδα Йод 字 🚀",
        ] {
            for face in [Face::Sans, Face::SansBold, Face::Mono, Face::MonoBold] {
                let set = |fonts: &Fonts| {
                    let line = fonts.set(text, face).unwrap();
                    let reach = fonts.reach(&line, face);
                    let strokes = [fonts.underline(face), fonts.strike(face)];
                    format!("{line:?} {reach:?} {strokes:?}")
                };
                assert!(set(full) == set(&layout), "{face:?}");
            }
        }
        assert_eq!(crate::fonts::without_shapes(b"no font"), None);
    }
}
