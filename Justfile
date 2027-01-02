# Common development tasks for the workspace.
#
# Nix is required. Every recipe runs a runnable script defined in
# nix/tasks.nix via `nix run .#<task>` — each script declares exactly the
# binaries it needs (`{pkgs.cargo}/bin/cargo`, ...), so a Rust lint never
# pulls Node/browsers/mdbook. Scripts execute in the working tree (dirty
# edits and incremental `target/` / `node_modules/` keep working).
# `wasm` / `web-build` use `nix build` (the same derivations CI uses).

alias c := lint-commit
alias e := serve-examples
alias w := serve-web
alias b := build
alias t := test
alias d := dev
alias s := storybook
alias f := format
alias fmt := format
alias bs := book-serve

# Versions come from git tags (version_provider = "scm").
# Bumps from commits since the last tag, updates CHANGELOG.md, creates the tag.
# HEADLINE becomes the annotated tag subject, used as the GitHub Release title.
# Preview first with `just bump "My headline" --dry-run`.
bump headline *args:
    nix run .#bump -- "{{headline}}" {{args}}

# Regenerates CHANGELOG.md.
changelog *args:
    nix run .#changelog -- {{args}}

format:
    nix run .#format

lint: lint-rust lint-frontend lint-commit

lint-rust:
    nix run .#lint-rust

lint-frontend: wasm
    nix run .#lint-frontend

# Validates every commit since BASE. CI runs the same check on PRs.
# Checks commits since origin/main by default.
lint-commit base="origin/main":
    nix run .#lint-commit -- {{base}}

# Advisory scan of Cargo.lock. CI runs the same check on main.
audit:
    nix run .#audit

# Advisory scan of the npm lockfiles (web/ and media/). Fails on high and
# critical advisories. CI runs the same check.
audit-npm:
    nix run .#audit-npm

# Type-checks on the oldest supported Rust (`rust-version` in Cargo.toml).
# CI runs the same check.
msrv:
    nix run .#msrv

# API reference (`cargo doc`). Also built as part of lint-rust.
doc:
    nix run .#doc

# Installs web/ dependencies. Builds wasm first so the local `file:` dependency
# in web/package.json exists on a clean checkout (CI downloads the wasm artifact
# and calls `nix run .#install-web` directly).
install-web: wasm
    nix run .#install-web

test: wasm
    nix run .#test-rust
    nix run .#test-web
    nix run .#test-e2e

# The parts of `just test`, for running a few tests while working on them.
# Arguments go to cargo test, Vitest and Playwright:
# `just test-web --project unit_tests src/vfs`, `just test-e2e live-sync`.
test-rust *args:
    nix run .#test-rust -- {{args}}

test-web *args: wasm
    nix run .#test-web -- {{args}}

test-e2e *args: wasm
    nix run .#test-e2e -- {{args}}

# Regenerates SPEC/schema.png (the ER diagram) from the migrations, via
# tbls. CI fails when it is stale (`just db-diagram --check`).
db-diagram *args:
    nix run .#db-diagram -- {{args}}

# Refreshes rhizome-server's query cache (.sqlx/) after a query or a
# migration changes. CI fails on a stale cache (`just sqlx-prepare --check`).
sqlx-prepare *args:
    nix run .#sqlx-prepare -- {{args}}

# Single instrumented coverage pass, mirroring CI: runs all tests (incl.
# doctests, hence RUSTC_BOOTSTRAP) under llvm-cov, enforces the 80% line
# gate, and writes lcov + cobertura reports under target/coverage/.
# rhizome-wasm is excluded (wasm cdylib, no host tests) and crates/*/tests
# are not counted as source.
#
# NOTE: rustc's coverage profiles require matching LLVM tools (see
# nix/tasks.nix `coverage`); keep the two in step on toolchain bumps.
coverage:
    nix run .#coverage

# Builds the wasm package via its Nix derivation (nix/wasm.nix) — the same
# build CI runs — and syncs the result into crates/rhizome-wasm/pkg/, the
# `file:` dependency of web/. Requires nix (the flake pins wasm-pack and
# a matching wasm-bindgen-cli).
#
# NOTE: `nix build .#` snapshots the git tree, so edits to already-tracked
# files are picked up but a brand-new source file must be `git add`ed first.
wasm:
    nix build .#rhizome-wasm
    rm -rf crates/rhizome-wasm/pkg
    mkdir -p crates/rhizome-wasm/pkg
    cp -rL result/. crates/rhizome-wasm/pkg/
    chmod -R u+w crates/rhizome-wasm/pkg

# Builds the web app into web/build/ via its Nix derivation (nix/frontend.nix) —
# the same artifact rhizome-server embeds — so what gets embedded is what
# production ships. It also makes the build hermetic: it uses the locked
# dependency graph rather than whatever happens to be in a devshell's
# node_modules (which is what `npm run build` silently used).
#
# The cost is speed: ~28s for a one-line change, against ~6s for
# `npm run build`. Use `just dev` for the fast loop.
#
# Same caveat as `wasm`: `nix build .#` snapshots the git tree, so a brand-new
# source file must be `git add`ed before it appears in the build.
web-build:
    nix build .#rhizome-frontend
    rm -rf web/build
    mkdir -p web/build
    cp -rL result/. web/build/
    chmod -R u+w web/build

# Frontend artifacts first, so rhizome-server's build.rs (run when rhizome-cli
# compiles its dependency) embeds the real UI. The wasm pkg is a file:
# dependency of web/, and vite populates web/build.
#
# The app build goes through `web-build` above; Storybook does not have a
# derivation, so it stays on npm. It goes through a package.json script rather
# than a bare `storybook build` because the script runs `svelte-kit sync`
# first: tsconfig.json extends `$app/tsconfig`, which only exists once sync has
# written node_modules/$app/tsconfig.json, and the tool reads tsconfig.json
# before anything syncs.
build: web-build
    nix run .#build

# Builds the mdBook (book/). The preprocessor (crates/rhizome-book) compiles
# every ```rhizome block in-process and verifies the results against
# book/book.lock (regenerate with `just book-accept` after intentional
# changes).
book:
    nix run .#book

# Regenerates book/book.lock from the current compiler output.
# Review the per-block diff it prints before committing.
book-accept:
    nix run .#book-accept

book-serve:
    nix run .#book-serve

# Packages the standalone brandbook for Pages. Open out/brandbook/index.html.
brandbook:
    nix run .#brandbook

# Visual regression tests: full-page screenshot of every Storybook story in
# dark + light, diffed against web/vrt/__screenshots__/. Always writes the
# gallery to web/vrt-report/index.html (open it straight from disk).
# Extra args go to Playwright, e.g. `just vrt -g navbar`.
vrt *args: wasm
    nix run .#vrt -- {{args}}

# Same as `vrt`, but skips the wasm + Storybook rebuild.
vrt-quick *args:
    nix run .#vrt-quick -- {{args}}

# Re-baselines every changed/new screenshot (review the gallery first!).
# Also mirrors derived artifacts into regular files the app/book can bundle
# (ScrollingBackground sources): the VRT baselines themselves live in Git
# LFS and can't be bundled.
vrt-accept *args:
    nix run .#vrt-accept -- {{args}}

# Regenerates the examples table in examples/README.md from each example's
# `project` block (`full_name`, `description`). `just test` fails when stale.
examples-readme:
    nix run .#examples-readme

# Regenerates every generated asset that is no video or screenshot: the theme
# colours of design/tokens.json (web app and Rust renderer), the renderer's
# Lucide icons, the logo SVGs and the favicons.
assets:
    nix run .#assets

# Tests the generators and fails when `just assets` changes anything. CI runs
# the same check.
assets-verify:
    nix run .#assets-verify

# Regenerates all brand media in dependency order: `assets`, drone screenshots,
# intro videos, the nominal social-preview video + five posters, then the
# launch video. The other granular steps live on as Nix building blocks
# (`nix run .#logo-intro`, etc.) composed by the `media` script in
# nix/tasks.nix. VRT baselines are excluded: `vrt-accept` needs human review per
# diff.
media: wasm && launch-video
    nix run .#media

# Vite + auto-restarting SQLite-backed debug server. Restart for WASM changes.
dev: wasm
    nix run .#dev

# Vite only, without an API proxy.
dev-web: wasm
    nix run .#dev-web

serve-examples:
    nix run .#rhizome web -- --folder examples

serve-web:
    nix run .#rhizome -- web

# Starts a storybook server. If you're an AI, never use this. It will just hang forever.
# Syncs first for the same reason `build` does.
storybook:
    nix run .#storybook

# Films the app and renders media/remotion/out/launch.mp4. `--draft` for a
# quick look at half the size.
launch-video *args: wasm
    nix run .#launch-video -- {{args}}

# Starts Remotion Studio for the brand videos (media/remotion/). If you're an AI, never use this. It will just hang forever.
remotion:
    nix run .#remotion

# Serves the UI with examples/ in folder mode: each example is a directory of
# plain HCL, which is exactly what the server persists, so the examples come up
# as editable projects — and edits land in the working tree.
#
# The frontend is built first: the rhizome binary embeds web/build at compile
# time (rhizome-server's build.rs). That build expects a server
# (VITE_RHIZOME_BACKEND in nix/frontend.nix) and asks it which mode it runs in
# (`GET /api/instance`).
#
# If you're an AI, never use this. It will just hang forever.
serve: web-build
    nix run .#serve

# Records every video tutorial (media/tutorials) against the shipped binary and
# compares each step's pre/post screenshot with its baseline in media/videos/.
# Also checks six launch screenshots using the web app and WASM.
# Extra args go to Playwright. See media/videos/README.md.
video-frames *args: wasm
    nix run .#video-frames -- {{args}}

# Same as `video-frames`, but re-baselines changed screenshots (review first!).
video-frames-accept *args: wasm
    nix run .#video-frames-accept -- {{args}}

# Records the tutorials, then renders media/videos/<slug>.mp4 with Remotion.
# Extra args go to the recording, e.g. `just video-renders --update-snapshots=all`.
video-renders *args:
    nix run .#video-renders -- {{args}}
