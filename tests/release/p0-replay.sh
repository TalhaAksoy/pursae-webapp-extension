#!/usr/bin/env bash
# RC.5 §18 A/B live replay: the P0 publication-consistency fixes on a real
# disposable fixture, driven through the admin UI and the CLI option writes.
#
#   (a) publish with every Studio module on → store a foreign core_rev → the admin
#       says "Publication incomplete — Retry", no public Studio surface renders,
#       clicking Retry restores every surface;
#   (b) a withdrawal whose Studio write did not happen → no public Studio surface,
#       the admin offers the cleanup retry, the retry clears the orphaned copy;
#   (c) the same suppression while Pursae's page cache holds the public page →
#       the in-page "Purge page cache" control is measured (and, when it cannot
#       purge, the documented manual purge is), so the phase-3 doubt is settled by
#       observation instead of by assumption.
#
# Run through scripts/run-evidence.sh (name: p0-replay) so the log and the sidecar
# are the evidence; the screenshots land in EVIDENCE_DIR.
#
# Package selection is the same as every other Studio harness: PACKAGE +
# PUBLIC_KEY (signed) or PACKAGE + PURSAE_DEV_UNSIGNED=1 (unsigned dry run).
# Required: GO, PG_BIN. Optional: PURSAE, PWA_CHROMIUM, PLAYWRIGHT_MODULE,
# PWA_PORT, PWA_PGPORT, PWA_VERSION_LABEL.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
GO=${GO:?pass GO=/path/to/go}
PG_BIN=${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}
pursae=${PURSAE:-$root/.tools/bin/pursae}
[ -x "$pursae" ] || { echo "p0-replay: $pursae is missing; run 'make bootstrap'" >&2; exit 1; }
export GO PG_BIN PURSAE="$pursae"
# Every fixture of this harness lives under the repository's own scratch area:
# /tmp is a small tmpfs on the evidence machine.
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

work=$(mktemp -d "$root/.build/p0-replay-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

source "$root/tests/studio/fixture-package.sh"
prepare_package p0-replay "$work"

echo "p0-replay: starting a disposable fixture"
fixture=$(PWA_PORT="${PWA_PORT:-18928}" PWA_PGPORT="${PWA_PGPORT:-56928}" bash "$root/tests/release/fixture.sh" start)
# shellcheck disable=SC1091
source "$fixture/env"
export PWA_FIXTURE_DIR="$fixture"
export PWA_TEST_IMAGES="$fixture"

echo "p0-replay: replaying the P0 fixes"
EVIDENCE_DIR="${EVIDENCE_DIR:-$root/.build/p0-replay}" \
  PWA_VERSION_LABEL="${PWA_VERSION_LABEL:-$("$pursae" plugin get pursae-web-app | awk -F'|' '/\| version /{gsub(/ /,"",$3); print $3}')}" \
  node "$root/tests/release/p0-replay.mjs"
