// Pure layout, validation, text-wrapping and undo/redo helpers for the
// Phase 3 Screenshot Designer.
//
// This file has no DOM and no network access on purpose: the Canvas renderer and
// the admin UI live in assets/js/studio-screenshot-designer.js, while every rule
// that can be tested without a browser lives here (tests/screenshot-layout.test.mjs).
// The limits mirror internal/studio (ValidateScreenshotDesigns) and
// internal/config (screenshot rules), so the preview can never show a value the
// server would reject.
//
// Exposed as window.PursaeScreenshotLayout in the browser and as
// module.exports in Node.
(function (root) {
  'use strict';

  const LIMITS = Object.freeze({
    minSide: 320,
    maxSide: 3840,
    maxRatio: 2.3,
    designs: 8,
    designBytes: 8192,
    texts: 2,
    textRunes: 140,
    maxInputBytes: 25 * 1024 * 1024,
    maxInputPixels: 40 * 1000 * 1000,
    // A user agent shows at most eight screenshots from the whole manifest, both
    // form factors together (web.dev/articles/web-apps/richer-install-ui: "Only
    // eight screenshots will be shown. If more are added, the user agent simply
    // ignores them"). This mirrors shotDisplayLimit in admin_screenshot.go and is
    // not a per-group storage limit (mobile 5 / desktop 8).
    displayTotal: 8,
    minScale: 10,
    maxScale: 400,
    maxOffset: 4096,
    maxRadius: 64,
    maxShadow: 3,
    minFontSize: 12,
    maxFontSize: 240,
    maxPadding: 240,
  });

  // Mirrors shotPresets() in admin_screenshot.go.
  const PRESETS = Object.freeze([
    { key: 'mobile-720', group: 'mobile', w: 720, h: 1280 },
    { key: 'mobile-1080', group: 'mobile', w: 1080, h: 1920 },
    { key: 'mobile-2160', group: 'mobile', w: 1080, h: 2160 },
    { key: 'desktop-720', group: 'desktop', w: 1280, h: 720 },
    { key: 'desktop-1080', group: 'desktop', w: 1920, h: 1080 },
  ]);
  const TEMPLATES = Object.freeze(['pure', 'device', 'feature', 'split', 'fullbleed']);
  const FORMATS = Object.freeze(['png', 'jpeg']);
  const FITS = Object.freeze(['fit', 'fill']);
  const ALIGNS = Object.freeze(['start', 'center', 'end']);
  const TEXT_POSITIONS = Object.freeze(['top', 'bottom']);
  const WEIGHTS = Object.freeze([400, 600, 700]);

  const HEX = /^#[0-9a-fA-F]{6}$/;
  const CONTROL = /[\u0000-\u001f\u007f]/g;

  function number(value, fallback) {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, Math.round(number(value, min))));
  }

  function hex(value) {
    return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : '';
  }

  function pick(value, list, fallback) {
    return list.indexOf(value) >= 0 ? value : fallback;
  }

  function runes(value) {
    return Array.from(typeof value === 'string' ? value : '');
  }

  function text(value, max) {
    const clean = (typeof value === 'string' ? value : '').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
    const chars = Array.from(clean);
    return chars.length > max ? chars.slice(0, max).join('') : clean;
  }

  // The Chromium richer-install rule: 320-3840 px per side and the longer side at
  // most 2.3 times the shorter side. Integer arithmetic keeps both sides equal.
  function ratioOk(width, height) {
    return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
      && width * 10 <= height * 23 && height * 10 <= width * 23;
  }

  function validateOutput(width, height) {
    if (!Number.isInteger(width) || !Number.isInteger(height)
      || width < LIMITS.minSide || width > LIMITS.maxSide
      || height < LIMITS.minSide || height > LIMITS.maxSide) {
      return { ok: false, code: 'size' };
    }
    if (!ratioOk(width, height)) return { ok: false, code: 'ratio' };
    return { ok: true, code: '' };
  }

  function preset(key) {
    return PRESETS.find(entry => entry.key === key) || null;
  }

  function sameRatio(a, b) {
    if (!a || !b) return false;
    return a.width * b.height === a.height * b.width;
  }

  // Narrow/portrait output belongs to the mobile group, landscape to desktop.
  // A square is ambiguous and defaults to mobile; the UI lets the user choose.
  function groupFor(width, height) {
    return height >= width ? 'mobile' : 'desktop';
  }

  // Destination rectangle for one screenshot inside a box. `fit` keeps the whole
  // image visible (letterboxed), `fill` covers the box (cropped by the caller).
  // Scale is a percentage (100 = the base fit/fill size); x/y pan the image in
  // output pixels. The result is floored to whole pixels for a stable export.
  function fitRect(options) {
    const o = options || {};
    const srcW = Math.max(1, number(o.srcW, 1));
    const srcH = Math.max(1, number(o.srcH, 1));
    const dstW = Math.max(1, number(o.dstW, 1));
    const dstH = Math.max(1, number(o.dstH, 1));
    const fill = o.fit === 'fill';
    const base = fill ? Math.max(dstW / srcW, dstH / srcH) : Math.min(dstW / srcW, dstH / srcH);
    const scale = Math.max(LIMITS.minScale, Math.min(LIMITS.maxScale, number(o.scale, 100))) / 100;
    const drawW = srcW * base * scale;
    const drawH = srcH * base * scale;
    const x = number(o.x, 0);
    const y = number(o.y, 0);
    return {
      x: Math.round((dstW - drawW) / 2 + x),
      y: Math.round((dstH - drawH) / 2 + y),
      width: Math.max(1, Math.round(drawW)),
      height: Math.max(1, Math.round(drawH)),
      fill,
    };
  }

  // cropTransform turns "the user dragged this rectangle over the screenshot"
  // into the framing numbers the design already stores (scale/x/y). The crop
  // rectangle is in output pixels relative to the image box; the result keeps the
  // chosen region filling the same box. It is the double-click crop of the
  // focused editor (blueprint §6.2), expressed with the existing fields so the
  // stored shape does not change.
  function cropTransform(options) {
    const o = options || {};
    const srcW = Math.max(1, number(o.srcW, 1));
    const srcH = Math.max(1, number(o.srcH, 1));
    const dstW = Math.max(1, number(o.dstW, 1));
    const dstH = Math.max(1, number(o.dstH, 1));
    const fit = o.fit === 'fill' ? 'fill' : 'fit';
    const scale = Math.max(LIMITS.minScale, Math.min(LIMITS.maxScale, number(o.scale, 100)));
    const x = number(o.x, 0);
    const y = number(o.y, 0);
    const crop = o.crop && typeof o.crop === 'object' ? o.crop : {};
    const cw = Math.max(1, number(crop.w, dstW));
    const ch = Math.max(1, number(crop.h, dstH));
    const cx = number(crop.x, 0);
    const cy = number(crop.y, 0);
    const base = fit === 'fill' ? Math.max(dstW / srcW, dstH / srcH) : Math.min(dstW / srcW, dstH / srcH);
    const drawW = srcW * base * (scale / 100);
    const drawH = srcH * base * (scale / 100);
    const tx = (dstW - drawW) / 2 + x;
    const ty = (dstH - drawH) / 2 + y;
    // Cover the box with the chosen region: one uniform factor keeps the image
    // undistorted; the extra part on the other axis is cropped by the box.
    const grow = Math.max(dstW / cw, dstH / ch);
    const nextScale = clamp(scale * grow, LIMITS.minScale, LIMITS.maxScale);
    const applied = nextScale / scale;
    const nextDrawW = drawW * applied;
    const nextDrawH = drawH * applied;
    return {
      scale: Math.round(nextScale),
      // `+ 0` turns -0 into 0 so the stored number is always a plain integer.
      x: clamp(applied * (tx - cx) - (dstW - nextDrawW) / 2, -LIMITS.maxOffset, LIMITS.maxOffset) + 0,
      y: clamp(applied * (ty - cy) - (dstH - nextDrawH) / 2, -LIMITS.maxOffset, LIMITS.maxOffset) + 0,
    };
  }

  // Word wrap driven by a measure callback (CanvasRenderingContext2D.measureText
  // in the browser, a deterministic stub in the tests). Long words are hard-broken
  // per code point so a URL or a long Turkish word can never overflow silently.
  function wrapText(value, maxWidth, measure) {
    const clean = (typeof value === 'string' ? value : '').replace(CONTROL, '').replace(/\s+/g, ' ').trim();
    if (!clean || !(maxWidth > 0) || typeof measure !== 'function') return [];
    const lines = [];
    const width = token => number(measure(token), 0);
    let line = '';
    const flush = () => { if (line) { lines.push(line); line = ''; } };
    for (const word of clean.split(' ')) {
      if (!word) continue;
      const candidate = line ? line + ' ' + word : word;
      if (width(candidate) <= maxWidth) { line = candidate; continue; }
      if (line) flush();
      if (width(word) <= maxWidth) { line = word; continue; }
      // Hard break: fill each line with as many code points as fit, leaving at
      // least one character per line so a single wide glyph cannot loop forever.
      let chunk = '';
      for (const ch of Array.from(word)) {
        if (chunk && width(chunk + ch) > maxWidth) { lines.push(chunk); chunk = ch; }
        else chunk += ch;
      }
      line = chunk;
    }
    flush();
    return lines;
  }

  // Reads the intrinsic size and real MIME from PNG/JPEG bytes before any decode,
  // so an oversized or non-image file is refused without allocating pixels.
  function parseImageHeader(input) {
    let bytes;
    if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    else if (Object.prototype.toString.call(input) === '[object ArrayBuffer]') bytes = new Uint8Array(input);
    else if (input && Object.prototype.toString.call(input.buffer) === '[object ArrayBuffer]') bytes = new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
    else return null;
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
      && bytes[8] === 0 && bytes[9] === 0 && bytes[10] === 0 && bytes[11] === 13
      && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16);
      const height = view.getUint32(20);
      if (!width || !height) return null;
      return { mime: 'image/png', width, height };
    }
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let i = 2;
    while (i + 4 <= bytes.length) {
      if (bytes[i++] !== 0xff) return null;
      while (i < bytes.length && bytes[i] === 0xff) i += 1;
      if (i + 2 > bytes.length) return null;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9) return null;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > bytes.length) return null;
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        const height = view.getUint16(i + 3);
        const width = view.getUint16(i + 5);
        if (!width || !height) return null;
        return { mime: 'image/jpeg', width, height };
      }
      i += length;
    }
    return null;
  }

  function validateSource(meta) {
    const m = meta || {};
    const size = number(m.size, 0);
    const width = number(m.width, 0);
    const height = number(m.height, 0);
    if (m.mime !== 'image/png' && m.mime !== 'image/jpeg') return 'type';
    if (size <= 0 || size > LIMITS.maxInputBytes) return 'size';
    if (!(width > 0) || !(height > 0) || width * height > LIMITS.maxInputPixels) return 'pixels';
    return '';
  }

  // safeSource is the shared media-URL gate for a source the designer did not
  // just get from its own picker (a stored design.source in the data island).
  // It re-uses assets/js/media-url.js, the same rule as the Go validator
  // (internal/config upload), so an edited option can never make the
  // administrator's browser request a foreign URL. Returns '' when the value
  // must be dropped (never fetched).
  function safeSource(media, raw) {
    if (!media || typeof media.upload !== 'function' || typeof raw !== 'string' || raw === '') return '';
    return media.upload(raw) || '';
  }

  function formatBytes(value) {
    const bytes = Math.max(0, number(value, 0));
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  // clampDesign mirrors studio.NormalizeScreenshotDesigns for the browser: every
  // visual number is clamped, every enumeration falls back to a shipped value,
  // and a local-file marker is preserved without inventing bytes.
  function clampDesign(raw, defaults) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const base = defaults && typeof defaults === 'object' ? defaults : {};
    const output = d.output && typeof d.output === 'object' ? d.output : {};
    const width = number(output.w, NaN);
    const height = number(output.h, NaN);
    const outputOk = validateOutput(width, height).ok;
    const fallbackOutput = base.output && validateOutput(number(base.output.w, 0), number(base.output.h, 0)).ok
      ? { w: number(base.output.w, 720), h: number(base.output.h, 1280) }
      : { w: 720, h: 1280 };
    const texts = Array.isArray(d.text) ? d.text : [];
    const outputText = texts.slice(0, LIMITS.texts).map(entry => text(entry && entry.text, LIMITS.textRunes)).filter(Boolean);
    const weight = number(d.weight, 0);
    return {
      id: text(d.id, 64),
      version: clamp(number(d.version, 1), 1, 1000),
      template: pick(d.template, TEMPLATES, pick(base.template, TEMPLATES, 'pure')),
      output: outputOk ? { w: width, h: height } : fallbackOutput,
      format: pick(d.format, FORMATS, pick(base.format, FORMATS, 'png')),
      quality: Math.min(1, Math.max(0.5, number(d.quality, number(base.quality, 0.92)))),
      background: hex(d.background) || hex(base.background) || '#184dab',
      gradient: hex(d.gradient) || '',
      radius: clamp(number(d.radius, number(base.radius, 24)), 0, LIMITS.maxRadius),
      shadow: clamp(number(d.shadow, number(base.shadow, 2)), 0, LIMITS.maxShadow),
      frame: typeof d.frame === 'boolean' ? d.frame : !!base.frame,
      // Framed templates default to cover: a letterboxed screenshot leaves
      // visible empty bands inside the rounded card/device frame.
      fit: pick(d.fit, FITS, pick(base.fit, FITS, 'fill')),
      scale: clamp(number(d.scale, number(base.scale, 100)) || 100, LIMITS.minScale, LIMITS.maxScale),
      x: clamp(number(d.x, 0), -LIMITS.maxOffset, LIMITS.maxOffset),
      y: clamp(number(d.y, 0), -LIMITS.maxOffset, LIMITS.maxOffset),
      font_size: clamp(number(d.font_size, number(base.font_size, 64)) || 64, LIMITS.minFontSize, LIMITS.maxFontSize),
      weight: WEIGHTS.includes(weight) ? weight : (weight > 0 ? (weight < 500 ? 400 : weight < 650 ? 600 : 700) : WEIGHTS.includes(number(base.weight, 700)) ? number(base.weight, 700) : 700),
      align: pick(d.align, ALIGNS, pick(base.align, ALIGNS, 'center')),
      text_color: hex(d.text_color) || hex(base.text_color) || '#ffffff',
      text_pos: pick(d.text_pos, TEXT_POSITIONS, pick(base.text_pos, TEXT_POSITIONS, 'bottom')),
      padding: clamp(number(d.padding, number(base.padding, 64)), 0, LIMITS.maxPadding),
      text: outputText.map(value => ({ text: value })),
      source: text(d.source, 512),
    };
  }

  function nextDesignId(list) {
    const used = new Set((Array.isArray(list) ? list : []).map(d => d && d.id).filter(Boolean));
    for (let n = 1; n < 10000; n += 1) {
      const id = 'design-' + n;
      if (!used.has(id)) return id;
    }
    return 'design-' + Date.now();
  }

  // Bounded undo/redo (at most 50 states, including the current one). A push of
  // an unchanged state is ignored, and a new edit after undo drops the redo tail.
  function createHistory(initial, limit) {
    const max = Math.max(2, Math.min(50, number(limit, 50)));
    let entries = [JSON.parse(JSON.stringify(initial))];
    let index = 0;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return {
      current: () => JSON.parse(JSON.stringify(entries[index])),
      size: () => entries.length,
      canUndo: () => index > 0,
      canRedo: () => index < entries.length - 1,
      push(next) {
        if (same(entries[index], next)) return false;
        entries = entries.slice(0, index + 1);
        entries.push(JSON.parse(JSON.stringify(next)));
        if (entries.length > max) entries = entries.slice(entries.length - max);
        index = entries.length - 1;
        return true;
      },
      undo() {
        if (index === 0) return null;
        index -= 1;
        return this.current();
      },
      redo() {
        if (index >= entries.length - 1) return null;
        index += 1;
        return this.current();
      },
    };
  }

  // Copies the shared style of one design onto the selected design ids (batch
  // "apply template and style"). Per-item source, text, output and position are
  // preserved: those are the parts the spec says stay per item.
  const SHARED_STYLE = ['template', 'background', 'gradient', 'radius', 'shadow', 'frame', 'fit', 'font_size', 'weight', 'align', 'text_color', 'text_pos', 'padding'];
  function applyStyle(designs, ids, style) {
    const selected = new Set(Array.isArray(ids) ? ids : []);
    const from = style && typeof style === 'object' ? style : {};
    return (Array.isArray(designs) ? designs : []).map(design => {
      if (!design || !selected.has(design.id)) return design;
      const next = Object.assign({}, design);
      for (const key of SHARED_STYLE) if (key in from) next[key] = from[key];
      return next;
    });
  }

  function displayWarning(count, limit) {
    return number(count, 0) > number(limit, LIMITS.displayTotal);
  }

  const api = {
    LIMITS, PRESETS, TEMPLATES, FORMATS, FITS, ALIGNS, TEXT_POSITIONS, WEIGHTS, SHARED_STYLE,
    ratioOk, validateOutput, preset, sameRatio, groupFor, fitRect, cropTransform, wrapText,
    parseImageHeader, validateSource, safeSource, formatBytes, clampDesign, nextDesignId,
    createHistory, applyStyle, displayWarning, text, hex, number, clamp,
  };
  root.PursaeScreenshotLayout = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
