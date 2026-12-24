//! Connections to offer for a `realized_by` list, for editors.
//!
//! The rules are the compiler's own: a candidate is left out when adding it
//! would be an error, and the rest are sorted by the warnings they would raise.

use super::{carries, routes};
use crate::model::{ConnectionId, Model};
use std::collections::{HashMap, HashSet};

/// How a connection would fit in the `realized_by` list it is offered for, best
/// first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RealizationFit {
    /// It is on a route that links both ends, by itself or together with the
    /// connections already in the list.
    CompletesRoute,
    /// It leads on from one of the ends, or from the hops that already lead
    /// there. The list needs more hops after it (`W020`).
    ContinuesRoute,
    /// It does not bring the two ends any closer.
    Elsewhere,
    /// Its protocol cannot carry the realized one (`W021`).
    CannotCarry,
}

impl RealizationFit {
    /// The name that editors get for this fit.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::CompletesRoute => "completes_route",
            Self::ContinuesRoute => "continues_route",
            Self::Elsewhere => "elsewhere",
            Self::CannotCarry => "cannot_carry",
        }
    }
}

/// A connection that can be added to a `realized_by` list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RealizationCandidate {
    /// The connection to add.
    pub connection: ConnectionId,
    /// How it fits in the list as it is now.
    pub fit: RealizationFit,
}

/// The connections that can be added to the `realized_by` list of `id`, best
/// fit first and by address within one fit.
///
/// Every one of them compiles when added. Left out are the connections already
/// in the list and those the compiler refuses:
///
/// - connections declared outside the scope that declares `id`, and delegation
///   edges (`E017`);
/// - `id` itself, and every connection that it already realizes, directly or
///   through others (`E018`);
/// - all of them when `id` is a delegation edge or its protocol is a leaf
///   (`E019`).
#[must_use]
pub fn realization_candidates(model: &Model, id: ConnectionId) -> Vec<RealizationCandidate> {
    let Some(parent) = model.connection(id) else {
        return Vec::new();
    };
    let protocol = model.connection_protocol(id);
    let on_a_leaf = protocol
        .and_then(|p| model.protocol(p))
        .is_some_and(|p| p.leaf);
    if parent.is_delegation || on_a_leaf {
        return Vec::new();
    }

    let mut refused = realizes(model, id);
    refused.extend(&parent.realized_by_ids);
    let mut candidates: Vec<RealizationCandidate> = declared_within_scope_of(model, id)
        .into_iter()
        .filter(|other| !refused.contains(other))
        .filter(|other| model.connection(*other).is_some_and(|c| !c.is_delegation))
        .map(|other| {
            let cannot_carry = protocol
                .zip(model.connection_protocol(other))
                .is_some_and(|(payload, carrier)| !carries(model, carrier, payload));
            RealizationCandidate {
                connection: other,
                fit: if cannot_carry {
                    RealizationFit::CannotCarry
                } else {
                    routes::fit(model, parent, other)
                },
            }
        })
        .collect();

    let addresses = model.connection_addresses();
    candidates.sort_by_key(|c| (c.fit, addresses.get(c.connection.0)));
    candidates
}

/// The connections that `id` realizes, directly or through others, and `id`
/// itself.
fn realizes(model: &Model, id: ConnectionId) -> HashSet<ConnectionId> {
    let mut parents: HashMap<ConnectionId, Vec<ConnectionId>> = HashMap::new();
    for (index, connection) in model.connections.iter().enumerate() {
        for hop in &connection.realized_by_ids {
            parents.entry(*hop).or_default().push(ConnectionId(index));
        }
    }
    let mut found = HashSet::from([id]);
    let mut queue = vec![id];
    while let Some(next) = queue.pop() {
        for parent in parents.get(&next).into_iter().flatten() {
            if found.insert(*parent) {
                queue.push(*parent);
            }
        }
    }
    found
}

/// The connections declared in the same scope as `id` or in a component inside
/// it. A `realized_by` entry of `id` reaches these in every copy of that scope.
fn declared_within_scope_of(model: &Model, id: ConnectionId) -> Vec<ConnectionId> {
    let system = model.systems.iter().find(|s| s.connections.contains(&id));
    let component = model
        .components
        .iter()
        .find(|c| c.connections.contains(&id));
    let (mut found, mut inside) = match (system, component) {
        (Some(system), _) => (system.connections.clone(), system.components.clone()),
        (None, Some(owner)) => (owner.connections.clone(), owner.children.clone()),
        (None, None) => return Vec::new(),
    };
    while let Some(next) = inside.pop() {
        if let Some(component) = model.component(next) {
            found.extend(&component.connections);
            inside.extend(&component.children);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ConnectionRef, DiagnosticCode};
    use crate::mutation::{ConnectionPatch, ModelOp, mutate_to_hcl};

    /// A client reaches a server through a router, and part of the server is
    /// modeled inside it. `rack` holds a second copy of the server.
    const NETWORK: &str = r#"
protocol "http" {}
protocol "ip" { encapsulates = ["http"] }
protocol "ethernet" {
  leaf = true
  encapsulates = ["http", "ip"]
}
protocol "audio" { leaf = true }

component "box" {
  leaf = true
  port "http" { protocol = "http" }
  port "ip" { protocol = "ip" }
  port "eth" { protocol = "ethernet" }
  port "jack" { protocol = "audio" }
}
component "server" {
  port "http" { protocol = "http" }
  port "ip" { protocol = "ip" }
  port "eth" { protocol = "ethernet" }
  port "jack" { protocol = "audio" }
  port "api" { external = true }
  instance "app" { source = "box" }
  instance "database" { source = "box" }
  connection "expose" {
    from = "./api"
    to   = "database/ip"
  }
  connection "query" {
    from = "app/http"
    to   = "database/http"
  }
  connection "patch-lead" {
    from = "app/eth"
    to   = "database/eth"
  }
}
component "rack" {
  instance "server" { source = "server" }
  instance "switch" { source = "box" }
  connection "rack-lead" {
    from = "switch/eth"
    to   = "server/eth"
  }
  connection "rack-request" {
    from = "switch/http"
    to   = "server/http"
  }
}
system "network" {
  instance "client" { source = "box" }
  instance "router" { source = "box" }
  instance "server" { source = "server" }
  instance "rack" { source = "rack" }
  connection "request" {
    from = "client/http"
    to   = "server/http"
    realized_by = []
  }
  connection "tunnel" {
    from = "client/ip"
    to   = "server/ip"
  }
  connection "page" {
    from = "client/http"
    to   = "server/http"
    realized_by = ["request"]
  }
  connection "cable-1" {
    from = "client/eth"
    to   = "router/eth"
  }
  connection "cable-2" {
    from = "router/eth"
    to   = "server/eth"
  }
  connection "cable-3" {
    from = "router/eth"
    to   = "rack/switch/eth"
  }
  connection "speaker" {
    from = "client/jack"
    to   = "server/jack"
  }
}
system "elsewhere" {
  instance "a" { source = "box" }
  instance "b" { source = "box" }
  connection "far" {
    from = "a/eth"
    to   = "b/eth"
  }
  connection "far-audio" {
    from = "a/jack"
    to   = "b/jack"
  }
  connection "mixed" {
    from = "a/http"
    to   = "b/ip"
  }
}
"#;

    fn network(request_realized_by: &str) -> Model {
        let list = format!("realized_by = [{request_realized_by}]");
        let result = crate::compile(&[crate::Source {
            filename: "main.hcl".into(),
            content: NETWORK.replacen("realized_by = []", &list, 1),
        }]);
        let errors: Vec<_> = result.diagnostics.iter().filter(|d| d.is_error()).collect();
        assert!(errors.is_empty(), "{errors:?}");
        result.model.expect("the network compiles")
    }

    fn connection(model: &Model, address: &str) -> ConnectionId {
        let index = model
            .connection_addresses()
            .iter()
            .position(|known| known == address);
        ConnectionId(index.expect(address))
    }

    /// The candidates for `address`, as `(address, fit)`.
    fn offered(model: &Model, address: &str) -> Vec<(String, RealizationFit)> {
        let addresses = model.connection_addresses();
        realization_candidates(model, connection(model, address))
            .into_iter()
            .map(|c| (addresses[c.connection.0].clone(), c.fit))
            .collect()
    }

    fn with_fit(offered: &[(String, RealizationFit)], fit: RealizationFit) -> Vec<&str> {
        offered
            .iter()
            .filter(|(_, other)| *other == fit)
            .map(|(address, _)| address.as_str())
            .collect()
    }

    /// Whether the compiler takes `added` as one more entry in the list of
    /// `parent`. `None` when no edit reaches `parent`: inside a definition, a
    /// nested instance is edited in the definition that it is made from.
    /// `hcl` is the source of `model`.
    fn accepted(
        model: &Model,
        hcl: &str,
        parent: ConnectionId,
        added: ConnectionId,
    ) -> Option<bool> {
        let reference = |id: ConnectionId| model.connection_ref(id).expect("a known connection");
        let ConnectionRef { scope_path, label } = reference(parent);
        let entries = model.connections[parent.0]
            .realized_by_ids
            .iter()
            .copied()
            .chain([added])
            .map(reference)
            .collect();
        let op = ModelOp::UpdateConnection {
            scope_path,
            label,
            patch: ConnectionPatch {
                realized_by: Some(entries),
                ..ConnectionPatch::default()
            },
        };
        match mutate_to_hcl("main.hcl", hcl, &op) {
            Ok(result) => result.applied.then_some(true),
            Err(_) => Some(false),
        }
    }

    #[test]
    fn a_connection_is_offered_exactly_when_the_compiler_accepts_it() {
        // `page` is realized by `request`, and `request` by `tunnel`.
        let model = network(r#""tunnel""#);
        let hcl = crate::serialize_model(&model);
        let addresses = model.connection_addresses();
        let ids: Vec<ConnectionId> = (0..addresses.len()).map(ConnectionId).collect();
        let mut answers = HashSet::new();
        for parent in &ids {
            let candidates = realization_candidates(&model, *parent);
            for added in &ids {
                let offered = candidates.iter().any(|c| c.connection == *added);
                let what = format!(
                    "`{}` realized by `{}`",
                    addresses[parent.0], addresses[added.0]
                );
                if model.connections[parent.0].realized_by_ids.contains(added) {
                    assert!(!offered, "listed twice: {what}");
                } else if let Some(accepted) = accepted(&model, &hcl, *parent, *added) {
                    assert_eq!(offered, accepted, "{what}");
                    answers.insert(accepted);
                }
            }
        }
        assert_eq!(answers.len(), 2, "the compiler takes some and refuses some");
    }

    #[test]
    fn the_fit_tells_the_warnings_apart() {
        let offered = offered(&network(""), "network/request");
        let fits: HashSet<String> = offered.iter().map(|(_, fit)| format!("{fit:?}")).collect();
        assert_eq!(fits.len(), 4, "every fit occurs: {fits:?}");
        for (added, fit) in offered {
            let entry = format!("\"/{added}\"");
            let hcl = NETWORK.replacen("realized_by = []", &format!("realized_by = [{entry}]"), 1);
            let result = crate::compile(&[crate::Source {
                filename: "main.hcl".into(),
                content: hcl,
            }]);
            let warned = |code: DiagnosticCode| {
                result
                    .diagnostics
                    .iter()
                    .any(|d| d.code == code && d.message.starts_with("connection `request`"))
            };
            assert_eq!(
                warned(DiagnosticCode::W021),
                fit == RealizationFit::CannotCarry,
                "{added} is {fit:?}"
            );
            if fit != RealizationFit::CannotCarry {
                assert_eq!(
                    warned(DiagnosticCode::W020),
                    fit != RealizationFit::CompletesRoute,
                    "{added} is {fit:?}"
                );
            }
        }
    }

    #[test]
    fn connections_that_bring_the_ends_closer_come_first() {
        use RealizationFit::{CannotCarry, CompletesRoute, ContinuesRoute, Elsewhere};

        // Nothing listed: a lower layer links both ends, a cable starts a route.
        let first = offered(&network(""), "network/request");
        assert_eq!(with_fit(&first, CompletesRoute), ["network/tunnel"]);
        assert_eq!(
            with_fit(&first, ContinuesRoute),
            ["network/cable-1", "network/cable-2"]
        );
        assert_eq!(
            with_fit(&first, Elsewhere),
            [
                "network/cable-3",
                "network/rack/rack-lead",
                "network/rack/rack-request",
                "network/rack/server/patch-lead",
                "network/rack/server/query",
                "network/server/patch-lead",
                "network/server/query",
            ]
        );
        assert_eq!(with_fit(&first, CannotCarry), ["network/speaker"]);
        assert!(
            first.is_sorted_by_key(|(_, fit)| *fit),
            "best fit first: {first:?}"
        );

        // From the router on, `cable-2` arrives and `cable-3` leads on.
        let second = offered(&network(r#""cable-1""#), "network/request");
        assert_eq!(
            with_fit(&second, CompletesRoute),
            ["network/cable-2", "network/tunnel"]
        );
        assert_eq!(with_fit(&second, ContinuesRoute), ["network/cable-3"]);

        // Linked already: only another route from end to end is worth a mention.
        let done = offered(&network(r#""cable-1", "cable-2""#), "network/request");
        assert_eq!(with_fit(&done, CompletesRoute), ["network/tunnel"]);
        assert_eq!(with_fit(&done, ContinuesRoute), Vec::<&str>::new());
    }

    #[test]
    fn without_a_protocol_only_the_route_counts() {
        let model = network("");
        assert_eq!(
            offered(&model, "elsewhere/mixed"),
            [
                ("elsewhere/far".to_owned(), RealizationFit::CompletesRoute),
                (
                    "elsewhere/far-audio".to_owned(),
                    RealizationFit::CompletesRoute
                ),
            ]
        );
    }

    #[test]
    fn a_connection_back_to_its_own_component_can_take_a_detour() {
        use RealizationFit::{CompletesRoute, ContinuesRoute};
        let offered = |list: &str| {
            let result = crate::compile(&[crate::Source {
                filename: "main.hcl".into(),
                content: format!(
                    r#"
protocol "http" {{}}
protocol "ethernet" {{
  leaf = true
  encapsulates = ["http"]
}}
component "box" {{
  leaf = true
  port "http" {{ protocol = "http" }}
  port "eth" {{ protocol = "ethernet" }}
}}
system "s" {{
  instance "server" {{ source = "box" }}
  instance "switch" {{ source = "box" }}
  connection "call" {{
    from = "server/http"
    to   = "server/http"
    realized_by = [{list}]
  }}
  connection "loopback" {{
    from = "server/eth"
    to   = "server/eth"
  }}
  connection "out" {{
    from = "server/eth"
    to   = "switch/eth"
  }}
  connection "back" {{
    from = "switch/eth"
    to   = "server/eth"
  }}
}}
"#
                ),
            }]);
            offered(&result.model.expect("it compiles"), "s/call")
        };
        let first = offered("");
        assert_eq!(with_fit(&first, CompletesRoute), ["s/loopback"]);
        assert_eq!(with_fit(&first, ContinuesRoute), ["s/back", "s/out"]);

        let second = offered(r#""out""#);
        assert_eq!(with_fit(&second, CompletesRoute), ["s/back", "s/loopback"]);
    }
}
