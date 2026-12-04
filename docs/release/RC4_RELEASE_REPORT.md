# Pursae Web App 0.1.0-rc.4 — post-tag audit fix release report

**Verdict: RELEASE CANDIDATE — EXTERNAL VERIFICATION REQUIRED**

| | |
| --- | --- |
| Plugin version | `0.1.0-rc.4` |
| Candidate commit / tag | `cb7606d` / annotated tag `v0.1.0-rc.4`; an independent rebuild from a clean clone of the tag under `env -i` is byte-identical (`476cc6ce…`) |
| Upstream Pursae | `v0.6.6`, commit `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` (pinned, unmodified) |
| Package | `release/rc.4/pursae-web-app-0.1.0-rc.4.zip` (checksums `release/rc.4/SHA256SUMS`, public key `release/rc.4/rc4-test-signing.pub` = rc.2/rc.3 key), sha256 `476cc6ce6570ec9bf9b4964951b2eb96739b01b2b24ad7bd13b858f7c39328c7`, 2,698,614 B |
| WASM | sha256 `aae047f6d44f7641af84d328e9b2a90eac0ad82309b769d4569ddd124cc2ee3f`, 8,945,264 B |
| Signature | Ed25519, `pursae plugin verify` → **signature OK**, digest `38a648466cb00fae629032873817fc37afe133cf1ef9d27f49abbec1f2d377ed` |
| Signing key | the rc.2/rc.3 disposable **test** key (fingerprint `sha256:c509f3e2…`) — **not a distribution key** |
| Build environment | Go `go1.27.4 linux/amd64`, Node `v24.22.1`, `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -trimpath -buildvcs=false -buildmode=c-shared`, Linux 7.3.5 (CachyOS) |
| Machine records | `docs/release/rc4/provenance.json` (generated in the clean tag clone: commit `cb7606d`, `dirty=false`), `docs/release/rc4/test-results.json` (counts parsed from real output), `docs/release/rc4/waivers.json` (empty), evidence in `docs/release/rc4/evidence/` |

`v0.1.0-rc.3` (tag), `release/rc.1|rc.2|rc.3/`, `docs/release/rc2/`, `docs/release/rc3/` and
all rc.1–rc.3 `dist/` packages are untouched (verified with `git status` before/after).

---

## 1. What changed

rc.4 is the complete Web App Studio candidate: the five modules, architecture, feature matrix, security assessment and browser-compatibility statements of [RC3_RELEASE_REPORT.md](RC3_RELEASE_REPORT.md) apply unchanged except for the fixes below, and **all evidence was re-run against the rc.4 package** (rc.3 numbers are history).


rc.4 fixes the defects found by the independent post-tag audits of rc.3
(`pursae-build-scratch/audit-rc3/designer.md` and the Phase 8d TLS-matrix
re-run). The five Studio modules are otherwise unchanged. Every fix has a
regression test that was observed **failing on the rc.3 package** and **passing
on the rc.4 candidate**.

| ID | Defect | Fix | Tests |
| --- | --- | --- | --- |
| D1 | A shared `ImageBitmap` was closed while `urlCache`/another design still referenced it → `InvalidStateError`, frozen canvas after A→B→A or duplicate→delete | Cache entries are reference-counted (`retain`/`dropEntry`/`cacheSet`/`cacheDelete`); the bitmap closes only at refcount 0; an entry whose bitmap is detached is dropped and re-decoded | `regression-audit` 1–2, `tests/studio-screenshot-browser.mjs` (phase3) |
| D2 | `install.js` called `preventDefault()` on `beforeinstallprompt` whenever the promotion was enabled, even where the banner could never appear | The pure rule engine lives once in `assets/js/promotion-rules.js` (requested only with a published promotion, before the Studio bundle); `install.js` asks `engine.mayShowNow()` and intercepts only when an install link or a showable promotion exists | `tests/install.test.mjs` (11 cases), `regression-audit` 3–10 |
| D3 | The floating promotion was a dead button with the design module off | Floating FAB uses the native `prompt()` inside the click when available, otherwise expands a panel with the install action and manual steps | `tests/studio-promotion-dom.test.mjs` (2), `tests/studio-renderer.test.mjs`, `regression-audit` 11–13 |
| D4 | A failed or merely slow `install-help.js` replaced the only install control | The trigger stays, a `role="status"` line appears next to it, a failed request is retried on the next click, a late asset opens on the next click, and the 2.5 s timer is cancelled when the asset answers | `tests/install.test.mjs` (4), `tests/studio-controller.test.mjs` (2), `regression-audit` 1–3 |
| D5 | A valid JPEG whose SOF lies beyond the first 64 KiB was refused as a wrong type | Header scan grows 64 KiB → 256 KiB → 1 MiB (still before decode); an unreadable header gets an explicit message | `regression-audit` 16 (82 KB APP1/APP2 JPEG, Chromium decodes 400×200) |
| D6 | Retry after a failed "Add all to draft" dropped the add intent | The mode and already-uploaded items are remembered; the retry submits the whole ordered, all-or-nothing list without re-uploading successes | `regression-audit` 17 |
| D7 | Crafted admin requests can claim screenshot size/MIME (document only) | Behaviour unchanged (server cannot decode bytes; `manage_options` already allows arbitrary uploads and page edits) and documented precisely in `docs/security.md` + `known-limitations.md`; the admin UI already stores read-back dimensions/MIME and the extension/MIME mismatch is already refused | documentation |
| H1 | The TLS matrix harness navigated with GET `?step=`, discarding the unsaved step-1 edit, so Publish never appeared | Harness-only: `goTab` submits the form with `pwa_tab` like the real controls | `tls-matrix` (23 scenarios) |

**Fail-before evidence** (rc.3 package `f4c8db57…`, same harness sections, logs kept in
`.build/failbefore-*.log`): D1 `source {width:0,height:0}`, status "could not be
decoded", `InvalidStateError` and an unchanged canvas pixel; D2 `defaultPrevented:true`
with no surface; D3 `expand:false, manual:false, install:false`; D4
`installLink:0` after one click; D5 status "Choose a PNG or JPEG image", 0 decode
calls; D6 "the retry never submitted the add form". Pass-after: the same harness on
the rc.4 package prints `ok 1 … ok 17`.

## 2. Test results (final signed candidate `476cc6ce…`)

Counted by `make report-tests` from real output; no run is counted twice.

| Category | Passed | Failed |
| --- | ---: | ---: |
| Go unit/integration tests | 394 | 0 |
| Node unit tests | 172 | 0 |
| Harness checks (33 assertion-bearing runs) | 440 | 0 |
| Harnesses judged by exit code only (12 of 45 runs) | 12 runs | 0 |
| **Total counted checks** | **1,006** | **0** |

Zero waivers. The recorded runs (all against the exact zip) are the Studio phases
2–7, scenarios A–H, the new `regression-audit` replay of the auditor repros, the
Studio stress run, rc.2→rc.4, rc.3→rc.4 and rc.4→rc.2→rc.4 upgrades, the rc.2
harnesses that rc.3 had not re-run (stock cache, TLS publish/matrix, plain and
versioned live checks, performance, stress, subdirectory probe) and the three
`make verify*` gates. Raw sidecars: `docs/release/rc4/evidence/*.result.json`.

**Packaging:** `make verify` (signature OK), `make verify-package-reproducibility`
(two independent builds byte-identical to `dist/`), `verify-reproducibility`
(two builds of HEAD in different directories), `verify-beta` (gofmt, vet,
`go test -race`, node `--check`, python compile, package, verify, and the 7-case
`package_check.py` tamper matrix).

## 3. Public footprint (same Phase 0 scripts; `docs/studio/perf/README.md`)

| Metric (public `/`) | rc.2 | rc.4 all off | rc.4 all on |
| --- | --- | --- | --- |
| Requests total / plugin | 6 / 2 | 6 / 2 | 15 / 9 |
| `install.js` raw / gzip served | 4,457 / 1,808 | 15,585 / **5,192** | 15,585 / 5,192 |
| Plugin bytes gzip served | 2,793 | 6,177 | 38,260 |
| DCL / load | 17.5 / 18.6 ms | 18.3 / 18.95 ms | 27.25 / 44.55 ms |
| Script / task time | 2.0 / 23.55 ms | 2.05 / 23.4 ms | 8.2 / 44.15 ms |
| CLS median / max | 0.0025 / 0.005 | 0.005 / 0.005 | 0.0142 / 0.0142 |

`install.js` grew **+1,228 B gzip served over rc.3** (+3,384 B over rc.2), disclosed
and explained in the changelog, perf README and known limitations. An all-off page
still loads exactly `install.js` + `install.css`; the promotion engine
(`promotion-rules.js`, 4,581 B gzip served) is a third asset only on a page with a
published promotion. Admin assets are byte-identical to rc.3.

## 4. Security

The independent rc.3 security audit's findings (S1–S3) remain fixed. rc.4 changes
no permission, hook, REST route or stored schema. The one new statement is the
documented limit that the server cannot decode screenshot bytes: a crafted admin
request can publish a claim (non-image URL or wrong declared size), which is not
privilege escalation because the same `manage_options` account can already upload
arbitrary files and edit pages; the admin UI's own path stores read-back metadata.
See `docs/security.md` (Screenshot Designer → manifest claims).

## 5. Upgrade and recovery

- **rc.3 → rc.4**: plain install, no `--force`; core option, Studio option
  (`9291c9f7…`, 4918 B), identity and manifest byte-identical; all public surfaces
  identical after nonce/`?ver=` normalisation (`differences: 0`).
- **rc.2 → rc.4**: plain install, no `--force`; core state, manifest, draft and
  identity identical; Studio starts absent/all-off.
- **rc.4 → rc.2 → rc.4**: `--force` for the older target; core/Studio options
  (`a35be374…`, 4888 B) and manifest identical at every step, rc.2 renders the
  Studio shortcodes as raw text, re-upgrade restores every surface identically.

## 6. Remaining limitations and external verification

Unchanged from rc.3 and still blocked here: physical Android/iOS installs, a real
screen reader, a real CDN/reverse proxy, and distribution-trusted signing. rc.4's
fix-specific limitations (rules-module race, non-destructive help retry, footprint
growth) are in `docs/release/known-limitations.md` §rc.4.

Browser compatibility: automated real-browser runs use Chromium 158 (Linux); Firefox/Safari/mobile were not automated (Scenario F Firefox half skipped). The project owner's RC.2 device reports (Android Chrome, Samsung Internet, Bare Browser, desktop browsers) are owner-reported and **do not carry over** to rc.4 because the shared install controller changed; owner re-testing of rc.4 on real devices is the next step.

**Not done:** no merge to `main`, no GitHub Release, no public distribution; the package is signed only with the disposable test key.
