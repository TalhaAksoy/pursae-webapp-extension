package studio

// Phase 6 promotion validation and normalization. The promotion is the only
// Studio module that decides *when* something public is shown, so its numbers,
// enumerations, path lists and copy are pinned here; the browser rule engine has
// its own Node tests (tests/promotion.test.mjs).

import (
	"strings"
	"testing"
)

func validPromotion() Promotion {
	p := DefaultSections().Promotion
	p.Enabled = true
	p.Message = ""
	p.Placement = "bottom"
	p.OpensTemplate = "minimal"
	p.Devices = "all"
	p.OnlyNative = true
	p.IncludePaths = []string{"/sub/news"}
	p.ExcludePaths = []string{"/sub/account"}
	return p
}

func TestValidatePromotionAcceptsDefaultsAndEveryPlacement(t *testing.T) {
	for _, placement := range PromotionPlacements {
		p := validPromotion()
		p.Placement = placement
		if errs := ValidatePromotion(p); len(errs) > 0 {
			t.Fatalf("placement %s rejected: %v", placement, errs)
		}
	}
	for _, device := range PromotionDevices {
		p := validPromotion()
		p.Devices = device
		if errs := ValidatePromotion(p); len(errs) > 0 {
			t.Fatalf("device %s rejected: %v", device, errs)
		}
	}
	// A disabled promotion is not validated: leftover values must not block a
	// save or a publish of another module.
	p := validPromotion()
	p.Enabled = false
	p.Placement = "corner"
	p.DelayS = -5
	if errs := ValidatePromotion(p); len(errs) > 0 {
		t.Fatalf("disabled promotion was validated: %v", errs)
	}
}

func TestValidatePromotionRangesEnumsAndPaths(t *testing.T) {
	cases := []struct {
		name  string
		apply func(*Promotion)
		field string
		code  string
	}{
		{"placement", func(p *Promotion) { p.Placement = "corner" }, "promotion.placement", "enum"},
		{"opens template", func(p *Promotion) { p.OpensTemplate = AutoTemplate }, "promotion.opens_template", "enum"},
		{"opens unknown", func(p *Promotion) { p.OpensTemplate = "fancy" }, "promotion.opens_template", "enum"},
		{"devices", func(p *Promotion) { p.Devices = "tablet" }, "promotion.devices", "enum"},
		{"dismiss action", func(p *Promotion) { p.DismissAction = "forever" }, "promotion.dismiss_action", "enum"},
		{"delay negative", func(p *Promotion) { p.DelayS = -1 }, "promotion.delay_s", "range"},
		{"delay too large", func(p *Promotion) { p.DelayS = 601 }, "promotion.delay_s", "range"},
		{"views", func(p *Promotion) { p.MinPageviews = 51 }, "promotion.min_pageviews", "range"},
		{"visits", func(p *Promotion) { p.MinVisits = 51 }, "promotion.min_visits", "range"},
		{"cooldown", func(p *Promotion) { p.CooldownDays = 366 }, "promotion.cooldown_days", "range"},
		{"impressions", func(p *Promotion) { p.MaxImpressions = 21 }, "promotion.max_impressions", "range"},
		{"impressions negative", func(p *Promotion) { p.MaxImpressions = -1 }, "promotion.max_impressions", "range"},
		{"message long", func(p *Promotion) { p.Message = strings.Repeat("a", MaxPromoMessageRunes+1) }, "promotion.message", "length"},
		{"message control", func(p *Promotion) { p.Message = "hello\x00world" }, "promotion.message", "length"},
		{"message bidi", func(p *Promotion) { p.Message = "right\u202etoevil" }, "promotion.message", "length"},
		{"include not internal", func(p *Promotion) { p.IncludePaths = []string{"news"} }, "promotion.include_paths[0]", "url"},
		{"exclude scheme", func(p *Promotion) { p.ExcludePaths = []string{"https://example.test/x"} }, "promotion.exclude_paths[0]", "url"},
		{"exclude long", func(p *Promotion) { p.ExcludePaths = []string{"/sub/" + strings.Repeat("a", MaxPathRunes)} }, "promotion.exclude_paths[0]", "url"},
	}
	for _, tc := range cases {
		p := validPromotion()
		tc.apply(&p)
		got := fields(ValidatePromotion(p))
		if got[tc.field] != tc.code {
			t.Errorf("%s: %s = %q, want %q (all: %v)", tc.name, tc.field, got[tc.field], tc.code, got)
		}
	}
	// At most 16 paths per list.
	p := validPromotion()
	p.IncludePaths = make([]string, MaxPaths+1)
	for i := range p.IncludePaths {
		p.IncludePaths[i] = "/sub/p/" + string(rune('a'+i))
	}
	if got := fields(ValidatePromotion(p)); got["promotion.include_paths"] != "count" {
		t.Fatalf("path count: %v", got)
	}
}

func TestNormalizePromotionCleansCopyAndPaths(t *testing.T) {
	p := validPromotion()
	p.Message = "  Install  \u0000 this\t site.  "
	p.Placement = "  top "
	p.OpensTemplate = " appstore "
	p.DismissAction = " session "
	p.Devices = " mobile "
	p.IncludePaths = []string{" /sub/a/ ", "/sub/a", "", "\x01", "//sub//b/ "}
	p.ExcludePaths = []string{" /sub/cart/ ", "/sub/cart/"}
	s := DefaultSections()
	s.Promotion = p
	n := Normalize(s, testHome).Promotion
	if n.Message != "Install   this site." {
		t.Fatalf("message = %q", n.Message)
	}
	if n.Placement != "top" || n.OpensTemplate != "appstore" || n.Devices != "mobile" || n.DismissAction != "session" {
		t.Fatalf("enums: %#v", n)
	}
	if len(n.IncludePaths) != 3 || n.IncludePaths[0] != "/sub/a/" || n.IncludePaths[1] != "/sub/a" || n.IncludePaths[2] != "//sub//b/" {
		t.Fatalf("include paths: %#v", n.IncludePaths)
	}
	if len(n.ExcludePaths) != 1 || n.ExcludePaths[0] != "/sub/cart/" {
		t.Fatalf("exclude paths: %#v", n.ExcludePaths)
	}
	// Normalize never enables a module.
	n = Normalize(DefaultSections(), testHome).Promotion
	if n.DismissAction != "cooldown" {
		t.Fatalf("missing dismiss action = %q, want the cooldown default", n.DismissAction)
	}
	if n.Enabled || n.OnlyNative != true || n.DelayS != 5 || n.MinPageviews != 1 || n.MinVisits != 1 || n.CooldownDays != 7 || n.MaxImpressions != 3 {
		t.Fatalf("unsafe or surprising promotion defaults: %#v", n)
	}
}

func TestPromotionCopyIsPlainTextAndRoundTrips(t *testing.T) {
	p := validPromotion()
	// Markup in the administrator's copy is accepted as text (the renderer only
	// uses textContent); it must survive the option round trip unchanged.
	p.Message = `Install <script>alert(1)</script> "now" & later`
	if errs := ValidatePromotion(p); len(errs) > 0 {
		t.Fatalf("plain-text copy rejected: %v", errs)
	}
	s := Defaults()
	s.Draft = DefaultSections()
	s.Draft.Promotion = p
	raw, err := Encode(s)
	if err != nil {
		t.Fatal(err)
	}
	st, err := Decode(raw)
	if err != nil {
		t.Fatal(err)
	}
	if st.Draft.Promotion.Message != p.Message {
		t.Fatalf("copy changed on round trip: %q", st.Draft.Promotion.Message)
	}
}
