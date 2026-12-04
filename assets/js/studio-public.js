// Web App Studio public install interface.
//
// install.js inserts this file only when the page carries a parsed
// #pwa-studio-data island (docs/studio/ARCHITECTURE.md §3/R5, §10.3). It loads
// the shared renderer and stylesheet from its own asset directory and wires the
// install controller.
//
// Nothing is rendered on load: the designed interface opens only from an
// explicit user action (the existing install link/shortcode/block, or the
// Phase 6 banner through openInstallUI). It complements the browser's own
// install mechanism, never replaces or imitates it, and never auto-prompts.
(() => {
  'use strict';
  let data = null;
  try {
    const node = document.getElementById('pwa-studio-data');
    if (node && node.textContent) data = JSON.parse(node.textContent);
  } catch { data = null; }
  if (!data) return;

  const self = document.currentScript;
  let dir = '', query = '';
  if (self && self.src) {
    try {
      const asset = new URL(self.src, location.href);
      asset.hash = '';
      asset.pathname = asset.pathname.replace(/[^/]*$/, '');
      // Carry our own ?ver= cache-buster to renderer.js and studio.css; plugin
      // assets are cached for a week, so dropping it would serve stale files.
      dir = asset.origin + asset.pathname;
      query = asset.search;
    } catch { dir = ''; query = ''; }
  }

  const append = el => {
    const parent = document.head || document.documentElement;
    if (parent && typeof parent.appendChild === 'function') parent.appendChild(el);
  };

  // js/ and css/ are sibling package directories; derive the stylesheet URL
  // from this script's own location instead of assuming a flattened layout.
  const styleDir = /\/js\/$/.test(dir) ? dir.replace(/js\/$/, '') + 'css/' : dir;

  if (dir && !document.querySelector('link[data-pwa-studio-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = styleDir + 'studio.css' + query;
    link.setAttribute('data-pwa-studio-css', '');
    append(link);
  }

  let renderer = null;
  let pending = null;
  const ensureRenderer = () => {
    if (renderer || window.PursaeRenderer) {
      renderer = window.PursaeRenderer;
      return Promise.resolve(renderer);
    }
    if (pending) return pending;
    pending = new Promise(resolve => {
      if (!dir) { resolve(null); return; }
      const el = document.createElement('script');
      el.src = dir + 'renderer.js' + query;
      el.defer = true;
      el.setAttribute('data-pwa-studio-renderer', '');
      el.addEventListener('load', () => { renderer = window.PursaeRenderer || null; resolve(renderer); });
      el.addEventListener('error', () => resolve(null));
      append(el);
    });
    return pending;
  };

  const controller = window.PursaeWebApp || null;
  const platform = () => {
    try {
      const steps = controller && controller.manualSteps ? controller.manualSteps() : null;
      return steps && steps.platform ? steps.platform : 'other';
    } catch { return 'other'; }
  };

  const enabled = () => !!(data.design && data.design.enabled);
  const strings = () => (data && data.strings) || {};

  const focusable = el => {
    const nodes = el.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    return Array.from(nodes).filter(node => !node.disabled && node.getAttribute('aria-hidden') !== 'true' && node.hidden !== true);
  };

  let current = null;

  function shut(instance) {
    if (!instance || instance !== current) return;
    current = null;
    const { element, modal, trigger } = instance;
    if (typeof instance.unsubscribe === 'function') instance.unsubscribe();
    if (typeof instance.escape === 'function') document.removeEventListener('keydown', instance.escape);
    if (modal) {
      if (element.open) element.close();
      else element.remove();
    } else {
      element.remove();
    }
    const target = trigger && trigger.isConnected && !trigger.hidden ? trigger : null;
    if (target && typeof target.focus === 'function') target.focus();
  }

  function showManual(instance) {
    const manual = instance.element.querySelector('[data-pwa-studio-manual]');
    if (!manual) return;
    manual.removeAttribute('hidden');
    manual.setAttribute('tabindex', '-1');
    if (typeof manual.focus === 'function') manual.focus();
  }

  function showInstalled(instance) {
    const status = instance.element.querySelector('[data-pwa-studio-status]');
    if (status) {
      status.textContent = strings().installed || 'Installed.';
      status.removeAttribute('hidden');
    }
    const install = instance.element.querySelector('[data-pwa-studio-install]');
    if (install) {
      install.setAttribute('disabled', '');
      install.hidden = true;
    }
    const via = instance.element.querySelector('.pwa-studio-via');
    if (via) via.hidden = true;
    const manual = instance.element.querySelector('[data-pwa-studio-manual]');
    if (manual) manual.setAttribute('hidden', '');
  }

  // requestInstall is the only place that calls the controller's prompt(). It
  // runs inside the click handler, so prompt() is invoked synchronously in the
  // user gesture (the controller drops the event before prompting, so it can
  // never be reused).
  function requestInstall(instance) {
    if (instance.busy) return;
    const api = window.PursaeWebApp || controller;
    if (!api) { showManual(instance); return; }
    const state = typeof api.state === 'function' ? api.state() : 'unknown';
    if (state === 'standalone') { shut(instance); return; }
    if (state === 'installed-event' || api.installed()) { showInstalled(instance); return; }
    if (state !== 'available') { showManual(instance); return; }
    instance.busy = true;
    let outcome;
    try {
      outcome = api.prompt();
    } catch {
      instance.busy = false;
      showManual(instance);
      return;
    }
    Promise.resolve(outcome).then(next => {
      instance.busy = false;
      if (next === 'accepted') showInstalled(instance);
      else if (next === 'unsupported-manual') showManual(instance);
    }, () => {
      instance.busy = false;
      showManual(instance);
    });
  }

  function wire(instance) {
    const el = instance.element;
    el.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-pwa-studio-install]')) {
        event.preventDefault();
        requestInstall(instance);
        return;
      }
      if (target.closest('[data-pwa-studio-close]')) {
        event.preventDefault();
        shut(instance);
        return;
      }
      const scroll = target.closest('[data-pwa-studio-scroll]');
      if (scroll) {
        event.preventDefault();
        const track = el.querySelector('[data-pwa-studio-track]');
        if (!track) return;
        const step = Number(scroll.getAttribute('data-pwa-studio-scroll')) || 1;
        const delta = Math.max(120, Math.round((track.clientWidth || 320) * 0.9)) * step;
        const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (typeof track.scrollBy === 'function') {
          track.scrollBy({ left: delta, behavior: reduced ? 'auto' : 'smooth' });
        } else {
          track.scrollLeft = (track.scrollLeft || 0) + delta;
        }
        // Keep the focus ring visible on the screenshot the user just moved to.
        const shot = track.querySelector('.pwa-studio-shot');
        if (shot && typeof shot.scrollIntoView === 'function' && !reduced) {
          shot.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
        }
      }
    });

    if (instance.modal) {
      // Native showModal() already keeps the background inert; cycle Tab inside
      // the dialog too so the focus trap cannot be escaped through a browser
      // quirk, and restore focus on Escape (the dialog's close event).
      el.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        const items = focusable(el);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === el)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      });
      el.addEventListener('close', () => {
        if (typeof instance.unsubscribe === 'function') instance.unsubscribe();
        if (current === instance) current = null;
        const target = instance.trigger && instance.trigger.isConnected && !instance.trigger.hidden ? instance.trigger : null;
        el.remove();
        if (target && typeof target.focus === 'function') target.focus();
      });
    } else {
      el.setAttribute('tabindex', '-1');
      instance.escape = event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        shut(instance);
      };
      document.addEventListener('keydown', instance.escape);
    }

    if (controller && typeof controller.onChange === 'function') {
      instance.unsubscribe = controller.onChange(state => {
        if (state === 'installed-event' && current === instance) showInstalled(instance);
      });
    }
  }

  // openInstallUI builds, opens and focuses the designed interface. It is the
  // single entry point for the install link/shortcode/block (install.js) and for
  // the Phase 6 Smart Banner.
  function openInstallUI(options) {
    // Phase 6 (Smart Banner) may pass a template name directly; both forms are
    // accepted so the exported entry point stays a one-argument call.
    const opts = typeof options === 'string' ? { template: options } : (options && typeof options === 'object' ? options : {});
    if (!enabled()) return Promise.resolve(null);
    if (current) return Promise.resolve(current.element);
    const api = window.PursaeWebApp || controller;
    if (api) {
      // Standalone means the app already runs as an installed app: show nothing.
      if (typeof api.standalone === 'function' && api.standalone()) return Promise.resolve(null);
      if (typeof api.state === 'function' && api.state() === 'installed-event') {
        // Already installed: a short confirmation only, no promotion.
        return ensureRenderer().then(r => {
          if (!r) return null;
          const built = r.render(data, { platform: opts.platform || platform(), width: opts.width, template: opts.template });
          return present(built, opts, true);
        });
      }
    }
    return ensureRenderer().then(r => {
      if (!r) return null;
      const built = r.render(data, { platform: opts.platform || platform(), width: opts.width, template: opts.template });
      return present(built, opts, false);
    });
  }

  function present(built, opts, installedOnly) {
    const trigger = opts.trigger && opts.trigger.isConnected ? opts.trigger : null;
    const instance = { element: built.element, modal: built.modal, template: built.template, trigger, busy: false };
    current = instance;
    wire(instance);
    if (built.modal) {
      document.body.append(built.element);
      if (typeof built.element.showModal === 'function') built.element.showModal();
      else built.element.setAttribute('open', '');
    } else {
      document.body.append(built.element);
    }
    const install = built.element.querySelector('[data-pwa-studio-install]');
    if (installedOnly) showInstalled(instance);
    else if (install) install.focus();
    return built.element;
  }

  // mount builds the interface without opening it, for callers that need the
  // element (it is what phase 1 documented and what the tests exercise).
  const mount = () => ensureRenderer().then(r => {
    if (!r || !enabled()) return null;
    return r.render(data, { platform: platform() }).element;
  });

  window.PursaeStudio = {
    version: 2,
    data,
    controller,
    mount,
    openInstallUI,
    // ensureRenderer lets the Phase 6 promotion load the shared renderer lazily
    // without a second loader or a second UI implementation.
    ensureRenderer,
    isOpen: () => !!current,
    close: () => shut(current),
    base: dir + query,
  };

  // Phase 6: the Smart Install Banner is a separate lazy file, requested only
  // when the PUBLISHED promotion is enabled. It reuses this module's renderer
  // and openInstallUI, so install.js stays unchanged and no page without a
  // promotion ever requests it.
  if (data.promotion && data.promotion.enabled === true && dir
    && !document.querySelector('script[data-pwa-promotion]')) {
    const promotion = document.createElement('script');
    promotion.src = dir + 'promotion.js' + query;
    promotion.defer = true;
    promotion.setAttribute('data-pwa-promotion', '');
    append(promotion);
  }
})();
