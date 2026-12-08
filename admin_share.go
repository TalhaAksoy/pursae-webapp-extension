package main

// RC.5 phase 5: Share & Promote (blueprint §10).
//
// The destination has three features — App download page, QR code and Install
// banner. The landing view is a compact three-row summary plus the segmented
// switch; every feature screen is the same sticky two-column editor as the App
// and Installation screens: controls on the left, the shared Site Preview on
// the right. A feature that is off shows a compact "Off" summary and a single
// Set up action instead of every setting.
//
// The lifecycle state of each feature is computed here (server facts) and then
// refined in the administrator's browser by the phase-1 landing destination
// check (assets/js/admin-live-check.js rules, shared through
// assets/js/share-lib.js). The server holds no `posts:read`, so it never
// claims that a page exists.

import (
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// Lifecycle state identifiers. They are the single vocabulary of the state
// line, the summary pill and the browser refinement (assets/js/share-lib.js).
const (
	lifeOff             = "off"
	lifeNotCreated      = "not-created"
	lifeDraft           = "draft"
	lifePublished       = "published"
	lifeMissing         = "missing"
	lifeTaken           = "taken"
	lifeLacksComponent  = "lacks-component"
	lifeNeedsAttention  = "needs-attention"
	lifeTurnedOffDraft  = "turned-off-in-draft"
	lifeUnverifiedDraft = "draft"
)

// lifecycle is one feature's real state: the enumerated state, its label, the
// optional "Needs attention: <reason>" detail and what the state line should
// offer next.
type lifecycle struct {
	State string
	Kind  string
	// Label is the short state name ("Off", "Draft page", …).
	LabelEN, LabelTR string
	// Detail is one sentence; empty for a clean state.
	DetailEN, DetailTR string
	// Attention is the plain "Needs attention: …" reason, or "".
	AttentionEN, AttentionTR string
	// URL is the absolute address of a known page (published states only).
	URL string
	// Verify marks a state the browser must confirm (the server cannot look a
	// page up): the state line renders as a claim plus a pending check.
	Verify bool
}

func (l lifecycle) kind() string {
	if l.Kind != "" {
		return l.Kind
	}
	switch l.State {
	case lifeOff, lifeNotCreated:
		return "quiet"
	case lifePublished:
		return "ok"
	case lifeMissing, lifeTaken, lifeLacksComponent, lifeNeedsAttention:
		return "warn"
	}
	return "warn"
}

func (l lifecycle) needsAttention(loc translator) string {
	if loc("en", "tr") == "tr" {
		return l.AttentionTR
	}
	return l.AttentionEN
}

func (l lifecycle) label(loc translator) string {
	if loc("en", "tr") == "tr" {
		return l.LabelTR
	}
	return l.LabelEN
}

func (l lifecycle) detail(loc translator) string {
	if loc("en", "tr") == "tr" {
		return l.DetailTR
	}
	return l.DetailEN
}

// landingCycle computes the App download page state from server facts only.
// The Published claim is always marked Verify: only the administrator's browser
// can see whether the page answers with the landing component.
func landingCycle(s config.State, st studio.State, landingSection studio.Landing, site string) lifecycle {
	valid := len(studio.ValidateLanding(landingSection, site)) == 0
	if !landingSection.Enabled {
		liveOn := st.Live != nil && st.Live.Landing.Enabled
		if s.Live != nil && liveOn {
			return lifecycle{
				State: lifeTurnedOffDraft, Kind: "warn",
				LabelEN: "Turned off in draft", LabelTR: "Taslakta kapatıldı",
				DetailEN:    "Your published download page stays on the site until you publish this change.",
				DetailTR:    "Siz bu değişikliği yayımlayana kadar yayımdaki indirme sayfanız sitede kalır.",
				AttentionEN: "the feature is off in the draft.",
				AttentionTR: "özellik taslakta kapalı.",
			}
		}
		return lifecycle{
			State: lifeOff, Kind: "quiet",
			LabelEN: "Off", LabelTR: "Kapalı",
			DetailEN: "No download page is set up. Nothing is added to your site.",
			DetailTR: "Tanımlı bir indirme sayfası yok. Sitenize hiçbir şey eklenmez.",
		}
	}
	path := strings.TrimSpace(landingSection.Path)
	// The stored default is "/", which is not a download page: the state line
	// must not claim a page exists before one was created or connected.
	if path == "" || path == "/" {
		return lifecycle{
			State: lifeNotCreated, Kind: "quiet",
			LabelEN: "Not created", LabelTR: "Oluşturulmadı",
			DetailEN: "Choose an address, then create the page or connect an existing one.",
			DetailTR: "Bir adres seçin, sonra sayfayı oluşturun veya var olan bir sayfayı bağlayın.",
		}
	}
	published := s.Live != nil && st.Live != nil && st.Live.Landing.Enabled &&
		strings.TrimSpace(st.Live.Landing.Path) == path && valid
	if published {
		return lifecycle{
			State: lifePublished, Kind: "ok",
			LabelEN: "Published", LabelTR: "Yayında",
			DetailEN: "This page is part of your published app. The browser check confirms it below.",
			DetailTR: "Bu sayfa yayımlanan uygulamanızın parçası. Tarayıcı kontrolü bunu aşağıda doğrular.",
			URL:      landingPageURL(site, path), Verify: true,
		}
	}
	return lifecycle{
		State: lifeDraft, Kind: "warn",
		LabelEN: "Draft page", LabelTR: "Taslak sayfa",
		DetailEN: "The address is saved in the draft. Publish the page and the app to make it public.",
		DetailTR: "Adres taslakta kayıtlı. Herkese açık yapmak için sayfayı ve uygulamayı yayımlayın.",
		URL:      landingPageURL(site, path),
	}
}

// qrCycle computes the QR code state. "Needs attention" is the honest state
// when the chosen destination cannot be published yet: the generator falls back
// to the website home and the screen says so before anything is downloaded.
func qrCycle(s config.State, st studio.State, q studio.QR, landingSection studio.Landing, site string) lifecycle {
	if !q.Enabled {
		if s.Live != nil && st.Live != nil && st.Live.QR.Enabled {
			return lifecycle{State: lifeTurnedOffDraft, Kind: "warn",
				LabelEN: "Turned off in draft", LabelTR: "Taslakta kapatıldı",
				DetailEN:    "The published QR code stays available until you publish this change.",
				DetailTR:    "Siz bu değişikliği yayımlayana kadar yayımdaki QR kod kullanılabilir kalır.",
				AttentionEN: "the QR code is off in the draft.", AttentionTR: "QR kod taslakta kapalı."}
		}
		return lifecycle{State: lifeOff, Kind: "quiet",
			LabelEN: "Off", LabelTR: "Kapalı",
			DetailEN: "No QR code is generated.",
			DetailTR: "Hiçbir QR kod oluşturulmaz."}
	}
	candidate := st.Draft
	candidate.QR = q
	g, err := generateQR(candidate, site)
	if err != nil {
		return lifecycle{State: lifeNeedsAttention, Kind: "warn",
			LabelEN: "Needs attention", LabelTR: "Dikkat gerekiyor",
			AttentionEN: qrProblem(err), AttentionTR: qrProblem(err)}
	}
	// The server knows the landing section is enabled and valid, but not whether
	// the page was published. The lifecycle only claims "Ready to publish" when
	// the check can pass; otherwise the fallback is explained before download.
	landing := landingCycle(s, st, landingSection, site)
	if q.Target == "landing" && landing.State != lifePublished {
		return lifecycle{State: lifeNeedsAttention, Kind: "warn",
			LabelEN: "Needs attention", LabelTR: "Dikkat gerekiyor",
			AttentionEN: "the app download page is not verified published yet, so the code may open your website home instead.",
			AttentionTR: "uygulama indirme sayfasının yayımlandığı henüz doğrulanmadı, bu yüzden kod bunun yerine sitenizin ana sayfasını açabilir.",
			DetailEN:    "The draft code below encodes " + g.URL + ".", DetailTR: "Aşağıdaki taslak kod şunu kodlar: " + g.URL, URL: g.URL}
	}
	if g.Fallback {
		return lifecycle{State: lifeNeedsAttention, Kind: "warn",
			LabelEN: "Needs attention", LabelTR: "Dikkat gerekiyor",
			AttentionEN: "the app download page is not published yet, so the code would open your website home instead.",
			AttentionTR: "uygulama indirme sayfası henüz yayımlanmadı, bu yüzden kod bunun yerine sitenizin ana sayfasını açar.",
			DetailEN:    "The draft code below encodes " + g.URL + ".", DetailTR: "Aşağıdaki taslak kod şunu kodlar: " + g.URL, URL: g.URL}
	}
	liveSame := s.Live != nil && st.Live != nil && st.Live.QR.Enabled &&
		st.Live.QR.Generated.URL == g.URL && st.Live.QR.Generated.Level == g.Level
	if liveSame {
		return lifecycle{State: lifePublished, Kind: "ok",
			LabelEN: "Published", LabelTR: "Yayında",
			DetailEN: "The public code opens " + g.URL + ".",
			DetailTR: "Herkese açık kod şu adresi açar: " + g.URL, URL: g.URL}
	}
	return lifecycle{State: lifeDraft, Kind: "warn",
		LabelEN: "Draft", LabelTR: "Taslak",
		DetailEN: "The code below is a draft. Publish it to place it on your site.",
		DetailTR: "Aşağıdaki kod bir taslak. Sitenize yerleştirmek için yayımlayın.", URL: g.URL}
}

// promotionCycle computes the Install banner state.
func promotionCycle(s config.State, st studio.State, p studio.Promotion) lifecycle {
	if !p.Enabled {
		if s.Live != nil && st.Live != nil && st.Live.Promotion.Enabled {
			return lifecycle{State: lifeTurnedOffDraft, Kind: "warn",
				LabelEN: "Turned off in draft", LabelTR: "Taslakta kapatıldı",
				DetailEN:    "Visitors still see the published invitation until you publish this change.",
				DetailTR:    "Siz bu değişikliği yayımlayana kadar ziyaretçiler yayımdaki daveti görmeye devam eder.",
				AttentionEN: "the banner is off in the draft.", AttentionTR: "banner taslakta kapalı."}
		}
		return lifecycle{State: lifeOff, Kind: "quiet",
			LabelEN: "Off", LabelTR: "Kapalı",
			DetailEN: "No invitation is shown to visitors.",
			DetailTR: "Ziyaretçilere hiçbir davet gösterilmez."}
	}
	if errs := studio.ValidatePromotion(p); len(errs) > 0 {
		return lifecycle{State: lifeNeedsAttention, Kind: "warn",
			LabelEN: "Needs attention", LabelTR: "Dikkat gerekiyor",
			AttentionEN: errs[0].EN, AttentionTR: errs[0].TR}
	}
	liveSame := s.Live != nil && st.Live != nil && st.Live.Promotion.Enabled &&
		st.Live.Promotion.Placement == p.Placement && st.Live.Promotion.Message == p.Message &&
		st.Live.Promotion.DelayS == p.DelayS && st.Live.Promotion.MinPageviews == p.MinPageviews &&
		st.Live.Promotion.MinVisits == p.MinVisits && st.Live.Promotion.OnlyNative == p.OnlyNative
	if liveSame {
		return lifecycle{State: lifePublished, Kind: "ok",
			LabelEN: "Published", LabelTR: "Yayında",
			DetailEN: "Visitors see the invitation " + placementPhraseEN(p.Placement) + ".",
			DetailTR: "Ziyaretçiler daveti şurada görür: " + placementNameTR(p.Placement) + "."}
	}
	return lifecycle{State: lifeDraft, Kind: "warn",
		LabelEN: "Draft", LabelTR: "Taslak",
		DetailEN: "The invitation is a draft. Publish the app to show it to visitors.",
		DetailTR: "Davet bir taslak. Ziyaretçilere göstermek için uygulamayı yayımlayın."}
}

func placementPhraseEN(p string) string {
	switch p {
	case "top":
		return "at the top of the page"
	case "floating":
		return "as a floating button in the corner"
	case "inline":
		return "as a card where you place it"
	case "sheet":
		return "in a bottom sheet on phones"
	}
	return "at the bottom of the page"
}

// ---------------------------------------------------------------- timing ---

// timingPreset is one "When to show" preset. Each maps onto existing rule
// fields only (no new stored value): delay, page views, visits and the native
// flag. "custom" keeps whatever the Advanced fields hold.
type timingPreset struct {
	ID           string
	LabelEN      string
	LabelTR      string
	DetailEN     string
	DetailTR     string
	DelayS       int
	MinPageviews int
	MinVisits    int
	OnlyNative   bool
}

var timingPresets = []timingPreset{
	{"seconds", "After a few seconds", "Birkaç saniye sonra",
		"Show once the page has been open for 5 seconds.", "Sayfa 5 saniye açık kaldığında göster.",
		5, 0, 0, false},
	{"pages", "After a few pages", "Birkaç sayfadan sonra",
		"Show after the visitor has seen 2 pages in this browser.", "Ziyaretçi bu tarayıcıda 2 sayfa gördükten sonra göster.",
		3, 2, 0, false},
	{"return", "On a return visit", "Geri dönen ziyarette",
		"Show on the visitor's second visit, not the first.", "Ziyaretçinin ilk değil, ikinci ziyaretinde göster.",
		0, 0, 2, false},
	{"native", "Only when the browser can install", "Yalnızca tarayıcı yükleyebiliyorsa",
		"Show only where the browser offers its own install prompt.", "Yalnızca tarayıcı kendi yükleme istemini sunduğunda göster.",
		5, 0, 0, true},
}

// timingValue returns the preset a stored rule set matches, or "custom".
func timingValue(p studio.Promotion) string {
	for _, preset := range timingPresets {
		if p.DelayS == preset.DelayS && p.MinPageviews == preset.MinPageviews &&
			p.MinVisits == preset.MinVisits && p.OnlyNative == preset.OnlyNative {
			return preset.ID
		}
	}
	return "custom"
}

// timingPresetFor returns a preset by id.
func timingPresetFor(id string) (timingPreset, bool) {
	for _, preset := range timingPresets {
		if preset.ID == id {
			return preset, true
		}
	}
	return timingPreset{}, false
}

// applyTimingPreset replaces the rule fields a preset owns. "custom" (or an
// unknown value) keeps the submitted numbers.
func applyTimingPreset(p studio.Promotion, id string) studio.Promotion {
	preset, ok := timingPresetFor(id)
	if !ok {
		return p
	}
	p.DelayS = preset.DelayS
	p.MinPageviews = preset.MinPageviews
	p.MinVisits = preset.MinVisits
	p.OnlyNative = preset.OnlyNative
	return p
}

// ------------------------------------------------------------ the screen ---

// shareFeatureTitle is the one-line purpose shown on a feature screen.
func (u *adminUI) shareFeatureTitle(feature string) (titleEN, titleTR, purposeEN, purposeTR string) {
	switch feature {
	case "landing":
		return "App download page", "Uygulama indirme sayfası",
			"A page on your site where visitors learn about your app and install it.",
			"Ziyaretçilerin uygulamanızı tanıyıp yüklediği, sitenizdeki bir sayfa."
	case "qr":
		return "Create a QR code for your app", "Uygulamanız için QR kod oluşturun",
			"People scan it with their phone to open your website or app download page.",
			"Telefonla okutulduğunda sitenizi veya uygulama indirme sayfanızı açar."
	}
	return "Install banner", "Kurulum banner'ı",
		"Invite visitors to install your app while they browse.",
		"Ziyaretçileri gezinirken uygulamanızı yüklemeye davet edin."
}

// shareRowState is the compact summary row state for the three Share features.
// It reuses the same lifecycle computation as the feature screen, so the row can
// never disagree with the screen it opens.
func (u *adminUI) shareLifecycle(s config.State, st studio.State, feature string) lifecycle {
	switch feature {
	case "landing":
		return landingCycle(s, st, st.Draft.Landing, u.site)
	case "qr":
		return qrCycle(s, st, st.Draft.QR, st.Draft.Landing, u.site)
	case "promotion":
		return promotionCycle(s, st, st.Draft.Promotion)
	}
	return lifecycle{State: lifeOff, Kind: "quiet", LabelEN: "Off", LabelTR: "Kapalı"}
}

// featureSummaryRows renders the three-row summary (icon, name, one-sentence
// benefit, real state incl. the reason, one contextual action).
func (u *adminUI) shareRows(s config.State, st studio.State, feature string) {
	u.w(`<ul class="pwa-features pwa-share-rows">`)
	for _, key := range []string{"landing", "qr", "promotion"} {
		step := featureStep(key)
		cycle := u.shareLifecycle(s, st, key)
		name := u.panelLabel(step)
		benefitEN := map[string]string{
			"landing":   "One page that explains your app and installs it.",
			"qr":        "Open your site or download page from printed material.",
			"promotion": "A small, dismissible invitation while people browse.",
		}[key]
		benefitTR := map[string]string{
			"landing":   "Uygulamanızı anlatan ve yükleyen tek bir sayfa.",
			"qr":        "Basılı malzemeden sitenizi veya indirme sayfanızı açın.",
			"promotion": "Gezinirken küçük ve kapatılabilir bir davet.",
		}[key]
		state := cycle.label(u.l)
		reason := cycle.needsAttention(u.l)
		actionEN, actionTR := "Edit", "Düzenle"
		if cycle.State == lifeOff {
			actionEN, actionTR = "Set up", "Kur"
		}
		current := ""
		if key == feature {
			current = ` aria-current="true"`
		}
		// "Needs attention: <reason>" is part of the real state. The pill keeps
		// the short state; the reason is one muted line under the benefit, so the
		// row stays compact (R2) instead of stretching a long pill across it.
		u.w(`<li class="pwa-feature"` + current + `><span class="pwa-feature-icon" aria-hidden="true">` + featureIcon(key) + `</span><span class="pwa-feature-text"><strong>` + esc(name) + `</strong><span class="pwa-muted">` + esc(u.l(benefitEN, benefitTR)) + `</span>`)
		if reason != "" {
			u.w(`<span class="pwa-muted pwa-share-reason">` + esc(u.say("Needs attention: ", "Dikkat: ")) + esc(reason) + `</span>`)
		}
		u.w(`</span><span class="pwa-pill pwa-` + cycle.kind() + `">` + esc(state) + `</span><span class="pwa-feature-actions">`)
		if cycle.State == lifeOff {
			// One click from the summary opens the editor (the Set up action),
			// without a write and without a second screen.
			u.w(controlButton("pwa_action", "share_setup:"+key, u.l(actionEN, actionTR), "button", ` data-pwa-share-open="`+key+`"`))
		} else {
			u.w(controlButton("pwa_tab", "share:"+key, u.l(actionEN, actionTR), "button", ` data-pwa-share-open="`+key+`"`))
		}
		u.w(`</span></li>`)
	}
	u.w(`</ul>`)
}

// shareSwitch is the segmented sub-switch. Every item is a real submit button,
// so the switch works without JavaScript and keeps the saved draft.
func (u *adminUI) shareSwitch(feature string) {
	u.w(`<div class="pwa-segmented pwa-feature-switch" role="group" aria-label="` + u.say("Share & Promote feature", "Paylaş ve tanıt özelliği") + `">`)
	for _, key := range []string{"landing", "qr", "promotion"} {
		active := ""
		if key == feature {
			active = ` aria-pressed="true"`
		}
		u.w(controlButton("pwa_tab", "share:"+key, u.panelLabel(featureStep(key)), "pwa-destination pwa-feature-tab", active))
	}
	u.w(`</div>`)
}

// lifecycleLine renders the one state line of a feature screen. It carries the
// server state, the browser verification marker and (for landing) the address
// the browser must check.
func (u *adminUI) lifecycleLine(cycle lifecycle, id string, attrs string) {
	u.w(`<p class="pwa-lifecycle pwa-` + cycle.kind() + `" id="` + id + `" data-pwa-lifecycle="` + cycle.State + `"` + attrs + ` role="status"><strong>` + esc(cycle.label(u.l)) + `</strong>`)
	if detail := cycle.detail(u.l); detail != "" {
		u.w(` <span>` + esc(detail) + `</span>`)
	}
	if reason := cycle.needsAttention(u.l); reason != "" {
		u.w(` <span class="pwa-lifecycle-attention">` + esc(u.say("Needs attention: ", "Dikkat: ")) + esc(reason) + `</span>`)
	}
	u.w(`</p>`)
}

// sharePreview renders the shared Site Preview for one Share feature. It is the
// same component (and the same script) as the Installation screen; the feature
// attribute tells the script which draft component to render into the framed
// page, and data-pwa-preview-payload carries the data the component needs.
func (u *adminUI) sharePreview(feature string, st studio.State, c config.Config, pageURL string, payload string) {
	l := u.l
	home := safeSiteURL(u.site)
	start := home
	if pageURL != "" {
		start = pageURL
	}
	u.w(`<div class="pwa-site-preview" id="pwa-site-preview" data-pwa-site-preview data-pwa-preview-feature="` + esc(feature) + `" data-pwa-home="` + esc(home) + `" data-pwa-published="` + strconv.FormatBool(st.Live != nil) + `" data-pwa-preview-payload="` + esc(payload) + `">`)
	u.w(`<div class="pwa-site-preview-bar" data-pwa-preview-toolbar><div class="pwa-preview-address"><label class="pwa-sr-only" for="pwa-site-preview-url">` + u.say("Page or address on this site", "Bu sitedeki sayfa veya adres") + `</label><input type="text" list="pwa-site-preview-pages" inputmode="url" autocomplete="off" spellcheck="false" id="pwa-site-preview-url" data-pwa-preview-url data-pwa-preview-page value="` + esc(start) + `"><datalist id="pwa-site-preview-pages"><option value="` + esc(home) + `">` + u.say("Home page", "Ana sayfa") + `</option></datalist><button type="button" class="button pwa-preview-load" data-pwa-preview-load>` + u.say("Reload", "Yenile") + `</button></div>`)
	u.w(`<div class="pwa-segmented pwa-preview-sizes" role="group" aria-label="` + u.say("Preview size", "Önizleme boyutu") + `">`)
	for i, x := range []struct{ key, label, name string }{{"mobile", "390×844", l("Mobile 390 × 844", "Mobil 390 × 844")}, {"tablet", "768×1024", l("Tablet 768 × 1024", "Tablet 768 × 1024")}, {"desktop", "1440×900", l("Desktop 1440 × 900", "Masaüstü 1440 × 900")}} {
		pressed := "false"
		if i == 2 && feature != "promotion" {
			pressed = "true"
		} else if i == 0 && feature == "promotion" {
			pressed = "true"
		}
		u.w(`<button type="button" class="button pwa-chip" data-pwa-design-size="` + x.key + `" data-pwa-preview-viewport="` + x.key + `" aria-pressed="` + pressed + `" title="` + esc(x.name) + `"><span aria-hidden="true">` + esc(x.label) + `</span><span class="pwa-sr-only">` + esc(x.name) + `</span></button>`)
	}
	u.w(`</div>`)
	u.w(`<details class="pwa-preview-menu" data-pwa-preview-menu><summary class="button pwa-preview-menu-toggle" aria-label="` + u.say("More preview options", "Diğer önizleme seçenekleri") + `"><span aria-hidden="true">⋯</span></summary><div class="pwa-preview-menu-panel">`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Preview appearance", "Önizleme görünümü") + `"><button type="button" class="button pwa-chip" data-pwa-preview-scheme="light" aria-pressed="true">` + u.say("Light", "Açık") + `</button><button type="button" class="button pwa-chip" data-pwa-preview-scheme="dark" aria-pressed="false">` + u.say("Dark", "Koyu") + `</button></div>`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Preview state", "Önizleme durumu") + `"><button type="button" class="button pwa-chip" data-pwa-preview-state="draft" aria-pressed="true">` + u.say("Draft", "Taslak") + `</button><button type="button" class="button pwa-chip" data-pwa-preview-state="published" aria-pressed="false">` + u.say("Published", "Yayında") + `</button></div>`)
	u.w(`<button type="button" class="button" data-pwa-preview-large id="pwa-preview-large" aria-expanded="false" aria-controls="pwa-site-preview">` + u.say("Open larger", "Büyük aç") + `</button>`)
	u.w(`<p class="pwa-muted pwa-site-preview-hint" data-pwa-preview-hint>` + u.say("The draft is rendered in this page only; it is never stored or served.", "Taslak yalnızca bu sayfada oluşturulur; hiçbir yere kaydedilmez ve sunulmaz.") + `</p>`)
	u.w(`</div></details>`)
	u.w(`<p class="pwa-muted pwa-field-error" id="pwa-site-preview-url-error" role="alert" hidden></p></div>`)
	u.w(`<div class="pwa-preview-device pwa-site-preview-stage" data-pwa-preview-stage data-mode="desktop"><p class="pwa-preview-badge" data-pwa-preview-label>` + u.say("Your site · draft preview", "Siteniz · taslak önizleme") + `</p><div class="pwa-device-frame" data-pwa-preview-frame-box><div class="pwa-device-chrome" aria-hidden="true"><span class="pwa-device-notch"></span></div><div class="pwa-device-screen"><iframe class="pwa-site-frame" data-pwa-preview-frame credentialless title="` + u.say("Preview of your site", "Sitenizin önizlemesi") + `" src="` + esc(start) + `"></iframe><p class="pwa-site-preview-fallback" data-pwa-preview-fallback hidden></p></div></div><p class="pwa-site-preview-scale" data-pwa-preview-scale>` + u.say("Shown at 100 %", "100 % boyutunda") + `</p></div>`)
	u.w(`</div>`)
}

// shareOffCard replaces the whole editor when the feature is off: one compact
// summary and the single Set up action (blueprint §10: off features do not show
// every setting).
func (u *adminUI) shareOffCard(feature string, cycle lifecycle) {
	_, _, purposeEN, purposeTR := u.shareFeatureTitle(feature)
	u.w(`<section class="pwa-share-off" aria-labelledby="pwa-share-off-title"><h2 class="pwa-block-title" id="pwa-share-off-title">` + esc(u.l(purposeEN, purposeTR)) + `</h2>`)
	u.lifecycleLine(cycle, "pwa-share-off-state", ``)
	u.w(`<p class="pwa-muted">` + u.say("Nothing is added to your site while this feature is off. Set up opens the settings; enabling them is still your choice.", "Bu özellik kapalıyken sitenize hiçbir şey eklenmez. Kur, ayarları açar; açıp açmamak yine sizin seçiminiz.") + `</p>`)
	enableLabel := u.l("Set up", "Kur")
	u.w(`<div class="pwa-toolbar">` + controlButton("pwa_action", "share_setup:"+feature, enableLabel, "button button-primary", ` id="pwa-share-setup" data-pwa-share-setup="`+feature+`"`) + `</div>`)
	u.w(`</section>`)
}

// shareEditor wraps a feature's controls and the Site Preview in the shared
// sticky two-column layout.
func (u *adminUI) shareEditorOpen(feature string) {
	u.w(`<div class="pwa-editor pwa-share-editor" data-pwa-share-feature="` + esc(feature) + `"><div class="pwa-editor-controls">`)
}

func (u *adminUI) shareEditorMiddle(feature string) {
	// The narrow-screen preview is a sheet (admin-shell.js); this button is its
	// trigger and is hidden on wide screens by CSS.
	u.w(`<button type="button" class="button pwa-preview-open-mobile" data-pwa-preview-open-mobile>` + u.say("Preview on site", "Sitede önizle") + `</button>`)
	u.w(`</div><aside class="pwa-editor-preview" id="pwa-editor-preview" aria-label="` + u.say("Preview on your site", "Sitenizde önizleme") + `">`)
}

func (u *adminUI) shareEditorClose() { u.w(`</aside></div>`) }

// shareScreen dispatches one Share feature screen.
//
// The Share landing view (?tab=share with no feature) is the three-row summary
// and nothing else. A feature screen starts with the segmented sub-switch and
// never repeats the summary above its own editor (reviewer S2).
func (u *adminUI) shareScreen(s config.State, st studio.State, v adminRender, feature string) {
	if feature == "" {
		u.shareRows(s, st, "")
		return
	}
	u.shareSwitch(feature)
	cycle := u.shareLifecycle(s, st, feature)
	// An off feature shows the compact summary and one action instead of a wall
	// of settings. The single Set up action sets SetupFeature, which opens this
	// editor without writing anything.
	// A validation failure renders the editor even for an off feature: the
	// rejected form values and their messages must be visible and fixable.
	hasIssues := (feature == "landing" && len(v.LandingIssues) > 0) ||
		(feature == "qr" && len(v.QRIssues) > 0) ||
		(feature == "promotion" && len(v.PromotionIssues) > 0)
	if cycle.State == lifeOff && v.SetupFeature != feature && !hasIssues {
		u.shareOffCard(feature, cycle)
		return
	}
	switch feature {
	case "landing":
		u.landingScreen(s, st, v)
	case "qr":
		u.qrScreen(s, st, v)
	case "promotion":
		u.promotionScreen(s, st, v)
	}
}
