// Real-browser regression run for the defects found by the rc.3 post-tag audit
// (pursae-build-scratch/audit-rc3/designer.md). One real Chromium instance on a
// disposable local Pursae fixture; nothing here inspects the source code, only
// what the shipped package does in a browser.
//
// Covered, in the auditor's own order:
//   D1  a shared ImageBitmap closed while still cached (re-pick, duplicate+delete)
//   D5  a valid JPEG whose frame header lies beyond the first 64 KiB
//   D6  "Retry" after a failed batch add completes the add
//   D2  beforeinstallprompt is only intercepted when a consumer will show
//   D3  the floating placement installs/explains with the design module off
//   D4  the manual-help fallback keeps the install control and can be retried
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, PWA_CHROMIUM,
//      PLAYWRIGHT_MODULE (optional), SCRATCH (optional; defaults to .build/).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const base = process.env.PWA_TEST_URL;
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
for (const [key, value] of Object.entries({ PWA_TEST_URL: base, PWA_TEST_USER: user, PWA_TEST_PASSWORD: password })) {
  assert.ok(value, key + ' is required');
}
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');

const scratch = process.env.SCRATCH || fs.mkdtempSync(path.join(root, '.build', 'regression-rc4-'));
fs.mkdirSync(scratch, { recursive: true });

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
const ok = label => { checks += 1; console.log(`ok ${checks} - ${label}`); };
// REGRESSION_ONLY=D1,D5 runs just those sections. Used to record one fail-before
// observation per defect without aborting at the first assertion.
const only = (process.env.REGRESSION_ONLY || '').split(',').map(item => item.trim()).filter(Boolean);
const run = name => !only.length || only.includes(name);

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const ADMIN = '/wp-admin/admin?page=pursae-web-app';

// ---------------------------------------------------------------- admin ------
const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const admin = await adminContext.newPage();
const adminErrors = [];
admin.on('pageerror', error => adminErrors.push(String(error)));

async function signIn(page) {
  await page.goto(base + '/wp-login', { waitUntil: 'load' });
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + ADMIN, { waitUntil: 'load' });
  await page.waitForSelector('#pwa-admin-screen');
}
async function adminStep(step) {
  await admin.goto(base + ADMIN + (step === undefined ? '' : '&step=' + step), { waitUntil: 'load' });
  await admin.waitForSelector('#pwa-admin-screen');
}
async function purge() {
  return admin.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/pursae/v1/cache/purge', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
      body: JSON.stringify({ all: true }),
    });
    return response.status;
  });
}
async function saveTab() {
  const save = admin.locator('button[name="pwa_action"][value="save"]').first();
  if (await save.isDisabled()) return 'unchanged';
  await Promise.all([admin.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), save.click()]);
  const alert = admin.locator('.pwa-alert.pwa-error');
  if (await alert.count()) return 'refused: ' + (await alert.first().innerText()).slice(0, 200);
  return 'saved';
}
async function publish() {
  await adminStep(5);
  const button = admin.locator('button[name="pwa_action"][value="publish"]').first();
  if (!(await button.count()) || await button.isDisabled()) { await purge(); return 'nothing-pending'; }
  await Promise.all([admin.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), button.click()]);
  await admin.waitForSelector('#pwa-admin-screen');
  // RC.5: never publishes straight from a screen — one review sheet first.
  if (await admin.locator('#pwa-review').count()) {
    await Promise.all([admin.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), admin.click('#pwa-review .button-primary')]);
    await admin.waitForSelector('#pwa-admin-screen');
  }
  await purge();
  return 'published';
}

const promotionDefaults = {
  enabled: true, placement: 'bottom', delay_s: 0, min_pageviews: 0, min_visits: 0,
  devices: 'all', only_native: false, include: [], exclude: [], cooldown_days: 0,
  max_impressions: 20, dismiss_action: 'cooldown', design: false,
};
async function configure(overrides = {}) {
  const v = Object.assign({}, promotionDefaults, overrides);
  // RC.5 phase 3 merged Installation: the mode is the two choice cards, which map
  // onto design.enabled (no new stored field).
  await adminStep(6);
  await admin.waitForSelector('#pwa-install-mode input[name="design_enabled"]', { timeout: 15000 });
  await admin.check(`#pwa-install-mode input[name="design_enabled"][value="${v.design ? 1 : 0}"]`);
  const designSave = await saveTab();
  await adminStep(10);
  await ensureShareEditor(admin, '#pwa-promotion-admin');
  await admin.waitForSelector('#pwa-promotion-admin');
  await admin.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  await admin.setChecked('#pwa_promotion_enabled', v.enabled);
  await admin.check(`input[name="promotion_placement"][value="${v.placement}"]`);
  await admin.selectOption('#pwa_promotion_opens_template', 'minimal');
  await admin.fill('#pwa_promotion_message', '');
  await admin.fill('#pwa_promotion_delay', String(v.delay_s));
  await admin.fill('#pwa_promotion_min_pageviews', String(v.min_pageviews));
  await admin.fill('#pwa_promotion_min_visits', String(v.min_visits));
  await admin.selectOption('#pwa_promotion_devices', v.devices);
  await admin.setChecked('#pwa_promotion_only_native', v.only_native);
  await admin.fill('#pwa_promotion_include_paths', v.include.join('\n'));
  await admin.fill('#pwa_promotion_exclude_paths', v.exclude.join('\n'));
  await admin.fill('#pwa_promotion_cooldown', String(v.cooldown_days));
  await admin.fill('#pwa_promotion_max_impressions', String(v.max_impressions));
  await admin.selectOption('#pwa_promotion_dismiss_action', v.dismiss_action);
  const promoSave = await saveTab();
  const pub = await publish();
  return { designSave, promoSave, pub };
}

async function visit(target, { viewport = { width: 1280, height: 900 }, init = null } = {}) {
  const context = await browser.newContext({ viewport });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  await page.goto(base + target, { waitUntil: 'load' });
  return { context, page, errors, consoleErrors };
}

// The audit fired a synthetic beforeinstallprompt: the only contract it needs is
// that preventDefault() suppresses Chromium's own install promotion.
const triggerPrompt = page => page.evaluate(() => {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  event.prompt = () => { window.__promptCalls = (window.__promptCalls || 0) + 1; return Promise.resolve(); };
  event.userChoice = Promise.resolve({ outcome: 'dismissed' });
  window.dispatchEvent(event);
  return {
    defaultPrevented: event.defaultPrevented,
    controllerState: window.PursaeWebApp ? window.PursaeWebApp.state() : 'no-controller',
    installLinks: [...document.querySelectorAll('a.pwa-install')].filter(a => !a.hidden).length,
    surface: !!document.querySelector('[data-pwa-promo]'),
  };
});
const storedState = (overrides = {}) => JSON.stringify(Object.assign({
  views: 5, visits: 5, impressions: 0, dismissedUntil: 0, never: false, lastSession: 0, installed: false,
}, overrides));
const withStore = state => `try { localStorage.setItem('pwa-studio-promo-v1', ${JSON.stringify(state)}); } catch (e) {}`;

const results = [];
const note = (name, data) => {
  results.push({ name, data });
  console.log(`# ${name}: ${JSON.stringify(data)}`);
};

try {
  await signIn(admin);

  // ==================================================================== D4 ====
  // The manual-help fallback must never remove the only install control.
  if (run('D4')) {
  console.log('# D4 help-asset fallback');
  {
    const entry = await visit('/');
    await entry.page.waitForSelector('a.pwa-install');
    await entry.page.route('**/install-help.js*', route => route.abort());
    await entry.page.click('a.pwa-install');
    await entry.page.waitForFunction(
      () => !!document.querySelector('[data-pwa-help-note]') || !document.querySelector('a.pwa-install'),
      null, { timeout: 8000 },
    ).catch(() => null);
    const failed = await entry.page.evaluate(() => ({
      installLink: document.querySelectorAll('a.pwa-install').length,
      note: document.querySelector('[data-pwa-help-note]')?.textContent.trim() || '',
      role: document.querySelector('[data-pwa-help-note]')?.getAttribute('role') || '',
      dialogs: document.querySelectorAll('dialog[open]').length,
    }));
    note('D4 failed asset', failed);
    assert.equal(failed.installLink, 1, 'a failed help asset removed the install control');
    assert.equal(failed.role, 'status', 'the fallback is not announced');
    assert.match(failed.note, /could not be loaded/i);
    assert.equal(failed.dialogs, 0);
    // The control is still a real trigger: once the asset answers, a click opens help.
    await entry.page.unroute('**/install-help.js*');
    await entry.page.click('a.pwa-install');
    await entry.page.waitForSelector('dialog.pwa-help[open]', { timeout: 8000 });
    assert.equal(await entry.page.locator('dialog.pwa-help[open]').count(), 1, 'the retried click did not open the help dialog');
    await entry.context.close();
    ok('D4: a failed help asset keeps the link clickable and retries into the dialog');
  }
  {
    const entry = await visit('/');
    await entry.page.waitForSelector('a.pwa-install');
    await entry.page.route('**/install-help.js*', async route => {
      await new Promise(resolve => setTimeout(resolve, 4000));
      await route.continue();
    });
    await entry.page.click('a.pwa-install');
    await entry.page.waitForTimeout(1500);
    const early = await entry.page.evaluate(() => ({ link: document.querySelectorAll('a.pwa-install').length, dialogs: document.querySelectorAll('dialog[open]').length }));
    await entry.page.waitForFunction(
      () => !!document.querySelector('[data-pwa-help-note]') || !document.querySelector('a.pwa-install'),
      null, { timeout: 8000 },
    ).catch(() => null);
    const afterWait = await entry.page.evaluate(() => ({
      link: document.querySelectorAll('a.pwa-install').length,
      note: !!document.querySelector('[data-pwa-help-note]'),
      dialogs: document.querySelectorAll('dialog[open]').length,
    }));
    await entry.page.waitForTimeout(3000);
    const late = await entry.page.evaluate(() => ({
      link: document.querySelectorAll('a.pwa-install').length,
      helpLoaded: !!window.PursaeInstallHelp,
      dialogs: document.querySelectorAll('dialog[open]').length,
    }));
    note('D4 slow asset', { early, afterWait, late });
    assert.equal(early.link, 1, 'a slow asset destroyed the control before the timeout');
    assert.equal(afterWait.link, 1, 'the slow asset replaced the control at the timeout');
    assert.equal(late.helpLoaded, true, 'the late asset never loaded');
    assert.equal(late.dialogs, 0, 'a late asset opened a dialog automatically');
    await entry.page.click('a.pwa-install');
    await entry.page.waitForSelector('dialog.pwa-help[open]', { timeout: 8000 });
    assert.equal(await entry.page.locator('dialog.pwa-help[open]').count(), 1, 'the next click did not use the late asset');
    await entry.context.close();
    ok('D4: a slow (4 s) help asset keeps the control and opens on the next click');
  }
  {
    const entry = await visit('/');
    await entry.page.waitForSelector('a.pwa-install');
    let pending = null;
    await entry.page.route('**/install-help.js*', route => { pending = route; });
    await entry.page.click('a.pwa-install');
    await entry.page.waitForFunction(
      () => !!document.querySelector('[data-pwa-help-note]') || !document.querySelector('a.pwa-install'),
      null, { timeout: 8000 },
    ).catch(() => null);
    const hung = await entry.page.evaluate(() => ({
      link: document.querySelectorAll('a.pwa-install').length,
      note: document.querySelector('[data-pwa-help-note]')?.textContent.trim() || '',
    }));
    note('D4 hung asset', hung);
    assert.equal(hung.link, 1, 'a hung help asset removed the control');
    // Closing the hung request and retrying must recover.
    if (pending) await pending.abort().catch(() => {});
    await entry.page.unroute('**/install-help.js*');
    await entry.page.click('a.pwa-install');
    await entry.page.waitForSelector('dialog.pwa-help[open]', { timeout: 8000 });
    assert.equal(await entry.page.locator('dialog.pwa-help[open]').count(), 1, 'the retry after a hung asset did not open help');
    await entry.context.close();
    ok('D4: a hung help asset leaves a retryable control');
  }
  }

  // ==================================================================== D2 ====
  if (run('D2')) {
  console.log('# D2 beforeinstallprompt gating');
  const stateCases = [
    ['never', storedState({ never: true })],
    ['cooldown', storedState({ dismissedUntil: Date.now() + 86400000 })],
    ['impressions', storedState({ impressions: 3 })],
    ['views', storedState({ views: 0 })],
    ['visits', storedState({ visits: 0 })],
  ];

  // Config: one set of counters that makes every stored-state case a definite
  // rejection while a returning visitor (4 views / 4 visits before this view)
  // is still eligible. It avoids a separate publish per rule.
  note('D2 config eligible', await configure({ min_pageviews: 5, min_visits: 5, max_impressions: 3 }));
  {
    const entry = await visit('/regression-plain/', { init: withStore(storedState({ views: 4, visits: 4 })) });
    await entry.page.waitForSelector('[data-pwa-promo]', { timeout: 8000 });
    const result = await triggerPrompt(entry.page);
    note('D2 eligible page', result);
    assert.equal(result.defaultPrevented, true, 'an eligible page lost the browser event');
    assert.equal(result.surface, true, 'the eligible banner did not show');
    await entry.context.close();
    ok('D2: an eligible page keeps the event and shows the banner');
  }
  {
    const entry = await visit('/');
    await entry.page.waitForSelector('a.pwa-install');
    const result = await triggerPrompt(entry.page);
    note('D2 link page', result);
    assert.equal(result.defaultPrevented, true, 'a page with an install link lost the event');
    await entry.context.close();
    ok('D2: a page with an install link keeps the event');
  }
  for (const [label, state] of stateCases) {
    const entry = await visit('/regression-plain/', { init: withStore(state) });
    await entry.page.waitForTimeout(800);
    const result = await triggerPrompt(entry.page);
    await entry.page.waitForTimeout(1200);
    const later = await entry.page.evaluate(() => ({
      surface: !!document.querySelector('[data-pwa-promo]'),
      controls: document.querySelectorAll('a.pwa-install, [data-pwa-promo-install], [data-pwa-promo-open]').length,
    }));
    note('D2 stored ' + label, { result, later });
    assert.equal(result.defaultPrevented, false, label + ': the browser install UI was suppressed');
    assert.equal(later.surface, false, label + ': a banner appeared');
    assert.equal(later.controls, 0, label + ': an install control appeared');
    await entry.context.close();
  }
  ok('D2: never, cooldown, impression, view and visit ineligibility leave the browser UI intact');
  {
    const entry = await visit('/checkout/');
    await entry.page.waitForTimeout(800);
    const result = await triggerPrompt(entry.page);
    note('D2 hard-excluded path', result);
    assert.equal(result.defaultPrevented, false, 'a hard-excluded path suppressed the browser install UI');
    await entry.context.close();
    ok('D2: the hard-excluded /checkout/ path leaves the browser UI intact');
  }

  // Config: excludes /regression-excluded, includes /members only.
  note('D2 config paths', await configure({ include: ['/members'], exclude: ['/regression-excluded'] }));
  for (const target of ['/regression-plain/', '/regression-excluded/']) {
    const entry = await visit(target);
    await entry.page.waitForTimeout(800);
    const result = await triggerPrompt(entry.page);
    note('D2 path rule ' + target, result);
    assert.equal(result.defaultPrevented, false, `${target}: the browser install UI was suppressed`);
    await entry.context.close();
  }
  ok('D2: include-path miss and exclude-path match leave the browser UI intact');

  // Config: mobile only, viewed on a wide screen.
  note('D2 config device', await configure({ devices: 'mobile' }));
  {
    const entry = await visit('/regression-plain/', { viewport: { width: 1280, height: 900 } });
    await entry.page.waitForTimeout(800);
    const result = await triggerPrompt(entry.page);
    note('D2 device mismatch', result);
    assert.equal(result.defaultPrevented, false, 'a device mismatch suppressed the browser install UI');
    await entry.context.close();
  }
  ok('D2: a device mismatch leaves the browser UI intact');

  // Config: inline placement on a page without the shortcode slot.
  note('D2 config inline', await configure({ placement: 'inline' }));
  {
    const entry = await visit('/regression-plain/');
    await entry.page.waitForTimeout(800);
    const result = await triggerPrompt(entry.page);
    note('D2 inline without slot', result);
    assert.equal(result.defaultPrevented, false, 'an inline placement without a slot suppressed the browser install UI');
    await entry.context.close();
  }
  ok('D2: inline placement without a slot leaves the browser UI intact');
  }

  // ==================================================================== D3 ====
  if (run('D3')) {
  console.log('# D3 floating placement with the design module off');
  note('D3 config floating', await configure({ placement: 'floating' }));
  {
    const entry = await visit('/regression-plain/');
    await entry.page.waitForSelector('[data-pwa-promo="floating"]', { timeout: 8000 });
    await entry.page.click('[data-pwa-promo-open]');
    await entry.page.waitForTimeout(800);
    const expanded = await entry.page.evaluate(() => ({
      expand: !!document.querySelector('[data-pwa-promo] [data-pwa-promo-expand]:not([hidden])'),
      manual: !!document.querySelector('[data-pwa-promo] [data-pwa-promo-manual]:not([hidden])'),
      install: !!document.querySelector('[data-pwa-promo] [data-pwa-promo-install]'),
      dialogs: document.querySelectorAll('dialog[open], [aria-modal="true"]').length,
    }));
    note('D3 floating no prompt', expanded);
    assert.equal(expanded.expand, true, 'the floating fallback panel did not open');
    assert.equal(expanded.manual, true, 'the manual steps are not visible');
    assert.equal(expanded.install, true, 'the expanded panel has no install action');
    await entry.context.close();
    ok('D3: floating Details expands real manual steps when no prompt is available');

    // With a native event armed, the FAB must use it inside the click gesture.
    const armed = await visit('/regression-plain/');
    await armed.page.waitForSelector('[data-pwa-promo="floating"]', { timeout: 8000 });
    await armed.page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true });
      event.prompt = () => { window.__promptCalls = (window.__promptCalls || 0) + 1; return Promise.resolve(); };
      event.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(event);
      window.__eventPrevented = event.defaultPrevented;
    });
    await armed.page.click('[data-pwa-promo-open]');
    await armed.page.waitForTimeout(600);
    const promptState = await armed.page.evaluate(() => ({
      prevented: window.__eventPrevented,
      promptCalls: window.__promptCalls || 0,
      state: window.PursaeWebApp ? window.PursaeWebApp.state() : 'no-controller',
    }));
    note('D3 floating with prompt', promptState);
    assert.equal(promptState.prevented, true, 'the floating promotion did not keep the event');
    assert.equal(promptState.promptCalls, 1, 'the floating Details button did not call prompt()');
    await armed.context.close();
    ok('D3: floating Details installs through the native prompt inside the click');
  }

  // Design module on, same placement: the designed dialog still wins.
  note('D3 config floating design on', await configure({ placement: 'floating', design: true }));
  {
    const entry = await visit('/regression-plain/');
    await entry.page.waitForSelector('[data-pwa-promo="floating"]', { timeout: 8000 });
    await entry.page.click('[data-pwa-promo-open]');
    await entry.page.waitForSelector('dialog[open].pwa-studio-interface', { timeout: 5000 });
    const dialogs = await entry.page.evaluate(() => document.querySelectorAll('dialog[open].pwa-studio-interface').length);
    note('D3 floating design on', { dialogs });
    assert.equal(dialogs, 1, 'the designed interface did not open');
    await entry.context.close();
    ok('D3: floating Details opens the designed dialog when the design module is on');
  }
  }

  // ==================================================================== D1 ====
  // Designer regressions need the promotion off (the banner is unrelated) and a
  // clean designer; the admin session stays signed in.
  const designer = await adminContext.newPage();
  const designerErrors = [];
  designer.on('pageerror', error => designerErrors.push(String(error)));
  // RC.5 phase 4: the designer is a focused workspace opened from a gallery card
  // ("Edit design"). The audit clicks the same controls; the editor and its
  // overflow menu are opened the way a site owner opens them.
  async function openDesigner() {
    await designer.goto(base + ADMIN + '&tab=screenshots', { waitUntil: 'load' });
    await designer.waitForSelector('#pwa-gallery');
    if (!(await designer.locator('#pwa-gallery [data-pwa-shot]').count())) {
      const saveButton = await designer.locator('[data-save-draft]').count() ? '[data-save-draft]' : '[data-save-draft-mobile]';
      await designer.click('[data-pwa-add-open]');
      await designer.click('[data-pwa-add="library"]');
      await designer.waitForSelector('dialog.pwa-library .pwa-library-item:not(:disabled)', { timeout: 20000 });
      await designer.locator('dialog.pwa-library .pwa-library-item:not(:disabled)').first().click();
      await designer.waitForTimeout(300);
      const posted = designer.waitForResponse(response => response.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
      await designer.click(saveButton);
      await posted;
      await designer.waitForLoadState('load');
      await designer.goto(base + ADMIN + '&tab=screenshots', { waitUntil: 'load' });
      await designer.waitForSelector('#pwa-gallery');
    }
    await designer.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
    await designer.waitForFunction(() => {
      const host = document.querySelector('#pwa-shot-designer');
      return host && !host.hidden && host.dataset.pwaShotsReady === 'true';
    }, null, { timeout: 30000 });
    await designer.waitForFunction(() => window.PursaeShotDesigner.state().source !== null, null, { timeout: 30000 }).catch(() => null);
  }
  async function openDesignerMenu() {
    await designer.evaluate(() => {
      const menu = document.querySelector('#pwa-shot-saved-controls details.pwa-toolbar-menu');
      if (menu) menu.open = true;
    });
  }
  async function closeDesignerMenu() {
    await designer.evaluate(() => {
      const menu = document.querySelector('#pwa-shot-saved-controls details.pwa-toolbar-menu');
      if (menu) menu.open = false;
    });
  }
  async function menuClick(selector) {
    await openDesignerMenu();
    await designer.click(selector);
    await closeDesignerMenu();
  }
  async function editObject(name) {
    await designer.click(`[data-pwa-object-tab="${name}"]`);
    await designer.evaluate(() => document.querySelectorAll('#pwa-shot-controls details').forEach(node => { node.open = true; }));
  }
  const designerState = () => designer.evaluate(() => window.PursaeShotDesigner.state());
  const pickUrl = async (url, expectWidth) => {
    await editObject('screenshot');
    await designer.fill('#pwa-shot-source-url', url);
    await designer.click('#pwa-shot-use-url');
    // Stop at an error status too: a refused pick is exactly what D1 is about,
    // and a timeout would hide the entry the assertions need to read.
    await designer.waitForFunction(width => {
      const source = window.PursaeShotDesigner.state().source;
      if (source && source.width === width) return true;
      const status = document.querySelector('#pwa-shot-status');
      return status.classList.contains('pwa-media-error');
    }, expectWidth, { timeout: 30000 }).catch(() => null);
  };
  await openDesigner();
  const media = await designer.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/wp/v2/media?per_page=20&_fields=id,source_url,mime_type,media_details', {
      headers: { 'X-WP-Nonce': nonce }, credentials: 'same-origin',
    });
    return (await response.json()).map(item => ({ url: item.source_url, mime: item.mime_type, w: item.media_details.width, h: item.media_details.height }));
  });
  const mobile = media.find(item => item.w === 720 && item.h === 1280);
  const desktop = media.find(item => item.w === 1280 && item.h === 720);
  assert.ok(mobile && desktop, 'the fixture media is missing its 720x1280 and 1280x720 images');
  await configure({ enabled: false, design: false });

  if (run('D1')) {
  // D1a: pick A, pick B, pick A again.
  await pickUrl(mobile.url, 720);
  await pickUrl(desktop.url, 1280);
  const beforeReselect = designerErrors.length;
  await pickUrl(mobile.url, 720);
  await designer.waitForTimeout(500);
  const reselect = {
    status: (await designer.textContent('#pwa-shot-status')).trim(),
    source: await designer.evaluate(() => window.PursaeShotDesigner.state().source),
    errors: designerErrors.slice(beforeReselect),
  };
  const pixel = () => designer.evaluate(() => {
    const canvas = document.querySelector('#pwa-shot-canvas');
    return Array.from(canvas.getContext('2d').getImageData(2, 2, 1, 1).data);
  });
  const p1 = await pixel();
  await editObject('headline');
  await designer.fill('#pwa_shot_headline', 'Regression re-select');
  await editObject('background');
  await designer.evaluate(() => {
    const hex = document.querySelector('#pwa_shot_background_hex');
    hex.value = '#00ff00';
    hex.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await designer.waitForTimeout(800);
  const p2 = await pixel();
  note('D1 re-select', { reselect, before: p1, after: p2, errors: designerErrors });
  assert.equal(reselect.errors.length, 0, 're-selecting a cached image raised a page error');
  assert.match(reselect.status, /720 × 1280/, 'the re-selected image is not the live source: ' + reselect.status);
  assert.equal(reselect.source && reselect.source.width, 720);
  assert.notDeepEqual(p1, p2, 'the canvas froze after re-selecting a cached image');
  ok('D1: A, B, A re-select keeps a live bitmap and the canvas repaints');

  // D1b: duplicate, then delete the original.
  await openDesigner();
  await pickUrl(mobile.url, 720);
  await menuClick('#pwa-shot-duplicate');
  await designer.waitForTimeout(300);
  const ids = (await designerState()).designs.map(entry => entry.id);
  const errorsBeforeDelete = designerErrors.length;
  await designer.click(`[data-pwa-shot-open="${ids[0]}"]`);
  await designer.waitForTimeout(200);
  await menuClick('#pwa-shot-delete');
  await designer.waitForTimeout(500);
  const afterDelete = {
    source: await designer.evaluate(() => window.PursaeShotDesigner.state().source),
    designs: (await designerState()).designs.map(entry => ({ id: entry.id, source: entry.source })),
    errors: designerErrors.slice(errorsBeforeDelete),
  };
  const d1 = await pixel();
  await designer.evaluate(() => {
    const hex = document.querySelector('#pwa_shot_background_hex');
    hex.value = '#ff00ff';
    hex.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await designer.waitForTimeout(800);
  const d2 = await pixel();
  note('D1 duplicate delete', { afterDelete, before: d1, after: d2, errors: designerErrors });
  assert.equal(afterDelete.errors.length, 0, 'deleting the original raised a page error');
  assert.equal(afterDelete.source && afterDelete.source.width, 720, 'the surviving design lost its bitmap');
  assert.notDeepEqual(d1, d2, 'the canvas froze after deleting the original of a duplicate');
  ok('D1: duplicate then delete keeps the surviving design live');
  }

  // ==================================================================== D5 ====
  // D6 ========================================================================
  if (run('D5')) {
  await openDesigner();
  const tinyJpeg = await designer.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(0, 0, 400, 200);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, 120, 60);
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  const plainJpeg = Buffer.from(tinyJpeg.split(',')[1], 'base64');
  const segment = (marker, size) => {
    const payload = Buffer.alloc(size, 0);
    Buffer.from('Exif\0\0', 'ascii').copy(payload, 0);
    const head = Buffer.alloc(4);
    head[0] = 0xff; head[1] = marker;
    head.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([head, payload]);
  };
  const bigExif = Buffer.concat([plainJpeg.subarray(0, 2), segment(0xe1, 60000), segment(0xe2, 20000), plainJpeg.subarray(2)]);
  const jpegFile = path.join(scratch, 'app1-app2-82kb.jpg');
  fs.writeFileSync(jpegFile, bigExif);
  const decodes = await designer.evaluate(async bytes => {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
    try {
      const bitmap = await createImageBitmap(blob);
      const out = bitmap.width + 'x' + bitmap.height;
      bitmap.close();
      return out;
    } catch (error) { return 'decode failed: ' + error.name; }
  }, Array.from(bigExif));
  const calls = await designer.evaluate(() => {
    window.__bitmapCalls = 0;
    const original = window.createImageBitmap;
    window.createImageBitmap = function (...args) { window.__bitmapCalls += 1; return original.apply(this, args); };
    return true;
  });
  await designer.setInputFiles('#pwa-shot-file', jpegFile);
  await designer.waitForFunction(() => {
    const source = window.PursaeShotDesigner.state().source;
    return (source && source.width === 400) || /header|PNG or JPEG/.test(document.querySelector('#pwa-shot-status').textContent);
  }, null, { timeout: 30000 });
  await designer.waitForTimeout(400);
  const d5 = {
    bytes: bigExif.length,
    chromium: decodes,
    status: (await designer.textContent('#pwa-shot-status')).trim(),
    source: await designer.evaluate(() => window.PursaeShotDesigner.state().source),
    decodeCalls: await designer.evaluate(() => window.__bitmapCalls),
  };
  note('D5 big EXIF JPEG', d5);
  assert.equal(String(decodes).includes('decode failed'), false, 'the synthetic JPEG is not decodable by Chromium');
  assert.match(d5.status, /400 × 200/, 'the valid 82 KB APP1/APP2 JPEG was refused: ' + d5.status);
  assert.ok(d5.decodeCalls >= 1, 'the source was never decoded');
  ok('D5: a valid JPEG with APP1/APP2 beyond 64 KiB is accepted');
  }

  // ==================================================================== D6 ====
  if (run('D6')) {
  await openDesigner();
  await pickUrl(mobile.url, 720);
  await menuClick('#pwa-shot-new');
  await designer.waitForTimeout(300);
  const pair = (await designerState()).designs.map(entry => entry.id);
  const emptyId = pair[pair.length - 1];
  await designer.evaluate(ids => {
    for (const box of document.querySelectorAll('[data-pwa-shot-select]')) box.checked = ids.includes(box.dataset.pwaShotSelect);
    for (const box of document.querySelectorAll('[data-pwa-shot-select]')) box.dispatchEvent(new Event('change', { bubbles: true }));
  }, pair);
  const draftCount = async () => designer.evaluate(async () => {
    const html = await (await fetch('/wp-admin/admin?page=pursae-web-app&step=3', { credentials: 'same-origin' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // One src input per stored screenshot in each form factor.
    return [...doc.querySelectorAll('input[name^="mobile_"][name$="_src"], input[name^="desktop_"][name$="_src"]')].filter(input => input.value).length;
  });
  const draftBefore = await draftCount();
  await menuClick('#pwa-shot-batch-add');
  await designer.waitForFunction(() => /could not be uploaded|nothing was added|Batch finished/.test(document.querySelector('#pwa-shot-batch-status').textContent), null, { timeout: 120000 });
  await openDesignerMenu();
  const failed = {
    status: (await designer.textContent('#pwa-shot-batch-status')).trim(),
    retry: await designer.isVisible('#pwa-shot-batch-retry'),
    draft: await draftCount(),
  };
  note('D6 batch add failed', failed);
  // Close the overflow menu before touching the inspector: an open toolbar menu
  // overlays the columns and would intercept the next real click.
  await closeDesignerMenu();
  assert.equal(failed.retry, true, 'the failed batch add offered no retry');
  assert.equal(failed.draft, draftBefore, 'a failed batch add changed the draft');
  // Fix the failed design and press the retry the message points at.
  // Opening a saved design is a plain DOM click here: Playwright's synthetic
  // pointer click is intermittently reported as intercepted by the workspace
  // toolbar when the rail is scrolled (the same click works for a human, see the
  // manual reproduction in the phase-5 evidence).
  await designer.evaluate(id => document.querySelector(`[data-pwa-shot-open="${id}"]`)?.click(), emptyId);
  await pickUrl(mobile.url, 720);
  const navigationWait = designer.waitForNavigation({ waitUntil: 'load', timeout: 60000 }).catch(() => null);
  await menuClick('#pwa-shot-batch-retry');
  const navigation = await navigationWait;
  assert.ok(navigation, 'the retry never submitted the add form (the add intent was dropped)');
  await designer.waitForSelector('#pwa-admin-screen');
  const notices = await designer.locator('.pwa-alert').allTextContents();
  const draftAfter = await draftCount();
  const added = draftAfter - draftBefore;
  note('D6 batch add retried', { notices, draftBefore, draftAfter, added });
  assert.ok(notices.some(text => /batch order/.test(text)), 'the retried add produced no success notice: ' + notices.join(' | '));
  assert.equal(added, 2, 'the retried add did not store both designs');
  ok('D6: retry after a failed batch add completes the ordered add');
  }

  await designer.close();
  assert.deepEqual(adminErrors, [], 'admin page errors: ' + adminErrors.join(' | '));
  assert.deepEqual(designerErrors, [], 'designer page errors: ' + designerErrors.join(' | '));
  console.log(`# regression-audit: ${checks} checks passed; scratch ${scratch}`);
} finally {
  fs.writeFileSync(path.join(scratch, 'regression-audit.json'), JSON.stringify(results, null, 2));
  await browser.close();
}
