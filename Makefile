# Pursae Web App — build and release tooling.
#
# Quick start (no assumptions about PATH):
#   make bootstrap GO=$HOME/.local/opt/go1.27.4/bin/go
#   make doctor    GO=$HOME/.local/opt/go1.27.4/bin/go
#   make verify-beta SIGNING_KEY=... PUBLIC_KEY=...
#
# See docs/release/rc2/build-environment.md for the toolchain table and
# docs/release/rc2/wasm-provenance.md for the reproducible-build evidence.
#
# GO defaults to "go" on PATH; pass GO=/path/to/go for a toolchain that is not
# on PATH. No developer-specific absolute path is stored in this file.

SHELL := /bin/bash
.DEFAULT_GOAL := help

GO             ?= go
NODE           ?= node
PYTHON         ?= python3
PURSAE         ?= $(CURDIR)/.tools/bin/pursae
PURSAE_SOURCE  ?= ../pursae
PURSAE_REF     ?= v0.6.6
PURSAE_COMMIT  ?= 869ab73a0e28bd1f41cf3357fcf4761d766ea4d4
PURSAE_REPO    ?= https://github.com/pursae/pursae.git
SIGNING_KEY    ?=
PUBLIC_KEY     ?=

# Go 1.27.1 is the minimum in go.mod; go1.27.4 is upstream's `toolchain` line
# and the toolchain rc.1 was built with (GOROOT paths embedded in its wasm).
GO_MIN           := $(shell awk '$$1=="go"{print $$2; exit}' go.mod)
GO_RECOMMENDED   ?= 1.27.4
NODE_MIN_MAJOR   ?= 20
NODE_RECOMMENDED ?= 24.22.1

# Rebuilds the CLI unless PURSAE was supplied on the command line or in the
# environment (origin "file" means the default above is still in effect).
PURSAE_IS_DEFAULT := $(if $(filter file,$(origin PURSAE)),1,0)

ROOT       := $(CURDIR)
DIST       := $(ROOT)/dist
WASM       := $(ROOT)/plugin.wasm
BUILD_ROOT := $(ROOT)/.build/repro
# Version lives in plugin.json only.
VERSION    := $(shell $(NODE) -e 'process.stdout.write(String(require("./plugin.json").version))' 2>/dev/null)
ZIP        := $(DIST)/pursae-web-app-$(VERSION).zip
GOFMT      := $(shell $(GO) env GOROOT 2>/dev/null)/bin/gofmt

# The official CLI (wpgo/internal/plugins/pkgtool/scaffold.go) builds with
#   go build -buildmode=c-shared
# and GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0. We use the same command and add
# -trimpath and -buildvcs=false so the output does not depend on the absolute
# checkout path, the Git revision or the working-tree state.
WASM_ENV   := GOOS=wasip1 GOARCH=wasm CGO_ENABLED=0
WASM_FLAGS := -trimpath -buildvcs=false -buildmode=c-shared

export GO NODE PYTHON PURSAE PURSAE_SOURCE PURSAE_REF PURSAE_COMMIT PURSAE_REPO \
	SIGNING_KEY PUBLIC_KEY GO_MIN GO_RECOMMENDED NODE_MIN_MAJOR NODE_RECOMMENDED \
	PURSAE_IS_DEFAULT ROOT DIST BUILD_ROOT VERSION ZIP WASM FORCE

# Every target that compiles or signs the plugin first proves that the SDK
# checkout is the pinned, clean upstream commit and that go.work uses it.
.PHONY: help bootstrap setup doctor sdk-check build lint test package verify verify-beta \
	verify-reproducibility verify-package-reproducibility provenance report-tests clean

help: ## List the targets
	@printf 'Pursae Web App %s\n\n' "$(if $(VERSION),$(VERSION),unknown)"
	@awk 'BEGIN{FS=":.*## "} /^[a-zA-Z0-9_.-]+:.*## /{printf "  %-22s %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@printf '\nVariables: GO=%s NODE=%s PURSAE=%s PURSAE_SOURCE=%s\n' \
		"$(GO)" "$(NODE)" "$(PURSAE)" "$(PURSAE_SOURCE)"

bootstrap: ## Clone/verify the pinned SDK, build the CLI, write go.work
	@bash scripts/bootstrap.sh

setup: bootstrap ## Alias of bootstrap (kept for older instructions)

doctor: ## Check the toolchain, CLI, SDK checkout, go.work and dist
	@bash scripts/doctor.sh

sdk-check: ## Refuse to build unless the SDK pin, cleanliness and go.work are correct
	@bash scripts/check-sdk.sh

build: sdk-check ## Compile plugin.wasm with the official CLI's go build command
	@test -f go.work || { echo "error: go.work is missing; run 'make bootstrap' first." >&2; exit 1; }
	GOFLAGS= $(WASM_ENV) $(GO) build $(WASM_FLAGS) -o "$(WASM)" .

lint: ## gofmt check, go vet and node --check
	@test -f go.work || { echo "error: go.work is missing; run 'make bootstrap' first." >&2; exit 1; }
	@test -x "$(GOFMT)" || { echo "error: gofmt not found at $(GOFMT); pass GO=/path/to/go" >&2; exit 1; }
	@files=$$(find . -type f -name '*.go' -not -path './.build/*' -not -path './.tools/*'); \
		bad=$$($(GOFMT) -l $$files); \
		if [ -n "$$bad" ]; then echo "gofmt needed for:"; echo "$$bad"; exit 1; fi
	$(GO) vet ./...
	@for file in assets/js/*.js tests/*.mjs tests/release/*.mjs; do $(NODE) --check "$$file" || exit 1; done
	@for file in scripts/*.sh tests/release/*.sh; do bash -n "$$file" || exit 1; done
	@PYTHONPYCACHEPREFIX="$(BUILD_ROOT)/pycache" $(PYTHON) -m py_compile scripts/*.py tests/release/*.py && echo "python: syntax ok"

test: ## Unit tests (Go and Node)
	@test -f go.work || { echo "error: go.work is missing; run 'make bootstrap' first." >&2; exit 1; }
	$(GO) test ./...
	$(NODE) --test tests/*.test.mjs

package: build ## Build and sign dist/pursae-web-app-<version>.zip (never silently replaced)
	@test -n "$(VERSION)" || { echo "error: could not read \"version\" from plugin.json (is $(NODE) available?)" >&2; exit 1; }
	@test -n "$(SIGNING_KEY)" && test -f "$(SIGNING_KEY)" || { echo "error: SIGNING_KEY=<private key> must point to an existing file" >&2; exit 1; }
	@bash scripts/pack.sh

verify: ## Verify the signed ZIP against PUBLIC_KEY
	@test -n "$(PUBLIC_KEY)" && test -f "$(PUBLIC_KEY)" || { echo "error: PUBLIC_KEY=<public key> must point to an existing file" >&2; exit 1; }
	@test -n "$(VERSION)" || { echo "error: could not read \"version\" from plugin.json" >&2; exit 1; }
	$(PURSAE) plugin verify -pub "$(PUBLIC_KEY)" "$(ZIP)"

verify-reproducibility: sdk-check ## Build HEAD twice in different dirs and compare wasm hashes
	@bash scripts/reproducibility.sh

verify-package-reproducibility: sdk-check ## Build the signed package twice from this tree and compare zip hashes
	@test -n "$(SIGNING_KEY)" && test -f "$(SIGNING_KEY)" || { echo "error: SIGNING_KEY=<private key> must point to an existing file" >&2; exit 1; }
	@bash scripts/package-reproducibility.sh

# Machine-generated evidence. Both targets only record values they measured: a
# missing artifact, a mismatched version or a failed verification aborts them
# instead of producing a stale report.
provenance: ## Write docs/release/<version>/provenance.json from the built package
	@test -n "$(PUBLIC_KEY)" && test -f "$(PUBLIC_KEY)" || { echo "error: PUBLIC_KEY=<public key> must point to an existing file" >&2; exit 1; }
	@test -f "$(ZIP)" || { echo "error: $(ZIP) is missing; run 'make package SIGNING_KEY=...' first" >&2; exit 1; }
	@test -f "$(WASM)" || { echo "error: $(WASM) is missing; run 'make build' first" >&2; exit 1; }
	$(PYTHON) scripts/provenance.py

report-tests: ## Run the Go/Node suites and write docs/release/<version>/test-results.json
	$(PYTHON) scripts/report_tests.py

# Host/device release gates are intentionally separate; see docs/release/test-environments.md.
verify-beta: sdk-check test ## Full release gate (format, vet, race, package, verification)
	@test -f go.work || { echo "error: go.work is missing; run 'make bootstrap' first." >&2; exit 1; }
	@test -x "$(GOFMT)" || { echo "error: gofmt not found at $(GOFMT)" >&2; exit 1; }
	@files=$$(find . -type f -name '*.go' -not -path './.build/*' -not -path './.tools/*'); \
		bad=$$($(GOFMT) -l $$files); \
		if [ -n "$$bad" ]; then echo "gofmt needed for:"; echo "$$bad"; exit 1; fi
	bash -n tests/release/fixture.sh
	$(GO) vet ./...
	$(GO) test -race ./...
	@for file in assets/js/*.js tests/*.mjs tests/release/*.mjs; do $(NODE) --check "$$file" || exit 1; done
	@for file in scripts/*.sh tests/release/*.sh; do bash -n "$$file" || exit 1; done
	@PYTHONPYCACHEPREFIX="$(BUILD_ROOT)/pycache" $(PYTHON) -m py_compile scripts/*.py tests/release/*.py
	$(MAKE) package verify
	$(PYTHON) tests/release/package_check.py "$$(command -v $(PURSAE))" "$(ZIP)" "$(PUBLIC_KEY)"

clean: ## Remove plugin.wasm and .build (never dist/ or release/)
	rm -f "$(WASM)"
	rm -rf "$(ROOT)/.build"
	@echo "clean: removed plugin.wasm and .build; dist/ and release/ were not touched"
