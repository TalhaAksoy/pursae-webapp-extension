# Changelog

## 0.1.0-rc.3 — Web App Studio

Web App Studio adds five **opt-in** modules to the published web app. All five default to off, and with every module off the public output stays byte-identical to rc.2 (`golden_test.go`) and the public asset set is still exactly `install.js` + `install.css`. The Studio itself modifies no host data outside the plugin's own options, adds no permission, no hook and no REST route, and adds no Go module dependency beyond the vendored QR encoder.

- **Installation Designer** (module 1): one shared renderer for the public install interface and the admin live preview, with five templates (`minimal`, `appstore`, `sheet`, `dialog`, `banner`) plus `auto` (mobile/desktop pair), validated colours/radius/alignment, contrast checking, editable copy and opt-in benefits and screenshots. It complements the browser's own install mechanism instead of imitating it: it never opens automatically, the primary action is labelled "Install via your browser", and it is only reached from the site's existing install link/shortcode/block.
- **Screenshot Designer** (module 2): compose phone and desktop marketing screenshots on a canvas from Media Library images with five templates, per-image offsets, padding, font size and JPEG quality, live geometry, and saving the export back to the Media Library through the administrator's own REST session.
- **App Landing Page** (module 3): an app landing page rendered by one server-side renderer from the `[pursae_web_app_landing]` shortcode, the editor block and the builder widget, with three templates, benefits, FAQ, published screenshots and the published QR slot. Its stylesheet is requested only when the landing markup is on the page.
- **QR Code Generator** (module 4): the vendored `rsc.io/qr` v0.2.0 encoder (BSD-3-Clause, provenance in `internal/qr/NOTICE`) generates a deterministic inline SVG in Go at publish time. Levels L–H (M default; a logo forces H and reserves ≤ 20 %), quiet zone ≥ 4 modules, contrast ≥ 4.5:1, a dashboard warning when the site address changed, and SVG/PNG export in the administrator's browser.
- **Smart Install Banner** (module 5): an opt-in, rule-based invitation in five placements (top, bottom, floating, inline shortcode/block/widget slot, sheet) that reuses the installation interface, displays the same honest "via your browser" label, never opens the browser prompt by itself, and supports non-blocking suppression per page, session or a cooldown.
- **Post-publish cache purge**: after a successful publish the plugin asks the core `POST /wp-json/pursae/v1/cache/purge` endpoint through the administrator's own session and reports whether the purge worked; when it cannot, the existing manual Pursae Cache → Toolbox → Purge All instructions stay. There is still no plugin-controlled page cache and no new permission.
- **Unified navigation and dashboard**: the eleven Studio sections are grouped into Build · Promote · Manage with one secondary segmented navigation, and every historical `?step=`/`?tab=` deep link still resolves. A new Manage › Dashboard shows the published identity/state, install-readiness, one status row per module (with the durable QR warnings), the last live-check result of this browser, module actions and a dismissible optional-enhancements checklist that never blocks publishing.
- Grouped the eleven Studio sections into **Build · Promote · Manage** with one secondary segmented nav; every historical `?step=`/`?tab=` deep link and every form field still resolves to the same section, and only the active group's nav is rendered.
- Added a Manage › Dashboard overview: published identity/state, the existing install-readiness checks, one compact status row per module (with the durable QR home-change/fallback warnings), the last live-check result of this browser, module actions, and a dismissible optional-enhancements checklist that never blocks publishing. The first-run flow is unchanged.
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
