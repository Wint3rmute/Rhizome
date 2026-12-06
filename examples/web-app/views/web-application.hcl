view "web-application" {
  system      = "web-application"

  node "web-application/backend" {
    x          = 200
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "api-in" {
      side   = "right"
      offset = 0.1
    }

    port "auth-in" {
      side   = "right"
      offset = 0.9
    }

    port "db-out" {
      side   = "left"
      offset = 0.9
    }
  }

  node "web-application/database" {
    x          = 0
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
      offset = 0.1
    }

    port "auth-out" {
      side   = "left"
      offset = 0.9
    }
  }
}
