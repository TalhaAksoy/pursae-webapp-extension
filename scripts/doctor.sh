#!/usr/bin/env bash
# make doctor: read-only environment check for building and releasing the plugin.
# Prints one line per check, warns for "not the release configuration", fails
# (non-zero exit) for anything that would break the build with an actionable hint.
set -uo pipefail

: "${ROOT:?}" "${GO:?}" "${NODE:?}" "${PURSAE:?}" "${PURSAE_SOURCE:?}" "${PURSAE_REF:?}"
: "${PURSAE_COMMIT:?}" "${GO_MIN:?}" "${GO_RECOMMENDED:?}" "${NODE_MIN_MAJOR:?}"
: "${NODE_RECOMMENDED:?}" "${DIST:?}"

cd "$ROOT" || { echo "doctor: error: cannot enter $ROOT" >&2; exit 1; }

fail=0
warn=0
ok()   { printf 'ok    %s\n' "$*"; }
note() { printf 'warn  %s\n' "$*"; warn=$((warn + 1)); }
bad()  { printf 'FAIL  %s\n' "$*" >&2; fail=$((fail + 1)); }

# version_ge A B -> true when A >= B (both dotted numeric)
version_ge() {
	[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]
}

# 1. Go
if command -v "$GO" >/dev/null 2>&1 || [ -x "$GO" ]; then
	gover=$("$GO" version 2>&1)
	if [[ $gover =~ go([0-9]+\.[0-9]+(\.[0-9]+)?) ]]; then
		got=${BASH_REMATCH[1]}
		if version_ge "$got" "$GO_MIN"; then
			ok "Go $got at $("$GO" env GOROOT 2>/dev/null) (go.mod minimum go$GO_MIN)"
		else
			bad "Go $got is older than the go.mod minimum go$GO_MIN; install go$GO_RECOMMENDED"
		fi
		if [ "$got" != "$GO_RECOMMENDED" ]; then
			note "Go $got is not the recommended release toolchain go$GO_RECOMMENDED (rc.1 was built with go1.27.4)"
		fi
	else
		bad "'$GO version' did not report a Go version: $gover"
	fi
else
	bad "Go not found: GO=$GO; pass GO=/path/to/go (for example GO=\$HOME/.local/opt/go1.27.4/bin/go) or run make with go on PATH"
fi

# 2. Node
if command -v "$NODE" >/dev/null 2>&1 || [ -x "$NODE" ]; then
	nver=$("$NODE" --version 2>/dev/null)
	nmaj=${nver#v}
	nmaj=${nmaj%%.*}
	if [ -n "$nmaj" ] && [ "$nmaj" -ge "$NODE_MIN_MAJOR" ] 2>/dev/null; then
		ok "Node $nver (minimum major $NODE_MIN_MAJOR, verified release $NODE_RECOMMENDED)"
	else
		bad "Node $nver is older than the required major $NODE_MIN_MAJOR; install Node $NODE_RECOMMENDED"
	fi
else
	bad "Node not found: NODE=$NODE; pass NODE=/path/to/node or install Node $NODE_RECOMMENDED"
fi

# 3. Pursae CLI and its version against plugin.json "requires"
case "$PURSAE" in
*/*) cli=$PURSAE ;;
*) cli=$(command -v "$PURSAE" 2>/dev/null) ;;
esac
if [ -n "$cli" ] && [ -x "$cli" ]; then
	cliver=$("$cli" version 2>&1 | awk '{print $NF}' | head -n1)
	req=""
	if command -v "$NODE" >/dev/null 2>&1 || [ -x "$NODE" ]; then
		req=$("$NODE" -e 'process.stdout.write(String(require(process.argv[1]).requires||""))' "$ROOT/plugin.json" 2>/dev/null)
	fi
	if [ -n "$req" ] && [ "$cliver" != "$req" ]; then
		bad "Pursae CLI is $cliver but plugin.json requires $req; build the CLI from $PURSAE_REF ($PURSAE_COMMIT) with 'make bootstrap'"
	elif [ -n "$req" ]; then
		ok "Pursae CLI $cliver at $cli (plugin.json requires $req)"
	else
		note "Pursae CLI $cliver at $cli (could not read plugin.json requires)"
	fi
else
	bad "Pursae CLI not found: PURSAE=$PURSAE; run 'make bootstrap' (builds .tools/bin/pursae) or pass PURSAE=/path/to/pursae"
fi

# 4. SDK checkout: present, pinned commit, clean
if [ ! -d "$PURSAE_SOURCE" ]; then
	bad "SDK checkout $PURSAE_SOURCE is missing; run 'make bootstrap' to clone $PURSAE_REF from the official repository"
elif [ ! -f "$PURSAE_SOURCE/go.mod" ]; then
	bad "$PURSAE_SOURCE is not a Pursae checkout (no go.mod); remove it and rerun 'make bootstrap'"
elif ! git -C "$PURSAE_SOURCE" rev-parse --git-dir >/dev/null 2>&1; then
	bad "$PURSAE_SOURCE is not a git repository; remove it and rerun 'make bootstrap'"
else
	head=$(git -C "$PURSAE_SOURCE" rev-parse HEAD 2>/dev/null)
	if [ "$head" = "$PURSAE_COMMIT" ]; then
		ok "SDK checkout $PURSAE_SOURCE at $PURSAE_REF ($head)"
	else
		bad "SDK checkout $PURSAE_SOURCE is at $head, expected $PURSAE_REF ($PURSAE_COMMIT); see 'make bootstrap'"
	fi
	dirty=$(git -C "$PURSAE_SOURCE" status --porcelain 2>/dev/null)
	if [ -n "$dirty" ]; then
		bad "SDK checkout $PURSAE_SOURCE has a dirty working tree; commit, stash or revert before a release build:
$(printf '%s\n' "$dirty" | head -n5 | sed 's/^/        /')"
	else
		ok "SDK checkout is clean"
	fi
fi

# 5. go.work resolves to this checkout
if [ ! -f "$ROOT/go.work" ]; then
	bad "go.work is missing; run 'make bootstrap'"
else
	gw=$(cd "$ROOT" && "$GO" env GOWORK 2>/dev/null)
	if [ -z "$gw" ] || [ "$gw" = "off" ]; then
		bad "Go is not using go.work (GOWORK=$(grep -s . <<<"$gw")); run 'make bootstrap'"
	else
		srcabs=$(realpath -m "$PURSAE_SOURCE" 2>/dev/null)
		uses=$(cd "$ROOT" && "$GO" work edit -json 2>/dev/null |
			"$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{for(const u of JSON.parse(s).Use||[])console.log(u.DiskPath)}catch(e){}})' 2>/dev/null)
		found=0
		while IFS= read -r u; do
			[ -n "$u" ] || continue
			[ "$(realpath -m "$u" 2>/dev/null)" = "$srcabs" ] && found=1
		done <<<"$uses"
		if [ "$found" = "1" ]; then
			ok "go.work uses $PURSAE_SOURCE"
		else
			bad "go.work does not use $PURSAE_SOURCE; run 'make bootstrap' to regenerate it"
		fi
	fi
fi

# 6. dist/ writable
if mkdir -p "$DIST" 2>/dev/null && tmpf=$(mktemp "$DIST/.doctor-XXXXXX" 2>/dev/null); then
	rm -f "$tmpf"
	ok "dist/ is writable"
else
	bad "dist/ is not writable: $DIST; fix its permissions or remove the read-only flag"
fi

# 7. System tools used by the release gates
for t in git make tar sha256sum awk sed; do
	if command -v "$t" >/dev/null 2>&1; then
		ok "system tool $t"
	else
		bad "system tool $t is missing"
	fi
done
if command -v python3 >/dev/null 2>&1; then
	ok "system tool python3 ($(python3 --version 2>&1))"
else
	note "python3 is missing; 'make verify-beta' (tests/release/package_check.py) needs it"
fi

printf '\n'
if [ "$fail" -gt 0 ]; then
	printf 'doctor: %d failure(s), %d warning(s)\n' "$fail" "$warn" >&2
	exit 1
fi
printf 'doctor: all checks passed (%d warning(s))\n' "$warn"
