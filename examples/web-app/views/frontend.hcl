view "frontend" {
  system      = "web-application"

  node "web-application/backend" {
    x          = 100
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"
  }

  node "web-application/frontend" {
    x          = 400
    y          = 700
    width      = 400
    height     = 400
    text_align = "top-center"

    port "api-out" {
      side   = "left"
      offset = 0.55
    }

    port "auth-out" {
      side   = "left"
      offset = 0.6
    }
  }

  node "web-application/frontend/login_page" {
    x          = 670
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
    x          = 430
    y          = 730
    width      = 360
    height     = 210
    text_align = "top-center"

    port "nav-in" {
      side   = "bottom"
      offset = 0.8055555555555556
    }

    port "settings-out" {
      side   = "bottom"
      offset = 0.1111111111111111
    }
  }

  node "web-application/frontend/main_app/chat_mode" {
    x          = 550
    y          = 880
    width      = 130
    height     = 50
    text_align = "top-center"

    port "match-in" {
      side   = "top"
      offset = 0.5384615384615384
    }
  }

  node "web-application/frontend/main_app/swipe_mode" {
    x          = 520
    y          = 770
    width      = 200
    height     = 50
    text_align = "top-center"

    port "match-out" {
      side   = "bottom"
      offset = 0.5
    }
  }

  node "web-application/frontend/settings_page" {
    x          = 420
    y          = 990
    width      = 180
    height     = 70
    text_align = "center"

    port "nav-in" {
      side   = "top"
      offset = 0.2777777777777778
    }
  }
}
