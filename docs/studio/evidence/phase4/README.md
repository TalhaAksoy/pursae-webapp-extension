# Phase 4 evidence — App Landing Page

Raw output of `tests/studio/run-phase4.sh` on a disposable fixture (unsigned
working-tree build, Chromium via Playwright, `csp_mode=enforce`, Pursae Cache
enabled, loopback HTTP). Nothing here is hand-typed: counts come from the
recorded log, axe/CLS values from `landing-metrics.json`.

| File | What it is |
| --- | --- |
| `studio-landing-browser.log` | stdout+stderr of `node tests/studio-landing-browser.mjs`, scrubbed by `scripts/run-evidence.sh` (18 checks, exit 0) |
| `studio-landing-browser.result.json` | exact command, UTC start/end, observed exit code, note |
| `live-prerequisite.log` | `tests/live.py` output that publishes the clean app state before the browser run |
| `landing-metrics.json` | every axe result, CLS value and per-template/width overflow measurement |
| `screens/landing-{minimal,showcase,editorial}-{1920,1280,768,390,320}.png` | each template at five widths |
| `screens/landing-{template}-1280-dark.png` | each template with `prefers-color-scheme: dark` |
| `screens/landing-editorial-1280-tr.png` | Turkish catalogue (WPLANG=tr_TR) |
| `screens/landing-editorial-1280-full.png` | full page: install section, help/FAQ details, support link |
| `screens/admin-landing-1440.png`, `-1440-saved.png`, `-390.png` | the Landing page tab: controls, three-template picker, Draft preview; after page creation; at 390px |
| `screens/landing-nojs-1280.png` | `javaScriptEnabled: false`, install details opened natively |
| `screens/landing-standalone-1280.png` | real Chromium `--app=` window (`display-mode: standalone`) |

Reproduce:

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe-core/axe.min.js \
bash tests/studio/run-phase4.sh
```

`PURSAE_DEV_UNSIGNED=1` is a development-only switch in
`tests/release/fixture.sh`: it installs an unsigned package and turns on the two
host switches (`plugin_allow_unsigned` option and
`PURSAE_ALLOW_UNSIGNED_PLUGINS` environment) for that disposable instance. The
signed release path is unchanged, and this harness never creates or uses a
signing key. Scratch files are created under `.build/` and deleted when the run
ends.

## What the log records

* 18 numbered checks, all passing. Axe: 14 passes / 0 incomplete / 0 violations
  per template. CLS: 0.0000 for every template (screenshots carry
  `width`/`height`; no late layout changes).
* Overflow measurements at every width are in `landing-metrics.json`
  (`widths` array); all are ≤ 0 px.
* Cache observations (`results.cache`): an anonymous GET must show `hit` before
  the change, and `hit` with the new headline after Publish.
* The log states the run uses a real app-mode Chromium window for standalone,
  because this Chromium cannot emulate the `display-mode` media feature over CDP.
