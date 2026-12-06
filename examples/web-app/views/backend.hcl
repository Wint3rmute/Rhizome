view "backend" {
  system      = "web-application"

  node "web-application/backend" {
    x          = 0
    y          = 800
    width      = 300
    height     = 300
    text_align = "top-center"

    port "api-in" {
      side    = "right"
      offset  = 0.4
      visible = true
    }

    port "auth-in" {
      side    = "right"
      offset  = 0.92
      visible = true
    }

    port "db-out" {
      side    = "left"
      offset  = 0.6333333333333333
      visible = true
    }
  }

  node "web-application/backend/auth-middleware" {
    x          = 30
    y          = 1030
    width      = 150
    height     = 60
    text_align = "center"

    port "auth-reqs" {
      side   = "right"
      offset = 0.8333333333333334
    }
  }

  node "web-application/backend/business-logic" {
    x          = 90
    y          = 940
    width      = 120
    height     = 60
    text_align = "center"

    port "orm" {
      side   = "left"
      offset = 0.8333333333333334
    }

    port "public-functions" {
      side   = "top"
      offset = 0.5
    }
  }

  node "web-application/backend/router" {
    x          = 110
    y          = 830
    width      = 80
    height     = 60
    text_align = "center"

    port "calls" {
      side   = "bottom"
      offset = 0.5
    }

    port "handler" {
      side   = "right"
      offset = 0.16666666666666666
    }
  }

  node "web-application/database" {
    x          = -200
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "db-in" {
      side   = "right"
      offset = 0.9
    }
  }

  node "web-application/frontend" {
    x          = 400
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "api-out" {
      side   = "left"
      offset = 0.2
    }

    port "auth-out" {
      side   = "left"
      offset = 0.8
    }
  }
}
