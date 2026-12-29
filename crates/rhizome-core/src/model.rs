//! Resolved model types, newtype indices, and diagnostic definitions.
//!
//! This module defines the fully-resolved in-memory representation of a
//! system model after parsing and name resolution.  All cross-references
//! use arena-indexed newtype IDs instead of raw strings.

use crate::diagnostics::SourceLocation;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ── Newtype indices ───────────────────────────────────────────────────────────

/// Arena index for a system.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct SystemId(
    /// Inner index into [`Model::systems`].
    pub usize,
);

/// Arena index for a component.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct ComponentId(
    /// Inner index into [`Model::components`].
    pub usize,
);

/// Arena index for a port.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct PortId(
    /// Inner index into [`Model::ports`].
    pub usize,
);

/// Arena index for a protocol.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct ProtocolId(
    /// Inner index into [`Model::protocols`].
    pub usize,
);

/// Arena index for a connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct ConnectionId(
    /// Inner index into [`Model::connections`].
    pub usize,
);

/// Arena index for a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct MessageId(
    /// Inner index into [`Model::messages`].
    pub usize,
);

/// Arena index for a field.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct FieldId(
    /// Inner index into [`Model::fields`].
    pub usize,
);

// ── Scope ─────────────────────────────────────────────────────────────────────

/// A scope is either a system or a component. Used for resolving sibling
/// references in `from` and `to`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Scope {
    /// Scope of a system block.
    System(SystemId),
    /// Scope of a component block.
    Component(ComponentId),
}

/// Built during resolution. Maps `(scope, label) → entity id`.
#[derive(Debug, Default)]
pub(crate) struct ScopeIndex {
    /// Component lookup: `(parent_scope, label) → ComponentId`.
    pub(crate) components: HashMap<(Scope, String), ComponentId>,
    /// Connection lookup: `(parent_scope, label) → ConnectionId`.
    pub(crate) connections: HashMap<(Scope, String), ConnectionId>,
    /// Port lookup: `(owner_component, label) → PortId`.
    pub(crate) ports: HashMap<(ComponentId, String), PortId>,
}

// ── ComponentParent ───────────────────────────────────────────────────────────

/// Identifies the direct parent of a component in the hierarchy.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub enum ComponentParent {
    /// Parent is a top-level system.
    System(SystemId),
    /// Parent is another component.
    Component(ComponentId),
}

// ── ComponentKind ─────────────────────────────────────────────────────────────

/// Whether a component is a reusable definition or a placed instance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub enum ComponentKind {
    /// A reusable top-level definition (`component "<label>" { ...body... }`),
    /// keyed by its own label and reusable from any system.
    Definition,
    /// A placed instance (`instance "<local>" { source = "<definition>" }`)
    /// that clones a definition's body.
    Instance,
}

// ── Resolved model ────────────────────────────────────────────────────────────

/// The fully-resolved system model, containing all arenas.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Model {
    /// Project-level metadata.
    #[cfg_attr(feature = "typescript", tsify(type = "ModelProject"))]
    pub project: Project,
    /// All systems, indexed by [`SystemId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelSystem[]"))]
    pub systems: Vec<System>,
    /// Root [`ComponentId`]s of reusable top-level component definitions
    /// (`ComponentKind::Definition`). The definitions themselves live in
    /// [`Self::components`] with `parent` absent (they are not placed in any
    /// system). Kept separately so a definition survives with zero instances.
    #[cfg_attr(feature = "typescript", tsify(type = "ModelComponentId[]"))]
    pub definitions: Vec<ComponentId>,
    /// All components, indexed by [`ComponentId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelComponent[]"))]
    pub components: Vec<Component>,
    /// All protocols, indexed by [`ProtocolId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelProtocol[]"))]
    pub protocols: Vec<Protocol>,
    /// All ports, indexed by [`PortId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelPort[]"))]
    pub ports: Vec<Port>,
    /// All connections, indexed by [`ConnectionId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelConnection[]"))]
    pub connections: Vec<Connection>,
    /// All messages, indexed by [`MessageId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelMessage[]"))]
    pub messages: Vec<Message>,
    /// All fields, indexed by [`FieldId`].
    #[cfg_attr(feature = "typescript", tsify(type = "ModelField[]"))]
    pub fields: Vec<Field>,
}

impl Default for Model {
    fn default() -> Self {
        Self {
            project: Project {
                name: String::new(),
                full_name: None,
                description: None,
                version: String::new(),
                authors: vec![],
            },
            systems: vec![],
            definitions: vec![],
            components: vec![],
            protocols: vec![],
            ports: vec![],
            connections: vec![],
            messages: vec![],
            fields: vec![],
        }
    }
}

impl Model {
    /// Returns a reference to the system at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn system(&self, id: SystemId) -> Option<&System> {
        self.systems.get(id.0)
    }

    /// Returns a mutable reference to the system at `id`, or `None` if out of bounds.
    pub fn system_mut(&mut self, id: SystemId) -> Option<&mut System> {
        self.systems.get_mut(id.0)
    }

    /// Returns a reference to the component at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn component(&self, id: ComponentId) -> Option<&Component> {
        self.components.get(id.0)
    }

    /// The components around `component`, the closest first.
    pub fn ancestors(&self, component: ComponentId) -> impl Iterator<Item = ComponentId> + '_ {
        let parent = |id: ComponentId| match self.component(id)?.parent {
            Some(ComponentParent::Component(parent)) => Some(parent),
            _ => None,
        };
        std::iter::successors(parent(component), move |&id| parent(id))
    }

    /// The system that `component` is in, at any depth. `None` for a reusable
    /// definition and its parts, which are in no system.
    #[must_use]
    pub fn system_of(&self, component: ComponentId) -> Option<SystemId> {
        let root = self.ancestors(component).last().unwrap_or(component);
        match self.component(root)?.parent {
            Some(ComponentParent::System(system)) => Some(system),
            _ => None,
        }
    }

    /// Returns a mutable reference to the component at `id`, or `None` if out of bounds.
    pub fn component_mut(&mut self, id: ComponentId) -> Option<&mut Component> {
        self.components.get_mut(id.0)
    }

    /// Returns a reference to the protocol at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn protocol(&self, id: ProtocolId) -> Option<&Protocol> {
        self.protocols.get(id.0)
    }

    /// Returns a reference to the port at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn port(&self, id: PortId) -> Option<&Port> {
        self.ports.get(id.0)
    }

    /// The `scope_path` a connection is addressed by (see [`ConnectionRef`]).
    ///
    /// `None` only when `id` is out of bounds or no scope owns it.
    #[must_use]
    pub fn connection_scope_path(&self, id: ConnectionId) -> Option<String> {
        if let Some(system) = self.systems.iter().find(|s| s.connections.contains(&id)) {
            return Some(system.label.clone());
        }
        let owner = self
            .components
            .iter()
            .position(|c| c.connections.contains(&id))?;
        Some(self.component_key(ComponentId(owner), &mut HashMap::new()))
    }

    /// Every connection's address as Flow steps write it, `<scope>/<label>`
    /// (see [`ConnectionRef`]), index-aligned with [`Model::connections`].
    /// Empty when no system or component declares the connection.
    #[must_use]
    pub fn connection_addresses(&self) -> Vec<String> {
        let keys = self.component_keys();
        let mut addresses = vec![String::new(); self.connections.len()];
        let scopes = self
            .systems
            .iter()
            .map(|s| (s.label.as_str(), &s.connections))
            .chain(
                self.components
                    .iter()
                    .zip(&keys)
                    .map(|(c, key)| (key.as_str(), &c.connections)),
            );
        for (scope, ids) in scopes {
            for id in ids {
                if let (Some(slot), Some(connection)) =
                    (addresses.get_mut(id.0), self.connections.get(id.0))
                {
                    *slot = format!("{scope}/{}", connection.label);
                }
            }
        }
        addresses
    }

    /// The [`ConnectionRef`] that addresses connection `id`.
    #[must_use]
    pub fn connection_ref(&self, id: ConnectionId) -> Option<ConnectionRef> {
        Some(ConnectionRef {
            scope_path: self.connection_scope_path(id)?,
            label: self.connection(id)?.label.clone(),
        })
    }

    /// Returns a reference to the connection at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn connection(&self, id: ConnectionId) -> Option<&Connection> {
        self.connections.get(id.0)
    }

    /// Returns a mutable reference to the connection at `id`, or `None` if out of bounds.
    pub fn connection_mut(&mut self, id: ConnectionId) -> Option<&mut Connection> {
        self.connections.get_mut(id.0)
    }

    /// Protocol a connection travels over, or `None` when it has none.
    ///
    /// Both endpoints must name a port, both ports must declare the same
    /// non-empty protocol, and that protocol must resolve to a top-level
    /// protocol. Used by the `realized_by` checks; W008 reads the port
    /// strings and is not affected.
    #[must_use]
    pub fn connection_protocol(&self, id: ConnectionId) -> Option<ProtocolId> {
        let conn = self.connection(id)?;
        let from = self.port(conn.from.port?)?;
        let to = self.port(conn.to.port?)?;
        if from.protocol.is_empty() || from.protocol != to.protocol {
            return None;
        }
        let pid = from.protocol_id?;
        (to.protocol_id == Some(pid)).then_some(pid)
    }

    /// Returns a reference to the message at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn message(&self, id: MessageId) -> Option<&Message> {
        self.messages.get(id.0)
    }

    /// Returns a reference to the field at `id`, or `None` if out of bounds.
    #[must_use]
    pub fn field(&self, id: FieldId) -> Option<&Field> {
        self.fields.get(id.0)
    }

    /// Structurally-stable diagram keys for every component, index-aligned
    /// with [`Model::components`].
    ///
    /// A component's key is the `/`-joined path of labels from its root:
    /// `quadcopter/flight-controller/imu` for a placed instance, or just the
    /// label for a top-level definition (`barometer`). This is the shape the
    /// diagram editor persists, and the key space the view validator checks
    /// (W016).
    #[must_use]
    pub fn component_keys(&self) -> Vec<String> {
        let mut cache: HashMap<ComponentId, String> = HashMap::new();
        (0..self.components.len())
            .map(|index| self.component_key(ComponentId(index), &mut cache))
            .collect()
    }

    /// Compute one component's diagram key, memoized through `cache`.
    fn component_key(&self, id: ComponentId, cache: &mut HashMap<ComponentId, String>) -> String {
        if let Some(key) = cache.get(&id) {
            return key.clone();
        }
        let Some(component) = self.components.get(id.0) else {
            return String::new();
        };
        let key = match component.parent {
            Some(ComponentParent::Component(parent)) => {
                format!("{}/{}", self.component_key(parent, cache), component.label)
            }
            Some(ComponentParent::System(system)) => {
                let system_label = self
                    .systems
                    .get(system.0)
                    .map_or("", |system| system.label.as_str());
                format!("{system_label}/{}", component.label)
            }
            None => component.label.clone(),
        };
        cache.insert(id, key.clone());
        key
    }
}

/// Optional project-level metadata (name, full name, description, version, authors).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Project {
    /// Project name (short identifier, defaults to the directory name).
    pub name: String,
    /// Optional display title, e.g. `"Apollo 11 Mission Stack"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_name: Option<String>,
    /// Optional one-sentence summary of what the project models.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Semantic version string.
    pub version: String,
    /// List of authors.
    pub authors: Vec<String>,
}

/// A resolved top-level system container.
///
/// Systems have no `level` — the concept does not apply to them; child
/// entities default their levels from an implicit root of 0.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct System {
    /// Unique identifier for this system.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Optional icon name (e.g. `FontAwesome` icon identifier).
    pub icon: Option<String>,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Direct child components.
    pub components: Vec<ComponentId>,
    /// Direct child connections.
    pub connections: Vec<ConnectionId>,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// A resolved component (physical or logical building block).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Component {
    /// Unique label within its parent scope.
    pub label: String,
    /// The top-level definition this component was instantiated from via
    /// `source = "..."`, if any. `None` for definitions and for components
    /// that carry their body inline. Used by the serializer to emit
    /// `source` references instead of inlining clones.
    pub source: Option<String>,
    /// Whether this is a reusable definition or a placed instance.
    pub kind: ComponentKind,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Optional icon name (a Lucide icon name, e.g. `cpu`).
    pub icon: Option<String>,
    /// Optional model color, drawn as the component's outline and icon on
    /// the diagram. Kept as written; a value outside [`MODEL_COLORS`] is
    /// warning W024 and drawn uncolored.
    pub color: Option<String>,
    /// Optional border style (solid, dashed, dotted); solid when unset.
    #[cfg_attr(feature = "typescript", tsify(type = "BorderStyle | null"))]
    pub border: Option<BorderStyle>,
    /// Optional single-word font style (bold, italic); unstyled when unset.
    pub font: Option<String>,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Abstraction level.
    pub level: i32,
    /// If `true`, the component is atomic (no further decomposition).
    pub leaf: bool,
    /// Parent entity (system or component). `None` for a top-level reusable
    /// definition, which is not placed in any system.
    pub parent: Option<ComponentParent>,
    /// Direct child components.
    pub children: Vec<ComponentId>,
    /// Ports declared on this component.
    pub ports: Vec<PortId>,
    /// Connections defined inside this component's scope.
    pub connections: Vec<ConnectionId>,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// A resolved top-level protocol schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Protocol {
    /// Unique identifier for this protocol.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Valid port roles permitted by this protocol.
    pub roles: Vec<String>,
    /// Messages defined in this protocol.
    pub messages: Vec<MessageId>,
    /// Whether the protocol is concrete enough to need no further realization.
    #[serde(default)]
    pub leaf: bool,
    /// Labels of protocols this protocol can carry as payload, as declared.
    #[serde(default)]
    pub encapsulates: Vec<String>,
    /// Resolved [`ProtocolId`]s of [`Protocol::encapsulates`]. Labels that name
    /// no top-level protocol (`W022`) are dropped. Protocols may carry each
    /// other or themselves, so following these ids can loop.
    #[serde(default)]
    pub encapsulates_ids: Vec<ProtocolId>,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// A resolved port on a component.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Port {
    /// Unique label within the parent component.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Free-form protocol name.
    pub protocol: String,
    /// Optional resolved reference to a top-level protocol.
    pub protocol_id: Option<ProtocolId>,
    /// Optional role string, validated against protocol roles if defined.
    pub role: Option<String>,
    /// Whether this port is an external boundary interface.
    pub external: bool,
    /// Whether this port is required when instantiated in a system.
    pub required: bool,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// The component that owns this port.
    pub owner: ComponentId,
    /// Proxy port: omitted `protocol`/`role` with a delegation edge.
    /// `protocol`/`role`/`protocol_id` are filled from the delegation target.
    #[serde(default)]
    pub inferred: bool,
    /// Terminal port of the delegation chain the type was inherited from
    /// (`None` unless `inferred`). Display-only provenance for inspectors.
    #[serde(default)]
    pub inferred_from: Option<PortId>,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// One endpoint of a connection — a component and an optional port on that component.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct ConnectionEndpoint {
    /// The referenced component.
    pub component: ComponentId,
    /// The referenced port, if a `comp/port` reference was used.
    pub port: Option<PortId>,
    /// Self endpoint: `./port` names a port on the declaring scope itself
    /// (delegation only).
    #[serde(default)]
    pub is_self: bool,
}

/// A resolved connection wiring two sibling components together.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Connection {
    /// Unique label within its parent scope.
    pub label: String,
    /// Which declaration this connection was cloned from, e.g.
    /// `"system:quadcopter"` or `"component:flight-controller"`.
    /// Copies of one declaration share the same value, so a whole-system
    /// duplicate check can tell copies apart from different declarations
    /// that happen to share a name. Never serialized to HCL.
    #[serde(default)]
    pub decl: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Abstraction level.
    pub level: i32,
    /// Source endpoint.
    pub from: ConnectionEndpoint,
    /// Target endpoint.
    pub to: ConnectionEndpoint,
    /// Raw `realized_by` entries as declared: paths to the connections that
    /// realize this one. Not yet resolved to [`ConnectionId`]s.
    #[serde(default)]
    pub realized_by: Vec<String>,
    /// Resolved [`ConnectionId`]s of [`Connection::realized_by`], deduplicated
    /// in declaration order. Entries that name no connection (`E017`) are
    /// absent, and edges on a `realized_by` cycle (`E018`) are removed.
    #[serde(default)]
    pub realized_by_ids: Vec<ConnectionId>,
    /// Delegation edge: exactly one end is a self (`./port`) endpoint.
    /// Delegation relates port to port within one component and never
    /// declares `realized_by`.
    #[serde(default)]
    pub is_delegation: bool,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// A resolved message carried by a port.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Message {
    /// Unique label within its parent port.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Abstraction level.
    pub level: i32,
    /// Data fields carried by this message.
    pub fields: Vec<FieldId>,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// A resolved data field inside a message.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Model"))]
pub struct Field {
    /// Unique label within its parent message.
    pub label: String,
    /// Free-form type string (e.g. `"uint8"`, `"string"`).
    pub field_type: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Physical unit (e.g. `"m"`, `"Hz"`).
    pub unit: String,
    /// Whether this field is mandatory.
    pub required: bool,
    /// Where the entity's block was declared, for diagnostics. Never
    /// serialized: it describes the source text, not the model.
    #[serde(skip)]
    pub location: Option<SourceLocation>,
}

/// Address of one connection: the scope it is visible in, plus its label.
///
/// `scope_path` uses the same convention as the connection ops:
///
/// - a connection declared directly in a system is addressed by the system
///   label, e.g. `banking`;
/// - a connection declared inside an instance is addressed through the
///   instance path, e.g. `banking/bank-a`. That path names one copy, but the
///   declaration itself lives in the instance's definition;
/// - a connection declared in a top-level definition is addressed by the
///   definition label, e.g. `bank`.
///
/// Serialized as `{ "scopePath": ..., "label": ... }` for the web frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConnectionRef {
    /// Container path of the connection, as described above.
    pub scope_path: String,
    /// Connection label, unique within its scope.
    pub label: String,
}

// ── View models ───────────────────────────────────────────────────────────────

// ── View definitions and layout models ────────────────────────────────────────

/// The 1-based line of a view-file block, for diagnostics (`None` when the
/// view was not parsed from text, e.g. built by the editor).
///
/// It describes the source text, not the view, so it is never serialized and
/// never compared: two views that differ only in where their blocks sit in the
/// file are equal, and a round trip through canonical HCL stays equal.
#[derive(Debug, Clone, Copy, Default)]
pub struct SourceLine(pub Option<u32>);

impl PartialEq for SourceLine {
    fn eq(&self, _other: &Self) -> bool {
        true
    }
}

impl Eq for SourceLine {}

/// Node layout metadata for visual diagrams.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct NodeLayout {
    /// Component key/path or label identifying the node.
    pub component: String,
    /// X coordinate on canvas.
    pub x: f64,
    /// Y coordinate on canvas.
    pub y: f64,
    /// Optional width in world units.
    #[serde(default)]
    pub width: Option<f64>,
    /// Optional height in world units.
    #[serde(default)]
    pub height: Option<f64>,
    /// Optional text alignment ("center", "top-center", "top-left").
    #[serde(default)]
    pub text_align: Option<String>,
    /// Optional label font size. `None` means [`FontSize::Medium`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<FontSize>,
    /// Per-view port outline spots. Empty means role defaults apply.
    #[serde(default)]
    pub ports: Vec<PortLayout>,
    /// Line of the `node` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

/// Per-view presentation of one port of a placed node: where its dot sits on
/// the outline and whether it is shown even when no drawn connection uses it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct PortLayout {
    /// Port label on the component.
    pub port: String,
    /// Outline side the dot sits on. `None` means the role default applies.
    #[serde(default)]
    pub side: Option<ConnectionSide>,
    /// Position along the side, 0..1 (0 = top/left end, 1 = bottom/right end).
    /// Only meaningful together with `side`.
    #[serde(default = "default_port_offset")]
    pub offset: f64,
    /// Show the port in this view even when no drawn connection names it
    /// (e.g. a view outlining a component's public interface). Omitted from
    /// canonical HCL when `false`.
    #[serde(default)]
    pub visible: bool,
}

/// Default position of a port dot along its side: the middle.
const fn default_port_offset() -> f64 {
    0.5
}

/// The closed set of component colors (SPEC.md §2.3). Anything else is
/// warning W024 and draws uncolored: there are no aliases for the semantic
/// names of Rhizome 0.16, hex values or CSS color names.
pub const MODEL_COLORS: [&str; 7] = ["blue", "teal", "green", "amber", "red", "violet", "magenta"];

/// Whether `color` is one of [`MODEL_COLORS`] (case-sensitive).
#[must_use]
pub fn is_model_color(color: &str) -> bool {
    MODEL_COLORS.contains(&color)
}

/// The W024 message for a color outside [`MODEL_COLORS`], naming the valid
/// ones so the fix is in the error.
#[must_use]
pub fn unknown_color_message(color: &str) -> String {
    format!(
        "unknown color \"{color}\": use one of {}",
        MODEL_COLORS.join(", ")
    )
}

/// Optional rendering attributes for a component/connection box.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum BorderStyle {
    /// Solid border (default).
    #[default]
    Solid,
    /// Dashed border.
    Dashed,
    /// Dotted border.
    Dotted,
}

impl BorderStyle {
    /// Returns the lowercase string representation of this style.
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::Solid => "solid",
            Self::Dashed => "dashed",
            Self::Dotted => "dotted",
        }
    }
}

impl std::fmt::Display for BorderStyle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// Size of a node's label in one view.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum FontSize {
    /// Smaller than the default.
    Small,
    /// The default size.
    #[default]
    Medium,
    /// Larger than the default.
    Large,
    /// The largest size.
    Xl,
}

impl FontSize {
    /// Every size, smallest first.
    pub const ALL: [Self; 4] = [Self::Small, Self::Medium, Self::Large, Self::Xl];

    /// Returns the HCL string representation of this size.
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::Small => "small",
            Self::Medium => "medium",
            Self::Large => "large",
            Self::Xl => "xl",
        }
    }

    /// Parses the HCL string representation of a size.
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|size| size.as_str() == s)
    }
}

impl std::fmt::Display for FontSize {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// The boundary side of a component box where a connection attaches.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum ConnectionSide {
    /// Top border midpoint.
    Top,
    /// Bottom border midpoint.
    Bottom,
    /// Left border midpoint.
    Left,
    /// Right border midpoint.
    Right,
}

impl ConnectionSide {
    /// Returns the lowercase string representation of this side.
    #[must_use]
    pub const fn as_str(&self) -> &'static str {
        match self {
            Self::Top => "top",
            Self::Bottom => "bottom",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

impl std::fmt::Display for ConnectionSide {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// Per-view visibility flag for one connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ConnectionLayout {
    /// Connection label or key.
    pub connection: String,
    /// Per-view visibility flag. Omitted from canonical HCL when `false`.
    #[serde(default)]
    pub hidden: bool,
}

/// A text annotation placed at an absolute position on a view canvas.
///
/// Annotations are view-level diagram metadata (like node/connection
/// layouts): they are saved in the view's `views/<label>.hcl` and never in the system model.
/// Position is absolute in canvas units; anchors are explicitly not supported
/// (the task deliberately dropped node anchoring).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Annotation {
    /// Human-readable text. May contain `\n` for multi-line labels.
    pub text: String,
    /// X coordinate on canvas (absolute, in world units).
    pub x: f64,
    /// Y coordinate on canvas (absolute, in world units).
    pub y: f64,
    /// Font size multiplier; 1.0 = 100% (the default size).
    #[serde(default = "default_annotation_scale")]
    pub scale: f64,
}

/// Default annotation scale: 100%.
const fn default_annotation_scale() -> f64 {
    1.0
}

/// A view definition containing filter and layout metadata (nodes, connections, annotations).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ViewDefinition {
    /// Unique view identifier.
    pub label: String,
    /// Full official name, expanding abbreviations.
    #[serde(default)]
    pub full_name: String,
    /// Filtering tags.
    #[serde(default)]
    pub tags: Vec<String>,
    /// Target system label.
    #[serde(default)]
    pub system: String,
    /// Filter settings.
    #[serde(default)]
    pub filter: ViewFilterDefinition,
    /// Placed node layouts for this view.
    #[serde(default)]
    pub nodes: Vec<NodeLayout>,
    /// Placed connection layouts for this view.
    #[serde(default)]
    pub connections: Vec<ConnectionLayout>,
    /// Text annotations placed on this view's canvas.
    #[serde(default)]
    pub annotations: Vec<Annotation>,
    /// Line of the `view` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

/// Filter settings for a view definition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct ViewFilterDefinition {
    /// Tag whitelist (empty = match all).
    #[serde(default)]
    pub include_tags: Vec<String>,
    /// Tag blacklist.
    #[serde(default)]
    pub exclude_tags: Vec<String>,
    /// Maximum abstraction level to display.
    #[serde(default)]
    pub max_level: Option<i32>,
    /// Component whitelist.
    #[serde(default)]
    pub components: Vec<String>,
    /// Whether to show messages on connection edges.
    #[serde(default)]
    pub show_messages: Option<bool>,
    /// Line of the `filter` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

// ── Flow definitions (proposal 0008) ──────────────────────────────────────────

/// A Flow definition: an ordered tour through a project's views.
///
/// A Flow lives in its own file under `flows/<label>.hcl` (one `flow` block
/// per file). The order of [`steps`](Self::steps) is the reading order and is
/// preserved by parsing and serialization.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct FlowDefinition {
    /// Unique flow identifier; also the file's label.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Markdown commentary for the whole flow.
    pub description: String,
    /// Ordered steps of the flow.
    pub steps: Vec<FlowStep>,
    /// Line of the `flow` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

/// One step of a Flow: a view to open and optional highlights.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct FlowStep {
    /// Unique step identifier within its flow.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Project-local label of the view this step opens; `None` names no view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// Markdown commentary rendered while the step is active.
    pub description: String,
    /// Optional highlight block selecting elements of the view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlight: Option<FlowHighlight>,
    /// How far the camera zooms past its fit-to-screen framing; `None`
    /// is 1.0 (the fit itself).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "number"))]
    pub zoom: Option<FlowZoom>,
    /// Line of the `step` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

/// A Flow step's zoom: a factor on the camera's fit-to-screen framing,
/// between [`FlowZoom::MIN`] and [`FlowZoom::MAX`] (1.0 is the fit).
///
/// Deserializing checks the range (see [`FlowZoom::new`]), so a zoom that came
/// in over WASM or JSON is as valid as one read from a file.
#[derive(Debug, Clone, Copy, PartialEq, PartialOrd, Serialize, Deserialize)]
#[serde(try_from = "f64", into = "f64")]
pub struct FlowZoom(pub f64);

impl TryFrom<f64> for FlowZoom {
    type Error = String;

    fn try_from(value: f64) -> Result<Self, Self::Error> {
        Self::new(value).ok_or_else(|| {
            format!(
                "zoom {value} must be between {} and {}",
                Self::MIN,
                Self::MAX
            )
        })
    }
}

impl From<FlowZoom> for f64 {
    fn from(zoom: FlowZoom) -> Self {
        zoom.0
    }
}

impl FlowZoom {
    /// Furthest a step zooms out of its fit.
    pub const MIN: f64 = 0.5;
    /// Closest a step zooms into its fit.
    pub const MAX: f64 = 10.0;

    /// The zoom, when `value` is a finite number in [`Self::MIN`, `Self::MAX`].
    #[must_use]
    pub fn new(value: f64) -> Option<Self> {
        (value.is_finite() && (Self::MIN..=Self::MAX).contains(&value)).then_some(Self(value))
    }
}

// Always finite (see `new`), so equality is total.
impl Eq for FlowZoom {}

/// The elements a Flow step highlights in its view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct FlowHighlight {
    /// Instance paths (same notation as a view's `node` label).
    pub instances: Vec<String>,
    /// Connection paths: owner path followed by the connection label.
    pub connections: Vec<String>,
    /// Line of the `highlight` block, for diagnostics.
    #[serde(skip)]
    pub line: SourceLine,
}

// Diagnostic types live in their own module; re-export here so existing
// intra-crate imports (e.g. `use crate::model::Diagnostic`) keep working.
pub use crate::diagnostics::{Diagnostic, DiagnosticCode};
