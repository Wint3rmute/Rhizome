//! Where everything in a scene goes on the canvas.

use crate::geometry::{
    Anchor, End, LabelLayout, Point, Rect, Route, label_layout, port_anchor, spread_anchor,
    tag_rect, tag_width,
};
use crate::notes::{self, NoteLine};
use crate::scene::{Edge, Node, Note, Port, Role, Scene};
use rhizome_core::ConnectionSide;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// A scene with every part of it placed. Boxes come first, then connections,
/// the name tags of ports and notes, each drawn over what comes before it.
#[derive(Debug, Serialize)]
pub struct Drawing<'a> {
    /// The boxes.
    pub nodes: Vec<DrawnNode<'a>>,
    /// The connections whose two boxes are in the scene.
    pub edges: Vec<DrawnEdge<'a>>,
    /// The notes.
    pub notes: Vec<DrawnNote<'a>>,
    /// The area that all of this covers, or `None` if there is nothing.
    pub bounds: Option<Rect>,
}

/// A box with its label and the ports on its outline.
#[derive(Debug, Serialize)]
pub struct DrawnNode<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub node: &'a Node,
    /// The icon and the label, from the top left of the box.
    pub label: LabelLayout,
    /// The name tags of the ports that show: those that a connection uses, and
    /// those that the view always shows.
    pub ports: Vec<PortTag<'a>>,
}

/// The name tag of a port, which hangs into the box from its outline.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PortTag<'a> {
    /// The port's name.
    pub label: &'a str,
    /// Where the port is.
    pub at: Point,
    /// The side of the box it is on.
    pub side: ConnectionSide,
}

/// A connection.
#[derive(Debug, Serialize)]
pub struct DrawnEdge<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub edge: &'a Edge,
    /// The line, as an SVG path.
    pub path: String,
    /// The corners of each arrowhead, as SVG points.
    pub heads: Vec<String>,
    /// The middle of its name tag.
    pub name: Point,
}

/// A note.
#[derive(Debug, Serialize)]
pub struct DrawnNote<'a> {
    /// What is drawn.
    #[serde(skip)]
    pub note: &'a Note,
    /// Its text.
    pub lines: Vec<NoteLine>,
    /// The area it covers, with a letter taken to be as wide as any other.
    pub bounds: Rect,
}

impl PortTag<'_> {
    /// The tag's box.
    #[must_use]
    pub fn rect(&self) -> Rect {
        tag_rect(self.at, Some(self.side), tag_width(self.label))
    }
}

impl DrawnEdge<'_> {
    /// The box of the name tag.
    #[must_use]
    pub fn tag_rect(&self) -> Rect {
        tag_rect(self.name, None, tag_width(&self.edge.label))
    }
}

impl<'a> Drawing<'a> {
    /// Places everything in `scene`.
    #[must_use]
    pub fn of(scene: &'a Scene) -> Self {
        let boxes: HashMap<usize, Rect> = scene
            .nodes
            .iter()
            .map(|node| (node.index, node.frame.rect()))
            .collect();
        let ports: Vec<_> = scene.nodes.iter().map(place_ports).collect();
        let anchors: HashMap<(usize, &str), Anchor> = scene
            .nodes
            .iter()
            .zip(&ports)
            .flat_map(|(node, ports)| {
                ports
                    .iter()
                    .map(|(port, anchor)| ((node.index, port.label.as_str()), *anchor))
            })
            .collect();

        let edges: Vec<DrawnEdge<'a>> = scene
            .edges
            .iter()
            .filter_map(|edge| draw_edge(edge, &boxes, &anchors))
            .collect();
        let used: HashSet<(usize, &str)> = edges
            .iter()
            .flat_map(|DrawnEdge { edge, .. }| {
                [
                    (edge.from, edge.from_port.as_deref()),
                    (edge.to, edge.to_port.as_deref()),
                ]
            })
            .filter_map(|(node, port)| Some((node, port?)))
            .collect();
        let nodes: Vec<DrawnNode<'a>> = scene
            .nodes
            .iter()
            .zip(ports)
            .map(|(node, ports)| DrawnNode {
                node,
                label: label_layout(
                    &node.label,
                    node.frame.text_align,
                    node.frame.font_size.unwrap_or_default(),
                    node.frame.width,
                    node.frame.height,
                    node.icon.is_some(),
                ),
                ports: ports
                    .into_iter()
                    .filter(|(port, _)| {
                        port.visible || used.contains(&(node.index, port.label.as_str()))
                    })
                    .map(|(port, Anchor { at, side })| PortTag {
                        label: &port.label,
                        at,
                        side,
                    })
                    .collect(),
            })
            .collect();
        let texts: Vec<_> = scene.notes.iter().map(draw_note).collect();

        let bounds = nodes
            .iter()
            .map(|node| node.node.frame.rect())
            .chain(
                nodes
                    .iter()
                    .flat_map(|node| node.ports.iter().map(PortTag::rect)),
            )
            .chain(edges.iter().map(DrawnEdge::tag_rect))
            .chain(texts.iter().map(|note| note.bounds))
            .reduce(Rect::union);
        Self {
            nodes,
            edges,
            notes: texts,
            bounds,
        }
    }
}

fn draw_note(note: &Note) -> DrawnNote<'_> {
    let lines = notes::lines(&note.text);
    DrawnNote {
        note,
        bounds: notes::bounds(&lines, note.x, note.y, note.scale),
        lines,
    }
}

/// The ports of a box with their places on its outline: those that the view
/// has moved, then the others by role.
fn place_ports(node: &Node) -> Vec<(&Port, Anchor)> {
    let rect = node.frame.rect();
    let moved = node.ports.iter().filter_map(|port| {
        let spot = port.spot?;
        Some((port, port_anchor(rect, spot.side, spot.offset)))
    });
    let by_role = [
        (Role::Consumer, ConnectionSide::Left),
        (Role::Provider, ConnectionSide::Right),
        (Role::Peer, ConnectionSide::Bottom),
    ]
    .into_iter()
    .flat_map(|(role, side)| {
        let group: Vec<&Port> = node
            .ports
            .iter()
            .filter(|port| port.spot.is_none() && port.role == role)
            .collect();
        let n = group.len();
        group
            .into_iter()
            .enumerate()
            .map(move |(i, port)| (port, spread_anchor(rect, side, i, n)))
    });
    moved.chain(by_role).collect()
}

fn draw_edge<'a>(
    edge: &'a Edge,
    boxes: &HashMap<usize, Rect>,
    anchors: &HashMap<(usize, &str), Anchor>,
) -> Option<DrawnEdge<'a>> {
    let anchor = |node: usize, port: &'a Option<String>| {
        let label = port.as_deref()?;
        Some((label, *anchors.get(&(node, label))?))
    };
    let from = anchor(edge.from, &edge.from_port);
    let to = anchor(edge.to, &edge.to_port);
    let route = Route::between(
        *boxes.get(&edge.from)?,
        from.map(|(_, anchor)| anchor),
        *boxes.get(&edge.to)?,
        to.map(|(_, anchor)| anchor),
    );
    let end = |port: Option<(&str, Anchor)>, arrow| End {
        tag: port.map(|(label, anchor)| (anchor.side, tag_width(label))),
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
    Some(DrawnEdge {
        edge,
        path: route.path(ends),
        heads,
        name: route.name(ends),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::TextAlign;
    use crate::scene::{Arrow, Frame, Spot};

    fn node(index: usize, x: f64, ports: &[(&str, Role, bool)]) -> Node {
        Node {
            id: format!("s/{index}"),
            index,
            parent_index: None,
            label: index.to_string(),
            frame: Frame {
                x,
                y: 0.0,
                width: 100.0,
                height: 60.0,
                text_align: TextAlign::Center,
                font_size: None,
            },
            icon: None,
            color: None,
            border: None,
            font: None,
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
        }
    }

    fn edge(from: (usize, &str), to: (usize, &str), arrow: Arrow) -> Edge {
        Edge {
            id: String::new(),
            connection: 0,
            label: "wire".to_owned(),
            from: from.0,
            to: to.0,
            from_port: Some(from.1.to_owned()),
            to_port: Some(to.1.to_owned()),
            arrow,
        }
    }

    fn tags<'a>(drawing: &'a Drawing<'_>) -> Vec<(&'a str, String, ConnectionSide)> {
        drawing
            .nodes
            .iter()
            .flat_map(|node| &node.ports)
            .map(|tag| (tag.label, tag.at.to_string(), tag.side))
            .collect()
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
            notes: vec![],
        };
        let drawing = Drawing::of(&scene);
        let [wire] = &drawing.edges[..] else {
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
    fn arrowheads_are_where_the_arrow_says() {
        let heads = |arrow| {
            let scene = Scene {
                nodes: vec![node(1, 0.0, &[]), node(2, 300.0, &[])],
                edges: vec![edge((1, "a"), (2, "b"), arrow)],
                notes: vec![],
            };
            Drawing::of(&scene).edges[0].heads.clone()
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
            notes: vec![],
        };
        let drawing = Drawing::of(&scene);
        assert_eq!(drawing.edges.len(), 1);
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
    }

    #[test]
    fn the_bounds_cover_boxes_tags_and_notes() {
        let long = "a-port-name-that-is-wider-than-the-box";
        let mut scene = Scene {
            nodes: vec![node(1, 0.0, &[(long, Role::Provider, true)])],
            ..Scene::default()
        };
        let area = Drawing::of(&scene).bounds.unwrap();
        assert!(area.x < -100.0, "{area:?}");
        assert!((area.right() - 100.0).abs() < 1e-9, "{area:?}");

        scene.notes.push(Note {
            id: String::new(),
            text: "below".to_owned(),
            x: 0.0,
            y: 500.0,
            scale: 1.0,
        });
        let area = Drawing::of(&scene).bounds.unwrap();
        assert!((area.bottom() - 508.0).abs() < 1e-9, "{area:?}");

        assert_eq!(Drawing::of(&Scene::default()).bounds, None);
    }
}
