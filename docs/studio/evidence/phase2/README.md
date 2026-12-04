# Phase 2 evidence — Installation Designer

Raw output of `tests/studio/run-phase2.sh` on a disposable fixture (unsigned
working-tree build, Chromium via Playwright, `csp_mode=enforce`, loopback HTTP).
Nothing here is hand-typed; the counts come from the recorded log.

| File | What it is |
| --- | --- |
| `studio-designer-browser.log` | stdout+stderr of `node tests/studio-designer-browser.mjs`, scrubbed by `scripts/run-evidence.sh` |
| `studio-designer-browser.result.json` | exact command, UTC start/end, observed exit code, note |
| `live-prerequisite.log` | `tests/live.py` output that publishes the clean app state before the browser run |
| `screens/<template>-390/768/1280.png` | every template rendered by the public UI (`openInstallUI({template})`) at 390×844, 768×900 and 1280×900 with the published app data |
| `screens/minimal-390-dark.png`, `screens/appstore-390-dark.png`, `…-1280-dark.png` | the same two templates with a dark palette and `design.theme=dark`, saved through the designer and published through the Publish tab before the capture |
| `screens/minimal-390-tr.png`, `screens/banner-390-tr.png` | the public UI with the site language switched to `tr_TR` (island strings only; the app description and button label are the publisher's own text) |
| `screens/minimal-390-text200.png` | the minimal dialog with the root font size at 200% (no text clipping, ≥44px install target) |
| `screens/banner-390/768/1280.png` | the compact banner row at the bottom edge (74px at 390, 79px on wider screens, 720px max width) |
| `screens/admin-designer-1440/1024/768/320.png` | the admin designer at four widths (two columns, then one column; no horizontal overflow at 320px) |
| `screens/admin-designer-1440-center.png` | the designer preview with alignment `center` and the 1280px preview width, scrolled to the benefits block |

Every public capture also asserts, in the same run, that the install and dismiss
controls share one row and one height, that the "Install via your browser"
caption is a separate line below that row (the banner keeps it as the small line
under the name), and — for the banner — that the row stays 64–92px tall with a
≥44px × dismiss. The numbers printed by those assertions are in the log.

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase2.sh
```

`PURSAE_DEV_UNSIGNED=1` is a development-only switch in
`tests/release/fixture.sh`: it installs an unsigned package and turns on the two
host switches (`plugin_allow_unsigned` option and
`PURSAE_ALLOW_UNSIGNED_PLUGINS` environment) for that disposable instance. The
signed release path is unchanged, and this harness never creates or uses a
signing key.

## Observed in the saved screenshots

* `minimal-390.png`: white dialog over a dimmed Twenty Twenty-Five page, 56px
  icon + "Pursae Test App" + the site origin, the description, one large mobile
  screenshot with the "Mobile preview" caption, "What you can do" with two
  bullets, then one action row — "Get the app" and "Not now" at exactly the same
  top edge and height — and the small "Install via your browser" line under the
  whole row. Everything is left-aligned: `start` is the shipped default.
* `minimal-768.png` / `minimal-1280.png`: the same card at 544px width, centred
  in the viewport over the dimmed page; the action row and the caption below it
  keep their alignment, nothing clips.
* `minimal-390-tr.png`: the same card in Turkish — "Neler yapabilirsiniz",
  "Şimdi değil" and the caption "Tarayıcınız üzerinden yükleyin", which fits on
  one line with no truncation (the run also asserts no clipped text). The app
  description stays in the publisher's language.
* `minimal-390-dark.png` / `minimal-1280-dark.png`: black (`#101010`) card,
  light text, yellow install button with dark label, yellow-outlined "Not now";
  same row/caption geometry as the light card.
* `appstore-390.png`: on a narrow screen the order is identity row (icon, name,
  origin) → action row ("Get the app" beside "Not now", same height) → caption
  line → description → screenshot → benefits, on the 8/12/16/24 spacing scale.
* `appstore-768.png` / `appstore-1280.png`: identity on the left and the action
  row with its caption on the right, then description, screenshot and benefits;
  the dialog is 744px / 960px wide over the dimmed page.
* `appstore-390-dark.png` / `appstore-1280-dark.png`: the same two layouts with
  the dark palette; bullets, captions and the caption line stay legible.
* `sheet-390.png`: a bottom sheet without a backdrop — page heading and post
  remain visible above it — a grey drag handle, identity, gallery, one action
  row and the caption under it; the sheet reaches the bottom edge (its rounded
  bottom corners are outside the frame) with the caption about 17px above it and
  no clipping.
* `sheet-768.png` / `sheet-1280.png`: the same sheet centred at 576px wide,
  still pinned to the bottom edge, action row and caption aligned as above.
* `dialog-390.png` / `dialog-768.png` / `dialog-1280.png`: the wide modal with
  one wide screenshot, the benefit list and the action row plus caption; at
  1280px the two buttons share one top edge (this is the alignment the review
  asked to fix) and the caption spans the content width below them.
* `banner-390.png`: a single compact row (74px) at the bottom edge — 40px icon,
  name, the small "Install via your browser" line, one ellipsized message line,
  the install button and a 44×44 "×" dismiss with an accessible name. No
  description block, no screenshots, no benefits.
* `banner-768.png` / `banner-1280.png`: the same row at 79px tall and 720px wide,
  centred at the bottom edge; the message fits on one line.
* `banner-390-tr.png`: the compact row in Turkish — "Tarayıcınız üzerinden
  yükleyin" wraps to its own line but is not truncated, and the row stays 74px.
* `minimal-390-text200.png`: the dialog at 200% text size — every line wraps,
  nothing is clipped horizontally, the install target keeps its 44px height, and
  content below the fold is reached by scrolling the dialog, not the page.
* `admin-designer-1440.png` / `-1024.png`: seven tabs with "Install experience"
  active, the template picker with CSS-drawn thumbnails, the enable toggle, the
  preview-size and dark-preview buttons, and the live preview rendering the saved
  draft at 390px width inside the dotted stage (identity, aligned action row,
  caption under the row, description, screenshot).
* `admin-designer-768.png` / `-320.png`: the controls stack into one column (the
  Alignment select is visible here and reads the shipped default `Start`); the
  tab strip wraps and nothing overflows horizontally at 320px.
* `admin-designer-1440-center.png`: alignment `center` at the 1280px preview
  width — identity row, description, screenshot and the "What you can do" block
  are centred as a block, the two bullets inside the block keep their own left
  edge, and the action row plus its caption are centred too.
