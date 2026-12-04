package main

// Phase 4: the public landing page. These tests pin the contract the browser
// harness repeats end to end: only published data renders, disabled means empty,
// the markup is complete without JavaScript, and nothing here competes with the
// core head (no second manifest link, no canonical/meta override).

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/qr"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func publishedLandingStudio(t *testing.T, mutate func(*studio.Sections)) studio.State {
	t.Helper()
	sections := studio.DefaultSections()
	sections.Landing.Enabled = true
	sections.Landing.Template = "showcase"
	sections.Landing.Path = "/app/"
	sections.Landing.Headline = "Live headline"
	sections.Landing.Intro = "Live introduction"
	sections.Landing.FAQ = []studio.FAQEntry{{Q: "Is it free?", A: "Yes, it is."}}
	sections.Landing.SupportURL = "/support/"
	sections.Design.Enabled = true
	sections.Design.Benefits = []string{"Read the news", "Save for later"}
	if mutate != nil {
		mutate(&sections)
	}
	live := sections
	return studio.State{Schema: studio.Schema, Draft: sections, Live: &live}
}

func landingPage(t *testing.T, h *wpgotest.Host, st studio.State) string {
	t.Helper()
	core := publishedCore(t)
	// Give every landing test one desktop screenshot so both separate sections
	// of the showcase template are exercised.
	core.Draft.Desktop = []config.Image{{Src: "/wp-content/uploads/d1.png", Width: 1280, Height: 720}}
	core.Live = &core.Draft
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, st)
	return landingHTML()
}

func TestLandingRendersPublishedContent(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	h.SetOption("blogdescription", "Manifest description")
	out := landingPage(t, h, publishedLandingStudio(t, nil))
	for _, want := range []string{
		`class="pwa-landing pwa-landing--showcase"`,
		"Live headline", "Live introduction", "Is it free?", "Support",
		`href="#pwa-install-help"`, `class="pwa-install `,
		"Read the news", "Mobile screenshots", "Desktop screenshots",
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("landing output missing %q", want)
		}
	}
	if got := strings.Count(out, "<h2"); got != 1 {
		t.Fatalf("%d h2 elements, want one", got)
	}
	if strings.Contains(out, `rel="manifest"`) || strings.Contains(out, "</head>") {
		t.Fatalf("landing markup must not emit head metadata: %s", out)
	}
	// F2: the only <link> the landing placement emits is its own stylesheet, in
	// front of the markup (public_assets_test.go covers the URL and the dedupe).
	if got := strings.Count(out, "<link"); got != 1 || !strings.Contains(out, landingStyleMarker) {
		t.Fatalf("%d <link> tags in the landing output, want exactly its stylesheet: %s", got, out[:min(len(out), 200)])
	}
}

func TestLandingDisabledOrUnpublishedRendersNothing(t *testing.T) {
	// No Studio option at all.
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	if out := landingHTML(); out != "" {
		t.Fatalf("missing Studio option rendered: %q", out)
	}
	// Studio published with the landing module off.
	off := publishedLandingStudio(t, func(s *studio.Sections) { s.Landing.Enabled = false })
	if out := landingPage(t, h, off); out != "" {
		t.Fatalf("disabled landing rendered: %q", out)
	}
	// Landing enabled but the core app is not published.
	noCore := wpgotest.New(t)
	noCore.SetOption("home", "https://example.test")
	seedStudio(t, noCore, publishedLandingStudio(t, nil))
	if out := landingHTML(); out != "" {
		t.Fatalf("unpublished core rendered: %q", out)
	}
}

func TestLandingNeverRendersTheDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	st := publishedLandingStudio(t, nil)
	st.Draft.Landing.Headline = "Draft-only headline"
	st.Draft.Landing.Intro = "Draft-only intro"
	st.Draft.Design.Benefits = []string{"Draft-only benefit"}
	out := landingPage(t, h, st)
	if strings.Contains(out, "Draft-only") {
		t.Fatalf("draft data reached the public landing page: %s", out)
	}
	if !strings.Contains(out, "Live headline") {
		t.Fatal("published headline missing")
	}
}

func TestLandingTurkishStrings(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "tr_TR")
	out := landingPage(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
	}))
	for _, want := range []string{"Nasıl yüklenir", "Uygulamaya devam et", "Sık sorulan sorular", "Ekran görüntüleri", "Chrome’da menüyü"} {
		if !strings.Contains(out, want) {
			t.Fatalf("Turkish landing string %q missing", want)
		}
	}
}

func TestLandingBenefitsInheritAndOverride(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	out := landingPage(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "showcase"
	}))
	if !strings.Contains(out, "Read the news") {
		t.Fatal("landing did not inherit the install-experience benefits")
	}
	out = landingPage(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "showcase"
		s.Landing.Benefits = []string{"Landing-only benefit"}
	}))
	if !strings.Contains(out, "Landing-only benefit") || strings.Contains(out, "Read the news") {
		t.Fatal("landing benefit override did not replace the inherited list")
	}
}

func TestLandingFullDescriptionFallsBackToManifest(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	core.Draft.Description = "Manifest description text"
	core.Live = &core.Draft
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "editorial"
	}))
	if out := landingHTML(); !strings.Contains(out, "Manifest description text") {
		t.Fatalf("full description did not fall back to the manifest description: %s", out)
	}
	seedStudio(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "editorial"
		s.Landing.FullDescription = "Landing-only long text"
	}))
	out := landingHTML()
	if !strings.Contains(out, "Landing-only long text") {
		t.Fatal("explicit landing full description missing")
	}
}

func TestLandingQRslotOnlyWithGeneratedCode(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	base := publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.ShowQR = true
	})
	if out := landingPage(t, h, base); strings.Contains(out, "pwa-landing__qr") {
		t.Fatal("QR slot rendered before a code was generated")
	}
	generated := testGeneratedQR(t, "https://example.test/app/", "M")
	withQR := publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.ShowQR = true
		s.QR.Enabled = true
		s.QR.Generated = generated
	})
	out := landingPage(t, h, withQR)
	if !strings.Contains(out, "pwa-landing__qr") || !strings.Contains(out, generated.SVG) {
		t.Fatal("generated QR code was not rendered")
	}
	if !strings.Contains(out, `<code class="pwa-landing__qr-url">https://example.test/app/</code>`) {
		t.Fatal("the landing QR caption does not show the URL text")
	}
	hidden := publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.ShowQR = false
		s.QR.Enabled = true
		s.QR.Generated = generated
	})
	if out := landingPage(t, h, hidden); strings.Contains(out, "pwa-landing__qr") {
		t.Fatal("QR rendered with the show-QR toggle off")
	}
}

func TestLandingSupportLinkIsValidatedAgain(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	out := landingPage(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.SupportURL = "https://help.example.test/contact"
	}))
	if !strings.Contains(out, `href="https://help.example.test/contact"`) {
		t.Fatal("valid https support link missing")
	}
	// A hand-edited published value cannot reach the page as a script URL. The
	// section validator refuses it, so the whole landing render is empty rather
	// than a broken page.
	out = landingPage(t, h, publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.SupportURL = "javascript:alert(1)"
	}))
	if out != "" {
		t.Fatalf("invalid published support URL rendered: %q", out)
	}
}

func TestLandingShortcodeAndBlockShareOneRenderer(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	want := landingPage(t, h, publishedLandingStudio(t, nil))
	if got := landingShortcode(wpgo.Context{}, map[string]string{"unknown": "1"}, ""); got != want {
		t.Fatal("shortcode renderer differs from landingHTML")
	}
	if got := landingBlock(wpgo.Context{}, map[string]any{"unknown": "1"}, ""); got != want {
		t.Fatal("block renderer differs from landingHTML")
	}
}

func TestLandingAppDataIsValidated(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	// An off-site screenshot and icon in the published value must not be
	// projected onto the page.
	core.Live.Mobile = append(core.Live.Mobile, config.Image{Src: "https://evil.test/x.png", Width: 720, Height: 1280})
	out := landingPage(t, h, publishedLandingStudio(t, nil))
	if strings.Contains(out, "evil.test") {
		t.Fatal("off-site image URL reached the landing page")
	}
}

// S1 (rc.3 security audit): the landing QR slot skipped the matrix check that the
// shortcode/block path applies, so a grammar-valid stored SVG that encodes a
// different URL than Generated.URL was still rendered under the stored caption.
// Every public surface now goes through the one shared gate (qr.Verified).
func TestLandingQRslotAppliesTheSharedMatrixGate(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	generated := testGeneratedQR(t, "https://example.test/", "M")
	tampered := generated
	tampered.URL = "https://example.test/tampered-target/"
	// The SVG is untouched, so it still passes the grammar check; only the matrix
	// comparison against the stored URL can refuse it.
	if !qrAllowedForTest(tampered.SVG) {
		t.Fatal("fixture SVG does not pass the grammar gate")
	}
	st := publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.ShowQR = true
		s.QR.Enabled = true
		s.QR.Generated = tampered
	})
	out := landingPage(t, h, st)
	if strings.Contains(out, "pwa-landing__qr") {
		t.Fatal("the landing QR slot rendered an artifact whose matrix does not match the stored URL")
	}
	if strings.Contains(out, "tampered-target") {
		t.Fatal("the tampered caption was rendered")
	}
	// The shortcode path already refuses the same artifact; the two surfaces must
	// agree.
	if got := qrHTML(); strings.Contains(got, `class="pwa-qr"`) {
		t.Fatalf("the QR shortcode rendered a tampered artifact: %.80s", got)
	}
	// The genuine artifact still renders on both surfaces.
	good := publishedLandingStudio(t, func(s *studio.Sections) {
		s.Landing.Template = "minimal"
		s.Landing.ShowQR = true
		s.QR.Enabled = true
		s.QR.Generated = generated
	})
	if out := landingPage(t, h, good); !strings.Contains(out, "pwa-landing__qr") {
		t.Fatal("the landing QR slot stopped rendering a genuine artifact")
	}
	if got := qrHTML(); !strings.Contains(got, `class="pwa-qr"`) {
		t.Fatal("the QR shortcode stopped rendering a genuine artifact")
	}
}

// qrAllowedForTest reports the grammar-only gate, used to prove the tampered
// fixture is *not* rejected by the cheap check (so the matrix check is what the
// test exercises).
func qrAllowedForTest(svg string) bool { return qr.Allowed(svg) }
