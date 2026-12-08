# Install and build

## Signed release candidate — test site only

The current candidate is **`0.1.0-rc.3`**, packaged as
`dist/pursae-web-app-0.1.0-rc.3.zip`. It is signed with the **same disposable test
key as rc.2** (the key is reused for rc.3; no new key), it is **not** a
distribution key, and it has not been submitted to Pursae Hub. Its exact SHA-256,
signature, content digest, source commit/tag and per-asset digests are recorded in
[docs/release/rc3/provenance.json](release/rc3/provenance.json) — read them from
there and verify the file you received, never from this page. (In Phase 8a that
file describes the signed verification build; the candidate build regenerates it.)

### 1. Obtain the test public key and check it

The public key is **not shipped inside the ZIP**. Obtain `rc2-test-signing.pub`
(the rc.2/rc.3 test key; a single base64 line, optionally with `#` comment lines)
from the same release channel that gave you the ZIP, then confirm it matches the
recorded fingerprint before trusting it:

| Field | Value |
| --- | --- |
| Public key | `B8YEQ7OpQ1fVzJzcwJM4QwkSdmzFu7xWPhN2YdHK7GA=` |
| Fingerprint (`sha256:` over the raw 32-byte Ed25519 key) | `sha256:c509f3e2b5b4f867518b2e775aa23fdf7b6b88179aa238837c5334f8bb148dde` |

```sh
# fingerprint of a key file you were given, without trusting it first
awk '!/^#/ && NF' rc2-test-signing.pub | base64 -d | sha256sum
```

`dist/alpha-signing.pub` is the **rc.1** public key. Its private key no longer
exists. A host that trusted the rc.1 key must additionally trust the rc.2/rc.3
key; the two are not interchangeable.

### 2. Verify the package before uploading

```sh
.tools/bin/pursae plugin verify -pub rc2-test-signing.pub dist/pursae-web-app-0.1.0-rc.3.zip
# pursae-web-app 0.1.0-rc.3 (Pursae Web App): signature OK, digest <content digest>
```

Compare the printed content digest and the file's `sha256sum` with
`provenance.json`. Do not install a package whose signature does not verify
against the key whose fingerprint you checked in step 1.

### 3. Install or upgrade

1. Use Pursae **v0.6.6**. The manifest declares `"requires": "0.6.6"`; older
   hosts reject the package and newer hosts are untested.
2. **Plugins › Trusted Keys**: add the public key if it is not already trusted. A
   running server reads trusted keys at start-up, so restart it (or add the key
   before starting it) — otherwise the install can still be refused.
3. **Fresh install:** **Plugins › Add Plugin › Upload Plugin**, upload the ZIP,
   activate. Explicitly grant `content:html` (public manifest link and install
   controller) and `admin:scripts` (Web App admin UI and inline uploads); Pursae
   leaves both unticked by default. Grant only to trusted code. See
   [Security](security.md).
4. **Upgrade rc.2 → rc.3 needs no `--force`.** Both builds are signed by the same
   test key and rc.3 is newer, so Pursae replaces an active rc.2 installation
   directly (`../pursae/internal/server/plugins.go:1337-1345` refuses only an
   older version or another signer; the check runs at `:1399-1401`). Measured on
   a disposable fixture: `pursae plugin install pursae-web-app-0.1.0-rc.3.zip`
   printed `Success: Updated pursae-web-app to 0.1.0-rc.3.` (exit 0, no
   `--force`) and the plugin stayed active.

   ```sh
   pursae plugin install dist/pursae-web-app-0.1.0-rc.3.zip
   pursae cache flush
   ```

5. **Upgrading from rc.1/alpha packages needs `--force` once.** Because the
   publisher key changed (rc.1 → rc.2), Pursae refuses a plain replacement and
   prints `the package is signed by another key than the installed Pursae Web App
   (a different publisher); pass --force`. That is the key-change guard, not a
   signature bypass: the new key must still be in the trusted-key list. From the
   CLI:

   ```sh
   pursae plugin deactivate pursae-web-app
   pursae plugin install --force dist/pursae-web-app-0.1.0-rc.3.zip
   pursae plugin activate pursae-web-app \
     --grant=admin:pages,admin:scripts,options:read,options:write,rest:routes,content:filter,content:html,blocks:register,builder:widgets
   ```

   Existing settings, the published configuration and the locked application ID
   are preserved byte-for-byte by the upgrade (checked rc.1 → rc.2 → rc.1 → rc.2;
   the rc.2 core state JSON is unchanged in rc.3 and covered by a Go round-trip
   test). `--force` is also required for a rollback to an older version; see
   [upgrade-and-rollback](release/upgrade-and-rollback.md).

### 4. Configure the app

1. Open **Web App**. In **Branding**, choose one PNG or JPEG at least 512 × 512 to generate the 192, 512 and 180 px PNG icon sizes. Individual PNG overrides remain available. Existing settings and the published app ID are preserved on upgrade.
2. In **Screenshots**, use one Media Library or file-drop area per group. You can select existing public images or upload several files together. Edit labels, reorder using the arrows or drag handle, and replace or remove individual screenshots without deleting their source assets. Save the draft or switch tabs to keep the selection. For richer install metadata use at least one screenshot per group and a consistent ratio within each group. A Media Library file that was replaced under the same name keeps Pursae's `?v=` version parameter; it is accepted and stored.
3. Publish. Open the Publish tab and use **Check live website**; it anonymously checks this site's public HTML, manifest, image types and dimensions twice (a normal request and a revalidated one) and reports one cache outcome, including cached responses and withdrawal. It never changes state and follows no redirects. **If the live HTML is stale, purge Pursae Cache (including the front proxy/CDN where applicable)**, then check again. Confirm exactly one manifest is linked and the original images load. Publishing an unchanged configuration says so explicitly instead of doing nothing silently.
4. Add the **Web App Install** editor block or `[pursae_web_app_install]` to a page. Shortcode attributes: `label`, `size` (normal/large), `appearance` (solid/outline), `align` (start/center/end). The control is hidden when JavaScript is disabled or the expected manifest link is absent/conflicting.
5. **Optional Web App Studio** (all off by default, nothing public until published): **Promote** contains the [Installation Designer](guides/installation-designer.md), [Screenshot Designer](guides/screenshot-designer.md), [Landing Page](guides/landing-page.md), [QR Code Generator](guides/qr-code.md) and [Smart Install Banner](guides/smart-banner.md). Enable only what you need; with every module off the public output is byte-identical to rc.2. Publishing now also asks the core cache-purge endpoint through your own admin session and reports the result; when it cannot, purge Pursae Cache → Toolbox → Purge All manually. No Service Worker or offline mode is registered.

Publishing can be reversed from the dashboard. Unpublish, purge caches, then deactivate/delete if desired. This version does not create a persistent worker and cannot remove an app already installed through the browser. Existing PWA configurations must be removed/migrated explicitly by the site owner.

## Build yourself

Requires Go 1.27.4 (minimum 1.27.1, as declared in `go.mod`), Node.js (minimum
major 20; 24.22.1 verified), git, make and Python 3 for the full gate. The SDK is
checked out at `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` (tag `v0.6.6`). From
this source directory:

```sh
# Clones/verifies ../pursae, builds the official CLI into .tools/bin/pursae and
# writes the gitignored go.work. Pass GO=... when Go is not on PATH.
make bootstrap GO=/path/to/go
make doctor    GO=/path/to/go

make build          # plugin.wasm
make lint test
make verify-reproducibility

# Full release gate; the ZIP version is read from plugin.json.
make verify-beta SIGNING_KEY=/private/directory/pwa-signing.key PUBLIC_KEY=/private/directory/pwa-signing.pub
```

The bootstrap-built CLI creates a signing key (keep it outside the repository;
its private file is mode 0600), but rc.3 is signed with the existing rc.2 test
key and **no new key is generated for rc.3**:

```sh
make package verify \
  SIGNING_KEY="$HOME/.config/pursae-web-app/test-signing/rc2-test-signing.key" \
  PUBLIC_KEY="$HOME/.config/pursae-web-app/test-signing/rc2-test-signing.pub"
```

`make build` runs the official CLI's WASI reactor command
(`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -buildmode=c-shared`) with
`-trimpath -buildvcs=false`, and `make package` packs the result with the
official `pursae plugin pack`, including asset digests. The flags and the rc.1
wasm provenance are documented in
[docs/release/rc2/wasm-provenance.md](release/rc2/wasm-provenance.md); the
toolchain table and clean-machine setup are in
[docs/release/rc2/build-environment.md](release/rc2/build-environment.md). Doubt
about a checkout is resolved by `make doctor`, not by guessing.

Import only the public key onto sites; keep the private key out of source and
build directories. To verify an existing artifact: `make verify
PUBLIC_KEY=/path/to/rc2-test-signing.pub`. `make package` builds into `.build/`
first and **never silently replaces** a candidate: identical bytes keep the
existing file, different bytes abort (pass `FORCE=1` to replace on purpose), and
a read-only artifact such as the preserved rc.1/rc.2 ZIP is always refused.
`make build`, `make package` and `make verify-beta` also refuse to run unless the
SDK checkout is the pinned, clean upstream commit and `go.work` points at it
(`make bootstrap` fixes both). Never enable unsigned installation on a
production site.

`make provenance` and `make report-tests` derive their output directory from the
version in `plugin.json` (rc.3 → `docs/release/rc3/`); they never edit the rc.2
records in `docs/release/rc2/` or `release/rc.2/`.

## Development installs (never for a real site)

`tests/release/fixture.sh` and `tests/studio/run-phase*.sh` can install an
**unsigned** working-tree build on a disposable fixture. That mode requires both
`PURSAE_ALLOW_UNSIGNED_PLUGINS=1` and the `plugin_allow_unsigned` option, and it
is only enabled for the fixture they start.

`scripts/run-studio-evidence.sh` runs the **whole** evidence set against one
package and writes one log plus a `*.result.json` sidecar per run:

```
scripts/run-studio-evidence.sh PACKAGE PUBLIC_KEY OUTDIR   # signed package
scripts/run-studio-evidence.sh --dev OUTDIR                # unsigned dry run
```

The set is: the Studio phase harnesses (`tests/studio/run-phase2..7.sh`), the
RC.5 harnesses (`run-rc5-p3.sh` = shell + Installation, `run-rc5-p4.sh` =
Screenshots + the ported designer harness, `run-rc5-p5.sh` = Share & Promote),
the rc.3 regression audit (`tests/release/regression-rc4.sh`), the rc.2
harnesses (`live.py` standard/stale/withdraw, `browser.mjs`,
`live-check-browser.mjs`, `release/axe.mjs`, `admin-visual.mjs`, `admin-browser.mjs`
and the subscriber check). Run it once per Pursae version by passing `PURSAE=`:

```
PURSAE=.tools/bin/pursae-0.6.9 scripts/run-studio-evidence.sh --dev .build/rc5-p6/evidence-dev-069
PURSAE=.tools/bin/pursae       scripts/run-studio-evidence.sh --dev .build/rc5-p6/evidence-dev-066
```

It never signs, tags, pushes or publishes; the signing key is never read.

For local tests, run the signed package in a disposable instance; see the
prerequisites in `tests/live.py` and `tests/browser.mjs`. The reviewed core
proposal is separate and should not be applied in the normal workflow.
