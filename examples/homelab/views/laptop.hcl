view "laptop" {
  system      = "homelab"

  node "homelab/laptop" {
    x          = 150
    y          = 970
    width      = 100
    height     = 100
    text_align = "center"

    port "wifi" {
      side    = "right"
      offset  = 0.8
      visible = true
    }

    port "wireguard" {
      side    = "right"
      offset  = 0.2
      visible = true
    }
  }

  annotation {
    x     = 280
    y     = 950
    text  = "# Personal Laptop\n\n- WiFi for WAN connectivity\n- Wireguard for homelab access"
  }
}
