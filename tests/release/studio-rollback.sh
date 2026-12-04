#!/usr/bin/env bash
# Rollback rc.3 -> rc.2 -> rc.3 with real signed packages, recording what each
# side sees. Run through scripts/run-evidence.sh so the log is the evidence.
#
#   RC3_PACKAGE / PACKAGE   the rc.3 candidate
#   RC2_PACKAGE             release/rc.2/pursae-web-app-0.1.0-rc.2.zip
#   PUBLIC_KEY              the (same) test key both packages are signed with
#   WORK, PWA_PORT, PWA_PGPORT, GO, PG_BIN, PURSAE
#
# Steps: publish an all-on rc.3 site (scenario A through the real admin UI) ->
# capture -> force-rollback to rc.2 -> capture -> compare -> re-upgrade to rc.3 ->
# capture -> compare. rc.2 is never modified; the candidate package is only read.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?}" "${PG_BIN:?}" "${PURSAE:?}" "${PACKAGE:?}" "${PUBLIC_KEY:?}" "${RC2_PACKAGE:?}"
export GO PG_BIN PURSAE
work=${WORK:-$(mktemp -d "$root/.build/studio-rollback-XXXXXX")}
mkdir -p "$work"
port=${PWA_PORT:-18924}
pgport=${PWA_PGPORT:-56924}
RC3_PACKAGE=$(realpath "$PACKAGE")
RC2_PACKAGE=$(realpath "$RC2_PACKAGE")
PUBLIC_KEY=$(realpath "$PUBLIC_KEY")

fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "== start the rc.3 candidate fixture =="
PACKAGE="$RC3_PACKAGE" PUBLIC_KEY="$PUBLIC_KEY" \
  fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
    echo "studio-rollback: the rc.3 fixture did not start" >&2; exit 1; }
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"
"$PURSAE" plugin get pursae-web-app

echo "== publish an all-on rc.3 site through the real admin UI (scenario A) =="
mkdir -p "$work/setup-evidence"
SCENARIO=A EVIDENCE_DIR="$work/setup-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$root/tests/release/studio_scenarios.mjs" | tee "$work/setup.log"
tail -1 "$work/setup.log" | grep -q '"failed":0' || {
  echo "studio-rollback: the all-on setup did not finish; see the log above" >&2; exit 1; }
"$PURSAE" cache flush

echo "== capture rc.3 (before rollback) =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-rc3-before.json"

echo "== force-rollback to rc.2 (older version, same test key) =="
FIXTURE="$fixture" RC_TARGET="$RC2_PACKAGE" FORCE=1 \
  bash "$root/scripts/swap-package.sh"

echo "== capture rc.2 (after rollback) =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-rc2.json"
echo "== compare rc.3 -> rc.2 =="
python3 "$root/tests/release/upgrade_rollback.py" compare-studio "$work/state-rc3-before.json" "$work/state-rc2.json" --mode rollback

echo "== re-upgrade to rc.3 (newer version, same signer) =="
FIXTURE="$fixture" RC_TARGET="$RC3_PACKAGE" \
  bash "$root/scripts/swap-package.sh"

echo "== capture rc.3 (after re-upgrade) =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-rc3-after.json"
echo "== compare rc.3 before -> rc.3 after =="
python3 "$root/tests/release/upgrade_rollback.py" compare-studio "$work/state-rc3-before.json" "$work/state-rc3-after.json" --mode reupgrade

echo "== observed rc.2 rendering of the rc.3 shortcodes =="
python3 - "$work/state-rc2.json" <<'PY'
import json, sys
state = json.load(open(sys.argv[1]))
for page, data in state['pages'].items():
    raw = [name for name, on in data['markers'].items() if on and name.startswith('raw_')]
    print('%s: status %s, raw rc.3 shortcode text: %s' % (page, data['status'], raw or 'none'))
PY
echo "studio-rollback: complete"
