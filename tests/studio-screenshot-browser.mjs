// Real-browser harness for the Phase 3 screenshot designer.
//
// Disposable local Pursae fixture only (tests/release/fixture.sh, optionally with
// PURSAE_DEV_UNSIGNED=1 for a working-tree build). Chromium via Playwright.
// The file exports real images, saves the downloads and inspects them with Node
// and ImageMagick, uploads one through the UI, adds it to the draft, publishes,
// checks the manifest, exercises undo/redo and batch export, and records screens.
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE,
//      PLAYWRIGHT_MODULE (optional), EVIDENCE_DIR (default
//      docs/studio/evidence/phase3), PWA_CHROMIUM (default /usr/bin/chromium),
//      PURSAE (client CLI, for the cache purge through the admin session only).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:18830';
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase3');
const screens = path.join(evidence, 'screens');
const exportsDir = path.join(evidence, 'exports');
const chromiumPath = process.env.PWA_CHROMIUM || '/usr/bin/chromium';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname), 'loopback fixture only');
const user = process.env.PWA_TEST_USER;
const password = process.env.PWA_TEST_PASSWORD;
assert.ok(user && password, 'PWA_TEST_USER/PWA_TEST_PASSWORD are required');
const axeSource = process.env.AXE_SOURCE ? fs.readFileSync(process.env.AXE_SOURCE, 'utf8') : '';
assert.ok(axeSource, 'AXE_SOURCE must point to a local axe-core browser bundle');
fs.mkdirSync(screens, { recursive: true });
fs.mkdirSync(exportsDir, { recursive: true });

// Scratch lives under .build/ (gitignored) and is removed at the end.
const scratch = fs.mkdtempSync(path.join(root, '.build', 'screenshot-browser-'));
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

let checks = 0;
const ok = (label) => { checks += 1; console.log(`ok ${checks} - ${label}`); };

const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const manifestUrl = base + '/wp-json/pursae-web-app/v1/manifest';

function makeSourceImage() {
  const file = path.join(scratch, 'source-mobile.png');
  execFileSync('magick', [
    '-size', '900x1600', 'xc:#f7f8fb',
    '-fill', '#0f172a', '-draw', 'rectangle 0,0 900,170',
    '-fill', '#dbeafe', '-draw', 'rectangle 56,60 380,110',
    '-fill', '#1d4ed8', '-draw', 'rectangle 56,230 844,520',
    '-fill', '#93c5fd', '-draw', 'rectangle 84,262 520,300',
    '-fill', '#bfdbfe', '-draw', 'rectangle 84,330 720,352',
    '-fill', '#e2e8f0', '-draw', 'rectangle 56,560 844,760',
    '-fill', '#cbd5e1', '-draw', 'rectangle 56,800 844,832',
    '-draw', 'rectangle 56,862 620,892',
    '-draw', 'rectangle 56,922 748,952',
    '-fill', '#1d4ed8', '-draw', 'roundrectangle 56,1030 366,1110 24,24',
    '-fill', '#94a3b8', '-draw', 'rectangle 56,1190 844,1560',
    file,
  ], { stdio: 'pipe' });
  return file;
}

const sourceImage = makeSourceImage();
const textFile = path.join(scratch, 'not-an-image.png');
fs.writeFileSync(textFile, 'this is not a PNG, it is plain text\n');
// A valid 24-byte PNG header with impossible dimensions: passes the header read,
// then fails when the browser tries to decode it.
const corruptPng = path.join(scratch, 'corrupt.png');
{
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(720, 16);
  bytes.writeUInt32BE(1280, 20);
  fs.writeFileSync(corruptPng, bytes);
}
// A PNG header that claims 8000x6000 (48 MP) is refused before decoding.
const bigPixels = path.join(scratch, 'too-many-pixels.png');
{
  const bytes = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(8000, 16);
  bytes.writeUInt32BE(6000, 20);
  fs.writeFileSync(bigPixels, bytes);
}
// A real PNG with 26 MiB of trailing bytes: refused by file size before decode.
const tooLarge = path.join(scratch, 'too-large.png');
fs.writeFileSync(tooLarge, fs.readFileSync(sourceImage));
fs.appendFileSync(tooLarge, Buffer.alloc(26 * 1024 * 1024, 0));

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}
function magic(file) {
  const bytes = fs.readFileSync(file);
  const png = bytes.length >= 8 && bytes[0] === 0x89 && bytes.toString('ascii', 1, 4) === 'PNG';
  const jpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  return { png, jpeg, bytes, size: bytes.length };
}
function inspect(file) {
  const raw = execFileSync('magick', ['identify', '-format', '%w %h %m %[channels]', file]).toString().trim();
  const [width, height, format, channels] = raw.split(/\s+/);
  return { width: Number(width), height: Number(height), format, channels };
}
function stddev(file, geometry) {
  return Number(execFileSync('magick', [file, '-crop', geometry, '-format', '%[fx:standard_deviation]', 'info:']).toString());
}

async function signIn(page) {
  await page.goto(base + '/wp-login');
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForLoadState('domcontentloaded'), page.click('#loginform [type=submit]')]);
  await page.goto(base + adminUrl);
  await page.waitForSelector('#pwa-admin-screen');
}

// The plugin cannot purge the cache itself (ARCHITECTURE §2.4/§10.1); the
// administrator's own browser can, which is what this fixture run does.
async function purge(page) {
  const result = await page.evaluate(async () => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/pursae/v1/cache/purge', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': nonce },
      body: JSON.stringify({ all: true }),
    });
    return { status: response.status, body: await response.text() };
  });
  assert.equal(result.status, 200, 'cache purge: ' + result.body);
}

const ready = (page) => page.waitForFunction(
  () => document.querySelector('#pwa-shot-designer')?.dataset.pwaShotsReady === 'true', null, { timeout: 25000 });

async function openDesigner(page) {
  // The editor is a focused workspace opened from a gallery card ("Edit design",
  // blueprint §6.2). The harness retries the whole open while the freshly
  // installed package is picked up by the host, and never hides a real error:
  // after the last attempt the readiness timeout is the reported failure.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await page.goto(base + adminUrl + '&tab=screenshots');
    const found = await page.waitForSelector('#pwa-gallery', { timeout: 5000 }).catch(() => null);
    if (!found) { await page.waitForTimeout(3000); continue; }
    try {
      if (!(await page.locator('#pwa-gallery [data-pwa-shot]').count())) {
        await page.click('[data-pwa-add-open]');
        await page.click('[data-pwa-add="library"]');
        await page.waitForSelector('dialog.pwa-library .pwa-library-item:not(:disabled)', { timeout: 20000 });
        // S4: pick a PORTRAIT image. The fixture library holds a 720×1280 mobile
        // and a 1280×720 desktop image; the gallery adds to the active (Mobile)
        // group, and the editor below exports at mobile-720. Picking whatever
        // tile happens to be first put a landscape image in the Mobile group, so
        // the later add was refused by the group's one-shape rule (the product
        // bug this exposed: the refusal was invisible — fixed in the editor).
        const portrait = page.locator('dialog.pwa-library .pwa-library-item:not(:disabled)').filter({ hasText: /7\d\d × 1[0-9]{3} px|1[0-9]{3} × 1[0-9]{3} px/ });
        if (await portrait.count()) await portrait.first().click();
        else await page.locator('dialog.pwa-library .pwa-library-item:not(:disabled)').first().click();
        await page.waitForTimeout(300);
        const saveButton = await page.locator('[data-save-draft]').count() ? '[data-save-draft]' : '[data-save-draft-mobile]';
        await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click(saveButton)]);
        await page.goto(base + adminUrl + '&tab=screenshots');
      }
      await page.locator('#pwa-gallery [data-pwa-shot]').first().locator('[data-pwa-shot-edit]').click();
      await page.waitForFunction(() => {
        const host = document.querySelector('#pwa-shot-designer');
        return host && !host.hidden && host.dataset.pwaShotsReady === 'true';
      }, null, { timeout: 15000 });
      // The chosen screenshot is decoded asynchronously; the editor is only
      // "open" for this harness once the bitmap is on the canvas.
      await page.waitForFunction(() => window.PursaeShotDesigner.state().source !== null, null, { timeout: 20000 });
      // S4: the target group is a VISIBLE control with a visible label, so the
      // "choose the other group" advice on a refused add can be followed.
      const group = page.locator('#pwa-shot-group');
      assert.equal(await group.isVisible(), true, 'the editor target group is not visible');
      assert.ok(((await page.textContent('label[for="pwa-shot-group"]')) || '').trim().length > 0, 'the target group has no visible label');
      return;
    } catch (error) {
      console.log('editor did not become ready, retrying: ' + String(error).slice(0, 200));
      await page.waitForTimeout(3000);
    }
  }
  throw Error('the screenshot editor never became ready');
}

// The toolbar overflow holds the secondary operations (download, save to the
// Media Library, duplicate, delete, batch); it must be opened before a click.
async function openMenu(page) {
  await page.evaluate(() => {
    const menu = document.querySelector('#pwa-shot-saved-controls details.pwa-toolbar-menu');
    if (menu) menu.open = true;
  });
}
async function closeMenu(page) {
  await page.evaluate(() => {
    const menu = document.querySelector('#pwa-shot-saved-controls details.pwa-toolbar-menu');
    if (menu) menu.open = false;
  });
}
async function clickControl(page, selector) {
  await openMenu(page);
  await page.click(selector);
  // Close it again: the panel floats over the inspector and would intercept the
  // next control this harness clicks.
  await closeMenu(page);
}
async function editObject(page, name) {
  await page.click(`[data-pwa-object-tab="${name}"]`);
  await page.evaluate(() => document.querySelectorAll('#pwa-shot-controls details').forEach(node => { node.open = true; }));
}

const state = (page) => page.evaluate(() => window.PursaeShotDesigner.state());

async function pickDraftSource(page, index = 1) {
  await editObject(page, 'screenshot');
  await page.selectOption('#pwa-shot-source-draft', { index });
  await page.waitForFunction(() => window.PursaeShotDesigner.state().source !== null, null, { timeout: 25000 });
}

async function pickFile(page, file) {
  await page.setInputFiles('#pwa-shot-file', file);
}

async function chooseLocal(page) {
  await pickFile(page, sourceImage);
  await page.waitForFunction(() => {
    const s = window.PursaeShotDesigner.state();
    return s.source && s.source.width === 900 && s.source.height === 1600;
  }, null, { timeout: 25000 });
}

async function setTemplate(page, template) {
  // Templates are visual cards in the left rail, rendered with this screenshot.
  await page.click('[data-pwa-template="' + template + '"]');
  await page.waitForFunction(expected => document.querySelector('#pwa-shot-canvas') && window.PursaeShotDesigner.state().designs.find(d => d.id === window.PursaeShotDesigner.state().activeId).template === expected, template);
}
async function setPreset(page, key) {
  await editObject(page, 'export');
  await page.selectOption('#pwa_shot_preset', key);
  const defined = {
    'mobile-720': [720, 1280], 'mobile-1080': [1080, 1920], 'mobile-2160': [1080, 2160],
    'desktop-720': [1280, 720], 'desktop-1080': [1920, 1080],
  }[key];
  await page.waitForFunction(([w, h]) => {
    const canvas = document.querySelector('#pwa-shot-canvas');
    return canvas.width === w && canvas.height === h;
  }, defined);
}

async function exportNow(page) {
  const serial = await page.evaluate(() => window.PursaeShotDesigner.state().exportSerial);
  const started = Date.now();
  // The focused editor has ONE primary ("Use in my app"); the export step of
  // that machine is the same call and produces the same Blob this harness
  // measures (blueprint §6.2: export is a step, not a fourth button).
  await page.evaluate(() => globalThis.PursaeShotDesigner.export());
  await page.waitForFunction(expected => window.PursaeShotDesigner.state().exportSerial > expected && !!window.PursaeShotDesigner.state().exported, serial, { timeout: 30000 });
  const exported = await page.evaluate(() => window.PursaeShotDesigner.state().exported);
  exported.exportMs = Date.now() - started;
  console.log(`export timing: ${exported.width}x${exported.height} ${exported.mime} ${exported.exportMs} ms (click to exported state)`);
  return exported;
}

async function downloadTo(page, file) {
  await openMenu(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#pwa-shot-download')]);
  await closeMenu(page);
  await download.saveAs(file);
  return file;
}

async function axeScan(page, selector, label) {
  await page.addScriptTag({ content: axeSource });
  const report = await page.evaluate(async ({ selector }) => {
    const result = await window.axe.run(selector, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    });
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

async function restMedia(page, id) {
  return page.evaluate(async (mediaId) => {
    const nonce = (await (await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin' })).text()).trim();
    const response = await fetch('/wp-json/wp/v2/media?include=' + encodeURIComponent(mediaId) + '&_fields=id,source_url,mime_type,media_details', {
      headers: { 'X-WP-Nonce': nonce }, credentials: 'same-origin',
    });
    return { status: response.status, body: await response.json() };
  }, id);
}

const manifest = async () => (await fetch(manifestUrl)).text();

// Reads the DRAFT screenshots from the server-rendered Screenshots tab without
// navigating away from the designer (a navigation would drop unsaved designs and
// the batch selection).
async function draftScreenshots(page) {
  return page.evaluate(async () => {
    const html = await (await fetch('/wp-admin/admin?page=pursae-web-app&step=3', { credentials: 'same-origin' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const collect = prefix => {
      const slots = {};
      for (const input of doc.querySelectorAll(`input[name^="${prefix}"]`)) {
        const match = /^(mobile|desktop)_(\d+)_(src|w|h)$/.exec(input.name);
        if (!match || !input.value) continue;
        const id = match[1] + '_' + match[2];
        slots[id] = slots[id] || {};
        slots[id][match[3]] = input.value;
      }
      return Object.values(slots).filter(entry => entry.src).map(entry => ({
        src: entry.src,
        width: Number(entry.w || 0),
        height: Number(entry.h || 0),
      }));
    };
    return { mobile: collect('mobile_'), desktop: collect('desktop_') };
  });
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(String(error)));
page.on('console', message => {
  if (message.type() === 'error') pageErrors.push('console: ' + message.text());
});
const allowedFetchErrors = [];
const allowed = (text) => allowedFetchErrors.some(pattern => text.includes(pattern));

// The fixture is reused between runs; the draft screenshots are emptied first so
// group limits and the "exactly one was added" assertions start from zero.
async function resetScreenshots(page) {
  await page.goto(base + adminUrl + '&tab=screenshots');
  await page.waitForSelector('#pwa-gallery');
  for (const group of ['mobile', 'desktop']) {
    await page.evaluate(value => globalThis.PursaeShots.group(value), group);
    const pane = `#pwa-gallery [data-pwa-gallery-pane="${group}"]`;
    for (;;) {
      const cards = page.locator(`${pane} [data-pwa-shot]`);
      if (!(await cards.count())) break;
      await cards.first().locator('[data-pwa-shot-remove]').click();
      await page.locator('dialog.pwa-confirm-dialog button.pwa-danger').click();
      await page.waitForTimeout(80);
    }
  }
  const saveButton = await page.locator('[data-save-draft]').count() ? '[data-save-draft]' : '[data-save-draft-mobile]';
  const posted = page.waitForResponse(response => response.request().method() === 'POST', { timeout: 20000 }).catch(() => null);
  await page.click(saveButton);
  await posted;
  await page.waitForLoadState('load');
  await page.waitForTimeout(200);
}

try {
  // ------------------------------------------------- assets are lazy --------
  const adminRequests = [];
  page.on('request', request => adminRequests.push(request.url()));
  await signIn(page);
  await page.goto(base + '/wp-admin/');
  await page.waitForFunction(() => document.readyState === 'complete');
  await page.waitForTimeout(700);
  const leaked = adminRequests.filter(url => /shot-designer\.css|screenshot-layout\.js|studio-screenshot-designer\.js/.test(url));
  assert.deepEqual(leaked, [], 'screenshot designer assets leaked onto the dashboard');
  ok('screenshot designer assets are not requested on the WordPress dashboard');

  await resetScreenshots(page);
  // ------------------------------------------------- designer shell ---------
  await openDesigner(page);
  const initial = await state(page);
  assert.ok(initial.designs.length >= 1, 'the editor opens with an editable design');
  assert.ok(initial.designs[0].source, 'the editor opens with the selected gallery screenshot as its source');
  assert.equal(await page.isHidden('#pwa-shot-add'), true, 'Add to draft is hidden before an upload');
  assert.equal(await page.inputValue('#pwa_shot_preset'), 'mobile-720');
  const editorShape = await page.evaluate(() => ({
    rail: !!document.querySelector('#pwa-shot-rail'),
    inspector: !!document.querySelector('#pwa-shot-controls'),
    canvas: !!document.querySelector('#pwa-shot-canvas'),
    templates: document.querySelectorAll('[data-pwa-template]').length,
    saved: !!document.querySelector('#pwa-shot-list'),
  }));
  assert.equal(editorShape.rail, true, 'the editor has no left rail');
  assert.equal(editorShape.inspector, true, 'the editor has no inspector');
  assert.equal(editorShape.canvas, true, 'the editor has no canvas');
  assert.equal(editorShape.templates, 6, 'the rail does not show Original + the five templates');
  assert.equal(editorShape.saved, true, 'the saved-design list is missing');
  await axeScan(page, '#pwa-shot-designer', 'screenshot editor');
  ok('the screenshot editor opens with a rail, a canvas, an inspector and an empty saved list');

  await page.click('#pwa-shot-choose-media');
  await page.waitForSelector('dialog.pwa-library', { state: 'visible' });
  await page.waitForSelector('.pwa-library-item', { timeout: 20000 });
  assert.ok(await page.locator('.pwa-library-item').count() >= 1, 'the Media Library picker listed no images');
  await page.click('.pwa-library-close');
  await page.waitForFunction(() => !document.querySelector('.pwa-library'));
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'pwa-shot-choose-media', 'focus was not restored to the trigger');
  ok('the existing Media Library picker opens from the designer, closes and restores focus');

  // ------------------------------------------------- invalid inputs ---------
  // The editor already shows the gallery screenshot, so "refused" means the
  // source is unchanged, not that there is no source at all.
  const baselineSource = (await state(page)).source;
  const hiddenBefore = await page.inputValue('[name=pwa_screenshot_designs]');
  await pickFile(page, textFile);
  await page.waitForFunction(() => /PNG or JPEG/.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 10000 });
  assert.deepEqual((await state(page)).source, baselineSource, 'a text file must not become a source');
  ok('a non-image file is refused with a friendly error');

  await pickFile(page, corruptPng);
  await page.waitForFunction(() => /could not be decoded|PNG or JPEG/.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 10000 });
  assert.deepEqual((await state(page)).source, baselineSource, 'a corrupt PNG must not become a source');
  ok('a corrupted PNG is refused at decode time');

  const bigStart = Date.now();
  await pickFile(page, bigPixels);
  await page.waitForFunction(() => /40 megapixels/.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 10000 });
  console.log(`40 MP refusal: ${Date.now() - bigStart} ms from selecting the file to the status text (includes the harness's own setInputFiles round trip)`);
  ok('an image above 40 megapixels is refused before decoding');

  await pickFile(page, tooLarge);
  await page.waitForFunction(() => /25 MiB/.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 10000 });
  ok('a file above 25 MiB is refused before decoding');

  await page.fill('#pwa-shot-source-url', 'https://evil.example/promo.png');
  await page.click('#pwa-shot-use-url');
  await page.waitForFunction(() => /same-site Media Library/.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 10000 });
  assert.deepEqual((await state(page)).source, baselineSource, 'cross-origin URL must not become a source');
  assert.equal(await page.inputValue('[name=pwa_screenshot_designs]'), hiddenBefore, 'failed picks changed the form payload');
  ok('a cross-origin image URL is refused by the shared URL validator');

  // ------------------------------------------------- local source + text ----
  await chooseLocal(page);
  assert.equal((await state(page)).designs[0].source, 'local');
  assert.match(await page.inputValue('[name=pwa_screenshot_designs]'), /"source":"local"/);
  await editObject(page, 'headline');
  await page.fill('#pwa_shot_headline', 'Türkçe Ğüşiöç İı');
  await page.fill('#pwa_shot_description', 'Uygulama mağazasına hoş geldiniz');
  await page.selectOption('#pwa_shot_text_pos', 'top');
  await setTemplate(page, 'feature');
  await page.waitForTimeout(350);
  ok('a local file becomes the source without being uploaded');

  await editObject(page, 'frame');
  await page.fill('#pwa_shot_radius', '40');
  await page.waitForTimeout(300);
  await clickControl(page, '#pwa-shot-reset');
  await page.waitForFunction(() => document.querySelector('#pwa_shot_radius').value === '24');
  assert.equal(await page.inputValue('#pwa_shot_headline'), 'Türkçe Ğüşiöç İı', 'reset must keep the author text');
  assert.equal((await state(page)).designs[0].source, 'local', 'reset must keep the source');
  ok('reset restores the style defaults but keeps the source and the text');

  await setTemplate(page, 'pure');
  await setPreset(page, 'mobile-720');
  await exportNow(page);
  const plainFile = path.join(scratch, 'no-gradient.png');
  await downloadTo(page, plainFile);
  const plainHash = sha256(fs.readFileSync(plainFile));
  await editObject(page, 'background');
  await page.check('#pwa_shot_gradient_enabled');
  await page.locator('#pwa_shot_gradient_hex').fill('#0e7490');
  await page.waitForTimeout(350);
  await exportNow(page);
  const gradientFile = path.join(scratch, 'gradient.png');
  await downloadTo(page, gradientFile);
  assert.notEqual(sha256(fs.readFileSync(gradientFile)), plainHash, 'the gradient did not change the exported pixels');
  ok('the optional two-stop gradient changes the exported image');

  // ------------------------------------------- every template x preset -----
  const combos = [];
  for (const template of ['pure', 'device', 'feature', 'split', 'fullbleed']) {
    for (const [preset, format] of [['mobile-720', 'png'], ['desktop-720', 'png']]) {
      await setTemplate(page, template);
      await setPreset(page, preset);
      await editObject(page, 'export');
      await page.selectOption('#pwa_shot_format', template === 'split' && preset === 'desktop-720' ? 'jpeg' : format);
      if (template === 'split' && preset === 'desktop-720') {
        await page.locator('#pwa_shot_quality').evaluate(element => {
          element.value = '85';
          element.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }
      const meta = await exportNow(page);
      const [width, height] = preset === 'mobile-720' ? [720, 1280] : [1280, 720];
      assert.equal(meta.width, width, `${template}/${preset}: exported width`);
      assert.equal(meta.height, height, `${template}/${preset}: exported height`);
      const mime = template === 'split' && preset === 'desktop-720' ? 'image/jpeg' : 'image/png';
      assert.equal(meta.mime, mime, `${template}/${preset}: exported MIME read back from the Blob`);
      const ext = mime === 'image/png' ? 'png' : 'jpg';
      const file = path.join(exportsDir, `${template}-${preset}.${ext}`);
      await downloadTo(page, file);
      const m = magic(file);
      if (mime === 'image/png') assert.equal(m.png, true, `${file}: PNG magic bytes`);
      else assert.equal(m.jpeg, true, `${file}: JPEG magic bytes`);
      const info = inspect(file);
      assert.equal(info.width, width, `${file}: measured width`);
      assert.equal(info.height, height, `${file}: measured height`);
      assert.equal(info.format.toLowerCase(), ext === 'png' ? 'png' : 'jpeg', `${file}: measured format`);
      if (mime === 'image/jpeg') {
        assert.ok(!info.channels.includes('a'), `${file}: JPEG must not carry an alpha channel (${info.channels})`);
      }
      combos.push({ template, preset, mime, file, size: m.size, info });
    }
    ok(`template ${template} exports at 720x1280 and 1280x720 and the files match`);
  }
  console.log('exported files: ' + combos.map(c => `${path.basename(c.file)} ${c.info.width}x${c.info.height} ${c.mime} ${c.size}B`).join(' | '));

  // Turkish text is really painted: the text band must not be a flat colour.
  const textBand = combos.find(c => c.template === 'feature' && c.preset === 'mobile-720').file;
  const textDeviation = stddev(textBand, '720x300+0+40');
  assert.ok(textDeviation > 0.02, `Turkish headline band looks blank (stddev ${textDeviation})`);
  console.log(`Turkish headline band standard deviation: ${textDeviation.toFixed(4)}`);
  ok('the Turkish headline is rendered into real pixels');

  // Presets beyond the two matrix sizes still work.
  await setPreset(page, 'mobile-1080');
  const phone = await exportNow(page);
  assert.equal(`${phone.width}x${phone.height}`, '1080x1920');
  await setPreset(page, 'mobile-2160');
  const tall = await exportNow(page);
  assert.equal(`${tall.width}x${tall.height}`, '1080x2160');
  await setPreset(page, 'desktop-1080');
  const wide = await exportNow(page);
  assert.equal(`${wide.width}x${wide.height}`, '1920x1080');
  ok('the 1080x2160 and 1920x1080 presets export at exactly their size');

  // ------------------------------------------------- undo / redo -----------
  await setPreset(page, 'mobile-720');
  await setTemplate(page, 'feature');
  await editObject(page, 'screenshot');
  const originalX = await page.inputValue('#pwa_shot_x');
  await page.fill('#pwa_shot_x', '120');
  await page.waitForTimeout(400);
  assert.equal(await page.inputValue('#pwa_shot_x'), '120');
  await page.click('#pwa-shot-undo');
  assert.equal(await page.inputValue('#pwa_shot_x'), originalX, 'undo restores the previous X offset');
  await page.click('#pwa-shot-redo');
  assert.equal(await page.inputValue('#pwa_shot_x'), '120', 'redo restores the edit');
  ok('undo and redo restore the previous and next design state');

  await page.focus('#pwa-shot-canvas');
  const beforeKeys = Number(await page.inputValue('#pwa_shot_x'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(Number(await page.inputValue('#pwa_shot_x')), beforeKeys + 20, 'arrow keys move by 10px');
  const beforeScale = Number(await page.inputValue('#pwa_shot_scale'));
  await page.keyboard.press('+');
  assert.equal(Number(await page.inputValue('#pwa_shot_scale')), beforeScale + 5, '+ increases the scale');
  ok('the preview accepts arrow keys and +/- as a keyboard alternative to dragging');

  // ------------------------------------------------- save draft ------------
  // The focused editor covers the global action bar; its own "Save draft" is
  // the same submit and lands on the same confirmation.
  const saveResponse = page.waitForResponse(response => response.request().method() === 'POST', { timeout: 25000 });
  await clickControl(page, '#pwa-shot-save-draft');
  const saved = await saveResponse;
  assert.equal(saved.status(), 200, 'the save request failed: ' + saved.status());
  const savedHtml = await saved.text();
  assert.equal(/pwa-error/.test(savedHtml), false, 'the save response contains an error state');
  await page.waitForLoadState('load');
  ok('the screenshot design list saves through the existing nonce form');
  await openDesigner(page);
  const afterReload = await state(page);
  assert.ok(afterReload.designs.length >= 1);
  assert.equal(afterReload.designs[0].template, 'feature');
  // The design's style round-trips; the source is the gallery screenshot the
  // editor was opened from. A local file was never stored as bytes and is never
  // resurrected — the payload must not contain image data at all.
  assert.ok(afterReload.source, 'the reopened design does not render its source');
  const storedDesigns = await page.inputValue('[name=pwa_screenshot_designs]');
  assert.equal(/data:image/.test(storedDesigns), false, 'image bytes leaked into the stored design list');
  ok('reopening a design restores its style with the gallery screenshot, never stored image bytes');
  await chooseLocal(page);
  ok('re-selecting a local file re-enables preview and export');

  // ------------------------------------------------- upload ----------------
  const urlSource = await page.evaluate(() => {
    const sources = JSON.parse(document.querySelector('#pwa-shot-designer').dataset.pwaShots).sources;
    return sources.find(entry => entry.group === 'mobile');
  });
  assert.ok(urlSource, 'fixture has a mobile draft screenshot');
  const originalBytes = Buffer.from(await (await fetch(base + urlSource.src)).arrayBuffer());
  const originalHash = sha256(originalBytes);
  await pickDraftSource(page, 1);
  await setPreset(page, 'mobile-720');
  await exportNow(page);
  await clickControl(page, '#pwa-shot-upload');
  await page.waitForFunction(() => !!window.PursaeShotDesigner.state().uploaded, null, { timeout: 30000 });
  const uploaded = (await state(page)).uploaded;
  assert.equal(uploaded.mime, 'image/png');
  assert.equal(uploaded.width, 720);
  assert.equal(uploaded.height, 1280);
  const id = await page.getAttribute('#pwa-shot-attachment', 'data-pwa-attachment-id');
  const rest = await restMedia(page, id);
  assert.equal(rest.status, 200, 'attachment REST read: ' + JSON.stringify(rest.body));
  const attachment = rest.body[0];
  assert.equal(attachment.mime_type, 'image/png');
  assert.equal(attachment.media_details.width, 720);
  assert.equal(attachment.media_details.height, 1280);
  assert.equal(attachment.source_url.endsWith('.png'), true);
  const originalAfter = Buffer.from(await (await fetch(base + urlSource.src)).arrayBuffer());
  assert.equal(sha256(originalAfter), originalHash, 'the original attachment bytes changed');
  ok('Save to Media Library creates a new attachment and leaves the original file byte-identical');

  // ------------------------------------------------- add to draft ----------
  const manifestBeforeAdd = await manifest();
  const beforeDraft = await draftScreenshots(page);
  await openDesigner(page);
  await pickDraftSource(page, 1);
  await setPreset(page, 'mobile-720');
  await exportNow(page);
  await clickControl(page, '#pwa-shot-upload');
  await page.waitForFunction(() => !!window.PursaeShotDesigner.state().uploaded, null, { timeout: 30000 });
  const addedUpload = (await state(page)).uploaded;
  await page.fill('#pwa-shot-label', 'Generated promo 720');
  await clickControl(page, '#pwa-shot-add');
  await page.waitForFunction(() => document.body.textContent.includes('Screenshot added to the draft'), null, { timeout: 25000 });
  const draftWithUpload = await draftScreenshots(page);
  const added = draftWithUpload.mobile.find(entry => entry.src === addedUpload.url);
  assert.ok(added, 'the generated screenshot is not in the draft');
  assert.equal(added.width, 720);
  assert.equal(added.height, 1280);
  assert.equal(draftWithUpload.mobile.length, beforeDraft.mobile.length + 1, 'exactly one draft screenshot was added');
  assert.deepEqual(draftWithUpload.mobile.filter(entry => entry.src !== addedUpload.url), beforeDraft.mobile, 'existing draft screenshots changed');
  const manifestMid = await manifest();
  assert.equal(manifestMid, manifestBeforeAdd, 'the public manifest changed before Publish');
  ok('Add to draft stores real width/height/MIME in the draft and leaves the manifest untouched');

  await page.goto(base + adminUrl + '&step=5');
  await page.waitForSelector('#pwa-publish');
  await page.click('#pwa-publish');
  // Publishing always goes through the review sheet (blueprint §4).
  await page.waitForSelector('button[value=publish_confirm]');
  await page.click('button[value=publish_confirm]');
  await page.waitForFunction(() => document.body.textContent.includes('Your app is published.'), null, { timeout: 25000 });
  await purge(page);
  const published = JSON.parse(await manifest());
  const entry = published.screenshots.find(item => item.src === addedUpload.url);
  assert.ok(entry, 'published manifest is missing the generated screenshot');
  assert.equal(entry.sizes, '720x1280');
  assert.equal(entry.type, 'image/png');
  assert.equal(entry.form_factor, 'narrow');
  // The manifest metadata matches the real bytes of the uploaded file.
  const uploadedBytes = Buffer.from(await (await fetch(base + addedUpload.url)).arrayBuffer());
  const uploadedFile = path.join(scratch, 'uploaded.png');
  fs.writeFileSync(uploadedFile, uploadedBytes);
  const uploadedInfo = inspect(uploadedFile);
  assert.equal(`${uploadedInfo.width}x${uploadedInfo.height}`, entry.sizes);
  assert.equal(magic(uploadedFile).png, true);
  ok('after Publish the manifest entry matches the uploaded file size and MIME');

  // ------------------------------------------------- upload failure --------
  const manifestPublished = await manifest();
  const draftPublished = await draftScreenshots(page);
  await openDesigner(page);
  await pickDraftSource(page, 1);
  await setPreset(page, 'mobile-720');
  await exportNow(page);
  await page.route('**/wp-json/wp/v2/media', route => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"simulated"}' });
    return route.continue();
  });
  await clickControl(page, '#pwa-shot-upload');
  await page.waitForFunction(() => /upload failed/i.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 20000 });
  assert.equal((await state(page)).uploaded, null, 'a failed upload must not report an attachment');
  assert.equal(await page.isEnabled('#pwa-shot-download'), true, 'Download must stay available after an upload failure');
  await openMenu(page);
  assert.equal(await page.isVisible('#pwa-shot-download'), true);
  await closeMenu(page);
  await page.unroute('**/wp-json/wp/v2/media');
  assert.equal(await manifest(), manifestPublished, 'failed upload changed the manifest');
  const afterFailedUpload = await draftScreenshots(page);
  assert.deepEqual(afterFailedUpload, draftPublished, 'failed upload changed the draft screenshots');
  allowedFetchErrors.push('500');
  ok('a simulated upload failure shows an error, offers Download and changes nothing');

  // The same path for an account without upload_files: 403 must explain the
  // permission and keep the download/import fallback, not offer a dead button.
  await page.route('**/wp-json/wp/v2/media', route => {
    if (route.request().method() === 'POST') return route.fulfill({ status: 403, contentType: 'application/json', body: '{"code":"rest_cannot_create"}' });
    return route.continue();
  });
  await clickControl(page, '#pwa-shot-upload');
  await page.waitForFunction(() => /cannot upload/i.test(document.querySelector('#pwa-shot-status').textContent), null, { timeout: 20000 });
  assert.equal((await state(page)).uploaded, null);
  assert.equal(await page.isEnabled('#pwa-shot-download'), true);
  await openMenu(page);
  assert.equal(await page.isHidden('#pwa-shot-add'), true, 'no Add button without an uploaded attachment');
  await closeMenu(page);
  await page.unroute('**/wp-json/wp/v2/media');
  assert.equal(await manifest(), manifestPublished, 'forbidden upload changed the manifest');
  allowedFetchErrors.push('403');
  ok('a 403 upload explains the missing permission and keeps Download available');

  // ------------------------------------------------- batch -----------------
  await openDesigner(page);
  await pickDraftSource(page, 1);
  await setPreset(page, 'mobile-720');
  await editObject(page, 'headline');
  await page.fill('#pwa_shot_headline', 'Batch one');
  await clickControl(page, '#pwa-shot-duplicate');
  await page.waitForTimeout(200);
  let designs = (await state(page)).designs;
  assert.equal(designs.length, 2);
  await setPreset(page, 'desktop-720');
  await editObject(page, 'headline');
  await page.fill('#pwa_shot_headline', 'Batch two');
  await clickControl(page, '#pwa-shot-duplicate');
  await page.waitForTimeout(200);
  designs = (await state(page)).designs;
  assert.equal(designs.length, 3);
  await setPreset(page, 'mobile-1080');
  await editObject(page, 'headline');
  await page.fill('#pwa_shot_headline', 'Batch three');
  await clickControl(page, '#pwa-shot-select-all');
  await page.click(`[data-pwa-shot-open="${designs[0].id}"]`);
  await setTemplate(page, 'pure');
  await editObject(page, 'background');
  await page.locator('#pwa_shot_background_hex').fill('#0b1220');
  await page.waitForTimeout(350);
  await clickControl(page, '#pwa-shot-apply');
  await page.waitForTimeout(250);
  const applied = (await state(page)).designs;
  assert.equal(applied.length, 3);
  assert.ok(applied.every(entry => entry.template === 'pure'), 'batch apply did not set every selected template');
  assert.ok(applied.every(entry => entry.background === '#0b1220'), 'batch apply did not set every selected background');
  const grid = await page.evaluate(() => ({
    minis: document.querySelectorAll('#pwa-shot-list .pwa-shot-mini').length,
    images: [...document.querySelectorAll('#pwa-shot-list img.pwa-shot-mini')].filter(image => image.complete && image.naturalWidth > 0).length,
  }));
  assert.equal(grid.minis, 3, 'the saved-design grid does not show one preview per design');
  assert.ok(grid.images >= 1, 'the saved-design grid shows no rendered preview');
  await page.evaluate(() => document.querySelector('#pwa-shot-list').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(screens, 'admin-shot-designer-batch.png'), fullPage: false });
  ok('batch apply copies the active template and background to every selected design and the grid previews them');

  const batchDownloads = [];
  const onDownload = download => batchDownloads.push(download);
  page.on('download', onDownload);
  const draftBeforeBatch = await draftScreenshots(page);
  const manifestBeforeBatch = await manifest();

  // Start and cancel in the same task: the batch checks the cancel flag between
  // items, so at most the in-flight item can finish (a human click race would be
  // nondeterministic on these small canvases).
  await page.evaluate(() => {
    document.querySelector('#pwa-shot-batch').click();
    document.querySelector('#pwa-shot-cancel').click();
  });
  await page.waitForFunction(() => /cancelled/.test(document.querySelector('#pwa-shot-batch-status').textContent), null, { timeout: 30000 });
  const cancelledCount = batchDownloads.length;
  assert.ok(cancelledCount < 3, `cancel did not stop the batch (${cancelledCount} downloads)`);
  assert.equal(await manifest(), manifestBeforeBatch, 'cancelled batch changed the manifest');
  assert.deepEqual(await draftScreenshots(page), draftBeforeBatch, 'cancelled batch added draft screenshots');
  console.log(`cancelled batch after ${cancelledCount} of 3 items`);
  ok('cancelling a batch stops between items and leaves no stray screenshots');

  batchDownloads.length = 0;
  await clickControl(page, '#pwa-shot-batch');
  await page.waitForFunction(() => /Batch finished/.test(document.querySelector('#pwa-shot-batch-status').textContent), null, { timeout: 60000 });
  for (let i = 0; i < 60 && batchDownloads.length < 3; i += 1) await page.waitForTimeout(200);
  assert.equal(batchDownloads.length, 3, 'batch did not download three files');
  const expected = [
    { preset: '720x1280', headline: 'Batch one' },
    { preset: '1280x720', headline: 'Batch two' },
    { preset: '1080x1920', headline: 'Batch three' },
  ];
  for (const [index, download] of batchDownloads.entries()) {
    const file = path.join(exportsDir, download.suggestedFilename());
    await download.saveAs(file);
    assert.match(download.suggestedFilename(), new RegExp(`^batch-0${index + 1}-`), 'batch files keep the design order');
    const info = inspect(file);
    assert.equal(`${info.width}x${info.height}`, expected[index].preset, `batch item ${index + 1} dimensions`);
  }
  page.off('download', onDownload);
  assert.equal(await manifest(), manifestBeforeBatch, 'batch export changed the manifest');
  assert.deepEqual(await draftScreenshots(page), draftBeforeBatch, 'batch export added draft screenshots');
  ok('a batch of 3 exports sequentially, in order, with matching dimensions');

  // ------------------------------- batch add in one ordered request --------
  // The A1 follow-up: export, upload and add all selected designs in the batch
  // order through one validated request. The draft must keep that order and the
  // manifest must stay untouched until Publish.
  const beforeBatchAdd = await draftScreenshots(page);
  await openMenu(page);
  assert.equal(await page.isVisible('#pwa-shot-batch-add'), true, 'batch add-to-draft is not offered');
  const batchAddDownloads = [];
  const onAddDownload = download => batchAddDownloads.push(download);
  page.on('download', onAddDownload);
  await page.selectOption('#pwa-shot-group', 'mobile').catch(() => {});
  await page.evaluate(() => {
    for (const box of document.querySelectorAll('[data-pwa-shot-select]')) {
      if (!box.checked) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
    }
  });
  const [response] = await Promise.all([
    page.waitForNavigation({ waitUntil: 'load', timeout: 120000 }),
    page.click('#pwa-shot-batch-add'),
  ]);
  assert.ok(response && response.ok(), 'batch add navigation failed');
  page.off('download', onAddDownload);
  assert.equal(batchAddDownloads.length, 3, 'batch add did not download the three exports');
  const noticesAfterBatchAdd = await page.locator('.pwa-alert').allTextContents();
  assert.ok(noticesAfterBatchAdd.some(text => /batch order/.test(text)), 'batch add success notice missing: ' + noticesAfterBatchAdd.join(' | '));
  const afterBatchAdd = await draftScreenshots(page);
  assert.equal(afterBatchAdd.mobile.length, beforeBatchAdd.mobile.length + 2, 'batch add did not append both mobile screenshots');
  assert.equal(afterBatchAdd.desktop.length, beforeBatchAdd.desktop.length + 1, 'batch add did not append the desktop screenshot');
  const mobileTail = afterBatchAdd.mobile.slice(beforeBatchAdd.mobile.length);
  // The saved designs are mobile-720 ("Batch one"), desktop-720 ("Batch two")
  // and mobile-1080 ("Batch three"), i.e. 2 mobile entries in that order.
  assert.deepEqual(mobileTail.map(entry => `${entry.width}x${entry.height}`), ['720x1280', '1080x1920'], 'mobile draft order does not match the batch order');
  const desktopTail = afterBatchAdd.desktop.slice(beforeBatchAdd.desktop.length);
  assert.deepEqual(desktopTail.map(entry => `${entry.width}x${entry.height}`), ['1280x720'], 'desktop draft order does not match the batch order');
  assert.equal(await manifest(), manifestBeforeBatch, 'batch add published screenshots before Publish');
  assert.ok([...mobileTail, ...desktopTail].every(entry => entry.src.startsWith('/wp-content/uploads/')), 'batch add stored a non-upload source: ' + JSON.stringify([...mobileTail, ...desktopTail]));
  await page.screenshot({ path: path.join(screens, 'admin-shot-designer-batch-add.png'), fullPage: false });
  ok('batch add uploads three exports and appends them to the draft in batch order, without publishing');


  // Partial failure + retry: a new design without a source fails while the
  // first one succeeds; after choosing a source the retry completes.
  await openDesigner(page);
  await pickDraftSource(page, 1);
  await setPreset(page, 'mobile-720');
  await clickControl(page, '#pwa-shot-new');
  await page.waitForTimeout(200);
  const withEmpty = (await state(page)).designs;
  assert.equal(withEmpty.length, 2, 'the reopened designer starts from the single saved design');
  const emptyId = withEmpty[withEmpty.length - 1].id;
  const firstId = withEmpty[0].id;
  await page.evaluate(ids => {
    for (const box of document.querySelectorAll('[data-pwa-shot-select]')) box.checked = ids.includes(box.dataset.pwaShotSelect);
    for (const box of document.querySelectorAll('[data-pwa-shot-select]')) box.dispatchEvent(new Event('change', { bubbles: true }));
  }, [firstId, emptyId]);
  await clickControl(page, '#pwa-shot-batch');
  await page.waitForFunction(() => /Batch finished/.test(document.querySelector('#pwa-shot-batch-status').textContent), null, { timeout: 60000 });
  const partial = await page.textContent('#pwa-shot-batch-status');
  assert.match(partial, /1 exported, 1 failed/);
  await openMenu(page);
  assert.equal(await page.isVisible('#pwa-shot-batch-retry'), true, 'retry for failed items is not offered');
  assert.deepEqual(await draftScreenshots(page), afterBatchAdd, 'partial batch added draft screenshots');
  ok('a partial batch reports the failure and offers a retry');

  await page.click(`[data-pwa-shot-open="${emptyId}"]`);
  await pickDraftSource(page, 1);
  await clickControl(page, '#pwa-shot-batch-retry');
  await page.waitForFunction(() => /1 exported, 0 failed/.test(document.querySelector('#pwa-shot-batch-status').textContent), null, { timeout: 60000 });
  await openMenu(page);
  assert.equal(await page.isHidden('#pwa-shot-batch-retry'), true);
  ok('retrying the failed batch item succeeds without touching the draft');

  // ------------------------------------------------- screens -----------------
  await openDesigner(page);
  // A2: framed templates default to cover; fit stays selectable.
  assert.equal(await page.isChecked('#pwa_shot_fit_fill'), true, 'the default placement is not fill');
  assert.equal(await page.isChecked('#pwa_shot_fit_fit'), false, 'fit is checked by default');
  await page.check('#pwa_shot_fit_fit');
  assert.equal(await page.isChecked('#pwa_shot_fit_fit'), true, 'fit is not selectable');
  await page.check('#pwa_shot_fit_fill');
  ok('framed templates default to fill (cover) and fit stays selectable');
  await chooseLocal(page);
  await setTemplate(page, 'feature');
  await setPreset(page, 'mobile-1080');
  await editObject(page, 'headline');
  await page.fill('#pwa_shot_headline', 'Türkçe başlık');
  await page.fill('#pwa_shot_description', 'Uygulama mağazasına hoş geldiniz');
  await page.waitForTimeout(500);
  for (const [label, width, height] of [['1440', 1440, 1000], ['1024', 1024, 900], ['768', 768, 900], ['390', 390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    const overflow = await page.evaluate(() => {
      const designer = document.querySelector('#pwa-shot-designer');
      return { width: designer.scrollWidth - designer.clientWidth, right: Math.round(designer.getBoundingClientRect().right), viewport: window.innerWidth };
    });
    assert.ok(overflow.width <= 0 && overflow.right <= overflow.viewport, `designer overflows at ${label}px: ${JSON.stringify(overflow)}`);
    await page.screenshot({ path: path.join(screens, `admin-shot-designer-${label}.png`), fullPage: false });
  }
  // A second desktop capture with the live canvas and its export actions in view.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => document.querySelector('#pwa-shot-canvas').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(screens, 'admin-shot-designer-1440-preview.png'), fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  ok('designer screenshots at 1440/1024/768/390px have no horizontal overflow');
  await page.setViewportSize({ width: 1440, height: 1000 });
  const layout = await page.evaluate(() => {
    const rect = selector => Math.round(document.querySelector(selector).getBoundingClientRect().width);
    return {
      workspace: rect('#pwa-shot-designer'),
      rail: rect('#pwa-shot-rail'),
      canvas: rect('#pwa-shot-centre'),
      inspector: rect('#pwa-shot-controls'),
    };
  });
  assert.ok(layout.workspace > 1300, `the focused editor is only ${layout.workspace}px wide at 1440px`);
  assert.ok(layout.rail >= 220 && layout.rail <= 260, `the left rail is ${layout.rail}px, want ~240px`);
  assert.ok(layout.inspector >= 280 && layout.inspector <= 320, `the inspector is ${layout.inspector}px, want ~300px`);
  assert.ok(layout.canvas >= 700, `the canvas column is only ${layout.canvas}px; it should take the remaining width`);
  ok(`at 1440px the editor uses the full viewport (${layout.workspace}px: ${layout.rail}px rail + ${layout.canvas}px canvas + ${layout.inspector}px inspector)`);

  // ------------------------------------------ public assets unchanged ------
  await page.goto(base + '/');
  await page.waitForSelector('a.pwa-install');
  const publicAssets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name)
    .filter(url => url.includes('/wp-content/plugins/pursae-web-app/')));
  // The editor/gallery/capture scripts are admin-only. The public page may load
  // the public bundle (install.css/install.js) and, when a Studio design or
  // landing page is published, studio.css/studio-public.js — never an admin one.
  const adminAssets = publicAssets.filter(url => /shot-designer|screenshot-layout|shot-lib|shot-capture|shot-media|studio-screenshot-designer|admin-screenshots|admin\.js|admin\.css/.test(url));
  assert.deepEqual(adminAssets, [], 'an admin-only asset loaded on the public page: ' + adminAssets.join(', '));
  const pluginAssets = publicAssets.map(url => new URL(url).pathname.replace('/wp-content/plugins/pursae-web-app/', '')).sort();
  assert.ok(pluginAssets.every(name => /^assets\/(css\/install|css\/studio|js\/install|js\/studio-public)\.(css|js)$/.test(name)), 'unexpected public plugin asset: ' + pluginAssets.join(', '));
  ok('the public page loads only the public plugin assets, no editor, capture or gallery asset');

  const unexpected = pageErrors.filter(error => !allowed(error));
  assert.deepEqual(unexpected, [], 'page threw errors: ' + unexpected.join(' | '));
  console.log(`\nPassed ${checks} browser checks for the Phase 3 screenshot designer.`);
  console.log(`Screenshots: ${path.relative(root, screens)}/  Exports: ${path.relative(root, exportsDir)}/`);
} finally {
  await browser.close();
}
