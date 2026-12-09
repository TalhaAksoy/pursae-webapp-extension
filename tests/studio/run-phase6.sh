#!/usr/bin/env bash
# Phase 6 browser evidence: build the working tree, pack it UNSIGNED, install it
# into a disposable fixture and run tests/studio-banner-browser.mjs through
# scripts/run-evidence.sh (log + sidecar in docs/studio/evidence/phase6/, screens
# in screens/).
#
# By default it builds and packs an UNSIGNED development package and turns on
# the host's two unsigned switches for that disposable instance only. With
# PACKAGE=<signed zip> PUBLIC_KEY=<pub> it installs that signed package through
# the normal signed path instead (no unsigned switch, no build). It never signs
# anything and never touches dist/ or release/.
#
# Required: GO, PG_BIN, AXE_SOURCE (axe-core browser bundle).
# Optional: PURSAE, PLAYWRIGHT_MODULE, PWA_PORT, PWA_PGPORT, EVIDENCE_DIR.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "phase6: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || {
  echo "phase6: set AXE_SOURCE to an axe-core browser bundle (tests/release/axe.mjs uses the same variable)" >&2
  exit 1
}
export GO PG_BIN PURSAE="$pursae" AXE_SOURCE

evidence=${EVIDENCE_DIR:-$root/docs/studio/evidence/phase6}
mkdir -p "$evidence/screens"

work=$(mktemp -d "$root/.build/studio-phase6-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package phase6 "$work"

echo "phase6: starting a disposable fixture"
fixture=$(PWA_PORT="${PWA_PORT:-18841}" PWA_PGPORT="${PWA_PGPORT:-56741}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "phase6: publishing a clean app with the standard fixture script"
python3 "$root/tests/live.py" >"$evidence/live-prerequisite.log" 2>&1 || {
  echo "phase6: tests/live.py failed; see $evidence/live-prerequisite.log" >&2
  exit 1
}

# Pages the browser harness navigates to. They are ordinary pages; the harness
# only asserts path rules, so their content is deliberately small.
page() {
  local name=$1 content=$2
  "$pursae" post create --porcelain --post_type=page --post_status=publish \
    --post_title="$name" --post_name="$name" --post_content="$content" >/dev/null
}
page promo-page '<p>Included page.</p>'
page promo-excluded '<p>Excluded page.</p>'
page promo-inline '[pursae_web_app_install]
[pursae_web_app_banner]'
page checkout '<p>Checkout.</p>'

"$pursae" cache flush >/dev/null 2>&1 || true

live=false
for _ in $(seq 1 120); do
  if curl -fsS "$PURSAE_SITE_URL/wp-content/plugins/pursae-web-app/assets/js/promotion.js" 2>/dev/null | grep -q PursaePromotion; then
    live=true
    break
  fi
  sleep 0.5
done
$live || { echo "phase6: the installed package did not become live" >&2; exit 1; }
sleep 1

export EVIDENCE_DIR="$evidence"
EVIDENCE_NOTE="Phase 6 Smart Install Banner (${PACKAGE_KIND})" \
  bash "$root/scripts/run-evidence.sh" studio-banner-browser \
  node "$root/tests/studio-banner-browser.mjs"
