# Web App Studio — Phase 4 (App Landing Page, spec module 3)

Status: implemented on `feat/web-app-studio` (unsigned working tree, version still
`0.1.0-rc.2`; the rc.3 bump belongs to the release step). The module adds no
permission, no public route, no `posts:write` and no public asset to pages that do
not use it.

## What it is

A normal Pursae page that the administrator fills with one of:

* the shortcode `[pursae_web_app_landing]`,
* the editor block `pursae-web-app/landing`,
* the Web Builder widget `pursae-web-app/landing`.

All three call one server-side renderer and read **only** the published core
configuration plus the published Studio `landing` section. The optional **Create
landing page** button creates a draft page through the administrator's own core
REST session (ARCHITECTURE §3/R1, §10.2); the plugin never edits or deletes that
page afterwards and has no deactivate/uninstall code path that touches posts.

## Where it lives

| File | Purpose |
| --- | --- |
| `internal/landing/landing.go` | server-side HTML for the three templates, escaping, no-JS fallback, EN/TR catalogue |
| `internal/landing/landing_test.go` | per-template, escaping, support-URL, QR-slot and screenshot-attribute tests |
| `landing.go` | projects the published core + Studio data into the renderer; shortcode/block/widget callbacks |
| `landing_test.go` | published-only rendering, disabled ⇒ empty, draft isolation, TR, benefits inheritance, QR, support URL |
| `admin_landing.go`, `admin_landing_test.go` | admin tab (index 8), Studio-draft save, page tools, server-rendered draft preview |
| `assets/js/landing-admin-lib.js` | pure slug/path and core REST page-response helpers (Node-tested) |
| `assets/js/admin-landing.js` | admin-only DOM: page verification, Copy URL, Create page, FAQ/highlight editors, preview switch |
| `assets/css/landing.css` | scoped `.pwa-landing…` styles + admin-only `#pwa-landing-admin` styles |

The admin assets are **not** enqueued globally. `assets/js/admin.js` inserts
`landing.css`, `landing-admin-lib.js` and `admin-landing.js` only when
`#pwa-landing-admin` is on the plugin page (ARCHITECTURE §10.4). On the public
site `install.js` inserts `landing.css` only when `.pwa-landing` exists.

## Data model

`studio.Landing` gained two optional fields (Phase 4):

```jsonc
"landing": {
  "enabled": false, "template": "minimal|showcase|editorial", "path": "/app/",
  "headline": "", "intro": "",
  "full_description": "",     // empty ⇒ published manifest description
  "benefits": [],             // empty ⇒ Install-experience benefits
  "faq": [{"q": "", "a": ""}], // ≤ 8
  "support_url": "",          // https | same-origin | single mailto:
  "show_qr": false,           // stored for Phase 5; renders nothing until qr.generated exists
  "owned_page_id": 0
}
```

Limits (Go and admin): headline 120 runes, intro 500, full description 2,000,
FAQ 8 × (120 + 500), benefits 4 × 80, support URL 512, path 320. `Normalize`
cleans and drops empty list entries; `ValidateLanding` rejects anything outside
the allow-lists. A disabled landing module is never validated (a leftover path
must not block an unrelated publish).

The **support URL** rule is shared with the renderer (`config.SupportURL`):
`https://` anywhere, a same-site absolute path, plain `http` only for the site's
own http origin, or `mailto:` with one strict address (no display name, no
`?`/`#`/`&`/`;`). `javascript:`, `data:`, protocol-relative URLs, userinfo and
control characters are refused. The renderer re-validates before emitting an
`href`, and every value is escaped.

## Rendering contract

* **Minimal** — icon, name/headline, short introduction, website home link,
  install action, screenshots, help, FAQ, support.
* **Application showcase** — hero with icon/name/description/install, feature
  highlights (landing benefits, else the Install-experience benefits), long
  description when it differs from the intro, separate mobile and desktop
  screenshot sections, help, FAQ, support.
* **Editorial** — typography-first headline and long description, screenshot
  gallery, a quiet install section (“Get the app” + button), help, FAQ, support.

Common rules:

* **One `h2`** per render (the page title stays the theme's `h1`); sections use
  `h3`. FAQ questions are native `<summary>` elements, not headings.
* The install action is the existing rc.2 link markup
  (`a.pwa-install[href="#pwa-install-help"]`), so `install.js` and the Phase 2
  designer handle it unchanged. Exactly one install action is rendered.
* The link target is a native `<details id="pwa-install-help">` containing all
  platform instructions. Go is the single source: `manualStrings()` feeds both
  the public JSON island and the server-rendered list. No JavaScript is needed
  to open it.
* Screenshots use `loading="lazy" decoding="async"` and the real `width`/`height`
  attributes (no CLS). Invalid/off-site sources are dropped.
* A QR is rendered only when `show_qr` is on **and** a generated SVG exists
  (Phase 5). The SVG is accepted only from the generator shape
  (`<svg…`, ≤ 8 KiB, no `<script>`/`javascript:`/`foreignObject`).
* No ratings, reviews, download counts or badges are rendered.
* No manifest link, canonical link or meta tag is emitted by the module; the
  existing `wp_head` filter still emits exactly one manifest link.
* `landing.enabled=false` or nothing published ⇒ the shortcode/block/widget
  returns `""`. Public pages never show an admin hint.

## CSS loading decision (ARCHITECTURE §3/R5 option ii)

`landing.css` is **not enqueued**. `install.js` inserts it only when
`.pwa-landing` is present, carrying install.js's own `?ver=`. Justification:

* A site without a landing page keeps exactly `assets/css/install.css` +
  `assets/js/install.js`; both browser harnesses assert this.
* The markup is readable without the file: headings, paragraphs, lists, native
  `<details>` and width/height-sized images are all in the HTML. The no-JS
  screenshot shows that (theme CSS still applies; landing layout does not).
* The cost on a landing page is one extra same-origin stylesheet request:
  12,662 B raw / 3,501 B gzip.
* `install.js` grew from 10,767 B to 11,866 B raw (3,847 → 4,132 B gzip) for the
  lazy loader and the early `currentScript` lookup; `install.css` is unchanged.

Dark mode is scoped (`@media (prefers-color-scheme: dark)`), the landing gets its
own surface so a one-colour theme still has a dark render, and fonts/colours are
otherwise inherited. No global resets.

Standalone sessions hide the install action and show the continue link with CSS
only (`@media (display-mode: standalone|fullscreen|minimal-ui)`).

## Admin tab

Index 8, after the two designers: enable toggle, three-template picker with
thumbnails, headline/intro/full description, benefit override list (empty =
inherit), FAQ editor (8 rows, add / remove / move up / move down), support link,
show-QR toggle, landing path, Copy URL, Visit page, Check the page, Create
landing page, Edit page (when `owned_page_id > 0`), and a **Draft preview** that
renders all three templates with the draft values through the same Go renderer
(the selected one is visible; switching the radio updates it).

Page verification uses the administrator's own session:

```
GET  /wp-json/wp/v2/pages?slug=<slug>&context=edit&status=any&_fields=id,link,status,content
POST /wp-json/wp/v2/pages        (explicit, confirmed; title/slug/draft/content=[shortcode])
```

The check reports found / not found, whether `content.raw|rendered` contains the
shortcode, block or rendered `.pwa-landing` markup, and warns when the page is
not public. The create action pre-checks the slug, refuses an existing one, then
sets the path and `owned_page_id` and saves the Studio draft through the normal
validated form. The page is created **as a draft** and is never touched again.

## Cache

Decision §10.1 is now implemented: the page rendered immediately after a
successful publish carries `data-pwa-just-published="1"`, and
`admin-experience.js` performs one `POST /wp-json/pursae/v1/cache/purge
{"all":true}` with the REST nonce. Draft saves never trigger it; 401/403/404 or a
network error leaves the manual instruction. The landing browser test enables
the cache, observes a `hit`, changes a draft + publishes, and verifies the public
page serves the new content and is cached again.

## Tests

Go (`make test`):

* `internal/landing/landing_test.go`: each template (one `h2`, one install
  action, help, continue), template content differences, escaping of every
  interpolated value (headline/intro/full/benefits/FAQ/platform steps/name/home
  label), support URL rejection/acceptance, same-origin http, screenshot
  attributes and invalid sources, Turkish strings, QR slot (none / generated /
  unsafe), unknown-template fallback.
* `landing_test.go`: published-only rendering, missing/disabled/unpublished ⇒
  empty, draft isolation, Turkish catalogue, benefits inheritance + override,
  full-description fallback, QR gating, support re-validation, shortcode/block
  parity, off-site image rejection.
* `admin_landing_test.go`: tab shell and three previews, Studio-draft save writes
  only the Studio option and publishes nothing, unsafe support URL refused
  (three shapes), XSS stored as text, stale Studio revision refused, preview
  escapes draft values.
* `internal/studio/studio_test.go`: support URL table, full-description and
  benefit limits; `internal/config/support_url_test.go`: shared URL rule.
* `internal/studio/screenshot_test.go`: the changed screenshot default (`fit` →
  `fill`).

Node (`tests/landing-admin.test.mjs`): slug normalization, slug from path,
subdirectory prefix, path building, pages endpoint, shortcode/block/rendered
detection, page response parsing, page message mapping. The full Node suite is
132 tests.

Browser (`tests/studio-landing-browser.mjs` via `tests/studio/run-phase4.sh`):
**18 checks**. Highlights: landing assets only on the landing tab; explicit page
creation (one page, path/id/Edit page, draft save); FAQ reorder; public page with
a draft landing section shows nothing; publish purges the cache; published page
has one manifest link, one `h2`, one install action, lazy screenshots, help, FAQ,
support; install action calls the controller prompt exactly once and never on
load; `?source=qr` does not prompt; all three templates at 1920/1280/768/390/320
px light + dark without overflow; axe 0 violations (14 passes per template);
CLS 0.0000 per template; Turkish render; no-JS readability (details opened
natively, platform steps server-rendered); a real `--app` Chromium window
(`display-mode: standalone`) hides install and shows Continue; cache HIT →
draft → publish → new content cached; slug conflict refused without creating a
page; disabling hides the landing and stops requesting `landing.css`; a page
without a landing still loads exactly `install.js` + `install.css`.

Evidence: `docs/studio/evidence/phase4/`
(`studio-landing-browser.log`, `.result.json`, `live-prerequisite.log`,
`landing-metrics.json`, `screens/`).

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase4.sh
```

Nothing is signed; `dist/`, `release/` and the signing key are never touched.
The script starts a disposable fixture with `PURSAE_DEV_UNSIGNED=1` and stops it
again. Scratch stays under `.build/` and is removed.

## Screenshots actually inspected

All screenshots were opened and checked; findings were fixed before the final
run (gallery cards stretched to the full container, template-card text running
together, editorial install heading duplicating the button label, missing
disclosure chevrons, invisible dark render).

| Screenshot | Observed |
| --- | --- |
| `landing-showcase-1920/1280/768/390/320.png` | hero icon + headline + intro + home link + install; long description; mobile and desktop sections; 256 px mobile / 384 px desktop cards; no overflow at any width; at 390/320 the hero stacks icon above text. |
| `landing-minimal-*` | icon/name/short intro/install and one combined screenshot section; no benefits or long description (by design). |
| `landing-editorial-*` | large bold headline, long description, stacked mobile/desktop cards, quiet “Get the app” section, help/FAQ/support. |
| `landing-showcase-1280-dark.png`, `-editorial-1280-dark.png`, `-minimal-1280-dark.png` | dark surface (`#15171c`), light text, blue install button, dark screenshot frames; contrast remains AA. |
| `landing-editorial-1280-tr.png` | Turkish catalogue: “Nasıl yüklenir”, “Uygulamaya devam et”, “Sık sorulan sorular”; user content stays as written. |
| `landing-editorial-1280-full.png` | full page including the install section, help/FAQ details with visible chevrons and the support link. |
| `landing-nojs-1280.png` | without JavaScript: no landing layout (by design), readable headings, paragraphs, lists and native details; platform instructions visible after opening the details. |
| `landing-standalone-1280.png` | real app window: install button hidden, “Continue to the app” visible. |

## Limitations / assumptions

* **display-mode emulation:** `Emulation.setEmulatedMedia` cannot set
  `display-mode` in this Chromium (verified: the media query stays false), so the
  harness launches a real `--app=` Chromium window and inspects it over CDP. That
  window reports `display-mode: standalone`.
* **Create page is a browser action:** the plugin never holds `posts:write`.
  Creation runs with the administrator's own cookie + REST nonce and is limited
  to an explicit, confirmed button. The Go side cannot verify the page's
  existence (no `posts:read`); the stored value is re-validated as a same-site
  path and the admin shows a warning when the browser check fails.
* **Page lifecycle:** deleting or renaming the page later leaves the stored path
  stale; the landing itself keeps rendering on any page that contains the
  shortcode/block. The plugin does not follow the page.
* **QR:** the slot is wired and gated, but Phase 5 supplies `qr.generated`; with
  no generated SVG nothing renders.
* **Theme:** the landing inherits the theme's font and text colour. Dark mode
  adds its own scoped surface because the fixture theme is single-scheme.
* Physical devices, iOS Safari/Android Chrome install surfaces and real EXIF
  camera files remain out of scope, as in rc.2. The fixture is loopback HTTP with
  `csp_mode=enforce`.
* Comments appear under the page if the theme enables them; the plugin does not
  change comment settings (no `posts:write`).

## Asset budget

| Asset | raw | gzip | when |
| --- | --- | --- | --- |
| `assets/css/landing.css` (new) | 12,662 B | 3,501 B | public landing pages only; admin landing tab |
| `assets/js/admin-landing.js` (new) | 15,179 B | 5,028 B | admin landing tab only |
| `assets/js/landing-admin-lib.js` (new) | 4,601 B | 1,898 B | admin landing tab only |
| `assets/js/install.js` (changed) | 11,866 B (was 10,767) | 4,132 B (was 3,847) | every public page |
| `assets/js/admin.js` (changed) | 28,388 B (was 27,941) | 8,836 B (was 8,729) | every admin screen |
| `assets/css/install.css` (unchanged) | 985 B | 504 B | every public page |

A page without a landing page requests exactly `install.css` + `install.js` (and
the manifest when it exists), unchanged from rc.2.
