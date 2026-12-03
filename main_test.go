package main

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func TestUnpublishedAndDenied(t *testing.T) {
	if r := manifest(wpgo.Context{}, nil); r.Status != 503 {
		t.Fatal(r.Status)
	}
	if r := admin(wpgo.Context{}, wpgo.AdminRequest{Method: "POST", Form: map[string]string{"pwa_action": "publish", "pwa_step": "5"}}); r.HTML != "" {
		t.Fatal("unexpected admin access")
	}
}
func TestPublishedHook(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	s := config.State{Schema: config.Schema, Live: &config.Config{ID: "/", Name: "Name", ShortName: "Name", Start: "/", Scope: "/", Display: "standalone", Orientation: "any", Theme: "#222222", Background: "#ffffff", Lang: "en", Dir: "auto", Icon192: config.Image{Src: "/wp-content/uploads/icon192.png"}, Icon512: config.Image{Src: "/wp-content/uploads/icon512.png"}}}
	raw, _ := json.Marshal(s)
	h.SetOption(settingsKey, json.RawMessage(raw))
	markup := head(wpgo.Context{}, "", nil)
	if !strings.Contains(markup, manifestPath) {
		t.Fatal(markup)
	}
	foreign := `<link rel='manifest' href='/existing.json'>`
	if got := head(wpgo.Context{}, foreign, nil); got != foreign {
		t.Fatal(got)
	}
	r := manifest(wpgo.Context{}, nil)
	if r.Status != 200 || !strings.Contains(r.Headers["Cache-Control"], "no-cache") {
		t.Fatal(r)
	}
}
func TestShortcodeEscape(t *testing.T) {
	s := button("<script>", "x", "x", "x")
	if strings.Contains(s, "<script>") || !strings.Contains(s, "&lt;script&gt;") || !strings.Contains(s, "pwa-align-start") {
		t.Fatal(s)
	}
}
