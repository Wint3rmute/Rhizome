# Builds the `rhizome` binary (`rhizome-cli`) with the web frontend embedded.
#
# Stage 3 of the Nix pipeline: consumes the frontend build (stage 2,
# `rhizome-frontend`) and embeds it into the binary via rhizome-server's build.rs
# (rust-embed).
#
# The source is `rustSrc` from flake.nix: the workspace manifests, the crates,
# and SPEC/ + examples/ (rhizome-core's build script embeds the latter two via
# include_str!). Dependencies are vendored from the workspace lockfile, so
# there is no fixed-output hash to maintain by hand.
#
# Built with crane in two derivations: `cargoArtifacts` compiles only the
# third-party dependencies (from a dummy source tree crane derives from the
# manifests and lockfile), and the package derivation reuses that target
# directory to compile just our own crates. Editing Rust, the frontend, or the
# commit SHA therefore never recompiles dependencies; only a Cargo.lock or
# manifest change does. Anything that must not invalidate the dependency layer
# (the git SHA/tag, the frontend copy) is set on the package derivation only.
#
# rhizome-server's build.rs looks for the frontend at `<workspace>/web/build`
# relative to its own CARGO_MANIFEST_DIR — a hardcoded path. `rhizome-frontend` is
# copied there in `preBuild`, so the Rust side needs no change; the copy lands
# in the writable build directory, not the read-only store source.
{
  lib,
  craneLib,
  rhizome-frontend,
  src,
  # Short commit the source was built from, shown in the UI via
  # `/api/version`. Passed in from the flake so this derivation has no git dependency.
  gitSha ? "dev",
  # Release tag the source was built from (e.g. `0.10.0`), shown in the UI
  # alongside the commit. Empty for untagged builds; omitted from the
  # `/api/version` payload then.
  gitTag ? "",
}:

let
  # Shared by both derivations. Every attribute here is part of the dependency
  # layer's cache key, so keep per-commit values out of it.
  commonArgs = {
    pname = "rhizome";
    version = "0.1.0";
    inherit src;
    strictDeps = true;

    # Only the CLI and its dependencies are needed. A bare `cargo build` in this
    # virtual workspace would also compile rhizome-wasm and rhizome-book, neither of
    # which the `rhizome` binary links — mirroring the Dockerfile's
    # `cargo build --release -p rhizome-cli`.
    cargoExtraArgs = "--locked -p rhizome-cli";

    # The crates have their own suites (`just test`); this derivation mirrors the
    # Docker image, which only builds.
    doCheck = false;
  };

  # Third-party dependencies only; rebuilt when Cargo.lock or a manifest changes.
  # The default also runs `cargo check` to warm lint caches; nothing here lints.
  cargoArtifacts = craneLib.buildDepsOnly (
    commonArgs
    // {
      buildPhaseCargoCommand = "cargoWithProfile build ${commonArgs.cargoExtraArgs}";
    }
  );
in
craneLib.buildPackage (
  commonArgs
  // {
    inherit cargoArtifacts;

    # Read by rhizome-server's `option_env!`. Set here rather than in
    # `commonArgs` so only this derivation rebuilds when the commit changes.
    RHIZOME_GIT_SHA = gitSha;
    # Same channel for the release tag (see above).
    RHIZOME_GIT_TAG = gitTag;

    # Place the real frontend where build.rs looks for it (`web/build`), so the
    # binary embeds the production UI rather than the placeholder shell.
    preBuild = ''
      mkdir -p web/build
      cp -r ${rhizome-frontend}/. web/build/
    '';

    meta = {
      description = "Rhizome model-based systems engineering tool (embedded web UI)";
      license = lib.licenses.eupl12;
      mainProgram = "rhizome";
    };
  }
)
