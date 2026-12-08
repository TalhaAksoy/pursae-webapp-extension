package main

// Phase 4 admin tab: the landing page draft save path, its validation and the
// server-rendered draft preview. Nothing here may touch the published state.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func landingAdminPage(t *testing.T, h *wpgotest.Host) string {
	t.Helper()
	page := admin(wpgo.Context{}, wpgo.AdminRequest{
		User:  &wpgo.User{Caps: []string{"manage_options"}},
		Query: map[string]string{"step": strconvItoa(landingStep)},
	})
	if page.HTML == "" {
		t.Fatal("admin page is empty")
	}
	return page.HTML
}

func landingForm(t *testing.T, markup string) map[string]string {
	t.Helper()
	form := map[string]string{
		"pwa_step":            strconvItoa(landingStep),
		"pwa_action":          "save",
		"pwa_revision":        fieldFrom(markup, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(markup, "pwa_studio_revision"),
		"landing_enabled":     "1",
		"landing_template":    "editorial",
		"landing_path":        "/app/",
		"landing_headline":    "Try the app",
		"landing_intro":       "Short and useful.",
		"landing_support_url": "mailto:support@example.test",
		"landing_show_qr":     "1",
		"landing_benefit_1":   "Works in your browser",
		"landing_faq_q_1":     "Is it free?",
		"landing_faq_a_1":     "Yes.",
	}
	if form["pwa_revision"] == "" || form["pwa_studio_revision"] == "" {
		t.Fatal("landing form is missing its revision fields")
	}
	return form
}

func TestLandingAdminTabRendersControlsAndDraftPreview(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing.Enabled = true
	st.Draft.Landing.Template = "showcase"
	st.Draft.Landing.Headline = "Draft headline"
	seedStudio(t, h, st)
	markup := landingAdminPage(t, h)
	for _, want := range []string{
		`id="pwa-landing-admin"`, `name="landing_enabled"`, `name="landing_template"`,
		`name="landing_full_description"`, `name="landing_support_url"`, `name="landing_path"`,
		`name="landing_show_qr"`, `id="pwa-landing-create"`, `id="pwa-landing-copy"`,
		`id="pwa-landing-check"`, `id="pwa-landing-faq-add"`, `id="pwa-landing-page-status"`,
		`id="pwa-landing-connect"`, `id="pwa-landing-lifecycle"`, `id="pwa-landing-benefit-add"`,
		`data-pwa-landing-preview="minimal"`, `data-pwa-landing-preview="showcase"`,
		`data-pwa-landing-preview="editorial"`, "Add highlight", "Add question", "Draft headline",
		`data-pwa-preview-feature="landing"`, "Your site · draft preview",
		`name="landing_owned_page_id"`,
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("landing tab missing %q", want)
		}
	}
	// Only the selected template is visible without JavaScript.
	if strings.Count(markup, "data-pwa-landing-preview=") != 3 {
		t.Fatal("draft preview does not render all three templates")
	}
}

func TestLandingAdminSaveWritesOnlyTheStudioDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	beforeCore, _ := h.Option(settingsKey)
	markup := landingAdminPage(t, h)
	res := admin(wpgo.Context{}, wpgo.AdminRequest{
		User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: landingForm(t, markup),
	})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" || !strings.Contains(res.Notices[0].Message, "Landing page draft saved") {
		t.Fatalf("notices = %#v", res.Notices)
	}
	st, err := loadStudio()
	if err != nil {
		t.Fatal(err)
	}
	got := st.Draft.Landing
	if !got.Enabled || got.Template != "editorial" || got.Path != "/app/" || got.Headline != "Try the app" || got.SupportURL != "mailto:support@example.test" {
		t.Fatalf("draft landing = %#v", got)
	}
	if len(got.Benefits) != 1 || got.Benefits[0] != "Works in your browser" {
		t.Fatalf("draft benefits = %#v", got.Benefits)
	}
	if len(got.FAQ) != 1 || got.FAQ[0].Q != "Is it free?" {
		t.Fatalf("draft FAQ = %#v", got.FAQ)
	}
	if st.Live != nil {
		t.Fatal("a draft save published the Studio value")
	}
	if after, _ := h.Option(settingsKey); string(beforeCore) != string(after) {
		t.Fatal("landing draft save rewrote the core state")
	}
	// Nothing public changed.
	if out := landingHTML(); out != "" {
		t.Fatalf("draft landing rendered publicly: %q", out)
	}
}

func TestLandingAdminSaveRejectsUnsafeSupportURL(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)
	markup := landingAdminPage(t, h)
	for _, bad := range []string{"javascript:alert(1)", "//evil.test/x", "http://evil.test/"} {
		form := landingForm(t, markup)
		form["landing_support_url"] = bad
		res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
		if !strings.Contains(res.HTML, "landing.support_url") {
			t.Fatalf("%q was not reported as invalid", bad)
		}
		for _, n := range res.Notices {
			if n.Type == "success" {
				t.Fatalf("%q produced a success notice", bad)
			}
		}
		after, _ := h.Option(studio.OptionKey)
		if string(before) != string(after) {
			t.Fatalf("%q rewrote the Studio option", bad)
		}
	}
}

func TestLandingAdminStoresXSSAsText(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	markup := landingAdminPage(t, h)
	form := landingForm(t, markup)
	form["landing_headline"] = `<script>alert(1)</script>`
	form["landing_faq_q_1"] = `<img src=x onerror=alert(1)>`
	admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
	st, err := loadStudio()
	if err != nil {
		t.Fatal(err)
	}
	if st.Draft.Landing.Headline != `<script>alert(1)</script>` {
		t.Fatalf("headline was changed: %q", st.Draft.Landing.Headline)
	}
	if st.Draft.Landing.FAQ[0].Q != `<img src=x onerror=alert(1)>` {
		t.Fatalf("FAQ was changed: %q", st.Draft.Landing.FAQ[0].Q)
	}
}

func TestLandingAdminRejectsStaleStudioRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)
	markup := landingAdminPage(t, h)
	form := landingForm(t, markup)
	form["pwa_studio_revision"] = "stale"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("stale landing form was not rejected")
	}
	after, _ := h.Option(studio.OptionKey)
	if string(before) != string(after) {
		t.Fatal("stale landing form rewrote the Studio option")
	}
}

func TestLandingAdminPreviewUsesDraftValuesAndEscapesThem(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing.Enabled = true
	st.Draft.Landing.Template = "editorial"
	st.Draft.Landing.Headline = `Draft <script>alert(1)</script>`
	seedStudio(t, h, st)
	markup := landingAdminPage(t, h)
	if strings.Contains(markup, "<script>alert(1)</script>") {
		t.Fatal("draft preview did not escape the headline")
	}
	if !strings.Contains(markup, "Draft &lt;script&gt;alert(1)&lt;/script&gt;") {
		t.Fatal("draft preview did not show the escaped draft headline")
	}
}

func TestLandingPageURLKeepsSubdirectoryPrefixOnce(t *testing.T) {
	if got := landingPageURL("https://example.test/sub", "/sub/app/"); got != "https://example.test/sub/app/" {
		t.Fatalf("subdirectory landing URL = %q", got)
	}
	if got := landingPageURL("https://example.test", "/app/"); got != "https://example.test/app/" {
		t.Fatalf("root landing URL = %q", got)
	}
	for _, bad := range []string{"javascript:alert(1)", "//evil.test/app/", "/app/../x/", ""} {
		if got := landingPageURL("https://example.test", bad); got != "" {
			t.Fatalf("unsafe path %q produced %q", bad, got)
		}
	}
}
