// Documentation link checker (RC.5 §18 H).
//
// Every relative Markdown link in docs/**/*.md and readme.md must resolve to a
// file in this repository, and a "#fragment" must name a heading or an HTML id in
// the target file. External links (http/https/mailto), in-page anchors and the
// absolute site paths that document WordPress URLs are not fetched: this test
// never touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function markdownFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(full, out);
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// stripFences removes fenced code blocks, so a template or example inside ``` is
// never mistaken for a link.
function stripFences(text) {
  return text.replace(/^```[\s\S]*?^```/gm, '');
}

function anchorsOf(file) {
  const text = stripFences(fs.readFileSync(file, 'utf8'));
  const anchors = new Set();
  for (const match of text.matchAll(/^#{1,6}\s+(.+)$/gm)) {
    anchors.add(match[1]
      .toLowerCase()
      .replace(/[`*_~]/g, '')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-'));
  }
  for (const match of text.matchAll(/\b(?:id|name)="([^"]+)"/g)) anchors.add(match[1]);
  return anchors;
}

function linksOf(file) {
  const text = stripFences(fs.readFileSync(file, 'utf8'));
  const links = [];
  for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) links.push(match[1]);
  for (const match of text.matchAll(/^\s*\[[^\]]+\]:\s*(\S+)/gm)) links.push(match[1]);
  return links;
}

const files = [...markdownFiles(path.join(root, 'docs')), path.join(root, 'readme.md')];
const problems = [];

test('every relative documentation link resolves', () => {
  for (const file of files) {
    const relative = path.relative(root, file);
    for (const link of linksOf(file)) {
      if (/^(?:https?:|mailto:|tel:)/i.test(link)) continue;
      if (link.startsWith('/')) continue; // a documented site path, not a repo file
      const [target, fragment] = link.split('#');
      const resolved = target === '' ? file : path.resolve(path.dirname(file), decodeURIComponent(target));
      // Build outputs (dist/, .build/) are gitignored: a clean checkout such as CI
      // never has them, so a link to a package is checked by `make verify`, not here.
      const rel = path.relative(root, resolved).split(path.sep)[0];
      if (rel === 'dist' || rel === '.build') continue;
      if (!fs.existsSync(resolved)) {
        problems.push(`${relative}: missing target ${target}`);
        continue;
      }
      if (fragment && resolved.endsWith('.md')) {
        if (!anchorsOf(resolved).has(decodeURIComponent(fragment).toLowerCase())) {
          problems.push(`${relative}: missing anchor #${fragment} in ${path.relative(root, resolved)}`);
        }
      }
    }
  }
  assert.deepEqual(problems, [], 'broken documentation links:\n' + problems.join('\n'));
});

test('the documentation set the release promises exists', () => {
  for (const required of [
    'docs/guides/installation-designer.md',
    'docs/guides/screenshot-designer.md',
    'docs/guides/landing-page.md',
    'docs/guides/qr-code.md',
    'docs/guides/smart-banner.md',
    'docs/browser-compatibility.md',
    'docs/security.md',
    'docs/accessibility.md',
    'docs/release/known-limitations.md',
    'docs/release/upgrade-and-rollback.md',
    'docs/studio/rc5-ux-blueprint.md',
    'docs/studio/rc5-harness-map.md',
    'readme.md',
  ]) {
    assert.ok(fs.existsSync(path.join(root, required)), required + ' is missing');
  }
});
