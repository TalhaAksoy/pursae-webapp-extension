// RC.5 phase 5 — the pure Share & Promote helpers (assets/js/share-lib.js):
// the landing destination verdict (the same rule the phase-1 live check uses),
// the page address availability rule, and the banner timing presets that map
// onto the existing rule fields.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'assets/js/share-lib.js'), 'utf8');
const context = { globalThis: {} };
vm.createContext(context);
vm.runInContext(source, context);
const lib = context.globalThis.PursaeShareLib;

test('the landing outcome mirrors the phase-1 landing destination check', () => {
  assert.equal(lib.landingOutcome({ status: 200, expected: 'https://s.test/app/', finalURL: 'https://s.test/app/', hasMarker: true }), 'ok');
  assert.equal(lib.landingOutcome({ failure: 'fetch' }), 'unreachable');
  assert.equal(lib.landingOutcome({ status: 404, expected: 'https://s.test/app/', finalURL: 'https://s.test/app/' }), 'status');
  assert.equal(lib.landingOutcome({ status: 200, expected: 'https://s.test/app/', finalURL: 'https://s.test/other/', hasMarker: true }), 'redirect');
  assert.equal(lib.landingOutcome({ status: 200, expected: 'https://s.test/app/', finalURL: 'https://s.test/app/', hasMarker: false }), 'no-component');
});

test('a published claim becomes Missing/deleted or Page lacks the app component', () => {
  assert.equal(lib.landingState('published', 'ok'), 'published');
  assert.equal(lib.landingState('published', 'no-component'), 'lacks-component');
  assert.equal(lib.landingState('published', 'status'), 'missing');
  assert.equal(lib.landingState('published', 'redirect'), 'missing');
  assert.equal(lib.landingState('published', 'unreachable'), 'missing');
  assert.equal(lib.landingState('published', 'taken'), 'taken');
  // Server states that need no verification pass through unchanged.
  assert.equal(lib.landingState('off', 'ok'), 'off');
  assert.equal(lib.landingState('not-created', 'ok'), 'not-created');
  assert.equal(lib.landingState('draft', 'ok'), 'draft');
});

test('the page address availability rule distinguishes free, owned and taken', () => {
  assert.equal(lib.availability([], 'app', 0), 'free');
  assert.equal(lib.availability([{ id: 7, slug: 'app' }], 'app', 7), 'owned');
  assert.equal(lib.availability([{ id: 9, slug: 'app' }], 'app', 7), 'taken');
  assert.equal(lib.availability(null, 'app', 0), 'free');
  assert.equal(lib.pageSlug('/app/'), 'app');
  assert.equal(lib.pageSlug('/sub/app/'), 'app');
  assert.equal(lib.pageSlug('/'), '');
});

test('the timing presets map onto the existing rule fields', () => {
  const expected = {
    seconds: { delay_s: 5, min_pageviews: 0, min_visits: 0, only_native: false },
    pages: { delay_s: 3, min_pageviews: 2, min_visits: 0, only_native: false },
    return: { delay_s: 0, min_pageviews: 0, min_visits: 2, only_native: false },
    native: { delay_s: 5, min_pageviews: 0, min_visits: 0, only_native: true },
  };
  assert.equal(lib.timingPresets.length, Object.keys(expected).length);
  for (const [id, fields] of Object.entries(expected)) {
    const preset = lib.timingPreset(id);
    assert.ok(preset, `preset ${id} is missing`);
    assert.deepEqual(
      { delay_s: preset.delay_s, min_pageviews: preset.min_pageviews, min_visits: preset.min_visits, only_native: preset.only_native },
      fields,
      `preset ${id} maps onto different fields`,
    );
    assert.equal(lib.timingValue(fields), id, `timingValue did not detect ${id}`);
  }
  assert.equal(lib.timingValue({ delay_s: 42, min_pageviews: 7, min_visits: 3, only_native: false }), 'custom');
  assert.equal(lib.timingPreset('custom'), null);
});

test('the fallback explanation is shown before anything is downloaded', () => {
  assert.equal(lib.qrFallback(false, 'https://s.test/app/'), '');
  assert.match(lib.qrFallback(true, 'https://s.test/'), /opens https:\/\/s\.test\//);
});

test('new list rows never reuse an index', () => {
  const inputs = [{ getAttribute: () => 'landing_benefit_1' }, { getAttribute: () => 'landing_benefit_2' }];
  assert.equal(lib.nextIndex(inputs, 4), 3);
  assert.equal(lib.nextIndex([{ getAttribute: () => '' }], 4), 1);
  assert.equal(lib.nextIndex([{ getAttribute: () => 'landing_benefit_4' }], 4), 0);
});
