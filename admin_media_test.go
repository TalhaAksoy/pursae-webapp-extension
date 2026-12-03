package main

import (
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func TestMigratesLegacyDraftMedia(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("plugin_pursae_web_app_icon192", "/wp-content/uploads/old-icon.png")
	h.SetOption("plugin_pursae_web_app_mobile_2", "/wp-content/uploads/old-mobile.png")
	live := &config.Config{Icon192: config.Image{Src: "/wp-content/uploads/published.png"}}
	s := config.State{Live: live, Draft: config.Config{Mobile: []config.Image{{}, {Width: 720, Height: 1280, Label: "Old label"}}}}
	migrateMedia(&s)
	if !s.InlineMedia || s.Draft.Icon192.Src != "/wp-content/uploads/old-icon.png" || len(s.Draft.Mobile) != 1 || s.Draft.Mobile[0].Width != 720 || s.Draft.Mobile[0].Label != "Old label" || s.Live.Icon192.Src != "/wp-content/uploads/published.png" {
		t.Fatalf("unexpected migration: %#v", s)
	}
}

func TestInlineMediaFormAndUnsafePreview(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	var c config.Config
	applyStep(&c, 3, map[string]string{"mobile_1_src": "//bad.test/wp-content/uploads/file.png", "mobile_1_w": "720", "mobile_1_h": "1280"})
	errs := checkDraftMedia(c, 3)
	if len(errs) != 1 || errs[0] != "mobile_1" {
		t.Fatal(errs)
	}
	markup := mediaCard("mobile_1", "Mobile", 0, c.Mobile[0], func(a, b string) string { return a })
	if strings.Contains(markup, `<img alt="" src="//bad.test`) {
		t.Fatal("unsafe preview")
	}
	applyStep(&c, 3, map[string]string{"mobile_1_label": "stale label"})
	if hasImages(c.Mobile) || c.Mobile[0].Label != "" {
		t.Fatal("removal must clear screenshot metadata")
	}
}
