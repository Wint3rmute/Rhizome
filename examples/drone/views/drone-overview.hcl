view "drone-overview" {
  full_name = "Top-level drone architecture"
  system      = "quadcopter"

  node "quadcopter/drone" {
    x          = -70
    y          = 810
    width      = 770
    height     = 390
    text_align = "top-center"
  }

  node "quadcopter/drone/battery" {
    x          = 70
    y          = 1090
    width      = 100
    height     = 100
    text_align = "center"

    port "power-out" {
      side   = "right"
      offset = 0.8
    }
  }

  node "quadcopter/drone/camera" {
    x          = 550
    y          = 840
    width      = 100
    height     = 100
    text_align = "center"

    port "video-out" {
      side   = "bottom"
      offset = 0.5
    }
  }

  node "quadcopter/drone/esc" {
    x          = 270
    y          = 1050
    width      = 100
    height     = 100
    text_align = "center"

    port "bec-out" {
      side   = "right"
      offset = 0.8
    }

    port "motor-in" {
      side   = "right"
      offset = 0.2
    }

    port "power-in" {
      side   = "left"
      offset = 0.8
    }
  }

  node "quadcopter/drone/flight-controller" {
    x          = 300
    y          = 900
    width      = 200
    height     = 100
    text_align = "center"

    port "gps-serial" {
      side   = "left"
      offset = 0.2
    }

    port "motor-out" {
      side   = "bottom"
      offset = 0.5
    }

    port "power-in" {
      side   = "bottom"
      offset = 0.85
    }

    port "rc-in" {
      side   = "left"
      offset = 0.9
    }
  }

  node "quadcopter/drone/gps" {
    x          = -30
    y          = 840
    width      = 100
    height     = 100
    text_align = "center"

    port "serial" {
      side   = "right"
      offset = 0.8
    }
  }

  node "quadcopter/drone/radio-rx" {
    x          = -30
    y          = 970
    width      = 100
    height     = 100
    text_align = "center"

    port "crsf" {
      side   = "right"
      offset = 0.2
    }
  }

  node "quadcopter/drone/vtx" {
    x          = 550
    y          = 1090
    width      = 100
    height     = 100
    text_align = "center"

    port "video-in" {
      side   = "top"
      offset = 0.5
    }
  }
}
