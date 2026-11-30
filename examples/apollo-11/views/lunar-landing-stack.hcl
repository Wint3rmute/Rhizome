view "lunar-landing-stack" {
  full_name = "Lunar Module descent, landing radar, and ascent guidance interfaces"
  system      = "apollo-11"

  node "apollo-11/lm-ascent" {
    x          = -500
    y          = -120
    width      = 650
    height     = 400
    text_align = "top-center"
  }

  node "apollo-11/lm-ascent/aps" {
    x          = -160
    y          = -30
    width      = 110
    height     = 70
    text_align = "top-center"

    port "propellant-in" {
      side   = "right"
      offset = 0.7142857142857143
    }
  }

  node "apollo-11/lm-ascent/aps-tanks" {
    x          = 30
    y          = -90
    width      = 110
    height     = 60
    text_align = "center"
  }

  node "apollo-11/lm-ascent/cabin" {
    x          = -470
    y          = 120
    width      = 120
    height     = 70
    text_align = "center"

    port "power-in" {
      side   = "bottom"
      offset = 0.4166666666666667
    }
  }

  node "apollo-11/lm-ascent/comms" {
    x          = -470
    y          = -70
    width      = 110
    height     = 60
    text_align = "center"
  }

  node "apollo-11/lm-ascent/dsky" {
    x          = -300
    y          = -30
    width      = 110
    height     = 70
    text_align = "center"
  }

  node "apollo-11/lm-ascent/imu" {
    x          = 20
    y          = 200
    width      = 110
    height     = 60
    text_align = "top-center"

    port "lgc-coupling" {
      side   = "left"
      offset = 0.8333333333333334
    }
  }

  node "apollo-11/lm-ascent/lgc" {
    x          = -300
    y          = 200
    width      = 230
    height     = 60
    text_align = "center"

    port "dsky-bus" {
      side   = "top"
      offset = 0.21739130434782608
    }

    port "imu-bus" {
      side   = "right"
      offset = 0.8333333333333334
    }

    port "landing-radar-input" {
      side   = "bottom"
      offset = 0.45454545454545453
    }

    port "power-in" {
      side   = "left"
      offset = 0.5
    }

    port "rcs-commands" {
      side   = "top"
      offset = 0.8260869565217391
    }
  }

  node "apollo-11/lm-ascent/rcs" {
    x          = 30
    y          = 40
    width      = 110
    height     = 60
    text_align = "center"
  }

  node "apollo-11/lm-descent" {
    x          = -500
    y          = 320
    width      = 650
    height     = 260
    text_align = "top-center"
  }

  node "apollo-11/lm-descent/batteries" {
    x          = -460
    y          = 350
    width      = 110
    height     = 70
    text_align = "center"

    port "power-out" {
      side   = "top"
      offset = 0.36363636363636365
    }
  }

  node "apollo-11/lm-descent/dps" {
    x          = -460
    y          = 440
    width      = 160
    height     = 100
    text_align = "center"

    port "propellant-in" {
      side   = "right"
      offset = 0.8
    }
  }

  node "apollo-11/lm-descent/dps-tanks" {
    x          = -120
    y          = 440
    width      = 220
    height     = 100
    text_align = "center"

    port "propellant-out" {
      side   = "left"
      offset = 0.8
    }
  }

  node "apollo-11/lm-descent/landing-radar" {
    x          = -120
    y          = 350
    width      = 240
    height     = 60
    text_align = "center"

    port "radar-returns" {
      side   = "top"
      offset = 0.25
    }
  }
}
