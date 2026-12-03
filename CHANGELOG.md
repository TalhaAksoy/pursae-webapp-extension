# Changelog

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
