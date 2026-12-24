view "homelab" {
  system      = "homelab"

  filter {
    include_tags  = ["software"]
  }

  node "homelab/laptop" {
    x          = 150
    y          = 970
    width      = 100
    height     = 100
    text_align = "center"

    port "wifi" {
      side    = "right"
      offset  = 0.9
      visible = true
    }

    port "wireguard" {
      side    = "right"
      offset  = 0.2
      visible = true
    }
  }

  node "homelab/ovh" {
    x          = 300
    y          = 800
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side    = "left"
      offset  = 0.2
      visible = true
    }

    port "wireguard" {
      side    = "bottom"
      offset  = 0.5
      visible = true
    }
  }

  node "homelab/router" {
    x          = 300
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side   = "right"
      offset = 0.8
    }

    port "wifi" {
      side   = "left"
      offset = 0.8
    }
  }

  node "homelab/thinkcentre" {
    x          = 450
    y          = 970
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side    = "left"
      offset  = 0.9
      visible = true
    }

    port "wireguard" {
      side    = "left"
      offset  = 0.2
      visible = true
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

  connection "thinkcentre-vpn" {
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
    y     = 900
    text  = "# Homelab Overview\n\nCloud:\n- OVH Server VM\n\nHome\n- Default router from my ISP\n\nHome/Portable:\n- My Macbook"
    scale = 1.5
  }
}
