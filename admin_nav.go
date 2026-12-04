package main

// Phase 7: the admin navigation model.
//
// The eleven Studio sections keep their stable step numbers (rc.2 tabs 0-5 and
// the Phase 2-6 tabs 6-10) because they are also the form contract and the
// stored deep-link values. Phase 7 only groups them under three primary
// destinations — Build, Promote, Manage — and renders one secondary segmented
// nav for the active group. No section is duplicated and no URL stops working:
// ?step=N (the historical query), ?tab=N / ?tab=<name> and the pwa_tab form
// field all map to the same step (admin.go parses them with parseTab).

import "strconv"

// adminGroup is one primary navigation destination. Steps lists the sections in
// the order they appear in the secondary nav; the first entry is the group's
// landing view.
type adminGroup struct {
	Key     string
	LabelEN string
	LabelTR string
	Steps   []int
}

// adminGroups is the single source of the navigation order. Section 5 (Publish)
// also owns the browser live check, so "Live check" is an in-section jump link
// rather than a second destination.
var adminGroups = []adminGroup{
	{Key: "build", LabelEN: "Build", LabelTR: "Oluştur", Steps: []int{1, 2, 3, shotsStep, 4}},
	{Key: "promote", LabelEN: "Promote", LabelTR: "Tanıt", Steps: []int{designStep, landingStep, qrStep, promotionStep}},
	{Key: "manage", LabelEN: "Manage", LabelTR: "Yönet", Steps: []int{0, 5}},
}

// tabStepNames maps the named deep links to their step. Numeric values are
// accepted as-is (0-10), so every historical ?tab=<number> link keeps working.
var tabStepNames = map[string]int{
	"dashboard": 0, "identity": 1, "branding": 2, "screenshots": 3,
	"installation": 4, "publish": 5, "live-check": 5,
	"design": designStep, "experience": designStep, "install-experience": designStep,
	"designer": shotsStep, "screenshot-designer": shotsStep,
	"landing": landingStep, "landing-page": landingStep,
	"qr": qrStep, "qr-code": qrStep,
	"promotion": promotionStep, "install-promotion": promotionStep,
}

// parseTab resolves a step from the query/form values. The historical ?step=
// wins, then ?tab= (number or name), then ?section=. An unknown value returns
// 0, which is the Dashboard — the same fallback the admin always had.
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

// groupForStep returns the primary destination that owns a step, so a
// deep-linked section renders inside its group without a second request.
func groupForStep(step int) int {
	for i, group := range adminGroups {
		for _, s := range group.Steps {
			if s == step {
				return i
			}
		}
	}
	return len(adminGroups) - 1
}

// groupDefault is the section a primary destination opens when it is clicked
// from another group.
func groupDefault(group adminGroup) int {
	if len(group.Steps) == 0 {
		return 0
	}
	return group.Steps[0]
}
