# Browser and device verification

> rc.3 keeps this record as the version-specific evidence. The current,
> capability-based summary is [docs/browser-compatibility.md](../browser-compatibility.md).

Test date 2026-12-03. All sites are local disposable Pursae fixtures; no production or CDN site was touched. "Native UI" means a browser-owned surface, not the plugin's simulated preview. Screenshots are in `evidence/`.

| Environment | Version / mode | Manifest discovery | Native UI | Richer metadata | Launch / standalone | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Desktop Chromium, Xwayland, loopback HTTP | 158.0.8127.88, headed | Pass: one link and CDP manifest parse | Pass: native "Install app" dialog (`desktop-native-install.png`) | Name, icon, description, mobile/desktop image | Pass: "Successfully installed", standalone window, separate-process relaunch (`desktop-relaunch-standalone.png`) and uninstall exercised (`desktop-standalone.png`, `desktop-uninstall.png`) | PASS — REAL DESKTOP BROWSER |
| Headless Chromium | 158, same fixture | Pass; unique link, CORS/CSP Enforce, no worker | Not attempted | Installability diagnostics with 0 errors | Not OS-level install evidence | PASS — AUTOMATED WEB CHECK |
| Chrome, Android emulator | 145.0.7632.218 on Android 17 / API 37, x86_64, Play Store image | Pass | Pass: Chrome bottom sheet titled "Install this app" with Install button (`android-emulator-rich.png`) | Name "Pursae Test App", description and 720×1280 screenshot shown | Native package installation was not completed; emulator is read-only remote evidence | PASS — EMULATOR (rich install UI only) |
| Chromium mobile viewport 390 px | 158 | Pass | Simulated viewport only | n/a | n/a | PASS — AUTOMATED WEB CHECK (not Android) |
| Microsoft Edge | not installed | — | — | — | — | NOT TESTED |
| Samsung Internet | unavailable | — | — | — | — | NOT TESTED |
| iOS / iPadOS Safari | no physical device; Linux host | — | — | — | — | BLOCKED |
| macOS Safari | unavailable | — | — | — | — | NOT TESTED |
| Firefox | not installed | — | — | — | — | NOT TESTED |
| Bare Browser | product/version not identified | — | — | — | — | NOT TESTED |

The Android emulator run is **not physical-device verification**. iOS home-screen installation remains externally blocked. Browser support depends on version, OS policy, engagement and existing installation state, and a successful manifest parse is not proof of installability. See [test environments](test-environments.md) and [the report](BETA_RELEASE_REPORT.md).
