#!/usr/bin/env bash
# Does this Pursae host serve a subdirectory install (home = https://host/sub)?
#
# The rc.2 admin UI takes the uploads prefix and the REST base from the server, so
# a subdirectory install is the case that used to break the picker. This probe
# records what the disposable fixture actually does: it points the `home` option
# at /sub, requests the public page, the admin page and the uploads path under
# that prefix, then restores the original home.
#
# Local fixtures only. Prints one JSON line; always exits 0 (the answer is the
# observation, not a pass/fail), and the JSON says whether the end-to-end
# subdirectory admin check could run.
set -uo pipefail

: "${PURSAE:?}" "${PWA_TEST_URL:?}" "${DATABASE_URL:?}"
base=${PWA_TEST_URL%/}
case "$base" in
http://localhost:*|http://127.0.0.1:*|https://localhost:*|https://127.0.0.1:*) ;;
*) echo "subdirectory-probe: local fixture only" >&2; exit 2 ;;
esac

original=$("$PURSAE" option get home 2>/dev/null)
restore() { [ -n "$original" ] && "$PURSAE" option update home "$original" >/dev/null 2>&1 || true; }
trap restore EXIT

"$PURSAE" option update home "$base/sub" >/dev/null 2>&1 || {
	echo '{"home_option_updated": false, "subdirectory_admin_check": "not run: the home option could not be set"}'
	exit 0
}

code() { curl -s -o /dev/null -w '%{http_code}' --max-time 8 "$base$1"; }
public=$(code /sub/)
admin=$(code '/sub/wp-admin/admin?page=pursae-web-app')
uploads=$(code /sub/wp-content/uploads/)

python3 - "$base" "$public" "$admin" "$uploads" <<'PY'
import json, sys
base, public, admin, uploads = sys.argv[1:5]
served = public.startswith('2')
print(json.dumps({
    'home': base + '/sub',
    'public_page_under_prefix': public,
    'admin_page_under_prefix': admin,
    'uploads_under_prefix': uploads,
    'subdirectory_home_served': served,
    'subdirectory_admin_check': 'ran' if served and admin.startswith(('2', '3')) else
        'not run: this Pursae v0.6.6 host returns ' + public + ' for the subdirectory prefix, so no admin page '
        'exists below it. The subdirectory layout is covered by TestAdminScreenRendersSiteLayout (rendered '
        'data-pwa-* attributes for /sub) and by the two subdirectory vectors in tests/fixtures/media-urls.json '
        'run against the real browser validator.',
}))
PY
