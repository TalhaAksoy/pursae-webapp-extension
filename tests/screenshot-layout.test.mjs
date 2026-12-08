// Unit tests for the pure part of the screenshot designer
// (assets/js/screenshot-layout.js): fit/fill geometry, text wrapping (including
// Turkish), output/preset validation, image header sniffing, clamping and the
// bounded undo/redo stack. No DOM is created here; the Canvas renderer and the
// browser UI are covered by tests/studio-screenshot-browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../assets/js/screenshot-layout.js', import.meta.url), 'utf8');

function load() {
  const context = { console };
  context.globalThis = context;
  vm.runInNewContext(source, context);
  return context.PursaeScreenshotLayout;
}

const L = load();

// The shared Media Library URL rule (assets/js/media-url.js), the same one the
// admin pickers and internal/config.Upload use.
function loadMediaURL() {
  const code = fs.readFileSync(new URL('../assets/js/media-url.js', import.meta.url), 'utf8');
  const context = { URL };
  context.globalThis = context;
  vm.runInNewContext(code, context);
  return context.pursaeMediaURL;
}

const MEDIA = loadMediaURL().create({
  home: 'https://example.test',
  uploads: '/wp-content/uploads/',
  rest: '/wp-json/wp/v2/media',
});
// Values created inside the vm context have that realm's prototypes, so compare
// structurally after a JSON round trip.
const plain = value => JSON.parse(JSON.stringify(value));

function pngHeader(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(bytes.buffer).setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

function jpegHeader(width, height) {
  const bytes = new Uint8Array(21);
  bytes.set([0xff, 0xd8], 0);
  bytes.set([0xff, 0xc0], 2);
  new DataView(bytes.buffer).setUint16(4, 17);
  bytes[6] = 8; // precision
  new DataView(bytes.buffer).setUint16(7, height);
  new DataView(bytes.buffer).setUint16(9, width);
  bytes[11] = 3; // components
  return bytes;
}

const DEFAULT = {
  version: 1, template: 'pure', output: { w: 720, h: 1280 }, format: 'png', quality: 0.92,
  background: '#184dab', radius: 24, shadow: 2, fit: 'fit', scale: 100,
  font_size: 64, weight: 700, align: 'center', text_color: '#ffffff', text_pos: 'bottom', padding: 64,
  text: [], source: '',
};

test('the offered presets match the documented list and all validate', () => {
  assert.deepEqual([...L.PRESETS.map(p => `${p.key}:${p.w}x${p.h}`)], [
    'mobile-720:720x1280',
    'mobile-1080:1080x1920',
    'mobile-2160:1080x2160',
    'desktop-720:1280x720',
    'desktop-1080:1920x1080',
  ]);
  for (const entry of L.PRESETS) {
    assert.equal(L.validateOutput(entry.w, entry.h).ok, true, entry.key);
    assert.equal(L.groupFor(entry.w, entry.h), entry.group, entry.key);
    assert.equal(L.preset(entry.key).w, entry.w);
  }
  assert.equal(L.preset('nope'), null);
});

test('output validation enforces 320-3840 px per side and a 2.3:1 ratio', () => {
  assert.deepEqual(plain(L.validateOutput(720, 1280)), { ok: true, code: '' });
  assert.deepEqual(plain(L.validateOutput(1080, 2160)), { ok: true, code: '' });
  assert.equal(L.validateOutput(319, 1280).code, 'size');
  assert.equal(L.validateOutput(720, 3841).code, 'size');
  // 1000x2300 is exactly 2.3:1 and allowed; one pixel more is not.
  assert.equal(L.validateOutput(1000, 2300).ok, true);
  assert.equal(L.validateOutput(1000, 2301).code, 'ratio');
  assert.equal(L.validateOutput(2300, 1000).ok, true);
  assert.equal(L.validateOutput(720.5, 1280).code, 'size');
  assert.equal(L.validateOutput(0, 0).code, 'size');
  assert.equal(L.ratioOk(1280, 720), true);
  assert.equal(L.ratioOk(3840, 1080), false);
});

test('fit, fill, scale and offsets produce the expected draw rectangle', () => {
  const square = { srcW: 1000, srcH: 1000, dstW: 720, dstH: 1280 };
  assert.deepEqual(plain(L.fitRect(Object.assign({ fit: 'fit', scale: 100, x: 0, y: 0 }, square))),
    { x: 0, y: 280, width: 720, height: 720, fill: false });
  assert.deepEqual(plain(L.fitRect(Object.assign({ fit: 'fill', scale: 100, x: 0, y: 0 }, square))),
    { x: -280, y: 0, width: 1280, height: 1280, fill: true });
  assert.deepEqual(plain(L.fitRect(Object.assign({ fit: 'fit', scale: 150, x: 10, y: -20 }, square))),
    { x: -170, y: 80, width: 1080, height: 1080, fill: false });
  // A landscape screenshot in a portrait box letterboxes above and below.
  const wide = L.fitRect({ srcW: 1280, srcH: 720, dstW: 720, dstH: 1280, fit: 'fit', scale: 100 });
  assert.equal(wide.width, 720);
  assert.equal(wide.height, 405);
  assert.equal(wide.y, 438);
  // Scale is clamped to the documented range instead of producing a 0px image.
  assert.equal(L.fitRect({ srcW: 100, srcH: 100, dstW: 100, dstH: 100, fit: 'fit', scale: 0 }).width, 10);
});

test('word wrap respects the measured width, keeps words and hard-breaks long ones', () => {
  const measure = value => Array.from(value).length * 10;
  const text = 'Uygulama mağazasına hoş geldiniz';
  const lines = L.wrapText(text, 120, measure);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(' '), text);
  for (const line of lines) assert.ok(measure(line) <= 120, line);

  // Turkish capitals, dotted/dotless i and the cedilla survive rune-wise.
  const turkish = 'İıĞğŞşÇçÖöÜü';
  const wrapped = L.wrapText(turkish, 50, measure);
  assert.equal(wrapped.join(''), turkish);
  for (const line of wrapped) assert.ok(Array.from(line).length <= 5, line);

  // A word wider than the line is broken, never dropped or overflowed.
  const long = 'UygulamaMağazasınaHoşGeldiniz';
  const hard = L.wrapText(long, 70, measure);
  assert.equal(hard.join(''), long);
  for (const line of hard) assert.ok(measure(line) <= 70, line);

  // Surrogate pairs are never split in half.
  const emoji = '🎉🎉🎉🎉🎉';
  const parts = L.wrapText(emoji, 20, value => Array.from(value).length * 10);
  assert.equal(parts.join(''), emoji);
  for (const part of parts) assert.equal(Array.from(part).length <= 2, true, part);

  assert.equal(L.wrapText('', 100, measure).length, 0);
  assert.equal(L.wrapText('   ', 100, measure).length, 0);
  assert.equal(L.wrapText('text', 0, measure).length, 0);
});

test('PNG and JPEG header sniffing refuses corrupt input before decoding', () => {
  assert.deepEqual(plain(L.parseImageHeader(pngHeader(720, 1280))), { mime: 'image/png', width: 720, height: 1280 });
  assert.deepEqual(plain(L.parseImageHeader(jpegHeader(1920, 1080))), { mime: 'image/jpeg', width: 1920, height: 1080 });
  assert.equal(L.parseImageHeader(new Uint8Array([1, 2, 3, 4, 5])), null);
  // PNG signature, but not an IHDR chunk.
  const broken = pngHeader(720, 1280);
  broken[12] = 0x58;
  assert.equal(L.parseImageHeader(broken), null);
  // Truncated JPEG.
  assert.equal(L.parseImageHeader(jpegHeader(100, 100).slice(0, 12)), null);
  // Zero dimensions cannot be a real image.
  assert.equal(L.parseImageHeader(pngHeader(0, 1280)), null);
});

test('source validation enforces MIME, 25 MiB and 40 megapixels', () => {
  assert.equal(L.validateSource({ size: 1024, mime: 'image/png', width: 720, height: 1280 }), '');
  assert.equal(L.validateSource({ size: 1024, mime: 'image/jpeg', width: 4000, height: 3000 }), '');
  assert.equal(L.validateSource({ size: 1024, mime: 'image/gif', width: 720, height: 1280 }), 'type');
  assert.equal(L.validateSource({ size: 25 * 1024 * 1024 + 1, mime: 'image/png', width: 720, height: 1280 }), 'size');
  assert.equal(L.validateSource({ size: 1024, mime: 'image/png', width: 8000, height: 6000 }), 'pixels');
  assert.equal(L.validateSource({ size: 1024, mime: 'image/png', width: 0, height: 1280 }), 'pixels');
});

test('clampDesign repairs enums, clamps numbers and never invents bytes', () => {
  const defaults = L.clampDesign({}, DEFAULT);
  assert.equal(defaults.template, 'pure');
  assert.equal(defaults.output.w, 720);
  assert.equal(defaults.scale, 100);
  assert.equal(defaults.radius, 24);

  const repaired = L.clampDesign({
    template: 'collage', output: { w: 100, h: 5000 }, format: 'webp', quality: 0.1,
    background: 'red', gradient: '#00ff00', radius: 999, shadow: -4, scale: 5,
    x: -9000, y: 20000, font_size: 1000, weight: 123, align: 'middle',
    text_color: '#FFEEDD', text_pos: 'middle', padding: 999,
    text: [{ text: 'one' }, { text: 'two' }, { text: 'three' }],
    source: 'local',
  }, DEFAULT);
  assert.equal(repaired.template, 'pure');
  assert.deepEqual(plain(repaired.output), { w: 720, h: 1280 });
  assert.equal(repaired.format, 'png');
  assert.equal(repaired.quality, 0.5);
  assert.equal(repaired.background, '#184dab');
  assert.equal(repaired.gradient, '#00ff00');
  assert.equal(repaired.radius, 64);
  assert.equal(repaired.shadow, 0);
  assert.equal(repaired.scale, 10);
  assert.equal(repaired.x, -4096);
  assert.equal(repaired.y, 4096);
  assert.equal(repaired.font_size, 240);
  assert.equal(repaired.weight, 400);
  assert.equal(repaired.align, 'center');
  assert.equal(repaired.text_color, '#ffeedd');
  assert.equal(repaired.text_pos, 'bottom');
  assert.equal(repaired.padding, 240);
  assert.deepEqual(plain(repaired.text), [{ text: 'one' }, { text: 'two' }]);
  assert.equal(repaired.source, 'local', 'the local marker is preserved, not replaced with data');

  // Rune limits count code points, not bytes: 140 Turkish letters stay intact.
  const turkish = 'ğ'.repeat(300);
  assert.equal(Array.from(L.clampDesign({ text: [{ text: turkish }] }, DEFAULT).text[0].text).length, 140);
  assert.equal(L.clampDesign({ text: [{ text: '🎉'.repeat(200) }] }, DEFAULT).text[0].text, '🎉'.repeat(140));

  assert.equal(L.clampDesign({ id: 'x'.repeat(100) }, DEFAULT).id.length, 64);
  assert.equal(L.nextDesignId([{ id: 'design-1' }, { id: 'design-2' }]), 'design-3');
  assert.equal(L.nextDesignId([]), 'design-1');
});

test('undo/redo keeps a bounded history and drops the redo tail', () => {
  const history = L.createHistory({ radius: 0 }, 50);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);
  assert.equal(history.push({ radius: 0 }), false, 'pushing an identical state is a no-op');
  for (let i = 1; i <= 60; i += 1) assert.equal(history.push({ radius: i }), true);
  assert.equal(history.size(), 50, 'history is capped at 50 states');
  assert.equal(history.current().radius, 60);
  assert.equal(history.undo().radius, 59);
  assert.equal(history.undo().radius, 58);
  assert.equal(history.redo().radius, 59);
  assert.equal(history.push({ radius: 100 }), true);
  assert.equal(history.canRedo(), false, 'a new edit after undo clears the redo tail');
  assert.equal(history.current().radius, 100);
  let guard = 0;
  while (history.undo() && guard < 100) guard += 1;
  assert.equal(guard, 49, 'only the stored 50 states can be undone');
  assert.equal(history.canUndo(), false);
});

test('batch style is applied only to selected designs and keeps per-item parts', () => {
  const designs = [
    { id: 'a', template: 'pure', background: '#000000', output: { w: 720, h: 1280 }, source: '/wp-content/uploads/a.png', text: [{ text: 'A' }], x: 5, y: 6 },
    { id: 'b', template: 'device', background: '#111111', output: { w: 1280, h: 720 }, source: 'local', text: [{ text: 'B' }], x: 7, y: 8 },
    { id: 'c', template: 'split', background: '#222222', output: { w: 1080, h: 1920 }, source: '/wp-content/uploads/c.png', text: [], x: 9, y: 10 },
  ];
  const next = L.applyStyle(designs, ['a', 'c'], { template: 'feature', background: '#123456', radius: 40, font_size: 80 });
  assert.equal(next[0].template, 'feature');
  assert.equal(next[1].template, 'device', 'unselected design untouched');
  assert.equal(next[2].template, 'feature');
  assert.deepEqual(plain(next[0].output), { w: 720, h: 1280 });
  assert.equal(next[0].source, '/wp-content/uploads/a.png');
  assert.equal(next[0].x, 5);
  assert.equal(next[2].text.length, 0);
  assert.equal(next[1].background, '#111111');
  assert.equal(next[0].radius, 40);
  assert.equal(next[2].font_size, 80);
});

test('display warning uses the documented eight-screenshot total display limit', () => {
  // web.dev/articles/web-apps/richer-install-ui: "Only eight screenshots will be
  // shown. If more are added, the user agent simply ignores them" — a total
  // across the manifest, not a per-form-factor number.
  assert.equal(L.LIMITS.displayTotal, 8);
  assert.equal(L.displayWarning(8), false);
  assert.equal(L.displayWarning(9), true);
  assert.equal(L.displayWarning(13), true, 'both groups full (5 mobile + 8 desktop) exceeds the total');
  assert.equal(L.displayWarning(0), false);
});

test('formatBytes reports the exported file size the way the UI shows it', () => {
  assert.equal(L.formatBytes(0), '0 B');
  assert.equal(L.formatBytes(999), '999 B');
  assert.equal(L.formatBytes(2048), '2.0 KB');
  assert.equal(L.formatBytes(3.5 * 1024 * 1024), '3.5 MB');
});

test('S3: a stored design source is validated with the shared media URL rule before any fetch', () => {
  // A stored design.source is re-checked with exactly the rule the Go validator
  // uses (internal/config upload). A hand-edited cross-origin value must be
  // dropped instead of driving a request from the administrator's browser.
  assert.equal(L.safeSource(MEDIA, '/wp-content/uploads/shot.png'), '/wp-content/uploads/shot.png');
  assert.equal(L.safeSource(MEDIA, 'https://example.test/wp-content/uploads/shot.jpg?v=abc123'),
    '/wp-content/uploads/shot.jpg?v=abc123');
  for (const bad of [
    'https://evil.example/shot.png',
    '//evil.example/shot.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    '/wp-content/uploads/../secret.png',
    '/wp-content/uploads/shot.gif',
    '',
  ]) {
    assert.equal(L.safeSource(MEDIA, bad), '', `accepted ${JSON.stringify(bad)}`);
  }
  assert.equal(L.safeSource(null, '/wp-content/uploads/shot.png'), '', 'no validator bound: refuse');
  // Every stored-source fetch in the shipped designer goes through the gate.
  const designer = fs.readFileSync(new URL('../assets/js/studio-screenshot-designer.js', import.meta.url), 'utf8');
  assert.equal(designer.includes('fetch(design.source'), false, 'a stored source is fetched without validation');
  assert.equal(designer.includes('fetch(source.url'), false, 'a library URL is fetched without validation');
  assert.ok(designer.match(/L\.safeSource\(media, design\.source\)/g).length >= 2,
    'the stored source is not validated with the shared rule before the fetch');
});

// RC.5 phase 4: the focused editor's double-click crop is expressed with the
// numbers the design already stores (scale/x/y), so the stored shape is unchanged.
test('cropTransform turns a dragged region into scale and offsets without distortion', () => {
  const base = { srcW: 390, srcH: 844, dstW: 390, dstH: 844, fit: 'fill', scale: 100, x: 0, y: 0 };
  // The module runs in its own vm context, so compare the plain values.
  const plain = value => JSON.parse(JSON.stringify(value));
  // The whole picture: no change.
  assert.deepEqual(plain(L.cropTransform({ ...base, crop: { x: 0, y: 0, w: 390, h: 844 } })), { scale: 100, x: 0, y: 0 });
  // The top-left quarter, cover-filled into the same box: 200 % and shifted so
  // the crop's corner sits at the box origin.
  const quarter = L.cropTransform({ ...base, crop: { x: 0, y: 0, w: 195, h: 422 } });
  assert.equal(quarter.scale, 200);
  assert.equal(quarter.x, 195);
  assert.equal(quarter.y, 422);
  // A region already in the centre keeps the image centred.
  const centre = L.cropTransform({ ...base, crop: { x: 97, y: 211, w: 195, h: 422 } });
  assert.equal(centre.scale, 200);
  assert.ok(Math.abs(centre.x) <= 2 && Math.abs(centre.y) <= 2, JSON.stringify(centre));
  // The scale is clamped and the offsets stay inside the stored limits.
  const tiny = L.cropTransform({ ...base, crop: { x: 0, y: 0, w: 20, h: 40 } });
  assert.equal(tiny.scale, L.LIMITS.maxScale);
  assert.ok(Math.abs(tiny.x) <= L.LIMITS.maxOffset && Math.abs(tiny.y) <= L.LIMITS.maxOffset);
  assert.ok(Number.isInteger(tiny.x) && Number.isInteger(tiny.y));
});
