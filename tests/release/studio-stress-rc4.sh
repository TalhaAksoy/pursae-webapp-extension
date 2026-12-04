#!/usr/bin/env bash
# Bounded Studio stress run against one package. Starts a disposable fixture,
# publishes the all-on Studio state through the real admin UI (scenario A), then
# runs tests/release/studio_stress.mjs on that published site.
#
# Run through scripts/run-evidence.sh (name: stress-studio) so the log and the
# sidecar are the evidence. PACKAGE/PUBLIC_KEY select the signed candidate;
# without them the working tree is built and packed UNSIGNED (development).
#
# Required: GO, PG_BIN. Optional: PURSAE, PWA_CHROMIUM, PLAYWRIGHT_MODULE.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "stress-studio: $pursae is missing" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"

work=$(mktemp -d "$root/.build/studio-stress-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package stress "$work"

echo "stress-studio: starting a disposable fixture"
fixture=$(PWA_PORT="${PWA_PORT:-18927}" PWA_PGPORT="${PWA_PGPORT:-56927}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"

echo "stress-studio: publishing an all-on Studio state (scenario A)"
mkdir -p "$work/setup-evidence"
SCENARIO=A EVIDENCE_DIR="$work/setup-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$root/tests/release/studio_scenarios.mjs" >"$work/setup.log" 2>&1 || {
    echo "stress-studio: the all-on setup failed; see the log" >&2
    cat "$work/setup.log" >&2
    exit 1
  }
tail -1 "$work/setup.log"
"$pursae" cache flush >/dev/null 2>&1 || true

echo "stress-studio: running the bounded stress run"
node "$root/tests/release/studio_stress.mjs"
