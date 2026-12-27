# Included by writeShellApplication, which sets errexit, nounset and pipefail.
# Give each background job its own process group, including npm's children.
set -m
exec 2>&1

cleanup() {
    trap - INT TERM HUP
    # Let cargo-watch interrupt its own child process group.
    if [[ -n ${backend:-} ]]; then
        kill -INT -- "-$backend" 2>/dev/null || true
    fi
    if [[ -n ${frontend:-} ]]; then
        kill -TERM -- "-$frontend" 2>/dev/null || true
    fi
    wait
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

export CARGO_TARGET_DIR="$PWD/target"
export RHIZOME_ADDR=127.0.0.1:3000
export RHIZOME_METRICS_ADDR=127.0.0.1:3001
RHIZOME_DEV_API="http://$RHIZOME_ADDR" VITE_RHIZOME_BACKEND=server "$DEV_WEB" </dev/null &
frontend=$!

# Keep frontend edits and generated WASM out of the Rust rebuild loop.
cargo watch -w Cargo.toml -w Cargo.lock \
    -w crates/rhizome-cli -w crates/rhizome-server \
    -w crates/rhizome-core -w crates/rhizome-lsp -w crates/rhizome-render \
    -x 'run -p rhizome-cli -- web' </dev/null &
backend=$!

wait -n "$frontend" "$backend"
