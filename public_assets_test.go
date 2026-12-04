package main

// Phase 8b (F2): the Studio stylesheets travel with the server-rendered markup.
//
// These tests pin the three properties the cold-cache layout shift fix depends
// on: the tag carries the exact URL Pursae serves the package asset from, it is
// written immediately before the markup it styles, and it appears at most once
// per page (the dedupe guard resets in the wp_head filter). install.js keeps its
// lazy insertion as a no-duplicate fallback and looks for the same marker
// attribute these tests assert.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

const (
	landingStyleMarker = `data-pwa-landing-css`
	qrStyleMarker      = `data-pwa-qr-css`
)

// wantStyleTag is the tag Pursae's own asset route serves. The host writes
// /wp-content/plugins/<slug>/assets/<src>?ver=<plugin version>
// (pursae/internal/server/plugins_host.go, pluginAssetURL), so the plugin must
// produce the byte-identical URL or the browser would fetch the sheet twice.
func wantStyleTag(file, marker string) string {
	return `<link rel="stylesheet" href="/wp-content/plugins/pursae-web-app/assets/css/` + file +
		`?ver=` + pluginVersion() + `" ` + marker + `>`
}

func TestPluginAssetURLMatchesTheServedURL(t *testing.T) {
	if got := pluginVersion(); got != "0.1.0-rc.4" {
		t.Fatalf("embedded plugin.json version is %q", got)
	}
	// The URL the fixture serves for install.css (captured from the running
	// fixture) is
	//   /wp-content/plugins/pursae-web-app/assets/css/install.css?ver=0.1.0-rc.4
	// and pluginAssetURL builds the same shape.
	if got, want := pluginAssetURL("css/install.css"), "/wp-content/plugins/pursae-web-app/assets/css/install.css?ver=0.1.0-rc.4"; got != want {
		t.Fatalf("pluginAssetURL = %q, want %q", got, want)
	}
}

func TestLandingEmitsItsStylesheetBeforeTheMarkup(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, publishedLandingStudio(t, nil))

	out := landingHTML()
	tag := wantStyleTag("landing.css", landingStyleMarker)
	if !strings.HasPrefix(out, tag+"\n") {
		t.Fatalf("landing output does not start with its stylesheet tag:\n%q", out[:min(len(out), 220)])
	}
	if strings.Index(out, tag) > strings.Index(out, `class="pwa-landing`) {
		t.Fatal("the stylesheet tag is emitted after the landing markup")
	}
	if contains(out, qrStyleMarker) {
		t.Fatal("a landing page without the QR slot emitted qr.css")
	}
	// One tag per page: the second placement on the same page gets no duplicate.
	if second := landingHTML(); second != "" && contains(second, "<link") {
		t.Fatalf("the second landing placement emitted another stylesheet: %q", second)
	}
}

func TestQRCodeEmitsItsStylesheetBeforeTheMarkup(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	sections := studio.DefaultSections()
	sections.QR.Enabled = true
	sections.QR.Target = "home"
	generated, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	sections.QR.Generated = generated
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: sections, Live: &sections})

	out := qrHTML()
	tag := wantStyleTag("qr.css", qrStyleMarker)
	if !strings.HasPrefix(out, tag+"\n") {
		t.Fatalf("QR output does not start with its stylesheet tag: %q", out[:min(len(out), 220)])
	}
	if strings.Index(out, tag) > strings.Index(out, `<figure class="pwa-qr"`) {
		t.Fatal("the stylesheet tag is emitted after the QR markup")
	}
	if contains(qrHTML(), "<link") {
		t.Fatal("the second QR placement on the same page emitted another stylesheet")
	}
}

func TestLandingWithQRSlotEmitsOnlyLandingCSS(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	sections := studio.DefaultSections()
	sections.Landing.Enabled = true
	sections.Landing.Path = "/app/"
	sections.Landing.Headline = "Live headline"
	sections.Landing.ShowQR = true
	sections.QR.Enabled = true
	generated, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	sections.QR.Generated = generated
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: sections, Live: &sections})

	out := landingHTML()
	if got := strings.Count(out, wantStyleTag("landing.css", landingStyleMarker)); got != 1 {
		t.Fatalf("%d copies of landing.css, want 1", got)
	}
	// The landing page's QR slot is part of the landing section and is styled by
	// landing.css; qr.css belongs to the QR shortcode's own figure.
	if contains(out, qrStyleMarker) {
		t.Fatal("the landing page requested qr.css for its own QR slot")
	}
	if !contains(out, `class="pwa-landing__qr"`) {
		t.Fatal("the landing QR slot did not render")
	}
	// The shortcode on the same page still gets its own stylesheet once.
	combined := out + qrHTML()
	if got := strings.Count(combined, wantStyleTag("qr.css", qrStyleMarker)); got != 1 {
		t.Fatalf("%d copies of qr.css on a page with both surfaces, want 1", got)
	}
}

func TestStyleGuardResetsForEveryPage(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, publishedLandingStudio(t, nil))

	first := landingHTML()
	if !contains(first, "<link") {
		t.Fatal("the first page did not emit the stylesheet")
	}
	// The wp_head filter runs once per front-end page; it is what ends the
	// per-page dedupe window.
	_ = head(wpgo.Context{}, "<title>next page</title>", nil)
	second := landingHTML()
	if !contains(second, "<link") {
		t.Fatalf("the next page lost its stylesheet: %q", second[:min(len(second), 200)])
	}
}

func TestAllOffPageEmitsNoStudioStylesheet(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	if got := landingHTML(); got != "" {
		t.Fatalf("disabled landing rendered %q", got)
	}
	if got := qrHTML(); got != "" {
		t.Fatalf("disabled QR rendered %q", got)
	}
	if contains(head(wpgo.Context{}, "", nil), "landing.css") {
		t.Fatal("an all-off head mentions landing.css")
	}
}

func TestDisabledModuleEmitsNoStylesheet(t *testing.T) {
	resetPublicStyles()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	sections := studio.DefaultSections()
	// Landing on but invalid (no path): the module must render nothing at all,
	// including its stylesheet.
	sections.Landing.Enabled = true
	sections.Landing.Path = ""
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: sections, Live: &sections})
	if got := landingHTML(); got != "" {
		t.Fatalf("an invalid landing section rendered %q", got)
	}
}

func contains(haystack, needle string) bool { return strings.Contains(haystack, needle) }

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

var _ = config.MobileLimit
