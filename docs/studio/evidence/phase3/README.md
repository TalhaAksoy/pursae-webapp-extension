# Phase 3 evidence — Screenshot Designer

Raw output of `tests/studio/run-phase3.sh` on a disposable fixture (unsigned
working-tree build, Chromium via Playwright, `csp_mode=enforce`, loopback HTTP).
Nothing here is hand-typed: the counts come from the recorded log.

| File | What it is |
| --- | --- |
| `studio-screenshot-browser.log` | stdout+stderr of `node tests/studio-screenshot-browser.mjs`, scrubbed by `scripts/run-evidence.sh` (39 checks, exit 0) |
| `studio-screenshot-browser.result.json` | exact command, UTC start/end, observed exit code, note |
| `live-prerequisite.log` | `tests/live.py` output that publishes the clean app state before the browser run |
| `exports/*.png|jpg` | real files downloaded through the designer: every template at 720×1280 and 1280×720, one JPEG, and the ordered batch of three |
| `screens/admin-shot-designer-1440.png`, `-1440-preview.png`, `-1024.png`, `-768.png`, `-390.png` | the admin designer at four widths (controls, preview and tab strip; no horizontal overflow) |
| `screens/admin-shot-designer-batch.png` | the saved-design grid with three rendered thumbnails and the batch controls |
| `screens/admin-shot-designer-batch-add.png` | the page after the ordered batch add (draft order kept, manifest untouched) |

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase3.sh
```

`PURSAE_DEV_UNSIGNED=1` is a development-only switch in
`tests/release/fixture.sh`: it installs an unsigned package and turns on the two
host switches (`plugin_allow_unsigned` option and
`PURSAE_ALLOW_UNSIGNED_PLUGINS` environment) for that disposable instance. The
signed release path is unchanged, and this harness never creates or uses a
signing key. Scratch files are created under `.build/` and deleted when the run
ends.

## Measured files

```
pure-mobile-720.png        720x1280  PNG  322923 B  (opaque)
pure-desktop-720.png      1280x720   PNG  455695 B
device-mobile-720.png      720x1280  PNG  329831 B
device-desktop-720.png    1280x720   PNG  456163 B
feature-mobile-720.png     720x1280  PNG  394278 B
feature-desktop-720.png   1280x720   PNG  466155 B
split-mobile-720.png       720x1280  PNG  375323 B
split-desktop-720.jpg     1280x720   JPEG  38753 B  (srgb, no alpha)
fullbleed-mobile-720.png   720x1280  PNG   45989 B
fullbleed-desktop-720.png 1280x720   PNG   43698 B
batch-01-design-1.png      720x1280  PNG  511653 B
batch-02-design-2.png     1280x720   PNG  552493 B
batch-03-design-3.png     1080x1920  PNG  765980 B
```

The log records the exact magic-byte/dimension/channel assertions, the Turkish
headline band standard deviation (0.21), the uploaded attachment REST read, the
sha256 comparison of the original fixture attachment before/after the upload,
the manifest before/after Publish, the simulated 500 and 403 uploads, the
cancelled and ordered batches, and the axe result (21 passes, 1 incomplete, 0 violations).

## Observed in the saved captures

* **1440 top:** eight tabs with “Screenshot designer” current, the intro, the
  Media Library / local-file / URL source controls, the output preset, the five
  template options, the preview column and the export button. The
  no-JavaScript fallback text is absent because the script removed it.
* **1440 preview:** a 1080×1920 feature design on a blue→teal gradient, Turkish
  headline “Türkçe başlık”, supporting line, the screenshot below, then the
  keyboard hint and the export button.
* **1024 / 768:** one column of controls with the preview below; the tab strip
  wraps at 768 and nothing overflows horizontally.
* **390:** the mobile admin chrome, the tab strip over three lines, the source
  controls and the start of the output section; no horizontal scrollbar.
* **Batch grid:** three saved designs, each with a rendered thumbnail, checkbox,
  template/size/format and the shared source path; “Apply template and style to
  selected”, “Select all designs” and “Batch export selected”.
* **Exports:** Pure is a rounded screenshot card on the gradient; Device adds a
  white generic device body with a notch and home indicator; Feature adds an
  accent rule, headline and supporting text above the screenshot; Split places
  text and screenshot in two panes with a divider; Full bleed covers the canvas
  with the screenshot and a translucent headline band. The Turkish headline is
  legible in every template, and the JPEG export has no alpha channel.
