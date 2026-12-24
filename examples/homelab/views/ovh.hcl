view "ovh" {
  system      = "homelab"

  node "homelab/laptop" {
    x          = 100
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "wireguard" {
      side   = "right"
      offset = 0.1
    }
  }

  node "homelab/ovh" {
    x          = 200
    y          = 700
    width      = 300
    height     = 300
    text_align = "top-center"

    port "eth" {
      side    = "bottom"
      offset  = 0.3333333333333333
      visible = true
    }

    port "wireguard" {
      side    = "bottom"
      offset  = 0.6666666666666666
      visible = true
    }
  }

  node "homelab/ovh/caddy" {
    x          = 240
    y          = 750
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/ovh/dns" {
    x          = 240
    y          = 860
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/ovh/grafana" {
    x          = 360
    y          = 750
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/ovh/prometheus" {
    x          = 360
    y          = 860
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/thinkcentre" {
    x          = 600
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "wireguard" {
      side   = "left"
      offset = 0.1
    }
  }

  connection "https" {
    hidden = true
  }

  connection "immich-http" {
    hidden = true
  }

  connection "laptop-wan" {
    hidden = true
  }

  connection "nextcloud-http" {
    hidden = true
  }

  connection "photos" {
    hidden = true
  }

  connection "thinkcentre-wan" {
    hidden = true
  }

  connection "vpn-network" {
    hidden = true
  }

  annotation {
    x     = 600
    y     = 800
    text  = "# OVH VM\n\n- VPN Gateway\n- Proxies services from `thinkcentre`\n- Cheap and good"
    scale = 1.5
  }
}
