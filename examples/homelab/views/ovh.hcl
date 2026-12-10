view "ovh" {
  system      = "homelab"

  node "homelab/ovh" {
    x          = 200
    y          = 700
    width      = 300
    height     = 300
    text_align = "top-center"

    port "eth" {
      visible = true
    }

    port "wireguard" {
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
}
