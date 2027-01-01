#!/usr/bin/env bash
# Log lines for a refused runner credential (Eyevinn/web-runner#105). Runs the
# entrypoint's own token exchange and config load with stubbed curl and CLI.
# Usage: bash tests/test-entrypoint-credential-refused.sh
E="scripts/docker-entrypoint.sh"
FAIL=0
SB=$(mktemp -d)
trap 'rm -rf "$SB"' EXIT
mkdir "$SB/bin"
{ sed -n '/^# BEGIN CONFIG LOAD$/,/^# END CONFIG LOAD$/p' "$E"; } | sed "s#/usr/local/bin/osc#$SB/bin/osc#g" > "$SB/block.sh"
grep -q "runner-token/refresh" "$SB/block.sh" && grep -q "$SB/bin/osc" "$SB/block.sh" || { echo "FAIL: could not extract blocks"; exit 1; }

cat > "$SB/bin/curl" <<'STUB'
#!/bin/bash
out=""
while [ $# -gt 0 ]; do
  [ "$1" = "-o" ] && out=$2
  shift
done
if [ -n "$out" ]; then
  printf '%s' "$BODY" > "$out"; printf '%s' "$CODE"
else
  printf '%s\n%s' "$BODY" "$CODE"
fi
STUB
cat > "$SB/bin/osc" <<'STUB'
#!/bin/bash
echo "$OSC_ACCESS_TOKEN" > "$SB/cli-token"
if [ "$CLI" = "fail" ]; then echo "Error: 401 Unauthorized" >&2; exit 1; fi
echo "export FOO=bar"
STUB
printf '#!/bin/bash\nshift\nexec "$@"\n' > "$SB/bin/timeout"
printf '#!/bin/bash\nexit 0\n' > "$SB/bin/sleep"

chmod +x "$SB/bin/"*

run() { # body, status, cli mode
  rm -f "$SB/cli-token"
  OUT=$(env -i PATH="$SB/bin:$PATH" SB="$SB" BODY="$1" CODE="$2" CLI="${3:-ok}" \
    OSC_ACCESS_TOKEN=orig-token-secret CONFIG_SVC=mystore OSC_ENV=dev \
    bash -c ':; '"$(cat "$SB/block.sh")"$'\necho REACHED_END' 2>&1)
  RC=$?
}
check() { if eval "$2"; then echo "PASS: $1"; else echo "FAIL: $1"; echo "$OUT"; FAIL=1; fi; }
has() { echo "$OUT" | grep -qF -- "$1"; }
common() {
  check "$1: names the step" 'has "update-my-app-config" && has "PATCH /myapps/{appId}/config" && has "mystore" && has "fine-grained access token cannot"'
  check "$1: no token, age or lifetime in the log" '! has orig-token-secret && ! has 365 && ! has lifetime'
}

for cli in ok fail; do
  run '{"code":"refresh_token_expired","cause":"expired"}' 401 $cli
  check "expired (cli $cli)" 'has "runner credential refused: it has expired"'
  common "expired (cli $cli)"
  run '{"code":"refresh_token_expired","cause":"invalid"}' 401 $cli
  check "invalid (cli $cli)" 'has "runner credential refused: it failed verification"'
  check "invalid (cli $cli): never says expired" '! has expired'
  common "invalid (cli $cli)"
  run '{"code":"refresh_token_revoked"}' 401 $cli
  check "revoked (cli $cli)" 'has "runner credential refused: it has been revoked"'
  common "revoked (cli $cli)"
  run '{"code":"refresh_token_expired"}' 401 $cli
  check "no cause (cli $cli)" 'has "runner credential refused." && ! has "refused:"'
  common "no cause (cli $cli)"
done
run '{"token":"fresh-pat"}' 200
check "successful exchange" '[ $RC -eq 0 ] && has REACHED_END && ! has refused && [ "$(cat "$SB/cli-token")" = fresh-pat ]'
run '{"code":"refresh_token_invalid"}' 401
check "classic PAT: no refusal line" '[ $RC -eq 0 ] && has REACHED_END && ! has refused && [ "$(cat "$SB/cli-token")" = orig-token-secret ]'
exit $FAIL
