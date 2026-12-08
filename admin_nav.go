package main

// RC.5 phase 2: the admin navigation model.
//
// rc.4 had eleven sections in three implementation-shaped groups (Build,
// Promote, Manage). The blueprint (docs/studio/rc5-ux-blueprint.md §2) replaces
// them with five goal-shaped destinations:
//
//	Overview · App · Screenshots · Installation · Share & Promote
//
// The eleven rc.4 sections keep their stable step numbers because they are also
// the form contract, the stored deep links and the anchors the older harnesses
// use. A destination renders one or more of those sections as panels; every
// historical ?step=N, ?tab=N|name, ?section= and the pwa_tab/pwa_step form
// fields still resolve to the destination that now owns the content, and the
// matching panel is marked for scrolling/focus.
//
// The panel anchors (#panel-<name>) are stable public identifiers: the admin
// scripts scroll to them, the review sheet links blocking errors to them, and
// the Go tests pin the mapping for every rc.4 value.

import (
	"strconv"
	"strings"
)

// panelMeta describes one rc.4 section as it appears inside a destination.
type panelMeta struct {
	Step    int
	Anchor  string // #panel-<anchor>
	LabelEN string
	LabelTR string
	DescEN  string
	DescTR  string
}

// panels is the single source of section names, one per stable step number.
var panels = []panelMeta{
	{0, "overview", "Overview", "Genel bakış",
		"Your app at a glance.", "Uygulamanıza genel bir bakış."},
	{1, "identity", "App identity", "Uygulama kimliği",
		"Name, short name and description.", "Ad, kısa ad ve açıklama."},
	{2, "branding", "Branding", "Marka görünümü",
		"Icon, colours and how the app opens.", "Simge, renkler ve uygulamanın açılışı."},
	{3, "screenshots", "Screenshots", "Ekran görüntüleri",
		"Pictures of your site shown when people install.", "Kurulumda gösterilen site görüntüleri."},
	{4, "installation", "Installation options", "Kurulum seçenekleri",
		"How the install button looks and where it appears.", "Kurulum düğmesinin görünümü ve yeri."},
	{5, "publish", "Publication", "Yayın",
		"Readiness, live check and publication details.", "Hazırlık, canlı kontrol ve yayın ayrıntıları."},
	{designStep, "experience", "Custom installation window", "Özel kurulum penceresi",
		"A branded window shown before the browser's own install dialog.", "Tarayıcının kendi penceresinden önce gösterilen markalı pencere."},
	{shotsStep, "designer", "Screenshot designer", "Ekran görüntüsü tasarımcısı",
		"Turn a screenshot into a store-style promo image in this browser.", "Bir ekran görüntüsünü bu tarayıcıda mağaza tarzı görsele dönüştürün."},
	{landingStep, "landing", "App download page", "Uygulama indirme sayfası",
		"A page on your site where visitors learn about your app and install it.", "Ziyaretçilerin uygulamanızı tanıyıp yüklediği, sitenizdeki bir sayfa."},
	{qrStep, "qr", "QR code", "QR kod",
		"People scan it with their phone to open your site or download page.", "Telefonla okutulup sitenizi veya indirme sayfanızı açar."},
	{promotionStep, "promotion", "Install banner", "Kurulum banner'ı",
		"Invite visitors to install your app while they browse.", "Ziyaretçileri gezinirken uygulamanızı yüklemeye davet edin."},
}

// destination is one primary navigation destination.
type destination struct {
	Key     string
	LabelEN string
	LabelTR string
	// Purpose is the one sentence shown under the destination title.
	PurposeEN string
	PurposeTR string
	// Panels lists the rc.4 sections the destination renders, in order. Step 5
	// has no panel of its own: it is folded into the Overview readiness rows and
	// the global action bar, and only keeps its anchor.
	Panels []int
	// Features lists the sub-switch of a destination that groups several
	// optional features (Share & Promote: download page, QR code, banner).
	Features []string
}

// destinations is the single source of the navigation order.
var destinations = []destination{
	{
		Key: "overview", LabelEN: "Overview", LabelTR: "Genel bakış",
		PurposeEN: "Your app at a glance.", PurposeTR: "Uygulamanıza genel bir bakış.",
		Panels: []int{0, 5},
	},
	{
		Key: "app", LabelEN: "App", LabelTR: "Uygulama",
		PurposeEN: "Name, icon and how your app looks.", PurposeTR: "Ad, simge ve uygulamanızın görünümü.",
		Panels: []int{1, 2},
	},
	{
		Key: "screenshots", LabelEN: "Screenshots", LabelTR: "Ekran görüntüleri",
		PurposeEN: "Pictures of your site shown when people install.", PurposeTR: "Kurulumda gösterilen site görüntüleri.",
		Panels: []int{3, shotsStep},
	},
	{
		Key: "installation", LabelEN: "Installation", LabelTR: "Kurulum",
		PurposeEN: "How visitors install your app.", PurposeTR: "Ziyaretçiler uygulamanızı nasıl yükler?",
		Panels: []int{4, designStep},
	},
	{
		Key: "share", LabelEN: "Share & Promote", LabelTR: "Paylaş ve tanıt",
		PurposeEN: "Optional ways to bring visitors to your app.", PurposeTR: "Ziyaretçileri uygulamanıza getiren isteğe bağlı yollar.",
		Panels:   []int{landingStep, qrStep, promotionStep},
		Features: []string{"landing", "qr", "promotion"},
	},
}

// Why the overview owns step 5 but step 5 is not a panel: the Publish section
// of rc.4 was a second copy of the readiness checks plus the live check. The
// RC.5 design keeps the checks on the Overview and the live check inside its
// Diagnostics disclosure, and publishing is the global action bar.
const overviewAnchorAlias = "publish"

// tabStepNames maps the named deep links to their step. Numeric values are
// accepted as-is (0-10), so every historical ?tab=<number> link keeps working.
var tabStepNames = map[string]int{
	"dashboard": 0, "overview": 0, "manage": 0,
	"identity": 1, "app": 1, "build": 1,
	"branding": 2, "screenshots": 3,
	"installation": 4, "publish": 5, "live-check": 5,
	"design": designStep, "experience": designStep, "install-experience": designStep,
	"designer": shotsStep, "screenshot-designer": shotsStep,
	"landing": landingStep, "landing-page": landingStep,
	"qr": qrStep, "qr-code": qrStep,
	"promotion": promotionStep, "install-promotion": promotionStep,
	// Destination names are valid form/query values too (the new tabs post them).
	"share": landingStep, "share-promote": landingStep, "share-and-promote": landingStep,
	"promote": landingStep,
}

// parseTab resolves a step from the query/form values. The historical ?step=
// wins, then ?tab= (number or name), then ?section=. An unknown value returns
// 0, which is the Overview — the same fallback the admin always had.
func parseTab(values map[string]string) int {
	for _, key := range []string{"step", "tab", "section"} {
		raw, ok := values[key]
		if !ok || raw == "" {
			continue
		}
		if n, err := strconv.Atoi(raw); err == nil {
			if n >= 0 && n <= promotionStep {
				return n
			}
			continue
		}
		if n, ok := tabStepNames[raw]; ok {
			return n
		}
	}
	return 0
}

// destinationIndexFor returns the index of a destination key, or -1.
func destinationIndexFor(key string) int {
	for i, d := range destinations {
		if d.Key == key {
			return i
		}
	}
	return -1
}

// destinationForStep returns the destination that owns a step.
func destinationForStep(step int) int {
	for i, d := range destinations {
		for _, s := range d.Panels {
			if s == step {
				return i
			}
		}
	}
	return 0
}

// defaultStep is the step a destination anchors to when it has no more specific
// request: its first panel, or the step of its first feature for Share.
func defaultStep(dest int) int {
	if dest < 0 || dest >= len(destinations) {
		return 0
	}
	if len(destinations[dest].Panels) > 0 {
		return destinations[dest].Panels[0]
	}
	return 0
}

// panelForStep returns the panel metadata of a step, or the Overview for an
// unknown/invalid number.
func panelForStep(step int) panelMeta {
	for _, p := range panels {
		if p.Step == step {
			return p
		}
	}
	return panels[0]
}

// panelAnchor is the DOM id (without the #) a step scrolls/focuses to.
func panelAnchor(step int) string { return "panel-" + panelForStep(step).Anchor }

// featureForStep maps a step to the Share & Promote sub-switch value, or "".
func featureForStep(step int) string {
	switch step {
	case landingStep:
		return "landing"
	case qrStep:
		return "qr"
	case promotionStep:
		return "promotion"
	}
	return ""
}

// featureStep maps a Share & Promote sub-switch value to its step, or 0 when
// the value is unknown.
func featureStep(feature string) int {
	switch feature {
	case "landing":
		return landingStep
	case "qr":
		return qrStep
	case "promotion":
		return promotionStep
	}
	return 0
}

// parseFeature validates the ?feature= / pwa_feature value for a destination.
// An unknown value falls back to the destination's first feature so the page
// always renders its controls.
func parseFeature(dest int, values map[string]string) string {
	if dest < 0 || dest >= len(destinations) || len(destinations[dest].Features) == 0 {
		return ""
	}
	for _, key := range []string{"feature", "pwa_feature"} {
		if raw := values[key]; raw != "" {
			if featureStep(raw) != 0 {
				return raw
			}
		}
	}
	return destinations[dest].Features[0]
}

// parseDestination resolves the destination, the anchored step and the feature
// sub-switch from a query or form value map. It accepts the new explicit
// destinations (query + form), the historical step/tab/section values and the
// rc.4 group names, and never fails: every page always renders a destination.
func parseDestination(values map[string]string) (dest, step int, feature string) {
	for _, key := range []string{"destination", "pwa_destination"} {
		if raw := values[key]; raw != "" {
			if d := destinationIndexFor(raw); d >= 0 {
				// A destination without a step keeps the step the request names,
				// so ?destination=app&step=2 opens the Branding panel.
				explicit := parseTab(map[string]string{"step": values["step"], "tab": values["tab"], "section": values["section"]})
				if explicit != 0 && destinationForStep(explicit) == d {
					if destinations[d].Key == "share" && shareLandingRequest(values) {
						return d, defaultStep(d), ""
					}
					return d, explicit, parseFeature(d, values)
				}
				if destinations[d].Key == "share" && shareLandingRequest(values) {
					return d, defaultStep(d), ""
				}
				return d, defaultStep(d), parseFeature(d, values)
			}
		}
	}
	step = parseTab(values)
	dest = destinationForStep(step)
	feature = parseFeature(dest, values)
	// The Share destination without a feature is its landing view (the summary).
	if destinations[dest].Key == "share" && shareLandingRequest(values) {
		return dest, step, ""
	}
	// A legacy link to one feature (?step=9, ?tab=qr) opens that feature unless
	// the request names one explicitly.
	if destinations[dest].Key == "share" && values["feature"] == "" && values["pwa_feature"] == "" {
		if f := featureForStep(step); f != "" {
			feature = f
		}
	}
	return dest, step, feature
}

// shareLandingRequest reports whether the request names the Share & Promote
// DESTINATION without naming one of its features. That is the landing view: the
// three-row summary, with the feature screens reached from it (reviewer S2).
// Every historical link that names a feature (?step=8/9/10, ?tab=qr, ?feature=qr,
// ?tab=share:qr, ?destination=share&feature=qr) still opens that feature.
func shareLandingRequest(values map[string]string) bool {
	if values["feature"] != "" || values["pwa_feature"] != "" {
		return false
	}
	// ?step=10 / ?tab=promotion name a feature; only a bare destination name
	// (?tab=share, ?destination=share, pwa_tab=share) asks for the landing view.
	for _, key := range []string{"step", "tab", "section"} {
		if raw := values[key]; raw != "" && !shareDestinationName(raw) {
			return false
		}
	}
	for _, key := range []string{"tab", "section", "destination", "pwa_tab", "pwa_destination"} {
		if shareDestinationName(values[key]) {
			return true
		}
	}
	return false
}

// shareDestinationName reports whether a value names the Share & Promote
// destination itself (rather than one of its features).
func shareDestinationName(value string) bool {
	switch value {
	case "share", "share-promote", "share-and-promote", "promote":
		return true
	}
	return false
}

// renderedSteps lists the rc.4 steps whose form fields the destination actually
// renders for the current request. The server applies exactly these on save, so
// a screen can never reset a field it did not render (blueprint §2).
func renderedSteps(dest int, feature string) []int {
	if dest < 0 || dest >= len(destinations) {
		return nil
	}
	d := destinations[dest]
	if len(d.Features) == 0 {
		return append([]int(nil), d.Panels...)
	}
	if step := featureStep(feature); step != 0 {
		return []int{step}
	}
	return nil
}

// coreDraftSteps filters the steps whose fields live in the core rc.2 state and
// are applied by applyStep (1 identity, 2 branding, 3 screenshots, 4 install).
func coreDraftSteps(steps []int) []int {
	var out []int
	for _, s := range steps {
		if s >= 1 && s <= 4 {
			out = append(out, s)
		}
	}
	return out
}

// studioDraftSteps filters the steps whose fields live in the Studio option.
func studioDraftSteps(steps []int) []int {
	var out []int
	for _, s := range steps {
		switch s {
		case designStep, shotsStep, landingStep, qrStep, promotionStep:
			out = append(out, s)
		}
	}
	return out
}

// stepForDestination POST/GET navigation: a destination click resets the
// feature sub-switch to its first value.
func destinationPanelsLabel(dest int, l translator) string {
	if dest < 0 || dest >= len(destinations) {
		return ""
	}
	if l("en", "tr") == "tr" {
		return destinations[dest].LabelTR
	}
	return destinations[dest].LabelEN
}

// navTarget resolves the destination a submitted form navigates to. A pwa_tab
// value that names a destination (optionally "dest:feature") wins over the
// destination the form was rendered on; an empty or numeric value keeps the
// current destination (numeric values are legacy section links and stay on the
// legacy request path).
func navTarget(values map[string]string, currentDest int) (int, string) {
	if currentDest < 0 || currentDest >= len(destinations) {
		currentDest = 0
	}
	raw := values["pwa_tab"]
	if raw == "" {
		raw = values["tab"]
	}
	if raw == "" {
		return currentDest, parseFeature(currentDest, values)
	}
	if _, err := strconv.Atoi(raw); err == nil {
		return currentDest, parseFeature(currentDest, values)
	}
	destPart, featurePart, hasFeature := strings.Cut(raw, ":")
	if destPart == "" {
		return currentDest, parseFeature(currentDest, values)
	}
	dest := destinationIndexFor(destPart)
	if dest < 0 {
		step, known := tabStepNames[destPart]
		if !known {
			return currentDest, parseFeature(currentDest, values)
		}
		dest = destinationForStep(step)
		if !hasFeature {
			if f := featureForStep(step); f != "" && destinations[dest].Key == "share" {
				return dest, f
			}
		}
	}
	if hasFeature && featureStep(featurePart) != 0 {
		return dest, featurePart
	}
	// A destination click (pwa_tab=share) shows that destination's own view: for
	// Share & Promote that is the three-row summary, not one feature's editor.
	if len(destinations[dest].Features) > 0 {
		return dest, ""
	}
	return dest, ""
}
