package main

// Phase 3 screenshot designer: the admin tab, the Studio-draft save path, the
// "add to draft screenshots" path and the guarantees that a rejected save or a
// draft change never touches the published configuration.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func shotDesignerPage(t *testing.T, h *wpgotest.Host, step int) string {
	t.Helper()
	page := admin(wpgo.Context{}, wpgo.AdminRequest{
		User:  &wpgo.User{Caps: []string{"manage_options"}},
		Query: map[string]string{"step": strconvItoa(step)},
	})
	if page.HTML == "" {
		t.Fatal("admin page is empty")
	}
	return page.HTML
}

func shotPayload(t *testing.T, markup string) shotDesignerPayload {
	t.Helper()
	const marker = `data-pwa-shots="`
	_, tail, ok := strings.Cut(markup, marker)
	if !ok {
		t.Fatal("screenshot designer payload missing")
	}
	encoded, _, ok := strings.Cut(tail, `"`)
	if !ok {
		t.Fatal("screenshot designer payload is not terminated")
	}
	var payload shotDesignerPayload
	if err := json.Unmarshal([]byte(htmlUnescape(t, encoded)), &payload); err != nil {
		t.Fatalf("screenshot designer payload is not JSON: %v", err)
	}
	return payload
}

func shotForm(t *testing.T, markup string, designs []studio.ScreenshotDesign) map[string]string {
	t.Helper()
	raw, err := json.Marshal(designs)
	if err != nil {
		t.Fatal(err)
	}
	form := map[string]string{
		"pwa_step":            "7",
		"pwa_action":          "save",
		"pwa_revision":        fieldFrom(markup, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(markup, "pwa_studio_revision"),
		shotDesignsField:      string(raw),
	}
	if form["pwa_revision"] == "" || form["pwa_studio_revision"] == "" {
		t.Fatal("screenshot designer form is missing its revision fields")
	}
	return form
}

func validAdminShot(id string) studio.ScreenshotDesign {
	return studio.NormalizeScreenshotDesigns([]studio.ScreenshotDesign{{
		ID: id, Version: 1, Template: "feature", Output: studio.Size{W: 720, H: 1280},
		Format: "png", Quality: 0.92, Background: "#184dab", Gradient: "#23c2a1",
		Radius: 28, Shadow: 2, Fit: "fit", Scale: 110, FontSize: 68, Weight: 700,
		Align: "center", TextColor: "#ffffff", TextPos: "bottom", Padding: 56,
		Text:   []studio.TextBlock{{Text: "Türkçe başlık"}, {Text: "Destekleyici metin"}},
		Source: "/wp-content/uploads/home.png",
	}}, "https://example.test")[0]
}

func TestScreenshotDesignerTabRendersShellAndPayload(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	markup := shotDesignerPage(t, h, shotsStep)

	for _, want := range []string{
		`id="pwa-shot-designer"`,
		`data-pwa-shots="`,
		`id="pwa-shot-canvas"`,
		`id="pwa-shot-controls"`,
		`id="pwa-shot-list"`,
		`name="pwa_screenshot_designs"`,
		`id="pwa-shot-group"`,
		`id="pwa-shot-label"`,
		`name="pwa_action" value="add_screenshot"`,
		`id="pwa-shot-add-submit"`,
		`name="pwa_shot_items"`,
		`id="pwa-shot-rail"`,
		`id="pwa-shot-templates"`,
		`id="pwa-shot-attachment"`,
		"The visual designer needs JavaScript",
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("screenshot designer tab is missing %q", want)
		}
	}
	if got := strings.Count(markup, `class="pwa-destination"`); got != len(destinations) {
		t.Fatalf("%d destination buttons, want %d", got, len(destinations))
	}
	if !strings.Contains(markup, `class="pwa-destination" aria-current="page">Screenshots`) {
		t.Fatal("the Screenshots destination is not marked current")
	}
	if !strings.Contains(markup, `id="panel-designer"`) {
		t.Fatal("the screenshot designer panel is missing its anchor")
	}
	payload := shotPayload(t, markup)
	if len(payload.Presets) != 5 || payload.Presets[0].W != 720 || payload.Presets[3].Group != "desktop" {
		t.Fatalf("presets = %#v", payload.Presets)
	}
	if len(payload.Templates) != 5 || payload.Templates[4] != "fullbleed" {
		t.Fatalf("templates = %#v", payload.Templates)
	}
	if payload.Defaults.Template != "pure" || payload.Defaults.Output.W != 720 {
		t.Fatalf("defaults = %#v", payload.Defaults)
	}
	if payload.Limits.Designs != studio.MaxScreenshotDesigns || payload.Limits.MaxInputMB != 25 || payload.Limits.MaxInputPixels != 40_000_000 {
		t.Fatalf("limits = %#v", payload.Limits)
	}
	// F1 (phase 8b): the display limit is the web.dev "only eight screenshots
	// will be shown" rule, applied to the whole manifest, not the per-group
	// storage limits (config.MobileLimit = 5, config.DesktopLimit = 8).
	if payload.Limits.DisplayTotal != 8 {
		t.Fatalf("display_total = %d, want 8", payload.Limits.DisplayTotal)
	}
	if payload.Limits.Mobile != config.MobileLimit || payload.Limits.Desktop != config.DesktopLimit {
		t.Fatalf("group limits = %d/%d, want %d/%d", payload.Limits.Mobile, payload.Limits.Desktop, config.MobileLimit, config.DesktopLimit)
	}
	warning := payload.Strings["display_warning"]
	if !strings.Contains(warning, "eight") || !strings.Contains(warning, "total") || strings.Contains(warning, "five") {
		t.Fatalf("display_warning does not state the eight-screenshot total rule: %q", warning)
	}
	if len(payload.Sources) != 1 || payload.Sources[0].Group != "mobile" || payload.Sources[0].Width != 720 {
		t.Fatalf("sources = %#v", payload.Sources)
	}
	if payload.Strings["export_button"] == "" || payload.Strings["add_draft"] == "" {
		t.Fatalf("strings missing: %#v", payload.Strings)
	}
	if payload.Messages["size"].EN == "" || payload.Messages["size"].TR == "" {
		t.Fatalf("field messages missing: %#v", payload.Messages)
	}
	// The tab must not render the unrelated app preview panel.
	if strings.Contains(markup, `id="pwa-app-preview"`) {
		t.Fatal("screenshot designer rendered the unrelated app preview")
	}
}

func TestScreenshotDesignSaveWritesOnlyTheStudioDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	beforeCore, _ := h.Option(settingsKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	designs := []studio.ScreenshotDesign{validAdminShot("home"), validAdminShot("second")}
	form := shotForm(t, markup, designs)
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" || !strings.Contains(res.Notices[0].Message, "Screenshot designs draft saved") {
		t.Fatalf("save notices = %#v", res.Notices)
	}
	st := storedStudio(t, h)
	if len(st.Draft.ScreenshotDesigns) != 2 || st.Draft.ScreenshotDesigns[0].Template != "feature" {
		t.Fatalf("stored designs = %#v", st.Draft.ScreenshotDesigns)
	}
	if st.Draft.ScreenshotDesigns[0].Gradient != "#23c2a1" || st.Draft.ScreenshotDesigns[0].Scale != 110 {
		t.Fatalf("phase 3 fields not stored: %#v", st.Draft.ScreenshotDesigns[0])
	}
	if st.Live != nil {
		t.Fatal("a draft save must not create a published Studio copy")
	}
	if st.Draft.Design.Enabled {
		t.Fatal("screenshot save enabled an unrelated module")
	}
	if after, _ := h.Option(settingsKey); string(after) != string(beforeCore) {
		t.Fatal("screenshot designer save rewrote the core state")
	}
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("draft designs leaked into wp_head: %q", got)
	}
}

func TestScreenshotDesignSaveRejectsBadValues(t *testing.T) {
	cases := []struct {
		name   string
		mutate func([]studio.ScreenshotDesign) []studio.ScreenshotDesign
		field  string
		code   string
	}{
		{"bad template", func(list []studio.ScreenshotDesign) []studio.ScreenshotDesign {
			list[0].Template = "collage"
			return list
		}, "screenshot_designs[0].template", "enum"},
		{"out of range dims", func(list []studio.ScreenshotDesign) []studio.ScreenshotDesign {
			list[0].Output = studio.Size{W: 200, H: 1280}
			return list
		}, "screenshot_designs[0].output", "size"},
		{"ratio", func(list []studio.ScreenshotDesign) []studio.ScreenshotDesign {
			list[0].Output = studio.Size{W: 1000, H: 2400}
			return list
		}, "screenshot_designs[0].output", "ratio"},
		{"external source", func(list []studio.ScreenshotDesign) []studio.ScreenshotDesign {
			list[0].Source = "https://evil.test/x.png"
			return list
		}, "screenshot_designs[0].source", "upload"},
		{"nine designs", func(list []studio.ScreenshotDesign) []studio.ScreenshotDesign {
			out := make([]studio.ScreenshotDesign, 9)
			for i := range out {
				out[i] = list[0]
			}
			return out
		}, "screenshot_designs", "count"},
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
			markup := shotDesignerPage(t, h, shotsStep)
			form := shotForm(t, markup, tc.mutate([]studio.ScreenshotDesign{validAdminShot("home")}))
			res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
			if !strings.Contains(res.HTML, tc.code) || !strings.Contains(res.HTML, tc.field) {
				t.Fatalf("field error not rendered (want %s=%s)", tc.field, tc.code)
			}
			for _, n := range res.Notices {
				if n.Type == "success" {
					t.Fatalf("invalid designs reported success: %#v", n)
				}
			}
			after, _ := h.Option(studio.OptionKey)
			if string(before) != string(after) {
				t.Fatal("invalid designs overwrote the stored Studio value")
			}
		})
	}
}

func TestScreenshotDesignSaveRejectsOversizedAndBrokenPayload(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)

	oversized := shotForm(t, markup, []studio.ScreenshotDesign{validAdminShot("home")})
	oversized[shotDesignsField] = `["` + strings.Repeat("x", maxShotPayloadBytes+10) + `"]`
	broken := shotForm(t, markup, []studio.ScreenshotDesign{validAdminShot("home")})
	broken[shotDesignsField] = `[{"template":`
	for _, form := range []map[string]string{oversized, broken} {
		res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
		if !strings.Contains(res.HTML, "could not be read") {
			t.Fatalf("broken payload was not reported:\n%s", res.HTML[:min(len(res.HTML), 200)])
		}
		after, _ := h.Option(studio.OptionKey)
		if string(before) != string(after) {
			t.Fatal("broken payload overwrote the Studio value")
		}
	}

	// A design that exceeds the 8 KiB per-design budget is refused.
	big := validAdminShot("big")
	big.Source = "/wp-content/uploads/" + strings.Repeat("x", studio.MaxDesignBytes) + ".png"
	form := shotForm(t, markup, []studio.ScreenshotDesign{big})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, `"json"`) && !strings.Contains(res.HTML, "8 KiB") {
		t.Fatalf("oversized design not reported: %s", res.HTML[:min(len(res.HTML), 400)])
	}
	after, _ := h.Option(studio.OptionKey)
	if string(before) != string(after) {
		t.Fatal("oversized design overwrote the Studio value")
	}
}

func TestScreenshotDesignStoresXSSAsText(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	design := validAdminShot("xss")
	design.Text = []studio.TextBlock{{Text: `</li><script>alert(1)</script>`}}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: shotForm(t, markup, []studio.ScreenshotDesign{design})})
	for _, n := range res.Notices {
		if n.Type != "success" {
			t.Fatalf("XSS text rejected: %#v", n)
		}
	}
	if strings.Contains(res.HTML, `<script>alert(1)</script>`) {
		t.Fatal("payload reached the admin markup unescaped")
	}
	st := storedStudio(t, h)
	if st.Draft.ScreenshotDesigns[0].Text[0].Text != `</li><script>alert(1)</script>` {
		t.Fatalf("payload stored differently: %#v", st.Draft.ScreenshotDesigns[0].Text)
	}
}

func TestScreenshotDesignSaveRejectsStaleStudioRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(studio.OptionKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	form := shotForm(t, markup, []studio.ScreenshotDesign{validAdminShot("home")})
	form["pwa_studio_revision"] = "stale"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "Studio settings changed in another tab") {
		t.Fatal("stale Studio revision was not rejected")
	}
	after, _ := h.Option(studio.OptionKey)
	if string(before) != string(after) {
		t.Fatal("stale form overwrote the Studio draft")
	}
}

// addShotForm builds the "Add to draft screenshots" POST from the rendered tab.
func addShotForm(t *testing.T, markup, group, src, mime string, width, height int, label string) map[string]string {
	t.Helper()
	return map[string]string{
		"pwa_step":     "7",
		"pwa_action":   "add_screenshot",
		"pwa_revision": fieldFrom(markup, "pwa_revision"),
		"shot_group":   group,
		"shot_src":     src,
		"shot_mime":    mime,
		"shot_width":   strconvItoa(width),
		"shot_height":  strconvItoa(height),
		"shot_label":   label,
	}
}

func TestAddGeneratedScreenshotKeepsPublishedIntact(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	// The rc.2 Screenshots tab stores fixed-size slot lists; empty slots must not
	// count as screenshots (a full-looking group with 1 real image).
	core.Draft.Mobile = append(core.Draft.Mobile, config.Image{}, config.Image{}, config.Image{}, config.Image{})
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	beforeManifest := head(wpgo.Context{}, "", nil)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	form := addShotForm(t, markup, "mobile", "/wp-content/uploads/generated-720x1280.png", "image/png", 720, 1280, "Generated promo")
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" || !strings.Contains(res.Notices[0].Message, "Screenshot added to the draft") {
		t.Fatalf("add notices = %#v", res.Notices)
	}
	s, err := load()
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Draft.Mobile) != 2 || s.Draft.Mobile[1].Src != "/wp-content/uploads/generated-720x1280.png" || s.Draft.Mobile[1].Width != 720 || s.Draft.Mobile[1].Height != 1280 {
		t.Fatalf("draft mobile = %#v", s.Draft.Mobile)
	}
	if len(s.Live.Mobile) != 1 || s.Live.Mobile[0].Src != "/wp-content/uploads/m1.png" {
		t.Fatalf("published mobile changed: %#v", s.Live.Mobile)
	}
	if got := head(wpgo.Context{}, "", nil); got != beforeManifest {
		t.Fatalf("published head changed before Publish:\n got %q\nwant %q", got, beforeManifest)
	}
	// The Studio option was not written by the add action.
	if _, found := h.Option(studio.OptionKey); found {
		t.Fatal("add action wrote the Studio option")
	}
}

func TestAddGeneratedScreenshotRejectionsLeaveEverythingUntouched(t *testing.T) {
	cases := []struct {
		name  string
		group string
		src   string
		mime  string
		w, h  int
		text  string
		setup func(*config.Config)
	}{
		{"external source", "mobile", "https://evil.test/x.png", "image/png", 720, 1280, "same-site Media Library", nil},
		{"wrong mime", "mobile", "/wp-content/uploads/new.jpg", "image/png", 720, 1280, "does not match its file extension", nil},
		{"too small", "mobile", "/wp-content/uploads/new.png", "image/png", 300, 1280, "Each side must be between 320", nil},
		{"too large", "mobile", "/wp-content/uploads/new.png", "image/png", 4000, 1280, "Each side must be between 320", nil},
		{"bad ratio", "mobile", "/wp-content/uploads/new.png", "image/png", 1000, 2400, "at most 2.3 times", nil},
		{"group ratio mismatch", "mobile", "/wp-content/uploads/new.png", "image/png", 1280, 720, "aspect ratio does not match", nil},
		{"duplicate", "mobile", "/wp-content/uploads/m1.png", "image/png", 720, 1280, "already in this screenshot group", nil},
		{"group full", "desktop", "/wp-content/uploads/new.png", "image/png", 1280, 720, "screenshot group is full", func(c *config.Config) {
			for i := 0; i < config.DesktopLimit; i++ {
				c.Desktop = append(c.Desktop, config.Image{Src: "/wp-content/uploads/d" + strconvItoa(i) + ".png", Width: 1280, Height: 720})
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := wpgotest.New(t)
			h.SetOption("home", "https://example.test")
			core := publishedCore(t)
			if tc.setup != nil {
				tc.setup(&core.Draft)
			}
			raw, _ := json.Marshal(core)
			h.SetOption(settingsKey, json.RawMessage(raw))
			before, _ := h.Option(settingsKey)
			user := &wpgo.User{Caps: []string{"manage_options"}}
			markup := shotDesignerPage(t, h, shotsStep)
			res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: addShotForm(t, markup, tc.group, tc.src, tc.mime, tc.w, tc.h, "New")})
			if !strings.Contains(res.HTML, tc.text) {
				t.Fatalf("expected %q in the page, got %.400s", tc.text, res.HTML)
			}
			for _, n := range res.Notices {
				if n.Type == "success" {
					t.Fatalf("rejected add reported success: %#v", n)
				}
			}
			after, _ := h.Option(settingsKey)
			if string(before) != string(after) {
				t.Fatal("rejected add rewrote the core state")
			}
		})
	}
}

func TestAddGeneratedScreenshotRejectsStaleCoreRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	before, _ := h.Option(settingsKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	form := addShotForm(t, markup, "mobile", "/wp-content/uploads/new.png", "image/png", 720, 1280, "New")
	form["pwa_revision"] = "stale"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("stale add form was not rejected")
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("stale add form rewrote the core state")
	}
}

func batchShotForm(t *testing.T, markup string, items []shotItem) map[string]string {
	t.Helper()
	raw, err := json.Marshal(items)
	if err != nil {
		t.Fatal(err)
	}
	form := map[string]string{
		"pwa_step":     "7",
		"pwa_action":   "add_screenshots",
		"pwa_revision": fieldFrom(markup, "pwa_revision"),
		shotItemsField: string(raw),
	}
	if form["pwa_revision"] == "" {
		t.Fatal("batch form is missing the core revision")
	}
	return form
}

func TestAddScreenshotBatchPreservesOrderAndKeepsPublishedIntact(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	beforeManifest := head(wpgo.Context{}, "", nil)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	items := []shotItem{
		{Group: "mobile", Src: "/wp-content/uploads/batch-01.png", Mime: "image/png", Width: 720, Height: 1280, Label: "First"},
		{Group: "desktop", Src: "/wp-content/uploads/batch-02.png", Mime: "image/png", Width: 1280, Height: 720, Label: "Second"},
		{Group: "mobile", Src: "/wp-content/uploads/batch-03.png", Mime: "image/png", Width: 720, Height: 1280, Label: "Third"},
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: batchShotForm(t, markup, items)})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" || !strings.Contains(res.Notices[0].Message, "batch order") {
		t.Fatalf("batch notices = %#v", res.Notices)
	}
	s, err := load()
	if err != nil {
		t.Fatal(err)
	}
	// The batch order is the request order inside each group: existing first,
	// then item 1 and item 3 for mobile, item 2 for desktop.
	wantMobile := []string{"/wp-content/uploads/m1.png", "/wp-content/uploads/batch-01.png", "/wp-content/uploads/batch-03.png"}
	if len(s.Draft.Mobile) != len(wantMobile) {
		t.Fatalf("draft mobile = %#v", s.Draft.Mobile)
	}
	for i, src := range wantMobile {
		if s.Draft.Mobile[i].Src != src {
			t.Fatalf("draft mobile[%d] = %q, want %q", i, s.Draft.Mobile[i].Src, src)
		}
	}
	if len(s.Draft.Desktop) != 1 || s.Draft.Desktop[0].Src != "/wp-content/uploads/batch-02.png" {
		t.Fatalf("draft desktop = %#v", s.Draft.Desktop)
	}
	if len(s.Live.Mobile) != 1 || len(s.Live.Desktop) != 0 {
		t.Fatalf("published screenshots changed: %#v %#v", s.Live.Mobile, s.Live.Desktop)
	}
	if got := head(wpgo.Context{}, "", nil); got != beforeManifest {
		t.Fatalf("published head changed before Publish:\n got %q\nwant %q", got, beforeManifest)
	}
	if _, found := h.Option(studio.OptionKey); found {
		t.Fatal("batch add wrote the Studio option")
	}
}

func TestAddScreenshotBatchIsAllOrNothing(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	before, _ := h.Option(settingsKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	items := []shotItem{
		{Group: "mobile", Src: "/wp-content/uploads/ok.png", Mime: "image/png", Width: 720, Height: 1280, Label: "Fine"},
		{Group: "mobile", Src: "https://evil.test/x.png", Mime: "image/png", Width: 720, Height: 1280, Label: "External"},
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: batchShotForm(t, markup, items)})
	if !strings.Contains(res.HTML, "none of them were added") || !strings.Contains(res.HTML, "Screenshot 2 (External)") {
		t.Fatalf("per-item rejection missing: %.600s", res.HTML)
	}
	for _, n := range res.Notices {
		if n.Type == "success" {
			t.Fatalf("rejected batch reported success: %#v", n)
		}
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("rejected batch rewrote the core state")
	}
}

func TestAddScreenshotBatchRejectsGroupRatioConflict(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	before, _ := h.Option(settingsKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	// 720x1280 then 1280x720 in the same group: the second would break the
	// one-aspect-ratio-per-group rule, so the whole batch is refused.
	items := []shotItem{
		{Group: "mobile", Src: "/wp-content/uploads/a.png", Mime: "image/png", Width: 720, Height: 1280, Label: "A"},
		{Group: "mobile", Src: "/wp-content/uploads/b.png", Mime: "image/png", Width: 1280, Height: 720, Label: "B"},
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: batchShotForm(t, markup, items)})
	if !strings.Contains(res.HTML, "Screenshot 2 (B)") || !strings.Contains(res.HTML, "aspect ratio does not match") {
		t.Fatalf("ratio rejection missing: %.600s", res.HTML)
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("rejected batch rewrote the core state")
	}
}

func TestAddScreenshotBatchRejectsMalformedPayload(t *testing.T) {
	for _, payload := range []string{"", "null", "{}", "[]", `{"group":"mobile"}`, strings.Repeat("x", maxShotPayloadBytes+1)} {
		h := wpgotest.New(t)
		h.SetOption("home", "https://example.test")
		raw, _ := json.Marshal(publishedCore(t))
		h.SetOption(settingsKey, json.RawMessage(raw))
		before, _ := h.Option(settingsKey)
		markup := shotDesignerPage(t, h, shotsStep)
		form := batchShotForm(t, markup, []shotItem{{Group: "mobile", Src: "/wp-content/uploads/x.png", Mime: "image/png", Width: 720, Height: 1280}})
		form[shotItemsField] = payload
		admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
		after, _ := h.Option(settingsKey)
		if string(before) != string(after) {
			t.Fatalf("malformed payload %q rewrote the core state", payload)
		}
	}
}

func TestAddScreenshotBatchRejectsStaleCoreRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	before, _ := h.Option(settingsKey)
	markup := shotDesignerPage(t, h, shotsStep)
	form := batchShotForm(t, markup, []shotItem{{Group: "mobile", Src: "/wp-content/uploads/x.png", Mime: "image/png", Width: 720, Height: 1280}})
	form["pwa_revision"] = "stale"
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("stale batch form was not rejected")
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("stale batch form rewrote the core state")
	}
}

// S4: the focused editor must make both the target group and a refused "Add to
// draft" visible. Before this fix the group select was `hidden` (so the refusal's
// own advice — "choose the other group" — could not be followed) and the add
// status was rendered after the whole workspace layout, outside the visible
// centre column, so a refused add looked like a dead button.
func TestEditorTargetGroupAndAddRefusalAreVisible(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	markup := shotDesignerPage(t, h, shotsStep)

	centre := strings.Index(markup, `id="pwa-shot-centre"`)
	addStatus := strings.Index(markup, `id="pwa-shot-add-status"`)
	inspector := strings.Index(markup, `id="pwa-shot-controls"`)
	if centre < 0 || addStatus < 0 || inspector < 0 {
		t.Fatalf("the editor shell is incomplete (centre %d, add status %d, inspector %d)", centre, addStatus, inspector)
	}
	if !(centre < addStatus && addStatus < inspector) {
		t.Fatal("the add-to-draft status is not inside the visible centre column")
	}
	if !strings.Contains(markup, `id="pwa-shot-add-status" role="status"`) {
		t.Fatal("the add-to-draft status is not an announced live region")
	}

	group := strings.Index(markup, `<select id="pwa-shot-group">`)
	if group < 0 {
		t.Fatal("the editor target group is hidden or missing")
	}
	if strings.Contains(markup[group-40:group], "hidden") {
		t.Fatal("the editor target group is still hidden")
	}
	label := strings.Index(markup, `for="pwa-shot-group"`)
	if label < 0 {
		t.Fatal("the target group has no label")
	}
	if strings.Contains(markup[label-40:label], "pwa-sr-only") {
		t.Fatal("the target group label is visually hidden, so the advice cannot be followed")
	}
}
