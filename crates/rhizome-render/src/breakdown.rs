//! What realizes a connection, layer by layer: the connections in its
//! `realized_by`, what realizes those, and so on down (see "Connection
//! breakdown" in `SPEC/frontend.md`).

mod checks;
mod frame;
mod layout;
#[cfg(test)]
mod samples;
mod sheet;

pub use checks::{Check, Finding};
pub use frame::{Area, Camera};
pub use sheet::Sheet;

use crate::scene::{CaptionPart, Status, Tone};
use rhizome_core::validate::{
    Completeness, RealizationHop, connection_completeness, realization_route,
};
use rhizome_core::{ComponentId, Connection, ConnectionEndpoint, ConnectionId, Model};
use serde::Serialize;
use std::collections::HashMap;

/// A connection with everything that realizes it.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
pub struct Breakdown<'a> {
    /// The connection itself, then every use of another one below it. After a
    /// hop come those that realize it, in the order of its `realized_by`.
    #[cfg_attr(feature = "typescript", tsify(type = "BreakdownHop[]"))]
    pub hops: Vec<Hop<'a>>,
    /// The hops as a list shows them: after each come those that realize it,
    /// in the order in which the route uses them. These are indices of `hops`.
    pub list: Vec<usize>,
    #[serde(skip)]
    model: &'a Model,
    /// The key of every component.
    #[serde(skip)]
    keys: Vec<String>,
}

/// A connection in a breakdown. One that realizes several others is there once
/// for each of them.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Breakdown"))]
#[serde(rename_all = "camelCase")]
pub struct Hop<'a> {
    /// Unique in the breakdown. In the scene, its edge has the same.
    pub id: String,
    /// The connection's index in the model.
    #[cfg_attr(feature = "typescript", tsify(type = "number"))]
    pub connection: ConnectionId,
    /// The index of the hop that it realizes. The first hop realizes none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<usize>,
    /// 1 for the first hop, 2 for those that realize it, and so on.
    pub depth: usize,
    /// The place where it starts in the route of its parent, as the index of a
    /// component. That can be one around the component which it names.
    #[cfg_attr(feature = "typescript", tsify(type = "number"))]
    pub from: ComponentId,
    /// The place where it ends in that route.
    #[cfg_attr(feature = "typescript", tsify(type = "number"))]
    pub to: ComponentId,
    /// Direction of travel in a single continuous route. Absent for the
    /// root and for siblings that cannot be read as a single sequence.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reversed: Option<bool>,
    /// Whether that route can use it.
    pub on_route: bool,
    /// Whether it can carry its parent. Unknown if either has no protocol.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compatible: Option<bool>,
    /// What it lacks.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "typescript", tsify(optional, type = "SceneStatus"))]
    pub status: Option<Status>,
    /// What there is to know about it besides its name.
    #[cfg_attr(feature = "typescript", tsify(type = "SceneCaptionPart[]"))]
    pub traits: Vec<CaptionPart>,
    /// What is wrong with its place in the route.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    /// Its name and all of the above in words.
    pub spoken: String,
    #[serde(skip)]
    index: usize,
    #[serde(skip)]
    declared: &'a Connection,
    /// The connection's scope and label.
    #[serde(skip)]
    address: String,
    /// The places of its two ends for those that realize it.
    #[serde(skip)]
    ends: [ComponentId; 2],
    /// The hops that realize it. Only the first use of a connection has them.
    #[serde(skip)]
    children: Vec<usize>,
    /// The breakdown has more than one use of the connection.
    #[serde(skip)]
    shared: bool,
}

impl<'a> Breakdown<'a> {
    /// The breakdown of a connection, or `None` if the model has no such
    /// connection.
    #[must_use]
    pub fn new(model: &'a Model, connection: ConnectionId) -> Option<Self> {
        let addresses = model.connection_addresses();
        let completeness = connection_completeness(model);
        let mut hops: Vec<Hop<'a>> = Vec::new();
        let mut uses: HashMap<ConnectionId, usize> = HashMap::new();
        let route = realization_route(model, connection)?;
        let first = RealizationHop {
            connection,
            from: route.from,
            to: route.to,
            on_route: true,
            compatible: None,
        };
        // What is still to be added, the next one last.
        let mut pending = vec![(None, first)];
        while let Some((parent, place)) = pending.pop() {
            let index = hops.len();
            let id = place.connection;
            let earlier = *uses.get(&id).unwrap_or(&0);
            uses.insert(id, earlier.saturating_add(1));
            let mut ends = [place.from, place.to];
            if earlier == 0 {
                let route = realization_route(model, id)?;
                ends = [route.from, route.to];
                pending.extend(route.hops.into_iter().rev().map(|hop| (Some(index), hop)));
            }
            let above = parent.and_then(|parent: usize| hops.get_mut(parent));
            let depth = above.map_or(1, |above| {
                above.children.push(index);
                above.depth.saturating_add(1)
            });
            let declared = model.connection(id)?;
            let address = addresses.get(id.0)?.clone();
            hops.push(Hop {
                id: visit_id(&address, earlier),
                connection: id,
                parent,
                depth,
                from: place.from,
                to: place.to,
                reversed: None,
                on_route: place.on_route,
                compatible: place.compatible,
                status: status_of(declared, *completeness.get(id.0)?),
                traits: Vec::new(),
                warning: warning_of(&place),
                spoken: String::new(),
                index,
                declared,
                address,
                ends,
                children: Vec::new(),
                shared: false,
            });
        }
        for hop in &mut hops {
            hop.shared = uses.get(&hop.connection) > Some(&1);
            hop.traits = traits_of(model, hop);
            hop.spoken = in_words(hop);
        }

        let mut breakdown = Self {
            hops,
            list: Vec::new(),
            model,
            keys: model.component_keys(),
        };
        breakdown.list = layout::list(&mut breakdown);
        Some(breakdown)
    }

    /// The first hop that others wait for, or else the connection itself.
    #[must_use]
    pub fn first_blocker(&self) -> usize {
        let blocks = |hop: &Hop<'_>| hop.status == Some(Status::Blocker);
        self.hops.iter().position(blocks).unwrap_or(0)
    }

    /// The hops that realize `hop`, unless an earlier use of the same
    /// connection has them.
    fn children(&self, hop: &Hop<'_>) -> Vec<&Hop<'a>> {
        let children = hop.children.iter();
        children.filter_map(|child| self.hops.get(*child)).collect()
    }

    fn key(&self, component: ComponentId) -> &str {
        self.keys.get(component.0).map_or("", String::as_str)
    }

    /// Whether a component is a part of another, at any depth.
    fn is_inside(&self, inner: ComponentId, outer: ComponentId) -> bool {
        path_inside(self.key(inner), self.key(outer)).is_some()
    }

    /// The name of the port that a connection starts or ends at.
    fn port(&self, end: &ConnectionEndpoint) -> Option<&'a str> {
        Some(self.model.port(end.port?)?.label.as_str())
    }

    /// The name of the protocol that a hop travels over.
    fn protocol(&self, hop: &Hop<'_>) -> Option<&'a str> {
        protocol_of(self.model, hop.connection)
    }
}

/// The id of a place or a connection that has come up `earlier` times before.
/// A transition matches by id, so the first visit has the same one in every
/// breakdown. No key has an empty step in its path, so this cannot be the id of
/// anything else.
fn visit_id(key: &str, earlier: usize) -> String {
    if earlier == 0 {
        key.to_owned()
    } else {
        format!("{key}//{}", earlier.saturating_add(1))
    }
}

/// A key without the system or definition that it starts with.
fn within_root(key: &str) -> &str {
    key.split_once('/').map_or(key, |(_, rest)| rest)
}

/// The path from one component to another inside it, by their keys.
fn path_inside<'k>(inner: &'k str, outer: &str) -> Option<&'k str> {
    inner.strip_prefix(outer)?.strip_prefix('/')
}

fn protocol_of(model: &Model, connection: ConnectionId) -> Option<&str> {
    let protocol = model.connection_protocol(connection)?;
    Some(model.protocol(protocol)?.label.as_str())
}

const fn status_of(connection: &Connection, completeness: Completeness) -> Option<Status> {
    match completeness {
        Completeness::Complete => None,
        Completeness::Incomplete { blocking: None } if !connection.is_delegation => {
            Some(Status::Blocker)
        }
        Completeness::Incomplete { .. } => Some(Status::Incomplete),
    }
}

fn warning_of(place: &RealizationHop) -> Option<String> {
    let off_route = (!place.on_route).then_some("Off route");
    let incompatible = (place.compatible == Some(false)).then_some("Incompatible");
    let warnings: Vec<&str> = off_route.into_iter().chain(incompatible).collect();
    (!warnings.is_empty()).then(|| warnings.join(" · "))
}

/// That a hop is a leaf or can be expanded, its protocol, and that the route
/// uses the connection more than once.
fn traits_of(model: &Model, hop: &Hop<'_>) -> Vec<CaptionPart> {
    let leaf = CaptionPart {
        icon: Some("leaf".to_owned()),
        spoken: Some("Leaf".to_owned()),
        tone: Some(Tone::Success),
        ..CaptionPart::default()
    };
    let layers = CaptionPart {
        icon: Some("layers".to_owned()),
        ..CaptionPart::default()
    };
    let complete = hop.status.is_none();
    let is_leaf = hop.declared.realized_by_ids.is_empty();
    let protocol = protocol_of(model, hop.connection);
    complete
        .then_some(if is_leaf { leaf } else { layers })
        .into_iter()
        .chain([CaptionPart {
            text: Some(protocol.unwrap_or("No protocol").to_owned()),
            mono: protocol.is_some(),
            ..CaptionPart::default()
        }])
        .chain(hop.shared.then(shared))
        .collect()
}

/// What marks a connection that the route uses more than once.
fn shared() -> CaptionPart {
    CaptionPart {
        icon: Some("link-2".to_owned()),
        spoken: Some("Shared".to_owned()),
        ..CaptionPart::default()
    }
}

fn in_words(hop: &Hop<'_>) -> String {
    let status = hop.status.map(|status| match status {
        Status::Incomplete => "Incomplete",
        Status::Blocker => "Blocker",
    });
    let traits = hop.traits.iter();
    std::iter::once(hop.declared.label.as_str())
        .chain(status)
        .chain(traits.filter_map(|part| part.text.as_deref().or(part.spoken.as_deref())))
        .chain(hop.warning.as_deref())
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests {
    use super::samples::{
        NESTED, PARALLEL, WARNINGS, blocked_homelab, breakdown, edited, homelab, model,
    };
    use super::*;

    #[test]
    fn a_connection_is_there_once_for_each_that_it_realizes() {
        let model = model(&homelab());
        let breakdown = breakdown(&model, "photos");
        let parents = breakdown.hops.iter().map(|hop| {
            let parent = hop.parent.map(|parent| breakdown.hops[parent].id.as_str());
            (hop.depth, hop.id.as_str(), parent.unwrap_or_default())
        });
        assert_eq!(
            parents.collect::<Vec<_>>(),
            [
                (1, "homelab/photos", ""),
                (2, "homelab/vpn-network", "homelab/photos"),
                (3, "homelab/laptop-vpn", "homelab/vpn-network"),
                (4, "homelab/laptop-wan", "homelab/laptop-vpn"),
                (5, "homelab/home-uplink", "homelab/laptop-wan"),
                (5, "homelab/ovh-uplink", "homelab/laptop-wan"),
                (5, "homelab/wifi", "homelab/laptop-wan"),
                (3, "homelab/thinkcentre-vpn", "homelab/vpn-network"),
                (4, "homelab/thinkcentre-wan", "homelab/thinkcentre-vpn"),
                (5, "homelab/ethernet", "homelab/thinkcentre-wan"),
                (5, "homelab/home-uplink//2", "homelab/thinkcentre-wan"),
                (5, "homelab/ovh-uplink//2", "homelab/thinkcentre-wan"),
            ]
        );
    }

    #[test]
    fn only_the_first_use_of_a_connection_shows_what_realizes_it() {
        let shared = r#"realized_by = ["uplink", "access"]"#;
        let main = edited(
            NESTED,
            &[
                (
                    r#"realized_by = ["access", "to-gateway", "from-gateway", "uplink"]"#,
                    shared,
                ),
                (
                    r#"realized_by = ["cable", "second", "inside"]"#,
                    r#"realized_by = ["cable", "request-ip"]"#,
                ),
            ],
        );
        let model = model(&main);
        let breakdown = breakdown(&model, "session");
        let below = |name| {
            let hops = breakdown.children(breakdown.find(name)).into_iter();
            hops.map(|hop| hop.id.as_str()).collect::<Vec<_>>()
        };
        assert_eq!(below("request-ip"), ["cluster/uplink", "cluster/access"]);
        assert_eq!(below("request-ip//2"), [""; 0]);
    }

    #[test]
    fn a_list_follows_the_route() {
        let model = model(&homelab());
        let breakdown = breakdown(&model, "photos");
        let list = breakdown.list.iter().map(|hop| &breakdown.hops[*hop]);
        let names: Vec<&str> = list.map(|hop| within_root(&hop.id)).collect();
        // The example declares wifi last.
        assert_eq!(
            names,
            [
                "photos",
                "vpn-network",
                "laptop-vpn",
                "laptop-wan",
                "wifi",
                "home-uplink",
                "ovh-uplink",
                "thinkcentre-vpn",
                "thinkcentre-wan",
                "ethernet",
                "home-uplink//2",
                "ovh-uplink//2",
            ]
        );
    }

    #[test]
    fn a_hop_says_what_it_lacks_and_what_blocks_it() {
        let model = model(&blocked_homelab());
        let breakdown = breakdown(&model, "photos");
        let status = |name| breakdown.find(name).status;
        assert_eq!(status("photos"), Some(Status::Incomplete));
        assert_eq!(status("vpn-network"), Some(Status::Incomplete));
        assert_eq!(status("laptop-vpn"), None);
        assert_eq!(status("thinkcentre-vpn"), Some(Status::Blocker));
        let first = breakdown.first_blocker();
        assert_eq!(breakdown.hops[first].id, "homelab/thinkcentre-vpn");
    }

    #[test]
    fn a_complete_connection_is_its_own_first_blocker() {
        let model = model(PARALLEL);
        assert_eq!(breakdown(&model, "link").first_blocker(), 0);
        assert_eq!(breakdown(&model, "cable-2").hops.len(), 1);
    }

    #[test]
    fn a_hop_warns_about_its_place_in_the_route() {
        let main = edited(NESTED, &WARNINGS);
        let (fine, broken) = (model(NESTED), model(&main));
        let warnings = |model, names: [&str; 3]| {
            let breakdown = breakdown(model, "query");
            names.map(|name| {
                let hop = breakdown.find(name);
                (hop.on_route, hop.compatible, hop.warning.clone())
            })
        };
        let names = ["query", "ip-link", "cable"];
        let none = (true, Some(true), None);
        // Nothing can be said about the connection itself.
        let itself = (true, None, None);
        assert_eq!(warnings(&fine, names), [itself.clone(), none.clone(), none]);
        assert_eq!(
            warnings(&broken, names),
            [
                itself,
                (true, Some(false), Some("Incompatible".to_owned())),
                (false, Some(true), Some("Off route".to_owned())),
            ]
        );
        let both = model(&edited(&main, &[("encapsulates = [\"ip\"]", "")]));
        let [.., cable] = warnings(&both, names);
        assert_eq!(cable.2.as_deref(), Some("Off route · Incompatible"));
    }

    #[test]
    fn a_hop_without_a_protocol_has_no_carrier_check() {
        let main = edited(
            PARALLEL,
            &[("port \"ip\" { protocol = \"ip\" }", "port \"ip\" {}")],
        );
        let model = model(&main);
        let breakdown = breakdown(&model, "link");
        assert_eq!(breakdown.find("cable-1").compatible, None);
        assert_eq!(breakdown.find("link").spoken, "link, Blocker, No protocol");
    }

    #[test]
    fn a_hop_can_be_read_aloud() {
        let model = model(&blocked_homelab());
        let breakdown = breakdown(&model, "photos");
        let spoken = |name| breakdown.find(name).spoken.as_str();
        assert_eq!(spoken("wifi"), "wifi, Leaf, wifi");
        assert_eq!(spoken("laptop-wan"), "laptop-wan, ip");
        assert_eq!(spoken("photos"), "photos, Incomplete, http");
        assert_eq!(
            spoken("thinkcentre-vpn"),
            "thinkcentre-vpn, Blocker, wireguard"
        );

        let complete = super::samples::model(&homelab());
        let breakdown = super::samples::breakdown(&complete, "photos");
        let shared = "home-uplink, Leaf, ethernet, Shared";
        for name in ["home-uplink", "home-uplink//2"] {
            assert_eq!(breakdown.find(name).spoken, shared);
        }
    }

    #[test]
    fn a_long_chain_of_connections_is_no_problem() {
        let mut model = model(PARALLEL);
        let cable = model.connections[1].clone();
        let long = 1_000;
        for index in 4..long {
            let mut next = cable.clone();
            next.label = format!("c{index}");
            next.realized_by_ids = vec![ConnectionId(index + 1)];
            model.connections.push(next);
        }
        model.connections.push(cable);
        let breakdown = Breakdown::new(&model, ConnectionId(4)).unwrap();
        assert_eq!(breakdown.hops.len(), long - 3);
        assert_eq!(breakdown.hops.last().unwrap().depth, long - 3);
        assert_eq!(breakdown.list.len(), long - 3);
        let scene = breakdown.scene(0, usize::MAX).unwrap();
        assert_eq!(scene.edges.len(), long - 3);
    }
}
