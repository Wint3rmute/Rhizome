//! The warnings of the project that concern the connections of a breakdown.

use super::Breakdown;
use rhizome_core::{ConnectionEndpoint, SourceLocation};
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// The warnings that a breakdown shows, by the codes they have.
const CODES: [&str; 7] = ["W008", "W009", "W014", "W019", "W020", "W021", "W022"];

/// A warning of the project, as the compiler gave it.
#[derive(Clone, Copy, Debug)]
pub struct Finding<'a> {
    /// Such as `W020`.
    pub code: &'a str,
    /// The file it is about, if any.
    pub file: Option<&'a str>,
    /// The line of the block it is about, if any.
    pub line: Option<u32>,
    /// What it says.
    pub message: &'a str,
}

/// A warning about a connection of a breakdown.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(tsify::Tsify))]
#[cfg_attr(feature = "typescript", tsify(type_prefix = "Breakdown"))]
pub struct Check {
    /// The index of the hop it is about: the first use of its connection.
    pub hop: usize,
    /// Such as `W020`.
    pub code: String,
    /// The line it is about.
    pub line: u32,
    /// What it says, about this connection rather than one declared on the
    /// same line.
    pub message: String,
}

type Place = (String, u32);

fn place(at: &SourceLocation) -> Place {
    (at.file.display().to_string(), at.line)
}

impl Breakdown<'_> {
    /// The `findings` that concern a connection of the breakdown, each with
    /// the first hop of that connection. Several instances share one
    /// declaration, so a warning about the declaration is said once, in words
    /// about the hop rather than about another instance.
    #[must_use]
    pub fn checks(&self, findings: &[Finding<'_>]) -> Vec<Check> {
        let model = self.model;
        let mut seen_connections = HashSet::new();
        // The first hop of each connection, by the places that declare it,
        // its protocol and the ports at its ends.
        let mut at: HashMap<Place, Vec<usize>> = HashMap::new();
        let mut ports: HashMap<Place, String> = HashMap::new();
        for hop in self
            .hops
            .iter()
            .filter(|hop| seen_connections.insert(hop.connection))
        {
            let mut places = vec![hop.declared.location.as_ref().map(place)];
            let protocol = model
                .connection_protocol(hop.connection)
                .and_then(|id| model.protocol(id));
            places.push(protocol.and_then(|p| p.location.as_ref().map(place)));
            for end in [&hop.declared.from, &hop.declared.to] {
                let Some(port) = terminal(model, end) else {
                    continue;
                };
                let Some(spot) = port.location.as_ref().map(place) else {
                    continue;
                };
                ports.insert(
                    spot.clone(),
                    format!(
                        "Port `{}` references undefined protocol `{}`.",
                        port.label, port.protocol
                    ),
                );
                places.push(Some(spot));
            }
            let mut unique = HashSet::new();
            for spot in places.into_iter().flatten() {
                if unique.insert(spot.clone()) {
                    at.entry(spot).or_default().push(hop.index);
                }
            }
        }
        let mut said = HashSet::new();
        let mut checks = Vec::new();
        for finding in findings {
            if !CODES.contains(&finding.code) {
                continue;
            }
            let (Some(file), Some(line)) = (finding.file, finding.line) else {
                continue;
            };
            let spot = (file.to_owned(), line);
            let Some((&first, affected)) =
                at.get(&spot).and_then(|hops| Some((hops.first()?, hops)))
            else {
                continue;
            };
            // W020 and W014 name another instance: they are said in words
            // of their own, once.
            let own_words = matches!(finding.code, "W020" | "W014");
            let key = (
                spot.clone(),
                finding.code,
                (!own_words).then_some(finding.message),
            );
            if !said.insert(key) {
                continue;
            }
            let check = |hop: usize, message: String| Check {
                hop,
                code: finding.code.to_owned(),
                line,
                message,
            };
            if finding.code == "W020" {
                checks.extend(
                    affected
                        .iter()
                        .filter_map(|&hop| self.gap(hop).map(|message| check(hop, message))),
                );
            } else {
                let message = match finding.code {
                    "W014" => ports.get(&spot).cloned(),
                    _ => None,
                };
                checks.push(check(
                    first,
                    message.unwrap_or_else(|| finding.message.to_owned()),
                ));
            }
        }
        checks
    }

    /// What W020 says about the hop at `index`: which of the hops that realize
    /// it are not on the way between its ends. `None` if all are.
    fn gap(&self, index: usize) -> Option<String> {
        let hop = self.hops.get(index)?;
        let missing: Vec<_> = hop
            .children
            .iter()
            .filter_map(|&child| self.hops.get(child))
            .filter(|child| !child.on_route)
            .collect();
        if missing.is_empty() {
            return None;
        }
        let key =
            |end: &ConnectionEndpoint| self.keys.get(end.component.0).cloned().unwrap_or_default();
        let ends = format!(
            "`{}` and `{}`",
            key(&hop.declared.from),
            key(&hop.declared.to)
        );
        Some(if missing.len() == hop.children.len() {
            format!(
                "The hops of `{}` leave a gap between {ends}.",
                path(&hop.address)
            )
        } else {
            let names: Vec<_> = missing
                .iter()
                .map(|child| format!("`{}`", path(&child.address)))
                .collect();
            format!("No route between {ends} uses {}.", names.join(", "))
        })
    }
}

/// The port that `end` names, or the one that it stands in for.
fn terminal<'m>(
    model: &'m rhizome_core::Model,
    end: &ConnectionEndpoint,
) -> Option<&'m rhizome_core::Port> {
    let port = model.port(end.port?)?;
    port.inferred_from.map_or(Some(port), |id| model.port(id))
}

/// An address without the system in front, as lists show it.
fn path(address: &str) -> &str {
    address.split_once('/').map_or(address, |(_, rest)| rest)
}
