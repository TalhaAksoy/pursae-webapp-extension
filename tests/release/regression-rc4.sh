#!/usr/bin/env bash
# Real-browser regression run for the rc.3 post-tag audit findings (D1–D6).
#
# Starts a disposable fixture with the package selected like every other Studio
# harness (PACKAGE/PUBLIC_KEY = signed release candidate, otherwise an unsigned
# working-tree build), publishes a clean app, adds the two plain pages the
# promotion path rules need, and runs tests/release/regression-audit-rc3.mjs.
#
# Intended to be recorded through scripts/run-evidence.sh, which owns the log and
# the sidecar:
#   EVIDENCE_DIR=docs/release/rc4/evidence \
#     bash scripts/run-evidence.sh regression-audit \
#     bash tests/release/regression-rc4.sh
#
# Required: GO, PG_BIN. Optional: PURSAE, PWA_CHROMIUM, PLAYWRIGHT_MODULE,
# PWA_PORT, PWA_PGPORT, EVIDENCE_DIR (unused here), PACKAGE, PUBLIC_KEY.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "regression: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"

work=$(mktemp -d "$root/.build/regression-rc4-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package regression "$work"

echo "regression: starting a disposable fixture"
fixture=$(PWA_PORT="${PWA_PORT:-18855}" PWA_PGPORT="${PWA_PGPORT:-56755}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "regression: publishing a clean app"
python3 "$root/tests/live.py" >"$work/live-prerequisite.log" 2>&1 || {
  echo "regression: tests/live.py failed; see $work/live-prerequisite.log" >&2
  cat "$work/live-prerequisite.log" >&2
  exit 1
}

page() {
  local name=$1 content=$2
  "$pursae" post create --porcelain --post_type=page --post_status=publish \
    --post_title="$name" --post_name="$name" --post_content="$content" >/dev/null
}
page regression-plain '<p>Plain page without a Studio shortcode.</p>'
page regression-excluded '<p>Excluded page.</p>'
"$pursae" cache flush >/dev/null 2>&1 || true

live=false
for _ in $(seq 1 120); do
  if curl -fsS "$PURSAE_SITE_URL/wp-content/plugins/pursae-web-app/assets/js/promotion.js" 2>/dev/null | grep -q PursaePromotion; then
    live=true
    break
  fi
  sleep 0.5
done
$live || { echo "regression: the installed package did not become live" >&2; exit 1; }
sleep 1

node "$root/tests/release/regression-audit-rc3.mjs"
