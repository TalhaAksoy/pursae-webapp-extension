# Web App administration redesign · 0.1.0-alpha.5

## Audit and design sources

The alpha.4 dashboard was a status paragraph and several buttons; identity exposed technical fields upfront, branding asked for three separate files, and screenshot rows made comparison and ordering difficult. Every edit used the setup wizard’s labels, and the publication view mixed required checks, troubleshooting and unverified browser behavior.

The baseline was captured from an installed alpha.4 on Pursae v0.6.6. No external screenshot attachment was available in this task. The host template provides the outer heading, form, nonce and notices; the redesign uses Pursae’s accent variable, native settings controls and white/neutral surfaces. The [plugin docs](https://pursae.com/docs/#plugins), pinned source and SDK (`869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`) remain the contract. [Linear Triage](https://linear.app/docs/triage) informed actionable status, [Vercel project settings](https://vercel.com/docs/project-configuration) and [GitHub account settings](https://docs.github.com/en/account-and-profile) informed section grouping, [Stripe Dashboard](https://docs.stripe.com/dashboard/basics) informed primary/secondary actions, and [Shopify’s app guidance](https://shopify.dev/docs/apps/design) informed fitting into the host’s existing navigation. No external UI code or libraries were copied or added.

## What changed

| Section | Updated workflow |
| --- | --- |
| Dashboard | Application overview with icon, domain, behavior and localized last-publication date; configuration checklist with fixes, simulated preview and secondary publication controls. Configuration validity is not claimed to be device verification. |
| Identity | Name, short name, description, counter and named language options first. Scope, start path, stable ID and direction are folded away. Live typing updates the preview; published ID stays locked. |
| Branding | One source from the public Media Library or a local PNG/JPEG; a browser canvas center-crops with optional padding/background and creates 192, 512 and 180 px PNG variants via nonce-protected core Media REST. Per-size overrides are still available. Color swatches, editable HEX, reset and a preview replace large per-control cards. |
| Screenshots | A responsive portrait/landscape gallery with one uploader per group, previews, labels, replacement, removal, bulk file drop/selection, browser-read dimensions, ratio indicators, drag handles and keyboard button ordering. Removing a screenshot does not delete the Media Library asset. |
| Installation | Browser vs. website-button guidance, editable label with shared preview, editor block and copyable shortcode, browser differences and compact optional shortcut editing. No automatic promotion or fake native installation. |
| Publish | Summary, required/recommended/manual checks, links to fixes, collapsed troubleshooting, and distinct first publish, changed draft and up-to-date states. Unpublish has a confirmation and preserves the draft. |

Setup offers a five-step progress indicator until the first publication. Afterwards each tab is independent; a tab switch saves draft edits, not the live configuration. The screen explicitly marks unsaved changes, prompts when leaving with dirty fields, and can discard unsaved edits without deleting uploaded files. Save and Publish expose submission feedback; repeat requests do not bump the publication date when the normalized configuration is unchanged.

## Components and changed files

- `admin_ui.go`: sections, fields, summaries, status rows, shared preview markup and responsive layout shell.
- `admin.go`: capability/nonce-backed request workflow, saved draft vs. public state, and update/no-op decisions; the public manifest and configuration schema remain compatible.
- `admin_media.go`, `assets/js/admin.js`: gallery, public media picker, image preflight, authenticated media uploads, bulk operations, and icon generation. Preview safely uses known same-origin upload paths.
- `assets/js/admin-experience.js`: dirty-state tracking, confirmations, keyboard-friendly controls, shared preview modes/carousel and live colors/text. Pages outside the plugin exit before initialization.
- `assets/css/admin.css`: layouts, form patterns, dialog, preview and gallery; all rules are scoped to `#pwa-admin-screen`.
- `main.go`: registers the additional admin asset through the existing SDK; no host-core change or new permission.
- `admin_ui_test.go`, `tests/admin-browser.mjs`, `tests/admin-visual.mjs`, `tests/browser.mjs`, `tests/live.py`: unit, browser, visual and stock-core regression evidence. `Makefile`, `plugin.json` and release documentation carry the version.

The existing host form handles CSRF. Media writes use the host REST nonce and current signed-in administrator; no plugin endpoint changes state. Stock 0.6.6 does not expose a cache-purge host call to a Wasm plugin. The release continues to explain how to clear Pursae Cache; it never claims automatic invalidation or Service Worker availability. Upload controls and preview JS still require the existing `admin:scripts` consent.

## Verification and performance

- [Before/after: all six screens at 1440px and 390px](visual/README.md). Captured on the same seeded site, upgraded from a signed alpha.4 package without deleting configuration. Inspected the screenshots; changed the preview controls to a balanced two-column layout and recaptured the after set. Six viewport widths (1920, 1440, 1280, 1024, 768, 390) × six screens passed horizontal overflow assertions.
- 13 Go tests + 11 subtests, `go vet`, `go test -race`, 3 visitor-script tests. Browser tests on stock Pursae/Chromium: 17 admin assertions, 8 public installability checks. Also verified real Editor block render, 19 HTTP checks, 2 access-control assertions and 5 withdrawal assertions. Public Chromium tests validate metadata, not the real OS-level install dialog.
- Admin CSS+JS grew from 7,123 to 14,294 gzip bytes, measured compressing each served asset separately. Visitor CSS+JS remained 2,309 gzip bytes. No framework, external requests or background polling; gallery images are lazy-loaded and library requests run on demand. No full runtime or Core Web Vitals benchmark was run.
- Accessibility: labeled fields and dialogs, obvious focus, textual status, automatic focus return, physical reorder controls in addition to drag, reduced-motion-safe UI with no required animations. Not a completed WCAG 2.2 AA audit; screen-reader and physical touch-device testing remain pending.

## Limitations

- Maskable icons are not generated. Crop is centered, not a free-form editor; optional padding and transparent/background fill are supported. Media selection is deliberately limited to eligible public images. Failed multi-step generation may leave created files in the site’s Media Library, but keeps the draft icon choices intact.
- Browser compatibility guidance is not an OS installation guarantee. Native dialog appearance, vendor-specific behavior and accessibility need physical-device testing. The previews imitate layout only and are labeled simulations.
- Existing shortcode and dynamic editor block render. Web Builder’s v0.6.6 widget panel does not expose external widgets. No offline mode, public caching changes, or automated cache purge. No new permissions or schema migration were required for this redesign.
