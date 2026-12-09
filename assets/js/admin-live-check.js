// Publish-tab "Check live website". admin_ui.go embeds the published snapshot
// in data-pwa-live-check, so this module never reads the draft and never takes
// a URL from a live response: every request uses a URL from that snapshot or a
// Media Library path inside it. Requests stay on this page's own origin, omit
// credentials and follow no redirects. Each URL is requested twice: once with
// the normal HTTP cache (what a returning visitor's browser has) and once with
// cache:'no-cache', which revalidates with the origin and any intermediary. No
// query-string cache buster is added. The result is public-response evidence
// only, never installation evidence.
(() => {
  'use strict';
  const root = document.querySelector('#pwa-admin-screen');
  if (!root || new URLSearchParams(location.search).get('page') !== 'pursae-web-app') return;
  const panel = root.querySelector('[data-pwa-live-check]');
  const button = root.querySelector('#pwa-live-check');
  const status = root.querySelector('#pwa-live-check-status');
  const results = root.querySelector('#pwa-live-check-results');
  if (!panel || !button || !status || !results) return;
  let snapshot;
  try { snapshot = JSON.parse(panel.dataset.pwaLiveCheck); } catch { return; }
  if (!snapshot || typeof snapshot !== 'object') return;

  // Bounds for one check run: a shared deadline, a per-request deadline, read
  // caps, a fixed image count and a row cap so a hostile or broken page cannot
  // grow this report.
  const LIMITS = Object.freeze({
    total: 20000, request: 5000, page: 512 * 1024, manifest: 256 * 1024,
    image: 1536 * 1024, images: 15, imageBytes: 6 * 1024 * 1024, rows: 60,
  });
  const MANIFEST_PATH = '/wp-json/pursae-web-app/v1/manifest';
  const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
  const IMAGE_TYPES = ['image/png', 'image/jpeg'];
  // The only query an uploads URL may carry: the Media Library's file version
  // (?v=, internal/config/config.go mediaVersion in the plugin). The same
  // pattern is enforced here, so the browser check accepts nothing the
  // published configuration could not contain.
  const IMAGE_VERSION = /^[A-Za-z0-9._-]{1,40}$/;
  // Response headers worth showing: the ones this host and Pursae Cache set
  // (X-WPGo-Cache, Age, ETag; internal/cache/middleware.go) plus the ones a
  // reverse proxy or CDN may add. Values are only ever displayed as text.
  const CACHE_HEADERS = [['cache-control', 'Cache-Control'], ['age', 'Age'], ['etag', 'ETag'],
    ['last-modified', 'Last-Modified'], ['date', 'Date'], ['x-cache', 'X-Cache'],
    ['cf-cache-status', 'CF-Cache-Status'], ['x-wpgo-cache', 'X-WPGo-Cache']];
  const OWNED_FIELDS = ['id', 'name', 'short_name', 'description', 'start_url', 'scope', 'display', 'orientation',
    'theme_color', 'background_color', 'lang', 'dir', 'icons', 'screenshots', 'prefer_related_applications', 'categories', 'shortcuts'];
  const t = (en, tr) => root.dataset.lang === 'tr' ? tr : en;
  const decodeImage = typeof createImageBitmap === 'function' ? createImageBitmap : null;
  const decoder = new TextDecoder();

  const relTokens = value => String(value == null ? '' : value).toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);

  function parseSizes(value) {
    const match = /^(\d{1,5})x(\d{1,5})$/.exec(String(value == null ? '' : value).trim().toLowerCase());
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    return width && height ? {width, height} : null;
  }

  // Real dimensions from the PNG IHDR or JPEG SOF header, so a decode only runs
  // after the bytes themselves are known to be a bounded PNG or JPEG.
  function dimensions(bytes) {
    if (bytes.length < 4) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
      && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
      return {mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20)};
    }
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    for (let i = 2; i + 4 < bytes.length;) {
      if (view.getUint8(i++) !== 0xff) return null;
      while (i < bytes.length && view.getUint8(i) === 0xff) i++;
      if (i + 2 >= bytes.length) return null;
      const marker = view.getUint8(i++);
      if (marker === 0xda || marker === 0xd9) return null;
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
        return {mime: 'image/jpeg', height: view.getUint16(i + 3), width: view.getUint16(i + 5)};
      }
      i += length;
    }
    return null;
  }

  // Parsing happens in a detached <template>: its contents have no browsing
  // context, so scripts do not run and images or stylesheets are not requested.
  function manifestLinks(doc, html, page) {
    const template = doc.createElement('template');
    template.innerHTML = html;
    const content = template.content;
    const baseNode = content.querySelector('base[href]');
    let base = page;
    if (baseNode) {
      try { base = new URL(baseNode.getAttribute('href'), page); } catch { base = page; }
    }
    const links = [];
    for (const node of content.querySelectorAll('link[rel]')) {
      if (!relTokens(node.getAttribute('rel')).includes('manifest')) continue;
      const href = String(node.getAttribute('href') || '').trim();
      let url = null;
      if (href) { try { url = new URL(href, base); } catch { url = null; } }
      links.push({href, url});
    }
    return {base, baseElement: Boolean(baseNode), links};
  }

  function manifestProblems(manifest) {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return ['manifest'];
    const problems = [];
    for (const key of ['id', 'name', 'start_url', 'scope']) {
      if (typeof manifest[key] !== 'string' || !manifest[key].trim()) problems.push(key);
    }
    if (manifest.description !== undefined && typeof manifest.description !== 'string') problems.push('description');
    if (!Array.isArray(manifest.icons) || !manifest.icons.length
      || manifest.icons.some(icon => !icon || typeof icon.src !== 'string' || !icon.src || typeof icon.sizes !== 'string')) problems.push('icons');
    if (manifest.screenshots !== undefined && !Array.isArray(manifest.screenshots)) problems.push('screenshots');
    return problems;
  }

  // Structural comparison of the fields this plugin publishes: missing values,
  // empty strings, empty arrays and false flags are equivalent because a
  // manifest may omit a browser default, and keys never depend on a delimiter
  // that published text could contain.
  function normalized(value) {
    if (Array.isArray(value)) {
      const items = value.map(normalized).filter(item => item !== null);
      return items.length ? items : null;
    }
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value)) {
        const item = normalized(value[key]);
        if (item !== null) out[key] = item;
      }
      return Object.keys(out).length ? out : null;
    }
    if (value === undefined || value === null || value === '' || value === false) return null;
    return value;
  }

  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    }
    return JSON.stringify(value === undefined ? null : value);
  }

  function difference(actual, expected) {
    return OWNED_FIELDS.filter(field => stable(normalized(actual[field])) !== stable(normalized(expected[field])));
  }

  function imageResources(manifest) {
    const out = [];
    const push = (items, role) => {
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || typeof item.src !== 'string' || !item.src) continue;
        out.push({src: item.src, sizes: typeof item.sizes === 'string' ? item.sizes : '', type: typeof item.type === 'string' ? item.type : '', role});
      }
    };
    push(manifest && manifest.icons, 'icon');
    push(manifest && manifest.screenshots, 'screenshot');
    return out;
  }

  function contentType(response) {
    const value = response && response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-type') : '';
    return String(value || '').toLowerCase();
  }
  const mediaType = response => contentType(response).split(';', 1)[0].trim();
  const isHTML = response => mediaType(response) === 'text/html';
  const isManifest = response => ['application/manifest+json', 'application/json'].includes(mediaType(response));
  const declaredLength = response => {
    const value = response && response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-length') : null;
    const length = Number(value);
    return Number.isFinite(length) && length >= 0 ? length : null;
  };
  const discard = response => {
    try { response && response.body && typeof response.body.cancel === 'function' && response.body.cancel().catch(() => {}); } catch {}
  };

  async function read(response, limit) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      // Without streaming, refuse a body whose size is not known up front.
      const declared = declaredLength(response);
      if (declared === null || declared > limit) throw new Error('limit');
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > limit) throw new Error('limit');
      return new Uint8Array(buffer);
    }
    const reader = response.body.getReader();
    const parts = [];
    let total = 0;
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        reader.cancel().catch(() => {});
        throw new Error('limit');
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.byteLength; }
    return bytes;
  }

  // Bounds one request by its own deadline and by the run's shared signal.
  function bounded(signal, ms) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener('abort', stop, {once: true});
    const timer = setTimeout(stop, ms);
    return {
      signal: controller.signal,
      get aborted() { return controller.signal.aborted; },
      end() { clearTimeout(timer); signal.removeEventListener('abort', stop); },
    };
  }

  // One anonymous public GET: no cookies and the cache mode the caller asks for
  // (the browser's normal cache, or forced revalidation). Redirects are refused
  // by default, so a cached or redirected page can never stand in for the
  // published URL; the landing-page check opts into following them because it
  // reports the final address instead (RC.5 §18 D).
  async function request(url, limit, signal, cache = 'default', redirect = 'error') {
    const scope = bounded(signal, LIMITS.request);
    try {
      const response = await fetch(url, {
        method: 'GET', mode: 'same-origin', credentials: 'omit', cache, redirect,
        referrerPolicy: 'no-referrer', signal: scope.signal,
      });
      if (!response.ok) {
        discard(response);
        return {status: response.status, response, failure: null, bytes: null};
      }
      const declared = declaredLength(response);
      if (declared !== null && declared > limit) {
        discard(response);
        return {failure: 'limit'};
      }
      const bytes = await read(response, limit);
      return {status: response.status, response, failure: null, bytes};
    } catch (error) {
      return {failure: error && error.message === 'limit' ? 'limit' : scope.aborted ? 'timeout' : 'fetch'};
    } finally {
      scope.end();
    }
  }

  function publicURL(value) {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (url.origin !== location.origin || url.username || url.password || url.search || url.hash) return null;
    return url;
  }

  // A Media Library file version is the only query an image URL may carry:
  // exactly one v parameter, raw (never percent-decoded here), with the same
  // strict value the published configuration passed. Anything else — a second
  // parameter, a token, a signature — is refused before a request is made.
  function imageQuery(search) {
    if (!search) return true;
    const match = /^\?v=([^?&#]*)$/.exec(search);
    return Boolean(match) && IMAGE_VERSION.test(match[1]);
  }

  // RC.5 §18 D: the landing destination of a QR "landing" target.
  //
  // The plugin holds no `posts:read`, so the server cannot look a page up: it
  // only knows that Landing is enabled and that the stored path is a valid
  // same-site path (qr.go qrTargetURL). Everything else — does the page exist, is
  // it published, does it really contain the landing component — can only be
  // answered by this authenticated admin browser, with one anonymous same-origin
  // GET. Redirects are FOLLOWED here (unlike every other request in this module)
  // because the final address is part of the answer: a page that is not the
  // published destination is not a valid QR target.
  const LANDING_STEP = 8; // landingStep in admin_landing.go
  let landingVerdict = null;

  // R-b: the destination address rule. A multilingual site commonly redirects
  // /app/ to /en/app/ or normalises a trailing slash; installation of a
  // language plugin also changes the case of a path. Those are the SAME
  // destination for a visitor, so they must not fail the check — but a real
  // redirect is still reported with the address the owner should use, because a
  // QR code must encode the address that answers without a redirect and this
  // check never adopts an unverified URL silently. The rule is mirrored in
  // assets/js/share-lib.js (addressKey/sameAddress); tests/share-lib.test.mjs
  // and this file's unit test pin the same vectors.
  function addressKey(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text) return '';
    try {
      const url = new URL(text);
      let path = url.pathname.replace(/\/+$/, '');
      if (path === '') path = '/';
      return (url.origin + path).toLowerCase() + url.search + url.hash;
    } catch {
      return text;
    }
  }
  function sameAddress(expected, finalURL) {
    if (!expected || !finalURL) return true;
    return addressKey(expected) === addressKey(finalURL);
  }
  // redirectAddress is the same-site path a redirect ends at, or '' when the
  // final address is another origin.
  function redirectAddress(expected, finalURL) {
    if (!expected || !finalURL || sameAddress(expected, finalURL)) return '';
    let a, b;
    try { a = new URL(expected); b = new URL(finalURL); } catch { return ''; }
    if (a.origin !== b.origin) return '';
    return b.pathname + b.search + b.hash;
  }

  // RC.5 S5: the same browser check also covers the QR "page" target. That page
  // has no component of its own, so only the response and the final address are
  // required; the landing target additionally has to contain the landing marker.
  async function verifyLanding(target, signal, violations) {
    if (!target || typeof target !== 'object') return null;
    const expected = publicURL(target.url);
    const plain = target.target === 'page';
    const step = plain ? 9 : LANDING_STEP;
    const where = target.scope === 'draft'
      ? t('the next publish would encode', 'bir sonraki yayın şunu kodlayacak:')
      : t('the published code encodes', 'yayımlanan kod şunu kodluyor:');
    const blocked = t(' Publishing the QR code stays blocked until this is fixed.', ' Bu düzeltilene kadar QR kodunun yayımlanması engellenir.');
    if (!expected || (!plain && (typeof target.marker !== 'string' || !target.marker))) {
      row('error', plain
        ? t('The QR destination cannot be checked here', 'QR hedefi burada kontrol edilemiyor')
        : t('The landing page address cannot be checked here', 'Açılış sayfası adresi burada kontrol edilemiyor'),
      t('Reload this screen and check again.', 'Ekranı yenileyip yeniden kontrol edin.') + blocked, review(step));
      return false;
    }
    const result = await request(expected.href, LIMITS.page, signal, 'no-cache', 'follow');
    if (result.failure) {
      requestFailure(result, violations, plain ? t('The QR destination could not be loaded', 'QR hedefi yüklenemedi') : t('The landing page could not be loaded', 'Açılış sayfası yüklenemedi'), where + ' ' + expected.href + '.' + blocked);
      return false;
    }
    if (result.status !== 200) {
      discard(result.response);
      const detail = result.status === 404
        ? t('The page returned HTTP 404: it does not exist, is still a draft, or was deleted.', 'Sayfa HTTP 404 döndürdü: sayfa yok, hâlâ taslak ya da silinmiş.')
        : t('The page returned HTTP', 'Sayfa şu HTTP kodunu döndürdü:') + ' ' + result.status + '.';
      row('error', plain ? t('The QR destination did not respond normally', 'QR hedefi normal yanıt vermedi') : t('The landing page did not respond normally', 'Açılış sayfası normal yanıt vermedi'),
        where + ' ' + expected.href + ' · ' + detail + ' ' + t('Create or publish the page and place the landing shortcode or block on it.', 'Sayfayı oluşturun veya yayımlayın ve açılış sayfası kısa kodunu ya da bloğunu sayfaya yerleştirin.') + blocked, review(LANDING_STEP));
      return false;
    }
    const finalURL = String(result.response && result.response.url ? result.response.url : expected.href);
    if (!sameAddress(expected.href, finalURL)) {
      discard(result.response);
      // Say exactly which address to use when it stays on this site, so the fix
      // is one paste away. A trailing-slash or case-only difference never lands
      // here: it is the same destination (addressKey).
      const reachable = redirectAddress(expected.href, finalURL);
      const advice = reachable
        ? t('The page redirects to ' + reachable + ' — use that address.', 'Sayfa ' + reachable + ' adresine yönlendiriyor — o adresi kullanın.')
        : t('It ends at another site, so a QR code cannot encode it.', 'Başka bir siteye ulaşıyor, bu yüzden QR kod onu kodlayamaz.');
      row('error', plain ? t('The QR destination redirects to a different address', 'QR hedefi farklı bir adrese yönlendiriyor') : t('The landing page redirects to a different address', 'Açılış sayfası farklı bir adrese yönlendiriyor'),
        where + ' ' + expected.href + '. ' + advice + ' ' + t('Nothing was saved and nothing is published until you publish the address that answers without a redirect.', 'Siz yönlendirme olmadan yanıt veren adresi yayımlayana kadar hiçbir şey kaydedilmez ve yayımlanmaz.') + blocked, review(LANDING_STEP));
      return false;
    }
    if (plain) {
      discard(result.response);
      row('ok', t('The QR destination answers normally without a redirect', 'QR hedefi yönlendirme olmadan normal yanıt veriyor'),
        where + ' ' + expected.href, '');
      return true;
    }
    let page = '';
    try { page = decoder.decode(result.bytes); } catch { page = ''; }
    if (!page.includes(target.marker)) {
      row('error', t('The page does not contain the landing component', 'Sayfa açılış sayfası bileşenini içermiyor'),
        where + ' ' + expected.href + ' · ' + t('The page answered normally, but it has no landing section. Add the [pursae_web_app_landing] shortcode, the landing block or the builder widget to that page.', 'Sayfa normal yanıt verdi ama açılış bölümü yok. O sayfaya [pursae_web_app_landing] kısa kodunu, açılış bloğunu veya oluşturucu bileşenini ekleyin.') + blocked, review(LANDING_STEP));
      return false;
    }
    row('ok', t('The landing page answers and contains the landing component', 'Açılış sayfası yanıt veriyor ve açılış bileşenini içeriyor'),
      where + ' ' + expected.href, '');
    return true;
  }

  // The publish control is blocked while the landing destination of the QR code
  // does not verify. This is a UI guard only: the server cannot verify a page
  // (no posts:read), and the QR code itself is still never generated from a
  // disabled or invalid landing section (qr.go qrTargetURL falls back to home).
  const publishControl = root.querySelector('[name="pwa_action"][value="publish"]');
  function setPublishBlocked(blocked) {
    if (!publishControl) return;
    publishControl.disabled = Boolean(blocked);
    if (blocked) publishControl.setAttribute('aria-disabled', 'true');
    else publishControl.removeAttribute('aria-disabled');
  }

  const pill = kind => ({ok: t('Passed', 'Geçti'), warn: t('Attention', 'Dikkat'), error: t('Failed', 'Başarısız'), info: t('Info', 'Bilgi')})[kind];
  const pillClass = kind => kind === 'ok' ? 'pwa-ok' : kind === 'info' ? 'pwa-quiet' : 'pwa-warn';

  function retry() {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'button';
    action.textContent = t('Check again', 'Yeniden kontrol et');
    action.addEventListener('click', () => run());
    return action;
  }

  function review(step) {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'button';
    action.textContent = t('Review', 'İncele');
    // Phase 7: a review action may point at a section in another group, so it
    // navigates to the stable step deep link instead of clicking a nav item that
    // is not rendered for the active group.
    action.addEventListener('click', () => {
      const target = new URL(location.href);
      target.searchParams.set('page', 'pursae-web-app');
      target.searchParams.set('step', String(step));
      target.searchParams.delete('tab');
      location.assign(target.toString());
    });
    return action;
  }

  function summary(text) {
    status.replaceChildren();
    const line = document.createElement('p');
    line.className = 'pwa-muted';
    line.textContent = text;
    status.append(line);
  }

  // The Dashboard shows the last result of this browser (Phase 7). It is a
  // per-browser convenience only: no result is stored on the site, and an
  // unreadable/blocked storage simply leaves the neutral dashboard text.
  function remember(text) {
    try {
      localStorage.setItem('pwa-studio-live-check-result-v1', JSON.stringify({
        summary: text, errors: counts.errors, warnings: counts.warnings, at: Date.now(),
        lang: root.dataset.lang === 'tr' ? 'tr' : 'en',
      }));
    } catch { /* the dashboard keeps its neutral state */ }
  }

  let counts = {errors: 0, warnings: 0};
  let rows = {shown: 0, hidden: 0};
  let verdict = '';
  const published = snapshot.published === true;

  function row(kind, title, detail, action) {
    if (kind === 'error') counts.errors++;
    if (kind === 'warn') counts.warnings++;
    if (rows.shown >= LIMITS.rows) { rows.hidden++; return; }
    rows.shown++;
    const item = document.createElement('li');
    const body = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = title;
    body.append(heading);
    if (detail) {
      const note = document.createElement('span');
      note.textContent = detail;
      body.append(note);
    }
    item.append(body);
    const badge = document.createElement('span');
    badge.className = 'pwa-pill ' + pillClass(kind);
    badge.textContent = pill(kind);
    item.append(badge);
    if (action) item.append(action);
    results.append(item);
  }

  const purge = () => t('Purge Pursae Cache and any proxy cache, then check again.', 'Pursae Cache’i ve varsa proxy önbelleğini temizleyip yeniden kontrol edin.');

  function requestFailure(result, violations, subject, prefix) {
    const detail = violations > 0
      ? t('This admin page’s security policy blocked the request, so the live site could not be checked here. That is an admin-page limitation, not a result about the live site.', 'Bu yönetici sayfasının güvenlik ilkesi isteği engelledi; canlı site burada kontrol edilemedi. Bu, canlı siteyle ilgili bir sonuç değil, yönetici sayfasının sınırlamasıdır.')
      : result.failure === 'limit'
        ? t('The response was larger than the check limit and was not read.', 'Yanıt kontrol sınırından büyük olduğu için okunmadı.')
        : result.failure === 'timeout'
          ? t('The request did not finish in time.', 'İstek zamanında tamamlanmadı.')
          : t('The request failed. A network error, an offline browser or a redirect can cause this; the check follows no redirects.', 'İstek başarısız oldu. Ağ hatası, çevrimdışı tarayıcı veya yönlendirme buna yol açabilir; kontrol yönlendirmeleri izlemez.');
    row('error', subject, prefix ? prefix + ' · ' + detail : detail, retry());
  }

  function fieldIssue(field) {
    // Never suggest publishing the draft from here: it may contain unrelated
    // changes, and a cached response is not necessarily the cause.
    const stale = () => t('Purge the cache, reopen the Publish tab and check again. If the difference persists, review the published configuration; this check never publishes the draft.', 'Önbelleği temizleyip Yayımla sekmesini yeniden açın ve kontrolü tekrarlayın. Fark sürerse yayımlanan ayarları gözden geçirin; bu kontrol taslağı yayımlamaz.');
    switch (field) {
      case 'id':
        return {title: t('The live application identity differs', 'Canlı uygulama kimliği farklı'), detail: t('The published identity stays locked, so this check cannot change it. Purge the cache and check again; if it persists, another component may be serving a different manifest.', 'Yayımlanan kimlik kilitli kalır; bu kontrol onu değiştiremez. Önbelleği temizleyip yeniden kontrol edin; sürerse başka bir bileşen farklı bir manifest sunuyor olabilir.'), step: 0};
      case 'name':
      case 'short_name':
        return {title: t('The live application name differs', 'Canlı uygulama adı farklı'), detail: stale(), step: 1};
      case 'description':
        return {title: t('The live description differs', 'Canlı açıklama farklı'), detail: stale(), step: 1};
      case 'start_url':
        return {title: t('The live start page differs', 'Canlı başlangıç sayfası farklı'), detail: stale(), step: 1};
      case 'scope':
        return {title: t('The live application scope differs', 'Canlı uygulama kapsamı farklı'), detail: stale(), step: 1};
      case 'lang':
      case 'dir':
        return {title: t('The live language or text direction differs', 'Canlı dil veya metin yönü farklı'), detail: stale(), step: 1};
      case 'display':
      case 'orientation':
      case 'theme_color':
      case 'background_color':
        return {title: t('The live appearance settings differ', 'Canlı görünüm ayarları farklı'), detail: stale(), step: 2};
      case 'icons':
        return {title: t('The live icons differ', 'Canlı simgeler farklı'), detail: stale(), step: 2};
      case 'screenshots':
        return {title: t('The live screenshots differ', 'Canlı ekran görüntüleri farklı'), detail: stale(), step: 3};
      case 'categories':
      case 'shortcuts':
        return {title: t('The live categories or shortcuts differ', 'Canlı kategoriler veya kısayollar farklı'), detail: stale(), step: 4};
    }
    return {title: t('The live manifest has an unexpected value', 'Canlı manifestte beklenmeyen bir değer var'), detail: t('Purge the cache, reopen the Publish tab and check again.', 'Önbelleği temizleyip Yayımla sekmesini yeniden açın ve kontrolü tekrarlayın.'), step: 0};
  }

  // Images come from the published snapshot, never from the live response, and
  // must resolve inside this site's Media Library path. The rule is the shared
  // validator (assets/js/media-url.js) so the live check accepts exactly what
  // the Go validator accepted when the configuration was published.
  const media = globalThis.pursaeMediaURL?.create({home: location.origin, uploads: snapshot.uploads});
  async function verifyImages(manifest, signal, violations) {
    const uploads = snapshot.uploads;
    if (typeof uploads !== 'string' || !uploads.startsWith('/') || !uploads.endsWith('/wp-content/uploads/')
      || uploads.includes('?') || uploads.includes('#')) {
      row('error', t('The published snapshot cannot be verified here', 'Yayımlanan anlık görüntü burada doğrulanamıyor'), t('Reload this screen and check again.', 'Ekranı yenileyip yeniden kontrol edin.'), null);
      return;
    }
    const resources = imageResources(snapshot.expected);
    if (!resources.length) {
      row('error', t('The published configuration lists no icons', 'Yayımlanan ayarlar simge listelemiyor'), t('Browsers need icons to offer installation. Publish the app icons, then check again.', 'Tarayıcıların yükleme sunması için simge gerekir. Uygulama simgelerini yayımlayıp yeniden kontrol edin.'), review(2));
      return;
    }
    let checked = 0;
    let passed = 0;
    let budget = 0;
    let undecoded = false;
    for (const resource of resources) {
      if (checked >= LIMITS.images || budget >= LIMITS.imageBytes || signal.aborted) break;
      checked++;
      const role = resource.role === 'icon' ? t('Icon', 'Simge') : t('Screenshot', 'Ekran görüntüsü');
      const label = [role, resource.sizes].filter(Boolean).join(' · ');
      const step = resource.role === 'icon' ? 2 : 3;
      let url = null;
      try { url = new URL(resource.src, manifest); } catch { url = null; }
      const kept = media ? media.upload(resource.src) : null;
      if (!url || !kept || url.origin !== manifest.origin) {
        row('error', t('A published image is outside this site’s uploads', 'Yayımlanan bir görsel bu sitenin yüklemeleri dışında'), label + ' · ' + t('Publish the image from this site’s Media Library so only upload paths are requested.', 'Yalnızca yükleme yollarının istenmesi için görseli bu sitenin Medya Kitaplığı’ndan yayımlayın.'), review(step));
        continue;
      }
      const result = await request(url.href, LIMITS.image, signal);
      if (result.failure) {
        requestFailure(result, violations, t('An image could not be loaded', 'Bir görsel yüklenemedi'), label);
        if (result.failure === 'timeout') break;
        continue;
      }
      if (result.status !== 200) {
        discard(result.response);
        row('error', t('An image did not respond normally', 'Bir görsel normal yanıt vermedi'), label + ' · ' + t('The image returned HTTP', 'Görsel şu HTTP kodunu döndürdü:') + ' ' + result.status + '. ' + purge(), review(step));
        continue;
      }
      const bytes = result.bytes;
      budget += bytes.length;
      const header = contentType(result.response).split(';')[0].trim();
      if (!IMAGE_TYPES.includes(header)) {
        row('error', t('An image was served with a non-image content type', 'Bir görsel görsel olmayan bir içerik türüyle sunuldu'), label + ' · ' + t('Check the file in the Media Library.', 'Dosyayı Medya Kitaplığı’ndan kontrol edin.'), review(step));
        continue;
      }
      const info = dimensions(bytes);
      if (!info || info.mime !== header) {
        row('error', t('An image file does not match its declared type', 'Bir görsel dosyası bildirilen türüyle eşleşmiyor'), label + ' · ' + t('Only PNG and JPEG files are supported.', 'Yalnızca PNG ve JPEG dosyaları desteklenir.'), review(step));
        continue;
      }
      if (resource.type && resource.type.toLowerCase() !== info.mime) {
        row('error', t('An image type in the manifest does not match the file', 'Manifestteki görsel türü dosyayla eşleşmiyor'), label + ' · ' + t('Replace the file or republish the images.', 'Dosyayı değiştirin veya görselleri yeniden yayımlayın.'), review(step));
        continue;
      }
      const declared = parseSizes(resource.sizes);
      if (!declared) {
        row('error', t('An image has no usable declared size', 'Bir görselin kullanılabilir bildirilen boyutu yok'), label + ' · ' + t('Republish the images so sizes are sent to browsers.', 'Boyutların tarayıcılara gönderilmesi için görselleri yeniden yayımlayın.'), review(step));
        continue;
      }
      if (info.width !== declared.width || info.height !== declared.height) {
        row('error', t('An image size differs from the manifest', 'Bir görselin boyutu manifestten farklı'), label + ' · ' + info.width + ' × ' + info.height + ' px. ' + t('Republish the image so its real size is sent to browsers.', 'Gerçek boyutunun tarayıcılara gönderilmesi için görseli yeniden yayımlayın.'), review(step));
        continue;
      }
      if (info.width < 1 || info.height < 1 || info.width > 4096 || info.height > 4096 || info.width * info.height > 16777216) {
        row('error', t('An image size is outside the supported range', 'Bir görsel boyutu desteklenen aralığın dışında'), label + ' · ' + info.width + ' × ' + info.height + ' px.', review(step));
        continue;
      }
      if (!decodeImage) {
        // The PNG/JPEG header already proved the file and its size; decoding is
        // an extra check that some browsers cannot provide.
        undecoded = true;
        passed++;
        continue;
      }
      let bitmap = null;
      try {
        bitmap = await decodeImage(new Blob([bytes], {type: info.mime}));
        if (bitmap.width !== info.width || bitmap.height !== info.height) {
          row('error', t('An image could not be decoded consistently', 'Bir görsel tutarlı şekilde çözülemedi'), label + ' · ' + t('Replace the file in the Media Library.', 'Dosyayı Medya Kitaplığı’nda değiştirin.'), review(step));
          continue;
        }
      } catch {
        row('error', t('An image could not be decoded', 'Bir görsel çözülemedi'), label + ' · ' + t('The file may be damaged or not a real image. Replace it in the Media Library.', 'Dosya bozuk olabilir veya gerçek bir görsel olmayabilir. Medya Kitaplığı’nda değiştirin.'), review(step));
        continue;
      } finally {
        if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      }
      passed++;
    }
    const skipped = resources.length - checked;
    if (passed) {
      row('ok', passed === 1 ? t('1 image loaded with the declared size', '1 görsel bildirilen boyutta yüklendi') : t(passed + ' images loaded with the declared sizes', passed + ' görsel bildirilen boyutlarda yüklendi'), '');
    }
    if (skipped > 0) {
      row('info', t('Some images were not checked', 'Bazı görseller kontrol edilmedi'), t(skipped + ' more images were skipped to stay within the time, count and size limits.', 'Zaman, adet ve boyut sınırları içinde kalmak için ' + skipped + ' görsel daha atlandı.'), retry());
    }
    if (undecoded) {
      row('info', t('This browser could not decode the images', 'Bu tarayıcı görselleri çözemedi'), t('The files and declared sizes were checked. Confirm the images in a supported browser.', 'Dosyalar ve bildirilen boyutlar kontrol edildi. Görselleri desteklenen bir tarayıcıda doğrulayın.'), null);
    }
  }

  // A link is "ours" only when it resolves to exactly the snapshot URL, query
  // included; anything else belongs to another component and is not reported
  // as a stale or duplicate reference to this Web App.
  const owns = (link, manifest) => Boolean(link.url) && link.url.href === manifest.href;

  // The cache-relevant response headers of one response, as display text. A
  // header value is never used as a URL or parsed as HTML: it is only put in a
  // row, which renders text with textContent. Control characters are dropped
  // and the whole line is capped so a hostile proxy cannot flood the report.
  function cacheHeaders(response) {
    if (!response || !response.headers || typeof response.headers.get !== 'function') return '';
    const parts = [];
    for (const [name, label] of CACHE_HEADERS) {
      let value = '';
      try { value = String(response.headers.get(name) == null ? '' : response.headers.get(name)); } catch { value = ''; }
      value = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
      if (!value) continue;
      parts.push(label + ': ' + (value.length > 120 ? value.slice(0, 120) + '…' : value));
    }
    return parts.join(' · ').slice(0, 400);
  }

  // What one pass proved about the public HTML: the manifest link this plugin
  // published, present exactly once ('ok'), missing or different ('stale'), or
  // a response this check could not read ('unknown'). Withdrawal flips the
  // expectation, because then the link must be gone.
  function pageEvidence(scanned, manifest, published) {
    const links = Array.isArray(scanned && scanned.links) ? scanned.links : [];
    const owned = links.filter(link => owns(link, manifest)).length;
    if (!published) return {state: owned ? 'stale' : 'ok', noLink: !links.length};
    return {state: links.length === 1 && owned === 1 ? 'ok' : 'stale', noLink: !links.length};
  }

  // What one pass proved about the manifest endpoint. A published app is 'ok'
  // only when the response is the published configuration; an old or broken
  // manifest is 'stale'. After a withdrawal the 404 is the expected answer.
  function manifestEvidence(result, expected, published) {
    if (!result || result.failure) return {state: 'unknown'};
    if (result.status !== 200) return {state: result.status === 404 ? (published ? 'stale' : 'ok') : 'unknown'};
    if (!published) {
      discard(result.response);
      return {state: 'stale'};
    }
    if (!isManifest(result.response)) return {state: 'stale'};
    let live = null;
    try { live = JSON.parse(decoder.decode(result.bytes)); } catch { return {state: 'stale'}; }
    if (manifestProblems(live).length) return {state: 'stale'};
    if (!expected || typeof expected !== 'object') return {state: 'unknown'};
    return {state: difference(live, expected).length ? 'stale' : 'ok'};
  }

  function outcome(normal, fresh, published) {
    const states = [normal.page.state, normal.manifest.state, fresh.page.state, fresh.manifest.state];
    if (states.includes('unknown')) return 'unknown';
    if (published && normal.page.noLink && fresh.page.noLink
      && normal.manifest.state === 'ok' && fresh.manifest.state === 'ok') return 'nolink';
    const freshOK = fresh.page.state === 'ok' && fresh.manifest.state === 'ok';
    const normalOK = normal.page.state === 'ok' && normal.manifest.state === 'ok';
    if (freshOK && normalOK) return 'ok';
    if (freshOK) return 'browser';
    // The passes disagree the other way round: the report cannot call the pair
    // stale, so it must not claim both requests returned an old copy.
    if (normalOK) return 'inconsistent';
    return 'server';
  }

  // The fresh pass: the same two URLs from the snapshot again, with
  // cache:'no-cache' so the browser revalidates with the origin and any
  // intermediary instead of reusing a stored copy. No query-string cache
  // buster is added, so a reverse proxy or CDN that ignores revalidation is
  // not bypassed. Images are not re-fetched: the manifest comparison already
  // covers them, and a second image budget would double the byte limits.
  async function freshPass(page, manifest, signal, published) {
    const out = {page: {state: 'unknown', noLink: false}, manifest: {state: 'unknown'}, pageResponse: null, manifestResponse: null};
    const pageResult = await request(page.href, LIMITS.page, signal, 'no-cache');
    out.pageResponse = pageResult.response || null;
    if (!pageResult.failure && pageResult.status === 200 && isHTML(pageResult.response)) {
      out.page = pageEvidence(manifestLinks(document, decoder.decode(pageResult.bytes), page.href), manifest, published);
    } else if (pageResult.response) {
      discard(pageResult.response);
    }
    const manifestResult = await request(manifest.href, LIMITS.manifest, signal, 'no-cache');
    out.manifestResponse = manifestResult.response || null;
    out.manifest = manifestEvidence(manifestResult, published ? snapshot.expected : null, published);
    return out;
  }

  function headerRow(pass, pageResponse, manifestResponse) {
    const parts = [];
    const page = cacheHeaders(pageResponse);
    if (page) parts.push(t('Page', 'Sayfa') + ' — ' + page);
    const manifest = cacheHeaders(manifestResponse);
    if (manifest) parts.push(t('Manifest', 'Manifest') + ' — ' + manifest);
    if (!parts.length) return;
    row('info', t('Cache headers · ', 'Önbellek başlıkları · ')
      + (pass === 'fresh' ? t('fresh request', 'taze istek') : t('normal request', 'normal istek')),
      parts.join(' · ').slice(0, 500), null);
  }

  // One outcome row for the two passes. It separates the browser's own cache
  // from everything else without ever naming a server-side layer as certain.
  // The wording follows the publication state: a withdrawn app is "consistent"
  // when both passes report the withdrawal.
  function classify(normal, fresh, published) {
    switch (verdict = outcome(normal, fresh, published)) {
      case 'ok':
        row('ok', published
          ? t('The live site answers normally, including a fresh request', 'Canlı site taze bir istek dahil normal yanıt veriyor')
          : t('The withdrawal is consistent, including on a fresh request', 'Yayından kaldırma taze istekte de tutarlı'),
        published
          ? t('The normal and the fresh (revalidated) request both returned the published configuration.', 'Hem normal hem de taze (yeniden doğrulanan) istek yayımlanan ayarları döndürdü.')
          : t('Both the normal and the fresh (revalidated) request report that the Web App is unpublished.', 'Hem normal hem taze (yeniden doğrulanan) istek Web App’in yayımlanmadığını bildirdi.'), null);
        return;
      case 'browser':
        row('warn', t('Your browser’s cache likely held an old copy', 'Tarayıcınızın önbelleği büyük olasılıkla eski bir kopya tutuyordu'),
          (published
            ? t('The differences above were seen only in the normal request; a fresh revalidation returned the published configuration.', 'Yukarıdaki farklar yalnızca normal istekte görüldü; taze yeniden doğrulama yayımlanan ayarları döndürdü.')
            : t('The differences above were seen only in the normal request; a fresh revalidation reported the withdrawal.', 'Yukarıdaki farklar yalnızca normal istekte görüldü; taze yeniden doğrulama yayından kaldırmayı bildirdi.'))
          + ' ' + t('Your browser’s cache likely held an old copy of the page or manifest. Reload the public page in a new tab or clear the browser cache, then check again. If it persists, a server-side cache may be involved as well.', 'Tarayıcınızın önbelleği büyük olasılıkla sayfanın veya manifestin eski bir kopyasını tutuyordu. Herkese açık sayfayı yeni bir sekmede yenileyin veya tarayıcı önbelleğini temizleyip yeniden kontrol edin. Sürerse sunucu tarafında bir önbellek de devrede olabilir.'), retry());
        return;
      case 'server':
        row('error', t('A server-side cache may still hold an old page', 'Sunucu tarafındaki bir önbellek hâlâ eski bir sayfa tutuyor olabilir'),
          (published
            ? t('Both the normal and the fresh request returned an outdated or different response.', 'Hem normal hem taze istek eski veya farklı bir yanıt döndürdü.')
            : t('Both the normal and the fresh request still serve the withdrawn page or manifest.', 'Hem normal hem taze istek yayından kaldırılan sayfayı veya manifesti hâlâ sunuyor.'))
          + ' ' + t('A server-side cache (Pursae Cache, a reverse proxy or a CDN) may still hold an old copy; purge it and check again. If it persists, another component may be overriding the page or the manifest endpoint.', 'Sunucu tarafındaki bir önbellek (Pursae Cache, ters proxy veya CDN) hâlâ eski bir kopya tutuyor olabilir; temizleyip yeniden kontrol edin. Sürerse başka bir bileşen sayfanın veya manifest uç noktasının yerini alıyor olabilir.'), retry());
        return;
      case 'nolink':
        row('warn', t('The manifest endpoint answers but the public HTML links no manifest', 'Manifest uç noktası yanıt veriyor ama herkese açık HTML hiçbir manifeste bağlanmıyor'),
          t('The manifest endpoint responded in both requests while the public HTML contained no manifest link either time. A cached page (browser, Pursae Cache, a reverse proxy or a CDN) may hide the link; purge the caches and check again.', 'Manifest uç noktası iki istekte de yanıt verdi ama herkese açık HTML iki seferde de manifest bağlantısı içermedi. Önbellekteki bir sayfa (tarayıcı, Pursae Cache, ters proxy veya CDN) bağlantıyı gizliyor olabilir; önbellekleri temizleyip yeniden kontrol edin.'), retry());
        return;
      case 'inconsistent':
        row('info', t('The normal and the fresh request disagree', 'Normal ve taze istek uyuşmuyor'),
          (published
            ? t('The normal request matched the published configuration, but the revalidated (fresh) request did not.', 'Normal istek yayımlanan ayarlarla eşleşti ama yeniden doğrulanan (taze) istek eşleşmedi.')
            : t('The normal request reported the withdrawal, but the revalidated (fresh) request did not.', 'Normal istek yayından kaldırmayı bildirdi ama yeniden doğrulanan (taze) istek bildirmedi.'))
          + ' ' + t('Different caches or servers may be returning different copies, or the state changed during the check. Purge Pursae Cache and any proxy or CDN cache, then check again; this check cannot determine which copy is current.', 'Farklı önbellekler veya sunucular farklı kopyalar döndürüyor olabilir ya da durum kontrol sırasında değişmiş olabilir. Pursae Cache’i ve varsa proxy veya CDN önbelleğini temizleyip yeniden kontrol edin; bu kontrol hangi kopyanın güncel olduğunu belirleyemez.'), retry());
        return;
      default:
        row('info', t('The cache state could not be determined', 'Önbellek durumu belirlenemedi'),
          t('A network error, a non-200 page or response, an unusable manifest or a check limit stopped one of the two requests, so this check cannot say whether a cache holds an old copy. Resolve the failed rows above and check again.', 'Ağ hatası, 200 dışı bir sayfa veya yanıt, kullanılamayan bir manifest ya da kontrol sınırı iki istekten birini durdurdu; bu kontrol bir önbelleğin eski kopya tutup tutmadığını söyleyemez. Yukarıdaki başarısız satırları düzeltip yeniden kontrol edin.'), retry());
    }
  }

  async function check() {
    const overall = new AbortController();
    const signal = overall.signal;
    const timer = setTimeout(() => overall.abort(), LIMITS.total);
    let violations = 0;
    const onViolation = () => { violations++; };
    document.addEventListener('securitypolicyviolation', onViolation);
    try {
      const secure = location.protocol === 'https:';
      const loopback = LOOPBACK.has(location.hostname);
      if (!secure && !loopback) {
        row('error', t('Open the site over HTTPS', 'Siteyi HTTPS üzerinden açın'), t('This page is not served over HTTPS, so the live check did not run. Use the configured HTTPS address.', 'Bu sayfa HTTPS üzerinden sunulmuyor; canlı kontrol çalıştırılmadı. Yapılandırılmış HTTPS adresini kullanın.'), retry());
        return;
      }
      if (!secure) {
        row('warn', t('Loopback diagnostic over plain HTTP', 'Düz HTTP üzerinden yerel tanılama'), t('Browsers apply different installation rules on plain HTTP, so this result is not installation evidence. Repeat the check on the public HTTPS address.', 'Tarayıcılar düz HTTP’de farklı yükleme kuralları uygular; bu sonuç yükleme kanıtı değildir. Kontrolü herkese açık HTTPS adresinde tekrarlayın.'), null);
      }
      const page = publicURL(snapshot.page);
      const manifest = publicURL(snapshot.manifest);
      if (!page || !manifest || !manifest.pathname.endsWith(MANIFEST_PATH)) {
        row('error', t('The configured site address does not match this page', 'Yapılandırılan site adresi bu sayfayla eşleşmiyor'), t('Nothing was requested. Open this screen from the configured site address so only the trusted origin is checked.', 'Hiçbir istek gönderilmedi. Yalnızca güvenilen kaynağın kontrol edilmesi için bu ekranı yapılandırılmış site adresinden açın.'), retry());
        return;
      }

      // Evidence for the cache-staleness classification below, filled in as
      // the rows of the normal pass are produced. It changes no message.
      const normal = {page: {state: 'unknown', noLink: false}, manifest: {state: 'unknown'}, pageResponse: null, manifestResponse: null};

      // Public HTML first: a detached template parse finds manifest links
      // without loading any of the page's subresources.
      const pageResult = await request(page.href, LIMITS.page, signal);
      normal.pageResponse = pageResult.response || null;
      let links = null;
      if (pageResult.failure) {
        requestFailure(pageResult, violations, t('The public page could not be loaded', 'Herkese açık sayfa yüklenemedi'), '');
      } else if (pageResult.status !== 200) {
        row('error', t('The public page did not respond normally', 'Herkese açık sayfa normal yanıt vermedi'), t('The page returned HTTP', 'Sayfa şu HTTP kodunu döndürdü:') + ' ' + pageResult.status + '. ' + purge(), retry());
      } else if (!isHTML(pageResult.response)) {
        row('error', t('The public page did not return HTML', 'Herkese açık sayfa HTML döndürmedi'), t('Check the configured site address and purge any proxy cache.', 'Yapılandırılmış site adresini kontrol edip varsa proxy önbelleğini temizleyin.'), retry());
      } else {
        const scanned = manifestLinks(document, decoder.decode(pageResult.bytes), page.href);
        links = scanned.links;
        normal.page = pageEvidence(scanned, manifest, published);
        if (!published) {
          // Withdrawal diagnostic: report only the exact published URL, so a
          // different manifest is never called this Web App's stale link.
          if (links.some(link => owns(link, manifest))) {
            row('error', t('The public HTML still links the withdrawn manifest', 'Herkese açık HTML kaldırılan manifeste hâlâ bağlanıyor'), t('Visitors keep requesting the removed manifest until the cached page is purged. ', 'Önbellekteki sayfa temizlenene kadar ziyaretçiler kaldırılan manifesti istemeye devam eder. ') + purge(), retry());
          }
        } else if (scanned.baseElement && scanned.base.origin !== page.origin) {
          row('error', t('The public HTML declares a different base address', 'Herkese açık HTML farklı bir temel adres bildiriyor'), t('Manifest links resolve against that address. Remove the conflicting base element, then purge the cache.', 'Manifest bağlantıları o adrese göre çözülür. Çakışan base öğesini kaldırıp önbelleği temizleyin.'), retry());
        }
        if (published) {
          if (!links.length) {
            row('error', t('The public HTML has no manifest link', 'Herkese açık HTML’de manifest bağlantısı yok'), t('A cached page can hide a newly published link. Purge the cache and check again.', 'Önbellekteki sayfa yeni yayımlanan bağlantıyı gizleyebilir. Önbelleği temizleyip yeniden kontrol edin.'), retry());
          } else if (links.length > 1) {
            row('error', t('The public HTML has more than one manifest link', 'Herkese açık HTML’de birden fazla manifest bağlantısı var'), t('Browsers may pick another manifest. Keep a single manifest link in the theme or plugin output.', 'Tarayıcılar başka bir manifest seçebilir. Tema veya eklenti çıktısında tek bir manifest bağlantısı bırakın.'), null);
          } else if (!links[0].url) {
            row('error', t('The manifest link has no usable address', 'Manifest bağlantısının kullanılabilir bir adresi yok'), t('Correct the link so it points to the published manifest, then purge the cache.', 'Bağlantıyı yayımlanan manifesti gösterecek şekilde düzeltip önbelleği temizleyin.'), retry());
          } else if (!owns(links[0], manifest)) {
            row('error', t('The public HTML links a different manifest', 'Herkese açık HTML farklı bir manifeste bağlanıyor'), t('The page does not link the published manifest. Purge the cache; if it persists, remove the competing link.', 'Sayfa yayımlanan manifeste bağlanmıyor. Önbelleği temizleyin; sürerse rakip bağlantıyı kaldırın.'), retry());
          } else {
            row('ok', t('The public HTML links the published manifest', 'Herkese açık HTML yayımlanan manifeste bağlanıyor'), '');
          }
        }
      }

      // The endpoint is always requested on its own, so stale HTML cannot hide
      // a wrong or withdrawn manifest response.
      const manifestResult = await request(manifest.href, LIMITS.manifest, signal);
      normal.manifestResponse = manifestResult.response || null;
      normal.manifest = manifestEvidence(manifestResult, published ? snapshot.expected : null, published);
      if (manifestResult.failure) {
        requestFailure(manifestResult, violations, t('The manifest endpoint could not be loaded', 'Manifest uç noktası yüklenemedi'), '');
      } else if (!published) {
        if (manifestResult.status === 404) {
          row('ok', t('The Web App is withdrawn', 'Web App yayından kaldırılmış'), t('The manifest endpoint reports that the Web App is unpublished.', 'Manifest uç noktası Web App’in yayımlanmadığını bildiriyor.'), '');
        } else if (manifestResult.status === 200) {
          discard(manifestResult.response);
          row('error', t('A withdrawn Web App is still served', 'Yayından kaldırılan Web App hâlâ sunuluyor'), t('The manifest endpoint still returns a manifest after withdrawal. ', 'Manifest uç noktası yayından kaldırmadan sonra hâlâ manifest döndürüyor. ') + purge(), retry());
        } else {
          row('error', t('The manifest endpoint did not respond normally', 'Manifest uç noktası normal yanıt vermedi'), t('The endpoint returned HTTP', 'Uç nokta şu HTTP kodunu döndürdü:') + ' ' + manifestResult.status + '.', retry());
        }
      } else if (manifestResult.status !== 200) {
        row('error', t('The published manifest was not available', 'Yayımlanan manifest kullanılamadı'), t('The endpoint returned HTTP', 'Uç nokta şu HTTP kodunu döndürdü:') + ' ' + manifestResult.status + '. ' + t('Publish the Web App or purge the cache, then check again.', 'Web App’i yayımlayın veya önbelleği temizleyip yeniden kontrol edin.'), retry());
      } else if (!isManifest(manifestResult.response)) {
        row('error', t('The manifest endpoint did not return manifest JSON', 'Manifest uç noktası manifest JSON’u döndürmedi'), t('A cached page or proxy error can replace the JSON. ', 'Önbellekteki bir sayfa veya proxy hatası JSON’un yerini alabilir. ') + purge(), retry());
      } else {
        let live = null;
        try { live = JSON.parse(decoder.decode(manifestResult.bytes)); } catch { live = null; }
        if (!live) {
          row('error', t('The live manifest is not valid JSON', 'Canlı manifest geçerli JSON değil'), t('Another component may be replacing the manifest response. ', 'Başka bir bileşen manifest yanıtının yerini alıyor olabilir. ') + purge(), retry());
        } else {
          const problems = manifestProblems(live);
          if (problems.length) {
            row('error', t('The live manifest is not a usable web app manifest', 'Canlı manifest kullanılabilir bir web uygulaması manifesti değil'), t('Missing or invalid fields: ', 'Eksik veya geçersiz alanlar: ') + problems.join(', ') + '.', null);
          } else if (!snapshot.expected) {
            row('error', t('The published configuration cannot be compared', 'Yayımlanan ayarlar karşılaştırılamıyor'), t('The saved publication does not pass its required checks. Resolve the required checks and publish again.', 'Kayıtlı yayın zorunlu kontrolleri geçmiyor. Zorunlu kontrolleri düzeltip yeniden yayımlayın.'), null);
          } else {
            const fields = difference(live, snapshot.expected);
            if (!fields.length) {
              row('ok', t('The live manifest matches the published configuration', 'Canlı manifest yayımlanan ayarlarla eşleşiyor'), '');
            } else {
              for (const field of fields) {
                const issue = fieldIssue(field);
                row('error', issue.title, issue.detail, review(issue.step));
              }
            }
            await verifyImages(manifest, signal, violations);
          }
        }
      }

      // RC.5 §18 D: verify the page the QR "landing" target encodes. This is
      // independent of the manifest comparison above: the QR code is the one
      // public artifact whose destination the server cannot check.
      landingVerdict = snapshot.landing ? await verifyLanding(snapshot.landing, signal, violations) : null;

      // Fresh pass: the same snapshot URLs, revalidated instead of reused. Only
      // then can the report say whether an old copy came from the browser's own
      // cache or from something server-side.
      const fresh = await freshPass(page, manifest, signal, published);
      classify(normal, fresh, published);
      headerRow('normal', normal.pageResponse, normal.manifestResponse);
      headerRow('fresh', fresh.pageResponse, fresh.manifestResponse);
    } catch {
      row('error', t('The check stopped unexpectedly', 'Kontrol beklenmedik şekilde durdu'), t('Reload this screen and try again. Nothing on the site was changed.', 'Ekranı yenileyip tekrar deneyin. Sitede hiçbir şey değiştirilmedi.'), retry());
    } finally {
      clearTimeout(timer);
      document.removeEventListener('securitypolicyviolation', onViolation);
      overall.abort();
    }
  }

  async function run() {
    if (button.disabled) return;
    button.disabled = true;
    panel.setAttribute('aria-busy', 'true');
    results.replaceChildren();
    counts = {errors: 0, warnings: 0};
    rows = {shown: 0, hidden: 0};
    verdict = '';
    landingVerdict = null;
    setPublishBlocked(false);
    summary(t('Checking the public site…', 'Herkese açık site kontrol ediliyor…'));
    button.textContent = t('Checking…', 'Kontrol ediliyor…');
    try {
      await check();
    } finally {
      button.disabled = false;
      panel.removeAttribute('aria-busy');
      button.textContent = t('Check again', 'Yeniden kontrol et');
      const hidden = rows.hidden ? t(' ' + rows.hidden + ' more rows were hidden to keep this report short.', ' Raporu kısa tutmak için ' + rows.hidden + ' satır daha gizlendi.') : '';
      let text;
      if (counts.errors) {
        text = t('Failed checks: ' + counts.errors + ' · warnings: ' + counts.warnings + '. Resolve the failed rows, then check again.', 'Başarısız kontroller: ' + counts.errors + ' · uyarılar: ' + counts.warnings + '. Başarısız satırları düzeltip yeniden kontrol edin.') + hidden;
      } else if (!published) {
        text = t('The Web App is withdrawn and no live install metadata was served. This is not installation evidence; check the public page manually before relying on the withdrawal.', 'Web App yayından kaldırılmış ve canlı yükleme bilgisi sunulmuyor. Bu yükleme kanıtı değildir; yayından kaldırmaya güvenmeden önce herkese açık sayfayı elle kontrol edin.') + hidden;
      } else if (counts.warnings) {
        text = t('No blocking errors · warnings: ' + counts.warnings + '. Complete the manual gate below.', 'Engelleyici hata yok · uyarılar: ' + counts.warnings + '. Aşağıdaki elle kontrolü tamamlayın.') + hidden;
      } else if (verdict === 'inconsistent') {
        text = t('The normal and the fresh request disagreed, so this check cannot say which copy is current. Complete the manual gate below and check again on the public address.', 'Normal ve taze istek uyuşmadı; bu kontrol hangi kopyanın güncel olduğunu söyleyemez. Aşağıdaki elle kontrolü tamamlayın ve herkese açık adreste yeniden kontrol edin.') + hidden;
      } else if (verdict === 'unknown') {
        text = t('The public responses could not settle whether a cache holds an old copy. Complete the manual gate below and check again on the public address.', 'Herkese açık yanıtlar bir önbelleğin eski kopya tutup tutmadığını belirleyemedi. Aşağıdaki elle kontrolü tamamlayın ve herkese açık adreste yeniden kontrol edin.') + hidden;
      } else {
        text = t('Public responses match the published configuration. This is not installation evidence; complete the manual gate below.', 'Herkese açık yanıtlar yayımlanan ayarlarla eşleşiyor. Bu yükleme kanıtı değildir; aşağıdaki elle kontrolü tamamlayın.') + hidden;
      }
      summary(text);
      remember(text);
    }
    // A failed landing verification blocks this form's publish control until a
    // later run passes; the server-side publication path is unaffected.
    setPublishBlocked(landingVerdict === false);
  }

  // Exposed for the offline unit test (tests/live-check.test.mjs) and debugging;
  // the control below is the only production entry point.
  window.pursaeWebAppLiveCheck = {LIMITS, MANIFEST_PATH, run, relTokens, parseSizes, dimensions, manifestLinks, manifestProblems, difference, imageResources, imageQuery, cacheHeaders, pageEvidence, manifestEvidence, outcome, verifyLanding, addressKey, sameAddress, redirectAddress};

  button.hidden = false;
  button.addEventListener('click', () => run());
})();
