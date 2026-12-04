import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/promotion.js', import.meta.url), 'utf8');
const rulesSource = fs.readFileSync(new URL('../assets/js/promotion-rules.js', import.meta.url), 'utf8');

// The rule engine has ONE home: promotion-rules.js exports it as
// window.PursaePromotionRules; install.js and promotion.js both consume it. Both
// files are run in the same bare context (no document), which is how the page
// orders them.
function loadEngine() {
  const sandbox = {};
  vm.runInNewContext(rulesSource, sandbox);
  vm.runInNewContext(source, sandbox);
  return sandbox.PursaePromotion;
}

const promotion = loadEngine();
const {
  emptyState, validState, readStore, writeStore, normalizeRules, normalizePath,
  relativePath, matches, hardExcluded, allowedPath, cooldownUntil, eligible,
  STORE_KEY, SESSION_KEY, DISMISS_KEY, HARD_EXCLUSIONS, DAY_MS,
} = promotion.engine;

function fakeStorage(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    removed: [],
    getItem(key) {
      if (options.throwOnGet) throw new Error('blocked');
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (options.throwOnSet) throw new Error('blocked');
      values.set(key, String(value));
    },
    removeItem(key) {
      this.removed.push(key);
      values.delete(key);
    },
  };
}

const rules = overrides => normalizeRules(Object.assign({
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
}, overrides));

const env = overrides => Object.assign({
  now: 1000000,
  elapsedMs: 10000,
  path: '/page/',
  base: '',
  mobile: false,
  controllerState: 'available',
  standalone: false,
  installed: false,
  modal: false,
  fullscreen: false,
  typing: false,
  hasInline: false,
  pageDismissed: false,
  sessionDismissed: false,
  fallback: false,
  fallbackShown: false,
}, overrides);

const state = overrides => Object.assign(emptyState(), { views: 5, visits: 2, impressions: 0 }, overrides);

test('storage: missing or unavailable storage falls back conservatively', () => {
  const none = readStore(null);
  assert.equal(none.ok, false);
  assert.equal(none.fallback, true);
  assert.deepEqual(none.state, emptyState());

  const blocked = readStore(fakeStorage({}, { throwOnGet: true }));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.fallback, true);
  assert.deepEqual(blocked.state, emptyState());
});

test('storage: a valid value round trips through the one documented key', () => {
  const storage = fakeStorage();
  const value = { views: 3, visits: 2, impressions: 1, dismissedUntil: 5000, never: false, lastSession: 42, installed: false };
  assert.equal(writeStore(storage, value), true);
  const raw = storage.values.get(STORE_KEY);
  assert.equal(STORE_KEY, 'pwa-studio-promo-v1');
  assert.deepEqual(JSON.parse(raw), value);
  const read = readStore(storage);
  assert.equal(read.ok, true);
  assert.deepEqual({ ...read.state }, value);
});

test('storage: corrupted JSON and wrong types are reset, not trusted', () => {
  for (const raw of ['{not json', '[]', 'null', JSON.stringify({ views: '3', visits: 1, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false }), JSON.stringify({ views: 1, visits: 1, impressions: 0, dismissedUntil: -5, never: false, lastSession: 0, installed: false })]) {
    const storage = fakeStorage({ [STORE_KEY]: raw });
    const read = readStore(storage);
    assert.equal(read.ok, false);
    assert.equal(read.corrupted, true);
    assert.equal(read.fallback, true);
    assert.deepEqual(read.state, emptyState());
    assert.deepEqual(storage.removed, [STORE_KEY], 'the corrupted value was not removed');
    assert.equal(storage.values.has(STORE_KEY), false);
  }
  assert.equal(validState({ views: 1, visits: 1, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false }), true);
  assert.equal(writeStore(fakeStorage({}, { throwOnSet: true }), emptyState()), false);
});

test('rules: clamped numbers, enums and the 16-path cap', () => {
  const r = normalizeRules({
    enabled: true,
    placement: 'corner',
    opens_template: 'auto',
    delay_s: 9999,
    min_pageviews: -2,
    min_visits: 999,
    devices: 'tablet',
    cooldown_days: 9999,
    max_impressions: -1,
    include_paths: Array.from({ length: 20 }, (_, i) => ` /p/${i}/?x=1 `),
    exclude_paths: ['/a/', 42, '', null],
    message: '  honest <b>text</b> \u0000 ',
  });
  assert.equal(r.placement, 'bottom');
  assert.equal(r.opens_template, 'minimal');
  assert.equal(r.delay_s, 600);
  assert.equal(r.min_pageviews, 0);
  assert.equal(r.min_visits, 50);
  assert.equal(r.devices, 'all');
  assert.equal(r.cooldown_days, 365);
  assert.equal(r.max_impressions, 0);
  assert.equal(r.dismiss_action, 'cooldown', 'missing dismiss_action defaults to the cooldown');
  assert.equal(rules({ dismiss_action: 'session' }).dismiss_action, 'session');
  assert.equal(rules({ dismiss_action: 'forever' }).dismiss_action, 'cooldown');
  assert.equal(r.only_native, true, 'missing only_native is the safe default');
  assert.equal(r.include_paths.length, 16);
  assert.equal(r.include_paths[0], '/p/0');
  assert.deepEqual(r.exclude_paths, ['/a']);
  assert.equal(r.message, 'honest <b>text</b>');
  assert.equal(normalizePath('//news///'), '/news');
  assert.equal(normalizePath(''), '');
});

test('paths: base-relative prefix matching, include/exclude and the hard list', () => {
  assert.equal(relativePath('/sub/news/item/', '/sub'), '/news/item');
  assert.equal(relativePath('/sub', '/sub'), '/');
  assert.equal(relativePath('/other/', '/sub'), '/other');
  assert.equal(relativePath('/news/', ''), '/news');

  const base = '/sub';
  const r = rules({ include_paths: ['/sub/news'], exclude_paths: ['/sub/news/private'] });
  assert.equal(allowedPath(env({ path: '/sub/news/', base }), r), true);
  assert.equal(allowedPath(env({ path: '/sub/news/item/', base }), r), true);
  assert.equal(allowedPath(env({ path: '/sub/newsletter/', base }), r), false, 'prefix match must stop at a segment');
  assert.equal(allowedPath(env({ path: '/sub/news/private/x/', base }), r), false);
  assert.equal(allowedPath(env({ path: '/sub/other/', base }), r), false);
  assert.equal(allowedPath(env({ path: '/sub/anything/', base }), rules({})), true);

  for (const hard of HARD_EXCLUSIONS) {
    assert.equal(hardExcluded(hard), true, hard);
    assert.equal(hardExcluded(hard + '/deeper'), true, hard + '/deeper');
  }
  assert.equal(hardExcluded('/wp-login.php'), true);
  assert.equal(hardExcluded('/loginx'), false);
  assert.equal(hardExcluded('/checkout-done'), false);
  assert.equal(allowedPath(env({ path: '/checkout/', base }), rules({})), false);
  assert.equal(allowedPath(env({ path: '/sub/account/settings/', base }), rules({})), false);
  // The base path itself is relative to the site root, not a literal match.
  assert.equal(matches('/news/', '/news/', ''), true);
});

test('eligible: delay, views, visits, impressions and cooldown math', () => {
  const r = rules({ delay_s: 5, min_pageviews: 2, min_visits: 1, max_impressions: 2 });
  assert.equal(eligible(state({ views: 2, visits: 1 }), r, env({ elapsedMs: 4999 })).reason, 'delay');
  const delay = eligible(state({ views: 2, visits: 1 }), r, env({ elapsedMs: 1000 }));
  assert.equal(delay.defer, true);
  assert.equal(delay.waitMs, 4000);
  assert.equal(eligible(state({ views: 1, visits: 1 }), r, env()).reason, 'views');
  assert.equal(eligible(state({ views: 2, visits: 0 }), r, env()).reason, 'visits');
  assert.equal(eligible(state({ views: 2, visits: 1, impressions: 2 }), r, env()).reason, 'impressions');
  assert.equal(eligible(state({ views: 2, visits: 1, impressions: 1 }), r, env()).ok, true);
  // max_impressions 0 means no limit.
  assert.equal(eligible(state({ views: 2, visits: 1, impressions: 99 }), rules({ min_pageviews: 0, min_visits: 0, max_impressions: 0 }), env()).ok, true);

  assert.equal(cooldownUntil(1000, 7), 1000 + 7 * DAY_MS);
  assert.equal(cooldownUntil(1000, 0), 1000);
  assert.equal(eligible(state({ dismissedUntil: 2000 }), rules({}), env({ now: 1999 })).reason, 'cooldown');
  assert.equal(eligible(state({ dismissedUntil: 2000 }), rules({}), env({ now: 2000 })).ok, true);
});

test('eligible: never, installed, standalone and dismissals suppress everything', () => {
  assert.equal(eligible(state({ never: true }), rules({}), env()).reason, 'never');
  assert.equal(eligible(state({ installed: true }), rules({}), env()).reason, 'installed');
  assert.equal(eligible(state({}), rules({}), env({ installed: true })).reason, 'installed');
  assert.equal(eligible(state({}), rules({}), env({ standalone: true })).reason, 'standalone');
  assert.equal(eligible(state({}), rules({}), env({ pageDismissed: true })).reason, 'page-dismissed');
  assert.equal(eligible(state({}), rules({}), env({ sessionDismissed: true })).reason, 'session-dismissed');
  assert.equal(eligible(state({}), rules({ enabled: false }), env()).reason, 'disabled');
});

test('eligible: devices and native availability', () => {
  assert.equal(eligible(state({}), rules({ devices: 'mobile' }), env({ mobile: true })).ok, true);
  assert.equal(eligible(state({}), rules({ devices: 'mobile' }), env({ mobile: false })).reason, 'device');
  assert.equal(eligible(state({}), rules({ devices: 'desktop' }), env({ mobile: false })).ok, true);
  assert.equal(eligible(state({}), rules({ devices: 'desktop' }), env({ mobile: true })).reason, 'device');
  assert.equal(eligible(state({}), rules({ only_native: true }), env({ controllerState: 'unknown' })).reason, 'native-only');
  assert.equal(eligible(state({}), rules({ only_native: true }), env({ controllerState: 'available' })).ok, true);
  // Manual-guidance browsers are allowed only when the admin opted out.
  assert.equal(eligible(state({}), rules({ only_native: false }), env({ controllerState: 'unsupported-manual' })).ok, true);
});

test('eligible: modal, fullscreen and typing defer instead of deciding', () => {
  for (const key of ['modal', 'fullscreen', 'typing']) {
    const decision = eligible(state({}), rules({}), env({ [key]: true }));
    assert.equal(decision.ok, false, key);
    assert.equal(decision.defer, true, key);
    assert.equal(decision.reason, key === 'typing' ? 'typing' : 'blocked');
  }
});

test('eligible: inline placement needs its shortcode placeholder', () => {
  assert.equal(eligible(state({}), rules({ placement: 'inline' }), env({ hasInline: false })).reason, 'no-inline');
  assert.equal(eligible(state({}), rules({ placement: 'inline' }), env({ hasInline: true })).ok, true);
});

test('eligible: unavailable or corrupted storage shows at most once per page view', () => {
  const r = rules({ delay_s: 2, min_pageviews: 10, min_visits: 10, max_impressions: 0 });
  const fallback = env({ fallback: true, elapsedMs: 500 });
  assert.equal(eligible(emptyState(), r, fallback).reason, 'delay');
  assert.equal(eligible(emptyState(), r, env({ fallback: true, elapsedMs: 2000 })).ok, true);
  assert.equal(eligible(emptyState(), r, env({ fallback: true, elapsedMs: 2000, fallbackShown: true })).reason, 'fallback-shown');
  // Storage counters cannot accidentally enable a fallback surface.
  assert.equal(eligible(state({ views: 99, visits: 99 }), r, env({ fallback: true, elapsedMs: 2000 })).ok, true);
});

test('the module makes no network, cookie or fingerprinting calls', () => {
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'document.cookie', 'navigator.userAgent', 'navigator.platform', 'new Function', 'eval(', '.focus(']) {
    assert.equal(source.includes(forbidden), false, 'promotion.js must not contain ' + forbidden);
  }
  assert.equal(source.includes('localStorage.setItem'), false, 'storage access goes through the guarded helpers');
  // The engine has one home (install.js); promotion.js must not carry a second
  // copy of the storage keys or rules.
  assert.equal(source.includes("'pwa-studio-promo-v1'"), false, 'promotion.js duplicated the storage key');
  assert.ok(rulesSource.includes("'pwa-studio-promo-v1'"));
  assert.ok(rulesSource.includes(SESSION_KEY) && rulesSource.includes(DISMISS_KEY));
  assert.ok(rulesSource.includes('PursaePromotionRules'), 'the shared engine export is missing');
});
