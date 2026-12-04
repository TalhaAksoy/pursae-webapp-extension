# Web App Studio — Phase 6 (Smart Install Banner, spec module 5)

Status: implemented on `feat/web-app-studio`; not signed, not released.
**Phase 7 update:** the top/bottom/sheet/inline surfaces below were compacted into
one row and the three dismissal buttons were replaced by a configured `×`
(`promotion.dismiss_action`: page | session | cooldown, default cooldown) plus a
small persistent "Don't show again" link; see `docs/studio/phase7.md` §3. The
floating placement keeps the three-choice menu. The browser harness was adapted
and passes 40 checks. Binding
decisions from `ARCHITECTURE.md` §10 are unchanged: no new permission, no new
page request on an all-off site, no plugin-controlled page cache purge, and the
public output with every module off stays byte-identical to rc.2.

The promotion is **off by default**. It is a small, dismissible invitation that
uses the Phase 2 install interface for its details; it never opens the browser's
install prompt by itself. `prompt()` runs only from a click on the promotion's
install button (or the Phase 2 interface's install button).

## Placements and interaction

All five placements are rendered by the shared `assets/js/renderer.js`
(`PursaeRenderer.renderPromotion`) and styled by `assets/css/studio.css`; there
is no second UI system and no separate `banner.css`.

| `promotion.placement` | Surface | Open action | Direct install |
| --- | --- | --- | --- |
| `top` | overlay line at the top, below `#wpadminbar` when present | `openInstallUI(opens_template)` | controller `prompt()` when `available`, else manual steps in the same surface |
| `bottom` | overlay line at the bottom, above the safe-area inset and `--pwa-banner-offset` | same | same |
| `floating` | compact pill in the bottom-end corner + a `×` that reveals the three dismissal choices | clicking the pill opens the designed interface | — (the opened interface owns install) |
| `inline` | card inside a server-rendered `[pursae_web_app_banner]` / editor block / builder widget slot, nowhere else | same as bottom | same |
| `sheet` | larger bottom sheet on phones; **wide screens deliberately use the bottom banner** so a sheet is never stretched across a desktop | same | same |

The surface always carries the Phase 2 "Install via your browser" label, so it
cannot be mistaken for browser chrome. Opening the designed interface first
removes the promotion surface; two interfaces are never open at once. With
`design.enabled` off the Phase 2 details still work (the island contains the
default design), and the promotion loads `renderer.js` lazily through
`PursaeStudio.ensureRenderer`.

## Display rules (all must pass)

| Rule | Stored field | Behaviour |
| --- | --- | --- |
| enabled | `enabled` | default `false`; an off promotion emits no island, no markup and no asset |
| delay | `delay_s` (0–600) | re-checked after the page has been open that long |
| page views | `min_pageviews` (0–50) | one page load = one view, counted once per load |
| visits | `min_visits` (0–50) | one visit = one new browser session (`sessionStorage` marker) |
| devices | `devices` `all|mobile|desktop` | `matchMedia` width/pointer only, never user-agent fingerprinting: mobile = `(max-width: 767px)` or `(pointer: coarse)` and `(max-width: 1023px)` |
| native capability | `only_native` (default `true`) | when on, requires controller state `available`; when off, manual-guidance browsers also see it and the install button reveals the shared manual steps |
| include paths | `include_paths` (≤16, ≤128 chars) | empty = every page; otherwise at least one prefix match |
| exclude paths | `exclude_paths` (≤16) | any prefix match suppresses |
| hard exclusions | — | `/wp-admin`, `/wp-login*`, `/login`, `/wp-json`, `/checkout`, `/cart`, `/account`, `/my-account`, `/lost-password`, `/reset-password`, `/register`, relative to the site base path |
| max impressions | `max_impressions` (0–20, 0 = unlimited) | counted when a surface is shown |
| cooldown | `cooldown_days` (0–365) | `dismissedUntil` blocks the surface after a dismissal |
| copy | `message` (≤140 chars, optional) | plain text; empty uses the honest localized default "Install this site as an app for quick access." / "Hızlı erişim için bu siteyi uygulama olarak yükleyin." |

Path lists are stored as site-absolute paths (validated by `config.Internal`,
existing Phase 1 rule) and matched in the browser after removing the site base
path, so a subdirectory install behaves like a root install. Matching stops at a
path segment: `/news` matches `/news/` and `/news/item/`, not `/newsletter/`.

Dismissal semantics (Phase 6 surfaces as shipped then; Phase 7 replaced the three
buttons on top/bottom/sheet/inline with the configured `×`, see above):

* **Not now** — hidden for the rest of this page view; starts `cooldown_days`.
* **Later** — hidden for the rest of this browser session (`sessionStorage`);
  also starts `cooldown_days`.
* **Don't show again** — `never: true` in local storage; never shown again on
  this browser.

In the Phase 7 compact row the two choices are observably different per
`dismiss_action`: `page` stores nothing, `session` writes the session marker,
`cooldown` writes `dismissedUntil`, and the persistent link writes `never`.

## Storage and fallback

One local-storage key, `pwa-studio-promo-v1`:

```json
{ "views": 0, "visits": 0, "impressions": 0, "dismissedUntil": 0,
  "never": false, "lastSession": 0, "installed": false }
```

Every access is inside `try/catch`; there are no cookies, no fingerprinting, no
network requests and no analytics. A value with a wrong type, bad JSON, or an
unreadable storage API puts the module into a conservative fallback: at most one
surface per page view, only after the configured delay, and never more than once
per session in memory. A corrupted value is removed safely and the next page view
starts with a clean value. `appinstalled` writes `installed: true`, which
suppresses the promotion permanently on that browser.

## Suppression (always)

Enabled rules are still suppressed by: installed/standalone display mode,
`appinstalled` or controller state `installed-event`, a modal (`dialog[open]`,
`[aria-modal="true"]`) or `document.fullscreenElement` (deferred, not rejected:
re-evaluated when the dialog closes / fullscreen ends and by a slow 4 s safety-net
retry for as long as the state lasts), the visitor typing in `input`/`textarea`/
`select`/`contenteditable` (deferred the same way, re-evaluated on `focusout`),
an existing promotion surface, and an open designed install dialog. One evaluation
timer is ever pending, so the deferral cannot become a timer storm. The surface
never takes focus; only an explicitly opened dialog focuses its primary action.

## Layout safety

* `env(safe-area-inset-*)` is respected by every fixed placement.
* Bottom placements add `--pwa-banner-offset`, a theme-provided number of pixels
  (0–200, example `:root { --pwa-banner-offset: 72px; }`) so a sticky footer is
  not covered. `promotion.js` reads it, clamps it to 0–200 and applies it as
  `--pwa-promo-offset`.
* The top banner starts below `#wpadminbar` when it is present.
* The inline placeholder is emitted by the server only while the published
  promotion is enabled and uses the inline placement, with `min-height: 9rem` so
  it cannot cause layout shift; the slot is collapsed after dismissal.
* Reduced motion removes the 180 ms opacity/translate entrance; all layout is
  rem-based so 200% text wraps without clipping (asserted in the harness).

## Admin

New tab **Install promotion** (index 10; the rc.2 tabs 0–5 and Phase 2–5 tabs
6–9 keep their numbers; Phase 7 groups it under **Promote** without changing the
step number or any deep link). It offers: enable toggle with a plain-language
explanation, placement picker with CSS-drawn thumbnails, which designed template
the invitation opens, the optional message, delay/page-view/visit/device/native
capability/cooldown/impression fields, include/exclude path editors and a preview
of **every** placement rendered by the public renderer from the draft data. The
tab saves the Studio draft only (`pwa_action=save`, `pwa_studio_revision` guard);
the Publish tab publishes the core state and the Studio live copy in one ordered
action. The new admin script (`admin-promotion.js`, 1.7 KiB gzip) is inserted by
`admin.js` only on the plugin page for that tab, reusing `studio.css` and
`renderer.js`; rc.2's five global admin assets are unchanged.

## Asset budget

Measured on the working tree (`gzip -9`):

| Asset | raw | gzip | when |
| --- | --- | --- | --- |
| `assets/js/install.js` | 11,866 B | 4,143 B | every public page; **byte-identical to before Phase 6 (+0 B)** |
| `assets/js/studio-public.js` | 13,022 B | 4,031 B | only for a parsed island (phase 2 behaviour, +16 lines for the promotion loader) |
| `assets/js/promotion.js` | 23,462 B | 7,104 B | only when the published promotion is enabled |
| `assets/js/renderer.js` | 24,163 B | 6,641 B | lazily, only when a surface opens |
| `assets/css/studio.css` | 22,452 B | 5,185 B | lazily with `studio-public.js` |
| `assets/js/admin-promotion.js` | 4,246 B | 1,685 B | admin, promotion tab only |

An all-off site loads exactly rc.2's `install.js` + `install.css`; the browser
harness asserts that no `promotion.js`, `studio-public.js` or `renderer.js`
request occurs before the promotion is published.

## Tests

* Go (`internal/studio/promotion_test.go`, `promotion_test.go`,
  `admin_promotion_test.go`): every range/enum, path sanitising (not internal,
  scheme, length, 16-entry cap), plain-text copy including a `<script>` payload,
  normalization of copy/paths, disabled modules never validated, island contains
  the promotion only from `live.promotion`, draft isolation (also when another
  module forces the island), JSON escaping of the copy (`</script>` cannot
  escape the data element), inline placeholder only for the published inline
  placement, draft/off produces no placeholder and no head change, draft save
  writes only the Studio option (core bytes unchanged), publish makes it live,
  invalid save writes nothing, stale Studio revision writes nothing, XSS copy is
  escaped in the admin form. Existing golden tests still pin the rc.2 bytes.
* Node (`tests/promotion.test.mjs`, `tests/studio-renderer.test.mjs`): the pure
  engine — delay and `waitMs`, views, visits, devices, native capability,
  include/exclude/base path, segment-boundary prefix matching, hard exclusions
  (`/wp-login.php` yes, `/loginx` no), max impressions (0 = unlimited), cooldown
  math, never, installed, standalone, page/session dismissal, modal/fullscreen/
  typing deferral, inline slot requirement, storage unavailable/corrupted
  fallback; storage round trip/reset; no network/cookie/fingerprint/focus calls
  in either source; every placement's renderer output (plain-text message, open
  and install controls, three dismissal kinds, hidden manual block, floating
  menu), and the dark/invalid-value handling. `tests/studio-promotion-dom.test.mjs`
  loads the shipped module against a fake DOM for the two rc.3 audit findings:
  Details keeps the banner and reveals the manual steps when `openInstallUI`
  resolves `null`, and a dialog open for 8 s no longer cancels the deferred
  banner (one pending timer, re-evaluated on the dialog's `close`).
* Browser (`tests/studio-banner-browser.mjs`, 40 checks after the Phase 7
  compaction, disposable fixture,
  `csp_mode=enforce`): default off with no extra request; each placement at 390
  and 1280 with axe (0 serious/critical) and screenshots; light/dark for the
  bottom banner and sheet; a Turkish capture; delay; page-view counting across
  navigations; include/exclude; `/checkout` and `/wp-login` hard exclusions;
  Not now, Later, cooldown and never across reloads/sessions; max impressions;
  storage blocked (at most one banner, no errors); corrupted storage reset;
  standalone; synthetic `appinstalled`; open-modal deferral; typing deferral;
  focus not stolen; promotion + designed dialog never coexist; synthetic
  `beforeinstallprompt` → `prompt()` 0 on load and exactly 1 on click; reduced
  motion; 200% text; `--pwa-banner-offset`; no banner-originated network request
  or cookie; no console/page errors. Every screenshot was inspected.

Evidence: `docs/studio/evidence/phase6/` (`studio-banner-browser.log` +
`.result.json`, `live-prerequisite.log`, `screens/`). Reproduce with:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe.min.js \
bash tests/studio/run-phase6.sh
```

The script builds `plugin.wasm` from the working tree, packs it **unsigned**
(`pursae plugin pack` without `-key`), starts `tests/release/fixture.sh` with
`PURSAE_DEV_UNSIGNED=1` (host switches `plugin_allow_unsigned` +
`PURSAE_ALLOW_UNSIGNED_PLUGINS` for that disposable instance only), publishes
with `tests/live.py`, creates four throw-away pages for the path tests, flushes
the cache and records the browser run. Nothing is signed, `dist/`/`release/` and
the signing key are never touched.

## Deviations and limitations

* The public file is named `assets/js/promotion.js` (it owns more than a banner)
  and its styles live in `assets/css/studio.css`; ARCHITECTURE §7.5 named
  `banner.js`/`banner.css`. Reusing the Phase 2 components was an explicit
  requirement, and a separate stylesheet would have duplicated the interface.
* `sheet` falls back to the bottom banner from 768px up (documented in the tab).
* Standalone is verified with the same documented `matchMedia` override that
  Phase 2 uses; `Emulation.setEmulatedMedia` cannot set `display-mode` in this
  Chromium and a real `--app` window is additionally exercised by the Phase 4
  harness. The rule itself only reads the controller's `standalone()`.
* The plugin still cannot purge the page cache; the harness purges through the
  administrator's own session (core REST), per §10.1.
* Physical devices and iOS Safari behaviour remain out of scope, as in rc.2.
* Version stays `0.1.0-rc.2`; the candidate bump to `0.1.0-rc.3` (§10.9) belongs
  to the release step, not to this feature change.
