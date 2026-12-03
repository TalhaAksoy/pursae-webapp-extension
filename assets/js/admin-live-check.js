// Publish-tab "Check live website". admin_ui.go embeds the published snapshot
// in data-pwa-live-check, so this module never reads the draft and never takes
// a URL from a live response: every request uses a URL from that snapshot or a
// Media Library path inside it. Requests stay on this page's own origin, use
// the normal HTTP cache with credentials omitted and follow no redirects. The
// result is public-response evidence only, never installation evidence.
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

  // One anonymous public GET: normal HTTP cache, no cookies, no redirects.
  async function request(url, limit, signal) {
    const scope = bounded(signal, LIMITS.request);
    try {
      const response = await fetch(url, {
        method: 'GET', mode: 'same-origin', credentials: 'omit', cache: 'default',
        redirect: 'error', referrerPolicy: 'no-referrer', signal: scope.signal,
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
    action.addEventListener('click', () => root.querySelector('.pwa-tabs [value="' + step + '"]')?.click());
    return action;
  }

  function summary(text) {
    status.replaceChildren();
    const line = document.createElement('p');
    line.className = 'pwa-muted';
    line.textContent = text;
    status.append(line);
  }

  let counts = {errors: 0, warnings: 0};
  let rows = {shown: 0, hidden: 0};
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
  // must resolve inside this site's Media Library path.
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
      if (!url || url.origin !== manifest.origin || url.search || url.hash || !url.pathname.startsWith(uploads)) {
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

      // Public HTML first: a detached template parse finds manifest links
      // without loading any of the page's subresources.
      const pageResult = await request(page.href, LIMITS.page, signal);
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
    summary(t('Checking the public site…', 'Herkese açık site kontrol ediliyor…'));
    button.textContent = t('Checking…', 'Kontrol ediliyor…');
    try {
      await check();
    } finally {
      button.disabled = false;
      panel.removeAttribute('aria-busy');
      button.textContent = t('Check again', 'Yeniden kontrol et');
      const hidden = rows.hidden ? t(' ' + rows.hidden + ' more rows were hidden to keep this report short.', ' Raporu kısa tutmak için ' + rows.hidden + ' satır daha gizlendi.') : '';
      if (counts.errors) {
        summary(t('Failed checks: ' + counts.errors + ' · warnings: ' + counts.warnings + '. Resolve the failed rows, then check again.', 'Başarısız kontroller: ' + counts.errors + ' · uyarılar: ' + counts.warnings + '. Başarısız satırları düzeltip yeniden kontrol edin.') + hidden);
      } else if (!published) {
        summary(t('The Web App is withdrawn and no live install metadata was served. This is not installation evidence; check the public page manually before relying on the withdrawal.', 'Web App yayından kaldırılmış ve canlı yükleme bilgisi sunulmuyor. Bu yükleme kanıtı değildir; yayından kaldırmaya güvenmeden önce herkese açık sayfayı elle kontrol edin.') + hidden);
      } else if (counts.warnings) {
        summary(t('No blocking errors · warnings: ' + counts.warnings + '. Complete the manual gate below.', 'Engelleyici hata yok · uyarılar: ' + counts.warnings + '. Aşağıdaki elle kontrolü tamamlayın.') + hidden);
      } else {
        summary(t('Public responses match the published configuration. This is not installation evidence; complete the manual gate below.', 'Herkese açık yanıtlar yayımlanan ayarlarla eşleşiyor. Bu yükleme kanıtı değildir; aşağıdaki elle kontrolü tamamlayın.') + hidden);
      }
    }
  }

  // Exposed for the offline unit test (tests/live-check.test.mjs) and debugging;
  // the control below is the only production entry point.
  window.pursaeWebAppLiveCheck = {LIMITS, MANIFEST_PATH, run, relTokens, parseSizes, dimensions, manifestLinks, manifestProblems, difference, imageResources};

  button.hidden = false;
  button.addEventListener('click', () => run());
})();
