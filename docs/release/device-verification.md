# Native installation verification

Evidence images are in \`evidence/\`. "Native" below means UI drawn by the browser, not the plugin's simulated preview.

## Desktop Chromium — PASS (real desktop browser)

Chromium 158.0.8127.88 on Xwayland (:97), headed, fresh profile, loopback HTTP fixture with the exact final rc.1 ZIP, pnpm network available.

1. Open \`http://localhost:18829/\`; one \`rel="manifest"\` link, app config published.
2. Browser-owned install icon → native **Install app** dialog showing icon, **Pursae Test App**, domain, description and screenshot (\`desktop-native-install.png\`).
3. Confirm Install → native **Successfully installed** confirmation (\`desktop-install-confirmed.png\`).
4. Open in app → standalone window titled Pursae Test App, no address bar, configured start page loaded (\`desktop-standalone.png\`).
5. Close the browser and relaunch the installed app from the exact final profile → standalone window returned with the configured homepage; CDP reported \`display-mode: standalone\` true (\`desktop-relaunch-standalone.png\`).
6. Uninstall → native "Uninstall app?" confirmation (\`desktop-uninstall.png\`), then app resources removed.

## Android Chrome — PASS — EMULATOR (rich UI only)

Chrome **145.0.7632.218**, Android 17 / API 37 (Play Store x86_64 image), read-only emulator, ADB reverse to the local fixture, exact final rc.1 ZIP.

- Site's own **Install app** button opens Chrome's native bottom sheet with icon, **Pursae Test App**, URL, description and the 720×1280 mobile screenshot (\`android-emulator-rich.png\`).
- The browser menu also offers "Install and create shortcut".
- This proves the richer install metadata reaches a real Android Chrome build. It is **not physical-device verification** and no APK/WebAPK installation was completed; the emulator image is read-only and the install row was not asserted as a finished launcher app. Android packaging/WebAPK minting was not validated.

## iOS / iPadOS — BLOCKED

No physical iPhone/iPad and no iOS simulator on this Linux host. \`idevice_id -l\` could not retrieve a device list. No claim is made about Share → Add to Home Screen, Apple touch icon, home-screen appearance or standalone launch. Desktop Safari and Playwright WebKit are not substitutes.

## Not tested

Edge, Samsung Internet, Firefox, macOS Safari, Bare Browser (exact product/version unknown), in-app browsers. Their intended guidance is documented but not verified.

## Reproducing

Follow [test environments](test-environments.md), use a disposable site and browser profile, install the exact signed package, and interact with the browser UI. Do not bypass HTTPS/certificate errors. The Android emulator is only useful as supplementary Android Chrome evidence.
