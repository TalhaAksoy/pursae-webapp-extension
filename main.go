package main

import (
	"fmt"
	"html"
	"net/url"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo"
)

const slug = "pursae-web-app"
const settingsKey = "plugin_pursae_web_app_state"
const manifestPath = "/wp-json/" + slug + "/v1/manifest"
const adminPath = "/wp-admin/admin?page=" + slug

func main() {}

func option(key string) string { v, _, _ := wpgo.GetOption(key); return v }
func home() string {
	if v := option("home"); v != "" {
		return v
	}
	return option("siteurl")
}
func base() string {
	u, err := url.Parse(home())
	if err != nil || !config.Internal(strings.TrimRight(u.Path, "/")+"/") {
		return ""
	}
	return strings.TrimRight(u.EscapedPath(), "/")
}
func tr() bool { return strings.HasPrefix(strings.ToLower(option("WPLANG")), "tr") }
func locale(en, turkish string) string {
	if tr() {
		return turkish
	}
	return en
}
func langs(en, turkish string) string { return wpgo.T(locale(en, turkish)) }
func defaults() config.Config {
	p, err := url.Parse(home())
	root := "/"
	if err == nil && config.Internal(strings.TrimRight(p.Path, "/")+"/") {
		root = strings.TrimRight(p.Path, "/") + "/"
	}
	title := []rune(option("blogname"))
	if len(title) > 120 {
		title = title[:120]
	}
	if len(title) == 0 {
		title = []rune("Pursae")
	}
	short := title
	if len(short) > 32 {
		short = short[:32]
	}
	lang := strings.ReplaceAll(option("WPLANG"), "_", "-")
	if lang == "" {
		lang = "en"
	}
	return config.Config{ID: root, Scope: root, Start: root, Name: string(title), ShortName: string(short), Description: option("blogdescription"), Display: "standalone", Orientation: "any", Background: "#ffffff", Theme: "#181818", Lang: lang, Dir: "auto"}
}
func load() (config.State, error) {
	v, found, e := wpgo.GetOption(settingsKey)
	if e != nil {
		return config.State{}, e
	}
	if !found {
		return config.State{Schema: config.Schema, Draft: defaults()}, nil
	}
	return config.Decode(v)
}
func mediaName(group string, i int) string { return fmt.Sprintf("%s_%d", group, i) }
func init() {
	wpgo.RegisterAdminPage(wpgo.AdminPage{PageTitle: "Pursae Web App", MenuTitle: "Web App", Icon: "dashicons-smartphone", Capability: "manage_options", Render: admin})
	wpgo.EnqueueStyle(wpgo.Style{Handle: "admin", Src: "css/admin.css", Where: wpgo.Admin})
	// media-url.js is the shared Media Library URL validator; every admin script
	// that touches a media URL depends on it so they cannot drift apart.
	wpgo.EnqueueScript(wpgo.Script{Handle: "admin-media-url", Src: "js/media-url.js", Where: wpgo.Admin, InFooter: true})
	wpgo.EnqueueScript(wpgo.Script{Handle: "admin", Src: "js/admin.js", Where: wpgo.Admin, InFooter: true, Deps: []string{"admin-media-url"}})
	// admin-shell.js owns dirty tracking, the Save/Discard/Stay dialog and the
	// mobile preview sheet; it is listed before admin-experience.js so its
	// submit handler sees the navigation click first.
	wpgo.EnqueueScript(wpgo.Script{Handle: "admin-shell", Src: "js/admin-shell.js", Where: wpgo.Admin, InFooter: true, Deps: []string{"admin-media-url"}})
	wpgo.EnqueueScript(wpgo.Script{Handle: "admin-experience", Src: "js/admin-experience.js", Where: wpgo.Admin, InFooter: true, Deps: []string{"admin", "admin-media-url", "admin-shell"}})
	wpgo.EnqueueScript(wpgo.Script{Handle: "admin-live-check", Src: "js/admin-live-check.js", Where: wpgo.Admin, InFooter: true, Deps: []string{"admin-media-url"}})
	wpgo.AddFilter("wp_head", 10, head)
	wpgo.RegisterRestRoute(slug+"/v1", "/manifest", nil, manifest)
	wpgo.EnqueueScript(wpgo.Script{Handle: "install", Src: "js/install.js", Where: wpgo.Front, Strategy: "defer"})
	wpgo.EnqueueStyle(wpgo.Style{Handle: "install", Src: "css/install.css", Where: wpgo.Front})
	wpgo.AddShortcode("pursae_web_app_install", func(_ wpgo.Context, a map[string]string, _ string) string {
		return button(a["label"], a["size"], a["appearance"], a["align"])
	})
	// Phase 4: the landing page shares one server-side renderer between the
	// shortcode, the editor block and the builder widget (ARCHITECTURE §3/R1).
	wpgo.AddShortcode("pursae_web_app_landing", landingShortcode)
	controls := []wpgo.SettingsField{{ID: "label", Label: "Button text / Düğme metni", Type: "text"}, selectField("size", "Size / Boyut", "normal", "large"), selectField("appearance", "Appearance / Görünüm", "solid", "outline"), selectField("align", "Alignment / Hizalama", "start", "center", "end")}
	render := func(_ wpgo.Context, a map[string]any, _ string) string {
		str := func(k string) string { v, _ := a[k].(string); return v }
		return button(str("label"), str("size"), str("appearance"), str("align"))
	}
	wpgo.RegisterBlock(wpgo.Block{Name: "install", Title: "Web App Install", Category: "widgets", Icon: "smartphone", Attributes: controls, Render: render})
	wpgo.RegisterBuilderWidget(wpgo.BuilderWidget{ID: "install", Title: "Web App Install", Controls: controls, Render: render})
	wpgo.RegisterBlock(wpgo.Block{Name: "landing", Title: "Web App Landing Page", Category: "widgets", Icon: "screenoptions", Render: landingBlock})
	wpgo.RegisterBuilderWidget(wpgo.BuilderWidget{ID: "landing", Title: "Web App Landing Page", Render: landingBlock})
	// Phase 5: the published QR code, inlined where the administrator places it.
	wpgo.AddShortcode("pursae_web_app_qr", qrShortcode)
	wpgo.RegisterBlock(wpgo.Block{Name: "qr", Title: "Web App QR Code", Category: "widgets", Icon: "grid-view", Render: qrBlock})
	wpgo.RegisterBuilderWidget(wpgo.BuilderWidget{ID: "qr", Title: "Web App QR Code", Render: qrBlock})
	// Phase 6: the inline placement of the Smart Install Banner is the only
	// promotion surface that renders server-side (a reserved slot); the floating
	// banner/card is inserted by scripts only when its published rules pass.
	wpgo.AddShortcode("pursae_web_app_banner", promotionShortcode)
	wpgo.RegisterBlock(wpgo.Block{Name: "promotion", Title: "Web App Install Banner", Category: "widgets", Icon: "megaphone", Render: promotionBlock})
	wpgo.RegisterBuilderWidget(wpgo.BuilderWidget{ID: "promotion", Title: "Web App Install Banner", Render: promotionBlock})
}
func selectField(key, label string, choices ...string) wpgo.SettingsField {
	f := wpgo.SettingsField{ID: key, Label: label, Type: "select", Default: choices[0]}
	for _, s := range choices {
		f.Options = append(f.Options, wpgo.SettingsOption{Label: s, Value: s})
	}
	return f
}

// head is the single wp_head filter. The rc.2 markup is produced exactly as
// before; the Studio JSON island is appended only when a public Studio module is
// published, so an all-off site stays byte-identical (golden test).
func head(_ wpgo.Context, old string, _ []any) string {
	// One guard reset per front-end page: the Studio stylesheets emitted by the
	// shortcodes below are written at most once each (public_assets.go).
	resetPublicStyles()
	return coreHead(old) + studioHead()
}

func coreHead(old string) string {
	s, e := load()
	if e != nil || s.Live == nil {
		return old
	}
	// Avoid competing with an existing manifest already emitted in the core head.
	if linkedManifest(old) {
		return old
	}
	app := s.Live
	out := old + `<link rel="manifest" href="` + html.EscapeString(base()+manifestPath) + `">` + "\n"
	if app.Apple.Src != "" && !strings.Contains(strings.ToLower(old), "apple-touch-icon") {
		out += `<link rel="apple-touch-icon" href="` + html.EscapeString(app.Apple.Src) + `">` + "\n"
	}
	return out
}
func manifest(_ wpgo.Context, _ *wpgo.RestRequest) *wpgo.RestResponse {
	s, e := load()
	if e != nil {
		r := wpgo.RestError(503, "web_app_unavailable", "Configuration unavailable.")
		r.Headers = map[string]string{"Cache-Control": "no-store"}
		return r
	}
	if s.Live == nil {
		r := wpgo.RestError(404, "web_app_not_published", "Web App is not published.")
		r.Headers = map[string]string{"Cache-Control": "no-store"}
		return r
	}
	// Revalidate against the trusted site setting (not the incoming Host header).
	app, errs := config.Normalize(*s.Live, home())
	if len(errs) > 0 {
		r := wpgo.RestError(503, "web_app_invalid", "Published configuration needs attention.")
		r.Headers = map[string]string{"Cache-Control": "no-store"}
		return r
	}
	r := wpgo.JSON(200, config.Build(app))
	r.Headers = map[string]string{"Cache-Control": "no-cache, max-age=0, must-revalidate", "Content-Language": app.Lang}
	return r
}
func button(label, size, appearance, align string) string {
	if !config.Text(label, 80) {
		label = ""
	}
	if label == "" {
		if s, e := load(); e == nil && s.Live != nil {
			label = s.Live.InstallLabel
		}
	}
	if label == "" {
		label = langs("Install app", "Uygulamayı yükle")
	}
	if size != "large" {
		size = "normal"
	}
	if appearance != "outline" {
		appearance = "solid"
	}
	if align != "center" && align != "end" {
		align = "start"
	}
	return `<div class="pwa-install-wrap pwa-align-` + align + `"><a hidden href="#pwa-install-help" class="pwa-install pwa-` + size + ` pwa-` + appearance + `">` + html.EscapeString(label) + `</a></div>`
}
