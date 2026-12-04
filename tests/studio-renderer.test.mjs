import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/renderer.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../assets/css/studio.css', import.meta.url), 'utf8');

// A deliberately tiny DOM: enough for the renderer, and hostile to innerHTML so
// the test fails if any data ever reaches an HTML parser.
class Dom {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.className = '';
    this.hidden = false;
    this._text = '';
    this.style = { props: {}, setProperty(name, value) { this.props[name] = value; } };
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name]; }
  removeAttribute(name) { delete this.attrs[name]; }
  append(...items) { this.children.push(...items); }
  set innerHTML(_) { throw new Error('innerHTML must never be assigned'); }
  get innerHTML() { throw new Error('innerHTML must never be read'); }
}

function loadRenderer() {
  const sandbox = {
    window: {},
    document: { createElement: tag => new Dom(tag) },
    console,
  };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.PursaeRenderer;
}

const renderer = loadRenderer();

const view = {
  app: {
    name: 'Example </script><script>alert(1)</script>',
    short_name: 'Example',
    description: 'An “example” app & more',
    icon: '/wp-content/uploads/icon.png',
    origin: 'https://example.test',
    screenshots: {
      narrow: [
        { src: '/wp-content/uploads/m1.png', width: 720, height: 1280, label: 'Home <b>' },
        { src: '/wp-content/uploads/m2.png', width: 720, height: 1280, label: 'Second' },
        { src: 'javascript:alert(1)', width: 1, height: 1 },
      ],
      wide: [{ src: '/wp-content/uploads/d1.jpg', width: 1280, height: 720, label: 'Wide' }],
    },
  },
  design: {
    enabled: true,
    template: 'minimal',
    theme: 'dark',
    colors: { background: '#101010', text: '#fefefe', accent: '#ffcc00', button: '#ffcc00', button_text: '#101010' },
    radius: 18,
    align: 'center',
    show_screenshots: true,
    show_description: true,
    show_origin: true,
    show_close: true,
    benefits: ['Home-screen access', 'A dedicated window', 'Türkçe', 'No app store needed', 'ignored fifth'],
    button_label: 'Get the app',
  },
  strings: {
    install: 'Install app',
    not_now: 'Not now',
    close: 'Close',
    title: 'Install this app',
    benefits: 'What you can do',
    screenshots: 'Screenshots',
    manual_title: 'How to install',
    unsupported: 'Use your browser menu.',
    via_browser: 'Install via your browser',
    installed: 'Installed.',
    prev_screenshot: 'Previous screenshot',
    next_screenshot: 'Next screenshot',
    manual: { ios_safari: 'In Safari, tap Share → Add to Home Screen.', other: 'Look in the browser menu.' },
  },
};

function walk(node, visit) {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

function all(root, predicate) {
  const found = [];
  walk(root, node => { if (predicate(node)) found.push(node); });
  return found;
}

const byClass = (root, className) => all(root, node => node.className.split(' ').includes(className));
const byAttr = (root, attr) => all(root, node => attr in node.attrs);

test('all five templates plus auto are offered and every template renders', () => {
  assert.deepEqual(Array.from(renderer.templates), ['minimal', 'appstore', 'sheet', 'dialog', 'banner']);
  assert.deepEqual(Array.from(renderer.templateChoices), ['minimal', 'appstore', 'sheet', 'dialog', 'banner', 'auto']);
  for (const template of renderer.templates) {
    const built = renderer.render(view, { template, platform: 'ios_safari', width: 1280 });
    assert.equal(built.template, template);
    assert.equal(built.element.attrs['data-pwa-studio-template'], template);
    // Every template carries exactly one install action, the visible
    // "via your browser" label, the manual block and a status line.
    assert.equal(byAttr(built.element, 'data-pwa-studio-install').length, 1, template + ' install action');
    assert.equal(byClass(built.element, 'pwa-studio-via').length, 1, template + ' browser label');
    assert.equal(byAttr(built.element, 'data-pwa-studio-manual').length, 1, template + ' manual block');
    assert.equal(byAttr(built.element, 'data-pwa-studio-status').length, 1, template + ' status line');
    assert.equal(byClass(built.element, 'pwa-studio-via')[0].textContent, 'Install via your browser');
    assert.equal(byClass(built.element, 'pwa-studio-steps')[0].textContent, view.strings.manual.ios_safari);
  }
});

test('modal templates use role=dialog and aria-modal; sheet and banner are named regions', () => {
  const expectations = { minimal: true, appstore: true, dialog: true, sheet: false, banner: false };
  for (const [template, modal] of Object.entries(expectations)) {
    const built = renderer.render(view, { template, width: 1280 });
    assert.equal(built.modal, modal, template);
    assert.equal(built.element.tagName, modal ? 'DIALOG' : 'SECTION', template);
    if (modal) {
      assert.equal(built.element.attrs.role, 'dialog');
      assert.equal(built.element.attrs['aria-modal'], 'true');
      assert.ok(built.element.attrs['aria-labelledby']);
      assert.equal(byClass(built.element, 'pwa-studio-title')[0].attrs.id, built.element.attrs['aria-labelledby']);
    } else {
      assert.equal(built.element.attrs.role, 'region');
      assert.equal(built.element.attrs['aria-label'], view.strings.title);
      assert.equal(built.element.attrs['aria-modal'], undefined);
    }
  }
});

test('a modal template always keeps its close control; a banner may omit it', () => {
  const noClose = { ...view, design: { ...view.design, show_close: false } };
  for (const template of ['minimal', 'appstore', 'dialog']) {
    assert.equal(byAttr(renderer.render(noClose, { template }).element, 'data-pwa-studio-close').length, 1, template);
  }
  for (const template of ['sheet', 'banner']) {
    assert.equal(byAttr(renderer.render(noClose, { template }).element, 'data-pwa-studio-close').length, 0, template);
  }
  const dismissable = renderer.render(view, { template: 'banner' });
  const close = byAttr(dismissable.element, 'data-pwa-studio-close')[0];
  // The compact banner carries an icon button with an accessible name instead of
  // a second text button.
  assert.equal(close.textContent, '\u00d7');
  assert.equal(close.attrs['aria-label'], 'Close');
});

test('auto picks the narrow template below the breakpoint and the wide one above', () => {
  const auto = { ...view, design: { ...view.design, template: 'auto', mobile_template: 'sheet', desktop_template: 'dialog' } };
  assert.equal(renderer.render(auto, { width: 390 }).template, 'sheet');
  assert.equal(renderer.render(auto, { width: 767 }).template, 'sheet');
  assert.equal(renderer.render(auto, { width: 768 }).template, 'dialog');
  assert.equal(renderer.render(auto, { width: 1280 }).template, 'dialog');
  const flipped = { ...view, design: { ...auto.design, mobile_template: 'banner', desktop_template: 'appstore' } };
  assert.equal(renderer.render(flipped, { width: 390 }).template, 'banner');
  assert.equal(renderer.render(flipped, { width: 1280 }).template, 'appstore');
  // Missing preferences fall back to the shipped sheet/dialog pair.
  assert.equal(renderer.render({ ...view, design: { ...view.design, template: 'auto' } }, { width: 390 }).template, 'sheet');
  assert.equal(renderer.render({ ...view, design: { ...view.design, template: 'auto' } }, { width: 1280 }).template, 'dialog');
  // resolveTemplate is exported for the admin preview's automatic label.
  assert.equal(renderer.resolveTemplate(auto.design, 400), 'sheet');
  assert.equal(renderer.resolveTemplate(auto.design, 1400), 'dialog');
});

test('payload values stay literal text, never markup', () => {
  const built = renderer.render(view, { template: 'appstore' });
  assert.equal(byClass(built.element, 'pwa-studio-title')[0].textContent, view.app.name);
  assert.equal(byClass(built.element, 'pwa-studio-description')[0].textContent, 'An “example” app & more');
  // Benefits render as list items with escaped text and are capped at four.
  const items = all(built.element, node => node.tagName === 'LI');
  assert.deepEqual(items.map(i => i.textContent), ['Home-screen access', 'A dedicated window', 'Türkçe', 'No app store needed']);
  const hostile = {
    ...view,
    design: { ...view.design, benefits: ['</li><img src=x onerror=alert(1)>', '<script>x</script>'] },
    strings: { ...view.strings, install: '<b>Install</b>' },
  };
  const text = renderer.render(hostile, { template: 'minimal' }).element.textContent;
  assert.ok(text.includes('</li><img src=x onerror=alert(1)>'), 'benefit is stored as text');
  assert.ok(!all(renderer.render(hostile, { template: 'minimal' }).element, n => n.tagName === 'IMG').some(img => img.attrs.src === 'x'));
});

test('only safe image URLs reach the DOM and screenshots can be switched off', () => {
  const images = all(renderer.render(view, { template: 'appstore' }).element, node => node.tagName === 'IMG');
  const shots = images.filter(img => img.className.split(' ').includes('pwa-studio-screenshot'));
  const sources = shots.map(img => img.attrs.src);
  assert.ok(!sources.includes('javascript:alert(1)'), 'unsafe URL dropped');
  assert.equal(sources.filter(src => src.includes('/wp-content/uploads/m')).length, 2);
  for (const img of shots) {
    assert.equal(img.attrs.loading, 'lazy');
    assert.equal(img.attrs.decoding, 'async');
  }
  const off = { ...view, design: { ...view.design, show_screenshots: false, show_description: false, show_origin: false } };
  const built = renderer.render(off, { template: 'minimal' }).element;
  assert.equal(byClass(built, 'pwa-studio-gallery').length, 0);
  assert.equal(all(built, node => node.tagName === 'IMG').length, 1, 'only the app icon remains');
  assert.equal(byClass(built, 'pwa-studio-description').length, 0);
  assert.equal(byClass(built, 'pwa-studio-origin').length, 0);
});

test('the carousel is a scroll-snap track with keyboard-reachable buttons', () => {
  const built = renderer.render(view, { template: 'appstore' }).element;
  const track = byAttr(built, 'data-pwa-studio-track')[0];
  assert.equal(track.attrs.role, 'group');
  assert.equal(track.attrs.tabindex, '0');
  assert.equal(track.attrs['aria-label'], 'Screenshots');
  const buttons = byAttr(built, 'data-pwa-studio-scroll');
  assert.equal(buttons.length, 2);
  assert.deepEqual(buttons.map(b => b.attrs['aria-label']), ['Previous screenshot', 'Next screenshot']);
  assert.ok(buttons.every(b => b.attrs.type === 'button'));
  const single = { ...view, app: { ...view.app, screenshots: { narrow: [view.app.screenshots.narrow[0]], wide: [] } } };
  assert.equal(byAttr(renderer.render(single, { template: 'appstore' }).element, 'data-pwa-studio-scroll').length, 0);
});

test('invalid design values are dropped instead of reaching CSS', () => {
  const hostile = renderer.applyDesign(new Dom('div'), {
    colors: { background: 'red;}body{display:none', text: '#12345', accent: '#ffcc00' },
    radius: 999,
    template: 'evil',
    align: 'justify',
  });
  assert.equal(hostile.style.props['--pwa-studio-bg'], undefined);
  assert.equal(hostile.style.props['--pwa-studio-text'], undefined);
  assert.equal(hostile.style.props['--pwa-studio-accent'], '#ffcc00');
  assert.equal(hostile.style.props['--pwa-studio-radius'], '12px');
  assert.equal(hostile.attrs['data-pwa-studio-template'], 'minimal');
  // The fallback alignment is the shipped "start" default, not centre.
  assert.equal(hostile.attrs['data-pwa-studio-align'], 'start');
  const unknown = renderer.render({ ...view, design: { ...view.design, template: 'nonsense' } }, { width: 800 });
  assert.equal(unknown.template, 'minimal');
});

test('button label wins over the localized string and manual steps are keyed by platform', () => {
  const localized = renderer.render({ ...view, strings: { ...view.strings, install: 'Yükle' } }, { template: 'minimal', platform: 'ios_safari' }).element;
  assert.equal(byAttr(localized, 'data-pwa-studio-install')[0].textContent, 'Get the app');
  assert.equal(byClass(localized, 'pwa-studio-steps')[0].textContent, view.strings.manual.ios_safari);
  const noLabel = renderer.render({ ...view, design: { ...view.design, button_label: '' }, strings: { ...view.strings, install: 'Yükle' } }, { template: 'minimal' }).element;
  assert.equal(byAttr(noLabel, 'data-pwa-studio-install')[0].textContent, 'Yükle');
  assert.equal(renderer.manualSteps(view, 'beos').textContent, view.strings.manual.other);
  assert.equal(renderer.manualSteps({ ...view, strings: { ...view.strings, manual: {} } }, 'android_chrome').textContent, view.strings.unsupported);
});

test('renderDialog stays available for callers that only need the element', () => {
  const element = renderer.renderDialog(view, 'other', 390);
  assert.equal(element.tagName, 'DIALOG');
  assert.ok(byClass(element, 'pwa-studio-title').length === 1);
});

test('the renderer source never reaches an HTML parser or evaluator', () => {
  assert.doesNotMatch(source, /\.innerHTML/);
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /new\s+Function\s*\(/);
  assert.doesNotMatch(source, /['"]blob:/);
  assert.doesNotMatch(source, /document\.write/);
  assert.doesNotMatch(source, /insertAdjacentHTML/);
  // And the stylesheet honours the accessibility/behaviour constraints.
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /scroll-snap-type: x mandatory/);
  assert.match(css, /min-block-size: 44px/);
  assert.match(css, /color-scheme/);
  assert.doesNotMatch(css, /!important\s*{[^}]*}\s*$/m);
});

// ---------------------------------------------------------- Phase 6 promotion

const promoView = {
  app: {
    name: 'Example </script><script>alert(1)</script>',
    short_name: 'Example',
    description: 'An “example” app & more',
    icon: '/wp-content/uploads/icon.png',
    origin: 'https://example.test',
    screenshots: { narrow: [], wide: [] },
  },
  design: { template: 'minimal', theme: 'dark', colors: { background: '#101010', text: '#fefefe', accent: '#ffcc00', button: '#ffcc00', button_text: '#101010' }, radius: 18, align: 'start' },
  promotion: { enabled: true, placement: 'bottom', opens_template: 'minimal', message: 'Install <b>this</b> & that?' },
  strings: {
    install: 'Install app', not_now: 'Not now', close: 'Close', title: 'Install this app',
    via_browser: 'Install via your browser', manual_title: 'How to install', unsupported: 'Manual',
    promotion_message: 'Default honest line', later: 'Later', never: "Don't show again", details: 'Details', dismiss_choices: 'Dismiss options',
    manual: { other: 'Open the browser menu.' },
  },
};

const walkPromo = node => [node, ...node.children.flatMap(walkPromo)];
const findPromo = (node, predicate) => walkPromo(node).find(predicate);
const findAllPromo = (node, predicate) => walkPromo(node).filter(predicate);

test('promotion: every placement reuses the install-interface components', () => {
  for (const placement of ['top', 'bottom', 'floating', 'inline', 'sheet']) {
    const el = renderer.renderPromotion(promoView, { placement });
    assert.equal(el.tagName, placement === 'floating' ? 'ASIDE' : 'SECTION');
    assert.ok(el.className.includes('pwa-studio-interface'), placement + ' does not reuse the shared interface class');
    assert.ok(el.className.includes('pwa-promo-' + placement));
    assert.equal(el.getAttribute('role'), 'region');
    assert.equal(el.getAttribute('aria-label'), 'Install this app');
    assert.equal(el.getAttribute('data-pwa-promo'), placement);
    assert.equal(el.getAttribute('data-pwa-studio-theme'), 'dark');
    assert.equal(el.style.props['--pwa-studio-bg'], '#101010');

    const open = findPromo(el, node => node.attrs && node.attrs['data-pwa-promo-open'] !== undefined);
    assert.ok(open, placement + ' has no open/details control');
    if (placement === 'floating') {
      // D3: the FAB opens an expanded panel that carries the real install action
      // and the manual steps, so the placement is never a dead button.
      assert.equal(findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-expand'] !== undefined).length, 1, 'the floating fallback panel is missing');
      assert.equal(findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-install'] !== undefined).length, 1, 'floating has no install action');
      assert.equal(findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-manual'] !== undefined).length, 1, 'floating has no manual steps');
      const kinds = findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-dismiss'] !== undefined).map(node => node.attrs['data-pwa-promo-dismiss']);
      assert.deepEqual(kinds, ['page', 'session', 'never', 'never', 'default'], 'floating dismissal choices');
      continue;
    }
    const message = findPromo(el, node => node.className === 'pwa-studio-message');
    assert.equal(message.textContent, 'Install <b>this</b> & that?', placement + ' message must be plain text');
    assert.equal(findPromo(el, node => node.className === 'pwa-studio-via').textContent, 'Install via your browser');
    const kinds = findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-dismiss'] !== undefined).map(node => node.attrs['data-pwa-promo-dismiss']);
    assert.deepEqual(kinds, ['never', 'default'], placement + ' dismissal choices');
    // One compact row: icon, text block, Install, Details, persistent link, ×.
    const row = findPromo(el, node => node.className === 'pwa-promo-row');
    assert.ok(row, placement + ' is not rendered as one compact row');
    const close = findPromo(el, node => node.className === 'pwa-promo-close');
    assert.equal(close.textContent, '\u00d7');
    assert.equal(close.getAttribute('aria-label'), 'Dismiss options');
    assert.equal(findPromo(el, node => node.className === 'pwa-promo-never').textContent, "Don't show again");
    assert.equal(findAllPromo(el, node => node.attrs && node.attrs['data-pwa-promo-install'] !== undefined).length, 1);
    assert.equal('hidden' in findPromo(el, node => node.className === 'pwa-studio-manual').attrs, true, 'manual steps stay hidden until needed');
  }
});

test('promotion: the floating button is a compact open control with a dismissal menu', () => {
  const el = renderer.renderPromotion(promoView, { placement: 'floating' });
  const open = findPromo(el, node => node.className === 'pwa-promo-fab');
  assert.ok(open.textContent.includes('Install app'));
  const toggle = findPromo(el, node => node.attrs && node.attrs['data-pwa-promo-dismiss-toggle'] !== undefined);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(toggle.getAttribute('aria-label'), 'Dismiss options');
  const menu = findPromo(el, node => node.className === 'pwa-promo-fab-menu');
  assert.equal('hidden' in menu.attrs, true);
});

test('promotion: the default copy is honest and folded into the model', () => {
  const el = renderer.renderPromotion(Object.assign({}, promoView, { promotion: { enabled: true, placement: 'bottom' } }), {});
  const message = findPromo(el, node => node.className === 'pwa-studio-message');
  assert.equal(message.textContent, 'Default honest line');
  for (const forbidden of ['Only today', 'Hurry', 'Limited time', 'countdown']) {
    assert.equal(message.textContent.includes(forbidden), false);
  }
});

test('promotion: an unknown placement falls back to the bottom banner', () => {
  const el = renderer.renderPromotion(promoView, { placement: 'corner' });
  assert.equal(el.getAttribute('data-pwa-promo'), 'bottom');
  assert.ok(el.className.includes('pwa-promo-bottom'));
});

test('promotion: preview and data values cannot inject markup or styles', () => {
  const evil = Object.assign({}, promoView, {
    promotion: { enabled: true, placement: 'top', message: '"><img src=x onerror=alert(1)>' },
    design: { template: 'minimal', theme: 'light', colors: { background: 'red; background-image:url(x)', text: '#fff' }, radius: 999 },
  });
  const el = renderer.renderPromotion(evil, { placement: 'top', preview: true });
  assert.ok(el.className.includes('pwa-promo-preview-surface'));
  assert.equal(el.style.props['--pwa-studio-bg'], undefined, 'invalid colour reached a custom property');
  assert.equal(el.style.props['--pwa-studio-radius'], '12px', 'invalid radius was not replaced');
  const message = findPromo(el, node => node.className === 'pwa-studio-message');
  assert.equal(message.textContent, '"><img src=x onerror=alert(1)>');
  assert.equal(message.children.length, 0, 'the message was parsed as markup');
});

test('promotion: renderer source never prompts, focuses or fetches', () => {
  for (const forbidden of ['prompt(', '.focus(', 'fetch(', 'XMLHttpRequest', 'eval(']) {
    assert.equal(source.includes(forbidden), false, 'renderer.js must not contain ' + forbidden);
  }
  assert.ok(typeof renderer.renderPromotion === 'function');
  assert.deepEqual(Array.from(renderer.promotionPlacements), ['top', 'bottom', 'floating', 'inline', 'sheet']);
});
