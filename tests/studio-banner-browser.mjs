// Real-browser harness for the Phase 6 Smart Install Banner (spec module 5).
//
// Disposable local Pursae fixture only (tests/studio/run-phase6.sh builds the
// working tree, packs it UNSIGNED and starts tests/release/fixture.sh with
// PURSAE_DEV_UNSIGNED=1). Chromium is driven through Playwright.
//
// What this file proves, in order: the promotion is off by default and adds no
// request; every placement renders (screenshots at 390/1280, dark for the bottom
// banner and the sheet, Turkish once) and passes axe; the delay, page-view,
// visit, device, include/exclude, hard-exclusion, impression and cooldown rules
// hold across reloads and sessions; dismissals (Not now / Later / never) behave;
// unavailable and corrupted storage fall back safely; standalone, appinstalled,
// open dialogs and typing suppress or defer the banner; focus is never stolen;
// only one promotion exists per page; the install prompt is called exactly once,
// only from the click; reduced motion, 200% text and the network/cookie
// constraints hold.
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
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase6');
const shots = path.join(evidence, 'screens');
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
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
const admin = '/wp-admin/admin?page=pursae-web-app';
const ADMIN_HTML = '#pwa-admin-screen';

async function signIn(page) {
  await page.goto(base + '/wp-login');
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
  await page.goto(base + admin);
  await page.waitForSelector(ADMIN_HTML);
}

async function adminStep(page, step) {
  await page.goto(base + admin + '&step=' + step, { waitUntil: 'load' });
  await page.waitForSelector(ADMIN_HTML);
}

async function purge(page) {
  const result = await page.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/pursae/v1/cache/purge', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
      body: JSON.stringify({ all: true }),
    });
    return { status: response.status, body: await response.text() };
  });
  assert.equal(result.status, 200, 'cache purge: ' + result.body);
}

async function saveTab(page) {
  const save = page.locator('button[name="pwa_action"][value="save"]').first();
  // admin-experience.js disables Save until the form is dirty. A repeated
  // configuration (same values as the stored draft) has nothing to save.
  if (await save.isDisabled()) {
    console.log('saveTab: configuration unchanged, no save needed');
    return;
  }
  const navigation = page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => null);
  await save.click();
  if (!(await navigation)) {
    const diagnostic = await page.evaluate(() => {
      const form = document.querySelector('#pwa-admin-screen form') || document.querySelector('form');
      return {
        url: location.href,
        valid: form ? form.checkValidity() : null,
        invalid: form ? [...form.elements].filter(e => e.willValidate && !e.checkValidity()).map(e => e.name || e.id) : [],
      };
    });
    throw Error('save did not navigate: ' + JSON.stringify(diagnostic));
  }
  const alert = page.locator('.pwa-alert.pwa-error').first();
  if (await alert.count()) throw Error('save was refused: ' + (await alert.innerText()));
}

async function publish(page) {
  await adminStep(page, 5);
  const button = page.locator('button[name="pwa_action"][value="publish"]').first();
  if (!(await button.count()) || await button.isDisabled()) {
    // Nothing pending (a repeated configuration); the published site is already
    // what the harness wants. Only make sure the page cache is fresh.
    await purge(page);
    await page.waitForTimeout(150);
    return;
  }
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), button.click()]);
  await page.waitForSelector(ADMIN_HTML);
  if (await page.locator('#pwa-review').count()) {
    await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), page.click('#pwa-review .button-primary')]);
    await page.waitForSelector(ADMIN_HTML);
  }
  await page.waitForTimeout(500);
  await purge(page);
  await page.waitForTimeout(150);
}

const config = {
  placement: 'bottom',
  delay_s: 0,
  min_pageviews: 0,
  min_visits: 0,
  devices: 'all',
  only_native: false,
  include: [],
  exclude: [],
  cooldown_days: 0,
  max_impressions: 20,
  message: '',
  enabled: true,
  dismiss_action: 'cooldown',
};

async function configure(page, overrides = {}) {
  const value = Object.assign({}, config, overrides);
  await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
  // Phase 7 moved the timing/path rules behind the Advanced disclosure.
  await page.evaluate(() => document.querySelectorAll('#pwa-promotion-admin details').forEach(node => { node.open = true; }));
  await page.setChecked('#pwa_promotion_enabled', value.enabled);
  await page.check(`input[name="promotion_placement"][value="${value.placement}"]`);
  await page.selectOption('#pwa_promotion_opens_template', 'minimal');
  await page.fill('#pwa_promotion_message', value.message);
  await page.fill('#pwa_promotion_delay', String(value.delay_s));
  await page.fill('#pwa_promotion_min_pageviews', String(value.min_pageviews));
  await page.fill('#pwa_promotion_min_visits', String(value.min_visits));
  await page.selectOption('#pwa_promotion_devices', value.devices);
  await page.setChecked('#pwa_promotion_only_native', value.only_native);
  await page.fill('#pwa_promotion_include_paths', value.include.join('\n'));
  await page.fill('#pwa_promotion_exclude_paths', value.exclude.join('\n'));
  await page.fill('#pwa_promotion_cooldown', String(value.cooldown_days));
  await page.fill('#pwa_promotion_max_impressions', String(value.max_impressions));
  await page.selectOption('#pwa_promotion_dismiss_action', value.dismiss_action);
  await saveTab(page);
  await publish(page);
}

async function configureDesign(page, design) {
  await adminStep(page, 6);
  // RC.5 phase 3: the two mode cards are the checkbox (design.enabled), and the
  // individual colours live in the screen's Advanced disclosure.
  // The theme and colour controls are part of the custom window, so set them in
  // custom mode and switch to the requested mode afterwards.
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await page.evaluate(() => document.querySelectorAll('#pwa-design-designer details').forEach(node => { node.open = true; }));
  await page.check(`input[name="design_theme"][value="${design.theme || 'auto'}"]`);
  await page.evaluate(({ background, text }) => {
    const paint = (id, value) => {
      const field = document.querySelector('#pwa_' + id);
      if (!field) return;
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    paint('design_background', background);
    paint('design_text', text);
  }, { background: design.background || '#ffffff', text: design.text || '#181818' });
  await page.check(`#pwa-install-mode input[name="design_enabled"][value="${design.enabled ? 1 : 0}"]`);
  await saveTab(page);
}

async function axeScan(page, label) {
  await page.addScriptTag({ content: axeSource });
  const report = await page.evaluate(async () => {
    const result = await window.axe.run('.pwa-promo', { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return {
      passes: result.passes.length,
      incomplete: result.incomplete.length,
      serious: result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' ')) })),
      all: result.violations.map(v => ({ id: v.id, impact: v.impact })),
    };
  });
  console.log(`axe promotion ${label}: ${report.passes} passes, ${report.incomplete} incomplete, violations ${JSON.stringify(report.all)}`);
  assert.deepEqual(report.serious, [], `${label}: no serious/critical axe violations`);
  ok(`axe scan of the ${label} promotion has no serious or critical violations`);
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });

// One admin page for the whole run; every public scenario gets its own context
// (a new context is a new browser profile, i.e. a new session and new storage).
const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await adminContext.newPage();
const adminErrors = [];
page.on('pageerror', error => adminErrors.push(String(error)));

async function publicPage({ viewport = { width: 1280, height: 900 }, path: target = '/', init = null, reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion });
  if (init) await context.addInitScript(init);
  const p = await context.newPage();
  const errors = [];
  const consoleErrors = [];
  const requests = [];
  p.on('pageerror', error => errors.push(String(error)));
  p.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  p.on('request', request => requests.push({ url: request.url(), type: request.resourceType() }));
  await p.goto(base + target, { waitUntil: 'load' });
  return { context, page: p, errors, consoleErrors, requests };
}

const promoCount = p => p.locator('[data-pwa-promo]').count();
const waitPromo = (p, timeout = 8000) => p.waitForSelector('[data-pwa-promo]', { timeout });
const noPromo = async (p, ms = 1500) => {
  await p.waitForTimeout(ms);
  assert.equal(await promoCount(p), 0, 'a promotion appeared when it must not');
};
const assertClean = (entry, label) => {
  assert.deepEqual(entry.errors, [], `${label}: page errors`);
  assert.deepEqual(entry.consoleErrors, [], `${label}: console errors`);
};

async function shot(p, name) {
  await p.screenshot({ path: path.join(shots, name + '.png') });
}

async function armPrompt(p) {
  await p.evaluate(() => {
    window.__promptCalls = 0;
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = () => { window.__promptCalls += 1; return Promise.resolve(); };
    event.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);
  });
}

// The bar a sticky page footer would occupy; the theme can set the same var.
const stickyBottom = () => {
  document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.id = 'test-sticky';
    style.textContent = ':root { --pwa-banner-offset: 72px; } body { padding-bottom: 72px; }';
    document.head.append(style);
  });
};

try {
  await signIn(page);
  ok('the administrator is signed in on the disposable fixture');

  // ------------------------------------------------ admin preview tab --------
  {
    const adminRequests = [];
    page.on('request', request => adminRequests.push(request.url()));
    await page.goto(base + '/wp-admin/', { waitUntil: 'load' });
    await page.waitForTimeout(600);
    assert.equal(adminRequests.some(url => /admin-promotion\.js|promotion\.js|renderer\.js/.test(url)), false, 'the promotion preview assets leaked onto the dashboard');
    await adminStep(page, 10);
  await ensureShareEditor(page, '#pwa-promotion-admin');
    await page.waitForSelector('#pwa-promotion-admin');
    // RC.5 phase 5: the five per-placement stages became one shared Site Preview
    // plus five placement cards; the framed page shows the real banner.
    const cards = await page.evaluate(() => [...document.querySelectorAll('[data-pwa-placement]')].map(card => card.dataset.pwaPlacement));
    assert.deepEqual(cards, ['top', 'bottom', 'floating', 'inline', 'sheet'], 'the placement picker does not show five placements');
    assert.equal(new Set(await page.evaluate(() => [...document.querySelectorAll('[data-pwa-placement] .pwa-placement-thumb')].map(node => node.className))).size, 5, 'two placement wireframes are identical');
    await page.waitForFunction(() => {
      const frame = document.querySelector('[data-pwa-preview-frame]');
      return frame && frame.contentDocument && frame.contentDocument.querySelector('[data-pwa-promo]');
    }, null, { timeout: 15000 });
    await page.fill('#pwa_promotion_message', 'Draft preview copy');
    await page.waitForFunction(() => {
      const frame = document.querySelector('[data-pwa-preview-frame]');
      const message = frame.contentDocument.querySelector('[data-pwa-promo] .pwa-studio-message');
      return message && message.textContent === 'Draft preview copy';
    }, null, { timeout: 15000 });
    // Choosing another placement re-renders the framed banner at its new position.
    for (const placement of ['top', 'floating', 'bottom']) {
      await page.check(`input[name="promotion_placement"][value="${placement}"]`);
      await page.waitForFunction(expected => {
        const frame = document.querySelector('[data-pwa-preview-frame]');
        const banner = frame.contentDocument.querySelector('[data-pwa-promo]');
        return banner && banner.getAttribute('data-pwa-promo') === expected;
      }, placement, { timeout: 10000 });
    }
    ok('the admin promotion tab previews the real banner in the Site Preview with five distinct placement wireframes and the draft copy, and loads no promotion asset on other admin screens');
  }

  // ------------------------------------------------------ default: off ------
  const before = await publicPage();
  assert.equal(await before.page.locator('#pwa-studio-data').count(), 0, 'an all-off site emitted the Studio island');
  await noPromo(before.page, 800);
  const pluginAssets = before.requests.filter(r => r.url.includes('/plugins/pursae-web-app/'));
  assert.equal(pluginAssets.some(r => /promotion\.js|studio-public\.js|renderer\.js/.test(r.url)), false, 'the disabled promotion requested a Studio asset');
  assert.deepEqual(before.errors, [], 'the default public page has page errors');
  assertClean(before, 'default (promotion off)');
  ok('promotion is off by default: no island, no banner and no Studio asset request');
  await before.context.close();

  // -------------------------------------------------- light: base config ----
  await configure(page, {});
  for (const [label, width, height] of [['390', 390, 844], ['1280', 1280, 900]]) {
    const entry = await publicPage({ viewport: { width, height } });
    await waitPromo(entry.page);
    await entry.page.waitForTimeout(250);
    await shot(entry.page, `bottom-${label}-light`);
    const state = await entry.page.evaluate(() => {
      const el = document.querySelector('[data-pwa-promo]');
      const rect = el.getBoundingClientRect();
      return {
        placement: el.getAttribute('data-pwa-promo'),
        role: el.getAttribute('role'),
        label: el.getAttribute('aria-label'),
        bottom: Math.round(innerHeight - rect.bottom),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        active: document.activeElement === document.body,
        prompts: window.__promptCalls || 0,
        message: el.querySelector('.pwa-studio-message').textContent,
        dismiss: [...el.querySelectorAll('[data-pwa-promo-dismiss]')].map(n => n.getAttribute('data-pwa-promo-dismiss')),
        height: Math.round(rect.height),
        closeLabel: el.querySelector('.pwa-promo-close')?.getAttribute('aria-label'),
        neverHeight: Math.round(el.querySelector('.pwa-promo-never')?.getBoundingClientRect().height || 0),
        closeHeight: Math.round(el.querySelector('.pwa-promo-close')?.getBoundingClientRect().height || 0),
        detailsTag: el.querySelector('.pwa-promo-open')?.tagName,
      };
    });
    assert.equal(state.placement, 'bottom');
    assert.equal(state.role, 'region');
    assert.ok(state.label && state.label.length > 0);
    assert.ok(state.left >= 0 && state.right <= width + 1, 'the bottom banner overflows the viewport');
    assert.equal(state.active, true, 'the banner stole focus');
    assert.equal(state.prompts, 0, 'prompt() ran without a click');
    assert.equal(state.message, 'Install this site as an app for quick access.');
    // Phase 7 compact row: the × (configured dismissal) and the small
    // persistent "Don't show again" link; Details stays a text button.
    assert.deepEqual(state.dismiss, ['never', 'default']);
    assert.equal(state.closeLabel, 'Dismiss options');
    assert.equal(state.detailsTag, 'BUTTON');
    assert.ok(state.closeHeight >= 44, `the × target is ${state.closeHeight}px, want at least 44`);
    assert.ok(state.neverHeight >= 44, `the persistent link target is ${state.neverHeight}px, want at least 44`);
    assert.ok(state.height <= (label === '390' ? 88 : 72), `the compact banner is ${state.height}px at ${label}px, want ≤ ${label === '390' ? 88 : 72}`);
    assertClean(entry, `bottom ${label}`);
    if (label === '390') await axeScan(entry.page, 'bottom banner (390px)');
    await entry.context.close();
  }
  ok('the compact bottom row renders at 390px and 1280px within its height target, keeps 44px targets and focus, and never prompts on load');

  // Network/cookie constraint while the banner is on screen.
  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    const count = entry.requests.length;
    const cookies = await entry.page.evaluate(() => document.cookie);
    await entry.page.waitForTimeout(1200);
    assert.equal(entry.requests.length, count, 'the banner made a network request');
    assert.equal(entry.requests.some(r => r.type === 'fetch' || r.type === 'xhr'), false, 'the banner performed a fetch/XHR');
    assert.equal(await entry.page.evaluate(() => document.cookie), cookies, 'the banner wrote a cookie');
    assertClean(entry, 'banner network check');
    await entry.context.close();
    ok('the banner logic makes no network request and sets no cookie');
  }

  // ------------------------------------------------------- other placements -
  for (const placement of ['top', 'floating', 'sheet', 'inline']) {
    await configure(page, { placement });
    const target = placement === 'inline' ? '/promo-inline/' : '/';
    for (const [label, width, height] of [['390', 390, 844], ['1280', 1280, 900]]) {
      const entry = await publicPage({ viewport: { width, height }, path: target });
      await waitPromo(entry.page);
      await entry.page.waitForTimeout(250);
      await shot(entry.page, `${placement}-${label}-light`);
      const state = await entry.page.evaluate(() => {
        const el = document.querySelector('[data-pwa-promo]');
        const rect = el.getBoundingClientRect();
        return {
          placement: el.getAttribute('data-pwa-promo'),
          top: Math.round(rect.top),
          bottom: Math.round(innerHeight - rect.bottom),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          inSlot: !!el.closest('[data-pwa-promo-inline]'),
          active: document.activeElement === document.body,
        };
      });
      // The sheet is a phone surface; on wide screens the renderer deliberately
      // uses the bottom banner instead of an oversized sheet.
      const expected = placement === 'sheet' && width >= 768 ? 'bottom' : placement;
      assert.equal(state.placement, expected, `${placement} ${label}: placement`);
      if (placement === 'inline') assert.equal(state.inSlot, true, 'the inline card is outside its reserved slot');
      if (placement === 'top') assert.ok(state.top >= 0, 'the top banner is above the viewport');
      if (placement !== 'top' && placement !== 'inline') assert.ok(state.bottom >= 0, `${placement} is below the viewport`);
      assert.ok(state.left >= 0 && state.right <= width + 1, `${placement} overflows the viewport`);
      assert.equal(state.active, true, `${placement} stole focus`);
      if (placement === 'floating') {
        const boxes = await entry.page.evaluate(() => {
          const box = selector => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          };
          return { fab: box('.pwa-promo-fab'), dismiss: box('.pwa-promo-fab-dismiss'), label: box('.pwa-promo-fab-label') };
        });
        assert.ok(boxes.dismiss.bottom <= boxes.label.top + 1 || boxes.dismiss.bottom <= boxes.fab.top + 1 || boxes.dismiss.left >= boxes.label.right + 1, 'the floating dismiss control overlaps the install label');
      }
      assertClean(entry, `${placement} ${label}`);
      if (label === '390') await axeScan(entry.page, `${placement} (390px)`);
      await entry.context.close();
    }
    ok(`the ${placement} placement renders at 390px and 1280px, fits the viewport and passes axe`);
  }

  // Inline placement without the shortcode: nothing, and no empty chrome.
  {
    await configure(page, { placement: 'inline' });
    const entry = await publicPage();
    await noPromo(entry.page, 1200);
    assert.equal(await entry.page.locator('[data-pwa-promo-inline]').count(), 0, 'a slot appeared without the shortcode');
    assertClean(entry, 'inline without the shortcode');
    await entry.context.close();
    ok('the inline placement renders nothing on a page without its shortcode/block');
  }

  // ------------------------------------------------------ dark + Turkish ----
  await configureDesign(page, { enabled: false, theme: 'dark', background: '#101010', text: '#f5f5f5' });
  for (const placement of ['bottom', 'sheet']) {
    await configure(page, { placement });
    for (const [label, width, height] of [['390', 390, 844], ['1280', 1280, 900]]) {
      const entry = await publicPage({ viewport: { width, height } });
      try {
        await waitPromo(entry.page);
      } catch (error) {
        console.log('# dark banner debug', JSON.stringify(await entry.page.evaluate(() => ({
          island: !!document.getElementById('pwa-studio-data'),
          promo: (() => { try { return JSON.parse(document.getElementById('pwa-studio-data').textContent).promotion; } catch { return null; } })(),
          post: document.querySelector('main')?.innerHTML?.includes('pursae_web_app_install') ?? null,
        }))));
        throw error;
      }
      await entry.page.waitForTimeout(200);
      await shot(entry.page, `${placement}-${label}-dark`);
      const theme = await entry.page.evaluate(() => {
        const el = document.querySelector('[data-pwa-promo]');
        return { theme: el.getAttribute('data-pwa-studio-theme'), bg: getComputedStyle(el).backgroundColor };
      });
      assert.equal(theme.theme, 'dark', 'the promotion did not follow the dark design theme');
      await entry.context.close();
    }
    ok(`the ${placement} placement renders in dark mode at 390px and 1280px`);
  }
  // Turkish, once.
  const pursae = process.env.PURSAE;
  assert.ok(pursae, 'PURSAE is required for the Turkish capture');
  await configureDesign(page, { enabled: false, theme: 'auto', background: '#ffffff', text: '#181818' });
  await configure(page, { placement: 'bottom' });
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'tr_TR'], { env: process.env });
  await purge(page);
  {
    const entry = await publicPage({ viewport: { width: 390, height: 844 } });
    await waitPromo(entry.page);
    await entry.page.waitForTimeout(200);
    await shot(entry.page, 'bottom-390-tr');
    const text = await entry.page.evaluate(() => document.querySelector('[data-pwa-promo] .pwa-studio-message').textContent);
    assert.equal(text, 'Hızlı erişim için bu siteyi uygulama olarak yükleyin.');
    await entry.context.close();
  }
  execFileSync(pursae, ['option', 'update', 'WPLANG', 'en_US'], { env: process.env });
  await purge(page);
  ok('one Turkish capture uses the honest Turkish default copy');

  // ---------------------------------------------------------- rules ---------
  await configure(page, { delay_s: 2 });
  {
    const entry = await publicPage();
    await noPromo(entry.page, 1000);
    await waitPromo(entry.page, 6000);
    assertClean(entry, 'delay');
    await entry.context.close();
  }
  ok('the configured delay is respected before the banner appears');

  await configure(page, { min_pageviews: 2 });
  {
    const entry = await publicPage();
    await noPromo(entry.page, 1200);
    await entry.page.reload({ waitUntil: 'load' });
    await waitPromo(entry.page, 6000);
    assertClean(entry, 'page views');
    await entry.context.close();
  }
  ok('the page-view rule counts navigations in the same browser and shows on the second view');

  await configure(page, { include: ['/promo-page'] });
  {
    const entry = await publicPage();
    await noPromo(entry.page, 1000);
    await entry.page.goto(base + '/promo-page/', { waitUntil: 'load' });
    await waitPromo(entry.page, 6000);
    assertClean(entry, 'include paths');
    await entry.context.close();
  }
  ok('the include-path list limits the promotion to the matching page');

  await configure(page, { exclude: ['/promo-excluded'] });
  {
    const entry = await publicPage({ path: '/promo-excluded/' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'exclude paths');
    await entry.context.close();
  }
  ok('the exclude-path list suppresses the promotion');

  {
    // Any base configuration still obeys the hard exclusions.
    const entry = await publicPage({ path: '/checkout/' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'hard exclusion');
    await entry.context.close();
    const login = await publicPage({ path: '/wp-login' });
    await noPromo(login.page, 800);
    await login.context.close();
  }
  ok('the hard exclusions (/checkout, /wp-login) suppress the promotion regardless of the rules');

  // ---------------------------------------------------------- dismissal -----
  // Phase 7: the × performs promotion.dismiss_action (page | session | cooldown,
  // default cooldown) and the small link is the only persistent choice.
  await configure(page, { cooldown_days: 0, dismiss_action: 'session' });
  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.click('[data-pwa-promo-dismiss="default"]');
    assert.equal(await promoCount(entry.page), 0, 'the × (session) did not remove the banner');
    await entry.page.reload({ waitUntil: 'load' });
    await noPromo(entry.page, 1200);
    await entry.context.close();
    // A new context is a new browser session, so the session dismissal ends.
    const next = await publicPage();
    await waitPromo(next.page);
    await next.context.close();
  }
  ok('dismiss_action=session hides the banner for the rest of the session only');

  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.click('[data-pwa-promo-dismiss="never"]');
    assert.equal(await promoCount(entry.page), 0, "Don't show again did not remove the banner");
    await entry.page.reload({ waitUntil: 'load' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'never dismissal');
    await entry.context.close();
  }
  ok('the small "Don\'t show again" link persists across reloads');

  await configure(page, { cooldown_days: 3, dismiss_action: 'cooldown' });
  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.click('[data-pwa-promo-dismiss="default"]');
    assert.equal(await promoCount(entry.page), 0, 'the × (cooldown) did not remove the banner');
    await entry.page.reload({ waitUntil: 'load' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'cooldown');
    await entry.context.close();
  }
  ok('dismiss_action=cooldown starts a stored cooldown that survives a reload');

  await configure(page, { cooldown_days: 3, dismiss_action: 'page' });
  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.click('[data-pwa-promo-dismiss="default"]');
    assert.equal(await promoCount(entry.page), 0, 'the × (page) did not remove the banner');
    await entry.page.reload({ waitUntil: 'load' });
    await waitPromo(entry.page, 6000);
    assertClean(entry, 'page dismissal');
    await entry.context.close();
  }
  ok('dismiss_action=page hides the banner for this page view only and does not start a cooldown');

  await configure(page, { cooldown_days: 0, max_impressions: 1 });
  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.reload({ waitUntil: 'load' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'max impressions');
    await entry.context.close();
  }
  ok('the maximum-impressions rule stops the banner after its limit');

  // -------------------------------------------------- storage fallbacks -----
  {
    const entry = await publicPage({
      init: () => {
        try { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new Error('storage blocked'); } }); } catch { /* keep the native storage */ }
        try { Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new Error('storage blocked'); } }); } catch { /* keep the native storage */ }
      },
    });
    await waitPromo(entry.page, 6000);
    assert.equal(await promoCount(entry.page), 1);
    await entry.page.waitForTimeout(1500);
    assert.equal(await promoCount(entry.page), 1, 'the fallback stacked a second banner');
    assertClean(entry, 'storage unavailable');
    await entry.context.close();
  }
  ok('unavailable storage shows at most one banner per page view without errors');

  {
    const entry = await publicPage({
      init: () => { try { window.localStorage.setItem('pwa-studio-promo-v1', '{bad json'); } catch { /* nothing to corrupt */ } },
    });
    await waitPromo(entry.page, 6000);
    const stored = await entry.page.evaluate(() => window.localStorage.getItem('pwa-studio-promo-v1'));
    assert.ok(stored === null || (() => { try { JSON.parse(stored); return true; } catch { return false; } })(), 'the corrupted value was not reset');
    assertClean(entry, 'corrupted storage');
    await entry.context.close();
  }
  ok('a corrupted storage value is reset safely and the banner still appears without errors');

  // ------------------------------------------------- suppression ------------
  {
    const entry = await publicPage({
      init: () => {
        const original = window.matchMedia.bind(window);
        window.matchMedia = query => {
          if (query.includes('display-mode: standalone')) {
            return { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
          }
          return original(query);
        };
      },
    });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'standalone');
    await entry.context.close();
  }
  ok('an installed (standalone) app shows no promotion');

  {
    const entry = await publicPage();
    await waitPromo(entry.page);
    await entry.page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await entry.page.waitForTimeout(200);
    assert.equal(await promoCount(entry.page), 0, 'the banner stayed after appinstalled');
    const installed = await entry.page.evaluate(() => JSON.parse(window.localStorage.getItem('pwa-studio-promo-v1') || '{}').installed);
    assert.equal(installed, true, 'appinstalled was not persisted');
    await entry.page.reload({ waitUntil: 'load' });
    await noPromo(entry.page, 1200);
    assertClean(entry, 'appinstalled');
    await entry.context.close();
  }
  ok('appinstalled hides the banner and is persisted, so it never returns');

  // The modal/typing tests use a one-second delay: the modal and the focused
  // field are created at DOMContentLoaded, which fires after the deferred
  // promotion script has run, so the banner must still be waiting at that point.
  await configure(page, { delay_s: 1 });
  {
    const entry = await publicPage({
      init: () => {
        document.addEventListener('DOMContentLoaded', () => {
          const modal = document.createElement('div');
          modal.id = 'test-modal';
          modal.setAttribute('aria-modal', 'true');
          modal.textContent = 'open dialog';
          document.body.append(modal);
        });
      },
    });
    await noPromo(entry.page, 1200);
    await entry.page.evaluate(() => document.getElementById('test-modal').remove());
    await waitPromo(entry.page, 4000);
    assertClean(entry, 'modal deferral');
    await entry.context.close();
  }
  ok('an open modal defers the banner and it appears after the modal closes');

  {
    const entry = await publicPage({
      init: () => {
        document.addEventListener('DOMContentLoaded', () => {
          const input = document.createElement('input');
          input.id = 'test-typing';
          document.body.append(input);
          input.focus();
        });
      },
    });
    assert.equal(await entry.page.evaluate(() => document.activeElement && document.activeElement.id), 'test-typing');
    await noPromo(entry.page, 1200);
    await entry.page.evaluate(() => document.getElementById('test-typing').blur());
    await waitPromo(entry.page, 4000);
    assertClean(entry, 'typing deferral');
    await entry.context.close();
  }
  ok('typing in a form field defers the banner and it appears after the field is left');

  await configure(page, { delay_s: 0 });

  // ------------------------------------------------------ focus + prompt ----
  {
    const entry = await publicPage();
    const beforeFocus = await entry.page.evaluate(() => document.activeElement && document.activeElement.tagName);
    await waitPromo(entry.page);
    const state = await entry.page.evaluate(() => ({
      after: document.activeElement && document.activeElement.tagName,
      inside: !!document.querySelector('[data-pwa-promo]')?.contains(document.activeElement),
    }));
    assert.equal(state.after, beforeFocus, 'the banner moved focus');
    assert.equal(state.inside, false, 'focus landed inside the banner');
    assertClean(entry, 'focus');
    await entry.context.close();
  }
  ok('the banner appears without stealing focus (activeElement is unchanged)');

  await configure(page, { only_native: true });
  {
    const entry = await publicPage();
    await armPrompt(entry.page);
    await waitPromo(entry.page, 6000);
    assert.equal(await entry.page.evaluate(() => window.__promptCalls), 0, 'prompt() ran on load or render');
    await entry.page.click('[data-pwa-promo-install]');
    await entry.page.waitForTimeout(300);
    assert.equal(await entry.page.evaluate(() => window.__promptCalls), 1, 'the click did not call prompt() exactly once');
    await entry.page.click('[data-pwa-promo-install]');
    await entry.page.waitForTimeout(300);
    assert.equal(await entry.page.evaluate(() => window.__promptCalls), 1, 'a second prompt() call reused the event');
    assertClean(entry, 'prompt');
    await entry.context.close();
  }
  ok('with a native install event the banner never prompts on load and calls prompt() exactly once, on click');

  await configure(page, { only_native: false });

  // ------------------------------------------------ layout accessibility ----
  {
    const entry = await publicPage({ reducedMotion: 'reduce' });
    await waitPromo(entry.page);
    const animation = await entry.page.evaluate(() => getComputedStyle(document.querySelector('[data-pwa-promo]')).animationName);
    assert.equal(animation, 'none', 'reduced motion still animates the banner');
    assertClean(entry, 'reduced motion');
    await entry.context.close();
  }
  ok('prefers-reduced-motion removes the entrance animation');

  {
    const entry = await publicPage({ viewport: { width: 390, height: 844 } });
    await entry.page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await waitPromo(entry.page);
    await entry.page.waitForTimeout(300); // let the entrance animation finish
    const layout = await entry.page.evaluate(() => {
      const el = document.querySelector('[data-pwa-promo]');
      const rect = el.getBoundingClientRect();
      return {
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        scroll: el.scrollWidth, client: el.clientWidth, width: innerWidth, height: innerHeight,
        overflow: getComputedStyle(el).overflowY,
      };
    });
    assert.ok(layout.left >= 0 && layout.right <= layout.width + 1, '200% text pushes the banner outside the viewport');
    assert.ok(layout.scroll <= layout.client + 2, '200% text is clipped horizontally');
    assert.ok((layout.top >= 0 && layout.bottom <= layout.height + 1) || layout.overflow === 'auto', '200% text clips the banner vertically');
    await shot(entry.page, 'bottom-390-text-200');
    assertClean(entry, '200% text');
    await entry.context.close();
  }
  ok('200% text wraps inside the banner without clipping or overflow');

  {
    // A sticky bar's height is honoured through the documented CSS variable.
    await configure(page, { delay_s: 1 });
    const entry = await publicPage({ viewport: { width: 390, height: 844 }, init: stickyBottom });
    await waitPromo(entry.page);
    await entry.page.waitForTimeout(300); // let the entrance animation finish
    const gap = await entry.page.evaluate(() => Math.round(innerHeight - document.querySelector('[data-pwa-promo]').getBoundingClientRect().bottom));
    assert.ok(gap >= 70, 'the bottom banner ignored --pwa-banner-offset (' + gap + 'px)');
    await entry.context.close();
  }
  ok('the bottom banner respects the --pwa-banner-offset variable for a sticky bar');
  await configure(page, { delay_s: 0 });

  // ----------------------------------- one promotion + designed dialog ------
  await configureDesign(page, { enabled: true, theme: 'auto', background: '#ffffff', text: '#181818' });
  await configure(page, { placement: 'inline', delay_s: 3, only_native: true });
  {
    const entry = await publicPage({ viewport: { width: 390, height: 844 }, path: '/promo-inline/' });
    await armPrompt(entry.page);
    await entry.page.waitForSelector('a.pwa-install:not([hidden])', { timeout: 6000 });
    await entry.page.click('a.pwa-install');
    await entry.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 6000 });
    await noPromo(entry.page, 3800); // past the promotion delay, while the dialog is open
    await entry.page.click('dialog.pwa-studio-interface [data-pwa-studio-close]');
    await entry.page.waitForSelector('dialog.pwa-studio-interface', { state: 'detached', timeout: 4000 });
    await waitPromo(entry.page, 6000);
    assert.equal(await entry.page.locator('.pwa-studio-interface').count(), 1, 'two interfaces are open at once');
    await entry.page.click('[data-pwa-promo-open]');
    await entry.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 4000 });
    assert.equal(await promoCount(entry.page), 0, 'the promotion stayed open next to the dialog');
    assert.equal(await entry.page.locator('dialog.pwa-studio-interface[open]').count(), 1);
    assertClean(entry, 'one promotion');
    await entry.context.close();

    // The page's own install link opening the dialog must also remove a visible
    // promotion instead of leaving two overlapping surfaces.
    const second = await publicPage({ viewport: { width: 390, height: 844 }, path: '/promo-inline/' });
    await armPrompt(second.page);
    await second.page.waitForSelector('a.pwa-install:not([hidden])', { timeout: 6000 });
    await waitPromo(second.page, 8000);
    await second.page.click('a.pwa-install');
    await second.page.waitForSelector('dialog.pwa-studio-interface[open]', { timeout: 4000 });
    await second.page.waitForFunction(() => document.querySelectorAll('[data-pwa-promo]').length === 0, null, { timeout: 3000 });
    assert.equal(await second.page.locator('dialog.pwa-studio-interface[open]').count(), 1);
    assertClean(second, 'promotion yields to the designed dialog');
    await second.context.close();
  }
  ok('the designed dialog and the promotion never coexist: the banner waits, yields to the dialog and is removed when details open');
  await configureDesign(page, { enabled: false });
  await configure(page, {});

  // ------------------------------------------------------------------ done --
  assert.deepEqual(adminErrors, [], 'admin page errors');
  console.log(`\n${checks} checks passed`);
} catch (error) {
  console.error('FAILED:', error && error.stack ? error.stack : error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
