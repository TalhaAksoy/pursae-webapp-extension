# App download page

**Where:** Web App → **Share & Promote** → **App download page**
(`?tab=share&feature=landing`; the historical `?step=8` / `?tab=landing`
deep links land here).

Share & Promote is one destination with a three-row summary. The summary is the
landing view; each row has its own screen behind the segmented switch
`App download page · QR code · Install banner`.

## What it does

Creates or connects a normal page on your own site that explains your app and
offers the install button — for example `https://example.com/app`. It is a page,
not an app store: it can be linked from a QR code, an ad or a bio link, and it
works without any store listing.

A page is **never** created, overwritten or deleted without an explicit
confirmation on this screen.

## Enable and configure

1. Turn on **Use an app download page** and save the draft.
2. **Page address** — a same-site path (`/app` by default). The address check
   asks your own site (authenticated `wp/v2/pages?slug=`) whether the address is
   free, already used by another page, or already contains the app component.
3. **Page template** — `minimal`, `showcase` or `editorial` (visual cards).
4. **Preview** — the shared Site Preview renders the draft page component inside
   the framed page, so you see it with your own theme.
5. **Create page** opens a confirmation that says exactly what will be created:
   one **draft** page containing the landing shortcode. Nothing is written before
   that confirmation. **Connect existing page** stores the address of a page you
   already published.
6. Publish the page (the screen offers **Publish page** when the REST answer
   allows it) and then publish the app.

## Lifecycle states

The screen always states one of them, in plain words:

| State | Meaning and next action |
| --- | --- |
| Not created | Enabled, but no page is connected yet → Create page / Connect existing page |
| Draft page | The page exists but is not published → Open page editor / Publish page |
| Published | The page answers and contains the component → Visit / Copy link / Share QR |
| Missing or deleted | The stored page no longer exists → create or connect another page |
| Address used by another page | Pick a free address |
| Page lacks the app component | Add the shortcode/block to that page |
| Feature off | Nothing is added to the site |

The *Published* state is verified in your browser (an anonymous same-origin GET
that must answer 200 with the final address unchanged), because the plugin has no
`posts:read` permission and cannot look the page up on the server. See
[Security](../security.md#the-landing-destination-check-is-a-browser-side-guard).

## Customize

Behind the `Customize` disclosure: headline, intro, long description, highlights
(`Add highlight`), FAQ (`Add question`) and a support link (https, same-origin,
or one strict `mailto:` address). Empty rows are never rendered: you add only
what you want. The published page sets its own text and background colours, so a
host theme's heading colours cannot make it unreadable.

## Placement

The same page component is rendered by:

* the `[pursae_web_app_landing]` shortcode,
* the **Web App Landing Page** editor block,
* the **Web App Landing Page** builder widget,
* the page you created here (which contains the shortcode).

The QR code can point at this page once it is verified published
([QR code](qr-code.md)).

## Stored shape and limits

The landing section is stored in the Studio option (`landing`), unchanged from
rc.3 except for the fields this screen always had. The plugin never edits a page
it did not create; connecting an existing page only stores its address.
