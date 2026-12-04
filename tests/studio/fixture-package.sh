#!/usr/bin/env bash
# Sourced by tests/studio/run-phase*.sh and scripts/run-studio-evidence.sh.
#
# Chooses the package a disposable fixture installs:
#
#   * default (PACKAGE unset): the working tree is built and packed UNSIGNED and
#     the fixture turns on the host's two explicit unsigned switches for that
#     disposable instance only. This is the development mode.
#   * signed (PACKAGE set): the given package is installed through the normal
#     signed path (the fixture trusts PUBLIC_KEY in `plugin key add`); the host's
#     unsigned switches are never enabled. PUBLIC_KEY is required. Nothing is
#     built, signed or written to dist/release.
#   * PACKAGE + PURSAE_DEV_UNSIGNED=1: the given package is installed UNSIGNED.
#     This is only used by scripts/run-studio-evidence.sh --dev to run the whole
#     evidence set against one unsigned dry-run build; no key is involved.
#
# Required globals from the caller: root, GO, pursae.
# Exports: PACKAGE, PACKAGE_KIND, PUBLIC_KEY or PURSAE_DEV_UNSIGNED.
prepare_package() {
  local prefix=$1 work=$2
  if [ -n "${PACKAGE:-}" ]; then
    [ -f "$PACKAGE" ] || { echo "$prefix: PACKAGE=$PACKAGE does not exist" >&2; return 1; }
    PACKAGE=$(realpath "$PACKAGE")
    if [ -n "${PURSAE_DEV_UNSIGNED:-}" ]; then
      PACKAGE_KIND="unsigned dry-run package $(basename "$PACKAGE")"
      export PACKAGE PACKAGE_KIND PURSAE_DEV_UNSIGNED=1
      echo "$prefix: installing the unsigned dry-run package $PACKAGE"
      return 0
    fi
    if [ -z "${PUBLIC_KEY:-}" ] || [ ! -f "$PUBLIC_KEY" ]; then
      echo "$prefix: signed mode needs PUBLIC_KEY=<public key> next to PACKAGE" >&2
      return 1
    fi
    PUBLIC_KEY=$(realpath "$PUBLIC_KEY")
    unset PURSAE_DEV_UNSIGNED
    PACKAGE_KIND="signed package $(basename "$PACKAGE")"
    export PACKAGE PUBLIC_KEY PACKAGE_KIND
    echo "$prefix: installing the signed package $PACKAGE"
    echo "$prefix: trusting $PUBLIC_KEY (no unsigned switch)"
    return 0
  fi
  echo "$prefix: building plugin.wasm from the working tree"
  (cd "$root" && GOFLAGS= GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0 "$GO" build \
    -trimpath -buildvcs=false -buildmode=c-shared -o "$work/plugin.wasm" .) || return 1
  printf '%s: wasm size %s bytes\n' "$prefix" "$(stat -c %s "$work/plugin.wasm")"
  echo "$prefix: packing an unsigned development package"
  "$pursae" plugin pack -dir "$root" -wasm "$work/plugin.wasm" \
    -out "$work/pursae-web-app-dev.zip" >&2 || return 1
  PACKAGE="$work/pursae-web-app-dev.zip"
  PACKAGE_KIND="unsigned working-tree build"
  export PACKAGE PACKAGE_KIND PURSAE_DEV_UNSIGNED=1
  echo "$prefix: installing the unsigned development package"
}
