// RC.5 phase 3 unit tests for the shared Site Preview rules and the
// "Add to a page" safety rule (docs/studio/rc5-ux-blueprint.md §8/§9).
//
// These are the decisions that must never depend on a browser: same-origin
// validation, the scaled-to-fit factor, the mode label, and the rule that a page
// is never written without a confirmation and never gets a duplicate shortcode.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const lib = require('../assets/js/preview-lib.js');

const home = 'https://example.test';

test('sameOriginURL accepts this site and keeps the path', () => {
  for (const value of ['/', '/about/', 'https://example.test/app/', 'https://example.test']) {
    const result = lib.sameOriginURL(value, home);
    assert.equal(result.ok, true, value);
    assert.match(result.url, /^https:\/\/example\.test\//);
  }
});

test('sameOriginURL refuses another origin, credentials and the admin area', () => {
  const cases = [
    ['https://evil.test/', 'origin'],
    ['//evil.test/path', 'origin'],
    ['https://user:pass@example.test/', 'credentials'],
    ['/wp-admin/', 'admin'],
    ['/wp-admin/admin.php?page=pursae-web-app', 'admin'],
    ['/wp-login', 'admin'],
    ['ftp://example.test/', 'scheme'],
    ['', 'empty'],
  ];
  for (const [value, reason] of cases) {
    const result = lib.sameOriginURL(value, home);
    assert.equal(result.ok, false, value);
    assert.equal(result.reason, reason, value);
  }
});

test('sameOriginURL honours a subdirectory install', () => {
  const subdir = 'https://example.test/site';
  assert.equal(lib.sameOriginURL('/site/about/', subdir).ok, true);
  assert.equal(lib.sameOriginURL('/about/', subdir).reason, 'outside-site');
  assert.equal(lib.sameOriginURL('/site/wp-admin/', subdir).reason, 'admin');
});

test('scaleToFit never upscales and reports the exact factor', () => {
  assert.equal(lib.scaleToFit(390, 844, 390, 844), 1);
  assert.equal(lib.scaleToFit(390, 844, 780, 1688), 1);
  const fit = lib.scaleToFit(390, 844, 312, 700);
  assert.ok(Math.abs(fit - 0.8) < 0.001, String(fit));
  assert.equal(lib.scaleToFit(0, 0, 100, 100), 1);
});

test('previewLabel names every mode', () => {
  assert.equal(lib.previewLabel({ draft: true }), 'draft');
  assert.equal(lib.previewLabel({ draft: false }), 'published');
  assert.equal(lib.previewLabel({ simulation: true }), 'simulation');
  assert.equal(lib.previewLabel({ component: true }), 'component');
});

test('insertDecision never writes without a confirmation and refuses duplicates', () => {
  assert.equal(lib.insertDecision({ contains: false, confirmed: false }), 'needs-confirm');
  assert.equal(lib.insertDecision({ contains: true, confirmed: false }), 'refuse-duplicate');
  assert.equal(lib.insertDecision({ contains: true, confirmed: true }), 'refuse-duplicate');
  assert.equal(lib.insertDecision({ valid: false, contains: false, confirmed: true }), 'invalid');
  assert.equal(lib.insertDecision({ contains: false, confirmed: true }), 'insert');
});

test('appendShortcode appends once and removes nothing', () => {
  const content = '<p>Hello</p>\n';
  const once = lib.appendShortcode(content, '[pursae_web_app_install]');
  assert.equal(once, '<p>Hello</p>\n\n[pursae_web_app_install]\n');
  assert.ok(lib.containsShortcode(once, '[pursae_web_app_install]'));
  assert.equal(lib.appendShortcode(once, '[pursae_web_app_install]'), once);
  assert.equal(lib.appendShortcode('', '[pursae_web_app_install]'), '[pursae_web_app_install]');
  assert.equal(lib.appendShortcode('', ''), '');
});

test('designColour accepts the owner-reported colours and nothing else', () => {
  // The rc.4 owner screenshot showed red borders and a stray "/" under these
  // valid values; the validator must accept them.
  for (const value of ['#FFFFFF', '#181818', '#184DAB']) {
    assert.equal(lib.designColour(value), value);
  }
  assert.equal(lib.designColour('#fff'), '');
  assert.equal(lib.designColour('red'), '');
  assert.equal(lib.designColour(''), '');
});
