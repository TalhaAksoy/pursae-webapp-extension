# Pursae Web App 0.1.0-rc.3 — Web App Studio release report

**Verdict: RELEASE CANDIDATE — EXTERNAL VERIFICATION REQUIRED** (superseded by rc.4 — see note)

> **Superseded.** After this report was written, two further checks on the tagged rc.3 package found defects: an independent audit of the Screenshot Designer and of the last fix round (shared ImageBitmap closed while cached; native install UI still suppressed on pages where an enabled banner cannot appear; floating banner dead end with the design module off; destructive F4 fallback; JPEG header >64 KiB refused; batch-add retry), and a re-run of the rc.2 TLS matrix (harness-only navigation bug). rc.3 is kept unchanged as history; the fixes ship as **0.1.0-rc.4** (see its own report). Auditor reports: `pursae-build-scratch/audit-rc3/designer.md`.


| | |
| --- | --- |
| Plugin version | `0.1.0-rc.3` |
| Candidate commit / tag | `6814ce0f633068c2ef44bc74a54db85e62e16bf0` / annotated tag `v0.1.0-rc.3` |
| Upstream Pursae | `v0.6.6`, commit `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` (pinned, unmodified) |
| Package | `release/rc.3/pursae-web-app-0.1.0-rc.3.zip`, sha256 `f4c8db57b67ceac89994ddced6242c7a0d922f5bb92542ba4423f8fdcbdfedf6`, 2,702,793 B |
| WASM | sha256 `87a84e175d6997b03e32ac4fbdd69729fb6452df96a3a6dbee61236757ddc7e6`, 8,944,609 B |
| Signature | Ed25519, `pursae plugin verify` → **signature OK**, content digest `96f44fcc64fe0ff5e144d299a22dd885e43191081cac258b769bf4848c264e8b` |
| Signing key | the rc.2 **test** key (fingerprint `sha256:c509f3e2…`, public key `release/rc.3/rc3-test-signing.pub`, byte-identical to `release/rc.2/rc2-test-signing.pub`) — **not a distribution key** |
| Build environment | Go `go1.27.4 linux/amd64` (go.mod minimum 1.27.1), Node `v24.22.1`, `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -trimpath -buildvcs=false -buildmode=c-shared`, Linux 7.3.5 (CachyOS) |
| Machine records | `docs/release/rc3/provenance.json` (generated in a clean clone of the tag: `dirty=false`, `tag_describes_head=true`), `docs/release/rc3/test-results.json` (counts parsed from real output), `docs/release/rc3/waivers.json` (empty) |

RC.2 (`v0.1.0-rc.2`, `release/rc.2/`, `docs/release/rc2/`) and RC.1 are untouched; `git status` on those paths is clean.

---

## 1. Executive summary

**Initial state.** RC.2 (398 verified checks, reproducible WASM, pinned Pursae 0.6.6, draft/published isolation, identity lock, live manifest/cache diagnostics, validated media URLs). Baseline re-verified before any change: all tests green, WASM `32334593…` reproduced byte-identically (`docs/studio/baseline/`).

**Implemented — all five approved modules, integrated into one configuration and publication lifecycle:**

1. **Installation Designer** — five templates (Minimal, App Store style, Mobile bottom sheet, Desktop dialog, Compact banner, plus Automatic), live admin preview (mobile/tablet/desktop, light/dark), WCAG contrast validation, honest benefit copy, opens only from an explicit click and complements (never imitates) the browser dialog.
2. **Screenshot Designer** — in-browser Canvas 2D studio, five templates (Pure, Device showcase, Feature highlight, Split, Full bleed), presets + custom size enforcing Chromium richer-install rules, EXIF-aware decode, input caps, JPEG flattening, Turkish text, undo/redo, batch with cancel/retry, **Save to Media Library** through core REST with the administrator's own session, add to the draft gallery with read-back size/MIME.
3. **App Landing Page** — `[pursae_web_app_landing]` shortcode + block + Web Builder widget, three server-rendered templates (Minimal, Application showcase, Editorial) readable without JavaScript, optional confirmed creation of a *draft* page by the admin's own session.
4. **QR Code Generator** — vendored `rsc.io/qr` v0.2.0 (BSD-3), QR generated only at publish as deterministic Go-built SVG with an output allowlist and matrix verification, logo forces level H, SVG/PNG/clipboard export, `[pursae_web_app_qr]`.
5. **Smart Install Banner** — off by default; top, bottom, floating, inline, sheet; rules (delay, views, visits, devices, include/exclude, native-only, impressions, cooldown, never), hard exclusions for login/checkout/account paths, no cookies/network/fingerprinting, never auto-prompts, never steals focus.

Plus: three-group **Build · Promote · Manage** navigation (legacy deep links preserved), module dashboard, optional-enhancements checklist after the unchanged first-run flow, post-publish cache purge with manual fallback.

**Major architectural decisions** (evidence: `docs/studio/ARCHITECTURE.md` §1–§10):
- **No new permissions.** Media upload and landing-page creation run in the administrator's browser through core REST with the admin's cookie + `wp_rest` nonce (verified in Pursae source and measured), not through new plugin permissions.
- **Studio data lives in a separate option** (`plugin_pursae_web_app_studio`, own `studio_schema`); the RC.2 core state schema is unchanged (frozen RC.2 struct round-trip test), so rollback never corrupts the core configuration.
- **All-off ⇒ RC.2 output.** With every module off, public HTML is byte-identical to RC.2 (golden test + independent fixture diff) and the same two plugin assets are requested.
- **One shared install controller** (`install.js`) and **one renderer** (`renderer.js`) for admin preview and public UI; public Studio code loads lazily (CSP `strict-dynamic` compatible) with the `?ver=` cache-buster preserved.
- **Publish order core → Studio** with a pre-flight size check, so a failure never leaves a half publish.

**Problems discovered and resolved** (selected; each with a regression test): native mini-infobar suppressed on pages without a consumer (twice — Phase 1 review and runtime audit F1); lost `?ver=` on lazy assets; half publish on oversized Studio state; action-row misalignment and non-compact banner (visual review); incorrect "5 screenshots" assumption → web.dev states **eight** total; landing cold-cache CLS 0.18 → 0.016; banner "Details" dead end (F2); deferral giving up after 5 s (F3); hung lazy asset leaving the control inert (F4); landing QR slot skipping the matrix check (S1); unvalidated island values (S2); unvalidated stored designer source (S3); stale provenance/doc numbers (R1–R6).

---

## 2. Feature completion matrix

| Feature | Implemented | Tested | Security reviewed | Accessibility reviewed | Performance reviewed | Known limitations | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Shared controller + renderer | yes | unit + browser + audit | yes (audit) | yes | yes | real browser prompt only synthetic in automation | `evidence/phase2`, runtime audit |
| Installation Designer | yes | 47 browser checks | yes | axe 0 violations, focus trap/Escape/restore | lazy, ≈0 when off | Safari/Samsung show no native richer dialog (by design) | `evidence/phase2/` |
| Screenshot Designer | yes | 39 browser checks, exported files inspected | yes | keyboard alternatives, axe 0 | admin-only, 1080×1920 export 66 ms | no transparent background option; real camera EXIF files not tested | `evidence/phase3/` |
| App Landing Page | yes | 18 browser checks + scenarios | yes | axe 0, no-JS readable | CLS `/app/` 0/0 | page creation only via admin session; rc.2 rollback shows raw shortcode | `evidence/phase4/` |
| QR Code Generator | yes | 10 browser + 45 zbarimg decodes | yes (SVG allowlist + matrix gate) | captioned URL | generated at publish only | URL ≤ 98–192 chars depending on level (8 KiB SVG budget) | `evidence/phase5/`, `internal/qr` tests |
| Smart Install Banner | yes | 40 browser checks | yes (storage, no network) | axe 0, no focus stealing, reduced motion | lazy, only when enabled | cooldown bypassable by clock change (client-only store) | `evidence/phase6/` |
| Unified navigation/dashboard/wizard | yes | 17 visual checks, 59 screenshots × widths | — | axe on all 11 sections | admin only | RTL only smoke-tested (banner/dialog) | `evidence/phase7/` |

Paths are under `docs/release/rc3/evidence/` (final signed candidate) and `docs/studio/evidence/` (per-phase development runs).

---

## 3. Test results (final signed candidate `f4c8db57…`)

All counted by `make report-tests` from real output; no run is counted twice; reruns replaced earlier results.

| Category | Passed | Failed | Blocked / skipped / unsupported |
| --- | ---: | ---: | --- |
| Go unit/integration tests (incl. golden RC.2 output, frozen RC.2 state, QR decode via zbarimg) | 394 | 0 | — |
| Node unit tests | 159 | 0 | — |
| Previous RC.2 browser/live harnesses (live standard/stale/withdraw/subscriber, admin-browser, browser, axe 7 pages) | 63 | 0 | `live_matrix.mjs` TLS-proxy matrix not re-run (unchanged code path) |
| Studio browser harnesses (designer 47, screenshot 39, landing 18, QR 10, banner 40, visual 17) | 171 | 0 | — |
| Integrated scenarios A–H | 70 | 0 | Scenario F Firefox half **skipped** (Firefox not installed) |
| Stress (bounded) | 10 | 0 | — |
| Upgrade/rollback rc.3 → rc.2 → rc.3 (real packages) | 17 | 0 | — |
| **Total counted checks** | **884** | **0** | 8 additional runs judged by exit code only, all 0; 0 waived |

QR decoding: 45 independent `zbarimg` decodes (levels L/M/Q/H, three colour pairs, 200/512/1024 px, logo with real icon, long/subdirectory/custom-domain/port/Punycode URLs, quiet zones 4–10) plus the downloaded exports; all exact. Image rendering: 13 exported files inspected for exact pixel size, PNG/JPEG magic bytes, JPEG without alpha, Turkish glyph pixels.

**Packaging tests:** `make verify` (signature OK), `make verify-package-reproducibility` (two builds byte-identical), `package_check.py` tamper matrix, and an independent rebuild from a **clean clone of the tag under `env -i`** → byte-identical zip `f4c8db57…`.

---

## 4. Performance comparison (public page `/`, 12 cold-context runs, `docs/studio/perf/README.md`)

| Metric | RC.2 | rc.3, all modules off | rc.3, all modules on |
| --- | --- | --- | --- |
| Plugin requests | 2 | 2 | 8 |
| `install.js` gzip served | 1,808 B | 3,964 B | 3,964 B |
| `install.css` | 985 B | 985 B | 985 B |
| Plugin bytes gzip served | 2,793 B | 4,949 B | 34,087 B |
| TTFB / DCL / load | 1.2 / 16.2 / 16.45 ms | 1.1 / 15.85 / 16.0 ms | 1.4 / 21.7 / 44.85 ms (Phase 8a measurement) |
| Main-thread script time | 1.6 ms | 1.6 ms | 8.5 ms |
| CLS (max) | 0.005 | 0.005 | 0.016 after the stylesheet fix (`/app/`: 0) |
| Admin assets on every admin screen (gzip) | 32,292 B | 38,224 B | 38,224 B |

**Material regression, disclosed:** with all modules off, `install.js` is **+2,156 B gzip** over RC.2 — 108 B over the +2 KiB target set at the start, caused by the audit fixes F1/F4 (consumer detection and loader timeouts). Requests, CSS, timings and CLS with modules off match RC.2. The residual all-on CLS 0.016 comes from RC.2's install button being revealed after first paint (unchanged RC.2 behaviour).

---

## 5. Security assessment

- **Independent audit** (zero-context, code-only, `pursae-build-scratch/audit-rc3/security.md`): XSS payloads on every public field, CSS injection, draft exposure (incl. block-renderer endpoint unauthenticated/subscriber), CSRF/authorization of every new action, admin REST usage, SSRF/redirects, storage/prototype pollution, permissions, vendored QR provenance → **no finding** except S1 (minor) and S2/S3 (nits), all requiring option-write access; all fixed with fail-before/pass-after tests.
- **Permissions before → after: unchanged** — `admin:pages, admin:scripts, options:read, options:write, rest:routes, content:filter, content:html, blocks:register, builder:widgets`; hook `wp_head`; shortcodes added: `pursae_web_app_landing`, `pursae_web_app_qr`, `pursae_web_app_banner` (manifest declarations, not permissions). Inventory with justifications: `docs/security.md`.
- **Remaining risks:** `content:html` and `admin:scripts` remain equivalent to site control (as in RC.2); a client-only banner cooldown can be bypassed by the visitor changing the clock (no privacy-invasive alternative); the test key is not a distribution key.

---

## 6. Browser compatibility (`docs/browser-compatibility.md`)

| Environment | Type | Result |
| --- | --- | --- |
| Chromium 158 (headless + `--app` window), Linux | automated real browser | all harnesses pass; native prompt flow exercised with a synthetic `beforeinstallprompt` (headless Chromium does not fire the real event) |
| Firefox / Safari / iOS / Android | — | **not run in automation**; manual-instruction path exercised via UA overrides only |
| Android Chrome, Samsung Internet, Bare Browser, desktop browsers | **owner-reported** (RC.2 package) | installation reported working by the project owner; versions not recorded; **not re-verified for rc.3** |
| Samsung Internet, macOS Safari | owner-reported | no Chromium-style richer dialog — platform behaviour, not a plugin defect |

---

## 7. Upgrade and recovery

- **RC.2 → rc.3** (same key): plain `plugin install`, **no `--force`** (verified in Pursae source `internal/server/plugins.go:1337-1345,1399-1401` and on a fixture); core option, identity, manifest bytes, draft preserved; Studio starts all-off; public HTML byte-identical after normalisation (Scenario B, 19 checks).
- **rc.3 → RC.2 → rc.3**: core option `8ab578c0…`, Studio option `2fa0c0da…`, manifest `17959e4d…` identical at every step. Under RC.2 the new shortcodes render as **raw text**; mitigation (remove/unpublish those placements before rollback) in `docs/release/upgrade-and-rollback.md`.
- Recovery (Scenario H): corrupted / wrong-schema / oversized Studio option → core app served, Studio off, admin error, raw value not overwritten until explicit reset; restart mid-session.

---

## 8. Remaining limitations and external verification

**External verification still required** (blocked here — no device/service available):

| Item | Status |
| --- | --- |
| Physical Android (Chrome, Samsung Internet) install of **rc.3** | BLOCKED — `adb devices` empty; owner's RC.2 reports do not carry over because the shared controller changed |
| Physical iOS / macOS Safari manual-install path | BLOCKED |
| Real screen reader (NVDA/VoiceOver/TalkBack) | BLOCKED — automated axe + keyboard checks only |
| Real CDN / reverse-proxy cache behaviour | BLOCKED — Pursae Cache only; no CDN claims |
| Distribution-trusted signing (Hub key) | BLOCKED — test key only |

Other limitations: `docs/release/known-limitations.md` (rc.3 section) — QR URL length bound, no transparent screenshot background, RTL only smoke-tested, Firefox automation skipped, raw shortcodes after rollback, `install.js` +108 B over target.

**Why not a higher verdict:** all five modules are implemented, tested against the exact signed package, independently audited and reproducible, but mandatory real-device, screen-reader, CDN and distribution-signing verification has not been performed for rc.3.

**Not done:** no push of a GitHub Release, no public publication, no merge to `main`.
