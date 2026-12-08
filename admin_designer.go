package main

import (
	"encoding/json"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// designStep is the admin tab index of the install-experience designer. The six
// rc.2 tabs keep their numbers 0-5 so existing links and harnesses stay valid.
const designStep = 6

// formDesign builds the submitted design value. It only maps form fields to the
// stored shape: cleaning, defaulting and every limit check happen in
// internal/studio (Normalize/Validate), so the server never trusts the browser.
func formDesign(f map[string]string, current studio.Design) studio.Design {
	get := func(key string) string { return strings.TrimSpace(f[key]) }
	on := func(key string) bool { return f[key] == "1" || f[key] == "on" }
	d := current
	d.Enabled = on("design_enabled")
	d.Template = get("design_template")
	d.Theme = get("design_theme")
	d.Align = get("design_align")
	d.MobileTemplate = get("design_mobile_template")
	d.DesktopTemplate = get("design_desktop_template")
	d.Colors = studio.Colors{
		Background: get("design_background"),
		Text:       get("design_text"),
		Accent:     get("design_accent"),
		Button:     get("design_button"),
		ButtonText: get("design_button_text"),
	}
	d.ButtonLabel = get("design_button_label")
	if radius, err := strconv.Atoi(get("design_radius")); err == nil {
		d.Radius = radius
	} else {
		d.Radius = -1 // reports the range error instead of silently keeping a value
	}
	d.ShowScreenshots = on("design_show_screenshots")
	d.ShowDescription = on("design_show_description")
	d.ShowOrigin = on("design_show_origin")
	d.ShowClose = on("design_show_close")
	benefits := make([]string, 0, studio.MaxBenefits)
	for i := 1; i <= studio.MaxBenefits+1; i++ {
		// Read one slot past the limit so a tampered form is reported, never
		// truncated silently.
		benefits = append(benefits, get("design_benefit_"+strconv.Itoa(i)))
	}
	d.Benefits = benefits
	return d
}

// designFieldErrors filters the module errors down to the fields this tab owns;
// the rest of Validate covers disabled modules and the screenshot-design list.
func designFieldErrors(errs []studio.FieldError) []studio.FieldError {
	out := make([]studio.FieldError, 0, len(errs))
	for _, e := range errs {
		if strings.HasPrefix(e.Field, "design.") {
			out = append(out, e)
		}
	}
	return out
}

// designerMessage is the admin-string bridge for client-side contrast feedback.
// The words come from internal/studio, so the browser shows exactly the message
// the server would return (the server check stays authoritative).
type designerMessage struct {
	EN string `json:"en"`
	TR string `json:"tr"`
}

type designerPayload struct {
	App        studioApp                  `json:"app"`
	Strings    studioStrings              `json:"strings"`
	Design     studio.Design              `json:"design"`
	Defaults   studio.Design              `json:"defaults"`
	Messages   map[string]designerMessage `json:"messages"`
	Breakpoint int                        `json:"breakpoint"`
}

// previewApp projects the administrator's own draft configuration into the
// renderer's view model, reusing the public projection rules (config.Upload for
// every URL, no off-site or data: URL).
func previewApp(c config.Config, site string) studioApp {
	app := studioApp{Origin: safeSiteURL(site)}
	app.Name = c.Name
	app.ShortName = c.ShortName
	app.Description = c.Description
	for _, icon := range []config.Image{c.Icon512, c.Icon192, c.Apple} {
		if src, err := config.Upload(icon.Src, site); err == nil && src != "" {
			app.Icon = src
			break
		}
	}
	for _, group := range []struct {
		items []config.Image
		out   *[]studioShot
	}{{c.Mobile, &app.Screenshots.Narrow}, {c.Desktop, &app.Screenshots.Wide}} {
		for _, i := range group.items {
			if shot, ok := safeShot(i, site); ok {
				*group.out = append(*group.out, shot)
			}
		}
	}
	return app
}

func (u *adminUI) designer(st studio.State, design studio.Design, fieldIssues, warnings []studio.FieldError) {
	l := u.l
	pending := studioPendingFor(st, u.published, u.site)
	payload := designerPayload{
		App:        previewApp(u.siteConfig, u.site),
		Strings:    publicStrings(),
		Design:     design,
		Defaults:   studio.DefaultDesign(),
		Messages:   map[string]designerMessage{},
		Breakpoint: studio.AutoBreakpoint,
	}
	for code, m := range studio.Messages() {
		payload.Messages[code] = designerMessage{EN: m.EN, TR: m.TR}
	}
	raw, _ := json.Marshal(payload)

	// fieldErrors keeps the first message per field: one inline message per
	// control, the summary lists every field.
	fieldErrors := map[string]studio.FieldError{}
	for _, e := range fieldIssues {
		if _, seen := fieldErrors[e.Field]; !seen {
			fieldErrors[e.Field] = e
		}
	}
	field := func(name, id, labelText, help string, control string) {
		e, bad := fieldErrors[name]
		if bad {
			help = e.EN + " / " + e.TR
		}
		u.w(`<div class="pwa-field` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + id + `">` + esc(labelText) + `</label>` + control)
		if help != "" {
			u.w(`<p class="pwa-muted" id="help_` + id + `">` + esc(help) + `</p>`)
		}
		if bad {
			u.w(`<p class="pwa-field-error" id="err_` + id + `" role="alert">` + esc(e.EN) + `<br>` + esc(e.TR) + `</p>`)
		}
		u.w(`</div>`)
	}
	label := func(name, id, text, help string, input string) {
		field(name, id, text, help, input)
	}

	u.w(`<div id="pwa-design-designer" class="pwa-designer" data-pwa-lang="` + l("en", "tr") + `" data-pwa-designer="` + esc(string(raw)) + `">`)
	if len(fieldIssues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Install interface needs attention", "Yükleme arayüzünde düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range fieldIssues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	if len(warnings) > 0 {
		u.w(`<div role="status" class="pwa-alert pwa-warn"><h3>` + u.say("Advisory", "Öneri") + `</h3><ul>`)
		for _, e := range warnings {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	u.w(`<div class="pwa-designer-layout"><div class="pwa-designer-controls">`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_design_enabled" name="design_enabled" value="1"` + checked(design.Enabled) + `> ` + u.say("Show a custom install interface on the public site", "Herkese açık sitede özel bir yükleme arayüzü göster") + `</label>`)
	u.para("This interface works with the browser's own install feature. It never opens automatically, never replaces the browser dialog and never pretends to be it. With this off, the site keeps the current install button and help text.", "Bu arayüz tarayıcının kendi yükleme özelliğiyle birlikte çalışır. Kendiliğinden açılmaz, tarayıcı penceresinin yerini almaz ve onun gibi görünmez. Kapalıyken site mevcut yükleme düğmesini ve yardım metnini kullanmaya devam eder.")

	u.w(`<fieldset class="pwa-template-picker"><legend>` + u.say("Template", "Şablon") + `</legend>`)
	for _, opt := range []struct{ value, en, tr, detail string }{
		{"minimal", "Minimal", "Minimal", l("Icon, name, description, install and dismiss.", "Simge, ad, açıklama, yükle ve kapat.")},
		{"appstore", "App Store style", "Uygulama mağazası", l("Rich dialog with a screenshot carousel and benefits.", "Ekran görüntüsü karuseli ve avantajlarla zengin pencere.")},
		{"sheet", "Mobile bottom sheet", "Mobil alt panel", l("Bottom sheet with a drag handle, gallery and one action.", "Tutma çubuğu, galeri ve tek eylemle alt panel.")},
		{"dialog", "Desktop dialog", "Masaüstü penceresi", l("Responsive modal with wide screenshots.", "Geniş ekran görüntüleriyle uyarlanabilir pencere.")},
		{"banner", "Compact banner", "Kompakt şerit", l("Small bar with the name, one line and the install action.", "Ad, tek satır ve yükleme eylemiyle küçük şerit.")},
		{"auto", "Automatic", "Otomatik", l("Bottom sheet or banner on narrow screens, dialog on wide screens.", "Dar ekranda alt panel veya şerit, geniş ekranda pencere.")},
	} {
		u.w(`<label class="pwa-template-option"><input type="radio" name="design_template" value="` + opt.value + `"` + isChecked(design.Template == opt.value) + `><span class="pwa-template-thumb pwa-thumb-` + opt.value + `" aria-hidden="true"></span><span class="pwa-template-text"><strong>` + esc(opt.en) + `</strong><span>` + esc(opt.detail) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	u.w(`<div class="pwa-form-grid">`)
	u.selectInput("design_theme", l("Theme", "Tema"), design.Theme, []choice{{"auto", l("Follow the design colours", "Tasarım renklerini izle")}, {"light", l("Light", "Açık")}, {"dark", l("Dark", "Koyu")}})
	u.selectInput("design_align", l("Alignment", "Hizalama"), design.Align, []choice{{"start", l("Start", "Başa")}, {"center", l("Center", "Ortaya")}, {"end", l("End", "Sona")}})
	u.w(`</div>`)
	u.selectInput("design_mobile_template", l("Narrow-screen template (used by Automatic)", "Dar ekran şablonu (Otomatik için)"), design.MobileTemplate, []choice{{"sheet", l("Bottom sheet", "Alt panel")}, {"banner", l("Compact banner", "Kompakt şerit")}, {"minimal", l("Minimal", "Minimal")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"dialog", l("Desktop dialog", "Masaüstü penceresi")}})
	u.selectInput("design_desktop_template", l("Wide-screen template (used by Automatic)", "Geniş ekran şablonu (Otomatik için)"), design.DesktopTemplate, []choice{{"dialog", l("Desktop dialog", "Masaüstü penceresi")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"minimal", l("Minimal", "Minimal")}, {"sheet", l("Bottom sheet", "Alt panel")}, {"banner", l("Compact banner", "Kompakt şerit")}})

	u.w(`<h3 class="pwa-block-title">` + u.say("Colours", "Renkler") + `</h3><div class="pwa-form-grid">`)
	for _, c := range []struct {
		name, e, t, value, fallback string
	}{
		{"design_background", "Background", "Arka plan", design.Colors.Background, studio.DefaultColors.Background},
		{"design_text", "Text", "Metin", design.Colors.Text, studio.DefaultColors.Text},
		{"design_accent", "Accent", "Vurgu", design.Colors.Accent, studio.DefaultColors.Accent},
		{"design_button", "Button", "Düğme", design.Colors.Button, studio.DefaultColors.Button},
		{"design_button_text", "Button text", "Düğme metni", design.Colors.ButtonText, studio.DefaultColors.ButtonText},
	} {
		u.w(colorField(c.name, l(c.e, c.t), c.value, c.fallback, fieldErrors[c.name].EN+" / "+fieldErrors[c.name].TR))
	}
	u.w(`</div>`)
	u.para("Text on the background and button text on the button need a contrast of at least 4.5:1; the accent colour is decorative and only warned about below 3:1. Contrast is checked in your browser for feedback and again on the server before saving.", "Arka plan üzerindeki metin ve düğme üzerindeki düğme metni en az 4,5:1 kontrast gerektirir; vurgu rengi dekoratiftir ve yalnızca 3:1 altında uyarı verir. Kontrast geri bildirim için tarayıcınızda ve kaydetmeden önce sunucuda yeniden kontrol edilir.")

	u.w(`<div class="pwa-form-grid">`)
	label("design_button_label", "design_button_label", l("Install button text", "Yükleme düğmesi metni"), l("Leave empty to use the published install label. Maximum 40 characters.", "Yayımlanan yükleme etiketini kullanmak için boş bırakın. En fazla 40 karakter."), `<input type="text" id="pwa_design_button_label" name="design_button_label" value="`+esc(design.ButtonLabel)+`" maxlength="40" aria-describedby="help_design_button_label">`)
	label("design_radius", "design_radius", l("Corner radius (0-32 px)", "Köşe yarıçapı (0-32 px)"), "", `<input type="number" id="pwa_design_radius" name="design_radius" value="`+strconv.Itoa(design.Radius)+`" min="0" max="32" step="1" inputmode="numeric">`)
	u.w(`</div>`)

	u.w(`<fieldset class="pwa-design-toggles"><legend>` + u.say("Content toggles", "İçerik anahtarları") + `</legend>`)
	for _, t := range []struct{ id, name, e, t string }{
		{"design_show_screenshots", "design_show_screenshots", "Screenshots", "Ekran görüntüleri"},
		{"design_show_description", "design_show_description", "Description", "Açıklama"},
		{"design_show_origin", "design_show_origin", "Site address", "Site adresi"},
	} {
		u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_` + t.id + `" name="` + t.name + `" value="1"` + checked(designShow(design, t.name)) + `> ` + esc(l(t.e, t.t)) + `</label>`)
	}
	modal := studio.IsModal(studio.ResolveTemplate(design, 390)) || studio.IsModal(studio.ResolveTemplate(design, 1280))
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_design_show_close" name="design_show_close" value="1"` + checked(design.ShowClose) + map[bool]string{true: ` disabled`}[modal] + ` aria-describedby="help_design_show_close"> ` + u.say("Close control", "Kapatma düğmesi") + `</label>`)
	u.w(`<p class="pwa-muted" id="help_design_show_close">` + u.say("The bottom sheet and the banner may hide their close control. Dialog templates must keep it visible, so it stays on for them.", "Alt panel ve şerit kapatma düğmesini gizleyebilir. Pencere şablonlarında görünür kalması zorunludur.") + `</p></fieldset>`)

	u.w(`<fieldset class="pwa-benefits"><legend>` + u.say("Benefits (up to four)", "Avantajlar (en fazla dört)") + `</legend>`)
	u.w(`<p class="pwa-muted">` + u.say("Your own words. Keep them honest: home-screen access, a dedicated window, quicker access and no app store needed are safe examples. Do not promise offline use, speed or push notifications.", "Kendi ifadeleriniz. Dürüst tutun: ana ekran erişimi, ayrı pencere, hızlı erişim ve uygulama mağazası gerekmez gibi örnekler güvenlidir. Çevrimdışı kullanım, hız veya anlık bildirim vaat etmeyin.") + `</p>`)
	for i := 1; i <= studio.MaxBenefits; i++ {
		name := "design_benefit_" + strconv.Itoa(i)
		value := ""
		if i-1 < len(design.Benefits) {
			value = design.Benefits[i-1]
		}
		e := fieldErrors[name]
		bad := e.EN != ""
		u.w(`<div class="pwa-benefit-row` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `">` + u.say("Benefit ", "Avantaj ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + name + `" name="` + name + `" value="` + esc(value) + `" maxlength="80"><span class="pwa-benefit-actions"><button type="button" class="button pwa-benefit-up" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move benefit up", "Avantajı yukarı taşı") + `">↑</button><button type="button" class="button pwa-benefit-down" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move benefit down", "Avantajı aşağı taşı") + `">↓</button><button type="button" class="button pwa-benefit-remove" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Remove benefit", "Avantajı kaldır") + `">×</button></span></div>`)
		if bad {
			u.w(`<p class="pwa-field-error" role="alert">` + esc(e.EN) + `<br>` + esc(e.TR) + `</p>`)
		}
	}
	u.w(`</fieldset>`)
	u.w(`<div class="pwa-toolbar"><button type="button" class="button" id="pwa-design-reset">` + u.say("Reset to template defaults", "Şablon varsayılanlarına dön") + `</button><span class="pwa-muted" role="status" id="pwa-design-reset-status"></span></div>`)

	u.w(`</div><div class="pwa-designer-preview">`)
	u.w(`<header class="pwa-designer-preview-head"><h3>` + u.say("Custom install interface (this preview)", "Özel yükleme arayüzü (bu önizleme)") + `</h3><p class="pwa-muted">` + u.say("Updates as you edit. Nothing is saved until you save the draft; nothing is public until you publish.", "Siz düzenledikçe güncellenir. Taslağı kaydedene kadar hiçbir şey kaydedilmez, yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></header>`)
	u.w(`<div class="pwa-designer-toolbar" role="group" aria-label="` + u.say("Preview size", "Önizleme boyutu") + `">`)
	for i, x := range []choice{{"mobile", l("Mobile 390 px", "Mobil 390 px")}, {"tablet", l("Tablet 768 px", "Tablet 768 px")}, {"desktop", l("Desktop 1280 px", "Masaüstü 1280 px")}} {
		u.w(`<button type="button" class="button" data-pwa-design-size="` + x.v + `" aria-pressed="` + strconv.FormatBool(i == 0) + `">` + esc(x.label) + `</button>`)
	}
	u.w(`</div><div class="pwa-designer-toolbar"><button type="button" class="button" id="pwa-design-theme" aria-pressed="false">` + u.say("Preview dark colours", "Koyu renkleri önizle") + `</button><span class="pwa-muted">` + u.say("App data comes from your saved draft app settings.", "Uygulama verileri kayıtlı taslak uygulama ayarlarınızdan gelir.") + `</span></div>`)
	// Live feedback areas: the preview status, the automatic-template result and
	// the contrast messages (same wording the server would return).
	u.w(`<p class="pwa-muted" id="pwa-design-live" role="status"></p><p class="pwa-muted" id="pwa-design-template-status" role="status"></p><div id="pwa-design-contrast" hidden></div>`)
	u.w(`<div class="pwa-designer-stage" data-pwa-design-stage="mobile" data-pwa-design-mode="light"><div class="pwa-designer-surface" data-pwa-public-preview id="pwa-design-surface"><p class="pwa-muted">` + u.say("The live preview needs JavaScript. Your settings still save with the button below.", "Canlı önizleme JavaScript gerektirir. Ayarlarınız aşağıdaki düğmeyle yine de kaydedilir.") + `</p></div></div>`)
	u.w(`<section class="pwa-designer-sim" aria-labelledby="pwa-designer-sim-title"><h4 id="pwa-designer-sim-title">` + u.say("Simulated browser prompt", "Simüle edilmiş tarayıcı istemi") + `</h4><p class="pwa-muted">` + u.say("Placeholder only. The browser's own dialog cannot be reproduced in a preview and is deliberately not imitated here.", "Yalnızca yer tutucu. Tarayıcının kendi penceresi önizlemede yeniden oluşturulamaz ve burada bilerek taklit edilmez.") + `</p><div class="pwa-designer-sim-box" aria-hidden="true"><span></span><span></span></div></section>`)
	u.w(`<p class="pwa-muted">` + u.say("Actual browser dialog: cannot be previewed; it is shown, named and controlled by the browser.", "Gerçek tarayıcı penceresi: önizlenemez; tarayıcı tarafından gösterilir, adlandırılır ve yönetilir.") + `</p>`)
	u.w(`</div></div>`)
	u.w(`<div class="pwa-actions"><span class="pwa-save-state" role="status">` + map[bool]string{true: u.say("Unsaved install-interface changes", "Kaydedilmemiş yükleme arayüzü değişiklikleri"), false: u.say("Editing saved draft", "Kayıtlı taslak düzenleniyor")}[pending] + `</span><div class="pwa-toolbar"><button type="button" class="button pwa-discard" hidden>` + u.say("Discard changes", "Değişiklikleri geri al") + `</button>`)
	u.action("save", l("Save draft", "Taslağı kaydet"), true, ` data-save-draft`)
	u.w(tabButton(5, l("Review & publish", "İncele ve yayımla")) + `</div></div>`)
	u.w(`</div>`)
}

// u.siteConfig is the administrator's saved draft app, set for the duration of
// one render so the designer preview shows real app data.
func checked(v bool) string { return isChecked(v) }
func isChecked(v bool) string {
	if v {
		return " checked"
	}
	return ""
}

func designShow(d studio.Design, name string) bool {
	switch name {
	case "design_show_screenshots":
		return d.ShowScreenshots
	case "design_show_description":
		return d.ShowDescription
	case "design_show_origin":
		return d.ShowOrigin
	}
	return false
}

// colorField renders the shared colour control (native picker + hex text) with
// the field-scoped server message underneath when the value was rejected.
func colorField(name, labelText, value, fallback, message string) string {
	valid := false
	if len(value) == 7 && value[0] == '#' {
		_, err := strconv.ParseUint(value[1:], 16, 24)
		valid = err == nil
	}
	if !valid || len(value) != 7 {
		value = fallback
	}
	bad := message != ""
	return `<div class="pwa-color-card` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `">` + esc(labelText) + `</label><div class="pwa-color-row" data-reset="` + esc(fallback) + `"><input type="color" id="pwa_` + name + `" name="` + name + `" value="` + esc(strings.ToLower(value)) + `"><input type="text" class="pwa-hex" aria-label="` + esc(labelText+" HEX") + `" maxlength="7" value="` + esc(strings.ToUpper(value)) + `"><button type="button" class="button pwa-reset-color" aria-label="` + esc(labelText) + `" hidden>↺</button></div>` + map[bool]string{true: `<p class="pwa-field-error" role="alert">` + esc(message) + `</p>`}[bad] + `</div>`
}
