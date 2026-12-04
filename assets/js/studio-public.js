// Web App Studio public loader.
//
// install.js inserts this file only when the page carries a parsed
// #pwa-studio-data island (docs/studio/ARCHITECTURE.md §3/R5, §10.3). It loads
// the shared renderer and stylesheet from its own asset directory and wires the
// install controller. Phase 1 mounts no UI by itself: mount() is the entry point
// the later module phases call, and it only builds the dialog when the
// published design module is enabled.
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

  if (dir && !document.querySelector('link[data-pwa-studio-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = dir + 'studio.css' + query;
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

  // Builds the published design dialog. It is not opened here: a later phase
  // calls mount() from an explicit user action, so no dialog appears on load.
  const mount = () => ensureRenderer().then(r => {
    if (!r || !data.design || !data.design.enabled) return null;
    return r.renderDialog(data, platform());
  });

  window.PursaeStudio = { version: 1, data, controller, mount, base: dir + query };
})();
