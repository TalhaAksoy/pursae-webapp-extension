#!/usr/bin/env python3
"""Phase 0 capability probe: what a canvas-based designer may do under Pursae's CSP.

Runs the same checks in the plugin admin page (the Screenshot Designer's host) and on a
public page (where the banner/dialog renderer runs), with the site's enforced CSP
(fixture sets csp_mode=enforce):
  - canvas.toBlob('image/png')
  - createObjectURL(blob) in an <img>, then drawImage + toBlob again
  - data:image/svg+xml in an <img>, then drawImage + toDataURL
  - data:image/svg+xml as an <img src> on the page
  - inline <style>
Console messages (CSP violations) are recorded per context.

Usage: probe-canvas-csp.py <base-url> <admin-path> <user> <password> <out.json>
"""
import json
import sys

from playwright.sync_api import sync_playwright

CHROMIUM = '/usr/bin/chromium'
base, admin_path, user, password, out = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]

CHECKS = """
async () => {
  const out = {};
  const canvas = (size) => {
    const c = document.createElement('canvas'); c.width = c.height = size || 64;
    const x = c.getContext('2d'); x.fillStyle = '#184dab'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#fff'; x.font = 'bold 20px sans-serif'; x.fillText('QR', 8, 40);
    return c;
  };
  const toBlob = (c, type) => new Promise((res) => c.toBlob(res, type || 'image/png'));
  const load = (src) => new Promise((res) => {
    const i = new Image();
    i.onload = () => res({ok: true, w: i.naturalWidth, h: i.naturalHeight, img: i});
    i.onerror = (e) => res({ok: false, error: String(e && e.type)});
    i.src = src;
  });

  const c1 = canvas();
  const b1 = await toBlob(c1);
  out.toBlob = {ok: !!b1, type: b1 && b1.type, size: b1 && b1.size};

  const url = URL.createObjectURL(b1);
  const i1 = await load(url);
  out.blobImage = {ok: i1.ok, w: i1.w, h: i1.h, src: 'blob:'};
  if (i1.ok) {
    const c2 = document.createElement('canvas'); c2.width = i1.w; c2.height = i1.h;
    c2.getContext('2d').drawImage(i1.img, 0, 0);
    const b2 = await toBlob(c2);
    out.blobRoundTrip = {ok: !!b2, size: b2 && b2.size};
    try { out.blobRoundTrip.dataURLBytes = c2.toDataURL('image/png').length; }
    catch (e) { out.blobRoundTrip.dataURLBytes = 'tainted: ' + e.name; }
  }
  URL.revokeObjectURL(url);

  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#181818"/><rect x="8" y="8" width="16" height="16" fill="#fff"/></svg>';
  const dataURI = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const i2 = await load(dataURI);
  out.dataSVGImage = {ok: i2.ok, w: i2.w, h: i2.h};
  if (i2.ok) {
    const c3 = document.createElement('canvas'); c3.width = i2.w; c3.height = i2.h;
    c3.getContext('2d').drawImage(i2.img, 0, 0, c3.width, c3.height);
    try { out.svgToPNG = {ok: true, bytes: c3.toDataURL('image/png').length}; }
    catch (e) { out.svgToPNG = {ok: false, error: e.name}; }
  }
  const bitmap = await createImageBitmap(b1, {imageOrientation: 'from-image'}).then(
    (bmp) => ({ok: true, w: bmp.width, h: bmp.height}), (e) => ({ok: false, error: String(e)}));
  out.createImageBitmap = bitmap;

  // inline <style>: allowed by style-src 'unsafe-inline' on both surfaces
  try { const s = document.createElement('style'); s.textContent = '.studio-probe{color:#123}'; document.head.append(s); out.inlineStyle = {ok: true}; }
  catch (e) { out.inlineStyle = {ok: false, error: String(e)}; }
  // NOTE: scripts injected from this probe run through CDP, which bypasses CSP, so script
  // delivery is measured by probe-csp-script.py (a real nonced <script> in the document) instead.
  return out;
}
"""


def run(page, url, login):
    console = []
    page.on('console', lambda m: console.append({'type': m.type, 'text': m.text[:300]}))
    page.on('pageerror', lambda e: console.append({'type': 'pageerror', 'text': str(e)[:300]}))
    if login:
        page.goto(base + '/wp-login', wait_until='load')
        page.fill('input[name=log]', user)
        page.fill('input[name=pwd]', password)
        page.click('input[type=submit]')
        page.wait_for_load_state('load')
    resp = page.goto(url, wait_until='load')
    result = {'url': url, 'status': resp.status,
              'csp': resp.headers.get('content-security-policy'),
              'checks': page.evaluate(CHECKS), 'console': console}
    return result


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROMIUM, args=['--no-sandbox'])
    ctx = browser.new_context()
    admin = run(ctx.new_page(), base + admin_path, True)
    public = run(ctx.new_page(), base + '/', False)
    result = {'admin': admin, 'public': public}
    with open(out, 'w') as f:
        json.dump(result, f, indent=1, sort_keys=True)
    for name in ('admin', 'public'):
        print(name, json.dumps(result[name]['checks'], indent=1))
        print(name, 'console:', json.dumps(result[name]['console'])[:1500])
    browser.close()
