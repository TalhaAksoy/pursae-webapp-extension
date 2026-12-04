#!/usr/bin/env bash
# Run one release harness and store machine-readable evidence.
#
#   scripts/run-evidence.sh <name> <command...>
#
# Writes docs/release/<candidate>/evidence/<name>.log (stdout+stderr, credentials
# scrubbed) and <name>.result.json (exact command, UTC start/end, observed exit
# code). scripts/report_tests.py parses the log for the pass/fail counts and the
# sidecar for the command and exit code, so no count is ever typed by hand.
#
# Scrubbing: the values of PWA_TEST_PASSWORD and PURSAE_SECRET, any Cookie /
# Set-Cookie header, and any `password=` or `pwd=` form field are replaced by
# [redacted]. The fixture `env` file is never read or copied here.
#
# Env: EVIDENCE_DIR (default docs/release/<candidate>/evidence, derived from the
#      version in plugin.json so a new candidate never edits a recorded one),
#      EVIDENCE_NOTE (free text)
set -uo pipefail

name=${1:?usage: run-evidence.sh <name> <command...>}
shift
[ "$#" -gt 0 ] || { echo 'run-evidence.sh: no command given' >&2; exit 2; }

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dir=${EVIDENCE_DIR:-}
if [ -z "$dir" ]; then
  release=$(python3 "$root/scripts/release_paths.py" --root "$root") || {
    echo 'run-evidence.sh: could not derive the release directory from plugin.json' >&2; exit 2; }
  dir="$root/$release/evidence"
fi
mkdir -p "$dir"
log="$dir/$name.log"
sidecar="$dir/$name.result.json"
raw=$(mktemp "${TMPDIR:-/tmp}/evidence-XXXXXX")

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
export EVIDENCE_COMMAND="$*"
"$@" >"$raw" 2>&1
status=$?
finished=$(date -u +%Y-%m-%dT%H:%M:%SZ)

python3 - "$raw" "$log" <<'PY'
import os, re, sys
raw, out = sys.argv[1], sys.argv[2]
text = open(raw, 'r', errors='replace').read()
secrets = [v for v in (os.environ.get('PWA_TEST_PASSWORD'), os.environ.get('PURSAE_SECRET')) if v and len(v) >= 6]
for value in secrets:
    text = text.replace(value, '[redacted]')
text = re.sub(r'(?im)^(\s*(?:set-)?cookie\s*:\s*).*$', r'\1[redacted]', text)
text = re.sub(r'(?i)\b((?:password|passwd|pwd|_wpnonce)=)[^&\s"\']+', r'\1[redacted]', text)
text = re.sub(r'(?i)("(?:password|pwd|_wpnonce)"\s*:\s*)"[^"]*"', r'\1"[redacted]"', text)
open(out, 'w').write(text)
PY
rm -f "$raw"

python3 - "$sidecar" "$name" "$started" "$finished" "$status" "$log" "$root" <<'PY'
import json, os, sys
sidecar, name, started, finished, status, log, root = sys.argv[1:8]
data = {
    'name': name,
    'command': os.environ.get('EVIDENCE_COMMAND', ''),
    'started_utc': started,
    'finished_utc': finished,
    'exit': int(status),
    'log': os.path.basename(log),
    'note': os.environ.get('EVIDENCE_NOTE', ''),
    'scrubbed': ['password/secret values', 'Cookie and Set-Cookie headers', 'password/pwd/_wpnonce form fields'],
}
json.dump(data, open(sidecar, 'w'), indent=2)
open(sidecar, 'a').write('\n')
PY

printf 'run-evidence: %s exit=%s log=%s\n' "$name" "$status" "${log#"$root"/}"
exit "$status"
