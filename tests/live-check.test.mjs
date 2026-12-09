// Offline tests for the Publish-tab live check (assets/js/admin-live-check.js).
// A small fake DOM supplies only the members the module uses, and fetch is
// stubbed so every request, option and rendered row can be asserted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/admin-live-check.js', import.meta.url), 'utf8');
// The live check delegates the Media Library URL rule to the shared validator.
const mediaCode = fs.readFileSync(new URL('../assets/js/media-url.js', import.meta.url), 'utf8');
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
  const publish = new FakeNode('button');
  publish.setAttribute('name', 'pwa_action');
  publish.setAttribute('value', 'publish');
  root.querySelector = selector => {
    if (selector === '[data-pwa-live-check]') return panel;
    if (selector === '#pwa-live-check') return button;
    if (selector === '#pwa-live-check-status') return status;
    if (selector === '#pwa-live-check-results') return results;
    if (selector === '[name="pwa_action"][value="publish"]') return publish;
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
  vm.runInNewContext(mediaCode, sandbox);
  vm.runInNewContext(code, sandbox);
  return {api: sandbox.window.pursaeWebAppLiveCheck, document, button, status, results, panel, calls, violation, tabs, publish};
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
  // The normal pass is unchanged: page, endpoint, then the snapshot images.
  const normal = h.calls.filter(call => call.options.cache === 'default');
  assert.deepEqual(normal.map(call => call.url), [PAGE, MANIFEST, ...imageCalls(h).map(call => call.url)]);
  assert.equal(normal.length, 5);
  // The fresh pass revalidates the two decisive URLs only: same URLs, no query
  // cache buster and no second image byte budget.
  const fresh = h.calls.filter(call => call.options.cache !== 'default');
  assert.deepEqual(fresh.map(call => call.url), [PAGE, MANIFEST]);
  for (const call of h.calls) {
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.mode, 'same-origin');
    assert.equal(call.options.referrerPolicy, 'no-referrer');
    assert.ok(call.options.signal, 'request is bounded by an abort signal');
  }
  for (const call of normal) assert.equal(call.options.cache, 'default');
  for (const call of fresh) assert.equal(call.options.cache, 'no-cache');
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
  // The normal pass and the fresh pass each request the page and the endpoint.
  assert.deepEqual(h.calls.filter(call => call.options.cache === 'default').map(call => call.url), [PAGE, MANIFEST]);
  assert.deepEqual(h.calls.filter(call => call.options.cache === 'no-cache').map(call => call.url), [PAGE, MANIFEST]);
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

// --- Normal versus fresh request: one outcome row per classification --------

const VERDICTS = /answers normally, including a fresh request|browser’s cache likely held|server-side cache may still hold|endpoint answers but the public HTML links no manifest|normal and the fresh request disagree|state could not be determined/;
const verdictRows = harness => rows(harness).filter(row => VERDICTS.test(row.text));

test('classification (a): normal and fresh both match the publication', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Passed');
  assert.match(verdict[0].text, /both returned the published configuration/);
  assert.match(summary(h), /Public responses match/);
});

test('classification (b): a stale normal response with a fresh match points at the browser cache', async () => {
  const h = setup({routes: {
    [PAGE]: options => options.cache === 'no-cache' ? pageWith(`<link rel="manifest" href="${MANIFEST}">`) : pageWith(''),
    [MANIFEST]: options => options.cache === 'no-cache' ? json(manifest()) : json(manifest({name: 'Old name'})),
    ...imageRoutes(),
  }});
  await h.api.run();
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Attention');
  assert.match(verdict[0].text, /browser’s cache likely held an old copy/);
  assert.match(verdict[0].text, /seen only in the normal request/);
  assert.match(verdict[0].text, /server-side cache may be involved as well/);
  assert.ok(verdict[0].action, 'the outcome row offers to check again');
  assert.doesNotMatch(verdict[0].text, /is holding an old copy/);
});

test('classification (c): two stale responses point at a server-side cache only as a possibility', async () => {
  // The route remembers which pass asked, so the test proves both passes really
  // received the stale copy instead of assuming it.
  const served = [];
  const h = setup({routes: {
    [PAGE]: options => { served.push('page:' + options.cache); return pageWith(''); },
    [MANIFEST]: options => { served.push('manifest:' + options.cache); return json(manifest({name: 'Old name'})); },
    ...imageRoutes(),
  }});
  await h.api.run();
  assert.deepEqual(served, ['page:default', 'manifest:default', 'page:no-cache', 'manifest:no-cache'], 'both passes were served the stale copy');
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Failed');
  assert.match(verdict[0].text, /server-side cache may still hold an old page/);
  assert.match(verdict[0].text, /may still hold an old copy/);
  assert.match(verdict[0].text, /Pursae Cache, a reverse proxy or a CDN/);
});

test('classification (d): an answering endpoint with no manifest link in either pass is reported separately', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(''), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Attention');
  assert.match(verdict[0].text, /endpoint answers but the public HTML links no manifest/);
  assert.match(verdict[0].text, /contains no manifest link either time|no manifest link either time|no manifest link/);
});

test('classification (e): an unreadable fresh response cannot be turned into a cache verdict', async () => {
  const h = setup({routes: {
    [PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`),
    [MANIFEST]: options => { if (options.cache === 'no-cache') throw new TypeError('Failed to fetch'); return json(manifest()); },
    ...imageRoutes(),
  }});
  await h.api.run();
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Info');
  assert.match(verdict[0].text, /cache state could not be determined/);
  assert.match(summary(h), /could not settle whether a cache holds an old copy/);
});

test('classification (f): normal ok but fresh stale is reported as inconsistent, not as both stale', async () => {
  // A proxy, CDN or load balancer can answer the two passes differently, or the
  // publication can change between them. The pair must not be called stale.
  const h = setup({routes: {
    [PAGE]: options => options.cache === 'no-cache' ? pageWith('') : pageWith(`<link rel="manifest" href="${MANIFEST}">`),
    [MANIFEST]: () => json(manifest()),
    ...imageRoutes(),
  }});
  await h.api.run();
  const verdict = verdictRows(h);
  assert.equal(verdict.length, 1, 'exactly one outcome row');
  assert.equal(verdict[0].pill, 'Info');
  assert.match(verdict[0].text, /normal and the fresh request disagree/);
  assert.match(verdict[0].text, /normal request matched the published configuration, but the revalidated \(fresh\) request did not/);
  assert.match(verdict[0].text, /different caches or servers may be returning different copies/i);
  assert.match(verdict[0].text, /cannot determine which copy is current/);
  assert.doesNotMatch(verdict[0].text, /Both the normal and the fresh request returned an outdated/);
  assert.doesNotMatch(verdict[0].text, /server-side cache may still hold/);
  assert.ok(verdict[0].action, 'the outcome row offers to check again');
  assert.match(summary(h), /^The normal and the fresh request disagreed/);
  assert.doesNotMatch(summary(h), /Public responses match/);
});

test('the fresh pass revalidates the snapshot URLs and adds no query string', async () => {
  const h = setup({routes: {[PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(manifest()), ...imageRoutes()}});
  await h.api.run();
  const fresh = h.calls.filter(call => call.options.cache === 'no-cache');
  assert.deepEqual(fresh.map(call => call.url), [PAGE, MANIFEST]);
  for (const call of fresh) {
    assert.equal(call.options.method, 'GET');
    assert.equal(call.options.mode, 'same-origin');
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.referrerPolicy, 'no-referrer');
    assert.ok(call.options.signal, 'the fresh request is bounded too');
  }
  for (const call of h.calls) assert.equal(new URL(call.url).search, '', 'no cache-buster query is added');
});

test('cache headers are shown as escaped text and never as markup', async () => {
  const injected = '<img src=x onerror="alert(1)">';
  const h = setup({routes: {
    [PAGE]: () => new Response('<!doctype html><html><head><link rel="manifest" href="' + MANIFEST + '"></head></html>', {headers: {
      'content-type': 'text/html', 'cache-control': injected, 'age': '12', 'x-wpgo-cache': 'hit',
      'cf-cache-status': 'HIT', 'etag': '"abc"', 'last-modified': 'Wed, 01 Jan 2026 00:00:00 GMT', 'date': 'Wed, 01 Jan 2026 00:00:10 GMT',
    }}),
    [MANIFEST]: () => new Response(JSON.stringify(manifest()), {headers: {'content-type': 'application/json', 'x-cache': 'HIT from proxy'}}),
    ...imageRoutes(),
  }});
  await h.api.run();
  const shown = rows(h).find(row => /Cache headers · normal request/.test(row.text));
  assert.ok(shown, 'the normal pass headers are shown');
  assert.match(shown.text, /Cache-Control: <img src=x onerror="alert\(1\)">/);
  assert.match(shown.text, /X-WPGo-Cache: hit/);
  assert.match(shown.text, /CF-Cache-Status: HIT/);
  assert.match(shown.text, /Age: 12/);
  assert.match(shown.text, /X-Cache: HIT from proxy/);
  assert.ok(rows(h).some(row => /Cache headers · fresh request/.test(row.text)), 'the fresh pass headers are shown');
  const tags = [];
  const walk = node => { if (node.tagName) tags.push(node.tagName); for (const child of node.children || []) walk(child); };
  walk(h.results);
  assert.ok(!tags.includes('IMG') && !tags.includes('SCRIPT'), 'header text never becomes an element');
  assert.equal(h.api.cacheHeaders({headers: {get: name => name === 'cache-control' ? 'a\u0000b\nc' : null}}), 'Cache-Control: a b c');
  assert.equal(h.api.cacheHeaders({headers: {get: name => name === 'cache-control' ? 'x'.repeat(500) : null}}), 'Cache-Control: ' + 'x'.repeat(120) + '…');
  assert.equal(h.api.cacheHeaders(null), '');
  assert.equal(h.api.cacheHeaders({headers: {get: name => name === 'x-wpgo-cache' ? '' : null}}), '');
});

// --- Media Library file versions (?v=) on image URLs ------------------------

test('a Media Library file version is accepted on image URLs and nothing more is', async () => {
  const h = setup();
  for (const search of ['', '?v=123', '?v=m9x2k4ab', '?v=A0._-z', '?v=' + 'a'.repeat(40)]) {
    assert.equal(h.api.imageQuery(search), true, search);
  }
  for (const search of ['?v=', '?v=1&v=2', '?v=1&x=2', '?x=2&v=1', '?token=abc', '?auth=token',
    '?X-Amz-Signature=abc', '?V=1', '?v=%31', '?v=a%20b', '?v=a b', '?v=1#x', '?v=' + 'a'.repeat(41)]) {
    assert.equal(h.api.imageQuery(search), false, search);
  }

  const versioned = manifest({
    icons: [{src: UPLOADS + 'icon192.png?v=m9x2k4ab', sizes: '192x192', type: 'image/png'}, {src: UPLOADS + 'icon512.png', sizes: '512x512', type: 'image/png'}],
    screenshots: [{src: UPLOADS + 'shot.png?v=abc.1-2_3', sizes: '720x1280', type: 'image/png', form_factor: 'narrow', label: 'Home'}],
  });
  const ok = setup({data: snapshot({expected: versioned}), routes: {
    [PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`),
    [MANIFEST]: () => json(versioned),
    [ORIGIN + UPLOADS + 'icon192.png?v=m9x2k4ab']: () => file(png(192, 192), 'image/png'),
    [ORIGIN + UPLOADS + 'icon512.png']: () => file(png(512, 512), 'image/png'),
    [ORIGIN + UPLOADS + 'shot.png?v=abc.1-2_3']: () => file(png(720, 1280), 'image/png'),
  }});
  await ok.api.run();
  assert.equal(failed(ok).length, 0, summary(ok));
  assert.ok(!rows(ok).some(row => /outside this site’s uploads/.test(row.text)));
  assert.ok(ok.calls.some(call => call.url === ORIGIN + UPLOADS + 'icon192.png?v=m9x2k4ab'), 'the version is kept, never stripped');
  assert.ok(rows(ok).some(row => /3 images loaded with the declared sizes/.test(row.text)));

  for (const src of [UPLOADS + 'icon192.png?v=1&x=2', UPLOADS + 'icon192.png?token=abc', UPLOADS + 'icon192.png?v=', UPLOADS + 'icon192.png?V=1', UPLOADS + 'icon192.png?v=%31']) {
    const expected = manifest({icons: [{src, sizes: '192x192', type: 'image/png'}, icon(512)], screenshots: []});
    const bad = setup({data: snapshot({expected}), routes: {
      [PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`), [MANIFEST]: () => json(expected), ...imageRoutes(),
    }});
    await bad.api.run();
    assert.ok(rows(bad).some(row => row.pill === 'Failed' && /outside this site’s uploads/.test(row.text)), src);
    assert.ok(!bad.calls.some(call => call.url.startsWith(ORIGIN + UPLOADS + 'icon192.png?')), 'no request for ' + src);
  }
});

// --- RC.5 §18 D: the landing destination of a QR "landing" target ------------

const LANDING = ORIGIN + '/app/';
const landing = body => new Response(body, {headers: {'content-type': 'text/html; charset=UTF-8'}});
// A redirect is answered by the fetch layer; the fake reports the final URL the
// way a browser does after following it.
const redirected = (finalURL, body = '') => {
  const response = new Response(body, {headers: {'content-type': 'text/html; charset=UTF-8'}});
  Object.defineProperty(response, 'url', {value: finalURL});
  return response;
};
const landingPage = `<!doctype html><html><body><section class="pwa-landing" data-pwa-landing-template="minimal">Get the app</section></body></html>`;
const landingSnapshot = (overrides = {}) => snapshot({landing: {url: LANDING, marker: 'data-pwa-landing-template', scope: 'published', ...overrides}});
const landingRoutes = (overrides = {}) => ({
  [PAGE]: () => pageWith(`<link rel="manifest" href="${MANIFEST}">`),
  [MANIFEST]: () => json(manifest()),
  ...imageRoutes(),
  ...overrides,
});

test('the landing destination is verified with one anonymous request that follows redirects', async () => {
  const h = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => landing(landingPage)})});
  await h.api.run();
  assert.equal(failed(h).length, 0, summary(h));
  assert.ok(rows(h).some(row => row.pill === 'Passed' && /landing page answers and contains the landing component/.test(row.text)));
  const call = h.calls.find(item => item.url === LANDING);
  assert.ok(call, 'the landing page was requested');
  assert.equal(call.options.credentials, 'omit');
  assert.equal(call.options.mode, 'same-origin');
  assert.equal(call.options.referrerPolicy, 'no-referrer');
  assert.equal(call.options.redirect, 'follow');
  assert.equal(call.options.cache, 'no-cache');
  for (const other of h.calls.filter(item => item.url !== LANDING)) assert.equal(other.options.redirect, 'error');
  assert.equal(h.publish.disabled, false, 'a verified landing page does not block publishing');
});

test('a missing, redirected, component-less landing page fails and blocks the publish control', async () => {
  const missing404 = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => new Response('not found', {status: 404, headers: {'content-type': 'text/html'}})})});
  await missing404.api.run();
  assert.ok(rows(missing404).some(row => row.pill === 'Failed' && /landing page did not respond normally/.test(row.text)));
  assert.ok(rows(missing404).some(row => /HTTP 404/.test(row.text)));
  assert.equal(missing404.publish.disabled, true);
  assert.equal(missing404.publish.getAttribute('aria-disabled'), 'true');

  const moved = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => redirected(ORIGIN + '/elsewhere/', landingPage)})});
  await moved.api.run();
  assert.ok(rows(moved).some(row => row.pill === 'Failed' && /redirects to a different address/.test(row.text)));
  assert.match(summary(moved), /Failed checks/);
  assert.equal(moved.publish.disabled, true);

  const bare = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => landing('<!doctype html><html><body><p>No app here.</p></body></html>')})});
  await bare.api.run();
  assert.ok(rows(bare).some(row => row.pill === 'Failed' && /does not contain the landing component/.test(row.text)));
  assert.equal(bare.publish.disabled, true);

  const offline = setup({data: landingSnapshot(), routes: landingRoutes()});
  await offline.api.run();
  assert.ok(rows(offline).some(row => row.pill === 'Failed' && /landing page could not be loaded/.test(row.text)));
  assert.equal(offline.publish.disabled, true);
});

test('a later passing run unblocks publishing, and no landing target means no landing request', async () => {
  const routes = landingRoutes({[LANDING]: () => landing('<!doctype html><html><body><p>No app here.</p></body></html>')});
  const h = setup({data: landingSnapshot(), routes});
  await h.api.run();
  assert.equal(h.publish.disabled, true);
  // The administrator fixes the page and checks again on the same screen.
  h.panel.dataset.pwaLiveCheck = JSON.stringify(landingSnapshot());
  routes[LANDING] = () => landing(landingPage);
  await h.api.run();
  assert.equal(h.publish.disabled, false);
  assert.equal(h.publish.getAttribute('aria-disabled'), null);

  // A snapshot without a landing target (QR target=home, or no landing QR) never
  // requests the landing page and never touches the publish control.
  const home = setup({routes: landingRoutes()});
  await home.api.run();
  assert.ok(!home.calls.some(call => call.url === LANDING));
  assert.equal(home.publish.disabled, false);
});

test('a trailing slash or a case-only normalisation is the same destination (R-b)', async () => {
  const variants = [ORIGIN + '/app', ORIGIN + '/App/', ORIGIN + '/app//'];
  for (const final of variants) {
    const h = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => redirected(final, landingPage)})});
    await h.api.run();
    assert.equal(failed(h).length, 0, final + ': ' + summary(h));
    assert.ok(rows(h).some(row => row.pill === 'Passed' && /landing page answers and contains the landing component/.test(row.text)), final);
    assert.equal(h.publish.disabled, false, final + ': a normalised address must not block publishing');
  }
});

test('a same-origin redirect names the address to use and still blocks publishing (R-b)', async () => {
  const h = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => redirected(ORIGIN + '/en/app/', landingPage)})});
  await h.api.run();
  const row = rows(h).find(item => item.pill === 'Failed' && /redirects to a different address/.test(item.text));
  assert.ok(row, 'the redirect was not reported: ' + summary(h));
  // The precise way forward: the address that answers, ready to paste.
  assert.match(row.text, /redirects to \/en\/app\/ — use that address/, row.text);
  assert.equal(h.publish.disabled, true, 'the publish control stays blocked until the address is verified');
  // Nothing is adopted silently: the snapshot still carries the entered URL.
  assert.equal(rows(h).some(item => /\/en\/app\//.test(item.text) && item.pill === 'Passed'), false);
});

test('a query-string redirect is a real difference, not a normalisation (R-b)', async () => {
  const h = setup({data: landingSnapshot(), routes: landingRoutes({[LANDING]: () => redirected(ORIGIN + '/app/?lang=en', landingPage)})});
  await h.api.run();
  assert.ok(rows(h).some(row => row.pill === 'Failed' && /redirects to a different address/.test(row.text)));
  assert.match(rows(h).map(row => row.text).join(' '), /\/app\/\?lang=en/);
  assert.equal(h.publish.disabled, true);
});

test('the landing URL must stay on this origin before anything is requested', async () => {
  const foreign = setup({data: landingSnapshot({url: 'https://other.test/app/'}), routes: landingRoutes({[LANDING]: () => landing(landingPage)})});
  await foreign.api.run();
  assert.ok(rows(foreign).some(row => row.pill === 'Failed' && /landing page address cannot be checked here/.test(row.text)));
  assert.ok(!foreign.calls.some(call => call.url.includes('other.test')));
  assert.equal(foreign.publish.disabled, true);
});
