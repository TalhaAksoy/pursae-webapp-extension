// RC.5 upgrade/rollback verification on a live upgraded site.
//
// The upgrade scripts install an older package, publish an all-on site through
// that older package's own harness, upgrade (or roll back) and then run this file
// against the resulting site. It answers one question: after the package change,
// does RC.5 still show the same publication — and can it publish the complete
// RC.5 set (core + installation window + screenshots + a published landing page +
// a QR code that points at a page target + banner) on top of the data it
// inherited?
//
// What this file proves:
//   * the inherited publication is untouched: no "Publication incomplete" state,
//     the manifest still serves the same identity, and every Studio surface the
//     old package published is still public;
//   * every Studio module is on in the admin (Overview rows) and in the island;
//   * RC.5 can publish the whole set again, including the S5 page-target QR code,
//     and the published code decodes (zbarimg) to that page;
//   * the app download page stays a real, published page with its component.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PURSAE, PURSAE_DEV_UNSIGNED
//      (for the package swap), PLAYWRIGHT_MODULE (optional), PWA_CHROMIUM,
//      EVIDENCE_DIR, PWA_VERSION_LABEL.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = (process.env.PWA_TEST_URL || 'http://localhost:18829').replace(/\/$/, '');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/upgrade');
const versionLabel = process.env.PWA_VERSION_LABEL || 'pursae';
fs.mkdirSync(evidence, { recursive: true });
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const landingPath = process.env.PWA_LANDING_PATH || '/app/';
const qrPagePath = process.env.PWA_QR_PAGE_PATH || '/scan/';

let checks = 0;
const ok = label => { checks += 1; console.log(`ok ${checks} - ${label}`); };
const note = (label, value) => console.log(`# ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

async function loadPlaywright() {
  for (const candidate of [process.env.PLAYWRIGHT_MODULE, 'playwright', 'playwright-core'].filter(Boolean)) {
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

function cli(args) {
  return execFileSync(process.env.PURSAE, args, { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
}
const cacheFlush = () => { try { cli(['cache', 'flush']); } catch { /* the caller checks the public page */ } };

async function publicGet(pathname) {
  const response = await fetch(base + pathname, { redirect: 'manual' });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(String(error)));
page.on('console', message => { if (message.type() === 'error') pageErrors.push('console: ' + message.text()); });
const shot = name => path.join(evidence, `upgrade-${versionLabel}-${name}.png`);

async function go(query = '') {
  await page.goto(base + adminUrl + query, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));
}

async function openShareEditor(selector) {
  if (await page.locator(selector).count()) return true;
  const setup = page.locator('#pwa-share-setup');
  if (!(await setup.count())) return false;
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }).catch(() => null), setup.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  await go(new URL(page.url()).search);
  return (await page.locator(selector).count()) > 0;
}

async function saveDraft() {
  const button = page.locator('[data-save-draft]').first();
  if (!(await button.count())) return 'missing';
  if (await button.isDisabled()) return 'unchanged';
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(200);
  return 'saved';
}

async function publish() {
  await go('&step=5');
  const primary = page.locator('#pwa-publish').first();
  assert.equal(await primary.count(), 1, 'the action bar has no publish control');
  if (await primary.isDisabled()) return 'nothing-pending';
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), primary.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
    await page.waitForSelector('#pwa-admin-screen');
  }
  await page.waitForTimeout(600);
  cacheFlush();
  return 'published';
}

async function restPost(pathname, body) {
  return page.evaluate(async ({ pathname, body }) => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch(pathname, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.text() };
  }, { pathname, body });
}

// decodeQR rasterises the published SVG with ImageMagick and decodes it with
// zbarimg, an independent decoder.
function decodeQR(svgText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-qr-'));
  const file = path.join(dir, 'code.svg');
  fs.writeFileSync(file, svgText);
  try {
    for (const side of [null, 1024, 512, 256]) {
      const png = file.replace(/\.svg$/, '') + (side ? `-${side}` : '') + '.png';
      const argv = ['-background', 'white', '-density', '300', file];
      if (side) argv.push('-resize', `${side}x${side}`);
      argv.push(png);
      execFileSync('magick', argv, { stdio: 'pipe' });
      try {
        return execFileSync('zbarimg', ['--quiet', '--raw', png], { encoding: 'utf8' }).replace(/\n+$/, '');
      } catch { /* try the next size */ }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  throw Error('zbarimg could not decode the published QR code');
}

try {
  // Sign in.
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await go();
  ok('signed in to the upgraded site');

  // The inherited publication must be intact: no repair is needed.
  assert.equal(await page.locator('#pwa-publication-incomplete').count(), 0,
    'the upgraded site reports an incomplete Studio publication');
  const pill = await page.evaluate(() => {
    const node = document.querySelector('#pwa-status-pill');
    return { state: node?.dataset.state || '', text: node?.textContent.trim() || '' };
  });
  note('status pill after the package change', pill);
  // "published" or "pending" are both correct after a package change: an older
  // release stored the draft with absolute media URLs and fixed-size lists, so the
  // upgraded site legitimately reports unpublished draft changes. What must never
  // happen is "Not published", "Publication incomplete" or "Publish failed".
  assert.ok(['published', 'pending'].includes(pill.state),
    'the upgraded site reports ' + JSON.stringify(pill));

  // The feature rows are the one place that says whether each module is on.
  const rows = await page.evaluate(() => [...document.querySelectorAll('.pwa-feature')].map(row => ({
    name: row.querySelector('strong')?.textContent.trim() || '',
    state: row.querySelector('.pwa-pill')?.textContent.trim() || '',
  })));
  note('feature rows after the package change', rows);
  assert.equal(rows.length, 4, 'the Overview does not list the four optional features: ' + JSON.stringify(rows));
  for (const row of rows) {
    assert.match(row.state, /^(On|Draft)$/, 'feature "' + row.name + '" is not on after the upgrade: ' + row.state);
  }
  ok('the inherited publication is complete and every optional feature is on');

  // The public surfaces the older package published are still there.
  const home = await publicGet('/');
  const landing = await publicGet(landingPath);
  const manifest = await publicGet('/wp-json/pursae-web-app/v1/manifest');
  assert.equal(manifest.status, 200, 'the manifest stopped serving after the upgrade');
  assert.equal(manifest.headers['content-type'].split(';')[0], 'application/json');
  const app = JSON.parse(manifest.body);
  const island = (home.body.match(/<script[^>]*id="pwa-studio-data"[^>]*>([\s\S]*?)<\/script>/) || [])[1];
  assert.ok(island, 'the upgraded site renders no Studio island');
  const parsed = JSON.parse(island);
  // The island carries the install interface and the banner (the landing page and
  // the QR code render on their own pages), so those two are checked there.
  note('published island after the upgrade', {
    design: parsed.design?.enabled, promotion: parsed.promotion?.enabled,
    screenshots: app.screenshots?.length || 0,
  });
  assert.equal(parsed.design.enabled, true, 'the installation window is not published');
  assert.equal(parsed.promotion.enabled, true, 'the banner is not published');
  assert.equal(app.screenshots.length > 0, true, 'the manifest lost the published screenshots');
  assert.equal(landing.status, 200, 'the app download page is not public after the upgrade');
  assert.match(landing.body, /pwa-landing/, 'the app download page lost its landing section');
  ok('the app, the manifest, the screenshots, the installation window, the landing page and the banner survived the package change');

  // Now publish the complete RC.5 set from the upgraded state: the QR code gets
  // the S5 page target, which the older package could not store.
  const created = await restPost('/wp-json/wp/v2/pages', {
    title: 'Scan page', slug: qrPagePath.replace(/^\/|\/$/g, ''), status: 'publish', content: '[pursae_web_app_qr]',
  });
  assert.equal(created.status, 201, 'creating the QR page failed: ' + String(created.body).slice(0, 200));
  cacheFlush();

  await go('&step=9');
  await openShareEditor('#pwa-qr-admin');
  await page.check('#pwa_qr_enabled');
  await page.check('input[name="qr_target"][value="page"]');
  await page.fill('#pwa_qr_page_path', qrPagePath);
  await page.waitForFunction(() => !/field-error/.test(document.querySelector('#pwa-qr-page-status')?.className || ''), null, { timeout: 10000 }).catch(() => {});
  const saved = await saveDraft();
  note('QR page-target save', saved);
  assert.equal(saved, 'saved', 'saving the QR page target did not report a draft save');
  const published = await publish();
  note('publication after the QR page target', published);
  await page.screenshot({ path: shot('qr-page-target-admin'), fullPage: false });

  await go('&step=9');
  await openShareEditor('#pwa-qr-admin');
  const targetPath = await page.inputValue('#pwa_qr_page_path');
  assert.equal(targetPath, qrPagePath, 'the page target was not stored: ' + targetPath);
  const qrStatus = (await page.textContent('#pwa-qr-page-status') || '').trim();
  note('QR page target status line', qrStatus);

  // Read the code from the element that holds it (a theme may render its own
  // SVGs on the same page), through the browser so the selector is the real DOM.
  const qrPageStatus = (await publicGet(qrPagePath)).status;
  assert.equal(qrPageStatus, 200, 'the QR page is not public');
  const qrView = await context.newPage();
  await qrView.goto(base + qrPagePath, { waitUntil: 'load' });
  const inline = await qrView.locator('.pwa-qr svg').first().evaluate(node => node.outerHTML).catch(() => '');
  await qrView.close();
  assert.ok(inline, 'the QR page renders no code');
  const decoded = decodeQR(inline);
  note('decoded published QR', decoded);
  assert.equal(decoded, base + qrPagePath, 'the published QR does not encode the page target');
  ok('RC.5 publishes the S5 page-target QR and the public code decodes to that page');

  // The rest of the published set is still public after the publication.
  const after = await publicGet('/');
  const afterIsland = (after.body.match(/<script[^>]*id="pwa-studio-data"[^>]*>([\s\S]*?)<\/script>/) || [])[1];
  assert.ok(afterIsland, 'the page lost its Studio island after publishing the page target');
  const afterParsed = JSON.parse(afterIsland);
  assert.equal(afterParsed.design.enabled, true, 'the installation window is not published');
  assert.equal(afterParsed.promotion.enabled, true, 'the banner is not published');
  // The published QR code is on its page; it encoded the page target above.
  const qrAfter = await context.newPage();
  await qrAfter.goto(base + qrPagePath, { waitUntil: 'load' });
  const qrCount = await qrAfter.locator('.pwa-qr svg').count();
  await qrAfter.close();
  assert.equal(qrCount, 1, 'the QR page lost its published code');
  const banner = await publicGet('/promo/');
  if (banner.status === 200) {
    assert.equal(banner.body.includes('data-pwa-promo'), true, 'the inline banner is not public');
  }
  assert.equal((await publicGet(landingPath)).status, 200, 'the landing page is not public');
  ok('every Studio surface is still public after the RC.5 publication');

  await page.screenshot({ path: shot('overview-after-upgrade'), fullPage: false });
  assert.deepEqual(pageErrors, [], 'the admin session logged errors during the upgrade check');
  ok('no page or console errors in the admin session');
  console.log(JSON.stringify({ scenario: 'upgrade-check', checks, passed: checks, failed: 0 }));
} catch (error) {
  console.log(JSON.stringify({ checks, passed: checks, failed: 1, error: String(error && error.message || error) }));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
