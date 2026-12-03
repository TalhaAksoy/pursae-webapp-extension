#!/usr/bin/env bash
# make verify-package-reproducibility: build the SIGNED package twice from two
# independent copies of the current working tree, in two different absolute
# directories, and require identical plugin.wasm and identical .zip SHA-256.
#
# make verify-reproducibility proves the wasm is path-independent for a committed
# HEAD. This target does the same for the candidate that is actually shipped,
# including plugin.json, readme.md and the six assets inside the zip. It needs
# SIGNING_KEY because the Ed25519 signature is part of the artifact (Ed25519 is
# deterministic; the packer writes fixed 1980 zip timestamps).
set -euo pipefail

die() { printf 'package-reproducibility: error: %s\n' "$*" >&2; exit 1; }
say() { printf 'package-reproducibility: %s\n' "$*"; }

: "${ROOT:?}" "${GO:?}" "${PURSAE:?}" "${SIGNING_KEY:?}" "${PURSAE_SOURCE:?}" "${BUILD_ROOT:?}"
[ -f "$SIGNING_KEY" ] || die "SIGNING_KEY=$SIGNING_KEY does not exist"

cd "$ROOT"
version=$("${NODE:-node}" -e 'process.stdout.write(String(require("./plugin.json").version))')
[ -n "$version" ] || die "could not read the version from plugin.json"
say "candidate $version, signing key $(basename "$SIGNING_KEY")"

work="$BUILD_ROOT/package"
rm -rf "$work"
mkdir -p "$work"

declare -A wasm
declare -A zip
for name in a b; do
	dir="$work/$name"
	mkdir -p "$dir"
	# Copy the working tree that the package is built from, never dist/ (which
	# would contain the package being compared against itself).
	tar -c --exclude=./.git --exclude=./.build --exclude=./.tools --exclude=./dist \
		--exclude=./plugin.wasm --exclude=./go.work --exclude=./__pycache__ . \
		| tar -x -C "$dir" || die "copying the working tree failed"
	printf 'go %s\ntoolchain go%s\n\nuse (\n\t.\n\t%s\n)\n' \
		"${GO_MIN:?}" "${GO_RECOMMENDED:?}" "$(realpath -m "$PURSAE_SOURCE")" >"$dir/go.work"
	say "building in $dir"
	(cd "$dir" && env GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 GOWORK="$dir/go.work" \
		"$GO" build -trimpath -buildvcs=false -buildmode=c-shared -o "$dir/plugin.wasm" .) \
		|| die "build failed in $dir"
	"$PURSAE" plugin pack -dir "$dir" -wasm "$dir/plugin.wasm" -key "$SIGNING_KEY" -out "$dir/pkg.zip" >/dev/null \
		|| die "pack failed in $dir"
	wasm[$name]=$(sha256sum "$dir/plugin.wasm" | awk '{print $1}')
	zip[$name]=$(sha256sum "$dir/pkg.zip" | awk '{print $1}')
	say "  $name: wasm ${wasm[$name]}  zip ${zip[$name]}  ($(stat -c %s "$dir/pkg.zip") bytes)"
done

say "in-tree package: $(sha256sum "dist/pursae-web-app-$version.zip" 2>/dev/null | awk '{print $1}' || echo 'not built')"

[ "${wasm[a]}" = "${wasm[b]}" ] || die "wasm hashes differ (${wasm[a]} vs ${wasm[b]})"
[ "${zip[a]}" = "${zip[b]}" ] || die "package hashes differ (${zip[a]} vs ${zip[b]})"
if [ -f "dist/pursae-web-app-$version.zip" ]; then
	shipped=$(sha256sum "dist/pursae-web-app-$version.zip" | awk '{print $1}')
	[ "$shipped" = "${zip[a]}" ] || die "dist/pursae-web-app-$version.zip is $shipped, the rebuild is ${zip[a]}"
fi
say "PASS: two independent builds are byte-identical (wasm ${wasm[a]}, zip ${zip[a]})"
