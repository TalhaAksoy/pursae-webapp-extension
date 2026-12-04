// Pure helpers of the Phase 4 "Landing page" admin tab:
// assets/js/landing-admin-lib.js (slug/path rules, core REST page response
// handling). The DOM/fetch half is exercised by
// tests/studio-landing-browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/landing-admin-lib.js', import.meta.url), 'utf8');
function load() {
  const context = {};
  context.globalThis = context;
  vm.runInNewContext(code, context);
  return context.PursaeLandingLib;
}
const lib = load();

test('slug accepts WordPress-style lowercase slugs', () => {
  for (const value of ['app', 'my-app', 'a1', 'a-b-c', '2026-app']) {
    assert.equal(lib.slug(value), value);
  }
  for (const value of ['', 'app!', 'äpp', 'a'.repeat(97), 'app/', 'my.app', 'my/app']) {
    assert.equal(lib.slug(value), '', JSON.stringify(value));
  }
});

test('slug normalizes case, spaces and underscores but not invalid characters', () => {
  assert.equal(lib.slug('  My App  '), 'my-app');
  assert.equal(lib.slug('my_app'), 'my-app');
  assert.equal(lib.slug('my---app'), 'my-app');
  assert.equal(lib.slug('my.app'), '');
  assert.equal(lib.slug('my/app'), '');
});

test('slugFromPath reads the last path segment only', () => {
  assert.equal(lib.slugFromPath('/app/'), 'app');
  assert.equal(lib.slugFromPath('/sub/my-app/'), 'my-app');
  assert.equal(lib.slugFromPath('/sub/my-app/?x=1#top'), 'my-app');
  assert.equal(lib.slugFromPath('/sub/app%2Dname/'), 'app-name');
  assert.equal(lib.slugFromPath('/'), '');
  assert.equal(lib.slugFromPath(''), '');
  assert.equal(lib.slugFromPath('/sub/'), 'sub');
  assert.equal(lib.slugFromPath('/sub/%E0%A4%A'), '');
});

test('pathPrefix and pathForSlug keep a subdirectory install prefix', () => {
  assert.equal(lib.pathPrefix('/wp-json/wp/v2/media'), '');
  assert.equal(lib.pathPrefix('/sub/wp-json/wp/v2/media'), '/sub');
  assert.equal(lib.pathPrefix('not a rest url'), '');
  assert.equal(lib.pathForSlug('app', ''), '/app/');
  assert.equal(lib.pathForSlug('my-app', '/sub'), '/sub/my-app/');
  assert.equal(lib.pathForSlug('my-app', '/sub/'), '/sub/my-app/');
  assert.equal(lib.pathForSlug('my/app', ''), '');
  assert.equal(lib.pathForSlug('app', '/sub?x=1'), '');
});

test('pagesEndpoint derives the core pages collection', () => {
  assert.equal(lib.pagesEndpoint('/wp-json/wp/v2/media'), '/wp-json/wp/v2/pages');
  assert.equal(lib.pagesEndpoint('/sub/wp-json/wp/v2/media'), '/sub/wp-json/wp/v2/pages');
  assert.equal(lib.pagesEndpoint(''), '');
  assert.equal(lib.pagesEndpoint('/wp-json/wp/v2/posts'), '');
});

test('containsShortcode recognises the shortcode, the block and rendered output', () => {
  assert.equal(lib.containsShortcode({ raw: '[pursae_web_app_landing]' }), true);
  assert.equal(lib.containsShortcode({ raw: '<!-- wp:pursae-web-app/landing /-->' }), true);
  assert.equal(lib.containsShortcode({ rendered: '<section class="pwa-landing pwa-landing--minimal">' }), true);
  assert.equal(lib.containsShortcode({ rendered: '<p>Nothing here</p>' }), false);
  assert.equal(lib.containsShortcode({ raw: '[pursae_web_app_installation]' }), false);
  assert.equal(lib.containsShortcode(null), false);
  assert.equal(lib.containsShortcode({ raw: 42 }), false);
});

// vm-realm objects have their own prototypes, so compare fields instead of
// deep-equality against a host object.
const fields = value => Object.fromEntries(Object.entries(value));

test('parsePages explains found / missing / ambiguous responses', () => {
  assert.deepEqual(fields(lib.parsePages([])), { found: false, id: 0, link: '', status: '', hasShortcode: false, ambiguous: false });
  assert.deepEqual(fields(lib.parsePages(null)), { found: false, id: 0, link: '', status: '', hasShortcode: false, ambiguous: false });
  assert.deepEqual(fields(lib.parsePages({})), { found: false, id: 0, link: '', status: '', hasShortcode: false, ambiguous: false });
  const found = lib.parsePages([{
    id: 10, link: 'https://example.test/app/', status: 'publish', content: { raw: '[pursae_web_app_landing]' },
  }]);
  assert.deepEqual(fields(found), { found: true, id: 10, link: 'https://example.test/app/', status: 'publish', hasShortcode: true, ambiguous: false });
  const missing = lib.parsePages([{ id: 11, status: 'publish', content: { rendered: '<p>Hello</p>' } }]);
  assert.equal(missing.found, true);
  assert.equal(missing.hasShortcode, false);
  assert.equal(lib.parsePages([{ id: 'x' }]).found, false);
  assert.equal(lib.parsePages([{ id: 1 }, { id: 2 }]).ambiguous, true);
});

test('pageMessage maps a result to a stable state and key', () => {
  assert.deepEqual(fields(lib.pageMessage({ found: true, hasShortcode: true, status: 'publish' })), { state: 'ok', key: 'found' });
  assert.deepEqual(fields(lib.pageMessage({ found: false })), { state: 'warn', key: 'not_found' });
  assert.deepEqual(fields(lib.pageMessage({ found: true, hasShortcode: false, status: 'publish' })), { state: 'warn', key: 'missing_shortcode' });
  assert.deepEqual(fields(lib.pageMessage({ found: true, hasShortcode: true, status: 'draft' })), { state: 'warn', key: 'not_public' });
  assert.deepEqual(fields(lib.pageMessage({ found: true, hasShortcode: true, status: 'private' })), { state: 'warn', key: 'not_public' });
});
