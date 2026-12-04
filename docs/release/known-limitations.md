# Known limitations

## rc.3 (Web App Studio)

These are the rc.3-specific limitations. The rc.2 list below still applies;
items it changes are marked.

1. **Screen readers are not tested.** Automated axe checks pass and keyboard
   behaviour is exercised in the browser harnesses, but NVDA/JAWS/VoiceOver/
   TalkBack, forced-colours and a formal WCAG audit were not performed (external).
   See [accessibility](../accessibility.md).
2. **Physical devices are not verified.** Browser results for Android Chrome,
   Samsung Internet, Bare Browser and desktop browsers are owner-reported from
   the rc.2 cycle; no version numbers are claimed and no rc.3 device run exists.
   Samsung Internet and macOS Safari do not show Chromium's richer install sheet —
   a browser capability difference, not a defect. See
   [browser compatibility](../browser-compatibility.md).
3. **Cache purge is best effort.** Item 1 below is unchanged in substance: there
   is still no host API for page-cache invalidation. rc.3 additionally asks the
   core `POST /wp-json/pursae/v1/cache/purge` endpoint through the administrator's
   own session after a successful publish and reports the outcome; a failure
   keeps the manual Pursae Cache → Toolbox → Purge All instructions.
4. **Studio data is a separate option that rc.2 ignores.** Rolling back to rc.2
   preserves the stored Studio data but stops rendering the designed interface,
   landing page, QR and promotion. Pages that use a shortcode rc.2 does not know
   are expected to show the shortcode as raw text; **this rollback rendering is
   pending verification in the candidate phase (8b)** and is marked pending in
   [upgrade-and-rollback](upgrade-and-rollback.md).
5. **Promotion suppression is per browser.** `localStorage`/`sessionStorage`
   markers only; there is no server-side frequency capping across devices, and
   clearing site data resets the cooldown. This is deliberate (no cookies, no
   fingerprinting, no analytics).
6. **Admin pages got heavier.** The always-loaded admin assets grew from
   108,035 B raw / 32,292 B gzip (rc.2) to 127,855 B / 37,864 B because of the
   eleven Studio sections; section-specific scripts/styles stay lazy. Public
   pages are unaffected when modules are off. Measured in
   [docs/studio/perf](../studio/perf/README.md).
7. **QR limits.** The SVG budget (8 KiB) bounds the encoded URL length (192/162/
   130/98 characters at L/M/Q/H); an internationalised host is Punycode-encoded
   because no ECI designator is emitted; scanning depends on the visitor's camera
   and scanner quality, which the plugin cannot verify.
8. **Screenshot Designer.** Rendering/export happens in the administrator's
   browser (canvas); source images are limited to 25 MiB / 40 MP, batch uploads
   run with concurrency 1, and a cross-origin image is refused by design.
9. **Landing page creation.** The plugin can create the page only through the
   administrator's own core REST session and only with the shortcode as content;
   it never edits or deletes the page afterwards, and a page cache purge is still
   required for a published change to reach visitors.
10. **Distribution.** The rc.2 distribution item below still applies: rc.3 is
    signed with the same disposable test key as rc.2 and is not submitted to
    Pursae Hub. It is not a distribution build.
11. **Cold-cache landing-page layout shift.** The landing page's stylesheet is
    inserted lazily by `install.js` after the server-rendered markup has painted
    (Pursae cannot enqueue conditionally per request). On a cold first visit this
    re-lays out the landing block: measured CLS 0.088 median / 0.185 max on `/`
    with every module on, and 0 / 0.240 on `/app/`; blocking `landing.css`
    removes it. The Phase 4 harness reports 0.0000 because it measures after
    `networkidle` with the stylesheet already cached. All-off pages keep rc.2's
    0.005. Raw data and attribution: `docs/studio/perf/README.md`.

## rc.2 fundamentals

1. **No automatic cache purge.** Pursae v0.6.6 exposes no Wasm host API for page-cache invalidation. A visitor with a warmed page can miss the manifest link until Pursae Cache and any proxy/CDN cache are purged. The live check detects this; instructions are in Publish.
2. **No offline support.** No Service Worker is registered and no visitor content is cached. Offline access is outside this release; never market it as available.
3. **Native installation varies.** Physical Android and iOS were not verified; Android rich UI was verified only in an emulator. A manifest check is not proof any browser will offer installation.
4. **Permanent identity lock.** After the first publication the normalized application ID is locked, including after unpublish. Changing a site scheme/subdirectory after publication can block republishing; there is no UI reset, and no safe host API to migrate installed identity. Plan the public origin before first publish. Details, evidence and the domain-change consequences: [docs/release/rc2/identity-and-migration.md](rc2/identity-and-migration.md).
5. **Media choices.** Icons require exact square PNG sizes; screenshots require recorded/real dimensions and consistent ratios. A Media Library replacement URL carries Pursae's file-version query (`?v=`), which is accepted and kept; any other query parameter (`?auth=`, `?token=`, signed URLs) is rejected and the generic "invalid icon/screenshot" message tells the administrator to pick the file in the Media Library. Live check reports the real image problem. Failed multi-size icon generation can leave uploaded variants in Media Library. Details: [docs/release/rc2/media-url-handling.md](rc2/media-url-handling.md).
6. **Without JavaScript.** Core still renders the admin form, but inline media picking, drag-drop, previews, unsaved prompts and the live check need JavaScript. With an invalid stored image, a no-JS tab click cannot navigate away because validation blocks the save/navigation request. The image must be fixed or the option corrected.
7. **Web Builder widget.** Server-side registration exists, but Pursae v0.6.6's builder widget panel does not list plugin widgets. The shortcode and dynamic editor block work.
8. **Concurrency.** The stale-form revision guard rejects stale single-instance tabs but is not a distributed compare-and-swap; simultaneous writes remain last-write-wins.
9. **Compatibility scope.** Verified on stock v0.6.6, default theme, one custom theme, loopback HTTPS proxy, Pursae Cache, plus a public smoke with SEO/Security/Commerce active. Commercial CDN, headless frontend, Multi Language, Web Builder canvases, every theme and every proxy were not verified. The custom theme must render `.Head`; external manifests can conflict.
10. **Accessibility.** Automated axe checks pass, but no real screen-reader/high-contrast/200% zoom audit was completed. Some compact controls are below the 44 px ideal.
11. **Distribution.** The package is signed with a **disposable test key and has not been submitted to Pursae Hub**; no distribution-level signing or external review exists. rc.2 is signed with a **new** disposable test key: the rc.1 package used a throwaway alpha key whose private key is lost, so a host that trusted the rc.1 public key (`dist/alpha-signing.pub`) must explicitly trust the new rc.2 public key before the rc.2 package can be installed. Because the signer changes, Pursae refuses a plain upgrade and prints `the package is signed by another key than the installed Pursae Web App (a different publisher); pass --force`; the documented `deactivate → install --force → activate` path is required once (verified on a disposable fixture). The old signature cannot be reproduced and nothing about the rc.1 artifact changes because of this.
12. **Downgrading below rc.2 after publishing a replaced Media Library file.** rc.2 accepts and publishes Pursae's `?v=` file-version URL; builds older than rc.2 (including rc.1) reject every query string, so after such a rollback the public manifest answers `503 web_app_invalid` although the stored state is intact and unchanged. Recovery on the older build: open **Branding**, re-select the icon files (the plain URL still serves the replaced file), save and publish; the manifest returns to 200 and a later re-upgrade is byte-identical again. Recreating the versioned state *from* the older build is impossible by design. Measured: `docs/release/upgrade-and-rollback.md`, `docs/release/rc2/evidence/upgrade-compare-rollback.log`, `docs/release/rc2/evidence/upgrade-rollback-recovery.log`.
13. **Build toolchain.** `go.mod` declares Go **1.27.1** minimum (`toolchain go1.27.4`) and `make doctor` requires Node major **20**, but only **Go 1.27.4** and **Node 24.22.1** were actually used to build and test this package. Other versions that satisfy the declared minimums are untested, and the reproducible build evidence only covers the recorded toolchain.
