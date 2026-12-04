# rc.3 public footprint and performance

Raw measurements for Phase 8a, taken on disposable `tests/release/fixture.sh`
instances exactly like the Phase 0 baseline (`docs/studio/baseline/`): Pursae
0.6.6 (`869ab73`), PostgreSQL 17, stock theme, loopback HTTP, `csp_mode=enforce`,
Chromium 158 via the unmodified `docs/studio/baseline/` scripts
(`measure.py`, `http_timing.py`, `probe-cls.py`). Configuration published by
`tests/live.py`. Every file below is the script's own output; nothing is
hand-typed except the summary tables in this README.

| Variant | Package | Configuration |
| --- | --- | --- |
| **rc.2** | signed `release/rc.2/pursae-web-app-0.1.0-rc.2.zip` | `tests/live.py` (all Studio modules do not exist) |
| **all off** | final working-tree build, signed with the disposable test key (verification build, `0.1.0-rc.3`) | `tests/live.py` |
| **all on** | the same final build | `tests/live.py`, then design + promotion + landing + QR enabled from one generated, QR-verified Studio state; `/` carries the install, landing, QR and inline-banner shortcodes, `/app/` carries the landing and QR |

Files:

| File | Content |
| --- | --- |
| `measure-<variant>.json` / `.txt` | 12 cold-context browser runs per page: Navigation Timing, per-resource transfer/encoded/decoded bytes, CDP script/task time, CLS observer, request lists, console |
| `http-timing-<variant>-warm.txt` | HTTP TTFB/body bytes through the page cache (21 samples per path) |
| `http-timing-<variant>-cold.txt` | the same after `pursae cache flush`; the first request is the only miss (see note) |
| `probe-cls-<variant>.json` / `.txt` | CLS with `install.js` served vs. aborted (attribution) |
| `assets-<variant>.json` | exact served bytes of the plugin assets, raw and `gzip -9` |

## Summary — public page `/` (median of 12 cold-context runs)

| Metric | rc.2 | rc.3 all off | rc.3 all on |
| --- | --- | --- | --- |
| `install.js` raw / gzip served | 4,457 B / **1,808 B** | 10,541 B / **3,631 B** | 10,541 B / 3,631 B |
| `install.css` raw / gzip served | 985 B / 985 B (not compressed) | 985 B / 985 B (not compressed) | 985 B / 985 B |
| Other plugin assets | — | — | `landing.css` 12,788 / 3,576; `qr.css` 287 / 287; `studio-public.js` 13,022 / 4,125; `renderer.js` 24,785 / 6,983; `studio.css` 24,719 / 6,032; `promotion.js` 24,408 / 7,592 |
| Plugin public bytes, raw / gzip served | 5,442 / 2,793 | 11,526 / 4,616 | 111,535 / 33,211 |
| Requests total / plugin | 6 / 2 | 6 / 2 | 15 / 8 |
| TTFB (browser) | 1.2 ms | 1.4 ms | 1.4 ms |
| DCL | 16.2 ms | 20.45 ms | 21.7 ms |
| Load | 16.45 ms | 20.85 ms | 44.85 ms |
| Main-thread script time | 1.6 ms | 2.5 ms | 8.5 ms |
| Main-thread task time | 18.25 ms | 23.5 ms | 45.55 ms |
| CLS median / max | 0.005 / 0.005 | 0.005 / 0.005 | 0.088 / 0.1852 |

Page-cache-hit TTFB (`http_timing.py`, warm): sub-millisecond in every variant
(rc.2 0.064 ms; all off 0.177 ms; all on 0.159 ms in these runs — run-to-run host
noise dominates at this scale). The manifest route stays ~3–5 ms (no-store,
validated by the plugin) in all three variants and is unchanged by rc.3.

**Footprint result.** The always-loaded public controller grew from 4,457 B raw
/ 1,808 B gzip (rc.2) to 10,541 B raw / **3,631 B gzip** — **+1,823 B gzip**, under
the +2 KiB (2,048 B) target. `install.css` is back to rc.2's exact 985 B: the QR
rules moved to `qr.css` (287 B) and are requested only on a page that actually
renders `.pwa-qr`. The rc.2 wording table and help dialog moved to
`install-help.js` (3,826 B raw), requested only when a visitor opens the manual
help. The Studio interface itself (`studio-public.js` → `renderer.js`,
`promotion.js`, `studio.css`, `landing.css`, `qr.css`) is requested only when a
published Studio module renders on that page. Per-file raw/gzip (local `gzip -9`)
is in `assets-rc3-alloff.json` and `assets-rc3-allon.json`.

## Summary — `/plain-page/` (no shortcode, no landing/QR markup)

| Metric | rc.2 | rc.3 all off | rc.3 all on |
| --- | --- | --- | --- |
| Requests total / plugin | 7 / 2 | 7 / 2 | 11 / 6 |
| TTFB (browser) | 1.1 ms | 1.5 ms | 1.5 ms |
| DCL / load | 15.5 / 19.65 ms | 18.45 / 25.85 ms | 19.8 / 34.9 ms |
| Script / task time | 1.55 / 20.6 ms | 2.45 / 26.7 ms | 7.35 / 33.95 ms |
| CLS median / max | 0 / 0 | 0 / 0 | 0 / 0 |

An all-off page still loads exactly `install.js` + `install.css` (same two
requests as rc.2). With modules on, a page without landing/QR markup adds the
Studio island consumer (`studio-public.js`, `renderer.js`, `studio.css`) and the
published promotion (`promotion.js`) — six plugin requests — but no landing or
QR stylesheet.

## Admin assets (loaded on every admin screen)

The plugin enqueues the same five admin assets in every variant; the Studio
sections load their own scripts/styles only when opened.

| Asset | rc.2 raw / gzip9 | rc.3 raw / gzip9 |
| --- | --- | --- |
| `assets/css/admin.css` | 14,485 / 3,196 | 25,358 / 5,658 |
| `assets/js/media-url.js` | 5,736 / 2,211 | 5,736 / 2,211 |
| `assets/js/admin.js` | 25,428 / 7,941 | 29,132 / 9,010 |
| `assets/js/admin-experience.js` | 9,713 / 3,626 | 13,958 / 5,297 |
| `assets/js/admin-live-check.js` | 52,673 / 15,318 | 53,671 / 15,688 |
| **total** | **108,035 / 32,292** | **127,855 / 37,864** |

rc.2's baseline table reported the same raw total (108,035 B) and 33,136 B gzip
from the server's encoder; the 32,292 B here is local `gzip -9` of the same
served bytes, applied identically to both variants. This is admin-only growth
(the eleven Studio sections), not public-page growth.

## Screenshot export and large-image refusal

Measured in the Phase 3 harness (`tests/studio-screenshot-browser.mjs`, unsigned
working-tree dry run of the rc.3 evidence wrapper):

| Operation | Result |
| --- | --- |
| 1080x1920 PNG export (click → exported Blob state) | **66 ms** |
| 720x1280 PNG export (14 samples) | 51–120 ms, typical 57–68 ms |
| 1280x720 PNG export (4 samples) | 58–87 ms |
| 1080x2160 / 1920x1080 PNG export | 55 ms / 55 ms |
| PNG header claiming 8000x6000 (48 MP) refused before decode | **5 ms** from selecting the file to the visible status (includes the harness's own `setInputFiles` round trip) |

## CLS attribution (fixed in Phase 8b, kept as the historical finding)

The all-on `/` page had a real cold-cache layout shift when this was first
measured. To attribute it, 10 cold-context runs were made per blocked resource
on the same fixture:

| Blocked request | CLS median | CLS max |
| --- | --- | --- |
| nothing | 0.1759 | 0.1852 |
| `install.js` (also stops every lazy asset) | 0 | 0 |
| `landing.css` | 0 | 0.013 |
| `studio-public.js` | 0 | 0.1852 |
| `promotion.js` | 0 | 0.1852 |

The shift was the **lazily inserted `landing.css`**: the server-rendered landing
markup painted with no styles, then `install.js` noticed `.pwa-landing` and
inserted the stylesheet, which re-laid out the landing block. Blocking
`landing.css` removed the shift; blocking the install UI did not. On `/app/`
(landing and QR only) it was intermittent: median 0, max 0.2405, and again 0/0
when `landing.css` was blocked.

Why the Phase 4 harness reported `CLS 0.0000`: it measures after
`waitUntil: 'networkidle'` in a reused browser context, where `landing.css` is
already cached and applied before first paint. A cold first visit was the case
above. Phase 8b fixes it (below) and the Phase 4 harness keeps reporting 0.

## Phase 8b: the Studio stylesheet travels with the markup (F2)

The landing shortcode/block/widget now emits its own stylesheet **immediately
before the markup it styles**:

```html
<link rel="stylesheet" href="/wp-content/plugins/pursae-web-app/assets/css/landing.css?ver=0.1.0-rc.3" data-pwa-landing-css>
<section class="pwa-landing pwa-landing--minimal">…
```

* The URL is built exactly as Pursae serves the package asset
  (`/wp-content/plugins/<slug>/assets/<file>?ver=<plugin version>`; the version
  comes from the packaged `plugin.json`, embedded at build time). The fixture's
  own `<link>` for `install.css` carries the same `?ver=`.
* The tag is emitted **at most once per page**: the guard is reset by the
  `wp_head` filter, which the host runs once per front-end page before any
  content. Two landing placements (or a landing plus the QR shortcode) still
  produce one link each.
* `install.js` keeps its lazy insertion as a **no-duplicate fallback**: it looks
  for the same `data-pwa-landing-css` marker and returns early when the server
  already emitted the tag (a builder/editor render without `wp_head`).
* The landing page's own QR slot is styled by `landing.css`
  (`.pwa-landing__qr`); `qr.css` belongs to the `[pursae_web_app_qr]` shortcode
  and is emitted just before that figure. A page without either markup requests
  neither sheet (all-off output stays rc.2's two assets).

### Measured after the fix (cold context, `docs/studio/baseline/probe-cls.py`, N=12)

| Page / variant | Before (lazy `landing.css`) | After (server-emitted) | File |
| --- | --- | --- | --- |
| `/` all-on (install + landing + QR + inline banner shortcodes) | 0.1759 / **0.1852** | 0.01596 / **0.01596** | `probe-cls-rc3-allon.json` |
| `/app/` (created landing page: landing + QR slot) | 0 / 0.2405 | **0 / 0** | `probe-cls-rc3-allon-app.json` |
| `/` all-on **without** the install shortcode (landing + QR + banner only) | n/a | **0 / 0** | `probe-cls-rc3-allon-no-install.json` |

`install.js` aborted: 0 / 0 in every variant, as before.

**Target verdict, stated precisely.** The landing/QR stylesheet shift is gone:
the landing page (`/app/`) and every page whose Studio output is not preceded by
the rc.2 install shortcode measure **0 / 0**. The all-on `/` keeps a
`0.01596` maximum, and the three rows above attribute it exactly: removing the
install shortcode from the same page drops it to 0, so what remains is **rc.2's
own install button being unhidden by `install.js` after first paint** (a 45 px
change above the landing block, which the theme's flexible layout turns into a
45 px shrink of the block), not a Studio stylesheet. That behaviour is frozen:
`button()`'s exact bytes are pinned by the rc.2 golden fixture and
`install.css` is pinned at rc.2's 985 B, so the missing `< 0.01` target on this
one page cannot be reached without changing rc.2's contract. The page measured
here is the fixture's own layout; a real site without the install shortcode
above the landing section sees 0.


## Notes on what these numbers do and do not show

* **All-off is unchanged.** `/` with every module off requests exactly the same
  two assets as rc.2, with the same CLS (0.005) and no manifest/island change;
  the only public difference is the 1,823 B gzip of controller code.
* **All-off `/` CLS.** The 0.005 shift is the plugin's own install button
  becoming visible: `probe-cls.py` reports 0 in all 12 runs when `install.js` is
  aborted. This is the rc.2 behaviour.
* **Cold TTFB.** `http_timing.py` flushes the cache once before the run, so only
  the first sample is a miss and the median describes hits (`states` in the raw
  file name both). The Phase 0 baseline's cold number used a different
  procedure; the warm number is the comparable one here.
* **All-on state.** The all-on fixture was produced by generating the Studio
  state with the shipped Go generator (`generateQR` + `studio.Encode`) and
  writing it with `pursae option update wasm:pursae-web-app:plugin_pursae_web_app_studio`.
  That is a public-rendering measurement, not an admin-save test; the save and
  publish paths are covered by the Go tests and the Phase 2–7 browser harnesses.
* **Evidence counts (signed candidate).** `docs/release/rc3/test-results.json`
  records the signed rc.3 run: **874 countable checks passed / 0 failed** and 8
  exit-code-only runs ok / 0 failed. Studio phase 2–7: 47/39/18/10/40/17; rc.2:
  live-standard 19, live-stale 5, live-withdraw 5, live-subscriber 2,
  admin-browser 17, axe 7 pages, browser 8; Phase 8b scenarios A–H:
  17/19/5/5/6/3/6/9, Studio stress 10, upgrade/rollback 17. Counts are parsed
  from the sidecars and logs by `scripts/report_tests.py`, never typed by hand.
