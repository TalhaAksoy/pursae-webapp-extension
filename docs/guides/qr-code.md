# QR Code Generator

**Where:** Web App → Promote → **QR code** (`?step=9`, also `?tab=qr`).

## What it does

Generates a scannable code that opens the app. The code is produced **in Go at
publish time** from the absolute target URL and the published settings, stored as
an SVG artifact in the Studio option, and inlined by:

* the `[pursae_web_app_qr]` shortcode,
* the **Web App QR Code** editor block,
* the **Web App QR Code** builder widget,
* the landing page's optional QR slot.

The encoder is a vendored copy of **`rsc.io/qr` v0.2.0** (BSD-3-Clause) under
`internal/qr/`; provenance, upstream tests and modifications are recorded in
`internal/qr/NOTICE` and `internal/qr/UPSTREAM-README.md`. No new Go module
dependency and no third-party service is involved.

## Enable and configure

1. Open **Promote → QR code**.
2. Enable the module and choose the error-correction level (`L`, `M`, `Q`, `H`;
   default `M`), foreground/background colours, size preset, quiet zone and
   whether a logo is reserved in the centre.
3. Choose the target: the site home or the published landing page.
4. Save the draft, then **Publish**. Publishing generates and verifies the
   artifact; the target URL is computed from the site's own address at that
   moment.

**Logo forces level H** and reserves at most 20 % of the symbol. Quiet zone ≥ 4
modules, contrast ≥ 4.5:1, and the foreground must be darker than the background.
Export SVG/PNG (or copy the URL/SVG) in the browser from the **published**
artifact; exports happen client-side.

## Safety

The public SVG is assembled by the plugin, never from administrator-supplied
markup: `internal/qr` emits only a fixed grammar (`svg`, `path`, `rect`, `g`,
`title` with no event attributes or external references), and
`internal/qr.Allowed` + `Verify` re-encode the stored URL and compare the matrix
before anything is inlined. Internationalised hosts are Punycode-encoded
(RFC 3492) without a dependency. See [security](../security.md).

## Mode and warnings

* If the landing page is disabled or not publishable, a landing-targeted code
  falls back to the site home and the admin says so.
* The Dashboard keeps a durable warning when the site's home address no longer
  matches the address the published code was generated for; re-publish to
  regenerate.
* `qr.css` (287 B) is requested only on pages that render `.pwa-qr`.

## Verification

Go tests check determinism, the output grammar, the matrix, the logo/level rule,
IDN vectors, and decode a generated code with `zbarimg` (a different
implementation). The Phase 5 browser harness downloads the exported SVG/PNG
through the UI and decodes every file again with `zbarimg`.

## Related

[Landing Page](landing-page.md) · [docs/studio/phase5.md](../studio/phase5.md) ·
[security](../security.md)
