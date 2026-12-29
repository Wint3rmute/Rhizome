//! The columns and rows of a breakdown. A column is a visit to a place of the
//! route, with the box of that component at the top. A hop runs between the
//! columns of its two ends, in a row below the hop that it realizes.

use super::{Breakdown, Hop};
use rhizome_core::ComponentId;
use std::collections::{HashMap, HashSet};

/// Where the hops of a breakdown go.
#[derive(Debug)]
pub(crate) struct Layout<'a> {
    pub(crate) columns: Vec<Column>,
    /// The hops, layer by layer.
    pub(crate) hops: Vec<Placed<'a>>,
    pub(crate) rows: usize,
}

/// A visit to a place.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Column {
    pub(crate) place: ComponentId,
    /// How many columns for the same place were there before it.
    pub(crate) earlier: usize,
    /// The last row with a hop that starts or ends here.
    pub(crate) last_row: usize,
}

/// A hop with its place in the drawing.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Placed<'a> {
    pub(crate) hop: &'a Hop<'a>,
    /// The column that it starts at, counted from the left.
    pub(crate) from: usize,
    /// The column that it ends at.
    pub(crate) to: usize,
    pub(crate) row: usize,
    /// The hops that realize it are drawn below it.
    pub(crate) expanded: bool,
}

/// The columns while more are added, numbered in the order in which they came.
#[derive(Default)]
struct Columns {
    places: Vec<ComponentId>,
    /// The column to the left of each.
    before: Vec<Option<usize>>,
    /// The columns in the order in which hops use them. That stays the same
    /// when a drawing has more layers.
    used: Vec<usize>,
}

/// A hop between two [`Columns`].
struct Span<'a> {
    hop: &'a Hop<'a>,
    from: usize,
    to: usize,
    /// It runs from right to left.
    back: bool,
}

/// A step along a route: the hop that it takes and the place that it leads to.
type Step<'a> = (&'a Hop<'a>, ComponentId);

impl<'a> Layout<'a> {
    /// Places the first `layers` layers of `breakdown`.
    pub(crate) fn new(breakdown: &'a Breakdown<'a>, layers: usize) -> Self {
        let mut columns = Columns::default();
        let mut levels = Vec::new();
        let mut level: Vec<Span<'a>> = Vec::new();
        let last = breakdown.hops.first().map(|hop| {
            let [from, to] = hop.ends.map(|place| columns.add(place));
            columns.insert(&[from], to);
            columns.used.push(to);
            level.push(Span {
                hop,
                from,
                to,
                back: false,
            });
            to
        });
        while !level.is_empty() {
            let mut next = Vec::new();
            for span in level.iter().filter(|span| span.hop.expands(layers)) {
                // The end of a route can be all of a server, when the one above
                // it ends at an application in there.
                for (column, place) in [span.from, span.to].into_iter().zip(span.hop.ends) {
                    if let Some(shown) = columns.places.get_mut(column)
                        && breakdown.is_inside(*shown, place)
                    {
                        *shown = place;
                    }
                }
                let children = breakdown.children(span.hop);
                next.extend(match single_way(&children, span.hop.ends) {
                    Some(way) => columns.one_by_one(span, &way),
                    None => columns.side_by_side(span, &children),
                });
            }
            levels.push(std::mem::replace(&mut level, next));
        }
        columns.with_rows(last, &levels, layers)
    }
}

impl Hop<'_> {
    /// Whether the hops that realize it are drawn below it, when a drawing has
    /// `layers` layers.
    pub(crate) const fn expands(&self, layers: usize) -> bool {
        self.depth < layers && !self.children.is_empty()
    }

    /// The place that it leads to from `here`. A route can use it either way.
    fn leads_to(&self, here: ComponentId) -> ComponentId {
        if self.from == here {
            self.to
        } else {
            self.from
        }
    }
}

impl Columns {
    /// A new column, which has no neighbours yet.
    fn add(&mut self, place: ComponentId) -> usize {
        self.places.push(place);
        self.before.push(None);
        self.places.len().saturating_sub(1)
    }

    /// Puts `new` columns to the left of another.
    fn insert(&mut self, new: &[usize], right: usize) {
        let mut previous = self.before.get(right).copied().flatten();
        for &column in new.iter().chain([&right]) {
            if let Some(before) = self.before.get_mut(column) {
                *before = previous;
            }
            previous = Some(column);
        }
        self.used.extend(new);
    }

    /// Places the hops that realize `span` one after the other, with a column
    /// for each visit to a place on the way.
    fn one_by_one<'a>(&mut self, span: &Span<'a>, way: &[Step<'a>]) -> Vec<Span<'a>> {
        let mut inside = Vec::new();
        let mut here = span.from;
        let mut spans = Vec::with_capacity(way.len());
        for (i, &(hop, place)) in way.iter().enumerate() {
            let there = if i.saturating_add(1) == way.len() {
                span.to
            } else {
                let column = self.add(place);
                inside.push(column);
                column
            };
            // A hop within a place arrives where it left.
            let forward = hop.to == place;
            let (from, to) = if forward {
                (here, there)
            } else {
                (there, here)
            };
            spans.push(Span {
                hop,
                from,
                to,
                back: forward == span.back,
            });
            here = there;
        }
        if span.back {
            inside.reverse();
        }
        self.insert(&inside, if span.back { span.from } else { span.to });
        spans
    }

    /// Places the hops that realize `span` when they are parallel to each other
    /// or have gaps between them. They share a column for each place.
    fn side_by_side<'a>(&mut self, span: &Span<'a>, hops: &[&'a Hop<'a>]) -> Vec<Span<'a>> {
        let [mut start, mut end] = span.hop.ends;
        let (mut left, mut right) = (span.from, span.to);
        if span.back {
            (start, end) = (end, start);
            (left, right) = (right, left);
        }
        let mut columns = HashMap::from([(start, left), (end, right)]);
        let mut inside = Vec::new();
        for place in places_from(start, end, hops) {
            columns.entry(place).or_insert_with(|| {
                let column = self.add(place);
                inside.push(column);
                column
            });
        }

        // A hop within a place gets a second column, next to the first.
        let mut second: HashMap<usize, usize> = HashMap::new();
        for hop in hops.iter().filter(|hop| hop.from == hop.to) {
            if let Some(&column) = columns.get(&hop.from)
                && let Some(&place) = self.places.get(column)
            {
                second.entry(column).or_insert_with(|| self.add(place));
            }
        }
        let mut order = vec![left];
        order.extend(second.get(&left));
        for column in &inside {
            order.push(*column);
            order.extend(second.get(column));
        }
        order.extend(second.get(&right));
        order.push(right);
        let position: HashMap<usize, usize> = order
            .iter()
            .enumerate()
            .map(|(i, column)| (*column, i))
            .collect();

        let spans = hops.iter().filter_map(|&hop| {
            let (mut from, mut to) = (*columns.get(&hop.from)?, *columns.get(&hop.to)?);
            if from == to {
                let other = *second.get(&from)?;
                if (from == right) == span.back {
                    to = other;
                } else {
                    from = other;
                }
            }
            let back = position.get(&from) > position.get(&to);
            Some(Span {
                hop,
                from,
                to,
                back,
            })
        });
        let spans = spans.collect();
        let between = order.len().saturating_sub(1);
        self.insert(order.get(1..between).unwrap_or_default(), right);
        spans
    }

    /// Numbers the columns from the left, the last one being `last`, and gives
    /// every hop a row. Hops of a layer share a row when they are beside each
    /// other.
    fn with_rows<'a>(
        self,
        last: Option<usize>,
        levels: &[Vec<Span<'a>>],
        layers: usize,
    ) -> Layout<'a> {
        let mut visits: HashMap<ComponentId, usize> = HashMap::new();
        let mut earlier = vec![0; self.places.len()];
        for &column in &self.used {
            if let (Some(place), Some(earlier)) = (self.places.get(column), earlier.get_mut(column))
            {
                let visits = visits.entry(*place).or_default();
                *earlier = *visits;
                *visits = visits.saturating_add(1);
            }
        }
        let mut order: Vec<usize> =
            std::iter::successors(last, |column| self.before.get(*column).copied().flatten())
                .collect();
        order.reverse();
        let mut position = vec![0; self.places.len()];
        for (i, column) in order.iter().enumerate() {
            if let Some(position) = position.get_mut(*column) {
                *position = i;
            }
        }
        let mut columns: Vec<Column> = order
            .iter()
            .filter_map(|&column| {
                Some(Column {
                    place: *self.places.get(column)?,
                    earlier: *earlier.get(column)?,
                    last_row: 0,
                })
            })
            .collect();

        let mut hops: Vec<Placed<'a>> = Vec::new();
        let mut rows = 0_usize;
        for level in levels {
            let mut level: Vec<Placed<'a>> = level
                .iter()
                .filter_map(|span| {
                    Some(Placed {
                        hop: span.hop,
                        from: *position.get(span.from)?,
                        to: *position.get(span.to)?,
                        row: 0,
                        expanded: span.hop.expands(layers),
                    })
                })
                .collect();
            level.sort_by_key(|hop| (hop.left(), std::cmp::Reverse(hop.right())));
            // Where the last hop of each row ends.
            let mut taken: Vec<usize> = Vec::new();
            for hop in &mut level {
                let free = taken.iter().position(|end| *end <= hop.left());
                let row = free.unwrap_or(taken.len());
                match taken.get_mut(row) {
                    Some(end) => *end = hop.right(),
                    None => taken.push(hop.right()),
                }
                hop.row = rows.saturating_add(row);
                for column in [hop.from, hop.to] {
                    if let Some(column) = columns.get_mut(column) {
                        column.last_row = column.last_row.max(hop.row);
                    }
                }
            }
            rows = rows.saturating_add(taken.len());
            hops.append(&mut level);
        }
        Layout {
            columns,
            hops,
            rows,
        }
    }
}

impl Placed<'_> {
    pub(crate) fn left(&self) -> usize {
        self.from.min(self.to)
    }

    pub(crate) fn right(&self) -> usize {
        self.from.max(self.to)
    }

    /// How many columns it goes on.
    pub(crate) const fn span(&self) -> usize {
        self.from.abs_diff(self.to)
    }
}

/// The hops of `breakdown` as a list shows them. Each part of the route stays
/// together and is read from its own start. Hops that are parallel or have gaps
/// between them keep the order in which they are declared.
pub(crate) fn list(breakdown: &mut Breakdown<'_>) -> Vec<usize> {
    let mut directions = Vec::new();
    let mut list = Vec::with_capacity(breakdown.hops.len());
    // What is still to be added, the next one last.
    let mut pending: Vec<&Hop<'_>> = breakdown.hops.first().into_iter().collect();
    while let Some(hop) = pending.pop() {
        list.push(hop.index);
        let children = breakdown.children(hop);
        match single_way(&children, hop.ends) {
            Some(way) => {
                for (child, destination) in way.into_iter().rev() {
                    directions.push((child.index, child.to != destination));
                    pending.push(child);
                }
            }
            None => pending.extend(children.iter().rev()),
        }
    }
    for (index, reversed) in directions {
        if let Some(hop) = breakdown.hops.get_mut(index) {
            hop.reversed = Some(reversed);
        }
    }
    list
}

/// The way from the first of `ends` to the other that uses each of `hops` once.
///
/// There is none if some hop is off the route, or if there are parallel ways.
/// One could go through three of those there, back and there again. In a real
/// detour, by contrast, the way comes back to a place before it goes on to one
/// that it visits again later. So the stretches between two visits to a place
/// lie inside each other or apart, and never cross.
fn single_way<'a>(hops: &[&'a Hop<'a>], ends: [ComponentId; 2]) -> Option<Vec<Step<'a>>> {
    if hops.is_empty() || !hops.iter().all(|hop| hop.on_route) {
        return None;
    }
    let [start, end] = ends;
    // The hops that are left at each place, the next one last. A hop that
    // starts there comes before one that ends there.
    let mut left: HashMap<ComponentId, Vec<&Hop<'_>>> = HashMap::new();
    for hop in hops.iter().rev() {
        left.entry(hop.to).or_default().push(hop);
    }
    for hop in hops.iter().rev() {
        left.entry(hop.from).or_default().push(hop);
    }
    // The way enters and leaves each place equally often, except at its ends.
    let odd = |place: ComponentId| start != end && (place == start || place == end);
    if !left
        .iter()
        .all(|(place, hops)| hops.len() % 2 == usize::from(odd(*place)))
    {
        return None;
    }

    // Hierholzer's algorithm: go on while there is a hop to take, then step
    // back to the last place that has one left. The way comes out backwards.
    let mut used = HashSet::new();
    let mut path: Vec<(ComponentId, Option<&Hop<'_>>)> = vec![(start, None)];
    let mut way = Vec::with_capacity(hops.len().saturating_add(1));
    while let Some(&(here, by)) = path.last() {
        match left.get_mut(&here).and_then(Vec::pop) {
            None => {
                way.push((here, by));
                path.pop();
            }
            Some(hop) if used.insert(hop.index) => path.push((hop.leads_to(here), Some(hop))),
            Some(_) => {}
        }
    }
    if used.len() != hops.len() || way.first().is_none_or(|(place, _)| *place != end) {
        return None;
    }
    way.reverse();

    let last_visit: HashMap<ComponentId, usize> = way
        .iter()
        .enumerate()
        .map(|(i, (place, _))| (*place, i))
        .collect();
    let mut returns: Vec<usize> = Vec::new();
    for (i, (place, _)) in way.iter().enumerate() {
        let last = *last_visit.get(place)?;
        let outer = returns.last().copied();
        if outer.is_some_and(|outer| last > outer) {
            return None;
        }
        if outer == Some(i) {
            returns.pop();
        } else if last > i && outer != Some(last) {
            returns.push(last);
        }
    }
    Some(
        way.into_iter()
            .filter_map(|(place, by)| Some((by?, place)))
            .collect(),
    )
}

/// The places that `hops` join, apart from `end`: first those that can be
/// reached from `start`, then the others.
fn places_from(start: ComponentId, end: ComponentId, hops: &[&Hop<'_>]) -> Vec<ComponentId> {
    let mut neighbours: HashMap<ComponentId, Vec<ComponentId>> = HashMap::new();
    let mut seeds = vec![start];
    for hop in hops {
        for here in [hop.from, hop.to] {
            seeds.push(here);
            let there = neighbours.entry(here).or_default();
            there.push(hop.leads_to(here));
        }
    }
    let mut places = Vec::new();
    let mut seen = HashSet::from([end]);
    for seed in seeds {
        let mut pending = vec![seed];
        while let Some(place) = pending.pop() {
            if seen.insert(place) {
                places.push(place);
                pending.extend(neighbours.get(&place).into_iter().flatten());
            }
        }
    }
    places
}

#[cfg(test)]
mod tests {
    use super::super::samples::{NESTED, WARNINGS, breakdown, edited, homelab, model};
    use super::*;
    use rhizome_core::{ConnectionId, Model};
    use std::fmt::Write as _;

    const PLACES: &str = r#"
        component "box" {
          port "p" {}
        }
        system "net" {
          instance "a" { source = "box" }
          instance "b" { source = "box" }
          instance "c" { source = "box" }
          instance "d" { source = "box" }
    "#;

    /// A connection from `a` to `b` that is realized by one for each of
    /// `edges`: "ac" is one from `a` to `c`.
    fn route(edges: &[&str]) -> Model {
        let labels: Vec<String> = (0..)
            .zip(edges)
            .map(|(i, edge)| format!("{edge}{i}"))
            .collect();
        let mut main = PLACES.to_owned();
        let mut connect = |label: &str, edge: &str, hops: &[String]| {
            let (from, to) = edge.split_at(1);
            writeln!(main, "connection \"{label}\" {{").unwrap();
            writeln!(main, "from = \"{from}/p\"\nto = \"{to}/p\"").unwrap();
            writeln!(main, "realized_by = {hops:?}\n}}").unwrap();
        };
        connect("top", "ab", &labels);
        for (label, edge) in labels.iter().zip(edges) {
            connect(label, edge, &[]);
        }
        main.push('}');
        model(&main)
    }

    /// The last letter of the component in each column, and each hop with the
    /// columns of its ends and its row.
    fn drawn(
        model: &Model,
        label: &str,
        layers: usize,
    ) -> (String, Vec<(String, usize, usize, usize)>) {
        let breakdown = breakdown(model, label);
        let layout = Layout::new(&breakdown, layers);
        let places = layout.columns.iter().map(|column| {
            let key = breakdown.key(column.place);
            key.chars().last().unwrap()
        });
        let hops = layout.hops.iter().map(|placed| {
            let label = placed.hop.declared.label.clone();
            (label, placed.from, placed.to, placed.row)
        });
        (places.collect(), hops.collect())
    }

    fn drawn_route(edges: &[&str]) -> (String, Vec<(usize, usize, usize)>) {
        let (places, hops) = drawn(&route(edges), "top", usize::MAX);
        let hops = hops.into_iter().skip(1);
        (
            places,
            hops.map(|(_, from, to, row)| (from, to, row)).collect(),
        )
    }

    #[test]
    fn a_route_can_pass_a_place_twice() {
        let model = model(&homelab());
        let breakdown = breakdown(&model, "photos");
        let layout = Layout::new(&breakdown, usize::MAX);
        let columns = layout.columns.iter().map(|column| {
            let name = super::super::within_root(breakdown.key(column.place));
            (name, column.earlier, column.last_row)
        });
        assert_eq!(
            columns.collect::<Vec<_>>(),
            [
                ("laptop", 0, 4),
                ("router", 0, 4),
                ("internet", 0, 4),
                ("ovh", 0, 4),
                ("internet", 1, 4),
                ("router", 1, 4),
                ("thinkcentre", 0, 4),
            ]
        );
        assert_eq!(layout.rows, 5);
        // The way back runs against the declared direction.
        let uplinks = layout.hops.iter().filter(|placed| placed.hop.shared);
        let columns: Vec<_> = uplinks.map(|hop| (hop.from, hop.to)).collect();
        assert_eq!(columns, [(1, 2), (2, 3), (4, 3), (5, 4)]);
    }

    #[test]
    fn a_drawing_can_leave_out_the_lower_layers() {
        let model = model(&homelab());
        let layers = |layers| {
            let (places, hops) = drawn(&model, "photos", layers);
            (places.len(), hops.len())
        };
        assert_eq!(
            [1, 2, 3, 4, 5, 6].map(layers),
            [(2, 1), (2, 2), (3, 4), (3, 6), (7, 12), (7, 12)]
        );
        let breakdown = breakdown(&model, "photos");
        let layout = Layout::new(&breakdown, 2);
        let expanded: Vec<bool> = layout.hops.iter().map(|hop| hop.expanded).collect();
        assert_eq!(expanded, [true, false]);
    }

    #[test]
    fn hops_follow_each_other_in_the_order_of_the_route() {
        let (places, hops) = drawn_route(&["cb", "ac"]);
        assert_eq!(places, "acb");
        assert_eq!(hops, [(0, 1, 1), (1, 2, 1)]);
        // Declared from the far end.
        assert_eq!(
            drawn_route(&["bc", "ca"]),
            ("acb".to_owned(), vec![(1, 0, 1), (2, 1, 1)])
        );
    }

    #[test]
    fn a_detour_visits_its_junction_twice() {
        for edges in [["ac", "cb", "cd", "dc"], ["ac", "cb", "dc", "cd"]] {
            let (places, hops) = drawn_route(&edges);
            assert_eq!(places, "acdcb");
            assert_eq!(hops, [(0, 1, 1), (1, 2, 1), (2, 3, 1), (3, 4, 1)]);
        }
    }

    #[test]
    fn a_hop_within_a_place_leads_from_one_column_to_the_next() {
        let (places, hops) = drawn_route(&["ac", "cc", "cb"]);
        assert_eq!(places, "accb");
        assert_eq!(hops, [(0, 1, 1), (1, 2, 1), (2, 3, 1)]);
        // The same next to a parallel path, also at the end.
        let (places, hops) = drawn_route(&["ac", "cb", "ab", "cc", "bb"]);
        assert_eq!(places, "accbb");
        let expected = [(0, 4, 1), (0, 1, 2), (1, 4, 2), (1, 2, 3), (3, 4, 3)];
        assert_eq!(hops, expected);
    }

    #[test]
    fn parallel_hops_get_a_row_each() {
        let (places, hops) = drawn_route(&["ab", "ab", "ab"]);
        assert_eq!(places, "ab");
        assert_eq!(hops, [(0, 1, 1), (0, 1, 2), (0, 1, 3)]);
        // Guides reach the lower one of two parallel paths.
        let model = route(&["ac", "cb", "ad", "db"]);
        let breakdown = breakdown(&model, "top");
        let layout = Layout::new(&breakdown, 2);
        assert_eq!(layout.rows, 3);
        assert_eq!(layout.columns.last().unwrap().last_row, 2);
    }

    #[test]
    fn a_parallel_leg_is_not_a_way_back() {
        let (places, hops) = drawn_route(&["ac", "cd", "dc", "cd", "db"]);
        assert_eq!(places, "acdb");
        assert!(hops.contains(&(2, 1, 2)), "{hops:?}");
    }

    #[test]
    fn a_hop_inside_a_server_gets_a_second_column_for_it() {
        for main in [NESTED.to_owned(), edited(NESTED, &WARNINGS)] {
            let (places, hops) = drawn(&model(&main), "query", usize::MAX);
            assert!(
                places.starts_with("aa") && places.ends_with('b'),
                "{places}"
            );
            let inside = hops.iter().find(|(label, ..)| label == "inside");
            assert_eq!(inside.map(|(_, from, to, _)| (*from, *to)), Some((0, 1)));
        }
    }

    #[test]
    fn a_list_keeps_the_declared_order_of_parallel_hops() {
        let list = |edges: &[&str]| {
            let model = route(edges);
            let breakdown = breakdown(&model, "top");
            let hops = breakdown.list.iter().map(|hop| &breakdown.hops[*hop]);
            let labels = hops.skip(1).map(|hop| hop.declared.label.chars().take(2));
            let labels = labels.map(Iterator::collect::<String>);
            labels.collect::<Vec<_>>()
        };
        assert_eq!(list(&["db", "cd", "ac"]), ["ac", "cd", "db"]);
        assert_eq!(list(&["cb", "ab", "ac"]), ["cb", "ab", "ac"]);
        // With a gap there is no route to follow.
        assert_eq!(list(&["db", "ac"]), ["db", "ac"]);
    }

    /// Every connection that three hops between four places can realize.
    #[test]
    fn hops_meet_at_their_places_and_never_cover_each_other() {
        let places = ["a", "b", "c", "d"];
        let pairs = places
            .iter()
            .flat_map(|from| places.map(|to| format!("{from}{to}")));
        let pairs: Vec<String> = pairs.collect();
        // Three of each, so that a route can have parallel ones.
        let edges: Vec<&str> = pairs
            .iter()
            .chain(&pairs)
            .chain(&pairs)
            .map(String::as_str)
            .collect();
        // Above them is one that a route uses from its end to its start.
        let mut model = route(&edges);
        let (top, back) = (
            ConnectionId(0),
            1 + pairs.iter().position(|pair| pair == "ba").unwrap(),
        );
        let count = pairs.len();
        let mut drawings = 0;
        for route in 0..(count + 1).pow(3) {
            let hops: Vec<ConnectionId> = [1, count + 1, (count + 1).pow(2)]
                .iter()
                .enumerate()
                .filter_map(|(copy, digit)| {
                    let pair = (route / digit % (count + 1)).checked_sub(1)?;
                    Some(ConnectionId(1 + copy * count + pair))
                })
                .collect();
            for reversed in [false, true] {
                if reversed && hops.contains(&ConnectionId(back)) {
                    continue;
                }
                let parent = if reversed { ConnectionId(back) } else { top };
                model.connections[0].realized_by_ids = vec![ConnectionId(back)];
                model.connections[parent.0]
                    .realized_by_ids
                    .clone_from(&hops);
                check(&Breakdown::new(&model, top).unwrap(), &hops);
                model.connections[back].realized_by_ids.clear();
                drawings += 1;
            }
        }
        assert!(drawings > 9_000, "{drawings}");
    }

    fn check(breakdown: &Breakdown<'_>, hops: &[ConnectionId]) {
        let layout = Layout::new(breakdown, usize::MAX);
        let columns = &layout.columns;
        let where_ = || {
            let label = |id: &ConnectionId| breakdown.model.connection(*id).unwrap().label.clone();
            hops.iter().map(label).collect::<Vec<_>>()
        };
        assert_eq!(layout.hops.len(), breakdown.hops.len(), "{:?}", where_());
        for placed in &layout.hops {
            assert_ne!(placed.from, placed.to, "{:?}", where_());
            assert_eq!(
                columns[placed.from].place,
                placed.hop.from,
                "{:?}",
                where_()
            );
            assert_eq!(columns[placed.to].place, placed.hop.to, "{:?}", where_());
            assert!(
                columns[placed.from].last_row >= placed.row,
                "{:?}",
                where_()
            );
            assert!(placed.row < layout.rows, "{:?}", where_());
        }
        for (i, one) in layout.hops.iter().enumerate() {
            for other in layout.hops.iter().take(i) {
                let apart = one.right() <= other.left() || other.right() <= one.left();
                assert!(one.row != other.row || apart, "{:?}", where_());
            }
        }
        let visits: HashSet<_> = columns
            .iter()
            .map(|column| (column.place, column.earlier))
            .collect();
        assert_eq!(visits.len(), columns.len(), "{:?}", where_());
        // The connection itself goes from the first column to the last.
        let whole = layout.hops[0];
        assert_eq!(whole.from, 0, "{:?}", where_());
        assert_eq!(whole.to.saturating_add(1), columns.len(), "{:?}", where_());
    }
}
