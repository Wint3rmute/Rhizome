//! Where the lines, arrowheads and texts of a diagram go.
//!
//! Lengths are in canvas units: one unit is one pixel of the web app at 100%
//! zoom. `y` points down.

use crate::tag::{TAG_HEIGHT, mono_width};
use rhizome_core::{ConnectionSide, FontSize};
use serde::{Deserialize, Serialize};
use std::fmt;

/// Size of a component's label at the default [`FontSize`].
pub(crate) const LABEL_FONT: f64 = 13.0;
/// Space between a label or an icon and the edges of the box around it.
const LABEL_INSET: f64 = 8.0;
/// Size of the icon in a row with the label, at the top of the box.
const ICON_IN_ROW: f64 = 14.0;
/// Size of the icon above the label, in the middle of the box.
const ICON_ABOVE: f64 = 18.0;
const ICON_GAP: f64 = 4.0;
/// How far the icon goes up and the label goes down from the middle of the box
/// to make room for each other.
const ICON_LIFT: f64 = 20.0;
const LABEL_DROP: f64 = 10.0;
/// From the top of a label down to its baseline, in em. That is a little more
/// than the height of a capital letter.
const TOP_TO_BASELINE_EM: f64 = 0.816;
/// From the middle of a label down to its baseline, in em.
const MIDDLE_TO_BASELINE_EM: f64 = 0.2908;

/// Length of an arrowhead along the line, and half of its width.
pub(crate) const ARROW_LENGTH: f64 = 8.0;
pub(crate) const ARROW_HALF_WIDTH: f64 = 3.0;
/// Radius of the corners of a line.
const CORNER_RADIUS: f64 = 10.0;
/// Height of an open tip, and half of its width.
const TIP_HEIGHT: f64 = 5.0;
const TIP_HALF_WIDTH: f64 = 4.0;
/// Two ends no further apart than this are joined by a straight line.
const STRAIGHT: f64 = 0.5;
/// Least distance of a port from a corner, as a share of the side it is on.
pub(crate) const PORT_INSET: f64 = 0.08;
/// Side of the square at the end of a connection in open space.
const PIN_SIZE: f64 = 7.0;

/// A point on the canvas.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Point {
    /// Distance from the origin to the right.
    pub x: f64,
    /// Distance from the origin downwards.
    pub y: f64,
}

/// An upright rectangle.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Rect {
    /// Left edge.
    pub x: f64,
    /// Top edge.
    pub y: f64,
    /// Distance from the left to the right edge.
    pub width: f64,
    /// Distance from the top to the bottom edge.
    pub height: f64,
}

/// How a component's label is placed in its box.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum TextAlign {
    /// In the middle of the box.
    #[default]
    Center,
    /// In the middle of the top edge.
    TopCenter,
    /// In the top left corner.
    TopLeft,
}

/// Where an icon goes, and how wide and high it is.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct IconSpot {
    /// Left edge.
    pub x: f64,
    /// Top edge.
    pub y: f64,
    /// Width and height.
    pub size: f64,
}

/// The part of a text that sits on its [`TextSpot`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum TextAnchor {
    /// The left end.
    Start,
    /// The middle.
    Middle,
}

/// Where a line of text goes.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct TextSpot {
    /// Where the `anchor` of the text is.
    pub x: f64,
    /// Its baseline.
    pub y: f64,
    /// Which part of the text is at `x`.
    pub anchor: TextAnchor,
    /// Font size.
    pub font: f64,
}

/// Where a component's icon and label go, from the top left of its box.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct LabelLayout {
    /// `None` for a component without an icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub icon: Option<IconSpot>,
    /// The label.
    pub text: TextSpot,
}

/// A direction in which a line can run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Axis {
    Horizontal,
    Vertical,
}

/// A place on the outline of a box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Anchor {
    pub(crate) at: Point,
    pub(crate) side: ConnectionSide,
}

/// What covers a line at one of its ends.
#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct End {
    /// The name tag of a port: the side of the box it hangs from, its width.
    pub(crate) tag: Option<(ConnectionSide, f64)>,
    pub(crate) arrow: bool,
}

/// How a connection runs from `a` to `b`: straight, around one corner when it
/// arrives on another axis than it leaves on, or around two.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Route {
    pub(crate) a: Point,
    pub(crate) b: Point,
    pub(crate) leave: Axis,
    pub(crate) arrive: Axis,
}

/// A number as the pictures spell it: with three decimals at most.
pub(crate) struct Num(pub(crate) f64);

impl fmt::Display for Num {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let rounded = (self.0 * 1000.0).round() / 1000.0;
        // An animation writes thousands of numbers for each of its frames, and
        // this is faster than `{}`.
        let mut buffer = zmij::Buffer::new();
        // Adding zero makes a negative zero positive.
        let number = buffer.format(rounded + 0.0);
        f.write_str(number.strip_suffix(".0").unwrap_or(number))
    }
}

impl fmt::Display for Point {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{},{}", Num(self.x), Num(self.y))
    }
}

/// `n` as a coordinate.
pub(crate) fn count(n: usize) -> f64 {
    f64::from(u32::try_from(n).unwrap_or(u32::MAX))
}

/// Where the tag at `at` is drawn. It hangs into the box from the `side` that
/// a port is on; without one, it is centred.
pub(crate) fn tag_rect(at: Point, side: Option<ConnectionSide>, width: f64) -> Rect {
    let x = match side {
        Some(ConnectionSide::Left) => at.x,
        Some(ConnectionSide::Right) => at.x - width,
        _ => at.x - width / 2.0,
    };
    let y = match side {
        Some(ConnectionSide::Top) => at.y,
        Some(ConnectionSide::Bottom) => at.y - TAG_HEIGHT,
        _ => at.y - TAG_HEIGHT / 2.0,
    };
    Rect {
        x,
        y,
        width,
        height: TAG_HEIGHT,
    }
}

/// The square that marks the end of a connection in open space.
pub(crate) const fn pin_rect(at: Point) -> Rect {
    let half = PIN_SIZE / 2.0;
    Rect {
        x: at.x - half,
        y: at.y - half,
        width: PIN_SIZE,
        height: PIN_SIZE,
    }
}

const fn axis_of(side: ConnectionSide) -> Axis {
    match side {
        ConnectionSide::Left | ConnectionSide::Right => Axis::Horizontal,
        ConnectionSide::Top | ConnectionSide::Bottom => Axis::Vertical,
    }
}

impl Point {
    /// The coordinate along `axis`.
    const fn along(self, axis: Axis) -> f64 {
        match axis {
            Axis::Horizontal => self.x,
            Axis::Vertical => self.y,
        }
    }

    /// The other coordinate.
    const fn across(self, axis: Axis) -> f64 {
        match axis {
            Axis::Horizontal => self.y,
            Axis::Vertical => self.x,
        }
    }

    const fn from_axis(axis: Axis, along: f64, across: f64) -> Self {
        match axis {
            Axis::Horizontal => Self {
                x: along,
                y: across,
            },
            Axis::Vertical => Self {
                x: across,
                y: along,
            },
        }
    }
}

impl Rect {
    pub(crate) const fn right(self) -> f64 {
        self.x + self.width
    }

    pub(crate) const fn bottom(self) -> f64 {
        self.y + self.height
    }

    pub(crate) const fn center(self) -> Point {
        Point {
            x: self.x + self.width / 2.0,
            y: self.y + self.height / 2.0,
        }
    }

    /// The smallest rectangle around both.
    pub(crate) const fn union(self, other: Self) -> Self {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Self {
            x,
            y,
            width: self.right().max(other.right()) - x,
            height: self.bottom().max(other.bottom()) - y,
        }
    }

    fn contains(self, inner: Self) -> bool {
        inner.x >= self.x
            && inner.y >= self.y
            && inner.right() <= self.right()
            && inner.bottom() <= self.bottom()
    }

    /// The middle of the edge that faces `towards`.
    fn edge_facing(self, towards: Point, axis: Axis) -> Point {
        let center = self.center();
        let half = match axis {
            Axis::Horizontal => self.width / 2.0,
            Axis::Vertical => self.height / 2.0,
        };
        let step = if towards.along(axis) >= center.along(axis) {
            half
        } else {
            -half
        };
        Point::from_axis(axis, center.along(axis) + step, center.across(axis))
    }
}

/// Where a port goes that sits `offset` (0 to 1) along `side` of `rect`.
pub(crate) fn port_anchor(rect: Rect, side: ConnectionSide, offset: f64) -> Anchor {
    let offset = if offset.is_nan() {
        0.5
    } else {
        offset.clamp(PORT_INSET, 1.0 - PORT_INSET)
    };
    side_anchor(rect, side, offset * side_length(rect, side))
}

/// Where the ports go that share `side` of `rect`, `n` of them, evenly spread.
pub(crate) fn spread_anchor(rect: Rect, side: ConnectionSide, i: usize, n: usize) -> Anchor {
    let gaps = count(n.saturating_add(1));
    let step = count(i.saturating_add(1)) * side_length(rect, side);
    side_anchor(rect, side, step / gaps)
}

const fn side_length(rect: Rect, side: ConnectionSide) -> f64 {
    match axis_of(side) {
        Axis::Horizontal => rect.height,
        Axis::Vertical => rect.width,
    }
}

const fn side_anchor(rect: Rect, side: ConnectionSide, distance: f64) -> Anchor {
    let at = match side {
        ConnectionSide::Left => Point {
            x: rect.x,
            y: rect.y + distance,
        },
        ConnectionSide::Right => Point {
            x: rect.right(),
            y: rect.y + distance,
        },
        ConnectionSide::Top => Point {
            x: rect.x + distance,
            y: rect.y,
        },
        ConnectionSide::Bottom => Point {
            x: rect.x + distance,
            y: rect.bottom(),
        },
    };
    Anchor { at, side }
}

/// How much larger than the default a label and its icon are drawn.
const fn font_scale(size: FontSize) -> f64 {
    match size {
        FontSize::Small => 0.85,
        FontSize::Medium => 1.0,
        FontSize::Large => 1.6,
        FontSize::Xl => 2.5,
    }
}

/// Places the icon and the label of a component in a box of `width` by
/// `height`.
pub(crate) fn label_layout(
    label: &str,
    align: TextAlign,
    size: FontSize,
    width: f64,
    height: f64,
    has_icon: bool,
) -> LabelLayout {
    let scale = font_scale(size);
    let font = LABEL_FONT * scale;
    let spot = |x, y, anchor| TextSpot { x, y, anchor, font };
    let at_top = |x, anchor| {
        let drop = TOP_TO_BASELINE_EM * font;
        spot(x, LABEL_INSET + drop, anchor)
    };
    let in_middle = |y: f64| {
        let drop = MIDDLE_TO_BASELINE_EM * font;
        spot(width / 2.0, y + drop, TextAnchor::Middle)
    };
    if !has_icon {
        return LabelLayout {
            icon: None,
            text: match align {
                TextAlign::Center => in_middle(height / 2.0),
                TextAlign::TopCenter => at_top(width / 2.0, TextAnchor::Middle),
                TextAlign::TopLeft => at_top(LABEL_INSET, TextAnchor::Start),
            },
        };
    }

    // The icon and what separates it from the label beside it.
    let icon_size = ICON_IN_ROW * scale;
    let gap = ICON_GAP * scale;
    let icon_and_gap = icon_size + gap;
    let row_from = |x: f64| LabelLayout {
        icon: Some(IconSpot {
            x,
            y: LABEL_INSET,
            size: icon_size,
        }),
        text: at_top(x + icon_and_gap, TextAnchor::Start),
    };
    match align {
        TextAlign::TopLeft => row_from(LABEL_INSET),
        TextAlign::TopCenter => {
            let row = mono_width(label, font) + icon_and_gap;
            row_from(((width - row) / 2.0).max(LABEL_INSET))
        }
        TextAlign::Center => {
            let size = ICON_ABOVE * scale;
            let lift = ICON_LIFT * scale;
            let drop = LABEL_DROP * scale;
            LabelLayout {
                icon: Some(IconSpot {
                    x: width / 2.0 - size / 2.0,
                    y: height / 2.0 - lift,
                    size,
                }),
                text: in_middle(height / 2.0 + drop),
            }
        }
    }
}

impl TextSpot {
    /// The same place, held by the left end of `label`.
    fn at_start_of(self, label: &str) -> Self {
        match self.anchor {
            TextAnchor::Start => self,
            TextAnchor::Middle => Self {
                x: self.x - mono_width(label, self.font) / 2.0,
                anchor: TextAnchor::Start,
                ..self
            },
        }
    }
}

impl LabelLayout {
    /// The layout `t` of the way from this one to `to`, both for `label`.
    pub(crate) fn toward(self, to: Self, label: &str, t: f64) -> Self {
        let between = |from: f64, to: f64| {
            let way = (to - from) * t;
            from + way
        };
        let (mut a, mut b) = (self.text, to.text);
        if a.anchor != b.anchor {
            // This guesses how wide the label is, so only where it has to.
            (a, b) = (a.at_start_of(label), b.at_start_of(label));
        }
        Self {
            icon: to.icon.map(|to| {
                self.icon.map_or(to, |from| IconSpot {
                    x: between(from.x, to.x),
                    y: between(from.y, to.y),
                    size: between(from.size, to.size),
                })
            }),
            text: TextSpot {
                x: between(a.x, b.x),
                y: between(a.y, b.y),
                anchor: b.anchor,
                font: between(a.font, b.font),
            },
        }
    }
}

/// Whether `p` is on the outer side of `side` of `rect`, clear of its line.
fn beyond(p: Point, side: ConnectionSide, rect: Rect) -> bool {
    match side {
        ConnectionSide::Left => p.x < rect.x,
        ConnectionSide::Right => p.x > rect.right(),
        ConnectionSide::Top => p.y < rect.y,
        ConnectionSide::Bottom => p.y > rect.bottom(),
    }
}

/// Whether a line that leaves `rect` at `side` can turn at `p`. It goes
/// outwards, or inwards when `other`, where it ends, is inside.
fn can_turn_at(p: Point, side: ConnectionSide, rect: Rect, other: Rect) -> bool {
    if rect.contains(other) {
        p.x > rect.x && p.x < rect.right() && p.y > rect.y && p.y < rect.bottom()
    } else {
        beyond(p, side, rect)
    }
}

impl Route {
    /// The route between two boxes. It starts and ends at the ports; without
    /// one, in the middle of the edge that faces the other end.
    pub(crate) fn between(
        box_a: Rect,
        port_a: Option<Anchor>,
        box_b: Rect,
        port_b: Option<Anchor>,
    ) -> Self {
        let along = |axis, a, b| Self {
            a,
            b,
            leave: axis,
            arrive: axis,
        };
        match (port_a, port_b) {
            (Some(from), Some(to)) => {
                let (leave, arrive) = (axis_of(from.side), axis_of(to.side));
                let one_corner = Self {
                    a: from.at,
                    b: to.at,
                    leave,
                    arrive,
                };
                let corner = one_corner.corner();
                if leave == arrive
                    || (can_turn_at(corner, from.side, box_a, box_b)
                        && can_turn_at(corner, to.side, box_b, box_a))
                {
                    one_corner
                } else {
                    along(leave, from.at, to.at)
                }
            }
            (Some(from), None) => {
                let axis = axis_of(from.side);
                along(axis, from.at, box_b.edge_facing(from.at, axis))
            }
            (None, Some(to)) => {
                let axis = axis_of(to.side);
                along(axis, box_a.edge_facing(to.at, axis), to.at)
            }
            (None, None) => {
                let (center_a, center_b) = (box_a.center(), box_b.center());
                let axis = longer_axis(center_a, center_b);
                let a = box_a.edge_facing(center_b, axis);
                let b = box_b.edge_facing(center_a, axis);
                along(longer_axis(a, b), a, b)
            }
        }
    }

    /// Where a route with one corner turns.
    const fn corner(&self) -> Point {
        Point::from_axis(
            self.leave,
            self.b.along(self.leave),
            self.a.across(self.leave),
        )
    }

    fn is_straight(&self) -> bool {
        (self.a.across(self.leave) - self.b.across(self.leave)).abs() < STRAIGHT
    }

    /// Where a straight line's name, or the piece between two corners, goes
    /// along the axis: halfway along what the port tags leave visible, and the
    /// arrowheads too when they are on the same line.
    fn middle(&self, [end_a, end_b]: [End; 2], arrows: bool) -> f64 {
        let axis = self.leave;
        let (a, b) = (self.a.along(axis), self.b.along(axis));
        let covered = |end: End| End {
            arrow: end.arrow && arrows,
            ..end
        };
        visible_middle(
            a,
            b,
            covered_at(self.a, b, axis, covered(end_a)),
            covered_at(self.b, a, axis, covered(end_b)),
        )
    }

    /// The middle of the connection's name and the axis of the segment under it.
    pub(crate) fn name(&self, ends: [End; 2]) -> (Point, Axis) {
        let (a, b) = (self.a, self.b);
        if self.arrive == self.leave {
            let straight = self.is_straight();
            let point = Point::from_axis(
                self.leave,
                self.middle(ends, straight),
                f64::midpoint(a.across(self.leave), b.across(self.leave)),
            );
            let axis = match (self.leave, straight) {
                (axis, true) => axis,
                (Axis::Horizontal, false) => Axis::Vertical,
                (Axis::Vertical, false) => Axis::Horizontal,
            };
            return (point, axis);
        }
        // One corner: on the longer of the two pieces.
        let corner = self.corner();
        let [end_a, end_b] = ends;
        let leaving = (corner.along(self.leave) - a.along(self.leave)).abs();
        let arriving = (b.along(self.arrive) - corner.along(self.arrive)).abs();
        let (axis, endpoint, end) = if leaving >= arriving {
            (self.leave, a, end_a)
        } else {
            (self.arrive, b, end_b)
        };
        let (from, to) = (endpoint.along(axis), corner.along(axis));
        let covered = covered_at(endpoint, to, axis, end);
        let point = Point::from_axis(
            axis,
            visible_middle(from, to, covered, [None; 2]),
            endpoint.across(axis),
        );
        (point, axis)
    }

    /// The line as an SVG path.
    pub(crate) fn path(&self, ends: [End; 2]) -> String {
        let (a, b, axis) = (self.a, self.b, self.leave);
        let length = (b.along(axis) - a.along(axis)).abs();
        if self.arrive != axis {
            let across = (b.across(axis) - a.across(axis)).abs();
            let radius = CORNER_RADIUS.min(length / 2.0).min(across / 2.0);
            return rounded_path(&[a, self.corner(), b], radius);
        }
        if self.is_straight() {
            return format!("M {a} L {b}");
        }
        let middle = self.middle(ends, false);
        let radius = CORNER_RADIUS
            .min((middle - a.along(axis)).abs())
            .min((b.along(axis) - middle).abs());
        rounded_path(
            &[
                a,
                Point::from_axis(axis, middle, a.across(axis)),
                Point::from_axis(axis, middle, b.across(axis)),
                b,
            ],
            radius,
        )
    }

    /// The corners of the arrowhead at `b`, as SVG points.
    pub(crate) fn head_at_b(&self) -> String {
        arrowhead(self.b, self.a, self.arrive)
    }

    /// The corners of the arrowhead at `a`, as SVG points.
    pub(crate) fn head_at_a(&self) -> String {
        arrowhead(self.a, self.b, self.leave)
    }
}

fn longer_axis(a: Point, b: Point) -> Axis {
    if (b.x - a.x).abs() >= (b.y - a.y).abs() {
        Axis::Horizontal
    } else {
        Axis::Vertical
    }
}

/// A stretch of a line, from its lower to its higher coordinate.
type Span = (f64, f64);

/// What the tag and the arrowhead at the end `p` cover of a line that runs
/// along `axis` to `toward`.
fn covered_at(p: Point, toward: f64, axis: Axis, end: End) -> [Option<Span>; 2] {
    let tag = end.tag.map(|(side, width)| {
        let rect = tag_rect(p, Some(side), width);
        match axis {
            Axis::Horizontal => (rect.x, rect.right()),
            Axis::Vertical => (rect.y, rect.bottom()),
        }
    });
    let at = p.along(axis);
    let head = if toward > at {
        (at, at + ARROW_LENGTH)
    } else {
        (at - ARROW_LENGTH, at)
    };
    [tag, end.arrow.then_some(head)]
}

/// The middle of what is left of a line without the stretches that are covered
/// at its ends, or of the whole line when nothing is left.
fn visible_middle(
    from: f64,
    to: f64,
    covered_from: [Option<Span>; 2],
    covered_to: [Option<Span>; 2],
) -> f64 {
    let forward = to > from;
    let (mut start, mut end) = (from, to);
    for (low, high) in covered_from.into_iter().flatten() {
        start = if forward {
            start.max(high)
        } else {
            start.min(low)
        };
    }
    for (low, high) in covered_to.into_iter().flatten() {
        end = if forward { end.min(low) } else { end.max(high) };
    }
    let something_left = if forward { end > start } else { end < start };
    if something_left {
        f64::midpoint(start, end)
    } else {
        f64::midpoint(from, to)
    }
}

/// Whether two coordinates are the same place on any screen.
fn same(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

/// A line through `points`, which turns at right angles, as an SVG path.
pub(crate) fn line_path(points: &[Point]) -> String {
    rounded_path(points, CORNER_RADIUS)
}

/// The line that follows the pointer from `from` to `to` while someone draws a
/// connection, as an SVG path.
#[must_use]
pub fn draft_path(from: Point, to: Point) -> String {
    let route = Route {
        a: from,
        b: to,
        leave: Axis::Horizontal,
        arrive: Axis::Horizontal,
    };
    route.path([End::default(); 2])
}

/// An open tip that points down to `end`, as an SVG path.
pub(crate) fn tip(end: &Point) -> String {
    let side = |x: f64| Point {
        x: end.x + x,
        y: end.y - TIP_HEIGHT,
    };
    let (left, right) = (side(-TIP_HALF_WIDTH), side(TIP_HALF_WIDTH));
    format!("M {left} L {end} L {right}")
}

/// An SVG path through `points` that turns at right angles, with corners
/// rounded by up to `radius`. Points on top of each other, or on the way to
/// the next one, leave no trace.
fn rounded_path(points: &[Point], radius: f64) -> String {
    let mut corners: Vec<Point> = Vec::with_capacity(points.len());
    for &point in points {
        if let [.., last] = corners[..]
            && same(last.x, point.x)
            && same(last.y, point.y)
        {
            continue;
        }
        if let [.., before, last] = corners[..]
            && ((same(before.x, last.x) && same(last.x, point.x))
                || (same(before.y, last.y) && same(last.y, point.y)))
        {
            corners.pop();
        }
        corners.push(point);
    }
    Rounded { corners, radius }.to_string()
}

/// A line around `corners`, each of them a right angle.
struct Rounded {
    corners: Vec<Point>,
    radius: f64,
}

impl fmt::Display for Rounded {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Some(first) = self.corners.first() else {
            return Ok(());
        };
        write!(f, "M {first}")?;
        let last_corner = self.corners.len().saturating_sub(2);
        for (i, around) in self.corners.windows(3).enumerate() {
            let [from, corner, to] = around else { continue };
            let before = (corner.x - from.x).hypot(corner.y - from.y);
            let after = (to.x - corner.x).hypot(to.y - corner.y);
            // Two corners share the piece between them.
            let first = i == 0;
            let last = i.saturating_add(1) == last_corner;
            let r = self
                .radius
                .min(if first { before } else { before / 2.0 })
                .min(if last { after } else { after / 2.0 });
            let step = |from: f64, to: f64| {
                if same(from, to) {
                    0.0
                } else {
                    r.copysign(to - from)
                }
            };
            let start = Point {
                x: corner.x - step(from.x, corner.x),
                y: corner.y - step(from.y, corner.y),
            };
            let end = Point {
                x: corner.x + step(corner.x, to.x),
                y: corner.y + step(corner.y, to.y),
            };
            // `y` points down: a turn to the right is clockwise.
            let right = (corner.x - from.x) * (to.y - corner.y);
            let left = (corner.y - from.y) * (to.x - corner.x);
            let sweep = u8::from(right > left);
            let radius = Num(r);
            write!(f, " L {start} A {radius},{radius} 0 0,{sweep} {end}")?;
        }
        if let [_, .., last] = self.corners[..] {
            write!(f, " L {last}")?;
        }
        Ok(())
    }
}

/// The corners of the arrowhead at `tip` of a line that comes from `from` and
/// arrives along `axis`.
fn arrowhead(tip: Point, from: Point, axis: Axis) -> String {
    let length = if tip.along(axis) >= from.along(axis) {
        ARROW_LENGTH
    } else {
        -ARROW_LENGTH
    };
    let back = tip.along(axis) - length;
    let side = ARROW_HALF_WIDTH.copysign(length);
    // Clockwise from the tip, as seen along the line.
    let (one, other) = match axis {
        Axis::Horizontal => (tip.y + side, tip.y - side),
        Axis::Vertical => (tip.x - side, tip.x + side),
    };
    format!(
        "{tip} {} {}",
        Point::from_axis(axis, back, one),
        Point::from_axis(axis, back, other)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: Rect = Rect {
        x: 0.0,
        y: 0.0,
        width: 100.0,
        height: 60.0,
    };

    fn at(x: f64, y: f64) -> Rect {
        Rect { x, y, ..SOURCE }
    }

    fn xy((x, y): (f64, f64)) -> Point {
        Point { x, y }
    }

    /// A port in the middle of a side.
    fn port(rect: Rect, side: ConnectionSide) -> Anchor {
        port_anchor(rect, side, 0.5)
    }

    /// The route as a path, and the middle of the name.
    fn drawn(route: Route, ends: [End; 2]) -> (String, String) {
        (route.path(ends), route.name(ends).0.to_string())
    }

    const ARROW: End = End {
        tag: None,
        arrow: true,
    };

    #[test]
    fn a_line_without_ports_joins_the_edges_that_face_each_other() {
        let route = |target| Route::between(SOURCE, None, target, None);
        let plain = [End::default(); 2];
        let straight = |path: &str, name: &str| (path.to_owned(), name.to_owned());
        assert_eq!(
            drawn(route(at(200.0, 0.0)), plain),
            straight("M 100,30 L 200,30", "150,30")
        );
        assert_eq!(
            drawn(route(at(-200.0, 0.0)), plain),
            straight("M 0,30 L -100,30", "-50,30")
        );
        assert_eq!(
            drawn(route(at(0.0, 200.0)), plain),
            straight("M 50,60 L 50,200", "50,130")
        );
    }

    #[test]
    fn a_line_between_opposite_sides_turns_twice() {
        let target = at(200.0, 100.0);
        let route = Route::between(
            SOURCE,
            Some(port(SOURCE, ConnectionSide::Right)),
            target,
            Some(port(target, ConnectionSide::Left)),
        );
        let (path, name) = drawn(route, [End::default(), ARROW]);
        assert_eq!(
            path,
            "M 100,30 L 140,30 A 10,10 0 0,1 150,40 L 150,120 A 10,10 0 0,0 160,130 L 200,130"
        );
        // The arrowhead is not on the piece that the name is on.
        assert_eq!(name, "150,80");
    }

    #[test]
    fn a_line_between_neighbouring_sides_turns_once() {
        let target = at(200.0, 100.0);
        let route = Route::between(
            SOURCE,
            Some(port(SOURCE, ConnectionSide::Right)),
            target,
            Some(port(target, ConnectionSide::Top)),
        );
        let (path, name) = drawn(route, [End::default(), ARROW]);
        assert_eq!(path, "M 100,30 L 240,30 A 10,10 0 0,1 250,40 L 250,100");
        assert_eq!(name, "175,30", "on the longer piece");

        // From the left side, one turn would lead through the box, and to the
        // top of a box beside it through that one.
        let beside = at(200.0, 0.0);
        for (from, target) in [
            (ConnectionSide::Left, target),
            (ConnectionSide::Right, beside),
        ] {
            let route = Route::between(
                SOURCE,
                Some(port(SOURCE, from)),
                target,
                Some(port(target, ConnectionSide::Top)),
            );
            assert_eq!(route.arrive, Axis::Horizontal);
        }
    }

    #[test]
    fn name_follows_the_segment_it_sits_on() {
        use Axis::{Horizontal as H, Vertical as V};
        let axis = |b, arrive| {
            Route {
                a: xy((0.0, 0.0)),
                b: xy(b),
                leave: H,
                arrive,
            }
            .name([End::default(); 2])
            .1
        };
        assert_eq!(axis((100.0, 0.0), H), H);
        // Two corners: the middle segment crosses the direction of travel.
        assert_eq!(axis((100.0, 40.0), H), V);
        // One corner: the name sits on the longer segment.
        assert_eq!(axis((100.0, 40.0), V), H);
        assert_eq!(axis((40.0, 100.0), V), V);
    }

    #[test]
    fn one_port_decides_how_a_line_runs() {
        let target = at(200.0, 200.0);
        let right = port(SOURCE, ConnectionSide::Right);
        let route = Route::between(SOURCE, Some(right), target, None);
        assert_eq!([route.leave, route.arrive], [Axis::Horizontal; 2]);
        assert_eq!([route.a, route.b], [(100.0, 30.0), (200.0, 230.0)].map(xy));
        let top = port(target, ConnectionSide::Top);
        let route = Route::between(SOURCE, None, target, Some(top));
        assert_eq!([route.leave, route.arrive], [Axis::Vertical; 2]);
        assert_eq!([route.a, route.b], [(50.0, 60.0), (250.0, 200.0)].map(xy));
    }

    #[test]
    fn a_line_into_a_box_turns_inside_it() {
        let outer = Rect {
            x: 0.0,
            y: 0.0,
            width: 400.0,
            height: 300.0,
        };
        let inner = at(200.0, 150.0);
        let route = Route::between(
            outer,
            Some(port(outer, ConnectionSide::Left)),
            inner,
            Some(port(inner, ConnectionSide::Bottom)),
        );
        assert_eq!(route.arrive, Axis::Horizontal, "the corner is above");
        let low = port_anchor(outer, ConnectionSide::Left, 0.9);
        let below = port(inner, ConnectionSide::Bottom);
        let route = Route::between(outer, Some(low), inner, Some(below));
        assert_eq!(
            route.path([End::default(), ARROW]),
            "M 0,270 L 240,270 A 10,10 0 0,0 250,260 L 250,210"
        );
        let back = Route::between(inner, Some(below), outer, Some(low));
        assert_eq!(
            back.path([End::default(), ARROW]),
            "M 250,210 L 250,260 A 10,10 0 0,1 240,270 L 0,270"
        );
    }

    #[test]
    fn a_name_keeps_clear_of_what_covers_the_line() {
        let outer = Rect {
            x: 0.0,
            y: 0.0,
            width: 400.0,
            height: 60.0,
        };
        let inner = Rect {
            x: 300.0,
            y: 10.0,
            width: 50.0,
            height: 40.0,
        };
        let route = Route::between(
            outer,
            Some(port(outer, ConnectionSide::Left)),
            inner,
            Some(port(inner, ConnectionSide::Left)),
        );
        let tag = End {
            tag: Some((ConnectionSide::Left, 60.0)),
            arrow: false,
        };
        // From the end of the tag at 60 to the arrowhead at 292.
        assert_eq!(route.name([tag, ARROW]).0.to_string(), "176,30");
        let too_wide = End {
            tag: Some((ConnectionSide::Left, 300.0)),
            arrow: false,
        };
        assert_eq!(route.name([too_wide, ARROW]).0.to_string(), "150,30");
    }

    /// The path from `a` to `b` and the middle of the name on it.
    fn between(
        a: (f64, f64),
        b: (f64, f64),
        [leave, arrive]: [Axis; 2],
        ends: [End; 2],
    ) -> (String, String) {
        let (a, b) = (xy(a), xy(b));
        drawn(
            Route {
                a,
                b,
                leave,
                arrive,
            },
            ends,
        )
    }

    fn tag(side: ConnectionSide, width: f64) -> End {
        End {
            tag: Some((side, width)),
            arrow: false,
        }
    }

    #[test]
    fn a_name_is_in_the_middle_of_the_longest_clear_piece() {
        use Axis::{Horizontal as H, Vertical as V};
        use ConnectionSide::{Left, Right, Top};
        let none = End::default();
        let both = End {
            arrow: true,
            ..tag(Left, 40.0)
        };
        for (a, b, axes, ends, name) in [
            // With one turn, the first piece has it if both are as long.
            ((0.0, 0.0), (100.0, 100.0), [H, V], [none; 2], "50,0"),
            ((100.0, 0.0), (400.0, 200.0), [V, H], [none; 2], "250,200"),
            // Tags cover the line where they hang over it.
            (
                (0.0, 0.0),
                (300.0, 0.0),
                [H; 2],
                [tag(Right, 50.0), tag(Right, 100.0)],
                "100,0",
            ),
            (
                (0.0, 0.0),
                (300.0, 0.0),
                [H; 2],
                [tag(Left, 60.0), tag(Right, 40.0)],
                "160,0",
            ),
            (
                (0.0, 0.0),
                (0.0, 100.0),
                [V; 2],
                [tag(Top, 999.0), none],
                "0,56.5",
            ),
            (
                (100.0, 0.0),
                (400.0, 200.0),
                [V, H],
                [none, tag(Right, 100.0)],
                "200,200",
            ),
            // So do arrowheads, over a tag or alone.
            ((300.0, 0.0), (0.0, 0.0), [H; 2], [none, ARROW], "154,0"),
            ((0.0, 0.0), (300.0, 0.0), [H; 2], [ARROW, none], "154,0"),
            ((0.0, 0.0), (300.0, 0.0), [H; 2], [ARROW; 2], "150,0"),
            ((300.0, 0.0), (0.0, 0.0), [H; 2], [none, both], "170,0"),
            (
                (100.0, 0.0),
                (400.0, 200.0),
                [V, H],
                [none, ARROW],
                "246,200",
            ),
        ] {
            assert_eq!(between(a, b, axes, ends).1, name, "{ends:?}");
        }
    }

    #[test]
    fn a_line_turns_where_no_tag_covers_it() {
        let turns = |ends| between((0.0, 0.0), (300.0, 27.0), [Axis::Horizontal; 2], ends);
        let expect = |path: &str, name: &str| (path.to_owned(), name.to_owned());
        assert_eq!(
            turns([End::default(), ARROW]),
            expect(
                "M 0,0 L 140,0 A 10,10 0 0,1 150,10 L 150,17 A 10,10 0 0,0 160,27 L 300,27",
                "150,13.5"
            )
        );
        assert_eq!(
            turns([
                tag(ConnectionSide::Right, 50.0),
                tag(ConnectionSide::Right, 100.0)
            ]),
            expect(
                "M 0,0 L 90,0 A 10,10 0 0,1 100,10 L 100,17 A 10,10 0 0,0 110,27 L 300,27",
                "100,13.5"
            )
        );
    }

    #[test]
    fn corners_shrink_when_there_is_no_room() {
        let route = Route {
            a: Point { x: 0.0, y: 0.0 },
            b: Point { x: 8.0, y: 6.0 },
            leave: Axis::Horizontal,
            arrive: Axis::Horizontal,
        };
        assert_eq!(
            route.path([End::default(); 2]),
            "M 0,0 L 1,0 A 3,3 0 0,1 4,3 L 4,3 A 3,3 0 0,0 7,6 L 8,6"
        );
    }

    #[test]
    fn a_path_skips_points_that_change_nothing() {
        let points = [(0.0, 0.0), (0.0, 0.0), (10.0, 0.0), (30.0, 0.0)];
        let points = points.map(|(x, y)| Point { x, y });
        assert_eq!(rounded_path(&points, 10.0), "M 0,0 L 30,0");
        assert_eq!(rounded_path(&points[..2], 10.0), "M 0,0");
        assert_eq!(rounded_path(&[], 10.0), "");
    }

    #[test]
    fn an_arrowhead_points_where_the_line_goes() {
        let origin = Point { x: 0.0, y: 0.0 };
        let head = |x, y, axis| arrowhead(origin, Point { x, y }, axis);
        assert_eq!(head(-9.0, 0.0, Axis::Horizontal), "0,0 -8,3 -8,-3");
        assert_eq!(head(9.0, 0.0, Axis::Horizontal), "0,0 8,-3 8,3");
        assert_eq!(head(0.0, -9.0, Axis::Vertical), "0,0 -3,-8 3,-8");
        assert_eq!(head(0.0, 9.0, Axis::Vertical), "0,0 3,8 -3,8");
    }

    #[test]
    fn a_port_stays_clear_of_the_corners() {
        let port = |side, offset| port_anchor(SOURCE, side, offset).at.to_string();
        assert_eq!(port(ConnectionSide::Top, 0.0), "8,0");
        assert_eq!(port(ConnectionSide::Bottom, 2.0), "92,60");
        assert_eq!(port(ConnectionSide::Left, f64::NAN), "0,30");
        assert_eq!(port(ConnectionSide::Right, 0.25), "100,15");
    }

    #[test]
    fn a_tag_hangs_into_the_box_from_its_port() {
        let place = |side| {
            let rect = tag_rect(Point { x: 0.0, y: 0.0 }, side, 20.0);
            (rect.x.to_string(), rect.y.to_string())
        };
        let expect = |x: &str, y: &str| (x.to_owned(), y.to_owned());
        assert_eq!(place(Some(ConnectionSide::Left)), expect("0", "-6.5"));
        assert_eq!(place(Some(ConnectionSide::Right)), expect("-20", "-6.5"));
        assert_eq!(place(Some(ConnectionSide::Top)), expect("-10", "0"));
        assert_eq!(place(Some(ConnectionSide::Bottom)), expect("-10", "-13"));
        assert_eq!(place(None), expect("-10", "-6.5"));
    }

    /// Where the icon and the label go, as text.
    fn layout(align: TextAlign, size: FontSize, icon: bool) -> String {
        let LabelLayout { icon, text } = label_layout("name", align, size, 100.0, 60.0, icon);
        let icon = icon.map(|icon| format!("{},{} {} ", Num(icon.x), Num(icon.y), Num(icon.size)));
        format!(
            "{}{:?} {},{}",
            icon.unwrap_or_default(),
            text.anchor,
            Num(text.x),
            Num(text.y)
        )
    }

    #[test]
    fn a_label_goes_where_the_view_says() {
        let place = |align| layout(align, FontSize::Medium, false);
        // The middle of the letters is a little above the middle of the line.
        assert_eq!(place(TextAlign::Center), "Middle 50,33.78");
        assert_eq!(place(TextAlign::TopCenter), "Middle 50,18.608");
        assert_eq!(place(TextAlign::TopLeft), "Start 8,18.608");
    }

    #[test]
    fn an_icon_is_above_a_label_in_the_middle_and_beside_one_at_the_top() {
        let place = |align| layout(align, FontSize::Medium, true);
        assert_eq!(place(TextAlign::Center), "41,10 18 Middle 50,43.78");
        assert_eq!(place(TextAlign::TopLeft), "8,8 14 Start 26,18.608");
        // The row is 31.2 for the label and 18 for the icon with its gap.
        assert_eq!(place(TextAlign::TopCenter), "25.4,8 14 Start 43.4,18.608");
        // Too wide for the box: it starts at the left.
        assert_eq!(
            layout(TextAlign::TopCenter, FontSize::Xl, true),
            "8,8 35 Start 53,34.52"
        );
    }

    #[test]
    fn a_label_moves_from_one_layout_to_another() {
        let layout =
            |label, align, size, icon| label_layout(label, align, size, 200.0, 100.0, icon);
        let medium = |align, icon| layout("name", align, FontSize::Medium, icon);
        let halfway =
            medium(TextAlign::Center, true).toward(medium(TextAlign::TopLeft, true), "name", 0.5);
        let IconSpot { x, y, size } = halfway.icon.unwrap();
        assert_eq!(
            [x, y, size].map(|n| Num(n).to_string()),
            ["49.5", "19", "16"]
        );

        // An icon that is new does not come from anywhere.
        let icon = medium(TextAlign::Center, true);
        let arriving = medium(TextAlign::Center, false).toward(icon, "name", 0.5);
        assert_eq!(arriving.icon, icon.icon);

        // It leaves from where it was drawn, and gets where it will be drawn.
        let ends = [
            (medium(TextAlign::Center, false), 84.4, 53.78, 13.0),
            (medium(TextAlign::TopLeft, false), 8.0, 18.608, 13.0),
            (
                layout("name", TextAlign::TopCenter, FontSize::Xl, false),
                61.0,
                34.52,
                32.5,
            ),
        ];
        for (from, ..) in ends {
            for (to, x, y, font) in ends {
                let there = from.toward(to, "name", 1.0);
                let back = to.toward(from, "name", 0.0);
                for LabelLayout { icon, text } in [there, back] {
                    assert_eq!(icon, None);
                    let left = text.at_start_of("name").x;
                    assert!(same(left, x) && same(text.font, font), "{text:?}");
                    assert!((text.y - y).abs() < 1e-3, "{text:?}");
                }
            }
        }
        let (from, to) = (ends[1].0, ends[2].0);
        let quarter = from.toward(to, "name", 0.25).text;
        assert!(same(quarter.x, 21.25) && same(quarter.font, 17.875));
    }

    #[test]
    fn a_label_that_stays_in_the_middle_is_held_there() {
        // One emoji of three characters: how wide it is depends on the font.
        let label = "\u{1f469}\u{200d}\u{1f680}";
        let layout = |align, size, width| label_layout(label, align, size, width, 60.0, false);
        let small = layout(TextAlign::Center, FontSize::Small, 100.0);
        let large = layout(TextAlign::TopCenter, FontSize::Xl, 300.0);
        for (t, middle) in [(0.0, 50.0), (0.5, 100.0), (1.0, 150.0)] {
            let TextSpot { x, anchor, .. } = small.toward(large, label, t).text;
            assert_eq!(anchor, TextAnchor::Middle);
            assert!(same(x, middle), "{x} at {t}");
        }
    }

    #[test]
    fn a_line_follows_the_pointer_around_two_corners() {
        let draft = |x, y| draft_path(Point { x: 0.0, y: 0.0 }, Point { x, y });
        assert_eq!(
            draft(100.0, 50.0),
            "M 0,0 L 40,0 A 10,10 0 0,1 50,10 L 50,40 A 10,10 0 0,0 60,50 L 100,50"
        );
        assert_eq!(draft(-20.0, 0.0), "M 0,0 L -20,0");
        assert_eq!(draft(0.0, 0.0), "M 0,0 L 0,0");
    }

    #[test]
    fn numbers_have_three_decimals_at_most() {
        let spell = |n| Num(n).to_string();
        assert_eq!(spell(1.0), "1");
        assert_eq!(spell(1.0 / 3.0), "0.333");
        assert_eq!(spell(-0.0001), "0");
        assert_eq!(spell(-1234.5), "-1234.5");
        assert_eq!(spell(1_000_000.25), "1000000.25");
        assert_eq!(spell(0.001), "0.001");
    }
}
