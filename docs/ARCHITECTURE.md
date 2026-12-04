# Architecture

> This is the rc.1/alpha architecture record. The Web App Studio architecture and
> its final rc.3 status are in [studio/ARCHITECTURE.md](studio/ARCHITECTURE.md).

## Stock Pursae: installation-only (Option A)

The signed Wasm plugin uses only public v0.6.6 SDK methods. The admin writes one versioned, scoped option containing separate draft and published snapshots; the first published ID is locked across edits and unpublishing. Alpha.2 acquires same-origin Media Library URLs through inline file uploads to Pursae Media REST; alpha.1 used a native settings page, whose saved draft selections are migrated. A typed compiler normalizes paths and constructs a JSON manifest. The stable plugin REST URL is unauthenticated by design and responds with revalidation headers. There is no dependency on theme edits when a theme renders the core head.

The manifest exposes public app identity and explicitly selected media, not the draft or arbitrary site options. Frontend CSS/JS ship in the package, use core-managed CSP nonces, and do not fetch screenshots or poll. A single listener handles every rendered shortcode or dynamic block; it calls the captured browser prompt at most once per event and only from a click. The fallback is clearly a help dialog; it is not a simulation of the native installation UI. Web Builder widget registration exists; the v0.6.6 widget panel does not expose such widgets.

Pursae's global page cache does not automatically invalidate on custom admin option writes. A cached page can omit a newly published manifest or temporarily point at an unpublished 404 until purged. The UI and installation guide report this explicitly. Draft image settings changes don't affect the published snapshot. An existing site icon takes precedence over the optional Apple icon if it already generates an Apple touch icon.

## Separate core candidate: offline fallback (Option B)

[`patches/pursae-v0.6.6-offline-worker.patch`](../patches/pursae-v0.6.6-offline-worker.patch) is for review on commit `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`, **not applied to the distributed plugin or upstream**. No patch is required for the installation-only alpha.

The candidate adds a single namespaced root route, `/pursae-plugin-offline-worker.js`. The operator selects an exact provider slug with `PURSAE_OFFLINE_WORKER_PLUGIN`. That active provider must declare and be explicitly granted the new dangerous `pwa:offline` permission. Unset, disabled, missing, uninstalled, or ungranted providers receive a core-owned retirement script at the same URL, never a plugin-provided worker file. The root path needs no `Service-Worker-Allowed` override. Fixed JS MIME, `no-store`, `nosniff`, restrictive worker CSP, no application-supplied headers, no dynamic response code, no service worker imports, and no Cache Storage access. It reserves a new core path; review route conflicts and upgrade policy before merging.

The only network interception in the candidate is a same-origin, query-free GET navigation to `/`; network failure gets a generic offline document. No intercept for admin, REST, commerce paths or assets. No assets/pages cached. The retirement script unregisters only its own registration when the browser consumes an update; it neither reloads tabs nor uninstalls an app from a device. Keep the retirement URL available over HTTPS for clients returning later.

The production plugin does **not** wire this worker. Before adding installation code, verify exact origin/scope, inspect all existing registrations for overlapping scopes and abort even on a just-discovered conflict. Never replace an unrelated registration. Further review is needed for ownership races, reverse-proxy and subdirectory handling, branded offline content, operator rollout and removal, and any explicitly public caching policy. A full-site scope can see requests across the origin; do not open the API to arbitrary plugin JS or headers to solve this.
