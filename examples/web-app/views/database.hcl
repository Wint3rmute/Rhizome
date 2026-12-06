view "database" {
  system      = "web-application"

  node "web-application/backend" {
    x          = 200
    y          = 900
    width      = 100
    height     = 100
    text_align = "center"

    port "db-out" {
      side   = "left"
      offset = 0.8
    }
  }

  node "web-application/database" {
    x          = -100
    y          = 820
    width      = 200
    height     = 200
    text_align = "center"

    port "db-in" {
      side    = "right"
      offset  = 0.8
      visible = true
    }
  }
}
