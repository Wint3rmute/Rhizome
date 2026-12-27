//! The small texts on a diagram: the name tags of ports and connections, and
//! the caption under a connection's name. Their sizes are here, so that a
//! layout can keep room for them.

use crate::geometry::{Point, Rect, count, tag_rect};
use crate::scene::{CaptionPart, Edge};
use std::iter;

/// Size of the text in a name tag and in a caption.
pub(crate) const TAG_FONT: f64 = 9.0;
/// Space on either side of the text in a name tag.
pub(crate) const TAG_PADDING: f64 = 4.0;
/// Height of a name tag.
pub(crate) const TAG_HEIGHT: f64 = 13.0;
/// Size of the icon in front of a name.
pub(crate) const TAG_ICON: f64 = 9.0;
/// Space between that icon and the name.
pub(crate) const TAG_ICON_GAP: f64 = 3.0;

/// From the middle of a name down to the caption.
const CAPTION_TOP: f64 = 8.5;
/// Height of a caption and of the icons in it.
pub(crate) const CAPTION_HEIGHT: f64 = 10.0;
/// Space between the icons and words of a caption.
pub(crate) const CAPTION_GAP: f64 = 3.0;
/// From the middle of the name to a caption that is beside it.
pub(crate) const CAPTION_ASIDE: f64 = 5.0;

/// Width of a letter in the monospace font, as a share of the font size.
const MONO_GLYPH_EM: f64 = 0.6;
/// The same in a name tag.
const TAG_GLYPH: f64 = TAG_FONT * MONO_GLYPH_EM;
/// Width to allow for a letter of the other font in a caption.
const SANS_GLYPH: f64 = 4.6;

/// Which part of a text stays when the rest does not fit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Keep {
    Start,
    End,
}

/// Length of `text` in letters. An emoji counts as two, which is about how
/// wide it is.
pub(crate) fn letters(text: &str) -> f64 {
    count(text.encode_utf16().count())
}

/// Width of `text` in the monospace font.
pub(crate) fn mono_width(text: &str, font: f64) -> f64 {
    letters(text) * font * MONO_GLYPH_EM
}

/// Width of the name tag that says `label`.
pub(crate) fn tag_width(label: &str) -> f64 {
    let name = letters(label) * TAG_GLYPH;
    let padding = 2.0 * TAG_PADDING;
    name + padding
}

/// Width of a connection's name tag. One that lacks something has an icon.
pub(crate) fn name_width(label: &str, lacks_something: bool) -> f64 {
    let icon = if lacks_something {
        TAG_ICON + TAG_ICON_GAP
    } else {
        0.0
    };
    tag_width(label) + icon
}

/// Width of the words of a caption.
pub(crate) fn words_width(part: &CaptionPart) -> Option<f64> {
    let text = part.text.as_deref()?;
    Some(if part.mono {
        mono_width(text, TAG_FONT)
    } else {
        letters(text) * SANS_GLYPH
    })
}

/// Width of a caption.
pub(crate) fn caption_width(parts: &[CaptionPart]) -> f64 {
    parts
        .iter()
        .flat_map(|part| [part.icon.map(|_| CAPTION_HEIGHT), words_width(part)])
        .flatten()
        .reduce(|width, piece| width + CAPTION_GAP + piece)
        .unwrap_or_default()
}

/// `text` as it fits into `room` in the monospace font, without its end or its
/// start if need be.
pub(crate) fn shorten(text: &str, room: f64, font: f64, keep: Keep) -> String {
    // Widths are not exact.
    let fits = |letters: f64| letters * font * MONO_GLYPH_EM <= room + 1e-5;
    if letters(text) <= 1.0 || fits(letters(text)) {
        return text.to_owned();
    }
    // The mark for what is missing takes the place of a letter.
    let mut length = 1.0;
    let next_fits = |letter: &char| {
        length += count(letter.len_utf16());
        fits(length)
    };
    match keep {
        Keep::Start => {
            let start = text.chars().take_while(next_fits);
            start.chain(['…']).collect()
        }
        Keep::End => {
            let end: Vec<char> = text.chars().rev().take_while(next_fits).collect();
            iter::once('…').chain(end.into_iter().rev()).collect()
        }
    }
}

impl Edge {
    /// The box of its name tag, with its middle at `name`.
    pub(crate) fn tag_rect(&self, name: Point) -> Rect {
        tag_rect(name, None, name_width(&self.label, self.status.is_some()))
    }

    /// The area of its caption when the middle of its name is at `name`.
    pub(crate) fn caption_rect(&self, name: Point) -> Option<Rect> {
        let caption = self.caption.as_ref()?;
        let width = caption_width(&caption.parts);
        Some(Rect {
            x: if caption.beside {
                name.x + CAPTION_ASIDE
            } else {
                name.x - width / 2.0
            },
            y: name.y + CAPTION_TOP,
            width,
            height: CAPTION_HEIGHT,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::{Caption, Status};

    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn an_emoji_is_as_wide_as_two_letters() {
        assert!(near(tag_width("ab"), tag_width("🚀")));
        assert!(near(mono_width("ab", 13.0), mono_width("🚀", 13.0)));
    }

    #[test]
    fn a_name_that_lacks_something_has_room_for_an_icon() {
        assert!(near(name_width("wifi", false), 29.6));
        assert!(near(name_width("wifi", true), 41.6));
    }

    #[test]
    fn a_caption_has_gaps_between_its_icons_and_words() {
        let icon = CaptionPart {
            icon: Some("leaf"),
            ..CaptionPart::default()
        };
        let words = |mono| CaptionPart {
            text: Some("wire".to_owned()),
            mono,
            ..CaptionPart::default()
        };
        assert!(near(caption_width(&[]), 0.0));
        assert!(near(caption_width(std::slice::from_ref(&icon)), 10.0));
        assert!(near(caption_width(&[words(true)]), 21.6));
        assert!(near(caption_width(&[icon.clone(), words(true)]), 34.6));
        assert!(near(caption_width(&[icon, words(false)]), 31.4));
    }

    #[test]
    fn a_text_loses_the_end_that_does_not_fit() {
        let width = mono_width("thinkcentre", 9.0);
        let short = |room, keep| shorten("thinkcentre", room, 9.0, keep);
        for keep in [Keep::Start, Keep::End] {
            assert_eq!(short(width, keep), "thinkcentre");
        }
        let five = mono_width("12345", 9.0);
        assert_eq!(short(five, Keep::Start), "thin…");
        assert_eq!(short(five, Keep::End), "…ntre");
        // An emoji is not cut in half.
        assert_eq!(shorten("a🚀b🚀", five, 9.0, Keep::Start), "a🚀b…");
        assert_eq!(shorten("a🚀🚀b", five, 9.0, Keep::Start), "a🚀…");
        // There is always something left.
        assert_eq!(short(0.0, Keep::Start), "…");
        assert_eq!(shorten("a", 0.0, 9.0, Keep::Start), "a");
        assert_eq!(shorten("", 0.0, 9.0, Keep::Start), "");
    }

    #[test]
    fn a_caption_is_below_the_name_or_beside_its_middle() {
        let caption = |beside| {
            let caption = Caption {
                parts: vec![CaptionPart {
                    icon: Some("leaf"),
                    ..CaptionPart::default()
                }],
                beside,
            };
            let edge = Edge {
                label: "wifi".to_owned(),
                status: Some(Status::Blocker),
                caption: Some(caption),
                ..Edge::default()
            };
            let at = Point { x: 50.0, y: 20.0 };
            (edge.tag_rect(at), edge.caption_rect(at).unwrap())
        };
        let (name, below) = caption(false);
        assert!(near(name.center().x, 50.0) && near(name.center().y, 20.0));
        assert!(near(name.width, 41.6));
        assert!(near(below.center().x, 50.0) && below.y > name.bottom());
        let (_, beside) = caption(true);
        assert!(near(beside.x, 55.0) && near(beside.y, below.y));
        assert_eq!(Edge::default().caption_rect(Point { x: 0.0, y: 0.0 }), None);
    }
}
