#!/usr/bin/env bash
# RC.5 phase 3 evidence: build the working tree, pack it UNSIGNED, install it into
# a disposable fixture of the requested Pursae version and run
#   tests/rc5-shell-browser.mjs        (phase 2 shell + R1-R6 structure)
#   tests/rc5-installation-browser.mjs (merged Installation + Site Preview)
# against that one fixture (the shell harness leaves a published app behind, which
# the installation harness reuses).
#
#   PURSAE=.tools/bin/pursae-0.6.9 bash tests/studio/run-rc5-p3.sh
#   PURSAE=.tools/bin/pursae      bash tests/studio/run-rc5-p3.sh   # 0.6.6
#
# Required: GO, PG_BIN, AXE_SOURCE. Optional: PURSAE, PWA_PORT, PWA_PGPORT,
# PWA_VERSION_LABEL, EVIDENCE_DIR, PLAYWRIGHT_MODULE, PWA_CHROMIUM.
# Nothing here signs, tags or publishes anything to dist/ or release/.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
PURSAE=${PURSAE:-$root/.tools/bin/pursae-0.6.9}
pursae=$PURSAE
export PURSAE
[ -x "$PURSAE" ] || { echo "rc5-p3: $PURSAE is missing" >&2; exit 1; }
[ -n "${AXE_SOURCE:-}" ] && [ -f "$AXE_SOURCE" ] || { echo "rc5-p3: set AXE_SOURCE to axe.min.js" >&2; exit 1; }
version_label=${PWA_VERSION_LABEL:-}
if [ -z "$version_label" ]; then
  # The CLI has no --version flag; name the evidence after the binary under test.
  version_label=$(basename "$PURSAE" | sed -e 's/^pursae-//' -e 's/^pursae$/runtime/')
fi
evidence=${EVIDENCE_DIR:-$root/.build/rc5-p3/screens}
mkdir -p "$evidence"

work=$(mktemp -d "$root/.build/rc5-p3-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package rc5-p3 "$work"

echo "rc5-p3: starting a disposable $version_label fixture"
fixture=$(PWA_PORT="${PWA_PORT:-19221}" PWA_PGPORT="${PWA_PGPORT:-57221}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"
"$PURSAE" cache flush >/dev/null 2>&1 || true

export EVIDENCE_DIR="$evidence" PWA_VERSION_LABEL="$version_label" PURSAE

EVIDENCE_NOTE="RC.5 phase 3 shell evidence ($version_label)" \
  bash "$root/scripts/run-evidence.sh" rc5-shell-browser \
  node "$root/tests/rc5-shell-browser.mjs"

# The installation harness starts from the published app the shell harness left
# behind; it publishes by itself when it runs alone.
EVIDENCE_NOTE="RC.5 phase 3 Installation + Site Preview evidence ($version_label)" \
  bash "$root/scripts/run-evidence.sh" rc5-installation-browser \
  node "$root/tests/rc5-installation-browser.mjs"

# Keep one copy of both logs next to the screenshots of the runtime they belong
# to: the top-level logs are overwritten by the next run of the other version.
for name in rc5-shell-browser rc5-installation-browser; do
  for suffix in log result.json; do
    [ -f "$evidence/$name.$suffix" ] && cp "$evidence/$name.$suffix" "$evidence/$version_label/"
  done
done
