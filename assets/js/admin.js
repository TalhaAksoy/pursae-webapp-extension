(() => {
  'use strict';
  const root = document.querySelector('#pwa-admin-screen');
  if (!root || new URLSearchParams(location.search).get('page') !== 'pursae-web-app') return;

  // Studio designer assets are NOT enqueued globally (docs/studio/ARCHITECTURE.md
  // §10.4): rc.2 keeps its five admin assets on every admin screen, and the
  // designer is inserted here only when its own section is on this page.
  const designSection = root.querySelector('#pwa-design-designer');
  const screenshotSection = root.querySelector('#pwa-shot-designer');
  const landingSection = root.querySelector('#pwa-landing-admin');
  const qrSection = root.querySelector('#pwa-qr-admin');
  const promotionSection = root.querySelector('#pwa-promotion-admin');
  // RC.5 phase 3: the shared Site Preview and the merged Installation screen.
  // Both are admin-only and inserted only when their own markup is on the page,
  // so no visitor page and no other admin screen ever downloads them.
  const sitePreview = root.querySelector('#pwa-site-preview');
  // RC.5 phase 4: the Screenshots gallery and its two focused workspaces.
  const shotsGallery = root.querySelector('#pwa-gallery');
  const installationSection = root.querySelector('#pwa-design-designer');
  if (designSection || screenshotSection || landingSection || qrSection || promotionSection || sitePreview || installationSection || shotsGallery) {
    const self = document.currentScript;
    let dir = '', query = '';
    if (self && self.src) {
      try {
        const asset = new URL(self.src, location.href);
        asset.hash = '';
        asset.pathname = asset.pathname.replace(/[^/]*$/, '');
        dir = asset.origin + asset.pathname;
        // Keep admin.js's own ?ver= so an upgrade is not masked by the plugin
        // assets' one-week cache window.
        query = asset.search;
      } catch { dir = ''; query = ''; }
    }
    if (dir) {
      const styleDir = /\/js\/$/.test(dir) ? dir.replace(/js\/$/, '') + 'css/' : dir;
      const addStyle = (file, marker) => {
        if (document.querySelector('link[' + marker + ']')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = styleDir + file + query;
        link.setAttribute(marker, '');
        document.head.append(link);
      };
      const addScript = (file, marker) => {
        if (document.querySelector('script[' + marker + ']')) return;
        const script = document.createElement('script');
        script.src = dir + file + query;
        script.defer = true;
        // Dynamically inserted scripts are async by default, so `defer` alone
        // does not order them. async=false keeps the insertion order: helpers
        // (media-url, preview-lib, landing-admin-lib, screenshot-layout) always
        // run before the script that uses them.
        script.async = false;
        script.setAttribute(marker, '');
        document.head.append(script);
      };
      if (designSection) {
        addStyle('designer.css', 'data-pwa-designer-css');
        addScript('studio-designer.js', 'data-pwa-designer');
      }
      if (screenshotSection || shotsGallery) {
        // Pure helpers first (geometry, header reader, capture/gallery/step
        // rules), then the shared uploader, the gallery, the capture workspace
        // and the editor. Insertion order is guaranteed by async=false.
        addStyle('shot-designer.css', 'data-pwa-shot-css');
        addScript('screenshot-layout.js', 'data-pwa-shot-layout');
        addScript('preview-lib.js', 'data-pwa-preview-lib');
        addScript('shot-lib.js', 'data-pwa-shot-lib');
        addScript('shot-media.js', 'data-pwa-shot-media');
        addScript('admin-screenshots.js', 'data-pwa-gallery-js');
        addScript('shot-capture.js', 'data-pwa-capture-js');
        addScript('studio-screenshot-designer.js', 'data-pwa-shot-designer');
      }
      // Share & Promote helpers: the pure lifecycle/timing table must exist
      // before the three feature scripts run.
      if (landingSection || qrSection || promotionSection) {
        addScript('share-lib.js', 'data-pwa-share-lib');
      }
      if (qrSection) {
        // The QR tab needs no stylesheet of its own (its rules are in admin.css,
        // which every admin screen already loads); only the export script is
        // inserted here.
        addScript('admin-qr.js', 'data-pwa-qr');
      }
      if (landingSection) {
        // The public landing stylesheet is reused for the draft preview, so the
        // preview and the public page cannot drift apart.
        addStyle('landing.css', 'data-pwa-landing-css');
        addScript('landing-admin-lib.js', 'data-pwa-landing-lib');
        addScript('admin-landing.js', 'data-pwa-landing-js');
      }
      if (promotionSection) {
        // The promotion previews use the public renderer and stylesheet, so the
        // admin preview and the visitor's invitation cannot drift apart.
        addStyle('studio.css', 'data-pwa-studio-css');
        addScript('admin-promotion.js', 'data-pwa-promotion-admin');
      }
      if (sitePreview || installationSection) {
        // One public stylesheet and the real renderer are already guaranteed by
        // studio-designer.js (studio.css + renderer.js); the preview only needs
        // its rules and DOM scripts. The Share feature screens use the same
        // preview but not the Installation controls.
        addScript('preview-lib.js', 'data-pwa-preview-lib');
        addScript('site-preview.js', 'data-pwa-site-preview-js');
        if (installationSection) addScript('admin-installation.js', 'data-pwa-installation-js');
      }
    }
  }
  // The Media Library validator is shared with the preview and the live check
  // (assets/js/media-url.js) and is bound to this site's layout, which
  // admin_ui.go renders: a subdirectory install serves uploads and REST under
  // its own prefix, so nothing here may assume the site root.
  const media = globalThis.pursaeMediaURL?.create({
    home: root.dataset.pwaHome, uploads: root.dataset.pwaUploads, rest: root.dataset.pwaRest,
  });
  if (!media || !media.rest) return;
  root.classList.add('pwa-enhanced');
  const form = root.closest('form');
  const t = (en, tr) => root.dataset.lang === 'tr' ? tr : en;
  const pending = new Set();
  form?.addEventListener('submit', event => {
    if (!pending.size) return;
    event.preventDefault();
    (pending.values().next().value.querySelector('.pwa-drop') || root.querySelector('#pwa-generate-icon'))?.focus();
  });

  let token;
  const nonce = () => token ||= fetch(media.adminAjax('rest-nonce'), {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  }).then(async response => {
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce');
    return text;
  }).catch(error => { token = undefined; throw error; });

  // Read headers before uploading to avoid decoding unbounded pixel buffers in the admin.
  async function dimensions(file) {
    const a = new DataView(await file.arrayBuffer());
    if (a.byteLength >= 24 && a.getUint32(0) === 0x89504e47 && a.getUint32(4) === 0x0d0a1a0a && a.getUint32(8) === 13 && a.getUint32(12) === 0x49484452) {
      return [a.getUint32(16), a.getUint32(20), 'image/png'];
    }
    if (a.byteLength < 4 || a.getUint16(0) !== 0xffd8) return [];
    for (let i = 2; i + 4 < a.byteLength;) {
      if (a.getUint8(i++) !== 0xff) return [];
      while (i < a.byteLength && a.getUint8(i) === 0xff) i++;
      if (i + 2 >= a.byteLength) break;
      const marker = a.getUint8(i++);
      if (marker === 0xda || marker === 0xd9) break;
      const len = a.getUint16(i);
      if (len < 2 || i + len > a.byteLength) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && len >= 8) {
        return [a.getUint16(i + 5), a.getUint16(i + 3), 'image/jpeg'];
      }
      i += len;
    }
    return [];
  }

  // The Media Library builds every attachment URL with its file version when the
  // file was replaced (?v=<base 36>): that one parameter names a specific
  // version and is kept, never stripped. Nothing else is accepted, matching the
  // published-configuration validator (internal/config/config.go mediaVersion).
  // The rule itself lives in assets/js/media-url.js so the picker, the preview
  // and the live check all enforce the same set as the Go validator.
  const safeMediaURL = src => {
    const kept = media.upload(src);
    if (!kept) throw Error('url');
    return kept;
  };
  // The screenshot designer (module 2) reuses the Media Library picker and the
  // exact same URL rule instead of growing a second implementation. Exposed only
  // on the plugin's own admin page, where this script already runs.
  globalThis.pursaeAdminMedia = {
    openLibrary,
    rest: media.rest,
    validate: safeMediaURL,
    layout: media,
  };
  const fits = (icon, width, height, mime) => Number.isInteger(width) && Number.isInteger(height) && (icon
    ? mime === 'image/png' && width === icon && height === icon
    : ['image/png', 'image/jpeg'].includes(mime) && Math.min(width, height) >= 320 && Math.max(width, height) <= 3840
      && Math.max(width, height) * 10 <= Math.min(width, height) * 23);

  function openLibrary({icon, choose, upload, trigger, eligible = fits, multiple = false}) {
    const element = (tag, className, text) => {
      const e = document.createElement(tag);
      if (className) e.className = className;
      if (text) e.textContent = text;
      return e;
    };
    const control = (className, text) => {
      const e = element('button', className, text);
      e.type = 'button';
      return e;
    };
    const dialog = element('dialog', 'pwa-library');
    const heading = element('h2', '', t('Media Library', 'Medya Kitaplığı'));
    heading.id = 'pwa-library-title';
    dialog.setAttribute('aria-labelledby', heading.id);
    const bar = element('div', 'pwa-library-bar');
    const search = element('input', 'pwa-library-search');
    search.type = 'search';
    search.maxLength = 120;
    search.setAttribute('aria-label', t('Search Media Library', 'Medya Kitaplığı’nda ara'));
    search.placeholder = t('Search images…', 'Görsel ara…');
    const searchButton = control('button', t('Search', 'Ara'));
    const uploadButton = control('button button-primary pwa-library-upload', t('Upload file', 'Dosya yükle'));
    const closeButton = control('button pwa-library-close', t('Close', 'Kapat'));
    const status = element('p', 'pwa-library-status');
    status.setAttribute('role', 'status');
    const list = element('div', 'pwa-library-items');
    const more = control('button pwa-library-more', t('Load more', 'Daha fazla yükle'));
    more.hidden = true;
    bar.append(search, searchButton, uploadButton, closeButton);
    const dropHint = element('p', 'pwa-library-drop-hint', t('You can also drop a new image anywhere in this window.', 'Yeni bir görseli bu pencerenin herhangi bir yerine de bırakabilirsiniz.'));
    dialog.append(heading, bar, dropHint, status, list, more);
    root.append(dialog);

    let current;
    let page = 1;
    let query = '';
    async function load(append = false) {
      current?.abort();
      const request = new AbortController();
      current = request;
      if (!append) { list.replaceChildren(); page = 1; query = search.value.trim(); }
      more.hidden = true;
      status.textContent = t('Loading images…', 'Görseller yükleniyor…');
      const params = new URLSearchParams({media_type:'image', per_page:'24', page:String(page), search:query,
        _fields:'id,title,mime_type,media_details,source_url'});
      try {
        // Only public attachments can be referenced by the public manifest.
        const res = await fetch(media.rest + '?' + params, {credentials:'omit', redirect:'error', signal:request.signal});
        if (!res.ok) throw Error('media');
        const rows = await res.json();
        if (request.signal.aborted) return;
        for (const item of rows) {
          const {mime_type:mime, media_details:details, source_url:source} = item;
          if (!['image/png','image/jpeg'].includes(mime)) continue;
          let src;
          try { src = safeMediaURL(source); } catch { continue; }
          const width = details?.width;
          const height = details?.height;
          const compatible = eligible(icon, width, height, mime);
          const tile = control('pwa-library-item', '');
          const image = element('img');
          image.alt = '';
          image.loading = 'lazy';
          try { image.src = safeMediaURL(details?.sizes?.thumbnail?.source_url); } catch { image.src = src; }
          tile.append(image, element('strong', '', item.title?.rendered || t('Untitled image', 'Adsız görsel')),
            element('span', '', width && height ? `${width} × ${height} px` : t('Unknown size', 'Boyut bilinmiyor')));
          if (!compatible) {
            tile.disabled = true;
            tile.append(element('span', '', t('Not compatible with this field', 'Bu alana uygun değil')));
          } else {
            tile.addEventListener('click', () => { choose(src, width, height); dialog.close(); });
          }
          list.append(tile);
        }
        more.hidden = page >= Number(res.headers.get('X-WP-TotalPages') || 0);
        status.textContent = list.children.length ? '' : t('No public PNG or JPEG images found on the loaded pages. Search again or upload a file.', 'Yüklenen sayfalarda herkese açık PNG veya JPEG bulunamadı. Yeniden arayın veya dosya yükleyin.');
      } catch {
        if (!request.signal.aborted) {
          if (append) { page--; more.hidden = false; }
          status.textContent = t('The public Media Library could not be loaded. Try again or upload a file.', 'Herkese açık Medya Kitaplığı yüklenemedi. Tekrar deneyin veya dosya yükleyin.');
        }
      }
    }
    searchButton.addEventListener('click', () => load());
    search.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); load(); } });
    more.addEventListener('click', () => { page++; load(true); });
    closeButton.addEventListener('click', () => dialog.close());
    uploadButton.addEventListener('click', () => { dialog.close(); upload(); });
    dialog.addEventListener('dragover', event => {
      event.preventDefault();
      if (event.dataTransfer?.types.includes('Files')) dialog.classList.add('pwa-drag');
    });
    dialog.addEventListener('dragleave', event => {
      if (!(event.relatedTarget instanceof Node) || !dialog.contains(event.relatedTarget)) dialog.classList.remove('pwa-drag');
    });
    dialog.addEventListener('drop', event => {
      event.preventDefault();
      dialog.classList.remove('pwa-drag');
      const files = event.dataTransfer?.files;
      if (files?.length) { dialog.close(); upload(multiple ? [...files] : files[0]); }
    });
    dialog.addEventListener('close', () => { current?.abort(); dialog.remove(); trigger.focus(); }, {once:true});
    dialog.showModal();
    search.focus();
    load();
  }

  const changed = () => root.dispatchEvent(new Event('pwa:media'));
  const groupItems = group => [...group.querySelectorAll('.pwa-media-card')];
  const value = (card,key) => card.querySelector(`[data-pwa-value="${key}"]`);
  const bindings = new WeakMap();
  const loaded = card => !!value(card, 'src').value;
  function syncGroup(group) {
    const cards = groupItems(group);
    const first = cards.find(loaded);
    const limit = Number(group.dataset.limit);
    for (const [i, card] of cards.entries()) {
      const name = `${group.dataset.group}_${i + 1}`;
      card.querySelector('h4').textContent = `${group.dataset.title} · ${i + 1}`;
      for (const field of card.querySelectorAll('[data-pwa-value]')) field.name = `${name}_${field.dataset.pwaValue}`;
      const label = card.querySelector('input[type="text"]');
      label.name = name + '_label';
      label.id = 'pwa_' + label.name;
      card.querySelector('label').htmlFor = label.id;
      const remove = card.querySelector('.pwa-remove');
      remove.textContent = remove.dataset.removeSlot;
      remove.hidden = false;
      for (const move of card.querySelectorAll('.pwa-move')) {
        move.hidden = false;
        const blocked = Number(move.dataset.dir) < 0 ? i === 0 : i === cards.length - 1;
        move.setAttribute('aria-disabled', String(blocked));
      }
      card.querySelector('.pwa-drag-handle').hidden = cards.length < 2;
      const status = card.querySelector('.pwa-media-status');
      const w = Number(value(card,'w').value), h = Number(value(card,'h').value);
      if (loaded(card) && !pending.has(card)) {
        const valid = first===card || Number(value(first,'w').value)*h===Number(value(first,'h').value)*w;
        status.textContent = `${w} × ${h} px` + (valid ? '' : ` · ${t('Aspect ratio differs','En-boy oranı farklı')}`);
        status.classList.toggle('pwa-media-error', !valid);
      }
    }
    group.querySelector('.pwa-group-count').textContent = `${cards.filter(loaded).length} / ${limit}`;
    group.querySelector('.pwa-add').hidden = cards.length >= limit;
    group.querySelector('.pwa-group-status').textContent = cards.length >= limit ? t('Screenshot limit reached. Remove an image to add another.','Ekran görüntüsü sınırına ulaşıldı. Yenisini eklemek için bir görsel kaldırın.') : '';
  }

  async function sendFile(file, width, height, mime) {
    const body = new FormData();
    body.append('file', file, file.name);
    const response = await fetch(media.rest, {
      method:'POST', credentials:'same-origin', redirect:'error', headers:{'X-WP-Nonce':await nonce()}, body,
    });
    if (response.status === 401 || response.status === 403) { token = undefined; throw Error('nonce'); }
    if (!response.ok) throw Error('upload');
    const uploaded = await response.json();
    if (uploaded.mime_type !== mime || uploaded.media_details?.width !== width || uploaded.media_details?.height !== height) throw Error('metadata');
    return safeMediaURL(uploaded.source_url);
  }
  function bindCard(card) {
    const drop = card.querySelector('.pwa-drop');
    const fileInput = card.querySelector('.pwa-file');
    const status = card.querySelector('.pwa-media-status');
    const remove = card.querySelector('.pwa-remove');
    const preview = card.querySelector('.pwa-media-preview');
    const img = preview.querySelector('img');
    const data = name => card.querySelector(`[data-pwa-value="${name}"]`);
    const icon = Number(card.dataset.icon);
    const group = card.closest('.pwa-media-group');
    drop.hidden = false;
    remove.hidden = !data('src').value;
    const message = (text, error = false) => {
      status.textContent = text;
      status.classList.toggle('pwa-media-error', error);
    };
    const choose = (src, width, height) => {
      data('src').value = src;
      data('w').value = String(width);
      data('h').value = String(height);
      img.src = src;
      preview.hidden = remove.hidden = false;
      drop.textContent = t('Replace', 'Değiştir');
      message(`${width} × ${height} px`);
      if (group) syncGroup(group);
      changed();
    };
    const upload = async file => {
      if (!file || pending.has(card)) return;
      pending.add(card);
      drop.setAttribute('aria-busy', 'true');
      remove.disabled = true;
      let uploaded = false;
      try {
        if (file.size > 10 * 1024 * 1024) throw Error('size');
        const [width, height, mime] = await dimensions(file);
        if (!mime) throw Error('type');
        if (!fits(icon, width, height, mime)) throw Error('dimensions');
        message(t('Uploading to Pursae…', 'Pursae’ye yükleniyor…'));
        choose(await sendFile(file, width, height, mime), width, height);
        uploaded = true;
      } catch (error) {
        const messages = {
          size: t('Choose an image no larger than 10 MiB.', 'En fazla 10 MiB boyutunda bir görsel seçin.'),
          type: t('Choose a valid PNG or JPEG file.', 'Geçerli bir PNG veya JPEG dosyası seçin.'),
          dimensions: icon ? t(`Choose a square ${icon} × ${icon} PNG.`, `Kare ${icon} × ${icon} PNG seçin.`) : t('Each edge must be 320–3840 px, with a maximum ratio of 2.3:1.', 'Her kenar 320–3840 piksel, oran en fazla 2,3:1 olmalı.'),
          nonce: t('Your session or upload permission could not be verified. Reload and try again.', 'Oturum veya yükleme izni doğrulanamadı. Sayfayı yenileyip tekrar deneyin.'),
          metadata: t('Pursae returned different image metadata. Check the new file in the Media Library.', 'Pursae farklı görsel bilgileri döndürdü. Yeni dosyayı Medya Kitaplığı’ndan kontrol edin.'),
        };
        message(messages[error.message] || t('Upload failed or did not return a same-site image. Try another image or check the Media Library.', 'Yükleme başarısız oldu veya site içi görsel döndürmedi. Başka bir görsel deneyin ya da Medya Kitaplığı’nı kontrol edin.'), true);
      } finally {
        pending.delete(card);
        drop.removeAttribute('aria-busy');
        remove.disabled = false;
        if (uploaded && group) syncGroup(group);
      }
    };
    drop.addEventListener('click', () => {
      if (!pending.has(card)) openLibrary({icon, choose, upload: file => file ? upload(file) : fileInput.click(), trigger: drop});
    });
    fileInput.addEventListener('change', () => { upload(fileInput.files[0]); fileInput.value = ''; });
    drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('pwa-drag'); });
    drop.addEventListener('dragleave', event => { if (!(event.relatedTarget instanceof Node) || !drop.contains(event.relatedTarget)) drop.classList.remove('pwa-drag'); });
    drop.addEventListener('drop', event => {
      event.preventDefault(); drop.classList.remove('pwa-drag'); upload(event.dataTransfer.files[0]);
    });
    if (loaded(card)) drop.textContent = t('Replace', 'Değiştir');
    if (group) {
      preview.addEventListener('click', () => {
        const dialog=document.createElement('dialog');dialog.className='pwa-image-dialog';dialog.setAttribute('aria-label',t('Screenshot preview','Ekran görüntüsü önizlemesi'));
        const full=document.createElement('img');full.src=img.src;full.alt=card.querySelector('input[type=text]').value;
        const close=document.createElement('button');close.type='button';close.className='button';close.textContent=t('Close','Kapat');
        close.addEventListener('click',()=>dialog.close());dialog.addEventListener('close',()=>{dialog.remove();preview.focus();},{once:true});
        dialog.append(full,close);root.append(dialog);dialog.showModal();close.focus();
      });
      for (const button of card.querySelectorAll('.pwa-move')) button.addEventListener('click',()=>{
        const other=Number(button.dataset.dir)<0?card.previousElementSibling:card.nextElementSibling;
        if (!other || pending.has(card) || pending.has(other)) return;
        if (Number(button.dataset.dir)<0) other.before(card);else other.after(card);
        syncGroup(group);changed();
        group.querySelector('.pwa-group-status').textContent=t('Screenshot moved.','Ekran görüntüsü taşındı.');
      });
    }
    remove.addEventListener('click', () => {
      if (group) {
        const previous = card.previousElementSibling;
        card.remove();
        syncGroup(group);
        (previous?.querySelector('.pwa-drop') || group.querySelector('.pwa-add')).focus();
        changed();
        return;
      }
      for (const key of ['src', 'w', 'h']) data(key).value = '';
      const label = card.querySelector('input[type="text"]');
      if (label) label.value = '';
      remove.hidden = preview.hidden = true;
      img.removeAttribute('src');
      message(t('Removed from this draft. The file stays in the Media Library.', 'Taslak uygulamadan kaldırıldı. Dosya Medya Kitaplığı’nda kalır.'));
      drop.textContent=t('Choose image','Görsel seç');
      drop.focus();
      changed();
    });
    const binding={choose,upload};bindings.set(card,binding);return binding;
  }
  root.querySelectorAll('.pwa-media-card').forEach(bindCard);
  for (const group of root.querySelectorAll('.pwa-media-group')) {
    const add = group.querySelector('.pwa-add');
    const files = group.querySelector('.pwa-group-files');
    const template = group.querySelector('template.pwa-extra');
    const grid = group.querySelector('.pwa-media-grid');
    const append = () => {
      if (groupItems(group).length >= Number(group.dataset.limit)) return;
      const card = template.content.firstElementChild.cloneNode(true);
      grid.append(card);
      const binding = bindCard(card);
      syncGroup(group);
      return binding;
    };
    const batch = files => {
      for (const file of files) {
        const card = append();
        if (!card) break;
        card.upload(file);
      }
    };
    syncGroup(group);
    add.addEventListener('click', () => openLibrary({
      icon:0, trigger:add, multiple:true,
      choose:(...args)=>append()?.choose(...args),
      upload:selected=>selected ? batch(selected) : files.click(),
    }));
    files.addEventListener('change',()=>{batch(files.files);files.value='';});
    add.addEventListener('dragover', event=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();add.classList.add('pwa-drag');}});
    add.addEventListener('dragleave',()=>add.classList.remove('pwa-drag'));
    add.addEventListener('drop',event=>{event.preventDefault();add.classList.remove('pwa-drag');batch(event.dataTransfer.files);});
    let dragging;
    grid.addEventListener('dragstart',event=>{
      dragging=event.target.closest('.pwa-drag-handle')?.closest('.pwa-media-card');
      if(dragging){event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain','pwa-screenshot');}
    });
    const clear=()=>grid.querySelectorAll('.pwa-drag-over').forEach(el=>el.classList.remove('pwa-drag-over'));
    grid.addEventListener('dragend',()=>{dragging=null;clear();});
    grid.addEventListener('dragover',event=>{
      const target=event.target.closest('.pwa-media-card');
      if(dragging && target && target!==dragging){event.preventDefault();clear();target.classList.add('pwa-drag-over');}
    });
    grid.addEventListener('drop',event=>{
      const target=event.target.closest('.pwa-media-card');
      if(!dragging || !target || target===dragging || pending.has(target) || pending.has(dragging))return;
      event.preventDefault();
      if(groupItems(group).indexOf(dragging)<groupItems(group).indexOf(target)) target.after(dragging);
      else target.before(dragging);
      dragging=null;clear();syncGroup(group);changed();
      group.querySelector('.pwa-group-status').textContent=t('Screenshot moved.','Ekran görüntüsü taşındı.');
    });
  }

  const generator = root.querySelector('#pwa-generate-icon');
  if (generator && window.createImageBitmap) {
    const sourceInput = root.querySelector('#pwa-icon-source');
    const status = root.querySelector('#pwa-icon-status');
    const host = generator.closest('.pwa-brand-primary');
    const eligible = (_,w,h,mime) => ['image/png','image/jpeg'].includes(mime) && Number.isInteger(w) && Number.isInteger(h)
      && Math.min(w,h)>=512 && Math.max(w,h)<=4096;
    async function generate(source) {
      if (!source || pending.has(host)) return;
      pending.add(host);
      generator.disabled=true;
      status.textContent=t('Preparing icon sizes…','Simge boyutları hazırlanıyor…');
      let bitmap;
      try {
        let file=source;
        if(typeof source==='string'){
          const result=await fetch(safeMediaURL(source),{credentials:'omit',redirect:'error'});
          if(!result.ok || Number(result.headers.get('Content-Length'))>10485760)throw Error('image');
          file=await result.blob();
        }
        if(file.size>10485760)throw Error('image');
        const [width,height,mime]=await dimensions(file);
        if(!eligible(0,width,height,mime))throw Error('size');
        bitmap=await createImageBitmap(file);
        if(!eligible(0,bitmap.width,bitmap.height,mime))throw Error('size');
        const side=Math.min(bitmap.width,bitmap.height);
        // The generation options live in the App screen's Advanced disclosure;
        // a screen without them keeps the documented defaults.
        const paddingNode=root.querySelector('#pwa-icon-padding');
        const padding=paddingNode?Number(paddingNode.value)||0:0;
        const backgroundNode=root.querySelector('#pwa-icon-background');
        const fill=!!(backgroundNode&&backgroundNode.checked);
        const cards=[...root.querySelectorAll('.pwa-icon-list .pwa-media-card')];
        const staged=[];
        for(const [index,card] of cards.entries()){
          const size=Number(card.dataset.icon);
          status.textContent=t(`Uploading icon ${index+1} of 3…`,`Simge yükleniyor: ${index+1} / 3…`);
          const canvas=document.createElement('canvas');canvas.width=canvas.height=size;
          const ctx=canvas.getContext('2d');
          if(fill){ctx.fillStyle=root.querySelector('#pwa_background').value;ctx.fillRect(0,0,size,size);}
          const border=Math.round(size*(padding/100));
          ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,border,border,size-2*border,size-2*border);
          const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
          if(!blob)throw Error('image');
          const attachment=new File([blob],`web-app-icon-${size}.png`,{type:'image/png'});
          staged.push([card,await sendFile(attachment,size,size,'image/png'),size]);
        }
        for(const [card,src,size] of staged)bindings.get(card).choose(src,size,size);
        status.textContent=t('Three icons created. Save the draft to use them.','Üç simge oluşturuldu. Kullanmak için taslağı kaydedin.');
      } catch(error){
        status.textContent=error.message==='size'
          ? t('Choose a PNG or JPEG between 512 and 4,096 pixels on each side.','Her kenarı 512–4.096 piksel olan bir PNG veya JPEG seçin.')
          : t('Could not create all icon sizes. Draft icons were kept; any uploaded files remain in Media Library.','Tüm simge boyutları oluşturulamadı. Taslak simgeler değişmedi; yüklenen dosyalar Medya Kitaplığı’nda kalır.');
      } finally {bitmap?.close();generator.disabled=false;pending.delete(host);}
    }
    generator.hidden=false;
    generator.addEventListener('click',()=>openLibrary({icon:0,choose:generate,upload:file=>file?generate(file):sourceInput.click(),trigger:generator,eligible}));
    sourceInput.addEventListener('change',()=>{generate(sourceInput.files[0]);sourceInput.value='';});
    // First-run suggestion: the core "site icon" setting holds an attachment id.
    // The server can read the setting but not the attachment, so the browser
    // resolves the URL with the administrator's own session and reuses the same
    // resize/upload path.
    const siteIcon=root.querySelector('#pwa-use-site-icon');
    if(siteIcon){
      siteIcon.hidden=false;
      siteIcon.addEventListener('click',async()=>{
        const id=Number(siteIcon.dataset.siteIcon);
        if(!Number.isInteger(id)||id<=0)return;
        siteIcon.disabled=true;
        status.textContent=t('Loading your site icon…','Site simgeniz yükleniyor…');
        try{
          const response=await fetch(media.rest+'/'+id,{credentials:'same-origin',redirect:'error'});
          if(!response.ok)throw Error('site');
          const attachment=await response.json();
          await generate(safeMediaURL(attachment.source_url));
        }catch{
          status.textContent=t('Your site icon could not be loaded. Choose an image file instead.','Site simgeniz yüklenemedi. Bunun yerine bir görsel dosyası seçin.');
        }finally{siteIcon.disabled=false;}
      });
    }
  }
  const copy = root.querySelector('#pwa-copy');
  if (copy && navigator.clipboard) {
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      const status = root.querySelector('#pwa-copy-status');
      try { await navigator.clipboard.writeText(root.querySelector('#pwa-shortcode').textContent); status.textContent = t('Copied.', 'Kopyalandı.'); }
      catch { status.textContent = t('Could not copy. Select and copy the shortcode manually.', 'Kopyalanamadı. Kısa kodu elle seçip kopyalayın.'); }
    });
  }
})();
