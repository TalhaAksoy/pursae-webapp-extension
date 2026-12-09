# rc.3 public footprint and performance

Raw measurements for Phase 8a, taken on disposable `tests/release/fixture.sh`
instances exactly like the Phase 0 baseline (`docs/studio/baseline/`): Pursae
0.6.6 (`869ab73`), PostgreSQL 17, stock theme, loopback HTTP, `csp_mode=enforce`,
Chromium 158 via the unmodified `docs/studio/baseline/` scripts
(`measure.py`, `http_timing.py`, `probe-cls.py`). Configuration published by
`tests/live.py`. Every file below is the script's own output; nothing is
hand-typed except the summary tables in this README.

> **rc.5 re-measurement (phase 7, `tests/release/footprint.sh`).** Re-run with
> the same Phase 0 scripts (`measure.py`, `http_timing.py`; 12 cold-context runs
> per page) and the same served-bytes method (`Accept-Encoding: gzip`) on three
> disposable fixtures: the frozen signed **rc.2** package and the **rc.5**
> working-tree build (unsigned dev package; `plugin.json` still says
> `0.1.0-rc.4` by policy, so the asset `?ver=` is `0.1.0-rc.4`), all off
> (`tests/live.py`) and all on (scenario A through the admin UI, then `/`
> updated to carry the install, landing, QR and banner shortcodes — the same
> all-on shape as rc.3/rc.4). Files: `measure-rc2-refresh-rc5.{json,txt}`,
> `measure-rc5-alloff.{json,txt}`, `measure-rc5-allon.{json,txt}`,
> `http-timing-rc2-{warm,cold}-refresh-rc5.txt`,
> `http-timing-rc5-all{off,on}-{warm,cold}.txt`,
> `assets-rc2-refresh-rc5.json`, `assets-rc5-alloff.json`, `assets-rc5-allon.json`.
> The rc.2 column was re-measured in the same session with the same scripts; its
> files carry the `-refresh-rc5` suffix, so the earlier Phase 0 / rc.3 / rc.4
> measurement files in this directory are untouched.
> Every number below is read from those files; `tests/release/footprint.sh` can
> regenerate them for the signed rc.5 package with
> `PACKAGE=dist/pursae-web-app-<version>.zip LABEL=rc5 REF_LABEL=rc2-refresh-rc5
> OUTDIR=docs/studio/perf` (see the script header for the full environment).
>
> | Metric (public `/`, median of 12 cold-context runs) | rc.2 | rc.5 all off | rc.5 all on |
> | --- | --- | --- | --- |
> | `install.js` raw / gzip served | 4,457 / **1,808** | 15,585 / **5,192** | 15,585 / 5,192 |
> | `install.css` served | 985 (identity) | 985 (identity) | 985 (identity) |
> | `install-help.js` raw / gzip9 / served (lazy: only when manual help opens) | — | 8,012 / 2,795 / 2,813 | 8,012 / 2,795 / 2,813 |
> | Other plugin assets served (gzip) | — | — | `landing.css` 3,559; `qr.css` 287 (identity); `studio-public.js` 4,125; `renderer.js` 7,260; `studio.css` 6,372; `promotion.js` 5,952; `promotion-rules.js` 4,581 |
> | Plugin bytes on the page, gzip served | 2,793 | **6,177** | **38,313** |
> | Requests total / plugin | 6 / 2 | 6 / 2 | 16 / 9 |
> | TTFB (browser) | 1.2 ms | 1.2 ms | 1.3 ms |
> | DCL / load | 14.1 / 16.4 ms | 14.7 / 16.55 ms | 26.95 / 41.95 ms |
> | Main-thread script / task time | 1.75 / 20.7 ms | 1.8 / 21.2 ms | 7.6 / 43.75 ms |
> | CLS median / max | 0 / 0.005 | 0 / 0.005 | 0.0142 / 0.0142 |
> | Page-cache hit TTFB (`http_timing.py`, warm) | 0.071 ms | 0.195 ms | 0.222 ms |
>
> | Metric (public `/plain-page/`) | rc.2 | rc.5 all off | rc.5 all on |
> | --- | --- | --- | --- |
> | Requests total / plugin | 7 / 2 | 7 / 2 | 12 / 7 |
> | DCL / load | 13.95 / 17.3 ms | 15.9 / 19.6 ms | 16.05 / 34.95 ms |
> | Script / task time | 1.25 / 18.35 ms | 1.9 / 20.95 ms | 7.1 / 30.45 ms |
> | CLS median / max | 0 / 0 | 0 / 0 | 0 / 0 |
>
> **rc.5 footprint result.** An all-off page still requests exactly
> `install.js` + `install.css` and pays the same **6,177 B gzip** as rc.4: the
> always-loaded public controller is byte-identical to rc.4 (15,585 B raw /
> 5,192 B served gzip). The one asset that changed in the RC.5 work is
> `install-help.js` (rc.4: 3,989 B raw / 1,755 B gzip9 → rc.5: 8,012 B raw /
> 2,795 B gzip9 / **2,813 B served**), the capability-first platform table for
> the manual install help; it is requested **only** when a visitor opens that
> help, so it is not on either page's request list and no page pays for it.
> The all-on page requests **9 plugin assets / 38,313 B gzip**, +53 B against
> rc.4's 38,260 B (`studio.css` +70 B gzip, `landing.css` −17 B); the CLS is
> rc.4's 0.0142 (the residual from rc.2's install button being revealed after
> first paint) and `/plain-page/` is 0. Page-cache TTFB stays sub-millisecond in
> every variant. Admin assets grew with the five-destination shell
> (`admin.css` 64,792 B raw / 13,079 gzip9; the per-screen scripts below), but
> they load in the admin only and never on a public page: `js/admin.js` 32,735 /
> 10,015, `js/admin-shell.js` 13,831 / 4,756, `js/admin-experience.js` 12,712 /
> 4,881, `js/admin-live-check.js` 62,742 / 18,400, `js/media-url.js` 5,736 /
> 2,211, plus the lazily loaded `js/site-preview.js` 40,779 / 11,673,
> `js/studio-screenshot-designer.js` 109,437 / 27,159 and
> `js/admin-installation.js` 21,782 / 6,578 (raw / gzip9 from
> `assets-rc5-alloff.json`).

> **rc.4 re-measurement (post-tag audit fixes).** Re-run on the shipped
> `dist/pursae-web-app-0.1.0-rc.4.zip` and the frozen rc.2 package with the same
> Phase 0 scripts (`tests/release/footprint-rc4.sh` → `measure.py`,
> `http_timing.py`; assets read back over HTTP with `Accept-Encoding: gzip`).
> Variants: **rc.2** (`tests/live.py`), **rc.4 all off** (`tests/live.py`),
> **rc.4 all on** (scenario A through the admin UI, then `/` updated to carry the
> install, landing, QR and inline-banner shortcodes — the rc.3 all-on shape).
> Files: `measure-rc2-refresh.{json,txt}`, `measure-rc4-alloff.{json,txt}`,
> `measure-rc4-allon.{json,txt}`, `http-timing-rc2-refresh-{warm,cold}.txt`,
> `http-timing-rc4-alloff-{warm,cold}.txt`, `http-timing-rc4-allon-{warm,cold}.txt`,
> and `assets-rc2-refresh.json` / `assets-rc4-alloff.json` / `assets-rc4-allon.json`.
>
> | Metric (public `/`, median of 12 cold-context runs) | rc.2 | rc.4 all off | rc.4 all on |
> | --- | --- | --- | --- |
> | `install.js` raw / gzip served | 4,457 / **1,808** | 15,585 / **5,192** | 15,585 / 5,192 |
> | `install.css` served | 985 (identity) | 985 (identity) | 985 (identity) |
> | Other plugin assets served (gzip) | — | — | `landing.css` 3,576; `qr.css` 287 (identity); `studio-public.js` 4,125; `renderer.js` 7,260; `studio.css` 6,302; `promotion.js` 5,952; `promotion-rules.js` 4,581 |
> | Plugin bytes on the page, gzip served | 2,793 | **6,177** | 38,260 |
> | Requests total / plugin | 6 / 2 | 6 / 2 | 15 / 9 |
> | TTFB (browser) | 1.4 ms | 1.3 ms | 1.45 ms |
> | DCL / load | 17.5 / 18.6 ms | 18.3 / 18.95 ms | 27.25 / 44.55 ms |
> | Main-thread script / task time | 2.0 / 23.55 ms | 2.05 / 23.4 ms | 8.2 / 44.15 ms |
> | CLS median / max | 0.0025 / 0.005 | 0.005 / 0.005 | 0.0142 / 0.0142 |
>
> | Metric (public `/plain-page/`) | rc.2 | rc.4 all off | rc.4 all on |
> | --- | --- | --- | --- |
> | Requests total / plugin | 7 / 2 | 7 / 2 | 12 / 7 |
> | DCL / load | 18.0 / 27.3 ms | 17.6 / 24.9 ms | 23.8 / 38.7 ms |
> | Script / task time | 2.05 / 27.95 ms | 2.4 / 27.4 ms | 7.5 / 35.2 ms |
> | CLS median / max | 0 / 0 | 0 / 0 | 0 / 0 |
>
> **Footprint result.** An all-off page still requests exactly `install.js` +
> `install.css`. `install.js` is **5,192 B gzip served** (15,585 B raw), up from
> rc.3's 3,964 B (11,371 B) and rc.2's 1,808 B (4,457 B): **+1,228 B over rc.3**
> and **+3,384 B over rc.2**. The increase is the consumer pre-check
> (`promotionWillShow` + the shared engine call) and the non-destructive help
> fallback. The engine itself lives in `promotion-rules.js` (13,616 B raw /
> 4,581 B served gzip), requested **only** on a page whose published
> promotion is on, where `promotion.js` also shrank from 26,083 B / 8,135 B
> (rc.3) to 18,319 B / 5,952 B. An all-on page therefore has **9** plugin
> requests instead of rc.3's 8 (one added lazy script), and 38,260 B gzip of
> plugin assets instead of 34,087 B. The all-on `/` CLS is 0.0142
> (the same residual as rc.3: rc.2's install button is revealed after first paint);
> `/plain-page/` is 0. Page-cache TTFB stays sub-millisecond
> (`http-timing-rc4-alloff-warm.txt`: `/` 0.145 ms) and the manifest route
> 4.3 ms. Admin assets are byte-identical to rc.3 (no admin asset changed in
> rc.4), so the admin table below still applies.

> **rc.3 audit re-measurement.** The footprint rows of this README and of
> `docs/release/known-limitations.md` were re-measured from the final signed
> candidate after the rc.3 runtime/security audit fixes changed `install.js`,
> `promotion.js` and `screenshot-layout.js` (`assets-rc3-alloff.json` and
> `assets-rc3-allon.json` were regenerated from the shipped files with the same
> `gzip -9 -n` method). The served-gzip values in the `/` table were read back
> over HTTP from that candidate (`Accept-Encoding: gzip`, `size_download`).
> The **all-off** timing rows (TTFB, DCL, load, script/task time, CLS) were
> re-measured on the final candidate with the same baseline scripts
> (`measure-rc3-alloff.json`/`.txt`, `http-timing-rc3-alloff-{warm,cold}.txt`).
> The **all-on** timing column is still the Phase 8a browser measurement: its
> fixture needs the generated all-on Studio state, which was not regenerated for
> this fix set. The all-on *footprint* rows were re-measured from the shipped
> files and served bytes, as above.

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
| `install.js` raw / gzip served | 4,457 B / **1,808 B** | 11,371 B / **3,964 B** | 11,371 B / 3,964 B |
| `install.css` raw / gzip served | 985 B / 985 B (not compressed) | 985 B / 985 B (not compressed) | 985 B / 985 B |
| Other plugin assets | — | — | `landing.css` 12,788 / 3,576; `qr.css` 287 / 287; `studio-public.js` 13,022 / 4,125; `renderer.js` 24,785 / 6,983; `studio.css` 24,719 / 6,032; `promotion.js` 26,083 / 8,135 |
| Plugin public bytes, raw / gzip served | 5,442 / 2,793 | 12,356 / 4,949 | 114,040 / 34,087 |
| Requests total / plugin | 6 / 2 | 6 / 2 | 15 / 8 |
| TTFB (browser) | 1.2 ms | 1.1 ms | 1.4 ms |
| DCL | 16.2 ms | 15.85 ms | 21.7 ms |
| Load | 16.45 ms | 16.0 ms | 44.85 ms |
| Main-thread script time | 1.6 ms | 1.6 ms | 8.5 ms |
| Main-thread task time | 18.25 ms | 17.2 ms | 45.55 ms |
| CLS median / max | 0.005 / 0.005 | 0.005 / 0.005 | 0.088 / 0.1852 (Phase 8a, before the stylesheet fix; after the fix 0.016 / 0.016 — see "CLS after the fix" below and `probe-cls-rc3-allon.json`) |

Page-cache-hit TTFB (`http_timing.py`, warm): sub-millisecond in every variant
(rc.2 0.064 ms; all off 0.062 ms re-measured on the final candidate; all on
0.159 ms — run-to-run host noise dominates at this scale). The manifest route
stays ~3–5 ms (no-store, validated by the plugin) in all three variants and is
unchanged by rc.3 (all off re-measured: 3.3 ms).

**Footprint result.** The always-loaded public controller grew from 4,457 B raw
/ 1,808 B gzip (rc.2) to 11,371 B raw / **3,964 B gzip** — **+2,156 B gzip**, which
is **108 B above** the +2 KiB (2,048 B) target the Phase 8a build met at +1,823 B.
The overage is the two rc.3 audit fixes in `install.js`: the consumer check that
stops intercepting `beforeinstallprompt` on a design-only page with no install
control (F1) and the bounded 2.5 s wait on both lazy loaders plus the one-line
fallback when even the help asset never answers (F4). Both were added after the
Phase 8a measurement; the numbers here are the shipped file, re-measured, not the
older build. `install.css` is back to rc.2's exact 985 B: the QR rules moved to
`qr.css` (287 B) and are requested only on a page that actually renders
`.pwa-qr`. The rc.2 wording table and help dialog moved to `install-help.js`
(3,989 B raw / 1,755 B gzip9, 1,759 B served), requested only when a visitor
opens the manual help. The Studio interface itself (`studio-public.js` → `renderer.js`,
`promotion.js`, `studio.css`, `landing.css`, `qr.css`) is requested only when a
published Studio module renders on that page. Per-file raw/gzip (local `gzip -9`)
is in `assets-rc3-alloff.json` and `assets-rc3-allon.json`.

## Summary — `/plain-page/` (no shortcode, no landing/QR markup)

| Metric | rc.2 | rc.3 all off | rc.3 all on |
| --- | --- | --- | --- |
| Requests total / plugin | 7 / 2 | 7 / 2 | 11 / 6 |
| TTFB (browser) | 1.1 ms | 1.2 ms | 1.5 ms |
| DCL / load | 15.5 / 19.65 ms | 14.75 / 19.75 ms | 19.8 / 34.9 ms |
| Script / task time | 1.55 / 20.6 ms | 1.85 / 21.25 ms | 7.35 / 33.95 ms |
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
| `assets/css/admin.css` | 14,485 / 3,196 | 26,824 / 6,136 |
| `assets/js/media-url.js` | 5,736 / 2,211 | 5,736 / 2,209 |
| `assets/js/admin.js` | 25,428 / 7,941 | 29,132 / 9,014 |
| `assets/js/admin-experience.js` | 9,713 / 3,626 | 13,958 / 5,285 |
| `assets/js/admin-live-check.js` | 52,673 / 15,318 | 53,671 / 15,580 |
| **total** | **108,035 / 32,292** | **129,321 / 38,224** |

rc.2's baseline table reported the same raw total (108,035 B) and 33,136 B gzip
from the server's encoder; the 32,292 B here is local `gzip -9` of the same
served bytes, applied identically to both variants. The rc.3 column was
re-measured from the **shipped** `assets/css/admin.css` (26,824 B; the earlier
25,358 B was a superseded file) and the other four shipped admin assets, so the
totals are 129,321 B raw / 38,224 B gzip9, not the superseded 127,855 / 37,864.
This is admin-only growth (the eleven Studio sections), not public-page growth.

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
  records the signed rc.3 run: **884 countable checks passed / 0 failed** and 8
  exit-code-only runs ok / 0 failed. Studio phase 2–7: 47/39/18/10/40/17; rc.2:
  live-standard 19, live-stale 5, live-withdraw 5, live-subscriber 2,
  admin-browser 17, axe 7 pages, browser 8; Phase 8b scenarios A–H:
  17/19/5/5/6/3/6/9, Studio stress 10, upgrade/rollback 17. Counts are parsed
  from the sidecars and logs by `scripts/report_tests.py`, never typed by hand.
