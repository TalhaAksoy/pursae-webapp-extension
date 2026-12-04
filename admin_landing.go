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

func (u *adminUI) landing(st studio.State, l studio.Landing, issues []studio.FieldError, saved bool) {
	tr := u.l("en", "tr") == "tr"
	// First message per field, rendered inline under its control.
	fieldErrors := map[string]studio.FieldError{}
	for _, e := range issues {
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

	u.w(`<div id="pwa-landing-admin" class="pwa-landing-admin" data-pwa-lang="` + u.l("en", "tr") + `">`)
	if saved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Landing page draft saved. Nothing is public until you publish.", "Açılış sayfası taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Landing page needs attention", "Açılış sayfasında düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range issues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	u.para("The landing page is a normal Pursae page that contains the Web App Landing page block or the [pursae_web_app_landing] shortcode. This plugin never adds a public route and never edits the page afterwards. Visitors can read the page without JavaScript; the install action uses the same browser install feature as the rest of the site and never opens by itself.", "Açılış sayfası, Web App Açılış Sayfası bloğunu veya [pursae_web_app_landing] kısa kodunu içeren normal bir Pursae sayfasıdır. Bu eklenti herkese açık bir yol eklemez ve sayfayı sonradan düzenlemez. Ziyaretçiler sayfayı JavaScript olmadan okuyabilir; yükleme düğmesi sitenin geri kalanıyla aynı tarayıcı yükleme özelliğini kullanır ve kendiliğinden açılmaz.")

	u.w(`<div class="pwa-landing-layout"><section class="pwa-landing-controls" aria-label="` + u.say("Landing page settings", "Açılış sayfası ayarları") + `">`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_landing_enabled" name="landing_enabled" value="1"` + checked(l.Enabled) + `> ` + u.say("Show the landing page", "Açılış sayfasını göster") + `</label>`)

	// Template picker with three server-rendered thumbnails.
	u.w(`<fieldset class="pwa-template-picker pwa-landing-templates"><legend>` + u.say("Template", "Şablon") + `</legend>`)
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

	u.w(`<div class="pwa-form-grid">`)
	field("landing.headline", "landing_headline", u.l("Headline", "Başlık"), u.l("Leave empty to use the application name. This is the page content heading (the page title stays the theme's first heading).", "Uygulama adını kullanmak için boş bırakın. Bu, sayfa içeriğinin başlığıdır (sayfa başlığı temanın ilk başlığı olarak kalır)."), `<input type="text" id="pwa_landing_headline" name="landing_headline" value="`+esc(l.Headline)+`" maxlength="120" aria-describedby="help_landing_headline">`)
	field("landing.intro", "landing_intro", u.l("Short introduction", "Kısa giriş"), u.l("Leave empty to use the published app description. Maximum 500 characters.", "Yayımlanan uygulama açıklamasını kullanmak için boş bırakın. En fazla 500 karakter."), `<input type="text" id="pwa_landing_intro" name="landing_intro" value="`+esc(l.Intro)+`" maxlength="500" aria-describedby="help_landing_intro">`)
	u.w(`</div>`)
	field("landing.full_description", "landing_full_description", u.l("Full description", "Uzun açıklama"), u.l("Optional landing-only long text. Empty uses the published app description. Maximum 2,000 characters.", "İsteğe bağlı, yalnızca açılış sayfasına özel uzun metin. Boşsa yayımlanan uygulama açıklaması kullanılır. En fazla 2.000 karakter."), `<textarea id="pwa_landing_full_description" name="landing_full_description" rows="5" maxlength="2000" aria-describedby="help_landing_full_description">`+esc(l.FullDescription)+`</textarea>`)

	u.w(`<fieldset class="pwa-benefits pwa-landing-benefits"><legend>` + u.say("Feature highlights", "Öne çıkan özellikler") + `</legend>`)
	u.para("Empty means the Install experience benefits are used, so there is one source for the wording. Fill any row only when the landing page needs different text. Up to four, 80 characters each.", "Boş bırakıldığında Yükleme deneyimi avantajları kullanılır; böylece metnin tek kaynağı olur. Yalnızca açılış sayfası farklı metin gerektiriyorsa doldurun. En fazla dört, her biri 80 karakter.")
	for i := 1; i <= studio.MaxBenefits; i++ {
		name := "landing_benefit_" + strconv.Itoa(i)
		value := ""
		if i-1 < len(l.Benefits) {
			value = l.Benefits[i-1]
		}
		e := fieldErrors[name]
		bad := e.EN != ""
		u.w(`<div class="pwa-benefit-row` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `">` + u.say("Highlight ", "Özellik ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + name + `" name="` + name + `" value="` + esc(value) + `" maxlength="80"><span class="pwa-benefit-actions"><button type="button" class="button pwa-benefit-up" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move highlight up", "Özelliği yukarı taşı") + `">↑</button><button type="button" class="button pwa-benefit-down" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move highlight down", "Özelliği aşağı taşı") + `">↓</button><button type="button" class="button pwa-benefit-remove" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Remove highlight", "Özelliği kaldır") + `">×</button></span></div>`)
		if bad {
			u.w(`<p class="pwa-field-error" role="alert">` + esc(e.EN) + `<br>` + esc(e.TR) + `</p>`)
		}
	}
	u.w(`</fieldset>`)

	u.w(`<fieldset class="pwa-landing-faq"><legend>` + u.say("Frequently asked questions (optional, up to eight)", "Sık sorulan sorular (isteğe bağlı, en fazla sekiz)") + `</legend>`)
	u.w(`<div id="pwa-landing-faq-rows">`)
	for i := 1; i <= studio.MaxFAQ; i++ {
		var entry studio.FAQEntry
		if i-1 < len(l.FAQ) {
			entry = l.FAQ[i-1]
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
	u.w(`</div><button type="button" class="button" id="pwa-landing-faq-add" hidden>` + u.say("Add question", "Soru ekle") + `</button></fieldset>`)

	u.w(`<div class="pwa-form-grid">`)
	field("landing.support_url", "landing_support_url", u.l("Support or contact link (optional)", "Destek veya iletişim bağlantısı (isteğe bağlı)"), u.l("An https link, a same-site path such as /support/, or a single mailto: address.", "Bir https bağlantısı, /destek/ gibi site içi bir yol veya tek bir mailto: adresi."), `<input type="text" id="pwa_landing_support_url" name="landing_support_url" value="`+esc(l.SupportURL)+`" maxlength="512" aria-describedby="help_landing_support_url">`)
	field("landing.path", "landing_path", u.l("Landing page URL", "Açılış sayfası adresi"), u.l("The same-site path of the page that contains the block or shortcode, for example /app/. The plugin stores the path only.", "Bloğu veya kısa kodu içeren sayfanın site içi yolu, örneğin /app/. Eklenti yalnızca yolu saklar."), `<input type="text" id="pwa_landing_path" name="landing_path" value="`+esc(l.Path)+`" maxlength="320" aria-describedby="help_landing_path">`)
	u.w(`</div>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_landing_show_qr" name="landing_show_qr" value="1"` + checked(l.ShowQR) + `> ` + u.say("Show a QR code when one has been generated", "Oluşturulmuşsa QR kod göster") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("The QR slot is stored now and renders nothing until the QR generator (a later release) has produced a code.", "QR alanı şimdi saklanır; QR üretici (sonraki sürüm) bir kod üretene kadar hiçbir şey göstermez.") + `</p>`)

	// Page verification (browser-side, core REST with the administrator's own
	// session) and the optional creation action.
	u.w(`<h3 class="pwa-block-title">` + u.say("Landing page verification", "Açılış sayfası doğrulaması") + `</h3>`)
	u.w(`<div class="pwa-landing-page-tools"><div class="pwa-field"><label for="pwa-landing-slug">` + u.say("Page slug for a new page", "Yeni sayfa için adres kısa adı") + `</label><input type="text" id="pwa-landing-slug" value="app" maxlength="96"><p class="pwa-muted">` + u.say("Lowercase letters, digits and single hyphens. Used only by the Create landing page button.", "Küçük harf, rakam ve tek tire. Yalnızca Açılış sayfası oluştur düğmesi kullanır.") + `</p></div>`)
	u.w(`<div class="pwa-toolbar"><button type="button" class="button" id="pwa-landing-check">` + u.say("Check the page", "Sayfayı kontrol et") + `</button><button type="button" class="button" id="pwa-landing-copy">` + u.say("Copy URL", "Adresi kopyala") + `</button>`)
	if pageURL := landingPageURL(u.site, l.Path); pageURL != "" {
		u.w(`<a class="button" id="pwa-landing-visit" href="` + esc(pageURL) + `">` + u.say("Visit page", "Sayfayı ziyaret et") + `</a>`)
	}
	u.w(`<button type="button" class="button" id="pwa-landing-create">` + u.say("Create landing page", "Açılış sayfası oluştur") + `</button>`)
	if l.OwnedPageID > 0 {
		u.w(`<a class="button" id="pwa-landing-edit" href="` + esc(base()+"/wp-admin/post?post="+strconv.Itoa(l.OwnedPageID)+"&action=edit") + `">` + u.say("Edit page", "Sayfayı düzenle") + `</a>`)
	}
	u.w(`</div><p class="pwa-muted" id="pwa-landing-page-status" role="status" aria-live="polite">` + u.say("The page has not been checked yet.", "Sayfa henüz kontrol edilmedi.") + `</p>`)
	u.w(`<p class="pwa-muted">` + u.say("The check loads the page through the REST API with your own session. Creating a page is explicit and confirmed: it posts a draft page containing only the shortcode through your session. This plugin never edits or deletes that page afterwards, also not when it is deactivated or removed.", "Kontrol, sayfayı kendi oturumunuzla REST API üzerinden yükler. Sayfa oluşturma açık ve onaylıdır: oturumunuzla yalnızca kısa kodu içeren bir taslak sayfa oluşturur. Bu eklenti o sayfayı sonradan düzenlemez veya silmez; devre dışı bırakıldığında ya da kaldırıldığında da.") + `</p>`)
	u.w(`<input type="hidden" name="landing_owned_page_id" id="pwa-landing-owned-page-id" value="` + strconv.Itoa(l.OwnedPageID) + `">`)
	u.w(`</div>`)

	// Draft preview: the same Go renderer as the public page, one render per
	// template, labelled as a draft. It is public data only after Publish.
	u.w(`</section><section class="pwa-landing-preview-pane" aria-label="` + u.say("Draft preview", "Taslak önizlemesi") + `">`)
	u.w(`<header class="pwa-landing-preview-head"><h3>` + u.say("Draft preview", "Taslak önizlemesi") + `</h3><p class="pwa-muted">` + u.say("Rendered by the same server-side renderer as the public page, with your unsaved draft values. Nothing here is public until you publish.", "Herkese açık sayfayla aynı sunucu tarafı oluşturucu tarafından, kaydedilmemiş taslak değerlerinizle oluşturulur. Siz yayımlayana kadar buradaki hiçbir şey herkese açık olmaz.") + `</p></header>`)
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
	u.w(`</section></div>`)
	u.w(`</div>`)
}
