# Web App Studio — Phase 2 (Installation Designer, spec module 1)

Status: implemented on `feat/web-app-studio`; not signed, not released. Binding
decisions from `ARCHITECTURE.md` §10 are unchanged, and the module stays inside
the permission set of rc.2 (no new permission, no new enqueue on public pages).

The designer is a **custom install interface that complements the browser's own
install mechanism**. It is never shown automatically, never replaces or imitates
the browser-owned dialog, and its primary action is visibly labelled
"Install via your browser". With `design.enabled` off, the public site behaves
exactly like rc.2 (golden test + browser check).

## Templates

`assets/js/renderer.js` is the single implementation used by the public UI and
the admin preview. `template` selects one of five templates; `auto` resolves by
width (`studio.AutoBreakpoint = 768`, mirrored in the renderer).

| Template | Element | Role | Content |
| --- | --- | --- | --- |
| `minimal` | `<dialog>` | dialog + `aria-modal`, focus trap | icon, name, origin, description, one screenshot, ≤4 benefits, install, dismiss |
| `appstore` | `<dialog>` | dialog + `aria-modal`, focus trap | identity row beside the action row on wide screens; on narrow screens identity → action row → caption → description → carousel → benefits; scroll-snap carousel with lazy images and prev/next buttons |
| `sheet` | `<section>` | region with an accessible name | drag-handle look (decorative only), identity, description, gallery, primary action, dismiss, `env(safe-area-inset-*)` padding |
| `dialog` | `<dialog>` | dialog + `aria-modal`, focus trap | responsive modal, wide screenshots, benefits, visible close |
| `banner` | `<section>` | region with an accessible name | compact single row: 40px icon, name, caption line, one-line message, install, × dismiss |
| `auto` | resolved | — | `mobile_template` below 768px, `desktop_template` from 768px on; defaults `sheet` / `dialog` |

Shared behaviour, all template-independent:

* The interface is built with `createElement`/`textContent`/`setAttribute` only
  (no `innerHTML`, no `eval`, no `blob:`); colours and the radius are set one
  CSS custom property at a time from validated values.
* One action row: the install and dismiss controls sit in a single flex row with
  one height (`align-items: stretch` plus vertically centred labels), and the
  "Install via your browser" caption is its own full-width line **below** the
  row, following the content alignment. The caption can therefore never push one
  button out of alignment; the compact banner keeps it as the small line under
  the name instead.
* Content alignment defaults to `start` (`studio.DefaultDesign` and the renderer
  fallback), so a freshly published card is a calm left-aligned block; `center`
  and `end` are opt-in. With `center`, the identity row, the description, the
  gallery and the benefits block are centred as a block while the bullet items
  keep their own left reading edge; the banner always keeps start alignment.
* One spacing scale (8/12/16/24 px) is used for every template.
* Initial focus goes to the primary action. Modal templates trap Tab and restore
  focus to the trigger on Escape/close; sheet and banner are non-modal regions,
  close on Escape and restore focus the same way.
* Visible focus rings, ≥44px targets, `prefers-reduced-motion` disables every
  transition/animation, rem-based layout wraps instead of clipping (verified at
  200% text size), and the manual-instruction block is hidden until needed.
* A modal template always keeps its close control: `studio.Normalize` repairs a
  stored `show_close: false` for `minimal`/`appstore`/`dialog` (and for every
  template `auto` can reach), and the admin checkbox is disabled with an inline
  explanation for those choices.

## Install action

`studio-public.js` owns the only install click handler of the designed UI:

| `PursaeWebApp.state()` | Behaviour |
| --- | --- |
| `available` | `prompt()` is called **synchronously inside the click handler** (the controller drops the event before calling, so it can never be reused); a second click is ignored while prompting |
| `accepted` | the same interface shows the short "installed" confirmation, hides the install/via label and stops promoting |
| `dismissed` | the interface stays open; no automatic re-prompt |
| `unknown`/`unsupported-manual`/`dismissed`/`firefox`… | the manual steps for the detected browser appear **inside the same interface** (no second dialog is stacked) |
| `standalone` | nothing is rendered at all (`openInstallUI` returns `null`) |
| `installed-event` | only the confirmation is rendered |

`window.PursaeStudio.openInstallUI(template | {template, trigger, width})` is the
exported entry point (`assets/js/install.js` uses it for the existing install
link/shortcode/block; the Phase 6 Smart Banner will reuse it). The manual steps
and localized strings travel in the published JSON island, so no new request and
no duplicate content store is introduced.

## Public entry

`install.js` keeps a single `beforeinstallprompt` listener and the
no-auto-prompt rule. Its early return is narrowed to *consumers*: rc.3 intercepts
the event only when an install link is on the page (rc.2's shortcode/block and the
landing CTA) or the published promotion banner is enabled; a page that merely
carries the island (design module published, promotion off, no install control)
keeps the browser's own install UI exactly like rc.2, because nothing there could
consume a deferred event. It inserts `studio-public.js` only for a parsed island
with such a consumer (as in phase 1) and, when the published design is enabled,
routes the existing `a.pwa-install` click to `openInstallUI` instead of the plain
help dialog. If the Studio module or the renderer does not load — including a
request that never answers, which is bounded at 2.5 s — it falls back to rc.2's
help dialog; if even the help asset never answers, one honest line replaces the
control so it is never inert.

## Admin designer

New tab **Install experience** (index 6) on the plugin's own admin page; the six
rc.2 tabs keep their numbers and behaviour.

* Assets: `assets/js/studio-designer.js` + `assets/css/designer.css` are inserted
  by `admin.js` only when `#pwa-design-designer` exists, i.e. only on the plugin
  page and only for that tab. `renderer.js` and `studio.css` are then inserted
  from the designer script. No new global enqueue, so rc.2's five admin assets on
  every admin screen are unchanged (verified in the browser harness).
* Left: enable toggle, template picker (native radios with CSS-drawn thumbnails,
  keyboard operable), theme/alignment, narrow/wide template preference, five
  colours (native picker + hex), button label, radius, content toggles (close
  disabled + explained for modal templates), up to four benefits with
  add/remove/reorder buttons, and **Reset to template defaults**.
* Right: a live preview rendered by the same `renderer.js` from the saved draft
  app data, with 390/768/1280 px width buttons and a light/dark preview toggle.
  It updates on input without a request. The three surfaces are labelled
  explicitly: "Custom install interface (this preview)", "Simulated browser
  prompt" (a deliberately neutral dashed placeholder — it does not reproduce any
  browser's chrome) and "Actual browser dialog (cannot be previewed; controlled
  by the browser)".
* Inline contrast feedback uses the EN/TR messages shipped from
  `internal/studio` (embedded in a data attribute). Errors block the save on the
  server and are rendered next to the field; the accent warning is non-blocking.
* Saving posts the existing nonce form (`pwa_action=save`, `pwa_step=6`) with
  `pwa_studio_revision`; the Publish tab publishes the core state and the Studio
  live copy in one ordered action (`publish.go`). The publish button is offered
  for a Studio-only pending draft too, and the tab says so.

## Server

`admin.go` handles the designer save: parse form fields → `studio.Normalize` →
`studio.Validate` → `UpdateOption(studio.OptionKey, …)` only. It never writes the
core state, trusts no client-side value, keeps the submitted (invalid) values on
screen for correction, and rejects a stale `pwa_studio_revision` without writing.
`status`/HTTP nonce/revision behaviour is the same as the other tabs.

## Asset budget

| Asset | raw | gzip | when |
| --- | --- | --- | --- |
| `assets/js/install.js` | 10,767 B (rc.2: 9,077 B, **+1,690 B**) | 3,847 B (rc.2: 3,338 B, +509 B) | every public page |
| `assets/js/studio-public.js` | 12,249 B | 3,781 B | only for a parsed island |
| `assets/js/renderer.js` | 17,584 B | 5,056 B | lazily, only when a UI opens |
| `assets/css/studio.css` | 10,372 B | 2,829 B | lazily with `studio-public.js` |
| `assets/js/studio-designer.js` | 13,988 B | 4,826 B | admin, designer tab only |
| `assets/css/designer.css` | 8,469 B | 2,338 B | admin, designer tab only |

No public page loads the designer assets, and no page loads the renderer or
`studio.css` unless a designed interface is opened.

## Tests

* Go (`admin_designer_test.go`, `internal/studio/studio_test.go`): designer tab
  markup and embedded preview payload, draft save (write path, Studio-only, core
  untouched), invalid values per field (colour, CSS-injection colour, enums,
  tampered enum, radius, five benefits, long label, both contrast pairs), XSS
  payloads stored as text and JSON-escaped, modal close repair, stale Studio
  revision, publish tab offering a Studio-only publish, island excludes draft
  values and non-public sections, module off ⇒ rc.2 output unchanged, tab
  navigation writes nothing, no-JavaScript save, auto resolution, close repair in
  `Normalize`, message catalogue.
* Node (`tests/studio-renderer.test.mjs`, `tests/studio-public.test.mjs`): every
  template renders with the expected role/modal flag/install/close/via/manual
  nodes, modal close repair, benefits escaping and the four-item cap, safe image
  URLs and lazy images, carousel buttons + accessible names, auto resolution
  incl. fallbacks, invalid design values dropped, manual-step fallback, no
  `innerHTML`/`eval`/`blob:` in the source, CSS accessibility markers, and the
  `openInstallUI` lifecycle (disabled/standalone/no-stack/focus/close).
* Browser (`tests/studio-designer-browser.mjs`, disposable fixture): 47 checks —
  designer assets absent from `/wp-admin/`, all six choices render, close toggle,
  colour edits update the preview without saving, reload shows the saved value,
  widths + automatic resolution + dark/light, no overflow at 320px, reset to
  template defaults, benefit reorder/remove buttons, live contrast
  feedback, server rejection of low contrast with an inline field message, draft
  save, rc.2 public behaviour before publish, one publish writes both stores, the
  published island contains only public fields, the dialog opens only from the
  install link, Tab trap/Escape/focus restoration, synchronous `prompt()` exactly
  once, dismissal, double click ignored, manual steps in the same interface,
  standalone renders nothing, axe-core (0 violations, 0 serious/critical) on the
  admin designer, the public dialog, every template at 390px and the dark
  variants, 200% text scaling, measured geometry for every capture (both action
  controls on one row at one height, the caption below that row, the compact
  banner 64–92px tall with a ≥44px × dismiss), centre alignment in the designer
  preview (identity row and benefits block centred, list items left-aligned),
  Turkish islands after switching the site language, and screenshots of every
  template at 390/768/1280px plus dark, Turkish and designer captures.

Evidence: `docs/studio/evidence/phase2/` (`studio-designer-browser.log` +
`.result.json` from `scripts/run-evidence.sh`, `live-prerequisite.log`, and
`screens/`). Reproduce with:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe.min.js \
bash tests/studio/run-phase2.sh
```

The script builds `plugin.wasm` from the working tree, packs it **unsigned**
(`pursae plugin pack` without `-key`), starts `tests/release/fixture.sh` with
`PURSAE_DEV_UNSIGNED=1` (host switches `plugin_allow_unsigned` +
`PURSAE_ALLOW_UNSIGNED_PLUGINS` for that disposable instance only), publishes with
`tests/live.py`, flushes the cache and records the browser run. Nothing is signed,
`dist/`/`release/` and the signing key are never touched.

## Limitations

* The browser-owned dialog cannot be previewed or reproduced; the designer shows
  a neutral placeholder instead of imitating it.
* `tests/live.py` publishes a single screenshot per group, so the browser run
  cannot exercise the carousel with more than one image; the Node unit test
  covers the multi-image carousel and its buttons.
* Physical devices (iOS Safari sheet/keyboard, Android Chrome install flow) are
  still out of scope, as in rc.2. The fixture runs loopback HTTP on Chromium with
  `csp_mode=enforce`.
* The plugin still cannot purge the page cache; both the harness and the browser
  test purge through the administrator's own session (core REST), per §10.1.
* Version stays `0.1.0-rc.2` in `plugin.json`; the candidate bump to `0.1.0-rc.3`
  (§10.9) belongs to the release step, not to this feature change.
