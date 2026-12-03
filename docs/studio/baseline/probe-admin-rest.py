#!/usr/bin/env python3
"""Phase 0 capability probe: can a plugin admin page's JavaScript save a canvas PNG to
the Media Library through core REST with the administrator's cookie?

The script signs in on a disposable fixture, opens the plugin's own admin page, records
which REST-nonce sources the page exposes, then performs three uploads from the admin
origin: (1) with the nonce read from admin-ajax?action=rest-nonce, (2) with no nonce,
(3) with a random nonce. Only (1) may succeed.

Usage: probe-admin-rest.py <base-url> <admin-path> <user> <password> <out.json>
"""
import json
import sys

from playwright.sync_api import sync_playwright

CHROMIUM = '/usr/bin/chromium'
base, admin_path, user, password, out = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]

PROBE = """
async () => {
  const out = {globals: {}, restNonce: null, uploads: []};
  out.globals.wpApiSettings = typeof window.wpApiSettings;
  out.globals.wp = typeof window.wp;
  out.globals.apiFetchNonce = (window.wp && window.wp.apiFetch && window.wp.apiFetch.nonceMiddleware)
     ? String(window.wp.apiFetch.nonceMiddleware.nonce).slice(0, 6) + '…' : null;
  out.globals.cfg = window.__pursaeProbeConfig || null;
  const r = await fetch('/wp-admin/admin-ajax?action=rest-nonce', {credentials: 'same-origin'});
  out.restNonceStatus = r.status;
  out.restNonce = (await r.text()).trim();

  const png = await new Promise((res) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d'); x.fillStyle = '#184dab'; x.fillRect(0, 0, 64, 64);
    x.fillStyle = '#23c2a1'; x.font = 'bold 20px sans-serif'; x.fillText('P0', 12, 40);
    c.toBlob(res, 'image/png');
  });
  out.blob = {type: png.type, size: png.size};
  const attempt = async (label, nonce) => {
    const fd = new FormData();
    fd.append('file', png, 'studio-probe-' + label + '.png');
    fd.append('title', 'studio-probe-' + label);
    const headers = nonce ? {'X-WP-Nonce': nonce} : {};
    const res = await fetch('/wp-json/wp/v2/media', {method: 'POST', body: fd, headers, credentials: 'same-origin'});
    let body = null;
    try { body = await res.json(); } catch (e) { body = {parse: 'failed'}; }
    out.uploads.push({label, status: res.status,
      id: body && body.id, source_url: body && body.source_url, mime: body && body.mime_type,
      sizes: body && body.media_details && Object.keys(body.media_details.sizes || {}),
      code: body && body.code, message: body && body.message});
  };
  await attempt('with-nonce', out.restNonce);
  await attempt('no-nonce', null);
  await attempt('bad-nonce', 'deadbeef00');
  return out;
}
"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = browser.new_context()
    page = ctx.new_page()
    console = []
    page.on('console', lambda m: console.append({'type': m.type, 'text': m.text}))
    page.on('pageerror', lambda e: console.append({'type': 'pageerror', 'text': str(e)}))
    page.goto(base + '/wp-login', wait_until='load')
    page.fill('input[name=log]', user)
    page.fill('input[name=pwd]', password)
    page.click('input[type=submit]')
    page.wait_for_load_state('load')
    resp = page.goto(base + admin_path, wait_until='load')
    result = {'admin_status': resp.status, 'admin_url': page.url, 'csp_header': resp.headers.get('content-security-policy'),
              'csp_report_only': resp.headers.get('content-security-policy-report-only'),
              'cache_control': resp.headers.get('cache-control'), 'console': console}
    result['html_bytes'] = len(page.content())
    result['probe'] = page.evaluate(PROBE)
    result['console_after'] = console
    with open(out, 'w') as f:
        json.dump(result, f, indent=1, sort_keys=True)
    print(json.dumps(result['probe'], indent=1))
    print('console:', json.dumps(result['console'], indent=1)[:2000])
    browser.close()
