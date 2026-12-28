//! A note with every part of its text placed.
//!
//! Its Markdown becomes lines of runs, and each run is set in the fonts of the
//! app. The canvas and `rhizome render` both draw what comes out, so a note has
//! the same lines, widths and grounds in both.

use crate::FontError;
use crate::geometry::{Point, Rect};
use crate::markdown::{self, Mark, NoteLine};
use crate::text::{Face, Fonts, Line, Reach};
use serde::Serialize;

/// Space between the text of a note and the edges of its area.
const SPACE: f64 = 4.0;
/// The least width of a note's area, so that a short note can be grabbed.
const LEAST_WIDTH: f64 = 24.0;
/// How far the ground of code reaches beyond its text, to the sides and up and
/// down, and how round its corners are.
const GROUND_BESIDE: f64 = 3.0;
const GROUND_ABOVE: f64 = 2.0;
const GROUND_RADIUS: f64 = 4.0;
/// What a tab in code becomes.
const TAB: &str = "    ";

/// A note as it is at scale 1, from where it is on the canvas.
///
/// It depends on nothing but the text, so it stays the same when the note is
/// moved, scaled or faded. Its parts are painted in the order they have here.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct NoteDrawing {
    /// The area of the note, with a little space around its text.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneRect"))]
    pub bounds: Rect,
    /// What is behind the code in the text.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteGround[]"))]
    pub grounds: Vec<NoteGround>,
    /// The text, in pieces that are each set in one way.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteText[]"))]
    pub texts: Vec<NoteText>,
}

/// A colour of the theme, by its name in `design/tokens.json`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum NoteColor {
    /// Of text.
    Ink,
    /// Of links.
    AccentFill,
    /// Of the ground behind code.
    Sunken,
}

/// The ground behind a piece of code.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct NoteGround {
    /// Where it is.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneRect"))]
    pub rect: Rect,
    /// How round its corners are.
    pub radius: f64,
    /// Its colour.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteColor"))]
    pub color: NoteColor,
}

/// A piece of a note's text.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct NoteText {
    /// What it says. Every space in it counts.
    pub text: String,
    /// Its left end on the baseline. After a letter that the fonts lack, this
    /// is a guess.
    #[cfg_attr(feature = "typescript", tsify(type = "ScenePoint"))]
    pub at: Point,
    /// Font size.
    pub size: f64,
    /// Whether it is in the font for code.
    pub mono: bool,
    /// Whether it is heavier.
    pub bold: bool,
    /// Whether it is slanted.
    pub italic: bool,
    /// Its colour, and that of its stroke.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteColor"))]
    pub color: NoteColor,
    /// The line under or through it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "SceneRect"))]
    pub stroke: Option<Rect>,
    /// Where it leads, if that is safe to open: an `http`, `https` or `mailto`
    /// address.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub href: Option<String>,
    /// Its letters, for a picture. A browser has its own.
    #[serde(skip)]
    pub letters: Line,
}

impl NoteDrawing {
    /// Lays out the Markdown in `text`.
    ///
    /// # Errors
    /// Fails if the built-in fonts cannot be read.
    pub fn new(text: &str) -> Result<Self, FontError> {
        let fonts = Fonts::get()?;
        let (mut grounds, mut texts) = (Vec::new(), Vec::new());
        let mut areas = Vec::new();
        for line in markdown::lines(text) {
            areas.push(add_line(fonts, line, &mut grounds, &mut texts)?);
        }
        // There is at least one line.
        let area = areas.into_iter().reduce(Rect::union).unwrap_or(Rect {
            x: 0.0,
            y: 0.0,
            width: 0.0,
            height: 0.0,
        });
        let bounds = Rect {
            x: area.x - SPACE,
            y: area.y - SPACE,
            width: (SPACE + area.width + SPACE).max(LEAST_WIDTH),
            height: SPACE + area.height + SPACE,
        };
        Ok(Self {
            bounds,
            grounds,
            texts,
        })
    }

    /// The area of the note when it is at (`x`, `y`).
    #[must_use]
    pub fn area(&self, x: f64, y: f64, scale: f64) -> Rect {
        let (right, down) = (self.bounds.x * scale, self.bounds.y * scale);
        Rect {
            x: x + right,
            y: y + down,
            width: self.bounds.width * scale,
            height: self.bounds.height * scale,
        }
    }
}

/// Adds what is drawn for a line, and returns the area it covers.
fn add_line(
    fonts: &Fonts,
    line: NoteLine,
    grounds: &mut Vec<NoteGround>,
    texts: &mut Vec<NoteText>,
) -> Result<Rect, FontError> {
    let NoteLine {
        runs,
        start,
        font: size,
        code_block,
    } = line;
    // A blank line is as high as any other.
    let plain = fonts.reach(&Line::default(), Face::Sans);
    let mut area = span(start, 0.0, plain, size);
    let mut at = start;
    let mut after_space = true;
    for run in runs {
        let mono = run.has(Mark::Code);
        let text = visible(&run.text, mono, &mut after_space);
        if text.is_empty() {
            continue;
        }
        let face = Face::new(mono, run.has(Mark::Bold));
        let letters = fonts.set(&text, face)?;
        let width = letters.width * size;
        let reach = fonts.reach(&letters, face);
        let covered = span(at, width, reach, size);
        area = area.union(covered);
        let italic = run.has(Mark::Italic);
        if italic {
            area = area.union(leaning(covered, face, reach, size));
        }
        if mono && !code_block {
            let ground = Rect {
                x: covered.x - GROUND_BESIDE,
                y: covered.y - GROUND_ABOVE,
                width: GROUND_BESIDE + covered.width + GROUND_BESIDE,
                height: GROUND_ABOVE + covered.height + GROUND_ABOVE,
            };
            area = area.union(ground);
            grounds.push(NoteGround {
                rect: ground,
                radius: GROUND_RADIUS,
                color: NoteColor::Sunken,
            });
        }
        let leads = run.has(Mark::Link);
        let stroke = if run.has(Mark::Strike) {
            Some(fonts.strike(face))
        } else {
            leads.then(|| fonts.underline(face))
        };
        texts.push(NoteText {
            text,
            at,
            size,
            mono,
            bold: run.has(Mark::Bold),
            italic,
            color: if leads {
                NoteColor::AccentFill
            } else {
                NoteColor::Ink
            },
            stroke: stroke.map(|stroke| stroke.along(at, letters.width, size)),
            href: run.href,
            letters,
        });
        at.x += width;
    }
    Ok(area)
}

/// The area of a text that starts at `at` on the baseline.
fn span(at: Point, width: f64, reach: Reach, size: f64) -> Rect {
    let above = reach.above * size;
    Rect {
        x: at.x,
        y: at.y - above,
        width,
        height: (reach.above + reach.below) * size,
    }
}

/// `text` when its letters lean to the right. They do so around the baseline.
fn leaning(text: Rect, face: Face, reach: Reach, size: f64) -> Rect {
    let lean = face.slant().to_radians().tan() * size;
    let (before, after) = (reach.below * lean, reach.above * lean);
    Rect {
        x: text.x - before,
        width: before + text.width + after,
        ..text
    }
}

/// The part of a run that is drawn: no control characters, and outside of code
/// one space for each stretch of white space. `after_space` says whether the
/// text before it ends in a space, or there is none.
fn visible(text: &str, code: bool, after_space: &mut bool) -> String {
    let mut shown = String::with_capacity(text.len());
    for letter in text.chars() {
        let space = letter.is_ascii_whitespace();
        if code && letter == '\t' {
            shown.push_str(TAB);
        } else if letter.is_control() && !space {
            continue;
        } else if code || !space {
            shown.push(letter);
        } else if !*after_space {
            shown.push(' ');
        }
        *after_space = space && !code;
    }
    shown
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draw(text: &str) -> NoteDrawing {
        NoteDrawing::new(text).unwrap()
    }

    fn width(text: &NoteText) -> f64 {
        text.letters.width * text.size
    }

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-3
    }

    #[test]
    fn a_piece_starts_where_the_one_before_it_ends() {
        let note = draw("plain  **bold** `co  de`\n- [link](https://a.example) ~~gone~~");
        let texts: Vec<_> = note.texts.iter().map(|text| text.text.as_str()).collect();
        assert_eq!(
            texts,
            ["plain ", "bold", " ", "co  de", "• ", "link", " ", "gone"]
        );
        for [a, b] in note.texts.array_windows() {
            if near(a.at.y, b.at.y) {
                assert!(near(a.at.x + width(a), b.at.x), "{a:?} {b:?}");
            } else {
                assert!(near(b.at.x, 0.0) && near(b.at.y, 16.0), "{b:?}");
            }
        }
        // Six letters of 0.6 each.
        assert!(near(width(&note.texts[3]), 43.2));
    }

    #[test]
    fn a_piece_looks_as_its_marks_say() {
        let note = draw("a **b** *c* ~~d~~ `e` [f](https://a.example) [~~g~~](x.md)");
        let find = |text: &str| note.texts.iter().find(|piece| piece.text == text).unwrap();
        let looks = |text| {
            let piece = find(text);
            [piece.bold, piece.italic, piece.mono, piece.stroke.is_some()]
        };
        assert_eq!(looks("a "), [false; 4]);
        assert_eq!(looks("b"), [true, false, false, false]);
        assert_eq!(looks("c"), [false, true, false, false]);
        assert_eq!(looks("d"), [false, false, false, true]);
        assert_eq!(looks("e"), [false, false, true, false]);
        assert_eq!(looks("f"), [false, false, false, true]);
        let color = |text| find(text).color;
        assert_eq!(
            [color("d"), color("f"), color("g")],
            [NoteColor::Ink, NoteColor::AccentFill, NoteColor::AccentFill]
        );
        assert_eq!(find("f").href.as_deref(), Some("https://a.example"));
        assert_eq!(find("g").href, None);
        // Through a text above its baseline, and under one below it.
        let stroke = |text| find(text).stroke.unwrap();
        assert!(stroke("d").y < 0.0 && stroke("g").y < 0.0);
        assert!(stroke("f").y > 0.0 && near(stroke("f").width, width(find("f"))));
    }

    #[test]
    fn code_in_a_line_has_a_ground_but_a_block_of_it_has_none() {
        let note = draw("a `bc`");
        let code = &note.texts[1];
        let [ground] = note.grounds[..] else {
            panic!("{note:?}")
        };
        assert!(near(ground.rect.x, code.at.x - 3.0));
        assert!(near(ground.rect.width, 14.4 + 6.0));
        assert!(near(ground.rect.y, -14.24));
        assert!(near(ground.rect.height, 19.84));

        let block = draw("```\n\tif a:\n  b\n```");
        assert_eq!(block.grounds, []);
        let texts: Vec<_> = block.texts.iter().map(|text| text.text.as_str()).collect();
        assert_eq!(texts, ["    if a:", "  b"]);
    }

    #[test]
    fn the_bounds_hug_the_text() {
        // Inter reaches 0.96875 up and 0.2412 down.
        let one = draw("Telemetry downlink").bounds;
        assert!(near(one.x, -4.0) && near(one.y, -15.625));
        assert!((one.width - 118.689).abs() < 0.02, "{one:?}");
        assert!((one.height - 14.52 - 8.0).abs() < 0.02, "{one:?}");
        // Letters differ in width.
        assert!(draw("iiiiiiii").bounds.width < draw("WWWWWWWW").bounds.width / 2.0);
        // A line down, blank or not.
        for two in ["a\nb", "a\n\n"] {
            assert!(near(draw(two).bounds.height, one.height + 16.0), "{two}");
        }
        let (upright, slanted) = (draw("wood").bounds, draw("*wood*").bounds);
        assert!(slanted.right() > upright.right() && slanted.x < upright.x);
        for short in ["", "i"] {
            assert!(near(draw(short).bounds.width, 24.0), "{short}");
        }
    }

    #[test]
    fn a_note_has_the_same_drawing_wherever_it_is() {
        let note = draw("# Ingest\n`path`");
        let Rect {
            x,
            y,
            width,
            height,
        } = note.bounds;
        assert_eq!(note.area(0.0, 0.0, 1.0), note.bounds);
        let moved = note.area(100.0, -50.0, 2.0);
        let back = [moved.x - 100.0, moved.y + 50.0, moved.width, moved.height];
        let twice = [x, y, width, height].map(|length| length * 2.0);
        let same = back.iter().zip(twice).all(|(a, b)| near(*a, b));
        assert!(same, "{moved:?}");
    }

    #[test]
    fn a_letter_that_the_fonts_lack_has_about_its_usual_width() {
        let widths = |text: &str| draw(text).texts[0].letters.width;
        assert!(near(widths("字字"), 2.0));
        assert!(near(widths("🚀"), 1.25));
        // One picture, made of three and of two.
        assert!(near(widths("👩\u{200d}👩\u{200d}👧"), 1.25));
        assert!(near(widths("👍🏽"), 1.25));
        assert!(near(widths("ش"), 0.6));
    }

    #[test]
    fn control_characters_are_not_text() {
        let note = draw("a\u{7}b `c\u{1}`");
        let texts: Vec<_> = note.texts.iter().map(|text| text.text.as_str()).collect();
        assert_eq!(texts, ["ab ", "c"]);
    }
}
