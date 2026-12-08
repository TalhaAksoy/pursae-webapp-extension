package main

// RC.5 phase 2: the page shell, the global action bar, the Overview and the
// merged App screen (docs/studio/rc5-ux-blueprint.md §2, §3, §4, §5, §7).
//
// Everything here is server-rendered first: the action bar is a plain form
// submission, the destinations are ordinary links/buttons and the first-run
// setup is three POST round-trips. assets/js/admin-shell.js only adds dirty
// tracking, the in-page Save/Discard/Stay dialog, the anchor scroll and the
// mobile preview sheet on top of that.

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// ---------------------------------------------------------------- action bar

// pillState is the single-source status shown in the global action bar. The
// text always names the state; the kind only adds colour.
type pillState struct {
	Key   string
	Label string
	Kind  string // ok | warn | quiet | error
}

// actionBarInput is what the server knows about the publication after handling
// the request. Dirty is client-only and never set here.
type actionBarInput struct {
	Published  bool
	Pending    bool
	Incomplete bool
	Failed     bool
	Saved      bool
}

// actionBarStatus computes the status pill. The order is a deliberate priority:
// a failed or incomplete publication is never hidden behind "Published", and a
// transient save confirmation is shown before the durable pending state (the
// sub-line always states the publication state).
func actionBarStatus(in actionBarInput, l translator) pillState {
	switch {
	case in.Failed:
		return pillState{"failed", l("Publish failed", "Yayın başarısız"), "error"}
	case in.Incomplete:
		return pillState{"incomplete", l("Publication incomplete — Retry", "Yayın tamamlanmadı — Yeniden dene"), "error"}
	case in.Saved:
		return pillState{"saved", l("Draft saved", "Taslak kaydedildi"), "ok"}
	case !in.Published:
		return pillState{"unpublished", l("Not published", "Yayımlanmadı"), "quiet"}
	case in.Pending:
		return pillState{"pending", l("Unpublished changes", "Yayımlanmamış değişiklikler"), "warn"}
	}
	return pillState{"published", l("Published", "Yayında"), "ok"}
}

// actionBar renders the one bar that every screen shares: status pill, last
// publication, the preview menu, Save draft and the single primary action.
func (u *adminUI) actionBar(v adminRender, in actionBarInput, st studio.State, c config.Config, setup bool, stage int) {
	l := u.l
	status := actionBarStatus(in, l)
	publishLabel := l("Publish changes", "Değişiklikleri yayınla")
	if setup {
		publishLabel = l("Publish app", "Uygulamayı yayınla")
	} else if !in.Published {
		publishLabel = l("Publish app", "Uygulamayı yayınla")
	}
	u.w(`<div class="pwa-actionbar" id="pwa-actionbar" role="group" aria-label="` + u.say("Publication actions", "Yayın eylemleri") + `">`)
	u.w(`<div class="pwa-actionbar-status"><span class="pwa-pill pwa-` + status.Kind + `" id="pwa-status-pill" data-state="` + status.Key + `" data-label-unsaved="` + u.say("Unsaved changes", "Kaydedilmemiş değişiklikler") + `" data-kind-unsaved="warn" data-label-saved="` + u.say("Draft saved", "Taslak kaydedildi") + `" data-kind-saved="ok" data-label-pending="` + u.say("Unpublished changes", "Yayımlanmamış değişiklikler") + `" data-kind-pending="warn" data-label-published="` + u.say("Published", "Yayında") + `" data-kind-published="ok" data-label-unpublished="` + u.say("Not published", "Yayımlanmadı") + `" data-kind-unpublished="quiet">` + esc(status.Label) + `</span>`)
	u.w(`<span class="pwa-muted" id="pwa-last-published">` + esc(u.publicationLine(v.State)) + `</span></div>`)
	if v.Review {
		// The review sheet owns the only actions of this view; a second Save
		// draft here would write nothing.
		u.w(`</div>`)
		return
	}
	u.w(`<div class="pwa-actionbar-actions">`)
	// Preview menu. Three honest things: the labelled install simulation, the
	// draft rendered on your own site (Site Preview) and the published site. The
	// Site Preview entry opens the Installation screen, which owns the frame.
	u.w(`<details class="pwa-menu" id="pwa-preview-menu"><summary class="button pwa-menu-summary">` + u.say("Preview", "Önizle") + `</summary><div class="pwa-menu-list">`)
	u.w(`<button type="button" class="pwa-menu-item" data-pwa-preview-open>` + u.say("Preview installation (simulation)", "Kurulumu önizle (simülasyon)") + `</button>`)
	u.w(controlButton("pwa_tab", "installation", l("Preview draft on site", "Taslağı sitede önizle"), "pwa-menu-item", ""))
	if c.Start != "" && config.Internal(c.Start) && v.State.Live != nil {
		u.w(`<a class="pwa-menu-item" href="` + esc(c.Start) + `" target="_blank" rel="noopener">` + u.say("View published site", "Yayımlanan siteyi gör") + `</a>`)
	}
	u.w(`</div></details>`)
	u.w(`<button type="submit" class="button" name="pwa_action" value="save" data-save-draft` + map[bool]string{true: ` disabled`}[!in.Pending && in.Published && !setup] + `>` + u.say("Save draft", "Taslağı kaydet") + `</button>`)
	// Mobile overflow menu: the same secondary actions in one compact row on a
	// phone (blueprint §3/§4). The attributes are distinct so a selector never
	// resolves to two elements.
	u.w(`<details class="pwa-more" id="pwa-more"><summary class="button pwa-more-summary">` + u.say("More actions", "Diğer işlemler") + `</summary><div class="pwa-more-list"><span class="pwa-muted">` + esc(u.publicationLine(v.State)) + `</span>`)
	u.w(`<button type="button" class="pwa-menu-item" data-pwa-preview-open-mobile>` + u.say("Preview installation (simulation)", "Kurulumu önizle (simülasyon)") + `</button>`)
	u.w(controlButton("pwa_tab", "installation", l("Preview draft on site", "Taslağı sitede önizle"), "pwa-menu-item", ""))
	if c.Start != "" && config.Internal(c.Start) && v.State.Live != nil {
		u.w(`<a class="pwa-menu-item" href="` + esc(c.Start) + `" target="_blank" rel="noopener">` + u.say("View published site", "Yayımlanan siteyi gör") + `</a>`)
	}
	u.w(`<button type="submit" class="button" name="pwa_action" value="save" data-save-draft-mobile` + map[bool]string{true: ` disabled`}[!in.Pending && in.Published && !setup] + `>` + u.say("Save draft", "Taslağı kaydet") + `</button>`)
	u.w(`</div></details>`)
	u.w(`</div>`)
	// The primary action is rendered last so it is the last thing in the tab
	// order of the bar, and it is the only filled button on the screen.
	// During the first two setup stages the stage button is the single primary
	// action; only stage 3 offers "Publish app" here (blueprint §5).
	if setup && stage < setupStages {
		u.w(`</div>`)
		return
	}
	switch {
	case in.Incomplete:
		u.w(`<div class="pwa-actionbar-actions"><button type="submit" class="button" name="pwa_action" value="retry_studio">` + u.say("Retry publication", "Yayını yeniden dene") + `</button></div>`)
	case in.Pending || setup || !in.Published:
		u.w(`<div class="pwa-actionbar-actions"><button type="submit" class="button button-primary" name="pwa_action" value="publish" id="pwa-publish">` + esc(publishLabel) + `</button></div>`)
	default:
		// One state only (blueprint §4/R6): when nothing is pending the primary
		// action stays in place but is disabled, and its accessible description
		// says why. A second "Up to date" pill would name a state twice.
		u.w(`<div class="pwa-actionbar-actions"><button type="submit" class="button button-primary" name="pwa_action" value="publish" id="pwa-publish" disabled aria-describedby="pwa-publish-reason">` + u.say("Publish changes", "Değişiklikleri yayınla") + `</button><span class="pwa-sr-only" id="pwa-publish-reason">` + u.say("No changes to publish", "Yayınlanacak değişiklik yok") + `</span></div>`)
	}
	u.w(`</div>`)
}

// publicationLine is the muted line next to the pill: the date the published
// configuration was last written, or an explicit "nothing published" fact.
func (u *adminUI) publicationLine(s config.State) string {
	l := u.l
	if s.Live != nil {
		return l("Last published ", "Son yayın ") + u.date(s.Updated)
	}
	return l("Nothing is published yet.", "Henüz hiçbir şey yayımlanmadı.")
}

// ------------------------------------------------------------- destinations

// nav renders the one row of five destinations. A destination is a plain form
// submit (pwa_tab) so a no-JavaScript click still saves the draft exactly like
// the rc.4 tab buttons did, and the active one is marked for assistive tech.
func (u *adminUI) nav(dest int) {
	u.w(`<nav class="pwa-destinations" aria-label="` + u.say("Web App screens", "Web App ekranları") + `">`)
	for i, d := range destinations {
		active := ""
		if i == dest {
			active = ` aria-current="page"`
		}
		label := d.LabelEN
		if u.l("en", "tr") == "tr" {
			label = d.LabelTR
		}
		u.w(controlButton("pwa_tab", d.Key, label, "pwa-destination", active))
	}
	u.w(`</nav>`)
}

// panel opens one rc.4 section as an anchored panel with a section title and
// the one-sentence purpose. Panels carry no footer of their own: the global
// action bar is the only place that saves or publishes.
func (u *adminUI) panelOpen(step int, title, detail string) {
	meta := panelForStep(step)
	if title == "" {
		title = meta.LabelEN
		if u.l("en", "tr") == "tr" {
			title = meta.LabelTR
		}
	}
	if detail == "" {
		detail = meta.DescEN
		if u.l("en", "tr") == "tr" {
			detail = meta.DescTR
		}
	}
	u.w(`<section class="pwa-panel" id="panel-` + meta.Anchor + `" tabindex="-1" aria-labelledby="panel-` + meta.Anchor + `-title"><header class="pwa-panel-head"><h2 id="panel-` + meta.Anchor + `-title">` + esc(title) + `</h2><p>` + esc(detail) + `</p></header>`)
}
func (u *adminUI) panelClose() { u.w(`</section>`) }

// ------------------------------------------------------------- site options

// siteSuggestions are the first-run prefill values the plugin can actually
// read: options:read exposes blogname, blogdescription, WPLANG and home. There
// is no readable theme-colour option, so the suggested colour is Pursae's own
// accent and the language comes from the site locale.
func siteSuggestions() (name, shortName, description, lang string) {
	name = strings.TrimSpace(option("blogname"))
	if name == "" {
		name = "Pursae"
	}
	description = strings.TrimSpace(option("blogdescription"))
	lang = strings.ReplaceAll(option("WPLANG"), "_", "-")
	if lang == "" {
		lang = "en"
	}
	return name, suggestedShortName(name), description, lang
}

// suggestedShortName derives a short name of at most 12 characters, which is
// the length an Android home screen shows without truncation.
func suggestedShortName(name string) string {
	runes := []rune(strings.TrimSpace(name))
	if len(runes) > 12 {
		runes = runes[:12]
	}
	if len(runes) == 0 {
		return "Pursae"
	}
	return string(runes)
}

// siteIconID is the core "site icon" attachment id, or 0. The server can read
// the setting but not the attachment, so the browser resolves the URL.
func siteIconID() int {
	n, err := strconv.Atoi(strings.TrimSpace(option("site_icon")))
	if err != nil || n <= 0 {
		return 0
	}
	return n
}

// ------------------------------------------------------------ first-run setup

// setupStages is the number of first-run stages. Step labels are derived from
// it, so "Step N of 3" is correct by construction (rc.4 rendered "Step 7 of 5").
const setupStages = 3

// setupStage clamps the posted stage into 1..setupStages. Every invalid or
// missing value is stage 1, so the stepper can never print an impossible stage.
func setupStage(raw string) int {
	n, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || n < 1 {
		return 1
	}
	if n > setupStages {
		return setupStages
	}
	return n
}

// setupStepLabel is the only place the stepper text is produced.
func setupStepLabel(stage int, l translator) string {
	stage = setupStage(strconv.Itoa(stage))
	return fmt.Sprintf(l("Step %d of %d", "%d / %d. adım"), stage, setupStages)
}

// setupStepper renders the three-stage progress line.
func (u *adminUI) setupStepper(stage int) {
	l := u.l
	names := []string{
		l("Create your app", "Uygulamanızı oluşturun"),
		l("Screenshots (optional)", "Ekran görüntüleri (isteğe bağlı)"),
		l("Preview & publish", "Önizle ve yayınla"),
	}
	u.w(`<div class="pwa-setup" data-pwa-setup-stage="` + strconv.Itoa(stage) + `"><div class="pwa-setup-head"><strong>` + u.say("First-time setup", "İlk kurulum") + `</strong><span>` + esc(setupStepLabel(stage, l)) + `</span></div><ol class="pwa-steps">`)
	for i, name := range names {
		n := i + 1
		state := ""
		switch {
		case n < stage:
			state = ` data-state="done"`
		case n == stage:
			state = ` aria-current="step"`
		}
		u.w(`<li` + state + `><span class="pwa-step-number">` + strconv.Itoa(n) + `</span>` + esc(name) + `</li>`)
	}
	u.w(`</ol><progress max="` + strconv.Itoa(setupStages) + `" value="` + strconv.Itoa(stage) + `" aria-label="` + u.say("Setup progress", "Kurulum ilerlemesi") + `"></progress></div>`)
}

// setupFlow renders the three first-run stages. Stage 1 is the App fields, so a
// site owner fills exactly the same form the App screen shows later.
func (u *adminUI) setupFlow(s config.State, st studio.State, v adminRender, stage int) {
	l := u.l
	u.setupStepper(stage)
	switch stage {
	case 2:
		u.w(`<section class="pwa-panel pwa-overview-panel" id="panel-overview" tabindex="-1"><header class="pwa-panel-head"><h2>` + u.say("Screenshots (optional)", "Ekran görüntüleri (isteğe bağlı)") + `</h2><p>` + u.say("Screenshots make the install window richer on Android and desktop.", "Ekran görüntüleri Android ve masaüstünde kurulum penceresini zenginleştirir.") + `</p></header>`)
		u.screenshots(s.Draft)
		u.w(`<div class="pwa-toolbar"><button type="submit" class="button" name="pwa_action" value="setup:3">` + u.say("Skip for now", "Şimdilik atla") + `</button><button type="submit" class="button button-primary" name="pwa_action" value="setup:3">` + u.say("Continue", "Devam et") + `</button></div>`)
		u.panelClose()
	case 3:
		u.w(`<section class="pwa-panel pwa-overview-panel" id="panel-overview" tabindex="-1"><header class="pwa-panel-head"><h2>` + u.say("Preview & publish", "Önizle ve yayınla") + `</h2><p>` + u.say("Check the summary, then publish your app.", "Özeti kontrol edin, sonra uygulamanızı yayınlayın.") + `</p></header>`)
		u.summaryList(s.Draft, l)
		u.w(`<p class="pwa-muted">` + u.say("Simulation — your browser's real window may differ.", "Simülasyon — tarayıcınızın gerçek penceresi farklı olabilir.") + `</p>`)
		u.preview(s.Draft, l("Draft", "Taslak"))
		u.validationList(s.Draft, l)
		u.w(`<div class="pwa-toolbar"><button type="submit" class="button" name="pwa_action" value="setup:1">` + u.say("Back", "Geri") + `</button></div>`)
		u.panelClose()
	default:
		u.w(`<section class="pwa-panel pwa-overview-panel" id="panel-overview" tabindex="-1"><header class="pwa-panel-head"><h2>` + u.say("Create your app", "Uygulamanızı oluşturun") + `</h2><p>` + u.say("We filled in what your site already knows. Change anything you like.", "Sitenizin zaten bildiklerini doldurduk. İstediğinizi değiştirin.") + `</p></header>`)
		u.appFields(s.Draft, false)
		u.w(`<div class="pwa-toolbar"><button type="submit" class="button button-primary" name="pwa_action" value="setup:2">` + u.say("Continue", "Devam et") + `</button></div>`)
		u.panelClose()
	}
}

// summaryList is the "what will be published" summary (stage 3 and review).
func (u *adminUI) summaryList(c config.Config, l translator) {
	u.w(`<dl class="pwa-summary"><dt>` + u.say("Name", "Ad") + `</dt><dd>` + esc(c.Name) + `</dd><dt>` + u.say("Short name", "Kısa ad") + `</dt><dd>` + esc(c.ShortName) + `</dd><dt>` + u.say("Description", "Açıklama") + `</dt><dd>` + esc(c.Description) + `</dd><dt>` + u.say("Start page", "Başlangıç sayfası") + `</dt><dd><code>` + esc(c.Start) + `</code></dd><dt>` + u.say("Screenshots", "Ekran görüntüleri") + `</dt><dd>` + fmt.Sprintf(l("%d mobile · %d desktop", "%d mobil · %d masaüstü"), countImages(c.Mobile), countImages(c.Desktop)) + `</dd></dl>`)
}

// validationList reports the blocking configuration errors in plain words.
func (u *adminUI) validationList(c config.Config, l translator) {
	_, errs := config.Normalize(c, u.site)
	if len(errs) == 0 {
		u.w(`<p class="pwa-pill pwa-ok">` + u.say("Configuration valid", "Ayarlar geçerli") + `</p>`)
		return
	}
	u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Needs attention", "Dikkat gerekiyor") + `</h3><ul>`)
	for _, e := range errs {
		u.w(`<li>` + esc(issue(e, l)))
		if p := issueStep(e); p > 0 {
			u.w(` <a href="#` + panelAnchor(p) + `">` + esc(panelForStep(p).LabelEN) + `</a>`)
		}
		u.w(`</li>`)
	}
	u.w(`</ul></div>`)
}

// ---------------------------------------------------------------- Overview

// featureRow is one optional feature on the Overview. R2: every row is a single
// compact line — icon tile, name + one-sentence benefit, the real state pill and
// one contextual action, with an optional preview and an optional "Turn off".
type featureRow struct {
	Key     string
	Step    int
	Name    string
	Benefit string
	State   string
	Kind    string
	// Action is the one contextual action: "Set up" while the feature is off,
	// "Edit" once it is configured.
	Action featureAction
	// Preview is only produced when the resource it opens really exists.
	Preview *featureAction
	// Off offers "Turn off" (draft only) when the feature is currently on in the
	// draft. It never removes anything a visitor can see until a publish.
	Off bool
}

type featureAction struct {
	Label string
	// Value is the pwa_tab form value ("share:qr") for navigation actions.
	Value string
	Attr  string
}

// featureActionLabel is the single source of the contextual action text, so the
// label can never disagree with the state pill.
func featureActionLabel(kind string, l translator) string {
	if kind == "quiet" {
		return l("Set up", "Kur")
	}
	return l("Edit", "Düzenle")
}

// featureRows computes the one compact list that replaces rc.4's "Modules" and
// "Optional enhancements". State is what visitors currently see; a draft that
// differs is reported as "Draft".
func (u *adminUI) featureRows(s config.State, st studio.State) []featureRow {
	l := u.l
	live := studio.Sections{}
	if st.Live != nil {
		live = *st.Live
	}
	published := s.Live != nil
	state := func(liveOn, draftOn bool) (string, string) {
		switch {
		case !published && !draftOn:
			return l("Off", "Kapalı"), "quiet"
		case !published && draftOn:
			return l("Draft", "Taslak"), "warn"
		case liveOn && draftOn:
			return l("On", "Açık"), "ok"
		case liveOn && !draftOn:
			return l("Turned off in draft", "Taslakta kapatıldı"), "warn"
		case !liveOn && draftOn:
			return l("Draft", "Taslak"), "warn"
		}
		return l("Off", "Kapalı"), "quiet"
	}
	nav := func(dest int, feature, label string) featureAction {
		value := destinations[dest].Key
		if feature != "" {
			value += ":" + feature
		}
		return featureAction{Label: label, Value: value}
	}
	var rows []featureRow
	// Custom installation (studio design) lives on the Installation screen.
	designState, designKind := state(live.Design.Enabled, st.Draft.Design.Enabled)
	rows = append(rows, featureRow{
		Key: "design", Step: designStep,
		Name:    l("Custom installation window", "Özel kurulum penceresi"),
		Benefit: l("A branded window before the browser's own install dialog.", "Tarayıcının kendi penceresinden önce markalı bir pencere."),
		State:   designState, Kind: designKind,
		Action: nav(3, "", featureActionLabel(designKind, l)),
		Off:    st.Draft.Design.Enabled,
	})
	// App download page.
	landingState, landingKind := state(live.Landing.Enabled, st.Draft.Landing.Enabled)
	row := featureRow{
		Key: "landing", Step: landingStep,
		Name:    l("App download page", "Uygulama indirme sayfası"),
		Benefit: l("One page that explains your app and installs it.", "Uygulamanızı anlatan ve yükleyen tek bir sayfa."),
		State:   landingState, Kind: landingKind,
		Action: nav(4, "landing", featureActionLabel(landingKind, l)),
		Off:    st.Draft.Landing.Enabled,
	}
	// A link to the page is only offered for a published, enabled landing page:
	// the server cannot verify the page, so it never claims one exists.
	if published && live.Landing.Enabled {
		if target := landingPageURL(u.site, live.Landing.Path); target != "" {
			row.Preview = &featureAction{Label: l("View page", "Sayfayı gör"), Attr: ` data-pwa-external="` + esc(target) + `"`}
		}
	}
	rows = append(rows, row)
	// QR code. "View QR code" needs a published artifact; without one the row
	// only offers the editor, never a download.
	qrState, qrKind := state(live.QR.Enabled, st.Draft.QR.Enabled)
	row = featureRow{
		Key: "qr", Step: qrStep,
		Name:    l("QR code", "QR kod"),
		Benefit: l("Open your site or download page from printed material.", "Basılı malzemeden sitenizi veya indirme sayfanızı açın."),
		State:   qrState, Kind: qrKind,
		Action: nav(4, "qr", featureActionLabel(qrKind, l)),
		Off:    st.Draft.QR.Enabled,
	}
	if published && live.QR.Enabled && live.QR.Generated.SVG != "" {
		row.Preview = &featureAction{Label: l("View QR code", "QR kodu gör"), Value: "share:qr"}
	}
	rows = append(rows, row)
	// Install banner.
	promoState, promoKind := state(live.Promotion.Enabled, st.Draft.Promotion.Enabled)
	rows = append(rows, featureRow{
		Key: "promotion", Step: promotionStep,
		Name:    l("Install banner", "Kurulum banner'ı"),
		Benefit: l("A small, dismissible invitation while people browse.", "Gezinirken küçük ve kapatılabilir bir davet."),
		State:   promoState, Kind: promoKind,
		Action: nav(4, "promotion", featureActionLabel(promoKind, l)),
		Off:    st.Draft.Promotion.Enabled,
	})
	return rows
}

// features renders the optional-features list: R2's single compact row.
func (u *adminUI) features(rows []featureRow) {
	for _, row := range rows {
		u.w(`<li class="pwa-feature"><span class="pwa-feature-icon" aria-hidden="true">` + featureIcon(row.Key) + `</span><span class="pwa-feature-text"><strong>` + esc(row.Name) + `</strong><span class="pwa-muted">` + esc(row.Benefit) + `</span></span><span class="pwa-pill pwa-` + row.Kind + `">` + esc(row.State) + `</span><span class="pwa-feature-actions">`)
		u.w(controlButton("pwa_tab", row.Action.Value, row.Action.Label, "button", row.Action.Attr))
		if row.Preview != nil {
			if row.Preview.Value != "" {
				u.w(controlButton("pwa_tab", row.Preview.Value, row.Preview.Label, "button", row.Preview.Attr))
			} else if target := externalFromAttr(row.Preview.Attr); target != "" {
				u.w(`<a class="button" href="` + esc(target) + `" target="_blank" rel="noopener">` + esc(row.Preview.Label) + `</a>`)
			}
		}
		if row.Off {
			u.w(`<button type="submit" class="button pwa-text-button pwa-danger" name="pwa_action" value="feature_off:` + esc(row.Key) + `">` + u.say("Turn off", "Kapat") + `</button>`)
		}
		u.w(`</span></li>`)
	}
}

// featuresList wraps the rows in the list element the Overview renders.
func (u *adminUI) featuresList(rows []featureRow) {
	u.w(`<ul class="pwa-features">`)
	u.features(rows)
	u.w(`</ul>`)
}

// externalFromAttr extracts data-pwa-external="…" so the caller keeps one code
// path for both action shapes.
func externalFromAttr(attr string) string {
	const marker = `data-pwa-external="`
	i := strings.Index(attr, marker)
	if i < 0 {
		return ""
	}
	rest := attr[i+len(marker):]
	j := strings.Index(rest, `"`)
	if j < 0 {
		return ""
	}
	return rest[:j]
}

// featureIcon returns an inline 20px SVG for the feature tile. No icon font and
// no external request (blueprint §3).
func featureIcon(key string) string {
	path := map[string]string{
		"design":    `<rect x="3.5" y="4.5" width="13" height="11" rx="2"/><path d="M6.5 8h7M6.5 11h4"/>`,
		"landing":   `<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 8h14M6 12h6"/>`,
		"qr":        `<rect x="3.5" y="3.5" width="5" height="5"/><rect x="11.5" y="3.5" width="5" height="5"/><rect x="3.5" y="11.5" width="5" height="5"/><path d="M11.5 11.5h2v2h-2zM14.5 14.5h2v2h-2z"/>`,
		"promotion": `<path d="M4 12V8l9-4v12z"/><path d="M6 12v4h3v-4"/>`,
	}[key]
	if path == "" {
		path = `<circle cx="10" cy="10" r="6"/>`
	}
	return `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true" focusable="false">` + path + `</svg>`
}

// overview is the whole Overview destination: header card, the three honest
// readiness rows, one optional-features list and the Diagnostics disclosure.
func (u *adminUI) overview(s config.State, st studio.State, c config.Config, check []string, pending bool) {
	l := u.l
	view := c
	origin := l("Draft", "Taslak")
	if s.Live != nil {
		view = *s.Live
		origin = l("Published", "Yayında")
	}
	_, draftIssues := config.Normalize(c, u.site)
	u.w(`<section class="pwa-panel pwa-overview-panel" id="panel-overview" tabindex="-1"><div class="pwa-overview">`)
	u.icon(view, "pwa-icon-64")
	u.w(`<div class="pwa-overview-text"><h2>` + esc(view.Name) + `</h2>`)
	if host := siteHost(u.site); host != "" {
		u.w(`<p class="pwa-muted">` + esc(host) + ` · ` + esc(u.display(view.Display)) + `</p>`)
	}
	if strings.TrimSpace(view.Description) != "" {
		u.w(`<p class="pwa-muted pwa-clamp-1">` + esc(view.Description) + `</p>`)
	} else {
		u.w(`<p class="pwa-muted">` + esc(origin) + `</p>`)
	}
	// Pending-changes line (blueprint §7): one honest sentence, no counter that
	// could drift from the pill.
	if s.Live == nil {
		u.w(`<p class="pwa-muted">` + u.say("Not published yet: publishing makes this app installable.", "Henüz yayımlanmadı: yayımlamak bu uygulamayı yüklenebilir yapar.") + `</p>`)
	} else if pending {
		u.w(`<p class="pwa-muted">` + u.say("The draft differs from the published app.", "Taslak, yayımlanan uygulamadan farklı.") + `</p>`)
	} else {
		u.w(`<p class="pwa-muted">` + u.say("The draft matches the published app.", "Taslak, yayımlanan uygulamayla aynı.") + `</p>`)
	}
	u.w(`</div>`)
	u.w(`<div class="pwa-overview-actions">`)
	u.w(controlButton("pwa_tab", "app", l("Edit app", "Uygulamayı düzenle"), "button", ""))
	u.w(`<button type="button" class="button" data-pwa-preview-open>` + u.say("Preview installation", "Kurulumu önizle") + `</button>`)
	if s.Live != nil && config.Internal(view.Start) {
		u.w(linkButton(view.Start, l("Visit website", "Siteyi ziyaret et")))
	}
	u.w(`</div></div>`)

	// QR drift warnings (ARCHITECTURE §10.6): the published code encodes the
	// absolute address and the target chosen at publish time, so a changed site
	// address and a landing-page fallback stay visible here.
	liveSections := studio.Sections{}
	if st.Live != nil {
		liveSections = *st.Live
	}
	if g := liveSections.QR.Generated; liveSections.QR.Enabled && g.SVG != "" {
		current, _ := qrHomeURL(u.site)
		if g.Home != "" && current != "" && strings.TrimRight(current, "/") != strings.TrimRight(g.Home, "/") {
			u.w(`<div class="pwa-alert pwa-warn" role="status"><p>` + u.say("The site address changed since the published QR code was generated (", "Yayımlanan QR kod oluşturulduğundan beri site adresi değişti (") + esc(g.Home) + u.say("). The code still opens the old address: publish the Web App again to regenerate it.", "). Kod hâlâ eski adresi açıyor: yeniden oluşturmak için Web App’i tekrar yayımlayın.") + `</p></div>`)
		}
		if g.Fallback {
			u.w(`<div class="pwa-alert pwa-warn" role="status"><p>` + u.say("The published QR code points at the website home because the download page was disabled or not published when it was generated.", "Yayımlanan QR kod web sitesi ana sayfasını gösteriyor; oluşturulduğunda indirme sayfası kapalıydı veya yayımlanmamıştı.") + `</p></div>`)
		}
	}

	u.w(`<h3 class="pwa-block-title">` + u.say("Readiness", "Hazırlık") + `</h3><ul class="pwa-readiness">`)
	u.readinessRow(l("Configuration", "Ayarlar"), func() (string, string) {
		if len(draftIssues) == 0 {
			return l("Configuration valid", "Ayarlar geçerli"), "ok"
		}
		return l("Configuration needs attention", "Ayarlar düzeltilmeli"), "warn"
	}, nil)
	u.w(`<li class="pwa-readiness-row"><div><strong>` + u.say("Public manifest", "Herkese açık manifest") + `</strong><span class="pwa-muted" data-pwa-live-result>` + u.say("Not checked in this browser.", "Bu tarayıcıda kontrol edilmedi.") + `</span></div><button type="button" class="button" data-pwa-run-check aria-controls="pwa-live-check-panel">` + u.say("Check now", "Şimdi kontrol et") + `</button></li>`)
	u.readinessRow(l("Browser installation", "Tarayıcıdan yükleme"), func() (string, string) {
		return l("Not verified here — test on a device", "Burada doğrulanmadı — bir cihazda deneyin"), "quiet"
	}, nil)
	u.w(`</ul>`)

	if studioPendingFor(st, s.Live, u.site) {
		u.w(`<p class="pwa-alert"><strong>` + u.say("Install-interface changes are waiting in the draft.", "Yükleme arayüzü değişiklikleri taslakta bekliyor.") + `</strong> ` + u.say("Publishing saves the app settings and the install experience in one action.", "Yayımlama, uygulama ayarlarını ve yükleme deneyimini tek eylemde yayımlar.") + `</p>`)
	}
	u.w(`<h3 class="pwa-block-title">` + u.say("Optional features", "İsteğe bağlı özellikler") + `</h3>`)
	u.featuresList(u.featureRows(s, st))

	// The install simulation lives here too, so "Preview installation" opens a
	// real preview from the Overview instead of navigating away (R4). It is
	// hidden until the preview sheet moves it into a dialog.
	u.w(`<aside class="pwa-editor-preview pwa-overview-preview" id="pwa-overview-preview" hidden aria-label="` + u.say("Preview", "Önizleme") + `">`)
	u.preview(view, l("Draft", "Taslak"))
	u.w(`</aside>`)

	// Diagnostics: everything technical, behind one disclosure (§2).
	u.w(`<details class="pwa-details" id="` + overviewAnchorAlias + `"><summary>` + u.say("Diagnostics", "Tanılama") + `</summary><div id="panel-` + overviewAnchorAlias + `" tabindex="-1">`)
	u.w(`<ul class="pwa-facts">`)
	u.w(`<li><strong>` + u.say("Publication", "Yayın") + `</strong><span>` + esc(u.publicationLine(s)) + `</span></li>`)
	if s.Live != nil {
		if app, errs := config.Normalize(*s.Live, u.site); len(errs) == 0 {
			if raw, err := jsonUserFacingManifest(app); err == nil {
				u.w(`<li><strong>` + u.say("Manifest", "Manifest") + `</strong><span>` + esc(raw) + `</span></li>`)
			}
		}
	}
	u.w(`</ul>`)
	u.w(`<div class="pwa-toolbar">`)
	if s.Live != nil {
		u.w(linkButton(base()+manifestPath, l("View manifest", "Manifesti gör")))
	}
	u.w(`<button type="button" class="button" id="pwa-cache-purge" hidden>` + u.say("Purge page cache", "Sayfa önbelleğini temizle") + `</button>`)
	u.w(`<span class="pwa-muted" id="pwa-cache-purge-status" role="status"></span>`)
	u.w(`</div>`)
	u.liveCheck(s.Live, st)
	if s.Live != nil {
		u.w(`<h3 class="pwa-block-title">` + u.say("Unpublish", "Yayından kaldır") + `</h3><p class="pwa-muted">` + u.say("Removes the public install metadata. Your saved draft stays.", "Herkese açık yükleme bilgilerini kaldırır. Kayıtlı taslağınız kalır.") + `</p>`)
		u.action("unpublish", l("Unpublish", "Yayından kaldır"), false, ` data-unpublish`)
	}
	u.w(`</div></details>`)
	u.panelClose()
}

// readinessRow renders one honest readiness line: configuration is computed by
// the server, the other two are browser-local or manual by design.
func (u *adminUI) readinessRow(label string, state func() (string, string), action *featureAction) {
	detail, kind := state()
	u.w(`<li class="pwa-readiness-row"><div><strong>` + esc(label) + `</strong><span class="pwa-muted">` + esc(detail) + `</span></div><span class="pwa-pill pwa-` + kind + `">` + esc(readinessText(kind, u.l)) + `</span></li>`)
}

func readinessText(kind string, l translator) string {
	switch kind {
	case "ok":
		return l("Valid", "Geçerli")
	case "warn":
		return l("Attention", "Dikkat")
	}
	// R6: never say "Manual" for a state nobody verified. Configuration alone
	// does not prove that a browser will offer installation.
	return l("Not verified", "Doğrulanmadı")
}

func siteHost(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Host
}

// jsonUserFacingManifest is a compact, escaped manifest preview for the
// Diagnostics disclosure. It never invents data: it re-serializes the published
// configuration through the same projection rules the public route uses.
func jsonUserFacingManifest(app config.Config) (string, error) {
	raw, err := json.Marshal(config.Build(app))
	if err != nil {
		return "", err
	}
	out := string(raw)
	if len(out) > 900 {
		out = out[:900] + "…"
	}
	return out, nil
}

// --------------------------------------------------------------- App screen

// appFields renders the App screen controls: identity, branding, appearance and
// one Advanced disclosure. It is also stage 1 of the first-run setup, so both
// places submit exactly the same field names.
func (u *adminUI) appFields(c config.Config, locked bool) {
	l := u.l
	u.w(`<div class="pwa-form-grid">`)
	u.input("name", l("App name", "Uygulama adı"), c.Name, 120, l("Shown in the install window and on the home screen.", "Kurulum penceresinde ve ana ekranda gösterilir."), false)
	u.input("short_name", l("Short name", "Kısa ad"), c.ShortName, 32, l("Up to 12 characters fit under the icon.", "Simgenin altına en fazla 12 karakter sığar."), false)
	u.w(`</div>`)
	u.w(`<div class="pwa-field"><label for="pwa_description">` + u.say("Description", "Açıklama") + `</label><textarea id="pwa_description" name="description" rows="3" maxlength="1000" aria-describedby="pwa-description-help">` + esc(c.Description) + `</textarea><p id="pwa-description-help" class="pwa-muted">` + u.say("One or two sentences about your site.", "Siteniz hakkında bir iki cümle.") + ` <span data-counter="pwa_description">` + strconv.Itoa(len([]rune(c.Description))) + ` / 1000</span></p></div>`)

	// Icon: one source image, the browser resizes it (blueprint §2/§5).
	u.w(`<h3 class="pwa-block-title">` + u.say("App icon", "Uygulama simgesi") + `</h3><div class="pwa-brand-primary" id="pwa-icon-source-area">`)
	u.w(`<div class="pwa-icon-samples"><div class="pwa-icon-sample" role="group" aria-label="` + u.say("Icon preview", "Simge önizlemesi") + `">`)
	u.icon(c, "pwa-icon-64")
	u.w(`<span class="pwa-mask-label">` + u.say("Your icon", "Simgeniz") + `</span></div><div class="pwa-icon-sample"><span class="pwa-app-icon pwa-mask-preview pwa-icon-64">` + iconImage(u, c) + `</span><span class="pwa-mask-label">` + u.say("Masked on Android", "Android’de maskeli") + `</span></div></div><div>`)
	u.w(`<p class="pwa-muted">` + u.say("One square PNG or JPEG of at least 512 × 512 px. This browser makes the 192, 512 and 180 px sizes and uploads them to your Media Library.", "En az 512 × 512 piksel kare bir PNG veya JPEG. Bu tarayıcı 192, 512 ve 180 piksel boyutlarını oluşturup Medya Kitaplığı’na yükler.") + `</p>`)
	u.w(`<p class="pwa-muted">` + u.say("Masked preview: Android may crop the icon to a circle; keep the important part inside the safe zone.", "Maskeli önizleme: Android simgeyi daireye kırpabilir; önemli kısmı güvenli alanda tutun.") + `</p>`)
	u.w(`<div class="pwa-toolbar"><button type="button" class="button button-secondary" id="pwa-generate-icon" hidden>` + u.say("Choose source image", "Kaynak görsel seç") + `</button>`)
	if id := siteIconID(); id > 0 {
		u.w(`<button type="button" class="button" id="pwa-use-site-icon" data-site-icon="` + strconv.Itoa(id) + `" hidden>` + u.say("Use my site icon", "Site simgemi kullan") + `</button>`)
	}
	u.w(`</div><input type="file" accept="image/png,image/jpeg" id="pwa-icon-source" hidden><p class="pwa-muted" id="pwa-icon-status" role="status"></p></div></div>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("Colours", "Renkler") + `</h3><div class="pwa-form-grid">` + colorControl("theme", l("Theme colour", "Tema rengi"), c.Theme) + colorControl("background", l("Background colour", "Arka plan rengi"), c.Background) + `</div>`)

	u.w(`<h3 class="pwa-block-title">` + u.say("App behaviour", "Uygulama davranışı") + `</h3>`)
	u.segmented("display", l("How the app opens", "Uygulama nasıl açılır"), c.Display, []choice{
		{"standalone", l("Own window", "Kendi penceresi")},
		{"browser", l("Browser tab", "Tarayıcı sekmesi")},
		{"minimal-ui", l("Minimal controls", "Az kontrol")},
		{"fullscreen", l("Full screen", "Tam ekran")},
	})
	u.input("start", l("Start page", "Başlangıç sayfası"), c.Start, 512, l("The page opened at launch. / is the home page.", "Açılışta açılan sayfa. / ana sayfadır."), false)

	// The single Advanced disclosure of this screen.
	u.details(l("Advanced", "Gelişmiş"))
	u.input("app_id", l("Stable app ID", "Sabit uygulama kimliği"), c.ID, 512, l("Browsers use this to recognise the same app. It locks after first publication and cannot be reset. Moving the site to another address or subdirectory later means a different app: existing installs keep opening the old address, and visitors must install again.", "Tarayıcılar aynı uygulamayı bununla tanır. İlk yayından sonra kilitlenir ve sıfırlanamaz. Siteyi sonradan başka bir adrese veya alt dizine taşımak farklı bir uygulama demektir: mevcut kurulumlar eski adresi açmaya devam eder ve ziyaretçilerin yeniden yüklemesi gerekir."), locked)
	u.input("scope", l("App scope", "Uygulama kapsamı"), c.Scope, 512, l("/ covers the whole site; /news/ limits the app to that section. End with /.", "/ tüm siteyi, /haberler/ yalnızca o bölümü kapsar. / ile bitirin."), false)
	u.selectInput("lang", l("Language", "Dil"), c.Lang, []choice{{"en", "English"}, {"en-US", "English (United States)"}, {"en-GB", "English (UK)"}, {"tr", "Türkçe"}, {"tr-TR", "Türkçe (Türkiye)"}, {"de", "Deutsch"}, {"fr", "Français"}, {"es", "Español"}, {"ar", "العربية"}, {"ja", "日本語"}})
	u.selectInput("dir", l("Text direction", "Metin yönü"), c.Dir, []choice{{"auto", l("Automatic", "Otomatik")}, {"ltr", l("Left to right", "Soldan sağa")}, {"rtl", l("Right to left", "Sağdan sola")}})
	u.selectInput("orientation", l("Screen orientation", "Ekran yönü"), c.Orientation, []choice{{"any", l("Automatic", "Otomatik")}, {"portrait", l("Portrait", "Dikey")}, {"landscape", l("Landscape", "Yatay")}})
	u.w(`<h3>` + u.say("Icon generation", "Simge oluşturma") + `</h3><div class="pwa-form-grid"><div class="pwa-field"><label for="pwa-icon-padding">` + u.say("Icon padding", "Simge iç boşluğu") + `</label><select id="pwa-icon-padding"><option value="0">0%</option><option value="10">10%</option><option value="20">20%</option></select></div>`)
	u.w(`<label class="pwa-check-input"><input type="checkbox" id="pwa-icon-background"> ` + u.say("Fill transparent areas with the background colour", "Saydam alanları arka plan rengiyle doldur") + `</label></div>`)
	u.w(`<input type="hidden" name="pwa_inline_media" value="1">` + mediaHint(l) + `<div class="pwa-icon-list">` + mediaCard("icon192", "192 × 192 PNG", 192, c.Icon192, l) + mediaCard("icon512", "512 × 512 PNG", 512, c.Icon512, l) + mediaCard("apple", "180 × 180 PNG · Apple", 180, c.Apple, l) + `</div>`)
	u.closeDetails()
}

// iconImage is the <img> (or placeholder) of one icon frame, reused by the
// masked preview.
func iconImage(u *adminUI, c config.Config) string {
	src := u.mediaURL(c.Icon512)
	if src == "" {
		src = u.mediaURL(c.Icon192)
	}
	if src == "" {
		return `<span aria-hidden="true">▦</span>`
	}
	return `<img alt="" src="` + esc(src) + `">`
}

// segmented renders a 2-4 option choice as a segmented control. The native
// radio inputs stay in charge, so it works without JavaScript, keeps keyboard
// semantics and submits the same field name the rc.4 select used.
func (u *adminUI) segmented(name, label, value string, options []choice) {
	// R3: four short choices become a 2x2 grid; three or fewer stay a single
	// joined row. The segmented control never wraps one option onto its own line.
	class := "pwa-segmented"
	if len(options) > 3 {
		class += " pwa-segmented-grid"
	}
	u.w(`<fieldset class="` + class + `"><legend class="pwa-sr-only">` + esc(label) + `</legend>`)
	for _, opt := range options {
		checked := ""
		if opt.v == value {
			checked = ` checked`
		}
		u.w(`<label class="pwa-segment"><input type="radio" name="` + name + `" value="` + esc(opt.v) + `"` + checked + `><span>` + esc(opt.label) + `</span></label>`)
	}
	u.w(`</fieldset>`)
}

// ------------------------------------------------------------------ review

// reviewRow is one concrete change the review sheet lists.
type reviewRow struct{ Label, Value string }

// reviewChanges compares the draft with the last publication, in plain words.
func (u *adminUI) reviewChanges(s config.State, st studio.State) []reviewRow {
	l := u.l
	var rows []reviewRow
	live := config.Config{}
	if s.Live != nil {
		live = *s.Live
	}
	changed := func(label, from, to string) {
		if from != to {
			rows = append(rows, reviewRow{label, from + " → " + to})
		}
	}
	changed(l("App name", "Uygulama adı"), live.Name, s.Draft.Name)
	changed(l("Short name", "Kısa ad"), live.ShortName, s.Draft.ShortName)
	changed(l("Description", "Açıklama"), live.Description, s.Draft.Description)
	changed(l("Start page", "Başlangıç sayfası"), live.Start, s.Draft.Start)
	changed(l("Display", "Görünüm"), live.Display, s.Draft.Display)
	changed(l("Theme colour", "Tema rengi"), live.Theme, s.Draft.Theme)
	if countImages(live.Mobile) != countImages(s.Draft.Mobile) || countImages(live.Desktop) != countImages(s.Draft.Desktop) {
		rows = append(rows, reviewRow{l("Screenshots", "Ekran görüntüleri"), fmt.Sprintf(l("%d mobile · %d desktop", "%d mobil · %d masaüstü"), countImages(s.Draft.Mobile), countImages(s.Draft.Desktop))})
	}
	liveStudio := studio.Sections{}
	if st.Live != nil {
		liveStudio = *st.Live
	}
	onOff := func(on bool) string {
		if on {
			return l("on", "açık")
		}
		return l("off", "kapalı")
	}
	for _, item := range []struct {
		name       string
		from, to   bool
		liveUpdate bool
	}{
		{l("Custom installation window", "Özel kurulum penceresi"), liveStudio.Design.Enabled, st.Draft.Design.Enabled, false},
		{l("App download page", "Uygulama indirme sayfası"), liveStudio.Landing.Enabled, st.Draft.Landing.Enabled, false},
		{l("QR code", "QR kod"), liveStudio.QR.Enabled, st.Draft.QR.Enabled, false},
		{l("Install banner", "Kurulum banner'ı"), liveStudio.Promotion.Enabled, st.Draft.Promotion.Enabled, false},
	} {
		if item.from != item.to || (item.to && !item.liveUpdate) {
			rows = append(rows, reviewRow{item.name, onOff(item.to)})
		}
	}
	if len(rows) == 0 {
		rows = append(rows, reviewRow{l("Changes", "Değişiklikler"), l("Everything matches the published app.", "Her şey yayımlanan uygulamayla aynı.")})
	}
	return rows
}

// reviewSheet is the compact confirmation step between "Publish changes" and
// the write. It is a normal page state, so it works without JavaScript and can
// be reloaded; nothing is written until Confirm.
func (u *adminUI) reviewSheet(s config.State, st studio.State, issues []string) {
	l := u.l
	u.w(`<section class="pwa-review" id="pwa-review" role="region" aria-labelledby="pwa-review-title" tabindex="-1"><header><h2 id="pwa-review-title">` + u.say("Review & publish", "İncele ve yayınla") + `</h2><p class="pwa-muted">` + u.say("Nothing is published until you confirm.", "Onaylayana kadar hiçbir şey yayımlanmaz.") + `</p></header>`)
	u.w(`<h3 class="pwa-block-title">` + u.say("What will change", "Neler değişecek") + `</h3><dl class="pwa-summary pwa-review-changes">`)
	for _, row := range u.reviewChanges(s, st) {
		u.w(`<dt>` + esc(row.Label) + `</dt><dd>` + esc(row.Value) + `</dd>`)
	}
	u.w(`</dl>`)
	u.validationList(s.Draft, l)
	u.w(`<div class="pwa-toolbar"><button type="submit" class="button" name="pwa_action" value="cancel_review">` + u.say("Cancel", "İptal") + `</button><button type="submit" class="button button-primary" name="pwa_action" value="publish_confirm">` + u.say("Confirm publish", "Yayını onayla") + `</button></div>`)
	u.w(`</section>`)
}

// ------------------------------------------------------------------- Share

// shareSummary is the three-row landing view of Share & Promote: one row per
// feature with its state and the switch that opens its controls.
func (u *adminUI) shareSummary(s config.State, st studio.State, feature string) {
	u.w(`<div class="pwa-segmented pwa-feature-switch" role="group" aria-label="` + u.say("Promote feature", "Tanıtım özelliği") + `">`)
	for _, key := range destinations[destinationIndexFor("share")].Features {
		step := featureStep(key)
		active := ""
		if key == feature {
			active = ` aria-pressed="true"`
		}
		u.w(controlButton("pwa_tab", "share:"+key, u.panelLabel(step), "pwa-destination pwa-feature-tab", active))
	}
	u.w(`</div>`)
	u.featuresList(u.featureRows(s, st))
}

// panelLabel is the localized section label of a step.
func (u *adminUI) panelLabel(step int) string {
	meta := panelForStep(step)
	if u.l("en", "tr") == "tr" {
		return meta.LabelTR
	}
	return meta.LabelEN
}
