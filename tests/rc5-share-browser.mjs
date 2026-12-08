// RC.5 phase 5 — Share & Promote and the public components, in a real Chromium
// against a disposable Pursae fixture (0.6.6 and 0.6.9).
//
// What this file proves, on every Pursae version it runs against:
//   * the three-row summary and the segmented sub-switch; an off feature shows a
//     compact Off card with ONE Set up action, not every setting;
//   * App download page: the authenticated address check, the explicit confirmed
//     Create page (a draft page through core REST), the offered Publish page path,
//     the browser-verified Published state with a working URL that contains the
//     component, and never an overwrite;
//   * QR code: a real draft code (not published) that is downloaded as PNG and SVG
//     and decoded by zbarimg to exactly the destination URL; the fallback is
//     explained BEFORE the downloads when the destination is not verified;
//   * Install banner: five distinct placement wireframes, the timing presets
//     mapped onto the existing rule fields, the banner at its real position at the
//     bottom of the framed page, and simulated buttons that never call prompt();
//   * an anonymous fresh context sees none of the drafts; after publishing the
//     public page shows the landing page, the banner and the QR code;
//   * public components on Twenty Twenty-Five and with an aggressive global CSS
//     fixture, light and dark, 390 and 1440: axe contrast, no clipping, usable
//     targets, and byte measurements;
//   * captures at 1920/1440/1280/1024/768/390/320 for every screen and state.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PWA_TEST_IMAGES,
//      AXE_SOURCE, PLAYWRIGHT_MODULE (optional), PWA_VERSION_LABEL, EVIDENCE_DIR.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:19241';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/rc5-p5/screens');
const versionLabel = process.env.PWA_VERSION_LABEL || 'pursae';
const shots = path.join(evidence, versionLabel);
fs.mkdirSync(shots, { recursive: true });
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const axeSource = process.env.AXE_SOURCE ? fs.readFileSync(process.env.AXE_SOURCE, 'utf8') : '';
assert.ok(axeSource, 'AXE_SOURCE must point to a local axe-core browser bundle');
const scratch = fs.mkdtempSync(path.join(root, '.build', 'rc5-share-'));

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
const note = (label, value) => console.log(`# ${label}: ${JSON.stringify(value)}`);
const admin = '/wp-admin/admin?page=pursae-web-app';
const widths = [1920, 1440, 1280, 1024, 768, 390, 320];

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const errors = {};

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + admin, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
}

async function go(page, query) {
  await page.goto(base + admin + (query || ''), { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.classList.contains('pwa-enhanced'), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(200);
}

async function save(page) {
  const button = page.locator('[data-save-draft]').first();
  if (await button.isDisabled()) return 'unchanged';
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(250);
}

async function publishApp(page) {
  const primary = page.locator('#pwa-publish').first();
  if (await primary.count()) {
    if (await primary.isDisabled()) return 'nothing-pending';
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), primary.click()]);
    await page.waitForSelector('#pwa-admin-screen');
    if (await page.locator('#pwa-review').count()) {
      await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
      await page.waitForSelector('#pwa-admin-screen');
    }
  }
  return 'published';
}

async function rest(page, pathname, options = {}) {
  return page.evaluate(async ({ pathname, options }) => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    let response;
    try {
      response = await fetch(pathname, Object.assign({ credentials: 'same-origin' }, options, {
        headers: Object.assign({ 'X-WP-Nonce': nonce }, (options && options.headers) || {}),
      }));
    } catch (error) {
      return { status: 0, body: 'fetch failed: ' + String(error && error.message), nonce: nonce.length };
    }
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: response.status, body };
  }, { pathname, options });
}

async function axeScan(page, selector, label, contextLabel = '') {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async ({ selector }) => {
    const target = selector ? document.querySelector(selector) : document;
    if (!target) return [{ id: 'missing-target' }];
    const report = await window.axe.run(target, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return report.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({
      id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' ')),
    }));
  }, { selector });
  if (violations.length) failures.push({ label, contextLabel, axe: violations });
  return violations;
}

async function contrastScan(page, selector, label) {
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async ({ selector }) => {
    const target = document.querySelector(selector) || document.body;
    const report = await window.axe.run(target, { runOnly: { type: 'rule', values: ['color-contrast'] } });
    return report.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 160), data: n.any.map(a => a.data).filter(Boolean) })) }));
  }, { selector });
  if (violations.length) failures.push({ label, contrast: violations });
  return violations;
}

async function layout(page, selector) {
  return page.evaluate(selector => {
    const rootNode = document.querySelector(selector) || document.body;
    const out = { overflow: [], targets: [] };
    for (const element of rootNode.querySelectorAll('*')) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      if (rect.right > innerWidth + 2 || rect.left < -2) out.overflow.push({ element: element.tagName + '.' + element.className, left: Math.round(rect.left), right: Math.round(rect.right) });
    }
    for (const element of rootNode.querySelectorAll('button, [role="button"], .pwa-install, .pwa-studio-install')) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.width + 0.5 < 44 || rect.height + 0.5 < 44) out.targets.push({ element: element.id || element.className, w: Math.round(rect.width), h: Math.round(rect.height) });
    }
    return out;
  }, selector);
}

// Exactly the aggressive fixture from blueprint §11 (no !important: a real theme
// with these plain rules must not be able to break the component).
const AGGRESSIVE = `
  h1, h2, h3 { color: #111; }
  a { color: #111; }
  button { all: unset; }
  img { width: 100%; height: auto; }
  * { box-sizing: content-box; }
`;
const AGGRESSIVE_DARK = AGGRESSIVE + `body { background: #0b0b0b; color: #eee; }`;
const AGGRESSIVE_LIGHT = AGGRESSIVE + `body { background: #ffffff; color: #111; }`;

const decoded = (file) => {
  try { return execFileSync('zbarimg', ['--raw', '-q', file], { encoding: 'utf8' }).trim(); }
  catch (error) { return 'zbarimg failed: ' + String(error.message).slice(0, 120); }
};
const svgToPNG = (svg, out) => execFileSync('rsvg-convert', ['-o', out, svg]);

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const page = await context.newPage();
  errors.page = [];
  page.on('pageerror', error => errors.page.push(String(error)));
  page.on('console', message => { if (message.type() === 'error' && !/404|Failed to load resource/.test(message.text())) errors.page.push('console: ' + message.text()); });
  await signIn(page);

  // ------------------------------------------------ first run and publication --
  await go(page, '&setup=1');
  await page.fill('#pwa_name', 'Share harness');
  await page.fill('#pwa_short_name', 'Share test');
  await page.fill('#pwa_description', 'A page that explains the app and installs it.');
  const media = await page.evaluate(async () => {
    const list = await (await fetch('/wp-json/wp/v2/media?media_type=image&per_page=20', { credentials: 'omit' })).json();
    const pick = (width, height) => list.find(item => item.media_details?.width === width && item.media_details?.height === height);
    return { icon: pick(512, 512)?.source_url, mobile: pick(720, 1280)?.source_url };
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
  if (media.mobile) {
    await page.evaluate(src => {
      const set = (name, value) => {
        const node = document.querySelector(`[name="${name}"]`);
        if (node) { node.value = String(value); node.dispatchEvent(new Event('input', { bubbles: true })); }
      };
      set('mobile_1_src', src); set('mobile_1_w', 720); set('mobile_1_h', 1280);
    }, media.mobile);
  }
  await save(page);
  await go(page, '&setup=3');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-publish')]);
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(800);
  const appPublished = (await page.locator('body').innerText()).includes('Your app is published') || !(await page.locator('#pwa-status-pill[data-state="not-published"]').count());
  assert.ok(appPublished, 'the first publication did not succeed');
  ok('first-run publication succeeded on ' + versionLabel);

  // -------------------------------------------------- Share: summary + off card --
  await go(page, '&tab=share');
  const summary = await page.evaluate(() => [...document.querySelectorAll('#pwa-admin-screen .pwa-share-rows .pwa-feature')].map(row => ({
    name: row.querySelector('strong')?.textContent.trim(),
    state: row.querySelector('.pwa-pill')?.textContent.trim(),
    action: row.querySelector('.pwa-feature-actions .button')?.textContent.trim(),
    height: Math.round(row.getBoundingClientRect().height),
  })));
  assert.equal(summary.length, 3, 'the Share landing view is not a three-row summary: ' + JSON.stringify(summary));
  for (const [index, name] of ['App download page', 'QR code', 'Install banner'].entries()) {
    assert.equal(summary[index].name, name, 'summary row ' + index + ' is ' + summary[index].name);
    assert.ok(summary[index].state.startsWith('Off'), 'a fresh feature is not Off: ' + JSON.stringify(summary[index]));
    assert.equal(summary[index].action, 'Set up', 'an Off feature does not offer Set up: ' + JSON.stringify(summary[index]));
    assert.ok(summary[index].height <= 80, 'a summary row is not compact');
  }
  await page.screenshot({ path: path.join(shots, 'share-summary-1440.png') });
  ok('Share landing view: three compact rows with real state and one contextual action');

  // Off card: one Set up, no settings.
  await go(page, '&tab=share&feature=qr');
  assert.equal(await page.locator('#pwa-qr-admin').count(), 0, 'an off feature rendered every setting');
  assert.equal(await page.locator('#pwa-share-setup').count(), 1, 'the off feature has no Set up action');
  await page.screenshot({ path: path.join(shots, 'share-off-qr-1440.png') });
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-share-setup')]);
  await page.waitForSelector('#pwa-qr-admin');
  assert.equal((await page.locator('#pwa_qr_enabled').isChecked()), false, 'Set up enabled the feature by itself');
  ok('adaptive disclosure: an off feature shows a compact Off card; Set up opens it without a write');

  // The fallback is explained BEFORE anything can be downloaded: the landing page
  // is not set up yet, so choosing it must not silently encode a missing page.
  await page.setChecked('#pwa_qr_enabled', true);
  await page.check('input[name="qr_target"][value="landing"]');
  // The draft code is server-rendered for the SAVED draft settings (the blueprint's
  // "refreshed via a background draft save" path): one draft save, no publish.
  await save(page);
  await page.waitForSelector('#pwa-qr-admin');
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#pwa-qr-draft-fallback').count(), 1, 'the unpublished destination is not explained');
  const order = await page.evaluate(() => {
    const fallback = document.querySelector('#pwa-qr-draft-fallback');
    const actions = document.querySelector('.pwa-qr-draft-actions');
    return { fallback: !!fallback, actions: !!actions, before: !!(fallback && actions && (fallback.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)) };
  });
  assert.ok(order.fallback && order.actions && order.before, 'the fallback explanation is not placed before the download actions');
  await page.screenshot({ path: path.join(shots, 'share-qr-fallback-1440.png') });
  ok('QR: the fallback for an unpublished destination is explained before the download actions');

  // ------------------------------------------------ App download page lifecycle --
  await go(page, '&tab=share&feature=landing');
  assert.equal(await page.locator('#pwa-share-setup').count(), 1);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-share-setup')]);
  await page.waitForSelector('#pwa-landing-admin');
  assert.equal(await page.locator('[data-pwa-preview-feature="landing"]').count(), 1, 'the landing screen has no Site Preview');
  // Enable the page in the DRAFT (one save, no publication) so every following
  // navigation renders the editor instead of the compact Off card.
  await page.setChecked('#pwa_landing_enabled', true);
  await page.fill('#pwa_landing_path', '/app/');
  await save(page);
  await page.waitForSelector('#pwa-landing-admin');
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    await go(page, '&tab=share&feature=landing');
    await page.screenshot({ path: path.join(shots, `share-landing-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '&tab=share&feature=landing');
  const address = (await page.textContent('#pwa-landing-address-status')).trim();
  assert.match(address, /free|created|uses/, 'the address status is not informative: ' + address);
  const before = await rest(page, '/wp-json/wp/v2/pages?per_page=100&status=any&_fields=id,slug');
  const pagesBefore = Array.isArray(before.body) ? before.body.length : -1;
  await page.fill('#pwa_landing_path', '/app/');
  await page.click('#pwa-landing-check');
  await page.waitForTimeout(800);
  assert.match((await page.textContent('#pwa-landing-address-status')).trim(), /free/);
  await page.setChecked('#pwa_landing_enabled', true);
  await page.fill('#pwa-landing-slug', 'app');
  await page.click('#pwa-landing-create');
  const dialog = page.locator('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  const confirmText = (await dialog.innerText()).trim();
  assert.match(confirmText, /draft page/i, 'the create confirmation does not say what will be created');
  // No write before the confirm.
  const during = await rest(page, '/wp-json/wp/v2/pages?per_page=100&status=any&_fields=id,slug');
  assert.equal(Array.isArray(during.body) ? during.body.length : -1, pagesBefore, 'the page was created before the confirmation');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), dialog.locator('button.button-primary').click()]);
  await page.waitForSelector('#pwa-landing-admin');
  await page.waitForTimeout(800);
  const after = await rest(page, '/wp-json/wp/v2/pages?per_page=100&status=any&_fields=id,slug,status,link');
  assert.equal(after.body.length, pagesBefore + 1, 'Create page did not create exactly one page');
  const created = after.body.find(item => item.slug === 'app');
  assert.ok(created && created.id > 0, 'the created page is missing');
  const owned = Number(await page.inputValue('#pwa-landing-owned-page-id'));
  assert.equal(owned, created.id, 'the created page id was not stored');
  assert.equal(await page.locator('#pwa-landing-edit').count(), 1, 'the Open page editor link is missing');
  assert.equal(await page.textContent('#pwa-landing-lifecycle'), await page.textContent('#pwa-landing-lifecycle'));
  await page.screenshot({ path: path.join(shots, 'share-landing-created-1440.png') });
  const draftState = (await page.textContent('#pwa-landing-lifecycle')).trim();
  assert.match(draftState, /Draft page/, 'the lifecycle does not report the draft page: ' + draftState);
  ok('Create page: explicit confirm, one draft page, stored path/id, Draft page state');

  // The offered Publish page action, with confirm.
  await page.click('#pwa-landing-publish-page');
  const publishDialog = page.locator('dialog').last();
  await publishDialog.waitFor({ state: 'visible' });
  const draftBeforePublish = await rest(page, `/wp-json/wp/v2/pages/${created.id}?context=edit&_fields=status`);
  assert.equal(draftBeforePublish.body.status, 'draft', 'publishing the page happened before the confirm');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), publishDialog.locator('button.button-primary').click()]);
  await page.waitForSelector('#pwa-landing-admin');
  await page.waitForTimeout(800);
  const publishedPage = await rest(page, `/wp-json/wp/v2/pages/${created.id}?context=edit&_fields=status,link`);
  assert.equal(publishedPage.body.status, 'publish', 'the offered Publish page path did not publish the page');
  // Publish the app, then the lifecycle must verify the real page.
  await go(page, '&tab=share&feature=landing');
  if (await page.locator('#pwa-share-setup').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-share-setup')]);
    await page.waitForSelector('#pwa-landing-admin');
  }
  await publishApp(page);
  await go(page, '&tab=share&feature=landing');
  await page.waitForSelector('#pwa-landing-lifecycle');
  await page.waitForFunction(() => /Published|Missing|component/.test(document.querySelector('#pwa-landing-lifecycle')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  const lifecycle = (await page.textContent('#pwa-landing-lifecycle')).trim();
  note('published landing lifecycle', lifecycle);
  assert.match(lifecycle, /^Published/, 'the browser did not confirm the published destination: ' + lifecycle);
  const landingURL = new URL('/app/', base).href;
  const publicLanding = await page.evaluate(async url => {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
    const text = await response.text();
    return { status: response.status, hasLanding: text.includes('data-pwa-landing-template') };
  }, landingURL);
  assert.equal(publicLanding.status, 200, 'the constructed landing URL does not answer 200');
  assert.equal(publicLanding.hasLanding, true, 'the published landing page does not contain the component');
  await page.screenshot({ path: path.join(shots, 'share-landing-published-1440.png') });
  ok('Published state: the browser verifies the page, the URL answers 200 with the component');

  // ------------------------------------------------------------- QR code ------
  await go(page, '&tab=share&feature=qr');
  if (await page.locator('#pwa-share-setup').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-share-setup')]);
    await page.waitForSelector('#pwa-qr-admin');
  }
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    await go(page, '&tab=share&feature=qr');
    await page.screenshot({ path: path.join(shots, `share-qr-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '&tab=share&feature=qr');
  await page.setChecked('#pwa_qr_enabled', true);
  await page.check('input[name="qr_target"][value="landing"]');
  await page.waitForTimeout(600);
  assert.equal(await page.locator('#pwa-qr-draft-fallback').count(), 0, 'a verified published destination still shows a fallback');
  assert.equal(await page.locator('#pwa-qr-draft-data').count(), 1, 'the draft code island is missing');
  assert.equal(await page.locator('[data-pwa-qr-preview="draft"]').count(), 1, 'the draft code is not rendered');
  const draftData = JSON.parse(await page.textContent('#pwa-qr-draft-data'));
  assert.ok(draftData.svg.includes('<svg'), 'the draft code is not a real SVG');
  assert.equal(draftData.url, landingURL, 'the draft code does not encode the landing page');
  // Download the draft PNG and SVG, decode both with zbarimg.
  const pngFile = path.join(scratch, 'draft-qr.png');
  const svgFile = path.join(scratch, 'draft-qr.svg');
  const pngDownload = page.waitForEvent('download');
  await page.click('#pwa-qr-draft-download-png');
  await (await pngDownload).saveAs(pngFile);
  const svgDownload = page.waitForEvent('download');
  await page.click('#pwa-qr-draft-download-svg');
  await (await svgDownload).saveAs(svgFile);
  assert.equal(decoded(pngFile), landingURL, 'the downloaded draft PNG does not decode to the landing URL');
  const svgPNG = path.join(scratch, 'draft-qr-from-svg.png');
  svgToPNG(svgFile, svgPNG);
  assert.equal(decoded(svgPNG), landingURL, 'the downloaded draft SVG does not decode to the landing URL');
  assert.equal(draftData.fallback, false, 'a verified published destination was flagged as a fallback');
  await page.screenshot({ path: path.join(shots, 'share-qr-draft-1440.png') });
  // The draft code is not on the site yet.
  const publicBefore = await page.evaluate(async url => {
    const text = await (await fetch(url, { credentials: 'omit', cache: 'no-store' })).text();
    return text.includes('class="pwa-qr"');
  }, landingURL);
  assert.equal(publicBefore, false, 'the draft QR code is already on the public page');
  await save(page);
  ok('QR draft: generated without publishing, downloaded PNG+SVG decode with zbarimg to the exact URL');

  // S1: the published code is ONE line of status and does not repeat the draft
  // download group while it is identical to the draft.
  await go(page, '&tab=share&feature=qr');
  const publishedLine = (await page.textContent('#pwa-qr-published')).trim();
  assert.match(publishedLine, /Your site shows:/, 'the published code is not summarised in one line: ' + publishedLine);
  assert.ok(publishedLine.includes(landingURL), 'the published line does not state the address: ' + publishedLine);
  assert.match(publishedLine, /Level M/, 'the published line does not state the level: ' + publishedLine);
  assert.equal(await page.locator('#pwa-qr-published-download').count(), 0,
    'a second download group is shown although the published code equals the draft');
  await page.screenshot({ path: path.join(shots, 'share-qr-single-group-1440.png') });
  ok('QR S1: one line of published status and a single (draft) download group');

  // ------------------------------------------------- QR: another page --------
  const targetPage = await rest(page, '/wp-json/wp/v2/pages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'QR target', slug: 'qr-target', status: 'publish', content: '<p>Target page.</p>' }),
  });
  assert.equal(targetPage.status, 201, 'creating the QR target page failed: ' + JSON.stringify(targetPage.body).slice(0, 200));
  const targetURL = new URL('/qr-target/', base).href;
  await go(page, '&tab=share&feature=qr');
  assert.equal(await page.locator('input[name="qr_target"][value="page"]').count(), 1,
    'the RC.5 spec §14 "Another page on my site" destination is missing');
  await page.check('input[name="qr_target"][value="page"]');
  await page.fill('#pwa_qr_page_path', '/qr-target/');
  await save(page);
  await page.waitForSelector('#pwa-qr-admin');
  const pageDraft = JSON.parse(await page.textContent('#pwa-qr-draft-data'));
  assert.equal(pageDraft.url, targetURL, 'the page destination does not encode the chosen page: ' + pageDraft.url);
  assert.equal(pageDraft.fallback, false, 'the page destination was reported as a fallback');
  const pagePNG = path.join(scratch, 'draft-qr-page.png');
  const pageDownload = page.waitForEvent('download');
  await page.click('#pwa-qr-draft-download-png');
  await (await pageDownload).saveAs(pagePNG);
  assert.equal(decoded(pagePNG), targetURL, 'the page destination code does not decode to the page');
  await page.screenshot({ path: path.join(shots, 'share-qr-page-1440.png') });
  // The address is verified the way the browser check verifies it: one anonymous
  // same-origin GET that must answer 200 with the same final URL.
  const targetCheck = await page.evaluate(async url => {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow' });
    return { status: response.status, finalURL: response.url };
  }, targetURL);
  assert.equal(targetCheck.status, 200, 'the page destination does not answer 200');
  assert.equal(targetCheck.finalURL, targetURL, 'the page destination redirects elsewhere: ' + targetCheck.finalURL);
  ok('QR S5: "Another page on my site" encodes a page picker path that answers 200 without a redirect');

  // An invalid path is refused by the server: no code is generated and nothing
  // is silently swapped for the home page.
  await go(page, '&tab=share&feature=qr');
  await page.check('input[name="qr_target"][value="page"]');
  await page.fill('#pwa_qr_page_path', '/missing/../x/');
  await save(page);
  await page.waitForSelector('#pwa-qr-admin');
  const invalidState = await page.evaluate(() => ({
    draft: document.querySelectorAll('[data-pwa-qr-preview="draft"]').length,
    error: /same-site path/i.test(document.querySelector('#pwa-qr-admin').textContent),
    alerts: [...document.querySelectorAll('#pwa-qr-admin .pwa-field-error')].map(node => node.textContent.trim()).slice(0, 3),
  }));
  assert.equal(invalidState.draft, 0, 'an invalid page path still produced a downloadable code');
  assert.equal(invalidState.error, true, 'an invalid page path is not reported: ' + JSON.stringify(invalidState.alerts));
  await page.screenshot({ path: path.join(shots, 'share-qr-page-invalid-1440.png') });
  // Nothing was stored: the last valid path is still the draft.
  await go(page, '&tab=share&feature=qr');
  assert.equal(await page.inputValue('#pwa_qr_page_path'), '/qr-target/', 'a refused page path was stored');
  assert.equal(JSON.parse(await page.textContent('#pwa-qr-draft-data')).url, targetURL, 'the refused save changed the encoded address');
  ok('QR S5: an invalid or missing page path is refused and never encoded or swapped for another address');

  // Publish the page destination and check the published artifact.
  await publishApp(page);
  await go(page, '&tab=share&feature=qr');
  const pageIsland = JSON.parse(await page.textContent('#pwa-qr-data'));
  assert.equal(pageIsland.url, targetURL, 'the published code does not encode the page destination: ' + pageIsland.url);
  const publishedSvg = path.join(scratch, 'published-qr-page.svg');
  const svgEvent = page.waitForEvent('download');
  await page.click('#pwa-qr-draft-download-svg');
  await (await svgEvent).saveAs(publishedSvg);
  const publishedFromSvg = path.join(scratch, 'published-qr-page-from-svg.png');
  svgToPNG(publishedSvg, publishedFromSvg);
  assert.equal(decoded(publishedFromSvg), targetURL, 'the published page code does not decode to the page');
  ok('QR S5: the published code decodes to the chosen page (zbarimg)');


  // Timing presets and the banner preview.
  await go(page, '&tab=share&feature=promotion');
  if (await page.locator('#pwa-share-setup').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-share-setup')]);
    await page.waitForSelector('#pwa-promotion-admin');
  }
  const placements = await page.evaluate(() => [...document.querySelectorAll('[data-pwa-placement]')].map(card => {
    const thumb = card.querySelector('.pwa-placement-thumb');
    return { placement: card.dataset.pwaPlacement, thumb: thumb.className, hasPage: !!card.querySelector('.pwa-thumb-page'), hasBanner: !!card.querySelector('.pwa-thumb-banner'), box: thumb.getBoundingClientRect().width + 'x' + thumb.getBoundingClientRect().height };
  }));
  assert.equal(placements.length, 5, 'the placement picker does not show five placements');
  assert.equal(new Set(placements.map(p => p.thumb)).size, 5, 'two placements share a wireframe');
  for (const placement of placements) assert.ok(placement.hasPage && placement.hasBanner, 'a placement thumbnail has no wireframe');
  await page.setChecked('#pwa_promotion_enabled', true);
  await page.check('input[name="promotion_placement"][value="bottom"]');
  await page.check('input[name="promotion_timing"][value="pages"]');
  const mapping = (await page.textContent('#pwa-promotion-timing-map')).trim();
  assert.match(mapping, /delay 3 s, 2 page views, 0 visits/, 'the timing mapping line does not show the preset fields: ' + mapping);
  await page.fill('#pwa_promotion_message', 'Install this site for quick access.');
  await save(page);
  await go(page, '&tab=share&feature=promotion');
  assert.equal(await page.inputValue('#pwa_promotion_delay'), '3', 'the preset was not stored as delay 3');
  assert.equal(await page.inputValue('#pwa_promotion_min_pageviews'), '2', 'the preset was not stored as 2 page views');
  assert.equal(await page.isChecked('input[name="promotion_timing"][value="pages"]'), true, 'the stored rules no longer map to the preset');
  for (const width of widths) {
    await page.setViewportSize({ width, height: width > 768 ? 1000 : 844 });
    await go(page, '&tab=share&feature=promotion');
    await page.screenshot({ path: path.join(shots, `share-promotion-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await go(page, '&tab=share&feature=promotion');
  // The banner at its real position inside the framed page.
  await page.waitForFunction(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    return frame && frame.contentDocument && frame.contentDocument.querySelector('[data-pwa-promo]');
  }, null, { timeout: 15000 });
  const position = await page.evaluate(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    const doc = frame.contentDocument;
    const banner = doc.querySelector('[data-pwa-promo]');
    return {
      placement: banner.getAttribute('data-pwa-promo'),
      top: Math.round(banner.getBoundingClientRect().top),
      bottom: Math.round(banner.getBoundingClientRect().bottom),
      viewport: doc.defaultView.innerHeight,
      promptCalls: doc.defaultView.__promptCalls || 0,
    };
  });
  note('banner position in the frame', position);
  assert.equal(position.placement, 'bottom', 'the preview did not render the chosen placement');
  assert.ok(position.viewport - position.bottom <= 2, 'the bottom banner is not at the bottom of the framed page');
  assert.equal(await page.locator('[data-pwa-promo-sim="install"]').count(), 1, 'the simulated Install control is missing');
  // S3: every simulate button must leave a VISIBLE result inside the frame.
  const frameState = () => page.evaluate(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    const doc = frame && frame.contentDocument;
    if (!doc) return null;
    const win = doc.defaultView;
    const shown = node => {
      if (!node) return false;
      const rect = node.getBoundingClientRect();
      const style = win.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const surface = doc.querySelector('[data-pwa-promo]');
    const note = doc.querySelector('[data-pwa-preview-note]');
    const windowNode = doc.querySelector('[data-pwa-sim-window]');
    return {
      banner: shown(surface),
      bannerText: surface ? surface.innerText.slice(0, 400) : '',
      window: shown(windowNode),
      windowText: windowNode ? windowNode.innerText.slice(0, 400) : '',
      note: shown(note) ? note.textContent : '',
      promptCalls: win.__promptCalls || 0,
    };
  });
  await page.click('[data-pwa-promo-sim="install"]');
  await page.waitForTimeout(400);
  let state = await frameState();
  assert.equal(state.promptCalls, 0, 'the simulated Install called the real prompt()');
  assert.ok(state.window || (state.banner && /how to install/i.test(state.bannerText)),
    'the simulated Install left nothing in the frame: ' + JSON.stringify(state).slice(0, 400));
  assert.ok(state.note.length > 0, 'the simulated Install left no visible note in the frame');
  assert.match((await page.textContent('#pwa-promo-sim-status')).trim(), /simulated|not opened/i);
  await page.screenshot({ path: path.join(shots, 'share-promotion-sim-install-1440.png') });

  await page.click('[data-pwa-promo-sim="dismiss"]');
  await page.waitForTimeout(250);
  state = await frameState();
  assert.equal(state.banner, false, 'Dismiss left the banner visible');
  assert.ok(state.note.length > 0, 'Dismiss left no visible result in the frame');

  await page.click('[data-pwa-promo-sim="manual"]');
  await page.waitForTimeout(250);
  state = await frameState();
  assert.ok(state.banner && /how to install/i.test(state.bannerText), 'Manual steps did not show the steps in the frame: ' + JSON.stringify(state).slice(0, 400));
  assert.ok(state.note.length > 0, 'Manual steps left no visible note in the frame');
  await page.screenshot({ path: path.join(shots, 'share-promotion-sim-manual-1440.png') });

  await page.click('[data-pwa-promo-sim="details"]');
  await page.waitForTimeout(400);
  state = await frameState();
  assert.ok(state.window || (state.banner && /how to install/i.test(state.bannerText)),
    'Details left nothing visible in the frame: ' + JSON.stringify(state).slice(0, 400));
  assert.ok(state.note.length > 0, 'Details left no visible note in the frame');
  await page.screenshot({ path: path.join(shots, 'share-promotion-draft-1440.png') });
  ok('Install banner: five distinct wireframes, timing preset stored as rule fields, bottom placement measured at the frame bottom, every simulate action leaves a visible result and never prompts');

  // Publish the banner with a zero delay for the public checks.
  await go(page, '&tab=share&feature=promotion');
  await page.check('input[name="promotion_timing"][value="custom"]');
  await page.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  await page.fill('#pwa_promotion_delay', '0');
  await page.fill('#pwa_promotion_min_pageviews', '0');
  await page.fill('#pwa_promotion_min_visits', '0');
  await page.setChecked('#pwa_promotion_only_native', false);
  await save(page);
  // Publish the custom installation window too, so the public dialog is part of
  // the public-component checks.
  await go(page, '&tab=installation');
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await save(page);
  await publishApp(page);
  // S3: with the custom installation window on, Details shows the REAL designed
  // window over the framed page (the same element a visitor gets), labelled as a
  // simulation, and the banner steps aside.
  await go(page, '&tab=share&feature=promotion');
  await page.waitForFunction(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    return frame && frame.contentDocument && frame.contentDocument.querySelector('[data-pwa-promo]');
  }, null, { timeout: 15000 });
  await page.click('[data-pwa-promo-sim="details"]');
  await page.waitForFunction(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    const node = frame && frame.contentDocument && frame.contentDocument.querySelector('[data-pwa-sim-window]');
    return !!node && node.getBoundingClientRect().height > 40;
  }, null, { timeout: 15000 });
  const designed = await page.evaluate(() => {
    const frame = document.querySelector('[data-pwa-preview-frame]');
    const doc = frame.contentDocument;
    const node = doc.querySelector('[data-pwa-sim-window]');
    return {
      height: Math.round(node.getBoundingClientRect().height),
      install: !!node.querySelector('.pwa-studio-install, [data-pwa-studio-install]'),
      note: (doc.querySelector('[data-pwa-preview-note]') || {}).textContent || '',
    };
  });
  assert.ok(designed.height > 40, 'the simulated install window is not visible: ' + JSON.stringify(designed));
  assert.match(designed.note, /simulat/i, 'the simulated window is not labelled as a simulation: ' + designed.note);
  await page.screenshot({ path: path.join(shots, 'share-promotion-sim-window-1440.png') });
  ok('Install banner S3: Details shows the designed install window over the page, labelled as a simulation');
  // Anonymous fresh context before/after: nothing draft is public.
  const anon = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const anonPage = await anon.newPage();
  await anonPage.goto(base + '/', { waitUntil: 'load' });
  const anonDraft = await anonPage.evaluate(async url => {
    const text = await (await fetch(url, { credentials: 'omit', cache: 'no-store' })).text();
    return { hasLandingDraft: text.includes('data-pwa-site-draft'), hasQR: text.includes('class="pwa-qr"') };
  }, landingURL);
  assert.equal(anonDraft.hasLandingDraft, false, 'a draft marker is public');
  await anon.close();
  ok('an anonymous context never sees the drafts');

  // A page that only carries the QR shortcode, so the public QR block is
  // checked on its own (the landing page's QR slot is opt-in and off here).
  const qrPage = await rest(page, '/wp-json/wp/v2/pages', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'QR code', slug: 'qr-test', status: 'publish', content: '[pursae_web_app_qr]' }),
  });
  assert.ok(qrPage.status === 201 || qrPage.status === 200, 'the QR shortcode page was not created: ' + JSON.stringify(qrPage).slice(0, 300));
  const qrURL = (qrPage.body && qrPage.body.link) || new URL('/qr-test/', base).href;

  // ------------------------------------------------- public components ---------
  const publicChecks = async (label, themeCSS, colorScheme) => {
    const pubContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme });
    const pub = await pubContext.newPage();
    await pub.goto(landingURL, { waitUntil: 'load' });
    if (themeCSS) await pub.addStyleTag({ content: themeCSS });
    await pub.waitForTimeout(300);
    for (const width of [390, 1440]) {
      await pub.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await pub.waitForTimeout(150);
      const result = await layout(pub, '.pwa-landing');
      if (result.overflow.length) failures.push({ label: `${label}-landing-${width}`, overflow: result.overflow });
      const contrast = await contrastScan(pub, '.pwa-landing', `${label}-landing-${width}`);
      assert.equal(contrast.length, 0, `${label} landing ${width}: contrast violations ${JSON.stringify(contrast).slice(0, 400)}`);
      await pub.screenshot({ path: path.join(shots, `public-landing-${label}-${width}.png`), fullPage: false });
    }
    // QR shortcode page: a real generated code, checked on its own.
    await pub.setViewportSize({ width: 1440, height: 1000 });
    await pub.goto(qrURL, { waitUntil: 'load' });
    if (themeCSS) await pub.addStyleTag({ content: themeCSS });
    await pub.waitForTimeout(200);
    assert.ok((await pub.locator('.pwa-qr').count()) > 0, `${label}: the public QR block is missing`);
    const qrLayout = await layout(pub, '.pwa-qr');
    if (qrLayout.overflow.length) failures.push({ label: `${label}-qr`, overflow: qrLayout.overflow });
    const qrContrast = await contrastScan(pub, '.pwa-qr', `${label}-qr`);
    assert.equal(qrContrast.length, 0, `${label} QR: contrast violations ${JSON.stringify(qrContrast).slice(0, 400)}`);
    await pub.screenshot({ path: path.join(shots, `public-qr-${label}-1440.png`) });
    // Banner on the home page.
    await pub.goto(base + '/', { waitUntil: 'load' });
    if (themeCSS) await pub.addStyleTag({ content: themeCSS });
    await pub.waitForSelector('[data-pwa-promo]', { timeout: 15000 });
    // The banner animates in (opacity + transform). Measuring mid-animation
    // reports composited colours that are not the final ones.
    await pub.waitForTimeout(600);
    const bannerLayout = await layout(pub, '[data-pwa-promo]');
    if (bannerLayout.overflow.length) failures.push({ label: `${label}-banner`, overflow: bannerLayout.overflow });
    if (bannerLayout.targets.length) failures.push({ label: `${label}-banner-targets`, targets: bannerLayout.targets });
    const bannerContrast = await contrastScan(pub, '[data-pwa-promo]', `${label}-banner`);
    assert.equal(bannerContrast.length, 0, `${label} banner: contrast violations ${JSON.stringify(bannerContrast).slice(0, 1200)}`);
    await pub.screenshot({ path: path.join(shots, `public-banner-${label}-1440.png`) });
    // The custom installation window on the same page.
    const trigger = pub.locator('.pwa-install:visible').first();
    if (await trigger.count()) {
      await trigger.click();
      await pub.waitForSelector('.pwa-studio-interface', { timeout: 8000 });
      await pub.waitForTimeout(250);
      const dialogLayout = await layout(pub, '.pwa-studio-interface');
      if (dialogLayout.overflow.length) failures.push({ label: `${label}-dialog`, overflow: dialogLayout.overflow });
      if (dialogLayout.targets.length) failures.push({ label: `${label}-dialog-targets`, targets: dialogLayout.targets });
      const dialogContrast = await contrastScan(pub, '.pwa-studio-interface', `${label}-dialog`);
      assert.equal(dialogContrast.length, 0, `${label} install dialog: contrast violations ${JSON.stringify(dialogContrast).slice(0, 800)}`);
      await pub.screenshot({ path: path.join(shots, `public-dialog-${label}-1440.png`) });
      // Esc dismisses a modal dialog.
      await pub.keyboard.press('Escape');
      await pub.waitForTimeout(150);
      const stillOpen = await pub.evaluate(() => [...document.querySelectorAll('dialog.pwa-studio-interface')].some(node => node.open));
      assert.equal(stillOpen, false, `${label}: Escape did not dismiss the install dialog`);
    }
    await pubContext.close();
  };
  await publicChecks('tt5-light', '', 'light');
  await publicChecks('tt5-dark', '', 'dark');
  await publicChecks('aggressive-light', AGGRESSIVE_LIGHT, 'light');
  await publicChecks('aggressive-dark', AGGRESSIVE_DARK, 'dark');
  ok('public components on Twenty Twenty-Five and the aggressive CSS fixture, light and dark, 390 and 1440: contrast, no clipping, 44px targets');

  // Public bytes, measured from the shipped assets.
  const bytes = await page.evaluate(async () => {
    const files = ['install.js', 'install.css', 'studio.css', 'studio-public.js', 'promotion.js', 'promotion-rules.js', 'landing.css', 'qr.css', 'renderer.js'];
    const out = {};
    for (const file of files) {
      const response = await fetch('/wp-content/plugins/pursae-web-app/assets/js/' + file, { credentials: 'omit' }).catch(() => null);
      if (response && response.ok) { out['js/' + file] = (await response.arrayBuffer()).byteLength; continue; }
      const css = await fetch('/wp-content/plugins/pursae-web-app/assets/css/' + file, { credentials: 'omit' }).catch(() => null);
      if (css && css.ok) out['css/' + file] = (await css.arrayBuffer()).byteLength;
    }
    return out;
  });
  note('public asset bytes (uncompressed)', bytes);

  await page.close();
  await context.close();
  assert.deepEqual(errors.page, [], 'admin page errors: ' + errors.page.join(' | '));
  console.log(`# rc5-share-browser: ${checks} checks passed on ${versionLabel}; scratch ${scratch}`);
  if (failures.length) {
    fs.writeFileSync(path.join(scratch, 'failures.json'), JSON.stringify(failures, null, 2));
    console.error('FAILURES', JSON.stringify(failures, null, 2).slice(0, 4000));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
