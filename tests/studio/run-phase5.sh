#!/usr/bin/env bash
# Phase 5 browser evidence: build the working tree, pack it UNSIGNED, install it
# into a disposable fixture and run tests/studio-qr-browser.mjs through
# scripts/run-evidence.sh (log + sidecar in docs/studio/evidence/phase5/, the
# downloaded QR files in exports/ and the screens in screens/).
#
# Development harness only. It never signs anything, never touches dist/ or
# release/, and only turns on the host's two unsigned switches for the
# disposable instance it starts.
#
# Required in the environment: GO, PG_BIN, AXE_SOURCE (axe-core browser bundle),
#   and zbarimg + magick for the independent decoding.
# Optional: PURSAE, PLAYWRIGHT_MODULE, PWA_PORT, PWA_PGPORT, EVIDENCE_DIR.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "phase5: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || {
  echo "phase5: set AXE_SOURCE to an axe-core browser bundle (tests/release/axe.mjs uses the same variable)" >&2
  exit 1
}
# The independent decoder must be a different implementation from the encoder.
for tool in zbarimg magick; do
  command -v "$tool" >/dev/null || { echo "phase5: $tool is required for the independent decode" >&2; exit 1; }
done
export GO PG_BIN PURSAE="$pursae" AXE_SOURCE

evidence=${EVIDENCE_DIR:-$root/docs/studio/evidence/phase5}
mkdir -p "$evidence"

work=$(mktemp -d "$root/.build/studio-phase5-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "phase5: building plugin.wasm from the working tree"
(cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build -trimpath -buildvcs=false -buildmode=c-shared -o "$work/plugin.wasm" .)
printf 'phase5: wasm size %s bytes\n' "$(stat -c %s "$work/plugin.wasm")"

echo "phase5: packing an unsigned development package"
"$pursae" plugin pack -dir "$root" -wasm "$work/plugin.wasm" -out "$work/pursae-web-app-dev.zip" >&2

echo "phase5: starting a disposable fixture"
fixture=$(PURSAE_DEV_UNSIGNED=1 PWA_PORT="${PWA_PORT:-18840}" PWA_PGPORT="${PWA_PGPORT:-56740}" \
  PACKAGE="$work/pursae-web-app-dev.zip" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "phase5: publishing a clean app with the standard fixture script"
python3 "$root/tests/live.py" >"$evidence/live-prerequisite.log" 2>&1 || {
  echo "phase5: tests/live.py failed; see $evidence/live-prerequisite.log" >&2
  exit 1
}
"$pursae" cache flush >/dev/null 2>&1 || true

# The host picks up a freshly installed package within a few seconds. Wait for
# the new public asset instead of racing it.
live=false
for _ in $(seq 1 120); do
  if curl -fsS "$PURSAE_SITE_URL/wp-content/plugins/pursae-web-app/assets/js/admin-qr.js" 2>/dev/null | grep -q PursaeQR; then
    live=true
    break
  fi
  sleep 0.5
done
$live || { echo "phase5: the installed package did not become live" >&2; exit 1; }
sleep 1

export EVIDENCE_DIR="$evidence"
EVIDENCE_NOTE="Phase 5 QR code generator (unsigned working-tree build)" \
  bash "$root/scripts/run-evidence.sh" studio-qr-browser \
  node "$root/tests/studio-qr-browser.mjs"
