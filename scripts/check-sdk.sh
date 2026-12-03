#!/usr/bin/env bash
# Shared SDK guard for every target that compiles or packages the plugin:
# `make build`, `make package` (through build), `make verify-beta`,
# `make verify-reproducibility` and `make verify-package-reproducibility`.
#
# A release build must use the pinned upstream checkout: the same commit, a clean
# tree, and a go.work that points the plugin module at that checkout. Without
# this the build silently uses whatever SDK happens to be next door, and a
# reproducible-build claim becomes meaningless. Exit 1 with the fix, never warn.
set -uo pipefail

die() { printf 'sdk-check: error: %s\n' "$*" >&2; exit 1; }
ok() { printf 'sdk-check: %s\n' "$*"; }

: "${ROOT:?}" "${GO:?}" "${PURSAE_SOURCE:?}" "${PURSAE_REF:?}" "${PURSAE_COMMIT:?}"

cd "$ROOT" || die "cannot enter $ROOT"

[ -n "$PURSAE_COMMIT" ] || die "PURSAE_COMMIT is empty; pass PURSAE_COMMIT=<40 hex digits>"

# 1. The checkout exists and is a Pursae git repository.
[ -d "$PURSAE_SOURCE" ] || die "SDK checkout $PURSAE_SOURCE is missing.
       Fix: run 'make bootstrap' (clones $PURSAE_REF at $PURSAE_COMMIT), or pass PURSAE_SOURCE=/path/to/pursae"
[ -f "$PURSAE_SOURCE/go.mod" ] || die "$PURSAE_SOURCE is not a Pursae checkout (no go.mod).
       Fix: remove it and run 'make bootstrap', or pass PURSAE_SOURCE=/path/to/pursae"
git -C "$PURSAE_SOURCE" rev-parse --git-dir >/dev/null 2>&1 || die "$PURSAE_SOURCE is not a git repository.
       Fix: remove it and run 'make bootstrap', or pass PURSAE_SOURCE=/path/to/pursae"

# 2. It is exactly the pinned commit.
head=$(git -C "$PURSAE_SOURCE" rev-parse HEAD 2>/dev/null) || die "could not read HEAD of $PURSAE_SOURCE"
if [ "$head" != "$PURSAE_COMMIT" ]; then
	die "SDK checkout $PURSAE_SOURCE is at $head, expected $PURSAE_REF ($PURSAE_COMMIT).
       Fix: git -C $PURSAE_SOURCE fetch --tags origin && git -C $PURSAE_SOURCE checkout $PURSAE_COMMIT
       or remove $PURSAE_SOURCE and run 'make bootstrap'"
fi

# 3. It has no uncommitted or untracked changes.
dirty=$(git -C "$PURSAE_SOURCE" status --porcelain 2>/dev/null)
if [ -n "$dirty" ]; then
	die "SDK checkout $PURSAE_SOURCE has uncommitted or untracked changes; a release build must use a clean checkout:
$(printf '%s\n' "$dirty" | head -n5 | sed 's/^/       /')
       Fix: commit, stash or revert them, or remove $PURSAE_SOURCE and run 'make bootstrap'"
fi

# 4. go.work exists, Go actually uses it, and it lists this checkout.
[ -f "$ROOT/go.work" ] || die "go.work is missing.
       Fix: run 'make bootstrap' (writes go.work for $PURSAE_SOURCE)"
gwork=$(cd "$ROOT" && "$GO" env GOWORK 2>/dev/null)
if [ -z "$gwork" ] || [ "$gwork" = "off" ]; then
	die "Go is not using go.work (GOWORK=${gwork:-empty}).
       Fix: run 'make bootstrap', or unset GOWORK/GOFLAGS=-mod=mod for this shell"
fi
srcabs=$(realpath -m "$PURSAE_SOURCE" 2>/dev/null)
uses=$(cd "$ROOT" && "$GO" work edit -json 2>/dev/null |
	"${NODE:-node}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const u of JSON.parse(s).Use||[])console.log(u.DiskPath)}catch(e){}})' 2>/dev/null)
found=0
while IFS= read -r u; do
	[ -n "$u" ] || continue
	[ "$(realpath -m "$u" 2>/dev/null)" = "$srcabs" ] && found=1
done <<<"$uses"
if [ "$found" != "1" ]; then
	die "go.work does not use $PURSAE_SOURCE.
       Fix: run 'make bootstrap' to regenerate it (currently: $(printf '%s' "$uses" | tr '\n' ' '))"
fi

ok "SDK $PURSAE_SOURCE at $PURSAE_REF ($PURSAE_COMMIT), clean, used by go.work"
