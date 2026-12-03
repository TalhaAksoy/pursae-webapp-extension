# RC.2 build environment

Verified on 2026-12-03 on Linux amd64 against plugin source `2adf4d5`
(`Live check fresh pass, Media Library ?v= support, identity docs`) and upstream
Pursae `v0.6.6`. The toolchain rules below come from `go.mod`, upstream
`../pursae/go.mod` and the official Pursae CLI source, not from this machine's
local setup.

## Toolchain matrix

| Component | Minimum | Recommended / release | Evidence |
| --- | --- | --- | --- |
| Go | **1.27.1** | **1.27.4** | plugin `go.mod` and upstream `go.mod` both declare `go 1.27.1`; upstream declares `toolchain go1.27.4`; the rc.1 `plugin.wasm` embeds `/home/alha/.local/opt/go1.27.4/src/...` (511 GOROOT path strings) and `go1.27.4` |
| Node.js | major **20** (enforced by `make doctor`) | **24.22.1** | tests use ESM + `node:test`; `docs/release/test-environments.md` records Node 24.22.1; only 24.22.1 was exercised here |
| Pursae CLI | exactly **0.6.6** | built from `v0.6.6` | `plugin.json` `"requires": "0.6.6"`; `pursae version` prints `Pursae 0.6.6` |
| Pursae SDK checkout | commit **869ab73a0e28bd1f41cf3357fcf4761d766ea4d4** (tag `v0.6.6`) | same | `git -C ../pursae rev-parse HEAD` |
| Python 3 | not version-gated | 3.14.10 | `tests/release/package_check.py` in `make verify-beta` |
| git, make, bash, tar, sha256sum, awk, sed | distribution versions | git 2.56.1, GNU Make 4.4.1 | `make doctor` |
| OS/arch | Linux amd64 for the host tests | Linux amd64 | the WASI module itself is architecture-independent |

Go version semantics used here:

- `go 1.27.1` in `go.mod` is the **minimum language/toolchain requirement**.
- `toolchain go1.27.4` is the **preferred toolchain**. It was added to the plugin
  module's `go.mod` in this phase because upstream carries the same pair and
  rc.1 was compiled with Go 1.27.4. The `go` line was **not**
  changed.
- `make bootstrap` writes both directives into the generated (gitignored)
  `go.work`, so with `GOTOOLCHAIN=auto` Go selects 1.27.4 even when an older
  1.27.x is first on `PATH`. With `GOTOOLCHAIN=local`, an older toolchain fails
  loudly instead of silently producing a different build.

## Variables understood by the Makefile

| Variable | Default | Meaning |
| --- | --- | --- |
| `GO` | `go` | Go executable. It is not required to be on `PATH`: `make … GO=$HOME/.local/opt/go1.27.4/bin/go` |
| `NODE` | `node` | Node.js executable |
| `PYTHON` | `python3` | Python executable for `tests/release/package_check.py` in `verify-beta` |
| `PURSAE` | `.tools/bin/pursae` (absolute, project-local) | Pursae CLI. Set it to reuse a CLI elsewhere; `make bootstrap` then skips building one |
| `PURSAE_SOURCE` | `../pursae` | SDK checkout; cloned there when missing |
| `PURSAE_REF` | `v0.6.6` | tag cloned when the checkout is missing |
| `PURSAE_COMMIT` | `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4` | required `HEAD` of the SDK checkout |
| `FORCE` | empty | `FORCE=1` lets `make package` replace an existing candidate with different bytes (identical bytes are kept automatically) |
| `SIGNING_KEY` | empty | private key for `make package` (never commit it) |
| `PUBLIC_KEY` | empty | public key for `make verify` / `verify-beta` |

`PURSAE_SOURCE` is written into `go.work` exactly as given (default
`../pursae`), so the generated file stays relative to this repository. `go.work`
and `.tools/` are gitignored; no developer-specific absolute path is stored in a
tracked file.

## Guards that stop a wrong build

| Target | Guard |
| --- | --- |
| `make build` (and therefore `package`, `verify-beta`) | `scripts/check-sdk.sh`: the SDK directory must exist, be a Pursae git checkout, be **exactly** `PURSAE_COMMIT`, have a **clean** working tree, and `go.work` must exist, be active and list that checkout. Each failure prints the fix (`make bootstrap`). |
| `make verify-reproducibility`, `make verify-package-reproducibility` | the same guard, then two independent builds |
| `make lint`, `make test`, `make verify-beta` | abort with `run 'make bootstrap' first` when `go.work` is missing |
| `make package` | builds into `.build/repro/dist/` first: identical bytes keep the existing `dist/` file, different bytes abort (use `FORCE=1` deliberately), a read-only artifact is always refused |
| `make provenance` | abort unless the package verifies, its `plugin.wasm` equals the local `plugin.wasm`, its assets match their `plugin.json` digests and its version equals `plugin.json` |

Negative evidence for the SDK guard (wrong commit, dirty checkout, missing
directory, `go.work` pointing elsewhere) is captured under
`docs/release/rc2/evidence/sdk-guard/`.

## First-time setup (no prior knowledge of this machine)

Install Go 1.27.4, Node 24, git, make and Python 3. Then:

```sh
git clone <this repository> pursae-extension
cd pursae-extension

# Go is not on PATH in this environment:
make bootstrap GO=$HOME/.local/opt/go1.27.4/bin/go
make doctor    GO=$HOME/.local/opt/go1.27.4/bin/go
```

`make bootstrap` is idempotent and does four things:

1. If `../pursae` is missing it runs
   `git clone --branch v0.6.6 --depth 1 https://github.com/pursae/pursae.git ../pursae`.
2. Verifies the checkout is a git repository, `HEAD` equals `PURSAE_COMMIT` and
   the tree is clean; it aborts with the exact expected/actual commit otherwise.
3. Builds the official CLI (the upstream `Makefile` `build` command) into the
   gitignored `.tools/bin/pursae` unless `PURSAE` was supplied:
   `CGO_ENABLED=0 go build -buildmode=exe -tags nodynamic -o .tools/bin/pursae ./cmd/wpgo`.
4. Writes `go.work` with `go 1.27.1`, `toolchain go1.27.4`, `use ( . ../pursae )`.

`git clone` of the annotated tag prints
`warning: refs/tags/v0.6.6 … is not a commit!`; that is normal for annotated
tags in a shallow clone. Bootstrap verifies the peeled commit `869ab73…`
immediately afterwards, so the warning cannot hide a wrong checkout.

`make doctor` exits non-zero on any blocking problem and names the fix:
Go executable and version (minimum + recommended warning), Node major, Pursae
CLI executable and version against `plugin.json` `requires`, SDK directory,
pinned commit, dirty tree, `go.work` pointing at that directory, `dist/`
writability, and the system tools used by the release gates.

## Build and release commands

```sh
# plugin.wasm only (official CLI's go build command + determinism flags)
make build GO=$HOME/.local/opt/go1.27.4/bin/go

# gofmt, go vet, node --check
make lint

# go test ./... + node --test tests/*.test.mjs
make test

# signed package and verification; version is read from plugin.json
make package SIGNING_KEY=/path/to/key.key
make verify  PUBLIC_KEY=/path/to/key.pub

# builds HEAD twice from git archive in different directories, compares hashes
make verify-reproducibility

# full gate: format, bash -n, vet, -race, node --check, package, verify,
#           tests/release/package_check.py
make verify-beta SIGNING_KEY=/path/to/key.key PUBLIC_KEY=/path/to/key.pub

# removes plugin.wasm and .build only; dist/ and release/ are never touched
make clean
```

`make package` refuses to overwrite an existing **read-only** artifact such as
`dist/pursae-web-app-0.1.0-rc.1.zip`, so the preserved rc.1 download cannot be
clobbered by a rebuild that is still carrying the rc.1 version string. The
version in `plugin.json` is now `0.1.0-rc.2`, so the build writes
`dist/pursae-web-app-0.1.0-rc.2.zip` and the preserved rc.1 files stay untouched.

Key generation (outside the repository, via the official CLI only):

```sh
mkdir -p -m 700 ~/.config/pursae-web-app/test-signing
.tools/bin/pursae plugin keygen \
  -out ~/.config/pursae-web-app/test-signing/rc2-test-signing \
  -comment "Disposable RC.2 test signing key - not for production."
```

The CLI writes the private key with mode 0600. Never commit it and never add it
to a production trust list. `dist/alpha-signing.pub` remains the rc.1 public key;
its private key no longer exists. The rc.2 candidate is signed with
`rc2-test-signing.key` (public fingerprint `sha256:c509f3e2…8dde`, recorded in
`provenance.json`). Because the signer differs from the installed rc.1 package,
Pursae refuses a plain upgrade and needs `--force` once; this is the same
`--force` the documented deactivate → replace → reactivate procedure uses, and it
is not a signature bypass: the new key must still be in the trusted-key list.

## Final rc.2 clean build (after the phase-D fixes)

The released artifact was built and recorded from a **clean, tagged** checkout,
not from a working tree:

| Item | Value | Source |
| --- | --- | --- |
| source | tag `v0.1.0-rc.2` = `e0a7f20b467ca456ba878f14698f24e082084cd3`, `dirty: false` | `provenance.json` `plugin.commit` / `plugin.tag` / `plugin.dirty` |
| toolchain | Go 1.27.4, Node v24.22.1, Python 3.14.10, Pursae CLI 0.6.6 | `provenance.json` `toolchain` |
| wasm | `32334593…61cf`, 7,818,462 bytes | `provenance.json` `artifact.wasm` |
| package | `b8529643…947b`, 2,320,289 bytes, signature OK | `provenance.json` `artifact.package`, `release/rc.2/SHA256SUMS` |
| clean rebuild | the reviewer cloned `--branch v0.1.0-rc.2` into a separate directory, ran the build in a clean `env -i` shell and obtained the **same** ZIP `b8529643…947b` | reviewer verification (no log is stored in this repository) |
| in-repo reproducibility | two independent builds of the tagged working tree in different directories produce identical wasm and ZIP, equal to `dist/` | `evidence/verify-package-reproducibility.log` |

## Clean-environment acceptance run (phase B/C, historical)

A throwaway clone was made into a different directory, at plugin `HEAD`
`2adf4d5`, with no `go.work` and no `dist/`. Only the uncommitted release tooling
under review was copied into it (`Makefile`, `go.mod` with the `toolchain` line,
`.gitignore`, `scripts/`), because committing is reserved for the reviewer.
The SDK checkout was deliberately missing, so `make bootstrap` also exercised
the clone path. Every command ran as:

```sh
env -i HOME=$HOME PATH=/usr/bin:/bin \
  GO=$HOME/.local/opt/go1.27.4/bin/go \
  NODE=$(command -v node) \
  [SIGNING_KEY=… PUBLIC_KEY=…] make <target>
```

These results predate the phase-D changes: the hashes below (`68f0abaa…`,
`c4059d81…`) are **not** the rc.2 artifact and must not be quoted as such.

| Step | Result |
| --- | --- |
| `make bootstrap` | cloned `https://github.com/pursae/pursae.git` at `v0.6.6` into `../pursae`; verified `869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`; built the CLI (`Pursae 0.6.6`); wrote `go.work` |
| `make doctor` | all checks passed, 0 warnings |
| `make build` | exit 0; `plugin.wasm` sha256 `68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d`, 7,812,697 bytes |
| `make lint` | exit 0 |
| `make test` | Go `ok` for both packages; Node `31` tests, `31` pass, `0` fail |
| `make package verify` | signed ZIP `c4059d81f626169b59d8a447d69ad34497430629ba7a775c23355748fe5d437a`; `signature OK, digest b91940239d48b66ebb5a3ac35c23ab8f1290b7978d1afeb3f06aa60e7b1a4b9a` — **from a throwaway key generated only for that run**, so this hash is not the rc.2 candidate and is not comparable with it; the rc.2 numbers are in `provenance.json` |
| `make verify-reproducibility` | both archive copies produced `68f0abaa…931d` (7,812,697 bytes): PASS |
| `make verify-beta` | exit 0; all seven `package_check.py` scenarios (`signed original`, `unrelated public key`, `corrupt archive`, `signature flip`, `asset tamper`, `wasm tamper`, `missing manifest`) behaved as required |
| `make clean` | removed `plugin.wasm` and `.build`; `dist/` kept the package |
| rebuild package | same ZIP sha256 `c4059d81…437a` (Ed25519 is deterministic; zip timestamps are fixed). That determinism property is re-checked for the real candidate by `make verify-package-reproducibility` |

The same wasm hash was produced from three different absolute directories
(original checkout, `.build/repro/a`, `.build/repro/b`) and from the separate
clean clone, using a different clone of the SDK. The rc.1 comparison and the
determinism flags are documented in [wasm-provenance.md](wasm-provenance.md).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `go: command not found` | Pass `GO=/absolute/path/to/go` to every `make` invocation, or add Go to `PATH` |
| `go.work is missing` | `make bootstrap` |
| `SDK checkout … has a dirty working tree` | Commit/stash/revert changes in `PURSAE_SOURCE`; a release build must be clean |
| `SDK checkout … is at <sha>, expected …` | `git -C $PURSAE_SOURCE fetch --tags origin && git -C $PURSAE_SOURCE checkout 869ab73…`, or remove the checkout and rerun `make bootstrap` |
| `Pursae CLI is 0.6.x but plugin.json requires 0.6.6` | Rebuild with `make bootstrap` (delete `.tools/bin/pursae` first) |
| `exists and is read-only (a preserved release artifact)` | Do not overwrite rc.1; bump the version for the real RC.2 package |
| `gofmt needed for:` | Run `gofmt -w` on the listed files (use `$(go env GOROOT)/bin/gofmt` when Go is not on `PATH`) |
