(() => {
  'use strict';
  const links = [...document.querySelectorAll('a.pwa-install[href="#pwa-install-help"]')];
  if (!links.length || !window.isSecureContext) return;
  const manifests = [...document.querySelectorAll('link[rel~="manifest"]')];
  if (manifests.length !== 1) return;
  const url = new URL(manifests[0].href);
  if (url.origin !== location.origin || !url.pathname.endsWith('/wp-json/pursae-web-app/v1/manifest')) return;

  const tr = /^tr(?:-|$)/i.test(document.documentElement.lang);
  const t = (en, turkish) => tr ? turkish : en;
  const modes = ['standalone', 'fullscreen', 'minimal-ui'].map(mode => matchMedia('(display-mode: ' + mode + ')'));
  let installed = false;
  let deferred = null;
  let busy = false;
  const standalone = () => navigator.standalone === true || modes.some(mode => mode.matches);
  const refresh = () => links.forEach(link => { link.hidden = installed || standalone(); });
  modes.forEach(mode => mode.addEventListener('change', refresh));
  refresh();
  addEventListener('beforeinstallprompt', event => {
    if (installed || standalone()) return;
    if (typeof event.prompt === 'function') {
      event.preventDefault();
      deferred = event;
    }
  });
  addEventListener('appinstalled', () => {
    installed = true; deferred = null; refresh();
  });
  function guidance() {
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
  function showHelp(trigger) {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) {
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = guidance();
      trigger.replaceWith(message);
      return;
    }
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'pwa-help';
      dialog.setAttribute('aria-label', t('Installation help', 'Yükleme yardımı'));
      const title = document.createElement('h2');
      title.textContent = t('Install this app', 'Bu uygulamayı yükleyin');
      const details = document.createElement('p');
      details.textContent = guidance();
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = t('Close', 'Kapat');
      close.addEventListener('click', () => dialog.close());
      dialog.append(title, details, close);
      document.body.append(dialog);
    }
    if (!dialog.open) {
      dialog.addEventListener('close', () => trigger.focus(), { once: true });
      dialog.showModal();
    }
  }
  document.addEventListener('click', async event => {
    const trigger = event.target instanceof Element ? event.target.closest('a.pwa-install') : null;
    if (!trigger || !links.includes(trigger)) return;
    event.preventDefault();
    if (standalone() || installed || busy) return;
    if (!deferred) return showHelp(trigger);
    const prompt = deferred;
    deferred = null;
    busy = true;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      if (!installed && !standalone()) showHelp(trigger);
    } finally {
      busy = false;
    }
  });
})();
