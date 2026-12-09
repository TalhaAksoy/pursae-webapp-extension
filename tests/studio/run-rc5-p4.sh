#!/usr/bin/env bash
# RC.5 phase 4 evidence: build the working tree, pack it UNSIGNED, install it into
# a disposable fixture of the requested Pursae version and run
#   tests/rc5-screenshots-browser.mjs  (gallery, capture, focused editor)
#   tests/studio-screenshot-browser.mjs (ported rc.4 designer harness)
#
#   PURSAE=.tools/bin/pursae-0.6.9 bash tests/studio/run-rc5-p4.sh
#   PURSAE=.tools/bin/pursae      bash tests/studio/run-rc5-p4.sh   # 0.6.6
#
# Required: GO, PG_BIN, AXE_SOURCE. Optional: PURSAE, PWA_PORT, PWA_PGPORT,
# PWA_VERSION_LABEL, EVIDENCE_DIR, PLAYWRIGHT_MODULE, PWA_CHROMIUM.
# The harness publishes the app and creates its own screenshots, so every run
# needs a fresh fixture. Nothing here signs, tags or publishes to dist/release.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
PURSAE=${PURSAE:-$root/.tools/bin/pursae-0.6.9}
pursae=$PURSAE
export PURSAE
[ -x "$PURSAE" ] || { echo "rc5-p4: $PURSAE is missing" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || { echo "rc5-p4: set AXE_SOURCE to axe.min.js" >&2; exit 1; }
version_label=${PWA_VERSION_LABEL:-}
if [ -z "$version_label" ]; then
  version_label=$(basename "$PURSAE" | sed -e 's/^pursae-//' -e 's/^pursae$/runtime/')
fi
evidence=${EVIDENCE_DIR:-$root/.build/rc5-p4/screens}
mkdir -p "$evidence"

work=$(mktemp -d "$root/.build/rc5-p4-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package rc5-p4 "$work"

echo "rc5-p4: starting a disposable $version_label fixture"
fixture=$(PWA_PORT="${PWA_PORT:-19222}" PWA_PGPORT="${PWA_PGPORT:-57222}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"
"$PURSAE" cache flush >/dev/null 2>&1 || true

export EVIDENCE_DIR="$evidence" PWA_VERSION_LABEL="$version_label" PURSAE

EVIDENCE_NOTE="RC.5 phase 4 Screenshots destination ($version_label)" \
  bash "$root/scripts/run-evidence.sh" rc5-screenshots-browser \
  node "$root/tests/rc5-screenshots-browser.mjs"

# The ported rc.4 designer harness reuses the fixture and resets the draft
# screenshots itself; it needs the app published, which the previous run left.
EVIDENCE_NOTE="Ported screenshot designer harness ($version_label)" \
  bash "$root/scripts/run-evidence.sh" studio-screenshot-browser \
  node "$root/tests/studio-screenshot-browser.mjs"

for name in rc5-screenshots-browser studio-screenshot-browser; do
  for suffix in log result.json; do
    [ -f "$evidence/$name.$suffix" ] && cp "$evidence/$name.$suffix" "$evidence/$version_label/"
  done
done
