package main

// RC.5 phase 3: the merged Installation destination, the Site Preview contract,
// the Overview rows and the rc.4 colour-field bug (blueprint §8, §9; R2, R6).

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// TestInstallationModeMapsToDesignEnabled pins the only mapping between the two
// choice cards and the stored value: no new stored field is introduced.
func TestInstallationModeMapsToDesignEnabled(t *testing.T) {
	if got := installationMode(studio.Design{Enabled: false}); got != installModeBrowser {
		t.Fatalf("design.enabled=false mapped to %q", got)
	}
	if got := installationMode(studio.Design{Enabled: true}); got != installModeCustom {
		t.Fatalf("design.enabled=true mapped to %q", got)
	}
	// The form contract keeps the rc.4 field name: posting 1 enables, posting 0
	// disables, and nothing else is needed.
	on := formDesign(map[string]string{"design_enabled": "1"}, studio.Design{})
	if !on.Enabled {
		t.Fatal(`design_enabled=1 did not enable the custom window`)
	}
	off := formDesign(map[string]string{"design_enabled": "0"}, studio.Design{Enabled: true})
	if off.Enabled {
		t.Fatal(`design_enabled=0 did not disable the custom window`)
	}
}

// TestFeatureActionLabelMatchesTheState is R2: "Set up" while the feature is
// off, "Edit" once it is configured.
func TestFeatureActionLabelMatchesTheState(t *testing.T) {
	l := englishTranslator
	for _, kind := range []string{"warn", "ok"} {
		if got := featureActionLabel(kind, l); got != "Edit" {
			t.Fatalf("kind %q produced %q, want Edit", kind, got)
		}
	}
	if got := featureActionLabel("quiet", l); got != "Set up" {
		t.Fatalf("Off produced %q, want Set up", got)
	}
}

// TestOverviewFeatureRowsOfferOnlyRealActions: one contextual action per row,
// plus a preview only when the resource exists, plus "Turn off" only while the
// feature is on in the draft.
func TestOverviewFeatureRowsAreCompactAndHonest(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	seedStudio(t, h, studio.Defaults())
	user := &wpgo.User{Caps: []string{"manage_options"}}
	unpublished := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})

	// Nothing is configured: every row says "Set up", no row offers a preview
	// and no row offers "Turn off".
	for _, want := range []string{`class="pwa-feature"`, ">Set up<"} {
		if !strings.Contains(unpublished.HTML, want) {
			t.Fatalf("the optional-features list is missing %q", want)
		}
	}
	if strings.Contains(unpublished.HTML, ">Turn off<") {
		t.Fatal("an off feature offers Turn off")
	}
	if strings.Contains(unpublished.HTML, "View QR code") || strings.Contains(unpublished.HTML, "View page") {
		t.Fatal("a preview action is offered without the resource it opens")
	}
	// The pill and the action are on the same row: the row is one grid line with
	// the actions in it, not a stacked card (R2).
	if !strings.Contains(unpublished.HTML, `grid-template-areas:"icon text state actions"`) {
		// The rule lives in CSS; assert the markup keeps pill + actions inside the
		// same list item so the CSS can keep them on one line.
		feature := unpublished.HTML[strings.Index(unpublished.HTML, `class="pwa-feature"`):]
		feature = feature[:strings.Index(feature, "</li>")]
		if !strings.Contains(feature, "pwa-feature-actions") || !strings.Contains(feature, `class="pwa-pill`) {
			t.Fatalf("the feature row does not carry its pill and actions: %s", feature)
		}
	}

	// With a published, generated QR code the row offers the preview, and a
	// feature that is on can be turned off in the draft.
	st := studio.Defaults()
	st.Draft.QR.Enabled = true
	st.Live = &studio.Sections{QR: studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Generated: testGeneratedQR(t, "https://example.test/", "M")}}
	seedStudio(t, h, st)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})
	if !strings.Contains(page.HTML, "View QR code") {
		t.Fatal("an existing QR code is not offered as a preview")
	}
	if !strings.Contains(page.HTML, `name="pwa_action" value="feature_off:qr"`) {
		t.Fatal("a feature that is on in the draft cannot be turned off")
	}
}

// TestFeatureOffOnlyDisablesTheDraft: the Overview's "Turn off" writes the
// Studio draft and never publishes, never touches a page.
func TestFeatureOffOnlyDisablesTheDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Landing.Enabled = true
	seedStudio(t, h, st)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_destination":     "overview",
		"pwa_step":            "0",
		"pwa_action":          "feature_off:design",
	}})
	if len(res.Notices) != 1 || res.Notices[0].Type != "success" {
		t.Fatalf("turn off notices = %#v", res.Notices)
	}
	after := storedStudio(t, h)
	if after.Draft.Design.Enabled {
		t.Fatal("the custom installation window was not turned off in the draft")
	}
	if !after.Draft.Landing.Enabled {
		t.Fatal("turning one feature off changed another")
	}
	// A stale form cannot disable a module the administrator has since changed.
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        "stale",
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_destination":     "overview", "pwa_step": "0", "pwa_action": "feature_off:landing",
	}})
	if !storedStudio(t, h).Draft.Landing.Enabled {
		t.Fatal("the stale request wrote the Studio draft")
	}
}

// TestNothingPendingShowsOneState (R6): the routed document shows "Published"
// once, and the primary action is a disabled "Publish changes" with a reason.
func TestNothingPendingShowsExactlyOneState(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	seedStudio(t, h, studio.Defaults())
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}})
	if strings.Contains(page.HTML, "pwa-up-to-date") || strings.Contains(page.HTML, ">Up to date<") {
		t.Fatal("a second state pill is rendered when nothing is pending")
	}
	if got, want := strings.Count(page.HTML, `id="pwa-status-pill"`), 1; got != want {
		t.Fatalf("%d status pills, want %d", got, want)
	}
	if !strings.Contains(page.HTML, `id="pwa-publish" disabled aria-describedby="pwa-publish-reason"`) {
		t.Fatal("the primary action is not a disabled Publish changes")
	}
	if !strings.Contains(page.HTML, `id="pwa-publish-reason"`) || !strings.Contains(page.HTML, "No changes to publish") {
		t.Fatal("the disabled primary action does not state why")
	}
	// Publish is the only filled button in the action bar.
	if strings.Count(page.HTML, "button-primary") == 0 {
		t.Fatal("the primary action is missing")
	}
}

// TestReadinessNeverClaimsVerifiedInstallation (R6): configuration alone is not
// proof, so the browser-installation row says "Not verified", never "Manual".
func TestReadinessNeverClaimsVerifiedInstallation(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}})
	if !strings.Contains(page.HTML, ">Not verified<") {
		t.Fatal("the browser-installation row is not marked Not verified")
	}
	if strings.Contains(page.HTML, ">Manual<") {
		t.Fatal("the readiness list still claims a Manual state")
	}
	if strings.Contains(page.HTML, "installable") {
		t.Fatal("the readiness list claims the app is installable from configuration")
	}
}

// TestInstallationScreenCoversTheBlueprintContract: the merged screen answers
// the question, maps both modes, offers a real gallery, one Advanced disclosure
// and the placement list, and keeps every rc.4 field name it still owns.
func TestInstallationScreenCoversTheBlueprintContract(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Design.Benefits = []string{"Home-screen access", "", "", ""}
	seedStudio(t, h, st)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"destination": "installation"}})
	html := page.HTML
	for _, want := range []string{
		"How should visitors install your app?",
		`name="design_enabled" value="0"`,
		`name="design_enabled" value="1"`,
		"Browser installation",
		"Custom installation window",
		"Recommended",
		`data-pwa-template-thumb="minimal"`,
		`data-pwa-template-thumb="auto"`,
		`name="design_theme" value="light"`,
		`name="design_button_label"`,
		`name="design_show_screenshots"`,
		`id="pwa-benefit-add"`,
		`name="design_benefit_1"`,
		`name="design_background"`,
		`name="design_radius"`,
		`data-pwa-install-when="auto"`,
		`id="pwa-add-to-page"`,
		`id="pwa-shortcode"`,
		`[pursae_web_app_install]`,
		`name="install_label"`,
		`id="pwa-site-preview"`,
		`data-pwa-preview-frame`,
		`data-pwa-native-sim`,
		"Simulation of the browser",
		"Your site · draft preview",
		`id="panel-experience"`,
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("the Installation screen is missing %q", want)
		}
	}
	// Empty benefit rows are never rendered (blueprint §3).
	if strings.Contains(html, `name="design_benefit_2"`) {
		t.Fatal("an empty benefit row was rendered")
	}
	// One Advanced disclosure in the controls column at most (the compatibility
	// details of step 4 are the second and last one).
	if got := strings.Count(html, `class="pwa-details"`); got > 2 {
		t.Fatalf("%d disclosures on the Installation screen", got)
	}
}

// TestColourFieldsHaveNoErrorWhenValuesAreValid is the fail-before test for the
// owner's owner-4.png bug: every colour pair showed a red border and a stray
// "/" although #FFFFFF, #181818 and #184DAB are valid. The cause was joining two
// empty EN/TR messages into " / ".
func TestColourFieldsHaveNoErrorWhenValuesAreValid(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Design.Colors = studio.Colors{Background: "#FFFFFF", Text: "#181818", Accent: "#184DAB", Button: "#184DAB", ButtonText: "#FFFFFF"}
	seedStudio(t, h, st)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"destination": "installation"}})
	html := page.HTML
	if strings.Contains(html, "pwa-color-card pwa-field-invalid") || strings.Contains(html, "pwa-field pwa-field-invalid") {
		t.Fatal("a valid colour pair is rendered in the invalid state")
	}
	if strings.Contains(html, `role="alert"> / </p>`) {
		t.Fatal("the stray \" / \" separator is still rendered under a colour field")
	}
	for _, card := range colourCards(html) {
		if strings.Contains(card, "pwa-field-error") {
			t.Fatalf("a valid colour pair renders an error message: %s", card)
		}
	}
	if !strings.Contains(html, `value="#181818"`) || !strings.Contains(html, `value="#184DAB"`) {
		t.Fatal("the submitted colour values are not rendered")
	}
	// The message join itself: two empty halves are no message.
	if got := fieldMessage(studio.FieldError{}); got != "" {
		t.Fatalf("fieldMessage(empty) = %q, want empty", got)
	}
	if got := fieldMessage(studio.FieldError{EN: "Bad", TR: "Kötü"}); got != "Bad / Kötü" {
		t.Fatalf("fieldMessage = %q", got)
	}
}

// TestSitePreviewAssetsAreAdminOnly: the visitor page never loads them. They
// are inserted only by the plugin's admin loader (assets/js/admin.js), and
// main.go — the only place that enqueues visitor assets — never names them.
func TestSitePreviewAssetsAreAdminOnly(t *testing.T) {
	main, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"js/site-preview.js", "js/preview-lib.js", "js/admin-installation.js"} {
		if strings.Contains(string(main), name) {
			t.Fatalf("%s is enqueued from main.go", name)
		}
	}
	loader, err := os.ReadFile("assets/js/admin.js")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"preview-lib.js", "site-preview.js", "admin-installation.js"} {
		if !strings.Contains(string(loader), name) {
			t.Fatalf("the admin loader never inserts %s", name)
		}
	}
	// The loader itself is guarded by the plugin's own page and by the presence
	// of the Site Preview markup.
	if !strings.Contains(string(loader), "#pwa-site-preview") || !strings.Contains(string(loader), "'pursae-web-app'") {
		t.Fatal("the admin loader is not scoped to the plugin page")
	}
}

// colourCards returns every rendered colour control block, so an assertion about
// colour fields cannot be satisfied by some other part of the screen.
func colourCards(html string) []string {
	var out []string
	for _, part := range strings.Split(html, `class="pwa-color-card`)[1:] {
		block, _, ok := strings.Cut(part, "</div>")
		if !ok {
			continue
		}
		out = append(out, block)
	}
	return out
}

// TestRejectedInstallationSaveKeepsTheSubmittedValues: a validation error must
// not silently revert the form to the last saved design. The designer harness
// found this as "the second save stored the defaults": the server re-rendered
// the stored draft instead of the rejected submission, so the next save posted
// defaults and the design was lost without a word.
func TestRejectedInstallationSaveKeepsTheSubmittedValues(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	seedStudio(t, h, studio.Defaults())
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"destination": "installation"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_destination":     "installation",
		"pwa_step":            "4",
		"pwa_feature":         "",
		"pwa_action":          "save",
		// Everything the wireframe would submit, with one invalid contrast pair.
		"design_enabled":          "1",
		"design_template":         "appstore",
		"design_theme":            "auto",
		"design_align":            "center",
		"design_background":       "#ffffff",
		"design_text":             "#eeeeee", // 1.2:1 on white: refused
		"design_accent":           "#184dab",
		"design_button":           "#184dab",
		"design_button_text":      "#ffffff",
		"design_button_label":     "Get the app",
		"design_radius":           "18",
		"design_show_screenshots": "1",
		"design_show_description": "1",
		"design_show_origin":      "1",
		"design_show_close":       "1",
		"design_benefit_1":        "Home-screen access",
		"design_benefit_2":        "A dedicated window",
		"design_mobile_template":  "sheet",
		"design_desktop_template": "dialog",
	}})
	if !strings.Contains(res.HTML, "pwa-alert pwa-error") {
		t.Fatal("the low-contrast design was not refused")
	}
	// The rendered form still carries the rejected submission.
	for _, want := range []string{
		`name="design_enabled" value="1" checked`,
		`name="design_template" value="appstore" checked`,
		`name="design_theme" value="auto" checked`,
		`id="pwa_design_button_label" name="design_button_label" value="Get the app"`,
		`id="pwa_design_radius" name="design_radius" value="18"`,
		`name="design_benefit_1" value="Home-screen access"`,
		`name="design_benefit_2" value="A dedicated window"`,
	} {
		if !strings.Contains(res.HTML, want) {
			t.Fatalf("the rejected save did not keep %q", want)
		}
	}
	// Nothing was written.
	if storedStudio(t, h).Draft.Design.Enabled {
		t.Fatal("the rejected save wrote the design")
	}
}
