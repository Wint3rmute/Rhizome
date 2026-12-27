{
  description = "rhizome dev environment";
  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
  inputs.crane.url = "git+https://github.com/ipetkov/crane";

  outputs = { self, nixpkgs, crane }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f system);
    in
    {
      packages = forAllSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          craneLib = crane.mkLib pkgs;
          rustSrc = pkgs.callPackage ./nix/rust-src.nix { inherit craneLib; };

          # The server is the one artifact users run outside Nix, so on Linux
          # it is a fully static musl binary (runs on any distro, no
          # /nix/store paths). Darwin cannot link statically; it uses the
          # regular toolchain.
          serverPkgs = if pkgs.stdenv.hostPlatform.isLinux then pkgs.pkgsStatic else pkgs;
          serverCraneLib = crane.mkLib serverPkgs;

          rhizome-wasm = pkgs.callPackage ./nix/wasm.nix {
            inherit craneLib;
            src = rustSrc.narrow [ "rhizome-core" "rhizome-render" "rhizome-wasm" ];
            inherit (rustSrc) dummy vendorDir;
          };

          rhizome-frontend = pkgs.callPackage ./nix/frontend.nix {
            # Keep e2e fixtures, VRT baselines and tooling out of the production build.
            src = pkgs.lib.fileset.toSource {
              root = ./web;
              fileset = pkgs.lib.fileset.unions [
                ./web/package.json
                ./web/package-lock.json
                ./web/tsconfig.json
                ./web/sveltekit.config.ts
                ./web/vite.config.ts
                ./web/assets
                ./web/src
                ./web/static
              ];
            };
            inherit rhizome-wasm;
          };

          rhizome = serverPkgs.callPackage ./nix/backend.nix {
            craneLib = serverCraneLib;
            src = rustSrc.narrow [ "rhizome-core" "rhizome-lsp" "rhizome-render" "rhizome-server" "rhizome-cli" ];
            inherit (rustSrc) dummy vendorDir;
            inherit rhizome-frontend;
            gitSha = self.shortRev or self.dirtyShortRev or "unknown";
            # Flakes are pure: CI tag builds pass RHIZOME_GIT_TAG with `--impure`.
            gitTag = builtins.getEnv "RHIZOME_GIT_TAG";
          };

          # Linux only: a Darwin binary would not run in the image.
          rhizome-docker = pkgs.callPackage ./nix/docker.nix {
            inherit rhizome;
          };

          tasks = import ./nix/tasks.nix { inherit pkgs; };
        in
        {
          inherit rhizome-wasm rhizome-frontend rhizome;
        }
        // tasks.scripts
        // pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
          inherit rhizome-docker;
        });

      checks = forAllSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          craneLib = crane.mkLib pkgs;
          rustSrc = pkgs.callPackage ./nix/rust-src.nix { inherit craneLib; };
        in
        import ./nix/checks.nix { inherit (pkgs) cacert cargo-llvm-cov cargo-machete llvmPackages_23; inherit craneLib; src = rustSrc.full; }
        // {
          wasm-test = self.packages.${system}.rhizome-wasm.tests.node;
        });

      devShells = forAllSystems (system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          vrtFontsConf = pkgs.callPackage ./nix/vrt-fonts.nix { };
          tasks = import ./nix/tasks.nix { inherit pkgs; };
        in
        {
          default = pkgs.mkShell {
            packages = tasks.shellInputs ++ (with pkgs; [
              just

              # podman: verifies `.#rhizome-docker` without a daemon; probe 127.0.0.1, not localhost.
            ]);

            shellHook = ''
              export PLAYWRIGHT_BROWSERS_PATH="${pkgs.playwright-driver.browsers}"
              export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
              export RHIZOME_VRT_FONTCONFIG_FILE="${vrtFontsConf}"
            '';
          };
        });
    };
}
