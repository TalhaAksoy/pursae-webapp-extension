package main

// Golden byte-identity fixtures for the public output. They were captured from
// the rc.2 implementation BEFORE the Studio phase 1 code changed `head` or
// `button`, and every later change must keep producing exactly these bytes while
// no Studio module is published (docs/studio/ARCHITECTURE.md §3/R4, §10.3).
//
// Regenerate deliberately with PURSAE_UPDATE_GOLDEN=1 only after a reviewed
// output change; a silent regeneration would defeat the purpose of the fixture.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

const goldenPath = "tests/fixtures/studio/golden-rc2.json"

// goldenState is a realistic rc.2 publication: both icons, an Apple icon, two
// mobile and one desktop screenshot, one shortcut, categories and a custom
// install label.
func goldenState() config.State {
	live := config.Config{
		ID: "/", Name: "Example & <App>", ShortName: "Example", Description: "An \"example\" app.",
		Start: "/", Scope: "/", Display: "standalone", Orientation: "any",
		Theme: "#181818", Background: "#ffffff", Lang: "en", Dir: "auto",
		Icon192:      config.Image{Src: "/wp-content/uploads/icon-192.png", Width: 192, Height: 192},
		Icon512:      config.Image{Src: "/wp-content/uploads/icon-512.png", Width: 512, Height: 512},
		Apple:        config.Image{Src: "/wp-content/uploads/apple-180.png", Width: 180, Height: 180},
		Mobile:       []config.Image{{Src: "/wp-content/uploads/m1.png", Width: 720, Height: 1280, Label: "Home"}},
		Desktop:      []config.Image{{Src: "/wp-content/uploads/d1.jpg", Width: 1280, Height: 720}},
		Categories:   "news, weather",
		Shortcuts:    []config.Shortcut{{Name: "Latest", Target: "/latest/", Description: "Newest posts"}},
		InstallLabel: "",
	}
	return config.State{Schema: config.Schema, Draft: live, Live: &live, Identity: "/", Updated: "2026-01-02T03:04:05Z"}
}

// goldenOutputs renders every public surface whose bytes must not change while
// all Studio modules are off.
func goldenOutputs(t *testing.T, h *wpgotest.Host, s config.State) map[string]string {
	t.Helper()
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(settingsKey, json.RawMessage(raw))
	return map[string]string{
		"head-empty":             head(wpgo.Context{}, "", nil),
		"head-foreign":           head(wpgo.Context{}, `<meta name="x" content="y">`+"\n", nil),
		"head-existing-manifest": head(wpgo.Context{}, `<link rel='manifest' href='/existing.json'>`+"\n", nil),
		"shortcode-default":      button("", "", "", ""),
		"shortcode-custom":       button("Get <the> app", "large", "outline", "center"),
		"shortcode-invald":       button("x", "huge", "fancy", "middle"),
	}
}

func TestGoldenRC2PublicOutputIsByteIdentical(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	got := goldenOutputs(t, h, goldenState())

	if os.Getenv("PURSAE_UPDATE_GOLDEN") == "1" {
		if err := os.MkdirAll(filepath.Dir(goldenPath), 0o755); err != nil {
			t.Fatal(err)
		}
		raw, err := json.MarshalIndent(got, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(goldenPath, append(raw, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
		t.Logf("wrote %s", goldenPath)
		return
	}

	raw, err := os.ReadFile(goldenPath)
	if err != nil {
		t.Fatalf("golden fixture missing (%v); capture it before changing public output", err)
	}
	var want map[string]string
	if err := json.Unmarshal(raw, &want); err != nil {
		t.Fatal(err)
	}
	for name, expected := range want {
		if got[name] != expected {
			t.Errorf("%s changed:\n got: %q\nwant: %q", name, got[name], expected)
		}
	}
	if len(got) != len(want) {
		t.Fatalf("golden fixture covers %d cases, test renders %d", len(want), len(got))
	}
}

// TestGoldenTurkishShortcode pins the localized default label too; the Turkish
// fixture is captured with the same mechanism.
func TestGoldenTurkishShortcode(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "tr_TR")
	s := goldenState()
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(settingsKey, json.RawMessage(raw))
	got := button("", "", "", "")
	const path = "tests/fixtures/studio/golden-tr.txt"
	if os.Getenv("PURSAE_UPDATE_GOLDEN") == "1" {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("golden fixture missing: %v", err)
	}
	if got != string(want) {
		t.Fatalf("Turkish shortcode changed:\n got: %q\nwant: %q", got, string(want))
	}
}
