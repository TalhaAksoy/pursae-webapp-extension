// Web App Studio — admin install-interface designer.
//
// Loaded lazily by assets/js/admin.js only on the plugin's own admin page and
// only when the "Install experience" section is rendered
// (docs/studio/ARCHITECTURE.md §10.4). It never saves anything by itself: the
// form's Save draft button posts the same nonce form as the other tabs and the
// server re-validates and writes the Studio draft.
//
// The preview uses the public renderer (assets/js/renderer.js) so the preview and
// the visitor's dialog are one implementation, and it updates on input without a
// round trip.
(() => {
  'use strict';
  const host = document.querySelector('#pwa-design-designer');
  if (!host) return;
  let payload;
  try { payload = JSON.parse(host.dataset.pwaDesigner || '{}'); } catch { return; }
  if (!payload.design || !payload.app) return;
  const tr = host.dataset.pwaLang === 'tr';
  const t = (en, turkish) => tr ? turkish : en;
  const message = code => {
    const m = payload.messages && payload.messages[code];
    if (!m) return '';
    return tr ? m.tr : m.en;
  };

  const q = (selector, node = host) => node.querySelector(selector);
  const root = host.closest('#pwa-admin-screen') || document;

  // The shared renderer and stylesheet are inserted from this script's own asset
  // directory, so the designer adds no global enqueue.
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

  // js/ and css/ are sibling package directories.
  const styleDir = /\/js\/$/.test(dir) ? dir.replace(/js\/$/, '') + 'css/' : dir;

  const addStylesheet = () => {
    if (!dir || document.querySelector('link[data-pwa-studio-css]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = styleDir + 'studio.css' + query;
    link.setAttribute('data-pwa-studio-css', '');
    document.head.append(link);
  };

  const loadRenderer = () => new Promise(resolve => {
    if (window.PursaeRenderer) { resolve(window.PursaeRenderer); return; }
    if (!dir) { resolve(null); return; }
    const el = document.createElement('script');
    el.src = dir + 'renderer.js' + query;
    el.defer = true;
    el.addEventListener('load', () => resolve(window.PursaeRenderer || null));
    el.addEventListener('error', () => resolve(null));
    document.head.append(el);
  });

  addStylesheet();

  const surface = q('#pwa-design-surface');
  const stage = q('.pwa-designer-stage');
  const WIDTHS = { mobile: 390, tablet: 768, desktop: 1280 };
  let size = 'mobile';
  let mode = 'light';
  let renderer = null;
  let pending = false;

  const on = key => {
    const box = q('input[name="' + key + '"]');
    return !!(box && box.checked);
  };
  const value = key => {
    // A radio group has more than one field with the same name: the checked one
    // is the value, and the first radio is only the fallback.
    const field = q('[name="' + key + '"]:checked', host) || q('[name="' + key + '"]', host);
    return field ? field.value : '';
  };
  const color = key => {
    const hex = q('.pwa-color-row input[type="text"]', host.querySelector('[name="' + key + '"]')?.closest('.pwa-color-card') || host);
    const text = hex ? hex.value.trim() : '';
    return /^#[0-9a-f]{6}$/i.test(text) ? text : '';
  };

  // readDesign mirrors the submitted field names exactly, so what the preview
  // shows is what the form would post.
  function readDesign() {
    const benefits = [];
    for (let i = 1; i <= 4; i++) {
      const field = q('#pwa_design_benefit_' + i);
      if (field && field.value.trim()) benefits.push(field.value.trim());
    }
    const radius = Number(value('design_radius'));
    const enabledRadio = q('[name="design_enabled"]:checked', host);
    return {
      // The two Installation choice cards are radios; the checked value decides
      // whether the custom window is on (design.enabled === true).
      enabled: !!(enabledRadio && (enabledRadio.value === '1' || enabledRadio.value === 'on')),
      template: value('design_template'),
      theme: value('design_theme'),
      align: value('design_align'),
      mobile_template: value('design_mobile_template'),
      desktop_template: value('design_desktop_template'),
      colors: {
        background: color('design_background'),
        text: color('design_text'),
        accent: color('design_accent'),
        button: color('design_button'),
        button_text: color('design_button_text'),
      },
      radius: Number.isFinite(radius) ? radius : 12,
      show_screenshots: on('design_show_screenshots'),
      show_description: on('design_show_description'),
      show_origin: on('design_show_origin'),
      show_close: on('design_show_close'),
      benefits,
      button_label: value('design_button_label'),
    };
  }

  const luminance = hex => {
    const parts = (hex.slice(1).match(/../g) || []).map(v => {
      const s = parseInt(v, 16) / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  };
  const contrast = (a, b) => {
    if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return null;
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };

  // Contrast feedback is advisory here: the server rejects a save with the same
  // field-scoped message, so a client that skips this check cannot save a
  // low-contrast design.
  function feedback(design) {
    const box = q('#pwa-design-contrast');
    if (!box) return;
    const issues = [];
    const body = contrast(design.colors.text, design.colors.background);
    const label = contrast(design.colors.button_text, design.colors.button);
    const accent = contrast(design.colors.accent, design.colors.background);
    const contrastText = message('contrast') || 'Contrast is too low.';
    if (body !== null && body < 4.5) issues.push({ kind: 'error', text: t('Text on background: ', 'Arka plan üzerindeki metin: ') + contrastText });
    if (label !== null && label < 4.5) issues.push({ kind: 'error', text: t('Button text on button: ', 'Düğme üzerindeki düğme metni: ') + contrastText });
    if (accent !== null && accent < 3) issues.push({ kind: 'warn', text: t('Accent colour is decorative and only reaches ', 'Vurgu rengi dekoratiftir ve yalnızca ') + accent.toFixed(1) + ':1; ' + t('3:1 or more is recommended.', '3:1 veya üzeri önerilir.') });
    box.replaceChildren();
    box.hidden = issues.length === 0;
    for (const issue of issues) {
      const p = document.createElement('p');
      p.className = issue.kind === 'error' ? 'pwa-field-error' : 'pwa-muted';
      if (issue.kind === 'error') p.setAttribute('role', 'alert');
      p.textContent = issue.text;
      box.append(p);
    }
  }

  // A modal template cannot hide its close control; the server repairs the same
  // way (studio.Normalize), so the disabled checkbox cannot produce a save that
  // silently loses the close button.
  function syncClose(design) {
    const close = q('#pwa_design_show_close');
    if (!close) return;
    const modal = renderer ? [390, 1280].some(w => renderer.isModal(renderer.resolveTemplate(design, w))) : false;
    close.disabled = modal;
    if (modal) close.checked = true;
  }

  function draw() {
    if (!renderer) return;
    const design = readDesign();
    syncClose(design);
    feedback(design);
    // The automatic choice is spelled out, so "Automatic" is never a mystery.
    // These three run even when the component preview is not rendered on this
    // screen (RC.5: the Site Preview owns the visuals; this script still owns the
    // live validation and the close-control rule).
    const statusLabel = q('#pwa-design-template-status');
    if (statusLabel) {
      const real = renderer.resolveTemplate(design, WIDTHS[size]);
      statusLabel.textContent = design.template === 'auto'
        ? t('Automatic at this width: ', 'Bu genişlikte otomatik: ') + real
        : '';
    }
    if (!surface) return;
    // The light/dark toggle only changes how the chosen colours are previewed;
    // it never writes design.theme.
    const view = Object.assign({}, payload, { design: Object.assign({}, design, { theme: mode === 'dark' ? 'dark' : 'light' }) });
    const built = renderer.render(view, { width: WIDTHS[size], platform: 'other' });
    const el = built.element;
    el.setAttribute('data-pwa-designer-preview', '');
    if (built.modal) el.setAttribute('open', '');
    surface.replaceChildren(el);
    if (stage) {
      stage.dataset.pwaDesignStage = size;
      stage.dataset.pwaDesignMode = mode;
      stage.setAttribute('data-pwa-modal', built.modal ? 'true' : 'false');
      stage.style.setProperty('--pwa-preview-width', WIDTHS[size] + 'px');
    }
  }

  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; draw(); });
  };

  for (const button of host.querySelectorAll('[data-pwa-design-size]')) {
    button.addEventListener('click', () => {
      size = button.dataset.pwaDesignSize in WIDTHS ? button.dataset.pwaDesignSize : 'mobile';
      for (const other of host.querySelectorAll('[data-pwa-design-size]')) other.setAttribute('aria-pressed', String(other === button));
      draw();
    });
  }
  const themeButton = q('#pwa-design-theme');
  themeButton?.addEventListener('click', () => {
    mode = mode === 'dark' ? 'light' : 'dark';
    themeButton.setAttribute('aria-pressed', String(mode === 'dark'));
    themeButton.textContent = mode === 'dark' ? t('Preview light colours', 'Açık renkleri önizle') : t('Preview dark colours', 'Koyu renkleri önizle');
    draw();
  });

  host.addEventListener('input', schedule);
  host.addEventListener('change', schedule);

  // Benefits: reorder and remove with buttons (keyboard accessible) instead of
  // drag-only interaction; the four inputs stay the single source of truth.
  const benefitFields = () => [1, 2, 3, 4].map(i => q('#pwa_design_benefit_' + i)).filter(Boolean);
  function clearErrors() {
    for (const node of host.querySelectorAll('.pwa-field-error')) node.remove();
    for (const node of host.querySelectorAll('.pwa-field-invalid')) node.classList.remove('pwa-field-invalid');
  }
  host.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest('[data-pwa-benefit]') : null;
    if (!button) return;
    event.preventDefault();
    const fields = benefitFields();
    const index = Number(button.dataset.pwaBenefit) - 1;
    if (button.classList.contains('pwa-benefit-up') && index > 0) {
      const previous = fields[index - 1].value;
      fields[index - 1].value = fields[index].value;
      fields[index].value = previous;
      fields[index - 1].focus();
    } else if (button.classList.contains('pwa-benefit-down') && index < fields.length - 1) {
      const next = fields[index + 1].value;
      fields[index + 1].value = fields[index].value;
      fields[index].value = next;
      fields[index + 1].focus();
    } else if (button.classList.contains('pwa-benefit-remove')) {
      fields[index].value = '';
      for (let i = index; i < fields.length - 1; i++) fields[i].value = fields[i + 1].value;
      fields[fields.length - 1].value = '';
      fields[Math.min(index, fields.length - 1)].focus();
    } else {
      return;
    }
    clearErrors();
    schedule();
  });

  const reset = q('#pwa-design-reset');
  reset?.addEventListener('click', () => {
    const defaults = payload.defaults || {};
    const keep = value('design_template');
    const set = (name, next) => {
      const fields = [...host.querySelectorAll('[name="' + name + '"]')];
      if (!fields.length) return;
      const field = fields[0];
      if (field.type === 'checkbox') { field.checked = !!next; return; }
      // A radio group (the two Installation choice cards) must select the
      // matching value; assigning to .value would leave nothing checked.
      if (field.type === 'radio') {
        for (const radio of fields) radio.checked = radio.value === String(next);
        return;
      }
      field.value = next;
    };
    set('design_enabled', '1');
    set('design_template', keep || defaults.template);
    set('design_theme', defaults.theme);
    set('design_align', defaults.align);
    set('design_mobile_template', defaults.mobile_template);
    set('design_desktop_template', defaults.desktop_template);
    set('design_button_label', defaults.button_label || '');
    set('design_radius', String(defaults.radius));
    set('design_show_screenshots', defaults.show_screenshots);
    set('design_show_description', defaults.show_description);
    set('design_show_origin', defaults.show_origin);
    set('design_show_close', defaults.show_close);
    const colors = defaults.colors || {};
    for (const [field, next] of [['design_background', colors.background], ['design_text', colors.text], ['design_accent', colors.accent], ['design_button', colors.button], ['design_button_text', colors.button_text]]) {
      const input = q('[name="' + field + '"]', host);
      const card = input?.closest('.pwa-color-card');
      const hex = card?.querySelector('.pwa-hex');
      if (input && next) input.value = next;
      if (hex && next) hex.value = next.toUpperCase();
    }
    for (let i = 1; i <= 4; i++) set('design_benefit_' + i, '');
    clearErrors();
    const status = q('#pwa-design-reset-status');
    if (status) status.textContent = t('Template defaults restored in this form. Save the draft to keep them.', 'Şablon varsayılanları bu formda geri yüklendi. Kalıcı olması için taslağı kaydedin.');
    root.dispatchEvent(new Event('pwa:design-reset'));
    schedule();
  });

  if (window.PursaeRenderer) {
    renderer = window.PursaeRenderer;
    draw();
  } else {
    loadRenderer().then(r => {
      renderer = r;
      if (!renderer) {
        if (surface) surface.textContent = t('The preview could not be loaded. Your settings still save with the button below.', 'Önizleme yüklenemedi. Ayarlarınız aşağıdaki düğmeyle yine de kaydedilir.');
        return;
      }
      draw();
    });
  }
  window.addEventListener('pageshow', () => { if (renderer) draw(); });

  // The shared draft-save state text lives in admin-experience.js; the designer
  // only reports that the preview is live.
  const note = q('#pwa-design-live');
  if (note) note.textContent = t('Preview ready — nothing saved.', 'Önizleme hazır — hiçbir şey kaydedilmedi.');
})();
