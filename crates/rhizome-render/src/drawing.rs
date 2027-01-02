//! Where everything in a scene goes on the canvas.

use crate::FontError;
use crate::geometry::{
    Anchor, Axis, End, IconSpot, LabelLayout, Point, Rect, Route, label_layout, line_path,
    pin_rect, port_anchor, spread_anchor, tip,
};
use crate::notes::NoteDrawing;
use crate::scene::{Edge, LabelTween, Line, LineKind, Node, Note, Pins, Port, Role, Scene};
use crate::tag::tag_width;
pub use crate::tag::{DrawnCaption, DrawnCaptionPart, DrawnTag};
use rhizome_core::ConnectionSide;
use serde::Serialize;
use std::collections::HashMap;

/// A scene with every part of it placed. Boxes come first, then lines,
/// connections, the name tags of ports and notes, each drawn over what comes
/// before it.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Drawing<'a> {
    /// The boxes, as in [`Scene::nodes`].
    #[cfg_attr(feature = "typescript", tsify(type = "DrawnNode[]"))]
    pub nodes: Vec<DrawnNode<'a>>,
    /// The lines that are no connections, as in [`Scene::lines`].
    #[cfg_attr(feature = "typescript", tsify(type = "DrawnLine[]"))]
    pub lines: Vec<DrawnLine<'a>>,
    /// The connections, as in [`Scene::edges`]. One of them is `None` when a box
    /// at its ends is missing.
    #[cfg_attr(feature = "typescript", tsify(type = "(DrawnEdge | null)[]"))]
    pub edges: Vec<Option<DrawnEdge<'a>>>,
    /// The notes, for a picture. The web app asks for a [`NoteDrawing`] when
    /// the text of a note changes, and not whenever something moves.
    #[serde(skip)]
    pub notes: Vec<DrawnNote<'a>>,
}

/// A box with its label and the ports on its outline.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnNode<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub node: &'a Node,
    /// The icon and the label, from the top left of the box.
    pub label: LabelLayout,
    /// The editor's warning icon, relative to the same origin as the label.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub badge: Option<IconSpot>,
    /// The ports that show: those that a connection uses, and those that the
    /// view always shows.
    #[cfg_attr(feature = "typescript", tsify(type = "DrawnPort[]"))]
    pub ports: Vec<DrawnPort<'a>>,
}

/// A port on the outline of a box, with its name tag.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnPort<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub port: &'a Port,
    /// Its place in [`Node::ports`].
    pub index: usize,
    /// Where it is.
    #[cfg_attr(feature = "typescript", tsify(type = "ScenePoint"))]
    pub at: Point,
    /// The side of the box it is on.
    #[cfg_attr(feature = "typescript", tsify(type = "ConnectionSide"))]
    pub side: ConnectionSide,
    /// The name, which hangs into the box.
    pub tag: DrawnTag,
    /// The connections that use it, as places in [`Scene::edges`].
    pub edges: Vec<usize>,
}

/// A line that is no connection.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnLine<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub line: &'a Line,
    /// The line, as an SVG path.
    pub path: String,
    /// The open tip at its end, as an SVG path.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub tip: Option<String>,
}

/// A connection.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DrawnEdge<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub edge: &'a Edge,
    /// The line, as an SVG path.
    pub path: String,
    /// The corners of each arrowhead, as SVG points.
    pub heads: Vec<String>,
    /// The middle of its name tag.
    #[cfg_attr(feature = "typescript", tsify(type = "ScenePoint"))]
    pub name: Point,
    /// Whether the line runs vertically under the name tag.
    #[serde(rename = "verticalAtLabel")]
    pub vertical_at_label: bool,
    /// The name.
    pub tag: DrawnTag,
    /// The caption under the name.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub caption: Option<DrawnCaption>,
}

/// A note.
#[derive(Debug)]
pub struct DrawnNote<'a> {
    /// What is drawn.
    pub note: &'a Note,
    /// Its text, as it is at scale 1.
    pub drawing: NoteDrawing,
    /// The area it covers.
    pub bounds: Rect,
}

/// A port with its place in [`Node::ports`] and on the outline.
type PlacedPort<'a> = (usize, &'a Port, Anchor);

/// What a connection finds where it ends: a box and its ports.
#[derive(Clone, Copy)]
struct Target<'a> {
    rect: Rect,
    ports: &'a [PlacedPort<'a>],
}

impl DrawnEdge<'_> {
    /// The squares at the ends of a connection in open space.
    #[must_use]
    pub fn pins(&self) -> Option<[Rect; 2]> {
        let Pins { a, b } = self.edge.pins?;
        Some([pin_rect(a), pin_rect(b)])
    }
}

impl<'a> Drawing<'a> {
    /// Places everything in `scene`.
    ///
    /// # Errors
    /// Fails if there are notes and the built-in fonts cannot be read.
    pub fn of(scene: &'a Scene) -> Result<Self, FontError> {
        let ports: Vec<Vec<PlacedPort<'a>>> = scene.nodes.iter().map(place_ports).collect();
        // While a diagram turns into another one, two boxes can have the same
        // index. The last one counts, but its ports only if it has any.
        let mut targets: HashMap<usize, Target<'_>> = HashMap::with_capacity(scene.nodes.len());
        for (node, ports) in scene.nodes.iter().zip(&ports) {
            let rect = node.frame.rect();
            let target = targets.entry(node.index).or_insert(Target { rect, ports });
            target.rect = rect;
            if !ports.is_empty() {
                target.ports = ports;
            }
        }
        let edges: Vec<Option<DrawnEdge<'a>>> = scene
            .edges
            .iter()
            .map(|edge| draw_edge(edge, &targets))
            .collect();

        // The ports in use, by box: the port's name and the connection.
        let mut used: Vec<(usize, usize, &str)> = Vec::new();
        for (i, drawn) in edges.iter().enumerate() {
            let Some(DrawnEdge { edge, .. }) = drawn else {
                continue;
            };
            for (node, port) in [(edge.from, &edge.from_port), (edge.to, &edge.to_port)] {
                used.extend(port.as_deref().map(|port| (node, i, port)));
            }
        }
        used.sort_unstable();
        let nodes = scene
            .nodes
            .iter()
            .zip(ports)
            .map(|(node, ports)| DrawnNode {
                node,
                label: place_label(node),
                badge: node.has_warnings.then(|| {
                    // Center the icon and its circular surround on the corner.
                    let size = 12.0;
                    IconSpot {
                        x: node.frame.width - size / 2.0,
                        y: -size / 2.0,
                        size,
                    }
                }),
                ports: ports_that_show(node, ports, &used),
            })
            .collect();
        Ok(Self {
            nodes,
            lines: scene.lines.iter().map(draw_line).collect(),
            edges,
            notes: scene
                .notes
                .iter()
                .map(draw_note)
                .collect::<Result<_, _>>()?,
        })
    }

    /// The area that all of this covers, or `None` if there is nothing.
    #[must_use]
    pub fn bounds(&self) -> Option<Rect> {
        let boxes = self.nodes.iter().map(|node| node.node.frame.rect());
        let ports = self.nodes.iter().flat_map(|node| &node.ports);
        let points = self.lines.iter().flat_map(|line| &line.line.points);
        let edges = self.edges.iter().flatten().flat_map(|edge| {
            let caption = edge.caption.as_ref().map(|caption| caption.strip);
            let pins = edge.pins().into_iter().flatten();
            pins.chain(caption).chain([edge.tag.rect])
        });
        boxes
            .chain(ports.map(|port| port.tag.rect))
            .chain(points.map(point))
            .chain(edges)
            .chain(self.notes.iter().map(|note| note.bounds))
            .reduce(Rect::union)
    }
}

/// The area of a point.
const fn point(&Point { x, y }: &Point) -> Rect {
    Rect {
        x,
        y,
        width: 0.0,
        height: 0.0,
    }
}

fn draw_line(line: &Line) -> DrawnLine<'_> {
    let end = line.points.last();
    DrawnLine {
        line,
        path: line_path(&line.points),
        tip: end.filter(|_| line.kind == LineKind::Realization).map(tip),
    }
}

fn draw_note(note: &Note) -> Result<DrawnNote<'_>, FontError> {
    let drawing = NoteDrawing::new(&note.text)?;
    Ok(DrawnNote {
        note,
        bounds: drawing.area(note.x, note.y, note.scale),
        drawing,
    })
}

/// Places the icon and the label of a box, also on their way.
fn place_label(node: &Node) -> LabelLayout {
    if let Some(LabelTween { from, to, t }) = node.label_tween {
        return from.toward(to, &node.label, t);
    }
    label_layout(
        &node.label,
        node.frame.text_align,
        node.frame.font_size.unwrap_or_default(),
        node.frame.width,
        node.frame.height,
        node.icon.is_some(),
    )
}

/// The ports of a box with their places on its outline: those that the view
/// has moved, then the others by role.
fn place_ports(node: &Node) -> Vec<PlacedPort<'_>> {
    let rect = node.frame.rect();
    let ports = || node.ports.iter().enumerate();
    let mut placed = Vec::with_capacity(node.ports.len());
    placed.extend(ports().filter_map(|(index, port)| {
        let spot = port.spot?;
        Some((index, port, port_anchor(rect, spot.side, spot.offset)))
    }));
    for (role, side) in [
        (Role::Consumer, ConnectionSide::Left),
        (Role::Provider, ConnectionSide::Right),
        (Role::Peer, ConnectionSide::Bottom),
    ] {
        let group = || ports().filter(|(_, port)| port.spot.is_none() && port.role == role);
        let n = group().count();
        let group = group().enumerate();
        placed
            .extend(group.map(|(i, (index, port))| (index, port, spread_anchor(rect, side, i, n))));
    }
    placed
}

/// Those of `ports` that the view always shows or that are in `used`, which is
/// sorted by box.
fn ports_that_show<'a>(
    node: &Node,
    ports: Vec<PlacedPort<'a>>,
    used: &[(usize, usize, &str)],
) -> Vec<DrawnPort<'a>> {
    let start = used.partition_point(|(index, ..)| *index < node.index);
    let used = used.get(start..).unwrap_or_default();
    let used = used.iter().take_while(|(index, ..)| *index == node.index);
    ports
        .into_iter()
        .filter_map(|(index, port, Anchor { at, side })| {
            let edges = used.clone().filter(|(.., label)| *label == port.label);
            let edges: Vec<usize> = edges.map(|(_, edge, _)| *edge).collect();
            (port.visible || !edges.is_empty()).then(|| DrawnPort {
                port,
                index,
                at,
                side,
                tag: DrawnTag::of_port(&port.label, at, side),
                edges,
            })
        })
        .collect()
}

fn draw_edge<'a>(edge: &'a Edge, targets: &HashMap<usize, Target<'_>>) -> Option<DrawnEdge<'a>> {
    let anchor = |node: usize, port: &Option<String>| {
        let label = port.as_deref()?;
        let mut ports = targets.get(&node)?.ports.iter();
        let (.., anchor) = ports.find(|(_, port, _)| port.label == label)?;
        Some((*anchor, tag_width(label)))
    };
    let from = anchor(edge.from, &edge.from_port);
    let to = anchor(edge.to, &edge.to_port);
    let [box_a, box_b] = match edge.pins {
        Some(Pins { a, b }) => [pin_rect(a), pin_rect(b)],
        None => [targets.get(&edge.from)?.rect, targets.get(&edge.to)?.rect],
    };
    let route = Route::between(
        box_a,
        from.map(|(anchor, _)| anchor),
        box_b,
        to.map(|(anchor, _)| anchor),
    );
    let end = |port: Option<(Anchor, f64)>, arrow| End {
        tag: port.map(|(anchor, width)| (anchor.side, width)),
        arrow,
    };
    let ends = [
        end(from, edge.arrow.at_start()),
        end(to, edge.arrow.at_end()),
    ];
    let mut heads = Vec::new();
    if edge.arrow.at_end() {
        heads.push(route.head_at_b());
    }
    if edge.arrow.at_start() {
        heads.push(route.head_at_a());
    }
    // Between pins the name is in the very middle, where the lines from and to
    // other connections meet it.
    let (name, axis) = route.name(edge.pins.map_or(ends, |_| [End::default(); 2]));
    Some(DrawnEdge {
        edge,
        path: route.path(ends),
        heads,
        name,
        vertical_at_label: axis == Axis::Vertical,
        tag: edge.tag(name),
        caption: edge.drawn_caption(name),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::{TextAlign, TextAnchor, TextSpot};
    use crate::scene::{Arrow, Caption, Frame, Spot};

    fn node(index: usize, x: f64, ports: &[(&str, Role, bool)]) -> Node {
        Node {
            id: format!("s/{index}"),
            index,
            label: index.to_string(),
            frame: Frame {
                x,
                y: 0.0,
                width: 100.0,
                height: 60.0,
                text_align: TextAlign::Center,
                font_size: None,
            },
            ports: ports
                .iter()
                .map(|(label, role, visible)| Port {
                    label: (*label).to_owned(),
                    role: *role,
                    protocol: None,
                    spot: None,
                    visible: *visible,
                })
                .collect(),
            ..Node::default()
        }
    }

    fn edge(from: (usize, &str), to: (usize, &str), arrow: Arrow) -> Edge {
        Edge {
            label: "wire".to_owned(),
            from: from.0,
            to: to.0,
            from_port: Some(from.1.to_owned()),
            to_port: Some(to.1.to_owned()),
            arrow,
            ..Edge::default()
        }
    }

    fn tags<'a>(drawing: &'a Drawing<'_>) -> Vec<(&'a str, String, ConnectionSide)> {
        drawing
            .nodes
            .iter()
            .flat_map(|node| &node.ports)
            .map(|port| (port.port.label.as_str(), port.at.to_string(), port.side))
            .collect()
    }

    /// The connections that are drawn.
    fn wires<'a>(drawing: &'a Drawing<'_>) -> Vec<&'a DrawnEdge<'a>> {
        drawing.edges.iter().flatten().collect()
    }

    #[test]
    fn warning_badge_is_centered_on_the_top_right_corner() {
        let mut scene = Scene::default();
        let mut component = node(0, 100.0, &[]);
        component.frame.text_align = TextAlign::TopLeft;
        component.icon = Some("laptop".into());
        component.has_warnings = true;
        scene.nodes.push(component);
        scene.nodes.push(node(1, 0.0, &[]));
        let drawing = Drawing::of(&scene).unwrap();
        let drawn = &drawing.nodes[0];
        let badge = drawn.badge.unwrap();
        let width = drawn.node.frame.width;
        assert!((badge.x + badge.size / 2.0 - width).abs() < 1e-9);
        assert!((badge.y + badge.size / 2.0).abs() < 1e-9);
        assert!(badge.y + badge.size < drawn.label.icon.unwrap().y);
        assert!(drawing.nodes[1].badge.is_none());
    }

    #[test]
    fn a_connection_runs_from_port_to_port() {
        let out = [("out", Role::Provider, false)];
        let scene = Scene {
            nodes: vec![
                node(1, 0.0, &out),
                node(2, 300.0, &[("in", Role::Consumer, false)]),
            ],
            edges: vec![edge((1, "out"), (2, "in"), Arrow::Forward)],
            ..Scene::default()
        };
        let drawing = Drawing::of(&scene).unwrap();
        let [wire] = wires(&drawing)[..] else {
            panic!("{drawing:?}");
        };
        assert_eq!(wire.path, "M 100,30 L 300,30");
        assert_eq!(wire.heads, ["300,30 292,33 292,27"]);
        // The middle of what the arrowhead leaves of the line. The tags hang
        // into the boxes, away from it.
        assert_eq!(wire.name, Point { x: 196.0, y: 30.0 });
        assert_eq!(
            tags(&drawing),
            [
                ("out", "100,30".to_owned(), ConnectionSide::Right),
                ("in", "300,30".to_owned(), ConnectionSide::Left)
            ]
        );
    }

    #[test]
    fn a_connection_in_open_space_runs_from_pin_to_pin() {
        let at = |x, y| Point { x, y };
        let pins = |a, b| Edge {
            label: "wire".to_owned(),
            pins: Some(Pins { a, b }),
            caption: Some(Caption {
                parts: Vec::new(),
                beside: false,
            }),
            ..Edge::default()
        };
        let scene = Scene {
            edges: vec![
                pins(at(0.0, 50.0), at(130.0, 50.0)),
                pins(at(130.0, 90.0), at(0.0, 90.0)),
            ],
            ..Scene::default()
        };
        let drawing = Drawing::of(&scene).unwrap();
        let [there, back] = wires(&drawing)[..] else {
            panic!("{drawing:?}");
        };
        // The line ends at the outline of each pin.
        assert_eq!(there.path, "M 3.5,50 L 126.5,50");
        assert_eq!(there.heads, ["126.5,50 118.5,53 118.5,47"]);
        assert_eq!(back.path, "M 126.5,90 L 3.5,90");
        // The name is halfway, whatever the arrowhead takes up.
        assert_eq!([there.name, back.name], [at(65.0, 50.0), at(65.0, 90.0)]);
        let area = drawing.bounds().unwrap();
        assert!((area.x + 3.5).abs() < 1e-9 && (area.right() - 133.5).abs() < 1e-9);
        // The caption is the lowest part.
        assert!((area.bottom() - 108.5).abs() < 1e-9, "{area:?}");
    }

    #[test]
    fn a_line_has_round_corners_and_can_have_a_tip() {
        let line = |kind| Line {
            id: String::new(),
            kind,
            points: [(50.0, 0.0), (50.0, 30.0), (150.0, 30.0), (150.0, 60.0)]
                .map(|(x, y)| Point { x, y })
                .to_vec(),
            tone: None,
        };
        let scene = Scene {
            lines: vec![line(LineKind::Realization), line(LineKind::Guide)],
            ..Scene::default()
        };
        let drawing = Drawing::of(&scene).unwrap();
        let path = "M 50,0 L 50,20 A 10,10 0 0,0 60,30 L 140,30 A 10,10 0 0,1 150,40 L 150,60";
        let paths = drawing.lines.iter().map(|line| line.path.as_str());
        assert_eq!(paths.collect::<Vec<_>>(), [path, path]);
        let tips = drawing.lines.iter().map(|line| line.tip.as_deref());
        let tip = "M 146,55 L 150,60 L 154,55";
        assert_eq!(tips.collect::<Vec<_>>(), [Some(tip), None]);
        let area = drawing.bounds().unwrap();
        assert!((area.x - 50.0).abs() < 1e-9 && (area.right() - 150.0).abs() < 1e-9);
    }

    #[test]
    fn arrowheads_are_where_the_arrow_says() {
        let heads = |arrow| {
            let scene = Scene {
                nodes: vec![node(1, 0.0, &[]), node(2, 300.0, &[])],
                edges: vec![edge((1, "a"), (2, "b"), arrow)],
                ..Scene::default()
            };
            wires(&Drawing::of(&scene).unwrap())[0].heads.clone()
        };
        let (at_1, at_2) = ("100,30 108,27 108,33", "300,30 292,33 292,27");
        assert_eq!(heads(Arrow::Forward), [at_2]);
        assert_eq!(heads(Arrow::Backward), [at_1]);
        assert_eq!(heads(Arrow::Both), [at_2, at_1]);
        assert_eq!(heads(Arrow::None), [""; 0]);
    }

    #[test]
    fn a_port_shows_when_it_is_used_or_always_shown() {
        let mut first = node(
            1,
            0.0,
            &[
                ("a", Role::Consumer, false),
                ("b", Role::Consumer, true),
                ("c", Role::Peer, false),
                ("d", Role::Provider, true),
            ],
        );
        first.ports[3].spot = Some(Spot {
            side: ConnectionSide::Top,
            offset: 1.0,
        });
        let scene = Scene {
            nodes: vec![first, node(2, 300.0, &[])],
            // The box of the second one is missing, so it is not drawn.
            edges: vec![
                edge((1, "c"), (2, "x"), Arrow::Forward),
                edge((1, "a"), (3, "x"), Arrow::Forward),
            ],
            ..Scene::default()
        };
        let drawing = Drawing::of(&scene).unwrap();
        assert_eq!(
            tags(&drawing),
            [
                // What the view has moved comes first, clear of the corner.
                ("d", "92,0".to_owned(), ConnectionSide::Top),
                // Two on the left, so a third of the height apart.
                ("b", "0,40".to_owned(), ConnectionSide::Left),
                ("c", "50,60".to_owned(), ConnectionSide::Bottom),
            ]
        );
        // The drawing keeps the places that the scene has.
        assert!(drawing.edges[0].is_some() && drawing.edges[1].is_none());
        let ports = drawing.nodes[0].ports.iter();
        let ports: Vec<_> = ports.map(|port| (port.index, &port.edges[..])).collect();
        assert_eq!(ports, [(3, &[][..]), (1, &[]), (2, &[0])]);
    }

    #[test]
    fn a_port_knows_every_connection_that_uses_it() {
        let hub = [("bus", Role::Peer, false)];
        let scene = Scene {
            nodes: vec![
                node(1, 0.0, &hub),
                node(2, 200.0, &hub),
                node(3, 400.0, &hub),
            ],
            edges: vec![
                edge((1, "bus"), (2, "bus"), Arrow::Both),
                edge((4, "bus"), (2, "bus"), Arrow::Both),
                edge((3, "bus"), (1, "bus"), Arrow::Both),
                edge((2, "bus"), (2, "bus"), Arrow::Both),
            ],
            ..Scene::default()
        };
        let drawing = Drawing::of(&scene).unwrap();
        let users = drawing.nodes.iter().map(|node| &node.ports[0].edges[..]);
        assert_eq!(users.collect::<Vec<_>>(), [&[0, 2][..], &[0, 3, 3], &[2]]);
    }

    /// While a diagram turns into another one, a box that leaves can have the
    /// index of one that stays.
    #[test]
    fn the_last_box_with_an_index_counts() {
        let old = node(1, 0.0, &[("out", Role::Provider, false)]);
        let new = node(1, 200.0, &[]);
        let peer = node(2, 500.0, &[]);
        let path = |nodes: Vec<Node>| {
            let scene = Scene {
                nodes,
                edges: vec![edge((1, "out"), (2, "in"), Arrow::Forward)],
                ..Scene::default()
            };
            let drawing = Drawing::of(&scene).unwrap();
            (
                wires(&drawing)[0].path.clone(),
                drawing.nodes[0].ports.len(),
            )
        };
        // Its ports count only if it has any.
        let kept = path(vec![old.clone(), new.clone(), peer.clone()]);
        assert_eq!(kept, ("M 100,30 L 500,30".to_owned(), 1));
        let moved = Node {
            ports: old.ports.clone(),
            ..new
        };
        let replaced = path(vec![old, moved, peer]);
        assert_eq!(replaced, ("M 300,30 L 500,30".to_owned(), 1));
    }

    #[test]
    fn a_label_is_drawn_on_its_way_to_another_place() {
        let mut node = node(1, 0.0, &[]);
        node.label = "name".to_owned();
        node.frame.text_align = TextAlign::TopLeft;
        let place = |node: &Node| {
            let scene = Scene {
                nodes: vec![node.clone()],
                ..Scene::default()
            };
            let TextSpot { x, y, font, .. } = Drawing::of(&scene).unwrap().nodes[0].label.text;
            [x, y, font]
        };
        let near = |a: [f64; 3], b: [f64; 3]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-3);
        assert!(near(place(&node), [8.0, 18.608, 13.0]));
        let spot = |x, font| LabelLayout {
            icon: None,
            text: TextSpot {
                x,
                y: 20.0,
                anchor: TextAnchor::Start,
                font,
            },
        };
        node.label_tween = Some(LabelTween {
            from: spot(10.0, 12.0),
            to: spot(50.0, 20.0),
            t: 0.75,
        });
        assert!(near(place(&node), [40.0, 20.0, 18.0]));
    }

    #[test]
    fn the_bounds_cover_boxes_tags_and_notes() {
        let long = "a-port-name-that-is-wider-than-the-box";
        let mut scene = Scene {
            nodes: vec![node(1, 0.0, &[(long, Role::Provider, true)])],
            ..Scene::default()
        };
        let area = Drawing::of(&scene).unwrap().bounds().unwrap();
        assert!(area.x < -100.0, "{area:?}");
        assert!((area.right() - 100.0).abs() < 1e-9, "{area:?}");

        scene.notes.push(Note {
            id: String::new(),
            text: "below".to_owned(),
            x: 0.0,
            y: 500.0,
            scale: 1.0,
        });
        let area = Drawing::of(&scene).unwrap().bounds().unwrap();
        assert!(area.bottom() > 500.0 && area.bottom() < 510.0, "{area:?}");

        assert_eq!(Drawing::of(&Scene::default()).unwrap().bounds(), None);
    }
}
