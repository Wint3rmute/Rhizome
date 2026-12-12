view "caddy" {
  system      = "homelab"

  node "homelab/laptop" {
    x          = 100
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "wifi" {
      side    = "right"
      offset  = 0.2
      visible = true
    }

    port "wireguard" {
      side   = "right"
      offset = 0.1
    }
  }

  node "homelab/ovh/caddy" {
    x          = 300
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "https" {
      side   = "left"
      offset = 0.2
    }

    port "proxy" {
      side    = "right"
      offset  = 0.2
      visible = true
    }
  }

  node "homelab/thinkcentre/immich" {
    x          = 500
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "http" {
      side   = "left"
      offset = 0.9
    }
  }

  node "homelab/thinkcentre/nextcloud" {
    x          = 500
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "http" {
      side   = "left"
      offset = 0.9
    }
  }
}
