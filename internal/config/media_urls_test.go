package config

import (
	"encoding/json"
	"net/url"
	"os"
	"strings"
	"testing"
)

// mediaURLVectors is the shared contract with the admin UI validator
// (assets/js/media-url.js). The same file is executed by
// tests/media-url.test.mjs, so a divergence between the Go rule and the browser
// rule fails one of the two suites.
type mediaURLVectors struct {
	Cases []struct {
		Name       string `json:"name"`
		Home       string `json:"home"`
		Uploads    string `json:"uploads"`
		Rest       string `json:"rest"`
		Input      string `json:"input"`
		Accept     bool   `json:"accept"`
		Normalized string `json:"normalized"`
		Error      string `json:"error"`
	} `json:"cases"`
}

func loadMediaURLVectors(t *testing.T) mediaURLVectors {
	t.Helper()
	raw, err := os.ReadFile("../../tests/fixtures/media-urls.json")
	if err != nil {
		t.Fatalf("shared vector file: %v", err)
	}
	var vectors mediaURLVectors
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatalf("shared vector file: %v", err)
	}
	if len(vectors.Cases) < 40 {
		t.Fatalf("vector file has %d cases; expected the full divergent set", len(vectors.Cases))
	}
	return vectors
}

// TestUploadMatchesSharedVectors pins Upload to the vector file. Every case also
// checks that the uploads/rest values in the file are the ones this package
// derives from home, because the admin page renders exactly those.
func TestUploadMatchesSharedVectors(t *testing.T) {
	vectors := loadMediaURLVectors(t)
	accepted := 0
	for _, tc := range vectors.Cases {
		t.Run(tc.Name, func(t *testing.T) {
			root, err := url.Parse(tc.Home)
			if err != nil {
				t.Fatalf("home %q: %v", tc.Home, err)
			}
			prefix := strings.TrimRight(root.Path, "/")
			if tc.Uploads != prefix+"/wp-content/uploads/" || tc.Rest != prefix+"/wp-json/wp/v2/media" {
				t.Fatalf("vector layout %q/%q does not match home %q", tc.Uploads, tc.Rest, tc.Home)
			}
			got, err := Upload(tc.Input, tc.Home)
			if tc.Accept {
				accepted++
				if err != nil {
					t.Fatalf("Upload(%q) = error %v, want %q", tc.Input, err, tc.Normalized)
				}
				if got != tc.Normalized {
					t.Fatalf("Upload(%q) = %q, want %q", tc.Input, got, tc.Normalized)
				}
				// The normalized value must be accepted again unchanged: the
				// browser stores it and re-validates on the next save.
				again, err := Upload(got, tc.Home)
				if err != nil || again != got {
					t.Fatalf("Upload(%q) is not stable: %q, %v", got, again, err)
				}
				return
			}
			if err == nil {
				t.Fatalf("Upload(%q) = %q, want a rejection", tc.Input, got)
			}
			if tc.Error != "" && err.Error() != tc.Error {
				t.Fatalf("Upload(%q) error %q, want %q", tc.Input, err.Error(), tc.Error)
			}
		})
	}
	if accepted != 11 {
		t.Fatalf("vector file has %d accepted cases; the accepted set changed unexpectedly", accepted)
	}
}

// TestUploadRejectsWhitespaceAndControlCharacters is the regression guard for the
// divergence the auditor found: a browser URL parser strips tabs/newlines and
// turns an escaped space into a space, so the Go side must refuse both instead of
// storing something the visitor's browser would resolve differently.
func TestUploadRejectsWhitespaceAndControlCharacters(t *testing.T) {
	home := "https://example.test"
	for _, input := range []string{
		"/wp-content/uploads/icon%20192.png",
		"/wp-content/uploads/icon 192.png",
		"/wp-content/uploads/icon%09tab.png",
		"/wp-content/uploads/icon%0Anl.png",
		"/wp-content/uploads/icon\ttab.png",
		"/wp-content/uploads/icon.png\n",
		"/wp-content/uploads/a%00.png",
		"/wp-content/uploads/a%01.png",
		"/wp-content/uploads/icon\u00a0nbsp.png",
	} {
		if got, err := Upload(input, home); err == nil {
			t.Errorf("Upload(%q) = %q, want a rejection", input, got)
		}
	}
}
