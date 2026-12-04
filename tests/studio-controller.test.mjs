import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/install.js', import.meta.url), 'utf8');
// The promotion rule engine is a separate, lazily inserted asset; a promotion
// page always has it before studio-public.js/promotion.js run.
const rulesCode = fs.readFileSync(new URL('../assets/js/promotion-rules.js', import.meta.url), 'utf8');
const helpCode = fs.readFileSync(new URL('../assets/js/install-help.js', import.meta.url), 'utf8');
const STRINGS = { manual: { android_chrome: 'Chrome steps', ios_safari: 'Safari steps', other: 'Other steps' } };
const ISLAND = { v: 1, strings: STRINGS };
// The shapes the published path can actually emit: the island exists only when
// the design module or the promotion is enabled (studio.Sections.PublicEnabled).
const DESIGN_ISLAND = { v: 1, design: { enabled: true, template: 'minimal' }, strings: STRINGS };
const PROMO_ISLAND = { v: 1, promotion: { enabled: true, placement: 'bottom', delay_s: 0 }, strings: STRINGS };

class Element {}
Element.prototype.closest = function () { return this; };

function makeEnv({ secure = true, manifests = 1, links = 1, island = null, currentScript = null, standalone = false, userAgent = 'Mozilla/5.0 Chrome/120', help = true } = {}) {
  const globalListeners = {};
  const docListeners = {};
  const created = [];
  // Fake clock: no real timer outlives a test, and a bounded lazy-loader wait
  // (install.js) can be observed without sleeping.
  let now = 0;
  let seq = 0;
  const timers = [];
  const setTimeoutFn = (fn, ms) => {
    const entry = { id: ++seq, at: now + Math.max(0, Number(ms) || 0), fn };
    timers.push(entry);
    return entry.id;
  };
  const clearTimeoutFn = id => {
    const index = timers.findIndex(entry => entry.id === id);
    if (index >= 0) timers.splice(index, 1);
  };
  function makeEl(tag) {
    const el = Object.assign(Object.create(Element.prototype), {
      tagName: String(tag).toUpperCase(),
      attrs: {},
      children: [],
      hidden: false,
      listeners: {},
      replaced: null,
      style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      appendChild(child) { this.children.push(child); return child; },
      append(...items) { this.children.push(...items); },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      replaceWith(replacement) { this.replaced = replacement; },
      showModal() { this.open = true; },
      close() { this.open = false; },
      focus() {},
    });
    return el;
  }
  const link = makeEl('a');
  link.hidden = true;
  // D4: the fallback is a status line next to the control, not a replacement.
  const notes = [];
  link.parentNode = {
    querySelector(selector) { return selector === '[data-pwa-help-note]' ? (notes[notes.length - 1] || null) : null; },
    insertBefore(node) { notes.push(node); link.nextSibling = node; },
  };
  const head = makeEl('head');
  const documentElement = makeEl('html');
  documentElement.lang = 'en';
  const document = {
    currentScript,
    documentElement,
    head,
    getElementById(id) { return id === 'pwa-studio-data' && island ? { textContent: JSON.stringify(island) } : null; },
    querySelectorAll(selector) {
      if (selector.startsWith('a.')) return links ? [link] : [];
      if (selector.startsWith('link[rel~="manifest"]')) {
        return Array.from({ length: manifests }, () => ({ href: 'https://app.test/wp-json/pursae-web-app/v1/manifest' }));
      }
      return [];
    },
    querySelector(selector) {
      return created.find(el => selector === 'script[data-pwa-studio]' && 'data-pwa-studio' in el.attrs) || null;
    },
    createElement(tag) { const el = makeEl(tag); created.push(el); return el; },
    addEventListener(name, fn) { docListeners[name] = fn; },
  };
  const window = { isSecureContext: secure };
  const sandbox = {
    window,
    document,
    Element,
    URL,
    location: { origin: 'https://app.test', href: 'https://app.test/page/' },
    navigator: { standalone: false, userAgent, platform: standalone ? 'Linux' : 'Linux', maxTouchPoints: 0 },
    matchMedia: query => ({ matches: standalone && query.includes('standalone'), addEventListener() {} }),
    addEventListener(name, fn) { (globalListeners[name] ||= []).push(fn); },
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    console,
  };
  // The manual help dialog is a separate, lazily requested asset now; tests that
  // simulate a *hung* asset start without it.
  if (help) vm.runInNewContext(helpCode, sandbox);
  vm.runInNewContext(code, sandbox);
  vm.runInNewContext(rulesCode, sandbox);
  return {
    api: window.PursaeWebApp,
    link, notes, created, docListeners, globalListeners, timers,
    advance(ms) {
      const end = now + Math.max(0, ms);
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        now = next.at;
        next.fn();
      }
      now = end;
    },
    click() {
      return docListeners.click({ target: link, preventDefault() {} });
    },
    fireScript(el, name = 'load') {
      if (el && el.listeners && typeof el.listeners[name] === 'function') el.listeners[name]({ type: name });
    },
    fire(name, event) {
      for (const fn of globalListeners[name] || []) fn(event);
    },
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// Flush the microtask queue (a fake timer resolves a promise; its .then chains
// are microtasks, not timers).
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('a page with no install link and no island keeps the native install UI', () => {
  const env = makeEnv({ links: 0 });
  assert.equal(env.api, undefined, 'no controller is exposed without a consumer');
  assert.equal(env.globalListeners.beforeinstallprompt, undefined, 'no listener is registered');
  let prevented = 0;
  env.fire('beforeinstallprompt', { preventDefault() { prevented++; }, prompt() {} });
  assert.equal(prevented, 0, 'the browser default is never suppressed without a consumer');
  assert.equal(env.created.length, 0);
});

test('F1: a design-only island without an install link has no consumer', () => {
  // The reachable published shape: design.enabled true, promotion off, and a page
  // that carries no install shortcode/block/landing markup. Nothing can consume a
  // deferred event, so the browser keeps its own install UI (rc.2 behaviour).
  const env = makeEnv({ links: 0, island: DESIGN_ISLAND, currentScript: { src: 'https://app.test/assets/js/install.js?ver=1' } });
  assert.equal(env.api, undefined, 'no controller is exposed without a consumer');
  assert.equal(env.globalListeners.beforeinstallprompt, undefined, 'no listener is registered');
  let prevented = 0;
  env.fire('beforeinstallprompt', { preventDefault() { prevented++; }, prompt() {} });
  assert.equal(prevented, 0, 'defaultPrevented must stay false on a design-only island page');
  assert.equal(env.created.length, 0, 'no Studio asset is requested for a consumer that cannot run');
});

test('F1: an enabled promotion banner is a consumer even without an install link', async () => {
  // The banner can appear on its own and its Install action needs the deferred
  // event, so a promotion-only island still intercepts it.
  const env = makeEnv({ links: 0, island: PROMO_ISLAND, currentScript: { src: 'https://app.test/assets/js/install.js?ver=1' } });
  assert.ok(env.api, 'controller exists for the promotion');
  assert.equal(env.globalListeners.beforeinstallprompt.length, 1);
  // D2: the shared rules module is requested first and only on a promotion
  // page; studio-public.js follows once it has loaded.
  const rules = env.created.find(el => 'data-pwa-promotion-rules' in el.attrs);
  assert.ok(rules, 'the shared rule module was not requested');
  assert.match(rules.src, /assets\/js\/promotion-rules\.js\?ver=1$/);
  assert.equal(env.created.filter(el => 'data-pwa-studio' in el.attrs).length, 0, 'studio-public.js raced the rules module');
  env.fireScript(rules);
  await tick();
  assert.equal(env.created.filter(el => 'data-pwa-studio' in el.attrs).length, 1, 'the studio script is loaded for the banner');
  let prevented = 0;
  env.fire('beforeinstallprompt', { preventDefault() { prevented++; }, prompt() {} });
  assert.equal(prevented, 1);
});

test('an install link keeps one listener that prevents the default', () => {
  const env = makeEnv();
  assert.equal(env.globalListeners.beforeinstallprompt.length, 1);
  let prevented = 0;
  env.fire('beforeinstallprompt', { preventDefault() { prevented++; }, prompt() {} });
  assert.equal(prevented, 1);
});

test('no event never reports installed', () => {
  const env = makeEnv();
  assert.equal(env.api.state(), 'unknown');
  assert.equal(env.api.installed(), false);
  assert.notEqual(env.api.state(), 'installed-event');
  assert.equal(env.link.hidden, false);
});

test('one beforeinstallprompt listener yields available without prompting', () => {
  const env = makeEnv();
  assert.equal(env.globalListeners.beforeinstallprompt.length, 1);
  let prevented = 0;
  let calls = 0;
  env.fire('beforeinstallprompt', {
    preventDefault() { prevented++; },
    prompt() { calls++; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  assert.equal(prevented, 1);
  assert.equal(calls, 0);
  assert.equal(env.api.state(), 'available');
});

test('click prompts synchronously exactly once and never reuses the event', async () => {
  const env = makeEnv();
  let calls = 0;
  const event = {
    preventDefault() {},
    prompt() { calls++; return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'dismissed' }),
  };
  env.fire('beforeinstallprompt', event);
  assert.equal(calls, 0);
  const running = env.click();
  // prompt() must already have been called before any await settles.
  assert.equal(calls, 1);
  assert.equal(env.api.state(), 'prompting');
  await running;
  assert.equal(env.api.state(), 'dismissed');
  await env.click();
  assert.equal(calls, 1, 'a consumed event must not be reused');
  assert.equal(env.api.state(), 'unsupported-manual');
});

test('repeated clicks while prompting are ignored', async () => {
  const env = makeEnv();
  const choice = deferred();
  let calls = 0;
  env.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt() { calls++; return Promise.resolve(); },
    userChoice: choice.promise,
  });
  const first = env.click();
  const second = env.click();
  assert.equal(calls, 1);
  assert.equal(env.api.state(), 'prompting');
  choice.resolve({ outcome: 'accepted' });
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(env.api.state(), 'accepted');
});

test('accepted, appinstalled and standalone states', async () => {
  const env = makeEnv();
  env.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt() { return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  });
  await env.click();
  assert.equal(env.api.state(), 'accepted');
  env.fire('appinstalled');
  assert.equal(env.api.state(), 'installed-event');
  assert.equal(env.api.installed(), true);
  assert.equal(env.link.hidden, true);

  const installed = makeEnv({ standalone: true });
  assert.equal(installed.api.state(), 'standalone');
  assert.equal(installed.link.hidden, true);
  installed.fire('beforeinstallprompt', { preventDefault() {}, prompt() {} });
  assert.equal(installed.api.state(), 'standalone');
});

test('onChange reports every transition and unsubscribes', async () => {
  const env = makeEnv();
  const seen = [];
  const off = env.api.onChange(state => seen.push(state));
  env.fire('beforeinstallprompt', {
    preventDefault() {},
    prompt() { return Promise.resolve(); },
    userChoice: Promise.resolve({ outcome: 'dismissed' }),
  });
  await env.click();
  assert.deepEqual(seen, ['available', 'prompting', 'dismissed']);
  off();
  env.fire('appinstalled');
  assert.deepEqual(seen, ['available', 'prompting', 'dismissed']);
});

test('manual steps use the published per-platform strings', () => {
  const env = makeEnv({ island: ISLAND, userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile' });
  const steps = env.api.manualSteps();
  assert.equal(steps.platform, 'android_chrome');
  assert.equal(steps.text, 'Chrome steps');

  const ios = makeEnv({ island: ISLAND, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/605.1' }).api.manualSteps();
  assert.equal(ios.platform, 'ios_safari');
  assert.equal(ios.text, 'Safari steps');

  const other = makeEnv({ island: ISLAND, userAgent: 'curl/8.0' }).api.manualSteps();
  assert.equal(other.platform, 'other');
  assert.equal(other.text, 'Other steps');
});

test('without a Studio payload the rc.2 guidance is loaded on demand', async () => {
  const env = makeEnv({ userAgent: 'Mozilla/5.0 (X11; Linux; rv:120) Gecko/20100101 Firefox/120' });
  // The always-loaded controller carries no fallback string table at all.
  assert.equal(env.api.manualSteps().text, '');
  assert.equal(env.api.manualSteps().platform, 'firefox');
  await env.click();
  // No beforeinstallprompt event: the click opens the manual help dialog.
  assert.match(env.link.replaced.textContent, /browser menu/);
});

test('the studio script is inserted from install.js own asset directory', () => {
  const script = { src: 'https://app.test/wp-content/plugins/pursae-app/assets/js/install.js?ver=0.1.0-rc.3' };
  const env = makeEnv({ island: ISLAND, currentScript: script });
  assert.equal(env.created.length, 1);
  const extra = env.created[0];
  assert.equal(extra.tagName, 'SCRIPT');
  assert.equal(extra.src, 'https://app.test/wp-content/plugins/pursae-app/assets/js/studio-public.js?ver=0.1.0-rc.3');
  assert.equal(extra.attrs['data-pwa-studio'], '');
  assert.equal(extra.defer, true);
  assert.equal(env.created.filter(el => 'data-pwa-studio' in el.attrs).length, 1);
});

test('no island or no currentScript adds no second request', () => {
  assert.equal(makeEnv().created.length, 0);
  assert.equal(makeEnv({ island: ISLAND }).created.length, 0);
});

test('a broken island is ignored', () => {
  const env = makeEnv({ currentScript: { src: 'https://app.test/x/assets/js/install.js' } });
  env.api; // controller still exists
  assert.equal(env.created.length, 0);
});

test('F4: a hung studio bundle cannot leave the install link inert', async () => {
  const env = makeEnv({ island: DESIGN_ISLAND, help: false, currentScript: { src: 'https://app.test/assets/js/install.js?ver=1' } });
  assert.equal(env.created.filter(el => 'data-pwa-studio' in el.attrs).length, 1, 'the studio script was requested');
  // The request never answers: neither load nor error fires on the created script.
  const started = env.click();
  assert.equal(env.link.replaced, null, 'nothing happened before the bounded wait');
  env.advance(2600);
  await tick();
  // The studio wait expires, the rc.2 help path starts, and its own bounded wait
  // expires too: only then is the status line owed.
  env.advance(3000);
  await tick();
  assert.equal(env.link.replaced, null, 'the install control was destroyed after the studio bundle hung');
  assert.ok(env.notes.length, 'the install control stayed inert after the studio bundle hung');
  assert.match(env.notes[0].textContent, /browser menu/i);
  assert.equal(env.api.state(), 'unsupported-manual');
  void started; // the designed path may stay pending; it must not gate the help path
});

test('F4: a hung install-help asset still tells the visitor where to look', async () => {
  const env = makeEnv({ help: false, currentScript: { src: 'https://app.test/assets/js/install.js?ver=1' } });
  const started = env.click();
  assert.equal(env.link.replaced, null);
  env.advance(2600);
  await tick();
  assert.equal(env.link.replaced, null, 'a hung help asset destroyed the only install control');
  assert.ok(env.notes.length, 'a hung help asset left the install control inert');
  assert.match(env.notes[0].textContent, /browser menu/i);
  assert.equal(env.notes[0].getAttribute('role'), 'status');
  assert.equal(env.api.state(), 'unsupported-manual');
  void started;
});
