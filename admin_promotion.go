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

	"example.org/pursae-web-app/internal/config"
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
		raw, present := f[key]
		if !present {
			// The field was not on the submitted screen: keep the stored number
			// instead of writing the "unparseable" sentinel.
			return fallback
		}
		if v, err := strconv.Atoi(strings.TrimSpace(raw)); err == nil {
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
	// The visible presets own the four timing fields; "custom" (or an absent
	// value) keeps the numbers from the Advanced fields. The preset table is the
	// single source of the mapping (admin_share.go timingPresets).
	if _, present := f["promotion_timing"]; present {
		p = applyTimingPreset(p, get("promotion_timing"))
	}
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
	Feature   string           `json:"feature"`
	CSS       string           `json:"css"`
	App       studioApp        `json:"app"`
	Design    studio.Design    `json:"design"`
	Promotion studio.Promotion `json:"promotion"`
	Strings   studioStrings    `json:"strings"`
}

// promotionScreen renders the Install banner feature (blueprint §10): enable,
// placement as visual cards, when-to-show presets, message, Advanced, and the
// banner previewed at its real position inside the shared Site Preview.
func (u *adminUI) promotionScreen(s config.State, st studio.State, v adminRender) {
	p := v.Promotion
	l := u.l
	fieldErrors := map[string]studio.FieldError{}
	for _, e := range v.PromotionIssues {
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
		// A stored value outside the range (for example from an older build) is
		// shown clamped: a native invalid control inside the closed Advanced
		// disclosure blocks the whole form and cannot even be focused, so the
		// user could not save anything. The server still validates the stored
		// value on save.
		if value < min {
			value = min
		}
		if value > max {
			value = max
		}
		field(name, id, labelText, help, `<input type="number" id="pwa_`+id+`" name="`+id+`" value="`+strconv.Itoa(value)+`" min="`+strconv.Itoa(min)+`" max="`+strconv.Itoa(max)+`" step="1" inputmode="numeric">`)
	}

	payload, _ := json.Marshal(promotionPreviewPayload{
		Base:      base(),
		App:       previewApp(u.siteConfig, u.site),
		Design:    st.Draft.Design,
		Promotion: p,
		Strings:   publicStrings(),
		Feature:   "promotion",
		CSS:       pluginAssetURL("css/studio.css"),
	})
	cycle := promotionCycle(s, st, p)
	preset := timingValue(p)
	// Show the preset's own numbers in Advanced, so the visible fields and the
	// mapping line agree with what a save will store.
	if item, ok := timingPresetFor(preset); ok {
		p.DelayS, p.MinPageviews, p.MinVisits, p.OnlyNative = item.DelayS, item.MinPageviews, item.MinVisits, item.OnlyNative
	}

	// The draft payload now travels only on the Site Preview container below: the
	// phase-6 per-stage preview (and its duplicate payload attribute) was dead
	// code after the phase-5 redesign.
	u.w(`<div id="pwa-promotion-admin" class="pwa-promotion-admin" data-pwa-lang="` + l("en", "tr") + `">`)
	if v.PromotionSaved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Install banner draft saved. Nothing is public until you publish.", "Kurulum banner'ı taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(v.PromotionIssues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Install banner needs attention", "Kurulum banner'ında düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range v.PromotionIssues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	_, _, purposeEN, purposeTR := u.shareFeatureTitle("promotion")
	u.w(`<p class="pwa-purpose">` + esc(u.l(purposeEN, purposeTR)) + `</p>`)
	u.w(`<ul class="pwa-fact-row"><li>` + u.say("Optional", "İsteğe bağlı") + `</li><li>` + u.say("Off by default", "Varsayılan olarak kapalı") + `</li><li>` + u.say("Dismissible", "Kapatılabilir") + `</li><li>` + u.say("Never opens the install prompt by itself", "Yükleme istemini kendi başına asla açmaz") + `</li></ul>`)

	u.shareEditorOpen("promotion")
	u.w(`<label class="pwa-toggle-row"><input type="checkbox" id="pwa_promotion_enabled" name="promotion_enabled" value="1"` + checked(p.Enabled) + `> <span>` + u.say("Show a small install invitation", "Küçük bir yükleme daveti göster") + `</span></label>`)
	u.w(`<p class="pwa-muted">` + u.say("Visitors see one small invitation; the browser prompt only runs after they click Install.", "Ziyaretçiler tek bir küçük davet görür; tarayıcı istemi yalnızca Yükle’ye tıkladıklarında çalışır.") + `</p>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("Where it appears", "Nerede görüneceği") + `</h3>`)
	u.w(`<fieldset class="pwa-placement-cards"><legend class="pwa-sr-only">` + u.say("Placement", "Yerleşim") + `</legend>`)
	for _, opt := range []struct{ value, en, tr, detail string }{
		{"top", "Top of site", "Sitenin üstü", l("A narrow line above the page content.", "Sayfa içeriğinin üstünde ince bir satır.")},
		{"bottom", "Bottom of site", "Sitenin altı", l("A narrow line above the safe-area inset.", "Güvenli alanın üstünde ince bir satır.")},
		{"floating", "Floating corner button", "Köşede yüzen düğme", l("A small round button that opens the details.", "Ayrıntıları açan küçük yuvarlak düğme.")},
		{"inline", "Inline card in a page", "Sayfa içi kart", l("Only where you place the banner shortcode or block.", "Yalnızca şerit kısa kodunu veya bloğunu yerleştirdiğiniz yerde.")},
		{"sheet", "Mobile bottom sheet", "Mobil alt panel", l("A larger sheet on phones; wide screens use the bottom line.", "Telefonlarda daha büyük bir panel; geniş ekranlar alt satırı kullanır.")},
	} {
		// The thumbnail is a mini website wireframe: page lines plus the banner
		// at its real position, so two placements can never look the same.
		u.w(`<label class="pwa-placement-card" data-pwa-placement="` + opt.value + `"><input type="radio" name="promotion_placement" value="` + opt.value + `"` + isChecked(p.Placement == opt.value) + `><span class="pwa-placement-thumb pwa-thumb-` + opt.value + `" aria-hidden="true"><span class="pwa-thumb-page"></span><span class="pwa-thumb-banner"></span></span><span class="pwa-placement-text"><strong>` + esc(l(opt.en, opt.tr)) + `</strong><span>` + esc(opt.detail) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("When to show it", "Ne zaman gösterilsin") + `</h3>`)
	u.w(`<fieldset class="pwa-timing-cards"><legend class="pwa-sr-only">` + u.say("When to show the invitation", "Davetin ne zaman gösterileceği") + `</legend>`)
	for _, item := range timingPresets {
		u.w(`<label class="pwa-choice-card"><input type="radio" name="promotion_timing" value="` + item.ID + `"` + isChecked(preset == item.ID) + `><span class="pwa-choice-text"><strong>` + esc(l(item.LabelEN, item.LabelTR)) + `</strong><span>` + esc(l(item.DetailEN, item.DetailTR)) + `</span></span></label>`)
	}
	u.w(`<label class="pwa-choice-card"><input type="radio" name="promotion_timing" value="custom"` + isChecked(preset == "custom") + `><span class="pwa-choice-text"><strong>` + u.say("Custom", "Özel") + `</strong><span>` + u.say("Use the numbers in Advanced.", "Gelişmiş bölümündeki sayıları kullan.") + `</span></span></label>`)
	u.w(`</fieldset>`)
	// The mapping is shown, not implied: the same fields the rules use.
	mapping := "Mapped to: delay " + strconv.Itoa(p.DelayS) + " s, " + strconv.Itoa(p.MinPageviews) + " page views, " +
		strconv.Itoa(p.MinVisits) + " visits, native install required = " + map[bool]string{true: "on", false: "off"}[p.OnlyNative] + "."
	mappingTR := "Eşleme: " + strconv.Itoa(p.DelayS) + " sn gecikme, " + strconv.Itoa(p.MinPageviews) + " sayfa görüntüleme, " +
		strconv.Itoa(p.MinVisits) + " ziyaret, yalnızca yerel yükleme = " + map[bool]string{true: "açık", false: "kapalı"}[p.OnlyNative] + "."
	u.w(`<p class="pwa-muted pwa-timing-mapping" id="pwa-promotion-timing-map">` + esc(u.l(mapping, mappingTR)) + `</p>`)

	field("promotion.message", "promotion_message", l("Message (optional)", "Mesaj (isteğe bağlı)"), l("Leave empty for: \"Install this site as an app for quick access.\" Keep it honest. Maximum 140 characters.", "Boş bırakırsanız: \"Hızlı erişim için bu siteyi uygulama olarak yükleyin.\" Dürüst tutun. En fazla 140 karakter."), `<input type="text" id="pwa_promotion_message" name="promotion_message" value="`+esc(p.Message)+`" maxlength="140" aria-describedby="help_promotion_message">`)

	u.details(l("Advanced timing, paths and rules", "Gelişmiş zamanlama, yollar ve kurallar"))
	u.w(`<div class="pwa-form-grid">`)
	number("promotion.delay_s", "promotion_delay", l("Show after (seconds)", "Kaç saniye sonra gösterilsin"), l("0–600.", "0–600."), p.DelayS, 0, 600)
	number("promotion.min_pageviews", "promotion_min_pageviews", l("After page views", "Kaç sayfa görüntülemeden sonra"), l("0–50.", "0–50."), p.MinPageviews, 0, 50)
	number("promotion.min_visits", "promotion_min_visits", l("After visits", "Kaç ziyaretten sonra"), l("0–50. A visit is a new browser session.", "0–50. Bir ziyaret, yeni bir tarayıcı oturumudur."), p.MinVisits, 0, 50)
	number("promotion.cooldown_days", "promotion_cooldown", l("Wait after a dismissal (days)", "Kapatıldıktan sonra bekleme (gün)"), l("0–365.", "0–365."), p.CooldownDays, 0, 365)
	number("promotion.max_impressions", "promotion_max_impressions", l("Maximum shows", "En fazla gösterim"), l("0–20. 0 means no limit.", "0–20. 0 sınırsız demektir."), p.MaxImpressions, 0, 20)
	u.w(`</div>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_promotion_only_native" name="promotion_only_native" value="1"` + checked(p.OnlyNative) + `> ` + u.say("Only where the browser can install directly", "Yalnızca tarayıcının doğrudan yükleyebildiği yerlerde") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("Recommended. When off, browsers without an install prompt (for example older Safari or Firefox) also see the invitation and its install button shows manual steps.", "Önerilir. Kapalıyken yükleme istemi olmayan tarayıcılar (örneğin eski Safari veya Firefox) da daveti görür ve yükleme düğmesi elle yükleme adımlarını gösterir.") + `</p>`)
	u.w(`<h3 class="pwa-block-title">` + u.say("Paths", "Yollar") + `</h3>`)
	u.w(`<div class="pwa-form-grid">`)
	field("promotion.include_paths", "promotion_include_paths", l("Show only on these paths (one per line)", "Yalnızca bu yollarda göster (her satıra bir tane)"), l("Empty means every page. Site-relative paths, prefix match, at most 16. Example: /news", "Boşsa her sayfa. Siteye göre yollar, önek eşleşmesi, en fazla 16. Örnek: /haberler"), `<textarea id="pwa_promotion_include_paths" name="promotion_include_paths" rows="3" aria-describedby="help_promotion_include_paths">`+esc(strings.Join(p.IncludePaths, "\n"))+`</textarea>`)
	field("promotion.exclude_paths", "promotion_exclude_paths", l("Never show on these paths (one per line)", "Bu yollarda asla gösterme (her satıra bir tane)"), l("Payment, sign-in and account pages are always excluded, whatever you enter here.", "Ödeme, giriş ve hesap sayfaları buraya ne yazarsanız yazın her zaman hariç tutulur."), `<textarea id="pwa_promotion_exclude_paths" name="promotion_exclude_paths" rows="3" aria-describedby="help_promotion_exclude_paths">`+esc(strings.Join(p.ExcludePaths, "\n"))+`</textarea>`)
	u.w(`</div>`)
	u.para("Sensitive paths are always excluded: /wp-admin, /wp-login, /login, /wp-json, /checkout, /cart, /account, /my-account, /lost-password, /reset-password and /register.", "Hassas yollar her zaman hariç tutulur: /wp-admin, /wp-login, /login, /wp-json, /checkout, /cart, /account, /my-account, /lost-password, /reset-password ve /register.")
	u.w(`<div class="pwa-form-grid">`)
	u.selectInput("promotion_opens_template", l("What Details opens", "Ayrıntılar neyi açar"), p.OpensTemplate, []choice{{"minimal", l("Minimal dialog", "Minimal pencere")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"sheet", l("Bottom sheet", "Alt panel")}, {"dialog", l("Desktop dialog", "Masaüstü penceresi")}, {"banner", l("Compact banner", "Kompakt şerit")}})
	u.selectInput("promotion_devices", l("Devices", "Cihazlar"), p.Devices, []choice{{"all", l("All devices", "Tüm cihazlar")}, {"mobile", l("Mobile", "Mobil")}, {"desktop", l("Desktop", "Masaüstü")}})
	u.selectInput("promotion_dismiss_action", l("What the × button does", "× düğmesinin yaptığı"), p.DismissAction, []choice{{"page", l("Hide for this page view", "Bu sayfa görüntülemesi için gizle")}, {"session", l("Hide for this browser session", "Bu tarayıcı oturumu için gizle")}, {"cooldown", l("Start the cooldown", "Bekleme süresini başlat")}})
	u.w(`</div>`)
	u.closeDetails()

	u.lifecycleLine(cycle, "pwa-promotion-lifecycle", ``)
	// Simulation controls: they operate on the banner inside the frame and can
	// never call the real browser prompt.
	u.w(`<h3 class="pwa-block-title">` + u.say("Try it", "Deneyin") + `</h3>`)
	u.w(`<p class="pwa-muted">` + u.say("These buttons act on the banner inside the preview. Install is simulated; the real browser prompt never runs from this page.", "Bu düğmeler önizlemedeki banner üzerinde çalışır. Yükle simülasyondur; gerçek tarayıcı istemi bu sayfadan asla çalışmaz.") + `</p>`)
	u.w(`<div class="pwa-toolbar pwa-promo-sim"><button type="button" class="button" data-pwa-promo-sim="show">` + u.say("Show banner", "Banner'ı göster") + `</button><button type="button" class="button" data-pwa-promo-sim="dismiss">` + u.say("Dismiss", "Kapat") + `</button><button type="button" class="button" data-pwa-promo-sim="details">` + u.say("Details", "Ayrıntılar") + `</button><button type="button" class="button" data-pwa-promo-sim="install">` + u.say("Install (simulated)", "Yükle (simülasyon)") + `</button><button type="button" class="button" data-pwa-promo-sim="manual">` + u.say("Manual steps", "Elle yükleme adımları") + `</button></div>`)
	u.w(`<p class="pwa-muted" id="pwa-promo-sim-status" role="status" aria-live="polite"></p>`)

	u.shareEditorMiddle("promotion")
	u.sharePreview("promotion", st, u.siteConfig, safeSiteURL(u.site), string(payload))
	u.shareEditorClose()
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
