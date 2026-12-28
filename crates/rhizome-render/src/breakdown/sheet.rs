//! A breakdown as a scene: the places of its route as boxes, its hops as
//! connections in rows below them, and the lines that lead from each hop to
//! those that realize it.

use super::frame::{Area, Camera, Frame, LOW_BOX, Needs};
use super::layout::{Column, Layout, Placed};
use super::{Breakdown, Hop, path_inside, shared, visit_id, within_root};
use crate::geometry::{
    ARROW_HALF_WIDTH, ARROW_LENGTH, LABEL_FONT, PORT_INSET, Point, Rect, count, pin_rect,
};
use crate::scene::{
    Caption, CaptionPart, Edge, Frame as Box, Line, LineKind, Node, Pins, Port, Role, Scene, Spot,
    Tone,
};
use crate::tag::{
    CAPTION_ASIDE, Keep, TAG_FONT, TAG_HEIGHT, TAG_PADDING, caption_width, mono_width, name_width,
    shorten, tag_width,
};
use rhizome_core::{ComponentId, ConnectionEndpoint, ConnectionSide};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// Line left on both sides of a name together, each as far as the middle of a
/// pin: an arrowhead and a dash.
const WIRE_ENDS: f64 = 40.0;
/// Space between a caption and the ends of its hop.
const CAPTION_END: f64 = 6.0;
/// Space above a hop's name for the tip of the line that leads to it.
const TIP: f64 = 3.0;
/// How far a guide goes on below the last hop at its column.
const GUIDE_END: f64 = 10.0;
/// Space on both sides of a component's name in its box together.
const NAME_SIDES: f64 = 4.0;
/// From the lower edge of a box up to a port that is above another.
const RAISED: f64 = TAG_HEIGHT + 1.0 + TAG_HEIGHT / 2.0;
/// Least distance between two lines that run down beside each other.
const RUN_GAP: f64 = 12.0;
/// Space between such a line and a name that it passes, if there is room for
/// it, or else the least.
const PASSING: [f64; 2] = [6.0, 3.0];

/// A breakdown as a page shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Breakdown"))]
pub struct Sheet {
    /// Width of the page in pixels. It is larger than the room for it when the
    /// drawing needs that.
    pub width: f64,
    /// Height of the page in pixels.
    pub height: f64,
    /// What the page shows of the canvas.
    pub camera: Camera,
    /// What is drawn.
    #[cfg_attr(feature = "typescript", tsify(type = "Scene"))]
    pub scene: Scene,
    /// Where on the page the name of the selected hop is, in pixels.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneRect"))]
    pub selected: Rect,
}

/// A hop as it is drawn.
struct Drawn<'a> {
    placed: Placed<'a>,
    edge: Edge,
    /// The middle of its name.
    middle: Point,
    space: Space,
}

/// The space that the parts of a hop take up, apart from its line.
#[derive(Clone, Copy, Debug)]
struct Space {
    name: Rect,
    caption: Option<Rect>,
    pins: [Rect; 2],
    head: Rect,
}

/// The ports that a box can show: one for the hops to each side.
#[derive(Clone, Debug, Default)]
struct PortNames {
    left: Option<String>,
    right: Option<String>,
}

/// What a drawing is made from.
struct Plan<'a> {
    breakdown: &'a Breakdown<'a>,
    layout: Layout<'a>,
    frame: Frame,
    selected: &'a Hop<'a>,
}

impl Breakdown<'_> {
    /// The first `layers` layers as a page with room for `area` shows them.
    /// `selected` is the index of the hop that the reader has picked. When the
    /// drawing does not have it, it is the one of its ancestors that is there.
    #[must_use]
    pub fn sheet(&self, selected: usize, layers: usize, area: Area) -> Option<Sheet> {
        let plan = Plan::new(self, selected, layers, |needs| Frame::fit(needs, area))?;
        let page = plan.frame.page(area);
        let camera = plan.frame.camera(page.width);
        let hops = plan.hops();
        let selected = hops.iter().find(|hop| hop.edge.selected)?.space.name;
        Some(Sheet {
            width: page.width,
            height: page.height,
            camera,
            scene: plan.scene(hops),
            selected: Rect {
                x: (selected.x - camera.x) * camera.zoom,
                y: (selected.y - camera.y) * camera.zoom,
                width: selected.width * camera.zoom,
                height: selected.height * camera.zoom,
            },
        })
    }

    /// The first `layers` layers without a page, spaced as is comfortable to
    /// read. See [`Self::sheet`] for `selected`.
    #[must_use]
    pub fn scene(&self, selected: usize, layers: usize) -> Option<Scene> {
        let plan = Plan::new(self, selected, layers, Frame::comfortable)?;
        Some(plan.scene(plan.hops()))
    }

    /// The port at one end of a hop, seen from `place`, which its column shows.
    /// A nested one has its path in front, as in a view that does not place the
    /// component it belongs to.
    fn port_at(&self, place: ComponentId, end: &ConnectionEndpoint) -> Option<String> {
        let port = self.port(end)?;
        if end.component == place {
            return Some(port.to_owned());
        }
        let key = self.key(end.component);
        let path = path_inside(key, self.key(place)).unwrap_or_else(|| within_root(key));
        Some(format!("{path}/{port}"))
    }

    /// The names of the ports of a hop, each with its column and whether its
    /// line leaves to the left.
    fn ports_of(&self, layout: &Layout<'_>, hop: &Placed<'_>) -> Vec<(usize, bool, String)> {
        let Placed { from, to, .. } = *hop;
        let declared = hop.hop.declared;
        [(from, to, &declared.from), (to, from, &declared.to)]
            .into_iter()
            .filter_map(|(column, other, end)| {
                let place = layout.columns.get(column)?.place;
                Some((column, other < column, self.port_at(place, end)?))
            })
            .collect()
    }

    /// What a drawing needs of its frame for every name to fit.
    fn needs(&self, layout: &Layout<'_>) -> Needs {
        let (mut pitch, mut fixed) = (0.0_f64, 0.0_f64);
        for hop in &layout.hops {
            let Hop {
                declared, status, ..
            } = hop.hop;
            let columns = count(hop.span());
            let name = name_width(&declared.label, status.is_some()) + WIRE_ENDS;
            let (share, empty) = caption_place(hop);
            let length = |parts: &[CaptionPart]| (caption_width(parts) + empty) / share;
            let mut parts = caption_parts(hop);
            pitch = pitch.max(name.max(length(&parts)) / columns);
            shorten_caption(&mut parts, 0.0);
            fixed = fixed.max(length(&parts) / columns);
        }
        let component = |column: &Column| {
            let name = within_root(self.key(column.place));
            mono_width(name, LABEL_FONT) + NAME_SIDES
        };
        let ports = layout
            .hops
            .iter()
            .flat_map(|hop| self.ports_of(layout, hop));
        Needs {
            columns: layout.columns.len(),
            rows: layout.rows,
            pitch,
            fixed,
            name: layout
                .columns
                .iter()
                .map(component)
                .chain(ports.map(|(_, _, name)| tag_width(&name)))
                .fold(0.0, f64::max),
        }
    }
}

impl<'a> Plan<'a> {
    fn new(
        breakdown: &'a Breakdown<'a>,
        selected: usize,
        layers: usize,
        frame: impl FnOnce(&Needs) -> Frame,
    ) -> Option<Self> {
        let mut selected = breakdown.hops.get(selected)?;
        while selected.depth > layers
            && let Some(parent) = selected.parent
        {
            selected = breakdown.hops.get(parent)?;
        }
        let layout = Layout::new(breakdown, layers);
        let frame = frame(&breakdown.needs(&layout));
        Some(Self {
            breakdown,
            layout,
            frame,
            selected,
        })
    }

    fn scene(&self, hops: Vec<Drawn<'a>>) -> Scene {
        let ports = self.ports();
        let nodes: Vec<Node> = self
            .layout
            .columns
            .iter()
            .zip(ports)
            .enumerate()
            .map(|(i, (column, ports))| self.node(i, column, ports))
            .collect();
        let mut lines = self.guides(&nodes);
        lines.extend(self.realizations(&hops));
        Scene {
            nodes,
            lines,
            edges: hops.into_iter().map(|hop| hop.edge).collect(),
            notes: Vec::new(),
        }
    }

    fn node(&self, index: usize, column: &Column, ports: Vec<Port>) -> Node {
        let Self {
            breakdown, frame, ..
        } = self;
        let key = breakdown.key(column.place);
        let component = breakdown.model.component(column.place);
        let look = component.map(Node::look_of).unwrap_or_default();
        let room = frame.box_width - NAME_SIDES;
        let right = count(index) * frame.pitch;
        Node {
            id: visit_id(key, column.earlier),
            index,
            label: shorten(within_root(key), room, LABEL_FONT, Keep::Start),
            title: Some(key.to_owned()),
            frame: Box {
                x: frame.line.x + right,
                y: frame.line.y,
                width: frame.box_width,
                height: frame.line.height,
                ..Box::default()
            },
            ports,
            ..look
        }
    }

    /// The ports to show on each column's box. The ends of the selected hop show
    /// its own ports, and the other boxes those used in the same layer.
    fn ports(&self) -> Vec<Vec<Port>> {
        let room = self.frame.box_width - tag_width("");
        let mut own = vec![PortNames::default(); self.layout.columns.len()];
        let mut all = own.clone();
        for hop in &self.layout.hops {
            if hop.hop.depth != self.selected.depth {
                continue;
            }
            let selected = hop.hop.index == self.selected.index;
            for (column, left, name) in self.breakdown.ports_of(&self.layout, hop) {
                let name = shorten(&name, room, TAG_FONT, Keep::End);
                let names = if selected { &mut own } else { &mut all };
                if let Some(names) = names.get_mut(column) {
                    let side = if left {
                        &mut names.left
                    } else {
                        &mut names.right
                    };
                    side.get_or_insert(name);
                }
            }
        }
        own.into_iter()
            .zip(all)
            .map(|(own, all)| {
                let used = own.left.is_some() || own.right.is_some();
                self.shown_ports(if used { own } else { all })
            })
            .collect()
    }

    /// A single port is in the middle of the lower edge, where the guide to its
    /// hop starts. Two are in the corners to the sides that their hops leave to.
    fn shown_ports(&self, names: PortNames) -> Vec<Port> {
        let shown = |label: String, side, offset| Port {
            label,
            role: Role::Peer,
            protocol: None,
            spot: Some(Spot { side, offset }),
            visible: true,
        };
        let (left, right) = match (names.left, names.right) {
            (None, None) => return Vec::new(),
            (Some(left), Some(right)) if left != right => (left, right),
            (Some(only), _) | (None, Some(only)) => {
                return vec![shown(only, ConnectionSide::Bottom, 0.5)];
            }
        };
        let (width, height) = (self.frame.box_width, self.frame.line.height);
        let beside = tag_width(&left) + tag_width(&right) < width - TAG_PADDING;
        // A low box has no second line for them under its name.
        if !beside && height <= LOW_BOX {
            return vec![shown(left, ConnectionSide::Bottom, 0.5)];
        }
        // Ports keep away from corners. A tag too short to fill one from there
        // stands clear of it.
        let corner = |label: &str| {
            let half = tag_width(label) / 2.0;
            let fills = half >= PORT_INSET * width;
            (if fills { half } else { half + TAG_PADDING }) / width
        };
        let left = if beside {
            let offset = corner(&left);
            shown(left, ConnectionSide::Bottom, offset)
        } else {
            shown(left, ConnectionSide::Left, 1.0 - RAISED / height)
        };
        let offset = 1.0 - corner(&right);
        vec![left, shown(right, ConnectionSide::Bottom, offset)]
    }

    fn hops(&self) -> Vec<Drawn<'a>> {
        self.layout.hops.iter().map(|hop| self.hop(*hop)).collect()
    }

    /// A hop as a connection between two pins.
    fn hop(&self, placed: Placed<'a>) -> Drawn<'a> {
        let Self {
            breakdown, frame, ..
        } = self;
        let hop = placed.hop;
        let pins = Pins {
            a: frame.at(placed.from, placed.row),
            b: frame.at(placed.to, placed.row),
        };
        let length = count(placed.span()) * frame.pitch;
        let lacks_something = hop.status.is_some();
        let room = length - WIRE_ENDS - name_width("", lacks_something);

        let (share, empty) = caption_place(&placed);
        let caption_length = length * share;
        let mut parts = caption_parts(&placed);
        shorten_caption(&mut parts, caption_length - empty);

        let edge = Edge {
            id: hop.id.clone(),
            connection: hop.connection.0,
            label: shorten(&hop.declared.label, room, TAG_FONT, Keep::Start),
            from: placed.from,
            to: placed.to,
            pins: Some(pins),
            selected: hop.index == self.selected.index,
            tone: if hop.connection == self.selected.connection {
                Some(Tone::Accent)
            } else {
                (lacks_something || hop.warning.is_some()).then_some(Tone::Warning)
            },
            status: hop.status,
            caption: (!parts.is_empty()).then_some(Caption {
                parts,
                beside: placed.expanded,
            }),
            title: Some(breakdown.title(hop)),
            ..Edge::default()
        };
        let middle = Point {
            x: f64::midpoint(pins.a.x, pins.b.x),
            y: pins.a.y,
        };
        let space = Space::of(&edge, pins, middle);
        Drawn {
            placed,
            edge,
            middle,
            space,
        }
    }

    /// From each box down to the last hop at its column, in the accent colour as
    /// far as the selected hop. At the boxes that it does not touch that piece
    /// has no length, so that a transition can make it grow.
    fn guides(&self, nodes: &[Node]) -> Vec<Line> {
        let mut hops = self.layout.hops.iter();
        let selected = hops.find(|hop| hop.hop.index == self.selected.index);
        let columns = self.layout.columns.iter().enumerate();
        columns
            .zip(nodes)
            .flat_map(|((i, column), node)| {
                let end = self.frame.at(i, column.last_row);
                let at = |y: f64| Point { x: end.x, y };
                let top = self.frame.line.bottom();
                let turn = selected
                    .filter(|hop| hop.from == i || hop.to == i)
                    .map_or(top, |hop| self.frame.at(i, hop.row).y);
                let guide = |name: &str, points, tone| Line {
                    id: format!("{name} {}", node.id),
                    kind: LineKind::Guide,
                    points,
                    tone,
                };
                [
                    guide("guide", vec![at(turn), at(end.y + GUIDE_END)], None),
                    guide("chosen", vec![at(top), at(turn)], Some(Tone::Accent)),
                ]
            })
            .collect()
    }

    /// From each hop to those that realize it. They share the way down from
    /// their parent: the one to the selected hop is drawn over those to
    /// incomplete ones, and these over the rest.
    fn realizations(&self, hops: &[Drawn<'a>]) -> Vec<Line> {
        let above = |hop: &&Hop<'a>| self.breakdown.hops.get(hop.parent?);
        let lineage: HashSet<usize> = std::iter::successors(Some(self.selected), above)
            .map(|hop| hop.index)
            .collect();
        let drawn: HashMap<usize, &Drawn<'a>> =
            hops.iter().map(|hop| (hop.placed.hop.index, hop)).collect();
        let mut lines: Vec<Line> = hops
            .iter()
            .filter_map(|drawn_hop| {
                let hop = drawn_hop.placed.hop;
                let parent = drawn.get(&hop.parent?)?;
                Some(Line {
                    id: hop.id.clone(),
                    kind: LineKind::Realization,
                    points: self.descent(hops, parent, drawn_hop),
                    tone: if lineage.contains(&hop.index) {
                        Some(Tone::Accent)
                    } else {
                        hop.status.map(|_| Tone::Warning)
                    },
                })
            })
            .collect();
        lines.sort_by_key(|line| match line.tone {
            Some(Tone::Accent) => 2,
            Some(_) => 1,
            None => 0,
        });
        lines
    }

    /// The way from a hop down to one that realizes it. When parallel hops take
    /// up several rows, a straight line down the middle would make one sibling
    /// look like a child of another. It then runs beside the names in between.
    ///
    /// It always has the same corners, some of them in one place, so that a
    /// transition can move them.
    fn descent(&self, hops: &[Drawn<'a>], parent: &Drawn<'a>, hop: &Drawn<'a>) -> Vec<Point> {
        let half_row = self.frame.row_pitch / 2.0;
        let (from, to) = (parent.middle, hop.middle);
        let (top, bottom) = (from.y + half_row, to.y - half_row);
        // Most hops are in the row below, with nothing to look out for.
        let run = if hop.placed.row == parent.placed.row.saturating_add(1) {
            to.x
        } else {
            run_past(hops, parent, hop)
        };
        let at = |x, y| Point { x, y };
        vec![
            at(from.x, from.y + TAG_HEIGHT / 2.0),
            at(from.x, top),
            at(run, top),
            at(run, bottom),
            at(to.x, bottom),
            at(to.x, to.y - TAG_HEIGHT / 2.0 - TIP),
        ]
    }
}

impl Breakdown<'_> {
    /// The full names in a hop, for its tooltip.
    fn title(&self, hop: &Hop<'_>) -> String {
        let end = |end: &ConnectionEndpoint| {
            let port = self.port(end).unwrap_or_default();
            format!("{}/{port}", self.key(end.component))
        };
        let address = within_root(&hop.address);
        let protocol = self.protocol(hop).unwrap_or("No protocol");
        let (from, to) = (end(&hop.declared.from), end(&hop.declared.to));
        format!("{address} · {protocol} · {from} → {to}")
    }
}

impl Space {
    fn of(edge: &Edge, Pins { a, b }: Pins, middle: Point) -> Self {
        let end = pin_rect(b);
        Self {
            name: edge.tag(middle).rect,
            caption: edge.caption_rect(middle),
            pins: [pin_rect(a), end],
            head: Rect {
                x: if b.x > a.x {
                    end.x - ARROW_LENGTH
                } else {
                    end.right()
                },
                y: middle.y - ARROW_HALF_WIDTH,
                width: ARROW_LENGTH,
                height: 2.0 * ARROW_HALF_WIDTH,
            },
        }
    }

    fn parts(&self) -> impl Iterator<Item = Rect> {
        let Self {
            name,
            caption,
            pins: [a, b],
            head,
        } = *self;
        [Some(name), caption, Some(a), Some(b), Some(head)]
            .into_iter()
            .flatten()
    }
}

/// What is under the name of a hop. The hops that realize it say most of that
/// when they are drawn below it.
fn caption_parts(placed: &Placed<'_>) -> Vec<CaptionPart> {
    let hop = placed.hop;
    let mut parts = if placed.expanded {
        hop.shared.then(shared).into_iter().collect()
    } else {
        hop.traits.clone()
    };
    parts.extend(hop.warning.clone().map(|warning| CaptionPart {
        icon: Some("triangle-exclamation-point".to_owned()),
        text: Some(warning),
        tone: Some(Tone::Warning),
        ..CaptionPart::default()
    }));
    parts
}

/// The share of a hop's length that its caption can have, and how much of that
/// stays empty. Lines leave from the middle of a name to the hops below it.
const fn caption_place(placed: &Placed<'_>) -> (f64, f64) {
    if placed.expanded {
        (0.5, CAPTION_ASIDE + CAPTION_END)
    } else {
        (1.0, CAPTION_END + CAPTION_END)
    }
}

/// Makes a caption fit into `room` as far as that is possible. Its protocol
/// gives way to the rest.
fn shorten_caption(parts: &mut [CaptionPart], room: f64) {
    let excess = caption_width(parts) - room;
    if excess <= 0.0 {
        return;
    }
    for part in parts.iter_mut().filter(|part| part.mono) {
        if let Some(text) = &mut part.text {
            let room = mono_width(text, TAG_FONT) - excess;
            *text = shorten(text, room, TAG_FONT, Keep::Start);
        }
    }
}

/// Where the line from `parent` down to `hop` runs past the rows in between.
fn run_past(hops: &[Drawn<'_>], parent: &Drawn<'_>, hop: &Drawn<'_>) -> f64 {
    let (above, row) = (parent.placed.row, hop.placed.row);
    // Many hops can be between the same columns.
    let mut between: Vec<Rect> = Vec::new();
    for other in hops {
        if other.placed.row > above && other.placed.row < row {
            for part in other.space.parts() {
                let part = Rect { y: 0.0, ..part };
                if !between.contains(&part) {
                    between.push(part);
                }
            }
        }
    }
    // A hop further down gets its own run, straight above it.
    let below = hops.iter().filter(|other| other.placed.row > row);
    let taken: Vec<f64> = below.map(|other| other.middle.x).collect();
    clear_run(&between, hop.middle.x, parent.middle.x, &taken)
}

/// Where a line can run down past the parts of the hops in between: straight
/// above its target or below its parent if nothing is in the way, else beside
/// the part closest to the target. The runs at `taken` belong to other lines.
fn clear_run(between: &[Rect], target: f64, parent: f64, taken: &[f64]) -> f64 {
    let clear = |x: f64, space: f64| {
        between
            .iter()
            .all(|part| (x - part.center().x).abs() >= part.width / 2.0 + space)
    };
    let [_, least] = PASSING;
    if clear(target, least) {
        return target;
    }
    // On both sides of each part, with more or less space.
    let mut beside: Vec<[(f64, f64); 2]> = between
        .iter()
        .flat_map(|part| {
            [-1.0_f64, 1.0].map(|side| {
                PASSING.map(|space| {
                    let away = part.width / 2.0 + space + 2.0;
                    (part.center().x + away.copysign(side), space)
                })
            })
        })
        .collect();
    beside.sort_by(|[(a, _), _], [(b, _), _]| (a - target).abs().total_cmp(&(b - target).abs()));
    let beside = beside
        .into_iter()
        .filter_map(|runs| runs.into_iter().find(|(x, space)| clear(*x, *space)));
    let mut first = None;
    for x in Some(parent)
        .filter(|x| clear(*x, least))
        .into_iter()
        .chain(beside.map(|(x, _)| x))
    {
        if taken.iter().all(|run| (x - run).abs() >= RUN_GAP) {
            return x;
        }
        first.get_or_insert(x);
    }
    first.unwrap_or(target)
}

#[cfg(test)]
mod tests {
    use super::super::samples::{
        ASTRAY, ASTRAY_TWICE, NESTED, PARALLEL, WARNINGS, blocked_homelab, breakdown, edited,
        homelab, model,
    };
    use super::*;
    use crate::drawing::Drawing;
    use crate::scene::Status;

    const ROOMS: [Area; 5] = [
        area(696.0, 446.0),
        area(952.0, 387.0),
        area(952.0, 430.0),
        area(1112.0, 550.0),
        area(1592.0, 730.0),
    ];

    const fn area(width: f64, height: f64) -> Area {
        Area { width, height }
    }

    /// All layers with one of the hops selected, on a page of 1440 by 900.
    fn draw(breakdown: &Breakdown<'_>, selected: &str) -> Scene {
        draw_in(breakdown, selected, area(1112.0, 550.0))
    }

    fn draw_in(breakdown: &Breakdown<'_>, selected: &str, room: Area) -> Scene {
        let selected = breakdown.find(selected).index;
        let sheet = breakdown.sheet(selected, usize::MAX, room);
        sheet.unwrap().scene
    }

    /// The ports on each box and where they are on it.
    fn ports(scene: &Scene) -> Vec<String> {
        let ports = scene.nodes.iter().map(|node| {
            let ports = node.ports.iter().map(|port| {
                let Spot { side, offset } = port.spot.unwrap();
                let corner = match offset.total_cmp(&0.5) {
                    std::cmp::Ordering::Less => " left",
                    std::cmp::Ordering::Equal => "",
                    std::cmp::Ordering::Greater => " right",
                };
                format!("{} {side:?}{corner}", port.label)
            });
            ports.collect::<Vec<_>>().join(", ")
        });
        ports.collect()
    }

    fn edge<'a>(scene: &'a Scene, name: &str) -> &'a Edge {
        let end = format!("/{name}");
        let mut edges = scene.edges.iter();
        edges.find(|edge| edge.id.ends_with(&end)).unwrap()
    }

    fn ids(scene: &Scene) -> HashSet<&str> {
        let nodes = scene.nodes.iter().map(|node| node.id.as_str());
        let edges = scene.edges.iter().map(|edge| edge.id.as_str());
        // A hop and the line that leads to it have the same one.
        let guides = scene.lines.iter().map(|line| line.id.as_str());
        nodes.chain(edges).chain(guides).collect()
    }

    #[test]
    fn boxes_name_the_ports_of_the_selected_layer() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        assert_eq!(
            ports(&draw(&photos, "photos")),
            ["browser Bottom", "", "", "", "", "", "immich/http Bottom"]
        );
        // Both ends at ovh are the same port.
        let vpn = "wireguard Bottom";
        assert_eq!(
            ports(&draw(&photos, "laptop-vpn")),
            [vpn, "", "", vpn, "", "", vpn]
        );
    }

    #[test]
    fn the_selected_hop_shows_its_own_ports_at_its_ends() {
        let homelab = model(&homelab());
        let photos = breakdown(&homelab, "photos");
        assert_eq!(
            ports(&draw(&photos, "home-uplink")),
            [
                "wifi Bottom",
                "wan Bottom",
                "home Bottom",
                "eth Bottom",
                // On the way back the route comes from the other side.
                "datacentre Bottom left, home Bottom right",
                "wan Bottom left, eth Bottom right",
                "eth Bottom",
            ]
        );
        assert_eq!(
            ports(&draw(&photos, "home-uplink//2"))[4..],
            ["home Bottom", "wan Bottom", "eth Bottom"]
        );
        let parallel = model(PARALLEL);
        let link = breakdown(&parallel, "link");
        for (cable, port) in [("cable-1", "eth1 Bottom"), ("cable-2", "eth2 Bottom")] {
            assert_eq!(ports(&draw(&link, cable)), [port, port]);
        }
    }

    #[test]
    fn two_ports_are_in_the_corners_of_their_box() {
        // A name of one letter is too short to fill a corner.
        let main = homelab()
            .replace("\"wan\"", "\"w\"")
            .replace("/wan\"", "/w\"");
        let model = model(&main);
        let scene = draw(&breakdown(&model, "photos"), "ethernet");
        let drawing = Drawing::of(&scene).unwrap();
        let beside = drawing.nodes[1..3].iter().map(|node| {
            let rect = node.node.frame.rect();
            let [left, right] = [0, 1].map(|port: usize| node.ports[port].tag.rect);
            assert!((left.y - right.y).abs() < 1e-9);
            [left.x - rect.x, rect.right() - right.right()]
                .map(|space| (space * 10.0).round() / 10.0)
        });
        assert_eq!(beside.collect::<Vec<_>>(), [[0.0, 4.0], [0.0, 0.0]]);
    }

    #[test]
    fn one_of_two_long_ports_is_above_the_other() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let scene = draw_in(&photos, "ethernet", area(952.0, 480.0));
        assert_eq!(
            ports(&scene)[1..3],
            [
                "wifi Bottom left, wan Bottom right",
                "home Left right, datacentre Bottom right",
            ]
        );
        // A low box has no room for that.
        let low = draw_in(&photos, "ethernet", area(952.0, 300.0));
        assert_eq!(ports(&low)[2], "home Bottom");
    }

    #[test]
    fn names_decide_how_much_room_a_drawing_needs() {
        let needs = |main: &str, label| {
            let model = model(main);
            let breakdown = breakdown(&model, label);
            let needs = breakdown.needs(&Layout::new(&breakdown, usize::MAX));
            let rounded = [needs.pitch, needs.name].map(|width| (width * 10.0).round() / 10.0);
            (needs.columns, needs.rows, rounded)
        };
        // `home-uplink` between two places, and `thinkcentre` in its box.
        assert_eq!(needs(&homelab(), "photos"), (7, 5, [107.4, 89.8]));
        // A blocker has an icon in front of its name.
        let (_, _, [blocked, _]) = needs(&blocked_homelab(), "thinkcentre-vpn");
        assert!((blocked - 141.0).abs() < 1e-9, "{blocked}");
        // With a warning in it, the caption of `cable-1` is wider than its name.
        assert_eq!(needs(PARALLEL, "link"), (2, 4, [85.8, 29.6]));
        let unfit = edited(PARALLEL, &[("encapsulates = [\"ip\"]", "")]);
        assert_eq!(needs(&unfit, "link"), (2, 4, [117.8, 29.6]));
        // The port `os/local` is wider than the name of its server.
        assert_eq!(needs(NESTED, "query"), (3, 5, [80.4, 51.2]));
    }

    #[test]
    fn parts_keep_their_ids_when_layers_are_hidden() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let all = photos.scene(0, 5).unwrap();
        for layers in 1..5 {
            let fewer = photos.scene(0, layers).unwrap();
            assert!(fewer.edges.len() < all.edges.len());
            assert!(ids(&fewer).is_subset(&ids(&all)), "{layers}");
        }
        // And in the breakdown of another connection.
        let vpn = breakdown(&model, "laptop-vpn").scene(0, 5).unwrap();
        assert!(ids(&vpn).is_subset(&ids(&all)));
    }

    #[test]
    fn the_selected_hop_is_marked_wherever_it_is_used() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let scene = draw(&photos, "home-uplink//2");
        let marks = |name| (edge(&scene, name).selected, edge(&scene, name).tone);
        assert_eq!(marks("home-uplink//2"), (true, Some(Tone::Accent)));
        assert_eq!(marks("home-uplink"), (false, Some(Tone::Accent)));
        assert_eq!(marks("wifi"), (false, None));
        assert_eq!(scene.edges.iter().filter(|edge| edge.selected).count(), 1);
    }

    #[test]
    fn a_hidden_hop_leaves_the_selection_to_its_closest_parent() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let wifi = photos.find("wifi").index;
        let selected = |layers| {
            let scene = photos.scene(wifi, layers).unwrap();
            let selected = scene.edges.into_iter().find(|edge| edge.selected);
            selected.unwrap().label
        };
        let names = ["photos", "vpn-network", "laptop-vpn", "laptop-wan", "wifi"];
        assert_eq!([1, 2, 3, 4, 5].map(selected), names);
        assert_eq!(photos.scene(99, 5), None);
    }

    #[test]
    fn a_page_says_where_the_selected_hop_is() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let wifi = photos.find("wifi").index;
        for room in [area(1112.0, 550.0), area(300.0, 200.0)] {
            let sheet = photos.sheet(wifi, 5, room).unwrap();
            assert!(sheet.width >= room.width && sheet.height >= room.height);
            let Camera { x, y, zoom } = sheet.camera;
            let drawing = Drawing::of(&sheet.scene).unwrap();
            let mut edges = drawing.edges.iter().flatten();
            let name = edges.find(|drawn| drawn.edge.selected).unwrap().tag.rect;
            let expected = [name.x - x, name.y - y, name.width, name.height];
            let Rect {
                x,
                y,
                width,
                height,
            } = sheet.selected;
            for (expected, length) in expected.iter().zip([x, y, width, height]) {
                assert!((expected - length / zoom).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn what_a_hop_lacks_is_marked() {
        let model_ = model(&blocked_homelab());
        let scene = draw(&breakdown(&model_, "photos"), "photos");
        let marks = |scene: &Scene, name| (edge(scene, name).status, edge(scene, name).tone);
        let warning = Some(Tone::Warning);
        assert_eq!(
            marks(&scene, "vpn-network"),
            (Some(Status::Incomplete), warning)
        );
        assert_eq!(
            marks(&scene, "thinkcentre-vpn"),
            (Some(Status::Blocker), warning)
        );
        assert_eq!(marks(&scene, "laptop-vpn"), (None, None));

        let model_ = model(&edited(NESTED, &WARNINGS));
        let scene = draw(&breakdown(&model_, "query"), "query");
        assert_eq!(marks(&scene, "cable"), (None, warning));
        let caption = edge(&scene, "cable").caption.as_ref().unwrap();
        let last = caption.parts.last().unwrap();
        assert_eq!(
            (last.text.as_deref(), last.tone),
            (Some("Off route"), warning)
        );
    }

    #[test]
    fn a_hop_says_less_when_those_that_realize_it_are_below() {
        let model = model(&homelab());
        let photos = breakdown(&model, "photos");
        let caption = |name, layers| {
            let scene = photos.scene(0, layers).unwrap();
            let caption = edge(&scene, name).caption.as_ref()?;
            let words = |part: &CaptionPart| {
                let icon = || part.icon.clone();
                part.text.clone().or_else(icon)
            };
            let words: Vec<String> = caption.parts.iter().filter_map(words).collect();
            Some((words.join(" "), caption.beside))
        };
        assert_eq!(
            caption("laptop-wan", 4),
            Some(("layers ip".to_owned(), false))
        );
        assert_eq!(caption("laptop-wan", 5), None);
        let leaf = "leaf ethernet link-2".to_owned();
        assert_eq!(caption("home-uplink", 5), Some((leaf, false)));
    }

    #[test]
    fn guides_are_marked_from_the_boxes_to_the_selected_hop() {
        let model = model(&homelab());
        let scene = draw(&breakdown(&model, "photos"), "wifi");
        let row = edge(&scene, "wifi").pins.unwrap().a.y;
        for node in &scene.nodes {
            let line = |name: &str| {
                let id = format!("{name} {}", node.id);
                scene.lines.iter().find(|line| line.id == id).unwrap()
            };
            let (chosen, guide) = (line("chosen"), line("guide"));
            let rect = node.frame.rect();
            let at = |y| Point {
                x: rect.center().x,
                y,
            };
            // It has no length at the boxes that the hop does not touch.
            let end = if node.index < 2 { row } else { rect.bottom() };
            assert_eq!(chosen.points, [at(rect.bottom()), at(end)]);
            assert_eq!(guide.points[0], at(end));
            assert_eq!((chosen.tone, guide.tone), (Some(Tone::Accent), None));
        }
    }

    #[test]
    fn the_lines_above_the_selected_hop_are_marked_and_drawn_last() {
        let model = model(&homelab());
        let scene = draw(&breakdown(&model, "photos"), "wifi");
        let lines = scene
            .lines
            .iter()
            .filter(|line| line.kind == LineKind::Realization);
        let tones: Vec<_> = lines.map(|line| line.tone).collect();
        // From `photos` through `vpn-network`, `laptop-vpn` and `laptop-wan`.
        let (others, above) = tones.split_at(tones.len() - 4);
        assert!(others.iter().all(Option::is_none));
        assert!(above.iter().all(|tone| *tone == Some(Tone::Accent)));
    }

    #[test]
    fn a_name_without_enough_room_is_cut_and_whole_in_its_title() {
        let long = "uplink-from-home-to-the-provider-in-the-next-town";
        let model = model(&homelab().replace("home-uplink", long));
        let scene = draw(&breakdown(&model, "photos"), "photos");
        let uplink = edge(&scene, long);
        assert!(uplink.label.starts_with("uplink-") && uplink.label.ends_with('…'));
        assert_eq!(
            uplink.title.as_deref(),
            Some(
                format!("{long} · ethernet · homelab/router/wan → homelab/internet/home").as_str()
            )
        );
    }

    #[test]
    fn a_warning_is_never_cut_short() {
        let twice = edited(ASTRAY, &ASTRAY_TWICE);
        for (main, pitch) in [(ASTRAY, 270.0), (&twice, 300.0)] {
            let model = model(main);
            let request = breakdown(&model, "request");
            let scene = request.scene(0, usize::MAX).unwrap();
            let caption = edge(&scene, "first").caption.as_ref().unwrap();
            let warning = caption.parts.last().unwrap().text.as_deref();
            assert_eq!(warning, Some("Off route · Incompatible"));
            let [a, b] = [0, 1].map(|node: usize| scene.nodes[node].frame.x);
            assert!((b - a - pitch).abs() < 1e-9, "{}", b - a);
        }
    }

    #[test]
    fn a_line_goes_past_the_hops_above_its_target() {
        let part = |center: f64, width: f64| Rect {
            x: center - width / 2.0,
            y: 0.0,
            width,
            height: 0.0,
        };
        let (unrelated, above) = (part(198.0, 200.0), part(1275.0, 200.0));
        let run = |between: &[Rect], taken: &[f64]| clear_run(between, 1275.0, 1275.0, taken);
        assert!((run(&[unrelated], &[]) - 1275.0).abs() < 1e-9);
        assert!((run(&[unrelated, above], &[]) - 1167.0).abs() < 1e-9);
        // Another line runs there already.
        assert!((run(&[unrelated, above], &[1160.0]) - 1383.0).abs() < 1e-9);

        // Between a long name and the pins of its hop, and closer to it when
        // there is an arrowhead as well.
        let hop = [part(100.0, 67.0), part(45.0, 7.0), part(155.0, 7.0)];
        assert!((clear_run(&hop, 100.0, 100.0, &[]) - 58.5).abs() < 1e-9);
        let hop = [&hop[..], &[part(147.5, 8.0)]].concat();
        assert!((clear_run(&hop, 100.0, 100.0, &[]) - 138.5).abs() < 1e-9);
    }

    /// Least distance between two areas along either axis, 0 if they meet.
    fn distance(a: Rect, b: Rect) -> f64 {
        [
            b.x - a.right(),
            a.x - b.right(),
            b.y - a.bottom(),
            a.y - b.bottom(),
        ]
        .into_iter()
        .fold(0.0, f64::max)
    }

    /// Calls `check` with every connection of the samples, drawn to every depth
    /// for pages of every size.
    fn in_every_drawing(check: impl Fn(&Plan<'_>, &str)) {
        let long_names = homelab()
            .replace("home-uplink", "uplink-from-home-to-the-provider")
            .replace("datacentre", "datacentre-gravelines-hall-4");
        for main in [
            homelab(),
            blocked_homelab(),
            long_names,
            NESTED.to_owned(),
            edited(NESTED, &WARNINGS),
            PARALLEL.to_owned(),
            ASTRAY.to_owned(),
            edited(ASTRAY, &ASTRAY_TWICE),
        ] {
            let model = model(&main);
            for index in 0..model.connections.len() {
                let breakdown = Breakdown::new(&model, rhizome_core::ConnectionId(index)).unwrap();
                let layers = breakdown.hops.iter().map(|hop| hop.depth).max().unwrap();
                for (layers, room) in
                    (1..=layers).flat_map(|layers| ROOMS.map(|room| (layers, room)))
                {
                    for selected in 0..breakdown.hops.len() {
                        let frame = |needs: &Needs| Frame::fit(needs, room);
                        let plan = Plan::new(&breakdown, selected, layers, frame).unwrap();
                        let name = &breakdown.hops[0].id;
                        check(
                            &plan,
                            &format!("{name}, {selected}, {layers} layers, {room:?}"),
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn names_are_clear_of_all_other_parts() {
        in_every_drawing(|plan, drawing| {
            let hops = plan.hops();
            for (i, hop) in hops.iter().enumerate() {
                let Space {
                    name,
                    caption,
                    pins: [a, b],
                    head,
                } = hop.space;
                for part in [a, b, head] {
                    assert!(distance(name, part) > 3.0, "{drawing}: {}", hop.edge.id);
                }
                // The next hop of its row starts where this one ends.
                let [a, b] = [a, b].map(|pin| pin.center().x);
                for text in [Some(name), caption].into_iter().flatten() {
                    let inside = text.x > a.min(b) + 5.0 && text.right() < a.max(b) - 5.0;
                    assert!(inside, "{drawing}: {}", hop.edge.id);
                }
                for (_, other) in hops.iter().enumerate().filter(|(j, _)| *j != i) {
                    for part in other.space.parts() {
                        for text in [Some(name), caption].into_iter().flatten() {
                            assert!(
                                distance(text, part) > 1.0,
                                "{drawing}: {}, {}",
                                hop.edge.id,
                                other.edge.id
                            );
                        }
                    }
                }
            }
        });
    }

    #[test]
    fn lines_are_clear_of_names_and_pins() {
        in_every_drawing(|plan, drawing| {
            let hops = plan.hops();
            for line in plan.realizations(&hops) {
                assert_eq!(line.points.len(), 6, "{drawing}: {}", line.id);
                let hop = hops.iter().find(|hop| hop.edge.id == line.id).unwrap();
                let parent = hop.placed.hop.parent.unwrap();
                // It starts at the edge of its parent's name.
                let others = hops.iter().flat_map(|other| {
                    let own = usize::from(other.placed.hop.index == parent);
                    other.space.parts().skip(own)
                });
                let others: Vec<Rect> = others.collect();
                for ends in line.points.windows(2) {
                    let piece = Rect {
                        x: ends[0].x.min(ends[1].x),
                        y: ends[0].y.min(ends[1].y),
                        width: (ends[0].x - ends[1].x).abs(),
                        height: (ends[0].y - ends[1].y).abs(),
                    };
                    for part in &others {
                        assert!(distance(piece, *part) > 1.0, "{drawing}: {}", line.id);
                    }
                }
            }
        });
    }

    #[test]
    fn ports_fit_into_their_box_below_its_name() {
        in_every_drawing(|plan, drawing| {
            let scene = plan.scene(plan.hops());
            for node in Drawing::of(&scene).unwrap().nodes {
                let rect = node.node.frame.rect();
                let label = &node.label;
                let below_baseline = 0.2 * LABEL_FONT;
                let name_end = rect.y + label.text.y + below_baseline;
                let tags: Vec<Rect> = node.ports.iter().map(|port| port.tag.rect).collect();
                for tag in &tags {
                    assert!(
                        tag.x > rect.x - 0.01 && tag.right() < rect.right() + 0.01,
                        "{drawing}"
                    );
                    assert!(
                        tag.y >= name_end && tag.bottom() < rect.bottom() + 0.01,
                        "{drawing}"
                    );
                }
                if let [one, two] = tags[..] {
                    assert!(distance(one, two) >= 1.0, "{drawing}");
                }
            }
        });
    }
}
