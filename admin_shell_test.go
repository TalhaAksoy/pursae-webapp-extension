package main

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func englishTranslator(en, tr string) string { return en }

// TestActionBarStatusCoversEveryState pins the pill computation and its
// priority: a failed or incomplete publication is never hidden, a transient
// save is shown before the durable pending state, and every state has a label
// and a colour kind.
func TestActionBarStatusCoversEveryState(t *testing.T) {
	l := englishTranslator
	cases := []struct {
		name string
		in   actionBarInput
		want string
		kind string
	}{
		{"failed wins", actionBarInput{Published: true, Pending: true, Incomplete: true, Failed: true, Saved: true}, "failed", "error"},
		{"incomplete", actionBarInput{Published: true, Pending: true, Incomplete: true, Saved: true}, "incomplete", "error"},
		{"draft saved", actionBarInput{Published: true, Pending: true, Saved: true}, "saved", "ok"},
		{"not published", actionBarInput{}, "unpublished", "quiet"},
		{"pending", actionBarInput{Published: true, Pending: true}, "pending", "warn"},
		{"published", actionBarInput{Published: true}, "published", "ok"},
	}
	seen := map[string]bool{}
	for _, tc := range cases {
		got := actionBarStatus(tc.in, l)
		if got.Key != tc.want || got.Kind != tc.kind {
			t.Fatalf("%s: %#v, want %s/%s", tc.name, got, tc.want, tc.kind)
		}
		if got.Label == "" {
			t.Fatalf("%s: empty label", tc.name)
		}
		seen[got.Key] = true
	}
	for _, key := range []string{"failed", "incomplete", "saved", "unpublished", "pending", "published"} {
		if !seen[key] {
			t.Fatalf("state %q is not covered by the table", key)
		}
	}
	// The incomplete pill names the retry, so the state and its action cannot
	// drift apart.
	if label := actionBarStatus(actionBarInput{Published: true, Incomplete: true}, l).Label; !strings.Contains(label, "Retry") {
		t.Fatalf("incomplete label %q does not mention the retry", label)
	}
}

// TestSetupStepLabelIsAlwaysNOfThree is the by-construction guard against the
// rc.4 "Step 7 of 5": the stage is clamped and the total is the stage count.
func TestSetupStepLabelIsAlwaysNOfThree(t *testing.T) {
	for _, raw := range []string{"", "0", "-3", "1", "2", "3", "4", "7", "99", "x", " 2 "} {
		stage := setupStage(raw)
		if stage < 1 || stage > setupStages {
			t.Fatalf("setupStage(%q) = %d, want 1..%d", raw, stage, setupStages)
		}
		label := setupStepLabel(stage, englishTranslator)
		if !strings.Contains(label, " of 3") {
			t.Fatalf("setupStage(%q) label %q is not N of 3", raw, label)
		}
		if strings.Contains(label, "of 5") {
			t.Fatalf("setupStage(%q) label %q still says five stages", raw, label)
		}
	}
	if setupStages != 3 {
		t.Fatalf("setupStages = %d, want 3", setupStages)
	}
}

// TestFirstRunStagesRenderMatchingContent: every stage renders its own panel and
// the stepper reports exactly that stage.
func TestFirstRunStagesRenderMatchingContent(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("blogname", "Fixture site")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for _, tc := range []struct {
		setup string
		want  string
		stage int
	}{
		{"1", "Create your app", 1},
		{"2", "Screenshots (optional)", 2},
		{"3", "Preview &amp; publish", 3},
		{"9", "Preview &amp; publish", 3},
		{"0", "Create your app", 1},
	} {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"setup": tc.setup}})
		if !strings.Contains(page.HTML, tc.want) {
			t.Fatalf("setup=%q did not render %q", tc.setup, tc.want)
		}
		if !strings.Contains(page.HTML, `data-pwa-setup-stage="`+itoa(tc.stage)+`"`) {
			t.Fatalf("setup=%q did not mark stage %d", tc.setup, tc.stage)
		}
		if !strings.Contains(page.HTML, setupStepLabel(tc.stage, englishTranslator)) {
			t.Fatalf("setup=%q did not print the stage counter", tc.setup)
		}
		// The prefill comes from the site options that options:read exposes.
		if tc.stage == 1 && !strings.Contains(page.HTML, `value="Fixture site"`) {
			t.Fatalf("setup=%q did not prefill the site name", tc.setup)
		}
	}
}

// TestSetupStageIsNotShownOnceAPublicationExists keeps the wizard to first run.
func TestSetupStageIsNotShownOnceAPublicationExists(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}})
	if strings.Contains(page.HTML, "First-time setup") {
		t.Fatal("a published site still shows the first-run stepper")
	}
}

// TestAppScreenSaveDoesNotResetOtherScreens is the concrete form of the
// blueprint rule "never reset a field that the screen did not render".
func TestAppScreenSaveDoesNotResetOtherScreens(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	core.Draft.Mobile = []config.Image{{Src: "/wp-content/uploads/mobile.png", Width: 720, Height: 1280, Label: "Mobile one"}}
	core.Draft.InstallLabel = "Get the app"
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing.Enabled = true
	st.Draft.Landing.Path = "/app/"
	seedStudio(t, h, st)

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}})
	revision := fieldFrom(page.HTML, "pwa_revision")
	studioRev := fieldFrom(page.HTML, "pwa_studio_revision")
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision": revision, "pwa_studio_revision": studioRev,
		"pwa_destination": "app", "pwa_step": "1", "pwa_feature": "",
		"pwa_action": "save", "pwa_inline_media": "1",
		"name": "Renamed app", "short_name": "Renamed", "description": "New words",
		"start": "/", "app_id": "/", "scope": "/", "lang": "en", "dir": "auto",
		"theme": "#222222", "background": "#ffffff", "display": "standalone", "orientation": "any",
	}})
	for _, n := range res.Notices {
		if n.Type == "error" {
			t.Fatalf("app save reported %v", n)
		}
	}
	stored, err := load()
	if err != nil {
		t.Fatal(err)
	}
	if stored.Draft.Name != "Renamed app" {
		t.Fatalf("name was not saved: %#v", stored.Draft)
	}
	if len(stored.Draft.Mobile) != 1 || stored.Draft.Mobile[0].Label != "Mobile one" {
		t.Fatalf("the app save reset the screenshots: %#v", stored.Draft.Mobile)
	}
	if stored.Draft.InstallLabel != "Get the app" {
		t.Fatalf("the app save reset the install label: %q", stored.Draft.InstallLabel)
	}
	after := storedStudio(t, h)
	if !after.Draft.Landing.Enabled || after.Draft.Landing.Path != "/app/" {
		t.Fatalf("the app save reset the download page: %#v", after.Draft.Landing)
	}
	if after.Live != nil {
		t.Fatal("an app save published something")
	}
}

// TestOverviewNeverOffersActionsForMissingResources: no download/QR action may
// appear while the QR module is off or nothing is generated.
func TestOverviewNeverOffersActionsForMissingResources(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for _, name := range []string{"Download QR", "View QR code", "Visit website", "installable"} {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})
		if strings.Contains(page.HTML, name) {
			t.Fatalf("an unpublished overview offers %q", name)
		}
	}
	// With a published, generated QR code the row offers the QR panel and the
	// readiness rows are the management-mode ones.
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	if !strings.Contains(admin(wpgo.Context{}, wpgo.AdminRequest{User: user}).HTML, "Not verified here — test on a device") {
		t.Fatal("the browser-installation row does not state the honest manual state")
	}
	st := studio.Defaults()
	st.Live = &studio.Sections{QR: studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Generated: testGeneratedQR(t, "https://example.test/", "M")}}
	seedStudio(t, h, st)
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})
	if !strings.Contains(page.HTML, "View QR code") {
		t.Fatal("an existing QR code is not offered")
	}
	if strings.Contains(page.HTML, "Download QR") {
		t.Fatal("the dead rc.4 Download QR action is still rendered")
	}
}

// TestPublishFromTheShellRequiresConfirmation: the primary action opens the
// review sheet, writes nothing, and only the confirmation publishes.
func TestPublishFromTheShellRequiresConfirmation(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	core.Draft.Name = "Changed name"
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user})
	revision, studioRev := fieldFrom(page.HTML, "pwa_revision"), fieldFrom(page.HTML, "pwa_studio_revision")
	form := map[string]string{
		"pwa_revision": revision, "pwa_studio_revision": studioRev,
		"pwa_destination": "overview", "pwa_step": "0", "pwa_action": "publish",
	}
	reviewed := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(reviewed.HTML, `id="pwa-review"`) || !strings.Contains(reviewed.HTML, "Confirm publish") {
		t.Fatal("publish did not open the review sheet")
	}
	if strings.Contains(reviewed.HTML, `id="content"`) {
		t.Fatal("the review sheet rendered the panels")
	}
	stored, _ := load()
	if stored.Updated != core.Updated {
		t.Fatal("the review step published without confirmation")
	}
	form["pwa_action"] = "publish_confirm"
	form["pwa_revision"] = fieldFrom(reviewed.HTML, "pwa_revision")
	form["pwa_studio_revision"] = fieldFrom(reviewed.HTML, "pwa_studio_revision")
	confirmed := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	if !strings.Contains(confirmed.HTML, `name="pwa_action" value="retry_studio"`) && !strings.Contains(confirmed.HTML, "Your app is published.") {
		t.Fatalf("the confirmation did not publish: %v", confirmed.Notices)
	}
	// The review page renders no editable panel, so confirming must not apply
	// empty fields for the screen the review came from.
	after, err := load()
	if err != nil {
		t.Fatal(err)
	}
	if after.Draft.Name != "Changed name" {
		t.Fatalf("the confirmation reset the draft name to %q", after.Draft.Name)
	}
	if after.Live == nil || after.Live.Name != "Changed name" {
		t.Fatalf("the confirmation published %#v", after.Live)
	}
}

// TestDiscardNavigationWritesNothing: the dialog's Discard choice posts
// pwa_action=navigate, which must not save the edited fields.
func TestDiscardNavigationWritesNothing(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	before, _ := h.Option(settingsKey)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":    fieldFrom(page.HTML, "pwa_revision"),
		"pwa_destination": "app", "pwa_step": "1", "pwa_action": "navigate",
		"pwa_tab": "screenshots", "name": "Discard me",
	}})
	if len(res.Notices) > 0 {
		t.Fatalf("discard navigation produced notices: %#v", res.Notices)
	}
	after, _ := h.Option(settingsKey)
	if string(before) != string(after) {
		t.Fatal("discard navigation wrote the core state")
	}
	if !strings.Contains(res.HTML, `data-pwa-dest="screenshots"`) {
		t.Fatal("discard navigation did not switch screens")
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}
