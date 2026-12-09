# Web App Studio — RC.5 phase 7 (evidence gap, P0 replay, R-a/R-b/R-c)

Status: implemented on `feat/rc5-product-ux-overhaul`, on top of phases 1–6
(HEAD `9be3f52`). Not signed, not committed, version unchanged
(`0.1.0-rc.4` in `plugin.json`). Nothing in `release/`, `dist/*rc.*`,
`docs/release/rc2|rc3|rc4/` or `../pursae` was modified; the signing key was never
read.

This phase changes no stored shape and no public contract. It (1) closes the
evidence gap left by phase 6 — 24 of rc.4's 33 recorded runs had no RC.5
producer — (2) replays the §18 A/B publication-consistency fixes live on both
Pursae versions, and (3) works the reviewer's R-a, R-b and R-c risks. Every
harness change is recorded in `docs/studio/rc5-harness-map.md`; the upgrade and
rollback behaviour is in `docs/release/upgrade-and-rollback.md`.

## 1. What was wrong

Phase 6's runner produced only the nine runs it knew about. The rest of rc.4's
evidence came from scripts that were written against the eleven-section admin,
carried one release in their name (`rc2-evidence-rc4.sh`, `studio-stress-rc4.sh`,
`footprint-rc4.sh`, `regression-rc4.sh`, `studio-upgrade-rc3-rc4.sh`) and were
never wired into the runner. Nothing had been deleted; nothing produced them any
more.

## 2. What the phase adds

* One runner: `scripts/run-rc5-evidence.sh PACKAGE PUBLIC_KEY OUTDIR` and
  `--dev OUTDIR`. It executes the base set (`scripts/run-studio-evidence.sh`),
  scenarios A–H, the bounded stress, the whole rc.2-era set, the RC.5 upgrade and
  rollback set, the P0 replay and the footprint measurement, and reports the
  per-run exit codes from the sidecars.
* Version-generic equivalents for every dropped script (`rc2-evidence.sh`,
  `footprint.sh`, `regression-audit.sh`, `studio-stress.sh`, `studio-upgrade.sh`,
  a rewritten `studio-rollback.sh`), with package, public key and output
  directory as parameters and evidence names derived from the installed version.
  The rc.4 scripts stay in the tree, unchanged, as history.
* `tests/release/p0-replay.{sh,mjs}`: the live §18 A/B replay (stale binding,
  failed withdrawal, cached page + purge).
* `tests/release/rc5-upgrade-check.mjs`, `tests/release/binding-retry.mjs`,
  `compare-studio --mode capable`, `core-publish` and the two upgrade scripts.
* Two product fixes found by these harnesses:
  * the automatic page-cache purge now also runs after a completed Studio retry
    and after a withdrawal (`data-pwa-just-published`), because both change what
    the public page renders and a cached page otherwise kept hiding the surfaces
    the retry had just restored (`TestRetryAndUnpublishRequestTheAutomaticPageCachePurge`);
  * the destination check treats a trailing-slash or case-only redirect as the
    same address and names the address to use for a real same-origin redirect
    (R-b, below).

## 3. Evidence (both Pursae versions)

`.build/rc5-p7a/evidence-069f` (Pursae 0.6.9) and
`.build/rc5-p7a/evidence-066c` (Pursae 0.6.6), one `--dev` run of the one runner
each, unsigned working-tree package (`PURSAE_DEV_UNSIGNED=1`; the frozen signed
rc.2/rc.4 packages are installed through the fixture's explicit dev switches for
the upgrade/rollback stages — development evidence, not release evidence).

| Run | 0.6.9 (`evidence-069f`) | 0.6.6 (`evidence-066c`) |
| --- | --- | --- |
| recorded runs | **33** | **33** |
| non-zero exits | **0** | **0** |
| harness checks (`report_tests.py`) | **684 passed / 0 failed** | **684 passed / 0 failed** |
| exit-code-only runs | 16 ok / 0 failed | 16 ok / 0 failed |
| `go test` | 457/457 | 457/457 |
| `node --test` | 243/243 | 243/243 |

Per-run counts are in `docs/studio/rc5-harness-map.md` (the gap table). Two runs
cannot be produced here and are stated as gaps, not as passes:
`verify-beta` (the signed gate) and `verify-package-reproducibility` both need
`SIGNING_KEY`; this environment never signs. The unsigned equivalents of the same
checks (`verify-lint-test`, `verify-build`, `verify-reproducibility`) ran green.
The footprint stage was measured once, separately, with an explicit label
(`SKIP_FOOTPRINT=1` for the two evidence runs), see §6.

## 4. P0 replay (§18 A/B) — measured live

`tests/release/p0-replay.{sh,mjs}` is a recorded harness (`p0-replay`, 12 checks
on each version). It drives the real admin screens and the real stored options;
nothing is mocked except the one request that has to fail (the automatic purge,
which is answered 500 to reproduce a stale page cache).

| Step | Observed |
| --- | --- |
| publish with every module on (installation window, landing page created and published, QR, banner) | all four surfaces public, `core_rev` recorded |
| store a `core_rev` that belongs to no publication | pill `data-state="incomplete"` → **"Publication incomplete — Retry"**, Overview alert + retry control; `/`, `/app/`, `/qr/`, `/promo/` render no Studio surface and no Studio stylesheet; the manifest stays 200 |
| click **Retry publication** | "Studio publication completed…", binding rewritten, all four surfaces byte-for-byte back |
| withdraw the core only (Studio live copy left behind) | no public Studio surface, manifest 404, same pill and cleanup retry |
| click the cleanup retry | `live` and `core_rev` cleared, notice gone |
| cached page (part c) | a page cached before the change keeps serving `id="pwa-studio-data"` (`X-Wpgo-Cache: hit`); the **in-page** "Purge page cache" control reported "Page cache purged." and the next request was a **miss** without the island — on **both** host versions |

Screenshots (both versions, `p0-0.1.0-rc.4-*.png` in the run's evidence
directory):
`stale-binding-admin.png` (the pill + alert), `stale-binding-retried.png`,
`failed-unpublish-admin.png`, `failed-unpublish-cleaned.png`,
`withdrawal-purge-blocked.png` (the stated purge failure),
`cache-purge.png` (the in-page purge result).
The upgrade run also writes `upgrade-0.1.0-rc.4-overview-after-upgrade.png` and
`upgrade-0.1.0-rc.4-qr-page-target-admin.png`.

## 5. R-a, R-b, R-c

**R-a (rollback round trip with a stale binding) — reproduced, no automatic
heal.** `rollback-0.1.0-rc.4-roundtrip` on both versions: the rc.5 → rc.4
rollback is byte-identical (`compare-studio --mode capable`, 0 differences, the
same surfaces public); the core-only publish through rc.4 **keeps** the
`core_rev` it does not know (measured `core_rev_kept: true`); after the forward
install every Studio surface is hidden and the Overview offers
"Publication incomplete — Retry"; the retry restores every surface and the final
round trip compares identical (0 differences). Decision and reasoning in
`docs/release/upgrade-and-rollback.md#studio-binding-after-a-rollback-ra-measured-with-real-packages`:
an automatic re-bind cannot distinguish this case from the half-written
publication the binding exists for, so the recovery is the explicit, idempotent
retry, and the Overview alert now says that an upgrade or a rollback leaves this
state.

**R-b (multilingual destination check).** The check gates exactly one control —
the global action bar's publish button (`[name="pwa_action"][value="publish"]`) —
and nothing else. A trailing-slash or case-only redirect is now the same address
(the check passes); a real same-origin redirect keeps publishing blocked and
names the address to use ("The page redirects to /en/app/ — use that address");
a query/fragment or another origin stays a real difference. Implemented in
`assets/js/share-lib.js` + `assets/js/admin-live-check.js`, pinned by the new
vectors in `tests/share-lib.test.mjs` and `tests/live-check.test.mjs` (8 and 35
tests).

**R-c (bytes).** `tests/release/footprint.sh` (generic) re-measured rc.2, rc.5
all-off and rc.5 all-on with the rc.4 method. All-off is **unchanged** at
6,177 B gzip served (`install.js` 15,585 raw / 5,192 served); all-on is
**38,313 B** gzip over 9 plugin requests (+53 B vs rc.4). `install-help.js` grew
from 3,989 B raw / 1,755 B gzip9 (rc.4) to **8,012 / 2,795 / 2,813 served** and
is requested only when a visitor opens the manual install help. Raw files:
`docs/studio/perf/{measure-rc2,measure-rc5-alloff,measure-rc5-allon}.*`,
`http-timing-*`, `assets-rc2.json`, `assets-rc5-all{off,on}.json`; the README
table was written from them.

## 6. Docs touched

| File | Change |
| --- | --- |
| `docs/studio/rc5-harness-map.md` | the gap table (24 rc.4 runs → RC.5 equivalents, per version), the ported assertions, the script changes, the test-name diff, the findings fixed in this phase, the one runner |
| `docs/release/upgrade-and-rollback.md` | the live P0 replay, the page-cache behaviour after a repair/withdrawal, R-a (with the no-auto-heal decision and the operator recipe), R-b (what the check gates, the new rule and message) |
| `docs/studio/perf/README.md` | the rc.5 measurement block (tables from the raw files) |
| `docs/studio/rc5-phase7.md` | this report |

## 7. Test-name diff (v0.1.0-rc.4 → HEAD)

`go test -list '.*' ./...`: 195 → 255 names; **4 removed**, 60 added. Node test
names: 127 → 193; **0 removed or renamed**, 66 added. Each removed Go test and
its replacement is listed in `docs/studio/rc5-harness-map.md#test-name-diff-between-v010-rc4-and-head`
(`TestParseTabMapsEveryDeepLink`, `TestGroupNavigationRendersEverySection`,
`TestDashboardGroupSwitchingKeepsTheFormContract`, `TestLegacyTabQueryRendersTheSection`).

## 8. Gaps and limitations

* `verify-beta` (signed) and `verify-package-reproducibility` are **not run**
  here: both need the private signing key and this phase never signs. The
  unsigned equivalents ran green, and `tests/release/rc2-evidence.sh` runs the
  signed gates automatically when `SIGNING_KEY` is provided.
* The evidence runs use the unsigned working-tree package
  (`PURSAE_DEV_UNSIGNED=1`) and install the frozen **signed** rc.2/rc.4 packages
  through the fixture's explicit dev switches for scenario B, the upgrade and the
  rollback. That is development evidence; the reviewer's signed rc.5 rerun
  exercises the same harnesses through the normal signed path
  (`scripts/run-rc5-evidence.sh PACKAGE PUBLIC_KEY OUTDIR`).
* Scenario F reports 3 checks on both versions, exactly as rc.4: Firefox is not
  installed locally and the harness does not download browsers.
* `scenario-B` records `force_required=no` (a plain install replaces rc.2). The
  candidate carries the same version as rc.4 by policy, so the rc.4 → candidate
  upgrade in `upgrade-<old>` is a same-version replacement: the CLI accepted it
  without `--force` on both versions, and the script records whichever happens.
