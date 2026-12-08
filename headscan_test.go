package main

// RC.5 §18 C: the head markup is scanned with a small HTML tokenizer instead of
// a substring match. These are the cases the substring version got wrong: any
// quoting, spacing, attribute order, token order, case or a comment/text that
// merely contains "rel=manifest" was misread, and a real manifest link written
// by a theme or another plugin could be missed — which makes this plugin inject
// a second, competing manifest link.

import "testing"

func TestLinkedManifestDetectsRealManifestLinks(t *testing.T) {
	cases := []struct {
		name string
		head string
		want bool
	}{
		{"double quoted", `<link rel="manifest" href="/x.json">` + "\n", true},
		{"single quoted", `<link rel='manifest' href='/x.json'>`, true},
		{"unquoted", `<link rel=manifest href=/x.json>`, true},
		{"unquoted and truncated at eof", `<link rel=manifest`, true},
		{"uppercase tag and value", `<LINK REL="MANIFEST" HREF="/x.json">`, true},
		{"mixed case tokens", `<link rel="Manifest">`, true},
		{"whitespace around equals", `<link rel = "manifest" href="/x.json">`, true},
		{"newline around equals", "<link rel\n=\n\"manifest\">", true},
		{"attribute order href first", `<link href="/x.json" rel="manifest">`, true},
		{"multiple rel tokens manifest first", `<link rel="manifest preload">`, true},
		{"multiple rel tokens manifest last", `<link rel="preload manifest">`, true},
		{"tab separated rel tokens", "<link rel=\"preload\tmanifest\">", true},
		{"self closing", `<link rel="manifest"/>`, true},
		{"two links, second is ours", `<link rel="stylesheet" href="/a.css"><link rel="manifest" href="/x.json">`, true},
		{"two manifest links", `<link rel="manifest" href="/a.json"><link rel="manifest" href="/b.json">`, true},
		{"after a comment", `<!-- theme head --><link rel="manifest" href="/x.json">`, true},
		{"after a doctype", `<!DOCTYPE html><link rel="manifest" href="/x.json">`, true},
		{"after a script element", `<script>var x = 1;</script><link rel="manifest" href="/x.json">`, true},
		{"after a style element", `<style>a{color:red}</style><link rel="manifest" href="/x.json">`, true},
		{"after a closing tag", `</title><link rel="manifest" href="/x.json">`, true},
	}
	for _, tc := range cases {
		if got := linkedManifest(tc.head); got != tc.want {
			t.Errorf("%s: linkedManifest(%q) = %v, want %v", tc.name, tc.head, got, tc.want)
		}
	}
}

func TestLinkedManifestIgnoresEverythingElse(t *testing.T) {
	cases := []struct {
		name string
		head string
	}{
		{"empty", ""},
		{"plain text mentioning the attribute", `text rel="manifest" more text`},
		{"unquoted mention in text", `write rel=manifest to link a manifest`},
		{"inside a comment", `<!-- <link rel="manifest" href="/x.json"> -->`},
		{"inside an unterminated comment", `<!-- <link rel="manifest" href="/x.json">`},
		{"inside a script string", `<script>var s = '<link rel="manifest" href="/x.json">';</script>`},
		{"inside a style block", `<style>/* <link rel=manifest> */</style>`},
		{"inside a textarea", `<textarea><link rel="manifest"></textarea>`},
		{"inside a title", `<title><link rel=manifest></title>`},
		{"value of another attribute", `<link href="/rel=manifest">`},
		{"attribute name only", `<link rel>`},
		{"empty rel", `<link rel="">`},
		{"different rel token", `<link rel="manifesto" href="/x.json">`},
		{"substring token", `<link rel="xmanifest" href="/x.json">`},
		{"apple touch icon only", `<link rel="apple-touch-icon" href="/apple.png">`},
		{"other link types", `<link rel="stylesheet" href="/a.css">` + `<link rel="preload" href="/b.js">`},
		{"meta mentioning manifest", `<meta name="rel" content="manifest">`},
		{"anchor mentioning manifest", `<a rel="manifest" href="/x.json">manifest</a>`},
		{"data attribute", `<link data-rel="manifest" href="/x.json">`},
	}
	for _, tc := range cases {
		if got := linkedManifest(tc.head); got {
			t.Errorf("%s: linkedManifest(%q) = true, want false", tc.name, tc.head)
		}
	}
}

// TestLinkedManifestNeverLosesATagItCannotParse pins the conservative rule: a
// tag truncated by the end of the string is still read for the attributes that
// are present, so a broken head cannot make this plugin add a competing link.
func TestLinkedManifestNeverLosesATagItCannotParse(t *testing.T) {
	for _, head := range []string{
		`<link rel="manifest`,
		`<link rel='manifest' href='/x.json'`,
		`<link rel=manifest`,
		`<link href="/x.json" rel=manifest`,
	} {
		if !linkedManifest(head) {
			t.Errorf("truncated manifest link not recognised: %q", head)
		}
	}
	// A truncated tag without a manifest token is not a match.
	if linkedManifest(`<link href="/x.json`) {
		t.Error("a truncated non-manifest link was reported as a manifest link")
	}
}
