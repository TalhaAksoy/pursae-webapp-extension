package studio

// Phase 5 QR section: shipped defaults, presets, the logo/level rule, the
// generated-artifact validation (grammar + matrix) and the fact that the
// artifact never counts as an unpublished draft change.

import (
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/qr"
)

const qrTestHome = "https://example.test"

func validQR() QR {
	s := Normalize(DefaultSections(), qrTestHome)
	return s.QR
}

func qrSection() QR {
	q := validQR()
	q.Enabled = true
	return q
}

func fieldCodes(errs []FieldError) map[string]string {
	out := map[string]string{}
	for _, e := range errs {
		out[e.Field] = e.Code
	}
	return out
}

func TestQRDefaults(t *testing.T) {
	q := validQR()
	if q.Enabled || q.Logo {
		t.Fatalf("QR defaults enable something: %#v", q)
	}
	if q.Level != "M" || q.Target != "home" || q.FG != "#000000" || q.BG != "#ffffff" || q.Size != 256 || q.Margin != qr.MinMargin {
		t.Fatalf("unexpected QR defaults: %#v", q)
	}
	if codes := fieldCodes(ValidateQR(q, qrTestHome)); len(codes) != 0 {
		t.Fatalf("defaults do not validate: %v", codes)
	}
	if q.Generated.SVG != "" {
		t.Fatal("the defaults carry a generated artifact")
	}
}

func TestQRPresetsPassTheContrastRule(t *testing.T) {
	if len(QRPresets) < 3 {
		t.Fatalf("%d presets, want at least 3", len(QRPresets))
	}
	for _, preset := range QRPresets {
		q := qrSection()
		q.FG, q.BG = preset.FG, preset.BG
		if codes := fieldCodes(ValidateQR(Normalize(DefaultSections().withQR(q), qrTestHome).QR, qrTestHome)); len(codes) != 0 {
			t.Fatalf("preset %q does not validate: %v", preset.ID, codes)
		}
		ratio, ok := ContrastRatio(preset.FG, preset.BG)
		if !ok || ratio < MinBodyContrast {
			t.Fatalf("preset %q has contrast %.2f", preset.ID, ratio)
		}
		fg, _ := Luminance(preset.FG)
		bg, _ := Luminance(preset.BG)
		if fg >= bg {
			t.Fatalf("preset %q has a foreground that is not darker", preset.ID)
		}
	}
}

// withQR is a helper that keeps the test readable.
func (s Sections) withQR(q QR) Sections {
	s.QR = q
	return s
}

func TestQRSizesAreTheExportPresets(t *testing.T) {
	want := []int{256, 512, 1024, 2048}
	if len(QRSizes) != len(want) {
		t.Fatalf("QRSizes = %v", QRSizes)
	}
	for i, size := range want {
		if QRSizes[i] != size {
			t.Fatalf("QRSizes = %v, want %v", QRSizes, want)
		}
	}
}

func TestNormalizeLocksLevelHForALogo(t *testing.T) {
	s := DefaultSections()
	s.QR.Enabled = true
	s.QR.Level = "M"
	s.QR.Logo = true
	got := Normalize(s, qrTestHome)
	if got.QR.Level != "H" {
		t.Fatalf("logo did not force H: %q", got.QR.Level)
	}
	// The rule is also reported by Validate for a value that bypassed Normalize.
	s.QR.Level = "M"
	if codes := fieldCodes(ValidateQR(s.QR, qrTestHome)); codes["qr.level"] != "enum" {
		t.Fatalf("a logo without H was not reported: %v", codes)
	}
}

func TestValidateQRAcceptsRealGeneratedArtifact(t *testing.T) {
	g := generatedFor(t, "https://example.test/app/", "Q")
	q := qrSection()
	q.Level = "Q"
	q.Generated = g
	if codes := fieldCodes(ValidateGenerated(g)); len(codes) != 0 {
		t.Fatalf("a real artifact does not validate: %v", codes)
	}
	if codes := fieldCodes(ValidateQR(q, qrTestHome)); len(codes) != 0 {
		t.Fatalf("a section with a real artifact does not validate: %v", codes)
	}
}

func TestValidateGeneratedRejectsTampering(t *testing.T) {
	g := generatedFor(t, "https://example.test/app/", "M")
	cases := map[string]func(x *Generated){
		"foreign markup": func(x *Generated) {
			x.SVG = `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`
		},
		"script":          func(x *Generated) { x.SVG = strings.Replace(x.SVG, "</svg>", "<script>x()</script></svg>", 1) },
		"event attribute": func(x *Generated) { x.SVG = strings.Replace(x.SVG, `role="img"`, `role="img" onload="x()"`, 1) },
		"other URL":       func(x *Generated) { x.URL = "https://example.test/other/" },
		"other level":     func(x *Generated) { x.Level = "H" },
		// A correctly formed code for a different URL is still refused, because
		// the matrix is re-encoded and compared.
		"matrix of another URL": func(x *Generated) { x.SVG = generatedFor(t, "https://elsewhere.test/", "M").SVG },
		"bad url":               func(x *Generated) { x.URL = "javascript:alert(1)" },
		"relative url":          func(x *Generated) { x.URL = "/app/" },
		"bad level":             func(x *Generated) { x.Level = "Z" },
		"bad margin":            func(x *Generated) { x.Margin = 2 },
		"bad size":              func(x *Generated) { x.Size = 300 },
		"bad home":              func(x *Generated) { x.Home = "not a url" },
		"oversized":             func(x *Generated) { x.SVG = x.SVG + strings.Repeat(" ", MaxQRSVGBytes) },
	}
	for name, mutate := range cases {
		changed := g
		mutate(&changed)
		if codes := fieldCodes(ValidateGenerated(changed)); len(codes) == 0 {
			t.Fatalf("%s was accepted", name)
		}
	}
}

func TestGeneratedIsNotADraftChange(t *testing.T) {
	s := DefaultSections()
	s.QR = qrSection()
	s.QR.Generated = generatedFor(t, "https://example.test/", "M")
	live := deepCopy(s)
	live.QR.Generated = Generated{}
	if Changed(s, live) {
		t.Fatal("a generated artifact makes the draft look edited")
	}
	// A real input change is still detected.
	edited := s
	edited.QR.Level = "Q"
	if !Changed(edited, live) {
		t.Fatal("a changed level is not detected")
	}
}

func generatedFor(t *testing.T, url, level string) Generated {
	t.Helper()
	parsed, err := qr.ParseLevel(level)
	if err != nil {
		t.Fatalf("ParseLevel(%q): %v", level, err)
	}
	svg, err := qr.Render(url, parsed, qr.Options{FG: "#000000", BG: "#ffffff", Margin: qr.MinMargin, Label: url})
	if err != nil {
		t.Fatalf("Render: %v", err)
	}
	return Generated{URL: url, SVG: svg, Size: 256, Level: qr.LevelName(parsed), Margin: qr.MinMargin, Home: "https://example.test"}
}
