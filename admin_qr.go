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

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/qr"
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
	q.PagePath = get("qr_page_path")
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

// qrDraftData is the non-executable island the draft download buttons read. It
// carries the server-rendered DRAFT code — produced by the same generator and
// the same qr.Verified gate as the published artifact — so a draft code can be
// downloaded without publishing anything and without a placeholder.
type qrDraftData struct {
	SVG      string `json:"svg"`
	URL      string `json:"url"`
	Size     int    `json:"size"`
	Level    string `json:"level"`
	Margin   int    `json:"margin"`
	Logo     bool   `json:"logo"`
	Fallback bool   `json:"fallback"`
	Icon     string `json:"icon"`
}

// qrScreen renders the QR code feature (blueprint §10). The right column is the
// shared Site Preview with the real, scannable draft code shown in place of the
// published one; the exports below operate on that same server-generated SVG.
func (u *adminUI) qrScreen(s config.State, st studio.State, v adminRender) {
	q := v.QR
	fieldErrors := map[string]studio.FieldError{}
	for _, e := range v.QRIssues {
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

	// Published artifact (live only). A stale binding means the stored artifact
	// is not served publicly, so it must not be presented as the published code.
	stale := studioPublicationStale(st, u.published, u.site)
	var published *studio.Generated
	if !stale && st.Live != nil && st.Live.QR.Enabled {
		g := st.Live.QR.Generated
		if g.SVG != "" && len(studio.ValidateGenerated(g)) == 0 && qr.Verified(g.SVG, g.URL, g.Level) {
			published = &g
		}
	}

	// Draft preview through the real generator + the same Verified gate. The
	// preview is generated as if the feature were on, so the administrator can
	// see and download the real code BEFORE deciding to enable it: nothing is
	// stored and nothing is published by this.
	candidate := st.Draft
	candidate.QR = q
	candidate.QR.Enabled = true
	var draft *studio.Generated
	previewProblem := ""
	if generated, err := generateQR(candidate, u.site); err != nil {
		previewProblem = qrProblem(err)
	} else if generated.SVG != "" {
		if qr.Verified(generated.SVG, generated.URL, generated.Level) {
			draft = &generated
		} else {
			previewProblem = u.l("The generated draft code could not be verified.", "Oluşturulan taslak kod doğrulanamadı.")
		}
	}

	contrast, contrastBad := qrContrastText(q)
	cycle := qrCycle(s, st, q, st.Draft.Landing, u.site)
	landingPublished := landingCycle(s, st, st.Draft.Landing, u.site).State == lifePublished
	payload, _ := json.Marshal(map[string]string{"feature": "qr", "css": pluginAssetURL("css/qr.css")})
	var draftSVG, draftURL string
	fallback := false
	if draft != nil {
		draftSVG, draftURL, fallback = draft.SVG, draft.URL, draft.Fallback
	}

	u.w(`<div id="pwa-qr-admin" class="pwa-qr-admin" data-pwa-lang="` + u.l("en", "tr") + `">`)
	if v.QRSaved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("QR code draft saved. Nothing is public until you publish.", "QR kod taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if len(v.QRIssues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("QR code needs attention", "QR kodda düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range v.QRIssues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
	_, _, purposeEN, purposeTR := u.shareFeatureTitle("qr")
	u.w(`<p class="pwa-purpose">` + esc(u.l(purposeEN, purposeTR)) + `</p>`)
	u.w(`<ul class="pwa-fact-row"><li>` + u.say("Optional", "İsteğe bağlı") + `</li><li>` + u.say("Generated on your server", "Sunucunuzda oluşturulur") + `</li><li>` + u.say("Opens your site or download page", "Sitenizi veya indirme sayfanızı açar") + `</li><li>` + u.say("No third-party service", "Üçüncü taraf hizmeti yok") + `</li></ul>`)

	u.shareEditorOpen("qr")
	u.w(`<label class="pwa-toggle-row"><input type="checkbox" id="pwa_qr_enabled" name="qr_enabled" value="1"` + checked(q.Enabled) + `> <span>` + u.say("Use a QR code", "QR kod kullan") + `</span></label>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("Destination", "Hedef") + `</h3>`)
	u.w(`<fieldset class="pwa-destination-cards"><legend class="pwa-sr-only">` + u.say("What the QR code opens", "QR kodun açacağı yer") + `</legend>`)
	// My website.
	u.w(`<label class="pwa-choice-card"><input type="radio" name="qr_target" value="home"` + isChecked(q.Target != "landing" && q.Target != "page") + `><span class="pwa-choice-text"><strong>` + u.say("My website", "Web sitem") + `</strong><span>` + u.say("Opens your home page.", "Ana sayfanızı açar.") + `</span></span></label>`)
	// My app download page: recommended only when it is verified published.
	u.w(`<label class="pwa-choice-card"><input type="radio" name="qr_target" value="landing"` + isChecked(q.Target == "landing") + `><span class="pwa-choice-text"><strong>` + u.say("My app download page", "Uygulama indirme sayfam") + ` `)
	if landingPublished {
		u.w(`<span class="pwa-pill pwa-ok">` + u.say("Recommended", "Önerilen") + `</span>`)
	} else {
		u.w(`<span class="pwa-pill pwa-warn">` + u.say("Publish the page first", "Önce sayfayı yayımlayın") + `</span>`)
	}
	u.w(`</strong><span>`)
	if landingPublished {
		u.w(esc(u.say("Opens your published app download page.", "Yayımlanmış uygulama indirme sayfanızı açar.")))
	} else {
		u.w(esc(u.say("The download page is not verified published yet, so visitors may not reach the address this code opens. The fallback is explained below before you download anything.", "İndirme sayfasının yayımlandığı henüz doğrulanmadı, bu yüzden ziyaretçiler bu kodun açtığı adrese ulaşamayabilir. Geri dönüş, indirmeden önce aşağıda açıklanır.")))
	}
	u.w(`</span></span></label>`)
	// Another validated public page on this site (RC.5 spec §14). The stored path
	// is the same-site path; the page picker only fills it from the
	// administrator's own pages, and the browser checks the address answers
	// before a publish is allowed (Publish → Live website check).
	u.w(`<label class="pwa-choice-card"><input type="radio" name="qr_target" value="page"` + isChecked(q.Target == "page") + `><span class="pwa-choice-text"><strong>` + u.say("Another page on my site", "Sitemdeki başka bir sayfa") + `</strong><span>` + u.say("Opens a page you published on this site.", "Bu sitede yayımladığınız bir sayfayı açar.") + `</span></span></label>`)
	u.w(`</fieldset>`)
	u.w(`<div class="pwa-qr-page-target" data-pwa-qr-page-target><label for="pwa_qr_page_path">` + u.say("Page address", "Sayfa adresi") + `</label><input type="text" id="pwa_qr_page_path" name="qr_page_path" inputmode="url" autocomplete="off" spellcheck="false" value="` + esc(q.PagePath) + `" placeholder="/contact/" aria-describedby="help_qr_page_path"><p class="pwa-muted" id="help_qr_page_path">` + u.say("A same-site path that starts with /. Your browser verifies that the page answers normally, without a redirect, before this code can be published.", "\u002f ile başlayan site içi bir yol. Bu kod yayımlanabilmeden önce tarayıcınız sayfanın yönlendirme olmadan normal yanıt verdiğini doğrular.") + `</p><label for="pwa-qr-target-page">` + u.say("Pick one of your pages", "Sayfalarınızdan birini seçin") + `</label><select id="pwa-qr-target-page" data-pwa-qr-target-page><option value="">` + u.say("Loading your pages…", "Sayfalarınız yükleniyor…") + `</option></select><p class="pwa-muted" id="pwa-qr-page-status" role="status" aria-live="polite"></p></div>`)
	// A stored path that cannot be encoded is reported by Validate (the field
	// error above) and the preview below says the code was not generated: the
	// server never falls back to a different address for this target.
	u.w(`<p class="pwa-muted">` + u.say("The plugin encodes a same-site address only. A code never points at an unpublished page.", "Eklenti yalnızca site içi bir adres kodlar. Kod hiçbir zaman yayımlanmamış bir sayfayı göstermez.") + `</p>`)
	u.w(`<input type="hidden" name="qr_target" value="home" disabled>`)

	// Style: presets + custom colours, with the contrast guard.
	u.w(`<fieldset class="pwa-qr-colors"><legend>` + u.say("Style", "Stil") + `</legend>`)
	u.w(`<div class="pwa-qr-presets" hidden><span class="pwa-muted">` + u.say("Presets", "Hazır renkler") + `</span>`)
	for _, preset := range studio.QRPresets {
		u.w(`<button type="button" class="button pwa-qr-preset" data-pwa-qr-fg="` + preset.FG + `" data-pwa-qr-bg="` + preset.BG + `">` + esc(u.l(preset.Label, qrPresetTR(preset.ID))) + `</button>`)
	}
	u.w(`</div><div class="pwa-form-grid">`)
	field("qr.fg", "qr_fg", u.say("Code colour", "Kod rengi"), "", `<input type="color" id="pwa_qr_fg" name="qr_fg" value="`+esc(safeColor(q.FG, "#000000"))+`">`)
	field("qr.bg", "qr_bg", u.say("Background colour", "Arka plan rengi"), "", `<input type="color" id="pwa_qr_bg" name="qr_bg" value="`+esc(safeColor(q.BG, "#ffffff"))+`">`)
	u.w(`</div>`)
	u.w(`<p class="pwa-muted` + map[bool]string{true: " pwa-field-error", false: ""}[contrastBad] + `" id="pwa-qr-contrast" role="status" aria-live="polite">` + esc(contrast) + `</p>`)
	u.w(`</fieldset>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa_qr_logo" name="qr_logo" value="1"` + checked(q.Logo) + `> ` + u.say("App icon in the middle", "Ortada uygulama simgesi") + `</label>`)
	u.w(`<p class="pwa-muted">` + u.say("The icon is never stored inside the code. It is drawn into a reserved square when you export, from your own site's published icon.", "Simge kodun içinde saklanmaz. Dışa aktarırken kendi sitenizin yayımlanmış simgesinden ayrılmış kareye çizilir.") + `</p>`)

	u.details(u.l("Advanced QR options", "Gelişmiş QR seçenekleri"))
	field("qr.level", "qr_level", u.say("Error correction level", "Hata düzeltme düzeyi"),
		u.say("Higher levels survive more damage but make the pattern denser. M is a good default; a logo forces H.", "Yüksek düzeyler daha çok hasara dayanır ama deseni sıklaştırır. M iyi bir varsayılandır; logo H düzeyini zorunlu kılar."),
		`<select id="pwa_qr_level" name="qr_level">`+
			qrOptions([]struct{ v, label string }{
				{"L", u.l("L — smallest, ~7 % recovery", "L — en küçük, ~%7 kurtarma")},
				{"M", u.l("M — recommended, ~15 % recovery", "M — önerilen, ~%15 kurtarma")},
				{"Q", u.l("Q — robust, ~25 % recovery", "Q — dayanıklı, ~%25 kurtarma")},
				{"H", u.l("H — strongest, ~30 % recovery", "H — en güçlü, ~%30 kurtarma")},
			}, q.Level)+`</select>`)
	u.w(`<div class="pwa-form-grid">`)
	field("qr.size", "qr_size", u.say("PNG export size", "PNG dışa aktarma boyutu"),
		u.say("PNG downloads use this size. The SVG is scalable.", "PNG indirmeleri bu boyutu kullanır. SVG ölçeklenebilir."),
		`<select id="pwa_qr_size" name="qr_size">`+qrSizeOptions(q.Size)+`</select>`)
	field("qr.margin", "qr_margin", u.say("Quiet zone", "Sessiz alan"),
		u.say("Empty margin around the code in modules. 4 is the standard minimum.", "Kodun çevresindeki boş alan (modül). 4 standart alt sınırdır."),
		`<select id="pwa_qr_margin" name="qr_margin">`+qrMarginOptions(q.Margin, u)+`</select>`)
	u.w(`</div>`)
	u.closeDetails()

	// Lifecycle + draft exports.
	u.w(`<h3 class="pwa-block-title">` + u.say("The code", "Kod") + `</h3>`)
	u.lifecycleLine(cycle, "pwa-qr-lifecycle", ``)
	if draft == nil {
		u.w(`<p class="pwa-field-error" role="alert">` + esc(previewProblem) + `</p>`)
	} else {
		if !q.Enabled {
			u.w(`<p class="pwa-alert pwa-quiet" role="status">` + u.say("This is a preview: the QR code is off, so nothing is generated or placed on your site yet. Turn it on and save to create it.", "Bu bir önizleme: QR kod kapalı olduğu için henüz sitenizde hiçbir şey oluşturulmaz veya yerleştirilmez. Oluşturmak için açıp kaydedin.") + `</p>`)
		}
		landingTargetUnpublished := q.Target == "landing" && !landingPublished
		if fallback || landingTargetUnpublished {
			u.w(`<p class="pwa-alert pwa-warn" role="status" id="pwa-qr-draft-fallback">` + u.say("The app download page is not verified published yet, so this draft code opens an address visitors may not reach yet. Publish the download page first if you want the code to open it. The code below is still real and scannable; it is not a placeholder.", "Uygulama indirme sayfasının yayımlandığı henüz doğrulanmadı; bu taslak kod ziyaretçilerin henüz ulaşamayacağı bir adresi açabilir. Kodun o sayfayı açmasını istiyorsanız önce indirme sayfasını yayımlayın. Aşağıdaki kod yine de gerçek ve okutulabilir; yer tutucu değildir.") + `</p>`)
		}
		u.w(`<figure class="pwa-qr-draft" data-pwa-qr-preview="draft"><div class="pwa-qr-draft__image">` + draft.SVG + `</div><figcaption><strong>` + u.say("Draft — not on your site yet", "Taslak — henüz sitenizde değil") + `</strong><code class="pwa-qr-url">` + esc(draftURL) + `</code></figcaption></figure>`)
		island, _ := json.Marshal(qrDraftData{SVG: draftSVG, URL: draftURL, Size: draft.Size, Level: draft.Level, Margin: draft.Margin, Logo: draft.Logo, Fallback: fallback, Icon: landingIcon(u.siteConfig, u.site)})
		u.w(`<script type="application/json" id="pwa-qr-draft-data">` + string(island) + `</script>`)
		u.w(`<div class="pwa-toolbar pwa-qr-draft-actions"><button type="button" class="button button-primary" id="pwa-qr-draft-download-png" data-pwa-qr-draft-download="png">` + u.say("Download PNG", "PNG indir") + `</button><button type="button" class="button" id="pwa-qr-draft-download-svg" data-pwa-qr-draft-download="svg">` + u.say("Download SVG", "SVG indir") + `</button><button type="button" class="button" id="pwa-qr-draft-copy-url" data-pwa-qr-draft-copy>` + u.say("Copy link", "Bağlantıyı kopyala") + `</button></div>`)
		u.w(`<p class="pwa-muted" id="pwa-qr-draft-status" role="status" aria-live="polite"></p>`)
		u.w(`<p class="pwa-muted">` + u.say("Creating a QR code does not put it on your site by itself.", "QR kod oluşturmak onu kendi başına sitenize yerleştirmez.") + `</p>`)
	}

	// Published artifact + exports (the same ids the earlier harness used).
	u.w(`<h3 class="pwa-block-title">` + u.say("Published QR code", "Yayımlanan QR kod") + `</h3>`)
	if published == nil {
		if stale {
			u.w(`<p class="pwa-alert pwa-warn" role="status" id="pwa-qr-published">` + u.say("The Studio publication is incomplete, so no QR code is served publicly right now. Retry the Studio publication from Overview, or publish again.", "Studio yayını tamamlanmadığı için şu anda herkese açık bir QR kod sunulmuyor. Genel bakıştan Studio yayınını yeniden deneyin veya yeniden yayımlayın.") + `</p>`)
		} else {
			u.w(`<p class="pwa-muted" id="pwa-qr-published">` + u.say("No QR code is published yet. Publish the app to create it.", "Henüz yayımlanmış bir QR kod yok. Oluşturmak için uygulamayı yayımlayın.") + `</p>`)
		}
	} else {
		icon := landingIcon(u.siteConfig, u.site)
		data, _ := json.Marshal(qrExportData{
			SVG: published.SVG, URL: published.URL, Size: published.Size, Level: published.Level,
			Margin: published.Margin, Logo: published.Logo, Icon: icon, Home: published.Home,
		})
		u.w(`<script type="application/json" id="pwa-qr-data">` + string(data) + `</script>`)
		// S1: the published code is a one-line status, not a second download group.
		// The draft group above is the primary one; a download for the published
		// code only appears when the published pattern is actually DIFFERENT from
		// the draft (the generator is deterministic, so comparing the SVG is exact).
		u.w(`<p class="pwa-qr-published-line" id="pwa-qr-published"><strong>` + u.say("Your site shows:", "Siteniz şunu gösteriyor:") + `</strong> <code class="pwa-qr-url">` + esc(published.URL) + `</code> · ` + u.say("Level", "Düzey") + ` ` + esc(published.Level) + `</p>`)
		if published.Fallback {
			u.w(`<p class="pwa-alert pwa-warn" role="status">` + u.say("The published QR code points at the website home because the download page was disabled or not published when it was generated. Publish the download page and the app again to point the code at it.", "Yayımlanan QR kod web sitesi ana sayfasını gösteriyor; oluşturulduğunda indirme sayfası kapalıydı veya yayımlanmamıştı. Kodu ona yöneltmek için indirme sayfasını ve uygulamayı yeniden yayımlayın.") + `</p>`)
		}
		if draft == nil || published.SVG != draftSVG {
			u.w(`<details class="pwa-menu pwa-qr-published-download" id="pwa-qr-published-download"><summary class="button pwa-menu-summary">` + u.say("Download published code", "Yayımlanan kodu indir") + `</summary><div class="pwa-menu-list"><p class="pwa-muted">` + u.say("The code on your site differs from the draft above, so it is offered separately.", "Sitenizdeki kod yukarıdaki taslaktan farklı olduğu için ayrıca sunuluyor.") + `</p><div class="pwa-toolbar"><button type="button" class="button" id="pwa-qr-download-svg" hidden>` + u.say("Download SVG", "SVG indir") + `</button><label class="pwa-qr-size-label" for="pwa-qr-png-size">` + u.say("PNG size", "PNG boyutu") + `</label><select id="pwa-qr-png-size">` + qrSizeOptions(published.Size) + `</select><button type="button" class="button" id="pwa-qr-download-png" hidden>` + u.say("Download PNG", "PNG indir") + `</button><button type="button" class="button" id="pwa-qr-copy-url" hidden>` + u.say("Copy link", "Bağlantıyı kopyala") + `</button><button type="button" class="button" id="pwa-qr-copy-image" hidden style="display:none">` + u.say("Copy image", "Görseli kopyala") + `</button></div></div></details>`)
		}
		u.w(`<p class="pwa-muted" id="pwa-qr-status" role="status" aria-live="polite"></p>`)
	}

	// Place it on the site: four ways, with the explicit, confirmed insert.
	u.w(`<h3 class="pwa-block-title">` + u.say("Show this QR code on my website", "Bu QR kodu sitemde göster") + `</h3>`)
	u.w(`<p class="pwa-muted">` + u.say("Creating a QR code does not put it on your site by itself. Choose one of these.", "QR kod oluşturmak onu kendi başına sitenize yerleştirmez. Bunlardan birini seçin.") + `</p>`)
	u.w(`<ul class="pwa-placement-list">`)
	u.w(`<li><strong>` + u.say("On the app download page", "Uygulama indirme sayfasında") + `</strong><p>` + u.say("Turn on “Show the published QR code on this page” there.", "Orada “Yayımlanmış QR kodu bu sayfada göster” seçeneğini açın.") + `</p>` + controlButton("pwa_tab", "share:landing", u.say("Open the download page settings", "İndirme sayfası ayarlarını aç"), "button", "") + `</li>`)
	u.w(`<li><strong>` + u.say("Inside a page", "Bir sayfanın içinde") + `</strong><div class="pwa-page-insert"><label for="pwa-add-qr-page" class="pwa-sr-only">` + u.say("Page", "Sayfa") + `</label><select id="pwa-add-qr-page" data-pwa-qr-page><option value="">` + u.say("Loading your pages…", "Sayfalarınız yükleniyor…") + `</option></select><button type="button" class="button" id="pwa-add-qr-preview" data-pwa-qr-page-preview>` + u.say("Preview", "Önizle") + `</button><button type="button" class="button" id="pwa-add-qr-confirm" data-pwa-qr-page-insert>` + u.say("Add QR code to page", "QR kodu sayfaya ekle") + `</button><p class="pwa-muted" id="pwa-add-qr-status" data-pwa-qr-page-status role="status" aria-live="polite"></p></div></li>`)
	u.w(`<li><strong>` + u.say("Editor block", "Editör bloğu") + `</strong><p>` + u.say("Insert the Web App QR Code block in the editor.", "Editörde Web App QR Kod bloğunu ekleyin.") + `</p></li>`)
	u.w(`<li><strong>` + u.say("Shortcode", "Kısa kod") + `</strong><div class="pwa-toolbar"><code id="pwa-qr-shortcode">[pursae_web_app_qr]</code><button type="button" class="button" id="pwa-qr-copy-shortcode" hidden>` + u.say("Copy", "Kopyala") + `</button><span id="pwa-qr-shortcode-status" role="status"></span></div></li>`)
	u.w(`</ul>`)

	u.shareEditorMiddle("qr")
	u.sharePreview("qr", st, u.siteConfig, "", string(payload))
	if draft != nil {
		u.w(`<template id="pwa-qr-draft-node"><figure class="pwa-qr"><div class="pwa-qr__image">` + draft.SVG + `</div><figcaption class="pwa-qr__caption">` + esc(u.say("Scan this code to open the app", "Uygulamayı açmak için bu kodu okutun")) + ` <code class="pwa-qr__url">` + esc(draftURL) + `</code></figcaption></figure></template>`)
	}
	u.shareEditorClose()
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
