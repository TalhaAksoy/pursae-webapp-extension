#!/usr/bin/env bash
# Roll the candidate back to an older release and forward again, with an all-on
# Studio publication on the site. Version-generic: both packages are parameters.
#
#   PACKAGE=<candidate zip> OLD_PACKAGE=<older zip> PUBLIC_KEY=<pub> ...
#     bash tests/release/studio-rollback.sh
#
# Flow (Pursae's documented deactivate -> replace -> reactivate procedure, see
# scripts/swap-package.sh):
#   1. fixture with the candidate, all-on Studio published through the candidate's
#      own scenario harness;
#   2. capture -> roll back to OLD_PACKAGE (--force: older version) -> capture;
#      compare with the `capable` mode (both releases render the Studio surfaces,
#      so the claim is "the same surfaces are public", not "the same bytes");
#   3. R-a: a CORE-ONLY publish through the old release, which is a build that
#      does not know the Studio binding (`core_rev`), then reinstall the candidate
#      and check whether every Studio surface is still public. If the old release
#      kept a binding that no longer matches, the candidate hides every surface and
#      offers the retry; that is recorded and the retry is exercised;
#   4. forward again to the candidate -> capture -> compare with `reupgrade`.
#
# Recorded through scripts/run-evidence.sh by scripts/run-rc5-evidence.sh.
# Required: GO, PG_BIN, PACKAGE, OLD_PACKAGE and PUBLIC_KEY (signed) or
# PURSAE_DEV_UNSIGNED=1 (unsigned dry run). Optional: OLD_TAG for the old harness.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?}" "${PG_BIN:?}" "${PURSAE:?}" "${PACKAGE:?}" "${OLD_PACKAGE:?}"
export GO PG_BIN PURSAE
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

work=${WORK:-$(mktemp -d "$root/.build/studio-rollback-XXXXXX")}
mkdir -p "$work"
port=${PWA_PORT:-18924}
pgport=${PWA_PGPORT:-56924}
OLD_TAG=${OLD_TAG:-v0.1.0-rc.4}
CANDIDATE=$(realpath "$PACKAGE")
OLD_PACKAGE=$(realpath "$OLD_PACKAGE")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT
[ -f "$CANDIDATE" ] || { echo "rollback: PACKAGE=$CANDIDATE does not exist" >&2; exit 1; }
[ -f "$OLD_PACKAGE" ] || { echo "rollback: OLD_PACKAGE=$OLD_PACKAGE does not exist" >&2; exit 1; }

# The candidate's own harness publishes the all-on state on the candidate.
harness="$root/tests/release/studio_scenarios.mjs"

echo "== 1. start the candidate fixture and publish an all-on site =="
PACKAGE="$CANDIDATE" fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
  echo "rollback: the candidate fixture did not start" >&2; exit 1; }
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"
candidate_version=$("$PURSAE" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')
echo "rollback: candidate active: $candidate_version"
mkdir -p "$work/setup-evidence"
SCENARIO=A EVIDENCE_DIR="$work/setup-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$harness" | tee "$work/setup.log"
tail -1 "$work/setup.log" | grep -q '"failed":0' || {
  echo "rollback: the all-on setup on the candidate did not finish; see the log above" >&2; exit 1; }
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-candidate-before.json"

echo "== 2. roll back to $OLD_TAG (older version, same signer) =="
FIXTURE="$fixture" RC_TARGET="$OLD_PACKAGE" FORCE=1 PUBLIC_KEY="${PUBLIC_KEY:-}" \
  PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" bash "$root/scripts/swap-package.sh"
old_version=$("$PURSAE" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')
echo "rollback: observed version after the rollback: $old_version"
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-old-rollback.json"
python3 "$root/tests/release/upgrade_rollback.py" compare-studio \
  "$work/state-candidate-before.json" "$work/state-old-rollback.json" --mode capable

echo "== 3. R-a: a core-only publish through the old release, then forward again =="
python3 "$root/tests/release/upgrade_rollback.py" core-publish 'Core only after rollback'
python3 - "$PURSAE" <<'PY'
import json, subprocess, sys
pursae = sys.argv[1]
raw = subprocess.run([pursae, 'option', 'get', 'wasm:pursae-web-app:plugin_pursae_web_app_studio'],
                     capture_output=True, text=True)
if raw.returncode != 0:
    print(json.dumps({'studio_option': 'absent'}))
    raise SystemExit(0)
value = json.loads(raw.stdout.strip())
print(json.dumps({
    'studio_option_present': True,
    'core_rev_after_old_publish': (value.get('core_rev') or '')[:16],
    'core_rev_kept': bool(value.get('core_rev')),
    'live_present': bool(value.get('live')),
}))
PY
"$PURSAE" cache flush >/dev/null 2>&1 || true
FIXTURE="$fixture" RC_TARGET="$CANDIDATE" PUBLIC_KEY="${PUBLIC_KEY:-}" \
  PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" bash "$root/scripts/swap-package.sh"
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-candidate-after.json"

echo "== 3b. is every Studio surface still public after the forward install? =="
python3 - "$work/state-candidate-after.json" "$work/state-candidate-before.json" <<'PY'
import json, sys
after = json.load(open(sys.argv[1]))
before = json.load(open(sys.argv[2]))
surfaces = ('studio_island', 'landing_markup', 'qr_markup', 'banner_markup')
result = {'pages': {}, 'hidden_after_forward_install': [], 'verdict': ''}
for page, data in after['pages'].items():
    on = [name for name in surfaces if data['markers'].get(name)]
    result['pages'][page] = {'status': data['status'], 'surfaces': on}
    expected = [name for name in surfaces if before['pages'].get(page, {}).get('markers', {}).get(name)]
    missing = [name for name in expected if name not in on]
    if missing:
        result['hidden_after_forward_install'].append({'page': page, 'missing': missing})
result['verdict'] = ('surfaces_visible: the old release kept a binding that still matches, or stored '
                     'none at all, so nothing had to be repaired') if not result['hidden_after_forward_install'] else \
                    ('surfaces_hidden: the binding the old release left behind no longer matches the core '
                     'publication, so the candidate suppresses every Studio surface until the admin retries')
print(json.dumps(result, indent=1))
open(sys.argv[1] + '.rubinding.json', 'w').write(json.dumps(result, indent=1) + '\n')
PY
RUB="$work/state-candidate-after.json.rubinding.json"
if grep -q 'surfaces_hidden' "$RUB"; then
  echo "== 3c. the admin reports the incomplete publication and the retry repairs it =="
  PWA_TEST_URL="$PWA_TEST_URL" PWA_TEST_USER="$PWA_TEST_USER" PWA_TEST_PASSWORD="$PWA_TEST_PASSWORD" \
    node "$root/tests/release/binding-retry.mjs"
else
  echo "== 3c. no repair needed; the surfaces are public =="
  PWA_TEST_URL="$PWA_TEST_URL" PWA_TEST_USER="$PWA_TEST_USER" PWA_TEST_PASSWORD="$PWA_TEST_PASSWORD" \
    PWA_SKIP_RETRY=1 node "$root/tests/release/binding-retry.mjs"
fi
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-candidate-repaired.json"

echo "== 4. the round trip preserved the publication and every surface =="
# The final state is NOT expected to be byte-identical to the state before the
# round trip: the R-a step deliberately published a changed core configuration
# through the old release (that is what a rollback with an edit does), and the
# retry rewrote the Studio live copy from the draft. What must hold is the
# publication contract: the same surfaces are public, the core publication is
# valid, and the Studio live copy belongs to it again.
python3 - "$work/state-candidate-before.json" "$work/state-candidate-repaired.json" <<'PYCHECK'
import json, sys
before = json.load(open(sys.argv[1]))
after = json.load(open(sys.argv[2]))
differences = 0

def report(label, same, detail=''):
    global differences
    if not same:
        differences += 1
    print('%s %s%s' % ('SAME' if same else 'DIFF', label, (' - ' + detail) if detail else ''))

report('locked identity', before['core_state']['identity'] == after['core_state']['identity'])
report('Studio live copy present after the round trip', bool(after['studio_option'].get('present')))
report('public manifest still served', after['manifest']['status'] == 200)
for page in before['pages']:
    a = before['pages'][page]['markers']
    b = after['pages'][page]['markers']
    report('%s: the same surfaces are public' % page, a == b,
           'before=%s after=%s' % ([n for n, on in a.items() if on], [n for n, on in b.items() if on]))
print(json.dumps({'mode': 'round-trip', 'comparison': 'identical' if differences == 0 else 'different',
                  'differences': differences}))
raise SystemExit(0 if differences == 0 else 1)
PYCHECK

echo "rollback: $candidate_version -> $old_version -> $candidate_version evidence complete"
