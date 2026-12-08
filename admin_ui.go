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
func tabButton(step int, label string) string {
	return controlButton("pwa_tab", strconv.Itoa(step), label, "button", "")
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

type readiness struct {
	label, detail, kind string
	step                int
}

func (u *adminUI) checklist(c config.Config, errs []string) []readiness {
	l := u.l
	result := func(label string, step int) readiness {
		for _, e := range errs {
			if issueStep(e) == step {
				return readiness{label, l("Review settings", "Ayarları kontrol edin"), "warn", step}
			}
		}
		return readiness{label, l("Configuration valid", "Ayarlar geçerli"), "ok", 0}
	}
	shot := func(label string, entries []config.Image, prefix string) readiness {
		for _, e := range errs {
			if strings.HasPrefix(e, prefix) {
				return readiness{label, l("Check image dimensions and ratio", "Görsel boyutunu ve oranını kontrol edin"), "warn", 3}
			}
		}
		if countImages(entries) == 0 {
			return readiness{label, l("Optional · add for a richer dialog", "İsteğe bağlı · daha zengin bir pencere için ekleyin"), "quiet", 3}
		}
		return readiness{label, fmt.Sprintf(l("%d configured", "%d görsel ayarlandı"), countImages(entries)), "ok", 0}
	}
	https := readiness{l("Website connection", "Site bağlantısı"), l("HTTPS configured", "HTTPS yapılandırılmış"), "ok", 0}
	if !strings.HasPrefix(u.site, "https://") {
		https.detail = l("Site URL is not HTTPS", "Site adresi HTTPS değil")
		https.kind = "warn"
	}
	manifest := readiness{l("Manifest configuration", "Manifest ayarları"), l("Configuration valid", "Ayarlar geçerli"), "ok", 0}
	if len(errs) > 0 {
		manifest.detail = l("Resolve the required checks", "Zorunlu kontrolleri düzeltin")
		manifest.kind = "warn"
		manifest.step = 5
	}
	return []readiness{result(l("App identity", "Uygulama kimliği"), 1), result(l("App icons and appearance", "Uygulama simgeleri ve görünüm"), 2), manifest, shot(l("Mobile screenshots", "Mobil ekran görüntüleri"), c.Mobile, "mobile"), shot(l("Desktop screenshots", "Masaüstü ekran görüntüleri"), c.Desktop, "desktop"), https, result(l("Installation settings", "Yükleme ayarları"), 4), {l("Browser installation", "Tarayıcıdan yükleme"), l("Test on a real device", "Gerçek cihazda deneyin"), "quiet", 0}}
}
func (u *adminUI) rows(rows []readiness) {
	u.w(`<ul class="pwa-checklist">`)
	for _, x := range rows {
		u.w(`<li><div><strong>` + esc(x.label) + `</strong><span>` + esc(x.detail) + `</span></div>`)
		if x.step > 0 {
			u.w(tabButton(x.step, u.l("Review", "İncele")))
		} else {
			u.w(`<span class="pwa-pill pwa-` + x.kind + `">` + u.say(map[string]string{"ok": "Configured", "warn": "Attention", "quiet": "Manual"}[x.kind], map[string]string{"ok": "Yapılandırıldı", "warn": "Dikkat", "quiet": "Elle kontrol"}[x.kind]) + `</span>`)
		}
		u.w(`</li>`)
	}
	u.w(`</ul>`)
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
	Step             int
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
	return renderAdminView(s, st, adminRender{
		Step: step, Issues: issues, JustPublished: justPublished,
		ConfirmUnpublish: confirmUnpublish, Design: st.Draft.Design,
	}, l)
}

func renderAdminView(s config.State, st studio.State, v adminRender, l translator) string {
	step, issues := v.Step, v.Issues
	justPublished, confirmUnpublish := v.JustPublished, v.ConfirmUnpublish
	u := &adminUI{l: l, site: home(), siteConfig: s.Draft, published: s.Live}
	layout, _ := layoutFor(u.site)
	c := s.Draft
	normalized, check := config.Normalize(c, u.site)
	diff := s.Live == nil || len(check) > 0 || !equalPublication(*s.Live, normalized)
	setup := s.Identity == ""
	names := []string{l("Dashboard", "Pano"), l("Identity", "Kimlik"), l("Branding", "Görünüm"), l("Screenshots", "Ekran görüntüleri"), l("Installation", "Yükleme"), l("Publish", "Yayımla"), l("Install experience", "Yükleme deneyimi"), l("Screenshot designer", "Ekran görüntüsü tasarımcısı"), l("Landing page", "Açılış sayfası"), l("QR code", "QR kod"), l("Install promotion", "Yükleme tanıtımı")}
	descriptions := []string{l("Create and manage your website as an installable application.", "Sitenizi yüklenebilir bir uygulama olarak oluşturun ve yönetin."), l("Choose the name and description people see when installing your app.", "Ziyaretçilerin yükleme sırasında göreceği adı ve açıklamayı belirleyin."), l("Choose an app icon, colors and launch appearance.", "Uygulama simgesini, renklerini ve açılış görünümünü seçin."), l("Show visitors what they can do in your app.", "Ziyaretçilere uygulamanızda neler yapabileceklerini gösterin."), l("Choose how visitors can install your website as an application.", "Ziyaretçilerin sitenizi uygulama olarak nasıl yükleyeceğini seçin."), l("Review your app before the configuration goes live.", "Ayarları yayına almadan önce uygulamanızı gözden geçirin."), l("Design the install interface visitors see before the browser's own dialog.", "Ziyaretçilerin tarayıcının kendi penceresinden önce göreceği yükleme arayüzünü tasarlayın."), l("Turn a screenshot into a store-style promo image, entirely in this browser.", "Bir ekran görüntüsünü tamamen bu tarayıcıda mağaza tarzı tanıtım görseline dönüştürün."), l("Describe your app on a normal page, with screenshots, benefits and install instructions.", "Uygulamanızı normal bir sayfada ekran görüntüleri, avantajlar ve yükleme yönergeleriyle anlatın."), l("Create a scannable code that opens your app, and export it as SVG or PNG.", "Uygulamanızı açan okunabilir bir kod oluşturun; SVG veya PNG olarak dışa aktarın."), l("Offer a small, dismissible install invitation only where it respects the visitor.", "Küçük ve kapatılabilir bir yükleme davetini yalnızca ziyaretçiye saygılı olduğu yerde sunun.")}
	if step == 5 && len(issues) == 0 {
		issues = check
	}
	status, kind := l("Not published", "Yayımlanmadı"), "quiet"
	if s.Live != nil {
		status, kind = l("Published", "Yayında"), "ok"
		if diff {
			status, kind = l("Unpublished draft changes", "Yayımlanmamış taslak değişiklikleri"), "warn"
		}
	}
	publishedFlag := ""
	if justPublished {
		publishedFlag = ` data-pwa-just-published="1"`
	}
	u.w(`<div id="pwa-admin-screen"` + publishedFlag + ` data-lang="` + l("en", "tr") + `" data-pwa-home="` + esc(layout.Home) + `" data-pwa-uploads="` + esc(layout.Uploads) + `" data-pwa-rest="` + esc(layout.Rest) + `"><input type="hidden" name="pwa_step" value="` + strconv.Itoa(step) + `"><input type="hidden" name="pwa_studio_revision" value="` + studioRevision(st) + `"><header class="pwa-masthead"><p>` + esc(descriptions[0]) + `</p><span class="pwa-pill pwa-` + kind + `">` + esc(status) + `</span></header>`)
	u.w(`<nav class="pwa-groups" aria-label="` + u.say("Web App sections", "Web App bölümleri") + `">`)
	activeGroup := groupForStep(step)
	for i, group := range adminGroups {
		active := ""
		if i == activeGroup {
			active = ` aria-current="page"`
		}
		name := group.LabelEN
		if u.l("en", "tr") == "tr" {
			name = group.LabelTR
		}
		u.w(controlButton("pwa_tab", strconv.Itoa(groupDefault(group)), name, "pwa-group", active))
	}
	u.w(`</nav>`)
	u.w(`<nav class="pwa-tabs" aria-label="` + u.say("Sections", "Bölümler") + `">`)
	for _, item := range adminGroups[activeGroup].Steps {
		active := ""
		if item == step {
			active = ` aria-current="page"`
		}
		u.w(controlButton("pwa_tab", strconv.Itoa(item), names[item], "pwa-tab", active))
	}
	u.w(`</nav>`)
	if setup && step > 0 {
		u.w(`<div class="pwa-setup"><strong>` + u.say("First-time setup", "İlk kurulum") + `</strong><span>` + fmt.Sprintf(u.say("Step %d of 5", "%d / 5. adım"), step) + `</span><progress max="5" value="` + strconv.Itoa(step) + `" aria-label="` + u.say("Setup progress", "Kurulum ilerlemesi") + `"></progress></div>`)
	}
	if v.PublicationStale {
		u.w(`<div class="pwa-alert pwa-error" role="alert" id="pwa-publication-incomplete"><strong>` + u.say("The Studio publication is incomplete.", "Studio yayını tamamlanmadı.") + `</strong><p>` + u.say("The published install-experience content belongs to a different Web App publication, so the Studio islands, landing page, QR code and install banner are not shown on the public site. This retry only completes the Studio write; it never changes the published Web App.", "Yayımlanan yükleme deneyimi içeriği farklı bir Web App yayınına ait olduğu için Studio adası, açılış sayfası, QR kod ve yükleme bandı herkese açık sitede gösterilmiyor. Bu yeniden deneme yalnızca Studio yazımını tamamlar; yayımlanan Web App’i değiştirmez.") + `</p><div class="pwa-toolbar">` + controlButton("pwa_action", "retry_studio", l("Retry Studio publication", "Studio yayınını yeniden dene"), "button button-primary", "") + `</div></div>`)
	}
	if justPublished {
		u.w(`<div class="pwa-alert" role="status"><strong>` + u.say("Your Web App configuration has been published.", "Web App yapılandırmanız yayımlandı.") + `</strong><p>` + u.say("The page cache is purged automatically when possible. Test the result on the public site; installation varies by browser.", "Sayfa önbelleği mümkün olduğunda otomatik temizlenir. Sonucu herkese açık sitede deneyin; yükleme tarayıcıya göre değişir.") + `</p><p class="pwa-muted" id="pwa-cache-purge-status" role="status">` + u.say("Purging the page cache…", "Sayfa önbelleği temizleniyor…") + `</p><div class="pwa-toolbar">` + linkButton(c.Start, l("Visit website", "Siteyi ziyaret et")) + tabButton(5, l("Installation checks", "Yükleme kontrolleri")) + `</div></div>`)
	}
	if confirmUnpublish {
		u.w(`<div class="pwa-alert" role="alert"><strong>` + u.say("Unpublish the Web App?", "Web App yayından kaldırılsın mı?") + `</strong><p>` + u.say("Public install metadata will be removed. The saved draft and existing installations are kept.", "Herkese açık yükleme bilgileri kaldırılır. Kayıtlı taslak ve mevcut kurulumlar kalır.") + `</p><div class="pwa-toolbar">`)
		u.action("unpublish_confirm", l("Confirm unpublish", "Yayından kaldırmayı onayla"), true, ``)
		u.w(tabButton(0, l("Cancel", "İptal")) + `</div></div>`)
	}
	layoutClass := "pwa-layout"
	if step == designStep || step == shotsStep || step == landingStep || step == qrStep || step == promotionStep {
		layoutClass += " pwa-layout-single"
	}
	u.w(`<div class="` + layoutClass + `"><section class="pwa-panel" aria-label="` + esc(names[step]) + `">`)
	u.heading(names[step], descriptions[step])
	if len(issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Needs attention", "Dikkat gerekiyor") + `</h3><ul>`)
		for _, e := range issues {
			u.w(`<li>` + esc(issue(e, l)))
			if p := issueStep(e); step == 5 && p > 0 {
				u.w(` ` + tabButton(p, l("Edit ", "Düzenle: ")+names[p]))
			}
			u.w(`</li>`)
		}
		u.w(`</ul></div>`)
	}
	switch step {
	case 0:
		u.dashboard(s, st, c, check)
	case 1:
		u.identity(c, s.Identity != "")
	case 2:
		u.branding(c)
	case 3:
		u.screenshots(c)
	case 4:
		u.installation(c)
	case 5:
		u.publish(c, s.Live, diff, len(issues) == 0, check, st)
	case designStep:
		u.designer(st, v.Design, v.FieldIssues, v.Warnings)
	case shotsStep:
		u.shotDesigner(st, v.ShotIssues, v.ShotsSaved, v.ShotAdded, v.ShotsBatchAdded)
	case landingStep:
		u.landing(st, v.Landing, v.LandingIssues, v.LandingSaved)
	case qrStep:
		u.qr(st, v.QR, v.QRIssues, v.QRSaved)
	case promotionStep:
		u.promotion(st, v.Promotion, v.PromotionIssues, v.PromotionSaved)
	}
	if step >= 1 && step <= 4 {
		u.w(`<div class="pwa-actions"><span class="pwa-save-state" role="status">` + u.say("Editing saved draft", "Kayıtlı taslak düzenleniyor") + `</span><div class="pwa-toolbar">`)
		if setup {
			u.action("back", l("Back", "Geri"), false, ``)
			u.action("next", l("Save and continue", "Kaydet ve devam et"), true, ``)
		} else {
			u.w(`<button type="button" class="button pwa-discard" hidden>` + u.say("Discard changes", "Değişiklikleri geri al") + `</button>`)
			u.action("save", l("Save draft", "Taslağı kaydet"), true, ` data-save-draft`)
			u.action("review", l("Review & publish", "İncele ve yayımla"), false, ``)
		}
		u.w(`</div></div>`)
	}
	if step == shotsStep || step == landingStep || step == qrStep || step == promotionStep {
		u.w(`<div class="pwa-actions"><span class="pwa-save-state" role="status">` + u.say("Editing saved draft", "Kayıtlı taslak düzenleniyor") + `</span><div class="pwa-toolbar"><button type="button" class="button pwa-discard" hidden>` + u.say("Discard changes", "Değişiklikleri geri al") + `</button>`)
		u.action("save", l("Save draft", "Taslağı kaydet"), true, ` data-save-draft`)
		u.w(tabButton(5, l("Review & publish", "İncele ve yayımla")) + `</div></div>`)
	}
	preview := c
	origin := l("Saved draft", "Kayıtlı taslak")
	if step == 0 && s.Live != nil {
		preview = *s.Live
		origin = l("Published configuration", "Yayımlanan ayarlar")
	}
	u.w(`</section>`)
	if step != designStep && step != shotsStep && step != landingStep && step != qrStep && step != promotionStep {
		u.preview(preview, origin)
	}
	u.w(`</div></div>`)
	return u.String()
}

func (u *adminUI) dashboard(s config.State, st studio.State, c config.Config, check []string) {
	l := u.l
	view := c
	if s.Live != nil {
		view = *s.Live
	}
	published := s.Live != nil
	live := studio.Sections{}
	if st.Live != nil {
		live = *st.Live
	}
	normalized, draftIssues := config.Normalize(c, u.site)
	_, liveIssues := config.Normalize(view, u.site)
	pending := !published || len(draftIssues) > 0 || !equalPublication(*s.Live, normalized) || studioPendingFor(st, s.Live, u.site)
	status, kind := l("Not published", "Yayımlanmadı"), "quiet"
	if published {
		status, kind = l("Published", "Yayında"), "ok"
		if pending {
			status, kind = l("Unpublished changes pending", "Yayımlanmamış değişiklikler var"), "warn"
		}
	}
	pill := func(on bool) string {
		if on {
			return `<span class="pwa-pill pwa-ok">` + u.say("On", "Açık") + `</span>`
		}
		return `<span class="pwa-pill pwa-quiet">` + u.say("Off", "Kapalı") + `</span>`
	}
	off := l("Off — Set up", "Kapalı — Kur")

	// Published identity and publication state.
	u.w(`<div class="pwa-overview">`)
	u.icon(view, "")
	u.w(`<div><h3>` + esc(view.Name) + `</h3><p>` + esc(view.Description) + `</p>`)
	site, _ := url.Parse(u.site)
	if site != nil {
		u.w(`<p class="pwa-muted">` + esc(site.Host) + ` · ` + esc(u.display(view.Display)) + `</p>`)
	}
	u.w(`<p class="pwa-status-line"><span class="pwa-pill pwa-` + kind + `">` + esc(status) + `</span>`)
	if s.Updated != "" {
		u.w(` <span class="pwa-muted">` + u.say("Last publication: ", "Son yayın: ") + esc(u.date(s.Updated)) + `</span>`)
	}
	u.w(`</p></div></div>`)

	// Native install readiness: the existing checks, unchanged.
	u.w(`<h3 class="pwa-block-title">` + u.say("Native install readiness", "Tarayıcıdan yükleme hazırlığı") + `</h3>`)
	if published {
		u.rows(u.checklist(view, liveIssues))
	} else {
		u.rows(u.checklist(c, check))
	}

	// One compact status row per optional module. Off is a neutral state, never
	// an error: nothing here blocks publishing the core app.
	// F5 (phase 8b): one compact row per module instead of a stacked card:
	// name, status chip, one-line summary and the actions on one line at wide
	// widths (two lines on phones). Content and actions are unchanged.
	module := func(name, state, detail, action string) {
		u.w(`<li class="pwa-module"><span class="pwa-module-name">` + esc(name) + `</span>` + state + `<span class="pwa-module-summary">` + detail + `</span><span class="pwa-module-actions">` + action + `</span></li>`)
	}
	button := func(step int, label string) string {
		return controlButton("pwa_tab", strconv.Itoa(step), label, "button", "")
	}
	// Screenshot gallery: counts plus the same image warnings the Publish tab
	// shows, taken from the published snapshot when there is one.
	mobile, desktop := countImages(view.Mobile), countImages(view.Desktop)
	shotWarnings := 0
	for _, e := range liveIssues {
		if e == "mobile" || e == "desktop" || strings.HasPrefix(e, "mobile_") || strings.HasPrefix(e, "desktop_") {
			shotWarnings++
		}
	}
	shotDetail := fmt.Sprintf(l("%d mobile · %d desktop", "%d mobil · %d masaüstü"), mobile, desktop)
	if shotWarnings > 0 {
		shotDetail += ` · <span class="pwa-field-error">` + fmt.Sprintf(l("%d warnings", "%d uyarı"), shotWarnings) + `</span>`
	} else if mobile+desktop == 0 {
		shotDetail = l("Off — Set up", "Kapalı — Kur") + ` · ` + fmt.Sprintf(l("%d mobile · %d desktop", "%d mobil · %d masaüstü"), mobile, desktop)
	}
	landingURL := ""
	if live.Landing.Enabled {
		landingURL = landingPageURL(u.site, live.Landing.Path)
	}
	landingDetail := off
	if live.Landing.Enabled {
		landingDetail = `<code>` + esc(live.Landing.Path) + `</code>`
		if landingURL != "" {
			landingDetail += ` · ` + `<a href="` + esc(landingURL) + `">` + esc(landingURL) + `</a>`
		}
		landingDetail += ` · ` + u.say("page not verified in this browser", "sayfa bu tarayıcıda doğrulanmadı")
	}
	qrDetail := off
	if live.QR.Enabled {
		target := live.QR.Generated.URL
		if target == "" {
			target = u.l("Generated at the next publish", "Bir sonraki yayında oluşturulur")
		}
		qrDetail = `<code>` + esc(target) + `</code>`
	}
	promoDetail := off
	if live.Promotion.Enabled {
		promoDetail = esc(u.l(placementNameEN(live.Promotion.Placement), placementNameTR(live.Promotion.Placement)))
	}
	u.w(`<h3 class="pwa-block-title">` + u.say("Modules", "Modüller") + `</h3><ul class="pwa-modules">`)
	module(l("Install experience", "Yükleme deneyimi"), pill(published && live.Design.Enabled),
		func() string {
			if !published || !live.Design.Enabled {
				return off
			}
			return esc(u.l(templateLabelEN(live.Design.Template), templateLabelTR(live.Design.Template)))
		}(),
		button(designStep, l("Edit install design", "Yükleme tasarımını düzenle")))
	module(l("Screenshot gallery", "Ekran görüntüsü galerisi"), func() string {
		if mobile+desktop > 0 {
			return `<span class="pwa-pill pwa-ok">` + u.say("On", "Açık") + `</span>`
		}
		return `<span class="pwa-pill pwa-quiet">` + u.say("Off", "Kapalı") + `</span>`
	}(), shotDetail, button(shotsStep, l("Design screenshots", "Ekran görüntüsü tasarla"))+button(3, l("Manage gallery", "Galeriyi yönet")))
	landingActions := button(landingStep, l("Landing page settings", "Açılış sayfası ayarları"))
	if landingURL != "" {
		landingActions = linkButton(landingURL, l("View landing page", "Açılış sayfasını gör")) + landingActions
	}
	module(l("Landing page", "Açılış sayfası"), pill(published && live.Landing.Enabled), landingDetail, landingActions)
	module(l("QR code", "QR kod"), pill(published && live.QR.Enabled), qrDetail,
		button(qrStep, l("Download QR", "QR kodunu indir")))
	module(l("Install promotion", "Yükleme tanıtımı"), pill(published && live.Promotion.Enabled), promoDetail,
		button(promotionStep, l("Configure promotion", "Tanıtımı yapılandır")))
	verification := `<span class="pwa-pill pwa-quiet">` + u.say("Not run", "Çalıştırılmadı") + `</span>`
	u.w(`<li class="pwa-module"><span class="pwa-module-name">` + u.say("Live verification", "Canlı doğrulama") + `</span>` + verification + `<span class="pwa-module-summary" data-pwa-live-result>` + u.say("No live check result is recorded in this browser.", "Bu tarayıcıda kayıtlı canlı kontrol sonucu yok.") + `</span><span class="pwa-module-actions">` + button(5, l("Open live check", "Canlı kontrolü aç")) + `</span></li>`)
	u.w(`</ul>`)
	// QR drift warnings (ARCHITECTURE §10.6): the published code encodes the
	// absolute address and the target chosen at publish time, so a changed site
	// address and a landing-page fallback stay visible on the dashboard.
	if g := live.QR.Generated; live.QR.Enabled && g.SVG != "" {
		current, _ := qrHomeURL(u.site)
		if g.Home != "" && current != "" && strings.TrimRight(current, "/") != strings.TrimRight(g.Home, "/") {
			u.w(`<div class="pwa-alert pwa-warn" role="status"><p>` + u.say("The site address changed since the published QR code was generated (", "Yayımlanan QR kod oluşturulduğundan beri site adresi değişti (") + esc(g.Home) + u.say("). The code still opens the old address: publish the Web App again to regenerate it.", "). Kod hâlâ eski adresi açıyor: yeniden oluşturmak için Web App’i tekrar yayımlayın.") + `</p></div>`)
		}
		if g.Fallback {
			u.w(`<div class="pwa-alert pwa-warn" role="status"><p>` + u.say("The published QR code points at the website home because the landing page was disabled or not published when it was generated.", "Yayımlanan QR kod web sitesi ana sayfasını gösteriyor; oluşturulduğunda açılış sayfası kapalıydı veya yayımlanmamıştı.") + `</p></div>`)
		}
	}

	// Actions: every optional module plus publication, nothing else.
	u.w(`<div class="pwa-toolbar pwa-dashboard-actions">`)
	if pending {
		u.w(controlButton("pwa_tab", "5", l("Publish changes", "Değişiklikleri yayımla"), "button button-primary", ""))
	}
	primary := l("Edit application", "Uygulamayı düzenle")
	if s.Identity == "" {
		primary = l("Start setup", "Kuruluma başla")
	}
	u.w(controlButton("pwa_tab", "1", primary, "button", ""))
	if published && config.Internal(view.Start) {
		u.w(linkButton(view.Start, l("Visit website", "Siteyi ziyaret et")))
	}
	u.w(`</div>`)

	// Optional enhancements: shown after the core app is published while at
	// least one module is still off. Dismissible, never blocking (a browser
	// without JavaScript simply keeps the visible checklist).
	enabled := map[string]bool{
		"design": live.Design.Enabled, "landing": live.Landing.Enabled,
		"qr": live.QR.Enabled, "promotion": live.Promotion.Enabled,
	}
	if published && (!enabled["design"] || !enabled["landing"] || !enabled["qr"] || !enabled["promotion"] || mobile+desktop == 0) {
		u.w(`<section class="pwa-enhancements" data-pwa-enhancements aria-labelledby="pwa-enhancements-title"><div class="pwa-enhancements-head"><h3 id="pwa-enhancements-title">` + u.say("Optional enhancements", "İsteğe bağlı geliştirmeler") + `</h3><button type="button" class="button pwa-enhancement-dismiss" data-pwa-enhancements-dismiss hidden>` + u.say("Dismiss", "Gizle") + `</button></div><p>` + u.say("Your app is installable. These modules make it more inviting; none of them is required and none blocks publishing.", "Uygulamanız yüklenebilir. Bu modüller onu daha davetkâr yapar; hiçbiri zorunlu değildir ve hiçbiri yayımlamayı engellemez.") + `</p><ul>`)
		for _, item := range []struct {
			on   bool
			step int
			name string
			desc string
		}{
			{enabled["design"], designStep, l("Install experience", "Yükleme deneyimi"), l("Design the interface visitors see before the browser dialog.", "Ziyaretçilerin tarayıcı penceresinden önce göreceği arayüzü tasarlayın.")},
			{mobile+desktop > 0, 3, l("Screenshots", "Ekran görüntüleri"), l("Show what the app looks like before installing.", "Yüklemeden önce uygulamanın nasıl göründüğünü gösterin.")},
			{enabled["landing"], landingStep, l("Landing page", "Açılış sayfası"), l("Describe the app on a normal page with install instructions.", "Uygulamayı yükleme yönergeleriyle normal bir sayfada anlatın.")},
			{enabled["qr"], qrStep, l("QR code", "QR kod"), l("Open the app from printed material.", "Uygulamayı basılı malzemeden açın.")},
			{enabled["promotion"], promotionStep, l("Install promotion", "Yükleme tanıtımı"), l("Offer a small, dismissible install invitation.", "Küçük ve kapatılabilir bir yükleme daveti sunun.")},
		} {
			if item.on {
				continue
			}
			u.w(`<li><span>` + esc(item.name) + `</span><span class="pwa-muted">` + esc(item.desc) + `</span>` + button(item.step, l("Set up", "Kur")) + `</li>`)
		}
		u.w(`</ul></section>`)
	}

	u.details(l("Manage publication and technical details", "Yayın yönetimi ve teknik ayrıntılar"))
	u.para("Offline access is unavailable on this host. Standard installation may still be available in supported browsers.", "Bu sunucuda çevrimdışı erişim kullanılamıyor. Desteklenen tarayıcılarda normal yükleme kullanılabilir.")
	if s.Live != nil {
		u.w(`<div class="pwa-toolbar">` + linkButton(base()+manifestPath, l("View manifest", "Manifesti gör")))
		u.action("unpublish", l("Unpublish", "Yayından kaldır"), false, ` data-unpublish`)
		u.w(`</div>`)
	}
	u.closeDetails()
}

func templateLabelEN(t string) string {
	switch t {
	case "minimal":
		return "Minimal"
	case "appstore":
		return "App Store style"
	case "sheet":
		return "Bottom sheet"
	case "dialog":
		return "Desktop dialog"
	case "banner":
		return "Compact banner"
	case studio.AutoTemplate:
		return "Automatic"
	}
	return t
}

func templateLabelTR(t string) string {
	switch t {
	case "minimal":
		return "Minimal"
	case "appstore":
		return "Uygulama mağazası"
	case "sheet":
		return "Alt panel"
	case "dialog":
		return "Masaüstü penceresi"
	case "banner":
		return "Kompakt şerit"
	case studio.AutoTemplate:
		return "Otomatik"
	}
	return t
}

func (u *adminUI) identity(c config.Config, locked bool) {
	l := u.l
	u.w(`<div class="pwa-form-grid">`)
	u.input("name", l("Application name", "Uygulama adı"), c.Name, 120, l("The full name visitors see when installing your app.", "Ziyaretçilerin yüklemede göreceği tam ad."), false)
	u.input("short_name", l("Short name", "Kısa ad"), c.ShortName, 32, l("Used on smaller screens and under the app icon.", "Küçük ekranlarda ve simgenin altında kullanılır."), false)
	u.w(`</div><div class="pwa-field"><label for="pwa_description">` + u.say("Description", "Açıklama") + `</label><textarea id="pwa_description" name="description" rows="4" maxlength="1000" aria-describedby="pwa-description-help">` + esc(c.Description) + `</textarea><p id="pwa-description-help" class="pwa-muted">` + u.say("Aim for about 300 characters; browsers may shorten longer descriptions.", "Yaklaşık 300 karakter önerilir; tarayıcılar uzun açıklamaları kısaltabilir.") + ` <span data-counter="pwa_description">` + strconv.Itoa(len([]rune(c.Description))) + ` / 1000</span></p></div>`)
	u.selectInput("lang", l("Language", "Dil"), c.Lang, []choice{{"en", "English"}, {"en-US", "English (United States)"}, {"en-GB", "English (UK)"}, {"tr", "Türkçe"}, {"tr-TR", "Türkçe (Türkiye)"}, {"de", "Deutsch"}, {"fr", "Français"}, {"es", "Español"}, {"ar", "العربية"}, {"ja", "日本語"}})
	u.details(l("Advanced settings", "Gelişmiş ayarlar"))
	u.input("app_id", l("Stable application ID", "Sabit uygulama kimliği"), c.ID, 512, l("Browsers use this to recognize the same app. It locks after first publication and cannot be edited or reset, even after unpublishing. Moving the site to another address or subdirectory later means a different app: existing installs keep opening the old address, and visitors must install again.", "Tarayıcılar aynı uygulamayı bununla tanır. İlk yayından sonra kilitlenir; yayından kaldırılsa bile düzenlenemez veya sıfırlanamaz. Siteyi sonradan başka bir adrese veya alt dizine taşımak farklı bir uygulama demektir: mevcut kurulumlar eski adresi açmaya devam eder ve ziyaretçilerin yeniden yüklemesi gerekir."), locked)
	u.w(`<div class="pwa-form-grid">`)
	u.input("start", l("Start page", "Başlangıç sayfası"), c.Start, 512, l("The page opened at launch. / means the home page.", "Açılışta gösterilecek sayfa. / ana sayfa demektir."), false)
	u.input("scope", l("Application coverage", "Uygulamanın kapsadığı yollar"), c.Scope, 512, l("/ covers the whole site; /news/ limits the app to that section. End with /.", "/ tüm siteyi, /haberler/ yalnızca o bölümü kapsar. / ile bitirin."), false)
	u.w(`</div>`)
	u.selectInput("dir", l("Text direction", "Metin yönü"), c.Dir, []choice{{"auto", l("Automatic", "Otomatik")}, {"ltr", l("Left to right", "Soldan sağa")}, {"rtl", l("Right to left", "Sağdan sola")}})
	u.closeDetails()
}

func (u *adminUI) branding(c config.Config) {
	l := u.l
	u.w(`<h3>` + u.say("App icon", "Uygulama simgesi") + `</h3><div class="pwa-brand-primary">`)
	u.w(`<div class="pwa-icon-samples" role="group" aria-label="` + u.say("Illustrative icon shapes", "Örnek simge biçimleri") + `">`)
	u.icon(c, "")
	u.icon(c, "pwa-circle")
	u.w(`</div><div>`)
	u.para("Use one image of at least 512 × 512 pixels. We can center-crop and create the PNG sizes using your site’s Media Library.", "En az 512 × 512 piksellik tek bir görsel kullanın. Merkezden kırpıp PNG boyutlarını sitenizin Medya Kitaplığı’nda oluşturabiliriz.")
	u.w(`<button type="button" class="button button-primary" id="pwa-generate-icon" hidden>` + u.say("Choose source image", "Kaynak görseli seç") + `</button><input type="file" accept="image/png,image/jpeg" id="pwa-icon-source" hidden><p class="pwa-muted" id="pwa-icon-status" role="status"></p></div></div>`)
	u.details(l("Individual icons and generation options", "Tek tek simgeler ve oluşturma seçenekleri"))
	u.w(`<div class="pwa-form-grid"><div class="pwa-field"><label for="pwa-icon-padding">` + u.say("Icon padding", "Simge iç boşluğu") + `</label><select id="pwa-icon-padding"><option value="0">0%</option><option value="10">10%</option><option value="20">20%</option></select></div><label class="pwa-check-input"><input type="checkbox" id="pwa-icon-background"> ` + u.say("Fill transparent areas with the app background color", "Saydam alanları uygulamanın arka plan rengiyle doldur") + `</label></div>`)
	u.para("Generated icons replace these draft variants but never delete original Media Library files. Maskable variants are not generated.", "Oluşturulan simgeler bu taslak boyutların yerini alır; Medya Kitaplığı’ndan dosya silmez. Maskelenebilir simgeler oluşturulmaz.")
	u.w(`<input type="hidden" name="pwa_inline_media" value="1">` + mediaHint(l) + `<div class="pwa-icon-list">` + mediaCard("icon192", "192 × 192 PNG", 192, c.Icon192, l) + mediaCard("icon512", "512 × 512 PNG", 512, c.Icon512, l) + mediaCard("apple", "180 × 180 PNG · Apple", 180, c.Apple, l) + `</div>`)
	u.closeDetails()
	u.w(`<h3 class="pwa-block-title">` + u.say("Colors", "Renkler") + `</h3><div class="pwa-form-grid">` + colorControl("theme", l("Theme color", "Tema rengi"), c.Theme) + colorControl("background", l("Background color", "Arka plan rengi"), c.Background) + `</div>`)
	u.para("Theme color can tint app controls; background color is used on compatible launch surfaces.", "Tema rengi uygulama kontrollerini renklendirebilir; arka plan rengi uyumlu açılış ekranlarında kullanılır.")
	u.w(`<h3 class="pwa-block-title">` + u.say("App behavior", "Uygulama davranışı") + `</h3>`)
	opts := []choice{{"standalone", l("Standalone (recommended)", "Bağımsız pencere (önerilen)")}, {"fullscreen", l("Fullscreen without browser controls", "Tarayıcı kontrolleri olmadan tam ekran")}, {"minimal-ui", l("Minimal browser controls", "Az sayıda tarayıcı kontrolü")}, {"browser", l("Normal browser window", "Normal tarayıcı penceresi")}}
	u.selectInput("display", l("Display mode", "Görünüm modu"), c.Display, opts)
	u.details(l("Screen orientation", "Ekran yönü"))
	u.selectInput("orientation", l("Preferred orientation", "Tercih edilen yön"), c.Orientation, []choice{{"any", l("Automatic", "Otomatik")}, {"natural", l("Device default", "Cihaz varsayılanı")}, {"portrait", l("Portrait", "Dikey")}, {"landscape", l("Landscape", "Yatay")}, {"portrait-primary", l("Primary portrait", "Birincil dikey")}, {"portrait-secondary", l("Secondary portrait", "İkincil dikey")}, {"landscape-primary", l("Primary landscape", "Birincil yatay")}, {"landscape-secondary", l("Secondary landscape", "İkincil yatay")}})
	u.para("Browsers and devices decide which modes to honor.", "Hangi modların uygulanacağına tarayıcı ve cihaz karar verir.")
	u.closeDetails()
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

func (u *adminUI) publish(c config.Config, published *config.Config, diff, valid bool, errs []string, st studio.State) {
	studioDraft := studioPendingFor(st, published, u.site)
	live := published != nil
	u.w(`<div class="pwa-overview">`)
	u.icon(c, "")
	u.w(`<div><h3>` + esc(c.Name) + `</h3><p>` + esc(c.Description) + `</p><dl class="pwa-summary"><dt>` + u.say("Start page", "Başlangıç sayfası") + `</dt><dd><code>` + esc(c.Start) + `</code></dd><dt>` + u.say("Display mode", "Görünüm") + `</dt><dd>` + esc(u.display(c.Display)) + `</dd><dt>` + u.say("Theme color", "Tema rengi") + `</dt><dd>` + esc(c.Theme) + `</dd><dt>` + u.say("Screenshots", "Ekran görüntüleri") + `</dt><dd>` + fmt.Sprintf(u.say("%d mobile · %d desktop", "%d mobil · %d masaüstü"), countImages(c.Mobile), countImages(c.Desktop)) + `</dd></dl></div></div>`)
	u.w(`<nav class="pwa-subnav" aria-label="` + u.say("Publish sections", "Yayımlama bölümleri") + `"><a href="#pwa-live-check-panel">` + u.say("Live check", "Canlı kontrol") + `</a></nav>`)
	checks := u.checklist(c, errs)
	// Manifest configuration is already the current page; do not offer a redundant self-action.
	checks[2].step = 0
	u.w(`<h3 class="pwa-block-title">` + u.say("Required checks", "Zorunlu kontroller") + `</h3>`)
	u.rows([]readiness{checks[0], checks[1], checks[2], checks[6]})
	u.w(`<h3 class="pwa-block-title">` + u.say("Recommended improvements", "Önerilen iyileştirmeler") + `</h3>`)
	u.rows(checks[3:6])
	if studioDraft {
		u.w(`<p class="pwa-alert"><strong>` + u.say("Install-interface changes are waiting in the draft.", "Yükleme arayüzü değişiklikleri taslakta bekliyor.") + `</strong> ` + u.say("Publishing below saves the app settings and the install experience in one action.", "Aşağıdaki yayımlama, uygulama ayarlarını ve yükleme deneyimini tek eylemde yayımlar.") + `</p>`)
	}
	u.w(`<h3 class="pwa-block-title">` + u.say("Browser verification", "Tarayıcı doğrulaması") + `</h3>`)
	u.rows(checks[7:])
	u.liveCheck(published, st)
	if live && config.Internal(c.Start) {
		u.w(linkButton(c.Start, u.l("Test installation on the live site", "Canlı sitede yüklemeyi dene")))
	}
	u.w(`<p class="pwa-muted">` + u.say("After publishing, go to Pursae Cache → Toolbox → Purge All. This plugin does not clear the page cache automatically.", "Yayımladıktan sonra Pursae Cache → Toolbox → Purge All yoluyla önbelleği temizleyin. Eklenti sayfa önbelleğini otomatik temizlemez.") + `</p>`)
	u.details(u.l("Installation troubleshooting", "Yükleme sorunlarını giderme"))
	u.para("If the install option or screenshots are missing, purge Pursae Cache and your CDN or proxy cache, then close and reopen the public HTTPS page on your phone. On Android compare with Chrome to check whether the behavior is browser-specific.", "Yükleme seçeneği veya ekran görüntüleri yoksa Pursae Cache ile varsa CDN veya proxy önbelleğini temizleyin. Telefondaki sekmeyi kapatıp herkese açık HTTPS sayfasını yeniden açın. Android’de farkın tarayıcıdan kaynaklanıp kaynaklanmadığını Chrome ile karşılaştırın.")
	u.closeDetails()
	u.w(`<div class="pwa-actions">`)
	// A Studio-only change must still be publishable: the Publish tab is the one
	// place that writes both stores (publish.go), so hiding the button would make
	// the install-experience draft unpublishable.
	if valid && (diff || studioDraft) {
		label := u.l("Publish Web App", "Web App’i yayımla")
		if live {
			label = u.l("Publish changes", "Değişiklikleri yayımla")
		}
		u.action("publish", label, true, ``)
	} else if valid {
		u.w(`<span class="pwa-pill pwa-ok">` + u.say("Up to date", "Güncel") + `</span>`)
	}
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
