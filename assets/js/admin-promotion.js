// Web App Studio — admin preview for the Phase 6 install promotion.
//
// Loaded lazily by assets/js/admin.js only on the plugin page when the
// "Install promotion" section exists. It never saves: the normal Save draft
// button posts the same nonce form and the server re-validates and writes the
// Studio draft. The previews are built by the public renderer
// (assets/js/renderer.js) from the draft data, so the administrator sees the
// same surface the visitor would get after publishing.
(() => {
  'use strict';
  const host = document.querySelector('#pwa-promotion-admin');
  if (!host) return;
  let payload;
  try { payload = JSON.parse(host.dataset.pwaPromotionPayload || '{}'); } catch { return; }
  if (!payload.app) return;

  const self = document.currentScript;
  let dir = '', query = '';
  if (self && self.src) {
    try {
      const asset = new URL(self.src, location.href);
      asset.hash = '';
      asset.pathname = asset.pathname.replace(/[^/]*$/, '');
      dir = asset.origin + asset.pathname;
      query = asset.search;
    } catch { dir = ''; query = ''; }
  }

  const loadRenderer = () => new Promise(resolve => {
    if (window.PursaeRenderer) { resolve(window.PursaeRenderer); return; }
    if (!dir) { resolve(null); return; }
    const element = document.createElement('script');
    element.src = dir + 'renderer.js' + query;
    element.defer = true;
    element.setAttribute('data-pwa-promo-renderer', '');
    element.addEventListener('load', () => resolve(window.PursaeRenderer || null));
    element.addEventListener('error', () => resolve(null));
    document.head.append(element);
  });

  const value = name => {
    const field = host.querySelector(`[name="${name}"]`);
    return field ? field.value : '';
  };
  const checked = name => {
    const field = host.querySelector(`[name="${name}"]`);
    return !!(field && field.checked);
  };
  const lines = name => value(name).split('\n').map(line => line.trim()).filter(Boolean).slice(0, 16);

  // readDraft mirrors the submitted shape closely enough for a faithful preview;
  // the server's Normalize/ValidatePromotion remains authoritative on save.
  const readDraft = () => ({
    enabled: checked('promotion_enabled'),
    placement: value('promotion_placement') || 'bottom',
    opens_template: value('promotion_opens_template') || 'minimal',
    message: value('promotion_message').slice(0, 140),
    delay_s: Number(value('promotion_delay')) || 0,
    min_pageviews: Number(value('promotion_min_pageviews')) || 0,
    min_visits: Number(value('promotion_min_visits')) || 0,
    devices: value('promotion_devices') || 'all',
    only_native: checked('promotion_only_native'),
    include_paths: lines('promotion_include_paths'),
    exclude_paths: lines('promotion_exclude_paths'),
    cooldown_days: Number(value('promotion_cooldown')) || 0,
    max_impressions: Number(value('promotion_max_impressions')) || 0,
    dismiss_action: value('promotion_dismiss_action') || 'cooldown',
  });

  const stages = [...host.querySelectorAll('[data-pwa-promo-stage]')];
  let renderer = null;

  const paint = () => {
    if (!renderer) return;
    const promotion = readDraft();
    for (const stage of stages) {
      const placement = stage.getAttribute('data-pwa-promo-stage');
      stage.replaceChildren();
      const surface = renderer.renderPromotion(
        { app: payload.app, design: payload.design, promotion, strings: payload.strings },
        { placement, preview: true, platform: 'other' },
      );
      // A preview is a picture of the surface: it must not be clickable, must
      // not take focus and must not be announced as a live region twice.
      surface.removeAttribute('role');
      surface.removeAttribute('data-pwa-promo-surface');
      surface.setAttribute('aria-hidden', 'true');
      // The preview is a picture of the surface: inert (plus tabindex -1 for
      // every control) keeps its buttons out of the tab order and out of the
      // accessibility tree, so axe's aria-hidden-focus rule stays clean.
      if ('inert' in surface) surface.inert = true;
      for (const node of surface.querySelectorAll('button, a[href], input, select, textarea')) node.tabIndex = -1;
      surface.classList.add('pwa-promo-preview-instance');
      stage.append(surface);
    }
  };

  const wire = () => {
    let scheduled = false;
    const update = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; paint(); });
    };
    host.addEventListener('input', update);
    host.addEventListener('change', update);
  };

  loadRenderer().then(loaded => {
    renderer = loaded;
    paint();
    wire();
  });

  // ---------------------------------------------- timing preset mapping ----
  // The mapping is shown, not implied: the same rule fields the engine reads.
  const share = globalThis.PursaeShareLib;
  const map = document.getElementById('pwa-promotion-timing-map');
  const valueOf = name => {
    // Radio groups have many inputs: read the checked one, never the first.
    const node = host.querySelector(`[name="${name}"]:checked`) || host.querySelector(`[name="${name}"]`);
    return node ? node.value : '';
  };
  const checkedValue = name => {
    const node = host.querySelector(`[name="${name}"]`);
    return !!(node && node.checked);
  };
  const paintMapping = () => {
    if (!map || !share) return;
    const preset = share.timingPreset(valueOf('promotion_timing'));
    const rules = preset || {
      delay_s: Number(valueOf('promotion_delay')) || 0,
      min_pageviews: Number(valueOf('promotion_min_pageviews')) || 0,
      min_visits: Number(valueOf('promotion_min_visits')) || 0,
      only_native: checkedValue('promotion_only_native'),
    };
    const tr = document.body.dataset.lang === 'tr' || host.dataset.pwaLang === 'tr';
    const installed = rules.only_native ? (tr ? 'açık' : 'on') : (tr ? 'kapalı' : 'off');
    map.textContent = tr
      ? 'Eşleme: ' + rules.delay_s + ' sn gecikme, ' + rules.min_pageviews + ' sayfa görüntüleme, ' +
        rules.min_visits + ' ziyaret, yalnızca yerel yükleme = ' + installed + '.'
      : 'Mapped to: delay ' + rules.delay_s + ' s, ' + rules.min_pageviews + ' page views, ' +
        rules.min_visits + ' visits, native install required = ' + installed + '.';
  };
  paintMapping();
  const presetRadio = id => host.querySelector(`input[name="promotion_timing"][value="${id}"]`);
  // The preset is a VIEW of the four rule fields, so at submit time it is
  // recomputed from the numbers actually posted. A preset never overwrites a
  // value the administrator can see (the no-JS form still works because the
  // visible choice and the numbers always describe the same rules).
  host.closest('form')?.addEventListener('submit', () => {
    if (!share) return;
    const value = share.timingValue({
      delay_s: Number(valueOf('promotion_delay')) || 0,
      min_pageviews: Number(valueOf('promotion_min_pageviews')) || 0,
      min_visits: Number(valueOf('promotion_min_visits')) || 0,
      only_native: checkedValue('promotion_only_native'),
    });
    const radio = presetRadio(value) || presetRadio('custom');
    if (radio) radio.checked = true;
  });
  // Choosing a preset writes its four rule fields into the visible Advanced
  // inputs, so the saved rules are the preset's rules (and the no-JS form still
  // works). The mapping line is repainted after the values are in place.
  host.addEventListener('change', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.name === 'promotion_timing') {
      const preset = share && share.timingPreset(target.value);
      if (preset) {
        const set = (name, value) => {
          const node = host.querySelector(`[name="${name}"]`);
          if (node) node.value = String(value);
        };
        set('promotion_delay', preset.delay_s);
        set('promotion_min_pageviews', preset.min_pageviews);
        set('promotion_min_visits', preset.min_visits);
        const native = host.querySelector('[name="promotion_only_native"]');
        if (native) native.checked = !!preset.only_native;
      }
    }
    paintMapping();
  });
  host.addEventListener('input', paintMapping);

  // ------------------------------------------------------- simulation ------
  // These buttons act on the banner inside the Site Preview. Install is a
  // simulation: the framed page has no install handler, so the real browser
  // prompt can never be opened from here.
  const simStatus = document.getElementById('pwa-promo-sim-status');
  const tr = host.dataset.pwaLang === 'tr';
  const messages = {
    shown: tr ? 'Banner önizlemede gösterildi.' : 'The banner is shown in the preview.',
    dismissed: tr ? 'Banner kapatıldı (simülasyon).' : 'The banner was dismissed (simulated).',
    details: tr ? 'Ayrıntılar canlı sitede yükleme penceresini açar (simülasyon).' : 'Details would open the install window on your live site (simulated).',
    install: tr ? 'Yükle simülasyondur; tarayıcının gerçek istemi açılmadı.' : 'Install is simulated; the real browser prompt was not opened.',
    manual: tr ? 'Elle yükleme adımları gösterildi.' : 'The manual steps are shown.',
  };
  for (const button of host.querySelectorAll('[data-pwa-promo-sim]')) {
    button.addEventListener('click', () => {
      const kind = button.getAttribute('data-pwa-promo-sim');
      const result = globalThis.PursaeSitePreview?.simulate(kind) || '';
      if (simStatus) simStatus.textContent = result ? (messages[kind] || '') : (tr ? 'Önizleme hazır değil.' : 'The preview is not ready.');
    });
  }
})();
