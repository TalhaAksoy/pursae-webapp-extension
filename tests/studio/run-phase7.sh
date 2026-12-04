#!/usr/bin/env bash
# Phase 7 visual evidence: build the working tree, pack it UNSIGNED, install it
# into a disposable fixture and run tests/studio-visual-browser.mjs through
# scripts/run-evidence.sh (log + sidecar in docs/studio/evidence/phase7/,
# screenshots in screens/).
#
# Development harness only. It never signs anything, never touches dist/ or
# release/, and only turns on the host's two unsigned switches for the
# disposable instance it starts.
#
# Required: GO, PG_BIN, AXE_SOURCE (axe-core browser bundle).
# Optional: PURSAE, PLAYWRIGHT_MODULE, PWA_PORT, PWA_PGPORT, EVIDENCE_DIR.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "phase7: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || {
  echo "phase7: set AXE_SOURCE to an axe-core browser bundle (tests/release/axe.mjs uses the same variable)" >&2
  exit 1
}
export GO PG_BIN PURSAE="$pursae" AXE_SOURCE

evidence=${EVIDENCE_DIR:-$root/docs/studio/evidence/phase7}
mkdir -p "$evidence/screens"

work=$(mktemp -d "$root/.build/studio-phase7-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "phase7: building plugin.wasm from the working tree"
(cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build -trimpath -buildvcs=false -buildmode=c-shared -o "$work/plugin.wasm" .)
printf 'phase7: wasm size %s bytes\n' "$(stat -c %s "$work/plugin.wasm")"

echo "phase7: packing an unsigned development package"
"$pursae" plugin pack -dir "$root" -wasm "$work/plugin.wasm" -out "$work/pursae-web-app-dev.zip" >&2

echo "phase7: starting a disposable fixture"
fixture=$(PURSAE_DEV_UNSIGNED=1 PWA_PORT="${PWA_PORT:-18851}" PWA_PGPORT="${PWA_PGPORT:-56751}" \
  PACKAGE="$work/pursae-web-app-dev.zip" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "phase7: publishing a clean app with the standard fixture script"
python3 "$root/tests/live.py" >"$evidence/live-prerequisite.log" 2>&1 || {
  echo "phase7: tests/live.py failed; see $evidence/live-prerequisite.log" >&2
  exit 1
}

# The landing page is an ordinary page holding the shortcode; the visual pass
# enables the module and points it at this path.
"$pursae" post create --porcelain --post_type=page --post_status=publish \
  --post_title="App landing" --post_name="app" \
  --post_content='[pursae_web_app_landing]' >/dev/null

"$pursae" cache flush >/dev/null 2>&1 || true

live=false
for _ in $(seq 1 120); do
  if curl -fsS "$PURSAE_SITE_URL/wp-content/plugins/pursae-web-app/assets/js/promotion.js" 2>/dev/null | grep -q PursaePromotion; then
    live=true
    break
  fi
  sleep 0.5
done
$live || { echo "phase7: the installed package did not become live" >&2; exit 1; }
sleep 1

export EVIDENCE_DIR="$evidence"
EVIDENCE_NOTE="Phase 7 unified product experience visual pass (unsigned working-tree build)" \
  bash "$root/scripts/run-evidence.sh" studio-visual-browser \
  node "$root/tests/studio-visual-browser.mjs"
