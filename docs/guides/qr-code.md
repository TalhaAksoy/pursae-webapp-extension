# QR code

**Where:** Web App → **Share & Promote** → **QR code**
(`?tab=share&feature=qr`; the historical `?step=9` / `?tab=qr` deep links land
here).

## What it does

Generates a scannable code that opens your site, your app download page or
another validated page on your site. The code is produced **in Go** — for the
draft preview and for the published artifact by the same generator and the same
`qr.Verified` gate — stored as an SVG artifact in the Studio option and inlined
by the `[pursae_web_app_qr]` shortcode, the **Web App QR Code** editor block, the
builder widget and the landing page's optional QR slot.

The encoder is a vendored copy of **`rsc.io/qr` v0.2.0** (BSD-3-Clause) under
`internal/qr/`; provenance and upstream tests are in `internal/qr/NOTICE`. No new
Go module dependency and no third-party service is involved.

## Destination

| Destination | Stored value | What is encoded |
| --- | --- | --- |
| **My website** | `qr.target = "home"` | The absolute website home |
| **My app download page** | `qr.target = "landing"` | The published landing page; falls back to the home page (with a notice) when that page is not enabled and valid |
| **Another page on my site** | `qr.target = "page"` + `qr.page_path = "/contact/"` | That same-site path |

For **Another page on my site** you can pick one of your pages or type the path.
The path must be a same-site path that starts with `/`; the server refuses to
encode anything else (the field is reported instead), so a code is never written
for an address the server cannot vouch for. Before the code can be published, the
Publish screen's live check loads the address once, anonymously, and requires a
normal 200 answer with the final address unchanged — the same browser-side check
the download page destination gets. That check is a UI guard, not server
enforcement ([Security](../security.md#the-landing-destination-check-is-a-browser-side-guard)).

## The preview and the downloads

The draft code is generated without publishing anything and is always real and
scannable (it carries `qr.Verified`). It is labelled **"Draft — not on your site
yet"** and comes with one primary download group: **Download PNG**,
**Download SVG** and **Copy link**.

The published code is summarised in one line — "Your site shows: <address> ·
Level M". A second download group appears **only when the published pattern
differs from the draft** (for example after you changed the colours but have not
published yet); it is then a single compact **Download published code** menu, so
two identical sets of buttons are never shown at once.

## Style

* Error correction level `L`, `M` (default), `Q`, `H`; a logo forces `H`.
* Code colour and background colour, with a live contrast check (≥ 4.5:1 and a
  darker foreground).
* An optional app icon drawn into a reserved square **at export time** from your
  own published icon; it is never stored inside the SVG.
* Advanced: PNG export size (256/512/1024/2048) and quiet zone (4–10 modules).

## Placement

Creating a QR code does not put it on your site by itself. The screen lists the
four placements:

* **On the app download page** — the landing page's optional QR slot.
* **Inside a page** — choose a page, preview it, confirm; the shortcode is
  appended through the authenticated REST API and a page that already has it is
  refused.
* **Editor block** — the *Web App QR Code* block.
* **Shortcode** — `[pursae_web_app_qr]`.

## Rollback note

`qr.target = "page"` and `qr.page_path` are RC.5 additions. rc.4 does not know
the value `page`: after a rollback its screen reports the field as invalid and
its next publish resolves the target to the website home — the address its own
radio card shows as selected. The stored artifact keeps working until then, so a
rollback never renders a broken code. Details and the frozen compatibility test:
[Upgrade and rollback](../release/upgrade-and-rollback.md#qr-page-destination).
