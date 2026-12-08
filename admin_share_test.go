package main

// RC.5 phase 5: Share & Promote lifecycle states, the banner timing presets and
// the placement cards. The browser-only parts (page existence, simulated
// install) are covered by tests/share-lib.test.mjs and
// tests/rc5-share-browser.mjs.

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// publishedState is a stored core state that has been published once.
func publishedState() config.State {
	app := config.Config{Name: "Example", ShortName: "Example"}
	return config.State{Draft: app, Live: &app}
}

func TestLandingLifecycleCoversEveryState(t *testing.T) {
	site := "https://example.test"

	// Draft only: the feature is off.
	if got := landingCycle(config.State{}, studio.Defaults(), studio.Defaults().Draft.Landing, site); got.State != lifeOff {
		t.Fatalf("off landing = %q", got.State)
	}

	// Not created: enabled without an address.
	notCreated := studio.Defaults().Draft
	notCreated.Landing.Enabled = true
	if got := landingCycle(config.State{}, studio.State{Draft: notCreated}, notCreated.Landing, site); got.State != lifeNotCreated {
		t.Fatalf("not-created landing = %q", got.State)
	}

	// Draft: enabled with an address, nothing published.
	draft := studio.Defaults().Draft
	draft.Landing.Enabled = true
	draft.Landing.Path = "/app/"
	if got := landingCycle(config.State{}, studio.State{Draft: draft}, draft.Landing, site); got.State != lifeDraft {
		t.Fatalf("draft landing = %q", got.State)
	}
	if got := landingCycle(config.State{}, studio.State{Draft: draft}, draft.Landing, site); got.URL != "https://example.test/app/" {
		t.Fatalf("draft URL = %q", got.URL)
	}

	// Published: the published core and the live Studio landing agree.
	live := draft
	state := publishedState()
	studioLive := studio.State{Draft: draft, Live: &live}
	if got := landingCycle(state, studioLive, draft.Landing, site); got.State != lifePublished {
		t.Fatalf("published landing = %q", got.State)
	} else if !got.Verify {
		t.Fatal("the published state is not marked for browser verification")
	}

	// Turned off in the draft while the published page is still live.
	studioLive.Draft = studio.Defaults().Draft
	if got := landingCycle(state, studioLive, studioLive.Draft.Landing, site); got.State != lifeTurnedOffDraft {
		t.Fatalf("turned-off-in-draft landing = %q", got.State)
	}
}

func TestQRLifecycleExplainsTheFallback(t *testing.T) {
	site := "https://example.test"
	landing := studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	q := studio.Defaults().Draft.QR
	q.Enabled = true
	q.Target = "landing"
	q.Level, q.FG, q.BG, q.Size, q.Margin = "M", "#000000", "#ffffff", 256, 4

	// The landing page is enabled but not published: the generator falls back to
	// the home page, and the lifecycle says so instead of claiming the page.
	base := studio.Defaults()
	st := base
	st.Draft.Landing = landing
	st.Draft.QR = q
	cycle := qrCycle(config.State{}, st, q, landing, site)
	if cycle.State != lifeNeedsAttention || !strings.Contains(strings.ToLower(cycle.AttentionEN), "website home") {
		t.Fatalf("fallback lifecycle = %+v", cycle)
	}

	// Off.
	off := studio.Defaults().Draft.QR
	if got := qrCycle(config.State{}, studio.Defaults(), off, landing, site); got.State != lifeOff {
		t.Fatalf("off QR = %q", got.State)
	}
}

func TestPromotionLifecycleCoversEveryState(t *testing.T) {
	off := studio.Defaults().Draft
	if got := promotionCycle(config.State{}, studio.State{Draft: off}, off.Promotion); got.State != lifeOff {
		t.Fatalf("off promotion = %q", got.State)
	}
	draft := studio.Defaults().Draft
	draft.Promotion.Enabled = true
	if got := promotionCycle(config.State{}, studio.State{Draft: draft}, draft.Promotion); got.State != lifeDraft {
		t.Fatalf("draft promotion = %q", got.State)
	}
	live := draft
	if got := promotionCycle(publishedState(), studio.State{Draft: draft, Live: &live}, draft.Promotion); got.State != lifePublished {
		t.Fatalf("published promotion = %q", got.State)
	}
}

// The presets are the visible mapping onto existing rule fields. This test is
// the contract: a preset that is not in the table cannot be rendered, and every
// preset maps onto fields the engine already reads.
func TestTimingPresetsMapOntoRuleFields(t *testing.T) {
	want := map[string]studio.Promotion{
		"seconds": {DelayS: 5, MinPageviews: 0, MinVisits: 0, OnlyNative: false},
		"pages":   {DelayS: 3, MinPageviews: 2, MinVisits: 0, OnlyNative: false},
		"return":  {DelayS: 0, MinPageviews: 0, MinVisits: 2, OnlyNative: false},
		"native":  {DelayS: 5, MinPageviews: 0, MinVisits: 0, OnlyNative: true},
	}
	if len(timingPresets) != len(want) {
		t.Fatalf("timingPresets has %d entries", len(timingPresets))
	}
	for _, preset := range timingPresets {
		expected, ok := want[preset.ID]
		if !ok {
			t.Fatalf("unexpected preset %q", preset.ID)
		}
		got := applyTimingPreset(studio.Promotion{}, preset.ID)
		if got.DelayS != expected.DelayS || got.MinPageviews != expected.MinPageviews ||
			got.MinVisits != expected.MinVisits || got.OnlyNative != expected.OnlyNative {
			t.Fatalf("preset %q maps to %+v", preset.ID, got)
		}
		// The round trip reports the same preset back.
		if value := timingValue(got); value != preset.ID {
			t.Fatalf("timingValue(%q) = %q", preset.ID, value)
		}
	}
	// Custom keeps whatever the Advanced fields hold.
	custom := studio.Promotion{DelayS: 42, MinPageviews: 7, MinVisits: 3, OnlyNative: false}
	if got := applyTimingPreset(custom, "custom"); got.DelayS != 42 || got.MinPageviews != 7 || got.MinVisits != 3 {
		t.Fatalf("custom changed the numbers: %+v", got)
	}
	if value := timingValue(custom); value != "custom" {
		t.Fatalf("custom detected as %q", value)
	}
	// formPromotion applies the preset from the submitted field.
	form := map[string]string{"promotion_timing": "pages", "promotion_delay": "99", "promotion_min_pageviews": "0"}
	if got := formPromotion(form, studio.Promotion{}); got.DelayS != 3 || got.MinPageviews != 2 {
		t.Fatalf("formPromotion did not apply the preset: %+v", got)
	}
}

// Each placement card carries a different thumbnail class: two placements can
// never render the same wireframe (owner-7: identical placement icons).
func TestPlacementCardsHaveDistinctWireframes(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Promotion.Enabled = true
	seedStudio(t, h, st)
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": "10"}}).HTML
	seen := map[string]bool{}
	for _, placement := range []string{"top", "bottom", "floating", "inline", "sheet"} {
		marker := `data-pwa-placement="` + placement + `"`
		if !strings.Contains(markup, marker) {
			t.Fatalf("placement card %q is missing", placement)
		}
		start := strings.Index(markup, marker)
		segment := markup[start:]
		segment = segment[:strings.Index(segment, "</label>")]
		thumb := "pwa-thumb-" + placement
		if !strings.Contains(segment, thumb) {
			t.Fatalf("placement %q has no wireframe class %q", placement, thumb)
		}
		if seen[thumb] {
			t.Fatalf("wireframe %q is reused", thumb)
		}
		seen[thumb] = true
		// Every card shows the page context and the banner element, so WHERE is
		// visible, not only the name.
		if !strings.Contains(segment, "pwa-thumb-page") || !strings.Contains(segment, "pwa-thumb-banner") {
			t.Fatalf("placement %q has no mini website wireframe", placement)
		}
	}
}

// Every Share feature screen uses the shared Site Preview with the right
// feature attribute, and an off feature renders the compact card instead of all
// settings.
func TestShareScreensUseTheSitePreview(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Landing.Enabled = true
	st.Draft.Landing.Path = "/app/"
	st.Draft.QR.Enabled = true
	st.Draft.Promotion.Enabled = true
	seedStudio(t, h, st)
	for step, feature := range map[int]string{landingStep: "landing", qrStep: "qr", promotionStep: "promotion"} {
		markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(step)}}).HTML
		if !strings.Contains(markup, `data-pwa-preview-feature="`+feature+`"`) {
			t.Fatalf("%s does not render the Site Preview for its feature", feature)
		}
		if !strings.Contains(markup, `id="pwa-editor-preview"`) {
			t.Fatalf("%s is not laid out in the shared two-column editor", feature)
		}
	}
}

func TestOffFeatureShowsTheCompactCard(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}}).HTML
	if !strings.Contains(markup, `id="pwa-share-off-state"`) || !strings.Contains(markup, `id="pwa-share-setup"`) {
		t.Fatal("an off feature does not render the compact Off card with Set up")
	}
	if strings.Contains(markup, `id="pwa-qr-admin"`) {
		t.Fatal("an off feature rendered every setting")
	}
	// Set up opens the editor without writing anything.
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: map[string]string{"step": strconvItoa(qrStep)}})
	form := map[string]string{
		"pwa_destination": "share", "pwa_feature": "qr",
		"pwa_action": "share_setup:qr", "pwa_revision": fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Method: "POST", Form: form})
	if !strings.Contains(res.HTML, `id="pwa-qr-admin"`) {
		t.Fatal("Set up did not open the editor")
	}
	if got := storedStudio(t, h); got.Draft.QR.Enabled {
		t.Fatal("Set up wrote the feature state")
	}
}

// S2: the three-row summary is the Share LANDING view only. A feature screen
// starts with the segmented sub-switch, never repeats the summary above its own
// editor, and everything (sub-switch, purpose, facts and editor) sits inside the
// same card surface as the other destinations.
func TestShareFeatureScreensStartWithTheSubSwitch(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	// Every feature is ON in the draft, so each feature screen renders its editor
	// (an off feature shows the compact Off card instead).
	draft := studio.Defaults()
	draft.Draft.Landing = studio.Landing{Enabled: true, Template: "minimal", Path: "/app/"}
	draft.Draft.QR = studio.QR{Enabled: true, Target: "home", Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4}
	draft.Draft.Promotion = studio.Promotion{Enabled: true, Placement: "bottom", OpensTemplate: "minimal", Devices: "all", DismissAction: "cooldown"}
	seedStudio(t, h, draft)

	render := func(query map[string]string) string {
		t.Helper()
		return admin(wpgo.Context{}, wpgo.AdminRequest{User: &wpgo.User{Caps: []string{"manage_options"}}, Query: query}).HTML
	}

	// The landing view: three rows, no feature editor.
	landing := render(map[string]string{"tab": "share"})
	if got := strings.Count(landing, `class="pwa-feature"`); got != 3 {
		t.Fatalf("the Share landing view has %d summary rows, want 3", got)
	}
	if strings.Contains(landing, `class="pwa-editor pwa-share-editor"`) {
		t.Fatal("the landing view rendered a feature editor")
	}

	// A feature screen: the sub-switch comes first, the summary is gone, and the
	// whole feature sits inside one panel card.
	for _, feature := range []string{"landing", "qr", "promotion"} {
		markup := render(map[string]string{"tab": "share", "feature": feature})
		if strings.Contains(markup, `pwa-share-rows`) {
			t.Fatalf("the %s screen repeated the three-row summary", feature)
		}
		if !strings.Contains(markup, `class="pwa-panel pwa-share-panel"`) {
			t.Fatalf("the %s screen is not inside a panel card", feature)
		}
		panel := strings.Index(markup, `class="pwa-panel pwa-share-panel"`)
		switcher := strings.Index(markup[panel:], `class="pwa-segmented pwa-feature-switch"`)
		purpose := strings.Index(markup[panel:], `class="pwa-purpose"`)
		if switcher < 0 || purpose < 0 {
			t.Fatalf("the %s screen lost its sub-switch or purpose line", feature)
		}
		if switcher > purpose {
			t.Fatalf("the %s screen does not start with the sub-switch", feature)
		}
		facts := strings.Index(markup[panel:], `class="pwa-fact-row"`)
		if facts < 0 || facts < purpose {
			t.Fatalf("the %s screen does not keep purpose and facts inside the card", feature)
		}
	}

	// A panel is a scroll target, not a control: the deep-link focus must not
	// paint a ring around the whole section.
	raw, err := os.ReadFile("assets/css/admin.css")
	if err != nil {
		t.Fatal(err)
	}
	css := string(raw)
	if strings.Contains(css, `[id^="panel-"]:focus:not(:focus-visible)`) {
		t.Fatal("the panel still relies on :focus-visible, which Chrome applies to script focus")
	}
	if !strings.Contains(css, `[id^="panel-"]:focus{outline:none}`) {
		t.Fatal("the panel focus ring is not suppressed")
	}
}
