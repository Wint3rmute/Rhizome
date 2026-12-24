project {
  name    = "homelab"
  full_name   = "Homelab"
  description = "Model of my personal homelab"
  version = "0.1.0"
  authors = ["rhizome-examples"]
}

protocol "ethernet" {
  leaf        = true
  encapsulates = ["ip"]
}

protocol "http" {
}

protocol "ip" {
  encapsulates = ["http", "wireguard"]
}

protocol "wifi" {
  leaf        = true
  encapsulates = ["ip"]
}

protocol "wireguard" {
  encapsulates = ["ip"]
}

component "caddy" {
  icon        = "earth"
  color       = "blue"
  leaf        = true

  port "https" {
    external    = true
  }

  port "proxy" {
  }
}

component "dns" {
  icon        = "tag"
  color       = "blue"
  leaf        = true
}

component "grafana" {
  icon        = "chart-area"
  color       = "blue"
  leaf        = true

  port "http" {
  }
}

component "immich" {
  icon        = "book-image"
  color       = "red"
  leaf        = true

  port "http" {
    protocol    = "http"
    role        = "provider"
    external    = true
  }
}

component "internet" {
  icon        = "cloud"
  leaf        = true

  port "datacentre" {
    protocol    = "ethernet"
    role        = "peer"
  }

  port "home" {
    protocol    = "ethernet"
    role        = "peer"
  }
}

component "laptop" {
  icon        = "laptop"
  color       = "teal"

  port "browser" {
    protocol    = "http"
    role        = "consumer"
  }

  port "vpn-ip" {
    protocol    = "ip"
    role        = "peer"
  }

  port "wan-ip" {
    protocol    = "ip"
    role        = "peer"
  }

  port "wifi" {
    protocol    = "wifi"
    role        = "peer"
  }

  port "wireguard" {
    external    = true
  }

  instance "nix-darwin" { source = "nix-darwin" }

  instance "wireguard-iface" { source = "wireguard-client" }

  connection "wireguard" {
    from         = "./wireguard"
    to           = "wireguard-iface/wg0"
  }
}

component "nextcloud" {
  icon        = "cloud"
  color       = "red"
  leaf        = true

  port "http" {
    external    = true
  }
}

component "nix-darwin" {
  icon        = "snowflake"
  leaf        = true
}

component "ovh" {
  icon        = "globe"
  color       = "blue"

  port "eth" {
    protocol    = "ethernet"
    role        = "peer"
  }

  port "wan-ip" {
    protocol    = "ip"
    role        = "peer"
  }

  port "wireguard" {
    protocol    = "wireguard"
    role        = "peer"
  }

  instance "caddy" { source = "caddy" }

  instance "dns" { source = "dns" }

  instance "grafana" { source = "grafana" }

  instance "prometheus" { source = "prometheus" }
}

component "prometheus" {
  icon        = "monitor-activity"
  color       = "blue"
  leaf        = true

  port "http" {
  }
}

component "router" {
  icon        = "radio"
  leaf        = true

  port "eth" {
    protocol    = "ethernet"
    role        = "peer"
  }

  port "wan" {
    protocol    = "ethernet"
    role        = "peer"
  }

  port "wifi" {
    protocol    = "wifi"
    role        = "peer"
  }
}

component "samba" {
  icon        = "folder-open"
  color       = "red"
  leaf        = true
}

component "thinkcentre" {
  icon        = "server"
  color       = "red"

  port "eth" {
    protocol    = "ethernet"
    role        = "peer"
  }

  port "vpn-ip" {
    protocol    = "ip"
    role        = "peer"
  }

  port "wan-ip" {
    protocol    = "ip"
    role        = "peer"
  }

  port "wireguard" {
    protocol    = "wireguard"
    role        = "peer"
  }

  instance "immich" { source = "immich" }

  instance "nextcloud" { source = "nextcloud" }

  instance "samba" { source = "samba" }

  instance "transmission" { source = "transmission" }
}

component "transmission" {
  icon        = "radio-tower"
  color       = "red"
  leaf        = true
}

component "wireguard-client" {
  icon        = "arrow-down-up"
  leaf        = true

  port "wg0" {
    protocol    = "wireguard"
    role        = "peer"
  }
}

system "homelab" {
  full_name = "Homelab"

  instance "internet" { source = "internet" }

  instance "laptop" { source = "laptop" }

  instance "ovh" { source = "ovh" }

  instance "router" { source = "router" }

  instance "thinkcentre" { source = "thinkcentre" }

  connection "ethernet" {
    from         = "/homelab/thinkcentre/eth"
    to           = "/homelab/router/eth"
  }

  connection "home-uplink" {
    from         = "/homelab/router/wan"
    to           = "/homelab/internet/home"
  }

  connection "https" {
    from         = "/homelab/laptop/wifi"
    to           = "/homelab/ovh/caddy/https"
  }

  connection "immich-http" {
    from         = "/homelab/ovh/caddy/proxy"
    to           = "/homelab/thinkcentre/immich/http"
  }

  connection "laptop-vpn" {
    from         = "/homelab/laptop/wireguard"
    to           = "/homelab/ovh/wireguard"
    realized_by  = ["laptop-wan"]
  }

  connection "laptop-wan" {
    from         = "/homelab/laptop/wan-ip"
    to           = "/homelab/ovh/wan-ip"
    realized_by  = ["home-uplink", "ovh-uplink", "wifi"]
  }

  connection "nextcloud-http" {
    from         = "/homelab/ovh/caddy/proxy"
    to           = "/homelab/thinkcentre/nextcloud/http"
  }

  connection "ovh-uplink" {
    from         = "/homelab/internet/datacentre"
    to           = "/homelab/ovh/eth"
  }

  connection "photos" {
    from         = "/homelab/laptop/browser"
    to           = "/homelab/thinkcentre/immich/http"
    realized_by  = ["vpn-network"]
  }

  connection "thinkcentre-vpn" {
    from         = "/homelab/thinkcentre/wireguard"
    to           = "/homelab/ovh/wireguard"
    realized_by  = ["thinkcentre-wan"]
  }

  connection "thinkcentre-wan" {
    from         = "/homelab/thinkcentre/wan-ip"
    to           = "/homelab/ovh/wan-ip"
    realized_by  = ["ethernet", "home-uplink", "ovh-uplink"]
  }

  connection "vpn-network" {
    from         = "/homelab/laptop/vpn-ip"
    to           = "/homelab/thinkcentre/vpn-ip"
    realized_by  = ["laptop-vpn", "thinkcentre-vpn"]
  }

  connection "wifi" {
    from         = "/homelab/laptop/wifi"
    to           = "/homelab/router/wifi"
  }
}
