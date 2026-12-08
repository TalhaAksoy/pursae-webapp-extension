package main

// Phase 5 QR code generator: URL resolution, publish-time generation, the
// public output gate and the admin tab. These tests pin the decisions from
// docs/studio/ARCHITECTURE.md §3/R3 and §10.6.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/qr"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// testGeneratedQR builds a real artifact for a URL, the same way the publish
// path does, for fixtures that need a valid stored value.
func testGeneratedQR(t *testing.T, url, level string) studio.Generated {
	t.Helper()
	sections := studio.DefaultSections()
	sections.QR.Enabled = true
	sections.QR.Level = level
	sections.QR.Target = "home"
	sections.QR.Generated = studio.Generated{}
	parsed, err := qr.ParseLevel(level)
	if err != nil {
		t.Fatalf("ParseLevel(%q): %v", level, err)
	}
	svg, err := qr.Render(url, parsed, qr.Options{FG: "#000000", BG: "#ffffff", Margin: 4, Label: url})
	if err != nil {
		t.Fatalf("generating the fixture QR failed: %v", err)
	}
	return studio.Generated{URL: url, SVG: svg, Size: 512, Level: qr.LevelName(parsed), Margin: 4, Home: "https://example.test"}
}

func TestQRTargetURL(t *testing.T) {
	cases := []struct {
		name     string
		target   string
		site     string
		landing  studio.Landing
		want     string
		fallback bool
		wantErr  bool
	}{
		{name: "home", target: "home", site: "https://example.test", want: "https://example.test/"},
		{name: "home with trailing slash", target: "home", site: "https://example.test/", want: "https://example.test/"},
		{name: "subdirectory home", target: "home", site: "https://example.test/sub", want: "https://example.test/sub/"},
		{name: "subdirectory home with slash", target: "home", site: "https://example.test/sub/", want: "https://example.test/sub/"},
		{
			name: "landing page", target: "landing", site: "https://example.test",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"},
			want:    "https://example.test/app/",
		},
		{
			name: "landing page under a subdirectory", target: "landing", site: "https://example.test/sub",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/sub/app/"},
			want:    "https://example.test/sub/app/",
		},
		{
			name: "landing disabled falls back to home", target: "landing", site: "https://example.test",
			landing: studio.Landing{Enabled: false, Path: "/app/"},
			want:    "https://example.test/", fallback: true,
		},
		{
			name: "landing path that cannot be published falls back to home", target: "landing", site: "https://example.test",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/app/../x/"},
			want:    "https://example.test/", fallback: true,
		},
		{
			name: "landing on the home page encodes home", target: "landing", site: "https://example.test",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/"},
			want:    "https://example.test/",
		},
		{
			// Decided in internal/qr/idn.go: the host is converted to Punycode so
			// the encoded text stays ASCII and decoders return it verbatim.
			name: "Turkish IDN host", target: "home", site: "https://örnek.test",
			want: "https://xn--rnek-4qa.test/",
		},
		{
			name: "IDN host with a landing page", target: "landing", site: "https://örnek.test",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/uygulama/"},
			want:    "https://xn--rnek-4qa.test/uygulama/",
		},
		{
			name: "path is percent-encoded", target: "landing", site: "https://example.test",
			landing: studio.Landing{Enabled: true, Template: "minimal", Path: "/uygulama test/"},
			want:    "https://example.test/uygulama%20test/",
		},
		{name: "no scheme", target: "home", site: "example.test", wantErr: true},
		{name: "userinfo", target: "home", site: "https://user@example.test", wantErr: true},
		{name: "javascript scheme", target: "home", site: "javascript:alert(1)", wantErr: true},
		{name: "empty", target: "home", site: "", wantErr: true},
		{name: "invalid punycode label", target: "home", site: "https://a..b", wantErr: true},
	}
	for _, c := range cases {
		sections := studio.DefaultSections()
		sections.Landing = c.landing
		got, fallback, err := qrTargetURL(c.target, sections, c.site)
		if c.wantErr {
			if err == nil {
				t.Fatalf("%s: expected an error, got %q", c.name, got)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if got != c.want {
			t.Fatalf("%s: URL = %q, want %q", c.name, got, c.want)
		}
		if fallback != c.fallback {
			t.Fatalf("%s: fallback = %v, want %v", c.name, fallback, c.fallback)
		}
	}
}

func TestGenerateQRStoresEverythingAndIsDeterministic(t *testing.T) {
	sections := studio.DefaultSections()
	sections.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	sections.QR = studio.QR{Enabled: true, Target: "landing", Level: "Q", FG: "#123a6b", BG: "#ffffff", Size: 1024, Margin: 6}
	first, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	if first.URL != "https://example.test/app/" || first.Level != "Q" || first.Margin != 6 || first.Size != 1024 || first.Logo || first.Fallback {
		t.Fatalf("unexpected artifact fields: %+v", first)
	}
	if first.Home != "https://example.test" {
		t.Fatalf("home is %q", first.Home)
	}
	if !qr.Allowed(first.SVG) {
		t.Fatal("the stored SVG does not match the generator grammar")
	}
	if err := qr.Verify(first.SVG, first.URL, qr.Q); err != nil {
		t.Fatalf("the stored SVG does not encode the stored URL: %v", err)
	}
	again, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR (second): %v", err)
	}
	if again.SVG != first.SVG {
		t.Fatal("the same settings produced a different SVG")
	}
	// Disabled means nothing is stored at all.
	sections.QR.Enabled = false
	empty, err := generateQR(sections, "https://example.test")
	if err != nil || empty.SVG != "" || empty.URL != "" {
		t.Fatalf("a disabled module generated %+v (%v)", empty, err)
	}
}

func TestGenerateQRForcesLevelHWithLogo(t *testing.T) {
	sections := studio.DefaultSections()
	sections.QR = studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Logo: true}
	got, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	if got.Level != "H" || !got.Logo {
		t.Fatalf("logo did not force level H: %+v", got)
	}
	if _, _, _, ok := qr.LogoBox(got.SVG); !ok {
		t.Fatal("no square was reserved for the logo")
	}
}

func TestGenerateQRRejectsWhatCannotBeStored(t *testing.T) {
	sections := studio.DefaultSections()
	sections.QR = studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#000000", Size: 256, Margin: 4}
	if _, err := generateQR(sections, "https://example.test"); err == nil {
		t.Fatal("identical foreground and background were accepted")
	}
	sections.QR.FG = "#000000"
	sections.QR.BG = "#ffffff"
	sections.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/" + strings.Repeat("a", 240) + "/"}
	sections.QR.Target = "landing"
	if _, err := generateQR(sections, "https://example.test"); err == nil {
		t.Fatal("an over-long URL was accepted")
	} else if !strings.Contains(err.Error(), "8 KiB") {
		t.Fatalf("the size error is not explicit: %v", err)
	}
	sections.Landing.Path = "/app/"
	sections.QR.Level = "Z"
	if _, err := generateQR(sections, "https://example.test"); err == nil {
		t.Fatal("an unknown level was accepted")
	}
}

func TestPublishedQRHTMLGatesForeignValues(t *testing.T) {
	valid, err := generateQR(func() studio.Sections {
		s := studio.DefaultSections()
		s.QR = studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
		return s
	}(), "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	section := studio.QR{Enabled: true, Level: "M", Generated: valid}
	out := publishedQRHTML(section)
	if !strings.Contains(out, valid.SVG) || !strings.Contains(out, `class="pwa-qr"`) {
		t.Fatal("a valid published code was not rendered")
	}
	if !strings.Contains(out, `<code class="pwa-qr__url">https://example.test/</code>`) {
		t.Fatal("the caption does not show the URL text")
	}
	for name, mutate := range map[string]func(q *studio.QR){
		"disabled": func(q *studio.QR) { q.Enabled = false },
		"no svg":   func(q *studio.QR) { q.Generated.SVG = "" },
		"foreign svg": func(q *studio.QR) {
			q.Generated.SVG = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`
		},
		"script injected": func(q *studio.QR) {
			q.Generated.SVG = strings.Replace(q.Generated.SVG, "</svg>", "<script>x()</script></svg>", 1)
		},
		"wrong stored url":    func(q *studio.QR) { q.Generated.URL = "https://example.test/other/" },
		"unknown level":       func(q *studio.QR) { q.Generated.Level = "Z" },
		"svg of another url":  func(q *studio.QR) { q.Generated.SVG = testGeneratedQR(t, "https://elsewhere.test/", "M").SVG },
		"unpublished landing": func(q *studio.QR) { q.Generated.URL = "https://example.test/app/" },
	} {
		changed := section
		mutate(&changed)
		if out := publishedQRHTML(changed); out != "" {
			t.Fatalf("%s was rendered: %s", name, out[:min(len(out), 80)])
		}
	}
}

func TestQRShortcodeRendersOnlyPublishedCode(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	if out := qrShortcode(wpgo.Context{}, nil, ""); out != "" {
		t.Fatalf("the shortcode rendered without published Studio data: %s", out)
	}
	st := studio.Defaults()
	draftQR := studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	st.Draft.QR = draftQR
	st.Live = &studio.Sections{QR: draftQR}
	seedStudio(t, h, st)
	if out := qrShortcode(wpgo.Context{}, nil, ""); out != "" {
		t.Fatal("the shortcode rendered a draft-only QR setting")
	}

	generated := testGeneratedQR(t, "https://example.test/", "M")
	live := *st.Live
	live.QR.Generated = generated
	st.Live = &live
	seedStudio(t, h, st)
	out := qrShortcode(wpgo.Context{}, nil, "")
	if !strings.Contains(out, generated.SVG) {
		t.Fatal("the published QR code is not rendered by the shortcode")
	}
	// The block and the builder widget use the same renderer. The stylesheet tag
	// is written once per page (F2), so the same page's second placement renders
	// the same figure without a second tag.
	figure := strings.TrimPrefix(out, wantStyleTag("qr.css", qrStyleMarker)+"\n")
	if block := qrBlock(wpgo.Context{}, nil, ""); block != figure {
		t.Fatal("the block renderer differs from the shortcode")
	}
	// A new page render (the wp_head filter) emits the tag again.
	resetPublicStyles()
	if block := qrBlock(wpgo.Context{}, nil, ""); !strings.HasPrefix(block, wantStyleTag("qr.css", qrStyleMarker)+"\n") {
		t.Fatal("the block renderer did not emit the stylesheet on a fresh page")
	}
}

// publishForm builds the core publish form the way a browser would submit it.
func publishForm(t *testing.T, markup string) map[string]string {
	t.Helper()
	form := map[string]string{
		"pwa_revision":        fieldFrom(markup, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(markup, "pwa_studio_revision"),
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
	return form
}

func TestAdminPublishGeneratesQRForTheLandingPage(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedCore(t)
	base.Live = nil
	base.Identity = ""
	raw, _ := json.Marshal(base)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "Q", FG: "#123a6b", BG: "#ffffff", Size: 512, Margin: 5}
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: publishForm(t, page.HTML)})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("publish reported %v", n)
		}
	}
	got := storedStudio(t, h)
	if got.Live == nil {
		t.Fatal("nothing was published")
	}
	g := got.Live.QR.Generated
	if g.URL != "https://example.test/app/" || g.Level != "Q" || g.Margin != 5 || g.Size != 512 || g.Fallback {
		t.Fatalf("unexpected published artifact: %+v", g)
	}
	if !qr.Allowed(g.SVG) {
		t.Fatal("the published SVG does not match the generator grammar")
	}
	if err := qr.Verify(g.SVG, g.URL, qr.Q); err != nil {
		t.Fatalf("the published SVG does not encode its URL: %v", err)
	}
	// The artifact is derived output: the draft keeps only the inputs, so the
	// Studio state does not look permanently unpublished.
	if got.Draft.QR.Generated.SVG != "" {
		t.Fatal("the draft copy received the generated artifact")
	}
	core, err := load()
	if err != nil || core.Live == nil {
		t.Fatalf("core publication missing: %+v (%v)", core.Live, err)
	}
	if !studio.Changed(got.Draft, *got.Live) && studioPendingFor(got, core.Live, "https://example.test") {
		t.Fatal("studioPending still reports a pending change after publishing")
	}
	// The public page now serves the code.
	if out := qrShortcode(wpgo.Context{}, nil, ""); !strings.Contains(out, g.SVG) {
		t.Fatal("the published QR code is not public")
	}
}

func TestAdminPublishQRFallsBackToHomeWhenLandingIsOff(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedCore(t)
	base.Live = nil
	base.Identity = ""
	raw, _ := json.Marshal(base)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing.Enabled = false
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: publishForm(t, page.HTML)})
	got := storedStudio(t, h)
	if got.Live == nil {
		t.Fatal("nothing was published")
	}
	g := got.Live.QR.Generated
	if g.URL != "https://example.test/" || !g.Fallback {
		t.Fatalf("landing-off publish did not fall back to home: %+v", g)
	}
	notified := false
	for _, n := range res.Notices {
		if strings.Contains(n.Message, "website home") {
			notified = true
		}
	}
	if !notified {
		t.Fatalf("no notice explained the home fallback: %v", res.Notices)
	}
	// The notice is durable: the dashboard repeats it from the stored value.
	dash := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	if !strings.Contains(dash.HTML, "points at the website home") {
		t.Fatal("the dashboard does not repeat the home fallback warning")
	}
}

func TestAdminQRDoesNotBlockAnUnrelatedPublish(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedCore(t)
	base.Live = nil
	base.Identity = ""
	raw, _ := json.Marshal(base)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.QR = studio.QR{Enabled: false, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	seedStudio(t, h, st)
	before, _ := h.Option(studio.OptionKey)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: publishForm(t, page.HTML)})
	after, _ := h.Option(studio.OptionKey)
	if string(before) != string(after) {
		t.Fatal("a publish with the QR module off rewrote the Studio option")
	}
}

func TestAdminHomeChangeWarnsAboutThePublishedQR(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://moved.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	generated := testGeneratedQR(t, "https://example.test/", "M")
	generated.Home = "https://example.test"
	st.Live = &studio.Sections{QR: studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Generated: generated}}
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	dash := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	if !strings.Contains(dash.HTML, "The site address changed since the published QR code was generated") {
		t.Fatal("the dashboard does not warn about a changed home address")
	}
	// A matching home produces no warning.
	h.SetOption("home", "https://example.test")
	dash = admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	if strings.Contains(dash.HTML, "The site address changed since the published QR code") {
		t.Fatal("the dashboard warns even though the address did not change")
	}
}

func TestAdminQRFormSaveIsDraftOnly(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	beforeCore, _ := h.Option(settingsKey)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}})
	if page.HTML == "" {
		t.Fatal("the QR tab is empty")
	}
	form := map[string]string{
		"pwa_step":            strconvItoa(qrStep),
		"pwa_action":          "save",
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"qr_enabled":          "1",
		"qr_target":           "landing",
		"qr_level":            "Q",
		"qr_fg":               "#14532d",
		"qr_bg":               "#fdf6d8",
		"qr_size":             "1024",
		"qr_margin":           "6",
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("QR draft save reported %v", n)
		}
	}
	got := storedStudio(t, h)
	if got.Draft.QR.Enabled != true || got.Draft.QR.Level != "Q" || got.Draft.QR.FG != "#14532d" || got.Draft.QR.Size != 1024 || got.Draft.QR.Margin != 6 {
		t.Fatalf("the QR draft was not stored: %+v", got.Draft.QR)
	}
	if got.Live != nil {
		t.Fatal("saving the QR tab published something")
	}
	afterCore, _ := h.Option(settingsKey)
	if string(beforeCore) != string(afterCore) {
		t.Fatal("saving the QR tab rewrote the core state")
	}
	if !strings.Contains(res.HTML, "QR code draft saved") {
		t.Fatal("the saved confirmation is missing")
	}
}

func TestAdminQRRejectsUnsafeColoursAndLogoLock(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	// Each submission is rendered from the current stored value, so the revision
	// guard does not mask the validation result.
	fresh := func() map[string]string {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}})
		return map[string]string{
			"pwa_step":            strconvItoa(qrStep),
			"pwa_action":          "save",
			"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
			"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
			"qr_enabled":          "1",
			"qr_target":           "home",
			"qr_level":            "M",
			"qr_fg":               "#eeeeee",
			"qr_bg":               "#ffffff",
			"qr_size":             "256",
			"qr_margin":           "4",
		}
	}
	base := fresh()
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: base})
	if !strings.Contains(res.HTML, "qr.fg") || !strings.Contains(res.HTML, "Nothing was saved") {
		t.Fatal("a low-contrast pair was accepted")
	}
	if got := storedStudio(t, h); got.Draft.QR.Enabled {
		t.Fatal("the rejected value was still stored")
	}
	// A logo forces level H on the server as well as in the tab.
	ok := fresh()
	ok["qr_fg"] = "#000000"
	ok["qr_logo"] = "1"
	ok["qr_level"] = "M"
	if res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: ok}); strings.Contains(res.HTML, "Nothing was saved") {
		t.Fatalf("logo + level M was rejected instead of repaired: %s", res.HTML)
	}
	if got := storedStudio(t, h); got.Draft.QR.Level != "H" || !got.Draft.QR.Logo {
		t.Fatalf("the logo did not lock the level to H: %+v", got.Draft.QR)
	}
	// An out-of-range quiet zone is refused, not clamped.
	bad := fresh()
	bad["qr_fg"] = "#000000"
	bad["qr_margin"] = "3"
	if res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: bad}); !strings.Contains(res.HTML, "qr.margin") {
		t.Fatal("a 3-module quiet zone was accepted")
	}
}

func TestAdminQRTabRendersPreviewAndPublishedPanel(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "H", FG: "#123a6b", BG: "#ffffff", Size: 512, Margin: 4, Logo: true}
	sections := st.Draft
	generated, genErr := generateQR(sections, "https://example.test")
	if genErr != nil {
		t.Fatalf("generating the published fixture failed: %v", genErr)
	}
	liveQR := st.Draft.QR
	liveQR.Generated = generated
	st.Live = &studio.Sections{QR: liveQR, Landing: st.Draft.Landing}
	seedStudio(t, h, st)

	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	for _, want := range []string{
		`id="pwa-qr-admin"`, `name="qr_enabled"`, `name="qr_target"`, `name="qr_level"`,
		`name="qr_fg"`, `name="qr_bg"`, `name="qr_size"`, `name="qr_margin"`, `name="qr_logo"`,
		`id="pwa-qr-contrast"`, `data-pwa-qr-preview="draft"`,
		"Draft preview — publish to update the public QR",
		`id="pwa-qr-data"`, `id="pwa-qr-download-svg"`, `id="pwa-qr-download-png"`,
		`id="pwa-qr-png-size"`, `id="pwa-qr-copy-url"`, `id="pwa-qr-copy-image"`,
		`id="pwa-qr-shortcode"`, "[pursae_web_app_qr]",
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("QR tab missing %q", want)
		}
	}
	// The draft preview is a real generated code for the draft settings.
	if !strings.Contains(markup, `class="pwa-qr-preview"`) {
		t.Fatal("the draft preview did not render a code")
	}
	// The export data island carries the published artifact only.
	start := strings.Index(markup, `<script type="application/json" id="pwa-qr-data">`)
	if start < 0 {
		t.Fatal("the export data island is missing")
	}
	rest := markup[start:]
	rest = rest[strings.Index(rest, ">")+1:]
	end := strings.Index(rest, "</script>")
	var data qrExportData
	if err := json.Unmarshal([]byte(rest[:end]), &data); err != nil {
		t.Fatalf("the export data island is not JSON: %v", err)
	}
	if data.SVG != generated.SVG || data.URL != generated.URL || !data.Logo || data.Size != 512 {
		t.Fatalf("the export data island does not carry the published code: %+v", data)
	}
	if !strings.Contains(data.Icon, "/wp-content/uploads/i512.png") && data.Icon != "" {
		t.Fatalf("the export data island does not carry the published icon: %q", data.Icon)
	}
	// Every interpolated value is escaped: the URL is inside a code element.
	if !strings.Contains(markup, `<code class="pwa-qr-url">https://example.test/app/</code>`) {
		t.Fatal("the published URL is not shown next to the exports")
	}
}

func TestQRExportDataEscapesTheScriptElement(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	url := "https://example.test/app/?q=</script><script>alert(1)</script>"
	generated := testGeneratedQR(t, url, "M")
	st.Live = &studio.Sections{QR: studio.QR{Enabled: true, Target: "landing", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Generated: generated}}
	st.Draft.QR = st.Live.QR
	seedStudio(t, h, st)
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	if strings.Contains(markup, "<script>alert(1)</script>") {
		t.Fatal("a URL value broke out of the JSON island")
	}
	if !strings.Contains(markup, `\u003c`) && !strings.Contains(markup, `\u003C`) {
		t.Fatal("the JSON island did not escape the URL's angle brackets")
	}
}

// The QR module must not change the output of a site that leaves it off.
func TestQROffKeepsThePublicOutputUnchanged(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Live = &studio.Sections{}
	seedStudio(t, h, st)
	if out := qrShortcode(wpgo.Context{}, nil, ""); out != "" {
		t.Fatalf("the QR shortcode rendered with the module off: %s", out)
	}
	if head := studioHead(); head != "" {
		t.Fatalf("the QR module added head output: %s", head)
	}
}

// A <select><option> needs "selected"; the checkbox attribute "checked" is
// silently ignored, which would leave the first option selected and let a save
// switch the stored target without the administrator touching it.
func TestAdminQRSelectsTheStoredTarget(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	for _, target := range []string{"home", "landing"} {
		st := studio.Defaults()
		st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
		st.Draft.QR.Enabled = true
		st.Draft.QR.Target = target
		seedStudio(t, h, st)
		markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
		selectStart := strings.Index(markup, `<select id="pwa_qr_target"`)
		if selectStart < 0 {
			t.Fatal("the target select is missing")
		}
		selectMarkup := markup[selectStart:]
		selectMarkup = selectMarkup[:strings.Index(selectMarkup, "</select>")]
		if !strings.Contains(selectMarkup, `value="`+target+`" selected`) {
			t.Fatalf("target %q is not the selected option: %s", target, selectMarkup)
		}
		other := "home"
		if target == "home" {
			other = "landing"
		}
		if strings.Contains(selectMarkup, `value="`+other+`" selected`) {
			t.Fatalf("target %q is also selected: %s", other, selectMarkup)
		}
		if strings.Contains(selectMarkup, "checked") {
			t.Fatalf("the target select uses the checkbox attribute: %s", selectMarkup)
		}
	}
}

// RC.5 §18 D: the QR tab states the destination precisely and says where it can
// be verified. The server has no page lookup (no `posts:read`), so it never
// claims to know that the page exists.
func TestQRTabExplainsTheLandingDestinationCheck(t *testing.T) {
	render := func(t *testing.T, st studio.State) string {
		t.Helper()
		h := wpgotest.New(t)
		h.SetOption("home", "https://example.test")
		raw, _ := json.Marshal(publishedCore(t))
		h.SetOption(settingsKey, json.RawMessage(raw))
		seedStudio(t, h, st)
		return admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	}

	st := studio.Defaults()
	st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	markup := render(t, st)
	note := markup[strings.Index(markup, `id="pwa-qr-landing-note"`):]
	if !strings.Contains(note, "https://example.test/app/") {
		t.Fatalf("the landing destination is not stated: %q", note[:200])
	}
	if !strings.Contains(note, "only be checked in your browser") || !strings.Contains(note, "blocks publishing") {
		t.Fatal("the QR tab does not say where the destination is verified")
	}
	if !strings.Contains(note, `value="5"`) {
		t.Fatal("the QR tab offers no way to reach the live check")
	}

	// Without a landing page the note states the home fallback instead of a
	// destination the server cannot confirm.
	off := studio.Defaults()
	off.Draft.QR = st.Draft.QR
	note = render(t, off)
	note = note[strings.Index(note, `id="pwa-qr-landing-note"`):]
	if !strings.Contains(note, "encode the website home") {
		t.Fatalf("the fallback state is not stated: %q", note[:200])
	}
	if strings.Contains(note, "https://example.test/app/") {
		t.Fatal("a disabled landing page was presented as a destination")
	}
}
