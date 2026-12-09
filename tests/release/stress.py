#!/usr/bin/env python3
"""Bounded stress run against a disposable local Pursae fixture.

Reproduces the numbers recorded for rc.1 (100 draft saves, 75 publications,
25 withdraw/republish cycles, 270 concurrent public reads) against whatever
package the fixture installed. Destructive to plugin settings: local fixtures
only. Reads the account from PWA_TEST_USER / PWA_TEST_PASSWORD and never prints
them.

Every count is measured; the final JSON line is the evidence. A non-zero exit
means at least one assertion failed and the JSON line still reports what was
observed.
"""
import html.parser
import http.cookiejar
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

base = os.getenv('PWA_TEST_URL', 'http://localhost:18829').rstrip('/')
assert urllib.parse.urlsplit(base).hostname in ('localhost', '127.0.0.1'), 'local fixture only'
user = os.environ['PWA_TEST_USER']
password = os.environ['PWA_TEST_PASSWORD']
admin = '/wp-admin/admin?page=pursae-web-app'
manifest = '/wp-json/pursae-web-app/v1/manifest'
SAVES, PUBLISHES, CYCLES, READS = 100, 75, 25, 270
failures = []


def ok(condition, message):
    if not condition:
        failures.append(message)
        print('not ok - ' + message, flush=True)
    return condition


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


def req(op, path, form=None, timeout=20):
    try:
        r = op.open(base + path, None if form is None else urllib.parse.urlencode(form).encode(), timeout=timeout)
    except urllib.error.HTTPError as e:
        r = e
    with r:
        return r.status, r.headers, r.read().decode(errors='replace')


def form_fields(op, step):
    _, _, raw = req(op, admin + '&step=%d' % step)
    hidden = Hidden(raw).values
    return hidden


def submit(op, step, data):
    hidden = form_fields(op, step)
    assert '_wpnonce' in hidden, 'admin form nonce missing on step %d' % step
    payload = {'_wpnonce': hidden['_wpnonce']}
    if 'pwa_revision' in hidden:
        payload['pwa_revision'] = hidden['pwa_revision']
    payload.update(data)
    return req(op, admin, payload)


op = opener()
req(op, '/wp-login')
req(op, '/wp-login', {'log': user, 'pwd': password, 'redirect_to': admin, 'testcookie': 1})
assert 'id="pwa-admin-screen"' in req(op, admin)[2], 'admin login failed'
before_manifest = req(urllib.request.build_opener(), manifest)[2]
before = json.loads(before_manifest)
ok(bool(before.get('icons') and before.get('screenshots')), 'fixture has a published app with icons and screenshots')

saves = 0
for i in range(SAVES):
    status, _, page = submit(op, 1, {'pwa_action': 'save', 'pwa_step': 1, 'name': 'Stress %d %s' % (i, os.urandom(2).hex()),
                                     'short_name': 'Stress', 'description': before.get('description', 'Stress draft'),
                                     'app_id': '/', 'scope': '/', 'start': '/', 'lang': 'en', 'dir': 'auto'})
    if ok(status == 200 and 'Draft saved' in page, 'draft save %d accepted' % i):
        saves += 1
    ok(req(urllib.request.build_opener(), manifest)[2] == before_manifest, 'public manifest unchanged by draft save %d' % i)

publishes = 0
for i in range(PUBLISHES):
    # An unchanged draft deliberately offers no republish action, so each
    # publication is preceded by a real draft edit (see browser check 14).
    name = 'Publish %d %s' % (i, os.urandom(2).hex())
    submit(op, 1, {'pwa_action': 'save', 'pwa_step': 1, 'name': name, 'short_name': 'Stress',
                   'description': before.get('description', 'Stress draft'), 'app_id': '/', 'scope': '/',
                   'start': '/', 'lang': 'en', 'dir': 'auto'})
    status, _, page = submit(op, 5, {'pwa_action': 'publish', 'pwa_step': 5})
    # rc.4 said "Web App configuration has been published"; the RC.5 shell
    # renders the success panel "Your app is published.".
    if ok(status == 200 and ('has been published' in page or 'Your app is published.' in page), 'publish %d accepted' % i):
        publishes += 1
    published = json.loads(req(urllib.request.build_opener(), manifest)[2])
    ok(published.get('name') == name, 'publish %d exposed the saved draft' % i)

cycles = 0
for i in range(CYCLES):
    submit(op, 0, {'pwa_action': 'unpublish_confirm', 'pwa_step': 0})
    withdrawn = req(urllib.request.build_opener(), manifest)[0]
    rewrite = submit(op, 1, {'pwa_action': 'save', 'pwa_step': 1, 'name': 'Cycle %d' % i, 'short_name': 'Cycle',
                             'description': before.get('description', 'Stress draft'), 'app_id': '/', 'scope': '/',
                             'start': '/', 'lang': 'en', 'dir': 'auto'})
    republished = submit(op, 5, {'pwa_action': 'publish', 'pwa_step': 5})
    status = req(urllib.request.build_opener(), manifest)[0]
    if ok(withdrawn == 404, 'cycle %d withdrawal withdrew the manifest (got %s)' % (i, withdrawn)) and \
       ok('Draft saved' in rewrite[2] or 'has been published' in rewrite[2] or 'Your app is published.' in rewrite[2], 'cycle %d saved a new draft' % i) and \
       ok(status == 200, 'cycle %d republished (got %s)' % (i, status)):
        cycles += 1
    ok(json.loads(req(urllib.request.build_opener(), manifest)[2]).get('id') == '/',
       'cycle %d kept the locked identity' % i)


# The documented operator recovery for a warmed page is a cache purge; the
# concurrent readers below must not be judged on a page cached mid-withdrawal.
flushed = False
if os.environ.get('PURSAE'):
    import subprocess
    flushed = subprocess.run([os.environ['PURSAE'], 'cache', 'flush'],
                             capture_output=True, text=True).returncode == 0
ok(flushed or not os.environ.get('PURSAE'), 'page cache flushed before the concurrent reads')


def read(index):
    try:
        opener_ = urllib.request.build_opener()
        status, headers, page = req(opener_, '/')
        m_status, m_headers, body = req(opener_, manifest)
        parsed = json.loads(body)
        return bool(status == 200 and 'rel="manifest"' in page.replace("'", '"')
                    and m_status == 200 and parsed.get('id') == '/'
                    and parsed.get('icons') and parsed.get('screenshots'))
    except Exception:
        return False


with ThreadPoolExecutor(max_workers=30) as pool:
    results = list(pool.map(read, range(READS)))
valid_reads = sum(1 for r in results if r)
ok(valid_reads == READS, 'all %d concurrent public reads served a linked, valid manifest (%d)' % (READS, valid_reads))

print(json.dumps({'cache_flushed': flushed, 'saves': saves, 'publishes': publishes, 'unpublish_publish_cycles': cycles,
                  'reader_requests': READS, 'reader_valid_200': valid_reads,
                  'failures': len(failures)}))
sys.exit(1 if failures else 0)
