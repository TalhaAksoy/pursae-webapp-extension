// Web App Studio renderer.
//
// One plain-JS renderer shared by the admin preview and the public UI
// (docs/studio/ARCHITECTURE.md §3/R6). Everything here is a pure function of a
// view model: no globals are read except `document` to create nodes, no network
// access, no eval/new Function, no blob: URLs, and no innerHTML — every value
// reaches the DOM through textContent or setAttribute.
//
// View model:
//   { app: {name, short_name, description, icon, origin,
//           screenshots: {narrow: [{src,width,height,label}], wide: [...]}},
//     design: {template, theme, colors:{background,text,accent,button,button_text},
//              radius, align, show_screenshots, show_description, show_origin,
//              show_close, benefits:[], button_label, mobile_template, desktop_template},
//     strings: {install, close, title, benefits, screenshots, manual:{<platform>: text}} }
(() => {
  'use strict';
  const TEMPLATES = ['minimal', 'appstore', 'sheet', 'dialog', 'banner'];
  const THEMES = ['auto', 'light', 'dark'];
  const ALIGNS = ['start', 'center', 'end'];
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

  // design normalizes to known values only, so a hand-edited JSON island cannot
  // introduce an unknown template, theme or CSS value.
  function design(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const colors = d.colors && typeof d.colors === 'object' ? d.colors : {};
    const clean = {};
    Object.keys(PALETTE).forEach(key => { clean[key] = color(colors[key]); });
    return {
      template: pick(d.template, TEMPLATES, 'minimal'),
      theme: pick(d.theme, THEMES, 'auto'),
      colors: clean,
      radius: typeof d.radius === 'number' && d.radius >= 0 && d.radius <= 32 ? Math.round(d.radius) : 12,
      align: pick(d.align, ALIGNS, 'center'),
      show_screenshots: d.show_screenshots !== false,
      show_description: d.show_description !== false,
      show_origin: d.show_origin !== false,
      show_close: d.show_close !== false,
      benefits: Array.isArray(d.benefits) ? d.benefits.slice(0, 4).map(b => text(b, 80)).filter(Boolean) : [],
      button_label: text(d.button_label, 40),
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
        close: text(strings.close, 40) || 'Close',
        title: text(strings.title, 120) || 'Install this app',
        benefits: text(strings.benefits, 80) || 'What you can do',
        screenshots: text(strings.screenshots, 80) || 'Screenshots',
        manual_title: text(strings.manual_title, 80) || 'How to install',
        unsupported: text(strings.unsupported, 400) || '',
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

  function firstShot(m) {
    return m.app.screenshots.narrow[0] || m.app.screenshots.wide[0] || null;
  }

  // Minimal template: icon, name, optional description/screenshot, up to four
  // benefits, the install action, manual instructions and a close action.
  function minimal(raw, platform) {
    const m = model(raw);
    const d = m.design;
    const card = node('div', 'pwa-studio-card');
    applyDesign(card, d);
    const header = node('div', 'pwa-studio-head');
    if (m.app.icon) {
      const icon = node('img', 'pwa-studio-icon');
      icon.setAttribute('src', m.app.icon);
      icon.setAttribute('alt', '');
      icon.setAttribute('width', '56');
      icon.setAttribute('height', '56');
      header.append(icon);
    }
    const titles = node('div', 'pwa-studio-titles');
    titles.append(label('h2', 'pwa-studio-title', m.app.name));
    if (d.show_origin && m.app.origin) titles.append(label('p', 'pwa-studio-origin', m.app.origin));
    header.append(titles);
    card.append(header);
    if (d.show_description && m.app.description) card.append(label('p', 'pwa-studio-description', m.app.description));
    const shot = firstShot(m);
    if (d.show_screenshots && shot) {
      const frame = node('figure', 'pwa-studio-shot');
      const image = node('img', 'pwa-studio-screenshot');
      image.setAttribute('src', shot.src);
      image.setAttribute('alt', shot.label);
      image.setAttribute('loading', 'lazy');
      image.setAttribute('decoding', 'async');
      if (shot.width && shot.height) {
        image.setAttribute('width', String(shot.width));
        image.setAttribute('height', String(shot.height));
      }
      frame.append(image);
      if (shot.label) frame.append(label('figcaption', 'pwa-studio-caption', shot.label));
      card.append(frame);
    }
    if (d.benefits.length) {
      card.append(label('h3', 'pwa-studio-benefits-title', m.strings.benefits));
      const list = node('ul', 'pwa-studio-benefits');
      d.benefits.forEach(benefit => list.append(label('li', '', benefit)));
      card.append(list);
    }
    const actions = node('div', 'pwa-studio-actions');
    const install = label('button', 'pwa-studio-install', d.button_label || m.strings.install);
    install.setAttribute('type', 'button');
    install.setAttribute('data-pwa-studio-install', '');
    actions.append(install);
    if (d.show_close) {
      const close = label('button', 'pwa-studio-close', m.strings.close);
      close.setAttribute('type', 'button');
      close.setAttribute('data-pwa-studio-close', '');
      actions.append(close);
    }
    card.append(actions);
    card.append(label('h3', 'pwa-studio-manual-title', m.strings.manual_title));
    card.append(manualSteps(m, platform || 'other'));
    return card;
  }

  // renderDialog builds (but never opens) a <dialog> element. Templates other
  // than "minimal" arrive in a later phase; an unknown value renders minimal.
  function renderDialog(raw, platform) {
    const m = model(raw);
    const dialog = node('dialog', 'pwa-studio-dialog');
    dialog.setAttribute('aria-label', m.strings.title);
    const render = { minimal };
    const card = (render[m.design.template] || minimal)(m, platform);
    dialog.append(card);
    return dialog;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.PursaeRenderer = { version: 1, templates: TEMPLATES.slice(), model, renderDialog, manualSteps, applyDesign };
})();
