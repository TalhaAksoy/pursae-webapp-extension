#!/usr/bin/env bash
# The rc.2-era harnesses that the Studio set does not re-run, against ONE
# package. Version-generic copy of rc2-evidence-rc4.sh: the package, the public
# key and the output directory are parameters and every label is derived from the
# installed version (no rc.4 path anywhere).
#
#   tests/release/rc2-evidence.sh
#
# Env: GO, PG_BIN, PURSAE, PACKAGE, PUBLIC_KEY (signed) or PURSAE_DEV_UNSIGNED=1
#      (unsigned dry run), EVIDENCE_DIR (default derived from plugin.json),
#      PWA_CHROMIUM, SIGNING_KEY (optional: see the gates below).
#
# Harnesses: performance, live-check plain media, subdirectory probe, bounded
# stress, live-check versioned media, stock-cache-prepare + stock-cache over the
# real Pursae Cache, tls-publish + tls-matrix over a loopback HTTPS proxy, and the
# Makefile gates.
#
# The two signing gates are only runnable with the private test key. When
# SIGNING_KEY is not provided this script runs the same checks that do not need a
# signature (format, vet, race, node/bash/python syntax, wasm build) and records
# the signing gates as NOT RUN with the reason, instead of pretending they passed
# and instead of signing anything.
#
# Nothing here signs, tags or pushes; a candidate ZIP is read only. Fixtures,
# proxy, Chromium, CA and socket directory are disposed of on exit.
set -uo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
: "${GO:?pass GO=/path/to/go}" "${PG_BIN:?pass PG_BIN=/path/to/postgresql/bin}" \
  "${PURSAE:?pass PURSAE=...}" "${PACKAGE:?pass PACKAGE=the candidate}"
export GO PG_BIN PURSAE
export TMPDIR=${PWA_TMPDIR:-$root/.build/tmp}
mkdir -p "$TMPDIR"
chromium=${PWA_CHROMIUM:-/usr/bin/chromium}
[ -x "$chromium" ] || { echo "rc2-evidence: $chromium is not executable" >&2; exit 1; }
command -v certutil >/dev/null || { echo "rc2-evidence: certutil is required" >&2; exit 1; }

PACKAGE=$(realpath "$PACKAGE")
export PACKAGE
if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
  export PURSAE_ALLOW_UNSIGNED_PLUGINS=1
  package_kind="unsigned dry-run package $(basename "$PACKAGE")"
  unset PUBLIC_KEY
else
  : "${PUBLIC_KEY:?pass PUBLIC_KEY or PURSAE_DEV_UNSIGNED=1}"
  PUBLIC_KEY=$(realpath "$PUBLIC_KEY")
  export PUBLIC_KEY
  package_kind="signed package $(basename "$PACKAGE")"
fi
expected_sha=$(sha256sum "$PACKAGE" | awk '{print $1}')
version=$(unzip -p "$PACKAGE" plugin.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["version"])')
echo "rc2-evidence: $package_kind (version $version)"

evidence=${EVIDENCE_DIR:-$root/docs/release/$(python3 "$root/scripts/release_paths.py" --root "$root" | sed 's|/evidence$||')/evidence}
mkdir -p "$evidence"
work=$(mktemp -d "$root/.build/rc2-evidence-XXXXXX")
real_home=$HOME
fixture=
proxy_pid=
chrome_pid=
tls_pg_started=0
pursae_pid=
socketdir=
fail=0
declare -a failed=()

cleanup() {
  [ -n "$chrome_pid" ] && kill "$chrome_pid" 2>/dev/null || true
  [ -n "$proxy_pid" ] && kill "$proxy_pid" 2>/dev/null || true
  [ -n "$pursae_pid" ] && kill "$pursae_pid" 2>/dev/null || true
  if [ "$tls_pg_started" = "1" ]; then "$PG_BIN/pg_ctl" -D "$work/tls/db" stop -m fast >/dev/null 2>&1 || true; fi
  [ -n "$socketdir" ] && rm -rf "$socketdir"
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  rm -rf "$work"
}
trap cleanup EXIT

record() {
  local name=$1 note=$2
  shift 2
  if ! EVIDENCE_DIR="$evidence" EVIDENCE_NOTE="$note" \
    bash "$root/scripts/run-evidence.sh" "$name" "$@"; then
    fail=$((fail + 1)); failed+=("$name")
    return 1
  fi
  return 0
}
start_fixture() {
  fixture=$(PWA_PORT="$1" PWA_PGPORT="$2" bash "$root/tests/release/fixture.sh" start) || return 1
  # shellcheck disable=SC1091
  source "$fixture/env"
  export PWA_TEST_URL
  return 0
}
stop_fixture() {
  if [ -n "$fixture" ] && [ -d "$fixture" ]; then
    bash "$root/tests/release/fixture.sh" stop "$fixture" --delete >/dev/null || true
  fi
  fixture=
}
chrome_up() {
  local port=$1 profile=$2 home=${3:-$HOME}
  [ -n "$chrome_pid" ] && kill "$chrome_pid" 2>/dev/null || true
  rm -rf "$profile"
  HOME="$home" "$chromium" --headless=new --no-sandbox --disable-gpu --disable-dev-shm-usage \
    --no-first-run --no-default-browser-check --remote-allow-origins='*' \
    --remote-debugging-port="$port" --user-data-dir="$profile" about:blank \
    >"$work/chrome-$port.log" 2>&1 &
  chrome_pid=$!
  local i
  for i in $(seq 1 120); do
    curl -fsS "http://127.0.0.1:$port/json/version" >/dev/null 2>&1 && { export PWA_CDP_URL="http://127.0.0.1:$port"; return 0; }
    sleep 0.25
  done
  echo "rc2-evidence: Chromium CDP did not start on $port" >&2
  return 1
}
chrome_down() {
  [ -n "$chrome_pid" ] && kill "$chrome_pid" 2>/dev/null || true
  chrome_pid=
  unset PWA_CDP_URL
}

[ "$(sha256sum "$PACKAGE" | awk '{print $1}')" = "$expected_sha" ] || { echo "rc2-evidence: package changed during the run" >&2; exit 1; }

# --------------------------------- performance / live-check / subdirectory --
echo "rc2-evidence: performance, live-check-plain-media, subdirectory-probe"
if start_fixture 18862 56762; then
  python3 "$root/tests/live.py" >"$work/live-plain.log" 2>&1 || { echo "rc2-evidence: setup live.py failed" >&2; tail -20 "$work/live-plain.log" >&2; }
  record performance "40 warm-cache samples per URL (performance.py) on the version $version fixture, loopback HTTP" \
    python3 "$root/tests/release/performance.py" "$PURSAE_SITE_URL"
  "$PURSAE" cache flush >/dev/null 2>&1 || true
  sleep 1
  if chrome_up 18882 "$work/chrome-plain"; then
    record live-check-plain-media "real-engine live check on version $version with plain media URLs (no ?v= query)" \
      node "$root/tests/live-check-browser.mjs"
    chrome_down
  else
    fail=$((fail + 1)); failed+=("live-check-plain-media")
  fi
  record subdirectory-probe "subdirectory-install probe on the disposable version $version fixture: home is switched to /sub, requested, then restored" \
    bash "$root/tests/release/subdirectory_probe.sh"
  stop_fixture
else
  fail=$((fail + 3)); failed+=("performance" "live-check-plain-media" "subdirectory-probe")
fi

# ---------------------------------------------------- stress (rc.2) --------
echo "rc2-evidence: stress (rc.2 bounded stress.py)"
if start_fixture 18863 56763; then
  python3 "$root/tests/live.py" >"$work/live-stress.log" 2>&1 || { echo "rc2-evidence: setup live.py failed" >&2; tail -20 "$work/live-stress.log" >&2; }
  record stress "bounded stress on the version $version fixture: 100 draft saves, 75 separate draft edits + publications, 25 withdraw/republish cycles, 270 concurrent public reads" \
    python3 "$root/tests/release/stress.py"
  stop_fixture
else
  fail=$((fail + 1)); failed+=("stress")
fi

# ------------------------------------ live-check versioned media ------------
echo "rc2-evidence: live-check-versioned-media"
if start_fixture 18864 56764; then
  python3 "$root/tests/live.py" >"$work/live-versioned.log" 2>&1 || { echo "rc2-evidence: setup live.py failed" >&2; tail -20 "$work/live-versioned.log" >&2; }
  "${IMAGEMAGICK:-magick}" -size 192x192 gradient:'#ff3300-#0033ff' "$work/replacement-192.png"
  echo "rc2-evidence: replaced-media-publish (setup, not a recorded harness)"
  python3 "$root/tests/release/upgrade_rollback.py" replaced-media-publish "$work/replacement-192.png" | tee "$work/media-replace.json"
  "$PURSAE" cache flush >/dev/null 2>&1 || true
  sleep 1
  if chrome_up 18883 "$work/chrome-versioned"; then
    record live-check-versioned-media "real-engine live check on version $version with a Media Library ?v= image in the published manifest" \
      node "$root/tests/live-check-browser.mjs"
    chrome_down
  else
    fail=$((fail + 1)); failed+=("live-check-versioned-media")
  fi
  stop_fixture
else
  fail=$((fail + 1)); failed+=("live-check-versioned-media")
fi

# ------------------------------------------------ real Pursae Cache --------
echo "rc2-evidence: stock-cache-prepare + stock-cache"
if start_fixture 18861 56761; then
  record stock-cache-prepare "stock-cache fixture: live.py warms the homepage before publishing (precondition for the real Pursae Cache case)" \
    python3 "$root/tests/live.py"
  if chrome_up 18881 "$work/chrome-cache"; then
    record stock-cache "real Pursae Cache variant: a warmed page hides the link, then the core cache flush makes the same URL serve the linked manifest" \
      env PWA_STOCK_CACHE_ONLY=1 PWA_PROXY_MODE="$fixture/mode.json" \
      node "$root/tests/release/live_matrix.mjs"
    chrome_down
  else
    fail=$((fail + 1)); failed+=("stock-cache")
  fi
  stop_fixture
else
  fail=$((fail + 2)); failed+=("stock-cache-prepare" "stock-cache")
fi

# --------------------------------------- loopback HTTPS reverse proxy ------
echo "rc2-evidence: tls-publish + tls-matrix"
tls=$work/tls
mkdir -p "$tls"
socketdir=$(mktemp -d "$TMPDIR/pursae-tls-XXXXXX")
export LD_LIBRARY_PATH="${PG_BIN%/bin}/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
tls_ready=0
if openssl req -x509 -new -nodes -newkey rsa:2048 -sha256 -days 2 \
     -keyout "$tls/ca.key" -out "$tls/ca.pem" -subj "/CN=Pursae $version Test CA" \
     -addext 'basicConstraints=critical,CA:TRUE' \
     -addext 'keyUsage=critical,keyCertSign,cRLSign' \
     -addext 'subjectKeyIdentifier=hash' >/dev/null 2>&1 \
  && openssl req -new -nodes -newkey rsa:2048 -sha256 -keyout "$tls/server.key" \
     -out "$tls/server.csr" -subj '/CN=localhost' >/dev/null 2>&1 \
  && printf '%s\n' 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
     'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
     'extendedKeyUsage=serverAuth' 'subjectKeyIdentifier=hash' 'authorityKeyIdentifier=keyid,issuer' >"$tls/leaf.ext" \
  && openssl x509 -req -in "$tls/server.csr" -CA "$tls/ca.pem" -CAkey "$tls/ca.key" \
     -CAcreateserial -out "$tls/server.pem" -days 2 -sha256 -extfile "$tls/leaf.ext" >/dev/null 2>&1 \
  && echo '{}' >"$tls/mode.json" \
  && "$PG_BIN/initdb" -D "$tls/db" -A trust --no-locale -E UTF8 >"$tls/init.log" 2>&1 \
  && "$PG_BIN/pg_ctl" -D "$tls/db" -l "$tls/pg.log" -o "-h '' -k $socketdir -p 56783" start >/dev/null 2>&1 \
  && "$PG_BIN/createdb" -h "$socketdir" -p 56783 pwa_beta_tls; then
  tls_pg_started=1
  export DATABASE_URL="postgres://localhost/pwa_beta_tls?host=$socketdir&port=56783&sslmode=disable"
  export PURSAE_SITE_URL="https://localhost:18443" PURSAE_ADDR="127.0.0.1:18833"
  export PURSAE_UPLOADS_DIR="$tls/uploads"
  PURSAE_SECRET=$(openssl rand -hex 32)
  export PURSAE_SECRET
  unsigned=()
  if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
    unsigned=(env PURSAE_ALLOW_UNSIGNED_PLUGINS=1)
  fi
  if ( cd "$tls" \
       && "$PURSAE" migrate >"$tls/migrate.log" 2>&1 \
       && "$PURSAE" core install --admin_user=test-admin --admin_email=local@example.test >"$tls/install.log" 2>&1 \
       && if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
            "${unsigned[@]}" "$PURSAE" option update plugin_allow_unsigned 1 >"$tls/key.log" 2>&1
          else
            "$PURSAE" plugin key add "$(grep -v '^#' "$PUBLIC_KEY" | grep .)" >"$tls/key.log" 2>&1
          fi \
       && "${unsigned[@]}" "$PURSAE" plugin install "$PACKAGE" >"$tls/plugin-install.log" 2>&1 \
       && "${unsigned[@]}" "$PURSAE" plugin activate pursae-web-app --grant=admin:pages,admin:scripts,options:read,options:write,rest:routes,content:filter,content:html,blocks:register,builder:widgets >"$tls/activate.log" 2>&1 \
       && for pair in '192x192 icon192' '512x512 icon512' '720x1280 mobile' '1280x720 desktop'; do
            read -r size name <<<"$pair"
            "${IMAGEMAGICK:-magick}" -size "$size" gradient:'#184dab-#23c2a1' "$tls/$name.png"
          done \
       && "$PURSAE" media import icon192.png icon512.png mobile.png desktop.png >"$tls/media.log" 2>&1 \
       && "$PURSAE" post update 1 --post_content='[pursae_web_app_install]' >"$tls/post.log" 2>&1 \
       && "$PURSAE" option update csp_mode enforce >"$tls/csp.log" 2>&1 ); then
    tls_ready=1
  else
    echo "rc2-evidence: TLS fixture install/activate failed" >&2
    tail -20 "$tls/install.log" "$tls/plugin-install.log" "$tls/activate.log" >&2 || true
  fi
else
  echo "rc2-evidence: could not build the TLS test CA / database" >&2
fi

if [ "$tls_ready" = 1 ]; then
  PWA_TEST_PASSWORD=$(awk -F': ' '/^Admin password:/ {print $2}' "$tls/install.log")
  PWA_TEST_USER=test-admin
  PWA_TEST_IMAGES="$tls"
  export PWA_TEST_PASSWORD PWA_TEST_USER PWA_TEST_IMAGES
  export PWA_TEST_URL="$PURSAE_SITE_URL"
  # Capture the real server pid (a backgrounded subshell would report its own).
  pushd "$tls" >/dev/null
  nohup "$PURSAE" serve >"$tls/serve.log" 2>&1 </dev/null &
  pursae_pid=$!
  echo "$pursae_pid" >"$tls/pursae.pid"
  popd >/dev/null
  origin_ok=0
  for _ in $(seq 1 80); do curl -fsS "http://$PURSAE_ADDR/healthz" >/dev/null 2>&1 && { origin_ok=1; break; }; sleep 0.25; done
  python3 "$root/tests/release/reverse_proxy.py" --listen 18443 --upstream 18833 \
    --mode "$tls/mode.json" --cert "$tls/server.pem" --key "$tls/server.key" \
    >"$tls/proxy.log" 2>&1 &
  proxy_pid=$!
  proxy_ok=0
  for _ in $(seq 1 80); do curl -fsS --cacert "$tls/ca.pem" "$PURSAE_SITE_URL/healthz" >/dev/null 2>&1 && { proxy_ok=1; break; }; sleep 0.25; done
  if [ "$origin_ok" = 1 ] && [ "$proxy_ok" = 1 ]; then
    export SSL_CERT_FILE="$tls/ca.pem" CURL_CA_BUNDLE="$tls/ca.pem" NODE_EXTRA_CA_CERTS="$tls/ca.pem"
    record tls-publish "live.py standard publish flow over the loopback HTTPS reverse proxy (https://localhost:18443 -> 127.0.0.1:18833) on version $version; TLS trusted via the local test CA only" \
      env PWA_TEST_URL="$PURSAE_SITE_URL" PWA_TEST_USER="$PWA_TEST_USER" PWA_TEST_PASSWORD="$PWA_TEST_PASSWORD" \
      SSL_CERT_FILE="$tls/ca.pem" python3 "$root/tests/live.py"
    "$PURSAE" cache flush >/dev/null 2>&1 || true
    sleep 1
    export HOME="$tls/chrome-home"
    mkdir -p "$HOME/.pki/nssdb"
    certutil -N -d "sql:$HOME/.pki/nssdb" --empty-password >/dev/null 2>&1 || true
    certutil -A -n "Pursae $version Test CA" -t C,, -d "sql:$HOME/.pki/nssdb" -i "$tls/ca.pem" || true
    if chrome_up 18884 "$tls/chrome-profile" "$HOME"; then
      record tls-matrix "live-check matrix through the loopback HTTPS reverse proxy in Chromium, plus the cache-recovery extension (partial upload, proxy-cached configuration A, purge to configuration B, withdrawal before/after purge)" \
        env PWA_TEST_URL="$PURSAE_SITE_URL" PWA_TEST_USER="$PWA_TEST_USER" PWA_TEST_PASSWORD="$PWA_TEST_PASSWORD" \
        PWA_PROXY_MODE="$tls/mode.json" PWA_PROXY_RECOVERY=1 PWA_WRONG_ICON="$tls/icon192.png" \
        DATABASE_URL="$DATABASE_URL" PWA_TEST_IMAGES="$PWA_TEST_IMAGES" PURSAE="$PURSAE" \
        PURSAE_ADDR="$PURSAE_ADDR" SSL_CERT_FILE="$tls/ca.pem" NODE_EXTRA_CA_CERTS="$tls/ca.pem" \
        node "$root/tests/release/live_matrix.mjs"
      chrome_down
    else
      fail=$((fail + 1)); failed+=("tls-matrix")
    fi
  else
    echo "rc2-evidence: TLS origin/proxy did not become healthy" >&2
    tail -20 "$tls/proxy.log" >&2 || true
    fail=$((fail + 2)); failed+=("tls-publish" "tls-matrix")
  fi
  [ -n "$proxy_pid" ] && kill "$proxy_pid" 2>/dev/null || true
  proxy_pid=
  [ -n "$pursae_pid" ] && kill "$pursae_pid" 2>/dev/null || true
  pursae_pid=
  "$PG_BIN/pg_ctl" -D "$tls/db" stop -m fast >/dev/null 2>&1 || true
  tls_pg_started=0
  rm -rf "$socketdir"
  socketdir=
  HOME=$real_home
  unset DATABASE_URL PURSAE_SITE_URL PURSAE_ADDR PURSAE_UPLOADS_DIR PURSAE_SECRET PWA_TEST_URL PWA_TEST_IMAGES \
    SSL_CERT_FILE CURL_CA_BUNDLE NODE_EXTRA_CA_CERTS
else
  fail=$((fail + 2)); failed+=("tls-publish" "tls-matrix")
fi

# --------------------------------------------------------- make gates ------
if [ -n "${SIGNING_KEY:-}" ] && [ -f "${SIGNING_KEY}" ]; then
  record verify-beta "full release gate: gofmt, vet, go test -race, node --check, python compile, package, verify, package_check.py" \
    make -C "$root" verify-beta GO="$GO" PUBLIC_KEY="$PUBLIC_KEY" SIGNING_KEY="$SIGNING_KEY"
  record verify-package-reproducibility "make verify-package-reproducibility: two independent signed builds must equal dist/" \
    make -C "$root" verify-package-reproducibility GO="$GO" SIGNING_KEY="$SIGNING_KEY"
else
  echo "rc2-evidence: SIGNING_KEY is not provided, so the two signing gates cannot run here."
  echo "rc2-evidence: running the same gates that do not need a signature instead; nothing is signed."
  record verify-lint-test "unsigned subset of verify-beta (gofmt, vet, go test -race, node --check, bash -n, python compile) — the signing gates need SIGNING_KEY and were not run" \
    make -C "$root" lint test
  record verify-build "unsigned subset of verify-beta: the wasm build with the official command (make build)" \
    make -C "$root" build GO="$GO"
fi
record verify-reproducibility "make verify-reproducibility: HEAD built twice in different directories" \
  make -C "$root" verify-reproducibility GO="$GO"

echo
if [ "$fail" -eq 0 ]; then
  echo "rc2-evidence: all runs passed; evidence in $evidence"
  if [ -z "${SIGNING_KEY:-}" ]; then
    echo "rc2-evidence: NOT RUN (needs SIGNING_KEY): verify-beta (signed), verify-package-reproducibility"
  fi
  exit 0
fi
echo "rc2-evidence: $fail run(s) failed: ${failed[*]}" >&2
exit 1
