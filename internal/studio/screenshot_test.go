package studio

// Phase 3 screenshot-designer schema: validation of the versioned design list,
// the local-file marker, XSS-as-text, clamping and backward compatibility with
// the Phase 1 document shape.

import (
	"encoding/json"
	"strings"
	"testing"
)

func validScreenshotDesign() ScreenshotDesign {
	return NormalizeScreenshotDesigns([]ScreenshotDesign{{
		ID: "home", Version: 1, Template: "feature", Output: Size{W: 1080, H: 1920},
		Format: "png", Quality: 0.92, Background: "#184dab", Gradient: "#23c2a1",
		Radius: 32, Shadow: 2, Frame: true, Fit: "fill", Scale: 130,
		OffsetX: 12, OffsetY: -8, FontSize: 92, Weight: 700, Align: "center",
		TextColor: "#ffffff", TextPos: "bottom", Padding: 72,
		Text:   []TextBlock{{Text: "Türkçe Ğüşiöç İı"}, {Text: "Supporting line"}},
		Source: "/sub/wp-content/uploads/home.png",
	}}, testHome)[0]
}

func screenshotCodes(errs []FieldError) map[string]string {
	out := map[string]string{}
	for _, e := range errs {
		if _, seen := out[e.Field]; !seen {
			out[e.Field] = e.Code
		}
	}
	return out
}

func TestDefaultScreenshotDesignIsValid(t *testing.T) {
	d := DefaultScreenshotDesign()
	d.ID = "default"
	normalized := NormalizeScreenshotDesigns([]ScreenshotDesign{d}, testHome)[0]
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{normalized}, testHome); len(errs) > 0 {
		t.Fatalf("default design rejected: %v", errs)
	}
	if normalized.Template != "pure" || normalized.Output.W != 720 || normalized.Fit != "fill" {
		t.Fatalf("default design = %#v", normalized)
	}
}

func TestScreenshotDesignValidation(t *testing.T) {
	base := validScreenshotDesign()
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{base}, testHome); len(errs) > 0 {
		t.Fatalf("valid design rejected: %v", errs)
	}
	cases := []struct {
		name   string
		mutate func(*ScreenshotDesign)
		field  string
		code   string
	}{
		{"bad template", func(d *ScreenshotDesign) { d.Template = "collage" }, "screenshot_designs[0].template", "enum"},
		{"dimension too small", func(d *ScreenshotDesign) { d.Output = Size{W: 319, H: 1280} }, "screenshot_designs[0].output", "size"},
		{"dimension too large", func(d *ScreenshotDesign) { d.Output = Size{W: 1080, H: 3841} }, "screenshot_designs[0].output", "size"},
		{"ratio above 2.3", func(d *ScreenshotDesign) { d.Output = Size{W: 1080, H: 2600} }, "screenshot_designs[0].output", "ratio"},
		{"bad format", func(d *ScreenshotDesign) { d.Format = "webp" }, "screenshot_designs[0].format", "format"},
		{"bad quality", func(d *ScreenshotDesign) { d.Quality = 0.4 }, "screenshot_designs[0].quality", "quality"},
		{"bad background", func(d *ScreenshotDesign) { d.Background = "blue" }, "screenshot_designs[0].background", "color"},
		{"bad gradient", func(d *ScreenshotDesign) { d.Gradient = "#12" }, "screenshot_designs[0].gradient", "color"},
		{"bad fit", func(d *ScreenshotDesign) { d.Fit = "stretch" }, "screenshot_designs[0].fit", "enum"},
		{"bad align", func(d *ScreenshotDesign) { d.Align = "justify" }, "screenshot_designs[0].align", "enum"},
		{"bad text position", func(d *ScreenshotDesign) { d.TextPos = "middle" }, "screenshot_designs[0].text_pos", "enum"},
		{"bad text colour", func(d *ScreenshotDesign) { d.TextColor = "white" }, "screenshot_designs[0].text_color", "color"},
		{"radius", func(d *ScreenshotDesign) { d.Radius = 65 }, "screenshot_designs[0].radius", "range"},
		{"negative radius", func(d *ScreenshotDesign) { d.Radius = -1 }, "screenshot_designs[0].radius", "range"},
		{"shadow", func(d *ScreenshotDesign) { d.Shadow = 4 }, "screenshot_designs[0].shadow", "range"},
		{"scale", func(d *ScreenshotDesign) { d.Scale = 5 }, "screenshot_designs[0].scale", "range"},
		{"offset", func(d *ScreenshotDesign) { d.OffsetY = 5000 }, "screenshot_designs[0].offset", "range"},
		{"font size", func(d *ScreenshotDesign) { d.FontSize = 8 }, "screenshot_designs[0].font_size", "range"},
		{"weight", func(d *ScreenshotDesign) { d.Weight = 500 }, "screenshot_designs[0].weight", "enum"},
		{"padding", func(d *ScreenshotDesign) { d.Padding = 241 }, "screenshot_designs[0].padding", "range"},
		{"three text blocks", func(d *ScreenshotDesign) {
			d.Text = []TextBlock{{Text: "a"}, {Text: "b"}, {Text: "c"}}
		}, "screenshot_designs[0].text", "count"},
		{"text runes", func(d *ScreenshotDesign) { d.Text = []TextBlock{{Text: strings.Repeat("ş", 141)}} }, "screenshot_designs[0].text[0]", "length"},
		{"external source", func(d *ScreenshotDesign) { d.Source = "https://evil.test/x.png" }, "screenshot_designs[0].source", "upload"},
		{"data source", func(d *ScreenshotDesign) { d.Source = "data:image/png;base64,AAAA" }, "screenshot_designs[0].source", "upload"},
		{"protocol relative source", func(d *ScreenshotDesign) { d.Source = "//evil.test/x.png" }, "screenshot_designs[0].source", "upload"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := base
			tc.mutate(&d)
			got := screenshotCodes(ValidateScreenshotDesigns([]ScreenshotDesign{d}, testHome))
			if got[tc.field] != tc.code {
				t.Fatalf("got %v, want %s=%s", got, tc.field, tc.code)
			}
		})
	}

	// Nine designs are one too many, and the list error is list-scoped.
	many := make([]ScreenshotDesign, 9)
	for i := range many {
		many[i] = base
	}
	if got := screenshotCodes(ValidateScreenshotDesigns(many, testHome)); got["screenshot_designs"] != "count" {
		t.Fatalf("nine designs accepted: %v", got)
	}

	// XSS payloads are stored as text (the preview draws them with fillText and
	// the admin page renders the saved list with textContent/esc).
	xss := base
	xss.Text = []TextBlock{{Text: `<script>alert(1)</script>`}, {Text: `<img src=x onerror=alert(1)>`}}
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{xss}, testHome); len(errs) > 0 {
		t.Fatalf("text payload rejected: %v", errs)
	}

	// The local marker is allowed and carries no data.
	local := base
	local.Source = LocalScreenshotFile
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{local}, testHome); len(errs) > 0 {
		t.Fatalf("local marker rejected: %v", errs)
	}

	// A Phase 1 document (no Phase 3 fields) still validates unchanged.
	phase1 := ScreenshotDesign{
		ID: "legacy", Version: 1, Template: "device", Output: Size{W: 1280, H: 720},
		Format: "jpeg", Quality: 0.8, Background: "#101010",
		Text: []TextBlock{{Text: "Legacy"}}, Source: "/sub/wp-content/uploads/legacy.png",
	}
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{phase1}, testHome); len(errs) > 0 {
		t.Fatalf("phase 1 document rejected: %v", errs)
	}
}

func TestScreenshotDesignBudget(t *testing.T) {
	d := validScreenshotDesign()
	d.ID = strings.Repeat("i", 64)
	d.Template = "fullbleed"
	d.Text = []TextBlock{{Text: strings.Repeat("ğ", MaxDesignTextRunes)}, {Text: strings.Repeat("ş", MaxDesignTextRunes)}}
	d.Source = "/sub/wp-content/uploads/" + strings.Repeat("x", 400) + ".png"
	raw, err := json.Marshal(d)
	if err != nil || len(raw) >= MaxDesignBytes {
		t.Fatalf("maximal design is %d B (%v), budget is %d B", len(raw), err, MaxDesignBytes)
	}
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{d}, testHome); len(errs) > 0 {
		t.Fatalf("maximal design rejected: %v", errs)
	}
	// A design that cannot fit in 8 KiB is refused with the design-scoped code.
	huge := validScreenshotDesign()
	huge.Source = "/sub/wp-content/uploads/" + strings.Repeat("x", MaxDesignBytes) + ".png"
	got := screenshotCodes(ValidateScreenshotDesigns([]ScreenshotDesign{huge}, testHome))
	if got["screenshot_designs[0]"] != "json" {
		t.Fatalf("oversized design not reported: %v", got)
	}
}

func TestNormalizeScreenshotDesignClampsVisualNumbers(t *testing.T) {
	in := ScreenshotDesign{
		ID: "x", Template: "", Format: "", Quality: 0, Background: "", Gradient: " #00FF00 ",
		Output: Size{W: 720, H: 1280},
		Radius: 999, Shadow: -3, Fit: "", Scale: 0, OffsetX: -9000, OffsetY: 9000,
		FontSize: 1, Weight: 500, Align: "", TextColor: "", TextPos: "",
		Padding: 900, Text: []TextBlock{{Text: "  a\x00b  "}, {Text: ""}},
		Source: " " + LocalScreenshotFile + " ",
	}
	d := NormalizeScreenshotDesigns([]ScreenshotDesign{in}, testHome)[0]
	if d.Template != "pure" || d.Format != "png" || d.Version != 1 || d.Quality != 0.92 {
		t.Fatalf("defaults: %#v", d)
	}
	if d.Background != "#184dab" || d.Gradient != "#00FF00" || d.TextColor != "#ffffff" {
		t.Fatalf("colours: %#v", d)
	}
	if d.Fit != "fill" || d.Align != "center" || d.TextPos != "bottom" {
		t.Fatalf("enums: %#v", d)
	}
	if d.Radius != MaxDesignRadius || d.Shadow != 0 || d.Scale != 100 || d.FontSize != MinDesignFontSize || d.Padding != MaxDesignPadding {
		t.Fatalf("clamps: %#v", d)
	}
	if d.OffsetX != -MaxDesignOffset || d.OffsetY != MaxDesignOffset {
		t.Fatalf("offsets: %#v", d)
	}
	if d.Weight != 600 {
		t.Fatalf("weight repaired to %d", d.Weight)
	}
	if len(d.Text) != 1 || d.Text[0].Text != "ab" {
		t.Fatalf("text cleaning: %#v", d.Text)
	}
	if d.Source != LocalScreenshotFile {
		t.Fatalf("local marker changed: %q", d.Source)
	}
	// The normalized value is valid: clamping never hides a leftover error.
	if errs := ValidateScreenshotDesigns([]ScreenshotDesign{d}, testHome); len(errs) > 0 {
		t.Fatalf("normalized design invalid: %v", errs)
	}
}
