# Security

This file covers the rc.3 Web App Studio additions and the rc.4 post-tag audit fixes. The rc.2 audit remains in
[docs/release/security-audit.md](release/security-audit.md); the permission set is
unchanged, so its controls still apply.

## Permission inventory — before and after

`plugin.json` declares exactly the same nine permissions as rc.2 and the same one
hook. rc.3 adds three shortcodes and three block/widget registrations; it adds no
permission, no hook, no REST route and no outbound network access.

| Permission | rc.2 | rc.3 | What it covers |
| --- | --- | --- | --- |
| `admin:pages` | ✓ | ✓ | the Web App admin screen |
| `admin:scripts` | ✓ | ✓ | admin JS/CSS (now also the lazy Studio admin assets) |
| `options:read` / `options:write` | ✓ | ✓ | the plugin's own two options only |
| `rest:routes` | ✓ | ✓ | the one read-only public manifest route |
| `content:filter` | ✓ | ✓ | `wp_head`, shortcodes, blocks, front asset |
| `content:html` | ✓ | ✓ | literal manifest link / packaged front script |
| `blocks:register` | ✓ | ✓ | install + landing + QR + banner blocks |
| `builder:widgets` | ✓ | ✓ | the same four builder widgets |
| `hooks` | `wp_head` | `wp_head` | unchanged |

`content:html` and `admin:scripts` remain the two powerful grants; both are
documented as such and are never granted by `--grant=all`. No posts, users, mail,
cron, commerce, telemetry or `pwa:offline` permission. No new Go module
dependency (the QR encoder is vendored).

## Per-permission justification (rc.2 table, rc.3 wording)

This is the rc.2 justification table (`git show 45fdead:docs/SECURITY.md`), kept
verbatim in substance and updated only where rc.3 adds a surface. Nothing was
relaxed: no permission, hook, route or network grant was added.

| Permission | Why it is requested |
| --- | --- |
| `admin:pages` | Dedicated setup/dashboard screen; core verifies the CSRF nonce and `manage_options`, and the callback checks the capability again. rc.3 adds five Studio sections inside the same page (install design, screenshot designer, landing, QR, promotion), for eleven sections in total — still one admin page. |
| `admin:scripts` | The scoped admin assets power inline media uploads, the interactions of each tab, previews and, since rc.3, the lazily loaded Studio scripts/styles of a section. Pursae enqueues admin assets globally and they load on the plugin's own settings page only (`plugins_host.go` `pluginStyleTags`); the code also checks the Web App page before running. This permission is equivalent to site control; grant only to trusted packages. |
| `options:read`, `options:write` | Public defaults, plugin-scoped versioned configuration and, since rc.3, the separate Studio option. The plugin reads and writes only its own `wasm:pursae-web-app:*` options plus the fixed core allow-list. |
| `rest:routes` | One read-only public manifest endpoint, no write route. rc.3 adds no route; every Studio save/publish is the existing admin POST. |
| `content:filter` | Head filter, packaged front assets, shortcodes and editor blocks. rc.3 adds the landing, QR and banner shortcodes and the three block/widget registrations behind the same filter. |
| `content:html` | Required to preserve the literal manifest link in the head and enqueue the packaged frontend script; since rc.3 also to emit the Studio JSON island and the server-rendered landing/QR/banner markup together with their stylesheet links. **Equivalent to site control** for a logged-in administrator. |
| `blocks:register`, `builder:widgets` | Shared install control for supported editor surfaces; rc.3 registers the landing, QR and banner block/widget on the same two grants. |

No outbound HTTP host permission, access to users, posts, commerce data or
telemetry. The Web App admin UI uploads through Pursae's built-in same-origin
Media REST endpoint using a fresh session nonce and the administrator's existing
capability; the plugin adds no upload route. The production ZIP does not declare
`pwa:offline`. rc.3 still registers no service worker and performs no fetch
interception or client Cache Storage use, so website, login, admin, account,
order and checkout responses are not cached by this plugin.

rc.2 control notes that still hold verbatim: admin strings are HTML-escaped,
manifest data is encoded with Go JSON, and browser guidance uses `textContent`;
the server never performs a request to an input URL; local path, upload prefix,
same-origin media, file extension, dimensions, per-group bounds and aspect ratio
are checked; protocol-relative URLs, private query tokens, dot segments, unsafe
schemes and encoded path confusion are rejected; shortcut/app scope URLs are
explicit local paths only; the inline upload UI checks PNG/JPEG headers and
dimensions and then verifies the metadata returned by Pursae Media REST; the
Wasm save callback validates configuration, not attachment bytes, so imported or
migrated media is not independently reverified; sandbox/CSRF/CSP restrictions are
unchanged.

Release ZIP signatures authenticate the publisher, not the safety of code. Use a
trusted signing key, verify it out of band, and grant the permissions only to
packages you trust.

## Storage

| Data | Where | Limit | Notes |
| --- | --- | --- | --- |
| Core app configuration (draft + published + identity) | `plugin_pursae_web_app_state` | plugin reader refuses > 96,000 B (`internal/config/config.go:350`); core caps one option at 1 MiB | unchanged rc.2 JSON, schema 1 |
| Studio configuration (draft + published, generated QR SVG, screenshot designs) | `plugin_pursae_web_app_studio` | 64 KiB whole option (`internal/studio/studio.go:27`), enforced by `studio.Encode` | independent of the core state, so rc.2 cannot drop it |
| Promotion suppression | browser `localStorage`/`sessionStorage` | tiny key/value markers | no cookies, no server copy |

Both options live in the plugin's own namespace (`wasm:pursae-web-app:…`). The
plugin can read only its own options plus a fixed core allow-list, and can write
only its own namespace. A publish writes the core option first and the Studio
option second; a failed second write leaves the previous published Studio state
untouched (`publish.go`).

## Admin write controls

Every Studio save/publish is the existing admin POST: core CSRF nonce +
`manage_options` + the stored-state revision guard. A stale tab is rejected, not
silently applied. This is still not a distributed compare-and-swap.
Media Library writes (screenshot save) use the current administrator's core REST
capability and nonce; the plugin exposes no upload endpoint of its own. The
landing-page "Create page" action uses the administrator's own `POST /wp/v2/pages`
session after a confirmed slug check.

## Per-module threat model

### Installation Designer

* **Public data**: one `<script type="application/json" id="pwa-studio-data">`
  island, escaped by `encoding/json` (so `<`, `>`, `&` cannot close the element),
  emitted only while a public module is published.
* **DOM construction**: `createElement`/`textContent`/`setAttribute` only; no
  `innerHTML`, `eval`, `Function`, `blob:` URL or user CSS string. Colours are
  validated `#rrggbb` and set one CSS custom property at a time; radius is a
  bounded number.
* **Install action**: the browser prompt is called only inside a user click, and
  the event is dropped before the call so it cannot be replayed. The interface
  never imitates browser chrome and never auto-opens.
* **Failure**: a blocked lazy script falls back to rc.2's manual help.

### Screenshot Designer

* **Input**: local file or Media Library image only; cross-origin URLs are
  refused by the shared validator. PNG/JPEG header is checked for 25 MiB and
  40 MP **before decoding**; corrupt images are rejected at decode. The header is
  scanned from a growing buffer (64 KiB → 256 KiB → 1 MiB) because a camera JPEG
  can carry several 64 KiB APP segments before its frame header; a file whose
  header cannot be read within 1 MiB is refused with an explicit "header could
  not be read" message, not as a wrong type.
* **Output**: canvas → Blob → explicit upload through core REST with the admin's
  cookie + nonce. No plugin upload endpoint, no server-side image decoding of
  administrator files, no filename/path supplied by the client.
* **Form payload**: validated and clamped server-side; unvalidated values never
  reach CSS.
* **Screenshot manifest claims (rc.4, documented limitation).** The server cannot
  decode the bytes: no host API exposes attachment metadata, and the Wasm save
  callback validates configuration, not attachment bytes. A screenshot add is
  therefore checked for plausibility only — same-site uploads URL, PNG/JPEG
  extension, claimed MIME agreeing with that extension, 320–3840 px sides, one
  aspect ratio per group, group limits. A crafted admin request can still claim
  a size/MIME (or point at a file that is not an image) and the published
  manifest will advertise exactly that claim. This is not privilege escalation:
  the same `manage_options` account can already upload arbitrary files and edit
  pages. The admin UI's own add path does not rely on a claim — it stores the
  read-back `media_details` dimensions/MIME of the Blob it exported and drops a
  mismatch (`uploadResult`). A server-side `media_details` cross-check is not
  possible in rc.4; if the core ever exposes attachment metadata it should be
  added here.

### Landing Page

* **Rendering**: server-side, HTML-escaped; text is bounded (headline/intro/FAQ/
  description) and control characters are refused.
* **Support URL**: empty, `https`, same-origin absolute/path, or one strict
  `mailto:` address; `javascript:`, `data:`, protocol-relative URLs, userinfo and
  control characters are refused (`internal/config/config.go` `SupportURL`,
  covered by tests). The QR slot is the verified published artifact.
* **Page creation**: explicit and confirmed, through the administrator's own core
  REST session; slug conflicts are refused.
* **Page existence is not verified server-side (rc.5).** The plugin holds no
  `posts:read`, so it cannot look a page up: it validates only that the stored
  path is a valid same-site path. The Publish tab's live check verifies the
  address in the administrator's browser (status 200, final address after
  redirects equal to the expected address, landing component marker present) and
  blocks that form's publish control while it fails. That block is a **UI guard,
  not server enforcement**: a crafted POST can still publish a landing QR target.
  Nothing is hidden — the check reports the precise state (missing/draft/deleted,
  redirected, component absent) and the QR tab states the exact address.
* **CSS**: `landing.css` is a package file emitted immediately before the
  landing markup, once per page (lazy insertion remains only as a
  no-duplicate fallback); no administrator stylesheet or inline `<style>`.

### QR Code Generator

* **Server-generated only**: the public SVG comes from the vendored encoder, not
  from administrator markup. `internal/qr.Allowed` accepts only the exact output
  grammar (fixed elements/attributes, numeric viewBox, no scripts, no external
  references, no event attributes) and `Verify` re-encodes the stored URL and
  compares the matrix before inlining.
* **Target URL**: derived from the site's own address/config, `http(s)` only,
  IDN hosts Punycode-encoded; no `javascript:`/`data:` target.
* **Exports**: happen in the administrator's browser from the published
  artifact; no server-side file serving of arbitrary paths.
* **Budgets**: SVG ≤ 8 KiB, error-correction level and quiet zone validated.
* **Landing target**: when the landing module is disabled or its stored section
  does not validate, the code encodes the site home and the admin says so; a
  landing URL is never encoded from a section the plugin would not publish.
  The destination page itself is verified in the administrator's browser (see
  Landing Page above).
* **Regeneration**: the artifact is regenerated by every publish, so a site
  address change cannot leave a code that opens the old address.

### Smart Install Banner

* **No new surface**: it consumes the same published JSON island and the same
  renderer; the inline placement is a reserved server-rendered slot.
* **No network, cookies, fingerprinting or analytics**; suppression uses only
  `localStorage`/`sessionStorage` markers, every access in `try/catch`.
* **No auto prompt**: `prompt()` only from the banner's own install click; the
  banner never takes focus.
* **Path rules** are evaluated against the site base path, with hard exclusions
  for admin/login/REST/checkout/account paths.

## CSP compatibility (enforced)

Verified on the fixture with `csp_mode=enforce`:

* The plugin's own static `<script>`/`<link>` tags are emitted by the host with
  its nonce.
* Lazy Studio assets are inserted with `document.createElement('script')` from
  the already-trusted `install.js`, which `'strict-dynamic'` allows; no nonce is
  invented and no inline script is added.
* The JSON island is `type="application/json"`, not executable.
* Styles are external package files; the plugin adds no inline `<style>` and no
  inline event handlers.
* QR output is inline `<svg>` with no script or external reference.

## Capture and preview security review

RC.5 added two admin-only features that touch page content in the administrator's
browser: the shared **Site Preview** and the **screenshot capture** workspace.
This is the review of what they can and cannot do.

| Concern | Finding | Evidence |
| --- | --- | --- |
| SSRF / server-side fetching | **None.** No plugin code fetches a URL: the capture and preview run in the administrator's own browser, against same-origin pages only. The server never performs a request on the visitor's or admin's behalf. | `grep -rn "http.Get\|http.Client" *.go internal/` returns nothing outside the QR encoder |
| Framing | Only same-origin URLs are accepted (`PursaePreviewLib.sameOriginURL`: other origin, credentials, `/wp-admin`, `/wp-login`, protocol-relative and encoded forms are refused). Navigation that leaves the site is blocked inside the frame and explained. | `assets/js/preview-lib.js`, `tests/preview-lib.test.mjs`, `tests/rc5-installation-browser.mjs` |
| Draft exposure | The draft component is built **in the admin page** and adopted into the framed document in memory. No route, no option write and no anonymous request is involved; a fresh anonymous context never sees a draft marker. | `tests/rc5-installation-browser.mjs`, `tests/rc5-share-browser.mjs` |
| Visitor view | `<iframe credentialless>` (Chromium) loads the page without cookies; where unsupported the frame loads normally, the admin bar is hidden with injected CSS and the frame is badged **Signed-in view**. | same harnesses |
| CSRF / nonces | Every write still goes through the core nonce-protected admin form; Media Library uploads and the page actions use the REST nonce fetched through `admin-ajax?action=rest-nonce`. The preview itself writes nothing. | `assets/js/site-preview.js`, `assets/js/admin-qr.js`, `assets/js/admin-installation.js` |
| XSS in the injected preview | The preview injects only: a `<link>` to the plugin's own stylesheet, a small `<style>` with fixed rules (`INJECT_CSS`), and nodes built by the public renderer with `textContent`/`setAttribute` from sanitized values. The draft island is JSON in an attribute, escaped by the server. Nothing from a visitor or a theme is executed. | `assets/js/site-preview.js`, `tests/studio-renderer.test.mjs` |
| Clipboard | `Copy link` writes text; `Copy image` writes a PNG via `ClipboardItem` only when the browser supports it, and only from a click. Both report failure instead of pretending. | `assets/js/admin-qr.js` |
| Screen-capture consent | Capture uses `getDisplayMedia` (the browser's own share prompt) from a real user gesture; nothing is captured silently or in the background. The stream is stopped on success, cancel, error and page unload. | `assets/js/shot-lib.js`, `tests/shot-lib.test.mjs`, `tests/rc5-screenshots-browser.mjs` |
| Upload trigger | A capture is uploaded only after the explicit **Add to Mobile/Desktop** click; the upload path is the authenticated Media Library REST call. | `tests/rc5-screenshots-browser.mjs` |
| Track lifecycle | Every track is `ended` on success and on every failure path; a second stop is a no-op; a malformed stream is refused before use. | `tests/shot-lib.test.mjs` (stream guard) |
| Image limits | PNG/JPEG only, each side 320–3,840 px, longer side ≤ 2.3× the shorter side, 25 MiB / 40 MP bounds on decode, and an 8 KiB limit per stored design JSON. | `internal/studio`, `tests/screenshot-layout.test.mjs` |
| SVG | The QR SVG is generated by Go only, re-validated with `qr.Allowed`/`qr.Verified` before it is inlined, contains no script/image/foreignObject, and an exported copy embeds the icon as a `data:` URI produced in the browser. | `qr.go`, `internal/qr`, `tests/studio-qr-browser.mjs` |
| Preview XSS through the framed page | The framed document is the administrator's own site page; its scripts run in the frame's origin, not in the admin page. A cross-origin navigation makes `contentDocument` unreadable, which is reported as a blocked navigation/fallback rather than retried silently. | `assets/js/site-preview.js` |
| Live-check requests | One anonymous same-origin GET per URL (plus one revalidated pass), `redirect: 'follow'` only for the landing/page destination check, a byte cap and no credentials. | `assets/js/admin-live-check.js`, `tests/live-check.test.mjs` |

### The landing destination check is a browser-side guard

The plugin has no `posts:read`, so it cannot ask the server whether the download
page or the QR "another page" destination exists, is published or (for the
landing page) contains the component. The Publish screen's live check follows the
encoded address with one anonymous same-origin GET, requires a normal 200 answer,
requires the final address after redirects to equal the expected one, and (for
the landing target) requires the component marker. A failure blocks that form's
publish control and names the exact state.

This is a **UI guard, not server enforcement**. A hand-crafted POST can publish a
QR code whose path is syntactically valid but does not answer. The server's own
guarantee is narrower and unchanged: it never encodes a path that fails the
same-site path rule, and it never falls back to another address for the `page`
target (an invalid path is a field error, not a silent home link).

### Concurrent editing and the publication binding

Pursae's Wasm option API has **no compare-and-swap**: a write is last-write-wins.
The plugin's protection is therefore two-layered and explicitly not
transactional:

1. **Stale-revision refusal at request start.** Every rendered form carries a
   revision of the core option and of the Studio option; a request whose revision
   does not match the stored one writes nothing and says so. This is what stops a
   second browser tab, a second administrator or a form left open across a save
   from silently overwriting newer state.
2. **A write-time re-read.** Immediately before writing, the handler re-reads both
   options and refuses if either changed during the request
   (`destOutcome.stillCurrent`, `admin_dest.go`). This closes the window where two
   overlapping requests both read the old value before either wrote.

It does **not** make a save atomic: a write that lands between the re-read and the
write still wins. No test or document claims otherwise;
`concurrency_test.go` pins each scenario (two tabs, two administrators,
simultaneous-ish requests via the write-time guard, core and Studio saves, a
publication during a media upload or a screenshot export, an unpublish during a
concurrent save) and asserts that a refused request changed nothing.

The publication binding (`core_rev`) is separate: it prevents a half-written
publish from *serving* Studio content, but the two option writes are still
sequential.

## Residual risks

* `content:html` / `admin:scripts` remain powerful; grant them only to a trusted
  signed package.
* The Studio is administrator-authored content rendered to visitors; the design
  surface is deliberately narrow (validated colours/numbers/text), but a
  compromised administrator account can still publish misleading copy — that is
  a site-ownership risk, not a plugin escape.
* No commercial CDN, formal penetration test or physical-device audit. See
  [known limitations](release/known-limitations.md).

## rc.1-era control notes (retained)

These controls were verified on the rc.1 alpha and are unchanged by rc.3 and rc.4:

* Admin writes require the core CSRF nonce, `manage_options` and the saved-state
  revision; shortcode/block output is static markup.
* Admin strings are HTML-escaped, manifest data is encoded with Go JSON, and
  browser guidance uses `textContent`. The server never performs a request to an
  input URL.
* Local path, upload prefix, same-origin media, file extension, dimensions,
  per-group bounds and aspect ratio are checked. Protocol-relative URLs, query
  tokens, dot segments, unsafe schemes and encoded path confusion are rejected.
  Shortcut/scope URLs are explicit local paths only.
* **Manifest duplicate suppression (rc.5).** The `wp_head` filter adds this
  plugin's manifest link only when the head does not already link one.
  `linkedManifest` (`headscan.go`) is a narrow HTML tokenizer — comments,
  declarations and raw-text elements are skipped, attributes are parsed with the
  HTML quoting/whitespace/case rules, and the `rel` value is matched by ASCII
  token — so it neither matches text like `rel=manifest` nor misses a real link
  written by a theme or another plugin. It only reads markup; nothing is removed.
  Known limitation: a hook that runs after this plugin's `wp_head` (priority
  > 10) can add a manifest link this scan cannot see, and the plugin then emits
  its own link as well. The admin live check reports duplicate/competing links
  from the public HTML, so it is never silent.
* The two plugin options (core publication and Studio live copy) are written by
  two separate `UpdateOption` calls; the SDK has no multi-option transaction.
  The Studio option records the core publication it belongs to (`core_rev`) and
  every public Studio surface requires a matching, valid core publication, so a
  half-written publish renders no Studio content at all (ARCHITECTURE §11.1).
* The Wasm save callback validates configuration, not attachment bytes; do not
  treat imported or migrated media as independently reverified.
* Release ZIP signatures authenticate the publisher, not the safety of code. Use
  a trusted key verified out of band and grant the powerful permissions only to a
  package you trust. No formal independent audit, and no security or
  production-readiness guarantee, is made.
