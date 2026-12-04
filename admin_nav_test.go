package main

import (
	"strconv"
	"strings"
	"testing"

	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// TestParseTabMapsEveryDeepLink: the historical ?step= value, numeric ?tab=
// links and the named aliases all resolve to the same stable section numbers.
func TestParseTabMapsEveryDeepLink(t *testing.T) {
	cases := map[string]int{
		"dashboard": 0, "identity": 1, "branding": 2, "screenshots": 3,
		"installation": 4, "publish": 5, "live-check": 5,
		"design": designStep, "experience": designStep, "install-experience": designStep,
		"designer": shotsStep, "screenshot-designer": shotsStep,
		"landing": landingStep, "landing-page": landingStep,
		"qr": qrStep, "qr-code": qrStep,
		"promotion": promotionStep, "install-promotion": promotionStep,
	}
	for key, want := range cases {
		got := parseTab(map[string]string{"tab": key})
		if got != want {
			t.Fatalf("tab=%q resolved to %d, want %d", key, got, want)
		}
	}
	// The old query wins over tab/section, and an unknown or out-of-range value
	// falls back to the Dashboard.
	if got := parseTab(map[string]string{"step": "3", "tab": "9"}); got != 3 {
		t.Fatalf("step precedence: %d", got)
	}
	for _, values := range []map[string]string{
		{}, {"tab": ""}, {"tab": "nope"}, {"tab": "11"}, {"tab": "-1"},
	} {
		if got := parseTab(values); got != 0 {
			t.Fatalf("%#v resolved to %d, want the Dashboard", values, got)
		}
	}
}

// TestGroupNavigationRendersEverySection: every section renders inside its
// group, marked current, with the group's secondary nav and no other group's
// sections. Three primary destinations stay visible at all times.
func TestGroupNavigationRendersEverySection(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for step := 0; step <= promotionStep; step++ {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": strconv.Itoa(step)}})
		if !strings.Contains(page.HTML, `name="pwa_step" value="`+strconv.Itoa(step)+`"`) {
			t.Fatalf("step %d did not render", step)
		}
		group := adminGroups[groupForStep(step)]
		start := strings.Index(page.HTML, `<nav class="pwa-tabs"`)
		if start < 0 {
			t.Fatalf("step %d: secondary nav missing", step)
		}
		tail := page.HTML[start:]
		end := strings.Index(tail, `</nav>`)
		if end < 0 {
			t.Fatalf("step %d: secondary nav is not closed", step)
		}
		secondary := tail[:end]
		for _, other := range adminGroups {
			for _, s := range other.Steps {
				rendered := strings.Contains(secondary, `name="pwa_tab" value="`+strconv.Itoa(s)+`"`)
				if other.Key == group.Key && !rendered {
					t.Fatalf("step %d: section %d of its own group is missing", step, s)
				}
				if other.Key != group.Key && rendered {
					t.Fatalf("step %d: the %s group leaks section %d into the secondary nav", step, other.Key, s)
				}
			}
		}
		if got := strings.Count(page.HTML, `class="pwa-group"`); got != 3 {
			t.Fatalf("step %d: %d primary destinations, want 3", step, got)
		}
		if got := strings.Count(page.HTML, `class="pwa-group" aria-current="page"`); got != 1 {
			t.Fatalf("step %d: %d active destinations, want 1", step, got)
		}
		if got := strings.Count(page.HTML, `class="pwa-tab" aria-current="page"`); got != 1 {
			t.Fatalf("step %d: %d current sections, want 1", step, got)
		}
	}
}

// TestLegacyTabQueryRendersTheSection: ?tab=N and the named aliases deep-link to
// the mapped section instead of the Dashboard.
func TestLegacyTabQueryRendersTheSection(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	for key, step := range map[string]int{"3": 3, "screenshots": 3, "promotion": promotionStep, "qr": qrStep} {
		page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": key}})
		if !strings.Contains(page.HTML, `name="pwa_step" value="`+strconv.Itoa(step)+`"`) {
			t.Fatalf("tab=%q did not render step %d", key, step)
		}
	}
}

// TestDashboardGroupSwitchingKeepsTheFormContract: a primary destination posts
// the same pwa_tab field the section nav always used, so no handler branch is
// duplicated and the draft/nonce flow is untouched.
func TestDashboardGroupSwitchingKeepsTheFormContract(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	revision := fieldFrom(page.HTML, "pwa_revision")
	for _, tc := range []struct{ group, step string }{{"Build", "1"}, {"Promote", designStepString()}, {"Manage", "0"}} {
		res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
			"pwa_revision": revision, "pwa_step": "0", "pwa_tab": tc.step,
		}})
		if len(res.Notices) > 0 {
			t.Fatalf("%s group switch produced notices: %#v", tc.group, res.Notices)
		}
		if !strings.Contains(res.HTML, `name="pwa_step" value="`+tc.step+`"`) {
			t.Fatalf("%s group switch did not render step %s", tc.group, tc.step)
		}
	}
}

func designStepString() string { return strconv.Itoa(designStep) }
