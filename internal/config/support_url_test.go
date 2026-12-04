package config

import "testing"

// The support link is one of the few places a visitor-supplied-looking URL
// reaches a public href. This table pins the accepted shapes: https anywhere, a
// same-site path, plain http only for the site's own origin, and one strict
// mailto address.
func TestSupportURL(t *testing.T) {
	const home = "https://example.test/sub/"
	cases := []struct {
		raw  string
		want bool
	}{
		{"", true},
		{"/support/", true},
		{"/sub/support/", true},
		{"https://help.example.test/contact", true},
		{"https://example.test/support?x=1", true},
		{"mailto:support@example.test", true},
		{"mailto:a.b+tag@sub.example.co.uk", true},
		{"http://example.test/support/", false}, // https site: plain-http same host is not the same origin
		{"http://evil.test/support/", false},    // external plain http
		{"javascript:alert(1)", false},
		{"JavaScript:alert(1)", false},
		{"data:text/html,<script>alert(1)</script>", false},
		{"//evil.test/x", false},
		{"https://user:pass@example.test/", false},
		{"mailto:", false},
		{"mailto:a@b.test,c@d.test", false},
		{"mailto:a@b.test?subject=hi", false},
		{"mailto:a@b.test#fragment", false},
		{"mailto:not-an-address", false},
		{"/support/ with space", false},
		{"https://example.test/\nX-Injected: 1", false},
	}
	for _, tc := range cases {
		if got := SupportURL(tc.raw, home); got != tc.want {
			t.Errorf("SupportURL(%q) = %v, want %v", tc.raw, got, tc.want)
		}
	}
	// A plain-http site may link to its own http origin.
	if !SupportURL("http://localhost:18840/support/", "http://localhost:18840") {
		t.Fatal("same-origin http link refused for an http site")
	}
	if SupportURL("http://localhost:9999/support/", "http://localhost:18840") {
		t.Fatal("another http port accepted as same-origin")
	}
}
