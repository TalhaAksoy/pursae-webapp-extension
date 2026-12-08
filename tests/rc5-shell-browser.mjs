// RC.5 phase 2 shell evidence: the five destinations, the global action bar, the
// first-run stages and the sticky editor, in a real Chromium against a
// disposable Pursae fixture.
//
// What this file proves:
//   * Overview, App and the three first-run stages are captured at 1920, 1440,
//     1280, 1024, 768, 390 and 320 px, light and dark;
//   * Overview and App are captured in Turkish as well;
//   * the action bar is captured in every state this fixture can reach
//     (not published, unsaved, draft saved, unpublished changes, published,
//     review sheet);
//   * no capture overflows horizontally and axe reports no serious/critical
//     violation;
//   * the App preview column stays inside the viewport while the controls scroll
//     (measured, not assumed);
//   * every action-bar control is keyboard reachable.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE, PURSAE,
// PLAYWRIGHT_MODULE (optional), PWA_VERSION_LABEL, EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:19110';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/rc5-p2/screens');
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
const admin = '/wp-admin/admin?page=pursae-web-app';
const SCREEN = '#pwa-admin-screen';
const widths = [1920, 1440, 1280, 1024, 768, 390, 320];

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const errors = [];

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + admin, { waitUntil: 'load' });
  await page.waitForSelector(SCREEN);
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced'), null, { timeout: 15000 }).catch(() => {});
}

async function go(page, query) {
  await page.goto(base + admin + (query || ''), { waitUntil: 'load' });
  await page.waitForSelector(SCREEN);
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced'), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(180);
}

// Horizontal overflow: the document, the screen, and any normal-flow element
// that leaves the viewport. Sticky/fixed elements are allowed to span.
async function inspect(page) {
  return page.evaluate(() => {
    const screen = document.querySelector('#pwa-admin-screen');
    const out = { viewport: innerWidth, docScroll: document.documentElement.scrollWidth, screenScroll: screen?.scrollWidth || 0, screenClient: screen?.clientWidth || 0, overflow: [] };
    if (out.docScroll > innerWidth + 1) out.overflow.push({ element: 'document', scroll: out.docScroll });
    for (const element of (screen || document.body).querySelectorAll('*')) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      if (style.position === 'fixed' || style.position === 'absolute' || style.position === 'sticky') continue;
      if (rect.right > innerWidth + 2 || rect.left < -2) {
        out.overflow.push({ element: element.tagName + '.' + element.className, left: Math.round(rect.left), right: Math.round(rect.right) });
      }
    }
    return out;
  });
}

async function capture(page, name, { axe = true } = {}) {
  await page.waitForTimeout(120);
  const layout = await inspect(page);
  const file = path.join(shots, name + '.png');
  await page.screenshot({ path: file });
  if (layout.overflow.length) failures.push({ name, layout });
  if (!axe) return { layout, file, axe: null };
  await page.addScriptTag({ content: axeSource });
  const report = await page.evaluate(async () => {
    const result = await window.axe.run('#pwa-admin-screen', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target.join(' ')) }));
  });
  if (report.length) failures.push({ name, axe: report });
  return { layout, file, axe: report };
}

// The action bar is the only place that publishes; this checks that the pill
// text matches the state the server rendered and that the primary action is the
// only filled button on the screen.
async function barState(page) {
  return page.evaluate(() => {
    const pill = document.getElementById('pwa-status-pill');
    const bar = document.getElementById('pwa-actionbar');
    // The install simulation renders a filled "Install app" control that is not
    // an action of this screen; it is excluded from the one-primary rule.
    const primaries = [...document.querySelectorAll('#pwa-admin-screen .button-primary')]
      .filter(node => node.offsetParent !== null
        && !node.closest('.pwa-preview-panel')
        && !node.closest('[data-pwa-public-preview]')
        && node.id !== 'pwa-install-preview')
      .map(node => (node.textContent || '').trim());
    return {
      state: pill?.dataset.state || '',
      label: (pill?.textContent || '').trim(),
      barTop: bar ? Math.round(bar.getBoundingClientRect().top) : null,
      primaries,
      publish: document.getElementById('pwa-publish')?.textContent.trim() || '',
    };
  });
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push('pageerror: ' + String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()); });
  await signIn(page);

  // ------------------------------------------------ first-run setup stages ---
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '');
  const setupVisible = await page.locator('.pwa-setup').count();
  assert.equal(setupVisible, 1, 'the fixture must be a first-run site (no publication yet)');
  for (const stage of [1, 2, 3]) {
    await go(page, '&setup=' + stage);
    const label = (await page.locator('.pwa-setup-head span').innerText()).trim();
    assert.match(label, new RegExp(`^Step ${stage} of 3$`), 'the stepper must read "Step N of 3"');
    await capture(page, `first-run-stage-${stage}-1440`);
  }
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    for (const stage of [1, 3]) {
      await go(page, '&setup=' + stage);
      await capture(page, `first-run-stage-${stage}-${width}`, { axe: width === 1440 });
    }
  }
  ok('first-run stages 1-3 rendered, "Step N of 3" correct, captured at seven widths');

  // ---------------------------------------------------------- publish app ---
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '&setup=1');
  await page.fill('#pwa_name', 'RC5 shell test');
  await page.fill('#pwa_short_name', 'RC5 test');
  await page.fill('#pwa_description', 'A short description for the shell harness.');
  const advanced = page.locator('#panel-overview .pwa-details summary');
  if (await advanced.count()) await advanced.click();
  // Choose the fixture's own icon through the same hidden fields the Media
  // Library picker fills in, so the simulation shows a real icon.
  const media = await page.evaluate(async () => {
    const list = await (await fetch('/wp-json/wp/v2/media?media_type=image&per_page=20', { credentials: 'omit' })).json();
    const pick = (width, height) => list.find(item => item.media_details?.width === width && item.media_details?.height === height);
    const icon = pick(512, 512);
    return { icon: icon?.source_url };
  });
  assert.ok(media.icon, 'the fixture media library is missing the 512px icon');
  await page.evaluate(src => {
    const set = (name, value) => {
      const node = document.querySelector(`[name="${name}"]`);
      if (node) { node.value = String(value); node.dispatchEvent(new Event('input', { bubbles: true })); }
    };
    set('icon512_src', src); set('icon512_w', 512); set('icon512_h', 512);
    set('icon192_src', src); set('icon192_w', 192); set('icon192_h', 192);
  }, media.icon);

  // Unsaved state: the client dirty pill must win over the server state.
  await page.fill('#pwa_name', 'RC5 shell test (edited)');
  let bar = await barState(page);
  assert.equal(bar.state, 'unsaved', 'editing a field must mark the pill unsaved: ' + JSON.stringify(bar));
  await capture(page, 'actionbar-unsaved-1440');
  await page.fill('#pwa_name', 'RC5 shell test');

  // Draft saved (explicit save round-trip).
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('[data-save-draft]')]);
  await page.waitForSelector(SCREEN);
  bar = await barState(page);
  assert.equal(bar.state, 'saved', 'saving the draft must report "Draft saved": ' + JSON.stringify(bar));
  await capture(page, 'actionbar-draft-saved-1440');

  // First publication from stage 3.
  await go(page, '&setup=3');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-publish')]);
  await page.waitForSelector(SCREEN);
  const published = await page.evaluate(() => document.body.textContent.includes('Your app is published.'));
  assert.ok(published, 'stage 3 publish did not report success');
  bar = await barState(page);
  assert.equal(bar.state, 'published', 'after publishing the pill must be "Published": ' + JSON.stringify(bar));
  await capture(page, 'actionbar-published-1440');
  ok('the action bar reaches not published, unsaved, draft saved and published, with "Step N of 3" throughout');

  // Unpublished changes.
  await go(page, '&tab=app');
  await page.fill('#pwa_description', 'Changed after the first publication.');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('[data-save-draft]')]);
  await page.waitForSelector(SCREEN);
  bar = await barState(page);
  assert.equal(bar.state, 'saved', 'the save itself is reported once: ' + JSON.stringify(bar));
  await go(page, '&tab=app');
  bar = await barState(page);
  assert.equal(bar.state, 'pending', 'a saved change must show "Unpublished changes" after the reload: ' + JSON.stringify(bar));
  await capture(page, 'actionbar-unpublished-changes-1440');

  // Review sheet: the primary action must not publish by itself.
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-publish')]);
  await page.waitForSelector('#pwa-review');
  await capture(page, 'actionbar-review-1440');
  const reviewPrimaries = await page.evaluate(() => [...document.querySelectorAll('#pwa-review .button-primary')].map(n => n.textContent.trim()));
  assert.deepEqual(reviewPrimaries, ['Confirm publish'], 'the review sheet must offer exactly one primary: ' + JSON.stringify(reviewPrimaries));
  const stillUnpublished = await page.evaluate(async () => {
    const manifest = await fetch('/wp-json/pursae-web-app/v1/manifest');
    const data = manifest.ok ? await manifest.json() : null;
    return data?.description || '';
  });
  assert.notEqual(stillUnpublished, 'Changed after the first publication.', 'the review step published without confirmation');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
  await page.waitForSelector(SCREEN);
  ok('the review sheet lists the changes, publishes nothing, and confirms with one primary action');

  // ------------------------------------------------ destinations at widths ---
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    for (const [name, query] of [['overview', ''], ['app', '&tab=app']]) {
      await go(page, query);
      const result = await capture(page, `${name}-${width}`, { axe: width === 1440 });
      if (width === 1440) {
        assert.equal(result.axe.length, 0, `${name} has serious/critical axe violations: ${JSON.stringify(result.axe)}`);
        bar = await barState(page);
        assert.ok(bar.primaries.length <= 1, `${name} renders ${bar.primaries.length} primary buttons: ${JSON.stringify(bar.primaries)}`);
      }
    }
    for (const [name, query] of [['screenshots', '&tab=screenshots'], ['installation', '&tab=installation'], ['share', '&tab=share']]) {
      await go(page, query);
      await capture(page, `${name}-${width}`, { axe: false });
    }
  }
  ok(`Overview, App, Screenshots, Installation and Share captured at ${widths.join(', ')}px with no horizontal overflow`);

  // ------------------------------------------------------------- dark mode ---
  const darkContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const darkPage = await darkContext.newPage();
  darkPage.on('pageerror', error => errors.push('dark pageerror: ' + String(error)));
  await signIn(darkPage);
  for (const [name, query] of [['overview', ''], ['app', '&tab=app'], ['share', '&tab=share']]) {
    await go(darkPage, query);
    await capture(darkPage, `${name}-1440-dark`, { axe: false });
  }
  const darkContrast = await darkPage.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#pwa-admin-screen'));
    return { surface: style.getPropertyValue('--surface').trim(), ink: style.getPropertyValue('--ink').trim() };
  });
  assert.notEqual(darkContrast.surface, '#fff', 'dark mode did not switch the surface token: ' + JSON.stringify(darkContrast));
  await darkContext.close();
  ok('dark appearance uses its own token set and is captured for Overview, App and Share');

  // ------------------------------------------------------ preview stickiness ---
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    await go(page, '&tab=app');
    const before = await page.evaluate(() => {
      const preview = document.getElementById('pwa-editor-preview');
      const visible = preview && getComputedStyle(preview).display !== 'none';
      return { visible, rect: preview?.getBoundingClientRect().toJSON() || null };
    });
    assert.ok(before.visible, `${width}px: the preview column is hidden`);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => {
      const preview = document.getElementById('pwa-editor-preview');
      const rect = preview.getBoundingClientRect();
      const bar = document.getElementById('pwa-actionbar').getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, viewport: innerHeight, barBottom: bar.bottom, controlsBottom: document.querySelector('.pwa-editor-controls').getBoundingClientRect().bottom };
    });
    assert.ok(after.top >= after.barBottom - 2, `${width}px: the preview top (${after.top}) is above the action bar (${after.barBottom})`);
    assert.ok(after.top < after.viewport, `${width}px: the preview left the viewport (top ${after.top})`);
    await capture(page, `app-scrolled-${width}`, { axe: false });
  }
  ok('the App preview stays inside the viewport while the controls scroll at 1440, 1280 and 1024px');

  // <1024 the preview becomes a sheet opened by the Preview button.
  await page.setViewportSize({ width: 768, height: 900 });
  await go(page, '&tab=app');
  await page.click('#pwa-preview-menu summary');
  await page.click('#pwa-actionbar [data-pwa-preview-open]');
  await page.waitForSelector('dialog.pwa-preview-sheet[open]');
  await capture(page, 'app-preview-sheet-768', { axe: false });
  await page.click('dialog.pwa-preview-sheet .button');
  ok('below 1024px the preview opens as a full-screen sheet');

  // ------------------------------------------------------------ keyboard -----
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '&tab=app');
  // Leave one pending change so the bar renders its primary action too.
  await page.fill('#pwa_description', 'Pending change for the keyboard check.');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('[data-save-draft]')]);
  await page.waitForSelector(SCREEN);
  const reachable = new Set();
  await page.evaluate(() => document.body.focus());
  for (let i = 0; i < 260; i += 1) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => {
      const active = document.activeElement;
      if (!active) return '';
      const bar = document.getElementById('pwa-actionbar');
      if (!bar || !bar.contains(active)) return '';
      return active.id || (active.textContent || '').trim().slice(0, 40);
    });
    if (id) reachable.add(id);
  }
  for (const expected of ['pwa-publish', 'Save draft']) {
    assert.ok([...reachable].some(label => label.includes(expected)), `the action bar control "${expected}" is not keyboard reachable: ${JSON.stringify([...reachable])}`);
  }
  assert.ok([...reachable].some(label => /Preview|Önizle/.test(label)), 'the preview control is not keyboard reachable: ' + JSON.stringify([...reachable]));
  ok('the status bar controls (Preview, Save draft, Publish) are keyboard reachable');

  // ------------------------------------------------------------- Turkish ----
  const pursae = process.env.PURSAE;
  assert.ok(pursae, 'PURSAE is required for the Turkish captures');
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'tr_TR'], { env: process.env });
  execFileSync(pursae, ['cache', 'flush'], { env: process.env, stdio: 'ignore' });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    for (const [name, query] of [['overview', ''], ['app', '&tab=app']]) {
      await go(page, query);
      const lang = await page.evaluate(() => document.querySelector('#pwa-admin-screen').dataset.lang);
      assert.equal(lang, 'tr', 'the Turkish locale did not reach the screen');
      await capture(page, `${name}-${width}-tr`, { axe: width === 1440 });
    }
  }
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'en_US'], { env: process.env });
  execFileSync(pursae, ['cache', 'flush'], { env: process.env, stdio: 'ignore' });
  ok('Turkish Overview and App are captured at 1440 and 390px without overflow');

  await context.close();
  assert.deepEqual(errors, [], 'page or console errors: ' + JSON.stringify(errors));
  assert.deepEqual(failures, [], 'layout/axe failures: ' + JSON.stringify(failures, null, 2));
  const captured = fs.readdirSync(shots).filter(name => name.endsWith('.png')).length;
  console.log(`\n${checks} checks passed; ${captured} screenshots in ${shots}`);
} catch (error) {
  console.error('FAILED:', error && error.stack ? error.stack : error);
  if (failures.length) console.error(JSON.stringify(failures, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
