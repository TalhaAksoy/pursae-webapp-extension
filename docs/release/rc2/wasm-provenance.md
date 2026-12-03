# WASM provenance and reproducible builds

Two separate questions are answered here:

1. **Provenance of the rc.1 artifact** — was the published `plugin.wasm` really
   built from tag `v0.1.0-rc.1` with Go 1.27.4 and the official build command?
   Answer: yes, byte-for-byte (`76a51380…732a`), once the original build paths
   are honored.
2. **Reproducibility of the RC build** — does the build now produce the same
   `plugin.wasm` regardless of the directory it runs in? Answer: yes, with
   `-trimpath -buildvcs=false`.

The rc.1 wasm is **not** byte-identical to the new deterministic build: rc.1 was
built without `-trimpath` and without `-buildvcs=false`, so its hash depends on
the checkout paths and on Git metadata. The new flags change the hash by
design. Provenance and reproducibility are therefore reported separately, and
the new hash is the one to record for the RC.2 package.

## Result summary

| Build | Source | Command highlights | sha256 | Size |
| --- | --- | --- | --- | --- |
| **rc.1 published** (`dist/pursae-web-app-0.1.0-rc.1.zip`) | tag `v0.1.0-rc.1` (07de00d), at the original absolute paths | official CLI command, no `-trimpath`, no Git metadata | `76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a` | 7,827,424 |
| rc.1 **byte-identical reproduction** | tag content overlaid at the original plugin path, upstream `/tmp/pursae-webapp-upstream` | `-buildvcs=false -overlay=… -buildmode=c-shared` | `76a51380…732a` | 7,827,424 |
| rc.1 source at a **different path** | same tag content | no `-trimpath`, no `-buildvcs` | `cea4b42b30edd6254ccf61cbeae3c4110ff695a53d230ebadd81662d8b8279c4` | 7,827,556 |
| rc.1 source **with VCS stamping** | same tag content at the original path | no `-trimpath`, VCS on | `2eaa202e0626e78da51e6182559e1f333c48827492970e9c7cc9b2364f2d85be` | 7,827,593 |
| **rc.2 final** (`dist/pursae-web-app-0.1.0-rc.2.zip`, tag `v0.1.0-rc.2` = `e0a7f20`) | `git archive HEAD` of the tag, two different directories | `-trimpath -buildvcs=false -buildmode=c-shared` | `32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf` | 7,818,462 |
| intermediate RC build (HEAD `2adf4d5`, phase B/C only — **superseded** by the phase-D fixes) | `git archive HEAD`, two different directories | `-trimpath -buildvcs=false -buildmode=c-shared` | `68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d` | 7,812,697 |

## 1. The published rc.1 artifact

```sh
cd /home/alha/Projects/denemelik/pursae-extension
sha256sum dist/pursae-web-app-0.1.0-rc.1.zip
# 7869c535ee2db29e7a2d0e14ff6ff896affea542a47bbc95a29e80fd6a12a4c0

mkdir -p /home/alha/Projects/denemelik/pursae-build-scratch/rc1-original
cd /home/alha/Projects/denemelik/pursae-build-scratch/rc1-original
unzip -o -q /home/alha/Projects/denemelik/pursae-extension/dist/pursae-web-app-0.1.0-rc.1.zip
sha256sum plugin.wasm
# 76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a
stat -c %s plugin.wasm
# 7827424
```

`go version -m plugin.wasm` prints nothing and exits 1 for this WASI
`c-shared` module (verified for both the original and the rebuild), so the
embedded strings were inspected directly:

```sh
strings plugin.wasm | grep -oE "/(home|tmp)/[^ ]*\.go" | grep -v "go1.27.4/src" | sort -u
# /home/alha/Projects/denemelik/pursae-extension/admin.go
# /home/alha/Projects/denemelik/pursae-extension/admin_media.go
# /home/alha/Projects/denemelik/pursae-extension/admin_ui.go
# /home/alha/Projects/denemelik/pursae-extension/internal/config/config.go
# /home/alha/Projects/denemelik/pursae-extension/main.go
# /tmp/pursae-webapp-upstream/sdk/go/wpgo/abi_wasip1.go
# … (8 SDK files)

strings plugin.wasm | grep -c "/home/alha/.local/opt/go1.27.4/src"   # 511
strings plugin.wasm | grep -c "vcs\."                                # 0
```

Conclusions from the artifact itself:

- It was compiled with **Go 1.27.4** (`…/go1.27.4/src/...` GOROOT paths).
- The plugin sources were compiled from the path
  `/home/alha/Projects/denemelik/pursae-extension` and the SDK from
  `/tmp/pursae-webapp-upstream` (the old ephemeral checkout of the same commit).
- There is **no `-trimpath`** — absolute source paths are in the binary.
- There is **no VCS stamping** (`vcs.*` absent), consistent with the project
  directory having no Git metadata when rc.1 was built.

## 2. Byte-identical reproduction of rc.1

Because the original build embedded absolute paths, a rebuild only matches when
the compiler sees the same source content at the same absolute paths. The
plugin checkout now contains later commits, so `git archive v0.1.0-rc.1` is
extracted elsewhere and presented to the compiler at the original plugin paths
with `-overlay`; the repository itself is not modified.

```sh
export PATH="$HOME/.local/opt/go1.27.4/bin:$PATH"
REPO=/home/alha/Projects/denemelik/pursae-extension
B=/home/alha/Projects/denemelik/pursae-build-scratch/provenance-final
rm -rf "$B"; mkdir -p "$B/src" "$B/out"
git -C "$REPO" archive v0.1.0-rc.1 | tar -x -C "$B/src"

python3 - "$REPO" "$B/src" "$B/overlay.json" <<'EOF'
import json, os, subprocess, sys
repo, src, out = sys.argv[1:4]
files = subprocess.check_output(["git","-C",repo,"ls-tree","-r","--name-only","v0.1.0-rc.1"], text=True).split()
repl = {os.path.join(repo,f): os.path.join(src,f) for f in files}
for root, dirs, names in os.walk(repo):
    parts = root.split(os.sep)
    if ".git" in parts or ".tools" in parts or ".build" in parts: continue
    for n in names:
        if n.endswith(".go") and os.path.join(root,n) not in repl:
            repl[os.path.join(root,n)] = ""   # hide files newer than the tag
json.dump({"Replace": repl}, open(out,"w"), indent=1)
EOF

printf 'go 1.27.4\n\nuse (\n\t%s\n\t/tmp/pursae-webapp-upstream\n)\n' "$REPO" > "$B/go.work"

cd "$REPO"
GOWORK="$B/go.work" GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 \
  go build -buildvcs=false -overlay="$B/overlay.json" -buildmode=c-shared -o "$B/out/plugin.wasm" .

sha256sum "$B/out/plugin.wasm"
# 76a513804a701bde72717abf78c96be87857ccb3024abe5235ff7ca6a46d732a
stat -c %s "$B/out/plugin.wasm"
# 7827424
```

The hash **equals** the published rc.1 wasm. `-buildvcs=false` represents the
original condition (no Git repository); the overlay supplies exactly the tagged
source; `/tmp/pursae-webapp-upstream` is used read-only and remains clean at
`869ab73a0e28bd1f41cf3357fcf4761d766ea4d4`. This proves the rc.1 artifact's
source, toolchain and build flags.

## 3. Why a naive rebuild differs

Three independent sources of variation were isolated with the same tag content:

- **Absolute paths (no `-trimpath`)** — building the extracted tag at
  `.../provenance-final/src` instead of the original repository path gives
  `cea4b42b…79c4` (7,827,556 bytes, +132 bytes from the longer path). The embedded
  plugin paths change accordingly; the first differing region is the build-ID string in the
  `go:buildid` custom section, after which section sizes and offsets shift.
- **VCS stamping** — building at the original path without `-buildvcs=false`
  gives `2eaa202e…85be` and embeds:
  `vcs.revision=2adf4d5f265da501ba438f9b984568da52c2a8bb`,
  `vcs.time=2026-12-03T09:20:14Z`, `vcs.modified=true`.
- **Source content** — building the current working tree instead of the tag
  includes commits written after rc.1. That is a source difference, not a build
  system difference; the overlay above removes it from the comparison.

## 4. The official CLI build path

The CLI's build verb is `internal/plugins/pkgtool/scaffold.go` (`build`):

```go
cmd := exec.Command("go", "build", "-buildmode=c-shared", "-o", wasm, ".")
cmd.Dir = *dir
cmd.Env = append(os.Environ(), "GOOS=wasip1", "GOARCH=wasm", "CGO_ENABLED=0")
```

So the official command is exactly:

```sh
GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 go build -buildmode=c-shared -o plugin.wasm .
```

The CLI honours the inherited `GOFLAGS`, which makes the determinism flags
usable without patching the CLI. `make build` runs the same `go build` command
directly (with `GOFLAGS` cleared) plus `-trimpath -buildvcs=false`, and
`make package` packs the resulting file with the official `pursae plugin pack`.

CLI parity was checked on `git archive HEAD` (`2adf4d5`); the CLI runs `go`
from `PATH`, so that directory held a `go.work` for the SDK:

```sh
GOFLAGS="-trimpath -buildvcs=false" \
  .tools/bin/pursae plugin build -dir . -out cli-build.zip
unzip -p cli-build.zip plugin.wasm | sha256sum
# 68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d

GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOWORK=./go.work \
  go build -trimpath -buildvcs=false -buildmode=c-shared -o plugin.wasm .
sha256sum plugin.wasm
# 68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d
```

`-trimpath` and `-buildvcs=false` only remove build-path and Git metadata; they
do not change compilation semantics, so the module keeps working under the same
runtime/ABI. `-ldflags="-s -w"` (suggested by some upstream prose for
hand-built plugins, e.g. `your-first-plugin.md`) is **not** used: the CLI does
not use it, and retaining it would change the artifact without any ABI benefit.

## 5. RC build reproducibility

```sh
cd /home/alha/Projects/denemelik/pursae-extension
export PATH="$HOME/.local/opt/go1.27.4/bin:$PATH"
make verify-reproducibility
```

Actual output at the release commit `e0a7f20b467ca456ba878f14698f24e082084cd3`
(tag `v0.1.0-rc.2`; `docs/release/rc2/evidence/verify-reproducibility.log`):

```
reproducibility: HEAD e0a7f20b467ca456ba878f14698f24e082084cd3
reproducibility: toolchain go1.27.4 (recommended go1.27.4, go.mod minimum go1.27.1)
reproducibility: flags GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOFLAGS= go build -trimpath -buildvcs=false -buildmode=c-shared
reproducibility:   a: sha256 32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf (7818462 bytes)
reproducibility:   b: sha256 32334593810e3e8bd2b5af58bd194938abba0c60a25199022c6464da3e3561cf (7818462 bytes)
reproducibility: PASS: both builds are byte-identical (sha256 32334593…61cf, 7818462 bytes)
```

Earlier, at the intermediate HEAD `2adf4d5f265da501ba438f9b984568da52c2a8bb`
(before the phase-D fixes):

```
reproducibility: HEAD 2adf4d5f265da501ba438f9b984568da52c2a8bb
reproducibility: toolchain go1.27.4 (recommended go1.27.4, go.mod minimum go1.27.1)
reproducibility: flags GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOFLAGS= go build -trimpath -buildvcs=false -buildmode=c-shared
reproducibility: building in …/.build/repro/a
reproducibility:   a: sha256 68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d (7812697 bytes)
reproducibility: building in …/.build/repro/b
reproducibility:   b: sha256 68f0abaa9d4b2822780e7fa9d1478bf58ecef0793f24863a3513842fc5ba931d (7812697 bytes)
reproducibility: PASS: both builds are byte-identical (sha256 68f0abaa…931d, 7812697 bytes)
```

The target:

- extracts `git archive HEAD` twice into two different absolute directories
  (`.build/repro/a`, `.build/repro/b`) and refuses a copy that already contains
  `plugin.wasm`, so a previous artifact can never be compared with itself;
- regenerates a private `go.work` for each copy;
- clears `GOFLAGS` and sets `GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0`;
- compares the two SHA-256 hashes and exits non-zero on any difference.

It builds **committed HEAD**; uncommitted changes are reported and ignored, so
the result does not silently describe a different tree. Run after the release
commit to record the final artifact hash.

The same hash was also produced by a plain `make build` in the original checkout
and in a separate clean clone whose SDK was a fresh clone at a different path,
which confirms path independence beyond the two archive copies.

## 6. Verdict

- **rc.1 provenance: confirmed byte-for-byte.** The published wasm is the tag
  content built with Go 1.27.4 by the CLI's command at the original paths, with
  no `-trimpath` and no VCS stamping.
- **rc.2 build: deterministic.** `-trimpath -buildvcs=false` yields
  `32334593…61cf` (7,818,462 bytes) from independent directories
  (`evidence/verify-reproducibility.log`), from two independent copies of the
  tagged working tree including the signed package
  (`evidence/verify-package-reproducibility.log`: wasm and ZIP identical, equal
  to the shipped `dist/` file), and from the reviewer's fresh `git clone --branch
  v0.1.0-rc.2` build in a clean `env -i` shell, which produced the byte-identical
  ZIP `b8529643…947b`.
- **Not byte-identical to rc.1, and not expected to be.** The new flags change
  embedded paths/Git metadata, and the rc.2 source changed (live-check fresh
  pass, shared media validator, server-rendered site layout, publish notice). The
  rc.2 release record carries wasm `32334593…61cf` and ZIP `b8529643…947b`, not the
  rc.1 hashes.
