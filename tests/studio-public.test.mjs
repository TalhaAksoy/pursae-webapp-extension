import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/studio-public.js', import.meta.url), 'utf8');

function load({ island = { v: 1, design: { enabled: false } }, currentScript = { src: 'https://app.test/wp-content/plugins/pursae-app/assets/js/studio-public.js?ver=0.1.0-rc.3' }, app = { manualSteps: () => ({ platform: 'ios_safari' }) } } = {}) {
  const created = [];
  const head = { children: [], appendChild(child) { this.children.push(child); } };
  const body = { children: [], append(child) { this.children.push(child); child.parent = this; }, appendChild(child) { this.append(child); } };
  const document = {
    currentScript,
    head,
    body,
    getElementById: id => (id === 'pwa-studio-data' && island ? { textContent: JSON.stringify(island) } : null),
    querySelector: selector => created.find(el => selector === 'link[data-pwa-studio-css]' && 'data-pwa-studio-css' in el.attrs) || null,
    addEventListener(name, fn) { (this.listeners ||= {})[name] = fn; },
    removeEventListener(name) { if (this.listeners) delete this.listeners[name]; },
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(), attrs: {}, listeners: {},
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return this.attrs[name]; },
        removeAttribute(name) { delete this.attrs[name]; },
        addEventListener(name, fn) { this.listeners[name] = fn; },
      };
      created.push(el);
      return el;
    },
  };
  const sandbox = {
    window: { PursaeWebApp: app },
    document,
    URL,
    location: { href: 'https://app.test/page/' },
    console,
    Promise,
  };
  vm.runInNewContext(source, sandbox);
  return { studio: sandbox.window.PursaeStudio, created, head, body, document, window: sandbox.window };
}

// A tiny interface element: enough for present()/wire() without a browser.
function interfaceElement({ modal = true } = {}) {
  const install = { focused: false, attributes: {}, setAttribute(n, v) { this.attributes[n] = String(v); }, hidden: false, focus() { this.focused = true; } };
  const el = {
    tagName: modal ? 'DIALOG' : 'SECTION', attrs: {}, listeners: {}, removed: false, open: false,
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return this.attrs[name]; },
    removeAttribute(name) { delete this.attrs[name]; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    remove() { this.removed = true; },
    showModal() { this.open = true; },
    close() { this.open = false; if (this.listeners.close) this.listeners.close(); },
    querySelector(selector) {
      if (selector === '[data-pwa-studio-install]') return install;
      return null;
    },
    querySelectorAll() { return []; },
    focus() { this.focused = true; },
    install,
  };
  return el;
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
  assert.equal(css.href, 'https://app.test/wp-content/plugins/pursae-app/assets/css/studio.css?ver=0.1.0-rc.3');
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
  env.window.PursaeRenderer = { render: () => ({ element: {}, modal: false, template: 'minimal' }) };
  renderer.listeners.load();
  assert.equal(await pending, null);
});

test('mount builds the interface through the shared renderer when enabled', async () => {
  const env = load({ island: { v: 1, design: { enabled: true }, strings: {} } });
  const pending = env.studio.mount();
  const renderer = env.created.find(el => el.tagName === 'SCRIPT');
  let seen = null;
  env.window.PursaeRenderer = { render: (data, options) => { seen = { data, options }; return { element: { built: true }, modal: false, template: 'minimal' }; } };
  renderer.listeners.load();
  const interfaceElement = await pending;
  assert.deepEqual(interfaceElement, { built: true });
  assert.equal(seen.options.platform, 'ios_safari');
  assert.equal(seen.data.design.enabled, true);
});

test('openInstallUI renders nothing while the design module is off', async () => {
  const env = load();
  assert.equal(await env.studio.openInstallUI(), null);
  assert.equal(env.created.filter(el => el.tagName === 'SCRIPT').length, 0, 'the renderer is never requested');
});

test('openInstallUI renders nothing in standalone mode', async () => {
  const env = load({ island: { v: 1, design: { enabled: true }, strings: {} }, app: { manualSteps: () => ({ platform: 'other' }), standalone: () => true } });
  env.studio; // module exists
  env.window.PursaeRenderer = { render: () => { throw Error('must not render'); } };
  assert.equal(await env.studio.openInstallUI(), null);
});

test('openInstallUI opens, focuses the install action and closes again', async () => {
  const island = { v: 1, design: { enabled: true }, strings: {} };
  const env = load({ island });
  const pending = env.studio.openInstallUI({ trigger: { isConnected: true, hidden: false, focus() { this.focused = true; } } });
  const renderer = env.created.find(el => el.tagName === 'SCRIPT');
  const element = interfaceElement({ modal: true });
  env.window.PursaeRenderer = { render: (data, options) => ({ element, modal: true, template: 'dialog' }) };
  renderer.listeners.load();
  assert.equal((await pending) === element, true);
  assert.equal(env.body.children.includes(element), true, 'modal interface is appended to the page');
  assert.equal(element.open, true);
  assert.equal(element.install.focused, true, 'the primary action receives focus');
  assert.equal(env.studio.isOpen(), true);
  // A second call never stacks a second interface.
  assert.equal((await env.studio.openInstallUI()) === element, true);
  env.studio.close();
  assert.equal(element.removed, true);
  assert.equal(env.studio.isOpen(), false);
});

test('a failed renderer request resolves to null instead of throwing', async () => {
  const env = load({ island: { v: 1, design: { enabled: true } } });
  const pending = env.studio.mount();
  env.created.find(el => el.tagName === 'SCRIPT').listeners.error();
  assert.equal(await pending, null);
});
