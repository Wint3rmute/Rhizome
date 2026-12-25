protocol "query" {}
protocol "ip" { encapsulates = ["query"] }
protocol "wire" {
  leaf = true
  encapsulates = ["ip"]
}

component "linux" {
  leaf = true
  port "ip" { protocol = "ip" }
  port "eth" { protocol = "wire" }
  port "local" { protocol = "wire" }
}

component "relay" {
  leaf = true
  port "eth" { protocol = "wire" }
}

component "server" {
  port "db" { protocol = "query" }
  instance "os" { source = "linux" }
}

system "cluster" {
  instance "a" { source = "server" }
  instance "b" { source = "server" }
  instance "spare" { source = "linux" }
  instance "client" { source = "server" }
  instance "switch" { source = "relay" }
  instance "gateway" { source = "relay" }
  connection "query" {
    from = "a/db"
    to = "b/db"
    realized_by = ["ip-link"]
  }
  connection "ip-link" {
    from = "a/os/ip"
    to = "b/os/ip"
    realized_by = ["cable", "second", "inside"]
  }
  connection "cable" {
    from = "a/os/eth"
    to = "b/os/eth"
  }
  connection "second" {
    from = "a/os/eth"
    to = "b/os/eth"
  }
  connection "inside" {
    from = "a/os/local"
    to = "a/os/eth"
  }

  # A client reaches "query" by way of a switch, with a detour through a gateway.
  connection "session" {
    from = "client/db"
    to = "b/db"
    realized_by = ["request", "query"]
  }
  connection "request" {
    from = "client/db"
    to = "a/db"
    realized_by = ["request-ip"]
  }
  connection "request-ip" {
    from = "client/os/ip"
    to = "a/os/ip"
    realized_by = ["access", "to-gateway", "from-gateway", "uplink"]
  }
  connection "access" {
    from = "client/os/eth"
    to = "switch/eth"
  }
  connection "to-gateway" {
    from = "switch/eth"
    to = "gateway/eth"
  }
  connection "from-gateway" {
    from = "gateway/eth"
    to = "switch/eth"
  }
  connection "uplink" {
    from = "switch/eth"
    to = "a/os/eth"
  }
}
