#!/usr/bin/env bash
# Start/stop stock Pursae plus PostgreSQL; all state and test credentials are private.
# Required: PURSAE, PG_BIN, PACKAGE, PUBLIC_KEY and IMAGEMAGICK command (default magick).
# Development only: PURSAE_DEV_UNSIGNED=1 installs a locally built UNSIGNED
# package (PUBLIC_KEY is then not needed). It turns on the host's two explicit
# unsigned switches for this disposable instance and for nothing else; the
# signed release path is unchanged.
set -euo pipefail
umask 077
case "${1:-}" in
start)
 : "${PURSAE:?}" "${PG_BIN:?}" "${PACKAGE:?}"
 if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
  if [ -n "${PUBLIC_KEY:-}" ]; then PUBLIC_KEY=$(realpath "$PUBLIC_KEY"); fi
 else
  : "${PUBLIC_KEY:?set PUBLIC_KEY, or PURSAE_DEV_UNSIGNED=1 for a local unsigned build}"
  PUBLIC_KEY=$(realpath "$PUBLIC_KEY")
 fi
 PURSAE=$(realpath "$PURSAE"); PG_BIN=$(realpath "$PG_BIN"); PACKAGE=$(realpath "$PACKAGE")
 d=$(mktemp -d "${TMPDIR:-/tmp}/pursae-beta-XXXXXX")
 addr=${PWA_PORT:-18829}; pgport=${PWA_PGPORT:-56729}
 export LD_LIBRARY_PATH="${PG_LIB:-${PG_BIN%/bin}/lib}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
 "$PG_BIN/initdb" -D "$d/db" -A trust --no-locale -E UTF8 >"$d/init.log"
 "$PG_BIN/pg_ctl" -D "$d/db" -l "$d/pg.log" -o "-h '' -k $d -p $pgport" start >&2
 trap '"$PG_BIN/pg_ctl" -D "$d/db" stop -m fast >&2 || true' ERR
 cd "$d"
 export DATABASE_URL="postgres://localhost/postgres?host=$d&port=$pgport&sslmode=disable" PURSAE_SITE_URL="http://localhost:$addr" PURSAE_ADDR="127.0.0.1:$addr" PURSAE_UPLOADS_DIR="$d/uploads" PURSAE_SECRET
 PURSAE_SECRET=$(openssl rand -hex 32)
 "$PURSAE" migrate >migrate.log 2>&1
 "$PURSAE" core install --admin_user=test-admin --admin_email=local@example.test >install.log 2>&1
 if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
  export PURSAE_ALLOW_UNSIGNED_PLUGINS=1
  "$PURSAE" option update plugin_allow_unsigned 1 >&2
 else
  "$PURSAE" plugin key add "$(grep -v '^#' "$PUBLIC_KEY" | grep .)" >&2
 fi
 "$PURSAE" plugin install "$PACKAGE" >&2
 "$PURSAE" plugin activate pursae-web-app --grant=admin:pages,admin:scripts,options:read,options:write,rest:routes,content:filter,content:html,blocks:register,builder:widgets >&2
 for pair in '192x192 icon192' '512x512 icon512' '720x1280 mobile' '1280x720 desktop'; do
  read -r size name <<<"$pair"
  "${IMAGEMAGICK:-magick}" -size "$size" gradient:'#184dab-#23c2a1' "$name.png"
 done
 "${IMAGEMAGICK:-magick}" desktop.png desktop.jpg
 "$PURSAE" media import icon192.png icon512.png mobile.png desktop.png >&2
 "$PURSAE" post update 1 --post_content='[pursae_web_app_install]' >&2
 "$PURSAE" option update csp_mode enforce >&2
 PWA_TEST_PASSWORD=$(awk -F': ' '/^Admin password:/ {print $2}' install.log)
 printf 'export DATABASE_URL=%q PURSAE_SITE_URL=%q PURSAE_ADDR=%q PURSAE_UPLOADS_DIR=%q PURSAE_SECRET=%q LD_LIBRARY_PATH=%q PWA_TEST_URL=%q PWA_TEST_IMAGES=%q PWA_TEST_USER=test-admin PWA_TEST_PASSWORD=%q\n' "$DATABASE_URL" "$PURSAE_SITE_URL" "$PURSAE_ADDR" "$PURSAE_UPLOADS_DIR" "$PURSAE_SECRET" "$LD_LIBRARY_PATH" "$PURSAE_SITE_URL" "$d" "$PWA_TEST_PASSWORD" >env
 (nohup "$PURSAE" serve >server.log 2>&1 </dev/null & echo $! >pursae.pid)
 # A cold wasm plugin load plus the host's own startup work can take longer than a
 # few seconds on a loaded machine (several harnesses share one CPU), so the start
 # window is generous: 60 s in 0.25 s steps. A fixture that is not healthy after
 # that is a real failure and is reported with its private log directory.
 for _ in $(seq 1 240); do if curl -fsS "$PURSAE_SITE_URL/healthz" >/dev/null 2>&1; then
  # PURSAE_FIXTURE_LOG (optional) records every fixture a run started, so the
  # runner can delete exactly those directories afterwards and never another
  # process's fixture.
  if [ -n "${PURSAE_FIXTURE_LOG:-}" ]; then printf '%s\n' "$d" >>"$PURSAE_FIXTURE_LOG" || true; fi
  printf '%s\n' "$d"; exit 0
 fi; sleep .25; done
 kill "$(<pursae.pid)" 2>/dev/null || true
 "$PG_BIN/pg_ctl" -D "$d/db" stop -m fast >&2 || true
 echo "Pursae fixture did not start; private log directory: $d" >&2
 exit 1
 ;;
stop)
 # Optional third argument --delete removes the fixture directory after the
 # server and the database are stopped, so a runner can reclaim the disk (the
 # default keeps it, as every earlier harness and instruction assumes).
 : "${PG_BIN:?}"; d=${2:?provide fixture path}; [[ $(basename "$d") = pursae-beta-* && -f "$d/env" && -f "$d/db/PG_VERSION" ]]
 export LD_LIBRARY_PATH="${PG_LIB:-${PG_BIN%/bin}/lib}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
 kill "$(<"$d/pursae.pid")" 2>/dev/null || true
 # A server that is already gone must not stop the cleanup: `pg_ctl stop` exits
 # non-zero when there is nothing to stop. Only a database that is really still
 # running is refused (and then nothing is deleted).
 if ! "$PG_BIN/pg_ctl" -D "$d/db" stop -m fast; then
  running=$(head -1 "$d/db/postmaster.pid" 2>/dev/null || true)
  if [ -n "$running" ] && kill -0 "$running" 2>/dev/null; then
   echo 'fixture stop: the database is still running, so nothing was deleted' >&2
   exit 1
  fi
 fi
 if [ "${3:-}" = "--delete" ]; then
  d=$(realpath "$d")
  case "$(basename "$d")" in
   pursae-beta-*)
    rm -rf "$d"
    if [ -e "$d" ]; then echo "fixture stop --delete: could not delete $d" >&2; fi
    ;;
   *) echo 'fixture stop --delete: refusing to delete a directory that is not a pursae-beta-* fixture' >&2; exit 1 ;;
  esac
 fi
 ;;
restart)
 # Restart only the Pursae server of an existing fixture (the database keeps
 # running). Used by the Studio scenarios to prove that a process restart in the
 # middle of a session changes nothing on the public site. The caller's
 # environment is inherited, so a development fixture keeps its unsigned
 # switches.
 : "${PURSAE:?}"; d=${2:?provide fixture path}; [[ $(basename "$d") = pursae-beta-* && -f "$d/env" && -f "$d/pursae.pid" ]]
 d=$(realpath "$d"); PURSAE=$(realpath "$PURSAE")
 kill "$(<"$d/pursae.pid")" 2>/dev/null || true
 for _ in {1..40}; do kill -0 "$(<"$d/pursae.pid")" 2>/dev/null || break; sleep .1; done
 ( cd "$d" || exit 1; nohup "$PURSAE" serve >serve-restart.log 2>&1 </dev/null & echo $! >pursae.pid )
 site=$(grep -o 'PURSAE_SITE_URL=[^ ]*' "$d/env" | tail -1 | cut -d= -f2-)
 site=${site:-${PURSAE_SITE_URL:-}}
 for _ in $(seq 1 240); do curl -fsS "$site/healthz" >/dev/null 2>&1 && printf '%s\n' "$d" && exit 0; sleep .25; done
 echo 'fixture restart: the server did not become healthy' >&2
 exit 1
 ;;
*) echo 'Usage: fixture.sh start|stop|restart [fixture-directory] [--delete]' >&2; exit 2;;
esac
