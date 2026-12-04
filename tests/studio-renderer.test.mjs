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
    this._text = '';
    this.style = { props: {}, setProperty(name, value) { this.props[name] = value; } };
  }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name]; }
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
        { src: 'javascript:alert(1)', width: 1, height: 1 },
      ],
      wide: [{ src: '/wp-content/uploads/d1.jpg', width: 1280, height: 720 }],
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
    benefits: ['Fast', 'Private', 'Offline-ready', 'Türkçe', 'ignored fifth'],
    button_label: 'Get the app',
  },
  strings: {
    install: 'Install app',
    close: 'Close',
    title: 'Install this app',
    benefits: 'What you can do',
    manual_title: 'How to install',
    unsupported: 'Use your browser menu.',
    manual: { ios_safari: 'In Safari, tap Share → Add to Home Screen.', other: 'Look in the browser menu.' },
  },
};

function walk(node, visit) {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

function byClass(root, className) {
  const found = [];
  walk(root, node => { if (node.className === className) found.push(node); });
  return found;
}

test('minimal template renders every value as text, never as markup', () => {
  const dialog = renderer.renderDialog(view);
  assert.equal(dialog.tagName, 'DIALOG');
  const titles = byClass(dialog, 'pwa-studio-title');
  assert.equal(titles.length, 1);
  assert.equal(titles[0].textContent, view.app.name, 'the payload stays literal text');
  const description = byClass(dialog, 'pwa-studio-description')[0];
  assert.equal(description.textContent, 'An “example” app & more');
  const caption = byClass(dialog, 'pwa-studio-caption')[0];
  assert.equal(caption.textContent, 'Home <b>');
  const steps = byClass(dialog, 'pwa-studio-steps')[0];
  assert.equal(steps.textContent, 'Look in the browser menu.');
});

test('invalid URLs and colours are dropped instead of reaching the DOM', () => {
  const dialog = renderer.renderDialog(view);
  const images = [];
  walk(dialog, node => { if (node.tagName === 'IMG') images.push(node); });
  assert.deepEqual(images.map(img => img.attrs.src), ['/wp-content/uploads/icon.png', '/wp-content/uploads/m1.png']);
  assert.ok(!dialog.textContent.includes('javascript:'));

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
  assert.equal(hostile.attrs['data-pwa-studio-align'], 'center');
});

test('design booleans, limits and server strings are respected', () => {
  const off = { ...view, design: { ...view.design, show_description: false, show_screenshots: false, show_close: false, benefits: [] } };
  const dialog = renderer.renderDialog(off);
  assert.equal(byClass(dialog, 'pwa-studio-description').length, 0);
  assert.equal(byClass(dialog, 'pwa-studio-shot').length, 0);
  assert.equal(byClass(dialog, 'pwa-studio-close').length, 0);
  assert.equal(byClass(dialog, 'pwa-studio-benefits').length, 0);

  const many = { ...view, design: { ...view.design, benefits: ['1', '2', '3', '4', '5', '6'] } };
  const lists = byClass(renderer.renderDialog(many), 'pwa-studio-benefits');
  assert.equal(lists.length, 1, 'minimal renders one benefits list');
  assert.equal(lists[0].children.length, 4, 'only four benefits are rendered');

  const localized = renderer.renderDialog({ ...view, strings: { ...view.strings, install: 'Yükle', close: 'Kapat' } }, 'ios_safari');
  assert.equal(byClass(localized, 'pwa-studio-install')[0].textContent, 'Get the app', 'button_label wins over the string');
  assert.equal(byClass(localized, 'pwa-studio-steps')[0].textContent, view.strings.manual.ios_safari);
  const noLabel = renderer.renderDialog({ ...view, design: { ...view.design, button_label: '' }, strings: { ...view.strings, install: 'Yükle' } });
  assert.equal(byClass(noLabel, 'pwa-studio-install')[0].textContent, 'Yükle');
});

test('manualSteps is keyed by platform with an explicit fallback', () => {
  const ios = renderer.manualSteps(view, 'ios_safari');
  assert.equal(ios.textContent, view.strings.manual.ios_safari);
  const unknown = renderer.manualSteps(view, 'beos');
  assert.equal(unknown.textContent, view.strings.manual.other);
  const missing = renderer.manualSteps({ ...view, strings: { ...view.strings, manual: {} } }, 'android_chrome');
  assert.equal(missing.textContent, view.strings.unsupported);
});

test('only the implemented template exists in phase 1 and unknown values fall back', () => {
  assert.deepEqual(Array.from(renderer.templates), ['minimal', 'appstore', 'sheet', 'dialog', 'banner']);
  const fallback = renderer.renderDialog({ ...view, design: { ...view.design, template: 'nonsense' } });
  assert.equal(byClass(fallback, 'pwa-studio-title').length, 1);
  const appstore = renderer.renderDialog({ ...view, design: { ...view.design, template: 'appstore' } });
  assert.equal(appstore.tagName, 'DIALOG');
});

test('the renderer source never reaches an HTML parser or evaluator', () => {
  assert.doesNotMatch(source, /\.innerHTML/);
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /new\s+Function\s*\(/);
  assert.doesNotMatch(source, /['"]blob:/);
  assert.doesNotMatch(source, /document\.write/);
  // And the stylesheet honours the accessibility constraints.
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
});
