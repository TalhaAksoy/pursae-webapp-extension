# Browser compatibility

Compatibility is described by **capability**, not by a list of version numbers
we cannot verify. A browser without a capability still gets a working page; the
plugin never blocks content on install support.

Two kinds of evidence appear below and are labelled:

* **Automated** — measured in this repository's harnesses with Chromium 158 on
  Linux (headless), against a disposable Pursae 0.6.6 fixture.
* **Owner-reported** — reported working by the project owner on real devices/
  browsers during the rc.2 cycle. These are not laboratory measurements, no
  version numbers are claimed, and they are not a guarantee.

## Capabilities

| Capability | Needed for | Automated (Chromium 158) | Owner-reported (rc.2) |
| --- | --- | --- | --- |
| Read a `<link rel="manifest">` and the manifest JSON | installing the app; richer install metadata | Pass (unique link, CDP manifest parse, 0 installability errors) | Android Chrome, Samsung Internet, Bare Browser, desktop browsers |
| `beforeinstallprompt` + `prompt()` | the designed interface's Install button calling the browser-owned prompt | Pass (event fired, `prompt()` called once inside the click) | Chromium-based browsers |
| Chromium richer install UI (name, description, screenshots) | showing the manifest screenshots/description in the browser's install surface | Pass (headless diagnostics; richer UI not rendered headless) | Android Chrome, desktop Chromium-based browsers |
| Manual "Add to Home screen" menu | installing where no prompt is offered | Text path exercised | Android Chrome, Samsung Internet, iOS Safari (Share → Add to Home Screen) |
| `dialog`/`showModal` | rc.2 help dialog and modal Studio templates | Pass | — |
| Canvas 2D + `toBlob` | Screenshot Designer export | Pass | desktop browsers |
| SVG inline | QR code | Pass (also decoded independently with `zbarimg`) | all browsers that render inline SVG |
| `localStorage`/`sessionStorage`, all in `try/catch` | promotion suppression | Pass (including unavailable/corrupted storage) | — |
| Enforced CSP with `strict-dynamic` | lazy Studio assets | Pass (`csp_mode=enforce`) | — |

## Known platform differences (not defects)

* **Samsung Internet and macOS Safari do not show the Chromium richer install
  dialog.** That surface is a Chromium feature; those browsers use their own
  install flow (or none). The plugin's manifest and the manual guidance still
  work, and the designed interface can still explain how to install. This is a
  browser capability difference, not a plugin bug.
* **iOS/iPadOS Safari** never fires `beforeinstallprompt`; installation is the
  Share → Add to Home Screen flow. The manual guidance and the designed
  interface's manual-steps panel cover this.
* **Firefox** does not install websites here; the guidance says so instead of
  promising an install.
* **Bare Browser** was reported working by the owner; its product/version was not
  identified, so no capability claim is made beyond "the published page and
  manifest were readable".
* The owner-reported results are from **rc.2**; rc.3 and rc.4 keep the rc.2
  core behaviour (same manifest, same install controller with every Studio module
  off), so they carry over as owner reports, not as rc.3/rc.4 measurements.
* **rc.4 needs no new capability.** The promotion rules module is a same-origin
  deferred script (`promotion-rules.js`, requested only when a promotion is
  published, before the Studio public bundle). The install controller's
  `beforeinstallprompt` handling is unchanged in shape: `preventDefault()` is
  called only when an install link or an actually showable promotion exists, so
  the browser's own install UI and `prompt()` behave exactly as in rc.3 where a
  consumer exists, and stay untouched where none does. If the native event
  somehow arrives before `promotion-rules.js` has executed, rc.4 deliberately
  does not intercept (see `known-limitations.md`, rc.4 item 3).

## What is not verified

* Physical iOS/iPadOS installation (no device on the Linux test host).
* A physical Android install completed end to end; the rc.2 record only captured
  the emulator's rich install sheet.
* Microsoft Edge, Firefox and Samsung Internet were not automated on this host.
* Commercial CDNs, production reverse proxies, every theme and every
  browser/version combination. See
  [known limitations](release/known-limitations.md).

The historical, version-specific record remains in
[docs/release/browser-compatibility.md](release/browser-compatibility.md).
