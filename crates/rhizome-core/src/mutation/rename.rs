//! Renames: one engine behind every `rename_*` op.
//!
//! A rename relabels one declaration and rewrites everything that names it,
//! as one atomic op. Each op only says which declaration it addresses (an
//! [`Entity`]); the rest is shared:
//!
//! - **The new label** is checked once for every kind: empty, containing `/`,
//!   or taken in the entity's namespace is refused with `E000`. An unknown
//!   target or an unchanged label is an idle refusal.
//! - **Label references** name a global entity by its label: an instance's
//!   `source` (a definition), a port's `protocol` and a protocol's
//!   `encapsulates` (a protocol). They are found by label.
//! - **Path references** are the segments of `from`, `to` and `realized_by`.
//!   One entity is spelled differently from different scopes (`a/p`,
//!   `outer/a/p`, `/sys/a/p`, `./p`), and every copy of a definition reaches
//!   it again, so they are found by resolving the model before the rename
//!   ([`resolve::path_references`]) and keeping the segments that resolved
//!   to the renamed declaration. Only that segment is rewritten: the rest of
//!   the path keeps its spelling.
//! - **Effects** ([`RenameEffect`]) tell callers what follows outside the
//!   model file: view `node`, `port` and `connection` blocks, view bindings,
//!   view filters' `components` lists and the documentation file. They come
//!   from comparing the model before and after the rename entity by entity,
//!   so no op reports them by hand.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::{
    ApplyOutcome, LoggedAction, ModelOp, MutationError, PortJson, Scope, applied, find_definition,
    find_protocol, find_system, idle, resolve_scope, update_target,
};
use crate::Source;
use crate::flow::refs::{FlowRefKind, suffix_within};
use crate::model::{ComponentKind, ComponentParent, Model};
use crate::parse::{Labeled, RawConnection, RawFile, RawInstance};
use crate::resolve::{self, PathField, PathTarget, RawOwner};
use crate::{parse_views, serialize_views};

#[cfg(test)]
mod tests;

// ── Effects ───────────────────────────────────────────────────────────────────

/// Something outside the model file that a rename changed, for callers to
/// follow: view files key their blocks by labels and paths, and docs are
/// named after the entity they document.
///
/// [`apply_renames_to_views`] applies the view effects to one view file,
/// [`apply_renames_to_flows`] the node and connection-path effects to one
/// Flow file; callers move the documentation file themselves.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RenameEffect {
    /// Views bound to system `from` (`system = "from"`) are bound to `to`.
    System {
        /// The system label before the rename.
        from: String,
        /// The system label after the rename.
        to: String,
    },
    /// View `node` blocks keyed `from` are keyed `to` (a leading `/` stays).
    Node {
        /// The component key before the rename.
        from: String,
        /// The component key after the rename.
        to: String,
    },
    /// `port` blocks named `from` under the node keyed `component` are named
    /// `to`.
    Port {
        /// Component key of the node the port blocks sit under.
        component: String,
        /// The port label before the rename.
        from: String,
        /// The port label after the rename.
        to: String,
    },
    /// `connection` blocks named `from` in the views over `system` are named
    /// `to`.
    Connection {
        /// Label of a system holding a copy of the connection.
        system: String,
        /// The connection label before the rename.
        from: String,
        /// The connection label after the rename.
        to: String,
    },
    /// Entries `from` in the `filter { components = [...] }` list of the views
    /// over `system` follow a component relabeled `to`. When `kept`, other
    /// components of the system are still labeled `from`, so `to` joins the
    /// list instead of replacing it.
    FilterComponent {
        /// Label of the system whose components were relabeled.
        system: String,
        /// The component label before the rename.
        from: String,
        /// The component label after the rename.
        to: String,
        /// Whether `from` still labels a component of `system`.
        kept: bool,
    },
    /// A connection's address as Flow steps write it, `<scope>/<label>` (the
    /// scope is the key of the component, or the label of the system, that
    /// declares it), is `to`. Reported for every copy whose label or scope
    /// changed.
    ConnectionPath {
        /// The connection's address before the rename.
        from: String,
        /// The connection's address after the rename.
        to: String,
    },
    /// A documentation file `<from>.md` under `docs/` (at any depth) becomes
    /// `<to>.md` next to it.
    Doc {
        /// The documented label before the rename.
        from: String,
        /// The documented label after the rename.
        to: String,
    },
}

/// Apply the view effects in `renames` to one view file.
///
/// Bindings go first, then node keys, then the `port` and `connection` blocks
/// under them. A block already under its new name is left alone, as is the
/// one that would collide with it.
///
/// Returns the rewritten canonical HCL, or `None` when nothing in the file
/// changed (so callers write nothing).
///
/// # Errors
///
/// Returns the parse error when `hcl` is not a valid views file.
pub fn apply_renames_to_views(
    hcl: &str,
    renames: &[RenameEffect],
) -> anyhow::Result<Option<String>> {
    if !renames
        .iter()
        .any(|r| !matches!(r, RenameEffect::Doc { .. }))
    {
        return Ok(None);
    }
    let mut views = parse_views(hcl)?;
    let mut changed = false;
    for view in &mut views {
        if let Some(to) = renames.iter().find_map(|r| match r {
            RenameEffect::System { from, to } if *from == view.system => Some(to),
            _ => None,
        }) {
            view.system.clone_from(to);
            changed = true;
        }
        for rename in renames {
            let RenameEffect::FilterComponent {
                system,
                from,
                to,
                kept,
            } = rename
            else {
                continue;
            };
            if *system == view.system && follow_listed(&mut view.filter.components, from, to, *kept)
            {
                changed = true;
            }
        }
        for node in &mut view.nodes {
            let (slash, key) = match node.component.strip_prefix('/') {
                Some(key) => ("/", key),
                None => ("", node.component.as_str()),
            };
            if let Some(to) = renames.iter().find_map(|r| match r {
                RenameEffect::Node { from, to } if from == key => Some(to),
                _ => None,
            }) {
                node.component = format!("{slash}{to}");
                changed = true;
            }
            let key = node.component.trim_start_matches('/').to_owned();
            for rename in renames {
                let RenameEffect::Port {
                    component,
                    from,
                    to,
                } = rename
                else {
                    continue;
                };
                if *component != key || node.ports.iter().any(|p| p.port == *to) {
                    continue;
                }
                for port in node.ports.iter_mut().filter(|p| p.port == *from) {
                    port.port.clone_from(to);
                    changed = true;
                }
            }
        }
        for rename in renames {
            let RenameEffect::Connection { system, from, to } = rename else {
                continue;
            };
            if *system != view.system || view.connections.iter().any(|c| c.connection == *to) {
                continue;
            }
            for block in view
                .connections
                .iter_mut()
                .filter(|c| c.connection == *from)
            {
                block.connection.clone_from(to);
                changed = true;
            }
        }
    }
    Ok(changed.then(|| serialize_views(&views)))
}

/// Apply the effects in `renames` to one Flow file: highlighted instances
/// follow [`RenameEffect::Node`] and highlighted connections follow
/// [`RenameEffect::ConnectionPath`]. A leading `/` stays.
///
/// The file is rewritten in place, so its comments and layout survive: only
/// the names that change are touched. Returns `None` when nothing in the file
/// changed (so callers write nothing).
///
/// # Errors
///
/// Returns the parse error when `hcl` is not valid HCL.
pub fn apply_renames_to_flows(
    hcl: &str,
    renames: &[RenameEffect],
) -> anyhow::Result<Option<String>> {
    if !renames.iter().any(|r| {
        matches!(
            r,
            RenameEffect::Node { .. } | RenameEffect::ConnectionPath { .. }
        )
    }) {
        return Ok(None);
    }
    crate::flow::refs::rewrite_flow_refs(hcl, |kind, name| {
        let (slash, path) = name
            .strip_prefix('/')
            .map_or(("", name), |path| ("/", path));
        let to = renames.iter().find_map(|r| match (kind, r) {
            (FlowRefKind::Instance, RenameEffect::Node { from, to })
            | (FlowRefKind::Connection, RenameEffect::ConnectionPath { from, to })
                if from == path =>
            {
                Some(to)
            }
            _ => None,
        })?;
        Some(format!("{slash}{to}"))
    })
}

/// Follows a relabeled component in a view filter's `components` list: `to`
/// replaces `from`, or joins it when `kept`. A list already naming `to` only
/// loses `from`. Returns whether the list changed.
fn follow_listed(list: &mut Vec<String>, from: &str, to: &str, kept: bool) -> bool {
    if !list.iter().any(|label| label == from) {
        return false;
    }
    let listed = list.iter().any(|label| label == to);
    match (kept, listed) {
        (true, true) => return false,
        (true, false) => list.push(to.to_owned()),
        (false, true) => list.retain(|label| label != from),
        (false, false) => {
            for label in list.iter_mut().filter(|label| *label == from) {
                to.clone_into(label);
            }
        }
    }
    true
}

// ── The engine ────────────────────────────────────────────────────────────────

/// The declaration a rename relabels.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Entity {
    System(String),
    Definition(String),
    Instance { owner: RawOwner, label: String },
    Port { definition: String, label: String },
    Connection { owner: RawOwner, label: String },
    Protocol(String),
}

impl Entity {
    /// The entity's current label.
    fn label(&self) -> &str {
        match self {
            Self::System(label)
            | Self::Definition(label)
            | Self::Protocol(label)
            | Self::Instance { label, .. }
            | Self::Port { label, .. }
            | Self::Connection { label, .. } => label,
        }
    }

    /// How a path segment that names this entity resolves, or `None` for
    /// entities paths never name.
    fn path_target(&self) -> Option<PathTarget> {
        match self {
            Self::System(label) => Some(PathTarget::System(label.clone())),
            Self::Instance { owner, label } => Some(PathTarget::Instance {
                owner: owner.clone(),
                label: label.clone(),
            }),
            Self::Port { definition, label } => Some(PathTarget::Port {
                definition: definition.clone(),
                label: label.clone(),
            }),
            Self::Connection { owner, label } => Some(PathTarget::Connection {
                owner: owner.clone(),
                label: label.clone(),
            }),
            Self::Definition(_) | Self::Protocol(_) => None,
        }
    }
}

/// Apply a `rename_*` op: locate the declaration, check the new label,
/// rewrite every reference, relabel, and report the effects.
pub(super) fn rename(raw: &mut RawFile, op: &ModelOp) -> Result<ApplyOutcome, MutationError> {
    let Some((noun, new_label)) = new_label_of(op) else {
        return Ok(idle());
    };
    if new_label.trim().is_empty() {
        return Err(MutationError::InvalidInput(format!(
            "{noun} name must not be empty"
        )));
    }
    if new_label.contains('/') {
        return Err(MutationError::InvalidInput(format!(
            "{noun} name `{new_label}` must not contain `/`"
        )));
    }
    let Some(entity) = locate(raw, op) else {
        return Ok(idle());
    };
    if entity.label() == new_label {
        return Ok(idle());
    }
    if let Some(message) = taken(raw, &entity, new_label) {
        return Err(MutationError::InvalidInput(message));
    }
    let action = logged_action(op, &entity);

    let before = Snapshot::of(raw);
    // References are found and rewritten while the declaration still has its
    // old label, so their sites can be looked up by it.
    rewrite_paths(raw, &entity, new_label);
    for site in label_sites(raw, &entity) {
        rewrite_label_site(raw, &site, entity.label(), new_label);
    }
    relabel(raw, &entity, new_label);
    let mut renames = before.diff(&Snapshot::of(raw));
    renames.extend(doc_move(raw, &entity, new_label));

    Ok(ApplyOutcome {
        renames,
        ..applied(vec![action])
    })
}

/// The noun naming the renamed kind in messages, and the requested label.
fn new_label_of(op: &ModelOp) -> Option<(&'static str, &str)> {
    match op {
        ModelOp::RenameSystem { new_label, .. } => Some(("system", new_label)),
        ModelOp::RenameComponent { new_label, .. } => Some(("component", new_label)),
        ModelOp::RenameInstance { new_label, .. } => Some(("instance", new_label)),
        ModelOp::RenamePort { new_label, .. } => Some(("port", new_label)),
        ModelOp::RenameConnection { new_label, .. } => Some(("connection", new_label)),
        ModelOp::RenameProtocol { new_label, .. } => Some(("protocol", new_label)),
        _ => None,
    }
}

/// The declaration `op` addresses, or `None` (an idle refusal) when it names
/// nothing.
fn locate(raw: &RawFile, op: &ModelOp) -> Option<Entity> {
    match op {
        ModelOp::RenameSystem { path, .. } => bare(path)
            .filter(|label| find_system(raw, label).is_some())
            .map(|label| Entity::System(label.to_owned())),
        ModelOp::RenameComponent { path, .. } => bare(path)
            .filter(|label| find_definition(raw, label).is_some())
            .map(|label| Entity::Definition(label.to_owned())),
        ModelOp::RenameProtocol { path, .. } => bare(path)
            .filter(|label| find_protocol(raw, label).is_some())
            .map(|label| Entity::Protocol(label.to_owned())),
        ModelOp::RenameInstance { path, .. } => {
            let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
            let (&label, parent) = segments.split_last()?;
            // Bare labels address definitions: `rename_component` renames those.
            if parent.is_empty() {
                return None;
            }
            let owner = owner_of(raw, resolve_scope(raw, &parent.join("/")).ok()?)?;
            instances(raw, &owner)
                .iter()
                .any(|i| i.label == label)
                .then(|| Entity::Instance {
                    owner,
                    label: label.to_owned(),
                })
        }
        ModelOp::RenamePort {
            component, label, ..
        } => {
            let (definition, _) = update_target(raw, component)?;
            let body = raw.components.get(find_definition(raw, &definition)?)?;
            body.inner
                .ports
                .iter()
                .any(|p| p.label == *label)
                .then(|| Entity::Port {
                    definition,
                    label: label.clone(),
                })
        }
        ModelOp::RenameConnection {
            scope_path, label, ..
        } => {
            let owner = owner_of(raw, resolve_scope(raw, scope_path).ok()?)?;
            connections(raw, &owner)
                .iter()
                .any(|c| c.label == *label)
                .then(|| Entity::Connection {
                    owner,
                    label: label.clone(),
                })
        }
        _ => None,
    }
}

/// `path` when it is a bare label (top-level definitions and systems).
fn bare(path: &str) -> Option<&str> {
    (!path.is_empty() && !path.contains('/')).then_some(path)
}

/// Why `new_label` is taken in the entity's namespace, if it is.
fn taken(raw: &RawFile, entity: &Entity, new_label: &str) -> Option<String> {
    let taken = match entity {
        Entity::System(_) => find_system(raw, new_label).is_some(),
        Entity::Definition(_) => find_definition(raw, new_label).is_some(),
        Entity::Instance { owner, .. } => {
            instances(raw, owner).iter().any(|i| i.label == new_label)
        }
        Entity::Port { definition, .. } => find_definition(raw, definition)
            .and_then(|i| raw.components.get(i))
            .is_some_and(|body| body.inner.ports.iter().any(|p| p.label == new_label)),
        // Views key connections by name, so a name is taken anywhere in the
        // model (the New-connection dialog applies the same rule).
        Entity::Connection { .. } => all_connections(raw).any(|c| c.label == new_label),
        Entity::Protocol(_) => find_protocol(raw, new_label).is_some(),
    };
    taken.then(|| match entity {
        Entity::System(_) => format!("a system named `{new_label}` already exists"),
        Entity::Definition(_) => format!("a component named `{new_label}` already exists"),
        Entity::Instance { owner, .. } => format!(
            "`{}` already has an instance named `{new_label}`",
            owner_label(owner)
        ),
        Entity::Port { definition, .. } => {
            format!("component `{definition}` already has a port named `{new_label}`")
        }
        Entity::Connection { .. } => format!("a connection named `{new_label}` already exists"),
        Entity::Protocol(_) => format!("a protocol named `{new_label}` already exists"),
    })
}

/// The action-log entry for an applied rename, in the op's own shape. A port
/// addressed through an instance is logged on its definition.
fn logged_action(op: &ModelOp, entity: &Entity) -> LoggedAction {
    let new_label = new_label_of(op).map_or_else(String::new, |(_, label)| label.to_owned());
    match (op, entity) {
        (ModelOp::RenameInstance { path, .. }, _) => LoggedAction::RenameInstance {
            path: path.clone(),
            new_label,
        },
        (
            ModelOp::RenameConnection {
                scope_path, label, ..
            },
            _,
        ) => LoggedAction::RenameConnection {
            scope_path: scope_path.clone(),
            label: label.clone(),
            new_label,
        },
        (_, Entity::Port { definition, label }) => LoggedAction::RenamePort {
            component: definition.clone(),
            label: label.clone(),
            new_label,
        },
        (_, Entity::System(label)) => LoggedAction::RenameSystem {
            path: label.clone(),
            new_label,
        },
        (_, Entity::Protocol(label)) => LoggedAction::RenameProtocol {
            path: label.clone(),
            new_label,
        },
        (_, entity) => LoggedAction::RenameComponent {
            path: entity.label().to_owned(),
            new_label,
        },
    }
}

// ── Rewriting ─────────────────────────────────────────────────────────────────

/// Rewrite every path segment that resolves to `entity`.
fn rewrite_paths(raw: &mut RawFile, entity: &Entity, new_label: &str) {
    let Some(target) = entity.path_target() else {
        return;
    };
    let references: Vec<_> = resolve::path_references(raw.clone())
        .into_iter()
        .filter(|r| r.target == target)
        .collect();
    for reference in references {
        let Some(connection) = connections_mut(raw, &reference.owner)
            .and_then(|cs| cs.iter_mut().find(|c| c.label == reference.connection))
        else {
            continue;
        };
        let text = match reference.field {
            PathField::From => connection.inner.from.as_mut(),
            PathField::To => connection.inner.to.as_mut(),
            PathField::RealizedBy(index) => connection.inner.realized_by.get_mut(index),
        };
        if let Some(text) = text {
            // Endpoints resolve trimmed (`realized_by` entries as written), so
            // segments are counted the same way here.
            let path = match reference.field {
                PathField::From | PathField::To => text.trim(),
                PathField::RealizedBy(_) => text.as_str(),
            };
            *text = replace_segment(path, reference.segment, new_label);
        }
    }
}

/// `path` with its `index`-th non-empty `/` segment replaced by `new`.
/// Everything else (leading `/`, `.`, `..`) keeps its spelling.
fn replace_segment(path: &str, index: usize, new: &str) -> String {
    let mut seen = 0_usize;
    path.split('/')
        .map(|piece| {
            if piece.is_empty() {
                return piece;
            }
            let this = seen;
            seen = seen.saturating_add(1);
            if this == index { new } else { piece }
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// A raw attribute that names an entity by its label.
#[derive(Debug, Clone, PartialEq, Eq)]
enum LabelSite {
    /// The `source` of instance `instance`, written in `owner`.
    Source { owner: RawOwner, instance: String },
    /// The `protocol` of port `port` on `definition`.
    PortProtocol { definition: String, port: String },
    /// The `encapsulates` list of protocol `protocol`.
    Encapsulates { protocol: String },
}

/// Every raw attribute naming `entity` by its label. Only definitions (by
/// `source`) and protocols (by `protocol` and `encapsulates`) are named this
/// way.
fn label_sites(raw: &RawFile, entity: &Entity) -> Vec<LabelSite> {
    match entity {
        Entity::Definition(label) => owners(raw)
            .flat_map(|(owner, instances, _)| {
                instances
                    .iter()
                    .filter(|i| i.inner.source.as_deref() == Some(label.as_str()))
                    .map(move |i| LabelSite::Source {
                        owner: owner.clone(),
                        instance: i.label.clone(),
                    })
            })
            .collect(),
        Entity::Protocol(label) => {
            let ports = raw.components.iter().flat_map(|definition| {
                definition
                    .inner
                    .ports
                    .iter()
                    .filter(|p| p.inner.protocol.as_deref() == Some(label.as_str()))
                    .map(|p| LabelSite::PortProtocol {
                        definition: definition.label.clone(),
                        port: p.label.clone(),
                    })
            });
            let carriers = raw
                .protocols
                .iter()
                .filter(|p| p.inner.encapsulates.iter().any(|e| e == label))
                .map(|p| LabelSite::Encapsulates {
                    protocol: p.label.clone(),
                });
            ports.chain(carriers).collect()
        }
        _ => Vec::new(),
    }
}

fn rewrite_label_site(raw: &mut RawFile, site: &LabelSite, old: &str, new: &str) {
    match site {
        LabelSite::Source { owner, instance } => {
            if let Some(i) = instances_mut(raw, owner)
                .and_then(|is| is.iter_mut().find(|i| i.label == *instance))
            {
                i.inner.source = Some(new.to_owned());
            }
        }
        LabelSite::PortProtocol { definition, port } => {
            if let Some(p) = raw
                .components
                .iter_mut()
                .find(|d| d.label == *definition)
                .and_then(|d| d.inner.ports.iter_mut().find(|p| p.label == *port))
            {
                p.inner.protocol = Some(new.to_owned());
            }
        }
        LabelSite::Encapsulates { protocol } => {
            if let Some(p) = raw.protocols.iter_mut().find(|p| p.label == *protocol) {
                for entry in p.inner.encapsulates.iter_mut().filter(|e| *e == old) {
                    new.clone_into(entry);
                }
            }
        }
    }
}

/// Give the declaration itself its new label.
fn relabel(raw: &mut RawFile, entity: &Entity, new: &str) {
    let slot = match entity {
        Entity::System(label) => raw
            .systems
            .iter_mut()
            .find(|s| s.label == *label)
            .map(|s| &mut s.label),
        Entity::Definition(label) => raw
            .components
            .iter_mut()
            .find(|c| c.label == *label)
            .map(|c| &mut c.label),
        Entity::Instance { owner, label } => instances_mut(raw, owner)
            .and_then(|is| is.iter_mut().find(|i| i.label == *label))
            .map(|i| &mut i.label),
        Entity::Port { definition, label } => raw
            .components
            .iter_mut()
            .find(|d| d.label == *definition)
            .and_then(|d| d.inner.ports.iter_mut().find(|p| p.label == *label))
            .map(|p| &mut p.label),
        Entity::Connection { owner, label } => connections_mut(raw, owner)
            .and_then(|cs| cs.iter_mut().find(|c| c.label == *label))
            .map(|c| &mut c.label),
        Entity::Protocol(label) => raw
            .protocols
            .iter_mut()
            .find(|p| p.label == *label)
            .map(|p| &mut p.label),
    };
    if let Some(slot) = slot {
        new.clone_into(slot);
    }
}

/// Docs are named after the label they document (`docs/<label>.md`), and one
/// file serves a definition and a system that share a label. So the file
/// follows only when the old label is gone and the new one names just the
/// renamed entity.
fn doc_move(raw: &RawFile, entity: &Entity, new: &str) -> Option<RenameEffect> {
    let (Entity::System(old) | Entity::Definition(old)) = entity else {
        return None;
    };
    let uses = |label: &str| {
        raw.systems
            .iter()
            .map(|s| &s.label)
            .chain(raw.components.iter().map(|c| &c.label))
            .filter(|l| *l == label)
            .count()
    };
    (uses(old) == 0 && uses(new) == 1).then(|| RenameEffect::Doc {
        from: old.clone(),
        to: new.to_owned(),
    })
}

/// What [`follow_renames`] made of a project's view and Flow files.
#[derive(Debug, Default, Serialize)]
pub struct FollowedFiles {
    /// The files the renames change, with their new text.
    pub rewritten: Vec<Source>,
    /// Files left as they are because they do not parse, with the error as
    /// `content`: they are already broken.
    pub skipped: Vec<Source>,
}

/// Carries `renames` to every view and Flow file among `files`.
///
/// A renamed entity keeps its per-view state and stays highlighted in every
/// Flow step.
/// Other files, and files the renames do not touch, are left out.
#[must_use]
pub fn follow_renames<'a>(
    files: impl IntoIterator<Item = (&'a str, &'a str)>,
    renames: &[RenameEffect],
) -> FollowedFiles {
    let mut followed = FollowedFiles::default();
    for (path, text) in files {
        let result = if std::path::Path::new(path).extension() != Some("hcl".as_ref()) {
            continue;
        } else if crate::is_view_source(path) {
            apply_renames_to_views(text, renames)
        } else if crate::is_flow_source(path) {
            apply_renames_to_flows(text, renames)
        } else {
            continue;
        };
        let file = |content| Source {
            filename: path.to_owned(),
            content,
        };
        match result {
            Ok(Some(next)) => followed.rewritten.push(file(next)),
            Ok(None) => {}
            Err(err) => followed.skipped.push(file(format!("{err:#}"))),
        }
    }
    followed
}

// ── Moves ─────────────────────────────────────────────────────────────────────

/// The effects of moving the instance at key `from` so that it sits at key
/// `to` (`reparent_instance`): every component key and connection address in
/// its subtree moves with it. `before` and `after` are the raw trees around
/// the move.
///
/// Only the copy the op names is followed: an instance moved inside a
/// definition moves in every copy of that definition, but the other copies'
/// keys are left for their views and Flows to report as missing.
pub(super) fn move_effects(
    before: &RawFile,
    after: &RawFile,
    from: &str,
    to: &str,
) -> Vec<RenameEffect> {
    let (before, after) = (Snapshot::of(before), Snapshot::of(after));
    let moved = |path: &str| suffix_within(path, from).map(|rest| format!("{to}{rest}"));
    let mut effects = BTreeSet::new();
    for key in &before.keys {
        if let Some(next) = moved(key)
            && after.keys.contains(&next)
            && !after.keys.contains(key)
        {
            effects.insert(RenameEffect::Node {
                from: key.clone(),
                to: next,
            });
        }
    }
    for path in &before.connection_paths {
        if let Some(next) = moved(path)
            && after.connection_paths.contains(&next)
            && !after.connection_paths.contains(path)
        {
            effects.insert(RenameEffect::ConnectionPath {
                from: path.clone(),
                to: next,
            });
        }
    }
    effects.into_iter().collect()
}

// ── Effects by comparison ─────────────────────────────────────────────────────

/// A parent, by arena index, for pairing components before and after.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParentIndex {
    System(usize),
    Component(usize),
}

/// What views and docs can name in a resolved model, entity by entity in arena
/// order. A rename relabels in place, so index `i` is the same entity before
/// and after it.
struct Snapshot {
    systems: Vec<String>,
    keys: Vec<String>,
    shape: Vec<(ComponentKind, Option<ParentIndex>)>,
    /// `(owner component index, label)` per port.
    ports: Vec<(usize, String)>,
    /// `(index of the system holding the copy, label)` per connection.
    connections: Vec<(Option<usize>, String)>,
    /// `<scope>/<label>` per connection, as Flow steps address it.
    connection_paths: Vec<String>,
}

impl Snapshot {
    fn of(raw: &RawFile) -> Self {
        let model = resolve::resolve_lenient(raw.clone());
        let placed_in = systems_of_connections(&model);
        let keys = model.component_keys();
        let connection_paths = model.connection_addresses();
        Self {
            systems: model.systems.iter().map(|s| s.label.clone()).collect(),
            keys,
            shape: model
                .components
                .iter()
                .map(|c| {
                    let parent = c.parent.map(|p| match p {
                        ComponentParent::System(sid) => ParentIndex::System(sid.0),
                        ComponentParent::Component(cid) => ParentIndex::Component(cid.0),
                    });
                    (c.kind, parent)
                })
                .collect(),
            ports: model
                .ports
                .iter()
                .map(|p| (p.owner.0, p.label.clone()))
                .collect(),
            connections: model
                .connections
                .iter()
                .zip(placed_in)
                .map(|(c, system)| (system, c.label.clone()))
                .collect(),
            connection_paths,
        }
    }

    /// The view effects between `self` (before) and `after`. When the two
    /// models do not pair up entity by entity, nothing is reported rather than
    /// pairing the wrong entities.
    fn diff(&self, after: &Self) -> Vec<RenameEffect> {
        let same_shape = self.systems.len() == after.systems.len()
            && self.keys.len() == after.keys.len()
            && self.shape == after.shape
            && self
                .ports
                .iter()
                .map(|p| p.0)
                .eq(after.ports.iter().map(|p| p.0))
            && self
                .connections
                .iter()
                .map(|c| c.0)
                .eq(after.connections.iter().map(|c| c.0));
        if !same_shape {
            return Vec::new();
        }
        let mut effects = BTreeSet::new();
        for (from, to) in self.systems.iter().zip(&after.systems) {
            if from != to {
                effects.insert(RenameEffect::System {
                    from: from.clone(),
                    to: to.clone(),
                });
            }
        }
        for (from, to) in self.keys.iter().zip(&after.keys) {
            if from != to {
                effects.insert(RenameEffect::Node {
                    from: from.clone(),
                    to: to.clone(),
                });
            }
        }
        effects.extend(self.filter_components(after));
        for ((owner, from), (_, to)) in self.ports.iter().zip(&after.ports) {
            if from != to
                && let Some(component) = after.keys.get(*owner)
            {
                effects.insert(RenameEffect::Port {
                    component: component.clone(),
                    from: from.clone(),
                    to: to.clone(),
                });
            }
        }
        for ((system, from), (_, to)) in self.connections.iter().zip(&after.connections) {
            if from != to
                && let Some(system) = system.and_then(|s| after.systems.get(s))
            {
                effects.insert(RenameEffect::Connection {
                    system: system.clone(),
                    from: from.clone(),
                    to: to.clone(),
                });
            }
        }
        for (from, to) in self.connection_paths.iter().zip(&after.connection_paths) {
            if from != to && !from.is_empty() && !to.is_empty() {
                effects.insert(RenameEffect::ConnectionPath {
                    from: from.clone(),
                    to: to.clone(),
                });
            }
        }
        effects.into_iter().collect()
    }

    /// One [`RenameEffect::FilterComponent`] per label that changed in a
    /// system's tree (views filter components by label, at any depth).
    fn filter_components(&self, after: &Self) -> Vec<RenameEffect> {
        let carried: BTreeSet<(usize, &str)> = (0..after.keys.len())
            .filter_map(|index| Some((after.system_of(index)?, after.label(index)?)))
            .collect();
        let relabeled: BTreeSet<(usize, &str, &str)> = (0..self.keys.len())
            .filter_map(|index| {
                let (from, to) = (self.label(index)?, after.label(index)?);
                (from != to).then_some((after.system_of(index)?, from, to))
            })
            .collect();
        relabeled
            .into_iter()
            .filter_map(|(system, from, to)| {
                Some(RenameEffect::FilterComponent {
                    system: after.systems.get(system)?.clone(),
                    from: from.to_owned(),
                    to: to.to_owned(),
                    kept: carried.contains(&(system, from)),
                })
            })
            .collect()
    }

    /// The label of component `index`: the last segment of its key.
    fn label(&self, index: usize) -> Option<&str> {
        self.keys.get(index)?.rsplit('/').next()
    }

    /// The system whose tree holds component `index`, or `None` for the
    /// components of definitions.
    fn system_of(&self, index: usize) -> Option<usize> {
        let mut current = index;
        for _ in 0..self.shape.len() {
            match self.shape.get(current)?.1? {
                ParentIndex::System(system) => return Some(system),
                ParentIndex::Component(parent) => current = parent,
            }
        }
        None
    }
}

/// For each connection, the index of the system its copy is placed in, or
/// `None` for copies inside a definition no system places.
fn systems_of_connections(model: &Model) -> Vec<Option<usize>> {
    let mut placed = vec![None; model.connections.len()];
    for (index, system) in model.systems.iter().enumerate() {
        let mut ids = system.connections.clone();
        let mut stack = system.components.clone();
        while let Some(cid) = stack.pop() {
            if let Some(component) = model.component(cid) {
                ids.extend(component.connections.iter().copied());
                stack.extend(component.children.iter().copied());
            }
        }
        for id in ids {
            if let Some(slot) = placed.get_mut(id.0) {
                *slot = Some(index);
            }
        }
    }
    placed
}

// ── Raw-tree access by owner ──────────────────────────────────────────────────

/// The raw block a mutation scope is.
fn owner_of(raw: &RawFile, scope: Scope) -> Option<RawOwner> {
    match scope {
        Scope::System(i) => raw
            .systems
            .get(i)
            .map(|s| RawOwner::System(s.label.clone())),
        Scope::Definition(i) => raw
            .components
            .get(i)
            .map(|c| RawOwner::Definition(c.label.clone())),
    }
}

fn owner_label(owner: &RawOwner) -> &str {
    match owner {
        RawOwner::System(label) | RawOwner::Definition(label) => label,
    }
}

type Body<'a> = (
    RawOwner,
    &'a [Labeled<RawInstance>],
    &'a [Labeled<RawConnection>],
);

/// Every system and definition body, with its instances and connections.
fn owners(raw: &RawFile) -> impl Iterator<Item = Body<'_>> {
    let systems = raw.systems.iter().map(|s| {
        (
            RawOwner::System(s.label.clone()),
            s.inner.instances.as_slice(),
            s.inner.connections.as_slice(),
        )
    });
    let definitions = raw.components.iter().map(|c| {
        (
            RawOwner::Definition(c.label.clone()),
            c.inner.instances.as_slice(),
            c.inner.connections.as_slice(),
        )
    });
    systems.chain(definitions)
}

fn instances<'a>(raw: &'a RawFile, owner: &RawOwner) -> &'a [Labeled<RawInstance>] {
    owners(raw)
        .find(|(o, _, _)| o == owner)
        .map_or(&[], |(_, instances, _)| instances)
}

fn connections<'a>(raw: &'a RawFile, owner: &RawOwner) -> &'a [Labeled<RawConnection>] {
    owners(raw)
        .find(|(o, _, _)| o == owner)
        .map_or(&[], |(_, _, connections)| connections)
}

fn all_connections(raw: &RawFile) -> impl Iterator<Item = &Labeled<RawConnection>> {
    owners(raw).flat_map(|(_, _, connections)| connections)
}

fn instances_mut<'a>(
    raw: &'a mut RawFile,
    owner: &RawOwner,
) -> Option<&'a mut Vec<Labeled<RawInstance>>> {
    match owner {
        RawOwner::System(label) => raw
            .systems
            .iter_mut()
            .find(|s| s.label == *label)
            .map(|s| &mut s.inner.instances),
        RawOwner::Definition(label) => raw
            .components
            .iter_mut()
            .find(|c| c.label == *label)
            .map(|c| &mut c.inner.instances),
    }
}

fn connections_mut<'a>(
    raw: &'a mut RawFile,
    owner: &RawOwner,
) -> Option<&'a mut Vec<Labeled<RawConnection>>> {
    match owner {
        RawOwner::System(label) => raw
            .systems
            .iter_mut()
            .find(|s| s.label == *label)
            .map(|s| &mut s.inner.connections),
        RawOwner::Definition(label) => raw
            .components
            .iter_mut()
            .find(|c| c.label == *label)
            .map(|c| &mut c.inner.connections),
    }
}

// ── What uses an entity (shared with deletes) ─────────────────────────────────

/// Refuse a full-list `ports` replacement on `definition` that drops a port a
/// connection still ends on, naming the connection. Without this the resolver
/// refuses the same patch with a bare "component has no port" error that does
/// not say the fix (rename the port, or delete the connection first).
pub(super) fn refuse_dropping_connected_ports(
    raw: &RawFile,
    definition: &str,
    ports: &[PortJson],
) -> Result<(), MutationError> {
    let Some(body) = find_definition(raw, definition).and_then(|i| raw.components.get(i)) else {
        return Ok(());
    };
    let dropped: Vec<&str> = body
        .inner
        .ports
        .iter()
        .map(|p| p.label.as_str())
        .filter(|label| !ports.iter().any(|p| p.label == *label))
        .collect();
    if dropped.is_empty() {
        return Ok(());
    }
    let references = resolve::path_references(raw.clone());
    for label in dropped {
        let port = PathTarget::Port {
            definition: definition.to_owned(),
            label: label.to_owned(),
        };
        if let Some(reference) = references.iter().find(|r| r.target == port) {
            return Err(MutationError::InvalidInput(format!(
                "cannot remove port `{label}` from component `{definition}`: connection `{}` still ends on it (rename the port instead, or delete the connection first)",
                reference.connection
            )));
        }
    }
    Ok(())
}

/// Every place that keeps protocol `label` in use, for `delete_protocol`:
/// ports naming it and other protocols listing it in `encapsulates`.
/// Connections are typed through their ports, so they need no separate entry.
pub(super) fn protocol_users(raw: &RawFile, label: &str) -> Vec<String> {
    label_sites(raw, &Entity::Protocol(label.to_owned()))
        .into_iter()
        .filter_map(|site| match site {
            LabelSite::PortProtocol { definition, port } => {
                Some(format!("port `{port}` of `{definition}`"))
            }
            LabelSite::Encapsulates { protocol } if protocol != label => {
                Some(format!("protocol `{protocol}`"))
            }
            LabelSite::Encapsulates { .. } | LabelSite::Source { .. } => None,
        })
        .collect()
}
