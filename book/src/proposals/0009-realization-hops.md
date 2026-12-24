# 0009: Realization hops

- **Status:** implemented
- **Author:** @wint3rmute
- **Created:** 2026.12.24

Amends [0002 Protocol Modeling](0002-protocol-modeling.md), sections 1, 4, 5
and 6.

## Motivation

Today `realized_by` only covers a lower-level connection between the same two
components. Connections also pass through things on the way: network routers, VPN
servers, message brokers, gateways. The compiler reports each of those as a
mistake.

Take a client that reaches a server through a router:

```text
connection  protocol  path
request     http      client ─────────────────▶ server
cable-1     ethernet  client ────▶ router
cable-2     ethernet               router ────▶ server
```

```hcl
protocol "http" {}

protocol "ethernet" {
  leaf         = true     # needs no further breakdown
  encapsulates = ["http"] # can carry HTTP
}

system "network" {
  # The three components and their ports are left out.

  connection "request" {
    from        = "client/http"
    to          = "server/http"
    realized_by = ["cable-1", "cable-2"]
  }

  connection "cable-1" {
    from = "client/eth"
    to   = "router/in"
  }

  connection "cable-2" {
    from = "router/out"
    to   = "server/eth"
  }
}
```

Neither cable runs all the way from `client` to `server`, so the compiler reports
`W020` for both. A missing hop goes unnoticed, though. With only `cable-1` in the
list, `request` stops at the router and the model has one warning fewer.

A VPN does not compile at all. It runs over IP and carries IP, so `ip` and `vpn`
list each other in `encapsulates`, and the compiler refuses that loop (`E020`).

A hop also cannot use the same protocol as the connection it carries. An HTTP
request that passes through a proxy is HTTP on both sides, but `W021` asks `http`
to list itself in `encapsulates`, and that is a loop too.

## Design

The syntax stays the same: `realized_by` is an unordered list of connection
paths. The list as a whole now has to follow one rule:

> The listed connections together link `from` to `to`, and each of them can carry
> the parent's protocol.

The *parent* is the connection that declares the list, and the connections in
the list are its *hops*. As before, a connection is *complete* when its protocol
is a leaf, or when it has hops and all of them are complete.

A lower layer between the same two components follows the rule, and so does a
route through other components or a mix of the two. The compiler does not need to
know which of these the author had in mind.

### 1. Linking `from` to `to`

This replaces section 5 of 0002.

A *route* is a sequence of hops from the parent's `from` component to its `to`
component, where each hop starts at the place the previous one ended. It uses a
hop at most once, but it may come back to a component.

Every hop must be on at least one route, and `W020` names the ones that are not.
For a parent from `a` to `b`:

| Hops | Result |
|---|---|
| `a → b` | Accepted: a lower layer between the same two components |
| `a → c`, `c → b` | Accepted: a route through `c` |
| `a → c`, `b → c` | Accepted: the direction of a hop is ignored |
| `a → b`, `a → c`, `c → b` | Accepted: two routes |
| `a → c`, `c → d`, `d → c`, `c → b` | Accepted: one route that passes through `c` twice |
| `a → c` | `W020` names `a → c`: it never reaches `b` |
| `a → c`, `d → b` | `W020` names both: nothing joins `c` and `d` |
| `a → c`, `c → b`, `c → d` | `W020` names `c → d`: it leads somewhere else |

The direction of a hop does not matter. It says who opens the connection, and
messages often travel the other way. Two clients of a VPN server both connect
*to* the server, so a route from one client to the other follows the second
connection backwards.

The order of the list does not matter either. It follows from the endpoints, and
canonical output sorts the list anyway.

There can be several routes, such as two parallel links. The parent is complete
when the hops of all of them are.

Each connection is checked against its own list. A hop with a list of its own is
checked separately.

#### Components inside components

Say a cable ends on `server`, and the request it carries ends on `server/app`,
which is inside `server`. The two have to meet, so an endpoint on a component
also stands for everything inside that component. If the parent or any hop ends
on `server`, then `server` and everything in it are one place.

| A hop ends on | The next one starts on | Do they meet? |
|---|---|---|
| `server` | `server` | Yes |
| `server` | `server/app` | Yes, `app` is inside `server` |
| `server/app` | `server/database` | Only if the parent or another hop ends on `server` itself |

When they do not meet, the author lists the connection between `app` and
`database` as one more hop.

Containment is still checked through component parent links, and the `level`
attribute plays no part.

### 2. Protocols

This extends section 4 of 0002.

A hop can carry the parent when its protocol lists the parent's in
`encapsulates`, or when both use the same protocol. Anything else is `W021`. The
check is still skipped when either protocol is undefined.

Using the same protocol is new. An HTTP proxy needs it:

```text
connection  protocol  path
request     http      client ────────────────▶ server
to-proxy    http      client ────▶ proxy
from-proxy  http                   proxy ────▶ server
```

`to-proxy` and `from-proxy` are HTTP connections like any other, so each of them
needs a `realized_by` of its own before `request` is complete.

A gateway that translates between protocols needs no special rule. Here a sensor
sends a reading to a gateway over MQTT, and the gateway stores it in a database
over SQL:

```text
connection   protocol  path
measurement  reading   sensor ──────────────────▶ database
publish      mqtt      sensor ────▶ gateway
insert       sql                    gateway ────▶ database
```

Both `mqtt` and `sql` list `reading` in `encapsulates`.

### 3. Loops

This replaces the last paragraph of section 1 and of section 6 of 0002.

Loops in `encapsulates` are allowed, and a protocol may list itself. The list
says what a protocol *can* carry, and a VPN can carry another VPN:

```hcl
protocol "ip"  { encapsulates = ["vpn"] }
protocol "vpn" { encapsulates = ["ip"] }
```

A loop between connections is still an error (`E018`), because a connection
cannot carry itself, directly or through others. So every chain of realizations
ends, even when a protocol appears in it twice. Here an IP connection from a
client to a server runs through a VPN:

| Connection | Protocol | `realized_by` |
|---|---|---|
| `private` | `ip` | `tunnel` |
| `tunnel` | `vpn` | `public` |
| `public` | `ip` | `cable` |
| `cable` | `ethernet` | |

## Diagnostics

| Code | Change |
|---|---|
| `W020` | New meaning: hops that are on no route from `from` to `to`. Reported once per parent, at the parent, naming the hops concerned. Still architectural. |
| `W021` | No longer reported when both connections use the same protocol. |
| `E020` | Removed. The code is retired and not reused. |

`E017`, `E018`, `E019` and `W019` do not change.

A connection on a leaf protocol still cannot declare `realized_by` (`E019`). To
model an Ethernet link that passes through a switch, make `ethernet` a non-leaf
protocol over a leaf protocol for the frames on each cable.

Completeness (`W019`) still depends only on protocols, so a list with a missing
hop can be complete and raise `W020` at the same time.

## Scoring and views

No change to either.

## Compatibility

All existing files parse and serialize as before, and models that were refused
with `E020` now compile.

No existing model gets a new warning. An entry that passes `W020` today links the
two ends by itself, so it is a route of one hop. Entries that raise `W020` today
may stop raising it, for example one declared in the opposite direction to its
parent.

## Alternatives

### Separate attributes for layers and routes

One attribute would say what a connection is carried by, and another what it is
routed through. These are different ideas, but no rule needs to tell them apart,
and authors would have to pick one for every entry. Many lists are both at once.
In the first example, `request` goes down from HTTP to Ethernet and also through
a router.

### An ordered list of hops

The order would repeat what the endpoints already say, and it could contradict
them. It also cannot describe parallel routes.

### Marking components that forward

A router could declare that it passes traffic on, so that two hops do not meet in
a component by accident. But an author who lists both hops has already said that
they are joined there.

### Only allowing hops in the parent's direction

A route between two clients of a VPN server would then need a second connection
from the server back to one of them, only to satisfy the rule.

## Out of scope

This proposal does not solve these cases, but it does not make them harder
either:

- A fallback, such as Wi-Fi *or* mobile data. The list means "all of these", so
  an unfinished fallback makes the parent incomplete.
- One-to-many connections. A connection has two ends, so a topic with many
  subscribers or a shared bus still needs one connection per pair, or a component
  that stands for the bus.
- A connection declared inside a `component` and realized by connections outside
  it. That is still refused (`E017`).
