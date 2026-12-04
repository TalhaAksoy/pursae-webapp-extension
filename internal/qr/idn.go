package qr

// Internationalised host names (Phase 5 decision).
//
// A QR code is decoded as bytes. Without an ECI designator — which the vendored
// encoder does not emit — many decoders (zbar included) interpret non-ASCII
// bytes with the QR default character set and return mojibake, so a UTF-8 host
// name would not survive the round trip. The generator therefore converts an
// internationalised host to its ASCII (Punycode, RFC 3492) form, and package
// main percent-encodes the path. The encoded text is pure ASCII, every decoder
// returns exactly the stored URL, and browsers resolve "xn--…" through IDNA.
//
// RFC 3492 is implemented here instead of adding golang.org/x/net/idna: the
// plugin vendors its dependencies and the encoder must stay dependency-free.
// The test vectors in idn_test.go were produced by an independent
// implementation (Python's built-in idna codec).

import (
	"errors"
	"strings"
)

var (
	// ErrHost is returned for a host name that cannot be represented in ASCII.
	ErrHost = errors.New("qr: host name cannot be converted to its ASCII form")
)

const (
	punyBase        = 36
	punyTMin        = 1
	punyTMax        = 26
	punySkew        = 38
	punyDamp        = 700
	punyInitialBias = 72
	punyInitialN    = 128
	maxLabelRunes   = 63
)

// ASCIIHost returns host (optionally with a port) in its ASCII form: an already
// ASCII host is returned lower-cased and unchanged, an internationalised one has
// each non-ASCII label replaced by "xn--" plus its Punycode encoding.
func ASCIIHost(host string) (string, error) {
	if host == "" {
		return "", ErrHost
	}
	name, port := host, ""
	if i := strings.LastIndex(host, ":"); i >= 0 && !strings.HasSuffix(host, "]") && !strings.Contains(host[i:], "]") {
		name, port = host[:i], host[i:]
	}
	// An IPv6 literal ("[::1]") is already ASCII and must not be lower-cased or
	// punycoded label by label.
	if strings.HasPrefix(name, "[") {
		return name + port, nil
	}
	labels := strings.Split(strings.ToLower(name), ".")
	for i, label := range labels {
		if label == "" {
			return "", ErrHost
		}
		if asciiOnly(label) {
			if len(label) > maxLabelRunes {
				return "", ErrHost
			}
			continue
		}
		encoded, err := punycode([]rune(label))
		if err != nil {
			return "", err
		}
		labels[i] = "xn--" + encoded
		if len(labels[i]) > maxLabelRunes {
			return "", ErrHost
		}
	}
	return strings.Join(labels, ".") + port, nil
}

func asciiOnly(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

// punycode encodes one label (RFC 3492 §6.3).
func punycode(label []rune) (string, error) {
	if len(label) == 0 {
		return "", ErrHost
	}
	var out []byte
	basic := 0
	for _, r := range label {
		if r < 0x80 {
			out = append(out, byte(r))
			basic++
		}
	}
	handled := basic
	if basic > 0 {
		out = append(out, '-')
	}
	n, delta, bias := punyInitialN, 0, punyInitialBias
	for handled < len(label) {
		next := 0x110000
		for _, r := range label {
			if c := int(r); c >= n && c < next {
				next = c
			}
		}
		if next == 0x110000 {
			return "", ErrHost
		}
		if next-n > (1<<30)/maxInt(handled+1, 1) {
			return "", ErrHost
		}
		delta += (next - n) * (handled + 1)
		n = next
		for _, r := range label {
			c := int(r)
			if c < n {
				delta++
				if delta > 1<<30 {
					return "", ErrHost
				}
			}
			if c != n {
				continue
			}
			q := delta
			for k := punyBase; ; k += punyBase {
				t := k - bias
				if t < punyTMin {
					t = punyTMin
				} else if t > punyTMax {
					t = punyTMax
				}
				if q < t {
					break
				}
				out = append(out, punyDigit(t+(q-t)%(punyBase-t)))
				q = (q - t) / (punyBase - t)
			}
			out = append(out, punyDigit(q))
			bias = punyAdapt(delta, handled+1, handled == basic)
			delta = 0
			handled++
		}
		delta++
		n++
	}
	return string(out), nil
}

func punyAdapt(delta, points int, first bool) int {
	if first {
		delta /= punyDamp
	} else {
		delta /= 2
	}
	delta += delta / points
	k := 0
	for delta > ((punyBase-punyTMin)*punyTMax)/2 {
		delta /= punyBase - punyTMin
		k += punyBase
	}
	return k + (punyBase-punyTMin+1)*delta/(delta+punySkew)
}

func punyDigit(d int) byte {
	if d < 26 {
		return byte('a' + d)
	}
	return byte('0' + d - 26)
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
