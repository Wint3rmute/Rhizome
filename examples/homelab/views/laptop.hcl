view "laptop" {
  system      = "homelab"

  node "homelab/laptop" {
    x          = 50
    y          = 970
    width      = 200
    height     = 210
    text_align = "top-center"

    port "wifi" {
      side    = "right"
      offset  = 0.5238095238095238
      visible = true
    }

    port "wireguard" {
      side    = "right"
      offset  = 0.14285714285714285
      visible = true
    }
  }

  node "homelab/laptop/nix-darwin" {
    x          = 100
    y          = 1100
    width      = 100
    height     = 60
    text_align = "center"
  }

  node "homelab/laptop/wireguard-iface" {
    x          = 80
    y          = 1030
    width      = 130
    height     = 60
    text_align = "center"

    port "wg0" {
      side   = "top"
      offset = 0.15384615384615385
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
      side   = "left"
      offset = 0.8
    }
  }

  connection "https" {
    hidden = true
  }

  connection "laptop-wan" {
    hidden = true
  }

  annotation {
    x     = 300
    y     = 1000
    text  = "# Personal Laptop\n\n- Wireguard for homelab access\n- Delightful Nix-based configuration"
    scale = 1.2
  }
}
