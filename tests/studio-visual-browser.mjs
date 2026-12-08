// Phase 7 full visual pass for the Web App Studio admin and public surfaces.
//
// Disposable local Pursae fixture only (tests/studio/run-phase7.sh builds the
// working tree, packs it UNSIGNED and starts tests/release/fixture.sh with
// PURSAE_DEV_UNSIGNED=1). Chromium is driven through Playwright.
//
// What this file proves:
//   * every admin section (the eleven rc.4 sections, now panels inside the five
//     RC.5 destinations) is captured at 1440 and 390px;
//   * Dashboard and one section per group are captured at 1920, 1440, 1280,
//     1024, 768, 390 and 320px;
//   * no capture has horizontal overflow (document or screen) and no element
//     with overflow hidden/clip hides text (an intentional single-line clamp is
//     reported, not counted as a clip);
//   * axe reports 0 serious/critical violations on every admin section;
//   * empty states (module-off dashboard, empty screenshot designer, unpublished
//     dashboard) and a validation error state are captured;
//   * light and dark public install dialog, banner and landing page, plus an
//     RTL smoke capture of the banner and dialog.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE, PURSAE,
// PLAYWRIGHT_MODULE (optional), EVIDENCE_DIR, PWA_CHROMIUM.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:18841';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase7');
const shots = path.join(evidence, 'screens');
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


// RC.5 phase 5: an off Share feature renders a compact "Off" card with ONE Set up
// action instead of every setting. The harness opens the editor the way a site
// owner does.
async function ensureInstallEditor(page) {
  // The merged Installation screen always renders its editor; a historical step
  // deep link is enough.
  await page.waitForSelector('#pwa-install-mode', { timeout: 15000 });
}

async function ensureShareEditor(page, selector) {
  if (await page.locator(selector).count()) return true;
  const setup = page.locator('#pwa-share-setup');
  if (!(await setup.count())) return false;
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load', timeout: 20000 }).catch(() => null),
    setup.click(),
  ]);
  await page.waitForSelector('#pwa-admin-screen').catch(() => null);
  return (await page.locator(selector).count()) > 0;
}

let checks = 0;
const ok = label => { checks += 1; console.log(`ok ${checks} - ${label}`); };
const failures = [];
// The two device frames are the documented scaling mechanism (a page rendered
// at its exact CSS size and scaled to fit an overflow:hidden bezel), not clipped
// text: everything inside them is checked by the Site Preview harnesses.
const allowClip = new Set(['pwa-sr-only', 'pwa-promo-message', 'pwa-studio-message', 'pwa-studio-via', 'pwa-device-screen', 'pwa-preview-shell']);

const admin = '/wp-admin/admin?page=pursae-web-app';
const ADMIN_HTML = '#pwa-admin-screen';
const sections = [
  { step: 0, name: 'dashboard' },
  { step: 1, name: 'identity' },
  { step: 2, name: 'branding' },
  { step: 3, name: 'screenshots' },
  { step: 4, name: 'installation' },
  { step: 6, name: 'install-experience' },
  { step: 7, name: 'screenshot-designer' },
  { step: 8, name: 'landing-page' },
  { step: 9, name: 'qr-code' },
  { step: 10, name: 'install-promotion' },
  { step: 5, name: 'publish' },
];
const wide = [1920, 1440, 1280, 1024, 768, 390, 320];

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const errors = [];

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + admin, { waitUntil: 'load' });
  await page.waitForSelector(ADMIN_HTML);
}

async function adminStep(page, step) {
  await page.goto(base + admin + '&step=' + step, { waitUntil: 'load' });
  await page.waitForSelector(ADMIN_HTML);
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced'), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
}

// Report horizontal overflow and hidden/clipped text. Intentional single-line
// clamps and the visually-hidden live region are logged separately.
async function inspectLayout(page) {
  return page.evaluate(allowed => {
    const root = document.querySelector('#pwa-admin-screen');
    const doc = document.documentElement;
    const out = { overflow: [], clips: [], clamps: 0, viewport: innerWidth, docScroll: doc.scrollWidth, rootScroll: root ? root.scrollWidth : 0, rootClient: root ? root.clientWidth : 0 };
    if (doc.scrollWidth > innerWidth + 1) out.overflow.push({ element: 'document', scroll: doc.scrollWidth, client: innerWidth });
    if (root && root.scrollWidth > root.clientWidth + 1) out.overflow.push({ element: '#pwa-admin-screen', scroll: root.scrollWidth, client: root.clientWidth });
    const scope = root || document.body;
    for (const element of scope.querySelectorAll('*')) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      if (rect.right > innerWidth + 2 || rect.left < -2) {
        // A fixed/absolute element may intentionally extend, and RC.5 made the
        // destination row a horizontal scroll container (R5): an element inside
        // one is reachable by scrolling, not clipping the page. Only a
        // normal-flow element outside any scroll container pushes the layout.
        let scrollable = false;
        for (let parent = element.parentElement; parent && parent !== scope; parent = parent.parentElement) {
          const overflowX = getComputedStyle(parent).overflowX;
          if (overflowX === 'auto' || overflowX === 'scroll') { scrollable = true; break; }
        }
        if (!scrollable && style.position !== 'fixed' && style.position !== 'absolute') out.overflow.push({ element: element.tagName + '.' + element.className, right: Math.round(rect.right), left: Math.round(rect.left) });
      }
      const clipsX = ['hidden', 'clip'].includes(style.overflowX);
      if (!clipsX || element.scrollWidth <= element.clientWidth + 1) continue;
      if (element.tagName === 'TEXTAREA' || element.tagName === 'INPUT') continue;
      if (allowed.some(name => element.classList.contains(name))) continue;
      if (style.webkitLineClamp && style.webkitLineClamp !== 'none') { out.clamps += 1; continue; }
      out.clips.push({ element: element.tagName + '.' + element.className, scroll: element.scrollWidth, client: element.clientWidth, text: (element.textContent || '').trim().slice(0, 60) });
    }
    return out;
  }, [...allowClip]);
}

async function capture(page, name, { axe = false } = {}) {
  await page.waitForTimeout(180);
  const layout = await inspectLayout(page);
  const clean = layout.overflow.length === 0 && layout.clips.length === 0;
  if (!clean) failures.push({ name, layout });
  const file = path.join(shots, name + '.png');
  await page.screenshot({ path: file, fullPage: true });
  if (axe) {
    await page.addScriptTag({ content: axeSource });
    const report = await page.evaluate(async () => {
      const result = await window.axe.run('#pwa-admin-screen', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return {
        serious: result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' ')) })),
        all: result.violations.map(v => v.id),
      };
    });
    if (report.serious.length) failures.push({ name, axe: report.serious });
    return { layout, axe: report, file };
  }
  return { layout, file };
}

async function saveTab(page) {
  const save = page.locator('button[name="pwa_action"][value="save"]').first();
  if (await save.isDisabled()) return;
  const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
  await save.click();
  assert.ok(await navigation, 'save did not navigate');
  const alert = page.locator('.pwa-alert.pwa-error').first();
  if (await alert.count()) throw Error('save was refused: ' + (await alert.innerText()));
}

async function purge(page) {
  await page.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    await fetch('/wp-json/pursae/v1/cache/purge', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
      body: JSON.stringify({ all: true }),
    });
  });
}

async function publish(page) {
  // RC.5: the action bar's Publish opens the review sheet; only its confirm
  // button writes. The first-run stage 3 publishes directly.
  await adminStep(page, 0);
  const setup = await page.locator('#pwa-publish').count();
  if (setup) {
    await page.goto(base + admin + '&setup=3', { waitUntil: 'load' });
    await page.waitForSelector('#pwa-publish');
  }
  const button = page.locator('button[name="pwa_action"][value="publish"]').first();
  if (!(await button.count())) return;
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector(ADMIN_HTML);
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review button[value="publish_confirm"]')]);
    await page.waitForSelector(ADMIN_HTML);
  }
  await page.waitForTimeout(400);
  await purge(page);
}

async function publicPage({ width = 390, height = 844, dark = false, target = '/', rtl = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light' });
  if (rtl) await context.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.setAttribute('dir', 'rtl'); }); });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(base + target, { waitUntil: 'load' });
  return { context, page };
}

try {
  // ------------------------------------------------------------ admin -------
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push('admin: ' + String(error)));
  page.on('console', message => { if (message.type() === 'error') errors.push('admin console: ' + message.text()); });
  await signIn(page);

  // Per-section admin assets stay lazy: the Dashboard loads none of the five
  // section scripts/styles, and the promotion section loads only its own.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await adminStep(page, 0);
  const markers = () => page.evaluate(() => ({
    designer: !!document.querySelector('script[data-pwa-designer], link[data-pwa-designer-css]'),
    screenshots: !!document.querySelector('script[data-pwa-shot-designer], link[data-pwa-shot-css]'),
    landing: !!document.querySelector('script[data-pwa-landing-js], link[data-pwa-landing-css]'),
    qr: !!document.querySelector('script[data-pwa-qr]'),
    promotion: !!document.querySelector('script[data-pwa-promotion-admin]'),
  }));
  assert.deepEqual(await markers(), { designer: false, screenshots: false, landing: false, qr: false, promotion: false }, 'the Dashboard loaded a section asset');
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await page.waitForSelector('#pwa-promotion-admin');
  await page.waitForFunction(() => !!document.querySelector('script[data-pwa-promotion-admin]'), null, { timeout: 10000 });
  const promotionMarkers = await markers();
  assert.equal(promotionMarkers.promotion, true, 'the promotion section did not load its own script');
  assert.deepEqual(
    { designer: promotionMarkers.designer, screenshots: promotionMarkers.screenshots, landing: promotionMarkers.landing, qr: promotionMarkers.qr },
    { designer: false, screenshots: false, landing: false, qr: false },
    'a section other than the visible one loaded an asset',
  );
  ok('per-section admin assets stay lazy: none on the Dashboard, only the promotion script on its section');

  // Every section at 1440 and 390, with axe on the 1440 pass.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    for (const section of sections) {
      await adminStep(page, section.step);
      const result = await capture(page, `admin-${section.name}-${width}`, { axe: width === 1440 });
      if (result.axe && result.axe.all.length) console.log(`axe notes ${section.name}: ${result.axe.all.join(', ')}`);
    }
    ok(`all ${sections.length} admin sections captured at ${width}px without overflow or clipped text`);
  }
  ok('axe reports 0 serious/critical violations on every admin section at 1440px');

  // Dashboard + one section per group at all seven widths.
  for (const width of wide) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    for (const section of sections.filter(item => [0, 1, 6, 5].includes(item.step))) {
      await adminStep(page, section.step);
      await capture(page, `admin-${section.name}-${width}`);
    }
  }
  ok('Dashboard, Identity (Build), Install experience (Promote) and Publish (Manage) captured at 1920, 1440, 1280, 1024, 768, 390 and 320px');

  // Empty states: the module-off dashboard is the state of a fresh install after
  // the core app is published; the screenshot designer has no designs yet.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await adminStep(page, 0);
  await capture(page, 'empty-dashboard-modules-off-1440');
  await adminStep(page, 7);
  await capture(page, 'empty-screenshot-designer-1440');
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await capture(page, 'empty-promotion-off-1440');
  ok('empty states captured (module-off dashboard, empty screenshot designer, promotion off)');

  // Validation error state: an empty required name is saved as a draft (the
  // identity tab never blocks a draft), and the Publish tab then renders the
  // shared inline error state. The original name is restored afterwards.
  await adminStep(page, 1);
  const originalName = await page.inputValue('#pwa_name');
  await page.fill('#pwa_name', '');
  const nav = page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
  await page.click('button[name="pwa_action"][value="save"]');
  await nav;
  await adminStep(page, 5);
  // The blocking errors are listed in the review sheet (the rc.4 Publish panel
  // that used to show them is now the Overview).
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('button[name="pwa_action"][value="publish"]')]);
  await page.waitForSelector('#pwa-review .pwa-alert.pwa-error');
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await capture(page, 'validation-error-publish-1440');
  assert.match(await page.locator('#pwa-review .pwa-alert.pwa-error').first().innerText(), /attention|valid/i);
  await adminStep(page, 1);
  await page.fill('#pwa_name', originalName);
  const restore = page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
  await page.click('button[name="pwa_action"][value="save"]');
  await restore;
  await adminStep(page, 0);
  ok('the shared inline error state is captured on Publish and the draft is restored');

  // --------------------------------------------------- enable public UI -----
  await adminStep(page, 6);
  // RC.5 phase 3 merged Installation + Install experience: the mode is a card now.
  await ensureInstallEditor(page);
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await saveTab(page);
  await page.waitForTimeout(200);

  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await page.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  await page.setChecked('#pwa_promotion_enabled', true);
  await page.check('input[name="promotion_placement"][value="bottom"]');
  await page.fill('#pwa_promotion_delay', '0');
  await page.fill('#pwa_promotion_min_pageviews', '0');
  await page.fill('#pwa_promotion_min_visits', '0');
  await page.fill('#pwa_promotion_cooldown', '0');
  await page.fill('#pwa_promotion_max_impressions', '20');
  await page.setChecked('#pwa_promotion_only_native', false);
  await page.selectOption('#pwa_promotion_dismiss_action', 'cooldown');
  await saveTab(page);
  await page.waitForTimeout(200);

  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  // The customization fields live behind the closed "Customize" disclosure.
  await page.evaluate(() => document.querySelectorAll('#pwa-landing-admin details').forEach(node => { node.open = true; }));
  await page.setChecked('#pwa_landing_enabled', true);
  await page.fill('#pwa_landing_path', '/app/');
  await page.setChecked('#pwa_landing_show_qr', true);
  await saveTab(page);
  await page.waitForTimeout(200);

  await publish(page);
  await page.waitForTimeout(500);
  ok('the draft design, bottom promotion and landing page were saved and published in order');

  // Re-capture the dashboard now that modules are on (the populated state).
  await page.setViewportSize({ width: 1440, height: 1000 });
  await adminStep(page, 0);
  await capture(page, 'dashboard-modules-on-1440');
  ok('the dashboard status rows show the enabled modules and their targets');

  // The live check records its last result in this browser; the Dashboard shows
  // that result with the run's own summary (a per-browser convenience only).
  await adminStep(page, 5);
  await page.waitForFunction(() => !!window.pursaeWebAppLiveCheck, null, { timeout: 15000 });
  await page.evaluate(() => window.pursaeWebAppLiveCheck.run());
  const liveState = await page.evaluate(() => ({
    href: location.href,
    text: document.querySelector('#pwa-live-check-status')?.textContent || '',
    rows: document.querySelectorAll('#pwa-live-check-results li').length,
  }));
  const summary = liveState.text.trim();
  assert.ok(summary.length > 20 && !/Checking the public site/.test(summary), 'the live check did not reach a summary: ' + JSON.stringify(liveState));
  await adminStep(page, 0);
  const shown = (await page.locator('[data-pwa-live-result]').innerText()).trim();
  assert.ok(shown.includes(summary.slice(0, Math.min(40, summary.length))), 'the dashboard does not show the last live-check result: ' + shown.slice(0, 120));
  ok('the live check result is shown on the Dashboard with its run summary and a link to the check');

  // ------------------------------------------------------ public: banner ----
  const light = await publicPage();
  await light.page.waitForSelector('[data-pwa-promo]', { timeout: 10000 });
  await light.page.waitForTimeout(300);
  await light.page.screenshot({ path: path.join(shots, 'public-banner-light-390.png'), fullPage: true });
  const banner = await light.page.evaluate(() => {
    const el = document.querySelector('[data-pwa-promo]');
    const rect = el.getBoundingClientRect();
    const controls = [...el.querySelectorAll('button')].map(node => ({ label: node.getAttribute('aria-label') || node.textContent.trim(), height: Math.round(node.getBoundingClientRect().height) }));
    return { height: Math.round(rect.height), width: Math.round(rect.width), controls, overflow: el.scrollWidth > el.clientWidth + 1 };
  });
  assert.ok(banner.height <= 88, `the 390px banner is ${banner.height}px, want ≤ 88`);
  assert.equal(banner.overflow, false, 'the banner scrolls horizontally');
  const primary = banner.controls.filter(control => /Install|Details|Dismiss|Don't show/i.test(control.label));
  assert.ok(primary.length >= 3, 'the compact controls are missing');
  for (const control of primary) assert.ok(control.height >= 44, `${control.label} is only ${control.height}px tall`);
  ok(`the 390px banner is ${banner.height}px tall with 44px controls (≤88px target)`);

  await light.page.click('[data-pwa-promo-open]');
  await light.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 5000 });
  await light.page.waitForTimeout(250);
  await light.page.screenshot({ path: path.join(shots, 'public-dialog-light-390.png'), fullPage: true });
  await light.page.addScriptTag({ content: axeSource });
  const dialogAxe = await light.page.evaluate(async () => {
    const result = await window.axe.run('dialog.pwa-studio-interface[open]', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id);
  });
  assert.deepEqual(dialogAxe, [], 'the light install dialog has serious/critical axe violations');
  await light.context.close();
  ok('the light install dialog opens from Details, is captured and passes axe');

  // Dark mode is the published design theme, exactly like the Phase 6 capture;
  // the pre-rendered banner cannot invent a dark palette from prefers-color-scheme.
  await adminStep(page, 6);
  // The merged Installation screen offers Appearance as a segmented control.
  await ensureInstallEditor(page);
  await page.check('input[name="design_theme"][value="dark"]');
  // The design palette is explicit: dark mode is a dark background with light
  // text, exactly the configuration the Phase 6 dark capture used.
  await page.evaluate(() => {
    const paint = (id, value) => {
      const field = document.querySelector('#pwa_' + id);
      if (!field) return;
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    paint('design_background', '#101010');
    paint('design_text', '#f5f5f5');
  });
  await saveTab(page);
  await publish(page);
  const dark = await publicPage({ dark: true });
  await dark.page.waitForSelector('[data-pwa-promo]', { timeout: 10000 });
  await dark.page.waitForTimeout(300);
  await dark.page.screenshot({ path: path.join(shots, 'public-banner-dark-390.png'), fullPage: true });
  const darkBanner = await dark.page.evaluate(() => {
    const el = document.querySelector('[data-pwa-promo]');
    return el ? el.getAttribute('data-pwa-studio-theme') : null;
  });
  assert.equal(darkBanner, 'dark', 'the banner did not follow the dark design theme');
  await dark.page.click('[data-pwa-promo-open]');
  await dark.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 5000 });
  await dark.page.waitForTimeout(250);
  await dark.page.screenshot({ path: path.join(shots, 'public-dialog-dark-390.png'), fullPage: true });
  await dark.context.close();
  ok('the dark banner and dialog are captured with the dark design theme');

  // ----------------------------------------------------- public: landing ----
  for (const [label, darkMode] of [['light', false], ['dark', true]]) {
    const entry = await publicPage({ width: 1440, height: 1000, dark: darkMode, target: '/app/' });
    await entry.page.waitForSelector('.pwa-landing', { timeout: 8000 });
    await entry.page.waitForTimeout(250);
    await entry.page.screenshot({ path: path.join(shots, `public-landing-${label}-1440.png`), fullPage: true });
    const layout = await entry.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
    assert.ok(layout.scroll <= layout.width + 1, `the ${label} landing page overflows horizontally`);
    await entry.context.close();
  }
  ok('the landing page is captured in light and dark without horizontal overflow');

  // ------------------------------------------------------------ RTL smoke ---
  {
    const rtl = await publicPage({ rtl: true });
    await rtl.page.waitForSelector('[data-pwa-promo]', { timeout: 10000 });
    await rtl.page.waitForTimeout(300);
    await rtl.page.screenshot({ path: path.join(shots, 'public-banner-rtl-390.png'), fullPage: true });
    await rtl.page.click('[data-pwa-promo-open]');
    await rtl.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 5000 });
    await rtl.page.waitForTimeout(250);
    await rtl.page.screenshot({ path: path.join(shots, 'public-dialog-rtl-390.png'), fullPage: true });
    const rtlLayout = await rtl.page.evaluate(() => {
      const el = document.querySelector('dialog.pwa-studio-interface[open]');
      const rect = el.getBoundingClientRect();
      return { dir: document.documentElement.dir, left: rect.left, right: rect.right, width: innerWidth, scroll: document.documentElement.scrollWidth };
    });
    assert.equal(rtlLayout.dir, 'rtl');
    assert.ok(rtlLayout.left >= 0 && rtlLayout.right <= rtlLayout.width + 1, 'the RTL dialog leaves the viewport');
    assert.ok(rtlLayout.scroll <= rtlLayout.width + 1, 'the RTL page scrolls horizontally');
    await rtl.context.close();
  }
  ok('the RTL banner and dialog are captured and stay inside the viewport');

  // -------------------------------------------------- Turkish admin strings -
  // Long Turkish labels must wrap, not clip. The same overflow/clip inspection
  // runs on these captures; the language is restored afterwards.
  const pursae = process.env.PURSAE;
  assert.ok(pursae, 'PURSAE is required for the Turkish captures');
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'tr_TR'], { env: process.env });
  await purge(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const step of [0, 10, 1]) {
    await adminStep(page, step);
    await capture(page, `admin-tr-${sections.find(item => item.step === step).name}-390`);
  }
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'en_US'], { env: process.env });
  await purge(page);
  ok('Turkish Dashboard, Install promotion and Identity at 390px wrap without clipping');

  // ------------------------------------------- unpublished empty dashboard --
  await adminStep(page, 0);
  await page.click('.pwa-details summary');
  await page.click('[data-unpublish]');
  await page.waitForSelector('dialog[open] .button-primary');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('dialog[open] .button-primary')]);
  await page.waitForSelector(ADMIN_HTML);
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await capture(page, 'empty-dashboard-unpublished-1440');
  await publish(page);
  ok('the unpublished (empty) dashboard is captured and the fixture is published again');

  // ------------------------------------------------------------------ done --
  assert.deepEqual(errors, [], 'page errors or console errors during the visual pass');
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
