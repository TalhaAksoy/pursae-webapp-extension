package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"
	"time"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

type translator func(string, string) string
type adminUI struct {
	strings.Builder
	l    translator
	site string
	// siteConfig is the administrator's saved draft app; the install-interface
	// designer previews it with the same projection rules as the public page.
	siteConfig config.Config
	// published is the stored core publication (nil when nothing is published),
	// used for the Studio binding checks (publication.go).
	published *config.Config
}

func (u *adminUI) w(s string)             { u.WriteString(s) }
func (u *adminUI) say(a, b string) string { return esc(u.l(a, b)) }
func (u *adminUI) para(a, b string)       { u.w(`<p>` + u.say(a, b) + `</p>`) }
func (u *adminUI) heading(title, detail string) {
	u.w(`<header class="pwa-section-head"><h2>` + esc(title) + `</h2><p>` + esc(detail) + `</p></header>`)
}
func controlButton(name, value, label, class, attrs string) string {
	return `<button type="submit" name="` + name + `" value="` + esc(value) + `" class="` + class + `"` + attrs + `>` + esc(label) + `</button>`
}
func linkButton(path, label string) string {
	return `<a class="button" href="` + esc(path) + `">` + esc(label) + `</a>`
}
func (u *adminUI) action(name, label string, primary bool, attrs string) {
	class := "button"
	if primary {
		class += " button-primary"
	}
	u.w(controlButton("pwa_action", name, label, class, attrs))
}
func (u *adminUI) input(id, label, value string, limit int, help string, readonly bool) {
	extra := ""
	if readonly {
		extra = ` readonly`
	}
	if help != "" {
		extra += ` aria-describedby="help_` + id + `"`
	}
	u.w(`<div class="pwa-field"><label for="pwa_` + id + `">` + esc(label) + `</label><input type="text" id="pwa_` + id + `" name="` + id + `" value="` + esc(value) + `" maxlength="` + strconv.Itoa(limit) + `"` + extra + `>`)
	if help != "" {
		u.w(`<p class="pwa-muted" id="help_` + id + `">` + esc(help) + `</p>`)
	}
	u.w(`</div>`)
}

type choice struct{ v, label string }

func (u *adminUI) selectInput(id, label, value string, choices []choice) {
	u.w(`<div class="pwa-field"><label for="pwa_` + id + `">` + esc(label) + `</label><select id="pwa_` + id + `" name="` + id + `">`)
	found := false
	for _, opt := range choices {
		attrs := ""
		if value == opt.v {
			attrs = ` selected`
			found = true
		}
		u.w(`<option value="` + esc(opt.v) + `"` + attrs + `>` + esc(opt.label) + `</option>`)
	}
	if !found && value != "" {
		u.w(`<option selected value="` + esc(value) + `">` + esc(value) + `</option>`)
	}
	u.w(`</select></div>`)
}
func (u *adminUI) details(label string) {
	u.w(`<details class="pwa-details"><summary>` + esc(label) + `</summary><div>`)
}
func (u *adminUI) closeDetails() { u.w(`</div></details>`) }
func (u *adminUI) mediaURL(image config.Image) string {
	src, _ := config.Upload(image.Src, u.site)
	return src
}
func (u *adminUI) icon(c config.Config, class string) {
	src := u.mediaURL(c.Icon512)
	if src == "" {
		src = u.mediaURL(c.Icon192)
	}
	u.w(`<span class="pwa-app-icon ` + class + `">`)
	if src != "" {
		u.w(`<img alt="" src="` + esc(src) + `">`)
	} else {
		u.w(`<span aria-hidden="true">▦</span>`)
	}
	u.w(`</span>`)
}
func (u *adminUI) display(mode string) string {
	switch mode {
	case "standalone":
		return u.l("Standalone", "Bağımsız pencere")
	case "fullscreen":
		return u.l("Fullscreen", "Tam ekran")
	case "minimal-ui":
		return u.l("Minimal browser controls", "Az sayıda tarayıcı kontrolü")
	case "browser":
		return u.l("Browser window", "Tarayıcı penceresi")
	}
	return mode
}
func (u *adminUI) date(raw string) string {
	ts, e := time.Parse(time.RFC3339, raw)
	if e != nil {
		return u.l("Not published yet", "Henüz yayımlanmadı")
	}
	months := []string{"Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"}
	if u.l("en", "tr") == "tr" {
		return fmt.Sprintf("%d %s %d, %s UTC", ts.Day(), months[ts.Month()-1], ts.Year(), ts.UTC().Format("15:04"))
	}
	return ts.UTC().Format("January 2, 2006 · 15:04 UTC")
}
func countImages(a []config.Image) int {
	n := 0
	for _, im := range a {
		if im.Src != "" {
			n++
		}
	}
	return n
}
func safeColor(v, fallback string) string {
	if len(v) == 7 && v[0] == '#' {
		if _, err := strconv.ParseUint(v[1:], 16, 24); err == nil {
			return v
		}
	}
	return fallback
}

// siteLayout is the site-relative layout the admin scripts must use instead of
// hard-coded root paths: an install at https://host/sub serves the uploads
// directory and the REST API under /sub, and the Media Library picker, the
// preview and the live check all have to follow.
type siteLayout struct {
	Home    string `json:"home"`
	Uploads string `json:"uploads"`
	Rest    string `json:"rest"`
}

// layoutFor derives the layout from the configured site URL, using the same
// prefix rule as the live check. ok is false when the site URL cannot be used.
func layoutFor(site string) (siteLayout, bool) {
	root, err := url.Parse(site)
	if err != nil || root.Host == "" || root.User != nil || (root.Scheme != "https" && root.Scheme != "http") {
		return siteLayout{}, false
	}
	prefix := strings.TrimRight(root.EscapedPath(), "/")
	if prefix != "" && !config.Internal(prefix+"/") {
		return siteLayout{}, false
	}
	return siteLayout{Home: root.Scheme + "://" + root.Host, Uploads: prefix + "/wp-content/uploads/", Rest: prefix + "/wp-json/wp/v2/media"}, true
}

// renderAdmin renders the admin screen without Studio state. It is kept for the
// existing tests and for callers that have no Studio value; the admin handler
// uses renderAdminWithStudio so the Studio revision is always rendered.
func renderAdmin(s config.State, step int, issues []string, justPublished, confirmUnpublish bool, l translator) string {
	return renderAdminWithStudio(s, studio.Defaults(), step, issues, justPublished, confirmUnpublish, l)
}

// adminRender carries everything the admin screen needs to render one request.
// It is a struct so later sections can add state without another positional
// parameter on every caller.
type adminRender struct {
	Step int
	// Dest is the destination index the request rendered; Feature is the Share
	// & Promote sub-switch. SetupRaw is the posted first-run stage.
	Dest     int
	Feature  string
	SetupRaw string
	// Review renders the confirmation sheet instead of the panels; nothing is
	// written until the confirm action arrives.
	Review bool
	// State is the stored rc.2 state after this request (the action bar reads
	// its publication and timestamp).
	State config.State
	// JustSaved and PublishFailed describe this request, so the status pill can
	// say "Draft saved" or "Publish failed" exactly once.
	JustSaved        bool
	PublishFailed    bool
	Issues           []string
	FieldIssues      []studio.FieldError
	Warnings         []studio.FieldError
	ShotIssues       []studio.FieldError
	ShotsSaved       bool
	ShotAdded        bool
	ShotsBatchAdded  bool
	Landing          studio.Landing
	LandingIssues    []studio.FieldError
	LandingSaved     bool
	JustPublished    bool
	ConfirmUnpublish bool
	Design           studio.Design
	QR               studio.QR
	QRIssues         []studio.FieldError
	QRSaved          bool
	Promotion        studio.Promotion
	PromotionIssues  []studio.FieldError
	PromotionSaved   bool
	// PublicationStale is true when the Studio live copy does not belong to the
	// stored core publication (RC.5 §18 A/B). The screen then offers the
	// idempotent Studio retry instead of pretending everything is published.
	PublicationStale bool
}

func renderAdminWithStudio(s config.State, st studio.State, step int, issues []string, justPublished, confirmUnpublish bool, l translator) string {
	dest, anchor, feature := parseDestination(map[string]string{"step": strconv.Itoa(step)})
	return renderAdminView(s, st, adminRender{
		Step: anchor, Dest: dest, Feature: feature, State: s, Issues: issues,
		JustPublished: justPublished, ConfirmUnpublish: confirmUnpublish,
		Design: st.Draft.Design,
	}, l)
}

func renderAdminView(s config.State, st studio.State, v adminRender, l translator) string {
	u := &adminUI{l: l, site: home(), siteConfig: s.Draft, published: s.Live}
	layout, _ := layoutFor(u.site)
	c := s.Draft
	normalized, check := config.Normalize(c, u.site)
	pending := s.Live == nil || len(check) > 0 || !equalPublication(*s.Live, normalized) || studioPendingFor(st, s.Live, u.site)

	// Destination, anchored step and Share sub-switch. A request that names a
	// legacy step inside a feature destination keeps that feature open.
	dest, step, feature := v.Dest, v.Step, v.Feature
	if dest < 0 || dest >= len(destinations) {
		dest, step, feature = parseDestination(map[string]string{"step": strconv.Itoa(v.Step)})
	}
	if feature == "" {
		feature = parseFeature(dest, nil)
	}
	setup := s.Identity == ""
	stage := 1
	if setup {
		stage = setupStage(v.SetupRaw)
	}
	// The first-run flow owns the default Overview entry only. A deep link to a
	// panel of the Overview (?step=5, publication details) still renders that
	// panel, so no historical link is swallowed by the wizard.
	setupMode := setup && dest == 0 && step == 0 && !v.Review

	u.w(`<div id="pwa-admin-screen" data-lang="` + l("en", "tr") + `" data-pwa-home="` + esc(layout.Home) + `" data-pwa-uploads="` + esc(layout.Uploads) + `" data-pwa-rest="` + esc(layout.Rest) + `" data-pwa-dest="` + esc(destinations[dest].Key) + `" data-pwa-focus="` + esc(panelAnchor(step)) + `">`)
	// The review sheet renders no editable panel, so it must not claim to be the
	// destination it came from: otherwise confirming would apply empty fields for
	// a screen that is not on the page (the "never reset a field the screen did
	// not render" rule).
	renderedDest := destinations[dest].Key
	renderedFeature := feature
	if v.Review {
		renderedDest, renderedFeature = "review", ""
	}
	u.w(`<input type="hidden" name="pwa_step" value="` + strconv.Itoa(step) + `"><input type="hidden" name="pwa_studio_revision" value="` + studioRevision(st) + `"><input type="hidden" name="pwa_destination" value="` + esc(renderedDest) + `"><input type="hidden" name="pwa_feature" value="` + esc(renderedFeature) + `"><input type="hidden" name="pwa_setup" value="` + strconv.Itoa(stage) + `">`)

	// Purpose line under the (host-rendered) page title, then the five
	// destinations, then the one global action bar.
	purpose := u.l(destinations[dest].PurposeEN, destinations[dest].PurposeTR)
	if v.Review {
		purpose = u.l("Check what will change, then publish.", "Nelerin değişeceğini kontrol edin, sonra yayımlayın.")
	}
	u.w(`<p class="pwa-purpose">` + esc(purpose) + `</p>`)
	u.nav(dest)
	in := actionBarInput{Published: s.Live != nil, Pending: pending, Incomplete: v.PublicationStale, Failed: v.PublishFailed, Saved: v.JustSaved}
	u.actionBar(v, in, st, c, setupMode, stage)
	u.w(`<div class="pwa-content">`)

	if v.ConfirmUnpublish {
		u.w(`<div class="pwa-alert pwa-warn" role="alert"><strong>` + u.say("Unpublish the Web App?", "Web App yayından kaldırılsın mı?") + `</strong><p>` + u.say("Public install metadata will be removed. The saved draft and existing installations are kept.", "Herkese açık yükleme bilgileri kaldırılır. Kayıtlı taslak ve mevcut kurulumlar kalır.") + `</p><div class="pwa-toolbar">`)
		u.action("unpublish_confirm", l("Confirm unpublish", "Yayından kaldırmayı onayla"), true, ``)
		u.w(`<button type="submit" class="button" name="pwa_action" value="cancel_unpublish">` + u.say("Cancel", "İptal") + `</button></div></div>`)
	}
	if v.PublicationStale {
		u.w(`<div class="pwa-alert pwa-error" role="alert" id="pwa-publication-incomplete"><strong>` + u.say("The Studio publication is incomplete.", "Studio yayını tamamlanmadı.") + `</strong><p>` + u.say("Published install-window, download page, QR and banner content belongs to a different Web App publication, so it is not shown on the public site. Retry completes the Studio write; it never changes the published Web App.", "Yayımlanan yükleme penceresi, indirme sayfası, QR ve banner içeriği farklı bir Web App yayınına ait olduğu için herkese açık sitede gösterilmiyor. Yeniden deneme yalnızca Studio yazımını tamamlar; yayımlanan Web App’i değiştirmez.") + `</p><div class="pwa-toolbar">` + controlButton("pwa_action", "retry_studio", l("Retry publication", "Yayını yeniden dene"), "button", "") + `</div></div>`)
	}
	if v.JustPublished {
		u.w(`<div class="pwa-alert pwa-success" role="status"><strong>` + u.say("Your app is published.", "Uygulamanız yayımlandı.") + `</strong><p>` + u.say("The page cache is purged automatically when possible. Test the result on the public site; installation varies by browser.", "Sayfa önbelleği mümkün olduğunda otomatik temizlenir. Sonucu herkese açık sitede deneyin; kurulum tarayıcıya göre değişir.") + `</p><p class="pwa-muted" id="pwa-cache-purge-status" role="status">` + u.say("Purging the page cache…", "Sayfa önbelleği temizleniyor…") + `</p><div class="pwa-toolbar">`)
		if config.Internal(c.Start) {
			u.w(linkButton(c.Start, l("Visit website", "Siteyi ziyaret et")))
		}
		u.w(controlButton("pwa_tab", "share", l("Optional features", "İsteğe bağlı özellikler"), "button", "") + `</div></div>`)
	}
	if len(v.Issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Needs attention", "Dikkat gerekiyor") + `</h3><ul>`)
		for _, e := range v.Issues {
			u.w(`<li>` + esc(issue(e, l)))
			if p := issueStep(e); p > 0 {
				u.w(` <a href="#` + panelAnchor(p) + `">` + esc(u.panelLabel(p)) + `</a>`)
			}
			u.w(`</li>`)
		}
		u.w(`</ul></div>`)
	}

	switch {
	case v.Review:
		u.reviewSheet(s, st, v.Issues)
	case dest == 0 && setupMode:
		u.setupFlow(s, st, v, stage)
	case dest == 0:
		u.overview(s, st, c, check, pending)
	case dest == 1:
		u.w(`<div class="pwa-editor"><div class="pwa-editor-controls">`)
		u.panelOpen(1, u.l("App", "Uygulama"), u.l("Name, icon and how your app looks.", "Ad, simge ve uygulamanızın görünümü."))
		u.w(`<div id="panel-branding" tabindex="-1">`)
		u.appFields(c, s.Identity != "")
		u.w(`</div>`)
		u.panelClose()
		u.w(`</div><aside class="pwa-editor-preview" id="pwa-editor-preview" aria-label="` + u.say("Preview", "Önizleme") + `">`)
		u.preview(c, u.l("Draft", "Taslak"))
		u.w(`</aside></div>`)
	case dest == 2:
		u.panelOpen(3, "", "")
		u.screenshots(c)
		u.panelClose()
		u.panelOpen(shotsStep, "", "")
		u.shotDesigner(st, v.ShotIssues, v.ShotsSaved, v.ShotAdded, v.ShotsBatchAdded)
		u.panelClose()
	case dest == 3:
		u.panelOpen(4, "", "")
		u.installation(c)
		u.panelClose()
		u.panelOpen(designStep, "", "")
		u.designer(st, v.Design, v.FieldIssues, v.Warnings)
		u.panelClose()
	case dest == 4:
		u.shareSummary(s, st, feature)
		switch featureStep(feature) {
		case landingStep:
			u.panelOpen(landingStep, "", "")
			u.landing(st, v.Landing, v.LandingIssues, v.LandingSaved)
		case qrStep:
			u.panelOpen(qrStep, "", "")
			u.qr(st, v.QR, v.QRIssues, v.QRSaved)
		case promotionStep:
			u.panelOpen(promotionStep, "", "")
			u.promotion(st, v.Promotion, v.PromotionIssues, v.PromotionSaved)
		}
		if featureStep(feature) != 0 {
			u.panelClose()
		}
	}
	u.w(`</div></div>`)
	return u.String()
}

func (u *adminUI) screenshots(c config.Config) {
	l := u.l
	u.w(`<input type="hidden" name="pwa_inline_media" value="1">` + mediaHint(l))
	u.w(mediaGroup("mobile", l("Mobile", "Mobil"), "720 × 1280 · 1080 × 1920", config.MobileLimit, c.Mobile, l))
	u.w(mediaGroup("desktop", l("Desktop", "Masaüstü"), "1280 × 720 · 1920 × 1080", config.DesktopLimit, c.Desktop, l))
	u.para("Optional. Use a consistent aspect ratio in each group. The order shown here is the order sent to browsers.", "İsteğe bağlı. Her grupta aynı en-boy oranını kullanın. Tarayıcılara bu ekrandaki sıra gönderilir.")
}

func (u *adminUI) installation(c config.Config) {
	l := u.l
	u.w(`<div class="pwa-method"><h3>` + u.say("Browser installation", "Tarayıcıdan yükleme") + `</h3>`)
	u.para("Compatible browsers may show their own install option. The real dialog and installation requirements are controlled by the browser.", "Uyumlu tarayıcılar kendi yükleme seçeneğini gösterebilir. Gerçek pencereyi ve yükleme koşullarını tarayıcı belirler.")
	u.w(`</div>`)
	u.w(`<div class="pwa-method"><h3>` + u.say("Website installation button", "Siteye yükleme düğmesi") + `</h3>`)
	u.input("install_label", l("Default button label", "Varsayılan düğme metni"), c.InstallLabel, 80, l("Visitors choose when to open the browser dialog. No prompt opens automatically.", "Tarayıcı penceresini ziyaretçi açar. Otomatik pencere gösterilmez."), false)
	u.w(`<div class="pwa-placement"><strong>` + u.say("Pursae Editor", "Pursae Editör") + `</strong><p>` + u.say("Insert the Web App Install block.", "Web App Install bloğunu ekleyin.") + `</p><strong>` + u.say("Shortcode", "Kısa kod") + `</strong><div class="pwa-toolbar"><code id="pwa-shortcode">[pursae_web_app_install]</code><button type="button" class="button" id="pwa-copy" hidden>` + u.say("Copy", "Kopyala") + `</button><span id="pwa-copy-status" role="status"></span></div></div></div>`)
	u.details(l("Browser compatibility", "Tarayıcı uyumluluğu"))
	u.para("In Chromium-based browsers, try the install option in the browser menu when offered. On compatible iOS Safari, use Share → Add to Home Screen; on supported macOS Safari, try File → Add to Dock.", "Chromium tabanlı tarayıcılarda menüde varsa yükleme seçeneğini kullanın. Uyumlu iOS Safari’de Paylaş → Ana Ekrana Ekle; desteklenen macOS Safari’de Dosya → Dock’a Ekle yolunu deneyin.")
	u.para("Test Android Chrome, Samsung Internet, desktop Chrome or Edge, and Safari on the devices you support. Other browsers may only open your website normally.", "Desteklediğiniz cihazlarda Android Chrome, Samsung Internet, masaüstü Chrome veya Edge ve Safari ile deneyin. Diğer tarayıcılar yalnızca normal siteyi açabilir.")
	u.closeDetails()
	u.details(l("Optional categories and app shortcuts", "İsteğe bağlı kategoriler ve uygulama kısayolları"))
	u.input("categories", l("Categories", "Kategoriler"), c.Categories, 350, l("Separate keywords with commas, e.g. news, entertainment.", "Sözcükleri virgülle ayırın, ör. news, entertainment."), false)
	u.w(`<div class="pwa-shortcuts">`)
	for i := 0; i < config.ShortcutLimit; i++ {
		id := mediaName("shortcut", i+1)
		var x config.Shortcut
		if i < len(c.Shortcuts) {
			x = c.Shortcuts[i]
		}
		empty := x == (config.Shortcut{})
		u.w(`<details class="pwa-shortcut" data-empty="` + strconv.FormatBool(empty) + `"><summary>`)
		if empty {
			u.w(u.say("New shortcut", "Yeni kısayol"))
		} else {
			u.w(esc(x.Name) + ` <code>` + esc(x.Target) + `</code>`)
		}
		u.w(`</summary><div class="pwa-form-grid">`)
		u.input(id+"_name", l("Name", "Ad"), x.Name, 64, "", false)
		u.input(id+"_url", l("Destination path", "Hedef yol"), x.Target, 512, "", false)
		u.input(id+"_desc", l("Description", "Açıklama"), x.Description, 160, "", false)
		u.w(`<button type="button" class="button pwa-shortcut-clear" hidden>` + u.say("Remove shortcut", "Kısayolu kaldır") + `</button></div></details>`)
	}
	u.w(`</div><button type="button" class="button pwa-shortcut-add" hidden>` + u.say("Add shortcut", "Kısayol ekle") + `</button>`)
	u.closeDetails()
}

// liveCheckLanding is the landing-page destination the browser verifies
// (RC.5 §18 D). The plugin holds no `posts:read` permission, so it cannot ask
// the server whether the page exists, is published or really contains the
// landing component: the administrator's own browser answers that question with
// one anonymous same-origin GET, and the answer blocks the QR "landing" publish
// control here.
type liveCheckLanding struct {
	// URL is the absolute address the QR code encodes for the landing target.
	URL string `json:"url"`
	// Marker is an attribute the landing component always renders, so a page
	// that answers 200 but does not contain the component is distinguishable.
	Marker string `json:"marker"`
	// Scope is "published" when the live QR code already encodes this address and
	// "draft" when the next publish would.
	Scope string `json:"scope"`
}

// liveCheck is the Publish-tab snapshot for the browser-only live check: the
// trusted public URLs plus the manifest the published configuration must
// produce. The draft is never part of it, except for the landing destination the
// next publish would encode (the administrator is about to publish it).
type liveCheck struct {
	Page      string            `json:"page"`
	Manifest  string            `json:"manifest"`
	Uploads   string            `json:"uploads"`
	Published bool              `json:"published"`
	Expected  *config.Manifest  `json:"expected,omitempty"`
	Landing   *liveCheckLanding `json:"landing,omitempty"`
}

// liveCheckFor reports whether the configured site can be checked from the
// browser, and for a published app embeds the manifest it must be serving.
func liveCheckFor(published *config.Config, st studio.State, site string) (liveCheck, bool) {
	root, err := url.Parse(site)
	if err != nil || root.Host == "" || root.User != nil || (root.Scheme != "https" && root.Scheme != "http") {
		return liveCheck{}, false
	}
	prefix := strings.TrimRight(root.EscapedPath(), "/")
	if prefix != "" && !config.Internal(prefix+"/") {
		return liveCheck{}, false
	}
	origin := root.Scheme + "://" + root.Host
	check := liveCheck{Page: origin + prefix + "/", Manifest: origin + prefix + manifestPath, Uploads: prefix + "/wp-content/uploads/", Published: published != nil}
	if landing, ok := landingCheckTarget(st, site); ok {
		check.Landing = &landing
	}
	if published == nil {
		return check, true
	}
	app, errs := config.Normalize(*published, site)
	if len(errs) > 0 {
		return check, true
	}
	expected := config.Build(app)
	check.Expected = &expected
	return check, true
}

// landingCheckTarget resolves the address the QR "landing" target encodes: the
// draft's destination when the next publish would encode one (that is what the
// administrator is about to publish), otherwise the published one.
func landingCheckTarget(st studio.State, site string) (liveCheckLanding, bool) {
	landingURL := func(s *studio.Sections) string {
		if s == nil || !s.QR.Enabled || s.QR.Target != "landing" || !s.Landing.Enabled {
			return ""
		}
		if len(studio.ValidateLanding(s.Landing, site)) > 0 {
			return ""
		}
		target, err := qrAbsoluteURL(site, s.Landing.Path)
		if err != nil {
			return ""
		}
		return target
	}
	draft, live := landingURL(&st.Draft), landingURL(st.Live)
	switch {
	case draft != "" && draft == live:
		return liveCheckLanding{URL: draft, Marker: landingMarker, Scope: "published"}, true
	case draft != "":
		return liveCheckLanding{URL: draft, Marker: landingMarker, Scope: "draft"}, true
	case live != "":
		return liveCheckLanding{URL: live, Marker: landingMarker, Scope: "published"}, true
	}
	return liveCheckLanding{}, false
}

func (u *adminUI) liveCheck(published *config.Config, st studio.State) {
	check, ok := liveCheckFor(published, st, u.site)
	if !ok {
		return
	}
	raw, err := json.Marshal(check)
	if err != nil {
		return
	}
	u.w(`<h3 class="pwa-block-title">` + u.say("Live website check", "Canlı site kontrolü") + `</h3>`)
	u.w(`<div class="pwa-live-check" id="pwa-live-check-panel" data-pwa-live-check="` + esc(string(raw)) + `">`)
	u.para("Loads this site’s public page and manifest in your browser twice — once as a returning visitor’s browser would (normal HTTP cache) and once forcing revalidation (no-cache) — without signing in or changing anything. It compares both with the published configuration and checks the images from the published snapshot. No cache-busting query is added, so a reverse proxy or CDN that ignores revalidation is not bypassed. Header rows show the cache headers that were readable. If results still look stale after a site purge, clear the browser cache too. These checks do not prove that a browser offers installation.", "Bu sitenin herkese açık sayfasını ve manifestini tarayıcınızda iki kez yükler — biri geri dönen bir ziyaretçinin tarayıcısı gibi (normal HTTP önbelleği), diğeri yeniden doğrulamaya zorlayarak (no-cache) — oturum açmadan ve hiçbir şeyi değiştirmeden. İkisini de yayımlanan ayarlarla karşılaştırır ve görselleri yayımlanan anlık görüntüden kontrol eder. Sorgu dizesine önbellek kırıcı eklenmez; bu nedenle yeniden doğrulamayı yok sayan bir ters proxy veya CDN atlatılmaz. Başlık satırları okunabilen önbellek başlıklarını gösterir. Site önbelleğini temizledikten sonra sonuç hâlâ eski görünüyorsa tarayıcı önbelleğini de temizleyin. Bu kontroller tarayıcının yükleme sunduğunu kanıtlamaz.")
	u.w(`<div class="pwa-toolbar"><button type="button" class="button" id="pwa-live-check" hidden>` + u.say("Check live website", "Canlı siteyi kontrol et") + `</button></div>`)
	u.w(`<div id="pwa-live-check-status" role="status" aria-live="polite"><p class="pwa-muted">` + u.say("Not checked yet.", "Henüz kontrol edilmedi.") + `</p></div>`)
	u.w(`<ul class="pwa-checklist" id="pwa-live-check-results" aria-label="` + u.say("Live check results", "Canlı kontrol sonuçları") + `"></ul>`)
	u.w(`<p class="pwa-muted">` + u.say("Manual gate: open the public site on a supported device over HTTPS and use the browser’s install option. This check never opens or controls an install dialog.", "Elle kontrol: herkese açık siteyi desteklenen bir cihazda HTTPS üzerinden açın ve tarayıcının yükleme seçeneğini kullanın. Bu kontrol yükleme penceresini açmaz veya yönetmez.") + `</p>`)
	u.w(`</div>`)
}

func (u *adminUI) preview(c config.Config, origin string) {
	theme, bg := safeColor(c.Theme, "#181818"), safeColor(c.Background, "#ffffff")
	u.w(`<aside class="pwa-preview-panel" id="pwa-app-preview" data-preview-theme="` + theme + `" data-preview-bg="` + bg + `"><header><h3>` + u.say("Installation preview", "Yükleme önizlemesi") + `</h3><span class="pwa-muted" data-preview-origin>` + esc(origin) + `</span></header><p class="pwa-muted">` + u.say("Simulation · actual appearance varies by browser.", "Simülasyon · gerçek görünüm tarayıcıya göre değişir.") + `</p><div class="pwa-preview-modes" aria-label="` + u.say("Preview appearance", "Önizleme görünümü") + `">`)
	for i, x := range []choice{{"mobile", u.l("Mobile", "Mobil")}, {"desktop", u.l("Desktop", "Masaüstü")}, {"home", u.l("Home screen", "Ana ekran")}, {"app", u.l("App window", "Uygulama")}} {
		u.w(`<button type="button" data-preview-mode="` + x.v + `" aria-pressed="` + strconv.FormatBool(i == 0) + `" class="button" hidden>` + esc(x.label) + `</button>`)
	}
	u.w(`</div><div class="pwa-preview-device" data-mode="mobile" style="--preview-theme:` + theme + `;--preview-bg:` + bg + `"><div class="pwa-preview-shell"><div class="pwa-preview-identity">`)
	u.icon(c, "")
	u.w(`<div><strong data-preview-name>` + esc(c.Name) + `</strong><small data-preview-short>` + esc(c.ShortName) + `</small></div></div><p data-preview-description>` + esc(c.Description) + `</p><div class="pwa-preview-gallery">`)
	for _, g := range []struct {
		key  string
		list []config.Image
	}{{"mobile", c.Mobile}, {"desktop", c.Desktop}} {
		for _, i := range g.list {
			if src := u.mediaURL(i); src != "" {
				u.w(`<img loading="lazy" alt="` + esc(i.Label) + `" data-shot="` + g.key + `" src="` + esc(src) + `">`)
			}
		}
	}
	label := c.InstallLabel
	if label == "" {
		label = u.l("Install app", "Uygulamayı yükle")
	}
	u.w(`</div><div class="pwa-preview-controls" hidden><button type="button" class="button" data-preview-slide="-1" aria-label="` + u.say("Previous screenshot", "Önceki ekran görüntüsü") + `">‹</button><span role="status"></span><button type="button" class="button" data-preview-slide="1" aria-label="` + u.say("Next screenshot", "Sonraki ekran görüntüsü") + `">›</button></div><span id="pwa-install-preview" class="button button-primary" data-default="` + u.say("Install app", "Uygulamayı yükle") + `">` + esc(label) + `</span></div></div></aside>`)
}
