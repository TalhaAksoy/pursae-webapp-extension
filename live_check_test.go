package main

import (
	"encoding/json"
	"html"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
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
	if _, ok := liveCheckFor(nil, "javascript:alert(1)"); ok {
		t.Fatal("unsafe site option must not be checked")
	}
	if _, ok := liveCheckFor(nil, "https://example.test/../x"); ok {
		t.Fatal("unsafe site path must not be checked")
	}
	invalid := liveCheckFixture()
	invalid.Live.Name = ""
	_, check := liveCheckAttribute(t, renderAdmin(invalid, 5, nil, false, false, func(en, tr string) string { return en }))
	if !check.Published || check.Expected != nil {
		t.Fatalf("an invalid publication stays published without a comparable payload: %#v", check)
	}
}
