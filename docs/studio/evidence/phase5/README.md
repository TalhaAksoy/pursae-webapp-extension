# Phase 5 evidence — QR Code Generator

Raw output of `tests/studio/run-phase5.sh` on a disposable fixture (unsigned
working-tree build, Chromium via Playwright, `csp_mode=enforce`, loopback HTTP).
Nothing here is hand-typed: check counts come from the recorded log, decoded
strings and axe results from `qr-metrics.json`.

| File | What it is |
| --- | --- |
| `studio-qr-browser.log` | stdout+stderr of `node tests/studio-qr-browser.mjs`, scrubbed by `scripts/run-evidence.sh` (10 checks, exit 0) |
| `studio-qr-browser.result.json` | exact command, UTC start/end, observed exit code, note |
| `live-prerequisite.log` | `tests/live.py` output that publishes the clean app state before the browser run |
| `qr-metrics.json` | every decoded string (with PNG dimensions), every axe result per surface |
| `go-decode-matrix.log` | `go test ./internal/qr -run TestDecode -v`: 45 SVG→PNG→`zbarimg` decodes with the exact URL each one returned |
| `exports/qr-home.svg`, `qr-home-512.png`, `qr-home-1024.png` | files downloaded through the admin UI (SVG and both PNG presets) |
| `exports/qr-logo.svg`, `qr-logo-1024.png` | the same with the logo square reserved and the icon embedded as a `data:` URI |
| `exports/qr-fallback-home-512.png` | download after the landing page was disabled (home fallback) |
| `exports/*-svg.png` | `magick` rasterisations used for the independent decode (kept so the decode is re-runnable) |
| `screens/admin-qr-1440.png`, `-1440-draft.png`, `-1440-logo.png`, `-390.png` | the QR tab: controls + draft preview, after a draft save, the published panel with exports, and at 390 px |
| `screens/landing-with-qr-1440.png`, `-390.png` | the landing page QR slot (caption shows the URL text) |
| `screens/shortcode-page-qr-1440.png` | a normal page with only `[pursae_web_app_qr]` |

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase5.sh
```

The axe bundle for this run was axe-core 4.10.3 from `npm pack axe-core@4.10.3`
(gitignored `.build/axe/axe.min.js`); `AXE_SOURCE` may point at any axe-core
browser bundle.

`PURSAE_DEV_UNSIGNED=1` is a development-only switch in
`tests/release/fixture.sh`: it installs an unsigned package and turns on the two
host switches (`plugin_allow_unsigned` option and
`PURSAE_ALLOW_UNSIGNED_PLUGINS` environment) for that disposable instance. The
signed release path is unchanged, and this harness never creates or uses a
signing key. Scratch files are created under `.build/` and deleted when the run
ends.

## What the log records

* 10 numbered checks, all passing, exit 0.
* The exact decoded URL of every download and of every inline published code
  (zbarimg, a different implementation from the generator), plus the PNG
  dimensions (512×512 and 1024×1024 as selected).
* `Copy image status: Copied.` — the clipboard image path really ran in this
  Chromium (`ClipboardItem` present).
* Axe, CDP-injected: admin QR tab 20 passes / 1 incomplete / 0 violations;
  landing page with QR 18 / 0 / 0; shortcode page 11 / 0 / 0 (0 serious or
  critical anywhere).
* The plugin asset list of a page without a QR code is exactly
  `assets/css/install.css` + `assets/js/install.js`.
