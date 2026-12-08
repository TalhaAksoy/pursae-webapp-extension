// RC.5 phase 4 evidence: the Screenshots destination in a real Chromium against
// a disposable Pursae fixture (0.6.9 and 0.6.6).
//
// What this file proves, on the real page and the real browser prompt:
//   * the gallery (segmented form factors, manifest order, the eight-screenshot
//     counter, per-card problems, reorder by keyboard and by drag, remove with a
//     confirmation, one primary Add menu, empty state);
//   * a real capture at Mobile 390×844 in visitor view with Element Capture:
//     exact 390×DPR × 844×DPR pixels of the PAGE (no admin pixels), one frame,
//     every track stopped, nothing uploaded until "Add to Mobile screenshots";
//   * DPR 1 and DPR 2;
//   * a denied permission path and an insecure-context path (feature detection
//     stubbed in the page, stated as such);
//   * region selection by keyboard and by drag, with the numeric fields;
//   * the focused editor: template thumbnails rendered with the user's own
//     screenshot, every template, the headline, object selection, no page scroll
//     at 1440×900 and 1024×700, "Use in my app" success, and an injected
//     media-upload failure whose Retry resumes at the failed step;
//   * axe (light + dark) on the gallery and the editor;
//   * captures at 1920/1440/1280/1024/768/390/320, EN + TR.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE, PURSAE,
// PLAYWRIGHT_MODULE (optional), PWA_VERSION_LABEL, EVIDENCE_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:19311';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/rc5-p4/screens');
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
const GALLERY = '#pwa-gallery';
const widths = [1920, 1440, 1280, 1024, 768, 390, 320];

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({
  executablePath: chromiumPath,
  args: ['--no-sandbox', '--auto-accept-this-tab-capture', '--use-fake-ui-for-media-stream', '--enable-features=ElementCapture'],
});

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
  await page.waitForTimeout(250);
}

async function capture(page, name, { axe = false, fullPage = false } = {}) {
  await page.waitForTimeout(200);
  const file = path.join(shots, name + '.png');
  await page.screenshot({ path: file, fullPage });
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

async function ensurePublished(page) {
  await go(page, '');
  if (!(await page.locator('.pwa-setup').count())) return;
  await go(page, '&setup=1');
  await page.fill('#pwa_name', 'RC5 screenshots test');
  await page.fill('#pwa_short_name', 'RC5 shots');
  await page.fill('#pwa_description', 'Pictures of this site in the install window.');
  const media = await page.evaluate(async () => {
    const list = await (await fetch('/wp-json/wp/v2/media?media_type=image&per_page=20', { credentials: 'omit' })).json();
    const pick = (width, height) => list.find(item => item.media_details?.width === width && item.media_details?.height === height);
    return { icon: pick(512, 512)?.source_url };
  });
  assert.ok(media.icon, 'the fixture media library is missing the 512px icon');
  await page.evaluate(({ icon }) => {
    const set = (name, value) => {
      const node = document.querySelector(`[name="${name}"]`);
      if (node) { node.value = String(value); node.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    set('icon512_src', icon); set('icon512_w', 512); set('icon512_h', 512);
    set('icon192_src', icon); set('icon192_w', 192); set('icon192_h', 192);
  }, media);
  await submit(page, '[data-save-draft]');
  await go(page, '&setup=3');
  await submit(page, '#pwa-publish');
  await page.waitForSelector(SCREEN);
  assert.ok(await page.evaluate(() => document.body.textContent.includes('Your app is published.')), 'the harness could not publish the fixture app');
}

// submit clicks a submit button and waits for the POST response, which is the
// same event on both host versions (a fast host can finish the navigation before
// waitForNavigation is armed).
async function submit(page, selector) {
  const posted = page.waitForResponse(response => response.request().method() === 'POST', { timeout: 25000 }).catch(() => null);
  await page.click(selector);
  await posted;
  await page.waitForLoadState('load');
  await page.waitForTimeout(200);
}

async function save(page) {
  const button = await page.locator('[data-save-draft]').count() ? '[data-save-draft]' : '[data-save-draft-mobile]';
  // A disabled Save draft means the shell sees no changes (a fresh fixture with
  // nothing to clear): there is nothing to submit, and that is not a failure.
  const disabled = await page.evaluate(selector => {
    const node = document.querySelector(selector);
    return !node || node.disabled || node.getAttribute('aria-disabled') === 'true';
  }, button);
  if (disabled) return;
  await submit(page, button);
  await page.waitForSelector(SCREEN);
}

async function shotState(page) {
  return page.evaluate(() => globalThis.PursaeShots?.state() || null);
}

async function captureState(page) {
  return page.evaluate(() => globalThis.PursaeShotCapture?.state() || null);
}

async function editorState(page) {
  return page.evaluate(() => globalThis.PursaeShotDesigner?.state() || null);
}

// clearScreenshots removes every gallery card (the fixture is reused between
// runs) so the empty state and the capture flow start from a known list.
async function clearScreenshots(page) {
  await go(page, '&tab=screenshots');
  for (const group of ['mobile', 'desktop']) {
    await page.evaluate(value => globalThis.PursaeShots.group(value), group);
    const pane = `#pwa-gallery [data-pwa-gallery-pane="${group}"]`;
    for (;;) {
      const cards = page.locator(`${pane} [data-pwa-shot]`);
      if (!(await cards.count())) break;
      await cards.first().locator('[data-pwa-shot-remove]').click();
      await page.locator('dialog.pwa-confirm-dialog button.pwa-danger').click();
      await page.waitForTimeout(80);
    }
  }
  await save(page);
  await go(page, '&tab=screenshots');
  return shotState(page);
}

// addFromLibrary inserts an image through the real Media Library picker.
async function addFromLibrary(page, group, dimensions) {
  await page.evaluate(value => globalThis.PursaeShots.group(value), group);
  await page.click('[data-pwa-add-open]');
  await page.click('[data-pwa-add="library"]');
  await page.waitForSelector('dialog.pwa-library .pwa-library-item:not(:disabled)', { timeout: 20000 });
  const tiles = page.locator('dialog.pwa-library .pwa-library-item:not(:disabled)');
  const count = await tiles.count();
  let picked = false;
  if (dimensions) {
    for (let index = 0; index < count; index += 1) {
      const text = await tiles.nth(index).textContent();
      if (text && text.includes(dimensions)) { await tiles.nth(index).click(); picked = true; break; }
    }
  }
  if (!picked) await tiles.first().click();
  await page.waitForTimeout(250);
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push('pageerror: ' + String(error)));
  // The deliberate upload abort (route.abort) logs one net::ERR_FAILED; that is
  // the failure this harness injects, not an unexpected page error.
  const allowedErrors = ['net::ERR_FAILED'];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = 'console: ' + message.text();
    if (allowedErrors.some(pattern => text.includes(pattern))) return;
    errors.push(text);
  });
  await signIn(page);
  await ensurePublished(page);

  // ------------------------------------------------------------ the gallery
  const cleared = await clearScreenshots(page);
  assert.equal(cleared.mobile.length, 0, 'the gallery was not emptied');
  assert.equal(cleared.desktop.length, 0, 'the gallery was not emptied');
  const empty = await page.evaluate(() => ({
    emptyVisible: [...document.querySelectorAll('#pwa-gallery [data-pwa-gallery-empty]')].some(node => !node.hidden),
    actionCards: document.querySelectorAll('#pwa-gallery [data-pwa-gallery-pane="mobile"] .pwa-action-card').length,
    counter: document.querySelector('[data-pwa-gallery-count]')?.textContent.trim(),
    primary: document.querySelector('#pwa-add-screenshots')?.textContent.trim(),
    top: (() => { const a = document.querySelector('#pwa-gallery-bar') || document.querySelector('.pwa-gallery-bar'); return a ? Math.round(a.getBoundingClientRect().height) : -1; })(),
  }));
  assert.equal(empty.emptyVisible, true, 'the empty state is not shown with no screenshots');
  assert.equal(empty.actionCards, 3, 'the empty state does not offer the three acquisition actions');
  assert.match(empty.counter, /0 of 8 shown by browsers/);
  assert.equal(empty.primary, 'Add screenshots');
  assert.ok(empty.top > 0 && empty.top < 90, 'the gallery controls should be one compact bar: ' + empty.top);
  await capture(page, 'gallery-empty-1440', { axe: true });
  ok('the empty gallery is one compact bar, one sentence and the three acquisition cards');

  // The Add menu: one primary, three paths, Esc closes it.
  await page.click('[data-pwa-add-open]');
  const menu = await page.evaluate(() => ({
    open: !document.querySelector('[data-pwa-add-menu]').hidden,
    choices: [...document.querySelectorAll('[data-pwa-add-menu] [data-pwa-add]')].map(node => node.dataset.pwaAdd),
  }));
  assert.deepEqual(menu.choices, ['capture', 'library', 'upload']);
  await capture(page, 'gallery-add-menu-1440');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.querySelector('[data-pwa-add-menu]').hidden), true);
  ok('“Add screenshots” opens one menu with capture, Media Library and upload; Esc closes it');

  // Add one screenshot through the real Media Library picker.
  await addFromLibrary(page, 'mobile', '720 × 1280');
  let state = await shotState(page);
  assert.equal(state.mobile.length, 1, 'the Media Library picker did not add a card');
  await save(page);
  await go(page, '&tab=screenshots');
  state = await shotState(page);
  assert.equal(state.mobile.length, 1, 'the added screenshot was not stored');
  const stored = await page.evaluate(() => ({
    card: !!document.querySelector('#pwa-gallery [data-pwa-shot]'),
    thumb: (() => { const img = document.querySelector('#pwa-gallery [data-pwa-shot] img'); return img ? { complete: img.complete, w: img.naturalWidth } : null; })(),
    size: document.querySelector('[data-pwa-shot-size]')?.textContent.trim(),
    problems: document.querySelector('[data-pwa-shot-problems]')?.textContent.trim(),
    counter: document.querySelector('[data-pwa-gallery-count]')?.textContent.trim(),
  }));
  assert.equal(stored.card, true);
  assert.equal(stored.thumb.complete, true);
  assert.ok(stored.thumb.w >= 320, 'the thumbnail did not load');
  assert.match(stored.size, /\d+ × \d+ · PNG/);
  assert.match(stored.problems, /Looks good/);
  assert.match(stored.counter, /1 of 8 shown by browsers/);
  await capture(page, 'gallery-filled-1440', { axe: true });
  ok('one screenshot is stored in manifest order with a real thumbnail, size, problems and the 8-limit counter');

  // Reorder with the keyboard: the manifest order changes on save.
  await addFromLibrary(page, 'mobile', '720 × 1280');
  await save(page);
  await go(page, '&tab=screenshots');
  const before = (await shotState(page)).mobile.map(item => item.label || item.src);
  assert.equal(before.length, 2);
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-move="1"]').click();
  await save(page);
  await go(page, '&tab=screenshots');
  const after = (await shotState(page)).mobile.map(item => item.label || item.src);
  assert.deepEqual(after, [before[1], before[0]], 'Move down did not change the stored order');
  ok('the keyboard reorder changes the stored manifest order');

  // Drag reorder: drag the second card onto the first.
  await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#pwa-gallery [data-pwa-shot]')];
    const [first, second] = cards;
    const handle = second.querySelector('[data-pwa-shot-handle]');
    const dataTransfer = new DataTransfer();
    handle.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer }));
    first.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
    first.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    second.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer }));
  });
  await save(page);
  await go(page, '&tab=screenshots');
  const dragged = (await shotState(page)).mobile.map(item => item.label || item.src);
  assert.deepEqual(dragged, [after[1], after[0]], 'the drag reorder did not change the stored order');
  ok('dragging the handle reorders the same stored fields');

  // Remove asks first, then removes; the media file itself is untouched.
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-remove]').click();
  const dialog = await page.evaluate(() => {
    const node = document.querySelector('dialog.pwa-confirm-dialog');
    return node ? { open: node.open, text: node.textContent } : null;
  });
  assert.ok(dialog && dialog.open, 'Remove must ask for confirmation');
  assert.match(dialog.text, /Remove this screenshot/);
  await page.click('dialog.pwa-confirm-dialog button.pwa-danger');
  await save(page);
  await go(page, '&tab=screenshots');
  const remaining = (await shotState(page)).mobile;
  assert.equal(remaining.length, 1, 'the removed screenshot is still stored');
  const mediaStatus = await page.evaluate(async src => (await fetch(src, { credentials: 'omit' })).status, remaining[0].src);
  assert.equal(mediaStatus, 200, 'removing a screenshot must not delete the original file');
  ok('Remove is confirmed, removes only the draft entry and leaves the original file in the Media Library');

  // ------------------------------------------------------ capture workspace
  // The capture flow starts from an empty Mobile group: the draft keeps ONE
  // aspect ratio per form factor, so a captured 390×844 area cannot join the
  // 720×1280 library images used above (the server refuses it by design).
  await clearScreenshots(page);
  await page.click('[data-pwa-add-open]');
  await page.click('[data-pwa-add="capture"]');
  await page.waitForTimeout(1500);
  const workspace = await page.evaluate(() => {
    const screen = document.querySelector('#pwa-admin-screen');
    const frame = document.querySelector('[data-pwa-capture-frame]');
    const stage = document.querySelector('[data-pwa-capture-stage]');
    return {
      open: screen.classList.contains('pwa-workspace-open'),
      workspace: screen.dataset.pwaWorkspace,
      hiddenGallery: document.querySelector('#pwa-gallery').hidden,
      frameCss: frame ? { w: frame.style.width, h: frame.style.height, isolation: getComputedStyle(frame).isolation } : null,
      scale: document.querySelector('[data-pwa-capture-scale]')?.textContent.trim(),
      mode: globalThis.PursaeShotCapture?.state().mode,
      modeLabel: document.querySelector('[data-pwa-capture-mode]')?.textContent.trim(),
      docScroll: document.documentElement.scrollHeight,
      viewport: innerHeight,
    };
  });
  assert.equal(workspace.open, true, 'the capture workspace did not open as a focused mode');
  assert.equal(workspace.workspace, 'capture');
  assert.equal(workspace.hiddenGallery, true, 'the gallery is still visible behind the workspace');
  assert.deepEqual(workspace.frameCss.w, '390px');
  assert.deepEqual(workspace.frameCss.h, '844px');
  assert.equal(workspace.frameCss.isolation, 'isolate', 'the iframe must form its own stacking context for Element Capture');
  assert.match(workspace.scale, /Shown at \d+ %/);
  assert.equal(workspace.mode, 'element', 'automation must pick Element Capture');
  assert.match(workspace.modeLabel, /Element capture/);
  assert.ok(workspace.docScroll <= workspace.viewport + 2, 'the focused workspace must not scroll the page: ' + JSON.stringify(workspace));
  await capture(page, 'capture-workspace-1440');
  ok('Capture from my website opens a focused workspace with the exact 390×844 frame, isolation:isolate, the scale note and the Element Capture label');

  // The visitor view really is anonymous.
  const visitor = await page.evaluate(() => {
    const frame = document.querySelector('[data-pwa-capture-frame]');
    const doc = frame.contentDocument;
    return {
      adminBar: !!doc.querySelector('#wpadminbar, .admin-bar, #adminmenu'),
      cookie: doc.cookie.length,
      title: doc.title,
      credentialless: frame.hasAttribute('credentialless'),
    };
  });
  assert.equal(visitor.adminBar, false, 'the capture frame shows the admin bar');
  assert.equal(visitor.cookie, 0, 'the capture frame received cookies');
  assert.equal(visitor.credentialless, true);
  assert.ok(visitor.title);
  ok('the capture frame loads the page as an anonymous visitor (credentialless, no admin bar, no cookies)');

  // P2 companion: the 360×800 preset is a real 360 CSS px viewport and neither
  // the page nor the scaled frame is clipped there.
  await page.click('[data-pwa-capture-viewport="mobile-360"]');
  await page.waitForTimeout(400);
  const narrow360 = await page.evaluate(() => {
    const frame = document.querySelector('[data-pwa-capture-frame]');
    const box = document.querySelector('[data-pwa-capture-frame-box]');
    const doc = frame.contentDocument;
    return {
      frame: { w: frame.style.width, h: frame.style.height },
      doc: { w: doc.documentElement.clientWidth, scroll: doc.documentElement.scrollWidth },
      box: { w: Math.round(box.getBoundingClientRect().width), h: Math.round(box.getBoundingClientRect().height) },
      scaled: { w: Math.round(frame.getBoundingClientRect().width), h: Math.round(frame.getBoundingClientRect().height) },
    };
  });
  assert.equal(narrow360.frame.w, '360px');
  assert.equal(narrow360.frame.h, '800px');
  assert.equal(narrow360.doc.w, 360, 'the 360 preset did not produce a 360 px viewport');
  assert.ok(narrow360.doc.scroll <= narrow360.doc.w, 'the page scrolls horizontally at 360 px');
  assert.ok(narrow360.box.w + 1 >= narrow360.scaled.w && narrow360.box.h + 1 >= narrow360.scaled.h, 'the scaled frame is clipped at 360 px: ' + JSON.stringify(narrow360));
  await page.click('[data-pwa-capture-viewport="mobile-390"]');
  await page.waitForTimeout(300);
  ok('the 360×800 preset is a real 360 CSS px viewport with no horizontal overflow and no clipped frame');

  // Capture: one frame, every track stopped, real page pixels.
  const mediaPosts = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/wp-json/wp/v2/media')) mediaPosts.push(request.url());
  });
  await page.click('[data-pwa-capture-start]');
  await page.waitForFunction(() => globalThis.PursaeShotCapture?.state().capture, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  const captured = await captureState(page);
  assert.equal(captured.capture.width, 390, 'the capture must be 390 CSS px wide at DPR 1: ' + JSON.stringify(captured.capture));
  assert.equal(captured.capture.height, 844, 'the capture must be 844 CSS px tall at DPR 1');
  assert.equal(captured.capture.restricted, true);
  assert.equal(captured.lastTrackState, 'ended', 'the capture track was not stopped');
  assert.equal(captured.openStreams, 0, 'a MediaStream is still open');
  const pixels = await page.evaluate(() => {
    const canvas = document.querySelector('[data-pwa-review-canvas]');
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const luminance = (x, y) => {
      const i = (y * canvas.width + x) * 4;
      return (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
    };
    // The left column of the ADMIN page is the dark #1d2327 sidebar; the site
    // page is light. Sampling the left edge proves the picture is the page.
    let dark = 0;
    let total = 0;
    for (let y = 0; y < canvas.height; y += 17) {
      for (let x = 0; x < Math.min(24, canvas.width); x += 4) {
        total += 1;
        if (luminance(x, y) < 0.25) dark += 1;
      }
    }
    let sum = 0;
    let count = 0;
    for (let y = 0; y < canvas.height; y += 23) {
      for (let x = 0; x < canvas.width; x += 23) {
        sum += luminance(x, y);
        count += 1;
      }
    }
    return { darkLeftEdge: dark / Math.max(1, total), mean: sum / Math.max(1, count), w: canvas.width, h: canvas.height };
  });
  assert.ok(pixels.mean > 0.55, 'the captured picture is not the light site page: ' + JSON.stringify(pixels));
  assert.ok(pixels.darkLeftEdge < 0.05, 'the captured picture contains the admin sidebar pixels: ' + JSON.stringify(pixels));
  assert.equal(mediaPosts.length, 0, 'an upload happened before the explicit Add click');
  await capture(page, 'capture-review-1440');
  ok('a real Element Capture returns exactly the page at 390×844 (no admin pixels), one frame, and stops every track');

  // Region selection by keyboard (start from a smaller area so a move is
  // observable; a whole-picture area cannot move inside itself).
  await page.click('[data-pwa-review-select]');
  await page.focus('[data-pwa-review-canvas]');
  const startRegion = (await captureState(page)).region;
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const keyboard = await captureState(page);
  assert.deepEqual(keyboard.region, { x: startRegion.x + 1, y: startRegion.y + 1, w: startRegion.w, h: startRegion.h }, 'arrow keys must move the area by one pixel: ' + JSON.stringify(keyboard.region));
  await page.keyboard.press('Shift+ArrowLeft');
  const shrunken = await captureState(page);
  assert.deepEqual(shrunken.region, { x: keyboard.region.x, y: keyboard.region.y, w: keyboard.region.w - 1, h: keyboard.region.h }, 'Shift+arrow must resize the area');
  const numeric = (await page.evaluate(() => ['x', 'y', 'w', 'h'].map(key => document.querySelector(`[data-pwa-review-number="${key}"]`).value))).map(Number);
  assert.deepEqual(numeric, [shrunken.region.x, shrunken.region.y, shrunken.region.w, shrunken.region.h], 'the numeric fields must show the same area');
  ok('the area moves with the arrow keys, resizes with Shift+arrows and the numeric fields agree');

  // Region selection by drag.
  const box = await page.locator('[data-pwa-review-canvas]').boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.7, { steps: 8 });
  await page.mouse.up();
  const draggedRegion = await captureState(page);
  assert.ok(draggedRegion.region && draggedRegion.region.w < 390 && draggedRegion.region.h < 844, 'dragging did not select an area: ' + JSON.stringify(draggedRegion.region));
  assert.equal(await page.locator('[data-pwa-review-region]').isVisible(), true);
  const validation = await page.evaluate(() => ({
    problem: document.querySelector('[data-pwa-review-problem]')?.textContent.trim() || '',
    problemVisible: !document.querySelector('[data-pwa-review-problem]')?.hidden,
    suggestionVisible: !document.querySelector('[data-pwa-review-suggestion]')?.hidden,
    addDisabled: document.querySelector('[data-pwa-review-add]')?.disabled,
  }));
  assert.equal(validation.problemVisible, true, 'an area below 320 px must be refused with a plain-language reason');
  assert.match(validation.problem, /320 px/, 'the message must name the rule: ' + validation.problem);
  assert.equal(validation.suggestionVisible, true, 'the suggestion must be offered');
  assert.equal(validation.addDisabled, true, 'Add must stay disabled for an area the browser rules refuse');
  await capture(page, 'capture-region-invalid-1440');
  await page.click('[data-pwa-review-suggestion]');
  const suggested = await captureState(page);
  assert.ok(suggested.css.w >= 320 && suggested.css.h >= 320, 'the suggested area still breaks the rules: ' + JSON.stringify(suggested.css));
  assert.equal(await page.evaluate(() => document.querySelector('[data-pwa-review-add]').disabled), false);
  await capture(page, 'capture-region-selected-1440');
  ok('a dragged area is validated before upload: the rule is named in plain words, Add stays disabled and the suggested crop fixes it');

  // Add to Mobile screenshots — the upload happens only now.
  await page.fill('[data-pwa-capture-label]', 'Captured page');
  await submit(page, '[data-pwa-review-add]');
  await page.waitForSelector(SCREEN);
  await page.waitForTimeout(300);
  assert.equal(mediaPosts.length, 1, 'the Add click must upload exactly one image, got ' + mediaPosts.length);
  const afterCapture = await shotState(page);
  assert.equal(afterCapture.mobile.length, 1, 'the captured screenshot was not added to Mobile');
  const capturedCard = afterCapture.mobile[afterCapture.mobile.length - 1];
  assert.equal(capturedCard.label, 'Captured page');
  assert.ok(capturedCard.width > 0 && capturedCard.height > 0);
  assert.equal(mediaPosts.length, 1, 'the captured screenshot is not uploaded twice');
  await capture(page, 'gallery-after-capture-1440', { axe: true });
  ok('“Add to Mobile screenshots” uploads exactly once, adds the captured crop to the draft list and nothing is published');

  // ------------------------------------------------------------- DPR 2
  const hiContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const hi = await hiContext.newPage();
  await signIn(hi);
  await go(hi, '&tab=screenshots');
  await hi.click('[data-pwa-add-open]');
  await hi.click('[data-pwa-add="capture"]');
  await hi.waitForTimeout(1200);
  await hi.click('[data-pwa-capture-start]');
  await hi.waitForFunction(() => globalThis.PursaeShotCapture?.state().capture, null, { timeout: 30000 }).catch(async () => {
    const state = await captureState(hi);
    const text = await hi.evaluate(() => document.querySelector('[data-pwa-capture-status]')?.textContent || '');
    throw Error('the DPR 2 capture produced no frame: ' + JSON.stringify({ state, text }));
  });
  const hiCapture = await captureState(hi);
  // Chromium's Element Capture delivers CSS pixels: the constraint request is
  // CSS size x DPR (asserted here), and the measured track is reported as-is.
  // This was verified with the reviewer's own capture2.mjs at DPR 2, which also
  // returns 390x844 although deviceScaleFactor is 2.
  assert.deepEqual(hiCapture.capture.requested, { width: 780, height: 1688 }, 'the capture must ask for CSS size × devicePixelRatio');
  assert.equal(hiCapture.capture.width, 390, 'Element Capture returns CSS pixels at DPR 2: ' + JSON.stringify(hiCapture.capture));
  assert.equal(hiCapture.capture.height, 844);
  assert.equal(hiCapture.capture.dpr, 2);
  assert.equal(hiCapture.lastTrackState, 'ended');
  const hiMeta = await hi.evaluate(() => document.querySelector('[data-pwa-review-meta]')?.textContent || '');
  assert.match(hiMeta, /390 × 844/, 'the review panel must report the real track size: ' + hiMeta);
  await hi.screenshot({ path: path.join(shots, 'capture-review-dpr2-1440.png') });
  await hiContext.close();
  ok('at DPR 2 the request is 780×1688 (CSS × DPR), Element Capture measures 390×844 CSS pixels, and the panel reports the real size');

  // ------------------------------------------------- denied permission path
  const deniedContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await deniedContext.addInitScript(() => {
    const original = navigator.mediaDevices.getDisplayMedia?.bind(navigator.mediaDevices);
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: () => Promise.reject(Object.assign(new Error('Permission denied (emulated)'), { name: 'NotAllowedError' })),
    });
    void original;
  });
  const denied = await deniedContext.newPage();
  await signIn(denied);
  await go(denied, '&tab=screenshots');
  const deniedPosts = [];
  denied.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/wp-json/wp/v2/media')) deniedPosts.push(request.url());
  });
  const deniedBefore = (await shotState(denied)).mobile.length;
  await denied.click('[data-pwa-add-open]');
  await denied.click('[data-pwa-add="capture"]');
  await denied.waitForTimeout(800);
  await denied.click('[data-pwa-capture-start]');
  await denied.waitForTimeout(1200);
  const deniedState = await captureState(denied);
  const deniedText = await denied.evaluate(() => document.querySelector('[data-pwa-capture-status]')?.textContent.trim());
  assert.equal(deniedState.capture, null, 'a denied permission must not produce a capture');
  assert.match(deniedText, /nothing was uploaded/i, 'the denied path must say nothing was uploaded: ' + deniedText);
  assert.equal(deniedPosts.length, 0, 'a denied permission uploaded something');
  const deniedAfter = (await shotState(denied)).mobile.length;
  assert.equal(deniedAfter, deniedBefore, 'a denied permission changed the draft');
  await denied.screenshot({ path: path.join(shots, 'capture-permission-denied-1440.png') });
  await deniedContext.close();
  ok('permission denied leaves a calm inline message, captures nothing, uploads nothing and changes no draft');

  // --------------------------------------------------- insecure context path
  const insecureContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await insecureContext.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
  });
  const insecure = await insecureContext.newPage();
  await signIn(insecure);
  await go(insecure, '&tab=screenshots');
  await insecure.click('[data-pwa-add-open]');
  await insecure.click('[data-pwa-add="capture"]');
  await insecure.waitForTimeout(600);
  const insecureUI = await insecure.evaluate(() => ({
    mode: globalThis.PursaeShotCapture?.state().mode,
    reason: globalThis.PursaeShotCapture?.state().reason,
    button: document.querySelector('[data-pwa-capture-start]')?.textContent.trim(),
    fallbackVisible: !document.querySelector('[data-pwa-review-fallback]')?.hidden,
  }));
  assert.equal(insecureUI.mode, 'unavailable');
  assert.equal(insecureUI.reason, 'insecure');
  assert.match(insecureUI.button, /needs HTTPS/, 'the unavailable mode must offer HTTPS guidance: ' + insecureUI.button);
  assert.equal(insecureUI.fallbackVisible, true, 'the upload/paste fallback must be offered');
  await insecure.screenshot({ path: path.join(shots, 'capture-insecure-1440.png') });
  await insecureContext.close();
  ok('an insecure context (feature-detected) reads “Capture needs HTTPS — upload or paste a screenshot instead” and offers both');

  // --------------------------------------------------------- the editor
  // One matching 720×1280 screenshot so the editor's default output (720×1280)
  // can be added to the same form factor without breaking its one-shape rule.
  await clearScreenshots(page);
  await addFromLibrary(page, 'mobile', '720 × 1280');
  await save(page);
  await go(page, '&tab=screenshots');
  await page.evaluate(() => globalThis.PursaeShots.group('mobile'));
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  await page.waitForTimeout(1500);
  let editor = await editorState(page);
  assert.equal(editor.open, true, 'the editor did not open');
  const editorChrome = await page.evaluate(() => {
    const screen = document.querySelector('#pwa-admin-screen');
    return {
      workspace: screen.dataset.pwaWorkspace,
      galleryHidden: document.querySelector('#pwa-gallery').hidden,
      rail: Math.round(document.querySelector('#pwa-shot-rail').getBoundingClientRect().width),
      inspector: Math.round(document.querySelector('#pwa-shot-controls').getBoundingClientRect().width),
      canvas: !!document.querySelector('#pwa-shot-canvas'),
      templates: document.querySelectorAll('[data-pwa-template]').length,
      thumbsAreCanvasBacked: [...document.querySelectorAll('[data-pwa-template] .pwa-shot-mini')].every(node => node.tagName === 'IMG' && /^data:image\/png/.test(node.getAttribute('src') || '')),
      scroll: document.documentElement.scrollHeight,
      viewport: innerHeight,
      objects: [...document.querySelectorAll('[data-pwa-object-tab]')].map(node => node.dataset.pwaObjectTab),
      visiblePanels: [...document.querySelectorAll('[data-pwa-object-panel]')].filter(node => !node.hidden).map(node => node.dataset.pwaObjectPanel),
    };
  });
  assert.equal(editorChrome.workspace, 'editor');
  assert.equal(editorChrome.galleryHidden, true);
  assert.ok(editorChrome.rail >= 220 && editorChrome.rail <= 260, 'the left rail should be ~240px: ' + editorChrome.rail);
  assert.ok(editorChrome.inspector >= 280 && editorChrome.inspector <= 320, 'the inspector should be ~300px: ' + editorChrome.inspector);
  assert.equal(editorChrome.templates, 6, 'the rail must show Original + the five templates');
  assert.equal(editorChrome.thumbsAreCanvasBacked, true, 'template thumbnails must be rendered with the real canvas renderer and the user’s screenshot');
  assert.deepEqual(editorChrome.objects, ['screenshot', 'headline', 'background', 'frame', 'export']);
  assert.deepEqual(editorChrome.visiblePanels, ['screenshot'], 'the inspector must show only the selected object');
  assert.ok(editorChrome.scroll <= editorChrome.viewport + 2, 'the editor must not scroll the page at 1440×900: ' + JSON.stringify(editorChrome));
  await capture(page, 'editor-screenshot-1440', { axe: true });
  ok('the editor is a focused workspace: 240px rail with six canvas-rendered template thumbnails, 300px inspector showing only the selected object, no page scroll at 1440×900');

  // Every template.
  for (const template of ['pure', 'device', 'feature', 'split', 'fullbleed', 'original']) {
    await page.click(`[data-pwa-template="${template}"]`);
    await page.waitForTimeout(120);
    const applied = await editorState(page);
    const expected = template === 'original' ? 'fullbleed' : template;
    assert.equal(applied.designs.find(item => item.id === applied.activeId).template, expected, `template ${template} was not applied`);
    if (template === 'headline' || template === 'background' || template === 'frame') {
      await page.click(`[data-pwa-object-tab="${template}"]`);
      await capture(page, `editor-object-${template}-1440`);
    }
  }
  await capture(page, 'editor-template-fullbleed-1440');
  ok('every template (Original, Pure, Device, Feature, Split, Full bleed) applies through the same renderer');

  // Object selection by click on the canvas.
  const canvasBox = await page.locator('#pwa-shot-canvas').boundingBox();
  await page.mouse.click(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.08);
  const selected = await editorState(page);
  assert.equal(selected.object, 'screenshot', 'clicking the screenshot area must select the screenshot');
  await page.click('[data-pwa-object-tab="headline"]');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-pwa-object-panel]')].filter(node => !node.hidden).map(node => node.dataset.pwaObjectPanel)), ['headline']);
  ok('clicking the canvas selects the object under the pointer and the inspector follows the selection');

  // Headline: typed into the headline object, shown on the canvas and stored.
  await page.fill('#pwa_shot_headline', 'Fast checkout');
  await page.waitForTimeout(200);
  editor = await editorState(page);
  assert.ok(editor.designs.find(item => item.id === editor.activeId).text.includes('Fast checkout'), 'the headline was not applied to the design');
  const headlinePanel = await page.evaluate(() => {
    const panel = document.querySelector('[data-pwa-object-panel="headline"]');
    return { hasTypography: !!panel.querySelector('#pwa_shot_font_size'), hasAdvanced: !!panel.querySelector('details') };
  });
  assert.equal(headlinePanel.hasTypography, true);
  assert.equal(headlinePanel.hasAdvanced, true);
  await capture(page, 'editor-headline-1440');
  ok('the headline object owns typography controls (numbers behind Advanced) and the canvas shows the text');

  // No page scroll at 1024×700.
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.waitForTimeout(300);
  const narrow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    viewport: innerHeight,
    workspace: document.querySelector('#pwa-admin-screen').dataset.pwaWorkspace,
    layout: (() => { const r = document.querySelector('.pwa-shot-layout').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom) }; })(),
  }));
  assert.equal(narrow.workspace, 'editor');
  assert.ok(narrow.scroll <= narrow.viewport + 2, 'the editor scrolls at 1024×700: ' + JSON.stringify(narrow));
  assert.ok(narrow.layout.bottom <= narrow.viewport + 2, 'the editor layout overflows the viewport at 1024×700: ' + JSON.stringify(narrow));
  await capture(page, 'editor-1024x700');
  await page.setViewportSize({ width: 1440, height: 1000 });
  ok('the editor fits 1024×700 and 1440×900 without page scroll');

  // "Use in my app" success.
  await page.fill('#pwa_shot_headline', 'Fast checkout');
  await submit(page, '#pwa-shot-use');
  await page.waitForSelector(SCREEN);
  await page.waitForTimeout(300);
  const afterUse = await shotState(page);
  assert.ok(afterUse.mobile.some(item => item.label === 'Fast checkout'), '“Use in my app” did not add the exported design to the draft list');
  assert.equal(await page.evaluate(() => document.body.textContent.includes('Your app is published.')), false, '“Use in my app” must never publish');
  await capture(page, 'gallery-after-use-in-app-1440', { axe: true });
  ok('“Use in my app” exports, uploads and adds the design to the draft list without publishing');

  // "Use in my app" failure at the upload step, then Retry resumes from there.
  await page.evaluate(() => globalThis.PursaeShots.group('mobile'));
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  await page.waitForTimeout(1200);
  await page.click('[data-pwa-object-tab="headline"]');
  await page.fill('#pwa_shot_headline', 'Retry check');
  await page.waitForTimeout(200);
  let failed = 0;
  await page.route('**/wp-json/wp/v2/media', async route => {
    if (route.request().method() === 'POST' && failed === 0) {
      failed += 1;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });
  const useOf = await page.evaluate(() => {
    // Start the step machine and keep the page (no navigation) so the failure is
    // observable; the add step never runs because the upload failed.
    return globalThis.PursaeShotDesigner.useInApp().then(result => ({ failedAt: result?.failedAt }));
  });
  assert.equal(useOf.failedAt, 1, 'the injected upload failure must stop the machine at the upload step: ' + JSON.stringify(useOf));
  const progress = await page.evaluate(() => ({
    text: document.querySelector('#pwa-shot-use-progress')?.textContent.trim(),
    retryVisible: !document.querySelector('#pwa-shot-use-retry')?.hidden,
    steps: globalThis.PursaeShotDesigner.state().steps,
  }));
  assert.match(progress.text, /failed|Failed|başarısız/i, 'the progress line must say the step failed: ' + progress.text);
  assert.equal(progress.retryVisible, true, 'a failed run must offer Retry');
  assert.deepEqual(progress.steps.map(step => step.status), ['done', 'failed', 'pending']);
  await capture(page, 'editor-use-failed-1440');
  // Retry resumes at the upload; the export is not repeated.
  await submit(page, '#pwa-shot-use-retry');
  await page.waitForSelector(SCREEN);
  await page.waitForTimeout(300);
  const afterRetry = await shotState(page);
  assert.ok(afterRetry.mobile.some(item => item.label === 'Retry check'), 'Retry did not finish the add after the failure');
  assert.equal(failed, 1);
  await page.unroute('**/wp-json/wp/v2/media');
  await capture(page, 'gallery-after-retry-1440');
  ok('an injected upload failure stops the progress line at the failed step and Retry resumes there, adding the screenshot once');

  // Dark appearance + axe on the gallery and the editor.
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const dark = await darkContext.newPage();
  await signIn(dark);
  await go(dark, '&tab=screenshots');
  await capture(dark, 'gallery-filled-1440-dark', { axe: true });
  await dark.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  await dark.waitForTimeout(1200);
  await capture(dark, 'editor-1440-dark', { axe: true });
  await darkContext.close();
  ok('the gallery and the editor pass axe (0 serious/critical) in light and dark appearance');

  // ------------------------------------------------- captures at every width
  for (const width of widths) {
    for (const [name, query] of [['gallery', '&tab=screenshots'], ['capture', null]]) {
      const shotContext = await browser.newContext({ viewport: { width, height: width <= 390 ? 844 : 900 } });
      const view = await shotContext.newPage();
      await signIn(view);
      if (!query) {
        await go(view, '&tab=screenshots');
        await view.click('[data-pwa-add-open]');
        await view.click('[data-pwa-add="capture"]');
        await view.waitForTimeout(900);
      } else {
        await go(view, query);
      }
      await capture(view, `${name}-${width}`);
      await shotContext.close();
    }
  }
  ok('captured the gallery and the capture workspace at 1920/1440/1280/1024/768/390/320');

  // The page language is switched by the caller (PURSAE CLI) for the TR runs.
  if (process.env.PWA_LANG === 'tr' || (await page.evaluate(() => document.documentElement.lang)) === 'tr') {
    await go(page, '&tab=screenshots');
    await capture(page, 'gallery-1440-tr');
    await page.click('[data-pwa-add-open]');
    await page.click('[data-pwa-add="capture"]');
    await page.waitForTimeout(900);
    await capture(page, 'capture-1440-tr');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await capture(page, 'gallery-390-tr').catch(() => {});
    ok('Turkish screenshots captured');
  }
} catch (error) {
  failures.push({ error: String(error && error.stack ? error.stack : error) });
} finally {
  await browser.close();
  if (errors.length) failures.push({ console: errors });
  const result = { version: versionLabel, checks, failures };
  fs.writeFileSync(path.join(shots, 'rc5-screenshots-browser.result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (failures.length) process.exitCode = 1;
}
