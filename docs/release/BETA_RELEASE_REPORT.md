# Pursae Web App — Beta release report

**Candidate:** 0.1.0-rc.1 · **Date:** 2026-12-03 · **Verdict:** **BETA CANDIDATE — EXTERNAL VERIFICATION REQUIRED**

The implementation and all checks executable on this machine passed, including real desktop native installation, real Android Chrome rich install UI in an emulator, real Pursae Cache and a controlled HTTPS reverse proxy. Physical Android, physical iOS/iPadOS, distribution signing/Hub review and commercial CDN verification were unavailable, so BETA READY cannot be claimed under the release policy.

## 1. Executive summary

**Initial state.** The alpha.5 package could publish a manifest, but its admin screen could not prove what a public visitor actually received. On stock Pursae v0.6.6 we reproduced a warm-cache homepage returning 200 without any `rel="manifest"` link while the manifest endpoint returned 200. A stale administrator tab could silently overwrite newer saved state. Automated accessibility found one illegal `aria-label`; image-limit and MIME edge cases in the new diagnostic needed correction. No Git metadata existed for the plugin, and the only verified host was Pursae v0.6.6.

**Current state.** A signed `0.1.0-rc.1` package adds an anonymous, bounded, same-origin Publish-tab live check for public HTML, manifest content and actual images, including cache and withdrawal diagnostics. Stale forms are rejected instead of overwriting. Accessibility, media recovery, packaging, rollback and failure behaviour were exercised on disposable fixtures. A separate independent reviewer found no P0/P1 after fixes.

**What changed:** above live verification; stale-form guard; accessibility fix; exact media-type and image-skip corrections; clearer cache/identity guidance; reproducible release gates. No new product features, no Service Worker, no core modification.

**Bottom line:** the browser-side product promise is demonstrably working in the tested environments, with honest cache limitations. It is **not** yet a public stable release, and physical-device and distribution requirements remain external.

## 2. Test result summary

Executed cases, not repeated runs; repeated executions are listed separately. Sources: `evidence/`, `tests/`, `make verify-beta`.

| Category | Total | Passed | Failed | Blocked | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: |
| Unit tests | 39 | 39 | 0 | 0 | 0 |
| Integration tests | 33 | 33 | 0 | 0 | 0 |
| Browser tests | 36 | 36 | 0 | 0 | 0 |
| Manifest tests | 26 | 26 | 0 | 0 | 0 |
| Cache tests | 7 | 7 | 0 | 0 | 0 |
| Security tests | 9 | 9 | 0 | 0 | 0 |
| Accessibility tests | 7 | 6 | 0 | 1 | 0 |
| Upgrade tests | 3 | 3 | 0 | 0 | 0 |
| Recovery tests | 4 | 4 | 0 | 0 | 0 |
| Packaging tests | 9 | 9 | 0 | 0 | 0 |
| **Total** | **173** | **172** | **0** | **1** | **0** |

Unit tests are 17 Go tests, 11 Go subtests and 22 Node tests. Integration includes 31 unique HTTP assertions (standard 19, stale 5, withdrawal 5, subscriber 2), failed-write and stress scenarios. Browser includes 17 admin workflows, 8 public installability checks and 11 live-check real-engine assertions. Blocked accessibility is real screen-reader testing, not an automated failure. Repeated executions: final `make verify-beta`; fresh-fixture HTTP/browser suites; 23-case HTTPS proxy matrix; 3-case real Pursae Cache run; 6-page axe audit; 40 samples per performance URL; stress of 100 saves, 75 publishes, 25 unpublish/publish cycles and 270 concurrent public reads. Details: [test-results.json](test-results.json).

## 3. Browser compatibility matrix

Full detail and screenshot names: [browser-compatibility.md](browser-compatibility.md) and [device-verification.md](device-verification.md).

| Browser / environment | Version, mode | Manifest discovery | Native installation | Richer install | Launch / standalone | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop Chromium (Xwayland, headed) | 158.0.8127.88 | Pass | Pass, native dialog | Name, icon, description, screenshot | Pass, standalone window; relaunch and uninstall exercised | **PASS — REAL DESKTOP BROWSER** |
| Headless Chromium | 158 | Pass | Not attempted | Installability diagnostics 0 errors | Not OS evidence | **PASS — AUTOMATED WEB CHECK** |
| Chrome on Android emulator | 145.0.7632.218, Android 17/API 37 | Pass | Not completed | **Pass**, native bottom sheet with name, description, 720×1280 screenshot | Not completed | **PASS — EMULATOR (rich UI only)** |
| Chromium mobile viewport | 158, 390 px | Pass | Simulated only | Not native | Not native | **PASS — AUTOMATED (not Android)** |
| Edge, Samsung Internet, Firefox, macOS Safari | not installed | — | — | — | — | **NOT TESTED** |
| iOS/iPadOS Safari | no device or iOS simulator | — | — | — | — | **BLOCKED** |
| Bare Browser | product/version not identified | — | — | — | — | **NOT TESTED** |

Evidence: `evidence/desktop-native-install.png`, `desktop-install-confirmed.png`, `desktop-standalone.png`, `desktop-relaunch-standalone.png`, `desktop-uninstall.png`, `android-emulator-rich.png`. The Android screenshot is browser-owned UI from the exact final package; it is not a physical device.

## 4. Manifest and caching verification

The original failure, reproduction, implementation, security bounds and 23-case matrix are in [manifest-delivery-report.md](manifest-delivery-report.md) and [cache-compatibility.md](cache-compatibility.md).

- **Original:** warm real Pursae Cache returned `hit` HTML without the link while the endpoint returned 200.
- **Fix:** Publish-tab live check fetches normal public HTML and the endpoint separately, parses HTML inertly, compares every owned manifest field and checks images from the published snapshot only; it reports missing/duplicate/foreign links, stale metadata, 404/500/malformed JSON, missing/wrong images, redirects, timeouts and withdrawal.
- **Regression evidence:** 23 real HTTPS/Chromium proxy cases (`evidence/final-matrix.jsonl`), 3 real Pursae Cache cases (`evidence/final-stock-cache.jsonl`), 22 Node unit tests and the real-engine browser test (`evidence/final-live-engine.log`).
- **Recovery:** clear Pursae Cache, clear the proxy/CDN cache if present, then run the check again. The check is not a cache-buster and never claims a fresh visitor observation.
- **Limitation:** no supported v0.6.6 host API lets a Wasm plugin purge the page cache. Delivery is automatic only for requests that do not receive a stale cached page; the failure is detected, not silently hidden.

## 5. Bugs discovered and fixed

Full list: [issues-and-fixes.md](issues-and-fixes.md).

| ID | Severity | Problem | Fix / regression |
| --- | --- | --- | --- |
| B-01 | P0 | Public HTML could omit the manifest link while endpoint was healthy; no live proof | Added anonymous live check + 23 real proxy cases + 3 real-cache cases + 22 Node tests |
| B-02 | P1 | Stale admin tab could overwrite newer saved state | Saved-state revision guard; stale save/publish rejected; dedicated Go test + `--stale` integration |
| B-03 | P1 | Review: guard had no automated release-gate coverage | Added end-to-end `wpgotest` persistence/rejection test; re-review confirmed |
| B-04 | P2 | axe `aria-prohibited-attr` on icon sample group | `role="group"`; re-audit |
| B-05 | P2 | Rejected image also reported as limit-skipped | Separate counters; unit regression |
| B-06 | P2 | `application/jsonp` accepted as manifest JSON | Exact media type; unit regression |
| B-07 | P2 | Misleading identity/cache guidance | Rewritten copy; no draft auto-publish |
| B-08 | P2 | Browser cache not named | Transparent browser/Pursae/proxy copy |
| B-09 | P2 | Extra screenshot slots unremovable; horizontal layout | Removable extras and stacked layout |
| B-10 | P2 | Picker opened OS chooser before library | Library-first with upload/drop |

Remaining non-blocking: replaced Media Library files with `?v=` are rejected and reported as generic invalid icon; invalid stored media can block no-JS tab navigation; no automatic cache purge; permanent identity lock; some admin controls are below 44 px.

## 6. Security assessment

Full report: [security-audit.md](security-audit.md). Permissions: `admin:pages`, `admin:scripts`, `options:read`, `options:write`, `rest:routes`, `content:filter`, `content:html`, `blocks:register`, `builder:widgets`; hook `wp_head`; shortcode. No outbound HTTP or sensitive-data permissions.

- CSRF: core nonce; authorization: core + callback `manage_options`; anonymous/subscriber denied in real-host tests.
- The live check is anonymous, same-origin, redirect-refusing, snapshot-only, bounded and has no arbitrary URL input. The parser is inert; no cookies or Authorization headers are sent.
- Typed JSON, escaped admin/public HTML, URL and path validation, image type/header dimensions, limits; no admin-supplied script field.
- Signature tests rejected wrong key, corruption, signature flip, asset tamper, wasm tamper and missing manifest (7/7). `govulncheck` reported **No vulnerabilities found**.
- Independent review found no P0/P1 after the test fix. **No unresolved confirmed critical or high finding in scope.**
- Accepted risk: `content:html` and `admin:scripts` are effectively site/admin control; documented. No sandbox/CSP weakening.

## 7. Upgrade and rollback assessment

[upgrade-and-rollback.md](upgrade-and-rollback.md). Baseline: signed alpha.5 with published app and unsaved-draft equivalent. Upgrade to rc.1, force rollback to alpha.5, reinstall rc.1: stored draft, published configuration, locked identity and public manifest bytes were identical at every step; manifest link remained unique. Package upgrade/activation and cache flush were exercised on the concrete final artifact. No schema migration. Signed package and rollback are CLI/package operations; there is no automatic rollback UI. A v0.6.5 host correctly rejected the v0.6.6 package. The signing key used is a disposable test alpha key, not a distribution key.

## 8. Performance assessment

[performance-report.md](performance-report.md). 40 warm-cache samples per URL, local loopback: homepage TTFB median/p95 0.165/0.232 ms (alpha.5 0.063/0.072); manifest 4.025/5.204 ms (3.096/4.188). Differences are sub-millisecond local noise, not claimed as a proven regression. Public CSS+JS remains **2,309 gzip bytes**; admin CSS+JS with the live checker is **25,499 gzip bytes**, up from 14,294. No public-site regression observed; no full Web Vitals/CLS/main-thread benchmark. Admin assets load globally due to host behavior, scripts exit outside the page.

## 9. Release gate results

| Gate | Status | Evidence / limitation |
| --- | --- | --- |
| GATE-01 Build integrity | **PASS** | Official toolchain, reproducible byte-identical build |
| GATE-02 Installation | **PASS** | Exact final signed ZIP installed and activated on fresh v0.6.6 fixtures |
| GATE-03 Manifest delivery | **PASS (conditional)** | Current responses: one link + valid manifest + images. A warmed stale page is detected, not auto-purged — see GATE-04 |
| GATE-04 Cache reliability | **PASS** | Stock Pursae Cache + independent proxy; stale HTML/manifest and withdrawal detected; documented purge restores same URL |
| GATE-05 Android native installation | **PARTIAL → EXTERNAL** | Real Chrome emulator rich UI pass; no physical Android device/install completion |
| GATE-06 Desktop installation | **PASS** | Native dialog, confirmation, standalone window, relaunch/uninstall in real desktop Chromium |
| GATE-07 iOS installation | **BLOCKED** | No physical iOS device or simulator; no claim made |
| GATE-08 Data integrity | **PASS** | Draft/live isolation, reload/restart, publish/unpublish/republish, byte-identical upgrade |
| GATE-09 Media reliability | **PASS with note** | Failed second icon variant left draft and public manifest untouched; orphan Media Library uploads possible |
| GATE-10 Upgrade compatibility | **PASS** | alpha.5 → rc.1 and rollback; full option/manifest byte identity |
| GATE-11 Signed updates and recovery | **PARTIAL → EXTERNAL** | Test-key signature/tamper/rollback pass; distribution key and Hub review unavailable |
| GATE-12 Security | **PASS** | No confirmed critical/high; scanner clean; independent review no P0/P1 |
| GATE-13 Functional regression | **PASS** | `make verify-beta` and all final host/browser suites |
| GATE-14 Documentation | **PASS** | Install, build, test, compatibility, security, cache, upgrade and limitations |
| GATE-15 Final package | **PASS** | Exact final package installed/tested; SHA-256 recorded; rebuild byte-identical |

Public-release extras not complete: physical/real-device breadth, real CDN, real-world beta feedback, distribution signing and Hub review. No stable/public verdict is claimed.

## 10. Release artifacts

| Item | Value |
| --- | --- |
| Package | `dist/pursae-web-app-0.1.0-rc.1.zip` |
| Version | 0.1.0-rc.1 |
| Size | 2,313,319 bytes |
| SHA-256 | `7869c535ee2db29e7a2d0e14ff6ff896affea542a47bbc95a29e80fd6a12a4c0` |
| Signature | **OK** with disposable alpha public key `dist/alpha-signing.pub`; not a distribution signature |
| Content digest | `c49f6a1d7f7cb24ae0202c49c60b4e07dec377c43bd572c820a355adc8872cda` |
| Supported host | Pursae **v0.6.6** (upstream `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`); v0.6.5 rejects the package as required. Other versions unverified |
| Build | Go 1.27.4, WASI reactor via `make package`; `SIGNING_KEY` / `PUBLIC_KEY` |
| Source identity | No plugin Git repository/commit. Source hash manifest: `evidence/source-manifest.sha256` |

Build/install: [../INSTALLATION.md](../INSTALLATION.md); reproducible environments: [test-environments.md](test-environments.md). Do not publish the test-signed package to the Hub or distribute its private key.

## 11. Remaining blockers (priority order)

1. **Physical Android Chrome** — complete native richer-install sheet, install, launcher launch, start URL, scope, display mode, relaunch, removal and reinstall. Emulator evidence exists but is not physical-device evidence.
2. **Physical iPhone/iPad Safari** — Share → Add to Home Screen, touch icon, name, launch, navigation and removal on a declared iOS version.
3. **Distribution signing and Hub review** — replace the disposable key, follow Pursae Hub packaging/publishing, confirm external review. No public submission has been made.
4. **Cache propagation in production** — validate the live check and recovery against the user's actual CDN/proxy. Automatic purge remains unavailable in the SDK; commercial CDN behaviour is unverified.
5. **Public-release hardening** — real screen-reader/high-contrast/zoom audit; multiple real themes; Web Builder/Multi Language/headless and broader browser matrix; real-world beta feedback.

## 12. Final verdict

**BETA CANDIDATE — EXTERNAL VERIFICATION REQUIRED**

Rationale: every independently executable gate passed, including real desktop installation and a real Android Chrome richer-install surface on an emulator. But physical Android and iOS are mandatory according to the beta policy and could not be tested here, and distribution signing/Hub review is absent. This is not BETA READY, STABLE CANDIDATE or STABLE READY. A successful manifest check is not native installation evidence, and this report makes no claim beyond the environments and artifacts listed.
