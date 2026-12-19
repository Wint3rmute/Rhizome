//! Model diff: what changed between two resolved models, in model terms.
//!
//! [`diff_models`] compares two [`Model`]s and lists the systems, components,
//! ports, connections and protocols that were added, removed, changed or
//! renamed. It is the one function behind the server's revision summaries,
//! the History page's model diff and `rhizome diff`.
//!
//! Entities are matched by name: a system or protocol by its label, a
//! component by its diagram key (`quadcopter/flight-controller/imu`), a port
//! by its component and label, a connection by its scope and label. Without
//! more information a rename therefore reads as one entity removed and
//! another added. [`diff_models_with_hints`] takes the [`RenameEffect`]s a
//! rename operation reported and uses them to pair the old and the new
//! entity, so the diff says "renamed" and compares the pair's attributes.
//!
//! Instances clone their definition's body. Everything inside an instance
//! (its ports, its children, their connections) is a copy, so the diff does
//! not list it: a change to the definition is reported once, on the
//! definition, and an instance is reported as the one placement it is.

use std::collections::{BTreeMap, HashMap};
use std::fmt;

use serde::{Deserialize, Serialize};

use crate::model::{ComponentId, ComponentKind, ComponentParent, ConnectionEndpoint, Model};
use crate::mutation::RenameEffect;
use crate::{Source, compile, is_docs_source, is_flow_source, is_view_source};

/// The kind of model entity a [`ModelChange`] is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntityKind {
    /// A top-level system.
    System,
    /// A component: a definition or a placed instance.
    Component,
    /// A port on a component.
    Port,
    /// A connection between two components.
    Connection,
    /// A top-level protocol.
    Protocol,
}

impl EntityKind {
    /// The word for the entity in prose (`component`).
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Component => "component",
            Self::Port => "port",
            Self::Connection => "connection",
            Self::Protocol => "protocol",
        }
    }
}

/// What happened to an entity.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    /// The entity is new.
    Added,
    /// The entity is gone.
    Removed,
    /// The entity stays; some of its attributes changed.
    Changed,
    /// The entity got a new name (its attributes may have changed too).
    Renamed,
}

/// One entity that was added, removed, changed or renamed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChange {
    /// What kind of entity it is.
    pub entity: EntityKind,
    /// Where it is, after the change; where it was, for a removed entity.
    /// Systems, protocols and components are addressed by their label or
    /// diagram key, ports and connections by their component's or scope's
    /// path and their own label (`quadcopter/imu/spi`).
    pub path: String,
    /// What happened to it.
    pub change: ChangeKind,
    /// Where it was before, for a renamed entity.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// The attributes that changed (`full_name`, `tags`, `protocol`…), for a
    /// changed or renamed entity.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<String>,
}

impl fmt::Display for ModelChange {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let entity = self.entity.name();
        let path = &self.path;
        match (self.change, &self.from) {
            (ChangeKind::Added, _) => write!(f, "added {entity} {path}"),
            (ChangeKind::Removed, _) => write!(f, "removed {entity} {path}"),
            (ChangeKind::Changed, _) => {
                write!(f, "changed {entity} {path}: {}", self.fields.join(", "))
            }
            (ChangeKind::Renamed, from) => {
                let from = from.as_deref().unwrap_or_default();
                write!(f, "renamed {entity} {from} to {path}")?;
                if self.fields.is_empty() {
                    Ok(())
                } else {
                    write!(f, " (also changed: {})", self.fields.join(", "))
                }
            }
        }
    }
}

/// How many entities were added, removed, changed and renamed.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChangeCounts {
    /// Entities added.
    pub added: usize,
    /// Entities removed.
    pub removed: usize,
    /// Entities changed.
    pub changed: usize,
    /// Entities renamed.
    pub renamed: usize,
}

impl ChangeCounts {
    /// All the changes together.
    #[must_use]
    pub const fn total(&self) -> usize {
        self.added
            .saturating_add(self.removed)
            .saturating_add(self.changed)
            .saturating_add(self.renamed)
    }

    /// Adds `other`'s counts to these.
    #[must_use]
    pub const fn plus(self, other: Self) -> Self {
        Self {
            added: self.added.saturating_add(other.added),
            removed: self.removed.saturating_add(other.removed),
            changed: self.changed.saturating_add(other.changed),
            renamed: self.renamed.saturating_add(other.renamed),
        }
    }
}

/// The difference between two models.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDiff {
    /// Whether both sides resolved to a model. A side that does not resolve
    /// (a syntax error, an unknown reference) has no model to compare, and
    /// the diff then lists nothing.
    pub comparable: bool,
    /// The changes, grouped by kind of entity (systems first) and sorted by
    /// path within each.
    pub changes: Vec<ModelChange>,
}

impl ModelDiff {
    /// The diff of two sides of which at least one has no model.
    #[must_use]
    pub const fn incomparable() -> Self {
        Self {
            comparable: false,
            changes: Vec::new(),
        }
    }

    /// Whether the models are the same in everything the diff looks at.
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.changes.is_empty()
    }

    /// How many entities were added, removed, changed and renamed.
    #[must_use]
    pub fn counts(&self) -> ChangeCounts {
        self.changes
            .iter()
            .fold(ChangeCounts::default(), |counts, change| {
                match change.change {
                    ChangeKind::Added => ChangeCounts {
                        added: counts.added.saturating_add(1),
                        ..counts
                    },
                    ChangeKind::Removed => ChangeCounts {
                        removed: counts.removed.saturating_add(1),
                        ..counts
                    },
                    ChangeKind::Changed => ChangeCounts {
                        changed: counts.changed.saturating_add(1),
                        ..counts
                    },
                    ChangeKind::Renamed => ChangeCounts {
                        renamed: counts.renamed.saturating_add(1),
                        ..counts
                    },
                }
            })
    }
}

/// Compares `before` with `after`, matching entities by name only.
///
/// A renamed entity reads as one removed and one added; use
/// [`diff_models_with_hints`] when the rename is known.
#[must_use]
pub fn diff_models(before: &Model, after: &Model) -> ModelDiff {
    diff_models_with_hints(before, after, &[])
}

/// Compares `before` with `after`, pairing renamed entities through the
/// `renames` a rename operation reported.
///
/// The hints only pair an entity that exists on both sides: one that names
/// something missing is ignored, so a wrong hint can mislabel a change but
/// never invent one.
#[must_use]
pub fn diff_models_with_hints(
    before: &Model,
    after: &Model,
    renames: &[RenameEffect],
) -> ModelDiff {
    let hints = Hints::of(renames);
    // The old side, addressed by where each entity is after the renames.
    let mut old: BTreeMap<Id, (Id, Attrs)> = BTreeMap::new();
    for (id, mut attrs) in collect(before) {
        for value in attrs.values_mut() {
            value.translate(&hints);
        }
        old.insert(id.translate(&hints), (id, attrs));
    }
    let new: BTreeMap<Id, Attrs> = collect(after).into_iter().collect();

    let mut changes = Vec::new();
    for (id, (original, attrs)) in &old {
        let Some(now) = new.get(id) else {
            changes.push(ModelChange {
                entity: original.entity(),
                path: original.path(),
                change: ChangeKind::Removed,
                from: None,
                fields: Vec::new(),
            });
            continue;
        };
        let fields = changed_fields(attrs, now);
        if original.label() != id.label() {
            changes.push(ModelChange {
                entity: id.entity(),
                path: id.path(),
                change: ChangeKind::Renamed,
                from: Some(original.path()),
                fields,
            });
        } else if !fields.is_empty() {
            changes.push(ModelChange {
                entity: id.entity(),
                path: id.path(),
                change: ChangeKind::Changed,
                from: None,
                fields,
            });
        }
    }
    for id in new.keys().filter(|id| !old.contains_key(*id)) {
        changes.push(ModelChange {
            entity: id.entity(),
            path: id.path(),
            change: ChangeKind::Added,
            from: None,
            fields: Vec::new(),
        });
    }
    changes.sort_by(|a, b| (a.entity, &a.path).cmp(&(b.entity, &b.path)));
    ModelDiff {
        comparable: true,
        changes,
    }
}

/// The model a project's `sources` resolve to; `None` when it does not.
///
/// Only the model files count (no view files, no docs). A project with no
/// model file is the empty model, so its first revision reads as everything
/// added.
#[must_use]
pub fn model_of_sources(sources: &[Source]) -> Option<Model> {
    let model_sources: Vec<Source> = sources
        .iter()
        .filter(|source| {
            !is_view_source(&source.filename)
                && !is_flow_source(&source.filename)
                && !is_docs_source(&source.filename)
        })
        .cloned()
        .collect();
    if model_sources.is_empty() {
        return Some(Model::default());
    }
    compile(&model_sources).model
}

/// Compares the projects `before` and `after` as [`diff_models_with_hints`]
/// does, compiling each first. A side that does not resolve makes the diff
/// [incomparable](ModelDiff::incomparable).
#[must_use]
pub fn diff_sources(before: &[Source], after: &[Source], renames: &[RenameEffect]) -> ModelDiff {
    match (model_of_sources(before), model_of_sources(after)) {
        (Some(before), Some(after)) => diff_models_with_hints(&before, &after, renames),
        _ => ModelDiff::incomparable(),
    }
}

/// The names of the attributes whose value differs.
fn changed_fields(before: &Attrs, after: &Attrs) -> Vec<String> {
    let mut names: Vec<&str> = before
        .iter()
        .filter(|(name, value)| after.get(*name) != Some(*value))
        .map(|(name, _)| *name)
        .collect();
    names.extend(after.keys().filter(|name| !before.contains_key(*name)));
    names.sort_unstable();
    names.dedup();
    names.into_iter().map(str::to_owned).collect()
}

// ── Entities ──────────────────────────────────────────────────────────────────

/// What identifies an entity.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
enum Id {
    /// A system's label.
    System(String),
    /// A component's diagram key.
    Component(String),
    /// A port: its component's diagram key and its label.
    Port(String, String),
    /// A connection: its scope path and its label.
    Connection(String, String),
    /// A protocol's label.
    Protocol(String),
}

impl Id {
    /// The kind of entity.
    const fn entity(&self) -> EntityKind {
        match self {
            Self::System(_) => EntityKind::System,
            Self::Component(_) => EntityKind::Component,
            Self::Port(..) => EntityKind::Port,
            Self::Connection(..) => EntityKind::Connection,
            Self::Protocol(_) => EntityKind::Protocol,
        }
    }

    /// The path the entity is shown by.
    fn path(&self) -> String {
        match self {
            Self::System(label) | Self::Component(label) | Self::Protocol(label) => label.clone(),
            Self::Port(scope, label) | Self::Connection(scope, label) => {
                format!("{scope}/{label}")
            }
        }
    }

    /// The entity's own name: the last part of its path.
    fn label(&self) -> &str {
        match self {
            Self::Component(key) => key.rsplit('/').next().unwrap_or(key),
            Self::System(label)
            | Self::Protocol(label)
            | Self::Port(_, label)
            | Self::Connection(_, label) => label,
        }
    }

    /// Where the entity is once `hints`' renames are done.
    fn translate(&self, hints: &Hints) -> Self {
        match self {
            Self::System(label) => Self::System(hints.system(label)),
            Self::Component(key) => Self::Component(hints.component(key)),
            Self::Protocol(label) => Self::Protocol(label.clone()),
            Self::Port(component, label) => {
                let component = hints.component(component);
                let label = hints.port(&component, label);
                Self::Port(component, label)
            }
            Self::Connection(scope, label) => {
                let scope = hints.scope(scope);
                let label = hints.connection(&scope, label);
                Self::Connection(scope, label)
            }
        }
    }
}

/// The rename effects of one operation, indexed for lookup.
#[derive(Default)]
struct Hints {
    /// System label before → after.
    systems: HashMap<String, String>,
    /// Component diagram key before → after.
    components: HashMap<String, String>,
    /// (component key after, port label before) → port label after.
    ports: HashMap<(String, String), String>,
    /// (system label, connection label before) → connection label after.
    connections: HashMap<(String, String), String>,
}

impl Hints {
    /// Indexes `renames`.
    fn of(renames: &[RenameEffect]) -> Self {
        let mut hints = Self::default();
        for rename in renames {
            match rename {
                RenameEffect::System { from, to } => {
                    hints.systems.insert(from.clone(), to.clone());
                }
                RenameEffect::Node { from, to } => {
                    hints.components.insert(from.clone(), to.clone());
                }
                RenameEffect::Port {
                    component,
                    from,
                    to,
                } => {
                    hints
                        .ports
                        .insert((component.clone(), from.clone()), to.clone());
                }
                RenameEffect::Connection { system, from, to } => {
                    hints
                        .connections
                        .insert((system.clone(), from.clone()), to.clone());
                }
                RenameEffect::FilterComponent { .. } | RenameEffect::Doc { .. } => {}
            }
        }
        hints
    }

    /// The system's label after the renames.
    fn system(&self, label: &str) -> String {
        self.systems
            .get(label)
            .map_or_else(|| label.to_owned(), Clone::clone)
    }

    /// The component's diagram key after the renames.
    fn component(&self, key: &str) -> String {
        self.components
            .get(key)
            .map_or_else(|| key.to_owned(), Clone::clone)
    }

    /// The port's label after the renames, on `component` (already renamed).
    fn port(&self, component: &str, label: &str) -> String {
        self.ports
            .get(&(component.to_owned(), label.to_owned()))
            .map_or_else(|| label.to_owned(), Clone::clone)
    }

    /// The path of a connection scope (a system or a component) after the
    /// renames.
    fn scope(&self, path: &str) -> String {
        self.components
            .get(path)
            .or_else(|| self.systems.get(path))
            .map_or_else(|| path.to_owned(), Clone::clone)
    }

    /// The connection's label after the renames, in `scope` (already
    /// renamed); the hint names the system that holds a copy of it.
    fn connection(&self, scope: &str, label: &str) -> String {
        let system = scope.split('/').next().unwrap_or(scope);
        self.connections
            .get(&(system.to_owned(), label.to_owned()))
            .map_or_else(|| label.to_owned(), Clone::clone)
    }
}

/// An attribute's value.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Value {
    /// Plain text: numbers, flags and lists are written out as text.
    Text(String),
    /// A reference to a component by diagram key, which follows renames.
    Component(String),
    /// The end of a connection, which follows renames of the component and
    /// port it names.
    Endpoint {
        /// The component's diagram key.
        component: String,
        /// The port's label, when the end names a port.
        port: Option<String>,
        /// Whether it is the declaring scope itself (`./port`).
        is_self: bool,
    },
}

impl Value {
    /// Follows `hints`' renames in a reference.
    fn translate(&mut self, hints: &Hints) {
        match self {
            Self::Text(_) => {}
            Self::Component(key) => *key = hints.component(key),
            Self::Endpoint {
                component, port, ..
            } => {
                *component = hints.component(component);
                if let Some(port) = port {
                    *port = hints.port(component, port);
                }
            }
        }
    }
}

/// An entity's attributes by name.
type Attrs = BTreeMap<&'static str, Value>;

/// A text attribute.
fn text(value: impl Into<String>) -> Value {
    Value::Text(value.into())
}

/// A list attribute, written out in order.
fn list(values: &[String]) -> Value {
    Value::Text(values.join("\n"))
}

/// An optional text attribute, empty when unset.
fn optional(value: Option<&str>) -> Value {
    Value::Text(value.unwrap_or_default().to_owned())
}

/// Whether `id` sits inside an instance, so it is a copy of a definition's
/// body.
fn inside_instance(model: &Model, id: ComponentId) -> bool {
    let mut current = model.component(id).and_then(|component| component.parent);
    // A model's hierarchy is finite; the bound only guards a malformed one.
    for _ in 0..=model.components.len() {
        match current {
            Some(ComponentParent::Component(parent)) => {
                let Some(parent) = model.component(parent) else {
                    return false;
                };
                if parent.kind == ComponentKind::Instance {
                    return true;
                }
                current = parent.parent;
            }
            Some(ComponentParent::System(_)) | None => return false,
        }
    }
    false
}

/// One end of a connection as an attribute.
fn endpoint(model: &Model, keys: &[String], end: &ConnectionEndpoint) -> Value {
    Value::Endpoint {
        component: keys.get(end.component.0).cloned().unwrap_or_default(),
        port: end
            .port
            .and_then(|port| model.port(port))
            .map(|port| port.label.clone()),
        is_self: end.is_self,
    }
}

/// Every entity of `model` the diff looks at, with its attributes.
fn collect(model: &Model) -> Vec<(Id, Attrs)> {
    let keys = model.component_keys();
    let mut items = Vec::new();
    collect_systems(model, &keys, &mut items);
    collect_components(model, &keys, &mut items);
    collect_protocols(model, &mut items);
    items
}

/// The systems and the connections declared directly in them.
fn collect_systems(model: &Model, keys: &[String], items: &mut Vec<(Id, Attrs)>) {
    for system in &model.systems {
        let attrs = Attrs::from([
            ("full_name", text(&system.full_name)),
            ("icon", optional(system.icon.as_deref())),
            ("tags", list(&system.tags)),
        ]);
        items.push((Id::System(system.label.clone()), attrs));
        for connection in &system.connections {
            if let Some(connection) = model.connection(*connection) {
                let id = Id::Connection(system.label.clone(), connection.label.clone());
                items.push((id, connection_attrs(model, keys, connection)));
            }
        }
    }
}

/// The components, with their ports and connections. Everything inside an
/// instance is a copy of its definition's body and is left out; so are an
/// instance's own ports and connections.
fn collect_components(model: &Model, keys: &[String], items: &mut Vec<(Id, Attrs)>) {
    for (index, component) in model.components.iter().enumerate() {
        let id = ComponentId(index);
        if inside_instance(model, id) {
            continue;
        }
        let key = keys.get(index).cloned().unwrap_or_default();
        // An instance clones its definition's body, so only where it comes
        // from is its own.
        let source = component
            .source
            .as_ref()
            .map_or_else(|| text(""), |source| Value::Component(source.clone()));
        let attrs = if component.kind == ComponentKind::Instance {
            Attrs::from([("source", source)])
        } else {
            Attrs::from([
                ("full_name", text(&component.full_name)),
                ("source", source),
                ("icon", optional(component.icon.as_deref())),
                ("color", optional(component.color.as_deref())),
                (
                    "border",
                    text(
                        component
                            .border
                            .map_or_else(String::new, |b| format!("{b:?}")),
                    ),
                ),
                ("font", optional(component.font.as_deref())),
                ("tags", list(&component.tags)),
                ("level", text(component.level.to_string())),
                ("leaf", text(component.leaf.to_string())),
            ])
        };
        items.push((Id::Component(key.clone()), attrs));
        if component.kind == ComponentKind::Instance {
            continue;
        }
        for connection in &component.connections {
            if let Some(connection) = model.connection(*connection) {
                let id = Id::Connection(key.clone(), connection.label.clone());
                items.push((id, connection_attrs(model, keys, connection)));
            }
        }
        for port in &component.ports {
            let Some(port) = model.port(*port) else {
                continue;
            };
            let attrs = Attrs::from([
                ("full_name", text(&port.full_name)),
                ("protocol", text(&port.protocol)),
                ("role", optional(port.role.as_deref())),
                ("external", text(port.external.to_string())),
                ("required", text(port.required.to_string())),
                ("tags", list(&port.tags)),
            ]);
            items.push((Id::Port(key.clone(), port.label.clone()), attrs));
        }
    }
}

/// The protocols with their messages and fields.
fn collect_protocols(model: &Model, items: &mut Vec<(Id, Attrs)>) {
    for protocol in &model.protocols {
        let messages: Vec<String> = protocol
            .messages
            .iter()
            .filter_map(|id| model.message(*id))
            .map(|message| {
                let fields: Vec<String> = message
                    .fields
                    .iter()
                    .filter_map(|id| model.field(*id))
                    .map(|field| {
                        format!(
                            "{}:{}:{}:{}:{}",
                            field.label,
                            field.field_type,
                            field.full_name,
                            field.unit,
                            field.required
                        )
                    })
                    .collect();
                format!(
                    "{}|{}|{}|{}|{}",
                    message.label,
                    message.full_name,
                    message.tags.join(","),
                    message.level,
                    fields.join(";")
                )
            })
            .collect();
        let attrs = Attrs::from([
            ("full_name", text(&protocol.full_name)),
            ("tags", list(&protocol.tags)),
            ("roles", list(&protocol.roles)),
            ("leaf", text(protocol.leaf.to_string())),
            ("encapsulates", list(&protocol.encapsulates)),
            ("messages", list(&messages)),
        ]);
        items.push((Id::Protocol(protocol.label.clone()), attrs));
    }
}

/// A connection's attributes.
fn connection_attrs(
    model: &Model,
    keys: &[String],
    connection: &crate::model::Connection,
) -> Attrs {
    Attrs::from([
        ("full_name", text(&connection.full_name)),
        ("tags", list(&connection.tags)),
        ("level", text(connection.level.to_string())),
        ("from", endpoint(model, keys, &connection.from)),
        ("to", endpoint(model, keys, &connection.to)),
        ("realized_by", list(&connection.realized_by)),
        ("delegation", text(connection.is_delegation.to_string())),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Compiles one `main.hcl`.
    fn model(hcl: &str) -> Model {
        let sources = [Source {
            filename: "main.hcl".to_owned(),
            content: hcl.to_owned(),
        }];
        let result = compile(&sources);
        result.model.expect("test model resolves")
    }

    /// Two definitions, placed and connected in a system.
    const DRONE: &str = r#"
protocol "spi" {
  full_name = "SPI"
  roles     = ["controller", "peripheral"]
  leaf      = true
}

component "flight-controller" {
  full_name = "Flight controller"
  port "spi" {
    full_name = "SPI"
    protocol  = "spi"
    role      = "controller"
  }
}

component "imu" {
  full_name = "IMU"
  port "spi" {
    full_name = "SPI"
    protocol  = "spi"
    role      = "peripheral"
  }
}

system "drone" {
  full_name = "Drone"

  instance "flight-controller" { source = "flight-controller" }
  instance "imu" { source = "imu" }

  connection "bus" {
    from = "flight-controller/spi"
    to   = "imu/spi"
  }
}
"#;

    /// The change lines of `diff`, for terse assertions.
    fn summary(diff: &ModelDiff) -> Vec<String> {
        diff.changes.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn identical_models_have_an_empty_diff() {
        let diff = diff_models(&model(DRONE), &model(DRONE));
        assert!(diff.comparable);
        assert!(diff.is_empty(), "{diff:?}");
        assert_eq!(diff.counts().total(), 0);
    }

    #[test]
    fn everything_is_added_against_the_empty_model() {
        let diff = diff_models(&Model::default(), &model(DRONE));
        assert_eq!(
            summary(&diff),
            [
                "added system drone",
                "added component drone/flight-controller",
                "added component drone/imu",
                "added component flight-controller",
                "added component imu",
                "added port flight-controller/spi",
                "added port imu/spi",
                "added connection drone/bus",
                "added protocol spi",
            ]
        );
        assert_eq!(diff.counts().added, 9);
    }

    #[test]
    fn removed_entities_are_listed_by_their_old_path() {
        let diff = diff_models(&model(DRONE), &Model::default());
        assert_eq!(diff.counts().removed, 9);
        assert!(summary(&diff).contains(&"removed connection drone/bus".to_owned()));
    }

    #[test]
    fn changed_attributes_are_named() {
        let after = DRONE.replace("\"IMU\"", "\"Inertial unit\"").replacen(
            "role      = \"peripheral\"",
            "role      = \"controller\"",
            1,
        );
        let diff = diff_models(&model(DRONE), &model(&after));
        assert_eq!(
            summary(&diff),
            [
                "changed component imu: full_name",
                "changed port imu/spi: role",
            ]
        );
    }

    #[test]
    fn without_hints_a_rename_is_a_removal_and_an_addition() {
        let after = DRONE
            .replace("\"imu\"", "\"gyro\"")
            .replace("imu/spi", "gyro/spi");
        let diff = diff_models(&model(DRONE), &model(&after));
        let counts = diff.counts();
        assert_eq!(counts.renamed, 0);
        assert!(counts.added > 0 && counts.removed > 0, "{diff:?}");
    }

    #[test]
    fn hints_pair_a_renamed_definition_with_its_ports_and_instances() {
        let after = DRONE
            .replace("component \"imu\"", "component \"gyro\"")
            .replace("source = \"imu\"", "source = \"gyro\"");
        let renames = [RenameEffect::Node {
            from: "imu".to_owned(),
            to: "gyro".to_owned(),
        }];
        let diff = diff_models_with_hints(&model(DRONE), &model(&after), &renames);
        // The definition is the only entry: its port moved with it and the
        // instance still comes from it.
        assert_eq!(summary(&diff), ["renamed component imu to gyro"]);
    }

    #[test]
    fn a_renamed_instance_keeps_its_connection() {
        let after = DRONE
            .replacen("instance \"imu\"", "instance \"gyro\"", 1)
            .replace("imu/spi", "gyro/spi");
        let renames = [RenameEffect::Node {
            from: "drone/imu".to_owned(),
            to: "drone/gyro".to_owned(),
        }];
        let diff = diff_models_with_hints(&model(DRONE), &model(&after), &renames);
        assert_eq!(
            summary(&diff),
            ["renamed component drone/imu to drone/gyro"]
        );
    }

    #[test]
    fn a_renamed_port_keeps_its_connection() {
        let after = DRONE.replacen("port \"spi\"", "port \"bus\"", 1).replace(
            "from = \"flight-controller/spi\"",
            "from = \"flight-controller/bus\"",
        );
        // The rename touches the definition's port and its copy on the
        // instance.
        let renames =
            ["flight-controller", "drone/flight-controller"].map(|component| RenameEffect::Port {
                component: component.to_owned(),
                from: "spi".to_owned(),
                to: "bus".to_owned(),
            });
        let diff = diff_models_with_hints(&model(DRONE), &model(&after), &renames);
        assert_eq!(
            summary(&diff),
            ["renamed port flight-controller/spi to flight-controller/bus"]
        );
    }

    #[test]
    fn a_renamed_system_moves_everything_in_it() {
        let after = DRONE.replacen("system \"drone\"", "system \"quad\"", 1);
        let renames = [
            RenameEffect::System {
                from: "drone".to_owned(),
                to: "quad".to_owned(),
            },
            RenameEffect::Node {
                from: "drone/flight-controller".to_owned(),
                to: "quad/flight-controller".to_owned(),
            },
            RenameEffect::Node {
                from: "drone/imu".to_owned(),
                to: "quad/imu".to_owned(),
            },
        ];
        let diff = diff_models_with_hints(&model(DRONE), &model(&after), &renames);
        assert_eq!(summary(&diff), ["renamed system drone to quad"]);
    }

    #[test]
    fn hints_that_name_nothing_change_nothing() {
        let renames = [RenameEffect::Node {
            from: "nowhere".to_owned(),
            to: "elsewhere".to_owned(),
        }];
        let diff = diff_models_with_hints(&model(DRONE), &model(DRONE), &renames);
        assert!(diff.is_empty(), "{diff:?}");
    }

    /// A definition used twice.
    const REUSED: &str = r#"
component "sensor" {
  full_name = "Sensor"
  port "out" {
    protocol = "i2c"
    role     = "peripheral"
  }
}

system "rig" {
  instance "left"  { source = "sensor" }
  instance "right" { source = "sensor" }
}
"#;

    #[test]
    fn a_definition_change_is_reported_once_not_per_instance() {
        let after = REUSED.replace("\"Sensor\"", "\"Sensing unit\"");
        let diff = diff_models(&model(REUSED), &model(&after));
        assert_eq!(summary(&diff), ["changed component sensor: full_name"]);
    }

    #[test]
    fn a_new_instance_is_one_addition() {
        let after = REUSED.replacen(
            "instance \"right\" { source = \"sensor\" }",
            "instance \"right\" { source = \"sensor\" }\n  instance \"top\" { source = \"sensor\" }",
            1,
        );
        let diff = diff_models(&model(REUSED), &model(&after));
        assert_eq!(summary(&diff), ["added component rig/top"]);
    }

    #[test]
    fn protocol_messages_are_compared() {
        let before = r#"
protocol "spi" {
  full_name = "SPI"
  message "read" {
    field "address" { type = "uint8" }
  }
}
"#;
        let after = before.replace("uint8", "uint16");
        let diff = diff_models(&model(before), &model(&after));
        assert_eq!(summary(&diff), ["changed protocol spi: messages"]);
    }

    #[test]
    fn the_diff_round_trips_through_json() {
        let diff = diff_models(&Model::default(), &model(DRONE));
        let json = serde_json::to_string(&diff).expect("serializes");
        assert!(json.contains("\"comparable\":true"), "{json}");
        let back: ModelDiff = serde_json::from_str(&json).expect("parses");
        assert_eq!(back, diff);
    }

    #[test]
    fn counts_add_up() {
        let a = ChangeCounts {
            added: 1,
            removed: 2,
            changed: 3,
            renamed: 4,
        };
        assert_eq!(a.plus(a).total(), 20);
    }
}
