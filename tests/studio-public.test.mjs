import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/studio-public.js', import.meta.url), 'utf8');

function load({ island = { v: 1, design: { enabled: false } }, currentScript = { src: 'https://app.test/wp-content/plugins/pursae-app/assets/js/studio-public.js?ver=0.1.0-rc.3' } } = {}) {
  const created = [];
  const head = { children: [], appendChild(child) { this.children.push(child); } };
  const document = {
    currentScript,
    head,
    getElementById: id => (id === 'pwa-studio-data' && island ? { textContent: JSON.stringify(island) } : null),
    querySelector: selector => created.find(el => selector === 'link[data-pwa-studio-css]' && 'data-pwa-studio-css' in el.attrs) || null,
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(), attrs: {}, listeners: {},
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return this.attrs[name]; },
        addEventListener(name, fn) { this.listeners[name] = fn; },
      };
      created.push(el);
      return el;
    },
  };
  const sandbox = {
    window: { PursaeWebApp: { manualSteps: () => ({ platform: 'ios_safari' }) } },
    document,
    URL,
    location: { href: 'https://app.test/page/' },
    console,
    Promise,
  };
  vm.runInNewContext(source, sandbox);
  return { studio: sandbox.window.PursaeStudio, created, head, window: sandbox.window };
}

test('no island means no work at all', () => {
  const env = load({ island: null });
  assert.equal(env.studio, undefined);
  assert.equal(env.created.length, 0);
});

test('loads the stylesheet immediately and the renderer only on mount', () => {
  const env = load();
  const css = env.created.find(el => el.tagName === 'LINK');
  assert.equal(css.rel, 'stylesheet');
  assert.equal(css.href, 'https://app.test/wp-content/plugins/pursae-app/assets/js/studio.css?ver=0.1.0-rc.3');
  assert.equal(css.attrs['data-pwa-studio-css'], '');
  assert.equal(env.created.filter(el => el.tagName === 'SCRIPT').length, 0, 'no renderer request before mount');
  assert.equal(env.studio.data.v, 1);
  assert.equal(env.head.children.length, 1);
});

test('mount renders nothing while the design module is off', async () => {
  const env = load();
  const pending = env.studio.mount();
  const renderer = env.created.find(el => el.tagName === 'SCRIPT');
  assert.equal(renderer.src, 'https://app.test/wp-content/plugins/pursae-app/assets/js/renderer.js?ver=0.1.0-rc.3');
  assert.equal(renderer.defer, true);
  env.window.PursaeRenderer = { renderDialog: () => ({ built: true }) };
  renderer.listeners.load();
  assert.equal(await pending, null);
});

test('mount builds the dialog through the shared renderer when enabled', async () => {
  const env = load({ island: { v: 1, design: { enabled: true }, strings: {} } });
  const pending = env.studio.mount();
  const renderer = env.created.find(el => el.tagName === 'SCRIPT');
  let seen = null;
  env.window.PursaeRenderer = { renderDialog: (data, platform) => { seen = { data, platform }; return { built: true }; } };
  renderer.listeners.load();
  const dialog = await pending;
  assert.deepEqual(dialog, { built: true });
  assert.equal(seen.platform, 'ios_safari');
  assert.equal(seen.data.design.enabled, true);
});

test('a failed renderer request resolves to null instead of throwing', async () => {
  const env = load({ island: { v: 1, design: { enabled: true } } });
  const pending = env.studio.mount();
  env.created.find(el => el.tagName === 'SCRIPT').listeners.error();
  assert.equal(await pending, null);
});
