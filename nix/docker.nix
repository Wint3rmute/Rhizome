# The OCI image deployed to ghcr.io and Fly.io.
#
# Stage 4 of the Nix pipeline: consumes the `rhizome-server` binary (stage 3) and wraps
# it in a container image. This replaces the three-stage Dockerfile, whose
# frontend/backend stages re-implemented stages 2–3 by hand.
#
# Built `from scratch`: the binary is a Nix artifact whose dynamic dependencies
# live under /nix/store and are reached by absolute RPATH, so it needs no
# userland from a base image. `dockerTools` walks the binary's closure and
# ships it; the Debian base the Dockerfile used only contributed
# ca-certificates, which is added explicitly below.
#
# Differences from the Dockerfile image, both deliberate:
#   - Sentry mode is set by the frontend derivation (nix/frontend.nix), which
#     builds with VITE_RHIZOME_DEPLOYMENT=prod: errors go to Sentry through the
#     server's tunnel. The Dockerfile no longer sets this, so it builds a dev
#     frontend that sends nothing.
#   - Runs as root, as the Dockerfile image did. The server's data dir is a
#     volume; a non-root user would need the volume chowned to match.
{
  lib,
  dockerTools,
  rhizome-server,
}:

dockerTools.buildLayeredImage {
  name = "rhizome";
  tag = "latest";

  # The binary and its whole /nix/store closure, plus CA certificates for
  # outbound TLS (mirrors the Dockerfile's `ca-certificates` package).
  contents = [
    rhizome-server
    dockerTools.caCertificates
  ];

  extraCommands = ''
    mkdir -p data
  '';

  config = {
    # `rhizome web` binds RHIZOME_ADDR (default 127.0.0.1:3000); the platform
    # forwards to the container port, so bind all interfaces. The data dir
    # defaults to ./rhizome-data relative to cwd, so point it at /data.
    Env = [
      "RHIZOME_ADDR=0.0.0.0:8080"
      "RHIZOME_DATA_DIR=/data"
      "RUST_LOG=info"
    ];

    Labels = {
      "org.opencontainers.image.description" = "Rhizome: model-based systems engineering tool";
    };

    # Absolute path: this image is built from scratch and has no PATH to
    # search. The binary lands at /bin/rhizome (`rhizome` installs into $out/bin).
    Cmd = [ "/bin/rhizome" "web" ];

    WorkingDir = "/";

    ExposedPorts = {
      "8080/tcp" = { };
    };
  };

  meta = {
    description = "Rhizome model-based systems engineering tool (OCI image)";
    license = lib.licenses.eupl12;
    mainProgram = "rhizome";
  };
}
