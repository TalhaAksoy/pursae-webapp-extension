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

  // Platform guidance is CAPABILITY-FIRST (RC.5 §18 F). Capability comes from the
  // beforeinstallprompt event in install.js; this dialog only runs when there is
  // nothing better to offer. The signals used here are capability/platform facts:
  //
  //   * display-mode / navigator.standalone  → the app is already installed,
  //   * navigator.share                      → a native share sheet exists, so the
  //                                            iOS wording may name Share,
  //   * the user agent                       → last, and only to choose WORDS
  //                                            (menu or address bar), never to
  //                                            decide whether installing is possible.
  const cap = (caps) => {
    if (caps && typeof caps === 'object') return caps;
    const ua = navigator.userAgent || '';
    let installed = navigator.standalone === true;
    try {
      if (!installed && typeof matchMedia === 'function') installed = matchMedia('(display-mode: standalone)').matches;
    } catch { /* no matchMedia */ }
    return {
      userAgent: ua,
      platform: navigator.platform || '',
      maxTouchPoints: Number(navigator.maxTouchPoints) || 0,
      share: typeof navigator.share === 'function',
      installed,
    };
  };

  // platform maps capability + platform signals onto one stable guidance key.
  function platform(caps) {
    const c = cap(caps);
    if (c.installed) return 'installed';
    const ua = String(c.userAgent || '');
    if (/FBAN|FBAV|Instagram|Line\//i.test(ua)) return 'in-app';
    const ios = /iPhone|iPad|iPod/i.test(ua) || (c.platform === 'MacIntel' && Number(c.maxTouchPoints) > 1);
    if (ios) return c.share ? 'ios-share' : 'ios-menu';
    if (/SamsungBrowser/i.test(ua)) return 'samsung';
    if (/Android/i.test(ua)) {
      if (/Firefox|FxiOS/i.test(ua)) return 'firefox-android';
      if (/EdgA?\//i.test(ua)) return 'edge-android';
      return 'android-chrome';
    }
    if (/Edg\//i.test(ua)) return 'edge-desktop';
    if (/Firefox|FxiOS/i.test(ua)) return 'firefox-desktop';
    if (/Chrome|Chromium|CriOS/i.test(ua)) return 'chromium-desktop';
    if (/Macintosh/i.test(ua) && /Safari/i.test(ua)) return c.share ? 'safari-mac-share' : 'safari-mac';
    return 'generic';
  }

  function fallback(caps) {
    const text = {
      installed: () => t('This site is already installed. Open it from your home screen or app list.',
        'Bu site zaten yüklü. Ana ekranınızdan veya uygulama listenizden açın.'),
      'in-app': () => t('Open this page in your regular browser, then look for an install option.',
        'Bu sayfayı normal tarayıcınızda açın ve yükleme seçeneğini arayın.'),
      'ios-share': () => t('In Safari, open Share → Add to Home Screen, then confirm.',
        'Safari’de Paylaş → Ana Ekrana Ekle seçeneğini açın ve onaylayın.'),
      'ios-menu': () => t('Open the browser menu (⋯) and choose Add to Home Screen, if available.',
        'Tarayıcı menüsünü (⋯) açın ve varsa Ana Ekrana Ekle seçeneğini kullanın.'),
      samsung: () => t('Open your browser menu and choose Install app or Add to Home screen, if available.',
        'Tarayıcı menüsünde varsa Uygulamayı yükle veya Ana ekrana ekle seçeneğini kullanın.'),
      'android-chrome': () => t('Open your browser menu and choose Install app or Add to Home screen, if available.',
        'Tarayıcı menüsünde varsa Uygulamayı yükle veya Ana ekrana ekle seçeneğini kullanın.'),
      'firefox-android': () => t('Firefox on Android has no install prompt. Add this site to your home screen from the browser menu.',
        'Android Firefox’ta yükleme istemi yoktur. Siteyi tarayıcı menüsünden ana ekranınıza ekleyin.'),
      'edge-android': () => t('In Edge, open the browser menu and choose Add to phone.',
        'Edge’de tarayıcı menüsünü açın ve Telefona ekle seçeneğini kullanın.'),
      'edge-desktop': () => t('In Edge, choose Apps → Install this site as an app from the browser menu.',
        'Edge’de tarayıcı menüsünden Uygulamalar → Bu siteyi uygulama olarak yükle seçeneğini kullanın.'),
      'firefox-desktop': () => t('Firefox has no install prompt on desktop. Use the browser menu to add this site to your shortcuts, or open it normally.',
        'Firefox masaüstünde yükleme istemi sunmaz. Siteyi tarayıcı menüsünden kısayollarınıza ekleyin veya normal şekilde açın.'),
      'chromium-desktop': () => t('Look for the install icon in the address bar, or choose Install from the browser menu.',
        'Adres çubuğundaki yükleme simgesine veya tarayıcı menüsündeki Yükle seçeneğine bakın.'),
      'safari-mac-share': () => t('In supported Safari versions, choose File → Add to Dock.',
        'Destekleyen Safari sürümlerinde Dosya → Dock’a Ekle seçeneğini kullanın.'),
      'safari-mac': () => t('In supported Safari versions, choose File → Add to Dock.',
        'Destekleyen Safari sürümlerinde Dosya → Dock’a Ekle seçeneğini kullanın.'),
      generic: () => t('Look for an install icon in the address bar or an install option in the browser menu. If neither is available, use the website normally.',
        'Adres çubuğunda yükleme simgesi veya tarayıcı menüsünde yükleme seçeneği arayın. İkisi de yoksa siteyi normal şekilde kullanın.'),
    };
    const key = platform(caps);
    return (text[key] || text.generic)();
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

  window.PursaeInstallHelp = { open, fallback, platform, capabilities: cap };
})();
