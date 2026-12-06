# `narrow crates` keeps the real files of the listed crates and crane's dummy
# stand-ins for the other members, since cargo needs every member's manifest.
# A derivation then rebuilds only when a crate it compiles changes.
{
  lib,
  runCommand,
  craneLib,
}:

let
  full = lib.sourceByRegex ../. [
    "Cargo\\.toml"
    "Cargo\\.lock"
    "clippy\\.toml"
    "crates"
    "crates/.*"
    "SPEC"
    "SPEC/.*"
    "examples"
    "examples/.*"
    "book"
    "book/src"
    "book/src/(SUMMARY|intro)\\.md"
  ];

  dummy = craneLib.mkDummySrc { src = full; };

  narrow =
    crates:
    let
      real = lib.fileset.toSource {
        root = ../.;
        fileset = lib.fileset.unions (
          [
            ../Cargo.toml
            ../Cargo.lock
            ../SPEC
            ../examples
            # `rhizome-server` embeds these two for /llms.txt.
            ../book/src/SUMMARY.md
            ../book/src/intro.md
          ]
          ++ map (c: ../crates + "/${c}") crates
        );
      };
    in
    runCommand "rhizome-rust-src" { } ''
      cp -r ${dummy} $out
      chmod -R u+w $out
      cp -rf ${real}/. $out/
    '';

  # Vendoring reads only the lockfile, so crane never evaluates a derived tree.
  lockSrc = lib.fileset.toSource {
    root = ../.;
    fileset = ../Cargo.lock;
  };
in
{
  inherit full narrow dummy;
  vendorDir = craneLib.vendorCargoDeps { cargoLock = "${lockSrc}/Cargo.lock"; };
}
