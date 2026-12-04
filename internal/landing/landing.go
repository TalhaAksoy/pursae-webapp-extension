// Package landing renders the public App Landing Page (Phase 4, spec module 3).
//
// The renderer is deliberately server-side and dependency-free: a landing page
// must be readable without JavaScript, and the published data it uses is
// validated before it reaches this package (internal/studio/Validate). Every
// interpolated value is escaped here as well, so a hand-edited option can never
// inject markup even if a future caller forgets a check.
//
// The markup is semantic and readable without its stylesheet: the landing
// stylesheet is lazy-loaded by install.js only when .pwa-landing exists, so a
// page without a landing page requests exactly the rc.2 assets.
//
// Scope of this package: HTML only. It never reads storage, never decides
// whether the module is enabled and never touches posts. main.go builds Data
// from the PUBLISHED core configuration and the PUBLISHED Studio landing
// section; a draft change therefore cannot leak into a public page
// (docs/studio/ARCHITECTURE.md §3/R1).
package landing

import (
	"html"
	"net/url"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/qr"
)

// Template names. They are the same allow-list the Studio validator accepts.
var Templates = []string{"minimal", "showcase", "editorial"}

// ManualOrder is the order the platform instructions are rendered in. It is
// also the key set of the JS manual table (studioStrings.Manual), so the server
// and the browser show the same steps in the same order.
var ManualOrder = []string{"android_chrome", "samsung_internet", "desktop_chrome", "edge", "ios_safari", "mac_safari", "firefox", "other"}

// Site is the published application data, projected from the published core
// configuration. Empty fields are omitted from the render.
type Site struct {
	Name        string
	Description string
	Icon        string
	IconW       int
	IconH       int
	Start       string
	Home        string
	HomeLabel   string
	Install     string
	Mobile      []Shot
	Desktop     []Shot
}

type Shot struct {
	Src    string
	Width  int
	Height int
	Label  string
}

type FAQ struct {
	Q string
	A string
}

// ManualStep is one already-localized platform instruction. Go is the single
// source: main.go fills it from publicStrings().Manual, the same map the JS
// manual dialog receives, so the two can never drift apart.
type ManualStep struct {
	Key   string
	Label string
	Text  string
}

// Data is one complete landing render. Draft data is never passed here.
type Data struct {
	Template   string
	Headline   string
	Intro      string
	Full       string
	Site       Site
	Benefits   []string
	FAQ        []FAQ
	SupportURL string
	QR         string
	// QRURL is the URL the published code encodes. It is rendered as escaped
	// text in the caption, so the same destination is readable without a camera.
	QRURL string
	// QRLevel is the stored error-correction level of QR; it is part of the
	// verification gate (the matrix depends on it), never rendered.
	QRLevel string
	Manual  []ManualStep
	Strings Text
	// ShowQR gates the Phase 5 slot. When false (or QR is empty) nothing renders.
	ShowQR bool
	// SiteBase is the site's path prefix ("/" or "/sub/"), used to keep every
	// internal link on the same origin. Empty is treated as "/".
	SiteBase string
}

// Text is the landing-specific EN/TR catalogue. Platform steps live in the
// shared manual table instead (see ManualStep).
type Text struct {
	Install        string
	InstallSection string
	Continue       string
	Home           string
	HelpSummary    string
	HelpIntro      string
	Screenshots    string
	MobileShots    string
	DesktopShots   string
	Benefits       string
	About          string
	FAQ            string
	Support        string
	ScanToOpen     string
	NoShots        string
}

// Strings returns the EN or TR catalogue for lang. The check mirrors the host
// language detection used by main.go (a tr* tag means Turkish).
func Strings(lang string) Text {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(lang)), "tr") {
		return Text{
			Install:        "Uygulamayı yükle",
			InstallSection: "Uygulamayı edinin",
			Continue:       "Uygulamaya devam et",
			Home:           "Siteyi ziyaret et",
			HelpSummary:    "Nasıl yüklenir",
			HelpIntro:      "Tarayıcınızın menüsündeki yükleme seçeneğini kullanın. Bu sayfa hiçbir zaman kendiliğinden bir yükleme penceresi açmaz.",
			Screenshots:    "Ekran görüntüleri",
			MobileShots:    "Mobil ekran görüntüleri",
			DesktopShots:   "Masaüstü ekran görüntüleri",
			Benefits:       "Neler yapabilirsiniz",
			About:          "Uygulama hakkında",
			FAQ:            "Sık sorulan sorular",
			Support:        "Destek",
			ScanToOpen:     "Uygulamayı açmak için bu kodu okutun",
			NoShots:        "Henüz ekran görüntüsü eklenmedi.",
		}
	}
	return Text{
		Install:        "Install app",
		InstallSection: "Get the app",
		Continue:       "Continue to the app",
		Home:           "Visit the website",
		HelpSummary:    "How to install",
		HelpIntro:      "Use the install option in your browser menu. This page never opens an install prompt on its own.",
		Screenshots:    "Screenshots",
		MobileShots:    "Mobile screenshots",
		DesktopShots:   "Desktop screenshots",
		Benefits:       "What you can do",
		About:          "About this app",
		FAQ:            "Frequently asked questions",
		Support:        "Support",
		ScanToOpen:     "Scan this code to open the app",
		NoShots:        "No screenshots have been added yet.",
	}
}

// PlatformLabels is the EN/TR label for one manual-table key.
func PlatformLabels(lang string) map[string]string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(lang)), "tr") {
		return map[string]string{
			"android_chrome":   "Android Chrome",
			"samsung_internet": "Samsung Internet",
			"desktop_chrome":   "Masaüstü Chrome",
			"edge":             "Microsoft Edge",
			"ios_safari":       "iOS Safari",
			"mac_safari":       "macOS Safari",
			"firefox":          "Firefox",
			"other":            "Diğer tarayıcılar",
		}
	}
	return map[string]string{
		"android_chrome":   "Android Chrome",
		"samsung_internet": "Samsung Internet",
		"desktop_chrome":   "Desktop Chrome",
		"edge":             "Microsoft Edge",
		"ios_safari":       "iOS Safari",
		"mac_safari":       "macOS Safari",
		"firefox":          "Firefox",
		"other":            "Other browsers",
	}
}

func allowedTemplate(t string) bool {
	for _, value := range Templates {
		if value == t {
			return true
		}
	}
	return false
}

func esc(s string) string { return html.EscapeString(s) }

// safeAsset accepts only a same-site absolute path (the values main.go already
// normalized with config.Upload). It refuses schemes, protocol-relative URLs
// and control characters so an attribute can never become an external fetch.
func safeAsset(raw string) string {
	if raw == "" || !strings.HasPrefix(raw, "/") || strings.HasPrefix(raw, "//") || strings.ContainsAny(raw, "\r\n\t\\") {
		return ""
	}
	return raw
}

// safeSupport re-validates the support link with the shared rule. The admin and
// the Studio validator already checked it; this is the last line of defence.
func safeSupport(raw, home string) string {
	if raw == "" || !config.SupportURL(raw, home) {
		return ""
	}
	return raw
}

func safeStart(raw string) string {
	if raw == "" || !config.Internal(raw) {
		return ""
	}
	return raw
}

func shots(list []Shot) []Shot {
	out := make([]Shot, 0, len(list))
	for _, shot := range list {
		if safeAsset(shot.Src) == "" || shot.Width <= 0 || shot.Height <= 0 {
			continue
		}
		out = append(out, shot)
	}
	return out
}

// Render returns the landing markup for one template. An unknown template falls
// back to minimal; "disabled" is the caller's decision (it returns "" before
// calling Render), so a template is always complete when it is rendered.
func Render(d Data) string {
	template := d.Template
	if !allowedTemplate(template) {
		template = "minimal"
	}
	t := d.Strings
	if t.Install == "" {
		t = Strings("")
	}
	headline := strings.TrimSpace(d.Headline)
	if headline == "" {
		headline = d.Site.Name
	}
	intro := strings.TrimSpace(d.Intro)
	if intro == "" {
		intro = d.Site.Description
	}
	full := strings.TrimSpace(d.Full)
	if full == "" {
		full = intro
	}
	mobile := shots(d.Site.Mobile)
	desktop := shots(d.Site.Desktop)
	home := ""
	if u, err := url.Parse(d.Site.Home); err == nil && u.Host != "" && (u.Scheme == "https" || u.Scheme == "http") {
		home = d.Site.Home
	}
	icon := safeAsset(d.Site.Icon)
	install := strings.TrimSpace(d.Site.Install)
	if install == "" {
		install = t.Install
	}

	var b strings.Builder
	b.WriteString(`<section class="pwa-landing pwa-landing--` + template + `" data-pwa-landing-template="` + template + `" aria-labelledby="pwa-landing-title">`)

	writeHero := func(kind string) {
		b.WriteString(`<div class="pwa-landing__hero pwa-landing__hero--` + kind + `">`)
		if icon != "" {
			b.WriteString(`<img class="pwa-landing__icon" src="` + esc(icon) + `" alt="" width="` + strconv.Itoa(maxInt(d.Site.IconW, 1)) + `" height="` + strconv.Itoa(maxInt(d.Site.IconH, 1)) + `" decoding="async">`)
		}
		b.WriteString(`<div class="pwa-landing__summary"><h2 class="pwa-landing__title" id="pwa-landing-title">` + esc(headline) + `</h2>`)
		if intro != "" {
			b.WriteString(`<p class="pwa-landing__lede">` + esc(intro) + `</p>`)
		}
		if home != "" {
			label := strings.TrimSpace(d.Site.HomeLabel)
			if label == "" {
				label = t.Home
			}
			b.WriteString(`<p class="pwa-landing__meta"><a class="pwa-landing__home" href="` + esc(home) + `">` + esc(label) + `</a></p>`)
		}
		writeInstall := func() {
			b.WriteString(`<div class="pwa-landing__install"><div class="pwa-install-wrap pwa-align-start"><a href="#pwa-install-help" class="pwa-install pwa-large pwa-solid">` + esc(install) + `</a></div>`)
			target := safeStart(d.Site.Start)
			if target == "" {
				target = home
			}
			if target != "" {
				b.WriteString(`<a class="pwa-landing__continue" href="` + esc(target) + `">` + esc(t.Continue) + `</a>`)
			}
			b.WriteString(`</div>`)
		}
		if kind != "editorial" {
			writeInstall()
		}
		b.WriteString(`</div></div>`)
	}

	switch template {
	case "showcase":
		writeHero("showcase")
		if len(d.Benefits) > 0 {
			b.WriteString(`<section class="pwa-landing__benefits" aria-labelledby="pwa-landing-benefits"><h3 id="pwa-landing-benefits">` + esc(t.Benefits) + `</h3><ul>`)
			for _, benefit := range d.Benefits {
				if benefit = strings.TrimSpace(benefit); benefit != "" {
					b.WriteString(`<li>` + esc(benefit) + `</li>`)
				}
			}
			b.WriteString(`</ul></section>`)
		}
		if full != "" && full != intro {
			b.WriteString(`<section class="pwa-landing__about" aria-labelledby="pwa-landing-about"><h3 id="pwa-landing-about">` + esc(t.About) + `</h3><p>` + esc(full) + `</p></section>`)
		}
		if len(mobile) > 0 {
			b.WriteString(`<section class="pwa-landing__shots" aria-labelledby="pwa-landing-mobile"><h3 id="pwa-landing-mobile">` + esc(t.MobileShots) + `</h3>`)
			writeGallery(&b, mobile, "mobile")
			b.WriteString(`</section>`)
		}
		if len(desktop) > 0 {
			b.WriteString(`<section class="pwa-landing__shots" aria-labelledby="pwa-landing-desktop"><h3 id="pwa-landing-desktop">` + esc(t.DesktopShots) + `</h3>`)
			writeGallery(&b, desktop, "desktop")
			b.WriteString(`</section>`)
		}
	case "editorial":
		writeHero("editorial")
		if full != "" {
			b.WriteString(`<section class="pwa-landing__prose" aria-labelledby="pwa-landing-about"><h3 id="pwa-landing-about">` + esc(t.About) + `</h3><p>` + esc(full) + `</p></section>`)
		}
		if len(mobile) > 0 || len(desktop) > 0 {
			b.WriteString(`<section class="pwa-landing__shots" aria-labelledby="pwa-landing-shots"><h3 id="pwa-landing-shots">` + esc(t.Screenshots) + `</h3>`)
			if len(mobile) > 0 {
				writeGallery(&b, mobile, "mobile")
			}
			if len(desktop) > 0 {
				writeGallery(&b, desktop, "desktop")
			}
			b.WriteString(`</section>`)
		}
		b.WriteString(`<section class="pwa-landing__install pwa-landing__install--quiet" aria-labelledby="pwa-landing-install"><h3 id="pwa-landing-install">` + esc(t.InstallSection) + `</h3><div class="pwa-install-wrap pwa-align-start"><a href="#pwa-install-help" class="pwa-install pwa-large pwa-solid">` + esc(install) + `</a></div>`)
		target := safeStart(d.Site.Start)
		if target == "" {
			target = home
		}
		if target != "" {
			b.WriteString(`<a class="pwa-landing__continue" href="` + esc(target) + `">` + esc(t.Continue) + `</a>`)
		}
		b.WriteString(`</section>`)
	default:
		writeHero("minimal")
		if len(mobile) > 0 || len(desktop) > 0 {
			b.WriteString(`<section class="pwa-landing__shots" aria-labelledby="pwa-landing-shots"><h3 id="pwa-landing-shots">` + esc(t.Screenshots) + `</h3>`)
			if len(mobile) > 0 {
				writeGallery(&b, mobile, "mobile")
			}
			if len(desktop) > 0 {
				writeGallery(&b, desktop, "desktop")
			}
			b.WriteString(`</section>`)
		}
	}

	writeHelp(&b, d, t)
	writeFAQ(&b, d, t)
	if support := safeSupport(d.SupportURL, d.Site.Home); support != "" {
		b.WriteString(`<p class="pwa-landing__support"><a href="` + esc(support) + `">` + esc(t.Support) + `</a></p>`)
	}
	if d.ShowQR && safeQR(d) {
		b.WriteString(`<figure class="pwa-landing__qr"><div class="pwa-landing__qr-image">` + d.QR + `</div><figcaption>` + esc(t.ScanToOpen))
		if u := strings.TrimSpace(d.QRURL); u != "" {
			b.WriteString(` <code class="pwa-landing__qr-url">` + esc(u) + `</code>`)
		}
		b.WriteString(`</figcaption></figure>`)
	}
	b.WriteString(`</section>`)
	return b.String()
}

func writeGallery(b *strings.Builder, list []Shot, group string) {
	b.WriteString(`<ul class="pwa-landing__gallery" data-pwa-group="` + group + `">`)
	for _, shot := range list {
		b.WriteString(`<li><img src="` + esc(shot.Src) + `" alt="` + esc(strings.TrimSpace(shot.Label)) + `" width="` + strconv.Itoa(shot.Width) + `" height="` + strconv.Itoa(shot.Height) + `" loading="lazy" decoding="async"></li>`)
	}
	b.WriteString(`</ul>`)
}

// writeHelp is the no-JavaScript fallback: native <details> works without
// script, and the install action's href points at it.
func writeHelp(b *strings.Builder, d Data, t Text) {
	if len(d.Manual) == 0 {
		return
	}
	b.WriteString(`<details class="pwa-landing__help" id="pwa-install-help"><summary>` + esc(t.HelpSummary) + `</summary><p class="pwa-landing__help-intro">` + esc(t.HelpIntro) + `</p><ul>`)
	for _, step := range d.Manual {
		if strings.TrimSpace(step.Text) == "" {
			continue
		}
		b.WriteString(`<li><strong>` + esc(step.Label) + `</strong> <span>` + esc(step.Text) + `</span></li>`)
	}
	b.WriteString(`</ul></details>`)
}

func writeFAQ(b *strings.Builder, d Data, t Text) {
	if len(d.FAQ) == 0 {
		return
	}
	b.WriteString(`<section class="pwa-landing__faq" aria-labelledby="pwa-landing-faq"><h3 id="pwa-landing-faq">` + esc(t.FAQ) + `</h3>`)
	for _, entry := range d.FAQ {
		if strings.TrimSpace(entry.Q) == "" || strings.TrimSpace(entry.A) == "" {
			continue
		}
		b.WriteString(`<details><summary>` + esc(entry.Q) + `</summary><p>` + esc(entry.A) + `</p></details>`)
	}
	b.WriteString(`</section>`)
}

// safeQR only accepts the Go-generated SVG the Studio QR module stores, and only
// when it still encodes the stored URL at the stored level. The value is inlined
// as markup, so it goes through the same shared gate as the
// shortcode/block/widget path (qr.Verified: generator grammar plus matrix)
// instead of a "looks harmless" heuristic; anything else renders nothing.
func safeQR(d Data) bool { return qr.Verified(d.QR, d.QRURL, d.QRLevel) }

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
