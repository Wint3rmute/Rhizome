flow {
  full_name   = "Private service access"

  step "step-1" {
    full_name   = "Overview"
    view        = "homelab"
    description = "This flow describes how I can access private services on my home server over the VPN."
  }

  step "step-2" {
    full_name   = "Laptop"
    view        = "homelab"
    description = "My laptop cannot access the Thinkcentre machine by itself, it might be outside my home network - in a caffe or at my workplace."

    highlight {
      instances   = [
        "homelab/laptop",
        "homelab/thinkcentre",
      ]
    }
  }

  step "step-3" {
    full_name   = "Personal VPN"
    view        = "homelab"
    description = "However, the laptop is connected to my OVH virtual machine over a Wireguard VPN. OVH VM has a static IP address, acting as a VPN gateway."

    highlight {
      instances   = [
        "homelab/ovh",
        "homelab/laptop",
      ]
      connections = ["homelab/laptop-vpn"]
    }
  }

  step "step-4" {
    full_name   = "In-VPN routing"
    view        = "thinkcentre"
    description = "OVH VM is configured to route IP packets on the `10.0.0.0` private subnet, so it can route requests to thinkcentre's services, for example to the Samba file server!"

    highlight {
      instances   = [
        "homelab/thinkcentre/samba",
        "homelab/ovh",
      ]
      connections = ["homelab/thinkcentre-vpn"]
    }
  }

  step "step-5" {
    full_name   = "DNS"
    view        = "ovh"
    description = "To make it easier, OVH VM also exposes a DNS server, configured in the VPN configuration file. I'm using the [.internal](https://en.wikipedia.org/wiki/.internal) domains, e.x. `torrents.internal` for my Transmission client."

    highlight {
      instances   = [
        "homelab/ovh/dns",
        "homelab/laptop",
      ]
      connections = ["homelab/laptop-vpn"]
    }
  }

  step "step-6" {
    full_name   = "Full flow"
    view        = "homelab"
    description = "Summarizing, my personal services live on the `thinkcentre` server, but the `ovh` VM exposes them over the `wireguard` VPN!"

    highlight {
      instances   = [
        "homelab/laptop",
        "homelab/ovh",
        "homelab/thinkcentre",
      ]
      connections = [
        "homelab/thinkcentre-vpn",
        "homelab/laptop-vpn",
      ]
    }
  }
}

