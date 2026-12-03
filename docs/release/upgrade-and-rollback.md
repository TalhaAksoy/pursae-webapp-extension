# Upgrade, signed update and rollback

## Same-site upgrade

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
