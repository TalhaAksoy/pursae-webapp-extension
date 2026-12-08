package main

// Phase 6 admin tests: the promotion tab, its Studio-draft save path, the
// draft/publish separation and the plain-text copy handling.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func promotionForm(t *testing.T, page string) map[string]string {
	t.Helper()
	form := map[string]string{
		"pwa_revision":              fieldFrom(page, "pwa_revision"),
		"pwa_studio_revision":       fieldFrom(page, "pwa_studio_revision"),
		"pwa_step":                  "10",
		"pwa_action":                "save",
		"promotion_enabled":         "1",
		"promotion_placement":       "bottom",
		"promotion_opens_template":  "minimal",
		"promotion_message":         "Install this site as an app for quick access.",
		"promotion_delay":           "2",
		"promotion_min_pageviews":   "1",
		"promotion_min_visits":      "1",
		"promotion_devices":         "all",
		"promotion_only_native":     "1",
		"promotion_include_paths":   "/news\n/guides/",
		"promotion_exclude_paths":   "/account",
		"promotion_cooldown":        "7",
		"promotion_max_impressions": "3",
		"promotion_dismiss_action":  "session",
	}
	if form["pwa_revision"] == "" || form["pwa_studio_revision"] == "" {
		t.Fatal("promotion form is missing its revision fields")
	}
	return form
}

func TestPromotionTabRendersControlsAndPreviews(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Promotion.Enabled = true
	st.Draft.Promotion.Message = "A calm invitation"
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "10"}})
	markup := page.HTML
	for _, want := range []string{
		`id="pwa-promotion-admin"`,
		`data-pwa-preview-payload="`,
		`name="promotion_enabled"`,
		`name="promotion_placement" value="top"`,
		`name="promotion_placement" value="bottom"`,
		`name="promotion_placement" value="floating"`,
		`name="promotion_placement" value="inline"`,
		`name="promotion_placement" value="sheet"`,
		`name="promotion_opens_template"`,
		`name="promotion_message"`,
		`name="promotion_delay"`,
		`name="promotion_min_pageviews"`,
		`name="promotion_min_visits"`,
		`name="promotion_devices"`,
		`name="promotion_only_native"`,
		`name="promotion_include_paths"`,
		`name="promotion_exclude_paths"`,
		`name="promotion_cooldown"`,
		`name="promotion_max_impressions"`,
		`name="promotion_dismiss_action"`,
		`id="pwa_promotion_dismiss_action"`,
		`data-pwa-placement="top"`,
		`data-pwa-placement="bottom"`,
		`data-pwa-placement="floating"`,
		`data-pwa-placement="inline"`,
		`data-pwa-placement="sheet"`,
		`name="promotion_timing"`, `id="pwa-promotion-timing-map"`, `id="pwa-promotion-lifecycle"`,
		`data-pwa-promo-sim="install"`, `data-pwa-preview-feature="promotion"`,
		`data-save-draft`,
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("promotion tab is missing %q", want)
		}
	}
	if !strings.Contains(markup, `class="pwa-destination" aria-current="page">Share &amp; Promote`) {
		t.Fatal("the Share & Promote destination is not marked current")
	}
	if !strings.Contains(markup, `id="panel-promotion"`) {
		t.Fatal("the install banner panel is missing its anchor")
	}
	// The Site Preview payload carries the DRAFT promotion and the shared
	// app/design model (the phase-6 duplicate attribute was dead code).
	if !strings.Contains(markup, `&#34;message&#34;:&#34;A calm invitation&#34;`) {
		t.Fatalf("the Site Preview payload is missing the draft message")
	}
	if strings.Contains(markup, "data-pwa-promotion-payload") {
		t.Fatal("the dead phase-6 payload attribute is still rendered")
	}
	// The tab itself never writes: the stored value is unchanged after a GET.
	if got := storedStudio(t, h); got.Draft.Promotion.Placement != "bottom" || got.Live != nil {
		t.Fatalf("GET changed the stored studio value: %#v", got)
	}
}

func TestPromotionDraftSaveIsIsolatedUntilPublish(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	coreBefore, _ := h.Option(settingsKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "10"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: promotionForm(t, page.HTML)})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("draft save reported %v", n)
		}
	}
	stored := storedStudio(t, h)
	if !stored.Draft.Promotion.Enabled || stored.Draft.Promotion.DelayS != 2 || stored.Draft.Promotion.Placement != "bottom" || stored.Draft.Promotion.DismissAction != "session" {
		t.Fatalf("draft promotion = %#v", stored.Draft.Promotion)
	}
	if len(stored.Draft.Promotion.IncludePaths) != 2 || stored.Draft.Promotion.IncludePaths[1] != "/guides/" {
		t.Fatalf("include paths = %#v", stored.Draft.Promotion.IncludePaths)
	}
	if stored.Live != nil {
		t.Fatal("a draft save published something")
	}
	// The core rc.2 state is untouched, and the public head still has no island.
	if after, _ := h.Option(settingsKey); string(after) != string(coreBefore) {
		t.Fatal("draft save wrote the core state")
	}
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("draft promotion leaked publicly: %q", got)
	}

	// Publishing from the Publish tab writes the Studio live copy in the same
	// ordered action.
	publish := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if !strings.Contains(publish.HTML, `name="pwa_action" value="publish"`) {
		t.Fatal("a pending promotion draft is not publishable")
	}
	res = admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(publish.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(publish.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("publish reported %v", n)
		}
	}
	stored = storedStudio(t, h)
	if stored.Live == nil || !stored.Live.Promotion.Enabled {
		t.Fatalf("published promotion = %#v", stored.Live)
	}
	markup := head(wpgo.Context{}, "", nil)
	if !strings.Contains(markup, `"promotion":{"enabled":true`) {
		t.Fatalf("published promotion is not in the island: %q", markup)
	}
}

func TestPromotionInvalidSaveWritesNothing(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "10"}})
	form := promotionForm(t, page.HTML)
	form["promotion_delay"] = "601"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) == 0 {
		// The handler reports field errors through the rendered alert, not only
		// notices; both are acceptable as long as something is reported.
		if !strings.Contains(res.HTML, "Install banner needs attention") {
			t.Fatal("an invalid promotion save was not reported")
		}
	}
	if after, _ := h.Option(studio.OptionKey); string(after) != string(before) {
		t.Fatal("an invalid promotion save wrote the studio option")
	}
	if !strings.Contains(res.HTML, "promotion.delay_s") {
		t.Fatal("the invalid field is not marked")
	}
}

func TestPromotionCopyStoredAsTextNeverAsMarkup(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "10"}})
	form := promotionForm(t, page.HTML)
	form["promotion_message"] = `<img src=x onerror="alert(1)">`
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("copy was rejected: %v", n)
		}
	}
	if strings.Contains(res.HTML, `<img src=x onerror=`) {
		t.Fatal("raw copy reached the admin markup")
	}
	stored := storedStudio(t, h)
	if stored.Draft.Promotion.Message != `<img src=x onerror="alert(1)">` {
		t.Fatalf("copy was not stored as plain text: %q", stored.Draft.Promotion.Message)
	}
	if !strings.Contains(res.HTML, `&lt;img src=x onerror=`) {
		t.Fatal("the re-rendered form did not escape the copy")
	}
}

func TestStaleStudioRevisionDoesNotSavePromotion(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "10"}})
	form := promotionForm(t, page.HTML)
	form["pwa_studio_revision"] = "stale"
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if after, _ := h.Option(studio.OptionKey); string(after) != string(before) {
		t.Fatal("a stale Studio revision saved the promotion")
	}
}
