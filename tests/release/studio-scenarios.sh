# Studio integrated scenarios (spec §47) — one disposable fixture per scenario.
#
#   tests/release/studio-scenarios.sh [SCENARIO...]
#
# Builds/packs the working tree UNSIGNED (development), or uses
# PACKAGE=<signed zip> + PUBLIC_KEY=<pub>. Every scenario runs in its own
# disposable Pursae fixture and writes exactly one evidence log + sidecar through
# scripts/run-evidence.sh into EVIDENCE_DIR (default docs/release/<candidate>/
# evidence). Scenario B (rc.2 -> rc.3 upgrade) is a python/shell flow because it
# must install two packages and restart the server; it is run here too.
#
# Required: GO, PG_BIN. Optional: PURSAE, EVIDENCE_DIR, PWA_CHROMIUM,
# PLAYWRIGHT_MODULE, SCENARIOS (comma separated).
#
# Nothing here signs, tags, pushes or touches dist/ or release/.
set -uo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "studio-scenarios: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"

export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"
evidence=${EVIDENCE_DIR:-$root/docs/release/$(python3 "$root/scripts/release_paths.py" --root "$root" | sed 's|/evidence$||')/evidence}
mkdir -p "$evidence"

work=$(mktemp -d "$root/.build/studio-scenarios-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package scenarios "$work"

if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
  export PURSAE_ALLOW_UNSIGNED_PLUGINS=1
fi

chromium=${PWA_CHROMIUM:-/usr/bin/chromium}
[ -x "$chromium" ] || { echo "studio-scenarios: $chromium is not executable" >&2; exit 1; }
export PWA_CHROMIUM="$chromium"

list=${SCENARIOS:-${*:-A B C D E F G H}}
list=${list//,/ }
fail=0
declare -a failed=()

start_fixture() {
  local port=$1 pgport=$2 prefix=$3
  fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start 2>"$work/fixture-$prefix.log") || {
    echo "studio-scenarios: fixture for $prefix failed to start; see $work/fixture-$prefix.log" >&2
    return 1
  }
  # shellcheck disable=SC1091
  source "$fixture/env"
  export PWA_FIXTURE_DIR="$fixture"
  return 0
}

stop_fixture() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  fixture=
  unset PWA_FIXTURE_DIR
}

record() {
  local name=$1
  shift
  if ! EVIDENCE_DIR="$evidence" EVIDENCE_NOTE="Studio scenario $name on $PACKAGE_KIND" \
    bash "$root/scripts/run-evidence.sh" "$name" "$@"; then
    fail=$((fail + 1))
    failed+=("$name")
  fi
}

port=18920
for scenario in $list; do
  port=$((port + 2))
  case "$scenario" in
    A|C|D|E|F|G|H)
      echo "studio-scenarios: scenario $scenario (fixture on $port/$((port + 20000)))"
      if start_fixture "$port" "$((port + 20000))" "$scenario"; then
        record "scenario-$scenario" env SCENARIO="$scenario" node "$root/tests/release/studio_scenarios.mjs"
      else
        fail=$((fail + 1)); failed+=("scenario-$scenario")
      fi
      stop_fixture
      ;;
    B)
      echo "studio-scenarios: scenario B (rc.2 -> candidate upgrade)"
      if [ -z "${PUBLIC_KEY:-}" ] && [ -z "${PURSAE_DEV_UNSIGNED:-}" ]; then
        echo "studio-scenarios: scenario B needs PUBLIC_KEY plus RC2_PACKAGE (release/rc.2/...) and a signed PACKAGE; skipped" >&2
        failed+=("scenario-B(not run: signed packages required)")
        fail=$((fail + 1))
      else
        rc2=${RC2_PACKAGE:-$root/release/rc.2/pursae-web-app-0.1.0-rc.2.zip}
        if [ ! -f "$rc2" ]; then
          echo "studio-scenarios: RC2_PACKAGE=$rc2 does not exist" >&2
          failed+=("scenario-B"); fail=$((fail + 1))
        elif ! EVIDENCE_DIR="$evidence" EVIDENCE_NOTE="Studio scenario B (rc.2 -> candidate) on $PACKAGE_KIND" \
          WORK="$work/b-$port" PWA_PORT="$port" PWA_PGPORT="$((port + 20000))" \
          RC2_PACKAGE="$rc2" bash "$root/scripts/run-evidence.sh" scenario-B \
          bash "$root/tests/release/studio-scenario-b.sh"; then
          fail=$((fail + 1)); failed+=("scenario-B")
        fi
      fi
      ;;
    *)
      echo "studio-scenarios: unknown scenario $scenario" >&2
      fail=$((fail + 1)); failed+=("scenario-$scenario")
      ;;
  esac
done

echo
if [ "$fail" -eq 0 ]; then
  echo "studio-scenarios: all scenarios passed; evidence in $evidence"
  exit 0
fi
echo "studio-scenarios: $fail scenario run(s) failed: ${failed[*]}" >&2
exit 1
