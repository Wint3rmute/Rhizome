# Builds the `rhizome-wasm` WebAssembly package (`crates/rhizome-wasm/pkg/`).
#
# This is stage 1 of the Nix build pipeline (see flake.nix `packages`): it turns
# the Rust `rhizome-wasm` crate into the npm package that the web frontend imports
# as `file:../crates/rhizome-wasm/pkg/`.
#
# It mirrors `just wasm` exactly — same `wasm-pack build --target web --release`
# invocation — but hermetically: `cargoLock` vendors the workspace's Cargo.lock
# dependencies, and `wasm-bindgen-cli` is pinned to the version the locked
# nixpkgs ships, which must match the `wasm-bindgen` crate in Cargo.lock (both
# 0.2.130 today). wasm-pack picks the CLI up from PATH instead of downloading
# it, so the sandboxed build needs no network. The same holds for `wasm-opt`
# (binaryen): the release profile optimizes with it, and wasm-pack uses a
# PATH-provided `wasm-opt` as is (no version check), so `binaryen` below is
# what keeps the optimizer working offline.
#
# Built with crane like the server (see nix/backend.nix): `cargoArtifacts`
# compiles the wasm32 dependency tree once, from a dummy source, and the
# wasm-pack run reuses it, so a change to our own crates only recompiles those.
# The dependency build uses the same cargo invocation wasm-pack makes
# (`cargo build --lib --release --target wasm32-unknown-unknown`) so that
# cargo's fingerprints match and the cached artifacts are actually reused.
#
# `HOME` is redirected to a scratch dir because wasm-pack writes its cache under
# `$HOME/.cache/.wasm-pack`; without it the sandbox's read-only HOME fails.
{
  lib,
  craneLib,
  wasm-pack,
  wasm-bindgen-cli,
  binaryen,
  lld,
  src,
}:

let
  commonArgs = {
    pname = "rhizome-wasm-pkg";
    version = "0.1.0";
    inherit src;
    strictDeps = true;

    # What wasm-pack builds: the cdylib of one package, for wasm32.
    cargoExtraArgs = "--locked --lib -p rhizome-wasm";
    CARGO_BUILD_TARGET = "wasm32-unknown-unknown";

    # rustc on NixOS links wasm via `lld`; the dependency build links too (the
    # cdylib), so both derivations need it.
    nativeBuildInputs = [ lld ];

    # Not a native build: no tests to run here.
    doCheck = false;
  };

  # Dependencies only, for wasm32; rebuilt when Cargo.lock or a manifest changes.
  cargoArtifacts = craneLib.buildDepsOnly (
    commonArgs
    // {
      buildPhaseCargoCommand = "cargoWithProfile build ${commonArgs.cargoExtraArgs}";
    }
  );
in
craneLib.mkCargoDerivation (
  commonArgs
  // {
    inherit cargoArtifacts;

    nativeBuildInputs = [
      wasm-pack
      wasm-bindgen-cli
      # `wasm-opt` for the release profile's optimize step: wasm-pack prefers a
      # PATH binary over downloading binaryen (no version check), which is what
      # makes the sandboxed build hermetic. Without it the step tries to fetch
      # binaryen from GitHub releases and the build fails offline.
      binaryen
    ] ++ commonArgs.nativeBuildInputs;

    # `just wasm`, verbatim, on top of crane's vendored dependencies and the
    # cached wasm32 artifacts.
    buildPhaseCargoCommand = ''
      export HOME=$(mktemp -d)
      wasm-pack build crates/rhizome-wasm --target web --release
    '';

    # The derivation *is* the pkg directory: step 2 depends on its contents as an
    # npm `file:` dependency. The target directory is not kept: there is no
    # downstream cargo build to reuse it.
    doInstallCargoArtifacts = false;
    installPhaseCommand = ''
      mkdir -p $out
      cp -r crates/rhizome-wasm/pkg/. $out/
    '';

    meta = {
      description = "WebAssembly bindings for rhizome-core (npm package)";
      license = lib.licenses.eupl12;
    };
  }
)
