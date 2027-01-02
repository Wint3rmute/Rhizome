//! What a diagram shows: boxes with their ports, the connections between them
//! and the notes.

use crate::geometry::{LabelLayout, Point, Rect, TextAlign};
use rhizome_core::model::BorderStyle;
use rhizome_core::{
    Component, ComponentId, ConnectionSide, FontSize, Model, NodeLayout, Port as ModelPort,
    ViewDefinition, ViewEnd, ViewScope,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Width and height of a box that the view gives no size.
const DEFAULT_SIZE: f64 = 100.0;

/// Everything there is to draw for a view, or for the breakdown of a
/// connection.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Scene {
    /// The boxes, each after the one it stands in, and else in the order of
    /// the view. The last one is on top.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneNode[]"))]
    pub nodes: Vec<Node>,
    /// The lines that are no connections, over the boxes and under the
    /// connections. The last one is on top.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "SceneLine[]"))]
    pub lines: Vec<Line>,
    /// The connections between the boxes.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneEdge[]"))]
    pub edges: Vec<Edge>,
    /// The texts on the canvas.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneNote[]"))]
    pub notes: Vec<Note>,
}

/// A component's box.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "camelCase")]
pub struct Node {
    /// Unique in the scene: the component's key, such as
    /// `quadcopter/flight-controller/imu`.
    pub id: String,
    /// What connections call it: the component's index in the model. In a
    /// breakdown, which can have several boxes for a component, the number of
    /// the column.
    pub index: usize,
    /// The index of the component around it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_index: Option<usize>,
    /// The component's name.
    pub label: String,
    /// The full name, where `label` can be a shortened one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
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
    #[cfg_attr(feature = "typescript", tsify(optional, type = "BorderStyle"))]
    pub border: Option<BorderStyle>,
    /// How the label is set: `bold`, `italic` or `underline`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    /// Only while one diagram turns into another: the label is on its way, and
    /// not yet where `frame` puts it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "SceneLabelTween"))]
    pub label_tween: Option<LabelTween>,
    /// Whether the editor shows a warning badge on this box.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "typescript", tsify(optional))]
    pub has_warnings: bool,
    /// Its own ports, then those of the connections that end here because the
    /// component they belong to is not in the view.
    pub ports: Vec<Port>,
}

/// Position and size of a box, and how the label is placed inside.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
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
    #[cfg_attr(feature = "typescript", tsify(type = "TextAlign"))]
    pub text_align: TextAlign,
    /// Size of the label.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "FontSize"))]
    pub font_size: Option<FontSize>,
}

/// A label on its way to another place in its box or another size.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct LabelTween {
    /// Where it was drawn.
    #[cfg_attr(feature = "typescript", tsify(type = "LabelLayout"))]
    pub from: LabelLayout,
    /// Where it will be.
    #[cfg_attr(feature = "typescript", tsify(type = "LabelLayout"))]
    pub to: LabelLayout,
    /// 0 at `from`, 1 at `to`.
    pub t: f64,
}

/// A port of a box.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Port {
    /// The port's name. For a port of a component that is not in the view, the
    /// path to it comes first: `flight-controller/uart`.
    pub label: String,
    /// What the port does in a connection.
    pub role: Role,
    /// The protocol that it speaks.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
    /// Where the view puts the port. Without one, the role decides.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spot: Option<Spot>,
    /// Shown even when no connection in the view uses it.
    pub visible: bool,
}

/// What a port does in a connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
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
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Spot {
    /// The side of the box.
    #[cfg_attr(feature = "typescript", tsify(type = "ConnectionSide"))]
    pub side: ConnectionSide,
    /// 0 at the top or left end of the side, 1 at the other.
    pub offset: f64,
}

/// A connection between two boxes.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    /// Unique in the scene.
    pub id: String,
    /// The connection's index in the model.
    pub connection: usize,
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
    /// It runs between two points below its boxes, and not from outline to
    /// outline. This and what follows is for the breakdown of a connection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pins: Option<Pins>,
    /// The one that the reader has picked, which is drawn heavier.
    pub selected: bool,
    /// Its colour, unless it is that of every other line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<Tone>,
    /// What it lacks. Marked in front of the name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<Status>,
    /// Icons and words under the name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption: Option<Caption>,
    /// The full name and more about it, for a tooltip.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// Where a connection starts and ends that has pins.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Pins {
    /// The start.
    pub a: Point,
    /// The end.
    pub b: Point,
}

/// A colour with a meaning.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "lowercase")]
pub enum Tone {
    /// What the reader has picked.
    Accent,
    /// Something is not as it should be.
    Warning,
    /// Nothing is missing.
    Success,
}

/// Why a connection is not complete.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "lowercase")]
pub enum Status {
    /// Something below it is not.
    Incomplete,
    /// It lacks something itself, which others can be waiting for.
    Blocker,
}

/// Icons and words under the name of a connection.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Caption {
    /// From left to right.
    pub parts: Vec<CaptionPart>,
    /// To the right of the middle, where a line leaves the name.
    pub beside: bool,
}

/// An icon, words, or an icon with words.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct CaptionPart {
    /// Name of a Lucide icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// What an icon without words says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub spoken: Option<String>,
    /// The words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// The words are a name from the model, and set like one.
    pub mono: bool,
    /// Their colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<Tone>,
}

/// A line that is no connection.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
pub struct Line {
    /// Unique in the scene.
    pub id: String,
    /// What it stands for.
    pub kind: LineKind,
    /// Where it goes. It turns at right angles only.
    pub points: Vec<Point>,
    /// Its colour, unless it is that of every other line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<Tone>,
}

/// What a [`Line`] stands for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "lowercase")]
pub enum LineKind {
    /// Leads from a component down to the connections that end there.
    Guide,
    /// Leads from a connection down to one that realizes it.
    Realization,
}

/// Which ends of a connection have an arrowhead.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
#[serde(rename_all = "lowercase")]
pub enum Arrow {
    /// The end it runs to.
    #[default]
    Forward,
    /// The end it starts from.
    Backward,
    /// Both.
    Both,
    /// Neither.
    None,
}

/// A text on the canvas.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Scene"))]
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

impl Node {
    /// A box that only has the look that the model gives `component`.
    pub(crate) fn look_of(component: &Component) -> Self {
        let given = |text: &Option<String>| text.clone().filter(|text| !text.trim().is_empty());
        Self {
            icon: given(&component.icon),
            color: given(&component.color),
            border: component.border,
            font: given(&component.font),
            ..Self::default()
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
        let scope = ViewScope::new(model, view);
        let mut edges = Vec::new();
        // The ports that stand for one of a component that is not placed, by
        // the box that has them.
        let mut borrowed: BTreeMap<(usize, String), &ModelPort> = BTreeMap::new();
        for (index, connection) in model.connections.iter().enumerate() {
            let Some((from, to)) = scope.ends(connection) else {
                continue;
            };
            for end in [&from, &to].into_iter().filter(|end| !end.path.is_empty()) {
                if let (Some(port), Some(label)) = (end.port, end.port_label()) {
                    borrowed.insert((end.component.0, label), port);
                }
            }
            if scope.hides(connection) {
                continue;
            }
            edges.push(Edge {
                id: format!(
                    "{}:{}:{}",
                    connection.label,
                    scope.key(from.component),
                    scope.key(to.component)
                ),
                connection: index,
                label: connection.label.clone(),
                arrow: if connection.is_delegation {
                    delegation_arrow(&scope, &from, &to)
                } else {
                    arrow(&from, &to)
                },
                from: from.component.0,
                to: to.component.0,
                from_port: from.port_label(),
                to_port: to.port_label(),
                ..Edge::default()
            });
        }

        let mut nodes: Vec<(usize, Node)> = scope
            .placed()
            .iter()
            .filter_map(|&(id, layout)| {
                let ports = borrowed
                    .range((id.0, String::new())..)
                    .take_while(|((node, _), _)| *node == id.0)
                    .map(|((_, label), port)| (label.as_str(), *port));
                let depth = scope.ancestors(id).count();
                Some((depth, node(model, &scope, id, layout, ports)?))
            })
            .collect();
        nodes.sort_by_key(|(depth, _)| *depth);

        Self {
            nodes: nodes.into_iter().map(|(_, node)| node).collect(),
            lines: Vec::new(),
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

/// The box of a component, with its own ports and those that it borrows.
fn node<'a>(
    model: &Model,
    scope: &ViewScope<'_>,
    id: ComponentId,
    layout: &NodeLayout,
    borrowed: impl Iterator<Item = (&'a str, &'a ModelPort)>,
) -> Option<Node> {
    let component = model.component(id)?;
    let own = component
        .ports
        .iter()
        .filter_map(|port| model.port(*port))
        .map(|port| placed_port(layout, &port.label, port));
    let borrowed = borrowed.map(|(label, port)| Port {
        visible: false,
        ..placed_port(layout, label, port)
    });
    Some(Node {
        id: scope.key(id).to_owned(),
        index: id.0,
        parent_index: scope.ancestors(id).next().map(|parent| parent.0),
        label: component.label.clone(),
        title: None,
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
        ports: own.chain(borrowed).collect(),
        ..Node::look_of(component)
    })
}

/// A connection that someone is about to make, as the New Connection dialog
/// shows it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Draft {
    /// The connection's name.
    pub label: String,
    /// The end it starts at.
    pub from: DraftEnd,
    /// The end it runs to.
    pub to: DraftEnd,
}

/// One end of a [`Draft`].
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct DraftEnd {
    /// The component's name.
    pub component: String,
    /// The port's name.
    pub port: String,
    /// The port's role, if it has one.
    #[serde(default)]
    pub role: Option<String>,
    /// The component is the one that holds the other: the connection
    /// delegates a port of its own to a part.
    #[serde(default)]
    pub outer: bool,
}

/// Width of a box of a [`Draft`].
const DRAFT_WIDTH: f64 = 200.0;
/// Room between the two boxes of a [`Draft`].
const DRAFT_GAP: f64 = 220.0;

impl Scene {
    /// Two boxes and the connection between them, with its arrowheads where
    /// the canvas will put them.
    #[must_use]
    pub fn of_draft(draft: &Draft) -> Self {
        let role = |end: &DraftEnd| end.role.as_deref().map(str::to_lowercase);
        let (from_role, to_role) = (role(&draft.from), role(&draft.to));
        let arrow = match (draft.from.outer, draft.to.outer) {
            (true, false) => delegation_arrow_of(to_role.as_deref(), true),
            (false, true) => delegation_arrow_of(from_role.as_deref(), false),
            _ => arrow_between(from_role.as_deref(), to_role.as_deref()),
        };
        let node = |index: usize, x: f64, end: &DraftEnd, role: Option<&str>, side| Node {
            id: format!("draft-{index}"),
            index,
            label: end.component.clone(),
            frame: Frame {
                x,
                width: DRAFT_WIDTH,
                height: 80.0,
                text_align: TextAlign::TopCenter,
                ..Frame::default()
            },
            ports: vec![Port {
                label: end.port.clone(),
                role: match role {
                    Some("provider") => Role::Provider,
                    Some("consumer") => Role::Consumer,
                    _ => Role::Peer,
                },
                protocol: None,
                spot: Some(Spot { side, offset: 0.5 }),
                visible: true,
            }],
            ..Node::default()
        };
        Self {
            nodes: vec![
                node(
                    0,
                    0.0,
                    &draft.from,
                    from_role.as_deref(),
                    ConnectionSide::Right,
                ),
                node(
                    1,
                    DRAFT_WIDTH + DRAFT_GAP,
                    &draft.to,
                    to_role.as_deref(),
                    ConnectionSide::Left,
                ),
            ],
            lines: Vec::new(),
            edges: vec![Edge {
                id: "draft".to_owned(),
                label: draft.label.clone(),
                from: 0,
                to: 1,
                from_port: Some(draft.from.port.clone()),
                to_port: Some(draft.to.port.clone()),
                arrow,
                ..Edge::default()
            }],
            notes: Vec::new(),
        }
    }
}

/// Out of a provider, into a consumer, and both ways between peers. The ports
/// that the connection names decide, also where a box stands for their
/// component. If their roles give no direction, the arrow points at `to`.
fn arrow(from: &ViewEnd<'_>, to: &ViewEnd<'_>) -> Arrow {
    let role = |end: &ViewEnd<'_>| end.port.and_then(raw_role);
    arrow_between(role(from).as_deref(), role(to).as_deref())
}

/// Where the arrowheads of a connection between two ports with these roles
/// go: from provider to consumer, both ways between peers.
fn arrow_between(from: Option<&str>, to: Option<&str>) -> Arrow {
    match (from, to) {
        (Some("consumer"), Some("provider")) => Arrow::Backward,
        (Some("peer"), Some("peer")) => Arrow::Both,
        _ => Arrow::Forward,
    }
}

/// A port with what the view says about it.
fn placed_port(layout: &NodeLayout, label: &str, port: &ModelPort) -> Port {
    let entries = || layout.ports.iter().filter(|entry| entry.port == label);
    Port {
        label: label.to_owned(),
        role: Role::of(port),
        protocol: Some(port.protocol.clone()).filter(|protocol| !protocol.is_empty()),
        spot: entries().rev().find_map(|entry| {
            Some(Spot {
                side: entry.side?,
                offset: entry.offset,
            })
        }),
        visible: entries().any(|entry| entry.visible),
    }
}

/// A delegation connects a port of a component to a port of a part inside it.
/// Both have the same role, so the arrow follows the inner port: out of a
/// provider, into a consumer.
fn delegation_arrow(scope: &ViewScope<'_>, from: &ViewEnd<'_>, to: &ViewEnd<'_>) -> Arrow {
    let (inner, inner_is_to) = if scope.is_inside(to.component, from.component) {
        (to, true)
    } else if scope.is_inside(from.component, to.component) {
        (from, false)
    } else {
        return Arrow::None;
    };
    delegation_arrow_of(inner.port.and_then(raw_role).as_deref(), inner_is_to)
}

/// Where the arrowheads of a delegation go: the outer port takes the role of
/// the inner one, so a provider inside supplies outwards and a consumer inside
/// takes inwards.
fn delegation_arrow_of(inner_role: Option<&str>, inner_is_to: bool) -> Arrow {
    let (outwards, inwards) = if inner_is_to {
        (Arrow::Backward, Arrow::Forward)
    } else {
        (Arrow::Forward, Arrow::Backward)
    };
    match inner_role {
        Some("provider") => outwards,
        Some("consumer") => inwards,
        Some("peer") => Arrow::Both,
        _ => Arrow::None,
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
        protocol "i2c" { full_name = "I2C" }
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
          port "data" {
            role     = "provider"
            protocol = "i2c"
          }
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

    fn model(content: &str) -> Model {
        let result = compile(&[Source {
            filename: "main.hcl".to_owned(),
            content: content.to_owned(),
        }]);
        result.model.unwrap_or_else(|| {
            let messages = result.diagnostics.into_iter().filter(Diagnostic::is_error);
            panic!("{:#?}", messages.map(|d| d.message).collect::<Vec<_>>())
        })
    }

    /// A view of the `board` system with this in it.
    fn view_of(content: &str) -> ViewDefinition {
        let view = format!("view \"v\" {{\n system = \"board\"\n {content}\n}}");
        parse_views(&view).unwrap().remove(0)
    }

    fn scene(view: &str) -> Scene {
        Scene::of_view(&model(BOARD), &view_of(view))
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
        let scene = scene(&parts.concat());
        assert_eq!(ids(&scene), ["board/sensor", "board/cpu", "board/cpu/core"]);
        let [sensor, cpu, core] = &scene.nodes[..] else {
            panic!("{scene:?}");
        };
        assert_eq!((cpu.parent_index, sensor.parent_index), (None, None));
        assert_eq!(core.parent_index, Some(cpu.index));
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
            protocol: None,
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
        let [readings, sync] = &scene.edges[..] else {
            panic!("{scene:?}");
        };
        assert_eq!(readings.id, "readings:board/sensor:board/cpu");
        assert_eq!(sync.connection, readings.connection + 1);
        assert_eq!(
            scene.nodes[1].ports,
            [Port {
                label: "chip/data".to_owned(),
                role: Role::Provider,
                protocol: Some("i2c".to_owned()),
                spot: Some(Spot {
                    side: ConnectionSide::Bottom,
                    offset: 0.5,
                }),
                visible: false,
            }]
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
            let model = model(&format!(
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
            ));
            // Between the chips, and between boxes that stand for them.
            for [a, b] in [["a/chip", "b/chip"], ["a", "b/chip"], ["a", "b"]] {
                let view = view_of(&[node(a, ""), node(b, "")].concat());
                let scene = Scene::of_view(&model, &view);
                let arrows: Vec<Arrow> = scene.edges.iter().map(|edge| edge.arrow).collect();
                assert_eq!(arrows, [arrow], "{from:?} to {to:?} at {a} and {b}");
            }
        }
    }

    #[test]
    fn an_arrow_to_a_part_points_out_of_a_provider_and_into_a_consumer() {
        let arrow = |role: &str, from: &str, to: &str| {
            let model = model(&format!(
                r#"
                component "part" {{
                  port "p" {{ {role} }}
                }}
                component "whole" {{
                  port "p" {{ external = true }}
                  instance "part" {{ source = "part" }}
                  connection "inside" {{
                    from = "{from}"
                    to   = "{to}"
                  }}
                }}
                system "board" {{
                  instance "cpu" {{ source = "whole" }}
                }}
                "#
            ));
            let view = [node("cpu", ""), node("cpu/part", "")].concat();
            Scene::of_view(&model, &view_of(&view)).edges[0].arrow
        };
        for (role, to_part, from_part) in [
            ("role = \"provider\"", Arrow::Backward, Arrow::Forward),
            ("role = \"consumer\"", Arrow::Forward, Arrow::Backward),
            ("role = \"peer\"", Arrow::Both, Arrow::Both),
            ("", Arrow::None, Arrow::None),
        ] {
            assert_eq!(arrow(role, "./p", "part/p"), to_part, "{role}");
            assert_eq!(arrow(role, "part/p", "./p"), from_part, "{role}");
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
    fn a_draft_has_the_arrowheads_of_the_connection_it_makes() {
        let end = |role: Option<&str>, outer: bool| DraftEnd {
            component: "box".to_owned(),
            port: "port".to_owned(),
            role: role.map(str::to_owned),
            outer,
        };
        let arrow = |from: DraftEnd, to: DraftEnd| {
            Scene::of_draft(&Draft {
                label: "link".to_owned(),
                from,
                to,
            })
            .edges[0]
                .arrow
        };
        let (provider, consumer, peer) = (Some("Provider"), Some("consumer"), Some("peer"));
        assert_eq!(
            arrow(end(provider, false), end(consumer, false)),
            Arrow::Forward
        );
        assert_eq!(
            arrow(end(consumer, false), end(provider, false)),
            Arrow::Backward
        );
        assert_eq!(arrow(end(peer, false), end(peer, false)), Arrow::Both);
        assert_eq!(arrow(end(None, false), end(None, false)), Arrow::Forward);
        // A delegation: only the role of the part counts.
        assert_eq!(
            arrow(end(None, true), end(provider, false)),
            Arrow::Backward
        );
        assert_eq!(arrow(end(None, true), end(consumer, false)), Arrow::Forward);
        assert_eq!(
            arrow(end(consumer, false), end(None, true)),
            Arrow::Backward
        );
        assert_eq!(arrow(end(None, true), end(peer, false)), Arrow::Both);
        assert_eq!(arrow(end(None, true), end(None, false)), Arrow::None);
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
