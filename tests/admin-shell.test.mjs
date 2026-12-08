// RC.5 phase 2: the admin shell's pure decision logic.
//
// The browser file (assets/js/admin-shell.js) exports its decision functions as
// globalThis.pursaeShell so they can be executed in Node without a DOM. The DOM
// wiring above them (dialog, beforeunload, anchor focus, preview sheet) is
// exercised by tests/rc5-shell-browser.mjs in a real browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code = fs.readFileSync(new URL('../assets/js/admin-shell.js', import.meta.url), 'utf8');

function load() {
  const context = {};
  context.globalThis = context;
  context.window = context;
  vm.runInNewContext(code, context);
  return context.pursaeShell;
}

const shell = load();

test('the shell module loads without a DOM and exposes its decision API', () => {
  assert.equal(typeof shell, 'object');
  for (const name of ['shellPill', 'navigationNeedsDialog', 'dialogChoices', 'draftTracker', 'serializeForm']) {
    assert.equal(typeof shell[name], 'function', `${name} is missing`);
  }
});

test('dirty tracking: an untouched form is clean and a changed field is dirty', () => {
  let state = { name: 'Before', description: '' };
  const tracker = shell.draftTracker(() => JSON.stringify(state));
  assert.equal(tracker.dirty(), false);
  state = { name: 'After', description: '' };
  assert.equal(tracker.dirty(), true);
  state = { name: 'Before', description: '' };
  assert.equal(tracker.dirty(), false, 'reverting a field makes the form clean again');
});

test('dirty tracking: reset moves the baseline to the saved values', () => {
  let state = { name: 'A' };
  const tracker = shell.draftTracker(() => JSON.stringify(state));
  state = { name: 'B' };
  assert.equal(tracker.dirty(), true);
  tracker.reset();
  assert.equal(tracker.dirty(), false);
  assert.equal(tracker.baseline(), JSON.stringify({ name: 'B' }));
});

test('dirty tracking: a missing serializer is refused instead of silently clean', () => {
  assert.throws(() => shell.draftTracker(null), /serialize is required/);
});

test('navigation asks only while there are unsaved edits', () => {
  assert.equal(shell.navigationNeedsDialog(false), false);
  assert.equal(shell.navigationNeedsDialog(true), true);
});

test('the in-page dialog offers exactly Save draft, Discard and Stay', () => {
  assert.deepEqual([...shell.dialogChoices()], ['save', 'discard', 'stay']);
});

test('a failed or incomplete publication is never masked by unsaved edits', () => {
  assert.equal(shell.shellPill({ dirty: true, server: 'failed' }), 'failed');
  assert.equal(shell.shellPill({ dirty: true, server: 'incomplete' }), 'incomplete');
});

test('unsaved edits win over every other server state', () => {
  for (const server of ['published', 'pending', 'unpublished', 'saved']) {
    assert.equal(shell.shellPill({ dirty: true, server }), 'unsaved', server);
  }
});

test('without unsaved edits the server state is shown unchanged', () => {
  for (const server of ['saved', 'pending', 'published', 'unpublished']) {
    assert.equal(shell.shellPill({ dirty: false, server }), server);
  }
  assert.equal(shell.shellPill({ server: 'unknown-value' }), 'published', 'an unknown state falls back to published');
});

test('the pill state list matches the server-side states', () => {
  assert.deepEqual([...shell.PILL_STATES], ['failed', 'incomplete', 'unsaved', 'saved', 'unpublished', 'pending', 'published']);
});

test('the shell never publishes, prompts or uploads on its own', () => {
  assert.ok(!/\.prompt\(|beforeinstallprompt|fetch\(.*media/.test(code), 'unexpected install/upload call in the shell');
  assert.ok(/syncStickyOffset/.test(code), 'the sticky offset must be measured, not guessed');
  assert.ok(/beforeunload/.test(code), 'full unloads must be guarded');
});

test('R6: the shell has exactly one status state and never invents a second', () => {
  // The rc.4 bug: "Published" plus a separate "Up to date" pill named one state
  // twice. The state list is the single source, and nothing pending therefore
  // stays "published" instead of becoming a second label.
  assert.deepEqual([...shell.PILL_STATES].sort(), ['failed', 'incomplete', 'pending', 'published', 'saved', 'unpublished', 'unsaved']);
  assert.equal(shell.PILL_STATES.includes('up-to-date'), false);
  assert.equal(shell.PILL_STATES.includes('manual'), false);
  assert.equal(shell.shellPill({ dirty: false, server: 'published' }), 'published');
  assert.equal(shell.shellPill({ dirty: true, server: 'published' }), 'unsaved');
  // A failed or incomplete publication is never hidden behind the editor state.
  assert.equal(shell.shellPill({ dirty: true, server: 'failed' }), 'failed');
  assert.equal(shell.shellPill({ dirty: true, server: 'incomplete' }), 'incomplete');
});
