package main

// Phase 5: the admin "QR code" tab (spec module 4).
//
// This file owns the server side of the QR module: the tab shell, the
// Studio-draft save path, the published-artifact panel and the DRAFT preview,
// which is produced by the same Go generator the publish path uses. The browser
// script (assets/js/admin-qr.js) only does the exports that must happen in the
// administrator's browser: SVG download (with the icon embedded as a data: URI
// when the logo is on), PNG rasterisation at the chosen size, clipboard copies
// and the live contrast feedback.
//
// Nothing in this file is reachable from a visitor request.

import (
	"encoding/json"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/studio"
)

// formQR maps the submitted QR controls to the stored shape. Every clean,
// default and limit check happens in internal/studio (Normalize / ValidateQR),
// so the server never trusts the browser.
func formQR(f map[string]string, current studio.QR) studio.QR {
	get := func(key string) string { return strings.TrimSpace(f[key]) }
	on := func(key string) bool { return f[key] == "1" || f[key] == "on" }
	q := current
	q.Enabled = on("qr_enabled")
	q.Target = get("qr_target")
	q.Level = get("qr_level")
	q.FG = get("qr_fg")
	q.BG = get("qr_bg")
	q.Logo = on("qr_logo")
	if v, err := strconv.Atoi(get("qr_size")); err == nil {
		q.Size = v
	} else {
		q.Size = -1 // reports the enum error instead of silently keeping a value
	}
	if v, err := strconv.Atoi(get("qr_margin")); err == nil {
		q.Margin = v
	} else {
		q.Margin = -1
	}
	return q
}

// qrFieldErrors filters the module errors down to the fields this tab owns.
func qrFieldErrors(errs []studio.FieldError) []studio.FieldError {
	out := make([]studio.FieldError, 0, len(errs))
	for _, e := range errs {
		if strings.HasPrefix(e.Field, "qr.") && !strings.HasPrefix(e.Field, "qr.generated.") {
			out = append(out, e)
		}
	}
	return out
}

// qrExportData is the non-executable JSON island the admin export script reads.
// It carries the PUBLISHED artifact only, so a draft can never be downloaded as
// if it were the live code. json.Marshal escapes <, > and &, so the payload
// cannot close the script element.
type qrExportData struct {
	SVG    string `json:"svg"`
	URL    string `json:"url"`
	Size   int    `json:"size"`
	Level  string `json:"level"`
	Margin int    `json:"margin"`
	Logo   bool   `json:"logo"`
	Icon   string `json:"icon"`
	Home   string `json:"home"`
}

// qrContrastText is the server-rendered contrast feedback. It uses exactly the
// numbers Validate uses, and assets/js/admin-qr.js recomputes them live.
func qrContrastText(q studio.QR) (text string, bad bool) {
	ratio, ok := studio.ContrastRatio(q.FG, q.BG)
	if !ok {
		return langs("Contrast cannot be computed for these colours.", "Bu renkler için kontrast hesaplanamıyor."), true
	}
	fgLum, _ := studio.Luminance(q.FG)
	bgLum, _ := studio.Luminance(q.BG)
	text = langs("Contrast ", "Kontrast ") + strconv.FormatFloat(ratio, 'f', 2, 64) + ":1"
	if ratio < studio.MinBodyContrast {
		return text + " · " + langs("needs at least 4.5:1.", "en az 4,5:1 olmalı."), true
	}
	if fgLum >= bgLum {
		return text + " · " + langs("the foreground must be darker than the background.", "ön plan arka plandan daha koyu olmalı."), true
	}
	return text + " · " + langs("passes 4.5:1.", "4,5:1 eşiğini geçiyor."), false
}

// qr renders the QR tab: settings, the published-artifact panel with the
// browser exports, and the server-rendered draft preview.
func (u *adminUI) qr(st studio.State, q studio.QR, issues []studio.FieldError, saved bool) {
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

	// Published artifact (live only). The exports below operate on this value.
	// A stale binding means the stored artifact is not served publicly, so it must
	// not be presented (or exported) as the published code (publication.go).
	stale := studioPublicationStale(st, u.published, u.site)
	var published *studio.Generated
	if !stale && st.Live != nil && st.Live.QR.Enabled {
		g := st.Live.QR.Generated
		if g.SVG != "" && len(studio.ValidateGenerated(g)) == 0 {
			published = &g
		}
	}

	// The draft preview uses the same Go generator as the publish path, with the
	// draft values of every module (so a disabled landing page shows the home
	// fallback exactly as a publish would).
	candidate := st.Draft
	candidate.QR = q
	previewSVG, previewURL, previewFallback, previewProblem := draftQRPreview(candidate, u.site)

	contrast, contrastBad := qrContrastText(q)

	u.w(`<div id="pwa-qr-admin" class="pwa-qr-admin" data-pwa-lang="` + u.l("en", "tr") + `">`)
	if saved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("QR code draft saved. Nothing is public until you publish.", "QR kod taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("QR code needs attention", "QR kodda düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range issues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	u.para("The QR code opens your app in a browser. It is generated on this server when you publish — never by a third-party service and never while a visitor is on the page — and it encodes the absolute address (website address plus the stored path), so moving the site to another address needs a new publish. The landing page shows the same code when its QR option is on.", "QR kod uygulamanızı tarayıcıda açar. Bir üçüncü taraf hizmet tarafından değil, siz yayımladığınızda bu sunucuda oluşturulur ve ziyaretçi sayfadayken asla oluşturulmaz; tam adresi (site adresi ve kayıtlı yol) kodlar, bu yüzden siteyi başka bir adrese taşımak yeni bir yayımlama gerektirir. Açılış sayfası, QR seçeneği açıksa aynı kodu gösterir.")

	u.w(`<div class="pwa-qr-layout"><section class="pwa-qr-controls" aria-label="` + u.say("QR code settings", "QR kod ayarları") + `">`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_qr_enabled" name="qr_enabled" value="1"` + checked(q.Enabled) + `> ` + u.say("Show a QR code", "QR kod göster") + `</label>`)

	field("qr.target", "qr_target", u.say("What the code opens", "Kodun açacağı yer"),
		u.say("The landing page needs to be published and enabled; otherwise the website home is encoded and a notice says so.", "Açılış sayfasının yayımlanmış ve açık olması gerekir; aksi halde web sitesi ana sayfası kodlanır ve bir uyarı bunu söyler."),
		// <option> needs "selected", not "checked": with "checked" the browser would
		// show the first option and a save would silently switch the target.
		`<select id="pwa_qr_target" name="qr_target"><option value="landing"`+isSelected(q.Target == "landing")+`>`+u.say("Landing page", "Açılış sayfası")+`</option><option value="home"`+isSelected(q.Target == "home")+`>`+u.say("Website home", "Web sitesi ana sayfası")+`</option></select>`)

	// RC.5 §18 D: the landing destination. The plugin holds no `posts:read`, so
	// the server cannot look the page up; it can only prove that the stored path is
	// a valid same-site path. The page itself is verified in the administrator's
	// browser by the Publish tab's live check, which blocks that tab's publish
	// control while the destination does not answer with the landing component.
	if q.Enabled && q.Target == "landing" {
		u.w(`<div class="pwa-alert pwa-quiet" role="note" id="pwa-qr-landing-note">`)
		if !candidate.Landing.Enabled {
			u.w(`<p>` + u.say("No landing page is enabled, so this code will encode the website home instead.", "Açılış sayfası açık olmadığı için bu kod bunun yerine web sitesi ana sayfasını kodlayacak.") + `</p>`)
		} else if target, err := qrAbsoluteURL(u.site, candidate.Landing.Path); err == nil && target != "" {
			u.w(`<p>` + u.say("This code opens ", "Bu kod şu adresi açar: ") + `<code>` + esc(target) + `</code>. ` + u.say("Whether that page exists, is published and really contains the landing component can only be checked in your browser: the Publish tab's live check follows the address and requires a normal response with the landing component, and it blocks publishing while that fails. The server checks the path only.", "O sayfanın var olup yayımlandığı ve açılış bileşenini gerçekten içerdiği yalnızca tarayıcınızda kontrol edilebilir: Yayımla sekmesindeki canlı kontrol adresi izler ve açılış bileşeniyle birlikte normal bir yanıt ister; bu sağlanmazsa yayımlamayı engeller. Sunucu yalnızca yolu kontrol eder.") + `</p>`)
			u.w(`<div class="pwa-toolbar">` + tabButton(5, u.l("Verify the landing page", "Açılış sayfasını doğrula")) + `</div>`)
		}
		u.w(`</div>`)
	}

	// Colour presets are a JS convenience over the two colour inputs below; they
	// are hidden without JavaScript so saving never depends on them.
	u.w(`<fieldset class="pwa-qr-colors"><legend>` + u.say("Colours", "Renkler") + `</legend>`)
	u.w(`<div class="pwa-qr-presets" hidden><span class="pwa-muted">` + u.say("Presets", "Hazır renkler") + `</span>`)
	for _, preset := range studio.QRPresets {
		u.w(`<button type="button" class="button pwa-qr-preset" data-pwa-qr-fg="` + preset.FG + `" data-pwa-qr-bg="` + preset.BG + `">` + esc(u.l(preset.Label, qrPresetTR(preset.ID))) + `</button>`)
	}
	u.w(`</div><div class="pwa-form-grid">`)
	field("qr.fg", "qr_fg", u.say("Code colour (foreground)", "Kod rengi (ön plan)"), "", `<input type="color" id="pwa_qr_fg" name="qr_fg" value="`+esc(safeColor(q.FG, "#000000"))+`">`)
	field("qr.bg", "qr_bg", u.say("Background colour", "Arka plan rengi"), "", `<input type="color" id="pwa_qr_bg" name="qr_bg" value="`+esc(safeColor(q.BG, "#ffffff"))+`">`)
	u.w(`</div>`)
	u.w(`<p class="pwa-muted` + map[bool]string{true: " pwa-field-error", false: ""}[contrastBad] + `" id="pwa-qr-contrast" role="status" aria-live="polite">` + esc(contrast) + `</p>`)
	u.w(`</fieldset>`)

	u.details(u.l("Advanced QR options", "Gelişmiş QR seçenekleri"))
	u.para("The defaults pass every common scanner. Change the error correction level only when you need more redundancy, and the quiet zone only for print production.", "Varsayılanlar yaygın tarayıcıların tümünden geçer. Hata düzeltme düzeyini yalnızca daha fazla yedeklilik gerekiyorsa, sessiz alanı yalnızca baskı üretimi için değiştirin.")
	field("qr.level", "qr_level", u.say("Error correction level", "Hata düzeltme düzeyi"),
		u.say("Higher levels survive more damage and printing faults but make the pattern denser and limit the URL length: L ~7 %, M ~15 %, Q ~25 %, H ~30 % recovery. M is a good default; a logo forces H.", "Yüksek düzeyler daha çok hasarı ve baskı hatasını tolere eder ancak deseni sıklaştırır ve adres uzunluğunu sınırlar: L ~%7, M ~%15, Q ~%25, H ~%30 kurtarma. Varsayılan M iyi bir seçimdir; logo H düzeyini zorunlu kılar."),
		`<select id="pwa_qr_level" name="qr_level">`+
			qrOptions([]struct{ v, label string }{
				{"L", u.l("L — smallest, ~7 % recovery", "L — en küçük, ~%7 kurtarma")},
				{"M", u.l("M — recommended, ~15 % recovery", "M — önerilen, ~%15 kurtarma")},
				{"Q", u.l("Q — robust, ~25 % recovery", "Q — dayanıklı, ~%25 kurtarma")},
				{"H", u.l("H — strongest, ~30 % recovery", "H — en güçlü, ~%30 kurtarma")},
			}, q.Level)+`</select>`)

	u.w(`<div class="pwa-form-grid">`)
	field("qr.size", "qr_size", u.say("PNG export size", "PNG dışa aktarma boyutu"),
		u.say("PNG downloads use this size. The SVG is scalable and stays sharp at any size.", "PNG indirmeleri bu boyutu kullanır. SVG ölçeklenebilir ve her boyutta net kalır."),
		`<select id="pwa_qr_size" name="qr_size">`+qrSizeOptions(q.Size)+`</select>`)
	field("qr.margin", "qr_margin", u.say("Quiet zone", "Sessiz alan"),
		u.say("Empty margin around the code in modules. 4 is the standard minimum; more space helps on printed material.", "Kodun çevresindeki boş alan (modül). 4 standart alt sınırdır; daha fazla alan basılı malzemede yardımcı olur."),
		`<select id="pwa_qr_margin" name="qr_margin">`+qrMarginOptions(q.Margin, u)+`</select>`)
	u.w(`</div>`)
	u.closeDetails()
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_qr_logo" name="qr_logo" value="1"` + checked(q.Logo) + `> ` + u.say("Reserve a square in the middle for the app icon", "Ortada uygulama simgesi için kare alan ayır") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("The icon is never stored inside the code. The published SVG leaves a centred square free (at most 20 % of the symbol, level H) and the icon is only drawn into it when you export, from your own site's published icon.", "Simge kodun içinde saklanmaz. Yayımlanan SVG ortada bir kareyi boş bırakır (sembolün en fazla %20’si, H düzeyi) ve simge yalnızca dışa aktarırken kendi sitenizin yayımlanmış simgesinden çizilir.") + `</p>`)
	u.w(`</section>`)

	// Draft preview: the same Go generator, draft values, clearly labelled.
	u.w(`<section class="pwa-qr-preview-pane" aria-label="` + u.say("QR draft preview", "QR taslak önizlemesi") + `">`)
	u.w(`<header class="pwa-qr-preview-head"><h3>` + u.say("Draft preview", "Taslak önizlemesi") + `</h3><p class="pwa-muted">` + u.say("Draft preview — publish to update the public QR.", "Taslak önizlemesi — herkese açık QR kodu güncellemek için yayımlayın.") + `</p></header>`)
	if previewProblem != "" {
		u.w(`<p class="pwa-field-error" role="alert">` + esc(previewProblem) + `</p>`)
	} else if !q.Enabled {
		u.w(`<p class="pwa-muted">` + u.say("The QR code is off, so nothing is generated.", "QR kod kapalı olduğu için hiçbir şey oluşturulmaz.") + `</p>`)
	} else {
		u.w(`<figure class="pwa-qr-preview" data-pwa-qr-preview="draft"><div class="pwa-qr-preview__image">` + previewSVG + `</div><figcaption>` + esc(previewURL) + `</figcaption></figure>`)
		if previewFallback {
			u.w(`<p class="pwa-alert pwa-warn" role="status">` + u.say("The landing page is disabled or not published, so this code would open the website home instead. Publish a landing page first, or choose “Website home”.", "Açılış sayfası kapalı veya yayımlanmamış olduğu için bu kod bunun yerine web sitesi ana sayfasını açar. Önce bir açılış sayfası yayımlayın veya “Web sitesi ana sayfası” seçin.") + `</p>`)
		}
	}
	u.w(`</section></div>`)

	// Published artifact + exports (the browser does the download/PNG work).
	u.w(`<h3 class="pwa-block-title">` + u.say("Published QR code", "Yayımlanan QR kod") + `</h3>`)
	if published == nil {
		if stale {
			u.w(`<p class="pwa-alert pwa-warn" role="status" id="pwa-qr-published">` + u.say("The Studio publication is incomplete, so no QR code is served publicly right now. Retry the Studio publication from Publish, or publish again.", "Studio yayını tamamlanmadığı için şu anda herkese açık bir QR kod sunulmuyor. Yayımla sekmesinden Studio yayınını yeniden deneyin veya yeniden yayımlayın.") + `</p>`)
		} else {
			u.w(`<p class="pwa-muted" id="pwa-qr-published">` + u.say("No QR code is published yet. Publish the Web App to create it.", "Henüz yayımlanmış bir QR kod yok. Oluşturmak için Web App’i yayımlayın.") + `</p>`)
		}
	} else {
		app := u.siteConfig
		if s, err := load(); err == nil && s.Live != nil {
			app = *s.Live
		}
		icon := landingIcon(app, u.site)
		data, _ := json.Marshal(qrExportData{
			SVG: published.SVG, URL: published.URL, Size: published.Size, Level: published.Level,
			Margin: published.Margin, Logo: published.Logo, Icon: icon, Home: published.Home,
		})
		u.w(`<script type="application/json" id="pwa-qr-data">` + string(data) + `</script>`)
		u.w(`<div class="pwa-qr-published" id="pwa-qr-published"><dl class="pwa-summary"><dt>` + u.say("Opens", "Açtığı adres") + `</dt><dd><code class="pwa-qr-url">` + esc(published.URL) + `</code></dd><dt>` + u.say("Level", "Düzey") + `</dt><dd>` + esc(published.Level) + `</dd><dt>` + u.say("Quiet zone", "Sessiz alan") + `</dt><dd>` + strconv.Itoa(published.Margin) + ` ` + u.say("modules", "modül") + `</dd><dt>` + u.say("Logo square", "Logo alanı") + `</dt><dd>` + map[bool]string{true: u.l("Reserved", "Ayrıldı"), false: u.l("None", "Yok")}[published.Logo] + `</dd></dl>`)
		if published.Fallback {
			u.w(`<p class="pwa-alert pwa-warn" role="status">` + u.say("The published QR code points at the website home because the landing page was disabled or not published when it was generated. Publish the landing page and the app again to point the code at it.", "Yayımlanan QR kod web sitesi ana sayfasını gösteriyor; oluşturulduğunda açılış sayfası kapalıydı veya yayımlanmamıştı. Kodu ona yöneltmek için açılış sayfasını ve uygulamayı yeniden yayımlayın.") + `</p>`)
		}
		current, _ := qrHomeURL(u.site)
		if published.Home != "" && strings.TrimRight(current, "/") != strings.TrimRight(published.Home, "/") {
			u.w(`<p class="pwa-alert pwa-warn" role="status">` + u.say("The site address changed since this code was generated (", "Site adresi bu kod oluşturulduğundan beri değişti (") + esc(published.Home) + u.say("). It still opens the old address: publish again to regenerate it.", "). Kod hâlâ eski adresi açıyor: yeniden oluşturmak için tekrar yayımlayın.") + `</p>`)
		}
		u.w(`<div class="pwa-toolbar"><button type="button" class="button" id="pwa-qr-download-svg" hidden>` + u.say("Download SVG", "SVG indir") + `</button><label class="pwa-qr-size-label" for="pwa-qr-png-size">` + u.say("PNG size", "PNG boyutu") + `</label><select id="pwa-qr-png-size">` + qrSizeOptions(published.Size) + `</select><button type="button" class="button" id="pwa-qr-download-png" hidden>` + u.say("Download PNG", "PNG indir") + `</button><button type="button" class="button" id="pwa-qr-copy-url" hidden>` + u.say("Copy URL", "Adresi kopyala") + `</button><button type="button" class="button" id="pwa-qr-copy-image" hidden style="display:none">` + u.say("Copy image", "Görseli kopyala") + `</button></div>`)
		u.w(`<p class="pwa-muted" id="pwa-qr-status" role="status" aria-live="polite"></p>`)
		u.w(`<p class="pwa-muted">` + u.say("Exports use the published code. With the logo reserved, the icon is fetched from your own site while you export and drawn into the square in this browser — the SVG never contains a remote reference.", "Dışa aktarmalar yayımlanan kodu kullanır. Logo alanı ayrıldığında simge dışa aktarma sırasında kendi sitenizden alınır ve bu tarayıcıda kareye çizilir — SVG hiçbir zaman uzak bir başvuru içermez.") + `</p>`)
		u.w(`</div>`)
	}
	u.w(`<h3 class="pwa-block-title">` + u.say("Put the code on a page", "Kodu bir sayfaya ekleyin") + `</h3>`)
	u.w(`<div class="pwa-placement"><strong>` + u.say("Pursae Editor", "Pursae Editör") + `</strong><p>` + u.say("Insert the Web App QR code block.", "Web App QR Kod bloğunu ekleyin.") + `</p><strong>` + u.say("Shortcode", "Kısa kod") + `</strong><div class="pwa-toolbar"><code id="pwa-qr-shortcode">[pursae_web_app_qr]</code><button type="button" class="button" id="pwa-qr-copy-shortcode" hidden>` + u.say("Copy", "Kopyala") + `</button><span id="pwa-qr-shortcode-status" role="status"></span></div><p class="pwa-muted">` + u.say("The landing page shows the code too when its QR option is enabled.", "Açılış sayfası, QR seçeneği açıksa kodu orada da gösterir.") + `</p></div>`)
	u.w(`</div>`)
}

// isSelected is the <option> attribute; isChecked (admin_designer.go) is for
// checkboxes and radios and is silently ignored on an option element.
func isSelected(v bool) string {
	if v {
		return " selected"
	}
	return ""
}

func qrOptions(choices []struct{ v, label string }, value string) string {
	var b strings.Builder
	found := false
	for _, option := range choices {
		attrs := ""
		if option.v == value {
			attrs = " selected"
			found = true
		}
		b.WriteString(`<option value="` + esc(option.v) + `"` + attrs + `>` + esc(option.label) + `</option>`)
	}
	if !found && value != "" {
		b.WriteString(`<option selected value="` + esc(value) + `">` + esc(value) + `</option>`)
	}
	return b.String()
}

func qrSizeOptions(value int) string {
	var b strings.Builder
	found := false
	for _, size := range studio.QRSizes {
		attrs := ""
		if size == value {
			attrs = " selected"
			found = true
		}
		b.WriteString(`<option value="` + strconv.Itoa(size) + `"` + attrs + `>` + strconv.Itoa(size) + ` × ` + strconv.Itoa(size) + ` px</option>`)
	}
	if !found {
		b.WriteString(`<option selected value="` + strconv.Itoa(studio.QRMinSize) + `">` + strconv.Itoa(studio.QRMinSize) + ` px</option>`)
	}
	return b.String()
}

func qrMarginOptions(value int, u *adminUI) string {
	var b strings.Builder
	found := false
	for modules := 4; modules <= 10; modules++ {
		attrs := ""
		if modules == value {
			attrs = " selected"
			found = true
		}
		label := strconv.Itoa(modules) + " " + u.l("modules", "modül")
		b.WriteString(`<option value="` + strconv.Itoa(modules) + `"` + attrs + `>` + esc(label) + `</option>`)
	}
	if !found {
		b.WriteString(`<option selected value="4">4</option>`)
	}
	return b.String()
}

// qrPresetTR is the Turkish label of a preset id. The preset table keeps one
// English label (it is stored data, not UI text), so the localisation lives here
// next to the tab that renders it.
func qrPresetTR(id string) string {
	switch id {
	case "black":
		return "Beyaz üzerine siyah"
	case "navy":
		return "Beyaz üzerine koyu mavi"
	case "forest":
		return "Beyaz üzerine koyu yeşil"
	case "warm":
		return "Açık sarı üzerine koyu yeşil"
	case "plum":
		return "Beyaz üzerine koyu mor"
	}
	return id
}
