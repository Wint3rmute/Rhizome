{
  lib,
  craneLib,
  wasm-pack,
  wasm-bindgen-cli,
  binaryen,
  lld,
  nodejs,
  llvmPackages,
  src,
  dummy,
  vendorDir,
}:

let
  commonArgs = {
    pname = "rhizome-wasm";
    # Crane requires one (it warns and invents one otherwise). Not the release
    # number, which comes from git.
    version = "0.0.0";
    inherit src;
    cargoVendorDir = vendorDir;
    strictDeps = true;

    # Mirrors the cargo invocation wasm-pack makes, so cached artifacts are reused.
    cargoExtraArgs = "--locked --lib -p rhizome-wasm";
    CARGO_BUILD_TARGET = "wasm32-unknown-unknown";

    # QuickJS (rhizome-core's script engine) is C. nixpkgs' wrapped clang adds
    # flags for the host, so the wasm32 build uses the bare one and is told
    # where the compiler's own headers are.
    CC_wasm32_unknown_unknown = "${llvmPackages.clang-unwrapped}/bin/clang";
    AR_wasm32_unknown_unknown = "${llvmPackages.llvm}/bin/llvm-ar";
    CFLAGS_wasm32_unknown_unknown = "-resource-dir ${llvmPackages.clang}/resource-root";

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

  # The crate's tests, run in Node by wasm-bindgen's test runner. Built in
  # release mode like the package, so both share `cargoArtifacts`.
  node-tests = craneLib.mkCargoDerivation (
    commonArgs
    // {
      inherit cargoArtifacts;
      pname = "rhizome-wasm-tests";
      nativeBuildInputs = [
        wasm-bindgen-cli
        nodejs
      ] ++ commonArgs.nativeBuildInputs;
      CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER = "wasm-bindgen-test-runner";
      buildPhaseCargoCommand = "cargoWithProfile test --locked -p rhizome-wasm --test wasm_test";
      doInstallCargoArtifacts = false;
      installPhaseCommand = "mkdir -p $out";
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

    passthru.tests.node = node-tests;

    meta = {
      description = "WebAssembly bindings for rhizome-core (npm package)";
      license = lib.licenses.eupl12;
    };
  }
)
