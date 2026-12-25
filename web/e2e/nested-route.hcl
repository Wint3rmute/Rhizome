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

component "server" {
  port "db" { protocol = "query" }
  instance "os" { source = "linux" }
}

system "cluster" {
  instance "a" { source = "server" }
  instance "b" { source = "server" }
  instance "spare" { source = "linux" }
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
}
