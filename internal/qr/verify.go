package qr

import (
	"errors"
	"strconv"
)

var (
	// ErrForeignSVG is returned when a stored SVG is not exactly a document this
	// package generates (different grammar, extra element or attribute, foreign
	// markup).
	ErrForeignSVG = errors.New("qr: stored SVG does not match the generator grammar")
	// ErrMatrix is returned when a stored SVG does not encode the stored URL at
	// the stored level (a tampered or stale artifact).
	ErrMatrix = errors.New("qr: stored SVG does not encode its URL at the stored level")
)

// Verify re-encodes text at level and compares the matrix with the matrix of an
// already generated SVG (ARCHITECTURE §4: "validated by re-encoding and
// comparing the matrix"). It is the check the public renderer and the stored
// value validation use, so an edited SVG cannot silently point somewhere else
// than the stored URL.
func Verify(svg, text string, level Level) error {
	if text == "" {
		return ErrEmpty
	}
	if !Allowed(svg) {
		return ErrForeignSVG
	}
	m := svgPattern.FindStringSubmatch(svg)
	at := func(i int) int { v, _ := strconv.Atoi(m[i]); return v }
	extent := at(1)
	logo, logoX, logoY := 0, 0, 0
	if m[11] != "" {
		logo, logoX, logoY = at(11), at(9), at(10)
	}
	black, err := parseRuns(m[15])
	if err != nil {
		return err
	}
	code, err := Encode(text, level)
	if err != nil {
		return err
	}
	if extent < code.Size || (extent-code.Size)%2 != 0 {
		return ErrMatrix
	}
	margin := (extent - code.Size) / 2
	if margin < MinMargin || margin > MaxMargin {
		return ErrMatrix
	}
	// Nothing may be drawn in the quiet zone.
	for cell := range black {
		x, y := cell[0], cell[1]
		if x < margin || y < margin || x >= margin+code.Size || y >= margin+code.Size {
			return ErrMatrix
		}
	}
	inLogo := func(x, y int) bool {
		return logo > 0 && x >= logoX && x < logoX+logo && y >= logoY && y < logoY+logo
	}
	for y := 0; y < code.Size; y++ {
		for x := 0; x < code.Size; x++ {
			want := code.Black(x, y) && !inLogo(x+margin, y+margin)
			got := black[[2]int{x + margin, y + margin}]
			if want != got {
				return ErrMatrix
			}
		}
	}
	return nil
}

// parseRuns turns the path data of a generated SVG into the set of black module
// cells. The grammar was already checked by Allowed/pattern; this parser accepts
// exactly "Mx yh<w>v1h-<w>z" repetitions.
func parseRuns(d string) (map[[2]int]bool, error) {
	black := make(map[[2]int]bool)
	i := 0
	for i < len(d) {
		if d[i] != 'M' {
			return nil, ErrForeignSVG
		}
		x, next, ok := number(d, i+1)
		if !ok || next >= len(d) || d[next] != ' ' {
			return nil, ErrForeignSVG
		}
		y, next, ok := number(d, next+1)
		if !ok || next >= len(d) || d[next] != 'h' {
			return nil, ErrForeignSVG
		}
		w, next, ok := number(d, next+1)
		if !ok || w <= 0 || next >= len(d) || d[next] != 'v' {
			return nil, ErrForeignSVG
		}
		h, next, ok := number(d, next+1)
		if !ok || h < 1 || next >= len(d) || d[next] != 'h' {
			return nil, ErrForeignSVG
		}
		neg, next, ok := number(d, next+1)
		if !ok || neg != -w {
			return nil, ErrForeignSVG
		}
		for k := 0; k < w; k++ {
			for yy := 0; yy < h; yy++ {
				black[[2]int{x + k, y + yy}] = true
			}
		}
		i = next
	}
	return black, nil
}

// Verified is the single gate every public surface applies to a stored QR
// artifact before inlining it: the SVG must match the generator grammar
// (Allowed, repeated inside Verify) and must still encode text at the stored
// error-correction level. The shortcode/block/widget path and the landing QR
// slot both call this function, so they can never disagree about an artifact.
func Verified(svg, text, level string) bool {
	l, err := ParseLevel(level)
	if err != nil {
		return false
	}
	return Verify(svg, text, l) == nil
}
