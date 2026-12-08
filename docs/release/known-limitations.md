# Known limitations

## rc.5

These are properties of the shipped design, not open bugs. Every item names the
evidence that pins it.

1. **A capture delivers CSS pixels only.** Element Capture returns the framed
   element at its CSS size: a 390×844 frame yields a 390×844 image even in
   Chromium 158 at DPR 2 (the request is made at CSS × DPR, but the result is
   CSS-sized). Use the design editor (canvas, any output size) when a larger
   image is needed. Pinned by `tests/rc5-screenshots-browser.mjs` (the "DPR 2"
   check records the measured size) and `docs/guides/screenshot-designer.md`.
2. **Capture modes 2 and 3 are unit-tested only.** Region Capture (`CropTarget`)
   and plain tab capture cannot be driven headlessly on this host, so they are
   covered by `tests/shot-lib.test.mjs` (capability ladder, constraints, crop
   maths) plus a real-browser emulation of the "no `getDisplayMedia`"/insecure
   branches. Mode 1 (Element Capture) is exercised end to end in
   `tests/rc5-screenshots-browser.mjs`.
3. **The plugin cannot look a page up on the server.** It holds no `posts:read`
   permission, so "does this page exist, is it published, does it contain the
   component" is answered only in the administrator's browser (one anonymous
   same-origin GET). The download-page and QR "another page" destination checks
   are therefore **browser-side guards**: they block this form's publish control,
   they are not server-side enforcement. A hand-crafted POST is validated by the
   server for syntax, not for the page's existence.
   Pinned by `tests/live-check.test.mjs` and
   `TestQRPageTargetEncodesOnlyAValidatedPath`.
4. **Publication binding is not atomic.** A publish is two option writes (core,
   Studio) and the host offers no multi-option transaction. The Studio option
   records `core_rev`; every public Studio surface renders only when the core
   publication exists, validates and matches, so a half-finished publish cannot
   serve Studio content, and the admin offers an idempotent retry. The window
   itself exists: see
   [security](../security.md#concurrent-editing-and-the-publication-binding).
5. **Concurrent writes are guarded, not serialised.** Pursae's option API has no
   compare-and-swap. The plugin refuses a stale form at request start and re-reads
   both options immediately before writing, which closes the common
   two-tab/two-administrator window; two requests that both re-read before either
   writes can still race (last write wins). See
   [security](../security.md#concurrent-editing-and-the-publication-binding). The
   scenarios and their tests are in `concurrency_test.go`.
6. **`qr.target = "page"` is an rc.5 value.** A rollback to rc.4 keeps serving the
   stored artifact, but rc.4 reports the target as invalid and its next publish
   resolves it to the website home (the address its own UI shows as selected), and
   an rc.4 save drops `qr.page_path`. Documented with its frozen compatibility
   test in
   [upgrade-and-rollback](upgrade-and-rollback.md#qr-page-destination).
7. **The screenshot gallery's group shape rule refuses a mixed group.** Adding a
   720×1280 export to a group whose first screenshot is 1280×720 is refused (the
   web.dev one-shape rule). The editor now shows the target group as a visible
   control and repeats the refusal in the visible status line, so the fix is one
   click away instead of a dead end; see the S4 record in
   `docs/studio/rc5-harness-map.md`.

## rc.4 (post-tag audit fixes)

rc.4 is a follow-up to the tagged rc.3 candidate. It fixes the defects found by
the post-tag audits (`pursae-build-scratch/audit-rc3/`) and changes nothing else
in the five Studio modules. The rc.3 list below still applies unless an item
here says otherwise.

1. **The server cannot verify screenshot bytes (documented, unchanged).** The
   manifest claim for an added screenshot (URL, extension/MIME, width/height,
   group, ratio) is validated for plausibility, but the Wasm host API exposes no
   attachment metadata, so the bytes are never decoded server-side. An
   administrator with `manage_options` can therefore publish an entry whose URL
   serves a non-image or whose declared size differs from the file; they can
   already upload arbitrary files and edit pages, so this is not privilege
   escalation, but the manifest can advertise something wrong. The admin UI's
   own add path is not affected: it stores the read-back `media_details` of the
   Blob it just exported and refuses a returned MIME/size that disagrees. An
   extension/claimed-MIME disagreement is already refused (`shot_mime`). See
   [security](../security.md).
2. **The install-help fallback is now non-destructive, with a small race.** A
   failed or slow `install-help.js` keeps the install link and adds a status
   line; a failed request is retried by the next click and a late asset opens on
   the next click. The visitor must click again for the dialog after a slow
   asset; nothing opens automatically after the 2.5 s wait.
3. **`beforeinstallprompt` interception is decided from the published rules.**
   The shared engine lives in `promotion-rules.js`, requested only when a
   promotion is published, and is inserted before the Studio public bundle. If
   `beforeinstallprompt` somehow fires before that tiny module has executed,
   `install.js` deliberately does **not** intercept: the browser keeps its own
   install UI and the banner (if eligible) shows with the manual-steps fallback
   instead of the native prompt for that page view. The event normally fires long
   after the deferred scripts; no measured run hit this race.
4. **Floating promotion fallback uses the shared UI.** With the design module
   off, the floating Details action calls the native prompt when it is available
   and otherwise expands a panel with the install action and manual steps. It is
   not a designed dialog and does not imitate browser chrome.
5. **Footprint grew on every page.** The all-off `install.js` is 15,585 B raw /
   **5,192 B gzip served**, up from rc.3's 11,371 B / 3,964 B and rc.2's
   4,457 B / 1,808 B: +1,228 B over rc.3 and +3,384 B over rc.2. The increase is
   the page/visitor pre-check and the non-destructive help fallback. A promotion
   page additionally requests `promotion-rules.js` (13,616 B raw / 4,581 B gzip
   served); `promotion.js` itself shrank from 26,083 B / 8,135 B to
   18,319 B / 5,952 B. An all-off site still loads exactly `install.js` +
   `install.css`. Measured with the same Phase 0 scripts; raw data in
   [docs/studio/perf](../studio/perf/README.md).
6. **Everything else is rc.3's.** Physical devices, real screen readers, CDNs and
   distribution-trusted signing remain unverified, as listed in the rc.3 section
   of this file and in `docs/release/RC3_RELEASE_REPORT.md`; rc.4 is signed with
   the same disposable test key and is not a distribution build.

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
   preserves the stored Studio data byte for byte but stops rendering the designed
   interface, landing page, QR and promotion. Measured after a forced rollback
   (`docs/release/rc3/evidence/upgrade-rollback-studio.log`): the core option, the
   manifest and the locked identity are unchanged; pages that use an rc.3
   shortcode (`/app/`, `/qr/`, `/promo/`) render the **raw shortcode text**
   (`[pursae_web_app_landing]`, `[pursae_web_app_qr]`, `[pursae_web_app_banner]`)
   because rc.2 does not register the tags. Mitigation: remove or unpublish those
   placements before rolling back. A later rc.3 re-upgrade restores every surface
   identically (normalised page hashes match). See
   [upgrade-and-rollback](upgrade-and-rollback.md).

5. **Promotion suppression is per browser.** `localStorage`/`sessionStorage`
   markers only; there is no server-side frequency capping across devices, and
   clearing site data resets the cooldown. This is deliberate (no cookies, no
   fingerprinting, no analytics).
6. **Admin pages got heavier.** The always-loaded admin assets grew from
   108,035 B raw / 32,292 B gzip (rc.2) to 129,321 B / 38,224 B because of the
   eleven Studio sections; section-specific scripts/styles stay lazy. Public
   pages are unaffected when modules are off. Measured from the shipped files in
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
11. **Cold-cache layout shift on the install page (partly fixed in rc.3).** The
    landing page's stylesheet used to be inserted lazily by `install.js` after the
    server-rendered markup had painted, which re-laid out the landing block on a
    cold first visit (CLS 0.088 median / 0.185 max on an all-on `/`; 0 / 0.240 on
    `/app/`). rc.3 now emits `landing.css` (and `qr.css` for the QR shortcode)
    immediately before the markup it styles, once per page, so the landing page
    (`/app/`) and any page whose Studio output is not preceded by the rc.2 install
    shortcode measure **0 / 0**. One case remains: on the fixture's all-on `/`,
    which also carries the rc.2 `[pursae_web_app_install]` shortcode *above* the
    landing section, the measured maximum is 0.016. The same page without that
    shortcode measures 0, and aborting `install.js` makes it 0, so the residual
    shift is rc.2's install button being unhidden after first paint (45 px above
    the landing block), not a Studio stylesheet. It cannot be removed without
    changing rc.2's frozen install markup (`button()` is pinned by the golden
    fixture) or reserving invisible space for no-JavaScript visitors. Raw data,
    method and the before/after table: `docs/studio/perf/README.md`.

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
