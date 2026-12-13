#!/bin/bash
# Installs a pinned Wasmtime release into <prefix>/bin/wasmtime after checking
# the download against a pinned sha256 digest.
#
# Usage: install-wasmtime.sh <version> <prefix>
#
# The digests below come from
#   gh api repos/bytecodealliance/wasmtime/releases/tags/v<V> --jq '.assets[]|{name,digest}'
# (the release publishes no SHA256SUMS file). Refresh both when bumping.
#
# WASMTIME_SHA256 overrides the pinned digest. It exists so the tests can prove
# that a mismatch stops the install before extraction.
set -euo pipefail

PINNED_VERSION="48.0.11"
SHA256_X86_64="662d75719d9619feb70f4b365592c195dc9f62adf9707d4c7f10b0feac938192"
SHA256_AARCH64="b849d6f371f4affed3e2ad81183dfa0ce15db71e6fdf5f1c0c65f46cd0854ec7"

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <version> <prefix>" >&2
  exit 2
fi
VERSION="$1"
PREFIX="$2"

if [ "$VERSION" != "$PINNED_VERSION" ] && [ -z "${WASMTIME_SHA256:-}" ]; then
  echo "no pinned digest for Wasmtime $VERSION (pinned: $PINNED_VERSION)" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64)
    ARCH="x86_64"
    EXPECTED="$SHA256_X86_64"
    ;;
  aarch64)
    ARCH="aarch64"
    EXPECTED="$SHA256_AARCH64"
    ;;
  *)
    echo "unsupported architecture: $(uname -m)" >&2
    exit 1
    ;;
esac
EXPECTED="${WASMTIME_SHA256:-$EXPECTED}"

NAME="wasmtime-v${VERSION}-${ARCH}-linux"
URL="https://github.com/bytecodealliance/wasmtime/releases/download/v${VERSION}/${NAME}.tar.xz"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

curl -fsSL "$URL" -o "$WORK/wasmtime.tar.xz"
echo "${EXPECTED}  ${WORK}/wasmtime.tar.xz" | sha256sum -c - >&2

mkdir -p "$PREFIX/bin"
if command -v xz >/dev/null 2>&1; then
  tar -xJf "$WORK/wasmtime.tar.xz" -C "$WORK" --strip-components=1 "${NAME}/wasmtime"
  install -m 755 "$WORK/wasmtime" "$PREFIX/bin/wasmtime"
else
  python3 -I -c '
import sys, tarfile
archive, member, dest = sys.argv[1:4]
with tarfile.open(archive, "r:xz") as tar:
    src = tar.extractfile(member)
    with open(dest, "wb") as out:
        out.write(src.read())
' "$WORK/wasmtime.tar.xz" "${NAME}/wasmtime" "$PREFIX/bin/wasmtime"
  chmod 755 "$PREFIX/bin/wasmtime"
fi

"$PREFIX/bin/wasmtime" --version
