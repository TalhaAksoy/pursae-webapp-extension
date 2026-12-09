#!/usr/bin/env bash
# Run the COMPLETE RC.5 evidence set against one Pursae Web App version.
#
#   scripts/run-rc5-evidence.sh PACKAGE PUBLIC_KEY OUTDIR
#       Signed mode: install the signed PACKAGE through the normal signed fixture
#       path (the fixture trusts PUBLIC_KEY) and run everything below.
#
#   scripts/run-rc5-evidence.sh --dev OUTDIR
#       Dry-run mode: build and pack the working tree UNSIGNED once, install that
#       package through the fixture's explicit unsigned switches and run the same
#       set. This proves the harness end to end without signing anything.
#
# What runs (every run writes <name>.log + <name>.result.json through
# scripts/run-evidence.sh, so scripts/report_tests.py can count them):
#
#   1. the base set (scripts/run-studio-evidence.sh):
#        Studio phases 2–7, rc5-p3/p4/p5, regression-audit,
#        live-standard/stale/withdraw/subscriber, browser, live-check-node, axe,
#        admin-visual, admin-browser;
#   2. scenarios A–H (tests/release/studio-scenarios.sh), incl. scenario-B
#      (rc.2 → candidate) when the packages are available;
#   3. Studio stress (tests/release/studio-stress.sh);
#   4. the rc.2-era set (tests/release/rc2-evidence.sh): performance,
#      live-check-plain-media, subdirectory-probe, stress,
#      live-check-versioned-media, stock-cache-prepare, stock-cache,
#      tls-publish, tls-matrix, verify gates;
#   5. the upgrade set:
#        upgrade-<old>→<candidate>  (tests/release/studio-upgrade.sh, OLD_PACKAGE)
#        rollback-<old>-roundtrip   (tests/release/studio-rollback.sh, incl. R-a)
#   6. the P0 replay (tests/release/p0-replay.sh) — §18 A/B, plus the page-cache
#      purge measurement;
#   7. the public footprint measurement (tests/release/footprint.sh), written into
#      docs/studio/perf/ as rc5 files (not recorded as a pass/fail run: it
#      produces measurements, and its own exit code is reported).
#
# Required: GO, PG_BIN, AXE_SOURCE. Optional: PURSAE (default .tools/bin/pursae),
# PWA_CHROMIUM, PLAYWRIGHT_MODULE, PYTHON_PLAYWRIGHT, OLD_PACKAGE (default the
# frozen rc.4 package), RC2_PACKAGE (default the frozen rc.2 package),
# SIGNING_KEY (only for the signed verify gates), SKIP_FOOTPRINT=1.
#
# Every fixture is created under .build/tmp (TMPDIR) and deleted when its stage
# stops, so a full run does not fill /tmp.
set -uo pipefail

usage() {
  cat >&2 <<'EOF'
usage: run-rc5-evidence.sh PACKAGE PUBLIC_KEY OUTDIR
       run-rc5-evidence.sh --dev OUTDIR
EOF
  exit 2
}

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
PURSAE=${PURSAE:-$root/.tools/bin/pursae}
AXE_SOURCE=${AXE_SOURCE:?pass AXE_SOURCE=/path/to/axe.min.js}
[ -x "$PURSAE" ] || { echo "run-rc5-evidence: $PURSAE is missing; run 'make bootstrap'" >&2; exit 1; }
[ -f "$AXE_SOURCE" ] || { echo "run-rc5-evidence: AXE_SOURCE=$AXE_SOURCE does not exist" >&2; exit 1; }
export GO PG_BIN PURSAE AXE_SOURCE
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"
chromium=${PWA_CHROMIUM:-/usr/bin/chromium}
[ -x "$chromium" ] || { echo "run-rc5-evidence: $chromium is not executable" >&2; exit 1; }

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

work=$(mktemp -d "$root/.build/rc5-evidence-XXXXXX")
pkgdir=$work/pkg
mkdir -p "$pkgdir"
fail=0
declare -a failed=()
# Every fixture this run starts is recorded here (tests/release/fixture.sh appends
# to PURSAE_FIXTURE_LOG), so the final sweep deletes exactly this run's
# directories and never another process's fixture.
export PURSAE_FIXTURE_LOG="$work/fixtures.txt"
: >"$PURSAE_FIXTURE_LOG"

sweep_fixtures() {
  local d pid running
  [ -f "$PURSAE_FIXTURE_LOG" ] || return 0
  while IFS= read -r d; do
    [ -n "$d" ] && [ -d "$d" ] || continue
    pid=$(cat "$d/pursae.pid" 2>/dev/null || true)
    running=$(head -1 "$d/db/postmaster.pid" 2>/dev/null || true)
    if { [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; } || { [ -n "$running" ] && kill -0 "$running" 2>/dev/null; }; then
      echo "run-rc5-evidence: NOT deleting a fixture that is still running: $d" >&2
      continue
    fi
    rm -rf "$d"
  done <"$PURSAE_FIXTURE_LOG"
}

cleanup() { sweep_fixtures; rm -rf "$work"; }
trap cleanup EXIT

# ---------------------------------------------------------------- package ----
if [ "$dev" = "1" ]; then
  echo "run-rc5-evidence: dry run, building ONE unsigned package from the working tree"
  (cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build \
    -trimpath -buildvcs=false -buildmode=c-shared -o "$pkgdir/plugin.wasm" .) || exit 1
  "$PURSAE" plugin pack -dir "$root" -wasm "$pkgdir/plugin.wasm" -out "$pkgdir/pursae-web-app-dryrun.zip" >&2 || exit 1
  PACKAGE="$pkgdir/pursae-web-app-dryrun.zip"
  PUBLIC_KEY=""
  export PACKAGE PURSAE_DEV_UNSIGNED=1 PURSAE_ALLOW_UNSIGNED_PLUGINS=1
  package_kind="unsigned dry-run working-tree build"
else
  PACKAGE=$(realpath "$PACKAGE") || exit 1
  PUBLIC_KEY=$(realpath "$PUBLIC_KEY") || exit 1
  [ -f "$PACKAGE" ] || { echo "run-rc5-evidence: PACKAGE=$PACKAGE does not exist" >&2; exit 1; }
  [ -f "$PUBLIC_KEY" ] || { echo "run-rc5-evidence: PUBLIC_KEY=$PUBLIC_KEY does not exist" >&2; exit 1; }
  unset PURSAE_DEV_UNSIGNED
  export PACKAGE PUBLIC_KEY
  package_kind="signed package $(basename "$PACKAGE")"
  "$PURSAE" plugin verify -pub "$PUBLIC_KEY" "$PACKAGE" >"$out/package-verify.log" 2>&1 || {
    echo "run-rc5-evidence: the signed package does not verify; see $out/package-verify.log" >&2; exit 1; }
fi
export PACKAGE_KIND="$package_kind"
export EVIDENCE_DIR="$out"
export EVIDENCE_NOTE_SUFFIX="$package_kind"

python3 - "$PACKAGE" "$out/package.txt" "$package_kind" <<'PY'
import hashlib, json, sys, zipfile
package, out, kind = sys.argv[1:4]
digest = hashlib.sha256(open(package, 'rb').read()).hexdigest()
with zipfile.ZipFile(package) as archive:
    version = json.loads(archive.read('plugin.json'))['version']
open(out, 'w').write(f"package: {package}\nsha256: {digest}\nkind: {kind}\nversion: {version}\n")
print('run-rc5-evidence: version ' + version)
PY
version=$(awk '/^version: /{print $2}' "$out/package.txt")
echo "run-rc5-evidence: $package_kind"
echo "run-rc5-evidence: evidence -> $out"

record() {
  local name=$1 note=$2 port=$3 pgport=$4
  shift 4
  if ! EVIDENCE_DIR="$out" EVIDENCE_NOTE="$note on $package_kind" \
    PWA_PORT="$port" PWA_PGPORT="$pgport" \
    bash "$root/scripts/run-evidence.sh" "$name" "$@"; then
    fail=$((fail + 1)); failed+=("$name")
  fi
}

# --------------------------------------------------------------- 1. base -----
echo
echo "run-rc5-evidence: [1/7] base set (Studio phases, RC.5 harnesses, rc.2 harnesses)"
if [ "$dev" = "1" ]; then
  base_args=(--dev "$out")
else
  base_args=("$PACKAGE" "$PUBLIC_KEY" "$out")
fi
if ! PACKAGE="$PACKAGE" PUBLIC_KEY="${PUBLIC_KEY:-}" PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" \
  bash "$root/scripts/run-studio-evidence.sh" "${base_args[@]}"; then
  fail=$((fail + 1)); failed+=("base-set")
fi

# ----------------------------------------------------------- 2. scenarios ----
echo
echo "run-rc5-evidence: [2/7] Studio scenarios A–H (incl. rc.2 → candidate)"
export PACKAGE PUBLIC_KEY="${PUBLIC_KEY:-}" PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}"
export RC2_PACKAGE="${RC2_PACKAGE:-$root/release/rc.2/pursae-web-app-0.1.0-rc.2.zip}"
if [ -f "$RC2_PACKAGE" ]; then
  echo "run-rc5-evidence: rc.2 package for scenario B: $RC2_PACKAGE"
fi
if ! EVIDENCE_DIR="$out" bash "$root/tests/release/studio-scenarios.sh"; then
  fail=$((fail + 1)); failed+=("scenarios")
fi

# -------------------------------------------------------------- 3. stress ----
echo
echo "run-rc5-evidence: [3/7] Studio stress"
record stress-studio "bounded Studio stress after an all-on publish" 18946 56946 \
  bash "$root/tests/release/studio-stress.sh"

# ------------------------------------------------------------- 4. rc.2 set ---
echo
echo "run-rc5-evidence: [4/7] rc.2-era set (performance, live-check media, cache, TLS, gates)"
if ! EVIDENCE_DIR="$out" PACKAGE="$PACKAGE" PUBLIC_KEY="${PUBLIC_KEY:-}" \
  PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" SIGNING_KEY="${SIGNING_KEY:-}" \
  bash "$root/tests/release/rc2-evidence.sh"; then
  fail=$((fail + 1)); failed+=("rc2-evidence")
fi

# --------------------------------------------------------- 5. upgrade set ----
echo
echo "run-rc5-evidence: [5/7] upgrade set (older release → candidate, and back)"
OLD_PACKAGE=${OLD_PACKAGE:-$root/release/rc.4/pursae-web-app-0.1.0-rc.4.zip}
if [ -f "$OLD_PACKAGE" ]; then
  old_label=$(unzip -p "$OLD_PACKAGE" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])' 2>/dev/null || echo old)
  record "upgrade-$old_label" "all-on site on $old_label upgraded to the candidate, then the complete RC.5 publication including the page-target QR" \
    18940 56940 \
    env OLD_PACKAGE="$OLD_PACKAGE" PWA_TMPDIR="$TMPDIR" \
    bash "$root/tests/release/studio-upgrade.sh"
  record "rollback-$old_label-roundtrip" "candidate → $old_label → candidate with a core-only publish in between (R-a stale binding) and the documented retry" \
    18942 56942 \
    env OLD_PACKAGE="$OLD_PACKAGE" PWA_TMPDIR="$TMPDIR" \
    bash "$root/tests/release/studio-rollback.sh"
else
  echo "run-rc5-evidence: OLD_PACKAGE=$OLD_PACKAGE does not exist; upgrade/rollback runs NOT RUN" >&2
  failed+=("upgrade(old package missing)" "rollback(old package missing)")
  fail=$((fail + 2))
fi

# ------------------------------------------------------------ 6. P0 replay ---
echo
echo "run-rc5-evidence: [6/7] P0 replay (§18 A/B) and the page-cache purge measurement"
record p0-replay "publication-consistency replay: stale binding, failed withdrawal, cached page and the in-page purge" \
  18944 56944 \
  env PWA_TMPDIR="$TMPDIR" bash "$root/tests/release/p0-replay.sh"

# ------------------------------------------------------------- 7. footprint --
echo
echo "run-rc5-evidence: [7/7] public footprint (docs/studio/perf)"
if [ "${SKIP_FOOTPRINT:-0}" = "1" ]; then
  echo "run-rc5-evidence: footprint skipped (SKIP_FOOTPRINT=1)"
else
  if PACKAGE="$PACKAGE" PUBLIC_KEY="${PUBLIC_KEY:-}" PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" \
    LABEL="rc5-$version" "$root/tests/release/footprint.sh" >"$out/footprint.log" 2>&1; then
    tail -2 "$out/footprint.log"
  else
    echo "run-rc5-evidence: the footprint measurement failed; see $out/footprint.log" >&2
    tail -20 "$out/footprint.log" >&2
    fail=$((fail + 1)); failed+=("footprint")
  fi
fi

# ------------------------------------------------------------------ report ---
echo
# The project's own reporter parses every sidecar and log: per-run counts come
# from the harness output, exit codes from the sidecar, and nothing is typed by
# hand. It is written next to the evidence so the reviewer can read one table.
if [ -f "$out"/package.txt ]; then
  if GO="$GO" python3 "$root/scripts/report_tests.py" --skip-suites --evidence "$out" --out "$out/report-tests.json" >"$out/report-tests.log" 2>&1; then
    tail -1 "$out/report-tests.log"
    python3 - "$out/report-tests.json" <<'PYSUMMARY'
import json, sys
report = json.load(open(sys.argv[1]))
print('%-36s %-10s %-6s %s' % ('run', 'unit', 'exit', 'passed/failed'))
for item in report['harnesses']:
    print('%-36s %-10s %-6s %s/%s' % (item['name'], item.get('unit', ''), item.get('exit', ''),
                                      item.get('passed', ''), item.get('failed', '')))
totals = report['totals']
print(json.dumps({'harness_checks': totals['harness_checks'],
                  'exit_code_only_runs': totals['harness_exit_code_only_runs'],
                  'go': totals['go'], 'node': totals['node'], 'ok': totals['ok']}))
PYSUMMARY
  else
    echo "run-rc5-evidence: report-tests could not run; see $out/report-tests.log" >&2
    tail -3 "$out/report-tests.log" >&2
  fi
fi
runs=$(ls "$out"/*.result.json 2>/dev/null | wc -l)
bad=$(grep -l '"exit": [^0]' "$out"/*.result.json 2>/dev/null | wc -l)
echo "run-rc5-evidence: $runs recorded run(s) in $out ($bad with a non-zero exit)"
if [ "$fail" -eq 0 ] && [ "$bad" -eq 0 ]; then
  echo "run-rc5-evidence: every run passed"
  exit 0
fi
echo "run-rc5-evidence: failed stages: ${failed[*]:-none}" >&2
[ "$bad" -gt 0 ] && grep -l '"exit": [^0]' "$out"/*.result.json 2>/dev/null | sed 's|.*/||;s|\.result\.json$||' | sed 's/^/run-rc5-evidence: non-zero exit: /' >&2
echo "run-rc5-evidence: evidence (including failures) in $out" >&2
exit 1
