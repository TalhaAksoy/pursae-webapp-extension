#!/usr/bin/env python3
"""Capture and compare plugin state across a package upgrade or rollback.

Local disposable Pursae fixture only. The point is byte-level evidence: the
stored plugin option, the public manifest, the locked identity, the draft and the
served media are captured exactly as they are, so a deferred or silently rewritten
state is visible instead of being described by hand.

    python3 tests/release/upgrade_rollback.py capture  .build/state-rc1.json
    python3 tests/release/upgrade_rollback.py compare  .build/state-rc1.json .build/state-rc2.json
    python3 tests/release/upgrade_rollback.py replaced-media-publish .build/replacement-192.png

Paths are ordinary arguments (any writable location works, including a fresh
`mktemp -d`); `.build/` is the repository's gitignored scratch area.

`replaced-media-publish` replaces an existing Media Library file (Pursae then
serves it under `?v=`), selects that URL in the Branding step and publishes it,
which is the rc.2 feature under test.
"""
import argparse
import hashlib
import html.parser
import http.cookiejar
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

BASE = os.getenv('PWA_TEST_URL', 'http://localhost:18829').rstrip('/')
ADMIN = '/wp-admin/admin?page=pursae-web-app'
MANIFEST = '/wp-json/pursae-web-app/v1/manifest'
OPTION = 'wasm:pursae-web-app:plugin_pursae_web_app_state'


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


class Links(html.parser.HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.hrefs = []
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        if tag != 'link':
            return
        a = dict(attrs)
        if 'manifest' in (a.get('rel') or '').lower().split():
            self.hrefs.append(a.get('href', ''))


def opener():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def get(op, path, data=None, timeout=20):
    try:
        r = op.open(BASE + path, data, timeout=timeout)
    except urllib.error.HTTPError as e:
        r = e
    with r:
        return r.status, dict(r.headers), r.read()


def login():
    op = opener()
    get(op, '/wp-login')
    get(op, '/wp-login', urllib.parse.urlencode({'log': os.environ['PWA_TEST_USER'], 'pwd': os.environ['PWA_TEST_PASSWORD'],
                                                 'redirect_to': ADMIN, 'testcookie': 1}).encode())
    assert 'id="pwa-admin-screen"' in get(op, ADMIN)[2].decode(errors='replace'), 'admin login failed'
    return op


def cli(*argv):
    pursae = os.environ.get('PURSAE') or '.tools/bin/pursae'
    result = subprocess.run([pursae, *argv], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit('pursae %s failed: %s%s' % (' '.join(argv), result.stdout, result.stderr))
    return result.stdout


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def capture(path):
    assert_local()
    option_raw = cli('option', 'get', OPTION).strip()
    state = json.loads(option_raw)
    anon = opener()
    status, headers, body = get(anon, MANIFEST)
    page_status, page_headers, page = get(anon, '/')
    links = Links(page.decode(errors='replace')).hrefs
    media = []
    if status == 200:
        manifest = json.loads(body)
        for entry in manifest.get('icons', []) + manifest.get('screenshots', []):
            src = entry['src']
            m_status, m_headers, m_body = get(anon, src)
            media.append({'src': src, 'sizes': entry.get('sizes'), 'type': entry.get('type'),
                          'status': m_status, 'content_type': m_headers.get('Content-Type'),
                          'cache_control': m_headers.get('Cache-Control'),
                          'size': len(m_body), 'sha256': sha256(m_body)})
    else:
        manifest = {}
    plugin = cli('plugin', 'get', 'pursae-web-app')
    version = None
    for line in plugin.splitlines():
        if 'version' in line.lower():
            version = line.strip()
            break
    snapshot = {
        'captured_utc': datetime.now(timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z'),
        'site_url': BASE,
        'active_plugin': version,
        'active_plugin_raw': plugin.strip(),
        'option_sha256': sha256(option_raw.encode()),
        'option_raw': option_raw,
        'identity': {'id': manifest.get('id'), 'start_url': manifest.get('start_url'), 'scope': manifest.get('scope'),
                     'locked_identity': state.get('identity')},
        'draft_name': (state.get('draft') or {}).get('name'),
        'updated': state.get('updated'),
        'live_name': (state.get('live') or {}).get('name'),
        'manifest': {'status': status, 'content_type': headers.get('Content-Type'),
                     'cache_control': headers.get('Cache-Control'), 'sha256': sha256(body),
                     'body': body.decode(errors='replace')},
        'public_html': {'status': page_status, 'manifest_links': links, 'manifest_link_count': len(links)},
        'media': media,
    }
    with open(path, 'w') as handle:
        json.dump(snapshot, handle, indent=2)
        handle.write('\n')
    print(json.dumps({'captured': path, 'plugin': version, 'option_sha256': snapshot['option_sha256'],
                      'manifest_sha256': snapshot['manifest']['sha256'], 'identity': snapshot['identity'],
                      'manifest_links': links, 'media': [{'src': m['src'], 'sha256': m['sha256'][:16], 'status': m['status']}
                                                          for m in media]}, indent=2))


FIELDS = [
    ('option bytes (stored plugin state)', lambda s: s['option_sha256']),
    ('identity', lambda s: json.dumps(s['identity'], sort_keys=True)),
    ('draft name', lambda s: s['draft_name']),
    ('state updated timestamp', lambda s: s.get('updated')),
    ('live name', lambda s: s['live_name']),
    ('manifest bytes', lambda s: s['manifest']['sha256']),
    ('manifest status/content type', lambda s: '%s %s' % (s['manifest']['status'], s['manifest']['content_type'])),
    ('manifest link hrefs', lambda s: json.dumps(s['public_html']['manifest_links'])),
    ('served media', lambda s: json.dumps([(m['src'], m['sha256'], m['sizes'], m['status'], m['content_type'])
                                           for m in s['media']], sort_keys=True)),
]


def compare(left_path, right_path):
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
    print(json.dumps({'comparison': 'identical' if differences == 0 else 'different',
                      'differences': differences, 'fields': len(FIELDS)}))
    return 0 if differences == 0 else 1


def strip_version_publish():
    """Recovery for a rollback to a build that refuses `?v=` upload URLs.

    A package newer than rc.1 can publish an icon whose Media Library URL carries
    Pursae's file-version query. rc.1's validator rejects every query, so after a
    rollback the public manifest answers 503 until the administrator re-saves the
    images without the version. This does that through the same admin forms a
    human would use (the unversioned URL is still served by the Media Library, so
    no file is lost), then publishes and reports the before/after manifest status.
    """
    assert_local()
    op = login()
    before_status, _, before_body = get(opener(), MANIFEST)
    draft = json.loads(cli('option', 'get', OPTION).strip())['draft']

    def strip(src):
        return str(src).split('?', 1)[0]

    hidden = Hidden(get(op, ADMIN + '&step=2')[2].decode(errors='replace')).values
    assert '_wpnonce' in hidden, 'branding form nonce missing'
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'save', 'pwa_step': '2', 'pwa_inline_media': '1',
            'theme': draft['theme_color'], 'background': draft['background_color'],
            'display': draft['display'], 'orientation': draft['orientation']}
    for key in ('Icon192', 'Icon512', 'Apple'):
        image = draft.get(key) or {}
        field = key.lower()
        form[field + '_src'] = strip(image.get('src', ''))
        form[field + '_w'] = str(image.get('width', 0))
        form[field + '_h'] = str(image.get('height', 0))
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    icons_saved = 'Draft saved' in get(op, ADMIN, urllib.parse.urlencode(form).encode())[2].decode(errors='replace')

    hidden = Hidden(get(op, ADMIN + '&step=3')[2].decode(errors='replace')).values
    assert '_wpnonce' in hidden, 'screenshots form nonce missing'
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'save', 'pwa_step': '3'}
    for group in ('mobile', 'desktop'):
        for index, image in enumerate(draft.get(group) or [], start=1):
            form[group + '_%d_src' % index] = strip(image.get('src', ''))
            form[group + '_%d_w' % index] = str(image.get('width', 0))
            form[group + '_%d_h' % index] = str(image.get('height', 0))
            form[group + '_%d_label' % index] = image.get('label', '')
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    # A step whose fields did not change is a no-op and shows no notice, which is
    # expected; only the final manifest proves the recovery.
    screenshots_saved = 'Draft saved' in get(op, ADMIN, urllib.parse.urlencode(form).encode())[2].decode(errors='replace')

    hidden = Hidden(get(op, ADMIN + '&step=5')[2].decode(errors='replace')).values
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'publish', 'pwa_step': '5'}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    published = published_notice(get(op, ADMIN, urllib.parse.urlencode(form).encode())[2].decode(errors='replace'))
    after_status, _, after_body = get(opener(), MANIFEST)
    after = json.loads(after_body) if after_status == 200 else {}
    result = {
        'manifest_status_before': before_status,
        'manifest_error_before': (json.loads(before_body).get('code') if before_status != 200 else None),
        'icons_resaved_without_version': icons_saved,
        'screenshots_resaved_without_version': screenshots_saved,
        'published': published,
        'manifest_status_after': after_status,
        'published_icon_srcs': [i['src'] for i in after.get('icons', [])],
        'published_screenshot_srcs': [i['src'] for i in after.get('screenshots', [])],
        'any_version_query_left': any('?v=' in i['src'] for i in after.get('icons', []) + after.get('screenshots', [])),
    }
    print(json.dumps(result, indent=2))
    assert published and after_status == 200 and not result['any_version_query_left'], \
        'recovery from a versioned publication did not reach a plain, servable manifest'
    return 0


PUBLISH_NOTICES = ('Web App configuration has been published', 'Your app is published.')


def published_notice(page):
    """True when the admin reported a completed publication.

    rc.4 said "Web App configuration has been published"; the RC.5 shell renders
    the success panel "Your app is published.". Both are the same event, so both
    are accepted and nothing else is.
    """
    return any(text in page for text in PUBLISH_NOTICES)


def core_publish(name):
    """Publish a changed CORE configuration through the legacy single-step form.

    This is the R-a reproduction: a core-only publish through a build that knows
    nothing about the Studio binding (`core_rev`). It posts the same fields the
    rc.4 Identity and Publish sections did (`pwa_step=1`, `pwa_step=5`), which the
    RC.5 shell still accepts as its historical contract, and it never touches the
    Studio option.
    """
    assert_local()
    op = login()
    page = get(op, ADMIN + '&step=1')[2].decode(errors='replace')
    hidden = Hidden(page).values
    assert '_wpnonce' in hidden, 'identity form nonce missing'
    values = dict(re.findall(r'name="(short_name|description|start|scope|lang|dir)"[^>]*value="([^"]*)"', page))
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'save', 'pwa_step': '1', 'name': name,
            'short_name': values.get('short_name') or 'App',
            'description': values.get('description', ''),
            'start': values.get('start', '/'), 'scope': values.get('scope', '/'),
            'lang': values.get('lang', 'en'), 'dir': values.get('dir', 'auto')}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    status, _, body = get(op, ADMIN, urllib.parse.urlencode(form).encode())
    text = body.decode(errors='replace')
    saved = 'Draft saved' in text or 'draft saved' in text.lower()
    page = get(op, ADMIN + '&step=5')[2].decode(errors='replace')
    hidden = Hidden(page).values
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'publish', 'pwa_step': '5'}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    status, _, body = get(op, ADMIN, urllib.parse.urlencode(form).encode())
    text = body.decode(errors='replace')
    published = published_notice(text)
    print(json.dumps({'core_publish': name, 'saved': saved, 'published': published}))
    return 0 if saved and published else 1


def replaced_media_publish(replacement):
    """Replace the 192 px icon file, select the ?v= URL and publish it."""
    assert_local()
    op = login()
    _, _, raw = get(op, '/wp-json/wp/v2/media?per_page=50&_fields=id,source_url,title')
    items = json.loads(raw)
    target = next(item for item in items if item['title']['rendered'] == 'icon192')
    old_url = target['source_url']
    attachment = target['id']

    _, _, edit = get(op, '/wp-admin/post?post=%d&action=edit' % attachment)
    match = re.search(r'id="wpgo-replace-form"[^>]*>\s*<input type="hidden" name="_wpnonce" value="([^"]+)"',
                      edit.decode(errors='replace'))
    assert match, 'no Replace media form on the attachment screen'
    boundary = '----pwaupgrade%s' % os.urandom(8).hex()
    payload = open(replacement, 'rb').read()
    name = os.path.basename(replacement)
    body = b''
    body += ('--%s\r\nContent-Disposition: form-data; name="_wpnonce"\r\n\r\n%s\r\n' % (boundary, match.group(1))).encode()
    body += ('--%s\r\nContent-Disposition: form-data; name="post_ID"\r\n\r\n%d\r\n' % (boundary, attachment)).encode()
    body += ('--%s\r\nContent-Disposition: form-data; name="replacement"; filename="%s"\r\n'
             'Content-Type: image/png\r\n\r\n' % (boundary, name)).encode() + payload + b'\r\n'
    body += ('--%s--\r\n' % boundary).encode()
    request = urllib.request.Request(BASE + '/wp-admin/media-replace', data=body, method='POST')
    request.add_header('Content-Type', 'multipart/form-data; boundary=%s' % boundary)
    try:
        with op.open(request) as response:
            status = response.status
    except urllib.error.HTTPError as error:
        status = error.code
    assert status in (200, 302), 'media replacement failed with %s' % status

    _, _, raw = get(op, '/wp-json/wp/v2/media?per_page=50&_fields=id,source_url,title')
    items = json.loads(raw)
    target = next(item for item in items if item['title']['rendered'] == 'icon192')
    new_url = target['source_url']
    assert '?v=' in new_url, 'Pursae did not version the replaced file URL: %s' % new_url

    manifest = json.loads(get(opener(), MANIFEST)[2])
    icon192 = next(i for i in manifest['icons'] if i['sizes'] == '192x192')
    icon512 = next(i for i in manifest['icons'] if i['sizes'] != '192x192')

    hidden = Hidden(get(op, ADMIN + '&step=2')[2].decode(errors='replace')).values
    assert '_wpnonce' in hidden, 'branding form nonce missing'
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'save', 'pwa_step': '2', 'pwa_inline_media': '1',
            'theme': manifest['theme_color'], 'background': manifest['background_color'],
            'display': manifest['display'], 'orientation': manifest['orientation'],
            'icon192_src': new_url, 'icon192_w': '192', 'icon192_h': '192',
            'icon512_src': icon512['src'], 'icon512_w': '512', 'icon512_h': '512'}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    status, _, page = get(op, ADMIN, urllib.parse.urlencode(form).encode())
    saved = 'Draft saved' in page.decode(errors='replace')
    hidden = Hidden(get(op, ADMIN + '&step=5')[2].decode(errors='replace')).values
    form = {'_wpnonce': hidden['_wpnonce'], 'pwa_action': 'publish', 'pwa_step': '5'}
    if 'pwa_revision' in hidden:
        form['pwa_revision'] = hidden['pwa_revision']
    status, _, page = get(op, ADMIN, urllib.parse.urlencode(form).encode())
    published = published_notice(page.decode(errors='replace'))
    after = json.loads(get(opener(), MANIFEST)[2])
    live_icon = next(i for i in after['icons'] if i['sizes'] == '192x192')['src']
    result = {'attachment': attachment, 'old_url': old_url, 'new_url': new_url, 'draft_saved': saved,
              'published': published, 'manifest_icon192': live_icon,
              'version_query_in_manifest': '?v=' in live_icon,
              'icon512': icon512['src']}
    print(json.dumps(result, indent=2))
    assert saved and published and '?v=' in live_icon, 'replaced-media publish did not reach the manifest'
    return 0


# ---------------------------------------------------------------- rc.3 Studio --
# The rc.3 Studio lives in its own option and renders through shortcodes rc.2 does
# not know. capture-studio records both options byte for byte plus every public
# page that carries a Studio surface, so a rollback and a re-upgrade can be
# compared instead of described.

STUDIO_OPTION = 'wasm:pursae-web-app:plugin_pursae_web_app_studio'
STUDIO_PAGES = ['/', '/app/', '/qr/', '/promo/']
# Per-request values and package cache-busters only (the same exhaustive list as
# tests/release/studio_scenario_b.py). Everything else is compared byte for byte.
STUDIO_NORMALISERS = [
    (re.compile(r'name="_wpnonce" value="[A-Za-z0-9_-]+"'), 'name="_wpnonce" value="[nonce]"'),
    (re.compile(r'name="pwa_revision" value="[A-Za-z0-9]+"'), 'name="pwa_revision" value="[rev]"'),
    (re.compile(r'name="pwa_studio_revision" value="[A-Za-z0-9]+"'), 'name="pwa_studio_revision" value="[rev]"'),
    (re.compile(r'nonce="[A-Za-z0-9_-]+"'), 'nonce="[nonce]"'),
    (re.compile(r'name="wpgo_ct" value="[^"]*"'), 'name="wpgo_ct" value="[token]"'),
    (re.compile(r'(/wp-content/plugins/[^"\']+)\?ver=[^"\'&]+'), r'\1?ver=[ver]'),
    (re.compile(r'(/wp-(?:admin|includes)/[^"\']+)\?ver=[^"\'&]+'), r'\1?ver=[ver]'),
]


def studio_normalise(page_text):
    for pattern, replacement in STUDIO_NORMALISERS:
        page_text = pattern.sub(replacement, page_text)
    return page_text
STUDIO_MARKERS = {
    'landing_markup': 'class="pwa-landing',
    'raw_landing_shortcode': '[pursae_web_app_landing]',
    'qr_markup': 'class="pwa-qr"',
    'raw_qr_shortcode': '[pursae_web_app_qr]',
    'banner_markup': 'data-pwa-promo-inline',
    'raw_banner_shortcode': '[pursae_web_app_banner]',
    'studio_island': 'id="pwa-studio-data"',
    'landing_stylesheet': 'css/landing.css',
    'qr_stylesheet': 'css/qr.css',
}


def studio_option():
    try:
        raw = cli('option', 'get', STUDIO_OPTION).strip()
    except SystemExit:
        return {'present': False, 'sha256': None, 'bytes': 0}
    if not raw:
        return {'present': False, 'sha256': None, 'bytes': 0}
    return {'present': True, 'sha256': sha256(raw.encode()), 'bytes': len(raw)}


def studio_capture(path):
    assert_local()
    anon = opener()
    core_raw = cli('option', 'get', OPTION).strip()
    status, headers, body = get(anon, MANIFEST)
    pages = {}
    for page in STUDIO_PAGES:
        page_status, _, page_body = get(anon, page)
        page_text = page_body.decode(errors='replace')
        pages[page] = {
            'status': page_status,
            'sha256': sha256(page_text.encode()),
            'normalised_sha256': sha256(studio_normalise(page_text).encode()),
            'markers': {name: (needle in page_text) for name, needle in STUDIO_MARKERS.items()},
        }
    core_state = json.loads(core_raw) if core_raw else {}
    snapshot = {
        'site_url': BASE,
        'core_option': {'sha256': sha256(core_raw.encode()), 'bytes': len(core_raw)},
        'studio_option': studio_option(),
        'manifest': {'status': status, 'sha256': sha256(body),
                     'identity': (json.loads(body).get('id'), json.loads(body).get('start_url'))
                     if status == 200 else None},
        'core_state': {'identity': core_state.get('identity'), 'draft_name': (core_state.get('draft') or {}).get('name'),
                       'live_name': (core_state.get('live') or {}).get('name'), 'updated': core_state.get('updated')},
        'pages': pages,
    }
    with open(path, 'w') as handle:
        json.dump(snapshot, handle, indent=1)
        handle.write('\n')
    print(json.dumps({'captured': path, 'core_option_sha256': snapshot['core_option']['sha256'],
                      'studio_option': snapshot['studio_option'],
                      'manifest_status': status, 'manifest_sha256': snapshot['manifest']['sha256'],
                      'pages': {page: {'status': data['status'],
                                       'markers': [name for name, on in data['markers'].items() if on]}
                                for page, data in pages.items()}}, indent=1))
    return 0


def studio_compare(left_path, right_path, mode):
    left = json.load(open(left_path))
    right = json.load(open(right_path))
    differences = 0

    def report(label, same, detail=''):
        nonlocal differences
        if not same:
            differences += 1
        print('%s %s%s' % ('SAME' if same else 'DIFF', label, (' — ' + detail) if detail else ''))

    report('core option bytes (state round-trip)', left['core_option']['sha256'] == right['core_option']['sha256'])
    if mode == 'capable':
        # A release that does not know a newer field drops it when it rewrites the
        # option, so the claim here is "the Studio publication is still present and
        # still complete" (bytes are reported, not required).
        report('Studio option still published', bool(left['studio_option'].get('present')) == bool(right['studio_option'].get('present')),
               '%s -> %s' % (left['studio_option'], right['studio_option']))
    else:
        report('Studio option bytes (preserved untouched)', left['studio_option'] == right['studio_option'],
               '%s -> %s' % (left['studio_option'], right['studio_option']))
    report('public manifest bytes', left['manifest']['sha256'] == right['manifest']['sha256'])
    report('locked identity', left['core_state']['identity'] == right['core_state']['identity'])

    for page in STUDIO_PAGES:
        before, after = left['pages'][page], right['pages'][page]
        print('page %s: status %s -> %s' % (page, before['status'], after['status']))
        print('  markers before: %s' % [n for n, on in before['markers'].items() if on])
        print('  markers after : %s' % [n for n, on in after['markers'].items() if on])
        if mode == 'rollback':
            # rc.2 must not render the rc.3 shortcodes, and it does not read the
            # Studio option at all: the page must not carry Studio markup, an
            # island or a Studio stylesheet.
            leaked = [n for n in ('landing_markup', 'qr_markup', 'banner_markup', 'studio_island',
                                  'landing_stylesheet', 'qr_stylesheet') if after['markers'][n]]
            report('%s: no rc.3 public surface after rollback' % page, not leaked, ','.join(leaked))
            expected_raw = [n for n in ('raw_landing_shortcode', 'raw_qr_shortcode', 'raw_banner_shortcode')
                            if before['markers'][n]]
            for name in expected_raw:
                print('  %s: rendered as raw text after rollback: %s' % (name, after['markers'][name]))
        elif mode == 'capable':
            # Rolling back or upgrading between two releases that BOTH render the
            # Studio surfaces (rc.4 <-> rc.5): the markup and the asset version
            # differ by design, so the claim is "the same surfaces are public",
            # not "the same bytes".
            report('%s: the same Studio surfaces are public' % page,
                   before['markers'] == after['markers'],
                   'before=%s after=%s' % ([n for n, on in before['markers'].items() if on],
                                           [n for n, on in after['markers'].items() if on]))
        else:
            report('%s: the rc.3 surface is back' % page,
                   before['markers'] == after['markers'],
                   'before=%s after=%s' % ([n for n, on in before['markers'].items() if on],
                                           [n for n, on in after['markers'].items() if on]))
            report('%s: page bytes identical after nonce/asset-version normalisation' % page,
                   before['normalised_sha256'] == after['normalised_sha256'])
            print('  raw sha before/after: %s / %s (per-request nonces differ)'
                  % (before['sha256'][:16], after['sha256'][:16]))

    print(json.dumps({'mode': mode, 'comparison': 'identical' if differences == 0 else 'different',
                      'differences': differences}))
    return 0 if differences == 0 else 1


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    p_capture = sub.add_parser('capture')
    p_capture.add_argument('path')
    p_compare = sub.add_parser('compare')
    p_compare.add_argument('left')
    p_compare.add_argument('right')
    p_media = sub.add_parser('replaced-media-publish')
    p_media.add_argument('replacement')
    sub.add_parser('strip-version-publish')
    p_studio_capture = sub.add_parser('capture-studio')
    p_studio_capture.add_argument('path')
    p_studio_compare = sub.add_parser('compare-studio')
    p_studio_compare.add_argument('left')
    p_studio_compare.add_argument('right')
    p_studio_compare.add_argument('--mode', default='rollback', choices=['rollback', 'reupgrade', 'capable'])
    p_core = sub.add_parser('core-publish')
    p_core.add_argument('name')
    args = parser.parse_args()
    if args.command == 'capture':
        return capture(args.path)
    if args.command == 'compare':
        return compare(args.left, args.right)
    if args.command == 'strip-version-publish':
        return strip_version_publish()
    if args.command == 'capture-studio':
        return studio_capture(args.path)
    if args.command == 'compare-studio':
        return studio_compare(args.left, args.right, args.mode)
    if args.command == 'core-publish':
        return core_publish(args.name)
    return replaced_media_publish(args.replacement)


if __name__ == '__main__':
    sys.exit(main())
