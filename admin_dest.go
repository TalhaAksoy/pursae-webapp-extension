package main

// RC.5 phase 2: the destination-level request handler.
//
// rc.4 posted one pwa_step per section, so a merged screen could not submit the
// fields of the sections it contains. The new shell renders a destination with
// one or more rc.4 panels, so this file applies exactly the panels the
// destination rendered: a save can never reset a field of a screen that was not
// on the page (blueprint §2). Legacy single-step posts keep going through the
// rc.4 branch in admin.go, so old forms and deep links still work unchanged.

import (
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"time"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

// destOutcome is everything one destination request changed or has to render.
type destOutcome struct {
	s        config.State
	st       studio.State
	revision string
	step     int

	justSaved        bool
	justPublished    bool
	purgeCache       bool
	publishFailed    bool
	review           bool
	confirmUnpublish bool
	setupRaw         string
	// setupFeature is the Share feature whose editor the request asked to open
	// (the "Set up" action of an off feature). It is a view state only.
	setupFeature string
	// dest and feature are the destination to render after the request.
	dest    int
	feature string

	notices []wpgo.PageNotice
	issues  []string

	designView    studio.Design
	landingView   studio.Landing
	qrView        studio.QR
	promotionView studio.Promotion

	fieldIssues     []studio.FieldError
	warnings        []studio.FieldError
	shotIssues      []studio.FieldError
	landingIssues   []studio.FieldError
	qrIssues        []studio.FieldError
	promotionIssues []studio.FieldError
	shotsSaved      bool
	shotAdded       bool
	shotsBatchAdded bool
	landingSaved    bool
	qrSaved         bool
	promotionSaved  bool

	// baseRevision/baseStudioRevision are the stored revisions this request
	// started from. stillCurrent compares them with a fresh read immediately
	// before a write, so a request that overlapped another writer aborts instead
	// of overwriting it. See stillCurrent for what this guard can and cannot do.
	baseRevision       string
	baseStudioRevision string
}

// stillCurrent re-reads both stored options and reports whether they still carry
// the revisions this request started from.
//
// The host has no compare-and-swap: an option write is last-write-wins, so this is
// the narrowest guard a plugin can build. It closes the window where two
// overlapping requests both read the state before either wrote it (the second
// would otherwise overwrite the first silently). It is NOT transactional: a write
// that lands between this read and the write below still wins. docs/security.md
// states exactly that, and no test claims otherwise.
func (o *destOutcome) stillCurrent(writeCore, writeStudio bool, l translator) bool {
	if writeCore && o.baseRevision != "" {
		if current, _, err := storedCoreRevision(); err == nil && current == o.baseRevision {
			return o.studioStillCurrent(writeStudio, l)
		}
		o.issues = append(o.issues, l("The saved configuration changed in another tab or session while this request was being saved. Nothing was saved. Reload the page and try again.", "Bu istek kaydedilirken kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
		return false
	}
	return o.studioStillCurrent(writeStudio, l)
}

// studioStillCurrent is the Studio half of stillCurrent.
func (o *destOutcome) studioStillCurrent(writeStudio bool, l translator) bool {
	if writeStudio && o.baseStudioRevision != "" {
		if stored, err := loadStudio(); err == nil && studioRevision(stored) != o.baseStudioRevision {
			o.issues = append(o.issues, l("The saved Studio settings changed in another tab or session while this request was being saved. Nothing was saved. Reload the page and try again.", "Bu istek kaydedilirken kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
			return false
		}
	}
	return true
}

// setupPanels lists the rc.4 panels a first-run stage actually renders.
func setupPanels(stage int) []int {
	switch stage {
	case 1:
		return []int{1, 2}
	case 2:
		return []int{3}
	}
	return nil
}

func (o *destOutcome) notice(kind, message string) {
	o.notices = append(o.notices, wpgo.PageNotice{Type: kind, Message: message})
}

// applyDraftPanels applies the draft fields of the given panels to the stored
// state. It returns whether anything changed and whether the candidate could be
// written; nothing is written here.
func (o *destOutcome) applyDraftPanels(core []int, studioPanels []int, form map[string]string, site string, l translator) (changedCore, changedStudio, ok bool) {
	s, st := o.s, o.st
	candidate := s.Draft
	if len(core) > 0 {
		for _, panel := range core {
			applyStep(&candidate, panel, form)
		}
		for _, panel := range core {
			if issues := checkDraftMedia(candidate, panel); len(issues) > 0 {
				o.issues = append(o.issues, issues...)
				return false, false, false
			}
		}
		if !draftSafe(candidate) {
			o.issues = append(o.issues, l("Some fields exceed the supported length or contain control characters.", "Bazı alanlar izin verilen uzunluğu aşıyor veya kontrol karakteri içeriyor."))
			return false, false, false
		}
		if s.Identity != "" {
			candidate.ID = s.Identity
		}
		changedCore = !reflect.DeepEqual(s.Draft, candidate)
		s.Draft = candidate
	}
	sections := st.Draft
	for _, panel := range studioPanels {
		next, ok := applyStudioPanel(panel, sections, form, site, l, o)
		if !ok {
			o.s, o.st = s, st
			// `next` is the parsed candidate (applyStudioPanel never writes); the
			// rejected submission is what must be rendered. Rendering the previous
			// `sections` silently reverted the form to the last saved values, so the
			// next save posted defaults and the design was lost without a word.
			o.st.Draft = next
			o.designView, o.landingView, o.qrView, o.promotionView = next.Design, next.Landing, next.QR, next.Promotion
			return false, false, false
		}
		sections = next
	}
	changedStudio = !reflect.DeepEqual(st.Draft, sections)
	st.Draft = sections
	// The rendered views always show the submitted values, saved or not.
	o.designView, o.landingView, o.qrView, o.promotionView = sections.Design, sections.Landing, sections.QR, sections.Promotion
	o.s, o.st = s, st
	return changedCore, changedStudio, true
}

// applyStudioPanel parses, normalizes and validates one Studio panel. It reuses
// the rc.4 form parsers and validators, so the same values are accepted whether
// they arrive from the single-section tab or from a merged screen.
func applyStudioPanel(panel int, sections studio.Sections, form map[string]string, site string, l translator, o *destOutcome) (studio.Sections, bool) {
	switch panel {
	case designStep:
		sections.Design = formDesign(form, sections.Design)
		sections = studio.Normalize(sections, site)
		o.fieldIssues = designFieldErrors(studio.Validate(sections, site))
		o.warnings = studio.Warnings(sections)
		if len(o.fieldIssues) > 0 {
			o.issues = append(o.issues, l("Some installation-window fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı kurulum penceresi alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
			return sections, false
		}
		return sections, true
	case shotsStep:
		list, err := parseScreenshotDesigns(form[shotDesignsField])
		if err != nil {
			o.issues = append(o.issues, l("The screenshot designs could not be read. Nothing was saved; reload the page and try again.", "Ekran görüntüsü tasarımları okunamadı. Hiçbir şey kaydedilmedi; sayfayı yenileyip tekrar deneyin."))
			return sections, false
		}
		sections.ScreenshotDesigns = list
		sections = studio.Normalize(sections, site)
		o.shotIssues = studio.ValidateScreenshotDesigns(sections.ScreenshotDesigns, site)
		if len(o.shotIssues) > 0 {
			o.issues = append(o.issues, l("Some screenshot designer values need attention. Nothing was saved; fix the marked fields and save again.", "Bazı ekran görüntüsü tasarımcısı değerleri düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
			return sections, false
		}
		return sections, true
	case landingStep:
		sections.Landing = formLanding(form, sections.Landing)
		sections = studio.Normalize(sections, site)
		o.landingIssues = landingFieldErrors(studio.ValidateLanding(sections.Landing, site))
		if len(o.landingIssues) > 0 {
			o.issues = append(o.issues, l("Some download-page fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı indirme sayfası alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
			return sections, false
		}
		return sections, true
	case qrStep:
		sections.QR = formQR(form, sections.QR)
		sections = studio.Normalize(sections, site)
		o.qrIssues = qrFieldErrors(studio.ValidateQR(sections.QR, site))
		if len(o.qrIssues) > 0 {
			o.issues = append(o.issues, l("Some QR code fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı QR kod alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
			return sections, false
		}
		return sections, true
	case promotionStep:
		sections.Promotion = formPromotion(form, sections.Promotion)
		sections = studio.Normalize(sections, site)
		o.promotionIssues = promotionFieldErrors(studio.ValidatePromotion(sections.Promotion))
		if len(o.promotionIssues) > 0 {
			o.issues = append(o.issues, l("Some install-banner fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı kurulum banner'ı alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
			return sections, false
		}
		return sections, true
	}
	return sections, true
}

// writeDraft writes the candidates. The core draft is written first and the
// Studio draft second; a Studio failure is reported without pretending the core
// write did not happen.
func (o *destOutcome) writeDraft(changedCore, changedStudio bool, l translator) bool {
	if !changedCore && !changedStudio {
		return true
	}
	if changedStudio {
		if _, err := studio.Encode(o.st); err != nil {
			o.issues = append(o.issues, l("The Studio settings cannot be stored within the size limit, so nothing was saved. Reduce the Studio data and try again.", "Studio ayarları boyut sınırına sığmadığı için hiçbir şey kaydedilmedi. Studio verisini azaltıp tekrar deneyin."))
			return false
		}
	}
	if !o.stillCurrent(changedCore, changedStudio, l) {
		return false
	}
	if changedCore {
		if err := writeOption(settingsKey, o.s); err != nil {
			o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
			return false
		}
	}
	if changedStudio {
		if err := writeOption(studio.OptionKey, o.st); err != nil {
			o.notice("error", l("The app draft was saved, but the Studio draft could not be. Try again.", "Uygulama taslağı kaydedildi ancak Studio taslağı kaydedilemedi. Tekrar deneyin."))
			return false
		}
	}
	o.justSaved = true
	o.notice("success", l("Draft saved.", "Taslak kaydedildi."))
	o.revision = stateRevision(o.s)
	return true
}

// publishNow performs the ordered core+Studio publication. It is the same
// algorithm as the rc.4 Publish section (binding, QR regeneration, write order),
// moved so the global action bar can use it from every screen.
func (o *destOutcome) publishNow(form map[string]string, l translator) {
	s, st := o.s, o.st
	app, errs := config.Normalize(s.Draft, home())
	if len(errs) > 0 {
		o.issues = append(o.issues, errs...)
		o.publishFailed = true
		return
	}
	if s.Identity != "" && s.Identity != app.ID {
		o.issues = append(o.issues, l("The published application identity cannot be changed.", "Yayımlanan uygulamanın kimliği değiştirilemez."))
		o.publishFailed = true
		return
	}
	corePending := s.Live == nil || !equalPublication(*s.Live, app)
	publishedRev := coreBinding(app, home())
	pendingStudio := studioPending(st, publishedRev)
	generated, qrErr := generateQR(st.Draft, home())
	qrRefresh := qrErr == nil && st.Live != nil && !studio.GeneratedEqual(st.Live.QR.Generated, generated)
	if !corePending && !pendingStudio && !qrRefresh {
		o.notice("info", l("Already published; nothing changed.", "Zaten yayımlandı; değişiklik yok."))
		return
	}
	if (pendingStudio || st.Live != nil) && form["pwa_studio_revision"] != studioRevision(st) {
		o.issues = append(o.issues, l("The saved Studio settings changed in another tab or session. Nothing was saved. Reload the page and try again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
		o.publishFailed = true
		return
	}
	if qrErr != nil {
		o.issues = append(o.issues, l("The QR code could not be generated, so nothing was published. ", "QR kod oluşturulamadığı için hiçbir şey yayımlanmadı. ")+qrProblem(qrErr))
		o.publishFailed = true
		return
	}
	if generated.Fallback {
		o.notice("info", l("The QR code encodes the website home because the download page is disabled or not published.", "İndirme sayfası kapalı veya yayımlanmamış olduğu için QR kod web sitesi ana sayfasını kodluyor."))
	}
	if !o.stillCurrent(true, pendingStudio || st.Live != nil, l) {
		o.publishFailed = true
		return
	}
	next := s
	if corePending {
		next.Live = &app
		next.Identity = app.ID
		next.Updated = time.Now().UTC().Format(time.RFC3339)
	}
	studioToWrite := studio.Publish(st, time.Now())
	studioToWrite.Live.QR.Generated = generated
	studioToWrite.CoreRev = publishedRev
	writeStudio := pendingStudio || st.Live != nil
	err := publishOrder(next, studioToWrite, corePending, writeStudio, writeOption)
	switch {
	case err == nil:
		o.s = next
		o.st = studioToWrite
		o.revision = stateRevision(next)
		o.justPublished = true
	case errors.Is(err, errStudioState):
		o.issues = append(o.issues, l("Studio settings cannot be stored within the size limit, so nothing was published. Reduce the Studio data and try again.", "Studio ayarları boyut sınırına sığmadığı için hiçbir şey yayımlanmadı. Studio verisini azaltıp tekrar deneyin."))
		o.publishFailed = true
	case errors.Is(err, errStudioWrite):
		o.publishFailed = true
		o.justPublished = corePending
		msg := l("Studio settings could not be saved. Nothing was changed; publish again to retry.", "Studio ayarları kaydedilemedi. Hiçbir şey değişmedi; yeniden yayımlayarak tekrar deneyin.")
		if corePending {
			msg = l("Web App published, but the Studio settings could not be saved. The previous Studio settings stay live; publish again to retry.", "Web App yayımlandı ancak Studio ayarları kaydedilemedi. Önceki Studio ayarları yayında kaldı; yeniden yayımlayarak tekrar deneyin.")
		}
		o.notice("error", msg)
		if persisted, e := load(); e == nil {
			o.s = persisted
		}
		o.revision = stateRevision(o.s)
	default:
		o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
		o.publishFailed = true
	}
}

// retryStudio is the idempotent repair of a half-written publication
// (RC.5 §18 A/B), unchanged from the rc.4 Publish section.
func (o *destOutcome) retryStudio(form map[string]string, l translator) {
	s, st := o.s, o.st
	if form["pwa_revision"] != o.revision {
		o.issues = append(o.issues, l("The saved configuration changed in another tab or session. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Sayfayı yenileyip tekrar deneyin."))
		return
	}
	next := st
	if s.Live == nil {
		if st.Live == nil && st.CoreRev == "" {
			o.notice("info", l("Nothing to repair: no Studio publication is left behind.", "Onarılacak bir şey yok: geride kalan Studio yayını yok."))
			return
		}
		next.Live = nil
		next.CoreRev = ""
	} else {
		rev := coreBinding(*s.Live, home())
		if rev == "" {
			o.issues = append(o.issues, l("The published Web App configuration is not valid, so the Studio publication cannot be completed. Fix the published configuration and publish again.", "Yayımlanan Web App yapılandırması geçerli olmadığı için Studio yayını tamamlanamıyor. Yayımlanan yapılandırmayı düzeltip yeniden yayımlayın."))
			return
		}
		next = studio.Publish(st, time.Now())
		generated, qrErr := generateQR(st.Draft, home())
		if qrErr != nil {
			o.issues = append(o.issues, l("The QR code could not be generated, so the Studio publication was not completed. ", "QR kod oluşturulamadığı için Studio yayını tamamlanmadı. ")+qrProblem(qrErr))
			return
		}
		next.Live.QR.Generated = generated
		next.CoreRev = rev
	}
	if _, err := studio.Encode(next); err != nil {
		o.issues = append(o.issues, l("The Studio settings cannot be stored within the size limit, so the publication was not completed. Reduce the Studio data and try again.", "Studio ayarları boyut sınırına sığmadığı için yayın tamamlanmadı. Studio verisini azaltıp tekrar deneyin."))
		return
	}
	if err := writeOption(studio.OptionKey, next); err != nil {
		o.notice("error", l("The Studio publication could not be completed. Nothing else was changed; try again.", "Studio yayını tamamlanamadı. Başka hiçbir şey değişmedi; tekrar deneyin."))
		return
	}
	o.st = next
	o.revision = stateRevision(s)
	// Same automatic purge as a publish: the repair changes what the public page
	// renders, and a cached page would otherwise keep hiding the restored
	// surfaces (RC.5 §18 A/B, p0-replay).
	o.purgeCache = true
	o.notice("success", l("Studio publication completed. Public Studio content matches the published Web App again.", "Studio yayını tamamlandı. Herkese açık Studio içeriği yayımlanan Web App ile yeniden eşleşiyor."))
}

// handleDestination is the whole POST path for the new shell.
//
// Two destinations matter here and they are not the same: the destination the
// form was RENDERED on (its hidden pwa_destination) decides which fields were
// submitted, and the destination the click TARGETS (pwa_tab) decides what is
// rendered next. Saving the target's panels would apply empty fields for a
// screen the administrator never saw, so the rendered destination always wins
// for the write.
func handleDestination(s config.State, st studio.State, r wpgo.AdminRequest, feature, setupRaw, revision string, l translator) destOutcome {
	form := r.Form
	rendered := destinationIndexFor(form["pwa_destination"])
	if rendered < 0 || rendered >= len(destinations) {
		rendered = 0
	}
	target, targetFeature := navTarget(form, rendered)
	renderedFeature := parseFeature(rendered, form)
	if feature == "" {
		feature = renderedFeature
	}
	o := destOutcome{
		s: s, st: st, revision: revision, step: defaultStep(target),
		baseRevision: revision, baseStudioRevision: studioRevision(st),
		dest: target, feature: targetFeature,
		designView: st.Draft.Design, landingView: st.Draft.Landing,
		qrView: st.Draft.QR, promotionView: st.Draft.Promotion,
	}
	if step := featureStep(targetFeature); step != 0 {
		o.step = step
	}
	action := form["pwa_action"]
	if setupRaw == "" {
		setupRaw = form["pwa_setup"]
	}
	setup := s.Identity == ""
	stage := setupStage(setupRaw)
	o.setupRaw = strconv.Itoa(stage)

	panels := renderedSteps(rendered, renderedFeature)
	// The first-run stages ARE the Overview, but only while the screen renders
	// the setup flow (step 0). A deep link to the publication panel (?step=5)
	// renders the management Overview and must never apply stage fields it did
	// not render.
	renderedStep, _ := strconv.Atoi(form["pwa_step"])
	if setup && rendered == destinationIndexFor("overview") && renderedStep == 0 {
		panels = setupPanels(stage)
	}
	core, studioPanels := coreDraftSteps(panels), studioDraftSteps(panels)

	saveDraft := func() bool {
		changedCore, changedStudio, ok := o.applyDraftPanels(core, studioPanels, form, home(), l)
		if !ok {
			return false
		}
		return o.writeDraft(changedCore, changedStudio, l)
	}

	switch {
	case strings.HasPrefix(action, "share_setup:"):
		// The single "Set up" action of an off Share feature opens its editor.
		// It writes nothing: the editor renders with the feature still off, so
		// the administrator sees the settings before enabling anything.
		o.setupFeature = strings.TrimPrefix(action, "share_setup:")
		// The action names the feature, so it works from the summary of any
		// other feature screen without a second form field.
		o.dest = destinationIndexFor("share")
		if step := featureStep(o.setupFeature); step != 0 {
			o.step = step
			o.feature = o.setupFeature
		} else {
			o.step = defaultStep(o.dest)
		}
		return o
	case strings.HasPrefix(action, "setup:"):
		// Stage navigation always saves what the stage rendered, then moves on.
		if len(core) > 0 || len(studioPanels) > 0 {
			saveDraft()
		}
		if len(o.issues) > 0 {
			// Stay on the stage that failed to save.
			return o
		}
		o.setupRaw = strconv.Itoa(setupStage(strings.TrimPrefix(action, "setup:")))
		o.dest = rendered
		o.feature = ""
		o.step = 0
		return o
	case action == "save":
		if form["pwa_revision"] != revision {
			o.issues = append(o.issues, l("The saved configuration changed in another tab or session. Nothing was saved. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
			return o
		}
		saveDraft()
		return o
	case action == "publish" || action == "review" || action == "publish_confirm":
		if form["pwa_revision"] != revision {
			o.issues = append(o.issues, l("The saved configuration changed in another tab or session. Nothing was saved. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
			o.publishFailed = action != "review"
			return o
		}
		// Publishing is a form submit: store the fields of the rendered panels
		// first, so what is on screen is what the review sheet and the publish
		// act on. This is a draft write, never a publication.
		if !saveDraft() {
			return o
		}
		if action == "publish_confirm" || setup {
			o.publishNow(form, l)
			return o
		}
		// Never publish straight from a screen: one confirmation first.
		o.review = true
		return o
	case strings.HasPrefix(action, "feature_off:"):
		// R2: "Turn off" on the Overview switches one optional feature off in the
		// DRAFT only. It writes nothing else, removes nothing from a page and is
		// guarded by both revisions, so a stale form cannot disable a module the
		// administrator has since changed.
		key := strings.TrimPrefix(action, "feature_off:")
		if form["pwa_revision"] != revision || form["pwa_studio_revision"] != studioRevision(st) {
			o.issues = append(o.issues, l("The saved settings changed in another tab or session. Nothing was turned off. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kapatılmadı. Sayfayı yenileyip tekrar deneyin."))
			return o
		}
		next := st.Draft
		name := ""
		switch key {
		case "design":
			next.Design.Enabled = false
			name = l("Custom installation window", "Özel kurulum penceresi")
		case "landing":
			next.Landing.Enabled = false
			name = l("App download page", "Uygulama indirme sayfası")
		case "qr":
			next.QR.Enabled = false
			name = l("QR code", "QR kod")
		case "promotion":
			next.Promotion.Enabled = false
			name = l("Install banner", "Kurulum banner'ı")
		default:
			return o
		}
		o.st.Draft = next
		if _, err := studio.Encode(o.st); err != nil {
			o.issues = append(o.issues, l("The Studio settings cannot be stored within the size limit, so nothing was turned off.", "Studio ayarları boyut sınırına sığmadığı için hiçbir şey kapatılmadı."))
			o.st.Draft = st.Draft
			return o
		}
		if err := writeOption(studio.OptionKey, o.st); err != nil {
			o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
			o.st.Draft = st.Draft
			return o
		}
		o.designView = o.st.Draft.Design
		o.notice("success", fmt.Sprintf(l("%s is off in the draft. Publish to apply it on your site.", "%s taslakta kapatıldı. Sitenizde uygulamak için yayımlayın."), name))
		return o
	case action == "cancel_review", action == "navigate":
		// "navigate" is the dialog's Discard choice: switch screens without
		// writing the edited fields.
		return o
	case action == "retry_studio":
		o.retryStudio(form, l)
		return o
	case action == "unpublish":
		o.confirmUnpublish = true
		return o
	case action == "cancel_unpublish":
		return o
	case action == "unpublish_confirm":
		if form["pwa_revision"] != revision {
			o.issues = append(o.issues, l("The saved configuration changed in another tab or session. Nothing was saved. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
			return o
		}
		if o.s.Live == nil {
			return o
		}
		if !o.stillCurrent(true, o.st.Live != nil || o.st.CoreRev != "", l) {
			return o
		}
		next := o.s
		next.Live = nil
		writeStudio := o.st.Live != nil || o.st.CoreRev != ""
		cleared := o.st
		cleared.Live = nil
		cleared.CoreRev = ""
		err := publishOrder(next, cleared, true, writeStudio, writeOption)
		switch {
		case err == nil:
			o.s, o.st = next, cleared
			o.revision = stateRevision(next)
			o.purgeCache = true
			o.notice("success", l("Web App unpublished. The page cache is purged automatically when possible, so visitors stop receiving the manifest link.", "Web App yayından kaldırıldı. Sayfa önbelleği mümkün olduğunda otomatik temizlenir; ziyaretçiler manifest bağlantısını almayı bırakır."))
		case errors.Is(err, errStudioWrite):
			o.s = next
			o.revision = stateRevision(next)
			o.notice("error", l("Web App unpublished, but the Studio settings could not be cleared. No public Studio content is shown any more; retry to finish the cleanup.", "Web App yayından kaldırıldı ancak Studio ayarları temizlenemedi. Herkese açık Studio içeriği artık gösterilmiyor; temizliği tamamlamak için yeniden deneyin."))
		default:
			o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarları kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
		}
		return o
	case action == "add_screenshot" || action == "add_screenshots":
		if !containsStep(studioPanels, shotsStep) {
			return o
		}
		if form["pwa_revision"] != revision {
			o.issues = append(o.issues, l("The saved configuration changed in another tab or session. Nothing was saved. Reload the page and try again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti. Hiçbir şey kaydedilmedi. Sayfayı yenileyip tekrar deneyin."))
			return o
		}
		if action == "add_screenshot" {
			width, wErr := strconv.Atoi(form["shot_width"])
			height, hErr := strconv.Atoi(form["shot_height"])
			if wErr != nil || hErr != nil {
				o.issues = append(o.issues, "shot_size")
				return o
			}
			next, code := appendDraftScreenshot(o.s.Draft, form["shot_group"], form["shot_src"], form["shot_mime"], strings.TrimSpace(form["shot_label"]), width, height, home())
			if code != "" {
				o.issues = append(o.issues, code)
				return o
			}
			o.s.Draft = next
			o.shotAdded = true
			if err := writeOption(settingsKey, o.s); err != nil {
				o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
				return o
			}
			o.revision = stateRevision(o.s)
			o.notice("success", l("Screenshot added to the draft screenshots. Publish to include it in the manifest.", "Ekran görüntüsü taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın."))
			return o
		}
		items, payloadErr := parseShotItems(form[shotItemsField])
		if payloadErr != nil {
			o.issues = append(o.issues, l("The batch screenshot list could not be read. Nothing was saved; export the batch again.", "Toplu ekran görüntüsü listesi okunamadı. Hiçbir şey kaydedilmedi; toplu dışa aktarmayı yeniden deneyin."))
			return o
		}
		next, rejects := appendDraftScreenshots(o.s.Draft, items, home())
		if len(rejects) > 0 {
			o.issues = append(o.issues, l("Some screenshots in this batch were refused, so none of them were added. Nothing was changed.", "Bu toplu işlemdeki bazı ekran görüntüleri reddedildiği için hiçbiri eklenmedi. Hiçbir şey değişmedi."))
			for _, rejected := range rejects {
				label := strings.TrimSpace(rejected.Label)
				if label == "" {
					label = l("untitled", "adsız")
				}
				o.issues = append(o.issues, "Screenshot "+strconv.Itoa(rejected.Index+1)+" ("+label+"): "+issue(rejected.Code, l))
			}
			return o
		}
		o.s.Draft = next
		o.shotsBatchAdded = true
		if err := writeOption(settingsKey, o.s); err != nil {
			o.issues = append(o.issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
			return o
		}
		o.revision = stateRevision(o.s)
		o.notice("success", l("Screenshots added to the draft screenshots in batch order. Publish to include them in the manifest.", "Ekran görüntüleri toplu işlem sırasıyla taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın."))
		return o
	default:
		// A destination/feature click is a submit button with no action: save
		// what the screen rendered, then let the new destination load (rc.4 did
		// the same for its core tabs).
		if len(core) == 0 && len(studioPanels) == 0 {
			return o
		}
		if form["pwa_revision"] != revision {
			return o
		}
		saveDraft()
		return o
	}
}

func containsStep(steps []int, want int) bool {
	for _, s := range steps {
		if s == want {
			return true
		}
	}
	return false
}
