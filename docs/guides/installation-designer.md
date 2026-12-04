# Installation Designer

**Where:** Web App → Promote → **Install experience** (`?step=6`, also
`?tab=design` / `?tab=install-experience`).

## What it does

Replaces rc.2's plain install help with a designed install interface that still
belongs to the site and still uses the browser's own installation mechanism. It
is a custom **install dialog**, not an imitation of browser chrome: the primary
button reads **"Install app"** (or the custom `button_label` the administrator
sets) and a visible **"Install via your browser"** caption sits below the button
row, so the browser-owned step stays explicit. There is no fake browser UI.

Five templates plus `auto`:

| Template | Surface |
| --- | --- |
| `minimal` | compact modal dialog |
| `appstore` | wide modal with identity row and screenshot carousel |
| `sheet` | bottom sheet (region, not modal) |
| `dialog` | responsive modal |
| `banner` | compact single-row invitation |
| `auto` | `mobile_template` below 768 px, `desktop_template` from 768 px |

The same renderer (`assets/js/renderer.js`) drives the public interface and the
admin preview, and the promotion module reuses it.

## Enable and configure

1. Open **Promote → Install experience**.
2. Enable the module, choose a template, colours, radius, alignment, which
   content to show (screenshots, description, origin, close control), optional
   benefits and the button label.
3. Save the draft, then **Publish** from **Manage → Publish**.

Nothing is public until published. The live preview uses the draft; the public
page uses the published copy.

## Public behaviour

* The interface opens only from an explicit click on the site's own install
  link/shortcode/block — never automatically, never on page load.
* If the browser fires `beforeinstallprompt`, the interface's Install button
  calls `prompt()` synchronously in that click (the event is consumed once and
  cannot be reused). Otherwise it shows honest manual steps for the detected
  platform.
* Standalone mode (already installed) renders nothing.
* The public JSON island is emitted only while a public module is published; an
  all-off site stays byte-identical to rc.2.

Assets: with this module published, `install.js` loads `studio-public.js`, which
loads `renderer.js` and `studio.css`. Without it, only `install.js` +
`install.css` are requested.

## Validation and limits

* Colours must be `#rrggbb`; text/background contrast ≥ 4.5:1.
* Radius 0–64 px, alignment start/centre/end, five templates, `auto` pair.
* Up to 4 benefits (80 runes each), button label ≤ 40 runes, admin design copy
  ≤ 2 texts of 140 runes.
* A modal template always keeps its close control; the admin cannot disable it.

## Accessibility

Focus goes to the primary action; modal templates trap Tab and restore focus to
the trigger; Escape closes; sheet/banner are non-modal regions; touch targets are
≥ 44 px; `prefers-reduced-motion` disables transitions. axe reports 0
serious/critical violations on the dialog in the Phase 2 and Phase 7 harnesses.
See [accessibility](../accessibility.md).

## Related

[Screenshot Designer](screenshot-designer.md) ·
[Smart Install Banner](smart-banner.md) ·
[Studio architecture](../studio/ARCHITECTURE.md)
