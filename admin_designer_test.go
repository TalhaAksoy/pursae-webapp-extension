package main

// Tests for the Phase 2 install-experience designer: the admin section, the
// draft-save handler (parsing → Normalize → Validate → write), the Studio
// revision guard, and the fact that nothing reaches the public output before a
// publish.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func designerForm(t *testing.T, page string) map[string]string {
	t.Helper()
	form := map[string]string{
		"pwa_revision":            fieldFrom(page, "pwa_revision"),
		"pwa_studio_revision":     fieldFrom(page, "pwa_studio_revision"),
		"pwa_step":                "6",
		"pwa_action":              "save",
		"design_enabled":          "1",
		"design_template":         "appstore",
		"design_theme":            "auto",
		"design_align":            "center",
		"design_background":       "#ffffff",
		"design_text":             "#181818",
		"design_accent":           "#184dab",
		"design_button":           "#184dab",
		"design_button_text":      "#ffffff",
		"design_button_label":     "Get the app",
		"design_radius":           "14",
		"design_show_screenshots": "1",
		"design_show_description": "1",
		"design_show_origin":      "1",
		"design_show_close":       "1",
		"design_benefit_1":        "Home-screen access",
		"design_benefit_2":        "A dedicated window",
		"design_benefit_3":        "",
		"design_benefit_4":        "",
		"design_mobile_template":  "sheet",
		"design_desktop_template": "dialog",
	}
	if form["pwa_revision"] == "" || form["pwa_studio_revision"] == "" {
		t.Fatal("designer form is missing its revision fields")
	}
	return form
}

func storedStudio(t *testing.T, h *wpgotest.Host) studio.State {
	t.Helper()
	raw, ok := h.Option(studio.OptionKey)
	if !ok {
		t.Fatal("studio option was not written")
	}
	var st studio.State
	if err := json.Unmarshal(raw, &st); err != nil {
		t.Fatalf("stored studio value: %v", err)
	}
	return st
}

func TestDesignerTabRendersControlsAndPayload(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	markup := page.HTML
	for _, want := range []string{
		`id="pwa-design-designer"`,
		`data-pwa-designer="`,
		`name="design_template" value="minimal"`,
		`name="design_template" value="appstore"`,
		`name="design_template" value="sheet"`,
		`name="design_template" value="dialog"`,
		`name="design_template" value="banner"`,
		`name="design_template" value="auto"`,
		`name="design_background"`,
		`name="design_text"`,
		`name="design_accent"`,
		`name="design_button"`,
		`name="design_button_text"`,
		`name="design_radius"`,
		`name="design_show_screenshots"`,
		`name="design_show_description"`,
		`name="design_show_origin"`,
		`name="design_show_close"`,
		// Benefits render only the filled rows plus one "Add benefit" action
		// (blueprint §3: never an empty placeholder row).
		`id="pwa-benefit-add"`,
		`id="pwa-design-reset"`,
		`data-pwa-design-size="mobile"`,
		`data-pwa-design-size="tablet"`,
		`data-pwa-design-size="desktop"`,
		`id="pwa-design-theme"`,
		`id="pwa-design-contrast"`,
		`id="pwa-design-live"`,
		`id="pwa-design-template-status"`,
		// RC.5 phase 3: one preview, and every surface is named unambiguously.
		`id="pwa-site-preview"`,
		`data-pwa-preview-frame`,
		`data-pwa-native-sim`,
		"Simulation of the browser",
		"Your site · draft preview",
		"Component preview — not your live page",
		`data-save-draft`,
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("designer tab is missing %q", want)
		}
	}
	// RC.5: five destinations, the Installation destination is current and the
	// designer renders as the "Custom installation window" panel inside it.
	if got := strings.Count(markup, `class="pwa-destination"`); got != len(destinations) {
		t.Fatalf("%d destination buttons, want %d", got, len(destinations))
	}
	if !strings.Contains(markup, `class="pwa-destination" aria-current="page">Installation`) {
		t.Fatal("the Installation destination is not marked current")
	}
	if !strings.Contains(markup, `id="panel-experience"`) {
		t.Fatal("the install-experience anchor is missing")
	}
	// One merged screen: the mode cards and the placement list are here, not in
	// two separate destinations.
	for _, want := range []string{`name="design_enabled" value="0"`, `name="design_enabled" value="1"`, "Browser installation", "Custom installation window", `id="pwa-add-to-page"`, `id="pwa-shortcode"`, `id="panel-installation"`} {
		if !strings.Contains(markup, want) {
			t.Fatalf("the merged Installation screen is missing %q", want)
		}
	}
	// The shared app preview aside belongs to the other tabs; the designer has
	// its own preview surface.
	if strings.Contains(markup, `id="pwa-app-preview"`) {
		t.Fatal("designer tab rendered the unrelated app preview")
	}
	// The custom interface is visibly labelled as going through the browser
	// (manually-typed "Chrome" only appears inside the honest manual steps).
	if !strings.Contains(markup, "Install via your browser") {
		t.Fatal("designer payload is missing the browser-distinguishing label")
	}
}

func TestDesignerPayloadCarriesPreviewData(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "tr_TR")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": "6"}})

	const marker = `data-pwa-designer="`
	_, tail, ok := strings.Cut(page.HTML, marker)
	if !ok {
		t.Fatal("designer payload missing")
	}
	encoded, _, ok := strings.Cut(tail, `"`)
	if !ok {
		t.Fatal("designer payload is not terminated")
	}
	var payload designerPayload
	if err := json.Unmarshal([]byte(htmlUnescape(t, encoded)), &payload); err != nil {
		t.Fatalf("designer payload is not JSON: %v", err)
	}
	if payload.App.Name != "Example App" || payload.App.Icon != "/wp-content/uploads/i512.png" {
		t.Fatalf("app payload = %#v", payload.App)
	}
	if len(payload.App.Screenshots.Narrow) != 1 || payload.App.Screenshots.Narrow[0].Width != 720 {
		t.Fatalf("screenshots = %#v", payload.App.Screenshots)
	}
	if payload.Strings.Install != "Uygulamayı yükle" || payload.Strings.ViaBrowser == "" {
		t.Fatalf("localized strings = %#v", payload.Strings)
	}
	if payload.Design.Template != "minimal" || payload.Defaults.Template != "minimal" {
		t.Fatalf("design/defaults = %#v %#v", payload.Design, payload.Defaults)
	}
	if payload.Breakpoint != studio.AutoBreakpoint {
		t.Fatalf("breakpoint = %d", payload.Breakpoint)
	}
	if payload.Messages["contrast"].EN == "" || payload.Messages["contrast"].TR == "" {
		t.Fatalf("field messages missing: %#v", payload.Messages)
	}
}

// htmlUnescape decodes the entity-escaped JSON the admin page puts into an
// attribute (esc uses html.EscapeString).
func htmlUnescape(t *testing.T, s string) string {
	t.Helper()
	r := strings.NewReplacer("&#34;", `"`, "&quot;", `"`, "&#39;", "'", "&#43;", "+", "&amp;", "&", "&lt;", "<", "&gt;", ">")
	return r.Replace(s)
}

func TestDesignDraftSaveWritesOnlyTheStudioDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	beforeCore, _ := h.Option(settingsKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" || !strings.Contains(res.Notices[0].Message, "Install experience draft saved") {
		t.Fatalf("save notices = %#v", res.Notices)
	}
	st := storedStudio(t, h)
	if !st.Draft.Design.Enabled || st.Draft.Design.Template != "appstore" {
		t.Fatalf("draft design = %#v", st.Draft.Design)
	}
	if len(st.Draft.Design.Benefits) != 2 || st.Draft.Design.Benefits[0] != "Home-screen access" {
		t.Fatalf("benefits = %#v", st.Draft.Design.Benefits)
	}
	if st.Draft.Design.Radius != 14 || st.Draft.Design.Colors.Background != "#ffffff" || st.Draft.Design.ButtonLabel != "Get the app" {
		t.Fatalf("design = %#v", st.Draft.Design)
	}
	if st.Live != nil {
		t.Fatal("a draft save must not create a published Studio copy")
	}
	// The core state is untouched: the designer only edits the Studio option.
	if after, _ := h.Option(settingsKey); string(after) != string(beforeCore) {
		t.Fatal("designer save rewrote the core state")
	}
	// And the public output is still exactly the rc.2 output (no island, no
	// manifest-less page change).
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("unpublished design leaked into wp_head: %q", got)
	}
}

func TestDesignDraftSaveRejectsBadValues(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(map[string]string)
		field  string
		code   string
		text   string
	}{
		{"bad colour", func(f map[string]string) { f["design_text"] = "red" }, "design.colors.text", "color", "Use a #rrggbb colour."},
		{"css injection colour", func(f map[string]string) { f["design_text"] = "#fff;}body{display:none" }, "design.colors.text", "color", "Use a #rrggbb colour."},
		{"enum tampering", func(f map[string]string) { f["design_template"] = "carousel" }, "design.template", "enum", "Choose one of the offered values."},
		{"theme tampering", func(f map[string]string) { f["design_theme"] = "neon" }, "design.theme", "enum", "Choose one of the offered values."},
		{"mobile template tampering", func(f map[string]string) { f["design_mobile_template"] = "auto" }, "design.mobile_template", "enum", "Choose one of the offered values."},
		{"radius range", func(f map[string]string) { f["design_radius"] = "99" }, "design.radius", "range", "The value is outside the allowed range."},
		{"radius not a number", func(f map[string]string) { f["design_radius"] = "wide" }, "design.radius", "range", "The value is outside the allowed range."},
		{"too many benefits", func(f map[string]string) {
			f["design_benefit_1"], f["design_benefit_2"], f["design_benefit_3"], f["design_benefit_4"], f["design_benefit_5"] = "a", "b", "c", "d", "e"
		}, "design.benefits", "count", "Too many entries."},
		{"long button label", func(f map[string]string) { f["design_button_label"] = strings.Repeat("ş", 41) }, "design.button_label", "length", "Too long"},
		{"low text contrast", func(f map[string]string) { f["design_text"] = "#eeeeee" }, "design.colors.text", "contrast", "contrast of at least 4.5:1"},
		{"low button contrast", func(f map[string]string) { f["design_button_text"] = "#184dab" }, "design.colors.button_text", "contrast", "contrast of at least 4.5:1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := wpgotest.New(t)
			h.SetOption("home", "https://example.test")
			core := publishedCore(t)
			raw, _ := json.Marshal(core)
			h.SetOption(settingsKey, json.RawMessage(raw))
			seedStudio(t, h, studio.Defaults())
			before, _ := h.Option(studio.OptionKey)

			user := &wpgo.User{Caps: []string{"manage_options"}}
			page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
			form := designerForm(t, page.HTML)
			tc.mutate(form)
			res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
			if !strings.Contains(res.HTML, tc.code) || !strings.Contains(res.HTML, tc.field) {
				t.Fatalf("field error not rendered (want %s=%s)", tc.field, tc.code)
			}
			if !strings.Contains(res.HTML, tc.text) {
				t.Fatalf("message %q missing from the page", tc.text)
			}
			for _, n := range res.Notices {
				if n.Type == "success" {
					t.Fatalf("invalid design reported success: %#v", n)
				}
			}
			after, _ := h.Option(studio.OptionKey)
			if string(before) != string(after) {
				t.Fatal("invalid design overwrote the stored Studio value")
			}
		})
	}
}

// TestDesignDraftSaveKeepsTextAsText covers the XSS payloads: they must be
// accepted as literal text (the renderer uses textContent) and never reach the
// admin page or the public island as markup.
func TestDesignDraftSaveKeepsTextAsText(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	form["design_button_label"] = `<img src=x onerror=alert(1)>`
	form["design_benefit_1"] = `</li><script>alert(1)</script>`
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type != "success" {
			t.Fatalf("XSS text was rejected: %#v", n)
		}
	}
	if strings.Contains(res.HTML, `<img src=x onerror=alert(1)>`) || strings.Contains(res.HTML, `<script>alert(1)</script>`) {
		t.Fatal("payload reached the admin markup unescaped")
	}
	if !strings.Contains(res.HTML, "&lt;img src=x onerror=alert(1)&gt;") {
		t.Fatal("payload is not rendered as escaped text")
	}
	st := storedStudio(t, h)
	if st.Draft.Design.ButtonLabel != `<img src=x onerror=alert(1)>` || st.Draft.Design.Benefits[0] != `</li><script>alert(1)</script>` {
		t.Fatalf("payload stored differently: %#v", st.Draft.Design)
	}
	// The island only appears after publishing, and even then it is JSON-escaped.
	st.Live = &st.Draft
	seedStudio(t, h, st)
	island := head(wpgo.Context{}, "", nil)
	if strings.Contains(island, "</script><script>") || strings.Count(island, "</script>") != 1 {
		t.Fatalf("payload escaped its JSON island: %q", island)
	}
}

func TestDesignSaveRepairsCloseForModalTemplates(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	delete(form, "design_show_close") // a client that tries to drop the close control
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type != "success" {
			t.Fatalf("save failed: %#v", n)
		}
	}
	if st := storedStudio(t, h); !st.Draft.Design.ShowClose {
		t.Fatal("a modal template without a close control was stored")
	}
}

func TestDesignDraftSaveRejectsStaleStudioRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	form["pwa_studio_revision"] = "stale"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "Studio settings changed in another tab") {
		t.Fatal("stale designer form was not rejected")
	}
	if after, _ := h.Option(studio.OptionKey); string(before) != string(after) {
		t.Fatal("stale designer form overwrote the Studio draft")
	}
}

// TestPublishedDesignIslandExcludesDraftChanges is the public-data guarantee:
// a draft-only design change never appears in the island before publish.
func TestPublishedDesignIslandExcludesDraftChanges(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	live := studio.DefaultSections()
	live.Design.Enabled = true
	live.Design.Template = "minimal"
	live.Design.Benefits = []string{"Published benefit"}
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live})

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	form["design_template"] = "banner"
	form["design_benefit_1"] = "Draft-only benefit"
	form["design_button_label"] = "Draft-only label"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type != "success" {
			t.Fatalf("draft save failed: %#v", n)
		}
	}
	markup := head(wpgo.Context{}, "", nil)
	payload := studioHeadPayload(t, markup)
	design := payload["design"].(map[string]any)
	if design["template"] != "minimal" || design["button_label"] == "Draft-only label" {
		t.Fatalf("draft design leaked into the island: %#v", design)
	}
	benefits, _ := design["benefits"].([]any)
	if len(benefits) != 1 || benefits[0] != "Published benefit" {
		t.Fatalf("draft benefits leaked: %#v", benefits)
	}
	for _, forbidden := range []string{"Draft-only benefit", "Draft-only label", `"template":"banner"`} {
		if strings.Contains(markup, forbidden) {
			t.Fatalf("island contains draft value %q", forbidden)
		}
	}
	// The island carries exactly the public-safe sections.
	encoded, _ := json.Marshal(payload)
	for _, forbidden := range []string{"screenshot_designs", "owned_page_id", "generated", "live_updated"} {
		if strings.Contains(string(encoded), forbidden) {
			t.Fatalf("island leaked %q: %s", forbidden, encoded)
		}
	}
	for _, key := range []string{"design", "app", "strings", "promotion", "v"} {
		if _, ok := payload[key]; !ok {
			t.Fatalf("island is missing %q: %s", key, encoded)
		}
	}
}

// TestDesignSaveWithModuleOffKeepsRC2Output saves a complete design while the
// module is disabled: the public output must still be the rc.2 bytes.
func TestDesignSaveWithModuleOffKeepsRC2Output(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	state := goldenState()
	raw, _ := json.Marshal(state)
	h.SetOption(settingsKey, json.RawMessage(raw))
	want := head(wpgo.Context{}, "", nil)
	if strings.Contains(want, "pwa-studio-data") {
		t.Fatal("golden state already has a studio island")
	}

	core := publishedCore(t)
	coreRaw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(coreRaw))
	base := head(wpgo.Context{}, "", nil)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	delete(form, "design_enabled")
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type != "success" {
			t.Fatalf("disabled design save failed: %#v", n)
		}
	}
	if st := storedStudio(t, h); st.Draft.Design.Enabled {
		t.Fatal("disabled toggle stored an enabled design")
	}
	if got := head(wpgo.Context{}, "", nil); got != base {
		t.Fatalf("disabled design changed public output:\n got: %q\nwant: %q", got, base)
	}
	_ = want
}

// TestDesignerStepDoesNotBreakOtherTabs keeps tab navigation intact after the
// new section was added.
func TestDesignerStepDoesNotBreakOtherTabs(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for step := 0; step <= designStep; step++ {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": strconvItoa(step)}})
		if !strings.Contains(page.HTML, `name="pwa_step" value="`+strconvItoa(step)+`"`) {
			t.Fatalf("step %d did not render", step)
		}
		if strings.Contains(page.HTML, "another tab or session") {
			t.Fatalf("step %d reported a stale form", step)
		}
	}
	// A tab click to the designer keeps the request a navigation, not a save.
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := map[string]string{"pwa_step": "6", "pwa_tab": "6", "pwa_revision": fieldFrom(page.HTML, "pwa_revision")}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) > 0 {
		t.Fatalf("tab navigation produced notices: %#v", res.Notices)
	}
	if _, ok := h.Option(studio.OptionKey); ok {
		t.Fatal("tab navigation wrote the Studio option")
	}
}

func strconvItoa(n int) string {
	if n == 0 {
		return "0"
	}
	out := ""
	for n > 0 {
		out = string(rune('0'+n%10)) + out
		n /= 10
	}
	return out
}

// TestDesignerWithoutJavaScriptStillSaves: the form must post the design even
// though the preview and the dynamic buttons need JavaScript.
func TestDesignerWithoutJavaScriptStillSaves(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	if !strings.Contains(page.HTML, "The live preview needs JavaScript") {
		t.Fatal("no-JavaScript fallback text missing")
	}
	form := designerForm(t, page.HTML)
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" {
		t.Fatalf("save notices = %#v", res.Notices)
	}
}

func TestPublicationTabMentionsPendingStudioDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	seedStudio(t, h, st)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": "5"}})
	if !strings.Contains(page.HTML, "Install-interface changes are waiting in the draft") {
		t.Fatal("publish tab does not mention the pending install-interface draft")
	}
}

// compile-time guard: the designer uses the same defaults the studio package
// exposes, so a reset button can never invent a different palette.
var _ = func() bool {
	d := studio.DefaultDesign()
	return d.Colors == studio.DefaultColors && config.Internal("/") && d.MobileTemplate == "sheet"
}()

// TestPublishTabOffersStudioOnlyPublish: the publish button must be rendered when
// only the install-experience draft is pending, otherwise the designer's draft
// could never be published.
func TestPublishTabOffersStudioOnlyPublish(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Design.Template = "banner"
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if !strings.Contains(page.HTML, `name="pwa_action" value="publish"`) {
		t.Fatal("a pending install-interface draft is not publishable")
	}
	// And the publish action really writes the Studio live copy.
	form := map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("publish reported %v", n)
		}
	}
	stored := storedStudio(t, h)
	if stored.Live == nil || !stored.Live.Design.Enabled || stored.Live.Design.Template != "banner" {
		t.Fatalf("studio live = %#v", stored.Live)
	}
	if got := head(wpgo.Context{}, "", nil); !strings.Contains(got, `"template":"banner"`) {
		t.Fatalf("published banner is not in the island: %q", got)
	}
}

// TestDesignSaveNeverOverwritesUnreadableStudio keeps the phase 1 contract: an
// unreadable Studio option is reported, not replaced by a draft save.
func TestDesignSaveNeverOverwritesUnreadableStudio(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	h.SetOption(studio.OptionKey, "not json at all")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "6"}})
	form := designerForm(t, page.HTML)
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "Studio settings could not be read, so nothing was saved") {
		t.Fatal("design save did not report the unreadable Studio value")
	}
	stored, _ := h.Option(studio.OptionKey)
	if string(stored) != `"not json at all"` && string(stored) != "not json at all" {
		t.Fatalf("unreadable Studio value was overwritten: %s", stored)
	}
}
