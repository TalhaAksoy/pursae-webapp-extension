#!/usr/bin/env bash
# Run the whole rc.3 evidence set against ONE package and write every log and
# sidecar below OUTDIR.
#
#   scripts/run-studio-evidence.sh PACKAGE PUBLIC_KEY OUTDIR
#       Install the signed PACKAGE through the normal signed fixture path (the
#       fixture trusts PUBLIC_KEY; PURSAE_DEV_UNSIGNED is never set) and run:
#         * every Studio harness (tests/studio/run-phase2..7.sh) in its own
#           disposable fixture, each writing to OUTDIR/phase<N>/;
#         * every RC.5 harness (tests/studio/run-rc5-p3.sh for the shell and
#           Installation, run-rc5-p4.sh for Screenshots, run-rc5-p5.sh for
#           Share & Promote) in its own disposable fixture, plus the rc.3
#           regression audit (tests/release/regression-rc4.sh), each writing
#           its own log and result sidecar;
#         * the rc.2 harnesses on a published fixture: live.py (standard,
#           --stale, --withdraw-only), browser.mjs, live-check-browser.mjs,
#           release/axe.mjs and admin-visual.mjs;
#         * live.py --subscriber on its own fixture with a real subscriber
#           account;
#         * admin-browser.mjs on its own fresh, unpublished fixture (it exercises
#           the first-run setup).
#
#   scripts/run-studio-evidence.sh --dev OUTDIR
#       Dry-run mode: build and pack the working tree UNSIGNED once, install that
#       package with the fixture's explicit unsigned switches, and run the same
#       set. This proves the harness end to end without signing or touching
#       dist/ or release/. Output is a development dry run, not release evidence.
#
# Required: GO, PG_BIN, AXE_SOURCE. Optional: PURSAE, PWA_CHROMIUM (default
# /usr/bin/chromium), PLAYWRIGHT_MODULE (the browser harnesses fall back to the
# playwright wheel in the uv cache).
#
# Nothing here signs, tags or pushes; the signing key is never read.
set -uo pipefail

usage() {
  cat >&2 <<'EOF'
usage: run-studio-evidence.sh PACKAGE PUBLIC_KEY OUTDIR
       run-studio-evidence.sh --dev OUTDIR
EOF
  exit 2
}

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
PURSAE=${PURSAE:-$root/.tools/bin/pursae}
AXE_SOURCE=${AXE_SOURCE:?pass AXE_SOURCE=/path/to/axe.min.js}
[ -x "$PURSAE" ] || { echo "run-studio-evidence: $PURSAE is missing; run 'make bootstrap'" >&2; exit 1; }
[ -f "$AXE_SOURCE" ] || { echo "run-studio-evidence: AXE_SOURCE=$AXE_SOURCE does not exist" >&2; exit 1; }
export GO PG_BIN PURSAE AXE_SOURCE
chromium=${PWA_CHROMIUM:-/usr/bin/chromium}
[ -x "$chromium" ] || { echo "run-studio-evidence: $chromium is not executable" >&2; exit 1; }

dev=0
if [ "${1:-}" = "--dev" ]; then
  dev=1
  [ "$#" -eq 2 ] || usage
  out=$2
else
  [ "$#" -eq 3 ] || usage
  PACKAGE=$1
  PUBLIC_KEY=$2
  out=$3
fi

case "$out" in
  /*) ;;
  *) out="$PWD/$out" ;;
esac
mkdir -p "$out"
out=$(cd "$out" && pwd)
# Every fixture of this run lives under the repository's own scratch area (/tmp is
# a small tmpfs on the evidence machine).
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

work=$(mktemp -d "$root/.build/studio-evidence-XXXXXX")
fixture=
chrome_pid=
fail=0
declare -a failed=()

cleanup() {
  [ -n "$chrome_pid" ] && kill "$chrome_pid" 2>/dev/null || true
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

if [ "$dev" = "1" ]; then
  if [ -n "${PACKAGE:-}" ] && [ -f "${PACKAGE}" ]; then
    # A caller (scripts/run-rc5-evidence.sh) already built the one unsigned dry-run
    # package of this run; reuse exactly that artifact so every harness installs
    # the same bytes.
    PACKAGE=$(realpath "$PACKAGE")
    export PACKAGE PURSAE_DEV_UNSIGNED=1
    package_kind="unsigned dry-run package $(basename "$PACKAGE")"
    echo "run-studio-evidence: dry run, reusing $PACKAGE"
  else
    echo "run-studio-evidence: dry run, building an unsigned package from the working tree"
    (cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build \
      -trimpath -buildvcs=false -buildmode=c-shared -o "$work/plugin.wasm" .) || exit 1
    "$PURSAE" plugin pack -dir "$root" -wasm "$work/plugin.wasm" -out "$work/pursae-web-app-dryrun.zip" >&2 || exit 1
    PACKAGE="$work/pursae-web-app-dryrun.zip"
    export PACKAGE PURSAE_DEV_UNSIGNED=1
    package_kind="unsigned dry-run working-tree build"
  fi
else
  PACKAGE=$(realpath "$PACKAGE") || exit 1
  PUBLIC_KEY=$(realpath "$PUBLIC_KEY") || exit 1
  [ -f "$PACKAGE" ] || { echo "run-studio-evidence: PACKAGE=$PACKAGE does not exist" >&2; exit 1; }
  [ -f "$PUBLIC_KEY" ] || { echo "run-studio-evidence: PUBLIC_KEY=$PUBLIC_KEY does not exist" >&2; exit 1; }
  unset PURSAE_DEV_UNSIGNED
  export PACKAGE PUBLIC_KEY
  package_kind="signed package $(basename "$PACKAGE")"
  "$PURSAE" plugin verify -pub "$PUBLIC_KEY" "$PACKAGE" >"$out/package-verify.log" 2>&1 || {
    echo "run-studio-evidence: the signed package does not verify; see $out/package-verify.log" >&2; exit 1; }
fi
export PACKAGE_KIND="$package_kind"

python3 - "$PACKAGE" "$out/package.txt" "$package_kind" <<'PY'
import hashlib, sys
package, out, kind = sys.argv[1:4]
digest = hashlib.sha256(open(package, 'rb').read()).hexdigest()
open(out, 'w').write(f"package: {package}\nsha256: {digest}\nkind: {kind}\n")
PY
echo "run-studio-evidence: $package_kind"
echo "run-studio-evidence: evidence -> $out"

record() {
  local name=$1
  shift
  if ! EVIDENCE_DIR="$out" EVIDENCE_NOTE="$package_kind" \
    bash "$root/scripts/run-evidence.sh" "$name" "$@"; then
    fail=$((fail + 1))
    failed+=("$name")
  fi
}

start_fixture() {
  local port=$1 pgport=$2
  fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
    echo "run-studio-evidence: fixture on ports $port/$pgport failed to start" >&2; return 1; }
  # shellcheck disable=SC1091
  source "$fixture/env"
}

stop_fixture() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  fixture=
}

start_chrome() {
  local port=$1 profile="$work/chrome-$1"
  [ -n "$chrome_pid" ] && { kill "$chrome_pid" 2>/dev/null || true; chrome_pid=; }
  "$chromium" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage \
    --no-first-run --no-default-browser-check --remote-allow-origins='*' \
    --remote-debugging-port="$port" --user-data-dir="$profile" about:blank \
    >"$work/chrome-$port.log" 2>&1 &
  chrome_pid=$!
  local i
  for i in $(seq 1 120); do
    if curl -fsS "http://127.0.0.1:$port/json/version" >/dev/null 2>&1; then
      export PWA_CDP_URL="http://127.0.0.1:$port"
      return 0
    fi
    sleep 0.25
  done
  echo "run-studio-evidence: Chromium DevTools did not start on $port; see $work/chrome-$port.log" >&2
  return 1
}

stop_chrome() {
  [ -n "$chrome_pid" ] && kill "$chrome_pid" 2>/dev/null || true
  chrome_pid=
  unset PWA_CDP_URL
}

# ---------------------------------------------------------------- Studio ------
for phase in 2 3 4 5 6 7; do
  echo "run-studio-evidence: Studio phase $phase"
  if ! EVIDENCE_DIR="$out/phase$phase" EVIDENCE_NOTE="Phase $phase on $package_kind" \
    bash "$root/scripts/run-evidence.sh" "phase$phase" bash "$root/tests/studio/run-phase$phase.sh"; then
    fail=$((fail + 1))
    failed+=("phase$phase")
  fi
done

# ------------------------------------------------ RC.5 harnesses (own fixtures)
# Each runner starts a fresh disposable fixture: the shell harness needs a
# first-run site, the Screenshots harness publishes by itself, and the Share
# harness needs an unpublished first run.
rc5_runner() {
  local name=$1 script=$2 port=$3 pgport=$4
  echo "run-studio-evidence: $name"
  if ! PWA_PORT="$port" PWA_PGPORT="$pgport" EVIDENCE_DIR="$out/$name" \
    EVIDENCE_NOTE="$name on $package_kind" \
    bash "$root/scripts/run-evidence.sh" "$name" \
    env PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$script"; then
    fail=$((fail + 1))
    failed+=("$name")
  fi
}

rc5_runner rc5-p3 "$root/tests/studio/run-rc5-p3.sh" 19221 57221
rc5_runner rc5-p4 "$root/tests/studio/run-rc5-p4.sh" 19222 57222
rc5_runner rc5-p5 "$root/tests/studio/run-rc5-p5.sh" 19223 57223
rc5_runner regression-audit "$root/tests/release/regression-rc4.sh" 19224 57224

# ------------------------------------------------- rc.2 harnesses (published) --
echo "run-studio-evidence: rc.2 harnesses on a published fixture"
if start_fixture 18871 56771; then
  record live-standard python3 "$root/tests/live.py"
  # Publishing does not invalidate the core page cache; the public harnesses need
  # the freshly published page (same step the per-phase scripts take).
  "$PURSAE" cache flush >/dev/null 2>&1 || true
  sleep 1
  if start_chrome 18872; then
    # browser.mjs compares location.href byte-for-byte and therefore needs the
    # trailing-slash form of the URL; the live check requires the other one.
    PWA_TEST_URL="${PURSAE_SITE_URL}/" export PWA_TEST_URL
    record browser node "$root/tests/browser.mjs"
    PWA_TEST_URL="$PURSAE_SITE_URL" export PWA_TEST_URL
    record live-check-node node "$root/tests/live-check-browser.mjs"
    record axe node "$root/tests/release/axe.mjs"
    PWA_VISUAL_DIR="$out/visual" export PWA_VISUAL_DIR
    record admin-visual node "$root/tests/admin-visual.mjs" after
    unset PWA_VISUAL_DIR
    stop_chrome
  else
    failed+=("browser" "live-check-node" "axe" "admin-visual")
    fail=$((fail + 4))
  fi
  record live-stale python3 "$root/tests/live.py" --stale
  record live-withdraw python3 "$root/tests/live.py" --withdraw-only
else
  failed+=("live-standard" "browser" "live-check-node" "axe" "admin-visual" "live-stale" "live-withdraw")
  fail=$((fail + 7))
fi
stop_fixture

# --------------------------------------- rc.2 first-run harness (unpublished) --
echo "run-studio-evidence: rc.2 admin first-run workflow on a fresh fixture"
if start_fixture 18873 56773; then
  if start_chrome 18874; then
    record admin-browser node "$root/tests/admin-browser.mjs"
    stop_chrome
  else
    failed+=("admin-browser")
    fail=$((fail + 1))
  fi
else
  failed+=("admin-browser")
  fail=$((fail + 1))
fi
stop_fixture

# ------------------------------------------------- rc.2 subscriber harness ------
echo "run-studio-evidence: rc.2 subscriber access check"
if start_fixture 18875 56775; then
  subscriber_pass=$(openssl rand -hex 16)
  if "$PURSAE" user create evidence-subscriber evidence-subscriber@example.test \
    --role=subscriber --user_pass="$subscriber_pass" --skip-password-policy >/dev/null 2>&1; then
    if ! EVIDENCE_DIR="$out" EVIDENCE_NOTE="$package_kind" \
      PWA_TEST_USER=evidence-subscriber PWA_TEST_PASSWORD="$subscriber_pass" \
      bash "$root/scripts/run-evidence.sh" live-subscriber python3 "$root/tests/live.py" --subscriber; then
      fail=$((fail + 1))
      failed+=("live-subscriber")
    fi
  else
    echo "run-studio-evidence: could not create the subscriber account" >&2
    fail=$((fail + 1))
    failed+=("live-subscriber")
  fi
else
  failed+=("live-subscriber")
  fail=$((fail + 1))
fi
stop_fixture

echo
if [ "$fail" -eq 0 ]; then
  echo "run-studio-evidence: all runs passed; evidence in $out"
  exit 0
fi
echo "run-studio-evidence: $fail run(s) failed: ${failed[*]}" >&2
echo "run-studio-evidence: evidence (including failures) in $out" >&2
exit 1
