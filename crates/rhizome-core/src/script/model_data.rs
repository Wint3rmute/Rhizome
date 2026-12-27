//! The model as `api.js` receives it: plain data, with references as indices
//! into the lists. `own` becomes the properties of the script's object as they
//! are, `refs` is resolved to other objects.

use std::collections::HashMap;

use serde::Serialize;

use crate::diagnostics::SourceLocation;
use crate::model::{
    Component, ComponentKind, ComponentParent, Connection, ConnectionEndpoint, FieldId, MessageId,
    Model, Port, Protocol, System,
};
use crate::{ConnectionId, Source, doc_key_for};

/// Where an element is, in the model and in the project's files.
#[derive(Clone, Default)]
pub(super) struct Place {
    pub(super) path: Option<String>,
    pub(super) file: Option<String>,
    pub(super) line: Option<u32>,
}

/// An element's own properties next to its references to others.
#[derive(Serialize)]
struct Entry<Own, Refs> {
    own: Own,
    refs: Refs,
}

/// Everything the script API is built from.
#[derive(Serialize)]
pub(super) struct ModelData<'a> {
    project: ProjectData<'a>,
    systems: Vec<Entry<SystemData<'a>, ScopeRefs>>,
    components: Vec<Entry<ComponentData<'a>, ComponentRefs>>,
    ports: Vec<Entry<PortData<'a>, PortRefs>>,
    connections: Vec<Entry<ConnectionData<'a>, ConnectionRefs>>,
    protocols: Vec<Entry<ProtocolData<'a>, ProtocolRefs>>,
    messages: Vec<Entry<MessageData<'a>, ()>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProjectData<'a> {
    name: &'a str,
    full_name: Option<&'a str>,
    description: Option<&'a str>,
    version: &'a str,
    authors: &'a [String],
}

/// What every element has.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Common<'a> {
    kind: &'static str,
    label: &'a str,
    path: String,
    full_name: &'a str,
    tags: &'a [String],
    file: Option<String>,
    line: Option<u32>,
}

impl<'a> Common<'a> {
    fn new(
        kind: &'static str,
        label: &'a str,
        path: String,
        full_name: &'a str,
        tags: &'a [String],
        location: Option<&SourceLocation>,
    ) -> Self {
        Self {
            kind,
            label,
            path,
            full_name,
            tags,
            file: location.map(|at| at.file.to_string_lossy().into_owned()),
            line: location.map(|at| at.line),
        }
    }
}

#[derive(Serialize)]
struct SystemData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    icon: Option<&'a str>,
    docs: Option<&'a str>,
}

#[derive(Serialize)]
struct ScopeRefs {
    instances: Vec<usize>,
    connections: Vec<usize>,
}

#[derive(Serialize)]
struct ComponentData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    icon: Option<&'a str>,
    level: i32,
    leaf: bool,
    /// Those of an instance are its definition's, which `api.js` links: they
    /// can be long, and a component can have many instances.
    docs: Option<&'a str>,
}

#[derive(Serialize)]
struct ComponentRefs {
    system: Option<usize>,
    component: Option<usize>,
    definition: Option<usize>,
    instances: Vec<usize>,
    ports: Vec<usize>,
    connections: Vec<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PortData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    protocol_name: Option<&'a str>,
    role: Option<&'a str>,
    external: bool,
    required: bool,
}

#[derive(Serialize)]
struct PortRefs {
    owner: usize,
    protocol: Option<usize>,
}

#[derive(Serialize)]
struct ConnectionData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    level: i32,
    delegation: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionRefs {
    system: Option<usize>,
    component: Option<usize>,
    from: End,
    to: End,
    protocol: Option<usize>,
    realized_by: Vec<usize>,
}

#[derive(Serialize)]
struct End {
    component: usize,
    port: Option<usize>,
}

impl From<&ConnectionEndpoint> for End {
    fn from(end: &ConnectionEndpoint) -> Self {
        Self {
            component: end.component.0,
            port: end.port.map(|id| id.0),
        }
    }
}

#[derive(Serialize)]
struct ProtocolData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    roles: &'a [String],
    leaf: bool,
}

#[derive(Serialize)]
struct ProtocolRefs {
    messages: Vec<usize>,
    encapsulates: Vec<usize>,
}

#[derive(Serialize)]
struct MessageData<'a> {
    #[serde(flatten)]
    common: Common<'a>,
    fields: Vec<FieldData<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FieldData<'a> {
    label: &'a str,
    full_name: &'a str,
    #[serde(rename = "type")]
    field_type: &'a str,
    unit: &'a str,
    required: bool,
}

impl<'a> ModelData<'a> {
    pub(super) fn new(model: &'a Model, sources: &'a [Source]) -> Self {
        let docs = docs_by_label(sources);
        let paths = model.component_keys();
        let addresses = model.connection_addresses();
        let scopes = connection_scopes(model);
        Self {
            project: ProjectData {
                name: &model.project.name,
                full_name: model.project.full_name.as_deref(),
                description: model.project.description.as_deref(),
                version: &model.project.version,
                authors: &model.project.authors,
            },
            systems: model.systems.iter().map(|s| system(s, &docs)).collect(),
            components: model
                .components
                .iter()
                .zip(&paths)
                .map(|(c, path)| component(model, c, path, &docs))
                .collect(),
            ports: model.ports.iter().map(|p| port(p, &paths)).collect(),
            connections: model
                .connections
                .iter()
                .zip(addresses)
                .enumerate()
                .map(|(index, (c, address))| {
                    connection(model, ConnectionId(index), c, address, &scopes)
                })
                .collect(),
            protocols: model.protocols.iter().map(protocol).collect(),
            messages: messages(model),
        }
    }

    /// The place of every element, in the order in which `api.js` numbers
    /// them: list by list.
    pub(super) fn places(&self) -> Vec<Place> {
        let systems = self.systems.iter().map(|e| &e.own.common);
        let components = self.components.iter().map(|e| &e.own.common);
        let ports = self.ports.iter().map(|e| &e.own.common);
        let connections = self.connections.iter().map(|e| &e.own.common);
        let protocols = self.protocols.iter().map(|e| &e.own.common);
        let messages = self.messages.iter().map(|e| &e.own.common);
        systems
            .chain(components)
            .chain(ports)
            .chain(connections)
            .chain(protocols)
            .chain(messages)
            .map(|common| Place {
                path: Some(common.path.clone()),
                file: common.file.clone(),
                line: common.line,
            })
            .collect()
    }
}

/// The text of each documentation file by the label it documents: the file's
/// name, in any subfolder (as W018 matches them). Of several with one name, a
/// file directly in `docs/` wins, then the first in the order of their paths.
fn docs_by_label(sources: &[Source]) -> HashMap<String, &str> {
    let mut files: Vec<(String, &str)> = sources
        .iter()
        .filter_map(|source| Some((doc_key_for(&source.filename)?, source.content.as_str())))
        .collect();
    files.sort_by_cached_key(|(key, _)| (key.contains('/'), key.clone()));
    let mut docs = HashMap::new();
    for (key, text) in files {
        let label = key.rsplit('/').next().unwrap_or(&key);
        docs.entry(label.to_owned()).or_insert(text);
    }
    docs
}

/// Which system or component declares each connection.
fn connection_scopes(model: &Model) -> HashMap<ConnectionId, ComponentParent> {
    let systems = model.systems.iter().enumerate().flat_map(|(index, s)| {
        let parent = ComponentParent::System(crate::SystemId(index));
        s.connections.iter().map(move |id| (*id, parent))
    });
    let components = model.components.iter().enumerate().flat_map(|(index, c)| {
        let parent = ComponentParent::Component(crate::ComponentId(index));
        c.connections.iter().map(move |id| (*id, parent))
    });
    systems.chain(components).collect()
}

/// The indices of a parent as `(system, component)`.
const fn parent_ids(parent: Option<ComponentParent>) -> (Option<usize>, Option<usize>) {
    match parent {
        Some(ComponentParent::System(id)) => (Some(id.0), None),
        Some(ComponentParent::Component(id)) => (None, Some(id.0)),
        None => (None, None),
    }
}

fn system<'a>(s: &'a System, docs: &HashMap<String, &'a str>) -> Entry<SystemData<'a>, ScopeRefs> {
    Entry {
        own: SystemData {
            common: Common::new(
                "system",
                &s.label,
                s.label.clone(),
                &s.full_name,
                &s.tags,
                s.location.as_ref(),
            ),
            icon: s.icon.as_deref(),
            docs: docs.get(&s.label).copied(),
        },
        refs: ScopeRefs {
            instances: s.components.iter().map(|id| id.0).collect(),
            connections: s.connections.iter().map(|id| id.0).collect(),
        },
    }
}

fn component<'a>(
    model: &Model,
    c: &'a Component,
    path: &str,
    docs: &HashMap<String, &'a str>,
) -> Entry<ComponentData<'a>, ComponentRefs> {
    let definition = c.source.as_ref().and_then(|source| {
        model
            .definitions
            .iter()
            .find(|id| model.component(**id).is_some_and(|d| d.label == *source))
    });
    let (system, component) = parent_ids(c.parent);
    let kind = match c.kind {
        ComponentKind::Definition => "component",
        ComponentKind::Instance => "instance",
    };
    Entry {
        own: ComponentData {
            common: Common::new(
                kind,
                &c.label,
                path.to_owned(),
                &c.full_name,
                &c.tags,
                c.location.as_ref(),
            ),
            icon: c.icon.as_deref(),
            level: c.level,
            leaf: c.leaf,
            docs: match definition {
                None => docs.get(&c.label).copied(),
                Some(_) => None,
            },
        },
        refs: ComponentRefs {
            system,
            component,
            definition: definition.map(|id| id.0),
            instances: c.children.iter().map(|id| id.0).collect(),
            ports: c.ports.iter().map(|id| id.0).collect(),
            connections: c.connections.iter().map(|id| id.0).collect(),
        },
    }
}

fn port<'a>(p: &'a Port, paths: &[String]) -> Entry<PortData<'a>, PortRefs> {
    let owner = paths.get(p.owner.0).map_or("", String::as_str);
    Entry {
        own: PortData {
            common: Common::new(
                "port",
                &p.label,
                format!("{owner}/{}", p.label),
                &p.full_name,
                &p.tags,
                p.location.as_ref(),
            ),
            protocol_name: (!p.protocol.is_empty()).then_some(p.protocol.as_str()),
            role: p.role.as_deref(),
            external: p.external,
            required: p.required,
        },
        refs: PortRefs {
            owner: p.owner.0,
            protocol: p.protocol_id.map(|id| id.0),
        },
    }
}

fn connection<'a>(
    model: &Model,
    id: ConnectionId,
    c: &'a Connection,
    path: String,
    scopes: &HashMap<ConnectionId, ComponentParent>,
) -> Entry<ConnectionData<'a>, ConnectionRefs> {
    let (system, component) = parent_ids(scopes.get(&id).copied());
    Entry {
        own: ConnectionData {
            common: Common::new(
                "connection",
                &c.label,
                path,
                &c.full_name,
                &c.tags,
                c.location.as_ref(),
            ),
            level: c.level,
            delegation: c.is_delegation,
        },
        refs: ConnectionRefs {
            system,
            component,
            from: (&c.from).into(),
            to: (&c.to).into(),
            protocol: model.connection_protocol(id).map(|id| id.0),
            realized_by: c.realized_by_ids.iter().map(|id| id.0).collect(),
        },
    }
}

fn protocol(p: &Protocol) -> Entry<ProtocolData<'_>, ProtocolRefs> {
    Entry {
        own: ProtocolData {
            common: Common::new(
                "protocol",
                &p.label,
                p.label.clone(),
                &p.full_name,
                &p.tags,
                p.location.as_ref(),
            ),
            roles: &p.roles,
            leaf: p.leaf,
        },
        refs: ProtocolRefs {
            messages: p.messages.iter().map(|id| id.0).collect(),
            encapsulates: p.encapsulates_ids.iter().map(|id| id.0).collect(),
        },
    }
}

fn messages(model: &Model) -> Vec<Entry<MessageData<'_>, ()>> {
    let owners: HashMap<MessageId, &str> = model
        .protocols
        .iter()
        .flat_map(|p| p.messages.iter().map(|id| (*id, p.label.as_str())))
        .collect();
    let field = |id: &FieldId| {
        model.field(*id).map(|f| FieldData {
            label: &f.label,
            full_name: &f.full_name,
            field_type: &f.field_type,
            unit: &f.unit,
            required: f.required,
        })
    };
    model
        .messages
        .iter()
        .enumerate()
        .map(|(index, m)| {
            let owner = owners.get(&MessageId(index)).copied().unwrap_or_default();
            Entry {
                own: MessageData {
                    common: Common::new(
                        "message",
                        &m.label,
                        format!("{owner}/{}", m.label),
                        &m.full_name,
                        &m.tags,
                        m.location.as_ref(),
                    ),
                    fields: m.fields.iter().filter_map(field).collect(),
                },
                refs: (),
            }
        })
        .collect()
}
