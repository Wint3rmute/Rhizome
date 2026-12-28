//! Models for the tests of breakdowns.

use super::{Breakdown, Hop};
use rhizome_core::{ConnectionId, Model, Source, compile, example_projects};

/// Servers that are linked through the operating system in each. `cable`,
/// `second` and `inside` are parallel, and the way of `request-ip` goes to the
/// gateway and back.
pub(super) const NESTED: &str = r#"
    protocol "query" {}
    protocol "ip" { encapsulates = ["query"] }
    protocol "wire" {
      leaf         = true
      encapsulates = ["ip"]
    }
    component "linux" {
      port "ip" { protocol = "ip" }
      port "eth" { protocol = "wire" }
      port "local" { protocol = "wire" }
    }
    component "relay" {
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
      connection "session" {
        from        = "client/db"
        to          = "b/db"
        realized_by = ["request", "query"]
      }
      connection "request" {
        from        = "client/db"
        to          = "a/db"
        realized_by = ["request-ip"]
      }
      connection "request-ip" {
        from        = "client/os/ip"
        to          = "a/os/ip"
        realized_by = ["access", "to-gateway", "from-gateway", "uplink"]
      }
      connection "access" {
        from = "client/os/eth"
        to   = "switch/eth"
      }
      connection "to-gateway" {
        from = "switch/eth"
        to   = "gateway/eth"
      }
      connection "from-gateway" {
        from = "gateway/eth"
        to   = "switch/eth"
      }
      connection "uplink" {
        from = "switch/eth"
        to   = "a/os/eth"
      }
      connection "query" {
        from        = "a/db"
        to          = "b/db"
        realized_by = ["ip-link"]
      }
      connection "ip-link" {
        from        = "a/os/ip"
        to          = "b/os/ip"
        realized_by = ["cable", "second", "inside"]
      }
      connection "cable" {
        from = "a/os/eth"
        to   = "b/os/eth"
      }
      connection "second" {
        from = "a/os/eth"
        to   = "b/os/eth"
      }
      connection "inside" {
        from = "a/os/local"
        to   = "a/os/eth"
      }
    }
"#;

/// What to change in [`NESTED`] so that `cable` leads elsewhere, and `ip` can
/// no longer carry `query`.
pub(super) const WARNINGS: [(&str, &str); 2] = [
    ("to   = \"b/os/eth\"", "to   = \"spare/eth\""),
    (
        "protocol \"ip\" { encapsulates = [\"query\"] }",
        "protocol \"ip\" {}",
    ),
];

/// Three cables between two servers. The second is declared from the far end.
pub(super) const PARALLEL: &str = r#"
    protocol "ip" {}
    protocol "wire" {
      leaf         = true
      encapsulates = ["ip"]
    }
    component "server" {
      port "ip" { protocol = "ip" }
      port "eth1" { protocol = "wire" }
      port "eth2" { protocol = "wire" }
      port "eth3" { protocol = "wire" }
    }
    system "rack" {
      instance "a" { source = "server" }
      instance "b" { source = "server" }
      connection "link" {
        from        = "a/ip"
        to          = "b/ip"
        realized_by = ["cable-1", "cable-2", "cable-3"]
      }
      connection "cable-1" {
        from = "a/eth1"
        to   = "b/eth1"
      }
      connection "cable-2" {
        from = "b/eth2"
        to   = "a/eth2"
      }
      connection "cable-3" {
        from = "a/eth3"
        to   = "b/eth3"
      }
    }
"#;

/// A request with a route that ends at `c`, over connections that cannot carry
/// it. The warning about `first` is beside the line down to `wifi`, where it has
/// half as much room as the one about `second`.
pub(super) const ASTRAY: &str = r#"
    protocol "query" {}
    protocol "ip" {}
    protocol "ethernet" { leaf = true }
    protocol "wifi" {
      leaf         = true
      encapsulates = ["ip"]
    }
    component "server" {
      port "db" { protocol = "query" }
      port "ip" { protocol = "ip" }
      port "eth" { protocol = "ethernet" }
      port "radio" { protocol = "wifi" }
    }
    system "rack" {
      instance "a" { source = "server" }
      instance "b" { source = "server" }
      instance "c" { source = "server" }
      instance "d" { source = "server" }
      connection "request" {
        from        = "a/db"
        to          = "d/db"
        realized_by = ["first", "second"]
      }
      connection "first" {
        from        = "a/ip"
        to          = "b/ip"
        realized_by = ["wifi"]
      }
      connection "wifi" {
        from = "a/radio"
        to   = "b/radio"
      }
      connection "second" {
        from = "b/eth"
        to   = "c/eth"
      }
    }
"#;

/// What to change in [`ASTRAY`] so that `second` uses `first` again, which then
/// has a mark for that in front of its warning.
pub(super) const ASTRAY_TWICE: [(&str, &str); 2] = [
    ("\"b/eth\"", "\"b/ip\""),
    ("\"c/eth\"", "\"c/ip\"\n realized_by = [\"first\"]"),
];

/// The Homelab example: a VPN that uses some links on the way there and back.
pub(super) fn homelab() -> String {
    let mut examples = example_projects().iter();
    let homelab = examples.find(|project| project.id == "homelab").unwrap();
    let main = homelab.files.iter().find(|file| file.path == "main.hcl");
    main.unwrap().content.to_owned()
}

/// Homelab without the last leg of the VPN.
pub(super) fn blocked_homelab() -> String {
    edited(&homelab(), &[("realized_by  = [\"thinkcentre-wan\"]", "")])
}

/// `text` with the first match of each pair's left side replaced by the right.
pub(super) fn edited(text: &str, edits: &[(&str, &str)]) -> String {
    edits.iter().fold(text.to_owned(), |text, (from, to)| {
        assert!(text.contains(from), "nothing to edit: {from}");
        text.replacen(from, to, 1)
    })
}

pub(super) fn model(main: &str) -> Model {
    let result = compile(&[Source {
        filename: "main.hcl".to_owned(),
        content: main.to_owned(),
    }]);
    let problems = result.diagnostics;
    result.model.unwrap_or_else(|| panic!("{problems:#?}"))
}

/// The breakdown of the first connection called `label`.
pub(super) fn breakdown<'a>(model: &'a Model, label: &str) -> Breakdown<'a> {
    let mut connections = model.connections.iter();
    let index = connections.position(|c| c.label == label).unwrap();
    Breakdown::new(model, ConnectionId(index)).unwrap()
}

impl<'a> Breakdown<'a> {
    /// The hop with an id that ends in `name`, such as `wifi` or `wifi//2`.
    pub(super) fn find(&self, name: &str) -> &Hop<'a> {
        let end = format!("/{name}");
        let mut hops = self.hops.iter();
        hops.find(|hop| hop.id.ends_with(&end)).unwrap()
    }
}
