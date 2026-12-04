// Web App Studio — Phase 6 Smart Install Banner (spec module 5).
//
// Loaded lazily by assets/js/studio-public.js only when the PUBLISHED island
// carries an enabled promotion. It is deliberately separate from install.js so
// the every-page controller stays small, and it is never requested at all when
// the promotion is off (docs/studio/ARCHITECTURE.md §3/R5).
//
// Rules of the road, enforced here and by the Node unit tests:
//   * disabled by default; the native prompt() is only ever called inside the
//     click handler of the promotion's own install button;
//   * no cookies, no fingerprinting, no network requests, no analytics;
//   * localStorage key pwa-studio-promo-v1 only, every access in try/catch;
//   * unavailable or corrupted storage falls back to at most one surface per
//     page view and per session, after the configured delay;
//   * a global guard means only one promotion instance exists on a page, also
//     against the Phase 2 install dialog;
//   * the banner never takes focus; only an explicitly opened dialog does.
//
// The pure rule engine is exported as window.PursaePromotion.engine (also with
// no DOM, which is how tests/promotion.test.mjs exercises it).
(() => {
  'use strict';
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

  const engine = {
    STORE_KEY, SESSION_KEY, DISMISS_KEY, DAY_MS, HARD_EXCLUSIONS,
    PLACEMENTS, TEMPLATES, DEVICES, DISMISS_ACTIONS,
    emptyState, validState, readStore, writeStore, normalizeRules, normalizePath,
    relativePath, matches, hardExcluded, allowedPath, cooldownUntil, eligible,
  };
  const root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  root.PursaePromotion = { version: 1, engine };
  if (typeof document === 'undefined') return;

  // ------------------------------------------------------------- bootstrap --
  let data = null;
  try {
    const island = document.getElementById('pwa-studio-data');
    if (island && island.textContent) data = JSON.parse(island.textContent);
  } catch { data = null; }
  if (!data || !data.promotion || data.promotion.enabled !== true) return;
  const rules = normalizeRules(data.promotion);
  if (!rules.enabled) return;

  const getStorage = kind => {
    try {
      const value = kind === 'session' ? window.sessionStorage : window.localStorage;
      // Touch the API so a throwing accessor (blocked storage) is detected here
      // instead of halfway through a decision.
      value.getItem(STORE_KEY);
      return value;
    } catch { return null; }
  };
  const storage = getStorage('local');
  const sessionStore = getStorage('session');
  const read = readStore(storage);
  const storageOk = read.ok === true && !!storage;
  const state = read.state;
  const startedAt = Date.now();
  const memory = { pageDismissed: false, sessionDismissed: false, fallbackShown: false, shown: false };
  let timer = null;
  let deferWatching = false;
  // Slow safety-net retry while a modal/typing state lasts (see evaluate()).
  const DEFER_RETRY_MS = 4000;

  const sessionValue = key => {
    try { return sessionStore ? sessionStore.getItem(key) : null; } catch { return null; }
  };
  const setSession = (key, value) => {
    try { if (sessionStore) sessionStore.setItem(key, value); } catch { /* memory only */ }
  };

  // One visit = one new session (sessionStorage marker). `views` counts page
  // views; corrupted/unavailable storage never increments anything.
  const newVisit = sessionValue(SESSION_KEY) !== '1';
  if (newVisit) {
    setSession(SESSION_KEY, '1');
    state.lastSession = Date.now();
  }
  if (storageOk) {
    state.views += 1;
    if (newVisit) state.visits += 1;
    writeStore(storage, state);
  }
  if (sessionValue(DISMISS_KEY) === '1') memory.sessionDismissed = true;

  const controller = window.PursaeWebApp || null;
  const studio = window.PursaeStudio || null;
  const strings = (data && data.strings) || {};
  const text = (key, fallback) => typeof strings[key] === 'string' && strings[key] ? strings[key] : fallback;

  const isMobile = () => {
    try {
      const narrow = window.matchMedia('(max-width: 767px)').matches;
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const medium = window.matchMedia('(max-width: 1023px)').matches;
      return narrow || (coarse && medium);
    } catch {
      return typeof window.innerWidth === 'number' ? window.innerWidth < 768 : false;
    }
  };

  const isTyping = () => {
    const active = document.activeElement;
    if (!active) return false;
    const tag = (active.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (active.isContentEditable || active.getAttribute('contenteditable') === 'true') return true;
    return typeof active.closest === 'function' && !!active.closest('[contenteditable="true"]');
  };

  const controllerState = () => {
    try { return controller && typeof controller.state === 'function' ? controller.state() : 'unknown'; }
    catch { return 'unknown'; }
  };
  const controllerFlag = name => {
    try { return !!(controller && typeof controller[name] === 'function' && controller[name]()); }
    catch { return false; }
  };

  const currentEnv = () => ({
    now: Date.now(),
    elapsedMs: Date.now() - startedAt,
    path: location.pathname,
    base: typeof data.base === 'string' ? data.base : '',
    mobile: isMobile(),
    controllerState: controllerState(),
    standalone: controllerFlag('standalone'),
    installed: controllerFlag('installed'),
    modal: !!document.querySelector('dialog[open], [aria-modal="true"]'),
    fullscreen: !!document.fullscreenElement,
    typing: isTyping(),
    hasInline: !!document.querySelector('[data-pwa-promo-inline]'),
    pageDismissed: memory.pageDismissed,
    sessionDismissed: memory.sessionDismissed,
    fallback: !storageOk,
    fallbackShown: memory.fallbackShown,
  });

  const persist = () => { if (storageOk) writeStore(storage, state); };

  const resolvedPlacement = () => {
    // The mobile bottom sheet is a phone surface; wide screens use the bottom
    // banner instead of an oversized sheet.
    if (rules.placement === 'sheet' && !isMobile()) return 'bottom';
    return rules.placement;
  };

  const offsetPx = () => {
    try {
      const raw = getComputedStyle(document.documentElement).getPropertyValue('--pwa-banner-offset');
      const parsed = parseFloat(raw);
      if (!isFinite(parsed)) return 0;
      return Math.min(200, Math.max(0, Math.round(parsed)));
    } catch { return 0; }
  };

  const applyLayout = (element, placement) => {
    try {
      element.style.setProperty('--pwa-promo-offset', offsetPx() + 'px');
      if (placement === 'top') {
        const bar = document.getElementById('wpadminbar');
        const height = bar && typeof bar.getBoundingClientRect === 'function' ? Math.round(bar.getBoundingClientRect().height) : 0;
        element.style.setProperty('--pwa-promo-top', (height > 0 ? height : 0) + 'px');
      }
    } catch { /* CSS defaults still keep the surface inside the viewport */ }
  };

  const inlineSlot = () => document.querySelector('[data-pwa-promo-inline]');

  const releaseInlineSlot = () => {
    const slot = inlineSlot();
    if (!slot) return;
    try { slot.style.setProperty('min-height', '0px'); } catch { /* ignore */ }
  };

  const closeSurface = () => {
    const surface = document.querySelector('[data-pwa-promo]');
    if (surface) surface.remove();
    releaseInlineSlot();
  };

  const markInstalled = () => {
    state.installed = true;
    persist();
    closeSurface();
  };

  const showManual = surface => {
    const manual = surface && surface.querySelector('[data-pwa-promo-manual]');
    if (!manual) return;
    manual.removeAttribute('hidden');
  };

  const openDetails = () => {
    const surface = document.querySelector('[data-pwa-promo]');
    if (studio && typeof studio.openInstallUI === 'function') {
      // The designed interface is the only dialog, so the promotion surface is
      // removed once it exists. A null result means the replacement UI could not
      // open (design module off, renderer unavailable): the surface is kept and
      // the manual steps are shown inside it instead of leaving a dead end.
      Promise.resolve(studio.openInstallUI({ template: rules.opens_template })).then(element => {
        if (element) closeSurface();
        else showManual(surface);
      }, () => showManual(surface));
      return;
    }
    // Without the Studio module (for example a renderer that failed to load)
    // fall back to the controller's own help dialog rather than a second UI.
    closeSurface();
    if (controller && typeof controller.prompt === 'function' && controllerState() !== 'available') {
      try { controller.prompt(); } catch { /* the user gesture is already used */ }
    }
  };

  const install = surface => {
    const api = controller || window.PursaeWebApp;
    if (!api) { showManual(surface); return; }
    const name = controllerState();
    if (name === 'standalone') { closeSurface(); return; }
    if (name === 'installed-event' || controllerFlag('installed')) { markInstalled(); return; }
    if (name !== 'available') { showManual(surface); return; }
    // prompt() runs synchronously inside the click handler; the controller drops
    // the event before calling, so it can never be reused.
    try {
      Promise.resolve(api.prompt()).then(next => {
        if (next === 'accepted' || next === 'installed-event') markInstalled();
        else if (next === 'unsupported-manual') showManual(surface);
      }, () => showManual(surface));
    } catch {
      showManual(surface);
    }
  };

  // Dismissal semantics (Phase 7). The three choices are observably different:
  //   page     — hidden for the rest of this page view, nothing is stored;
  //   session  — hidden for this browser session (sessionStorage), nothing else;
  //   cooldown — a stored dismissedUntil blocks the surface for cooldown_days
  //              (0 behaves like a page dismissal because there is no window);
  //   never    — the small persistent "Don't show again" link only.
  // "default" is the × button and resolves to the administrator's
  // promotion.dismiss_action, defaulting to "cooldown".
  const dismissWith = requested => {
    const kind = requested === 'default' ? rules.dismiss_action : requested;
    const now = Date.now();
    if (kind === 'never') {
      state.never = true;
      memory.pageDismissed = true;
      memory.sessionDismissed = true;
      setSession(DISMISS_KEY, '1');
    } else if (kind === 'session') {
      memory.sessionDismissed = true;
      setSession(DISMISS_KEY, '1');
    } else if (kind === 'cooldown' && rules.cooldown_days > 0) {
      state.dismissedUntil = cooldownUntil(now, rules.cooldown_days);
    } else {
      memory.pageDismissed = true;
    }
    persist();
    closeSurface();
  };

  const wire = surface => {
    surface.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const dismiss = target.closest('[data-pwa-promo-dismiss]');
      if (dismiss) {
        event.preventDefault();
        dismissWith(dismiss.getAttribute('data-pwa-promo-dismiss'));
        return;
      }
      const toggle = target.closest('[data-pwa-promo-dismiss-toggle]');
      if (toggle) {
        event.preventDefault();
        const menu = surface.querySelector('.pwa-promo-fab-menu');
        if (!menu) return;
        const open = menu.hasAttribute('hidden');
        if (open) menu.removeAttribute('hidden');
        else menu.setAttribute('hidden', '');
        toggle.setAttribute('aria-expanded', String(open));
        return;
      }
      if (target.closest('[data-pwa-promo-open]')) {
        event.preventDefault();
        openDetails();
        return;
      }
      if (target.closest('[data-pwa-promo-install]')) {
        event.preventDefault();
        install(surface);
      }
    });
  };

  const ensureRenderer = () => {
    if (window.PursaeRenderer) return true;
    if (studio && typeof studio.ensureRenderer === 'function') {
      Promise.resolve(studio.ensureRenderer()).then(loaded => { if (loaded) evaluate(); }, () => {});
    }
    return false;
  };

  const build = () => {
    if (!ensureRenderer()) return null;
    const renderer = window.PursaeRenderer;
    if (!renderer || typeof renderer.renderPromotion !== 'function') return null;
    const placement = resolvedPlacement();
    if (placement === 'inline' && !inlineSlot()) return null;
    const surface = renderer.renderPromotion(data, { placement });
    if (placement === 'inline') {
      const slot = inlineSlot();
      if (!slot) return null;
      slot.append(surface);
    }
    applyLayout(surface, placement);
    wire(surface);
    return surface;
  };

  const show = () => {
    if (memory.shown) return;
    if (document.querySelector('[data-pwa-promo]')) return;
    const surface = build();
    if (!surface) return;
    memory.shown = true;
    memory.fallbackShown = true;
    const placement = surface.getAttribute('data-pwa-promo');
    if (placement !== 'inline') document.body.append(surface);
    if (storageOk) {
      state.impressions += 1;
      persist();
    }
  };

  const evaluate = () => {
    timer = null;
    if (memory.shown) return;
    // Global guard: one promotion instance per page. An open dialog is handled
    // by the rule engine as a *deferral* (not a rejection), so a designed install
    // dialog that is open now can still let the banner appear after it closes.
    if (document.querySelector('[data-pwa-promo]')) return;
    const env = currentEnv();
    const decision = eligible(state, rules, env);
    if (decision.ok) { show(); return; }
    if (decision.reason === 'delay') {
      const wait = typeof decision.waitMs === 'number' ? decision.waitMs : 250;
      timer = setTimeout(evaluate, Math.max(50, Math.min(60000, wait)));
      return;
    }
    if (decision.defer) {
      // Deferral is time-based while the modal/typing state lasts, so a visitor
      // who reads a dialog for longer than a few seconds still gets the banner
      // when it closes. The slow interval is only a safety net; the state end
      // events below re-evaluate immediately. A single `timer` is ever pending,
      // so this can never become a timer storm.
      watchDeferral();
      timer = setTimeout(evaluate, DEFER_RETRY_MS);
    }
  };

  // watchDeferral registers the events that end a deferral exactly once: a
  // dialog closing, a field losing focus (typing) and fullscreen ending. The
  // listener is passive: it only schedules a re-evaluation when nothing is shown
  // yet, and recheck() keeps at most one timer pending.
  const recheck = () => {
    if (memory.shown || document.querySelector('[data-pwa-promo]')) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(evaluate, 50);
  };
  const watchDeferral = () => {
    if (deferWatching) return;
    deferWatching = true;
    try {
      document.addEventListener('close', recheck, true);
      document.addEventListener('focusout', recheck, true);
      document.addEventListener('fullscreenchange', recheck, true);
    } catch { /* the slow retry in evaluate() still fires */ }
  };

  // The native event can arrive after this script (install.js owns the single
  // beforeinstallprompt handler); re-evaluate when the controller gains the
  // install capability or when the app gets installed.
  if (controller && typeof controller.onChange === 'function') {
    try {
      controller.onChange(next => {
        if (next === 'installed-event' || next === 'accepted') { markInstalled(); return; }
        if (next === 'available') evaluate();
      });
    } catch { /* the banner simply keeps its boot-time decision */ }
  }
  try {
    window.addEventListener('appinstalled', markInstalled);
  } catch { /* ignore */ }

  // If the designed interface opens from anywhere else (for example the page's
  // own install link) while the promotion is visible, the promotion yields: one
  // interface at a time. A dialog opened first is handled by the rule engine's
  // deferral instead.
  if (typeof MutationObserver === 'function') {
    try {
      const observer = new MutationObserver(() => {
        if (!document.querySelector('[data-pwa-promo]')) return;
        if (document.querySelector('dialog[open].pwa-studio-interface, [aria-modal="true"]')) closeSurface();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    } catch { /* the rule engine's per-show guard still prevents a second surface */ }
  }

  window.PursaePromotion = {
    version: 1,
    engine,
    rules,
    state: () => state,
    isShown: () => memory.shown,
    isFallback: () => !storageOk,
    placement: resolvedPlacement,
    refresh: evaluate,
    dismiss: dismissWith,
  };
  ensureRenderer();
  evaluate();
})();
