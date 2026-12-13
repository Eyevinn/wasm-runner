#!/bin/bash
# Dev verification of the dual WASM runtime (Eyevinn/wasm-runner#18 part E).
#
# Creates two dev My Apps of type wasm from the orphan branches verify-p1 (core
# module, runs on WasmEdge) and verify-p2 (component, runs on Wasmtime), asserts
# the HTTP contract on both, reads the runtime from the pod logs, then deletes
# the apps and the branches.
#
# Environment:
#   TEST_PAT         PAT of the dev test tenant (required, never printed)
#   DEPLOY_URL       dev deploy-manager (default https://deploy.svc.dev.osaas.io)
#   K8DEV_RO         read-only dev kubectl wrapper (optional); without it the
#                    log-line check is skipped and reported as SKIPPED
#   KEEP_BRANCHES=1  do not delete the verify branches at the end
#   REPO_ROOT        checkout holding tests/fixtures (default: parent of this dir)
#
# Dev only. Never run against prod.
# shellcheck disable=SC2015
set -uo pipefail

DEPLOY_URL="${DEPLOY_URL:-https://deploy.svc.dev.osaas.io}"
REPO="Eyevinn/wasm-runner"
SUFFIX="$(date +%s | tail -c 6)"
APP_P1="wrverifyp1x$SUFFIX"
APP_P2="wrverifyp2x$SUFFIX"
FAILED=0

if [ -z "${TEST_PAT:-}" ]; then
  echo "TEST_PAT is not set" >&2
  exit 2
fi
case "$DEPLOY_URL" in
  *.dev.osaas.io*) ;;
  *) echo "refusing to run against $DEPLOY_URL (dev only)" >&2; exit 2 ;;
esac

api() { # method path [body]
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS -X "$method" -H "x-pat-jwt: Bearer $TEST_PAT" -H "Content-Type: application/json" \
      -d "$body" -w '\n%{http_code}' "$DEPLOY_URL$path"
  else
    curl -sS -X "$method" -H "x-pat-jwt: Bearer $TEST_PAT" -w '\n%{http_code}' "$DEPLOY_URL$path"
  fi
}

check() { # description actual expected
  if [ "$2" = "$3" ]; then
    echo "PASS: $1"
  else
    echo "FAIL: $1 (got '$2', want '$3')"
    FAILED=1
  fi
}

APPS_CREATED=()
cleanup() {
  for app in "${APPS_CREATED[@]:-}"; do
    [ -n "$app" ] || continue
    out="$(api DELETE "/myapps/$app")"
    echo "delete app $app: HTTP $(echo "$out" | tail -n1)"
  done
  if [ "${KEEP_BRANCHES:-0}" != "1" ]; then
    for br in verify-p1 verify-p2; do
      if gh api -X DELETE "repos/$REPO/git/refs/heads/$br" >/dev/null 2>&1; then
        echo "delete branch $br: ok"
      else
        echo "delete branch $br: not deleted (missing or no permission)"
      fi
    done
  fi
}
trap cleanup EXIT

ROOT="${REPO_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"

# Step 2: orphan branches holding one file each.
make_branch() { # branch fixture
  local br="$1" fixture="$2" tmp
  tmp="$(mktemp -d)"
  git -C "$tmp" init -q
  git -C "$tmp" checkout -q --orphan "$br"
  cp "$ROOT/tests/fixtures/$fixture" "$tmp/echo.wasm"
  git -C "$tmp" add echo.wasm
  git -C "$tmp" -c user.name=verify -c user.email=verify@example.com commit -q -m "$br"
  git -C "$tmp" push -q -f "https://github.com/$REPO.git" "$br:refs/heads/$br" && echo "pushed $br"
  rm -rf "$tmp"
}
if [ "${SKIP_BRANCH_PUSH:-0}" != "1" ]; then
  make_branch verify-p1 p1-echo.wasm
  make_branch verify-p2 p2-echo.wasm
fi

# Step 3: create the apps.
create_app() { # name branch (runs in the current shell so APPS_CREATED is kept for cleanup)
  local body out code
  body="{\"name\":\"$1\",\"type\":\"wasm\",\"gitUrl\":\"https://github.com/$REPO\",\"sourceRef\":\"$2\"}"
  out="$(api POST /myapps "$body")"
  code="$(echo "$out" | tail -n1)"
  echo "create $1 ($2): HTTP $code"
  if [ "$code" = "201" ] || [ "$code" = "200" ]; then
    APPS_CREATED+=("$1")
  fi
}

# The url is empty while the platform builds; poll the app until it is set.
app_url() { # name
  local i out url
  for i in $(seq 1 60); do
    out="$(api GET "/myapps/$1")"
    url="$(echo "$out" | sed '$d' | jq -r '.url // empty' 2>/dev/null)"
    if [ -n "$url" ]; then echo "$url"; return 0; fi
    sleep 10
  done
  return 1
}
create_app "$APP_P1" verify-p1
create_app "$APP_P2" verify-p2
URL_P1="$(app_url "$APP_P1")"
URL_P2="$(app_url "$APP_P2")"
echo "apps: $APP_P1 $APP_P2"

wait_ready() { # url
  local i code
  for i in $(seq 1 60); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$1/" || true)"
    [ "$code" = "200" ] && return 0
    sleep 10
  done
  return 1
}

# Step 4: assertions.
verify() { # label url
  local label="$1" url="$2" got code
  if [ -z "$url" ]; then
    echo "FAIL: $label has no url"; FAILED=1; return
  fi
  if ! wait_ready "$url"; then
    echo "FAIL: $label never answered 200 on GET /"; FAILED=1; return
  fi
  code="$(curl -s -o /dev/null -w '%{http_code}' "$url/")"
  check "$label GET / status" "$code" 200
  got="$(curl -s --max-time 30 -X POST -H 'Content-Type: text/plain' --data 'hello' "$url/")"
  check "$label POST / hello echoes hello" "$got" hello
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -X POST -H 'Content-Type: text/plain' --data 'hello' "$url/")"
  check "$label POST / status" "$code" 200
}
verify "p1 core module" "$URL_P1"
verify "p2 component" "$URL_P2"

# Log lines: runtime, exitCode, durationMs per method.
check_logs() { # label app runtime
  local logs pod
  if [ -z "${K8DEV_RO:-}" ]; then
    echo "SKIPPED: $1 log check (K8DEV_RO not set)"; return
  fi
  # shellcheck disable=SC2086
  pod="$($K8DEV_RO get pods -n eyevinn-wasm-runner -o name | grep -F -- "$2" | head -n1)"
  if [ -z "$pod" ]; then
    echo "FAIL: $1 pod for $2 not found"; FAILED=1; return
  fi
  # shellcheck disable=SC2086
  logs="$($K8DEV_RO logs -n eyevinn-wasm-runner "$pod" --tail=200 | grep 'wasm run finished')"
  echo "$logs" | sed -E 's/"time":[0-9]+,?//' | head -n 6
  n="$(echo "$logs" | grep -c "\"runtime\":\"$3\"")"
  [ "$n" -ge 2 ] && echo "PASS: $1 at least 2 log lines (GET and POST) with runtime $3" || { echo "FAIL: $1 log lines with runtime $3: $n"; FAILED=1; }
  echo "$logs" | grep -q '"exitCode":0' && echo "$logs" | grep -q '"durationMs":' \
    && echo "PASS: $1 log lines carry exitCode and durationMs" || { echo "FAIL: $1 exitCode/durationMs missing"; FAILED=1; }
}
check_logs "p1 core module" "$APP_P1" wasmedge
check_logs "p2 component" "$APP_P2" wasmtime

[ "$FAILED" = 0 ] && echo "RESULT: PASS" || echo "RESULT: FAIL"
exit "$FAILED"
