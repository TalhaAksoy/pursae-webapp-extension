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

**Rollback rc.3 → rc.2.** The target is an older version and must be forced
(`--force`, with the same test key still trusted; `--force` does not skip
signature verification). Consequences, to be measured in the candidate phase
(8b) and currently **pending**:

* The published core configuration is unchanged and rc.2 continues to serve the
  same manifest/identity (state shape unchanged, above).
* The Studio option is preserved byte for byte but rc.2 does not read it: the
  designed install interface, landing page server output, inline QR and
  promotion stop rendering. Nothing is deleted, and a later rc.3 re-upgrade sees
  the same Studio data.
* A page containing a shortcode rc.2 does not know
  (`[pursae_web_app_landing]`, `[pursae_web_app_qr]`, `[pursae_web_app_banner]`)
  is expected to render the shortcode as raw text, because rc.2 does not register
  it. **PENDING 8b verification** — do not rely on the exact rendering until the
  rollback run is recorded.
* The rc.2 Publish screen still offers its own purge/recovery steps; the rc.3
  Studio warnings (for example the QR home-change warning) disappear with the
  Studio UI.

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
