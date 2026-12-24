# Protocols, Ports &amp; Messages

A `protocol` block is a top-level contract: the messages two ports agree to
exchange. Ports name a protocol, and a connection is typed by the protocol its
two endpoint ports share.

```hcl
protocol "i2c" {
  full_name = "I2C sensor communication bus"
  leaf      = true
  roles     = ["provider", "consumer"]

  message "reading" {
    full_name = "Temperature and humidity measurement"
  }
}
```

## Leaf protocols

`leaf = true` says the protocol is concrete enough that the model does not
decompose it further. Physical buses, radio links and wire protocols are usual
leaves. A business-level protocol, such as a process or a document exchange, is
usually not a leaf.

A connection on a leaf protocol is complete. A connection on a non-leaf protocol
is complete only when it is realized, as described below.

## Encapsulation

`encapsulates` lists the protocols this protocol can carry as payload:

```hcl
protocol "https" {
  leaf         = true
  encapsulates = ["jwt"]
}
```

Here HTTPS can carry JWT tokens. The direction is payload nesting, so the list
says what a protocol *can carry*. Labels that do not name a top-level protocol
produce `W022`.

Two protocols can carry each other. A VPN runs over IP and carries IP:

```hcl
protocol "ip" {
  encapsulates = ["vpn"]
}

protocol "vpn" {
  encapsulates = ["ip"]
}
```

## Realization

A non-leaf connection can be realized by lower-level connections. The higher
level connection declares it with `realized_by`:

```hcl
system "web-app" {
  connection "auth" {
    from        = "/web-app/frontend/auth-out"
    to          = "/web-app/backend/auth-in"
    realized_by = ["rest-api"]
  }

  connection "rest-api" {
    from = "/web-app/frontend/api-out"
    to   = "/web-app/backend/api-in"
  }
}
```

`auth` is typed with the non-leaf `jwt` protocol. It is realized by `rest-api`,
which runs on the leaf `https` protocol. `https` lists `jwt` in `encapsulates`,
so the compatibility check (`W021`) passes.

### Hops

The realizing connections do not have to run between the same two components.
They can pass through others, such as a router, a VPN server or a message
broker. List every hop:

```hcl
system "network" {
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

Together the hops must link the two ends of the connection they realize. If one
is missing, or one leads somewhere else, the compiler reports `W020` and names
the hops concerned. Their order and direction do not matter.

Each hop needs a protocol that can carry the realized one, so the protocol of the
cables lists `http` in `encapsulates`. A hop can also use the same protocol. An
HTTP request that passes through a proxy is an HTTP request on both sides of it,
and each side has a `realized_by` of its own.

Layers and hops combine. The [homelab
example](https://github.com/Wint3rmute/Rhizome/tree/main/examples/homelab) opens
a photo service over a VPN and breaks that down to the Wi-Fi, Ethernet and
internet links underneath.

## Completeness

A connection is complete when its protocol is a leaf, or when it has
`realized_by` entries and all of them are complete. The compiler reports
`W019` on every incomplete connection:

- A connection with an undefined protocol is always incomplete. That covers a
  port without a protocol, endpoints on different protocols, and an undefined
  protocol name.
- A non-leaf protocol with no `realized_by` is incomplete.
- The message names the first incomplete connection in the chain, when there
  is one.

`W019` is an architectural warning. It does not stop the build, and
`--strict` treats it like every other warning.

To clear it, either mark the terminal protocol `leaf = true`, or add a
`realized_by` chain that ends in leaf protocols. Do not mark a protocol `leaf`
only to silence the warning. A protocol that is genuinely business-level should
stay non-leaf until it is realized.
