package main

import (
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func TestStaleAdminFormDoesNotOverwriteDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "1"}})
	marker := `name="pwa_revision" value="`
	_, tail, ok := strings.Cut(page.HTML, marker)
	revision, _, ends := strings.Cut(tail, `"`)
	if !ok || !ends || len(revision) != 64 {
		t.Fatal("revision not rendered")
	}
	form := map[string]string{"pwa_revision": revision, "pwa_step": "1", "pwa_action": "save", "name": "First editor", "short_name": "Fixture", "lang": "en", "dir": "auto", "app_id": "/", "scope": "/", "start": "/"}
	req := wpgo.AdminRequest{User: user, Method: "POST", Form: form}
	saved := admin(wpgo.Context{}, req)
	if len(saved.Notices) != 1 || saved.Notices[0].Message != "Draft saved." {
		t.Fatal(saved.Notices)
	}
	before, err := load()
	if err != nil || before.Draft.Name != "First editor" {
		t.Fatal(before, err)
	}
	form["name"] = "Second stale editor"
	stale := admin(wpgo.Context{}, req)
	if !strings.Contains(stale.HTML, "another tab or session") {
		t.Fatal("stale request was not rejected")
	}
	after, err := load()
	if err != nil || stateRevision(before) != stateRevision(after) {
		t.Fatal("stale request changed settings", err)
	}
}

func TestPublicationComparisonIgnoresEmptyOptionalLists(t *testing.T) {
	a := config.Config{Name: "Published", Mobile: []config.Image{}, Shortcuts: []config.Shortcut{}}
	b := config.Config{Name: "Published"}
	if !equalPublication(a, b) {
		t.Fatal("empty optional lists should not republish")
	}
	b.Mobile = []config.Image{{Src: "/wp-content/uploads/example.png"}}
	if equalPublication(a, b) {
		t.Fatal("changed screenshots must be pending publication")
	}
}

func TestRedesignKeepsModesAndEscapesDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	l := func(en, tr string) string { return en }
	c := defaults()
	c.Name = `<script>alert(1)</script>`
	first := renderAdmin(config.State{Draft: c}, 1, nil, false, false, l)
	if strings.Contains(first, "<script>alert(1)</script>") || !strings.Contains(first, "First-time setup") || !strings.Contains(first, `<details class="pwa-details"><summary>Advanced settings`) {
		t.Fatal("setup safety or workflow")
	}
	managed := renderAdmin(config.State{Draft: c, Identity: "/"}, 1, nil, false, false, l)
	if strings.Contains(managed, "First-time setup") || !strings.Contains(managed, "Discard changes") || !strings.Contains(managed, `maxlength="512" readonly`) {
		t.Fatal("editing workflow or stable identity")
	}
}

// TestAdminScreenRendersSiteLayout: the admin scripts get the site's own uploads
// prefix and REST base instead of assuming the site root. A subdirectory install
// (https://host/sub) serves both under /sub, so hard-coded root paths would
// break the picker, the preview and the upload.
func TestAdminScreenRendersSiteLayout(t *testing.T) {
	for _, tc := range []struct {
		home, uploads, rest string
	}{
		{"https://example.test", "/wp-content/uploads/", "/wp-json/wp/v2/media"},
		{"https://example.test/sub", "/sub/wp-content/uploads/", "/sub/wp-json/wp/v2/media"},
		{"https://example.test/sub/", "/sub/wp-content/uploads/", "/sub/wp-json/wp/v2/media"},
		{"http://localhost:18829", "/wp-content/uploads/", "/wp-json/wp/v2/media"},
	} {
		t.Run(tc.home, func(t *testing.T) {
			h := wpgotest.New(t)
			h.SetOption("home", tc.home)
			markup := renderAdmin(config.State{Draft: defaults()}, 2, nil, false, false, func(en, tr string) string { return en })
			for _, want := range []string{
				`data-pwa-home="https://example.test"`,
				`data-pwa-uploads="` + tc.uploads + `"`,
				`data-pwa-rest="` + tc.rest + `"`,
			} {
				if tc.home == "http://localhost:18829" && strings.Contains(want, "example.test") {
					want = `data-pwa-home="http://localhost:18829"`
				}
				if !strings.Contains(markup, want) {
					t.Fatalf("%s: admin screen is missing %s", tc.home, want)
				}
			}
			// The rendered values are exactly what the shared vector file calls the
			// layout of this home, so the browser and the server agree by test.
			if layout, ok := layoutFor(tc.home); !ok || layout.Uploads != tc.uploads || layout.Rest != tc.rest {
				t.Fatalf("%s: layout %#v ok=%v", tc.home, layout, ok)
			}
		})
	}
}

// TestAdminScreenLayoutRejectsUnusableSiteURL keeps the fallback explicit: an
// empty or non-http(s) home renders empty layout attributes, and the admin
// scripts then stay in their no-JavaScript mode instead of guessing paths.
func TestAdminScreenLayoutRejectsUnusableSiteURL(t *testing.T) {
	for _, home := range []string{"", "not a url", "ftp://example.test", "https://user:pass@example.test"} {
		if layout, ok := layoutFor(home); ok {
			t.Fatalf("%q produced a layout: %#v", home, layout)
		}
	}
	wpgotest.New(t)
	markup := renderAdmin(config.State{Draft: defaults()}, 2, nil, false, false, func(en, tr string) string { return en })
	if !strings.Contains(markup, `data-pwa-uploads="" data-pwa-rest=""`) {
		t.Fatal("an unusable site URL must render empty layout attributes")
	}
}

// TestLiveCheckPanelAndButtonHaveDistinctIDs: the live-check panel is the anchor
// target of the Publish sub-nav, while the button keeps the id the module binds
// to. A duplicate id made querySelector return the panel and the first run wipe
// its own status/output (caught by the Phase 7 visual harness).
func TestLiveCheckPanelAndButtonHaveDistinctIDs(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": "5"}}).HTML
	if got := strings.Count(markup, `id="pwa-live-check"`); got != 1 {
		t.Fatalf("%d elements use id=pwa-live-check, want 1", got)
	}
	if got := strings.Count(markup, `id="pwa-live-check-panel"`); got != 1 {
		t.Fatalf("%d elements use id=pwa-live-check-panel, want 1", got)
	}
	if !strings.Contains(markup, `href="#pwa-live-check-panel"`) {
		t.Fatal("the Publish sub-nav does not link to the live-check panel")
	}
}
