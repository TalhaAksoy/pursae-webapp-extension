package qr

// Punycode (RFC 3492) test vectors. The expected values were produced by an
// independent implementation — Python's built-in idna codec — so this is not a
// self-consistency check.

import (
	"errors"
	"strings"
	"testing"
)

func TestASCIIHostPunycodeVectors(t *testing.T) {
	cases := []struct{ in, want string }{
		{"örnek", "xn--rnek-4qa"},
		{"münchen", "xn--mnchen-3ya"},
		{"örnek-test", "xn--rnek-test-z7a"},
		{"bücher", "xn--bcher-kva"},
		{"ü", "xn--tda"},
		{"çalışma", "xn--alma-zoa06bmk"},
		{"naïve", "xn--nave-6pa"},
		{"日本語", "xn--wgv71a119e"},
		{"例え", "xn--r8jz45g"},
		{"örnek.test", "xn--rnek-4qa.test"},
		{"www.münchen.example", "www.xn--mnchen-3ya.example"},
		// ASCII hosts are lower-cased and otherwise unchanged.
		{"example.test", "example.test"},
		{"EXAMPLE.Test", "example.test"},
		{"example.test:8443", "example.test:8443"},
		{"[::1]:8443", "[::1]:8443"},
		{"127.0.0.1", "127.0.0.1"},
	}
	for _, c := range cases {
		got, err := ASCIIHost(c.in)
		if err != nil {
			t.Fatalf("ASCIIHost(%q) failed: %v", c.in, err)
		}
		if got != c.want {
			t.Fatalf("ASCIIHost(%q) = %q, want %q", c.in, got, c.want)
		}
	}
	for _, bad := range []string{"", ".", "a..b", strings.Repeat("a", 64), "ü" + strings.Repeat("x", 60)} {
		if _, err := ASCIIHost(bad); !errors.Is(err, ErrHost) {
			t.Fatalf("ASCIIHost(%q) returned %v, want ErrHost", bad, err)
		}
	}
}

// The Punycode output never contains a non-ASCII byte, which is the property the
// QR encoder depends on.
func TestASCIIHostIsASCII(t *testing.T) {
	for _, in := range []string{"örnek.test", "münchen.example:8443", "日本語.example"} {
		got, err := ASCIIHost(in)
		if err != nil {
			t.Fatalf("ASCIIHost(%q): %v", in, err)
		}
		if !asciiOnly(got) {
			t.Fatalf("ASCIIHost(%q) = %q is not ASCII", in, got)
		}
	}
}
