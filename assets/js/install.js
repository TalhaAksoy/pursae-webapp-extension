(() => {
  'use strict';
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
  // Landing page styles are inserted only when the server-rendered landing
  // markup is actually on this page: a site that does not use the landing
  // module keeps exactly the rc.2 public asset set (docs/studio/phase4.md).
  if (assetStyleDir && typeof document.querySelector === 'function' && document.querySelector('.pwa-landing')
    && !document.querySelector('link[data-pwa-landing-css]')) {
    const parent = document.head || document.documentElement;
    if (parent && typeof document.createElement === 'function' && typeof parent.appendChild === 'function') {
      const style = document.createElement('link');
      style.rel = 'stylesheet';
      style.href = assetStyleDir + 'landing.css' + assetQuery;
      style.setAttribute('data-pwa-landing-css', '');
      parent.appendChild(style);
    }
  }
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
  // rc.2 behaviour: a page with no install link and no Studio consumer keeps the
  // browser's own install UI. Intercepting (preventDefault) without a consumer
  // would suppress the native mini-infobar for nothing.
  if (!links.length && !studio) return;

  const tr = /^tr(?:-|$)/i.test(document.documentElement.lang);
  const t = (en, turkish) => tr ? turkish : en;
  const copy = (key, fallback) => studio && studio.strings && typeof studio.strings[key] === 'string' ? studio.strings[key] : fallback;
  const modes = ['standalone', 'fullscreen', 'minimal-ui'].map(mode => matchMedia('(display-mode: ' + mode + ')'));
  let installed = false;
  let deferred = null; // the beforeinstallprompt event; consumed at most once
  let studioReady = null; // resolves with window.PursaeStudio when the UI module loaded
  let state = 'unknown';
  const subscribers = [];
  const standalone = () => navigator.standalone === true || modes.some(mode => mode.matches);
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
  // rc.2 wording, kept for pages without a Studio payload.
  function fallback() {
    const ua = navigator.userAgent || '';
    if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) {
      return t('Open this page in your regular browser, then look for an install option.',
        'Bu sayfayı normal tarayıcınızda açın ve yükleme seçeneğini arayın.');
    }
    if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      return t('In Safari, open Share → Add to Home Screen, then confirm.',
        'Safari’de Paylaş → Ana Ekrana Ekle seçeneğini açın ve onaylayın.');
    }
    if (/Android/i.test(ua)) return t('Open your browser menu and choose Install app or Add to Home screen, if available.',
      'Tarayıcı menüsünde varsa Uygulamayı yükle veya Ana ekrana ekle seçeneğini kullanın.');
    if (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrom(e|ium)|Edg|Firefox/i.test(ua)) {
      return t('In supported Safari versions, choose File → Add to Dock.',
        'Destekleyen Safari sürümlerinde Dosya → Dock’a Ekle seçeneğini kullanın.');
    }
    return t('Look for an install icon in the address bar or an install option in the browser menu. If neither is available, use the website normally.',
      'Adres çubuğunda yükleme simgesi veya tarayıcı menüsünde yükleme seçeneği arayın. İkisi de yoksa siteyi normal şekilde kullanın.');
  }
  const manualSteps = () => {
    const key = platform();
    return { platform: key, text: publishedSteps(key) || fallback() };
  };
  const guidance = () => manualSteps().text;

  let dialog;
  function showHelp(trigger) {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) {
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = guidance();
      trigger.replaceWith(message);
      return;
    }
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'pwa-help';
      dialog.setAttribute('aria-label', t('Installation help', 'Yükleme yardımı'));
      const title = document.createElement('h2');
      title.textContent = copy('title', t('Install this app', 'Bu uygulamayı yükleyin'));
      const details = document.createElement('p');
      details.textContent = guidance();
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = copy('close', t('Close', 'Kapat'));
      close.addEventListener('click', () => dialog.close());
      dialog.append(title, details, close);
      document.body.append(dialog);
    }
    if (!dialog.open) {
      dialog.addEventListener('close', () => trigger.focus(), { once: true });
      dialog.showModal();
    }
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
      if (trigger) showHelp(trigger);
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
      if (trigger && !installed && !standalone()) showHelp(trigger);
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
    if (typeof event.prompt === 'function') {
      event.preventDefault();
      deferred = event;
      setState('available');
    }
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
      const extra = document.createElement('script');
      extra.src = dir + 'studio-public.js' + query;
      extra.defer = true;
      extra.setAttribute('data-pwa-studio', '');
      // Resolved on load so the first click can open the designed interface
      // without losing the user gesture; a failed load falls back to rc.2 help.
      studioReady = new Promise(resolve => {
        extra.addEventListener('load', () => resolve(window.PursaeStudio || null));
        extra.addEventListener('error', () => resolve(null));
      });
      parent.appendChild(extra);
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
    return studioReady.then(studioUI => {
      opening = false;
      if (studioUI && typeof studioUI.openInstallUI === 'function') {
        return studioUI.openInstallUI({ trigger }).then(element => element || requestPrompt(trigger));
      }
      return requestPrompt(trigger);
    }, () => { opening = false; return requestPrompt(trigger); });
  }
})();
