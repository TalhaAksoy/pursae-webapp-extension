# Screenshots — gallery, capture and the design editor

**Where:** Web App → **Screenshots** (`?tab=screenshots`, the historical
`?step=3` and `?step=7` deep links land here).

The destination has three views: the **gallery** (the default), the **capture
workspace** and the **design editor**. The stored data is unchanged from rc.3
(the core `mobile_1…mobile_5` / `desktop_1…desktop_8` slots and the
`pwa_screenshot_designs` list), so publishing, the manifest and the rc.4 fields
keep working.

## Gallery

* A `Mobile | Desktop` segmented switch with the count of each group.
* One counter that states the browser rule honestly: "3 of 8 shown by browsers"
  (browsers show at most eight screenshots from the whole manifest).
* One primary **Add screenshots** button with three paths:
  **Capture from my website**, **Media Library**, **Upload images** (drag and
  drop and clipboard paste also work).
* Every card shows the real thumbnail, the label, size + MIME, and plain-language
  problems ("Too narrow — at least 320 px", "Its shape differs from the first
  screenshot in this group (720 × 1280). Browsers expect one shape per group.").
* Order is the manifest order: drag the handle or use the keyboard **move
  up/down** buttons (they appear on focus/hover). **Remove** asks for
  confirmation and only changes the draft.
* **Edit design** opens the design editor for that screenshot.

Originals are never modified or deleted: removing a card removes it from the
draft list only.

## Capture from my website

The focused capture workspace takes a screenshot of one of your own pages:

1. Choose the page (your published pages are listed; any same-site address can
   be typed). Navigation that leaves the site is blocked and explained.
2. Choose the exact viewport: **Mobile 390×844**, **Mobile 360×800**,
   **Tablet 768×1024**, **Desktop 1440×900**, **Desktop 1280×720**. The framed
   page is the real page at that CSS size (scaled to fit with a visible "Shown
   at 62 %" note; the capture is always at 100 %).
3. **Visitor view** (default) loads the page with `credentialless`, i.e. as an
   anonymous visitor: no cookies, no admin bar. **Signed-in view** loads it with
   your session and is badged as such.
4. Press **Capture**. The browser's own share prompt appears and you pick the
   tab; we never capture silently.
5. Review the frozen frame, optionally **Select area** (drag a rectangle, or use
   arrow keys to move, Shift+arrows to resize, and the numeric fields in
   Advanced).
6. **Add to Mobile/Desktop** uploads through the Media Library *after* this
   explicit click. **Capture another** keeps the workspace open.

### Capture limits you should know

* **CSS pixels only.** The capture is the page at the preset's CSS size. In
  Chromium 158 the request is made at CSS × devicePixelRatio, but Element
  Capture still returns 390×844 CSS pixels for a 390×844 frame even at DPR 2, so
  the stored image is 390×844, not 780×1688. Use the design editor if you need a
  larger image.
* **Capability ladder** (the active one is always labelled):
  1. *Element Capture* (`RestrictionTarget`) — exactly the framed area.
  2. *Region Capture* (`CropTarget`) — the frame's rectangle in the shared tab.
  3. *Plain tab capture* — you pick the tab; the frame is cropped by its
     on-screen rectangle and you can correct the area afterwards.
  4. *No `getDisplayMedia`, or a plain-HTTP admin* — the button reads "Capture
     needs HTTPS — upload or paste a screenshot instead" and the workspace offers
     upload/paste with the viewport as the target size.
* Denied or cancelled permission leaves a calm inline message and uploads
  nothing.
* Modes 2 and 3 are unit-tested only (`tests/shot-lib.test.mjs`); the browser
  harness exercises mode 1 (and mode 4 by emulation).

## Design editor

`Edit design` opens a focused workspace that fits the viewport (no page scroll at
≥1024×700):

* **Left rail (240 px)** — this form factor's screenshots and six template cards
  rendered with your own screenshot through the real canvas renderer:
  *Original*, *Pure*, *Device*, *Feature*, *Split* and *Full bleed*.
* **Centre** — the canvas. Click an object (background, screenshot, headline,
  frame) to select it; drag to move, corner handles to resize, double-click to
  enter crop.
* **Right inspector (300 px)** — only the selected object's controls. Numeric
  fields live in `Advanced` inside the inspector.
* **Toolbar** — Back, Undo, Redo, the output size, **Use in my app** (the one
  primary) and an overflow menu with Download image, Save to Media Library,
  Duplicate, Delete and Batch…

**Use in my app** runs one visible progress line: export → upload to the Media
Library → add to the draft screenshots. It never publishes, and a failure stops
at the failed step with a **Retry** that resumes there (the export is not
repeated). **Save** (in the overflow) stores the design list, not an image.

Batch export/apply works on the selected designs; a partial batch is refused as a
whole and the retry resumes from the failed item.

## Triggering the browser's share prompt

The capture path uses `getDisplayMedia` and therefore needs:

* a secure context (HTTPS, or `localhost` during development),
* a real click (the browser requires user activation),
* the visitor/administrator to pick the tab in the browser's own dialog.

The plugin never captures without that prompt and never uploads without the
explicit **Add to …** click.

## Related

* [Getting screenshots right (web.dev rules)](#getting-screenshots-right)
* [Browser compatibility](../browser-compatibility.md) — the capture ladder per
  browser.
* [Security review](../security.md#capture-and-preview-security-review) — what
  the capture and preview code can and cannot do.
* [Accessibility](../accessibility.md#keyboard-alternatives-for-the-screenshot-editor-rc5)
  — keyboard alternatives for region, crop and reorder.

## Getting screenshots right

| Rule | Value |
| --- | --- |
| Format | PNG or JPEG |
| Each side | 320–3,840 px |
| Longer side | at most 2.3× the shorter side |
| Shape within a group | every screenshot in a group has the same aspect ratio |
| Screenshots per form factor | 5 mobile, 8 desktop |
| Shown by browsers | the first 8 from the whole manifest |

Phone screenshots are usually 720×1280 or 1080×1920 (portrait), desktop
screenshots 1280×720 or 1920×1080 (landscape).
