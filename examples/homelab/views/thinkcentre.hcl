view "thinkcentre" {
  system      = "homelab"

  node "homelab/thinkcentre" {
    x          = 400
    y          = 800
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

  node "homelab/thinkcentre/samba" {
    x          = 420
    y          = 850
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "homelab/thinkcentre/transmission" {
    x          = 550
    y          = 850
    width      = 100
    height     = 100
    text_align = "center"
  }
}
