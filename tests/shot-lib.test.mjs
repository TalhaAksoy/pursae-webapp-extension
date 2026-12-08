// RC.5 phase 4 unit tests for the Screenshots destination rules
// (docs/studio/rc5-ux-blueprint.md §6).
//
// These are the decisions that must never depend on a browser: the capture
// capability ladder, track teardown on every exit path, the region selection
// maths (keyboard, numeric fields, clamping, DPR), mode-3 rect x scale cropping,
// the web.dev output rules with their crop suggestion, the gallery reorder model
// and the "Use in my app" step machine including resume after a failure.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const lib = require('../assets/js/shot-lib.js');

const mobile = { width: 390, height: 844 };

// ------------------------------------------------------------- capability
test('captureCapability follows the ladder: element, region, tab, unavailable', () => {
  const base = { secure: true, getDisplayMedia: true };
  assert.equal(lib.captureCapability({ ...base, RestrictionTarget: () => {}, CropTarget: () => {} }).mode, lib.MODES.ELEMENT);
  assert.equal(lib.captureCapability({ ...base, CropTarget: () => {} }).mode, lib.MODES.REGION);
  assert.equal(lib.captureCapability(base).mode, lib.MODES.TAB);
  assert.equal(lib.captureCapability({}).mode, lib.MODES.UNAVAILABLE);
});

test('an insecure context is unavailable even when getDisplayMedia exists', () => {
  const result = lib.captureCapability({ secure: false, getDisplayMedia: true, RestrictionTarget: () => {} });
  assert.equal(result.mode, lib.MODES.UNAVAILABLE);
  assert.equal(result.reason, 'insecure');
});

test('a missing getDisplayMedia is unavailable, never a silent fallback', () => {
  const result = lib.captureCapability({ secure: true, CropTarget: () => {} });
  assert.equal(result.mode, lib.MODES.UNAVAILABLE);
  assert.equal(result.reason, 'unsupported');
});

test('captureConstraints asks for CSS size x devicePixelRatio', () => {
  const one = lib.captureConstraints(mobile, 1);
  assert.deepEqual(one.video.width, { ideal: 390 });
  assert.deepEqual(one.video.height, { ideal: 844 });
  assert.equal(one.preferCurrentTab, true);
  assert.equal(one.audio, false);
  const two = lib.captureConstraints(mobile, 2);
  assert.deepEqual(two.video.width, { ideal: 780 });
  assert.deepEqual(two.video.height, { ideal: 1688 });
  // A missing DPR must not request a zero-sized stream.
  assert.deepEqual(lib.captureConstraints(mobile, 0).video.width, { ideal: 390 });
});

// ------------------------------------------------------------------- region
test('fromDrag normalises a drag in any direction', () => {
  assert.deepEqual(lib.fromDrag({ x: 10, y: 20 }, { x: 110, y: 220 }), { x: 10, y: 20, w: 100, h: 200 });
  assert.deepEqual(lib.fromDrag({ x: 110, y: 220 }, { x: 10, y: 20 }), { x: 10, y: 20, w: 100, h: 200 });
});

test('keyboard arrows move a region and stop at the image edges', () => {
  const bounds = { width: 780, height: 1688 };
  const start = { x: 100, y: 100, w: 200, h: 200 };
  assert.deepEqual(lib.keyRegion(start, 'ArrowLeft', false, bounds, 10), { x: 90, y: 100, w: 200, h: 200 });
  assert.deepEqual(lib.keyRegion({ x: 0, y: 0, w: 200, h: 200 }, 'ArrowUp', false, bounds, 10), { x: 0, y: 0, w: 200, h: 200 });
  const right = lib.keyRegion({ x: 700, y: 0, w: 200, h: 200 }, 'ArrowRight', false, bounds, 10);
  assert.equal(right.x, 580, 'a move must stop at the right edge without shrinking the region');
  assert.equal(right.w, 200);
});

test('Shift+arrows resize, respect the minimum and never leave the image', () => {
  const bounds = { width: 780, height: 1688 };
  const grown = lib.keyRegion({ x: 100, y: 100, w: 200, h: 200 }, 'ArrowRight', true, bounds, 10);
  assert.deepEqual(grown, { x: 100, y: 100, w: 210, h: 200 });
  const shrunk = lib.keyRegion({ x: 0, y: 0, w: 20, h: 20 }, 'ArrowLeft', true, bounds, 10);
  assert.equal(shrunk.w, lib.MIN_REGION, 'resize must stop at the minimum region');
  const huge = lib.resizeRegion({ x: 0, y: 0, w: 700, h: 1600 }, 500, 500, bounds);
  assert.equal(huge.w, bounds.width);
  assert.equal(huge.h, bounds.height);
  assert.equal(huge.x, 0);
  assert.equal(huge.y, 0);
  assert.equal(lib.keyRegion({ x: 0, y: 0, w: 10, h: 10 }, 'Escape', false, bounds), null);
});

test('numeric region fields clamp to whole pixels inside the capture', () => {
  const bounds = { width: 780, height: 1688 };
  assert.deepEqual(lib.clampRegion({ x: -20, y: -5, w: 100, h: 100 }, bounds), { x: 0, y: 0, w: 100, h: 100 });
  const over = lib.clampRegion({ x: 700, y: 1600, w: 500, h: 500 }, bounds);
  assert.deepEqual(over, { x: 280, y: 1188, w: 500, h: 500 });
  const tooBig = lib.clampRegion({ x: 0, y: 0, w: 5000, h: 5000 }, bounds);
  assert.equal(tooBig.w, bounds.width);
  assert.equal(tooBig.h, bounds.height);
  const fractional = lib.clampRegion({ x: 10.6, y: 20.4, w: 100.5, h: 99.2 }, bounds);
  assert.deepEqual(fractional, { x: 11, y: 20, w: 101, h: 99 });
});

test('toCSS converts captured pixels to the CSS size the rules apply to', () => {
  assert.deepEqual(lib.toCSS({ x: 20, y: 40, w: 780, h: 1688 }, 2), { x: 10, y: 20, w: 390, h: 844 });
  assert.deepEqual(lib.toCSS({ x: 0, y: 0, w: 390, h: 844 }, 1), { x: 0, y: 0, w: 390, h: 844 });
  assert.equal(lib.toCSS({ x: 0, y: 0, w: 390, h: 844 }, 0).w, 390, 'a missing DPR is treated as 1');
});

// ------------------------------------------------ mode 3: rect x scale crop
test('frameCrop multiplies the iframe rect by the real capture/viewport scale', () => {
  // Capture 2880x1800 for a 1440-wide tab at DPR 2 and an iframe at
  // (500,120) sized 390x844 -> the crop doubles into capture pixels.
  const crop = lib.frameCrop(
    { x: 500, y: 20, width: 390, height: 844 },
    { width: 2880, height: 1800 },
    { width: 1440, height: 900 }
  );
  assert.deepEqual(crop, { x: 1000, y: 40, w: 780, h: 1688 });
});

test('frameCrop clamps a partly off-screen iframe and refuses bad input', () => {
  const crop = lib.frameCrop(
    { x: 1200, y: 800, width: 390, height: 844 },
    { width: 1440, height: 900 },
    { width: 1440, height: 900 }
  );
  assert.deepEqual(crop, { x: 1050, y: 56, w: 390, h: 844 }, 'the crop must stay inside the capture');
  assert.equal(lib.frameCrop({ x: 0, y: 0, width: 0, height: 0 }, { width: 0, height: 0 }, { width: 0, height: 0 }), null);
});

// ------------------------------------------------------------- output rules
test('validate applies the web.dev screenshot rules', () => {
  assert.equal(lib.validate(390, 844).ok, true);
  assert.equal(lib.validate(320, 320).ok, true);
  assert.equal(lib.validate(319, 844).code, 'min');
  assert.equal(lib.validate(3841, 1000).code, 'max');
  assert.equal(lib.validate(2301, 1000).code, 'ratio');
  assert.equal(lib.validate(0, 844).code, 'empty');
});

test('suggestCrop proposes the closest passing rectangle and says nothing when it is fine', () => {
  assert.deepEqual(lib.suggestCrop(390, 844), { ok: true, changed: false, w: 390, h: 844 });
  // Too wide: crop the width to 2.3 x height.
  assert.deepEqual(lib.suggestCrop(3000, 844), { ok: true, changed: true, w: 1941, h: 844 });
  // Too narrow: the short side is pulled up to 320 and the ratio re-checked.
  const narrow = lib.suggestCrop(280, 1200);
  assert.equal(narrow.ok, true);
  assert.equal(narrow.w, 320);
  assert.equal(lib.validate(narrow.w, narrow.h).ok, true);
  // Too tall for the ratio: crop the height.
  const tall = lib.suggestCrop(320, 2000);
  assert.equal(tall.ok, true);
  assert.equal(lib.validate(tall.w, tall.h).ok, true);
});

// ----------------------------------------------------------- gallery reorder
test('move reorders without losing an item and ignores impossible moves', () => {
  const list = ['a', 'b', 'c'];
  assert.deepEqual(lib.move(list, 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(lib.move(list, 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(lib.move(list, 1, 1), list);
  assert.deepEqual(lib.move(list, 5, 0), list);
  assert.deepEqual(lib.move([], 0, 1), []);
  assert.deepEqual(lib.move(list, 0, 1), ['b', 'a', 'c']);
  assert.deepEqual(lib.move(list, 1, 2), ['a', 'c', 'b'], 'the second item moving down must not jump two places');
  assert.deepEqual(list, ['a', 'b', 'c'], 'the input list is never mutated');
});

test('removeAt and insertAt keep the manifest order and the slot names', () => {
  assert.deepEqual(lib.removeAt(['a', 'b', 'c'], 1), ['a', 'c']);
  assert.deepEqual(lib.removeAt(['a'], 3), ['a']);
  assert.deepEqual(lib.insertAt(['a', 'c'], 1, 'b'), ['a', 'b', 'c']);
  assert.deepEqual(lib.insertAt(['a'], 9, 'b'), ['a', 'b']);
  const names = lib.slotNames('desktop', 2);
  assert.deepEqual(names[0], { src: 'desktop_1_src', width: 'desktop_1_w', height: 'desktop_1_h', label: 'desktop_1_label' });
  assert.equal(names[1].src, 'desktop_2_src');
});

test('displayWarning counts both form factors against the eight-screenshot limit', () => {
  assert.equal(lib.displayWarning(5, 3), false);
  assert.equal(lib.displayWarning(5, 4), true);
});

// ------------------------------------------------------------- step machine
test('runSteps reports per-step status and stops at the first failure', async () => {
  const steps = lib.createSteps(['export', 'upload', 'add']);
  const seen = [];
  const result = await lib.runSteps(steps, {
    export: () => ({ blob: 'blob' }),
    upload: () => { throw Error('network'); },
    add: () => 'added',
  }, { onStep: step => seen.push(step.name) });
  assert.deepEqual(result.steps.map(s => s.status), ['done', 'failed', 'pending']);
  assert.equal(result.failedAt, 1);
  assert.equal(steps[1].error, 'network');
  assert.deepEqual(seen, ['export', 'upload']);
});

test('runSteps retry resumes at the failed step and never repeats a completed upload', async () => {
  const steps = lib.createSteps(['export', 'upload', 'add']);
  let uploads = 0;
  let adds = 0;
  await lib.runSteps(steps, {
    export: () => 'exported',
    upload: () => { uploads += 1; throw Error('upload'); },
    add: () => { adds += 1; },
  });
  assert.equal(uploads, 1);
  const results = { export: 'exported' };
  const retry = await lib.runSteps(steps, {
    export: () => { throw Error('must not run again'); },
    upload: () => { uploads += 1; return { url: '/x.png' }; },
    add: () => { adds += 1; return 'ok'; },
  }, { results });
  assert.deepEqual(retry.steps.map(s => s.status), ['done', 'done', 'done']);
  assert.equal(retry.resumedFrom, 1);
  assert.equal(uploads, 2);
  assert.equal(adds, 1);
  assert.equal(lib.allDone(steps), true);
  assert.equal(lib.failedIndex(steps), -1);
});

test('a failure at each step is resumable and leaves the earlier results intact', async () => {
  for (const failing of ['export', 'upload', 'add']) {
    const steps = lib.createSteps(['export', 'upload', 'add']);
    const result = await lib.runSteps(steps, {
      export: () => { if (failing === 'export') throw Error('export'); return 'exported'; },
      upload: () => { if (failing === 'upload') throw Error('upload'); return 'uploaded'; },
      add: () => { if (failing === 'add') throw Error('add'); return 'added'; },
    });
    assert.equal(result.steps[steps.findIndex(s => s.name === failing)].status, 'failed', failing);
    assert.equal(lib.failedIndex(result.steps), steps.findIndex(s => s.name === failing));
    const resumed = await lib.runSteps(result.steps, {
      export: () => 'exported',
      upload: () => 'uploaded',
      add: () => 'added',
    }, { results: result.results });
    assert.equal(lib.allDone(resumed.steps), true, failing);
    assert.ok(resumed.resumedFrom <= steps.findIndex(s => s.name === failing));
  }
});

test('an unknown handler fails the step instead of pretending success', async () => {
  const steps = lib.createSteps(['export', 'missing']);
  const result = await lib.runSteps(steps, { export: () => 'ok' });
  assert.equal(result.failedAt, 1);
  assert.match(steps[1].error, /missing/);
});

// --------------------------------------------------------------- track stop
function mockStream(trackCount) {
  const tracks = Array.from({ length: trackCount }, () => ({ readyState: 'live', stopped: 0, stop() { this.stopped += 1; this.readyState = 'ended'; } }));
  return { tracks, getTracks: () => tracks };
}

test('the stream guard stops every track on success, cancel, error and unload', () => {
  for (const path of ['success', 'cancel', 'error', 'unload']) {
    const guard = lib.createStreamGuard();
    const stream = mockStream(2);
    const audio = { readyState: 'live', stop() { this.readyState = 'ended'; } };
    stream.getTracks = () => [...stream.tracks, audio];
    guard.add(stream);
    if (path === 'unload') guard.stopAll();
    else guard.stop(stream);
    assert.equal(stream.tracks.every(track => track.readyState === 'ended'), true, path);
    assert.equal(audio.readyState, 'ended', path + ' must stop the audio track too');
    assert.equal(guard.open(), 0, path + ' must forget the stopped stream');
  }
});

test('stopping twice is harmless and only the live tracks are counted', () => {
  const guard = lib.createStreamGuard();
  const stream = mockStream(2);
  guard.add(stream);
  assert.equal(guard.stop(stream), 2);
  assert.equal(guard.stop(stream), 0, 'a stopped track must not be counted again');
  assert.equal(stream.tracks[0].stopped, 1);
});

test('the guard survives malformed streams and still stops the good ones', () => {
  const guard = lib.createStreamGuard();
  const good = mockStream(1);
  guard.add(null);
  guard.add({});
  guard.add(good);
  assert.equal(guard.stopAll(), 1);
  assert.equal(guard.stop(null), 0);
  assert.equal(guard.open(), 0);
});

test('a track that throws while stopping does not leak the others', () => {
  const guard = lib.createStreamGuard();
  const tracks = [
    { readyState: 'live', stop() { throw Error('already gone'); } },
    { readyState: 'live', stop() { this.readyState = 'ended'; } },
  ];
  const stream = { getTracks: () => tracks };
  guard.add(stream);
  assert.equal(guard.stop(stream), 1);
  assert.equal(tracks[1].readyState, 'ended');
});
