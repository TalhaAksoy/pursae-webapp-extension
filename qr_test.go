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
		pagePath string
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
		{
			name: "another page on the site", target: "page", site: "https://example.test",
			pagePath: "/contact/", want: "https://example.test/contact/",
		},
		{
			name: "another page under a subdirectory", target: "page", site: "https://example.test/sub",
			pagePath: "/sub/contact/", want: "https://example.test/sub/contact/",
		},
		{
			name: "another page that is the home page", target: "page", site: "https://example.test",
			pagePath: "/", want: "https://example.test/",
		},
		{
			name: "space is percent-encoded", target: "page", site: "https://example.test",
			pagePath: "/iletisim formu/", want: "https://example.test/iletisim%20formu/",
		},
		{
			// An invalid page path is an ERROR, never a silent fallback to home:
			// the server must not write a code for an address it cannot vouch for.
			name: "empty page path", target: "page", site: "https://example.test", pagePath: "", wantErr: true,
		},
		{
			name: "absolute page path", target: "page", site: "https://example.test", pagePath: "https://evil.test/x", wantErr: true,
		},
		{
			name: "page path with traversal", target: "page", site: "https://example.test", pagePath: "/a/../b/", wantErr: true,
		},
		{
			name: "page path with a host-looking prefix", target: "page", site: "https://example.test", pagePath: "//evil.test/x", wantErr: true,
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
		sections.QR = studio.DefaultSections().QR
		sections.QR.Target = c.target
		sections.QR.PagePath = c.pagePath
		got, fallback, err := qrTargetURL(sections.QR, sections, c.site)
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
		"Draft — not on your site yet", `id="pwa-qr-draft-data"`,
		`id="pwa-qr-draft-download-png"`, `id="pwa-qr-draft-download-svg"`,
		`id="pwa-qr-data"`, `id="pwa-qr-shortcode"`, "[pursae_web_app_qr]",
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("QR tab missing %q", want)
		}
	}
	// S1: the published code is ONE line of status. Because the published code
	// here equals the draft, there must be no second download group at all.
	for _, unwanted := range []string{`id="pwa-qr-download-svg"`, `id="pwa-qr-download-png"`, `id="pwa-qr-png-size"`, `id="pwa-qr-copy-url"`, `id="pwa-qr-copy-image"`} {
		if strings.Contains(markup, unwanted) {
			t.Fatalf("the published code repeats the draft download group: %q", unwanted)
		}
	}
	if !strings.Contains(markup, "Your site shows:") {
		t.Fatal("the published code is not summarised in one line")
	}
	// The draft preview is a real generated code for the draft settings.
	if !strings.Contains(markup, `class="pwa-qr-draft"`) {
		t.Fatal("the draft preview did not render a code")
	}
	// The draft island is a real, verified code with the same gates as the
	// published artifact.
	draftStart := strings.Index(markup, `<script type="application/json" id="pwa-qr-draft-data">`)
	if draftStart < 0 {
		t.Fatal("the draft export island is missing")
	}
	draftRest := markup[draftStart:]
	draftRest = draftRest[strings.Index(draftRest, ">")+1:]
	var draftData qrDraftData
	if err := json.Unmarshal([]byte(draftRest[:strings.Index(draftRest, "</script>")]), &draftData); err != nil {
		t.Fatalf("the draft island is not JSON: %v", err)
	}
	if !qr.Verified(draftData.SVG, draftData.URL, draftData.Level) {
		t.Fatal("the draft island carries a code that does not pass qr.Verified")
	}
	if draftData.URL != "https://example.test/app/" {
		t.Fatalf("the draft code encodes %q", draftData.URL)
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

// The destination is a radio card. The stored target must be the checked one:
// "checked" on the wrong input would let a save switch the target without the
// administrator touching it (the rc.4 <select> had the same failure mode with
// "selected").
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
		for _, value := range []string{"home", "landing"} {
			want := `name="qr_target" value="` + value + `"`
			index := strings.Index(markup, want)
			if index < 0 {
				t.Fatalf("the %q destination radio is missing", value)
			}
			checked := strings.Contains(markup[index:index+len(want)+len(` checked>`)], ` checked>`)
			if value == target && !checked {
				t.Fatalf("target %q is not checked: %s", target, markup[index:index+len(want)+16])
			}
			if value != target && checked {
				t.Fatalf("target %q is also checked", value)
			}
		}
	}
}

// RC.5 §10: the QR destination is stated precisely, the app download page is
// recommended only when it is verified published, and a missing destination is
// explained BEFORE anything is downloaded.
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

	// A published landing page: the destination is recommended and the draft
	// code encodes it.
	st := studio.Defaults()
	st.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	st.Draft.QR = studio.QR{Enabled: true, Target: "landing", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	generated, err := generateQR(st.Draft, "https://example.test")
	if err != nil {
		t.Fatal(err)
	}
	live := st.Draft
	live.QR.Generated = generated
	st.Live = &live
	markup := render(t, st)
	for _, want := range []string{"Recommended", "Opens your published app download page.", "Draft — not on your site yet", "https://example.test/app/"} {
		if !strings.Contains(markup, want) {
			t.Fatalf("the published landing destination is not stated: missing %q", want)
		}
	}
	if strings.Contains(markup, `id="pwa-qr-draft-fallback"`) {
		t.Fatal("a published destination was reported as a fallback")
	}

	// No published landing page: the fallback is explained before the downloads.
	off := studio.Defaults()
	off.Draft.QR = st.Draft.QR
	markup = render(t, off)
	if !strings.Contains(markup, "Publish the page first") {
		t.Fatal("the unpublished destination is presented as recommended")
	}
	note := markup[strings.Index(markup, `id="pwa-qr-draft-fallback"`):]
	if !strings.Contains(note, "not verified published") || !strings.Contains(note, "not a placeholder") {
		t.Fatalf("the fallback state is not explained before download: %q", note[:240])
	}
	if strings.Contains(markup, "https://example.test/app/") {
		t.Fatal("a disabled landing page was presented as a destination")
	}
}

// S1: the published code is one line of status; a second download group appears
// ONLY when the published pattern differs from the draft, and then it is a single
// compact "Download published code" menu.
func TestQRPublishedCodeIsOneLineUnlessItDiffers(t *testing.T) {
	render := func(t *testing.T, draft studio.QR, liveQR studio.QR) string {
		t.Helper()
		h := wpgotest.New(t)
		h.SetOption("home", "https://example.test")
		raw, _ := json.Marshal(publishedCore(t))
		h.SetOption(settingsKey, json.RawMessage(raw))
		st := studio.Defaults()
		st.Draft.QR = draft
		generated, err := generateQR(studio.Sections{QR: liveQR}, "https://example.test")
		if err != nil {
			t.Fatal(err)
		}
		liveQR.Generated = generated
		st.Live = &studio.Sections{QR: liveQR}
		seedStudio(t, h, st)
		return admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	}
	base := studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 512, Margin: 4}

	// Same settings: exactly one download group (the draft one).
	markup := render(t, base, base)
	if strings.Contains(markup, `id="pwa-qr-published-download"`) || strings.Contains(markup, `id="pwa-qr-download-svg"`) {
		t.Fatal("the published code repeated the download buttons although it equals the draft")
	}
	if !strings.Contains(markup, "Your site shows:") || !strings.Contains(markup, "https://example.test/") {
		t.Fatal("the published code is not stated in one line")
	}
	if !strings.Contains(markup, `id="pwa-qr-draft-download-png"`) {
		t.Fatal("the draft download group is missing")
	}

	// A draft that no longer matches the published code: one compact menu.
	draft := base
	draft.FG = "#123a6b"
	markup = render(t, draft, base)
	if !strings.Contains(markup, `id="pwa-qr-published-download"`) || !strings.Contains(markup, "Download published code") {
		t.Fatal("a differing published code has no single compact download menu")
	}
	for _, want := range []string{`id="pwa-qr-download-svg"`, `id="pwa-qr-download-png"`, `id="pwa-qr-png-size"`, `id="pwa-qr-copy-url"`} {
		if !strings.Contains(markup, want) {
			t.Fatalf("the published download menu is missing %q", want)
		}
	}
	if strings.Count(markup, "Download PNG") > 2 {
		t.Fatalf("the published code added a second full download group: %d Download PNG labels", strings.Count(markup, "Download PNG"))
	}
}

// S5: "Another page on my site" encodes the stored same-site path, and an
// invalid path is rejected instead of falling back to a different address.
func TestQRPageTargetEncodesOnlyAValidatedPath(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	// The form reads the new field, so a save stores it.
	form := formQR(map[string]string{"qr_enabled": "1", "qr_target": "page", "qr_page_path": "/contact/", "qr_level": "M", "qr_size": "512", "qr_margin": "4", "qr_fg": "#000000", "qr_bg": "#ffffff"}, studio.DefaultSections().QR)
	if form.Target != "page" || form.PagePath != "/contact/" {
		t.Fatalf("the page target was not parsed: %+v", form)
	}
	sections := studio.DefaultSections()
	sections.QR = form
	generated, err := generateQR(sections, "https://example.test")
	if err != nil {
		t.Fatalf("generateQR: %v", err)
	}
	if generated.URL != "https://example.test/contact/" || generated.Fallback {
		t.Fatalf("the page target encoded %q (fallback %v)", generated.URL, generated.Fallback)
	}
	if err := qr.Verify(generated.SVG, generated.URL, qr.M); err != nil {
		t.Fatalf("the page code does not decode to its own URL: %v", err)
	}

	// An invalid path is a validation error and no code is generated at all.
	for _, path := range []string{"", "/a/../b/", "https://evil.test/x", "//evil.test/x", "contact/", "/" + strings.Repeat("a", 400) + "/"} {
		sections.QR.PagePath = path
		if errs := studio.ValidateQR(sections.QR, "https://example.test"); len(errs) == 0 {
			t.Fatalf("an invalid page path %q passed validation", path)
		}
		if errs := studio.ValidateQR(sections.QR, "https://example.test"); errs[0].Field != "qr.page_path" {
			t.Fatalf("the page path error is reported on %q", errs[0].Field)
		}
		if _, err := generateQR(sections, "https://example.test"); err == nil {
			t.Fatalf("the generator encoded an invalid page path %q", path)
		}
	}

	// The tab renders the third destination with a page picker and the path field.
	st := studio.Defaults()
	st.Draft.QR = studio.QR{Enabled: true, Target: "page", PagePath: "/contact/", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	seedStudio(t, h, st)
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	for _, want := range []string{
		`name="qr_target" value="page"`, `name="qr_page_path"`, `value="/contact/"`,
		`data-pwa-qr-target-page`, "Another page on my site",
		"https://example.test/contact/",
	} {
		if !strings.Contains(markup, want) {
			t.Fatalf("the page destination is missing %q", want)
		}
	}
	// The stored page target must be the checked radio (not "My website").
	index := strings.Index(markup, `name="qr_target" value="page"`)
	if index < 0 || !strings.Contains(markup[index:index+80], `checked>`) {
		t.Fatal("the stored page target is not the checked destination")
	}
}
