view "mission" {
  system      = "mission"

  node "mission/drone" {
    x          = 100
    y          = 900
    width      = 100
    height     = 100
    text_align = "top-center"
  }

  node "mission/drone/radio-rx" {
    x          = 110
    y          = 928
    width      = 80
    height     = 62
    text_align = "top-center"
    font_size  = "small"

    port "crsf" {
      side    = "right"
      offset  = 0.6774193548387096
      visible = true
    }
  }

  node "mission/ground-station" {
    x          = 300
    y          = 900
    width      = 230
    height     = 100
    text_align = "top-center"
  }

  node "mission/ground-station/pc" {
    x          = 420
    y          = 930
    width      = 100
    height     = 60
    text_align = "center"
    font_size  = "small"
  }

  node "mission/ground-station/transmitter" {
    x          = 310
    y          = 930
    width      = 100
    height     = 60
    text_align = "top-center"
    font_size  = "small"

    port "control-out" {
      side    = "left"
      offset  = 0.6666666666666666
      visible = true
    }
  }

  annotation {
    x     = 200
    y     = 800
    text  = "# Mission overview\n- Drone + operator deployment"
    scale = 1.2
  }
}
