package main

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func publishedCore(t *testing.T) config.State {
	t.Helper()
	live := config.Config{
		ID: "/", Name: "Example App", ShortName: "Example", Description: "An example.",
		Start: "/", Scope: "/", Display: "standalone", Orientation: "any",
		Theme: "#181818", Background: "#ffffff", Lang: "en", Dir: "auto",
		Icon192: config.Image{Src: "/wp-content/uploads/i192.png", Width: 192, Height: 192},
		Icon512: config.Image{Src: "/wp-content/uploads/i512.png", Width: 512, Height: 512},
		Mobile:  []config.Image{{Src: "/wp-content/uploads/m1.png", Width: 720, Height: 1280, Label: "Home"}},
	}
	return config.State{Schema: config.Schema, Draft: live, Live: &live, Identity: "/", Updated: "2026-01-02T03:04:05Z"}
}

func seedStudio(t *testing.T, h *wpgotest.Host, st studio.State) {
	t.Helper()
	raw, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(studio.OptionKey, json.RawMessage(raw))
}

func studioHeadPayload(t *testing.T, markup string) map[string]any {
	t.Helper()
	const open = `<script type="application/json" id="pwa-studio-data">`
	start := strings.Index(markup, open)
	if start < 0 {
		t.Fatalf("studio data island missing: %q", markup)
	}
	rest := markup[start+len(open):]
	end := strings.Index(rest, `</script>`)
	if end < 0 {
		t.Fatal("studio data island is not closed")
	}
	var payload map[string]any
	if err := json.Unmarshal([]byte(rest[:end]), &payload); err != nil {
		t.Fatalf("studio data is not JSON: %v", err)
	}
	return payload
}

func TestStudioHeadAbsentWhenNothingIsEnabled(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	// No Studio option at all (the rc.2 upgrade case).
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("missing option emitted studio data: %q", got)
	}
	// The option exists but every module is off.
	seedStudio(t, h, studio.Defaults())
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("all-off studio emitted data: %q", got)
	}
}

func TestStudioHeadEmitsOnlyPublishedData(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	live := studio.DefaultSections()
	live.Design.Enabled = true
	live.Design.Template = "minimal"
	live.Design.Benefits = []string{"Read the news"}
	live.Design.ButtonLabel = "Get the app"
	live.Promotion.Enabled = true
	draft := live
	draft.Design.Template = "banner" // draft-only value must never be emitted
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: draft, Live: &live, LiveUpdated: "2026-02-02T00:00:00Z"})

	payload := studioHeadPayload(t, head(wpgo.Context{}, "", nil))
	design, _ := payload["design"].(map[string]any)
	if design["template"] != "minimal" || design["enabled"] != true {
		t.Fatalf("design payload = %#v", design)
	}
	app, _ := payload["app"].(map[string]any)
	if app["name"] != "Example App" || app["icon"] != "/wp-content/uploads/i512.png" {
		t.Fatalf("app payload = %#v", app)
	}
	shots, _ := app["screenshots"].(map[string]any)
	narrow, _ := shots["narrow"].([]any)
	if len(narrow) != 1 {
		t.Fatalf("screenshots = %#v", shots)
	}
	stringsBlock, _ := payload["strings"].(map[string]any)
	if stringsBlock["install"] != "Install app" {
		t.Fatalf("strings = %#v", stringsBlock)
	}
	manual, _ := stringsBlock["manual"].(map[string]any)
	for _, platform := range []string{"android_chrome", "samsung_internet", "desktop_chrome", "edge", "ios_safari", "mac_safari", "firefox", "other"} {
		if text, _ := manual[platform].(string); text == "" {
			t.Fatalf("manual instruction %q missing: %#v", platform, manual)
		}
	}
	// Nothing from the draft or from unpublished sections may leak.
	rawJSON := string(mustJSON(t, payload))
	for _, forbidden := range []string{`"template":"banner"`, "screenshot_designs", "generated", "owned_page_id"} {
		if strings.Contains(rawJSON, forbidden) {
			t.Fatalf("payload leaked %q: %s", forbidden, rawJSON)
		}
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestStudioHeadTurkishStrings(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "tr_TR")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	live := studio.DefaultSections()
	live.Design.Enabled = true
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live})
	payload := studioHeadPayload(t, head(wpgo.Context{}, "", nil))
	stringsBlock := payload["strings"].(map[string]any)
	if stringsBlock["install"] != "Uygulamayı yükle" || stringsBlock["close"] != "Kapat" {
		t.Fatalf("Turkish strings = %#v", stringsBlock)
	}
	manual := stringsBlock["manual"].(map[string]any)
	if !strings.Contains(manual["ios_safari"].(string), "Ana Ekrana Ekle") {
		t.Fatalf("Turkish iOS instruction = %q", manual["ios_safari"])
	}
}

// TestStudioHeadJSONCannotEscapeTheScriptElement covers both the JSON island and
// its use of encoding/json's HTML escaping, including U+2028/U+2029.
func TestStudioHeadJSONCannotEscapeTheScriptElement(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	core.Live.Name = `</script><script>alert(1)</script>`
	core.Live.Description = "line\u2028separator\u2029end & <b>bold</b>"
	core.Draft = *core.Live
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	live := studio.DefaultSections()
	live.Design.Enabled = true
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live})

	markup := head(wpgo.Context{}, "", nil)
	island := markup[strings.Index(markup, `<script type="application/json"`):]
	if strings.Contains(island, "</script><script>") {
		t.Fatalf("payload closed its script element: %q", island)
	}
	if strings.Count(island, "</script>") != 1 {
		t.Fatalf("island has %d closing tags: %q", strings.Count(island, "</script>"), island)
	}
	for _, escaped := range []string{`\u003c/script\u003e`, `\u0026`, `\u2028`, `\u2029`} {
		if !strings.Contains(island, escaped) {
			t.Fatalf("payload does not contain %s: %q", escaped, island)
		}
	}
	// The parsed value still round-trips to the exact published text.
	payload := studioHeadPayload(t, markup)
	app := payload["app"].(map[string]any)
	if app["name"] != `</script><script>alert(1)</script>` {
		t.Fatalf("name = %q", app["name"])
	}
	if !strings.Contains(app["description"].(string), "\u2028separator\u2029") {
		t.Fatalf("description = %q", app["description"])
	}
}

func TestStudioHeadIgnoresUnreadableOption(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	h.SetOption(studio.OptionKey, "not json at all")
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("unreadable option emitted data: %q", got)
	}
	// Unknown schema is treated the same way and the raw value is untouched.
	h.SetOption(studio.OptionKey, `{"studio_schema":99}`)
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("unknown schema emitted data: %q", got)
	}
	stored, ok := h.Option(studio.OptionKey)
	if !ok || !strings.Contains(string(stored), "99") {
		t.Fatalf("stored raw value was overwritten: %s", stored)
	}
}

func TestStudioPending(t *testing.T) {
	if studioPending(studio.Defaults(), "") {
		t.Fatal("fresh defaults must not cause a studio write")
	}
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	if !studioPending(st, "") {
		t.Fatal("enabled draft must be published")
	}
	st.Live = &st.Draft
	st.CoreRev = "rev"
	if studioPending(st, "rev") {
		t.Fatal("draft equal to live must not be rewritten")
	}
	// A recorded binding that does not match the publication being written is
	// pending even when the draft did not change: that is the healing re-publish.
	st.CoreRev = "old"
	if !studioPending(st, "rev") {
		t.Fatal("a stale core binding must be repaired by the next publish")
	}
	st.CoreRev = "rev"
	if studioPending(st, "rev") {
		t.Fatal("a matching binding must not cause a write")
	}
	// rc.4 wrote no binding: the next publish records one.
	st.CoreRev = ""
	if !studioPending(st, "rev") {
		t.Fatal("a missing core binding must be recorded by the next publish")
	}
}

// TestPublishOrderValidatesStudioBeforeAnyWrite: an oversized Studio value must
// be rejected before the core write, so a failed publish changes nothing.
func TestPublishOrderValidatesStudioBeforeAnyWrite(t *testing.T) {
	core := publishedCore(t)
	oversized := studio.Defaults()
	oversized.Updated = strings.Repeat("u", studio.MaxBytes)
	for _, writeCore := range []bool{true, false} {
		calls := 0
		err := publishOrder(core, oversized, writeCore, true, func(string, any) error {
			calls++
			return nil
		})
		if !errors.Is(err, errStudioState) {
			t.Fatalf("writeCore=%v: err = %v", writeCore, err)
		}
		if errors.Is(err, errCoreWrite) || errors.Is(err, errStudioWrite) {
			t.Fatalf("writeCore=%v: misclassified error %v", writeCore, err)
		}
		if calls != 0 {
			t.Fatalf("writeCore=%v: %d writes happened before the size check", writeCore, calls)
		}
	}
}

func TestPublishOrderWritesCoreBeforeStudio(t *testing.T) {
	core := publishedCore(t)
	pub := studio.Publish(studio.Defaults(), time.Now())
	var calls []string
	failing := errors.New("disk full")
	update := func(key string, _ any) error {
		calls = append(calls, key)
		if key == studio.OptionKey {
			return failing
		}
		return nil
	}
	err := publishOrder(core, pub, true, true, update)
	if !errors.Is(err, errStudioWrite) || errors.Is(err, errCoreWrite) {
		t.Fatalf("studio failure = %v", err)
	}
	if strings.Join(calls, ",") != settingsKey+","+studio.OptionKey {
		t.Fatalf("write order = %v", calls)
	}

	calls = nil
	coreFail := func(key string, _ any) error {
		calls = append(calls, key)
		return failing
	}
	err = publishOrder(core, pub, true, true, coreFail)
	if !errors.Is(err, errCoreWrite) {
		t.Fatalf("core failure = %v", err)
	}
	if strings.Join(calls, ",") != settingsKey {
		t.Fatalf("studio was written after a core failure: %v", calls)
	}

	// An untouched Studio means exactly one write, like rc.2.
	calls = nil
	if err := publishOrder(core, studio.Defaults(), true, false, func(key string, _ any) error {
		calls = append(calls, key)
		return nil
	}); err != nil || len(calls) != 1 || calls[0] != settingsKey {
		t.Fatalf("rc.2 path wrote %v (%v)", calls, err)
	}
}

// fieldFrom extracts the value of the first <input name="name" value="…"> in the
// rendered admin form, mirroring how a browser would submit it.
func fieldFrom(markup, name string) string {
	marker := `name="` + name + `" value="`
	_, tail, ok := strings.Cut(markup, marker)
	if !ok {
		return ""
	}
	value, _, _ := strings.Cut(tail, `"`)
	return value
}

// TestAdminPublishWritesStudioInOneOrderedAction proves the admin handler loads
// the Studio draft, guards it with the studio revision, and publishes it in the
// same action as the core state.
func TestAdminPublishWritesStudio(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedCore(t)
	base.Live = nil
	base.Identity = ""
	raw, _ := json.Marshal(base)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	form := map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
		"name":                "Example App",
		"short_name":          "Example",
		"lang":                "en",
		"dir":                 "auto",
		"app_id":              "/",
		"scope":               "/",
		"start":               "/",
		"pwa_inline_media":    "1",
		"icon192_src":         "/wp-content/uploads/i192.png",
		"icon192_w":           "192",
		"icon192_h":           "192",
		"icon512_src":         "/wp-content/uploads/i512.png",
		"icon512_w":           "512",
		"icon512_h":           "512",
		"display":             "standalone",
		"orientation":         "any",
		"theme":               "#181818",
		"background":          "#ffffff",
		"description":         "An example.",
		"install_label":       "",
		"categories":          "",
	}
	if form["pwa_revision"] == "" || form["pwa_studio_revision"] == "" {
		t.Fatal("revision fields missing from the admin form")
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("publish reported %v", n)
		}
	}
	var got studio.State
	stored, ok := h.Option(studio.OptionKey)
	if !ok {
		t.Fatal("studio option not written")
	}
	if err := json.Unmarshal(stored, &got); err != nil {
		t.Fatal(err)
	}
	if got.Live == nil || !got.Live.Design.Enabled || got.LiveUpdated == "" {
		t.Fatalf("studio live = %#v", got.Live)
	}
}

// TestAdminPublishRejectsStaleStudioRevision protects a pending Studio draft
// from being overwritten by a form rendered before it changed.
func TestAdminPublishRejectsStaleStudioRevision(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedCore(t)
	raw, _ := json.Marshal(base)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Live = &studio.Sections{}
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	form := map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": "stale",
		"pwa_step":            "5",
		"pwa_action":          "publish",
		"name":                "Example App",
		"short_name":          "Example",
		"lang":                "en",
		"dir":                 "auto",
		"app_id":              "/",
		"scope":               "/",
		"start":               "/",
		"display":             "standalone",
		"orientation":         "any",
		"theme":               "#181818",
		"background":          "#ffffff",
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, "Studio settings changed in another tab") {
		t.Fatalf("stale studio form was not rejected")
	}
	stored, _ := h.Option(studio.OptionKey)
	var got studio.State
	if err := json.Unmarshal(stored, &got); err != nil {
		t.Fatal(err)
	}
	if got.LiveUpdated != "" {
		t.Fatal("stale studio form was published")
	}
}

// TestAdminStudioOnlyPublishLeavesCoreUntouched covers a publish where the core
// draft already equals the published state but the Studio draft is new: exactly
// one write (Studio), no core rewrite and no false stale revision afterwards.
func TestAdminStudioOnlyPublishLeavesCoreUntouched(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	before, _ := h.Option(settingsKey)
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Design.Benefits = []string{"Read the news"}
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	form := map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("studio-only publish reported %v", n)
		}
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("studio-only publish rewrote the core state")
	}
	var live studio.State
	stored, _ := h.Option(studio.OptionKey)
	if err := json.Unmarshal(stored, &live); err != nil {
		t.Fatal(err)
	}
	if live.Live == nil || !live.Live.Design.Enabled || len(live.Live.Design.Benefits) != 1 {
		t.Fatalf("studio live = %#v", live.Live)
	}
	// The rendered revision must still match a freshly rendered admin page, so the
	// next submit is not rejected as stale.
	next := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if got, want := fieldFrom(res.HTML, "pwa_revision"), fieldFrom(next.HTML, "pwa_revision"); got != want {
		t.Fatalf("revision %q does not match a fresh page %q", got, want)
	}
}

// S2 (rc.3 security audit): the public JSON island was marshalled straight from
// the stored live value, so a hand-edited/restored value could carry bidi
// overrides (or any other value the admin save would refuse) into the visitor
// DOM. The island now emits only the normalized, validated modules; a module
// that still does not validate is never emitted, and if nothing survives the
// island is omitted entirely.
func TestStudioHeadNormalizesAndGatesTheLiveValue(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	// 1) Bidi control characters are stripped, not emitted raw.
	live := studio.DefaultSections()
	live.Design.Enabled = true
	live.Design.Benefits = []string{"e\u202ef", "safe\u202ee"}
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live})
	markup := head(wpgo.Context{}, "", nil)
	if strings.Contains(markup, "\u202e") {
		t.Fatal("the island emitted a raw bidi override")
	}
	payload := studioHeadPayload(t, markup)
	design, _ := payload["design"].(map[string]any)
	benefits, _ := design["benefits"].([]any)
	if len(benefits) != 2 || benefits[0] != "ef" || benefits[1] != "safee" {
		t.Fatalf("benefits were not normalized: %#v", design["benefits"])
	}

	// 2) A design value the admin save would refuse is dropped; with no other
	//    module enabled the island is not emitted at all.
	bad := studio.DefaultSections()
	bad.Design.Enabled = true
	bad.Design.Colors.Background = "red"
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: bad, Live: &bad})
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("an invalid live design was emitted: %q", got)
	}

	// 3) A valid module next to an invalid one is still emitted, and the invalid
	//    one is not.
	mixed := studio.DefaultSections()
	mixed.Design.Enabled = true
	mixed.Design.Radius = 99
	mixed.Promotion.Enabled = true
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: mixed, Live: &mixed})
	payload = studioHeadPayload(t, head(wpgo.Context{}, "", nil))
	design, _ = payload["design"].(map[string]any)
	promotion, _ := payload["promotion"].(map[string]any)
	if design["enabled"] != false {
		t.Fatalf("an invalid design was emitted: %#v", design)
	}
	if promotion["enabled"] != true {
		t.Fatalf("the valid promotion was dropped: %#v", promotion)
	}

	// 4) An out-of-range promotion is dropped and, alone, omits the island.
	badPromo := studio.DefaultSections()
	badPromo.Promotion.Enabled = true
	badPromo.Promotion.DelayS = 5000
	seedStudio(t, h, studio.State{Schema: studio.Schema, Draft: badPromo, Live: &badPromo})
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("an invalid live promotion was emitted: %q", got)
	}
}
