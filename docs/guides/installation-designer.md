# Installation — how visitors install your app

**Where:** Web App → **Installation** (`?tab=installation`, the historical
`?step=4` and `?step=6` deep links land here).

This screen answers one question: *how should visitors install your app?* It
merges rc.4's "Installation options" and "Install experience" sections, so the
choice, the button and the preview are in one place.

## The two choices

| Choice | What visitors get | Stored value |
| --- | --- | --- |
| **Browser installation** (recommended) | The browser's own install window with your icon, name, description and screenshots. Nothing of ours appears first. | `design.enabled = false` |
| **Custom installation window** | A branded window that opens from your install link/button *before* the browser's own step. Always labelled "Install via your browser". | `design.enabled = true` |

Neither choice imitates browser chrome, and neither can install anything by
itself: the browser owns the installation step and decides whether to offer it.

## Custom installation window

When the second card is selected the screen shows:

1. **Template gallery** — real thumbnails rendered with your own app data:
   `minimal`, `appstore`, `sheet`, `dialog`, `banner`, plus `auto` (a
   mobile/desktop template pair).
2. **Appearance** — Automatic / Light / Dark.
3. **Button text** — up to 40 characters. The default reads "Install app"; the
   honest "Install via your browser" caption stays below the button row.
4. **Show screenshots** and **Show description** toggles.
5. **Benefits** — `Add benefit`, up to four, shown as a short list.
6. **Advanced** — the individual colours, corner radius, alignment and the
   per-template mobile/desktop overrides.

A rejected save keeps every value you submitted and reports the reason on the
field, so nothing is lost.

## Where the install button appears

Both choices use the same button/link, and the screen explains the four ways to
place it:

* **Install banner** — the optional invitation configured under
  [Share & Promote → Install banner](smart-banner.md).
* **Add to a page** — choose a page, preview it with the button in place, then
  confirm. The shortcode is appended through Pursae's authenticated REST API; a
  page that already has it is refused and nothing is removed.
* **Editor block** — insert the *Web App Install* block.
* **Shortcode** — `[pursae_web_app_install]`.

The button label, size and style are set on this screen as well.

## Preview

The right column is the shared **Site Preview**. It frames a page of your site
and renders the draft component into it, over the real theme:

* **Browser installation** → a clearly labelled *simulation* of the native
  window (never presented as a verified result).
* **Custom installation window** → the real designed window over the real page.

Use the preview menu (⋯) for Light/Dark, Draft/Published and "Open larger", and
the viewport buttons for 390×844, 768×1024 and 1440×900. Nothing in the preview
is stored or served: the draft is built in your own admin page.

## Stored shape

The custom window is the rc.3 `Design` section of the Studio option (unchanged
field names, `design_*` form fields). See
[the Studio architecture](../studio/ARCHITECTURE.md) for the storage contract.

## Notes and limits

* The browser decides whether installation is possible; this screen only
  describes and dresses it. See
  [browser compatibility](../browser-compatibility.md).
* A page may hold the install shortcode once. `Add to a page` needs a user who
  may edit that page; the admin reports the REST answer instead of guessing.
* The custom window is an extra step, not a replacement: it always ends at the
  browser's own prompt and manual instructions remain available when no prompt
  exists.
