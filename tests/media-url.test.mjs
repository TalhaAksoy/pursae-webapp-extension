// The admin UI half of the shared Media Library URL rule. It runs the exact
// module the admin pages load (assets/js/media-url.js) against
// tests/fixtures/media-urls.json, the same file internal/config.Upload is pinned
// to, so the browser and the server cannot drift apart again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/media-url.js', import.meta.url), 'utf8');
const vectors = JSON.parse(fs.readFileSync(new URL('./fixtures/media-urls.json', import.meta.url), 'utf8'));

function load() {
  const context = {URL};
  context.globalThis = context;
  vm.runInNewContext(code, context);
  return context.pursaeMediaURL;
}

const api = load();

test('the vector file covers the divergent cases the auditor found', () => {
  assert.ok(vectors.cases.length >= 40, `only ${vectors.cases.length} cases`);
  const names = new Set(vectors.cases.map(entry => entry.name));
  for (const needed of ['bare trailing question mark', 'encoded slash %2f', 'encoded NUL %00',
    'semicolon in filename', 'dot-dot traversal', 'encoded space %20', 'raw newline',
    'subdirectory: root-relative under /sub', 'other origin', 'non-image extension .gif']) {
    assert.ok(names.has(needed), `missing vector: ${needed}`);
  }
  assert.ok(vectors.cases.some(entry => entry.accept), 'no accepted vector');
  assert.ok(vectors.cases.some(entry => !entry.accept), 'no rejected vector');
});

for (const entry of vectors.cases) {
  test(`shared vector: ${entry.name}`, () => {
    const instance = api.create({home: entry.home, uploads: entry.uploads, rest: entry.rest});
    assert.ok(instance, `create() rejected the site layout of ${entry.name}`);
    const got = instance.upload(entry.input);
    if (entry.accept) {
      assert.equal(got, entry.normalized, `upload(${JSON.stringify(entry.input)})`);
      // The stored value must validate again unchanged, exactly like the Go side.
      assert.equal(instance.upload(got), got, `upload() is not stable for ${JSON.stringify(got)}`);
    } else {
      assert.equal(got, null, `upload(${JSON.stringify(entry.input)}) was accepted as ${JSON.stringify(got)}`);
    }
  });
}

test('a broken site layout disables the validator instead of guessing', () => {
  for (const bad of [
    {home: 'https://example.test', uploads: '/wp-content/', rest: '/wp-json/wp/v2/media'},
    {home: 'https://example.test', uploads: 'wp-content/uploads/', rest: '/wp-json/wp/v2/media'},
    {home: 'https://example.test', uploads: '/wp-content/uploads/?x=1', rest: '/wp-json/wp/v2/media'},
    {home: 'https://example.test', uploads: '/wp-content/uploads/', rest: 'wp-json/wp/v2/media'},
    {home: 'not a url', uploads: '/wp-content/uploads/', rest: '/wp-json/wp/v2/media'},
  ]) {
    assert.equal(api.create(bad), null, JSON.stringify(bad));
  }
});

test('the REST nonce endpoint shares the site prefix with uploads', () => {
  const rootSite = api.create({home: 'https://example.test', uploads: '/wp-content/uploads/', rest: '/wp-json/wp/v2/media'});
  assert.equal(rootSite.adminAjax('rest-nonce'), '/wp-admin/admin-ajax?action=rest-nonce');
  assert.equal(rootSite.rest, '/wp-json/wp/v2/media');
  const subSite = api.create({home: 'https://example.test/sub', uploads: '/sub/wp-content/uploads/', rest: '/sub/wp-json/wp/v2/media'});
  assert.equal(subSite.adminAjax('rest-nonce'), '/sub/wp-admin/admin-ajax?action=rest-nonce');
  assert.equal(subSite.rest, '/sub/wp-json/wp/v2/media');
});

test('non-string and empty inputs are rejected', () => {
  const instance = api.create({home: 'https://example.test', uploads: '/wp-content/uploads/', rest: '/wp-json/wp/v2/media'});
  for (const value of [undefined, null, 0, {}, [], '']) assert.equal(instance.upload(value), null, String(value));
});
