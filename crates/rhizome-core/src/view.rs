//! What a view shows of a model: the components it places, and the connections
//! between them (`SPEC/view-rendering.md`). The renderer draws this, and the
//! compiler checks the highlights of Flows against it.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::model::{
    ComponentId, ComponentParent, Connection, ConnectionEndpoint, Model, NodeLayout, Port,
    SystemId, ViewDefinition,
};

/// A view of a model: the components that it places, and the connections that
/// it hides.
#[derive(Debug)]
pub struct ViewScope<'a> {
    model: &'a Model,
    /// The view's system. Without one, or with one that the model does not
    /// have, the view can place components of any.
    system: Option<SystemId>,
    /// The key of every component.
    keys: Vec<String>,
    /// The components of the view's system, by their keys. A definition with
    /// the name of the system can have parts with the same keys.
    ids: HashMap<String, ComponentId>,
    nodes: Vec<(ComponentId, &'a NodeLayout)>,
    /// The components of `nodes`.
    placed: HashSet<ComponentId>,
    hidden: HashSet<&'a str>,
}

/// One end of a connection, as a view shows it.
#[derive(Debug)]
pub struct ViewEnd<'a> {
    /// The placed component that the end is drawn at.
    pub component: ComponentId,
    /// The labels from inside that component down to the one that the
    /// connection names. Empty when that is the placed component itself.
    pub path: Vec<&'a str>,
    /// The port that the connection names.
    pub port: Option<&'a Port>,
}

/// A connection in the system of a view.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ViewConnection {
    /// Its index in the model.
    pub connection: usize,
    /// Its name.
    pub label: String,
    /// How the view shows it, unless it is hidden.
    pub projection: Projection,
    /// The view hides it by name.
    pub hidden: bool,
}

/// How a view shows a connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum Projection {
    /// Between the components that it names.
    Direct,
    /// With an end at a component around the one that it names, because the
    /// view does not place that one.
    Projected,
    /// Not at all: an end is nowhere in the view, or it runs inside a
    /// component whose parts are not all placed.
    Omitted,
}

impl<'a> ViewScope<'a> {
    /// What `view` shows of `model`.
    #[must_use]
    pub fn new(model: &'a Model, view: &'a ViewDefinition) -> Self {
        let mut scope = Self {
            model,
            system: model
                .systems
                .iter()
                .position(|system| system.label == view.system)
                .map(SystemId),
            keys: model.component_keys(),
            ids: HashMap::new(),
            nodes: Vec::new(),
            placed: HashSet::new(),
            hidden: view
                .connections
                .iter()
                .filter(|layout| layout.hidden)
                .map(|layout| layout.connection.as_str())
                .collect(),
        };
        scope.ids = scope
            .keys
            .iter()
            .enumerate()
            .map(|(index, key)| (key.clone(), ComponentId(index)))
            .filter(|(_, component)| scope.contains(*component))
            .collect();
        // Of several for one component, the last counts.
        let mut nodes = Vec::new();
        let mut placed = HashSet::new();
        for layout in view.nodes.iter().rev() {
            if let Some(component) = scope.component(&layout.component)
                && placed.insert(component)
            {
                nodes.push((component, layout));
            }
        }
        nodes.reverse();
        scope.nodes = nodes;
        scope.placed = placed;
        scope
    }

    /// The key of a component, such as `quadcopter/flight-controller/imu`.
    #[must_use]
    pub fn key(&self, component: ComponentId) -> &str {
        self.keys.get(component.0).map_or("", String::as_str)
    }

    /// The component in the view's system with this key.
    #[must_use]
    pub fn component(&self, key: &str) -> Option<ComponentId> {
        self.ids.get(key).copied()
    }

    /// The components that the view places, with where it puts them, in the
    /// order that it lists them.
    #[must_use]
    pub fn placed(&self) -> &[(ComponentId, &'a NodeLayout)] {
        &self.nodes
    }

    /// Whether the view places a component.
    #[must_use]
    pub fn places(&self, component: ComponentId) -> bool {
        self.placed.contains(&component)
    }

    /// The components around `component`, from the inside out.
    pub fn ancestors(&self, component: ComponentId) -> impl Iterator<Item = ComponentId> {
        std::iter::successors(self.parent(component), |parent| self.parent(*parent))
    }

    /// Whether a component is in the view's system.
    #[must_use]
    pub fn contains(&self, component: ComponentId) -> bool {
        let Some(system) = self.system else {
            return true;
        };
        let root = self.ancestors(component).last().unwrap_or(component);
        let parent = self.model.component(root).and_then(|root| root.parent);
        matches!(parent, Some(ComponentParent::System(id)) if id == system)
    }

    /// Whether the view hides a connection by name. It cannot hide a
    /// delegation: that shows whenever both of its ends do.
    #[must_use]
    pub fn hides(&self, connection: &Connection) -> bool {
        !connection.is_delegation && self.hidden.contains(connection.label.as_str())
    }

    /// Where a connection starts and ends, or `None` when there is nothing to
    /// draw. A component that is not placed is represented by the closest one
    /// around it that is.
    #[must_use]
    pub fn ends(&self, connection: &Connection) -> Option<(ViewEnd<'a>, ViewEnd<'a>)> {
        let from = self.end(&connection.from)?;
        let to = self.end(&connection.to)?;
        let direct = from.path.is_empty() && to.path.is_empty();
        // Otherwise it runs inside one of the two, and would look as if that
        // component were connected to itself. This is so for every delegation.
        let apart = from.component != to.component
            && !self.is_inside(from.component, to.component)
            && !self.is_inside(to.component, from.component);
        (direct || apart).then_some((from, to))
    }

    /// Every connection in the view's system.
    #[must_use]
    pub fn connections(&self) -> Vec<ViewConnection> {
        self.model
            .connections
            .iter()
            .enumerate()
            .filter(|(_, connection)| {
                self.contains(connection.from.component) && self.contains(connection.to.component)
            })
            .map(|(index, connection)| ViewConnection {
                connection: index,
                label: connection.label.clone(),
                projection: match self.ends(connection) {
                    None => Projection::Omitted,
                    Some((from, to)) if from.path.is_empty() && to.path.is_empty() => {
                        Projection::Direct
                    }
                    Some(_) => Projection::Projected,
                },
                hidden: self.hides(connection),
            })
            .collect()
    }

    /// Whether a component is a part of another, at any depth.
    #[must_use]
    pub fn is_inside(&self, inner: ComponentId, outer: ComponentId) -> bool {
        self.ancestors(inner).any(|ancestor| ancestor == outer)
    }

    fn parent(&self, component: ComponentId) -> Option<ComponentId> {
        match self.model.component(component)?.parent {
            Some(ComponentParent::Component(parent)) => Some(parent),
            _ => None,
        }
    }

    fn end(&self, endpoint: &ConnectionEndpoint) -> Option<ViewEnd<'a>> {
        let mut path = Vec::new();
        for component in
            std::iter::once(endpoint.component).chain(self.ancestors(endpoint.component))
        {
            if self.places(component) {
                path.reverse();
                return Some(ViewEnd {
                    component,
                    path,
                    port: endpoint.port.and_then(|port| self.model.port(port)),
                });
            }
            path.push(self.model.component(component)?.label.as_str());
        }
        None
    }
}

impl ViewEnd<'_> {
    /// The name of its port in the view: with the path to it in front if that
    /// is a port of a component inside, as in `flight-controller/uart`.
    #[must_use]
    pub fn port_label(&self) -> Option<String> {
        let port = self.port?.label.as_str();
        let path = self.path.iter().copied();
        Some(path.chain([port]).collect::<Vec<_>>().join("/"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Diagnostic, Source, compile, parse_views};

    /// A `cpu` with two parts, connected to each other and to its ports, next
    /// to a `sensor` with a part in a part. The `lab` has two more of the `cpu`,
    /// one with the same key as the part of a definition.
    const BOARD: &str = r#"
        component "core" {
          full_name = "Core"
          port "in" { role = "consumer" }
          port "out" { role = "provider" }
        }
        component "cpu" {
          full_name = "CPU"
          port "bus" { external = true }
          port "irq" { role = "consumer" }
          instance "core" { source = "core" }
          instance "cache" { source = "core" }
          connection "feed" {
            from = "./bus"
            to   = "core/in"
          }
          connection "store" {
            from = "core/out"
            to   = "cache/in"
          }
        }
        component "adc" {
          full_name = "Converter"
          port "sample" { role = "provider" }
        }
        component "chip" {
          full_name = "Chip"
          port "data" { role = "provider" }
          instance "adc" { source = "adc" }
        }
        component "sensor" {
          full_name = "Sensor"
          instance "chip" { source = "chip" }
        }
        component "lab" {
          full_name = "Definition with the keys of a system"
          instance "cpu" { source = "adc" }
        }
        system "board" {
          full_name = "Board"
          instance "cpu" { source = "cpu" }
          instance "sensor" { source = "sensor" }
          connection "readings" {
            from = "sensor/chip/data"
            to   = "cpu/bus"
          }
          connection "samples" {
            from = "sensor/chip/adc/sample"
            to   = "cpu/core/in"
          }
          connection "wake" {
            from = "cpu/core/out"
            to   = "cpu/irq"
          }
        }
        system "lab" {
          full_name = "Lab"
          instance "cpu" { source = "cpu" }
          instance "spare" { source = "cpu" }
          connection "loop" {
            from = "cpu/bus"
            to   = "cpu/irq"
          }
        }
    "#;

    fn model() -> Model {
        let result = compile(&[Source {
            filename: "main.hcl".to_owned(),
            content: BOARD.to_owned(),
        }]);
        result.model.unwrap_or_else(|| {
            let messages = result.diagnostics.into_iter().filter(Diagnostic::is_error);
            panic!("{:#?}", messages.map(|d| d.message).collect::<Vec<_>>())
        })
    }

    /// A view of `system` that places the components with these keys.
    fn view(system: &str, keys: &[&str]) -> ViewDefinition {
        let nodes: Vec<String> = keys
            .iter()
            .map(|key| format!("node \"{key}\" {{\n x = 0\n y = 0\n}}\n"))
            .collect();
        let nodes = nodes.concat();
        let view = format!("view \"v\" {{\n system = \"{system}\"\n {nodes}}}");
        parse_views(&view).unwrap().remove(0)
    }

    fn hiding(mut view: ViewDefinition, names: &[&str]) -> ViewDefinition {
        view.connections = names
            .iter()
            .map(|name| crate::ConnectionLayout {
                connection: (*name).to_owned(),
                hidden: true,
            })
            .collect();
        view
    }

    /// Each connection of the view's system by name, with how it shows.
    fn fates(view: &ViewDefinition) -> Vec<String> {
        let model = model();
        ViewScope::new(&model, view)
            .connections()
            .into_iter()
            .map(|shown| {
                assert_eq!(model.connections[shown.connection].label, shown.label);
                format!(
                    "{}: {:?}{}",
                    shown.label,
                    shown.projection,
                    if shown.hidden { ", hidden" } else { "" }
                )
            })
            .collect()
    }

    /// Where a connection starts and ends, as `component.port`.
    fn route(view: &ViewDefinition, name: &str) -> Option<String> {
        let model = model();
        let scope = ViewScope::new(&model, view);
        let connection = model
            .connections
            .iter()
            .find(|c| c.label == name && scope.contains(c.from.component))
            .unwrap();
        let (from, to) = scope.ends(connection)?;
        let end = |end: ViewEnd<'_>| {
            let port = end.port_label().unwrap_or_default();
            format!("{}.{port}", scope.key(end.component))
        };
        Some(format!("{} -> {}", end(from), end(to)))
    }

    #[test]
    fn a_connection_ends_at_the_closest_placed_component() {
        let route = |keys: &[&str]| route(&view("board", keys), "readings");
        assert_eq!(
            route(&["board/sensor/chip", "board/sensor", "board/cpu"]).unwrap(),
            "board/sensor/chip.data -> board/cpu.bus"
        );
        assert_eq!(
            route(&["board/sensor", "board/cpu"]).unwrap(),
            "board/sensor.chip/data -> board/cpu.bus"
        );
        assert_eq!(route(&["board/sensor"]), None);
    }

    #[test]
    fn a_port_inside_a_placed_component_is_named_with_the_path_to_it() {
        let route = |keys: &[&str], name| route(&view("board", keys), name);
        let sensor = ["board/sensor", "board/cpu"];
        assert_eq!(
            route(&sensor, "samples").unwrap(),
            "board/sensor.chip/adc/sample -> board/cpu.core/in"
        );
        let chip = ["board/sensor", "board/sensor/chip", "board/cpu"];
        assert_eq!(
            route(&chip, "samples").unwrap(),
            "board/sensor/chip.adc/sample -> board/cpu.core/in"
        );
    }

    #[test]
    fn a_connection_inside_a_component_needs_both_of_its_ends() {
        let route = |keys: &[&str], name| route(&view("board", keys), name);
        assert_eq!(
            route(&["board/cpu/core", "board/cpu/cache"], "store").unwrap(),
            "board/cpu/core.out -> board/cpu/cache.in"
        );
        // Both ends would be at `cpu`, or one inside the other.
        assert_eq!(route(&["board/cpu"], "store"), None);
        assert_eq!(route(&["board/cpu", "board/cpu/core"], "store"), None);
        assert_eq!(route(&["board/cpu"], "wake"), None);
        // This one does run from a part to the component around it.
        assert_eq!(
            route(&["board/cpu", "board/cpu/core"], "wake").unwrap(),
            "board/cpu/core.out -> board/cpu.irq"
        );
    }

    #[test]
    fn a_connection_from_a_component_to_itself_shows() {
        assert_eq!(
            route(&view("lab", &["lab/cpu"]), "loop").unwrap(),
            "lab/cpu.bus -> lab/cpu.irq"
        );
    }

    #[test]
    fn a_delegation_never_ends_at_another_component() {
        let route = |keys: &[&str]| route(&view("board", keys), "feed");
        assert_eq!(
            route(&["board/cpu", "board/cpu/core"]).unwrap(),
            "board/cpu.bus -> board/cpu/core.in"
        );
        assert_eq!(route(&["board/cpu"]), None);
        assert_eq!(route(&["board/cpu/core"]), None);
    }

    #[test]
    fn says_how_each_connection_of_the_system_shows() {
        assert_eq!(
            fates(&view(
                "board",
                &["board/cpu", "board/cpu/core", "board/sensor"]
            )),
            [
                "feed: Direct",
                "store: Omitted",
                "readings: Projected",
                "samples: Projected",
                "wake: Direct"
            ]
        );
        // Two `cpu`s have a connection of the same name each.
        let one = ["lab/spare", "lab/cpu/core", "lab/cpu/cache"];
        assert_eq!(
            fates(&hiding(view("lab", &one), &["store"])),
            [
                "feed: Omitted",
                "store: Direct, hidden",
                "feed: Omitted",
                "store: Omitted, hidden",
                "loop: Omitted"
            ]
        );
    }

    #[test]
    fn hides_connections_by_name_but_no_delegation() {
        let all = view("board", &["board/cpu", "board/cpu/core", "board/sensor"]);
        assert_eq!(
            fates(&hiding(all, &["feed", "store", "readings"])),
            [
                "feed: Direct",
                "store: Omitted, hidden",
                "readings: Projected, hidden",
                "samples: Projected",
                "wake: Direct"
            ]
        );
    }

    /// Every placed component, with where it is.
    fn placed(view: &ViewDefinition) -> Vec<String> {
        let model = model();
        let scope = ViewScope::new(&model, view);
        let nodes = scope.placed().iter();
        nodes
            .map(|(id, layout)| format!("{} at {}", scope.key(*id), layout.x))
            .collect()
    }

    #[test]
    fn places_only_components_of_its_system() {
        let keys = ["lab/cpu", "board/cpu", "board/fan", "chip"];
        assert_eq!(placed(&view("board", &keys)), ["board/cpu at 0"]);
        // A view of a system that is gone still shows what it places.
        assert_eq!(
            placed(&view("gone", &keys)),
            ["lab/cpu at 0", "board/cpu at 0", "chip at 0"]
        );
    }

    #[test]
    fn finds_what_it_places_by_key() {
        let model = model();
        let find = |system: &str| {
            let view = view(system, &["lab/cpu"]);
            let scope = ViewScope::new(&model, &view);
            let placed: Vec<ComponentId> = scope.placed().iter().map(|(id, _)| *id).collect();
            (placed, scope.component("lab/cpu"))
        };
        let (in_lab, found) = find("lab");
        assert_eq!(in_lab, Vec::from_iter(found));
        assert_eq!(in_lab.len(), 1);
        assert_eq!(find("board"), (Vec::new(), None));
        // Without a system, either could be meant. It is the same one for both.
        assert_eq!(find("gone"), (in_lab, found));
    }

    #[test]
    fn places_a_component_once() {
        let mut twice = view("board", &["board/sensor", "board/cpu", "board/sensor"]);
        twice.nodes[2].x = 5.0;
        assert_eq!(placed(&twice), ["board/cpu at 0", "board/sensor at 5"]);
    }
}
