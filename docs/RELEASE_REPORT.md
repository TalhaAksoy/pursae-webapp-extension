# Release report

**Latest candidate:** `0.1.0-rc.4` (Web App Studio) — [docs/release/RC4_RELEASE_REPORT.md](release/RC4_RELEASE_REPORT.md), [known limitations](release/known-limitations.md), machine-generated [provenance](release/rc4/provenance.json) and [test results](release/rc4/test-results.json). Package `release/rc.4/pursae-web-app-0.1.0-rc.4.zip` (checksums in `release/rc.4/SHA256SUMS`).

**Superseded:** `0.1.0-rc.3` — [docs/release/RC3_RELEASE_REPORT.md](release/RC3_RELEASE_REPORT.md) (full Studio report; superseded by post-tag findings fixed in rc.4).

**Previous candidate:** `0.1.0-rc.2` — [docs/release/RC2_RELEASE_REPORT.md](release/RC2_RELEASE_REPORT.md), records in `docs/release/rc2/` and `release/rc.2/` (unchanged).

**Older candidate:** `0.1.0-rc.1` — [docs/release/BETA_RELEASE_REPORT.md](release/BETA_RELEASE_REPORT.md) and the preserved `dist/pursae-web-app-0.1.0-rc.1.zip` (read-only, still verifiable with `dist/alpha-signing.pub`). Kept as history; it is not the current candidate.

Sections below are historical and describe the version they name.

## 0.1.0-alpha.5 — administration redesign

- [Implementation and verification](REDESIGN.md); [desktop and mobile before/after screenshots](visual/README.md) for every screen.
- Package: `dist/pursae-web-app-0.1.0-alpha.5.zip`; SHA-256 `9fba7886e4cff19176cdc426b855775a082b4bad6226a9e65265d4374afb7af2`. Official verification passed with content digest `f2d88d6b57189919df54978395157cfc97be13dc56f6f11d33113feb1e68ddec`.
- **Alfa for staging.** Same Pursae 0.6.6 permissions and workflow; no live-site deployment, core modification or production accessibility/browser certification.

## 0.1.0-alpha.2 — admin workflow update

- [`dist/pursae-web-app-0.1.0-alpha.2.zip`](../dist/pursae-web-app-0.1.0-alpha.2.zip), signed with the same alpha key. ZIP SHA-256: `66612994ad1accf2bc6fa3c3ad0730ea2b9619d033ece2d342d9017a96285cc6`. Official verification passed with content digest `a8999d68f416d4e8fef9cdf3b27910653bf0902a1e802e20072dfb3350fcb647` and four asset hashes.
- Button tabs, four identity tooltips, color controls, inline icon/screenshot uploads and previews, additional screenshot slots, installation preview, and detailed publication errors. Uploads now obtain actual image metadata automatically. Offline support and production readiness are unchanged.
- Ran `make test`, `go vet`, `tests/live.py` (19 assertions), `tests/admin-browser.mjs` (12 assertions including file picker and drop against real Media REST, metadata, ratio error and in-tab fix), and `tests/browser.mjs` (8 assertions), using local stock Pursae v0.6.6 and Chromium 158. Also verified that a signed update from Alpha 1 preserves legacy identity, icon and screenshot data.
- This release requires explicit `admin:scripts` for the new UI. Upgrade by deactivating without deleting, replacing the package with Alpha 2, then reactivating with both `admin:scripts` and `content:html`.

## 0.1.0-alpha.1 — initial release (historical)

**Verdict: ALPHA READY for an installation-only staging trial. NOT production-ready for the requested full product.**

- Official Pursae v0.6.6/Linux amd64, `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`, PostgreSQL 17, Go 1.27.4, Chromium 158. The official binary matched the release's SHA256SUMS.
- Standalone Wasm ZIP: [`dist/pursae-web-app-0.1.0-alpha.1.zip`](../dist/pursae-web-app-0.1.0-alpha.1.zip). Local alpha public key: `dist/alpha-signing.pub`. `pursae plugin verify` returned `signature OK`, content digest `ea24a34bb2c814fde81cc9a6dae55f47d147330066a2101b2a76cc54e266e9e2`, two asset digests. ZIP SHA-256: `01299bf7cc4573ee171d688a7eca9951a476cbd741ab717c9b71d9b925bee699`. ZIP has only manifest, Wasm, readme, signature and the two assets. No private key is in the project or package.
- Separate core proposal: [`patches/pursae-v0.6.6-offline-worker.patch`](../patches/pursae-v0.6.6-offline-worker.patch). Not required for this alpha and does not ship in it. See [architecture](ARCHITECTURE.md), [permissions](security.md), [compatibility matrix](COMPATIBILITY.md) and [build/install](INSTALLATION.md).

## Delivered

- English/Turkish, saved setup steps and a separate published snapshot; app identity, start/scope, display, appearance, categories and text shortcuts.
- Dynamic manifest; stable URL and app ID; public icon URLs, mobile/desktop screenshots with labels and declared sizes; standard Pursae media selection page.
- Shared install controller, shortcode, dynamic Pursae Editor block and server-side Web Builder widget registration; click-to-prompt with a manual help dialog as fallback. No injected promotions, stats, push, or caching.
- Status, configuration diagnostics, public manifest link and manual on-site test path.

## Evidence

| Check | Outcome |
| --- | --- |
| Go tests | 9 top-level tests and 11 table subtests passed (structured manifest, unsafe URL paths, inputs, shortcuts, denied/anonymous admin, head/manifest and output escaping). `go test -race ./...` and `go vet ./...` passed. |
| Node tests | 3 passed: duplicate manifest/insecure guard, standalone/appinstalled, click-only single-use prompt handling. |
| Stock server | 19 HTTP integration assertions passed on final ZIP, including persisted settings, CSRF rejection, manifest MIME/revalidation, both form factors, and selected media. Additionally 2 subscriber/anonymous access checks and 4 withdrawal-flow assertions passed. Signed installation, activation, deactivation (homepage still served, manifest and asset 404) and package deletion were exercised. |
| Chromium CDP | 8 assertions passed: navigation, unique link, manifest parse, two screenshot groups, actual image dimensions, no reported installability errors, visible control under nonce CSP **Enforce**, no worker on stock core. Headless is not native install-dialog verification. |
| Core proposal | Clean `git apply --check`, 2 targeted Go tests passed. Separate local build with a disposable probe demonstrated JS MIME/`no-store`, valid root registration/origin scope, actual offline fallback with the HTTP listener stopped, Cache Storage remaining empty, and unregister after an online visit and explicit browser update. The production plugin did not register this worker. |
| Performance | JS + CSS **2,309 bytes gzip**, measured with `gzip -cn assets/js/install.js assets/css/install.css \| wc -c`. The ZIP is 2,225,796 bytes. No CLS, cold/warm page-loading or main-thread benchmark claimed. |

## Outstanding for beta / production

- Physical / OS-level richer installation UI, real browser prompt interactions, manual-platform paths, screenshots of native dialogs, proxy/HTTPS/subdirectory deployments and the wider theme/plugin compatibility matrix.
- Confirmed stock-core limitation: a warmed cache hit omitted the new link until a purge. The administrator must purge Pursae Cache and any proxy/CDN cache after publication changes. Resolving automatic invalidation needs a supported host API or a revised save workflow.
- Media metadata is entered in screenshot slots and server validation checks the configuration, not the uploaded image bytes; automated metadata extraction, reordering, cropping, generated maskable variants, and app shortcut icons are not included. Seek a trusted media metadata API or an approved least-privilege admin integration.
- No rich simulated install previews, optional promotional sheet or frequency controls, config file import/export, live health probing, or per-language manifests yet. Native metadata delivery is independent of these features.
- Current SDK cannot host a full-site worker in an external plugin. Core patch is only a review candidate with home-only network fallback, no persistent content cache, and no production registration wiring, conflicts UI, opt-in/update lifecycle, branding or public cache presets.
- No comprehensive WCAG/screen-reader audit, independent code review, or broader security audit. Security checks listed here do not cover all scenarios. Optional push, telemetry, screenshot automation and templates are not included.
