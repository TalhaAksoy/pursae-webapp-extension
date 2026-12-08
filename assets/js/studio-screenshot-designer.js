// Web App Studio — Phase 3 screenshot designer (module 2).
//
// Turns a same-site Media Library image or a local file into a store-style promo
// image on a Canvas 2D surface. Everything happens in this browser: the original
// file is never modified, nothing is uploaded unless the administrator chooses
// "Save to Media Library", and nothing becomes public until the Publish tab runs.
//
// Assets loaded only on the plugin page (docs/studio/ARCHITECTURE.md §10.4):
//   assets/js/screenshot-layout.js     pure geometry/validation/undo helpers
//   assets/js/studio-screenshot-designer.js   this file (DOM, Canvas, upload)
//   assets/css/shot-designer.css
//
// Rules enforced here and again in Go (studio.ValidateScreenshotDesigns,
// appendDraftScreenshot):
//   * output side 320-3840 px, ratio <= 2.3:1, PNG or JPEG;
//   * input at most 25 MB and 40 megapixels, PNG/JPEG only, checked from the
//     file header before decoding whenever possible;
//   * the exported pixel size and MIME are read back from the Blob with
//     createImageBitmap, never taken from the preset fields;
//   * same-site uploads URLs or a local file only: no CORS tricks, no proxy and
//     no crossOrigin attribute.
(() => {
  'use strict';

  const host = document.querySelector('#pwa-shot-designer');
  if (!host) return;
  const L = globalThis.PursaeScreenshotLayout;
  if (!L) {
    host.dataset.pwaShotsReady = 'error';
    return;
  }
  let payload;
  try { payload = JSON.parse(host.dataset.pwaShots || '{}'); } catch { payload = null; }
  if (!payload || !payload.strings) {
    host.dataset.pwaShotsReady = 'error';
    return;
  }

  const admin = document.querySelector('#pwa-admin-screen');
  const strings = payload.strings;
  const tr = host.dataset.pwaLang === 'tr';
  const S = key => typeof strings[key] === 'string' ? strings[key] : key;
  const M = code => {
    const entry = payload.messages && payload.messages[code];
    if (!entry) return code;
    return tr ? entry.tr : entry.en;
  };
  const limits = Object.assign({}, L.LIMITS, payload.limits || {});
  const defaults = L.clampDesign(payload.defaults, payload.defaults);

  // ---- Media Library binding ------------------------------------------------
  // The URL rule is the shared one (assets/js/media-url.js), bound to this site's
  // layout; a subdirectory install has its own uploads and REST prefix.
  const media = globalThis.pursaeMediaURL?.create({
    home: admin?.dataset.pwaHome, uploads: admin?.dataset.pwaUploads, rest: admin?.dataset.pwaRest,
  });

  // ---- elements -------------------------------------------------------------
  const $ = selector => host.querySelector(selector);
  const canvas = $('#pwa-shot-canvas');
  const controls = $('#pwa-shot-controls');
  const savedControls = $('#pwa-shot-saved-controls');
  const list = $('#pwa-shot-list');
  const statusBox = $('#pwa-shot-status');
  const exportInfo = $('#pwa-shot-export-info');
  const batchStatus = $('#pwa-shot-batch-status');
  // The focused editor builds its own toolbar (the server only renders the
  // workspace shell), so these are assigned in buildControls().
  let downloadButton = null;
  let uploadButton = null;
  let addButton = null;
  const addStatus = $('#pwa-shot-add-status');
  const attachment = $('#pwa-shot-attachment');
  const hiddenField = document.querySelector('[name="' + 'pwa_screenshot_designs' + '"]');

  const setStatus = (text, error) => {
    statusBox.textContent = text;
    statusBox.classList.toggle('pwa-media-error', !!error);
  };
  const setAddStatus = (text, error) => {
    addStatus.textContent = text;
    addStatus.classList.toggle('pwa-media-error', !!error);
    // S4: a refused add is never silent. The message is repeated in the visible
    // editor status line, and a group mismatch points at the (now visible) group
    // control instead of leaving a dead end whose advice cannot be followed.
    if (text && error) setStatus(text, true);
  };

  // ---- state ----------------------------------------------------------------
  const sourceCache = new Map(); // doc id -> {bitmap, meta, name, refs}
  const urlCache = new Map();    // URL -> {bitmap, meta, name, refs}
  // D1: one entry object can be referenced by both caches (and every design that
  // points at the same URL). `refs` counts cache references, and the ImageBitmap
  // is closed only when the last reference is gone — closing a bitmap that the
  // urlCache (or a duplicated design) still points at detaches it and freezes the
  // canvas with InvalidStateError. A bitmap whose width is 0 was closed by an
  // older code path or the page-hide handler and is dropped instead of reused.
  const retain = entry => { entry.refs = (entry.refs || 0) + 1; return entry; };
  const dropEntry = entry => {
    if (!entry) return;
    entry.refs = Math.max(0, (entry.refs || 0) - 1);
    if (entry.refs === 0) { try { entry.bitmap.close(); } catch { /* already closed */ } }
  };
  const cacheSet = (map, key, entry) => {
    const previous = map.get(key);
    if (previous === entry) return entry;
    map.set(key, retain(entry));
    dropEntry(previous);
    return entry;
  };
  const cacheDelete = (map, key) => {
    const entry = map.get(key);
    if (!entry) return;
    map.delete(key);
    dropEntry(entry);
  };
  const cacheEntry = (map, key) => {
    const entry = map.get(key);
    if (!entry) return null;
    if (!entry.bitmap || entry.bitmap.width === 0) { cacheDelete(map, key); return null; }
    return entry;
  };
  let docs = (Array.isArray(payload.designs) ? payload.designs : []).map(d => L.clampDesign(d, defaults));
  let activeId = docs.length ? docs[0].id : null;
  let history = L.createHistory(activeDesign() || defaults, 50);
  let activeBitmap = null;
  let sourceToken = 0;
  let exported = null;
  let exportSerial = 0;
  let uploaded = null;
  let dirty = false;
  let batching = false;
  let cancelBatch = false;
  let styleError = '';
  let fontFamily = 'system-ui, sans-serif';
  let fontsReady = false;
  let selection = new Set();
  const labelInput = document.querySelector('#pwa-shot-label');
  const groupSelect = document.querySelector('#pwa-shot-group');

  function activeIndex() {
    return docs.findIndex(d => d.id === activeId);
  }
  function activeDesign() {
    const index = activeIndex();
    return index >= 0 ? docs[index] : null;
  }
  function setActiveDesign(next) {
    const index = activeIndex();
    if (index < 0) return;
    docs[index] = next;
  }

  if (activeId === null) {
    // A first visit: show a ready-to-edit design, but do not mark the form dirty
    // and do not store anything until the administrator changes something.
    const seeded = L.clampDesign(Object.assign({}, defaults, { id: L.nextDesignId(docs), text: [] }), defaults);
    docs = [seeded];
    activeId = seeded.id;
    history = L.createHistory(seeded, 50);
  } else {
    history = L.createHistory(activeDesign(), 50);
  }

  // ---- fonts ----------------------------------------------------------------
  async function resolveFont() {
    try { await document.fonts?.ready; } catch { /* keep the fallback */ }
    const family = (getComputedStyle(document.body).fontFamily || '').trim();
    fontFamily = family || 'system-ui, sans-serif';
    if (!/sans-serif|serif|monospace|system-ui/i.test(fontFamily)) fontFamily += ', system-ui, sans-serif';
    fontsReady = true;
  }

  // ---- controls -------------------------------------------------------------
  const field = (labelText, control, options) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'pwa-field';
    const label = document.createElement('label');
    label.htmlFor = control.id;
    label.textContent = labelText;
    wrapper.append(label, control);
    if (options?.help) {
      const help = document.createElement('p');
      help.className = 'pwa-muted';
      help.id = control.id + '_help';
      help.textContent = options.help;
      control.setAttribute('aria-describedby', help.id);
      wrapper.append(help);
    }
    return wrapper;
  };
  const input = (id, type, value, attrs) => {
    const element = document.createElement('input');
    element.id = id;
    element.type = type;
    if (value !== undefined && value !== null) element.value = String(value);
    for (const [name, val] of Object.entries(attrs || {})) {
      if (name === 'min' || name === 'max' || name === 'step') element[name] = Number(val);
      else if (name === 'checked') element.checked = !!val;
      else element.setAttribute(name, String(val));
    }
    return element;
  };
  const select = (id, options, value) => {
    const element = document.createElement('select');
    element.id = id;
    for (const [val, labelText] of options) {
      const option = document.createElement('option');
      option.value = val;
      option.textContent = labelText;
      if (val === value) option.selected = true;
      element.append(option);
    }
    return element;
  };
  const fieldset = (legendText, className) => {
    const box = document.createElement('fieldset');
    if (className) box.className = className;
    const legend = document.createElement('legend');
    legend.textContent = legendText;
    box.append(legend);
    return box;
  };
  // Phase 7 progressive disclosure: precise numbers (offsets, font size,
  // padding, JPEG quality) live behind one Advanced disclosure, while the
  // choices that change the look are visible.
  const advanced = (...children) => {
    const details = document.createElement('details');
    details.className = 'pwa-details pwa-shot-advanced';
    const summary = document.createElement('summary');
    summary.textContent = S('advanced');
    details.append(summary, ...children);
    return details;
  };
  const colorRow = (id, labelText, value) => {
    const row = document.createElement('div');
    row.className = 'pwa-shot-color-row';
    const color = input(id, 'color', value || '#ffffff');
    const textInput = input(id + '_hex', 'text', (value || '#ffffff').toUpperCase(), { maxlength: 7 });
    textInput.className = 'pwa-shot-hex';
    textInput.setAttribute('aria-label', labelText + ' HEX');
    color.addEventListener('input', () => { textInput.value = color.value.toUpperCase(); });
    textInput.addEventListener('input', () => {
      if (/^#[0-9a-f]{6}$/i.test(textInput.value)) color.value = textInput.value;
    });
    row.append(color, textInput);
    const wrapper = document.createElement('div');
    wrapper.className = 'pwa-field';
    const label = document.createElement('label');
    label.htmlFor = color.id;
    label.textContent = labelText;
    wrapper.append(label, row);
    return { element: wrapper, row, color, textInput };
  };

  // ---- focused editor workspace (blueprint §6.2) ------------------------------
  // The rail holds this form factor's screenshots and the template thumbnails
  // (rendered with the user's own screenshot through the real canvas renderer);
  // the centre is the canvas; the inspector shows ONLY the selected object's
  // controls. Nothing here changes the stored shape: the same design fields are
  // edited, just grouped behind object selection.
  const rail = document.getElementById('pwa-shot-rail');
  const templateBox = document.getElementById('pwa-shot-templates');
  const inspector = controls;
  const ui = {};
  const panels = {};
  const objectOrder = [['screenshot', 'object_screenshot'], ['headline', 'object_headline'], ['background', 'object_background'], ['frame', 'object_frame'], ['export', 'object_export']];
  let selectedObject = 'screenshot';
  let zoomMode = 'fit';
  let cropMode = false;
  let cropDrag = null;
  let openOptions = { source: '', group: 'mobile' };

  function inspectorPanel(name) {
    if (!panels[name]) {
      const box = document.createElement('div');
      box.className = 'pwa-inspector-panel';
      box.dataset.pwaObjectPanel = name;
      box.hidden = name !== selectedObject;
      inspector.append(box);
      panels[name] = box;
    }
    return panels[name];
  }

  function section(name, title) {
    const box = document.createElement('section');
    box.className = 'pwa-inspector-section';
    const heading = document.createElement('h3');
    heading.textContent = title;
    box.append(heading);
    inspectorPanel(name).append(box);
    return box;
  }

  function selectObject(name) {
    if (!panels[name]) return;
    selectedObject = name;
    for (const [key] of objectOrder) {
      if (panels[key]) panels[key].hidden = key !== name;
      if (ui.objectTabs && ui.objectTabs[key]) ui.objectTabs[key].setAttribute('aria-pressed', String(key === name));
    }
    host.dataset.pwaSelectedObject = name;
  }

  function buildControls() {
    const design = activeDesign() || defaults;
    controls.replaceChildren();
    host.querySelectorAll('.pwa-enhance-hint').forEach(node => node.remove());

    // Object tabs: the inspector never shows another object's controls.
    const tabs = document.createElement('div');
    tabs.className = 'pwa-inspector-tabs';
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', S('editor_objects'));
    ui.objectTabs = {};
    const ICONS = {
      screenshot: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15l5-5 4 4 3-3 6 6"/>',
      headline: '<path d="M4 6h16M8 6v12M4 18h8"/>',
      background: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 12h18M12 3v18"/>',
      frame: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 6h6M9 18h6"/>',
      export: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
    };
    for (const [name, key] of objectOrder) {
      // E2: five icon tabs on ONE row. The label is the accessible name and the
      // tooltip, so the inspector never grows a second tab row.
      const button = document.createElement('button');
      button.type = 'button';
      button.id = 'pwa-object-' + name;
      button.className = 'button pwa-chip pwa-icon-tab';
      button.dataset.pwaObjectTab = name;
      button.setAttribute('aria-pressed', String(name === selectedObject));
      button.setAttribute('aria-label', S(key));
      button.title = S(key);
      button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICONS[name] || ICONS.screenshot) + '</svg><span class="pwa-sr-only"></span>';
      button.querySelector('span').textContent = S(key);
      button.addEventListener('click', () => selectObject(name));
      tabs.append(button);
      ui.objectTabs[name] = button;
    }
    controls.append(tabs);

    // 1. Source (screenshot object)
    const sourceSet = section('screenshot', S('source'));
    const sourceButtons = document.createElement('div');
    sourceButtons.className = 'pwa-toolbar';
    ui.chooseMedia = actionButton('pwa-shot-choose-media', S('source_media'), false);
    ui.chooseFile = actionButton('pwa-shot-choose-file', S('source_file'), false);
    ui.fileInput = input('pwa-shot-file', 'file', '', { accept: 'image/png,image/jpeg' });
    ui.fileInput.hidden = true;
    sourceButtons.append(ui.chooseMedia, ui.chooseFile, ui.fileInput);
    sourceSet.append(sourceButtons);
    ui.urlInput = input('pwa-shot-source-url', 'url', '', { placeholder: '/wp-content/uploads/example.png', autocomplete: 'off' });
    const urlRow = document.createElement('div');
    urlRow.className = 'pwa-shot-inline';
    ui.useUrl = actionButton('pwa-shot-use-url', S('use_url'), false);
    urlRow.append(field(S('source_url'), ui.urlInput, {}), ui.useUrl);
    sourceSet.append(urlRow);
    if (Array.isArray(payload.sources) && payload.sources.length) {
      ui.draftSource = select('pwa-shot-source-draft', [['', S('source_draft')]].concat(payload.sources.map((entry, index) => [String(index), `${entry.group === 'mobile' ? S('group_mobile') : S('group_desktop')} · ${entry.width} × ${entry.height}${entry.label ? ' · ' + entry.label : ''}`])), '');
      ui.draftSource.addEventListener('change', () => {
        const entry = payload.sources[Number(ui.draftSource.value)];
        ui.draftSource.value = '';
        if (entry) void applySource({ kind: 'url', url: entry.src }, '');
      });
      sourceSet.append(field(S('source_draft'), ui.draftSource, {}));
    }
    ui.sourceStatus = document.createElement('p');
    ui.sourceStatus.className = 'pwa-muted';
    ui.sourceStatus.id = 'pwa-shot-source-status';
    ui.sourceStatus.setAttribute('role', 'status');
    sourceSet.append(ui.sourceStatus);

    // Screenshot object: fit + numeric framing behind Advanced.
    const framingSet = section('screenshot', S('framing'));
    const fitRow = document.createElement('div');
    fitRow.className = 'pwa-shot-fit';
    ui.fit = {};
    for (const [value, key] of [['fit', 'fit'], ['fill', 'fill']]) {
      const label = document.createElement('label');
      label.className = 'pwa-check-input';
      const radio = input('pwa_shot_fit_' + value, 'radio', value);
      radio.name = 'pwa_shot_fit';
      radio.checked = design.fit === value;
      label.append(radio, document.createTextNode(' ' + S(key)));
      fitRow.append(label);
      ui.fit[value] = radio;
    }
    const framingNumbers = document.createElement('div');
    framingNumbers.className = 'pwa-shot-inline';
    ui.scale = input('pwa_shot_scale', 'number', design.scale, { min: limits.minScale, max: limits.maxScale, step: 1 });
    ui.x = input('pwa_shot_x', 'number', design.x, { min: -limits.maxOffset, max: limits.maxOffset, step: 1 });
    ui.y = input('pwa_shot_y', 'number', design.y, { min: -limits.maxOffset, max: limits.maxOffset, step: 1 });
    framingNumbers.append(field(S('scale'), ui.scale, {}), field(S('offset_x'), ui.x, {}), field(S('offset_y'), ui.y, {}));
    const hint = document.createElement('p');
    hint.className = 'pwa-muted';
    hint.textContent = S('editor_resize_hint') + ' ' + S('editor_crop_hint') + ' ' + S('move_hint');
    const cropButton = actionButton('pwa-shot-crop', S('editor_crop'), false);
    cropButton.addEventListener('click', () => { cropMode = !cropMode; host.dataset.pwaCrop = cropMode ? 'on' : 'off'; setStatus(cropMode ? S('editor_crop_hint') : S('status_ready')); });
    framingSet.append(fitRow, cropButton, advanced(framingNumbers, hint));

    // 2. Text
    const textSet = section('headline', S('text'));
    ui.headline = input('pwa_shot_headline', 'text', design.text[0]?.text || '', { maxlength: limits.textRunes || 140 });
    ui.description = input('pwa_shot_description', 'text', design.text[1]?.text || '', { maxlength: limits.textRunes || 140 });
    textSet.append(field(S('headline'), ui.headline, {}), field(S('supporting'), ui.description, {}));
    const typography = document.createElement('div');
    typography.className = 'pwa-shot-inline';
    ui.fontSize = input('pwa_shot_font_size', 'number', design.font_size, { min: limits.minFontSize, max: limits.maxFontSize, step: 1 });
    ui.weight = select('pwa_shot_weight', [['400', '400'], ['600', '600'], ['700', '700']], String(design.weight));
    typography.append(field(S('font_size'), ui.fontSize, {}), field(S('weight'), ui.weight, {}));
    const textRow = document.createElement('div');
    textRow.className = 'pwa-shot-inline';
    ui.align = select('pwa_shot_align', [['start', S('align_start')], ['center', S('align_center')], ['end', S('align_end')]], design.align);
    ui.textPos = select('pwa_shot_text_pos', [['top', S('top')], ['bottom', S('bottom')]], design.text_pos);
    ui.padding = input('pwa_shot_padding', 'number', design.padding, { min: 0, max: limits.maxPadding, step: 1 });
    textRow.append(field(S('align'), ui.align, {}), field(S('text_pos'), ui.textPos, {}));
    const paddingField = field(S('padding'), ui.padding, {});
    const textColor = colorRow('pwa_shot_text_color', S('text_color'), design.text_color);
    textSet.append(textRow, textColor.element, advanced(typography, paddingField));
    ui.textColor = textColor;

    // 3. Background
    const lookSet = section('background', S('background'));
    const background = colorRow('pwa_shot_background', S('background'), design.background);
    lookSet.append(background.element);
    const gradientLabel = document.createElement('label');
    gradientLabel.className = 'pwa-check-input';
    ui.gradientEnabled = input('pwa_shot_gradient_enabled', 'checkbox', '', { checked: !!design.gradient });
    ui.gradientEnabled.name = 'pwa_shot_gradient_enabled';
    gradientLabel.append(ui.gradientEnabled, document.createTextNode(' ' + S('gradient')));
    lookSet.append(gradientLabel);
    const gradient = colorRow('pwa_shot_gradient', S('gradient'), design.gradient || design.background);
    gradient.element.hidden = !design.gradient;
    ui.gradient = gradient;
    lookSet.append(gradient.element);
    ui.background = background;

    // 4. Frame
    const frameSet = section('frame', S('frame'));
    const numeric = document.createElement('div');
    numeric.className = 'pwa-shot-inline';
    ui.radius = input('pwa_shot_radius', 'number', design.radius, { min: 0, max: limits.maxRadius, step: 1 });
    ui.shadow = select('pwa_shot_shadow', [['0', S('shadow_none')], ['1', S('shadow_soft')], ['2', S('shadow_medium')], ['3', S('shadow_strong')]], String(design.shadow));
    numeric.append(field(S('radius'), ui.radius, {}), field(S('shadow'), ui.shadow, {}));
    const frameLabel = document.createElement('label');
    frameLabel.className = 'pwa-check-input';
    ui.frame = input('pwa_shot_frame', 'checkbox', '', { checked: design.frame });
    frameLabel.append(ui.frame, document.createTextNode(' ' + S('frame')));
    const deviceNote = document.createElement('p');
    deviceNote.className = 'pwa-muted';
    deviceNote.textContent = S('tpl_device');
    frameSet.append(numeric, frameLabel, advanced(deviceNote));

    // 5. Export
    const exportSet = section('export', S('export'));
    const presetOptions = payload.presets.map(entry => [entry.key, `${entry.w} × ${entry.h} · ${entry.group === 'mobile' ? S('group_mobile') : S('group_desktop')}`]);
    presetOptions.push(['custom', S('preset_custom')]);
    const currentPreset = (payload.presets || []).find(entry => entry.w === design.output.w && entry.h === design.output.h);
    ui.preset = select('pwa_shot_preset', presetOptions, currentPreset ? currentPreset.key : 'custom');
    ui.preset.setAttribute('aria-label', S('preset'));
    ui.custom = document.createElement('div');
    ui.custom.className = 'pwa-shot-inline';
    ui.customW = input('pwa_shot_custom_w', 'number', design.output.w, { min: limits.minSide, max: limits.maxSide, step: 1, inputmode: 'numeric' });
    ui.customH = input('pwa_shot_custom_h', 'number', design.output.h, { min: limits.minSide, max: limits.maxSide, step: 1, inputmode: 'numeric' });
    ui.custom.append(field(S('width'), ui.customW, {}), field(S('height'), ui.customH, {}));
    ui.outputError = document.createElement('p');
    ui.outputError.className = 'pwa-field-error';
    ui.outputError.id = 'pwa-shot-output-error';
    ui.outputError.setAttribute('role', 'alert');
    ui.outputError.hidden = true;
    const exportRow = document.createElement('div');
    exportRow.className = 'pwa-shot-inline';
    ui.format = select('pwa_shot_format', [['png', 'PNG'], ['jpeg', 'JPEG']], design.format);
    ui.quality = input('pwa_shot_quality', 'range', Math.round(design.quality * 100), { min: 50, max: 100, step: 1 });
    ui.qualityValue = document.createElement('output');
    ui.qualityValue.id = 'pwa_shot_quality_value';
    ui.qualityValue.textContent = String(Math.round(design.quality * 100));
    ui.qualityValue.setAttribute('for', 'pwa_shot_quality');
    const qualityField = field(S('quality'), ui.quality, {});
    qualityField.append(ui.qualityValue);
    ui.quality.wrap = qualityField;
    exportRow.append(field(S('format'), ui.format, {}));
    exportSet.append(ui.preset, ui.custom, ui.outputError, exportRow, advanced(qualityField));

    buildToolbar();
    buildSources();
    buildTemplates();
    bindControls();
    updateSavedControls();
    syncInputs();
    selectObject(selectedObject);
  }

  function buildToolbar() {
    savedControls.replaceChildren();
    ui.undoButton = actionButton('pwa-shot-undo', S('undo'), false);
    ui.redoButton = actionButton('pwa-shot-redo', S('redo'), false);
    ui.zoomButton = actionButton('pwa-shot-zoom', S('editor_zoom_fit'), false);
    ui.useButton = actionButton('pwa-shot-use', S('editor_use'), true);
    ui.batchButton = actionButton('pwa-shot-batch', S('batch'), false);
    ui.batchAddButton = actionButton('pwa-shot-batch-add', S('batch_add'), false);
    ui.batchAddButton.title = S('batch_add_hint');
    ui.cancelButton = actionButton('pwa-shot-cancel', S('cancel'), false);
    ui.cancelButton.hidden = true;
    ui.retryButton = actionButton('pwa-shot-batch-retry', S('batch'), false);
    ui.retryButton.hidden = true;
    ui.selectAll = actionButton('pwa-shot-select-all', S('select_all'), false);
    ui.applyButton = actionButton('pwa-shot-apply', S('apply'), false);
    ui.newButton = actionButton('pwa-shot-new', S('new'), false);
    ui.duplicateButton = actionButton('pwa-shot-duplicate', S('editor_duplicate'), false);
    ui.deleteButton = actionButton('pwa-shot-delete', S('editor_delete'), false);
    ui.resetButton = actionButton('pwa-shot-reset', S('reset'), false);
    ui.downloadButton = actionButton('pwa-shot-download', S('editor_download'), false);
    ui.uploadButton = actionButton('pwa-shot-upload', S('editor_save_media'), false);
    ui.exportButton = actionButton('pwa-shot-export', S('export_button'), false);
    ui.exportButton.hidden = true;
    ui.saveButton = actionButton('pwa-shot-save-draft', S('save_draft'), false);
    ui.addButton = actionButton('pwa-shot-add', S('add_draft'), false);
    ui.addButton.hidden = true;
    const overflow = document.createElement('details');
    overflow.className = 'pwa-details pwa-toolbar-menu';
    const summary = document.createElement('summary');
    summary.textContent = S('editor_more');
    const menu = document.createElement('div');
    menu.className = 'pwa-toolbar-menu-panel';
    menu.append(ui.saveButton, ui.downloadButton, ui.uploadButton, ui.addButton, ui.duplicateButton, ui.deleteButton, ui.batchButton, ui.batchAddButton, ui.selectAll, ui.applyButton, ui.newButton, ui.resetButton, ui.cancelButton, ui.retryButton);
    // The focused workspace covers the global action bar, so the one global
    // action that belongs to the editor (save this draft) is offered here with
    // the same submit the action bar performs.
    ui.saveButton.addEventListener('click', () => {
      const form = host.closest('form');
      if (!form) return;
      const action = document.createElement('input');
      action.type = 'hidden';
      action.name = 'pwa_action';
      action.value = 'save';
      form.append(action);
      form.requestSubmit();
    });
    overflow.append(summary, menu);
    savedControls.append(ui.undoButton, ui.redoButton, ui.zoomButton, ui.useButton, overflow);
    downloadButton = ui.downloadButton;
    uploadButton = ui.uploadButton;
    addButton = ui.addButton;
  }

  // The rail lists this form factor's screenshots from the app itself; choosing
  // one makes it the source the editor renders.
  function buildSources() {
    let box = document.getElementById('pwa-shot-sources');
    if (!box) {
      box = document.createElement('div');
      box.id = 'pwa-shot-sources';
      box.className = 'pwa-shot-sources';
      rail.prepend(box);
    }
    box.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = S('source_draft');
    box.append(heading);
    const items = (Array.isArray(payload.sources) ? payload.sources : []).filter(entry => !openOptions.group || entry.group === openOptions.group);
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'pwa-muted';
      empty.textContent = S('no_source');
      box.append(empty);
      return;
    }
    for (const entry of items) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pwa-source-item';
      const image = document.createElement('img');
      image.src = entry.src;
      image.alt = '';
      image.loading = 'lazy';
      const meta = document.createElement('span');
      meta.textContent = `${entry.width} × ${entry.height}${entry.label ? ' · ' + entry.label : ''}`;
      button.append(image, meta);
      button.addEventListener('click', () => { void applySource({ kind: 'url', url: entry.src }, entry.src); });
      box.append(button);
    }
  }

  // Template thumbnails are the user's own screenshot through the real renderer
  // (miniature() uses renderDesign), not abstract artwork.
  function templatePreview(mode) {
    const design = activeDesign() || defaults;
    if (!sourceBitmapFor(design)) {
      const placeholder = document.createElement('span');
      placeholder.className = 'pwa-shot-mini pwa-shot-mini-empty';
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.textContent = S('need_source');
      return placeholder;
    }
    const base = Object.assign({}, design);
    if (mode === 'original') {
      Object.assign(base, { template: 'fullbleed', frame: false, radius: 0, shadow: 0, text: [], gradient: '' });
    } else {
      base.template = mode;
    }
    return miniature(base);
  }

  function buildTemplates() {
    templateBox.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = S('editor_templates');
    const grid = document.createElement('div');
    grid.className = 'pwa-template-grid';
    const modes = [['original', 'editor_original'], ['pure', 'tpl_pure'], ['device', 'tpl_device'], ['feature', 'tpl_feature'], ['split', 'tpl_split'], ['fullbleed', 'tpl_fullbleed']];
    for (const [mode, key] of modes) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pwa-template-card';
      button.dataset.pwaTemplate = mode;
      button.setAttribute('aria-pressed', String((activeDesign()?.template || '') === mode));
      button.append(templatePreview(mode));
      const name = document.createElement('span');
      name.textContent = S(key);
      button.append(name);
      button.addEventListener('click', () => applyTemplate(mode));
      grid.append(button);
    }
    templateBox.append(heading, grid);
  }

  function applyTemplate(mode) {
    const design = activeDesign();
    if (!design) return;
    invalidateExport();
    if (mode === 'original') {
      Object.assign(design, { template: 'fullbleed', frame: false, radius: 0, shadow: 0, gradient: '', text: [] });
    } else {
      design.template = mode;
    }
    setActiveDesign(L.clampDesign(design, defaults));
    syncInputs();
    commit();
    buildTemplates();
    setStatus(S(mode === 'original' ? 'editor_original' : 'tpl_' + mode) + ' ✓');
  }

  function actionButton(id, label, primary) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = id;
    button.className = 'button' + (primary ? ' button-primary' : '');
    button.textContent = label;
    return button;
  }

  function bindControls() {
    for (const element of [ui.headline, ui.description, ui.fontSize, ui.scale, ui.x, ui.y, ui.radius, ui.padding]) {
      element.addEventListener('input', () => { readInputs(); debounceCommit(); });
    }
    for (const element of [ui.weight, ui.align, ui.textPos, ui.shadow]) {
      element.addEventListener('change', () => { readInputs(); commit(); });
    }
    ui.format.addEventListener('change', () => {
      ui.quality.wrap.hidden = ui.format.value !== 'jpeg';
      readInputs(); commit();
    });
    ui.quality.addEventListener('input', () => {
      ui.qualityValue.textContent = ui.quality.value;
      readInputs(); debounceCommit();
    });
    ui.quality.wrap.hidden = ui.format.value !== 'jpeg';

    for (const [value, radio] of Object.entries(ui.fit)) radio.addEventListener('change', () => { readInputs(); commit(); });

    ui.background.color.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.background.textInput.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.textColor.color.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.textColor.textInput.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.gradientEnabled.addEventListener('change', () => {
      ui.gradient.element.hidden = !ui.gradientEnabled.checked;
      readInputs(); commit();
    });
    ui.gradient.color.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.gradient.textInput.addEventListener('input', () => { readInputs(); debounceCommit(); });
    ui.frame.addEventListener('change', () => { readInputs(); commit(); });

    ui.preset.addEventListener('change', () => {
      const entry = L.preset(ui.preset.value);
      if (entry) {
        ui.customW.value = String(entry.w);
        ui.customH.value = String(entry.h);
      }
      ui.custom.hidden = !!entry;
      readInputs(); commit();
    });
    ui.custom.hidden = !!L.preset(ui.preset.value);
    for (const element of [ui.customW, ui.customH]) element.addEventListener('input', () => { readInputs(); debounceCommit(); });

    ui.chooseMedia.addEventListener('click', openLibrary);
    ui.chooseFile.addEventListener('click', () => ui.fileInput.click());
    ui.fileInput.addEventListener('change', () => {
      const file = ui.fileInput.files && ui.fileInput.files[0];
      ui.fileInput.value = '';
      if (file) void applySource({ kind: 'file', file }, file.name);
    });
    ui.useUrl.addEventListener('click', () => void useUrlInput());
    ui.urlInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); void useUrlInput(); }
    });

    ui.zoomButton.addEventListener('click', () => {
      zoomMode = zoomMode === 'fit' ? '100' : 'fit';
      ui.zoomButton.textContent = zoomMode === 'fit' ? S('editor_zoom_fit') : S('editor_zoom_100');
      host.dataset.pwaZoom = zoomMode;
      paint();
    });
    ui.useButton.addEventListener('click', () => void runUseInApp());
    ui.exportButton.addEventListener('click', () => void exportActive());
    ui.newButton.addEventListener('click', newDesign);
    ui.duplicateButton.addEventListener('click', duplicateDesign);
    ui.deleteButton.addEventListener('click', deleteDesign);
    ui.resetButton.addEventListener('click', resetDesign);
    ui.undoButton.addEventListener('click', undo);
    ui.redoButton.addEventListener('click', redo);
    ui.applyButton.addEventListener('click', applyStyleToSelection);
    ui.selectAll.addEventListener('click', toggleSelectAll);
    ui.batchButton.addEventListener('click', () => void runBatch(selectedIds()));
    // Export + upload + one ordered add request. The server accepts the whole
    // list or writes nothing, so a failure halfway through changes nothing.
    ui.batchAddButton.addEventListener('click', () => void runBatch(selectedIds(), true));
    ui.cancelButton.addEventListener('click', () => { cancelBatch = true; });
    ui.retryButton.addEventListener('click', () => {
      // D6: retry of a failed "add all to draft" keeps the add intent and the
      // items that already uploaded, so the ordered all-or-nothing submit can
      // still happen. A plain export retry behaves exactly as before.
      if (lastBatch && lastBatch.addToDraft) {
        const failed = failedIds.slice();
        void runBatch(failed, true, { ids: lastBatch.ids, items: lastBatch.items });
        return;
      }
      void runBatch(failedIds);
    });

    canvas.addEventListener('keydown', onCanvasKey);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('dblclick', onCanvasDoubleClick);

  }

  // ---- input <-> design -----------------------------------------------------
  function readInputs() {
    const design = activeDesign();
    if (!design) return;
    invalidateExport();
    const num = (element, fallback) => {
      const value = Number(element.value);
      return Number.isFinite(value) ? value : fallback;
    };
    design.fit = Object.keys(ui.fit).find(value => ui.fit[value].checked) || design.fit;
    design.background = L.hex(ui.background.textInput.value) || design.background;
    design.gradient = ui.gradientEnabled.checked ? (L.hex(ui.gradient.textInput.value) || design.background) : '';
    design.radius = num(ui.radius, design.radius);
    design.shadow = num(ui.shadow, design.shadow);
    design.frame = ui.frame.checked;
    design.scale = num(ui.scale, design.scale);
    design.x = num(ui.x, design.x);
    design.y = num(ui.y, design.y);
    design.font_size = num(ui.fontSize, design.font_size);
    design.weight = num(ui.weight, design.weight);
    design.align = ui.align.value;
    design.text_color = L.hex(ui.textColor.textInput.value) || design.text_color;
    design.text_pos = ui.textPos.value;
    design.padding = num(ui.padding, design.padding);
    design.format = ui.format.value;
    design.quality = Math.min(1, Math.max(0.5, num(ui.quality, design.quality * 100) / 100));
    design.text = [ui.headline.value, ui.description.value]
      .map(value => L.text(value, limits.textRunes || 140))
      .filter(Boolean)
      .map(value => ({ text: value }));

    const width = Math.round(num(ui.customW, design.output.w));
    const height = Math.round(num(ui.customH, design.output.h));
    const check = L.validateOutput(width, height);
    ui.outputError.hidden = check.ok;
    ui.outputError.textContent = check.ok ? '' : S('bad_output');
    if (check.ok) design.output = { w: width, h: height };
    design.format = L.FORMATS.includes(design.format) ? design.format : 'png';
    setActiveDesign(L.clampDesign(design, defaults));
    styleError = '';
    schedulePaint();
  }

  function syncInputs() {
    const design = activeDesign();
    if (!design) return;
    if (ui.objectTabs) for (const [key, button] of Object.entries(ui.objectTabs)) button.setAttribute('aria-pressed', String(key === selectedObject));
    for (const [value, radio] of Object.entries(ui.fit)) radio.checked = design.fit === value;
    ui.background.color.value = design.background;
    ui.background.textInput.value = design.background.toUpperCase();
    ui.gradientEnabled.checked = !!design.gradient;
    ui.gradient.element.hidden = !design.gradient;
    ui.gradient.color.value = design.gradient || design.background;
    ui.gradient.textInput.value = (design.gradient || design.background).toUpperCase();
    ui.radius.value = String(design.radius);
    ui.shadow.value = String(design.shadow);
    ui.frame.checked = !!design.frame;
    ui.scale.value = String(design.scale);
    ui.x.value = String(design.x);
    ui.y.value = String(design.y);
    ui.fontSize.value = String(design.font_size);
    ui.weight.value = String(design.weight);
    ui.align.value = design.align;
    ui.textColor.color.value = design.text_color;
    ui.textColor.textInput.value = design.text_color.toUpperCase();
    ui.textPos.value = design.text_pos;
    ui.padding.value = String(design.padding);
    ui.headline.value = design.text[0]?.text || '';
    ui.description.value = design.text[1]?.text || '';
    ui.customW.value = String(design.output.w);
    ui.customH.value = String(design.output.h);
    const preset = L.PRESETS.find(entry => entry.w === design.output.w && entry.h === design.output.h);
    ui.preset.value = preset ? preset.key : 'custom';
    ui.custom.hidden = !!preset;
    ui.format.value = design.format;
    ui.quality.value = String(Math.round(design.quality * 100));
    ui.qualityValue.textContent = ui.quality.value;
    ui.quality.wrap.hidden = design.format !== 'jpeg';
    ui.outputError.hidden = L.validateOutput(design.output.w, design.output.h).ok;
    updateUndoButtons();
  }

  function updateUndoButtons() {
    ui.undoButton.disabled = !history.canUndo();
    ui.redoButton.disabled = !history.canRedo();
  }

  // ---- dirty/save -----------------------------------------------------------
  let historyTimer = 0;
  // Typing/colour/number edits are coalesced into one undo entry instead of one
  // entry per keystroke; the state is still marked dirty immediately enough for
  // the form's own dirty tracking via the next markDirty call.
  function debounceCommit() {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      history.push(activeDesign());
      updateUndoButtons();
      markDirty();
    }, 150);
  }
  function markDirty() {
    if (!docs.length) return;
    dirty = true;
    if (hiddenField) hiddenField.value = JSON.stringify(docs);
    // admin-experience.js derives its dirty state from FormData, so a button
    // driven edit (undo, duplicate) must be reported like a typed one.
    admin?.dispatchEvent(new Event('input', { bubbles: true }));
    updateSavedControls();
  }
  function commit() {
    history.push(activeDesign());
    updateUndoButtons();
    markDirty();
  }
  function undo() {
    const previous = history.undo();
    if (!previous) return;
    invalidateExport();
    setActiveDesign(L.clampDesign(previous, defaults));
    syncInputs();
    void activateSource();
    updateUndoButtons();
    markDirty();
    setStatus(S('status_ready'));
  }
  function redo() {
    const next = history.redo();
    if (!next) return;
    invalidateExport();
    setActiveDesign(L.clampDesign(next, defaults));
    syncInputs();
    void activateSource();
    updateUndoButtons();
    markDirty();
    setStatus(S('status_ready'));
  }

  function resetDesign() {
    const design = activeDesign();
    if (!design) return;
    invalidateExport();
    const reset = Object.assign({}, defaults, {
      id: design.id, source: design.source, output: design.output,
      text: design.text.map(entry => ({ text: entry.text })),
    });
    setActiveDesign(L.clampDesign(reset, defaults));
    syncInputs();
    commit();
    setStatus(S('reset') + ' ✓');
  }

  function canAddDesign() {
    if (docs.length >= limits.designs) {
      setStatus(S('design_limit'), true);
      return false;
    }
    return true;
  }
  function newDesign() {
    if (!canAddDesign()) return;
    const design = L.clampDesign(Object.assign({}, defaults, { id: L.nextDesignId(docs) }), defaults);
    docs.push(design);
    openDesign(design.id);
    markDirty();
  }
  function duplicateDesign() {
    if (!canAddDesign()) return;
    const design = activeDesign();
    if (!design) return;
    const copy = L.clampDesign(Object.assign({}, design, { id: L.nextDesignId(docs) }), defaults);
    docs.splice(activeIndex() + 1, 0, copy);
    openDesign(copy.id);
    markDirty();
  }
  function deleteDesign() {
    const index = activeIndex();
    if (index < 0) return;
    const [removed] = docs.splice(index, 1);
    releaseSource(removed.id);
    if (!docs.length) {
      const design = L.clampDesign(Object.assign({}, defaults, { id: L.nextDesignId(docs) }), defaults);
      docs.push(design);
      activeId = design.id;
    } else {
      activeId = docs[Math.min(index, docs.length - 1)].id;
    }
    history = L.createHistory(activeDesign(), 50);
    syncInputs();
    void activateSource();
    markDirty();
    setStatus(S('delete'));
  }
  function openDesign(id) {
    const index = docs.findIndex(d => d.id === id);
    if (index < 0) return;
    invalidateExport();
    activeId = id;
    history = L.createHistory(docs[index], 50);
    syncInputs();
    updateSavedControls();
    void activateSource();
    exported = null;
    resetExportButtons();
    schedulePaint();
  }

  const thumbCache = new Map();
  function sourceBitmapFor(design) {
    const cached = cacheEntry(sourceCache, design.id);
    if (cached) return cached.bitmap;
    if (design.source && design.source !== 'local') {
      const byUrl = cacheEntry(urlCache, design.source);
      if (byUrl) return byUrl.bitmap;
    }
    return null;
  }
  // Small, cached preview of a saved design. It is drawn with the same renderer
  // (scaled numbers) so the batch grid really shows the template/framing the
  // export will use, without re-rendering on every keystroke.
  function miniature(design) {
    const bitmap = sourceBitmapFor(design);
    const key = (bitmap ? 'b' : '-') + fontFamily + ':' + JSON.stringify(design);
    let source = thumbCache.get(key);
    if (!source) {
      if (!bitmap) return miniPlaceholder(design);
      const scale = Math.min(120 / design.output.w, 180 / design.output.h);
      const mini = document.createElement('canvas');
      mini.width = Math.max(24, Math.round(design.output.w * scale));
      mini.height = Math.max(24, Math.round(design.output.h * scale));
      const scaled = Object.assign({}, design, {
        output: { w: mini.width, h: mini.height },
        font_size: Math.max(4, Math.round(design.font_size * scale)),
        padding: Math.round(design.padding * scale),
        radius: Math.round(design.radius * scale),
        x: Math.round(design.x * scale),
        y: Math.round(design.y * scale),
      });
      try {
        renderDesign(mini.getContext('2d'), scaled, bitmap, mini.width, mini.height);
        source = mini.toDataURL('image/png');
      } catch {
        return miniPlaceholder(design);
      }
      if (thumbCache.size > 48) thumbCache.clear();
      thumbCache.set(key, source);
    }
    const image = document.createElement('img');
    image.className = 'pwa-shot-mini';
    image.alt = '';
    image.src = source;
    return image;
  }
  function miniPlaceholder(design) {
    const placeholder = document.createElement('span');
    placeholder.className = 'pwa-shot-mini pwa-shot-mini-empty';
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.textContent = design.template;
    return placeholder;
  }

  function updateSavedControls() {
    list.replaceChildren();
    docs.forEach((design, index) => {
      const item = document.createElement('li');
      item.className = 'pwa-shot-item' + (design.id === activeId ? ' pwa-shot-active' : '');
      item.dataset.pwaShotId = design.id;
      item.append(miniature(design));
      const label = document.createElement('label');
      label.className = 'pwa-shot-selectlabel';
      const box = input('pwa_shot_select_' + design.id, 'checkbox', '', {});
      box.dataset.pwaShotSelect = design.id;
      box.setAttribute('aria-label', S('saved') + ' ' + (index + 1));
      box.checked = selection.has(design.id);
      box.addEventListener('change', () => {
        if (box.checked) selection.add(design.id); else selection.delete(design.id);
        updateSavedControls();
      });
      label.append(box, document.createTextNode(' ' + (index + 1)));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pwa-shot-open';
      button.dataset.pwaShotOpen = design.id;
      button.setAttribute('aria-pressed', String(design.id === activeId));
      button.textContent = `${design.template} · ${design.output.w} × ${design.output.h} · ${design.format.toUpperCase()}`;
      button.addEventListener('click', () => openDesign(design.id));
      const meta = document.createElement('span');
      meta.className = 'pwa-muted pwa-shot-item-source';
      // E1: the rail shows a short name, never the whole upload path (which
      // wrapped out of the card). The full path stays available on hover and to
      // assistive technology.
      let sourceName = S('no_source');
      if (design.source === 'local') sourceName = S('local_reselect');
      else if (design.source) {
        const file = String(design.source).split('/').pop() || String(design.source);
        try { sourceName = decodeURIComponent(file); } catch { sourceName = file; }
      }
      meta.textContent = sourceName;
      meta.title = design.source || '';
      item.append(label, button, meta);
      list.append(item);
    });
    if (!docs.length) {
      const empty = document.createElement('li');
      empty.className = 'pwa-muted';
      empty.textContent = S('no_designs');
      list.append(empty);
    }
    ui.duplicateButton.disabled = !activeDesign();
    ui.deleteButton.disabled = !activeDesign();
    ui.applyButton.disabled = selection.size === 0;
    ui.batchButton.disabled = selection.size === 0 || batching;
    ui.batchAddButton.disabled = selection.size === 0 || batching;
    ui.cancelButton.hidden = !batching;
    ui.batchButton.hidden = batching;
    ui.batchAddButton.hidden = batching;
  }

  const selectedIds = () => new Set(selection);
  let failedIds = [];
  function toggleSelectAll() {
    if (selection.size === docs.length) selection = new Set();
    else selection = new Set(docs.map(entry => entry.id));
    updateSavedControls();
  }

  function applyStyleToSelection() {
    const design = activeDesign();
    const ids = [...selectedIds()];
    if (!design || !ids.length) return;
    const style = {};
    for (const key of L.SHARED_STYLE) style[key] = design[key];
    docs = L.applyStyle(docs, ids, style);
    markDirty();
    updateSavedControls();
    schedulePaint();
    setStatus(S('applied').replace('{n}', String(ids.length)));
  }

  // ---- source loading -------------------------------------------------------
  function releaseSource(id) {
    cacheDelete(sourceCache, id);
  }
  function releaseAll() {
    // Every entry is closed once, even when both caches (or several designs)
    // reference the same bitmap.
    const seen = new Set();
    for (const map of [sourceCache, urlCache]) {
      for (const entry of map.values()) {
        if (seen.has(entry)) continue;
        seen.add(entry);
        try { entry.bitmap.close(); } catch { /* already closed */ }
      }
      map.clear();
    }
    activeBitmap = null;
  }
  window.addEventListener('pagehide', releaseAll);
  window.addEventListener('resize', () => { if (!host.hidden) paint(); });

  // D5: a JPEG may carry several 64 KiB APP segments (Exif + XMP + ICC) before
  // its frame header, so the header is scanned from a growing buffer instead of
  // the first 64 KiB only. It still runs before any decode and stays far below
  // the 25 MiB / 40 MP limits. Returns null when no header was found.
  const HEADER_SCAN = [65536, 262144, 1048576];
  async function readImageHeader(blob) {
    for (const size of HEADER_SCAN) {
      const slice = await blob.slice(0, Math.min(size, blob.size)).arrayBuffer();
      const header = L.parseImageHeader(slice);
      if (header || blob.size <= size) return header;
    }
    return null;
  }

  async function useUrlInput() {
    const raw = ui.urlInput.value.trim();
    if (!raw) { setStatus(S('invalid_url'), true); return; }
    if (!media) { setStatus(S('invalid_url'), true); return; }
    const kept = media.upload(raw);
    if (!kept) { setStatus(S('invalid_url'), true); return; }
    await applySource({ kind: 'url', url: kept }, kept);
  }

  function openLibrary() {
    const api = globalThis.pursaeAdminMedia;
    if (!api || !media) {
      setStatus(S('source_media') + ': ' + S('invalid_url'), true);
      return;
    }
    api.openLibrary({
      icon: 0,
      trigger: ui.chooseMedia,
      eligible: (icon, width, height, mime) => ['image/png', 'image/jpeg'].includes(mime) && width > 0 && height > 0,
      choose: (src) => { void applySource({ kind: 'url', url: src }, src); },
      upload: () => ui.fileInput.click(),
    });
  }

  async function applySource(source, label) {
    const design = activeDesign();
    if (!design) return;
    const token = ++sourceToken;
    let blob = null;
    let name = label || '';
    let cacheKey = '';
    try {
      if (source.kind === 'file') {
        blob = source.file;
        name = source.file.name || name;
        if (blob.size > limits.maxInputBytes) throw Error('size');
      } else {
        cacheKey = source.url;
        const cached = cacheEntry(urlCache, cacheKey);
        if (cached) {
          cacheSet(sourceCache, design.id, cached);
          activeBitmap = cached.bitmap;
          design.source = cacheKey;
          setActiveDesign(design);
          markDirty();
          paint();
          setStatus(`${cached.meta.width} × ${cached.meta.height} · ${cached.meta.mime} · ${S('source')}`);
          return;
        }
        // A stored or library URL is re-validated with the shared Media Library
        // rule before the browser requests it (assets/js/media-url.js, the same
        // set as internal/config upload); an edited option cannot drive a
        // cross-origin GET from the administrator's session.
        const src = L.safeSource(media, source.url);
        if (!src) throw Error('url');
        const response = await fetch(src, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
        if (!response.ok) throw Error('fetch');
        const length = Number(response.headers.get('content-length'));
        if (Number.isFinite(length) && length > limits.maxInputBytes) throw Error('size');
        blob = await response.blob();
        if (!name) name = source.url.split('/').pop() || '';
      }
      if (token !== sourceToken) return;
      if (blob.size > limits.maxInputBytes) throw Error('size');
      const header = await readImageHeader(blob);
      if (!header) throw Error(blob.size > HEADER_SCAN[HEADER_SCAN.length - 1] ? 'header' : 'type');
      const code = L.validateSource({ size: blob.size, mime: header.mime, width: header.width, height: header.height });
      if (code) throw Error(code);
      let bitmap;
      try {
        bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      } catch {
        // Older Chromium without the options bag still decodes; EXIF handling is
        // then whatever the browser does by default.
        bitmap = await createImageBitmap(blob);
      }
      if (token !== sourceToken) { bitmap.close(); return; }
      const meta = { width: bitmap.width, height: bitmap.height, mime: header.mime, size: blob.size };
      releaseSource(design.id);
      const entry = { bitmap, meta, name, refs: 0 };
      cacheSet(sourceCache, design.id, entry);
      if (cacheKey) cacheSet(urlCache, cacheKey, entry);
      activeBitmap = bitmap;
      design.source = source.kind === 'file' ? 'local' : source.url;
      setActiveDesign(L.clampDesign(design, defaults));
      markDirty();
      const labelText = `${meta.width} × ${meta.height} · ${meta.mime === 'image/png' ? 'PNG' : 'JPEG'} · ${L.formatBytes(meta.size)}`;
      setStatus((design.source === 'local' ? name + ' · ' : '') + labelText);
      ui.sourceStatus.textContent = labelText;
      paint();
      updateSavedControls();
    } catch (error) {
      if (token !== sourceToken) return;
      const code = String(error && error.message);
      const messages = {
        url: S('invalid_url'),
        size: S('too_large'),
        pixels: S('too_many_pixels'),
        type: S('bad_type'),
        header: S('header_unreadable'),
        fetch: S('tainted'),
        decode: S('decode_failed'),
      };
      setStatus(messages[code] || S('decode_failed'), true);
      // A failed pick must not change the design or its stored source.
      syncInputs();
    }
  }

  // Reattaches the bitmap for the active design (design switch, undo/redo).
  async function activateSource() {
    const design = activeDesign();
    if (!design) return;
    const cached = cacheEntry(sourceCache, design.id);
    if (cached && design.source !== 'local') {
      activeBitmap = cached.bitmap;
      paint();
      return;
    }
    if (design.source === 'local') {
      activeBitmap = cached ? cached.bitmap : null;
      paint();
      if (!cached) setStatus(S('local_reselect'), true);
      return;
    }
    if (design.source) {
      const token = ++sourceToken;
      const entry = cacheEntry(urlCache, design.source);
      if (entry) { cacheSet(sourceCache, design.id, entry); activeBitmap = entry.bitmap; paint(); return; }
      try {
        const src = L.safeSource(media, design.source);
        if (!src) throw Error('url');
        const response = await fetch(src, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
        if (!response.ok) throw Error('fetch');
        const blob = await response.blob();
        const header = await readImageHeader(blob);
        const code = header ? L.validateSource({ size: blob.size, mime: header.mime, width: header.width, height: header.height }) : (blob.size > HEADER_SCAN[HEADER_SCAN.length - 1] ? 'header' : 'type');
        if (code) throw Error(code);
        const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        if (token !== sourceToken) { bitmap.close(); return; }
        const entry2 = { bitmap, meta: { width: bitmap.width, height: bitmap.height, mime: header.mime, size: blob.size }, name: design.source.split('/').pop(), refs: 0 };
        cacheSet(urlCache, design.source, entry2);
        cacheSet(sourceCache, design.id, entry2);
        activeBitmap = bitmap;
        paint();
        updateSavedControls();
      } catch {
        if (token !== sourceToken) return;
        activeBitmap = null;
        paint();
        setStatus(S('tainted'), true);
      }
      return;
    }
    activeBitmap = null;
    paint();
    setStatus(S('need_source'));
  }

  // ---- canvas rendering -----------------------------------------------------
  let paintPending = false;
  function schedulePaint() {
    if (paintPending) return;
    paintPending = true;
    requestAnimationFrame(() => { paintPending = false; paint(); });
  }

  let lastLayout = null;

  // The canvas keeps its exported pixel size and is displayed scaled-to-fit (or
  // at 100 %) inside the centre column, so the page never scrolls and nothing is
  // clipped.
  function fitCanvasToStage(design) {
    const wrap = document.getElementById('pwa-shot-canvas-wrap');
    if (!wrap || !canvas || !design) return;
    const availW = Math.max(120, wrap.clientWidth - 16);
    const availH = Math.max(120, wrap.clientHeight - 16);
    if (zoomMode === '100') {
      canvas.style.width = design.output.w + 'px';
      canvas.style.height = design.output.h + 'px';
      return;
    }
    const scale = Math.min(availW / design.output.w, availH / design.output.h);
    canvas.style.width = Math.max(1, Math.round(design.output.w * scale)) + 'px';
    canvas.style.height = Math.max(1, Math.round(design.output.h * scale)) + 'px';
  }

  function paint() {
    const design = activeDesign();
    if (!design || !canvas) return;
    const { w, h } = design.output;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    fitCanvasToStage(design);
    lastLayout = renderDesign(ctx, design, activeBitmap, w, h);
    drawSelection(ctx, design);
    canvas.setAttribute('aria-label', describe(design));
    canvas.classList.toggle('pwa-shot-crop-mode', cropMode);
    refreshExportReadiness(design);
  }

  // drawSelection paints the object outlines and the resize handles on the same
  // canvas, so the picture the user exports never contains them (a separate
  // overlay surface would have to stay in sync with the transform instead).
  function drawSelection(ctx, design) {
    if (!lastLayout) return;
    const line = Math.max(2, Math.round(Math.min(design.output.w, design.output.h) * 0.004));
    const shot = lastLayout.image;
    const text = lastLayout.text;
    ctx.save();
    ctx.setLineDash([line * 3, line * 2]);
    if (selectedObject === 'screenshot' && shot) {
      ctx.strokeStyle = 'rgba(34,113,177,0.95)';
      ctx.lineWidth = line;
      ctx.strokeRect(shot.x + 0.5, shot.y + 0.5, shot.w - 1, shot.h - 1);
      const handle = Math.max(10, Math.round(line * 6));
      ctx.setLineDash([]);
      ctx.fillStyle = '#2271b1';
      for (const [x, y] of [[shot.x, shot.y], [shot.x + shot.w, shot.y], [shot.x, shot.y + shot.h], [shot.x + shot.w, shot.y + shot.h]]) {
        ctx.fillRect(x - handle / 2, y - handle / 2, handle, handle);
      }
    }
    if (selectedObject === 'headline' && text) {
      ctx.strokeStyle = 'rgba(34,113,177,0.95)';
      ctx.lineWidth = line;
      ctx.strokeRect(text.x + 0.5, text.y + 0.5, text.w - 1, text.h - 1);
    }
    ctx.restore();
  }

  function describe(design) {
    const headline = design.text[0]?.text || '';
    return `${design.template} · ${design.output.w} × ${design.output.h} px · ${design.format.toUpperCase()}${headline ? ' · ' + headline : ''}`;
  }

  let lastBoxes = null;

  function renderDesign(ctx, design, bitmap, W, H) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    fillBackground(ctx, W, H, design);
    if (!bitmap) {
      drawPlaceholder(ctx, W, H, design);
      ctx.restore();
      lastBoxes = { image: null, text: null };
      return lastBoxes;
    }
    const pad = Math.min(design.padding, Math.floor(Math.min(W, H) / 3));
    const inner = { x: pad, y: pad, w: Math.max(1, W - pad * 2), h: Math.max(1, H - pad * 2) };
    const hasText = design.text.length > 0;
    const family = fontFamily;
    const landscape = W >= H;
    let textWidth = inner.w;
    if (design.template === 'split') textWidth = landscape ? Math.max(120, Math.round(inner.w * 0.42)) : inner.w;
    const blocks = hasText ? textBlocks(ctx, design, textWidth, family) : [];
    const textHeight = blocksHeight(blocks);
    const gap = hasText ? Math.round(Math.min(W, H) * 0.035) : 0;
    let imageBox = inner;
    let textBox = null;

    switch (design.template) {
      case 'fullbleed': {
        imageBox = { x: 0, y: 0, w: W, h: H };
        if (hasText) {
          const band = Math.min(Math.round(H * 0.38), textHeight + pad * 2);
          textBox = { x: 0, y: design.text_pos === 'top' ? 0 : H - band, w: W, h: band };
        }
        break;
      }
      case 'feature': {
        if (hasText) {
          const band = Math.min(Math.round(inner.h * 0.42), Math.max(textHeight + Math.round(pad * 0.5), Math.round(inner.h * 0.28)));
          if (design.text_pos === 'top') {
            textBox = { x: inner.x, y: inner.y, w: inner.w, h: band };
            imageBox = { x: inner.x, y: inner.y + band + gap, w: inner.w, h: Math.max(1, inner.h - band - gap) };
          } else {
            imageBox = { x: inner.x, y: inner.y, w: inner.w, h: Math.max(1, inner.h - band - gap) };
            textBox = { x: inner.x, y: inner.y + imageBox.h + gap, w: inner.w, h: band };
          }
        }
        break;
      }
      case 'split': {
        if (hasText) {
          if (landscape) {
            const column = Math.min(inner.w - 120, Math.max(160, Math.round(inner.w * 0.42)));
            textBox = { x: inner.x, y: inner.y, w: column, h: inner.h };
            imageBox = { x: inner.x + column + gap, y: inner.y, w: Math.max(1, inner.w - column - gap), h: inner.h };
          } else {
            const band = Math.min(Math.round(inner.h * 0.36), Math.max(textHeight + Math.round(pad * 0.4), Math.round(inner.h * 0.24)));
            textBox = { x: inner.x, y: inner.y, w: inner.w, h: band };
            imageBox = { x: inner.x, y: inner.y + band + gap, w: inner.w, h: Math.max(1, inner.h - band - gap) };
          }
        }
        break;
      }
      case 'device': {
        if (hasText) {
          const band = Math.min(Math.round(inner.h * 0.28), textHeight + Math.round(pad * 0.3));
          if (design.text_pos === 'top') {
            textBox = { x: inner.x, y: inner.y, w: inner.w, h: band };
            imageBox = { x: inner.x, y: inner.y + band + gap, w: inner.w, h: Math.max(1, inner.h - band - gap) };
          } else {
            imageBox = { x: inner.x, y: inner.y, w: inner.w, h: Math.max(1, inner.h - band - gap) };
            textBox = { x: inner.x, y: inner.y + imageBox.h + gap, w: inner.w, h: band };
          }
        }
        break;
      }
      default: {
        if (hasText) {
          const band = Math.min(Math.round(inner.h * 0.3), textHeight + Math.round(pad * 0.35));
          if (design.text_pos === 'top') {
            textBox = { x: inner.x, y: inner.y, w: inner.w, h: band };
            imageBox = { x: inner.x, y: inner.y + band + gap, w: inner.w, h: Math.max(1, inner.h - band - gap) };
          } else {
            imageBox = { x: inner.x, y: inner.y, w: inner.w, h: Math.max(1, inner.h - band - gap) };
            textBox = { x: inner.x, y: inner.y + imageBox.h + gap, w: inner.w, h: band };
          }
        }
      }
    }

    if (design.template === 'fullbleed') {
      drawCover(ctx, imageBox, design, bitmap);
    } else if (design.template === 'device' && design.frame) {
      drawDevice(ctx, imageBox, design, bitmap);
    } else {
      drawCard(ctx, imageBox, design, bitmap);
    }
    if (textBox && hasText) {
      const band = design.template === 'fullbleed';
      if (band) {
        ctx.save();
        ctx.globalAlpha = 0.86;
        ctx.fillStyle = design.background;
        ctx.fillRect(textBox.x, textBox.y, textBox.w, textBox.h);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        ctx.strokeRect(textBox.x + 0.5, textBox.y + 0.5, textBox.w - 1, textBox.h - 1);
        ctx.restore();
      }
      if (design.template === 'feature') {
        // A short accent rule above the headline: the Feature Highlight template
        // is meant to sell one idea, not just stack text over an image.
        ctx.save();
        ctx.globalAlpha = 0.65;
        ctx.fillStyle = design.text_color;
        const ruleWidth = Math.round(textBox.w * 0.16);
        const ruleHeight = Math.max(3, Math.round(Math.min(textBox.w, textBox.h) * 0.007));
        ctx.fillRect(textBox.x + (design.align === 'center' ? Math.round((textBox.w - ruleWidth) / 2) : design.align === 'end' ? textBox.w - ruleWidth : 0), textBox.y + Math.round(ruleHeight * 1.5), ruleWidth, ruleHeight);
        ctx.restore();
      }
      if (design.template === 'split') {
        // A faint divider makes the two-pane split legible on both orientations.
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.strokeStyle = design.text_color;
        ctx.lineWidth = Math.max(1, Math.round(Math.min(W, H) * 0.002));
        ctx.beginPath();
        if (landscape) {
          const x = textBox.x + textBox.w + Math.round(gap / 2);
          ctx.moveTo(x, inner.y); ctx.lineTo(x, inner.y + inner.h);
        } else {
          const y = textBox.y + textBox.h + Math.round(gap / 2);
          ctx.moveTo(inner.x, y); ctx.lineTo(inner.x + inner.w, y);
        }
        ctx.stroke();
        ctx.restore();
      }
      drawTextBlock(ctx, design, blocks, textBox, family);
    }
    ctx.restore();
    return { image: imageBox, text: textBox };
  }

  function fillBackground(ctx, W, H, design) {
    if (design.gradient) {
      // Fixed 135° two-stop gradient: the spec asks for one optional gradient,
      // not a gradient editor; a stable angle keeps exports reproducible.
      const gradient = ctx.createLinearGradient(0, 0, W, H);
      gradient.addColorStop(0, design.background);
      gradient.addColorStop(1, design.gradient);
      ctx.fillStyle = gradient;
    } else {
      ctx.fillStyle = design.background;
    }
    ctx.fillRect(0, 0, W, H);
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function applyShadow(ctx, level) {
    const blurs = [0, 10, 22, 38];
    const offsets = [0, 4, 8, 14];
    const value = Math.max(0, Math.min(3, Number(level) || 0));
    if (!value) { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0; return; }
    ctx.shadowColor = 'rgba(8, 12, 20, 0.32)';
    ctx.shadowBlur = blurs[value];
    ctx.shadowOffsetY = offsets[value];
  }

  function clearShadow(ctx) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  }

  function drawScreenshot(ctx, box, design, bitmap) {
    const rect = L.fitRect({
      srcW: bitmap.width, srcH: bitmap.height, dstW: box.w, dstH: box.h,
      fit: design.fit, scale: design.scale, x: design.x, y: design.y,
    });
    ctx.drawImage(bitmap, box.x + rect.x, box.y + rect.y, rect.width, rect.height);
  }

  function drawCard(ctx, box, design, bitmap) {
    const radius = Math.min(design.radius, Math.min(box.w, box.h) / 2);
    // The shadow is cast from a thin outline, not from a filled card: with
    // fit/letterboxing the area around the screenshot must show the chosen
    // background (or gradient), not an opaque slab.
    ctx.save();
    applyShadow(ctx, design.shadow);
    roundRectPath(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.strokeStyle = 'rgba(8, 12, 20, 0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.clip();
    drawScreenshot(ctx, box, design, bitmap);
    ctx.restore();
    ctx.save();
    roundRectPath(ctx, box.x, box.y, box.w, box.h, radius);
    ctx.strokeStyle = 'rgba(255,255,255,0.20)';
    ctx.lineWidth = Math.max(1, Math.round(Math.min(box.w, box.h) * 0.0015));
    ctx.stroke();
    ctx.restore();
  }

  function drawCover(ctx, box, design, bitmap) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    drawScreenshot(ctx, box, Object.assign({}, design, { fit: 'fill', radius: 0, shadow: 0, x: 0, y: 0, scale: Math.max(100, design.scale) }), bitmap);
    ctx.restore();
  }

  function drawDevice(ctx, box, design, bitmap) {
    const framePad = Math.max(8, Math.round(Math.min(box.w, box.h) * 0.018));
    const radius = Math.max(design.radius, Math.round(Math.min(box.w, box.h) * 0.045));
    const portrait = box.h >= box.w;
    ctx.save();
    applyShadow(ctx, design.shadow || 2);
    roundRectPath(ctx, box.x, box.y, box.w, box.h, radius);
    const light = luminance(design.background) > 0.55;
    ctx.fillStyle = light ? '#171b22' : '#e8ecf3';
    ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = light ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.18)';
    ctx.lineWidth = Math.max(1, Math.round(framePad * 0.12));
    ctx.stroke();
    ctx.restore();

    const screen = {
      x: box.x + framePad, y: box.y + framePad,
      w: box.w - framePad * 2, h: box.h - framePad * 2,
    };
    ctx.save();
    roundRectPath(ctx, screen.x, screen.y, screen.w, screen.h, Math.max(4, radius - framePad * 0.7));
    ctx.clip();
    ctx.fillStyle = '#000000';
    ctx.fillRect(screen.x, screen.y, screen.w, screen.h);
    drawScreenshot(ctx, screen, design, bitmap);
    ctx.restore();

    // Generic, simplified device details: no vendor asset or trademark is drawn.
    ctx.save();
    ctx.fillStyle = light ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)';
    if (portrait) {
      const notchW = Math.round(screen.w * 0.26);
      const notchH = Math.max(4, Math.round(screen.h * 0.008));
      roundRectPath(ctx, screen.x + (screen.w - notchW) / 2, screen.y + framePad * 0.6, notchW, notchH, notchH / 2);
      ctx.fill();
      const barW = Math.round(screen.w * 0.32);
      const barH = Math.max(3, Math.round(screen.h * 0.006));
      roundRectPath(ctx, screen.x + (screen.w - barW) / 2, screen.y + screen.h - framePad * 1.4, barW, barH, barH / 2);
      ctx.fill();
    } else {
      const dot = Math.max(3, Math.round(framePad * 0.5));
      ctx.beginPath();
      ctx.arc(box.x + framePad * 1.4, box.y + framePad * 1.2, dot, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPlaceholder(ctx, W, H, design) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = Math.max(2, Math.round(Math.min(W, H) * 0.004));
    ctx.setLineDash([Math.round(W * 0.02), Math.round(W * 0.012)]);
    ctx.strokeRect(W * 0.1, H * 0.1, W * 0.8, H * 0.8);
    ctx.restore();
    ctx.save();
    ctx.fillStyle = design.text_color;
    ctx.font = `600 ${Math.max(14, Math.round(Math.min(W, H) * 0.035))}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(S('need_source'), W / 2, H / 2);
    ctx.restore();
  }

  function textBlocks(ctx, design, width, family) {
    const blocks = [];
    design.text.slice(0, 2).forEach((entry, index) => {
      if (!entry || !entry.text) return;
      const size = index === 0 ? design.font_size : Math.max(12, Math.round(design.font_size * 0.46));
      const weight = index === 0 ? design.weight : (design.weight >= 700 ? 600 : 400);
      ctx.font = `${weight} ${size}px ${family}`;
      const lines = L.wrapText(entry.text, width, value => ctx.measureText(value).width);
      if (lines.length) blocks.push({ lines, size, weight, lineHeight: Math.round(size * 1.22) });
    });
    return blocks;
  }

  function blocksHeight(blocks) {
    let height = 0;
    blocks.forEach((block, index) => {
      height += block.lines.length * block.lineHeight;
      if (index === 0 && blocks.length > 1) height += Math.round(block.size * 0.35);
    });
    return height;
  }

  function drawTextBlock(ctx, design, blocks, box, family) {
    const height = blocksHeight(blocks);
    const top = design.template === 'split'
      ? box.y + Math.max(0, Math.round((box.h - height) / 2))
      : box.y + Math.max(0, Math.round((box.h - height) / 2));
    let y = top;
    ctx.save();
    ctx.textBaseline = 'top';
    ctx.fillStyle = design.text_color;
    ctx.textAlign = design.align === 'center' ? 'center' : design.align === 'end' ? 'right' : 'left';
    const x = design.align === 'center' ? box.x + box.w / 2 : design.align === 'end' ? box.x + box.w : box.x;
    blocks.forEach((block, index) => {
      ctx.font = `${block.weight} ${block.size}px ${family}`;
      for (const line of block.lines) {
        ctx.fillText(line, x, y);
        y += block.lineHeight;
      }
      if (index === 0 && blocks.length > 1) y += Math.round(block.size * 0.35);
    });
    ctx.restore();
  }

  function luminance(hex) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return 0.5;
    const parts = hex.slice(1).match(/../g).map(value => {
      const channel = parseInt(value, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2];
  }

  // ---- keyboard and pointer -------------------------------------------------
  function onCanvasKey(event) {
    const design = activeDesign();
    if (!design) return;
    const step = event.shiftKey ? 1 : 10;
    let handled = true;
    switch (event.key) {
      case 'ArrowLeft': design.x -= step; break;
      case 'ArrowRight': design.x += step; break;
      case 'ArrowUp': design.y -= step; break;
      case 'ArrowDown': design.y += step; break;
      case '+': case '=': design.scale += 5; break;
      case '-': case '_': design.scale -= 5; break;
      default: handled = false;
    }
    if (!handled) return;
    event.preventDefault();
    setActiveDesign(L.clampDesign(design, defaults));
    ui.x.value = String(activeDesign().x);
    ui.y.value = String(activeDesign().y);
    ui.scale.value = String(activeDesign().scale);
    commit();
    paint();
  }

  let dragging = null;

  function pointInCanvas(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      y: (event.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    };
  }

  function handleTolerance(design) {
    return Math.max(14, Math.round(Math.min(design.output.w, design.output.h) * 0.012));
  }

  // hitTest answers the pointer's question: which object is under it, and is a
  // resize handle there? The boxes come from the renderer, so a click always
  // selects what the picture actually shows.
  function hitTest(point, design) {
    const layout = lastLayout;
    if (!layout) return { object: 'background' };
    const shot = layout.image;
    if (shot) {
      const tolerance = handleTolerance(design);
      const corners = [[shot.x, shot.y], [shot.x + shot.w, shot.y], [shot.x, shot.y + shot.h], [shot.x + shot.w, shot.y + shot.h]];
      for (const [x, y] of corners) {
        if (Math.abs(point.x - x) <= tolerance && Math.abs(point.y - y) <= tolerance) {
          return { object: 'screenshot', handle: [x, y] };
        }
      }
      if (point.x >= shot.x && point.x <= shot.x + shot.w && point.y >= shot.y && point.y <= shot.y + shot.h) {
        return { object: 'screenshot', inside: true };
      }
    }
    const text = layout.text;
    if (text && point.x >= text.x && point.x <= text.x + text.w && point.y >= text.y && point.y <= text.y + text.h) {
      return { object: 'headline' };
    }
    return { object: 'background' };
  }

  function onPointerDown(event) {
    if (event.button !== 0) return;
    const design = activeDesign();
    if (!design || !lastLayout) return;
    const point = pointInCanvas(event);
    const hit = hitTest(point, design);
    const rect = canvas.getBoundingClientRect();
    const scaleRatio = design.output.w / Math.max(1, rect.width);

    if (cropMode && hit.object === 'screenshot' && lastLayout.image) {
      dragging = { mode: 'crop', start: point, pointer: event.pointerId, box: lastLayout.image };
      cropDrag = { x: point.x, y: point.y, w: 0, h: 0 };
      canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    if (hit.object === 'headline') selectObject('headline');
    else if (hit.object === 'screenshot') selectObject('screenshot');

    if (hit.handle && lastLayout.image) {
      const centre = { x: lastLayout.image.x + lastLayout.image.w / 2, y: lastLayout.image.y + lastLayout.image.h / 2 };
      const distance = Math.max(1, Math.hypot(point.x - centre.x, point.y - centre.y));
      dragging = {
        mode: 'resize', pointer: event.pointerId,
        centre, distance,
        startScale: design.scale, startX: design.x, startY: design.y,
        ratio: scaleRatio,
      };
      canvas.setPointerCapture?.(event.pointerId);
      canvas.classList.add('pwa-shot-dragging');
      return;
    }
    if (hit.inside) {
      dragging = {
        mode: 'move', x: event.clientX, y: event.clientY,
        startX: design.x, startY: design.y,
        ratioX: design.output.w / Math.max(1, rect.width),
        ratioY: design.output.h / Math.max(1, rect.height),
        pointer: event.pointerId,
      };
      canvas.setPointerCapture?.(event.pointerId);
      canvas.classList.add('pwa-shot-dragging');
    }
  }

  function onPointerMove(event) {
    const design = activeDesign();
    if (!design) return;
    if (!dragging) {
      // Hover feedback for the handles and the crop mode.
      if (!lastLayout) return;
      const hit = hitTest(pointInCanvas(event), design);
      canvas.style.cursor = cropMode && hit.object === 'screenshot' ? 'crosshair' : hit.handle ? 'nwse-resize' : hit.inside ? 'grab' : 'default';
      return;
    }
    if (event.pointerId !== undefined && event.pointerId !== dragging.pointer) return;
    if (dragging.mode === 'crop') {
      const point = pointInCanvas(event);
      const box = dragging.box;
      const relative = L_clampCrop(L.fromDrag({ x: dragging.start.x - box.x, y: dragging.start.y - box.y }, { x: point.x - box.x, y: point.y - box.y }), box);
      cropDrag = relative;
      paint();
      drawCropChrome(design);
      return;
    }
    if (dragging.mode === 'resize') {
      const point = pointInCanvas(event);
      const distance = Math.max(1, Math.hypot(point.x - dragging.centre.x, point.y - dragging.centre.y));
      design.scale = Math.round(dragging.startScale * (distance / dragging.distance));
      setActiveDesign(L.clampDesign(design, defaults));
      ui.scale.value = String(activeDesign().scale);
      paint();
      return;
    }
    // move
    design.x = Math.round(dragging.startX + (event.clientX - dragging.x) * dragging.ratioX);
    design.y = Math.round(dragging.startY + (event.clientY - dragging.y) * dragging.ratioY);
    setActiveDesign(L.clampDesign(design, defaults));
    ui.x.value = String(activeDesign().x);
    ui.y.value = String(activeDesign().y);
    paint();
  }

  // crop coordinates are clamped to the image box the user sees.
  function L_clampCrop(rect, box) {
    const x = Math.max(0, Math.min(box.w - 1, rect.x));
    const y = Math.max(0, Math.min(box.h - 1, rect.y));
    const w = Math.max(1, Math.min(box.w - x, rect.w));
    const h = Math.max(1, Math.min(box.h - y, rect.h));
    return { x, y, w, h };
  }

  function drawCropChrome(design) {
    if (!cropDrag || !lastLayout || !lastLayout.image || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const box = lastLayout.image;
    const line = Math.max(2, Math.round(Math.min(design.output.w, design.output.h) * 0.004));
    ctx.save();
    ctx.fillStyle = 'rgba(8,12,20,0.45)';
    ctx.fillRect(box.x, box.y, box.w, cropDrag.y);
    ctx.fillRect(box.x, box.y + cropDrag.y + cropDrag.h, box.w, Math.max(0, box.h - cropDrag.y - cropDrag.h));
    ctx.fillRect(box.x, box.y + cropDrag.y, cropDrag.x, cropDrag.h);
    ctx.fillRect(box.x + cropDrag.x + cropDrag.w, box.y + cropDrag.y, Math.max(0, box.w - cropDrag.x - cropDrag.w), cropDrag.h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = line;
    ctx.strokeRect(box.x + cropDrag.x, box.y + cropDrag.y, cropDrag.w, cropDrag.h);
    ctx.restore();
  }

  function onPointerUp(event) {
    if (!dragging) return;
    if (event && event.pointerId !== undefined && event.pointerId !== dragging.pointer) return;
    const mode = dragging.mode;
    const box = dragging.box;
    dragging = null;
    canvas.classList.remove('pwa-shot-dragging');
    if (mode === 'crop' && cropDrag && box) {
      const design = activeDesign();
      const width = activeBitmap ? activeBitmap.width : design.output.w;
      const height = activeBitmap ? activeBitmap.height : design.output.h;
      if (cropDrag.w >= 8 && cropDrag.h >= 8) {
        const next = L.cropTransform({
          srcW: width, srcH: height, dstW: box.w, dstH: box.h,
          fit: design.fit, scale: design.scale, x: design.x, y: design.y, crop: cropDrag,
        });
        Object.assign(design, next);
        setActiveDesign(L.clampDesign(design, defaults));
        syncInputs();
        commit();
        setStatus(S('editor_crop') + ' ✓');
      }
      cropDrag = null;
      cropMode = false;
      host.dataset.pwaCrop = 'off';
      paint();
      return;
    }
    commit();
  }

  function onCanvasDoubleClick(event) {
    const design = activeDesign();
    if (!design || !lastLayout) return;
    const hit = hitTest(pointInCanvas(event), design);
    if (hit.object !== 'screenshot') return;
    event.preventDefault();
    cropMode = !cropMode;
    host.dataset.pwaCrop = cropMode ? 'on' : 'off';
    selectObject('screenshot');
    setStatus(cropMode ? S('editor_crop_hint') : S('status_ready'));
  }

  // ---- export ---------------------------------------------------------------
  function refreshExportReadiness(design) {
    const ready = !!activeBitmap && !!design && L.validateOutput(design.output.w, design.output.h).ok && fontsReady
      && (!ui.outputError || ui.outputError.hidden);
    ui.exportButton.disabled = !ready;
    ui.exportButton.title = ready ? '' : S('need_source');
  }

  function resetExportButtons() {
    exported = null;
    uploaded = null;
    downloadButton.hidden = true;
    downloadButton.disabled = true;
    uploadButton.hidden = true;
    uploadButton.disabled = true;
    uploadButton.textContent = S('save_media');
    addButton.hidden = true;
    attachment.hidden = true;
    exportInfo.textContent = '';
    exportInfo.removeAttribute('data-pwa-export');
    addStatus.textContent = '';
  }
  // An exported blob and an uploaded attachment belong to the design state they
  // were made from. Any edit invalidates them, so "Add to draft screenshots" can
  // never add an image that no longer matches what is on screen.
  function invalidateExport() {
    if (!exported && !uploaded) return;
    resetExportButtons();
    setStatus(S('status_ready'));
  }

  async function renderBlob(design) {
    const target = document.createElement('canvas');
    target.width = design.output.w;
    target.height = design.output.h;
    const ctx = target.getContext('2d');
    if (!ctx) throw Error('export_failed');
    // Readability probe: a tainted canvas (cross-origin image) must produce a
    // clear error instead of a silent failure later in toBlob.
    renderDesign(ctx, design, activeBitmap, target.width, target.height);
    try {
      ctx.getImageData(0, 0, 1, 1);
    } catch {
      throw Error('tainted');
    }
    const mime = design.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise((resolve, reject) => {
      try {
        target.toBlob(value => (value ? resolve(value) : reject(Error('export_failed'))), mime, design.quality);
      } catch (error) {
        reject(error && error.name === 'SecurityError' ? Error('tainted') : Error('export_failed'));
      }
    });
    if (!blob || (blob.type !== 'image/png' && blob.type !== 'image/jpeg')) throw Error('export_failed');
    // The manifest metadata comes from the exported bytes, not from the form.
    const readBack = await createImageBitmap(blob);
    const meta = { width: readBack.width, height: readBack.height, mime: blob.type, size: blob.size };
    readBack.close();
    if (meta.width !== design.output.w || meta.height !== design.output.h) throw Error('export_failed');
    return { blob, meta };
  }

  async function doExport(design) {
    if (!activeBitmap || !design) throw Error('need_source');
    const { blob, meta } = await renderBlob(design);
    const extension = meta.mime === 'image/jpeg' ? 'jpg' : 'png';
    return { blob, meta, extension, filename: `screenshot-${meta.width}x${meta.height}.${extension}` };
  }

  function download(result) {
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = result.filename;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    // Revoke after the browser has claimed the URL; never leave it dangling.
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function exportActive() {
    const design = activeDesign();
    if (!design) return;
    setStatus(S('export') + '…');
    try {
      const result = await doExport(design);
      exported = result;
      exportSerial += 1;
      downloadButton.hidden = false;
      downloadButton.disabled = false;
      uploadButton.hidden = false;
      uploadButton.disabled = false;
      uploadButton.textContent = S('save_media');
      exported.url = null;
      uploaded = null;
      addButton.hidden = true;
      attachment.hidden = true;
      exportInfo.dataset.pwaExport = `${result.meta.width}x${result.meta.height}:${result.meta.mime}:${result.meta.size}`;
      exportInfo.textContent = `${result.meta.mime === 'image/png' ? 'PNG' : 'JPEG'} · ${result.meta.width} × ${result.meta.height} px · ${L.formatBytes(result.meta.size)} · ${S('export_done')}`;
      setStatus(S('export') + ' ✓');
      applyGroupDefault(result.meta);
    } catch (error) {
      const code = String(error && error.message);
      const message = code === 'tainted' ? S('tainted') : code === 'need_source' ? S('need_source') : S('export_failed');
      setStatus(message, true);
      exportInfo.textContent = '';
      exportInfo.removeAttribute('data-pwa-export');
      downloadButton.disabled = true;
      uploadButton.disabled = true;
    }
  }

  async function nonce() {
    if (!media) throw Error('forbidden');
    const response = await fetch(media.adminAjax('rest-nonce'), { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('forbidden');
    return text;
  }

  // One produced image -> one Media Library attachment. The returned object
  // carries exactly the values the server re-validates when the image is added
  // to the draft; the caller never guesses them.
  async function uploadResult(result) {
    if (!media) throw Error('forbidden');
    const { meta, blob, filename } = result;
    const token = await nonce();
    const body = new FormData();
    body.append('file', new File([blob], `web-app-${filename}`, { type: meta.mime }));
    const response = await fetch(media.rest, {
      method: 'POST', credentials: 'same-origin', redirect: 'error',
      headers: { 'X-WP-Nonce': token }, body,
    });
    if (response.status === 401 || response.status === 403) throw Error('forbidden');
    if (!response.ok) throw Error('upload');
    const payload = await response.json();
    const details = payload.media_details || {};
    if (payload.mime_type !== meta.mime || details.width !== meta.width || details.height !== meta.height) throw Error('metadata');
    const source = media.upload(payload.source_url);
    if (!source) throw Error('metadata');
    return { url: source, id: payload.id, width: details.width, height: details.height, mime: payload.mime_type };
  }

  async function uploadExported() {
    if (!exported) return;
    setStatus(S('uploading'));
    uploadButton.disabled = true;
    try {
      const result = await uploadResult(exported);
      uploaded = result;
      attachment.hidden = false;
      attachment.href = result.url;
      attachment.textContent = S('upload_done') + ' ' + result.url;
      attachment.dataset.pwaAttachmentId = String(result.id ?? '');
      attachment.dataset.pwaUpload = `${result.width}x${result.height}:${result.mime}`;
      uploadButton.textContent = S('save_media_retry');
      uploadButton.disabled = false;
      addButton.hidden = false;
      addButton.disabled = false;
      const design = activeDesign();
      if (labelInput && !labelInput.value) labelInput.value = (design?.text[0]?.text || S('filename')).slice(0, 100);
      setStatus(S('upload_done'));
    } catch (error) {
      const code = String(error && error.message);
      const forbidden = code === 'forbidden';
      setStatus(forbidden ? S('upload_forbidden') : (code === 'metadata' ? S('metadata_mismatch') : S('upload_failed')), true);
      uploadButton.disabled = false;
      uploadButton.textContent = S('save_media_retry');
      addButton.hidden = true;
      // Download stays available: that is the documented import path.
      downloadButton.hidden = false;
      downloadButton.disabled = false;
    }
  }

  function applyGroupDefault(meta) {
    const group = L.groupFor(meta.width, meta.height);
    if (groupSelect) groupSelect.value = group;
    checkGroup(group, meta);
  }

  function checkGroup(group, meta) {
    const existing = (payload.sources || []).filter(entry => entry.group === group);
    // The display limit counts the whole manifest, so it is the total number of
    // accepted screenshots plus this one, not the number in this group.
    const total = (payload.sources || []).length + 1;
    const limit = group === 'mobile' ? limits.mobile : limits.desktop;
    const warning = L.displayWarning(total, limits.displayTotal || 8);
    if (existing.length >= limit) { setAddStatus(S('add_group_full'), true); return false; }
    if (existing.length && !L.sameRatio(existing[0], meta)) {
      setAddStatus(S('add_group_ratio'), true);
      if (groupSelect) groupSelect.focus();
      return false;
    }
    setAddStatus(warning ? S('display_warning') : '');
    return true;
  }

  function addToDraft() {
    if (!uploaded) return false;
    const group = groupSelect?.value || L.groupFor(uploaded.width, uploaded.height);
    if (!checkGroup(group, uploaded)) return false;
    const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = String(value); };
    set('pwa_shot_group', group);
    set('pwa_shot_src', uploaded.url);
    set('pwa_shot_width', uploaded.width);
    set('pwa_shot_height', uploaded.height);
    set('pwa_shot_mime', uploaded.mime);
    set('pwa_shot_label', (labelInput?.value || '').slice(0, 100));
    setAddStatus(S('add_done'));
    const submit = document.getElementById('pwa-shot-add-submit');
    if (submit && submit.form) {
      submit.form.requestSubmit(submit);
      return true;
    }
    return false;
  }

  // ---- batch ----------------------------------------------------------------
  // D6: a failed "add all to draft" remembers that the add was the intent, and
  // which items already uploaded, so Retry completes the ordered, all-or-nothing
  // add instead of silently dropping it.
  let lastBatch = null; // { ids, addToDraft, items: Map(id -> item) }
  async function runBatch(ids, addToDraft = false, resume = null) {
    const list = [...ids];
    if (!list.length) { batchStatus.textContent = S('batch_none'); return; }
    if (batching) return;
    batching = true;
    cancelBatch = false;
    failedIds = [];
    // A new run replaces any remembered add intent; only a retry (resume) keeps
    // it, so a later plain export failure can never resurrect an older add.
    if (!resume) lastBatch = null;
    invalidateExport();
    updateSavedControls();
    // Order and already-uploaded items survive a retry of a failed add.
    const originalIds = resume && Array.isArray(resume.ids) ? [...resume.ids] : [...list];
    const collected = new Map(resume && resume.items instanceof Map ? resume.items : []);
    let ok = 0;
    for (const [index, id] of list.entries()) {
      if (cancelBatch) break;
      batchStatus.textContent = S('batch_progress').replace('{n}', String(index + 1)).replace('{total}', String(list.length));
      const design = docs.find(entry => entry.id === id);
      const previous = activeId;
      // Each item renders from its own source and output; the active design is
      // temporarily switched so the shared source cache can be reused.
      if (design) {
        const cached = cacheEntry(sourceCache, id);
        activeId = id;
        if (cached) {
          activeBitmap = cached.bitmap;
        } else if (design.source && design.source !== 'local') {
          try {
            const src = L.safeSource(media, design.source);
            if (!src) throw Error('source');
            const response = await fetch(src, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
            const blob = await response.blob();
            const header = await readImageHeader(blob);
            if (!header) throw Error(blob.size > HEADER_SCAN[HEADER_SCAN.length - 1] ? 'header' : 'type');
            if (L.validateSource({ size: blob.size, mime: header.mime, width: header.width, height: header.height })) throw Error('source');
            const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
            const entry = { bitmap, meta: { width: bitmap.width, height: bitmap.height, mime: header.mime, size: blob.size }, name: design.source, refs: 0 };
            cacheSet(sourceCache, id, entry);
            cacheSet(urlCache, design.source, entry);
            activeBitmap = bitmap;
          } catch {
            activeBitmap = null;
          }
        } else {
          activeBitmap = null;
        }
        try {
          if (!activeBitmap) throw Error('source');
          const result = await doExport(design);
          result.filename = `batch-${String(index + 1).padStart(2, '0')}-${design.id}.${result.extension}`;
          download(result);
          if (!addToDraft) {
            ok += 1;
          } else {
            batchStatus.textContent = S('batch_uploading').replace('{n}', String(index + 1)).replace('{total}', String(list.length));
            // Sequential uploads (one at a time) keep memory bounded and give a
            // per-item error instead of a single opaque batch failure.
            const attachment = await uploadResult(result);
            const label = ((design.text[0] && design.text[0].text) || (S('filename') + '-' + (index + 1))).slice(0, 100);
            collected.set(id, {
              group: L.groupFor(attachment.width, attachment.height),
              src: attachment.url, mime: attachment.mime,
              width: attachment.width, height: attachment.height, label,
            });
            ok += 1;
          }
        } catch {
          failedIds.push(id);
        }
        activeId = previous;
      } else {
        failedIds.push(id);
      }
      // Yield between items so the admin page stays responsive.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    batching = false;
    if (cancelBatch) {
      batchStatus.textContent = S('batch_cancelled').replace('{ok}', String(ok)).replace('{total}', String(list.length));
    } else if (failedIds.length) {
      batchStatus.textContent = S('batch_done').replace('{ok}', String(ok)).replace('{failed}', String(failedIds.length))
        + ' ' + S('batch_failed').replace('{n}', failedIds.join(', '));
      if (addToDraft) batchStatus.textContent += ' ' + S('batch_add_failed');
    } else {
      batchStatus.textContent = S('batch_done').replace('{ok}', String(ok)).replace('{failed}', '0');
    }
    // Keep the add intent (and the uploads that already succeeded) for Retry.
    lastBatch = addToDraft && !cancelBatch && failedIds.length
      ? { ids: originalIds, addToDraft: true, items: collected }
      : null;
    ui.retryButton.hidden = failedIds.length === 0;
    updateSavedControls();
    await activateSource();
    if (activeBitmap) paint();
    // All-or-nothing: only a complete export+upload run submits the ordered list.
    // The server re-validates every item in order and writes nothing when one is
    // refused, so a partial batch can never reach the draft.
    if (addToDraft && !cancelBatch && !failedIds.length && collected.size === originalIds.length) {
      const ordered = originalIds.map(id => collected.get(id));
      const field = document.getElementById('pwa_shot_items');
      const submit = document.getElementById('pwa-shot-add-items-submit');
      const form = submit && submit.form;
      if (field && submit && form) {
        batchStatus.textContent = S('batch_add_done').replace('{ok}', String(ordered.length));
        field.value = JSON.stringify(ordered);
        form.requestSubmit(submit);
      } else {
        batchStatus.textContent = S('batch_add_failed');
      }
    }
  }

  // ---- "Use in my app" step machine ------------------------------------------
  // Export -> upload -> add, one progress line, and a Retry that resumes at the
  // step that failed (an upload is never repeated by a retry). It never
  // publishes, and a failure changes neither the source nor any published
  // screenshot: the add request is the last step and only runs when the two
  // before it succeeded.
  const SL = globalThis.PursaeShotLib || null;
  let useSteps = null;
  let useResults = {};
  let useProgress = null;
  let useProgressText = null;
  let useRetry = null;
  let using = false;

  function ensureUseProgress() {
    if (useProgress) return useProgress;
    useProgress = document.createElement('div');
    useProgress.className = 'pwa-use-progress';
    useProgress.hidden = true;
    useProgressText = document.createElement('p');
    useProgressText.id = 'pwa-shot-use-progress';
    useProgressText.setAttribute('role', 'status');
    useProgressText.setAttribute('aria-live', 'polite');
    useRetry = actionButton('pwa-shot-use-retry', S('editor_retry'), false);
    useRetry.hidden = true;
    useProgress.append(useProgressText, useRetry);
    useRetry.addEventListener('click', retryUseInApp);
    savedControls.append(useProgress);
    return useProgress;
  }

  function stepLabel(step) {
    if (step.name === 'export') return S('editor_step_export');
    if (step.name === 'upload') return S('editor_step_upload');
    return S('editor_step_add');
  }

  function paintUseProgress(steps, failedAt) {
    ensureUseProgress();
    useProgress.hidden = false;
    const total = steps.length;
    if (failedAt >= 0) {
      useProgressText.textContent = S('editor_failed');
      useProgressText.classList.add('pwa-media-error');
      useRetry.hidden = false;
      return;
    }
    const running = steps.findIndex(step => step.status === 'running');
    const done = steps.filter(step => step.status === 'done').length;
    if (running >= 0) {
      useProgressText.textContent = S('editor_progress').replace('{n}', String(running + 1)).replace('{total}', String(total)).replace('{step}', stepLabel(steps[running]));
      useProgressText.classList.remove('pwa-media-error');
      useRetry.hidden = true;
      return;
    }
    useProgressText.textContent = `${S('editor_step_export')} ✓ · ${S('editor_step_upload')} ✓ · ${S('editor_step_add')} ✓`;
    useProgressText.classList.remove('pwa-media-error');
    useRetry.hidden = true;
    void done;
  }

  async function runUseInApp() {
    if (using) return null;
    const design = activeDesign();
    if (!design || !activeBitmap) {
      setStatus(S('editor_need_upload'), true);
      selectObject('screenshot');
      return null;
    }
    if (!SL) {
      setStatus(S('export_failed'), true);
      return null;
    }
    using = true;
    if (ui.useButton) ui.useButton.disabled = true;
    if (!useSteps) {
      useSteps = SL.createSteps(['export', 'upload', 'add']);
      useResults = {};
    }
    const steps = useSteps;
    paintUseProgress(steps, -1);
    const result = await SL.runSteps(steps, {
      export: async () => {
        const produced = await doExport(activeDesign());
        useResults.export = produced;
        return produced;
      },
      upload: async () => {
        const produced = useResults.export;
        if (!produced) throw Error('need_source');
        const attachment = await uploadResult(produced);
        useResults.upload = attachment;
        return attachment;
      },
      add: async () => {
        const attachment = useResults.upload;
        if (!attachment) throw Error('upload');
        const group = groupSelect?.value || (attachment.width >= attachment.height ? 'desktop' : 'mobile');
        fillAddFields(attachment, group);
        const submit = document.getElementById('pwa-shot-add-submit');
        const form = submit && submit.form;
        if (!submit || !form) throw Error('noadd');
        form.requestSubmit(submit);
        return attachment;
      },
    }, {
      results: useResults,
      onStep: () => paintUseProgress(useSteps, -1),
    });
    using = false;
    if (ui.useButton) ui.useButton.disabled = false;
    paintUseProgress(result.steps, result.failedAt);
    if (result.failedAt >= 0) setStatus(S('editor_failed'), true);
    return result;
  }

  function fillAddFields(attachment, group) {
    const set = (id, value) => { const element = document.getElementById(id); if (element) element.value = String(value); };
    set('pwa_shot_group', group);
    set('pwa_shot_src', attachment.url);
    set('pwa_shot_width', attachment.width);
    set('pwa_shot_height', attachment.height);
    set('pwa_shot_mime', attachment.mime);
    const label = (labelInput?.value || activeDesign()?.text?.[0]?.text || S('filename')).slice(0, 100);
    set('pwa_shot_label', label);
    if (labelInput && !labelInput.value) labelInput.value = label;
  }

  // A retry resumes at the failed step; completed steps keep their results.
  function retryUseInApp() {
    if (!useSteps) return void runUseInApp();
    void (async () => {
      using = true;
      if (ui.useButton) ui.useButton.disabled = true;
      const result = await SL.runSteps(useSteps, {
        export: async () => { const produced = await doExport(activeDesign()); useResults.export = produced; return produced; },
        upload: async () => { const produced = useResults.export; if (!produced) throw Error('need_source'); const attachment = await uploadResult(produced); useResults.upload = attachment; return attachment; },
        add: async () => {
          const attachment = useResults.upload;
          if (!attachment) throw Error('upload');
          const group = groupSelect?.value || (attachment.width >= attachment.height ? 'desktop' : 'mobile');
          fillAddFields(attachment, group);
          const submit = document.getElementById('pwa-shot-add-submit');
          const form = submit && submit.form;
          if (!submit || !form) throw Error('noadd');
          form.requestSubmit(submit);
          return attachment;
        },
      }, { results: useResults, onStep: () => paintUseProgress(useSteps, -1) });
      using = false;
      if (ui.useButton) ui.useButton.disabled = false;
      paintUseProgress(result.steps, result.failedAt);
      if (result.failedAt >= 0) setStatus(S('editor_failed'), true);
    })();
  }

  // ---- focused workspace API -------------------------------------------------
  function open(options) {
    const o = options && typeof options === 'object' ? options : {};
    openOptions = { source: typeof o.source === 'string' ? o.source : '', group: o.group === 'desktop' ? 'desktop' : 'mobile' };
    host.hidden = false;
    if (rail) rail.dataset.pwaGroup = openOptions.group;
    buildSources();
    buildTemplates();
    if (openOptions.source) {
      const design = activeDesign();
      if (design && design.source !== openOptions.source) {
        // The chosen screenshot becomes the source immediately, so the state and
        // the "This form factor" list agree while the bitmap decodes.
        design.source = openOptions.source;
        setActiveDesign(design);
        void applySource({ kind: 'url', url: openOptions.source }, openOptions.source).then(() => buildTemplates());
      }
    } else {
      void activateSource().then(() => buildTemplates());
    }
    schedulePaint();
    return state();
  }

  function close() {
    host.hidden = true;
    invalidateExport();
    cropMode = false;
    host.dataset.pwaCrop = 'off';
  }

  // ---- boot -----------------------------------------------------------------
  buildControls();
  downloadButton = ui.downloadButton;
  uploadButton = ui.uploadButton;
  addButton = ui.addButton;
  ui.downloadButton.addEventListener('click', () => {
    if (exported) { download(exported); return; }
    void exportActive().then(() => { if (exported) download(exported); });
  });
  ui.uploadButton.addEventListener('click', () => void uploadExported());
  ui.addButton.addEventListener('click', () => { addToDraft(); });
  void resolveFont().then(() => {
    paint();
    setStatus(S('status_ready'));
    host.dataset.pwaShotsReady = 'true';
    void activateSource().then(() => buildTemplates());
  });

  // Read-only state for the browser harness and for support diagnostics. It
  // exposes nothing that is not already visible in the page.
  globalThis.PursaeShotDesigner = {
    get ready() { return host.dataset.pwaShotsReady === 'true'; },
    open,
    close,
    useInApp: runUseInApp,
    retryUseInApp,
    export: () => exportActive(),
    selectObject,
    state,
    select(id) { openDesign(id); },
  };

  function state() {
    return {
      designs: docs.map(entry => ({
        id: entry.id, template: entry.template, output: entry.output, format: entry.format,
        background: entry.background, gradient: entry.gradient,
        text: entry.text.map(block => block.text), source: entry.source,
      })),
      activeId,
      exportSerial,
      exported: exported ? { width: exported.meta.width, height: exported.meta.height, mime: exported.meta.mime, size: exported.meta.size } : null,
      uploaded: uploaded ? Object.assign({}, uploaded) : null,
      batching,
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
      radius: activeDesign()?.radius,
      source: activeBitmap ? { width: activeBitmap.width, height: activeBitmap.height } : null,
      failed: failedIds.slice(),
      open: !host.hidden,
      object: selectedObject,
      zoom: zoomMode,
      crop: cropMode,
      openGroup: openOptions.group,
      steps: useSteps ? useSteps.map(step => ({ name: step.name, status: step.status, error: step.error })) : null,
      selected: selectedObject,
    };
  }
})();
