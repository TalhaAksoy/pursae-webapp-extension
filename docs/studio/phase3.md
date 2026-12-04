# Web App Studio — Phase 3 (Screenshot Designer, spec module 2)

Status: implemented on `feat/web-app-studio` (unsigned working tree, version
still `0.1.0-rc.2`; the rc.3 bump belongs to the release step). The module adds
no permission, no public enqueue and no server-side image proxy: the designer is
admin-only Canvas 2D, and its output reaches the public manifest only through the
existing `Image` draft → Publish path.

## Where it lives

* New admin tab **Screenshot designer** (index 7). The rc.2 tabs 0–5 and the
  Phase 2 install-experience designer (6) keep their numbers.
* Assets are **not** enqueued globally. `assets/js/admin.js` inserts them only
  when `#pwa-shot-designer` is on the plugin page (same mechanism as Phase 2,
  ARCHITECTURE §10.4):

  | File | Purpose |
  | --- | --- |
  | `assets/js/screenshot-layout.js` | pure geometry, validation, text wrapping, header sniffing, clamping, bounded undo/redo |
  | `assets/js/studio-screenshot-designer.js` | DOM controls, Canvas 2D renderer, export/upload/add-to-draft, batch queue |
  | `assets/css/shot-designer.css` | admin layout (two columns ≥1024px, one column below, no overflow at 390px) |

* The public assets (`install.js`, `install.css`) and `main.go` are unchanged by
  this phase. The browser harness asserts that `/` loads exactly
  `assets/js/install.js` + `assets/css/install.css` and no designer asset.

## Data model

`studio.ScreenshotDesign` (in `internal/studio/studio.go`) is extended, not
duplicated. Every Phase 3 field is optional, so a Phase 1 document still
validates. `studio.ScreenshotDesigns` is stored in the **Studio draft** and
reaches `live` only through the existing one-action Publish.

```jsonc
{ "id": "design-1", "version": 1,
  "template": "pure|device|feature|split|fullbleed",
  "output": { "w": 720, "h": 1280 },
  "format": "png|jpeg", "quality": 0.5..1,
  "background": "#rrggbb", "gradient": "#rrggbb or empty",
  "radius": 0..64, "shadow": 0..3, "frame": true,
  "fit": "fit|fill", "scale": 10..400, "x": -4096..4096, "y": -4096..4096,
  "font_size": 12..240, "weight": 400|600|700,
  "align": "start|center|end", "text_color": "#rrggbb",
  "text_pos": "top|bottom", "padding": 0..240,
  "text": [{ "text": "…" }, { "text": "…" }],
  "source": "/wp-content/uploads/…png" | "local" }
```

* `source` is either a same-site Media Library PNG/JPEG URL (validated with
  `config.Upload`) or the literal marker `local`: a local file that was never
  uploaded and whose bytes are deliberately not stored anywhere.
* Text is at most two blocks (headline, supporting text) × 140 runes.
* Limits enforced in Go and mirrored in `assets/js/screenshot-layout.js`:
  320–3840 px per side, longer side ≤ 2.3 × shorter side, PNG/JPEG only,
  8 designs, ≤ 8 KiB per design, whole Studio option ≤ 64 KiB (`studio.Encode`
  pre-flight before the draft write, so an oversized list saves nothing).
* `NormalizeScreenshotDesigns` clamps the visual numbers; `ValidateScreenshotDesigns`
  reports structural errors (template/output/format/quality/colour/source/text)
  as `FieldError{field,code,en,tr}`. The server never trusts the browser.

## Phase 3 follow-ups (A1–A3)

* **A1 — batch add to draft.** New admin action `add_screenshots` with a JSON
  `pwa_shot_items` list (≤ 16 items, ≤ 64 KiB). `appendDraftScreenshots` applies
  the list in request order to the core **draft**, collecting every rejection;
  the caller writes nothing when the list is not empty. New browser check 33
  proves 3 exports are uploaded and appended in batch order while the manifest
  and the published configuration stay byte-identical. Go tests cover the order,
  the all-or-nothing behaviour, a group-ratio conflict, malformed/oversized
  payloads and a stale core revision.
* **A2 — cover as the default placement.** `DefaultScreenshotDesign`, the
  `Normalize` fallback and the browser `clampDesign` fallback now use `fill`.
  Re-exported `feature-mobile-720.png` and `device-mobile-720.png` show the
  screenshot filling the rounded card/device screen with no empty bands; `fit`
  is still selectable and an explicit stored `fit` is kept.
* **A3 — full-width designer.** `.pwa-layout-single` is now defined in the
  always-loaded `admin.css` (the media rule used to win over the designer-only
  rule), and `.pwa-shots-layout` uses `minmax(0, 420px) minmax(0, 1fr)` above
  1024px. Measured at 1440px: panel 1238px, controls 420px, preview 742px
  (previously panel 862px + 360px preview column).

## Workflow

1. **Source** — existing Media Library picker (`admin.js` exposes
   `pursaeAdminMedia.openLibrary`, so there is one picker and one URL rule), a
   draft screenshot shortcut, a same-site URL field validated by
   `assets/js/media-url.js`, or a local `<input type=file>`. A local file is
   never uploaded; only “Save to Media Library” uploads a produced export.
2. **Output** — 720×1280, 1080×1920, 1080×2160, 1280×720, 1920×1080, or a
   custom size validated in JS and Go.
3. **Template** — five genuinely distinct Canvas templates:
   * `pure`: screenshot card on the background, optional text above/below;
   * `device`: generic device frame drawn with Canvas paths (body, screen,
     notch/home indicator or camera dot); the frame checkbox turns it off;
   * `feature`: headline + supporting text with a short accent rule, screenshot
     below/above;
   * `split`: text one side, screenshot the other (columns when landscape, two
     bands when portrait) with a faint divider;
   * `fullbleed`: screenshot covers the canvas, optional translucent text band.
4. **Style** — background + optional two-stop 135° gradient, corner radius,
   shadow 0–3, device frame, fit/fill, scale, numeric X/Y. **Default placement is
   `fill`** (cover, centred, croppable with the position controls) because framed
   templates look wrong letterboxed: `fit` left empty bands left/right of the
   screenshot inside the rounded card and black side bars inside the device.
   `fit` stays selectable and stored documents keep their value; only empty
   values and the default document use `fill`.
5. **Text** — headline and supporting text, font size, weight 400/600/700,
   alignment, colour, top/bottom, padding. Wrapping is `measureText` word wrap
   with a code-point hard break for long words (Turkish `İıĞğŞşÇçÖöÜü`
   verified in the Node and browser tests).
6. **Preview** — Canvas preview at the real output resolution; drag to move,
   arrow keys (±10 px, Shift ±1 px) and `+`/`-` for scale; every pointer action
   has a numeric control. The canvas is focusable and described.
7. **Export** — `canvas.toBlob` (PNG or JPEG with quality), confirm readability
   with `getImageData` (tainted-canvas error), read the blob back with
   `createImageBitmap` and show the **real** MIME, pixel size and file size.
8. **Save / download** — the export can be downloaded (object URL revoked) or
   uploaded as a **new** Media Library attachment through
   `POST /wp-json/wp/v2/media` with the REST nonce from
   `admin-ajax?action=rest-nonce`. A 401/403/500 shows the error, keeps Download
   available and explains the Screenshots-tab import path; no non-functional
   save button is offered.
9. **Add to draft screenshots** — posts `shot_group`, `shot_src`,
   `shot_width`, `shot_height`, `shot_mime`, `shot_label` with the core
   revision. The server re-validates (same-site upload URL, extension/MIME,
   320–3840, ≤2.3:1, group limit 5/8, one aspect ratio per group, duplicate,
   non-empty slots only) and appends to `draft.mobile`/`draft.desktop`. **Live is
   never touched;** the manifest changes only after Publish.
10. **Batch** — saved-design grid with rendered thumbnails and checkboxes,
    “Apply template and style to selected”, sequential export (bounded
    concurrency 1) with `aria-live` progress, cancel between items, partial
    failure report and a retry for the failed ids. “Batch export selected” only
    downloads files.
11. **Batch add to draft** (Phase 3 follow-up A1) — “Add all to draft
    screenshots” exports and uploads every selected design sequentially, then
    posts the whole ordered list in **one** `add_screenshots` request. The server
    validates the items in request order against the candidate draft (same
    upload/format/size/ratio/group/duplicate rules as the single add), reports
    every rejected item as `Screenshot N (label): reason`, and writes **nothing**
    when one item is refused. The draft keeps the batch order and the manifest
    stays unchanged until Publish.

Undo/redo is a bounded history (≤ 50 states, including the current one), one
coalesced entry per typing burst. Reopening a saved design restores it; a
`local` source asks for the file again because no bytes were stored.

## Rendering robustness

* `createImageBitmap(file, {imageOrientation:'from-image'})` (fallback without
  options), decode errors produce a friendly message.
* PNG/JPEG header sniffing (`parseImageHeader`) refuses > 25 MiB or > 40 MP
  before decoding when possible; a corrupt PNG that passes the header read fails
  with a clear decode error.
* Same-site uploads URLs or local files only. No `crossOrigin` attribute, no
  proxy, no `data:` source. A tainted canvas is reported instead of failing
  silently.
* Background is always painted, so PNG is fully opaque and JPEG has no alpha
  (verified from the exported files, see evidence).
* Fonts wait for `document.fonts.ready`; the admin font family is used with a
  `system-ui` fallback.
* Object URLs are revoked; ImageBitmaps are closed when replaced, deleted,
  cleared or when the page is hidden.

## Concurrency / isolation

One writer per worktree. The browser designer touches only the hidden JSON form
field; the server writes the Studio option or the core draft one at a time.

## Tests

Go (run by `make test`):

* `internal/studio/screenshot_test.go`: template/output ratio/format/quality,
  nine designs, > 8 KiB, XSS stored as text, external/`data:`/protocol-relative
  source rejected, `local` accepted, Phase 1 document compatibility, clamping of
  every visual number, defaults valid.
* `admin_screenshot_test.go`: tab shell + payload (presets, templates, limits,
  sources, messages), Studio-draft save writes only the Studio option, invalid
  values and broken/oversized payloads write nothing, stale Studio revision,
  XSS-as-text, add-to-draft writes only the core draft and leaves the published
  head byte-identical, every add rejection (external URL, MIME mismatch, size,
  ratio, group-ratio, duplicate, full group), stale core revision, padded rc.2
  slot lists are not counted as screenshots.

Node (`tests/screenshot-layout.test.mjs`, run by `make test`): presets and
custom-size validation, 2.3:1 boundary, fit/fill/scale/offset geometry, Turkish
word wrap + hard break + surrogate pairs, PNG/JPEG header parsing incl. corrupt
input, 25 MiB / 40 MP source validation, clamping and rune limits, bounded
undo/redo (50 states, redo tail dropped), batch style application, display
warning, file-size formatting.

Browser (`tests/studio-screenshot-browser.mjs` via `tests/studio/run-phase3.sh`
→ `scripts/run-evidence.sh`): **39 checks**. Highlights: assets absent from the
dashboard, axe on the designer (21 passes, 1 incomplete, 0 violations), the
existing Media Library picker opens/closes with focus restored, non-image /
corrupt / > 40 MP / > 25 MiB / cross-origin refusals with an unchanged form,
local source, reset, gradient changes the pixels, every template × one mobile
and one desktop preset exported and measured (magic bytes, dimensions, format,
JPEG without alpha), Turkish headline painted (stddev 0.21), 1080×2160 and
1920×1080 presets, undo/redo and keyboard framing, draft save + reopen with
re-select, upload → REST attachment (original attachment sha256 unchanged),
add-to-draft (real 720×1280/MIME, manifest unchanged before publish), publish →
manifest entry matches the uploaded file, simulated 500 upload → error +
Download + nothing changed, simulated 403 → permission explanation + Download,
batch apply + grid previews, cancelled batch (1 of
3, no stray entries), ordered batch of 3, **batch add of 3 (uploads, draft order
matches the batch order, manifest unchanged)**, **fill-by-default/fit-selectable**,
**the 1440px layout (1238px panel: 420px controls + 742px preview)**, partial
failure + retry, designer screens at 1440/1024/768/390 without overflow, public
page assets unchanged.

Evidence: `docs/studio/evidence/phase3/` (`studio-screenshot-browser.log`,
`.result.json`, `live-prerequisite.log`, `exports/`, `screens/` including
`admin-shot-designer-batch-add.png`).

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase3.sh
```

Nothing is signed; `dist/`, `release/` and the signing key are never touched.
The script starts a disposable fixture with `PURSAE_DEV_UNSIGNED=1` and stops
it again.

## Asset budget

| Asset | raw | gzip | when |
| --- | --- | --- | --- |
| `assets/js/screenshot-layout.js` | 15,411 B | 5,303 B | admin, screenshot-designer tab only |
| `assets/js/studio-screenshot-designer.js` | 78,117 B | 18,874 B | admin, screenshot-designer tab only |
| `assets/css/shot-designer.css` | 5,477 B | 1,650 B | admin, screenshot-designer tab only |
| `assets/js/admin.js` (changed) | 28,388 B | 8,836 B | every admin screen, as before (lazy loader + picker API) |
| `assets/css/admin.css` (changed) | 14,632 B | 3,197 B | every admin screen (the single-column layout rule is now always available) |

No public asset changed. The admin page still loads rc.2's five global assets on
other screens; the three new files are requested only when the tab is open.

## Evidence: exported files actually inspected

All files below were downloaded through the UI, then measured with Node magic
bytes and ImageMagick (`identify -format '%wx%h %m %[channels]'`):

| File | Pixels | Format | Size |
| --- | --- | --- | --- |
| `exports/pure-mobile-720.png` | 720×1280 | PNG, opaque | 322,923 B |
| `exports/pure-desktop-720.png` | 1280×720 | PNG, opaque | 455,695 B |
| `exports/device-mobile-720.png` | 720×1280 | PNG, opaque | 329,831 B |
| `exports/device-desktop-720.png` | 1280×720 | PNG, opaque | 456,163 B |
| `exports/feature-mobile-720.png` | 720×1280 | PNG, opaque | 394,278 B |
| `exports/feature-desktop-720.png` | 1280×720 | PNG, opaque | 466,155 B |
| `exports/split-mobile-720.png` | 720×1280 | PNG, opaque | 375,323 B |
| `exports/split-desktop-720.jpg` | 1280×720 | JPEG (`srgb`, 3 channels, no alpha) | 38,753 B |
| `exports/fullbleed-mobile-720.png` | 720×1280 | PNG, opaque | 45,989 B |
| `exports/fullbleed-desktop-720.png` | 1280×720 | PNG, opaque | 43,698 B |
| `exports/batch-01-design-1.png` | 720×1280 | PNG | 511,653 B |
| `exports/batch-02-design-2.png` | 1280×720 | PNG | 552,493 B |
| `exports/batch-03-design-3.png` | 1080×1920 | PNG | 765,980 B |

The large sizes are the two-stop gradient plus the dense screenshot content; they
are still far below the 64 MiB Media Library cap. The uploaded test file was
read back from the Media Library and measured at 720×1280 PNG, and the published
manifest entry (`720x1280`, `image/png`, `form_factor: narrow`) matched it.

## What the screenshots show (observed, not assumed)

* `screens/admin-shot-designer-1440.png`: eight tabs, “Screenshot designer”
  active, the intro, the source picker with filename/size status, the output
  preset, the five CSS thumbnails, the preview column with the live canvas and
  the export button. No “JavaScript required” fallback text remains.
* `screens/admin-shot-designer-1440-preview.png`: the 1080×1920 feature design
  with the Turkish headline and supporting text, gradient background, screenshot
  below, then the keyboard hint and the export button.
* `screens/admin-shot-designer-1024/768.png`: the controls in one column and the
  preview below; tabs wrap at 768 without horizontal overflow.
* `screens/admin-shot-designer-390.png`: the mobile admin chrome, the tab strip
  wrapped over three lines, the source controls and the first fields; nothing
  overflows.
* `screens/admin-shot-designer-batch.png`: three saved designs with thumbnails,
  checkboxes, template/size/format and the source path; “Batch export selected”,
  “Add all to draft screenshots” and “Apply template and style to selected” above
  them.
* `screens/admin-shot-designer-batch-add.png`: the page after the ordered batch
  add, with the “Screenshots added … in batch order” notice.
* At 1440px the controls column is 420 px and the preview takes the remaining
  width (the panel no longer stops at ~860 px); the preview canvas grew from
  ~366 px to ~742 px.
* The exported tempo images: distinct layouts per template (plain card, white
  device body with notch/home indicator, accent rule + text for feature, text
  column + divider + screenshot for split, full-bleed photo with a translucent
  text band), all with the Turkish headline legible.

## Limitations / assumptions

* **Chrome display limit (corrected in rc.3, Phase 8b):** web.dev's richer
  install guide states "Only eight screenshots will be shown. If more are added,
  the user agent simply ignores them" — one limit for the **whole manifest**, not
  one per form factor (`https://web.dev/articles/web-apps/richer-install-ui`,
  fetched 2026-12-04). The designer therefore warns once the manifest would carry
  more than **eight** screenshots in total (mobile + desktop together) and says
  so. The plugin's own storage/validation limits are unchanged and not
  contradicted by web.dev: **5 mobile** and **8 desktop** entries
  (`config.MobileLimit` / `config.DesktopLimit`) bound one ordered group, so a
  site can publish up to 13 screenshots while the browser shows at most 8. Before
  this correction the warning used a five-per-form-factor reading taken from the
  detailed manifest guide; that number was never the display rule.
* **Batch add uploads first:** “Add all to draft screenshots” exports and uploads
  every selected design before it posts one ordered request. If an export or an
  upload fails, nothing is added (the downloaded files remain available) and the
  batch reports which item failed; the server is still all-or-nothing, so a
  rejected item never leaves a partial batch in the draft.
* **No transparent background option:** the background is always painted, so a
  PNG is fully opaque and JPEG flattening is unambiguous. The PNG-transparency
  branch of the spec therefore does not apply (no UI offers it).
* **Server-side pixels:** the server cannot decode images (no attachment API in
  the plugin ABI). It validates the claimed manifest entry (same-site upload
  URL, extension/MIME, 320–3840, ≤2.3:1, group rules); the browser reads the
  real size/MIME back from the exported blob, and the harness verifies the
  uploaded bytes and the published manifest against them.
* **Thumbnails:** the saved-design grid draws a thumbnail when the source
  bitmap is available in the session; otherwise it shows a neutral placeholder
  until the design is opened/exported. It does not fetch screenshots just to
  build thumbnails.
* **Local files:** never uploaded and never stored; after a reload the
  administrator must re-select the file (the design keeps the `local` marker).
* Physical devices, iOS Safari/Android Chrome install surfaces and real EXIF
  camera files are still out of scope, as in rc.2. The fixture runs loopback
  HTTP on Chromium with `csp_mode=enforce`.
* Cross-origin images are refused by design (no CORS/proxy); nothing in this
  phase adds an external service.
