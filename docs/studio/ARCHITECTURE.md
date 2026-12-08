# Web App Studio — architecture

> **Final status (rc.3, Phase 8).** This document started as the Phase 0 design and
> capability study. That design was implemented in Phases 1–7 and is released as
> `0.1.0-rc.3`. The Phase 0 findings below are kept as written, because they are
> citations and measurements, not plans. What changed between the design and the
> shipped code is recorded here and in the per-phase records
> (`docs/studio/phase1.md` … `phase7.md`).
>
> | Phase 0 item | rc.3 outcome |
> | --- | --- |
> | §1c per-request enqueue is impossible → lazy insertion from the nonced controller (`'strict-dynamic'`) | implemented exactly so: `install.js` inserts `studio-public.js`, `renderer.js`, `promotion.js`, `install-help.js`, `landing.css` and `qr.css` only when the page needs them |
> | §1b Media Library writes with the admin cookie + REST nonce, no new permission | implemented for Screenshot Designer save and Landing Page create/lookup |
> | §3/R4 versioned sections, separate option | final shape: one separate Studio option (`plugin_pursae_web_app_studio`) with draft/published `Sections`; the core `State` is untouched (rc.2 round-trip test) |
> | §3/R5 base controller extended, new UI lazy, rc.2 assets when everything is off | implemented, then tightened in Phase 8a: the rc.2 help text and the QR/landing styles moved to lazy files; the always-loaded `install.js` is 11,371 B raw / 3,964 B gzip served vs rc.2's 4,457 / 1,808 B (+2,156 B gzip: 108 B over the +2 KiB target, added by the rc.3 audit fixes F1 and F4 and re-measured, not estimated). See `docs/studio/perf/`. rc.4 adds the D2 page/visitor pre-check and the shared `promotion-rules.js` (requested only with a published promotion): served `install.js` is 5,192 B gzip (+3,384 B over rc.2), re-measured in `docs/studio/perf/README.md`. |
> | §10.1 best-effort `POST /wp-json/pursae/v1/cache/purge` after publish | implemented in `admin-experience.js`; failure keeps the manual Pursae Cache instructions |
> | §10.2 Landing page: admin-supplied path, confirmed creation via core REST | implemented; the plugin never edits or deletes the page it created |
> | §10.3 island only when a public module is enabled; all-off output byte-identical | implemented; pinned by `golden_test.go` and every browser harness |
> | §10.4 new admin assets not enqueued globally | implemented; Phase 7 additionally grouped the eleven sections into Build · Promote · Manage |
> | §10.5 promotion hard exclusions and suppression | implemented; Phase 7 replaced the three dismissal buttons with a configurable `×` (`page`/`session`/`cooldown`) plus a persistent "Don't show again" link and compacted the row |
> | §10.6 QR levels/logo/quiet zone/contrast, absolute URL, home-change warning | implemented, plus Punycode for internationalised hosts and the 8 KiB SVG budget discovered in Phase 5 |
> | §10.8 permissions unchanged | verified: `git diff v0.1.0-rc.2 -- plugin.json` changes only the version and adds three shortcode names |
> | §10.9 next candidate `0.1.0-rc.3`, same test key | done; the rc.2 → rc.3 upgrade needs no `--force` (`docs/INSTALLATION.md`) |
> | §9 "not verified" list | partially closed by the phase harnesses (real Chromium under enforced CSP, subdirectory probe, axe/CLS, 200 % text); physical devices, screen readers and multi-language stay open, see `docs/accessibility.md`, `docs/browser-compatibility.md`, `docs/release/known-limitations.md` |

Status: Phase 0 (capability verification, baseline measurement, design). No feature code exists
yet. Every claim below is either a **citation** (`file:line`) or a **measurement** recorded in
`docs/studio/baseline/` and named as such. Anything not verified is listed in §9.

Conventions: paths without a prefix are this repository; `../pursae/…` is the SDK checkout of
Pursae **0.6.6** (`869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`). Measured environment: signed
`pursae-web-app-0.1.0-rc.2.zip` on a disposable fixture (`tests/release/fixture.sh`, PostgreSQL 17,
loopback HTTP, `csp_mode=enforce`, Chromium 158.0.8127.88), configuration published by
`tests/live.py`. See `docs/studio/baseline/README.md` for the raw files.

---

## 1. Verified capabilities

### a. Option size limits and today's stored configuration

| Fact | Evidence |
| --- | --- |
| One plugin option value is capped at **1 MiB** (`json.Marshal(value)` length); larger writes fail with `option value exceeds …` | `../pursae/internal/server/plugins.go:485-500`, const at `:504` |
| The whole plugin persistence namespace (options + transients + KV) is capped at **10,000 keys / 64 MiB** | `../pursae/internal/server/plugins.go:650-651`, `:658-677` |
| Options land in `settings` with `autoload = true` by default, i.e. they are cached in every instance | `../pursae/internal/db/migrations/0001_init.sql:309-316`; comment `../pursae/internal/server/plugins.go:502-503` |
| A plugin may only write its own namespace (`<slug>_*`, `plugin_<slug>_*`); reading is limited to its own options plus a fixed list of public core options | `../pursae/internal/server/plugins.go:471-481`, `:507-527` |
| The plugin stores draft **and** published config in one option, stored as JSON-encoded `config.State` | `main.go:14` (`settingsKey`), read `main.go:65-74`, written `admin.go:136` |
| The plugin refuses to read anything over **96,000 B** and any `schema != 1` | `internal/config/config.go:348-360` |
| Measured stored size after publishing a realistic configuration (2 icons, 2 screenshots, 1 shortcut, 3 categories) | **2,457 B** (`baseline/README.md`) |
| Maximum-size valid state (all texts at their limit, 3 icons, 5+8 screenshots, 4 shortcuts, draft == live) | **10,335 B** (`baseline/config-compat-probe.txt`) |

Consequence: the binding budget for Studio data is the plugin's own **96,000 B decode cap**, not
the core's 1 MiB option cap. The QR SVG (~2.4–4.1 KB each, §3/R3) and the design JSON must fit
inside it together with the existing config.

### b. Can plugin admin JavaScript write to the Media Library with the admin's cookie?

Yes, with the REST nonce; **no new plugin permission is required**. Verified end to end.

| Fact | Evidence |
| --- | --- |
| Core REST cookie auth requires the logged-in cookie **plus** a nonce in `X-WP-Nonce` (fallback: `_wpnonce` query, or `_wpnonce` form field on multipart) for the action `wp_rest`. Cookie without nonce = treated as logged out | `../pursae/internal/server/rest.go:218-300`; nonce read `:286-288`, check `:295-298`, nonce action `:391` |
| The core never **emits** `wpApiSettings` (the bundled `wp-api.min.js`/`api-request.min.js` read it opportunistically, but no Go code writes it), and the REST nonce is **not** in a meta tag | no matches for `wpApiSettings` in `../pursae/**/*.go`; measured `window.wpApiSettings === "undefined"` on the plugin admin page (`baseline/probe-admin-rest.json`) |
| Three usable nonce sources for plugin admin JS: (1) `GET /wp-admin/admin-ajax?action=rest-nonce` returns the raw nonce; (2) the heartbeat response field `rest_nonce`; (3) any authenticated REST response header `X-WP-Nonce` | `../pursae/internal/server/admin.go:460-461`; `:519-527`; `../pursae/internal/server/rest.go:391` |
| `wp.apiFetch` exists on admin pages but its nonce middleware is only installed when the `wp-api-fetch` handle is enqueued (the plugin admin page does not enqueue it) | `../pursae/internal/server/assets.go:245-253`; measured `wp.apiFetch.nonceMiddleware == null` |
| `POST /wp-json/wp/v2/media` requires `upload_files` and a post the user may attach to; multipart (`file` field) or raw body with `Content-Disposition` | `../pursae/internal/server/rest_misc.go:1385`, `:1552-1632` |
| Accepted types: extension allow-list (png, jpg/jpeg/jpe, gif, webp, bmp, tiff, svg, …) plus content sniffing; a PNG named `.jpg` is renamed, non-image bytes are refused | `../pursae/internal/media/media.go:33-57`, `../pursae/internal/media/formats.go:79-113`, `svg` sanitising `:73` |
| Size cap: **64 MiB** per upload | `../pursae/internal/server/assets.go:341`, enforced `../pursae/internal/server/media.go:291-295` |
| Response JSON includes `id`, `source_url`, `mime_type`, `media_details.sizes`, `title`, `alt_text`, `media_type`, `link` | `../pursae/internal/server/rest_misc.go:1312-1372` |
| **Measured**: 64×64 canvas `toBlob('image/png')` → `201`, `id: 9`, `source_url: …/2026/12/studio-probe-with-nonce.png`, `mime: image/png`; same request without the nonce → `403 rest_cannot_create`; with a wrong nonce → `403 rest_cookie_invalid_nonce` | `baseline/probe-admin-rest.json` |
| The same nonce also lets the admin page read the site's pages (landing-page picker/validation): `GET /wp-json/wp/v2/pages?slug=…` returned the page and `0` matches for an unknown slug | `baseline/probe-admin-page-lookup.json` |

So "Save generated screenshot to the Media Library" is implementable **without any new plugin
permission**; download-and-import is only a fallback for sites where the admin lacks `upload_files`.

### c. Conditional per-request enqueue of a front-end script/style

**Not possible.** Enqueue is a plugin-lifetime registration, not a per-request decision.

| Fact | Evidence |
| --- | --- |
| `enqueue_script`/`enqueue_style` validate the asset and append it to the plugin's asset list (replacing the same handle); the list is not reset per request | `../pursae/internal/plugins/abi_ext.go:393-475`, `../pursae/internal/plugins/registrations.go:116-131` |
| Every request reads that global list when the head/footer is printed | `../pursae/internal/plugins/registrations.go:412-432`, `../pursae/internal/server/site_head.go:128`, `:151` |
| The list is cleared only on plugin re-instantiation/reload | `../pursae/internal/plugins/registrations.go:469-482` |
| SDK docs say so explicitly ("static registrations, not per-request decisions"; suggested workaround: add a class and let CSS decide) | `../pursae/docs/developer/plugins/assets.md:52-56` |
| Permissions: front asset needs `content:filter` + (`content:html` for scripts); admin asset needs `admin:scripts` (styles: `admin:settings` or `admin:scripts`) | `../pursae/internal/plugins/abi_ext.go:428-447` |
| `Data` is per registration (≤16 KiB JSON), printed as `window.<handleCamelCased>Data`; it is not re-evaluated per request | `../pursae/internal/plugins/host.go:262-265`, `../pursae/internal/plugins/abi_ext.go:459-462`, `../pursae/internal/server/plugins_host.go:860-871` |
| A `<script>` tag the plugin writes itself (shortcode/filter output) gets **no CSP nonce** and is blocked under `csp_mode=enforce`; only stored administrator markup gets a nonce | `../pursae/internal/server/csp_trusted.go:16-39`; **measured** `baseline/probe-csp-script.json` |

What does work per request (verified): emit markup from the `wp_head`/`wp_footer` filter
(`content:html`), and load a second script from an already-nonced script with
`document.createElement('script')` — allowed by `'strict-dynamic'` (measured, same file).

### d. `wp_footer` and the current manifest injection

| Fact | Evidence |
| --- | --- |
| `wp_head` and `wp_footer` fire for the theme's public pages; the filter value is the markup printed so far and there are **no extra arguments** | `../pursae/internal/server/site_head.go:19-131` (`wp_head`), `:141-157` (`wp_footer`) |
| Permission `content:filter`; with `content:html` the plugin's additions are printed raw, otherwise only the changed part is KSES-sanitised (scripts/styles dropped) | `../pursae/internal/plugins/permissions.go:186-188`, `:204-215`; `../pursae/internal/plugins/sanitize.go:45-58` |
| Order inside one request: head first, then content, then footer — so a footer filter cannot influence the head and a shortcode cannot influence either | `../pursae/internal/server/site_view.go:326-328` |
| This plugin injects the manifest link from the `wp_head` filter: registered `main.go:85`, implemented in `coreHead`, duplicate suppression `linkedManifest` (a narrow HTML tokenizer since rc.5, `headscan.go`, see §11.3) | `main.go:85,107-131`, `headscan.go` |
| Measured effect: `<link rel="manifest" href="/wp-json/pursae-web-app/v1/manifest">` in the head of every public page while published, plus `<link rel="apple-touch-icon">` when configured | captured pages `baseline/page-published.html` (published) and `baseline/page-unpublished.html` (no manifest link) |

### e. Request information available to a plugin callback

| Callback | What it receives | Evidence |
| --- | --- | --- |
| any hook | `Context{Plugin, Hook, Callback}` only; the current user is attached to the hook invocation, but reading it needs `users:read` (`CurrentUser`) | `../pursae/sdk/go/wpgo/hooks.go:16-22`, `../pursae/sdk/go/wpgo/api_ext.go:316-341` |
| `wp_head` / `wp_footer` | markup only, **no arguments** — no URL, no post, no `is_admin` | `../pursae/internal/server/site_head.go:131`, `:157` |
| `the_content` | content + `{"id", "type", "is_single"}` | `../pursae/internal/server/site_view.go:492` |
| shortcode | `attrs map[string]string` (keys lower-cased, positional under `"0"`, …) + inner content | `../pursae/sdk/go/wpgo/api_ext.go:24-40`, `../pursae/internal/server/plugins_host.go:467-490` |
| block / Web Builder widget | declared attributes (defaults filled, undeclared keys dropped except `className`, `align`, `anchor`) + inner content | `../pursae/internal/plugins/ui.go:681-696`, `:786-805`, `:830-842` |
| plugin REST route | method, route, path params, query, a header subset (`Accept, Content-Type, Accept-Language, User-Agent, **Referer**, Origin, X-Requested-With`), body, user | `../pursae/sdk/go/wpgo/api_ext.go:47-72`, `../pursae/internal/server/plugins_host.go:495` |
| admin page | `AdminRequest{Page, Method, Query, Form, PostID, Values, User}` | `../pursae/sdk/go/wpgo/api_ui.go:14-24` |

There is **no** `is_admin()`, no current-URL and no query-string access for front-end callbacks.
`body_class`/`post_class` are reserved names but the core does not fire them today
(`../pursae/internal/plugins/permissions.go:188`; `../pursae/docs/developer/plugins/hooks.md:125-128`).

Login and admin are not rendered through the theme's `wp_head`:

| Surface | Renderer | Evidence |
| --- | --- | --- |
| Public pages | theme + `wpHead`/`wpFooter` | `../pursae/internal/server/site_view.go:326-328` |
| `/wp-admin/*` | admin template; only core + plugin **admin** assets, no `wp_head`/`wp_footer` filter | `../pursae/internal/server/admin.go:293-330`, `:385-387` |
| `/wp-login` | own `loginView`/`login.html` template, no plugin filters | `../pursae/internal/server/login.go:34-60` |
| **Exception**: with hide-login active and no redirect configured, `/wp-admin` and `/wp-login` serve the theme's 404 → `wp_head`/`wp_footer` **do** run there | `../pursae/internal/server/adminsec.go:326-337` |

### f. Does RC.2's config decoding tolerate unknown fields? (rollback story)

| Behaviour | Evidence |
| --- | --- |
| Unknown JSON keys are **ignored** on read (`json.Unmarshal`, no `DisallowUnknownFields`) → an RC.2 host loads a config containing future sections without error | `internal/config/config.go:353`; measured `baseline/config-compat-probe.txt` (`decode err: <nil>`) |
| They are **dropped on the next save**, because the whole `State` struct is re-marshalled and written | `admin.go:136`, `../pursae/internal/server/plugins.go:489-492`; measured `any new section survived a resave: false` |
| Any `schema != 1` is **refused entirely** (`unsupported schema`): the admin page cannot save and the public manifest answers with an error | `internal/config/config.go:356-358`; `main.go:133-145`; measured in the same file |

Rollback to RC.2 therefore works silently *until* somebody saves anything in RC.2 — then the new
sections are gone. Bumping `State.Schema` is worse: it makes RC.2 unable to read the site's web-app
configuration at all.

### g. Blocks / shortcode attributes, sanitising, caching

| Fact | Evidence |
| --- | --- |
| Shortcode attributes are all strings; the plugin validates them itself | `../pursae/sdk/go/wpgo/api_ext.go:24-31` |
| Block/widget attributes are declarative fields with types `text, textarea, number, checkbox, select, radio, email, url, password, color, date` (+`image` for settings pages/meta boxes only; refused for blocks and builder widgets) | `../pursae/internal/plugins/registrations.go:72-73` (allow-list), `../pursae/internal/plugins/host.go:218-229` (struct), `../pursae/internal/plugins/ui.go:210-217` (`image` refused for blocks/widgets), field validation `../pursae/internal/plugins/ui.go:166-208` |
| Values keep their JSON type (checkbox→bool, number→float64); undeclared attributes are dropped | `../pursae/internal/plugins/ui.go:681-696` |
| Output is HTML; it is KSES-sanitised unless the plugin holds `content:html` (front) / `admin:scripts` (admin) | `../pursae/internal/plugins/sanitize.go:36-43`, `../pursae/internal/plugins/ui.go:157-163` |
| Per-callback output cap 1 MiB, input cap 256 KiB | `../pursae/internal/plugins/ui.go:140-143`, `:574-577`, `:673-675` |
| Output is cached as part of the page HTML by Pursae Cache. Cache tags (`post:`, `term:`, `author:`, `media:`, `archive:`, `widgets`) are core-only; a plugin cannot tag its output or purge | `../pursae/internal/server/site_memo.go:469-485` (tag helpers), no plugin-facing purge API anywhere in `../pursae/internal/plugins/abi.go:70-100` |

### h. Does saving the plugin's own options purge the page cache?

**No.** `update_option` writes `settings` and refreshes the instance cache, nothing else
(`../pursae/internal/server/plugins.go:485-500` → `../pursae/internal/settings/settings.go:398-440`).
Every purge is a core decision (`purgeAll` is only called by core paths, e.g. settings-page save
`../pursae/internal/server/plugins_host.go:782`, post save `:279`, `:303`, activation
`../pursae/internal/server/plugins.go:1186`).

Measured consequence of the current plugin: after publishing, the cached homepage kept the old
head without the manifest link until `pursae cache flush` (output of `tests/live.py`:
`cache observation before explicit purge: hit manifest linked: False`).

The administrator's own browser **can** purge, without a new plugin permission: `POST
/wp-json/pursae/v1/cache/purge` with `{"all":true}`, guarded by `manage_options` + cookie/nonce
(`../pursae/internal/server/rest_pursae.go:78`,
`../pursae/internal/server/rest_pursae_options.go:36-46`). Measured from the plugin admin page:
`200 {"purged":2,"message":"Purged all caches (2 pages)."}`; without the nonce `401
rest_not_logged_in`.

### i. Admin page rendering

| Fact | Evidence |
| --- | --- |
| Admin page HTML cap **1 MiB**; callback input JSON cap 256 KiB | `../pursae/internal/plugins/ui.go:140-143` |
| Admin output is KSES-sanitised unless the plugin holds `admin:scripts` | `../pursae/internal/plugins/ui.go:157-163` |
| With `admin:scripts`, the plugin's admin styles **and** scripts are printed on **every** admin screen (`pluginStyleTags` restricts styles to the plugin's own settings page only for plugins *without* `admin:scripts`) — measured: 5 assets / 108,035 B raw (33,136 B gzip) on `/wp-admin/`, `/wp-admin/edit`, `/wp-admin/options-general`, plugin page | `../pursae/internal/server/plugins_host.go:823-857`, `../pursae/internal/server/admin.go:385-387`; `baseline/README.md` |
| Admin pages carry their own CSP: `img-src 'self' data: blob: https:`, `script-src` nonce/`strict-dynamic`/`self`/`unsafe-eval`, `worker-src 'self' blob:`, `connect-src 'self'`, `frame-src … blob:` | `../pursae/internal/server/server.go:515-520`; measured header in `baseline/probe-canvas-csp.json` |
| Measured in the admin page: `canvas.toBlob('image/png')` OK; `blob:` image → `drawImage` → `toBlob` OK; `data:image/svg+xml` image OK; SVG→PNG `toDataURL` OK; `createImageBitmap(blob,{imageOrientation:'from-image'})` OK; inline `<style>` OK; no CSP violation in the console | `baseline/probe-canvas-csp.json` |
| Admin responses are `Cache-Control: no-store, private` (measured) | `baseline/probe-admin-rest.json` |

### j. Front-end CSP

| Fact | Evidence |
| --- | --- |
| Every response gets a site-wide CSP; public pages: `default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src …; frame-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'` — note **no `blob:` in `img-src`, no `worker-src`, no `'unsafe-eval'`** | `../pursae/internal/server/server.go:521-524` |
| `csp_mode` default is `report` (enforced policy stays `script-src 'self' 'unsafe-inline'`, the nonce policy is report-only); `enforce` switches to `'nonce-…' 'strict-dynamic' 'self'` | `../pursae/internal/settings/settings.go:68`, `../pursae/internal/server/csp_nonce.go:183-241` |
| Under `enforce` (the fixture's setting) a static `<script src>` **without** a nonce is blocked even though it is same-origin (`'self'` is ignored with `'strict-dynamic'`); a nonced script and a script element created by a nonced script run | measured `baseline/probe-csp-script.json` |
| `blob:` images are **blocked** on public pages (`img-src 'self' data: https:`), `data:` images work. `img-src` is the same in every `csp_mode`, so this holds with the default `report` mode too | measured `baseline/probe-canvas-csp.json`; `../pursae/internal/server/server.go:521-524` |

Implications for the public UI: styles are fine inline (`style-src 'unsafe-inline'`), images must be
same-origin or `data:`, no `blob:` image URLs, no `eval`/`new Function`, and every script must be
delivered through `EnqueueScript` (nonce) or lazily inserted from such a script.

### k. Current permission inventory (`plugin.json:7-17`) and its users

| Permission | Used by | Where |
| --- | --- | --- |
| `admin:pages` | admin page registration | `main.go:77` |
| `admin:scripts` | 1 admin stylesheet + 4 admin scripts (needed for the upload controls/preview, and the reason they load on every admin screen) | `main.go:78-84` |
| `options:read` | reading the state option and core public options (`home`, `siteurl`, `blogname`, `blogdescription`, `WPLANG`) | `main.go:20,34-74` |
| `options:write` | saving draft/published state | `admin.go:136` |
| `rest:routes` | public manifest route `/wp-json/pursae-web-app/v1/manifest` | `main.go:86,133-155` |
| `content:filter` | `wp_head` filter, the shortcode, and the front asset enqueues | `main.go:85,87-88` |
| `content:html` | raw head markup and the front-end script (scripts are refused without it) | `main.go:87-88`; rule `../pursae/internal/plugins/abi_ext.go:440-446` |
| `blocks:register` | `pursae-web-app/install` block | `main.go:97` |
| `builder:widgets` | `pursae-web-app/install` Web Builder widget | `main.go:98` |

Both `admin:scripts` and `content:html` are documented as "full control of the site" and are
deliberately not granted by default (`../pursae/internal/plugins/permissions.go:109,123`).

---

## 2. Restrictions that shape the design

1. **No conditional enqueue** (§c) and **no nonce for plugin-emitted script tags** (§j) → the only
   compliant way to add front-end behaviour is (a) an `EnqueueScript` asset (printed on every page
   once registered) or (b) markup from `wp_head`/`wp_footer`, with any extra script lazily created by
   an already-nonced script.
2. **No request/URL info in front-end callbacks** (§e) → URL-based decisions (sensitive-page
   exclusions) can only be made in the browser script.
3. **No plugin-created pages from Go** without `posts:write` (`../pursae/internal/plugins/abi.go:70-100`
   has no attachment/media import; `insert_post` only accepts `post`/`page`:
   `../pursae/internal/server/plugins_host.go:97`). The administrator's own browser could do it
   through core REST (§3/R1), which is a policy decision rather than a platform feature.
4. **No cache purge from the plugin** (§h) → publish invalidation must be triggered from the admin
   browser (core REST) or left as an administrator instruction.
5. **Plugin REST responses cannot be images**: the content-type allow-list is
   `text/plain, text/csv, text/html, text/xml, application/xml, application/rss+xml,
   application/atom+xml` and HTML/XML answers are sandboxed
   (`../pursae/internal/plugins/host.go:292-298`, `../pursae/internal/server/plugins_host.go:576-596`).
   Package assets are static files only (`.css .js .svg .png .jpg .jpeg .webp .woff2`, 2 MiB each,
   `../pursae/docs/developer/plugins/assets.md:19-31`). A per-configuration QR image therefore has to
   be inlined into the page (inline `<svg>` or `data:` URI), which the CSP allows (§j).
6. **Config size**: 96,000 B read cap (§a), and RC.2 silently drops unknown fields on save (§f).

---

## 3. Decisions (reviewer decisions R1–R7, re-assessed against the evidence)

### R1 — Landing page: shortcode + block + widget, admin supplies the page URL — **accepted**, with one addition

* `[pursae_web_app_landing]`, block `pursae-web-app/landing`, builder widget `pursae-web-app/landing`
  reuse the existing registrations (`main.go:89-98`); no `posts:write`, so the plugin never creates
  or edits a page. Documented limitation: the page must already exist and the administrator must
  place the shortcode/block.
* Go-side validation of the stored URL is same-origin + path only (`internal/config/config.go:96-109`
  `Internal`), because the plugin cannot query posts (`posts:read` not granted).
* Addition (measured): the admin page **can** verify existence and fetch the canonical link with the
  administrator's own session — `GET /wp-json/wp/v2/pages?slug=…` returned the page and `0` for an
  unknown slug (`baseline/probe-admin-page-lookup.json`). So the picker gets real validation without
  a new permission; the Go side still only trusts the validated path (never the returned HTML).
* Optional, measured but not recommended as a default: the admin page can also **create** the landing
  page through the same channel — `POST /wp-json/wp/v2/pages` with the admin cookie + nonce answered
  `201` (`id 10`, `link …/studio-probe-page/`, `status publish`); without the nonce `401
  rest_cannot_create` (`baseline/probe-admin-page-create.json`). This keeps `posts:write` out of the
  manifest, but it means plugin-supplied JavaScript performs a content write with administrator
  privileges. Recommendation: only behind an explicit, confirmed button (like the media upload), never
  automatically, and document that the page is created by the administrator's own session.

### R2 — Screenshot Designer entirely in the admin browser, save via core REST — **accepted (verified)**

* Canvas 2D, `toBlob`, `createImageBitmap(…, {imageOrientation:'from-image'})` all work in the admin
  page under the site's enforced CSP (`baseline/probe-canvas-csp.json`).
* `POST /wp-json/wp/v2/media` with the admin cookie + nonce returns `201` with `id`/`source_url`
  (`baseline/probe-admin-rest.json`), so "save to Media Library" needs **no new permission**;
  "download + import" stays as fallback for admins without `upload_files`.
* Nonce handling: no `wpApiSettings`; read `admin-ajax?action=rest-nonce` (or the heartbeat field)
  and send `X-WP-Nonce`. All uploads are same-origin (`connect-src 'self'`), so the fetch is allowed.
* The design JSON lives in the draft config, validated in Go (limits below), and the produced image
  is added as a **draft** screenshot (`Image{Src, Width, Height, Label}`), only entering the
  published manifest through the existing publish step (`admin.go:105-130`).

### R3 — QR generated in Go at publish time, vendored encoder — **accepted**

* Encoder: **`rsc.io/qr` v0.2.0**, BSD-3-Clause (Copyright (c) 2009 The Go Authors), no module
  dependencies, only stdlib imports, 1,321 non-test LOC in `qr.go` + `coding/qr.go` +
  `coding/gen.go` + `gf256/gf256.go` — vendored into `internal/qr/` keeping the upstream layout (`qr.go`, `coding/`, `gf256/`, `LICENSE`) plus our `svg.go` and `NOTICE` entry.
  Chosen over porting Nayuki's reference implementation because it is already Go, compiles for
  `wasip1` unchanged, and its API exposes exactly what an SVG emitter needs
  (`qr.Encode(text, level)`, `Code.Size`, `Code.Black(x,y)`).
* SVG is built solely by Go from module runs (`<rect>` background + one `<path>` of horizontal
  runs, 4-module quiet zone); no user markup enters the SVG.
* Measured: 25 modules → 2,374 B SVG; 33 modules → 4,073 B SVG. Independent decode of the rendered
  SVG (`magick` → PNG → `zbarimg --quiet --raw`) returned exactly the encoded URL
  (`baseline/qr-poc.txt`).
* Delivery: inline `<svg>` (or `data:image/svg+xml` URI, also allowed) — a plugin REST route cannot
  serve `image/svg+xml` (§2.5).
* PNG export in the admin browser: SVG image → canvas → `toDataURL('image/png')` verified (442 B,
  canvas not tainted) (`baseline/probe-canvas-csp.json`).

### R4 — Schema: add versioned sections, backward compatible — **accepted in substance, adjusted**

Adjustments, each with evidence:

1. **Do not touch `State.Schema`** (currently `1`): any other value makes RC.2 refuse the whole
   state (`internal/config/config.go:356-358`; measured).
2. **Store Studio data in its own option** (`plugin_pursae_web_app_studio`, same `wasm:` namespace
   rules apply, `../pursae/internal/server/plugins.go:507-527`), with its own
   `"studio_schema": 1`. Reason: RC.2 re-marshals and rewrites `config.State` on every save and
   would silently delete sections it does not know (`baseline/config-compat-probe.txt`). A separate
   key is untouched by RC.2, so a rollback is lossless and RC.2 keeps publishing exactly what it
   published before.
3. Sections: `design`, `screenshots_designs`, `landing`, `qr`, `promotion`, each
   `{"enabled": false, …}` — all off by default, and the "off" value must produce **no** output.
4. Public output with everything off must be byte-identical to RC.2. Test: golden comparison of the
   `wp_head`/`wp_footer`/shortcode output for a fixed published state plus a fixture-level HTML
   byte comparison (see §7).

### R5 — Base controller extended, new UI lazily loaded, RC.2 assets when everything is off — **accepted, mechanism corrected**

* "Enqueued ONLY when a published module needs it" is **not possible** (§c): `EnqueueScript` is
  global for the plugin's lifetime. The achievable shape: exactly the RC.2 enqueues stay
  (`main.go:87-88`), so an "all modules off" site loads the identical two assets and byte-identical
  tags; the extra public UI script is inserted **from `install.js`** with
  `document.createElement('script')` only when the published state contains an enabled module, which
  the CSP allows via `'strict-dynamic'` (measured, `baseline/probe-csp-script.json`).
* Single `beforeinstallprompt` handler, never auto-prompt, never reuse a consumed event: today
  `install.js` already keeps one `deferred` and never calls `prompt()` without a user gesture
  (`assets/js/install.js:20-31`); the extension keeps that handler as the only one.

### R6 — One plain-JS renderer used by admin preview and public UI — **accepted**

* `assets/js/renderer.js` (no framework, no build step) exposing pure functions over a JSON view
  model; the admin page loads it as an admin asset (preview), the public script loads it lazily.
  Constraint: it must not use `eval`/`new Function` (front-end CSP has no `'unsafe-eval'`) and must
  not use `blob:` image URLs on the public page (§j).

### R7 — Localisation EN + TR through the existing mechanism — **accepted, one caveat**

* Go side: `wpgo.T`/`wpgo.X` (`../pursae/sdk/go/wpgo/translate.go:7-38`, host import needs no
  permission, `../pursae/internal/plugins/abi_translate.go:14-46`); the plugin today picks EN/TR
  itself from `WPLANG` and then passes the text through `T` (`main.go:34-41`).
* Caveat: JavaScript cannot call `wpgo.T`, so every new UI string reaches the browser through the
  `Data` blob (16 KiB JSON cap, `../pursae/internal/plugins/host.go:265`) — the string catalogue must
  stay small or be loaded from the plugin's own REST route.

---

## 4. Data layout and schema plan

```
settings key                                  contents
plugin_pursae_web_app_state   (rc.2, unchanged) {schema:1, draft, live, identity, updated}
plugin_pursae_web_app_studio  (rc.3+)           {studio_schema:1, draft:{…}, live:{…},
                                                core_rev:"<sha256 of the core live>", updated}
```

`plugin_pursae_web_app_studio` (draft and published copy in one option, mirroring the existing
pattern; published data is what renders, draft data is what the admin edits):

```jsonc
{ "studio_schema": 1,
  "design":       { "enabled": false, "logo": "", "palette": [], "fonts": [] },
  "screenshots_designs": [ { "id": "…", "version": 1, "canvas": {"w":1280,"h":720},
                             "layers": [ … ], "background": "…" } ],   // max 8, ≤8 KiB JSON each
  "landing":      { "enabled": false, "path": "/app/", "heading": "", "blocks": [] },
  "qr":           { "enabled": false, "target": "landing|home", "level": "M",
                    "fg": "#000000", "bg": "#ffffff", "size": 256, "margin": 4, "logo": false,
                    "generated": { "url": "https://…", "svg": "<svg …>", "size": 512,
                                   "level": "H", "margin": 6, "home": "https://…",
                                   "logo": false, "fallback_home": false } },   // Phase 5
  "promotion":    { "enabled": false, "banner": {"text":"","exclude":["/wp-admin"]} },
  "live":         { … same shape, written only by publish … },
  "updated":      "2026-12-03T13:00:00Z" }
```

Budgets to enforce in Go (all measured against the RC.2 caps in §a):

| Data | Limit | Why |
| --- | --- | --- |
| whole Studio option | ≤ 64 KiB JSON | leaves room inside the 96,000 B read budget of the RC.2 state and stays far below the 1 MiB option cap |
| one design | ≤ 8 KiB JSON, ≤ 8 designs | 8 × 8 KiB ≈ QR + texts inside 64 KiB |
| QR SVG | ≤ 8 KiB, generated only by Go, validated by re-encoding and comparing the matrix; measured capacity at this budget: 192/162/130/98 URL characters at L/M/Q/H (`docs/studio/phase5.md`) | §R3 |
| landing path | `config.Internal` (§a) + must start with the site root | existing validator, no new parser |
| banner exclusion patterns | ≤ 16 entries, ≤ 128 chars, absolute paths only | matched in JS |

Rendering rules: a module renders nothing unless `live.<section>.enabled` is true; every public
addition goes through helpers that return `""` for the disabled case, so the "all off" output stays
byte-identical to RC.2.

---

## 5. Permission inventory

| Permission | RC.2 | Phase 1 | Note |
| --- | --- | --- | --- |
| `admin:pages` | ✔ | ✔ | admin shell for the Studio tabs |
| `admin:scripts` | ✔ | ✔ | designer JS, preview, nonce fetch + REST uploads |
| `options:read` | ✔ | ✔ | state + Studio option + public core options |
| `options:write` | ✔ | ✔ | draft/publish writes |
| `rest:routes` | ✔ | ✔ | public manifest (unchanged) |
| `content:filter` | ✔ | ✔ | `wp_head`/`wp_footer`, shortcode, front enqueue |
| `content:html` | ✔ | ✔ | raw head/footer markup and the front script |
| `blocks:register` | ✔ | ✔ | landing block (plus the existing install block) |
| `builder:widgets` | ✔ | ✔ | landing widget (plus the existing install widget) |

**No new permission is required** for the planned modules. Deliberately avoided:

| Tempting permission | What it would buy | Why it is not requested |
| --- | --- | --- |
| `posts:write` | plugin-created landing page from Go | not needed: shortcode/block on an existing page, and page creation can be done by the admin's own session if we ever want it (`baseline/probe-admin-page-create.json`); the permission would also let the plugin modify site content unattended |
| `posts:read` | server-side landing-page validation, post list | admin browser validates through core REST with the admin's own caps (`baseline/probe-admin-page-lookup.json`) |
| `storage` | design drafts, QR cache | the options namespace is sufficient (2.5 KB today, budget 64 KiB) and stays readable from `wp_head` |
| `users:read` | per-user banner suppression | not needed; suppression is anonymous/UX-only |
| (host API) media upload | server-side screenshots | does not exist in the ABI (`../pursae/internal/plugins/abi.go:70-100`) |

---

## 6. Performance baseline (RC.2)

Full detail and raw files: `docs/studio/baseline/README.md`.

| Metric | `/` (install shortcode) | `/plain-page/` (no shortcode) |
| --- | --- | --- |
| HTML bytes (gzip) | 7,633 (2,173) | 17,026 (4,242) |
| TTFB median, page-cache hit (n=40 / n=20) | 0.06 ms (p95 0.092) | 0.078 ms (p95 0.178) |
| TTFB median, cache bypass (fresh render, n=15) | 5.26 ms | 3.27 ms |
| Navigator TTFB / DCL / load (n=12, cold context) | 1.05 / 13.1 / 14.05 ms | 1.1 / 14.35 / 18.65 ms |
| load p95 | 15.9 ms | 20.7 ms |
| Main-thread script time | 1.45 ms | 1.5 ms |
| Main-thread task time | 18.45 ms | 21.3 ms |
| CLS median / max | 0.0025 / 0.005, caused by the install button appearing after `install.js` runs (aborting the script ⇒ 0 in all 12 runs, `baseline/probe-cls.json`) | 0 / 0 |
| Requests, total / plugin | 6 / 2 (+1 manifest when installability is evaluated) | 7 / 2 |
| Plugin JS+CSS bytes | 5,442 raw / 2,793 gzip | identical |
| Manifest endpoint | 915 B, 3.05 ms median (uncached, `performance.py`) | identical |
| Admin assets on every admin screen | 108,035 B raw / 33,136 B gzip (5 files) | — |

These are loopback numbers: the cache-hit TTFB is the harness floor, not production latency. They
are useful for **relative** comparison after Phase 1, which is the purpose of this baseline.

---

## 7. Module work breakdown (Phase 1, for planning)

Public surfaces: `wp_head`/`wp_footer` markup + one lazily-loaded script. Admin surfaces: the
existing plugin page. Shared: `internal/config`, `internal/qr`, `assets/js/renderer.js`.

### 7.1 Installation Designer (`design`)

| Item | Detail |
| --- | --- |
| Create | `internal/config/design.go` (schema + validation), `assets/js/admin-designer.js`, `assets/css/admin-designer.css` |
| Change | `main.go` (admin enqueue of the designer), `admin.go`/`admin_ui.go` (new tab), `internal/config/config.go` (Studio state type) |
| Public / admin | admin only |
| Tests | Go: validation table, size caps, "off ⇒ no output"; Node: layer model → CSS-var mapping; Playwright: save → reload → preview renders; axe pass on the tab |

### 7.2 Screenshot Designer (`screenshots_designs`)

| Item | Detail |
| --- | --- |
| Create | `internal/config/design.go` (shared), `assets/js/admin-screenshot-designer.js` (Canvas 2D, `toBlob`, `createImageBitmap`), `assets/js/admin-media-upload.js` (nonce fetch + `POST /wp-json/wp/v2/media`), `internal/render/screenshot.go` (Go validation of the produced image entry) |
| Change | `assets/js/renderer.js` (shared view model), `admin.go` (draft screenshot append), `docs/` permissions text |
| Public / admin | admin only; the produced PNG appears publicly through the existing manifest screenshots |
| Tests | Go: design JSON validation, screenshot entry validation; Node: `--test` for the pure geometry/render-model functions; Playwright: canvas → toBlob → upload 201 with `source_url`, and the download fallback; fixture: published manifest lists the new screenshot |

### 7.3 App Landing Page (`landing`)

| Item | Detail |
| --- | --- |
| Create | `internal/render/landing.go` (server-side HTML from validated data), `assets/js/admin-landing.js` (page picker via core REST), `assets/css/landing.css` |
| Change | `main.go` (second shortcode `pursae_web_app_landing`, block `landing`, widget `landing`, plugin.json `shortcodes`), `internal/config/config.go` (path validation) |
| Public / admin | both (public render from validated data; admin picker) |
| Tests | Go: golden HTML per data set, escaping of every interpolated string, disabled ⇒ `""`; Node: picker validation logic; Playwright: place the block, publish, check the public page; axe |

### 7.4 QR Code Generator (`qr`)

| Item | Detail |
| --- | --- |
| Create | `internal/qr/` (vendored `rsc.io/qr` source + `LICENSE` + `NOTICE`, plus `svg.go`, `verify.go`, `idn.go`), the QR section of `internal/studio`, `admin_qr.go`, `assets/js/admin-qr.js` (exports), `internal/qr/{svg,decode,idn}_test.go`, `qr_test.go`, `internal/studio/qr_test.go` |
| Change | `admin.go` (generate at publish), `internal/studio` (published `qr.generated`), `main.go` (shortcode/block/widget), `landing.go` + `internal/landing` (QR slot with URL caption), `internal/studio/validate.go` (`ValidateQR`, `ValidateGenerated`) — implemented, see `docs/studio/phase5.md` |
| Public / admin | published SVG is public; generation and PNG export are admin |
| Tests | Go: golden SVG per input, determinism (same input ⇒ same bytes), re-encode+compare matrix, size cap, "many URLs" table; independent decode: `zbarimg` over the Go SVG (rendered to PNG) for a set of URLs; Playwright: PNG export produces a decodable PNG (`zbarimg` on the download) |

### 7.5 Smart Install Banner (`promotion`)

| Item | Detail |
| --- | --- |
| Create | `assets/js/banner.js` (public, lazily loaded), `assets/css/banner.css`, `internal/config/promotion.go`, `assets/js/admin-promotion.js` (live preview via `renderer.js`) |
| Change | `assets/js/install.js` (single `beforeinstallprompt` owner + lazy loader), `main.go` (footer markup when enabled), `assets/js/renderer.js` |
| Public / admin | both |
| Tests | Node: exclusion matching (path patterns), "modules off ⇒ no markup/no extra request"; Playwright (public, `csp_mode=enforce`): banner appears, no auto-prompt, one `beforeinstallprompt` consumer, lazy script loads under CSP; Playwright (admin): preview parity with the public renderer; axe on the dialog |

Cross-cutting tests: byte-identity of `wp_head`/`wp_footer`/shortcode output with all modules off;
fixture HTML hash comparison RC.2 vs Studio-with-modules-off; option size guard test (Studio option
< 64 KiB with maximal valid data); rollback test (`upgrade_rollback.py`) proving RC.2 still reads its
own state and that the Studio option survives an RC.2 save.

---

## 8. Open questions

1. **Cache invalidation.** Automatic purge from the admin browser via
   `POST /wp-json/pursae/v1/cache/purge` works (verified) but is a core route name we would depend
   on. Keep the RC.2 manual notice as fallback when the route answers 404/401?
2. **Landing page validation depth.** Browser-side core REST validation covers existence and the
   canonical link; should the Go side re-verify at publish time (it cannot, without `posts:read`) or
   accept a stale path (page deleted/renamed later)? Current plan: store the path, re-validate
   same-origin, and warn in the admin when the browser check fails.
3. **Where does the published Studio state live for the public render?** A second option is read on
   every public request (both options are autoloaded). Alternative: mirror the published studio
   data into the manifest REST response and let the lazily-loaded script fetch it (one extra request
   per page, but only for pages with a module on). Needs a decision before Phase 1.
4. **Screenshot designer asset budget.** The admin already ships 108 KB (33 KB gzip) on every admin
   screen. Do we accept that, or restructure `admin:scripts` assets so that only `admin.js` +
   `media-url.js` load globally and the designer assets load on the plugin page only (possible today
   only by not enqueueing them globally — e.g. loading them from `admin.js` via `createElement`,
   which the admin CSP allows)?
5. **Banner on the hide-login 404.** With hide-login on, `/wp-admin`/`/wp-login` render the theme's
   404, so front-end markup (and a banner) would appear there. Client-side path exclusion is the only
   mitigation (§e). Acceptable?
6. **QR error-correction level and target URL.** `M` is the default; do we allow `Q`/`H` (larger
   payload) and do we encode the landing path relative to `home` or the absolute URL? Absolute URLs
   make codes non-portable across domains after a migration.
7. **TR strings in JavaScript.** Keep them inside the 16 KiB `Data` blob, or serve them from the
   plugin's own REST route (extra request, but unbounded and cacheable)?

## 9. Not verified in Phase 0

| Item | Why / what is missing |
| --- | --- |
| Real install prompt and installability on a real desktop/mobile browser | headless Chromium reported only `in-incognito`; the manifest itself parses with no errors (`Page.getAppManifest`) and its only installability error was the incognito context. Physical-device testing remains out of scope as in RC.2. |
| Real-device manifest fetch count | headless navigation does not fetch the manifest; counted 3 plugin requests only when installability was evaluated via CDP. |
| Safari/iOS behaviour for `beforeinstallprompt` (absent) and dialog UX | needs a real device; unchanged from RC.2. |
| CDN/offloaded media and the page-cache variants (disk cache, reverse proxy) for the new inline SVG | fixture used the in-process cache only; RC.2 evidence covers cache/proxy for the existing output. |
| Multi-language translation of new strings through Pursae Multi Language | ML plugin not installed in the fixture; `wpgo.T` path only code-read (`../pursae/sdk/go/wpgo/translate.go:7-38`). |
| Subdirectory installs for the new landing/QR paths | `tests/release/subdirectory_probe.sh` exists but was not run in Phase 0. |
| Low-end CPU / throttled main-thread cost of the canvas designer | measured only unthrottled (1.45 ms script time on the public page). |
| Whether **plugin-initiated page creation** is acceptable | technically possible through the administrator's own REST session (measured, `baseline/probe-admin-page-create.json`), but that is a product/security decision (plugin JS performing a content write with admin privileges) that Phase 0 does not settle; the Go side has no such path (no attachment/media host API, `insert_post` limited to `post`/`page`). |

---

## 10. Reviewer decisions on the open questions (binding for Phase 1+)

1. **Cache invalidation:** after a *successful publish* (server-side form POST), the reloaded admin page calls `POST /wp-json/pursae/v1/cache/purge {"all":true}` once with the REST nonce. On 401/403/404 or network error it falls back to the RC.2 manual "purge your cache" notice. Never called on draft saves.
2. **Landing path:** store the validated same-origin path; the admin browser verifies it via core REST (`/wp/v2/pages?slug=`) and shows a warning (not a block) when it cannot confirm it. The dashboard repeats that check. Optional **"Create landing page"** button: explicit confirmation, creates a **draft** page through the admin's own session with only the shortcode as content, refuses if the slug already exists, records the returned page id as `landing.owned_page_id`. The plugin never edits or deletes that page afterwards (also not on deactivate/uninstall).
3. **Public studio data:** rendered per request in `wp_head` as one `<script type="application/json" id="pwa-studio-data">` (non-executable, CSP-safe) containing ONLY published, public-safe fields plus the localized public strings — and ONLY when at least one public module (design dialog, banner) is enabled. All-off ⇒ nothing emitted ⇒ byte-identical RC.2 output (golden test). The landing shortcode/block render server-side from the published studio option.
4. **Admin asset budget:** RC.2 admin assets stay as they are. New Studio admin assets (designer, screenshot designer, QR export) are NOT enqueued globally; a small loader in `admin.js` inserts them only on the plugin's own admin page (`?page=pursae-web-app…`).
5. **Hide-login 404:** banner/dialog JS hard-excludes paths starting with `/wp-admin`, `/wp-login`, `/login`, `/wp-json`, plus the admin's exclusion list, plus sensitive-path defaults (`/checkout`, `/cart`, `/account`, `/my-account`, `/lost-password`, `/reset-password`, `/register`), relative to the site base path. Also suppressed when a modal (`dialog[open]`, `[aria-modal="true"]`) is present or document is fullscreen.
6. **QR:** levels L/M/Q/H selectable, default M; centered logo forces level H and logo ≤ 20% of the symbol width (excluding quiet zone); quiet zone ≥ 4 modules; contrast ≥ 4.5:1 and foreground darker than background enforced in Go. Encodes the **absolute** URL (`home` origin + validated path) computed at publish; dashboard warns if `home` changed since the QR was generated. Exported SVG never contains the logo as a remote reference: logo is embedded only as a `data:` URI produced in the admin browser at export time, or omitted.
   Phase 5 additions: (a) an internationalised host is converted to its ASCII (Punycode, RFC 3492)
   form and the path is percent-encoded, because the encoder emits no ECI designator and decoders
   otherwise returned mojibake for UTF-8 (measured with zbarimg); (b) the 8 KiB SVG budget, measured
   against the shipped emitter, allows 192/162/130/98 URL characters at L/M/Q/H, and a longer address
   is refused with an explicit message instead of being silently truncated; (c) the reserved logo
   square is filled with the background colour (white on the default preset) so a coloured code keeps
   its palette.
7. **Strings:** public UI strings travel in the per-request JSON of decision 3 (translated with `wpgo.T`); admin strings are embedded by the server-rendered admin page (JSON in a data attribute). The 16 KiB `Data` blob is not used for new strings.
8. **Permissions:** unchanged (no `posts:write`, no `storage`, no `http:outbound`).
9. **Version:** next candidate is `0.1.0-rc.3` (new features after rc.2; still pre-1.0). rc.3 is signed with the existing rc.2 test key (no new key).

---

## 11. RC.5 §18: server-side integrity fixes

Four bounded fixes, each with a regression test that was observed failing before
the change and passing after it. Nothing in this section changes the rc.2 core
state, adds a permission, a hook, a route or a dependency.

### 11.1 Publication consistency (A) and failed unpublication (B)

**The limitation, stated honestly.** A publish writes two options through the
SDK: `plugin_pursae_web_app_state` (core) and `plugin_pursae_web_app_studio`
(Studio). The SDK exposes one host call per option — `UpdateOption`
(`../pursae/sdk/go/wpgo/api.go:82`) — and the ABI has no multi-option or
transactional variant (`../pursae/internal/plugins/abi*.go` has only
`get_option`/`update_option`/`delete_option`). **The two writes are not atomic,
and this plugin does not claim that they are.** What it guarantees instead:

1. **Write order.** Core first, Studio second (`publish.go`). If the second write
   fails, the site keeps serving a complete, valid app with the *previous*
   Studio publication — never new Studio data against an old manifest.
2. **A binding.** The Studio option records `core_rev`: a sha256 over the
   canonical (normalized) JSON encoding of the core `Live` value
   (`publication.go` `coreBinding`). It lives **only** in the Studio option, so
   the core state stays byte-identical to rc.2
   (`internal/config/config_compat_test.go` keeps passing unchanged).
3. **Every public Studio surface is gated.** `studioHead` (JSON island),
   `promotionPlaceholder` (shortcode/block/widget), `landingHTML`
   (shortcode/block/widget) and `qrHTML` (shortcode/block/widget) all read the
   live copy through one accessor, `publishedStudio()`, which requires
   (a) a stored core publication, (b) a core value that still normalizes, and
   (c) a Studio live copy whose `core_rev` matches — or that has no binding at
   all. Anything else renders exactly as if the Studio module were off; the
   stylesheet `<link>` tags travel with that markup, so they disappear too.
4. **Compatibility rule for the missing binding.** rc.4 wrote no `core_rev`, and
   rc.4 drops an unknown field when it rewrites the option on a rollback. A
   *missing* binding is therefore accepted while a valid core publication
   exists, so rc.4 → rc.5 upgrade and rc.5 → rc.4 → rc.5 rollback keep rendering
   identically. Only a *recorded and mismatched* binding suppresses output, and
   the next publish records the correct one (self-healing).
5. **The admin reports it and repairs it idempotently.** While the stored Studio
   live copy does not belong to the stored core publication —
   `studioPublicationStale`, including "core withdrawn, Studio copy left behind"
   — the screen shows a "The Studio publication is incomplete" alert with a
   **Retry Studio publication** action (`pwa_action=retry_studio`). The retry
   never touches the core state: with a live core publication it re-publishes
   the Studio draft with the current binding and a freshly generated QR artifact;
   with no core publication it clears the leftover Studio live copy. Running it
   twice changes nothing that is published.
6. **No stale revival.** Every publish that has a Studio live copy rewrites it
   from the current draft (`studioPending`: draft ≠ live, or a binding that does
   not match), so data left behind by a failed withdrawal cannot silently
   reappear; a site that never published Studio data still causes exactly one
   write, like rc.2.

Evidence: `publication_test.go` (binding accepted/missing/mismatched, invalid
core, withdrawn core, injected failed Studio clear on unpublish, publish
rewriting a stale live copy, healing re-publish, retry completing and clearing,
retry idempotency) and `internal/studio/studio_compat_test.go` (frozen rc.4
decode of an rc.5 option, and an rc.4 rewrite round-tripping back into rc.5).

### 11.2 QR artifact regeneration (D, second half)

The artifact was already generated before any write, but it was only *stored*
when the Studio draft differed from its live copy, so a core-only publish — or a
publish whose form did not change — left a code that still encoded the old site
address. Now every publish stores the freshly generated artifact, and an
unchanged form is no longer a no-op while the stored artifact differs from what
the current settings produce (`studio.GeneratedEqual`), which is exactly the
"the site address changed" case. `TestQRRenewedOnCoreOnlyPublish` and
`TestQRRenewedOnUnchangedPublish`.

### 11.3 Manifest duplicate suppression (C)

`linkedManifest` was a substring search over the lower-cased head. It missed real
links (`rel = "manifest"`, `rel="preload manifest"`, an unexpected attribute
order) and matched text, comments and script bodies that merely contained
`rel=manifest`, so the plugin could either add a competing manifest link or
silently omit its own. `headscan.go` is a deliberately narrow HTML tokenizer:
comments, declarations, processing instructions and end tags are skipped;
`script`/`style`/`textarea`/`title` contents are treated as text; attributes are
parsed with the HTML rules for quoting, whitespace and case; and the `rel` value
is split into ASCII-space-separated tokens so `manifest` is found in any
position. A tag truncated by the end of the string is still read for the
attributes that are present (conservative: a broken head can make the plugin
emit one more link, never lose the existing one). Table-driven tests in
`headscan_test.go` cover every case.

`golang.org/x/net/html` is **not** a dependency (`go.mod` has `wpgo` only) and was
not added: the wasm package budget and the vendoring rules are deliberate.

**Limitation (also in `docs/security.md`).** The scan only sees markup that is
already in the head when this plugin's `wp_head` filter runs at priority 10. A
later hook (priority > 10) can add its own manifest link that this scan cannot
see; the plugin then emits its own link as well. Nothing is hidden: the admin
"live website check" reports duplicate/competing manifest links from the public
HTML.

### 11.4 QR landing destination verification (D, first half)

The server cannot answer "does the landing page exist, is it published, does it
contain the landing component": that needs a page lookup, and the plugin
deliberately holds no `posts:read` (`GetPost`/`QueryPosts` in
`../pursae/sdk/go/wpgo/api_ext.go:229,245` require it; §5 lists it as
not-requested). So:

* **Server.** `qrTargetURL` keeps its rule: with Landing disabled, invalid, or a
  path that is not a valid same-site path, the code encodes the site home and the
  admin says so. The server never encodes a landing URL it cannot justify
  (unchanged; pinned by `qr_test.go`).
* **Admin, in the authenticated browser.** The Publish tab's live check
  (`assets/js/admin-live-check.js`) now also verifies the address the QR code
  encodes (`liveCheck.landing`, rendered by `admin_ui.go`): one anonymous
  same-origin GET that **follows redirects**, then three separate answers —
  status (404 = missing/draft/deleted), final address after redirects must equal
  the expected address, and the page must contain the landing component marker
  (`data-pwa-landing-template`). Each failure names the exact state and says that
  publishing the QR code stays blocked; a failed verification disables the
  Publish tab's publish control until a later run passes.
  `tests/live-check.test.mjs` covers pass, 404, redirect, missing component,
  fetch failure, foreign origin and the unblock-on-pass path.
* **QR tab.** When the draft targets the landing page, the tab states the exact
  address that will be encoded, that the page can only be verified in the
  browser, and links to the live check. It never claims the page exists.
* **Honest limitation.** The block is a UI guard in the administrator's browser,
  not server enforcement — the server cannot verify the page, so a crafted POST
  can still publish a landing QR target. That is stated in `docs/security.md`.
