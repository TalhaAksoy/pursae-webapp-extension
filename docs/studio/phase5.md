# Web App Studio — Phase 5 (QR Code Generator, spec module 4)

Status: implemented on `feat/web-app-studio` (unsigned working tree, version still
`0.1.0-rc.2`; the rc.3 bump belongs to the release step). The module adds no
permission, no public route, no third-party service and no new Go module
dependency.

## What it is

A scannable code that opens the app, generated **in Go at publish time** from the
absolute target URL and the published settings. The published SVG is inlined by
the `[pursae_web_app_qr]` shortcode, the `pursae-web-app/qr` block/widget and the
landing page QR slot. Exports (SVG/PNG) happen in the administrator's browser
from the published artifact.

Decisions this phase implements: ARCHITECTURE §3/R3 (vendored encoder, Go-built
SVG, re-validation on output) and §10.6 (levels L–H with M default, a logo forces
H and reserves ≤ 20 % of the symbol, quiet zone ≥ 4 modules, contrast ≥ 4.5:1 and
foreground darker than background, absolute URL computed at publish, dashboard
warning when the site address changed).

## Where it lives

| File | Purpose |
| --- | --- |
| `internal/qr/{qr.go,coding/,gf256/}` | vendored `rsc.io/qr` v0.2.0 encoder (BSD-3-Clause), upstream layout and upstream tests |
| `internal/qr/LICENSE`, `NOTICE`, `UPSTREAM-README.md` | licence, provenance (module version + hashes), list of modifications |
| `internal/qr/svg.go` | deterministic SVG emitter, `Allowed` (strict output grammar), `LogoBox` |
| `internal/qr/verify.go` | `Verify`: re-encode the stored URL and compare the matrix |
| `internal/qr/idn.go` | RFC 3492 Punycode for internationalised hosts (no new dependency) |
| `internal/qr/svg_test.go`, `decode_test.go`, `idn_test.go` | structure/determinism/allowlist/logo/matrix tests, independent `zbarimg` decode matrix, Punycode vectors |
| `internal/studio/studio.go`, `validate.go`, `qr_test.go` | `QR`/`Generated` schema, defaults, `Normalize` (logo ⇒ H), `ValidateQR`, `ValidateGenerated` |
| `qr.go` | target-URL resolution, publish-time generation, public renderer, shortcode/block/widget callbacks, admin problem messages |
| `admin_qr.go` | admin tab (index 9): controls, contrast feedback, draft preview, published panel + export payload |
| `assets/js/admin-qr.js` | browser side: presets, live contrast, level lock, SVG/PNG downloads, clipboard copies |
| `assets/css/admin.css`, `assets/css/install.css`, `assets/css/landing.css` | QR tab styles, public QR styles, landing QR caption |
| `tests/studio-qr-browser.mjs`, `tests/studio/run-phase5.sh` | browser + independent-decode evidence harness |

`admin-qr.js` is **not** enqueued globally: `assets/js/admin.js` inserts it only
when `#pwa-qr-admin` is on the plugin page (ARCHITECTURE §10.4). The public page
needs no new asset at all: the code is inline SVG and its few rules live in
`install.css`, which every page already loads.

## Vendoring provenance

```
module   rsc.io/qr v0.2.0  (no module dependencies; stdlib imports only)
hash     h1:6vBLea5/NRMVTz8V66gipeLycZMl/+UlFmk8DvqQ6WY=
         verified against sum.golang.org/lookup/rsc.io/qr@v0.2.0
zip      sha256 8eb213702cd69a31bf7ce2783a0e82d0fa80dfb98178bfb0201f79452a4067c9
licence  BSD-3-Clause, Copyright (c) 2009 The Go Authors (LICENSE vendored)
source   module cache (~/go/pkg/mod/rsc.io/qr@v0.2.0)
```

Only modifications: import paths rewritten to `example.org/pursae-web-app/internal/qr…`
(including the canonical import comments), `coding/gen.go` got gofmt's
`//go:build ignore` line next to the legacy tag so `make lint` stays green, and
`png.go`, `png_test.go`, `coding/qr_test.go` (cgo libqrencode comparison) and
`libqrencode/` are not vendored because nothing needs them. `gf256`'s own tests
are vendored unchanged and run under `make test`; no new `go.mod` requirement.

## Data model

```jsonc
"qr": {
  "enabled": true, "target": "landing|home", "level": "L|M|Q|H",
  "fg": "#rrggbb", "bg": "#rrggbb", "size": 256|512|1024|2048, "margin": 4..10,
  "logo": false,
  "generated": {                     // written only by the publish path
    "url": "https://host/base/app/", "svg": "<svg …>", "size": 512, "level": "H",
    "margin": 6, "home": "https://host/base", "logo": true,
    "fallback_home": true            // only when target=landing was unavailable
  }
}
```

* `size` is the PNG export preset (256/512/1024/2048); the SVG is scalable and
  its intrinsic size is `(modules + 2·margin) × 8` px.
* `margin` (quiet zone) is 4–10 modules; 4 is enforced as the minimum.
* `normalize` fills defaults and **forces level H when `logo` is on**; `ValidateQR`
  still reports a hand-edited combination.
* `Canonical` drops `generated` from change detection: the artifact is derived
  output, so a published section and its draft compare equal and the Studio state
  never looks permanently unpublished after a publish.

Limits (Go and admin): one code per site, SVG ≤ 8 KiB, colours `#rrggbb` only,
contrast ≥ 4.5:1, foreground darker than background.

## Generation at publish

1. Target URL: `origin + base path + "/"` for `home`; `origin + stored landing
   path` for `landing`. The origin always comes from the trusted `home` option
   (never from the request `Host` header) and the path has already passed
   `config.Internal`, so a subdirectory install gets its prefix exactly once.
2. `target=landing` is used only when the landing module is enabled **and** its
   section validates. Otherwise the home URL is encoded, `fallback_home` is
   stored, a publish notice is shown and both the QR tab and the dashboard repeat
   the warning. An unpublished page is never encoded.
3. Encoding happens **before any write** (publish.go ordering is unchanged:
   core → Studio). A failure aborts the publish with an explicit message; the
   previously published code stays live.
4. The artifact is written into `live.qr.generated` in the same ordered publish.
   Nothing is generated on a visitor request and nothing leaves the server except
   the inline SVG the administrator published.

Admin draft preview: the tab renders the draft settings with the same Go
generator and labels the result “Draft preview — publish to update the public
QR.”.

## SVG contract

```
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 N N" width="8N" height="8N"
     shape-rendering="crispEdges" role="img" aria-label="<escaped URL>">
  <rect width="N" height="N" fill="#bg"/>
  <rect class="pwa-qr-logo" x y width height fill="#bg"/>   (only when logo=true)
  <path fill="#fg" d="M… h… v… h-…"/>
</svg>
```

* Exactly one background `<rect>`, at most one reserved-square `<rect>` and
  exactly one `<path>` of rectangles (adjacent rows of an identical run are
  merged vertically, which keeps typical URLs inside the 8 KiB budget).
* No `<image>`, `<script>`, `<foreignObject>`, `<use>`, external reference,
  `href`/`xlink`, event attribute, `style`, comment or text node. The only text is
  the escaped `aria-label` (the target URL); colours only as lower-case `#rrggbb`.
* The reserved logo square is centred, module-aligned, odd-sized (so it is exactly
  centred on the odd symbol) and at most 20 % of the symbol width excluding the
  quiet zone. It is filled with the **background colour** — identical to white on
  the default preset and invisible on any other background — and no black module
  is drawn inside it. The icon itself is never stored: the admin export fetches the
  published site icon same-origin and inserts it as a `data:` URI into the file
  being downloaded.
* `Allowed(svg)` is the strict allowlist: one regexp covering the whole document
  plus numeric checks (viewBox/width/height consistency, symbol size range, odd
  extent, reserved square centred and ≤ 20 %, palette, path syntax). `Verify(svg,
  url, level)` then re-encodes the stored URL and compares the matrix
  (ARCHITECTURE §4). Both run on every public render, on the stored value in
  `Validate`, and before an export payload is emitted; anything else renders
  nothing.

## Public rendering

`publishedQRHTML` inlines the stored SVG only when the module is enabled,
`Allowed` passes and `Verify` matches the stored URL and level; it emits

```html
<figure class="pwa-qr"><div class="pwa-qr__image"><svg …></svg></div>
<figcaption class="pwa-qr__caption">Scan this code to open the app
<code class="pwa-qr__url">https://…</code></figcaption></figure>
```

The caption carries the escaped URL text, so the destination is readable without
a camera. The landing page slot uses the same gates and shows the same URL text
(`.pwa-landing__qr-url`). `landing.show_qr` and `qr.enabled` must both be on.
`landing.enabled=false` or nothing generated ⇒ no markup at all.

## Admin tab

Index 9, single-column with a preview pane: enable toggle, target
(landing page / website home), error-correction level with a trade-off
explanation, five colour presets (black on white default, dark blue, dark green,
dark green on light yellow, deep plum) plus custom `#rrggbb` inputs with live
contrast feedback, PNG export size preset, quiet zone, logo toggle (locks the
level to H), the server-rendered draft preview, the published panel
(URL, level, quiet zone, reserved square, fallback/address warnings) and the
exports: Download SVG, Download PNG at the chosen size, Copy URL, Copy image
(feature-detected `ClipboardItem`/`image/png`, hidden where unsupported), the
shortcode `[pursae_web_app_qr]` with a copy button.

## Decisions this phase had to make

1. **Internationalised hosts → Punycode.** A QR symbol here has no ECI
   designator; decoders that fall back to the QR default character set returned
   mojibake for a UTF-8 host (measured with `zbarimg`: `https://örnek.test/…`
   decoded as `https://繹rnek.test/…`). `internal/qr/idn.go` therefore converts
   non-ASCII labels with RFC 3492 (`örnek.test` → `xn--rnek-4qa.test`), the path is
   percent-encoded, and the encoded text is pure ASCII, so every decoder returns
   exactly the stored URL. Browsers resolve `xn--…` through IDNA. No new
   dependency: RFC 3492 is ~120 lines here and the test vectors come from an
   independent implementation (Python's `idna` codec).
2. **8 KiB budget → measured capacity ceiling.** The stored SVG is capped at
   8 KiB (ARCHITECTURE §4). Measured with the shipped emitter and a
   `https://host/app/`-shaped URL: level L 192, M 162, Q 130, H 98 characters fit.
   A longer address is **rejected with an explicit error** (“needs more than the
   8 KiB stored limit at the selected level… choose a lower level”) instead of
   storing a half-published value; the admin shows that message on publish and in
   the preview. A 300-character URL therefore cannot be encoded here, and the
   limitation is documented rather than hidden.
3. **Reserved square filled with the background colour** (instead of literal
   `#ffffff`), so a coloured code keeps its palette; on the default preset it is
   white. The icon is drawn into that area only at export time by the browser.
4. **Vertical run merging** in the path data keeps the SVG ~12–15 % smaller than
   one subpath per row while staying deterministic (no map iteration, fixed mask).

## Tests

Go (`make test`, 166 test functions total, 42 of them new):

* `internal/qr/svg_test.go` — structure (one rect/one path, viewBox, role,
  shape-rendering, escaped `aria-label`), determinism (10 renders per level plus
  the logo case), quiet zone 4/6/10 with a full module-by-module comparison,
  margin bounds, colours (`#fff`, `red`, `rgb()`, equal fg/bg rejected;
  lower-cased), logo reservation (odd, centred, ≤ 20 %, blank inside, no square
  without the toggle, level L/M/Q refused), label escaping/limits, long URL
  fits or is rejected with the 8 KiB message, tampered markup rejected
  (`<script>`, `<image>`, event attribute, `style`, `<foreignObject>`, comment,
  wrong viewBox, oversized), `Verify` rejects a different URL, a different level
  and a single shifted rectangle.
* `internal/qr/decode_test.go` — **independent decoding**: `magick` rasterises the
  SVG at 200/512/1024 px and `zbarimg --raw` must return the exact URL, for levels
  L/M/Q/H, three colour pairs, logo square with and without a real icon
  (composited exactly like the browser export), quiet zones 4/8/10, and the URL
  shapes (plain, 94-character, subdirectory, custom domain, custom port, Punycode
  host). 45 combinations ran; the log is
  `docs/studio/evidence/phase5/go-decode-matrix.log`.
* `internal/qr/idn_test.go` — 16 Punycode vectors from Python's `idna` codec plus
  invalid-label cases and the “output is ASCII” property.
* `internal/qr/gf256` — the vendored upstream arithmetic tests run unchanged.
* `internal/studio/qr_test.go` — defaults, every preset passes the contrast rule,
  export presets, logo ⇒ H (Normalize) and the Validate error for a bypassing
  value, `ValidateGenerated` accepts a real artifact and rejects 13 tampering
  shapes (foreign markup, script, event attribute, other URL, other level, matrix
  of another URL, bad/relative URL, bad level/margin/size/home, oversized), and
  `generated` is not a draft change.
* `qr_test.go` — target resolution (home, subdirectory, landing, landing disabled,
  unpublishable landing path, landing on `/`, Turkish IDN host, escaped path,
  invalid site, userinfo, `javascript:`, invalid label), generation (fields,
  determinism, logo ⇒ H, rejects unencodable values), public gate (9 mutated
  stored values render nothing), shortcode/block parity and published-only
  rendering, publish (landing URL stored, draft keeps only inputs, fallback +
  notice + durable dashboard warning, QR off does not rewrite Studio), home-change
  dashboard warning, QR tab (draft-only save, contrast/logo/margin refusals,
  `selected` not `checked` on the target, export payload carries the published
  artifact, JSON island escaping).

Node: the full suite stays at 132 tests (no new pure-JS module was added; the
export script is DOM/Canvas only and is covered by the browser harness).

Browser (`tests/studio-qr-browser.mjs` via `tests/studio/run-phase5.sh`):
**10 checks**, exit 0.

| # | Check | Observed |
| --- | --- | --- |
| 1 | QR tab loads `admin-qr.js` only there; presets and the level lock work | 3 lazy assets absent on the dashboard, 1 script on the QR tab, level locked to H |
| 2 | Saving the draft updates the server-rendered preview (colours + URL) | preview path fill `#123a6b`, caption `http://localhost:18840/` |
| 3 | Publish stores the generated code for the website home | `url=http://localhost:18840/`, level M, no reserved square, no forbidden construction |
| 4 | Downloaded SVG and 512/1024 PNG decode to the published URL | zbarimg: `http://localhost:18840/` ×3, PNG 512×512 and 1024×1024 |
| 5 | Copy URL / Copy image | clipboard text equals the URL, `ClipboardItem` detected, status “Copied.” |
| 6 | Logo forces H; exported SVG embeds the icon as a `data:` URI | `data:image/png;base64,…`, no remote `href`, SVG and 1024 PNG both decode |
| 7 | Landing page shows the published code | `.pwa-landing__qr` present, caption carries the URL, zbarimg `http://localhost:18840/app/` |
| 8 | `[pursae_web_app_qr]` on another page | inline code on that page, zbarimg `http://localhost:18840/app/` |
| 9 | Landing disabled ⇒ home fallback + notice | publish notice “website home”, panel warning, zbarimg `http://localhost:18840/`, landing slot gone |
| 10 | Public asset impact | a page without a QR still requests exactly `install.js` + `install.css` |

Axe (CDP-injected bundle, `wcag2a/2aa/21a/21aa/22aa`): admin QR tab 20 passes /
1 incomplete / **0 violations**; landing page with QR 18 / 0 / **0**; shortcode
page 11 / 0 / **0** (0 serious or critical). Machine-readable results and every
decoded string: `docs/studio/evidence/phase5/qr-metrics.json`.

## Screenshots actually inspected

| Screenshot | Observed |
| --- | --- |
| `screens/admin-qr-1440.png`, `-1440-draft.png` | Tab shows the enable toggle, target select (“Website home”), level select with the L/M/Q/H trade-off text, five presets, colour inputs, live contrast (“Contrast 11.39:1 · passes 4.5:1.”), size/quiet-zone selects, logo toggle; the draft preview renders a crisp dark-blue code with the URL caption; the save notice reads “QR code draft saved.” |
| `screens/admin-qr-390.png` | Controls stack, presets wrap to three rows, no horizontal overflow; level already locked to H by the logo toggle. |
| `screens/admin-qr-1440-logo.png` | Published panel: Opens `http://localhost:18840/`, Level H, Quiet zone 6 modules, Logo square “Reserved”, four export buttons, status “Downloaded pursae-web-app-qr-localhost-1024.png (PNG)”, shortcode + Copy. |
| `screens/landing-with-qr-1440.png` | Landing page scrolled to the QR slot: dark green code on a light-yellow background, reserved square visible in the centre, caption “Scan this code to open the app” with the URL on its own line. |
| `screens/landing-with-qr-390.png` | Same block at 390 px: code fits (208 px), caption wraps under it, no overflow. |
| `screens/shortcode-page-qr-1440.png` | A normal page with only the shortcode: 320 px code, centred, caption with the URL, theme typography intact. |

Two defects were found by looking and fixed: the save notice said “Install
experience draft saved.” on the QR tab, and the caption ran the URL into the
sentence (now a block element on both surfaces).

## Measurements

| Metric | Before | After | Delta |
| --- | --- | --- | --- |
| `plugin.wasm` (pursae build flags, working tree) | 8,508,483 B | 8,777,947 B | **+269,464 B (+3.17 %)** |
| `install.css` (every page, unchanged asset) | 985 B / 504 B gzip | 1,272 B / 597 B gzip | +287 / +93 B |
| `admin.css` (every admin screen) | 14,632 B / 3,210 B gzip | 16,442 B / 3,597 B gzip | +1,810 / +387 B |
| `admin.js` (every admin screen) | 28,388 B / 8,839 B gzip | 28,724 B / 8,930 B gzip | +336 / +91 B |
| `admin-qr.js` (new, QR tab only) | — | 11,753 B / 4,078 B gzip | +11,753 / +4,078 B |
| `landing.css` (landing pages only) | 12,662 B / 3,507 B gzip | 12,768 B / 3,525 B gzip | +106 / +18 B |
| `install.js` (every page) | 11,866 B | 11,866 B | 0 |

Reproducibility of the working tree: two independent builds of the same tree
(`GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 -trimpath -buildvcs=false
-buildmode=c-shared`) produced byte-identical files
(sha256 `398d1d89a24286c99c00bcbd7bb778d0f4b23fa549ee5e0a6a769c8acb8cc244`).
`make verify-reproducibility` is HEAD-based and therefore not a Phase 5 gate.

Public asset impact is limited to the inline SVG plus one extra CSS rule in an
asset every page already loads; there is no new public request.

## Limitations / assumptions

* **Capacity**: the 8 KiB stored-SVG budget limits the URL length (measured:
  L 192, M 162, Q 130, H 98 characters for a `https://host/app/` shape). Longer
  addresses are refused with an explicit message; they cannot be encoded without
  raising the budget in ARCHITECTURE §4.
* **Logo square on a coloured background**: the reserved area is the background
  colour, not literal white (see decision 3).
* **Copy image** depends on `ClipboardItem` + `image/png` support; where it is
  missing the button stays hidden (measured available in this Chromium).
* **PNG export** uses the browser's Canvas rasterisation at the preset size; the
  SVG stays the canonical artifact. A 2048 px export is offered but the harness
  decoded 512/1024 (the size handling is identical).
* **Punycode**: labels are converted with RFC 3492 only (no IDNA2008 mapping or
  nameprep normalisation). Hosts stored in a decomposed Unicode form would encode
  a different (but still resolvable) ASCII label; WordPress stores `home` in its
  normalised form.
* **Scanning on a real device** is out of scope as in rc.2; decoding is proven with
  an independent decoder at several sizes and colour pairs.
* The fixture is loopback HTTP; the QR encodes `http://localhost:18840/…` there,
  and `https://…` in production.

## Reproduce

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase5.sh
```

Nothing is signed; `dist/`, `release/` and the signing key are never touched. The
script starts a disposable fixture with `PURSAE_DEV_UNSIGNED=1`, requires
`zbarimg` + `magick` for the independent decode, and removes its scratch under
`.build/`.

The axe bundle used for this evidence was axe-core 4.10.3, fetched with
`npm pack axe-core@4.10.3` into `.build/axe/axe.min.js` (gitignored, not a project
dependency); any axe-core browser bundle works by pointing `AXE_SOURCE` at it.

The Go decode matrix alone:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go $GO test ./internal/qr -run TestDecode -v
```
