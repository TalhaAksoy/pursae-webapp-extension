#!/usr/bin/env bash
# Real-browser regression run for the post-tag audit findings (D1–D6), against
# whichever package the fixture installs. Version-generic wrapper around
# tests/release/regression-audit-rc3.mjs (the file name is historical; the
# harness drives the current UI — see docs/studio/rc5-harness-map.md).
#
#   PACKAGE + PUBLIC_KEY (signed) or PACKAGE + PURSAE_DEV_UNSIGNED=1 (dry run);
#   with no PACKAGE the working tree is built and packed UNSIGNED.
#
# Recorded through scripts/run-evidence.sh by scripts/run-rc5-evidence.sh.
# Required: GO, PG_BIN. Optional: PURSAE, PWA_CHROMIUM, PLAYWRIGHT_MODULE,
# PWA_PORT, PWA_PGPORT, EVIDENCE_DIR.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "regression-audit: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

work=$(mktemp -d "$root/.build/regression-audit-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package regression-audit "$work"

echo "regression-audit: starting a disposable fixture"
fixture=$(PWA_PORT="${PWA_PORT:-18855}" PWA_PGPORT="${PWA_PGPORT:-56755}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "regression-audit: publishing a clean app"
python3 "$root/tests/live.py" >"$work/live-prerequisite.log" 2>&1 || {
  echo "regression-audit: tests/live.py failed; see $work/live-prerequisite.log" >&2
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
$live || { echo "regression-audit: the installed package did not become live" >&2; exit 1; }
sleep 1

node "$root/tests/release/regression-audit-rc3.mjs"
