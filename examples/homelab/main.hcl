project {
  name        = "homelab"
  full_name   = "Homelab"
  description = "Self-hosted servers, router and laptop linked over a WireGuard VPN"
  version     = "0.1.0"
  authors     = ["rhizome-examples"]
}

component "caddy" {
  icon        = "earth"
  leaf        = true
}

component "dns" {
  icon        = "tag"
  leaf        = true
}

component "grafana" {
  icon        = "chart-area"
  leaf        = true
}

component "laptop" {
  icon        = "laptop"
  leaf        = true

  port "wifi" {
    protocol    = "data"
    role        = "peer"
  }

  port "wireguard" {
    protocol    = "data"
    role        = "peer"
  }
}

component "ovh" {
  icon        = "globe"

  port "eth" {
    protocol    = "data"
    role        = "peer"
  }

  port "wireguard" {
    protocol    = "data"
    role        = "peer"
  }

  instance "caddy" { source = "caddy" }

  instance "dns" { source = "dns" }

  instance "grafana" { source = "grafana" }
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
  leaf        = true
}

component "thinkcentre" {
  icon        = "server"

  port "eth" {
    protocol    = "data"
    role        = "peer"
  }

  port "wireguard" {
    protocol    = "data"
    role        = "peer"
  }

  instance "samba" { source = "samba" }

  instance "transmission" { source = "transmission" }
}

component "transmission" {
  icon        = "radio-tower"
  leaf        = true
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

  connection "laptop-vpn" {
    from         = "/homelab/laptop/wireguard"
    to           = "/homelab/ovh/wireguard"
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
