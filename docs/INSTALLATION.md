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

Go 1.27.4, Node.js and the official Pursae v0.6.6 binary. Check out the SDK at
`869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` (tag `v0.6.6`). From this source directory:

```sh
make setup PURSAE_SOURCE=/path/to/pursae
make test
pursae plugin keygen -out /private/directory/pwa-signing
make package verify SIGNING_KEY=/private/directory/pwa-signing.key PUBLIC_KEY=/private/directory/pwa-signing.pub
```

`pursae plugin build` invokes the WASI reactor toolchain and packages asset digests. Import only the public key onto sites; keep the private key backed up and out of source and build directories. To verify an existing artifact: `make verify PUBLIC_KEY=dist/alpha-signing.pub`. Never enable unsigned installation on a production site.

For local tests, run the signed package in a disposable instance; see the prerequisites in `tests/live.py` and `tests/browser.mjs`. The reviewed core proposal is separate and should not be applied in the normal workflow.
