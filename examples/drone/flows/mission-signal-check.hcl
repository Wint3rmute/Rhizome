flow "mission-signal-check" {
  full_name   = "Drone mission signal check"
  description = "Follow control, sensor and video links across the drone systems."

  step "overview" {
    full_name   = "Drone and ground station"
    view        = "mission"
    description = "The mission system contains the drone and its operator's ground station."
  }

  step "control-link" {
    full_name   = "The operator sends a control command"
    view        = "mission"
    description = "The transmitter sends the command to the drone's radio receiver."

    highlight {
      connections = ["mission/drone-control"]
    }
  }

  step "receiver-control" {
    full_name   = "The receiver commands the flight controller"
    view        = "quadcopter"
    description = "The radio receiver passes the pilot's commands to the flight controller."

    highlight {
      connections = ["quadcopter/drone/rc-link"]
    }
  }

  step "motor-output" {
    full_name   = "The flight controller drives the ESC"
    view        = "quadcopter"
    description = "The flight controller sends DShot motor commands to the ESC."

    highlight {
      connections = ["quadcopter/drone/motor-control"]
    }
  }

  step "sensor-input" {
    full_name   = "The MCU reads the sensors"
    view        = "flight-controller"
    description = <<-MD
      The MCU reads the **IMU** over SPI.
      It reads the **barometer** over I2C.
    MD

    highlight {
      instances   = [
        "quadcopter/drone/flight-controller/mcu",
        "quadcopter/drone/flight-controller/imu",
        "quadcopter/drone/flight-controller/barometer",
      ]
      connections = [
        "quadcopter/drone/flight-controller/spi-imu",
        "quadcopter/drone/flight-controller/i2c-baro",
      ]
    }
  }

  step "video-output" {
    full_name   = "The ground station displays video"
    view        = "ground-control"
    description = "The ground station PC sends the video feed to the FPV goggles."

    highlight {
      connections = ["ground-control/video-downlink"]
    }
  }
}
