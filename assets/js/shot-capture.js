// RC.5 phase 4 — the capture workspace (blueprint §6.1).
//
// The administrator frames their own page in a credentialless iframe at the
// exact preset CSS size, presses Capture, and the browser's own share prompt
// decides what is captured. We then take ONE frame, stop every track
// immediately, and show a review panel where the picture can be cropped before a
// deliberate "Add to … screenshots" click uploads it.
//
// Hard rules this file keeps (docs/studio/rc5-ux-blueprint.md §6.1):
//   * no server-side URL fetch, no screenshot service, no DOM-to-canvas claim;
//   * capture is never silent: real user activation, the browser's own prompt;
//   * tracks are stopped on success, cancel, error and page unload;
//   * nothing is uploaded before the explicit Add click;
//   * the capability ladder is feature-detected and named in the UI.
//
// Exposed as window.PursaeShotCapture (also used by the browser harness).
(function (root) {
  'use strict';

  var host = document.querySelector('#pwa-capture');
  var lib = root.PursaeShotLib;
  var previewLib = root.PursaePreviewLib;
  if (!host || !lib || !previewLib) return;

  var screen = document.querySelector('#pwa-admin-screen');
  var designer = document.querySelector('#pwa-shot-designer');
  var payload = {};
  try { payload = JSON.parse((designer && designer.dataset.pwaShots) || '{}'); } catch { payload = {}; }
  if (!payload.strings) return;

  var tr = designer && designer.dataset.pwaLang === 'tr';
  var S = function (key) {
    var value = payload.strings && payload.strings[key];
    return typeof value === 'string' ? value : key;
  };
  var t = function (en, turkish) { return tr ? turkish : en; };
  var mediaLayout = root.pursaeMediaURL && root.pursaeMediaURL.create({
    home: screen && screen.dataset.pwaHome,
    uploads: screen && screen.dataset.pwaUploads,
    rest: screen && screen.dataset.pwaRest,
  });
  var uploader = root.PursaeShotMedia && root.PursaeShotMedia.create({ media: mediaLayout, strings: payload.strings || {} });

  var $ = function (selector) { return host.querySelector(selector); };
  var frame = $('[data-pwa-capture-frame]');
  var frameBox = $('[data-pwa-capture-frame-box]');
  var stage = $('[data-pwa-capture-stage]');
  var scaleNote = $('[data-pwa-capture-scale]');
  var modeNote = $('[data-pwa-capture-mode]');
  var status = $('[data-pwa-capture-status]');
  var urlInput = $('[data-pwa-capture-url]');
  var pageList = $('[data-pwa-capture-pages]');
  var startButton = $('[data-pwa-capture-start]');
  var review = $('[data-pwa-review]');
  var wrap = $('[data-pwa-review-wrap]');
  var reviewCanvas = $('[data-pwa-review-canvas]');
  var regionBox = $('[data-pwa-review-region]');
  var reviewMeta = $('[data-pwa-review-meta]');
  var reviewProblem = $('[data-pwa-review-problem]');
  var reviewStatus = $('[data-pwa-review-status]');
  var labelInput = $('[data-pwa-capture-label]');
  var addButton = $('[data-pwa-review-add]');
  var fallbackTools = $('[data-pwa-review-fallback]');
  var numbers = {};
  host.querySelectorAll('[data-pwa-review-number]').forEach(function (input) {
    numbers[input.dataset.pwaReviewNumber] = input;
  });

  var viewports = [
    { key: 'mobile-390', width: 390, height: 844, group: 'mobile', label: '390×844' },
    { key: 'mobile-360', width: 360, height: 800, group: 'mobile', label: '360×800' },
    { key: 'tablet-768', width: 768, height: 1024, group: 'desktop', label: '768×1024' },
    { key: 'desktop-1440', width: 1440, height: 900, group: 'desktop', label: '1440×900' },
    { key: 'desktop-1280', width: 1280, height: 720, group: 'desktop', label: '1280×720' },
  ];

  var home = host.dataset.pwaHome || location.origin;
  var state = {
    viewport: viewports[0],
    view: 'visitor',
    target: 'mobile',
    url: home,
    mode: lib.MODES.UNAVAILABLE,
    capability: null,
    capture: null,
    bitmap: null,
    factor: 1,
    region: null,
    cropped: null,
    uploading: false,
    lastTrackState: '',
    lastAdd: '',
    open: false,
  };
  var guard = lib.createStreamGuard();
  var dragging = null;

  // ------------------------------------------------------------ capability
  function detect() {
    state.capability = lib.captureCapability({
      secure: root.isSecureContext === true,
      getDisplayMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia),
      RestrictionTarget: typeof root.RestrictionTarget !== 'undefined' ? root.RestrictionTarget : undefined,
      CropTarget: typeof root.CropTarget !== 'undefined' ? root.CropTarget : undefined,
    });
    state.mode = state.capability.mode;
    var labels = {
      element: S('capture_mode_element'),
      region: S('capture_mode_region'),
      tab: S('capture_mode_tab'),
      unavailable: S('capture_mode_unavailable'),
    };
    if (modeNote) {
      modeNote.textContent = labels[state.mode] || labels.unavailable;
      modeNote.dataset.pwaCaptureModeLabel = state.mode;
    }
    whenReady();
  }

  function whenReady() {
    var unavailable = state.mode === lib.MODES.UNAVAILABLE;
    if (startButton) {
      startButton.textContent = unavailable ? S('capture_mode_unavailable') : t('Capture', 'Görüntü al');
      startButton.classList.toggle('pwa-capture-unavailable', unavailable);
      startButton.setAttribute('aria-disabled', String(unavailable));
    }
    if (fallbackTools) fallbackTools.hidden = !unavailable;
    if (unavailable) {
      var hint = t('Upload or paste a screenshot taken at {w} × {h} px.',
        'En az {w} × {h} piksel boyutunda bir ekran görüntüsü yükleyin veya yapıştırın.');
      say(hint.replace('{w}', String(state.viewport.width)).replace('{h}', String(state.viewport.height)));
    } else if (!state.capture) {
      say(S('capture_idle'));
    }
  }

  function say(text, error) {
    if (!status) return;
    status.textContent = text || '';
    status.classList.toggle('pwa-media-error', !!error);
  }

  // ---------------------------------------------------------------- iframe
  function buildFrame() {
    if (!frameBox) return;
    var next = document.createElement('iframe');
    next.setAttribute('data-pwa-capture-frame', '');
    next.setAttribute('title', t('Page you are capturing', 'Görüntüsünü aldığınız sayfa'));
    // Visitor view is the default and the safe one: a credentialless frame loads
    // the page as an anonymous visitor (no cookies, no admin bar). Signed-in view
    // drops the attribute and badges it.
    if (state.view === 'visitor') next.setAttribute('credentialless', '');
    next.style.isolation = 'isolate';
    next.style.transformStyle = 'flat';
    next.addEventListener('load', onFrameLoad);
    next.src = state.url;
    if (frame) frame.replaceWith(next);
    else frameBox.append(next);
    frame = next;
    fit();
  }

  function onFrameLoad() {
    if (!frame) return;
    var href = '';
    try { href = frame.contentWindow.location.href; } catch { href = ''; }
    var checked = href ? previewLib.sameOriginURL(href, home) : { ok: false };
    if (!checked.ok) {
      say(S('capture_offsite'), true);
      state.url = state.url || home;
      frame.src = state.url;
      return;
    }
    if (state.view === 'signed-in') {
      // The signed-in view keeps the admin chrome out of the picture and says so.
      try {
        var doc = frame.contentDocument;
        if (doc && !doc.getElementById('pwa-capture-signedin')) {
          var style = doc.createElement('style');
          style.id = 'pwa-capture-signedin';
          style.textContent = '#wpadminbar,#adminmenumain{display:none!important}'
            + 'html{margin-block-start:0!important}body.admin-bar{margin-block-start:0!important;padding-block-start:0!important}';
          (doc.head || doc.documentElement).append(style);
        }
      } catch { /* the frame may already be gone */ }
    }
    fit();
  }

  function fit() {
    var vp = state.viewport;
    if (frame) {
      frame.style.width = vp.width + 'px';
      frame.style.height = vp.height + 'px';
    }
    if (!stage || !frameBox) return;
    var box = stage.getBoundingClientRect();
    var scale = previewLib.scaleToFit(vp.width, vp.height, Math.max(box.width - 32, 160), Math.max(box.height - 56, 160));
    frameBox.style.width = Math.round(vp.width * scale) + 'px';
    frameBox.style.height = Math.round(vp.height * scale) + 'px';
    if (frame) frame.style.transform = 'scale(' + scale + ')';
    if (scaleNote) {
      scaleNote.textContent = S('capture_shown_at').replace('{n}', String(Math.round(scale * 100)));
    }
    stage.dataset.captureViewport = vp.key;
    stage.dataset.captureScale = scale.toFixed(4);
  }

  // ------------------------------------------------------------ review view
  function drawReview() {
    if (!state.bitmap || !reviewCanvas) return;
    // The review column is the stable measurement: the wrap sizes itself to the
    // canvas, so measuring it before the first draw would collapse the picture.
    var column = wrap.parentElement || wrap;
    // Use the width the review column actually has (E3): at 1440 the frozen
    // frame is drawn at a useful size instead of a small picture in a wide card.
    var maxW = Math.max(160, Math.min((column.clientWidth || 640) - 32, window.innerWidth * 0.55));
    var maxH = Math.max(160, Math.min(window.innerHeight * 0.7, 720));
    var scale = Math.min(maxW / state.bitmap.width, maxH / state.bitmap.height, 1);
    reviewCanvas.width = Math.max(1, Math.round(state.bitmap.width * scale));
    reviewCanvas.height = Math.max(1, Math.round(state.bitmap.height * scale));
    var ctx = reviewCanvas.getContext('2d');
    ctx.clearRect(0, 0, reviewCanvas.width, reviewCanvas.height);
    ctx.drawImage(state.bitmap, 0, 0, reviewCanvas.width, reviewCanvas.height);
    paintRegion();
  }

  function paintRegion() {
    if (!state.bitmap || !reviewCanvas) return;
    var region = state.region;
    var whole = !region || (region.x === 0 && region.y === 0 && region.w === state.bitmap.width && region.h === state.bitmap.height);
    if (regionBox) {
      regionBox.hidden = whole;
      if (!whole) {
        regionBox.style.left = (region.x / state.bitmap.width) * 100 + '%';
        regionBox.style.top = (region.y / state.bitmap.height) * 100 + '%';
        regionBox.style.width = (region.w / state.bitmap.width) * 100 + '%';
        regionBox.style.height = (region.h / state.bitmap.height) * 100 + '%';
      }
    }
    syncNumbers();
    paintMeta();
  }

  function syncNumbers() {
    var region = state.region || wholeRegion();
    for (var key of ['x', 'y', 'w', 'h']) {
      if (numbers[key] && document.activeElement !== numbers[key]) numbers[key].value = String(Math.round(region[key]));
    }
  }

  function wholeRegion() {
    return state.bitmap ? { x: 0, y: 0, w: state.bitmap.width, h: state.bitmap.height } : { x: 0, y: 0, w: 1, h: 1 };
  }

  function cssRegion(region) {
    var r = region || state.region || wholeRegion();
    return lib.toCSS(r, state.factor);
  }

  function paintMeta() {
    var region = state.region;
    var css = cssRegion(region);
    if (reviewMeta) {
      reviewMeta.textContent = (region
        ? S('capture_area_value').replace('{w}', String(region.w)).replace('{h}', String(region.h)).replace('{x}', String(region.x)).replace('{y}', String(region.y))
        : S('capture_area_none'))
        + ' · ' + S('capture_area_css').replace('{w}', String(css.w)).replace('{h}', String(css.h))
        + (state.capture ? ' · ' + state.capture.width + ' × ' + state.capture.height : '');
    }
    var check = lib.validate(css.w, css.h);
    if (!check.ok) {
      var suggestion = lib.suggestCrop(css.w, css.h);
      var text = problemText(check.code, css);
      if (suggestion.ok && suggestion.changed) {
        text += ' ' + S('capture_ratio_hint').replace('{w}', String(suggestion.w)).replace('{h}', String(suggestion.h));
      }
      if (reviewProblem) {
        reviewProblem.hidden = false;
        reviewProblem.textContent = text;
        reviewProblem.dataset.suggestion = suggestion.ok && suggestion.changed ? suggestion.w + 'x' + suggestion.h : '';
      }
      var apply = host.querySelector('[data-pwa-review-suggestion]');
      if (apply) apply.hidden = !(suggestion.ok && suggestion.changed);
    } else {
      if (reviewProblem) {
        reviewProblem.hidden = true;
        reviewProblem.textContent = '';
        reviewProblem.removeAttribute('data-suggestion');
      }
      var hideSuggestion = host.querySelector('[data-pwa-review-suggestion]');
      if (hideSuggestion) hideSuggestion.hidden = true;
    }
    if (addButton) {
      addButton.textContent = S('capture_add').replace('{group}', state.target === 'desktop' ? S('capture_target_desktop') : S('capture_target_mobile'));
      addButton.disabled = state.uploading || !check.ok;
    }
  }

  function problemText(code, css) {
    if (code === 'min') return t('Too small for browsers: each side needs at least 320 px on screen (this area is {w} × {h}).', 'Tarayıcılar için çok küçük: ekranda her kenar en az 320 piksel olmalı (bu alan {w} × {h}).').replace('{w}', String(css.w)).replace('{h}', String(css.h));
    if (code === 'max') return t('Too large for browsers: each side may be at most 3840 px (this area is {w} × {h}).', 'Tarayıcılar için çok büyük: her kenar en fazla 3840 piksel olabilir (bu alan {w} × {h}).').replace('{w}', String(css.w)).replace('{h}', String(css.h));
    return t('Too stretched for browsers: the longer side may be at most 2.3 times the shorter side.', 'Tarayıcılar için çok uzun: uzun kenar kısa kenarın en fazla 2,3 katı olabilir.');
  }

  // --------------------------------------------------------------- capture
  // pinForCapture puts the framed page at its exact preset size in the document
  // origin, un-scaled, and returns a function that restores the fitted preview.
  function pinForCapture() {
    if (!frame) return null;
    const saved = {
      transform: frame.style.transform,
      position: frame.style.position,
      inset: frame.style.inset,
      zIndex: frame.style.zIndex,
      width: frame.style.width,
      height: frame.style.height,
    };
    frame.style.transform = 'none';
    frame.style.position = 'fixed';
    frame.style.inset = '0 auto auto 0';
    frame.style.zIndex = '2147483646';
    frame.style.width = state.viewport.width + 'px';
    frame.style.height = state.viewport.height + 'px';
    // The frame stays VISIBLE on purpose: a hidden (or hidden-ancestor) element
    // produces no capture frames at all, so the page must really be rendered.
    return function restore() {
      frame.style.transform = saved.transform;
      frame.style.position = saved.position;
      frame.style.inset = saved.inset;
      frame.style.zIndex = saved.zIndex;
      frame.style.width = saved.width;
      frame.style.height = saved.height;
      fit();
    };
  }

  function trackOf(stream) {
    try { return stream.getVideoTracks()[0]; } catch { return null; }
  }

  async function capture() {
    if (state.mode === lib.MODES.UNAVAILABLE) {
      whenReady();
      return { ok: false, reason: state.capability.reason };
    }
    if (state.capture) return { ok: true, reused: true };
    if (root.PursaeShots && root.PursaeShots.closeMenus) root.PursaeShots.closeMenus();
    say(S('capture_starting'));
    var stream = null;
    var restore = null;
    try {
      var vp = state.viewport;
      var dpr = window.devicePixelRatio || 1;
      // Capture is always at 100 %: the framed page is un-scaled and pinned to
      // the top-left of the window for the seconds the capture takes, so the
      // browser records exact CSS pixels (x DPR) and not the fitted preview.
      restore = pinForCapture();
      stream = await navigator.mediaDevices.getDisplayMedia(lib.captureConstraints({ width: vp.width, height: vp.height }, dpr));
      guard.add(stream);
      var track = trackOf(stream);
      if (!track) throw Error('notrack');
      var restricted = false;
      if (state.mode === lib.MODES.ELEMENT && typeof root.RestrictionTarget === 'function' && frame) {
        try {
          await track.restrictTo(await root.RestrictionTarget.fromElement(frame));
          restricted = true;
        } catch (error) { restricted = false; }
      } else if (state.mode === lib.MODES.REGION && typeof root.CropTarget === 'function' && frame) {
        try {
          await track.cropTo(await root.CropTarget.fromElement(frame));
          restricted = true;
        } catch (error) { restricted = false; }
      }
      // One frame from the stream. The element stays detached exactly like the
      // verified spike: Chromium decodes a MediaStream in a detached <video>, and
      // an inset/z-indexed element can be throttled by the host page's rendering.
      var video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      var canvas = document.createElement('canvas');
      try {
        await Promise.race([
          video.play(),
          new Promise(function (_, reject) { setTimeout(function () { reject(Error('play-timeout')); }, 8000); }),
        ]);
        if (!video.videoWidth) {
          await new Promise(function (resolve) {
            video.addEventListener('loadeddata', resolve, { once: true });
            setTimeout(resolve, 2000);
          });
        }
        await new Promise(function (resolve) { requestAnimationFrame(function () { setTimeout(resolve, 150); }); });
        if (!video.videoWidth || !video.videoHeight) throw Error('noframe');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
      } finally {
        video.pause();
        video.srcObject = null;
      }
      var bitmap = await createImageBitmap(canvas);
      state.bitmap = bitmap;
      state.capture = {
        width: canvas.width,
        height: canvas.height,
        // What we asked for (CSS size x DPR) and what the browser really
        // delivered are reported separately: Chromium's Element Capture hands
        // back CSS pixels regardless of DPR, and pretending otherwise would be a
        // resolution claim the bytes do not support.
        requested: { width: Math.round(vp.width * dpr), height: Math.round(vp.height * dpr) },
        dpr: dpr,
        settings: typeof track.getSettings === 'function' ? track.getSettings() : {},
        restricted: restricted,
        mode: state.mode,
      };
      // Native pixels per preset CSS px: DPR at best, but the browser may have
      // handed us a smaller stream. The rules are about CSS size, so the factor
      // that really applies is measured, never assumed.
      if (restricted) {
        state.factor = Math.max(0.1, bitmap.width / state.viewport.width);
        state.region = null;
      } else {
        var rect = frame ? frame.getBoundingClientRect() : null;
        state.factor = Math.max(0.1, bitmap.width / Math.max(1, window.innerWidth));
        var crop = rect ? lib.frameCrop(
          { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          { width: bitmap.width, height: bitmap.height },
          { width: window.innerWidth, height: window.innerHeight }
        ) : null;
        state.region = crop && crop.w > 0 && crop.h > 0 ? crop : null;
      }
      state.lastTrackState = track.readyState;
      state.lastAdd = '';
      if (reviewStatus) reviewStatus.textContent = '';
      review.hidden = false;
      stage.hidden = true;
      say(S('capture_review'));
      drawReview();
      return { ok: true, width: bitmap.width, height: bitmap.height, restricted: restricted, mode: state.mode };
    } catch (error) {
      var name = error && error.name ? error.name : '';
      state.lastError = name + ':' + String(error && error.message ? error.message : error);
      var denied = name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError';
      say(denied ? S('capture_denied') : S('capture_failed'), true);
      return { ok: false, reason: denied ? 'denied' : 'failed', error: name };
    } finally {
      // ONE frame was taken above; the source is never needed again.
      if (stream) guard.stop(stream);
      if (typeof restore === 'function') restore();
    }
  }

  // Track state after capture is reported to the harness from the guard itself:
  // a stopped track reports readyState "ended" even though the local variable is
  // gone, so remember the last one.
  var lastStopped = '';
  function rememberTrack(stream) {
    var track = trackOf(stream);
    if (track) lastStopped = track.readyState;
  }
  var originalStop = guard.stop.bind(guard);
  guard.stop = function (stream) {
    var result = originalStop(stream);
    rememberTrack(stream);
    return result;
  };

  // ----------------------------------------------------------- region tool
  function pointToNative(event) {
    var rect = reviewCanvas.getBoundingClientRect();
    var x = (event.clientX - rect.left) / Math.max(1, rect.width) * state.bitmap.width;
    var y = (event.clientY - rect.top) / Math.max(1, rect.height) * state.bitmap.height;
    return { x: Math.max(0, Math.min(state.bitmap.width, x)), y: Math.max(0, Math.min(state.bitmap.height, y)) };
  }

  wrap?.addEventListener('pointerdown', function (event) {
    if (!state.bitmap || event.button !== 0) return;
    var point = pointToNative(event);
    dragging = { start: point };
    state.region = lib.clampRegion({ x: point.x, y: point.y, w: 1, h: 1 }, state.bitmap, 1);
    paintRegion();
    wrap.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });
  wrap?.addEventListener('pointermove', function (event) {
    if (!dragging || !state.bitmap) return;
    var point = pointToNative(event);
    state.region = lib.clampRegion(lib.fromDrag(dragging.start, point), state.bitmap, 1);
    paintRegion();
  });
  wrap?.addEventListener('pointerup', function () {
    if (!dragging) return;
    dragging = null;
    if (state.region && (state.region.w < lib.MIN_REGION || state.region.h < lib.MIN_REGION)) {
      state.region = lib.clampRegion(state.region, state.bitmap, lib.MIN_REGION);
    }
    if (state.region && state.region.w >= state.bitmap.width && state.region.h >= state.bitmap.height) state.region = null;
    paintRegion();
    reviewCanvas?.focus();
  });

  reviewCanvas?.addEventListener('keydown', function (event) {
    if (!state.bitmap) return;
    var region = state.region || wholeRegion();
    var step = event.ctrlKey || event.metaKey ? 10 : 1;
    var next = lib.keyRegion(region, event.key, event.shiftKey, state.bitmap, step);
    if (!next) return;
    event.preventDefault();
    state.region = next;
    paintRegion();
  });

  for (var key of Object.keys(numbers)) {
    numbers[key].addEventListener('input', function () {
      if (!state.bitmap) return;
      var region = state.region || wholeRegion();
      var next = { x: region.x, y: region.y, w: region.w, h: region.h };
      for (var field of ['x', 'y', 'w', 'h']) {
        if (numbers[field]) next[field] = Number(numbers[field].value);
      }
      state.region = lib.clampRegion(next, state.bitmap, lib.MIN_REGION);
      paintRegion();
    });
  }

  $('[data-pwa-review-select]')?.addEventListener('click', function () {
    if (!state.bitmap) return;
    state.region = lib.clampRegion({ x: Math.round(state.bitmap.width * 0.1), y: Math.round(state.bitmap.height * 0.1), w: Math.round(state.bitmap.width * 0.8), h: Math.round(state.bitmap.height * 0.8) }, state.bitmap, lib.MIN_REGION);
    paintRegion();
    reviewCanvas?.focus();
  });
  $('[data-pwa-review-reset]')?.addEventListener('click', function () {
    state.region = null;
    paintRegion();
  });
  $('[data-pwa-review-suggestion]')?.addEventListener('click', function () {
    var value = reviewProblem && reviewProblem.dataset.suggestion;
    if (!value || !state.bitmap) return;
    var parts = value.split('x').map(Number);
    var region = state.region || wholeRegion();
    var w = Math.max(lib.MIN_REGION, Math.round(parts[0] * state.factor));
    var h = Math.max(lib.MIN_REGION, Math.round(parts[1] * state.factor));
    state.region = lib.clampRegion({ x: region.x, y: region.y, w: w, h: h }, state.bitmap, lib.MIN_REGION);
    paintRegion();
  });
  $('[data-pwa-review-retake]')?.addEventListener('click', function () {
    resetCapture();
    void capture();
  });
  $('[data-pwa-review-another]')?.addEventListener('click', resetCapture);

  // -------------------------------------------------------------- add flow
  async function cropBlob(region) {
    var canvas = document.createElement('canvas');
    canvas.width = region.w;
    canvas.height = region.h;
    var ctx = canvas.getContext('2d');
    ctx.drawImage(state.bitmap, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
    if (!blob) throw Error('export_failed');
    return blob;
  }

  async function addToDraft() {
    if (!state.bitmap || state.uploading) return { ok: false };
    var region = state.region || wholeRegion();
    var css = cssRegion(region);
    var check = lib.validate(css.w, css.h);
    if (!check.ok) {
      if (reviewProblem) {
        reviewProblem.hidden = false;
        reviewProblem.textContent = problemText(check.code, css);
      }
      return { ok: false, reason: check.code };
    }
    if (!uploader) {
      if (reviewStatus) reviewStatus.textContent = S('upload_failed');
      return { ok: false, reason: 'media' };
    }
    state.uploading = true;
    paintMeta();
    if (reviewStatus) reviewStatus.textContent = S('gallery_uploading');
    try {
      var blob = await cropBlob(region);
      var attachment = await uploader.upload(blob, { mime: 'image/png', width: region.w, height: region.h, size: blob.size }, 'screenshot-' + region.w + 'x' + region.h + '.png');
      fillAddFields(attachment);
      state.lastAdd = 'submitted';
      if (reviewStatus) reviewStatus.textContent = S('capture_added');
      var submit = document.getElementById('pwa-shot-add-submit');
      var form = submit && submit.form;
      if (!submit || !form) throw Error('noadd');
      form.requestSubmit(submit);
      return { ok: true, attachment: attachment };
    } catch (error) {
      state.lastAdd = 'failed:' + String(error && error.message);
      if (reviewStatus) reviewStatus.textContent = uploader.describe(error);
      return { ok: false, reason: String(error && error.message) };
    } finally {
      state.uploading = false;
      paintMeta();
    }
  }

  function fillAddFields(attachment) {
    var set = function (id, value) {
      var element = document.getElementById(id);
      if (element) element.value = String(value);
    };
    set('pwa_shot_group', state.target);
    set('pwa_shot_src', attachment.url);
    set('pwa_shot_width', attachment.width);
    set('pwa_shot_height', attachment.height);
    set('pwa_shot_mime', attachment.mime);
    set('pwa_shot_label', (labelInput && labelInput.value || '').slice(0, 100));
  }

  addButton?.addEventListener('click', function () { void addToDraft(); });

  // Upload / paste fallback for the unavailable mode (and for anyone who prefers
  // a file). The chosen image is uploaded once, then added to the same draft list.
  function pickFile(callback) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg';
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (file) callback(file);
    });
    input.click();
  }

  async function addFile(file) {
    if (!uploader) return;
    if (reviewStatus) reviewStatus.textContent = S('gallery_uploading');
    try {
      var buffer = await file.slice(0, 262144).arrayBuffer();
      var header = root.PursaeScreenshotLayout && root.PursaeScreenshotLayout.parseImageHeader
        ? root.PursaeScreenshotLayout.parseImageHeader(buffer) : null;
      var attachment = await uploader.uploadFile(file, header);
      if (labelInput && !labelInput.value) labelInput.value = file.name.replace(/\.[^.]+$/, '').slice(0, 100);
      fillAddFields(attachment);
      var submit = document.getElementById('pwa-shot-add-submit');
      submit.form.requestSubmit(submit);
    } catch (error) {
      if (reviewStatus) reviewStatus.textContent = uploader.describe(error);
    }
  }

  $('[data-pwa-review-upload]')?.addEventListener('click', function () { pickFile(function (file) { void addFile(file); }); });
  $('[data-pwa-review-paste]')?.addEventListener('click', async function () {
    try {
      var items = await navigator.clipboard.read();
      for (var item of items) {
        var type = (item.types || []).find(function (value) { return value === 'image/png' || value === 'image/jpeg'; });
        if (!type) continue;
        var blob = await item.getType(type);
        await addFile(new File([blob], 'clipboard.' + (type === 'image/png' ? 'png' : 'jpg'), { type: type }));
        return;
      }
      if (reviewStatus) reviewStatus.textContent = S('gallery_paste_empty');
    } catch (error) {
      if (reviewStatus) reviewStatus.textContent = S('gallery_paste_empty');
    }
  });

  function resetCapture() {
    state.capture = null;
    state.region = null;
    state.cropped = null;
    state.lastAdd = '';
    if (state.bitmap) { try { state.bitmap.close(); } catch { /* already closed */ } }
    state.bitmap = null;
    if (review) review.hidden = true;
    if (stage) stage.hidden = false;
    if (reviewStatus) reviewStatus.textContent = '';
    if (reviewProblem) { reviewProblem.hidden = true; reviewProblem.textContent = ''; }
    say(S('capture_idle'));
    if (frame) frame.style.removeProperty('visibility');
    fit();
  }
  // ---------------------------------------------------------------- controls
  host.querySelectorAll('[data-pwa-capture-viewport]').forEach(function (button) {
    button.addEventListener('click', function () {
      var next = viewports.find(function (vp) { return vp.key === button.dataset.pwaCaptureViewport; });
      if (!next) return;
      state.viewport = next;
      state.target = next.group;
      host.querySelectorAll('[data-pwa-capture-viewport]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      host.querySelectorAll('[data-pwa-capture-target]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other.dataset.pwaCaptureTarget === state.target));
      });
      resetCapture();
      whenReady();
    });
  });
  host.querySelectorAll('[data-pwa-capture-view]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.view = button.dataset.pwaCaptureView === 'signed-in' ? 'signed-in' : 'visitor';
      host.querySelectorAll('[data-pwa-capture-view]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      host.dataset.pwaCaptureView = state.view;
      buildFrame();
    });
  });
  host.querySelectorAll('[data-pwa-capture-target]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.target = button.dataset.pwaCaptureTarget === 'desktop' ? 'desktop' : 'mobile';
      host.querySelectorAll('[data-pwa-capture-target]').forEach(function (other) {
        other.setAttribute('aria-pressed', String(other === button));
      });
      paintMeta();
    });
  });

  function loadAddress() {
    var checked = previewLib.sameOriginURL(urlInput ? urlInput.value : '', home);
    if (!checked.ok) {
      say(t('Enter an address on this site. The administration and sign-in pages are not captured.', 'Bu sitede bir adres girin. Yönetim ve giriş sayfaları görüntülenmez.'), true);
      return;
    }
    state.url = checked.url;
    resetCapture();
    if (frame) frame.src = state.url;
    say(S('capture_idle'));
  }
  $('[data-pwa-capture-reload]')?.addEventListener('click', loadAddress);
  urlInput?.addEventListener('change', loadAddress);
  urlInput?.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    loadAddress();
  });

  startButton?.addEventListener('click', function () { void capture(); });

  // ------------------------------------------------------------- page list
  function loadPages() {
    var rest = screen && screen.dataset.pwaRest;
    if (!rest || !pageList) return;
    fetch(rest.replace(/\/media$/, '/pages') + '?status=publish&per_page=50&orderby=title&order=asc&_fields=id,link,title', {
      credentials: 'omit', cache: 'no-store', redirect: 'error',
    }).then(function (response) {
      if (!response.ok) throw Error('pages');
      return response.json();
    }).then(function (rows) {
      if (!Array.isArray(rows)) return;
      var options = [];
      rows.forEach(function (row) {
        if (!row || !row.link) return;
        var checked = previewLib.sameOriginURL(row.link, home);
        if (!checked.ok) return;
        var option = document.createElement('option');
        option.value = checked.url;
        option.label = row.title && row.title.rendered ? row.title.rendered : checked.url;
        options.push(option);
      });
      if (options.length) pageList.replaceChildren.apply(pageList, options);
    }).catch(function () { /* the address field keeps working */ });
  }

  // ------------------------------------------------------------- lifecycle
  function open(options) {
    var o = options && typeof options === 'object' ? options : {};
    state.open = true;
    if (o.target) state.target = o.target === 'desktop' ? 'desktop' : 'mobile';
    host.querySelectorAll('[data-pwa-capture-target]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.pwaCaptureTarget === state.target));
    });
    offsetPresetForTarget();
    detect();
    if (!frame) buildFrame();
    else fit();
    drawReview();
    paintMeta();
    loadPages();
    return state;
  }

  function offsetPresetForTarget() {
    if (state.target === 'desktop' && state.viewport.group === 'mobile') {
      state.viewport = viewports.find(function (vp) { return vp.key === 'desktop-1440'; });
    }
    if (state.target === 'mobile' && state.viewport.group === 'desktop') {
      state.viewport = viewports.find(function (vp) { return vp.key === 'mobile-390'; });
    }
    host.querySelectorAll('[data-pwa-capture-viewport]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.pwaCaptureViewport === state.viewport.key));
    });
  }

  function close() {
    state.open = false;
    // Leaving the workspace must not leave a live capture behind.
    guard.stopAll();
    resetCapture();
  }

  window.addEventListener('pagehide', function () { guard.stopAll(); });
  window.addEventListener('beforeunload', function () { guard.stopAll(); });
  window.addEventListener('resize', function () { if (state.open) fit(); });

  detect();

  root.PursaeShotCapture = {
    open: open,
    close: close,
    capture: capture,
    addToDraft: addToDraft,
    reset: resetCapture,
    fit: fit,
    setViewport: function (key) {
      var next = viewports.find(function (vp) { return vp.key === key; });
      if (next) state.viewport = next;
      fit();
    },
    setRegion: function (region) {
      state.region = region && state.bitmap ? lib.clampRegion(region, state.bitmap, lib.MIN_REGION) : null;
      paintRegion();
    },
    state: function () {
      return {
        mode: state.mode,
        reason: state.capability && state.capability.reason,
        viewport: state.viewport.key,
        view: state.view,
        target: state.target,
        capture: state.capture,
        factor: state.factor,
        region: state.region ? Object.assign({}, state.region) : null,
        css: state.region ? cssRegion(state.region) : null,
        lastTrackState: lastStopped || state.lastTrackState,
        openStreams: guard.open(),
        lastAdd: state.lastAdd,
        lastError: state.lastError || '',
        uploading: state.uploading,
      };
    },
  };
})(globalThis);
