//! Routes through a `realized_by` list (`SPEC.md` §4, Realization Validation).
//!
//! The connections realizing a parent have to link the parent's two ends, and
//! each of them has to be on a route between those ends. A route follows
//! connections in either direction and uses each of them at most once.

use super::RealizationFit;
use crate::model::{ComponentId, ComponentParent, Connection, ConnectionId, Model};
use std::collections::{HashMap, HashSet};
use std::hash::Hash;

/// One parent's endpoints after applying the containment rule for its list.
#[derive(Debug, serde::Serialize)]
pub struct RealizationRoute {
    /// Place of the parent's declared source.
    pub from: ComponentId,
    /// Place of the parent's declared destination.
    pub to: ComponentId,
    /// One record per resolved entry, in declaration order.
    pub hops: Vec<RealizationHop>,
}

/// A hop's endpoints and checks are relative to the parent using it.
#[derive(Debug, serde::Serialize)]
pub struct RealizationHop {
    /// Index in the connection arena.
    pub connection: ConnectionId,
    /// Source place in this route.
    pub from: ComponentId,
    /// Destination place in this route.
    pub to: ComponentId,
    /// Whether a route can pass through this hop (W020).
    pub on_route: bool,
    /// Whether this hop can carry its parent (W021). Absent when untyped.
    pub compatible: Option<bool>,
}

/// The compiler's route and carrier checks for a diagram. No route can be
/// drawn if the parent, any hop or their endpoint components did not resolve.
#[must_use]
pub fn realization_route(model: &Model, id: ConnectionId) -> Option<RealizationRoute> {
    let parent = model.connection(id)?;
    let ids = &parent.realized_by_ids;
    let (edges, from, to) = places(model, parent, ids)?;
    let membership = on_route(&edges, from, to);
    let payload = model.connection_protocol(id);
    let hops = ids
        .iter()
        .zip(edges)
        .zip(membership)
        .map(|((&connection, (from, to)), on_route)| RealizationHop {
            connection,
            from,
            to,
            on_route,
            compatible: payload
                .zip(model.connection_protocol(connection))
                .map(|(p, q)| super::carries(model, q, p)),
        })
        .collect();
    Some(RealizationRoute { from, to, hops })
}

/// The connections realizing `parent` that are on no route from its `from` to
/// its `to` component, in declaration order. All of them when there is no such
/// route.
///
/// Empty when an endpoint did not resolve: that is an error of its own, and the
/// routes cannot be judged without it.
pub(super) fn off_route(model: &Model, parent: &Connection) -> Vec<ConnectionId> {
    let hops = &parent.realized_by_ids;
    let Some((edges, from, to)) = places(model, parent, hops) else {
        return Vec::new();
    };
    hops.iter()
        .zip(on_route(&edges, from, to))
        .filter(|(_, on_route)| !on_route)
        .map(|(id, _)| *id)
        .collect()
}

/// How far `hop` would bring the two ends of `parent` together if it joined the
/// connections realizing it.
pub(super) fn fit(model: &Model, parent: &Connection, hop: ConnectionId) -> RealizationFit {
    let mut hops = parent.realized_by_ids.clone();
    hops.push(hop);
    let Some((edges, from, to)) = places(model, parent, &hops) else {
        return RealizationFit::Elsewhere;
    };
    let Some((&(start, end), listed)) = edges.split_last() else {
        return RealizationFit::Elsewhere;
    };
    // A hop inside one place, such as between two parts of the server, counts as
    // on a route through that place. It brings the two ends no closer, though.
    let stays = start == end && from != to;
    if !stays && on_route(&edges, from, to).last() == Some(&true) {
        return RealizationFit::CompletesRoute;
    }
    let linked = on_route(listed, from, to).contains(&true);
    let leads_on = |side: ComponentId| {
        let reached = reached(listed, side);
        reached.contains(&start) != reached.contains(&end)
    };
    if !linked && (leads_on(from) || leads_on(to)) {
        RealizationFit::ContinuesRoute
    } else {
        RealizationFit::Elsewhere
    }
}

/// An edge between the places of a connection's `from` and `to` endpoints.
type Edge = (ComponentId, ComponentId);

/// `hops` as edges between places, and the places of `parent`'s two ends.
/// `None` when an endpoint did not resolve.
fn places(
    model: &Model,
    parent: &Connection,
    hops: &[ConnectionId],
) -> Option<(Vec<Edge>, ComponentId, ComponentId)> {
    let ends = |connection: &Connection| (connection.from.component, connection.to.component);
    let hops: Vec<Edge> = hops
        .iter()
        .map(|id| model.connection(*id).map(ends))
        .collect::<Option<_>>()?;
    let named: HashSet<ComponentId> = hops
        .iter()
        .chain([&ends(parent)])
        .flat_map(|(from, to)| [*from, *to])
        .collect();
    if named.iter().any(|id| model.component(*id).is_none()) {
        return None;
    }
    let place = |(from, to): Edge| (place(model, &named, from), place(model, &named, to));
    let (from, to) = place(ends(parent));
    Some((hops.into_iter().map(place).collect(), from, to))
}

/// The place an endpoint on `component` counts as: the outermost component in
/// `named` that is `component` or contains it.
///
/// `named` holds the endpoints of the parent and of all its hops. One of them
/// on `server` stands for all of `server`, so everything inside is the same
/// place. Without one, `server/app` and `server/database` are two places.
fn place(model: &Model, named: &HashSet<ComponentId>, component: ComponentId) -> ComponentId {
    let mut place = component;
    let mut current = component;
    while let Some(ComponentParent::Component(parent)) =
        model.component(current).and_then(|c| c.parent)
    {
        if named.contains(&parent) {
            place = parent;
        }
        current = parent;
    }
    place
}

/// For each edge, whether it is on a route from `from` to `to`.
///
/// An extra edge between `to` and `from` closes every route into a loop, so an
/// edge is on a route exactly when some loop holds both it and the extra edge.
/// Those are the edges between places that no single edge cuts off from `from`.
/// They are found by crossing every edge once, depth-first from `from`: one can
/// get back from such a place by following edges only the way they were crossed.
/// This takes time linear in the number of edges.
fn on_route<P: Copy + Eq + Hash>(edges: &[(P, P)], from: P, to: P) -> Vec<bool> {
    let mut uncrossed: HashMap<P, Vec<(usize, P)>> = HashMap::new();
    for (index, (a, b)) in edges.iter().copied().chain([(to, from)]).enumerate() {
        uncrossed.entry(a).or_default().push((index, b));
        uncrossed.entry(b).or_default().push((index, a));
    }

    let mut crossed: HashSet<usize> = HashSet::new();
    let mut crossed_from: HashMap<P, Vec<P>> = HashMap::new();
    let mut seen = HashSet::from([from]);
    let mut path = vec![from];
    while let Some(&here) = path.last() {
        let Some((index, there)) = uncrossed.get_mut(&here).and_then(Vec::pop) else {
            path.pop();
            continue;
        };
        if !crossed.insert(index) {
            continue;
        }
        crossed_from.entry(there).or_default().push(here);
        if seen.insert(there) {
            path.push(there);
        }
    }

    let mut gets_back = HashSet::from([from]);
    let mut queue = vec![from];
    while let Some(here) = queue.pop() {
        for &previous in crossed_from.get(&here).into_iter().flatten() {
            if gets_back.insert(previous) {
                queue.push(previous);
            }
        }
    }

    edges
        .iter()
        .map(|(a, b)| [to, *a, *b].iter().all(|place| gets_back.contains(place)))
        .collect()
}

/// The places that `edges` connect to `start`, including `start` itself.
fn reached<P: Copy + Eq + Hash>(edges: &[(P, P)], start: P) -> HashSet<P> {
    let mut reached = HashSet::from([start]);
    loop {
        let before = reached.len();
        for (a, b) in edges {
            if reached.contains(a) || reached.contains(b) {
                reached.extend([*a, *b]);
            }
        }
        if reached.len() == before {
            return reached;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// [`on_route`] by its definition: walks every route from `from`, crossing
    /// each edge at most once, and marks the edges of those that end on `to`.
    fn on_route_by_walking(edges: &[(u8, u8)], from: u8, to: u8) -> Vec<bool> {
        fn walk(edges: &[(u8, u8)], here: u8, to: u8, used: &mut Vec<usize>, found: &mut [bool]) {
            if here == to {
                for &index in used.iter() {
                    found[index] = true;
                }
            }
            for (index, &(a, b)) in edges.iter().enumerate() {
                if used.contains(&index) {
                    continue;
                }
                for (start, end) in [(a, b), (b, a)] {
                    if start == here {
                        used.push(index);
                        walk(edges, end, to, used, found);
                        used.pop();
                    }
                }
            }
        }
        let mut found = vec![false; edges.len()];
        walk(edges, from, to, &mut Vec::new(), &mut found);
        found
    }

    /// Every list of up to `len` edges between `places` places.
    fn edge_lists(places: u8, len: usize) -> Vec<Vec<(u8, u8)>> {
        let edges: Vec<(u8, u8)> = (0..places)
            .flat_map(|a| (a..places).map(move |b| (a, b)))
            .collect();
        let mut lists = vec![Vec::new()];
        let mut longest = lists.clone();
        for _ in 0..len {
            longest = longest
                .iter()
                .flat_map(|list| {
                    // Lists that differ only in order are the same graph.
                    let least = list.last().copied().unwrap_or((0, 0));
                    edges
                        .iter()
                        .filter(move |edge| **edge >= least)
                        .map(|edge| {
                            let mut list = list.clone();
                            list.push(*edge);
                            list
                        })
                })
                .collect();
            lists.extend(longest.iter().cloned());
        }
        lists
    }

    #[test]
    fn on_route_agrees_with_walking_every_route() {
        let mut graphs = edge_lists(4, 5);
        graphs.extend(edge_lists(5, 4));
        for edges in graphs {
            for (from, to) in [(0, 1), (0, 0)] {
                assert_eq!(
                    on_route(&edges, from, to),
                    on_route_by_walking(&edges, from, to),
                    "from {from} to {to} over {edges:?}"
                );
            }
        }
    }

    #[test]
    fn on_route_handles_a_chain_of_many_hops() {
        let edges: Vec<(usize, usize)> = (0..50_000).map(|i| (i, i + 1)).collect();
        assert!(on_route(&edges, 0, 50_000).iter().all(|on_route| *on_route));
        assert!(!on_route(&edges, 0, 50_001).iter().any(|on_route| *on_route));
    }
}
