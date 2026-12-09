// Web App Studio — Share & Promote: the App download page feature (admin only).
//
// Loaded lazily by assets/js/admin.js only when #pwa-landing-admin renders.
// It adds what the server cannot do without posts:read:
//   * does the page answer, and does it contain the landing component — the
//     same rule as the phase-1 landing destination check
//     (assets/js/admin-live-check.js), shared through assets/js/share-lib.js;
//   * whether the address is free, owned or used by another page (authenticated
//     core REST wp/v2/pages?slug=…);
//   * the explicit, confirmed Create page, Connect existing page and Publish
//     page actions. It never edits or deletes a page.
(() => {
  'use strict';
  const root = document.querySelector('#pwa-landing-admin');
  if (!root) return;
  const screen = document.querySelector('#pwa-admin-screen');
  const lib = globalThis.PursaeLandingLib;
  const share = globalThis.PursaeShareLib;
  const media = globalThis.pursaeMediaURL?.create({
    home: screen?.dataset.pwaHome, uploads: screen?.dataset.pwaUploads, rest: screen?.dataset.pwaRest,
  });
  if (!lib || !share || !media || !media.rest) return;
  const t = (en, tr) => root.dataset.pwaLang === 'tr' ? tr : en;
  const $ = selector => root.querySelector(selector);
  const form = screen?.closest('form') || root.closest('form');

  const pathInput = $('#pwa_landing_path');
  const slugInput = $('#pwa-landing-slug');
  const ownedInput = $('#pwa-landing-owned-page-id');
  const status = $('#pwa-landing-page-status');
  const addressStatus = $('#pwa-landing-address-status');
  const lifecycle = $('#pwa-landing-lifecycle');
  const verifyNote = $('#pwa-landing-verify-note');

  const setStatus = (state, text) => {
    if (!status) return;
    status.dataset.state = state || '';
    status.textContent = text;
  };
  const setAddress = (state, text) => {
    if (!addressStatus) return;
    addressStatus.dataset.state = state || '';
    addressStatus.textContent = text;
  };

  // ---- REST (the administrator's session + the page nonce) ----------------
  let token;
  async function nonce() {
    if (token) return token;
    const response = await fetch(media.adminAjax('rest-nonce'), {
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    });
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce');
    token = text;
    return token;
  }
  async function api(url, options) {
    const headers = Object.assign({ 'X-WP-Nonce': await nonce() }, (options && options.headers) || {});
    return fetch(url, Object.assign({ credentials: 'same-origin', redirect: 'error', cache: 'no-store' }, options, { headers }));
  }
  function pagesEndpoint() { return lib.pagesEndpoint(media.rest); }
  function pagesURL(slug) {
    return pagesEndpoint() + '?slug=' + encodeURIComponent(slug)
      + '&context=edit&status=any&_fields=id,link,status,slug,content';
  }
  function absolutePageURL(path) {
    try {
      const base = new URL(media.home);
      return base.origin + (path.startsWith('/') ? path : '/' + path);
    } catch { return ''; }
  }

  // ---- lifecycle ------------------------------------------------------------
  const LABELS = {
    published: () => t('Published', 'Yayında'),
    missing: () => t('Missing/deleted', 'Eksik/silinmiş'),
    'lacks-component': () => t('Page lacks the app component', 'Sayfada uygulama bileşeni yok'),
    taken: () => t('Address used by another page', 'Adres başka bir sayfa tarafından kullanılıyor'),
  };
  // R-b: reason text can name the address a redirect ends at. The message is a
  // starting point for one paste, never an automatic write: the draft keeps the
  // address the owner typed until they save the suggested one.
  let redirectHint = '';
  const REASONS = {
    missing: () => (redirectHint
      ? t('The page redirects to ' + redirectHint + ' — use that address.', 'Sayfa ' + redirectHint + ' adresine yönlendiriyor — o adresi kullanın.')
      : t('The page did not answer, so visitors cannot reach the download page yet.', 'Sayfa yanıt vermedi; ziyaretçiler indirme sayfasına henüz ulaşamıyor.')),
    'lacks-component': () => t('The page answers but has no landing section. Add the block or the [pursae_web_app_landing] shortcode in the page editor.', 'Sayfa yanıt veriyor ama açılış bölümü yok. Sayfa düzenleyicisinde bloğu veya [pursae_web_app_landing] kısa kodunu ekleyin.'),
    taken: () => t('Another page already uses this address.', 'Bu adresi başka bir sayfa kullanıyor.'),
    published: () => t('The browser check confirmed that the page answers with the landing component.', 'Tarayıcı kontrolü, sayfanın açılış bileşeniyle yanıt verdiğini doğruladı.'),
  };

  function paintLifecycle(state, reason) {
    if (!lifecycle) return;
    const current = lifecycle.querySelector('strong');
    const text = LABELS[state];
    if (current && text) current.textContent = text();
    lifecycle.dataset.pwaLifecycle = state;
    lifecycle.classList.remove('pwa-ok', 'pwa-warn', 'pwa-quiet', 'pwa-error');
    lifecycle.classList.add(state === 'published' ? 'pwa-ok' : 'pwa-warn');
    let attention = lifecycle.querySelector('.pwa-lifecycle-attention');
    if (!attention) {
      attention = document.createElement('span');
      attention.className = 'pwa-lifecycle-attention';
      lifecycle.append(attention);
    }
    const sentence = reason || '';
    attention.textContent = state === 'published' ? '' : t('Needs attention: ', 'Dikkat: ') + sentence;
    if (verifyNote) verifyNote.textContent = state === 'published' ? REASONS.published() : '';
  }

  // verifyPage runs the ONE landing destination rule: one anonymous same-origin
  // GET that follows redirects (the final address is part of the answer) and
  // must answer 200 with the landing marker.
  async function verifyPage() {
    if (!lifecycle) return;
    const expected = lifecycle.dataset.pwaVerifyLanding;
    if (!expected) return;
    const marker = lifecycle.dataset.pwaMarker || 'data-pwa-landing-template';
    if (verifyNote) verifyNote.textContent = t('Checking the page…', 'Sayfa kontrol ediliyor…');
    let outcome = 'unreachable';
    let finalURL = expected;
    try {
      const response = await fetch(expected, {
        method: 'GET', mode: 'same-origin', credentials: 'omit', cache: 'no-cache',
        redirect: 'follow', referrerPolicy: 'no-referrer',
      });
      finalURL = response.url || expected;
      const body = response.ok ? await response.text() : '';
      outcome = share.landingOutcome({
        status: response.status,
        finalURL,
        expected,
        hasMarker: body.includes(marker),
      });
    } catch { outcome = 'unreachable'; }
    const next = share.landingState(lifecycle.dataset.pwaLifecycle, outcome);
    // R-b: a trailing-slash or case-only normalisation is the same destination,
    // so the framed page still loads. A real redirect keeps the draft address
    // (nothing is rewritten) and the reason names the address to paste.
    const sameAddress = share.sameAddress(finalURL, expected);
    redirectHint = sameAddress ? '' : (share.redirectAddress(expected, finalURL) || '');
    // Only frame the real page when it answers with the component; otherwise the
    // home page carries the draft (framing a 404 page would only show the 404).
    if (next === 'published' && sameAddress) globalThis.PursaeSitePreview?.load(expected);
    // A redirect or a 404 is a missing destination; the reason differs.
    paintLifecycle(next, (REASONS[next] || REASONS.missing)());
    if (next !== 'published') {
      setStatus('warn', t('The page check did not pass. ', 'Sayfa kontrolü geçmedi. ') + (REASONS[next] || REASONS.missing)());
    } else {
      setStatus('ok', t('The page answers with the landing component. Nothing was changed.', 'Sayfa açılış bileşeniyle yanıt veriyor. Hiçbir şey değiştirilmedi.'));
    }
  }

  // ---- address availability ------------------------------------------------
  async function checkAddress(verbose) {
    const path = (pathInput?.value || '').trim();
    const slug = share.pageSlug(path) || lib.slug(slugInput?.value);
    if (!slug) { if (verbose) setAddress('warn', t('Enter a same-site path such as /app/.', 'Örneğin /app/ gibi site içi bir yol girin.')); return null; }
    setAddress('', t('Checking the address…', 'Adres kontrol ediliyor…'));
    try {
      const response = await api(pagesURL(slug));
      if (!response.ok) { setAddress('error', t('The address could not be checked (HTTP ' + response.status + ').', 'Adres kontrol edilemedi (HTTP ' + response.status + ').')); return null; }
      const rows = await response.json();
      const state = share.availability(rows, slug, ownedInput?.value);
      const url = absolutePageURL(path);
      if (state === 'taken') {
        setAddress('warn', t('Another page already uses this address: ', 'Bu adresi başka bir sayfa kullanıyor: ') + url);
        setStatus('warn', t('Another page already uses this address. Connect existing page binds it without changing it; Create page is refused.', 'Bu adresi başka bir sayfa kullanıyor. Var olan sayfayı bağla onu değiştirmeden bağlar; Sayfa oluştur reddedilir.'));
      } else if (state === 'owned') {
        setAddress('ok', t('This is the page the plugin created: ', 'Bu, eklentinin oluşturduğu sayfa: ') + url);
        setStatus('ok', t('The page was found and belongs to this app. Nothing was changed.', 'Sayfa bulundu ve bu uygulamaya ait. Hiçbir şey değiştirilmedi.'));
      } else {
        setAddress('ok', t('This address is free. Create page adds one draft page here.', 'Bu adres boş. Sayfa oluştur burada bir taslak sayfa ekler.') + ' ' + url);
        setStatus('warn', t('No page with this path was found. Check the path, or create the page first.', 'Bu yolda bir sayfa bulunamadı. Yolu kontrol edin veya önce sayfayı oluşturun.'));
      }
      return { state, rows, url };
    } catch {
      setAddress('error', t('The address could not be checked. Reload the page and try again.', 'Adres kontrol edilemedi. Sayfayı yenileyip tekrar deneyin.'));
      return null;
    }
  }

  // ---- confirmation dialog -------------------------------------------------
  function confirmDialog({ title, body, confirm, action }) {
    const dialog = document.createElement('dialog');
    dialog.className = 'pwa-help';
    const heading = document.createElement('h2');
    heading.textContent = title;
    heading.id = 'pwa-landing-confirm-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const paragraph = document.createElement('p');
    paragraph.textContent = body;
    const bar = document.createElement('div');
    bar.className = 'pwa-toolbar';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'button';
    cancel.textContent = t('Cancel', 'İptal');
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'button button-primary';
    go.textContent = confirm;
    cancel.addEventListener('click', () => dialog.close());
    go.addEventListener('click', () => { dialog.close(); action(); });
    bar.append(cancel, go);
    dialog.append(heading, paragraph, bar);
    root.append(dialog);
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    cancel.focus();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
  }

  function saveDraft() {
    const save = form && form.querySelector('button[name="pwa_action"][value="save"]');
    if (save) { form.requestSubmit(save); return true; }
    return false;
  }

  // ---- create page ---------------------------------------------------------
  async function createPage() {
    const slug = lib.slug(slugInput?.value);
    if (!slug) {
      setStatus('error', t('Use a slug with lowercase letters, digits and single hyphens.', 'Küçük harf, rakam ve tek tireden oluşan bir kısa ad kullanın.'));
      slugInput?.focus();
      return;
    }
    confirmDialog({
      title: t('Create the app download page?', 'Uygulama indirme sayfası oluşturulsun mu?'),
      body: t('A draft page with the slug "' + slug + '" and only the landing shortcode as content is created through your own session. You can edit or delete it later; this plugin never changes it again.', 'Kendi oturumunuzla, "' + slug + '" kısa adlı ve içeriği yalnızca açılış kısa kodu olan bir taslak sayfa oluşturulur. Daha sonra düzenleyebilir veya silebilirsiniz; bu eklenti sayfayı bir daha değiştirmez.'),
      confirm: t('Create page', 'Sayfayı oluştur'),
      action: async () => {
        const button = $('#pwa-landing-create');
        if (button) button.disabled = true;
        setStatus('', t('Creating the page…', 'Sayfa oluşturuluyor…'));
        try {
          const existing = await api(pagesURL(slug));
          if (!existing.ok) { setStatus('error', t('The page could not be created (HTTP ' + existing.status + ').', 'Sayfa oluşturulamadı (HTTP ' + existing.status + ').')); return; }
          const found = await existing.json();
          if (Array.isArray(found) && found.length) {
            setStatus('warn', t('A page with this slug already exists. Use Connect existing page instead.', 'Bu kısa ada sahip bir sayfa zaten var. Bunun yerine Var olan sayfayı bağla kullanın.'));
            return;
          }
          const response = await api(pagesEndpoint(), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: t('App', 'Uygulama'),
              slug,
              status: 'draft',
              content: '[pursae_web_app_landing]',
            }),
          });
          if (!response.ok) {
            setStatus('error', response.status === 400 || response.status === 409
              ? t('The page was refused, usually because the slug already exists. Nothing was created.', 'Sayfa reddedildi; genellikle kısa ad zaten var. Hiçbir şey oluşturulmadı.')
              : t('The page could not be created (HTTP ' + response.status + '). Nothing was created.', 'Sayfa oluşturulamadı (HTTP ' + response.status + '). Hiçbir şey oluşturulmadı.'));
            return;
          }
          const page = await response.json();
          const id = Number(page?.id);
          const path = lib.pathForSlug(slug, lib.pathPrefix(media.rest));
          if (!Number.isFinite(id) || id <= 0 || !path) {
            setStatus('error', t('The page response could not be read. Check the Pages list before trying again.', 'Sayfa yanıtı okunamadı. Tekrar denemeden önce Sayfalar listesini kontrol edin.'));
            return;
          }
          if (pathInput) pathInput.value = path;
          if (ownedInput) ownedInput.value = String(id);
          setStatus('ok', t('Draft page created. Saving the page settings…', 'Taslak sayfa oluşturuldu. Sayfa ayarları kaydediliyor…'));
          saveDraft();
        } catch {
          setStatus('error', t('The page could not be created. Your session may have expired; reload the page and try again.', 'Sayfa oluşturulamadı. Oturumunuz sona ermiş olabilir; sayfayı yenileyip tekrar deneyin.'));
        } finally {
          if (button) button.disabled = false;
        }
      },
    });
  }

  // ---- connect an existing page -------------------------------------------
  async function connectPage() {
    const path = (pathInput?.value || '').trim();
    const slug = share.pageSlug(path) || lib.slug(slugInput?.value);
    if (!slug) { setStatus('warn', t('Enter the page address first.', 'Önce sayfa adresini girin.')); return; }
    setStatus('', t('Looking up the page…', 'Sayfa aranıyor…'));
    try {
      const response = await api(pagesURL(slug));
      if (!response.ok) { setStatus('error', t('The page could not be looked up (HTTP ' + response.status + ').', 'Sayfa aranamadı (HTTP ' + response.status + ').')); return; }
      const rows = await response.json();
      const page = Array.isArray(rows) ? rows[0] : null;
      if (!page) {
        setStatus('warn', t('No page answers at this address. Create page adds one, or pick another address.', 'Bu adreste bir sayfa yok. Sayfa oluştur bir tane ekler veya başka bir adres seçin.'));
        return;
      }
      const content = page.content && typeof page.content.raw === 'string' ? page.content.raw : '';
      const hasComponent = lib.containsLanding(content);
      confirmDialog({
        title: t('Connect this page?', 'Bu sayfa bağlansın mı?'),
        body: t('“' + (page.title?.raw || page.slug) + '” will be used as the app download page. Nothing on the page is changed.' +
          (hasComponent ? '' : ' The page does not contain the landing block or shortcode yet; add it in the editor so visitors see the download page.'),
          '“' + (page.title?.raw || page.slug) + '” uygulama indirme sayfası olarak kullanılacak. Sayfada hiçbir şey değiştirilmez.' +
          (hasComponent ? '' : ' Sayfada henüz açılış bloğu veya kısa kodu yok; ziyaretçilerin indirme sayfasını görmesi için editörde ekleyin.')),
        confirm: t('Connect page', 'Sayfayı bağla'),
        action: () => {
          if (pathInput) pathInput.value = lib.pathForSlug(page.slug, lib.pathPrefix(media.rest));
          if (ownedInput) ownedInput.value = String(page.id);
          setStatus(hasComponent ? 'ok' : 'warn', hasComponent
            ? t('Page connected. Saving the settings…', 'Sayfa bağlandı. Ayarlar kaydediliyor…')
            : t('Page connected, but it lacks the landing block or shortcode. Saving…', 'Sayfa bağlandı ancak açılış bloğu veya kısa kodu yok. Kaydediliyor…'));
          saveDraft();
        },
      });
    } catch {
      setStatus('error', t('The page could not be looked up. Reload the page and try again.', 'Sayfa aranamadı. Sayfayı yenileyip tekrar deneyin.'));
    }
  }

  // ---- publish the owned page (explicit confirm) --------------------------
  async function publishPage() {
    const id = Number(ownedInput?.value || 0);
    if (!id) return;
    // "If core REST allows it for this user" — describe the request honestly,
    // then confirm. A refused request says so and changes nothing.
    confirmDialog({
      title: t('Publish this page?', 'Bu sayfa yayımlansın mı?'),
      body: t('The page will be published through your own session (core REST). Its content is not changed. If your account may not publish pages, nothing happens.', 'Sayfa kendi oturumunuzla (çekirdek REST) yayımlanır. İçeriği değiştirilmez. Hesabınız sayfa yayımlayamıyorsa hiçbir şey olmaz.'),
      confirm: t('Publish page', 'Sayfayı yayımla'),
      action: async () => {
        setStatus('', t('Publishing the page…', 'Sayfa yayımlanıyor…'));
        try {
          const response = await api(pagesEndpoint() + '/' + id, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'publish' }),
          });
          if (response.status === 401 || response.status === 403) {
            setStatus('error', t('Your account may not publish this page. Nothing was changed; publish it in the page editor.', 'Hesabınız bu sayfayı yayımlayamıyor. Hiçbir şey değişmedi; sayfa düzenleyicisinden yayımlayın.'));
            return;
          }
          if (!response.ok) {
            setStatus('error', t('The page could not be published (HTTP ' + response.status + '). Nothing was changed.', 'Sayfa yayımlanamadı (HTTP ' + response.status + '). Hiçbir şey değişmedi.'));
            return;
          }
          setStatus('ok', t('The page is published. Saving the page settings…', 'Sayfa yayımlandı. Sayfa ayarları kaydediliyor…'));
          saveDraft();
        } catch {
          setStatus('error', t('The page could not be published. Reload the page and try again.', 'Sayfa yayımlanamadı. Sayfayı yenileyip tekrar deneyin.'));
        }
      },
    });
  }

  // ---- rows (highlights and questions) ------------------------------------
  const benefitList = $('#pwa-landing-benefit-rows');
  const benefitTemplate = $('#pwa-landing-benefit-template');
  const faqList = $('#pwa-landing-faq-rows');
  const faqTemplate = $('#pwa-landing-faq-template');

  function shapeRow(row, kind, index) {
    for (const input of row.querySelectorAll('input, textarea')) {
      const base = input.getAttribute('data-pwa-name') || (kind === 'faq'
        ? (input.classList.contains('pwa-faq-a') ? 'landing_faq_a_' : 'landing_faq_q_')
        : 'landing_benefit_');
      input.setAttribute('data-pwa-name', base);
      input.setAttribute('name', base + index);
      input.id = 'pwa_' + base + index;
    }
    for (const button of row.querySelectorAll('[data-pwa-benefit]')) button.setAttribute('data-pwa-benefit', String(index));
    for (const button of row.querySelectorAll('[data-faq]')) button.setAttribute('data-faq', String(index));
    return row;
  }

  function renumber(list, kind) {
    if (!list) return;
    [...list.children].forEach((row, i) => shapeRow(row, kind, i + 1));
  }

  function rowOf(node) { return node.closest('.pwa-benefit-row, .pwa-landing-faq-row'); }
  function rowList(row) { return row.closest('#pwa-landing-benefit-rows, #pwa-landing-faq-rows'); }
  function rowKind(row) { return row.classList.contains('pwa-landing-faq-row') ? 'faq' : 'benefit'; }

  function swapRows(a, b) {
    if (!a || !b) return;
    const fields = row => [...row.querySelectorAll('input, textarea')];
    const left = fields(a); const right = fields(b);
    left.forEach((input, index) => {
      const other = right[index];
      if (!other) return;
      const value = input.value; input.value = other.value; other.value = value;
    });
    for (const input of [...left, ...right]) input.dispatchEvent(new Event('input', { bubbles: true }));
    b.querySelector('input')?.focus();
  }

  root.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest('[data-pwa-benefit], [data-faq]') : null;
    if (!button) return;
    if (button.matches('[data-pwa-add-benefit], [data-pwa-add-faq]')) return;
    const row = rowOf(button);
    if (!row) return;
    const list = rowList(row);
    if (!list) return;
    const rows = [...list.children];
    const index = rows.indexOf(row);
    if (button.classList.contains('pwa-benefit-up') || button.classList.contains('pwa-faq-up')) swapRows(row, rows[index - 1]);
    else if (button.classList.contains('pwa-benefit-down') || button.classList.contains('pwa-faq-down')) swapRows(row, rows[index + 1]);
    else {
      row.remove();
      renumber(list, rowKind(rows[0] || row));
      list.closest('fieldset')?.querySelector('[data-pwa-add-benefit], [data-pwa-add-faq]')?.focus();
    }
  });

  function addRow(template, list, kind) {
    if (!template || !list) return;
    const fragment = template.content.cloneNode(true);
    list.append(fragment);
    renumber(list, kind);
    const row = list.lastElementChild;
    row.querySelector('input')?.focus();
    row.querySelectorAll('input, textarea').forEach(input => input.dispatchEvent(new Event('input', { bubbles: true })));
  }
  $('#pwa-landing-benefit-add')?.addEventListener('click', () => addRow(benefitTemplate, benefitList, 'benefit'));
  $('#pwa-landing-faq-add')?.addEventListener('click', () => addRow(faqTemplate, faqList, 'faq'));

  // ---- template selection -------------------------------------------------
  function syncPreviews() {
    const checked = root.querySelector('input[name="landing_template"]:checked');
    const selected = checked?.value || 'minimal';
    for (const preview of root.querySelectorAll('[data-pwa-landing-preview]')) {
      preview.hidden = preview.dataset.pwaLandingPreview !== selected;
    }
    // The Site Preview renders the draft into the framed page on the next
    // change event; asking for it explicitly keeps the frame in step.
    globalThis.PursaeSitePreview?.reload();
  }
  for (const radio of root.querySelectorAll('input[name="landing_template"]')) radio.addEventListener('change', syncPreviews);
  syncPreviews();

  // Default the slug helper to the configured path, never to "/".
  if (slugInput) {
    const fromPath = share.pageSlug(pathInput?.value || '');
    if (fromPath && (!slugInput.value || slugInput.value === 'app')) slugInput.value = fromPath;
  }

  $('#pwa-landing-check')?.addEventListener('click', () => { void checkAddress(true); void verifyPage(); });
  $('#pwa-landing-copy')?.addEventListener('click', async () => {
    const url = absolutePageURL((pathInput?.value || '').trim());
    if (!url) { setStatus('warn', t('Enter a page address first.', 'Önce bir sayfa adresi girin.')); return; }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('ok', t('Copied: ', 'Kopyalandı: ') + url);
    } catch { setStatus('warn', url); }
  });
  $('#pwa-landing-create')?.addEventListener('click', () => void createPage());
  $('#pwa-landing-connect')?.addEventListener('click', () => void connectPage());
  $('#pwa-landing-publish-page')?.addEventListener('click', () => void publishPage());
  pathInput?.addEventListener('change', () => { void checkAddress(false); void verifyPage(); });

  // On load: verify the address (no write) and, for a published page, run the
  // one landing destination check.
  if ((pathInput?.value || '').trim()) void checkAddress(false);
  void verifyPage();
})();
