# App Landing Page

**Where:** Web App → Promote → **Landing page** (`?step=8`, also
`?tab=landing`).

## What it does

Turns the same published app data into a landing page that can be linked from a
QR code, an ad or a store listing: app name, icon, description, benefits,
screenshots, a "how to install" section, an optional QR slot and an FAQ. The
markup is rendered **server-side in Go** from one renderer shared by three
placements:

* the `[pursae_web_app_landing]` shortcode,
* the dynamic **Web App Landing Page** editor block,
* the **Web App Landing Page** builder widget.

## Enable and configure

1. Open **Promote → Landing page**.
2. Enable the module and choose a template: `minimal`, `showcase` or
   `editorial`.
3. Set the page path (for example `/app`), headline, intro, optional long
   description, optional benefit overrides, FAQ (up to 8 entries), an optional
   support URL (https, same-origin, or one strict `mailto:` address) and whether
   to show the published QR code.
4. **Create the landing page** (an explicit, confirmed action). The admin first
   reads `GET /wp-json/wp/v2/pages?slug=…` through the administrator's own REST
   session, refuses an existing slug with a conflict dialog, and creates the page
   with `POST /wp-json/wp/v2/pages` only after confirmation.
5. Save the draft and **Publish**.

Place the shortcode/block/widget yourself if you prefer another page or a
custom template.

## Public behaviour

* Nothing renders while the module is disabled or the draft is unpublished.
* Disabling the module hides the component and requests no landing asset; an
  all-off page keeps exactly `install.js` + `install.css`.
* `landing.css` (12,788 B raw / 3,576 B gzip) is requested only when
  `.pwa-landing` markup is actually on the page — the server cannot enqueue
  conditionally, so `install.js` inserts the stylesheet when it sees the markup.
* The QR slot reuses the published QR artifact; it never runs the encoder on a
  visitor request.
* On a **cold first visit** the lazily inserted `landing.css` can re-lay out the
  landing block (measured CLS 0.088/0.185 on the all-on test page; 0 when the
  stylesheet is blocked). This is a known rc.3 limitation of the lazy stylesheet
  trade-off — see `docs/release/known-limitations.md` item 11.
* A published change reaches the page only after the core page cache is purged
  (`pursae cache flush` or Pursae Cache → Toolbox → Purge All). The plugin has no
  page-cache invalidation API; the Publish screen performs a best-effort purge
  through the administrator's session and otherwise tells you to do it.

## Accessibility and caching

Semantic headings and lists, a skip-free single reading order, no auto-playing
content, the QR `<figure>` carries a caption and the URL as text. The Phase 4
harness checks axe and CLS and confirms the cache round trip; see
[docs/studio/phase4.md](../studio/phase4.md).

## Related

[QR Code Generator](qr-code.md) · [Smart Install Banner](smart-banner.md) ·
[upgrade and rollback](../release/upgrade-and-rollback.md)
