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
            # rhizome-core/build.rs embeds diagnostics and example projects.
            ../SPEC/diagnostics
            (lib.fileset.difference ../examples ../examples/README.md)
          ]
          # Only the server embeds the book excerpts for /llms.txt.
          ++ lib.optionals (builtins.elem "rhizome-server" crates) [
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
