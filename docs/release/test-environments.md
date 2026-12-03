# Reproducing the release checks

Tested on 2026-12-03: official Linux amd64 Pursae v0.6.6 (verified release checksum), PostgreSQL 17, Go 1.27.4, Node 24.22.1, Python 3.14, Chromium 158.0.8127.88. This run used the plugin Git repository at commit `1538d16` as its base plus the rc.2 changes under review (the commit/tag/dirty fields in `docs/release/rc2/provenance.json` are authoritative for any artifact). Check out upstream SDK `v0.6.6` / `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` for builds. The signed v0.6.5 binary rejected rc.1 because the manifest declares its v0.6.6 minimum; the v0.6.6 build is the supported environment verified here, not evidence of compatibility with arbitrary newer versions.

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

## Machine-generated rc.2 evidence

Each recorded value is read from a real command, a real file or a real artifact;
none of the reports below is typed by hand, and each target aborts instead of
writing a report when its input is missing or does not verify.

```sh
# docs/release/rc2/provenance.json: plugin commit/tag/dirty flag, upstream SDK
# ref+commit, git tree id, git-archive and working-tree checksums, wasm and
# package sha256+size, signature content digest, per-asset sha256, toolchain and
# build flags, host, UTC time, signing-key fingerprint labelled "test key"
make provenance PUBLIC_KEY=/path/to/dev.pub

# docs/release/rc2/test-results.json: runs `go test -json ./...` and
# `node --test --test-reporter=tap tests/*.test.mjs`, parses their output, then
# parses every docs/release/rc2/evidence/*.log for pass/fail counts
make report-tests
```

`test-results.json` separates three kinds of number, because they are not
interchangeable: `harness_checks` (assertions, pages, scenarios and fields parsed
from a log), `harness_exit_code_only_runs` (harnesses that print no countable
result — their only evidence is the process exit code) and `waived`. A run is
waived **only** by naming it in `docs/release/rc2/waivers.json` with a reason; a
sidecar cannot waive itself, an extra key in a sidecar is a hard error, and a
waiver that names no recorded run is a hard error too. Waived runs stay visible
but never count as passing. Any other failing run makes `make report-tests` exit
non-zero.

Harness runs are recorded with `scripts/run-evidence.sh`, which writes
`docs/release/rc2/evidence/<name>.log` (stdout+stderr, with password values,
`Cookie`/`Set-Cookie` headers and password/nonce form fields replaced by
`[redacted]`) and `<name>.result.json` (exact command, UTC start/end, observed
exit code). The fixture `env` file is never copied into the repository.

```sh
fixture=$(bash tests/release/fixture.sh start)
source "$fixture/env"
bash scripts/run-evidence.sh live-standard python3 tests/live.py
bash scripts/run-evidence.sh admin-browser node tests/admin-browser.mjs   # fresh fixture
```

Two further harnesses exist for the rc.2 evidence set:

```sh
# 100 draft saves, 75 draft edits + publications, 25 withdraw/republish cycles
# and 270 concurrent public reads, then one core cache flush before the reads
python3 tests/release/stress.py

# capture/compare the stored option, identity, draft, live manifest and served
# media across a package swap (used for rc.1 -> rc.2 -> rc.1 -> rc.2)
python3 tests/release/upgrade_rollback.py capture /tmp/state-a.json
python3 tests/release/upgrade_rollback.py compare /tmp/state-a.json /tmp/state-b.json
python3 tests/release/upgrade_rollback.py replaced-media-publish /tmp/replacement-192.png
```

The upgrade/rollback procedure itself is CLI/package work on a disposable
fixture, wrapped by `scripts/swap-package.sh` (`FIXTURE`, `RC_TARGET`, `FORCE=1`
for an older version or a changed signer): it prints the plugin's `status` and
`version` **before** deactivating (the plugin must already be active), then
`pursae plugin deactivate`, `pursae plugin install <zip>`, `pursae plugin
activate --grant=…`, restart the server and `pursae cache flush`.

Deliberate negative runs are kept out of the parsed evidence: the SDK guard
(wrong commit, dirty checkout, missing directory, wrong `go.work`) is in
`docs/release/rc2/evidence/sdk-guard/`, the package-overwrite guard in
`docs/release/rc2/evidence/package-guard/`, each with a `README.md` and one log
per case. The subdirectory probe is a normal recorded run:

```sh
# points the fixture's home option at /sub, requests the public page, the admin
# page and uploads under that prefix, then restores the previous home
bash tests/release/subdirectory_probe.sh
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

The proxy harness is `tests/release/reverse_proxy.py`: keep it and the origin on loopback and provision `https://localhost:18443` with a localhost SAN leaf certified by a local test CA. Trust the test CA in the isolated Chromium profile; never use certificate bypass flags. Two practical notes from the rc.2 run: the leaf needs `subjectKeyIdentifier` **and** `authorityKeyIdentifier` extensions, otherwise OpenSSL 3 refuses it in `curl`/`urllib` (`Missing Authority Key Identifier`) even though Chromium accepts it; and Chromium's Linux trust store is NSS, so trusting the CA in a disposable `HOME` (`certutil -N -d sql:$HOME/.pki/nssdb --empty-password`, then `certutil -A -n <name> -t C,, -d sql:$HOME/.pki/nssdb -i ca.pem`, `HOME=/tmp/tlshome chromium …`) leaves the real user and system trust stores untouched. Configure the disposable Pursae host on `127.0.0.1:18833` with `PURSAE_SITE_URL=https://localhost:18443` (forwarded protocol and host by the proxy), and install the same candidate ZIP and seeded assets. Supply `--mode /private/fixture/mode.json --cert /private/fixture/server.pem --key /private/fixture/server.key` to the proxy. For Chromium set `PWA_CDP_URL` and on the runner set `PWA_TEST_URL`, `PWA_PROXY_MODE`, `PWA_WRONG_ICON` (known 192 px PNG), test account and `node tests/release/live_matrix.mjs`. For the cache-recovery extension the runner explicitly requires `PWA_PROXY_RECOVERY=1`, a disposable socket under `/tmp/pursae-*`, a DB named `pwa_beta_tls`, the private CLI environment, and `PWA_TEST_IMAGES` with `icon512.png`.

The real Pursae-only cache variant uses the clean fixture’s normal warmed HTML after `tests/live.py`, sets `PWA_STOCK_CACHE_ONLY=1` and `PWA_PROXY_MODE` to a scratch JSON path inside it, and runs the same browser driver. This is the one scenario that uses the actual core `cache flush` command directly. The plugin itself never purges anything.

Native installation must be tested separately; the real desktop and emulator screenshots here came from browser-owned UI via X11 input/ADB, not the admin simulation or headless CDP.
