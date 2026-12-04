# Pursae Web App

A Pursae plugin that publishes an installable web app: identity, icons,
screenshots, a web app manifest, an accessible install button and an optional
**Web App Studio** with five opt-in modules.

The plugin is distributed as a signed package (`dist/pursae-web-app-<version>.zip`
for the current candidate, `<version>` in `plugin.json`). It targets Pursae
**v0.6.6** and registers no service worker, caches no visitor content and sends
no telemetry.

## What it does

The core (available since rc.1) configures the application identity and metadata,
publishes the manifest, prints the manifest link, renders the install shortcode /
block / builder widget and offers a Publish-tab live check for the public HTML,
manifest, cached responses and images.

**Web App Studio** (rc.3) adds five modules that stay off until the administrator
enables and publishes them:

| Module | What it adds |
| --- | --- |
| [Installation Designer](guides/installation-designer.md) | Five templates for the install interface, shown only from the site's own install link; complements the browser's install prompt. |
| [Screenshot Designer](guides/screenshot-designer.md) | Composes phone/desktop marketing screenshots on a canvas and saves them to the Media Library. |
| [Landing Page](guides/landing-page.md) | An app landing page rendered by the shortcode, editor block and builder widget (three templates, benefits, FAQ, QR slot). |
| [QR Code Generator](guides/qr-code.md) | A deterministic QR code generated in Go at publish time and inlined as SVG; SVG/PNG export. |
| [Smart Install Banner](guides/smart-banner.md) | An opt-in, rule-based, dismissible install invitation in five placements. |

With every Studio module off, the public output is byte-identical to rc.2 and the
public page still loads exactly `install.js` + `install.css`. The Studio adds no
permission, hook or REST route; it stores its data in its own plugin option. See
[security](security.md) for the permission inventory and threat model.

## Install and upgrade

See [docs/INSTALLATION.md](INSTALLATION.md). The current candidate is signed with
a **disposable test key** and is not a distribution build.

## Other documentation

- [Browser compatibility](browser-compatibility.md) — capability-based, with
  owner-reported rc.2 device results.
- [Accessibility](accessibility.md) — what is tested automatically and by
  keyboard harness, and what is not tested.
- [Security](security.md) — permissions, CSP, SVG safety and storage.
- [Upgrade and rollback](release/upgrade-and-rollback.md),
  [known limitations](release/known-limitations.md).
- [Studio architecture](studio/ARCHITECTURE.md) and the phase records
  (`docs/studio/phase1.md` … `phase7.md`).
- Release evidence and reproducible-build tooling: `docs/release/`.

`content:html` is equivalent to site control and is required by Pursae to emit
the manifest link and enqueue the packaged front script; `admin:scripts` is
required for the admin controls. Grant both only to a trusted signed package.
