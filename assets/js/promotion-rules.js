// Web App Studio — the ONE promotion rule engine (shared by install.js and
// promotion.js).
//
// Loaded lazily by install.js, and only when the PUBLISHED island carries an
// enabled promotion: an all-off site keeps exactly its rc.2 assets. install.js
// inserts this file before studio-public.js so promotion.js can never run
// without it, and its own beforeinstallprompt pre-check uses the same functions
// instead of a second copy that could drift.
//
// Pure by design: no DOM, no storage access of its own (both arrive as
// arguments), so tests/promotion.test.mjs runs it in a bare vm context.
(() => {
  'use strict';
  // Every-page install controller plus the ONE promotion rule engine.
  //
  // The Smart Install Banner (assets/js/promotion.js) and this file must agree
  // about who is allowed to see an install invitation: install.js has to decide
  // synchronously, inside the beforeinstallprompt handler, whether a consumer
  // will actually show anything. A second copy of the rules would drift, so the
  // pure engine lives here, is exported on window.PursaePromotionRules, and
  // promotion.js consumes it. The engine never touches the DOM.
  const STORE_KEY = 'pwa-studio-promo-v1';
  // sessionStorage marker: one visit (new session) and one "Later" dismissal.
  const SESSION_KEY = 'pwa-studio-promo-session-v1';
  const DISMISS_KEY = 'pwa-studio-promo-later-v1';
  const PLACEMENTS = ['top', 'bottom', 'floating', 'inline', 'sheet'];
  const TEMPLATES = ['minimal', 'appstore', 'sheet', 'dialog', 'banner'];
  const DEVICES = ['all', 'mobile', 'desktop'];
  const DISMISS_ACTIONS = ['page', 'session', 'cooldown'];
  const DAY_MS = 86400000;
  // ARCHITECTURE §10.5: these paths are always excluded, relative to the site
  // base path, before the administrator's own exclude list is considered.
  const HARD_EXCLUSIONS = ['/wp-admin', '/wp-login', '/login', '/wp-json', '/checkout', '/cart', '/account', '/my-account', '/lost-password', '/reset-password', '/register'];

  const number = (value, fallback, min, max) => {
    if (typeof value !== 'number' || !isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, Math.round(value)));
  };
  const integer = value => typeof value === 'number' && isFinite(value) && Math.floor(value) === value && value >= 0;

  function emptyState() {
    return { views: 0, visits: 0, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false };
  }

  // validState is deliberately strict: a value with a wrong type (for example a
  // string counter from an older build or an unrelated script) is treated as
  // corrupted and reset, never used to decide who sees a promotion.
  function validState(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (!integer(value.views) || !integer(value.visits) || !integer(value.impressions)) return false;
    if (typeof value.dismissedUntil !== 'number' || !isFinite(value.dismissedUntil) || value.dismissedUntil < 0) return false;
    if (typeof value.lastSession !== 'number' || !isFinite(value.lastSession) || value.lastSession < 0) return false;
    if (typeof value.never !== 'boolean' || typeof value.installed !== 'boolean') return false;
    return true;
  }

  function readStore(storage) {
    try {
      if (!storage || typeof storage.getItem !== 'function') {
        return { state: emptyState(), ok: false, fallback: true };
      }
      const raw = storage.getItem(STORE_KEY);
      if (!raw) return { state: emptyState(), ok: true };
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = null; }
      if (!validState(parsed)) {
        // Reset the corrupted value safely so the next page view starts clean.
        try { storage.removeItem(STORE_KEY); } catch { /* nothing else we can do */ }
        return { state: emptyState(), ok: false, corrupted: true, fallback: true };
      }
      return { state: parsed, ok: true };
    } catch {
      return { state: emptyState(), ok: false, fallback: true };
    }
  }

  function writeStore(storage, state) {
    try {
      if (!storage || typeof storage.setItem !== 'function') return false;
      storage.setItem(STORE_KEY, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }

  function normalizeRules(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    const list = value => (Array.isArray(value) ? value : [])
      .filter(item => typeof item === 'string')
      .map(item => normalizePath(item))
      .filter(Boolean)
      .slice(0, 16);
    const pick = (value, allowed, fallback) => allowed.indexOf(value) >= 0 ? value : fallback;
    return {
      enabled: p.enabled === true,
      placement: pick(p.placement, PLACEMENTS, 'bottom'),
      opens_template: pick(p.opens_template, TEMPLATES, 'minimal'),
      message: typeof p.message === 'string' ? p.message.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 140) : '',
      delay_s: number(p.delay_s, 5, 0, 600),
      min_pageviews: number(p.min_pageviews, 1, 0, 50),
      min_visits: number(p.min_visits, 1, 0, 50),
      devices: pick(p.devices, DEVICES, 'all'),
      only_native: p.only_native !== false,
      include_paths: list(p.include_paths),
      exclude_paths: list(p.exclude_paths),
      cooldown_days: number(p.cooldown_days, 7, 0, 365),
      // 0 means "no limit", matching the admin field's help text.
      max_impressions: number(p.max_impressions, 3, 0, 20),
      // What the compact row's × does. "cooldown" is the shipped default.
      dismiss_action: pick(p.dismiss_action, DISMISS_ACTIONS, 'cooldown'),
    };
  }

  function normalizePath(value) {
    let path = typeof value === 'string' ? value.trim().split(/[?#]/)[0] : '';
    if (!path) return '';
    if (path.charAt(0) !== '/') path = '/' + path;
    path = path.replace(/\/{2,}/g, '/');
    if (path.length > 1) path = path.replace(/\/+$/, '');
    return path;
  }

  // relativePath removes the site base directory ("/sub") from a pathname so a
  // subdirectory install matches the same rules as a root install.
  function relativePath(pathname, base) {
    const raw = normalizePath(pathname) || '/';
    let prefix = normalizePath(base);
    if (!prefix) prefix = '/';
    if (prefix === '/') return raw;
    if (raw === prefix) return '/';
    if (raw.indexOf(prefix + '/') === 0) return raw.slice(prefix.length) || '/';
    return raw;
  }

  function matches(relative, rule, base) {
    const target = relativePath(rule, base);
    if (!target) return false;
    if (relative === target) return true;
    return relative.indexOf(target === '/' ? '/' : target + '/') === 0;
  }

  function hardExcluded(relative) {
    return HARD_EXCLUSIONS.some(rule => {
      if (matches(relative, rule, '')) return true;
      // The spec names /wp-login* explicitly: the login page and its variants
      // (for example /wp-login.php) are excluded without matching /loginx.
      return rule === '/wp-login' && relative.indexOf('/wp-login') === 0;
    });
  }

  function allowedPath(env, rules) {
    const relative = relativePath(env.path, env.base);
    if (hardExcluded(relative)) return false;
    if (rules.exclude_paths.some(rule => matches(relative, rule, env.base))) return false;
    if (rules.include_paths.length && !rules.include_paths.some(rule => matches(relative, rule, env.base))) return false;
    return true;
  }

  function cooldownUntil(now, days) {
    const d = number(days, 0, 0, 365);
    return Math.max(0, Math.round(now)) + d * DAY_MS;
  }

  // eligible is the single decision point. It is pure: every clock, viewport,
  // controller and DOM fact arrives through env, so the Node tests can pin each
  // rule without a browser. Returns {ok} or {ok:false, reason, defer?, waitMs?}.
  function eligible(state, rules, env) {
    const e = env && typeof env === 'object' ? env : {};
    const s = state && typeof state === 'object' ? state : emptyState();
    const now = typeof e.now === 'number' ? e.now : 0;
    if (!rules || rules.enabled !== true) return { ok: false, reason: 'disabled' };
    if (s.installed || e.installed) return { ok: false, reason: 'installed' };
    if (s.never || e.never) return { ok: false, reason: 'never' };
    if (e.standalone) return { ok: false, reason: 'standalone' };
    if (e.pageDismissed) return { ok: false, reason: 'page-dismissed' };
    if (e.sessionDismissed) return { ok: false, reason: 'session-dismissed' };
    if (s.dismissedUntil && s.dismissedUntil > now) return { ok: false, reason: 'cooldown', until: s.dismissedUntil };
    const elapsedMs = typeof e.elapsedMs === 'number' ? e.elapsedMs : 0;
    const delayMs = rules.delay_s * 1000;
    if (e.fallback) {
      // Conservative fallback: at most one surface per page view/session, after
      // the delay, independent of counters that could not be read safely.
      if (e.fallbackShown) return { ok: false, reason: 'fallback-shown' };
      if (elapsedMs < delayMs) return { ok: false, reason: 'delay', defer: true, waitMs: delayMs - elapsedMs };
    } else {
      if (rules.max_impressions > 0 && s.impressions >= rules.max_impressions) return { ok: false, reason: 'impressions' };
      if (s.views < rules.min_pageviews) return { ok: false, reason: 'views' };
      if (s.visits < rules.min_visits) return { ok: false, reason: 'visits' };
      if (elapsedMs < delayMs) return { ok: false, reason: 'delay', defer: true, waitMs: delayMs - elapsedMs };
    }
    const mobile = e.mobile === true;
    if (rules.devices === 'mobile' && !mobile) return { ok: false, reason: 'device' };
    if (rules.devices === 'desktop' && mobile) return { ok: false, reason: 'device' };
    if (rules.only_native && e.controllerState !== 'available') return { ok: false, reason: 'native-only' };
    if (!allowedPath(e, rules)) return { ok: false, reason: 'path' };
    if (e.modal || e.fullscreen) return { ok: false, reason: 'blocked', defer: true };
    if (e.typing) return { ok: false, reason: 'typing', defer: true };
    if (rules.placement === 'inline' && !e.hasInline) return { ok: false, reason: 'no-inline' };
    return { ok: true, reason: 'ok' };
  }

  // mayShow is the install-time question: could a promotion consumer show
  // anything on this page view, now or after a deferral? Only a definite
  // rejection (path, device, stored dismissal, counters, no inline slot) means
  // the browser's own install UI must stay untouched.
  function mayShow(state, rules, env) {
    const decision = eligible(state, rules, env);
    return decision.ok === true || decision.defer === true;
  }


  // mayShowNow answers install.js's question synchronously inside the
  // beforeinstallprompt handler: could the published promotion show anything on
  // this page view, now or after its delay? It reads the same storage counters
  // promotion.js increments before its own evaluation, so both agree. `facts`
  // carries the controller facts install.js already knows.
  function mayShowNow(island, facts) {
    const f = facts && typeof facts === 'object' ? facts : {};
    if (!island || !island.promotion || island.promotion.enabled !== true) return false;
    const rules = normalizeRules(island.promotion);
    if (!rules.enabled) return false;
    const w = typeof window !== 'undefined' && window ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    let storage = null;
    try { storage = w.localStorage || null; } catch { storage = null; }
    const read = readStore(storage);
    let sessionStore = null;
    try { sessionStore = w.sessionStorage || null; } catch { sessionStore = null; }
    const sessionValue = key => { try { return sessionStore ? sessionStore.getItem(key) : null; } catch { return null; } };
    const state = Object.assign({}, read.state);
    state.views += 1;
    if (sessionValue(SESSION_KEY) !== '1') state.visits += 1;
    let mobile = f.mobile;
    if (typeof mobile !== 'boolean') {
      try {
        const narrow = w.matchMedia('(max-width: 767px)').matches;
        const coarse = w.matchMedia('(pointer: coarse)').matches;
        const medium = w.matchMedia('(max-width: 1023px)').matches;
        mobile = narrow || (coarse && medium);
      } catch {
        mobile = typeof w.innerWidth === 'number' ? w.innerWidth < 768 : false;
      }
    }
    const loc = w.location || (typeof location !== 'undefined' ? location : {});
    const env = {
      now: Date.now(),
      elapsedMs: 0,
      path: typeof loc.pathname === 'string' ? loc.pathname : '/',
      base: typeof island.base === 'string' ? island.base : '',
      mobile,
      // The caller is inside the native event handler.
      controllerState: 'available',
      standalone: f.standalone === true,
      installed: f.installed === true,
      modal: false,
      fullscreen: false,
      typing: false,
      hasInline: f.hasInline === true,
      pageDismissed: false,
      sessionDismissed: sessionValue(DISMISS_KEY) === '1',
      fallback: !(read.ok === true && !!storage),
      fallbackShown: false,
    };
    return mayShow(state, rules, env);
  }

  const engine = {
    STORE_KEY, SESSION_KEY, DISMISS_KEY, DAY_MS, HARD_EXCLUSIONS,
    PLACEMENTS, TEMPLATES, DEVICES, DISMISS_ACTIONS,
    emptyState, validState, readStore, writeStore, normalizeRules, normalizePath,
    relativePath, matches, hardExcluded, allowedPath, cooldownUntil, eligible, mayShow, mayShowNow,
  };
  const root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  root.PursaePromotionRules = { version: 1, engine };
})();
