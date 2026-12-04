package studio

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

const testHome = "https://example.test/sub"

func rootSections() Sections {
	return DefaultSections()
}

// validSections enables every module with values that must pass validation.
func validSections() Sections {
	s := DefaultSections()
	s.Design.Enabled = true
	s.Design.Benefits = []string{"Read the news", "Save for later", "Türkçe metin: ğüşiöç"}
	s.Design.ButtonLabel = "Uygulamayı yükle"
	s.Landing.Enabled = true
	s.Landing.Path = "/sub/app/"
	s.Landing.Headline = "Uygulama <script>alert(1)</script>"
	s.Landing.Intro = "A friendly introduction & summary."
	s.Landing.FAQ = []FAQEntry{{Q: "Ücretsiz mi?", A: "Evet, tamamen ücretsiz."}}
	s.Landing.SupportURL = "/sub/support/"
	s.QR.Enabled = true
	s.Promotion.Enabled = true
	s.Promotion.IncludePaths = []string{"/sub/news/"}
	s.Promotion.ExcludePaths = []string{"/sub/cart/", "/sub/cart/"}
	s.ScreenshotDesigns = []ScreenshotDesign{{
		ID: "home", Version: 1, Template: "device", Output: Size{W: 1280, H: 720},
		Format: "png", Quality: 0.9, Background: "#101010",
		Text:   []TextBlock{{Text: "Fast & private"}},
		Source: "/sub/wp-content/uploads/home.png",
	}}
	return s
}

func fields(errs []FieldError) map[string]string {
	out := map[string]string{}
	for _, e := range errs {
		if _, seen := out[e.Field]; !seen {
			out[e.Field] = e.Code
		}
	}
	return out
}

func TestDefaultsAreSafeAndValid(t *testing.T) {
	d := Defaults()
	if d.Schema != Schema || d.Live != nil {
		t.Fatalf("defaults must be schema 1 with no live copy: %#v", d)
	}
	if d.Draft.PublicEnabled() {
		t.Fatal("defaults must enable no public module")
	}
	if d.Draft.QR.Logo || d.Draft.QR.Level != "M" || d.Draft.QR.Margin < 4 {
		t.Fatalf("unsafe QR defaults: %#v", d.Draft.QR)
	}
	for _, home := range []string{"https://example.test", testHome, "http://localhost:18829"} {
		if errs := Validate(Normalize(d.Draft, home), home); len(errs) > 0 {
			t.Fatalf("%s: defaults invalid: %v", home, errs)
		}
	}
}

func TestDecodeTolerantAndStrict(t *testing.T) {
	if st, err := Decode(""); err != nil || st.Schema != Schema || st.Live != nil {
		t.Fatalf("missing option: %#v %v", st, err)
	}
	if st, err := Decode("   \n"); err != nil || st.Schema != Schema {
		t.Fatalf("blank option: %#v %v", st, err)
	}
	// Unknown JSON keys are ignored, like the rc.2 config decoder.
	raw := `{"studio_schema":1,"future":{"x":1},"draft":{"design":{"enabled":true}}}`
	st, err := Decode(raw)
	if err != nil || !st.Draft.Design.Enabled {
		t.Fatalf("future keys: %#v %v", st, err)
	}
	if _, err := Decode(`{"studio_schema":2}`); err != ErrSchema {
		t.Fatalf("schema 2 err = %v", err)
	}
	if _, err := Decode(`{`); err != ErrJSON {
		t.Fatalf("broken JSON err = %v", err)
	}
	big := `{"studio_schema":1,"pad":"` + strings.Repeat("a", MaxBytes) + `"}`
	if st, err := Decode(big); err != ErrTooLarge || st.Schema != Schema {
		t.Fatalf("oversized: %v %#v", err, st)
	}
	round := Publish(st, time.Date(2026, 12, 3, 13, 0, 0, 0, time.UTC))
	encoded, err := Encode(round)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Decode(encoded); err != nil {
		t.Fatalf("round trip: %v", err)
	}
}

func TestNormalizeCleansWithoutEnabling(t *testing.T) {
	s := DefaultSections()
	s.Design.Benefits = []string{"  first\t", "\x00", "second", "second"}
	s.Design.ButtonLabel = "  Etiket\n"
	s.Design.Template = ""
	s.Design.Colors.Text = " #181818 "
	s.Landing.FAQ = []FAQEntry{{Q: " q ", A: " a "}, {}, {Q: "", A: "answer"}}
	s.Landing.Path = ""
	s.Promotion.ExcludePaths = []string{" /sub/a/ ", "/sub/a/", "", "\x01"}
	s.ScreenshotDesigns = []ScreenshotDesign{{
		ID: " x ", Version: 0, Template: "", Format: "PNG", Quality: 0,
		Output: Size{W: 1080, H: 1080}, Background: "#ffffff", Source: " /sub/wp-content/uploads/x.png?v=1 ",
	}}
	n := Normalize(s, testHome)
	if n.Design.Enabled || n.Landing.Enabled || n.Promotion.Enabled {
		t.Fatal("normalize must not enable modules")
	}
	if n.Design.Template != "minimal" || n.Design.Colors.Text != "#181818" || len(n.Design.Benefits) != 3 || n.Design.Benefits[1] != "second" {
		t.Fatalf("design: %#v", n.Design)
	}
	if strings.ContainsAny(n.Design.ButtonLabel, "\t\n") || n.Design.ButtonLabel != "Etiket" {
		t.Fatalf("button label: %q", n.Design.ButtonLabel)
	}
	if n.Landing.Path != "/" || len(n.Landing.FAQ) != 2 || n.Landing.FAQ[1].Q != "" {
		t.Fatalf("landing: %#v", n.Landing)
	}
	if len(n.Promotion.ExcludePaths) != 1 || n.Promotion.ExcludePaths[0] != "/sub/a/" {
		t.Fatalf("paths: %#v", n.Promotion.ExcludePaths)
	}
	d := n.ScreenshotDesigns[0]
	if d.ID != "x" || d.Version != 1 || d.Template != "pure" || d.Format != "png" || d.Quality != 0.92 || d.Source != "/sub/wp-content/uploads/x.png?v=1" {
		t.Fatalf("design doc: %#v", d)
	}
	// Cleaning never hides a structural error: the normalized value still
	// validates because the remaining fields are fine.
	if errs := Validate(n, testHome); len(errs) > 0 {
		t.Fatalf("normalized value invalid: %v", errs)
	}
}

func TestValidateAcceptsFullValidState(t *testing.T) {
	s := Normalize(validSections(), testHome)
	if errs := Validate(s, testHome); len(errs) > 0 {
		t.Fatalf("valid state rejected: %v", errs)
	}
	for _, e := range Warnings(s) {
		if e.EN == "" || e.TR == "" {
			t.Fatalf("warning without messages: %#v", e)
		}
	}
}

func TestValidateRejectsBadValues(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*Sections)
		field  string
		code   string
	}{
		{"color", func(s *Sections) { s.Design.Colors.Text = "red" }, "design.colors.text", "color"},
		{"short hex", func(s *Sections) { s.Design.Colors.Accent = "#fff" }, "design.colors.accent", "color"},
		{"css injection", func(s *Sections) { s.Design.Colors.Button = "#fff;}body{display:none" }, "design.colors.button", "color"},
		{"enum", func(s *Sections) { s.Design.Template = "carousel" }, "design.template", "enum"},
		{"radius", func(s *Sections) { s.Design.Radius = 33 }, "design.radius", "range"},
		{"negative radius", func(s *Sections) { s.Design.Radius = -1 }, "design.radius", "range"},
		{"too many benefits", func(s *Sections) { s.Design.Benefits = []string{"a", "b", "c", "d", "e"} }, "design.benefits", "count"},
		{"long benefit", func(s *Sections) { s.Design.Benefits = []string{strings.Repeat("ğ", 81)} }, "design.benefits[0]", "length"},
		{"long button", func(s *Sections) { s.Design.ButtonLabel = strings.Repeat("ş", 41) }, "design.button_label", "length"},
		{"low contrast text", func(s *Sections) { s.Design.Colors.Text = "#eeeeee" }, "design.colors.text", "contrast"},
		{"low contrast button", func(s *Sections) { s.Design.Colors.ButtonText = "#184dab" }, "design.colors.button_text", "contrast"},
		{"landing template", func(s *Sections) { s.Landing.Template = "magazine" }, "landing.template", "enum"},
		{"landing path", func(s *Sections) { s.Landing.Path = "/other/" }, "landing.path", "url"},
		{"landing traversal", func(s *Sections) { s.Landing.Path = "/sub/../etc/" }, "landing.path", "url"},
		{"landing headline", func(s *Sections) { s.Landing.Headline = strings.Repeat("x", 121) }, "landing.headline", "length"},
		{"faq count", func(s *Sections) {
			s.Landing.FAQ = make([]FAQEntry, 9)
			for i := range s.Landing.FAQ {
				s.Landing.FAQ[i] = FAQEntry{Q: "q", A: "a"}
			}
		}, "landing.faq", "count"},
		{"faq empty answer", func(s *Sections) { s.Landing.FAQ = []FAQEntry{{Q: "q"}} }, "landing.faq[0].a", "length"},
		{"support url", func(s *Sections) { s.Landing.SupportURL = "javascript:alert(1)" }, "landing.support_url", "url"},
		{"support url protocol-relative", func(s *Sections) { s.Landing.SupportURL = "//evil.test/x" }, "landing.support_url", "url"},
		{"support url query injection", func(s *Sections) { s.Landing.SupportURL = "mailto:a@b.test?bcc=x@y.test" }, "landing.support_url", "url"},
		{"landing full description", func(s *Sections) { s.Landing.FullDescription = strings.Repeat("x", MaxLandingFullRunes+1) }, "landing.full_description", "length"},
		{"qr level", func(s *Sections) { s.QR.Level = "X" }, "qr.level", "enum"},
		{"qr inverted", func(s *Sections) { s.QR.FG, s.QR.BG = "#ffffff", "#000000" }, "qr.fg", "order"},
		{"qr low contrast", func(s *Sections) { s.QR.FG, s.QR.BG = "#777777", "#ffffff" }, "qr.fg", "contrast"},
		{"qr size", func(s *Sections) { s.QR.Size = 1000 }, "qr.size", "enum"},
		{"qr margin", func(s *Sections) { s.QR.Margin = 3 }, "qr.margin", "range"},
		{"qr logo needs H", func(s *Sections) { s.QR.Logo = true }, "qr.level", "enum"},
		{"qr generated svg", func(s *Sections) {
			s.QR.Generated = Generated{URL: "https://example.test/sub/", SVG: `<svg><script>x</script></svg>`, Size: 256, Level: "M"}
		}, "qr.generated.svg", "svg"},
		{"promotion placement", func(s *Sections) { s.Promotion.Placement = "corner" }, "promotion.placement", "enum"},
		{"promotion delay", func(s *Sections) { s.Promotion.DelayS = 601 }, "promotion.delay_s", "range"},
		{"promotion views", func(s *Sections) { s.Promotion.MinPageviews = 51 }, "promotion.min_pageviews", "range"},
		{"promotion paths count", func(s *Sections) {
			s.Promotion.ExcludePaths = make([]string, 17)
			for i := range s.Promotion.ExcludePaths {
				s.Promotion.ExcludePaths[i] = "/sub/p/" + string(rune('a'+i)) + "/"
			}
		}, "promotion.exclude_paths", "count"},
		{"promotion path", func(s *Sections) { s.Promotion.IncludePaths = []string{"news"} }, "promotion.include_paths[0]", "url"},
		{"promotion path runes", func(s *Sections) { s.Promotion.IncludePaths = []string{"/sub/" + strings.Repeat("a", 124)} }, "promotion.include_paths[0]", "url"},
		{"design template", func(s *Sections) { s.ScreenshotDesigns[0].Template = "collage" }, "screenshot_designs[0].template", "enum"},
		{"design size", func(s *Sections) { s.ScreenshotDesigns[0].Output = Size{W: 100, H: 400} }, "screenshot_designs[0].output", "size"},
		{"design ratio", func(s *Sections) { s.ScreenshotDesigns[0].Output = Size{W: 3840, H: 320} }, "screenshot_designs[0].output", "ratio"},
		{"design format", func(s *Sections) { s.ScreenshotDesigns[0].Format = "webp" }, "screenshot_designs[0].format", "format"},
		{"design quality", func(s *Sections) { s.ScreenshotDesigns[0].Quality = 0.3 }, "screenshot_designs[0].quality", "quality"},
		{"design quality high", func(s *Sections) { s.ScreenshotDesigns[0].Quality = 1.1 }, "screenshot_designs[0].quality", "quality"},
		{"design text count", func(s *Sections) {
			s.ScreenshotDesigns[0].Text = []TextBlock{{Text: "a"}, {Text: "b"}, {Text: "c"}}
		}, "screenshot_designs[0].text", "count"},
		{"design text length", func(s *Sections) { s.ScreenshotDesigns[0].Text = []TextBlock{{Text: strings.Repeat("x", 141)}} }, "screenshot_designs[0].text[0]", "length"},
		{"design source", func(s *Sections) { s.ScreenshotDesigns[0].Source = "https://evil.test/x.png" }, "screenshot_designs[0].source", "upload"},
		{"design version", func(s *Sections) { s.ScreenshotDesigns[0].Version = 0 }, "screenshot_designs[0].version", "range"},
		{"design id", func(s *Sections) { s.ScreenshotDesigns[0].ID = "" }, "screenshot_designs[0].id", "length"},
		{"design background", func(s *Sections) { s.ScreenshotDesigns[0].Background = "black" }, "screenshot_designs[0].background", "color"},
		{"design count", func(s *Sections) { s.ScreenshotDesigns = make([]ScreenshotDesign, 9) }, "screenshot_designs", "count"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := Normalize(validSections(), testHome)
			tc.mutate(&s)
			// Normalize would repair a few deliberate mutations (version 0), so do
			// not normalize a second time.
			errs := Validate(s, testHome)
			got := fields(errs)
			if got[tc.field] != tc.code {
				t.Fatalf("%s: got %v, want %s=%s", tc.name, errs, tc.field, tc.code)
			}
			for _, e := range errs {
				if e.EN == "" || e.TR == "" || e.Field == "" || e.Code == "" {
					t.Fatalf("incomplete field error: %#v", e)
				}
			}
		})
	}
}

func TestValidateModuleOffSkipsModuleFields(t *testing.T) {
	// A disabled module cannot break a publish, and the subdirectory default
	// landing path "/" must not be "repaired" by enabling it.
	s := validSections()
	s.Landing.Enabled, s.QR.Enabled = false, false
	s.Landing.Path = "not-a-path"
	s.QR.Level = "Z"
	if errs := Validate(s, testHome); len(errs) > 0 {
		t.Fatalf("disabled module fields were validated: %v", errs)
	}
	s.Landing.Enabled = true
	if got := fields(Validate(s, testHome)); got["landing.path"] != "url" {
		t.Fatalf("enabled invalid landing path accepted: %v", got)
	}
}

func TestValidateTextVectors(t *testing.T) {
	s := Normalize(validSections(), testHome)
	// XSS payloads are stored as text and rendered with textContent/createElement,
	// so the validator accepts them; it must never report a length error.
	s.Design.ButtonLabel = `<script>alert(1)</script>`
	s.Landing.Headline = `<img src=x onerror=alert(1)>`
	if got := fields(Validate(s, testHome)); got["design.button_label"] != "" || got["landing.headline"] != "" {
		t.Fatalf("text payload rejected: %v", got)
	}
	// Control and bidi-override characters are cleaned, never stored.
	cleaned := Normalize(Sections{Landing: Landing{Headline: "a\x00b\u202ec"}}, testHome)
	if cleaned.Landing.Headline != "abc" {
		t.Fatalf("control characters survived: %q", cleaned.Landing.Headline)
	}
	// Turkish rune limits count runes, not bytes.
	turkish := strings.Repeat("ğ", MaxBenefitRunes)
	benefit := Normalize(Sections{Design: Design{Benefits: []string{turkish}}}, testHome).Design.Benefits[0]
	if len(benefit) <= MaxBenefitRunes || !text(benefit, MaxBenefitRunes) {
		t.Fatalf("Turkish rune limit miscounted: %d bytes", len(benefit))
	}
}

func TestScreenshotDesignStaysInsideItsBudget(t *testing.T) {
	// The field limits alone keep a maximal design far below the 8 KiB per-design
	// budget; the marshal check in Validate is the generic backstop for future
	// fields. Prove the current maximum and that it validates.
	d := ScreenshotDesign{
		ID: strings.Repeat("i", 64), Version: 1, Template: "fullbleed",
		Output: Size{W: 3840, H: 3840}, Format: "jpeg", Quality: 0.5, Background: "#000000",
		Text:   []TextBlock{{Text: strings.Repeat("ğ", 140)}, {Text: strings.Repeat("ş", 140)}},
		Source: "/sub/wp-content/uploads/" + strings.Repeat("x", 400) + ".png",
	}
	raw, err := json.Marshal(d)
	if err != nil || len(raw) >= MaxDesignBytes {
		t.Fatalf("maximal design is %d B (%v), budget is %d B", len(raw), err, MaxDesignBytes)
	}
	s := DefaultSections()
	s.ScreenshotDesigns = []ScreenshotDesign{d}
	if errs := Validate(s, testHome); len(errs) > 0 {
		t.Fatalf("maximal design rejected: %v", errs)
	}
}

func TestEncodeEnforcesWholeOptionBudget(t *testing.T) {
	// A realistic maximal valid state must fit inside the 64 KiB budget.
	s := Defaults()
	s.Draft = validSections()
	s.Draft.ScreenshotDesigns = nil
	for i := 0; i < MaxScreenshotDesigns; i++ {
		s.Draft.ScreenshotDesigns = append(s.Draft.ScreenshotDesigns, ScreenshotDesign{
			ID: strings.Repeat("x", 64), Version: 1, Template: "fullbleed",
			Output: Size{W: 3840, H: 3840}, Format: "jpeg", Quality: 0.5, Background: "#000000",
			Text:   []TextBlock{{Text: strings.Repeat("ğ", 140)}, {Text: strings.Repeat("ş", 140)}},
			Source: "/sub/wp-content/uploads/" + strings.Repeat("c", 400) + ".png",
		})
	}
	s.Draft.Landing.FAQ = make([]FAQEntry, MaxFAQ)
	for i := range s.Draft.Landing.FAQ {
		s.Draft.Landing.FAQ[i] = FAQEntry{Q: strings.Repeat("s", 120), A: strings.Repeat("c", 500)}
	}
	s.Draft.Promotion.IncludePaths = make([]string, MaxPaths)
	s.Draft.Promotion.ExcludePaths = make([]string, MaxPaths)
	for i := range s.Draft.Promotion.IncludePaths {
		s.Draft.Promotion.IncludePaths[i] = "/sub/" + strings.Repeat("i", 120)
		s.Draft.Promotion.ExcludePaths[i] = "/sub/" + strings.Repeat("e", 120)
	}
	s.Live = &Sections{}
	raw, err := Encode(s)
	if err != nil {
		t.Fatalf("maximal valid state does not fit: %v", err)
	}
	if len(raw) > MaxBytes {
		t.Fatalf("encoded size %d > %d", len(raw), MaxBytes)
	}
	// The cap is enforced on the stored bytes, including a padded timestamp.
	s.Updated = strings.Repeat("u", MaxBytes)
	if _, err := Encode(s); err != ErrTooLarge {
		t.Fatalf("oversized option encode = %v", err)
	}
}

func TestPublishCopiesDraftAndIsDeep(t *testing.T) {
	st := Defaults()
	st.Draft = validSections()
	st.Updated = "2026-01-01T00:00:00Z"
	now := time.Date(2026, 12, 3, 13, 0, 0, 0, time.UTC)
	pub := Publish(st, now)
	if pub.Live == nil {
		t.Fatal("publish did not write live")
	}
	if pub.LiveUpdated != "2026-12-03T13:00:00Z" || pub.Updated != st.Updated {
		t.Fatalf("timestamps: %#v", pub)
	}
	publishedDraft := deepCopy(st.Draft)
	if !studioEqual(*pub.Live, publishedDraft) {
		t.Fatal("published copy differs from the published draft")
	}
	// Mutating the draft afterwards must not touch the published copy.
	pub.Draft.Design.Benefits[0] = "changed"
	pub.Draft.ScreenshotDesigns[0].Text[0].Text = "changed"
	pub.Draft.Promotion.ExcludePaths[0] = "/changed/"
	if (*pub.Live).Design.Benefits[0] == "changed" || (*pub.Live).ScreenshotDesigns[0].Text[0].Text == "changed" || (*pub.Live).Promotion.ExcludePaths[0] == "/changed/" {
		t.Fatal("live aliases draft slices")
	}
	if !studioEqual(*pub.Live, publishedDraft) {
		t.Fatal("published copy changed with the draft")
	}
}

func studioEqual(a, b Sections) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

func TestChangedIgnoresNilAndEmptyLists(t *testing.T) {
	if Changed(Sections{}, Sections{ScreenshotDesigns: []ScreenshotDesign{}}) {
		t.Fatal("nil and empty lists must compare equal")
	}
	a, b := DefaultSections(), DefaultSections()
	b.Design.Enabled = true
	if !Changed(a, b) {
		t.Fatal("enabled toggle not detected")
	}
}

func TestContrast(t *testing.T) {
	if ratio, ok := ContrastRatio("#000000", "#ffffff"); !ok || ratio < 20.9 {
		t.Fatalf("black/white = %v %v", ratio, ok)
	}
	if ratio, _ := ContrastRatio("#ffffff", "#ffffff"); ratio != 1 {
		t.Fatalf("white/white = %v", ratio)
	}
	if _, ok := ContrastRatio("javascript:", "#ffffff"); ok {
		t.Fatal("invalid colour accepted")
	}
	if l, ok := Luminance("#777777"); !ok || l < 0.18 || l > 0.19 {
		t.Fatalf("grey luminance = %v %v", l, ok)
	}
	// 3:1 is a warning, not an error: the accent may be decorative.
	s := Normalize(validSections(), testHome)
	s.Design.Colors.Accent = "#767676" // ~4.54 on white
	if len(Warnings(s)) != 0 {
		t.Fatalf("4.5:1 accent warned: %v", Warnings(s))
	}
	s.Design.Colors.Accent = "#aaaaaa"
	if len(Warnings(s)) != 1 || Warnings(s)[0].Field != "design.colors.accent" {
		t.Fatalf("low accent not warned: %v", Warnings(s))
	}
	s.Design.Enabled = false
	if len(Warnings(s)) != 0 {
		t.Fatal("disabled design warned")
	}
}

func TestAutoTemplateResolution(t *testing.T) {
	d := DefaultDesign()
	d.Template = AutoTemplate
	if got := ResolveTemplate(d, 390); got != "sheet" {
		t.Fatalf("narrow default = %q", got)
	}
	if got := ResolveTemplate(d, 1280); got != "dialog" {
		t.Fatalf("wide default = %q", got)
	}
	if got := ResolveTemplate(d, AutoBreakpoint-1); got != "sheet" {
		t.Fatalf("below breakpoint = %q", got)
	}
	if got := ResolveTemplate(d, AutoBreakpoint); got != "dialog" {
		t.Fatalf("at breakpoint = %q", got)
	}
	d.MobileTemplate, d.DesktopTemplate = "banner", "appstore"
	if got := ResolveTemplate(d, 400); got != "banner" {
		t.Fatalf("narrow preference = %q", got)
	}
	if got := ResolveTemplate(d, 1200); got != "appstore" {
		t.Fatalf("wide preference = %q", got)
	}
	// Unset or unknown preferences never leak an unknown template.
	d.MobileTemplate, d.DesktopTemplate = "", "carousel"
	if got := ResolveTemplate(d, 400); got != "sheet" {
		t.Fatalf("narrow fallback = %q", got)
	}
	if got := ResolveTemplate(d, 1200); got != "dialog" {
		t.Fatalf("wide fallback = %q", got)
	}
	// Auto is a design.template choice, never a concrete template.
	if Allowed(AutoTemplate, DesignTemplates) || !Allowed(AutoTemplate, DesignTemplateChoices) {
		t.Fatal("auto must only be allowed for design.template")
	}
	for _, template := range DesignTemplates {
		if IsModal(template) != (template == "minimal" || template == "appstore" || template == "dialog") {
			t.Fatalf("IsModal(%q) is wrong", template)
		}
	}
}

func TestNormalizeKeepsModalCloseControl(t *testing.T) {
	s := DefaultSections()
	s.Design.Enabled = true
	s.Design.ShowClose = false
	s.Design.Template = "minimal"
	if got := Normalize(s, testHome).Design; !got.ShowClose {
		t.Fatal("a modal template lost its close control")
	}
	// A banner may hide it: it is a non-modal region with an obvious dismiss.
	s.Design.Template = "banner"
	if got := Normalize(s, testHome).Design; got.ShowClose {
		t.Fatal("a banner's close toggle was overridden")
	}
	// The same rule applies to every template an automatic choice can reach.
	s.Design.Template, s.Design.MobileTemplate, s.Design.DesktopTemplate = AutoTemplate, "sheet", "dialog"
	if got := Normalize(s, testHome).Design; !got.ShowClose {
		t.Fatal("auto could produce a modal without a close control")
	}
	s.Design.DesktopTemplate = "banner"
	if got := Normalize(s, testHome).Design; got.ShowClose {
		t.Fatal("auto with only non-modal preferences was overridden")
	}
}

func TestValidateAcceptsAutoTemplate(t *testing.T) {
	s := Normalize(validSections(), testHome)
	s.Design.Template = AutoTemplate
	s.Design.MobileTemplate = "banner"
	s.Design.DesktopTemplate = "dialog"
	if errs := Validate(s, testHome); len(errs) > 0 {
		t.Fatalf("auto design rejected: %v", errs)
	}
	s.Design.MobileTemplate = AutoTemplate
	if got := fields(Validate(s, testHome)); got["design.mobile_template"] != "enum" {
		t.Fatalf("concrete template field accepted auto: %v", got)
	}
}

func TestMessagesExposeEveryCode(t *testing.T) {
	msgs := Messages()
	for _, code := range []string{"color", "enum", "range", "contrast", "count", "length", "url", "upload"} {
		m, ok := msgs[code]
		if !ok || m.EN == "" || m.TR == "" {
			t.Fatalf("message %q = %#v", code, m)
		}
	}
	// The map is a copy: a caller cannot break the catalogue.
	msgs["color"] = Message{EN: "changed"}
	if Messages()["color"].EN != messages["color"][0] {
		t.Fatal("Messages exposes the internal map")
	}
}
