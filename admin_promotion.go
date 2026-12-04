package main

// Phase 6: the admin "Install promotion" tab (spec module 5).
//
// The tab edits the Studio draft only. Publishing is the same ordered action as
// every other module (publish.go): the draft never reaches a visitor, so a
// promotion can be prepared, previewed and then published or left off. The
// promotion is disabled by default, and the copy makes clear that visitors see a
// small, dismissible invitation that never opens the browser prompt by itself.

import (
	"encoding/json"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/studio"
)

// promotionStep is the admin tab index of the install promotion. The rc.2 tabs
// (0-5) and the Phase 2-5 tabs (6-9) keep their numbers.
const promotionStep = 10

// formPromotion maps the submitted controls to the stored shape. Cleaning,
// defaulting and every limit check happen in internal/studio (Normalize /
// ValidatePromotion); the server never trusts the browser.
func formPromotion(f map[string]string, current studio.Promotion) studio.Promotion {
	get := func(key string) string { return strings.TrimSpace(f[key]) }
	on := func(key string) bool { return f[key] == "1" || f[key] == "on" }
	number := func(key string, fallback int) int {
		if v, err := strconv.Atoi(get(key)); err == nil {
			return v
		}
		// An unparseable value is reported by Validate instead of silently
		// keeping the previous number.
		return -1
	}
	paths := func(key string) []string {
		lines := strings.Split(strings.ReplaceAll(get(key), "\r\n", "\n"), "\n")
		out := make([]string, 0, len(lines))
		for _, line := range lines {
			if line = strings.TrimSpace(line); line != "" {
				out = append(out, line)
			}
		}
		return out
	}
	p := current
	p.Enabled = on("promotion_enabled")
	p.Message = get("promotion_message")
	p.Placement = get("promotion_placement")
	p.OpensTemplate = get("promotion_opens_template")
	p.Devices = get("promotion_devices")
	p.OnlyNative = on("promotion_only_native")
	p.DelayS = number("promotion_delay", current.DelayS)
	p.MinPageviews = number("promotion_min_pageviews", current.MinPageviews)
	p.MinVisits = number("promotion_min_visits", current.MinVisits)
	p.CooldownDays = number("promotion_cooldown", current.CooldownDays)
	p.MaxImpressions = number("promotion_max_impressions", current.MaxImpressions)
	p.DismissAction = get("promotion_dismiss_action")
	p.IncludePaths = paths("promotion_include_paths")
	p.ExcludePaths = paths("promotion_exclude_paths")
	return p
}

// promotionFieldErrors filters validation down to the fields this tab owns.
func promotionFieldErrors(errs []studio.FieldError) []studio.FieldError {
	out := make([]studio.FieldError, 0, len(errs))
	for _, e := range errs {
		if strings.HasPrefix(e.Field, "promotion.") {
			out = append(out, e)
		}
	}
	return out
}

// promotionPreviewPayload is the non-executable JSON island the admin preview
// script reads. It carries the DRAFT promotion plus the same app/design strings
// the public island uses, so the preview is rendered by the public renderer with
// exactly the public view model.
type promotionPreviewPayload struct {
	Base      string           `json:"base"`
	App       studioApp        `json:"app"`
	Design    studio.Design    `json:"design"`
	Promotion studio.Promotion `json:"promotion"`
	Strings   studioStrings    `json:"strings"`
}

// (u *adminUI) promotion renders the tab: the plain-language rules, the
// placement picker and a preview of every placement using the draft data.
func (u *adminUI) promotion(st studio.State, p studio.Promotion, issues []studio.FieldError, saved bool) {
	l := u.l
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
	number := func(name, id, labelText, help string, value, min, max int) {
		field(name, id, labelText, help, `<input type="number" id="pwa_`+id+`" name="`+id+`" value="`+strconv.Itoa(value)+`" min="`+strconv.Itoa(min)+`" max="`+strconv.Itoa(max)+`" step="1" inputmode="numeric">`)
	}

	payload := promotionPreviewPayload{
		Base:      base(),
		App:       previewApp(u.siteConfig, u.site),
		Design:    st.Draft.Design,
		Promotion: p,
		Strings:   publicStrings(),
	}
	raw, _ := json.Marshal(payload)

	u.w(`<div id="pwa-promotion-admin" class="pwa-promotion-admin" data-pwa-lang="` + l("en", "tr") + `" data-pwa-promotion-payload="` + esc(string(raw)) + `">`)
	if saved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Install promotion draft saved. Nothing is public until you publish.", "Yükleme tanıtımı taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Install promotion needs attention", "Yükleme tanıtımında düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range issues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}

	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_promotion_enabled" name="promotion_enabled" value="1"` + checked(p.Enabled) + `> ` + u.say("Show a small install invitation to visitors", "Ziyaretçilere küçük bir yükleme daveti göster") + `</label>`)
	u.para("Off by default. When on, visitors see one small, dismissible line or card that says the site can be installed. It never opens the browser's install prompt by itself: the prompt only runs after the visitor clicks the install button in the invitation. Nothing is measured, no cookies are set and the invitation never contacts another server.", "Varsayılan olarak kapalıdır. Açıksa ziyaretçiler sitenin yüklenebileceğini söyleyen tek bir küçük, kapatılabilir satır veya kart görür. Tarayıcının yükleme istemini kendiliğinden açmaz: istem yalnızca ziyaretçi davetteki yükleme düğmesine tıkladığında çalışır. Hiçbir ölçüm yapılmaz, çerez kullanılmaz ve davet başka bir sunucuya bağlanmaz.")

	u.w(`<fieldset class="pwa-template-picker"><legend>` + u.say("Placement", "Yerleşim") + `</legend>`)
	for _, opt := range []struct{ value, en, tr, detail string }{
		{"top", "Top banner", "Üst şerit", l("A narrow line at the top of the page. It never covers the admin bar.", "Sayfanın üstünde ince bir satır. Yönetim çubuğunu asla kapatmaz.")},
		{"bottom", "Bottom banner", "Alt şerit", l("A narrow line at the bottom, above the safe-area inset.", "Alt tarafta, güvenli alanın üstünde ince bir satır.")},
		{"floating", "Floating button", "Yüzen düğme", l("A small round button in the corner that opens the install details.", "Köşede, yükleme ayrıntılarını açan küçük yuvarlak düğme.")},
		{"inline", "Inline card", "Sayfa içi kart", l("A card that only appears where you place the banner shortcode or block.", "Yalnızca şerit kısa kodunu veya bloğunu yerleştirdiğiniz yerde görünen kart.")},
		{"sheet", "Mobile bottom sheet", "Mobil alt panel", l("A larger bottom sheet on phones; wide screens use the bottom banner.", "Telefonlarda daha büyük bir alt panel; geniş ekranlar alt şeridi kullanır.")},
	} {
		u.w(`<label class="pwa-template-option pwa-promo-option"><input type="radio" name="promotion_placement" value="` + opt.value + `"` + isChecked(p.Placement == opt.value) + `><span class="pwa-template-thumb pwa-thumb-promo-` + opt.value + `" aria-hidden="true"></span><span class="pwa-template-text"><strong>` + esc(l(opt.en, opt.tr)) + `</strong><span>` + esc(opt.detail) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	u.w(`<div class="pwa-form-grid">`)
	u.selectInput("promotion_opens_template", l("What the invitation opens", "Davetin açtığı arayüz"), p.OpensTemplate, []choice{{"minimal", l("Minimal dialog", "Minimal pencere")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"sheet", l("Bottom sheet", "Alt panel")}, {"dialog", l("Desktop dialog", "Masaüstü penceresi")}, {"banner", l("Compact banner", "Kompakt şerit")}})
	u.selectInput("promotion_devices", l("Devices", "Cihazlar"), p.Devices, []choice{{"all", l("All devices", "Tüm cihazlar")}, {"mobile", l("Mobile (narrow screens or touch pointer)", "Mobil (dar ekran veya dokunmatik işaretçi)")}, {"desktop", l("Desktop", "Masaüstü")}})
	u.selectInput("promotion_dismiss_action", l("What the × button does", "× düğmesinin yaptığı"), p.DismissAction, []choice{{"page", l("Hide for this page view", "Bu sayfa görüntülemesi için gizle")}, {"session", l("Hide for this browser session", "Bu tarayıcı oturumu için gizle")}, {"cooldown", l("Start the cooldown", "Bekleme süresini başlat")}})
	u.w(`</div>`)
	u.w(`<p class="pwa-muted">` + u.say("The small “Don't show again” link in the invitation is always available and is the only choice stored permanently in the visitor's browser.", "Davetteki küçük “Bir daha gösterme” bağlantısı her zaman kullanılabilir ve ziyaretçinin tarayıcısında kalıcı olarak saklanan tek seçenektir.") + `</p>`)
	// The optional copy is plain text; the default line is honest and is used
	// when this field is empty.
	field("promotion.message", "promotion_message", l("Your own line (optional)", "Kendi metniniz (isteğe bağlı)"), l("Leave empty for: \"Install this site as an app for quick access.\" Keep it honest: no countdowns, no urgency, no promises about offline use. Maximum 140 characters.", "Boş bırakırsanız: \"Hızlı erişim için bu siteyi uygulama olarak yükleyin.\" Dürüst tutun: geri sayım, aciliyet veya çevrimdışı kullanım vaadi yok. En fazla 140 karakter."), `<input type="text" id="pwa_promotion_message" name="promotion_message" value="`+esc(p.Message)+`" maxlength="140" aria-describedby="help_promotion_message">`)

	u.details(l("Advanced timing, paths and rules", "Gelişmiş zamanlama, yollar ve kurallar"))
	u.w(`<h3 class="pwa-block-title">` + u.say("When visitors see it", "Ziyaretçilerin ne zaman göreceği") + `</h3>`)
	u.w(`<p class="pwa-muted">` + u.say("Every rule below must pass. The invitation also stays hidden in an installed app, after the app was installed, on the hard-excluded pages (admin, login, REST, checkout, cart, account, password and register pages), while a dialog is open, in fullscreen and while the visitor is typing.", "Aşağıdaki kuralların tümü sağlanmalıdır. Davet ayrıca yüklü uygulamada, uygulama yüklendikten sonra, hariç tutulan sayfalarda (yönetim, giriş, REST, ödeme, sepet, hesap, parola ve kayıt sayfaları), bir pencere açıkken, tam ekranda ve ziyaretçi yazarken gizli kalır.") + `</p>`)
	u.w(`<div class="pwa-form-grid">`)
	number("promotion.delay_s", "promotion_delay", l("Show after (seconds)", "Kaç saniye sonra gösterilsin"), l("0–600. The page must have been open this long before the invitation can appear.", "0–600. Davet görünmeden önce sayfa bu kadar süre açık olmalıdır."), p.DelayS, 0, 600)
	number("promotion.min_pageviews", "promotion_min_pageviews", l("After page views", "Kaç sayfa görüntülemeden sonra"), l("0–50. One page view is one page load in this browser.", "0–50. Bir sayfa görüntüleme, bu tarayıcıda bir sayfa yüklemesidir."), p.MinPageviews, 0, 50)
	number("promotion.min_visits", "promotion_min_visits", l("After visits", "Kaç ziyaretten sonra"), l("0–50. A visit is a new browser session.", "0–50. Bir ziyaret, yeni bir tarayıcı oturumudur."), p.MinVisits, 0, 50)
	number("promotion.cooldown_days", "promotion_cooldown", l("Wait after a dismissal (days)", "Kapatıldıktan sonra bekleme (gün)"), l("0–365. Applies after \"Not now\", \"Later\" and closing the invitation.", "0–365. \"Şimdi değil\", \"Daha sonra\" ve daveti kapatma sonrasında geçerlidir."), p.CooldownDays, 0, 365)
	number("promotion.max_impressions", "promotion_max_impressions", l("Maximum shows", "En fazla gösterim"), l("0–20. 0 means no limit.", "0–20. 0 sınırsız demektir."), p.MaxImpressions, 0, 20)
	u.w(`</div>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_promotion_only_native" name="promotion_only_native" value="1"` + checked(p.OnlyNative) + `> ` + u.say("Only where the browser can install directly", "Yalnızca tarayıcının doğrudan yükleyebildiği yerlerde") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("Recommended. When off, browsers without an install prompt (for example older Safari or Firefox) also see the invitation, and its install button shows the same manual steps the install interface uses.", "Önerilir. Kapalıyken yükleme istemi olmayan tarayıcılar (örneğin eski Safari veya Firefox) da daveti görür ve yükleme düğmesi yükleme arayüzünün kullandığı elle yükleme adımlarını gösterir.") + `</p>`)

	u.w(`<div class="pwa-form-grid">`)
	field("promotion.include_paths", "promotion_include_paths", l("Show only on these paths (one per line)", "Yalnızca bu yollarda göster (her satıra bir tane)"), l("Empty means every page. Site-relative paths, prefix match, at most 16. Example: /news", "Boşsa her sayfa. Siteye göre yollar, önek eşleşmesi, en fazla 16. Örnek: /haberler"), `<textarea id="pwa_promotion_include_paths" name="promotion_include_paths" rows="4" aria-describedby="help_promotion_include_paths">`+esc(strings.Join(p.IncludePaths, "\n"))+`</textarea>`)
	field("promotion.exclude_paths", "promotion_exclude_paths", l("Never show on these paths (one per line)", "Bu yollarda asla gösterme (her satıra bir tane)"), l("At most 16. The hard exclusions listed above always apply, whatever you enter here.", "En fazla 16. Yukarıda listelenen zorunlu hariç tutmalar buraya ne yazarsanız yazın her zaman geçerlidir."), `<textarea id="pwa_promotion_exclude_paths" name="promotion_exclude_paths" rows="4" aria-describedby="help_promotion_exclude_paths">`+esc(strings.Join(p.ExcludePaths, "\n"))+`</textarea>`)
	u.w(`</div>`)
	u.para("Paths are site-relative prefixes, matched against the page path without the site's base directory. The invitation is also suppressed on /wp-admin, /wp-login, /login, /wp-json, /checkout, /cart, /account, /my-account, /lost-password, /reset-password and /register, relative to the site root.", "Yollar, sitenin temel dizini çıkarılmış sayfa yoluyla eşleştirilen siteye göre öneklerdir. Davet ayrıca site köküne göre /wp-admin, /wp-login, /login, /wp-json, /checkout, /cart, /account, /my-account, /lost-password, /reset-password ve /register yollarında gizlenir.")
	u.para("Sticky bars in your theme can overlap the bottom placements. Set --pwa-banner-offset in your theme CSS to the bar's height (a number of pixels between 0 and 200, for example :root { --pwa-banner-offset: 72px; }); the plugin clamps it and adds the safe-area inset. The inline card reserves its own space, so it causes no layout shift. Reduced-motion users get no slide animation.", "Temanızdaki sabit çubuklar alt yerleşimlerle çakışabilir. Temanızın CSS'inde --pwa-banner-offset değerini çubuğun yüksekliğine ayarlayın (0 ile 200 arasında piksel, örneğin :root { --pwa-banner-offset: 72px; }); eklenti değeri sınırlar ve güvenli alan payını ekler. Sayfa içi kart kendi alanını ayırdığı için düzen kaymasına yol açmaz. Hareketi azaltma tercihi olan kullanıcılara kayma animasyonu gösterilmez.")

	u.closeDetails()
	u.w(`<h3 class="pwa-block-title">` + u.say("Preview of each placement (draft data)", "Her yerleşimin önizlemesi (taslak verisi)") + `</h3>`)
	u.w(`<p class="pwa-muted">` + u.say("Rendered by the same code the public site uses. Nothing is saved or public until you save the draft and publish. Floating and fixed banners are shown in place here instead of over the page.", "Herkese açık sitenin kullandığı aynı kodla oluşturulur. Taslağı kaydedip yayımlayana kadar hiçbir şey kaydedilmez veya herkese açık olmaz. Yüzen ve sabit şeritler burada sayfanın üzerinde değil, yerinde gösterilir.") + `</p>`)
	if !p.Enabled {
		u.w(`<p class="pwa-muted" role="status">` + u.say("The promotion is off, so nothing would be shown to visitors. The previews below show what it would look like if you enabled it.", "Tanıtım kapalı olduğu için ziyaretçilere hiçbir şey gösterilmez. Aşağıdaki önizlemeler, açtığınızda nasıl görüneceğini gösterir.") + `</p>`)
	}
	u.w(`<div class="pwa-promo-previews" id="pwa-promotion-previews">`)
	for _, placement := range studio.PromotionPlacements {
		u.w(`<section class="pwa-promo-preview" data-pwa-promo-preview="` + placement + `" aria-label="` + esc(u.l(placement+" placement preview", placement+" yerleşim önizlemesi")) + `"><h4>` + esc(u.l(placementNameEN(placement), placementNameTR(placement))) + `</h4><div class="pwa-promo-preview-stage" data-pwa-public-preview data-pwa-promo-stage="` + placement + `"><p class="pwa-muted">` + u.say("The preview needs JavaScript. Your settings still save with the button below.", "Önizleme JavaScript gerektirir. Ayarlarınız aşağıdaki düğmeyle yine de kaydedilir.") + `</p></div></section>`)
	}
	u.w(`</div>`)
	u.w(`</div>`)

}

func placementNameEN(p string) string {
	switch p {
	case "top":
		return "Top banner"
	case "bottom":
		return "Bottom banner"
	case "floating":
		return "Floating button"
	case "inline":
		return "Inline card"
	case "sheet":
		return "Mobile bottom sheet"
	}
	return p
}

func placementNameTR(p string) string {
	switch p {
	case "top":
		return "Üst şerit"
	case "bottom":
		return "Alt şerit"
	case "floating":
		return "Yüzen düğme"
	case "inline":
		return "Sayfa içi kart"
	case "sheet":
		return "Mobil alt panel"
	}
	return p
}
