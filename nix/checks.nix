{
  cacert,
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
