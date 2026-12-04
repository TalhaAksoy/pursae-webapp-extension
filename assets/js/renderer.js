// Web App Studio install-interface renderer.
//
// One plain-JS renderer shared by the admin preview and the public UI
// (docs/studio/ARCHITECTURE.md §3/R6). Everything here is a pure function of a
// view model: no globals are read except `document` to create nodes, no network
// access, no eval/new Function, no blob: URLs, and no innerHTML — every value
// reaches the DOM through textContent or setAttribute.
//
// The custom interface complements the browser's install mechanism; it never
// imitates or replaces the browser-owned dialog. The install action calls the
// Phase 1 controller (window.PursaeWebApp) and is labelled as such.
//
// View model:
//   { app: {name, short_name, description, icon, origin,
//           screenshots: {narrow: [{src,width,height,label}], wide: [...]}},
//     design: {template, theme, colors:{background,text,accent,button,button_text},
//              radius, align, show_screenshots, show_description, show_origin,
//              show_close, benefits:[], button_label, mobile_template, desktop_template},
//     strings: {install, not_now, close, title, benefits, screenshots, manual_title,
//                unsupported, via_browser, installed, prev_screenshot, next_screenshot,
//                manual:{<platform>: text}} }
(() => {
  'use strict';
  const TEMPLATES = ['minimal', 'appstore', 'sheet', 'dialog', 'banner'];
  const TEMPLATE_CHOICES = TEMPLATES.concat(['auto']);
  const MODAL_TEMPLATES = ['minimal', 'appstore', 'dialog'];
  const THEMES = ['auto', 'light', 'dark'];
  const ALIGNS = ['start', 'center', 'end'];
  // Must match studio.AutoBreakpoint in internal/studio/studio.go.
  const AUTO_BREAKPOINT = 768;
  const PALETTE = {
    background: '--pwa-studio-bg',
    text: '--pwa-studio-text',
    accent: '--pwa-studio-accent',
    button: '--pwa-studio-button',
    button_text: '--pwa-studio-button-text',
  };
  const CSS_URL = /^#[0-9a-fA-F]{6}$/;
  const SAFE_URL = /^(?:https?:\/\/|\/(?!\/))/;

  const pick = (value, list, fallback) => list.indexOf(value) >= 0 ? value : fallback;
  const text = (value, max) => {
    const s = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    if (s.length <= max) return s;
    // Truncate by code point so a cut never leaves half of a surrogate pair.
    return Array.from(s).slice(0, max).join('');
  };
  const color = value => typeof value === 'string' && CSS_URL.test(value) ? value : '';
  const url = value => typeof value === 'string' && SAFE_URL.test(value) ? value : '';
  const flag = (value, fallback) => typeof value === 'boolean' ? value : fallback;

  // design normalizes to known values only, so a hand-edited JSON island cannot
  // introduce an unknown template, theme or CSS value.
  function design(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const colors = d.colors && typeof d.colors === 'object' ? d.colors : {};
    const clean = {};
    Object.keys(PALETTE).forEach(key => { clean[key] = color(colors[key]); });
    return {
      template: pick(d.template, TEMPLATE_CHOICES, 'minimal'),
      theme: pick(d.theme, THEMES, 'auto'),
      colors: clean,
      radius: typeof d.radius === 'number' && d.radius >= 0 && d.radius <= 32 ? Math.round(d.radius) : 12,
      // Same fallback as studio.DefaultDesign: a calm, left-aligned card. Center
      // and end are opt-in choices, never the implied default.
      align: pick(d.align, ALIGNS, 'start'),
      show_screenshots: d.show_screenshots !== false,
      show_description: d.show_description !== false,
      show_origin: d.show_origin !== false,
      show_close: d.show_close !== false,
      benefits: Array.isArray(d.benefits) ? d.benefits.slice(0, 4).map(b => text(b, 80)).filter(Boolean) : [],
      button_label: text(d.button_label, 40),
      mobile_template: pick(d.mobile_template, TEMPLATES, 'sheet'),
      desktop_template: pick(d.desktop_template, TEMPLATES, 'dialog'),
    };
  }

  function model(raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const app = m.app && typeof m.app === 'object' ? m.app : {};
    const shots = app.screenshots && typeof app.screenshots === 'object' ? app.screenshots : {};
    const list = value => (Array.isArray(value) ? value : []).map(shot => ({
      src: url(shot && shot.src),
      width: shot && typeof shot.width === 'number' ? shot.width : 0,
      height: shot && typeof shot.height === 'number' ? shot.height : 0,
      label: text(shot && shot.label, 100),
    })).filter(shot => shot.src);
    const strings = m.strings && typeof m.strings === 'object' ? m.strings : {};
    const manual = strings.manual && typeof strings.manual === 'object' ? strings.manual : {};
    const table = {};
    Object.keys(manual).forEach(key => { table[key] = text(manual[key], 400); });
    return {
      app: {
        name: text(app.name, 120),
        short_name: text(app.short_name, 32),
        description: text(app.description, 1000),
        icon: url(app.icon),
        origin: url(app.origin),
        screenshots: { narrow: list(shots.narrow), wide: list(shots.wide) },
      },
      design: design(m.design),
      strings: {
        install: text(strings.install, 80) || 'Install app',
        not_now: text(strings.not_now, 40) || 'Not now',
        close: text(strings.close, 40) || 'Close',
        title: text(strings.title, 120) || 'Install this app',
        benefits: text(strings.benefits, 80) || 'What you can do',
        screenshots: text(strings.screenshots, 80) || 'Screenshots',
        manual_title: text(strings.manual_title, 80) || 'How to install',
        unsupported: text(strings.unsupported, 400) || '',
        via_browser: text(strings.via_browser, 80) || 'Install via your browser',
        installed: text(strings.installed, 200) || 'Installed.',
        prev_screenshot: text(strings.prev_screenshot, 60) || 'Previous screenshot',
        next_screenshot: text(strings.next_screenshot, 60) || 'Next screenshot',
        // Phase 6 promotion copy. The default message is honest and contains no
        // countdown, urgency or other manipulative language.
        promotion_message: text(strings.promotion_message, 200) || 'Install this site as an app for quick access.',
        later: text(strings.later, 40) || 'Later',
        never: text(strings.never, 60) || "Don't show again",
        details: text(strings.details, 60) || 'Details',
        dismiss_choices: text(strings.dismiss_choices, 80) || 'Dismiss options',
        manual: table,
      },
    };
  }

  function node(tag, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }

  function label(tag, className, value) {
    const el = node(tag, className);
    el.textContent = value;
    return el;
  }

  function button(className, value, ariaLabel) {
    const el = label('button', className, value);
    el.setAttribute('type', 'button');
    if (ariaLabel) el.setAttribute('aria-label', ariaLabel);
    return el;
  }

  // Style values are set one property at a time from validated colours/numbers;
  // no style string is ever concatenated from data.
  function applyDesign(target, raw) {
    const d = design(raw);
    target.setAttribute('data-pwa-studio-template', d.template);
    target.setAttribute('data-pwa-studio-theme', d.theme);
    target.setAttribute('data-pwa-studio-align', d.align);
    Object.keys(PALETTE).forEach(key => {
      if (d.colors[key]) target.style.setProperty(PALETTE[key], d.colors[key]);
    });
    target.style.setProperty('--pwa-studio-radius', d.radius + 'px');
    return target;
  }

  function manualSteps(raw, platform) {
    const m = model(raw);
    const key = typeof platform === 'string' && m.strings.manual[platform] ? platform : 'other';
    return label('div', 'pwa-studio-steps', m.strings.manual[key] || m.strings.unsupported);
  }

  // resolveTemplate implements the "auto" preference: the mobile template below
  // AUTO_BREAKPOINT, the desktop template from it on. An unknown or missing
  // template falls back to the shipped minimal dialog.
  function resolveTemplate(raw, width) {
    const d = design(raw);
    if (d.template !== 'auto') return d.template;
    let w = typeof width === 'number' && width > 0 ? width : 0;
    if (!w && typeof window !== 'undefined' && typeof window.innerWidth === 'number') w = window.innerWidth;
    if (!w) w = 1280;
    return w < AUTO_BREAKPOINT ? d.mobile_template : d.desktop_template;
  }

  function isModal(template) { return MODAL_TEMPLATES.indexOf(template) >= 0; }

  function shotList(m, kind) {
    const narrow = m.app.screenshots.narrow;
    const wide = m.app.screenshots.wide;
    if (kind === 'wide') return wide.length ? wide : narrow;
    return narrow.length ? narrow : wide;
  }

  function image(shot, className) {
    const img = node('img', className);
    img.setAttribute('src', shot.src);
    img.setAttribute('alt', shot.label);
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    if (shot.width && shot.height) {
      img.setAttribute('width', String(shot.width));
      img.setAttribute('height', String(shot.height));
    }
    return img;
  }

  // header: icon, name (heading id referenced by the dialog), origin. The origin
  // is the site address, never a fake browser chrome element.
  function header(m, d, headingId) {
    const head = node('div', 'pwa-studio-head');
    if (m.app.icon) {
      const icon = node('img', 'pwa-studio-icon');
      icon.setAttribute('src', m.app.icon);
      icon.setAttribute('alt', '');
      icon.setAttribute('width', '56');
      icon.setAttribute('height', '56');
      head.append(icon);
    }
    const titles = node('div', 'pwa-studio-titles');
    const title = label('h2', 'pwa-studio-title', m.app.name);
    if (headingId) title.setAttribute('id', headingId);
    titles.append(title);
    if (d.show_origin && m.app.origin) titles.append(label('p', 'pwa-studio-origin', m.app.origin));
    head.append(titles);
    return head;
  }

  function description(m, d) {
    return d.show_description && m.app.description ? label('p', 'pwa-studio-description', m.app.description) : null;
  }

  function benefits(m, d) {
    if (!d.benefits.length) return null;
    const wrap = node('section', 'pwa-studio-benefits');
    wrap.append(label('h3', 'pwa-studio-benefits-title', m.strings.benefits));
    const list = node('ul', 'pwa-studio-benefits-list');
    d.benefits.forEach(benefit => list.append(label('li', '', benefit)));
    wrap.append(list);
    return wrap;
  }

  // gallery is a scroll-snap carousel. The buttons are real buttons (keyboard
  // reachable) with accessible names; the track itself is focusable so a
  // keyboard user can scroll it without the buttons. Images are lazy.
  function gallery(m, d, kind) {
    const shots = shotList(m, kind);
    if (!d.show_screenshots || !shots.length) return null;
    const wrap = node('div', 'pwa-studio-gallery');
    wrap.setAttribute('data-pwa-studio-gallery', kind);
    const track = node('div', 'pwa-studio-track');
    track.setAttribute('tabindex', '0');
    track.setAttribute('role', 'group');
    track.setAttribute('aria-label', m.strings.screenshots);
    track.setAttribute('data-pwa-studio-track', '');
    shots.forEach(shot => {
      const frame = node('figure', 'pwa-studio-shot');
      frame.append(image(shot, 'pwa-studio-screenshot'));
      if (shot.label) frame.append(label('figcaption', 'pwa-studio-caption', shot.label));
      track.append(frame);
    });
    wrap.append(track);
    if (shots.length > 1) {
      const controls = node('div', 'pwa-studio-gallery-controls');
      const prev = button('pwa-studio-gallery-button', '‹', m.strings.prev_screenshot);
      prev.setAttribute('data-pwa-studio-scroll', '-1');
      const next = button('pwa-studio-gallery-button', '›', m.strings.next_screenshot);
      next.setAttribute('data-pwa-studio-scroll', '1');
      controls.append(prev, next);
      wrap.append(controls);
    }
    return wrap;
  }

  // actions: one primary install action that visibly says it goes through the
  // browser, and the dismiss control. Both controls share a single row with one
  // height; the browser-distinguishing caption is its own line BELOW the row, so
  // it never pushes one of the two buttons out of alignment.
  function actions(m, d) {
    const group = node('div', 'pwa-studio-actionblock');
    const row = node('div', 'pwa-studio-actions');
    const install = button('pwa-studio-install', d.button_label || m.strings.install);
    install.setAttribute('data-pwa-studio-install', '');
    row.append(install);
    if (d.show_close) {
      const close = button('pwa-studio-close', m.strings.not_now);
      close.setAttribute('data-pwa-studio-close', '');
      close.setAttribute('aria-label', m.strings.not_now);
      row.append(close);
    }
    group.append(row, label('p', 'pwa-studio-via', m.strings.via_browser));
    return group;
  }

  function manualBlock(m, platform) {
    const wrap = node('div', 'pwa-studio-manual');
    wrap.setAttribute('data-pwa-studio-manual', '');
    wrap.setAttribute('hidden', '');
    wrap.append(label('h3', 'pwa-studio-manual-title', m.strings.manual_title));
    wrap.append(manualSteps(m, platform || 'other'));
    return wrap;
  }

  function statusLine() {
    const status = node('p', 'pwa-studio-status');
    status.setAttribute('data-pwa-studio-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('hidden', '');
    return status;
  }

  let headingSeq = 0;
  function shell(template, modal, d, m) {
    const headingId = 'pwa-studio-title-' + (++headingSeq);
    const root = modal
      ? node('dialog', 'pwa-studio-interface pwa-studio-' + template)
      : node('section', 'pwa-studio-interface pwa-studio-' + template);
    if (modal) {
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-labelledby', headingId);
    } else {
      root.setAttribute('role', 'region');
      root.setAttribute('aria-label', m.strings.title);
    }
    root.setAttribute('data-pwa-studio-modal', modal ? 'true' : 'false');
    applyDesign(root, d);
    return { root, headingId };
  }

  function minimal(m, d, modal, platform) {
    const { root, headingId } = shell('minimal', modal, d, m);
    root.append(header(m, d, headingId));
    const desc = description(m, d);
    if (desc) root.append(desc);
    const shots = gallery(m, d, 'narrow');
    if (shots) root.append(shots);
    const list = benefits(m, d);
    if (list) root.append(list);
    root.append(actions(m, d), manualBlock(m, platform), statusLine());
    return root;
  }

  function appstore(m, d, modal, platform) {
    const { root, headingId } = shell('appstore', modal, d, m);
    const top = node('div', 'pwa-studio-appstore-head');
    top.append(header(m, d, headingId), actions(m, d));
    root.append(top);
    const desc = description(m, d);
    if (desc) root.append(desc);
    const shots = gallery(m, d, 'narrow');
    if (shots) root.append(shots);
    const list = benefits(m, d);
    if (list) root.append(list);
    root.append(manualBlock(m, platform), statusLine());
    return root;
  }

  function sheet(m, d, modal, platform) {
    const { root, headingId } = shell('sheet', modal, d, m);
    const handle = node('span', 'pwa-studio-handle');
    handle.setAttribute('aria-hidden', 'true');
    root.append(handle, header(m, d, headingId));
    const desc = description(m, d);
    if (desc) root.append(desc);
    const shots = gallery(m, d, 'narrow');
    if (shots) root.append(shots);
    root.append(actions(m, d), manualBlock(m, platform), statusLine());
    return root;
  }

  function dialog(m, d, modal, platform) {
    const { root, headingId } = shell('dialog', modal, d, m);
    root.append(header(m, d, headingId));
    const desc = description(m, d);
    if (desc) root.append(desc);
    const shots = gallery(m, d, 'wide');
    if (shots) root.append(shots);
    const list = benefits(m, d);
    if (list) root.append(list);
    root.append(actions(m, d), manualBlock(m, platform), statusLine());
    return root;
  }

  // banner is the compact promotion surface: ONE row of icon, name, short
  // message, install and dismiss. No description block, no screenshots, no
  // benefits list; the browser-distinguishing caption is the small line under
  // the name instead of a separate block.
  function banner(m, d, modal, platform) {
    const { root, headingId } = shell('banner', modal, d, m);
    const row = node('div', 'pwa-studio-banner-row');
    if (m.app.icon) {
      const icon = node('img', 'pwa-studio-icon');
      icon.setAttribute('src', m.app.icon);
      icon.setAttribute('alt', '');
      icon.setAttribute('width', '40');
      icon.setAttribute('height', '40');
      row.append(icon);
    }
    const body = node('div', 'pwa-studio-banner-body');
    const title = label('h2', 'pwa-studio-title', m.app.name);
    title.setAttribute('id', headingId);
    body.append(title, label('p', 'pwa-studio-via', m.strings.via_browser));
    if (d.show_description && m.app.description) {
      body.append(label('p', 'pwa-studio-message', m.app.description));
    }
    row.append(body);
    const install = button('pwa-studio-install', d.button_label || m.strings.install);
    install.setAttribute('data-pwa-studio-install', '');
    row.append(install);
    if (d.show_close) {
      // An icon button with an accessible name and a full 44px target: the
      // compact row has no room for a second text button.
      const close = button('pwa-studio-dismiss', '\u00d7', m.strings.close);
      close.setAttribute('data-pwa-studio-close', '');
      row.append(close);
    }
    root.append(row, manualBlock(m, platform), statusLine());
    return root;
  }

  const builders = { minimal, appstore, sheet, dialog, banner };

  // render builds (but never opens, appends or focuses) the interface for the
  // requested template. Returns the element plus the facts the controller needs.
  function render(raw, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const m = model(raw);
    const template = resolveTemplate(
      opts.template ? Object.assign({}, raw && raw.design, { template: opts.template }) : (raw && raw.design),
      opts.width,
    );
    const modal = isModal(template);
    // The rendered template is also the element's data attribute, so a forced or
    // auto-resolved choice is never reported as the stored preference.
    m.design.template = template;
    // The banner is a promotion bar, not a second dialog: it keeps start
    // alignment so the compact row stays readable at any width.
    if (template === 'banner') m.design.align = 'start';
    // A modal template always keeps its close control (mirrors studio.Normalize).
    if (modal) m.design.show_close = true;
    const element = (builders[template] || minimal)(m, m.design, modal, opts.platform || 'other');
    return { element, modal, template };
  }

  // renderDialog is the phase 1 entry point kept for callers that only need the
  // element; it behaves exactly like render().
  function renderDialog(raw, platform, width) {
    return render(raw, { platform, width }).element;
  }

  // ---------------------------------------------------------------- promotion
  // The Smart Install Banner reuses this renderer's model, design application
  // and class names instead of introducing a second UI system. It builds the
  // surface only; assets/js/promotion.js owns the rules, storage, dismissal and
  // the install action. Nothing here focuses, opens or prompts anything.
  const PROMO_PLACEMENTS = ['top', 'bottom', 'floating', 'inline', 'sheet'];

  function promotionMessage(m, p) {
    return text(p && p.message, 140) || m.strings.promotion_message;
  }

  function promoIcon(m, className) {
    if (!m.app.icon) return null;
    const icon = node('img', className);
    icon.setAttribute('src', m.app.icon);
    icon.setAttribute('alt', '');
    icon.setAttribute('width', '40');
    icon.setAttribute('height', '40');
    return icon;
  }

  function dismissRow(m, className) {
    const row = node('div', className);
    [['page', m.strings.not_now], ['session', m.strings.later], ['never', m.strings.never]].forEach(([kind, label]) => {
      const control = button('pwa-promo-dismiss-option', label);
      control.setAttribute('data-pwa-promo-dismiss', kind);
      row.append(control);
    });
    return row;
  }

  function promoManual(m, platform) {
    const wrap = manualBlock(m, platform || 'other');
    wrap.setAttribute('data-pwa-promo-manual', '');
    return wrap;
  }

  function promoStatus() {
    const status = statusLine();
    status.setAttribute('data-pwa-promo-status', '');
    return status;
  }

  // renderPromotion builds one promotion surface. Returning an element (not an
  // object) keeps the caller trivial: promotion.js inserts it, the admin preview
  // renders each placement with the draft data.
  function renderPromotion(raw, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const m = model(raw);
    const p = raw && raw.promotion && typeof raw.promotion === 'object' ? raw.promotion : {};
    const requested = typeof opts.placement === 'string' ? opts.placement : p.placement;
    const placement = pick(requested, PROMO_PLACEMENTS, 'bottom');
    const message = promotionMessage(m, p);
    const className = 'pwa-promo pwa-promo-' + placement + ' pwa-studio-interface' + (opts.preview ? ' pwa-promo-preview-surface' : '');
    const root = node(placement === 'floating' ? 'aside' : 'section', className);
    root.setAttribute('data-pwa-promo', placement);
    root.setAttribute('data-pwa-promo-surface', '');
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', m.strings.title);
    applyDesign(root, m.design);

    if (placement === 'floating') {
      const wrap = node('div', 'pwa-promo-float');
      const open = button('pwa-promo-fab');
      open.setAttribute('data-pwa-promo-open', '');
      const icon = promoIcon(m, 'pwa-promo-fab-icon');
      if (icon) open.append(icon);
      open.append(label('span', 'pwa-promo-fab-label', m.strings.install));
      const dismiss = button('pwa-promo-fab-dismiss', '\u00d7', m.strings.dismiss_choices);
      dismiss.setAttribute('data-pwa-promo-dismiss-toggle', '');
      dismiss.setAttribute('aria-expanded', 'false');
      const menu = dismissRow(m, 'pwa-promo-fab-menu');
      menu.setAttribute('hidden', '');
      dismiss.setAttribute('data-pwa-promo-menu', '');
      wrap.append(open, dismiss, menu);
      // D3: the floating FAB is the only affordance of this placement, so it
      // needs a real fallback when the designed interface is off. The hidden
      // panel is the same install/manual/status content the compact row uses;
      // promotion.js reveals it (and the manual steps) when Details cannot open
      // the designed dialog or the native prompt. Everything inside is wired by
      // the surface's existing delegated click handler.
      const expanded = node('div', 'pwa-promo-expand');
      expanded.setAttribute('data-pwa-promo-expand', '');
      expanded.setAttribute('hidden', '');
      const head = node('div', 'pwa-promo-expand-head');
      head.append(label('h2', 'pwa-studio-title', m.app.name));
      head.append(label('p', 'pwa-studio-via', m.strings.via_browser));
      const actions = node('div', 'pwa-promo-actions');
      const install = button('pwa-studio-install', m.strings.install);
      install.setAttribute('data-pwa-promo-install', '');
      const never = button('pwa-promo-never', m.strings.never);
      never.setAttribute('data-pwa-promo-dismiss', 'never');
      const close = button('pwa-promo-close', '\u00d7', m.strings.dismiss_choices);
      close.setAttribute('data-pwa-promo-dismiss', 'default');
      actions.append(install, never, close);
      expanded.append(head, actions, promoManual(m, opts.platform), promoStatus());
      root.append(wrap, expanded);
      return root;
    }

    // Phase 7 compaction: one row — icon, name + one-line message (with the
    // honest "install via your browser" label), Install, a text Details button,
    // the small persistent "Don't show again" link and a 44px × that performs
    // the administrator's configured dismissal. Nothing here focuses or opens
    // anything; promotion.js owns the behaviour.
    const row = node('div', 'pwa-promo-row');
    const icon = promoIcon(m, 'pwa-promo-icon');
    if (icon) row.append(icon);
    const textBlock = node('div', 'pwa-promo-text');
    textBlock.append(label('h2', 'pwa-studio-title', m.app.name));
    textBlock.append(label('p', 'pwa-studio-message', message));
    textBlock.append(label('p', 'pwa-studio-via', m.strings.via_browser));
    row.append(textBlock);

    const actions = node('div', 'pwa-promo-actions');
    const install = button('pwa-studio-install', m.strings.install);
    install.setAttribute('data-pwa-promo-install', '');
    const open = button('pwa-promo-open', m.strings.details);
    open.setAttribute('data-pwa-promo-open', '');
    const never = button('pwa-promo-never', m.strings.never);
    never.setAttribute('data-pwa-promo-dismiss', 'never');
    const close = button('pwa-promo-close', '\u00d7', m.strings.dismiss_choices);
    close.setAttribute('data-pwa-promo-dismiss', 'default');
    actions.append(install, open, never, close);
    row.append(actions);

    root.append(row, promoManual(m, opts.platform), promoStatus());
    return root;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.PursaeRenderer = {
    version: 2,
    templates: TEMPLATES.slice(),
    templateChoices: TEMPLATE_CHOICES.slice(),
    modalTemplates: MODAL_TEMPLATES.slice(),
    autoBreakpoint: AUTO_BREAKPOINT,
    model,
    design,
    resolveTemplate,
    isModal,
    render,
    renderDialog,
    renderPromotion,
    promotionPlacements: PROMO_PLACEMENTS.slice(),
    manualSteps,
    applyDesign,
  };
})();
