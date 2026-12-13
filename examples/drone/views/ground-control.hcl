view "ground-control" {
  full_name = "Ground control overview"
  system      = "ground-control"

  filter {
    max_level     = 1
  }

  node "ground-control/goggles" {
    x          = 600
    y          = 1000
    width      = 100
    height     = 100
    text_align = "center"

    port "video-in" {
      side   = "left"
      offset = 0.8
    }
  }

  node "ground-control/ground-station-pc" {
    x          = 300
    y          = 1000
    width      = 200
    height     = 100
    text_align = "center"

    port "control-in" {
      side   = "left"
      offset = 0.8
    }

    port "video-out" {
      side   = "right"
      offset = 0.8
    }
  }

  node "ground-control/transmitter" {
    x          = 100
    y          = 1000
    width      = 100
    height     = 100
    text_align = "center"
    font_size  = "small"

    port "control-out" {
      side   = "right"
      offset = 0.8
    }
  }

  annotation {
    x     = 200
    y     = 900
    text  = "# Ground station\n- Drone control transmitter\n- PC for fine-grained monitoring\n- Optional FPV goggles"
    scale = 1.5
  }
}
