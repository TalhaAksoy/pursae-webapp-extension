#!/usr/bin/env bash
# Public footprint re-measurement for one candidate, with rc.2 measured the same
# way for comparison. Uses the unmodified Phase 0 scripts
# (docs/studio/baseline/measure.py, http_timing.py) and reads served bytes over
# HTTP with Accept-Encoding: gzip.
#
#   tests/release/footprint-rc4.sh <rc.2 zip> <candidate zip>
#
# Variants: rc.2 (tests/live.py), candidate all off (tests/live.py), candidate all
# on (tests/live.py, then scenario A publishes every Studio module).
# Writes measure-<variant>.{json,txt}, http-timing-<variant>-{warm,cold}.txt and
# assets-<variant>.json into docs/studio/perf/.
#
# Requires GO, PG_BIN, PURSAE, PLAYWRIGHT_MODULE, PYTHON_PLAYWRIGHT (a python with
# playwright importable; a PYTHONPATH works too). Fixtures are disposable.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?pass GO=...}" "${PG_BIN:?pass PG_BIN=...}" "${PURSAE:?pass PURSAE=...}" \
  "${PLAYWRIGHT_MODULE:?pass PLAYWRIGHT_MODULE=...}"
rc2=$(realpath "${1:?usage: footprint-rc4.sh <rc.2 zip> <candidate zip>}")
candidate=$(realpath "${2:?usage: footprint-rc4.sh <rc.2 zip> <candidate zip>}")
py=${PYTHON_PLAYWRIGHT:-python3.14}
"$py" -c 'import playwright' 2>/dev/null || { echo "footprint: $py cannot import playwright (set PYTHON_PLAYWRIGHT/PYTHONPATH)" >&2; exit 1; }
export GO PG_BIN PURSAE
out="$root/docs/studio/perf"
mkdir -p "$out"
work=$(mktemp -d "$root/.build/footprint-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

asset_paths_alloff=(js/install.js css/install.css)
asset_paths_allon=(js/install.js css/install.css css/landing.css css/qr.css js/studio-public.js js/renderer.js css/studio.css js/promotion.js js/promotion-rules.js)

start_variant() {
  local port=$1 pgport=$2 package=$3 dir
  dir=$(PACKAGE="$package" PUBLIC_KEY="${PUBLIC_KEY:-}" PURSAE_DEV_UNSIGNED="${PURSAE_DEV_UNSIGNED:-}" \
    PWA_PORT="$port" PWA_PGPORT="$pgport" bash "$root/tests/release/fixture.sh" start) || return 1
  fixture=$dir
  # shellcheck disable=SC1091
  source "$fixture/env"
  export PWA_TEST_URL
}
stop_variant() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" >/dev/null 2>&1 || true
  fi
  fixture=
}

# write_assets <variant> <version> <json out> <served paths...>
# Every packaged asset gets raw/gzip9 (same keys as the rc.2/rc.3 files); the
# listed public paths also get the bytes the host actually served on `/`.
write_assets() {
  local variant=$1 version=$2 json=$3
  shift 3
  "$py" - "$out/$json" "$variant" "$version" "$PURSAE_SITE_URL" "$@" <<'PYASSETS'
import gzip, hashlib, json, os, pathlib, sys, urllib.request
out, variant, version, base, *paths = sys.argv[1:]
base = base.rstrip('/')
files = {}
for dirpath, _dirs, names in os.walk('assets'):
    for name in names:
        rel = pathlib.Path(dirpath, name).relative_to('assets').as_posix()
        raw = open(pathlib.Path(dirpath, name), 'rb').read()
        files[rel] = {'raw': len(raw), 'gzip9': len(gzip.compress(raw, 9))}
served = {}
for rel in paths:
    url = f"{base}/wp-content/plugins/pursae-web-app/assets/{rel}?ver={version}"
    req = urllib.request.Request(url, headers={'Accept-Encoding': 'gzip'})
    with urllib.request.urlopen(req) as response:
        body = response.read()
        encoding = response.headers.get('Content-Encoding', 'identity')
        decoded = gzip.decompress(body) if encoding == 'gzip' else body
        served[rel] = {
            'status': response.status,
            'bytes': len(body),
            'content_encoding': encoding,
            'sha256_decoded': hashlib.sha256(decoded).hexdigest(),
        }
        files.setdefault(rel, {})['served'] = served[rel]
json.dump({'variant': variant, 'plugin_version': version,
           'method': 'local gzip.compress(level=9); served = HTTP GET with Accept-Encoding: gzip',
           'assets': files}, open(out, 'w'), indent=2, sort_keys=True)
print(json.dumps({'asset_file': out, 'variant': variant,
                  'served': {k: (v['bytes'], v['content_encoding']) for k, v in served.items()}}))
PYASSETS
}

# ---------------------------------------------------------------- rc.2 ------
echo "footprint: rc.2"
start_variant 18891 56891 "$rc2"
python3 "$root/tests/live.py" >"$work/live-rc2.log" 2>&1
"$PURSAE" post create --porcelain --post_type=page --post_status=publish \
  --post_title=plain-page --post_name=plain-page --post_content='<p>Plain page.</p>' >/dev/null
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-rc2-refresh.json" 12 | tee "$out/measure-rc2-refresh.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc2-refresh-warm.txt"
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc2-refresh-cold.txt"
( cd "$work" && rm -rf assets && cp -r "$root/.build/assets-rc2/assets" . )
version_rc2=$(unzip -p "$rc2" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
( cd "$work" && write_assets "rc.2" "$version_rc2" assets-rc2-refresh.json "${asset_paths_alloff[@]}" )
stop_variant

# ------------------------------------------------- candidate, all off -------
echo "footprint: candidate all off"
start_variant 18892 56892 "$candidate"
python3 "$root/tests/live.py" >"$work/live-alloff.log" 2>&1
"$PURSAE" post create --porcelain --post_type=page --post_status=publish \
  --post_title=plain-page --post_name=plain-page --post_content='<p>Plain page.</p>' >/dev/null
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-rc4-alloff.json" 12 | tee "$out/measure-rc4-alloff.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc4-alloff-warm.txt"
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc4-alloff-cold.txt"
version=$(unzip -p "$candidate" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
( cd "$work" && rm -rf assets && cp -r "$root/.build/assets-rc4/assets" . )
( cd "$work" && write_assets "rc.4 all off" "$version" assets-rc4-alloff.json "${asset_paths_alloff[@]}" )
stop_variant

# ------------------------------------------------- candidate, all on --------
echo "footprint: candidate all on"
start_variant 18893 56893 "$candidate"
# Scenario A is the real first-run flow and publishes every module itself (it
# asserts that nothing is public before that publish, so live.py must not run).
# It puts the landing page on /app/ and the QR/banner on separate pages; the
# measured `/` then also carries all four shortcodes, which is the rc.3 all-on
# configuration (install + landing + QR + inline banner on one page).
SCENARIO=A EVIDENCE_DIR="$work/on-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$root/tests/release/studio_scenarios.mjs" >"$work/scenario-a.log" 2>&1 || {
    echo "footprint: the all-on scenario failed; see $work/scenario-a.log" >&2; tail -20 "$work/scenario-a.log" >&2; exit 1; }
"$PURSAE" post create --porcelain --post_type=page --post_status=publish \
  --post_title=plain-page --post_name=plain-page --post_content='<p>Plain page.</p>' >/dev/null
"$PURSAE" post update 1 --post_content='[pursae_web_app_install]
[pursae_web_app_landing]
[pursae_web_app_qr]
[pursae_web_app_banner]' >/dev/null
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-rc4-allon.json" 12 | tee "$out/measure-rc4-allon.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc4-allon-warm.txt" || true
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-rc4-allon-cold.txt" || true
( cd "$work" && rm -rf assets && cp -r "$root/.build/assets-rc4/assets" . )
( cd "$work" && write_assets "rc.4 all on" "$version" assets-rc4-allon.json "${asset_paths_allon[@]}" )
stop_variant

echo "footprint: wrote $out/{measure-rc2-refresh,measure-rc4-alloff,measure-rc4-allon}.*, http-timing-*, assets-rc2-refresh.json, assets-rc4-all{off,on}.json"
