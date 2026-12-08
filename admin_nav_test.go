package main

import (
	"encoding/json"
	"strconv"
	"strings"
	"testing"

	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// rc4StepValues is every section value rc.4 could be opened with: the historical
// numeric ?step= (0-10), the named aliases and the three rc.4 group names.
var rc4StepValues = []struct {
	raw  string
	step int
}{
	{"0", 0}, {"1", 1}, {"2", 2}, {"3", 3}, {"4", 4}, {"5", 5},
	{"6", designStep}, {"7", shotsStep}, {"8", landingStep}, {"9", qrStep}, {"10", promotionStep},
	{"dashboard", 0}, {"manage", 0}, {"identity", 1}, {"app", 1}, {"build", 1},
	{"branding", 2}, {"screenshots", 3}, {"installation", 4}, {"publish", 5}, {"live-check", 5},
	{"design", designStep}, {"experience", designStep}, {"install-experience", designStep},
	{"designer", shotsStep}, {"screenshot-designer", shotsStep},
	{"landing", landingStep}, {"landing-page", landingStep},
	{"qr", qrStep}, {"qr-code", qrStep},
	{"promotion", promotionStep}, {"install-promotion", promotionStep},
	{"share", landingStep}, {"share-promote", landingStep}, {"share-and-promote", landingStep},
	{"promote", landingStep},
}

// TestEveryRc4ValueMapsToADestinationAndPanel is the table-driven compatibility
// test the blueprint asks for: no rc.4 value may lose its content, and each one
// must land on the destination that now owns it plus the matching panel anchor.
func TestEveryRc4ValueMapsToADestinationAndPanel(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for _, tc := range rc4StepValues {
		for _, key := range []string{"step", "tab", "section"} {
			query := map[string]string{key: tc.raw}
			dest, step, feature := parseDestination(query)
			if step != tc.step {
				t.Fatalf("%s=%q resolved to step %d, want %d", key, tc.raw, step, tc.step)
			}
			wantDest := destinationForStep(tc.step)
			if dest != wantDest {
				t.Fatalf("%s=%q resolved to destination %q, want %q", key, tc.raw, destinations[dest].Key, destinations[wantDest].Key)
			}
			if got, want := panelAnchor(step), "panel-"+panelForStep(tc.step).Anchor; got != want {
				t.Fatalf("%s=%q anchored to %q, want %q", key, tc.raw, got, want)
			}
			// A bare destination name (?tab=share) opens the Share landing view,
			// the three-row summary (reviewer S2); every rc.4 step/tab value that
			// names a feature still opens that feature.
			wantFeature := featureForStep(tc.step)
			if shareDestinationName(tc.raw) {
				wantFeature = ""
			}
			if wantFeature != "" && feature != wantFeature {
				t.Fatalf("%s=%q opened feature %q, want %q", key, tc.raw, feature, wantFeature)
			}
			// The rendered page contains the anchor the value points at.
			page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: query})
			if !strings.Contains(page.HTML, `id="`+panelAnchor(step)+`"`) {
				t.Fatalf("%s=%q rendered without the %q anchor", key, tc.raw, panelAnchor(step))
			}
			if !strings.Contains(page.HTML, `class="pwa-destination" aria-current="page"`) {
				t.Fatalf("%s=%q rendered without an active destination", key, tc.raw)
			}
		}
	}
}

// TestDestinationKeysResolveDirectly covers the new URL shape (?destination=…)
// and the destination names the tabs post.
func TestDestinationKeysResolveDirectly(t *testing.T) {
	for _, d := range destinations {
		dest, step, _ := parseDestination(map[string]string{"destination": d.Key})
		if dest < 0 || destinations[dest].Key != d.Key {
			t.Fatalf("destination=%q resolved to %q", d.Key, destinations[dest].Key)
		}
		if step != d.Panels[0] {
			t.Fatalf("destination=%q opened step %d, want %d", d.Key, step, d.Panels[0])
		}
		// ?destination=app&step=2 keeps the Branding panel open.
		dest, step, _ = parseDestination(map[string]string{"destination": d.Key, "step": strconv.Itoa(d.Panels[len(d.Panels)-1])})
		if dest < 0 || destinations[dest].Key != d.Key || step != d.Panels[len(d.Panels)-1] {
			t.Fatalf("destination=%q&step=%d resolved to %q/%d", d.Key, d.Panels[len(d.Panels)-1], destinations[dest].Key, step)
		}
	}
}

// TestNavTargetPrefersTheClickedDestination: the shell posts pwa_destination for
// the rendered screen and pwa_tab for the clicked destination; the click wins.
func TestNavTargetPrefersTheClickedDestination(t *testing.T) {
	app := destinationIndexFor("app")
	for _, tc := range []struct {
		form    map[string]string
		dest    int
		feature string
	}{
		// A destination click opens that destination's own view. For Share &
		// Promote that is the three-row summary (reviewer S2), so the feature is
		// empty; a feature screen is only opened by naming it.
		{map[string]string{"pwa_destination": "app", "pwa_tab": "share"}, destinationIndexFor("share"), ""},
		{map[string]string{"pwa_destination": "app", "pwa_tab": "share:qr"}, destinationIndexFor("share"), "qr"},
		{map[string]string{"pwa_destination": "app"}, app, ""},
		{map[string]string{"pwa_destination": "app", "pwa_tab": "5"}, app, ""},
		{map[string]string{"pwa_destination": "share", "pwa_feature": "promotion"}, destinationIndexFor("share"), "promotion"},
	} {
		dest, feature := navTarget(tc.form, destinationIndexFor(tc.form["pwa_destination"]))
		if dest != tc.dest || feature != tc.feature {
			t.Fatalf("%#v -> %q/%q, want %q/%q", tc.form, destinations[dest].Key, feature, destinations[tc.dest].Key, tc.feature)
		}
	}
}

// TestEveryDestinationRendersItsPanels: five destinations, one active, exactly
// the panels it owns, and no panel of another destination.
func TestEveryDestinationRendersItsPanels(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for i, d := range destinations {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"destination": d.Key}})
		if got := strings.Count(page.HTML, `class="pwa-destination"`); got != len(destinations) {
			t.Fatalf("%s: %d destination buttons, want %d", d.Key, got, len(destinations))
		}
		if got := strings.Count(page.HTML, `class="pwa-destination" aria-current="page"`); got != 1 {
			t.Fatalf("%s: %d active destinations, want 1", d.Key, got)
		}
		// Step 5 folds into the Overview and keeps only its anchor there.
		for j, other := range destinations {
			for _, step := range other.Panels {
				want := i == j && step != 5
				if i == 0 && step == 5 {
					want = true
				}
				// Share renders one feature panel at a time (its first feature by
				// default) plus the three-row summary.
				if other.Key == "share" {
					want = i == j && step == other.Panels[0]
				}
				if got := strings.Contains(page.HTML, `id="`+panelAnchor(step)+`"`); got != want {
					t.Fatalf("%s: panel %q rendered=%v, want %v", d.Key, panelAnchor(step), got, want)
				}
			}
		}
	}
}

// TestShareFeatureSwitchOpensOneFeature: ?tab=share&feature=qr renders the QR
// panel and not the other two feature panels.
func TestShareFeatureSwitchOpensOneFeature(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for _, tc := range []struct {
		feature string
		step    int
	}{
		{"landing", landingStep}, {"qr", qrStep}, {"promotion", promotionStep},
	} {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "share", "feature": tc.feature}})
		if !strings.Contains(page.HTML, `id="`+panelAnchor(tc.step)+`"`) {
			t.Fatalf("feature=%q did not render %s", tc.feature, panelAnchor(tc.step))
		}
		for _, other := range []int{landingStep, qrStep, promotionStep} {
			if other == tc.step {
				continue
			}
			if strings.Contains(page.HTML, `id="`+panelAnchor(other)+`"`) {
				t.Fatalf("feature=%q also rendered %s", tc.feature, panelAnchor(other))
			}
		}
		if !strings.Contains(page.HTML, `name="pwa_feature" value="`+tc.feature+`"`) {
			t.Fatalf("feature=%q was not recorded in the form", tc.feature)
		}
	}
}

// TestDestinationTabSwitchKeepsTheFormContract: a destination click posts the
// same pwa_tab field the rc.4 tabs used, plus the rendered pwa_destination.
func TestDestinationTabSwitchKeepsTheFormContract(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	publishCoreForNavTest(t, h)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	revision := fieldFrom(page.HTML, "pwa_revision")
	for _, key := range []string{"app", "screenshots", "installation", "share", "overview"} {
		res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
			"pwa_revision": revision, "pwa_step": "0", "pwa_destination": "overview", "pwa_tab": key,
		}})
		if len(res.Notices) > 0 {
			t.Fatalf("switching to %q produced notices: %#v", key, res.Notices)
		}
		if !strings.Contains(res.HTML, `data-pwa-dest="`+key+`"`) {
			t.Fatalf("switching to %q did not render that destination", key)
		}
	}
}

// publishCoreForNavTest stores a valid published app so the screens render in
// management mode (the first-run wizard only owns the default Overview entry).
func publishCoreForNavTest(t *testing.T, h *wpgotest.Host) {
	t.Helper()
	core := publishedCore(t)
	raw, err := json.Marshal(core)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(settingsKey, json.RawMessage(raw))
}
