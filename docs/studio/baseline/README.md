# Phase 0 baseline (RC.2 public frontend)

All numbers below were measured on a disposable fixture: signed RC.2 package
(`pursae-web-app-0.1.0-rc.2.zip`, sha256 `b8529643…947b`, wasm sha256 `32334593…61cf`),
Pursae 0.6.6 (`869ab73`), PostgreSQL 17 + PHP-free stock theme (twentytwentyfive),
`csp_mode=enforce`, loopback HTTP, Chromium 158.0.8127.88 via Playwright.
The fixture was created by `tests/release/fixture.sh`; `tests/live.py` published the
configuration (icons 192/512, one 720x1280 and one 1280x720 screenshot, categories,
one shortcut). Fixture credentials are not recorded here.

The installed package's `plugin.wasm` is byte-identical to the tree's `plugin.wasm`
(sha256 `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf`), and the fixture
reports `version 0.1.0-rc.2`, `status active`, `signer 07c60443…` with all nine permissions.

Files in this directory are the raw output; `ARCHITECTURE.md` summarises them.

| File | What it is |
| --- | --- |
| `measure.py`, `browser-rc2.json` | 12 cold-cache browser runs per page: Navigation Timing, per-resource transfer sizes, CDP `Performance` script/task time, CLS observer, plugin request list, console |
| `http_timing.py`, `http-timing-rc2.txt` | HTTP-level TTFB/total/bytes through the page cache (21 samples) plus uncached renders (15 samples each) |
| `tests-release-performance-rc2.txt` | unmodified `tests/release/performance.py` output (40 samples after 6 warmups) |
| `probe-cls.py`, `probe-cls.json` | CLS on `/` with `install.js` served vs. aborted (attribution of the only observed shift) |
| `probe-admin-rest.py`, `probe-admin-rest.json` | canvas PNG -> core REST `/wp-json/wp/v2/media` from the plugin admin page (cookie + `X-WP-Nonce`) |
| `probe-admin-page-lookup.json` | `GET /wp-json/wp/v2/pages` from the plugin admin page (landing-page picker/validation) |
| `probe-admin-page-create.json` | `POST /wp-json/wp/v2/pages` from the plugin admin page (201 with the nonce, 401 without) |
| `probe-canvas-csp.py`, `probe-canvas-csp.json` | canvas `toBlob`, `blob:` images, `data:` SVG images, SVG->PNG, `createImageBitmap`, inline `<style>` in admin and on the public page under the enforced CSP |
| `probe-csp-script.py`, `probe-csp-script.json` | how a script tag can be delivered under the enforced CSP (nonce vs. `strict-dynamic` vs. static plugin markup) |
| `config-compat-probe.txt` | `internal/config.Decode` behaviour against a config carrying future sections (run outside the repo) |
| `page-published.html`, `page-unpublished.html` | the served HTML of `/` before and after publishing (CSP nonces redacted) |
| `qr-poc.txt` | QR encoder candidate (rsc.io/qr v0.2.0, BSD-3) encoding an SVG in Go, decoded independently by `zbarimg` |

## Public page with the install shortcode (`/`)

| Metric | Value |
| --- | --- |
| HTML (gzip) | 7,633 B (2,173 B) |
| TTFB, page cache hit | 0.06 ms median, 0.092 ms p95 (`performance.py`, n=40) |
| TTFB, cache bypass (fresh render) | 5.26 ms median (n=15) |
| Navigator TTFB / DCL / load (browser, n=12) | 1.05 ms / 13.1 ms / 14.05 ms (load p95 15.9 ms) |
| Main-thread script time (`ScriptDuration`) | 1.45 ms |
| Total main-thread task time | 18.45 ms |
| CLS | 0.0025 median, 0.005 max; **caused by the plugin's button**: aborting `install.js` gives 0 in all 12 runs (`probe-cls.py`) |
| Requests (total / plugin) | 6 / 2 (+1 manifest when installability is evaluated) |

Plugin assets served on every public page (`Cache-Control: public, max-age=604800`):

| Asset | raw | gzip | requests |
| --- | --- | --- | --- |
| `assets/js/install.js` | 4,457 B | 1,808 B | 1 |
| `assets/css/install.css` | 985 B | 985 B (not compressed) | 1 |
| manifest link `…/v1/manifest` | 915 B | – | 1, only when the browser evaluates installability |

## Public page without the shortcode (`/plain-page/`)

| Metric | Value |
| --- | --- |
| HTML (gzip) | 17,026 B (4,242 B) |
| TTFB, page cache hit | 0.078 ms median (n=20) |
| TTFB, cache bypass | 3.27 ms median (n=15) |
| Navigator TTFB / DCL / load (browser, n=12) | 1.1 ms / 14.35 ms / 18.65 ms (load p95 20.7 ms) |
| Main-thread script time / task time | 1.5 ms / 21.3 ms |
| CLS | 0 (median and max) |
| Requests (total / plugin) | 7 / 2 |

RC.2 loads `install.js`, `install.css` and the manifest link on **every** public page,
with or without the shortcode (the enqueue is unconditional: `main.go:90-91`), and the
manifest link is emitted by the `wp_head` filter for every page while a publication
exists (`main.go:120-135`).

## Admin assets (every admin screen in RC.2)

`admin:scripts` makes the core print the plugin's admin assets on all admin screens
(`../pursae/internal/server/admin.go:385-387` with `../pursae/internal/server/plugins_host.go:823-857`), measured on `/wp-admin/`, `/wp-admin/edit`,
`/wp-admin/options-general` and the plugin page alike:

| Asset | raw | gzip |
| --- | --- | --- |
| `assets/css/admin.css` | 14,485 B | 3,309 B |
| `assets/js/media-url.js` | 5,736 B | 2,232 B |
| `assets/js/admin.js` | 25,428 B | 8,164 B |
| `assets/js/admin-experience.js` | 9,713 B | 3,665 B |
| `assets/js/admin-live-check.js` | 52,673 B | 15,766 B |
| **total** | **108,035 B** | **33,136 B** |

The plugin's own admin page HTML was 28,898 B in the fixture.

## Stored options after publishing (RC.2)

Measured on the fixture database with
`psql "$DATABASE_URL" -Atc "select key, octet_length(value::text) from settings where key like 'wasm:%'"`:

| Key (`settings.key`) | size |
| --- | --- |
| `wasm:pursae-web-app:plugin_pursae_web_app_state` (draft + published config) | 2,457 B |

A maximally large valid state (all text at its limit, 3 icons, 5 mobile + 8 desktop
screenshots, 4 shortcuts, same value drafted and published) serialises to 10,335 B
(`config-compat-probe.txt`). The plugin's own reader refuses anything over 96,000 B
(`internal/config/config.go:350`); the core caps one plugin option at 1 MiB
(`../pursae/internal/server/plugins.go:504`) and the whole plugin namespace at 64 MiB /
10,000 keys (`../pursae/internal/server/plugins.go:650-651`).
