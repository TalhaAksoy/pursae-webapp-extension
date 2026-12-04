# Security audit — 2026-12-03

> rc.3 keeps this rc.2 record. The current, per-module threat model is
> [docs/security.md](../security.md).

## Permission inventory

| Permission | Reason | Residual risk |
| --- | --- | --- |
| `admin:pages` | Web App page; core nonce + `manage_options` plus callback capability check | Admin-only surface |
| `admin:scripts` | Inline media picker, uploads, previews, live check; assets load on every admin screen | **Equivalent to administrator session control**; core loads plugin admin JS globally, scripts exit outside the Web App screen |
| `content:filter` | `wp_head`, shortcode, dynamic block, front script enqueue | Filter output otherwise KSES-filtered |
| `content:html` | Required by Pursae to keep literal `<link rel="manifest">` in the head and enqueue the packaged front script | **Equivalent to site control**; only the packaged nonce-aware script is added, no admin-supplied JS field |
| `options:read`/`options:write` | Public defaults and plugin-scoped versioned state | Secrets/other options are not readable or writable; own namespace only |
| `rest:routes` | One read-only public manifest route | No write route; anonymous JSON |
| `blocks:register`, `builder:widgets` | Shared install control | Content output is static markup |

No outbound HTTP (no SSRF surface), posts, users, mail, cron, commerce or telemetry permission. No `pwa:offline`.

## Verified controls and fixes

- Admin writes require core CSRF nonce, `manage_options`, and a saved-state revision. The revision check rejects stale forms instead of silently overwriting newer state; it is not a distributed compare-and-swap. A dedicated Go regression test now covers rejection and unchanged persistence.
- All user strings are escaped; JSON manifest is typed; frontend prompts use `textContent` and safe same-origin upload paths. The HTML parser is inert and cannot execute scripts or load subresources. Live requests are anonymous, same-origin, redirect-refusing, bounded and limited to snapshot data. No arbitrary URL or Authorization/Cookie forwarding.
- Path/URL validation rejects protocol-relative/unsafe schemes, credentials, query tokens, fragments, dot segments and non-upload paths. Images are file-type checked and, in the live check, header-dimension checked before decode; count/byte/deadline limits apply.
- Package verification rejected wrong key, corrupt archive, flipped signature, tampered asset, tampered wasm and missing manifest (7 cases). `govulncheck` (v1.10.0, Go 1.27.4) reports **No vulnerabilities found**.
- Anonymous and subscriber access to the admin page is denied in real-host tests; publication requires capability. Media writes use the current administrator's core REST capability and nonce, not a plugin upload endpoint.
- Independent review found no P0/P1 after the test gap was closed. Automated axe-core 4.10.3 audits of all six screens report **0 violations**; this is not a screen-reader audit.

## Findings / residual risk

No unresolved confirmed critical or high vulnerability found in the tested scope.

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| S-1 | Medium (accepted product risk) | `content:html` and `admin:scripts` are powerful; without them the install link/controller or upload/preview UI does not work | Documented; grant only to a trusted signed package. Missing `content:html` is now detectable via the live check as "no public manifest link" |
| S-2 | Low | A Media Library file that Pursae served with a cache-buster `?v=` is rejected because query URLs are disallowed; the save error then calls a valid icon invalid | Documented as a known limitation; safe validation retained rather than accepting query-capable URLs |
| S-3 | Low | Multi-instance concurrent admins are last-write-wins; stale form guard protects stale tabs but not simultaneous first submits | Not a distributed CAS; noted in architecture/limitations |
| S-4 | Low | Live check can be answered by the administrator's own browser cache | Copy names browser cache and gives manual recovery; no claim of a fresh origin observation |
| S-5 | Informational | Admin assets (~25.5 KB gzip including the check) load on all admin screens once `admin:scripts` is granted | Early return outside the plugin page; documented performance limitation |

Not covered: commercial CDN, production reverse proxies, a formal pentest, all hostile PHP-free custom themes, WebAssembly runtime vulnerabilities inside Pursae, or physical-device data. No sandbox or CSP restriction was weakened.
