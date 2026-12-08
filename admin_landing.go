package main

// Phase 4: the admin "Landing page" tab (spec module 3).
//
// This file owns the server side of the landing module: the tab shell, the
// Studio-draft save path, the validation messages and the DRAFT preview, which
// is rendered by the same Go renderer as the public page. The browser script
// (assets/js/admin-landing.js) only adds the page picker verification, the
// optional "Create landing page" action and the preview/template switching.
//
// The plugin never edits or deletes the page it may have created: the only
// stored value is landing.owned_page_id, used for the "Edit page" link.

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/landing"
	"example.org/pursae-web-app/internal/studio"
)

// landingStep is the admin tab index of the landing page module. The rc.2 tabs
// (0-5), the Phase 2 designer (6) and the Phase 3 screenshot designer (7) keep
// their numbers.
const landingStep = 8

// formLanding maps the submitted landing controls to the stored shape. Every
// clean, default and limit check happens in internal/studio (Normalize /
// ValidateLanding), so the server never trusts the browser.
func formLanding(f map[string]string, current studio.Landing) studio.Landing {
	get := func(key string) string { return strings.TrimSpace(f[key]) }
	on := func(key string) bool { return f[key] == "1" || f[key] == "on" }
	l := current
	l.Enabled = on("landing_enabled")
	l.Template = get("landing_template")
	l.Path = get("landing_path")
	l.Headline = get("landing_headline")
	l.Intro = get("landing_intro")
	l.FullDescription = get("landing_full_description")
	l.SupportURL = get("landing_support_url")
	l.ShowQR = on("landing_show_qr")
	if _, ok := f["landing_owned_page_id"]; ok {
		if id, err := strconv.Atoi(get("landing_owned_page_id")); err == nil && id >= 0 {
			l.OwnedPageID = id
		} else {
			l.OwnedPageID = -1 // reports the range error instead of silently keeping a value
		}
	}
	// Benefits: an entirely empty list means "inherit the Install experience
	// benefits", so empty slots are stored as nothing at all.
	benefits := make([]string, 0, studio.MaxBenefits)
	for i := 1; i <= studio.MaxBenefits; i++ {
		benefits = append(benefits, get("landing_benefit_"+strconv.Itoa(i)))
	}
	l.Benefits = benefits
	faq := make([]studio.FAQEntry, 0, studio.MaxFAQ)
	for i := 1; i <= studio.MaxFAQ; i++ {
		q := get("landing_faq_q_" + strconv.Itoa(i))
		a := get("landing_faq_a_" + strconv.Itoa(i))
		if q == "" && a == "" {
			continue
		}
		faq = append(faq, studio.FAQEntry{Q: q, A: a})
	}
	l.FAQ = faq
	return l
}

// landingFieldErrors filters the module errors down to the fields this tab owns.
func landingFieldErrors(errs []studio.FieldError) []studio.FieldError {
	out := make([]studio.FieldError, 0, len(errs))
	for _, e := range errs {
		if strings.HasPrefix(e.Field, "landing.") {
			out = append(out, e)
		}
	}
	return out
}

// landingPageURL is the absolute URL of the configured landing page, or "" when
// the stored path is not a safe same-site path. The path already contains the
// site's own prefix (it is validated with config.Internal and the site prefix),
// so only the origin is prepended: a subdirectory install must not get
// /sub/sub/app/.
func landingPageURL(site, path string) string {
	if !config.Internal(path) {
		return ""
	}
	root, err := url.Parse(site)
	if err != nil || root.Host == "" || root.User != nil || (root.Scheme != "https" && root.Scheme != "http") {
		return ""
	}
	return root.Scheme + "://" + root.Host + path
}

// landingDraftData builds the renderer input from the administrator's draft app
// and the draft landing section. It is only used inside the admin preview; the
// public page always uses buildLandingData with published data.
func landingDraftData(c config.Config, sections studio.Sections, l studio.Landing) landing.Data {
	return buildLandingData(c, sections, l)
}

// landingPayload is the data the shared Site Preview needs to render the draft
// landing component inside the framed page. The draft markup itself is
// server-rendered below (#pwa-landing-drafts) by the real public renderer; this
// payload only carries the public stylesheet URL the frame must load.
type landingPayload struct {
	Feature string `json:"feature"`
	CSS     string `json:"css"`
	Marker  string `json:"marker"`
}

// landingScreen renders the App download page feature (blueprint §10).
func (u *adminUI) landingScreen(s config.State, st studio.State, v adminRender) {
	l := v.Landing
	tr := u.l("en", "tr") == "tr"
	fieldErrors := map[string]studio.FieldError{}
	for _, e := range v.LandingIssues {
		if _, seen := fieldErrors[e.Field]; !seen {
			fieldErrors[e.Field] = e
		}
	}
	field := func(name, id, labelText, help, control string) {
		e, bad := fieldErrors[name]
		class := "pwa-field"
		if bad {
			class += " pwa-field-invalid"
			help = e.EN + " / " + e.TR
		}
		u.w(`<div class="` + class + `"><label for="pwa_` + id + `">` + esc(labelText) + `</label>` + control)
		if help != "" {
			u.w(`<p class="pwa-muted" id="help_` + id + `">` + esc(help) + `</p>`)
		}
		if bad {
			u.w(`<p class="pwa-field-error" role="alert">` + esc(e.EN) + `<br>` + esc(e.TR) + `</p>`)
		}
		u.w(`</div>`)
	}

	pageURL := landingPageURL(u.site, l.Path)
	cycle := landingCycle(s, st, l, u.site)
	example := ""
	if site := safeSiteURL(u.site); site != "" {
		example = strings.TrimRight(site, "/") + "/app"
	}
	payload, _ := json.Marshal(landingPayload{Feature: "landing", CSS: pluginAssetURL("css/landing.css"), Marker: landingMarker})

	u.w(`<div id="pwa-landing-admin" class="pwa-landing-admin" data-pwa-lang="` + u.l("en", "tr") + `">`)
	if v.LandingSaved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("App download page draft saved. Nothing is public until you publish.", "Uygulama indirme sayfası taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(v.LandingIssues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("App download page needs attention", "Uygulama indirme sayfasında düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range v.LandingIssues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	headEN, headTR, purposeEN, purposeTR := u.shareFeatureTitle("landing")
	_ = headEN
	_ = headTR
	u.w(`<p class="pwa-purpose">` + esc(u.l(purposeEN, purposeTR)))
	if example != "" {
		u.w(` ` + esc(u.say("For example ", "Örneğin ")) + `<code>` + esc(example) + `</code>`)
	}
	u.w(`</p>`)
	u.w(`<ul class="pwa-fact-row"><li>` + u.say("Optional", "İsteğe bağlı") + `</li><li>` + u.say("A normal page on your site", "Sitenizde normal bir sayfa") + `</li><li>` + u.say("Shareable", "Paylaşılabilir") + `</li><li>` + u.say("QR codes can point to it", "QR kodlar buraya yönelebilir") + `</li><li>` + u.say("No app store needed", "Uygulama mağazası gerekmez") + `</li></ul>`)

	u.shareEditorOpen("landing")

	// Flow: on/off, address, template. The rest is progressive disclosure.
	u.w(`<label class="pwa-toggle-row"><input type="checkbox" id="pwa_landing_enabled" name="landing_enabled" value="1"` + checked(l.Enabled) + `> <span>` + u.say("Use an app download page", "Uygulama indirme sayfası kullan") + `</span></label>`)
	u.w(`<p class="pwa-muted">` + u.say("The plugin never adds a route. You place the block or shortcode on a normal page.", "Eklenti yeni bir yol eklemez. Bloğu veya kısa kodu normal bir sayfaya siz yerleştirirsiniz.") + `</p>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("Address", "Adres") + `</h3>`)
	u.w(`<div class="pwa-form-grid">`)
	field("landing.path", "landing_path", u.l("Page address", "Sayfa adresi"), u.l("The same-site path of the page that contains the block or shortcode, for example /app/.", "Bloğu veya kısa kodu içeren sayfanın site içi yolu, örneğin /app/."), `<input type="text" id="pwa_landing_path" name="landing_path" value="`+esc(l.Path)+`" maxlength="320" autocomplete="off" aria-describedby="help_landing_path">`)
	u.w(`</div>`)
	u.w(`<p class="pwa-muted" id="pwa-landing-address-status" role="status" aria-live="polite">` + u.say("Enter an address to see whether it is free.", "Boş olup olmadığını görmek için bir adres girin.") + `</p>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("Page template", "Sayfa şablonu") + `</h3>`)
	u.w(`<fieldset class="pwa-template-picker pwa-landing-templates"><legend class="pwa-sr-only">` + u.say("Template", "Şablon") + `</legend>`)
	for _, opt := range []struct{ value, en, tr, detail string }{
		{"minimal", "Minimal", "Minimal", u.l("Icon, name, short description, install action and screenshots.", "Simge, ad, kısa açıklama, yükleme düğmesi ve ekran görüntüleri.")},
		{"showcase", "Application showcase", "Uygulama vitrini", u.l("Hero, feature highlights, separate mobile and desktop screenshot sections.", "Üst bölüm, öne çıkan özellikler, ayrı mobil ve masaüstü ekran görüntüsü bölümleri.")},
		{"editorial", "Editorial", "Editoryal", u.l("Typography-focused long description with a quiet install section.", "Tipografi odaklı uzun açıklama ve sade bir yükleme bölümü.")},
	} {
		label := opt.en
		if tr {
			label = opt.tr
		}
		u.w(`<label class="pwa-template-option"><input type="radio" name="landing_template" value="` + opt.value + `"` + isChecked(l.Template == opt.value) + `><span class="pwa-template-thumb pwa-landing-thumb pwa-landing-thumb-` + opt.value + `" aria-hidden="true"></span><span class="pwa-template-text"><strong>` + esc(label) + `</strong><span>` + esc(opt.detail) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	// Lifecycle state line: exactly one state. The browser confirms the
	// Published claim with the phase-1 landing destination check.
	u.w(`<h3 class="pwa-block-title">` + u.say("Page state", "Sayfa durumu") + `</h3>`)
	verifyAttr := ``
	if cycle.Verify {
		verifyAttr = ` data-pwa-verify-landing="` + esc(cycle.URL) + `" data-pwa-marker="` + esc(landingMarker) + `"`
	}
	u.lifecycleLine(cycle, "pwa-landing-lifecycle", verifyAttr)
	u.w(`<p class="pwa-muted" id="pwa-landing-verify-note" role="status" aria-live="polite"></p>`)

	// Page actions. Creating and connecting are explicit; the plugin never
	// overwrites or deletes a page.
	u.w(`<div class="pwa-toolbar pwa-landing-actions">`)
	u.w(`<button type="button" class="button button-primary" id="pwa-landing-create" data-pwa-create-page>` + u.say("Create page", "Sayfa oluştur") + `</button>`)
	u.w(`<button type="button" class="button" id="pwa-landing-connect" data-pwa-connect-page>` + u.say("Connect existing page", "Var olan sayfayı bağla") + `</button>`)
	u.w(`<button type="button" class="button" id="pwa-landing-check">` + u.say("Check the page", "Sayfayı kontrol et") + `</button>`)
	u.w(`<button type="button" class="button" id="pwa-landing-copy">` + u.say("Copy link", "Bağlantıyı kopyala") + `</button>`)
	if pageURL != "" {
		u.w(`<a class="button" id="pwa-landing-visit" href="` + esc(pageURL) + `" target="_blank" rel="noopener">` + u.say("Visit", "Ziyaret et") + `</a>`)
	}
	if l.OwnedPageID > 0 {
		u.w(`<a class="button" id="pwa-landing-edit" href="` + esc(base()+"/wp-admin/post?post="+strconv.Itoa(l.OwnedPageID)+"&action=edit") + `">` + u.say("Open page editor", "Sayfa düzenleyicisini aç") + `</a>`)
	}
	u.w(`</div>`)
	if l.OwnedPageID > 0 {
		u.w(`<button type="button" class="button" id="pwa-landing-publish-page" data-pwa-publish-page="` + strconv.Itoa(l.OwnedPageID) + `">` + u.say("Publish page", "Sayfayı yayımla") + `</button>`)
	}
	u.w(`<div class="pwa-field"><label for="pwa-landing-slug">` + u.say("Address for a new page", "Yeni sayfa için adres") + `</label><input type="text" id="pwa-landing-slug" value="app" maxlength="96"><p class="pwa-muted">` + u.say("Lowercase letters, digits and single hyphens. Used only by Create page.", "Küçük harf, rakam ve tek tire. Yalnızca Sayfa oluştur kullanır.") + `</p></div>`)
	initialStatusEN, initialStatusTR := "No page with this path was found. Check the path, or create the page first.", "Bu yolda bir sayfa bulunamadı. Yolu kontrol edin veya önce sayfayı oluşturun."
	if l.OwnedPageID > 0 {
		initialStatusEN, initialStatusTR = "This plugin created this page as a draft. Publish the page and the app to make it public.", "Bu sayfayı eklenti taslak olarak oluşturdu. Herkese açık yapmak için sayfayı ve uygulamayı yayımlayın."
	}
	u.w(`<p class="pwa-muted" id="pwa-landing-page-status" role="status" aria-live="polite">` + u.say(initialStatusEN, initialStatusTR) + `</p>`)

	// Customize: only the filled rows, plus Add actions. No empty placeholders.
	u.w(`<details class="pwa-details pwa-landing-customize"><summary>` + u.say("Customize the page", "Sayfayı özelleştir") + `</summary><div>`)
	u.w(`<div class="pwa-form-grid">`)
	field("landing.headline", "landing_headline", u.l("Headline", "Başlık"), u.l("Leave empty to use the application name.", "Uygulama adını kullanmak için boş bırakın."), `<input type="text" id="pwa_landing_headline" name="landing_headline" value="`+esc(l.Headline)+`" maxlength="120" aria-describedby="help_landing_headline">`)
	field("landing.intro", "landing_intro", u.l("Short introduction", "Kısa giriş"), u.l("Leave empty to use the published app description. Maximum 500 characters.", "Yayımlanan uygulama açıklamasını kullanmak için boş bırakın. En fazla 500 karakter."), `<input type="text" id="pwa_landing_intro" name="landing_intro" value="`+esc(l.Intro)+`" maxlength="500" aria-describedby="help_landing_intro">`)
	u.w(`</div>`)
	field("landing.full_description", "landing_full_description", u.l("Long description", "Uzun açıklama"), u.l("Optional landing-only text. Empty uses the published app description. Maximum 2,000 characters.", "İsteğe bağlı, yalnızca bu sayfaya özel metin. Boşsa yayımlanan uygulama açıklaması kullanılır. En fazla 2.000 karakter."), `<textarea id="pwa_landing_full_description" name="landing_full_description" rows="4" maxlength="2000" aria-describedby="help_landing_full_description">`+esc(l.FullDescription)+`</textarea>`)

	u.w(`<fieldset class="pwa-benefits pwa-landing-benefits"><legend>` + u.say("Feature highlights", "Öne çıkan özellikler") + `</legend>`)
	u.w(`<p class="pwa-muted">` + u.say("Empty uses the install-window benefits. Up to four, 80 characters each.", "Boş bırakılırsa kurulum penceresindeki avantajlar kullanılır. En fazla dört, her biri 80 karakter.") + `</p>`)
	u.w(`<div id="pwa-landing-benefit-rows" class="pwa-benefit-list">`)
	renderedBenefits := 0
	for i := 1; i <= studio.MaxBenefits; i++ {
		name := "landing_benefit_" + strconv.Itoa(i)
		value := ""
		if i-1 < len(l.Benefits) {
			value = strings.TrimSpace(l.Benefits[i-1])
		}
		e := fieldErrors[name]
		bad := e.EN != ""
		if value == "" && !bad {
			continue
		}
		renderedBenefits++
		u.w(`<div class="pwa-benefit-row` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `" class="pwa-sr-only">` + u.say("Highlight ", "Özellik ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + name + `" name="` + name + `" value="` + esc(value) + `" maxlength="80" placeholder="` + esc(u.say("A short benefit", "Kısa bir avantaj")) + `"><span class="pwa-benefit-actions"><button type="button" class="button pwa-benefit-up" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move highlight up", "Özelliği yukarı taşı") + `">↑</button><button type="button" class="button pwa-benefit-down" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move highlight down", "Özelliği aşağı taşı") + `">↓</button><button type="button" class="button pwa-benefit-remove" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Remove highlight", "Özelliği kaldır") + `">×</button></span></div>`)
		if bad {
			u.w(`<p class="pwa-field-error" role="alert">` + esc(e.EN) + `<br>` + esc(e.TR) + `</p>`)
		}
	}
	u.w(`</div>`)
	u.w(`<template id="pwa-landing-benefit-template"><div class="pwa-benefit-row"><label class="pwa-sr-only">` + u.say("Highlight", "Özellik") + `</label><input type="text" maxlength="80" placeholder="` + esc(u.say("A short benefit", "Kısa bir avantaj")) + `"><span class="pwa-benefit-actions"><button type="button" class="button pwa-benefit-up" aria-label="` + u.say("Move highlight up", "Özelliği yukarı taşı") + `">↑</button><button type="button" class="button pwa-benefit-down" aria-label="` + u.say("Move highlight down", "Özelliği aşağı taşı") + `">↓</button><button type="button" class="button pwa-benefit-remove" aria-label="` + u.say("Remove highlight", "Özelliği kaldır") + `">×</button></span></div></template>`)
	u.w(`<button type="button" class="button pwa-text-button" id="pwa-landing-benefit-add" data-pwa-add-benefit>` + u.say("Add highlight", "Özellik ekle") + `</button></fieldset>`)
	_ = renderedBenefits

	u.w(`<fieldset class="pwa-landing-faq"><legend>` + u.say("Frequently asked questions (optional, up to eight)", "Sık sorulan sorular (isteğe bağlı, en fazla sekiz)") + `</legend>`)
	u.w(`<div id="pwa-landing-faq-rows">`)
	for i := 1; i <= studio.MaxFAQ; i++ {
		var entry studio.FAQEntry
		if i-1 < len(l.FAQ) {
			entry = l.FAQ[i-1]
		}
		if strings.TrimSpace(entry.Q) == "" && strings.TrimSpace(entry.A) == "" {
			continue
		}
		qName, aName := "landing_faq_q_"+strconv.Itoa(i), "landing_faq_a_"+strconv.Itoa(i)
		qErr, aErr := fieldErrors["landing.faq["+strconv.Itoa(i-1)+"].q"], fieldErrors["landing.faq["+strconv.Itoa(i-1)+"].a"]
		bad := qErr.EN != "" || aErr.EN != ""
		u.w(`<div class="pwa-landing-faq-row` + map[bool]string{true: " pwa-field-invalid"}[bad] + `" data-faq-row="` + strconv.Itoa(i) + `"><div class="pwa-form-grid"><div class="pwa-field"><label for="pwa_` + qName + `">` + u.say("Question ", "Soru ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + qName + `" name="` + qName + `" value="` + esc(entry.Q) + `" maxlength="120"></div><div class="pwa-field"><label for="pwa_` + aName + `">` + u.say("Answer ", "Yanıt ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + aName + `" name="` + aName + `" value="` + esc(entry.A) + `" maxlength="500"></div></div><span class="pwa-benefit-actions"><button type="button" class="button pwa-faq-up" data-faq="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move question up", "Soruyu yukarı taşı") + `">↑</button><button type="button" class="button pwa-faq-down" data-faq="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move question down", "Soruyu aşağı taşı") + `">↓</button><button type="button" class="button pwa-faq-remove" data-faq="` + strconv.Itoa(i) + `" aria-label="` + u.say("Remove question", "Soruyu kaldır") + `">×</button></span>`)
		if bad {
			message := qErr
			if message.EN == "" {
				message = aErr
			}
			u.w(`<p class="pwa-field-error" role="alert">` + esc(message.EN) + `<br>` + esc(message.TR) + `</p>`)
		}
		u.w(`</div>`)
	}
	u.w(`</div><template id="pwa-landing-faq-template"><div class="pwa-landing-faq-row"><div class="pwa-form-grid"><div class="pwa-field"><label>` + u.say("Question", "Soru") + `</label><input type="text" class="pwa-faq-q" maxlength="120"></div><div class="pwa-field"><label>` + u.say("Answer", "Yanıt") + `</label><input type="text" class="pwa-faq-a" maxlength="500"></div></div><span class="pwa-benefit-actions"><button type="button" class="button pwa-faq-up">↑</button><button type="button" class="button pwa-faq-down">↓</button><button type="button" class="button pwa-faq-remove">×</button></span></div></template>`)
	u.w(`<button type="button" class="button pwa-text-button" id="pwa-landing-faq-add" data-pwa-add-faq>` + u.say("Add question", "Soru ekle") + `</button></fieldset>`)

	u.w(`<div class="pwa-form-grid">`)
	field("landing.support_url", "landing_support_url", u.l("Support or contact link (optional)", "Destek veya iletişim bağlantısı (isteğe bağlı)"), u.l("An https link, a same-site path such as /support/, or a single mailto: address.", "Bir https bağlantısı, /destek/ gibi site içi bir yol veya tek bir mailto: adresi."), `<input type="text" id="pwa_landing_support_url" name="landing_support_url" value="`+esc(l.SupportURL)+`" maxlength="512" aria-describedby="help_landing_support_url">`)
	u.w(`</div>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_landing_show_qr" name="landing_show_qr" value="1"` + checked(l.ShowQR) + `> ` + u.say("Show the published QR code on this page", "Yayımlanmış QR kodu bu sayfada göster") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("The code appears once both the page and the QR code are published — the QR code is generated when you publish, so it ships with this release.", "Kod, hem sayfa hem QR kod yayımlandığında görünür — QR kod yayımlarken oluşturulur ve bu sürümle birlikte gelir.") + `</p>`)
	u.w(`</div></details>`)

	// Hidden form contract fields that this screen still owns.
	u.w(`<input type="hidden" name="landing_owned_page_id" id="pwa-landing-owned-page-id" value="` + strconv.Itoa(l.OwnedPageID) + `">`)
	u.w(`<p class="pwa-muted">` + u.say("Creating a page is explicit and confirmed: it posts one draft page containing only the shortcode through your own session. This plugin never edits or deletes that page afterwards, also not when it is deactivated or removed.", "Sayfa oluşturma açık ve onaylıdır: kendi oturumunuzla yalnızca kısa kodu içeren bir taslak sayfa oluşturur. Bu eklenti o sayfayı sonradan düzenlemez veya silmez; devre dışı bırakıldığında ya da kaldırıldığında da.") + `</p>`)

	u.shareEditorMiddle("landing")
	u.sharePreview("landing", st, u.siteConfig, "", string(payload))
	// The draft markup for every template, rendered by the real public
	// renderer. The Site Preview clones the selected one into the frame; it is
	// never requested from the server and never stored.
	u.w(`<div class="pwa-landing-drafts" id="pwa-landing-drafts" hidden>`)
	previewData := landingDraftData(u.siteConfig, st.Draft, l)
	for _, template := range landing.Templates {
		previewData.Template = template
		hidden := ""
		if template != l.Template {
			hidden = " hidden"
		}
		u.w(`<div class="pwa-landing-preview" data-pwa-public-preview data-pwa-landing-preview="` + template + `"` + hidden + `>`)
		u.w(landing.Render(previewData))
		u.w(`</div>`)
	}
	u.w(`</div>`)
	u.shareEditorClose()
	u.w(`</div>`)
}
