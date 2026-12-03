# Pursae Web App — RC.2 release report

**Candidate:** `0.1.0-rc.2` · **Commit:** `e0a7f20b467ca456ba878f14698f24e082084cd3` · **Tag:** `v0.1.0-rc.2` (annotated) · **Date:** 2026-12-03 · **Verdict:** **RC.2 READY — EXTERNAL VERIFICATION REQUIRED**

Every number, hash and count in this report was copied from a file in this repository. Nothing is retyped from memory and nothing is claimed without a source. Two labels are used throughout:

- **[file]** — the value is read from a named repository file and can be re-checked with one command.
- **[reviewer]** — the check was executed during the independent review session of commit `e0a7f20`; it is described here because it happened, but it is not stored as a log in the tree and must not be confused with [file] evidence.

The machine-generated records are authoritative over prose, including this report: `docs/release/rc2/provenance.json` (artifact identity), `docs/release/rc2/test-results.json` (counts), `docs/release/rc2/waivers.json` (the single known-failing run). Where this report and a generated file could ever disagree, the generated file wins.

---

## 1 Executive summary

**Where rc.1 started.** The `0.1.0-rc.1` package worked as a product but was not a defensible release artifact. An independent audit of that snapshot produced nine findings, all of them about *provability* rather than behaviour: the source had no Git history at all, the published WASM could not be traced to a tag, the build depended on an undeclared local SDK checkout at `/tmp`, the documented `make` flow could not run on a clean machine (no `../pursae`, no Go on `PATH`, no Pursae CLI), and three product behaviours were either misleading or undocumented (a live check that could not distinguish a browser cache from a server cache, a rejected Media Library `?v=` URL reported as a generic invalid image, and an under-documented permanent identity lock). Details and per-finding evidence are in section 2.

**What rc.2 is.** A signed candidate that closes those nine findings with tooling and evidence rather than assertions:

- **The build is pinned and guarded.** `go.mod` declares Go `1.27.1` and `toolchain go1.27.4`; the SDK is pinned to upstream Pursae `v0.6.6` / `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`; `scripts/check-sdk.sh` refuses `build`, `package`, `verify-beta`, `verify-reproducibility` and `verify-package-reproducibility` unless that checkout exists, is at the pinned commit, is clean and is the one `go.work` uses [file: `scripts/check-sdk.sh`, `Makefile`, `docs/release/rc2/evidence/sdk-guard/`].
- **The build is reproducible and the rc.1 artifact is proven.** `make verify-reproducibility` builds `HEAD` twice from two `git archive` copies; `make verify-package-reproducibility` builds and signs the package twice. The published rc.1 WASM was reproduced byte-for-byte (`76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a`) from tag `v0.1.0-rc.1`, independently three times [file: `docs/release/rc2/wasm-provenance.md`, `docs/release/rc2/evidence/verify-package-reproducibility.log`].
- **The candidate is byte-identical to its tag.** The reviewer rebuilt the final package from a fresh `git clone --branch v0.1.0-rc.2` under `env -i` and got `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b`, equal to the `dist/` candidate, with WASM `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` and a verifying signature over content digest `9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389` [file: `docs/release/rc2/provenance.json`; reviewer run].
- **Evidence is generated, not typed.** `make provenance` and `make report-tests` write `provenance.json` and `test-results.json` from the real artifact and real command output; waivers exist only in a tracked file; a sidecar cannot waive itself; exit-code-only harnesses are counted in their own bucket [file: `docs/release/rc2/test-results.json`, `docs/release/rc2/waivers.json`, `scripts/report_tests.py`, `scripts/provenance.py`].
- **All executable checks pass:** 131 Go checks, 80 Node checks and 187 parsed harness checks — 398 passed, 0 failed — plus 9 exit-code-only harness runs (9 ok) and exactly one recorded, explained waiver [file: `docs/release/rc2/test-results.json`].

**Corrections recorded honestly.** Phase C of this release reported that the rc.2 → rc.1 rollback was byte-identical. That was wrong: a stale PID meant the rc.2 server was still answering the comparison. The corrected harness (`scripts/swap-package.sh` now prints `status`/`version` before deactivating) found a real downgrade limitation, which is documented and explicitly waived rather than hidden — see sections 14 and 16.

**What is not closed.** Five external items remain: a physical Android device, an iOS/iPadOS device, a commercial CDN account, a real screen-reader audit, and Pursae Hub distribution signing/review. Nothing in this repository can satisfy them, and rc.2 is a **test-key** signed candidate, not a distribution. Section 17 gives the exact procedure to close each one.

---

## 2 Original independent audit findings (the rc.1 audit)

Audit target: the `0.1.0-rc.1` snapshot (now preserved as tag `v0.1.0-rc.1`, commit `07de00d`). Nine findings, no P0/P1 behaviour defect among them — the package published valid manifests and passed its own suites. The failures were about whether the artifact and the build could be proved.

| ID | Original problem | Why it mattered |
| --- | --- | --- |
| A-01 | **No Git repository, and an upstream commit was reported as the plugin commit.** The project directory had no Git metadata when rc.1 was built; the release record says so itself (`Source identity: No plugin Git repository/commit.`) and the only 40-hex commit it names anywhere is the **upstream SDK** commit, which is a *different* project. `vcs.*` strings are absent from the shipped WASM. | The artifact could not be tied to any source state. [file: `release/rc.1/BETA_RELEASE_REPORT.md` "Source identity" row ("No plugin Git repository/commit") and "Supported host" row (`869ab73…`, labelled upstream); `docs/release/rc2/wasm-provenance.md` §1 ("no VCS stamping … consistent with the project directory having no Git metadata when rc.1 was built")] |
| A-02 | **`go.work` pointed at `/tmp`.** The generated workspace used the ephemeral SDK clone `/tmp/pursae-webapp-upstream`. | The build was only reproducible on the machine and in the directory where that clone still existed. [file: `docs/release/rc2/wasm-provenance.md` §1] |
| A-03 | **The documented `make` flow needed `../pursae` to already exist.** Nothing created or verified it. | A clean machine could not follow the release instructions. [file: `docs/release/rc2/build-environment.md`, variables and bootstrap sections] |
| A-04 | **Go was not on `PATH`, and `go.mod` (`go 1.27.1`) disagreed with `go.work` (`go 1.27.4`).** | Two different Go toolchains were implied, and every documented command failed before it compiled anything. [file: `docs/release/rc2/build-environment.md`, "Go version semantics" and "Go is not on PATH in this environment"] |
| A-05 | **The Pursae CLI was missing.** No version was pinned to `plugin.json`'s `"requires": "0.6.6"`. | Packing and verification depended on an unrecorded local binary. [file: `docs/release/rc2/build-environment.md`, Pursae CLI row and bootstrap step 3] |
| A-06 | **rc.1 WASM provenance was unverifiable.** A naive rebuild did not match, because rc.1 was built without `-trimpath`/`-buildvcs=false` at absolute paths. | The published WASM could not be shown to come from tag `v0.1.0-rc.1`. [file: `docs/release/rc2/wasm-provenance.md` §§1–3] |
| A-07 | **The Publish-tab live check used `cache: 'default'` only, which is misleading.** A stale browser copy and a stale server-side copy were reported as one indistinguishable state. | The administrator could be told "stale" without being told *where*, and the check could not distinguish a browser cache from Pursae Cache or a proxy. [file: `docs/release/manifest-delivery-report.md` "Implemented check" (describes the rc.1 single pass)] |
| A-08 | **Media Library `?v=` URLs were rejected with a misleading error.** Pursae serves a replaced file as `…/file.png?v=<version>`; rc.1 rejected every query and the administrator saw a generic "invalid icon/screenshot". | A real, supported Media Library URL could not be published, and the message pointed at the wrong cause. [file: `release/rc.1/BETA_RELEASE_REPORT.md` §5, "replaced Media Library files with `?v=` are rejected and reported as generic invalid icon"; `docs/release/known-limitations.md` item 5] |
| A-09 | **The permanent application-ID lock was under-documented.** The lock existed and was enforced, but neither the Identity step nor the docs explained that unpublishing does not unlock it, that a moved origin creates a *different* app, or that a scheme/subdirectory change after publication can block republishing. | An administrator could destroy a live app identity on a domain change with no warning. [file: `release/rc.1/BETA_RELEASE_REPORT.md` §5 B-07 "Misleading identity/cache guidance"; `docs/release/known-limitations.md` item 4] |

---

## 3 Resolution of every audit finding

Each finding below records: original problem → root cause → implemented solution → modified files → regression test → verification evidence → status.

### A-01 — No Git history / upstream commit reported as the plugin commit

- **Root cause.** The source tree was distributed as files only; the rc.1 release record states `Source identity: No plugin Git repository/commit.` and falls back to a source hash manifest (`release/rc.1/source-manifest.sha256`), so the only 40-hex commit the release named was the upstream SDK's.
- **Solution.** The audited snapshot is committed as the repository's **first** commit (`07de00d`, tag `v0.1.0-rc.1`); the candidate is committed and annotated-tagged (`e0a7f20`, tag `v0.1.0-rc.2`). `provenance.json` now records the plugin commit, the tag, whether the tag describes `HEAD`, the dirty flag/count, the Git tree id, and separate upstream SDK fields under `upstream`.
- **Modified files.** `docs/release/rc2/provenance.json`, `scripts/provenance.py`, `.gitignore` (keeps `dist/`, `.tools/`, `.build/`, `go.work`, `plugin.wasm` and `*.key` out of the tree).
- **Regression test.** `make provenance` aborts rather than writing a report when the package does not verify, when its `plugin.wasm` differs from the local one, when assets do not match their `plugin.json` digests, or when the version differs from `plugin.json` [file: `Makefile` target `provenance`].
- **Verification evidence.** `provenance.json`: `plugin.commit = e0a7f20b467ca456ba878f14698f24e082084cd3`, `plugin.tag = v0.1.0-rc.2`, `tag_describes_head = true`, `dirty = false`, `dirty_entry_count = 0`, `head_tree_id = bdeb7d21565e547aa380117587ee4deab4830c4a`, `head_archive_sha256 = 18efb3236bac34f188d0e2aa27a049705649a382ecf95294130bcab9add33e5e`; `upstream.commit = 869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` is labelled `"upstream Pursae SDK (different project; not this plugin)"`.
- **Status.** **CLOSED.** The plugin commit is named, tagged and reproducible from a clean clone.

### A-02 — `go.work` pointed at `/tmp`

- **Root cause.** The workspace was hand-made around one ephemeral SDK clone, so an absolute, machine-specific path was baked into the build environment.
- **Solution.** `go.work` is generated, gitignored and built from `PURSAE_SOURCE`, written **exactly as given** (default `../pursae`, i.e. relative to the repository). The pinned upstream checkout is cloned by `make bootstrap` when missing, at `PURSAE_REF = v0.6.6`, and verified at `PURSAE_COMMIT = 869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`.
- **Modified files.** `scripts/bootstrap.sh`, `Makefile`, `.gitignore`, `docs/release/rc2/build-environment.md`.
- **Regression test.** `scripts/check-sdk.sh` guard 4: `go.work` must exist, Go must actually use it (`go env GOWORK` must not be empty/`off`), and `go work edit -json` must list the pinned checkout — otherwise the build dies with the fix. Guard 1–3 add: directory exists, is a Pursae git checkout, `HEAD` equals the pin, tree clean.
- **Verification evidence.** `docs/release/rc2/evidence/sdk-guard/4-go-work-points-elsewhere.log` (refused), `…/3-missing-directory.log` (refused), `…/2-wrong-commit.log` (refused), `…/1-dirty-sdk.log` (refused), `…/0-control-correct-sdk.log` (builds), `…/5-missing-go-work-lint.log` and `…/6-missing-go-work-test.log` (refused with "run `make bootstrap` first"); `docs/release/rc2/evidence/sdk-guard/README.md` tabulates all seven. No tracked **build** file records an SDK path: `go.work` is gitignored and regenerated from `PURSAE_SOURCE` [file: `.gitignore`, `go.work`, `docs/release/rc2/build-environment.md`]. Absolute paths do appear inside evidence logs, because those logs record the command that was actually executed and the directory it ran in.
- **Status.** **CLOSED.**

### A-03 — The documented flow required `../pursae` and nothing created it

- **Root cause.** The Makefile assumed an SDK checkout next door and a CLI on `PATH`; no target owned that setup.
- **Solution.** `make bootstrap` is idempotent and does four things: clone `https://github.com/pursae/pursae.git` at `v0.6.6` when the checkout is missing; verify git repo + pinned commit + clean tree (aborting with expected/actual); build the official CLI into `.tools/bin/pursae` unless `PURSAE` was supplied; write `go.work` with `go 1.27.1`, `toolchain go1.27.4`, `use ( . ../pursae )`. `make doctor` names each blocker and its fix.
- **Modified files.** `scripts/bootstrap.sh`, `scripts/doctor.sh`, `Makefile`, `docs/INSTALLATION.md`, `docs/release/rc2/build-environment.md`.
- **Regression test.** The clean-environment acceptance run deliberately started with **no** `go.work`, **no** `dist/` and **no** SDK checkout, so `make bootstrap` had to exercise the clone path [file: `docs/release/rc2/build-environment.md`, "Clean-environment acceptance run (phase B/C, historical)"].
- **Verification evidence.** Same document's result table: bootstrap cloned and verified `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`, built `Pursae 0.6.6`, wrote `go.work`; `make doctor` passed with 0 warnings.
- **Status.** **CLOSED.**

### A-04 — Go not on `PATH`; `go.mod 1.27.1` vs `go.work 1.27.4`

- **Root cause.** The minimum language version in `go.mod` and the toolchain actually used were recorded in two different places, and the documented commands assumed `go` was resolvable.
- **Solution.** `go.mod` now carries both directives explicitly (`go 1.27.1`, `toolchain go1.27.4`) with a comment explaining them, mirroring upstream `v0.6.6`; `make bootstrap` writes both into `go.work`; every target takes `GO=<absolute path>`, so Go need not be on `PATH`; `make doctor` checks the executable, the version against the minimum and the recommendation, and warns instead of silently building with a different toolchain; `make lint` uses `$(go env GOROOT)/bin/gofmt` guidance when Go is off `PATH`.
- **Modified files.** `go.mod`, `scripts/bootstrap.sh`, `scripts/doctor.sh`, `Makefile`, `docs/release/rc2/build-environment.md`, `docs/release/test-environments.md`.
- **Regression test.** `make doctor` exits non-zero on a wrong Go version; every evidence log in the tree records the explicit absolute Go path that was used, so a build cannot silently fall back to whatever is on `PATH`.
- **Verification evidence.** [file: `go.mod`; `docs/release/rc2/provenance.json` `toolchain.go = "go version go1.27.4 linux/amd64"`, `build.go_minimum_from_go_mod = "1.27.1"`, `build.go_recommended = "1.27.4"`; `docs/release/rc2/evidence/verify-beta.log` and every other log invoke `/home/alha/.local/opt/go1.27.4/bin/go`].
- **Status.** **CLOSED.** Only Go 1.27.4 and Node 24.22.1 were actually exercised; that limit is stated as known-limitation item 13.

### A-05 — Pursae CLI missing / unpinned

- **Root cause.** Packing and verification used a CLI of unknown provenance, while `plugin.json` declared `"requires": "0.6.6"`.
- **Solution.** `make bootstrap` builds the official CLI from the pinned checkout into the gitignored `.tools/bin/pursae` (`CGO_ENABLED=0 go build -buildmode=exe -tags nodynamic -o .tools/bin/pursae ./cmd/wpgo`, the upstream `Makefile` command); `PURSAE` defaults to that absolute project-local path but can be overridden; `make doctor` compares `pursae version` against `plugin.json` `requires`.
- **Modified files.** `scripts/bootstrap.sh`, `scripts/doctor.sh`, `Makefile`, `docs/release/rc2/build-environment.md`.
- **Regression test.** `make doctor` fails when the CLI is missing or its version does not satisfy `requires`.
- **Verification evidence.** `provenance.json`: `toolchain.pursae_cli = "Pursae 0.6.6"`, `toolchain.pursae_cli_file = ".tools/bin/pursae"`, `toolchain.pursae_cli_sha256 = 4bf5373ed277aba4e06b8b1d26624a03ad07bbe41c1ef60b42c203adbd736bed`; `plugin.json` `"requires": "0.6.6"`; every pack/verify line in `rc2/evidence/verify-beta.log` runs `.tools/bin/pursae`.
- **Status.** **CLOSED.**

### A-06 — rc.1 WASM provenance unverifiable

- **Root cause.** rc.1 was compiled *without* `-trimpath` and *without* VCS stamping, at the absolute plugin path and with the SDK at `/tmp/pursae-webapp-upstream`. A rebuild elsewhere changes embedded strings, section sizes and the build id, so no naive rebuild can match.
- **Solution.** Two separate questions are answered separately: (a) *rc.1 provenance* is proven by rebuilding the tag content with an `-overlay` that presents the tagged files at the original absolute plugin path, with the same read-only SDK path, `-buildvcs=false` and no `-trimpath`; (b) *future builds* are made path-independent with `-trimpath -buildvcs=false`, which are recorded as the only extra flags over the official CLI command.
- **Modified files.** `Makefile` (`WASM_FLAGS`), `scripts/reproducibility.sh`, `scripts/package-reproducibility.sh`, `docs/release/rc2/wasm-provenance.md`, `docs/release/rc2/build-environment.md`.
- **Regression test.** `make verify-reproducibility` extracts `git archive HEAD` into two different absolute directories, regenerates a private `go.work` for each, clears `GOFLAGS`, sets `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0`, refuses a copy that already contains `plugin.wasm`, and exits non-zero on any hash difference. `make verify-package-reproducibility` does the same for the signed package.
- **Verification evidence.** rc.1: `76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a`, 7,827,424 bytes, reproduced by the implementer, independently by the reviewer and independently by the auditor [file: `docs/release/rc2/wasm-provenance.md` §2]. The two isolated causes are quantified: different path → `cea4b42b30edd6254ccf61cbeae3c4110ff695a53d230ebadd81662d8b8279c4` (7,827,556 bytes); VCS stamping on → `2eaa202e0626e78da51e6182559e1f333c48827492970e9c7cc9b2364f2d85be` (7,827,593 bytes).
- **Status.** **CLOSED.**

### A-07 — Live check `cache: 'default'` was misleading

- **Root cause.** One request per URL with the browser's normal cache conflates "my browser has an old copy", "Pursae Cache has an old copy" and "a proxy/CDN has an old copy", and a single stale answer cannot be attributed.
- **Solution.** The check now requests each public page and manifest URL twice: once with the normal HTTP cache, once with `cache: 'no-cache'` (revalidation with the origin and any intermediary, **no** cache-buster query string). The two passes are condensed into exactly one accessible outcome row — normal, browser cache, server cache, inconsistent, no link, undetermined — plus the response cache headers of both passes as escaped text. The browser-side validator is bound to the same Media Library rule the server enforces.
- **Modified files.** `assets/js/admin-live-check.js`, `assets/js/admin.js`, `assets/js/admin-experience.js`, `admin_ui.go` (published snapshot only), `docs/release/manifest-delivery-report.md`, `docs/release/cache-compatibility.md`, `docs/INSTALLATION.md`.
- **Regression test.** `tests/live-check.test.mjs`: classification (a) normal and fresh both match; (b) stale normal + fresh match → browser cache; (c) two stale responses → server-side cache only *as a possibility*; (d) answering endpoint with no link in either pass reported separately; (e) an unreadable fresh response cannot become a cache verdict; (f) **normal ok but fresh stale is reported as inconsistent, not as "both stale"**; plus "the fresh pass revalidates the snapshot URLs and adds no query string" and "cache headers are shown as escaped text and never as markup" [file: `docs/release/rc2/evidence/verify-beta.log`, Node suite lines].
- **Verification evidence.** [file: `docs/release/rc2/evidence/live-check-node.log` (7 rows, 8 same-origin requests), `docs/release/rc2/evidence/live-check-plain-media.log`, `docs/release/rc2/evidence/live-check-versioned-media.log`, `docs/release/rc2/evidence/stock-cache.log` (3 scenarios: a warmed page hides the link, then the core cache flush makes **the same URL** serve the linked manifest), `docs/release/rc2/evidence/tls-matrix.log` (23 cases incl. the cache-recovery extension)].
- **Status.** **CLOSED.** The remaining, honest limitation is that no `v0.6.6` host API lets a WASM plugin purge the page cache (known-limitation item 1); the check detects and attributes the stale copy instead of hiding it.

### A-08 — Media Library `?v=` URLs rejected with a misleading error

- **Root cause.** The server-side validator rejected every query string; Pursae's own Media Library appends exactly one `?v=<file version>` to a replaced file's URL and shows it to the administrator, so the plugin rejected a URL the host itself produced and reported it as a generic invalid image.
- **Solution.** `config.Upload` accepts either no query or exactly **one** `v` parameter whose raw value matches `^[A-Za-z0-9._-]{1,40}$`, checked on `RawQuery` (so `%76=1`, `V=1`, `v=1&v=2`, `?v=`, bare `?`, `?v` and any other parameter still fail), and **keeps** the version in the normalised URL. `config.MIME` ignores `?`/`#` before reading the extension. One shared browser validator (`assets/js/media-url.js`) is used by the picker, the preview and the live check; the uploads prefix and REST base come from the server-rendered layout, so a subdirectory install works. Go was tightened to reject decoded whitespace/control characters so both implementations agree exactly.
- **Modified files.** `internal/config/config.go`, `assets/js/media-url.js` (new), `assets/js/admin.js`, `assets/js/admin-experience.js`, `assets/js/admin-live-check.js`, `admin_ui.go` (`layoutFor` + `data-pwa-*`), `main.go` (script dependencies), `tests/fixtures/media-urls.json` (new), `internal/config/media_urls_test.go` (new), `tests/media-url.test.mjs`, `tests/live-check.test.mjs`, `admin_ui_test.go`, `docs/release/rc2/media-url-handling.md`, `docs/release/known-limitations.md`.
- **Regression test.** One vector file, 45 cases (11 accept / 34 reject), executed by **both** implementations: `internal/config/media_urls_test.go` and `tests/media-url.test.mjs`; a divergence in either side fails its own suite. `TestUploadMediaVersionQuery` (37 table cases) and `TestMediaVersionSurvivesNormalizeAndBuild` pin the server rule; `TestUploadRejectsWhitespaceAndControlCharacters` pins the tightening; `TestAdminScreenRendersSiteLayout` / `TestAdminScreenLayoutRejectsUnusableSiteURL` pin the rendered layout for root, `/sub` and `/sub/`; `tests/live-check.test.mjs` runs the same accept/reject list through the live check's image gate.
- **Verification evidence.** [file: `tests/fixtures/media-urls.json` (`"cases"`: 45, 11 accept / 34 reject); `docs/release/rc2/evidence/upgrade-media-replace.log` (real replacement: `old_url` → `new_url` with `?v=`, `version_query_in_manifest`, manifest published); `docs/release/rc2/evidence/live-check-versioned-media.log` (real-engine check accepts the versioned image); `docs/release/rc2/evidence/subdirectory-probe.log`].
- **Honest scope note.** The subdirectory probe could not exercise the rendered admin page on this host: it reports `subdirectory_home_served: false` and 404 for the `/sub` prefix on Pursae `v0.6.6`, and the record says so. The subdirectory path is therefore covered by the Go layout tests and by two subdirectory vectors in the shared fixture file, not by an end-to-end admin page under a prefix. This is stated as recorded, not upgraded into a pass.
- **Status.** **CLOSED** for root-relative and subdirectory-url handling and for the `?v=` contract; **NOT TESTED end-to-end on a host that actually serves a subdirectory install** (see section 17's note on what remains unverified).

### A-09 — Permanent identity lock under-documented

- **Root cause.** The lock is a deliberate product rule (`s.Live = &app; s.Identity = app.ID` on first publication; every later draft re-applies it), but the UI and docs did not explain the consequences: unpublish does not unlock; a host/scheme change keeps the stored paths but creates a *different* browser app; a subdirectory change after publication makes the manifest answer `503 web_app_invalid` with no in-UI repair.
- **Solution.** The Identity step explains the lock and the domain-change consequences in both languages next to the field; `docs/release/rc2/identity-and-migration.md` documents, claim by claim, what is verified in the core and plugin source, what is inferred from the browser manifest rule, what unpublish/deactivate/update/delete do to the stored option, which migration mechanisms the core offers (`siteurl`/`home`, `pursae search-replace`), and that no identity migration is implemented in this release. Known-limitations item 4 links to it.
- **Modified files.** `admin_ui.go`, `identity_test.go`, `docs/release/rc2/identity-and-migration.md`, `docs/release/known-limitations.md`, `docs/INSTALLATION.md`.
- **Regression test.** `TestDraftSavesAfterPublicationKeepIdentityAndLiveState`, `TestDraftIdentityChangeAfterPublicationIsIgnoredAndManifestStable`, `TestPublishKeepsLockedIdentity`, `TestStaleAdminFormDoesNotOverwriteDraft`, and `TestIdentityHelpExplainsDomainChange` (asserts the rendered help text). The identity suite is part of the 131 Go checks in `test-results.json`.
- **Verification evidence.** [file: `docs/release/rc2/identity-and-migration.md`; `docs/release/rc2/evidence/verify-beta.log` ("go test ./..." ok for both packages); `docs/release/known-limitations.md` item 4].
- **Status.** **CLOSED** as documentation and regression coverage. The product behaviour is unchanged by design; no identity reset or migration was added.

### Correction to phase C (recorded, not hidden)

Phase C reported the rc.2 → rc.1 rollback as byte-identical. **That claim was wrong.** The swap script deactivated the plugin but a stale server PID kept answering, so the comparison compared rc.2 with rc.2. `scripts/swap-package.sh` now prints `status` and `version` **before** deactivating, the whole rc.1 → rc.2 → rc.1 → rc.2 cycle was re-run, and the corrected comparison found a real difference: after rc.2 publishes a replaced Media Library file (`?v=`), rc.1 serves `503 web_app_invalid` for that manifest even though the stored option is byte-identical. This is now known-limitation item 12, documented in `docs/release/upgrade-and-rollback.md`, proven recoverable in `rc2/evidence/upgrade-rollback-recovery.log`, and recorded as the release's single waiver in `docs/release/rc2/waivers.json`.

---

## 4 Git and versioning

The repository has exactly six commits and two annotated tags. There is **no earlier history**: `07de00d` is the first commit, created when the audited rc.1 snapshot was committed.

| Commit | Date (+0300) | Subject | Tag |
| --- | --- | --- | --- |
| `07de00d` | 2026-12-03 11:55:24 | Pursae Web App 0.1.0-rc.1 audited source snapshot | **`v0.1.0-rc.1`** (annotated) |
| `7e66fd0` | 2026-12-03 11:55:24 | Preserve rc.1 release records | — |
| `2adf4d5` | 2026-12-03 12:20:14 | Live check fresh pass, Media Library `?v=` support, identity docs | — |
| `5b97179` | 2026-12-03 12:30:36 | Reproducible build tooling and rc.1 WASM provenance | — |
| `1538d16` | 2026-12-03 12:53:24 | Prepare 0.1.0-rc.2 candidate: version, evidence tooling, harness runs | — |
| `e0a7f20` | 2026-12-03 13:29:35 | Fix independent audit findings for 0.1.0-rc.2 | **`v0.1.0-rc.2`** (annotated) |

**Candidate identity** [file: `docs/release/rc2/provenance.json`]:

| Field | Value |
| --- | --- |
| Version | `0.1.0-rc.2` |
| Commit | `e0a7f20b467ca456ba878f14698f24e082084cd3` |
| Tag | `v0.1.0-rc.2`, `tag_describes_head: true` |
| Dirty | `false`, `dirty_entry_count: 0` |
| Git tree id (`HEAD`) | `bdeb7d21565e547aa380117587ee4deab4830c4a` |
| `git archive HEAD` sha256 | `18efb3236bac34f188d0e2aa27a049705649a382ecf95294130bcab9add33e5e` |
| Working-tree sha256 | `84995b19e31231718bff964c7a5cb72fef2e80777727a727df3b472fecfc3226` (146 files) |
| Build-inputs sha256 | `5fe2cab6b5b11079d79e07d8dcb364fd10c2376dbddac0007ec06c979477a396` (15 files) |
| Provenance generated | `2026-12-03T10:29:44Z` |

The build-input set is explicit in `provenance.json` (`build_inputs_files`): the three root `.go` files, `internal/config/config.go`, `main.go`, the seven `assets/` files, `plugin.json`, `readme.md` and `go.mod` — 15 files. Docs, evidence, scripts, tests, `plugin.wasm` and `go.work` are deliberately excluded, with the reason recorded in `build_inputs_note`.

**Repository state at the time of writing (disclosed, not tidied).** Two commits matter and they must not be confused:

| Commit | Tag | Role |
| --- | --- | --- |
| `e0a7f20b467ca456ba878f14698f24e082084cd3` | **`v0.1.0-rc.2`** (annotated) | the **candidate**: the source state the artifact was built from |
| `b7270e2c766e1ff41cd9475801c0ab75a9be9a30` | none | the **record**: this report, the regenerated `provenance.json`/`test-results.json`, the re-run `verify-reproducibility` evidence and `release/rc.2/` (preserved package, key, `SHA256SUMS`) |

The second commit changes **none** of the 15 build inputs recorded in `provenance.json` (`git diff --name-only e0a7f20 b7270e2 -- <build_inputs_files>` is empty), so `provenance.json`'s `plugin.commit = e0a7f20…` still describes the artifact exactly, and `build_inputs_sha256 = 5fe2cab6…a396` is unchanged between the two commits. The earlier, superseded provenance record (commit `1538d16`, `dirty: true`, 96 dirty entries) was replaced by the clean-tagged one in `b7270e2`; nothing in this repository still carries the dirty-tree record.

---

## 5 Toolchain

[file: `docs/release/rc2/provenance.json` `toolchain`/`build`/`host`, `docs/release/rc2/build-environment.md`, `make doctor` table]

| Component | Minimum | Used for this candidate | Source |
| --- | --- | --- | --- |
| Go | `1.27.1` (`go.mod`) | **`go1.27.4`** (`go version go1.27.4 linux/amd64`) | `provenance.json`; `go.mod` |
| Node.js | major `20` (`make doctor`) | **`v24.22.1`** | `provenance.json`; `build-environment.md` |
| Pursae host | exactly `0.6.6` (`plugin.json` `requires`) | **`Pursae 0.6.6`** | `provenance.json`; `plugin.json` |
| Pursae SDK checkout | tag `v0.6.6` = `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` | same, clean | `provenance.json` `upstream` |
| Python 3 | not gated | **`3.14.10`** | `provenance.json` |
| Build host | Linux amd64 | `Linux-7.3.5-2-cachyos-x86_64-with-glibc2.44`, kernel `#1 SMP PREEMPT_DYNAMIC Fri, 20 Nov 2026 19:34:15 +0000` | `provenance.json` `host` |
| git / GNU Make | distribution versions | git 2.56.1, GNU Make 4.4.1 | `build-environment.md` (`make doctor`) |

Build environment recorded in `provenance.json`: `GOOS=wasip1`, `GOARCH=wasm`, `CGO_ENABLED=0`, `GOFLAGS=""`, command `go build -trimpath -buildvcs=false -buildmode=c-shared`, with `extra_flags_vs_official_cli: ["-trimpath", "-buildvcs=false"]` and the official CLI command (`go build -buildmode=c-shared`, `wpgo/internal/plugins/pkgtool/scaffold.go`) quoted next to it.

**Limit.** Only Go 1.27.4 and Node 24.22.1 were exercised; other versions satisfying the declared minimums are untested (known-limitation item 13). The CLI is not on `PATH` by design in this environment: every target takes `GO=<absolute path>`.

---

## 6 Permanent dependency configuration

The dependency setup is now declarative, committed and enforced — not remembered.

| Control | Content | Effect |
| --- | --- | --- |
| `go.mod` | `go 1.27.1` (unchanged minimum), `toolchain go1.27.4` (added, with a comment pointing at upstream), `require wpgo v0.0.0` | Records both the minimum and the toolchain actually used; mirrors upstream `v0.6.6`. |
| `plugin.json` | `"version": "0.1.0-rc.2"`, `"requires": "0.6.6"` | Package version and host minimum; `make package`/`verify` read the version from this file, never from a variable a human types. |
| `Makefile` pins | `PURSAE_COMMIT ?= 869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`, `PURSAE_REF ?= v0.6.6`, `PURSAE_REPO ?= https://github.com/pursae/pursae.git`, `PURSAE_SOURCE ?= ../pursae`, `PURSAE ?= $(CURDIR)/.tools/bin/pursae`, plus `GO_MIN` (read from `go.mod`), `GO_RECOMMENDED ?= 1.27.4`, `NODE_MIN_MAJOR ?= 20`, `NODE_RECOMMENDED ?= 24.22.1` | One place for the pin; every value is exported to the scripts, and `PURSAE_IS_DEFAULT` tells bootstrap whether it must build the CLI. |
| `go.work` | generated, gitignored: `go 1.27.1`, `toolchain go1.27.4`, `use ( . ../pursae )` | Go resolves the plugin against the pinned checkout, and the path stays relative to the repository. |
| `scripts/check-sdk.sh` | four hard guards: directory exists and is a Pursae git checkout; `HEAD` equals the pin; tree clean; `go.work` exists, is active and lists that checkout | `build`, `package`, `verify-beta`, `verify-reproducibility`, `verify-package-reproducibility` cannot compile against the wrong SDK. Failure prints the fix and exits non-zero. |
| `scripts/pack.sh` | builds into `.build/repro/dist/` first; identical bytes keep the existing `dist/` file; different bytes abort with both hashes; `FORCE=1` replaces deliberately; a read-only artifact is always refused | A candidate is never silently rewritten, and a preserved release artifact cannot be clobbered. |
| `.gitignore` | `/dist/`, `/.tools/`, `/.build/`, `/go.work`, `/go.work.sum`, `*.key`, `/plugin.wasm`, `/release/**/*.zip`, `__pycache__/`, `*.pyc` | No private key, no local toolchain path, no built artifact in the source tree. |
| `scripts/provenance.py` | reads the artifact, the package and the Git state; asserts before writing | Report values are measurements; `build_inputs_files`, asset digests and zip timestamps are derived, not typed. |
| `scripts/report_tests.py` + `docs/release/rc2/waivers.json` | sidecars must contain exactly the keys the runner writes; waivers only from the tracked file; exit-code-only runs counted separately; a waiver naming no recorded run is an error | A failing run cannot be hidden by editing a sidecar, and waiving is visible. |

**Negative evidence for the guards** [file: `docs/release/rc2/evidence/sdk-guard/`]: 7 cases (`0-control-correct-sdk`, `1-dirty-sdk`, `2-wrong-commit`, `3-missing-directory`, `4-go-work-points-elsewhere`, `5-missing-go-work-lint`, `6-missing-go-work-test`), each with its exact command, full output and exit code. **Package guard** [file: `docs/release/rc2/evidence/package-guard/`]: 5 cases (`0-first-build`, `1-identical-bytes-keep-file`, `2-different-bytes-refused`, `3-force-replaces`, `4-read-only-artifact-refused`); case 2 refused with exit 2 and kept the differing build in `.build/`, case 4 refused even with `FORCE=1`.

---

## 7 Clean environment build results

There are two distinct clean-environment runs and they must not be mixed up:

**(a) Tooling acceptance run at base commit `2adf4d5`** [file: `docs/release/rc2/build-environment.md`, "Clean-environment acceptance run (phase B/C, historical)"]. A throwaway clone in a different directory at plugin `HEAD = 2adf4d5`, no `go.work`, no `dist/`, no SDK checkout, every command under `env -i HOME=$HOME PATH=/usr/bin:/bin`. These values predate the phase-D fixes and are **not** the rc.2 artifact; the document labels them historical for that reason.

| Step | Result |
| --- | --- |
| `make bootstrap` | cloned `v0.6.6` into `../pursae`, verified `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`, built `Pursae 0.6.6`, wrote `go.work` |
| `make doctor` | all checks passed, 0 warnings |
| `make build` | exit 0; `plugin.wasm` `68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d`, 7,812,697 bytes |
| `make lint` | exit 0 |
| `make test` | Go `ok` both packages; Node 31 tests / 31 pass / 0 fail |
| `make package verify` | ZIP `c4059d81f626169b59d8a447d69ad34497430629ba7a775c23355748fe5d437a`; `signature OK, digest b91940239d48b66ebb5a3ac35c23ab8f1290b7978d1afeb3f06aa60e7b1a4b9a` — signed with a **throwaway key generated only for that run**, so these are *not* the candidate's numbers |
| `make verify-reproducibility` | both archive copies → `68f0abaa…931d` (7,812,697 bytes): PASS |
| `make verify-beta` | exit 0; all seven `tests/release/package_check.py` scenarios behaved as required |
| `make clean`, then rebuild | same ZIP `c4059d81…437a` |

**(b) Final candidate, `v0.1.0-rc.2` = `e0a7f20`** [file: `docs/release/rc2/build-environment.md`, "Final rc.2 clean build (after the phase-D fixes)"]. The reviewer built from a fresh `git clone --branch v0.1.0-rc.2` in a separate scratch directory outside this repository under an `env -i` clean shell and obtained `sha256 b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` — **byte-identical to the `dist/` candidate** — with WASM `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` and a verifying signature over digest `9e582d58…5389` [reviewer run; the same three values are recorded in `provenance.json`, in `rc2/evidence/verify-package-reproducibility.log` and in the table above]. `provenance.json` was then regenerated from that clone and reports `tag = v0.1.0-rc.2`, `tag_describes_head = true`, `dirty = false`, `dirty_entry_count = 0`.

The earlier run (a) shows the tooling works from nothing on a clean machine; run (b) shows the *published* candidate is what the tag builds. The difference between the two wasm hashes is expected and documented: phase D changed build inputs after `2adf4d5` (see sections 8 and 9).

---

## 8 WASM reproducibility

**Method.** `make verify-reproducibility` extracts `git archive HEAD` into two different absolute directories (`.build/repro/a`, `.build/repro/b`), refuses a copy that already contains `plugin.wasm`, regenerates a private `go.work` per copy, clears `GOFLAGS`, sets `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0`, builds with `-trimpath -buildvcs=false -buildmode=c-shared`, and compares the two SHA-256 values. It builds **committed HEAD** and refuses to pretend an uncommitted tree was built: uncommitted changes are reported and ignored.

| Run | Source | Result | File |
| --- | --- | --- | --- |
| wasm reproducibility | `HEAD e0a7f20b467ca456ba878f14698f24e082084cd3` (tag `v0.1.0-rc.2`) | `a: 32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` (7,818,462 B), `b:` identical, **PASS** | `rc2/evidence/verify-reproducibility.log` |
| package reproducibility | this tree at phase D | `a`/`b`: wasm `3233…61cf`, zip `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` (2,320,289 B); in-tree package `b8529643…947b`; **PASS** | `rc2/evidence/verify-package-reproducibility.log` |
| clean tagged clone | `git clone --branch v0.1.0-rc.2`, `env -i` | zip `b8529643…947b`, wasm `3233…61cf`, signature OK — equal to `dist/` | [reviewer]; `provenance.json` |
| superseded intermediate | `HEAD 2adf4d5` (pre-phase-D) | `a`/`b`: `68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d` (7,812,697 B) | `docs/release/rc2/wasm-provenance.md` §5 (marked historical) |
| cross-path check | original checkout, `.build/repro/a`, `.build/repro/b`, two copies of the working tree | same wasm hash from all of them | `rc2/evidence/verify-reproducibility.log`, `rc2/evidence/verify-package-reproducibility.log` |

**Reading the wasm hashes correctly.** The **candidate** hash is `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` (7,818,462 bytes). It is recorded in `provenance.json`, produced by both archive copies in `rc2/evidence/verify-reproducibility.log`, produced twice more with the signature in `rc2/evidence/verify-package-reproducibility.log`, and produced once from the clean tag clone [reviewer]. `68f0abaa…931d` (7,812,697 bytes) is the **superseded** intermediate build of `2adf4d5`, kept in `wasm-provenance.md` as history and explicitly marked as not the rc.2 artifact. Phase D added `assets/js/media-url.js` and changed `admin.go`, `admin_ui.go`, `main.go` and `internal/config/config.go`, all of which are build inputs (`build_inputs_sha256 = 5fe2cab6…a396`), so the wasm necessarily changed.

**rc.1 provenance (independent of the above).** The published rc.1 WASM (`76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a`, 7,827,424 bytes) was reproduced byte-for-byte by rebuilding the tag content overlaid at the original absolute path with the read-only SDK at `/tmp/pursae-webapp-upstream`, `-buildvcs=false`, no `-trimpath`. Three independent parties reached the same hash: the implementer, the reviewer and the independent auditor [file: `docs/release/rc2/wasm-provenance.md` §2].

**Verdict.** Determinism is demonstrated, not asserted: identical bytes from independent directories, independent SDK clones and the official CLI with `GOFLAGS` set [file: `wasm-provenance.md` §4, CLI parity]. `-ldflags="-s -w"` is deliberately **not** used, because the official CLI does not use it.

---

## 9 rc.1 vs rc.2 binary comparison

| Artifact | rc.1 (`v0.1.0-rc.1`, `07de00d`) | rc.2 (`v0.1.0-rc.2`, `e0a7f20`) | Source |
| --- | --- | --- | --- |
| Signed ZIP sha256 | `7869c535ee2db29e7a2d0e14ff6ff896affea542a47bbc95a29e80fd6a12a4c0` | `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` | `release/rc.1/SHA256SUMS`, `release/rc.2/SHA256SUMS` |
| ZIP size | 2,313,319 bytes | 2,320,289 bytes | `release/rc.1/BETA_RELEASE_REPORT.md` §10, `provenance.json` (`artifact.package.size`) |
| `plugin.wasm` sha256 | `76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a` | `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` | `release/rc.1/SHA256SUMS`, `release/rc.2/SHA256SUMS` |
| WASM size | 7,827,424 bytes | 7,818,462 bytes | `wasm-provenance.md` table, `provenance.json` |
| Signing key | rc.1 alpha key (`dist/alpha-signing.pub`, 45 bytes) | new rc.2 test key (`2f9244596d6b200282ca2ffb74f007bb51410e1601799dce54e3f6eefc9cd534`) | `release/rc.1/alpha-signing.pub`, `release/rc.2/SHA256SUMS` |
| Content digest | `c49f6a1d7f7cb24ae0202c49c60b4e07dec377c43bd572c820a355adc8872cda` | `9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389` | `release/rc.1/BETA_RELEASE_REPORT.md`, `provenance.json` |
| Build flags | official CLI command only: no `-trimpath`, no `-buildvcs=false`, absolute paths embedded | official CLI command **plus** `-trimpath -buildvcs=false` | `wasm-provenance.md` §§1–4 |

**Why the bytes differ — two independent causes, both deliberate:**

1. **Source changes.** After the audited rc.1 snapshot (`07de00d`) the tree gained `7e66fd0` (rc.1 release records only), then live-check fresh pass, Media Library `?v=` support and identity documentation (`2adf4d5`); reproducible build tooling (`5b97179`); the rc.2 candidate preparation (`1538d16`); and the independent-audit fixes (`e0a7f20`, which added `assets/js/media-url.js` and touched `admin.go`, `admin_ui.go`, `main.go` and `internal/config/config.go`). The rc.2 wasm is 8,962 bytes **smaller** and the signed ZIP 6,970 bytes **larger** than rc.1. The size difference is not itself a claim; both causes below are measured separately:
2. **Build flags.** rc.1 was built without `-trimpath` and without `-buildvcs=false`, so it embeds absolute source paths and path-dependent metadata (this is the measured contributor to the size/hash change, not a property of the rc.2 code): 511 GOROOT path strings (`/home/alha/.local/opt/go1.27.4/src/...`), the plugin path `/home/alha/Projects/denemelik/pursae-extension/...`, the SDK path `/tmp/pursae-webapp-upstream/...`, and no `vcs.*` strings. rc.2 embeds none of that. The magnitude of that effect is measured directly on rc.1's own source: building the same tag at a longer path adds 132 bytes and changes the hash to `cea4b42b30edd6254ccf61cbeae3c4110ff695a53d230ebadd81662d8b8279c4` (7,827,556 bytes); turning VCS stamping on gives `2eaa202e0626e78da51e6182559e1f333c48827492970e9c7cc9b2364f2d85be` (7,827,593 bytes) [file: `wasm-provenance.md` §3].

**Not a regression.** `-trimpath` and `-buildvcs=false` remove build-path and VCS metadata only; they do not change compilation semantics, and the module keeps the same runtime/ABI under the same Pursae `v0.6.6` host. The rc.2 package was installed and exercised on that host (sections 15 and 16), which is consistent with that claim but is not a substitute for it.

**Note on the preserved artifacts.** `dist/pursae-web-app-0.1.0-rc.1.zip` and `release/rc.1/*` are read-only and unchanged; `make package` refuses to overwrite a read-only artifact, so an accidental rebuild carrying the rc.1 version string cannot clobber the preserved download [file: `docs/release/rc2/evidence/package-guard/4-read-only-artifact-refused.log`].

---

## 10 Manifest diagnostics

The diagnostics answer one question an administrator actually has: *what did a public visitor receive?* They are rendered in the Publish tab from the **published** snapshot only (never the draft), and they never change state.

**Two passes, one outcome row.** Each public page and manifest URL is fetched twice: normal HTTP cache, then `cache: 'no-cache'` revalidation — no cache-buster query is added, because a different URL would prove nothing about the URL visitors use. The pair is reduced to exactly one accessible row: `normal`, `browser cache`, `server cache`, `inconsistent` (normal ok but fresh stale), `no link` (endpoint answers in both passes while the HTML links no manifest), or `undetermined` (a network error, non-200 response, unusable manifest or a check limit stopped one pass). Response cache headers from both passes are shown as escaped text.

**What is checked, per row family** [file: `assets/js/admin-live-check.js`]:

- public HTML: status, HTML content type, inert parse in a detached `<template>`, `rel` token split, `<base href>` honoured, the link must resolve exactly to the published manifest URL, exactly one link, foreign/duplicate/missing/broken link reported distinctly;
- manifest: separate fetch even when the HTML is stale, typed JSON, structural comparison of the owned fields (`id`, `name`, `short_name`, `description`, `start_url`, `scope`, `display`, `orientation`, theme/background, `lang`, `dir`, `icons`, `screenshots`, `prefer_related_applications`, `categories`, `shortcuts`), plus screenshot labels;
- images: from the published snapshot only, must resolve under that site's uploads prefix, HTTP status, image MIME, magic bytes, PNG IHDR / JPEG SOF dimensions, declared size and range, optional decode consistency, count and byte caps;
- withdrawal: a clean 404 distinguished from a cached page still linking the removed manifest;
- bounds: 20,000 ms total deadline, 5,000 ms per request, 512 KiB page, 256 KiB manifest, 1,536 KiB per image, 15 images, 6 MiB total image bytes, 60 rows — a hostile or broken page cannot grow the report [file: `assets/js/admin-live-check.js`, `LIMITS`].

**Security properties of the check** (unchanged from rc.1, re-verified by the independent audit): anonymous same-origin requests, `credentials:'omit'`, `redirect:'error'`, no arbitrary URL input, no server-side fetch, no new permission; plain HTTP is refused off loopback and runs only as a loopback diagnostic; the panel never claims native installation.

**Measured behaviour** [file: `docs/release/rc2/test-results.json`]:

| Run | What it proves | Checks |
| --- | --- | --- |
| `live-standard` | standard publish flow on a fresh stock fixture | 19 HTTP assertions |
| `live-stale` | a stale form cannot overwrite the newer draft or the published bytes | 5 |
| `live-withdraw` | publish/withdraw confirmation flow | 5 |
| `live-subscriber` | subscriber-role account is denied admin setup | 2 |
| `live-check-node` | shipped module in headless Chromium 158: 7 live-check rows, 8 same-origin requests | 1 run |
| `live-check-plain-media` | second fixture whose media URLs carry no `?v=`: both passes accept them | 1 run (9 requests) |
| `live-check-versioned-media` | rc.2 package publishing a Media Library `?v=` image | 1 run |
| `tls-matrix` | 23-case live-check matrix through the loopback HTTPS reverse proxy, incl. the cache-recovery extension (partial upload, proxy-cached configuration A, purge to B, withdrawal before/after purge) | 23 scenarios |
| `stock-cache` | real Pursae Cache: a warmed page hides the link, then the **core** cache flush makes the same URL serve the linked manifest | 3 scenarios |
| `stock-cache-prepare` | precondition run that warms the homepage before publishing | 19 |
| `browser` | installability diagnostics after a cache flush | 8 |
| `axe` | axe-core 4.14.1, 6 admin pages (steps 0–5), wcag2a/2aa/21aa/22aa on `#pwa-admin-screen` | 6 pages |
| `admin-browser` | full admin workflow against a fresh fixture, headless Chromium 158 | 17 |

**What the diagnostics do not do.** They cannot purge a cache (no `v0.6.6` host API for a WASM plugin), and they are public-response evidence, never installation evidence. Both limits are stated in the UI copy and in known-limitation item 1.

---

## 11 Media URL handling

**The contract** [file: `internal/config/config.go`, `docs/release/rc2/media-url-handling.md`]. An icon or screenshot URL is accepted if it has either no query, or exactly one `v` parameter whose raw value matches `^[A-Za-z0-9._-]{1,40}$`. The check runs on `RawQuery`, never on a decoded form, so `%76=1` cannot become `v=1`; the parameter must appear once (`v=1&v=2` fails), the name is case-sensitive (`V=1` fails), and a bare `?` (`ForceQuery`) or empty value fails. The version is **kept** in the normalised URL — stripping it would point at a different version of the file — while the rest of the URL is normalised exactly as before (path only, escaped, no fragment, no credentials). `config.MIME` ignores `?`/`#` before reading the extension, so a versioned `.png` still yields `image/png` in the manifest. Everything else still fails with the existing codes: multiple/unknown parameters (`?auth=`, `?X-Amz-Signature=`, `?token=`), external origins (distinct `invalid_image_origin`), protocol-relative URLs, `javascript:`/`data:`, credentials, fragments, traversal, encoded `%2f`, backslashes, non-PNG/JPEG.

**Why this rule.** Pursae's Media Library builds every attachment URL with `uploadURL`, appending `?v=<file version>` when the file has a version (base-36 milliseconds), shows that URL to the administrator, and serves a non-matching version as `public, no-cache` while a matching one is `immutable`. So the URL is real, single, well-formed, and cannot be normalised away [file: `docs/release/rc2/media-url-handling.md`, evidence table over `../pursae`].

**One rule, two implementations, pinned by one fixture.** `assets/js/media-url.js` is the single browser validator, created from the site layout the server renders on `#pwa-admin-screen` (`data-pwa-home`, `data-pwa-uploads`, `data-pwa-rest`); the picker/upload/icon generation, the live preview and the live check's image gate all use it, and `main.go` declares it as a script dependency so it cannot be dropped. `tests/fixtures/media-urls.json` holds **45 vectors (11 accept, 34 reject)**, whose expected values are the actual output of the Go validator, and both `internal/config/media_urls_test.go` and `tests/media-url.test.mjs` run every one of them — a divergence in either implementation fails its own suite. One Go behaviour was tightened to agree: decoded whitespace and control characters are rejected (`TestUploadRejectsWhitespaceAndControlCharacters`), because a browser URL parser would silently strip a raw tab/newline.

**Measured end to end.** A real replacement on a disposable fixture: the Media Library replace form was posted for `icon192.png`, the returned `source_url` carried `?v=mx7esi4w`, that URL was selected in Branding and published; the published manifest contained `/wp-content/uploads/2026/12/icon192.png?v=mx7esi4w`, the served bytes matched the upload, the response was `Cache-Control: public, max-age=31536000, immutable`, and the real-engine live check accepted it [file: `rc2/evidence/upgrade-media-replace.log`, `rc2/evidence/live-check-versioned-media.log`].

**Subdirectory installs.** `admin_ui.go`'s `layoutFor` derives the uploads prefix and REST base from the configured site URL with the same prefix rule the live check uses, so `https://host/sub` gets `/sub/wp-content/uploads/` and `/sub/wp-json/wp/v2/media`; an unparseable site URL renders empty attributes and the scripts stay in their no-JavaScript mode instead of guessing the root. Pinned by `TestAdminScreenRendersSiteLayout` (root, `/sub`, `/sub/`, loopback) and `TestAdminScreenLayoutRejectsUnusableSiteURL`. The recorded end-to-end probe on this host could not serve a subdirectory (`rc2/evidence/subdirectory-probe.log` reports 404 for the `/sub` prefix and `subdirectory_home_served: false`), and it says so; the subdirectory case is covered by those Go tests and two fixture vectors, **not** by a passing end-to-end admin page.

**Downgrade.** Builds older than rc.2 reject every query string, so a rollback after publishing a replaced file leaves the older build's manifest at `503 web_app_invalid` until the images are re-saved without the version. The stored state is not damaged. See sections 14 and 16 and known-limitation item 12.

---

## 12 Identity documentation

[file: `docs/release/rc2/identity-and-migration.md`, `docs/release/known-limitations.md` item 4, `admin_ui.go`]

The document answers, claim by claim, with `Verified` / `Inferred` labels:

1. **Why the ID locks.** The manifest `id` is what a browser uses to recognise "the same app"; changing it would create a new app instead of an update. Verified in `admin.go`: the first publication sets `s.Identity = app.ID`; every later draft save re-applies `if s.Identity != "" { candidate.ID = s.Identity }`; a publication whose ID differs is refused with "The published application identity cannot be changed." and changes nothing; unpublish only clears `s.Live = nil` and does not touch `s.Identity`. There is no reset control and no host API to migrate an installed identity.
2. **Domain change, same paths.** Only paths are compared, so a host/scheme change still normalises and the endpoint keeps answering 200 with the same `id` and `start_url` — but browsers resolve `id` against the `start_url` origin, so a new origin is a **different app** and visitors install again. Marked *inferred (browser rule)*, not measured here.
3. **Domain change, new subdirectory.** Stricter: `config.Normalize` requires ID, start and scope to start with the current site path, and the manifest handler re-normalises against the current `home` on every request, so a locked ID `/` under `/sub/` answers `503 web_app_invalid` with the Publish tab reporting `paths`. Because the ID cannot be edited, the only exits are restoring the path or delete + reinstall (which removes the state). This is exactly why the public origin must be planned before the first publication.
4. **What stays editable** after publication: everything except the ID — name, short name, description, language/direction, start and scope (within the prefix), display/orientation, colours, icons, screenshots, button label, categories, shortcuts. Draft edits never touch the published snapshot until "Publish changes".
5. **Unpublish** answers `404 web_app_not_published` with `no-store`, removes the public link, keeps the draft and the lock, and does not reach existing installations; a warm cache can still serve the old page until purged, and the live check says exactly that.
6. **Deactivate/update/delete** and the state option `plugin_pursae_web_app_state`: deactivate and update keep it (verified in the core's install/deactivate paths), delete purges `wasm:<slug>:*` settings, so a reinstall is a *new* app for browsers.
7. **What the core offers** for a move: `siteurl`/`home` options (UI and CLI) and `pursae search-replace`; and why this plugin does not need that rewrite for its own state, because it persists only site-relative paths and derives public URLs from `home` at render time.
8. **What this release does not do:** no migration, no identity reset, no domain-change wizard, no automatic republish.

The same content is in the Identity step help text in both languages (`TestIdentityHelpExplainsDomainChange` asserts it), and the lock is enforced by `TestDraftSavesAfterPublicationKeepIdentityAndLiveState`, `TestDraftIdentityChangeAfterPublicationIsIgnoredAndManifestStable` and `TestPublishKeepsLockedIdentity`. Known-limitation item 4 links here; the audit finding is closed as documentation plus regression coverage, with the product behaviour intentionally unchanged.

---

## 13 Complete automated test results

All numbers in this section are **copied from `docs/release/rc2/test-results.json`**, which is a **generated file**: it is written by `scripts/report_tests.py` (`make report-tests`) with `"note": "counts are parsed from real command output; nothing here is typed by hand"`, and its `generated_utc` is `2026-12-03T11:04:57Z`. It must be regenerated, never edited.

**Suites.**

| Suite | Command (as recorded) | Total | Passed | Failed | Skipped |
| --- | --- | ---: | ---: | ---: | ---: |
| Go | `<recorded absolute go binary> test -json ./...` (the machine path is stored verbatim in `test-results.json` `command`) | **131** | **131** | 0 | 0 |
| Node | `node --test --test-reporter=tap tests/install.test.mjs tests/live-check.test.mjs tests/media-url.test.mjs` | **80** | **80** | 0 | 0 |

The Go total is 28 top-level tests plus 103 subtests (`suites.go.top_level.total = 28`, `suites.go.subtests.total = 103`); both packages `example.org/pursae-web-app` and `example.org/pursae-web-app/internal/config` are reported `pass`.

**Harness runs (37 recorded).** `unit` is the counting unit parsed from the log; a `run` prints no countable result and is judged by its process exit code only.

| Run | Unit | Passed | Failed | Exit | Status | Note (from `test-results.json`) |
| --- | --- | ---: | ---: | ---: | --- | --- |
| `admin-browser` | assertion | 17 | 0 | 0 | ok | fresh fixture, headless Chromium 158 CDP, full admin workflow |
| `axe` | page | 6 | 0 | 0 | ok | axe-core 4.14.1 (`29348999450cdf2849a8e70b7912fc2da85a849da39c0d0d5394f51d4a9ed95c`), 6 admin pages |
| `browser` | check | 8 | 0 | 0 | ok | installability diagnostics after a cache flush |
| `live-check-node` | run | 1 | 0 | 0 | ok | shipped module in Chromium 158; 7 rows, 8 same-origin requests |
| `live-check-plain-media` | run | 1 | 0 | 0 | ok | plain media URLs, 7 rows, 9 requests |
| `live-check-versioned-media` | run | 1 | 0 | 0 | ok | `?v=` image, real engine, 7 rows, 8 requests |
| `live-stale` | assertion | 5 | 0 | 0 | ok | stale form cannot overwrite |
| `live-standard` | assertion | 19 | 0 | 0 | ok | standard publish flow |
| `live-subscriber` | assertion | 2 | 0 | 0 | ok | subscriber denied admin setup |
| `live-withdraw` | assertion | 5 | 0 | 0 | ok | withdraw confirmation flow |
| `performance` | record | 2 | 0 | 0 | ok | 40 warm-cache samples per URL |
| `provenance` | run | 1 | 0 | 0 | ok | `make provenance` on the final candidate |
| `stock-cache-prepare` | assertion | 19 | 0 | 0 | ok | warms the homepage before publishing |
| `stock-cache` | scenario | 3 | 0 | 0 | ok | real Pursae Cache variant |
| `stress` | record | 1 | 0 | 0 | ok | 100 draft saves, 75 publications, 25 withdraw/republish cycles, 270 concurrent reads |
| `subdirectory-probe` | record | 1 | 0 | 0 | ok | `/sub` probe (host returned 404; record states it) |
| `tls-matrix` | scenario | 23 | 0 | 0 | ok | 23-case HTTPS proxy matrix + cache recovery |
| `tls-publish` | assertion | 19 | 0 | 0 | ok | publish flow over the loopback HTTPS proxy |
| `upgrade-apply-rc2` | run | 1 | 0 | 0 | ok | rc.1 → rc.2 with `--force`, plugin active first |
| `upgrade-capture-rc1` | record | 1 | 0 | 0 | ok | state snapshot with rc.1 active |
| `upgrade-capture-rc2-versioned` | record | 1 | 0 | 0 | ok | snapshot with rc.2 + `?v=` replacement published |
| `upgrade-capture-rc2` | record | 1 | 0 | 0 | ok | snapshot right after the upgrade |
| `upgrade-capture-reapply` | record | 1 | 0 | 0 | ok | snapshot after the re-upgrade |
| `upgrade-capture-recovered` | record | 1 | 0 | 0 | ok | snapshot after rc.1 recovery |
| `upgrade-capture-rollback` | record | 1 | 0 | 0 | ok | snapshot after the rollback |
| `upgrade-compare-rc1-rc2` | field | 9 | 0 | 0 | ok | rc.1 → rc.2 byte comparison |
| `upgrade-compare-reapply` | field | 9 | 0 | 0 | ok | rc.1 (recovered) → rc.2 byte comparison |
| **`upgrade-compare-rollback`** | field | **5** | **4** | **1** | **waived** | rc.2 (`?v=`) → rc.1: **the documented downgrade limitation** |
| `upgrade-media-replace` | record | 1 | 0 | 0 | ok | replace a Media Library file and publish its `?v=` URL |
| `upgrade-rc1-draft` | assertion | 5 | 0 | 0 | ok | rc.1 baseline with a differing draft |
| `upgrade-rc1-publish` | assertion | 19 | 0 | 0 | ok | rc.1 baseline publish flow (alpha key trusted) |
| `upgrade-reapply-rc2` | run | 1 | 0 | 0 | ok | rc.1 → rc.2 re-upgrade with `--force` |
| `upgrade-rollback-rc1` | run | 1 | 0 | 0 | ok | rc.2 → rc.1 rollback with `--force` |
| `upgrade-rollback-recovery` | record | 1 | 0 | 0 | ok | re-saving images without the version restores 200 |
| `verify-beta` | scenario | 7 | 0 | 0 | ok | full release gate incl. 7 `package_check.py` tamper/signature scenarios |
| `verify-package-reproducibility` | run | 1 | 0 | 0 | ok | two signed builds byte-identical to `dist/` |
| `verify-reproducibility` | run | 1 | 0 | 0 | ok | `git archive` of `e0a7f20` built twice in different directories, wasm identical |

**Totals** (`totals` in `test-results.json`):

| Bucket | Value |
| --- | --- |
| `totals.go` | 131 / 131 passed, 0 failed, 0 skipped |
| `totals.node` | 80 / 80 passed, 0 failed, 0 skipped |
| `totals.harness_checks` | **187 passed, 0 failed** (assertions/pages/scenarios/fields/records parsed from logs) |
| `totals.harness_exit_code_only_runs` | **9 total, 9 ok, 0 failed** |
| `totals.waived` | **1 run**, 5 checks passed, 4 checks failed — "recorded but never counted as passing" |
| `totals.all` | **398 checks passed, 0 checks failed**, 0 skipped, 9 exit-code-only runs ok, 0 failed, 1 waived run |
| `totals.ok` | `true` |

**The waived run, verbatim from `waivers.json`.** `upgrade-compare-rollback` compares the state rc.2 published with a Media Library `?v=` icon URL against the same database after rolling back to rc.1: the stored option is byte-identical (`812ea0e1016688af6984a1fc179da7081d5504f65f0cfeb2fe7e7352a3cdd7b4` on both sides) but rc.1's validator rejects every query, so its manifest answers 503. The comparison tool exits 1 because it found real differences (4 of 9 compared fields: `identity`, `manifest bytes`, `manifest status/content type`, `served media`); waiving keeps them visible without claiming they passed. `rc2/evidence/upgrade-rollback-recovery.log` shows the recovery (`manifest_status_before: 503`, `manifest_status_after: 200`, `any_version_query_left: false`).

Regeneration command and evidence set: `make report-tests` (`scripts/report_tests.py`), reading `docs/release/rc2/evidence/*.log` + `*.result.json` and `docs/release/rc2/waivers.json`; the run is itself recorded as `rc2/evidence/report-tests.log` ("go 131/131, node 80/80, harness checks 187 passed / 0 failed, exit-code-only runs 9 ok / 0 failed").

**What is *not* in these numbers.** Physical Android, iOS/iPadOS, a commercial CDN, a real screen reader and Pursae Hub distribution were not executed, so they are neither passed nor failed — see section 17.

---

## 14 Independent reviewer findings

### 14.1 The independent audit of `HEAD 1538d16`

A fresh DeepSeek session with **no context** beyond the repository audited `HEAD 1538d16` and reported **11 findings: 4 major and 7 minor**. All 11 are fixed in `e0a7f20`. The audit found **no issue** in WASM/package integrity, live-check security/classification, Go media-URL security or configuration integrity.

**Major findings.**

| ID | Finding | Resolution in `e0a7f20` | Evidence |
| --- | --- | --- | --- |
| F-01 | The SDK pin was not enforced by the build or package path — a build could silently compile against a different SDK. | `scripts/check-sdk.sh` with four hard guards, wired as the `sdk-check` prerequisite of `build`, `package`, `verify-beta`, `verify-reproducibility`, `verify-package-reproducibility`; `Makefile`. | `rc2/evidence/sdk-guard/` (7 logs + README); `docs/release/rc2/evidence/verify-beta.log` first line `sdk-check: SDK ../pursae at v0.6.6 (869ab73…), clean, used by go.work` |
| F-02 | `docs/INSTALLATION.md` still pointed at alpha.5 and the lost alpha key. | Rewritten for rc.2: candidate name, the rc.2 public key + fingerprint check command, "the rc.2 key is **not** the rc.1 key", the `--force` requirement with the host's exact message, and pointers to `provenance.json` instead of copied hashes. | `docs/INSTALLATION.md` §§1–4 |
| F-03 | A hand-added waiver key in an evidence sidecar dropped a failing run from the totals. | Waivers only from the tracked `docs/release/rc2/waivers.json`; a sidecar key outside the runner's exact set is a hard error; a waiver naming no recorded run is an error; waived runs are counted separately; exit-code-only runs get their own bucket. | `scripts/report_tests.py` (`SIDECAR_KEYS`, `load_waivers`), `docs/release/rc2/waivers.json`, `test-results.json` `totals.waived`, `rc2/evidence/report-tests.log` |
| F-04 | The provenance commit did not reproduce the candidate (commit/dirty state did not correspond to the packaged bytes). | `provenance.json` regenerated from a clean `git clone --branch v0.1.0-rc.2`: `commit e0a7f20…`, `tag v0.1.0-rc.2`, `tag_describes_head true`, `dirty false`, `dirty_entry_count 0`; the same clone rebuilt the package byte-identically. | `docs/release/rc2/provenance.json`; reviewer clean-clone build |

**Minor findings.**

| ID | Finding | Resolution in `e0a7f20` | Evidence |
| --- | --- | --- | --- |
| F-05 | The JS and Go media validators diverged, and the picker broke on a subdirectory install (hard-coded `/wp-content/uploads/` and `/wp-json/wp/v2/media`). | One shared validator `assets/js/media-url.js` (picker, preview, live check) fed by server-rendered `data-pwa-*`; `layoutFor` derives the prefix; Go tightened to reject decoded whitespace/control characters; one 45-vector fixture executed by both sides. | `assets/js/media-url.js`, `tests/fixtures/media-urls.json` (45, 11 accept / 34 reject), `internal/config/media_urls_test.go`, `tests/media-url.test.mjs`, `admin_ui_test.go`, `rc2/evidence/subdirectory-probe.log` |
| F-06 | Evidence sidecars had been rewritten after the runs they describe. | Sidecars must contain exactly the keys `scripts/run-evidence.sh` writes; every harness was re-run on the new candidate; the subdirectory probe was added as a normal recorded run. | `scripts/report_tests.py`, all `rc2/evidence/*.result.json` re-generated, `rc2/evidence/subdirectory-probe.result.json` |
| F-07 | The upgrade log contained a no-op "deactivate" step (the plugin was not active), so the measured rollback was meaningless. | `scripts/swap-package.sh` prints `status` and `version` **before** deactivating and fails if the plugin is not active; the whole cycle was re-run with the plugin active at every step. | `rc2/evidence/upgrade-apply-rc2.log`, `rc2/evidence/upgrade-rollback-rc1.log`, `rc2/evidence/upgrade-reapply-rc2.log`, `docs/release/upgrade-and-rollback.md` |
| F-08 | `verify-beta` could overwrite the candidate package. | `scripts/pack.sh`: build into `.build/repro/dist/` first; identical bytes keep the file ("unchanged"), different bytes abort with both hashes, `FORCE=1` replaces deliberately, a read-only artifact is always refused. `verify-beta` goes through the same path. | `rc2/evidence/package-guard/` (5 logs + README); `docs/release/rc2/evidence/verify-beta.log` line `package: unchanged: … is already byte-identical (sha256 b8529643…)` |
| F-09 | Provenance values were partly hand-typed. | `scripts/provenance.py` measures: asset digests from the files, packaged wasm from inside the zip, zip entry timestamps decoded from the archive, signature digest and first line from the CLI, tree/archive/work-tree checksums from Git; it asserts before writing. | `scripts/provenance.py`, `provenance.json` (`zip_entry_timestamps`, `packaged_wasm_sha256`, `build_inputs_sha256`) |
| F-10 | Documentation drift: `docs/RELEASE_REPORT.md` was stale, and several doc nits were wrong (paths, cross-references, alpha-era text). | `docs/RELEASE_REPORT.md` now points at this report, `known-limitations` and the two generated files and states that hashes live in `provenance.json` "so they cannot drift"; `docs/release/rc2/build-environment.md`, `media-url-handling.md`, `docs/release/test-environments.md`, `docs/INSTALLATION.md` and `docs/release/known-limitations.md` were brought to rc.2; the rc.1-era `tls-matrix-precondition-no-flush` evidence pair, which described a run that is not part of the evidence set, was removed. | `docs/RELEASE_REPORT.md`, the listed docs, `git show e0a7f20` |
| F-11 | Publishing an unchanged configuration gave no feedback at all. | `admin.go` appends one bilingual info notice — `Already published; nothing changed.` / `Zaten yayımlandı; değişiklik yok.` — and writes nothing. | `admin.go`; `identity_test.go` `TestRepublishWithoutChangesIsAnExplicitNoOp` (asserts the notice in both languages, no success banner, and byte-identical stored state) |

### 14.2 Reviewer-side verification in this session

Performed by the reviewer (Claude) before accepting `e0a7f20` and tagging it [reviewer]:

- `go test ./...` and `node --test tests/*.test.mjs` — the numbers in section 13;
- `make lint` (gofmt, `go vet`, `node --check`, `bash -n` for every shell script, Python compile);
- `make verify-reproducibility` — also with the SDK checkout at a **different path**, to prove path independence beyond the default layout;
- `make verify-package-reproducibility` — two signed builds byte-identical to `dist/`;
- signature verification of the candidate ZIP against `rc2-test-signing.pub` (`signature OK, digest 9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389`);
- a secret scan of the evidence directory (no credentials in logs; the runner redacts password values, `Cookie`/`Set-Cookie` headers and password/nonce form fields);
- review of **every** diff in the release, and the clean-clone rebuild of the tag described in section 7;
- **one logic bug found and fixed before `2adf4d5` was committed:** `outcome()` in the phase B live-check code mislabelled the "normal ok but fresh stale" case as stale-in-both-passes. It is now the `inconsistent` outcome, pinned by classification case (f) in `tests/live-check.test.mjs`.

### 14.3 Findings disposition

| Severity | Found | Fixed | Outstanding |
| --- | ---: | ---: | ---: |
| P0 | 0 | 0 | 0 |
| P1 (major) | 4 | 4 | 0 |
| P2 (minor) | 7 | 7 | 0 |
| Behaviour defect found during review | 1 | 1 | 0 |

**No unresolved release-blocking finding.** The one recorded failing harness run is the downgrade comparison, which is expected to differ, is documented as a limitation, and is the release's single explicit waiver — not a hidden failure.

---

## 15 Package integrity

[file: `docs/release/rc2/provenance.json`, `release/rc.2/SHA256SUMS`, `docs/release/rc2/evidence/verify-beta.log`, `rc2/evidence/package-guard/`]

| Property | Value |
| --- | --- |
| Package | `dist/pursae-web-app-0.1.0-rc.2.zip` (preserved copy: `release/rc.2/pursae-web-app-0.1.0-rc.2.zip`, read-only) |
| SHA-256 | `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` |
| Size | 2,320,289 bytes |
| Version / requires | `0.1.0-rc.2` / `0.6.6` |
| Assets | 7 (`provenance.json` records each file's sha256 and `matches_manifest_digest: true` for all 7; the digests travel in the packaged manifest and are checked by the asset-tamper scenario) |
| Signature | `OK` |
| Verify first line | `pursae-web-app 0.1.0-rc.2 (Pursae Web App): signature OK, digest 9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389` |
| Content digest | `9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389` |
| WASM inside the ZIP | `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf`, `packaged_wasm_matches_plugin_wasm: true` |
| WASM header | magic `0061736d`, target `wasip1/wasm, c-shared reactor` |
| Zip entry timestamps | one unique value, decoded `(1980, 0, 0, 0, 0, 0)` — upstream `pursae plugin pack` writes no `Modified` time, which is what makes the archive deterministic (recorded with that explanation, not patched here) |
| Signing key | `rc2-test-signing.pub`, file sha256 `2f9244596d6b200282ca2ffb74f007bb51410e1601799dce54e3f6eefc9cd534`, key `B8YEQ7OpQ1fVzJzcwJM4QwkSdmzFu7xWPhN2YdHK7GA=`, fingerprint `sha256:c509f3e2b5b4f867518b2e775aa23fdf7b6b88179aa238837c5334f8bb148dde`, `distribution_key: false`, stored outside the repository |

**Tamper and signature matrix** — all seven scenarios behaved as required in `make verify-beta` (`rc2/evidence/verify-beta.log`, values verbatim):

| Scenario | Exit | Observed first line |
| --- | ---: | --- |
| `signed original` | 0 | `signature OK, digest 9e582d58…5389` |
| `unrelated public key` | 1 | `plugin package signature does not match any trusted key` |
| `corrupt archive` | 1 | `plugin package is not a valid zip archive: zip: not a valid zip file` |
| `signature flip` | 1 | `plugin package signature does not match any trusted key` |
| `asset tamper` | 1 | `plugin package asset "js/admin.js" does not match its digest in plugin.json` |
| `wasm tamper` | 1 | `plugin package signature does not match any trusted key` |
| `missing manifest` | 1 | `plugin package has no plugin.json` |

The verified package reports permissions `[admin:pages admin:scripts options:read options:write rest:routes content:filter content:html blocks:register builder:widgets]`, hooks `[wp_head]`, shortcodes `[pursae_web_app_install]`, assets `7` [file: `rc2/evidence/verify-beta.log`].

**Replacement and preservation.** Five package-guard cases prove the artifact cannot be silently replaced or clobbered (identical bytes kept; different bytes refused with both hashes; `FORCE=1` replaces deliberately; a read-only artifact refused even with `FORCE=1`) [file: `rc2/evidence/package-guard/`]. The rc.1 records (`release/rc.1/`, `dist/pursae-web-app-0.1.0-rc.1.zip`) and the rc.2 records (`release/rc.2/`, `dist/pursae-web-app-0.1.0-rc.2.zip`) are read-only. `dist/alpha-signing.pub` is the rc.1 key whose private key no longer exists; the rc.2 candidate cannot be verified with it.

**Contents of the candidate archive** (re-checkable with `unzip -l dist/pursae-web-app-0.1.0-rc.2.zip`): 11 entries — 7 assets (`assets/css/admin.css`, `assets/css/install.css`, `assets/js/admin-experience.js`, `assets/js/admin-live-check.js`, `assets/js/admin.js`, `assets/js/install.js`, `assets/js/media-url.js`), `plugin.json` (1,362 bytes), `plugin.wasm` (7,818,462 bytes), `readme.md` (957 bytes) and `signature` (89 bytes). No key material is inside the package, `*.key` is gitignored, and the [reviewer] secret scan of the evidence directory found no credentials.

**Independence of the audit on this point.** The independent auditor found no issue in WASM/package integrity or configuration integrity; `provenance.json` records the measurements it would have had to trust.

---

## 16 Upgrade verification (including the downgrade limitation and `--force`)

[file: `docs/release/upgrade-and-rollback.md`, `docs/release/rc2/evidence/upgrade-*`, `docs/release/known-limitations.md` items 11–12]

**Procedure.** One disposable fixture, plugin **active before every deactivation** (`scripts/swap-package.sh` prints `status`/`version` first): deactivate → `pursae plugin install [--force]` → activate with the same explicit grants → server restart → `pursae cache flush`. Each step is captured and compared by `tests/release/upgrade_rollback.py` (stored option, identity, draft, live manifest, served media).

| Step | Stored option | Live manifest | Result |
| --- | --- | --- | --- |
| rc.1 baseline (published + differing draft) | `d175dedac81c604a…` | `231453958cff5c05…` | — |
| rc.1 → rc.2 | `d175dedac81c604a…` | `231453958cff5c05…` | **identical**, 9/9 compared fields (`upgrade-compare-rc1-rc2`) |
| rc.2: Media Library file replaced, `?v=` URL published | `812ea0e1016688af…` | `5b698e58b10769f5…` | the rc.2 feature under test, manifest 200 |
| rc.2 → rc.1 rollback | `812ea0e1016688af…` (unchanged) | `5390ed022676d79b…`, **503 `web_app_invalid`** | **state survives, rc.1 refuses to serve it** |
| rc.1: images re-saved without the version (normal admin forms) | `ba0025f59a670449…` | `45faea2f60ed0208…`, 200, no `?v=` | recovery works |
| rc.1 → rc.2 re-upgrade | `ba0025f59a670449…` (unchanged) | `45faea2f60ed0208…` (unchanged) | **identical**, 9/9 compared fields (`upgrade-compare-reapply`) |

**`--force` is required once in each direction, for two different reasons.** The publisher key changed (rc.1 is signed by the lost alpha key, rc.2 by the new test key), and the rollback is additionally an older version. Pursae prints `the package is signed by another key than the installed Pursae Web App (a different publisher); pass --force`. **`--force` does not bypass signature verification**: the new key must still be in the trusted-key list, and the running server reads trusted keys at start-up, so it must be restarted (or the key added before start-up) [file: `docs/INSTALLATION.md` step 3].

**The downgrade limitation (new, measured — not the phase C claim).** rc.1's URL validator rejects *every* query string, so a publication carrying Pursae's `?v=` file-version URL leaves rc.1's manifest endpoint at `503 web_app_invalid` after a rollback, even though the stored option is **byte-identical** (`812ea0e1016688af6984a1fc179da7081d5504f65f0cfeb2fe7e7352a3cdd7b4` on both sides) and nothing is lost or corrupted. The comparison reports 4 differences out of 9 fields: `identity`, `manifest bytes`, `manifest status/content type`, `served media`; the manifest link hrefs and the draft are SAME. Recovery is the action an administrator can perform in the **rc.1** UI: open **Branding**, re-select the icon files (the Media Library still serves the replaced file under its plain URL), save and publish — `rc2/evidence/upgrade-rollback-recovery.log` records `manifest_status_before: 503` → `manifest_status_after: 200`, `icons_resaved_without_version: true`, `any_version_query_left: false`, and the published icon sources are plain `/wp-content/uploads/2026/12/icon192.png` and `…/icon512.png`. Recreating the versioned state *from* rc.1 is impossible by design, because rc.1 cannot save such a URL. Consequence for operators: rolling back to rc.1 after using a replaced Media Library file needs that extra re-save + publish step.

**Correction of the record.** Phase C reported this comparison as identical. It was not: a stale PID kept the rc.2 server answering. The stale claim is replaced by the table above, the recovered evidence, known-limitation item 12 and the explicit waiver — the comparison is kept visible as a failing run rather than dropped.

**Same-site upgrade baseline (rc.1 package, unchanged by this release).** With a published app and a separately saved draft, alpha.5 → rc.1 recorded the stored draft, published snapshot, stable application identity (`/`) and public manifest as byte-identical before and after; repeated forced older-ZIP rollback and reinstall stayed byte-identical at each step; no schema migration was needed (state schema remains 1). A `v0.6.5` host correctly rejected the `v0.6.6` package with "requires wpgo 0.6.6 or newer (running 0.6.5)" [file: `docs/release/upgrade-and-rollback.md`].

**Limits.** Automatic rollback is not provided by the host; this is package/CLI rollback executed by an operator. An already-installed browser app was not tested through a plugin rollback.

---

## 17 Remaining external blockers

Five items cannot be closed from this repository. Each is **BLOCKED / NOT TESTED**, not failed.

**1. Physical Android device — BLOCKED.** No Android device is attached: `adb devices` lists no device here (reviewer re-check: `List of devices attached` followed by an empty list) [file: `docs/release/device-verification.md` for the rc.1 emulator context]. Existing evidence is emulator-only: Chrome `145.0.7632.218`, Android 17 / API 37, read-only Play Store x86_64 image, showing Chrome's native bottom sheet with icon, name, URL, description and the 720×1280 screenshot from the exact rc.1 package (`docs/release/evidence/android-emulator-rich.png`), with **no** completed APK/WebAPK installation and no launcher-app assertion. *To close:* install the signed package on a disposable `v0.6.6` site reachable from the device, open it in Chrome on a physical Android phone, complete install (check WebAPK minting), confirm standalone launch, then uninstall; record screenshots and `adb devices` output with the device serial as evidence. Do not reuse the emulator screenshot as physical-device proof.

**2. iOS / iPadOS device — BLOCKED.** No physical iPhone/iPad and no iOS simulator on this Linux host; `idevice_id -l` (libimobiledevice) is installed but answers `ERROR: Unable to retrieve device list!` (no usbmuxd device), so no iOS device can be driven from here. Nothing is claimed about Share → Add to Home Screen, the Apple touch icon, home-screen appearance or standalone launch, and desktop Safari or Playwright WebKit is not a substitute [file: `docs/release/device-verification.md`]. *To close:* on a physical device, open the published site in Safari, use Share → Add to Home Screen, verify icon/name/start page, launch it standalone, then delete it; capture device screenshots and the iOS version.

**3. Commercial CDN — BLOCKED.** No CDN account is available. What exists is a loopback HTTPS reverse proxy with independent public-HTML and manifest caches and controllable faults (23-case matrix) and real Pursae Cache (3 scenarios); the documentation is explicit that a TLS proxy is not proof of behaviour in every commercial CDN [file: `docs/release/manifest-delivery-report.md`, "Remaining limitation"; `docs/release/rc2/evidence/tls-matrix.log`; `docs/release/test-environments.md` environment D]. *To close:* put a disposable `v0.6.6` site behind a real CDN (e.g. Cloudflare/Fastly) with HTML not bypassed, publish, warm the edge, then publish again; record the CDN cache-status headers, verify the live check attributes the stale copy to the edge, purge, and confirm the same URL serves the new manifest. Record the provider, plan and purge method.

**4. Real screen reader — BLOCKED.** Automated axe-core 4.14.1 checks pass on 6 admin pages (wcag2a/2aa/21aa/22aa), but no screen-reader, high-contrast or 200 % zoom audit was performed, and some compact controls are below the 44 px ideal [file: `docs/release/known-limitations.md` item 10; `rc2/evidence/axe.log`]. *To close:* with NVDA or JAWS on Windows (and VoiceOver on macOS/iOS), walk the six admin steps plus a publish and the live check: field labels/roles, the icon group's accessible name, tab order, the live-check outcome row and cache-header text, and error/notice announcements; record reader version, browser, and a pass/fail matrix per step.

**5. Pursae Hub distribution signing and review — BLOCKED.** No Pursae Hub distribution key is available and no submission exists. The rc.2 package is signed with a **disposable test key** (`distribution_key: false`); the rc.1 alpha private key is lost and its signature cannot be reproduced [file: `provenance.json` `signing`; `docs/release/known-limitations.md` item 11]. *To close:* obtain the Hub distribution key and signing process, sign a version from the same tagged source, submit for Hub review, and record the distribution fingerprint, the Hub review reference and a `pursae plugin verify` run against the distribution public key on a clean machine. Until then, no distribution-level trust claim may be made.

**Also unverified but not blocked (documented, not claimed as passed):** the subdirectory install end to end (this host 404s the `/sub` prefix — `rc2/evidence/subdirectory-probe.log`), toolchain versions other than Go 1.27.4 / Node 24.22.1, other themes/proxies/in-app browsers, headless frontends, Multi Language, Web Builder canvases, and a production Media Library replacement on a live site.

---

## 18 Exact artifact locations

All paths are repository-relative. Read-only mode is shown where it matters; `r--` means the file is intentionally immutable so a rebuild cannot clobber a preserved release. Hashes come from the named source file (`SHA256SUMS`, `provenance.json`); sizes are the values recorded in a generated file where one records them (both ZIPs and the WASM), and otherwise measured with `ls -l` at report time.

| Path | SHA-256 | Size | Notes |
| --- | --- | ---: | --- |
| `dist/pursae-web-app-0.1.0-rc.2.zip` | `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` | 2,320,289 | candidate; `r--`; matches `release/rc.2/` copy and the clean-clone rebuild |
| `release/rc.2/pursae-web-app-0.1.0-rc.2.zip` | `b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b` | 2,320,289 | preserved candidate; `r--`; **untracked in Git at report time** |
| `release/rc.2/rc2-test-signing.pub` | `2f9244596d6b200282ca2ffb74f007bb51410e1601799dce54e3f6eefc9cd534` | 161 | public test key; not a distribution key |
| `release/rc.2/SHA256SUMS` | — | 279 | records the zip and the packaged wasm (`32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf`) |
| `release/rc.1/pursae-web-app-0.1.0-rc.1.zip` | `7869c535ee2db29e7a2d0e14ff6ff896affea542a47bbc95a29e80fd6a12a4c0` | 2,313,319 | preserved rc.1; `r--` |
| `release/rc.1/SHA256SUMS` | — | 192 | includes rc.1 wasm `76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a` |
| `release/rc.1/alpha-signing.pub` | — | 45 | rc.1 key; private key lost |
| `release/rc.1/BETA_RELEASE_REPORT.md` | — | 15,353 | rc.1 report (historical) |
| `release/rc.1/test-results.json` | — | 3,468 | rc.1 counts |
| `release/rc.1/source-manifest.sha256` | — | 3,067 | rc.1 source manifest |
| `docs/release/rc2/provenance.json` | — | — | **generated** artifact/source identity; `2026-12-03T10:29:44Z`; uncommitted at report time |
| `docs/release/rc2/test-results.json` | — | — | **generated** counts; `2026-12-03T11:04:57Z` |
| `docs/release/rc2/waivers.json` | — | — | the single explicit waiver |
| `docs/release/rc2/evidence/` | — | — | 38 `*.log` + 38 `*.result.json` files (37 parsed harness runs plus the reporter's own `report-tests`, which is not counted as test evidence), plus `sdk-guard/` (7) and `package-guard/` (5) negative runs with READMEs |
| `dist/pursae-web-app-0.1.0-rc.1.zip` | `7869c535ee2db29e7a2d0e14ff6ff896affea542a47bbc95a29e80fd6a12a4c0` | 2,313,319 | `r--`; same bytes as `release/rc.1/` |
| `dist/alpha-signing.pub` | — | 45 | rc.1 public key |

Verification of the candidate, from a clean checkout:

```sh
sha256sum dist/pursae-web-app-0.1.0-rc.2.zip
# b8529643d0ae0d1b4dcd19aa89d69820d08112fed853ed2449928953f090947b
.tools/bin/pursae plugin verify -pub rc2-test-signing.pub dist/pursae-web-app-0.1.0-rc.2.zip
# pursae-web-app 0.1.0-rc.2 (Pursae Web App): signature OK, digest 9e582d584f7ee94ec8c360c55c5c9c29690dc6d83688d3792d50bb8b57d95389
```

The current candidate's SHA-256, signature, content digest, source commit/tag and per-asset digests are recorded in `provenance.json` rather than duplicated in prose precisely so they cannot drift; this table is a snapshot of that file at the stated `generated_utc`.

---

## 19 Final verdict

# RC.2 READY — EXTERNAL VERIFICATION REQUIRED

**Justification.** Every requirement that can be satisfied on this machine is satisfied, with evidence that can be re-executed:

1. **The candidate is what it claims to be.** Commit `e0a7f20`, annotated tag `v0.1.0-rc.2`, `tag_describes_head: true`, `dirty: false`; the package `b8529643…947b` (2,320,289 bytes) and its wasm `3233…61cf` were rebuilt byte-identically from a fresh clone of that tag under a clean `env -i` shell, and twice more by the package-reproducibility target; the signature verifies over content digest `9e582d58…5389` with the recorded test key.
2. **The builds are guarded and reproducible.** The SDK pin, cleanliness and `go.work` are enforced before any compile or sign (7 negative runs), packaging cannot silently replace a candidate (5 negative runs), and the rc.1 artifact is proven byte-for-byte from its tag.
3. **All executable checks pass with generated numbers.** 398 checks passed, 0 failed; 9 exit-code-only harness runs ok; exactly one run is waived, with a written reason, and it is the *expected* difference of the documented downgrade limitation. The audit that produced 11 findings (4 major) has zero unresolved items; the one behaviour bug found in review was fixed before commit and pinned by a test.
4. **Every original audit finding is closed** — with files, tests and evidence, not statements (section 3).
5. **Known limitations are explicit, not implied:** no automatic cache purge, no offline support, native installation verified only on desktop and an Android emulator, permanent identity lock, no distribution signing, downgrade below rc.2 after a `?v=` publication, toolchain scope limited to Go 1.27.4 / Node 24.22.1.

**Why not simply "READY".** Five verification classes remain impossible here — a physical Android device, iOS/iPadOS, a commercial CDN, a real screen-reader audit, and Pursae Hub distribution signing/review. All five are recorded as BLOCKED with the exact procedure to close each one (section 17). The candidate is signed with a **disposable test key** and must not be presented as a distribution or production release.

**Scope of this verdict.** `RC.2 READY — EXTERNAL VERIFICATION REQUIRED` means: the source, build, package, tests, upgrade/rollback behaviour and documentation are verified to the extent this environment allows, and the remaining gaps are external and named. It is not a claim of production readiness, distribution trust, physical-device installation or universal browser compatibility.
