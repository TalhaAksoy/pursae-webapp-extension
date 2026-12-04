#!/usr/bin/env bash
# Phase 2 browser evidence: build the working tree, pack it UNSIGNED, install it
# into a disposable fixture and run tests/studio-designer-browser.mjs through
# scripts/run-evidence.sh (log + sidecar in docs/studio/evidence/phase2/).
#
# Development harness only. It never signs anything, never touches dist/ or
# release/, and only turns on the host's two unsigned switches for the
# disposable instance it starts.
#
# Required in the environment: GO, PG_BIN, and optionally
#   AXE_SOURCE       axe-core browser bundle (required; the same variable
#                     tests/release/axe.mjs uses)
#   PLAYWRIGHT_MODULE playwright/index.mjs when the package is not resolvable
#   PWA_PORT / PWA_PGPORT  distinct ports for a parallel run
#   EVIDENCE_DIR     default docs/studio/evidence/phase2
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "phase2: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"

evidence=${EVIDENCE_DIR:-$root/docs/studio/evidence/phase2}
mkdir -p "$evidence"

work=$(mktemp -d "${TMPDIR:-/tmp}/studio-phase2-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "phase2: building plugin.wasm from the working tree"
(cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build -trimpath -buildvcs=false -buildmode=c-shared -o "$work/plugin.wasm" .)

echo "phase2: packing an unsigned development package"
"$pursae" plugin pack -dir "$root" -wasm "$work/plugin.wasm" -out "$work/pursae-web-app-dev.zip" >&2

echo "phase2: starting a disposable fixture"
fixture=$(PURSAE_DEV_UNSIGNED=1 PACKAGE="$work/pursae-web-app-dev.zip" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"

echo "phase2: publishing a clean app with the standard fixture script"
python3 "$root/tests/live.py" >"$evidence/live-prerequisite.log" 2>&1 || {
  echo "phase2: tests/live.py failed; see $evidence/live-prerequisite.log" >&2
  exit 1
}
"$pursae" cache flush >/dev/null 2>&1 || true

[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || {
  echo "phase2: set AXE_SOURCE to an axe-core browser bundle (tests/release/axe.mjs uses the same variable)" >&2
  exit 1
}
export AXE_SOURCE

export EVIDENCE_DIR="$evidence"
EVIDENCE_NOTE="Phase 2 install-experience designer (unsigned working-tree build)" \
  bash "$root/scripts/run-evidence.sh" studio-designer-browser \
  node "$root/tests/studio-designer-browser.mjs"
