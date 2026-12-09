#!/usr/bin/env bash
# Public footprint and performance measurement for one candidate, with the SAME
# method as the rc.3/rc.4 measurements (docs/studio/perf/README.md): the Phase 0
# scripts (docs/studio/baseline/measure.py, http_timing.py) over HTTP, plus the
# exact served bytes of every public asset read back with Accept-Encoding: gzip.
#
#   tests/release/footprint.sh
#
# Version-generic: every file name is derived from a label, so a new candidate
# writes its own rc5 files and never overwrites a recorded measurement.
#
# Env: GO, PG_BIN, PURSAE, PACKAGE (candidate), REF_PACKAGE (the older package to
#      compare against, default the frozen rc.2 zip), PUBLIC_KEY or
#      PURSAE_DEV_UNSIGNED=1, LABEL (default: rc5-<plugin version>),
#      REF_LABEL (default: ref-<version of REF_PACKAGE>), OUTDIR (default
#      docs/studio/perf), PLAYWRIGHT_MODULE, PYTHON_PLAYWRIGHT (a python that can
#      `import playwright`; a PYTHONPATH works too), PWA_CHROMIUM.
#
# Writes into OUTDIR:
#   measure-<LABEL>-alloff.{json,txt}     12 cold-context browser runs of /
#   measure-<LABEL>-allon.{json,txt}      the same with every Studio module published
#   measure-<REF_LABEL>.{json,txt}        the same for the reference package
#   http-timing-<LABEL>-{alloff,allon}-{warm,cold}.txt
#   http-timing-<REF_LABEL>-{warm,cold}.txt
#   assets-<LABEL>-{alloff,allon}.json    packaged raw/gzip9 + served bytes
#   assets-<REF_LABEL>.json
#
# Nothing is typed: the README table is filled from these files.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?pass GO=...}" "${PG_BIN:?pass PG_BIN=...}" "${PURSAE:?pass PURSAE=...}" \
  "${PACKAGE:?pass PACKAGE=the candidate zip}"
export GO PG_BIN PURSAE
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"

candidate=$(realpath "$PACKAGE")
ref_package=$(realpath "${REF_PACKAGE:-$root/release/rc.2/pursae-web-app-0.1.0-rc.2.zip}")
[ -f "$ref_package" ] || { echo "footprint: REF_PACKAGE=$ref_package does not exist" >&2; exit 1; }
py=${PYTHON_PLAYWRIGHT:-python3}
"$py" -c 'import playwright' 2>/dev/null || { echo "footprint: $py cannot import playwright (set PYTHON_PLAYWRIGHT/PYTHONPATH)" >&2; exit 1; }
out=${OUTDIR:-$root/docs/studio/perf}
mkdir -p "$out"
out=$(cd "$out" && pwd)

version_candidate=$(unzip -p "$candidate" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
version_ref=$(unzip -p "$ref_package" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
label=${LABEL:-rc5-$version_candidate}
ref_label=${REF_LABEL:-ref-$version_ref}
echo "footprint: candidate $version_candidate -> $label; reference $version_ref -> $ref_label"

work=$(mktemp -d "$root/.build/footprint-XXXXXX")
fixture=
cleanup() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

# The public asset set of this plugin. Every file is measured raw and gzip9 from
# the package and, for the paths a public page really requests, as served bytes.
# install-help.js is included: it is lazily requested only when a visitor opens
# the manual install help, and it changed in RC.5 phase 6.
assets_alloff=(js/install.js css/install.css)
assets_allon=(js/install.js css/install.css js/install-help.js css/landing.css css/qr.css js/studio-public.js js/renderer.js css/studio.css js/promotion.js js/promotion-rules.js)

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
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  fixture=
}

# unpack_assets <package> <variant>: the packaged assets, extracted read-only, so
# the raw/gzip9 sizes belong to the package being measured.
unpack_assets() {
  local package=$1 variant=$2
  rm -rf "$work/assets-$variant"
  mkdir -p "$work/assets-$variant"
  unzip -q "$package" 'assets/*' -d "$work/assets-$variant"
}

# write_assets <variant label> <version> <assets dir> <json out> <served paths...>
write_assets() {
  local variant=$1 version=$2 dir=$3 json=$4
  shift 4
  ( cd "$dir" && "$py" - "$json" "$variant" "$version" "$PURSAE_SITE_URL" "$@" <<'PYASSETS'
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
  )
}

plain_page() {
  "$PURSAE" post create --porcelain --post_type=page --post_status=publish \
    --post_title=plain-page --post_name=plain-page --post_content='<p>Plain page.</p>' >/dev/null
}

# ------------------------------------------------------------- reference ----
echo "footprint: reference package $ref_label"
start_variant 18891 56891 "$ref_package"
python3 "$root/tests/live.py" >"$work/live-$ref_label.log" 2>&1
plain_page
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-$ref_label.json" 12 | tee "$out/measure-$ref_label.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$ref_label-warm.txt"
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$ref_label-cold.txt"
unpack_assets "$ref_package" "$ref_label"
write_assets "$ref_label" "$version_ref" "$work/assets-$ref_label" "$out/assets-$ref_label.json" "${assets_alloff[@]}"
stop_variant

# --------------------------------------------------- candidate, all off -------
echo "footprint: $label all off"
start_variant 18892 56892 "$candidate"
python3 "$root/tests/live.py" >"$work/live-$label-alloff.log" 2>&1
plain_page
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-$label-alloff.json" 12 | tee "$out/measure-$label-alloff.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$label-alloff-warm.txt"
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$label-alloff-cold.txt"
unpack_assets "$candidate" "$label-alloff"
write_assets "$label all off" "$version_candidate" "$work/assets-$label-alloff" "$out/assets-$label-alloff.json" "${assets_alloff[@]}"
stop_variant

# ---------------------------------------------------- candidate, all on ------
echo "footprint: $label all on"
start_variant 18893 56893 "$candidate"
# Scenario A is the real first-run flow and publishes every module itself (it
# asserts that nothing is public before that publish, so live.py must not run).
SCENARIO=A EVIDENCE_DIR="$work/on-evidence" PWA_TEST_IMAGES="$fixture" \
  node "$root/tests/release/studio_scenarios.mjs" >"$work/scenario-a.log" 2>&1 || {
    echo "footprint: the all-on scenario failed; see $work/scenario-a.log" >&2; tail -30 "$work/scenario-a.log" >&2; exit 1; }
plain_page
"$PURSAE" post update 1 --post_content='[pursae_web_app_install]
[pursae_web_app_landing]
[pursae_web_app_qr]
[pursae_web_app_banner]' >/dev/null
"$PURSAE" cache flush >/dev/null 2>&1 || true
"$py" "$root/docs/studio/baseline/measure.py" "$PURSAE_SITE_URL/" "$out/measure-$label-allon.json" 12 | tee "$out/measure-$label-allon.txt" >/dev/null
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$label-allon-warm.txt" || true
"$PURSAE" cache flush >/dev/null 2>&1 || true
python3 "$root/docs/studio/baseline/http_timing.py" "$PURSAE_SITE_URL" 21 >"$out/http-timing-$label-allon-cold.txt" || true
unpack_assets "$candidate" "$label-allon"
write_assets "$label all on" "$version_candidate" "$work/assets-$label-allon" "$out/assets-$label-allon.json" "${assets_allon[@]}"
stop_variant

echo "footprint: wrote $out/{measure-$ref_label,measure-$label-alloff,measure-$label-allon}.*, http-timing-*, assets-$ref_label.json, assets-$label-all{off,on}.json"
