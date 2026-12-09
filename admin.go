package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"reflect"
	"strconv"
	"strings"
	"time"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

var esc = html.EscapeString

// stateRevision detects stale administrator forms using the current saved state.
// It is not a distributed compare-and-swap: Pursae's Wasm option API has no CAS.
func stateRevision(s config.State) string {
	raw, _ := json.Marshal(s)
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:])
}

// storedCoreRevision is the revision of the stored core state exactly as the
// admin request computes it, i.e. with the one-way media migration applied. The
// write-time guard in admin_dest.go compares against this same value, so the two
// can never disagree about what "the revision the request started from" means.
func storedCoreRevision() (string, config.State, error) {
	s, err := load()
	if err != nil {
		return "", config.State{}, err
	}
	if !s.InlineMedia {
		migrateMedia(&s)
	}
	return stateRevision(s), s, nil
}

func equalPublication(a, b config.Config) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return bytes.Equal(x, y)
}

func admin(_ wpgo.Context, r wpgo.AdminRequest) wpgo.AdminResponse {
	if !r.User.Can("manage_options") {
		return wpgo.AdminResponse{}
	}
	t := tr()
	l := func(a, b string) string {
		if t {
			return b
		}
		return a
	}
	s, err := load()
	if err != nil {
		return wpgo.AdminResponse{Notices: []wpgo.PageNotice{{Type: "error", Message: l("Web App storage could not be read. No settings were overwritten.", "Web App verisi okunamadı. Hiçbir ayarın üzerine yazılmadı.")}}}
	}
	// Studio data is read tolerantly. An unreadable value renders as the all-off
	// defaults, is reported here, and is never overwritten by this request
	// unless the administrator publishes a changed Studio draft.
	st, studioErr := loadStudio()
	if !s.InlineMedia {
		migrateMedia(&s)
	}
	revision := stateRevision(s)
	// Every historical deep link still resolves: ?step=, ?tab=N|name,
	// ?section= and the new ?destination=. The result is the destination, the
	// anchored rc.4 panel and the Share & Promote sub-switch (blueprint §2).
	destIndex, step, feature := parseDestination(r.Query)
	setupRaw := r.Query["setup"]
	reviewMode, justSaved, publishFailed := false, false, false
	issues := []string{}
	notices := []wpgo.PageNotice{}
	if studioErr != nil {
		notices = append(notices, wpgo.PageNotice{Type: "error", Message: l("Studio settings could not be read, so Studio is treated as off. The stored Studio value was not overwritten; fix or remove it before using Studio.", "Studio ayarları okunamadığı için Studio kapalı kabul edilir. Kayıtlı Studio değerinin üzerine yazılmadı; Studio’yu kullanmadan önce değeri düzeltin veya kaldırın.")})
	}
	justPublished := false
	purgeCache := false
	var qrGenerated studio.Generated
	publishedRev := ""
	confirmUnpublish := false
	publishing, unpublishing := false, false
	designSaved := false
	landingSaved := false
	shotsSaved := false
	shotAdded := false
	shotsBatchAdded := false
	designView := st.Draft.Design
	landingView := st.Draft.Landing
	var designIssues, designWarnings []studio.FieldError
	var shotIssues []studio.FieldError
	var landingIssues []studio.FieldError
	qrView := st.Draft.QR
	var qrIssues []studio.FieldError
	qrSaved := false
	promotionView := st.Draft.Promotion
	var promotionIssues []studio.FieldError
	promotionSaved := false
	setupFeature := ""
	// A submission from the RC.5 shell always carries pwa_destination. It is
	// handled by the destination path, which applies exactly the panels the
	// screen rendered. Everything else keeps the rc.4 single-step contract.
	destMode := r.Method == "POST" && r.Form["pwa_destination"] != ""
	if destMode {
		out := handleDestination(s, st, r, feature, r.Form["pwa_setup"], revision, l)
		s, st, revision = out.s, out.st, out.revision
		destIndex, feature, step = out.dest, out.feature, out.step
		if out.setupRaw != "" {
			setupRaw = out.setupRaw
		}
		issues = append(issues, out.issues...)
		notices = append(notices, out.notices...)
		justPublished = out.justPublished
		purgeCache = out.purgeCache
		justSaved = out.justSaved
		publishFailed = out.publishFailed
		reviewMode = out.review
		confirmUnpublish = out.confirmUnpublish
		designView, landingView = out.designView, out.landingView
		qrView, promotionView = out.qrView, out.promotionView
		designIssues, designWarnings = out.fieldIssues, out.warnings
		shotIssues = out.shotIssues
		landingIssues = out.landingIssues
		qrIssues = out.qrIssues
		promotionIssues = out.promotionIssues
		shotsSaved, shotAdded, shotsBatchAdded = out.shotsSaved, out.shotAdded, out.shotsBatchAdded
		landingSaved, qrSaved, promotionSaved = out.landingSaved, out.qrSaved, out.promotionSaved
		setupFeature = out.setupFeature
		if reviewMode {
			step = defaultStep(destIndex)
		}
	}
	if r.Method == "POST" && !destMode {
		action := r.Form["pwa_action"]
		current, _ := strconv.Atoi(r.Form["pwa_step"])
		// A tab click always posts pwa_tab; the group buttons post the
		// destination section number, so navigation stays one form field.
		destination := 0
		tab := false
		if rawTab, present := r.Form["pwa_tab"]; present && rawTab != "" {
			destination = parseTab(map[string]string{"tab": rawTab})
			tab = true
		}
		changed := false
		studioDraftOnly := false
		corePending, pendingStudio := true, false
		if current >= 0 && current <= promotionStep {
			step = current
		}
		savesDraft := (tab || action == "save" || action == "next" || action == "back" || action == "review") && current >= 1 && current <= 4
		changesPublication := (action == "publish" && current == 5) || (action == "unpublish_confirm" && current == 0)
		// The install-experience designer stores its draft in the Studio option,
		// so it saves through the same form and nonce flow but its own revision
		// guard. Publishing still happens from the Publish tab, which writes the
		// core state and the Studio live copy in one ordered action (publish.go).
		designSave := action == "save" && current == designStep
		// The screenshot designer stores its design list in the same Studio draft
		// but guards it with the Studio revision only, and the "add to draft"
		// action writes the core draft with the core revision. Both stay drafts.
		shotsSave := action == "save" && current == shotsStep
		landingSave := action == "save" && current == landingStep
		// The QR tab stores its settings in the same Studio draft as the landing
		// page. The generated artifact stays a publish-time output: saving the tab
		// only writes the inputs.
		qrSave := action == "save" && current == qrStep
		// The promotion tab edits the Studio draft only, guarded by the Studio
		// revision, exactly like the other Studio tabs.
		promotionSave := action == "save" && current == promotionStep
		addScreenshot := action == "add_screenshot" && current == shotsStep
		// A batch is one ordered request: the browser exports and uploads every
		// selected design first, then posts the whole list. The server validates
		// each item in order and writes nothing when one is refused, so a partial
		// batch can never reach the draft (docs/studio/phase3.md, Phase 3
		// follow-up A1).
		addScreenshots := action == "add_screenshots" && current == shotsStep
		switch {
		case shotsSave:
			if studioErr != nil {
				issues = append(issues, l("Studio settings could not be read, so nothing was saved. Fix or remove the stored Studio value before designing screenshots.", "Studio ayarları okunamadığı için hiçbir şey kaydedilmedi. Ekran görüntülerini tasarlamadan önce kayıtlı Studio değerini düzeltin veya kaldırın."))
				step = shotsStep
				break
			}
			if r.Form["pwa_studio_revision"] != studioRevision(st) {
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				step = shotsStep
				break
			}
			list, payloadErr := parseScreenshotDesigns(r.Form[shotDesignsField])
			if payloadErr != nil {
				issues = append(issues, l("The screenshot designs could not be read. Nothing was saved; reload the page and try again.", "Ekran görüntüsü tasarımları okunamadı. Hiçbir şey kaydedilmedi; sayfayı yenileyip tekrar deneyin."))
				step = shotsStep
				break
			}
			candidate := st.Draft
			candidate.ScreenshotDesigns = list
			candidate = studio.Normalize(candidate, home())
			shotIssues = studio.ValidateScreenshotDesigns(candidate.ScreenshotDesigns, home())
			if len(shotIssues) > 0 {
				issues = append(issues, l("Some screenshot designer values need attention. Nothing was saved; fix the marked fields and save again.", "Bazı ekran görüntüsü tasarımcısı değerleri düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
				step = shotsStep
				break
			}
			st.Draft = candidate
			// The per-design budget alone can still exceed the whole-option
			// budget (8 x 8 KiB plus the rest of the Studio data). Refuse before
			// writing anything, exactly like the publish pre-flight.
			if _, encodeErr := studio.Encode(st); encodeErr != nil {
				issues = append(issues, l("The screenshot designs cannot be stored within the Studio size limit. Reduce the number or size of the designs and try again.", "Ekran görüntüsü tasarımları Studio boyut sınırına sığmadığı için saklanamıyor. Tasarım sayısını veya boyutunu azaltıp tekrar deneyin."))
				shotIssues = nil
				step = shotsStep
				break
			}
			changed = true
			studioDraftOnly = true
			shotsSaved = true
			step = shotsStep
		case addScreenshot:
			if r.Form["pwa_revision"] != revision {
				issues = append(issues, l("The saved configuration changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				step = shotsStep
				break
			}
			width, wErr := strconv.Atoi(r.Form["shot_width"])
			height, hErr := strconv.Atoi(r.Form["shot_height"])
			if wErr != nil || hErr != nil {
				issues = append(issues, "shot_size")
				step = shotsStep
				break
			}
			next, code := appendDraftScreenshot(s.Draft, r.Form["shot_group"], r.Form["shot_src"], r.Form["shot_mime"], strings.TrimSpace(r.Form["shot_label"]), width, height, home())
			if code != "" {
				issues = append(issues, code)
				step = shotsStep
				break
			}
			s.Draft = next
			changed = true
			shotAdded = true
			step = shotsStep
		case addScreenshots:
			if r.Form["pwa_revision"] != revision {
				issues = append(issues, l("The saved configuration changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				step = shotsStep
				break
			}
			items, payloadErr := parseShotItems(r.Form[shotItemsField])
			if payloadErr != nil {
				issues = append(issues, l("The batch screenshot list could not be read. Nothing was saved; export the batch again.", "Toplu ekran görüntüsü listesi okunamadı. Hiçbir şey kaydedilmedi; toplu dışa aktarmayı yeniden deneyin."))
				step = shotsStep
				break
			}
			next, rejects := appendDraftScreenshots(s.Draft, items, home())
			if len(rejects) > 0 {
				issues = append(issues, l("Some screenshots in this batch were refused, so none of them were added. Nothing was changed.", "Bu toplu işlemdeki bazı ekran görüntüleri reddedildiği için hiçbiri eklenmedi. Hiçbir şey değişmedi."))
				for _, rejected := range rejects {
					label := strings.TrimSpace(rejected.Label)
					if label == "" {
						label = l("untitled", "adsız")
					}
					issues = append(issues, fmt.Sprintf(l("Screenshot %d (%s): %s", "Ekran görüntüsü %d (%s): %s"), rejected.Index+1, label, issue(rejected.Code, l)))
				}
				step = shotsStep
				break
			}
			s.Draft = next
			changed = true
			shotsBatchAdded = true
			step = shotsStep
		case landingSave:
			if studioErr != nil {
				landingView = formLanding(r.Form, st.Draft.Landing)
				issues = append(issues, l("Studio settings could not be read, so nothing was saved. Fix or remove the stored Studio value before editing the landing page.", "Studio ayarları okunamadığı için hiçbir şey kaydedilmedi. Açılış sayfasını düzenlemeden önce kayıtlı Studio değerini düzeltin veya kaldırın."))
				step = landingStep
				break
			}
			if r.Form["pwa_studio_revision"] != studioRevision(st) {
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				landingView = st.Draft.Landing
				step = landingStep
				break
			}
			candidate := st.Draft
			candidate.Landing = formLanding(r.Form, st.Draft.Landing)
			candidate = studio.Normalize(candidate, home())
			landingView = candidate.Landing
			landingIssues = landingFieldErrors(studio.ValidateLanding(candidate.Landing, home()))
			if len(landingIssues) > 0 {
				issues = append(issues, l("Some landing page fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı açılış sayfası alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
				step = landingStep
				break
			}
			st.Draft = candidate
			changed = true
			studioDraftOnly = true
			landingSaved = true
			step = landingStep
		case qrSave:
			if studioErr != nil {
				qrView = formQR(r.Form, st.Draft.QR)
				issues = append(issues, l("Studio settings could not be read, so nothing was saved. Fix or remove the stored Studio value before editing the QR code.", "Studio ayarları okunamadığı için hiçbir şey kaydedilmedi. QR kodu düzenlemeden önce kayıtlı Studio değerini düzeltin veya kaldırın."))
				step = qrStep
				break
			}
			if r.Form["pwa_studio_revision"] != studioRevision(st) {
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				qrView = st.Draft.QR
				step = qrStep
				break
			}
			candidate := st.Draft
			candidate.QR = formQR(r.Form, st.Draft.QR)
			candidate = studio.Normalize(candidate, home())
			qrView = candidate.QR
			qrIssues = qrFieldErrors(studio.ValidateQR(candidate.QR, home()))
			if len(qrIssues) > 0 {
				issues = append(issues, l("Some QR code fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı QR kod alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
				step = qrStep
				break
			}
			st.Draft.QR = candidate.QR
			changed = true
			studioDraftOnly = true
			qrSaved = true
			step = qrStep
		case promotionSave:
			if studioErr != nil {
				promotionView = formPromotion(r.Form, st.Draft.Promotion)
				issues = append(issues, l("Studio settings could not be read, so nothing was saved. Fix or remove the stored Studio value before editing the install promotion.", "Studio ayarları okunamadığı için hiçbir şey kaydedilmedi. Yükleme tanıtımını düzenlemeden önce kayıtlı Studio değerini düzeltin veya kaldırın."))
				step = promotionStep
				break
			}
			if r.Form["pwa_studio_revision"] != studioRevision(st) {
				promotionView = formPromotion(r.Form, st.Draft.Promotion)
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				step = promotionStep
				break
			}
			candidate := st.Draft
			candidate.Promotion = formPromotion(r.Form, st.Draft.Promotion)
			candidate = studio.Normalize(candidate, home())
			promotionView = candidate.Promotion
			promotionIssues = promotionFieldErrors(studio.ValidatePromotion(candidate.Promotion))
			if len(promotionIssues) > 0 {
				issues = append(issues, l("Some install promotion fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı yükleme tanıtımı alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
				step = promotionStep
				break
			}
			st.Draft.Promotion = candidate.Promotion
			changed = true
			studioDraftOnly = true
			promotionSaved = true
			step = promotionStep
		case designSave:
			// An unreadable Studio value is never overwritten by a draft save: the
			// administrator must fix or remove it first (phase 1 contract).
			if studioErr != nil {
				designView = formDesign(r.Form, st.Draft.Design)
				issues = append(issues, l("Studio settings could not be read, so nothing was saved. Fix or remove the stored Studio value before designing the install interface.", "Studio ayarları okunamadığı için hiçbir şey kaydedilmedi. Yükleme arayüzünü tasarlamadan önce kayıtlı Studio değerini düzeltin veya kaldırın."))
				break
			}
			if r.Form["pwa_studio_revision"] != studioRevision(st) {
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				designView = formDesign(r.Form, st.Draft.Design)
				break
			}
			candidate := st.Draft
			candidate.Design = formDesign(r.Form, st.Draft.Design)
			candidate = studio.Normalize(candidate, home())
			designView = candidate.Design
			designIssues = designFieldErrors(studio.Validate(candidate, home()))
			designWarnings = studio.Warnings(candidate)
			if len(designIssues) > 0 {
				issues = append(issues, l("Some install-interface fields need attention. Nothing was saved; fix the marked fields and save again.", "Bazı yükleme arayüzü alanları düzeltilmeli. Hiçbir şey kaydedilmedi; işaretli alanları düzeltip yeniden kaydedin."))
				step = designStep
				break
			}
			st.Draft.Design = candidate.Design
			changed = true
			studioDraftOnly = true
			step = designStep
		case (savesDraft || changesPublication) && r.Form["pwa_revision"] != revision:
			issues = append(issues, l("The saved configuration changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
		case savesDraft:
			candidate := s.Draft
			applyStep(&candidate, current, r.Form)
			if issues = checkDraftMedia(candidate, current); len(issues) > 0 {
				break
			}
			if !draftSafe(candidate) {
				issues = append(issues, l("Some fields exceed the supported length or contain control characters.", "Bazı alanlar izin verilen uzunluğu aşıyor veya kontrol karakteri içeriyor."))
				break
			}
			if s.Identity != "" {
				candidate.ID = s.Identity
			}
			changed = !reflect.DeepEqual(s.Draft, candidate)
			s.Draft = candidate
			step = current
			if action == "next" {
				step++
			}
			if action == "back" {
				step--
			}
			if tab {
				step = destination
			}
			if action == "review" {
				step = 5
			}
		case tab:
			step = destination
		case action == "publish" && current == 5:
			candidate := s.Draft
			app, errors := config.Normalize(candidate, home())
			if len(errors) > 0 {
				issues = append(issues, errors...)
				break
			}
			if s.Identity != "" && s.Identity != app.ID {
				issues = append(issues, l("The published application identity cannot be changed.", "Yayımlanan uygulamanın kimliği değiştirilemez."))
				break
			}
			corePending = s.Live == nil || !equalPublication(*s.Live, app)
			// The binding of the publication this action is creating. The core value
			// that will be live is `app`, whether it is written now or was already
			// stored (equalPublication then holds for s.Live and app).
			publishedRev = coreBinding(app, home())
			pendingStudio = studioPending(st, publishedRev)
			// The QR artifact is always regenerated here, before any write, so a code
			// that no longer matches the site address or the landing destination is
			// refreshed by every publish — including a core-only publish and an
			// unchanged form (ARCHITECTURE §10.6, RC.5 §18 D).
			qrGenerated = studio.Generated{}
			generated, qrErr := generateQR(st.Draft, home())
			qrRefresh := qrErr == nil && st.Live != nil && !studio.GeneratedEqual(st.Live.QR.Generated, generated)
			if !corePending && !pendingStudio && !qrRefresh {
				// Publishing an unchanged draft is a no-op, but it must not look
				// like a silent failure: the administrator gets an explicit notice
				// and nothing is written.
				notices = append(notices, wpgo.PageNotice{Type: "info", Message: l("Already published; nothing changed.", "Zaten yayımlandı; değişiklik yok.")})
				break
			}
			// Every publish that writes the Studio option is published in the same
			// action, so the page revision that guarded the core form also guards the
			// Studio data (including a binding repair and a regenerated artifact).
			if (pendingStudio || st.Live != nil) && r.Form["pwa_studio_revision"] != studioRevision(st) {
				issues = append(issues, l("The saved Studio settings changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı Studio ayarları başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				break
			}
			if qrErr != nil {
				issues = append(issues, l("The QR code could not be generated, so nothing was published. "+qrProblem(qrErr), "QR kod oluşturulamadığı için hiçbir şey yayımlanmadı. "+qrProblem(qrErr)))
				step = qrStep
				break
			}
			qrGenerated = generated
			if generated.Fallback {
				notices = append(notices, wpgo.PageNotice{Type: "info", Message: l("The QR code encodes the website home because the landing page is disabled or not published.", "Açılış sayfası kapalı veya yayımlanmamış olduğu için QR kod web sitesi ana sayfasını kodluyor.")})
			}
			// Only touch the core state when it actually changes; a Studio-only
			// publish must leave the stored core bytes (and therefore the rendered
			// revision) untouched.
			if corePending {
				s.Live = &app
				s.Identity = app.ID
				s.Updated = time.Now().UTC().Format(time.RFC3339)
			}
			changed = true
			publishing = true
			step = 0
		case action == "unpublish" && current == 0 && s.Live != nil:
			confirmUnpublish = true
		case action == "unpublish_confirm" && current == 0 && s.Live != nil:
			s.Live = nil
			changed = true
			unpublishing = true
		case action == "retry_studio":
			// RC.5 §18 A/B: the idempotent repair of a publication whose second
			// write did not happen. It never touches the core state and it is safe to
			// run at any time.
			if r.Form["pwa_revision"] != revision {
				issues = append(issues, l("The saved configuration changed in another tab or session, or this page was opened before an update. Nothing was saved. Review the latest settings below or reload the page before trying again.", "Kayıtlı ayarlar başka bir sekmede veya oturumda değişti ya da bu sayfa bir güncellemeden önce açıldı. Hiçbir şey kaydedilmedi. Tekrar denemeden önce aşağıdaki son ayarları inceleyin veya sayfayı yenileyin."))
				break
			}
			next := st
			if s.Live == nil {
				// Nothing may be public, so the only repair is clearing a Studio live
				// copy that outlived the withdrawal.
				if st.Live == nil && st.CoreRev == "" {
					notices = append(notices, wpgo.PageNotice{Type: "info", Message: l("Nothing to repair: no Studio publication is left behind.", "Onarılacak bir şey yok: geride kalan Studio yayını yok.")})
					break
				}
				next.Live = nil
				next.CoreRev = ""
			} else {
				rev := coreBinding(*s.Live, home())
				if rev == "" {
					// The stored core publication no longer validates. Completing the
					// Studio write cannot make it render, and recording no binding would
					// hide the real problem, so the administrator is sent to the core
					// settings instead.
					issues = append(issues, l("The published Web App configuration is not valid, so the Studio publication cannot be completed. Fix the published configuration and publish again.", "Yayımlanan Web App yapılandırması geçerli olmadığı için Studio yayını tamamlanamıyor. Yayımlanan yapılandırmayı düzeltip yeniden yayımlayın."))
					break
				}
				next = studio.Publish(st, time.Now())
				generated, qrErr := generateQR(st.Draft, home())
				if qrErr != nil {
					issues = append(issues, l("The QR code could not be generated, so the Studio publication was not completed. "+qrProblem(qrErr), "QR kod oluşturulamadığı için Studio yayını tamamlanmadı. "+qrProblem(qrErr)))
					step = qrStep
					break
				}
				next.Live.QR.Generated = generated
				next.CoreRev = rev
			}
			if _, encodeErr := studio.Encode(next); encodeErr != nil {
				issues = append(issues, l("The Studio settings cannot be stored within the size limit, so the publication was not completed. Reduce the Studio data and try again.", "Studio ayarları boyut sınırına sığmadığı için yayın tamamlanmadı. Studio verisini azaltıp tekrar deneyin."))
				break
			}
			if writeErr := writeOption(studio.OptionKey, next); writeErr != nil {
				notices = append(notices, wpgo.PageNotice{Type: "error", Message: l("The Studio publication could not be completed. Nothing else was changed; try again.", "Studio yayını tamamlanamadı. Başka hiçbir şey değişmedi; tekrar deneyin.")})
				break
			}
			st = next
			revision = stateRevision(s)
			// The repair changes what the public page renders, so the same
			// automatic page-cache purge a publish performs is requested here too;
			// otherwise a cached page keeps hiding the surfaces the retry restored.
			purgeCache = true
			notices = append(notices, wpgo.PageNotice{Type: "success", Message: l("Studio publication completed. Public Studio content matches the published Web App again.", "Studio yayını tamamlandı. Herkese açık Studio içeriği yayımlanan Web App ile yeniden eşleşiyor.")})
		}
		if changed {
			input := s.Draft
			ordered := publishing || unpublishing
			studioToWrite := st
			writeCore, writeStudio := true, false
			switch {
			case publishing:
				studioToWrite = studio.Publish(st, time.Now())
				// The artifact generated by the publish step above is what goes
				// live; the draft keeps only the inputs (canonical drops
				// generated), so a later publish regenerates from the settings.
				studioToWrite.Live.QR.Generated = qrGenerated
				// The live copy always carries the binding of the core publication it
				// was published with, and an existing live copy is always rewritten
				// from the current draft: stale Studio data can never be revived as-is.
				studioToWrite.CoreRev = publishedRev
				writeCore = corePending
				writeStudio = pendingStudio || st.Live != nil
			case unpublishing:
				// Unpublishing removes the public install metadata; leaving a
				// published banner/dialog behind would advertise an app that is no
				// longer published, so the live Studio copy is cleared in the same
				// ordered action. If this write fails, every public Studio surface is
				// already suppressed because there is no core publication, and the
				// admin offers the retry above.
				writeStudio = st.Live != nil || st.CoreRev != ""
				studioToWrite.Live = nil
				studioToWrite.CoreRev = ""
			}
			var err error
			switch {
			case ordered:
				err = publishOrder(s, studioToWrite, writeCore, writeStudio, writeOption)
			case studioDraftOnly:
				// The install-experience designer edits the Studio draft only; the
				// core rc.2 state (and therefore every published byte) stays as it is
				// until the Publish tab writes both in one ordered action.
				err = writeOption(studio.OptionKey, st)
			default:
				err = writeOption(settingsKey, s)
			}
			switch {
			case err == nil:
				revision = stateRevision(s)
				if ordered {
					st = studioToWrite
				}
				if studioDraftOnly {
					designSaved = true
				}
				msg := l("Draft saved.", "Taslak kaydedildi.")
				if designSaved {
					msg = l("Install experience draft saved. Nothing is public until you publish.", "Yükleme deneyimi taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.")
				}
				if shotsSaved {
					msg = l("Screenshot designs draft saved. Nothing is public until you publish.", "Ekran görüntüsü tasarımları taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.")
				}
				if landingSaved {
					msg = l("Landing page draft saved. Nothing is public until you publish.", "Açılış sayfası taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.")
				}
				if qrSaved {
					msg = l("QR code draft saved. Nothing is public until you publish.", "QR kod taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.")
				}
				if promotionSaved {
					msg = l("Install promotion draft saved. Nothing is public until you publish.", "Yükleme tanıtımı taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.")
				}
				if shotAdded {
					msg = l("Screenshot added to the draft screenshots. Publish to include it in the manifest.", "Ekran görüntüsü taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın.")
				}
				if shotsBatchAdded {
					msg = l("Screenshots added to the draft screenshots in batch order. Publish to include them in the manifest.", "Ekran görüntüleri toplu işlem sırasıyla taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın.")
				}
				if publishing {
					justPublished = true
				} else {
					if unpublishing {
						purgeCache = true
						msg = l("Web App unpublished. The page cache is purged automatically when possible, so visitors stop receiving the manifest link.", "Web App yayından kaldırıldı. Sayfa önbelleği mümkün olduğunda otomatik temizlenir; ziyaretçiler manifest bağlantısını almayı bırakır.")
					}
					notices = append(notices, wpgo.PageNotice{Type: "success", Message: msg})
				}
			case errors.Is(err, errStudioState):
				// Pre-flight failed: nothing was written, so the published site is
				// exactly as before. Report it and keep the administrator on the
				// page they submitted.
				step = current
				notices = append(notices, wpgo.PageNotice{Type: "error", Message: l("Studio settings cannot be stored within the size limit, so nothing was published. Reduce the Studio data and try again.", "Studio ayarları boyut sınırına sığmadığı için hiçbir şey yayımlanmadı. Studio verisini azaltıp tekrar deneyin.")})
				if persisted, e := load(); e == nil {
					s = persisted
				}
				revision = stateRevision(s)
			case errors.Is(err, errStudioWrite):
				// A Studio write is always the last write. When the core write also
				// ran it succeeded, so the app is published and only the previous
				// Studio value stays live; the publication is then incomplete (the
				// binding no longer matches, so nothing Studio-owned renders) and the
				// retry above completes it.
				justPublished = corePending
				step = 0
				msg := l("Studio settings could not be saved. Nothing was changed; publish again to retry.", "Studio ayarları kaydedilemedi. Hiçbir şey değişmedi; yeniden yayımlayarak tekrar deneyin.")
				switch {
				case unpublishing:
					msg = l("Web App unpublished, but the Studio settings could not be cleared. No public Studio content is shown any more; retry to finish the cleanup.", "Web App yayından kaldırıldı ancak Studio ayarları temizlenemedi. Herkese açık Studio içeriği artık gösterilmiyor; temizliği tamamlamak için yeniden deneyin.")
				case corePending:
					msg = l("Web App published, but the Studio settings could not be saved. The previous Studio settings stay live; publish again to retry.", "Web App yayımlandı ancak Studio ayarları kaydedilemedi. Önceki Studio ayarları yayında kaldı; yeniden yayımlayarak tekrar deneyin.")
				}
				notices = append(notices, wpgo.PageNotice{Type: "error", Message: msg})
				if persisted, e := load(); e == nil {
					s = persisted
				}
				revision = stateRevision(s)
			default:
				issues = append(issues, l("Settings could not be saved. Check plugin permissions and storage.", "Ayarlar kaydedilemedi. Eklenti izinlerini ve depolamayı kontrol edin."))
				if persisted, e := load(); e == nil {
					s = persisted
				}
				if current >= 1 && current <= 4 {
					step = current
					s.Draft = input
				}
				if current == designStep {
					step = designStep
				}
				if current == shotsStep {
					step = shotsStep
				}
				if current == landingStep {
					step = landingStep
				}
				if current == qrStep {
					step = qrStep
				}
				if current == promotionStep {
					step = promotionStep
				}
			}
		}
	}
	if r.Method == "POST" && !destMode {
		// A legacy single-step post has no query string, so the destination is
		// the one that owns the section it handled (and its feature sub-switch).
		destIndex = destinationForStep(step)
		feature = parseFeature(destIndex, r.Form)
		if f := featureForStep(step); f != "" {
			feature = f
		}
	}
	// RC.5 §18 A/B: a Studio live copy that does not belong to the stored core
	// publication is an incomplete publication. Every public Studio surface is
	// suppressed already (publication.go); it is reported ONLY while it is still
	// incomplete after this request, and the screen then offers the idempotent
	// retry, so a successful repair replaces both with the success notice.
	publicationStale := studioErr == nil && studioPublicationStale(st, s.Live, home())
	if publicationStale {
		notices = append(notices, wpgo.PageNotice{Type: "error", Message: l("The Studio publication is incomplete: the published Studio settings belong to a different Web App publication, so they are not shown on the public site. Retry below to complete the Studio write; publishing again does the same.", "Studio yayını tamamlanmadı: yayımlanan Studio ayarları farklı bir Web App yayınına ait olduğu için herkese açık sitede gösterilmiyor. Studio yazımını tamamlamak için aşağıdan yeniden deneyin; yeniden yayımlamak da aynı işi yapar.")})
	}
	return wpgo.AdminResponse{
		HTML:    `<input type="hidden" name="pwa_revision" value="` + revision + `">` + renderAdminView(s, st, adminRender{Step: step, Dest: destIndex, Feature: feature, SetupRaw: setupRaw, Review: reviewMode, State: s, JustSaved: justSaved, PublishFailed: publishFailed, Issues: issues, FieldIssues: designIssues, Warnings: designWarnings, ShotIssues: shotIssues, ShotsSaved: shotsSaved, ShotAdded: shotAdded, ShotsBatchAdded: shotsBatchAdded, Landing: landingView, LandingIssues: landingIssues, LandingSaved: landingSaved, JustPublished: justPublished, PurgeCache: purgeCache, ConfirmUnpublish: confirmUnpublish, Design: designView, QR: qrView, QRIssues: qrIssues, QRSaved: qrSaved, Promotion: promotionView, PromotionIssues: promotionIssues, PromotionSaved: promotionSaved, SetupFeature: setupFeature, PublicationStale: publicationStale}, l),
		Notices: notices,
	}
}

func applyStep(c *config.Config, step int, f map[string]string) {
	get := func(k string) string { return strings.TrimSpace(f[k]) }
	switch step {
	case 1:
		c.Name = get("name")
		c.ShortName = get("short_name")
		c.Description = get("description")
		c.ID = get("app_id")
		c.Start = get("start")
		c.Scope = get("scope")
		c.Lang = get("lang")
		c.Dir = get("dir")
	case 2:
		c.Theme = get("theme")
		c.Background = get("background")
		c.Display = get("display")
		c.Orientation = get("orientation")
		if f["pwa_inline_media"] == "1" {
			c.Icon192 = formImage(f, "icon192")
			c.Icon512 = formImage(f, "icon512")
			c.Apple = formImage(f, "apple")
		}
	case 3:
		group := func(name string, n int) []config.Image {
			out := make([]config.Image, n)
			for i := 0; i < n; i++ {
				id := mediaName(name, i+1)
				out[i] = formImage(f, id)
			}
			return out
		}
		c.Mobile = group("mobile", config.MobileLimit)
		c.Desktop = group("desktop", config.DesktopLimit)
	case 4:
		c.InstallLabel = get("install_label")
		c.Categories = get("categories")
		c.Shortcuts = make([]config.Shortcut, config.ShortcutLimit)
		for i := range c.Shortcuts {
			id := mediaName("shortcut", i+1)
			c.Shortcuts[i] = config.Shortcut{Name: get(id + "_name"), Target: get(id + "_url"), Description: get(id + "_desc")}
		}
	}
}
func draftSafe(c config.Config) bool {
	if !config.Description(c.Description) || !config.Text(c.Categories, 350) {
		return false
	}
	for _, sc := range c.Shortcuts {
		if !config.Text(sc.Name, 64) || !config.Text(sc.Target, 512) || !config.Text(sc.Description, 160) {
			return false
		}
	}
	for _, s := range []string{c.Name, c.ShortName, c.Start, c.ID, c.Scope, c.Lang, c.Dir, c.Display, c.Orientation, c.Theme, c.Background, c.InstallLabel} {
		if !config.Text(s, 1000) {
			return false
		}
	}
	for _, list := range [][]config.Image{c.Mobile, c.Desktop} {
		for _, i := range list {
			if !config.Text(i.Label, 100) {
				return false
			}
		}
	}
	return true
}
func formImage(f map[string]string, id string) config.Image {
	src := strings.TrimSpace(f[id+"_src"])
	if src == "" {
		return config.Image{}
	}
	w, _ := strconv.Atoi(f[id+"_w"])
	h, _ := strconv.Atoi(f[id+"_h"])
	return config.Image{Src: src, Width: w, Height: h, Label: strings.TrimSpace(f[id+"_label"])}
}
func issue(code string, l func(string, string) string) string {
	switch code {
	case "name", "short_name":
		return l("Enter a valid application name and short name.", "Geçerli uygulama adı ve kısa ad girin.")
	case "paths":
		return l("Application ID, launch path and app scope must be site-relative paths, starting with /. Scope must end in / and contain the launch path. Example: scope /news/ and launch /news/latest/.", "Uygulama kimliği, başlangıç yolu ve kapsam / ile başlayan site içi yollar olmalı. Kapsam / ile bitmeli ve başlangıç yolunu içermeli. Örnek: kapsam /haberler/, başlangıç /haberler/son/.")
	case "description":
		return l("Keep the application description under 1,000 characters and remove unsupported control characters.", "Uygulama açıklamasını en fazla 1.000 karakterde tutun; desteklenmeyen kontrol karakterlerini kaldırın.")
	case "install_label":
		return l("Keep the installation button label under 80 characters.", "Yükleme düğmesi etiketini en fazla 80 karakterde tutun.")
	case "language":
		return l("Check the language tag and direction.", "Dil etiketini ve yönü kontrol edin.")
	case "appearance":
		return l("Check theme colors, display mode and orientation.", "Tema renklerini, görünümü ve yönü kontrol edin.")
	case "categories":
		return l("Use up to ten comma-separated category keywords.", "Virgülle ayırarak en fazla on kategori sözcüğü girin.")
	case "icon192":
		return l("The 192 × 192 app icon is missing or invalid. Open Branding and upload a square 192 × 192 PNG.", "192 × 192 uygulama simgesi eksik veya geçersiz. Görünüm sekmesinden kare 192 × 192 PNG yükleyin.")
	case "icon512":
		return l("The 512 × 512 app icon is missing or invalid. Open Branding and upload a square 512 × 512 PNG.", "512 × 512 uygulama simgesi eksik veya geçersiz. Görünüm sekmesinden kare 512 × 512 PNG yükleyin.")
	case "apple":
		return l("Use a square 180 × 180 PNG for Apple touch, or remove this optional icon.", "Apple simgesi için kare 180 × 180 PNG kullanın veya bu isteğe bağlı simgeyi kaldırın.")
	case "shot_group":
		return l("Choose the mobile or desktop screenshot group.", "Mobil veya masaüstü ekran görüntüsü grubunu seçin.")
	case "shot_src":
		return l("Use a same-site Media Library PNG or JPEG URL. The file must have been uploaded with the Save to Media Library action.", "Site içi bir Medya Kitaplığı PNG veya JPEG adresi kullanın. Dosya, Medya Kitaplığı’na kaydet eylemiyle yüklenmiş olmalı.")
	case "shot_mime":
		return l("The image format does not match its file extension. Export a PNG or JPEG and upload it again.", "Görsel biçimi dosya uzantısıyla uyuşmuyor. Bir PNG veya JPEG dışa aktarıp yeniden yükleyin.")
	case "shot_label":
		return l("Keep the screenshot label under 100 characters without control characters.", "Ekran görüntüsü etiketini kontrol karakteri olmadan en fazla 100 karakterde tutun.")
	case "shot_size":
		return l("Each side must be between 320 and 3,840 pixels. Choose a preset or a custom size inside that range.", "Her kenar 320–3.840 piksel olmalı. Bu aralıkta bir hazır boyut veya özel boyut seçin.")
	case "shot_ratio":
		return l("The longer side must be at most 2.3 times the shorter side. Choose another preset.", "Uzun kenar kısa kenarın en fazla 2,3 katı olabilir. Başka bir hazır boyut seçin.")
	case "shot_group_ratio":
		return l("Its aspect ratio does not match the other screenshots in this group. Choose the other group or export a matching size.", "En-boy oranı bu gruptaki diğer ekran görüntüleriyle uyuşmuyor. Diğer grubu seçin veya uyumlu bir boyut dışa aktarın.")
	case "shot_count":
		return l("This screenshot group is full. Remove a screenshot in the Screenshots tab first.", "Bu ekran görüntüsü grubu dolu. Önce Ekran görüntüleri sekmesinden bir görüntü kaldırın.")
	case "shot_duplicate":
		return l("That image is already in this screenshot group.", "Bu görsel zaten bu ekran görüntüsü grubunda.")
	default:
		if strings.HasPrefix(code, "shortcut_") {
			return code + ": " + l("Enter a name and internal path within the application scope.", "Bir ad ve uygulama kapsamı içinde bir site yolu girin.")
		}
		if strings.HasPrefix(code, "mobile_") || strings.HasPrefix(code, "desktop_") {
			group, index, _ := strings.Cut(code, "_")
			title := l("Mobile screenshot", "Mobil ekran görüntüsü")
			if group == "desktop" {
				title = l("Desktop screenshot", "Masaüstü ekran görüntüsü")
			}
			index, reason, _ := strings.Cut(index, ":")
			var message string
			switch reason {
			case "label":
				message = l("Shorten the label to 100 characters or fewer.", "Etiketi en fazla 100 karakter olacak şekilde kısaltın.")
			case "size":
				message = l("Each side must be between 320 and 3,840 pixels. Resize and upload again.", "Her kenar 320–3.840 piksel olmalı. Yeniden boyutlandırıp yükleyin.")
			case "ratio":
				message = l("The longer side must be at most 2.3 times the shorter side. Crop and upload again.", "Uzun kenar kısa kenarın en fazla 2,3 katı olmalı. Kırpıp tekrar yükleyin.")
			case "group_ratio":
				message = l("Its aspect ratio does not match the other images in this group. Crop or resize it to match the first valid screenshot.", "En-boy oranı bu gruptaki diğer görsellerle uyuşmuyor. İlk geçerli ekran görüntüsüne uyacak şekilde kırpın veya yeniden boyutlandırın.")
			default:
				message = l("Upload a public PNG or JPEG using this application's upload control.", "Uygulamanın yükleme alanından herkese açık bir PNG veya JPEG yükleyin.")
			}
			return title + " " + index + ": " + message
		}
		return code
	}
}
