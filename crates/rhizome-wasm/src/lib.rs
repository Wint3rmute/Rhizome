//! `rhizome-wasm` — WebAssembly bindings for `rhizome-core`.

#![deny(clippy::all)]

use rhizome_core::{ConnectionId, ViewDefinition, ViewScope};
use rhizome_render::breakdown::{Area, Breakdown, Finding};
use rhizome_render::geometry::Point;
use rhizome_render::scene::Draft;
use rhizome_render::{Drawing, NoteDrawing, Scene};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tsify::Tsify;
use wasm_bindgen::prelude::*;

/// Source excerpts for the connection inspector, keyed by declaration line.
///
/// # Errors
/// Returns an error if serialization fails.
#[wasm_bindgen]
pub fn declaration_blocks(text: &str) -> Result<JsValue, JsError> {
    Ok(serde_wasm_bindgen::to_value(
        &rhizome_core::parse::declaration_blocks(text),
    )?)
}

// ── DiagnosticJS ──────────────────────────────────────────────────────────────

/// What [`ModelJS::breakdown_checks`] reads of a [`DiagnosticJS`].
#[derive(Deserialize)]
struct DiagnosticIn {
    code: String,
    message: String,
    file: Option<String>,
    line: Option<u32>,
}

/// A single diagnostic (error or warning) exposed to JavaScript.
#[derive(Serialize, Tsify)]
pub struct DiagnosticJS {
    /// Index into `components()`, `ports()` or `connections()` of the same model.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(
        optional,
        type = "{ component: number } | { port: number } | { connection: number }"
    )]
    pub target: Option<rhizome_core::diagnostics::DiagnosticTarget>,
    /// Short code string, e.g. `"E001"` or `"W003"`.
    pub code: String,
    /// Human-readable diagnostic message.
    pub message: String,
    /// Severity level as a string (`"Error"`, `"Warning"`, `"Note"`, `"Help"`).
    pub level: String,
    /// Project-relative path of the file the diagnostic points at, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub file: Option<String>,
    /// 1-based line of the block the diagnostic is about, if known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub line: Option<u32>,
    /// 1-based line an editor should mark the diagnostic on: `line`, or the
    /// top of the file when it has none.
    #[serde(rename = "anchorLine")]
    pub anchor_line: u32,
    /// Markdown hover body: code, message, then the full reference doc.
    pub hover: String,
    /// Full Markdown reference for the diagnostic's code (the
    /// `SPEC/diagnostics/*.md` document it was generated from).
    pub doc: String,
}

impl From<&rhizome_core::Diagnostic> for DiagnosticJS {
    fn from(d: &rhizome_core::Diagnostic) -> Self {
        Self {
            target: d.target,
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
#[derive(Serialize, Tsify)]
pub struct CategoryScoreJS {
    /// Number of entities that scored 1.0 ("fully complete").
    pub complete: usize,
    /// Number of entities that scored 0.5 ("partial").
    pub partial: usize,
    /// Number of entities that scored 0.0 ("incomplete").
    pub incomplete: usize,
    /// Aggregate percentage (0–100).
    pub percentage: f64,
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
#[derive(Serialize, Tsify)]
pub struct ScoreReportJS {
    /// Project name.
    pub project_name: String,
    /// Overall aggregate percentage (0–100).
    pub overall_percentage: f64,
    /// Component scoring breakdown.
    pub components: CategoryScoreJS,
    /// Port scoring breakdown.
    pub ports: CategoryScoreJS,
    /// Connection scoring breakdown.
    pub connections: CategoryScoreJS,
    /// Message scoring breakdown.
    pub messages: CategoryScoreJS,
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

// ── ConnectionJS ───────────────────────────────────────────────────────────────

/// Address of one connection (`scope_path` + `label`), as used by
/// `update_connection` and `realized_by`. See [`rhizome_core::ConnectionRef`]
/// for how `scope_path` is built.
#[derive(Serialize, Tsify)]
pub struct ConnectionRefJS {
    /// Container path of the connection (system, instance path or definition).
    pub scope_path: String,
    /// Connection label.
    pub label: String,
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
#[derive(Serialize, Tsify)]
pub struct RealizationCandidateJS {
    /// Index of the connection in [`ModelJS::connections`].
    pub connection: usize,
    /// How it fits in the list: `completes_route`, `continues_route`,
    /// `elsewhere` or `cannot_carry`.
    pub fit: &'static str,
}

/// A connection exposed to JavaScript, with the model context the inspector
/// needs: its address, its derived protocol, what realizes it, and whether
/// its realization chain is complete.
#[derive(Serialize, Tsify)]
pub struct ConnectionJS {
    /// Connection label.
    pub label: String,
    /// Address of this connection, usable as `update_connection` target and
    /// as a `realized_by` entry.
    pub scope_path: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Abstraction level.
    pub level: i32,
    /// Label of the source endpoint's port, when the endpoint names one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub from_port: Option<String>,
    /// Label of the target endpoint's port, when the endpoint names one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub to_port: Option<String>,
    /// Label of the protocol this connection travels over, derived from its
    /// endpoint ports. `None` when the endpoint ports share no defined
    /// protocol, use mismatched protocols, or name an undefined protocol.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub protocol: Option<String>,
    /// Connections that realize this one.
    pub realized_by: Vec<ConnectionRefJS>,
    /// Whether this connection's realization chain is complete (see W019).
    pub complete: bool,
    /// Root cause of an incomplete chain, when there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub blocking: Option<ConnectionRefJS>,
    pub from: usize,
    pub to: usize,
    /// Whether this connection is a delegation edge (exactly one `./port`
    /// self endpoint): it draws with a flow-direction arrowhead and only
    /// when both ends are directly placed (see SPEC/view-rendering.md §6.9).
    pub is_delegation: bool,
    /// Project-relative path of the file the connection is declared in, if known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub file: Option<String>,
    /// 1-based line of the connection's block, if known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub line: Option<u32>,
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

// ── PortJS ───────────────────────────────────────────────────────────────────

/// A port exposed to JavaScript.
#[derive(Serialize, Tsify)]
pub struct PortJS {
    /// Port label.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Referenced protocol name.
    pub protocol: String,
    /// Port role.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub role: Option<String>,
    /// Whether this port is an external boundary interface.
    pub external: bool,
    /// Whether this port is required when instantiated in a system.
    pub required: bool,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Index of the owning component in `model.components()`.
    pub owner_component_index: usize,
    /// Project-relative path of the file the port is declared in, if known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub file: Option<String>,
    /// 1-based line of the port's block, if known.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub line: Option<u32>,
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
#[derive(Serialize, Tsify)]
pub struct ProtocolJS {
    /// One-based line of the protocol in main.hcl.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub line: Option<u32>,
    /// Protocol label.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Permitted port roles.
    pub roles: Vec<String>,
    /// Whether the protocol needs no further realization.
    pub leaf: bool,
    /// Labels of the protocols this one can carry, as declared.
    pub encapsulates: Vec<String>,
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
#[derive(Serialize, Tsify)]
pub struct SystemJS {
    /// Globally-unique system identifier.
    pub label: String,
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
#[derive(Serialize, Tsify)]
pub struct ComponentJS {
    /// Unique label within its parent scope.
    pub label: String,
    /// Full official name, expanding abbreviations.
    pub full_name: String,
    /// Optional Lucide icon name.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub icon: Option<String>,
    /// Filtering tags.
    pub tags: Vec<String>,
    /// Abstraction level.
    pub level: i32,
    /// Whether the component is atomic (no further decomposition).
    pub leaf: bool,
    /// Optional model color: one of `blue`, `teal`, `green`, `amber`, `red`, `violet`, `magenta`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub color: Option<String>,
    /// Optional border style (solid, dashed, dotted).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub border: Option<String>,
    /// Optional single-word font style (bold, italic).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub font: Option<String>,
    /// The top-level definition this component was instantiated from via
    /// `source = "..."`, if any (`undefined` for definitions / inline comps).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub source: Option<String>,
    /// Arena index into `model.components()` for the parent component, or `undefined` if the parent is a system.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub parent_component_index: Option<usize>,
    /// Arena index into `model.systems()` for the parent system, or `undefined` if the parent is a component.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[tsify(optional)]
    pub parent_system_index: Option<usize>,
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

    /// Returns all top-level systems as typed wrappers.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "SystemJS[]")]
    pub fn systems(&self) -> Result<JsValue, JsError> {
        let all: Vec<SystemJS> = self.inner.systems.iter().map(SystemJS::from).collect();
        to_js(&all)
    }

    /// Returns all components as typed wrappers.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "ComponentJS[]")]
    pub fn components(&self) -> Result<JsValue, JsError> {
        let all: Vec<ComponentJS> = self
            .inner
            .components
            .iter()
            .map(ComponentJS::from)
            .collect();
        to_js(&all)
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
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "ConnectionJS[]")]
    pub fn connections(&self) -> Result<JsValue, JsError> {
        let completeness = rhizome_core::validate::connection_completeness(&self.inner);
        let all: Vec<ConnectionJS> = self
            .inner
            .connections
            .iter()
            .enumerate()
            .zip(&completeness)
            .map(|((index, conn), state)| {
                ConnectionJS::new(&self.inner, rhizome_core::ConnectionId(index), conn, state)
            })
            .collect();
        to_js(&all)
    }

    /// The connections that can be added to the `realized_by` list of the
    /// connection at `index` in [`ModelJS::connections`], best fit first. The
    /// compiler accepts every one of them.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "RealizationCandidateJS[]")]
    pub fn realization_candidates(&self, index: usize) -> Result<JsValue, JsError> {
        let all: Vec<RealizationCandidateJS> = rhizome_core::validate::realization_candidates(
            &self.inner,
            rhizome_core::ConnectionId(index),
        )
        .into_iter()
        .map(|candidate| RealizationCandidateJS {
            connection: candidate.connection.0,
            fit: candidate.fit.as_str(),
        })
        .collect();
        to_js(&all)
    }

    /// What `view`, one of those from [`parse_views`], shows of the model.
    ///
    /// # Errors
    /// Returns an error if `view` is not a view definition.
    #[wasm_bindgen(unchecked_return_type = "Scene")]
    pub fn view_scene(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ViewDefinition")] view: JsValue,
    ) -> Result<JsValue, JsError> {
        to_js(&Scene::of_view(&self.inner, &view_from(view)?))
    }

    /// Every connection in the system of `view`, with how the view shows it.
    ///
    /// # Errors
    /// Returns an error if `view` is not a view definition.
    #[wasm_bindgen(unchecked_return_type = "ViewConnection[]")]
    pub fn view_connections(
        &self,
        #[wasm_bindgen(unchecked_param_type = "ViewDefinition")] view: JsValue,
    ) -> Result<JsValue, JsError> {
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

    /// The `diagnostics` that concern the connections in the breakdown of the
    /// connection at `index`, each with the hop it is about.
    ///
    /// # Errors
    /// Returns an error if the model has no such connection, or `diagnostics`
    /// are no diagnostics.
    #[wasm_bindgen(unchecked_return_type = "BreakdownCheck[]")]
    pub fn breakdown_checks(
        &self,
        index: usize,
        #[wasm_bindgen(unchecked_param_type = "DiagnosticJS[]")] diagnostics: &JsValue,
    ) -> Result<JsValue, JsError> {
        let diagnostics: Vec<DiagnosticIn> = from_js(diagnostics)?;
        let findings: Vec<Finding<'_>> = diagnostics
            .iter()
            .map(|d| Finding {
                code: &d.code,
                file: d.file.as_deref(),
                line: d.line,
                message: &d.message,
            })
            .collect();
        to_js(&self.breakdown_of(index)?.checks(&findings))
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
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "ProtocolJS[]")]
    pub fn protocols(&self) -> Result<JsValue, JsError> {
        let all: Vec<ProtocolJS> = self.inner.protocols.iter().map(ProtocolJS::from).collect();
        to_js(&all)
    }

    /// Returns all ports as typed wrappers.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "PortJS[]")]
    pub fn ports(&self) -> Result<JsValue, JsError> {
        let all: Vec<PortJS> = self.inner.ports.iter().map(PortJS::from).collect();
        to_js(&all)
    }

    /// Computes and returns the completion score report.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "ScoreReportJS")]
    pub fn score(&self) -> Result<JsValue, JsError> {
        let value: ScoreReportJS = ScoreReportJS::from(&rhizome_core::score(&self.inner));
        to_js(&value)
    }

    /// Exports the model as a plain JS object.
    ///
    /// # Errors
    ///
    /// Returns a `JsError` if serialization fails.
    #[wasm_bindgen(unchecked_return_type = "Model")]
    pub fn to_js(&self) -> Result<JsValue, JsError> {
        to_js(&self.inner)
    }
}

/// Where everything in `scene` goes on the canvas. For its notes, see
/// [`draw_note`].
///
/// # Errors
/// Returns an error if `scene` is not a scene.
#[wasm_bindgen(unchecked_return_type = "Drawing")]
pub fn draw_scene(
    #[wasm_bindgen(unchecked_param_type = "Scene")] scene: &JsValue,
) -> Result<JsValue, JsError> {
    to_js(&Drawing::of(&from_js::<Scene>(scene)?)?)
}

/// The two boxes and the connection between them that the New Connection
/// dialog shows, with the arrowheads where the canvas will put them.
///
/// # Errors
/// Returns an error if `draft` is not a draft.
#[wasm_bindgen(unchecked_return_type = "Scene")]
pub fn draft_scene(
    #[wasm_bindgen(unchecked_param_type = "Draft")] draft: &JsValue,
) -> Result<JsValue, JsError> {
    to_js(&Scene::of_draft(&from_js::<Draft>(draft)?))
}

/// Everything that is drawn for a note with the Markdown `text`, at scale 1 and
/// from where the note is. It stays the same while the note moves.
///
/// # Errors
/// Returns an error if the built-in fonts cannot be read.
#[wasm_bindgen(unchecked_return_type = "NoteDrawing")]
pub fn draw_note(text: &str) -> Result<JsValue, JsError> {
    to_js(&NoteDrawing::new(text)?)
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
    let op: rhizome_core::ModelOp = serde_wasm_bindgen::from_value(op)?;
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
    Ok(serde_wasm_bindgen::to_value(&outcome)?)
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
    let op: rhizome_core::ModelOp = serde_wasm_bindgen::from_value(op)?;
    let targets = rhizome_core::mutate_to_hcl(rhizome_core::PROJECT_MARKER, content, &op)
        .ok()
        .and_then(|result| result.hcl)
        .map(|after| rhizome_core::removed_flow_targets_between(content, &after))
        .unwrap_or_default();
    Ok(serde_wasm_bindgen::to_value(&targets)?)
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
    let files: Vec<rhizome_core::Source> = serde_wasm_bindgen::from_value(files)?;
    let renames: Vec<rhizome_core::RenameEffect> = serde_wasm_bindgen::from_value(renames)?;
    let followed = rhizome_core::follow_renames(
        files
            .iter()
            .map(|file| (file.filename.as_str(), file.content.as_str())),
        &renames,
    );
    Ok(serde_wasm_bindgen::to_value(&followed)?)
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
    let targets: Vec<rhizome_core::FlowTarget> = serde_wasm_bindgen::from_value(targets)?;
    let uses = rhizome_core::flow_steps_using(hcl, label, &targets)
        .map_err(|e| JsError::new(&format!("failed to parse flows HCL: {e}")))?;
    Ok(serde_wasm_bindgen::to_value(&uses)?)
}

/// Serializes an array of [`rhizome_core::ViewDefinition`] JS objects into canonical HCL for a view file (`views/<label>.hcl`).
///
/// # Errors
///
/// Returns a `JsError` if the JS value does not match the `ViewDefinition` schema.
#[wasm_bindgen]
pub fn serialize_views(
    #[wasm_bindgen(unchecked_param_type = "ViewDefinition[]")] views: JsValue,
) -> Result<String, JsError> {
    let views: Vec<rhizome_core::ViewDefinition> = serde_wasm_bindgen::from_value(views)?;
    Ok(rhizome_core::serialize_views(&views))
}

/// Parses an HCL string representing a view file (`views/<label>.hcl`) into an array of [`rhizome_core::ViewDefinition`] JS objects.
///
/// # Errors
///
/// Returns a `JsError` if the HCL is invalid or serialization fails.
#[wasm_bindgen(unchecked_return_type = "ViewDefinition[]")]
pub fn parse_views(hcl: &str) -> Result<JsValue, JsError> {
    let views = rhizome_core::parse_views(hcl)
        .map_err(|e| JsError::new(&format!("failed to parse views HCL: {e}")))?;
    to_js(&views)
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
    let flow: rhizome_core::FlowDefinition = serde_wasm_bindgen::from_value(flow)?;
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
    Ok(serde_wasm_bindgen::to_value(&flow)?)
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
    Ok(run.serialize(&serde_wasm_bindgen::Serializer::json_compatible())?)
}

/// The problems of `run`, a [`rhizome_core::ScriptRun`] of the validator
/// `path` (`scripts/validators/<name>.js`), as compiler warnings.
///
/// # Errors
///
/// Returns a `JsError` when `run` does not deserialize.
#[wasm_bindgen(unchecked_return_type = "DiagnosticJS[]")]
pub fn validator_warnings(path: &str, run: JsValue) -> Result<JsValue, JsError> {
    let run = serde_wasm_bindgen::from_value(run)?;
    diagnostics_js(&rhizome_core::validator_warnings(path, &run))
}

/// The compiler warning for the validators `paths` that did not run: one, or
/// none without any.
///
/// # Errors
///
/// Returns a `JsError` if serialization fails.
#[wasm_bindgen(unchecked_return_type = "DiagnosticJS[]")]
pub fn skipped_validators(paths: Vec<String>) -> Result<JsValue, JsError> {
    let warning = rhizome_core::skipped_validators(paths.into_iter());
    diagnostics_js(warning.as_slice())
}

fn diagnostics_js(diagnostics: &[rhizome_core::Diagnostic]) -> Result<JsValue, JsError> {
    let all: Vec<DiagnosticJS> = diagnostics.iter().map(DiagnosticJS::from).collect();
    to_js(&all)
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
    Ok(serde_wasm_bindgen::to_value(&list)?)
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
    Ok(serde_wasm_bindgen::to_value(&seed)?)
}

// ── CompileResultJS ───────────────────────────────────────────────────────────

/// A compiled result exposed as a JS class with callable Rust methods.
///
/// Construct with [`CompileResultJS::compile_with_warning_level`], then inspect
/// diagnostics and optionally access the model via [`CompileResultJS::model`].
///
/// ```js
/// const result = CompileResultJS.compile_with_warning_level(sources);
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
        let sources: Vec<rhizome_core::Source> = serde_wasm_bindgen::from_value(sources)?;
        let level = match warning_level {
            Some(level) => level.parse::<rhizome_core::WarningLevel>()?,
            None => rhizome_core::WarningLevel::default(),
        };
        let result = rhizome_core::compile_with_warning_level(&sources, level);
        Ok(Self {
            diagnostics: result.diagnostics,
            model: result.model,
        })
    }

    /// Returns all diagnostics (errors and warnings) as typed wrappers.
    ///
    /// # Errors
    /// Returns an error if they cannot be handed over.
    #[wasm_bindgen(unchecked_return_type = "DiagnosticJS[]")]
    pub fn diagnostics(&self) -> Result<JsValue, JsError> {
        diagnostics_js(&self.diagnostics)
    }

    /// Returns the number of error-level diagnostics.
    #[must_use]
    pub fn error_count(&self) -> usize {
        self.diagnostics.iter().filter(|d| d.is_error()).count()
    }

    /// Returns the resolved model, or `undefined` if there were hard errors.
    ///
    /// Clones the model on each call; cache the result in JS if calling repeatedly.
    #[must_use]
    pub fn model(&self) -> Option<ModelJS> {
        self.model.as_ref().map(|m| ModelJS { inner: m.clone() })
    }
}
