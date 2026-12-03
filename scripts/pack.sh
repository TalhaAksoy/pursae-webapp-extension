#!/usr/bin/env bash
# `make package`: build the signed ZIP into a staging path, then decide whether it
# may replace dist/pursae-web-app-<version>.zip.
#
# The candidate ZIP is never overwritten silently:
#   * no existing ZIP                -> install it
#   * existing ZIP, same bytes       -> keep the existing file, print "unchanged"
#   * existing ZIP, different bytes  -> fail and leave the new build in .build/
#                                       (pass FORCE=1 to replace deliberately)
#   * existing ZIP is read-only      -> always fail; that is a preserved release
#                                       artifact such as dist/...rc.1.zip
set -euo pipefail

die() { printf 'package: error: %s\n' "$*" >&2; exit 1; }
say() { printf 'package: %s\n' "$*"; }

: "${ROOT:?}" "${DIST:?}" "${ZIP:?}" "${VERSION:?}" "${WASM:?}" "${PURSAE:?}"
: "${SIGNING_KEY:?}" "${BUILD_ROOT:?}"
[ -f "$SIGNING_KEY" ] || die "SIGNING_KEY=$SIGNING_KEY does not exist"
[ -f "$WASM" ] || die "$WASM is missing; run 'make build' first"
[ -f "$PURSAE" ] || command -v "$PURSAE" >/dev/null 2>&1 || die "Pursae CLI not found at $PURSAE; run 'make bootstrap'"

staging_dir="$BUILD_ROOT/dist"
staging="$staging_dir/pursae-web-app-$VERSION.zip"
mkdir -p "$staging_dir"
rm -f "$staging"

if [ -e "$ZIP" ] && [ ! -w "$ZIP" ]; then
	die "$ZIP exists and is read-only (a preserved release artifact).
       Refusing to overwrite it; move it aside deliberately or build a different VERSION."
fi

"$PURSAE" plugin pack -dir "$ROOT" -wasm "$WASM" -key "$SIGNING_KEY" -out "$staging" ||
	die "pursae plugin pack failed"

new=$(sha256sum "$staging" | awk '{print $1}')
size=$(stat -c %s "$staging")

if [ ! -e "$ZIP" ]; then
	mkdir -p "$DIST"
	mv "$staging" "$ZIP"
	say "wrote $ZIP ($size bytes, sha256 $new)"
	exit 0
fi

old=$(sha256sum "$ZIP" | awk '{print $1}')
if [ "$old" = "$new" ]; then
	rm -f "$staging"
	say "unchanged: $ZIP is already byte-identical (sha256 $new, $(stat -c %s "$ZIP") bytes)"
	exit 0
fi

if [ "${FORCE:-0}" = "1" ]; then
	mv "$staging" "$ZIP"
	say "replaced $ZIP (FORCE=1): $old -> $new ($size bytes)"
	exit 0
fi

die "$ZIP already exists with different bytes and was NOT overwritten.
       existing: sha256 $old, $(stat -c %s "$ZIP") bytes
       new     : sha256 $new, $size bytes (kept at ${staging#"$ROOT"/})
       Inspect the difference, or re-run with FORCE=1 to replace the candidate on purpose."
