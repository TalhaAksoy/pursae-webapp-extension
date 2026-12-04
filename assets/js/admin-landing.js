// Web App Studio — Phase 4 "Landing page" tab (admin only).
//
// Loaded lazily by assets/js/admin.js only when #pwa-landing-admin is on the
// plugin page (ARCHITECTURE §10.4). It adds what the server cannot do without
// posts:read:
//   * verification of the configured page through the admin's own core REST
//     session (GET /wp/v2/pages?slug=…) including "contains the shortcode/block";
//   * the explicit, confirmed "Create landing page" action (POST /wp/v2/pages
//     with status draft and only the shortcode as content);
//   * Copy URL and template preview switching, and the FAQ/highlight editors.
//
// It never edits or deletes a page. The server stores the path and
// landing.owned_page_id and renders the "Edit page" link.
(() => {
  'use strict';
  const root = document.querySelector('#pwa-landing-admin');
  if (!root) return;
  const screen = document.querySelector('#pwa-admin-screen');
  const lib = globalThis.PursaeLandingLib;
  const media = globalThis.pursaeMediaURL?.create({
    home: screen?.dataset.pwaHome, uploads: screen?.dataset.pwaUploads, rest: screen?.dataset.pwaRest,
  });
  if (!lib || !media || !media.rest) return;
  const t = (en, tr) => root.dataset.pwaLang === 'tr' ? tr : en;
  const $ = selector => root.querySelector(selector);
  const form = screen?.closest('form') || root.closest('form');

  const pathInput = $('#pwa_landing_path');
  const slugInput = $('#pwa-landing-slug');
  const ownedInput = $('#pwa-landing-owned-page-id');
  const status = $('#pwa-landing-page-status');
  const checkButton = $('#pwa-landing-check');
  const copyButton = $('#pwa-landing-copy');
  const createButton = $('#pwa-landing-create');
  const faqRows = [...root.querySelectorAll('[data-faq-row]')];
  const faqAdd = $('#pwa-landing-faq-add');

  const setStatus = (state, text) => {
    if (!status) return;
    status.dataset.state = state || '';
    status.textContent = text;
  };

  // ---- REST (the administrator's session + the plugin page's nonce) --------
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
  function pagesURL(slug) {
    return lib.pagesEndpoint(media.rest) + '?slug=' + encodeURIComponent(slug)
      + '&context=edit&status=any&_fields=id,link,status,content';
  }
  const slash = value => String(value || '').replace(/\/+$/, '') + '/';
  function absolutePageURL(path) {
    try {
      const base = new URL(media.home);
      return base.origin + (path.startsWith('/') ? path : '/' + path);
    } catch { return ''; }
  }

  // ---- page verification ---------------------------------------------------
  const MESSAGES = {
    found: () => t('The page was found and its content contains the landing block or shortcode.', 'Sayfa bulundu ve içeriğinde açılış bloğu veya kısa kodu var.'),
    not_found: () => t('No page with this path was found. Check the path, or create the page first.', 'Bu yolda bir sayfa bulunamadı. Yolu kontrol edin veya önce sayfayı oluşturun.'),
    missing_shortcode: () => t('The page was found, but it does not contain the landing block or [pursae_web_app_landing] shortcode, so the landing page will not appear.', 'Sayfa bulundu ancak açılış bloğunu veya [pursae_web_app_landing] kısa kodunu içermiyor; bu yüzden açılış sayfası görünmez.'),
    not_public: () => t('The page was found but it is not published, so visitors cannot see it yet.', 'Sayfa bulundu ancak yayımlanmadığı için ziyaretçiler henüz göremez.'),
    invalid: () => t('Enter a same-site path such as /app/.', 'Örneğin /app/ gibi site içi bir yol girin.'),
    http: code => t('The page could not be checked (HTTP ' + code + '). Reload the page and try again.', 'Sayfa kontrol edilemedi (HTTP ' + code + '). Sayfayı yenileyip tekrar deneyin.'),
    error: () => t('The page could not be checked. Your session may have expired; reload the page and try again.', 'Sayfa kontrol edilemedi. Oturumunuz sona ermiş olabilir; sayfayı yenileyip tekrar deneyin.'),
  };

  async function checkPage(verbose) {
    const path = (pathInput?.value || '').trim();
    const slug = lib.slugFromPath(path) || lib.slug(slugInput?.value);
    if (!slug) { if (verbose) setStatus('warn', MESSAGES.invalid()); return null; }
    setStatus('', t('Checking the page…', 'Sayfa kontrol ediliyor…'));
    try {
      const response = await api(pagesURL(slug));
      if (!response.ok) { setStatus('error', MESSAGES.http(response.status)); return null; }
      const result = lib.parsePages(await response.json());
      const message = lib.pageMessage(result);
      let text = MESSAGES[message.key]();
      if (message.key === 'found') {
        const url = absolutePageURL(path);
        if (url) text += ' ' + url;
      }
      setStatus(message.state, text);
      return result;
    } catch {
      setStatus('error', MESSAGES.error());
      return null;
    }
  }

  // ---- copy URL ------------------------------------------------------------
  async function copyPageURL() {
    const path = (pathInput?.value || '').trim();
    const url = absolutePageURL(path);
    if (!url) { setStatus('warn', MESSAGES.invalid()); return; }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('ok', t('Copied: ', 'Kopyalandı: ') + url);
    } catch {
      // Clipboard permission can be denied; show the URL so it stays copyable.
      setStatus('warn', url);
    }
  }

  // ---- confirm dialog ------------------------------------------------------
  function confirmDialog({ title, body, confirm, action }) {
    if (typeof document.createElement !== 'function') { if (action) action(); return; }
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
  }

  // ---- create landing page -------------------------------------------------
  async function createPage() {
    const slug = lib.slug(slugInput?.value);
    if (!slug) {
      setStatus('error', t('Use a slug with lowercase letters, digits and single hyphens.', 'Küçük harf, rakam ve tek tireden oluşan bir kısa ad kullanın.'));
      slugInput?.focus();
      return;
    }
    confirmDialog({
      title: t('Create a landing page?', 'Açılış sayfası oluşturulsun mu?'),
      body: t('A draft page with the slug "' + slug + '" and only the landing shortcode as content is created through your own session. You can edit or delete it in Pursae later; this plugin never changes it again.', 'Kendi oturumunuzla, "' + slug + '" kısa adlı ve içeriği yalnızca açılış kısa kodu olan bir taslak sayfa oluşturulur. Daha sonra Pursae’de düzenleyebilir veya silebilirsiniz; bu eklenti sayfayı bir daha değiştirmez.'),
      confirm: t('Create page', 'Sayfayı oluştur'),
      action: async () => {
        createButton.disabled = true;
        setStatus('', t('Creating the page…', 'Sayfa oluşturuluyor…'));
        try {
          // Pre-check: refuse a slug that already exists (the POST would also
          // fail, but the pre-check gives a clear message before anything is
          // attempted).
          const existing = await api(pagesURL(slug));
          if (!existing.ok) { setStatus('error', MESSAGES.http(existing.status)); return; }
          const found = lib.parsePages(await existing.json());
          if (found.found) {
            setStatus('warn', t('A page with this slug already exists. Edit it and add the landing block or shortcode instead.', 'Bu kısa ada sahip bir sayfa zaten var. Onu düzenleyip açılış bloğunu veya kısa kodunu ekleyin.'));
            return;
          }
          const response = await api(lib.pagesEndpoint(media.rest), {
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
              : MESSAGES.http(response.status));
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
          setStatus('ok', t('Draft page created. Saving the landing settings…', 'Taslak sayfa oluşturuldu. Açılış ayarları kaydediliyor…'));
          // Persist path + owned id through the normal, validated draft save.
          const save = form && form.querySelector('button[name="pwa_action"][value="save"]');
          if (save) form.requestSubmit(save);
          else setStatus('warn', t('The page was created. Save the draft to store its path.', 'Sayfa oluşturuldu. Yolunu saklamak için taslağı kaydedin.'));
        } catch {
          setStatus('error', MESSAGES.error());
        } finally {
          createButton.disabled = false;
        }
      },
    });
  }

  // ---- template preview + editors -----------------------------------------
  function syncPreviews() {
    const checked = root.querySelector('input[name="landing_template"]:checked');
    const selected = checked?.value || 'minimal';
    for (const preview of root.querySelectorAll('[data-pwa-landing-preview]')) {
      preview.hidden = preview.dataset.pwaLandingPreview !== selected;
    }
  }

  const faqInputs = row => [...row.querySelectorAll('input')];
  function swapRows(a, b) {
    if (!a || !b) return;
    const left = faqInputs(a);
    const right = faqInputs(b);
    left.forEach((input, index) => {
      const other = right[index];
      if (!other) return;
      const value = input.value;
      input.value = other.value;
      other.value = value;
    });
    // The shared form tracks changes through input events; without one the Save
    // button stays disabled and a reorder would look lost.
    for (const input of [...left, ...right]) input.dispatchEvent(new Event('input', { bubbles: true }));
    (a.hidden ? b : a).querySelector('input')?.focus();
  }
  for (const row of faqRows) {
    const index = faqRows.indexOf(row);
    row.querySelector('.pwa-faq-up')?.addEventListener('click', () => swapRows(row, faqRows[index - 1]));
    row.querySelector('.pwa-faq-down')?.addEventListener('click', () => swapRows(row, faqRows[index + 1]));
    row.querySelector('.pwa-faq-remove')?.addEventListener('click', () => {
      for (const input of faqInputs(row)) { input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); }
      row.hidden = true;
      if (faqAdd) faqAdd.hidden = !faqRows.some(entry => entry.hidden);
      const next = faqRows.find(entry => !entry.hidden);
      next?.querySelector('input')?.focus();
    });
  }
  // Empty state: keep the first empty question visible (so the form explains
  // itself) and hide the remaining empty rows until "Add question" or until the
  // previous row gets content. Invalid rows always stay visible.
  let seenEmpty = false;
  for (const row of faqRows) {
    if (row.classList.contains('pwa-field-invalid')) continue;
    if ([...row.querySelectorAll('input')].some(input => input.value.trim())) continue;
    if (seenEmpty) row.hidden = true;
    else seenEmpty = true;
  }
  for (const row of faqRows) {
    row.addEventListener('input', () => {
      if (![...row.querySelectorAll('input')].some(input => input.value.trim())) return;
      const next = faqRows.find(entry => entry.hidden && faqRows.indexOf(entry) > faqRows.indexOf(row));
      if (next) next.hidden = false;
      if (faqAdd) faqAdd.hidden = !faqRows.some(entry => entry.hidden);
    });
  }
  if (faqAdd) faqAdd.hidden = !faqRows.some(entry => entry.hidden);
  faqAdd?.addEventListener('click', () => {
    const row = faqRows.find(entry => entry.hidden);
    if (!row) return;
    row.hidden = false;
    faqAdd.hidden = !faqRows.some(entry => entry.hidden);
    row.querySelector('input')?.focus();
    row.querySelector('input')?.dispatchEvent(new Event('input', { bubbles: true }));
  });

  const benefitInputs = [...root.querySelectorAll('[data-pwa-benefit]')]
    .map(button => button.closest('.pwa-benefit-row')?.querySelector('input'))
    .filter(Boolean);
  const swapValues = (a, b) => { if (a && b) { const value = a.value; a.value = b.value; b.value = value; } };
  for (const button of root.querySelectorAll('[data-pwa-benefit]')) {
    const row = button.closest('.pwa-benefit-row');
    const input = row?.querySelector('input');
    const index = benefitInputs.indexOf(input);
    button.addEventListener('click', () => {
      if (!input) return;
      if (button.classList.contains('pwa-benefit-up')) swapValues(input, benefitInputs[index - 1]);
      else if (button.classList.contains('pwa-benefit-down')) swapValues(input, benefitInputs[index + 1]);
      else if (button.classList.contains('pwa-benefit-remove')) input.value = '';
      benefitInputs[index - 1]?.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  for (const radio of root.querySelectorAll('input[name="landing_template"]')) {
    radio.addEventListener('change', syncPreviews);
  }
  syncPreviews();

  // Default the slug helper to the path currently configured, never to "/".
  if (slugInput && (!slugInput.value || slugInput.value === 'app')) {
    const fromPath = lib.slugFromPath(pathInput?.value || '');
    if (fromPath) slugInput.value = fromPath;
  }

  checkButton?.addEventListener('click', () => void checkPage(true));
  copyButton?.addEventListener('click', () => void copyPageURL());
  createButton?.addEventListener('click', () => void createPage());
  pathInput?.addEventListener('change', () => void checkPage(false));
  // One verification on load: the page is already stored, so this never creates
  // or changes anything.
  if ((pathInput?.value || '').trim()) void checkPage(false);
})();
