# Upgrade, signed update and rollback

## rc.1 -> rc.2 -> rc.1 -> rc.2 (measured, 2026-12-03)

Executed on one disposable fixture with the plugin **active** before every
deactivation (`scripts/swap-package.sh`, which prints `status`/`version` before
deactivating): deactivate → `pursae plugin install [--force]` → activate with the
same explicit grants → server restart → `pursae cache flush`. Every step is
captured and compared with `tests/release/upgrade_rollback.py`; the logs are in
`docs/release/rc2/evidence/upgrade-*`.

| Step | Stored option | Live manifest | Result |
| --- | --- | --- | --- |
| rc.1 baseline (published + differing draft) | `d175dedac81c604a…` | `231453958cff5c05…` | — |
| rc.1 → rc.2 | `d175dedac81c604a…` | `231453958cff5c05…` | **identical**, 9/9 compared fields |
| rc.2: Media Library file replaced, `?v=` URL published | `812ea0e1016688af…` | `5b698e58b10769f5…` | the rc.2 feature under test, manifest 200 |
| rc.2 → rc.1 rollback | `812ea0e1016688af…` (unchanged) | `5390ed022676d79b…`, **503 `web_app_invalid`** | **the state survives but rc.1 refuses to serve it** — see below |
| rc.1: images re-saved without the version (normal admin forms) | `ba0025f59a670449…` | `45faea2f60ed0208…`, 200, no `?v=` | recovery works |
| rc.1 → rc.2 re-upgrade | `ba0025f59a670449…` (unchanged) | `45faea2f60ed0208…` (unchanged) | **identical**, 9/9 compared fields |

`--force` is required in both directions: the publisher key changed (rc.1 is
signed by the lost alpha key, rc.2 by the new test key) and the rollback is also
an older version. `--force` does not bypass signature verification; the new key
must still be trusted.

**Downgrade limitation (new finding).** rc.1's URL validator rejects *every*
query string, so a publication that carries Pursae's `?v=` file-version URL makes
rc.1's `manifest` endpoint answer `503 web_app_invalid` after a rollback, even
though the stored option is byte-identical. Nothing is lost and no data is
corrupted; the fix is the one an administrator can perform in the rc.1 UI:
open **Branding**, re-select the icon files (the Media Library still serves the
replaced file under its plain URL), save and publish. That restores a 200
manifest (`rc2/evidence/upgrade-rollback-recovery.log`) and the subsequent
rc.1 → rc.2 re-upgrade is byte-identical again. Recreating the versioned state
*from* rc.1 is impossible by design, because rc.1 cannot save such a URL.

Consequence for operators: rolling back to rc.1 after having used a replaced
Media Library file requires that extra re-save+publish step. See
[known-limitations](known-limitations.md) item 12.

## rc.2 → rc.3 (candidate; same test key)

**Upgrade.** rc.2 and rc.3 are signed with the **same** disposable test key, so a
plain install upgrades an active rc.2 installation: Pursae refuses a replacement
only for an older version or a different signer (`../pursae/internal/server/plugins.go:1337-1345`,
checked at `:1399-1401`). Measured on a disposable fixture: rc.2 active →
`pursae plugin install pursae-web-app-0.1.0-rc.3.zip` printed
`Success: Updated pursae-web-app to 0.1.0-rc.3.` (exit 0, no `--force`) and the
plugin stayed active. No key change, no deactivate step.

**State.** The core `State`/`Config` JSON shape is unchanged from rc.2. A Go test
marshals a state with the current code, decodes it with a frozen copy of the rc.2
struct, re-encodes it byte for byte and decodes that again with the current code
(`internal/config/config_compat_test.go`). A published rc.2 configuration is
therefore read unchanged by rc.3 and written in a shape rc.2 can read. Studio data
is stored in a **separate** option, so it cannot be dropped by rc.2's core-state
re-marshalling.

**Rollback rc.3 → rc.2 (measured, Phase 8b).** The target is an older version
and must be forced (`--force`, with the same test key still trusted; `--force`
does not skip signature verification). Measured on one disposable fixture with
`tests/release/studio-rollback.sh` (signed rc.3 candidate → rc.2 → rc.3, the
candidate published through the real admin UI with every Studio module on). The
whole transcript is `docs/release/rc3/evidence/upgrade-rollback-studio.log`.

| Step | Core option | Studio option | Public manifest | Public surfaces |
| --- | --- | --- | --- | --- |
| rc.3 (all-on, published) | `8ab578c0…` | present, `2fa0c0da…`, 4,888 B | `17959e4d…` | island, landing, QR, banner |
| rc.3 → rc.2 (`--force`) | `8ab578c0…` **unchanged** | `2fa0c0da…` **byte-identical** | `17959e4d…` **unchanged**, 200 | no Studio markup at all |
| rc.2 → rc.3 (plain install) | `8ab578c0…` **unchanged** | `2fa0c0da…` **byte-identical** | `17959e4d…` **unchanged**, 200 | island, landing, QR, banner **identical** after nonce/asset-version normalisation |

`--force` is required in that direction (older version). The re-upgrade is a plain
install (newer version, same signer) and leaves the plugin active.

* **Shortcodes rc.2 does not know render as raw text.** Measured HTML after the
  rollback: `/app/` contains the literal `[pursae_web_app_landing]`, `/qr/`
  contains `[pursae_web_app_qr]`, `/promo/` contains
  `[pursae_web_app_banner]`. On `/` (only the rc.2 install shortcode) no Studio
  marker remains. rc.2 does not register these tags, so it leaves them as page
  text.
  **Mitigation:** before rolling back, remove the landing/QR/banner placements or
  unpublish (or draft) the pages that carry them; rc.2 then serves the core app
  and the visitor never sees the raw tag. Nothing is deleted by the plugin, and a
  later re-upgrade restores the surfaces because the Studio option was preserved.
* **The Studio option is preserved untouched by rc.2** (same sha256 before and
  after), and the re-upgrade renders exactly the same island and pages (normalised
  page hashes identical; only the per-request nonces and the `?ver=` cache-buster
  differ between two runs, and the asset version is the same because both runs are
  the same rc.3 build).
* **Core state round-trips.** The core option hash is identical at all three
  steps, the locked identity (`/`) is unchanged and the manifest bytes are
  unchanged; this is the same byte-level claim as the rc.1/rc.2 runs above.
* The rc.2 Publish screen still offers its own purge/recovery steps; the rc.3
  Studio warnings (for example the QR home-change warning) disappear with the
  Studio UI.

## Same-site upgrade (rc.2 → rc.3, measured)

`tests/release/studio-scenario-b.sh` (evidence
`docs/release/rc3/evidence/scenario-B.log`) installs the frozen rc.2 package,
publishes the core app through the admin forms, leaves a **differing draft**
(`Draft saved on rc.2`), then installs the rc.3 candidate:

* A **plain `pursae plugin install` replaced rc.2 without `--force`** (exit 0,
  `Success: Updated pursae-web-app to 0.1.0-rc.3.`), as expected for a newer
  version from the same signer.
* Core option bytes, identity (`/`, `start_url`, `scope`), icons, screenshots,
  shortcuts, the published manifest bytes and the saved draft name are
  **identical**; the Studio option is still absent (`present: False`), i.e. an
  upgraded rc.2 site starts with every Studio module off.
* The public HTML of `/` (a page without rc.3 shortcodes) is **byte-identical
  after normalisation**, where normalisation masks exactly: the admin CSRF nonce,
  the CSP script nonce, `pwa_revision`/`pwa_studio_revision`, the core comment
  form's `wpgo_ct` token, and `?ver=` on plugin/core asset URLs.

## Same-site upgrade (rc.1 baseline)

Baseline: signed alpha.5 with a published app and separately saved draft. Recorded the entire plugin option and the public manifest, then deactivated → installed rc.1 → reactivated with the same explicit grants → restarted → cache flush.

Result: **stored draft, published snapshot, stable application identity (`/`) and public manifest were byte-identical** before and after. Repeated rc.1 → alpha.5 (forced older ZIP) → rc.1 on the same database: byte-identical at each step. The public HTML still linked exactly one manifest. No schema migration was needed (state schema remains 1). This is package/CLI rollback, not an automatic in-panel rollback.

## Minimum version

The signed rc.1 ZIP installed on the clean fixture (Pursae 0.6.6) and activated. On v0.6.5 it was correctly rejected: "requires wpgo 0.6.6 or newer (running 0.6.5)". No claim is made for versions newer than the tested v0.6.6.

## Signed package and tampering

Official `pursae plugin verify` passed for the alpha key and rejected: unrelated trusted key, corrupt archive, flipped signature, tampered CSS/JS asset, tampered wasm, and missing `plugin.json`. Rebuilding the same source with the same key produced a byte-identical ZIP. The alpha signing key is a **test key**, not a distribution key. No private key is in the source tree or package.

## Recovery

A forced database write failure made the publication POST render "Settings could not be saved"; the previous public manifest stayed byte-identical. A failed second icon-variant upload kept the previous draft icon URL and published manifest unchanged while the first successfully uploaded file remained in Media Library (orphan files are possible). Unpublish → publish preserved identity; rollback preserved all state.

## Limitations

Automatic rollback is not provided by the host. The manual procedure above is documented and was executed. An already installed browser app was not tested through a plugin rollback; the installed desktop app was verified to launch after normal upgrade of the site.

## rc.3 → rc.4 (candidate; same test key, measured)

rc.4 fixes the rc.3 post-tag audit findings and keeps rc.3's option schemas
unchanged. Evidence: `docs/release/rc4/evidence/upgrade-rc3-rc4.log`.

* **Plain install, no `--force`.** An all-on rc.3 site (scenario A through the
  real admin UI) was upgraded with
  `pursae plugin install pursae-web-app-0.1.0-rc.4.zip`: exit 0, no `--force`,
  `pursae plugin get` reports `0.1.0-rc.4` and `status active`, and the 4918-byte
  Studio option is preserved with an identical sha256
  (`9291c9f7…`). Core option bytes, the locked identity and the public manifest
  are byte-identical, the four public pages keep exactly their markers, and the
  normalised page bytes match (only per-request nonces and the `?ver=` cache
  buster differ). `compare-studio --mode reupgrade`: `differences: 0`.
* **The shared promotion rules module is a public-page asset change.** The
  upgraded page requests `install.js`/`install.css` as before and, only because
  the published promotion is on, `promotion-rules.js` before the Studio public
  bundle. A page without a promotion never requests it (checked on `/` in the
  same run: `home_does_not_preload_the_rules: true`).

## rc.2 → rc.4 and rc.4 → rc.2 → rc.4 (measured)

Both flows use real signed packages and the same test key.

* **rc.2 → rc.4** (`docs/release/rc4/evidence/scenario-B.log`, the scenario-B
  flow re-run with the rc.4 candidate): a plain `plugin install` replaced an
  active rc.2 **without** `--force`; the core option, identity, manifest bytes,
  screenshots, icons, shortcuts and the saved draft are byte-identical, the
  Studio option is still absent (an upgraded rc.2 site starts all-off) and the
  normalised public HTML of `/` matches. `comparison: identical`.
* **rc.4 → rc.2 → rc.4** (`docs/release/rc4/evidence/upgrade-rollback-studio.log`):
  the target rc.2 is older, so `--force` is required (the same key still has to
  be trusted). Core option, Studio option (`a35be374…`, 4888 B) and public
  manifest are byte-identical at all three steps. Under rc.2 the Studio surfaces
  disappear and the `/app/`, `/qr/`, `/promo/` shortcodes render as raw text
  (rc.2 does not register them); the re-upgrade restores every surface with
  identical normalised page bytes. The rc.3 limitation and its mitigation
  (remove/unpublish those placements before rolling back) apply unchanged.

## rc.4 → rc.5 (candidate; same test key)

rc.5 adds exactly one field to the **Studio** option: `core_rev`, a sha256 over
the canonical encoding of the core publication the live Studio copy was published
with (ARCHITECTURE §11.1). The core `State`/`Config` JSON shape and the whole
Studio section schema are unchanged.

* **rc.4 → rc.5 (upgrade).** A Studio option written by rc.4 has no `core_rev`.
  rc.5 accepts a **missing** binding while a valid core publication exists, so
  every Studio surface keeps rendering exactly as before until the next publish
  records one. Covered by `TestPublicStudioSurfacesAcceptMissingBinding` and by
  the frozen-rc.4 decode in `internal/studio/studio_compat_test.go`.
* **rc.5 → rc.4 (rollback).** rc.4 decodes an rc.5-written Studio option without
  an error: `encoding/json` ignores the unknown `core_rev` field, and every field
  rc.4 knows is preserved (`TestRC4DecodesRC5Option`). An rc.4 save or publish
  rewrites the option without `core_rev` (rc.4 re-marshals its own struct), and
  that value decodes back in rc.5 with no binding and identical sections
  (`TestRC4RewriteStillDecodesInRC5`) — the rc.4 → rc.5 rule covers the return
  trip, so rendering is unchanged after a rollback and re-upgrade.
* **rc.2 and rc.4 keep the core state byte-identical**:
  `internal/config/config_compat_test.go` was not touched and still passes; the
  Golden all-off output (`golden_test.go`) is unchanged.
**Measured on one disposable fixture (2026-12-08, Pursae 0.6.6, PostgreSQL 17,
loopback HTTP, CLI-seeded options).** The working tree was built unsigned
(`PURSAE_DEV_UNSIGNED=1`, wasm sha256 `916b4278…`), a page `/app/` was created
with `[pursae_web_app_landing]`, and the two plugin options were written as
`wasm:pursae-web-app:*` (plugin options live under that key; a plain
`pursae option update plugin_pursae_web_app_state` writes a *core* option and is
invisible to the plugin). Public surfaces checked with `curl`:

| Studio option state | `/` (island) | `/app/` (landing component) | manifest |
| --- | --- | --- | --- |
| `core_rev` = the published core Live | present | present | 200 |
| `core_rev` = a different digest (simulated half publish) | **absent** | **absent** | 200 (core unaffected) |
| no `core_rev` at all (rc.4-written shape) | present | present | 200 |
| after installing the **signed rc.4 package** (`dist/pursae-web-app-0.1.0-rc.4.zip`, wasm `aae047f6…`, `--force`, same grants) | present | present | 200 |
| after rolling forward to the rc.5 build again | present | present | 200 |

So rc.4 really decoded an rc.5-written Studio option (unknown `core_rev`
ignored, every section kept) and rendered it, and rc.5 rendered the option again
after the round trip through the missing-binding rule.

The admin **form** paths are now measured live as well:
`tests/release/p0-replay.mjs` (its own evidence run, `p0-replay`) publishes an
all-on site, stores a binding that belongs to no publication, and drives the
retry and the failed-unpublish cleanup through the real screens. See
[the P0 replay](#p0-replay-18-ab-measured-live) below.

### P0 replay (§18 A/B, measured live)

`tests/release/p0-replay.sh` on a disposable fixture (Pursae 0.6.6 and 0.6.9,
screenshots in the run's `EVIDENCE_DIR`, `p0-<version>-*.png`):

| Step | Observed |
| --- | --- |
| publish with every Studio module on (installation window, landing page created + published, QR, banner) | all four public surfaces render, `core_rev` recorded |
| store a `core_rev` that belongs to no publication (simulates a failed second write or a restored old copy) | action-bar pill `data-state="incomplete"`, text **"Publication incomplete — Retry"**, the Overview alert and a `retry_studio` control; `/`, `/app/`, `/qr/`, `/promo/` render **no** Studio surface and **no** Studio stylesheet; the manifest endpoint stays 200 (the core publication is untouched) |
| click **Retry publication** | notice "Studio publication completed…", `core_rev` rewritten, and all four surfaces are byte-for-byte the surfaces that were published before |
| withdraw the core publication only (Studio live copy left behind) | no public Studio surface, manifest 404, same pill + cleanup retry |
| click the cleanup retry | `live` cleared, `core_rev` cleared, the incomplete notice disappears |

### The page cache after a repair or a withdrawal

The option write itself does not touch the host page cache (Pursae purges on
some option writes, but the plugin must not depend on that). A page cached
before the change therefore keeps serving the old HTML until a purge. Two
consequences, both measured by `p0-replay` part (c):

* **A cached page keeps advertising a withdrawn app** until the page cache is
  purged, even though every server-side surface is suppressed. The run warms `/`
  with the island, blocks the purge route, withdraws the app through the admin
  (confirmed dialog) and shows the cached page still carrying
  `id="pwa-studio-data"` (header `X-Wpgo-Cache: hit`).
* **The in-page purge really purges.** Clicking **Purge page cache** (Overview →
  Diagnostics) through the administrator's own session posts
  `/wp-json/pursae/v1/cache/purge`; on both fixture versions the control reported
  "Page cache purged." and the next request was a cache **miss** that no longer
  carried the island. This settles the phase-3 doubt: the control is not a
  no-op, and the phase-3 note that only the CLI purge worked was wrong for these
  host versions.

Because of the first point, the retry **and** the withdrawal now request the same
automatic purge a publish performs (`data-pwa-just-published` →
`assets/js/admin-experience.js`). Before phase 7 only a publish did, so a
completed retry left the cached page hiding the surfaces it had just restored.
`TestRetryAndUnpublishRequestTheAutomaticPageCachePurge` is the fail-before test
(it fails with the attribute removed) and `p0-replay` part (c) is the live
measurement. The manual instruction (Pursae Cache → Toolbox → Purge All, or
`pursae cache flush`) stays documented as the fallback when the route is missing
or refuses the request.

### Studio binding after a rollback (R-a, measured with real packages)

`tests/release/studio-rollback.sh` (evidence run `rollback-<old>-roundtrip`)
publishes an all-on site with the candidate, rolls back to the frozen rc.4
package (`--force`, same test key), publishes a **core-only** change through
rc.4's own admin forms (`pwa_step=1` save + `pwa_step=5` publish, the legacy
contract rc.5 still accepts), and installs the candidate again:

| Observation | Result |
| --- | --- |
| rc.5 → rc.4 rollback, no publish | `core` option, `Studio` option (bytes) and manifest **identical**; the same Studio surfaces public on `/`, `/app/`, `/qr/`, `/promo/` (`compare-studio --mode capable`: 0 differences) |
| rc.4 core-only publish | rc.4 rewrites the core option and **keeps** the `core_rev` it does not understand (measured: `core_rev_kept: true`), so the stored binding no longer matches the publication |
| forward install to rc.5 | every Studio surface is **hidden** (island, landing, QR, banner) and the action bar shows **"Publication incomplete — Retry"** with the Overview alert and the retry control |
| click **Retry publication** | the surfaces come back, the studio live copy is rewritten from the draft, the binding matches again; a final comparison shows the same surface set on every page, the same locked identity and a 200 manifest |

**Decision: no automatic heal.** A re-bind would have to rewrite `core_rev` to
the current publication whenever the live copy validates on its own. That cannot
distinguish this case from the case the binding exists for: a publish whose
Studio write failed leaves exactly the same shape (valid core publication, valid
but *older* Studio live copy). Healing automatically would revive a stale display
window, landing copy, banner or QR code as if it belonged to the new publication
— including a QR code that still encodes the previous address. Retrying is one
click, it is idempotent, it publishes the same Studio settings against the
publication that is live now, and it never changes the published Web App. The
Overview alert now says so explicitly, so an owner who has just upgraded or
rolled back reads the state as expected instead of as damage:
*"An upgrade or a rollback that republished the app also leaves this state,
because the older release does not record the Studio binding: Retry publishes
the same Studio settings against the publication that is live now."*

Operator recipe after a rollback that republished the app in the older release:
open the Web App screen (the pill says **Publication incomplete — Retry**),
click **Retry publication**, then check the public site. If the QR code is on,
confirm on the QR screen that the draft target is still the one you want (rc.4
drops `qr.page_path`, see [QR page destination](#qr-page-destination)).

### The destination check and multilingual sites (R-b)

**What the check gates, exactly.** The landing/QR destination check is the
anonymous same-origin GET that `assets/js/admin-live-check.js` runs for the
published (and, on the Share screens, the draft) QR destination:
`[name="pwa_action"][value="publish"]` — the global action bar's primary publish
control — is disabled while the destination does not verify
(`setPublishBlocked`). It gates **nothing else**: the server-side publish path has
no such rule, the draft saves are unaffected, and the check never blocks a
non-QR change permanently (running the check again re-enables the control as
soon as it passes).

**The rule.** `sameAddress(expected, final)` compares origin + path after
trimming a trailing slash and lower-casing the path. Two normalisations the
owner's real site applies therefore no longer fail the check:

* a trailing-slash difference (`/app` vs `/app/`);
* a case-only difference (`/app/` vs `/App/`), which WordPress and common
  servers answer with a canonicalising redirect.

A **query or fragment is a real difference** and is never normalised: a query can
select another language, and the check must not adopt an address it has not
verified. The same rule is implemented in `assets/js/share-lib.js`
(`addressKey`/`sameAddress`/`redirectAddress`) and mirrored in
`assets/js/admin-live-check.js`; `tests/share-lib.test.mjs` and
`tests/live-check.test.mjs` pin the same vectors (trailing slash, case, query,
fragment, another origin, another port, another path).

**The message.** A real same-origin redirect now says exactly which address to
use, so the fix is one paste: *"The page redirects to /en/app/ — use that
address."* — followed by "Nothing was saved and nothing is published until you
publish the address that answers without a redirect." The draft keeps the address
the owner typed; the check never writes the final URL into the form. A redirect
that leaves the site keeps the stricter sentence ("It ends at another site, so a
QR code cannot encode it"). The Share screen's lifecycle line uses the same
wording through `share.redirectAddress`.

### QR page destination

RC.5 adds two values **inside** the Studio `qr` section (not new top-level
fields): `target = "page"` and `page_path` (`"page_path,omitempty"`).

| Direction | What happens | Evidence |
| --- | --- | --- |
| rc.4 → rc.5 | rc.4 never writes `page`, so nothing changes. A stored `target=landing/home` is read as before. | `internal/studio/studio_compat_test.go`, the Go suite |
| rc.5 → rc.4, no republish | rc.4 decodes the option (`encoding/json` ignores `page_path`), keeps the generated artifact and renders it: the public code still decodes to the page the administrator chose. rc.4's admin reports the target as an invalid choice, which is honest — the option really does hold a value rc.4 does not know. | `TestRC4RollbackWithAPageTargetNeverRendersABrokenQR` |
| rc.5 → rc.4, republish in rc.4 | rc.4 has no resolver for `page`: its frozen `qrTargetURL` sends every non-`landing` target to the website home, and its radio card for a non-`landing` target shows **My website** as selected. Its UI therefore never claims one address while encoding another; the destination silently becomes the home page. | the frozen rc.4 resolver is reproduced in the same test (`rc4TargetURL`) |
| rc.4 → rc.5 after a rollback | The rc.4 save dropped `page_path`. rc.5 decodes the value (no schema error), `ValidateQR` reports `qr.page_path`, and the next publish is refused until a page is chosen again — the server never encodes an address it cannot vouch for. | `TestRC4RollbackWithAPageTargetNeverRendersABrokenQR`, `TestQRPageTargetEncodesOnlyAValidatedPath` |

The artifact itself is never rewritten by a rollback: only publishing
regenerates it, and rc.4's regeneration is consistent with what rc.4 shows. If you
rely on the page destination, re-pick the page after rolling back up.
