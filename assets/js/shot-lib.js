// RC.5 phase 4 — pure rules for the Screenshots destination.
//
// This file has no DOM, no canvas and no network access on purpose: the capture
// workspace (assets/js/shot-capture.js), the gallery (assets/js/admin-screenshots
// .js) and the editor all import these rules, and every one of them is pinned by
// tests/shot-lib.test.mjs. Nothing here may throw on hostile input.
//
// Exposed as window.PursaeShotLib in the browser and module.exports in Node.
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- capture
  // Blueprint §6.1 capability ladder. The mode names are stable identifiers; the
  // visible labels are translated by the caller.
  var MODES = Object.freeze({
    ELEMENT: 'element', // 1. RestrictionTarget — exact element pixels
    REGION: 'region',   // 2. CropTarget — crop to the iframe's box
    TAB: 'tab',         // 3. plain tab/window capture, cropped by the iframe rect
    UNAVAILABLE: 'unavailable', // 4. no getDisplayMedia or not a secure context
  });

  // captureCapability picks the best available mode for this browser. Anything
  // malformed is treated as absent, never as supported: a mode we cannot prove
  // is never advertised.
  function captureCapability(env) {
    var e = env && typeof env === 'object' ? env : {};
    var secure = e.secure === true;
    var hasDisplay = typeof e.getDisplayMedia === 'function' || e.getDisplayMedia === true;
    if (!secure || !hasDisplay) {
      return { mode: MODES.UNAVAILABLE, reason: secure ? 'unsupported' : 'insecure' };
    }
    if (typeof e.RestrictionTarget === 'function' || e.RestrictionTarget === true) {
      return { mode: MODES.ELEMENT, reason: '' };
    }
    if (typeof e.CropTarget === 'function' || e.CropTarget === true) {
      return { mode: MODES.REGION, reason: '' };
    }
    return { mode: MODES.TAB, reason: '' };
  }

  // captureConstraints asks for the preset's exact CSS size multiplied by the
  // device pixel ratio. Chromium otherwise downscales to CSS pixels at DPR 2,
  // which silently halves the resolution of every captured screenshot.
  function captureConstraints(viewport, dpr) {
    var vp = viewport && typeof viewport === 'object' ? viewport : {};
    var width = Math.max(1, Math.round(Number(vp.width) || 0));
    var height = Math.max(1, Math.round(Number(vp.height) || 0));
    var ratio = Number(dpr) > 0 ? Number(dpr) : 1;
    return {
      video: {
        displaySurface: 'browser',
        width: { ideal: Math.round(width * ratio) },
        height: { ideal: Math.round(height * ratio) },
      },
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
      audio: false,
    };
  }

  // frameCrop is mode 3: the captured image covers the whole tab viewport, so
  // the iframe's CSS rect is multiplied by the real capture/viewport scale.
  // Returns null when the inputs cannot describe a usable crop.
  function frameCrop(frameRect, capture, viewport) {
    var f = frameRect && typeof frameRect === 'object' ? frameRect : {};
    var c = capture && typeof capture === 'object' ? capture : {};
    var v = viewport && typeof viewport === 'object' ? viewport : {};
    var cw = Number(c.width) || 0;
    var ch = Number(c.height) || 0;
    var vw = Number(v.width) || 0;
    var vh = Number(v.height) || 0;
    if (!(cw > 0) || !(ch > 0) || !(vw > 0) || !(vh > 0)) return null;
    var scaleX = cw / vw;
    var scaleY = ch / vh;
    var x = Math.round((Number(f.x) || 0) * scaleX);
    var y = Math.round((Number(f.y) || 0) * scaleY);
    var w = Math.round((Number(f.width) || 0) * scaleX);
    var h = Math.round((Number(f.height) || 0) * scaleY);
    return clampRegion({ x: x, y: y, w: w, h: h }, { width: cw, height: ch }, 1);
  }

  // ----------------------------------------------------------- region model
  var MIN_REGION = 16;

  function integer(value, fallback) {
    var n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? Math.round(n) : fallback;
  }

  function boundsOf(bounds, fallbackWidth, fallbackHeight) {
    var b = bounds && typeof bounds === 'object' ? bounds : {};
    var width = Math.max(1, integer(b.width, fallbackWidth || 1));
    var height = Math.max(1, integer(b.height, fallbackHeight || 1));
    return { width: width, height: height };
  }

  // clampRegion keeps a rectangle inside the image and at least `min` px wide and
  // tall. It always returns whole pixels, so the exported crop can never be
  // half a pixel off (or read out of bounds by one row).
  function clampRegion(region, bounds, min) {
    var b = boundsOf(bounds);
    var floor = Math.max(1, integer(min, MIN_REGION));
    var limitW = Math.max(1, Math.min(b.width, b.width));
    var limitH = Math.max(1, Math.min(b.height, b.height));
    var w = Math.min(limitW, Math.max(1, integer(region && region.w, limitW)));
    var h = Math.min(limitH, Math.max(1, integer(region && region.h, limitH)));
    w = Math.min(Math.max(floor, w), limitW);
    h = Math.min(Math.max(floor, h), limitH);
    var x = Math.min(Math.max(0, integer(region && region.x, 0)), limitW - w);
    var y = Math.min(Math.max(0, integer(region && region.y, 0)), limitH - h);
    return { x: x, y: y, w: w, h: h };
  }

  // fromDrag turns two pointer positions into a normalised rectangle.
  function fromDrag(start, end) {
    var a = start && typeof start === 'object' ? start : {};
    var b = end && typeof end === 'object' ? end : {};
    var ax = Number(a.x) || 0;
    var ay = Number(a.y) || 0;
    var bx = Number(b.x) || 0;
    var by = Number(b.y) || 0;
    return {
      x: Math.round(Math.min(ax, bx)),
      y: Math.round(Math.min(ay, by)),
      w: Math.round(Math.abs(bx - ax)),
      h: Math.round(Math.abs(by - ay)),
    };
  }

  function moveRegion(region, dx, dy, bounds) {
    var r = region && typeof region === 'object' ? region : {};
    var next = { x: integer(r.x, 0) + integer(dx, 0), y: integer(r.y, 0) + integer(dy, 0), w: integer(r.w, 1), h: integer(r.h, 1) };
    var b = boundsOf(bounds);
    next.x = Math.min(Math.max(0, next.x), Math.max(0, b.width - Math.min(next.w, b.width)));
    next.y = Math.min(Math.max(0, next.y), Math.max(0, b.height - Math.min(next.h, b.height)));
    return next;
  }

  // resizeRegion grows/shrinks the rectangle from its centre (keyboard resize)
  // and keeps it inside the image.
  function resizeRegion(region, dw, dh, bounds, min) {
    var r = region && typeof region === 'object' ? region : {};
    var b = boundsOf(bounds);
    var floor = Math.max(1, integer(min, MIN_REGION));
    var x = integer(r.x, 0);
    var y = integer(r.y, 0);
    var w = Math.max(floor, integer(r.w, floor) + integer(dw, 0));
    var h = Math.max(floor, integer(r.h, floor) + integer(dh, 0));
    w = Math.min(w, b.width);
    h = Math.min(h, b.height);
    x = Math.min(Math.max(0, x), b.width - w);
    y = Math.min(Math.max(0, y), b.height - h);
    return { x: x, y: y, w: w, h: h };
  }

  // keyRegion is the whole keyboard rule of the review panel: arrows move,
  // Shift+arrows resize. `step` lets the caller use 1 px with a modifier.
  function keyRegion(region, key, shift, bounds, step) {
    var size = Math.max(1, integer(step, 1));
    switch (key) {
      case 'ArrowLeft': return shift ? resizeRegion(region, -size, 0, bounds) : moveRegion(region, -size, 0, bounds);
      case 'ArrowRight': return shift ? resizeRegion(region, size, 0, bounds) : moveRegion(region, size, 0, bounds);
      case 'ArrowUp': return shift ? resizeRegion(region, 0, -size, bounds) : moveRegion(region, 0, -size, bounds);
      case 'ArrowDown': return shift ? resizeRegion(region, 0, size, bounds) : moveRegion(region, 0, size, bounds);
      default: return null;
    }
  }

  // toCSS converts a captured-pixel rectangle to CSS pixels. Every web.dev rule
  // is about the CSS size the install window shows, so validation and crop
  // suggestions work in CSS pixels while the capture keeps native resolution.
  function toCSS(region, dpr) {
    var ratio = Number(dpr) > 0 ? Number(dpr) : 1;
    var r = region && typeof region === 'object' ? region : {};
    return {
      x: Math.round((Number(r.x) || 0) / ratio),
      y: Math.round((Number(r.y) || 0) / ratio),
      w: Math.max(1, Math.round((Number(r.w) || 1) / ratio)),
      h: Math.max(1, Math.round((Number(r.h) || 1) / ratio)),
    };
  }

  // ------------------------------------------------------------- stream guard
  // Every capture path ends here. A MediaStream keeps the screen-sharing
  // indicator alive until its tracks are stopped, so the guard owns them: it is
  // told about every stream the moment it exists and stops all tracks on
  // success, cancel, error and page unload. Stopping twice is harmless.
  function createStreamGuard() {
    var streams = [];
    function tracksOf(stream) {
      if (!stream || typeof stream.getTracks !== 'function') return [];
      try { return stream.getTracks() || []; } catch (error) { return []; }
    }
    return {
      add(stream) {
        if (stream && streams.indexOf(stream) < 0) streams.push(stream);
        return stream;
      },
      stop(stream) {
        var stopped = 0;
        tracksOf(stream).forEach(function (track) {
          try {
            if (!track || track.readyState === 'ended') return;
            track.stop();
            stopped += 1;
          } catch (error) { /* an already-ended track is fine */ }
        });
        var index = streams.indexOf(stream);
        if (index >= 0) streams.splice(index, 1);
        return stopped;
      },
      stopAll() {
        var total = 0;
        streams.slice().forEach(function (stream) { total += this.stop(stream); }, this);
        streams = [];
        return total;
      },
      open() { return streams.length; },
    };
  }

  // ------------------------------------------------------------------ rules
  var LIMITS = Object.freeze({ minSide: 320, maxSide: 3840, maxRatio: 2.3, displayTotal: 8, mobile: 5, desktop: 8 });

  function ratioOk(width, height) {
    return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
      && width * 10 <= height * 23 && height * 10 <= width * 23;
  }

  // validate is the web.dev rule set already enforced server-side. It returns a
  // stable code; the caller renders it in plain words.
  function validate(width, height) {
    var w = integer(width, 0);
    var h = integer(height, 0);
    if (!(w > 0) || !(h > 0)) return { ok: false, code: 'empty' };
    if (w < LIMITS.minSide || h < LIMITS.minSide) return { ok: false, code: 'min' };
    if (w > LIMITS.maxSide || h > LIMITS.maxSide) return { ok: false, code: 'max' };
    if (!ratioOk(w, h)) return { ok: false, code: 'ratio' };
    return { ok: true, code: '' };
  }

  // suggestCrop proposes the closest rectangle that PASSES the rules, keeping
  // the requested size where it already does. The caller shows it as a
  // one-click fix, never applies it silently.
  function suggestCrop(width, height) {
    var w = Math.max(1, integer(width, 0));
    var h = Math.max(1, integer(height, 0));
    if (validate(w, h).ok) return { ok: true, changed: false, w: w, h: h };
    var outW = w;
    var outH = h;
    // Ratio first: cropping the longer side loses the least content.
    if (outW > outH * LIMITS.maxRatio) outW = Math.round(outH * LIMITS.maxRatio);
    if (outH > outW * LIMITS.maxRatio) outH = Math.round(outW * LIMITS.maxRatio);
    // Then the minimum side: grow the shorter side, never above the longer one.
    if (outW < LIMITS.minSide) outW = LIMITS.minSide;
    if (outH < LIMITS.minSide) outH = LIMITS.minSide;
    if (outW > outH * LIMITS.maxRatio) outW = Math.round(outH * LIMITS.maxRatio);
    if (outH > outW * LIMITS.maxRatio) outH = Math.round(outW * LIMITS.maxRatio);
    // The maximum side: only an image far outside the range reaches this.
    if (outW > LIMITS.maxSide) outW = LIMITS.maxSide;
    if (outH > LIMITS.maxSide) outH = LIMITS.maxSide;
    if (outW > outH * LIMITS.maxRatio) outW = Math.round(outH * LIMITS.maxRatio);
    if (outH > outW * LIMITS.maxRatio) outH = Math.round(outW * LIMITS.maxRatio);
    return { ok: validate(outW, outH).ok, changed: outW !== w || outH !== h, w: outW, h: outH };
  }

  // ------------------------------------------------------------- gallery list
  // The manifest order is the list order, so a reorder is a plain array move and
  // the server re-validates the same shapes it always stored.
  function move(list, from, to) {
    var items = Array.isArray(list) ? list.slice() : [];
    if (!items.length) return items;
    var a = integer(from, -1);
    var b = integer(to, -1);
    if (a < 0 || a >= items.length || b < 0 || b >= items.length || a === b) return items;
    var moved = items.splice(a, 1)[0];
    items.splice(b, 0, moved);
    return items;
  }

  function removeAt(list, index) {
    var items = Array.isArray(list) ? list.slice() : [];
    var i = integer(index, -1);
    if (i < 0 || i >= items.length) return items;
    items.splice(i, 1);
    return items;
  }

  function insertAt(list, index, item) {
    var items = Array.isArray(list) ? list.slice() : [];
    var i = Math.min(Math.max(0, integer(index, items.length)), items.length);
    items.splice(i, 0, item);
    return items;
  }

  // slotNames is the rc.4 form contract: `<group>_<n>_src|w|h|label`. Reordering
  // and removing rewrite the names so the existing server parser sees the new
  // order without any new field.
  function slotNames(group, count) {
    var prefix = group === 'desktop' ? 'desktop' : 'mobile';
    var names = [];
    for (var i = 1; i <= Math.max(0, integer(count, 0)); i += 1) {
      names.push({
        src: prefix + '_' + i + '_src',
        width: prefix + '_' + i + '_w',
        height: prefix + '_' + i + '_h',
        label: prefix + '_' + i + '_label',
      });
    }
    return names;
  }

  function displayCount(mobile, desktop) {
    return Math.max(0, integer(mobile, 0)) + Math.max(0, integer(desktop, 0));
  }

  function displayWarning(mobile, desktop) {
    return displayCount(mobile, desktop) > LIMITS.displayTotal;
  }

  // ------------------------------------------------------- step machine
  // "Use in my app" is export -> upload -> add. One progress line reports each
  // step, and Retry resumes at the step that failed: the earlier steps are not
  // repeated (an upload is never duplicated by a retry).
  function createSteps(names) {
    var list = (Array.isArray(names) ? names : []).map(function (name) {
      return typeof name === 'string' ? name : String(name && name.key || '');
    }).filter(Boolean);
    return list.map(function (name) {
      return { name: name, status: 'pending', error: '', detail: '' };
    });
  }

  // runSteps executes the handlers in order. `handlers[name]` may return a
  // value (kept in results) or throw. `state.statuses` is mutated in place and
  // returned, with `failedAt` naming the first failure. `resume` skips steps
  // that already succeeded.
  async function runSteps(steps, handlers, options) {
    var list = Array.isArray(steps) ? steps : [];
    var run = handlers && typeof handlers === 'object' ? handlers : {};
    var o = options && typeof options === 'object' ? options : {};
    var results = o.results && typeof o.results === 'object' ? o.results : {};
    var failedAt = -1;
    var resumedFrom = -1;
    for (var i = 0; i < list.length; i += 1) {
      var step = list[i];
      if (!step || typeof step !== 'object') continue;
      if (resumedFrom < 0 && step.status === 'done') continue;
      if (resumedFrom < 0) resumedFrom = i;
      step.status = 'running';
      step.error = '';
      if (o.onStep) o.onStep(step, i, list);
      try {
        var handler = run[step.name];
        if (typeof handler !== 'function') throw Error('missing:' + step.name);
        var value = await handler(step, i, results);
        results[step.name] = value;
        step.status = 'done';
        step.detail = value && typeof value === 'object' && typeof value.detail === 'string' ? value.detail : '';
      } catch (error) {
        step.status = 'failed';
        step.error = String(error && error.message ? error.message : error);
        failedAt = i;
        break;
      }
    }
    return { steps: list, results: results, failedAt: failedAt, resumedFrom: resumedFrom < 0 ? 0 : resumedFrom };
  }

  function failedIndex(steps) {
    var list = Array.isArray(steps) ? steps : [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].status === 'failed') return i;
    }
    return -1;
  }

  function allDone(steps) {
    var list = Array.isArray(steps) ? steps : [];
    return list.length > 0 && list.every(function (step) { return step && step.status === 'done'; });
  }

  var api = {
    MODES: MODES,
    LIMITS: LIMITS,
    MIN_REGION: MIN_REGION,
    captureCapability: captureCapability,
    captureConstraints: captureConstraints,
    frameCrop: frameCrop,
    clampRegion: clampRegion,
    fromDrag: fromDrag,
    moveRegion: moveRegion,
    resizeRegion: resizeRegion,
    keyRegion: keyRegion,
    toCSS: toCSS,
    ratioOk: ratioOk,
    validate: validate,
    suggestCrop: suggestCrop,
    move: move,
    removeAt: removeAt,
    insertAt: insertAt,
    slotNames: slotNames,
    displayCount: displayCount,
    displayWarning: displayWarning,
    createSteps: createSteps,
    runSteps: runSteps,
    failedIndex: failedIndex,
    allDone: allDone,
    createStreamGuard: createStreamGuard,
  };
  root.PursaeShotLib = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
