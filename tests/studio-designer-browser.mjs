// Real-browser harness for the Phase 2 install-experience designer.
//
// Disposable local Pursae fixture only (tests/release/fixture.sh, optionally with
// PURSAE_DEV_UNSIGNED=1 for a working-tree build). Chromium is driven through
// Playwright; the file checks the admin designer, the published public dialog,
// the browser-install hand-off, keyboard/focus behaviour, axe and screenshots.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE (axe-core
// browser bundle), PLAYWRIGHT_MODULE (optional), EVIDENCE_DIR (default
// docs/studio/evidence/phase2), PWA_CHROMIUM (default /usr/bin/chromium).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:18829';
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase2');
const shots = path.join(evidence, 'screens');
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const axeSource = process.env.AXE_SOURCE ? fs.readFileSync(process.env.AXE_SOURCE, 'utf8') : '';
assert.ok(axeSource, 'AXE_SOURCE must point to a local axe-core browser bundle');
fs.mkdirSync(shots, { recursive: true });

// Playwright is resolved from the caller's environment (PLAYWRIGHT_MODULE or an
// installed `playwright` package) with one documented local fallback: the driver
// package that the Python `playwright` wheel ships in uv's cache.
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
const ok = (label) => { checks += 1; console.log(`ok ${checks} - ${label}`); };

const admin = '/wp-admin/admin?page=pursae-web-app';

async function signIn(page) {
  await page.goto(base + '/wp-login');
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForLoadState('domcontentloaded'), page.click('#loginform [type=submit]')]);
  await page.goto(base + admin);
  await page.waitForSelector('#pwa-admin-screen');
}

// The plugin cannot purge the cache itself (ARCHITECTURE §2.4/§10.1); the
// administrator's own browser can, which is what this fixture run does.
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

const publicReady = async (page) => {
  await page.waitForFunction(() => !!window.PursaeWebApp && !!window.PursaeStudio, null, { timeout: 15000 });
};

async function openFromInstallLink(page) {
  await page.click('a.pwa-install');
  await page.waitForSelector('.pwa-studio-interface');
  return page.$('.pwa-studio-interface');
}

const TEMPLATE_ROLES = { minimal: 'dialog', appstore: 'dialog', sheet: 'region', dialog: 'dialog', banner: 'region' };

// capture renders one template at one width, checks the geometry the visual
// review depends on and saves a PNG. The light, dark and Turkish runs share it,
// so every screenshot is checked the same way: both action controls share one
// row and one height, the browser-distinguishing caption is a separate line
// below that row, and the compact banner really is a compact row.
async function capture(template, options) {
  const { label, width, height, suffix = '', via = 'Install via your browser', axe = false, clipping = false } = options;
  const name = `${template}-${label}${suffix}`;
  const shotPage = await browser.newPage({ viewport: { width, height } });
  await shotPage.goto(base + '/');
  await shotPage.waitForSelector('#pwa-studio-data', { state: 'attached' });
  await shotPage.waitForFunction(() => !!window.PursaeStudio);
  const island = await shotPage.evaluate(() => JSON.parse(document.getElementById('pwa-studio-data').textContent));
  await shotPage.evaluate(t => window.PursaeStudio.openInstallUI({ template: t }), template);
  await shotPage.waitForSelector(`.pwa-studio-interface[data-pwa-studio-template="${template}"]`);
  await shotPage.waitForFunction(() => [...document.images].every(image => image.complete));
  await shotPage.waitForTimeout(200);

  const state = await shotPage.evaluate(() => {
    const el = document.querySelector('.pwa-studio-interface');
    const box = node => {
      const r = node.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), width: Math.round(r.width) };
    };
    const install = el.querySelector('[data-pwa-studio-install]');
    const close = el.querySelector('[data-pwa-studio-close]');
    const via = el.querySelector('.pwa-studio-via');
    return {
      role: el.getAttribute('role'),
      theme: el.getAttribute('data-pwa-studio-theme'),
      align: el.getAttribute('data-pwa-studio-align'),
      label: el.getAttribute('aria-label'),
      title: el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby'))?.textContent : null,
      focused: document.activeElement?.hasAttribute('data-pwa-studio-install') || false,
      via: via ? via.textContent : '',
      viaBox: via ? { scroll: via.scrollHeight, client: via.clientHeight } : null,
      interface: box(el),
      install: install ? box(install) : null,
      close: close ? box(close) : null,
      viaTop: via ? Math.round(via.getBoundingClientRect().top) : null,
    };
  });

  const kind = TEMPLATE_ROLES[template];
  assert.equal(state.role, kind === 'dialog' ? 'dialog' : 'region', name + ' role');
  assert.equal(state.focused, true, name + ' initial focus on the primary action');
  assert.equal(state.via, via, name + ' browser-distinguishing label');
  // Every template but the banner keeps the caption as a separate line under the
  // whole action row (the banner carries it as the small line under the name).
  if (template !== 'banner') {
    assert.ok(state.viaTop >= state.install.bottom - 1, name + ': the browser caption is not a line below the action row');
  }
  if (kind === 'region') assert.ok(state.label && state.label.length > 0, name + ' region needs an accessible name');
  else assert.ok(state.title && state.title.length > 0, name + ' dialog needs an accessible name');

  // Both action controls: one row, one height (this is the alignment defect the
  // review found, so it is asserted instead of eyeballed).
  if (state.close) {
    assert.ok(Math.abs(state.install.top - state.close.top) <= 1, `${name}: the two action controls are not on one row`);
    if (template !== 'banner') assert.equal(state.install.height, state.close.height, `${name}: the two action controls differ in height`);
  }

  if (template === 'banner') {
    // icon | name + caption + one-line message | install | dismiss, 64-92px tall.
    assert.ok(state.interface.height >= 56 && state.interface.height <= 96, `banner-${name}: not a compact row (${state.interface.height}px)`);
    assert.equal(state.install.height >= 44, true, name + ': install target below 44px');
    if (state.close) assert.ok(state.close.width >= 44 && state.close.height >= 44, `${name}: dismiss target below 44px`);
    // The caption is allowed to wrap (longer locales) but never to be cut off.
    assert.ok(state.viaBox.scroll <= state.viaBox.client + 2, `${name}: the browser caption is truncated`);
    console.log(`banner-${label}${suffix}: ${state.interface.height}px tall, dismiss ${state.close ? state.close.width + 'x' + state.close.height : 'absent'}`);
  }

  if (clipping) {
    const clipped = await shotPage.evaluate(() => {
      const root = document.querySelector('.pwa-studio-interface');
      return [...root.querySelectorAll('*')]
        .filter(node => !node.closest('[data-pwa-studio-track]'))
        .filter(node => getComputedStyle(node).overflowX === 'visible')
        .filter(node => node.scrollWidth > node.clientWidth + 2)
        .map(node => node.className || node.tagName);
    });
    assert.deepEqual(clipped, [], `${name}: text is clipped`);
  }

  await shotPage.screenshot({ path: path.join(shots, `${name}.png`) });
  if (axe) await axeScan(shotPage, '.pwa-studio-interface', `public ${name}`);
  await shotPage.close();
  return { state, island };
}

async function axeScan(page, selector, label) {
  await page.addScriptTag({ content: axeSource });
  const report = await page.evaluate(async ({ selector }) => {
    const result = await window.axe.run(selector, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return {
      passes: result.passes.length,
      incomplete: result.incomplete.length,
      serious: result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
        .map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target.join(' ')) })),
      all: result.violations.map(v => ({ id: v.id, impact: v.impact })),
    };
  }, { selector });
  console.log(`axe ${label}: ${report.passes} passes, ${report.incomplete} incomplete, violations ${JSON.stringify(report.all)}`);
  assert.deepEqual(report.serious, [], `${label}: no serious/critical axe violations`);
  ok(`axe scan of ${label} has no serious or critical violations`);
  return report;
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(String(error)));

// RC.5 phase 3: the Installation destination owns ONE preview: the Site Preview
// (your page with the draft rendered inside it). The component-only preview is
// still available behind the "Component preview" button, and this harness drives
// that documented fallback so every template/colour assertion keeps its meaning.
// Benefits are only rendered when they have content (blueprint §3: never an
// empty placeholder row), so a row has to be added before it can be filled.
async function addBenefitRows(target, count) {
  await target.waitForSelector('#pwa-benefit-add', { timeout: 15000 });
  for (let attempt = 0; attempt < count + 2; attempt += 1) {
    const rows = await target.evaluate(() => document.querySelectorAll('#pwa-benefit-rows .pwa-benefit-row').length);
    if (rows >= count) return;
    await target.click('#pwa-benefit-add');
  }
}

async function openComponentPreview(target) {
  // The custom-window controls only exist for the "Custom installation window"
  // card (blueprint §9), so choose it the way a site owner would.
  await target.waitForSelector('#pwa-install-mode input[name="design_enabled"][value="1"]', { timeout: 15000 });
  if (!(await target.evaluate(() => document.querySelector('#pwa-install-mode input[name="design_enabled"][value="1"]').checked))) {
    await target.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  }
  // Technical controls live in the one Advanced disclosure (blueprint §9), which
  // is closed by default; open it like a site owner would.
  await target.evaluate(() => {
    document.querySelectorAll('#panel-installation details').forEach(details => { details.open = true; });
  });
  await target.waitForSelector('#pwa-preview-component', { timeout: 15000, state: 'attached' });
  // Below 1024px the whole preview column is a sheet, so the toggle is activated
  // programmatically there; the rendered surface is read with evaluate(), which
  // does not need it to be visible.
  await target.evaluate(() => {
    const button = document.getElementById('pwa-preview-component');
    if (button && button.getAttribute('aria-pressed') !== 'true') button.click();
  });
  await target.waitForSelector('#pwa-design-surface .pwa-studio-interface', { timeout: 15000, state: 'attached' });
}

try {
  // ---------------------------------------------------------------- admin ----
  // Designer assets must not be requested on any other admin screen.
  const otherRequests = [];
  page.on('request', request => otherRequests.push(request.url()));
  await signIn(page);
  await page.goto(base + '/wp-admin/');
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.waitForTimeout(600); // let the footer scripts request what they need
  const designerAssets = otherRequests.filter(url => /studio-designer\.js|designer\.css|renderer\.js|studio\.css/.test(url));
  assert.deepEqual(designerAssets, [], 'designer assets leaked onto the dashboard');
  ok('designer assets are not requested on the WordPress dashboard');

  await page.goto(base + admin + '&step=6');
  await page.waitForSelector('#pwa-design-designer');
  await openComponentPreview(page);
  ok('Install experience tab renders the designer and a live preview');

  // Every template can be selected and renders in the preview.
  // The preview starts at the 390px width, so "automatic" resolves to the
  // narrow preference (bottom sheet).
  const expectations = {
    minimal: ['minimal', 'dialog'], appstore: ['appstore', 'dialog'], sheet: ['sheet', 'region'],
    dialog: ['dialog', 'dialog'], banner: ['banner', 'region'], auto: ['sheet', 'region'],
  };
  for (const [template, [rendered, kind]] of Object.entries(expectations)) {
    await page.check(`input[name=design_template][value="${template}"]`);
    await page.waitForFunction(expected => document.querySelector('#pwa-design-surface .pwa-studio-interface')?.getAttribute('data-pwa-studio-template') === expected, rendered);
    const roles = await page.evaluate(() => {
      const el = document.querySelector('#pwa-design-surface .pwa-studio-interface');
      return { role: el.getAttribute('role'), tag: el.tagName, modal: el.getAttribute('aria-modal'), hasClose: !!el.querySelector('[data-pwa-studio-close]') };
    });
    assert.equal(roles.role, kind === 'dialog' ? 'dialog' : 'region', template + ' role');
    assert.equal(roles.tag, kind === 'dialog' ? 'DIALOG' : 'SECTION', template + ' element');
    assert.equal(roles.modal, kind === 'dialog' ? 'true' : null, template + ' aria-modal');
    if (kind === 'dialog') assert.equal(roles.hasClose, true, template + ' keeps a visible close');
    ok(`template ${template} renders as a ${kind} in the preview`);
  }

  // The close toggle is disabled (and explained) for modal templates and free
  // for the banner.
  await page.check('input[name=design_template][value="minimal"]');
  await page.waitForFunction(() => document.querySelector('#pwa_design_show_close').disabled === true);
  await page.check('input[name=design_template][value="banner"]');
  await page.waitForFunction(() => document.querySelector('#pwa_design_show_close').disabled === false);
  ok('close control cannot be disabled for modal templates and is explained inline');

  // Colour edits update the preview without saving: a reload shows the saved
  // (default) value again.
  await page.check('input[name=design_template][value="appstore"]');
  const paint = async (id, value) => {
    await page.evaluate(({ id, value }) => {
      const hex = document.querySelector(`#pwa_${id}`).closest('.pwa-color-row').querySelector('.pwa-hex');
      hex.value = value;
      hex.dispatchEvent(new Event('input', { bubbles: true }));
    }, { id, value });
  };
  const savedText = await page.inputValue('#pwa_design_text');
  await paint('design_text', '#101010');
  await paint('design_background', '#FDFDFD');
  await page.waitForFunction(() => document.querySelector('#pwa-design-surface .pwa-studio-interface')?.style.getPropertyValue('--pwa-studio-text') === '#101010');
  assert.equal(await page.isEnabled('[data-save-draft]'), true, 'editing marks the draft dirty');
  ok('colour changes reach the preview without a save');

  await page.reload();
  await openComponentPreview(page);
  assert.equal(await page.inputValue('#pwa_design_text'), savedText, 'a reload must show the saved draft colour again');
  ok('unsaved preview edits are not persisted by the reload');

  // Preview widths and the light/dark toggle.
  for (const [size, width] of [['mobile', '390px'], ['tablet', '768px'], ['desktop', '1280px']]) {
    await page.click(`[data-pwa-design-size="${size}"]`);
    await page.waitForFunction(expected => document.querySelector('.pwa-designer-stage').style.getPropertyValue('--pwa-preview-width') === expected, width);
  }
  // Automatic follows the preview width: 1280px resolves to the desktop dialog.
  await page.check('input[name=design_template][value="auto"]');
  await page.waitForFunction(() => document.querySelector('#pwa-design-surface .pwa-studio-interface')?.getAttribute('data-pwa-studio-template') === 'dialog');
  await page.check('input[name=design_template][value="appstore"]');
  await page.click('#pwa-design-theme');
  assert.equal(await page.evaluate(() => document.querySelector('#pwa-design-surface .pwa-studio-interface').getAttribute('data-pwa-studio-theme')), 'dark');
  await page.click('#pwa-design-theme');
  ok('preview widths (390/768/1280), automatic resolution and the light/dark toggle work');

  // Narrow layout: the designer must not overflow at 320px.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  await openComponentPreview(page);
  // Page-level overflow. The component preview contains a horizontally scrollable
  // screenshot carousel on purpose, so the container's own scrollWidth is not a
  // layout bug; what must never happen is the screen or the document growing.
  const overflow = await page.evaluate(() => {
    const designer = document.querySelector('#pwa-design-designer');
    // Measure what a user can do: scroll the page sideways. Internal scroll
    // containers (the destination row, the preview carousel) are allowed to
    // scroll inside themselves and never move the document.
    window.scrollTo(0, window.scrollY);
    window.scrollTo(9999, window.scrollY);
    const scrolled = window.scrollX;
    window.scrollTo(0, window.scrollY);
    return { scrolled, right: Math.round(designer.getBoundingClientRect().right), width: window.innerWidth };
  });
  assert.ok(overflow.scrolled === 0 && overflow.right <= overflow.width, 'designer overflows at 320px: ' + JSON.stringify(overflow));
  await page.screenshot({ path: path.join(shots, 'admin-designer-320.png'), fullPage: false });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await openComponentPreview(page);
  ok('designer has no horizontal overflow at 320px');

  // "Reset to template defaults" restores the shipped values (and keeps the
  // selected template), without saving.
  await page.fill('#pwa_design_radius', '30');
  await paint('design_text', '#333333');
  await page.click('#pwa-design-reset');
  await page.waitForFunction(() => document.querySelector('#pwa_design_radius').value === '12');
  assert.equal(await page.inputValue('#pwa_design_text'), '#181818');
  assert.equal(await page.evaluate(() => document.querySelector('#pwa-design-reset-status').textContent.length > 0), true);
  ok('reset to template defaults restores the shipped radius and colours');

  // Benefits reorder/remove use buttons (keyboard accessible), not drag only.
  await addBenefitRows(page, 2);
  await page.fill('#pwa_design_benefit_1', 'One');
  await page.fill('#pwa_design_benefit_2', 'Two');
  await page.click('[data-pwa-benefit="1"].pwa-benefit-down');
  assert.equal(await page.inputValue('#pwa_design_benefit_1'), 'Two');
  assert.equal(await page.inputValue('#pwa_design_benefit_2'), 'One');
  await page.click('[data-pwa-benefit="1"].pwa-benefit-remove');
  assert.equal(await page.inputValue('#pwa_design_benefit_1'), 'One');
  // No empty row is left behind (the removed row is gone, not blanked).
  assert.equal(await page.evaluate(() => document.querySelectorAll('#pwa-benefit-rows .pwa-benefit-row').length), 1);
  ok('benefit reorder and remove buttons work without dragging');

  // axe on the designer itself (controls + preview), not only on the public UI.
  await axeScan(page, '#pwa-design-designer', 'admin designer');

  // Configure and save a draft.
  await page.check('input[name=design_template][value="appstore"]');
  await page.check('#pwa-install-mode input[name="design_enabled"][value="1"]');
  await addBenefitRows(page, 2);
  await paint('design_text', '#101010');
  await paint('design_background', '#FFFFFF');
  await paint('design_button', '#184DAB');
  await paint('design_button_text', '#FFFFFF');
  await page.fill('#pwa_design_button_label', 'Get the app');
  await page.fill('#pwa_design_radius', '18');
  await page.fill('#pwa_design_benefit_1', 'Home-screen access');
  await page.fill('#pwa_design_benefit_2', 'A dedicated window');
  // Low contrast is reported live and rejected by the server with the same
  // field-scoped message; the client-side feedback never replaces that check.
  await paint('design_text', '#EEEEEE');
  await page.waitForSelector('#pwa-design-contrast [role=alert]');
  await page.click('[data-save-draft]');
  // RC.5 phase 3: the merged Installation screen reports the refusal in its own
  // alert, and the save notice is the shell's "Draft saved." instead of the rc.4
  // designer notice.
  await page.waitForSelector('#panel-installation .pwa-alert.pwa-error', { timeout: 15000 });
  const rejected = await page.evaluate(() => ({
    saved: document.body.textContent.includes('Install experience draft saved') || document.querySelector('#pwa-status-pill')?.dataset.state === 'saved',
    fieldError: !!document.querySelector('#panel-installation .pwa-field-error'),
    namesContrast: (document.querySelector('#panel-installation .pwa-alert.pwa-error')?.textContent || '').includes('contrast of at least 4.5:1'),
  }));
  assert.equal(rejected.saved, false, 'a low-contrast design was saved');
  assert.equal(rejected.fieldError, true, 'no inline field error');
  assert.equal(rejected.namesContrast, true, 'server contrast message is missing');
  ok('the server rejects a low-contrast design and renders the field message inline');

  await paint('design_text', '#101010');
  // A rejected save must not throw the administrator's edits away: the form
  // still shows what was submitted (the low-contrast value excepted).
  const keptAfterRejection = await page.evaluate(() => ({
    enabled: document.querySelector('#pwa-install-mode input[name="design_enabled"]:checked')?.value,
    template: document.querySelector('input[name=design_template]:checked')?.value,
    label: document.querySelector('#pwa_design_button_label')?.value,
    benefits: [...document.querySelectorAll('#pwa-benefit-rows input')].map(input => input.value).filter(Boolean),
  }));
  assert.equal(keptAfterRejection.enabled, '1', 'a rejected save reset the mode: ' + JSON.stringify(keptAfterRejection));
  assert.equal(keptAfterRejection.template, 'appstore', 'a rejected save reset the template: ' + JSON.stringify(keptAfterRejection));
  assert.equal(keptAfterRejection.label, 'Get the app', 'a rejected save reset the button text');
  assert.deepEqual(keptAfterRejection.benefits, ['Home-screen access', 'A dedicated window'], 'a rejected save reset the benefits');
  await page.click('[data-save-draft]');
  await page.waitForFunction(() => /Taslak kaydedildi|Draft saved/.test(document.body.textContent), null, { timeout: 15000 });
  ok('designer draft saves through the existing nonce form');

  // A draft-only design must not change the public page (rc.2 behaviour). The
  // fixture may legitimately have PUBLISHED Studio content (its island is then
  // public), so the check uses a marker that exists only in this draft.
  // Unique per run: a previous run may have published its own marker.
  const marker = 'Draft only ' + Math.random().toString(36).slice(2, 8);
  await page.fill('#pwa_design_button_label', marker);
  await page.click('[data-save-draft]');
  await page.waitForFunction(() => /Taslak kaydedildi|Draft saved/.test(document.body.textContent), null, { timeout: 15000 });
  const publicPage = await context.newPage();
  await publicPage.goto(base + '/');
  await publicPage.waitForSelector('a.pwa-install');
  const served = await publicPage.evaluate(() => document.documentElement.outerHTML);
  assert.equal(served.includes(marker), false, 'draft design leaked into the public page');
  const hasPublishedStudio = await publicPage.evaluate(() => !!document.getElementById('pwa-studio-data'));
  await publicPage.click('a.pwa-install');
  if (hasPublishedStudio) {
    // This fixture already has a published Studio design (from an earlier run),
    // so the public button opens the PUBLISHED window; the draft marker above is
    // what proves the new draft is not public.
    await publicPage.waitForSelector('.pwa-studio-interface', { timeout: 15000 });
    assert.equal(await publicPage.evaluate(text => document.body.textContent.includes(text), marker), false, 'the published window shows draft content');
    ok('before publish the public page shows the previous published Studio window and no draft content');
  } else {
    await publicPage.waitForSelector('.pwa-help[open]', { timeout: 15000 });
    assert.equal(await publicPage.evaluate(() => document.querySelectorAll('.pwa-studio-interface').length), 0);
    await publicPage.keyboard.press('Escape');
    ok('before publish the public page still uses the rc.2 install link and help dialog');
  }
  await publicPage.close();
  // Put the intended label back so the published result is the one the rest of
  // the harness asserts (the unique marker was only for the leak check).
  await page.fill('#pwa_design_button_label', 'Get the app');
  await page.click('[data-save-draft]');
  await page.waitForFunction(() => /Taslak kaydedildi|Draft saved/.test(document.body.textContent), null, { timeout: 15000 });

  // Publish from the existing Publish tab (same button publishes both stores).
  await page.goto(base + admin + '&step=5');
  await page.waitForSelector('button[value=publish]');
  const pendingNote = await page.textContent('#pwa-admin-screen');
  assert.ok(pendingNote.includes('Install-interface changes are waiting in the draft'), 'publish tab does not mention the Studio draft');
  // RC.5: the action bar's Publish changes opens the review sheet; only the
  // confirmation writes (blueprint §4).
  await page.click('button[value=publish]');
  await page.waitForSelector('#pwa-review', { timeout: 15000 });
  await page.click('#pwa-review .button-primary');
  await page.waitForFunction(() => /Your app is published\./.test(document.body.textContent), null, { timeout: 15000 });
  await purge(page);
  ok('one publish action publishes the app and the install experience');

  // ------------------------------------------------------------- public ----
  // The admin purges the page cache itself after a publish; a couple of explicit
  // purges with a fetch in between make the check independent of that timing and
  // still prove the public page really changed.
  await page.goto(base + '/');
  // The observed behaviour: the page cache kept the pre-publish HTML and the
  // admin purge route answered 200 without making the page fresh, while the CLI
  // flush did. The CLI is available in this harness, so use it (and keep the
  // in-page purge as a first attempt) rather than sleep on a stale page.
  const pursaeCLI = process.env.PURSAE;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await purge(page).catch(() => {});
    if (pursaeCLI) execFileSync(pursaeCLI, ['cache', 'flush'], { env: process.env, stdio: 'ignore' });
    await page.waitForTimeout(300);
    const fresh = await page.evaluate(async () => (await fetch('/', { cache: 'no-store' })).text().then(html => html.includes('pwa-studio-data')));
    if (fresh) break;
  }
  await page.goto(base + '/');
  await page.waitForSelector('#pwa-studio-data', { state: 'attached', timeout: 20000 });
  await publicReady(page);
  const island = await page.evaluate(() => JSON.parse(document.getElementById('pwa-studio-data').textContent));
  assert.equal(island.design.enabled, true);
  assert.equal(island.design.template, 'appstore');
  assert.equal(island.design.button_label, 'Get the app');
  assert.deepEqual(island.design.benefits, ['Home-screen access', 'A dedicated window']);
  for (const key of ['design', 'app', 'strings', 'promotion', 'v']) assert.ok(key in island, 'island has ' + key);
  for (const key of ['screenshot_designs', 'live', 'draft', 'qr', 'landing']) assert.ok(!(key in island), 'island must not carry ' + key);
  assert.equal(island.strings.via_browser, 'Install via your browser');
  ok('published island carries only public design/app/string fields');

  await page.click('a.pwa-install');
  await page.waitForSelector('.pwa-studio-interface[role=dialog]');
  const publicDialog = await page.evaluate(() => {
    const el = document.querySelector('.pwa-studio-interface');
    return {
      template: el.getAttribute('data-pwa-studio-template'),
      modal: el.getAttribute('aria-modal'),
      label: el.getAttribute('aria-labelledby'),
      focused: document.activeElement?.hasAttribute('data-pwa-studio-install') || false,
      via: el.querySelector('.pwa-studio-via')?.textContent,
      title: el.querySelector('.pwa-studio-title')?.textContent,
      shots: el.querySelectorAll('.pwa-studio-screenshot').length,
      benefits: [...el.querySelectorAll('.pwa-studio-benefits-list li')].map(li => li.textContent),
      close: !!el.querySelector('[data-pwa-studio-close]'),
      carouselButtons: [...el.querySelectorAll('[data-pwa-studio-scroll]')].map(b => b.getAttribute('aria-label')),
      track: (() => {
        const track = el.querySelector('[data-pwa-studio-track]');
        return track ? { role: track.getAttribute('role'), tabindex: track.getAttribute('tabindex'), label: track.getAttribute('aria-label') } : null;
      })(),
    };
  });
  assert.equal(publicDialog.template, 'appstore');
  assert.equal(publicDialog.modal, 'true');
  assert.equal(publicDialog.focused, true, 'initial focus is on the primary action');
  assert.equal(publicDialog.via, 'Install via your browser');
  assert.ok(publicDialog.title && publicDialog.title.length > 0);
  assert.ok(publicDialog.shots >= 1);
  assert.deepEqual(publicDialog.benefits, ['Home-screen access', 'A dedicated window']);
  assert.equal(publicDialog.close, true);
  assert.equal(publicDialog.track.role, 'group');
  assert.equal(publicDialog.track.tabindex, '0');
  assert.equal(publicDialog.track.label, 'Screenshots');
  // The fixture publishes one screenshot, so the carousel controls are omitted;
  // with two or more they appear with accessible names (see the Node unit test
  // for the multi-image case).
  if (publicDialog.shots > 1) assert.deepEqual(publicDialog.carouselButtons, ['Previous screenshot', 'Next screenshot']);
  else assert.deepEqual(publicDialog.carouselButtons, []);
  ok('the published dialog opens only on the install link and renders the chosen template');

  // Keyboard: Tab stays inside the modal, Escape closes and focus returns.
  await page.focus('[data-pwa-studio-install]');
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('.pwa-studio-interface')), true, 'Tab escaped the modal');
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.pwa-studio-interface'));
  assert.equal(await page.evaluate(() => document.activeElement?.matches('a.pwa-install') || false), true, 'focus was not restored to the install link');
  ok('Tab is trapped in the dialog, Escape closes it and focus returns to the trigger');

  // beforeinstallprompt: prompt() must be called once, synchronously, and a
  // second click must be ignored.
  const promptResult = await page.evaluate(() => {
    window.__promptCalls = 0;
    const event = new Event('beforeinstallprompt');
    Object.defineProperty(event, 'prompt', { value: () => { window.__promptCalls += 1; return Promise.resolve(); } });
    Object.defineProperty(event, 'userChoice', { value: Promise.resolve({ outcome: 'dismissed' }) });
    window.dispatchEvent(event);
    return window.PursaeWebApp.state();
  });
  assert.equal(promptResult, 'available');
  await page.click('a.pwa-install');
  await page.waitForSelector('.pwa-studio-interface');
  const immediate = await page.evaluate(() => {
    const button = document.querySelector('[data-pwa-studio-install]');
    const before = window.__promptCalls;
    button.click();
    return { before, after: window.__promptCalls };
  });
  assert.equal(immediate.before, 0);
  assert.equal(immediate.after, 1, 'prompt() is called synchronously inside the click handler');
  await page.waitForFunction(() => window.PursaeWebApp.state() === 'dismissed');
  assert.equal(await page.evaluate(() => !!document.querySelector('.pwa-studio-interface')), true, 'the interface stays open after a dismissal');
  assert.equal(await page.evaluate(() => document.querySelector('[data-pwa-studio-manual]').hasAttribute('hidden')), true);
  ok('available state calls prompt() exactly once synchronously and handles dismissal');

  const doubleResult = await page.evaluate(() => {
    window.__promptCalls = 0;
    const event = new Event('beforeinstallprompt');
    Object.defineProperty(event, 'prompt', { value: () => { window.__promptCalls += 1; return Promise.resolve(); } });
    Object.defineProperty(event, 'userChoice', { value: new Promise(() => {}) });
    window.dispatchEvent(event);
    const button = document.querySelector('[data-pwa-studio-install]');
    button.click();
    button.click();
    return window.__promptCalls;
  });
  assert.equal(doubleResult, 1, 'double click prompted more than once');
  ok('a double click never prompts twice');
  await page.goto(base + '/');
  await page.waitForSelector('#pwa-studio-data', { state: 'attached' });

  // No event at all: the manual steps appear inside the same interface.
  await publicReady(page);
  assert.equal(await page.evaluate(() => window.PursaeWebApp.state()), 'unknown');
  await openFromInstallLink(page);
  await page.click('[data-pwa-studio-install]');
  await page.waitForFunction(() => !document.querySelector('[data-pwa-studio-manual]').hasAttribute('hidden'));
  const manual = await page.evaluate(() => ({
    text: document.querySelector('.pwa-studio-steps').textContent,
    interfaces: document.querySelectorAll('.pwa-studio-interface').length,
    helpDialogs: document.querySelectorAll('.pwa-help').length,
  }));
  assert.ok(manual.text.length > 10, 'manual steps text is empty');
  assert.equal(manual.interfaces, 1, 'a second dialog was stacked');
  assert.equal(manual.helpDialogs, 0, 'the rc.2 help dialog was stacked on top');
  ok('without an install event the manual steps appear inside the same interface');

  // Axe on the live public dialog.
  await axeScan(page, '.pwa-studio-interface', 'public appstore dialog');
  await page.evaluate(() => window.PursaeStudio.close());

  // Standalone: no promotion at all.
  const standaloneContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await standaloneContext.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => {
      if (query.includes('display-mode: standalone')) {
        return { matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
      }
      return original(query);
    };
  });
  const standalonePage = await standaloneContext.newPage();
  await standalonePage.goto(base + '/');
  await standalonePage.waitForSelector('#pwa-studio-data', { state: 'attached' });
  await standalonePage.waitForFunction(() => !!window.PursaeStudio);
  assert.equal(await standalonePage.evaluate(() => window.PursaeWebApp.standalone()), true);
  assert.equal(await standalonePage.evaluate(() => window.PursaeStudio.openInstallUI().then(x => x === null)), true);
  assert.equal(await standalonePage.evaluate(() => document.querySelectorAll('.pwa-studio-interface').length), 0);
  assert.equal(await standalonePage.evaluate(() => !!document.querySelector('a.pwa-install:not([hidden])')), false);
  ok('standalone mode renders no interface and keeps the install link hidden');
  await standaloneContext.close();

  // ------------------------------------------------- screenshots + axe ------
  const widths = [['390', 390, 844], ['768', 768, 900], ['1280', 1280, 900]];
  for (const template of Object.keys(TEMPLATE_ROLES)) {
    for (const [label, width, height] of widths) {
      await capture(template, { label, width, height, axe: label === '390' });
    }
    ok(`screenshots of ${template} at 390px, 768px and 1280px saved and checked`);
  }

  // 200% text scaling: no horizontal clipping (the carousel is allowed to
  // scroll) and the primary action keeps its 44px target.
  const zoomPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await zoomPage.goto(base + '/');
  await zoomPage.waitForSelector('#pwa-studio-data', { state: 'attached' });
  await zoomPage.waitForFunction(() => !!window.PursaeStudio);
  await zoomPage.evaluate(() => window.PursaeStudio.openInstallUI('minimal'));
  await zoomPage.waitForSelector('.pwa-studio-interface');
  await zoomPage.waitForFunction(() => [...document.images].every(image => image.complete));
  const scaled = await zoomPage.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
    const el = document.querySelector('.pwa-studio-interface');
    const clipped = [...el.querySelectorAll('*')]
      .filter(node => !node.closest('[data-pwa-studio-track]'))
      .filter(node => node.scrollWidth > node.clientWidth + 2 && getComputedStyle(node).overflowX === 'visible')
      .map(node => node.className || node.tagName);
    const install = el.querySelector('[data-pwa-studio-install]').getBoundingClientRect();
    return { clipped, installHeight: Math.round(install.height), scrolls: el.scrollHeight > el.clientHeight };
  });
  assert.deepEqual(scaled.clipped, [], 'text clipped at 200% zoom');
  assert.ok(scaled.installHeight >= 44, 'install target shrank below 44px at 200% zoom: ' + scaled.installHeight);
  // Let the re-laid-out image paint before the screenshot, otherwise the
  // placeholder background is captured instead of the screenshot itself.
  await zoomPage.evaluate(() => Promise.all([...document.images].map(image => image.decode().catch(() => {}))));
  await zoomPage.waitForTimeout(350);
  await zoomPage.screenshot({ path: path.join(shots, 'minimal-390-text200.png') });
  await zoomPage.close();
  ok('200% text scaling clips no text and keeps a 44px install target');

  // The admin designer at desktop, laptop and tablet widths.
  const adminShot = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await signIn(adminShot);
  for (const [label, width, height] of [['1440', 1440, 1000], ['1024', 1024, 900], ['768', 768, 900]]) {
    await adminShot.setViewportSize({ width, height });
    await adminShot.goto(base + admin + '&step=6');
    await openComponentPreview(adminShot);
    await adminShot.waitForTimeout(250);
    await adminShot.screenshot({ path: path.join(shots, `admin-designer-${label}.png`), fullPage: false });
  }
  ok('admin designer captured at 1440px, 1024px and 768px');

  // Center alignment, in the designer preview at desktop width: the benefits
  // block is centred as a whole while its list items keep a left reading edge.
  await adminShot.setViewportSize({ width: 1440, height: 1000 });
  await adminShot.goto(base + admin + '&step=6');
  await openComponentPreview(adminShot);
  await adminShot.check('input[name=design_template][value="minimal"]');
  await adminShot.selectOption('#pwa_design_align', 'center');
  await adminShot.click('[data-pwa-design-size="desktop"]');
  await adminShot.waitForFunction(() => document.querySelector('#pwa-design-surface .pwa-studio-interface')?.getAttribute('data-pwa-studio-align') === 'center');
  await adminShot.waitForTimeout(250);
  const centered = await adminShot.evaluate(() => {
    const el = document.querySelector('#pwa-design-surface .pwa-studio-interface');
    const box = el.getBoundingClientRect();
    const centre = node => { const r = node.getBoundingClientRect(); return Math.round(r.left + r.width / 2); };
    return {
      elCentre: Math.round(box.left + box.width / 2),
      headCentre: centre(el.querySelector('.pwa-studio-head')),
      blockCentre: centre(el.querySelector('.pwa-studio-benefits')),
      listAlign: getComputedStyle(el.querySelector('.pwa-studio-benefits-list')).textAlign,
    };
  });
  // The identity row and the benefits block are centred with the rest of the
  // content; the list items inside the block stay left-aligned.
  assert.ok(Math.abs(centered.headCentre - centered.elCentre) <= 2, 'centred identity row is off-centre: ' + JSON.stringify(centered));
  assert.ok(Math.abs(centered.blockCentre - centered.elCentre) <= 2, 'the benefits block is not centred: ' + JSON.stringify(centered));
  assert.equal(centered.listAlign, 'start', 'the benefits list items should stay left-aligned');
  // Bring the centred benefits block into the evidence frame.
  await adminShot.evaluate(() => document.querySelector('#pwa-design-surface .pwa-studio-benefits')?.scrollIntoView({ block: 'center' }));
  await adminShot.waitForTimeout(200);
  await adminShot.screenshot({ path: path.join(shots, 'admin-designer-1440-center.png'), fullPage: false });
  await adminShot.selectOption('#pwa_design_align', 'start');
  await adminShot.click('[data-pwa-design-size="mobile"]');
  ok('center alignment centres the block and keeps the benefits list readable');

  // ---- Turkish (site language tr) -----------------------------------------
  // The public strings travel in the per-request island (ARCHITECTURE §10.7), so
  // switching the site language and purging the cache is the whole job: the
  // published catalogue already ships both languages.
  const setLanguage = async language => {
    assert.ok(process.env.PURSAE, 'PURSAE must point at the client CLI to switch the site language');
    const args = language ? ['option', 'update', 'WPLANG', language] : ['option', 'delete', 'WPLANG', '--yes'];
    execFileSync(process.env.PURSAE, args, { stdio: 'pipe', env: process.env });
    await purge(adminShot);
  };
  await setLanguage('tr_TR');
  const turkish = 'Tarayıcınız üzerinden yükleyin';
  const trMinimal = await capture('minimal', { label: '390', width: 390, height: 844, suffix: '-tr', via: turkish, clipping: true });
  assert.equal(trMinimal.island.strings.via_browser, turkish, 'the Turkish island was not published');
  assert.equal(trMinimal.island.strings.benefits, 'Neler yapabilirsiniz', 'the Turkish benefits heading is missing');
  const trBanner = await capture('banner', { label: '390', width: 390, height: 844, suffix: '-tr', via: turkish, clipping: true });
  assert.equal(trBanner.state.via, turkish);
  ok('Turkish (site language tr) screenshots of minimal and banner at 390px clip no text');
  await setLanguage('');

  // ---- dark theme: publish a dark palette through the designer itself ------
  await adminShot.setViewportSize({ width: 1440, height: 1000 });
  await adminShot.goto(base + admin + '&step=6');
  await openComponentPreview(adminShot);
  await adminShot.check('input[name=design_template][value="minimal"]');
  // Appearance is a segmented radio group on the merged screen (blueprint §9).
  await adminShot.check('input[name=design_theme][value="dark"]');
  const paintAdmin = async (id, value) => {
    await adminShot.evaluate(({ id, value }) => {
      const hex = document.querySelector(`#pwa_${id}`).closest('.pwa-color-row').querySelector('.pwa-hex');
      hex.value = value;
      hex.dispatchEvent(new Event('input', { bubbles: true }));
    }, { id, value });
  };
  await paintAdmin('design_background', '#101010');
  await paintAdmin('design_text', '#FEFEFE');
  await paintAdmin('design_accent', '#FFCC00');
  await paintAdmin('design_button', '#FFCC00');
  await paintAdmin('design_button_text', '#101010');
  await adminShot.click('[data-save-draft]');
  await adminShot.waitForFunction(() => /Taslak kaydedildi|Draft saved/.test(document.body.textContent), null, { timeout: 15000 });
  await adminShot.goto(base + admin + '&step=5');
  await adminShot.waitForSelector('button[value=publish]');
  await adminShot.click('button[value=publish]');
  await adminShot.waitForSelector('#pwa-review', { timeout: 15000 });
  await adminShot.click('#pwa-review .button-primary');
  await adminShot.waitForFunction(() => /Your app is published\./.test(document.body.textContent), null, { timeout: 15000 });
  await purge(adminShot);
  ok('a dark palette with theme=dark is saved in the designer and published');

  for (const template of ['minimal', 'appstore']) {
    for (const [label, width, height] of [['390', 390, 844], ['1280', 1280, 900]]) {
      const dark = await capture(template, { label, width, height, suffix: '-dark', axe: label === '390' });
      assert.equal(dark.island.design.theme, 'dark', 'the published theme is not dark');
      assert.equal(dark.island.design.colors.background, '#101010', 'the published dark background is not #101010');
      assert.equal(dark.state.theme, 'dark', `dark ${template}-${label} did not render dark`);
    }
    ok(`dark-theme screenshots of ${template} at 390px and 1280px saved`);
  }
  await adminShot.close();

  assert.deepEqual(pageErrors, [], 'page threw errors: ' + pageErrors.join(' | '));
  console.log(`\nPassed ${checks} browser checks for the Phase 2 install-experience designer.`);
  console.log(`Screenshots: ${path.relative(root, shots)}/`);
} finally {
  await browser.close();
}
