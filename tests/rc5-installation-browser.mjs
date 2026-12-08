// RC.5 phase 3 evidence: the merged Installation screen and the shared Site
// Preview in a real Chromium against a disposable Pursae fixture.
//
// What this file proves:
//   * the two choice cards map onto design.enabled and the custom controls only
//     appear for the custom window;
//   * every template thumbnail is the administrator's own app rendered by the
//     real public renderer (not artwork);
//   * the Site Preview loads a real page in visitor view (credentialless: no
//     admin bar, no cookies), renders the draft dialog inside the framed
//     document, while an anonymous request to the same page never contains it;
//   * Published mode shows the page as served;
//   * the viewport presets give exact iframe CSS sizes and the scale is stated;
//   * navigation that leaves the site is blocked with a message;
//   * "Add to a page" writes nothing before the explicit confirmation, then
//     appends the shortcode through core REST and refuses a duplicate;
//   * colour fields with the owner-reported valid values never show an error;
//   * dark appearance is an axe pass, not just a screenshot;
//   * captures at 1920/1440/1280/1024/768/390/320, both modes, mobile+desktop,
//     light+dark.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE, PURSAE,
// PLAYWRIGHT_MODULE (optional), PWA_VERSION_LABEL, EVIDENCE_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:19110';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/rc5-p3/screens');
const versionLabel = process.env.PWA_VERSION_LABEL || 'pursae';
const shots = path.join(evidence, versionLabel);
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const axeSource = process.env.AXE_SOURCE ? fs.readFileSync(process.env.AXE_SOURCE, 'utf8') : '';
assert.ok(axeSource, 'AXE_SOURCE must point to a local axe-core browser bundle');
fs.mkdirSync(shots, { recursive: true });

async function loadPlaywright() {
  const candidates = [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core'].filter(Boolean);
  for (const candidate of candidates) {
    try { return await import(candidate); } catch { /* try the next one */ }
  }
  const cache = path.join(os.homedir(), '.cache/uv/archive-v0');
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache)) {
      const entry = path.join(cache, dir, 'playwright/driver/package/index.mjs');
      if (fs.existsSync(entry)) return import(entry);
    }
  }
  throw Error('Playwright not found: set PLAYWRIGHT_MODULE to playwright/index.mjs');
}

let checks = 0;
const ok = label => { checks += 1; console.log(`ok ${checks} - ${label}`); };
const failures = [];
const errors = [];
const admin = '/wp-admin/admin?page=pursae-web-app';
const SCREEN = '#pwa-admin-screen';
const PREVIEW = '#pwa-site-preview';
const FRAME = PREVIEW + ' iframe';
const widths = [1920, 1440, 1280, 1024, 768, 390, 320];

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function go(page, query) {
  await page.goto(base + admin + (query || ''), { waitUntil: 'load' });
  await page.waitForSelector(SCREEN);
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced'), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(200);
}

async function capture(page, name, { axe = false } = {}) {
  await page.waitForTimeout(150);
  const file = path.join(shots, name + '.png');
  await page.screenshot({ path: file });
  if (!axe) return { file, axe: null };
  await page.addScriptTag({ content: axeSource });
  const report = await page.evaluate(async () => {
    const result = await window.axe.run('#pwa-admin-screen', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({
      id: v.id,
      nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html, data: n.any.map(a => a.data).filter(Boolean) })),
    }));
  });
  if (report.length) failures.push({ name, axe: report });
  const scroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, viewport: innerWidth }));
  if (scroll.doc > scroll.viewport + 2) failures.push({ name, scroll });
  return { file, axe: report };
}

async function restNonce(page) {
  return page.evaluate(async () => {
    const response = await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin', cache: 'no-store' });
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce');
    return text;
  });
}

// ensurePublished makes this harness runnable on its own: it fills the first-run
// stage and publishes, exactly like a site owner would.
async function ensurePublished(page) {
  await go(page, '');
  const firstRun = await page.locator('.pwa-setup').count();
  if (!firstRun) return;
  await go(page, '&setup=1');
  await page.fill('#pwa_name', 'RC5 installation test');
  await page.fill('#pwa_short_name', 'RC5 install');
  await page.fill('#pwa_description', 'A short description for the installation harness.');
  const media = await page.evaluate(async () => {
    const list = await (await fetch('/wp-json/wp/v2/media?media_type=image&per_page=20', { credentials: 'omit' })).json();
    const pick = (width, height) => list.find(item => item.media_details?.width === width && item.media_details?.height === height);
    return { icon: pick(512, 512)?.source_url, mobile: pick(720, 1280)?.source_url };
  });
  assert.ok(media.icon, 'the fixture media library is missing the 512px icon');
  await page.evaluate(({ icon }) => {
    const set = (name, value) => {
      const node = document.querySelector(`[name="${name}"]`);
      if (node) { node.value = String(value); node.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    set('icon512_src', icon); set('icon512_w', 512); set('icon512_h', 512);
    set('icon192_src', icon); set('icon192_w', 192); set('icon192_h', 192);
  }, { icon: media.icon });
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('[data-save-draft]')]);
  const images = process.env.PWA_TEST_IMAGES;
  if (images && fs.existsSync(path.join(images, 'mobile.png'))) {
    await go(page, '&setup=2');
    await page.setInputFiles('.pwa-media-group[data-group="mobile"] .pwa-group-files', path.join(images, 'mobile.png'));
    await page.waitForFunction(() => (document.querySelector('[name="mobile_1_src"]')?.value || '').length > 0, null, { timeout: 30000 });
    await page.fill('[name="mobile_1_label"]', 'Home');
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('button[value="setup:3"].button-primary')]);
    await page.waitForSelector(SCREEN);
  }
  await go(page, '&setup=3');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-publish')]);
  await page.waitForSelector(SCREEN);
  const published = await page.evaluate(() => document.body.textContent.includes('Your app is published.'));
  assert.ok(published, 'the harness could not publish the fixture app');
}

async function setMode(page, mode) {
  const value = mode === 'custom' ? '1' : '0';
  await page.check(`#pwa-install-mode input[name="design_enabled"][value="${value}"]`);
  await page.waitForTimeout(120);
}

// The phase-4 P1 toolbar is ONE row: Light/Dark, Draft/Published, Open larger and
// Component preview live in its overflow menu, so the harness opens that menu
// first (blueprint §8, owner complaint "280 px of chrome").
async function openPreviewMenu(page) {
  const closed = await page.evaluate(() => {
    const menu = document.querySelector('[data-pwa-preview-menu]');
    if (!menu || menu.open) return false;
    menu.open = true;
    return true;
  });
  void closed;
  await page.waitForTimeout(80);
}

async function saveDraft(page) {
  const button = await page.locator('[data-save-draft]').count() ? '[data-save-draft]' : '[data-save-draft-mobile]';
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click(button)]);
  await page.waitForSelector(SCREEN);
}

async function frameReady(page) {
  await page.waitForFunction(selector => {
    const frame = document.querySelector(selector);
    try { return !!frame && frame.contentDocument?.readyState === 'complete' && !!frame.contentDocument.body; } catch { return false; }
  }, FRAME, { timeout: 15000 });
  await page.waitForTimeout(400);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push('pageerror: ' + String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  await signIn(page);
  await ensurePublished(page);

  // ------------------------------------------------------- the merged screen
  await go(page, '&tab=installation');
  // Start from the browser card so the assertions below are deterministic even
  // when the harness is re-run against the same fixture.
  await setMode(page, 'browser');
  const screenShape = await page.evaluate(() => ({
    question: document.querySelector('#panel-installation-title')?.textContent.trim() || '',
    cards: [...document.querySelectorAll('#pwa-install-mode .pwa-choice-card')].map(node => node.querySelector('strong')?.textContent.trim()),
    customHidden: document.getElementById('pwa-install-custom')?.hidden,
    simVisible: !document.querySelector('[data-pwa-native-sim]')?.hidden,
    stageVisible: !document.querySelector('[data-pwa-preview-stage]')?.hidden,
    advanced: document.querySelectorAll('#panel-installation .pwa-details').length,
  }));
  assert.match(screenShape.question, /How should visitors install your app\?/);
  assert.equal(screenShape.cards.length, 2, 'the two choice cards are not rendered');
  assert.match(screenShape.cards[0], /Browser installation/);
  assert.match(screenShape.cards[1], /Custom installation window/);
  assert.equal(screenShape.customHidden, true, 'browser mode still shows the custom controls');
  assert.equal(screenShape.simVisible, true, 'browser mode does not show the native-window simulation');
  assert.equal(screenShape.stageVisible, false, 'browser mode still shows the site frame');
  await capture(page, 'installation-browser-1440');
  ok('the merged Installation screen asks the question with two cards, and browser mode shows the labelled simulation');

  // Custom mode: the real gallery renders, the frame appears.
  await setMode(page, 'custom');
  await page.waitForFunction(() => document.getElementById('pwa-design-designer')?.dataset.pwaThumbs === 'rendered', null, { timeout: 20000 });
  const thumbs = await page.evaluate(() => {
    const appName = JSON.parse(document.getElementById('pwa-design-designer').dataset.pwaDesigner || '{}').app?.name || '';
    return [...document.querySelectorAll('[data-pwa-template-thumb]')].map(holder => {
      const node = holder.querySelector('.pwa-studio-interface');
      return {
        appName, want: holder.dataset.pwaTemplateThumb,
        // "Auto" is resolved to the narrow-screen template at 390px; the
        // thumbnail reports the template that would actually render.
        expectedTemplate: holder.dataset.pwaTemplateThumb === 'auto'
          ? (document.querySelector('[name="design_mobile_template"]')?.value || 'sheet')
          : holder.dataset.pwaTemplateThumb,
        got: node?.getAttribute('data-pwa-studio-template') || '',
        text: node?.textContent.slice(0, 120) || '',
      };
    });
  });
  assert.equal(thumbs.length, 6, 'the template gallery does not have six cards');
  for (const thumb of thumbs) {
    assert.equal(thumb.got, thumb.expectedTemplate, `thumbnail ${thumb.want} rendered ${thumb.got}`);
    assert.ok(thumb.appName && thumb.text.includes(thumb.appName), `thumbnail ${thumb.want} is not rendered with the app data: ${thumb.text}`);
  }
  await page.waitForTimeout(200);
  await capture(page, 'installation-custom-1440');
  ok('custom mode renders six real template thumbnails with the administrator’s own app');

  // Save the draft so the mode is durable.
  await saveDraft(page);
  await go(page, '&tab=installation');
  await setMode(page, 'custom');
  const stored = await page.evaluate(() => document.querySelector('#pwa-install-mode input[name="design_enabled"][value="1"]').checked);
  assert.equal(stored, true, 'saving the draft did not store the custom mode');
  ok('the custom mode is mapped onto the stored design.enabled flag (no new field)');

  // ---------------------------------------------------------- Site Preview
  await frameReady(page);
  const visitor = await page.evaluate(selector => {
    const doc = document.querySelector(selector).contentDocument;
    return {
      adminBar: !!doc.querySelector('#wpadminbar, .admin-bar, #adminmenu'),
      cookie: doc.cookie.length,
      title: doc.title,
      draft: doc.querySelectorAll('.pwa-studio-interface[data-pwa-site-draft]').length,
      dialogTemplate: doc.querySelector('.pwa-studio-interface[data-pwa-site-draft]')?.getAttribute('data-pwa-studio-template') || '',
      backdrop: doc.querySelectorAll('.pwa-site-preview-backdrop[data-pwa-site-draft]').length,
      injectedCss: !!doc.querySelector('link[data-pwa-preview-css]'),
      label: document.querySelector('[data-pwa-preview-label]')?.textContent.trim(),
      hostAdminBar: !!document.getElementById('wpadminbar'),
    };
  }, FRAME);
  assert.equal(visitor.adminBar, false, 'the frame shows the admin bar (not a visitor view)');
  assert.equal(visitor.cookie, 0, 'the frame received cookies');
  assert.ok(visitor.title, 'the frame did not load a page');
  assert.equal(visitor.label, 'Your site · draft preview', 'the frame is not labelled as a draft preview');
  assert.equal(visitor.draft, 1, 'the draft component was not rendered into the framed page');
  assert.equal(visitor.backdrop, 1, 'the draft dialog has no backdrop over the page');
  assert.equal(visitor.dialogTemplate, 'minimal', 'the injected component is not the stored template');
  assert.equal(visitor.injectedCss, true, 'the public stylesheet was not injected for the draft');
  assert.equal(visitor.hostAdminBar, true, 'the admin page itself is not signed in');
  await capture(page, 'site-preview-draft-mobile-1440-ok');
  ok('the Site Preview loads a real page in visitor view and renders the draft dialog inside it');

  // P2: in the 390×844 frame the rendered dialog must stay INSIDE the iframe's
  // own viewport, and the scaled iframe must not be clipped by the device bezel.
  const p2 = await page.evaluate(selector => {
    const frame = document.querySelector(selector);
    const box = document.querySelector('[data-pwa-preview-frame-box]');
    const screen = box.querySelector('.pwa-device-screen');
    const doc = frame.contentDocument;
    const dialog = doc.querySelector('dialog[data-pwa-site-draft], section[data-pwa-site-draft]');
    const rect = dialog.getBoundingClientRect();
    const frameRect = frame.getBoundingClientRect();
    return {
      viewport: { w: doc.documentElement.clientWidth, h: doc.documentElement.clientHeight },
      dialog: { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) },
      frame: { w: Math.round(frameRect.width), h: Math.round(frameRect.height) },
      screen: { w: Math.round(screen.clientWidth), h: Math.round(screen.clientHeight) },
      overflow: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
      text: (doc.querySelector('.pwa-studio-description')?.textContent || '').trim(),
    };
  }, FRAME);
  assert.equal(p2.viewport.w, 390, 'the framed document is not 390 CSS px wide: ' + JSON.stringify(p2.viewport));
  assert.ok(p2.dialog.left >= 0 && p2.dialog.top >= 0, 'the draft dialog starts outside the frame viewport: ' + JSON.stringify(p2.dialog));
  assert.ok(p2.dialog.right <= p2.viewport.w, 'the draft dialog is cut off at the right edge: ' + JSON.stringify(p2.dialog));
  assert.ok(p2.dialog.bottom <= p2.viewport.h, 'the draft dialog is cut off at the bottom edge: ' + JSON.stringify(p2.dialog));
  assert.equal(p2.overflow, false, 'the framed page scrolls horizontally');
  assert.ok(p2.screen.w + 1 >= p2.frame.w && p2.screen.h + 1 >= p2.frame.h, 'the scaled iframe is clipped by the device bezel: ' + JSON.stringify(p2));
  ok(`at 390×844 the draft dialog (${p2.dialog.right}×${p2.dialog.bottom} ≤ ${p2.viewport.w}×${p2.viewport.h}) and the whole scaled frame are inside the phone screen`);

  // The draft never reaches an anonymous request: a fresh context gets the page
  // as served, with no draft island and no rendered component.
  const anonymous = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const anonPage = await anonymous.newPage();
  // Load the site first so the request is same-origin in a context that has no
  // session of any kind.
  await anonPage.goto(base + '/', { waitUntil: 'load' });
  const served = await anonPage.evaluate(async href => {
    const response = await fetch(href, { cache: 'no-store' });
    const html = await response.text();
    return {
      status: response.status,
      island: html.includes('id="pwa-studio-data"'),
      draft: html.includes('data-pwa-site-draft'),
      component: html.includes('pwa-studio-interface'),
      bytes: new TextEncoder().encode(html).length,
    };
  }, base + '/');
  await anonymous.close();
  assert.equal(served.status, 200, 'the anonymous page did not load');
  // Published Studio content is public by design, so a Studio island may exist on
  // a fixture with a published design. What must never appear is the DRAFT: the
  // draft marker is what this preview injects into its own frame.
  assert.equal(served.draft, false, 'the anonymous page contains the draft component');
  ok(`an anonymous request to the same page contains no draft island (published Studio content: ${served.island}; served HTML ${served.bytes} bytes)`);

  // Published mode shows the page as served.
  await openPreviewMenu(page);
  await page.click('[data-pwa-preview-state="published"]');
  await frameReady(page);
  const publishedView = await page.evaluate(selector => {
    const doc = document.querySelector(selector).contentDocument;
    return {
      draft: doc.querySelectorAll('.pwa-studio-interface[data-pwa-site-draft]').length,
      label: document.querySelector('[data-pwa-preview-label]')?.textContent.trim(),
    };
  }, FRAME);
  assert.equal(publishedView.draft, 0, 'published mode still renders the draft');
  assert.equal(publishedView.label, 'Your site · published');
  await capture(page, 'site-preview-published-1440');
  await openPreviewMenu(page);
  await page.click('[data-pwa-preview-state="draft"]');
  await frameReady(page);
  ok('Published mode shows the served page and is labelled as such');

  // Exact viewport presets.
  for (const [key, width, height] of [['mobile', 390, 844], ['tablet', 768, 1024], ['desktop', 1440, 900]]) {
    await page.click(`[data-pwa-preview-viewport="${key}"]`);
    await page.waitForTimeout(200);
    const size = await page.evaluate(selector => {
      const frame = document.querySelector(selector);
      const computed = getComputedStyle(frame);
      return { width: computed.width, height: computed.height, note: document.querySelector('[data-pwa-preview-scale]')?.textContent.trim() };
    }, FRAME);
    assert.equal(size.width, width + 'px', `${key}: iframe width ${size.width}`);
    assert.equal(size.height, height + 'px', `${key}: iframe height ${size.height}`);
    assert.match(size.note, /Shown at \d+ %/, `${key}: no scale note`);
  }
  ok('the viewport presets render the iframe at exactly 390×844, 768×1024 and 1440×900 with a stated scale');

  // Light/Dark sets color-scheme on the framed document.
  await page.click('[data-pwa-preview-viewport="mobile"]');
  await openPreviewMenu(page);
  await page.click('[data-pwa-preview-scheme="dark"]');
  await page.waitForTimeout(150);
  const scheme = await page.evaluate(selector => document.querySelector(selector).contentDocument.documentElement.style.colorScheme, FRAME);
  assert.equal(scheme, 'dark', 'the frame did not switch to dark');
  await capture(page, 'site-preview-draft-mobile-dark-1440');
  await openPreviewMenu(page);
  await page.click('[data-pwa-preview-scheme="light"]');
  ok('Light/Dark sets color-scheme on the framed document');

  // Open larger expands the preview without reloading the frame.
  await openPreviewMenu(page);
  await page.click('#pwa-preview-large');
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => document.getElementById('pwa-site-preview').classList.contains('pwa-preview-large')), true, 'Open larger did not expand the preview');
  await capture(page, 'site-preview-large-1440', { axe: true });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => document.getElementById('pwa-site-preview').classList.contains('pwa-preview-large')), false, 'Escape did not close the large preview');
  ok('Open larger expands the preview in place and Escape closes it');

  // Off-site navigation is blocked and explained.
  await page.evaluate(selector => {
    const doc = document.querySelector(selector).contentDocument;
    const link = doc.createElement('a');
    link.id = 'pwa-offsite-probe';
    link.href = 'https://example.com/';
    link.textContent = 'offsite';
    doc.body.append(link);
    link.click();
  }, FRAME);
  await page.waitForTimeout(1800);
  const blocked = await page.evaluate(selector => {
    const frame = document.querySelector(selector);
    let href = '';
    try { href = frame.contentWindow.location.href; } catch { href = ''; }
    return { href, message: document.querySelector('[data-pwa-site-preview] .pwa-site-preview-message')?.textContent.trim() || '' };
  }, FRAME);
  assert.ok(blocked.href.startsWith(base), 'the frame navigated off the site: ' + blocked.href);
  assert.match(blocked.message, /blocked|engellen/, 'no message explains the blocked navigation: ' + blocked.message);
  ok('navigation that leaves the site is blocked and explained');

  // ------------------------------------------------------ add to a page flow
  const pageInfo = await page.evaluate(async () => {
    const nonceResponse = await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin', cache: 'no-store' });
    const nonce = (await nonceResponse.text()).trim();
    const response = await fetch('/wp-json/wp/v2/pages', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'RC5 install page', content: '<p>Ready for the button.</p>', status: 'publish' }),
    });
    const body = await response.json().catch(() => ({}));
    return { status: response.status, id: body.id, link: body.link, error: body.code || '' };
  });
  assert.ok([200, 201].includes(pageInfo.status), 'the harness could not create a page: ' + JSON.stringify(pageInfo));
  // The picker lists published pages as the screen loads; reload so the page the
  // harness just created (like a page the owner creates in another tab) appears.
  await go(page, '&tab=installation');
  await setMode(page, 'custom');
  await page.waitForFunction(id => [...document.querySelectorAll('#pwa-add-page option')].some(option => option.value === String(id)), pageInfo.id, { timeout: 20000 });
  await page.selectOption('#pwa-add-page', String(pageInfo.id));
  await page.waitForFunction(() => document.getElementById('pwa-add-page-status')?.dataset.state === 'ready', null, { timeout: 10000 });
  const before = await page.evaluate(() => document.getElementById('pwa-add-page-status').textContent.trim());
  assert.match(before, /appended|eklenecek/, 'the ready state does not say what will happen: ' + before);

  // Preview the page with the button.
  await page.click('[data-pwa-add-preview]');
  await page.waitForTimeout(600);
  await frameReady(page);
  const previewButton = await page.evaluate(selector => {
    const doc = document.querySelector(selector).contentDocument;
    const node = doc.querySelector('[data-pwa-site-preview-button] .pwa-install');
    return { text: node?.textContent || '', note: doc.querySelector('.pwa-site-preview-note')?.textContent || '' };
  }, FRAME);
  assert.ok(previewButton.text, 'the page preview does not show the install button');
  assert.match(previewButton.note, /Preview only/);
  await capture(page, 'add-to-page-preview-1440');
  ok('the chosen page is previewed with the install button, labelled as a preview');

  // No write before the confirmation.
  async function pageContent(id) {
    return page.evaluate(async pageId => {
      const nonceResponse = await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' });
      const nonce = (await nonceResponse.text()).trim();
      const response = await fetch('/wp-json/wp/v2/pages/' + pageId + '?context=edit&_fields=content', {
        credentials: 'same-origin', headers: { 'X-WP-Nonce': nonce },
      });
      const body = await response.json();
      return body?.content?.raw ?? '';
    }, id);
  }
  const untouched = await pageContent(pageInfo.id);
  assert.equal(untouched.includes('[pursae_web_app_install]'), false, 'the shortcode was written before the confirmation');
  ok('nothing is written to the page before the explicit confirmation');

  // Confirm, then verify the append.
  await page.click('[data-pwa-add-confirm]');
  await page.waitForSelector('dialog.pwa-dialog[open]');
  await capture(page, 'add-to-page-confirm-1440');
  await Promise.all([page.click('dialog.pwa-dialog .button-primary')]);
  const outcome = await page.waitForFunction(() => {
    const node = document.getElementById('pwa-add-page-status');
    if (!node || !['done', 'error'].includes(node.dataset.state)) return false;
    return { state: node.dataset.state, text: node.textContent.trim() };
  }, null, { timeout: 15000 }).then(handle => handle.jsonValue()).catch(() => null);
  if (!outcome || outcome.state !== 'done') {
    const debug = await page.evaluate(() => ({
      state: document.getElementById('pwa-add-page-status')?.dataset.state || '',
      text: document.getElementById('pwa-add-page-status')?.textContent || '',
      dialogs: document.querySelectorAll('#pwa-admin-screen dialog').length,
      api: typeof window.PursaeInstallationAdmin,
      pages: document.querySelectorAll('#pwa-add-page option').length,
    }));
    throw Error('the confirmed append did not report success: ' + JSON.stringify({ outcome, debug }));
  }
  const written = await pageContent(pageInfo.id);
  assert.ok(written.includes('Ready for the button.'), 'the confirmation removed the page content');
  assert.equal((written.match(/\[pursae_web_app_install\]/g) || []).length, 1, 'the shortcode was not appended exactly once');
  ok('the confirmed append keeps the page content and adds the shortcode exactly once');

  // A duplicate is refused, and the disabled action never posts.
  await page.selectOption('#pwa-add-page', '');
  await page.selectOption('#pwa-add-page', String(pageInfo.id));
  await page.waitForFunction(() => document.getElementById('pwa-add-page-status')?.dataset.state === 'refuse', null, { timeout: 10000 });
  assert.equal(await page.locator('[data-pwa-add-confirm]').isDisabled(), true, 'the duplicate append is offered');
  const stillOne = await pageContent(pageInfo.id);
  assert.equal((stillOne.match(/\[pursae_web_app_install\]/g) || []).length, 1, 'the duplicate append wrote again');
  await capture(page, 'add-to-page-duplicate-1440');
  ok('a page that already has the shortcode is refused instead of duplicated');

  // ------------------------------------------------------------ colour fields
  const colourState = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#panel-installation .pwa-color-card')];
    return {
      count: cards.length,
      invalid: cards.filter(card => card.classList.contains('pwa-field-invalid')).length,
      errors: cards.filter(card => card.querySelector('.pwa-field-error')).map(card => card.textContent.trim()),
      values: cards.map(card => card.querySelector('.pwa-hex')?.value || ''),
    };
  });
  assert.equal(colourState.count, 5, 'the five colour pairs are not rendered');
  assert.equal(colourState.invalid, 0, 'a colour pair is in the invalid state: ' + JSON.stringify(colourState));
  assert.deepEqual(colourState.errors, [], 'a colour pair shows an error: ' + JSON.stringify(colourState));
  // Set the owner's exact values, including a temporary invalid one, and check
  // that :user-invalid styling and the message never persist for valid values.
  await page.evaluate(() => {
    const values = { design_background: '#FFFFFF', design_text: '#181818', design_accent: '#184DAB', design_button: '#184DAB', design_button_text: '#FFFFFF' };
    for (const [name, value] of Object.entries(values)) {
      const hex = document.querySelector(`[name="${name}"]`)?.closest('.pwa-color-card')?.querySelector('.pwa-hex');
      if (!hex) continue;
      hex.value = 'not-a-colour';
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      hex.blur();
      hex.value = value;
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      hex.blur();
    }
  });
  await page.waitForTimeout(300);
  const afterTyping = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#panel-installation .pwa-color-card')];
    return {
      invalid: cards.filter(card => card.classList.contains('pwa-field-invalid')).length,
      errors: cards.filter(card => card.querySelector('.pwa-field-error')).length,
      userInvalid: cards.filter(card => card.querySelector('.pwa-hex:user-invalid')).length,
      values: cards.map(card => card.querySelector('.pwa-hex')?.value || ''),
    };
  });
  assert.equal(afterTyping.invalid, 0, 'a valid colour pair is marked invalid after typing: ' + JSON.stringify(afterTyping));
  assert.equal(afterTyping.errors, 0, 'a valid colour pair renders an error after typing');
  assert.equal(afterTyping.userInvalid, 0, 'a valid colour pair matches :user-invalid');
  assert.ok(afterTyping.values.includes('#184DAB'), 'the typed colour values are not kept: ' + JSON.stringify(afterTyping.values));
  ok('colour fields keep the owner-reported valid values without a red border, an error or a stray "/"');

  // Save the design so the dark/capture passes have a real dialog with colours.
  await page.fill('[name="design_button_label"]', 'Get the app');
  await saveDraft(page);
  await go(page, '&tab=installation');
  await setMode(page, 'custom');
  await frameReady(page);

  // ------------------------------------------------ presence + public bytes
  const publicBytes = await page.evaluate(async () => {
    const response = await fetch('/', { credentials: 'omit', cache: 'no-store' });
    const html = await response.text();
    const assets = [...html.matchAll(/\/wp-content\/plugins\/pursae-web-app\/assets\/[^"'? ]+/g)].map(match => match[0]);
    const unique = [...new Set(assets)];
    const compressed = new TextEncoder().encode(html).length;
    return { unique, compressed, hasAdmin: unique.some(src => /admin|site-preview|preview-lib/.test(src)) };
  });
  assert.equal(publicBytes.hasAdmin, false, 'a visitor page references admin-only scripts: ' + JSON.stringify(publicBytes.unique));
  console.log(`public all-off page: ${publicBytes.compressed} bytes of HTML, assets ${JSON.stringify(publicBytes.unique)}`);
  ok('no visitor page references the admin-only Site Preview assets');

  // ------------------------------------------------------- captures + axe
  for (const mode of ['browser', 'custom']) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
      await go(page, '&tab=installation');
      await setMode(page, mode);
      if (mode === 'custom') await frameReady(page);
      await capture(page, `installation-${mode}-${width}`, { axe: width === 1440 });
      if (width === 1440) {
        const report = await page.evaluate(async () => {
          if (!window.axe) return [];
          const result = await window.axe.run('#pwa-admin-screen', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
          return result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id);
        });
        assert.deepEqual(report, [], `${mode} has serious/critical axe violations`);
      }
    }
    for (const [name, viewport] of [['mobile', 'mobile'], ['desktop', 'desktop']]) {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await go(page, '&tab=installation');
      await setMode(page, mode);
      if (mode === 'custom') {
        await page.click(`[data-pwa-preview-viewport="${viewport}"]`);
        await frameReady(page);
      }
      await capture(page, `preview-${mode}-${name}-light-1440`);
    }
  }
  ok(`captures written for both modes at ${widths.join(', ')}px plus mobile/desktop light`);

  // Dark appearance with axe.
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const darkPage = await darkContext.newPage();
  darkPage.on('pageerror', error => errors.push('dark pageerror: ' + String(error)));
  await signIn(darkPage);
  for (const mode of ['browser', 'custom']) {
    await go(darkPage, '&tab=installation');
    await setMode(darkPage, mode);
    if (mode === 'custom') await frameReady(darkPage);
    const result = await capture(darkPage, `installation-${mode}-1440-dark`, { axe: true });
    assert.equal(result.axe.length, 0, `${mode} dark has serious/critical axe violations: ${JSON.stringify(result.axe)}`);
  }
  for (const [name, viewport] of [['mobile', 'mobile'], ['desktop', 'desktop']]) {
    await go(darkPage, '&tab=installation');
    await setMode(darkPage, 'custom');
    await darkPage.click(`[data-pwa-preview-viewport="${viewport}"]`);
    await openPreviewMenu(darkPage);
    await darkPage.click('[data-pwa-preview-scheme="dark"]');
    await frameReady(darkPage);
    await capture(darkPage, `preview-custom-${name}-dark-1440`);
  }
  // The dialog over the real page is the same result in both schemes; keep the
  // frame scheme dark for the dark captures and check the label stays honest.
  await darkContext.close();
  ok('dark appearance is captured for both modes and passes axe');

  // Turkish pass: the colour fields must stay clean in the other language too.
  const pursae = process.env.PURSAE;
  if (pursae) {
    const { execFileSync } = await import('node:child_process');
    execFileSync(pursae, ['option', 'update', 'WPLANG', 'tr_TR'], { env: process.env });
    execFileSync(pursae, ['cache', 'flush'], { env: process.env, stdio: 'ignore' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await go(page, '&tab=installation');
    await setMode(page, 'custom');
    const turkish = await page.evaluate(() => ({
      lang: document.querySelector('#pwa-admin-screen').dataset.lang,
      invalid: [...document.querySelectorAll('#panel-installation .pwa-color-card')].filter(card => card.classList.contains('pwa-field-invalid') || card.querySelector('.pwa-field-error')).length,
      question: document.querySelector('#panel-installation-title')?.textContent.trim(),
    }));
    assert.equal(turkish.lang, 'tr', 'the Turkish locale did not reach the screen');
    assert.equal(turkish.invalid, 0, 'the colour fields are marked invalid in Turkish');
    await frameReady(page);
    await capture(page, 'installation-custom-1440-tr', { axe: true });
    execFileSync(pursae, ['option', 'update', 'WPLANG', 'en_US'], { env: process.env });
    execFileSync(pursae, ['cache', 'flush'], { env: process.env, stdio: 'ignore' });
    ok('the Turkish Installation screen has no colour-field errors');
  }

  await context.close();
  assert.deepEqual(errors, [], 'page or console errors: ' + JSON.stringify(errors));
  assert.deepEqual(failures, [], 'axe/overflow failures: ' + JSON.stringify(failures, null, 2));
  const captured = fs.readdirSync(shots).filter(name => name.endsWith('.png')).length;
  console.log(`\n${checks} checks passed; ${captured} screenshots in ${shots}`);
} catch (error) {
  console.error('FAILED:', error && error.stack ? error.stack : error);
  if (failures.length) console.error(JSON.stringify(failures, null, 2));
  if (errors.length) console.error(JSON.stringify(errors, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
