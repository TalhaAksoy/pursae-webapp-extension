#!/usr/bin/env bash
# Upgrade an existing installation to the candidate, with every Studio module
# published on both sides. Version-generic: the package, the release tag that
# shipped the OLD harness and the fixture ports are parameters.
#
#   OLD_PACKAGE=<zip> OLD_TAG=v0.1.0-rc.4 PACKAGE=<zip> PUBLIC_KEY=<pub> ...
#     bash tests/release/studio-upgrade.sh
#
# Flow:
#   1. start a disposable fixture with OLD_PACKAGE and publish an all-on Studio
#      state through the OLD release's own harness (extracted from OLD_TAG, so the
#      old UI is driven by the harness that shipped with it — no guessed selectors);
#   2. capture the stored options and every public Studio page;
#   3. plain install of the candidate (a plain install is expected between
#      releases of the same signer; --force is recorded, never assumed);
#   4. restart + cache flush, capture again, compare with the `capable` mode
#      (same surfaces public, same core bytes, manifest unchanged);
#   5. run the RC.5 upgrade check: publish the complete RC.5 set on top of the
#      inherited data, including the S5 page-target QR code, and decode it.
#
# Recorded through scripts/run-evidence.sh by scripts/run-rc5-evidence.sh.
# Required: GO, PG_BIN, OLD_PACKAGE, PACKAGE, and PUBLIC_KEY (signed) or
# PURSAE_DEV_UNSIGNED=1 (unsigned dry run). Optional: OLD_TAG (default
# v0.1.0-rc.4), OLD_HARNESS (a scenario harness file to use instead of the tag).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?}" "${PG_BIN:?}" "${PURSAE:?}" "${PACKAGE:?}" "${OLD_PACKAGE:?}"
export GO PG_BIN PURSAE
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

work=${WORK:-$(mktemp -d "$root/.build/studio-upgrade-XXXXXX")}
mkdir -p "$work"
port=${PWA_PORT:-18926}
pgport=${PWA_PGPORT:-56926}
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

[ -f "$CANDIDATE" ] || { echo "upgrade: PACKAGE=$CANDIDATE does not exist" >&2; exit 1; }
[ -f "$OLD_PACKAGE" ] || { echo "upgrade: OLD_PACKAGE=$OLD_PACKAGE does not exist" >&2; exit 1; }

# The OLD release's own scenario harness. It is read out of the repository's
# history, never edited: only its repository root is pinned to this checkout so it
# can read plugin.json, exactly as it did when that release ran.
harness=${OLD_HARNESS:-}
if [ -z "$harness" ]; then
  harness="$work/studio_scenarios_old.mjs"
  git -C "$root" show "$OLD_TAG:tests/release/studio_scenarios.mjs" >"$harness" || {
    echo "upgrade: cannot read tests/release/studio_scenarios.mjs at $OLD_TAG" >&2; exit 1; }
  python3 - "$harness" "$root" <<'PY'
import pathlib, re, sys
path, root = pathlib.Path(sys.argv[1]), sys.argv[2]
text = path.read_text()
text, count = re.subn(r"^const root = path\.resolve\(path\.dirname\(fileURLToPath\(import\.meta\.url\)\), '\.\./\.\.'\);$",
                      "const root = %r;" % root, text, count=1, flags=re.M)
if count != 1:
    raise SystemExit('upgrade: the old harness root line changed; refusing to patch it')
path.write_text(text)
PY
  echo "upgrade: using the $OLD_TAG scenario harness ($(wc -l <"$harness") lines)"
fi

echo "== 1. start the fixture with OLD_PACKAGE and publish an all-on site =="
PACKAGE="$OLD_PACKAGE" fixture=$(PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || {
  echo "upgrade: the old-package fixture did not start" >&2; exit 1; }
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"
"$PURSAE" plugin get pursae-web-app
old_version=$("$PURSAE" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')
echo "upgrade: old package active: $old_version"
mkdir -p "$work/setup-evidence"
SCENARIO=A EVIDENCE_DIR="$work/setup-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$harness" | tee "$work/setup.log"
tail -1 "$work/setup.log" | grep -q '"failed":0' || {
  echo "upgrade: the all-on setup on the old package did not finish; see the log above" >&2; exit 1; }
"$PURSAE" cache flush >/dev/null 2>&1 || true

echo "== 2. capture the old publication =="
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-old.json"

echo "== 3. plain install of the candidate over the old release =="
set +e
install_out=$("$PURSAE" plugin install "$CANDIDATE" 2>&1)
install_status=$?
set -e
printf '%s\n' "$install_out"
echo "install exit=$install_status"
if [ "$install_status" -ne 0 ]; then
  echo "upgrade: a plain install was refused; retrying with --force and recording it"
  "$PURSAE" plugin install --force "$CANDIDATE"
  force_required=yes
else
  force_required=no
fi

echo "== 4. restart, flush, capture and compare =="
bash "$root/tests/release/fixture.sh" restart "$fixture" >/dev/null
"$PURSAE" cache flush >/dev/null 2>&1 || true
new_version=$("$PURSAE" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')
echo "upgrade: observed version after the upgrade: $new_version (force_required=$force_required)"
python3 "$root/tests/release/upgrade_rollback.py" capture-studio "$work/state-new.json"
python3 "$root/tests/release/upgrade_rollback.py" compare-studio "$work/state-old.json" "$work/state-new.json" --mode capable

echo "== 5. publish the complete RC.5 set on top of the inherited data =="
PWA_VERSION_LABEL="${PWA_VERSION_LABEL:-$new_version}" \
  EVIDENCE_DIR="${EVIDENCE_DIR:-$work}" \
  node "$root/tests/release/rc5-upgrade-check.mjs"

echo "upgrade: $old_version -> $new_version evidence complete (force_required=$force_required)"
