#!/usr/bin/env bash
# Scenario B: an existing rc.2 site upgrades to the rc.3 candidate.
#
# The whole flow runs inside the evidence wrapper
# (scripts/run-evidence.sh scenario-B ...), so its log and sidecar are the
# evidence. It needs TWO signed packages, because rc.2 must be installed from the
# frozen artifact:
#
#   RC2_PACKAGE  release/rc.2/pursae-web-app-0.1.0-rc.2.zip (read-only input)
#   PACKAGE      the candidate being tested
#   PUBLIC_KEY   the public key both packages are signed with (same test key);
#                not needed in the unsigned dry run (PURSAE_DEV_UNSIGNED=1, where
#                the fixture installs both packages through its explicit dev
#                switches — development evidence only, never release evidence)
#
# Env: GO, PG_BIN, PURSAE, WORK (scratch dir), PWA_PORT, PWA_PGPORT,
#      PURSAE_DEV_UNSIGNED.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?}" "${PG_BIN:?}" "${PURSAE:?}" "${PACKAGE:?}" "${RC2_PACKAGE:?}"
if [ -z "${PURSAE_DEV_UNSIGNED:-}" ]; then
  : "${PUBLIC_KEY:?set PUBLIC_KEY, or PURSAE_DEV_UNSIGNED=1 for the unsigned dry run}"
fi
work=${WORK:-$(mktemp -d "$root/.build/scenario-b-XXXXXX")}
mkdir -p "$work"
port=${PWA_PORT:-18922}
pgport=${PWA_PGPORT:-56922}
export GO PG_BIN PURSAE

[ -f "$PACKAGE" ] || { echo "scenario B: PACKAGE=$PACKAGE does not exist" >&2; exit 1; }
[ -f "$RC2_PACKAGE" ] || { echo "scenario B: RC2_PACKAGE=$RC2_PACKAGE does not exist" >&2; exit 1; }
if [ -n "${PUBLIC_KEY:-}" ]; then
  [ -f "$PUBLIC_KEY" ] || { echo "scenario B: PUBLIC_KEY=$PUBLIC_KEY does not exist" >&2; exit 1; }
fi

fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "== rc.2 baseline =="
RC3_PACKAGE=$(realpath "$PACKAGE")
export PACKAGE=$(realpath "$RC2_PACKAGE")
if [ -n "${PUBLIC_KEY:-}" ]; then export PUBLIC_KEY=$(realpath "$PUBLIC_KEY"); fi
fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
  echo "scenario B: the rc.2 fixture did not start" >&2; exit 1; }
# shellcheck disable=SC1091
source "$fixture/env"

"$PURSAE" plugin get pursae-web-app
echo "== publish the rc.2 core app =="
python3 "$root/tests/live.py"
"$PURSAE" cache flush
python3 "$root/tests/release/studio_scenario_b.py" create-page plain-page '<p>Plain page content.</p>' 'Plain page'
echo "== leave a differing draft on rc.2 =="
python3 "$root/tests/release/studio_scenario_b.py" save-draft 'Draft saved on rc.2'
"$PURSAE" cache flush
echo "== capture rc.2 =="
python3 "$root/tests/release/studio_scenario_b.py" capture "$work/before.json" /

echo "== does a plain install replace an active rc.2, or does it need --force? =="
set +e
install_out=$("$PURSAE" plugin install "$RC3_PACKAGE" 2>&1)
install_status=$?
set -e
printf '%s\n' "$install_out"
echo "install exit=$install_status"
force_required=no
if [ "$install_status" -ne 0 ]; then
  force_required=yes
  echo "scenario B: a plain install was refused, so --force is required for rc.2 -> rc.3"
  "$PURSAE" plugin install --force "$RC3_PACKAGE"
else
  echo "scenario B: a plain install replaced rc.2 without --force"
fi

echo "== restart the server so the new package is loaded, then flush the page cache =="
bash "$root/tests/release/fixture.sh" restart "$fixture" >/dev/null
"$PURSAE" cache flush
"$PURSAE" plugin get pursae-web-app

echo "== capture rc.3 =="
python3 "$root/tests/release/studio_scenario_b.py" capture "$work/after.json" /
echo "== compare =="
python3 "$root/tests/release/studio_scenario_b.py" compare "$work/before.json" "$work/after.json" --mode upgrade

echo "== Studio defaults are all off on an upgraded rc.2 site =="
python3 - "$PWA_TEST_URL" <<'PY'
import json, sys, urllib.request
base = sys.argv[1].rstrip('/')
home = urllib.request.urlopen(base + '/').read().decode()
checks = {
    'no_studio_island': 'pwa-studio-data' not in home,
    'no_landing_style': 'landing.css' not in home,
    'no_qr_style': 'qr.css' not in home,
    'manifest_link_present': 'rel="manifest"' in home or "rel='manifest'" in home,
}
print(json.dumps(checks))
assert all(checks.values()), 'an upgraded rc.2 site did not start from all-off Studio defaults'
PY
echo "scenario B: upgrade evidence complete (force_required=$force_required)"
