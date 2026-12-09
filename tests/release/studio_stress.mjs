// Bounded Studio stress run (spec §49) on a disposable local Pursae fixture.
//
// Repetitions: 50 draft saves, 20 publish cycles, 20 screenshot exports, 10
// template changes, 50 QR regenerations, 200 landing visits, 100 banner
// show/dismiss cycles. Before and after, the admin page's JS heap, DOM node
// count and document/window event listener counts are measured through CDP
// (Performance.getMetrics, DOM.getDocument, DOMDebugger.getEventListeners), so a
// leak that only shows up after hundreds of interactions is visible as a number
// rather than as an impression.
//
// Also checked: the Media Library only grows by explicit uploads (the stress run
// uploads nothing), no duplicate public UI after the cycles, no console errors,
// and the public surfaces stay consistent with the published state.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PURSAE,
//      PLAYWRIGHT_MODULE (optional), PWA_CHROMIUM, PWA_TEST_IMAGES, EVIDENCE_DIR.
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
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/stress');
const images = process.env.PWA_TEST_IMAGES || '';
fs.mkdirSync(evidence, { recursive: true });

const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const landingPath = '/app/';
const manifestUrl = base + '/wp-json/pursae-web-app/v1/manifest';

const SAVES = 50;
const PUBLISHES = 20;
const EXPORTS = 20;
const TEMPLATES = 10;
const QR_REGENERATIONS = 50;
const LANDING_VISITS = 200;
const BANNER_CYCLES = 100;


// RC.5 phase 5: an off Share feature renders a compact "Off" card with ONE Set up
// action instead of every setting. The harness opens the editor the way a site
// owner does.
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
const log = (...parts) => console.log(...parts);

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
  const bin = process.env.PURSAE;
  assert.ok(bin, 'PURSAE must point to the fixture CLI');
  return execFileSync(bin, args, { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function adminStep(page, step) {
  await page.goto(base + adminUrl + '&step=' + step, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(150);
  await openDetails(page);
}

// RC.5: the Share & Promote fields this baseline edits (landing copy, QR size,
// banner timing) live behind the screen's own disclosures, and so do the
// Installation controls. They are opened once per page load, exactly like a site
// owner would, before the fields are read or written.
async function openDetails(page) {
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));
}

async function saveDraft(page, { required = true } = {}) {
  const button = page.locator('button[name="pwa_action"][value="save"], button[name="pwa_action"][value="next"]').first();
  await button.waitFor({ state: 'visible' });
  await button.evaluate(node => new Promise(resolve => {
    if (!node.disabled) return resolve();
    const started = Date.now();
    const timer = setInterval(() => {
      if (!node.disabled || Date.now() - started > 5000) { clearInterval(timer); resolve(); }
    }, 50);
  }));
  if (await button.isDisabled()) {
    // The baseline configuration steps are idempotent on a fixture that already
    // carries the values; only the measured loops must perform a real save.
    assert.equal(required, false, 'the save action stayed disabled after an edit');
    return false;
  }
  const nav = page.waitForNavigation({ waitUntil: 'load', timeout: 12000 })
    .then(() => 'navigated')
    .catch(() => 'timeout');
  await button.click();
  if (await nav === 'timeout') {
    const detail = await page.evaluate(() => ({
      errors: [...document.querySelectorAll('.pwa-field-error, .pwa-alert, [role="alert"]')].map(n => n.textContent.trim()).join(' | '),
      dialogs: [...document.querySelectorAll('dialog[open]')].map(n => n.textContent.trim().slice(0, 120)).join(' | '),
      disabled: [...document.querySelectorAll('button[type=submit]')].map(b => `${b.name}=${b.value}:${b.disabled}`).join(','),
      step: document.querySelector('input[name=pwa_step]')?.value,
    }));
    throw Error('draft save did not navigate: ' + JSON.stringify(detail));
  }
  const notices = (await page.locator('.notice, .pwa-alert, [role="status"]').allTextContents()).join(' | ');
  assert.match(notices, /saved/i, 'a draft save in the stress loop produced no confirmation');
}

async function publish(page) {
  await adminStep(page, 5);
  const button = page.locator('#pwa-publish').first();
  assert.equal(await button.count(), 1, 'the Publish section offers no publish action (nothing pending?)');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  // RC.5: every publication goes through the review sheet.
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
  }
  await page.waitForTimeout(120);
}

async function measure(page, cdp) {
  await cdp.send('Performance.enable');
  // Collect the garbage the run produced (large canvas blobs, detached documents
  // from the navigations) so the number describes retained memory, not the
  // collector's backlog.
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(300);
  const metrics = await cdp.send('Performance.getMetrics');
  const pick = name => (metrics.metrics.find(entry => entry.name === name) || {}).value;
  const { root: documentNode } = await cdp.send('DOM.getDocument', { depth: -1 });
  const count = await cdp.send('DOM.querySelectorAll', { nodeId: documentNode.nodeId, selector: '*' });
  const listenersFor = async expression => {
    const { result } = await cdp.send('Runtime.evaluate', { expression });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
    return listeners.length;
  };
  return {
    heap_used_bytes: pick('JSHeapUsedSize'),
    heap_total_bytes: pick('JSHeapTotalSize'),
    dom_nodes: count.nodeIds.length,
    document_listeners: await listenersFor('document'),
    window_listeners: await listenersFor('window'),
  };
}

async function mediaCount(page) {
  return page.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/wp/v2/media?per_page=1&_fields=id', { headers: { 'X-WP-Nonce': nonce }, credentials: 'same-origin' });
    return Number(response.headers.get('X-WP-Total') || 0);
  });
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const consoleErrors = [];
page.on('pageerror', error => consoleErrors.push(String(error)));
page.on('console', message => { if (message.type() === 'error') consoleErrors.push('console: ' + message.text()); });

const result = { saves: 0, publishes: 0, exports: 0, template_changes: 0, qr_regenerations: 0, landing_visits: 0, banner_cycles: 0 };

try {
  await signIn(page);

  // Baseline: publish an app with every module on, then measure the admin shell.
  await adminStep(page, 1);
  await page.fill('#pwa_name', 'Stress App');
  await page.fill('#pwa_short_name', 'Stress');
  await page.fill('#pwa_description', 'A stress-tested app.');
  await saveDraft(page, { required: false });
  await adminStep(page, 2);
  await page.click('#pwa-generate-icon');
  await page.waitForSelector('.pwa-library[open]');
  await page.setInputFiles('#pwa-icon-source', path.join(images, 'icon512.png'));
  await page.waitForFunction(() => /Three icons created/.test(document.querySelector('#pwa-icon-status')?.textContent || ''), null, { timeout: 60000 });
  if (await page.locator('.pwa-library-close').count()) await page.click('.pwa-library-close');
  await saveDraft(page, { required: false });

  await adminStep(page, 6);
  // RC.5: the Installation screen selects the custom window with a choice card.
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await saveDraft(page, { required: false });
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await openDetails(page);
  await page.setChecked('#pwa_landing_enabled', true);
  await page.setChecked('#pwa_landing_show_qr', true);
  await page.fill('#pwa_landing_headline', 'Stress landing');
  await page.fill('#pwa_landing_path', landingPath);
  await saveDraft(page, { required: false });
  let pageId = Number(await page.inputValue('#pwa-landing-owned-page-id'));
  if (!(pageId > 0)) {
    await page.fill('#pwa-landing-slug', 'app');
    // The create action stores the page id/path through the shared draft form,
    // so the form must carry a change (a fresh headline is a real edit).
    await page.fill('#pwa_landing_headline', 'Stress landing ' + Date.now());
    await page.click('#pwa-landing-create');
    const confirm = page.locator('dialog[open] .button-primary').last();
    await confirm.waitFor({ state: 'visible' });
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), confirm.click()]);
    pageId = Number(await page.inputValue('#pwa-landing-owned-page-id'));
  }
  assert.ok(pageId > 0, 'the landing page was not created for the stress run');
  await page.evaluate(async id => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    await fetch('/wp-json/wp/v2/pages/' + id, { method: 'POST', credentials: 'same-origin', headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'publish' }) });
  }, pageId);

  await adminStep(page, 9);
  await ensureShareEditor(page, '#pwa-qr-admin');
  await openDetails(page);
  await page.setChecked('#pwa_qr_enabled', true);
  await page.check('input[name="qr_target"][value="landing"]');
  await saveDraft(page, { required: false });
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await openDetails(page);
  await page.setChecked('#pwa_promotion_enabled', true);
  await page.check('input[name="promotion_placement"][value="inline"]');
  // Phase 7 moved the timing/path rules behind the Advanced disclosure.
  await page.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  await page.fill('#pwa_promotion_delay', '0');
  await page.fill('#pwa_promotion_min_pageviews', '0');
  await page.fill('#pwa_promotion_min_visits', '0');
  await page.fill('#pwa_promotion_max_impressions', '0'); // 0 = no impression cap (max is 20)
  // A page-scoped dismissal stores nothing, so the 100 cycles are 100 independent
  // shows; a cooldown/never dismissal would legitimately hide it after the first.
  await page.selectOption('#pwa_promotion_dismiss_action', 'page');
  await page.setChecked('#pwa_promotion_only_native', false);
  await saveDraft(page, { required: false });
  // Guarantee a pending change before the first publication.
  await adminStep(page, 1);
  await page.fill('#pwa_name', 'Stress App ' + Date.now());
  await saveDraft(page);
  await publish(page);
  cli(['cache', 'flush']);
  const mediaAfterSetup = await mediaCount(page);
  ok('published all-on app for the stress run; Media Library counted (' + mediaAfterSetup + ' items)');

  // Admin heap/DOM/listener baseline (Dashboard, then one Studio section).
  await adminStep(page, 0);
  const before = await measure(page, cdp);

  // 50 draft saves: a real edit each time (an unchanged draft has no save action).
  for (let i = 0; i < SAVES; i += 1) {
    await adminStep(page, 1);
    await page.fill('#pwa_description', `Stress draft ${i}`);
    await saveDraft(page);
    result.saves += 1;
  }
  ok(`${result.saves} draft saves accepted`);

  // 20 publish cycles, each preceded by a real change.
  for (let i = 0; i < PUBLISHES; i += 1) {
    await adminStep(page, 1);
    await page.fill('#pwa_name', `Stress App ${i}`);
    await saveDraft(page);
    await publish(page);
    result.publishes += 1;
  }
  cli(['cache', 'flush']);
  const manifest = JSON.parse(await (await fetch(manifestUrl)).text());
  assert.equal(manifest.name, `Stress App ${PUBLISHES - 1}`, 'the last publication is not the live manifest');
  ok(`${result.publishes} publish cycles accepted; the live manifest is the last publication`);

  // 20 screenshot exports (never uploaded).
  // RC.5 phase 4: the focused editor is opened from a gallery card and owns the
  // export step. `window.PursaeShotDesigner.export()` is the editor's own public
  // export action (the same one "Use in my app" runs first), so the measurement
  // is still a real canvas export and still uploads nothing.
  await adminStep(page, 7);
  await page.waitForFunction(() => !!window.PursaeShots, null, { timeout: 20000 });
  if (!(await page.locator('#pwa-gallery [data-pwa-shot]').count())) {
    await page.evaluate(() => globalThis.PursaeShots.group('mobile'));
    await page.click('[data-pwa-add-open]');
    await page.click('[data-pwa-add="library"]');
    await page.waitForSelector('dialog.pwa-library .pwa-library-item:not(:disabled)', { timeout: 20000 });
    await page.click('dialog.pwa-library .pwa-library-item:not(:disabled)');
    await page.waitForTimeout(250);
    await saveDraft(page);
    await adminStep(page, 7);
  }
  await page.evaluate(() => globalThis.PursaeShots.group('mobile'));
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  // The editor markup exists on the page before the workspace is opened (the
  // gallery hides it), so wait for the workspace AND for an active design with
  // its source loaded: `exportActive()` is a no-op without an active bitmap.
  await page.waitForSelector('#pwa-shot-canvas', { state: 'attached', timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.dataset.pwaWorkspace === 'editor', null, { timeout: 20000 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#pwa-shot-canvas');
    return !!window.PursaeShotDesigner?.state()?.activeId && !!canvas && canvas.width >= 720;
  }, null, { timeout: 30000 });
  for (let i = 0; i < EXPORTS; i += 1) {
    const serial = await page.evaluate(() => window.PursaeShotDesigner.state().exportSerial);
    // exportActive() is a no-op while the design's source bitmap is still being
    // fetched (the editor tells the user "add a screenshot first" in that case).
    // The source is cached after the first load, so a retry is a no-op for every
    // later export; the counted number is still one real export per increment.
    let done = false;
    for (let attempt = 0; attempt < 10 && !done; attempt += 1) {
      await page.evaluate(() => window.PursaeShotDesigner.export());
      done = await page.waitForFunction(expected => window.PursaeShotDesigner.state().exportSerial > expected,
        serial, { timeout: 3000 }).then(() => true).catch(() => false);
      if (!done) await page.waitForTimeout(400);
    }
    assert.equal(done, true, 'the editor produced no export after 10 attempts: '
      + (await page.textContent('#pwa-shot-status')));
    result.exports += 1;
  }
  ok(`${result.exports} screenshot exports produced a real canvas blob`);

  // 10 template changes (saved, so each is a full draft write).
  // The baseline leaves the default template ('minimal') selected, so the first
  // change picks a different one.
  const templates = ['appstore', 'sheet', 'dialog', 'banner', 'minimal'];
  for (let i = 0; i < TEMPLATES; i += 1) {
    await adminStep(page, 6);
    await openDetails(page);
    await page.check(`input[name="design_template"][value="${templates[i % templates.length]}"]`);
    await saveDraft(page);
    result.template_changes += 1;
  }
  ok(`${result.template_changes} template changes saved`);

  // 50 QR regenerations: each QR draft save re-runs the Go generator for the
  // server-rendered draft preview (the live artifact changes only on publish).
  const liveQRBefore = await (await fetch(manifestUrl)).text();
  for (let i = 0; i < QR_REGENERATIONS; i += 1) {
    await adminStep(page, 9);
    await ensureShareEditor(page, '#pwa-qr-admin');
    await openDetails(page);
    await page.selectOption('#pwa_qr_margin', String(4 + (i % 5)));
    await page.selectOption('#pwa_qr_level', ['L', 'M', 'Q', 'H'][i % 4]);
    await saveDraft(page);
    result.qr_regenerations += 1;
  }
  assert.equal(await (await fetch(manifestUrl)).text(), liveQRBefore, 'a QR draft regeneration reached the public manifest');
  ok(`${result.qr_regenerations} QR regenerations ran; the published manifest did not change`);

  // 200 landing visits.
  for (let i = 0; i < LANDING_VISITS; i += 1) {
    const response = await fetch(base + landingPath);
    assert.equal(response.status, 200, 'a landing visit failed');
    await response.text();
    result.landing_visits += 1;
  }
  ok(`${result.landing_visits} landing visits answered 200`);

  // 100 banner show/dismiss cycles on a page that carries the inline slot.
  await page.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    await fetch('/wp-json/wp/v2/pages', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Banner slot', slug: 'promo', status: 'publish', content: '[pursae_web_app_banner]' }),
    });
  });
  cli(['cache', 'flush']);
  const bannerPage = await context.newPage();
  const bannerErrors = [];
  bannerPage.on('pageerror', error => bannerErrors.push(String(error)));
  bannerPage.on('console', message => { if (message.type() === 'error') bannerErrors.push('console: ' + message.text()); });
  for (let i = 0; i < BANNER_CYCLES; i += 1) {
    await bannerPage.goto(base + '/promo/', { waitUntil: 'load' });
    await bannerPage.waitForSelector('[data-pwa-promo]', { timeout: 15000 });
    const count = await bannerPage.locator('[data-pwa-promo]').count();
    assert.equal(count, 1, 'the inline promotion rendered twice');
    // The × resolves to the configured dismiss_action ('page'); the persistent
    // "Don't show again" link would store "never" and hide it for good.
    await bannerPage.locator('[data-pwa-promo] [data-pwa-promo-dismiss="default"]').first().click();
    await bannerPage.waitForTimeout(20);
    assert.equal(await bannerPage.locator('[data-pwa-promo]').count(), 0, 'the dismissal did not remove the promotion');
    result.banner_cycles += 1;
  }
  await bannerPage.close();
  assert.deepEqual(bannerErrors, [], 'the banner cycles logged errors');
  ok(`${result.banner_cycles} banner show/dismiss cycles left no duplicate surface`);

  // Measure the admin shell again in the same session.
  await adminStep(page, 0);
  const after = await measure(page, cdp);
  const mediaAfter = await mediaCount(page);

  const delta = {
    heap_used_bytes: after.heap_used_bytes - before.heap_used_bytes,
    heap_total_bytes: after.heap_total_bytes - before.heap_total_bytes,
    dom_nodes: after.dom_nodes - before.dom_nodes,
    document_listeners: after.document_listeners - before.document_listeners,
    window_listeners: after.window_listeners - before.window_listeners,
    media_items: mediaAfter - mediaAfterSetup,
  };
  log('before: ' + JSON.stringify(before));
  log('after : ' + JSON.stringify(after));
  log('delta : ' + JSON.stringify(delta));

  // Bounded growth: the admin page is reloaded for every save/publish, so the
  // same number of nodes and listeners is expected; allow a small tolerance for
  // the browser's own bookkeeping, and no unbounded growth.
  assert.ok(delta.dom_nodes <= 50, `DOM nodes grew by ${delta.dom_nodes}`);
  assert.ok(delta.document_listeners <= 10, `document listeners grew by ${delta.document_listeners}`);
  assert.ok(delta.window_listeners <= 10, `window listeners grew by ${delta.window_listeners}`);
  assert.ok(delta.heap_used_bytes <= 12 * 1024 * 1024, `JS heap grew by ${delta.heap_used_bytes} bytes`);
  ok('admin DOM nodes, document/window listeners and JS heap stay bounded after the run');
  assert.equal(delta.media_items, 0, `the Media Library grew by ${delta.media_items} items although the measured run uploaded nothing`);
  ok('the Media Library did not grow during the measured run (only explicit uploads add media)');
  assert.deepEqual(consoleErrors, [], 'the stress run logged page or console errors');

  fs.writeFileSync(path.join(evidence, 'stress-studio.json'), JSON.stringify({
    counts: result, before, after, delta, console_errors: consoleErrors.length,
  }, null, 2) + '\n');
  console.log(JSON.stringify({ counts: result, delta, console_errors: consoleErrors.length, checks }));
} catch (error) {
  console.log(JSON.stringify({ counts: result, error: String(error && error.message || error) }));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
