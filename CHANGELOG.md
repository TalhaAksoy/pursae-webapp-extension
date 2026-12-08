# Changelog

## Unreleased

### RC.5 — product experience overhaul (S1–S5, §18 E–H)

- **Five destinations instead of eleven grouped sections.** Overview · App ·
  Screenshots · Installation · Share & Promote, one global action bar
  (`Save draft` / `Publish changes` with a review sheet), a three-stage first-run
  flow, and one shared **Site Preview** that renders the draft component into your
  real page in memory (never stored, never served). Every historical
  `?step=`/`?tab=`/`?section=` value still lands on the destination that owns it.
  See `docs/studio/rc5-ux-blueprint.md`, `docs/studio/rc5-harness-map.md` and the
  rewritten `docs/guides/`.
- **Screenshots destination** with a gallery (manifest order, keyboard reorder,
  per-card web.dev problems), **Capture from my website** through the browser's
  own share prompt (Element/Region/plain-tab ladder, credentialless visitor view,
  area selection) and a focused design editor whose one primary is **Use in my
  app** (export → upload → add, with a retry that resumes). Capture delivers CSS
  pixels only; modes 2/3 are unit-tested only (`docs/release/known-limitations.md`).
- **QR code:** the published code is one line of status; a second download group
  appears only when the published pattern differs from the draft (one compact
  menu). A third destination, **Another page on my site**, adds
  `qr.target = "page"` and `qr.page_path`; the server refuses to encode an invalid
  path and the browser verifies the address (200, no redirect) before that form
  may publish. rc.4 rollback behaviour is pinned by a frozen compatibility test.
- **Install banner:** every **Try it** button now leaves a visible result inside
  the framed page — Details/Install show the real designed install window over the
  page (labelled as a simulation), Dismiss shows a note, Manual steps expands the
  banner's own block. A click inside the frame can never open a real prompt from
  the admin.
- **Share & Promote** shows the three-row summary only on its landing view; a
  feature screen starts with the sub-switch and everything sits in the same card
  padding as the other destinations. The deep-link focus no longer paints a blue
  outline around a whole section.
- **Screenshot editor add-to-draft:** the target group is a visible control and a
  refused add is reported in the visible status line (the refusal used to be
  rendered outside the focused workspace, so the button looked dead).
- **Concurrent editing (§18 E).** Stale-revision refusal stays, and a write-time
  re-read now refuses a save whose revisions changed while the request was
  running. This narrows the lost-update window; it is **not** compare-and-swap
  (`docs/security.md`). `concurrency_test.go` covers two tabs, two
  administrators, simultaneous requests, core+Studio saves, publication during a
  media upload/screenshot export, and unpublish during a save.
- **Browser installation (§18 F).** Manual guidance is capability-first (installed
  state, native share sheet) before the user agent, with wording for iOS Safari,
  Android Chrome, Samsung Internet, Firefox, Edge and in-app browsers; tests cover
  user activation, a consumed prompt, several entry points, honest
  already-installed detection and the custom dialog not blocking the native path.
- **Maintainability (§18 G).** Dead code from the redesign removed: the phase-6
  per-stage promotion preview (and its duplicate payload attribute and extra
  `renderer.js` request), the unused Share summary, and the CSS of the replaced
  rc.4 layouts. `landing.css` shrank by ~1.3 KB accordingly.
- **Documentation and CI (§18 H).** User guides rewritten for the new UI; a new
  documentation link checker (`tests/link-check.test.mjs`); the capture/preview
  security review, the capture ladder per browser and the keyboard alternatives
  documented; `.github/workflows/ci.yml` pins action SHAs and runs the Go/Node
  suites, a wasm build, a package signed with a **disposable in-job key**,
  `plugin verify` and the reproducibility check; `scripts/run-studio-evidence.sh`
  now runs every RC.5 harness plus the regression audit on both Pursae versions.

- **Publication consistency (RC.5 §18 A/B).** A publish is two `UpdateOption` writes and the SDK has no multi-option transaction, so the Studio option now records the core publication it was published with (`core_rev`, a sha256 of the canonical core `Live` value; the core state itself is unchanged and rc.2/rc.4 compatibility tests keep passing). Every public Studio surface — the head island, the inline promotion slot, the landing page, the QR code and their stylesheets — renders only when the core publication exists, still validates and matches the binding; otherwise it renders exactly as if the module were off. So a publish whose second write failed, and an unpublish whose Studio clear failed, can no longer serve Studio content. A missing binding (rc.4 upgrade, or an rc.4 rewrite on rollback) is accepted while a valid core publication exists. The admin reports an incomplete publication and offers an idempotent **Retry Studio publication** action that never touches the core state (with the core withdrawn it clears the leftover Studio copy); a plain re-publish heals it too, and every publish with a live Studio copy rewrites it from the current draft so stale data cannot reappear.
- **The QR artifact is regenerated by every publish (RC.5 §18 D).** A core-only publish, or a publish whose form did not change, used to leave a code that still encoded the old site address; an unchanged form is now a real no-op only while the artifact matches what the current settings produce.
- **The landing destination of a QR code is verified in the administrator's browser (RC.5 §18 D).** The plugin holds no `posts:read`, so the server can only check that the stored path is a valid same-site path (and still falls back to the site home when the landing module is off or invalid). The Publish tab's live check now follows the encoded address, requires a normal 200 answer, requires the final address after redirects to equal the expected one, and requires the landing component marker; each failure names the exact state and blocks that tab's publish control until it passes. The QR tab states the exact address and where it can be verified. The block is a UI guard, not server enforcement (`docs/security.md`).
- **Manifest duplicate suppression uses an HTML tokenizer (RC.5 §18 C).** `linkedManifest` no longer does a substring search: attribute order, quoting, whitespace, case, multi-token `rel` values, comments, script/style text and other plugins' links are handled by a small, table-tested scanner (`headscan.go`), so the plugin neither adds a competing manifest link nor omits its own. No new dependency (`golang.org/x/net/html` is not used). A manifest added by a later `wp_head` hook cannot be seen here and is reported by the admin live check instead (documented).

- **License: Apache License 2.0 with an attribution `NOTICE`.** `LICENSE` and `NOTICE` are in the repository root. The package now carries both, reproduced verbatim at the end of `readme.md`: a Pursae package accepts only `plugin.json`, `plugin.wasm`, `readme.md`, `icon.svg`, `signature` and web-asset types under `assets/`, so a separate `LICENSE`/`NOTICE` file would be rejected. `tests/license.test.mjs` fails if the copies drift from the repository files. Note that Pursae's signature covers `plugin.json` and `plugin.wasm` (and the assets via their manifest hashes), not `readme.md`.

## 0.1.0-rc.4 — post-tag audit fixes

rc.3 was tagged and then re-audited (`pursae-build-scratch/audit-rc3/designer.md`, plus the rc.2 TLS matrix re-run). This candidate fixes every finding; rc.3's tag, records and packages are untouched. Behaviour and public output with all modules off are otherwise rc.3's.

- **Screenshot Designer: a shared `ImageBitmap` was closed while still cached.** `urlCache` and `sourceCache` could hold the same entry (a second pick of the same Media Library image, a duplicated design, a batch item sharing a source). `releaseSource()` closed the bitmap unconditionally, so the cache — and every other design mapped to it — pointed at a detached bitmap. Re-picking that image then failed with a false "could not be decoded" message, and the next edit threw `InvalidStateError: The image source is detached`, freezing the canvas. Cache entries are now reference-counted and the bitmap is closed only when no design and neither cache references it; an entry whose bitmap is already detached is dropped and re-decoded instead of being painted. Real-browser tests cover pick A → pick B → pick A and duplicate → delete-original (canvas keeps repainting, no page error).
- **The browser's own install UI is no longer suppressed where no consumer can appear.** `install.js` called `preventDefault()` on `beforeinstallprompt` whenever `promotion.enabled` was true, even when the promotion could never render for that page/visitor (hard-excluded, excluded or non-included path, device mismatch, `never`, cooldown, impression/view/visit limit, inline placement without a slot). Those visitors lost Chromium's mini-infobar and got nothing. The pure promotion rule engine now lives once in `install.js` (`window.PursaePromotionRules`) and is consumed by `promotion.js`, so the pre-check and the banner use the same decision function; `preventDefault()` happens only when an install link or a promotion that will actually show (including after its delay) exists. Unit tests pin every ineligibility reason, and a real-browser test fires the synthetic event on each.
- **The floating promotion is no longer a dead button with the design module off.** Clicking the floating FAB opened the manual block, but the floating surface had none. It now uses the live native `prompt()` inside the click when it can, and otherwise expands a real panel with the install action, the manual steps and a status line. Covered with the design module off and on.
- **The manual-help fallback keeps the install control.** A failed *or merely slow* (2.5 s bound) `install-help.js` used to replace the only install link with a static line, so a late asset could never be used and there was nothing to click. The trigger now stays, a `role="status"` line appears next to it, a late asset opens on the next click, a failed request is retried by the next click, and the bounded wait's timer is cancelled when the asset answers first.
- **A valid JPEG whose frame header sits beyond 64 KiB is accepted.** The header is scanned from a growing buffer (64 KiB → 256 KiB → 1 MiB, still before any decode; the 25 MiB / 40 MP limits are unchanged). A file whose header really cannot be read now gets an honest "header could not be read within the first 1 MiB" message instead of "choose a PNG or JPEG". Verified with an 82 KB APP1/APP2 JPEG that Chromium decodes as 400×200.
- **Retry after a failed "Add all to draft screenshots" completes the add.** The retry remembered only the ids, not that the intent was an add, so it re-exported and reported success while adding nothing. The mode and the items that already uploaded are remembered, and the retry submits the whole ordered, all-or-nothing list (no re-upload of the items that already succeeded); starting a new batch clears the remembered intent so a later unrelated failure can never replay an older add.
- **Crafted admin screenshot claims are documented.** The server still cannot decode the uploaded bytes; a `manage_options` administrator can already upload arbitrary files, so a published manifest entry can name a non-image or claim sizes the file does not have. This is now stated precisely in `docs/security.md` and `docs/release/known-limitations.md`; the admin UI continues to store the read-back dimensions and MIME of what it exported. No code change.
- **Test harness: the TLS matrix saves the current step before navigating.** The Phase 7 change made `goTab` use a GET deep link (`?step=`), which does not submit the form, so the step-1 name edit in the cache-recovery case was discarded and the Publish button never appeared. The harness now submits the form with `pwa_tab` exactly like the real section/group controls (a harness-only change; the product was already correct).
- **Footprint.** The shared rule engine is a separate `promotion-rules.js` requested only when a published promotion is enabled, so an all-off site still loads exactly `install.js` + `install.css`. The all-off `install.js` grows from 11,371 B raw / 3,964 B gzip served (rc.3) to **15,585 B / 5,192 B** (+1,228 B) — the consumer pre-check and the non-destructive help fallback; it is **+3,384 B** over rc.2's 4,457 B / 1,808 B. `promotion.js` shrank from 26,083 B / 8,135 B to 18,319 B / 5,952 B; the promotion page additionally requests `promotion-rules.js` (13,616 B / 4,581 B). Measured values and raw files are in `docs/studio/perf/README.md` and the rc.4 known limitations.
- New real-browser regression run (`tests/release/regression-audit-rc3.mjs`, `tests/release/regression-rc4.sh`) replays the auditor's designer and promotion repros against the shipped package; `tests/install.test.mjs`, `tests/studio-controller.test.mjs`, `tests/studio-promotion-dom.test.mjs`, `tests/studio-renderer.test.mjs` carry the unit-level fail-before/pass-after cases.

## 0.1.0-rc.3 — Web App Studio

Web App Studio adds five **opt-in** modules to the published web app. All five default to off, and with every module off the public output stays byte-identical to rc.2 (`golden_test.go`) and the public asset set is still exactly `install.js` + `install.css`. The Studio itself modifies no host data outside the plugin's own options, adds no permission, no hook and no REST route, and adds no Go module dependency beyond the vendored QR encoder.

- **Installation Designer** (module 1): one shared renderer for the public install interface and the admin live preview, with five templates (`minimal`, `appstore`, `sheet`, `dialog`, `banner`) plus `auto` (mobile/desktop pair), validated colours/radius/alignment, contrast checking, editable copy and opt-in benefits and screenshots. It complements the browser's own install mechanism instead of imitating it: it never opens automatically, the primary button reads "Install app" (or the administrator's custom `button_label`) and a visible "Install via your browser" caption sits below the button row, and the interface is only reached from the site's existing install link/shortcode/block.
- **Screenshot Designer** (module 2): compose phone and desktop marketing screenshots on a canvas from Media Library images with five templates, per-image offsets, padding, font size and JPEG quality, live geometry, and saving the export back to the Media Library through the administrator's own REST session.
- **App Landing Page** (module 3): an app landing page rendered by one server-side renderer from the `[pursae_web_app_landing]` shortcode, the editor block and the builder widget, with three templates, benefits, FAQ, published screenshots and the published QR slot. Its stylesheet is requested only when the landing markup is on the page.
- **QR Code Generator** (module 4): the vendored `rsc.io/qr` v0.2.0 encoder (BSD-3-Clause, provenance in `internal/qr/NOTICE`) generates a deterministic inline SVG in Go at publish time. Levels L–H (M default; a logo forces H and reserves ≤ 20 %), quiet zone ≥ 4 modules, contrast ≥ 4.5:1, a dashboard warning when the site address changed, and SVG/PNG export in the administrator's browser.
- **Smart Install Banner** (module 5): an opt-in, rule-based invitation in five placements (top, bottom, floating, inline shortcode/block/widget slot, sheet) that reuses the installation interface, displays the same honest "via your browser" label, never opens the browser prompt by itself, and supports non-blocking suppression per page, session or a cooldown.
- **Post-publish cache purge**: after a successful publish the plugin asks the core `POST /wp-json/pursae/v1/cache/purge` endpoint through the administrator's own session and reports whether the purge worked; when it cannot, the existing manual Pursae Cache → Toolbox → Purge All instructions stay. There is still no plugin-controlled page cache and no new permission.
- **Unified navigation and dashboard**: the eleven Studio sections are grouped into Build · Promote · Manage with one secondary segmented navigation, and every historical `?step=`/`?tab=` deep link still resolves. A new Manage › Dashboard shows the published identity/state, install-readiness, one status row per module (with the durable QR warnings), the last live-check result of this browser, module actions and a dismissible optional-enhancements checklist that never blocks publishing.
- Compacted the install promotion into one row (≤ 88 px at 390 px, ≤ 72 px at 1280 px) with an icon, a one-line message, the honest "via your browser" label, Install, a text Details button, a small persistent "Don't show again" link and a 44 px `×`. The `×` performs the new `promotion.dismiss_action` (page | session | cooldown, default cooldown). Public touch targets are ≥ 44 px.
- Consistency pass across all sections: shared picker cards (the promotion picker was unstyled without the designer stylesheet), one action bar (the promotion tab had two), fixed landing template-card wrapping, empty states (including the landing FAQ), and `Advanced` disclosures for quiet zone/error correction/export size, promotion timing and paths, and screenshot offsets/font size/padding/JPEG quality.
- Localization audit: the remaining English placement labels are translated; new admin/public strings exist in EN and TR; long Turkish strings are captured at 390 px without clipping; new CSS uses logical properties and an RTL smoke capture covers the banner and dialog.
- Accessibility: promotion previews are inert (axe `aria-hidden-focus` fixed), the Details control keeps contrast on dark designs, save/publish notices are announced through a polite live region, and the compact row keeps 44 px targets.
- **Phase 8b fixes.** The screenshot display warning now states web.dev's actual rule — "Only eight screenshots will be shown", a total across the manifest — instead of five per form factor (the 5 mobile / 8 desktop storage limits are unchanged and explained). The landing page and QR shortcode emit their own stylesheet immediately before the markup, once per page, so the landing block is styled at first paint: cold-cache CLS on the created landing page and on any page without the install shortcode is 0 (the all-on fixture page keeps 0.016 from rc.2's install button, measured and documented). `docs/security.md` carries the rc.2 per-permission justification table again. Admin previews no longer inherit the admin heading scale (the promotion preview title was 23.2 px instead of 0.95 rem). Dashboard modules are compact rows (49 px at 1440 px) with the same content and actions.
- New integrated scenarios A–H (`tests/release/studio_scenarios.mjs`), a Studio stress run with CDP heap/DOM/listener metrics (`tests/release/studio_stress.mjs`), an rc.2 → rc.3 upgrade check (`tests/release/studio-scenario-b.sh`) and a measured rc.3 → rc.2 → rc.3 rollback (`tests/release/studio-rollback.sh`). Findings: a plain install upgrades rc.2 to rc.3 without `--force`; a rollback preserves both options byte for byte and renders rc.3 shortcodes as raw text (mitigation and re-upgrade evidence in `docs/release/upgrade-and-rollback.md`).
- New `tests/studio-visual-browser.mjs` + `tests/studio/run-phase7.sh`: 59 screenshots (all sections at 1440/390, Dashboard + one section per group at seven widths, Turkish, dark, RTL, empty and error states), automated overflow/clip checks and axe on every section. Fixed a duplicate `#pwa-live-check` id that made the first live-check run wipe its own output.

## 0.1.0-rc.2

- Live check: added a second, revalidated (`cache: 'no-cache'`) pass over the same public page and manifest URLs, with no cache-buster query, so a stale browser copy is separated from a stale server-side copy. The result is condensed into one accessible outcome row (normal, browser cache, server cache, inconsistent, no link, undetermined) plus the response cache headers of both passes as text.
- Media Library image URLs that carry Pursae's single file-version query (`?v=`, one parameter with a strict `^[A-Za-z0-9._-]{1,40}$` value, which is wider than the current base-36 format on purpose) are accepted and kept in the manifest; every other query parameter is still rejected. Documented in `docs/release/rc2/media-url-handling.md`.
- The Identity step explains the permanent application-ID lock and the domain-change consequences, with regression tests for identity preservation; documented in `docs/release/rc2/identity-and-migration.md`.
- Reproducible, machine-checked build tooling: `make bootstrap/doctor/build/lint/test/package/verify/verify-reproducibility`, the SDK pinned to Pursae v0.6.6 (`869ab73`), the WASM built with the official CLI command plus `-trimpath -buildvcs=false` (byte-identical across checkout paths), and the rc.1 WASM reproduced byte-for-byte from tag `v0.1.0-rc.1`. Documented in `docs/release/rc2/build-environment.md` and `docs/release/rc2/wasm-provenance.md`.
- Machine-generated release evidence: `make provenance` writes `docs/release/rc2/provenance.json`, `make report-tests` writes `docs/release/rc2/test-results.json` from real command output instead of hand-typed counts. Waivers live only in the tracked `docs/release/rc2/waivers.json`; results that are just a process exit code are counted separately from parsed assertions.
- Build and package guards: `make build`/`package`/`verify-beta` refuse to run unless the SDK checkout is the pinned, clean upstream commit and `go.work` uses it, and `make package` never replaces an existing candidate silently (identical bytes are kept, different bytes need `FORCE=1`, read-only artifacts are refused).
- Media Library URLs: one shared validator (`assets/js/media-url.js`) is used by the picker, the preview and the live check, and is pinned to the Go rule by `tests/fixtures/media-urls.json` (45 vectors, run by both a Go and a Node test). The uploads prefix and the REST base now come from the server, so a subdirectory install (`https://host/sub`) no longer breaks the picker, the preview or the upload. Raw or percent-encoded whitespace and control characters are rejected instead of being silently stripped.
- Publishing an unchanged configuration now reports "Already published; nothing changed." instead of doing nothing visibly.
- Media Library `?v=` URLs are only understood by rc.2 and newer. Rolling back to an older signed build after publishing one leaves the public manifest at `503 web_app_invalid` until the images are re-saved without the version in the older UI; the stored state itself is not damaged. Measured and documented in `docs/release/upgrade-and-rollback.md`.
- The rc.2 package is signed with a **new disposable test key**. The rc.1 alpha private key is lost, so a host that trusted the rc.1 public key must explicitly trust the new rc.2 public key before the rc.2 package can be installed; because the signer changed, Pursae refuses a plain upgrade and the documented deactivate → `plugin install --force` → activate path is needed once. Neither key is a distribution key.

## 0.1.0-rc.1

- Added an anonymous Publish-tab live check for normal public HTML, manifest content, and published image types and dimensions, including stale cache and withdrawal diagnostics.
- Reject stale admin forms instead of silently overwriting newer saved state. This is not distributed compare-and-swap.
- Fixed the accessible name of the Branding icon group and added reproducible release verification checks.

## 0.1.0-alpha.5

- Redesigned all six admin sections, with separate initial setup and editing, simulated live previews, and clear draft/publication states.
- Added single-source icon generation via Pursae Media REST and a compact screenshot gallery with bulk upload, ordering and accessible alternatives.

## 0.1.0-alpha.4

- Stack screenshot slots vertically and allow removing additional slots even when empty.
- Open a searchable picker for public Pursae Media Library images first; new uploads are available from the picker or by dropping a file on a slot.

## 0.1.0-alpha.3

- Added a persistent Publish-tab note for missing install options on mobile, with Pursae Cache purge steps and an Android Chrome cross-check.

## 0.1.0-alpha.2

- Reorganized setup into button tabs, with identity help tooltips, branded color controls and an installation-button preview.
- Removed the separate Media settings page. Branding and screenshots now upload via the built-in Media Library API, with file selection, drag and drop, dimensions, previews and optional additional screenshot slots. Migrates old draft image choices.
- Added row-level publishing diagnostics with buttons to go straight to the relevant tab.
- New explicit `admin:scripts` grant is required; deactivate (do not delete), replace and reactivate when upgrading.

## 0.1.0-alpha.1

- Initial signed installation-only alpha for Pursae v0.6.6.
- Bilingual setup and installation guidance, draft/publication workflow, dynamic manifest and mobile/desktop screenshots via Pursae media settings.
- Scoped app launch paths, categories and basic shortcuts; install shortcode, editor block and server-side Web Builder widget registration.
- No automatic promotions, analytics, visitor caching or worker registration. Separate offline feasibility patch for review.
