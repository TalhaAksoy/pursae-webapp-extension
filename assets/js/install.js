(() => {
  'use strict';
  // The promotion rule engine is assets/js/promotion-rules.js, inserted below
  // (and only) when the published promotion is enabled. One decision function
  // is shared with the banner; without it install.js must not second-guess the
  // browser's install UI.
  const promotionEngine = () => {
    const scope = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null);
    const shared = scope ? scope.PursaePromotionRules : null;
    return shared && shared.engine ? shared.engine : null;
  };

  // This script's own asset directory (and its ?ver= cache-buster). Plugin assets
  // are served with a one-week cache, so every lazily inserted file must carry
  // the same version query as install.js itself.
  const self = document.currentScript;
  let assetDir = '', assetQuery = '';
  if (self && self.src) {
    try {
      const asset = new URL(self.src, location.href);
      asset.hash = '';
      asset.pathname = asset.pathname.replace(/[^/]*$/, '');
      assetDir = asset.origin + asset.pathname;
      assetQuery = asset.search;
    } catch { assetDir = ''; assetQuery = ''; }
  }
  const assetStyleDir = /\/js\/$/.test(assetDir) ? assetDir.replace(/js\/$/, '') + 'css/' : assetDir;
  // Styles for server-rendered Studio output are requested only when that
  // markup is actually on the page: an all-off site keeps exactly the rc.2
  // public asset set (docs/studio/phase4.md, phase5.md).
  const lazyStyle = (file, selector, marker) => {
    if (!assetStyleDir || typeof document.createElement !== 'function' || typeof document.querySelector !== 'function') return;
    if (!document.querySelector(selector) || document.querySelector('link[' + marker + ']')) return;
    const parent = document.head || document.documentElement;
    if (!parent || typeof parent.appendChild !== 'function') return;
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = assetStyleDir + file + assetQuery;
    style.setAttribute(marker, '');
    parent.appendChild(style);
  };
  lazyStyle('landing.css', '.pwa-landing', 'data-pwa-landing-css');
  lazyStyle('qr.css', '.pwa-qr', 'data-pwa-qr-css');
  const links = [...document.querySelectorAll('a.pwa-install[href="#pwa-install-help"]')];
  if (!window.isSecureContext) return;
  const manifests = [...document.querySelectorAll('link[rel~="manifest"]')];
  if (manifests.length !== 1) return;
  const url = new URL(manifests[0].href);
  if (url.origin !== location.origin || !url.pathname.endsWith('/wp-json/pursae-web-app/v1/manifest')) return;

  // Optional Studio payload. Only a parsed island enables the extra UI asset.
  let studio = null;
  try {
    const node = typeof document.getElementById === 'function' ? document.getElementById('pwa-studio-data') : null;
    if (node && node.textContent) studio = JSON.parse(node.textContent);
  } catch { studio = null; }
  // The install-experience module replaces rc.2's plain help dialog with the
  // designed interface, and only when the administrator enabled it and
  // published it (the island is published data, never the draft).
  const designOn = !!(studio && studio.design && studio.design.enabled);

  // D2: the browser's own install UI is only intercepted when an install link
  // or a promotion that will actually show exists. The shared rule engine
  // (assets/js/promotion-rules.js) makes that decision; it is inserted right
  // after this script and only on a promotion page, so an all-off site keeps
  // exactly its rc.2 assets.
  function promotionWillShow() {
    const engine = promotionEngine();
    if (!engine || typeof engine.mayShowNow !== 'function') return false;
    const hasInline = typeof document.querySelector === 'function' && !!document.querySelector('[data-pwa-promo-inline]');
    return engine.mayShowNow(studio, { standalone: standalone(), installed, hasInline });
  }

  const modes = ['standalone', 'fullscreen', 'minimal-ui'].map(mode => matchMedia('(display-mode: ' + mode + ')'));
  let installed = false;
  let deferred = null; // the beforeinstallprompt event; consumed at most once
  let studioReady = null; // resolves with window.PursaeStudio when the UI module loaded
  let state = 'unknown';
  const subscribers = [];
  const standalone = () => navigator.standalone === true || modes.some(mode => mode.matches);

  // A consumer must exist: an install link (rc.2 shortcode/block, landing CTA) or
  // an enabled promotion. Whether that promotion can actually show for this page
  // and visitor is decided by the shared engine inside the event handler (D2).
  if (!links.length && !(studio && studio.promotion && studio.promotion.enabled === true)) return;
  const refresh = () => links.forEach(link => { link.hidden = installed || standalone(); });
  const setState = next => {
    if (state === next) return;
    state = next;
    refresh();
    subscribers.forEach(fn => { try { fn(state); } catch { /* a bad subscriber must not break installation */ } });
  };
  modes.forEach(mode => mode.addEventListener('change', refresh));
  refresh();

  // Platform detection refines the wording only; capability comes from the event.
  const platform = () => {
    const ua = navigator.userAgent || '';
    const touchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) return 'other';
    if (/iPhone|iPad|iPod/i.test(ua) || touchMac) return 'ios_safari';
    if (/SamsungBrowser/i.test(ua)) return 'samsung_internet';
    if (/Edg/i.test(ua)) return 'edge';
    if (/Firefox|FxiOS/i.test(ua)) return 'firefox';
    if (/Android/i.test(ua)) return 'android_chrome';
    if (/Chrome|Chromium|CriOS/i.test(ua)) return 'desktop_chrome';
    if (/Macintosh/i.test(ua) && /Safari/i.test(ua)) return 'mac_safari';
    return 'other';
  };
  const publishedSteps = key => {
    const table = studio && studio.strings && studio.strings.manual;
    return table && typeof table[key] === 'string' ? table[key] : '';
  };
  const manualSteps = () => {
    const key = platform();
    return { platform: key, text: publishedSteps(key) };
  };

  // F4: a lazy asset that never answers must not leave the control inert; a
  // bounded wait resolves null so the rc.2 help path still runs. The timer has a
  // cancel path: once the asset answers, nothing is left pending.
  const bounded = promise => {
    let timer = null;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), 2500); });
    return Promise.race([promise, timeout]).finally(() => { if (timer !== null) clearTimeout(timer); });
  };

  // The manual help dialog and its platform wording live in a separate file
  // requested only when a visitor actually needs them. That keeps the rc.2
  // string table off the critical path of every page load. A failed request is
  // not fatal: the next click can request it again.
  let helpPromise = null;
  let helpFailed = false;
  function helpOptions() {
    // Title/close are localized by install-help.js; published Studio copy wins.
    return { steps: publishedSteps(platform()), strings: studio && studio.strings };
  }
  function loadHelp() {
    if (!helpPromise) {
      const parent = document.head || document.documentElement;
      if (!assetDir || typeof document.createElement !== 'function' || !parent || typeof parent.appendChild !== 'function') return null;
      helpFailed = false;
      helpPromise = new Promise(resolve => {
        const script = document.createElement('script');
        script.src = assetDir + 'install-help.js' + assetQuery;
        script.defer = true;
        script.setAttribute('data-pwa-help', '');
        script.addEventListener('load', () => resolve(window.PursaeInstallHelp || null));
        script.addEventListener('error', () => { helpFailed = true; resolve(null); });
        parent.appendChild(script);
      }).then(help => {
        // A failed request may be retried by a later click; a pending one is
        // reused so two clicks never insert two copies of the asset.
        if (!help) helpPromise = null;
        return help;
      });
    }
    return helpPromise;
  }
  function clearHelpNote(trigger) {
    if (!trigger || !trigger.parentNode || typeof trigger.parentNode.querySelector !== 'function') return;
    const note = trigger.parentNode.querySelector('[data-pwa-help-note]');
    if (note && typeof note.remove === 'function') note.remove();
  }
  function noteHelpUnavailable(trigger) {
    // D4: the trigger is never removed. A status line next to it explains what
    // happened and the link stays clickable, so the help asset can be retried
    // (and a late asset still works on the next click).
    if (!trigger || !trigger.parentNode) return;
    const parent = trigger.parentNode;
    const existing = typeof parent.querySelector === 'function' ? parent.querySelector('[data-pwa-help-note]') : null;
    const message = existing || document.createElement('p');
    message.setAttribute('role', 'status');
    message.setAttribute('data-pwa-help-note', '');
    message.textContent = /^tr(?:-|$)/i.test(document.documentElement.lang || '')
      ? 'Yükleme yardımı yüklenemedi. Bağlantıyı yeniden deneyin veya tarayıcı menüsünü kullanın.'
      : 'The install help could not be loaded. Try the link again, or use your browser menu.';
    if (!existing && typeof parent.insertBefore === 'function') parent.insertBefore(message, trigger.nextSibling || null);
  }
  function openHelp(trigger) {
    if (!trigger) return;
    if (window.PursaeInstallHelp) { window.PursaeInstallHelp.open(trigger, helpOptions()); return; }
    const loading = loadHelp();
    if (!loading) return;
    bounded(loading).then(help => {
      if (help && typeof help.open === 'function') { clearHelpNote(trigger); help.open(trigger, helpOptions()); return; }
      // A slow-but-successful asset is not auto-opened after the wait; the
      // trigger stays and the next click opens it. A failed request is cleared
      // above so the next click requests it again.
      if (helpFailed) helpFailed = false;
      noteHelpUnavailable(trigger);
    });
  }

  // prompt() is called synchronously in the user gesture; the event is dropped
  // before the call so a second click can never reuse a consumed event.
  async function requestPrompt(trigger) {
    if (standalone()) { setState('standalone'); return state; }
    if (installed) { setState('installed-event'); return state; }
    if (state === 'prompting') return state;
    const event = deferred;
    if (!event || typeof event.prompt !== 'function') {
      setState('unsupported-manual');
      if (trigger) openHelp(trigger);
      return state;
    }
    deferred = null;
    setState('prompting');
    try {
      const call = event.prompt();
      await call;
      const choice = await event.userChoice;
      setState(choice && choice.outcome === 'accepted' ? 'accepted' : 'dismissed');
    } catch {
      setState('unsupported-manual');
      if (trigger && !installed && !standalone()) openHelp(trigger);
    }
    return state;
  }

  const api = {
    state: () => state,
    prompt: () => requestPrompt(null),
    manualSteps,
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      subscribers.push(fn);
      return () => {
        const i = subscribers.indexOf(fn);
        if (i >= 0) subscribers.splice(i, 1);
      };
    },
    installed: () => installed || state === 'installed-event',
    standalone,
  };
  window.PursaeWebApp = api;
  if (standalone()) state = 'standalone';

  addEventListener('beforeinstallprompt', event => {
    if (installed || standalone()) return;
    if (typeof event.prompt !== 'function') return;
    // D2: intercept only when this page has a consumer that will actually show
    // an install control. Otherwise the browser's own install UI stays intact
    // (no preventDefault), which is the rc.2 behaviour.
    if (!links.length && !promotionWillShow()) return;
    event.preventDefault();
    deferred = event;
    setState('available');
  });
  addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    setState('installed-event');
  });
  document.addEventListener('click', event => {
    const trigger = event.target instanceof Element ? event.target.closest('a.pwa-install') : null;
    if (!trigger || !links.includes(trigger)) return;
    event.preventDefault();
    if (designOn) return openDesigned(trigger);
    return requestPrompt(trigger);
  });

  // Studio UI is loaded only for a parsed island and only from install.js's own
  // asset directory (strict-dynamic allows the created script; no nonce needed).
  if (studio) {
    // Reuse this script's own directory and ?ver= (computed at the top).
    const dir = assetDir, query = assetQuery;
    const loaded = typeof document.querySelector === 'function' && document.querySelector('script[data-pwa-studio]');
    const parent = document.head || document.documentElement;
    if (dir && !loaded && typeof document.createElement === 'function' && parent && typeof parent.appendChild === 'function') {
      // The shared promotion rules are requested only when the published
      // promotion is enabled (an all-off site keeps exactly two assets), and
      // before studio-public.js so promotion.js can never run without them.
      const insertStudio = () => new Promise(resolve => {
        const extra = document.createElement('script');
        extra.src = dir + 'studio-public.js' + query;
        extra.defer = true;
        extra.setAttribute('data-pwa-studio', '');
        // Resolved on load so the first click can open the designed interface
        // without losing the user gesture; a failed load falls back to rc.2 help.
        extra.addEventListener('load', () => resolve(window.PursaeStudio || null));
        extra.addEventListener('error', () => resolve(null));
        parent.appendChild(extra);
      });
      const needsRules = studio.promotion && studio.promotion.enabled === true && !promotionEngine();
      if (needsRules) {
        const rulesReady = new Promise(resolve => {
          const rules = document.createElement('script');
          rules.src = dir + 'promotion-rules.js' + query;
          rules.defer = true;
          rules.setAttribute('data-pwa-promotion-rules', '');
          rules.addEventListener('load', resolve);
          rules.addEventListener('error', resolve);
          parent.appendChild(rules);
        });
        studioReady = rulesReady.then(insertStudio);
      } else {
        studioReady = insertStudio();
      }
    }
  }
  if (!studioReady) studioReady = Promise.resolve(typeof window !== 'undefined' ? window.PursaeStudio || null : null);

  // openDesigned waits for the Studio module (already inserted above) and opens
  // the designed install interface. When it cannot, rc.2's help dialog is used
  // instead so the visitor is never left without instructions.
  let opening = false;
  function openDesigned(trigger) {
    if (standalone()) { setState('standalone'); return Promise.resolve(null); }
    if (opening) return Promise.resolve(null);
    opening = true;
    return bounded(studioReady).then(studioUI => {
      opening = false;
      if (studioUI && typeof studioUI.openInstallUI === 'function') {
        return studioUI.openInstallUI({ trigger }).then(element => element || requestPrompt(trigger));
      }
      return requestPrompt(trigger);
    }, () => { opening = false; return requestPrompt(trigger); });
  }
})();
