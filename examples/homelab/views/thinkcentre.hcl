view "thinkcentre" {
  system      = "homelab"

  node "homelab/ovh" {
    x          = 300
    y          = 800
    width      = 100
    height     = 100
    text_align = "center"

    port "wireguard" {
      side   = "bottom"
      offset = 0.5
    }
  }

  node "homelab/thinkcentre" {
    x          = 500
    y          = 900
    width      = 300
    height     = 300
    text_align = "top-center"

    port "eth" {
      side    = "bottom"
      offset  = 0.5
      visible = true
    }

    port "wireguard" {
      side    = "left"
      offset  = 0.1
      visible = true
    }
  }

  node "homelab/thinkcentre/immich" {
    x          = 660
    y          = 1060
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/thinkcentre/nextcloud" {
    x          = 530
    y          = 1060
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/thinkcentre/samba" {
    x          = 530
    y          = 950
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/thinkcentre/transmission" {
    x          = 660
    y          = 950
    width      = 100
    height     = 100
    text_align = "center"
  }

  connection "immich-http" {
    hidden = true
  }

  connection "nextcloud-http" {
    hidden = true
  }

  connection "thinkcentre-wan" {
    hidden = true
  }

  annotation {
    x     = 100
    y     = 1000
    text  = "# `M920Q` Lenovo Thinkcentre\n\n- Home server\n- Tiny form factor\n- NixOS"
    scale = 1.5
  }
}
