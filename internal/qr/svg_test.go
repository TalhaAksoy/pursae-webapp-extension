package qr

// Tests for the SVG emitter (Phase 5, spec module 4). They pin the grammar the
// public renderer relies on: deterministic bytes, exactly one background rect
// plus at most one reserved logo rect plus one path, a quiet zone of at least
// four modules, colours only as #rrggbb, no foreign element or attribute, and a
// logo square of at most 20 % of the symbol width.

import (
	"encoding/xml"
	"errors"
	"io"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

const testURL = "https://example.test/app/"

func mustRender(t *testing.T, text string, level Level, o Options) string {
	t.Helper()
	svg, err := Render(text, level, o)
	if err != nil {
		t.Fatalf("Render(%q, %s) failed: %v", text, LevelName(level), err)
	}
	return svg
}

func defaultFor(text string) Options {
	o := DefaultOptions()
	o.Label = text
	return o
}

// element is one parsed element of the SVG, used by the allowlist walk.
type element struct {
	name  string
	attrs map[string]string
}

// parseAllowlist parses the SVG and returns every element in document order. It
// fails on anything that is not element content (text, comments, directives),
// which is exactly what the public renderer must never inline.
func parseAllowlist(t *testing.T, svg string) []element {
	t.Helper()
	decoder := xml.NewDecoder(strings.NewReader(svg))
	var stack []element
	var out []element
	for {
		token, err := decoder.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("SVG is not well-formed XML: %v\n%s", err, svg[:min(200, len(svg))])
		}
		switch value := token.(type) {
		case xml.StartElement:
			attrs := map[string]string{}
			for _, attr := range value.Attr {
				if attr.Name.Space != "" {
					t.Fatalf("namespaced attribute %q is not allowed", attr.Name.Space+":"+attr.Name.Local)
				}
				attrs[attr.Name.Local] = attr.Value
			}
			stack = append(stack, element{name: value.Name.Local, attrs: attrs})
			out = append(out, stack[len(stack)-1])
		case xml.EndElement:
			stack = stack[:len(stack)-1]
		case xml.CharData:
			if strings.TrimSpace(string(value)) != "" {
				t.Fatalf("text content %q is not allowed inside the SVG", string(value))
			}
		case xml.Comment, xml.ProcInst, xml.Directive:
			t.Fatalf("comment, processing instruction or directive is not allowed in the SVG")
		}
	}
	return out
}

func allowedAttrs(t *testing.T, elements []element) {
	t.Helper()
	allow := map[string]map[string]bool{
		"svg": {"xmlns": true, "viewBox": true, "width": true, "height": true, "shape-rendering": true, "role": true, "aria-label": true},
		"rect": {
			"width": true, "height": true, "fill": true, "x": true, "y": true, "class": true,
		},
		"path": {"fill": true, "d": true},
	}
	for _, el := range elements {
		names, known := allow[el.name]
		if !known {
			t.Fatalf("element <%s> is not in the allowlist", el.name)
		}
		for name := range el.attrs {
			if !names[name] {
				t.Fatalf("attribute %q on <%s> is not in the allowlist", name, el.name)
			}
		}
	}
}

func TestRenderStructure(t *testing.T) {
	svg := mustRender(t, testURL, M, defaultFor(testURL))
	elements := parseAllowlist(t, svg)
	allowedAttrs(t, elements)
	if elements[0].name != "svg" {
		t.Fatalf("root element is <%s>, want <svg>", elements[0].name)
	}
	root := elements[0].attrs
	if root["xmlns"] != "http://www.w3.org/2000/svg" {
		t.Fatalf("xmlns is %q", root["xmlns"])
	}
	if root["shape-rendering"] != "crispEdges" || root["role"] != "img" {
		t.Fatalf("shape-rendering/role missing: %v", root)
	}
	if root["aria-label"] != testURL {
		t.Fatalf("aria-label is %q, want the encoded URL", root["aria-label"])
	}
	code, err := Encode(testURL, M)
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	extent := code.Size + 2*MinMargin
	if root["viewBox"] != "0 0 "+strconv.Itoa(extent)+" "+strconv.Itoa(extent) {
		t.Fatalf("viewBox is %q, want 0 0 %d %d", root["viewBox"], extent, extent)
	}
	if root["width"] != strconv.Itoa(extent*ModuleScale) || root["height"] != root["width"] {
		t.Fatalf("width/height are %q/%q", root["width"], root["height"])
	}
	counts := map[string]int{}
	for _, el := range elements {
		counts[el.name]++
	}
	if counts["rect"] != 1 {
		t.Fatalf("%d <rect> elements, want exactly 1 background rect", counts["rect"])
	}
	if counts["path"] != 1 {
		t.Fatalf("%d <path> elements, want exactly 1", counts["path"])
	}
	if counts["svg"] != 1 {
		t.Fatalf("%d <svg> elements, want exactly 1", counts["svg"])
	}
	// No forbidden construction survives, not even as an attribute value.
	lower := strings.ToLower(svg)
	for _, bad := range []string{"<image", "<script", "<foreignobject", "<use", "href=", "xlink", "onload", "onclick", "javascript:", "style=", "url(", "data:"} {
		if strings.Contains(lower, bad) {
			t.Fatalf("generated SVG contains %q", bad)
		}
	}
}

func TestRenderIsDeterministic(t *testing.T) {
	o := defaultFor(testURL)
	for _, level := range []Level{L, M, Q, H} {
		first := mustRender(t, testURL, level, o)
		for i := 0; i < 10; i++ {
			if again := mustRender(t, testURL, level, o); again != first {
				t.Fatalf("level %s render %d differs", LevelName(level), i)
			}
		}
	}
	withLogo := o
	withLogo.Logo = true
	withLogo.BG = "#fdf6d8"
	withLogo.FG = "#14532d"
	first := mustRender(t, testURL, H, withLogo)
	for i := 0; i < 10; i++ {
		if again := mustRender(t, testURL, H, withLogo); again != first {
			t.Fatal("logo render is not deterministic")
		}
	}
}

var runPattern = regexp.MustCompile(`M(\d+) (\d+)h(\d+)v(\d+)h-(\d+)`)

// cells returns the set of black modules from the path data, in module units.
func cells(t *testing.T, svg string) map[[2]int]bool {
	t.Helper()
	black := map[[2]int]bool{}
	for _, m := range runPattern.FindAllStringSubmatch(svg, -1) {
		x, _ := strconv.Atoi(m[1])
		y, _ := strconv.Atoi(m[2])
		w, _ := strconv.Atoi(m[3])
		h, _ := strconv.Atoi(m[4])
		if back, _ := strconv.Atoi(m[5]); back != w {
			t.Fatalf("run return leg %d does not match width %d", back, w)
		}
		for k := 0; k < w; k++ {
			for yy := 0; yy < h; yy++ {
				black[[2]int{x + k, y + yy}] = true
			}
		}
	}
	if len(black) == 0 {
		t.Fatal("path data has no rectangles")
	}
	return black
}

func TestQuietZoneIsAtLeastFourModules(t *testing.T) {
	code, err := Encode(testURL, M)
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	for _, margin := range []int{MinMargin, 6, MaxMargin} {
		o := defaultFor(testURL)
		o.Margin = margin
		svg := mustRender(t, testURL, M, o)
		black := cells(t, svg)
		for cell := range black {
			x, y := cell[0], cell[1]
			if x < margin || y < margin || x >= margin+code.Size || y >= margin+code.Size {
				t.Fatalf("margin %d: a module was drawn at (%d,%d), inside the quiet zone", margin, x, y)
			}
		}
		// Every symbol module has to be painted exactly like the encoder says.
		for y := 0; y < code.Size; y++ {
			for x := 0; x < code.Size; x++ {
				if want, got := code.Black(x, y), black[[2]int{x + margin, y + margin}]; want != got {
					t.Fatalf("margin %d: module (%d,%d) is %v, want %v", margin, x, y, got, want)
				}
			}
		}
	}
}

func TestMarginBounds(t *testing.T) {
	for _, margin := range []int{0, 3, MaxMargin + 1, -4} {
		o := defaultFor(testURL)
		o.Margin = margin
		if _, err := Render(testURL, M, o); !errors.Is(err, ErrMargin) {
			t.Fatalf("margin %d was accepted (err=%v), want ErrMargin", margin, err)
		}
	}
}

func TestColorsOnlyHex(t *testing.T) {
	for _, bad := range []string{"", "#fff", "red", "#12345", "#1234567", "#gggggg", "rgb(0,0,0)", "white", "url(x)"} {
		o := defaultFor(testURL)
		o.FG = bad
		if _, err := Render(testURL, M, o); !errors.Is(err, ErrColor) {
			t.Fatalf("foreground %q was accepted (err=%v)", bad, err)
		}
	}
	o := defaultFor(testURL)
	o.FG, o.BG = "#123A6B", "#FFFFFF"
	svg := mustRender(t, testURL, M, o)
	if !strings.Contains(svg, `fill="#123a6b"`) || !strings.Contains(svg, `fill="#ffffff"`) {
		t.Fatalf("colours are not normalised to lower-case #rrggbb: %s", svg[:160])
	}
	same := defaultFor(testURL)
	same.FG, same.BG = "#ffffff", "#ffffff"
	if _, err := Render(testURL, M, same); !errors.Is(err, ErrColor) {
		t.Fatal("identical foreground and background were accepted")
	}
}

func TestLogoReservation(t *testing.T) {
	o := defaultFor(testURL)
	o.Logo = true
	svg := mustRender(t, testURL, H, o)
	code, err := Encode(testURL, H)
	if err != nil {
		t.Fatalf("Encode: %v", err)
	}
	x, y, side, ok := LogoBox(svg)
	if !ok {
		t.Fatal("logo=true did not reserve a square")
	}
	if side%2 == 0 {
		t.Fatalf("reserved square is %d modules, want an odd (centred) size", side)
	}
	if side*100 > code.Size*LogoPercent {
		t.Fatalf("reserved square is %d/%d modules, more than %d%%", side, code.Size, LogoPercent)
	}
	if x != MinMargin+(code.Size-side)/2 || y != x {
		t.Fatalf("reserved square at (%d,%d) is not centred", x, y)
	}
	if !strings.Contains(svg, `<rect class="pwa-qr-logo"`) {
		t.Fatal("the reserved square is not described by its own rect")
	}
	// Nothing is drawn inside the reserved square.
	for cell := range cells(t, svg) {
		if cell[0] >= x && cell[0] < x+side && cell[1] >= y && cell[1] < y+side {
			t.Fatalf("module (%d,%d) is drawn inside the reserved logo square", cell[0], cell[1])
		}
	}
	if err := Verify(svg, testURL, H); err != nil {
		t.Fatalf("the code with a reserved square does not verify: %v", err)
	}
	// Without the toggle no square is reserved and no extra rect appears.
	plain := mustRender(t, testURL, H, defaultFor(testURL))
	if strings.Contains(plain, "pwa-qr-logo") {
		t.Fatal("a logo square was reserved with logo=false")
	}
	if _, _, _, ok := LogoBox(plain); ok {
		t.Fatal("LogoBox found a square in a code without a logo")
	}
}

func TestLogoRequiresLevelH(t *testing.T) {
	for _, level := range []Level{L, M, Q} {
		o := defaultFor(testURL)
		o.Logo = true
		if _, err := Render(testURL, level, o); !errors.Is(err, ErrLogoLevel) {
			t.Fatalf("logo at level %s was accepted (err=%v)", LevelName(level), err)
		}
	}
}

func TestLabelEscapingAndBounds(t *testing.T) {
	for _, label := range []string{
		"https://example.test/app/?a=1&b=2",
		`https://example.test/a?q="x"&y='z'`,
		"https://example.test/app/?a=<b>",
	} {
		o := defaultFor(label)
		svg := mustRender(t, label, M, o)
		elements := parseAllowlist(t, svg)
		if got := elements[0].attrs["aria-label"]; got != label {
			t.Fatalf("aria-label round trip is %q, want %q", got, label)
		}
		if strings.Contains(svg, "<b>") {
			t.Fatal("label characters were not escaped")
		}
	}
	for _, bad := range []string{"", "a\nb", "a\x00b", string([]rune{'a', 0x85})} {
		o := defaultFor(bad)
		if _, err := Render("https://example.test/", M, o); !errors.Is(err, ErrLabel) {
			t.Fatalf("label %q was accepted (err=%v)", bad, err)
		}
	}
	o := defaultFor(testURL)
	o.Label = strings.Repeat("a", MaxLabelRunes+1)
	if _, err := Render(testURL, M, o); !errors.Is(err, ErrLabel) {
		t.Fatal("an over-long aria-label was accepted")
	}
}

func TestLongURLFitsOrIsRejectedClearly(t *testing.T) {
	long := "https://example.test/app/?" + strings.Repeat("k=v&", 30) + "end=1"
	if len(long) < 100 {
		t.Fatalf("fixture URL is only %d characters", len(long))
	}
	svg := mustRender(t, long, M, defaultFor(long))
	if len(svg) > MaxSVGBytes {
		t.Fatalf("a %d character URL produced %d bytes", len(long), len(svg))
	}
	if err := Verify(svg, long, M); err != nil {
		t.Fatalf("long URL does not verify: %v", err)
	}
	// Beyond the stored budget the error names the limit instead of storing a
	// half value: 300 characters cannot fit in 8 KiB at any level.
	huge := "https://example.test/app/?" + strings.Repeat("k=v&", 70) + "end=1"
	_, err := Render(huge, M, defaultFor(huge))
	if !errors.Is(err, ErrTooLarge) {
		t.Fatalf("a %d character URL returned %v, want ErrTooLarge", len(huge), err)
	}
	if !strings.Contains(err.Error(), "8 KiB") || !strings.Contains(err.Error(), "bytes") {
		t.Fatalf("the size error is not actionable: %v", err)
	}
}

func TestNothingToEncode(t *testing.T) {
	if _, err := Render("", M, defaultFor("x")); !errors.Is(err, ErrEmpty) {
		t.Fatalf("empty text returned %v", err)
	}
	if _, err := ParseLevel("Z"); !errors.Is(err, ErrLevel) {
		t.Fatal("level Z was accepted")
	}
	for name, level := range map[string]Level{"l": L, "m": M, "q": Q, "h": H} {
		parsed, err := ParseLevel(name)
		if err != nil || parsed != level {
			t.Fatalf("ParseLevel(%q) = %v, %v", name, parsed, err)
		}
	}
}

func TestAllowedRejectsTamperedMarkup(t *testing.T) {
	svg := mustRender(t, testURL, M, defaultFor(testURL))
	if !Allowed(svg) {
		t.Fatal("a freshly generated SVG is not allowed")
	}
	tampered := map[string]string{
		"script element":     strings.Replace(svg, "</svg>", "<script>alert(1)</script></svg>", 1),
		"image element":      strings.Replace(svg, "<path", `<image href="https://evil.test/x.png"/><path`, 1),
		"event attribute":    strings.Replace(svg, `role="img"`, `role="img" onload="alert(1)"`, 1),
		"style attribute":    strings.Replace(svg, `shape-rendering="crispEdges"`, `style="fill:url(x)"`, 1),
		"foreign object":     strings.Replace(svg, "<path", "<foreignObject><p>x</p></foreignObject><path", 1),
		"comment":            strings.Replace(svg, "<path", "<!-- hi --><path", 1),
		"value of colour":    strings.Replace(svg, `fill="#000000"`, `fill="javascript:alert(1)"`, 1),
		"trailing markup":    svg + "<script>x</script>",
		"missing background": strings.Replace(svg, `<rect width=`, `<rect data-x="1" width=`, 1),
		"wrong viewBox":      strings.Replace(svg, `viewBox="0 0 `, `viewBox="0 0 99 `, 1),
		"empty":              "",
		"too large":          svg + strings.Repeat(" ", MaxSVGBytes),
	}
	for name, value := range tampered {
		if Allowed(value) {
			t.Fatalf("Allowed accepted a tampered SVG (%s)", name)
		}
	}
}

func TestVerifyDetectsWrongContent(t *testing.T) {
	svg := mustRender(t, testURL, M, defaultFor(testURL))
	if err := Verify(svg, testURL, M); err != nil {
		t.Fatalf("Verify rejected its own output: %v", err)
	}
	if err := Verify(svg, "https://example.test/other/", M); !errors.Is(err, ErrMatrix) {
		t.Fatalf("a different URL returned %v, want ErrMatrix", err)
	}
	if err := Verify(svg, testURL, H); !errors.Is(err, ErrMatrix) {
		t.Fatalf("a different level returned %v, want ErrMatrix", err)
	}
	// Shifting one rectangle keeps the grammar valid but changes the matrix.
	shiftedRun := false
	flipped := runPattern.ReplaceAllStringFunc(svg, func(run string) string {
		if shiftedRun {
			return run
		}
		shiftedRun = true
		m := runPattern.FindStringSubmatch(run)
		x, _ := strconv.Atoi(m[1])
		return "M" + strconv.Itoa(x+2) + " " + m[2] + "h" + m[3] + "v" + m[4] + "h-" + m[5]
	})
	if flipped == svg {
		t.Fatal("the fixture did not contain a run that could be shifted")
	}
	if err := Verify(flipped, testURL, M); !errors.Is(err, ErrMatrix) {
		t.Fatalf("a flipped module returned %v, want ErrMatrix", err)
	}
	// A code generated for the right URL but stored with the wrong margin cannot
	// be the artifact of that URL either, because Verify re-derives the margin.
	shifted := strings.Replace(svg, `viewBox="0 0 `, `viewBox="0 0 `, 1)
	if err := Verify(shifted, testURL, M); err != nil {
		t.Fatalf("Verify is not idempotent: %v", err)
	}
	if err := Verify(svg, "", M); !errors.Is(err, ErrEmpty) {
		t.Fatalf("empty text returned %v", err)
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
