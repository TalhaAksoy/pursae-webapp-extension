package main

// Phase 5: the QR Code Generator (spec module 4, ARCHITECTURE §3/R3, §10.6).
//
// The encoder is vendored (internal/qr, rsc.io/qr v0.2.0) and the SVG is built
// only by internal/qr from the module matrix. Nothing here runs on a visitor
// request except reading the already published artifact: the code is generated
// exactly once per publish (and once per admin preview), never on demand, and
// never through a third-party service.
//
// Public rendering (shortcode/block, and the landing QR slot) inlines the stored
// SVG only after re-validating it against the generator's own grammar and
// matrix (qr.Allowed + qr.Verify). A value that does not match renders nothing,
// so a hand-edited option can never inject markup into a public page.

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/qr"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

// qrStep is the admin tab index of the QR module. The rc.2 tabs (0-5) and the
// Phase 2-4 Studio tabs (6-8) keep their numbers.
const qrStep = 9

var (
	errQRHome   = errors.New("the site address is not a usable http(s) URL")
	errQRTarget = errors.New("the QR target could not be resolved")
)

// qrOrigin returns the ASCII origin of the trusted site setting and its path
// prefix ("/sub" for a subdirectory install, "" otherwise).
//
// Internationalised hosts are converted to Punycode (internal/qr.ASCIIHost) and
// the path is percent-encoded, so the encoded text stays pure ASCII: a QR code
// has no ECI designator here, and decoders that fall back to the QR default
// character set would otherwise return mojibake instead of the URL. Browsers
// resolve the "xn--" form through IDNA, so the code still opens the right site.
func qrOrigin(site string) (origin, prefix string, err error) {
	root, err := url.Parse(site)
	if err != nil || root.Host == "" || root.User != nil || (root.Scheme != "https" && root.Scheme != "http") {
		return "", "", errQRHome
	}
	host, err := qr.ASCIIHost(root.Host)
	if err != nil {
		return "", "", errQRHome
	}
	return root.Scheme + "://" + host, strings.TrimRight(root.EscapedPath(), "/"), nil
}

// qrAbsoluteURL joins the trusted site setting with a validated same-site path.
// The origin comes from the stored site URL (never from the request Host
// header) and the path has already passed config.Internal, so a subdirectory
// install gets its own prefix exactly once: /sub must not become /sub/sub/.
// The path is percent-encoded with the standard URL escaping, which also removes
// spaces and any control-looking byte from the encoded text.
func qrAbsoluteURL(site, path string) (string, error) {
	origin, _, err := qrOrigin(site)
	if err != nil {
		return "", err
	}
	if !config.Internal(path) {
		return "", errQRTarget
	}
	return origin + (&url.URL{Path: path}).EscapedPath(), nil
}

// qrHomeURL is the absolute website home: origin + base path + "/".
func qrHomeURL(site string) (string, error) {
	origin, prefix, err := qrOrigin(site)
	if err != nil {
		return "", err
	}
	return origin + prefix + "/", nil
}

// qrTargetURL resolves what the published code encodes:
//
//   - target=home    → the absolute website home;
//   - target=landing → the published landing page URL, but only when the landing
//     module is enabled and itself valid. Otherwise the home URL is used and
//     fallback is true, because a QR code must never point at a page that is not
//     published (the admin shows a notice saying so either way).
//   - target=page    → the administrator's own same-site page path (RC.5 S5). The
//     path must pass the shared path rule; an invalid one is an ERROR, never a
//     silent fallback, so the server cannot write a code for an address it does
//     not stand behind. Whether the page really answers 200 without a redirect is
//     verified in the administrator's browser (assets/js/admin-live-check.js),
//     exactly like the landing destination, because the plugin has no posts:read.
func qrTargetURL(q studio.QR, sections studio.Sections, site string) (targetURL string, fallback bool, err error) {
	homeURL, err := qrHomeURL(site)
	if err != nil {
		return "", false, err
	}
	switch q.Target {
	case "page":
		if !studio.ValidQRPagePath(q.PagePath) {
			return "", false, errQRTarget
		}
		pageURL, err := qrAbsoluteURL(site, q.PagePath)
		if err != nil || pageURL == "" {
			return "", false, errQRTarget
		}
		return pageURL, false, nil
	case "landing":
		landing := sections.Landing
		if !landing.Enabled || len(studio.ValidateLanding(landing, site)) > 0 {
			return homeURL, true, nil
		}
		pageURL, err := qrAbsoluteURL(site, landing.Path)
		if err != nil || pageURL == "" {
			return homeURL, true, nil
		}
		return pageURL, false, nil
	}
	return homeURL, false, nil
}

// generateQR produces the published artifact for one Studio section set. It is
// the only place that encodes a QR code; it runs at publish and for the admin
// draft preview, never on a visitor request.
func generateQR(sections studio.Sections, site string) (studio.Generated, error) {
	q := sections.QR
	if !q.Enabled {
		return studio.Generated{}, nil
	}
	targetURL, fallback, err := qrTargetURL(q, sections, site)
	if err != nil {
		return studio.Generated{}, err
	}
	level, err := qr.ParseLevel(q.Level)
	if err != nil {
		return studio.Generated{}, err
	}
	// A logo forces level H even for a hand-edited value: the reserved square
	// has to sit on the highest redundancy. Normalize repairs this on save; this
	// is the generator's own guarantee.
	if q.Logo {
		level = qr.H
	}
	margin := q.Margin
	if margin == 0 {
		margin = qr.MinMargin
	}
	svg, err := qr.Render(targetURL, level, qr.Options{FG: q.FG, BG: q.BG, Margin: margin, Logo: q.Logo, Label: targetURL})
	if err != nil {
		return studio.Generated{}, err
	}
	if err := qr.Verify(svg, targetURL, level); err != nil {
		return studio.Generated{}, err
	}
	home, err := qrHomeURL(site)
	if err != nil {
		return studio.Generated{}, err
	}
	return studio.Generated{
		URL: targetURL, SVG: svg, Size: q.Size, Level: qr.LevelName(level),
		Margin: margin, Home: strings.TrimRight(home, "/"), Logo: q.Logo, Fallback: fallback,
	}, nil
}

// publishedQRHTML renders one published QR section, or "" when nothing may be
// shown. Every gate is repeated here because this string is inlined as markup:
// the module must be enabled, the artifact must match the generator grammar and
// must still encode the stored URL at the stored level.
func publishedQRHTML(q studio.QR) string {
	if !q.Enabled {
		return ""
	}
	g := q.Generated
	// One shared gate (grammar + matrix) for every public QR surface, including
	// the landing QR slot (internal/qr.Verified).
	if !qr.Verified(g.SVG, g.URL, g.Level) {
		return ""
	}
	caption := langs("Scan this code to open the app", "Uygulamayı açmak için bu kodu okutun")
	return `<figure class="pwa-qr"><div class="pwa-qr__image">` + g.SVG + `</div>` +
		`<figcaption class="pwa-qr__caption">` + esc(caption) + ` <code class="pwa-qr__url">` + esc(g.URL) + `</code></figcaption></figure>`
}

// qrHTML renders the published QR for the shortcode, block and builder widget.
// The QR stylesheet is emitted immediately before the figure and at most once
// per page render, so the code is styled on its first paint (public_assets.go).
func qrHTML() string {
	live, _, ok := publishedStudio()
	if !ok {
		return ""
	}
	figure := publishedQRHTML(live.QR)
	if figure == "" {
		return ""
	}
	return publicStyleTag("qr.css", "data-pwa-qr-css") + figure
}

// qrShortcode is the shortcode callback. Attributes are deliberately ignored:
// the QR code is configured in the Studio tab, not per placement.
func qrShortcode(_ wpgo.Context, _ map[string]string, _ string) string { return qrHTML() }

// qrBlock is the shared renderer for the editor block and the builder widget.
func qrBlock(_ wpgo.Context, _ map[string]any, _ string) string { return qrHTML() }

// draftQRPreview renders the administrator's unsaved draft settings with the
// same Go generator the publish path uses. It returns the SVG, the target URL,
// the fallback flag and a human-readable problem when the draft cannot be
// encoded (the QR tab then shows the message instead of a preview).
func draftQRPreview(sections studio.Sections, site string) (svg, targetURL string, fallback bool, problem string) {
	g, err := generateQR(sections, site)
	if err != nil {
		return "", "", false, qrProblem(err)
	}
	return g.SVG, g.URL, g.Fallback, ""
}

// qrProblem turns a generator error into an EN/TR sentence the admin can read.
func qrProblem(err error) string {
	switch {
	case errors.Is(err, qr.ErrLogoLevel), errors.Is(err, qr.ErrLogoSmall):
		return langs("The logo needs error correction level H.", "Logo için H hata düzeltme düzeyi gerekir.")
	case errors.Is(err, qr.ErrColor):
		return langs("Use two different #rrggbb colours.", "İki farklı #rrggbb rengi kullanın.")
	case errors.Is(err, qr.ErrMargin):
		return langs("The quiet zone must be 4 to 10 modules.", "Sessiz alan 4–10 modül olmalı.")
	case errors.Is(err, qr.ErrTooLarge):
		return langs("This address needs more than the 8 KiB stored limit at the selected level. Shorten the landing page path or choose a lower error correction level.", "Bu adres seçilen düzeyde 8 KiB saklama sınırını aşıyor. Açılış sayfası yolunu kısaltın veya daha düşük bir hata düzeltme düzeyi seçin.")
	case errors.Is(err, qr.ErrMatrix):
		return langs("The generated code could not be verified; publish again.", "Oluşturulan kod doğrulanamadı; yeniden yayımlayın.")
	case errors.Is(err, qr.ErrHost):
		return langs("The site address contains a host name that cannot be written in ASCII.", "Site adresi ASCII ile yazılamayan bir alan adı içeriyor.")
	case errors.Is(err, errQRHome), errors.Is(err, errQRTarget):
		return langs("The site address or the landing page path is not usable.", "Site adresi veya açılış sayfası yolu kullanılamıyor.")
	}
	if err != nil && strings.Contains(err.Error(), "too long") {
		return langs("This URL is too long for the selected error correction level. Choose a lower level.", "Bu adres seçilen hata düzeltme düzeyi için çok uzun. Daha düşük bir düzey seçin.")
	}
	return fmt.Sprintf(langs("The QR code could not be generated: %v", "QR kod oluşturulamadı: %v"), err)
}
