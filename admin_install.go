package main

// RC.5 phase 3: the merged Installation destination and the shared Site Preview
// (docs/studio/rc5-ux-blueprint.md §8, §9).
//
// One screen answers the question "How should visitors install your app?" with
// two choice cards that map onto the already stored design.enabled flag — no
// new option field. Everything else (template gallery, appearance, button text,
// screenshots, benefits, colours) appears only for the custom window, and every
// technical control lives in one Advanced disclosure. "Where the install button
// appears" covers the core rc.2 install_label plus the three placements the
// plugin actually supports.
//
// The preview column is the shared Site Preview: a same-origin page in a
// credentialless frame (visitor view) with the administrator's own draft
// rendered into the framed document from the admin side. Nothing is stored, no
// route is added, and no anonymous request can ever see the draft.

import (
	"encoding/json"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// installModes are the two choice cards, in the order they are rendered.
const (
	installModeBrowser = "browser"
	installModeCustom  = "custom"
)

// installationMode is the single mapping between the stored design.enabled flag
// and the two choice cards (blueprint §9). No new stored field is introduced.
func installationMode(d studio.Design) string {
	if d.Enabled {
		return installModeCustom
	}
	return installModeBrowser
}

// installTemplates is the gallery order; it mirrors renderer.js TEMPLATES plus
// "auto", which is the only choice that has template-specific overrides.
var installTemplates = []struct{ Value, EN, TR, DetailEN, DetailTR string }{
	{"minimal", "Minimal", "Minimal", "Icon, name, description, install and dismiss.", "Simge, ad, açıklama, yükle ve kapat."},
	{"appstore", "App Store style", "Uygulama mağazası", "Screenshots, benefits and one install action.", "Ekran görüntüleri, avantajlar ve tek yükleme eylemi."},
	{"sheet", "Mobile bottom sheet", "Mobil alt panel", "Bottom sheet with a handle and one action.", "Tutma çubuğu ve tek eylemle alt panel."},
	{"dialog", "Desktop dialog", "Masaüstü penceresi", "Wide window with your wide screenshots.", "Geniş ekran görüntüleriyle geniş pencere."},
	{"banner", "Compact banner", "Kompakt şerit", "One small bar with the install action.", "Yükleme eylemiyle küçük bir şerit."},
	{"auto", "Automatic", "Otomatik", "Bottom sheet on phones, dialog on wide screens.", "Telefonda alt panel, geniş ekranda pencere."},
}

// installShortcode is the shortcode the "Add to a page" action appends. The
// server never writes a page itself (no posts:write); the administrator's own
// browser performs the confirmed append through core REST.
const installShortcode = "[pursae_web_app_install]"

// installation renders the whole merged screen inside the two-column editor.
func (u *adminUI) installation(c config.Config, st studio.State, design studio.Design, fieldIssues, warnings []studio.FieldError) {
	l := u.l
	payload := designerPayload{
		App:        previewApp(c, u.site),
		Strings:    publicStrings(),
		Design:     design,
		Defaults:   studio.DefaultDesign(),
		Messages:   map[string]designerMessage{},
		Breakpoint: studio.AutoBreakpoint,
		Shortcode:  installShortcode,
		StudioCSS:  pluginAssetURL("css/studio.css"),
		Home:       safeSiteURL(u.site),
		Published:  st.Live != nil,
	}
	for code, m := range studio.Messages() {
		payload.Messages[code] = designerMessage{EN: m.EN, TR: m.TR}
	}
	raw, _ := json.Marshal(payload)

	fieldErrors := map[string]studio.FieldError{}
	for _, e := range fieldIssues {
		// The server reports dotted paths (design.colors.text). The controls have
		// form field names, so both keys are stored: the inline message finds its
		// control and the summary keeps the canonical path.
		for _, key := range []string{e.Field, controlFieldName(e.Field)} {
			if _, seen := fieldErrors[key]; !seen {
				fieldErrors[key] = e
			}
		}
	}
	field := func(name, id, labelText, help, control string) {
		e, bad := fieldErrors[name]
		message := fieldMessage(e)
		if message != "" {
			help = message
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

	mode := installationMode(design)
	// The designer wrapper spans the whole editor (controls AND preview), because
	// assets/js/studio-designer.js looks up the preview surface inside it.
	u.w(`<div id="pwa-design-designer" class="pwa-designer" data-pwa-lang="` + l("en", "tr") + `" data-pwa-install-mode="` + mode + `" data-pwa-designer="` + esc(string(raw)) + `">`)
	u.w(`<div class="pwa-editor"><div class="pwa-editor-controls">`)
	u.w(`<section class="pwa-panel" id="panel-installation" tabindex="-1" aria-labelledby="panel-installation-title"><header class="pwa-panel-head"><h2 id="panel-installation-title">` + u.say("How should visitors install your app?", "Ziyaretçiler uygulamanızı nasıl yüklesin?") + `</h2><p>` + u.say("Choose what they see, then where the button appears.", "Önce ne göreceklerini, sonra düğmenin nerede görüneceğini seçin.") + `</p></header>`)
	if len(fieldIssues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Install interface needs attention", "Yükleme arayüzünde düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range fieldIssues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(fieldMessage(e)) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	if len(warnings) > 0 {
		u.w(`<div role="status" class="pwa-alert pwa-warn"><h3>` + u.say("Advisory", "Öneri") + `</h3><ul>`)
		for _, e := range warnings {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(fieldMessage(e)) + `</li>`)
		}
		u.w(`</ul></div>`)
	}

	// ---------------------------------------------------------- the two cards
	u.w(`<fieldset class="pwa-choice-cards" id="pwa-install-mode">`)
	u.w(`<legend class="pwa-sr-only">` + u.say("How should visitors install your app?", "Ziyaretçiler uygulamanızı nasıl yüklesin?") + `</legend>`)
	for _, choice := range []struct{ value, en, tr, titleEN, titleTR string }{
		{installModeBrowser, "Browser installation", "Tarayıcı ile kurulum",
			"Visitors use their browser's own install window. It shows your icon, name, description and screenshots.",
			"Ziyaretçiler tarayıcının kendi yükleme penceresini kullanır. Simgeniz, adınız, açıklamanız ve ekran görüntüleriniz görünür."},
		{installModeCustom, "Custom installation window", "Özel kurulum penceresi",
			"Show a branded window first. Helps on browsers whose install window has no screenshots.",
			"Önce markalı bir pencere gösterin. Yükleme penceresinde ekran görüntüsü olmayan tarayıcılarda işe yarar."},
	} {
		value := "0"
		if choice.value == installModeCustom {
			value = "1"
		}
		checked := ""
		if mode == choice.value {
			checked = ` checked`
		}
		u.w(`<label class="pwa-choice-card"><input type="radio" name="design_enabled" value="` + value + `"` + checked + `><span class="pwa-choice-icon" aria-hidden="true">` + installModeIcon(choice.value) + `</span><span class="pwa-choice-text"><strong>` + esc(l(choice.en, choice.tr)))
		if choice.value == installModeBrowser {
			u.w(` <span class="pwa-pill pwa-ok">` + u.say("Recommended", "Önerilen") + `</span>`)
		}
		u.w(`</strong><span>` + esc(l(choice.titleEN, choice.titleTR)) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	// ------------------------------------------------ custom window controls
	// ?step=6 (the rc.4 install-experience deep link) lands here; the anchor is
	// kept so the scroll/focus target still exists.
	u.w(`<span id="panel-experience" class="pwa-anchor" tabindex="-1"></span>`)
	u.w(`<div id="pwa-install-custom" data-pwa-install-custom>`)
	u.w(`<fieldset class="pwa-template-picker pwa-template-gallery"><legend>` + u.say("Template", "Şablon") + `</legend><p class="pwa-muted">` + u.say("Each card is your own app rendered with the real install interface.", "Her kart, gerçek yükleme arayüzüyle kendi uygulamanızdır.") + `</p>`)
	for _, opt := range installTemplates {
		u.w(`<label class="pwa-template-card"><input type="radio" name="design_template" value="` + opt.Value + `"` + isChecked(design.Template == opt.Value) + `><span class="pwa-template-thumb" aria-hidden="true"><span class="pwa-template-stage" data-pwa-template-thumb="` + opt.Value + `"></span></span><span class="pwa-template-text"><strong>` + esc(l(opt.EN, opt.TR)) + `</strong><span>` + esc(l(opt.DetailEN, opt.DetailTR)) + `</span></span></label>`)
	}
	u.w(`</fieldset>`)

	u.w(`<fieldset class="pwa-segmented pwa-segmented-grid" id="pwa-install-appearance"><legend class="pwa-sr-only">` + u.say("Appearance", "Görünüm") + `</legend>`)
	for _, opt := range []choice{{"auto", l("Automatic", "Otomatik")}, {"light", l("Light", "Açık")}, {"dark", l("Dark", "Koyu")}} {
		u.w(`<label class="pwa-segment"><input type="radio" name="design_theme" value="` + opt.v + `"` + isChecked(design.Theme == opt.v) + `><span>` + esc(opt.label) + `</span></label>`)
	}
	u.w(`</fieldset>`)

	field("design_button_label", "design_button_label", l("Button text", "Düğme metni"), l("Leave empty to use the install button label above. Maximum 40 characters.", "Yukarıdaki yükleme düğmesi metnini kullanmak için boş bırakın. En fazla 40 karakter."), `<input type="text" id="pwa_design_button_label" name="design_button_label" value="`+esc(design.ButtonLabel)+`" maxlength="40">`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_design_show_screenshots" name="design_show_screenshots" value="1"` + checked(design.ShowScreenshots) + `> ` + u.say("Show screenshots", "Ekran görüntülerini göster") + `</label>`)

	// Benefits: only the filled rows are rendered, plus one "Add benefit".
	u.w(`<fieldset class="pwa-benefits"><legend>` + u.say("Benefits", "Avantajlar") + `</legend><p class="pwa-muted">` + u.say("Your own words, up to four. Keep them honest: home-screen access, a dedicated window, quicker access.", "En fazla dört, kendi ifadeleriniz. Dürüst tutun: ana ekran erişimi, ayrı pencere, hızlı erişim.") + `</p><div id="pwa-benefit-rows">`)
	filled := 0
	for _, value := range design.Benefits {
		if strings.TrimSpace(value) != "" {
			filled++
		}
	}
	for i := 1; i <= studio.MaxBenefits; i++ {
		value := ""
		if i-1 < len(design.Benefits) {
			value = design.Benefits[i-1]
		}
		if i > filled {
			value = ""
		}
		if i <= filled {
			u.w(u.benefitRow(i, value, fieldErrors["design_benefit_"+strconv.Itoa(i)]))
		}
	}
	u.w(`</div><button type="button" class="button pwa-add" id="pwa-benefit-add" data-pwa-benefit-add` + map[bool]string{true: ` hidden`}[filled >= studio.MaxBenefits] + `>` + u.say("Add benefit", "Avantaj ekle") + `</button>`)
	u.w(`</fieldset>`)

	// One Advanced disclosure: colours, radius, alignment, template overrides.
	u.details(l("Advanced", "Gelişmiş"))
	u.w(`<h3 class="pwa-block-title">` + u.say("Colours", "Renkler") + `</h3><div class="pwa-form-grid">`)
	for _, col := range []struct {
		name, e, t, value, fallback string
	}{
		{"design_background", "Background", "Arka plan", design.Colors.Background, studio.DefaultColors.Background},
		{"design_text", "Text", "Metin", design.Colors.Text, studio.DefaultColors.Text},
		{"design_accent", "Accent", "Vurgu", design.Colors.Accent, studio.DefaultColors.Accent},
		{"design_button", "Button", "Düğme", design.Colors.Button, studio.DefaultColors.Button},
		{"design_button_text", "Button text", "Düğme metni", design.Colors.ButtonText, studio.DefaultColors.ButtonText},
	} {
		u.w(colorField(col.name, l(col.e, col.t), col.value, col.fallback, fieldMessage(fieldErrors[col.name])))
	}
	u.w(`</div>`)
	u.w(`<p class="pwa-muted">` + u.say("Text on the background and button text on the button need at least 4.5:1 contrast. The accent colour is decorative and only warned about below 3:1.", "Arka plan üzerindeki metin ve düğme üzerindeki düğme metni en az 4,5:1 kontrast gerektirir. Vurgu rengi dekoratiftir ve yalnızca 3:1 altında uyarı verir.") + `</p>`)
	u.w(`<div class="pwa-form-grid">`)
	field("design_radius", "design_radius", l("Corner radius (0-32 px)", "Köşe yarıçapı (0-32 px)"), "", `<input type="number" id="pwa_design_radius" name="design_radius" value="`+strconv.Itoa(design.Radius)+`" min="0" max="32" step="1" inputmode="numeric">`)
	u.w(`</div>`)
	u.w(`<div class="pwa-form-grid">`)
	u.selectInput("design_align", l("Alignment", "Hizalama"), design.Align, []choice{{"start", l("Start", "Başa")}, {"center", l("Center", "Ortaya")}, {"end", l("End", "Sona")}})
	u.w(`</div>`)
	u.w(`<fieldset class="pwa-field" data-pwa-install-when="auto"><legend>` + u.say("Automatic template overrides", "Otomatik şablon geçersiz kılmaları") + `</legend><p class="pwa-muted">` + u.say("Only used when the template is Automatic.", "Yalnızca şablon Otomatik iken kullanılır.") + `</p>`)
	u.selectInput("design_mobile_template", l("Narrow-screen template", "Dar ekran şablonu"), design.MobileTemplate, []choice{{"sheet", l("Bottom sheet", "Alt panel")}, {"banner", l("Compact banner", "Kompakt şerit")}, {"minimal", l("Minimal", "Minimal")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"dialog", l("Desktop dialog", "Masaüstü penceresi")}})
	u.selectInput("design_desktop_template", l("Wide-screen template", "Geniş ekran şablonu"), design.DesktopTemplate, []choice{{"dialog", l("Desktop dialog", "Masaüstü penceresi")}, {"appstore", l("App Store style", "Uygulama mağazası")}, {"minimal", l("Minimal", "Minimal")}, {"sheet", l("Bottom sheet", "Alt panel")}, {"banner", l("Compact banner", "Kompakt şerit")}})
	u.w(`</fieldset>`)
	u.w(`<fieldset class="pwa-design-toggles"><legend>` + u.say("More content", "Daha fazla içerik") + `</legend>`)
	for _, t := range []struct{ id, name, e, t string }{
		{"design_show_description", "design_show_description", "Description", "Açıklama"},
		{"design_show_origin", "design_show_origin", "Site address", "Site adresi"},
	} {
		u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_` + t.id + `" name="` + t.name + `" value="1"` + checked(designShow(design, t.name)) + `> ` + esc(l(t.e, t.t)) + `</label>`)
	}
	modal := studio.IsModal(studio.ResolveTemplate(design, 390)) || studio.IsModal(studio.ResolveTemplate(design, 1280))
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_design_show_close" name="design_show_close" value="1"` + checked(design.ShowClose) + map[bool]string{true: ` disabled`}[modal] + `> ` + u.say("Close control", "Kapatma düğmesi") + `</label>`)
	u.w(`</fieldset>`)
	u.w(`<div class="pwa-toolbar"><button type="button" class="button" id="pwa-design-reset">` + u.say("Reset to template defaults", "Şablon varsayılanlarına dön") + `</button><span class="pwa-muted" role="status" id="pwa-design-reset-status"></span></div>`)
	u.closeDetails()
	u.w(`<p class="pwa-muted" id="pwa-design-live" role="status"></p><p class="pwa-muted" id="pwa-design-template-status" role="status"></p><div id="pwa-design-contrast" hidden></div>`)
	u.w(`</div>`) // #pwa-install-custom

	// --------------------------------------- where the install button appears
	u.w(`<h3 class="pwa-block-title" id="pwa-install-placements">` + u.say("Where the install button appears", "Yükleme düğmesi nerede görünür") + `</h3>`)
	u.w(`<p class="pwa-muted">` + u.say("Nothing is added to your site automatically. Pick a placement, confirm, and only then is anything written.", "Sitenize kendiliğinden hiçbir şey eklenmez. Bir yer seçin, onaylayın; ancak ondan sonra bir şey yazılır.") + `</p>`)
	u.w(`<div class="pwa-placements">`)
	u.w(`<div class="pwa-placement-row"><div><strong>` + u.say("Install banner", "Kurulum banner'ı") + `</strong><p class="pwa-muted">` + u.say("A small invitation while people browse.", "Gezinirken küçük bir davet.") + `</p></div>` + controlButton("pwa_tab", "share:promotion", l("Open install banner", "Kurulum banner'ını aç"), "button", "") + `</div>`)
	u.w(`<div class="pwa-placement-row" id="pwa-add-to-page"><div><strong>` + u.say("Add to a page", "Bir sayfaya ekle") + `</strong><p class="pwa-muted">` + u.say("Append the install button to a page you choose. Nothing is removed and nothing is written until you confirm.", "Seçtiğiniz bir sayfanın sonuna yükleme düğmesini ekleyin. Onaylayana kadar hiçbir şey yazılmaz, hiçbir şey kaldırılmaz.") + `</p><div class="pwa-form-grid"><div class="pwa-field"><label for="pwa-add-page">` + u.say("Page", "Sayfa") + `</label><select id="pwa-add-page" data-pwa-add-page><option value="">` + u.say("Loading pages…", "Sayfalar yükleniyor…") + `</option></select></div></div><p class="pwa-muted" id="pwa-add-page-status" role="status"></p><div class="pwa-toolbar"><button type="button" class="button" id="pwa-add-page-preview" data-pwa-add-preview disabled>` + u.say("Preview this page", "Bu sayfayı önizle") + `</button><button type="button" class="button" id="pwa-add-page-confirm" data-pwa-add-confirm disabled>` + u.say("Add button to page", "Düğmeyi sayfaya ekle") + `</button></div></div></div>`)
	u.w(`<div class="pwa-placement-row"><div><strong>` + u.say("Editor block", "Editör bloğu") + `</strong><p class="pwa-muted">` + u.say("In the Pursae Editor, add the “Web App Install” block from the Widgets category.", "Pursae Editörü’nde Widgets kategorisinden “Web App Install” bloğunu ekleyin.") + `</p></div></div>`)
	u.w(`<div class="pwa-placement-row"><div><strong>` + u.say("Shortcode", "Kısa kod") + `</strong><div class="pwa-toolbar"><code id="pwa-shortcode">` + installShortcode + `</code><button type="button" class="button" id="pwa-copy" hidden>` + u.say("Copy", "Kopyala") + `</button><span id="pwa-copy-status" role="status"></span></div><p class="pwa-muted">` + u.say("The block and the shortcode accept label, size, appearance and alignment.", "Blok ve kısa kod etiket, boyut, görünüm ve hizalama kabul eder.") + `</p></div></div>`)
	u.w(`</div>`)

	u.input("install_label", l("Install button label", "Yükleme düğmesi metni"), c.InstallLabel, 80, l("Shown on the install button. Leave empty for “Install app”.", "Yükleme düğmesinde görünür. “Uygulamayı yükle” için boş bırakın."), false)

	// Technical settings keep their rc.4 homes inside this screen's Advanced.
	u.details(l("Advanced: compatibility, categories and shortcuts", "Gelişmiş: uyumluluk, kategoriler ve kısayollar"))
	u.para("In Chromium-based browsers, try the install option in the browser menu when offered. On compatible iOS Safari, use Share → Add to Home Screen; on supported macOS Safari, try File → Add to Dock.", "Chromium tabanlı tarayıcılarda menüde varsa yükleme seçeneğini kullanın. Uyumlu iOS Safari’de Paylaş → Ana Ekrana Ekle; desteklenen macOS Safari’de Dosya → Dock’a Ekle yolunu deneyin.")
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
	u.w(`</section></div>`)

	// ------------------------------------------------------- preview column
	u.w(`<aside class="pwa-editor-preview" id="pwa-editor-preview" aria-label="` + u.say("Preview", "Önizleme") + `">`)
	u.sitePreview(st, c, design)
	u.w(`</aside></div></div>`)
}

// benefitRow renders one filled benefit with its reorder/remove controls (the
// studio-designer script owns the behaviour). Empty rows are never rendered.
func (u *adminUI) benefitRow(i int, value string, e studio.FieldError) string {
	name := "design_benefit_" + strconv.Itoa(i)
	bad := e.EN != ""
	out := `<div class="pwa-benefit-row` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `">` + u.say("Benefit ", "Avantaj ") + strconv.Itoa(i) + `</label><input type="text" id="pwa_` + name + `" name="` + name + `" value="` + esc(value) + `" maxlength="80"><span class="pwa-benefit-actions"><button type="button" class="button pwa-benefit-up" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move benefit up", "Avantajı yukarı taşı") + `">↑</button><button type="button" class="button pwa-benefit-down" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Move benefit down", "Avantajı aşağı taşı") + `">↓</button><button type="button" class="button pwa-benefit-remove" data-pwa-benefit="` + strconv.Itoa(i) + `" aria-label="` + u.say("Remove benefit", "Avantajı kaldır") + `">×</button></span></div>`
	if bad {
		out += `<p class="pwa-field-error" role="alert">` + esc(fieldMessage(e)) + `</p>`
	}
	return out
}

// installModeIcon is the small inline SVG of a choice card.
func installModeIcon(mode string) string {
	path := `<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8M12 8v8"/>`
	if mode == installModeCustom {
		path = `<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 10h10M7 14h6"/>`
	}
	return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true" focusable="false">` + path + `</svg>`
}

// sitePreview renders the shared, admin-only Site Preview (blueprint §8). The
// iframe starts on the site home page; every control is server-rendered except
// the parts that can only exist in the browser (page list, scale, injection).
func (u *adminUI) sitePreview(st studio.State, c config.Config, design studio.Design) {
	l := u.l
	home := safeSiteURL(u.site)
	u.w(`<div class="pwa-site-preview" id="pwa-site-preview" data-pwa-site-preview data-pwa-home="` + esc(home) + `" data-pwa-published="` + strconv.FormatBool(st.Live != nil) + `" data-pwa-install-mode="` + installationMode(design) + `">`)
	// ONE compact toolbar row (phase-4 P1): a page/address combobox, the viewport
	// segmented control, and an overflow menu for everything else. The mode label
	// is a badge on the frame itself and the hint lives inside the menu, so the
	// frame starts right under the card top instead of below ~280 px of chrome.
	u.w(`<div class="pwa-site-preview-bar" data-pwa-preview-toolbar><div class="pwa-preview-address"><label class="pwa-sr-only" for="pwa-site-preview-url">` + u.say("Page or address on this site", "Bu sitedeki sayfa veya adres") + `</label><input type="text" list="pwa-site-preview-pages" inputmode="url" autocomplete="off" spellcheck="false" id="pwa-site-preview-url" data-pwa-preview-url data-pwa-preview-page value="` + esc(home) + `"><datalist id="pwa-site-preview-pages"><option value="` + esc(home) + `">` + u.say("Home page", "Ana sayfa") + `</option></datalist><button type="button" class="button pwa-preview-load" data-pwa-preview-load>` + u.say("Reload", "Yenile") + `</button></div>`)
	u.w(`<div class="pwa-segmented pwa-preview-sizes" role="group" aria-label="` + u.say("Preview size", "Önizleme boyutu") + `">`)
	for i, x := range []struct{ key, label, name string }{{"mobile", "390×844", l("Mobile 390 × 844", "Mobil 390 × 844")}, {"tablet", "768×1024", l("Tablet 768 × 1024", "Tablet 768 × 1024")}, {"desktop", "1440×900", l("Desktop 1440 × 900", "Masaüstü 1440 × 900")}} {
		u.w(`<button type="button" class="button pwa-chip" data-pwa-design-size="` + x.key + `" data-pwa-preview-viewport="` + x.key + `" aria-pressed="` + strconv.FormatBool(i == 0) + `" title="` + esc(x.name) + `"><span aria-hidden="true">` + esc(x.label) + `</span><span class="pwa-sr-only">` + esc(x.name) + `</span></button>`)
	}
	u.w(`</div>`)
	u.w(`<details class="pwa-preview-menu" data-pwa-preview-menu><summary class="button pwa-preview-menu-toggle" aria-label="` + u.say("More preview options", "Diğer önizleme seçenekleri") + `"><span aria-hidden="true">⋯</span></summary><div class="pwa-preview-menu-panel">`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Preview appearance", "Önizleme görünümü") + `"><button type="button" class="button pwa-chip" data-pwa-preview-scheme="light" aria-pressed="true">` + u.say("Light", "Açık") + `</button><button type="button" class="button pwa-chip" data-pwa-preview-scheme="dark" aria-pressed="false">` + u.say("Dark", "Koyu") + `</button></div>`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Preview state", "Önizleme durumu") + `"><button type="button" class="button pwa-chip" data-pwa-preview-state="draft" aria-pressed="true">` + u.say("Draft", "Taslak") + `</button><button type="button" class="button pwa-chip" data-pwa-preview-state="published" aria-pressed="false">` + u.say("Published", "Yayında") + `</button></div>`)
	u.w(`<button type="button" class="button" data-pwa-preview-large id="pwa-preview-large" aria-expanded="false" aria-controls="pwa-site-preview">` + u.say("Open larger", "Büyük aç") + `</button>`)
	// The component-only preview is the documented fallback (blueprint §8) and a
	// deliberate choice: the dialog at full size without the page around it.
	u.w(`<button type="button" class="button" data-pwa-preview-component id="pwa-preview-component" aria-pressed="false">` + u.say("Component preview", "Bileşen önizlemesi") + `</button>`)
	u.w(`<p class="pwa-muted pwa-site-preview-hint" data-pwa-preview-hint>` + u.say("The draft is rendered in this page only; it is never stored or served. Dark mode depends on your theme.", "Taslak yalnızca bu sayfada oluşturulur; hiçbir yere kaydedilmez ve sunulmaz. Koyu görünüm temanıza bağlıdır.") + `</p>`)
	u.w(`</div></details>`)
	u.w(`<p class="pwa-muted pwa-field-error" id="pwa-site-preview-url-error" role="alert" hidden></p></div>`)

	// The device frame: the iframe keeps the preset's exact CSS size and is
	// scaled to fit with a visible badge; the frame itself fills the column.
	u.w(`<div class="pwa-preview-device pwa-site-preview-stage" data-pwa-preview-stage data-mode="mobile"><p class="pwa-preview-badge" data-pwa-preview-label>` + u.say("Your site · draft preview", "Siteniz · taslak önizleme") + `</p><div class="pwa-device-frame" data-pwa-preview-frame-box><div class="pwa-device-chrome" aria-hidden="true"><span class="pwa-device-notch"></span></div><div class="pwa-device-screen"><iframe class="pwa-site-frame" data-pwa-preview-frame credentialless title="` + u.say("Preview of your site", "Sitenizin önizlemesi") + `" src="` + esc(home) + `"></iframe><p class="pwa-site-preview-fallback" data-pwa-preview-fallback hidden></p></div></div><p class="pwa-site-preview-scale" data-pwa-preview-scale>` + u.say("Shown at 100 %", "100 % boyutunda") + `</p></div>`)

	// Browser mode: the labelled native-window simulation (never a frame).
	u.nativeInstallSimulation(c)

	// Component-only preview: the documented fallback when the site cannot be
	// framed, and the live component the designer script keeps in sync.
	u.w(`<div class="pwa-component-preview" data-pwa-component-preview hidden><p class="pwa-muted">` + u.say("Component preview — not your live page", "Bileşen önizlemesi — canlı sayfanız değil") + `</p><div class="pwa-designer-toolbar" role="group" aria-label="` + u.say("Component preview size", "Bileşen önizleme boyutu") + `"><button type="button" class="button" id="pwa-design-theme" aria-pressed="false">` + u.say("Preview dark colours", "Koyu renkleri önizle") + `</button></div><div class="pwa-designer-stage" data-pwa-design-stage="mobile" data-pwa-design-mode="light"><div class="pwa-designer-surface" data-pwa-public-preview id="pwa-design-surface"><p class="pwa-muted">` + u.say("The live preview needs JavaScript. Your settings still save with the Save draft button.", "Canlı önizleme JavaScript gerektirir. Ayarlarınız Taslağı kaydet düğmesiyle yine de kaydedilir.") + `</p></div></div></div>`)
	u.w(`</div>`)
}

// nativeInstallSimulation is the labelled browser-window simulation shown in
// Browser installation mode (blueprint §8/§9: a simulation must never look like
// a verified result).
func (u *adminUI) nativeInstallSimulation(c config.Config) {
	u.w(`<figure class="pwa-native-sim" data-pwa-native-sim>`)
	u.w(`<figcaption class="pwa-site-preview-label">` + u.say("Simulation of the browser's install window", "Tarayıcının yükleme penceresi simülasyonu") + `</figcaption>`)
	u.w(`<div class="pwa-native-window"><div class="pwa-native-bar" aria-hidden="true"><span></span><span></span><span></span></div><div class="pwa-native-body">`)
	u.icon(c, "pwa-icon-64")
	u.w(`<div class="pwa-native-text"><strong>` + esc(c.Name) + `</strong>`)
	if host := siteHost(u.site); host != "" {
		u.w(`<span class="pwa-muted">` + esc(host) + `</span>`)
	}
	if strings.TrimSpace(c.Description) != "" {
		u.w(`<span>` + esc(c.Description) + `</span>`)
	}
	u.w(`</div>`)
	shots := 0
	u.w(`<div class="pwa-native-shots">`)
	for _, i := range c.Mobile {
		if shots >= 3 {
			break
		}
		if src := u.mediaURL(i); src != "" {
			u.w(`<img loading="lazy" alt="" src="` + esc(src) + `">`)
			shots++
		}
	}
	u.w(`</div>`)
	u.w(`<span class="button button-primary pwa-sim-action" aria-disabled="true">` + esc(u.installLabel(c)) + `</span>`)
	u.w(`</div></div><p class="pwa-muted">` + u.say("Your browser shows this window itself; it cannot be previewed exactly.", "Bu pencereyi tarayıcınız kendisi gösterir; tam olarak önizlenemez.") + `</p></figure>`)
}

// installLabel is the install button label, with the same fallback the public
// renderer uses.
func (u *adminUI) installLabel(c config.Config) string {
	if label := strings.TrimSpace(c.InstallLabel); label != "" {
		return label
	}
	return u.l("Install app", "Uygulamayı yükle")
}

// controlFieldName maps a validation path to the form field name it belongs to,
// so a field error can be rendered inline on the control that produced it.
func controlFieldName(field string) string {
	name := strings.ReplaceAll(field, "design.colors.", "design_")
	name = strings.ReplaceAll(name, "design.", "design_")
	if strings.HasPrefix(name, "design_benefits[") {
		if end := strings.Index(name, "]"); end > 0 {
			if index, err := strconv.Atoi(name[len("design_benefits["):end]); err == nil {
				return "design_benefit_" + strconv.Itoa(index+1)
			}
		}
	}
	return name
}
