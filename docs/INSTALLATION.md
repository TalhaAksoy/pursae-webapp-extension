# Install and build

## Signed alpha — test site only

1. Use Pursae **v0.6.6**. Start on an HTTPS staging site with a theme that prints the standard head.
2. Verify the ZIP before uploading. The accompanying `dist/alpha-signing.pub` is the test build signer. Check its provenance before trusting it (never accept a key merely because it came with a downloaded ZIP).
3. In **Plugins › Trusted Keys**, add the public key if it is not already trusted. In **Plugins › Add Plugin › Upload Plugin**, upload `dist/pursae-web-app-0.1.0-alpha.5.zip`. For an upgrade, **deactivate the old version without deleting it**, upload/replace, then activate again. Explicitly grant `content:html` (public manifest link and install controller) and `admin:scripts` (Web App admin UI and inline uploads); Pursae leaves both unticked by default. Grant only to trusted code. See [Security](SECURITY.md).
4. Open **Web App**. In **Branding**, choose one PNG or JPEG at least 512 × 512 to generate the 192, 512 and 180 px PNG icon sizes. Individual PNG overrides remain available. Existing settings and the published app ID are preserved on upgrade.
5. In **Screenshots**, use one Media Library or file-drop area per group. You can select existing public images or upload several files together. Edit labels, reorder using the arrows or drag handle, and replace or remove individual screenshots without deleting their source assets. Save the draft or switch tabs to keep the selection. For richer install metadata use at least one screenshot per group and a consistent ratio within each group.
6. Publish. Open the Publish tab and use **Check live website**; it anonymously checks this site's public HTML, manifest, image types and dimensions, including cached responses and withdrawal. It never changes state and follows no redirects. **If the live HTML is stale, purge Pursae Cache (including the front proxy/CDN where applicable)**, then check again. Confirm exactly one manifest is linked and the original images load.
7. Add the **Web App Install** editor block or `[pursae_web_app_install]` to a page. Shortcode attributes: `label`, `size` (normal/large), `appearance` (solid/outline), `align` (start/center/end). The control is hidden when JavaScript is disabled or the expected manifest link is absent/conflicting. No automatic promotion or offline mode is enabled.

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

Import only the public key onto sites; keep the private key backed up and out of
source and build directories. To verify an existing artifact: `make verify
PUBLIC_KEY=dist/alpha-signing.pub`. `make package` refuses to overwrite an
existing read-only artifact, so the preserved rc.1 ZIP cannot be clobbered.
Never enable unsigned installation on a production site.

For local tests, run the signed package in a disposable instance; see the prerequisites in `tests/live.py` and `tests/browser.mjs`. The reviewed core proposal is separate and should not be applied in the normal workflow.
