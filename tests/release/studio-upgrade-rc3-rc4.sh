#!/usr/bin/env bash
# rc.3 -> rc.4 same-key upgrade with Studio data on the site, recording what each
# side sees. Run through scripts/run-evidence.sh so the log is the evidence.
#
#   RC3_PACKAGE  release/rc.3/pursae-web-app-0.1.0-rc.3.zip (read-only input)
#   PACKAGE      the rc.4 candidate
#   PUBLIC_KEY   the (same) disposable test key both packages are signed with
#   WORK, PWA_PORT, PWA_PGPORT, GO, PG_BIN, PURSAE
#
# Steps: publish an all-on rc.3 site through the real admin UI (scenario A) ->
# capture -> plain install of the rc.4 candidate (no --force expected: newer
# version, same signer) -> restart + cache flush -> capture -> compare. The rc.3
# package is never modified; the candidate is only read.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?}" "${PG_BIN:?}" "${PURSAE:?}" "${PACKAGE:?}" "${PUBLIC_KEY:?}" "${RC3_PACKAGE:?}"
export GO PG_BIN PURSAE
work=${WORK:-$(mktemp -d "$root/.build/studio-upgrade-rc3-rc4-XXXXXX")}
mkdir -p "$work"
port=${PWA_PORT:-18926}
pgport=${PWA_PGPORT:-56926}
CANDIDATE=$(realpath "$PACKAGE")
RC3_PACKAGE=$(realpath "$RC3_PACKAGE")
PUBLIC_KEY=$(realpath "$PUBLIC_KEY")
[ -f "$CANDIDATE" ] || { echo "upgrade: PACKAGE=$CANDIDATE does not exist" >&2; exit 1; }
[ -f "$RC3_PACKAGE" ] || { echo "upgrade: RC3_PACKAGE=$RC3_PACKAGE does not exist" >&2; exit 1; }

fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

echo "== start the rc.3 fixture =="
PACKAGE="$RC3_PACKAGE" PUBLIC_KEY="$PUBLIC_KEY" \
  fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
    echo "upgrade: the rc.3 fixture did not start" >&2; exit 1; }
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"
"$PURSAE" plugin get pursae-web-app

echo "== publish an all-on rc.3 site through the real admin UI (scenario A) =="
mkdir -p "$work/setup-evidence"
SCENARIO=A EVIDENCE_DIR="$work/setup-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$root/tests/release/studio_scenarios.mjs" | tee "$work/setup.log"
tail -1 "$work/setup.log" | grep -q '"failed":0' || {
  echo "upgrade: the all-on rc.3 setup did not finish; see the log above" >&2; exit 1; }
"$PURSAE" cache flush

echo "== capture rc.3 (before the upgrade) =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-rc3.json"

echo "== plain install of the rc.4 candidate (older version needs --force; this must not) =="
set +e
install_out=$("$PURSAE" plugin install "$CANDIDATE" 2>&1)
install_status=$?
set -e
printf '%s\n' "$install_out"
echo "install exit=$install_status"
[ "$install_status" -eq 0 ] || {
  echo "upgrade: a plain install of rc.4 over rc.3 was refused; the same-key upgrade path is broken" >&2
  exit 1; }

echo "== restart the server so rc.4 is loaded, then flush the page cache =="
bash "$root/tests/release/fixture.sh" restart "$fixture" >/dev/null
"$PURSAE" cache flush
"$PURSAE" plugin get pursae-web-app
version=$("$PURSAE" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')
echo "observed version after upgrade: $version"
[ "$version" = "0.1.0-rc.4" ] || { echo "upgrade: the active version is not rc.4" >&2; exit 1; }

echo "== capture rc.4 (after the upgrade) =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-rc4.json"
echo "== compare rc.3 -> rc.4 (Studio data must be preserved and the surfaces identical) =="
python3 "$root/tests/release/upgrade_rollback.py" compare-studio "$work/state-rc3.json" "$work/state-rc4.json" --mode reupgrade

echo "== the rc.4 shared rules module is only requested on a promotion page =="
python3 - "$PWA_TEST_URL" <<'PY'
import json, sys, urllib.request
base = sys.argv[1].rstrip('/')
def get(path):
    return urllib.request.urlopen(base + path).read().decode()
home = get('/')
app = get('/app/')
checks = {
    'home_has_studio_island': 'pwa-studio-data' in home,
    'home_installs_rc4_controller': 'install.js?ver=0.1.0-rc.4' in home,
    'home_does_not_preload_the_rules': 'promotion-rules.js' not in home,
    'landing_page_present': 'pwa-landing' in app,
}
print(json.dumps(checks))
assert all(checks.values()), 'the rc.4 public asset wiring is wrong'
PY
echo "upgrade: rc.3 -> rc.4 evidence complete"
