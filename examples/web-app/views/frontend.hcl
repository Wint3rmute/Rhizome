view "frontend" {
  system      = "web-application"

  node "web-application/backend" {
    x          = 100
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "api-in" {
      side   = "right"
      offset = 0.2
    }

    port "auth-in" {
      side   = "right"
      offset = 0.8
    }
  }

  node "web-application/frontend" {
    x          = 400
    y          = 730
    width      = 400
    height     = 360
    text_align = "top-center"

    port "api-out" {
      side   = "left"
      offset = 0.5277777777777778
    }

    port "auth-out" {
      side   = "left"
      offset = 0.6944444444444444
    }
  }

  node "web-application/frontend/login_page" {
    x          = 620
    y          = 990
    width      = 100
    height     = 70
    text_align = "center"

    port "nav-out" {
      side   = "top"
      offset = 0.5
    }
  }

  node "web-application/frontend/main_app" {
    x          = 450
    y          = 760
    width      = 300
    height     = 180
    text_align = "top-center"

    port "nav-in" {
      side   = "bottom"
      offset = 0.7333333333333333
    }

    port "settings-out" {
      side   = "bottom"
      offset = 0.26666666666666666
    }
  }

  node "web-application/frontend/main_app/chat_mode" {
    x          = 520
    y          = 870
    width      = 160
    height     = 40
    text_align = "top-left"

    port "match-in" {
      side   = "top"
      offset = 0.8125
    }
  }

  node "web-application/frontend/main_app/swipe_mode" {
    x          = 520
    y          = 790
    width      = 160
    height     = 40
    text_align = "top-center"

    port "match-out" {
      side   = "bottom"
      offset = 0.8125
    }
  }

  node "web-application/frontend/settings_page" {
    x          = 480
    y          = 990
    width      = 100
    height     = 70
    text_align = "center"

    port "nav-in" {
      side   = "top"
      offset = 0.5
    }
  }
}
