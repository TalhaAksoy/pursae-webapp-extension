// The package can only carry readme.md as free text (Pursae rejects other root
// files and non-web asset extensions), so the NOTICE and LICENSE ship inside
// readme.md. Keep the copies byte-identical to the repository files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');

function fenced(readme, heading) {
  const start = readme.indexOf(`### ${heading}\n\n\`\`\`text\n`);
  assert.ok(start >= 0, `readme.md has no "### ${heading}" text block`);
  const body = start + `### ${heading}\n\n\`\`\`text\n`.length;
  const end = readme.indexOf('\n```\n', body - 1);
  assert.ok(end >= 0, `"### ${heading}" block is not closed`);
  return readme.slice(body, end + 1);
}

test('readme.md carries NOTICE verbatim', () => {
  assert.equal(fenced(read('readme.md'), 'NOTICE'), read('NOTICE'));
});

test('readme.md carries the Apache-2.0 LICENSE verbatim', () => {
  const license = read('LICENSE');
  assert.match(license, /Apache License\s+Version 2\.0, January 2004/);
  assert.equal(fenced(read('readme.md'), 'Apache License 2.0'), license);
});

test('NOTICE names the author and the original repository', () => {
  const notice = read('NOTICE');
  assert.match(notice, /Talha Aksoy/);
  assert.match(notice, /https:\/\/github\.com\/TalhaAksoy\/pursae-webapp-extension/);
});
