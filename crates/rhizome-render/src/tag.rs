//! The small texts on a diagram: the name tags of ports and connections, and
//! the caption under a connection's name. Their sizes are here, so that a
//! layout can keep room for them.

use crate::geometry::{IconSpot, Point, Rect, count, tag_rect};
use crate::scene::{CaptionPart, Edge};
use rhizome_core::ConnectionSide;
use serde::Serialize;
use std::iter;

/// Size of the text in a name tag and in a caption.
pub(crate) const TAG_FONT: f64 = 9.0;
/// Space on either side of the text in a name tag.
pub(crate) const TAG_PADDING: f64 = 4.0;
/// Height of a name tag.
pub(crate) const TAG_HEIGHT: f64 = 13.0;
/// From the top of a name tag down to the baseline of its text.
const TAG_BASELINE: f64 = 10.0;
/// Size of the icon in front of a name.
const TAG_ICON: f64 = 9.0;
/// Space between that icon and the name.
const TAG_ICON_GAP: f64 = 3.0;

/// From the middle of a name down to the caption.
const CAPTION_TOP: f64 = 8.5;
/// Height of a caption and of the icons in it.
const CAPTION_HEIGHT: f64 = 10.0;
/// From the top of a caption down to the baseline of its text.
const CAPTION_BASELINE: f64 = 8.0;
/// Space between the icons and words of a caption.
const CAPTION_GAP: f64 = 3.0;
/// Ground on both sides of a caption.
const CAPTION_PADDING: f64 = 2.0;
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

/// The name of a port or a connection, in a small box of its own.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnTag {
    /// The box.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneRect"))]
    pub rect: Rect,
    /// The mark in front of the name of a connection that lacks something.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub icon: Option<IconSpot>,
    /// The middle of the name, on its baseline.
    #[cfg_attr(feature = "typescript", tsify(type = "ScenePoint"))]
    pub text: Point,
    /// Font size of the name.
    pub font: f64,
}

/// Where the caption of a connection goes.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnCaption {
    /// The strip behind it, which covers the grid.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneRect"))]
    pub strip: Rect,
    /// As [`crate::scene::Caption::parts`].
    pub parts: Vec<DrawnCaptionPart>,
    /// Font size of the words.
    pub font: f64,
}

/// Where a part of a caption goes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnCaptionPart {
    /// The icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub icon: Option<IconSpot>,
    /// The start of the words, on their baseline.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "ScenePoint"))]
    pub words: Option<Point>,
}

/// Whether `letter` is about twice as wide as most: a Chinese, Japanese or
/// Korean one or an emoji.
pub(crate) const fn is_wide(letter: char) -> bool {
    matches!(
        letter,
        '\u{1100}'..='\u{115f}'
            | '\u{2e80}'..='\u{a4cf}'
            | '\u{ac00}'..='\u{d7a3}'
            | '\u{f900}'..='\u{faff}'
            | '\u{fe30}'..='\u{fe6f}'
            | '\u{ff00}'..='\u{ff60}'
            | '\u{10000}'..
    )
}

/// Width of `letter`, with most of them 1 wide.
const fn letter_width(letter: char) -> f64 {
    if is_wide(letter) { 2.0 } else { 1.0 }
}

/// Length of `text` in letters, where a wide one counts as two.
pub(crate) fn letters(text: &str) -> f64 {
    if text.is_ascii() {
        return count(text.len());
    }
    text.chars().map(letter_width).sum()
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
        .flat_map(|part| {
            [
                part.icon.as_ref().map(|_| CAPTION_HEIGHT),
                words_width(part),
            ]
        })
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
        length += letter_width(*letter);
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

impl DrawnTag {
    /// The tag of a port called `label` that is at `at`. It hangs into the box
    /// from the `side` that the port is on.
    pub(crate) fn of_port(label: &str, at: Point, side: ConnectionSide) -> Self {
        Self::new(tag_rect(at, Some(side), tag_width(label)), false)
    }

    fn new(rect: Rect, has_icon: bool) -> Self {
        let icon = has_icon.then(|| IconSpot {
            x: rect.x + TAG_PADDING,
            y: rect.y + (TAG_HEIGHT - TAG_ICON) / 2.0,
            size: TAG_ICON,
        });
        let before = if has_icon {
            TAG_ICON + TAG_ICON_GAP
        } else {
            0.0
        };
        Self {
            rect,
            icon,
            text: Point {
                x: rect.center().x + before / 2.0,
                y: rect.y + TAG_BASELINE,
            },
            font: TAG_FONT,
        }
    }
}

impl Edge {
    /// Its name tag, with the middle at `name`.
    pub(crate) fn tag(&self, name: Point) -> DrawnTag {
        let has_icon = self.status.is_some();
        let width = name_width(&self.label, has_icon);
        DrawnTag::new(tag_rect(name, None, width), has_icon)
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

    /// Where its caption goes when the middle of its name is at `name`.
    pub(crate) fn drawn_caption(&self, name: Point) -> Option<DrawnCaption> {
        let caption = self.caption.as_ref()?;
        let rect = self.caption_rect(name)?;
        let mut end = rect.x;
        let mut place = |width: f64| {
            let start = end;
            end += width + CAPTION_GAP;
            start
        };
        let parts = caption.parts.iter().map(|part| DrawnCaptionPart {
            icon: part.icon.as_ref().map(|_| IconSpot {
                x: place(CAPTION_HEIGHT),
                y: rect.y,
                size: CAPTION_HEIGHT,
            }),
            words: words_width(part).map(|width| Point {
                x: place(width),
                y: rect.y + CAPTION_BASELINE,
            }),
        });
        Some(DrawnCaption {
            parts: parts.collect(),
            strip: Rect {
                x: rect.x - CAPTION_PADDING,
                width: CAPTION_PADDING + rect.width + CAPTION_PADDING,
                ..rect
            },
            font: TAG_FONT,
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
    fn a_wide_letter_counts_as_two() {
        for wide in ["🚀", "電", "ン", "한", "ａ"] {
            assert!(near(tag_width("ab"), tag_width(wide)), "{wide}");
            assert!(near(mono_width("ab", 13.0), mono_width(wide, 13.0)));
        }
        for narrow in ["ł", "ß", "Ж", "Ω", "→", "…"] {
            assert!(near(tag_width("a"), tag_width(narrow)), "{narrow}");
        }
    }

    #[test]
    fn a_name_that_lacks_something_has_room_for_an_icon() {
        assert!(near(name_width("wifi", false), 29.6));
        assert!(near(name_width("wifi", true), 41.6));
    }

    #[test]
    fn a_caption_has_gaps_between_its_icons_and_words() {
        let icon = CaptionPart {
            icon: Some("leaf".to_owned()),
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
        assert_eq!(shorten("電源装置", five, 9.0, Keep::End), "…装置");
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
                    icon: Some("leaf".to_owned()),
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
            (edge.tag(at).rect, edge.caption_rect(at).unwrap())
        };
        let (name, below) = caption(false);
        assert!(near(name.center().x, 50.0) && near(name.center().y, 20.0));
        assert!(near(name.width, 41.6));
        assert!(near(below.center().x, 50.0) && below.y > name.bottom());
        let (_, beside) = caption(true);
        assert!(near(beside.x, 55.0) && near(beside.y, below.y));
        assert_eq!(Edge::default().caption_rect(Point { x: 0.0, y: 0.0 }), None);
    }
    #[test]
    fn a_name_is_in_the_middle_of_what_the_icon_leaves_of_its_tag() {
        let at = Point { x: 50.0, y: 20.0 };
        let tag = |status| {
            let label = "wifi".to_owned();
            let edge = Edge {
                label,
                status,
                ..Edge::default()
            };
            edge.tag(at)
        };
        let plain = tag(None);
        assert_eq!((plain.icon, plain.text), (None, Point { x: 50.0, y: 23.5 }));

        let marked = tag(Some(Status::Incomplete));
        let (rect, icon) = (marked.rect, marked.icon.unwrap());
        assert!(near(icon.x - rect.x, 4.0) && near(icon.y - rect.y, 2.0));
        assert!(near(icon.size, 9.0));
        let start = marked.text.x - mono_width("wifi", 9.0) / 2.0;
        assert!(near(start - (icon.x + icon.size), 3.0), "{marked:?}");

        // The tag of a port hangs inwards from where the port is.
        for (side, x, y) in [
            (ConnectionSide::Left, 50.0, 13.5),
            (ConnectionSide::Right, 20.4, 13.5),
            (ConnectionSide::Top, 35.2, 20.0),
            (ConnectionSide::Bottom, 35.2, 7.0),
        ] {
            let tag = DrawnTag::of_port("wifi", at, side);
            let (rect, text) = (tag.rect, tag.text);
            assert!(near(rect.x, x) && near(rect.y, y), "{side:?}: {rect:?}");
            assert!(near(rect.width, 29.6) && near(rect.height, 13.0));
            assert!(near(text.x, rect.center().x) && near(text.y, y + 10.0));
            assert_eq!(tag.icon, None);
        }
    }

    #[test]
    fn the_parts_of_a_caption_follow_each_other() {
        let part = |icon: Option<&str>, text: Option<&str>| CaptionPart {
            icon: icon.map(str::to_owned),
            text: text.map(str::to_owned),
            mono: true,
            ..CaptionPart::default()
        };
        let edge = Edge {
            caption: Some(Caption {
                parts: vec![
                    part(Some("leaf"), None),
                    part(None, Some("wire")),
                    part(Some("link-2"), Some("off")),
                ],
                beside: true,
            }),
            ..Edge::default()
        };
        let caption = edge.drawn_caption(Point { x: 0.0, y: 0.0 }).unwrap();
        let strip = caption.strip;
        assert!(near(strip.x, 3.0) && near(strip.right(), 73.8), "{strip:?}");
        assert!(near(strip.y, 8.5) && near(strip.height, 10.0));
        let spots = caption
            .parts
            .iter()
            .map(|DrawnCaptionPart { icon, words }| {
                let icon = icon.map(|icon| Point {
                    x: icon.x,
                    y: icon.y,
                });
                [icon, *words].map(|at| at.map_or_else(String::new, |at| at.to_string()))
            });
        assert_eq!(
            spots.collect::<Vec<_>>(),
            [["5,8.5", ""], ["", "18,16.5"], ["42.6,8.5", "55.6,16.5"]]
        );
        assert_eq!(
            Edge::default().drawn_caption(Point { x: 0.0, y: 0.0 }),
            None
        );
    }
}
