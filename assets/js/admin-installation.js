// Installation screen behaviour (RC.5 phase 3, blueprint §9).
//
// The screen is fully server-rendered: the two choice cards, the template
// gallery, appearance, benefits and the colour inputs all submit without
// JavaScript. This file adds the three things the server cannot do:
//
//   * real template thumbnails: the public renderer renders the administrator's
//     own app for each template at thumbnail scale (no invented artwork);
//   * the "Add benefit" action and the template-specific override visibility;
//   * the confirmed "Add button to page" flow, which appends the shortcode
//     through the administrator's own core REST session. It never removes
//     anything, never writes without the explicit confirmation and refuses a
//     page that already contains the shortcode.
(function (root) {
  'use strict';

  var rootScreen = document.querySelector('#pwa-admin-screen');
  var host = document.getElementById('pwa-design-designer');
  if (!rootScreen || !host) return;

  var lib = root.PursaePreviewLib;
  if (!lib || !lib.appendShortcode) return;
  var tr = rootScreen.dataset.lang === 'tr';
  var t = function (en, turkish) { return tr ? turkish : en; };
  var media = root.pursaeMediaURL && root.pursaeMediaURL.create({
    home: rootScreen.dataset.pwaHome, uploads: rootScreen.dataset.pwaUploads, rest: rootScreen.dataset.pwaRest,
  });
  var payload = {};
  try { payload = JSON.parse(host.dataset.pwaDesigner || '{}'); } catch { payload = {}; }

  // ------------------------------------------------------------- appearance
  function modeValue() {
    var checked = document.querySelector('#pwa-install-mode input[name="design_enabled"]:checked');
    return checked && checked.value === '1' ? 'custom' : 'browser';
  }
  function templateValue() {
    var checked = document.querySelector('[name="design_template"]:checked');
    return checked ? checked.value : 'minimal';
  }

  // The custom-window controls are only meaningful in custom mode: the browser
  // card explains that the browser owns the window and the form still submits
  // the saved design so switching back loses nothing.
  function paintMode() {
    var custom = modeValue() === 'custom';
    host.dataset.pwaInstallMode = custom ? 'custom' : 'browser';
    var region = document.getElementById('pwa-install-custom');
    if (region) region.hidden = !custom;
  }

  // Template-specific overrides are only shown for the template that uses them.
  function paintTemplate() {
    var auto = templateValue() === 'auto';
    host.querySelectorAll('[data-pwa-install-when="auto"]').forEach(function (node) { node.hidden = !auto; });
    var selected = templateValue();
    host.querySelectorAll('.pwa-template-card input[name="design_template"]').forEach(function (input) {
      input.closest('.pwa-template-card')?.setAttribute('data-selected', String(input.checked));
    });
    host.dataset.pwaTemplate = selected;
  }

  document.querySelectorAll('#pwa-install-mode input[name="design_enabled"]').forEach(function (input) {
    input.addEventListener('change', paintMode);
  });
  host.querySelectorAll('input[name="design_template"]').forEach(function (input) {
    input.addEventListener('change', paintTemplate);
  });

  // -------------------------------------------------------- real thumbnails
  var thumbs = [...host.querySelectorAll('[data-pwa-template-thumb]')];
  // Captured at load time: document.currentScript is null in an async callback.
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
    rendererPromise = new Promise(function (resolve) {
      var existing = document.querySelector('script[src*="renderer.js"]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(root.PursaeRenderer || null); });
        existing.addEventListener('error', function () { resolve(null); });
        setTimeout(function () { if (root.PursaeRenderer) resolve(root.PursaeRenderer); }, 1500);
        return;
      }
      if (!rendererURL) { resolve(null); return; }
      var script = document.createElement('script');
      script.src = rendererURL;
      script.defer = true;
      script.addEventListener('load', function () { resolve(root.PursaeRenderer || null); });
      script.addEventListener('error', function () { resolve(null); });
      document.head.append(script);
    });
    return rendererPromise;
  }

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
  function liveDesign() {
    var benefits = [];
    document.querySelectorAll('#pwa-benefit-rows input[name^="design_benefit_"]').forEach(function (input) {
      if (input.value.trim()) benefits.push(input.value.trim());
    });
    var radius = Number(document.querySelector('[name="design_radius"]')?.value);
    return {
      enabled: true,
      template: templateValue() || 'minimal',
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

  var thumbsDrawn = false;
  function drawThumbs() {
    if (!thumbs.length || !payload.app) return;
    ensureRenderer().then(function (renderer) {
      if (!renderer) return;
      var design = liveDesign();
      thumbs.forEach(function (holder) {
        var template = holder.dataset.pwaTemplateThumb;
        var built = renderer.render({
          app: payload.app,
          design: Object.assign({}, design, { template: template }),
          strings: payload.strings,
        }, { width: 390, platform: 'other' });
        var node = built.element;
        if (built.modal) node.setAttribute('open', '');
        node.setAttribute('inert', '');
        holder.replaceChildren(node);
      });
      host.setAttribute('data-pwa-thumbs', 'rendered');
      thumbsDrawn = true;
    });
  }

  // -------------------------------------------------------------- benefits
  var rows = document.getElementById('pwa-benefit-rows');
  var addBenefit = document.getElementById('pwa-benefit-add');
  var MAX_BENEFITS = 4;
  function benefitInputs() {
    return rows ? [...rows.querySelectorAll('input[name^="design_benefit_"]')] : [];
  }
  // Renumbering keeps the posted names dense, so a removed row never leaves a
  // hole the server would read as an empty benefit.
  function renumber() {
    benefitInputs().forEach(function (input, index) {
      var number = index + 1;
      input.id = 'pwa_design_benefit_' + number;
      input.name = 'design_benefit_' + number;
      var label = input.closest('.pwa-benefit-row')?.querySelector('label');
      if (label) {
        label.htmlFor = input.id;
        label.textContent = t('Benefit ', 'Avantaj ') + number;
      }
      input.closest('.pwa-benefit-row')?.querySelectorAll('[data-pwa-benefit]').forEach(function (button) {
        button.dataset.pwaBenefit = String(number);
        var action = button.classList.contains('pwa-benefit-up') ? 'up'
          : button.classList.contains('pwa-benefit-down') ? 'down' : 'remove';
        button.setAttribute('aria-label', action === 'up' ? t('Move benefit up', 'Avantajı yukarı taşı')
          : action === 'down' ? t('Move benefit down', 'Avantajı aşağı taşı')
            : t('Remove benefit', 'Avantajı kaldır'));
      });
    });
    if (addBenefit) addBenefit.hidden = benefitInputs().length >= MAX_BENEFITS;
  }
  function addRow() {
    if (!rows || benefitInputs().length >= MAX_BENEFITS) return;
    var number = benefitInputs().length + 1;
    var wrapper = document.createElement('div');
    wrapper.className = 'pwa-benefit-row';
    var label = document.createElement('label');
    label.htmlFor = 'pwa_design_benefit_' + number;
    label.textContent = t('Benefit ', 'Avantaj ') + number;
    var input = document.createElement('input');
    input.type = 'text';
    input.id = 'pwa_design_benefit_' + number;
    input.name = 'design_benefit_' + number;
    input.maxLength = 80;
    var actions = document.createElement('span');
    actions.className = 'pwa-benefit-actions';
    ['up', 'down', 'remove'].forEach(function (kind) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'button pwa-benefit-' + kind;
      button.dataset.pwaBenefit = String(number);
      button.textContent = kind === 'up' ? '↑' : kind === 'down' ? '↓' : '×';
      button.setAttribute('aria-label', kind === 'up' ? t('Move benefit up', 'Avantajı yukarı taşı')
        : kind === 'down' ? t('Move benefit down', 'Avantajı aşağı taşı')
          : t('Remove benefit', 'Avantajı kaldır'));
      actions.append(button);
    });
    wrapper.append(label, input, actions);
    rows.append(wrapper);
    renumber();
    input.focus();
    rootScreen.dispatchEvent(new Event('input', { bubbles: true }));
  }
  addBenefit?.addEventListener('click', addRow);
  // Registered on the same element AFTER studio-designer.js, so its handler has
  // already shifted the values by the time this runs: the trailing empty row can
  // be dropped synchronously (blueprint §3: no empty rows) and the posted names
  // stay contiguous.
  host.addEventListener('click', function (event) {
    var button = event.target instanceof Element ? event.target.closest('.pwa-benefit-remove') : null;
    if (!button) return;
    var inputs = benefitInputs();
    var last = inputs[inputs.length - 1];
    if (last && !last.value.trim()) last.closest('.pwa-benefit-row')?.remove();
    renumber();
    rootScreen.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // -------------------------------------------------------- add to a page
  var pageSelect = document.getElementById('pwa-add-page');
  var pageStatus = document.getElementById('pwa-add-page-status');
  var addPreview = document.getElementById('pwa-add-page-preview');
  var addConfirm = document.getElementById('pwa-add-page-confirm');
  var shortcode = (payload.shortcode || '[pursae_web_app_install]');
  var pages = [];
  var token;

  function setStatus(state, text) {
    if (!pageStatus) return;
    pageStatus.dataset.state = state || '';
    pageStatus.textContent = text || '';
  }
  async function nonce() {
    if (token) return token;
    var response = await fetch(media.adminAjax('rest-nonce'), {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    });
    var text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce');
    token = text;
    return token;
  }
  async function api(url, options) {
    var headers = Object.assign({ 'X-WP-Nonce': await nonce() }, (options && options.headers) || {});
    return fetch(url, Object.assign({ credentials: 'same-origin', redirect: 'error', cache: 'no-store' }, options, { headers: headers }));
  }
  function pagesEndpoint() {
    return media && media.rest ? media.rest.replace(/\/media$/, '/pages') : '';
  }

  function currentPage() {
    var id = Number(pageSelect ? pageSelect.value : 0);
    return pages.find(function (page) { return page.id === id; }) || null;
  }
  function selectedValid() {
    var page = currentPage();
    return !!(page && typeof page.content === 'string');
  }
  // syncButtons only enables/disables the two actions; it never touches the
  // status line, so a finished write keeps its own message.
  function syncButtons() {
    var page = currentPage();
    var valid = selectedValid();
    if (addPreview) addPreview.disabled = !valid;
    if (addConfirm) addConfirm.disabled = !valid || !page || lib.containsShortcode(page.content, shortcode);
  }
  function paintPageState() {
    var page = currentPage();
    var valid = selectedValid();
    syncButtons();
    if (!page) { setStatus('', ''); return; }
    if (!valid) {
      setStatus('error', t('This page cannot be edited from here. Choose another page.', 'Bu sayfa buradan düzenlenemiyor. Başka bir sayfa seçin.'));
      return;
    }
    if (lib.containsShortcode(page.content, shortcode)) {
      setStatus('refuse', t('This page already has the install button. Nothing will be added.', 'Bu sayfada yükleme düğmesi zaten var. Hiçbir şey eklenmeyecek.'));
      return;
    }
    setStatus('ready', t('The button will be appended to the end of this page. Nothing is removed.', 'Düğme bu sayfanın sonuna eklenecek. Hiçbir şey kaldırılmaz.'));
  }

  function loadPages() {
    var endpoint = pagesEndpoint();
    if (!endpoint || !pageSelect) return;
    setStatus('loading', t('Loading your pages…', 'Sayfalarınız yükleniyor…'));
    api(endpoint + '?status=publish&per_page=50&orderby=title&order=asc&context=edit&_fields=id,link,title,content')
      .then(function (response) {
        if (!response.ok) throw Error('pages');
        return response.json();
      })
      .then(function (rows) {
        if (!Array.isArray(rows)) throw Error('pages');
        pages = rows.map(function (row) {
          return {
            id: row.id,
            link: row.link,
            title: row.title && row.title.rendered ? row.title.rendered : row.link,
            content: row.content && typeof row.content.raw === 'string' ? row.content.raw : null,
          };
        });
        pageSelect.replaceChildren();
        var placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = t('Choose a page…', 'Bir sayfa seçin…');
        pageSelect.append(placeholder);
        pages.forEach(function (page) {
          var option = document.createElement('option');
          option.value = String(page.id);
          option.textContent = page.title;
          pageSelect.append(option);
        });
        setStatus('', pages.length ? '' : t('No published pages were found. Publish a page first.', 'Yayımlanmış sayfa bulunamadı. Önce bir sayfa yayımlayın.'));
      })
      .catch(function () {
        setStatus('error', t('Your pages could not be loaded. Reload the page and try again.', 'Sayfalarınız yüklenemedi. Sayfayı yenileyip tekrar deneyin.'));
      });
  }

  pageSelect?.addEventListener('change', paintPageState);

  function confirmation(title, description, confirmLabel, run) {
    var dialog = document.createElement('dialog');
    dialog.className = 'pwa-dialog';
    var heading = document.createElement('h2');
    heading.id = 'pwa-add-page-title';
    heading.textContent = title;
    var body = document.createElement('p');
    body.textContent = description;
    var bar = document.createElement('div');
    bar.className = 'pwa-toolbar';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'button';
    cancel.textContent = t('Cancel', 'İptal');
    var go = document.createElement('button');
    go.type = 'button';
    go.className = 'button button-primary';
    go.textContent = confirmLabel;
    dialog.setAttribute('aria-labelledby', heading.id);
    cancel.addEventListener('click', function () { dialog.close(); });
    go.addEventListener('click', function () { dialog.close(); run(); });
    dialog.addEventListener('close', function () { dialog.remove(); addConfirm?.focus(); }, { once: true });
    bar.append(cancel, go);
    dialog.append(heading, body, bar);
    rootScreen.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  addPreview?.addEventListener('click', function () {
    var page = currentPage();
    if (!page || !root.PursaeSitePreview) return;
    var label = document.querySelector('[name="install_label"]')?.value.trim() || t('Install app', 'Uygulamayı yükle');
    root.PursaeSitePreview.load(page.link);
    window.dispatchEvent(new CustomEvent('pwa:preview-add-button', {
      detail: {
        url: page.link,
        label: label,
        note: t('Preview only: the button is not on this page yet.', 'Yalnızca önizleme: düğme henüz bu sayfada değil.'),
      },
    }));
    setStatus('ready', t('Previewing this page with the install button. Nothing has been written.', 'Bu sayfa yükleme düğmesiyle önizleniyor. Hiçbir şey yazılmadı.'));
  });

  addConfirm?.addEventListener('click', function () {
    var page = currentPage();
    if (!page || !selectedValid()) return;
    var decision = lib.insertDecision({ valid: true, contains: lib.containsShortcode(page.content, shortcode), confirmed: true });
    if (decision !== 'insert') {
      paintPageState();
      return;
    }
    confirmation(
      t('Add the install button to this page?', 'Yükleme düğmesi bu sayfaya eklensin mi?'),
      t('“[title]” will get [shortcode] appended at the end. Nothing is removed and no other page changes.',
        '“[title]” sayfasının sonuna [shortcode] eklenecek. Hiçbir şey kaldırılmaz, başka sayfa değişmez.')
        .replace('[title]', page.title).replace('[shortcode]', shortcode),
      t('Add button to page', 'Düğmeyi sayfaya ekle'),
      function () { write(page); },
    );
  });

  async function write(page) {
    if (!page) return;
    if (addConfirm) addConfirm.disabled = true;
    setStatus('working', t('Adding the button…', 'Düğme ekleniyor…'));
    try {
      var content = lib.appendShortcode(page.content, shortcode);
      if (content === page.content) throw Error('nochange');
      var endpoint = pagesEndpoint() + '/' + page.id;
      var response = await api(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content }),
      });
      if (response.status === 401 || response.status === 403) { token = undefined; throw Error('permission'); }
      if (!response.ok) throw Error('write');
      var updated = await response.json();
      page.content = updated && updated.content && typeof updated.content.raw === 'string' ? updated.content.raw : content;
      if (lib.containsShortcode(page.content, shortcode)) {
        setStatus('done', t('The install button was added to “' + page.title + '”. Open the page to check where it sits.',
          'Yükleme düğmesi “' + page.title + '” sayfasına eklendi. Nerede durduğunu görmek için sayfayı açın.'));
      } else {
        // The write answered 200 but the stored content does not contain the
        // shortcode (a filter removed it): say so instead of claiming success.
        setStatus('error', t('The page was saved, but the install button is not in it. Check the page in the editor.',
          'Sayfa kaydedildi ancak içinde yükleme düğmesi yok. Sayfayı editörde kontrol edin.'));
      }
    } catch (error) {
      setStatus('error', error.message === 'permission'
        ? t('Your session or edit permission could not be verified. Reload the page and try again.', 'Oturum veya düzenleme izni doğrulanamadı. Sayfayı yenileyip tekrar deneyin.')
        : t('The button could not be added. Nothing was changed; try again or use the editor block.', 'Düğme eklenemedi. Hiçbir şey değişmedi; tekrar deneyin veya editör bloğunu kullanın.'));
    } finally {
      // The success/failure message stays; only the action states change.
      syncButtons();
    }
  }

  // --------------------------------------------------------------- wiring
  var scheduled = false;
  function scheduleThumbs() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      paintTemplate();
      if (thumbsDrawn) drawThumbs();
    });
  }
  host.addEventListener('input', scheduleThumbs);
  host.addEventListener('change', scheduleThumbs);
  rootScreen.addEventListener('input', function () { paintMode(); });

  root.PursaeInstallationAdmin = {
    mode: modeValue,
    template: templateValue,
    addPage: { status: function () { return pageStatus ? pageStatus.dataset.state : ''; }, pages: function () { return pages; } },
    shortcode: shortcode,
  };

  paintMode();
  paintTemplate();
  renumber();
  drawThumbs();
  loadPages();
})(globalThis);
