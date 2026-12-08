package main

import (
	"encoding/json"
	"html"
	"strings"
	"testing"
	"time"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// liveCheckAttribute decodes the Publish-tab snapshot the browser check reads.
func liveCheckAttribute(t *testing.T, markup string) (string, liveCheck) {
	t.Helper()
	const prefix = `data-pwa-live-check="`
	start := strings.Index(markup, prefix)
	if start < 0 {
		t.Fatal("Publish tab has no live check snapshot")
	}
	rest := markup[start+len(prefix):]
	end := strings.Index(rest, `"`)
	if end < 0 {
		t.Fatal("live check snapshot is not a terminated attribute")
	}
	raw := html.UnescapeString(rest[:end])
	var check liveCheck
	if err := json.Unmarshal([]byte(raw), &check); err != nil {
		t.Fatalf("live check snapshot: %v", err)
	}
	return raw, check
}

func liveCheckFixture() config.State {
	live := config.Config{ID: "/", Name: "Live name", ShortName: "Live", Start: "/", Scope: "/", Display: "standalone", Orientation: "any", Theme: "#222222", Background: "#ffffff", Lang: "en", Dir: "auto",
		Icon192: config.Image{Src: "/wp-content/uploads/icon192.png"}, Icon512: config.Image{Src: "/wp-content/uploads/icon512.png"}}
	draft := live
	draft.Name = "Draft name"
	return config.State{Schema: config.Schema, Draft: draft, Live: &live, Identity: "/", Updated: "2026-01-01T00:00:00Z"}
}

func TestLiveCheckUsesPublishedSnapshotOnly(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	markup := renderAdmin(liveCheckFixture(), 5, nil, false, false, func(en, tr string) string { return en })
	raw, check := liveCheckAttribute(t, markup)
	if check.Page != "https://example.test/" || check.Manifest != "https://example.test"+manifestPath || check.Uploads != "/wp-content/uploads/" || !check.Published {
		t.Fatalf("unexpected live check target: %#v", check)
	}
	if check.Expected == nil || check.Expected.Name != "Live name" || len(check.Expected.Icons) != 2 {
		t.Fatalf("expected payload must be the published manifest: %#v", check.Expected)
	}
	if strings.Contains(raw, "Draft name") {
		t.Fatal("unpublished draft leaked into the live check snapshot")
	}
	if !strings.Contains(markup, `id="pwa-live-check"`) || !strings.Contains(markup, `role="status" aria-live="polite"`) {
		t.Fatal("live check control or its status region is missing")
	}
}

func TestLiveCheckUnpublishedDiagnostic(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test/sub/")
	s := liveCheckFixture()
	s.Live, s.Identity = nil, ""
	_, check := liveCheckAttribute(t, renderAdmin(s, 5, nil, false, false, func(en, tr string) string { return en }))
	if check.Published || check.Expected != nil {
		t.Fatalf("withdrawn app must not carry a published payload: %#v", check)
	}
	if check.Page != "https://example.test/sub/" || check.Manifest != "https://example.test/sub"+manifestPath || check.Uploads != "/sub/wp-content/uploads/" {
		t.Fatalf("subdirectory target: %#v", check)
	}
}

func TestLiveCheckEscapesAndRejectsUnsafeTargets(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	s := liveCheckFixture()
	s.Live.Name = `" onmouseover="alert(1)`
	markup := renderAdmin(s, 5, nil, false, false, func(en, tr string) string { return en })
	if strings.Contains(markup, `onmouseover="alert(1)`) {
		t.Fatal("live check snapshot can break out of its attribute")
	}
	if _, ok := liveCheckFor(nil, studio.Defaults(), "javascript:alert(1)"); ok {
		t.Fatal("unsafe site option must not be checked")
	}
	if _, ok := liveCheckFor(nil, studio.Defaults(), "https://example.test/../x"); ok {
		t.Fatal("unsafe site path must not be checked")
	}
	invalid := liveCheckFixture()
	invalid.Live.Name = ""
	_, check := liveCheckAttribute(t, renderAdmin(invalid, 5, nil, false, false, func(en, tr string) string { return en }))
	if !check.Published || check.Expected != nil {
		t.Fatalf("an invalid publication stays published without a comparable payload: %#v", check)
	}
}

// RC.5 §18 D: the browser check also verifies the page a QR "landing" target
// encodes, because the plugin cannot look a page up on the server (no
// `posts:read`). The snapshot carries the exact address, the component marker
// and whether that address is already published or would be published next.
func TestLiveCheckIncludesLandingDestination(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")

	published := liveCheckFixture()
	st := studio.Defaults()
	st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	_, check := liveCheckAttribute(t, renderAdminWithStudio(published, st, 5, nil, false, false, func(en, tr string) string { return en }))
	if check.Landing == nil || check.Landing.URL != "https://example.test/app/" || check.Landing.Marker != landingMarker || check.Landing.Scope != "draft" {
		t.Fatalf("draft landing destination = %#v", check.Landing)
	}

	// The same section published: the address is now the live one.
	live := studio.Publish(st, time.Unix(1700000000, 0).UTC())
	_, check = liveCheckAttribute(t, renderAdminWithStudio(published, live, 5, nil, false, false, func(en, tr string) string { return en }))
	if check.Landing == nil || check.Landing.Scope != "published" {
		t.Fatalf("published landing destination = %#v", check.Landing)
	}

	// A QR that does not target the landing page needs no landing check.
	home := studio.Defaults()
	home.Draft.QR = studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	_, check = liveCheckAttribute(t, renderAdminWithStudio(published, home, 5, nil, false, false, func(en, tr string) string { return en }))
	if check.Landing != nil {
		t.Fatalf("home target carried a landing check: %#v", check.Landing)
	}

	// A disabled/invalid landing page never becomes a checked destination.
	off := studio.Defaults()
	off.Draft.QR = home.Draft.QR
	off.Draft.QR.Target = "landing"
	_, check = liveCheckAttribute(t, renderAdminWithStudio(published, off, 5, nil, false, false, func(en, tr string) string { return en }))
	if check.Landing != nil {
		t.Fatalf("disabled landing page was offered as a destination: %#v", check.Landing)
	}
}
