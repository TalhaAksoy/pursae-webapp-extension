# Smart Install Banner

**Where:** Web App → Promote → **Install promotion** (`?step=10`, also
`?tab=promotion`).

## What it does

An **off-by-default**, rule-based, dismissible invitation to install the app. It
reuses the Installation Designer's renderer and honours the same honest "Install
via your browser" label. It never opens the browser prompt by itself: `prompt()`
runs only from a click on the promotion's own install button (or the opened
interface's install button).

## Placements

| Placement | Surface |
| --- | --- |
| `top` | overlay line at the top, below the admin bar when present |
| `bottom` | overlay line at the bottom, above the safe-area inset |
| `floating` | compact pill in the bottom-end corner with a dismissal menu |
| `inline` | card inside a `[pursae_web_app_banner]` / block / builder widget slot |
| `sheet` | larger bottom sheet on phones; wide screens use the bottom banner |

The inline placement is the only server-rendered one (a reserved slot). All
surfaces use the shared renderer and `studio.css`; there is no second UI system.

## Display rules (all must pass)

Enabled **and published**, after the configured delay (default 5 s), at least
the minimum page views (1) and visits (1), the device rule (`all` / mobile /
desktop), native-install browsers only by default, the include/exclude path
lists, the hard exclusions (`/wp-admin`, `/wp-login`, `/login`, `/wp-json`,
`/checkout`, `/cart`, `/account`, `/my-account`, `/lost-password`,
`/reset-password`, `/register` and their base-path variants), the impression cap
(3) and the dismissal cooldown (7 days).

It also stays hidden or defers while the designed install dialog is open, while
the visitor is typing in a field, in standalone mode, and after
`appinstalled`.

## Dismissal

The compact `×` performs the configured `dismiss_action`:

* `page` — hidden for this page view,
* `session` — hidden for this browser session,
* `cooldown` — starts the configured cooldown (default).

A small persistent **"Don't show again"** link is always available. Floating
keeps a three-choice menu.

## Privacy and storage

No cookies, no fingerprinting, no analytics, no network request and no
third-party code. Suppression uses only `localStorage` key
`pwa-studio-promo-v1` and `sessionStorage` markers for one visit and "Later",
every access wrapped in `try/catch`; unavailable or corrupted storage falls back
to at most one surface per page view/session. The public data is the same
published JSON island as the rest of the Studio; no new endpoint.

## Assets and interaction

`promotion.js` (24,408 B raw / 7,592 B gzip) is requested only when the published
island carries an enabled promotion; it loads through the shared
`studio-public.js` loader and reuses `renderer.js`/`studio.css`. On a site with
the promotion off there is no promotion request at all. The banner never takes
focus; only an explicitly opened dialog does. Reduced motion, 200 % text and
RTL are covered by the Phase 6/7 harnesses.

## Related

[Installation Designer](installation-designer.md) ·
[docs/studio/phase6.md](../studio/phase6.md) ·
[docs/studio/phase7.md](../studio/phase7.md) ·
[accessibility](../accessibility.md)
