# Compatibility

> This is the rc.1/alpha capability matrix, kept as a historical record. The
> rc.3 capability-based summary (with owner-reported rc.2 device results) is
> [browser-compatibility.md](browser-compatibility.md).

**Verified host:** official Pursae v0.6.6/Linux amd64 (rc.1 requires 0.6.6; v0.6.5 correctly rejected it), PostgreSQL 17, bundled default theme and a custom `.Head` theme, Pursae Cache on, loopback HTTP and a loopback HTTPS reverse proxy, and Pursae CSP mode Enforce. Browser-owned installation was observed in real desktop Chromium 158 under Xwayland and in Chrome 145 on an Android API 37 emulator. Headless Chromium diagnostics and the emulator are not physical-device evidence.

| Client | Intended behavior | Evidence |
| --- | --- | --- |
| Chromium Desktop / Edge | If this session receives the install event, request the native dialog on click; otherwise browser menu guidance | Chromium 158 manifest and installability diagnostics passed; desktop native install dialog and Edge pending |
| Chrome on Android | Browser controls richer mobile dialog from description + narrow screenshot; web.dev: at most 8 screenshots shown across the whole manifest | Metadata verified; physical-device dialog pending |
| Samsung Internet | Use captured event if offered; Android menu guidance otherwise | Not tested |
| iOS / iPadOS Safari | Manual Share → Add to Home Screen on supported versions; no forced prompt | Not tested |
| macOS Safari | Manual File → Add to Dock on supported versions | Not tested |
| Firefox | Normal site; menu guidance if platform supports installation | Not tested |
| In-app browsers | Best-effort recognition of common UA markers, with normal browser instructions | Not tested on physical devices |

Browser support can vary by OS, settings, policy, engagement, device/browser versions and already-installed state. The lack of a prompt does not imply any one cause. No Browser UI, screenshots or browser prompt acceptance rates are promised.

Pursae Editor registers a dynamic block. Web Builder's server registration is available but its edit panel does not list external widgets at this version. A custom theme must render `.Head`; external duplicate manifests outside the core head cannot be removed safely and the button controller disables itself when it sees multiple manifest links. Custom themes, Web Builder published designs, CDN/Commerce/SEO/Multi Language/Maintenance combinations, production HTTPS, forwarded origins and subdirectory installs require separate verification. The app currently has one public manifest language; the administration and visitor help are available in English and Turkish, and browser help follows HTML language.
