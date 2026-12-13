#!/bin/bash
# Builds the image and checks that both runtimes start and report a version.
# Needs Docker; exits 0 with a SKIP line on a host without it.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if ! command -v docker >/dev/null 2>&1; then
  echo "SKIP: no docker"
  exit 0
fi

pinned() {
  sed -n "s/^ENV $1=//p" "$ROOT/Dockerfile" | head -n1
}
WASMTIME_VERSION="$(pinned WASMTIME_VERSION)"
WASMEDGE_VERSION="$(pinned WASMEDGE_VERSION)"
IMAGE="wasm-runner-test:$$"

docker build -t "$IMAGE" "$ROOT"
trap 'docker rmi -f "$IMAGE" >/dev/null 2>&1 || true' EXIT

# Run as the runner user, as the entrypoint does for the app.
out="$(docker run --rm --user runner --entrypoint /runner/bin/wasmtime "$IMAGE" --version)"
echo "$out"
echo "$out" | grep -F "wasmtime ${WASMTIME_VERSION}" >/dev/null

out="$(docker run --rm --user runner --entrypoint /runner/bin/wasmedge "$IMAGE" --version)"
echo "$out"
echo "$out" | grep -F "${WASMEDGE_VERSION}" >/dev/null

# The cache directory Wasmtime needs must be writable for the runner user.
docker run --rm --user runner --entrypoint /bin/sh "$IMAGE" -c \
  'mkdir -p "$XDG_CACHE_HOME/wasmtime" && test -w "$XDG_CACHE_HOME/wasmtime"'

echo "PASS: image carries Wasmtime ${WASMTIME_VERSION} and WasmEdge ${WASMEDGE_VERSION}"
