package landing

import (
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/qr"
)

func sample(template string) Data {
	return Data{
		Template: template,
		Headline: "Example App",
		Intro:    "A short introduction.",
		Full:     "A longer description that only the landing page shows.",
		Site: Site{
			Name:        "Example App",
			Description: "Manifest description.",
			Icon:        "/wp-content/uploads/icon.png",
			IconW:       512,
			IconH:       512,
			Start:       "/app/",
			Home:        "https://example.test",
			HomeLabel:   "example.test",
			Install:     "Install app",
			Mobile:      []Shot{{Src: "/wp-content/uploads/mobile.png", Width: 720, Height: 1280, Label: "Home screen"}},
			Desktop:     []Shot{{Src: "/wp-content/uploads/desktop.png", Width: 1280, Height: 720}},
		},
		Benefits:   []string{"Read the news", "Save for later"},
		FAQ:        []FAQ{{Q: "Is it free?", A: "Yes."}},
		SupportURL: "/support/",
		Manual: []ManualStep{
			{Key: "android_chrome", Label: "Android Chrome", Text: "Open the menu and install."},
			{Key: "ios_safari", Label: "iOS Safari", Text: "Share → Add to Home Screen."},
		},
		Strings: Strings("en"),
	}
}

func TestRenderEveryTemplateHasOneHeadingAndOneInstallAction(t *testing.T) {
	for _, template := range Templates {
		out := Render(sample(template))
		if !strings.Contains(out, `class="pwa-landing pwa-landing--`+template+`"`) {
			t.Fatalf("%s: template class missing: %.200s", template, out)
		}
		if got := strings.Count(out, "<h2"); got != 1 {
			t.Fatalf("%s: %d h2 elements, want exactly one (the page title is the theme h1)", template, got)
		}
		if got := strings.Count(out, `class="pwa-install `); got != 1 {
			t.Fatalf("%s: %d install actions, want exactly one", template, got)
		}
		if !strings.Contains(out, `href="#pwa-install-help"`) {
			t.Fatalf("%s: install action does not reuse the rc.2 install link markup", template)
		}
		if !strings.Contains(out, `<details class="pwa-landing__help" id="pwa-install-help">`) {
			t.Fatalf("%s: no-JavaScript install instructions missing", template)
		}
		if !strings.Contains(out, "Continue to the app") {
			t.Fatalf("%s: standalone continue link missing", template)
		}
	}
}

func TestRenderTemplateDifferences(t *testing.T) {
	minimal := Render(sample("minimal"))
	if strings.Contains(minimal, "Read the news") {
		t.Fatal("minimal should not render feature highlights")
	}
	if strings.Contains(minimal, "A longer description") {
		t.Fatal("minimal should not render the long description")
	}
	showcase := Render(sample("showcase"))
	for _, want := range []string{"What you can do", "Read the news", "Mobile screenshots", "Desktop screenshots", "About this app", "A longer description"} {
		if !strings.Contains(showcase, want) {
			t.Fatalf("showcase missing %q", want)
		}
	}
	editorial := Render(sample("editorial"))
	if !strings.Contains(editorial, "A longer description") || !strings.Contains(editorial, "pwa-landing__install--quiet") {
		t.Fatal("editorial is missing its long description or quiet install section")
	}
}

func TestRenderEscapesEveryInterpolatedValue(t *testing.T) {
	d := sample("showcase")
	d.Headline = `<script>alert("h")</script>`
	d.Intro = `<img src=x onerror=alert(1)>`
	d.Full = `"><svg onload=alert(2)>`
	d.Site.Name = `<b>name</b>`
	d.Site.HomeLabel = `<script>home</script>`
	d.Benefits = []string{`<script>benefit</script>`}
	d.FAQ = []FAQ{{Q: `<script>q</script>`, A: `<script>a</script>`}}
	d.Manual = []ManualStep{{Label: `<script>label</script>`, Text: `<script>text</script>`}}
	out := Render(d)
	for _, bad := range []string{"<script>", "<svg onload", "<img src=x", "<b>name"} {
		if strings.Contains(out, bad) {
			t.Fatalf("unescaped %q in output", bad)
		}
	}
	for _, want := range []string{"&lt;script&gt;alert(&#34;h&#34;)&lt;/script&gt;", "&lt;script&gt;benefit&lt;/script&gt;", "&lt;script&gt;q&lt;/script&gt;"} {
		if !strings.Contains(out, want) {
			t.Fatalf("expected escaped %q in output", want)
		}
	}
}

func TestRenderSupportURLCannotBecomeScript(t *testing.T) {
	for _, bad := range []string{"javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "//evil.test/x", "http://evil.test/", "mailto:a@b.test?subject=x"} {
		d := sample("minimal")
		d.SupportURL = bad
		if strings.Contains(Render(d), "pwa-landing__support") {
			t.Fatalf("unsafe support URL %q was rendered", bad)
		}
	}
	for _, good := range []string{"https://help.example.test/contact", "/support/", "mailto:support@example.test", "https://example.test/support?x=1"} {
		d := sample("minimal")
		d.SupportURL = good
		if !strings.Contains(Render(d), `class="pwa-landing__support"`) {
			t.Fatalf("safe support URL %q was dropped", good)
		}
	}
}

func TestRenderSupportURLSameOriginHTTP(t *testing.T) {
	d := sample("minimal")
	d.Site.Home = "http://example.test"
	d.SupportURL = "http://example.test/support/"
	if !strings.Contains(Render(d), `class="pwa-landing__support"`) {
		t.Fatal("same-origin http support link was dropped for an http site")
	}
	d.SupportURL = "http://evil.test/support/"
	if strings.Contains(Render(d), "pwa-landing__support") {
		t.Fatal("external http support link was rendered")
	}
}

func TestRenderScreenshotAttributes(t *testing.T) {
	out := Render(sample("minimal"))
	for _, want := range []string{
		`width="720" height="1280" loading="lazy" decoding="async"`,
		`width="1280" height="720" loading="lazy" decoding="async"`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("screenshot attributes missing: %q", want)
		}
	}
	// An invalid source or size is dropped instead of producing a broken image.
	d := sample("minimal")
	d.Site.Mobile = append(d.Site.Mobile, Shot{Src: "javascript:alert(1)", Width: 720, Height: 1280})
	d.Site.Mobile = append(d.Site.Mobile, Shot{Src: "/ok.png", Width: 0, Height: 0})
	out = Render(d)
	if strings.Contains(out, "javascript:") || strings.Contains(out, `src="/ok.png"`) {
		t.Fatalf("invalid screenshot rendered: %s", out)
	}
}

func TestRenderTurkishStrings(t *testing.T) {
	d := sample("minimal")
	d.Strings = Strings("tr_TR")
	d.Manual = []ManualStep{{Key: "android_chrome", Label: PlatformLabels("tr")["android_chrome"], Text: "Menüyü açın."}}
	out := Render(d)
	for _, want := range []string{"Nasıl yüklenir", "Uygulamaya devam et", "Android Chrome", "Menüyü açın.", "Sık sorulan sorular"} {
		if !strings.Contains(out, want) {
			t.Fatalf("Turkish string %q missing", want)
		}
	}
}

func TestRenderQRSlot(t *testing.T) {
	d := sample("minimal")
	d.ShowQR = true
	if strings.Contains(Render(d), "pwa-landing__qr") {
		t.Fatal("QR slot rendered without a generated code")
	}
	generated, err := qr.Render("https://example.test/app/", qr.M, qr.Options{FG: "#000000", BG: "#ffffff", Margin: 4, Label: "https://example.test/app/"})
	if err != nil {
		t.Fatalf("generating the fixture QR failed: %v", err)
	}
	d.QR, d.QRURL = generated, "https://example.test/app/"
	d.QRLevel = "M"
	out := Render(d)
	if !strings.Contains(out, "pwa-landing__qr") || !strings.Contains(out, generated) {
		t.Fatal("generated QR code was not rendered")
	}
	if !strings.Contains(out, `<code class="pwa-landing__qr-url">https://example.test/app/</code>`) {
		t.Fatal("the QR caption does not show the URL text")
	}
	// Foreign markup that merely looks like an SVG is dropped: the renderer only
	// accepts the generator grammar.
	for _, foreign := range []string{
		`<svg><script>alert(1)</script></svg>`,
		`<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`,
		strings.Replace(generated, `<rect width=`, `<rect onload="alert(1)" width=`, 1),
		strings.Replace(generated, `<path fill="#000000"`, `<image href="https://evil.test/x.png"/><path fill="#000000"`, 1),
	} {
		d.QR = foreign
		if strings.Contains(Render(d), "pwa-landing__qr") {
			t.Fatalf("unsafe QR markup was rendered: %.60s", foreign)
		}
	}
	// S1: a grammar-valid artifact that encodes a different URL than the caption
	// is refused by the matrix gate; the same gate the shortcode path uses.
	d.QR = generated
	for _, tampered := range []struct{ url, level string }{
		{"https://example.test/tampered-target/", "M"},
		{"https://example.test/app/", "H"},
	} {
		d.QRURL, d.QRLevel = tampered.url, tampered.level
		if strings.Contains(Render(d), "pwa-landing__qr") {
			t.Fatalf("tampered QR (%s, level %s) was rendered", tampered.url, tampered.level)
		}
	}
}

func TestRenderUnknownTemplateFallsBackToMinimal(t *testing.T) {
	d := sample("magazine")
	out := Render(d)
	if !strings.Contains(out, "pwa-landing--minimal") {
		t.Fatal("unknown template did not fall back to minimal")
	}
}
