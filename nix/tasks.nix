# Runnable scripts for every `just` recipe (see Justfile). Each script
# declares exactly the binaries it needs via absolute store paths (e.g.
# `{pkgs.cargo}/bin/cargo`), so `nix run .#lint-rust` realizes only the Rust
# toolchain — never Node, browsers, or mdbook. Scripts execute in the
# caller's working tree (like `nix develop`, unlike `nix build`, which
# snapshots the git tree), so dirty edits and incremental `target/` /
# `node_modules/` keep working. `wasm` / `web-build` stay as `nix build`
# derivations (see wasm.nix / frontend.nix).
#
# Toolchain packages are declared once in `taskInputs` below: each script
# uses its entry for `runtimeInputs`, and the union is exported as
# `shellInputs` for the interactive devshell in flake.nix (which adds only
# devshell-only extras like `just`, `gh`, `flyctl`). When adding a task, add
# its inputs to `taskInputs` — never inline a new `runtimeInputs` list.
{ pkgs }:

let
  write = pkgs.writeShellApplication;
  browsers = pkgs.playwright-driver.browsers;
  fontsConf = pkgs.callPackage ./vrt-fonts.nix { };
  # Browser-mode web tasks (vitest browser project, e2e, VRT) need Nix's
  # browsers instead of ~/.cache/ms-playwright, plus the pinned VRT fonts.
  # Nixpkgs' playwright-driver version must match the `playwright` version
  # pinned in web/package.json.
  playwrightEnv = ''
    export PLAYWRIGHT_BROWSERS_PATH="${browsers}"
    export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
    export RHIZOME_VRT_FONTCONFIG_FILE="${fontsConf}"
  '';

  # The shipped binary for browser runs against `rhizome web` (e2e,
  # tutorials). CI passes a prebuilt one; locally it is built here.
  rhizomeBin = ''
    if [ -z "''${RHIZOME_BIN:-}" ]; then
      RHIZOME_BIN="$(nix build --no-link --print-out-paths .#rhizome)/bin/rhizome"
    fi
    export RHIZOME_BIN
  '';

  # Legacy `favicon.ico` (16/32/48 px) for browsers without SVG favicon
  # support: the black mark on a white rounded square, matching favicon.svg. Defines `render_favicon_ico <out.ico>`;
  # used by `assets`. Root-relative paths.
  faviconIcoLib = ''
    render_favicon_ico() {
      local out="$1" tmp s inner
      local -a frames=()
      tmp=$(mktemp -d)
      for s in 16 32 48; do
        inner=$((s * 84 / 100))
        # white rounded square (radius 9.4% of the side, as the original
        # favicon), the black mark centred on it
        magick -size "''${s}x''${s}" xc:none -fill white \
          -draw "roundrectangle 0,0 $((s - 1)),$((s - 1)) $((s * 94 / 1000)),$((s * 94 / 1000))" "$tmp/bg$s.png"
        magick -background none -density 1200 media/remotion/public/molecule-ref.svg \
          -trim +repage -resize "''${inner}x''${inner}" "$tmp/mark$s.png"
        magick "$tmp/bg$s.png" "$tmp/mark$s.png" -gravity center -composite "$tmp/$s.png"
        frames+=("$tmp/$s.png")
      done
      magick "''${frames[@]}" "$out"
      rm -rf "$tmp"
    }
  '';

  # Browser wiring shared by the Remotion render scripts (`logo-intro`,
  # `logo-social`; see media/remotion/README.md for the manual equivalent).
  # Always points Remotion at the Nix-provided chrome-headless-shell via
  # --browser-executable (pinned by flake.lock, no network download): the
  # shell ships for Linux and macOS alike, only the inner directory differs
  # (chrome-headless-shell-linux64 vs chrome-headless-shell-mac-arm64).
  # Remotion's bundled ffmpeg and compositor are dynamically linked and do
  # not run on NixOS, so on Linux it is also pointed at the Nix ones via
  # --binaries-directory; on macOS its own bundled binaries run fine.
  remotionBrowser = ''
    mkdir -p /tmp/remotion-nix-bin
    ln -sf "$(dirname "$(command -v ffmpeg)")/ffmpeg" /tmp/remotion-nix-bin/ffmpeg
    ln -sf "$(dirname "$(command -v ffmpeg)")/ffprobe" /tmp/remotion-nix-bin/ffprobe
    EXTRA=()
    BROWSER=""
    for candidate in \
      "$PLAYWRIGHT_BROWSERS_PATH"/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell \
      "$PLAYWRIGHT_BROWSERS_PATH"/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell; do
      if [ -x "$candidate" ]; then BROWSER="$candidate"; fi
    done
    if [ -z "''${BROWSER:-}" ]; then
      echo "chrome-headless-shell not found in $PLAYWRIGHT_BROWSERS_PATH" >&2
      exit 1
    fi
    EXTRA+=(--browser-executable="$BROWSER")
    if [ "$(uname -s)" = Linux ]; then
      # Software WebGL via SwiftShader on ANGLE (plain --gl=swiftshader is a
      # legacy flag modern Chrome ignores, leaving WebGL unavailable).
      # A Wayland session makes ANGLE request VK_KHR_wayland_surface, which
      # SwiftShader's Vulkan lacks; hide it so ANGLE takes the headless path.
      unset WAYLAND_DISPLAY
      EXTRA+=(--gl=swangle)
      if [ -e node_modules/@remotion/compositor-linux-x64-gnu/remotion ]; then
        ln -sf "$PWD/node_modules/@remotion/compositor-linux-x64-gnu/remotion" /tmp/remotion-nix-bin/remotion
        EXTRA+=(--binaries-directory=/tmp/remotion-nix-bin)
      fi
    fi
  '';

  # The wordmark face for the logo lockup. nixpkgs ships Inter only as a
  # variable TTF and a .ttc collection, and opentype.js (media/src/lockup.mjs)
  # reads neither, so the static "Inter Display Bold" face (Inter's optical
  # size for large text) is pulled out of the collection. Pinned by flake.lock
  # like every other input, so `assets-verify` stays byte-stable.
  wordmarkFont = pkgs.runCommand "inter-display-bold" {
    nativeBuildInputs = [ (pkgs.python3.withPackages (p: [ p.fonttools ])) ];
  } ''
    mkdir -p "$out"
    python3 - <<'EOF'
    import os
    from fontTools.ttLib import TTCollection
    collection = TTCollection("${pkgs.inter}/share/fonts/truetype/Inter.ttc")
    faces = [f for f in collection.fonts if f["name"].getDebugName(4) == "Inter Display Bold"]
    assert len(faces) == 1, "Inter Display Bold not found in Inter.ttc"
    faces[0].save(os.path.join(os.environ["out"], "InterDisplay-Bold.ttf"))
    EOF
  '';

  # The icons of the web app, in the version that its lockfile pins. `assets`
  # writes them down for the Rust renderer.
  lucideIcons =
    let
      lockfile = builtins.fromJSON (builtins.readFile ../web/package-lock.json);
      lucide = lockfile.packages."node_modules/lucide-static";
      archive = pkgs.fetchurl { url = lucide.resolved; hash = lucide.integrity; };
    in
    pkgs.runCommand "rhizome-lucide-icons.json" { } ''
      tar -xOf ${archive} package/icon-nodes.json > "$out"
    '';

  # mold links Rust builds on Linux (`-fuse-ld=mold` in `.cargo/config.toml`): after
  # an edit, relinking the debug test and server binaries is most of the wait,
  # and mold does it several times faster than GNU ld. gcc still drives the link,
  # and nixpkgs wraps mold like `ld`, so rpaths and the dynamic linker stay
  # Nix-correct. Without it the first link fails with "cannot find ld.mold".
  # macOS has no mold and keeps Apple's linker, so the list is empty there.
  moldInputs = pkgs.lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.mold;

  # The `cc` driver. rustc links build scripts, proc macros and binaries through
  # it, and nixpkgs' `rustc` brings none of its own. `lld` is not a substitute:
  # it is the linker behind that driver, not a `cc`.
  #
  # On macOS every Rust binary links `-liconv`, which nixpkgs strips from the
  # Apple SDK and ships as its own package. A devshell puts that package on the
  # linker's search path; `nix run` only sets PATH, so `cc` has to do it here.
  # It is clang, the compiler `nix build` uses on macOS.
  ccInputs =
    if pkgs.stdenv.hostPlatform.isDarwin then
      [
        (pkgs.writeShellScriptBin "cc" ''
          export LIBRARY_PATH="${pkgs.lib.getLib pkgs.libiconv}/lib''${LIBRARY_PATH:+:$LIBRARY_PATH}"
          exec ${pkgs.stdenv.cc}/bin/cc "$@"
        '')
      ]
    else
      [ pkgs.gcc ];

  # Every task that compiles Rust lists these.
  linkInputs = ccInputs ++ moldInputs;

  # Remove this binding and use pkgs.commitizen once nixos-unstable includes
  # https://github.com/NixOS/nixpkgs/pull/610083 and flake.lock is updated.
  commitizen = pkgs.commitizen.overrideAttrs (old: {
    # Commitizen 4.19.4 requires deprecated < 2, but nixpkgs ships 3.x.
    pythonRelaxDeps = (old.pythonRelaxDeps or [ ]) ++ [ "deprecated" ];
    # pytest-regressions 2.11 looks for different snapshot filenames.
    disabledTests = (old.disabledTests or [ ]) ++ [ "test_breaking_change_content_v1_beta" ];
  });

  # Single source of truth for toolchain packages (see header).
  taskInputs = with pkgs; {
    bump = [ commitizen git coreutils bash ];
    changelog = [ commitizen git coreutils bash ];
    format = [ cargo rustfmt nodejs coreutils bash ];
    "lint-rust" = [ cargo rustc rustfmt clippy cargo-machete lld coreutils bash ] ++ linkInputs;
    doc = [ cargo rustc lld coreutils bash ] ++ linkInputs;
    "lint-frontend" = [ nodejs coreutils bash ];
    "lint-commit" = [ commitizen git coreutils bash ];
    audit = [ cargo cargo-audit coreutils bash ];
    "cache-deps" = [ findutils gawk gnugrep gnused coreutils bash ];
    "audit-npm" = [ nodejs coreutils bash ];
    # rustup, not nixpkgs' rustc: the point is a toolchain *older* than the
    # pinned one.
    msrv = [ rustup gnugrep gnused coreutils bash ] ++ linkInputs;
    "install-web" = [ nodejs coreutils bash ];
    "test-rust" = [ cargo rustc lld coreutils bash ] ++ linkInputs;
    "sqlx-prepare" = [ cargo rustc sqlx-cli lld coreutils bash ] ++ linkInputs;
    "db-diagram" = [ sqlx-cli tbls imagemagick gnused coreutils bash ];
    "examples-readme" = [ cargo rustc lld coreutils bash ] ++ linkInputs;
    "test-web" = [ nodejs playwright-driver.browsers coreutils bash ];
    "test-e2e" = [ nodejs playwright-driver.browsers python3 coreutils bash ];
    coverage = [ rustc cargo cargo-llvm-cov llvmPackages_23.llvm coreutils bash ] ++ linkInputs;
    build = [ cargo rustc lld nodejs coreutils bash ] ++ linkInputs;
    book = [ cargo rustc mdbook lld coreutils bash ] ++ linkInputs;
    "book-accept" = [ cargo rustc mdbook lld coreutils bash ] ++ linkInputs;
    "book-serve" = [ cargo rustc mdbook lld coreutils bash ] ++ linkInputs;
    brandbook = [ coreutils gnugrep bash ];
    vrt = [ nodejs playwright-driver.browsers coreutils bash ];
    "vrt-quick" = [ nodejs playwright-driver.browsers coreutils bash ];
    "vrt-accept" = [ nodejs playwright-driver.browsers coreutils bash ];
    assets = [ imagemagick nodejs coreutils bash ];
    "assets-verify" = [ git nodejs coreutils bash ];
    "launch-video" = [ nodejs playwright-driver.browsers ffmpeg coreutils bash ];
    "logo-intro" = [ nodejs playwright-driver.browsers ffmpeg coreutils bash ];
    "logo-social" = [ nodejs playwright-driver.browsers ffmpeg coreutils bash ];
    "logo-social-shots" = [ nodejs playwright-driver.browsers curl coreutils bash ];
    media = [ imagemagick nodejs playwright-driver.browsers ffmpeg curl coreutils bash ];
    remotion = [ nodejs coreutils bash ];
    "video-frames" = [ nodejs playwright-driver.browsers coreutils bash ];
    "video-frames-accept" = [ nodejs playwright-driver.browsers coreutils bash ];
    "video-renders" = [ nodejs playwright-driver.browsers ffmpeg coreutils bash ];
    dev = taskInputs.serve ++ taskInputs.build ++ [ cargo-watch ];
    dev-web = [ nodejs coreutils bash ];
    storybook = [ nodejs coreutils bash ];
    serve = [ cargo rustc lld coreutils bash ] ++ linkInputs;
  };

  scripts = rec {
    bump = write {
      name = "bump";
      runtimeInputs = taskInputs.bump;
      text = ''
        headline="$1"
        shift
        exec ${commitizen}/bin/cz bump --annotated-tag-message "$headline" "$@"
      '';
    };

    changelog = write {
      name = "changelog";
      runtimeInputs = taskInputs.changelog;
      text = ''
        exec ${commitizen}/bin/cz changelog "$@"
      '';
    };

    format = write {
      name = "format";
      runtimeInputs = taskInputs.format;
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo fmt --all
        cd web || exit 1
        ${pkgs.nodejs}/bin/npm run format
      '';
    };

    lint-rust = write {
      name = "lint-rust";
      runtimeInputs = taskInputs."lint-rust";
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo fmt --all -- --check
        ${pkgs.cargo}/bin/cargo clippy --all-targets --all-features -- -D warnings
        # Unused dependencies (heuristic, source-based; no compilation needed).
        ${pkgs.cargo-machete}/bin/cargo-machete
        ${pkgs.cargo}/bin/cargo doc --no-deps --all
      '';
    };

    # API reference only (`cargo doc`); `lint-rust` also builds docs, plus
    # fmt + clippy. Used by docs.yml, which uploads target/doc for Pages.
    doc = write {
      name = "doc";
      runtimeInputs = taskInputs.doc;
      text = ''
        set -euo pipefail
        exec ${pkgs.cargo}/bin/cargo doc --no-deps --all
      '';
    };

    lint-frontend = write {
      name = "lint-frontend";
      runtimeInputs = taskInputs."lint-frontend";
      text = ''
        set -euo pipefail
        cd web || exit 1
        ${pkgs.nodejs}/bin/npm run sync
        ${pkgs.nodejs}/bin/npm run format:check
        ${pkgs.nodejs}/bin/npm run eslint
        ${pkgs.nodejs}/bin/npm run knip
        ${pkgs.nodejs}/bin/npm run check-only
        # media/: the Remotion compositions and the tutorial scripts.
        cd ../media || exit 1
        ${pkgs.nodejs}/bin/npm ci --ignore-scripts --no-audit --no-fund
        exec ${pkgs.nodejs}/bin/npm run remotion:lint
      '';
    };

    lint-commit = write {
      name = "lint-commit";
      runtimeInputs = taskInputs."lint-commit";
      text = ''
        set -euo pipefail
        base="''${1:-origin/main}"
        if [ -z "$(${pkgs.git}/bin/git rev-list "$base"..HEAD)" ]; then
          echo "No commits since $base, nothing to check."
        else
          exec ${commitizen}/bin/cz check --rev-range "$base"..HEAD
        fi
      '';
    };

    # Copies the dependencies of finished builds (`nix build` out-links) into a
    # directory that Nix can use as a binary cache: `cache-deps <dir> <result>…`.
    # CI keeps it between runs (.github/actions/save-nix-deps). Left out:
    #
    #   - what cache.nixos.org has;
    #   - this repo's own code, which most commits change. By name: `rhizome-…`
    #     without `-deps`.
    #
    # Does nothing when the directory already has every dependency. Otherwise it
    # also drops those these builds no longer use, so the cache cannot grow.
    "cache-deps" = write {
      name = "cache-deps";
      runtimeInputs = taskInputs."cache-deps";
      text = ''
        cache=$1
        shift
        tmp=$(mktemp -d)
        changed() { echo "changed=$1" >> "''${GITHUB_OUTPUT:-/dev/stdout}"; }

        # Every output that any step of these builds makes, built here or not.
        nix-store --query --deriver "$@" \
          | xargs nix-store --query --requisites | grep '\.drv$' \
          | xargs nix-store --query --outputs | sort -u \
          | awk '!/\/[a-z0-9]+-rhizome-/ || /-deps-/' > "$tmp/used"

        while read -r path; do [ ! -e "$path" ] || echo "$path"; done < "$tmp/used" \
          | xargs nix path-info --sigs | awk '!/cache\.nixos\.org-1:/ { print $1 }' > "$tmp/deps"

        narinfo() { sed -E "s|^/nix/store/([a-z0-9]+)-.*|$cache/\1.narinfo|"; }
        while read -r path; do
          [ -e "$(narinfo <<< "$path")" ] || echo "$path"
        done < "$tmp/deps" > "$tmp/new"
        echo "$(wc -l < "$tmp/deps") dependencies, $(wc -l < "$tmp/new") of them new"
        if [ ! -s "$tmp/new" ]; then
          changed false
          exit
        fi
        head -n 40 "$tmp/new"

        # Uncompressed, since the cache action compresses the whole directory.
        # `nix copy` insists on complete closures, so it brings along paths that
        # cache.nixos.org has; they go again below.
        xargs nix copy --to "file://$cache?compression=none" < "$tmp/new"
        narinfo < "$tmp/used" | sort > "$tmp/keep"
        find "$cache" -name '*.narinfo' | sort | comm -23 - "$tmp/keep" | xargs -r rm
        find "$cache" -name '*.narinfo' -print0 \
          | xargs -0 awk '/^Sig: cache\.nixos\.org-1:/ { print FILENAME }' | sort -u | xargs -r rm
        find "$cache" -name '*.narinfo' -print0 \
          | xargs -0 sed -n "s|^URL: |$cache/|p" | sort -u > "$tmp/keep"
        find "$cache/nar" -type f | sort | comm -23 - "$tmp/keep" | xargs -r rm
        du -sh "$cache"
        changed true
      '';
    };

    # Advisory scan of Cargo.lock (audit.yml): `cargo audit` exits non-zero on
    # real vulnerabilities but allows informational warnings, which is the
    # intended gate.
    audit = write {
      name = "audit";
      runtimeInputs = taskInputs.audit;
      text = ''
        set -euo pipefail
        exec ${pkgs.cargo}/bin/cargo audit
      '';
    };

    # Advisory scan of the npm lockfiles (audit.yml). Fails on
    # high and critical advisories; lower ones are printed but allowed. Reads
    # the lockfiles only, so it needs no `npm ci`. Both are scanned even when
    # the first one fails.
    "audit-npm" = write {
      name = "audit-npm";
      runtimeInputs = taskInputs."audit-npm";
      text = ''
        set -euo pipefail
        status=0
        for dir in web media; do
          echo "== $dir/package-lock.json"
          ${pkgs.nodejs}/bin/npm audit --prefix "$dir" --package-lock-only --audit-level=high || status=1
        done
        exit "$status"
      '';
    };

    # Type-checks the whole workspace (tests included) on the oldest Rust the
    # manifests promise to support, so `rust-version` in Cargo.toml is tested
    # instead of just declared. The version is read from there: raising the
    # MSRV is one edit. `--locked` checks the committed Cargo.lock, the same
    # dependency set every other job builds.
    msrv = write {
      name = "msrv";
      runtimeInputs = taskInputs.msrv;
      text = ''
        set -euo pipefail
        version=$(grep -m1 '^rust-version' Cargo.toml | sed 's/.*"\(.*\)".*/\1/')
        if [ -z "$version" ]; then
          echo "no rust-version in the workspace Cargo.toml" >&2
          exit 1
        fi
        echo "Checking the workspace on Rust $version"
        rustup toolchain install "$version" --profile minimal --no-self-update
        exec cargo "+$version" check --workspace --all-targets --locked
      '';
    };

    # Installs web/ dependencies (`npm ci`). CI glue: the other web tasks
    # assume node_modules exists (locally provided by `just dev`/manual runs),
    # and `just` itself lives in the devshell, so CI cannot reach `npm` except
    # through a task script.
    install-web = write {
      name = "install-web";
      runtimeInputs = taskInputs."install-web";
      text = ''
        set -euo pipefail
        cd web || exit 1
        exec ${pkgs.nodejs}/bin/npm ci
      '';
    };

    test-rust = write {
      name = "test-rust";
      runtimeInputs = taskInputs."test-rust";
      text = ''
        exec ${pkgs.cargo}/bin/cargo test --quiet --all "$@"
      '';
    };

    # Refreshes rhizome-server's committed query cache (`.sqlx/`), which the
    # `sqlx::query!` macros compile against instead of a live database
    # (`SQLX_OFFLINE`, set in .cargo/config.toml and nix/backend.nix). The
    # schema comes from a scratch database built from the migrations, so the
    # cache always matches them. With `--check` it only verifies the cache;
    # the rust workflow runs that, so a stale cache fails CI.
    sqlx-prepare = write {
      name = "sqlx-prepare";
      runtimeInputs = taskInputs."sqlx-prepare";
      text = ''
        set -euo pipefail
        scratch=$(mktemp -d)
        trap 'rm -rf "$scratch"' EXIT
        export DATABASE_URL="sqlite://$scratch/rhizome.db"
        cd crates/rhizome-server || exit 1
        ${pkgs.sqlx-cli}/bin/sqlx database create
        ${pkgs.sqlx-cli}/bin/sqlx migrate run --source migrations
        ${pkgs.cargo}/bin/cargo sqlx prepare "$@" -- --all-targets
      '';
    };

    # Regenerates SPEC/schema.png (the ER diagram) from the migrations,
    # via tbls. Like sqlx-prepare it goes through a scratch database, so the
    # output reflects the migrations and not a developer's local db. tbls also
    # writes per-table Markdown and SVGs; only the diagram is kept. With --check
    # it compares against SPEC/schema.png instead of writing, and the rust
    # workflow runs that, so a stale diagram fails CI.
    db-diagram = write {
      name = "db-diagram";
      runtimeInputs = taskInputs."db-diagram";
      text = ''
        set -euo pipefail
        check=0
        if [ "$#" -gt 0 ] && [ "$1" = "--check" ]; then check=1; fi
        scratch=$(mktemp -d)
        trap 'rm -rf "$scratch"' EXIT
        dsn="sqlite://$scratch/rhizome.db"
        (cd crates/rhizome-server && DATABASE_URL="$dsn" sqlx database create && DATABASE_URL="$dsn" sqlx migrate run --source migrations)
        tbls doc "$dsn" "$scratch/schema" -f
        # tbls' own PNG output fills the relation curves into black blobs, so
        # it renders the SVG and ImageMagick rasterises that, with the pinned
        # VRT fonts so text looks the same on every machine (CI included).
        # Arial is metric-compatible with Liberation Sans, which the pinned set has.
        sed -i 's/font-family="Arial/font-family="Liberation Sans/' "$scratch/schema/schema.svg"
        FONTCONFIG_FILE=${fontsConf} magick "$scratch/schema/schema.svg" "$scratch/schema/schema.png"
        if [ "$check" -eq 1 ]; then
          # Pixel comparison, not byte comparison: a re-encoded PNG with the
          # same picture is not stale. Differing sizes make compare fail too.
          if ! compare -metric AE -fuzz 1% SPEC/schema.png "$scratch/schema/schema.png" null: 2>/dev/null; then
            echo "SPEC/schema.png is stale. Run \`just db-diagram\` and commit the result." >&2
            exit 1
          fi
        else
          cp "$scratch/schema/schema.png" SPEC/schema.png
        fi
      '';
    };

    # Rewrites the generated table in examples/README.md from each example's
    # `project` block. `just test` (the same unit test, without the env var)
    # fails in CI when the table is stale.
    examples-readme = write {
      name = "examples-readme";
      runtimeInputs = taskInputs."examples-readme";
      text = ''
        export RHIZOME_UPDATE_EXAMPLES_README=1
        exec ${pkgs.cargo}/bin/cargo test --quiet -p rhizome-core --lib -- examples::tests::readme_table_matches_examples
      '';
    };

    test-web = write {
      name = "test-web";
      runtimeInputs = taskInputs."test-web";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        cd web || exit 1
        exec ${pkgs.nodejs}/bin/npm run test -- "$@"
      '';
    };

    test-e2e = write {
      name = "test-e2e";
      runtimeInputs = taskInputs."test-e2e";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        cd web || exit 1
        # Fail fast when the installed Playwright driver expects browser
        # revisions absent from the Nix-provided browsers (see flake.nix).
        # Catches both a package.json/flake.lock pin mismatch and a stale
        # web/node_modules resolving an old driver.
        ${pkgs.python3}/bin/python3 -c '
        import glob, json, os, sys
        match = glob.glob("node_modules/playwright-core/browsers.json")
        expected = set()
        for path in match:
            for b in json.load(open(path))["browsers"]:
                if b["name"] in ("chromium", "chromium-headless-shell"):
                    expected.add(b["name"].replace("-", "_") + "-" + b["revision"])
        missing = expected - set(os.listdir(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
        if missing:
            sys.exit("playwright/nix browser mismatch, missing: " + ", ".join(sorted(missing)))
        print("playwright browsers match: " + ", ".join(sorted(expected)))
        '
        # The shipped binary. CI passes a prebuilt one; locally it is built here.
        if [ -z "''${RHIZOME_BIN:-}" ]; then
          RHIZOME_BIN="$(cd .. && nix build --no-link --print-out-paths .#rhizome)/bin/rhizome"
        fi
        export RHIZOME_BIN
        exec ${pkgs.nodejs}/bin/npm run test:e2e -- "$@"
      '';
    };

    # NOTE: rustc's coverage profiles require matching LLVM tools — rustc 1.99
    # links LLVM 23, so this pairs it with `llvmPackages_23` (an older llvm-cov
    # cannot read the new profile format). Keep the two in step on toolchain
    # bumps.
    coverage = write {
      name = "coverage";
      runtimeInputs = taskInputs.coverage;
      text = ''
        set -euo pipefail
        mkdir -p target/coverage
        export RUSTC_BOOTSTRAP=1
        export LLVM_COV="${pkgs.llvmPackages_23.llvm}/bin/llvm-cov"
        export LLVM_PROFDATA="${pkgs.llvmPackages_23.llvm}/bin/llvm-profdata"
        ${pkgs.cargo}/bin/cargo llvm-cov --workspace --all-features --exclude rhizome-wasm --ignore-filename-regex "crates/.*/tests/" --doctests --fail-under-lines 80 --lcov --output-path target/coverage/lcov.info
        exec ${pkgs.cargo}/bin/cargo llvm-cov report -p rhizome-core -p rhizome-render -p rhizome-cli -p rhizome-server -p rhizome-book --ignore-filename-regex "crates/.*/tests/" --cobertura --output-path target/coverage/cobertura.xml
      '';
    };

    build = write {
      name = "build";
      runtimeInputs = taskInputs.build;
      text = ''
        set -euo pipefail
        (
          cd web || exit 1
          ${pkgs.nodejs}/bin/npm run build-storybook
        )
        exec ${pkgs.cargo}/bin/cargo build --release --all-targets
      '';
    };

    book = write {
      name = "book";
      runtimeInputs = taskInputs.book;
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo build --quiet --bin rhizome-book
        exec ${pkgs.mdbook}/bin/mdbook build book
      '';
    };

    brandbook = write {
      name = "brandbook";
      runtimeInputs = taskInputs.brandbook;
      text = ''
        out=out/brandbook
        public=media/remotion/public
        renders=media/renders
        videos=("$renders"/video/rhizome-intro-{light,dark}.mp4)

        for video in "''${videos[@]}"; do
          if [ ! -s "$video" ] || grep -aqx 'version https://git-lfs.github.com/spec/v1' "$video"; then
            echo "Missing video data for $video. Run git lfs pull --include='media/renders/video/rhizome-intro-*.mp4'." >&2
            exit 1
          fi
        done

        install -Dm644 media/brandbook/index.html "$out/index.html"
        install -Dm644 -t "$out/assets" \
          "$public"/{lockup-ref,lockup-ref-white,molecule-ref,molecule-ref-white}.svg \
          "$public/gradient.jpg" \
          "$renders"/molecule/{construction-ref,construction-ref-dark}.svg \
          "$renders"/video/{rhizome-intro-light,rhizome-intro-dark,rhizome-remotion-social}.jpg \
          "''${videos[@]}"
      '';
    };

    book-accept = write {
      name = "book-accept";
      runtimeInputs = taskInputs."book-accept";
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo build --quiet --bin rhizome-book
        export BOOKLOCK_ACCEPT_CHANGES=1
        exec ${pkgs.mdbook}/bin/mdbook build book
      '';
    };

    book-serve = write {
      name = "book-serve";
      runtimeInputs = taskInputs."book-serve";
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo build --release --quiet --bin rhizome-book
        exec ${pkgs.mdbook}/bin/mdbook serve book
      '';
    };

    vrt = write {
      name = "vrt";
      runtimeInputs = taskInputs.vrt;
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        (
          cd web || exit 1
          ${pkgs.nodejs}/bin/npm run build-storybook -- --quiet
        )
        cd web || exit 1
        exec ${pkgs.nodejs}/bin/npm run test:vrt -- "$@"
      '';
    };

    vrt-quick = write {
      name = "vrt-quick";
      runtimeInputs = taskInputs."vrt-quick";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        cd web || exit 1
        exec ${pkgs.nodejs}/bin/npm run test:vrt -- "$@"
      '';
    };

    vrt-accept = write {
      name = "vrt-accept";
      runtimeInputs = taskInputs."vrt-accept";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        (
          cd web || exit 1
          ${pkgs.nodejs}/bin/npm run test:vrt:accept -- "$@"
        )
        ${pkgs.coreutils}/bin/cp web/vrt/__screenshots__/backgrounds-background-1--light.png web/src/screenshots/background_1.png
        ${pkgs.coreutils}/bin/cp web/vrt/__screenshots__/backgrounds-background-2--light.png web/src/screenshots/background_2.png
        ${pkgs.coreutils}/bin/cp web/vrt/__screenshots__/backgrounds-background-3--light.png web/src/screenshots/background_3.png
        ${pkgs.coreutils}/bin/cp web/vrt/__screenshots__/backgrounds-background-4--light.png web/src/screenshots/background_4.png
      '';
    };

    # Regenerates every declaratively generated asset:
    #   - the theme colours of design/tokens.json, as the web app's CSS variables
    #     (web/assets/tokens.css) and as a table for the Rust renderer, which
    #     also gets one of the Lucide icons (crates/rhizome-render/assets/);
    #   - the logo SVGs (mark and lockup in media/remotion/public/ — also the
    #     Remotion project's static assets — and the construction drawing in
    #     media/renders/molecule/, each with a dark-background variant, plus
    #     the navbar's copy of the mark at web/assets/logo-mark.svg, and the
    #     favicon at web/static/favicon.svg and its legacy favicon.ico), with Inter Display Bold
    #     from nixpkgs (pinned by flake.lock) via WORDMARK_FONT.
    # `assets-verify` is the CI guard. Videos and the social preview are NOT
    # part of `assets` (encodes aren't byte-reproducible, so they can't be
    # freshness-checked): use `just media`, which runs this first.
    assets = write {
      name = "assets";
      runtimeInputs = taskInputs.assets;
      text = ''
        set -euo pipefail

        echo "== colours, icons and logo"
        export WORDMARK_FONT="${wordmarkFont}/InterDisplay-Bold.ttf"
        export LUCIDE_ICONS="${lucideIcons}"
        npm ci --prefix media --ignore-scripts --no-audit --no-fund
        # Everything but favicon.ico, plus the web app's copies (the web build, nix
        # `src = ./web`, cannot see design/ and media/, so they live under web/).
        (cd media && npm run -s gen:all)
      '' + faviconIcoLib + ''
        render_favicon_ico web/static/favicon.ico
      '';
    };

    # CI guard: tests the generators, runs `assets`, then fails if that changed
    # anything. Other uncommitted changes in the working tree are fine.
    assets-verify = write {
      name = "assets-verify";
      runtimeInputs = taskInputs."assets-verify";
      text = ''
        set -euo pipefail
        node --test 'media/src/*.test.mjs'

        state() {
          git status --porcelain
          git diff --binary HEAD
        }
        before=$(state)
        ${scripts.assets}/bin/assets
        if [ "$(state)" != "$before" ]; then
          git status --porcelain >&2
          echo "Run \`just assets\` and commit the regenerated files." >&2
          exit 1
        fi
        echo "generated assets are up to date"
      '';
    };

    # Renders the product launch video (media/launch/README.md) into
    # media/remotion/out/launch.mp4: films the web app's diagram canvas and
    # screens (media/launch/capture.mjs, screens.mjs), then renders the Launch
    # composition. Needs the wasm package, wired as the Justfile dependency
    # (`launch-video: wasm`).
    launch-video = write {
      name = "launch-video";
      runtimeInputs = taskInputs."launch-video";
      text = ''
        set -euo pipefail
        # --draft films and renders at about half the size, to look at quickly.
        # There is no choosing shots here: the render needs all of them. To
        # film some alone, run media/launch/screens.mjs with their names.
        case "$*" in
          "") quality=(--crf=18) ;;
          --draft) quality=(--crf=30 --scale=0.5) ;;
          *) echo "usage: just launch-video [--draft]" >&2; exit 2 ;;
        esac
      '' + playwrightEnv + ''
        npm ci --prefix web --ignore-scripts --no-audit --no-fund
        npm ci --prefix media --ignore-scripts --no-audit --no-fund
        node media/launch/capture.mjs "$@"
        node media/launch/screens.mjs "$@"
        cd media
      '' + remotionBrowser + ''
        npm run -s remotion:render -- Launch remotion/out/launch.mp4 "''${quality[@]}" --muted "''${EXTRA[@]}"
      '';
    };

    # Renders the logo intro (media/renders/video/rhizome-intro-*.mp4 + poster
    # stills): the network sprouts, breathes and settles into the mark, then
    # the wordmark appears and the lockup holds. Full HD, 5 s, light + dark,
    # via the Intro Remotion composition (see media/remotion/). Not part of
    # `assets` since video encodes aren't byte-reproducible and can't be
    # freshness-checked like the SVGs. Internal building block composed by
    # `media`; it has no Justfile recipe.
    logo-intro = write {
      name = "logo-intro";
      runtimeInputs = taskInputs."logo-intro";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        npm ci --prefix media --ignore-scripts --no-audit --no-fund
        cd media
      '' + remotionBrowser + ''
        for variant in light dark; do
          npm run -s remotion:render -- Intro "renders/video/rhizome-intro-$variant.mp4" \
            --props="{\"variant\":\"$variant\"}" --crf=14 "''${EXTRA[@]}"
          npm run -s remotion:still -- Intro "renders/video/rhizome-intro-$variant.jpg" \
            --frame=108 --scale=0.5 --image-format=jpeg \
            --props="{\"variant\":\"$variant\"}" "''${EXTRA[@]}"
        done
      '';
    };

    # Re-captures the screenshots `assets` composes: starts the shipped app in
    # database mode with a temporary data dir and capture user, drives the
    # Quadcopter Drone example in real Chromium and saves
    # media/remotion/public/drone-*.png. Internal building block composed by
    # `media`; it has no Justfile recipe.
    logo-social-shots = write {
      name = "logo-social-shots";
      runtimeInputs = taskInputs."logo-social-shots";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + rhizomeBin + ''
        if [ ! -d web/node_modules/playwright ]; then
          npm ci --prefix web --no-audit --no-fund
        fi
        PORT=5198
        DATA_DIR=$(mktemp -d)
        SERVER_PID=""
        cleanup() {
          if [ -n "$SERVER_PID" ]; then
            kill "$SERVER_PID" 2>/dev/null || true
            wait "$SERVER_PID" 2>/dev/null || true
          fi
          rm -rf "$DATA_DIR"
        }
        trap cleanup EXIT
        SIGN_IN_PATH=$(RHIZOME_DATA_DIR="$DATA_DIR" "$RHIZOME_BIN" users add ada --name "Ada Lovelace" --admin)
        "$RHIZOME_BIN" web --addr "127.0.0.1:$PORT" --metrics-addr "127.0.0.1:0" \
          --data-dir "$DATA_DIR" >"$DATA_DIR/server.log" 2>&1 &
        SERVER_PID=$!
        for _ in $(seq 1 60); do
          if curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null; then
            break
          fi
          if ! kill -0 "$SERVER_PID" 2>/dev/null; then
            cat "$DATA_DIR/server.log" >&2
            exit 1
          fi
          sleep 1
        done
        if ! curl -sf "http://127.0.0.1:$PORT/healthz" >/dev/null; then
          cat "$DATA_DIR/server.log" >&2
          exit 1
        fi
        cd media
        node src/social-shots.mjs --url "http://127.0.0.1:$PORT" \
          --sign-in-path "$SIGN_IN_PATH" "$@"
      '';
    };

    # Renders the nominal social previews from the SocialReveal Remotion
    # compositions (see media/remotion/README.md): the original video + poster
    # (`media/renders/video/rhizome-remotion-social.mp4/.jpg`), plus fiber and
    # satellite light/dark posters (`rhizome-remotion-social-*.jpg`). Inputs
    # are the committed `remotion/public/` files: the lockup SVG (`assets`),
    # the `intro-light.mp4` symlink to the intro render (`logo-intro`), the
    # drone screenshots (`logo-social-shots`), and the two selected backgrounds.
    # Not part of `assets`/CI since video encodes aren't byte-reproducible and
    # can't be freshness-checked like the SVGs. Internal building block composed
    # by `media`; it has no Justfile recipe.
    logo-social = write {
      name = "logo-social";
      runtimeInputs = taskInputs."logo-social";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + ''
        for f in media/remotion/public/lockup-ref.svg media/remotion/public/intro-light.mp4 \
                 media/remotion/public/drone-inventory.png media/remotion/public/drone-main.png \
                 media/remotion/public/social-backgrounds/fiber-optic-4373997.jpg \
                 media/remotion/public/social-backgrounds/satellite-586056.jpg; do
          if [ ! -s "$f" ] || grep -aqx 'version https://git-lfs.github.com/spec/v1' "$f"; then
            echo "Missing input data for $f." >&2
            echo "Run just media (it regenerates every input in order)," >&2
            echo "and git lfs pull for the LFS inputs." >&2
            exit 1
          fi
        done
        npm ci --prefix media --ignore-scripts --no-audit --no-fund
        cd media
        # Remotion's bundler copies public/ into a /tmp bundle dir, where the
        # intro-light.mp4 symlink (pointing at ../../renders/) dangles and the
        # render 404s. Dereference it for the render; the EXIT trap below is
        # extended to restore the link (a second `trap ... EXIT` would replace
        # it, so both cleanups live in the one handler).
        introTarget=$(readlink remotion/public/intro-light.mp4 || true)
        if [ -n "$introTarget" ]; then
          rm remotion/public/intro-light.mp4
          cp "remotion/public/$introTarget" remotion/public/intro-light.mp4
        fi
      '' + remotionBrowser + ''
        npm run -s remotion:render -- SocialReveal "renders/video/rhizome-remotion-social.mp4" \
          --crf=14 "''${EXTRA[@]}"
        STILL_DIR=$(mktemp -d)
        trap 'rm -rf "$STILL_DIR"; if [ -n "$introTarget" ]; then rm -f remotion/public/intro-light.mp4; ln -s "$introTarget" remotion/public/intro-light.mp4; fi' EXIT
        npm run -s remotion:still -- SocialReveal "$STILL_DIR/still.png" \
          --frame=239 --image-format=png "''${EXTRA[@]}"
        ffmpeg -y -i "$STILL_DIR/still.png" -vf scale=1920:-1 -q:v 3 \
          "renders/video/rhizome-remotion-social.jpg"
        for variant in fiber-light fiber-dark satellite-light satellite-dark; do
          npm run -s remotion:still -- "SocialReveal-$variant" \
            "renders/video/rhizome-remotion-social-$variant.jpg" \
            --frame=239 --scale=0.75 --image-format=jpeg --jpeg-quality=92 \
            "''${EXTRA[@]}"
        done
      '';
    };

    # Records every video tutorial (media/tutorials/*.tutorial.ts) against the
    # shipped binary, writing capture bundles to
    # media/remotion/public/tutorial-captures/ and comparing each step's
    # pre/post screenshot with its baseline in media/videos/<slug>/ (Git
    # LFS). Extra args go to Playwright. CI runs this.
    video-frames = write {
      name = "video-frames";
      runtimeInputs = taskInputs."video-frames";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + rhizomeBin + ''
        npm ci --prefix web --ignore-scripts --no-audit --no-fund
        ${pkgs.nodejs}/bin/npm ci --prefix media --ignore-scripts --no-audit --no-fund
        cd media || exit 1
        exec ${pkgs.nodejs}/bin/npm run test:tutorials -- "$@"
      '';
    };

    # Same as `video-frames`, but re-baselines changed/new screenshots in
    # media/videos/<slug>/. Review the diff before committing.
    video-frames-accept = write {
      name = "video-frames-accept";
      runtimeInputs = taskInputs."video-frames-accept";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + rhizomeBin + ''
        npm ci --prefix web --ignore-scripts --no-audit --no-fund
        ${pkgs.nodejs}/bin/npm ci --prefix media --ignore-scripts --no-audit --no-fund
        cd media || exit 1
        exec ${pkgs.nodejs}/bin/npm run test:tutorials -- --update-snapshots=all "$@"
      '';
    };

    # Records the tutorials (args go to Playwright, e.g.
    # `--update-snapshots=all`), then renders each capture bundle with the
    # Remotion `Tutorial` composition into media/videos/<slug>.mp4 (silent,
    # Git LFS). Not run in CI: encodes are not byte-reproducible.
    video-renders = write {
      name = "video-renders";
      runtimeInputs = taskInputs."video-renders";
      text = ''
        set -euo pipefail
      '' + playwrightEnv + rhizomeBin + ''
        npm ci --prefix media --ignore-scripts --no-audit --no-fund
        cd media
        npm run -s test:tutorials -- '\.tutorial\.ts$' "$@"
      '' + remotionBrowser + ''
        for bundle in remotion/public/tutorial-captures/*/; do
          slug=$(basename "$bundle")
          npm run -s remotion:render -- Tutorial "videos/$slug.mp4" \
            --props="{\"capture\":\"tutorial-captures/$slug\"}" \
            --muted --crf=20 "''${EXTRA[@]}"
        done
      '';
    };

    # Regenerates every brand image/video in dependency order: colours, logo
    # SVGs and favicons (`assets`), app screenshots (`logo-social-shots`), intro
    # videos (`logo-intro`),
    # then the nominal social-preview video + five posters (`logo-social`).
    # `just media` goes on to `just launch-video`.
    # Needs the wasm package — wired as the Justfile dependency (`media: wasm`), like `vrt`.
    # Not run in CI: video encodes aren't byte-reproducible, so they can't be
    # freshness-checked (see `logo-intro`). VRT baselines are excluded on
    # purpose: `vrt-accept` needs human review of every diff, so it must never
    # run unattended inside a chain.
    media = write {
      name = "media";
      runtimeInputs = taskInputs.media;
      text = ''
        set -euo pipefail
        echo "== assets (colours, icons, SVGs + favicons)"
        ${scripts.assets}/bin/assets
        echo "== logo-social-shots (drone screenshots)"
        ${scripts.logo-social-shots}/bin/logo-social-shots
        echo "== logo-intro (intro videos)"
        ${scripts.logo-intro}/bin/logo-intro
        echo "== logo-social (nominal social preview video + five posters)"
        ${scripts.logo-social}/bin/logo-social
      '';
    };

    dev = write {
      name = "dev";
      runtimeInputs = taskInputs.dev;
      text = ''
        export DEV_WEB="${dev-web}/bin/dev-web"
      '' + builtins.readFile ./dev.sh;
    };

    dev-web = write {
      name = "dev-web";
      runtimeInputs = taskInputs.dev-web;
      text = ''
        cd web
        npm ci
        if [[ ! -v RHIZOME_DEV_API ]]; then
          exec npm run dev -- --host
        fi
        exec npm run dev
      '';
    };

    storybook = write {
      name = "storybook";
      runtimeInputs = taskInputs.storybook;
      text = ''
        set -euo pipefail
        cd web || exit 1
        ${pkgs.nodejs}/bin/npm run sync
        exec ${pkgs.nodejs}/bin/npm run storybook
      '';
    };

    # Starts Remotion Studio for the brand videos (media/remotion/).
    remotion = write {
      name = "remotion";
      runtimeInputs = taskInputs.remotion;
      text = ''
        set -euo pipefail
        cd media || exit 1
        ${pkgs.nodejs}/bin/npm ci
        exec ${pkgs.nodejs}/bin/npx remotion studio
      '';
    };

    serve = write {
      name = "serve";
      runtimeInputs = taskInputs.serve;
      text = ''
        set -euo pipefail
        ${pkgs.cargo}/bin/cargo build --release -p rhizome-cli
        exec ${pkgs.cargo}/bin/cargo run --release -p rhizome-cli -- web --folder examples
      '';
    };
  };

  # Union of every task's toolchain, for the interactive devshell in flake.nix.
  shellInputs =
    pkgs.lib.unique (pkgs.lib.flatten (pkgs.lib.attrValues taskInputs));
in
{
  inherit scripts shellInputs;
}
