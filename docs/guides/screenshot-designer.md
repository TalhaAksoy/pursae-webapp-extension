# Screenshot Designer

**Where:** Web App → Build → **Screenshot designer** (`?step=7`, also
`?tab=designer`).

## What it does

Composes the marketing screenshots that appear in the richer install UI. The
administrator picks a source image from the Media Library (or a local file),
chooses one of five templates, a phone or desktop preset, colours, headline copy
and layout, and exports a PNG/JPEG at the exact manifest size. One confirmed
action saves the exported image back to the Media Library; another adds it to the
draft screenshots that publishing puts in the manifest.

For Chromium's richer install rules, phone screenshots are 720x1280 (or the
1080-wide presets) in portrait and desktop screenshots are 1280x720 (or
1920x1080) in landscape; each side is 320–3,840 px and the longer side is at most
2.3× the shorter.

## Workflow

1. **Build → Screenshot designer → Add design** (up to 8 designs).
2. Choose source: Media Library picker, local file, or a same-site Media Library
   URL. Cross-origin URLs are refused.
3. Template: `pure`, `device`, `feature`, `split`, `fullbleed`.
4. Preset: `mobile-720`, `mobile-1080`, `mobile-2160`, `desktop-720`,
   `desktop-1080`.
5. Style: background/gradient, colours, overlays, padding, offsets, font size,
   alignment, text position, format and JPEG quality. The live canvas is the
   exact export at reduced zoom.
6. **Export** — the browser renders a real canvas and reads the pixel size and
   MIME back from the Blob.
7. **Save to Media Library** — uploads the exported PNG/JPEG through the
   administrator's own core REST session.
8. **Add to draft screenshots**, then **Publish** from Manage → Publish.

## Validation and limits

* Source images: PNG or JPEG only; at most **25 MiB** and **40 MP**, checked from
  the header **before decoding** (a 48 MP header is refused in ~5 ms on the test
  machine). Corrupt images are refused at decode time.
* Output sides 320–3,840 px, ratio ≤ 2.3:1, formats PNG/JPEG, quality 0.5–1.
* Batch: up to 16 items, 64 KiB of design JSON, concurrency 1 with progress and a
  cancel between items.
* Display limit: a browser shows at most **eight** screenshots from the whole
  manifest, both form factors together (web.dev, "Only eight screenshots will be
  shown. If more are added, the user agent simply ignores them"). The designer
  warns when adding a screenshot would exceed that total. The published store
  limits are separate: up to 5 mobile and 8 desktop entries.
* Exports are local; nothing is uploaded until the explicit save action.

## Assets

The designer scripts (`studio-screenshot-designer.js`, `screenshot-layout.js`)
and `shot-designer.css` load only on the Screenshot designer section. They are
not enqueued on other admin screens.

## Measured timings

1080x1920 PNG export: **66 ms** (click → exported Blob state); 720x1280 exports
51–120 ms (typically 57–68 ms); 1280x720 58–87 ms. Raw output and method:
[docs/studio/perf](../studio/perf/README.md).

## Related

[Installation Designer](installation-designer.md) ·
[Media URL handling](../release/rc2/media-url-handling.md) ·
[accessibility](../accessibility.md)
