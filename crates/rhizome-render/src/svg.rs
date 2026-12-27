//! A drawing as an SVG document.

use crate::PictureError;
use crate::drawing::{Drawing, DrawnEdge, DrawnLine, DrawnNode, DrawnNote};
use crate::geometry::{Num, Point, Rect, TextAnchor, count};
use crate::icons;
use crate::notes::{Mark, NOTE_INDENT, NOTE_LINE, NoteLine, Run};
use crate::scene::{Caption, Edge, LineKind, Status, Tone};
use crate::tag::{
    CAPTION_GAP, CAPTION_HEIGHT, TAG_FONT, TAG_HEIGHT, TAG_ICON, TAG_ICON_GAP, TAG_PADDING,
    words_width,
};
use crate::text::{Face, Fonts, Glyph, Line, Piece, Stroke};
use crate::theme::{Palette, Theme};
use harfrust::GlyphId;
use rhizome_core::model::BorderStyle;
use std::collections::BTreeSet;
use std::fmt;

/// Least space between the drawing and the edges of the picture.
const MARGIN: f64 = 40.0;
/// Distance between the lines of the grid.
const GRID_STEP: f64 = 10.0;
/// Farthest from the middle of the canvas that a picture reaches.
const FARTHEST: f64 = 1e6;
/// Baseline of the text in a name tag, from the tag's top.
const TAG_BASELINE: f64 = 10.0;
/// The same in a caption.
const CAPTION_BASELINE: f64 = 8.0;
/// Ground on both sides of a caption.
const CAPTION_PADDING: f64 = 2.0;
/// Width of a line that stands out. Others are 1 wide.
const EMPHASIS: f64 = 1.5;
/// Widths of the lines of an icon, as if it were 24 wide: of the ones that a
/// component has, in a caption and in front of a name.
const ICON_LINE: f64 = 1.5;
const CAPTION_ICON_LINE: f64 = 2.0;
const TAG_ICON_LINE: f64 = 2.5;
/// Font size of a note at scale 1.
const NOTE_FONT: f64 = 12.0;
/// How far the font of code reaches above the baseline, and in all. Inter
/// reaches less far.
const ASCENT_EM: f64 = 1.02;
const HEIGHT_EM: f64 = 1.32;
/// How far slanted letters reach beyond the ends of their text, at most.
const LEAN_EM: f64 = 0.26;
/// From the top of a label, as [`crate::geometry`] places it, down to the
/// baseline. Browsers take 80% of the ascent.
const TOP_TO_BASELINE_EM: f64 = 0.8 * ASCENT_EM;

/// How a picture looks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Look {
    /// Its colours.
    pub theme: Theme,
    /// Whether the canvas has a grid.
    pub grid: bool,
}

/// A drawing as an SVG document. The text in it is shapes, so it looks the same
/// where the fonts are not installed.
#[derive(Clone, Debug)]
pub struct Picture {
    /// The document.
    pub svg: String,
}

/// How a text is set.
#[derive(Clone, Copy, Debug)]
struct Style<'a> {
    size: f64,
    color: &'static str,
    italic: bool,
    /// A line under or through the text.
    stroke: Option<Stroke>,
    /// Where the text leads.
    href: Option<&'a str>,
}

impl Style<'_> {
    const fn plain(size: f64, color: &'static str) -> Self {
        Self {
            size,
            color,
            italic: false,
            stroke: None,
            href: None,
        }
    }
}

/// A picture in the making.
struct Canvas {
    fonts: Fonts,
    colors: Palette,
    /// The elements in the order they are painted.
    body: Vec<String>,
    /// The letters in the texts.
    letters: BTreeSet<(Face, GlyphId)>,
    /// The area that the texts cover, with the ground behind code.
    texts: Option<Rect>,
}

impl Picture {
    /// Draws `drawing` as a picture called `title`.
    ///
    /// # Errors
    /// Fails if the drawing reaches too far, or if the built-in fonts cannot be
    /// read.
    pub fn new(title: &str, drawing: &Drawing<'_>, look: Look) -> Result<Self, PictureError> {
        let mut canvas = Canvas {
            fonts: Fonts::load()?,
            colors: Palette::of(look.theme),
            body: Vec::new(),
            letters: BTreeSet::new(),
            texts: None,
        };
        for node in &drawing.nodes {
            canvas.titled(node.node.title.as_deref(), |canvas| canvas.node(node))?;
        }
        for line in &drawing.lines {
            canvas.line(line);
        }
        for edge in &drawing.edges {
            canvas.titled(edge.edge.title.as_deref(), |canvas| canvas.edge(edge))?;
        }
        canvas.pins(&drawing.edges);
        for node in &drawing.nodes {
            let outline = canvas.outline(node);
            for port in &node.ports {
                canvas.tag(port.label, None, port.rect(), outline)?;
            }
        }
        for note in &drawing.notes {
            canvas.note(note)?;
        }
        canvas.finish(title, drawing.bounds, look)
    }
}

impl Canvas {
    /// Adds what `draw` does, as a group with a title if there is one. Browsers
    /// show that as a tooltip.
    fn titled(
        &mut self,
        title: Option<&str>,
        draw: impl FnOnce(&mut Self) -> Result<(), PictureError>,
    ) -> Result<(), PictureError> {
        let Some(title) = title.map(escaped) else {
            return draw(self);
        };
        self.body.push(format!("<g><title>{title}</title>"));
        draw(self)?;
        self.body.push("</g>".to_owned());
        Ok(())
    }

    /// The colour of a box's outline and of its name tags.
    fn outline(&self, drawn: &DrawnNode<'_>) -> &'static str {
        let color = drawn.node.color.as_deref();
        self.colors.model(color).unwrap_or(self.colors.line)
    }

    fn node(&mut self, drawn: &DrawnNode<'_>) -> Result<(), PictureError> {
        let DrawnNode { node, label, .. } = drawn;
        let frame = node.frame.rect();
        let dashes = match node.border {
            Some(BorderStyle::Dashed) => r#" stroke-dasharray="6 4""#,
            Some(BorderStyle::Dotted) => r#" stroke-dasharray="1.5 3""#,
            Some(BorderStyle::Solid) | None => "",
        };
        let outline = format!(r#" stroke="{}"{dashes}"#, self.outline(drawn));
        self.rect(frame, self.colors.ground, &outline);
        if let (Some(spot), Some(icon)) = (label.icon, &node.icon) {
            let color = self.colors.model(node.color.as_deref());
            let at = Point {
                x: frame.x + spot.x,
                y: frame.y + spot.y,
            };
            let color = color.unwrap_or(self.colors.text);
            self.icon(icon, at, spot.size, color, ICON_LINE);
        }

        let font = node.font.as_deref();
        let face = Face::new(true, font == Some("bold"));
        let name = tidy(&node.label);
        let line = self.fonts.set(&name, face)?;
        let style = Style {
            size: label.text.font,
            color: self.colors.text,
            italic: font == Some("italic"),
            stroke: (font == Some("underline")).then(|| self.fonts.underline(face)),
            href: None,
        };
        let before = match label.text.anchor {
            TextAnchor::Start => 0.0,
            TextAnchor::Middle => line.width * style.size / 2.0,
        };
        let baseline = TOP_TO_BASELINE_EM * style.size;
        let at = Point {
            x: frame.x + label.text.x - before,
            y: frame.y + label.text.y + baseline,
        };
        self.text(&name, &line, at, style);
        Ok(())
    }

    /// The colour of a line, or of a text with a meaning.
    const fn tone(&self, tone: Tone) -> &'static str {
        match tone {
            Tone::Accent => self.colors.accent,
            Tone::Warning => self.colors.warning,
            Tone::Success => self.colors.success,
        }
    }

    /// The colour of a connection's line, its ends and the outline of its name.
    fn wire(&self, edge: &Edge) -> &'static str {
        let tone = if edge.selected {
            Some(Tone::Accent)
        } else {
            edge.tone
        };
        tone.map_or(self.colors.line, |tone| self.tone(tone))
    }

    fn line(&mut self, drawn: &DrawnLine<'_>) {
        let DrawnLine { line, path, tip } = drawn;
        // Some lines are there for a transition to make them grow.
        let start = line.points.first();
        if line.points.iter().all(|point| Some(point) == start) {
            return;
        }
        let color = line.tone.map_or(self.colors.line, |tone| self.tone(tone));
        let guide = line.kind == LineKind::Guide;
        let dashes = if guide { "2 4" } else { "4 4" };
        let width = emphasis(guide || line.tone == Some(Tone::Accent));
        self.body.push(format!(
            r#"<path d="{path}" fill="none" stroke="{color}"{width} stroke-dasharray="{dashes}"/>"#
        ));
        self.body.extend(
            tip.as_ref()
                .map(|tip| format!(r#"<path d="{tip}" fill="none" stroke="{color}"{width}/>"#)),
        );
    }

    fn edge(&mut self, drawn: &DrawnEdge<'_>) -> Result<(), PictureError> {
        let edge = drawn.edge;
        let color = self.wire(edge);
        let line = &drawn.path;
        let width = emphasis(edge.selected);
        self.body.push(format!(
            r#"<path d="{line}" fill="none" stroke="{color}"{width}/>"#
        ));
        for head in &drawn.heads {
            self.body
                .push(format!(r#"<polygon points="{head}" fill="{color}"/>"#));
        }
        if let (Some(caption), Some(rect)) = (&edge.caption, drawn.caption_rect()) {
            self.caption(caption, rect)?;
        }
        self.tag(&edge.label, edge.status, drawn.tag_rect(), color)
    }

    /// The ends of the connections in open space. Two in a row share the one
    /// between them, so what stands out is drawn over what does not.
    fn pins(&mut self, edges: &[DrawnEdge<'_>]) {
        let mut edges: Vec<_> = edges
            .iter()
            .filter_map(|drawn| Some((drawn.edge, drawn.pins()?)))
            .collect();
        edges.sort_by_key(|(edge, _)| match (edge.selected, edge.tone) {
            (true, _) => 3,
            (_, Some(Tone::Accent)) => 2,
            (_, Some(_)) => 1,
            (_, None) => 0,
        });
        for (edge, pins) in edges {
            let outline = format!(
                r#" stroke="{}"{}"#,
                self.wire(edge),
                emphasis(edge.selected)
            );
            for pin in pins {
                self.rect(pin, self.colors.ground, &outline);
            }
        }
    }

    /// Icons and words, on a strip that covers the grid.
    fn caption(&mut self, caption: &Caption, rect: Rect) -> Result<(), PictureError> {
        let strip = Rect {
            x: rect.x - CAPTION_PADDING,
            width: CAPTION_PADDING + rect.width + CAPTION_PADDING,
            ..rect
        };
        self.rect(strip, self.colors.ground, "");
        let mut x = rect.x;
        for part in &caption.parts {
            let color = part.tone.map_or(self.colors.muted, |tone| self.tone(tone));
            if let Some(icon) = part.icon {
                let at = Point { x, y: rect.y };
                self.icon(icon, at, CAPTION_HEIGHT, color, CAPTION_ICON_LINE);
                x += CAPTION_HEIGHT + CAPTION_GAP;
            }
            if let (Some(text), Some(width)) = (&part.text, words_width(part)) {
                let at = Point {
                    x,
                    y: rect.y + CAPTION_BASELINE,
                };
                let text = tidy(text);
                let line = self.fonts.set(&text, Face::new(part.mono, false))?;
                self.text(&text, &line, at, Style::plain(TAG_FONT, color));
                x += width + CAPTION_GAP;
            }
        }
        Ok(())
    }

    fn tag(
        &mut self,
        name: &str,
        status: Option<Status>,
        rect: Rect,
        outline: &str,
    ) -> Result<(), PictureError> {
        let (fill, icon) = match status {
            None => (self.colors.tag, None),
            Some(Status::Incomplete) => (self.colors.tag, Some("circle-dashed")),
            Some(Status::Blocker) => (self.colors.blocker, Some("triangle-exclamation-point")),
        };
        self.rect(rect, fill, &format!(r#" stroke="{outline}""#));
        let mut x = rect.x + TAG_PADDING;
        if let Some(icon) = icon {
            let at = Point {
                x,
                y: rect.y + (TAG_HEIGHT - TAG_ICON) / 2.0,
            };
            self.icon(icon, at, TAG_ICON, self.colors.warning, TAG_ICON_LINE);
            x += TAG_ICON + TAG_ICON_GAP;
        }
        let name = tidy(name);
        let line = self.fonts.set(&name, Face::Mono)?;
        let at = Point {
            x,
            y: rect.y + TAG_BASELINE,
        };
        self.text(&name, &line, at, Style::plain(TAG_FONT, self.colors.text));
        Ok(())
    }

    fn note(&mut self, drawn: &DrawnNote<'_>) -> Result<(), PictureError> {
        let note = drawn.note;
        for (i, line) in drawn.lines.iter().enumerate() {
            let right = count(line.indent) * NOTE_INDENT * note.scale;
            let down = count(i) * NOTE_LINE * note.scale;
            let start = Point {
                x: note.x + right,
                y: note.y + down,
            };
            self.note_line(line, start, note.scale)?;
        }
        Ok(())
    }

    fn note_line(&mut self, line: &NoteLine, start: Point, scale: f64) -> Result<(), PictureError> {
        let size = NOTE_FONT * line.size * scale;
        let mut at = start;
        let mut after_space = true;
        let mut texts = Vec::with_capacity(line.runs.len());
        for run in &line.runs {
            let code = run.has(Mark::Code);
            let text = if code {
                after_space = false;
                run.text.replace('\t', "    ")
            } else {
                single_spaces(&run.text, &mut after_space)
            };
            let face = Face::new(code, run.has(Mark::Bold));
            let set = self.fonts.set(&text, face)?;
            let width = set.width * size;
            if code && !line.code_block {
                self.code_marker(at, width, size, scale);
            }
            texts.push((text, set, at, self.note_style(run, face, size)));
            at.x += width;
        }
        // The text of a run can lean over the ground of the next one.
        for (text, set, at, style) in texts {
            self.text(&text, &set, at, style);
        }
        Ok(())
    }

    fn note_style<'a>(&self, run: &'a Run, face: Face, size: f64) -> Style<'a> {
        let link = run.has(Mark::Link);
        Style {
            size,
            color: if link {
                self.colors.link
            } else {
                self.colors.text
            },
            italic: run.has(Mark::Italic),
            stroke: if run.has(Mark::Strike) {
                Some(self.fonts.strike(face))
            } else {
                link.then(|| self.fonts.underline(face))
            },
            href: run.href.as_deref(),
        }
    }

    /// The ground behind code that starts at `at`.
    fn code_marker(&mut self, at: Point, width: f64, size: f64, scale: f64) {
        let (beside, above, radius) = (3.0 * scale, 2.0 * scale, Num(4.0 * scale));
        let ascent = ASCENT_EM * size;
        let height = HEIGHT_EM * size;
        let rect = Rect {
            x: at.x - beside,
            y: at.y - ascent - above,
            width: beside + width + beside,
            height: above + height + above,
        };
        self.rect(rect, self.colors.code, &format!(r#" rx="{radius}""#));
        self.cover(rect);
    }

    /// Makes room for a part of a text in the picture.
    fn cover(&mut self, rect: Rect) {
        self.texts = Some(self.texts.map_or(rect, |texts| texts.union(rect)));
    }

    fn rect(&mut self, rect: Rect, fill: &str, more: &str) {
        self.body.extend(rect_element(rect, fill, more));
    }

    fn icon(&mut self, name: &str, at: Point, size: f64, color: &str, line: f64) {
        let place = translate(at);
        let scale = Factor(size / 24.0);
        let elements = icons::elements(name);
        self.body.push(format!(
            r#"<g transform="{place} scale({scale})" fill="none" stroke="{color}" stroke-width="{line}" stroke-linecap="round" stroke-linejoin="round">{elements}</g>"#
        ));
    }

    /// Draws `line`, which says `text`, from `at` on the baseline.
    fn text(&mut self, text: &str, line: &Line, at: Point, style: Style<'_>) {
        let Style { size, color, .. } = style;
        let mut shapes: Vec<String> = line
            .pieces
            .iter()
            .map(|piece| self.piece(piece, at, style))
            .collect();
        let width = line.width * size;
        if let Some(Stroke { top, thickness }) = style.stroke {
            let down = top * size;
            let rect = Rect {
                x: at.x,
                y: at.y + down,
                width,
                height: thickness * size,
            };
            shapes.extend(rect_element(rect, color, ""));
        }
        let shapes = shapes.concat();
        let label = escaped(text);
        let text = format!(r#"<g fill="{color}" role="img" aria-label="{label}">{shapes}</g>"#);
        self.body.push(match style.href.map(escaped) {
            Some(href) => format!(r#"<a xlink:href="{href}" target="_blank">{text}</a>"#),
            None => text,
        });

        let ascent = ASCENT_EM * size;
        let lean = if style.italic { LEAN_EM * size } else { 0.0 };
        self.cover(Rect {
            x: at.x - lean,
            y: at.y - ascent,
            width: lean + width + lean,
            height: HEIGHT_EM * size,
        });
    }

    /// The letters of a piece of a text that starts at `at`.
    fn piece(&mut self, piece: &Piece, at: Point, style: Style<'_>) -> String {
        let face = piece.face;
        let right = piece.x * style.size;
        let place = translate(Point {
            x: at.x + right,
            y: at.y,
        });
        let slant = if style.italic {
            format!(" skewX(-{})", face.slant())
        } else {
            String::new()
        };
        // The letters have `y` pointing up.
        let unit = style.size / self.fonts.units(face);
        let (across, up) = (Factor(unit), Factor(-unit));
        let name = face.name();
        let mut letters = Vec::with_capacity(piece.glyphs.len());
        for Glyph { id, x, y } in &piece.glyphs {
            self.letters.insert((face, *id));
            let id = id.to_u32();
            letters.push(format!(
                r##"<use xlink:href="#{name}-{id}" x="{x}" y="{y}"/>"##
            ));
        }
        let letters = letters.concat();
        format!(r#"<g transform="{place}{slant} scale({across} {up})">{letters}</g>"#)
    }

    fn finish(
        self,
        title: &str,
        bounds: Option<Rect>,
        look: Look,
    ) -> Result<Picture, PictureError> {
        let area = picture_area(bounds.into_iter().chain(self.texts).reduce(Rect::union));
        let edges = [area.x, area.y, area.right(), area.bottom()];
        if !edges.iter().all(|edge| edge.abs() <= FARTHEST) {
            return Err(PictureError::Size);
        }

        let (x, y, width, height) = (Num(area.x), Num(area.y), Num(area.width), Num(area.height));
        let mut document = vec![
            format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="{x} {y} {width} {height}" width="{width}" height="{height}">"#
            ),
            format!("<title>{}</title>", escaped(title)),
            "<defs>".to_owned(),
        ];
        for (face, id) in self.letters {
            let shape = self.fonts.outline(face, id)?;
            let (name, id) = (face.name(), id.to_u32());
            document.push(format!(r#"<path id="{name}-{id}" d="{shape}"/>"#));
        }
        let ground = rect_element(area, self.colors.ground, "");
        if look.grid {
            let id = format!("grid-{}", look.theme.name());
            document.push(grid_pattern(&id, &self.colors));
            document.push("</defs>".to_owned());
            document.extend(ground);
            document.extend(rect_element(area, &format!("url(#{id})"), ""));
        } else {
            document.push("</defs>".to_owned());
            document.extend(ground);
        }
        document.extend(self.body);
        document.push("</svg>\n".to_owned());
        Ok(Picture {
            svg: document.join("\n"),
        })
    }
}

/// The area of a picture that shows `content`. No line of the grid runs along
/// its edges, where half of it would be cut off.
fn picture_area(content: Option<Rect>) -> Rect {
    let content = content.unwrap_or(Rect {
        x: 0.0,
        y: 0.0,
        width: 100.0,
        height: 100.0,
    });
    let line_before = |edge: f64| ((edge - MARGIN) / GRID_STEP).floor() * GRID_STEP;
    let line_after = |edge: f64| ((edge + MARGIN) / GRID_STEP).ceil() * GRID_STEP;
    let half = GRID_STEP / 2.0;
    let x = line_before(content.x) - half;
    let y = line_before(content.y) - half;
    Rect {
        x,
        y,
        width: line_after(content.right()) + half - x,
        height: line_after(content.bottom()) + half - y,
    }
}

/// Lines every 10, stronger ones every 100 and a cross where these meet. The
/// tile is placed so that no line runs along its edges.
fn grid_pattern(id: &str, colors: &Palette) -> String {
    let fine: Vec<String> = (0..10).map(|i| format!("M{i}5 0V100M0 {i}5H100")).collect();
    let fine = fine.concat();
    let Palette { grid, line, .. } = colors;
    format!(
        r#"<pattern id="{id}" x="-45" y="-45" width="100" height="100" patternUnits="userSpaceOnUse"><path d="{fine}" stroke="{grid}" stroke-opacity="0.45"/><path d="M45 0V100M0 45H100" stroke="{grid}"/><path d="M45 39V51M39 45H51" stroke="{line}"/></pattern>"#
    )
}

/// A rectangle, or nothing if it has no area: SVG does not draw those.
fn rect_element(rect: Rect, fill: &str, more: &str) -> Option<String> {
    let (x, y, width, height) = (Num(rect.x), Num(rect.y), Num(rect.width), Num(rect.height));
    (rect.width > 0.0 && rect.height > 0.0).then(|| {
        format!(r#"<rect x="{x}" y="{y}" width="{width}" height="{height}" fill="{fill}"{more}/>"#)
    })
}

/// The width of a line, if it stands out.
fn emphasis(stands_out: bool) -> String {
    if stands_out {
        format!(r#" stroke-width="{EMPHASIS}""#)
    } else {
        String::new()
    }
}

fn translate(to: Point) -> String {
    format!("translate({} {})", Num(to.x), Num(to.y))
}

/// What lengths are multiplied by. It has more decimals than a [`Num`], since
/// the lengths can be long.
struct Factor(f64);

impl fmt::Display for Factor {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", (self.0 * 1e8).round() / 1e8)
    }
}

/// `text` as a browser draws it: without white space around it, and with one
/// space for each stretch of it inside.
fn tidy(text: &str) -> String {
    let words: Vec<&str> = text.split_ascii_whitespace().collect();
    words.join(" ")
}

/// Like [`tidy`], for a part of a text. `after_space` says whether the text
/// before it ends in a space, or there is none.
fn single_spaces(text: &str, after_space: &mut bool) -> String {
    let mut single = String::with_capacity(text.len());
    for letter in text.chars() {
        let space = letter.is_ascii_whitespace();
        if !space {
            single.push(letter);
        } else if !*after_space {
            single.push(' ');
        }
        *after_space = space;
    }
    single
}

/// `text` as it can stand in an XML document.
fn escaped(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for letter in text.chars() {
        match letter {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            // XML has no way to write these.
            '\u{fffe}' | '\u{ffff}' => {}
            letter if letter.is_control() => {}
            letter => escaped.push(letter),
        }
    }
    escaped
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::TextAlign;
    use crate::scene::{CaptionPart, Edge, Frame, Line, Node, Note, Pins, Port, Role, Scene};
    use resvg::tiny_skia::{Pixmap, Transform};
    use resvg::usvg::roxmltree::{self, Document};
    use resvg::usvg::{Options, Resolvers, Tree};

    const LIGHT: Look = Look {
        theme: Theme::Light,
        grid: false,
    };

    /// A box of 100 by 100 with its top left corner at (`x`, 0).
    fn node(index: usize, label: &str, x: f64) -> Node {
        Node {
            id: label.to_owned(),
            index,
            label: label.to_owned(),
            frame: Frame {
                x,
                y: 0.0,
                width: 100.0,
                height: 100.0,
                text_align: TextAlign::Center,
                font_size: None,
            },
            ..Node::default()
        }
    }

    fn note(text: &str) -> Note {
        Note {
            id: "note".to_owned(),
            text: text.to_owned(),
            x: 0.0,
            y: 200.0,
            scale: 1.0,
        }
    }

    fn of_node(node: Node) -> Scene {
        Scene {
            nodes: vec![node],
            ..Scene::default()
        }
    }

    fn of_note(text: &str) -> Scene {
        Scene {
            notes: vec![note(text)],
            ..Scene::default()
        }
    }

    fn try_draw(scene: &Scene, look: Look) -> Result<String, PictureError> {
        Ok(Picture::new("Overview", &Drawing::of(scene), look)?.svg)
    }

    fn draw(scene: &Scene) -> String {
        try_draw(scene, LIGHT).unwrap()
    }

    /// The elements of a document called `name`.
    fn all<'a>(
        document: &'a Document<'_>,
        name: &'a str,
    ) -> impl Iterator<Item = roxmltree::Node<'a, 'a>> {
        let elements = document.descendants();
        elements.filter(move |element| element.has_tag_name(name))
    }

    /// What `name` is on every element that has it, in order.
    fn values<'a>(document: &'a Document<'_>, name: &str) -> Vec<&'a str> {
        let elements = document.descendants();
        elements
            .filter_map(|element| element.attribute(name))
            .collect()
    }

    #[test]
    fn everything_is_drawn_over_what_comes_before_it() {
        let port = |label: &str, role| Port {
            label: label.to_owned(),
            role,
            protocol: None,
            spot: None,
            visible: true,
        };
        let mut a = node(0, "Sensor", 0.0);
        a.color = Some("blue".to_owned());
        a.ports.push(port("out", Role::Provider));
        let mut b = node(1, "Motor", 300.0);
        b.ports.push(port("in", Role::Consumer));
        let scene = Scene {
            nodes: vec![a, b],
            edges: vec![Edge {
                label: "readings".to_owned(),
                from: 0,
                to: 1,
                from_port: Some("out".to_owned()),
                to_port: Some("in".to_owned()),
                ..Edge::default()
            }],
            notes: vec![note("a note")],
            ..Scene::default()
        };
        let svg = draw(&scene);
        let document = Document::parse(&svg).unwrap();
        let texts = ["Sensor", "Motor", "readings", "out", "in", "a note"];
        assert_eq!(values(&document, "aria-label"), texts);

        // The ground, then the outlines: of boxes, of the connection's name and
        // of the ports, which have the colour of their box.
        let colors = Palette::of(Theme::Light);
        let (line, blue) = (Some(colors.line), colors.model(Some("blue")));
        let outlines = [None, blue, line, line, blue, line];
        let rects: Vec<_> = all(&document, "rect")
            .map(|r| r.attribute("stroke"))
            .collect();
        assert_eq!(rects, outlines);
        assert_eq!(all(&document, "polygon").count(), 1);
        assert_eq!(
            all(&document, "title").next().unwrap().text(),
            Some("Overview")
        );
    }

    #[test]
    fn the_edges_lie_between_the_lines_of_the_grid() {
        let area = |scene: &Scene| {
            let svg = draw(scene);
            let document = Document::parse(&svg).unwrap();
            document
                .root_element()
                .attribute("viewBox")
                .unwrap()
                .to_owned()
        };
        assert_eq!(area(&Scene::default()), "-45 -45 190 190");
        assert_eq!(area(&of_node(node(0, "", 0.0))), "-45 -45 190 190");
        assert_eq!(area(&of_node(node(0, "", 3.5))), "-45 -45 200 190");
        // A text can be wider than its box.
        assert_eq!(
            area(&of_node(node(0, &"wide".repeat(20), 0.0))),
            "-315 -45 730 190"
        );
    }

    #[test]
    fn a_box_has_the_look_that_the_model_says() {
        let look = |change: fn(&mut Node)| {
            let mut node = node(0, "A", 0.0);
            change(&mut node);
            draw(&of_node(node))
        };
        let plain = look(|_| {});
        assert!(!plain.contains("dasharray") && !plain.contains("skewX"));
        assert!(plain.contains(r#"id="mono-"#) && !plain.contains(r#"id="mono-bold"#));
        assert!(!plain.contains("stroke-linecap"));

        let dashed = look(|node| node.border = Some(BorderStyle::Dashed));
        assert!(dashed.contains(r#"stroke-dasharray="6 4""#));
        let dotted = look(|node| node.border = Some(BorderStyle::Dotted));
        assert!(dotted.contains(r#"stroke-dasharray="1.5 3""#));
        let solid = look(|node| node.border = Some(BorderStyle::Solid));
        assert_eq!(solid, plain);

        assert!(look(|node| node.font = Some("bold".to_owned())).contains(r#"id="mono-bold"#));
        assert!(look(|node| node.font = Some("italic".to_owned())).contains("skewX(-14)"));
        let underlined = look(|node| node.font = Some("underline".to_owned()));
        let rects = |svg: &str| svg.matches("<rect").count();
        assert_eq!(rects(&underlined), rects(&plain) + 1);

        let icon = look(|node| node.icon = Some("minus".to_owned()));
        assert!(icon.contains(r#"<path d="M5 12h14"/></g>"#));
        // The box has the colour of lines, and its icon that of texts.
        let Palette { line, text, .. } = Palette::of(Theme::Light);
        let strokes = |svg: &str| [line, text].map(|c| svg.contains(&format!(r#"stroke="{c}""#)));
        assert_eq!(strokes(&icon), [true, true]);
        let red = look(|node| {
            node.icon = Some("minus".to_owned());
            node.color = Some("red".to_owned());
        });
        assert_eq!(strokes(&red), [false, false]);
        let flat = look(|node| node.frame.height = 0.0);
        assert_eq!(rects(&flat), rects(&plain) - 1);
        let unknown = look(|node| node.color = Some("url(#a)\"/>".to_owned()));
        assert_eq!(unknown, plain);
    }

    /// A connection in open space, 200 long.
    fn hop(id: &str, y: f64) -> Edge {
        Edge {
            id: id.to_owned(),
            label: id.to_owned(),
            pins: Some(Pins {
                a: Point { x: 0.0, y },
                b: Point { x: 200.0, y },
            }),
            ..Edge::default()
        }
    }

    #[test]
    fn a_connection_in_open_space_shows_its_state() {
        let look = |change: fn(&mut Edge)| {
            let mut edge = hop("wifi", 0.0);
            change(&mut edge);
            draw(&Scene {
                edges: vec![edge],
                ..Scene::default()
            })
        };
        let colors = Palette::of(Theme::Light);
        // The strokes of its line, its name and the pins at its ends, and the
        // fills of the ground, the name and the pins.
        let strokes = |svg: &str| {
            let document = Document::parse(svg).unwrap();
            let strokes = values(&document, "stroke").into_iter();
            strokes.map(str::to_owned).collect::<Vec<_>>()
        };
        let fills = |svg: &str| {
            let document = Document::parse(svg).unwrap();
            let rects = all(&document, "rect").map(|rect| rect.attribute("fill"));
            rects
                .map(|fill| fill.unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        let plain = look(|_| {});
        assert_eq!(strokes(&plain), [colors.line; 4]);
        let Palette { ground, tag, .. } = colors;
        assert_eq!(fills(&plain), [ground, tag, ground, ground]);
        assert!(!plain.contains("stroke-width"));

        let selected = look(|edge| {
            edge.selected = true;
            edge.tone = Some(Tone::Warning);
        });
        assert_eq!(strokes(&selected), [colors.accent; 4]);
        // Its line and pins. The outline of the name is as fine as the others.
        assert_eq!(selected.matches(r#"stroke-width="1.5""#).count(), 3);
        let accent = look(|edge| edge.tone = Some(Tone::Accent));
        assert_eq!(strokes(&accent), [colors.accent; 4]);
        assert!(!accent.contains("stroke-width"));

        let incomplete = look(|edge| {
            edge.status = Some(Status::Incomplete);
            edge.tone = Some(Tone::Warning);
        });
        assert_eq!(strokes(&incomplete), [colors.warning; 5]);
        assert!(incomplete.contains(icons::elements("circle-dashed")));
        assert_eq!(fills(&incomplete), [ground, tag, ground, ground]);
        let blocker = look(|edge| edge.status = Some(Status::Blocker));
        assert!(blocker.contains(icons::elements("triangle-exclamation-point")));
        assert_eq!(fills(&blocker), [ground, colors.blocker, ground, ground]);
    }

    #[test]
    fn a_caption_has_icons_and_words() {
        let part = |icon, text: Option<&str>, mono, tone| CaptionPart {
            icon,
            spoken: None,
            text: text.map(str::to_owned),
            mono,
            tone,
        };
        let mut edge = hop("wifi", 0.0);
        edge.caption = Some(Caption {
            parts: vec![
                part(Some("leaf"), None, false, Some(Tone::Success)),
                part(None, Some("wire"), true, None),
                part(
                    Some("link-2"),
                    Some("Off route"),
                    false,
                    Some(Tone::Warning),
                ),
            ],
            beside: false,
        });
        let svg = draw(&Scene {
            edges: vec![edge],
            ..Scene::default()
        });
        let document = Document::parse(&svg).unwrap();
        assert_eq!(
            values(&document, "aria-label"),
            ["wire", "Off route", "wifi"]
        );
        let colors = Palette::of(Theme::Light);
        let texts = document
            .descendants()
            .filter(|e| e.has_attribute("aria-label"));
        let texts: Vec<_> = texts.map(|text| text.attribute("fill").unwrap()).collect();
        assert_eq!(texts, [colors.muted, colors.warning, colors.text]);
        assert!(svg.contains(r#"id="sans-"#) && svg.contains(r#"id="mono-"#));
        for (icon, color) in [("leaf", colors.success), ("link-2", colors.warning)] {
            let shape = icons::elements(icon);
            let drawn = svg.lines().find(|line| line.contains(shape)).unwrap();
            assert!(drawn.contains(&format!(r#"stroke="{color}""#)), "{drawn}");
        }
    }

    #[test]
    fn what_stands_out_covers_the_end_that_it_shares() {
        let tones = [
            (true, None),
            (false, None),
            (false, Some(Tone::Accent)),
            (false, Some(Tone::Warning)),
        ];
        let edges = tones.map(|(selected, tone)| Edge {
            selected,
            tone,
            ..hop("wifi", 0.0)
        });
        let svg = draw(&Scene {
            edges: edges.to_vec(),
            ..Scene::default()
        });
        let document = Document::parse(&svg).unwrap();
        let pins = all(&document, "rect").filter(|rect| rect.attribute("width") == Some("7"));
        let colors = Palette::of(Theme::Light);
        let order = [colors.line, colors.warning, colors.accent, colors.accent];
        let order: Vec<_> = order.iter().flat_map(|color| [Some(*color); 2]).collect();
        assert_eq!(
            pins.map(|pin| pin.attribute("stroke")).collect::<Vec<_>>(),
            order
        );
        assert!(svg.trim_end().ends_with("stroke-width=\"1.5\"/>\n</svg>"));
    }

    #[test]
    fn lines_have_dashes_and_only_some_a_tip() {
        let line = |kind, tone, y: f64| Line {
            id: String::new(),
            kind,
            points: vec![Point { x: 0.0, y: 0.0 }, Point { x: 0.0, y }],
            tone,
        };
        let count = |kind, tone, y| {
            let svg = draw(&Scene {
                lines: vec![line(kind, tone, y)],
                ..Scene::default()
            });
            [
                r#"stroke-dasharray="2 4""#,
                r#"stroke-dasharray="4 4""#,
                r#"stroke-width="1.5""#,
                "<path d=",
            ]
            .map(|part| svg.matches(part).count())
        };
        let accent = Some(Tone::Accent);
        assert_eq!(count(LineKind::Guide, None, 50.0), [1, 0, 1, 1]);
        assert_eq!(count(LineKind::Realization, None, 50.0), [0, 1, 0, 2]);
        assert_eq!(count(LineKind::Realization, accent, 50.0), [0, 1, 2, 2]);
        // Nothing can be seen of a line without a length.
        assert_eq!(count(LineKind::Guide, accent, 0.0), [0; 4]);
    }

    #[test]
    fn a_note_is_set_as_its_markdown_says() {
        let svg = draw(&of_note(
            "plain  **bold** *leaning* ~~gone~~ `co  de`\n[link](https://example.com/?a=1&b=2)",
        ));
        let document = Document::parse(&svg).unwrap();
        let texts = [
            "plain ", "bold", " ", "leaning", " ", "gone", " ", "co  de", "link",
        ];
        assert_eq!(values(&document, "aria-label"), texts);
        for part in [
            r#"id="sans-bold-"#,
            "skewX(-9.4)",
            r#"rx="4""#,
            r#"id="mono-"#,
        ] {
            assert!(svg.contains(part), "{part}");
        }
        // The ground, the one of the code and the lines at `gone` and `link`.
        assert_eq!(all(&document, "rect").count(), 4);
        let [link] = &all(&document, "a").collect::<Vec<_>>()[..] else {
            panic!()
        };
        let href = link.attribute(("http://www.w3.org/1999/xlink", "href"));
        assert_eq!(href, Some("https://example.com/?a=1&b=2"));
    }

    #[test]
    fn what_is_cut_short_has_its_full_name_as_a_title() {
        let mut server = node(0, "server-in-…", 0.0);
        server.title = Some("site/server-in-the-basement".to_owned());
        let fiber = |end: &str, y| Edge {
            title: Some(format!("backbone-fiber-{end} · ethernet")),
            ..hop("backbone-f…", y)
        };
        let svg = draw(&Scene {
            nodes: vec![server, node(1, "client", 200.0)],
            edges: vec![fiber("east", 200.0), fiber("west", 260.0)],
            ..Scene::default()
        });
        let document = Document::parse(&svg).unwrap();
        // The first title is that of the picture.
        let titled = all(&document, "title").skip(1).map(|title| {
            let group = title.parent_element().unwrap();
            assert_eq!(group.first_element_child(), Some(title));
            let mut parts = group.descendants();
            let name = parts.find_map(|part| part.attribute("aria-label"));
            (title.text().unwrap(), name.unwrap())
        });
        assert_eq!(
            titled.collect::<Vec<_>>(),
            [
                ("site/server-in-the-basement", "server-in-…"),
                ("backbone-fiber-east · ethernet", "backbone-f…"),
                ("backbone-fiber-west · ethernet", "backbone-f…"),
            ]
        );
    }

    #[test]
    fn a_large_note_is_not_cut_off() {
        for text in ["`code`", "# *Wood*", "[jumpy](https://a.example)"] {
            let mut scene = of_note(text);
            scene.notes[0].scale = 20.0;
            let tree = Tree::from_str(&draw(&scene), &Options::default(), &Resolvers::default());
            let tree = tree.unwrap();
            let size = tree.size().to_int_size();
            let mut pixels = Pixmap::new(size.width(), size.height()).unwrap();
            resvg::render(&tree, Transform::default(), &mut pixels.as_mut());

            // The picture ends 40 units or more from everything in it.
            let ground = pixels.pixel(0, 0);
            let near = |at: u32, end: u32| at < 40 || at.saturating_add(40) >= end;
            let drawn = (0..size.height())
                .flat_map(|y| (0..size.width()).map(move |x| (x, y)))
                .filter(|&(x, y)| near(x, size.width()) || near(y, size.height()))
                .find(|&(x, y)| pixels.pixel(x, y) != ground);
            assert_eq!(drawn, None, "{text} in {size:?}");
        }
    }

    #[test]
    fn a_text_cannot_become_part_of_the_document() {
        let hostile =
            "</title><script>alert(1)</script>\" onload=\"alert(2)\" x='&amp;\u{0}\u{ffff}";
        let mut scene = of_node(node(0, hostile, 0.0));
        scene.nodes[0].title = Some(hostile.to_owned());
        scene.nodes[0].icon = Some(hostile.to_owned());
        scene.nodes[0].font = Some(hostile.to_owned());
        scene.notes.push(note(&format!("`{hostile}`")));
        scene.notes.push(note(&format!(
            "<https://example.com/\"onclick=\"{hostile}>"
        )));
        scene.notes.push(note("[a](javascript:alert(3))"));
        let mut edge = hop(hostile, 0.0);
        edge.title = Some(hostile.to_owned());
        edge.caption = Some(Caption {
            parts: vec![CaptionPart {
                text: Some(hostile.to_owned()),
                ..CaptionPart::default()
            }],
            beside: false,
        });
        scene.edges.push(edge);
        let drawing = Drawing::of(&scene);
        let svg = Picture::new(hostile, &drawing, LIGHT).unwrap().svg;
        let document = Document::parse(&svg).unwrap();
        for element in document.descendants().filter(roxmltree::Node::is_element) {
            let name = element.tag_name().name();
            assert!(name != "script", "{name}");
            for attribute in element.attributes() {
                assert!(!attribute.name().starts_with("on"), "{attribute:?}");
            }
        }
        let shown = hostile.trim_end_matches(['\u{0}', '\u{ffff}']);
        let titles: Vec<_> = all(&document, "title").map(|title| title.text()).collect();
        assert_eq!(titles, [Some(shown); 3]);
        assert_eq!(values(&document, "aria-label")[0], shown);
        assert!(!svg.contains(r#"href="javascript"#));
    }

    #[test]
    fn white_space_and_control_characters_are_drawn_as_in_a_browser() {
        let svg = draw(&of_node(node(0, " a\n\t b\u{7} ", 0.0)));
        let document = Document::parse(&svg).unwrap();
        assert_eq!(values(&document, "aria-label"), ["a b"]);
        assert_eq!(all(&document, "use").count(), 3);

        // Only the spaces that a browser would drop are gone, also where the
        // text changes its look.
        for (note, shown) in [
            ("a  **b**  c\u{a0}\u{a0}d", "a b c\u{a0}\u{a0}d"),
            ("`a  b` c  `d`", "a  b c d"),
        ] {
            let svg = draw(&of_note(note));
            let document = Document::parse(&svg).unwrap();
            assert_eq!(values(&document, "aria-label").concat(), shown);
        }
    }

    #[test]
    fn the_theme_and_the_grid_can_be_chosen() {
        let scene = of_node(node(0, "A", 0.0));
        let draw = |theme, grid| try_draw(&scene, Look { theme, grid }).unwrap();
        let dark = draw(Theme::Dark, false);
        assert!(dark.contains("#0a0a0a") && !dark.contains("#f7f7f7"));
        assert!(!dark.contains("pattern"));
        let dark = draw(Theme::Dark, true);
        assert!(dark.contains(r#"<pattern id="grid-dark""#));
        assert!(dark.contains(r#"fill="url(#grid-dark)""#));
    }

    #[test]
    fn a_picture_does_not_reach_too_far() {
        let mut far = node(0, "A", 900_000.0);
        assert!(try_draw(&of_node(far.clone()), LIGHT).is_ok());
        for x in [1e7, -1e7, 1e300, f64::MAX, f64::INFINITY] {
            far.frame.x = x;
            let result = try_draw(&of_node(far.clone()), LIGHT);
            assert!(matches!(result, Err(PictureError::Size)), "{x}");
        }
        far.frame.x = 0.0;
        far.frame.height = 1e300;
        assert!(try_draw(&of_node(far), LIGHT).is_err());
    }
}
