#!/usr/bin/env python3
"""Scenario B capture/compare: an rc.2 site upgraded to rc.3.

Two subcommands, both run against a disposable local fixture:

    studio_scenario_b.py capture <out.json> [page ...]
    studio_scenario_b.py compare <before.json> <after.json> --mode upgrade

`capture` records the exact stored bytes of both plugin options, the public
manifest and the HTML of pages that carry no rc.3 shortcode, plus the locked
identity. `compare --mode upgrade` proves the rc.3 upgrade changed none of them.

HTML normalisation is explicit and deliberately narrow: only the per-request
CSRF nonce and the package-asset `?ver=` cache-buster are masked (rc.3 embeds its
version in the asset URL, rc.2 too, but a package change may change the value),
plus the admin form's `pwa_revision`/`pwa_studio_revision` hidden values and the
CSP nonce. Nothing else is masked, so any other difference fails the comparison.
"""
import argparse
import hashlib
import html.parser
import http.cookiejar
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

BASE = os.getenv('PWA_TEST_URL', 'http://localhost:18829').rstrip('/')
ADMIN = '/wp-admin/admin?page=pursae-web-app'
MANIFEST = '/wp-json/pursae-web-app/v1/manifest'
CORE_OPTION = 'wasm:pursae-web-app:plugin_pursae_web_app_state'
STUDIO_OPTION = 'wasm:pursae-web-app:plugin_pursae_web_app_studio'
DEFAULT_PAGES = ['/', '/plain-page/']


def assert_local():
    assert urllib.parse.urlsplit(BASE).hostname in ('localhost', '127.0.0.1'), 'local fixture only'


class Hidden(html.parser.HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.values = {}
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'input' and a.get('type') == 'hidden' and a.get('name'):
            self.values[a['name']] = a.get('value', '')


def opener():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def get(op, path, data=None, timeout=25):
    try:
        r = op.open(BASE + path, data, timeout=timeout)
    except urllib.error.HTTPError as e:
        r = e
    with r:
        return r.status, dict(r.headers), r.read()


def login():
    op = opener()
    get(op, '/wp-login')
    get(op, '/wp-login', urllib.parse.urlencode({'log': os.environ['PWA_TEST_USER'],
                                                'pwd': os.environ['PWA_TEST_PASSWORD'],
                                                'redirect_to': ADMIN, 'testcookie': 1}).encode())
    body = get(op, ADMIN)[2].decode(errors='replace')
    assert 'id="pwa-admin-screen"' in body, 'admin login failed'
    return op


def cli(*argv):
    import subprocess
    pursae = os.environ.get('PURSAE') or '.tools/bin/pursae'
    result = subprocess.run([pursae, *argv], capture_output=True, text=True)
    return result.returncode, result.stdout, result.stderr


def sha256(data):
    return hashlib.sha256(data if isinstance(data, bytes) else data.encode()).hexdigest()


def option_sha(key):
    code, out, err = cli('option', 'get', key)
    if code != 0:
        return {'present': False, 'sha256': None, 'bytes': 0, 'error': (err or out).strip()[:200]}
    raw = out.strip()
    return {'present': True, 'sha256': sha256(raw), 'bytes': len(raw), 'raw': raw}


NORMALISERS = [
    # CSRF nonces (per request, in markup and in the CSP header meta).
    (re.compile(r'name="_wpnonce" value="[A-Za-z0-9_-]+"'), 'name="_wpnonce" value="[nonce]"'),
    (re.compile(r'nonce="[A-Za-z0-9_-]+"'), 'nonce="[nonce]"'),
    # The stale-form guards are digests of the stored state; they change only if
    # the state does, and rc.3 may serialize the Studio revision.
    (re.compile(r'name="pwa_revision" value="[A-Za-z0-9]+"'), 'name="pwa_revision" value="[rev]"'),
    (re.compile(r'name="pwa_studio_revision" value="[A-Za-z0-9]+"'), 'name="pwa_studio_revision" value="[rev]"'),
    # Package asset cache-buster: the host appends ?ver=<plugin version>.
    (re.compile(r'(/wp-content/plugins/[^"\']+)\?ver=[^"\'&]+'), r'\1?ver=[ver]'),
    (re.compile(r'(/wp-(?:admin|includes)/[^"\']+)\?ver=[^"\'&]+'), r'\1?ver=[ver]'),
]


def normalise(text):
    for pattern, replacement in NORMALISERS:
        text = pattern.sub(replacement, text)
    return text


def capture(path, pages):
    assert_local()
    anon = opener()
    status, headers, body = get(anon, MANIFEST)
    manifest = json.loads(body) if status == 200 else None
    page_html = {}
    for page in pages:
        page_status, page_headers, page_body = get(anon, page)
        text = page_body.decode(errors='replace')
        page_html[page] = {
            'status': page_status,
            'sha256': sha256(text),
            'normalised_sha256': sha256(normalise(text)),
            'normalised': normalise(text),
        }
    core = option_sha(CORE_OPTION)
    studio = option_sha(STUDIO_OPTION)
    raw_core = core.pop('raw', '')
    studio.pop('raw', None)
    state = json.loads(raw_core) if core['present'] else {}
    code, plugin_out, _ = cli('plugin', 'get', 'pursae-web-app')
    version = None
    for line in plugin_out.splitlines():
        if 'version' in line.lower():
            version = line.strip()
            break
    snapshot = {
        'site_url': BASE,
        'active_plugin': version,
        'core_option': core,
        'core_state': {'identity': state.get('identity'), 'schema': state.get('schema'),
                       'draft_name': (state.get('draft') or {}).get('name'),
                       'live_name': (state.get('live') or {}).get('name'),
                       'updated': state.get('updated')},
        'studio_option': studio,
        'manifest': {
            'status': status,
            'content_type': headers.get('Content-Type'),
            'cache_control': headers.get('Cache-Control'),
            'sha256': sha256(body),
            'identity': None if manifest is None else {
                'id': manifest.get('id'), 'scope': manifest.get('scope'),
                'start_url': manifest.get('start_url'), 'name': manifest.get('name'),
                'icons': manifest.get('icons'), 'screenshots': manifest.get('screenshots'),
                'shortcuts': manifest.get('shortcuts'), 'display': manifest.get('display'),
            },
        },
        'pages': page_html,
    }
    with open(path, 'w') as handle:
        json.dump(snapshot, handle, indent=1)
        handle.write('\n')
    print(json.dumps({'captured': path, 'plugin': version,
                      'core_option_sha256': core['sha256'],
                      'studio_option': {k: studio[k] for k in ('present', 'sha256', 'bytes')},
                      'manifest_status': status, 'manifest_sha256': snapshot['manifest']['sha256'],
                      'identity': manifest and {'id': manifest.get('id'), 'start_url': manifest.get('start_url')},
                      'pages': {k: v['status'] for k, v in page_html.items()}}, indent=1))
    return 0


FIELDS = [
    ('core option bytes', lambda s: s['core_option']['sha256']),
    ('core state identity', lambda s: json.dumps(s['core_state'], sort_keys=True)),
    ('manifest identity (id/scope/start_url/icons/screenshots/shortcuts)',
     lambda s: json.dumps(s['manifest']['identity'], sort_keys=True)),
    ('manifest bytes', lambda s: s['manifest']['sha256']),
    ('manifest status/content type', lambda s: '%s %s' % (s['manifest']['status'], s['manifest']['content_type'])),
    ('public HTML without rc.3 shortcodes (normalised)', lambda s: json.dumps({k: v['normalised_sha256'] for k, v in s['pages'].items()}, sort_keys=True)),
]


def compare(left_path, right_path, mode):
    left = json.load(open(left_path))
    right = json.load(open(right_path))
    differences = 0
    print('left : %s (%s)' % (left_path, left['active_plugin']))
    print('right: %s (%s)' % (right_path, right['active_plugin']))
    for label, extract in FIELDS:
        a, b = extract(left), extract(right)
        same = a == b
        if not same:
            differences += 1
        print('%s %s\n    left : %s\n    right: %s' % ('SAME' if same else 'DIFF', label, a, b))
    extra = {'mode': mode, 'differences': differences, 'fields': len(FIELDS)}
    if mode == 'upgrade':
        # rc.2 has no Studio option at all; rc.3 writes defaults only on publish,
        # so an upgrade must not create one.
        untouched = left['studio_option']['present'] == right['studio_option']['present'] == False
        print('%s Studio option untouched by the upgrade (present before=%s after=%s)'
              % ('SAME' if untouched else 'DIFF', left['studio_option']['present'], right['studio_option']['present']))
        extra['studio_option_untouched'] = untouched
        if not untouched:
            differences += 1
        # The differing draft saved before the upgrade survives byte for byte in
        # the core option, which the first field already proves by hash.
        extra['draft_preserved'] = left['core_state']['draft_name'] == right['core_state']['draft_name']
        print('%s draft name preserved (%r)' % ('SAME' if extra['draft_preserved'] else 'DIFF',
                                                right['core_state']['draft_name']))
        if not extra['draft_preserved']:
            differences += 1
        for page, before in left['pages'].items():
            after = right['pages'].get(page, {})
            if before.get('normalised_sha256') != after.get('normalised_sha256'):
                differences += 1
                print('DIFF public HTML on %s changed beyond nonces/asset versions' % page)
                with open('/tmp/scenario-b-diff-before.html', 'w') as handle:
                    handle.write(before.get('normalised', ''))
                with open('/tmp/scenario-b-diff-after.html', 'w') as handle:
                    handle.write(after.get('normalised', ''))
                print('    bodies written to /tmp/scenario-b-diff-{before,after}.html')
            else:
                print('SAME public HTML on %s (byte-identical after nonce/asset-version normalisation)' % page)
    print(json.dumps(dict(extra, comparison='identical' if differences == 0 else 'different',
                          total_differences=differences)))
    return 0 if differences == 0 else 1


def create_page(slug, content, title):
    """Create a published page through the administrator's own core REST session.

    Used for the plain page that carries no rc.3 shortcode: it must stay
    byte-identical across the upgrade, which is the scenario B claim.
    """
    assert_local()
    op = login()
    _, _, raw = get(op, '/wp-admin/admin-ajax?action=rest-nonce')
    nonce = raw.decode().strip()
    request = urllib.request.Request(
        BASE + '/wp-json/wp/v2/pages',
        data=json.dumps({'title': title, 'slug': slug, 'status': 'publish', 'content': content}).encode(),
        method='POST',
    )
    request.add_header('Content-Type', 'application/json')
    request.add_header('X-WP-Nonce', nonce)
    try:
        with op.open(request) as response:
            status, body = response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        status, body = error.code, error.read().decode()
    print(json.dumps({'create_page': slug, 'status': status, 'id': (json.loads(body).get('id') if status == 201 else None)}))
    return 0 if status == 201 else 1


def save_draft(name):
    """Save a draft through the rc.2 admin form without publishing it."""
    assert_local()
    op = login()
    hidden = Hidden(get(op, ADMIN + '&step=1')[2].decode(errors='replace')).values
    assert '_wpnonce' in hidden, 'identity form nonce missing'
    page = get(op, ADMIN + '&step=1')[2].decode(errors='replace')
    values = dict(re.findall(r'name="(short_name|description|lang|dir)"[^>]*value="([^"]*)"', page))
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'save', 'pwa_step': '1',
            'name': name, 'short_name': values.get('short_name') or 'Draft',
            'description': values.get('description', ''), 'lang': values.get('lang', 'en'),
            'dir': values.get('dir', 'auto')}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    status, _, body = get(op, ADMIN, urllib.parse.urlencode(form).encode())
    saved = 'Draft saved' in body.decode(errors='replace')
    print(json.dumps({'save_draft': name, 'status': status, 'saved': saved}))
    return 0 if saved else 1


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    capture_parser = sub.add_parser('capture')
    capture_parser.add_argument('path')
    capture_parser.add_argument('pages', nargs='*')
    compare_parser = sub.add_parser('compare')
    compare_parser.add_argument('left')
    compare_parser.add_argument('right')
    compare_parser.add_argument('--mode', default='upgrade', choices=['upgrade'])
    page_parser = sub.add_parser('create-page')
    page_parser.add_argument('slug')
    page_parser.add_argument('content')
    page_parser.add_argument('title')
    draft_parser = sub.add_parser('save-draft')
    draft_parser.add_argument('name')
    args = parser.parse_args()
    if args.command == 'capture':
        return capture(args.path, args.pages or DEFAULT_PAGES)
    if args.command == 'compare':
        return compare(args.left, args.right, args.mode)
    if args.command == 'create-page':
        return create_page(args.slug, args.content, args.title)
    return save_draft(args.name)


if __name__ == '__main__':
    sys.exit(main())
