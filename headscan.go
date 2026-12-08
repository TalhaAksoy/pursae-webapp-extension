package main

import "strings"

// RC.5 §18 C: duplicate-suppression for the manifest link in the head.
//
// The plugin's wp_head filter adds its manifest link only when the head does not
// already link one. The previous implementation searched the markup for the
// substrings `rel="manifest"`, `rel='manifest'`, `rel=manifest>` and
// `rel=manifest ` after lower-casing the whole head, which was wrong in both
// directions: it missed real links (`rel = "manifest"`, `rel="preload
// manifest"`, `REL=Manifest`, an attribute order it did not expect) and it
// matched text or comments that merely contained one of those strings, so the
// plugin could either inject a competing manifest link or silently omit its own.
//
// A full HTML parser is not available: golang.org/x/net/html is not a dependency
// (go.mod) and the wasm budget is small. This file is therefore a deliberately
// narrow tokenizer that implements exactly the part of the HTML tokenizer the
// question needs:
//
//   - tags, end tags, comments, doctype/bogus comments and processing
//     instructions are recognised, so a tag inside a comment or a declaration is
//     never treated as an element;
//   - raw-text and escapable-raw-text elements (`script`, `style`, `textarea`,
//     `title`) are skipped as text, because a `<link …>` inside them is text;
//   - attributes are parsed with the HTML rules for name, `=`, quoted
//     (single/double) and unquoted values, in any order and any case;
//   - the `rel` attribute is split into ASCII-space-separated tokens and
//     compared case-insensitively, so any element whose rel set contains
//     `manifest` is found, also as one of several tokens.
//
// It never rewrites or removes markup: the caller only decides whether to add
// one more <link> element.
//
// Known limitation (documented in docs/security.md and ARCHITECTURE §1d): a head
// filter that runs after this one (`wp_head` priority > 10) can add a manifest
// link that this scan cannot see. The plugin then emits its own link as well, and
// the admin "live website check" reports the duplicate/competing link instead of
// hiding it.

// asciiSpace reports whether c is an HTML ASCII whitespace character.
func asciiSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\f' || c == '\r'
}

// lowercaseASCII lower-cases an ASCII string without allocating when the input
// is already lower-case.
func lowercaseASCII(s string) string {
	for i := 0; i < len(s); i++ {
		if s[i] >= 'A' && s[i] <= 'Z' {
			out := []byte(s)
			for j := i; j < len(out); j++ {
				if out[j] >= 'A' && out[j] <= 'Z' {
					out[j] += 'a' - 'A'
				}
			}
			return string(out)
		}
	}
	return s
}

// relHasManifestToken reports whether an HTML rel attribute value contains the
// token "manifest". Tokens are separated by ASCII whitespace only, which is what
// the HTML spec and browsers use for rel.
func relHasManifestToken(value string) bool {
	for i := 0; i < len(value); {
		for i < len(value) && asciiSpace(value[i]) {
			i++
		}
		start := i
		for i < len(value) && !asciiSpace(value[i]) {
			i++
		}
		if lowercaseASCII(value[start:i]) == "manifest" {
			return true
		}
	}
	return false
}

// startTag is the result of scanning one start tag.
type startTag struct {
	name string
	rel  string
	// closed is false when the markup ended before the tag was terminated. The
	// attributes seen so far are still reported, so a truncated head cannot make
	// the plugin miss a manifest link that is really there.
	closed bool
	// selfClosing reports the `<link … />` form.
	selfClosing bool
}

// scanStartTag scans one start tag whose first name character is at s[i].
func scanStartTag(s string, i int) (tag startTag, next int) {
	start := i
	for i < len(s) && !asciiSpace(s[i]) && s[i] != '>' && s[i] != '/' {
		i++
	}
	tag.name = lowercaseASCII(s[start:i])
	for {
		for i < len(s) && asciiSpace(s[i]) {
			i++
		}
		if i >= len(s) {
			return tag, len(s)
		}
		if s[i] == '>' {
			tag.closed = true
			return tag, i + 1
		}
		if s[i] == '/' {
			// `<link/>`: HTML lets whitespace follow the slash before the `>`.
			i++
			for i < len(s) && asciiSpace(s[i]) {
				i++
			}
			if i < len(s) && s[i] == '>' {
				tag.closed, tag.selfClosing = true, true
				return tag, i + 1
			}
			continue
		}
		nameStart := i
		for i < len(s) && !asciiSpace(s[i]) && s[i] != '=' && s[i] != '>' && s[i] != '/' {
			i++
		}
		name := lowercaseASCII(s[nameStart:i])
		if name == "" {
			// Defensive: an unexpected byte would otherwise loop forever.
			i++
			continue
		}
		value := ""
		j := i
		for j < len(s) && asciiSpace(s[j]) {
			j++
		}
		if j < len(s) && s[j] == '=' {
			j++
			for j < len(s) && asciiSpace(s[j]) {
				j++
			}
			switch {
			case j < len(s) && (s[j] == '"' || s[j] == '\''):
				quote := s[j]
				j++
				valueStart := j
				for j < len(s) && s[j] != quote {
					j++
				}
				value = s[valueStart:j]
				if j < len(s) {
					j++ // closing quote
				}
			case j < len(s):
				// Unquoted: runs to whitespace or `>`. Per the HTML spec a `/`
				// belongs to the value, so `rel=manifest/>` is rel="manifest/".
				valueStart := j
				for j < len(s) && !asciiSpace(s[j]) && s[j] != '>' {
					j++
				}
				value = s[valueStart:j]
			}
			i = j
		}
		if name == "rel" {
			tag.rel = value
		}
	}
}

// rawTextElements are the HTML elements whose contents are text, not markup.
var rawTextElements = map[string]bool{
	"script": true, "style": true, "textarea": true, "title": true,
}

// skipRawTextElement advances past the closing tag of a raw-text element.
func skipRawTextElement(s string, i int, name string) int {
	closing := "</" + name
	for {
		idx := indexFold(s[i:], closing)
		if idx < 0 {
			return len(s)
		}
		after := s[i+idx+len(closing):]
		// The end tag must be followed by whitespace, `/` or `>`.
		if after == "" || asciiSpace(after[0]) || after[0] == '>' || after[0] == '/' {
			end := strings.IndexByte(s[i+idx:], '>')
			if end < 0 {
				return len(s)
			}
			return i + idx + end + 1
		}
		i += idx + len(closing)
	}
}

// indexFold returns the index of the first case-insensitive match of needle in s.
func indexFold(s, needle string) int {
	for i := 0; i+len(needle) <= len(s); i++ {
		if lowercaseASCII(s[i:i+len(needle)]) == needle {
			return i
		}
	}
	return -1
}

// linkedManifest reports whether s already contains a `<link>` element whose rel
// attribute carries the `manifest` token.
func linkedManifest(s string) bool {
	for i := 0; i < len(s); {
		lt := strings.IndexByte(s[i:], '<')
		if lt < 0 {
			return false
		}
		i += lt
		switch {
		case strings.HasPrefix(s[i:], "<!--"):
			end := indexFold(s[i+4:], "-->")
			if end < 0 {
				// An unterminated comment swallows the rest of the string, so no
				// element after it can be parsed.
				return false
			}
			i += 4 + end + len("-->")
		case strings.HasPrefix(s[i:], "<!"), strings.HasPrefix(s[i:], "<?"), strings.HasPrefix(s[i:], "</"):
			// Doctype, bogus comment, CDATA-ish declaration, processing
			// instruction or end tag: no attributes to consider.
			end := strings.IndexByte(s[i:], '>')
			if end < 0 {
				return false
			}
			i += end + 1
		default:
			tag, next := scanStartTag(s, i+1)
			if tag.name == "link" && relHasManifestToken(tag.rel) {
				return true
			}
			i = next
			if rawTextElements[tag.name] && tag.closed && !tag.selfClosing && next > 0 {
				i = skipRawTextElement(s, i, tag.name)
			}
		}
	}
	return false
}
