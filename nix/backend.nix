{
  lib,
  craneLib,
  rhizome-frontend,
  src,
  dummy,
  vendorDir,
  gitSha ? "dev",
  gitTag ? "",
}:

let
  # Per-commit values stay out of here: these attributes key the dependency layer.
  commonArgs = {
    pname = "rhizome";
    # Crane requires one (it warns and invents one otherwise). Not the release
    # number, which comes from git.
    version = "0.0.0";
    inherit src;
    cargoVendorDir = vendorDir;
    strictDeps = true;
    cargoExtraArgs = "--locked -p rhizome-cli";
    doCheck = false;
    # `sqlx::query!` checks against the committed .sqlx/ cache: no database in
    # the sandbox.
    SQLX_OFFLINE = "true";
  };

  cargoArtifacts = craneLib.buildDepsOnly (
    builtins.removeAttrs commonArgs [ "src" ]
    // {
      dummySrc = dummy;
      buildPhaseCargoCommand = "cargoWithProfile build ${commonArgs.cargoExtraArgs}";
    }
  );
in
craneLib.buildPackage (
  commonArgs
  // {
    inherit cargoArtifacts;

    RHIZOME_GIT_SHA = gitSha;
    RHIZOME_GIT_TAG = gitTag;
    # What `rhizome --version` prints (rhizome-core's `VERSION`).
    RHIZOME_VERSION = if gitTag == "" then gitSha else "${gitTag} (${gitSha})";

    # rhizome-server's build.rs embeds the frontend from this hardcoded path.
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
