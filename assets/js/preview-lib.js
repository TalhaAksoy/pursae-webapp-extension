// Site Preview helpers (RC.5 phase 3, blueprint §8).
//
// Pure functions only: this file must stay runnable in Node (tests/preview-lib
// .test.mjs) and must never touch the DOM. assets/js/site-preview.js owns the
// frame; this file owns the rules that a unit test can pin.
(function (root) {
  'use strict';

  // The three viewport presets, rendered at their exact CSS size and scaled to
  // fit by the caller.
  var VIEWPORTS = {
    mobile: { key: 'mobile', width: 390, height: 844, label: '390 × 844' },
    tablet: { key: 'tablet', width: 768, height: 1024, label: '768 × 1024' },
    desktop: { key: 'desktop', width: 1440, height: 900, label: '1440 × 900' },
  };

  // BLOCKED_PATHS never belong in a site preview: they are the sign-in area.
  var BLOCKED_PATHS = ['/wp-admin', '/wp-login', '/wp-admin/', '/wp-login/'];

  // sameOriginURL validates the address field. It returns {ok:true, url} or
  // {ok:false, reason} with a machine-readable reason the caller localises.
  function sameOriginURL(raw, home) {
    var text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return { ok: false, reason: 'empty' };
    var base, target;
    try { base = new URL(home); } catch { return { ok: false, reason: 'home' }; }
    try { target = new URL(text, base); } catch { return { ok: false, reason: 'invalid' }; }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return { ok: false, reason: 'scheme' };
    if (target.username || target.password) return { ok: false, reason: 'credentials' };
    if (target.origin !== base.origin) return { ok: false, reason: 'origin' };
    var prefix = base.pathname.replace(/\/+$/, '');
    var path = target.pathname;
    if (prefix && path.indexOf(prefix + '/') !== 0) return { ok: false, reason: 'outside-site' };
    var relative = prefix ? path.slice(prefix.length) : path;
    for (var i = 0; i < BLOCKED_PATHS.length; i += 1) {
      if (relative === BLOCKED_PATHS[i] || relative.indexOf(BLOCKED_PATHS[i]) === 0) {
        return { ok: false, reason: 'admin' };
      }
    }
    return { ok: true, url: target.href };
  }

  // designColour accepts exactly the six-digit hex the server accepts. It is
  // also the guard the colour inputs use, so a valid pair (#FFFFFF, #181818,
  // #184DAB) is never treated as an error.
  function designColour(value) {
    var text = typeof value === 'string' ? value.trim() : '';
    return /^#[0-9a-f]{6}$/i.test(text) ? text.toUpperCase() : '';
  }

  // scaleToFit keeps the exact CSS size and reports the factor used, so the
  // frame can say "Shown at 62 %" (the capture and layout size never change).
  function scaleToFit(width, height, boxWidth, boxHeight) {
    var w = Number(width) > 0 ? Number(width) : 0;
    var h = Number(height) > 0 ? Number(height) : 0;
    var bw = Number(boxWidth) > 0 ? Number(boxWidth) : 0;
    var bh = Number(boxHeight) > 0 ? Number(boxHeight) : 0;
    if (!w || !h || !bw || !bh) return 1;
    var scale = Math.min(bw / w, bh / h);
    if (!isFinite(scale) || scale <= 0) return 1;
    return Math.min(scale, 1);
  }

  // previewLabel is the always-visible mode label of the frame (blueprint §8).
  function previewLabel(state) {
    var s = state && typeof state === 'object' ? state : {};
    if (s.simulation) return 'simulation';
    if (s.component) return 'component';
    return s.draft === false ? 'published' : 'draft';
  }

  // APPEND: the shortcode is appended exactly once and nothing is removed.
  function containsShortcode(content, shortcode) {
    return typeof content === 'string' && content.indexOf(shortcode) >= 0;
  }

  // insertDecision is the whole "Add to a page" safety rule: no confirmation,
  // no write; an existing shortcode is refused instead of duplicated.
  function insertDecision(input) {
    var state = input && typeof input === 'object' ? input : {};
    if (state.valid === false) return 'invalid';
    if (state.contains) return 'refuse-duplicate';
    if (!state.confirmed) return 'needs-confirm';
    return 'insert';
  }

  function appendShortcode(content, shortcode) {
    var text = typeof content === 'string' ? content : '';
    var code = typeof shortcode === 'string' ? shortcode.trim() : '';
    if (!code) return text;
    if (containsShortcode(text, code)) return text;
    if (text.trim() === '') return code;
    return text.replace(/\s+$/, '') + '\n\n' + code + '\n';
  }

  var api = {
    VIEWPORTS: VIEWPORTS,
    sameOriginURL: sameOriginURL,
    designColour: designColour,
    scaleToFit: scaleToFit,
    previewLabel: previewLabel,
    containsShortcode: containsShortcode,
    insertDecision: insertDecision,
    appendShortcode: appendShortcode,
  };
  root.PursaePreviewLib = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
