import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/install.js', import.meta.url), 'utf8');
const helpCode = fs.readFileSync(new URL('../assets/js/install-help.js', import.meta.url), 'utf8');
const rulesCode = fs.readFileSync(new URL('../assets/js/promotion-rules.js', import.meta.url), 'utf8');

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fakeStorage(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key) {
      if (options.blocked) throw new Error('blocked');
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (options.blocked) throw new Error('blocked');
      values.set(key, String(value));
    },
    removeItem(key) { values.delete(key); },
  };
}

function setup({
  secure = true,
  standalone = false,
  count = 1,
  links = true,
  island = null,
  local = null,
  session = null,
  path = '/plain/',
  width = 1280,
  coarse = false,
  inline = false,
  preloadHelp = true,
  loadRules = true,
} = {}) {
  class El { closest() { return this; } }
  const link = new El();
  link.hidden = true;
  const global = {}, doc = {};
  const scripts = [];
  const notes = [];
  const timers = [];
  let timerSeq = 0, now = 0;
  const helpLinks = links ? [link] : [];
  link.parentNode = {
    querySelector(selector) { return selector === '[data-pwa-help-note]' ? (notes[notes.length - 1] || null) : null; },
    insertBefore(node) { notes.push(node); link.nextSibling = node; },
  };
  link.replaceWith = x => { link.parentNode.removed = x; };
  const el = () => ({
    attrs: {}, listeners: {}, textContent: '',
    setAttribute(name, value) { this.attrs[name] = String(value); },
    removeAttribute(name) { delete this.attrs[name]; },
    addEventListener(name, fn) { (this.listeners[name] ||= []).push(fn); },
    remove() { this.removed = true; },
  });
  const document = {
    currentScript: { src: 'https://app.test/wp-content/plugins/pursae-web-app/assets/js/install.js?ver=1' },
    documentElement: { lang: 'en' },
    head: { appendChild(node) { node.appended = 'head'; if (node.tagName === 'SCRIPT') scripts.push(node); } },
    getElementById(id) { return id === 'pwa-studio-data' && island ? { textContent: JSON.stringify(island) } : null; },
    querySelector(selector) {
      if (selector === '[data-pwa-promo-inline]') return inline ? {} : null;
      if (selector === 'script[data-pwa-studio]' || selector === 'script[data-pwa-promotion]') return null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector.startsWith('a.')) return helpLinks;
      if (selector.startsWith('link[rel')) return Array(count).fill({ href: 'https://app.test/wp-json/pursae-web-app/v1/manifest' });
      return [];
    },
    addEventListener(name, handler) { doc[name] = handler; },
    createElement(tag) {
      const node = el();
      node.tagName = String(tag).toUpperCase();
      return node;
    },
  };
  const window = {
    isSecureContext: secure,
    localStorage: fakeStorage(local || {}),
    sessionStorage: fakeStorage(session || {}),
    innerWidth: width,
  };
  const sandbox = {
    window, document, URL,
    location: { origin: 'https://app.test', pathname: path, href: 'https://app.test' + path },
    navigator: { standalone, userAgent: 'Firefox', platform: 'Linux', maxTouchPoints: 0 },
    Element: El,
    matchMedia: query => ({
      matches:
        query === '(pointer: coarse)' ? coarse
        : query === '(max-width: 767px)' ? width <= 767
        : query === '(max-width: 1023px)' ? width <= 1023
        : false,
      addEventListener() {},
    }),
    addEventListener(name, handler) { global[name] = handler; },
    setTimeout(fn, ms) { const entry = { id: ++timerSeq, at: now + Math.max(0, Number(ms) || 0), fn }; timers.push(entry); return entry.id; },
    clearTimeout(id) { const i = timers.findIndex(entry => entry.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  // The manual guidance and help dialog are a separate, lazily requested asset.
  if (preloadHelp) vm.runInNewContext(helpCode, sandbox);
  vm.runInNewContext(code, sandbox);
  // The browser: install.js inserts promotion-rules.js right after itself, only
  // on promotion pages. A unit test can pin the race by skipping this.
  if (loadRules) vm.runInNewContext(rulesCode, sandbox);
  const advance = ms => {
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
  };
  const helpScripts = () => scripts.filter(node => node.tagName === 'SCRIPT' && String(node.src || node.attrs.src || '').includes('install-help.js'));
  const fire = (node, event) => { for (const fn of node.listeners[event] || []) fn({ type: event }); };
  return {
    link, doc, global, scripts, notes, helpScripts, fire, advance, timers,
    window, sandbox, storage: window.localStorage,
    click: () => doc.click({ target: link, preventDefault() {} }),
    promptEvent() {
      let prevented = false;
      const event = {
        prompt: async () => {},
        userChoice: Promise.resolve({ outcome: 'dismissed' }),
        preventDefault() { prevented = true; },
      };
      global.beforeinstallprompt(event);
      return { prevented, state: sandbox.window.PursaeWebApp ? sandbox.window.PursaeWebApp.state() : 'no-controller' };
    },
  };
}

const promo = overrides => Object.assign({
  enabled: true,
  placement: 'bottom',
  opens_template: 'minimal',
  message: '',
  delay_s: 0,
  min_pageviews: 0,
  min_visits: 0,
  devices: 'all',
  only_native: false,
  include_paths: [],
  exclude_paths: [],
  cooldown_days: 7,
  max_impressions: 20,
  dismiss_action: 'cooldown',
}, overrides);
const islandWith = (promotion, design = false) => ({ v: 1, base: '', design: { enabled: design }, promotion, strings: {} });

test('the rc.2 guidance text is not part of the always-loaded controller', () => {
  assert.doesNotMatch(code, /Add to Home Screen/);
  assert.match(helpCode, /Add to Home Screen/);
});
test('insecure contexts and duplicate manifests get no controller', () => {
  for (const config of [{ secure: false }, { count: 2 }]) { const r = setup(config); assert.equal(r.link.hidden, true); assert.equal(r.doc.click, undefined); }
});
test('standalone and appinstalled hide the button', () => {
  assert.equal(setup({ standalone: true }).link.hidden, true);
  const r = setup(); assert.equal(r.link.hidden, false); r.global.appinstalled(); assert.equal(r.link.hidden, true);
});
test('only the user action requests prompt, which cannot be reused', async () => {
  const r = setup(); let requests = 0;
  r.global.beforeinstallprompt({ preventDefault() {}, prompt: async () => { requests++; }, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
  assert.equal(requests, 0);
  await r.click();
  assert.equal(requests, 1);
  await r.click();
  assert.equal(requests, 1);
  assert.match(r.link.parentNode.removed.textContent, /browser menu/);
});

// ---------------------------------------------------------------------------
// D2: the browser's own install UI is only intercepted when a consumer will
// actually show something on THIS page for THIS visitor.
// ---------------------------------------------------------------------------
test('D2: a page without a consumer leaves beforeinstallprompt untouched', () => {
  const r = setup({ links: false, island: islandWith(promo({ enabled: false })) });
  assert.equal(r.global.beforeinstallprompt, undefined, 'install.js installed a handler without a consumer');
  const off = setup({ links: false });
  assert.equal(off.global.beforeinstallprompt, undefined);
});

test('D2: a promotion that can never show on this page does not intercept', () => {
  const cases = [
    ['excluded path', { island: islandWith(promo({ exclude_paths: ['/plain'] })) }],
    ['hard-excluded path', { path: '/checkout/', island: islandWith(promo({})) }],
    ['include-path miss', { island: islandWith(promo({ include_paths: ['/members'] })) }],
    ['device mismatch', { width: 1280, island: islandWith(promo({ devices: 'mobile' })) }],
    ['dismissed forever', { local: { 'pwa-studio-promo-v1': JSON.stringify({ views: 5, visits: 5, impressions: 2, dismissedUntil: 0, never: true, lastSession: 0, installed: false }) }, island: islandWith(promo({})) }],
    ['cooldown', { local: { 'pwa-studio-promo-v1': JSON.stringify({ views: 5, visits: 5, impressions: 2, dismissedUntil: Date.now() + 86400000, never: false, lastSession: 0, installed: false }) }, island: islandWith(promo({})) }],
    ['impression limit', { local: { 'pwa-studio-promo-v1': JSON.stringify({ views: 5, visits: 5, impressions: 3, dismissedUntil: 0, never: false, lastSession: 0, installed: false }) }, island: islandWith(promo({ max_impressions: 3 })) }],
    ['view minimum', { local: { 'pwa-studio-promo-v1': JSON.stringify({ views: 0, visits: 5, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false }) }, island: islandWith(promo({ min_pageviews: 5 })) }],
    ['visit minimum', { local: { 'pwa-studio-promo-v1': JSON.stringify({ views: 9, visits: 0, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false }) }, island: islandWith(promo({ min_visits: 3 })) }],
    ['inline without a slot', { inline: false, island: islandWith(promo({ placement: 'inline' })) }],
    ['session dismissal', { session: { 'pwa-studio-promo-later-v1': '1' }, island: islandWith(promo({})) }],
  ];
  for (const [label, config] of cases) {
    const r = setup(Object.assign({ links: false }, config));
    // No handler at all is also correct (nothing can intercept) — what must never
    // happen is a preventDefault on behalf of a banner that cannot appear.
    const result = typeof r.global.beforeinstallprompt === 'function'
      ? r.promptEvent()
      : { prevented: false, state: 'no-controller' };
    assert.equal(result.prevented, false, label + ': the browser install UI was suppressed');
  }
});

test('D2: an eligible promotion still intercepts and exposes the controller', () => {
  const r = setup({ links: false, island: islandWith(promo({})) });
  const result = r.promptEvent();
  assert.equal(result.prevented, true, 'an eligible promotion did not keep the event');
  assert.equal(result.state, 'available');
});

test('D2: a deferred (delayed) promotion keeps intercepting', () => {
  const r = setup({ links: false, island: islandWith(promo({ delay_s: 30 })) });
  assert.equal(r.promptEvent().prevented, true, 'a delayed banner lost the browser event');
});

test('D2: an install link is always a consumer, even on an excluded path', () => {
  const r = setup({ links: true, path: '/checkout/', island: islandWith(promo({})) });
  assert.equal(r.promptEvent().prevented, true, 'the install link lost its event');
});

// ---------------------------------------------------------------------------
// D4: the manual-help fallback never removes the trigger, and both the slow and
// the failed asset can be retried.
// ---------------------------------------------------------------------------
test('D4: a failed help asset keeps the link and adds a retryable status line', async () => {
  const r = setup({ preloadHelp: false });
  r.click();
  const first = r.helpScripts()[0];
  assert.ok(first, 'the help asset was not requested');
  r.fire(first, 'error');
  await tick();
  assert.equal(r.link.parentNode.removed, undefined, 'the install control was replaced');
  assert.equal(r.notes.length, 1, 'no status line was added next to the control');
  assert.equal(r.notes[0].attrs.role, 'status');
  assert.match(r.notes[0].textContent, /could not be loaded/i);
  // The next click retries the asset and opens the dialog once it arrives.
  r.click();
  assert.equal(r.helpScripts().length, 2, 'the failed request was not retried');
  const opened = [];
  r.window.PursaeInstallHelp = { open: trigger => opened.push(trigger) };
  r.fire(r.helpScripts()[1], 'load');
  await tick();
  assert.equal(opened.length, 1, 'the retried dialog did not open');
  assert.equal(r.notes[0].removed, true, 'the stale status line was not removed');
});

test('D4: a slow help asset does not destroy the control and opens on the next click', async () => {
  const r = setup({ preloadHelp: false });
  r.click();
  const script = r.helpScripts()[0];
  r.advance(2600);
  await tick();
  assert.equal(r.link.parentNode.removed, undefined, 'the slow asset replaced a working control');
  assert.equal(r.notes.length, 1, 'no status line was shown after the wait');
  r.window.PursaeInstallHelp = { open: () => {} };
  r.fire(script, 'load');
  await tick();
  assert.equal(r.notes[0].removed, undefined, 'a late asset opened something automatically');
  const opened = [];
  r.window.PursaeInstallHelp = { open: () => opened.push(1) };
  r.click();
  await tick();
  assert.equal(opened.length, 1, 'the next click did not use the late asset');
});

test('D4: a hung help asset leaves a usable retry control', async () => {
  const r = setup({ preloadHelp: false });
  r.click();
  const first = r.helpScripts()[0];
  r.advance(10000);
  await tick();
  assert.equal(r.link.parentNode.removed, undefined, 'the hung asset removed the control');
  assert.equal(r.notes.length, 1, 'no status line was shown for the hung asset');
  // Same pending request is reused; once it fails the next click starts over.
  r.fire(first, 'error');
  await tick();
  r.click();
  assert.equal(r.helpScripts().length, 2, 'the failed request was not retried');
});

test('D4: the bounded wait clears its timer when the asset answers first', async () => {
  const r = setup({ preloadHelp: false });
  r.click();
  const script = r.helpScripts()[0];
  const opened = [];
  r.window.PursaeInstallHelp = { open: () => opened.push(1) };
  r.fire(script, 'load');
  await tick();
  assert.equal(opened.length, 1);
  assert.equal(r.timers.length, 0, 'the 2.5 s fallback timer was not cancelled');
  r.advance(5000);
  await tick();
  assert.equal(r.notes.length, 0, 'the cancelled timer still produced a fallback');
});

test('D2: the shared rule engine is exported for the promotion module', () => {
  const r = setup({ links: false, island: islandWith(promo({})), loadRules: false });
  vm.runInNewContext(rulesCode, r.sandbox);
  assert.ok(r.sandbox.PursaePromotionRules && r.sandbox.PursaePromotionRules.engine, 'promotion-rules.js did not export the engine');
  assert.equal(typeof r.sandbox.PursaePromotionRules.engine.eligible, 'function');
  assert.equal(typeof r.sandbox.PursaePromotionRules.engine.mayShow, 'function');
});

test('D2: without the rules module the safe answer is not to intercept', () => {
  // Real-page race: beforeinstallprompt arriving before promotion-rules.js has
  // executed. The browser keeps its own install UI; the banner can still show.
  const r = setup({ links: false, island: islandWith(promo({})), loadRules: false });
  const result = r.promptEvent();
  assert.equal(result.prevented, false, 'an unpublished decision suppressed the browser install UI');
});
