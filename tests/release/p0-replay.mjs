// RC.5 §18 A/B — live replay of the P0 publication-consistency fixes on a real
// disposable Pursae fixture (0.6.6 and 0.6.9), through the admin UI and the CLI
// option writes only. Nothing here fakes a server state the fixture could not
// reach: the half-written publications are produced by writing the stored option
// bytes, exactly like a failed second write or a partial withdrawal does.
//
// What this file proves:
//   (a) publish with every Studio module on, then store a core_rev that does not
//       belong to the published Web App: the admin says "Publication incomplete
//       — Retry", the public site renders no Studio surface, clicking Retry
//       restores every surface, and nothing announces a state it does not have;
//   (b) a withdrawal whose Studio write did not happen (core withdrawn, Studio
//       live copy left behind): no public Studio surface, the admin offers the
//       cleanup retry, and that retry clears the orphaned Studio live copy;
//   (c) the same suppression while Pursae's page cache already holds the public
//       page: the cached HTML is stale until the page cache is purged, so this
//       run measures the in-page "Purge page cache" control and records whether
//       it really purges (and, if not, what the observed answer was).
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PURSAE (CLI),
//      PLAYWRIGHT_MODULE (optional), PWA_CHROMIUM, EVIDENCE_DIR, PWA_VERSION_LABEL.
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
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/p0-replay');
const versionLabel = process.env.PWA_VERSION_LABEL || 'pursae';
fs.mkdirSync(evidence, { recursive: true });
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const coreOption = 'wasm:pursae-web-app:plugin_pursae_web_app_state';
const studioOption = 'wasm:pursae-web-app:plugin_pursae_web_app_studio';
const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const landingPath = '/app/';
const qrPath = '/qr/';
const promoPath = '/promo/';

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

// ------------------------------------------------------------------- CLI ----
function cli(args, { allowFail = false } = {}) {
  const bin = process.env.PURSAE;
  assert.ok(bin, 'PURSAE must point to the fixture CLI');
  try {
    return execFileSync(bin, args, { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (allowFail) return String(error.stdout || '') + String(error.stderr || '');
    throw error;
  }
}
const cacheFlush = () => { try { cli(['cache', 'flush']); } catch { /* reported by the caller */ } };
const optionRaw = key => cli(['option', 'get', key]).trim();
const studio = () => JSON.parse(optionRaw(studioOption));
const core = () => JSON.parse(optionRaw(coreOption));
const writeStudio = value => cli(['option', 'update', studioOption, JSON.stringify(value)]);
const writeCore = value => cli(['option', 'update', coreOption, JSON.stringify(value)]);

async function publicGet(pathname, { cache = 'no-store' } = {}) {
  const response = await fetch(base + pathname, { headers: { 'cache-control': cache === 'reload' ? 'no-cache' : '' }, redirect: 'manual' });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}

// One sentence about what a page exposes publicly. Every Studio surface the
// plugin can render is named, so "nothing is public" is a measurement.
const surfaces = async pathname => {
  const page = await publicGet(pathname);
  return {
    status: page.status,
    cache: page.headers['x-wpgo-cache'] || 'none',
    island: page.body.includes('id="pwa-studio-data"'),
    landing: page.body.includes('class="pwa-landing'),
    qr: page.body.includes('class="pwa-qr"'),
    banner: page.body.includes('data-pwa-promo'),
    landingCss: page.body.includes('css/landing.css'),
    qrCss: page.body.includes('css/qr.css'),
  };
};
const anyStudioSurface = state => state.island || state.landing || state.qr || state.banner || state.landingCss || state.qrCss;

// ---------------------------------------------------------- admin driver ----
async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function adminStep(page, step) {
  await page.goto(base + adminUrl + '&step=' + step, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(250);
  await openDetails(page);
}

async function openDetails(page) {
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));
}

async function ensureShareEditor(page, selector) {
  if (await page.locator(selector).count()) return true;
  const setup = page.locator('#pwa-share-setup');
  if (!(await setup.count())) return false;
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load', timeout: 20000 }).catch(() => null),
    setup.click(),
  ]);
  await page.waitForSelector('#pwa-admin-screen');
  await openDetails(page);
  return (await page.locator(selector).count()) > 0;
}

async function saveDraft(page) {
  const button = page.locator('[data-save-draft]').first();
  assert.equal(await button.count(), 1, 'the action bar has no Save draft control');
  if (await button.isDisabled()) return 'unchanged';
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(200);
  const notices = (await page.locator('.pwa-alert, .notice, [role="status"]').allTextContents()).join(' | ');
  assert.match(notices, /saved|Saved/i, 'save produced no confirmation: ' + notices);
  return 'saved';
}

async function publish(page, { flush = true } = {}) {
  // ?step=5 opens the Overview's publication panel, whose action bar carries the
  // publish control before the first publication too.
  await adminStep(page, 5);
  const button = page.locator('#pwa-publish').first();
  assert.equal(await button.count(), 1, 'the action bar has no publish control');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector('#pwa-admin-screen');
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
    await page.waitForSelector('#pwa-admin-screen');
  }
  await page.waitForTimeout(600);
  const notices = (await page.locator('.pwa-alert').allTextContents()).join(' | ');
  assert.match(notices, /Your app is published|Already published/i, 'publish produced no confirmation: ' + notices);
  if (flush) cacheFlush();
  return notices;
}

// ------------------------------------------------------ configuration -------
async function configureEverything(page) {
  // Core app + icons.
  await adminStep(page, 1);
  await page.fill('#pwa_name', 'P0 App');
  await page.fill('#pwa_short_name', 'P0');
  await page.fill('#pwa_description', 'Publication consistency replay.');
  await saveDraft(page);

  await adminStep(page, 2);
  await page.click('#pwa-generate-icon');
  await page.waitForSelector('.pwa-library[open]', { state: 'visible' });
  await page.setInputFiles('#pwa-icon-source', path.join(process.env.PWA_TEST_IMAGES, 'icon512.png'));
  await page.waitForFunction(() => /Three icons created/.test(document.querySelector('#pwa-icon-status')?.textContent || ''), null, { timeout: 60000 });
  if (await page.locator('.pwa-library-close').count()) await page.click('.pwa-library-close');
  await saveDraft(page);

  // Installation: custom window.
  await adminStep(page, 6);
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await page.check('input[name="design_template"][value="minimal"]');
  await saveDraft(page);

  // Landing page: enable, address, and create the page through the confirmed
  // core REST action.
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await page.check('#pwa_landing_enabled');
  await page.fill('#pwa_landing_path', landingPath);
  await page.fill('#pwa-landing-slug', 'app');
  await saveDraft(page);
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await page.click('#pwa-landing-create');
  const dialog = page.locator('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), dialog.locator('button.button-primary').click()]);
  await page.waitForSelector('#pwa-landing-admin');
  await page.waitForTimeout(500);
  const pageId = Number(await page.inputValue('#pwa-landing-owned-page-id'));
  assert.ok(pageId > 0, 'the landing page was not created');
  await publishPageThroughRest(page, pageId);

  // QR code: the page target (S5) on the landing address.
  await adminStep(page, 9);
  await ensureShareEditor(page, '#pwa-qr-admin');
  await page.check('#pwa_qr_enabled');
  await page.check('input[name="qr_target"][value="landing"]');
  await saveDraft(page);

  // Banner.
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await page.check('#pwa_promotion_enabled');
  await page.check('input[name="promotion_placement"][value="inline"]');
  await page.fill('#pwa_promotion_message', 'Install this site as an app');
  await saveDraft(page);

  // Pages that carry the QR and banner shortcodes.
  await createPage(page, 'qr', '[pursae_web_app_qr]', 'QR shortcode');
  await createPage(page, 'promo', '[pursae_web_app_banner]', 'Banner shortcode');
}

async function restPost(page, pathname, body) {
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

async function publishPageThroughRest(page, id) {
  const result = await restPost(page, '/wp-json/wp/v2/pages/' + id, { status: 'publish' });
  assert.equal(result.status, 200, 'publishing the created page failed: ' + result.body.slice(0, 200));
  cacheFlush();
}

async function createPage(page, slug, content, title) {
  const result = await restPost(page, '/wp-json/wp/v2/pages', { title, slug, status: 'publish', content });
  assert.equal(result.status, 201, 'creating the ' + slug + ' page failed: ' + result.body.slice(0, 200));
  cacheFlush();
  return JSON.parse(result.body).id;
}

// --------------------------------------------------------------- run --------
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const admin = await adminContext.newPage();
const adminErrors = [];
// Fault injections this run performs on purpose: the blocked automatic purge
// answers 500, and the browser logs the failed request. That is the expected
// result of the injection, not a defect.
const allowedConsoleErrors = [/Failed to load resource.*500/];
admin.on('pageerror', error => adminErrors.push(String(error)));
admin.on('console', message => {
  if (message.type() !== 'error') return;
  const text = 'console: ' + message.text();
  if (allowedConsoleErrors.some(pattern => pattern.test(text))) return;
  adminErrors.push(text);
});
const shot = name => path.join(evidence, `p0-${versionLabel}-${name}.png`);

try {
  await signIn(admin);
  ok('admin signed in on the disposable fixture');

  // ---------------------------------------------- (a) stale binding -------
  await configureEverything(admin);
  ok('every Studio module configured through the UI (installation window, landing page created and published, QR, banner)');
  await publish(admin);
  const published = {
    home: await surfaces('/'),
    landing: await surfaces(landingPath),
    qr: await surfaces(qrPath),
    banner: await surfaces(promoPath),
  };
  note('published surfaces', published);
  assert.equal(published.home.island, true, 'the published page carries no Studio island');
  assert.equal(published.landing.landing, true, 'the landing page does not render');
  assert.equal(published.qr.qr, true, 'the QR page does not render the code');
  assert.equal(published.banner.banner, true, 'the banner page does not render the banner');
  const before = studio();
  assert.ok(before.core_rev, 'the publication recorded no core binding');
  ok('one publish with every module on made all four surfaces public and recorded a core binding');

  // A binding that belongs to no publication: exactly what a failed Studio write
  // (or an old copy restored from a backup) leaves behind.
  const stale = studio();
  stale.core_rev = 'de'.repeat(32);
  writeStudio(stale);
  assert.equal(studio().core_rev, stale.core_rev, 'the CLI did not store the stale binding');

  await adminStep(admin, 0);
  const pill = await admin.evaluate(() => {
    const node = document.querySelector('#pwa-status-pill');
    return { state: node?.dataset.state || '', text: node?.textContent.trim() || '' };
  });
  const alert = await admin.evaluate(() => document.querySelector('#pwa-publication-incomplete')?.textContent.trim() || '');
  const retry = await admin.evaluate(() => document.querySelector('#pwa-publication-incomplete button[name="pwa_action"][value="retry_studio"]')?.textContent.trim() || '');
  note('admin state with a stale binding', { pill, alert: alert.slice(0, 160), retry });
  assert.equal(pill.state, 'incomplete', 'the action bar does not report an incomplete publication: ' + JSON.stringify(pill));
  assert.match(pill.text, /Publication incomplete — Retry/);
  assert.ok(alert.length > 0, 'the Overview does not explain the incomplete publication');
  assert.ok(retry.length > 0, 'the Overview offers no retry control');
  await admin.screenshot({ path: shot('stale-binding-admin'), fullPage: false });

  const hidden = {
    home: await surfaces('/'),
    landing: await surfaces(landingPath),
    qr: await surfaces(qrPath),
    banner: await surfaces(promoPath),
  };
  note('public surfaces with a stale binding', hidden);
  for (const [name, state] of Object.entries(hidden)) {
    assert.equal(anyStudioSurface(state), false, name + ': a Studio surface rendered from a foreign publication: ' + JSON.stringify(state));
  }
  ok('a binding that belongs to no publication hides every public Studio surface');

  // Retry publication: the idempotent repair.
  await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), admin.click('#pwa-publication-incomplete button[value="retry_studio"]')]);
  await admin.waitForSelector('#pwa-admin-screen');
  await admin.waitForTimeout(400);
  const retried = (await admin.locator('.pwa-alert, .notice').allTextContents()).join(' | ');
  assert.match(retried, /Studio publication completed/i, 'the retry produced no confirmation: ' + retried);
  const afterRetry = studio();
  assert.notEqual(afterRetry.core_rev, stale.core_rev, 'the retry did not rewrite the binding');
  await admin.screenshot({ path: shot('stale-binding-retried'), fullPage: false });
  const restored = {
    home: await surfaces('/'),
    landing: await surfaces(landingPath),
    qr: await surfaces(qrPath),
    banner: await surfaces(promoPath),
  };
  note('public surfaces after the retry', restored);
  assert.deepEqual(restored, published, 'the retry did not restore exactly the surfaces that were published');
  ok('clicking Retry completes the Studio write and every surface comes back');

  // ------------------------------------------- (b) failed withdrawal ------
  // A withdrawal whose second write did not happen: the core publication is
  // gone, the Studio live copy is still stored.
  const coreState = core();
  assert.ok(coreState.live, 'the core publication is missing before the withdrawal');
  coreState.live = null;
  writeCore(coreState);
  cacheFlush();
  assert.ok(studio().live, 'the orphaned Studio live copy was already cleared');

  await adminStep(admin, 0);
  const withdrawPill = await admin.evaluate(() => {
    const node = document.querySelector('#pwa-status-pill');
    return { state: node?.dataset.state || '', text: node?.textContent.trim() || '' };
  });
  const cleanup = await admin.evaluate(() => document.querySelector('#pwa-publication-incomplete button[name="pwa_action"][value="retry_studio"]')?.textContent.trim() || '');
  note('admin state after a partial withdrawal', { withdrawPill, cleanup });
  assert.equal(withdrawPill.state, 'incomplete', 'the action bar does not report the leftover Studio publication');
  assert.ok(cleanup.length > 0, 'the admin offers no cleanup retry');
  await admin.screenshot({ path: shot('failed-unpublish-admin'), fullPage: false });

  const withdrawn = {
    home: await surfaces('/'),
    landing: await surfaces(landingPath),
    qr: await surfaces(qrPath),
    banner: await surfaces(promoPath),
  };
  note('public surfaces after the partial withdrawal', withdrawn);
  for (const [name, state] of Object.entries(withdrawn)) {
    assert.equal(anyStudioSurface(state), false, name + ': a Studio surface survived the withdrawal: ' + JSON.stringify(state));
  }
  const manifest = await publicGet('/wp-json/pursae-web-app/v1/manifest');
  assert.equal(manifest.status, 404, 'the manifest endpoint still serves a withdrawn app: ' + manifest.status);
  ok('a withdrawal that left the Studio live copy behind publishes no Studio surface and no manifest');

  await Promise.all([admin.waitForNavigation({ waitUntil: 'load' }), admin.click('#pwa-publication-incomplete button[value="retry_studio"]')]);
  await admin.waitForSelector('#pwa-admin-screen');
  await admin.waitForTimeout(400);
  const cleared = studio();
  note('Studio option after the cleanup retry', { live: cleared.live, core_rev: cleared.core_rev });
  // `live: null` is stored as an absent key (omitempty), so both spell the same
  // thing: no Studio live copy.
  assert.ok(!cleared.live, 'the cleanup retry did not clear the orphaned Studio live copy');
  assert.equal(cleared.core_rev || '', '', 'the cleanup retry left a binding behind');
  assert.equal((await admin.locator('#pwa-publication-incomplete').count()), 0, 'the incomplete notice is still shown after the cleanup');
  await admin.screenshot({ path: shot('failed-unpublish-cleaned'), fullPage: false });
  ok('the cleanup retry clears the orphaned Studio live copy and the notice disappears');

  // ------------------------------- (c) with the page cache warm ----------
  // A cached public page is the one place where a *correct* suppression is still
  // wrong for a visitor: the page cache holds the HTML the plugin rendered
  // before, so the withdrawal only reaches visitors after a purge. This run
  // measures that, and then measures the in-page "Purge page cache" control.
  //
  // The stale cache is produced the way it really happens: the option writes are
  // fine (the plugin always writes through the host, which also purges), but the
  // automatic purge the admin issues after a publication can fail (a missing
  // route, a blocked request, a proxy in front of it). The fault is injected on
  // exactly that request, never on the write.
  await adminStep(admin, 5);
  await publish(admin);
  cli(['option', 'update', 'wpgo_cache_enabled', '1']);
  cacheFlush();
  const warmMiss = await publicGet('/');
  const warmHit = await publicGet('/');
  note('page cache state', { first: warmMiss.headers['x-wpgo-cache'], second: warmHit.headers['x-wpgo-cache'] });
  assert.match(String(warmHit.headers['x-wpgo-cache'] || ''), /hit/i, 'the page cache did not serve a hit: ' + warmHit.headers['x-wpgo-cache']);
  assert.equal(warmHit.body.includes('id="pwa-studio-data"'), true, 'the warmed page carries no Studio island');
  ok('Pursae Cache is on and the published page is warmed with its Studio island');

  const purgeRoute = '**/wp-json/pursae/v1/cache/purge';
  const purgeCalls = [];
  await admin.route(purgeRoute, route => {
    purgeCalls.push(route.request().url());
    return route.fulfill({ status: 500, body: '{"code":"purge_blocked"}' });
  });
  await adminStep(admin, 0);
  await admin.evaluate(() => { const details = document.querySelector('#publish'); if (details) details.open = true; });
  // The withdrawal is a confirmed action: assets/js/admin-experience.js turns the
  // submit into an in-page dialog whose confirm button submits the same form with
  // pwa_action=unpublish_confirm. Drive the dialog like a site owner does.
  assert.equal(await admin.locator('[data-unpublish]').count(), 1, 'the Overview offers no Unpublish control');
  await admin.click('[data-unpublish]');
  const unpublishDialog = admin.locator('dialog[open]');
  await unpublishDialog.waitFor({ state: 'visible', timeout: 10000 });
  await Promise.all([
    admin.waitForNavigation({ waitUntil: 'load' }),
    unpublishDialog.locator('.button-primary').click(),
  ]);
  await admin.waitForSelector('#pwa-admin-screen');
  await admin.waitForSelector('#pwa-admin-screen');
  await admin.waitForTimeout(800);
  const purgeNote = (await admin.textContent('#pwa-cache-purge-status').catch(() => '')).trim();
  note('automatic purge after the withdrawal', { calls: purgeCalls.length, note: purgeNote });
  assert.equal(purgeCalls.length > 0, true, 'the admin never requested the automatic purge');
  assert.match(purgeNote, /could not be purged|not be purged/i, 'the blocked purge was not reported: ' + purgeNote);
  await admin.screenshot({ path: shot('withdrawal-purge-blocked'), fullPage: false });

  const cachedWithdrawn = await publicGet('/');
  note('cached page after the withdrawal', { state: cachedWithdrawn.headers['x-wpgo-cache'], island: cachedWithdrawn.body.includes('id="pwa-studio-data"') });
  assert.match(String(cachedWithdrawn.headers['x-wpgo-cache'] || ''), /hit/i, 'the page was not served from the cache');
  assert.equal(cachedWithdrawn.body.includes('id="pwa-studio-data"'), true,
    'the cached page already dropped the island, so this run cannot measure the purge');
  ok('a cached page keeps advertising the withdrawn app until the page cache is purged (measured, not assumed)');

  // The in-page control: Overview → Diagnostics → "Purge page cache" through the
  // administrator's own session. This settles whether the control really purges.
  await admin.unroute(purgeRoute);
  await adminStep(admin, 0);
  await admin.evaluate(() => { const details = document.querySelector('#publish'); if (details) details.open = true; });
  const purgeButton = admin.locator('#pwa-cache-purge');
  assert.equal(await purgeButton.count(), 1, 'the in-page purge control is missing');
  await purgeButton.click();
  await admin.waitForFunction(() => {
    const node = document.querySelector('#pwa-cache-purge-status');
    return node && /purged|could not be purged/i.test(node.textContent || '');
  }, null, { timeout: 20000 });
  const inPageNote = (await admin.textContent('#pwa-cache-purge-status')).trim();
  const purged = /purged/i.test(inPageNote) && !/could not/i.test(inPageNote);
  note('in-page purge answer', inPageNote);
  await admin.screenshot({ path: shot('cache-purge'), fullPage: false });
  const afterPurge = await publicGet('/');
  note('cached page after the in-page purge', { state: afterPurge.headers['x-wpgo-cache'], island: afterPurge.body.includes('id="pwa-studio-data"') });
  if (purged) {
    assert.equal(afterPurge.body.includes('id="pwa-studio-data"'), false,
      'the in-page purge reported success but the cached page still carries the Studio island');
    assert.equal(anyStudioSurface(await surfaces(landingPath)), false, 'the landing page still renders after the purge');
    ok('the in-page purge really purges: the cached page is regenerated without any Studio surface');
  } else {
    assert.match(inPageNote, /could not be purged/i, 'the purge answer is neither success nor a stated failure: ' + inPageNote);
    cacheFlush();
    const manual = await publicGet('/');
    assert.equal(manual.body.includes('id="pwa-studio-data"'), false, 'the documented manual purge did not refresh the page');
    ok('the in-page purge could not purge (said so on screen); the documented manual purge refreshes the page');
  }

  // Leave the fixture consistent: publish again and check the public page.
  await adminStep(admin, 5);
  await publish(admin);
  const republished = await publicGet('/');
  assert.equal(republished.body.includes('id="pwa-studio-data"'), true, 'the republished page does not render the Studio island');
  ok('republishing restores the public Studio island (the suppression was the withdrawal, not a lost option)');

  assert.deepEqual(adminErrors, [], 'the admin session logged errors');
  ok('no page or console errors in the admin session');
  console.log('# p0-replay ' + versionLabel + ' done');
} catch (error) {
  console.log(JSON.stringify({ checks, passed: checks, failed: 1, error: String(error && error.message || error) }));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
if (process.exitCode) process.exit(process.exitCode);
console.log(JSON.stringify({ scenario: 'p0-replay', checks, passed: checks, failed: 0 }));
