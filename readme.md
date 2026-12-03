# Pursae Web App

Installation-only beta candidate for Pursae v0.6.6. Configure your app identity, icons and screenshots, publish web-app metadata, and check the public HTML, manifest, cached responses and image metadata from the Publish tab. Includes a tabbed admin UI, inline drag-and-drop uploads, a shared frontend install controller, and manual installation guidance.

The plugin does not register workers or cache visitor content. `content:html` is equivalent to site control and is required by Pursae to emit the manifest link and enqueue the packaged installation controller; grant it only to a trusted package. `admin:scripts` is also required for the admin upload controls and preview. Both permissions are powerful; grant them only to trusted packages. See the source distribution's `docs/` for installation, security and verification limitations; physical-device installation and distribution signing are still pending independent verification.
