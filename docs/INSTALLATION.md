# Install and build

## Signed release candidate — test site only

The current candidate is **`0.1.0-rc.2`**, packaged as
`dist/pursae-web-app-0.1.0-rc.2.zip`. It is signed with a **disposable test key,
not a distribution key**, and it has not been submitted to Pursae Hub. Its exact
SHA-256, signature, content digest, source commit/tag and per-asset digests are
recorded in [docs/release/rc2/provenance.json](release/rc2/provenance.json) — read
them from there and verify the file you received, never from this page.

### 1. Obtain the rc.2 test public key and check it

The rc.2 public key is **not shipped inside the ZIP** and is **not** the rc.1 key.
Obtain `rc2-test-signing.pub` (a single base64 line, optionally with `#` comment
lines) from the same release channel that gave you the ZIP, then confirm it
matches the recorded fingerprint before trusting it:

| Field | Value |
| --- | --- |
| Public key | `B8YEQ7OpQ1fVzJzcwJM4QwkSdmzFu7xWPhN2YdHK7GA=` |
| Fingerprint (`sha256:` over the raw 32-byte Ed25519 key) | `sha256:c509f3e2b5b4f867518b2e775aa23fdf7b6b88179aa238837c5334f8bb148dde` |

```sh
# fingerprint of a key file you were given, without trusting it first
awk '!/^#/ && NF' rc2-test-signing.pub | base64 -d | sha256sum
```

`dist/alpha-signing.pub` is the **rc.1** public key. Its private key no longer
exists, and rc.2 is deliberately signed with a different key. A host that
trusted the rc.1 key must additionally trust the rc.2 key; the two are not
interchangeable.

### 2. Verify the package before uploading

```sh
.tools/bin/pursae plugin verify -pub rc2-test-signing.pub dist/pursae-web-app-0.1.0-rc.2.zip
# pursae-web-app 0.1.0-rc.2 (Pursae Web App): signature OK, digest <content digest>
```

Compare the printed content digest and the file's `sha256sum` with
`provenance.json`. Do not install a package whose signature does not verify
against the key whose fingerprint you checked in step 1.

### 3. Install or upgrade

1. Use Pursae **v0.6.6**. The manifest declares `"requires": "0.6.6"`; older
   hosts reject the package and newer hosts are untested.
2. **Plugins › Trusted Keys**: add the rc.2 public key if it is not already
   trusted. A running server reads trusted keys at start-up, so restart it (or
   add the key before starting it) — otherwise the install can still be refused.
3. **Fresh install:** **Plugins › Add Plugin › Upload Plugin**, upload the ZIP,
   activate. **Upgrade from any earlier signed build:** deactivate the old
   version **without deleting it**, then upload/replace the package, then
   activate again. Explicitly grant `content:html` (public manifest link and
   install controller) and `admin:scripts` (Web App admin UI and inline
   uploads); Pursae leaves both unticked by default. Grant only to trusted code.
   See [Security](SECURITY.md).
4. **Upgrading from the rc.1/alpha packages needs `--force` once.** Because the
   publisher key changed, Pursae refuses a plain replacement and prints
   `the package is signed by another key than the installed Pursae Web App (a
   different publisher); pass --force`. That is the key-change guard, not a
   signature bypass: the new key must still be in the trusted-key list. From the
   CLI:

   ```sh
   pursae plugin deactivate pursae-web-app
   pursae plugin install --force dist/pursae-web-app-0.1.0-rc.2.zip
   pursae plugin activate pursae-web-app \
     --grant=admin:pages,admin:scripts,options:read,options:write,rest:routes,content:filter,content:html,blocks:register,builder:widgets
   ```

   Existing settings, the published configuration and the locked application ID
   are preserved byte-for-byte by the upgrade (checked rc.1 → rc.2 → rc.1 → rc.2).

### 4. Configure the app

1. Open **Web App**. In **Branding**, choose one PNG or JPEG at least 512 × 512 to generate the 192, 512 and 180 px PNG icon sizes. Individual PNG overrides remain available. Existing settings and the published app ID are preserved on upgrade.
2. In **Screenshots**, use one Media Library or file-drop area per group. You can select existing public images or upload several files together. Edit labels, reorder using the arrows or drag handle, and replace or remove individual screenshots without deleting their source assets. Save the draft or switch tabs to keep the selection. For richer install metadata use at least one screenshot per group and a consistent ratio within each group. A Media Library file that was replaced under the same name keeps Pursae's `?v=` version parameter; it is accepted and stored.
3. Publish. Open the Publish tab and use **Check live website**; it anonymously checks this site's public HTML, manifest, image types and dimensions twice (a normal request and a revalidated one) and reports one cache outcome, including cached responses and withdrawal. It never changes state and follows no redirects. **If the live HTML is stale, purge Pursae Cache (including the front proxy/CDN where applicable)**, then check again. Confirm exactly one manifest is linked and the original images load. Publishing an unchanged configuration now says so explicitly instead of doing nothing silently.
4. Add the **Web App Install** editor block or `[pursae_web_app_install]` to a page. Shortcode attributes: `label`, `size` (normal/large), `appearance` (solid/outline), `align` (start/center/end). The control is hidden when JavaScript is disabled or the expected manifest link is absent/conflicting. No automatic promotion or offline mode is enabled.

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

The bootstrap-built CLI creates the signing key (keep it outside the repository;
its private file is mode 0600):

```sh
mkdir -p -m 700 "$HOME/.config/pursae-web-app/test-signing"
.tools/bin/pursae plugin keygen -out "$HOME/.config/pursae-web-app/test-signing/pwa-signing"
make package verify \
  SIGNING_KEY="$HOME/.config/pursae-web-app/test-signing/pwa-signing.key" \
  PUBLIC_KEY="$HOME/.config/pursae-web-app/test-signing/pwa-signing.pub"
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
a read-only artifact such as the preserved rc.1 ZIP is always refused.
`make build`, `make package` and `make verify-beta` also refuse to run unless the
SDK checkout is the pinned, clean upstream commit and `go.work` points at it
(`make bootstrap` fixes both).
Never enable unsigned installation on a production site.

For local tests, run the signed package in a disposable instance; see the prerequisites in `tests/live.py` and `tests/browser.mjs`. The reviewed core proposal is separate and should not be applied in the normal workflow.
