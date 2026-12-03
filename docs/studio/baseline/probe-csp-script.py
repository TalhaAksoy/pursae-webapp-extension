#!/usr/bin/env python3
"""Phase 0 capability probe: how scripts may be delivered under the site's enforced CSP.

The site's real Content-Security-Policy header is taken from a public page and replayed on a
test document (Playwright route fulfilment) that loads three same-origin scripts in the three
ways a plugin could use:

  1. a static <script src> without nonce, as HTML a plugin returns through content:html,
  2. the same with the page's nonce attribute,
  3. a <script src> element created by a nonced inline script ("strict-dynamic" propagation).

Each script sets window.__probe[<id>], so a blocked script leaves its id missing. Console
messages carry the CSP violations. Nothing here is written by the site itself; only the CSP
header is the site's own.

Usage: probe-csp-script.py <base-url> <user> <password> <out.json>
"""
import json
import sys

from playwright.sync_api import sync_playwright

CHROMIUM = '/usr/bin/chromium'
base, user, password, out = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4]

PROBE_PATH = '/studio-csp-probe'
JS_PATH = '/wp-content/plugins/pursae-web-app/assets/js/studio-probe.js'

BODY = """<!doctype html><html><head><title>probe</title>
<script src="/wp-content/plugins/pursae-web-app/assets/js/studio-probe.js?id=static-no-nonce"></script>
<script nonce="%NONCE%" src="/wp-content/plugins/pursae-web-app/assets/js/studio-probe.js?id=static-nonce"></script>
<script nonce="%NONCE%">
  window.__probe = window.__probe || [];
  const s = document.createElement('script');
  s.src = '/wp-content/plugins/pursae-web-app/assets/js/studio-probe.js?id=dynamic-from-nonced';
  document.head.append(s);
</script>
<script>window.__probe = window.__probe || []; window.__inlineNoNonce = 1;</script>
</head><body><p>probe</p></body></html>"""


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
        ctx = browser.new_context()
        page = ctx.new_page()
        page.goto(base + '/wp-login')
        page.fill('input[name=log]', user)
        page.fill('input[name=pwd]', password)
        page.click('input[type=submit]')
        page.wait_for_load_state('load')
        ref = page.goto(base + '/', wait_until='load')
        csp = ref.headers.get('content-security-policy')
        nonce = None
        for part in (csp or '').split(';'):
            part = part.strip()
            if part.startswith('script-src'):
                for tok in part.split():
                    if tok.startswith("'nonce-"):
                        nonce = tok[len("'nonce-"):-1]
        console = []
        probe_page = ctx.new_page()
        probe_page.on('console', lambda m: console.append({'type': m.type, 'text': m.text[:240]}))
        probe_page.on('pageerror', lambda e: console.append({'type': 'pageerror', 'text': str(e)[:240]}))

        probe_js = ("window.__probe = window.__probe || [];"
                    "window.__probe.push(new URL(document.currentScript.src).searchParams.get('id'));")

        def route(r):
            if r.request.url.endswith(PROBE_PATH):
                r.fulfill(status=200, content_type='text/html; charset=UTF-8',
                          body=BODY.replace('%NONCE%', nonce or 'none'), headers={'Content-Security-Policy': csp})
            elif 'studio-probe.js' in r.request.url:
                r.fulfill(status=200, content_type='text/javascript', body=probe_js,
                          headers={'Cache-Control': 'no-store'})
            else:
                r.continue_()

        probe_page.route('**/*', route)
        probe_page.goto(base + PROBE_PATH, wait_until='load')
        probe_page.wait_for_timeout(500)
        result = {
            'csp': csp,
            'nonce_found': bool(nonce),
            'probe_log': probe_page.evaluate('window.__probe || null'),
            'inline_no_nonce_ran': probe_page.evaluate('window.__inlineNoNonce || null'),
            'console': console,
        }
        with open(out, 'w') as f:
            json.dump(result, f, indent=1, sort_keys=True)
        print(json.dumps(result, indent=1))
        browser.close()


main()
