#!/usr/bin/env bash
# Fixture helper: replace the plugin package on a DISPOSABLE local fixture with
# the documented deactivate -> replace -> reactivate procedure, then restart the
# server and flush the page cache. This is the script the rc.2 upgrade/rollback
# evidence was produced with (docs/release/rc2/evidence/upgrade-*).
#
# Env: PURSAE (CLI), FIXTURE (fixture dir from tests/release/fixture.sh),
#      RC_TARGET (zip to install), FORCE=1 for an older version or another signer,
#      PWA_TEST_URL (base URL used for the health check).
#
# Never point this at a real site: it deactivates, replaces and restarts.
set -euo pipefail
GRANTS=admin:pages,admin:scripts,options:read,options:write,rest:routes,content:filter,content:html,blocks:register,builder:widgets
force=()
[ "${FORCE:-0}" = 1 ] && force=(--force)

echo "== before =="
"$PURSAE" plugin get pursae-web-app | grep -E '\| (version|active|slug) ' || true
echo "== deactivate =="
"$PURSAE" plugin deactivate pursae-web-app
echo "== install $RC_TARGET ${force[*]:-} =="
"$PURSAE" plugin install "${force[@]}" "$RC_TARGET"
echo "== activate =="
"$PURSAE" plugin activate pursae-web-app --grant="$GRANTS"
echo "== restart server =="
kill "$(cat "$FIXTURE/pursae.pid")" 2>/dev/null || true
sleep 1
( cd "$FIXTURE" && setsid "$PURSAE" serve >serve-restart.log 2>&1 < /dev/null & echo $! >pursae.pid )
for _ in $(seq 1 60); do
	if curl -fsS "$PWA_TEST_URL/healthz" >/dev/null 2>&1; then break; fi
	sleep 0.25
done
curl -fsS "$PWA_TEST_URL/healthz" >/dev/null
echo "server healthy"
echo "== after =="
"$PURSAE" plugin get pursae-web-app | grep -E '\| (version|active|slug) ' || true
echo "== cache flush =="
"$PURSAE" cache flush
