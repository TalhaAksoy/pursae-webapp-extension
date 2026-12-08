// Install banner (Share & Promote) — admin behaviour.
//
// Loaded lazily by assets/js/admin.js only when the banner screen is rendered. It
// never saves: the normal Save draft button posts the same nonce form and the
// server re-validates and writes the Studio draft. The banner itself is painted
// inside the shared Site Preview (assets/js/site-preview.js), which re-renders on
// every input change from the submitted field names. This file keeps the timing
// preset mapping and the simulation controls.
//
// The phase-6 five-stage preview and its dedicated renderer request were removed
// in RC.5 phase 6: the Screen no longer renders [data-pwa-promo-stage] nodes, so
// the code was dead and requested renderer.js a second time for nothing.
(() => {
  'use strict';
  const host = document.querySelector('#pwa-promotion-admin');
  if (!host) return;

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
    details: tr ? 'Kurulum penceresi sayfanın üzerinde gösterildi (simülasyon).' : 'The install window is shown over the page (simulation).',
    install: tr ? 'Simüle edilmiş bir kurulum penceresi gösterildi; hiçbir şey yüklenmedi ve gerçek istem açılmadı.' : 'A simulated install window is shown; nothing was installed and the real prompt was not opened.',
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
