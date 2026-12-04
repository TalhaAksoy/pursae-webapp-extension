// DOM-level regression tests for assets/js/promotion.js (the Phase 6 banner).
//
// The rule engine is covered without a DOM in tests/promotion.test.mjs; the
// browser harness (tests/studio-banner-browser.mjs) covers the rendered surface.
// These tests load the shipped module against a small fake DOM so the two rc.3
// audit findings that live in its click/deferral wiring are pinned in `make test`:
//
//   F2  "Details" destroyed the banner and opened nothing when the design module
//       was disabled (openInstallUI resolved null);
//   F3  deferral gave up after 10 × 500 ms, so a dialog open for 8 s cancelled
//       the promotion for that page view.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/promotion.js', import.meta.url), 'utf8');
// The shared rule engine lives in promotion-rules.js (window.PursaePromotionRules);
// load it into the same sandbox first, exactly like the page does.
const rulesSource = fs.readFileSync(new URL('../assets/js/promotion-rules.js', import.meta.url), 'utf8');

class Element {}

const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

const island = ({ design = true } = {}) => ({
  v: 1,
  base: '',
  design: { enabled: design },
  strings: { title: 'Install', install: 'Install app', dismiss_choices: 'Dismiss options' },
  promotion: {
    enabled: true,
    placement: 'bottom',
    opens_template: 'minimal',
    delay_s: 0,
    min_pageviews: 0,
    min_visits: 0,
    devices: 'all',
    only_native: false,
    include_paths: [],
    exclude_paths: [],
    cooldown_days: 7,
    max_impressions: 3,
    dismiss_action: 'cooldown',
  },
});

function storage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

// makeEnv loads promotion.js with one renderer surface, one controller and one
// studio stub. `openInstallUI` decides what "Details" gets back.
function makeEnv({ openInstallUI = () => Promise.resolve(null), modal = false, design = true, controllerState = 'available' } = {}) {
  let now = 0;
  const prompts = [];
  let seq = 0;
  const timers = [];
  const listeners = {};
  const state = { surface: null, modal };
  const modalEl = Object.assign(Object.create(Element.prototype), { open: true });

  const makeTarget = () => Object.assign(Object.create(Element.prototype), {
    closest(selector) { return selector === '[data-pwa-promo-open]' ? this : null; },
  });

  const makeSurface = () => {
    const manual = { hidden: true, removeAttribute(name) { if (name === 'hidden') this.hidden = false; } };
    const expand = { hidden: true, removeAttribute(name) { if (name === 'hidden') this.hidden = false; } };
    const surface = Object.assign(Object.create(Element.prototype), {
      attrs: { 'data-pwa-promo': 'bottom' },
      manual,
      expand,
      removed: false,
      listeners: {},
      style: { setProperty() {} },
      getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      querySelector(selector) {
        if (selector === '[data-pwa-promo-manual]') return manual;
        if (selector === '[data-pwa-promo-expand]') return expand;
        if (selector === '[data-pwa-promo-manual], [data-pwa-promo-expand]') return manual || expand;
        return null;
      },
      remove() { this.removed = true; if (state.surface === this) state.surface = null; },
      isConnected: true,
    });
    return surface;
  };

  const document = {
    documentElement: Object.assign(Object.create(Element.prototype), { lang: 'en' }),
    activeElement: null,
    fullscreenElement: null,
    body: { append(el) { state.surface = el; } },
    getElementById(id) { return id === 'pwa-studio-data' ? { textContent: JSON.stringify(island({ design })) } : null; },
    querySelector(selector) {
      if (selector === '[data-pwa-promo]') return state.surface;
      if (selector === 'dialog[open], [aria-modal="true"]') return state.modal ? modalEl : null;
      return null;
    },
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
  };

  const window = {
    localStorage: storage(),
    sessionStorage: storage(),
    matchMedia: () => ({ matches: false }),
    innerWidth: 1280,
    addEventListener(name, fn) { (listeners['window:' + name] ||= []).push(fn); },
    PursaeWebApp: {
      state: () => controllerState,
      prompt: () => { prompts.push(1); return Promise.resolve('dismissed'); },
      installed: () => false,
      standalone: () => false,
      onChange: () => () => {},
    },
    PursaeStudio: { openInstallUI },
    PursaeRenderer: { renderPromotion: () => makeSurface() },
  };

  const sandbox = {
    window,
    document,
    Element,
    location: { pathname: '/page/' },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    Date: { now: () => now },
    setTimeout(fn, ms) {
      const entry = { id: ++seq, at: now + Math.max(0, Number(ms) || 0), fn };
      timers.push(entry);
      return entry.id;
    },
    clearTimeout(id) {
      const index = timers.findIndex(entry => entry.id === id);
      if (index >= 0) timers.splice(index, 1);
    },
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(rulesSource, sandbox);
  vm.runInNewContext(source, sandbox);

  return {
    window,
    prompts,
    get surface() { return state.surface; },
    timers,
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
    clickDetails() {
      const surface = state.surface;
      assert.ok(surface, 'the promotion surface is not shown');
      surface.listeners.click({ target: makeTarget(), preventDefault() {} });
    },
    closeModal() {
      state.modal = false;
      for (const fn of listeners.close || []) fn({ type: 'close' });
    },
  };
}

test('F2: Details keeps the banner and shows the manual steps when the designed UI cannot open', async () => {
  const env = makeEnv({ openInstallUI: () => Promise.resolve(null) });
  const surface = env.surface;
  assert.ok(surface, 'the banner did not appear');
  env.clickDetails();
  await tick();
  // Keep the reference: the rc.3 defect removed the element, so reading it back
  // through the DOM would hide what happened behind a TypeError.
  assert.equal(surface.removed, false, 'Details destroyed the only surface and opened nothing');
  assert.equal(surface.manual.hidden, false, 'the manual steps were not revealed');
});

test('F2: Details removes the banner once the designed interface actually opened', async () => {
  const dialog = Object.assign(Object.create(Element.prototype), { open: true });
  const env = makeEnv({ openInstallUI: () => Promise.resolve(dialog) });
  assert.ok(env.surface, 'the banner did not appear');
  env.clickDetails();
  await tick();
  assert.equal(env.surface, null, 'the banner stayed next to the opened dialog');
});

test('D3: Details on the floating placement installs when no designed UI exists', async () => {
  // Design module off (the shipped default) and a live native prompt: the FAB
  // must install instead of doing nothing. rc.3 left the button dead here.
  const env = makeEnv({ design: false, controllerState: 'available' });
  assert.ok(env.surface, 'the banner did not appear');
  env.clickDetails();
  await tick();
  assert.equal(env.prompts.length, 1, 'Details never asked the browser to install');
  assert.equal(env.surface.removed, false, 'the surface vanished without installing');
});

test('D3: Details expands the manual steps when no prompt and no designed UI exist', async () => {
  const env = makeEnv({ design: false, controllerState: 'unsupported-manual' });
  assert.ok(env.surface, 'the banner did not appear');
  env.clickDetails();
  await tick();
  assert.equal(env.prompts.length, 0, 'the controller was prompted without a native event');
  assert.equal(env.surface.expand.hidden, false, 'the floating panel was not revealed');
  assert.equal(env.surface.manual.hidden, false, 'the manual steps were not revealed');
  assert.equal(env.surface.removed, false, 'the only install control was removed');
});

test('F3: a dialog open for 8 s does not cancel the deferred banner', async () => {
  const env = makeEnv({ modal: true });
  assert.equal(env.surface, null, 'the banner appeared while a modal was open');
  // The old budget (10 × 500 ms) was exhausted here; the banner was then lost for
  // the rest of the page view.
  env.advance(8000);
  assert.equal(env.surface, null, 'the banner appeared while the modal was still open');
  assert.ok(env.timers.length <= 2, `deferral left ${env.timers.length} timers pending (timer storm)`);
  env.closeModal();
  env.advance(100);
  assert.ok(env.surface, 'closing the modal after 8 s did not let the deferred banner appear');
});

test('F3: the deferral safety net stays bounded (one pending timer, no storm)', async () => {
  const env = makeEnv({ modal: true });
  env.advance(60000);
  assert.equal(env.surface, null);
  assert.ok(env.timers.length <= 1, `the slow retry stacked ${env.timers.length} timers`);
});
