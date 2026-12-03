#!/usr/bin/env bash
# make verify-reproducibility: build plugin.wasm twice from two independent
# `git archive HEAD` copies in two different absolute directories and require
# identical SHA-256 hashes. The copies start without any plugin.wasm, so a
# stale build output can never be compared against itself.
#
# The build command is the one the official CLI uses
# (wpgo/internal/plugins/pkgtool/scaffold.go: go build -buildmode=c-shared with
# GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0) plus the two determinism flags the CLI
# omits: -trimpath (no absolute source paths) and -buildvcs=false (no VCS
# revision/state in the binary).
set -euo pipefail

die() { printf 'reproducibility: error: %s\n' "$*" >&2; exit 1; }
say() { printf 'reproducibility: %s\n' "$*"; }

: "${ROOT:?}" "${GO:?}" "${PURSAE_SOURCE:?}" "${PURSAE_REF:?}" "${PURSAE_COMMIT:?}"
: "${GO_MIN:?}" "${GO_RECOMMENDED:?}" "${BUILD_ROOT:?}"

cd "$ROOT"
HEAD=$(git rev-parse HEAD) || die "not a git repository"
[ -n "$HEAD" ] || die "could not resolve HEAD"
dirty=$(git status --porcelain)
[ -z "$dirty" ] || say "note: the working tree has uncommitted changes; this target builds HEAD ($HEAD) via git archive and ignores them"

# The SDK checkout must match the pinned release, same rule as make doctor.
[ -f "$PURSAE_SOURCE/go.mod" ] || die "SDK checkout missing at $PURSAE_SOURCE; run 'make bootstrap'"
src_head=$(git -C "$PURSAE_SOURCE" rev-parse HEAD 2>/dev/null) || die "$PURSAE_SOURCE is not a git repository"
[ "$src_head" = "$PURSAE_COMMIT" ] || die "$PURSAE_SOURCE is at $src_head, expected $PURSAE_REF ($PURSAE_COMMIT)"
[ -z "$(git -C "$PURSAE_SOURCE" status --porcelain)" ] || die "$PURSAE_SOURCE has a dirty working tree"

rm -rf "$BUILD_ROOT"
mkdir -p "$BUILD_ROOT"

gover=$("$GO" version | awk '{print $3}')
flags="-trimpath -buildvcs=false -buildmode=c-shared"
say "HEAD $HEAD"
say "toolchain $gover (recommended go$GO_RECOMMENDED, go.mod minimum go$GO_MIN)"
say "flags GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOFLAGS= go build $flags"

declare -A hash
declare -A size
for name in a b; do
	dir="$BUILD_ROOT/$name"
	mkdir -p "$dir"
	git archive HEAD | tar -x -C "$dir" || die "git archive HEAD failed for $dir"
	[ ! -e "$dir/plugin.wasm" ] || die "$dir already contains a plugin.wasm; it must be a clean, fresh copy"
	printf 'go %s\ntoolchain go%s\n\nuse (\n\t.\n\t%s\n)\n' \
		"$GO_MIN" "$GO_RECOMMENDED" "$(realpath -m "$PURSAE_SOURCE")" >"$dir/go.work"
	rm -f "$dir/plugin.wasm"
	say "building in $dir"
	(cd "$dir" && env GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOWORK="$dir/go.work" \
		"$GO" build $flags -o "$dir/plugin.wasm" .) || die "build failed in $dir"
	hash[$name]=$(sha256sum "$dir/plugin.wasm" | awk '{print $1}')
	size[$name]=$(stat -c %s "$dir/plugin.wasm")
	say "  $name: sha256 ${hash[$name]} (${size[$name]} bytes)"
done

if [ "${hash[a]}" != "${hash[b]}" ]; then
	die "hashes differ (${hash[a]} vs ${hash[b]}); the build is not reproducible.
       Inspect $BUILD_ROOT/a/plugin.wasm and $BUILD_ROOT/b/plugin.wasm"
fi
say "PASS: both builds are byte-identical (sha256 ${hash[a]}, ${size[a]} bytes)"
