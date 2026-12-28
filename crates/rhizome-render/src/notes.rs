//! The text of a note: Markdown, laid out as lines of styled runs.
//!
//! Headings, lists, quotes, code, links and emphasis are drawn; tables, images
//! and raw HTML become plain text. A line of the source is a line of the note.

use crate::geometry::{Point, Rect, count};
use crate::tag::letters;
use pulldown_cmark::{Event, HeadingLevel, LinkType, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use std::collections::BTreeMap;
use std::ops::Range;

/// Font size of a note at scale 1, except in its headings.
const NOTE_FONT: f64 = 12.0;
/// Distance between its lines.
const NOTE_LINE: f64 = 16.0;
/// Width of one step of indentation.
const NOTE_INDENT: f64 = 12.0;
/// Width to allow for a letter, as a share of its font size.
const NOTE_LETTER_EM: f64 = 0.5;
/// Lists nested deeper than this are drawn like the last level.
const MAX_LIST_INDENT: usize = 2;
/// The same for quotes, which can also hold a list or stand in one.
const MAX_INDENT: usize = 3;

/// How a run of a note's text is set.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Note"))]
#[serde(rename_all = "lowercase")]
pub enum Mark {
    /// Heavier.
    Bold,
    /// Slanted.
    Italic,
    /// Struck through.
    Strike,
    /// In the monospace font.
    Code,
    /// Coloured and underlined.
    Link,
}

/// A piece of a line that is set in one way.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Note"))]
pub struct Run {
    /// The text without its Markdown.
    pub text: String,
    /// Sorted, each one once.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteMark[]"))]
    pub marks: Vec<Mark>,
    /// Where a link leads, if it is safe to open: an `http`, `https` or
    /// `mailto` address.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub href: Option<String>,
}

/// One line of a note, as it is at scale 1.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct NoteLine {
    /// Empty for a blank line.
    #[cfg_attr(feature = "typescript", tsify(type = "NoteRun[]"))]
    pub runs: Vec<Run>,
    /// Its left end on the baseline, from where the note is.
    #[cfg_attr(feature = "typescript", tsify(type = "ScenePoint"))]
    pub start: Point,
    /// Font size.
    pub font: f64,
    /// Whether the line belongs to a block of code.
    pub code_block: bool,
}

impl Run {
    /// Whether the run is set in the way that `mark` says.
    #[must_use]
    pub fn has(&self, mark: Mark) -> bool {
        self.marks.contains(&mark)
    }
}

/// The area that a note at (`x`, `y`) covers. It allows a fixed width for each
/// letter, so it needs no font.
#[must_use]
pub fn bounds(lines: &[NoteLine], x: f64, y: f64, scale: f64) -> Rect {
    let width = lines
        .iter()
        .map(|line| {
            let letters: f64 = line.runs.iter().map(|run| letters(&run.text)).sum();
            let text = letters * NOTE_LETTER_EM * line.font;
            let end = (line.start.x + text) * scale;
            end + 14.0
        })
        .fold(40.0, f64::max);
    let height = count(lines.len()) * NOTE_LINE * scale;
    let above = NOTE_LINE * scale;
    Rect {
        x: x - 4.0,
        y: y - above,
        width,
        height: height + 8.0,
    }
}

/// Lays out `text`. There is always at least one line.
#[must_use]
pub fn lines(text: &str) -> Vec<NoteLine> {
    let options =
        Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS;
    let mut layout = Layout::new(text);
    for (event, range) in Parser::new_ext(text, options).into_offset_iter() {
        layout.read(event, &range);
    }
    layout.finish()
}

/// What a block stands in.
enum Around {
    /// The note itself.
    Note,
    Quote,
    /// The number of the next item, in a numbered list.
    List(Option<u64>),
    /// What to put in front of the next line: the bullet or number at first,
    /// then two spaces in front of each further block.
    Item(Option<String>),
}

struct Frame {
    around: Around,
    /// Where the last block in it ended, unless that was a heading, which
    /// stands right above what follows it.
    last_end: Option<usize>,
    empty: bool,
}

/// The block whose text is being read.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Block {
    Text,
    /// A block of code or HTML, whose text comes line by line.
    Verbatim,
    /// A table, whose cells are joined into plain text.
    Table,
}

struct Layout<'a> {
    text: &'a str,
    lines: Vec<NoteLine>,
    /// Outermost first.
    frames: Vec<Frame>,
    block: Option<Block>,
    /// How often each mark is open.
    open: BTreeMap<Mark, usize>,
    /// The marks of the whole line: bold in a heading, italic in a quote.
    line_marks: Vec<Mark>,
    href: Option<String>,
    /// Font size of the block.
    font: f64,
    /// The text of a [`Block::Verbatim`].
    verbatim: String,
    /// Whether the next cell of a [`Block::Table`] is the first in its row.
    first_cell: bool,
    /// Where the last piece of text ended.
    text_end: usize,
}

impl<'a> Layout<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            text,
            lines: Vec::new(),
            frames: vec![Frame {
                around: Around::Note,
                last_end: Some(0),
                empty: true,
            }],
            block: None,
            open: BTreeMap::new(),
            line_marks: Vec::new(),
            href: None,
            font: NOTE_FONT,
            verbatim: String::new(),
            first_cell: false,
            text_end: 0,
        }
    }

    fn read(&mut self, event: Event<'_>, range: &Range<usize>) {
        match event {
            Event::Start(tag) => self.start(tag, range),
            Event::End(tag) => self.end(tag, range),
            Event::Rule => {
                self.begin(Block::Text, range.start);
                self.push("───");
                self.finish_block(range.end);
            }
            Event::SoftBreak | Event::HardBreak => self.new_line(),
            Event::Code(text) => {
                self.begin_if_none(range.start);
                self.open(Mark::Code);
                self.push(&text);
                self.close(Mark::Code);
                self.text_end = range.end;
            }
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                if self.block == Some(Block::Verbatim) {
                    self.verbatim.push_str(&text);
                } else {
                    self.begin_if_none(range.start);
                    self.push(&text);
                    self.text_end = range.end;
                }
            }
            // The box of a task is not drawn; the rest needs extensions that
            // are off.
            Event::TaskListMarker(_)
            | Event::InlineMath(_)
            | Event::DisplayMath(_)
            | Event::FootnoteReference(_) => {}
        }
    }

    fn start(&mut self, tag: Tag<'_>, range: &Range<usize>) {
        match tag {
            Tag::Paragraph => self.begin(Block::Text, range.start),
            Tag::Heading { level, .. } => {
                self.separate(range.start);
                self.font = NOTE_FONT
                    * match level {
                        HeadingLevel::H1 => 1.5,
                        HeadingLevel::H2 => 1.3,
                        HeadingLevel::H3 => 1.15,
                        _ => 1.0,
                    };
                self.open(Mark::Bold);
                self.begin_here(Block::Text);
            }
            Tag::CodeBlock(_) | Tag::HtmlBlock => {
                self.separate(range.start);
                self.verbatim.clear();
                self.line_marks = self.marks();
                self.block = Some(Block::Verbatim);
            }
            Tag::Table(_) => {
                self.separate(range.start);
                self.line_marks = self.marks();
                self.block = Some(Block::Table);
            }
            Tag::TableHead | Tag::TableRow => {
                self.new_line();
                self.first_cell = true;
            }
            Tag::TableCell => {
                if !std::mem::take(&mut self.first_cell) {
                    self.push(" | ");
                }
            }
            Tag::BlockQuote(_) => {
                self.separate(range.start);
                self.enter(Around::Quote);
                self.open(Mark::Italic);
            }
            Tag::List(first) => {
                self.finish_text();
                self.separate(range.start);
                // The first item carries the only bullet of an item that
                // starts with a list.
                if let Some(Around::Item(prefix)) = self.innermost() {
                    *prefix = None;
                }
                self.enter(Around::List(first));
            }
            Tag::Item => {
                let bullet = match self.innermost() {
                    Some(Around::List(Some(number))) => {
                        let bullet = format!("{number}. ");
                        *number = number.saturating_add(1);
                        bullet
                    }
                    _ => "• ".to_owned(),
                };
                self.enter(Around::Item(Some(bullet)));
            }
            Tag::Strong => {
                self.begin_if_none(range.start);
                self.open(Mark::Bold);
            }
            Tag::Emphasis => {
                self.begin_if_none(range.start);
                self.open(Mark::Italic);
            }
            Tag::Strikethrough => {
                self.begin_if_none(range.start);
                self.open(Mark::Strike);
            }
            Tag::Link {
                link_type,
                dest_url,
                ..
            } => {
                self.begin_if_none(range.start);
                self.open(Mark::Link);
                self.href = if link_type == LinkType::Email {
                    Some(format!("mailto:{dest_url}"))
                } else {
                    safe_href(&dest_url)
                };
            }
            // An image is drawn as its description.
            _ => {}
        }
    }

    fn end(&mut self, tag: TagEnd, range: &Range<usize>) {
        match tag {
            TagEnd::Paragraph | TagEnd::Table => self.finish_block(range.end),
            TagEnd::Heading(_) => {
                self.finish_block(range.end);
                self.close(Mark::Bold);
                self.font = NOTE_FONT;
                if let Some(frame) = self.frames.last_mut() {
                    frame.last_end = None;
                }
            }
            TagEnd::CodeBlock => {
                let code = std::mem::take(&mut self.verbatim);
                self.open(Mark::Code);
                for row in code.strip_suffix('\n').unwrap_or(&code).split('\n') {
                    self.new_line();
                    if let Some(line) = self.lines.last_mut() {
                        line.code_block = true;
                    }
                    self.push(row);
                }
                self.close(Mark::Code);
                self.finish_block(range.end);
            }
            TagEnd::HtmlBlock => {
                let html = std::mem::take(&mut self.verbatim);
                self.new_line();
                self.push(html.trim_end());
                self.finish_block(range.end);
            }
            TagEnd::BlockQuote(_) => {
                if self.frames.last().is_some_and(|frame| frame.empty) {
                    self.begin(Block::Text, range.start);
                }
                self.leave(range.end);
                self.close(Mark::Italic);
            }
            TagEnd::List(_) => self.leave(range.end),
            TagEnd::Item => {
                self.finish_text();
                self.leave(range.end);
            }
            TagEnd::Strong => self.close(Mark::Bold),
            TagEnd::Emphasis => self.close(Mark::Italic),
            TagEnd::Strikethrough => self.close(Mark::Strike),
            TagEnd::Link => {
                self.close(Mark::Link);
                self.href = None;
            }
            _ => {}
        }
    }

    fn finish(mut self) -> Vec<NoteLine> {
        self.separate(self.text.len());
        if self.lines.is_empty() {
            self.new_line();
        }
        for line in &mut self.lines {
            line.runs = std::mem::take(&mut line.runs)
                .into_iter()
                .flat_map(with_bare_links)
                .collect();
        }
        self.lines
    }

    fn innermost(&mut self) -> Option<&mut Around> {
        self.frames.last_mut().map(|frame| &mut frame.around)
    }

    fn enter(&mut self, around: Around) {
        self.frames.push(Frame {
            around,
            last_end: None,
            empty: true,
        });
    }

    fn leave(&mut self, end: usize) {
        self.frames.pop();
        self.finish_block(end);
    }

    fn open(&mut self, mark: Mark) {
        let times = self.open.entry(mark).or_default();
        *times = times.saturating_add(1);
    }

    fn close(&mut self, mark: Mark) {
        if let Some(times) = self.open.get_mut(&mark) {
            *times = times.saturating_sub(1);
        }
    }

    fn marks(&self) -> Vec<Mark> {
        self.open
            .iter()
            .filter(|(_, times)| **times > 0)
            .map(|(mark, _)| *mark)
            .collect()
    }

    /// Prepares for a block at `start`: a gap in the source above it becomes a
    /// blank line, and in an item it gets its prefix.
    fn separate(&mut self, start: usize) {
        let gap = self
            .frames
            .last()
            .and_then(|frame| self.text.get(frame.last_end?..start))
            .unwrap_or_default();
        // The first line break ends the block above; the note has none.
        let breaks = gap.matches('\n').count();
        let needed = if self.lines.is_empty() { 1 } else { 2 };
        if breaks >= needed {
            self.line_marks = self.marks();
            self.next_block();
            self.new_line();
        }
        self.next_block();
    }

    /// Two spaces go in front of a block in an item that has had its bullet.
    fn next_block(&mut self) {
        if let Some(frame) = self.frames.last_mut() {
            if let Around::Item(prefix) = &mut frame.around {
                prefix.get_or_insert_with(|| "  ".to_owned());
            }
            frame.empty = false;
        }
    }

    fn begin(&mut self, block: Block, start: usize) {
        self.separate(start);
        self.begin_here(block);
    }

    fn begin_here(&mut self, block: Block) {
        self.line_marks = self.marks();
        self.block = Some(block);
        self.new_line();
    }

    /// The text of an item can come without a paragraph around it.
    fn begin_if_none(&mut self, start: usize) {
        if self.block.is_none() {
            self.begin(Block::Text, start);
        }
    }

    /// Ends the text of an item that came without a paragraph.
    fn finish_text(&mut self) {
        if self.block.is_some() {
            self.finish_block(self.text_end);
        }
    }

    fn finish_block(&mut self, end: usize) {
        self.block = None;
        let end = self.text.get(..end).unwrap_or_default().trim_end().len();
        if let Some(frame) = self.frames.last_mut() {
            frame.last_end = Some(end);
        }
    }

    /// Starts a line, with the bars of quotes and the bullets in front of it.
    fn new_line(&mut self) {
        let (mut prefix, mut quotes, mut lists) = (String::new(), 0_usize, 0_usize);
        let mut in_item = false;
        for frame in &mut self.frames {
            match &mut frame.around {
                Around::Quote => {
                    quotes = quotes.saturating_add(1);
                    if quotes <= MAX_INDENT {
                        prefix.push_str("│ ");
                    }
                }
                Around::Item(text) => prefix.push_str(&text.take().unwrap_or_default()),
                Around::List(_) if in_item => lists = lists.saturating_add(1),
                Around::Note | Around::List(_) => {}
            }
            in_item = matches!(frame.around, Around::Item(_));
        }
        let indent = lists
            .min(MAX_LIST_INDENT)
            .saturating_add(quotes)
            .min(MAX_INDENT);
        self.lines.push(NoteLine {
            runs: Vec::new(),
            start: Point {
                x: count(indent) * NOTE_INDENT,
                y: count(self.lines.len()) * NOTE_LINE,
            },
            font: self.font,
            code_block: false,
        });
        self.push_run(&prefix, self.line_marks.clone(), None);
    }

    /// Adds text to the last line.
    fn push(&mut self, text: &str) {
        if self.block == Some(Block::Table) {
            self.push_run(text, self.line_marks.clone(), None);
        } else {
            self.push_run(text, self.marks(), self.href.clone());
        }
    }

    fn push_run(&mut self, text: &str, marks: Vec<Mark>, href: Option<String>) {
        let Some(line) = self.lines.last_mut() else {
            return;
        };
        if text.is_empty() {
            return;
        }
        match line.runs.last_mut() {
            Some(run) if run.marks == marks && run.href == href => run.text.push_str(text),
            _ => line.runs.push(Run {
                text: text.to_owned(),
                marks,
                href,
            }),
        }
    }
}

/// `href` when a picture may link to it. Anything but a web or a mail address
/// is drawn as a link that leads nowhere.
fn safe_href(href: &str) -> Option<String> {
    let href = href.trim();
    let (scheme, rest) = href.split_once(':')?;
    let safe = ["http", "https", "mailto"]
        .iter()
        .any(|safe| scheme.eq_ignore_ascii_case(safe));
    (safe && !rest.is_empty()).then(|| href.to_owned())
}

/// Turns the web and mail addresses in a run into links, as GitHub does with
/// those that are not marked up as one.
fn with_bare_links(run: Run) -> Vec<Run> {
    if run.has(Mark::Code) || run.has(Mark::Link) {
        return vec![run];
    }
    let Run { text, marks, .. } = run;
    let plain_run = |text: String| Run {
        text,
        marks: marks.clone(),
        href: None,
    };
    let mut runs = Vec::new();
    let mut plain = String::new();
    let mut rest = text.as_str();
    while let Some(next) = rest.chars().next() {
        let Some((address, href)) = bare_link(plain.chars().next_back(), rest) else {
            plain.push(next);
            rest = rest.get(next.len_utf8()..).unwrap_or_default();
            continue;
        };
        if !plain.is_empty() {
            runs.push(plain_run(std::mem::take(&mut plain)));
        }
        let mut link = plain_run(address.to_owned());
        link.marks.push(Mark::Link);
        link.href = Some(href);
        runs.push(link);
        rest = rest.get(address.len()..).unwrap_or_default();
    }
    if !plain.is_empty() {
        runs.push(plain_run(plain));
    }
    runs
}

/// The address that `text` starts with, and where it leads. `before` is what
/// stands in front of it.
fn bare_link(before: Option<char>, text: &str) -> Option<(&str, String)> {
    let is_web = |start: &str| {
        text.split_at_checked(start.len())
            .is_some_and(|(first, host)| {
                first.eq_ignore_ascii_case(start)
                    && host.starts_with(|c: char| c.is_ascii_alphanumeric())
            })
    };
    let ends_word = |c: char| c.is_whitespace() || "*_~(".contains(c);
    if (is_web("https://") || is_web("http://")) && before.is_none_or(|c| !c.is_ascii_alphabetic())
    {
        let address = web_address(text);
        Some((address, address.to_owned()))
    } else if is_web("www.") && before.is_none_or(ends_word) {
        let address = web_address(text);
        Some((address, format!("http://{address}")))
    } else if before.is_none_or(|c| !in_mail_name(c)) {
        let address = mail_address(text)?;
        Some((address, format!("mailto:{address}")))
    } else {
        // Inside a name that was looked at from its start.
        None
    }
}

/// `text` up to where a web address ends, without the punctuation that ends the
/// sentence around it.
fn web_address(text: &str) -> &str {
    let end = text
        .find(|c: char| c.is_whitespace() || c == '<')
        .unwrap_or(text.len());
    let mut address = text.get(..end).unwrap_or_default();
    let opened = address.matches('(').count();
    let mut unmatched = address.matches(')').count().saturating_sub(opened);
    loop {
        address = address.trim_end_matches(|c| "?!.,:;*_~'\"".contains(c));
        match address.strip_suffix(')') {
            Some(shorter) if unmatched > 0 => {
                address = shorter;
                unmatched = unmatched.saturating_sub(1);
            }
            _ => return address,
        }
    }
}

/// Whether `c` can be in front of the `@` of a mail address.
fn in_mail_name(c: char) -> bool {
    c.is_ascii_alphanumeric() || "._+-".contains(c)
}

/// The mail address that `text` starts with.
fn mail_address(text: &str) -> Option<&str> {
    let domain = text.trim_start_matches(in_mail_name).strip_prefix('@')?;
    let after = domain.trim_start_matches(|c| in_mail_name(c) && c != '+');
    let end = text.len().saturating_sub(after.len());
    let address = text.get(..end)?.trim_end_matches('.');
    let (name, domain) = address.split_once('@')?;
    let is_whole = !name.is_empty()
        && domain.contains('.')
        && !domain.split('.').any(str::is_empty)
        && !domain.ends_with(['-', '_']);
    is_whole.then_some(address)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Num;

    /// Each line as text: two dots per step of indentation, and the marks of a
    /// run in front of it.
    fn shown(text: &str) -> Vec<String> {
        lines(text)
            .iter()
            .map(|line| {
                let runs = line.runs.iter().map(|run| {
                    if run.marks.is_empty() {
                        run.text.clone()
                    } else {
                        format!("{:?}({})", run.marks, run.text)
                    }
                });
                let steps = (0..MAX_INDENT).filter(|n| count(*n) * NOTE_INDENT < line.start.x);
                "..".repeat(steps.count()) + &runs.collect::<String>()
            })
            .collect()
    }

    #[test]
    fn a_line_of_the_source_is_a_line_of_the_note() {
        assert_eq!(shown("one\ntwo  \nthree"), ["one", "two", "three"]);
        assert_eq!(shown(""), [""]);
        assert_eq!(shown("   "), [""]);
    }

    #[test]
    fn a_gap_between_blocks_is_one_blank_line() {
        assert_eq!(shown("a\n\n\n\nb"), ["a", "", "b"]);
        assert_eq!(shown("a\n- b"), ["a", "• b"]);
        assert_eq!(shown("a\n\n---\nb"), ["a", "", "───", "b"]);
        assert_eq!(shown("\na\n\n"), ["", "a", ""]);
        assert_eq!(shown("a\n"), ["a"]);
    }

    #[test]
    fn a_heading_is_bold_and_larger_and_stands_right_above_its_text() {
        let note = lines("# One\n\ntext\n\n### Three\n#### Four");
        let sizes: Vec<_> = note.iter().map(|line| Num(line.font).to_string()).collect();
        assert_eq!(sizes, ["18", "12", "12", "13.8", "12"]);
        assert_eq!(
            shown("# One\n\ntext"),
            ["[Bold](One)", "text"],
            "no blank line below a heading"
        );
        assert_eq!(shown("# One\n\n## Two"), ["[Bold](One)", "[Bold](Two)"]);
        assert_eq!(shown("One\n===\ntext"), ["[Bold](One)", "text"]);
    }

    #[test]
    fn lines_are_a_fixed_distance_apart() {
        let starts: Vec<_> = lines("# One\n> two\n> - three")
            .iter()
            .map(|line| line.start.to_string())
            .collect();
        assert_eq!(starts, ["0,0", "12,16", "12,32"]);
    }

    #[test]
    fn marks_add_up() {
        assert_eq!(
            shown("a **b *c*** ~~d~~ `e`"),
            ["a [Bold](b )[Bold, Italic](c) [Strike](d) [Code](e)"]
        );
    }

    #[test]
    fn lists_are_bulleted_numbered_and_nested() {
        assert_eq!(shown("- a\n- b"), ["• a", "• b"]);
        assert_eq!(shown("- a\n\n- b"), ["• a", "• b"]);
        assert_eq!(shown("3. a\n4. b"), ["3. a", "4. b"]);
        assert_eq!(shown("- [ ] a\n- [x] b"), ["• a", "• b"]);
        assert_eq!(shown("- **a** b"), ["• [Bold](a) b"]);
        assert_eq!(
            shown("- a\n  - b\n    - c\n      - d"),
            ["• a", "..• b", "....• c", "....• d"]
        );
        assert_eq!(shown("- a\n\n  b\n- c"), ["• a", "  ", "  b", "• c"]);
        assert_eq!(shown("- a\n  b\n- - c"), ["• a", "b", "..• c"]);
    }

    #[test]
    fn a_quote_has_a_bar_on_every_line() {
        assert_eq!(
            shown("> a\nb\n>\n> - c"),
            [
                "..[Italic](│ a)",
                "..[Italic](│ b)",
                "..[Italic](│ )",
                "..[Italic](│ • c)"
            ]
        );
        assert_eq!(shown(">"), ["..[Italic](│ )"]);
        assert_eq!(shown("- > a"), ["..[Italic](• │ a)"]);
        // The fourth level looks like the third.
        assert_eq!(shown(">>>> a"), ["......[Italic](│ │ │ a)"]);
    }

    #[test]
    fn code_keeps_its_lines_and_is_not_marked_up() {
        let note = lines("```\nlet *a* = 1;\n\n  b\n```\ntext");
        assert!(note[0].code_block && note[2].code_block && !note[3].code_block);
        assert_eq!(
            shown("```\nlet *a* = 1;\n\n  b\n```\ntext"),
            ["[Code](let *a* = 1;)", "", "[Code](  b)", "text"]
        );
    }

    #[test]
    fn an_empty_cell_keeps_its_place_in_the_table() {
        assert_eq!(
            shown("|   | b | c |\n|---|---|---|\n|   | 42 | |\n| 1 |\n| | | |"),
            [" | b | c", " | 42 | ", "1 |  | ", " |  | "]
        );
    }

    #[test]
    fn tables_images_and_html_become_plain_text() {
        assert_eq!(
            shown("| a | **b** |\n|---|---|\n| 1 | 2 |"),
            ["a | b", "1 | 2"]
        );
        assert_eq!(shown("![a rack](x.png)"), ["a rack"]);
        assert_eq!(shown("a <b>c</b>"), ["a <b>c</b>"]);
        assert_eq!(shown("<div>a</div>"), ["<div>a</div>"]);
    }

    #[test]
    fn definitions_of_links_are_not_shown() {
        assert_eq!(
            shown("see [r]\n[^1]\n\n[r]: https://a.example\n[^1]: note"),
            ["see [Link](r)", "[Link](^1)", ""]
        );
    }

    #[test]
    fn letters_with_a_meaning_in_html_are_kept() {
        let text = r#"a & b < c > d "q" 'e'"#;
        assert_eq!(shown(text), [text]);
        assert_eq!(shown("a &amp; b"), ["a & b"]);
    }

    #[test]
    fn unfinished_markdown_is_text() {
        assert_eq!(
            shown("**open\n\n#\n\n-\n\n[bad]("),
            ["**open", "", "", "", "[bad]("]
        );
        assert_eq!(shown("```\na"), ["[Code](a)"]);
    }

    #[test]
    fn only_web_and_mail_addresses_can_be_opened() {
        let href = |text: &str| lines(text)[0].runs[0].href.clone();
        assert_eq!(
            href("[a](https://a.example/x)").as_deref(),
            Some("https://a.example/x")
        );
        assert_eq!(href("<a@b.example>").as_deref(), Some("mailto:a@b.example"));
        for unsafe_link in ["[a](javascript:alert)", "[a](docs/a.md)", "[a](https:)"] {
            assert_eq!(href(unsafe_link), None, "{unsafe_link}");
            assert_eq!(shown(unsafe_link), ["[Link](a)"], "{unsafe_link}");
        }
    }

    #[test]
    fn a_bare_web_address_is_a_link() {
        assert_eq!(
            shown("see https://a.example/b_c (or www.d.example)."),
            ["see [Link](https://a.example/b_c) (or [Link](www.d.example))."]
        );
        assert_eq!(
            lines("www.d.example")[0].runs[0].href.as_deref(),
            Some("http://www.d.example")
        );
        assert_eq!(
            shown("https://a.example/b_(c)!"),
            ["[Link](https://a.example/b_(c))!"]
        );
        assert_eq!(
            shown("Https://a.example, \"http://b.example\" and docs:https://c.example"),
            [
                "[Link](Https://a.example), \"[Link](http://b.example)\" and \
              docs:[Link](https://c.example)"
            ]
        );
        for plain in [
            "xhttps://a.example",
            "https://",
            "www.",
            "x.www.a.example",
            "`https://a.example`",
        ] {
            assert!(!shown(plain)[0].contains("Link"), "{plain}");
        }
    }

    #[test]
    fn a_bare_mail_address_is_a_link() {
        assert_eq!(
            shown("Contact ops@example.com."),
            ["Contact [Link](ops@example.com)."]
        );
        assert_eq!(
            lines("ops@example.com")[0].runs[0].href.as_deref(),
            Some("mailto:ops@example.com")
        );
        assert_eq!(
            shown("(a.b-c_d+e@mail-1.example.com),**f@g.example**"),
            ["([Link](a.b-c_d+e@mail-1.example.com)),[Bold, Link](f@g.example)"]
        );
        assert_eq!(
            shown("`ops@example.com` or ops@example.com"),
            ["[Code](ops@example.com) or [Link](ops@example.com)"]
        );
        assert_eq!(
            shown("```\nops@example.com\n```"),
            ["[Code](ops@example.com)"]
        );
        for plain in [
            "ops@example",
            "ops@example.",
            "ops@example..com",
            "ops@example.com-",
            "ops @example.com",
            "ops@@example.com",
        ] {
            assert_eq!(shown(plain), [plain]);
        }
        // Part of a web address.
        assert_eq!(
            shown("https://ops@example.com/x"),
            ["[Link](https://ops@example.com/x)"]
        );
    }

    #[test]
    fn bounds_allow_a_fixed_width_for_each_letter() {
        let area = bounds(&lines("# ab\n- abcdefghij"), 100.0, 50.0, 2.0);
        assert_eq!(
            area,
            Rect {
                x: 96.0,
                y: 18.0,
                width: 158.0,
                height: 72.0
            }
        );
        // A short note is still wide enough to grab.
        let smallest = bounds(&lines("a"), 0.0, 0.0, 1.0);
        assert!((smallest.width - 40.0).abs() < 1e-9);
    }
}
