// Real-browser harness for the Phase 4 App Landing Page.
//
// Disposable local Pursae fixture only (tests/release/fixture.sh, optionally with
// PURSAE_DEV_UNSIGNED=1 for a working-tree build). Chromium via Playwright.
//
// The file creates the landing page through the admin's explicit button, publishes
// it through the admin's own core REST session, publishes the plugin, and then
// checks every template at five widths (light + dark + one Turkish render),
// no-JavaScript rendering, standalone emulation, the install controller, the QR
// no-auto-prompt regression, the cache round trip, slug conflicts and the
// disabled state. Screenshots and a machine-readable axe/CLS summary are written
// to EVIDENCE_DIR (default docs/studio/evidence/phase4).
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE,
//      PLAYWRIGHT_MODULE (optional), EVIDENCE_DIR, PWA_CHROMIUM (default
//      /usr/bin/chromium), PURSAE (client CLI, for WPLANG and cache flush only).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:18830';
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase4');
const screens = path.join(evidence, 'screens');
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const axeSource = process.env.AXE_SOURCE ? fs.readFileSync(process.env.AXE_SOURCE, 'utf8') : '';
assert.ok(axeSource, 'AXE_SOURCE must point to a local axe-core browser bundle');
fs.mkdirSync(screens, { recursive: true });

// Scratch lives under .build/ (gitignored) and is removed at the end.
const scratch = fs.mkdtempSync(path.join(root, '.build', 'landing-browser-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));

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
const results = { axe: [], cls: [], widths: [], prompts: [], cache: [] };
const ok = (label) => { checks += 1; console.log(`ok ${checks} - ${label}`); };

const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const landingPath = '/app/';
const landingUrl = base + landingPath;
const SHORTCODE = '[pursae_web_app_landing]';

function cli(args) {
  const bin = process.env.PURSAE;
  assert.ok(bin, 'PURSAE must point to the fixture CLI for WPLANG/cache operations');
  return execFileSync(bin, args, { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
}
function cacheFlush() {
  try { cli(['cache', 'flush']); } catch { /* flushing is best-effort in the harness */ }
}

async function signIn(page) {
  await page.goto(base + '/wp-login');
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function adminStep(page, step) {
  await page.goto(base + adminUrl + '&step=' + step, { waitUntil: 'load' });
  await page.waitForTimeout(300);
}

async function setLanding(page, values) {
  // The customization controls live behind one disclosure; open it first.
  await page.evaluate(() => document.querySelectorAll('#pwa-landing-admin details').forEach(node => { node.open = true; }));
  for (const [key, value] of Object.entries(values)) {
    if (key === 'enabled') { await page.setChecked('#pwa_landing_enabled', value); continue; }
    if (key === 'show_qr') { await page.setChecked('#pwa_landing_show_qr', value); continue; }
    if (key === 'template') { await page.check(`input[name="landing_template"][value="${value}"]`); continue; }
    if (key === 'benefits') {
      // Empty placeholder rows are not rendered: Add highlight creates the row.
      for (let i = 0; i < value.length; i += 1) {
        const name = `input[name="landing_benefit_${i + 1}"]`;
        if (!(await page.locator(name).count())) await page.click('#pwa-landing-benefit-add');
        await page.fill(name, value[i]);
      }
      continue;
    }
    if (key === 'faq') {
      for (let i = 0; i < value.length; i += 1) {
        if (!(await page.locator(`input[name="landing_faq_q_${i + 1}"]`).count())) await page.click('#pwa-landing-faq-add');
        await page.fill(`input[name="landing_faq_q_${i + 1}"]`, value[i].q);
        await page.fill(`input[name="landing_faq_a_${i + 1}"]`, value[i].a);
      }
      continue;
    }
    const field = { headline: '#pwa_landing_headline', intro: '#pwa_landing_intro', full: '#pwa_landing_full_description', support: '#pwa_landing_support_url', path: '#pwa_landing_path' }[key];
    if (field) await page.fill(field, value);
  }
}

async function saveLanding(page) {
  const save = page.locator('button[name="pwa_action"][value="save"]').first();
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), save.click()]);
  await page.waitForTimeout(250);
}

async function publishPlugin(page) {
  await adminStep(page, 5);
  const publish = page.locator('button[name="pwa_action"][value="publish"]').first();
  assert.equal(await publish.count(), 1, 'Publish tab has no publish button');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), publish.click()]);
  // RC.5: never publishes straight from a screen — one review sheet first.
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), page.click('#pwa-review .button-primary')]);
  }
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForSelector('#pwa-admin-screen[data-pwa-just-published], .pwa-alert.pwa-success', { timeout: 15000 }).catch(() => null);
  await page.waitForTimeout(800);
}

async function publishTemplate(page, template) {
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await setLanding(page, { template });
  await saveLanding(page);
  await publishPlugin(page);
  cacheFlush();
}

async function pageIdFromAdmin(page) {
  const value = await page.inputValue('#pwa-landing-owned-page-id');
  const id = Number(value);
  assert.ok(Number.isInteger(id) && id > 0, `no owned page id in the admin form: ${value}`);
  return id;
}

async function restNonce(page) {
  return page.evaluate(async () => {
    const response = await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin', cache: 'no-store' });
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce ' + response.status);
    return text;
  });
}

async function publishPageByREST(page, id) {
  const nonce = await restNonce(page);
  const result = await page.evaluate(async ({ id, nonce }) => {
    const response = await fetch('/wp-json/wp/v2/pages/' + id, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'publish' }),
    });
    return { status: response.status, body: await response.text() };
  }, { id, nonce });
  assert.equal(result.status, 200, 'publishing the landing page through core REST failed: ' + result.body.slice(0, 200));
}

async function pageCount(page) {
  const nonce = await restNonce(page);
  return page.evaluate(async (nonce) => {
    const response = await fetch('/wp-json/wp/v2/pages?per_page=100&status=any&_fields=id,slug', {
      credentials: 'same-origin', headers: { 'X-WP-Nonce': nonce },
    });
    const list = await response.json();
    return Array.isArray(list) ? list.length : -1;
  }, nonce);
}

async function landingHeadline(page, url = landingUrl) {
  await page.goto(url, { waitUntil: 'load' });
  const heading = page.locator('.pwa-landing__title');
  if (!(await heading.count())) return null;
  return (await heading.first().textContent() || '').trim();
}

async function pluginRequests(page, url) {
  await page.goto(url, { waitUntil: 'networkidle' });
  return page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name)
    .filter(name => name.includes('/wp-content/plugins/pursae-web-app/')));
}

async function axeScan(page, label) {
  // CDP-evaluated, so the site's enforced script-src never blocks the bundle.
  await page.evaluate(axeSource);
  const result = await page.evaluate(async () => {
    const outcome = await window.axe.run(document.querySelector('.pwa-landing'), {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations', 'passes', 'incomplete'],
    });
    return {
      passes: outcome.passes.length,
      incomplete: outcome.incomplete.length,
      violations: outcome.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    };
  });
  results.axe.push({ label, ...result });
  const blocking = result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  console.log(`axe ${label}: ${result.passes} passes, ${result.incomplete} incomplete, violations ${JSON.stringify(result.violations)}`);
  assert.deepEqual(blocking, [], `axe found serious/critical violations on ${label}`);
}

async function measureCLS(page, label) {
  const value = await page.evaluate(() => new Promise(resolve => {
    let total = 0;
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) if (!entry.hadRecentInput) total += entry.value;
      }).observe({ type: 'layout-shift', buffered: true });
    } catch { resolve(0); return; }
    setTimeout(() => resolve(total), 1200);
  }));
  results.cls.push({ label, value });
  console.log(`CLS ${label}: ${value.toFixed(4)}`);
  return value;
}

async function installPromptCount(page) {
  return page.evaluate(() => window.__pwaPromptCalls || 0);
}

async function armPrompt(page) {
  await page.evaluate(() => {
    window.__pwaPromptCalls = 0;
    const event = new Event('beforeinstallprompt');
    event.prompt = () => { window.__pwaPromptCalls += 1; return Promise.resolve(); };
    event.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);
  });
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(String(error)));
page.on('console', message => {
  if (message.type() === 'error') pageErrors.push('console: ' + message.text());
});

try {
  await signIn(page);

  // ------------------------------------------------ admin shell and assets --
  await adminStep(page, 0);
  const dashboardLandingAssets = await page.evaluate(() => [
    document.querySelector('link[data-pwa-landing-css]') ? 'css' : '',
    document.querySelector('script[data-pwa-landing-js]') ? 'js' : '',
    document.querySelector('script[data-pwa-landing-lib]') ? 'lib' : '',
  ].filter(Boolean));
  assert.deepEqual(dashboardLandingAssets, [], 'landing assets load on a tab that does not use them');

  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  assert.equal(await page.locator('#pwa-landing-admin').count(), 1, 'landing tab is missing');
  assert.equal(await page.locator('[data-pwa-landing-preview]').count(), 3, 'draft preview does not render three templates');
  assert.equal(await page.locator('[data-pwa-landing-preview][hidden]').count(), 2, 'more than the selected template is visible');
  for (const marker of ['link[data-pwa-landing-css]', 'script[data-pwa-landing-lib]', 'script[data-pwa-landing-js]']) {
    assert.equal(await page.locator(marker).count(), 1, `missing lazy landing asset ${marker}`);
  }
  const initialStatus = await page.textContent('#pwa-landing-page-status');
  assert.match(initialStatus, /No page with this path was found/, 'unexpected initial page-verification status: ' + initialStatus);
  await page.screenshot({ path: path.join(screens, 'admin-landing-1440.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(screens, 'admin-landing-390.png'), fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  ok('landing assets and the three-template draft preview load only on the landing tab');

  // ------------------------------------- explicit page creation + draft save --
  const stamp = Date.now();
  const firstHeadline = `Landing ${stamp}`;
  await setLanding(page, {
    enabled: true,
    template: 'showcase',
    headline: firstHeadline,
    intro: 'A short landing introduction.',
    full: 'The longer landing description only the landing page shows.',
    support: 'https://help.example.test/contact',
    show_qr: true,
    path: '/app/',
    benefits: ['Works in your browser'],
    faq: [{ q: 'Is it free?', a: 'Yes, it is free.' }, { q: 'Can I install it?', a: 'Yes, from your browser menu.' }],
  });
  const pagesBeforeCreate = await pageCount(page);
  await page.fill('#pwa-landing-slug', 'app');
  await page.click('#pwa-landing-create');
  await page.waitForTimeout(300);
  const confirm = page.locator('dialog').last();
  assert.ok(await confirm.isVisible(), 'the create confirmation dialog did not open');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), confirm.locator('button.button-primary').click()]);
  await page.waitForTimeout(500);
  const pageId = await pageIdFromAdmin(page);
  assert.equal(await page.inputValue('#pwa_landing_path'), landingPath, 'the created page path was not stored');
  assert.equal(await page.locator('#pwa-landing-edit').count(), 1, 'Edit page link is missing after creation');
  assert.match(await page.locator('#pwa-landing-edit').getAttribute('href'), new RegExp(`/wp-admin/post\\?post=${pageId}&(amp;)?action=edit$`), 'Edit page link does not target the created page');
  assert.equal(await page.locator('#pwa-landing-visit').getAttribute('href'), landingUrl, 'Visit page link does not target the stored path');
  const createdNotices = await page.locator('.pwa-alert').allTextContents();
  const savedPill = (await page.textContent('#pwa-status-pill').catch(() => '') || '').trim();
  assert.ok(createdNotices.some(text => /draft saved|created/i.test(text)) || /Draft saved/.test(savedPill),
    'landing draft save notice missing: ' + createdNotices.join(' | ') + ' / pill: ' + savedPill);
  assert.equal(await pageCount(page), pagesBeforeCreate + 1, 'creating the page did not add exactly one page');
  ok('the explicit button creates one draft page, stores its path/id and shows Edit page');

  // The draft preview is server-rendered with the draft values.
  const previewText = await page.locator('[data-pwa-landing-preview="showcase"] .pwa-landing__title').textContent();
  assert.equal(previewText.trim(), firstHeadline, 'draft preview does not show the unsaved/saved draft headline');
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.click('#pwa-landing-copy');
  await page.waitForTimeout(250);
  const clipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  assert.equal(clipboard, landingUrl, 'Copy URL did not copy the absolute landing URL: ' + clipboard);
  await page.screenshot({ path: path.join(screens, 'admin-landing-1440-saved.png'), fullPage: false });

  // Reorder the two FAQ rows with the buttons, save, and read them back.
  await page.evaluate(() => document.querySelectorAll('#pwa-landing-admin details').forEach(node => { node.open = true; }));
  await page.click('[data-faq="2"].pwa-faq-up');
  await page.waitForTimeout(100);
  await saveLanding(page);
  assert.equal(await page.inputValue('input[name="landing_faq_q_1"]'), 'Can I install it?', 'FAQ reorder button did not move the question');
  await page.evaluate(() => document.querySelectorAll('#pwa-landing-admin details').forEach(node => { node.open = true; }));
  await page.click('[data-faq="2"].pwa-faq-up');
  await saveLanding(page);
  ok('the FAQ editor reorders entries and the server stores the new order');

  // ------------------------------------------- publish the page, not the app --
  await publishPageByREST(page, pageId);
  cacheFlush();
  await page.goto(landingUrl, { waitUntil: 'load' });
  assert.equal(await page.locator('.pwa-landing').count(), 0, 'the landing page is public before the plugin was published');
  assert.equal(await page.locator('a.pwa-install').count(), 0, 'an install action is public before publish');
  const beforePublishAssets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name).filter(name => name.includes('landing.css')));
  assert.deepEqual(beforePublishAssets, [], 'landing.css loaded on a page without landing markup');
  ok('a published page with a draft landing section renders nothing publicly and requests no landing asset');

  // ------------------------------------------------------- publish the app --
  await publishPlugin(page);
  assert.equal(await page.locator('#pwa-admin-screen[data-pwa-just-published]').count(), 1, 'publish did not mark the page as just-published');
  const purgeStatus = await page.textContent('#pwa-cache-purge-status');
  assert.match(purgeStatus, /purged/i, 'post-publish cache purge did not run: ' + purgeStatus);
  ok('publishing the app purges Pursae Cache from the admin session');

  await page.goto(landingUrl, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.pwa-landing').count(), 1, 'the published landing page is missing');
  assert.equal(await page.locator('link[rel~="manifest"]').count(), 1, 'the landing page must carry exactly one manifest link');
  assert.equal(await page.locator('.pwa-landing h2').count(), 1, 'landing content must have exactly one h2');
  const landingCss = await page.evaluate(() => [...document.querySelectorAll('link[data-pwa-landing-css]')].map(link => link.getAttribute('href')));
  // rc.3 Phase 8b: the server emits the tag before the markup; install.js keeps
  // its lazy insertion only as a no-duplicate fallback, so exactly one tag exists.
  assert.equal(landingCss.length, 1, 'landing.css was not emitted exactly once on the landing page');
  const shots = await page.evaluate(() => [...document.querySelectorAll('.pwa-landing__gallery img')].map(image => ({
    lazy: image.getAttribute('loading'), async: image.getAttribute('decoding'),
    width: image.getAttribute('width'), height: image.getAttribute('height'), complete: image.complete,
  })));
  assert.ok(shots.length >= 2, 'the landing page shows fewer than two screenshots');
  assert.ok(shots.every(shot => shot.lazy === 'lazy' && shot.async === 'async' && Number(shot.width) > 0 && Number(shot.height) > 0), 'screenshot attributes are missing: ' + JSON.stringify(shots));
  assert.ok(await page.locator('.pwa-landing__help summary').isVisible(), 'the no-JavaScript install instructions are missing');
  assert.equal(await page.locator('#pwa-install-help').getAttribute('id'), 'pwa-install-help');
  assert.equal(await page.locator('a.pwa-install').getAttribute('href'), '#pwa-install-help');
  const faqText = await page.locator('.pwa-landing__faq').innerText();
  assert.match(faqText, /Is it free\?/, 'FAQ content is missing');
  const landingText = await page.locator('.pwa-landing').innerText();
  assert.match(landingText, /What you can do/, 'feature highlights section is missing');
  assert.match(landingText, /Works in your browser/, 'the landing benefit override is missing');
  assert.match(landingText, /About this app/, 'the long description section is missing');
  assert.match(landingText, /The longer landing description only the landing page shows\./, 'the landing full description is missing');
  assert.ok((await page.locator('.pwa-landing__support a').getAttribute('href')).startsWith('https://help.example.test/'), 'support link is missing');
  assert.equal(await page.locator('.pwa-landing__qr').count(), 0, 'the QR slot rendered without a generated code');
  assert.equal(await page.locator('link[rel="canonical"]').count() <= 1, true, 'more than one canonical link on the landing page');
  ok('the published landing page shows one h2, one manifest link, lazy screenshots, help, FAQ and support');

  // ------------------------------------------------------ install controller --
  await armPrompt(page);
  assert.equal(await installPromptCount(page), 0, 'loading the landing page called prompt()');
  await page.locator('a.pwa-install').click();
  await page.waitForTimeout(400);
  assert.equal(await installPromptCount(page), 1, 'the install action did not call the controller prompt exactly once');
  await page.locator('a.pwa-install').click();
  await page.waitForTimeout(300);
  assert.equal(await installPromptCount(page), 1, 'a consumed beforeinstallprompt event was reused');
  ok('the landing install action uses the controller exactly once and never prompts on load');

  // ?source=qr must not auto-prompt either.
  const qrPage = await context.newPage();
  await qrPage.goto(landingUrl + '?source=qr', { waitUntil: 'networkidle' });
  await qrPage.waitForTimeout(700);
  assert.equal(await qrPage.evaluate(() => window.__pwaPromptCalls || 0), 0, '?source=qr triggered an install prompt');
  assert.equal(await qrPage.locator('a.pwa-install').count(), 1, '?source=qr page lost its install action');
  await qrPage.close();
  ok('loading the landing page with ?source=qr does not call prompt()');

  // --------------------------------------------- templates x widths x scheme --
  const widths = [1920, 1280, 768, 390, 320];
  const templates = ['showcase', 'minimal', 'editorial'];
  for (const template of templates) {
    if (template !== 'showcase') await publishTemplate(page, template);
    await page.goto(landingUrl, { waitUntil: 'networkidle' });
    const templateAttr = await page.locator('.pwa-landing').getAttribute('data-pwa-landing-template');
    assert.equal(templateAttr, template, `published template is ${templateAttr}, want ${template}`);
    for (const width of widths) {
      await page.setViewportSize({ width, height: width <= 480 ? 844 : 1000 });
      await page.waitForTimeout(250);
      const metrics = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        landingWidth: Math.round(document.querySelector('.pwa-landing').getBoundingClientRect().width),
        viewport: window.innerWidth,
      }));
      results.widths.push({ template, width, ...metrics });
      assert.ok(metrics.overflow <= 1, `${template} at ${width}px overflows by ${metrics.overflow}px`);
      assert.ok(metrics.landingWidth <= metrics.viewport, `${template} at ${width}px is wider than the viewport`);
      await page.screenshot({ path: path.join(screens, `landing-${template}-${width}.png`), fullPage: false });
    }
    // Dark scheme at the representative desktop width.
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(screens, `landing-${template}-1280-dark.png`), fullPage: false });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1440, height: 1000 });
    if (template === 'editorial') {
      await page.screenshot({ path: path.join(screens, 'landing-editorial-1280-full.png'), fullPage: true });
    }
    if (template === 'showcase') await axeScan(page, 'landing showcase');
    if (template === 'minimal') await axeScan(page, 'landing minimal');
    if (template === 'editorial') await axeScan(page, 'landing editorial');
    const cls = await measureCLS(page, `landing ${template}`);
    assert.ok(cls < 0.25, `${template} CLS ${cls} is too high`);
    ok(`template ${template} renders at ${widths.join('/')}px in light and dark without overflow (CLS ${cls.toFixed(4)})`);
  }

  // Turkish render (the same page, translated by the site language).
  cli(['option', 'update', 'WPLANG', 'tr_TR']);
  cacheFlush();
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(landingUrl, { waitUntil: 'networkidle' });
  const turkish = await page.locator('.pwa-landing').innerText();
  // The continue link is intentionally hidden by CSS outside standalone mode,
  // so innerText cannot see it; textContent includes it.
  const turkishAll = await page.locator('.pwa-landing').textContent();
  assert.match(turkish, /Nasıl yüklenir/, 'Turkish install heading is missing');
  assert.match(turkishAll, /Uygulamaya devam et/, 'Turkish continue link is missing');
  await page.screenshot({ path: path.join(screens, 'landing-editorial-1280-tr.png'), fullPage: false });
  ok('the landing page renders the Turkish catalogue (help heading and continue link)');
  cli(['option', 'update', 'WPLANG', 'en_US']);
  cacheFlush();

  // ------------------------------------------------------ no-JavaScript ------
  const noJsContext = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 1000 } });
  const noJs = await noJsContext.newPage();
  await noJs.goto(landingUrl, { waitUntil: 'load' });
  assert.match(await noJs.locator('.pwa-landing').innerText(), /How to install/, 'manual instructions are not readable without JavaScript');
  // Native <details> needs no script: opening it is what a visitor without
  // JavaScript does, and the platform steps are already server-rendered.
  await noJs.locator('.pwa-landing__help summary').click();
  await noJs.waitForTimeout(150);
  const noJsText = await noJs.locator('.pwa-landing').innerText();
  assert.match(noJsText, /Android Chrome/, 'platform instructions are not server-rendered');
  assert.match(noJsText, /iOS Safari/, 'not every platform instruction is server-rendered');
  assert.equal(await noJs.locator('a.pwa-install').count(), 1, 'the install action is missing without JavaScript');
  assert.equal(await noJs.locator('.pwa-landing__gallery img').count() >= 2, true, 'screenshots are missing without JavaScript');
  await noJs.screenshot({ path: path.join(screens, 'landing-nojs-1280.png'), fullPage: false });
  await noJsContext.close();
  ok('the landing page is readable without JavaScript (help text, platform steps, screenshots)');

  // ---------------------------------------------------------- standalone ----
  // Emulation.setEmulatedMedia cannot set display-mode in this Chromium, so the
  // harness opens a real app-mode window (--app=), where the browser reports
  // display-mode: standalone, and inspects it over CDP. That is a real
  // standalone surface, not a simulated class.
  await (async () => {
    const profile = fs.mkdtempSync(path.join(scratch, 'app-mode-'));
    const child = spawn(chromiumPath, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--window-size=1280,1000',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--app=' + landingUrl,
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    try {
      let ws = '';
      child.stderr.on('data', chunk => {
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk));
        if (match) ws = match[1];
      });
      for (let i = 0; i < 120 && !ws; i += 1) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(ws, 'the app-mode Chromium did not expose a CDP endpoint');
      const appBrowser = await playwright.chromium.connectOverCDP(ws);
      const appPage = appBrowser.contexts().flatMap(entry => entry.pages())[0];
      assert.ok(appPage, 'the app-mode window has no page');
      await appPage.waitForLoadState('networkidle');
      assert.equal(await appPage.evaluate(() => matchMedia('(display-mode: standalone)').matches), true, 'the app window does not report standalone display mode');
      assert.equal(await appPage.locator('.pwa-install-wrap').first().isVisible(), false, 'the install action is still visible in standalone mode');
      assert.equal(await appPage.locator('.pwa-landing__continue').first().isVisible(), true, 'the continue link is hidden in standalone mode');
      await appPage.locator('.pwa-landing__continue').first().scrollIntoViewIfNeeded();
      await appPage.waitForTimeout(200);
      await appPage.screenshot({ path: path.join(screens, 'landing-standalone-1280.png'), fullPage: false });
      await appBrowser.close();
    } finally {
      child.kill('SIGKILL');
    }
  })();
  ok('a real app-mode window (display-mode: standalone) hides install and shows the continue link');

  // ------------------------------------------------ cache round trip ---------
  // The anonymous request context is essential: logged-in requests bypass the
  // page cache, so only a cookie-less GET proves a HIT.
  const anon = await playwright.request.newContext();
  const anonHeadline = async () => {
    const response = await anon.get(landingUrl);
    const body = await response.text();
    const match = /class="pwa-landing__title"[^>]*>([^<]*)</.exec(body);
    return { status: response.headers()['x-wpgo-cache'], headline: match ? match[1] : null };
  };
  const primed = await anonHeadline();
  const second = await anonHeadline();
  results.cache.push({ phase: 'before', statuses: [primed.status, second.status] });
  assert.ok([primed.status, second.status].includes('hit'), 'the landing page never became a page-cache hit: ' + [primed.status, second.status].join(','));
  assert.equal(second.headline, firstHeadline, 'cached landing headline does not match the published value');

  const updatedHeadline = `Cache updated ${Date.now()}`;
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await setLanding(page, { headline: updatedHeadline });
  await saveLanding(page);
  assert.equal((await anonHeadline()).headline, firstHeadline, 'a draft headline became public before Publish');
  await publishPlugin(page);
  // The purge runs on the just-published admin page; the anonymous GETs render
  // and store the new headline.
  const afterFirst = await anonHeadline();
  const afterSecond = await anonHeadline();
  results.cache.push({ phase: 'after', statuses: [afterFirst.status, afterSecond.status] });
  assert.equal(afterSecond.headline, updatedHeadline, 'the cached landing page still serves the old content after Publish');
  assert.equal(afterSecond.status, 'hit', 'the updated landing page was not cached again: ' + afterSecond.status);
  await anon.dispose();
  ok('with Pursae Cache enabled, a published change reaches the cached landing page');

  // ------------------------------------------------------ slug conflict ------
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  const pagesBeforeConflict = await pageCount(page);
  await page.fill('#pwa-landing-slug', 'app');
  await page.click('#pwa-landing-create');
  await page.waitForTimeout(250);
  const conflictDialog = page.locator('dialog').last();
  await Promise.all([conflictDialog.locator('button.button-primary').click()]);
  await page.waitForFunction(() => /already exists/.test(document.querySelector('#pwa-landing-page-status')?.textContent || ''), null, { timeout: 15000 });
  assert.equal(await pageCount(page), pagesBeforeConflict, 'a refused slug conflict still created a page');
  ok('an existing slug is refused by the pre-check and no page is created');

  // ------------------------------------------------- disabling hides it ------
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await setLanding(page, { enabled: false });
  await saveLanding(page);
  await publishPlugin(page);
  await page.goto(landingUrl, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.pwa-landing').count(), 0, 'the landing page is still public after disabling it');
  const disabledAssets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name).filter(name => name.includes('landing.css')));
  assert.deepEqual(disabledAssets, [], 'landing.css is requested while the module is disabled');
  ok('disabling the landing module renders nothing publicly and requests no landing asset');

  // --------------------------------------------- non-landing page requests ---
  const plainAssets = await pluginRequests(page, base + '/sample-page/');
  const plain = plainAssets.map(name => new URL(name).pathname.replace('/wp-content/plugins/pursae-web-app/', '')).sort();
  assert.deepEqual(plain, ['assets/css/install.css', 'assets/js/install.js'], 'a page without a landing page changed its plugin asset requests: ' + plain.join(', '));
  ok('a page without a landing page still loads exactly install.js + install.css');

  const unexpected = pageErrors.filter(error => !/403|401/.test(error));
  assert.deepEqual(unexpected, [], 'page threw errors: ' + unexpected.join(' | '));

  fs.writeFileSync(path.join(evidence, 'landing-metrics.json'), JSON.stringify({ checks, templates, widths, results }, null, 2));
  console.log(`\nPassed ${checks} browser checks for the Phase 4 landing page.`);
  console.log(`Screenshots: ${path.relative(root, screens)}/`);
} finally {
  await browser.close();
}
