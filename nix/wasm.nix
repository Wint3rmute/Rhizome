{
  lib,
  craneLib,
  wasm-pack,
  wasm-bindgen-cli,
  binaryen,
  lld,
  src,
  dummy,
  vendorDir,
}:

let
  commonArgs = {
    pname = "rhizome-wasm";
    version = "0.1.0";
    inherit src;
    cargoVendorDir = vendorDir;
    strictDeps = true;

    # Mirrors the cargo invocation wasm-pack makes, so cached artifacts are reused.
    cargoExtraArgs = "--locked --lib -p rhizome-wasm";
    CARGO_BUILD_TARGET = "wasm32-unknown-unknown";

    nativeBuildInputs = [ lld ];
    doCheck = false;
  };

  cargoArtifacts = craneLib.buildDepsOnly (
    builtins.removeAttrs commonArgs [ "src" ]
    // {
      dummySrc = dummy;
      buildPhaseCargoCommand = "cargoWithProfile build ${commonArgs.cargoExtraArgs}";
    }
  );
in
craneLib.mkCargoDerivation (
  commonArgs
  // {
    inherit cargoArtifacts;

    # wasm-bindgen-cli must match the wasm-bindgen version in Cargo.lock.
    # wasm-pack uses PATH binaries as is, which keeps the build offline.
    nativeBuildInputs = [
      wasm-pack
      wasm-bindgen-cli
      binaryen
      # Panic messages name vendored source files, which would make the package
      # depend on hundreds of crate sources (460 MiB). `buildPackage` does the same.
      craneLib.removeReferencesToVendoredSourcesHook
    ] ++ commonArgs.nativeBuildInputs;

    buildPhaseCargoCommand = ''
      export HOME=$(mktemp -d)
      wasm-pack build crates/rhizome-wasm --target web --release
    '';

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
