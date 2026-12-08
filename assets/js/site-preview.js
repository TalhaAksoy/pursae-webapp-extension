// Site Preview (RC.5 phase 3, docs/studio/rc5-ux-blueprint.md §8).
//
// Admin-only and loaded lazily by assets/js/admin.js when this page renders the
// shared preview. It shows a same-origin page in a credentialless frame (visitor
// view: no cookies, no admin bar) at the exact preset CSS size, scaled to fit
// with a visible note.
//
// The draft is rendered from this admin page into the framed document: the
// public stylesheet is injected as a <link>, the real renderer builds the
// component with the frame's document, and the draft island object stays in
// memory. Nothing is stored, no route is added and no anonymous request can see
// the draft. "Published" simply shows the page as served.
(function (root) {
  'use strict';

  var lib = root.PursaePreviewLib;
  var host = document.querySelector('[data-pwa-site-preview]');
  if (!host || !lib || !lib.sameOriginURL) return;
  var screen = document.querySelector('#pwa-admin-screen');
  if (!screen) return;

  var tr = screen.dataset.lang === 'tr';
  var t = function (en, turkish) { return tr ? turkish : en; };
  var media = root.pursaeMediaURL && root.pursaeMediaURL.create({
    home: screen.dataset.pwaHome, uploads: screen.dataset.pwaUploads, rest: screen.dataset.pwaRest,
  });

  // The payload comes from the host itself on the Share feature screens and from
  // the Installation payload island otherwise. feature tells renderDraft which
  // draft component to put into the framed page.
  var feature = host.dataset.pwaPreviewFeature || 'install';
  var payload = {};
  try {
    payload = JSON.parse(host.dataset.pwaPreviewPayload || '{}');
  } catch { payload = {}; }
  if (!payload.feature && !payload.app) {
    // The Installation screen keeps its payload on the designer island.
    var designer = document.getElementById('pwa-design-designer');
    try { payload = JSON.parse((designer && designer.dataset.pwaDesigner) || '{}'); } catch { payload = {}; }
  }
  if (feature === 'install' && (!payload.app || !payload.studio_css)) return;

  var frame = host.querySelector('[data-pwa-preview-frame]');
  var frameBox = host.querySelector('[data-pwa-preview-frame-box]');
  var stage = host.querySelector('[data-pwa-preview-stage]');
  var scaleNote = host.querySelector('[data-pwa-preview-scale]');
  var label = host.querySelector('[data-pwa-preview-label]');
  var hint = host.querySelector('[data-pwa-preview-hint]');
  var fallback = host.querySelector('[data-pwa-preview-fallback]');
  var nativeSim = host.querySelector('[data-pwa-native-sim]');
  var component = host.querySelector('[data-pwa-component-preview]');
  var urlInput = host.querySelector('[data-pwa-preview-url]');
  var urlError = host.querySelector('#pwa-site-preview-url-error');
  var pageList = host.querySelector('#pwa-site-preview-pages');
  var menu = host.querySelector('[data-pwa-preview-menu]');
  // The device frame carries a 10px bezel on every side. It is a content-box, so
  // the box width the script sets is the exact scaled iframe width and the bezel
  // is added around it. Without that, the bezel ate 20px of the scaled frame and
  // clipped the right/bottom edge of the page (phase-4 P2).
  var BEZEL = 10;

  // Credentialless frames load the page as an anonymous visitor (Chromium). Where
  // the attribute is unsupported the frame loads normally, so the admin bar is
  // hidden inside it and the view is badged as signed-in (blueprint §8).
  var credentialless = !!frame && 'credentialless' in HTMLIFrameElement.prototype;
  if (!credentialless && frame) {
    frame.removeAttribute('credentialless');
    host.dataset.pwaSignedInView = 'true';
  }

  var state = {
    url: (lib.sameOriginURL(host.dataset.pwaHome, host.dataset.pwaHome).url) || host.dataset.pwaHome || '/',
    viewport: (host.querySelector('[data-pwa-preview-viewport][aria-pressed="true"]') || {}).dataset
      ? host.querySelector('[data-pwa-preview-viewport][aria-pressed="true"]').dataset.pwaPreviewViewport
      : 'mobile',
    scheme: 'light',
    draft: true,
    mode: 'custom',
    component: false,
    restoring: false,
    blockedOnce: false,
    insertButton: null,
  };
  var message = document.createElement('p');
  message.className = 'pwa-muted pwa-site-preview-message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  if (hint && hint.parentNode) hint.parentNode.insertBefore(message, hint.nextSibling);

  function mode() {
    // Every Share feature renders a draft component inside the real page; there
    // is no native-window simulation on those screens.
    if (feature !== 'install') return 'custom';
    var checked = document.querySelector('#pwa-install-mode input[name="design_enabled"]:checked');
    return checked && checked.value === '1' ? 'custom' : 'browser';
  }

  function sayMessage(text) { message.textContent = text || ''; }

  function preset() { return lib.VIEWPORTS[state.viewport] || lib.VIEWPORTS.mobile; }

  // fit keeps the iframe at its exact CSS size and scales the frame around it.
  // The bezel and the stage padding are subtracted from the available space, so
  // the scaled page always fits inside the visible screen (nothing is clipped).
  function fit() {
    var vp = preset();
    if (frame) {
      frame.style.width = vp.width + 'px';
      frame.style.height = vp.height + 'px';
    }
    if (!stage || !frameBox) return;
    var box = stage.getBoundingClientRect();
    var scale = lib.scaleToFit(
      vp.width, vp.height,
      Math.max(box.width - 24 - BEZEL * 2, 120),
      Math.max(box.height - 40 - BEZEL * 2, 120)
    );
    frameBox.style.width = Math.round(vp.width * scale) + 'px';
    frameBox.style.height = Math.round(vp.height * scale) + 'px';
    if (frame) frame.style.transform = 'scale(' + scale + ')';
    if (scaleNote) {
      scaleNote.textContent = scale >= 0.995
        ? t('Shown at 100 %', '100 % boyutunda')
        : t('Shown at ' + Math.round(scale * 100) + ' %', '%' + Math.round(scale * 100) + ' boyutunda');
    }
    stage.dataset.previewViewport = vp.key;
    stage.dataset.previewScale = scale.toFixed(4);
    stage.style.setProperty('--pwa-preview-width', Math.round(vp.width * scale) + 'px');
    designer?.setAttribute('data-pwa-preview-width', String(vp.width));
  }

  function paintLabel() {
    var kind = lib.previewLabel({ draft: state.draft, component: state.component });
    var texts = {
      draft: t('Your site · draft preview', 'Siteniz · taslak önizleme'),
      published: t('Your site · published', 'Siteniz · yayında'),
      component: t('Component preview — not your live page', 'Bileşen önizlemesi — canlı sayfanız değil'),
      simulation: t("Simulation of the browser's install window", "Tarayıcının yükleme penceresi simülasyonu"),
    };
    if (label) {
      label.textContent = texts[kind] || texts.draft;
      label.dataset.previewLabel = kind;
    }
    if (hint) {
      hint.hidden = kind === 'simulation';
      hint.textContent = state.draft
        ? t('The draft is rendered in this page only; it is never stored or served. Dark mode depends on your theme.',
          'Taslak yalnızca bu sayfada oluşturulur; hiçbir yere kaydedilmez ve sunulmaz. Koyu görünüm temanıza bağlıdır.')
        : t('This is the page as your visitors receive it.', 'Bu, ziyaretçilerinizin aldığı sayfadır.');
    }
  }

  function paintMode() {
    state.mode = mode();
    var custom = state.mode === 'custom';
    // Namespaced: data-preview-mode is the App screen's preview-mode buttons
    // (admin-experience.js), and a shared attribute name made that script treat
    // this container as one of its buttons.
    host.dataset.pwaPreviewMode = state.mode;
    if (nativeSim) nativeSim.hidden = custom;
    if (stage) stage.hidden = !custom;
    if (label) label.hidden = !custom;
    if (hint) hint.hidden = !custom;
    paintLabel();
  }

  // ------------------------------------------------------------- the draft
  function radioValue(name) {
    var checked = document.querySelector('[name="' + name + '"]:checked');
    return checked ? checked.value : '';
  }
  function checkedValue(name) {
    var box = document.querySelector('[name="' + name + '"]');
    return !!(box && box.checked);
  }
  function colourValue(name) {
    var input = document.querySelector('[name="' + name + '"]');
    var card = input && input.closest('.pwa-color-card');
    var hex = card && card.querySelector('.pwa-hex');
    return lib.designColour(hex ? hex.value : (input ? input.value : ''));
  }

  // liveDesign reads exactly the field names the form posts, so the preview can
  // never show something the save would not produce.
  function liveDesign() {
    var benefits = [];
    var rows = document.querySelectorAll('#pwa-benefit-rows input[name^="design_benefit_"]');
    for (var i = 0; i < rows.length; i += 1) {
      var value = rows[i].value.trim();
      if (value) benefits.push(value);
    }
    var radius = Number(document.querySelector('[name="design_radius"]')?.value);
    return {
      enabled: true,
      template: radioValue('design_template') || (payload.design && payload.design.template) || 'minimal',
      theme: radioValue('design_theme') || 'auto',
      align: document.querySelector('[name="design_align"]')?.value || 'start',
      mobile_template: document.querySelector('[name="design_mobile_template"]')?.value || 'sheet',
      desktop_template: document.querySelector('[name="design_desktop_template"]')?.value || 'dialog',
      colors: {
        background: colourValue('design_background'),
        text: colourValue('design_text'),
        accent: colourValue('design_accent'),
        button: colourValue('design_button'),
        button_text: colourValue('design_button_text'),
      },
      radius: Number.isFinite(radius) ? radius : 12,
      show_screenshots: checkedValue('design_show_screenshots'),
      show_description: checkedValue('design_show_description'),
      show_origin: checkedValue('design_show_origin'),
      show_close: checkedValue('design_show_close'),
      benefits: benefits,
      button_label: document.querySelector('[name="design_button_label"]')?.value || '',
    };
  }

  // The injected rules make a non-modal <dialog open> look like the modal the
  // component would be, without opening a real modal inside the frame.
  var INJECT_CSS = [
    '.pwa-site-preview-backdrop{position:fixed;inset:0;background:#0007;z-index:2147482999}',
    'dialog.pwa-studio-interface[data-pwa-site-draft]{position:fixed;inset:0;margin:auto;z-index:2147483000;max-height:calc(100% - 2rem);max-width:calc(100% - 1.5rem)}',
    'section.pwa-studio-interface[data-pwa-site-draft]{z-index:2147483000}',
    '[data-pwa-site-draft] *{cursor:default}',
  ].join('\n');

  // This file's own URL is captured at load time: document.currentScript is null
  // inside an async callback, which made the lazy renderer request resolve to
  // nothing (the phase-6 admin script used to preload renderer.js, so the bug
  // stayed hidden until that dead code was removed).
  var rendererURL = '';
  (function () {
    var self = document.currentScript;
    if (!self || !self.src) return;
    try {
      var asset = new URL(self.src, location.href);
      asset.hash = '';
      rendererURL = asset.origin + asset.pathname.replace(/[^/]*$/, '') + 'renderer.js' + asset.search;
    } catch { rendererURL = ''; }
  })();

  var rendererPromise = null;
  function ensureRenderer() {
    if (root.PursaeRenderer) return Promise.resolve(root.PursaeRenderer);
    if (rendererPromise) return rendererPromise;
    var dir = rendererURL;
    rendererPromise = new Promise(function (resolve) {
      var existing = document.querySelector('script[src*="renderer.js"]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(root.PursaeRenderer || null); });
        existing.addEventListener('error', function () { resolve(null); });
        setTimeout(function () { if (root.PursaeRenderer) resolve(root.PursaeRenderer); }, 1500);
        return;
      }
      if (!dir) { resolve(null); return; }
      var script = document.createElement('script');
      script.src = dir;
      script.defer = true;
      script.addEventListener('load', function () { resolve(root.PursaeRenderer || null); });
      script.addEventListener('error', function () { resolve(null); });
      document.head.append(script);
    });
    return rendererPromise;
  }

  function frameDoc() {
    try { return frame ? frame.contentDocument : null; } catch { return null; }
  }

  function removeDraft(doc) {
    (doc || frameDoc())?.querySelectorAll('[data-pwa-site-draft]').forEach(function (node) { node.remove(); });
    (doc || frameDoc())?.body?.removeAttribute('data-pwa-preview-open');
  }

  // neutralisePublished removes the page's own published island so the draft is
  // what the frame shows. Nothing is written anywhere.
  function neutralisePublished(doc) {
    doc.getElementById('pwa-studio-data')?.remove();
    doc.querySelectorAll('.pwa-studio-interface:not([data-pwa-site-draft])').forEach(function (node) { node.remove(); });
  }

  // injectButton shows where the install button WOULD sit after the confirmed
  // "Add to a page" action. It is a preview: nothing is written, and the note
  // says so inside the frame.
  function injectButton(doc) {
    doc.querySelectorAll('[data-pwa-site-preview-button]').forEach(function (node) { node.remove(); });
    if (!state.insertButton) return;
    var wrap = doc.createElement('div');
    wrap.className = 'pwa-install-wrap pwa-align-start';
    wrap.setAttribute('data-pwa-site-preview-button', '');
    var link = doc.createElement('a');
    link.className = 'pwa-install pwa-normal pwa-solid';
    link.setAttribute('href', '#pwa-site-preview-button');
    link.textContent = state.insertButton.label;
    var note = doc.createElement('p');
    note.className = 'pwa-site-preview-note';
    note.textContent = state.insertButton.note || '';
    wrap.append(link, note);
    (doc.querySelector('main') || doc.body).append(wrap);
    wrap.scrollIntoView({ block: 'center' });
  }

  // injectCSS puts one of the plugin's own public stylesheets into the frame,
  // once. It is the same file the visitor page loads, so the draft component
  // cannot drift from the published one.
  function injectCSS(doc) {
    // The Installation payload calls it studio_css; the Share payloads call the
    // feature's own sheet css.
    var href = payload.css || payload.studio_css;
    if (!href || doc.querySelector('link[data-pwa-preview-css]')) return;
    var link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-pwa-preview-css', '');
    (doc.head || doc.documentElement).append(link);
  }

  // promotionDraft reads the submitted field names, so the preview can never
  // show something the save would not produce.
  function promotionDraft() {
    var host = document.getElementById('pwa-promotion-admin');
    if (!host) return payload.promotion || {};
    var value = function (name) {
      // A radio group has many inputs: read the checked one, never the first.
      var node = host.querySelector('[name="' + name + '"]:checked') || host.querySelector('[name="' + name + '"]');
      return node ? node.value : '';
    };
    var checked = function (name) {
      var node = host.querySelector('[name="' + name + '"]');
      return !!(node && node.checked);
    };
    var numbers = function () {
      var out = {};
      ['delay_s', 'pageviews', 'visits'].forEach(function () {});
      out.delay_s = Number(value('promotion_delay')) || 0;
      out.min_pageviews = Number(value('promotion_min_pageviews')) || 0;
      out.min_visits = Number(value('promotion_min_visits')) || 0;
      return out;
    };
    var timing = value('promotion_timing');
    var preset = (root.PursaeShareLib && root.PursaeShareLib.timingPreset(timing)) || null;
    var rules = preset || numbers();
    var lines = function (name) {
      return value(name).split('\n').map(function (line) { return line.trim(); }).filter(Boolean).slice(0, 16);
    };
    return {
      enabled: checked('promotion_enabled'),
      placement: value('promotion_placement') || 'bottom',
      opens_template: value('promotion_opens_template') || 'minimal',
      message: value('promotion_message').slice(0, 140),
      delay_s: rules.delay_s,
      min_pageviews: rules.min_pageviews,
      min_visits: rules.min_visits,
      only_native: preset ? !!preset.only_native : checked('promotion_only_native'),
      devices: value('promotion_devices') || 'all',
      cooldown_days: Number(value('promotion_cooldown')) || 0,
      max_impressions: Number(value('promotion_max_impressions')) || 0,
      dismiss_action: value('promotion_dismiss_action') || 'cooldown',
      include_paths: lines('promotion_include_paths'),
      exclude_paths: lines('promotion_exclude_paths'),
    };
  }

  function installDraft(doc, renderer) {
    neutralisePublished(doc);
    injectCSS(doc);
    if (!doc.getElementById('pwa-preview-inject')) {
      var style = doc.createElement('style');
      style.id = 'pwa-preview-inject';
      style.textContent = INJECT_CSS;
      (doc.head || doc.documentElement).append(style);
    }
    removeDraft(doc);
    var built = renderer.render({ app: payload.app, design: liveDesign(), strings: payload.strings }, {
      width: preset().width, platform: 'other',
    });
    var node = doc.adoptNode(built.element);
    node.setAttribute('data-pwa-site-draft', '');
    if (built.modal) node.setAttribute('open', '');
    var backdrop = doc.createElement('div');
    backdrop.className = 'pwa-site-preview-backdrop';
    backdrop.setAttribute('data-pwa-site-draft', '');
    doc.body.append(backdrop, node);
    doc.body.setAttribute('data-pwa-preview-open', '1');
  }

  // frameScrollTo scrolls only the framed document, never the admin page.
  function frameScrollTo(doc, node) {
    try {
      var win = doc.defaultView;
      if (!win || !node) return;
      var top = node.getBoundingClientRect().top + win.scrollY - 12;
      win.scrollTo({ top: Math.max(0, top), behavior: 'auto' });
    } catch { /* the frame may be gone */ }
  }

  // The Share draft components are server-rendered by the real public renderer
  // (landing/QR) or built by the real renderer (banner) and put into the framed
  // page exactly where the published one sits. Nothing leaves this page.
  function shareDraft(doc) {
    removeDraft(doc);
    injectCSS(doc);
    var main = doc.querySelector('main') || doc.body;
    if (feature === 'landing') {
      var source = document.querySelector('#pwa-landing-drafts [data-pwa-landing-preview]:not([hidden])');
      if (!source) return;
      var landing = doc.adoptNode(source.cloneNode(true));
      landing.removeAttribute('hidden');
      landing.setAttribute('data-pwa-site-draft', '');
      // If the page already has a landing component, the draft replaces it in
      // place. Otherwise the draft is the page content, so it goes first.
      var existing = main.querySelector('.pwa-landing');
      if (existing) existing.replaceWith(landing);
      else main.prepend(landing);
      // Scroll the FRAME only. scrollIntoView() would also scroll the ancestor
      // document and pull the admin page down to the preview.
      frameScrollTo(doc, landing);
      return;
    }
    if (feature === 'qr') {
      var template = document.getElementById('pwa-qr-draft-node');
      if (!template) return;
      var figure = doc.adoptNode(template.content.firstElementChild.cloneNode(true));
      figure.setAttribute('data-pwa-site-draft', '');
      var published = main.querySelector('.pwa-qr');
      if (published) published.replaceWith(figure);
      else main.prepend(figure);
      frameScrollTo(doc, figure);
      return;
    }
    if (feature === 'promotion') {
      ensureRenderer().then(function (renderer) {
        if (!renderer || !state.draft) return;
        doc.querySelectorAll('[data-pwa-promo]:not([data-pwa-site-draft])').forEach(function (node) { node.remove(); });
        var surface = renderer.renderPromotion({
          app: payload.app, design: payload.design, promotion: promotionDraft(), strings: payload.strings,
        }, { placement: promotionDraft().placement, platform: preset().width < 768 ? 'mobile' : 'other' });
        var node = doc.adoptNode(surface);
        node.setAttribute('data-pwa-site-draft', '');
        // S3: the preview is a simulation, so a click on the banner inside the
        // frame must never run the live site's handlers (which could open a real
        // browser prompt). It is routed to the same simulation as the buttons.
        node.addEventListener('click', function (event) {
          var target = event.target && typeof event.target.closest === 'function' ? event.target : null;
          if (!target) return;
          var kind = null;
          if (target.closest('[data-pwa-promo-install]')) kind = 'install';
          else if (target.closest('[data-pwa-promo-open]')) kind = 'details';
          else if (target.closest('[data-pwa-promo-dismiss-toggle]') || target.closest('[data-pwa-promo-dismiss]')) kind = 'dismiss';
          if (!kind) return;
          event.preventDefault();
          event.stopPropagation();
          simulate(kind);
        }, true);
        doc.body.append(node);
        doc.body.setAttribute('data-pwa-preview-open', '1');
      });
    }
  }

  // ------------------------------------------------- promotion simulation
  // Every simulate button leaves a visible result INSIDE the frame (S3). The
  // note is preview-only markup with inline styles, so no theme CSS can make it
  // invisible and nothing is added to the visitor bundle.
  function previewNote(doc, text) {
    doc.querySelectorAll('[data-pwa-preview-note]').forEach(function (node) { node.remove(); });
    if (!text) return;
    var note = doc.createElement('p');
    note.setAttribute('data-pwa-preview-note', '');
    note.setAttribute('data-pwa-site-draft', '');
    note.setAttribute('role', 'status');
    note.textContent = text;
    note.style.cssText = 'position:fixed;inset-block-end:12px;inset-inline-start:12px;z-index:2147483646;max-width:calc(100% - 24px);margin:0;padding:6px 10px;border-radius:6px;background:#1d2327;color:#fff;font:600 12px/1.4 system-ui,sans-serif;box-shadow:0 2px 8px #0006';
    doc.body.append(note);
  }

  function promoSurface(doc) {
    var nodes = doc.querySelectorAll('[data-pwa-promo]');
    return nodes.length ? nodes[nodes.length - 1] : null;
  }

  // simManual reveals the surface's own manual steps (the same block the live
  // site shows) and keeps the banner visible.
  function simManual(doc, surface) {
    if (!surface) return false;
    var panel = surface.querySelector('[data-pwa-promo-expand]');
    if (panel) panel.removeAttribute('hidden');
    var block = surface.querySelector('[data-pwa-promo-manual]');
    if (block) block.removeAttribute('hidden');
    surface.style.display = '';
    frameScrollTo(doc, surface);
    return !!block;
  }

  // simWindow puts the real designed install window over the framed page — the
  // same element the visitor gets, built by the same renderer — and hides the
  // banner, exactly like the live "Details" action when the custom installation
  // is on. It is labelled as a simulation and never opens a real prompt.
  function simWindow(doc, surface, kind) {
    var design = payload.design && typeof payload.design === 'object' ? payload.design : null;
    if (!design || !design.enabled) {
      simManual(doc, surface);
      previewNote(doc, t('The custom installation window is off, so Details shows the manual steps (simulation).',
        'Özel kurulum penceresi kapalı olduğu için Ayrıntılar elle yükleme adımlarını gösterir (simülasyon).'));
      return 'details';
    }
    previewNote(doc, kind === 'install'
      ? t('Simulated install window — nothing is installed.', 'Simüle edilen kurulum penceresi — hiçbir şey yüklenmez.')
      : t("Simulated browser install window — your browser's real window may differ.", 'Simüle edilen tarayıcı kurulum penceresi — tarayıcınızın gerçek penceresi farklı olabilir.'));
    ensureRenderer().then(function (renderer) {
      if (!renderer || !state.draft) return;
      var built = renderer.render({
        app: payload.app,
        design: Object.assign({}, design, { enabled: true }),
        strings: payload.strings,
      }, { width: preset().width, platform: 'other' });
      if (!built || !built.element) return;
      doc.querySelectorAll('[data-pwa-sim-window]').forEach(function (node) { node.remove(); });
      var style = doc.getElementById('pwa-preview-inject');
      if (!style) {
        style = doc.createElement('style');
        style.id = 'pwa-preview-inject';
        style.textContent = INJECT_CSS;
        (doc.head || doc.documentElement).append(style);
      }
      var node = doc.adoptNode(built.element);
      node.setAttribute('data-pwa-sim-window', '');
      node.setAttribute('data-pwa-site-draft', '');
      if (built.modal) node.setAttribute('open', '');
      var backdrop = doc.createElement('div');
      backdrop.className = 'pwa-site-preview-backdrop';
      backdrop.setAttribute('data-pwa-sim-window', '');
      backdrop.setAttribute('data-pwa-site-draft', '');
      doc.body.append(backdrop, node);
      if (surface) surface.style.display = 'none';
    });
    return kind === 'install' ? 'install' : 'details';
  }

  function renderDraft() {
    if (state.mode !== 'custom' || !state.draft || state.insertButton) { removeDraft(); return; }
    var doc = frameDoc();
    if (!doc || !doc.body) return;
    if (feature !== 'install') { shareDraft(doc); return; }
    ensureRenderer().then(function (renderer) {
      if (!renderer) {
        showFallback(t('The draft preview could not be rendered in this browser.', 'Taslak önizleme bu tarayıcıda oluşturulamadı.'));
        return;
      }
      if (state.mode !== 'custom' || !state.draft) return;
      installDraft(doc, renderer);
    });
  }

  // -------------------------------------------------------- frame lifecycle
  // signedInView neutralises the admin chrome a cookie-bearing frame would show.
  function signedInView(doc) {
    if (credentialless || !doc || !doc.body) return;
    if (doc.getElementById('pwa-preview-signedin')) return;
    var style = doc.createElement('style');
    style.id = 'pwa-preview-signedin';
    style.textContent = '#wpadminbar,#adminmenumain{display:none!important}'
      + 'html{margin-block-start:0!important}body.admin-bar{margin-block-start:0!important;padding-block-start:0!important}'
      + '.pwa-preview-signedin-badge{position:fixed;inset-block-start:8px;inset-inline-end:8px;z-index:2147483647;'
      + 'padding:4px 8px;border-radius:999px;background:#000c;color:#fff;font:600 12px/1.4 system-ui,sans-serif}';
    (doc.head || doc.documentElement).append(style);
    var badge = doc.createElement('div');
    badge.className = 'pwa-preview-signedin-badge';
    badge.textContent = t('Signed-in view', 'Oturum açmış görünüm');
    doc.body.append(badge);
  }

  function applyScheme(doc) {
    if (!doc) return;
    doc.documentElement.style.colorScheme = state.scheme;
    doc.documentElement.setAttribute('data-pwa-preview-scheme', state.scheme);
  }

  function showFallback(reason) {
    state.component = true;
    if (stage) stage.hidden = true;
    if (component) component.hidden = false;
    if (fallback) {
      fallback.hidden = false;
      fallback.textContent = reason || t('This page could not be framed. It may block being shown inside another page.',
        'Bu sayfa çerçeve içinde gösterilemedi. Başka bir sayfanın içinde gösterilmesini engelliyor olabilir.');
      if (host.dataset.pwaPublished === 'true' && urlError) {
        var link = document.createElement('a');
        link.href = state.url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = t(' Open the published page in a new tab.', ' Yayımlanan sayfayı yeni sekmede aç.');
        fallback.append(link);
      }
    }
    paintLabel();
    window.dispatchEvent(new CustomEvent('pwa:preview-fallback'));
  }

  function useDocument() {
    var doc = frameDoc();
    if (!doc) { showFallback(); return; }
    applyScheme(doc);
    signedInView(doc);
    injectButton(doc);
    if (state.draft) renderDraft();
    else removeDraft(doc);
    if (fallback) fallback.hidden = true;
    if (component) component.hidden = true;
    if (stage) stage.hidden = state.mode !== 'custom';
    state.component = false;
    componentToggle?.setAttribute('aria-pressed', 'false');
    paintLabel();
  }

  if (frame) {
    frame.addEventListener('load', function () {
      if (state.restoring) return;
      var href = '';
      try { href = frame.contentWindow.location.href; } catch { href = ''; }
      var checked = href ? lib.sameOriginURL(href, host.dataset.pwaHome) : { ok: false, reason: 'cross-origin' };
      if (!checked.ok) {
        // Navigation that leaves the site is blocked and explained (blueprint §8).
        // A document we cannot read is either a cross-origin navigation or a page
        // that refuses framing; the second consecutive failure is reported
        // honestly instead of retrying forever.
        if (state.blockedOnce) { showFallback(); return; }
        state.blockedOnce = true;
        sayMessage(t('Leaving your site is blocked in this preview. Showing your page again.',
          'Bu önizlemede sitenizden ayrılmak engellenir. Sayfanız yeniden gösteriliyor.'));
        blockOffsite();
        return;
      }
      state.blockedOnce = false;
      useDocument();
      try {
        frame.contentDocument.addEventListener('click', function (event) {
          var anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
          if (!anchor) return;
          var target = lib.sameOriginURL(anchor.getAttribute('href'), host.dataset.pwaHome);
          if (!target.ok) {
            event.preventDefault();
            sayMessage(t('Links that leave your site are disabled in this preview.', 'Bu önizlemede sitenizden ayrılan bağlantılar devre dışı.'));
          }
        }, true);
      } catch { /* the document may already be gone */ }
    });
    frame.addEventListener('error', function () { showFallback(); });
  }

  var fallbackTimer = 0;
  function loadURL(url) {
    if (!frame) return;
    window.clearTimeout(fallbackTimer);
    sayMessage('');
    state.url = url;
    if (urlInput) urlInput.value = url;
    frame.src = url;
    fallbackTimer = window.setTimeout(function () {
      // No usable document after 8s: report it honestly instead of leaving an
      // empty box (a theme or CDN may send X-Frame-Options: DENY).
      if (!frameDoc()) showFallback();
    }, 8000);
  }

  function blockOffsite() {
    state.restoring = true;
    frame.src = state.url;
    window.setTimeout(function () { state.restoring = false; }, 900);
  }

  // ------------------------------------------------------------- controls
  host.querySelectorAll('[data-pwa-preview-viewport]').forEach(function (button) {
    button.addEventListener('click', function () {
      var key = button.dataset.pwaPreviewViewport;
      if (lib.VIEWPORTS[key]) state.viewport = key;
      host.querySelectorAll('[data-pwa-preview-viewport]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      fit();
      if (state.draft) renderDraft();
    });
  });

  host.querySelectorAll('[data-pwa-preview-scheme]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.scheme = button.dataset.pwaPreviewScheme === 'dark' ? 'dark' : 'light';
      host.querySelectorAll('[data-pwa-preview-scheme]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      applyScheme(frameDoc());
    });
  });

  host.querySelectorAll('[data-pwa-preview-state]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.draft = button.dataset.pwaPreviewState !== 'published';
      host.querySelectorAll('[data-pwa-preview-state]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      paintLabel();
      loadURL(state.url);
    });
  });

  var componentToggle = host.querySelector('[data-pwa-preview-component]');
  componentToggle?.addEventListener('click', function () {
    var next = componentToggle.getAttribute('aria-pressed') !== 'true';
    componentToggle.setAttribute('aria-pressed', String(next));
    root.PursaeSitePreview.showComponent(next);
  });

  var large = host.querySelector('[data-pwa-preview-large]');
  function closeLarge() {
    host.classList.remove('pwa-preview-large');
    document.documentElement.classList.remove('pwa-preview-large');
    large?.setAttribute('aria-expanded', 'false');
    fit();
  }
  large?.addEventListener('click', function () {
    var open = host.classList.toggle('pwa-preview-large');
    document.documentElement.classList.toggle('pwa-preview-large', open);
    large.setAttribute('aria-expanded', String(open));
    window.setTimeout(fit, 30);
    if (open) {
      var close = document.createElement('button');
      close.type = 'button';
      close.id = 'pwa-preview-large-close';
      close.className = 'button pwa-preview-large-close';
      close.textContent = t('Close', 'Kapat');
      close.addEventListener('click', function () { close.remove(); closeLarge(); });
      host.append(close);
    } else {
      document.getElementById('pwa-preview-large-close')?.remove();
    }
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && host.classList.contains('pwa-preview-large')) {
      document.getElementById('pwa-preview-large-close')?.click();
    }
  });

  host.querySelector('[data-pwa-preview-load]')?.addEventListener('click', applyAddress);

  function urlErrorText(reason) {
    var texts = {
      origin: ['Enter an address on this site.', 'Bu sitede bir adres girin.'],
      credentials: ['An address with a user name or password cannot be previewed.', 'Kullanıcı adı veya parola içeren bir adres önizlenemez.'],
      admin: ['The administration and sign-in pages are not previewed here.', 'Yönetim ve giriş sayfaları burada önizlenmez.'],
      scheme: ['Only http and https addresses are previewed.', 'Yalnızca http ve https adresleri önizlenir.'],
      'outside-site': ['That address is outside this site.', 'Bu adres bu sitenin dışında.'],
    };
    var pick = texts[reason] || ['Enter a valid address on this site.', 'Bu sitede geçerli bir adres girin.'];
    return t(pick[0], pick[1]);
  }

  // ------------------------------------------------- page/address combobox
  // One control for both jobs: a datalist of the site's published pages plus a
  // free-text address field, validated with the same rule as everything else.
  function pagesEndpoint() {
    if (!media || !media.rest) return '';
    return media.rest.replace(/\/media$/, '/pages');
  }
  function fillPages(rows) {
    if (!pageList || !Array.isArray(rows)) return;
    var home = lib.sameOriginURL(host.dataset.pwaHome, host.dataset.pwaHome);
    var options = [];
    if (home.ok) {
      var homeOption = document.createElement('option');
      homeOption.value = home.url;
      homeOption.label = t('Home page', 'Ana sayfa');
      options.push(homeOption);
    }
    rows.forEach(function (row) {
      if (!row || !row.link) return;
      var checked = lib.sameOriginURL(row.link, host.dataset.pwaHome);
      if (!checked.ok) return;
      if (checked.url === (home.ok ? home.url : '')) return;
      var option = document.createElement('option');
      option.value = checked.url;
      option.label = row.title && row.title.rendered ? row.title.rendered : checked.url;
      options.push(option);
    });
    pageList.replaceChildren(...options);
  }
  function loadPages() {
    var endpoint = pagesEndpoint();
    if (!endpoint || !pageList) return;
    fetch(endpoint + '?status=publish&per_page=50&orderby=title&order=asc&_fields=id,link,title', {
      credentials: 'omit', cache: 'no-store', redirect: 'error',
    }).then(function (response) {
      if (!response.ok) throw Error('pages');
      return response.json();
    }).then(fillPages).catch(function () {
      // The page list is a convenience; the address field keeps working.
    });
  }

  function applyAddress() {
    var checked = lib.sameOriginURL(urlInput ? urlInput.value : '', host.dataset.pwaHome);
    if (!checked.ok) {
      if (urlError) {
        urlError.hidden = false;
        urlError.textContent = urlErrorText(checked.reason);
      }
      return;
    }
    if (urlError) urlError.hidden = true;
    loadURL(checked.url);
  }

  urlInput?.addEventListener('change', applyAddress);
  urlInput?.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    applyAddress();
  });

  // ---------------------------------------------------------- form wiring
  var scheduled = false;
  function scheduleRender() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      paintMode();
      if (state.mode === 'custom' && state.draft) renderDraft();
    });
  }
  screen.addEventListener('input', scheduleRender);
  screen.addEventListener('change', scheduleRender);
  screen.addEventListener('pwa:design-reset', scheduleRender);

  window.addEventListener('pwa:preview-add-button', function (event) {
    state.insertButton = event.detail || null;
    if (event.detail && event.detail.url) loadURL(event.detail.url);
  });
  window.addEventListener('resize', function () { fit(); });
  window.addEventListener('pageshow', function () { fit(); if (state.draft) renderDraft(); });

  // simulate drives the banner inside the framed page from the admin. It never
  // calls the real browser prompt (the frame's own handlers are intercepted), and
  // every action leaves a visible result inside the frame (S3): Details and
  // Install put the real designed install window over the page, Manual steps
  // expands the surface's own steps, Dismiss hides the banner and says so.
  function simulate(kind) {
    if (feature !== 'promotion') return '';
    var doc = frameDoc();
    if (!doc || !doc.body) return '';
    var surface = promoSurface(doc);
    if (kind === 'show') {
      state.draft = true;
      shareDraft(doc);
      previewNote(doc, '');
      return 'shown';
    }
    if (kind === 'dismiss') {
      if (surface) surface.style.display = 'none';
      doc.querySelectorAll('[data-pwa-sim-window]').forEach(function (node) { node.remove(); });
      previewNote(doc, t('Dismissed in the preview — nothing changes on your site.', 'Önizlemede kapatıldı — sitenizde hiçbir şey değişmez.'));
      return 'dismissed';
    }
    if (kind === 'manual') {
      simManual(doc, surface);
      previewNote(doc, t('Manual install steps shown over your page (simulation).', 'Sayfanızın üzerinde elle yükleme adımları (simülasyon).'));
      return 'manual';
    }
    if (kind === 'details' || kind === 'install') {
      if (!surface) {
        // The draft banner is not in the document yet (the renderer is still
        // loading): report honestly instead of pretending something happened.
        previewNote(doc, t('The banner is not in the preview yet. Try again in a moment.', 'Banner henüz önizlemede değil. Birazdan tekrar deneyin.'));
        return kind;
      }
      return simWindow(doc, surface, kind);
    }
    return '';
  }

  // Expose a tiny API so other admin scripts (and the harness) can drive the
  // shared preview without reaching into its internals.
  root.PursaeSitePreview = {
    state: state,
    load: loadURL,
    reload: function () { loadURL(state.url); },
    showComponent: function (show) {
      state.component = !!show;
      if (component) component.hidden = !show;
      if (stage) stage.hidden = show || state.mode !== 'custom';
      paintLabel();
    },
    label: function () { return label ? label.dataset.previewLabel : ''; },
    fit: fit,
    simulate: simulate,
  };

  paintMode();
  fit();
  loadPages();
  // The initial document is usually already loaded before this script runs.
  window.setTimeout(function () {
    if (frameDoc() && frameDoc().readyState === 'complete') useDocument();
  }, 0);
})(globalThis);
