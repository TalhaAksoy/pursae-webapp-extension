package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/url"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

// readOption/writeOption are function variables so tests can inject a failing
// writer without a live host (see publish.go).
var readOption = wpgo.GetOption
var writeOption = wpgo.UpdateOption

// loadStudio reads the Studio option tolerantly: a missing option is the
// documented all-off default, an unreadable value (size, JSON, schema) returns
// defaults plus an error. Callers must not overwrite the stored raw value just
// because it could not be read (ARCHITECTURE §3/R4).
func loadStudio() (studio.State, error) {
	raw, found, err := readOption(studio.OptionKey)
	if err != nil {
		return studio.Defaults(), err
	}
	if !found {
		return studio.Defaults(), nil
	}
	return studio.Decode(raw)
}

// studioRevision is the Studio counterpart of stateRevision: a digest of the
// stored value that detects a form rendered before the value changed.
func studioRevision(s studio.State) string {
	raw, _ := json.Marshal(s)
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:])
}

// studioPayload is the public-safe projection that reaches the browser. Only
// published fields appear; draft data and generated private artwork never do.
type studioShot struct {
	Src    string `json:"src"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Label  string `json:"label,omitempty"`
}

type studioApp struct {
	Name        string `json:"name"`
	ShortName   string `json:"short_name"`
	Description string `json:"description,omitempty"`
	Icon        string `json:"icon,omitempty"`
	Origin      string `json:"origin,omitempty"`
	Screenshots struct {
		Narrow []studioShot `json:"narrow"`
		Wide   []studioShot `json:"wide"`
	} `json:"screenshots"`
}

type studioStrings struct {
	Install     string `json:"install"`
	NotNow      string `json:"not_now"`
	Close       string `json:"close"`
	Title       string `json:"title"`
	Benefits    string `json:"benefits"`
	Screenshots string `json:"screenshots"`
	ManualTitle string `json:"manual_title"`
	Unsupported string `json:"unsupported"`
	ViaBrowser  string `json:"via_browser"`
	Installed   string `json:"installed"`
	PrevShot    string `json:"prev_screenshot"`
	NextShot    string `json:"next_screenshot"`
	// Phase 6 promotion strings. The message is the honest default copy the
	// promotion uses when the administrator leaves the optional message empty.
	PromotionMessage string            `json:"promotion_message"`
	Later            string            `json:"later"`
	Never            string            `json:"never"`
	Details          string            `json:"details"`
	DismissChoices   string            `json:"dismiss_choices"`
	Manual           map[string]string `json:"manual"`
}

type studioPayload struct {
	Version int `json:"v"`
	// Base is the site base path ("" for the site root), so the browser can
	// match the include/exclude and hard-exclusion paths relative to the site
	// root of a subdirectory install (ARCHITECTURE §10.5).
	Base      string           `json:"base"`
	Design    studio.Design    `json:"design"`
	Promotion studio.Promotion `json:"promotion"`
	App       studioApp        `json:"app"`
	Strings   studioStrings    `json:"strings"`
}

// manualStrings is the single source of the per-platform install instructions:
// the public JSON island and the server-rendered landing page both read it. The
// browser never invents its own wording.
func manualStrings() map[string]string {
	manual := func(en, turkish string) string { return wpgo.T(locale(en, turkish)) }
	return map[string]string{
		"android_chrome":   manual(`In Chrome, open the menu (⋮) and choose "Add to Home screen" or "Install app".`, `Chrome’da menüyü (⋮) açıp "Ana ekrana ekle" veya "Uygulamayı yükle" seçeneğini kullanın.`),
		"samsung_internet": manual(`In Samsung Internet, open the menu and choose "Add page to" → "Home screen".`, `Samsung Internet’te menüyü açıp "Sayfayı ekle" → "Ana ekran" seçeneğini kullanın.`),
		"desktop_chrome":   manual(`Use the install icon in the address bar, or Chrome’s menu → "Install…".`, `Adres çubuğundaki yükleme simgesini veya Chrome menüsü → "Yükle…" seçeneğini kullanın.`),
		"edge":             manual(`Use the install icon in the address bar, or Edge’s menu → "Apps" → "Install this site as an app".`, `Adres çubuğundaki yükleme simgesini veya Edge menüsü → "Uygulamalar" → "Bu siteyi uygulama olarak yükle" seçeneğini kullanın.`),
		"ios_safari":       manual(`In Safari, tap Share, then "Add to Home Screen" and confirm. Safari cannot open this dialog for you.`, `Safari’de Paylaş’a dokunup "Ana Ekrana Ekle" seçeneğini kullanın ve onaylayın. Safari bu pencereyi sizin yerinize açamaz.`),
		"mac_safari":       manual(`In supported Safari versions, choose File → "Add to Dock".`, `Destekleyen Safari sürümlerinde Dosya → "Dock’a Ekle" seçeneğini kullanın.`),
		"firefox":          manual(`Firefox does not install websites here; bookmark the page or use a Chromium browser.`, `Firefox burada web sitelerini yüklemez; sayfayı yer imlerine ekleyin veya Chromium tabanlı bir tarayıcı kullanın.`),
		"other":            manual(`Open your browser menu and look for an install or "Add to Home screen" option.`, `Tarayıcı menünüzü açıp yükleme veya "Ana ekrana ekle" seçeneğini arayın.`),
	}
}

// publicStrings holds the public UI catalogue in the site language. The values
// still go through wpgo.T so a translation plugin can override them; the
// browser receives exactly one localised set (ARCHITECTURE §10.7).
func publicStrings() studioStrings {
	pick := func(en, turkish string) string { return langs(en, turkish) }
	return studioStrings{
		Install:     pick("Install app", "Uygulamayı yükle"),
		NotNow:      pick("Not now", "Şimdi değil"),
		Close:       pick("Close", "Kapat"),
		Title:       pick("Install this app", "Bu uygulamayı yükleyin"),
		Benefits:    pick("What you can do", "Neler yapabilirsiniz"),
		Screenshots: pick("Screenshots", "Ekran görüntüleri"),
		ManualTitle: pick("How to install", "Nasıl yüklenir"),
		Unsupported: pick("Use your browser menu to install this site, if it offers that option.",
			"Tarayıcı menünüzde varsa bu siteyi yüklemek için o seçeneği kullanın."),
		// The custom interface must never look like the browser's own dialog; this
		// label is rendered next to the install action in every template.
		ViaBrowser: pick("Install via your browser", "Tarayıcınız üzerinden yükleyin"),
		Installed:  pick("Installed. Open the app from your home screen or app list.", "Yüklendi. Uygulamayı ana ekranınızdan veya uygulama listesinden açın."),
		PrevShot:   pick("Previous screenshot", "Önceki ekran görüntüsü"),
		NextShot:   pick("Next screenshot", "Sonraki ekran görüntüsü"),
		// Honest, non-manipulative default copy: no countdown, no urgency, no
		// "only today". The administrator may replace it with their own line.
		PromotionMessage: pick("Install this site as an app for quick access.", "Hızlı erişim için bu siteyi uygulama olarak yükleyin."),
		Later:            pick("Later", "Daha sonra"),
		Never:            pick("Don't show again", "Bir daha gösterme"),
		Details:          pick("Details", "Ayrıntılar"),
		DismissChoices:   pick("Dismiss options", "Kapatma seçenekleri"),
		Manual:           manualStrings(),
	}
}

// safeSiteURL returns the validated absolute site origin, or "".
func safeSiteURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	return u.Scheme + "://" + u.Host + strings.TrimRight(u.EscapedPath(), "/")
}

func safeShot(i config.Image, site string) (studioShot, bool) {
	src, err := config.Upload(i.Src, site)
	if err != nil || i.Width < 320 || i.Height < 320 {
		return studioShot{}, false
	}
	if !config.Text(i.Label, 100) {
		i.Label = ""
	}
	return studioShot{Src: src, Width: i.Width, Height: i.Height, Label: i.Label}, true
}

// studioAppData projects the published core configuration into the renderer's
// view model. Every URL passes config.Upload again so a hand-edited option can
// never inject an off-site or data: URL into the public page.
func studioAppData(live config.Config, site string) studioApp {
	app := studioApp{Origin: safeSiteURL(site)}
	app.Name = live.Name
	app.ShortName = live.ShortName
	app.Description = live.Description
	for _, icon := range []config.Image{live.Icon512, live.Icon192, live.Apple} {
		if src, err := config.Upload(icon.Src, site); err == nil && src != "" {
			app.Icon = src
			break
		}
	}
	for _, group := range []struct {
		items []config.Image
		out   *[]studioShot
	}{{live.Mobile, &app.Screenshots.Narrow}, {live.Desktop, &app.Screenshots.Wide}} {
		for _, i := range group.items {
			if shot, ok := safeShot(i, site); ok {
				*group.out = append(*group.out, shot)
			}
		}
	}
	return app
}

// studioHead emits the public JSON island, or "" when nothing may render. The
// island is emitted only from a COMPLETE publication (publishedStudio): a core
// Live value that normalizes and a Studio live copy that belongs to it. A
// half-written publication — the core write succeeded, the Studio write did not,
// or the core was withdrawn while the Studio clear failed — renders nothing, and
// so does a site whose stored Studio value cannot be read. json.Marshal escapes
// <, >, & (and U+2028/U+2029), so the payload can never close the script element
// or inject markup (verified by test). The published design and promotion are
// cleaned and re-validated with the same Normalize/Validate the admin save uses:
// a hand-edited or restored live value that the admin could not have saved (bidi
// controls, a bad colour, an out-of-range number) is normalized, and a value that
// still does not validate is never emitted at all.
func studioHead() string {
	live, app, ok := publishedStudio()
	if !ok || !live.PublicEnabled() {
		return ""
	}
	clean := studio.Normalize(studio.Sections{Design: live.Design, Promotion: live.Promotion}, home())
	design, promotion := clean.Design, clean.Promotion
	if len(studio.ValidateDesign(design)) > 0 {
		design = studio.Design{}
	}
	if len(studio.ValidatePromotion(promotion)) > 0 {
		promotion = studio.Promotion{}
	}
	if !design.Enabled && !promotion.Enabled {
		return ""
	}
	payload := studioPayload{
		Version:   1,
		Base:      base(),
		Design:    design,
		Promotion: promotion,
		App:       studioAppData(app, home()),
		Strings:   publicStrings(),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return ""
	}
	return `<script type="application/json" id="pwa-studio-data">` + string(raw) + `</script>` + "\n"
}
