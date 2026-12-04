package qr

// Independent decoding of the generated SVG (Phase 5, spec module 4).
//
// The generator is not used to read the code back: the SVG is rasterised with
// ImageMagick and decoded by zbarimg, which is a completely different
// implementation. Every combination that ran is logged, and the raw decoder
// output has to equal the exact URL byte for byte.

import (
	"encoding/base64"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func needTool(t *testing.T, name string) {
	t.Helper()
	if _, err := exec.LookPath(name); err != nil {
		t.Skipf("independent QR decoding skipped: %s is not installed (%v)", name, err)
	}
}

// rasterise converts the SVG to a PNG of side×side pixels with ImageMagick.
func rasterise(t *testing.T, svg string, side int) string {
	t.Helper()
	dir := t.TempDir()
	source := filepath.Join(dir, "code.svg")
	target := filepath.Join(dir, "code.png")
	if err := os.WriteFile(source, []byte(svg), 0o600); err != nil {
		t.Fatalf("writing the SVG failed: %v", err)
	}
	out, err := exec.Command("magick", "-background", "white", source, "-resize", strconv.Itoa(side)+"x"+strconv.Itoa(side), target).CombinedOutput()
	if err != nil {
		t.Fatalf("magick failed: %v\n%s", err, out)
	}
	return target
}

// decode runs the independent decoder and returns its exact output.
func decode(t *testing.T, png string) string {
	t.Helper()
	out, err := exec.Command("zbarimg", "--quiet", "--raw", png).Output()
	if err != nil {
		t.Fatalf("zbarimg could not decode %s: %v", filepath.Base(png), err)
	}
	return strings.TrimRight(string(out), "\n")
}

// iconPNG builds a real icon with ImageMagick, so the logo case is not a blank
// square: the export path (an <image> data: URI inside the reserved square) is
// reproduced exactly as assets/js/admin-qr.js does it.
func iconPNG(t *testing.T) []byte {
	t.Helper()
	dir := t.TempDir()
	target := filepath.Join(dir, "icon.png")
	out, err := exec.Command("magick", "-size", "512x512", "xc:#123a6b", "-fill", "white",
		"-gravity", "center", "-pointsize", "320", "-annotate", "0", "A", target).CombinedOutput()
	if err != nil {
		t.Fatalf("magick could not build the test icon: %v\n%s", err, out)
	}
	raw, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("reading the test icon failed: %v", err)
	}
	return raw
}

// withIcon mirrors the admin export: the icon is inserted into the reserved
// square as a data: URI, never as a remote reference.
func withIcon(t *testing.T, svg string, icon []byte) string {
	t.Helper()
	x, y, side, ok := LogoBox(svg)
	if !ok {
		t.Fatal("no reserved square to draw the icon into")
	}
	inset := side * 6 / 100
	size := side - 2*inset
	href := "data:image/png;base64," + base64.StdEncoding.EncodeToString(icon)
	image := `<image x="` + strconv.Itoa(x+inset) + `" y="` + strconv.Itoa(y+inset) + `" width="` + strconv.Itoa(size) +
		`" height="` + strconv.Itoa(size) + `" preserveAspectRatio="xMidYMid meet" href="` + href + `"/>`
	return strings.Replace(svg, "</svg>", image+"</svg>", 1)
}

func decodeAndCompare(t *testing.T, label, svg, want string, side int) {
	t.Helper()
	png := rasterise(t, svg, side)
	got := decode(t, png)
	if got != want {
		t.Fatalf("%s (%d px): decoder returned %q, want %q", label, side, got, want)
	}
	t.Logf("decoded %-46s %4d px → %s", label, side, got)
}

func TestDecodeMatrixLevelsAndSizes(t *testing.T) {
	needTool(t, "zbarimg")
	needTool(t, "magick")
	const url = "https://example.test/app/"
	for _, level := range []Level{L, M, Q, H} {
		o := defaultFor(url)
		svg := mustRender(t, url, level, o)
		for _, side := range []int{200, 512, 1024} {
			decodeAndCompare(t, "level "+LevelName(level)+" black/white", svg, url, side)
		}
	}
}

func TestDecodeMatrixColours(t *testing.T) {
	needTool(t, "zbarimg")
	needTool(t, "magick")
	const url = "https://example.test/app/"
	combos := []struct{ label, fg, bg string }{
		{"black on white", "#000000", "#ffffff"},
		{"dark blue on white", "#123a6b", "#ffffff"},
		{"dark green on light yellow", "#14532d", "#fdf6d8"},
	}
	for _, combo := range combos {
		o := defaultFor(url)
		o.FG, o.BG = combo.fg, combo.bg
		svg := mustRender(t, url, M, o)
		for _, side := range []int{200, 512, 1024} {
			decodeAndCompare(t, combo.label, svg, url, side)
		}
	}
	// The same coloured code at every level, one size (the matrix above already
	// covers each level in black on white).
	for _, level := range []Level{L, Q, H} {
		o := defaultFor(url)
		o.FG, o.BG = "#123a6b", "#ffffff"
		svg := mustRender(t, url, level, o)
		decodeAndCompare(t, "dark blue on white level "+LevelName(level), svg, url, 512)
	}
}

func TestDecodeWithLogoSquare(t *testing.T) {
	needTool(t, "zbarimg")
	needTool(t, "magick")
	const url = "https://example.test/app/"
	icon := iconPNG(t)
	for _, combo := range []struct{ label, fg, bg string }{
		{"black on white", "#000000", "#ffffff"},
		{"dark green on light yellow", "#14532d", "#fdf6d8"},
	} {
		o := defaultFor(url)
		o.Logo = true
		o.FG, o.BG = combo.fg, combo.bg
		svg := mustRender(t, url, H, o)
		// Reserved square only.
		decodeAndCompare(t, combo.label+" logo square", svg, url, 512)
		// With a real icon composited into the reserved square, exactly like the
		// browser export does it.
		decodeAndCompare(t, combo.label+" logo square + icon", withIcon(t, svg, icon), url, 512)
		decodeAndCompare(t, combo.label+" logo square + icon", withIcon(t, svg, icon), url, 1024)
	}
}

func TestDecodeURLShapes(t *testing.T) {
	needTool(t, "zbarimg")
	needTool(t, "magick")
	long := "https://example.test/app/?utm_source=qr&utm_medium=print&campaign=spring-2026&ref=landing-page"
	cases := []struct{ label, url string }{
		{"plain https URL", "https://example.test/app/"},
		{"long URL (" + strconv.Itoa(len(long)) + " characters)", long},
		{"subdirectory install", "https://example.test/sub/app/"},
		{"custom https domain", "https://app.example-custom.test/"},
		{"custom domain with port", "https://example.test:8443/a/b/"},
		// Documented decision (idn.go): an internationalised host is converted to
		// its ASCII (Punycode) form before encoding, so the decoder returns exactly
		// the ASCII URL a browser resolves through IDNA.
		{"IDN host (Turkish, Punycode)", "https://xn--rnek-4qa.test/uygulama/"},
	}
	for _, c := range cases {
		for _, level := range []Level{M, H} {
			o := defaultFor(c.url)
			svg := mustRender(t, c.url, level, o)
			decodeAndCompare(t, c.label+" level "+LevelName(level), svg, c.url, 512)
		}
	}
}

func TestDecodeQuietZoneVariants(t *testing.T) {
	needTool(t, "zbarimg")
	needTool(t, "magick")
	const url = "https://example.test/app/"
	for _, margin := range []int{MinMargin, 8, MaxMargin} {
		o := defaultFor(url)
		o.Margin = margin
		svg := mustRender(t, url, M, o)
		decodeAndCompare(t, "quiet zone "+strconv.Itoa(margin)+" modules", svg, url, 512)
	}
}
