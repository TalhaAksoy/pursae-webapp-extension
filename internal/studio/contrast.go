package studio

import (
	"math"
	"strconv"
)

// Colour contrast (WCAG 2.2, relative luminance). Documented policy for Studio
// colours:
//
//   - body text on the surface (design.colors.text on background) must reach
//     4.5:1 — it is body-size text in the dialog/banner;
//   - the button label (design.colors.button_text on button) must also reach
//     4.5:1, because install buttons render at body size on small screens;
//   - the accent colour is decorative (focus ring, links inside the dialog) and
//     is only checked by Warnings, which reports < 3:1 without blocking a save.
//
// Validate blocks the first two pairs below 4.5:1. Warnings never block.

const (
	// MinBodyContrast is the required ratio for body-size text pairs.
	MinBodyContrast = 4.5
	// MinDecorativeContrast is the advisory ratio for decorative colours.
	MinDecorativeContrast = 3.0
)

// Luminance returns the WCAG relative luminance of a #rrggbb colour. Invalid
// input returns 0 and false so callers cannot mistake a parse failure for black.
func Luminance(hex string) (float64, bool) {
	if len(hex) != 7 || hex[0] != '#' {
		return 0, false
	}
	value, err := strconv.ParseUint(hex[1:], 16, 24)
	if err != nil {
		return 0, false
	}
	channel := func(raw uint64) float64 {
		c := float64(raw) / 255
		if c <= 0.04045 {
			return c / 12.92
		}
		return math.Pow((c+0.055)/1.055, 2.4)
	}
	r := channel(value >> 16 & 0xff)
	g := channel(value >> 8 & 0xff)
	b := channel(value & 0xff)
	return 0.2126*r + 0.7152*g + 0.0722*b, true
}

// ContrastRatio returns (lighter+0.05)/(darker+0.05) for two #rrggbb colours.
// ok is false when either colour is invalid.
func ContrastRatio(a, b string) (ratio float64, ok bool) {
	la, oka := Luminance(a)
	lb, okb := Luminance(b)
	if !oka || !okb {
		return 0, false
	}
	if la < lb {
		la, lb = lb, la
	}
	return (la + 0.05) / (lb + 0.05), true
}
