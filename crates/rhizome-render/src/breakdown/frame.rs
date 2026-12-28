//! How far apart the columns and rows of a breakdown are, and how large a page
//! shows it.
//!
//! Lengths are on the same grid as in other diagrams: a box has its edges on
//! grid lines, and one zoom maps the drawing to pixels.
//!
//! Every breakdown has the middle of its line of boxes at the same point of the
//! canvas, and a page shows that at the same height. A transition zooms around
//! what stays where it is, and that is then the middle, not a corner.

use crate::geometry::{Point, Rect, count};
use serde::Serialize;

/// Distance between the lines of the grid.
const GRID: f64 = 10.0;

/// Zooms to choose from, closest first. Each one keeps the grid on whole
/// pixels, and the furthest still shows a connection's name at 11 pixels.
const ZOOMS: [f64; 4] = [1.5, 1.4, 1.3, 1.2];

/// Where the middle of the line of boxes is on the canvas, on both axes. That
/// is the middle of a coarse cell of the grid, which keeps most guides and pins
/// off its strong lines.
const MIDDLE: f64 = 50.0;
/// How far that is below the upper edge of the page, in pixels. There is room
/// for half a box at the closest zoom. It is the same for every drawing, so it
/// must not depend on how much there is to draw.
const TOP: f64 = 94.0;

/// Side of a component's box, as in other diagrams.
const BOX: f64 = 100.0;
/// Height of the boxes on a low page.
pub(super) const LOW_BOX: f64 = 70.0;
/// Least space between two boxes.
const BOX_GAP: f64 = 20.0;
/// From the last row past its captions.
const FOOT: f64 = 24.0;
/// Space beside the boxes.
const MARGIN: f64 = 10.0;

/// Distances between columns: the least, a comfortable one, and the most for
/// names that can be shortened.
const LEAST_PITCH: f64 = 110.0;
const COMFORTABLE_PITCH: f64 = 130.0;
const MOST_PITCH: f64 = 200.0;

/// A distance between rows, with full or low boxes above them.
#[derive(Clone, Copy, Debug)]
struct Rows {
    pitch: f64,
    low_boxes: bool,
}

const COMFORTABLE_ROWS: Rows = full(60.0);
/// The most spacious first.
const ROWS: [Rows; 5] = [
    full(70.0),
    COMFORTABLE_ROWS,
    full(50.0),
    low(50.0),
    low(40.0),
];

const fn full(pitch: f64) -> Rows {
    Rows {
        pitch,
        low_boxes: false,
    }
}

const fn low(pitch: f64) -> Rows {
    Rows {
        pitch,
        low_boxes: true,
    }
}

/// What a drawing needs for every name to fit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Needs {
    pub(super) columns: usize,
    pub(super) rows: usize,
    /// Distance between columns for the names of the hops.
    pub(super) pitch: f64,
    /// The same for what cannot be shortened. There is always room for that.
    pub(super) fixed: f64,
    /// Width of a box for the names of the components and their ports.
    pub(super) name: f64,
}

/// The space that a page has for a drawing, in pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    /// From left to right.
    pub width: f64,
    /// From top to bottom.
    pub height: f64,
}

/// The part of the canvas that a page shows.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Breakdown"))]
pub struct Camera {
    /// What is at the left edge.
    pub x: f64,
    /// What is at the top edge.
    pub y: f64,
    /// Pixels per canvas unit.
    pub zoom: f64,
}

/// The spacing of a drawing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Frame {
    /// Pixels per canvas unit.
    pub(super) zoom: f64,
    /// Distance between columns.
    pub(super) pitch: f64,
    /// Distance between rows.
    pub(super) row_pitch: f64,
    /// Width of a box. They are as high as the line.
    pub(super) box_width: f64,
    /// The line that the boxes form.
    pub(super) line: Rect,
    /// Size of the whole drawing with its margins, in pixels.
    pub(super) size: Area,
}

impl Needs {
    /// The width of the names in the boxes, as far as there is room for it.
    fn named(&self) -> f64 {
        snap_up(self.name).min(MOST_PITCH - BOX_GAP)
    }

    fn least_pitch(&self) -> f64 {
        LEAST_PITCH
            .max(snap_up(self.pitch))
            .max(self.named() + BOX_GAP)
            .min(MOST_PITCH)
            .max(snap_up(self.fixed))
    }

    fn box_width(&self, pitch: f64) -> f64 {
        self.named().max(side(pitch))
    }

    /// Length of the line of boxes.
    fn line(&self, pitch: f64) -> f64 {
        let before_last = count(self.columns.saturating_sub(1)) * pitch;
        before_last + self.box_width(pitch)
    }

    /// Width of the whole drawing in pixels.
    fn width(&self, pitch: f64, zoom: f64) -> f64 {
        let width = MARGIN + self.line(pitch) + MARGIN;
        (width * zoom).ceil()
    }

    /// Height of the whole drawing in pixels, with boxes of the height `box_`.
    fn height(&self, box_: f64, row_pitch: f64, zoom: f64) -> f64 {
        let before_last = count(self.rows.saturating_sub(1)) * row_pitch;
        let rows = lead(row_pitch) + before_last + FOOT;
        let below_middle = (box_ / 2.0 + rows) * zoom;
        TOP + below_middle.ceil()
    }
}

impl Rows {
    const fn box_height(self, pitch: f64) -> f64 {
        if self.low_boxes { LOW_BOX } else { side(pitch) }
    }
}

impl Frame {
    /// The frame for a page with room for `area`. A large one zooms in and
    /// spreads the drawing out, a small one tightens it. Once that is not enough
    /// the drawing outgrows the page, which then scrolls: names keep their size
    /// and their place between the ends of their connection.
    pub(super) fn fit(needs: &Needs, area: Area) -> Self {
        let least = needs.least_pitch();
        let comfortable = least.max(COMFORTABLE_PITCH);
        let zoom = ZOOMS.into_iter().find(|&zoom| {
            needs.width(comfortable, zoom) <= area.width
                && needs.height(BOX, COMFORTABLE_ROWS.pitch, zoom) <= area.height
        });
        let zoom = zoom.unwrap_or(ZOOMS[3]);

        let pitches = std::iter::successors(Some(MOST_PITCH), |pitch| Some(pitch - GRID));
        let pitch = pitches
            .take_while(|pitch| *pitch > least)
            .find(|pitch| needs.width(*pitch, zoom) <= area.width);
        let pitch = pitch.unwrap_or(least);

        let rows = ROWS
            .into_iter()
            .find(|rows| needs.height(rows.box_height(pitch), rows.pitch, zoom) <= area.height);
        Self::new(needs, zoom, pitch, rows.unwrap_or(ROWS[4]))
    }

    /// The frame of a drawing that has all the room it wants.
    pub(super) fn comfortable(needs: &Needs) -> Self {
        let pitch = needs.least_pitch().max(COMFORTABLE_PITCH);
        Self::new(needs, 1.0, pitch, COMFORTABLE_ROWS)
    }

    fn new(needs: &Needs, zoom: f64, pitch: f64, rows: Rows) -> Self {
        let width = needs.line(pitch);
        let height = rows.box_height(pitch);
        Self {
            zoom,
            pitch,
            row_pitch: rows.pitch,
            box_width: needs.box_width(pitch),
            line: Rect {
                x: centred(width),
                y: centred(height),
                width,
                height,
            },
            size: Area {
                width: needs.width(pitch, zoom),
                height: needs.height(height, rows.pitch, zoom),
            },
        }
    }

    /// The middle of a column in a row.
    pub(super) fn at(&self, column: usize, row: usize) -> Point {
        let right = count(column) * self.pitch;
        let down = count(row) * self.row_pitch;
        Point {
            x: self.line.x + self.box_width / 2.0 + right,
            y: self.line.bottom() + lead(self.row_pitch) + down,
        }
    }

    /// The size of a page with room for `area`: larger, if the drawing is.
    pub(super) const fn page(&self, area: Area) -> Area {
        Area {
            width: area.width.max(self.size.width),
            height: area.height.max(self.size.height),
        }
    }

    /// What a page shows that is `width` wide: the middle of the boxes halfway
    /// across, at the height that all of them have. The half pixel puts strokes
    /// on whole pixels instead of across two.
    pub(super) fn camera(&self, width: f64) -> Camera {
        let start = |at: f64, middle: f64| {
            let before = middle * self.zoom;
            -((at - before).round() + 0.5) / self.zoom
        };
        let middle = self.line.center();
        Camera {
            x: start(width / 2.0, middle.x),
            y: start(TOP, middle.y),
            zoom: self.zoom,
        }
    }
}

/// Side of a box when columns are `pitch` apart.
const fn side(pitch: f64) -> f64 {
    BOX.min(pitch - BOX_GAP)
}

/// From the boxes to the first row. There is no caption in between, so it can be
/// closer than the next row. This also puts the rows between grid lines.
const fn lead(row_pitch: f64) -> f64 {
    row_pitch - 15.0
}

fn snap_up(length: f64) -> f64 {
    (length / GRID).ceil() * GRID
}

/// Where a length starts that has its middle at [`MIDDLE`], or half a step of
/// the grid beyond if that is what puts both of its ends on grid lines.
fn centred(length: f64) -> f64 {
    let half = (length / 2.0 / GRID).floor() * GRID;
    MIDDLE - half
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Homelab route: seven places and five layers.
    const ROUTE: Needs = Needs {
        columns: 7,
        rows: 5,
        pitch: 108.0,
        fixed: 60.0,
        name: 90.0,
    };

    const fn area(width: f64, height: f64) -> Area {
        Area { width, height }
    }

    #[test]
    fn a_route_of_seven_places_fits_into_common_windows() {
        for room in [
            area(952.0, 430.0),  // 1280x720 beside the list
            area(952.0, 387.0),  // the same, above a list of blockers
            area(1038.0, 478.0), // 1366x768
            area(1112.0, 550.0), // 1440x900
            area(1592.0, 730.0), // 1920x1080
        ] {
            let Area { width, height } = Frame::fit(&ROUTE, room).size;
            assert!(width <= room.width && height <= room.height, "{room:?}");
        }
    }

    #[test]
    fn boxes_and_rows_are_on_the_grid_and_the_grid_on_whole_pixels() {
        for width in (600..=2400).step_by(37).map(f64::from) {
            for columns in [2, 3, 4, 7] {
                let needs = Needs { columns, ..ROUTE };
                let frame = Frame::fit(&needs, area(width, width / 2.0));
                let Frame { line, .. } = frame;
                for length in [
                    frame.pitch,
                    frame.row_pitch,
                    frame.box_width,
                    line.x,
                    line.y,
                    line.width,
                    line.height,
                ] {
                    assert!((length % 10.0).abs() < 1e-9, "{width}: {frame:?}");
                }
                assert!(ZOOMS.contains(&frame.zoom), "{width}: {frame:?}");
            }
        }
    }

    #[test]
    fn a_large_page_is_zoomed_in_to_a_limit() {
        let zoom = |width, height| Frame::fit(&ROUTE, area(width, height)).zoom;
        let zooms = [
            zoom(1112.0, 550.0),
            zoom(1592.0, 730.0),
            zoom(4000.0, 2000.0),
        ];
        assert_eq!(zooms.map(|zoom| zoom.to_string()), ["1.2", "1.5", "1.5"]);
    }

    #[test]
    fn a_small_page_scrolls_and_keeps_names_readable() {
        let frame = Frame::fit(&ROUTE, area(640.0, 200.0));
        assert!((frame.zoom - 1.2).abs() < 1e-9);
        assert!(frame.pitch >= ROUTE.pitch);
        assert!(frame.size.width > 640.0 && frame.size.height > 200.0);
        assert_eq!(frame.page(area(640.0, 200.0)), frame.size);
        assert_eq!(
            frame.page(area(640.0, 900.0)),
            area(frame.size.width, 900.0)
        );
    }

    #[test]
    fn a_few_places_stay_together() {
        let needs = Needs {
            columns: 2,
            rows: 4,
            pitch: 80.0,
            fixed: 60.0,
            name: 40.0,
        };
        let frame = Frame::fit(&needs, area(2200.0, 700.0));
        assert!((frame.pitch - MOST_PITCH).abs() < 1e-9);
    }

    #[test]
    fn long_names_get_more_room_up_to_a_limit() {
        let room = area(1112.0, 550.0);
        let long = Needs {
            pitch: 146.0,
            name: 131.0,
            ..ROUTE
        };
        let frame = Frame::fit(&long, room);
        assert!(frame.pitch >= 150.0);
        assert!(frame.box_width >= 131.0 && frame.box_width < frame.pitch);
        let absurd = Needs {
            pitch: 900.0,
            name: 900.0,
            ..ROUTE
        };
        assert!(Frame::fit(&absurd, room).pitch <= MOST_PITCH);
        assert!(Frame::comfortable(&absurd).pitch <= MOST_PITCH);
        // What cannot be shortened has no limit.
        let fixed = Needs {
            fixed: 268.8,
            ..absurd
        };
        for frame in [Frame::fit(&fixed, room), Frame::comfortable(&fixed)] {
            assert!((frame.pitch - 270.0).abs() < 1e-9);
        }
    }

    #[test]
    fn a_page_shows_the_middle_of_the_boxes_at_one_height() {
        for columns in 2..9 {
            let needs = Needs { columns, ..ROUTE };
            for room in [area(700.0, 300.0), area(1112.0, 550.0), area(1953.0, 888.0)] {
                let frame = Frame::fit(&needs, room);
                let width = frame.page(room).width;
                let camera = frame.camera(width);
                let middle = frame.line.center();
                let x = (middle.x - camera.x) * camera.zoom;
                let y = (middle.y - camera.y) * camera.zoom;
                assert!((x - width / 2.0).abs() <= 1.0, "{frame:?}");
                assert!((y - TOP).abs() <= 1.0, "{frame:?}");
                // Lines lie on whole pixels when their middle is between two.
                for edge in [frame.line.x - camera.x, frame.line.y - camera.y] {
                    let pixel = (edge * camera.zoom).rem_euclid(1.0);
                    assert!((pixel - 0.5).abs() < 1e-6, "{pixel}: {frame:?}");
                }
            }
        }
    }
}
