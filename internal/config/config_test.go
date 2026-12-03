package config

import (
	"encoding/json"
	"strings"
	"testing"
)

const host = "https://example.test"

func good() Config {
	return Config{ID: "/", Name: "A <test>", ShortName: "App", Start: "/launch/", Scope: "/", Display: "standalone", Orientation: "any", Theme: "#171717", Background: "#ffffff", Lang: "tr-TR", Dir: "auto", Icon192: Image{Src: "/wp-content/uploads/a.png"}, Icon512: Image{Src: "https://example.test/wp-content/uploads/b.png"}, Mobile: []Image{{"/wp-content/uploads/one.jpg", 720, 1280, "Read the news"}}, Desktop: []Image{{"/wp-content/uploads/two.png", 1280, 720, "Read the news"}}}
}
func TestManifest(t *testing.T) {
	c, issues := Normalize(good(), host)
	if len(issues) > 0 {
		t.Fatal(issues)
	}
	m := Build(c)
	if m.ID != "/" || m.Icons[0].Sizes != "192x192" || m.Icons[1].Src != "/wp-content/uploads/b.png" || m.Screenshots[0].FormFactor != "narrow" || m.Screenshots[1].Type != "image/png" || m.Screenshots[1].FormFactor != "wide" || m.PreferRelated {
		t.Fatalf("%+v", m)
	}
	raw, e := json.Marshal(m)
	if e != nil || strings.Contains(string(raw), "<test>") {
		t.Fatal(string(raw), e)
	}
	var parsed Manifest
	if e = json.Unmarshal(raw, &parsed); e != nil || parsed.Name != "A <test>" {
		t.Fatal(e, parsed)
	}
}
func TestUnsafeInputs(t *testing.T) {
	for _, x := range []string{"//evil.test/wp-content/uploads/x.png", "javascript:alert(1)", "https://evil.test/wp-content/uploads/x.png", "https://user@example.test/wp-content/uploads/x.png", "/wp-content/uploads/../x.png", "/wp-content/uploads/%2fsecret.png", "/wp-content/uploads/%252e%252e.png", "/wp-content/uploads/file.svg", "/wp-content/uploads/file.png?auth=token", "/wp-content/uploads/file.png#foo", "/wp-content/uploads/a\\b.png"} {
		t.Run(x, func(t *testing.T) {
			if _, e := Upload(x, host); e == nil {
				t.Fatal("accepted")
			}
		})
	}
}
func TestScope(t *testing.T) {
	for i, x := range []struct {
		id, start, scope string
		ok               bool
	}{{"/", "/news/", "/news/", true}, {"/", "/newsroom/", "/news/", false}, {"//elsewhere", "/", "/", false}, {"/%2e", "/", "/", false}, {"/", "/root/", "/root", false}} {
		c := good()
		c.ID, c.Start, c.Scope = x.id, x.start, x.scope
		_, issues := Normalize(c, host)
		if (len(issues) == 0) != x.ok {
			t.Fatal(i, issues)
		}
	}
}
func TestScreenshotConstraints(t *testing.T) {
	for _, item := range []Image{{"/wp-content/uploads/extra.png", 319, 600, ""}, {"/wp-content/uploads/extra.png", 3841, 1700, ""}, {"/wp-content/uploads/extra.png", 320, 800, ""}, {"/wp-content/uploads/extra.png", 720, 1279, ""}, {"/wp-content/uploads/extra.webp", 720, 1280, ""}} {
		c := good()
		c.Mobile = append(c.Mobile, item)
		if _, es := Normalize(c, host); len(es) == 0 {
			t.Errorf("accepted %+v", item)
		}
	}
	c := good()
	c.Mobile = make([]Image, MobileLimit+1)
	if _, es := Normalize(c, host); len(es) == 0 {
		t.Fatal("accepted excessive slots")
	}
}
func TestSchema(t *testing.T) {
	for _, s := range []string{`{}`, `{"schema":2}`, `{"schema":1`, strings.Repeat("a", 96001)} {
		if _, e := Decode(s); e == nil {
			t.Fatal("accepted unsupported or malformed state")
		}
	}
	if _, e := Decode(`{"schema":1}`); e != nil {
		t.Fatal(e)
	}
}

// Pursae's Media Library appends ?v=<file version> to a replaced file's URL
// (internal/server/media.go uploadURL, media_replace.go newMediaVersion: base-36
// milliseconds). Exactly that parameter is allowed and kept; nothing else is.
func TestUploadMediaVersionQuery(t *testing.T) {
	cases := []struct {
		name, raw, want string
		ok              bool
	}{
		{"plain relative", "/wp-content/uploads/file.png", "/wp-content/uploads/file.png", true},
		{"plain absolute", "https://example.test/wp-content/uploads/file.png", "/wp-content/uploads/file.png", true},
		{"media version", "/wp-content/uploads/file.png?v=123", "/wp-content/uploads/file.png?v=123", true},
		{"media version base36", "https://example.test/wp-content/uploads/file.png?v=m9x2k4ab", "/wp-content/uploads/file.png?v=m9x2k4ab", true},
		{"media version allowed alphabet", "/wp-content/uploads/file.PNG?v=A0._-z", "/wp-content/uploads/file.PNG?v=A0._-z", true},
		{"media version jpeg", "/wp-content/uploads/file.jpeg?v=1", "/wp-content/uploads/file.jpeg?v=1", true},
		{"two versions", "/wp-content/uploads/file.png?v=1&v=2", "", false},
		{"version and other", "/wp-content/uploads/file.png?v=1&x=2", "", false},
		{"other and version", "/wp-content/uploads/file.png?x=2&v=1", "", false},
		{"auth token", "/wp-content/uploads/file.png?auth=token", "", false},
		{"signed url", "/wp-content/uploads/file.png?X-Amz-Signature=abc", "", false},
		{"token", "/wp-content/uploads/file.png?token=abc", "", false},
		{"empty version", "/wp-content/uploads/file.png?v=", "", false},
		{"empty parameter", "/wp-content/uploads/file.png?=", "", false},
		{"bare question mark", "/wp-content/uploads/file.png?", "", false},
		{"no equals", "/wp-content/uploads/file.png?v", "", false},
		{"encoded value", "/wp-content/uploads/file.png?v=%31", "", false},
		{"encoded space", "/wp-content/uploads/file.png?v=a%20b", "", false},
		{"encoded slash", "/wp-content/uploads/file.png?v=a%2fb", "", false},
		{"encoded key", "/wp-content/uploads/file.png?%76=1", "", false},
		{"uppercase key", "/wp-content/uploads/file.png?V=1", "", false},
		{"space in value", "/wp-content/uploads/file.png?v=a b", "", false},
		{"too long value", "/wp-content/uploads/file.png?v=" + strings.Repeat("a", 41), "", false},
		{"version twice with separator", "/wp-content/uploads/file.png?v=1;v=2", "", false},
		{"external origin", "https://evil.test/wp-content/uploads/file.png?v=1", "", false},
		{"same host other scheme", "http://example.test/wp-content/uploads/file.png?v=1", "", false},
		{"protocol relative", "//evil.test/wp-content/uploads/file.png?v=1", "", false},
		{"javascript", "javascript:alert(1)", "", false},
		{"data url", "data:image/png;base64,AAAA", "", false},
		{"credentials", "https://user:pass@example.test/wp-content/uploads/file.png?v=1", "", false},
		{"traversal", "/wp-content/uploads/../file.png?v=1", "", false},
		{"encoded traversal", "/wp-content/uploads/%2e%2e/file.png?v=1", "", false},
		{"fragment", "/wp-content/uploads/file.png?v=1#x", "", false},
		{"fragment on plain", "/wp-content/uploads/file.png#x", "", false},
		{"backslash", "/wp-content/uploads/a\\b.png?v=1", "", false},
		{"svg", "/wp-content/uploads/file.svg?v=1", "", false},
		{"no extension", "/wp-content/uploads/file?v=1", "", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := Upload(c.raw, host)
			if c.ok && (err != nil || got != c.want) {
				t.Fatalf("Upload(%q) = %q, %v; want %q", c.raw, got, err, c.want)
			}
			if !c.ok && err == nil {
				t.Fatalf("Upload(%q) accepted as %q", c.raw, got)
			}
		})
	}
	if _, err := Upload("/wp-content/uploads/file.png?v=1", "not a site"); err == nil || err.Error() != "invalid_site_url" {
		t.Fatalf("site validation order changed: %v", err)
	}
	if _, err := Upload("https://evil.test/wp-content/uploads/file.png?v=1", host); err == nil || err.Error() != "invalid_image_origin" {
		t.Fatalf("origin error code changed: %v", err)
	}
}

// A kept file version must reach the manifest src unchanged and must not hide
// the declared image type.
func TestMediaVersionSurvivesNormalizeAndBuild(t *testing.T) {
	c := good()
	c.Icon192 = Image{Src: "/wp-content/uploads/a.png?v=m9x2k4ab"}
	c.Mobile = []Image{{"/wp-content/uploads/one.jpg?v=abc123", 720, 1280, "Read the news"}}
	normalized, issues := Normalize(c, host)
	if len(issues) > 0 {
		t.Fatal(issues)
	}
	m := Build(normalized)
	if m.Icons[0].Src != "/wp-content/uploads/a.png?v=m9x2k4ab" || m.Icons[0].Type != "image/png" {
		t.Fatalf("icon: %+v", m.Icons[0])
	}
	if m.Screenshots[0].Src != "/wp-content/uploads/one.jpg?v=abc123" || m.Screenshots[0].Type != "image/jpeg" {
		t.Fatalf("screenshot: %+v", m.Screenshots[0])
	}
	if MIME("/wp-content/uploads/a.png?v=1#x") != "image/png" {
		t.Fatal("MIME must ignore a version query and fragment")
	}
}
