# Security

| Permission | Why it is requested |
| --- | --- |
| `admin:pages` | Dedicated setup/dashboard; core verifies the nonce and `manage_options`, and the callback checks the capability again |
| `admin:scripts` | In alpha.2, the scoped admin assets power inline media uploads, tabs' interactive elements and previews. Pursae enqueues admin assets globally; the code checks the Web App page before running. This permission is equivalent to site control; grant only to trusted packages. |
| `options:read`, `options:write` | Public defaults and plugin-scoped, versioned configuration |
| `rest:routes` | One read-only public manifest endpoint, no write routes |
| `content:filter` | Head filter, packaged assets, shortcode |
| `content:html` | Required to preserve the literal manifest link in the head and enqueue the packaged frontend script; **equivalent to site control** for a logged-in administrator |
| `blocks:register`, `builder:widgets` | Shared install control for supported editor surfaces |

No outbound HTTP host permission, access to users, posts, commerce data, or telemetry. The Web App admin UI uploads through Pursae’s built-in same-origin Media REST endpoint using a fresh session nonce and the administrator’s existing capability; the plugin adds no upload route. The production ZIP does not declare `pwa:offline`. There is no worker registration, fetch interception or client Cache Storage use in the alpha; website and login, admin, account, order and checkout responses are not cached by this plugin.

Admin strings are HTML-escaped, manifest data is encoded with Go JSON, and browser guidance uses `textContent`. The server never performs a request to an input URL. Local path, upload prefix, same-origin media, file extension, dimensions, per-group bounds and aspect ratio are checked. Protocol-relative URLs, private query tokens, dot segments, unsafe schemes and encoded path confusion are rejected. Shortcut/app scope URLs are explicit local paths only. The inline upload UI checks PNG/JPEG headers and dimensions, then verifies the metadata returned by Pursae Media REST. The Wasm save callback validates configuration, not attachment bytes; do not treat imported or migrated media as independently reverified. Sandbox/CSRF/CSP restrictions are unchanged.

Release ZIP signatures authenticate the publisher, not the safety of code. Use a trusted signing key and verify it out of band; only grant the permissions to packages you trust. Alpha verification did not include a formal independent audit or every tampering, shared device, reverse proxy and commerce integration scenario. No security or production-readiness guarantee is made.
