project {
  name    = "homelab"
  full_name   = "Homelab"
  description = "Model of my personal homelab"
  version = "0.1.0"
  authors = ["rhizome-examples"]
}

protocol "wireguard" {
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
    external    = true
  }
}

component "laptop" {
  icon        = "laptop"
  color       = "teal"

  port "wifi" {
    protocol    = "data"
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
    protocol    = "data"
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
  }

  port "wifi" {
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
    protocol    = "data"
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

  instance "laptop" { source = "laptop" }

  instance "ovh" { source = "ovh" }

  instance "router" { source = "router" }

  instance "thinkcentre" { source = "thinkcentre" }

  connection "ethernet" {
    from         = "/homelab/thinkcentre/eth"
    to           = "/homelab/router/eth"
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
  }

  connection "nextcloud-http" {
    from         = "/homelab/ovh/caddy/proxy"
    to           = "/homelab/thinkcentre/nextcloud/http"
  }

  connection "thinkcentre-vpn" {
    from         = "/homelab/thinkcentre/wireguard"
    to           = "/homelab/ovh/wireguard"
  }

  connection "wifi" {
    from         = "/homelab/laptop/wifi"
    to           = "/homelab/router/wifi"
  }
}
