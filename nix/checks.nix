{
  cacert,
  cargo-machete,
  craneLib,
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

  nextest = craneLib.cargoNextest (
    testArgs // { cargoNextestExtraArgs = "--workspace"; }
  );

  # nextest does not run doctests.
  doctest = craneLib.cargoDocTest (
    testArgs // { cargoTestExtraArgs = "--workspace"; }
  );
}
