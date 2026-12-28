//! `rhizome-wasm` — WebAssembly bindings for `rhizome-core`.

#![deny(clippy::all)]

use rhizome_core::{ConnectionId, ViewDefinition, ViewScope};
use rhizome_render::breakdown::{Area, Breakdown};
use rhizome_render::geometry::Point;
use rhizome_render::{Drawing, Scene, notes};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

/// Source excerpts for the connection inspector, keyed by declaration line.
///
/// # Errors
/// Returns an error if serialization fails.
#[wasm_bindgen]
pub fn declaration_blocks(text: &str) -> Result<JsValue, JsError> {
    serde_wasm_bindgen::to_value(&rhizome_core::parse::declaration_blocks(text))
        .map_err(|e| JsError::new(&e.to_string()))
}

// ── DiagnosticJS ──────────────────────────────────────────────────────────────

/// A single diagnostic (error or warning) exposed to JavaScript.
#[derive(Clone)]
#[wasm_bindgen]
pub struct DiagnosticJS {
    code: String,
    message: String,
    level: String,
    file: Option<String>,
    line: Option<u32>,
    anchor_line: u32,
    hover: String,
    doc: String,
}

#[wasm_bindgen]
impl DiagnosticJS {
    /// Short code string, e.g. `"E001"` or `"W003"`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn code(&self) -> String {
        self.code.clone()
    }

    /// Human-readable diagnostic message.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn message(&self) -> String {
        self.message.clone()
    }

    /// Severity level as a string (`"Error"`, `"Warning"`, `"Note"`, `"Help"`).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn level(&self) -> String {
        self.level.clone()
    }

    /// Project-relative path of the file the diagnostic points at, if any.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn file(&self) -> Option<String> {
        self.file.clone()
    }

    /// 1-based line of the block the diagnostic is about, if known.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn line(&self) -> Option<u32> {
        self.line
    }

    /// 1-based line an editor should mark the diagnostic on: `line`, or the
    /// top of the file when it has none.
    #[wasm_bindgen(getter, js_name = anchorLine)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn anchor_line(&self) -> u32 {
        self.anchor_line
    }

    /// Markdown hover body: code, message, then the full reference doc.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn hover(&self) -> String {
        self.hover.clone()
    }

    /// Full Markdown reference for the diagnostic's code (the
    /// `SPEC/diagnostics/*.md` document it was generated from).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn doc(&self) -> String {
        self.doc.clone()
    }
}

impl From<&rhizome_core::Diagnostic> for DiagnosticJS {
    fn from(d: &rhizome_core::Diagnostic) -> Self {
        Self {
            code: d.code.code.to_string(),
            message: d.message.clone(),
            level: format!("{:?}", d.code.level),
            file: d.file.as_ref().map(|f| f.to_string_lossy().into_owned()),
            line: d.line,
            anchor_line: d.anchor_line(),
            hover: d.hover_markdown(),
            doc: d.code.doc().to_string(),
        }
    }
}

// ── CategoryScoreJS ───────────────────────────────────────────────────────────

/// Aggregated scoring statistics for one category.
#[derive(Clone)]
#[wasm_bindgen]
pub struct CategoryScoreJS {
    complete: usize,
    partial: usize,
    incomplete: usize,
    percentage: f64,
}

#[wasm_bindgen]
impl CategoryScoreJS {
    /// Number of entities that scored 1.0 ("fully complete").
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn complete(&self) -> usize {
        self.complete
    }

    /// Number of entities that scored 0.5 ("partial").
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn partial(&self) -> usize {
        self.partial
    }

    /// Number of entities that scored 0.0 ("incomplete").
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn incomplete(&self) -> usize {
        self.incomplete
    }

    /// Aggregate percentage (0–100).
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn percentage(&self) -> f64 {
        self.percentage
    }
}

impl From<&rhizome_core::CategoryScore> for CategoryScoreJS {
    fn from(c: &rhizome_core::CategoryScore) -> Self {
        Self {
            complete: c.complete,
            partial: c.partial,
            incomplete: c.incomplete,
            percentage: c.percentage(),
        }
    }
}

// ── ScoreReportJS ─────────────────────────────────────────────────────────────

/// Full completion report for the model.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ScoreReportJS {
    project_name: String,
    overall_percentage: f64,
    components: CategoryScoreJS,
    ports: CategoryScoreJS,
    connections: CategoryScoreJS,
    messages: CategoryScoreJS,
}

#[wasm_bindgen]
impl ScoreReportJS {
    /// Project name.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn project_name(&self) -> String {
        self.project_name.clone()
    }

    /// Overall aggregate percentage (0–100).
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn overall_percentage(&self) -> f64 {
        self.overall_percentage
    }

    /// Component scoring breakdown.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn components(&self) -> CategoryScoreJS {
        self.components.clone()
    }

    /// Port scoring breakdown.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn ports(&self) -> CategoryScoreJS {
        self.ports.clone()
    }

    /// Connection scoring breakdown.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn connections(&self) -> CategoryScoreJS {
        self.connections.clone()
    }

    /// Message scoring breakdown.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn messages(&self) -> CategoryScoreJS {
        self.messages.clone()
    }
}

impl From<&rhizome_core::ScoreReport> for ScoreReportJS {
    fn from(r: &rhizome_core::ScoreReport) -> Self {
        Self {
            project_name: r.project_name.clone(),
            overall_percentage: r.overall_percentage(),
            components: CategoryScoreJS::from(&r.components),
            ports: CategoryScoreJS::from(&r.ports),
            connections: CategoryScoreJS::from(&r.connections),
            messages: CategoryScoreJS::from(&r.messages),
        }
    }
}

// ── ProjectJS ─────────────────────────────────────────────────────────────────

/// Project-level metadata.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ProjectJS {
    name: String,
    version: String,
    authors: Vec<String>,
}

#[wasm_bindgen]
impl ProjectJS {
    /// Human-readable project name.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn name(&self) -> String {
        self.name.clone()
    }

    /// Semantic version string.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn version(&self) -> String {
        self.version.clone()
    }

    /// List of author strings.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn authors(&self) -> Vec<String> {
        self.authors.clone()
    }
}

impl From<&rhizome_core::Project> for ProjectJS {
    fn from(p: &rhizome_core::Project) -> Self {
        Self {
            name: p.name.clone(),
            version: p.version.clone(),
            authors: p.authors.clone(),
        }
    }
}

// ── ConnectionJS ───────────────────────────────────────────────────────────────

/// Address of one connection (`scope_path` + `label`), as used by
/// `update_connection` and `realized_by`. See [`rhizome_core::ConnectionRef`]
/// for how `scope_path` is built.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ConnectionRefJS {
    scope_path: String,
    label: String,
}

#[wasm_bindgen]
impl ConnectionRefJS {
    /// Container path of the connection (system, instance path or definition).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn scope_path(&self) -> String {
        self.scope_path.clone()
    }

    /// Connection label.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }
}

impl From<rhizome_core::ConnectionRef> for ConnectionRefJS {
    fn from(r: rhizome_core::ConnectionRef) -> Self {
        Self {
            scope_path: r.scope_path,
            label: r.label,
        }
    }
}

/// A connection that can be added to a `realized_by` list. See
/// [`rhizome_core::validate::RealizationCandidate`].
#[derive(Clone)]
#[wasm_bindgen]
pub struct RealizationCandidateJS {
    /// Index of the connection in [`ModelJS::connections`].
    pub connection: usize,
    fit: rhizome_core::validate::RealizationFit,
}

#[wasm_bindgen]
impl RealizationCandidateJS {
    /// How it fits in the list: `completes_route`, `continues_route`,
    /// `elsewhere` or `cannot_carry`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn fit(&self) -> String {
        self.fit.as_str().to_owned()
    }
}

/// A connection exposed to JavaScript, with the model context the inspector
/// needs: its address, its derived protocol, what realizes it, and whether
/// its realization chain is complete.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ConnectionJS {
    label: String,
    scope_path: String,
    full_name: String,
    tags: Vec<String>,
    level: i32,
    from_port: Option<String>,
    to_port: Option<String>,
    protocol: Option<String>,
    realized_by: Vec<ConnectionRefJS>,
    complete: bool,
    blocking: Option<ConnectionRefJS>,
    pub from: usize,
    pub to: usize,
    is_delegation: bool,
    file: Option<String>,
    line: Option<u32>,
}

impl ConnectionJS {
    fn new(
        model: &rhizome_core::Model,
        id: rhizome_core::ConnectionId,
        conn: &rhizome_core::Connection,
        state: &rhizome_core::validate::Completeness,
    ) -> Self {
        let port_label = |port: Option<rhizome_core::PortId>| {
            port.and_then(|p| model.port(p)).map(|p| p.label.clone())
        };
        let (complete, blocking) = match state {
            rhizome_core::validate::Completeness::Complete => (true, None),
            rhizome_core::validate::Completeness::Incomplete { blocking } => (
                false,
                blocking
                    .and_then(|b| model.connection_ref(b))
                    .map(ConnectionRefJS::from),
            ),
        };
        Self {
            label: conn.label.clone(),
            scope_path: model.connection_scope_path(id).unwrap_or_default(),
            full_name: conn.full_name.clone(),
            tags: conn.tags.clone(),
            level: conn.level,
            from_port: port_label(conn.from.port),
            to_port: port_label(conn.to.port),
            protocol: model
                .connection_protocol(id)
                .and_then(|pid| model.protocol(pid))
                .map(|p| p.label.clone()),
            realized_by: conn
                .realized_by_ids
                .iter()
                .filter_map(|target| model.connection_ref(*target))
                .map(ConnectionRefJS::from)
                .collect(),
            complete,
            blocking,
            from: conn.from.component.0,
            to: conn.to.component.0,
            is_delegation: conn.is_delegation,
            file: conn
                .location
                .as_ref()
                .map(|l| l.file.to_string_lossy().into_owned()),
            line: conn.location.as_ref().map(|l| l.line),
        }
    }
}

#[wasm_bindgen]
impl ConnectionJS {
    /// Connection label.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }

    /// Address of this connection, usable as `update_connection` target and
    /// as a `realized_by` entry.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn scope_path(&self) -> String {
        self.scope_path.clone()
    }

    /// Full official name, expanding abbreviations.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn full_name(&self) -> String {
        self.full_name.clone()
    }

    /// Filtering tags.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tags(&self) -> Vec<String> {
        self.tags.clone()
    }

    /// Abstraction level.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn level(&self) -> i32 {
        self.level
    }

    /// Label of the source endpoint's port, when the endpoint names one.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn from_port(&self) -> Option<String> {
        self.from_port.clone()
    }

    /// Label of the target endpoint's port, when the endpoint names one.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn to_port(&self) -> Option<String> {
        self.to_port.clone()
    }

    /// Label of the protocol this connection travels over, derived from its
    /// endpoint ports. `None` when the endpoint ports share no defined
    /// protocol, use mismatched protocols, or name an undefined protocol.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn protocol(&self) -> Option<String> {
        self.protocol.clone()
    }

    /// Connections that realize this one.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn realized_by(&self) -> Vec<ConnectionRefJS> {
        self.realized_by.clone()
    }

    /// Whether this connection's realization chain is complete (see W019).
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn complete(&self) -> bool {
        self.complete
    }

    /// Root cause of an incomplete chain, when there is one.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn blocking(&self) -> Option<ConnectionRefJS> {
        self.blocking.clone()
    }

    /// Whether this connection is a delegation edge (exactly one `./port`
    /// self endpoint): it draws with a flow-direction arrowhead and only
    /// when both ends are directly placed (see SPEC/view-rendering.md §6.9).
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn is_delegation(&self) -> bool {
        self.is_delegation
    }

    /// Project-relative path of the file the connection is declared in, if known.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn file(&self) -> Option<String> {
        self.file.clone()
    }

    /// 1-based line of the connection's block, if known.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn line(&self) -> Option<u32> {
        self.line
    }
}

// ── PortJS ───────────────────────────────────────────────────────────────────

/// A port exposed to JavaScript.
#[derive(Clone)]
#[wasm_bindgen]
pub struct PortJS {
    label: String,
    full_name: String,
    protocol: String,
    role: Option<String>,
    external: bool,
    required: bool,
    tags: Vec<String>,
    owner_component_index: usize,
    file: Option<String>,
    line: Option<u32>,
}

#[wasm_bindgen]
impl PortJS {
    /// Port label.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }

    /// Full official name, expanding abbreviations.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn full_name(&self) -> String {
        self.full_name.clone()
    }

    /// Referenced protocol name.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn protocol(&self) -> String {
        self.protocol.clone()
    }

    /// Port role.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn role(&self) -> Option<String> {
        self.role.clone()
    }

    /// Whether this port is an external boundary interface.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn external(&self) -> bool {
        self.external
    }

    /// Whether this port is required when instantiated in a system.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn required(&self) -> bool {
        self.required
    }

    /// Filtering tags.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tags(&self) -> Vec<String> {
        self.tags.clone()
    }

    /// Index of the owning component in `model.components()`.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn owner_component_index(&self) -> usize {
        self.owner_component_index
    }

    /// Project-relative path of the file the port is declared in, if known.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn file(&self) -> Option<String> {
        self.file.clone()
    }

    /// 1-based line of the port's block, if known.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn line(&self) -> Option<u32> {
        self.line
    }
}

impl From<&rhizome_core::Port> for PortJS {
    fn from(p: &rhizome_core::Port) -> Self {
        Self {
            label: p.label.clone(),
            full_name: p.full_name.clone(),
            protocol: p.protocol.clone(),
            role: p.role.clone(),
            external: p.external,
            required: p.required,
            tags: p.tags.clone(),
            owner_component_index: p.owner.0,
            file: p
                .location
                .as_ref()
                .map(|l| l.file.to_string_lossy().into_owned()),
            line: p.location.as_ref().map(|l| l.line),
        }
    }
}

// ── ProtocolJS ───────────────────────────────────────────────────────────────

/// A top-level protocol definition exposed to JavaScript.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ProtocolJS {
    /// One-based line of the protocol in main.hcl.
    #[wasm_bindgen(readonly)]
    pub line: Option<u32>,
    label: String,
    full_name: String,
    tags: Vec<String>,
    roles: Vec<String>,
    leaf: bool,
    encapsulates: Vec<String>,
}

#[wasm_bindgen]
impl ProtocolJS {
    /// Protocol label.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }

    /// Full official name, expanding abbreviations.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn full_name(&self) -> String {
        self.full_name.clone()
    }

    /// Filtering tags.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tags(&self) -> Vec<String> {
        self.tags.clone()
    }

    /// Permitted port roles.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn roles(&self) -> Vec<String> {
        self.roles.clone()
    }

    /// Whether the protocol needs no further realization.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn leaf(&self) -> bool {
        self.leaf
    }

    /// Labels of the protocols this one can carry, as declared.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn encapsulates(&self) -> Vec<String> {
        self.encapsulates.clone()
    }
}

impl From<&rhizome_core::Protocol> for ProtocolJS {
    fn from(proto: &rhizome_core::Protocol) -> Self {
        Self {
            line: proto.location.as_ref().map(|loc| loc.line),
            label: proto.label.clone(),
            full_name: proto.full_name.clone(),
            tags: proto.tags.clone(),
            roles: proto.roles.clone(),
            leaf: proto.leaf,
            encapsulates: proto.encapsulates.clone(),
        }
    }
}

// ── SystemJS ──────────────────────────────────────────────────────────────────

/// A top-level system exposed to JavaScript.
///
/// Systems (unlike components, whose labels are only unique within their
/// parent scope) have globally-unique labels, so `label` is suitable as a
/// stable identifier even across `ModelJS::systems()` re-ordering.
#[derive(Clone)]
#[wasm_bindgen]
pub struct SystemJS {
    label: String,
}

#[wasm_bindgen]
impl SystemJS {
    /// Globally-unique system identifier.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }
}

impl From<&rhizome_core::System> for SystemJS {
    fn from(s: &rhizome_core::System) -> Self {
        Self {
            label: s.label.clone(),
        }
    }
}

// ── ComponentJS ───────────────────────────────────────────────────────────────

/// A resolved component exposed to JavaScript.
#[derive(Clone)]
#[wasm_bindgen]
pub struct ComponentJS {
    label: String,
    full_name: String,
    icon: Option<String>,
    tags: Vec<String>,
    level: i32,
    leaf: bool,
    color: Option<String>,
    border: Option<String>,
    font: Option<String>,
    /// The top-level definition this component was instantiated from via
    /// `source = "..."`, if any. `None` for definitions and inline components.
    source: Option<String>,
    /// Set when the parent is another component; `None` when the parent is a system.
    parent_component_index: Option<usize>,
    /// Set when the parent is a top-level system; `None` when the parent is a component.
    parent_system_index: Option<usize>,
}

#[wasm_bindgen]
impl ComponentJS {
    /// Unique label within its parent scope.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn label(&self) -> String {
        self.label.clone()
    }

    /// Full official name, expanding abbreviations.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn full_name(&self) -> String {
        self.full_name.clone()
    }

    /// Optional Lucide icon name.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn icon(&self) -> Option<String> {
        self.icon.clone()
    }

    /// Optional model color: one of `blue`, `teal`, `green`, `amber`, `red`, `violet`, `magenta`.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn color(&self) -> Option<String> {
        self.color.clone()
    }

    /// Optional border style (solid, dashed, dotted).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn border(&self) -> Option<String> {
        self.border.clone()
    }

    /// Optional single-word font style (bold, italic).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn font(&self) -> Option<String> {
        self.font.clone()
    }

    /// Filtering tags.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn tags(&self) -> Vec<String> {
        self.tags.clone()
    }

    /// Abstraction level.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn level(&self) -> i32 {
        self.level
    }

    /// Whether the component is atomic (no further decomposition).
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn leaf(&self) -> bool {
        self.leaf
    }

    /// The top-level definition this component was instantiated from via
    /// `source = "..."`, if any (`undefined` for definitions / inline comps).
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn source(&self) -> Option<String> {
        self.source.clone()
    }

    /// Arena index into `model.components()` for the parent component, or `undefined` if the parent is a system.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn parent_component_index(&self) -> Option<usize> {
        self.parent_component_index
    }

    /// Arena index into `model.systems()` for the parent system, or `undefined` if the parent is a component.
    #[wasm_bindgen(getter)]
    #[must_use]
    #[allow(clippy::missing_const_for_fn)] // wasm_bindgen forbids const fns
    pub fn parent_system_index(&self) -> Option<usize> {
        self.parent_system_index
    }
}

impl From<&rhizome_core::Component> for ComponentJS {
    fn from(c: &rhizome_core::Component) -> Self {
        let (parent_component_index, parent_system_index) = match c.parent {
            Some(rhizome_core::ComponentParent::Component(id)) => (Some(id.0), None),
            Some(rhizome_core::ComponentParent::System(id)) => (None, Some(id.0)),
            None => (None, None),
        };
        Self {
            label: c.label.clone(),
            full_name: c.full_name.clone(),
            icon: c.icon.clone(),
            tags: c.tags.clone(),
            level: c.level,
            leaf: c.leaf,
            color: c.color.clone(),
            border: c.border.map(|b| b.as_str().to_string()),
            font: c.font.clone(),
            source: c.source.clone(),
            parent_component_index,
            parent_system_index,
        }
    }
}

// ── ModelJS ───────────────────────────────────────────────────────────────────

/// The fully-resolved model, returned by [`CompileResultJS::model`].
///
/// Only available when compilation succeeded (no hard errors).
#[wasm_bindgen]
pub struct ModelJS {
    inner: rhizome_core::Model,
}

#[wasm_bindgen]
impl ModelJS {
    /// A model with nothing in it, to draw the notes of a view when the
    /// project does not compile.
    #[must_use]
    pub fn empty() -> Self {
        Self {
            inner: rhizome_core::Model::default(),
        }
    }

    /// Returns the project metadata.
    #[must_use]
    pub fn project(&self) -> ProjectJS {
        ProjectJS::from(&self.inner.project)
    }

    /// Returns all top-level systems as typed wrappers.
    #[must_use]
    pub fn systems(&self) -> Vec<SystemJS> {
        self.inner.systems.iter().map(SystemJS::from).collect()
    }

    /// Returns all components as typed wrappers.
    #[must_use]
    pub fn components(&self) -> Vec<ComponentJS> {
        self.inner
            .components
            .iter()
            .map(ComponentJS::from)
            .collect()
    }

    /// Structurally-stable diagram keys for every component, index-aligned
    /// with [`ModelJS::components`].
    #[must_use]
    pub fn component_keys(&self) -> Vec<String> {
        self.inner.component_keys()
    }

    /// Each connection's address as Flow steps write it (`<scope>/<label>`),
    /// index-aligned with [`ModelJS::connections`].
    #[must_use]
    pub fn connection_addresses(&self) -> Vec<String> {
        self.inner.connection_addresses()
    }

    /// Returns all connections as typed wrappers.
    #[must_use]
    pub fn connections(&self) -> Vec<ConnectionJS> {
        let completeness = rhizome_core::validate::connection_completeness(&self.inner);
        self.inner
            .connections
            .iter()
            .enumerate()
            .zip(&completeness)
            .map(|((index, conn), state)| {
                ConnectionJS::new(&self.inner, rhizome_core::ConnectionId(index), conn, state)
            })
            .collect()
    }

    /// The connections that can be added to the `realized_by` list of the
    /// connection at `index` in [`ModelJS::connections`], best fit first. The
    /// compiler accepts every one of them.
    #[must_use]
    pub fn realization_candidates(&self, index: usize) -> Vec<RealizationCandidateJS> {
        rhizome_core::validate::realization_candidates(
            &self.inner,
            rhizome_core::ConnectionId(index),
        )
        .into_iter()
        .map(|candidate| RealizationCandidateJS {
            connection: candidate.connection.0,
            fit: candidate.fit,
        })
        .collect()
    }

    /// What `view`, one of those from [`parse_views`], shows of the model.
    ///
    /// # Errors
    /// Returns an error if `view` is not a view definition.
    #[wasm_bindgen(unchecked_return_type = "Scene")]
    pub fn view_scene(&self, view: JsValue) -> Result<JsValue, JsError> {
        to_js(&Scene::of_view(&self.inner, &view_from(view)?))
    }

    /// Every connection in the system of `view`, with how the view shows it.
    ///
    /// # Errors
    /// Returns an error if `view` is not a view definition.
    #[wasm_bindgen(unchecked_return_type = "ViewConnection[]")]
    pub fn view_connections(&self, view: JsValue) -> Result<JsValue, JsError> {
        to_js(&ViewScope::new(&self.inner, &view_from(view)?).connections())
    }

    /// What realizes the connection at `index` in [`ModelJS::connections`],
    /// layer by layer.
    ///
    /// # Errors
    /// Returns an error if the model has no such connection.
    #[wasm_bindgen(unchecked_return_type = "Breakdown")]
    pub fn breakdown(&self, index: usize) -> Result<JsValue, JsError> {
        to_js(&self.breakdown_of(index)?)
    }

    /// The first `layers` layers of a breakdown, as a page with room for
    /// `width` by `height` pixels shows them. `selected` is the index of one of
    /// the hops of [`ModelJS::breakdown`].
    ///
    /// # Errors
    /// Returns an error if the model has no such connection, or the breakdown no
    /// such hop.
    #[wasm_bindgen(unchecked_return_type = "BreakdownSheet")]
    pub fn breakdown_sheet(
        &self,
        index: usize,
        selected: usize,
        layers: usize,
        width: f64,
        height: f64,
    ) -> Result<JsValue, JsError> {
        let sheet = self
            .breakdown_of(index)?
            .sheet(selected, layers, Area { width, height })
            .ok_or_else(|| JsError::new("no such hop"))?;
        to_js(&sheet)
    }

    fn breakdown_of(&self, connection: usize) -> Result<Breakdown<'_>, JsError> {
        Breakdown::new(&self.inner, ConnectionId(connection))
            .ok_or_else(|| JsError::new("no such connection"))
    }

    /// Returns all top-level protocols as typed wrappers.
    #[must_use]
    pub fn protocols(&self) -> Vec<ProtocolJS> {
        self.inner.protocols.iter().map(ProtocolJS::from).collect()
    }

    /// Returns all ports as typed wrappers.
    #[must_use]
    pub fn ports(&self) -> Vec<PortJS> {
        self.inner.ports.iter().map(PortJS::from).collect()
    }

    /// Returns the component with the given label, or `undefined` if not found.
    #[must_use]
    pub fn component_by_name(&self, name: &str) -> Option<ComponentJS> {
        self.inner
            .components
            .iter()
            .find(|c| c.label == name)
            .map(ComponentJS::from)
    }

    /// Returns the component with the given id, or `undefined` if not found.
    #[must_use]
    pub fn component_by_id(&self, id: usize) -> Option<ComponentJS> {
        self.inner.components.get(id).map(ComponentJS::from)
    }

    /// Computes and returns the completion score report.
    #[must_use]
    pub fn score(&self) -> ScoreReportJS {
        ScoreReportJS::from(&rhizome_core::score(&self.inner))
    }

    /// Serializes the model into a canonical HCL string.
    #[must_use]
    pub fn to_hcl(&self) -> String {
        rhizome_core::serialize_model(&self.inner)
    }

    /// Creates a `ModelJS` from a JSON string representation of `Model`.
    ///
    /// # Errors
    ///
    /// Returns a `JsError` if the JSON does not match the `Model` schema.
    pub fn from_json(json: &str) -> Result<Self, JsError> {
        let model: rhizome_core::Model = serde_json::from_str(json)
            .map_err(|e| JsError::new(&format!("invalid model JSON: {e}")))?;
        Ok(Self { inner: model })
    }

    /// Exports the model to a JSON string.
    ///
    /// # Errors
    ///
    /// Returns a `JsError` if serialization fails.
    pub fn to_json(&self) -> Result<String, JsError> {
        serde_json::to_string(&self.inner)
            .map_err(|e| JsError::new(&format!("failed to serialize model to JSON: {e}")))
    }

    /// Creates a `ModelJS` directly from a JS object matching the `Model` schema.
    ///
    /// # Errors
    ///
    /// Returns a `JsError` if the JS object does not match the `Model` schema.
    pub fn from_js(val: JsValue) -> Result<Self, JsError> {
        let model: rhizome_core::Model =
            serde_wasm_bindgen::from_value(val).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(Self { inner: model })
    }

    /// Exports the model as a plain JS object.
    ///
    /// # Errors
    ///
    /// Returns a `JsError` if serialization fails.
    pub fn to_js(&self) -> Result<JsValue, JsError> {
        serde_wasm_bindgen::to_value(&self.inner).map_err(|e| JsError::new(&e.to_string()))
    }
}

/// Where everything in `scene` goes on the canvas. For its notes, see
/// [`note_lines`].
///
/// # Errors
/// Returns an error if `scene` is not a scene.
#[wasm_bindgen(unchecked_return_type = "Drawing")]
pub fn draw_scene(
    #[wasm_bindgen(unchecked_param_type = "Scene")] scene: &JsValue,
) -> Result<JsValue, JsError> {
    to_js(&Drawing::of(&from_js::<Scene>(scene)?))
}

/// The Markdown of a note as lines of text, each of them with its look.
///
/// # Errors
/// Returns an error if serialization fails.
#[wasm_bindgen(unchecked_return_type = "NoteLine[]")]
pub fn note_lines(text: &str) -> Result<JsValue, JsError> {
    to_js(&notes::lines(text))
}

/// The area that the note `text` covers whose first line starts at (`x`, `y`).
///
/// # Errors
/// Returns an error if serialization fails.
#[wasm_bindgen(unchecked_return_type = "SceneRect")]
pub fn note_bounds(text: &str, x: f64, y: f64, scale: f64) -> Result<JsValue, JsError> {
    to_js(&notes::bounds(&notes::lines(text), x, y, scale))
}

/// The line that follows the pointer while someone draws a connection, as an
/// SVG path.
#[wasm_bindgen]
#[must_use]
pub fn draft_path(from_x: f64, from_y: f64, to_x: f64, to_y: f64) -> String {
    let from = Point {
        x: from_x,
        y: from_y,
    };
    rhizome_render::geometry::draft_path(from, Point { x: to_x, y: to_y })
}

fn view_from(view: JsValue) -> Result<ViewDefinition, JsError> {
    serde_wasm_bindgen::from_value(view).map_err(|e| JsError::new(&e.to_string()))
}

/// `value` for JavaScript, by way of JSON: for lists of many small objects that
/// is faster than setting every field from here.
fn to_js(value: &impl Serialize) -> Result<JsValue, JsError> {
    js_sys::JSON::parse(&serde_json::to_string(value)?)
        .map_err(|_| JsError::new("a value has no JSON"))
}

/// `value` from JavaScript, by way of JSON too.
fn from_js<T: DeserializeOwned>(value: &JsValue) -> Result<T, JsError> {
    let json = js_sys::JSON::stringify(value).ok();
    let json = json.and_then(|json| json.as_string()).unwrap_or_default();
    Ok(serde_json::from_str(&json)?)
}

// ── Serialization functions ───────────────────────────────────────────────────

/// Serializes a resolved model to canonical HCL.
#[wasm_bindgen]
#[must_use]
pub fn serialize_model(model: &ModelJS) -> String {
    model.to_hcl()
}

// ── Model mutations ───────────────────────────────────────────────────────────

/// Result of applying one [`rhizome_core::ModelOp`] to a primary file.
/// Refusals (parse errors, guard failures, resolve errors) are reported
/// inside the object (`applied: false` plus `diagnostics`), never thrown.
#[derive(Serialize)]
struct ApplyOpResultJS {
    applied: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    hcl: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    actions: Vec<rhizome_core::LoggedAction>,
    diagnostics: Vec<rhizome_core::Diagnostic>,
    /// What a rename changed outside the model file (`rename_*` only).
    renames: Vec<rhizome_core::RenameEffect>,
}

/// Applies one declarative model mutation to a primary file and returns
/// canonical HCL plus logged actions.
///
/// # Errors
///
/// Returns a `JsError` when the op JSON or the result fails to serialize.
#[wasm_bindgen]
pub fn apply_model_op(filename: &str, content: &str, op: JsValue) -> Result<JsValue, JsError> {
    let op: rhizome_core::ModelOp =
        serde_wasm_bindgen::from_value(op).map_err(|e| JsError::new(&e.to_string()))?;
    let outcome = match rhizome_core::mutate_to_hcl(filename, content, &op) {
        Ok(result) => ApplyOpResultJS {
            applied: result.applied,
            hcl: result.hcl,
            path: result.path,
            actions: result.actions,
            diagnostics: result.warnings,
            renames: result.renames,
        },
        Err(diagnostics) => ApplyOpResultJS {
            applied: false,
            hcl: None,
            path: None,
            actions: Vec::new(),
            diagnostics,
            renames: Vec::new(),
        },
    };
    serde_wasm_bindgen::to_value(&outcome).map_err(|e| JsError::new(&e.to_string()))
}

/// What Flow steps can no longer address once `op` is applied to the model
/// file `content`: a delete dialog lists the steps naming any of these.
/// Empty when the op is refused.
///
/// # Errors
///
/// Returns a `JsError` when the op does not deserialize.
#[wasm_bindgen]
pub fn removed_flow_targets(content: &str, op: JsValue) -> Result<JsValue, JsError> {
    let op: rhizome_core::ModelOp =
        serde_wasm_bindgen::from_value(op).map_err(|e| JsError::new(&e.to_string()))?;
    let targets = rhizome_core::mutate_to_hcl(rhizome_core::PROJECT_MARKER, content, &op)
        .ok()
        .and_then(|result| result.hcl)
        .map(|after| rhizome_core::removed_flow_targets_between(content, &after))
        .unwrap_or_default();
    serde_wasm_bindgen::to_value(&targets).map_err(|e| JsError::new(&e.to_string()))
}

/// Carries the effects of a rename or a move to the view and Flow files.
///
/// `files` are `{ filename, content }` objects and `renames` the `renames`
/// from [`apply_model_op`]. Returns `{ rewritten, skipped }`, see
/// [`rhizome_core::follow_renames`].
///
/// # Errors
///
/// Returns a `JsError` when the files or renames do not deserialize.
#[wasm_bindgen]
pub fn follow_renames(files: JsValue, renames: JsValue) -> Result<JsValue, JsError> {
    let files: Vec<rhizome_core::Source> =
        serde_wasm_bindgen::from_value(files).map_err(|e| JsError::new(&e.to_string()))?;
    let renames: Vec<rhizome_core::RenameEffect> =
        serde_wasm_bindgen::from_value(renames).map_err(|e| JsError::new(&e.to_string()))?;
    let followed = rhizome_core::follow_renames(
        files
            .iter()
            .map(|file| (file.filename.as_str(), file.content.as_str())),
        &renames,
    );
    serde_wasm_bindgen::to_value(&followed).map_err(|e| JsError::new(&e.to_string()))
}

/// Points every step of one Flow file that opens view `from` at view `to`.
///
/// The file keeps its comments and layout. Returns `undefined` when no step
/// opens `from`.
///
/// # Errors
///
/// Returns a `JsError` when the Flow HCL does not parse.
#[wasm_bindgen]
pub fn rename_view_in_flows(hcl: &str, from: &str, to: &str) -> Result<Option<String>, JsError> {
    rhizome_core::rename_view_in_flows(hcl, from, to)
        .map_err(|e| JsError::new(&format!("failed to parse flows HCL: {e}")))
}

/// The steps of the Flow file `flows/<label>.hcl` that open or highlight any
/// of `targets`.
///
/// Targets are `{ kind: "view" | "component" | "connection", name }`; the
/// steps come back as [`rhizome_core::FlowStepUse`] objects in reading order.
///
/// # Errors
///
/// Returns a `JsError` when the targets do not deserialize or the Flow HCL
/// does not parse.
#[wasm_bindgen]
pub fn flow_steps_using(hcl: &str, label: &str, targets: JsValue) -> Result<JsValue, JsError> {
    let targets: Vec<rhizome_core::FlowTarget> =
        serde_wasm_bindgen::from_value(targets).map_err(|e| JsError::new(&e.to_string()))?;
    let uses = rhizome_core::flow_steps_using(hcl, label, &targets)
        .map_err(|e| JsError::new(&format!("failed to parse flows HCL: {e}")))?;
    serde_wasm_bindgen::to_value(&uses).map_err(|e| JsError::new(&e.to_string()))
}

/// Serializes an array of [`rhizome_core::ViewDefinition`] JS objects into canonical HCL for a view file (`views/<label>.hcl`).
///
/// # Errors
///
/// Returns a `JsError` if the JS value does not match the `ViewDefinition` schema.
#[wasm_bindgen]
pub fn serialize_views(views: JsValue) -> Result<String, JsError> {
    let views: Vec<rhizome_core::ViewDefinition> =
        serde_wasm_bindgen::from_value(views).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(rhizome_core::serialize_views(&views))
}

/// Parses an HCL string representing a view file (`views/<label>.hcl`) into an array of [`rhizome_core::ViewDefinition`] JS objects.
///
/// # Errors
///
/// Returns a `JsError` if the HCL is invalid or serialization fails.
#[wasm_bindgen]
pub fn parse_views(hcl: &str) -> Result<JsValue, JsError> {
    let views = rhizome_core::parse_views(hcl)
        .map_err(|e| JsError::new(&format!("failed to parse views HCL: {e}")))?;
    serde_wasm_bindgen::to_value(&views).map_err(|e| JsError::new(&e.to_string()))
}

/// Canonical text of one Flow file (`flows/<id>.hcl`).
///
/// Takes a [`rhizome_core::FlowDefinition`] JS object. Steps keep their order,
/// Markdown keeps its text and defaults are skipped. The Flow editor writes
/// every edit through it.
///
/// # Errors
///
/// Returns a `JsError` if the JS value does not match the `FlowDefinition` schema.
#[wasm_bindgen]
pub fn format_flow(flow: JsValue) -> Result<String, JsError> {
    let flow: rhizome_core::FlowDefinition =
        serde_wasm_bindgen::from_value(flow).map_err(|e| JsError::new(&e.to_string()))?;
    Ok(rhizome_core::format_flow(&flow))
}

/// Parses an HCL string representing the Flow file `flows/<label>.hcl` into a
/// [`rhizome_core::FlowDefinition`] JS object. The file name is the Flow's id,
/// so the caller passes it as `label`.
///
/// # Errors
///
/// Returns a `JsError` if the HCL is invalid, is not exactly one unlabeled
/// `flow` block, or serialization fails.
#[wasm_bindgen]
pub fn parse_flow(hcl: &str, label: &str) -> Result<JsValue, JsError> {
    let flow = rhizome_core::parse_flow(hcl, label)
        .map_err(|e| JsError::new(&format!("failed to parse flows HCL: {e}")))?;
    serde_wasm_bindgen::to_value(&flow).map_err(|e| JsError::new(&e.to_string()))
}

// ── Scripts ───────────────────────────────────────────────────────────────────

/// Runs a script of a project and returns its [`rhizome_core::ScriptRun`].
///
/// `name` is what the project is called unless its `project` block gives it one,
/// `sources` a JS array of `{ filename, content }`, `path` the script
/// (`scripts/<name>.js`). Blocks until the script ends, so call it from a
/// worker, which can also be terminated when it takes too long.
///
/// This may throw a `RangeError` when the script uses up the browser's own
/// stack before it reaches the engine's limit. The module must not be used
/// after that.
///
/// # Errors
///
/// Returns a `JsError` when `sources` does not deserialize. What goes wrong in
/// the script is part of the result.
#[wasm_bindgen]
pub fn run_script(name: &str, sources: JsValue, path: &str) -> Result<JsValue, JsError> {
    let sources = script_sources(sources)?;
    script_run(&rhizome_core::run_script(name, &sources, path))
}

/// Runs the validator `path` (`scripts/validators/<name>.js`) like [`run_script`].
/// Its run only has what [`validator_warnings`] needs, which is far less than a
/// validator can report.
///
/// # Errors
///
/// As for [`run_script`].
#[wasm_bindgen]
pub fn run_validator(name: &str, sources: JsValue, path: &str) -> Result<JsValue, JsError> {
    let sources = script_sources(sources)?;
    script_run(&rhizome_core::run_validator(name, &sources, path))
}

fn script_sources(sources: JsValue) -> Result<Vec<rhizome_core::Source>, JsError> {
    serde_wasm_bindgen::from_value(sources).map_err(|e| JsError::new(&e.to_string()))
}

fn script_run(run: &rhizome_core::ScriptRun) -> Result<JsValue, JsError> {
    // As in JSON: null where there is nothing, not undefined.
    run.serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(|e| JsError::new(&e.to_string()))
}

/// The problems of `run`, a [`rhizome_core::ScriptRun`] of the validator
/// `path` (`scripts/validators/<name>.js`), as compiler warnings.
///
/// # Errors
///
/// Returns a `JsError` when `run` does not deserialize.
#[wasm_bindgen]
pub fn validator_warnings(path: &str, run: JsValue) -> Result<Vec<DiagnosticJS>, JsError> {
    let run = serde_wasm_bindgen::from_value(run).map_err(|e| JsError::new(&e.to_string()))?;
    let warnings = rhizome_core::validator_warnings(path, &run);
    Ok(warnings.iter().map(DiagnosticJS::from).collect())
}

/// The compiler warning for the validators `paths` that did not run: one, or
/// none without any.
#[wasm_bindgen]
#[must_use]
pub fn skipped_validators(paths: Vec<String>) -> Vec<DiagnosticJS> {
    let warning = rhizome_core::skipped_validators(paths.into_iter());
    warning.iter().map(DiagnosticJS::from).collect()
}

/// The TypeScript declarations of what a script can use, for an editor to
/// complete and check scripts with.
#[wasm_bindgen]
#[must_use]
pub fn script_api_types() -> String {
    rhizome_core::SCRIPT_API_TYPES.to_owned()
}

// ── Example projects ──────────────────────────────────────────────────────────

/// A source file in an embedded example project.
#[derive(Serialize, Deserialize, Clone)]
pub struct ExampleFileJS {
    pub path: String,
    pub content: String,
}

/// An embedded example project available for scaffolding.
#[derive(Serialize, Deserialize, Clone)]
pub struct ExampleProjectJS {
    pub id: String,
    pub name: String,
    pub description: String,
    pub files: Vec<ExampleFileJS>,
}

/// Returns all embedded example systems from `examples/` as a JS array of
/// `{ id: string, name: string, description: string, files: [{ path: string, content: string }] }`.
///
/// # Errors
///
/// Returns a `JsError` if serialization fails.
#[wasm_bindgen]
pub fn get_example_projects() -> Result<JsValue, JsError> {
    let list: Vec<ExampleProjectJS> = rhizome_core::example_projects()
        .iter()
        .map(|p| ExampleProjectJS {
            id: p.id.to_string(),
            name: p.name.to_string(),
            description: p.description.to_string(),
            files: p
                .files
                .iter()
                .map(|f| ExampleFileJS {
                    path: f.path.to_string(),
                    content: f.content.to_string(),
                })
                .collect(),
        })
        .collect();
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsError::new(&e.to_string()))
}

/// The seed layout of a brand-new empty project.
#[derive(Serialize, Deserialize, Clone)]
pub struct EmptyProjectJS {
    /// Project-relative path of the seeded model file.
    pub main_file: String,
    /// Content of the seeded model file.
    pub main_content: String,
    /// Project-relative directories seeded (empty) alongside the model file.
    pub dirs: Vec<String>,
}

/// Returns the seed layout of a brand-new empty project as
/// `{ main_file: string, main_content: string, dirs: string[] }`.
///
/// # Errors
///
/// Returns a `JsError` if serialization fails.
#[wasm_bindgen]
pub fn get_empty_project() -> Result<JsValue, JsError> {
    let seed = EmptyProjectJS {
        main_file: rhizome_core::empty_project::EMPTY_PROJECT_MAIN_FILE.to_owned(),
        main_content: rhizome_core::empty_project::EMPTY_PROJECT_HCL.to_owned(),
        dirs: rhizome_core::empty_project::EMPTY_PROJECT_DIRS
            .iter()
            .map(|d| (*d).to_owned())
            .collect(),
    };
    serde_wasm_bindgen::to_value(&seed).map_err(|e| JsError::new(&e.to_string()))
}

// ── CompileResultJS ───────────────────────────────────────────────────────────

/// A compiled result exposed as a JS class with callable Rust methods.
///
/// Construct with [`CompileResultJS::compile`] (or
/// [`CompileResultJS::compile_with_warning_level`] to gate warnings), then
/// inspect diagnostics and optionally access the model via
/// [`CompileResultJS::model`].
///
/// ```js
/// const result = CompileResultJS.compile(sources);
/// const diags = result.diagnostics();
/// const model = result.model();   // ModelJS | undefined
/// if (model) {
///     const comps = model.components();
///     const score = model.score();
/// }
/// ```
#[wasm_bindgen]
pub struct CompileResultJS {
    diagnostics: Vec<rhizome_core::Diagnostic>,
    model: Option<rhizome_core::Model>,
}

#[wasm_bindgen]
impl CompileResultJS {
    /// Compile one or more HCL sources and return a [`CompileResultJS`].
    ///
    /// # Arguments
    /// * `sources` – a JS array of `{ filename: string, content: string }` objects.
    ///
    /// # Errors
    /// Returns a [`JsError`] if `sources` cannot be deserialised.
    pub fn compile(sources: JsValue) -> Result<Self, JsError> {
        let sources: Vec<rhizome_core::Source> =
            serde_wasm_bindgen::from_value(sources).map_err(|e| JsError::new(&e.to_string()))?;
        let result = rhizome_core::compile(&sources);
        Ok(Self {
            diagnostics: result.diagnostics,
            model: result.model,
        })
    }

    /// Compile one or more HCL sources at an explicit warning level.
    ///
    /// # Arguments
    /// * `sources` – a JS array of `{ filename: string, content: string }` objects.
    /// * `warning_level` – `"business"`, `"architectural"` or `"component"`
    ///   (case-insensitive, surrounding whitespace ignored). `undefined`/`null`
    ///   selects the default level (`"component"`), which reports every warning.
    ///
    /// The level gates *warnings* only: errors are always reported, so a model
    /// that compiles at one level compiles at all of them.
    ///
    /// # Errors
    /// Returns a [`JsError`] if `sources` cannot be deserialised or
    /// `warning_level` does not name a known level.
    pub fn compile_with_warning_level(
        sources: JsValue,
        warning_level: Option<String>,
    ) -> Result<Self, JsError> {
        let sources: Vec<rhizome_core::Source> =
            serde_wasm_bindgen::from_value(sources).map_err(|e| JsError::new(&e.to_string()))?;
        let level = match warning_level {
            Some(level) => level
                .parse::<rhizome_core::WarningLevel>()
                .map_err(|e| JsError::new(&e.to_string()))?,
            None => rhizome_core::WarningLevel::default(),
        };
        let result = rhizome_core::compile_with_warning_level(&sources, level);
        Ok(Self {
            diagnostics: result.diagnostics,
            model: result.model,
        })
    }

    /// Returns all diagnostics (errors and warnings) as typed wrappers.
    pub fn diagnostics(&self) -> Vec<DiagnosticJS> {
        self.diagnostics.iter().map(DiagnosticJS::from).collect()
    }

    /// Returns the number of error-level diagnostics.
    #[must_use]
    pub fn error_count(&self) -> usize {
        self.diagnostics.iter().filter(|d| d.is_error()).count()
    }

    /// Returns the number of warning-level diagnostics.
    #[must_use]
    pub fn warning_count(&self) -> usize {
        self.diagnostics.iter().filter(|d| !d.is_error()).count()
    }

    /// Returns the resolved model, or `undefined` if there were hard errors.
    ///
    /// Clones the model on each call; cache the result in JS if calling repeatedly.
    #[must_use]
    pub fn model(&self) -> Option<ModelJS> {
        self.model.as_ref().map(|m| ModelJS { inner: m.clone() })
    }
}
