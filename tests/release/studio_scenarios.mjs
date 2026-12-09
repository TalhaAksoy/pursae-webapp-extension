// Integrated Studio scenarios A, C, D, E, F, G, H (spec §47) on a disposable
// local Pursae fixture. Chromium via Playwright; the scenario is chosen with
// SCENARIO=A|C|D|E|F|G|H so every run writes its own evidence log through
// scripts/run-evidence.sh (tests/release/studio-scenarios.sh orchestrates).
//
// RC.5 port (docs/studio/rc5-harness-map.md): every admin interaction below was
// moved onto the five-destination shell — the App fields, the Installation
// screen's mode/theme/template radios and Add benefit rows, the Share & Promote
// editors behind their Off card, the gallery + focused editor for the designer
// screenshot, and the review sheet every publication goes through. Every check
// keeps the intent it had in rc.4; the public assertions are unchanged.
//
// Everything here observes real HTTP responses, real stored option bytes
// (`pursae option get`) and real public rendering. Nothing is asserted from a
// server-side assumption: a check that could not be performed fails the run.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PURSAE (CLI),
//      PLAYWRIGHT_MODULE (optional), PWA_CHROMIUM, EVIDENCE_DIR, SCENARIO,
//      PWA_TEST_IMAGES (fixture images directory).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// The candidate's own version, so an asset-URL assertion never pins one release.
const pluginVersion = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8')).version;
const base = (process.env.PWA_TEST_URL || 'http://localhost:18829').replace(/\/$/, '');
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const scenario = (process.env.SCENARIO || '').toUpperCase();
assert.ok('ACDEFGH'.includes(scenario), 'set SCENARIO=A|C|D|E|F|G|H');
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
const evidence = process.env.EVIDENCE_DIR || path.join(root, '.build/scenarios');
const images = process.env.PWA_TEST_IMAGES || '';
fs.mkdirSync(evidence, { recursive: true });

const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const manifestPath = '/wp-json/pursae-web-app/v1/manifest';
const manifestUrl = base + manifestPath;
const landingPath = '/app/';
const landingUrl = base + landingPath;
const coreOption = 'wasm:pursae-web-app:plugin_pursae_web_app_state';
const studioOption = 'wasm:pursae-web-app:plugin_pursae_web_app_studio';
const purgeRoute = '**/wp-json/pursae/v1/cache/purge';
const qrPagePath = '/qr/';
const promoPagePath = '/promo/';

const scratch = fs.mkdtempSync(path.join(root, '.build', 'scenario-'));
process.on('exit', () => fs.rmSync(scratch, { recursive: true, force: true }));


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
  // The editor is a full page render, so the disclosures adminStep opened are
  // closed again; open them for the fields this harness edits.
  await openDetails(page);
  return (await page.locator(selector).count()) > 0;
}

// openDetails opens every <details> of the admin screen: the fields this harness
// edits live behind the screen's own disclosures (Customize, Advanced).
async function openDetails(page) {
  await page.waitForSelector('#pwa-admin-screen');
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));
}

let checks = 0;
const ok = (label) => { checks += 1; console.log(`ok ${checks} - ${label}`); };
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

// ---------------------------------------------------------------- CLI ------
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
const cacheFlush = () => { try { cli(['cache', 'flush']); } catch { /* reported by the caller when it matters */ } };
const optionRaw = key => cli(['option', 'get', key]).trim();
const studioRaw = () => optionRaw(studioOption);
// RC.5: a save of the Screenshots destination re-reads the hidden design list,
// and an empty value means "no designs" (admin_screenshot.go
// parseScreenshotDesigns), so a stored `null` becomes `[]`. That is the same
// content in another representation, so the "did this write change the Studio
// data" checks compare the decoded values and report the representation change
// instead of failing on it.
const studioContent = () => {
  const value = JSON.parse(studioRaw());
  // The one documented representation difference: an empty design list is
  // stored as `null` by the publish path and as `[]` after any save of the
  // Screenshots destination (parseScreenshotDesigns). Both mean "no designs".
  for (const copy of [value.draft, value.live]) {
    if (copy && copy.screenshot_designs === null) copy.screenshot_designs = [];
  }
  return JSON.stringify(value);
};
const sameStudioContent = (left, right) => left === right;
const coreRaw = () => optionRaw(coreOption);

async function publicGet(pathname, { headers = {} } = {}) {
  const response = await fetch(base + pathname, { headers, redirect: 'manual' });
  return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
}
const manifest = async () => {
  const response = await publicGet(manifestPath);
  let parsed = null;
  try { parsed = JSON.parse(response.body); } catch { /* not JSON */ }
  return { ...response, json: parsed };
};

// --------------------------------------------------------- admin driver ----
async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function adminStep(page, step) {
  await page.goto(base + adminUrl + '&step=' + step, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
  await page.waitForTimeout(350);
  // Phase 7 disclosures: several fields this harness edits live behind them.
  await page.evaluate(() => document.querySelectorAll('#pwa-admin-screen details').forEach(node => { node.open = true; }));
}

// RC.5: the action bar is the only place that saves (blueprint §4). It is
// disabled when nothing is pending, and its confirmation is the shell's
// "Draft saved."; a refused save reports in the panel's own alert.
async function saveDraft(page) {
  const button = page.locator('[data-save-draft]').first();
  assert.equal(await button.count(), 1, 'the action bar has no Save draft control');
  await button.evaluate(node => new Promise(resolve => {
    if (!node.disabled) return resolve();
    const started = Date.now();
    const timer = setInterval(() => {
      if (!node.disabled || Date.now() - started > 5000) { clearInterval(timer); resolve(); }
    }, 50);
  }));
  if (await button.isDisabled()) {
    // Only an unchanged form reaches this; it is logged so a silently skipped
    // save is visible in the evidence instead of looking like a success.
    log('note: no pending change on this screen, the Save draft control stayed disabled');
    return 'unchanged';
  }
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForTimeout(300);
  const notices = (await page.locator('.pwa-alert, .notice, [role="status"]').allTextContents()).join(' | ').trim();
  assert.match(notices, /saved|Saved/i, 'save produced no confirmation: ' + (notices || (await page.textContent('body')).slice(0, 300)));
  return notices;
}

// `flush` is the documented operator recovery after a publication (Pursae Cache
// → Purge All). Scenario E must publish WITHOUT it to reproduce a stale page.
// RC.5: every publication goes through the review sheet (`#pwa-review`), and the
// success panel is "Your app is published.".
async function publish(page, { flush = true } = {}) {
  // ?step=5 is the historical publication deep link: it opens the Overview's
  // publication panel, which is the one screen whose action bar offers the
  // publish control before the first publication (the default Overview entry is
  // the first-run flow, whose last stage owns "Publish app").
  await adminStep(page, 5);
  const button = page.locator('#pwa-publish').first();
  assert.equal(await button.count(), 1, 'the action bar has no publish control');
  assert.equal(await button.isDisabled(), false, 'the publish control is disabled, so the draft would not be published');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForTimeout(200);
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#pwa-review .button-primary')]);
  }
  await page.waitForTimeout(900);
  const notices = (await page.locator('.pwa-alert').allTextContents()).join(' | ');
  assert.match(notices, /Your app is published|Already published|publication completed/i,
    'publish produced no confirmation: ' + notices);
  if (flush) cacheFlush();
  return notices;
}

// RC.5: the Installation screen owns the custom window. The mode, appearance and
// template are radio cards; benefits are created with "Add benefit" because an
// empty row is never rendered (blueprint §3).
async function addBenefitRows(page, count) {
  await page.waitForSelector('#pwa-benefit-add', { timeout: 15000 });
  for (let attempt = 0; attempt < count + 3; attempt += 1) {
    const rows = await page.evaluate(() => document.querySelectorAll('#pwa-benefit-rows .pwa-benefit-row').length);
    if (rows >= count) return rows;
    await page.click('#pwa-benefit-add');
  }
  return page.evaluate(() => document.querySelectorAll('#pwa-benefit-rows .pwa-benefit-row').length);
}

async function setDesign(page, values) {
  await adminStep(page, 6);
  if ('enabled' in values) {
    await page.check(`#pwa-install-mode input[name="design_enabled"][value="${values.enabled ? '1' : '0'}"]`);
  }
  if ('theme' in values) await page.check(`input[name="design_theme"][value="${values.theme}"]`);
  const wanted = ['benefit1', 'benefit2'].filter(key => key in values && String(values[key] || '') !== '');
  if (wanted.length) await addBenefitRows(page, wanted.length);
  for (const [key, value] of Object.entries(values)) {
    const id = { background: '#pwa_design_background', text: '#pwa_design_text', accent: '#pwa_design_accent',
      button: '#pwa_design_button', button_text: '#pwa_design_button_text', radius: '#pwa_design_radius',
      label: '#pwa_design_button_label', benefit1: '#pwa_design_benefit_1', benefit2: '#pwa_design_benefit_2' }[key];
    if (id) { await page.fill(id, String(value)); continue; }
  }
  // The template radio last: the live preview re-render (theme/colour edits)
  // rewrites the picker from its own state, so an earlier click can be undone.
  if (values.template) await page.check(`input[name="design_template"][value="${values.template}"]`);
  return saveDraft(page);
}

async function setLanding(page, values) {
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await openDetails(page);
  for (const [key, value] of Object.entries(values)) {
    if (key === 'enabled') { await page.setChecked('#pwa_landing_enabled', value); continue; }
    if (key === 'show_qr') { await page.setChecked('#pwa_landing_show_qr', value); continue; }
    if (key === 'template') { await page.check(`input[name="landing_template"][value="${value}"]`); continue; }
    if (key === 'benefits') {
      for (let i = 0; i < value.length; i += 1) await page.fill(`input[name="landing_benefit_${i + 1}"]`, value[i]);
      continue;
    }
    const field = { headline: '#pwa_landing_headline', intro: '#pwa_landing_intro', full: '#pwa_landing_full_description',
      support: '#pwa_landing_support_url', path: '#pwa_landing_path' }[key];
    assert.ok(field, 'unknown landing field ' + key);
    await page.fill(field, value);
  }
  return saveDraft(page);
}

async function setQR(page, values) {
  await adminStep(page, 9);
  await ensureShareEditor(page, '#pwa-qr-admin');
  await openDetails(page);
  await page.evaluate(() => document.querySelectorAll('#pwa-qr-admin details').forEach(node => { node.open = true; }));
  if ('enabled' in values) await page.setChecked('#pwa_qr_enabled', values.enabled);
  // RC.5 S5: the destination is one radio card per target, not a select.
  if ('target' in values) await page.check(`input[name="qr_target"][value="${values.target}"]`);
  if ('level' in values) await page.selectOption('#pwa_qr_level', values.level);
  if ('size' in values) await page.selectOption('#pwa_qr_size', String(values.size));
  if ('margin' in values) await page.selectOption('#pwa_qr_margin', String(values.margin));
  for (const key of ['fg', 'bg']) {
    if (!(key in values)) continue;
    await page.$eval('#pwa_qr_' + key, (element, colour) => {
      element.value = colour;
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, values[key]);
  }
  return saveDraft(page);
}

async function setPromotion(page, values) {
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  await openDetails(page);
  await page.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  if ('enabled' in values) await page.setChecked('#pwa_promotion_enabled', values.enabled);
  if ('placement' in values) await page.check(`input[name="promotion_placement"][value="${values.placement}"]`);
  if ('message' in values) await page.fill('#pwa_promotion_message', values.message);
  // RC.5: the four named timing presets are the primary control; any explicit
  // numbers this harness passes select "Custom" and then fill the same rule
  // fields, so the stored rule set is what the harness asked for.
  if (['delay', 'pageviews', 'visits'].some(key => key in values)) {
    await page.check('input[name="promotion_timing"][value="custom"]');
  }
  if ('delay' in values) await page.fill('#pwa_promotion_delay', String(values.delay));
  if ('pageviews' in values) await page.fill('#pwa_promotion_min_pageviews', String(values.pageviews));
  if ('visits' in values) await page.fill('#pwa_promotion_min_visits', String(values.visits));
  if ('devices' in values) await page.selectOption('#pwa_promotion_devices', values.devices);
  if ('only_native' in values) await page.setChecked('#pwa_promotion_only_native', values.only_native);
  if ('cooldown' in values) await page.fill('#pwa_promotion_cooldown', String(values.cooldown));
  if ('max_impressions' in values) await page.fill('#pwa_promotion_max_impressions', String(values.max_impressions));
  if ('dismiss_action' in values) await page.selectOption('#pwa_promotion_dismiss_action', values.dismiss_action);
  if ('include' in values) await page.fill('#pwa_promotion_include_paths', values.include.join('\n'));
  if ('exclude' in values) await page.fill('#pwa_promotion_exclude_paths', values.exclude.join('\n'));
  return saveDraft(page);
}

async function setIdentity(page, values) {
  await adminStep(page, 1);
  if (values.name) await page.fill('#pwa_name', values.name);
  if (values.short_name) await page.fill('#pwa_short_name', values.short_name);
  if (values.description) await page.fill('#pwa_description', values.description);
  return saveDraft(page);
}

// One icon source generates the 192/512/180 PNG set through the admin UI.
async function generateIcons(page, file) {
  await adminStep(page, 2);
  await page.click('#pwa-generate-icon');
  await page.waitForSelector('.pwa-library[open]', { state: 'visible' });
  await page.setInputFiles('#pwa-icon-source', file);
  await page.waitForFunction(() => /Three icons created/.test(document.querySelector('#pwa-icon-status')?.textContent || ''), null, { timeout: 60000 });
  // The picker stays open until the administrator closes it; save afterwards.
  if (await page.locator('.pwa-library-close').count()) await page.click('.pwa-library-close');
  await page.waitForFunction(() => !document.querySelector('.pwa-library[open]'), null, { timeout: 10000 });
  return saveDraft(page);
}

// Screenshot designer (RC.5 phase 4): the gallery owns the list and the focused
// editor owns "Use in my app" (export -> upload -> add to the draft). The intent
// of the rc.4 flow is unchanged: a screenshot the plugin itself produced from a
// real image, offered to the administrator and added to the draft in one action.
async function addGalleryScreenshot(page, group = 'mobile', dimensions = '720 × 1280') {
  await page.evaluate(value => globalThis.PursaeShots?.group(value), group);
  await page.click('[data-pwa-add-open]');
  await page.click('[data-pwa-add="library"]');
  await page.waitForSelector('dialog.pwa-library .pwa-library-item:not(:disabled)', { timeout: 20000 });
  const tiles = page.locator('dialog.pwa-library .pwa-library-item:not(:disabled)');
  let picked = false;
  if (dimensions) {
    for (let index = 0, count = await tiles.count(); index < count; index += 1) {
      const text = await tiles.nth(index).textContent();
      if (text && text.includes(dimensions)) { await tiles.nth(index).click(); picked = true; break; }
    }
  }
  if (!picked) await tiles.first().click();
  await page.waitForTimeout(250);
  return saveDraft(page);
}

async function designerScreenshot(page, label) {
  // The editor is opened from a gallery card, so the gallery needs one real
  // screenshot first (the same Media Library path a site owner takes).
  await adminStep(page, 7);
  if (!(await page.locator('#pwa-gallery [data-pwa-shot]').count())) {
    await addGalleryScreenshot(page);
    await adminStep(page, 7);
  }
  await page.evaluate(() => globalThis.PursaeShots?.group('mobile'));
  await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  // The editor markup is rendered before the workspace opens, so wait for the
  // workspace and for an active design with its source loaded: "Use in my app"
  // cannot export without a bitmap.
  await page.waitForSelector('#pwa-shot-canvas', { state: 'attached', timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.dataset.pwaWorkspace === 'editor', null, { timeout: 20000 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#pwa-shot-canvas');
    return !!window.PursaeShotDesigner?.state()?.activeId && !!canvas && canvas.width >= 720;
  }, null, { timeout: 30000 });
  // The source bitmap is fetched after the workspace opens; "Use in my app" needs
  // it. The editor reports that as its status line, so wait for a drawn canvas
  // instead of a fixed sleep.
  await page.waitForFunction(() => document.querySelector('#pwa-shot-canvas')?.width === 720, null, { timeout: 10000 });
  const canvas = await page.evaluate(() => ({ width: document.querySelector('#pwa-shot-canvas').width, height: document.querySelector('#pwa-shot-canvas').height }));
  assert.equal(canvas.width, 720, 'the focused editor did not export the 720x1280 preset');
  assert.equal(canvas.height, 1280);
  await page.fill('#pwa-shot-label', label);
  await page.selectOption('#pwa-shot-group', 'mobile');
  const posted = page.waitForResponse(response => response.request().method() === 'POST', { timeout: 60000 }).catch(() => null);
  await page.click('#pwa-shot-use');
  await posted;
  await page.waitForLoadState('load');
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => globalThis.PursaeShots?.state() || null);
  const added = (state?.mobile || []).find(item => item.label === label);
  assert.ok(added, 'the exported design was not added to the draft screenshots');
  assert.ok(added.src && added.src.startsWith('/'), 'the designer upload returned no same-site URL: ' + JSON.stringify(added));
  return { url: added.src, width: 720, height: 1280 };
}

// A normal page created through the administrator's own core REST session (the
// same session the plugin's Create landing page action uses). Used for the
// shortcode pages that are not the landing page itself.
async function createPage(page, slug, content, title) {
  const result = await page.evaluate(async ({ slug, content, title }) => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/wp/v2/pages', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, slug, status: 'publish', content }),
    });
    return { status: response.status, body: await response.text() };
  }, { slug, content, title });
  assert.equal(result.status, 201, 'creating the ' + slug + ' page failed: ' + result.body.slice(0, 200));
  cacheFlush();
  return JSON.parse(result.body).id;
}

async function landingPageId(page) {
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  const value = await page.inputValue('#pwa-landing-owned-page-id').catch(() => '');
  return Number(value) || 0;
}

// The landing page is created as a draft by the plugin (content = the landing
// shortcode only); publishing it is a normal page publication the administrator
// performs in Pursae. The harness does the same through the core REST session.
async function publishPage(page, id) {
  const result = await page.evaluate(async (pageId) => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/wp/v2/pages/' + pageId, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'publish' }),
    });
    return { status: response.status, body: await response.text() };
  }, id);
  assert.equal(result.status, 200, 'publishing the created page failed: ' + result.body.slice(0, 200));
  cacheFlush();
}

// The documented "Create page" action (RC.5 phase 5 wording): explicit,
// confirmed, uses the administrator's own core REST session.
async function createLandingPage(page, slug, headline) {
  await adminStep(page, 8);
  await ensureShareEditor(page, '#pwa-landing-admin');
  // The headline lives in the Customize disclosure, which openDetails opens.
  await openDetails(page);
  const text = `${headline} ${Date.now()}`;
  await page.fill('#pwa_landing_headline', text);
  await page.fill('#pwa-landing-slug', slug);
  const button = page.locator('#pwa-landing-create');
  assert.equal(await button.count(), 1, 'no Create page action on the App download page screen');
  await page.click('#pwa-landing-create');
  const dialog = page.locator('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'load', timeout: 45000 }),
    dialog.locator('button.button-primary').click(),
  ]);
  await page.waitForSelector('#pwa-landing-admin');
  await page.waitForTimeout(700);
  return text;
}

// ------------------------------------------------------------ public -------
async function newPublicPage(browser, { path: target = '/', init = null, cache = 'on', viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport });
  if (init) await context.addInitScript(init);
  if (cache === 'off') {
    await context.addInitScript(() => {
      // A cold cache is a fresh context plus a request that bypasses HTTP caches.
      const original = window.fetch;
      window.fetch = (input, options = {}) => original(input, { ...options, cache: 'reload' });
    });
  }
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('request', request => requests.push({ url: request.url(), type: request.resourceType() }));
  const response = await page.goto(base + target, { waitUntil: 'load' });
  return { context, page, errors, consoleErrors, requests, status: response.status() };
}

function island(page) {
  return page.evaluate(() => {
    const node = document.getElementById('pwa-studio-data');
    return node ? JSON.parse(node.textContent) : null;
  });
}

// Rasterise with ImageMagick and decode with zbarimg (an independent decoder,
// not the generator). Several sizes are tried because the published SVG has no
// fixed pixel size.
function decodeQRSVG(file) {
  const attempts = [];
  for (const side of [null, 1024, 512]) {
    const png = file.replace(/\.svg$/i, '') + (side ? '-' + side : '') + '.png';
    const convert = ['-background', 'white', '-density', '300', file];
    if (side) convert.push('-resize', side + 'x' + side);
    convert.push(png);
    execFileSync('magick', convert, { stdio: 'pipe' });
    try {
      return execFileSync('zbarimg', ['--quiet', '--raw', png], { encoding: 'utf8' }).replace(/\n+$/, '');
    } catch (error) {
      attempts.push({ side: side || 'natural', status: error.status, file: png });
    }
  }
  throw Error('zbarimg could not decode ' + file + ': ' + JSON.stringify(attempts));
}

// The QR SVG is read from the element that holds it, never by scanning for the
// first <svg> in the document: the landing page also carries theme/plugin icons.
async function qrSVG(page, selector) {
  const node = page.locator(selector + ' svg').first();
  assert.equal(await node.count(), 1, 'no inline QR SVG under ' + selector);
  return node.evaluate(element => element.outerHTML);
}

async function landingSVG(browser) {
  const view = await newPublicPage(browser, { path: landingPath });
  const svg = await qrSVG(view.page, '.pwa-landing__qr');
  await view.context.close();
  return svg;
}

// A compact difference report (context around the first differing byte) so a
// failure names the change instead of dumping two 30 KB documents.
function firstDifference(before, after) {
  if (before === after) return null;
  const limit = Math.min(before.length, after.length);
  let index = 0;
  while (index < limit && before[index] === after[index]) index += 1;
  const from = Math.max(0, index - 120);
  return JSON.stringify({ at: index, before: before.slice(from, index + 200), after: after.slice(from, index + 200) });
}

// Explicit normalisation for cross-version HTML comparisons (scenario B and C):
// only per-request values and the package asset ?ver= cache-buster may differ
// between two runs of the same build. The list is exhaustive and named:
//   * the admin CSRF nonce (markup) and the CSP script nonce (attribute),
//   * the core comment form's per-request wpgo_ct token,
//   * ?ver= on plugin and core asset URLs (rc.2 and rc.3 embed their version).
// Nothing else is masked.
function normaliseHTML(html) {
  return html
    .replace(/nonce="[A-Za-z0-9_-]+"/g, 'nonce="[nonce]"')
    .replace(/name="_wpnonce" value="[A-Za-z0-9_-]+"/g, 'name="_wpnonce" value="[nonce]"')
    // The core comment form's per-request anti-spam token (it appears on any
    // normal page that carries the theme's comment form, independent of rc.3).
    .replace(/name="wpgo_ct" value="[^"]*"/g, 'name="wpgo_ct" value="[token]"')
    .replace(/(\/wp-content\/plugins\/pursae-web-app\/assets\/[^"']+)\?ver=[^"'&]+/g, '$1?ver=[ver]')
    .replace(/(\/wp-(?:admin|includes)\/[^"']+)\?ver=[^"'&]+/g, '$1?ver=[ver]');
}

// --------------------------------------------------------- the scenarios ---
const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const admin = await adminContext.newPage();
const adminErrors = [];
// Console errors that the scenario provokes on purpose (a request it makes fail).
const allowedConsoleErrors = [];
admin.on('pageerror', error => adminErrors.push(String(error)));
admin.on('console', message => {
  if (message.type() !== 'error') return;
  // Name the resource: a failed request in an embedded frame (the Site Preview)
  // is otherwise an anonymous "Failed to load resource".
  const location = message.location();
  const text = 'console: ' + message.text() + (location && location.url ? ' [' + location.url + ']' : '');
  if (allowedConsoleErrors.some(pattern => pattern.test(text))) return;
  adminErrors.push(text);
});

const iconSource = images ? path.join(images, 'icon512.png') : '';
assert.ok(iconSource && fs.existsSync(iconSource), 'PWA_TEST_IMAGES must contain icon512.png');

// The all-on Studio configuration every scenario starts from (scenario A builds
// it through the UI; C/G/H reuse and mutate it).
async function configureAllOn(page, overrides = {}) {
  await setDesign(page, {
    enabled: true, template: 'minimal', theme: 'light',
    background: '#ffffff', text: '#181818', accent: '#184dab', button: '#184dab', button_text: '#ffffff',
    radius: '12', benefit1: 'Read the articles', benefit2: 'Save them for later',
    ...(overrides.design || {}),
  });
  await setLanding(page, {
    enabled: true, template: 'minimal', headline: 'Install the example app',
    intro: 'A landing page rendered by the plugin.', path: landingPath, show_qr: true,
    ...(overrides.landing || {}),
  });
  await setQR(page, { enabled: true, target: 'landing', level: 'M', size: 512, margin: 4, fg: '#123a6b', bg: '#ffffff', ...(overrides.qr || {}) });
  await setPromotion(page, {
    enabled: true, placement: 'inline', message: 'Install this site as an app', delay: 0,
    pageviews: 0, visits: 0, devices: 'all', only_native: false, cooldown: 0, max_impressions: 20,
    dismiss_action: 'cooldown',
    ...(overrides.promotion || {}),
  });
}

async function publishAll(page) {
  await publish(page);
  cacheFlush();
}

// -------------------------------------------------------------- A ----------
async function scenarioA() {
  await signIn(admin);
  ok('admin signed in on a clean, unpublished fixture');

  await setIdentity(admin, { name: 'Integrated App', short_name: 'Integrated', description: 'An end-to-end published app.' });
  ok('identity saved through the Identity section');
  await generateIcons(admin, iconSource);
  ok('one source image generated and uploaded the 192/512/180 icon set');

  const uploaded = await designerScreenshot(admin, 'Designed 720');
  ok('screenshot designer exported, uploaded to the Media Library and added it to the draft');

  await configureAllOn(admin);
  ok('install design, landing page, QR and banner saved as a draft');

  const beforePublish = await manifest();
  assert.equal(beforePublish.status, 404, 'the draft was already public before publishing');
  ok('nothing Studio-related is public before Publish');

  const headline = await createLandingPage(admin, 'app', 'Install the example app');
  const pageId = await landingPageId(admin);
  assert.ok(pageId > 0, 'the landing page was not created');
  await publishPage(admin, pageId);
  const createdPage = await publicGet(landingPath);
  assert.equal(createdPage.status, 200, 'the created landing page is not public after publishing it');
  ok('Create landing page created a draft page and publishing that page made ' + landingPath + ' public');
  await createPage(admin, 'qr', '[pursae_web_app_qr]', 'QR shortcode');
  await createPage(admin, 'promo', '[pursae_web_app_banner]', 'Banner shortcode');
  ok('two normal pages now carry the QR and the inline banner shortcode');
  await publishAll(admin);
  ok('published once from Publish after every module was configured');

  // ------------------------------------------------ public manifest --------
  const live = await manifest();
  assert.equal(live.status, 200);
  assert.equal(live.headers['content-type'].split(';')[0], 'application/json');
  const app = live.json;
  assert.equal(app.id, '/');
  assert.equal(app.start_url, '/');
  assert.equal(app.scope, '/');
  assert.equal(app.name, 'Integrated App');
  assert.equal(app.display, 'standalone');
  for (const size of ['192x192', '512x512']) {
    assert.ok(app.icons.some(icon => icon.sizes === size), 'manifest is missing the ' + size + ' icon');
  }
  const designed = app.screenshots.find(shot => shot.src === uploaded.url);
  assert.ok(designed, 'the designer screenshot is not in the manifest');
  assert.equal(designed.sizes, '720x1280');
  assert.equal(designed.form_factor, 'narrow');
  assert.equal(designed.type, 'image/png');
  assert.equal(designed.label, 'Designed 720');
  ok('manifest is valid JSON with the published identity, icons and the designer screenshot');

  // ------------------------------------------------------ public page ------
  const home = await newPublicPage(browser, { path: '/' });
  assert.equal(home.status, 200);
  const islandData = await island(home.page);
  assert.ok(islandData, 'no Studio JSON island on the public page');
  assert.equal(islandData.design.enabled, true);
  assert.equal(islandData.promotion.enabled, true);
  assert.equal(islandData.app.name, 'Integrated App');
  assert.ok(islandData.app.screenshots.narrow.some(shot => shot.src === uploaded.url));
  const homeStyles = await home.page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => link.getAttribute('href')));
  assert.deepEqual(homeStyles.filter(href => /landing\.css|qr\.css/.test(href)), [],
    'a page without landing/QR markup requested their stylesheets: ' + JSON.stringify(homeStyles));
  assert.deepEqual(home.consoleErrors, []);
  assert.deepEqual(home.errors, []);
  ok('public / carries the island and requests no landing/QR stylesheet without that markup');

  // install dialog: click the install control and read the opened interface.
  const installControl = home.page.locator('a.pwa-install').first();
  assert.equal(await installControl.count(), 1, 'no install control on the public page');
  await home.page.click('#pwa-install-help, a.pwa-install');
  await home.page.waitForSelector('.pwa-studio-interface', { state: 'visible', timeout: 10000 });
  const dialog = home.page.locator('.pwa-studio-interface').first();
  const dialogText = await dialog.textContent();
  assert.match(dialogText, /Integrated App/);
  assert.match(dialogText, /Read the articles/);
  assert.ok(await dialog.evaluate(node => node.tagName === 'DIALOG' ? node.open : true), 'the designed interface did not open');
  ok('clicking the install control opens the designed interface with the published name and benefits');
  await home.context.close();

  // landing page created by the plugin
  const landing = await newPublicPage(browser, { path: landingPath });
  assert.equal(landing.status, 200);
  const landingHTML = await landing.page.content();
  assert.match(landingHTML, /pwa-landing/);
  assert.ok(landingHTML.includes(headline), 'the landing page does not show the headline that was saved with the created page');
  assert.equal(await landing.page.locator('.pwa-landing__qr svg').count(), 1, 'the landing QR slot did not render');
  const landingStyles = await landing.page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')].map(link => ({ href: link.getAttribute('href'), attrs: [...link.attributes].map(a => a.name) })));
  const landingSheets = landingStyles.filter(link => /\/css\/landing\.css\?ver=/.test(link.href));
  assert.equal(landingSheets.length, 1, 'landing.css is not emitted exactly once by the server: ' + JSON.stringify(landingStyles.map(s => s.href)));
  assert.ok(landingSheets[0].attrs.includes('data-pwa-landing-css'), 'the server-emitted landing.css carries no marker for the lazy fallback');
  // Compare against the version the page actually installed (the same ?ver= as
  // install.js), so the assertion also works while an older candidate is live.
  const servedPluginVersion = (landingHTML.match(/\/assets\/js\/install\.js\?ver=([^"'&]+)/) || [])[1] || pluginVersion;
  assert.ok(landingSheets[0].href.endsWith('?ver=' + servedPluginVersion), 'the landing.css URL does not carry the published plugin version: ' + landingSheets[0].href);
  // The landing page's own QR slot is styled by landing.css; qr.css belongs to
  // the [pursae_web_app_qr] shortcode and must not be requested here.
  const qrSheets = landingStyles.filter(link => /\/css\/qr\.css\?ver=/.test(link.href));
  assert.equal(qrSheets.length, 0, 'the landing page requested qr.css for its own slot');
  assert.ok(await landing.page.evaluate(() => {
    const landing = document.querySelector('link[href*="/css/landing.css"]');
    const markup = document.querySelector('.pwa-landing');
    return !!(landing && markup && (landing.compareDocumentPosition(markup) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), 'the landing stylesheet is emitted after the markup it styles');
  assert.equal(await landing.page.evaluate(() => document.querySelectorAll('link[data-pwa-landing-css]').length), 1,
    'the lazy fallback inserted a duplicate stylesheet');
  assert.deepEqual(landing.consoleErrors, []);
  assert.deepEqual(landing.errors, []);
  ok('the created /app/ page renders the landing section and QR slot with exactly one server-emitted landing.css before the markup');

  // QR decodes to the landing URL with an independent decoder (the landing slot
  // and the dedicated shortcode page must carry the same published code).
  const qrPage = await newPublicPage(browser, { path: qrPagePath });
  assert.equal(qrPage.status, 200);
  const landingSVGMarkup = await qrSVG(landing.page, '.pwa-landing__qr');
  const shortcodeSVG = await qrSVG(qrPage.page, '.pwa-qr');
  assert.equal(shortcodeSVG.replace(/aria-label="[^"]*"/, ''), landingSVGMarkup.replace(/aria-label="[^"]*"/, ''),
    'the QR shortcode page and the landing slot do not carry the same generated code');
  const qrStyles = await qrPage.page.evaluate(() => [...document.querySelectorAll('link[href*="/css/qr.css"]')].length);
  assert.equal(qrStyles, 1, 'the QR page does not emit exactly one server-side qr.css');
  await qrPage.context.close();
  const svg = landingSVGMarkup;
  const svgFile = path.join(evidence, `scenario-${scenario}-landing-qr.svg`);
  fs.writeFileSync(svgFile, svg);
  const decoded = decodeQRSVG(svgFile);
  assert.equal(decoded, landingUrl, 'the QR code does not decode to the landing URL');
  ok('zbarimg decodes the published QR to ' + landingUrl);

  // banner rules: the inline placement renders where its shortcode is, and is
  // never injected on a page that does not carry it.
  const promo = await newPublicPage(browser, { path: promoPagePath });
  assert.equal(promo.status, 200);
  await promo.page.waitForSelector('[data-pwa-promo]', { timeout: 10000 });
  const promoText = await promo.page.locator('[data-pwa-promo]').first().textContent();
  assert.match(promoText, /Install this site as an app/);
  assert.equal(await promo.page.locator('[data-pwa-promo]').count(), 1, 'more than one inline promotion surface rendered');
  await promo.context.close();
  ok('the inline banner renders once, with the published message, on the page that carries its shortcode');
  const plain = await newPublicPage(browser, { path: '/sample-page/' });
  if (plain.status === 200) {
    const inlineOnPlain = await plain.page.locator('[data-pwa-promo-inline]').count();
    assert.equal(inlineOnPlain, 0, 'the inline slot appeared on a page without the shortcode');
    ok('the inline banner does not appear on a page without its shortcode');
  }
  await plain.context.close();
  await landing.context.close();
  assert.deepEqual(adminErrors, []);
  ok('no page or console errors in the admin session');
}

// -------------------------------------------------------------- C ----------
async function scenarioC() {
  await signIn(admin);
  await setIdentity(admin, { name: 'Redesign App', short_name: 'Redesign', description: 'Published configuration A.' });
  await generateIcons(admin, iconSource);
  await designerScreenshot(admin, 'A screenshot');
  await configureAllOn(admin);
  const headlineA = await createLandingPage(admin, 'app', 'Install the example app');
  const pageIdA = await landingPageId(admin);
  assert.ok(pageIdA > 0, 'the landing page was not created');
  await publishPage(admin, pageIdA);
  await publishAll(admin);
  const islandA = (await island((await newPublicPage(browser, { path: '/' })).page));
  const landingA = await publicGet(landingPath);
  assert.ok(landingA.body.includes(headlineA), 'configuration A landing page lost its headline');
  const qrA = await landingSVG(browser);
  const manifestA = await manifest();
  ok('configuration A published across every module');

  // Draft B: change everything, save only.
  await setDesign(admin, { template: 'appstore', theme: 'dark', background: '#101010', text: '#f5f5f5', accent: '#22c55e', button: '#22c55e', button_text: '#101010', radius: '4', benefit1: 'Draft benefit' });
  await setLanding(admin, { template: 'showcase', headline: 'Draft headline', intro: 'Draft intro' });
  await setQR(admin, { target: 'home', fg: '#7c3aed', bg: '#fef3c7' });
  await setPromotion(admin, { placement: 'top', message: 'Draft invitation' });
  await designerScreenshot(admin, 'B screenshot design');
  ok('configuration B (design, landing, QR, banner, screenshot designs) saved as a draft only');

  const checkUnchanged = async (label, cacheMode) => {
    const viewer = await newPublicPage(browser, { path: '/', cache: cacheMode });
    const islandNow = await island(viewer.page);
    assert.equal(islandNow.app.name, islandA.app.name, label + ': the island changed before Publish');
    assert.deepEqual(islandNow.design, islandA.design, label + ': the published design changed before Publish');
    assert.deepEqual(islandNow.promotion, islandA.promotion, label + ': the published promotion changed before Publish');
    const landingNow = await publicGet(landingPath);
    const diff = firstDifference(normaliseHTML(landingA.body), normaliseHTML(landingNow.body));
    assert.equal(diff, null, label + ': the landing HTML changed before Publish: ' + diff);
    assert.equal(normaliseHTML(await landingSVG(browser)), normaliseHTML(qrA), label + ': the published QR SVG changed before Publish');
    const manifestNow = await manifest();
    assert.equal(manifestNow.body, manifestA.body, label + ': the public manifest changed before Publish');
    await viewer.context.close();
    ok(label + ': anonymous visitors still receive configuration A everywhere');
  };
  await checkUnchanged('cache on', 'on');
  cacheFlush();
  await checkUnchanged('cold cache', 'off');

  await publishAll(admin);
  const islandB = await island((await newPublicPage(browser, { path: '/' })).page);
  assert.equal(islandB.design.template, 'appstore', 'the published design did not switch to B after Publish');
  assert.equal(islandB.design.colors.background, '#101010');
  assert.equal(islandB.promotion.placement, 'top');
  const landingB = await publicGet(landingPath);
  assert.match(landingB.body, /Draft headline/);
  const qrB = await landingSVG(browser);
  assert.notEqual(qrB, qrA, 'the published QR SVG did not change after Publish');
  const svgFile = path.join(evidence, `scenario-${scenario}-after-publish-qr.svg`);
  fs.writeFileSync(svgFile, qrB);
  assert.equal(decodeQRSVG(svgFile), base + '/', 'the QR after Publish does not encode the new target');
  const manifestB = await manifest();
  assert.notEqual(manifestB.body, manifestA.body, 'the manifest did not change after publishing B');
  ok('after Publish and a purge, every public surface serves configuration B');
}

// -------------------------------------------------------------- D ----------
async function scenarioD() {
  await signIn(admin);
  await setIdentity(admin, { name: 'Failure App', short_name: 'Failure', description: 'Media failures.' });
  await generateIcons(admin, iconSource);
  await configureAllOn(admin);
  await publishAll(admin);
  const manifestBefore = await manifest();
  const studioBefore = studioRaw();
  const studioContentFromBefore = studioContent();
  const coreBefore = coreRaw();
  ok('a valid published app with every module on exists before the failures');

  // A successful designer run first, so the failed runs below are compared with
  // a draft that really contains a generated screenshot. "Add to draft
  // screenshots" writes the CORE draft; the Studio option is deliberately not
  // touched by it.
  await designerScreenshot(admin, 'Draft only');
  const coreAfterAdd = coreRaw();
  const studioAfterAdd = studioRaw();
  const studioContentAfterAdd = studioContent();
  assert.notEqual(coreAfterAdd, coreBefore, 'the successful designer add did not change the core draft');
  assert.equal(sameStudioContent(studioContentAfterAdd, studioContentFromBefore), true, 'a screenshot add changed the Studio content');
  if (studioAfterAdd !== studioBefore) log('note: the designer add re-serialised the empty design list (null -> []); the decoded Studio content is identical.');
  ok('a successful designer add changed only the core draft, not the Studio content');

  // 1) the media upload answers 500. The browser logs the failed request; that
  // console error is the expected result of the fault injection, not a defect.
  allowedConsoleErrors.push(/Failed to load resource.*500/);
  allowedConsoleErrors.push(/media.*500/);

  // RC.5 phase 4: the designer's one primary is "Use in my app" (export →
  // upload → add). A failure stops that line with a Retry; nothing is added and
  // neither stored option changes.
  const runUse = async label => {
    await adminStep(admin, 7);
    await admin.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
    await admin.waitForSelector('#pwa-shot-canvas', { state: 'attached', timeout: 20000 });
    await admin.waitForFunction(() => window.PursaeShotDesigner && document.querySelector('#pwa-shot-canvas')?.width >= 720, null, { timeout: 20000 });
    const posted = admin.waitForResponse(response => response.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
    await admin.click('#pwa-shot-use');
    await posted;
    await admin.waitForFunction(() => /failed|Retry|resumes/i.test(document.querySelector('#pwa-shot-use-progress')?.textContent || ''), null, { timeout: 45000 });
    const state = await admin.evaluate(() => ({
      text: document.querySelector('#pwa-shot-use-progress')?.textContent.trim() || '',
      retry: !document.querySelector('#pwa-shot-use-retry')?.hidden,
    }));
    assert.match(state.text, /failed/i, label + ': the failed upload produced no visible failure');
    assert.equal(state.retry, true, label + ': the failure offers no Retry');
    return state.text;
  };

  await admin.route('**/wp-json/wp/v2/media', route => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 500, body: '{"code":"server_error"}' });
    return route.continue();
  });
  await runUse('500 upload');
  await admin.unroute('**/wp-json/wp/v2/media');
  assert.equal(await manifest().then(r => r.body), manifestBefore.body, 'a failed upload changed the public manifest');
  assert.equal(coreRaw(), coreAfterAdd, 'a failed upload changed the core draft');
  assert.equal(sameStudioContent(studioContent(), studioContentAfterAdd), true, 'a failed upload changed the Studio content');
  ok('a 500 media upload fails visibly with a Retry, keeps the public manifest and both stored options unchanged');

  // 2) a truncated response: the browser sees a 201 with a body that stops
  //    mid-JSON, so the upload cannot be confirmed.
  await admin.route('**/wp-json/wp/v2/media', route => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{"id":' });
    }
    return route.continue();
  });
  await runUse('truncated upload');
  await admin.unroute('**/wp-json/wp/v2/media');
  assert.equal(await manifest().then(r => r.body), manifestBefore.body, 'a truncated upload changed the public manifest');
  assert.equal(coreRaw(), coreAfterAdd, 'a truncated upload changed the core draft');
  assert.equal(sameStudioContent(studioContent(), studioContentAfterAdd), true, 'a truncated upload changed the Studio content');
  ok('a truncated media response fails visibly and changes neither stored option');

  // 3) a failed second write (Studio) at publish: covered by the Go test, cited
  //    here because it cannot be produced from the browser.
  log('cite: TestPublishOrderWritesCoreBeforeStudio (studio_test.go) injects a failing Studio write and proves the core state is written first and the Studio value is left untouched.');
  const publishTest = execFileSync(process.env.GO || 'go', ['test', '-run', 'TestPublishOrderWritesCoreBeforeStudio', '-count=1', './'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GOFLAGS: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  ok('the Go publish tests that cover a failed second write pass in this tree');
  assert.match(publishTest, /^ok/m);
}

// -------------------------------------------------------------- E ----------
async function scenarioE() {
  // The stock fixture starts with Pursae Cache installed but disabled; this is
  // the documented admin switch, set through the CLI on the disposable fixture.
  cli(['option', 'update', 'wpgo_cache_enabled', '1']);
  cacheFlush();
  const enabled = await publicGet('/');
  assert.equal(enabled.status, 200);

  // All media work happens BEFORE the page is warmed: an icon upload purges the
  // page cache on this host, so warming after it is what makes the stale-page
  // case reproducible (the publish itself does not purge).
  await signIn(admin);
  await setIdentity(admin, { name: 'Cached App', short_name: 'Cached', description: 'Stale page evidence.' });
  await generateIcons(admin, iconSource);
  cacheFlush();

  const warm = await publicGet('/');
  assert.match(String(warm.headers['x-wpgo-cache'] || ''), /miss/i, 'the first request after a flush must be a miss');
  const hit = await publicGet('/');
  assert.match(String(hit.headers['x-wpgo-cache'] || ''), /hit/i, 'the page cache did not serve a hit (x-wpgo-cache=' + hit.headers['x-wpgo-cache'] + ')');
  assert.ok(!/rel="manifest"/.test(hit.body), 'the warmed unpublished page already carries a manifest link');
  ok('Pursae Cache is on and public / was warmed while the app was unpublished');

  // The blocked purge is a fault injected on purpose; its 500 is the expected
  // console error, not a defect.
  allowedConsoleErrors.push(/Failed to load resource.*500/);
  await admin.route(purgeRoute, route => route.fulfill({ status: 500, body: '{"code":"purge_blocked"}' }));
  await publish(admin, { flush: false });
  await admin.unroute(purgeRoute);
  ok('published while the automatic cache purge was blocked (route answered 500)');

  const cached = await publicGet('/');
  assert.match(String(cached.headers['x-wpgo-cache'] || ''), /hit/i, 'the page was not served from the cache (x-wpgo-cache=' + cached.headers['x-wpgo-cache'] + ')');
  assert.ok(!/rel="manifest"/.test(cached.body), 'the cached page already carries the newly published manifest link');
  ok('the page cache still serves the pre-publication HTML (cache hit, no manifest link)');

  const liveManifest = await manifest();
  assert.equal(liveManifest.status, 200, 'the manifest endpoint (no-store) is not fresh');
  ok('the manifest endpoint itself is fresh (no-store), so only the page is stale');

  // The admin live check runs the same requests from the administrator session.
  await adminStep(admin, 5);
  await admin.waitForSelector('#pwa-live-check', { state: 'visible' });
  await admin.click('#pwa-live-check');
  await admin.waitForFunction(() => {
    const panel = document.querySelector('[data-pwa-live-check]');
    return panel && /manifest link|purge|cached/i.test(panel.textContent || '');
  }, null, { timeout: 60000 });
  const liveText = await admin.textContent('[data-pwa-live-check]');
  assert.match(liveText, /manifest link|purge/i, 'the live check did not report the stale page: ' + liveText);
  ok('the live manifest checker detects the stale page after publishing with the purge blocked');

  // Operator recovery: the fixture equivalent of Pursae Cache → Purge All.
  cacheFlush();
  const fresh = await publicGet('/');
  assert.match(fresh.body, /rel="manifest"/, 'the purge did not refresh the cached page');
  assert.match(String(fresh.headers['x-wpgo-cache'] || ''), /miss/i, 'the refreshed page was not regenerated (x-wpgo-cache=' + fresh.headers['x-wpgo-cache'] + ')');
  await adminStep(admin, 5);
  await admin.waitForSelector('#pwa-live-check', { state: 'visible' });
  await admin.click('#pwa-live-check');
  await admin.waitForFunction(() => {
    const panel = document.querySelector('[data-pwa-live-check]');
    return panel && /no manifest link|purge the cache/i.test(panel.textContent || '') === false
      && /links the published manifest/i.test(panel.textContent || '');
  }, null, { timeout: 60000 });
  ok('after the purge the live check reports a fresh, matching site');
  log('note: this evidence covers the host page cache only; no CDN behaviour is claimed.');
}

// -------------------------------------------------------------- F ----------
async function scenarioF() {
  await signIn(admin);
  await setIdentity(admin, { name: 'Prompt App', short_name: 'Prompt', description: 'Browser prompt behaviour.' });
  await generateIcons(admin, iconSource);
  await configureAllOn(admin);
  await publishAll(admin);
  ok('a published app with the designed interface exists');

  // 1) synthetic beforeinstallprompt: the native flow records and uses it.
  //    The event is dispatched AFTER load so install.js has registered its
  //    listener; a real browser fires it after the page has loaded.
  const withPrompt = await newPublicPage(browser, { path: '/' });
  await withPrompt.page.evaluate(() => {
    window.__installEvents = [];
    window.addEventListener('beforeinstallprompt', () => window.__installEvents.push(true));
    const event = new Event('beforeinstallprompt');
    event.prompt = () => { window.__installPromptCalled = (window.__installPromptCalled || 0) + 1; return Promise.resolve(); };
    event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
    const preventDefault = event.preventDefault.bind(event);
    event.preventDefault = () => { window.__installPrevented = true; preventDefault(); };
    window.dispatchEvent(event);
  });
  await withPrompt.page.click('a.pwa-install');
  await withPrompt.page.waitForSelector('.pwa-studio-interface', { state: 'visible' });
  const installButton = withPrompt.page.locator('.pwa-studio-interface [data-pwa-studio-install], .pwa-studio-interface button.button-primary').first();
  assert.equal(await installButton.count(), 1, 'the designed interface has no install action');
  await installButton.click();
  await withPrompt.page.waitForTimeout(500);
  const installState = await withPrompt.page.evaluate(() => ({
    events: window.__installEvents.length,
    prompts: window.__installPromptCalled || 0,
    prevented: !!window.__installPrevented,
  }));
  assert.equal(installState.events, 1, 'the synthetic install event was not observed');
  assert.equal(installState.prevented, true, 'the plugin did not intercept the browser prompt');
  assert.equal(installState.prompts, 1, 'the native prompt was not called exactly once from the install click');
  ok('with a beforeinstallprompt event the install click uses the native prompt exactly once');
  await withPrompt.context.close();

  // 2) no event at all (Safari/Firefox shape): honest manual instructions.
  const noPrompt = await newPublicPage(browser, { path: '/' });
  await noPrompt.page.click('a.pwa-install');
  await noPrompt.page.waitForSelector('.pwa-studio-interface', { state: 'visible' });
  const manual = await noPrompt.page.locator('.pwa-studio-interface').first().textContent();
  assert.match(manual, /How to install|Add to Home Screen|menu/i, 'no manual instructions without an install event');
  const called = await noPrompt.page.evaluate(() => window.__installPromptCalled || 0);
  assert.equal(called, 0, 'a prompt was called although the browser sent no install event');
  ok('without an install event the interface shows manual instructions and never calls prompt()');
  await noPrompt.context.close();

  // 3) Firefox: only if the browser is already installed locally.
  let firefox = null;
  try { firefox = await playwright.firefox.launch(); } catch (error) {
    log('firefox: not installed locally (' + String(error).split('\n')[0] + '); not downloaded, reported as not run.');
  }
  if (firefox) {
    const context = await firefox.newContext();
    const page = await context.newPage();
    await page.goto(base + '/', { waitUntil: 'load' });
    await page.click('a.pwa-install');
    await page.waitForSelector('.pwa-studio-interface', { state: 'visible' });
    const text = await page.locator('.pwa-studio-interface').first().textContent();
    assert.match(text, /How to install|menu/i, 'Firefox did not receive manual instructions');
    ok('Firefox (Playwright) shows manual instructions and no prompt');
    await context.close();
    await firefox.close();
  } else {
    log('firefox: SKIPPED (not cached locally; the harness does not download browsers).');
  }
}

// -------------------------------------------------------------- G ----------
async function scenarioG() {
  await signIn(admin);
  await setIdentity(admin, { name: 'Module App', short_name: 'Module', description: 'Module isolation.' });
  await generateIcons(admin, iconSource);
  await configureAllOn(admin);
  // RC.5: the Share screens render the real page inside the Site Preview, so the
  // all-on state needs the page it names (rc.4 configured the path alone).
  await createLandingPage(admin, 'app', 'Install the example app');
  const landingPage = await landingPageId(admin);
  assert.ok(landingPage > 0, 'the landing page was not created');
  await publishPage(admin, landingPage);
  await createPage(admin, 'qr', '[pursae_web_app_qr]', 'QR shortcode');
  await createPage(admin, 'promo', '[pursae_web_app_banner]', 'Banner shortcode');
  await publishAll(admin);
  const allOn = await manifest();
  assert.equal(allOn.status, 200);
  ok('every module published once as the baseline');

  const modules = {
    design: async () => setDesign(admin, { enabled: false }),
    landing: async () => setLanding(admin, { enabled: false }),
    qr: async () => setQR(admin, { enabled: false }),
    promotion: async () => setPromotion(admin, { enabled: false }),
  };
  for (const [name, disable] of Object.entries(modules)) {
    await disable();
    await publishAll(admin);
    const live = await manifest();
    assert.equal(live.status, 200, name + ': the core manifest stopped working');
    assert.equal(live.json.id, '/', name + ': the identity changed');
    assert.ok(live.json.icons.length >= 2, name + ': the icons disappeared');
    const home = await newPublicPage(browser, { path: '/' });
    const installLink = await home.page.locator('a.pwa-install').count();
    assert.ok(installLink >= 1, name + ': the install button disappeared');
    const islandNow = await island(home.page);
    if (name === 'design') assert.equal(islandNow?.design?.enabled, false, 'design off was not published');
    if (name === 'promotion') assert.equal(islandNow?.promotion?.enabled, false, 'promotion off was not published');
    if (name === 'landing') {
      const off = await publicGet(landingPath);
      assert.ok(!/pwa-landing/.test(off.body), 'the landing section still rendered after it was disabled');
    }
    if (name === 'qr') {
      const off = await publicGet(qrPagePath);
      assert.ok(!/class="pwa-qr"/.test(off.body), 'a QR code still rendered after the module was disabled');
      assert.ok(!/qr\.css/.test(off.body), 'qr.css is still referenced after the module was disabled');
    }
    await home.context.close();
    ok('disabling ' + name + ' keeps the core app, its manifest and the install button working');
    // Restore the module for the next iteration.
    if (name === 'design') await setDesign(admin, { enabled: true });
    if (name === 'landing') await setLanding(admin, { enabled: true });
    if (name === 'qr') await setQR(admin, { enabled: true });
    if (name === 'promotion') await setPromotion(admin, { enabled: true });
    await publishAll(admin);
  }

  // Screenshot designs have no public surface: changing them is a draft-only
  // edit and must not change one public byte.
  const beforeDesigns = await manifest();
  const beforeHome = await newPublicPage(browser, { path: '/' });
  const beforeIsland = JSON.stringify(await island(beforeHome.page));
  await beforeHome.context.close();
  await adminStep(admin, 7);
  // The editor is opened from a gallery card; add one through the Media Library
  // if this scenario has not created a screenshot yet (scenario G only needs a
  // design to edit).
  if (!(await admin.locator('#pwa-gallery [data-pwa-shot]').count())) {
    await addGalleryScreenshot(admin);
    await adminStep(admin, 7);
  }
  await admin.evaluate(() => globalThis.PursaeShots?.group('mobile'));
  await admin.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
  // A real edit of a saved design (radius), then the editor's own draft save
  // (the focused workspace covers the global action bar).
  await admin.waitForSelector('#pwa-shot-canvas', { state: 'attached', timeout: 20000 });
  await admin.waitForFunction(() => document.querySelector('#pwa-admin-screen')?.dataset.pwaWorkspace === 'editor', null, { timeout: 20000 });
  await admin.waitForFunction(() => !!window.PursaeShotDesigner?.state()?.activeId, null, { timeout: 20000 });
  // The inspector shows only the selected object, so the frame radius lives
  // behind the frame object tab (RC.5 phase 4).
  await admin.evaluate(() => document.querySelector('[data-pwa-object-tab="frame"]').click());
  await admin.waitForFunction(() => !document.querySelector('[data-pwa-object-panel="frame"]')?.hidden, null, { timeout: 10000 });
  await admin.fill('#pwa_shot_radius', '21');
  await adminShotDesignSave(admin);
  const afterDesigns = await manifest();
  assert.equal(afterDesigns.body, beforeDesigns.body, 'a screenshot-design change reached the public manifest');
  assert.equal(JSON.stringify(await island((await newPublicPage(browser, { path: '/' })).page)), beforeIsland, 'a screenshot-design change reached the public island');
  ok('changing the screenshot designs leaves the public manifest and island byte-identical');
}

async function adminShotDesignSave(page) {
  // RC.5 phase 4: the focused editor owns its own Save draft (the global action
  // bar is covered by the workspace); it posts the same pwa_action=save.
  const button = page.locator('#pwa-shot-save-draft').first();
  assert.equal(await button.count(), 1, 'the editor has no Save draft control');
  const posted = page.waitForResponse(response => response.request().method() === 'POST', { timeout: 30000 }).catch(() => null);
  await button.click();
  await posted;
  await page.waitForLoadState('load');
  await page.waitForTimeout(400);
}

// -------------------------------------------------------------- H ----------
async function scenarioH() {
  await signIn(admin);
  await setIdentity(admin, { name: 'Recovery App', short_name: 'Recovery', description: 'Corrupt Studio option.' });
  await generateIcons(admin, iconSource);
  await configureAllOn(admin);
  await publishAll(admin);
  const coreBefore = coreRaw();
  const manifestBefore = await manifest();
  ok('a valid published app with a valid Studio option exists');

  const cases = [
    {
      label: 'invalid JSON',
      // The CLI validates a value against the *stored* type, so the option is
      // first turned into a plain string (what a failed third-party write or a
      // manual restore can leave behind), then the invalid JSON is stored raw.
      prepare: () => cli(['option', 'update', studioOption, JSON.stringify('corrupt')]),
      value: '{not json',
    },
    { label: 'wrong studio_schema', value: JSON.stringify({ schema: 99, draft: { design: { enabled: true } }, live: { design: { enabled: true } } }) },
    { label: 'oversized option', value: JSON.stringify({ schema: 1, draft: {}, live: {}, filler: 'x'.repeat(70000) }) },
  ];
  for (const entry of cases) {
    if (entry.prepare) entry.prepare();
    cli(['option', 'update', studioOption, entry.value]);
    // A JSON value is re-serialised by the CLI (key order), a plain string is
    // stored byte for byte; both are compared for what they mean, not for the
    // order the CLI happened to write.
    const storedRaw = optionRaw(studioOption);
    const storedValue = (() => { try { return JSON.parse(storedRaw); } catch { return storedRaw; } })();
    const intended = (() => { try { return JSON.parse(entry.value); } catch { return entry.value; } })();
    assert.deepEqual(storedValue, intended, entry.label + ': the CLI did not store the intended value');
    const home = await newPublicPage(browser, { path: '/' });
    assert.equal(home.status, 200, entry.label + ': the public site stopped serving');
    const stillThere = await home.page.evaluate(() => !!document.querySelector('link[rel="manifest"]'));
    assert.ok(stillThere, entry.label + ': the core manifest link disappeared');
    assert.equal(await home.page.locator('#pwa-studio-data').count(), 0, entry.label + ': a Studio island was emitted from a corrupt option');
    assert.equal(await home.page.locator('.pwa-landing').count(), 0, entry.label + ': landing markup rendered from a corrupt option');
    assert.deepEqual(home.consoleErrors, [], entry.label + ': the public page logged console errors');
    assert.deepEqual(home.errors, [], entry.label + ': the public page threw');
    await home.context.close();
    const live = await manifest();
    assert.equal(live.status, 200, entry.label + ': the manifest is not served');
    assert.equal(live.body, manifestBefore.body, entry.label + ': the core manifest changed');
    assert.equal(coreRaw(), coreBefore, entry.label + ': the core option changed');
    ok(entry.label + ': the public site serves the core app with Studio off and no errors');

    // The admin shows a clear error and does not overwrite the raw value.
    await adminStep(admin, 0);
    // The plugin reports an unreadable Studio option as a host admin notice (the
    // same channel as a save result), inside the Web App page.
    const alertText = (await admin.locator('.notice, .pwa-alert, [role="alert"]').allTextContents()).join(' | ');
    assert.match(alertText, /Studio|read|could not|invalid/i, entry.label + ': the admin shows no Studio error notice: ' + alertText);
    assert.deepEqual((() => { try { return JSON.parse(optionRaw(studioOption)); } catch { return optionRaw(studioOption); } })(), intended,
      entry.label + ': the admin overwrote the corrupt raw value');
    ok(entry.label + ': the admin reports the problem and leaves the stored raw value untouched');
  }

  // Restart the server mid-session: the admin session survives, the public
  // surfaces keep working and the Studio option is read again on the new process.
  const fixtureDir = process.env.PWA_FIXTURE_DIR;
  assert.ok(fixtureDir, 'PWA_FIXTURE_DIR is required for the restart step');
  execFileSync(path.join(root, 'tests/release/fixture.sh'), ['restart', fixtureDir], {
    env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const afterRestart = await newPublicPage(browser, { path: '/' });
  assert.equal(afterRestart.status, 200, 'the public site did not survive the restart');
  assert.ok(await afterRestart.page.evaluate(() => !!document.querySelector('link[rel="manifest"]')), 'the manifest link disappeared after the restart');
  assert.equal(await afterRestart.page.locator('#pwa-studio-data').count(), 0, 'the corrupt option started rendering after the restart');
  await afterRestart.context.close();
  ok('a server restart mid-session keeps the public core app working and Studio off');

  // Explicit reset through the CLI (what the admin "Reset to defaults" writes)
  // restores a readable option and the modules stay off until published again.
  cli(['option', 'update', studioOption, JSON.stringify({ schema: 1, draft: {}, live: null })]);
  const reset = await newPublicPage(browser, { path: '/' });
  assert.equal(await reset.page.locator('#pwa-studio-data').count(), 0, 'the default studio option emitted an island');
  assert.ok(await reset.page.evaluate(() => !!document.querySelector('link[rel="manifest"]')));
  await reset.context.close();
  ok('an explicit reset stores a readable default and the public site stays a core-only app');
}

const table = {
  A: scenarioA,
  C: scenarioC,
  D: scenarioD,
  E: scenarioE,
  F: scenarioF,
  G: scenarioG,
  H: scenarioH,
};

try {
  await table[scenario]();
  assert.deepEqual(adminErrors, [], 'the admin session logged errors');
  console.log(JSON.stringify({ scenario, checks, passed: checks, failed: 0 }));
} catch (error) {
  console.log(JSON.stringify({ scenario, checks, passed: checks, failed: 1, error: String(error && error.message || error) }));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
