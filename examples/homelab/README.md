# Homelab

A personal homelab modeled as deployed on the public Rhizome instance: a
laptop, a home router, a ThinkCentre mini PC and an OVH VPS, tied together by
Ethernet, Wi-Fi and a WireGuard VPN.

## What it demonstrates

- **Infrastructure modeling** — physical machines and the services they host
  (`caddy`, `dns` and `grafana` on the VPS; `samba` and `transmission` on the
  ThinkCentre) as nested components
- **Realization with hops** — `photos` opens Immich from the laptop, and
  `realized_by` breaks it down to the links that carry it: the VPN network, the
  two WireGuard tunnels that meet at the VPS, and the Wi-Fi, Ethernet and
  internet hops under each tunnel
- **Protocols that carry each other** — `ip` carries `wireguard`, and `wireguard`
  carries `ip`
- **Icons** — every component picks an icon, so the diagram reads at a glance
- **Annotations** — the `laptop` view carries a Markdown note next to the node
- **Work in progress** — the connections through Caddy have untyped ports and
  stay incomplete (W019), the protocols have no messages, and no component has a
  `full_name` or docs, so the score stays low and the warnings show what is
  left to model
- **Views** — a network overview, one view per machine and the path the VPN
  takes over the internet

## Files

| File                    | Contents                                         |
| ----------------------- | ------------------------------------------------ |
| `main.hcl`              | Project metadata, components and `system "homelab"` |
| `views/homelab.hcl`     | Network overview: machines and their links       |
| `views/laptop.hcl`      | The laptop with an annotation                    |
| `views/ovh.hcl`         | The OVH VPS opened up with its services          |
| `views/thinkcentre.hcl` | The ThinkCentre opened up with its services      |
| `views/wan.hcl`         | The links under the VPN, from home to the VPS    |
