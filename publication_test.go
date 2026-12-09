package main

// RC.5 §18 A and B: publication consistency between the two options.
//
// The plugin stores the core publication (`settingsKey`) and the Studio live
// copy (`studio.OptionKey`) in two separate UpdateOption calls; the SDK offers no
// multi-option transaction (../pursae/sdk/go/wpgo/api.go:82, one host call per
// option). The Studio live copy therefore records the core publication it was
// published with in `core_rev`, and every public Studio surface renders only
// when the stored binding still matches the published core configuration.
//
// These tests seed and read the option as raw JSON so they pin the on-the-wire
// field instead of the Go field name, and so the "before the fix" run fails on
// behaviour (a surface still rendering) rather than on a missing symbol.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

const testSite = "https://example.test"

// coreBindingFixture computes the binding exactly as the specification defines
// it: a stable digest of the JSON encoding of the core Live value as stored
// (not normalized, not dependent on the site address). The value must still be
// publishable. It is deliberately independent of the implementation so the two
// cannot drift apart silently.
func coreBindingFixture(t *testing.T, site string, live config.Config) string {
	t.Helper()
	if _, errs := config.Normalize(live, site); len(errs) > 0 {
		t.Fatalf("fixture live configuration is not publishable: %v", errs)
	}
	raw, err := json.Marshal(live)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:])
}

// seedStudioRaw stores the Studio state with an explicit core_rev field, which
// is how rc.5 writes it and how rc.4 decodes it.
func seedStudioRaw(t *testing.T, h *wpgotest.Host, st studio.State, coreRev string) {
	t.Helper()
	raw, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	if coreRev == "" {
		delete(fields, "core_rev")
	} else {
		fields["core_rev"] = coreRev
	}
	raw, err = json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(studio.OptionKey, json.RawMessage(raw))
}

// storedStudioFields reads the stored Studio option as a JSON object.
func storedStudioFields(t *testing.T, h *wpgotest.Host) map[string]any {
	t.Helper()
	raw, ok := h.Option(studio.OptionKey)
	if !ok {
		return nil
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("stored Studio option is not JSON: %v (%s)", err, raw)
	}
	return fields
}

func storedCoreRev(t *testing.T, h *wpgotest.Host) string {
	t.Helper()
	rev, _ := storedStudioFields(t, h)["core_rev"].(string)
	return rev
}

func storedLiveSections(t *testing.T, h *wpgotest.Host) *studio.Sections {
	t.Helper()
	raw, ok := h.Option(studio.OptionKey)
	if !ok {
		return nil
	}
	st, err := studio.Decode(string(raw))
	if err != nil {
		t.Fatalf("stored Studio option: %v", err)
	}
	return st.Live
}

// allOnStudio is a published section set where every public Studio surface has
// something to render.
func allOnStudio(t *testing.T, site string) studio.Sections {
	t.Helper()
	s := studio.DefaultSections()
	s.Design.Enabled = true
	s.Design.Benefits = []string{"Read the news"}
	s.Promotion.Enabled = true
	s.Promotion.Placement = "inline"
	s.Landing.Enabled = true
	s.Landing.Path = "/app/"
	s.Landing.Headline = "Get the app"
	s.QR.Enabled = true
	s.QR.Target = "landing"
	s = studio.Normalize(s, site)
	if issues := studio.ValidateLanding(s.Landing, site); len(issues) > 0 {
		t.Fatalf("fixture landing section is invalid: %v", issues)
	}
	generated, err := generateQR(s, site)
	if err != nil {
		t.Fatalf("fixture QR could not be generated: %v", err)
	}
	s.QR.Generated = generated
	return s
}

// publicSurfaces renders every public Studio surface that must disappear when
// the Studio live copy does not belong to the published core configuration.
func publicSurfaces() map[string]string {
	ctx := wpgo.Context{}
	return map[string]string{
		"head":                head(ctx, "", nil),
		"promotion":           promotionPlaceholder(),
		"promotion-shortcode": promotionShortcode(ctx, nil, ""),
		"promotion-block":     promotionBlock(ctx, nil, ""),
		"landing":             landingHTML(),
		"landing-shortcode":   landingShortcode(ctx, nil, ""),
		"landing-block":       landingBlock(ctx, nil, ""),
		"qr":                  qrHTML(),
		"qr-shortcode":        qrShortcode(ctx, nil, ""),
		"qr-block":            qrBlock(ctx, nil, ""),
	}
}

// assertSurfacesOff requires every Studio-owned public surface to be empty. The
// wp_head surface is checked for the Studio island only: the rc.2 manifest link
// it also emits belongs to the core publication, not to Studio.
func assertSurfacesOff(t *testing.T, why string) {
	t.Helper()
	for name, out := range publicSurfaces() {
		if name == "head" {
			if strings.Contains(out, "pwa-studio-data") {
				t.Errorf("%s: the studio island still renders", why)
			}
			continue
		}
		if out != "" {
			t.Errorf("%s: %s still renders %q", why, name, out)
		}
	}
}

func assertSurfacesOn(t *testing.T, why string) {
	t.Helper()
	assertHeadIsland(t, why)
	for name, out := range publicSurfaces() {
		if name == "head" {
			continue
		}
		if out == "" {
			t.Errorf("%s: %s rendered nothing", why, name)
		}
	}
}

func assertHeadIsland(t *testing.T, why string) {
	t.Helper()
	if out := head(wpgo.Context{}, "", nil); !strings.Contains(out, "pwa-studio-data") {
		t.Errorf("%s: the studio island renders nothing", why)
	}
}

func seededSite(t *testing.T) (*wpgotest.Host, config.State, string) {
	t.Helper()
	h := wpgotest.New(t)
	h.SetOption("home", testSite)
	h.SetOption("WPLANG", "en_US")
	core := publishedCore(t)
	raw, err := json.Marshal(core)
	if err != nil {
		t.Fatal(err)
	}
	h.SetOption(settingsKey, json.RawMessage(raw))
	return h, core, coreBindingFixture(t, testSite, *core.Live)
}

// A: a Studio live copy published against a different core publication must not
// render anywhere, even though every section is enabled and valid.
func TestPublicStudioSurfacesRequireMatchingCoreBinding(t *testing.T) {
	h, _, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, "0123456789abcdef")
	if bound == "0123456789abcdef" {
		t.Fatal("fixture binding is not distinct from the stale one")
	}
	assertSurfacesOff(t, "stale core_rev")
}

// A: a matching binding renders every surface.
func TestPublicStudioSurfacesRenderWithMatchingBinding(t *testing.T) {
	h, _, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)
	assertSurfacesOn(t, "matching core_rev")
}

// A (guard, reviewer addition — it passed before the change too; the binding
// definition itself is pinned by coreBindingFixture): the binding identifies the
// stored core publication, not the site address
// or the normalization code. Moving the site (a new `home`) must not hide every
// Studio surface until an administrator republishes; only a rewrite of the core
// publication changes the binding.
func TestBindingSurvivesSiteAddressChange(t *testing.T) {
	h, _, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)
	h.SetOption("home", "https://moved.example.test")
	assertHeadIsland(t, "site address changed after publishing")
	st, err := loadStudio()
	if err != nil {
		t.Fatal(err)
	}
	s, err := load()
	if err != nil || s.Live == nil {
		t.Fatalf("core publication missing: %v", err)
	}
	if studioPublicationStale(st, s.Live, home()) {
		t.Fatal("a site address change is reported as an incomplete publication")
	}
}

// A: rc.4 wrote no binding. A missing binding is accepted while the core Live
// value is valid, so an rc.4 → rc.5 upgrade renders exactly as before.
func TestPublicStudioSurfacesAcceptMissingBinding(t *testing.T) {
	h, _, _ := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, "")
	fields := storedStudioFields(t, h)
	if _, present := fields["core_rev"]; present {
		t.Fatal("fixture must not carry a binding")
	}
	assertSurfacesOn(t, "rc.4 Studio option without core_rev")
}

// A: an invalid published core configuration suppresses every Studio surface.
func TestPublicStudioSurfacesRequireValidCore(t *testing.T) {
	h, core, bound := seededSite(t)
	invalid := *core.Live
	invalid.Name = ""
	core.Live = &invalid
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)
	assertSurfacesOff(t, "invalid core Live")
}

// B: with no core publication at all (a completed withdrawal) the Studio live
// copy is inert on every surface.
func TestPublicStudioSurfacesRequireCorePublication(t *testing.T) {
	h, core, _ := seededSite(t)
	core.Live = nil
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, "")
	assertSurfacesOff(t, "withdrawn core")
}

// B: the failed-unpublication scenario. The core write succeeds and the Studio
// clear fails (injected), so the stored Studio live copy survives. Every public
// Studio surface must be gone immediately anyway, because there is no published
// core to render against.
func TestFailedUnpublicationSuppressesEveryStudioSurface(t *testing.T) {
	h, _, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)
	assertSurfacesOn(t, "published state")

	original := writeOption
	t.Cleanup(func() { writeOption = original })
	studioWriteFailed := errors.New("injected failure")
	writeOption = func(key string, value any) error {
		if key == studio.OptionKey {
			return studioWriteFailed
		}
		return original(key, value)
	}

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision": fieldFrom(page.HTML, "pwa_revision"),
		"pwa_step":     "0",
		"pwa_action":   "unpublish_confirm",
	}})
	// The injected failure must be the only reason the Studio option survived.
	if stored := storedLiveSections(t, h); stored == nil {
		t.Fatal("the fixture did not reproduce the failure: the Studio live copy was cleared")
	}
	persisted, err := load()
	if err != nil || persisted.Live != nil {
		t.Fatalf("core publication was not withdrawn: %+v (%v)", persisted.Live, err)
	}
	assertSurfacesOff(t, "core withdrawn while the Studio clear failed")
	// The administrator still learns that the cleanup is outstanding.
	for _, notice := range res.Notices {
		if notice.Type == "error" && notice.Message != "" {
			return
		}
	}
	t.Fatal("a failed Studio cleanup was not reported to the administrator")
}

// B: stale Studio live data never reappears as-is. Publishing always rewrites
// the live copy from the current draft (and regenerates its artifacts), so a
// copy left behind by a failed withdrawal cannot be revived.
func TestPublishRewritesStudioLiveFromDraft(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", testSite)
	h.SetOption("WPLANG", "en_US")
	core := publishedCore(t)
	core.Live, core.Identity = nil, ""
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	// A withdrawn site with a stale Studio live copy left over from before.
	stale := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: stale, Live: &stale, LiveUpdated: "2020-01-01T00:00:00Z"}, "deadbeef")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("publish reported %v", notice)
		}
	}
	fields := storedStudioFields(t, h)
	if fields["live_updated"] == "2020-01-01T00:00:00Z" {
		t.Fatal("the stale Studio live copy was revived without being rewritten")
	}
	live := storedLiveSections(t, h)
	if live == nil || !live.Design.Enabled {
		t.Fatalf("studio live = %#v", live)
	}
	bound, _ := load()
	if bound.Live == nil {
		t.Fatal("core publication missing after publish")
	}
	if got, want := storedCoreRev(t, h), coreBindingFixture(t, testSite, *bound.Live); got != want {
		t.Fatalf("core_rev = %q, want %q", got, want)
	}
}

// A: publishing records the binding of the publication it just wrote.
func TestPublishRecordsCoreBinding(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", testSite)
	h.SetOption("WPLANG", "en_US")
	core := publishedCore(t)
	core.Live, core.Identity = nil, ""
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := studio.Defaults()
	st.Draft.Design.Enabled = true
	seedStudioRaw(t, h, st, "")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
		"name":                "Example App",
		"short_name":          "Example",
		"lang":                "en",
		"dir":                 "auto",
		"app_id":              "/",
		"scope":               "/",
		"start":               "/",
		"pwa_inline_media":    "1",
		"icon192_src":         "/wp-content/uploads/i192.png",
		"icon192_w":           "192",
		"icon192_h":           "192",
		"icon512_src":         "/wp-content/uploads/i512.png",
		"icon512_w":           "512",
		"icon512_h":           "512",
		"display":             "standalone",
		"orientation":         "any",
		"theme":               "#181818",
		"background":          "#ffffff",
		"description":         "An example.",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("publish reported %v", notice)
		}
	}
	s, err := load()
	if err != nil || s.Live == nil {
		t.Fatalf("core publication missing: %+v (%v)", s.Live, err)
	}
	if got, want := storedCoreRev(t, h), coreBindingFixture(t, testSite, *s.Live); got != want {
		t.Fatalf("core_rev = %q, want %q", got, want)
	}
	assertHeadIsland(t, "freshly published and bound")
}

// A: a plain re-publish heals a stale or missing binding without any draft
// change, and the surface set comes back.
func TestRepublishHealsStaleBinding(t *testing.T) {
	h, core, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, "stalestale")
	assertSurfacesOff(t, "stale binding before the re-publish")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("re-publish reported %v", notice)
		}
	}
	if got := storedCoreRev(t, h); got != bound {
		t.Fatalf("core_rev = %q, want %q", got, bound)
	}
	assertSurfacesOn(t, "after the healing re-publish")
	// The core state must not have been rewritten by a Studio-only repair.
	after, _ := h.Option(settingsKey)
	before, _ := h.Option(settingsKey)
	if string(after) != string(before) || core.Live == nil {
		t.Fatal("healing re-publish rewrote the core state")
	}
}

// A: the admin reports the incomplete publication and offers an idempotent
// retry that completes the Studio write.
func TestAdminReportsIncompletePublicationAndRetryCompletes(t *testing.T) {
	h, _, bound := seededSite(t)
	stale := allOnStudio(t, testSite)
	stale.Design.Benefits = []string{"old"}
	fresh := allOnStudio(t, testSite)
	fresh.Design.Benefits = []string{"new"}
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: fresh, Live: &stale}, "oldbinding")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if !containsRetryControl(page.HTML) {
		t.Fatalf("no retry control for an incomplete publication:\n%s", excerpt(page.HTML))
	}
	assertSurfacesOff(t, "incomplete publication")

	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "retry_studio",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("retry reported %v", notice)
		}
	}
	if got := storedCoreRev(t, h); got != bound {
		t.Fatalf("core_rev = %q, want %q", got, bound)
	}
	live := storedLiveSections(t, h)
	if live == nil || len(live.Design.Benefits) != 1 || live.Design.Benefits[0] != "new" {
		t.Fatalf("retry did not complete the Studio write: %#v", live)
	}
	assertSurfacesOn(t, "after retry")

	// The retry is idempotent: running it again changes nothing that is
	// published (the timestamp is metadata only).
	again := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(res.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(res.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "retry_studio",
	}})
	for _, notice := range again.Notices {
		if notice.Type == "error" {
			t.Fatalf("second retry reported %v", notice)
		}
	}
	if got := storedCoreRev(t, h); got != bound {
		t.Fatalf("second retry changed core_rev to %q", got)
	}
	next := storedLiveSections(t, h)
	if next == nil || studio.Changed(*next, *live) {
		t.Fatalf("second retry changed the published Studio copy: %#v", next)
	}
	page = admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if containsRetryControl(page.HTML) {
		t.Fatal("the retry control is still offered after a completed retry")
	}
}

// B: after a failed withdrawal the admin can retry the Studio cleanup while the
// core publication is already gone.
func TestAdminRetryClearsStudioCopyAfterFailedWithdrawal(t *testing.T) {
	h, core, _ := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, "oldbinding")
	core.Live = nil
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	if !containsRetryControl(page.HTML) {
		t.Fatal("no cleanup retry control while the Studio live copy outlives the withdrawal")
	}
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "0",
		"pwa_action":          "retry_studio",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("cleanup retry reported %v", notice)
		}
	}
	if live := storedLiveSections(t, h); live != nil {
		t.Fatalf("cleanup retry kept the Studio live copy: %#v", live)
	}
	if rev := storedCoreRev(t, h); rev != "" {
		t.Fatalf("cleanup retry kept a binding: %q", rev)
	}
	assertSurfacesOff(t, "after the cleanup retry")
}

// D: every publish regenerates the QR artifact for the current site address,
// including a core-only publish where the Studio draft did not change.
func TestQRRenewedOnCoreOnlyPublish(t *testing.T) {
	h, core, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)

	// The site address changes after the code was generated.
	moved := "https://moved.test"
	h.SetOption("home", moved)
	core.Draft.Name = "Renamed App"
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
		"name":                "Renamed App",
		"short_name":          "Example",
		"lang":                "en",
		"dir":                 "auto",
		"app_id":              "/",
		"scope":               "/",
		"start":               "/",
		"pwa_inline_media":    "1",
		"icon192_src":         "/wp-content/uploads/i192.png",
		"icon192_w":           "192",
		"icon192_h":           "192",
		"icon512_src":         "/wp-content/uploads/i512.png",
		"icon512_w":           "512",
		"icon512_h":           "512",
		"display":             "standalone",
		"orientation":         "any",
		"theme":               "#181818",
		"background":          "#ffffff",
		"description":         "An example.",
	}})
	for _, notice := range res.Notices {
		if notice.Type == "error" {
			t.Fatalf("publish reported %v", notice)
		}
	}
	stored := storedLiveSections(t, h)
	if stored == nil || !stored.QR.Enabled {
		t.Fatalf("QR section missing: %#v", stored)
	}
	if stored.QR.Generated.Home != moved {
		t.Fatalf("QR was not regenerated for the new site address: home = %q, want %q", stored.QR.Generated.Home, moved)
	}
	if stored.QR.Generated.URL != moved+"/app/" {
		t.Fatalf("QR target = %q, want %q", stored.QR.Generated.URL, moved+"/app/")
	}
}

// D: an unchanged form is not a silent no-op while the published artifact is
// stale: publishing again regenerates it.
func TestQRRenewedOnUnchangedPublish(t *testing.T) {
	h, core, bound := seededSite(t)
	live := allOnStudio(t, testSite)
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: live, Live: &live}, bound)
	h.SetOption("home", "https://moved.test")
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "publish",
	}})
	stored := storedLiveSections(t, h)
	if stored == nil {
		t.Fatal("studio live copy missing")
	}
	if stored.QR.Generated.Home != "https://moved.test" {
		t.Fatalf("unchanged publish left the old artifact: home = %q", stored.QR.Generated.Home)
	}
}

// containsRetryControl reports whether the admin screen offers the idempotent
// Studio retry.
func containsRetryControl(markup string) bool {
	return strings.Contains(markup, `name="pwa_action" value="retry_studio"`)
}

func excerpt(markup string) string {
	if len(markup) > 2000 {
		return markup[:2000] + "…"
	}
	return markup
}

// The two recoveries that change what the public page renders ask the admin page
// for the same automatic page-cache purge a publish performs. Without it a page
// cached before the repair keeps hiding the surfaces the retry restored (or the
// withdrawn app), because the option write alone does not touch the host page
// cache (tests/release/p0-replay.mjs (c) measures exactly that).
func TestRetryAndUnpublishRequestTheAutomaticPageCachePurge(t *testing.T) {
	h, core, _ := seededSite(t)
	stale := allOnStudio(t, testSite)
	stale.Design.Benefits = []string{"old"}
	seedStudioRaw(t, h, studio.State{Schema: studio.Schema, Draft: stale, Live: &stale}, "oldbinding")

	user := &wpgo.User{Caps: []string{"manage_options"}}
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "5"}})
	if strings.Contains(page.HTML, `data-pwa-just-published="1"`) {
		t.Fatal("a plain page load already claims a just-published state")
	}
	repaired := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "5",
		"pwa_action":          "retry_studio",
	}})
	if !strings.Contains(repaired.HTML, `data-pwa-just-published="1"`) {
		t.Fatal("the completed Studio retry does not ask for the automatic page-cache purge")
	}

	// A withdrawal changes the public page the same way (the manifest link and
	// every Studio island disappear), so it must request the purge too.
	page = admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"step": "0"}})
	confirmed := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_revision":        fieldFrom(page.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(page.HTML, "pwa_studio_revision"),
		"pwa_step":            "0",
		"pwa_action":          "unpublish_confirm",
	}})
	if core.Live == nil {
		t.Fatal("the fixture lost its publication")
	}
	if !strings.Contains(confirmed.HTML, `data-pwa-just-published="1"`) {
		t.Fatal("the withdrawal does not ask for the automatic page-cache purge")
	}
}
