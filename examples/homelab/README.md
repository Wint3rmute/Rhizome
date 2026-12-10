# Homelab

A personal homelab modeled as deployed on the public Rhizome instance: a
laptop, a home router, a ThinkCentre mini PC and an OVH VPS, tied together by
Ethernet, Wi-Fi and a WireGuard VPN.

## What it demonstrates

- **Infrastructure modeling** — physical machines and the services they host
  (`caddy`, `dns` and `grafana` on the VPS; `samba` and `transmission` on the
  ThinkCentre) as nested components
- **Icons** — every component picks an icon, so the diagram reads at a glance
- **Annotations** — the `laptop` view carries a Markdown note next to the node
- **Work in progress** — the ports use a `data` protocol that is not defined
  yet (W014), the router's ports are untyped, and no component has a
  `full_name` or docs, so the score stays low and the warnings show what is
  left to model
- **Views** — a network overview plus one view per machine

## Files

| File                    | Contents                                         |
| ----------------------- | ------------------------------------------------ |
| `main.hcl`              | Project metadata, components and `system "homelab"` |
| `views/homelab.hcl`     | Network overview: machines and their links       |
| `views/laptop.hcl`      | The laptop with an annotation                    |
| `views/ovh.hcl`         | The OVH VPS opened up with its services          |
| `views/thinkcentre.hcl` | The ThinkCentre opened up with its services      |
