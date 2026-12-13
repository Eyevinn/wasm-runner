#!/bin/bash
# Runs the HTTP app against the real Wasmtime and WasmEdge binaries.
#
# WASMTIME_BIN and WASMEDGE_BIN point at the binaries. When unset, the script
# installs both into a temp prefix: Wasmtime through scripts/install-wasmtime.sh
# (checksum verified) and WasmEdge through the release-tag install.sh, at the
# versions pinned in the Dockerfile.
#
# Needs: node 20+ and `npm install` done in api/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

pinned() {
  sed -n "s/^ENV $1=//p" "$ROOT/Dockerfile" | head -n1
}

if [ -z "${WASMTIME_BIN:-}" ]; then
  "$ROOT/scripts/install-wasmtime.sh" "$(pinned WASMTIME_VERSION)" "$WORK/wasmtime" >&2
  WASMTIME_BIN="$WORK/wasmtime/bin/wasmtime"
fi

if [ -z "${WASMEDGE_BIN:-}" ]; then
  V="$(pinned WASMEDGE_VERSION)"
  TAG_URL="https://raw.githubusercontent.com/WasmEdge/WasmEdge/${V}/utils"
  curl -fsSL "$TAG_URL/install.sh" -o "$WORK/wasmedge-install.sh"
  INSTALL_PY_URL="$TAG_URL/install.py" \
    bash "$WORK/wasmedge-install.sh" -v "$V" -p "$WORK/wasmedge" >/dev/null 2>&1
  WASMEDGE_BIN="$WORK/wasmedge/bin/wasmedge"
  # Outside the image no ldconfig entry exists for a non-root prefix.
  export LD_LIBRARY_PATH="$WORK/wasmedge/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

"$WASMTIME_BIN" --version
"$WASMEDGE_BIN" --version | head -n1

export WASMTIME_BIN WASMEDGE_BIN
export HOME=/nonexistent
cd "$ROOT"
node --test tests/runtimes-real.test.mjs
