#!/usr/bin/env bash
# RC.5 phase 2 shell evidence: build the working tree, pack it UNSIGNED, install
# it into a disposable fixture of the requested Pursae version and run
# tests/rc5-shell-browser.mjs (screenshots + log under EVIDENCE_DIR).
#
#   PURSAE=.tools/bin/pursae-0.6.9 bash tests/studio/run-rc5-shell.sh
#   PURSAE=.tools/bin/pursae      bash tests/studio/run-rc5-shell.sh   # 0.6.6
#
# Required: GO, PG_BIN, AXE_SOURCE. Optional: PURSAE, PWA_PORT, PWA_PGPORT,
# PWA_VERSION_LABEL, EVIDENCE_DIR, PLAYWRIGHT_MODULE, PWA_CHROMIUM.
# The harness starts from a first-run site, so every run needs a fresh fixture.
# Nothing here signs, tags or publishes anything to dist/ or release/.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
PURSAE=${PURSAE:-$root/.tools/bin/pursae-0.6.9}
pursae=$PURSAE
export PURSAE
[ -x "$PURSAE" ] || { echo "rc5-shell: $PURSAE is missing" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || { echo "rc5-shell: set AXE_SOURCE to axe.min.js" >&2; exit 1; }
version_label=${PWA_VERSION_LABEL:-}
if [ -z "$version_label" ]; then
  # The CLI has no --version flag; name the evidence after the binary under test.
  version_label=$(basename "$PURSAE" | sed -e 's/^pursae-//' -e 's/^pursae$/runtime/')
fi
evidence=${EVIDENCE_DIR:-$root/.build/rc5-p2/screens}
mkdir -p "$evidence"

work=$(mktemp -d "$root/.build/rc5-shell-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package rc5-shell "$work"

echo "rc5-shell: starting a disposable $version_label fixture"
fixture=$(PWA_PORT="${PWA_PORT:-19121}" PWA_PGPORT="${PWA_PGPORT:-57121}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"
"$PURSAE" cache flush >/dev/null 2>&1 || true

export EVIDENCE_DIR="$evidence" PWA_VERSION_LABEL="$version_label" PURSAE
EVIDENCE_NOTE="RC.5 phase 2 shell evidence ($version_label)" \
  bash "$root/scripts/run-evidence.sh" rc5-shell-browser \
  node "$root/tests/rc5-shell-browser.mjs"
