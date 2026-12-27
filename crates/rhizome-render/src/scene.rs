//! What a view shows: its boxes with their ports, the connections between them
//! and the notes.

use crate::geometry::{Rect, TextAlign};
use rhizome_core::model::BorderStyle;
use rhizome_core::{
    ComponentParent, Connection, ConnectionEndpoint, ConnectionSide, FontSize, Model, NodeLayout,
    Port as ModelPort, ViewDefinition,
};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};

/// Width and height of a box that the view gives no size.
const DEFAULT_SIZE: f64 = 100.0;

/// Everything there is to draw for a view.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Scene {
    /// The boxes, each after the one it stands in.
    pub nodes: Vec<Node>,
    /// The connections between them.
    pub edges: Vec<Edge>,
    /// The texts on the canvas.
    pub notes: Vec<Note>,
}

/// A component's box.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Node {
    /// The component's key, such as `quadcopter/flight-controller/imu`.
    pub id: String,
    /// The component's index in the model.
    pub index: usize,
    /// The component's name.
    pub label: String,
    /// Position and size, and how the label is placed inside.
    #[serde(rename = "box")]
    pub frame: Frame,
    /// Name of a Lucide icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// The colour as the model has it. Only a model colour is drawn.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Style of the outline.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border: Option<BorderStyle>,
    /// How the label is set: `bold`, `italic` or `underline`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Its own ports, then those of the connections that end here because the
    /// component they belong to is not in the view.
    pub ports: Vec<Port>,
}

/// Position and size of a box, and how the label is placed inside.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    /// Left edge.
    pub x: f64,
    /// Top edge.
    pub y: f64,
    /// Distance from the left to the right edge.
    pub width: f64,
    /// Distance from the top to the bottom edge.
    pub height: f64,
    /// Where the label goes.
    pub text_align: TextAlign,
    /// Size of the label.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font_size: Option<FontSize>,
}

/// A port of a box.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Port {
    /// The port's name. For a port of a component that is not in the view, the
    /// path to it comes first: `flight-controller/uart`.
    pub label: String,
    /// What the port does in a connection.
    pub role: Role,
    /// Where the view puts the port. Without one, the role decides.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spot: Option<Spot>,
    /// Shown even when no connection in the view uses it.
    pub visible: bool,
}

/// What a port does in a connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Offers something. On the right of its box, unless the view says else.
    Provider,
    /// Uses something. On the left.
    Consumer,
    /// Does both, or the model does not say. At the bottom.
    Peer,
}

/// A place on the outline of a box.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Spot {
    /// The side of the box.
    pub side: ConnectionSide,
    /// 0 at the top or left end of the side, 1 at the other.
    pub offset: f64,
}

/// A connection between two boxes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    /// Unique in the scene.
    pub id: String,
    /// The connection's name.
    pub label: String,
    /// [`Node::index`] of the box it starts at.
    pub from: usize,
    /// [`Node::index`] of the box it ends at.
    pub to: usize,
    /// [`Port::label`] it starts at, if it names a port.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_port: Option<String>,
    /// [`Port::label`] it ends at, if it names a port.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_port: Option<String>,
    /// Where the arrowheads are.
    pub arrow: Arrow,
}

/// Which ends of a connection have an arrowhead.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Arrow {
    /// The end it runs to.
    Forward,
    /// The end it starts from.
    Backward,
    /// Both.
    Both,
    /// Neither.
    None,
}

/// A text on the canvas.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Note {
    /// Unique in the scene.
    pub id: String,
    /// Markdown.
    pub text: String,
    /// Left end of the first line.
    pub x: f64,
    /// Baseline of the first line.
    pub y: f64,
    /// How much larger than usual it is.
    pub scale: f64,
}

impl Arrow {
    /// Whether there is an arrowhead where the connection starts.
    #[must_use]
    pub const fn at_start(self) -> bool {
        matches!(self, Self::Backward | Self::Both)
    }

    /// Whether there is an arrowhead where the connection ends.
    #[must_use]
    pub const fn at_end(self) -> bool {
        matches!(self, Self::Forward | Self::Both)
    }
}

impl Frame {
    /// The box without what is in it.
    #[must_use]
    pub const fn rect(&self) -> Rect {
        Rect {
            x: self.x,
            y: self.y,
            width: self.width,
            height: self.height,
        }
    }
}

impl Role {
    fn of(port: &ModelPort) -> Self {
        match raw_role(port).as_deref() {
            Some("provider") => Self::Provider,
            Some("consumer") => Self::Consumer,
            _ => Self::Peer,
        }
    }
}

fn raw_role(port: &ModelPort) -> Option<String> {
    port.role.as_deref().map(str::to_lowercase)
}

impl Scene {
    /// What `view` shows of `model`: the components it places, and every
    /// connection whose two ends it shows. A component that is not placed is
    /// represented by the closest one around it that is.
    #[must_use]
    pub fn of_view(model: &Model, view: &ViewDefinition) -> Self {
        let keys = model.component_keys();
        let placed = Placed::new(model, view, &keys);
        let hidden: HashSet<&str> = view
            .connections
            .iter()
            .filter(|layout| layout.hidden)
            .map(|layout| layout.connection.as_str())
            .collect();

        let mut edges = Vec::new();
        // Ports of components that are not placed, by the box that shows them.
        let mut borrowed: BTreeMap<(usize, String), Role> = BTreeMap::new();
        for connection in &model.connections {
            let Some((from, to)) = placed.ends(connection) else {
                continue;
            };
            for end in [&from, &to] {
                if let (false, Some(port)) = (end.path.is_empty(), end.port) {
                    borrowed.insert((end.node, end.port_label(port)), Role::of(port));
                }
            }
            // What goes on between a component and its parts always shows.
            if !connection.is_delegation && hidden.contains(connection.label.as_str()) {
                continue;
            }
            let key = |end: &End<'_>| keys.get(end.node).cloned().unwrap_or_default();
            edges.push(Edge {
                id: format!("{}:{}:{}", connection.label, key(&from), key(&to)),
                label: connection.label.clone(),
                arrow: if connection.is_delegation {
                    placed.delegation_arrow(&from, &to)
                } else {
                    arrow(&from, &to)
                },
                from: from.node,
                to: to.node,
                from_port: from.port.map(|port| from.port_label(port)),
                to_port: to.port.map(|port| to.port_label(port)),
            });
        }

        Self {
            nodes: placed.nodes(&keys, &borrowed),
            edges,
            notes: view
                .annotations
                .iter()
                .enumerate()
                .map(|(i, note)| Note {
                    id: format!("note-{i}"),
                    text: note.text.clone(),
                    x: note.x,
                    y: note.y,
                    scale: note.scale,
                })
                .collect(),
        }
    }
}

/// The components that a view places, by their index in the model.
struct Placed<'a> {
    model: &'a Model,
    layouts: BTreeMap<usize, &'a NodeLayout>,
}

/// One end of a connection, as a view shows it.
struct End<'a> {
    /// The box it is drawn at.
    node: usize,
    /// The labels from inside that box down to the component that the
    /// connection names. Empty when that is the box itself.
    path: Vec<&'a str>,
    port: Option<&'a ModelPort>,
}

impl End<'_> {
    fn port_label(&self, port: &ModelPort) -> String {
        self.path
            .iter()
            .copied()
            .chain([port.label.as_str()])
            .collect::<Vec<_>>()
            .join("/")
    }
}

impl<'a> Placed<'a> {
    fn new(model: &'a Model, view: &'a ViewDefinition, keys: &[String]) -> Self {
        let index: HashMap<&str, usize> = keys
            .iter()
            .enumerate()
            .map(|(i, key)| (key.as_str(), i))
            .collect();
        let mut placed = Self {
            model,
            layouts: BTreeMap::new(),
        };
        for layout in &view.nodes {
            if let Some(&node) = index.get(layout.component.as_str())
                && placed.system_of(node) == Some(view.system.as_str())
            {
                placed.layouts.insert(node, layout);
            }
        }
        placed
    }

    fn parent(&self, node: usize) -> Option<usize> {
        match self.model.components.get(node)?.parent {
            Some(ComponentParent::Component(parent)) => Some(parent.0),
            _ => None,
        }
    }

    /// The components around `node`, from the inside out.
    fn ancestors(&self, node: usize) -> impl Iterator<Item = usize> {
        std::iter::successors(self.parent(node), |&parent| self.parent(parent))
    }

    fn system_of(&self, node: usize) -> Option<&str> {
        let root = self.ancestors(node).last().unwrap_or(node);
        match self.model.components.get(root)?.parent {
            Some(ComponentParent::System(system)) => {
                Some(self.model.systems.get(system.0)?.label.as_str())
            }
            _ => None,
        }
    }

    /// The end of a connection at the closest placed component around it.
    fn end(&self, endpoint: &ConnectionEndpoint) -> Option<End<'a>> {
        let owner = endpoint.component.0;
        let mut path = Vec::new();
        for node in std::iter::once(owner).chain(self.ancestors(owner)) {
            if self.layouts.contains_key(&node) {
                path.reverse();
                return Some(End {
                    node,
                    path,
                    port: endpoint.port.and_then(|port| self.model.ports.get(port.0)),
                });
            }
            path.push(self.model.components.get(node)?.label.as_str());
        }
        None
    }

    /// Where `connection` starts and ends, or `None` when it does not show:
    /// an end is nowhere in the view, or the connection runs inside a box.
    fn ends(&self, connection: &Connection) -> Option<(End<'a>, End<'a>)> {
        let from = self.end(&connection.from)?;
        let to = self.end(&connection.to)?;
        let both_placed = from.path.is_empty() && to.path.is_empty();
        let shows = both_placed
            || !(connection.is_delegation
                || from.node == to.node
                || self.is_inside(from.node, to.node)
                || self.is_inside(to.node, from.node));
        shows.then_some((from, to))
    }

    fn is_inside(&self, inner: usize, outer: usize) -> bool {
        self.ancestors(inner).any(|node| node == outer)
    }

    /// A delegation connects a port of a component to a port of a part inside
    /// it. Both have the same role, so the arrow follows the inner port: out
    /// of a provider, into a consumer.
    fn delegation_arrow(&self, from: &End<'_>, to: &End<'_>) -> Arrow {
        let (inner, outwards, inwards) = if self.is_inside(to.node, from.node) {
            (to, Arrow::Backward, Arrow::Forward)
        } else if self.is_inside(from.node, to.node) {
            (from, Arrow::Forward, Arrow::Backward)
        } else {
            return Arrow::None;
        };
        match inner.port.and_then(raw_role).as_deref() {
            Some("provider") => outwards,
            Some("consumer") => inwards,
            Some("peer") => Arrow::Both,
            _ => Arrow::None,
        }
    }

    fn nodes(&self, keys: &[String], borrowed: &BTreeMap<(usize, String), Role>) -> Vec<Node> {
        let mut nodes: Vec<(usize, Node)> = self
            .layouts
            .iter()
            .filter_map(|(&index, layout)| {
                let component = self.model.components.get(index)?;
                let own = component
                    .ports
                    .iter()
                    .filter_map(|port| self.model.ports.get(port.0))
                    .map(|port| placed_port(layout, port.label.clone(), Role::of(port)));
                let borrowed = borrowed
                    .range((index, String::new())..)
                    .take_while(|((node, _), _)| *node == index)
                    .map(|((_, label), role)| Port {
                        visible: false,
                        ..placed_port(layout, label.clone(), *role)
                    });
                let node = Node {
                    id: keys.get(index)?.clone(),
                    index,
                    label: component.label.clone(),
                    frame: Frame {
                        x: layout.x,
                        y: layout.y,
                        width: layout.width.unwrap_or(DEFAULT_SIZE),
                        height: layout.height.unwrap_or(DEFAULT_SIZE),
                        text_align: match layout.text_align.as_deref() {
                            Some("top-center") => TextAlign::TopCenter,
                            Some("top-left") => TextAlign::TopLeft,
                            _ => TextAlign::Center,
                        },
                        font_size: layout.font_size,
                    },
                    icon: component.icon.clone().filter(|icon| !icon.is_empty()),
                    color: component.color.clone().filter(|color| !color.is_empty()),
                    border: component.border,
                    font: component.font.clone().filter(|font| !font.is_empty()),
                    ports: own.chain(borrowed).collect(),
                };
                Some((self.ancestors(index).count(), node))
            })
            .collect();
        nodes.sort_by_key(|(depth, _)| *depth);
        nodes.into_iter().map(|(_, node)| node).collect()
    }
}

/// Out of a provider, into a consumer, and both ways between peers. The ports
/// that the connection names decide, also where a box stands for their
/// component. If their roles give no direction, the arrow points at `to`.
fn arrow(from: &End<'_>, to: &End<'_>) -> Arrow {
    let role = |end: &End<'_>| end.port.and_then(raw_role);
    match (role(from).as_deref(), role(to).as_deref()) {
        (Some("consumer"), Some("provider")) => Arrow::Backward,
        (Some("peer"), Some("peer")) => Arrow::Both,
        _ => Arrow::Forward,
    }
}

/// A port with what the view says about it.
fn placed_port(layout: &NodeLayout, label: String, role: Role) -> Port {
    let entries = || layout.ports.iter().filter(|entry| entry.port == label);
    Port {
        role,
        spot: entries().rev().find_map(|entry| {
            Some(Spot {
                side: entry.side?,
                offset: entry.offset,
            })
        }),
        visible: entries().any(|entry| entry.visible),
        label,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rhizome_core::{Diagnostic, Source, compile, parse_views};

    /// `cpu` with two parts, wired to each other and to its ports, next to a
    /// `sensor` with a part of its own.
    const BOARD: &str = r#"
        component "core" {
          full_name = "Core"
          port "in" { role = "consumer" }
          port "out" { role = "provider" }
          port "debug" { role = "peer" }
        }
        component "cache" {
          full_name = "Cache"
          port "load" { role = "consumer" }
        }
        component "cpu" {
          full_name = "CPU"
          icon      = "cpu"
          color     = "blue"
          border    = "dashed"
          font      = "bold"
          port "bus" { external = true }
          port "debug" { external = true }
          port "spare" { role = "both" }
          instance "core" { source = "core" }
          instance "cache" { source = "cache" }
          connection "feed" {
            from = "./bus"
            to   = "core/in"
          }
          connection "probe" {
            from = "core/debug"
            to   = "./debug"
          }
          connection "store" {
            from = "core/out"
            to   = "cache/load"
          }
        }
        component "chip" {
          full_name = "Chip"
          port "data" { role = "provider" }
        }
        component "sensor" {
          full_name = "Sensor"
          instance "chip" { source = "chip" }
        }
        system "board" {
          full_name = "Board"
          instance "cpu" { source = "cpu" }
          instance "sensor" { source = "sensor" }
          connection "readings" {
            from = "sensor/chip/data"
            to   = "cpu/bus"
          }
          connection "sync" {
            from = "sensor/chip/data"
            to   = "cpu/cache/load"
          }
        }
        system "lab" {
          full_name = "Lab"
          instance "cpu" { source = "cpu" }
        }
    "#;

    /// The scene of a view of the `board` system with this in it.
    fn scene(content: &str) -> Scene {
        scene_of(BOARD, content)
    }

    /// The same, for the `board` system in `model`.
    fn scene_of(model: &str, content: &str) -> Scene {
        let view = format!("view \"v\" {{\n system = \"board\"\n {content}\n}}");
        let source = |filename: &str, content: &str| Source {
            filename: filename.to_owned(),
            content: content.to_owned(),
        };
        let result = compile(&[source("main.hcl", model), source("views/v.hcl", &view)]);
        let model = result.model.unwrap_or_else(|| {
            let messages = result.diagnostics.into_iter().filter(Diagnostic::is_error);
            panic!("{:#?}", messages.map(|d| d.message).collect::<Vec<_>>())
        });
        Scene::of_view(&model, &parse_views(&view).unwrap()[0])
    }

    /// A placed component, with more about it if needed.
    fn node(key: &str, more: &str) -> String {
        format!("node \"board/{key}\" {{\n x = 0\n y = 0\n {more}\n}}\n")
    }

    fn ids(scene: &Scene) -> Vec<&str> {
        scene.nodes.iter().map(|node| node.id.as_str()).collect()
    }

    /// Each edge as `from.port -arrow- to.port`.
    fn wires(scene: &Scene) -> Vec<String> {
        let end = |index: usize, port: &Option<String>| {
            let node = scene.nodes.iter().find(|node| node.index == index);
            format!(
                "{}.{}",
                node.unwrap().label,
                port.as_deref().unwrap_or_default()
            )
        };
        scene
            .edges
            .iter()
            .map(|edge| {
                format!(
                    "{}: {} {:?} {}",
                    edge.label,
                    end(edge.from, &edge.from_port),
                    edge.arrow,
                    end(edge.to, &edge.to_port)
                )
            })
            .collect()
    }

    #[test]
    fn a_box_has_the_look_of_its_component_and_the_place_the_view_gives_it() {
        let scene = scene(
            "node \"board/cpu\" {
               x = 10
               y = 20
               width = 200
               text_align = \"top-left\"
               font_size = \"large\"
             }",
        );
        let [cpu] = &scene.nodes[..] else {
            panic!("{scene:?}");
        };
        assert_eq!((cpu.id.as_str(), cpu.label.as_str()), ("board/cpu", "cpu"));
        assert_eq!(
            cpu.frame,
            Frame {
                x: 10.0,
                y: 20.0,
                width: 200.0,
                height: 100.0,
                text_align: TextAlign::TopLeft,
                font_size: Some(FontSize::Large),
            }
        );
        assert_eq!(cpu.icon.as_deref(), Some("cpu"));
        assert_eq!(cpu.color.as_deref(), Some("blue"));
        assert_eq!(cpu.border, Some(BorderStyle::Dashed));
        assert_eq!(cpu.font.as_deref(), Some("bold"));
    }

    #[test]
    fn a_box_comes_after_the_one_around_it() {
        let parts = [node("cpu/core", ""), node("sensor", ""), node("cpu", "")];
        assert_eq!(
            ids(&scene(&parts.concat())),
            ["board/cpu", "board/sensor", "board/cpu/core"]
        );
    }

    #[test]
    fn a_view_shows_only_its_own_system() {
        let elsewhere = "node \"lab/cpu\" {\n x = 0\n y = 0\n}\n";
        let unknown = "node \"board/fan\" {\n x = 0\n y = 0\n}\n";
        let scene = scene(&[elsewhere, unknown, &node("sensor", "")].concat());
        assert_eq!(ids(&scene), ["board/sensor"]);
    }

    #[test]
    fn a_port_is_where_the_view_puts_it() {
        let ports = "port \"bus\" {
                       side = \"top\"
                       offset = 0.25
                     }
                     port \"spare\" { visible = true }";
        let scene = scene(&node("cpu", ports));
        let port = |label: &str, role, spot, visible| Port {
            label: label.to_owned(),
            role,
            spot,
            visible,
        };
        let spot = Spot {
            side: ConnectionSide::Top,
            offset: 0.25,
        };
        assert_eq!(
            scene.nodes[0].ports,
            [
                port("bus", Role::Consumer, Some(spot), false),
                port("debug", Role::Peer, None, false),
                port("spare", Role::Peer, None, true),
            ]
        );
    }

    #[test]
    fn a_connection_ends_at_the_closest_box_around_a_part_that_is_not_placed() {
        let port = "port \"chip/data\" {
                      side = \"bottom\"
                      offset = 0.5
                    }";
        let scene = scene(&[node("cpu", ""), node("sensor", port)].concat());
        assert_eq!(
            wires(&scene),
            [
                "readings: sensor.chip/data Forward cpu.bus",
                "sync: sensor.chip/data Forward cpu.cache/load"
            ]
        );
        assert_eq!(scene.edges[0].id, "readings:board/sensor:board/cpu");
        let borrowed = &scene.nodes[1].ports[..];
        assert_eq!(borrowed.len(), 1);
        assert_eq!(borrowed[0].label, "chip/data");
        assert_eq!(borrowed[0].role, Role::Provider);
        assert_eq!(
            borrowed[0].spot.map(|spot| spot.side),
            Some(ConnectionSide::Bottom)
        );
    }

    #[test]
    fn a_connection_inside_a_box_does_not_show() {
        assert_eq!(wires(&scene(&node("cpu", ""))), [""; 0]);
        // `cache` is not placed, so its end would be at the box around `core`.
        let parts = [node("cpu", ""), node("cpu/core", "")];
        assert_eq!(
            wires(&scene(&parts.concat())),
            [
                "feed: cpu.bus Forward core.in",
                "probe: core.debug Both cpu.debug"
            ]
        );
    }

    #[test]
    fn a_connection_to_a_part_follows_its_role() {
        let parts = [node("cpu", ""), node("cpu/core", ""), node("cpu/cache", "")];
        assert_eq!(
            wires(&scene(&parts.concat())),
            [
                "feed: cpu.bus Forward core.in",
                "probe: core.debug Both cpu.debug",
                "store: core.out Forward cache.load"
            ]
        );
    }

    #[test]
    fn an_arrow_points_from_the_provider_to_the_consumer() {
        let port = |role: &str| match role {
            "" => "port \"p\" {}".to_owned(),
            role => format!("port \"p\" {{ role = \"{role}\" }}"),
        };
        for (from, to, arrow) in [
            ("provider", "consumer", Arrow::Forward),
            ("consumer", "provider", Arrow::Backward),
            ("Consumer", "PROVIDER", Arrow::Backward),
            ("peer", "peer", Arrow::Both),
            // The roles give no direction, so the order in the model does.
            ("", "", Arrow::Forward),
            ("consumer", "", Arrow::Forward),
            ("consumer", "consumer", Arrow::Forward),
            ("peer", "provider", Arrow::Forward),
        ] {
            let (from_port, to_port) = (port(from), port(to));
            let model = format!(
                r#"
                component "from-chip" {{
                  {from_port}
                }}
                component "to-chip" {{
                  {to_port}
                }}
                component "from-box" {{
                  instance "chip" {{ source = "from-chip" }}
                }}
                component "to-box" {{
                  instance "chip" {{ source = "to-chip" }}
                }}
                system "board" {{
                  instance "a" {{ source = "from-box" }}
                  instance "b" {{ source = "to-box" }}
                  connection "link" {{
                    from = "a/chip/p"
                    to   = "b/chip/p"
                  }}
                }}
                "#
            );
            // Between the chips, and between boxes that stand for them.
            for [a, b] in [["a/chip", "b/chip"], ["a", "b/chip"], ["a", "b"]] {
                let scene = scene_of(&model, &[node(a, ""), node(b, "")].concat());
                let arrows: Vec<Arrow> = scene.edges.iter().map(|edge| edge.arrow).collect();
                assert_eq!(arrows, [arrow], "{from:?} to {to:?} at {a} and {b}");
            }
        }
    }

    #[test]
    fn a_view_can_hide_a_connection_but_not_one_to_a_part() {
        let hide = "connection \"readings\" { hidden = true }
                    connection \"feed\" { hidden = true }\n";
        let parts = [node("cpu", ""), node("cpu/core", ""), node("sensor", "")];
        let scene = scene(&[hide, &parts.concat()].concat());
        assert_eq!(
            wires(&scene),
            [
                "feed: cpu.bus Forward core.in",
                "probe: core.debug Both cpu.debug",
                "sync: sensor.chip/data Forward cpu.cache/load"
            ]
        );
        // Its port keeps its place, as in the editor.
        assert_eq!(scene.nodes[1].ports[0].label, "chip/data");
    }

    #[test]
    fn notes_keep_their_order() {
        let note = |text: &str, more: &str| {
            format!("annotation {{\n text = \"{text}\"\n x = 1\n y = 2\n {more}\n}}\n")
        };
        let scene = scene(&[note("a", ""), note("b", "scale = 2")].concat());
        let notes: Vec<_> = scene
            .notes
            .iter()
            .map(|note| (note.id.as_str(), note.text.as_str(), note.scale.to_string()))
            .collect();
        assert_eq!(
            notes,
            [
                ("note-0", "a", "1".to_owned()),
                ("note-1", "b", "2".to_owned())
            ]
        );
    }
}
