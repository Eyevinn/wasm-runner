#!/usr/bin/env bash
# Hermetic test: a requested branch or tag runs, or the default head runs with an ERROR line.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENTRY="$ROOT/scripts/docker-entrypoint.sh"
FAILS=0
check() { if eval "$2"; then echo "PASS: $1"; else echo "FAIL: $1"; sed 's/^/  | /' "$TMP/out"; FAILS=$((FAILS+1)); fi; }

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
FUNCS="$TMP/funcs.sh"
{ sed -n '/^git_scrub_stderr() {/,/^}/p' "$ENTRY"; sed -n '/^checkout_ref() {/,/^}/p' "$ENTRY"; } > "$FUNCS"
source "$FUNCS"

export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com
export GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
ORIGIN="$TMP/origin"
git init -q -b main "$ORIGIN"
mkdir "$ORIGIN/docs" && echo a > "$ORIGIN/docs/a" && echo x > "$ORIGIN/server"
git -C "$ORIGIN" add . && git -C "$ORIGIN" commit -qm A
SHA_A=$(git -C "$ORIGIN" rev-parse HEAD)
for b in other docs server; do git -C "$ORIGIN" branch "$b"; done
git -C "$ORIGIN" tag v1
git -C "$ORIGIN" commit -q --allow-empty -m B
SHA_B=$(git -C "$ORIGIN" rev-parse HEAD)

run() {
  rm -rf "$TMP/clone"
  git clone -q "$ORIGIN" "$TMP/clone"
  checkout_ref "$TMP/clone" "$1" > "$TMP/out" 2>&1
  RC=$?
  HEAD_SHA=$(git -C "$TMP/clone" rev-parse HEAD)
}

for ref in other v1 docs server; do
  run "$ref"
  check "existing ref '$ref' is checked out without ERROR" '[ "$HEAD_SHA" = "$SHA_A" ] && ! grep -q ERROR "$TMP/out"'
done
run missing
check "unknown ref keeps the default head and names both" \
  '[ "$RC" = 0 ] && [ "$HEAD_SHA" = "$SHA_B" ] && grep -q "ERROR: .*'\''missing'\''; running main at commit $SHA_B" "$TMP/out"'
run ghp_abcdefghijklmnopqrstuvwxyz
check "token-shaped ref is redacted" '! grep -q ghp_abc "$TMP/out"'
check "entrypoint calls checkout_ref" 'grep -q "checkout_ref /usercontent/ \"\$branch\"" "$ENTRY"'

if [ "$FAILS" = 0 ]; then echo "ALL PASSED"; else echo "$FAILS failed"; exit 1; fi
