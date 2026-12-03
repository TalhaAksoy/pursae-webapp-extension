PURSAE ?= pursae
GO ?= go
PURSAE_SOURCE ?= ../pursae
VERSION := 0.1.0-rc.1
ZIP := $(CURDIR)/dist/pursae-web-app-$(VERSION).zip
.PHONY: setup test package verify verify-beta
setup:
	mkdir -p dist
	$(GO) work init 2>/dev/null || test -e go.work
	$(GO) work use . "$(PURSAE_SOURCE)"

test:
	$(GO) test ./...
	node --test tests/*.test.mjs

package:
	test -n "$(SIGNING_KEY)" && test -f "$(SIGNING_KEY)"
	mkdir -p dist
	$(PURSAE) plugin build -dir . -key "$(SIGNING_KEY)" -out "$(ZIP)"

verify:
	test -n "$(PUBLIC_KEY)"
	$(PURSAE) plugin verify -pub "$(PUBLIC_KEY)" "$(ZIP)"

# Host/device release gates are intentionally separate; see docs/release/test-environments.md.
verify-beta: test
	@test -z "$$(gofmt -l *.go internal/config/*.go)"
	bash -n tests/release/fixture.sh
	$(GO) vet ./...
	$(GO) test -race ./...
	@for file in assets/js/*.js tests/*.mjs tests/release/*.mjs; do node --check "$$file" || exit; done
	$(MAKE) package verify
	python tests/release/package_check.py "$$(command -v $(PURSAE))" "$(ZIP)" "$(PUBLIC_KEY)"
