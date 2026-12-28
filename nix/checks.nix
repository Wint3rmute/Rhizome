{
  cacert,
  cargo-llvm-cov,
  cargo-machete,
  craneLib,
  llvmPackages_23,
  src,
}:

let
  # Same settings as `just lint` / `just test`: dev profile (crane defaults to release).
  commonArgs = {
    pname = "rhizome";
    # Crane requires one (it warns and invents one otherwise). Not the release
    # number, which comes from git.
    version = "0.0.0";
    inherit src;
    strictDeps = true;
    CARGO_PROFILE = "dev";
    cargoExtraArgs = "--locked --all-features";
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

  # rustc links LLVM 23 since 1.99: keep the pairing in step with `coverage` in
  # tasks.nix.
  coverageArgs = commonArgs // {
    # --doctests is unstable.
    RUSTC_BOOTSTRAP = "1";
    LLVM_COV = "${llvmPackages_23.llvm}/bin/llvm-cov";
    LLVM_PROFDATA = "${llvmPackages_23.llvm}/bin/llvm-profdata";
  };
  coverageTestArgs = "--workspace --exclude rhizome-wasm --doctests";

  # Coverage builds use their own flags and target dir, so they need their own
  # dependency build. It runs the command of `coverage` on crane's dummy sources,
  # which have no tests, and so compiles only the dependencies.
  coverageArtifacts = craneLib.buildDepsOnly (
    coverageArgs
    // {
      pname = "rhizome-coverage";
      nativeBuildInputs = [ cargo-llvm-cov ];
      buildPhaseCargoCommand = "cargo llvm-cov test --profile dev --no-report ${commonArgs.cargoExtraArgs} ${coverageTestArgs}";
      doCheck = false;
    }
  );

  # Nothing builds on top of a check, and its compiled output is hundreds of
  # megabytes that CI would upload to the binary cache on every Rust change.
  checkOnly.doInstallCargoArtifacts = false;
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
    // checkOnly
    // {
      inherit cargoArtifacts;
      cargoClippyExtraArgs = "--all-targets -- -D warnings";
    }
  );

  # CI's only run of the host tests: a single instrumented pass (incl. doctests)
  # with the 80% line-coverage gate; $out is the lcov report. rhizome-wasm is left
  # out: its tests run in Node (`node-tests` in wasm.nix).
  coverage = craneLib.cargoLlvmCov (
    coverageArgs
    // {
      cargoArtifacts = coverageArtifacts;
      # The sandbox has no CA store, which the server's HTTP client loads.
      SSL_CERT_FILE = "${cacert}/etc/ssl/certs/ca-bundle.crt";
      cargoLlvmCovExtraArgs = "${coverageTestArgs} --ignore-filename-regex \"crates/.*/tests/\" --fail-under-lines 80 --lcov --output-path $out";
    }
  );
}
