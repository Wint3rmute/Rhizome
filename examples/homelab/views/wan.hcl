view "wan" {
  system      = "homelab"

  node "homelab/internet" {
    x          = 500
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "datacentre" {
      side   = "right"
      offset = 0.2
    }

    port "home" {
      side   = "left"
      offset = 0.2
    }
  }

  node "homelab/laptop" {
    x          = 100
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "wifi" {
      side   = "right"
      offset = 0.2
    }
  }

  node "homelab/ovh" {
    x          = 700
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side   = "left"
      offset = 0.2
    }
  }

  node "homelab/router" {
    x          = 300
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side   = "bottom"
      offset = 0.5
    }

    port "wan" {
      side   = "right"
      offset = 0.2
    }

    port "wifi" {
      side   = "left"
      offset = 0.2
    }
  }

  node "homelab/thinkcentre" {
    x          = 300
    y          = 1100
    width      = 100
    height     = 100
    text_align = "center"

    port "eth" {
      side   = "top"
      offset = 0.5
    }
  }

  connection "https" {
    hidden = true
  }

  connection "immich-http" {
    hidden = true
  }

  connection "laptop-vpn" {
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
    x     = 500
    y     = 1100
    text  = "# Behind the VPN\n\n- Both tunnels leave home through `router`\n- They meet at `ovh`\n- `laptop-wan` and `thinkcentre-wan` are realized by these links"
    scale = 1.2
  }
}
