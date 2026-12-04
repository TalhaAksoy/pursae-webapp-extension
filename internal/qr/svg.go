// Package qr holds the vendored QR encoder (rsc.io/qr v0.2.0, see NOTICE) and
// the deterministic SVG emitter the Web App Studio uses (docs/studio/
// ARCHITECTURE.md §3/R3, §10.6).
//
// Scope of this package: encoding, the SVG it emits, and the two checks the
// public renderer depends on (Allowed: the exact output grammar; Verify:
// re-encode and compare the matrix). idn.go converts internationalised hosts to
// Punycode so the encoded text stays ASCII. The package never reads storage,
// never checks whether the module is enabled and never renders public HTML;
// package main computes the absolute target URL from the PUBLISHED configuration
// and stores the SVG this package produced.
package qr

import (
	"errors"
	"fmt"
	"html"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Limits from ARCHITECTURE §4 (QR SVG ≤ 8 KiB) and §10.6 (quiet zone ≥ 4
// modules, logo ≤ 20 % of the symbol width).
const (
	MinMargin = 4
	MaxMargin = 10
	// MaxSVGBytes is the stored per-code budget.
	MaxSVGBytes = 8 * 1024
	// ModuleScale is the SVG user-unit size of one module. The viewBox stays in
	// modules (so the SVG is scalable at any resolution) while width/height give
	// it a sensible intrinsic size.
	ModuleScale = 8
	// LogoPercent is the largest share of the symbol width (excluding the quiet
	// zone) the reserved logo square may take.
	LogoPercent = 20
	// MaxLabelRunes bounds the escaped aria-label (the target URL).
	MaxLabelRunes = 512
	// MinLogoModules is the smallest reserved square that can still hold an
	// icon; below it the emitter refuses instead of reserving nothing.
	MinLogoModules = 3
)

var (
	// ErrLevel is returned for an error-correction level outside L/M/Q/H.
	ErrLevel = errors.New("qr: error correction level must be L, M, Q or H")
	// ErrColor is returned for a colour that is not #rrggbb.
	ErrColor = errors.New("qr: colour must be #rrggbb")
	// ErrMargin is returned for a quiet zone outside 4-10 modules.
	ErrMargin = errors.New("qr: quiet zone must be 4 to 10 modules")
	// ErrLabel is returned for an unusable aria-label.
	ErrLabel = errors.New("qr: label must be 1 to 512 characters without control characters")
	// ErrLogoLevel is returned when a logo is requested without level H.
	ErrLogoLevel = errors.New("qr: a logo requires error correction level H")
	// ErrLogoSmall is returned when the symbol is too small for a logo box.
	ErrLogoSmall = errors.New("qr: symbol is too small for a logo")
	// ErrTooLarge is returned when the produced SVG exceeds MaxSVGBytes.
	ErrTooLarge = errors.New("qr: generated SVG exceeds 8 KiB")
	// ErrEmpty is returned for empty content.
	ErrEmpty = errors.New("qr: nothing to encode")
)

// Options is one SVG render. Colors are #rrggbb only; Margin is the quiet zone
// in modules; Logo reserves a centred square; Label is the escaped aria-label
// (the public renderer passes the encoded URL).
type Options struct {
	FG     string
	BG     string
	Margin int
	Logo   bool
	Label  string
}

// DefaultOptions is the shipped look: black on white, 4-module quiet zone.
func DefaultOptions() Options {
	return Options{FG: "#000000", BG: "#ffffff", Margin: MinMargin}
}

// ParseLevel maps the stored level string to the encoder's Level.
func ParseLevel(s string) (Level, error) {
	switch strings.ToUpper(strings.TrimSpace(s)) {
	case "L":
		return L, nil
	case "M":
		return M, nil
	case "Q":
		return Q, nil
	case "H":
		return H, nil
	}
	return L, fmt.Errorf("%w: %q", ErrLevel, s)
}

// LevelName is the stored form of a Level.
func LevelName(l Level) string {
	switch l {
	case M:
		return "M"
	case Q:
		return "Q"
	case H:
		return "H"
	}
	return "L"
}

// Render encodes text at level and returns the deterministic SVG. The same
// input always produces byte-identical output: the encoder uses a fixed mask
// (rsc.io/qr qr.go), the emitter has no map iteration, timestamps or random
// values, and colours are lower-cased before they are written.
func Render(text string, level Level, o Options) (string, error) {
	if text == "" {
		return "", ErrEmpty
	}
	if level < L || level > H {
		return "", ErrLevel
	}
	if o.Logo && level != H {
		return "", ErrLogoLevel
	}
	code, err := Encode(text, level)
	if err != nil {
		return "", fmt.Errorf("qr: cannot encode %d characters at level %s: %w", utf8.RuneCountInString(text), LevelName(level), err)
	}
	return SVG(code, o)
}

// SVG builds the markup from an encoded matrix:
//
//	<svg …><rect fill=BG/><rect class="pwa-qr-logo" …/>?<path fill=FG d="…"/></svg>
//
// Exactly one background rect, at most one reserved logo rect (only when
// Logo is on) and exactly one path of horizontal runs are emitted. No <image>,
// <script>, <foreignObject>, external reference, event attribute, style sheet
// or free text can appear: the only text is the escaped aria-label, and the
// only numbers are module coordinates.
func SVG(c *Code, o Options) (string, error) {
	if c == nil || c.Size <= 0 {
		return "", ErrEmpty
	}
	fg, bg, err := colors(o)
	if err != nil {
		return "", err
	}
	if o.Margin < MinMargin || o.Margin > MaxMargin {
		return "", ErrMargin
	}
	if !labelOK(o.Label) {
		return "", ErrLabel
	}
	size := c.Size
	extent := size + 2*o.Margin
	// logoAt is the reserved square in symbol coordinates (without the quiet
	// zone); the rect is written in viewBox coordinates below.
	logo, logoAt := 0, 0
	if o.Logo {
		logo = logoModules(size)
		if logo < MinLogoModules {
			return "", ErrLogoSmall
		}
		// The symbol size is odd and the reserved square is odd too, so it is
		// exactly centred on the module grid instead of half a module off.
		logoAt = (size - logo) / 2
	}
	inLogo := func(x, y int) bool {
		return logo > 0 && x >= logoAt && x < logoAt+logo && y >= logoAt && y < logoAt+logo
	}

	var b strings.Builder
	b.Grow(2 * extent * 16)
	box := strconv.Itoa(extent)
	pixel := strconv.Itoa(extent * ModuleScale)
	b.WriteString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ` + box + ` ` + box + `" width="` + pixel + `" height="` + pixel + `" shape-rendering="crispEdges" role="img" aria-label="` + html.EscapeString(o.Label) + `">`)
	b.WriteString(`<rect width="` + box + `" height="` + box + `" fill="` + bg + `"/>`)
	if logo > 0 {
		// The reserved square is the QR background colour: it is white on the
		// default black-on-white preset and invisible on any other background.
		side := strconv.Itoa(logo)
		origin := strconv.Itoa(logoAt + o.Margin)
		b.WriteString(`<rect class="pwa-qr-logo" x="` + origin + `" y="` + origin + `" width="` + side + `" height="` + side + `" fill="` + bg + `"/>`)
	}
	b.WriteString(`<path fill="` + fg + `" d="`)
	// One subpath per block of black modules: the widest horizontal run from the
	// top-left cell, extended downwards while the whole span stays black. Merging
	// vertically is what keeps typical URLs inside the 8 KiB budget; the result is
	// still a pure rectangle list and therefore deterministic.
	black := func(x, y int) bool { return c.Black(x, y) && !inLogo(x, y) }
	used := make([]bool, size*size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if !black(x, y) || used[y*size+x] {
				continue
			}
			x2 := x
			for x2 < size && black(x2, y) && !used[y*size+x2] {
				x2++
			}
			y2 := y + 1
			for y2 < size {
				ok := true
				for k := x; k < x2; k++ {
					if !black(k, y2) || used[y2*size+k] {
						ok = false
						break
					}
				}
				if !ok {
					break
				}
				y2++
			}
			for yy := y; yy < y2; yy++ {
				for k := x; k < x2; k++ {
					used[yy*size+k] = true
				}
			}
			width, height := strconv.Itoa(x2-x), strconv.Itoa(y2-y)
			b.WriteString("M" + strconv.Itoa(x+o.Margin) + " " + strconv.Itoa(y+o.Margin) + "h" + width + "v" + height + "h-" + width)
		}
	}
	b.WriteString(`"/></svg>`)
	if b.Len() > MaxSVGBytes {
		return "", fmt.Errorf("%w (%d bytes)", ErrTooLarge, b.Len())
	}
	return b.String(), nil
}

// logoModules is the largest odd number of modules that is at most LogoPercent
// of the symbol width. An odd square is exactly centred on an odd-sized QR
// symbol; it is never larger than 20 % (for size 25: 5 modules = 20 %).
func logoModules(size int) int {
	side := size * LogoPercent / 100
	if side%2 == 0 {
		side--
	}
	return side
}

// LogoBox returns the reserved square of a generated SVG in module units. It
// is the single source of the geometry the admin browser needs when it draws
// the icon into the reserved square at export time.
func LogoBox(svg string) (x, y, side int, ok bool) {
	m := logoRect.FindStringSubmatch(svg)
	if m == nil {
		return 0, 0, 0, false
	}
	x, _ = strconv.Atoi(m[1])
	y, _ = strconv.Atoi(m[2])
	side, _ = strconv.Atoi(m[3])
	if side <= 0 {
		return 0, 0, 0, false
	}
	return x, y, side, true
}

func colors(o Options) (fg, bg string, err error) {
	fg, bg = strings.ToLower(o.FG), strings.ToLower(o.BG)
	if !hexColor(fg) || !hexColor(bg) {
		return "", "", ErrColor
	}
	if fg == bg {
		return "", "", ErrColor
	}
	return fg, bg, nil
}

func hexColor(s string) bool {
	if len(s) != 7 || s[0] != '#' {
		return false
	}
	for _, r := range s[1:] {
		if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f') {
			return false
		}
	}
	return true
}

func labelOK(s string) bool {
	if !utf8.ValidString(s) || s == "" || utf8.RuneCountInString(s) > MaxLabelRunes {
		return false
	}
	return !strings.ContainsFunc(s, func(r rune) bool { return unicode.IsControl(r) })
}

// The grammar below is the whole allowlist of the published SVG. Anything that
// does not match it exactly (different attribute order, an extra element, a
// style, an event attribute, an external reference, a comment, a CDATA block)
// is refused by Allowed, and the public renderer then emits nothing.
const svgGrammar = `^<svg xmlns="http://www\.w3\.org/2000/svg" viewBox="0 0 ([0-9]{1,3}) ([0-9]{1,3})" width="([0-9]{1,5})" height="([0-9]{1,5})" shape-rendering="crispEdges" role="img" aria-label="([^<>"]+)">` +
	`<rect width="([0-9]{1,3})" height="([0-9]{1,3})" fill="(#[0-9a-f]{6})"/>` +
	`(?:<rect class="pwa-qr-logo" x="([0-9]{1,3})" y="([0-9]{1,3})" width="([0-9]{1,3})" height="([0-9]{1,3})" fill="(#[0-9a-f]{6})"/>)?` +
	`<path fill="(#[0-9a-f]{6})" d="([Mm0-9hvz -]+)"/></svg>$`

var (
	svgPattern = regexp.MustCompile(svgGrammar)
	logoRect   = regexp.MustCompile(`<rect class="pwa-qr-logo" x="([0-9]+)" y="([0-9]+)" width="([0-9]+)" height="([0-9]+)"`)
)

// Allowed reports whether svg is exactly a document this package produces. It
// is the output re-validation rule of ARCHITECTURE §4 and §10.6: a stored
// value that does not match the grammar (a tampered or foreign SVG) must not be
// inlined into a public page or offered as a download.
func Allowed(svg string) bool {
	if svg == "" || len(svg) > MaxSVGBytes || !strings.HasPrefix(svg, `<svg xmlns="http://www.w3.org/2000/svg" `) {
		return false
	}
	m := svgPattern.FindStringSubmatch(svg)
	if m == nil {
		return false
	}
	num := func(i int) int { v, _ := strconv.Atoi(m[i]); return v }
	viewW, viewH := num(1), num(2)
	width, height := num(3), num(4)
	if viewW != viewH || width != height || width != viewW*ModuleScale {
		return false
	}
	// A QR symbol is 21..177 modules; with the quiet zone the extent stays in
	// this range. viewH/viewW are equal by the check above.
	if viewW < 21+2*MinMargin || viewW > 177+2*MaxMargin || viewW%2 == 0 {
		return false
	}
	if num(6) != viewW || num(7) != viewW {
		return false
	}
	bg, fg := m[8], m[14]
	if bg == fg {
		return false
	}
	if m[11] != "" {
		logoX, logoY := num(9), num(10)
		logoW, logoH := num(11), num(12)
		if logoW != logoH || logoW < MinLogoModules || logoW%2 == 0 || logoW > viewW {
			return false
		}
		if m[13] != bg {
			return false
		}
		// The reserved square must be exactly centred.
		if logoX+logoW/2 != viewW/2 || logoY != logoX {
			return false
		}
	}
	if len(m[15]) == 0 || !pathOK(m[15], viewW) {
		return false
	}
	return true
}

// pathOK checks the rectangle list: absolute "M x y", a width, a height and the
// matching return leg, all inside the viewBox. It is deliberately strict,
// because this string is inlined as markup.
func pathOK(d string, extent int) bool {
	blocks := 0
	for i := 0; i < len(d); {
		if d[i] != 'M' {
			return false
		}
		x, next, ok := number(d, i+1)
		if !ok || next >= len(d) || d[next] != ' ' {
			return false
		}
		y, next, ok := number(d, next+1)
		if !ok || x < 0 || y < 0 || x >= extent || y >= extent {
			return false
		}
		if next >= len(d) || d[next] != 'h' {
			return false
		}
		w, next, ok := number(d, next+1)
		if !ok || w <= 0 || x+w > extent {
			return false
		}
		if next >= len(d) || d[next] != 'v' {
			return false
		}
		h, next, ok := number(d, next+1)
		if !ok || h <= 0 || y+h > extent {
			return false
		}
		if next >= len(d) || d[next] != 'h' {
			return false
		}
		back, next, ok := number(d, next+1)
		if !ok || back != -w {
			return false
		}
		i = next
		blocks++
	}
	return blocks > 0
}

func number(s string, i int) (int, int, bool) {
	start := i
	if i < len(s) && s[i] == '-' {
		i++
	}
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	if i == start || (i == start+1 && s[start] == '-') {
		return 0, start, false
	}
	v, err := strconv.Atoi(s[start:i])
	if err != nil {
		return 0, start, false
	}
	return v, i, true
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
