// Real-browser harness for the Phase 5 QR Code Generator.
//
// Disposable local Pursae fixture only (tests/release/fixture.sh, optionally with
// PURSAE_DEV_UNSIGNED=1 for a working-tree build). Chromium via Playwright.
//
// The file drives the QR admin tab, publishes, downloads the exported SVG and
// PNG files through the UI, decodes every downloaded file with zbarimg (a
// different implementation from the generator) and checks the public surfaces:
// the landing page QR slot and the [pursae_web_app_qr] shortcode. Screenshots,
// decoded URLs and axe results are written to EVIDENCE_DIR (default
// docs/studio/evidence/phase5).
//
// Env: PWA_TEST_URL, PWA_TEST_USER, PWA_TEST_PASSWORD, AXE_SOURCE,
//      PLAYWRIGHT_MODULE (optional), EVIDENCE_DIR, PWA_CHROMIUM (default
//      /usr/bin/chromium), PURSAE (client CLI, for cache flush only).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PWA_TEST_URL || 'http://localhost:18840';
const evidence = process.env.EVIDENCE_DIR || path.join(root, 'docs/studio/evidence/phase5');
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
const scratch = fs.mkdtempSync(path.join(root, '.build', 'qr-browser-'));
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
const decoded = [];
const axes = [];
const ok = (label) => { checks += 1; console.log(`ok ${checks} - ${label}`); };

const adminUrl = '/wp-admin/admin?page=pursae-web-app';
const qrStep = 9;
const landingStep = 8;
const landingPath = '/app/';
const landingUrl = base + landingPath;
const homeUrl = base + '/';

function cli(args) {
  const bin = process.env.PURSAE;
  assert.ok(bin, 'PURSAE must point to the fixture CLI for cache operations');
  return execFileSync(bin, args, { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
}
function cacheFlush() {
  try { cli(['cache', 'flush']); } catch { /* flushing is best-effort in the harness */ }
}

// zbarimg is an independent decoder: the SVG/PNG bytes are never read back with
// the generator's own code.
function decodeFile(file) {
  const raw = execFileSync('zbarimg', ['--quiet', '--raw', file], { encoding: 'utf8' });
  return raw.replace(/\n+$/, '');
}

function rasterise(file, side, suffix) {
  const target = file.replace(/\.(svg|png)$/i, '') + '-' + suffix + '.png';
  execFileSync('magick', ['-background', 'white', file, '-resize', side + 'x' + side, target]);
  return target;
}

function pngDimensions(file) {
  const buffer = fs.readFileSync(file);
  assert.equal(buffer.subarray(1, 4).toString('ascii'), 'PNG', 'downloaded file is not a PNG: ' + file);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function signIn(page) {
  await page.goto(base + '/wp-login');
  await page.fill('#user_login', user);
  await page.fill('#user_pass', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#wp-submit')]);
}

async function adminStep(page, step) {
  await page.goto(base + adminUrl + '&step=' + step, { waitUntil: 'load' });
  // Phase 7 hides the error-correction level, export size and quiet zone behind
  // "Advanced QR options"; this harness edits them directly.
  if (step === qrStep) await page.evaluate(() => document.querySelectorAll('#pwa-qr-admin details').forEach(node => { node.open = true; }));
  await page.waitForTimeout(300);
}

async function setQR(page, values) {
  // The advanced fields live behind a closed disclosure; open it for every edit.
  await page.evaluate(() => document.querySelectorAll('#pwa-qr-admin details').forEach(node => { node.open = true; }));
  for (const [key, value] of Object.entries(values)) {
    if (key === 'enabled') { await page.setChecked('#pwa_qr_enabled', value); continue; }
    if (key === 'logo') { await page.setChecked('#pwa_qr_logo', value); continue; }
    if (key === 'fg' || key === 'bg') {
      await page.$eval('#pwa_qr_' + key, (element, colour) => {
        element.value = colour;
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }, value);
      continue;
    }
    // RC.5 phase 5: the destination is a radio card, not a <select>.
    if (key === 'target') { await page.check(`input[name="qr_target"][value="${value}"]`); continue; }
    const field = { level: '#pwa_qr_level', size: '#pwa_qr_size', margin: '#pwa_qr_margin' }[key];
    if (field) await page.selectOption(field, String(value));
  }
}

async function saveQR(page) {
  const save = page.locator('button[name="pwa_action"][value="save"]').first();
  // A disabled save button would silently swallow the click, so make the
  // precondition explicit instead of waiting 30 s for a navigation.
  assert.equal(await save.isDisabled(), false, 'the Save draft button is disabled, so the edit would not be submitted');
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
    await page.waitForSelector('#pwa-admin-screen');
  }
  await page.waitForTimeout(900);
}

function notices(page) {
  return page.locator('.pwa-alert').allTextContents();
}

async function restNonce(page) {
  return page.evaluate(async () => {
    const response = await fetch('/wp-admin/admin-ajax?action=rest-nonce', { credentials: 'same-origin', cache: 'no-store' });
    const text = (await response.text()).trim();
    if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(text)) throw Error('nonce ' + response.status);
    return text;
  });
}

async function createPublishedPage(page, slug, content) {
  const nonce = await restNonce(page);
  const result = await page.evaluate(async ({ slug, content, nonce }) => {
    const response = await fetch('/wp-json/wp/v2/pages', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: slug, slug, status: 'publish', content }),
    });
    return { status: response.status, body: await response.text() };
  }, { slug, content, nonce });
  assert.equal(result.status, 201, 'creating the fixture page failed: ' + result.body.slice(0, 300));
  return JSON.parse(result.body);
}

async function publishedData(page) {
  const raw = await page.locator('#pwa-qr-data').textContent();
  return JSON.parse(raw);
}

async function download(page, selector, name) {
  const [event] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  const target = path.join(exportsDir, name);
  await event.saveAs(target);
  return target;
}

// Extract the inline published SVG from a public page and rasterise it with
// ImageMagick, so the decode does not depend on anything we generated.
function inlineSVG(markup) {
  const start = markup.indexOf('<svg xmlns="http://www.w3.org/2000/svg"');
  assert.ok(start >= 0, 'no inline QR SVG on the page');
  const end = markup.indexOf('</svg>', start);
  assert.ok(end > start, 'the inline QR SVG is not closed');
  return markup.slice(start, end + '</svg>'.length);
}

async function decodeInline(page, selector, label, size = 512) {
  const svg = await page.locator(selector).first().innerHTML();
  const file = path.join(scratch, label.replace(/[^a-z0-9]+/gi, '-') + '.svg');
  fs.writeFileSync(file, inlineSVG(svg));
  const png = rasterise(file, size, 'inline');
  const text = decodeFile(png);
  decoded.push({ label, file: path.basename(file), text });
  console.log(`decode ${label}: ${text}`);
  return text;
}

async function axeScan(page, selector, label) {
  await page.evaluate(axeSource);
  const result = await page.evaluate(async (selector) => {
    const outcome = await window.axe.run(document.querySelector(selector), {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations', 'passes', 'incomplete'],
    });
    return {
      passes: outcome.passes.length,
      incomplete: outcome.incomplete.length,
      violations: outcome.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    };
  }, selector);
  axes.push({ label, ...result });
  const blocking = result.violations.filter(v => v.impact === 'serious' || v.impact === 'critical');
  console.log(`axe ${label}: ${result.passes} passes, ${result.incomplete} incomplete, violations ${JSON.stringify(result.violations)}`);
  assert.deepEqual(blocking, [], `axe found serious/critical violations on ${label}`);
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

try {
  await signIn(page);

  // ------------------------------------------------ admin shell and assets --
  await adminStep(page, 0);
  assert.equal(await page.locator('script[data-pwa-qr]').count(), 0, 'the QR export script loads on a tab that does not use it');
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  assert.equal(await page.locator('#pwa-qr-admin').count(), 1, 'the QR tab is missing');
  assert.equal(await page.locator('script[data-pwa-qr]').count(), 1, 'the QR export script was not lazy-loaded');
  // The screen renders a real preview even while the module is off (labelled as
  // a preview), so the administrator can see and download the code before
  // deciding to enable it. Nothing is stored or published by that.
  assert.equal(await page.locator('[data-pwa-qr-preview="draft"]').count(), 1, 'the off module shows no draft preview');
  assert.equal(await page.isChecked('#pwa_qr_enabled'), false, 'the preview enabled the module');
  assert.match((await page.textContent('#pwa-qr-admin')).slice(0, 4000), /preview: the QR code is off/i, 'the off preview is not labelled as a preview');
  // Presets and the level lock work without a save.
  await page.waitForSelector('.pwa-qr-preset', { state: 'visible' });
  await page.click('.pwa-qr-preset >> nth=1');
  assert.equal(await page.inputValue('#pwa_qr_fg'), '#123a6b', 'the preset did not set the foreground colour');
  const contrastText = await page.textContent('#pwa-qr-contrast');
  assert.match(contrastText, /Contrast \d+\.\d+:1/, 'live contrast feedback is missing: ' + contrastText);
  await page.setChecked('#pwa_qr_logo', true);
  await page.waitForTimeout(100);
  assert.equal(await page.inputValue('#pwa_qr_level'), 'H', 'the logo did not lock the level to H');
  assert.equal(await page.locator('#pwa_qr_level option[value="M"]').isDisabled(), true, 'level M is still selectable with a logo');
  await page.screenshot({ path: path.join(screens, 'admin-qr-1440.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(screens, 'admin-qr-390.png'), fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.setChecked('#pwa_qr_logo', false);
  ok('the QR tab loads its export script only there, and presets/level lock work');

  // ------------------------------------- enable, save, preview, publish -----
  await setQR(page, { enabled: true, target: 'home', level: 'M', fg: '#123a6b', bg: '#ffffff', size: 512, margin: 4 });
  await saveQR(page);
  const savedPill = (await page.textContent('#pwa-status-pill').catch(() => '') || '').trim();
  assert.ok((await notices(page)).some(text => /draft saved|QR code/i.test(text)) || /Draft saved/.test(savedPill),
    'saving the QR draft reported no confirmation (pill: ' + savedPill + ')');
  const draftPreview = await page.locator('[data-pwa-qr-preview="draft"]').count();
  assert.equal(draftPreview, 1, 'the draft preview did not render after saving');
  const draftFill = await page.locator('[data-pwa-qr-preview="draft"] svg path').getAttribute('fill');
  assert.equal(draftFill, '#123a6b', 'the draft preview did not use the saved colours');
  assert.ok((await page.textContent('[data-pwa-qr-preview="draft"] figcaption')).includes(homeUrl), 'the draft preview does not show the target URL');
  await page.screenshot({ path: path.join(screens, 'admin-qr-1440-draft.png'), fullPage: false });
  ok('saving the draft updates the server-rendered preview with the draft colours and URL');

  await publishPlugin(page);
  const publishNotices = (await notices(page)).join(' | ');
  assert.match(publishNotices, /is published|has been published/i, 'publish reported no success notice: ' + publishNotices);
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  const island = await publishedData(page);
  assert.equal(island.url, homeUrl, 'the published QR does not encode the website home: ' + island.url);
  assert.equal(island.level, 'M');
  assert.equal(island.logo, false);
  assert.ok(island.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), 'the published SVG is not the generated one');
  assert.ok(!/<script|<image|onload=|href="http/i.test(island.svg), 'the published SVG contains a forbidden construction');
  assert.ok((await page.textContent('#pwa-qr-published')).includes(homeUrl), 'the published panel does not show the URL');
  ok('publish stores and shows the generated code for the website home');

  // ----------------------------------------------------------- exports -----
  // S1: while the published code equals the draft there is exactly ONE download
  // group (the draft one), and the published code is one line of status.
  assert.equal(await page.locator('#pwa-qr-published-download').count(), 0,
    'the published code repeated the download group although it equals the draft');
  assert.match((await page.textContent('#pwa-qr-published')).trim(), /Your site shows:/,
    'the published code is not summarised in one line');
  const draftSvgFile = await download(page, '#pwa-qr-draft-download-svg', 'qr-home-draft.svg');
  const draftSvgText = fs.readFileSync(draftSvgFile, 'utf8');
  assert.ok(!/<script|<foreignObject|onload=|onerror=|href="http/i.test(draftSvgText), 'the downloaded SVG contains a forbidden construction');
  assert.ok(!draftSvgText.includes('<image'), 'the downloaded SVG contains an image although no logo square is reserved');
  const draftSvgDecoded = decodeFile(rasterise(draftSvgFile, 512, 'svg'));
  decoded.push({ label: 'Download SVG (home)', file: path.basename(draftSvgFile), text: draftSvgDecoded });
  console.log('decode Download SVG (home): ' + draftSvgDecoded);
  assert.equal(draftSvgDecoded, homeUrl, 'the downloaded SVG does not decode to the published URL');
  const draftPng512 = await download(page, '#pwa-qr-draft-download-png', 'qr-home-512.png');
  const draftDims = pngDimensions(draftPng512);
  assert.deepEqual([draftDims.width, draftDims.height], [512, 512], 'the draft PNG is ' + draftDims.width + 'x' + draftDims.height);
  assert.equal(decodeFile(draftPng512), homeUrl, 'the 512 px draft PNG does not decode to the published URL');
  ok('with one download group, the SVG and 512 px PNG decode to the published URL');

  // A draft that no longer matches the published code gets the ONE compact
  // "Download published code" menu, and its exports still decode to the address
  // the site actually serves.
  await setQR(page, { fg: '#0a3d62' });
  await saveQR(page);
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  assert.equal(await page.locator('#pwa-qr-published-download').count(), 1,
    'a differing published code has no single compact download menu');
  await page.evaluate(() => document.querySelectorAll('#pwa-qr-published-download').forEach(node => { node.open = true; }));
  const svgFile = await download(page, '#pwa-qr-download-svg', 'qr-home.svg');
  const svgDecoded = decodeFile(rasterise(svgFile, 512, 'svg'));
  decoded.push({ label: 'Download published SVG (home)', file: path.basename(svgFile), text: svgDecoded });
  console.log('decode Download published SVG (home): ' + svgDecoded);
  assert.equal(svgDecoded, homeUrl, 'the published SVG does not decode to the published URL');
  for (const size of [512, 1024]) {
    await page.selectOption('#pwa-qr-png-size', String(size));
    const pngFile = await download(page, '#pwa-qr-download-png', `qr-home-${size}.png`);
    const dims = pngDimensions(pngFile);
    assert.equal(dims.width, size, `PNG width is ${dims.width}, want ${size}`);
    assert.equal(dims.height, size, `PNG height is ${dims.height}, want ${size}`);
    const pngDecoded = decodeFile(pngFile);
    decoded.push({ label: 'Download PNG ' + size + ' (home)', file: path.basename(pngFile), text: pngDecoded, width: dims.width, height: dims.height });
    console.log(`decode Download PNG ${size} (home): ${pngDecoded}`);
    assert.equal(pngDecoded, homeUrl, `the ${size} px PNG does not decode to the published URL`);
  }
  ok('the differing published code is offered in one compact menu; its SVG and 512/1024 px PNG decode to the published URL');

  // Copy URL through the clipboard.
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  await page.evaluate(() => document.querySelectorAll('#pwa-qr-published-download').forEach(node => { node.open = true; }));
  await page.click('#pwa-qr-copy-url');
  await page.waitForTimeout(250);
  const clipboard = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  assert.equal(clipboard, homeUrl, 'Copy URL did not copy the published URL: ' + clipboard);
  const copyImageVisible = await page.locator('#pwa-qr-copy-image').isVisible();
  console.log('Copy image button visible (Chromium supports ClipboardItem): ' + copyImageVisible);
  assert.equal(copyImageVisible, true, 'Copy image is hidden although this Chromium supports image clipboard writes');
  await page.click('#pwa-qr-copy-image');
  await page.waitForTimeout(600);
  const copyStatus = (await page.textContent('#pwa-qr-status') || '').trim();
  console.log('Copy image status: ' + copyStatus);
  assert.ok(copyStatus.length > 0, 'Copy image produced no status message');
  ok('Copy URL matches the published URL and the image clipboard button is feature-detected');

  // ------------------------------------------------------ logo + level H ---
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  await setQR(page, { enabled: true, target: 'home', logo: true, fg: '#14532d', bg: '#fdf6d8', size: 1024, margin: 6 });
  await saveQR(page);
  await publishPlugin(page);
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  const logoIsland = await publishedData(page);
  assert.equal(logoIsland.level, 'H', 'the logo did not publish at level H');
  assert.equal(logoIsland.logo, true, 'the published artifact does not record the reserved square');
  assert.ok(logoIsland.svg.includes('class="pwa-qr-logo"'), 'the published SVG has no reserved square');
  assert.ok(!logoIsland.svg.includes('<image'), 'the stored SVG embeds an image; the icon may only be drawn at export time');
  const logoBox = await page.locator('#pwa-qr-published').count();
  assert.equal(logoBox, 1, 'the published panel is missing after the logo publish');
  // The published code equals the draft again after the publish (same colours,
  // level and URL), so the single draft group is what downloads it. The stored
  // export size is 1024 from the save above, which the PNG below proves.
  assert.equal(await page.locator('#pwa-qr-published-download').count(), 0,
    'the published code repeated the download group although it equals the draft');
  const logoSvg = await download(page, '#pwa-qr-draft-download-svg', 'qr-logo.svg');
  const logoSvgText = fs.readFileSync(logoSvg, 'utf8');
  assert.ok(/<image[^>]+href="data:image\/png;base64,/.test(logoSvgText), 'the exported SVG does not embed the icon as a data: URI');
  assert.ok(!/href="(?:https?:)?\/\//.test(logoSvgText), 'the exported SVG references a remote URL');
  assert.ok(!/<script|onload=/i.test(logoSvgText), 'the exported SVG contains a forbidden construction');
  const logoSvgDecoded = decodeFile(rasterise(logoSvg, 512, 'svg'));
  decoded.push({ label: 'Download SVG with logo', file: path.basename(logoSvg), text: logoSvgDecoded });
  console.log('decode Download SVG with logo: ' + logoSvgDecoded);
  assert.equal(logoSvgDecoded, homeUrl, 'the exported SVG with the icon does not decode to the published URL');
  const logoPng = await download(page, '#pwa-qr-draft-download-png', 'qr-logo-1024.png');
  const logoDims = pngDimensions(logoPng);
  assert.deepEqual([logoDims.width, logoDims.height], [1024, 1024], 'the logo PNG is ' + logoDims.width + 'x' + logoDims.height);
  const logoPngDecoded = decodeFile(logoPng);
  decoded.push({ label: 'Download PNG 1024 with logo', file: path.basename(logoPng), text: logoPngDecoded, width: logoDims.width, height: logoDims.height });
  console.log('decode Download PNG 1024 with logo: ' + logoPngDecoded);
  assert.equal(logoPngDecoded, homeUrl, 'the PNG with the icon does not decode to the published URL');
  await page.screenshot({ path: path.join(screens, 'admin-qr-1440-logo.png'), fullPage: false });
  ok('a reserved logo square forces level H; the exported SVG embeds the icon as a data: URI and still decodes');

  await axeScan(page, '#pwa-qr-admin', 'admin QR tab');

  // ------------------------------------------------- landing page + QR -----
  const stamp = Date.now();
  await adminStep(page, 0);
  const landingPage = await createPublishedPage(page, 'app', '[pursae_web_app_landing]');
  assert.equal(landingPage.link.replace(/\/$/, '/'), landingUrl, 'the fixture landing page has an unexpected URL: ' + landingPage.link);
  await adminStep(page, landingStep);
  await ensureShareEditor(page, '#pwa-landing-admin');
  await page.evaluate(() => document.querySelectorAll('#pwa-landing-admin details').forEach(node => { node.open = true; }));
  await page.setChecked('#pwa_landing_enabled', true);
  await page.fill('#pwa_landing_headline', `QR landing ${stamp}`);
  await page.check('input[name="landing_template"][value="minimal"]');
  await page.fill('#pwa_landing_path', landingPath);
  await page.setChecked('#pwa_landing_show_qr', true);
  const saveLanding = page.locator('button[name="pwa_action"][value="save"]').first();
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), saveLanding.click()]);
  await page.waitForTimeout(200);
  cacheFlush();

  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  await setQR(page, { enabled: true, target: 'landing' });
  await saveQR(page);
  await publishPlugin(page);
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  const landingIsland = await publishedData(page);
  assert.equal(landingIsland.url, landingUrl, 'the published QR does not encode the landing page URL: ' + landingIsland.url);
  cacheFlush();

  await page.goto(landingUrl, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.pwa-landing__qr').count(), 1, 'the landing page does not show the QR slot');
  const landingCaption = await page.textContent('.pwa-landing__qr figcaption');
  assert.ok(landingCaption.includes(landingUrl), 'the landing QR caption does not show the URL text: ' + landingCaption);
  const landingDecoded = await decodeInline(page, '.pwa-landing__qr-image', 'landing page QR');
  assert.equal(landingDecoded, landingUrl, 'the landing page QR does not decode to the landing page URL');
  await page.locator('.pwa-landing__qr').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(screens, 'landing-with-qr-1440.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.pwa-landing__qr').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(screens, 'landing-with-qr-390.png'), fullPage: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await axeScan(page, '.pwa-landing', 'landing page with QR');
  ok('the landing page renders the published code and it decodes to the landing page URL');

  // --------------------------------------------- shortcode on another page --
  await adminStep(page, 0);
  const qrPage = await createPublishedPage(page, 'qr-shortcode-' + stamp, '[pursae_web_app_qr]');
  cacheFlush();
  await page.goto(qrPage.link, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.pwa-qr').count(), 1, 'the shortcode page does not render the QR code');
  const shortcodeCaption = await page.textContent('.pwa-qr__caption');
  assert.ok(shortcodeCaption.includes(landingUrl), 'the shortcode caption does not show the URL text: ' + shortcodeCaption);
  const shortcodeDecoded = await decodeInline(page, '.pwa-qr__image', 'shortcode page QR');
  assert.equal(shortcodeDecoded, landingIsland.url, 'the shortcode QR does not decode to the published URL');
  await page.screenshot({ path: path.join(screens, 'shortcode-page-qr-1440.png'), fullPage: false });
  await axeScan(page, '.pwa-qr', 'page with the QR shortcode');
  ok('the [pursae_web_app_qr] shortcode renders the published code and it decodes to the same URL');

  // ------------------------------------------- landing disabled → home ------
  await adminStep(page, landingStep);
  await page.setChecked('#pwa_landing_enabled', false);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.locator('button[name="pwa_action"][value="save"]').first().click()]);
  await page.waitForTimeout(200);
  // The QR settings still point at the landing page, so nothing has to be saved
  // here: the server-rendered preview already shows the home fallback the next
  // publish will produce.
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  const fallbackPreview = (await notices(page)).join(' | ');
  assert.match(fallbackPreview, /not verified published|disabled or not published/i, 'the draft preview does not warn about the home fallback: ' + fallbackPreview);
  await publishPlugin(page);
  const fallbackNotices = (await notices(page)).join(' | ');
  assert.match(fallbackNotices, /website home|may not reach/i, 'publish reported no home-fallback notice: ' + fallbackNotices);
  await adminStep(page, qrStep);
  await ensureShareEditor(page, '#pwa-qr-admin');
  const fallbackIsland = await publishedData(page);
  assert.equal(fallbackIsland.url, homeUrl, 'the fallback code does not encode the website home: ' + fallbackIsland.url);
  // HARDENING: the fallback code equals the draft code, so the single draft group
  // downloads it (the stored export size is what the PNG uses).
  if (await page.locator('#pwa-qr-published-download').count()) {
    await page.evaluate(() => document.querySelectorAll('#pwa-qr-published-download').forEach(node => { node.open = true; }));
  }
  const fallbackButton = (await page.locator('#pwa-qr-published-download #pwa-qr-download-png').count())
    ? '#pwa-qr-published-download #pwa-qr-download-png'
    : '#pwa-qr-draft-download-png';
  const fallbackPng = await download(page, fallbackButton, 'qr-fallback-home.png');
  const fallbackDecoded = decodeFile(fallbackPng);
  decoded.push({ label: 'Download PNG (landing disabled → home)', file: path.basename(fallbackPng), text: fallbackDecoded });
  console.log('decode fallback PNG: ' + fallbackDecoded);
  assert.equal(fallbackDecoded, homeUrl, 'the fallback PNG does not decode to the website home');
  // S1: the published block is one line of status plus the separate fallback
  // warning; the warning must still be visible on the tab.
  assert.ok((await page.textContent('#pwa-qr-admin')).includes('points at the website home'), 'the published panel lost the fallback warning');
  assert.ok((await page.textContent('#pwa-qr-published')).includes(homeUrl), 'the published line does not state the encoded address');
  cacheFlush();
  await page.goto(homeUrl, { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.pwa-landing__qr').count(), 0, 'a notice-worthy fallback still rendered a landing QR slot');
  ok('a disabled landing page falls back to the website home with a visible notice, and no unpublished URL is encoded');

  // -------------------------------------------- public asset impact ---------
  await page.goto(base + '/sample-page/', { waitUntil: 'networkidle' });
  const pluginAssets = await page.evaluate(() => performance.getEntriesByType('resource')
    .map(entry => entry.name)
    .filter(name => name.includes('/wp-content/plugins/pursae-web-app/'))
    .map(name => new URL(name).pathname.replace('/wp-content/plugins/pursae-web-app/', ''))
    .sort());
  console.log('plugin assets on a page without QR: ' + pluginAssets.join(', '));
  assert.deepEqual(pluginAssets, ['assets/css/install.css', 'assets/js/install.js'], 'a page without a QR code changed its plugin asset requests');
  ok('a page without a QR code still loads exactly install.js + install.css');

  const unexpected = pageErrors.filter(error => !/403|401/.test(error));
  assert.deepEqual(unexpected, [], 'page threw errors: ' + unexpected.join(' | '));

  fs.writeFileSync(path.join(evidence, 'qr-metrics.json'), JSON.stringify({ checks, decoded, axe: axes }, null, 2));
  console.log(`\nPassed ${checks} browser checks for the Phase 5 QR code generator.`);
  console.log(`Screenshots: ${path.relative(root, screens)}/`);
} catch (error) {
  // Diagnostics for a failed run: the URL, what the admin screen was showing and
  // every page error, so a failure is never just a stack trace.
  console.error('FAILED at ' + page.url());
  try { console.error('notices: ' + (await page.locator('.pwa-alert').allTextContents()).join(' | ')); } catch { /* page gone */ }
  try { console.error('qr tab present: ' + await page.locator('#pwa-qr-admin').count()); } catch { /* page gone */ }
  console.error('page errors: ' + pageErrors.join(' | '));
  try { await page.screenshot({ path: path.join(scratch, 'failure.png'), fullPage: false }); } catch { /* page gone */ }
  throw error;
} finally {
  await browser.close();
}
