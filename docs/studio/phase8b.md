# Web App Studio — Phase 8b (fixes, integrated scenarios, upgrade/rollback, signed candidate)

Status: implemented on `feat/web-app-studio` on top of Phases 0–8a; version
`0.1.0-rc.3`; signed candidate `dist/pursae-web-app-0.1.0-rc.3.zip` with the same
disposable test key as rc.2 (not tagged, not pushed, not submitted to a hub).
Nothing in `ARCHITECTURE.md` §10 changed: no new permission, no new route, no
network access, and the all-off public output stays byte-identical to rc.2
(`tests/fixtures/studio/golden-rc2.json`).

## 1. Fixes

### F1 — the screenshot display limit is eight, in total

web.dev's richer-install guide states "Only eight screenshots will be shown. If
more are added, the user agent simply ignores them" (fetched 2026-12-04) — one
limit for the **whole manifest**, not five per form factor. The designer warning
was "up to 5 screenshots per form factor".

* `admin_screenshot.go` now has `shotDisplayLimit = 8` and the payload field
  `display_total`; the warning is the sentence web.dev supports (eight, total,
  extras ignored) plus the plugin's own storage limits.
* `assets/js/screenshot-layout.js` mirrors it (`LIMITS.displayTotal = 8`) and
  `studio-screenshot-designer.js` counts **all** accepted screenshots plus the
  new one, not the current group.
* The existing hard limits are unchanged and do not contradict web.dev:
  `config.MobileLimit = 5` and `config.DesktopLimit = 8` bound one ordered group
  for validation/storage, so a site may store up to 13 images while the browser
  shows at most 8. The transport cap `MaxShotItems = 16` is unchanged.
* Tests: `admin_screenshot_test.go` asserts `display_total == 8`, the 5/8 group
  bounds and that the warning says "eight … total" and no longer says "five";
  `tests/screenshot-layout.test.mjs` covers the boundary (8 ok, 9 and 13 warn).
* Docs corrected: `docs/studio/phase3.md`, `docs/guides/screenshot-designer.md`,
  `docs/COMPATIBILITY.md`, `docs/RESEARCH.md` (both the original assumption and
  the correction are recorded).

### F2 — the landing/QR stylesheet travels with the markup

`public_assets.go` (new) embeds the packaged `plugin.json` (the version lives in
exactly one place) and builds the same asset URL Pursae serves:
`/wp-content/plugins/pursae-web-app/assets/css/<file>?ver=<version>`. The landing
shortcode/block/widget emits that `<link rel="stylesheet" … data-pwa-landing-css>`
immediately before its markup, and the QR shortcode emits `qr.css` the same way,
once per page (the guard is reset by the `wp_head` filter, which the host runs
once per front-end page before any content). `install.js` keeps its lazy insertion
only as a no-duplicate fallback: it already looks for the same marker attribute.
The landing page's own QR slot is styled by `landing.css` (`.pwa-landing__qr`), so
`qr.css` is requested only where the QR shortcode is.

`docs/studio/perf/README.md` records the measurement. Summary (cold context,
`probe-cls.py`, N=12; the script gained an optional path argument, default `/`):

| Page | Before (lazy) | After (server-emitted) |
| --- | --- | --- |
| `/app/` (landing + QR slot) | 0 / 0.2405 | **0 / 0** |
| `/` all-on **without** the install shortcode | — | **0 / 0** |
| `/` all-on (install + landing + QR + banner) | 0.176 / 0.185 | 0.016 / 0.016 |

The remaining 0.016 on that one page is rc.2's install button being unhidden after
first paint (45 px above the landing block); removing the install shortcode from
the same page measures 0. `button()` is pinned byte-for-byte by the rc.2 golden
fixture and `install.css` at rc.2's 985 B, so this is recorded as a known
limitation rather than "fixed" — see `docs/release/known-limitations.md` item 11.

Tests: `public_assets_test.go` (URL matches the served URL and the embedded
version, tag precedes the markup, once per page, guard reset via `head`, no tag
when a module is off/invalid, landing QR slot does not request `qr.css`), plus
updated `landing_test.go`/`qr_test.go` expectations (the block and shortcode share
one tag per page) and `golden_test.go` still passes unchanged.

### F3 — per-permission justification in `docs/security.md`

The rc.2 table (`git show 45fdead:docs/SECURITY.md`) is back as a section, kept in
substance and updated only where rc.3 adds a surface, followed by the rc.2 control
notes and the existing Studio threat model.

### F4 — preview typography

`#pwa-admin-screen h2` (id + element) beat the renderer's own `.pwa-studio-title`
and `.pwa-landing h2` rules, so the admin scale leaked into previews (measured
before the fix: the promotion preview title rendered at 23.2 px instead of 0.95 rem,
and the landing preview headline at 23.2 px instead of the public 2.5 rem). The
admin heading/paragraph scale now excludes `[data-pwa-public-preview]` subtrees,
and the three public-rendered preview containers carry that attribute
(`admin_designer.go`, `admin_landing.go`, `admin_promotion.go`). After the fix the
same probes read 15.2 px (promotion, = 0.95 rem), 20 px (designer, = 1.25 rem) and
the public clamp for the landing headline.

### F5 — compact dashboard module rows

Each module is one row: name, status chip, one-line summary, actions
(`admin_ui.go`), with a two-line reflow below 782 px. Content and actions are
unchanged (install design, screenshots + gallery, landing page, QR, promotion, live
verification). Measured row height: 49 px at 1440 px (was a stacked card), 113 px
at 390 px where the row becomes three short lines; no clipping, no horizontal
overflow (`tests/studio-visual-browser.mjs` still passes).

## 2. Integrated scenarios (spec §47)

`tests/release/studio_scenarios.mjs` + `tests/release/studio-scenarios.sh`: one
fresh disposable fixture per scenario, one evidence log per scenario.

| Scenario | What it proves | Checks |
| --- | --- | --- |
| A | clean install → identity/icons (one source → 3 icon sizes) → designer screenshot uploaded and added to the draft → install design, landing page (created by the button and published), QR, banner → one Publish → public manifest, designed dialog, landing page, QR decoded by `zbarimg` to the landing URL, banner rules | 17 |
| B | rc.2 site published with a differing draft → plain `plugin install` of rc.3 (no `--force`, recorded) → core option, identity, manifest, icons/screenshots/shortcuts, draft unchanged; Studio option still absent; public HTML byte-identical after a named normalisation | compare: 0 differences |
| C | publish A everywhere, draft B everywhere (design, landing, QR, banner, screenshot designs) → anonymous visitors (cache on and cold) still get A in the island, landing HTML, QR SVG and manifest → after Publish B everywhere | 5 |
| D | designer media upload answered 500 and with a truncated 201 → visible failure, manifest and both options unchanged; the failed second (Studio) write at publish is covered by `TestPublishOrderWritesCoreBeforeStudio`, which the scenario runs | 5 |
| E | Pursae Cache on, page warmed while unpublished, publish with the automatic purge route blocked → cached page still served without a manifest link while the manifest endpoint is fresh → the live check reports the stale page → after the purge it reports a fresh, matching site (host cache only; no CDN claim) | 6 |
| F | synthetic `beforeinstallprompt` → the install click calls the native prompt exactly once; no event → manual instructions and no `prompt()`; Firefox not run (not cached locally, not downloaded) | 3 |
| G | disable design, landing, QR and promotion independently → core manifest, identity, icons and install button keep working; a screenshot-design change leaves the public manifest and island byte-identical | 6 |
| H | corrupt Studio option (invalid JSON, `studio_schema: 99`, 70 KB) via `pursae option update` → public site serves the core app with Studio off and no errors, admin reports it and does not overwrite the raw value; a server restart mid-session changes nothing; an explicit reset returns to a readable default | 9 |

Scenario B needs two signed packages and is skipped (with a clear message) in an
unsigned dry run.

## 3. Stress (§49)

`tests/release/studio_stress.mjs`, evidence `stress-studio.log` +
`stress-studio.json`: 50 draft saves, 20 publish cycles, 20 screenshot exports, 10
template changes, 50 QR regenerations, 200 landing visits, 100 banner
show/dismiss cycles. JS heap, DOM node count and document/window event listeners
are measured through CDP (`Performance.getMetrics`, `DOM.getDocument`,
`DOMDebugger.getEventListeners`) after `HeapProfiler.collectGarbage`, before and
after:

| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| JS heap used | 2,939,776 B | 3,149,708 B | **+209,932 B** (bounded) |
| DOM nodes | 494 | 495 | +1 |
| document / window listeners | 39 / 18 | 39 / 18 | 0 / 0 |
| Media Library items | 4 | 4 | 0 (the run uploads nothing) |

No duplicate public UI, no console errors, and the published manifest stayed the
last intended one throughout.

## 4. Upgrade and rollback

Measured with real signed packages:
`docs/release/rc3/evidence/scenario-B.log` (rc.2 → rc.3) and
`upgrade-rollback-studio.log` (rc.3 → rc.2 → rc.3). Findings, including the raw
shortcode rendering of rc.3 shortcodes on rc.2 and the mitigation, are recorded in
`docs/release/upgrade-and-rollback.md` and `docs/release/known-limitations.md`
item 4.

## 5. Candidate

`make lint`, `make test`, `make package` (signed with the rc.2 test key),
`make verify`, `make verify-package-reproducibility` (two independent builds,
byte-identical wasm and ZIP). Hashes are in the final report and in
`docs/release/rc3/provenance.json`.

## 6. Not done / limitations

* The all-on `/` CLS maximum stays at 0.016 because of rc.2's install button (see
  F2 above); the landing/QR shift itself is gone.
* Firefox is not installed locally, so scenario F's Firefox half is skipped rather
  than downloaded.
* Scenario D's "failed second write" cannot be produced from the browser; the Go
  test that injects the failure is run by the scenario and cited.
* The scenarios drive the real admin UI for every Studio module, but the core
  identity/icons step uses the admin forms only through the same selectors the
  rc.2 harnesses use; no new core behaviour is claimed.
