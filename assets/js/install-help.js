// Manual installation guidance and the help dialog.
//
// install.js inserts this file only when the visitor actually needs the manual
// instructions (the browser offers no install prompt for the existing install
// link, or a prompt failed) and the page has no published Studio island with
// per-platform strings. That keeps the rc.2 wording — and the sizeable string
// table behind it — off the critical path for every visitor who never opens the
// manual help (docs/studio/ARCHITECTURE.md §10.3).
//
// The wording below is the rc.2 text verbatim: a page without a Studio module
// must behave exactly like rc.2, including this dialog.
(() => {
  'use strict';
  const tr = /^tr(?:-|$)/i.test(document.documentElement.lang);
  const t = (en, turkish) => tr ? turkish : en;

  // Platform detection refines the wording only; capability comes from the
  // beforeinstallprompt event in install.js.
  function fallback() {
    const ua = navigator.userAgent || '';
    if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) {
      return t('Open this page in your regular browser, then look for an install option.',
        'Bu sayfayı normal tarayıcınızda açın ve yükleme seçeneğini arayın.');
    }
    if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      return t('In Safari, open Share → Add to Home Screen, then confirm.',
        'Safari’de Paylaş → Ana Ekrana Ekle seçeneğini açın ve onaylayın.');
    }
    if (/Android/i.test(ua)) return t('Open your browser menu and choose Install app or Add to Home screen, if available.',
      'Tarayıcı menüsünde varsa Uygulamayı yükle veya Ana ekrana ekle seçeneğini kullanın.');
    if (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrom(e|ium)|Edg|Firefox/i.test(ua)) {
      return t('In supported Safari versions, choose File → Add to Dock.',
        'Destekleyen Safari sürümlerinde Dosya → Dock’a Ekle seçeneğini kullanın.');
    }
    return t('Look for an install icon in the address bar or an install option in the browser menu. If neither is available, use the website normally.',
      'Adres çubuğunda yükleme simgesi veya tarayıcı menüsünde yükleme seçeneği arayın. İkisi de yoksa siteyi normal şekilde kullanın.');
  }

  let dialog;
  function open(trigger, opts) {
    const options = opts || {};
    const guidance = options.steps || fallback();
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) {
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = guidance;
      trigger.replaceWith(message);
      return;
    }
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'pwa-help';
      dialog.setAttribute('aria-label', t('Installation help', 'Yükleme yardımı'));
      const published = options.strings || {};
      const title = document.createElement('h2');
      title.textContent = typeof published.title === 'string' && published.title ? published.title : t('Install this app', 'Bu uygulamayı yükleyin');
      const details = document.createElement('p');
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = typeof published.close === 'string' && published.close ? published.close : t('Close', 'Kapat');
      close.addEventListener('click', () => dialog.close());
      dialog.append(title, details, close);
      document.body.append(dialog);
      dialog.pwaDetails = details;
    }
    // The guidance can differ per open (the site language can change without a
    // reload only in theory; keeping it current costs one assignment).
    dialog.pwaDetails.textContent = guidance;
    if (!dialog.open) {
      dialog.addEventListener('close', () => trigger.focus(), { once: true });
      dialog.showModal();
    }
  }

  window.PursaeInstallHelp = { open, fallback };
})();
