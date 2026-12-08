# Install banner

**Where:** Web App → **Share & Promote** → **Install banner**
(`?tab=share&feature=promotion`; the historical `?step=10` / `?tab=promotion`
deep links land here).

## What it does

An **off-by-default**, rule-based, dismissible invitation to install your app
while people browse. It reuses the installation interface and the same honest
"Install via your browser" label. It never opens the browser prompt by itself:
`prompt()` runs only from a click on the banner's own install button (or the
opened interface's install button).

Visitors who cannot install see the manual steps or the plain install link
instead; the banner never claims an installation happened.

## Placement

Five visual cards, each with a mini website wireframe that shows *where* the
banner sits:

| Placement | Surface |
| --- | --- |
| `top` | a narrow line above the page content |
| `bottom` | a narrow line at the bottom, above the safe-area inset |
| `floating` | a small round button that opens the details |
| `inline` | a card only where the `[pursae_web_app_banner]` shortcode/block is placed |
| `sheet` | a larger bottom sheet on phones; wide screens use the bottom line |

## When to show it

Presets are mapped onto the existing rule fields and the mapping is printed on
the screen, so nothing is hidden:

| Preset | Delay | Page views | Visits | Native install required |
| --- | --- | --- | --- | --- |
| After a few seconds | 5 s | 0 | 0 | off |
| After a few pages | 3 s | 2 | 0 | off |
| On a return visit | 0 s | 0 | 2 | off |
| Only when the browser can install | 5 s | 0 | 0 | on |
| Custom | the numbers in Advanced | | | |

**Only when the browser can install** is the most conservative preset. When the
toggle is off, browsers without an install prompt (older Safari, Firefox) also
see the invitation, and its install button shows the manual steps.

## Message and Advanced

The message is optional (up to 140 characters); leaving it empty uses the honest
default. Advanced holds the custom delays, the path include/exclude rules (payment,
sign-in and account paths are always excluded), the frequency caps
(`max impressions`), the cooldown, the device filter and the dismissal behaviour
(`page`, `session` or `cooldown`).

## Try it

The **Try it** buttons act on the banner **inside the Site Preview** and always
leave a visible result in the frame:

| Button | Result in the frame |
| --- | --- |
| Show banner | renders the draft banner at its real position |
| Dismiss | hides it and shows "Dismissed in the preview — nothing changes on your site." |
| Details | opens the **real designed installation window** over the page (or the banner's manual steps when the custom window is off), labelled as a simulation |
| Install (simulated) | the same simulated window; the real browser prompt is never called |
| Manual steps | expands the banner's own "How to install" block |

The framed page's own install handlers are intercepted in the preview, so a click
inside the frame can never open a real install prompt from the admin.

## Public behaviour

* The banner is server-rendered for the inline placement and rendered by the
  shared renderer everywhere else.
* It is compact, dismissible, and keyboard/button accessible; every target is at
  least 44 px.
* The rule engine (`assets/js/promotion-rules.js`) is requested only when a
  published banner is enabled; an all-off site keeps exactly `install.js` +
  `install.css`.

## Related

* [Installation](installation-designer.md) — what the "Details" window shows.
* [Browser compatibility](../browser-compatibility.md) — which browsers have an
  install prompt at all.
* [Security](../security.md) — the preview and the public surfaces.
