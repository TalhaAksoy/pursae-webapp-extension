#!/usr/bin/env python3
"""Destructive to plugin settings. Run only on a disposable Pursae fixture.
Start a fresh site, install/activate the signed ZIP with all declared grants,
import icon192.png/icon512.png/mobile.png/desktop.png at their configured sizes.
Read the fixture account via PWA_TEST_USER and PWA_TEST_PASSWORD (not logged).
"""
import html.parser
import http.cookiejar
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

base = os.getenv('PWA_TEST_URL', 'http://localhost:18829')
assert urllib.parse.urlsplit(base).hostname in ('localhost', '127.0.0.1'), 'local fixture only'
user = os.environ['PWA_TEST_USER']
password = os.environ['PWA_TEST_PASSWORD']
slug = 'pursae-web-app'
admin = '/wp-admin/admin?page=' + slug
manifest = '/wp-json/' + slug + '/v1/manifest'
checks = 0


def expect(value, message):
    global checks
    assert value, message
    checks += 1
    print(f'ok {checks} - {message}', flush=True)


def client():
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


class Inputs(html.parser.HTMLParser):
    def __init__(self, page):
        super().__init__()
        self.values = {}
        self.feed(page)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'input' and a.get('type') == 'hidden' and 'name' in a:
            self.values[a['name']] = a.get('value', '')


def req(op, path, form=None):
    try:
        r = op.open(base + path, None if form is None else urllib.parse.urlencode(form).encode(), timeout=12)
    except urllib.error.HTTPError as e:
        r = e
    with r:
        return r.status, r.headers, r.read().decode(), r.url


def post(op, page, form):
    _, _, raw, _ = req(op, page)
    hidden = Inputs(raw).values
    assert '_wpnonce' in hidden, 'plugin form nonce not found'
    form.update({k: v for k, v in hidden.items() if k in ('_wpnonce', '_wp_http_referer', 'option_page', 'action', 'pwa_revision')})
    return req(op, admin, form)


anon = client()
admin_op = client()
if not any(flag in sys.argv for flag in ('--subscriber', '--withdraw-only', '--stale')):
    expect(req(anon, manifest)[0] == 404, 'unpublished manifest is 404')
expect('/wp-login' in req(anon, admin)[3] or req(anon, admin)[0] == 403, 'anonymous admin access denied')
req(admin_op, '/wp-login')
_, _, raw, final = req(admin_op, '/wp-login', {'log': user, 'pwd': password, 'redirect_to': admin, 'testcookie': 1})
if '--subscriber' in sys.argv:
    status, _, page, redirected = req(admin_op, admin)
    expect('/wp-login' not in final and 'pwa_step' not in page and (status == 403 or redirected == base + '/'), 'authenticated subscriber cannot access the admin setup')
    sys.exit(0)
expect('pwa_step' in raw and '/wp-login' not in final, 'signed-in admin sees setup')
if '--stale' in sys.argv:
    _, _, form_page, _ = req(admin_op, admin+'&step=1')
    old = Inputs(form_page).values
    from time import time_ns
    first_name = f'Fixture tab A {time_ns()}'
    data = {'pwa_action':'save','pwa_step':'1','name':first_name,'short_name':'Fixture','description':'Draft only','app_id':'/','scope':'/','start':'/','lang':'en','dir':'auto'}
    original = req(anon, manifest)
    _, _, result, _ = req(admin_op, admin, {'_wpnonce':old['_wpnonce'], 'pwa_revision':old['pwa_revision']} | data)
    expect('Draft saved' in result, 'fresh editor form saves')
    _, _, result, _ = req(admin_op, admin, {'_wpnonce':old['_wpnonce'], 'pwa_revision':old['pwa_revision']} | data | {'name':'Fixture tab B'})
    expect('another tab or session' in result and first_name in result, 'stale form cannot overwrite the latest draft')
    expect(req(anon, manifest)[2] == original[2], 'stale edit leaves published bytes unchanged')
    sys.exit(0)
if '--withdraw-only' in sys.argv:
    expect(req(anon, manifest)[0] == 200, 'published at start of withdrawal check')
    post(admin_op, admin, {'pwa_action': 'unpublish', 'pwa_step': 0})
    expect(req(anon, manifest)[0] == 200, 'first unpublish action only asks for confirmation')
    post(admin_op, admin, {'pwa_action': 'unpublish_confirm', 'pwa_step': 0})
    expect(req(anon, manifest)[0] == 404, 'unpublishing withdraws manifest')
    sys.exit(0)
expect(req(admin_op, admin, {'pwa_action': 'publish', 'pwa_step': 5})[0] == 403, 'missing CSRF nonce rejected')
_, _, raw, _ = post(admin_op, admin+'&step=5', {'pwa_action':'publish','pwa_step':5})
expect('Needs attention' in raw, 'missing icons prevent publishing')
_, _, raw, _ = req(admin_op, '/wp-json/wp/v2/media?per_page=50&_fields=source_url,title')
images = {v['title']['rendered']: v['source_url'] for v in json.loads(raw)}
selected = {key: images[name] for key, name in {'icon192':'icon192','icon512':'icon512','mobile_1':'mobile','desktop_1':'desktop'}.items()}
status, _, raw, _ = post(admin_op, admin+'&step=2', {'pwa_action':'save','pwa_step':2,'pwa_inline_media':1,'theme':'#181818','background':'#ffffff','display':'standalone','orientation':'any','icon192_src':selected['icon192'],'icon192_w':192,'icon192_h':192,'icon512_src':selected['icon512'],'icon512_w':512,'icon512_h':512})
expect(status == 200 and 'icon192.png' in raw, 'branding tab retains selected attachments')
_, _, raw, _ = post(admin_op, admin+'&step=1', {'pwa_action':'next','pwa_step':1,'name':'Pursae Test App','short_name':'Test App','description':'Browser-owned install metadata, verified on the test site.','app_id':'/','scope':'/','start':'/','lang':'en','dir':'auto'})
expect('Draft saved' in raw, 'wizard draft persists')
_, _, raw, _ = post(admin_op, admin+'&step=3', {'pwa_action':'next','pwa_step':3,'mobile_1_src':selected['mobile_1'],'mobile_1_w':'720','mobile_1_h':'1280','mobile_1_label':'Mobile preview','desktop_1_src':selected['desktop_1'],'desktop_1_w':'1280','desktop_1_h':'720','desktop_1_label':'Desktop preview'})
expect('Draft saved' in raw, 'screenshot metadata persists')
_, _, raw, _ = post(admin_op, admin+'&step=4', {'pwa_action':'next','pwa_step':4,'categories':'News, entertainment','shortcut_1_name':'Latest','shortcut_1_url':'/category/news/'})
expect('Draft saved' in raw, 'optional application shortcuts and categories persist')
req(anon, '/')
_, _, raw, _ = post(admin_op, admin+'&step=5', {'pwa_action':'publish','pwa_step':5})
# rc.2/rc.3/rc.4 render "Web App configuration has been published"; the RC.5 shell
# renders the success panel "Your app is published.". This script also runs against
# the frozen older packages (scenario B, the reference measurement), so both are
# accepted and nothing else is.
expect('Your app is published.' in raw or 'Web App configuration has been published' in raw,
       'publish accepts valid draft')
status, headers, raw, _ = req(anon, manifest)
expect(status == 200 and headers.get_content_type() == 'application/json' and 'no-cache' in headers['Cache-Control'], 'public manifest has JSON and revalidation headers')
m = json.loads(raw)
expect(m['name'] == 'Pursae Test App' and m['id'] == '/' and m['start_url'] == '/', 'manifest identity')
expect([i['sizes'] for i in m['icons']] == ['192x192','512x512'], 'manifest icon variants')
expect([i['form_factor'] for i in m['screenshots']] == ['narrow','wide'], 'manifest has both richer install screenshot groups')
expect(m['categories'] == ['news', 'entertainment'] and m['shortcuts'] == [{'name':'Latest','url':'/category/news/'}], 'manifest exposes validated shortcuts and categories')
for image in m['icons'] + m['screenshots']:
    with anon.open(base + image['src'], timeout=10) as r:
        expect(r.status == 200 and r.headers.get_content_type() == image['type'], 'media route serves '+image['sizes'])
_, headers, raw, _ = req(anon, '/')
print('cache observation before explicit purge:', headers.get('X-Wpgo-Cache'), 'manifest linked:', manifest in raw, flush=True)
if '--unpublish' in sys.argv:
    post(admin_op, admin, {'pwa_action':'unpublish_confirm','pwa_step':0})
    expect(req(anon,manifest)[0] == 404, 'unpublishing withdraws manifest')
