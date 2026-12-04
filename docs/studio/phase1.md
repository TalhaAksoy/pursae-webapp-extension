# Web App Studio — Phase 1 (shared infrastructure)

Status: implemented. No Studio module has a user-facing editor yet; this phase
adds the shared data model, publish path, public data island, install controller
and renderer the later module phases build on. Binding decisions from
`ARCHITECTURE.md` §10 are unchanged.

## Data

`plugin_pursae_web_app_studio` (`internal/studio`, `studio_schema: 1`):

```json
{ "studio_schema": 1,
  "draft": { "design": {…}, "screenshot_designs": [], "landing": {…}, "qr": {…}, "promotion": {…} },
  "live":  { … same shape, only written by a publish … },
  "updated": "…", "live_updated": "…" }
```

* `live` is `null` until the first publish that changes Studio data. Every
  module is disabled by default and an off module emits nothing.
* Budgets: whole option ≤ 64 KiB (`studio.MaxBytes`), one screenshot design ≤
  8 KiB / ≤ 8 designs, QR SVG ≤ 8 KiB. `studio.Encode` refuses an oversized
  value before any write.
* `studio.Decode` treats a missing option as the defaults; a value that exceeds
  the budget, is not JSON, or carries an unknown `studio_schema` returns the
  defaults **plus an error**. Callers render the defaults and never overwrite
  the stored raw value because of that error.
* `studio.Validate` returns `FieldError{field, code, en, tr}` values so the
  admin UI can attach EN/TR messages to controls. Only enabled modules are
  validated; the screenshot-design list is always validated.
* Text is cleaned of control characters and bidirectional overrides. Colours
  must match `^#[0-9a-fA-F]{6}$`; paths/URLs pass `config.Internal`, screenshot
  sources pass `config.Upload`; no value is ever interpolated into CSS or HTML.

## Contrast policy

WCAG relative luminance (`internal/studio/contrast.go`):

* body text on the dialog surface (`design.colors.text` vs `background`) must
  reach **4.5:1**;
* the button label (`design.colors.button_text` vs `button`) must reach
  **4.5:1**;
* the accent colour is decorative: below **3:1** it is reported by
  `studio.Warnings` but a save is not blocked;
* QR foreground must be darker than the background and reach 4.5:1 (§10.6).

## Publish ordering

One publish action performs at most two ordered `UpdateOption` calls:

1. core `plugin_pursae_web_app_state` when the core draft changed;
2. `plugin_pursae_web_app_studio` when the Studio draft differs from its live
   copy.

If nothing in Studio changed, only the core write happens, exactly like rc.2.
The Studio value is encoded and size-checked **before** the core write, so a
value that cannot be stored writes nothing at all. If the Studio *write* fails
after the core write, the core state is already published and the previous live
Studio value stays in place; the admin gets an explicit error and can retry. Writing Studio first was rejected because it would publish a new
banner/dialog against an old manifest on the same failure. The Studio draft is
guarded by `pwa_studio_revision` (SHA-256 of the stored value) whenever a publish
would write it. Unpublishing clears the live Studio copy in the same ordered
action so no banner advertises an unpublished app.

## Public output

`wp_head` keeps the rc.2 manifest/Apple markup byte-for-byte and appends one
non-executable JSON island only when `live.design.enabled` or
`live.promotion.enabled`:

```html
<script type="application/json" id="pwa-studio-data">{…}</script>
```

Only published, public-safe fields are emitted: design, promotion, the app
identity/icon/screenshots projected through `config.Upload`, and the localized
public strings (active language via the existing `WPLANG` picker and
`wpgo.T`). `encoding/json` escapes `<`, `>`, `&`, U+2028 and U+2029, so the
payload cannot close its script element. All-off output is byte-identical to
rc.2 (`tests/fixtures/studio/golden-rc2.json`, captured before the change).

## Browser assets

| File | Loaded |
| --- | --- |
| `assets/js/install.js` | enqueued (`defer`) on every public page, as before |
| `assets/js/studio-public.js` | lazily created by `install.js` only for a parsed island |
| `assets/js/renderer.js` | lazily loaded by `studio-public.js` on `mount()` |
| `assets/css/studio.css` | lazily linked by `studio-public.js` when an island exists |

Every lazily created asset URL keeps install.js's own `?ver=` query (plugin
assets are served with `max-age=604800`), so an upgrade is picked up immediately
instead of after the cache window.

Assets are discovered from `assets/` by `pursae plugin pack` and hashed into the
packaged `plugin.json`; `scripts/provenance.py` already hashes everything under
`assets/`, so no build input list needed a change.

`install.js` keeps rc.2's early return: with no install link and no parsed
island it registers nothing and exposes no controller, so the browser's native
install UI is not suppressed. Otherwise it keeps exactly one
`beforeinstallprompt` listener and exposes `window.PursaeWebApp` (`state()`, `prompt()`, `onChange()`, `manualSteps()`,
`installed()`, `standalone()`). States: `unknown | available | prompting |
accepted | dismissed | installed-event | standalone | unsupported-manual`. It
never prompts without a user gesture, calls `prompt()` synchronously in the
click path, drops the event before prompting (no reuse) and ignores repeated
clicks while prompting. A missing event never means "installed".

Platform instructions are a data table keyed by `android_chrome`,
`samsung_internet`, `desktop_chrome`, `edge`, `ios_safari`, `mac_safari`,
`firefox`, `other`; capability detection (event/standalone) decides behaviour
and the UA only refines wording. No string claims Safari can be triggered
programmatically.

`renderer.js` builds DOM with `createElement`/`textContent` only (no
`innerHTML`, no `eval`, no `blob:`), sets validated colours as individual CSS
custom properties, and implements the `minimal` template plus the manual-steps
block. `studio-public.js` builds the dialog only from `mount()` and only when
`design.enabled`; nothing is shown on load.

## Tests

* Go: `internal/studio` decode/normalize/validate tables (bad colours, enums,
  ranges, counts, URL/size/ratio/quality, Turkish rune limits, XSS text, QR
  order/contrast, control/bidi characters), publish deep copy, whole-option
  budget, contrast maths, plus main-package golden byte-identity, JSON escaping,
  ordered/injected-failure publish, stale studio revision and the end-to-end
  admin publish.
* Node: controller state machine and lazy loader with a fake window
  (`tests/studio-controller.test.mjs`), renderer with a tiny hostile DOM shim
  (`tests/studio-renderer.test.mjs`), studio-public loader
  (`tests/studio-public.test.mjs`). No new dependencies.
