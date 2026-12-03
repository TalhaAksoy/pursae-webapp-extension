# Reproducing the release checks

Tested on 2026-12-03: official Linux amd64 Pursae v0.6.6 (verified release checksum), PostgreSQL 17, Go 1.27.4, Node 24.22.1, Python 3.14, Chromium 158.0.8127.88. The project directory has no Git metadata. Check out upstream SDK `v0.6.6` / `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` for builds. The signed v0.6.5 binary rejected rc.1 because the manifest declares its v0.6.6 minimum; the v0.6.6 build is the supported environment verified here, not evidence of compatibility with arbitrary newer versions.

| Environment | Provisioned variant | Evidence |
| --- | --- | --- |
| A | Clean database, signed rc.1, stock default theme, CSP Enforce, loopback HTTP | `evidence/final-standard.log`, `final-admin.log`, `final-browser.log` |
| B | Separate database, PHP-free custom theme rendering `.Head`, static front page, menu and secondary public page, seeded images | `evidence/final-matrix.jsonl`; public link checked on both pages. SEO, Security and Commerce were active for a separate public smoke only. |
| C | Real Pursae Cache, pre-warmed homepage and controlled flush | `evidence/final-stock-cache.jsonl`; manual same-URL recovery, no cache bypass. |
| D | HTTPS loopback reverse proxy with independent public HTML and manifest caches and controllable HTTP faults | `evidence/final-matrix.jsonl`. Temporary CA trusted only by a disposable Chromium profile and by curl/Python, not system-wide. Not a commercial CDN test. |
| E | Actual signed alpha.5, published plus separately edited draft, media; upgrade → forced older ZIP rollback → candidate reinstall | State and manifest byte comparison, [release report](BETA_RELEASE_REPORT.md). |

## Automated build and package checks

```sh
make setup PURSAE_SOURCE=/path/to/pursae-v0.6.6
make verify-beta PURSAE=/path/to/pursae SIGNING_KEY=/private/path/dev.key PUBLIC_KEY=/path/to/dev.pub
```

## Isolated real host and browser

Only run these on a disposable database/profile. `tests/release/fixture.sh` creates a private temporary PostgreSQL Unix socket, data, settings and test login. It returns just the fixture directory; `env` contains test credentials and must not be published. It requires absolute or resolvable `PURSAE`, `PG_BIN`, `PACKAGE`, `PUBLIC_KEY`; set distinct `PWA_PORT` and `PWA_PGPORT` for parallel fixtures. Start a fresh Chromium CDP profile without browser security overrides.

```sh
fixture=$(bash tests/release/fixture.sh start)
source "$fixture/env"
python tests/live.py           # clean published-state prerequisite; use a separate fresh fixture for admin-browser
node tests/admin-browser.mjs   # requires a fresh fixture; optionally set PWA_CDP_URL
# Run after publishing and clearing any fixture cache:
PWA_TEST_URL="$PWA_TEST_URL/" node tests/browser.mjs
AXE_SOURCE=/path/to/axe-core-4.10.3/axe.min.js node tests/release/axe.mjs
PWA_VISUAL_DIR=/private/test-results node tests/admin-visual.mjs after
bash tests/release/fixture.sh stop "$fixture"
```

The proxy harness is `tests/release/reverse_proxy.py`: keep it and the origin on loopback and provision `https://localhost:18443` with a localhost SAN leaf certified by a local test CA. Trust the test CA in the isolated Chromium profile; never use certificate bypass flags. Configure the disposable Pursae host on `127.0.0.1:18833` with `PURSAE_SITE_URL=https://localhost:18443` (forwarded protocol and host by the proxy), and install the same candidate ZIP and seeded assets. Supply `--mode /private/fixture/mode.json --cert /private/fixture/server.pem --key /private/fixture/server.key` to the proxy. For Chromium set `PWA_CDP_URL` and on the runner set `PWA_TEST_URL`, `PWA_PROXY_MODE`, `PWA_WRONG_ICON` (known 192 px PNG), test account and `node tests/release/live_matrix.mjs`. For the cache-recovery extension the runner explicitly requires `PWA_PROXY_RECOVERY=1`, a disposable socket under `/tmp/pursae-*`, a DB named `pwa_beta_tls`, the private CLI environment, and `PWA_TEST_IMAGES` with `icon512.png`.

The real Pursae-only cache variant uses the clean fixture’s normal warmed HTML after `tests/live.py`, sets `PWA_STOCK_CACHE_ONLY=1` and `PWA_PROXY_MODE` to a scratch JSON path inside it, and runs the same browser driver. This is the one scenario that uses the actual core `cache flush` command directly. The plugin itself never purges anything.

Native installation must be tested separately; the real desktop and emulator screenshots here came from browser-owned UI via X11 input/ADB, not the admin simulation or headless CDP.
