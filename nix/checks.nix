{
  cacert,
  cargo-machete,
  craneLib,
  llvmPackages_23,
  src,
}:

let
  # Same settings as `just lint` / `just test`: dev profile (crane defaults to release).
  commonArgs = {
    pname = "rhizome";
    version = "0.1.0";
    inherit src;
    strictDeps = true;
    CARGO_PROFILE = "dev";
    cargoExtraArgs = "--locked --all-features";
    # jemalloc-sys (via `rhizome-cli`) runs a C `configure` at -O0 here, where
    # Nix's default `_FORTIFY_SOURCE` makes its probes fail with "cannot
    # determine return type of strerror_r".
    hardeningDisable = [ "fortify" ];
    # `sqlx::query!` checks against the committed .sqlx/ cache: no database in
    # the sandbox.
    SQLX_OFFLINE = "true";
  };

  cargoArtifacts = craneLib.buildDepsOnly (
    commonArgs
    // {
      cargoCheckExtraArgs = "--all-targets";
      cargoBuildExtraArgs = "--all-targets";
    }
  );

  # The sandbox has no CA store, which the server's HTTP client loads.
  testArgs = commonArgs // {
    inherit cargoArtifacts;
    SSL_CERT_FILE = "${cacert}/etc/ssl/certs/ca-bundle.crt";
  };
in
{
  fmt = craneLib.cargoFmt { inherit (commonArgs) pname version src; };

  # Unused dependencies: source-based, so it needs no compilation.
  machete = craneLib.mkCargoDerivation {
    inherit (commonArgs) pname version src;
    cargoArtifacts = null;
    doInstallCargoArtifacts = false;
    nativeBuildInputs = [ cargo-machete ];
    buildPhaseCargoCommand = "cargo-machete";
    installPhaseCommand = "mkdir -p $out";
  };

  doc = craneLib.cargoDoc (
    commonArgs
    // {
      inherit cargoArtifacts;
      cargoDocExtraArgs = "--no-deps --all";
    }
  );

  clippy = craneLib.cargoClippy (
    commonArgs
    // {
      inherit cargoArtifacts;
      cargoClippyExtraArgs = "--all-targets -- -D warnings";
    }
  );

  # Single instrumented pass over all tests (incl. doctests, which are unstable
  # and need RUSTC_BOOTSTRAP) with the 80% line-coverage gate; $out is the lcov
  # report. Instrumented builds use their own target dir, so this does not reuse
  # `cargoArtifacts` and compiles dependencies again (cached as a whole by
  # source hash). rustc 1.99 links LLVM 23: keep the pairing in step with
  # `coverage` in tasks.nix.
  coverage = craneLib.cargoLlvmCov (
    testArgs
    // {
      RUSTC_BOOTSTRAP = "1";
      LLVM_COV = "${llvmPackages_23.llvm}/bin/llvm-cov";
      LLVM_PROFDATA = "${llvmPackages_23.llvm}/bin/llvm-profdata";
      cargoLlvmCovExtraArgs = "--workspace --exclude rhizome-wasm --ignore-filename-regex \"crates/.*/tests/\" --doctests --fail-under-lines 80 --lcov --output-path $out";
    }
  );

  nextest = craneLib.cargoNextest (
    testArgs // { cargoNextestExtraArgs = "--workspace"; }
  );

  # nextest does not run doctests.
  doctest = craneLib.cargoDocTest (
    testArgs // { cargoTestExtraArgs = "--workspace"; }
  );
}
