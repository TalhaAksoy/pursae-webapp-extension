// Offline tests for the Publish-tab live check (assets/js/admin-live-check.js).
// A small fake DOM supplies only the members the module uses, and fetch is
// stubbed so every request, option and rendered row can be asserted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/admin-live-check.js', import.meta.url), 'utf8');
const ORIGIN = 'https://example.test';
const PAGE = ORIGIN + '/';
const MANIFEST = ORIGIN + '/wp-json/pursae-web-app/v1/manifest';
const UPLOADS = '/wp-content/uploads/';

function png(width, height) {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

function jpeg(width, height) {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  view.setUint16(4, 11);
  bytes[6] = 8;
  view.setUint16(7, height);
  view.setUint16(9, width);
  return bytes;
}

const icon = (size, type = 'image/png') => ({src: UPLOADS + 'icon' + size + '.png', sizes: size + 'x' + size, type, purpose: 'any'});

function manifest(overrides = {}) {
  return {
    id: '/', name: 'Example App', short_name: 'Example', description: 'An example web app.',
    start_url: '/', scope: '/', display: 'standalone', orientation: 'any',
    theme_color: '#181818', background_color: '#ffffff', lang: 'en', dir: 'auto',
    icons: [icon(192), icon(512)],
    screenshots: [{src: UPLOADS + 'shot.png', sizes: '720x1280', type: 'image/png', form_factor: 'narrow', label: 'Home'}],
    prefer_related_applications: false,
    categories: ['news'],
    shortcuts: [{name: 'News', url: '/news/'}],
    ...overrides,
  };
}

const snapshot = (overrides = {}) => ({page: PAGE, manifest: MANIFEST, uploads: UPLOADS, published: true, expected: manifest(), ...overrides});

const html = body => new Response(body, {headers: {'content-type': 'text/html; charset=UTF-8'}});
const json = value => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json; charset=UTF-8'}});
const file = (bytes, type) => new Response(bytes, {headers: {'content-type': type}});
const missing = () => new Response('{"code":"web_app_not_published"}', {status: 404, headers: {'content-type': 'application/json'}});
const pageWith = links => html('<!doctype html><html><head><link rel="stylesheet" href="/site.css">' + links + '</head><body></body></html>');
const imageRoutes = (overrides = {}) => ({
  [ORIGIN + UPLOADS + 'icon192.png']: () => file(png(192, 192), 'image/png'),
  [ORIGIN + UPLOADS + 'icon512.png']: () => file(png(512, 512), 'image/png'),
  [ORIGIN + UPLOADS + 'shot.png']: () => file(png(720, 1280), 'image/png'),
  ...overrides,
});

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.type = '';
    this._text = '';
  }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); return node; }
  replaceChildren(...nodes) { this.children = [...nodes]; this._text = ''; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== handler); }
  dispatchEvent(event) { for (const handler of [...(this.listeners[event.type] || [])]) handler(event); return true; }
  click() { this.dispatchEvent({type: 'click', target: this}); }
  get textContent() { return this._text || this.children.map(child => child.textContent).join(' '); }
  set textContent(value) { this._text = String(value); this.children = []; }
}

class FakeTemplate extends FakeNode {
  constructor() { super('template'); this.content = null; }
  set innerHTML(value) {
    const nodes = [];
    for (const tag of String(value).matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
      const node = new FakeNode(tag[1]);
      for (const attribute of tag[2].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
        node.setAttribute(attribute[1].toLowerCase(), attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
      }
      nodes.push(node);
    }
    this.content = {
      querySelector: selector => selector === 'base[href]'
        ? nodes.find(node => node.tagName === 'BASE' && node.getAttribute('href') !== null) || null : null,
      querySelectorAll: selector => selector === 'link[rel]'
        ? nodes.filter(node => node.tagName === 'LINK' && node.getAttribute('rel') !== null) : [],
    };
  }
}

// Decoding is only reached after the PNG/JPEG header was validated.
const headerDecoder = async blob => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (bytes[0] === 0x89) return {width: view.getUint32(16), height: view.getUint32(20), close() {}};
  return {width: view.getUint16(9), height: view.getUint16(7), close() {}};
};

function setup({protocol = 'https:', hostname = 'example.test', data = snapshot(), routes = {}, bitmap = headerDecoder} = {}) {
  const root = new FakeNode('div');
  root.dataset.lang = 'en';
  const panel = new FakeNode('div');
  panel.dataset.pwaLiveCheck = typeof data === 'string' ? data : JSON.stringify(data);
  const button = new FakeNode('button');
  const status = new FakeNode('div');
  const results = new FakeNode('ul');
  const tabs = [0, 1, 2, 3, 4, 5].map(() => new FakeNode('button'));
  root.querySelector = selector => {
    if (selector === '[data-pwa-live-check]') return panel;
    if (selector === '#pwa-live-check') return button;
    if (selector === '#pwa-live-check-status') return status;
    if (selector === '#pwa-live-check-results') return results;
    const tab = /^\.pwa-tabs \[value="(\d)"\]$/.exec(selector);
    return tab ? tabs[Number(tab[1])] : null;
  };
  const listeners = {};
  const document = {
    querySelector: selector => selector === '#pwa-admin-screen' ? root : null,
    createElement: tag => tag.toLowerCase() === 'template' ? new FakeTemplate() : new FakeNode(tag),
    addEventListener: (type, handler) => (listeners[type] ||= []).push(handler),
    removeEventListener: (type, handler) => { listeners[type] = (listeners[type] || []).filter(item => item !== handler); },
  };
  const calls = [];
  const violation = () => (listeners.securitypolicyviolation || []).forEach(handler => handler({type: 'securitypolicyviolation', directive: 'connect-src'}));
  const fetch = async (url, options) => {
    calls.push({url: String(url), options});
    const route = routes[String(url)];
    if (!route) throw new TypeError('Failed to fetch');
    const response = typeof route === 'function' ? await route(options, {violation}) : route;
    if (response && response.status >= 300 && response.status < 400 && options.redirect === 'error') throw new TypeError('Failed to fetch');
    return response;
  };
  const location = {
    protocol, hostname, origin: protocol + '//' + hostname,
    search: '?page=pursae-web-app', href: protocol + '//' + hostname + '/wp-admin/admin?page=pursae-web-app',
  };
  const sandbox = {
    window: {}, document, location, fetch, URL, URLSearchParams, AbortController, TextDecoder, Blob, Response,
    createImageBitmap: bitmap === null ? undefined : bitmap, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(code, sandbox);
  return {api: sandbox.window.pursaeWebAppLiveCheck, document, button, status, results, panel, calls, violation, tabs};
}

const rows = harness => harness.results.children.map(item => {
  const pill = item.children.find(child => typeof child.className === 'string' && child.className.includes('pwa-pill'));
  return {text: item.textContent, pill: pill ? pill.textContent : '', action: item.children.some(child => child.tagName === 'BUTTON')};
});
const failed = harness => rows(harness).filter(row => row.pill === 'Failed');
const summary = harness => harness.status.textContent;
const imageCalls = harness => harness.calls.filter(call => call.url.startsWith(ORIGIN + UPLOADS));

test('a matching published site passes and every request is anonymous, uncached by credentials and redirect-free', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="alternate MANIFEST" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  assert.equal(failed(h).length, 0, summary(h));
  assert.match(summary(h), /Public responses match/);
  assert.deepEqual(h.calls.map(call => call.url), [PAGE, MANIFEST, ...imageCalls(h).map(call => call.url)]);
  assert.equal(h.calls.length, 5);
  for (const call of h.calls) {
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.cache, 'default');
    assert.equal(call.options.mode, 'same-origin');
    assert.equal(call.options.referrerPolicy, 'no-referrer');
    assert.ok(call.options.signal, 'request is bounded by an abort signal');
  }
  assert.ok(rows(h).some(row => row.pill === 'Passed' && /links the published manifest/.test(row.text)));
  assert.ok(rows(h).some(row => /3 images loaded with the declared sizes/.test(row.text)));
});

test('manifest links are found by rel token and resolved against an HTML base', () => {
  const h = setup();
  assert.deepEqual([...h.api.relTokens(' Alternate  MANIFEST\t')], ['alternate', 'manifest']);
  assert.deepEqual([...h.api.relTokens('manifesto')], ['manifesto']);
  const scanned = h.api.manifestLinks(h.document,
    '<base href="/sub/"><link rel="shortcut icon manifest" href="wp-json/pursae-web-app/v1/manifest"><link rel="manifesto" href="/other.json">', PAGE);
  assert.equal(scanned.base.href, ORIGIN + '/sub/');
  assert.equal(scanned.links.length, 1);
  assert.equal(scanned.links[0].url.href, ORIGIN + '/sub/wp-json/pursae-web-app/v1/manifest');
  const empty = h.api.manifestLinks(h.document, '<link rel="stylesheet" href="/a.css">', PAGE);
  assert.equal(empty.links.length, 0);
});

test('a foreign base or a different, duplicate or broken link is reported distinctly', async () => {
  const foreignBase = setup({routes: {[PAGE]: () => pageWith('<base href="https://other.test/"><link rel="manifest" href="manifest.json">'), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await foreignBase.api.run();
  assert.ok(rows(foreignBase).some(row => /different base address/.test(row.text)));
  assert.ok(rows(foreignBase).some(row => /links a different manifest/.test(row.text)));

  const duplicate = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}"><link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await duplicate.api.run();
  assert.ok(rows(duplicate).some(row => /more than one manifest link/.test(row.text)));

  const broken = setup({routes: {[PAGE]: () => pageWith('<link rel="manifest">'), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await broken.api.run();
  assert.ok(rows(broken).some(row => /no usable address/.test(row.text)));
});

test('a published page without the manifest link is a failure while the endpoint is still checked', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(''), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => row.pill === 'Failed' && /has no manifest link/.test(row.text)));
  assert.ok(rows(h).some(row => row.pill === 'Passed' && /matches the published configuration/.test(row.text)), 'endpoint is requested separately');
  assert.ok(h.calls.some(call => call.url === MANIFEST));
  assert.match(summary(h), /^Failed checks: 1/);
  assert.doesNotMatch(summary(h), /No blocking errors/);
});

test('redirects are not followed and the manifest is still requested', async () => {
  const h = setup({routes: {[PAGE]: () => new Response('', {status: 302, headers: {location: '/elsewhere'}}), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => row.pill === 'Failed' && /does not finish|request failed/.test(row.text)));
  assert.ok(rows(h).some(row => /follows no redirects|redirect/.test(row.text)));
  assert.ok(h.calls.some(call => call.url === MANIFEST));
});

test('published fields are compared structurally, including screenshot labels', async () => {
  const changed = manifest({theme_color: '#ff0000', screenshots: [{src: UPLOADS + 'shot.png', sizes: '720x1280', type: 'image/png', form_factor: 'narrow', label: 'Changed'}], categories: ['news', 'sports']});
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(changed), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => /appearance settings differ/.test(row.text)));
  assert.ok(rows(h).some(row => /screenshots differ/.test(row.text)));
  assert.ok(rows(h).some(row => /categories or shortcuts differ/.test(row.text)));
  assert.ok(imageCalls(h).length > 0, 'snapshot images are still verified');
});

test('structural comparison ignores missing versus empty arrays and cannot collide on delimiters', () => {
  const h = setup();
  const base = manifest();
  assert.deepEqual([...h.api.difference(base, base)], []);
  assert.deepEqual([...h.api.difference({...base, screenshots: []}, {...base, screenshots: undefined})], []);
  assert.deepEqual([...h.api.difference({...base, description: ''}, {...base, description: undefined})], []);
  assert.deepEqual([...h.api.difference({...base, categories: ['a|b']}, {...base, categories: ['a', 'b']})], ['categories']);
  assert.deepEqual([...h.api.difference({...base, screenshots: [{...base.screenshots[0], label: 'Other'}]}, base)], ['screenshots']);
  assert.deepEqual([...h.api.difference({...base, lang: 'tr'}, base)], ['lang']);
});

test('images are verified from the published snapshot, never from live JSON', async () => {
  const live = manifest({icons: [{src: UPLOADS + 'injected.png', sizes: '512x512', type: 'image/png', purpose: 'any'}]});
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(live), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => /live icons differ/.test(row.text)));
  assert.ok(imageCalls(h).length > 0);
  assert.ok(!h.calls.some(call => call.url.includes('injected.png')), 'live JSON never supplies a request URL');
});

test('a snapshot image outside the site uploads is rejected without a request', async () => {
  const expected = manifest({icons: [{src: '/private/icon512.png', sizes: '512x512', type: 'image/png'}], screenshots: []});
  const h = setup({data: snapshot({expected}), routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(expected)}});
  await h.api.run();
  assert.ok(rows(h).some(row => row.pill === 'Failed' && /outside this site’s uploads/.test(row.text)));
  assert.deepEqual(imageCalls(h), []);
  assert.ok(!rows(h).some(row => /were skipped/.test(row.text)), 'rejected image is not a resource-limit skip');
});

test('lookalike MIME types do not pass as manifest JSON', async () => {
 const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => file(new TextEncoder().encode(JSON.stringify(manifest())), 'application/jsonp')}});
 await h.api.run();
 assert.ok(rows(h).some(row => /did not return manifest JSON/.test(row.text)));
 assert.deepEqual(imageCalls(h), []);
});

test('image count is capped and skipped images are reported', async () => {
  const shots = Array.from({length: 16}, (_, index) => ({src: UPLOADS + 'shot' + index + '.png', sizes: '720x1280', type: 'image/png', form_factor: 'narrow', label: 'Home ' + index}));
  const expected = manifest({screenshots: shots});
  const routes = {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(expected), ...imageRoutes()};
  for (const shot of shots) routes[ORIGIN + shot.src] = () => file(png(720, 1280), 'image/png');
  const h = setup({data: snapshot({expected}), routes});
  await h.api.run();
  assert.equal(imageCalls(h).length, h.api.LIMITS.images);
  assert.ok(rows(h).some(row => /3 more images were skipped/.test(row.text)));
});

test('real image bytes, content type and header dimensions decide the image result', async () => {
  const wrongSize = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes({[ORIGIN + UPLOADS + 'icon512.png']: () => file(png(300, 300), 'image/png')})}});
  await wrongSize.api.run();
  assert.ok(rows(wrongSize).some(row => /image size differs from the manifest/.test(row.text)));

  const decoded = [];
  const notAnImage = setup({bitmap: async blob => {
    decoded.push(new Uint8Array(await blob.arrayBuffer()).byteLength);
    return {width: 1, height: 1, close() {}};
  },
    routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes({[ORIGIN + UPLOADS + 'icon512.png']: () => file(new TextEncoder().encode('plain text'), 'image/png')})}});
  await notAnImage.api.run();
  assert.ok(rows(notAnImage).some(row => /does not match its declared type/.test(row.text)));
  assert.deepEqual(decoded, [33, 33], 'only the two real PNG headers are decoded');

  const wrongType = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes({[ORIGIN + UPLOADS + 'icon512.png']: () => file(png(512, 512), 'text/plain')})}});
  await wrongType.api.run();
  assert.ok(rows(wrongType).some(row => /non-image content type/.test(row.text)));

  const h = setup();
  assert.equal(h.api.dimensions(png(720, 1280)).width, 720);
  assert.equal(h.api.dimensions(png(720, 1280)).height, 1280);
  assert.equal(h.api.dimensions(jpeg(1280, 720)).mime, 'image/jpeg');
  assert.equal(h.api.dimensions(new Uint8Array([1, 2, 3, 4])), null);
});

test('a withdrawn app with a clean page and a 404 endpoint reports no errors or warnings', async () => {
  const h = setup({data: snapshot({published: false, expected: undefined}), routes: {[PAGE]: () => pageWith(''), [MANIFEST]: missing}});
  await h.api.run();
  assert.equal(failed(h).length, 0, summary(h));
  assert.equal(rows(h).filter(row => row.pill === 'Attention').length, 0);
  assert.ok(rows(h).some(row => row.pill === 'Passed' && /withdrawn/.test(row.text)));
  assert.match(summary(h), /withdrawn/);
  assert.deepEqual(h.calls.map(call => call.url), [PAGE, MANIFEST]);
});

test('only the exact withdrawn URL counts as a stale link; another manifest is ignored', async () => {
  const stale = setup({data: snapshot({published: false, expected: undefined}), routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: missing}});
  await stale.api.run();
  assert.ok(rows(stale).some(row => row.pill === 'Failed' && /still links the withdrawn manifest/.test(row.text)));
  assert.match(summary(stale), /^Failed checks/);

  const unrelated = setup({data: snapshot({published: false, expected: undefined}), routes: {[PAGE]: () => pageWith('<link rel="manifest" href="/manifest.json?v=2">'), [MANIFEST]: missing}});
  await unrelated.api.run();
  assert.equal(failed(unrelated).length, 0, summary(unrelated));
  assert.ok(!rows(unrelated).some(row => /withdrawn manifest/.test(row.text)));
});

test('an oversized page is not parsed and the endpoint is still checked', async () => {
  const h = setup({routes: {[PAGE]: () => html('x'.repeat(600 * 1024)), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => row.pill === 'Failed' && /larger than the check limit/.test(row.text)));
  assert.ok(h.calls.some(call => call.url === MANIFEST));
});

test('plain HTTP is refused off loopback and runs only as a loopback diagnostic', async () => {
  const refused = setup({protocol: 'http:', routes: {}});
  await refused.api.run();
  assert.ok(rows(refused).some(row => row.pill === 'Failed' && /Open the site over HTTPS/.test(row.text)));
  assert.equal(refused.calls.length, 0, 'nothing is requested from an insecure non-loopback page');

  const loopback = 'http://localhost';
  const data = {page: loopback + '/', manifest: loopback + '/wp-json/pursae-web-app/v1/manifest', uploads: UPLOADS, published: true, expected: manifest()};
  const diagnostic = setup({protocol: 'http:', hostname: 'localhost', data, routes: {
    [loopback + '/']: () => pageWith(`<link rel="manifest" href="${loopback}/wp-json/pursae-web-app/v1/manifest">`),
    [loopback + '/wp-json/pursae-web-app/v1/manifest']: () => json(manifest()),
    [loopback + UPLOADS + 'icon192.png']: () => file(png(192, 192), 'image/png'),
    [loopback + UPLOADS + 'icon512.png']: () => file(png(512, 512), 'image/png'),
    [loopback + UPLOADS + 'shot.png']: () => file(png(720, 1280), 'image/png'),
  }});
  await diagnostic.api.run();
  assert.ok(rows(diagnostic).some(row => row.pill === 'Attention' && /Loopback diagnostic/.test(row.text)));
  assert.equal(failed(diagnostic).length, 0, summary(diagnostic));
  assert.match(summary(diagnostic), /No blocking errors/);
});

test('a blocked admin-page request is reported as an admin-page limitation', async () => {
  const h = setup({routes: {[PAGE]: (options, {violation}) => { violation(); throw new TypeError('blocked'); }, [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  assert.ok(rows(h).some(row => /security policy blocked/.test(row.text)));
  assert.ok(rows(h).some(row => /not a result about the live site/.test(row.text)));
});

test('a snapshot on another origin is refused before any request', async () => {
  const h = setup({data: snapshot({manifest: 'https://other.test/wp-json/pursae-web-app/v1/manifest'})});
  await h.api.run();
  assert.ok(rows(h).some(row => /does not match this page/.test(row.text)));
  assert.equal(h.calls.length, 0);
});

test('the Publish tab control starts the check and stays keyboard-usable', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  assert.equal(h.button.hidden, false);
  h.button.click();
  for (let attempt = 0; attempt < 400; attempt++) {
    if (!h.button.disabled && h.status.textContent !== 'Checking the public site…') break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(h.button.disabled, false);
  assert.match(h.button.textContent, /Check again/);
  assert.match(summary(h), /Public responses match/);
  assert.equal(h.panel.getAttribute('aria-busy'), null);
});
