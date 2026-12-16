# Included by writeShellApplication, which sets errexit, nounset and pipefail.
# Give each background job its own process group, including npm's children.
set -m
exec 2>&1

stop_job() {
    kill -TERM -- "-$1" 2>/dev/null || true
    wait "$1" 2>/dev/null || true
}

cleanup() {
    trap - INT TERM HUP
    for pid in "${frontend:-}" "${watcher:-}" "${backend:-}"; do
        if [[ -n "$pid" ]]; then
            stop_job "$pid"
        fi
    done
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

export CARGO_TARGET_DIR="$PWD/target"
export RHIZOME_ADDR=127.0.0.1:3000
RHIZOME_DEV_API="http://$RHIZOME_ADDR" "$DEV_WEB" </dev/null &
frontend=$!

while true; do
    # Watch only the native dependency tree. Generated WASM and frontend
    # files must never trigger a backend restart.
    node -e '
        const { watch } = require("node:fs");
        let timer;
        function changed() {
            clearTimeout(timer);
            timer = setTimeout(() => process.exit(0), 150);
        }
        watch(".", (_, file) => {
            if (file === "Cargo.toml" || file === "Cargo.lock") changed();
        });
        for (const crate of ["cli", "server", "core", "lsp"]) {
            watch("crates/rhizome-" + crate, { recursive: true }, changed);
        }
    ' &
    watcher=$!

    cargo run -p rhizome-cli -- web --folder examples &
    backend=$!

    status=0
    finished=""
    wait -n -p finished "$frontend" "$watcher" "$backend" || status=$?
    if [[ "$finished" == "$backend" && "$status" != 0 ]]; then
        # Keep Vite alive through compiler errors.
        backend=""
        echo "Backend failed. Waiting for a Rust edit to retry."
        status=0
        wait -n -p finished "$frontend" "$watcher" || status=$?
    fi
    if [[ "$finished" != "$watcher" || "$status" != 0 ]]; then
        exit "$status"
    fi
    watcher=""
    if [[ -n "$backend" ]]; then
        stop_job "$backend"
        backend=""
    fi
done
