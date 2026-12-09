// R-a: what the admin offers after a round trip through an older release that
// left a Studio binding behind.
//
// Two outcomes are possible and both are legitimate; the harness records which one
// happened instead of assuming:
//
//   * the old release stored no binding (or one that still matches), so every
//     Studio surface is public again and nothing needs repairing
//     (PWA_SKIP_RETRY=1);
//   * the old release rewrote the core publication but kept the old `core_rev`, so
//     the candidate suppresses every Studio surface and the Overview offers the
//     "Publication incomplete — Retry" pill and control. This file then exercises
//     that retry and proves the surfaces come back.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PWA_SKIP_RETRY,
//      PLAYWRIGHT_MODULE (optional), PWA_CHROMIUM, EVIDENCE_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = (process.env.PWA_TEST_URL || 'http://localhost:18829').replace(/\/$/, '');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/binding');
fs.mkdirSync(evidence, { recursive: true });
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const skipRetry = process.env.PWA_SKIP_RETRY === '1';
const landingPath = '/app/';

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

const publicSurfaces = async () => {
  const home = await fetch(base + '/');
  const landing = await fetch(base + landingPath);
  const homeBody = await home.text();
  const landingBody = await landing.text();
  return { island: homeBody.includes('id="pwa-studio-data"'), landing: landingBody.includes('pwa-landing') };
};

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: process.env.PWA_CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
const errors = [];
page.on('pageerror', error => errors.push(String(error)));
page.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()); });

try {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + '/wp-admin/admin?page=pursae-web-app&step=0', { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(300);
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));

  const pill = await page.evaluate(() => {
    const node = document.querySelector('#pwa-status-pill');
    return { state: node?.dataset.state || '', text: node?.textContent.trim() || '' };
  });
  const retry = await page.locator('#pwa-publication-incomplete button[value="retry_studio"]').count();
  note('status after the round trip', { pill, retryControl: retry, skipRetry });
  await page.screenshot({ path: path.join(evidence, 'binding-after-roundtrip.png'), fullPage: false });

  if (skipRetry) {
    assert.equal(retry, 0, 'the admin offers a repair although the harness expected none');
    assert.equal(pill.state, 'published', 'the round trip left the publication in another state: ' + JSON.stringify(pill));
    const surfaces = await publicSurfaces();
    assert.equal(surfaces.island, true, 'the Studio island is not public after the round trip');
    assert.equal(surfaces.landing, true, 'the landing page lost its landing section after the round trip');
    ok('a round trip through a release that stored no stale binding leaves every Studio surface public');
  } else {
    assert.equal(pill.state, 'incomplete', 'the admin does not report the incomplete publication: ' + JSON.stringify(pill));
    assert.match(pill.text, /Publication incomplete — Retry/);
    assert.equal(retry, 1, 'the Overview offers no retry control');
    const hidden = await publicSurfaces();
    note('public surfaces before the retry', hidden);
    assert.equal(hidden.island, false, 'the island is still public although the binding is stale');
    assert.equal(hidden.landing, false, 'the landing section is still public although the binding is stale');
    ok('a stale binding left behind by the older release hides every Studio surface and offers the retry');
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      page.click('#pwa-publication-incomplete button[value="retry_studio"]'),
    ]);
    await page.waitForSelector('#pwa-admin-screen');
    await page.waitForTimeout(500);
    const notices = (await page.locator('.pwa-alert, .notice').allTextContents()).join(' | ');
    assert.match(notices, /Studio publication completed/i, 'the retry produced no confirmation: ' + notices);
    const restored = await publicSurfaces();
    note('public surfaces after the retry', restored);
    assert.equal(restored.island, true, 'the retry did not restore the island');
    assert.equal(restored.landing, true, 'the retry did not restore the landing section');
    await page.screenshot({ path: path.join(evidence, 'binding-after-retry.png'), fullPage: false });
    ok('the retry the Overview offers repairs the stale binding and every surface returns');
  }
  assert.deepEqual(errors, [], 'the admin session logged errors');
  ok('no page or console errors in the admin session');
  console.log(JSON.stringify({ scenario: 'binding-retry', checks, passed: checks, failed: 0 }));
} catch (error) {
  console.log(JSON.stringify({ checks, passed: checks, failed: 1, error: String(error && error.message || error) }));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
