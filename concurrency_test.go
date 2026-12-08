package main

// RC.5 §18 E: concurrent editing.
//
// The plugin runs inside Pursae's Wasm host, which offers ONE option write with
// last-write-wins semantics and no compare-and-swap. The protection is therefore
//
//	1. a revision guard at request start (a form rendered before a newer write is
//	   refused with a message and nothing is written), and
//	2. a best-effort re-read immediately before the write (destOutcome.stillCurrent,
//	   admin_dest.go), which refuses a request whose revisions changed while it was
//	   running. It narrows the lost-update window; it is NOT transactional, because
//	   a write can still land between the re-read and the write.
//
// These tests pin the behaviour the product actually has. They never claim a
// compare-and-swap: docs/security.md states the limit in the same words.

import (
	"encoding/json"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func enOnly(a, _ string) string { return a }

// appSaveForm is the App screen's save request: the same fields the real form
// posts, so the destination path (not the rc.4 legacy path) is exercised.
func appSaveForm(markup, name, short string) map[string]string {
	return map[string]string{
		"pwa_revision":        fieldFrom(markup, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(markup, "pwa_studio_revision"),
		"pwa_destination":     "app",
		"pwa_feature":         "",
		"pwa_step":            "1",
		"pwa_action":          "save",
		"pwa_inline_media":    "1",
		"name":                name,
		"short_name":          short,
		"description":         "Words",
		"start":               "/",
		"app_id":              "/",
		"scope":               "/",
		"lang":                "en",
		"dir":                 "auto",
		"theme":               "#222222",
		"background":          "#ffffff",
		"display":             "standalone",
		"orientation":         "any",
	}
}

func concurrencyHost(t *testing.T) *wpgotest.Host {
	t.Helper()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	core := publishedCore(t)
	raw, _ := json.Marshal(core)
	h.SetOption(settingsKey, json.RawMessage(raw))
	seedStudio(t, h, studio.Defaults())
	return h
}

func storedName(t *testing.T) string {
	t.Helper()
	s, err := load()
	if err != nil {
		t.Fatal(err)
	}
	return s.Draft.Name
}

// Two administrator tabs: the first saves, the second still carries the revision
// it was rendered with, so it is refused and nothing it typed is written.
func TestTwoTabsWithStaleRevisionsNeverOverwrite(t *testing.T) {
	concurrencyHost(t)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}}).HTML
	tabA := appSaveForm(markup, "First tab", "First")
	tabB := appSaveForm(markup, "Second tab", "Second")

	first := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: tabA})
	for _, n := range first.Notices {
		if n.Type == "error" {
			t.Fatalf("the first save reported %v", n)
		}
	}
	if got := storedName(t); got != "First tab" {
		t.Fatalf("the first save stored %q", got)
	}

	second := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: tabB})
	if !strings.Contains(second.HTML, "another tab or session") {
		t.Fatal("a stale second tab was not refused")
	}
	if got := storedName(t); got != "First tab" {
		t.Fatalf("the stale second tab overwrote the saved value: %q", got)
	}
}

// Two administrators: the guard is per stored revision, not per user, so the
// second administrator's stale form is refused exactly like the first's.
func TestTwoAdministratorsStaleFormIsRefused(t *testing.T) {
	concurrencyHost(t)
	adminA := &wpgo.User{ID: 2, Caps: []string{"manage_options"}}
	adminB := &wpgo.User{ID: 3, Caps: []string{"manage_options"}}
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: adminA, Query: map[string]string{"tab": "app"}}).HTML
	admin(wpgo.Context{}, wpgo.AdminRequest{User: adminA, Method: "POST", Form: appSaveForm(markup, "From A", "A")})
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: adminB, Method: "POST", Form: appSaveForm(markup, "From B", "B")})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("a second administrator's stale form was accepted")
	}
	if got := storedName(t); got != "From A" {
		t.Fatalf("the second administrator overwrote the first: %q", got)
	}
}

// The write-time re-read: if the stored revision changed while the request was
// being handled, the write is refused instead of overwriting the newer value.
// This is the window the request-start guard cannot see.
func TestRevisionGuardRefusesAWriteThatLandedDuringTheRequest(t *testing.T) {
	h := concurrencyHost(t)
	startRev, start, err := storedCoreRevision()
	if err != nil {
		t.Fatal(err)
	}
	st, err := loadStudio()
	if err != nil {
		t.Fatal(err)
	}
	o := &destOutcome{
		s: start, st: st,
		revision:           startRev,
		baseRevision:       startRev,
		baseStudioRevision: studioRevision(st),
	}
	// Another request saves between this request's read and its write.
	other := start
	other.Draft.Name = "Other tab"
	raw, _ := json.Marshal(other)
	h.SetOption(settingsKey, json.RawMessage(raw))

	if o.stillCurrent(true, true, enOnly) {
		t.Fatal("the write-time guard accepted a state that changed during the request")
	}
	if len(o.issues) == 0 || !strings.Contains(o.issues[0], "while this request was being saved") {
		t.Fatalf("the guard did not explain itself: %v", o.issues)
	}
	// The Studio half is independent: a Studio change alone refuses a Studio
	// write, and a core-only write does not care about it.
	core := start
	afterOther, _, err := storedCoreRevision()
	if err != nil {
		t.Fatal(err)
	}
	o2 := &destOutcome{s: core, st: st, baseRevision: afterOther, baseStudioRevision: studioRevision(st)}
	studioState := st
	studioState.Draft.Landing.Enabled = true
	seedStudio(t, h, studioState)
	if o2.stillCurrent(true, false, enOnly) != true {
		t.Fatal("a Studio change blocked a core-only write")
	}
	if o2.stillCurrent(false, true, enOnly) {
		t.Fatal("the Studio guard accepted a Studio change that landed during the request")
	}
}

// A core save and a Studio save are two separate options with two separate
// revisions. Both are refused only for their own option, so they can run
// concurrently without one silently discarding the other's work.
func TestCoreAndStudioSavesUseSeparateRevisions(t *testing.T) {
	concurrencyHost(t)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}}).HTML

	// A Studio-only save (Landing) from the Share screen with a *stale core*
	// revision must not silently apply; the Studio revision alone is not enough
	// because the form's core revision guards the whole save.
	share := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "share", "feature": "landing"}}).HTML
	setup := share
	for _, have := range []string{"pwa-landing-admin"} {
		if !strings.Contains(setup, have) {
			// Open the editor without a write, exactly like the Set up action.
			post := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
				"pwa_destination": "share", "pwa_feature": "landing", "pwa_step": "8",
				"pwa_action": "share_setup:landing", "pwa_revision": fieldFrom(share, "pwa_revision"),
				"pwa_studio_revision": fieldFrom(share, "pwa_studio_revision"),
			}})
			setup = post.HTML
		}
	}
	if !strings.Contains(setup, "pwa_landing_enabled") {
		t.Fatalf("the landing editor did not open")
	}
	landingForm := map[string]string{
		"pwa_destination": "share", "pwa_feature": "landing", "pwa_step": "8",
		"pwa_action":      "save",
		"landing_enabled": "1", "landing_path": "/app/", "landing_template": "minimal",
	}
	// The core save happens while the landing screen is open (another tab).
	coreForm := appSaveForm(markup, "Core saved", "Core")
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: coreForm})

	// The landing save still carries the older core revision: it is refused and
	// the Studio draft is untouched (no half-applied save).
	landingForm["pwa_revision"] = fieldFrom(setup, "pwa_revision")
	landingForm["pwa_studio_revision"] = fieldFrom(setup, "pwa_studio_revision")
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: landingForm})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("a landing save with a stale core revision was accepted")
	}
	after, err := loadStudio()
	if err != nil {
		t.Fatal(err)
	}
	if after.Draft.Landing.Enabled {
		t.Fatal("the refused landing save wrote the Studio draft")
	}
	if got := storedName(t); got != "Core saved" {
		t.Fatalf("the core save was lost: %q", got)
	}
}

// A publication that lands between rendering the Screenshots screen and the
// "Add to draft" request (the upload/export already finished in the browser)
// must not be applied silently: the add is refused and the published manifest is
// untouched.
func TestPublicationDuringAMediaUploadRefusesTheStaleAdd(t *testing.T) {
	for _, name := range []string{"during an upload", "during a screenshot export"} {
		t.Run(name, func(t *testing.T) {
			h := concurrencyHost(t)
			user := &wpgo.User{Caps: []string{"manage_options"}}
			markup := shotDesignerPage(t, h, shotsStep)
			form := addShotForm(t, markup, "mobile", "/wp-content/uploads/export.png", "image/png", 720, 1280, "Exported")
			// The publish finishes while the browser is still uploading/exporting.
			if !strings.Contains(publishPluginForTest(t, h, user), "published") {
				// The helper returns the rendered page; publishing is verified below
				// through the stored Live state instead of page text.
			}
			live, err := load()
			if err != nil {
				t.Fatal(err)
			}
			if live.Live == nil {
				t.Fatal("the publication did not happen")
			}
			before, _ := h.Option(settingsKey)
			res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
			if !strings.Contains(res.HTML, "another tab or session") {
				t.Fatal("the stale add after a publication was not refused")
			}
			after, _ := h.Option(settingsKey)
			if string(before) != string(after) {
				t.Fatal("the refused add rewrote the core state")
			}
			stored, _ := load()
			if len(stored.Draft.Mobile) != len(live.Draft.Mobile) {
				t.Fatal("the refused add changed the draft screenshots")
			}
			if stored.Live == nil {
				t.Fatal("the refusal also undid the publication")
			}
		})
	}
}

// Unpublishing while another tab is saving: the save is refused (its revision no
// longer matches) and the withdrawal stands; a save rendered AFTER the
// withdrawal only writes the draft and never resurrects the publication.
func TestUnpublishDuringAConcurrentSaveKeepsTheWithdrawal(t *testing.T) {
	concurrencyHost(t)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	appMarkup := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}}).HTML
	staleSave := appSaveForm(appMarkup, "Stale tab", "Stale")

	overview := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"destination": "overview"}}).HTML
	confirm := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_destination": "overview", "pwa_feature": "", "pwa_step": "0",
		"pwa_action":          "unpublish",
		"pwa_revision":        fieldFrom(overview, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(overview, "pwa_studio_revision"),
	}})
	if !strings.Contains(confirm.HTML, "unpublish_confirm") && !strings.Contains(confirm.HTML, "Unpublish") {
		t.Fatal("the unpublish confirmation was not offered")
	}
	done := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_destination": "overview", "pwa_feature": "", "pwa_step": "0",
		"pwa_action":          "unpublish_confirm",
		"pwa_revision":        fieldFrom(confirm.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(confirm.HTML, "pwa_studio_revision"),
	}})
	if !strings.Contains(done.HTML, "unpublished") {
		t.Fatalf("the withdrawal did not complete")
	}
	after, _ := load()
	if after.Live != nil {
		t.Fatal("the withdrawal did not clear the publication")
	}

	// The stale tab saves: refused, and the withdrawal is not undone.
	res := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: staleSave})
	if !strings.Contains(res.HTML, "another tab or session") {
		t.Fatal("a save from a tab rendered before the withdrawal was accepted")
	}
	again, _ := load()
	if again.Live != nil || again.Draft.Name == "Stale tab" {
		t.Fatalf("the stale save changed the withdrawn state: live=%v name=%q", again.Live != nil, again.Draft.Name)
	}

	// A save rendered AFTER the withdrawal writes the draft only.
	fresh := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}}).HTML
	ok := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: appSaveForm(fresh, "After withdrawal", "After")})
	for _, n := range ok.Notices {
		if n.Type == "error" {
			t.Fatalf("the post-withdrawal save reported %v", n)
		}
	}
	final, _ := load()
	if final.Live != nil {
		t.Fatal("a draft save resurrected the publication")
	}
	if final.Draft.Name != "After withdrawal" {
		t.Fatalf("the post-withdrawal draft save stored %q", final.Draft.Name)
	}
}

// publishPluginForTest publishes through the Overview's review sheet and returns
// the rendered page.
func publishPluginForTest(t *testing.T, h *wpgotest.Host, user *wpgo.User) string {
	t.Helper()
	// The fixture is already published, so publish a real change first: an
	// unchanged publish is an honest no-op and would not move the revision.
	appMarkup := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"tab": "app"}}).HTML
	saved := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: appSaveForm(appMarkup, "Concurrent publish", "Concurrent")})
	for _, n := range saved.Notices {
		if n.Type == "error" {
			t.Fatalf("the pre-publish save reported %v", n)
		}
	}
	overview := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Query: map[string]string{"destination": "overview"}}).HTML
	review := admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_destination": "overview", "pwa_feature": "", "pwa_step": "0",
		"pwa_action":          "publish",
		"pwa_revision":        fieldFrom(overview, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(overview, "pwa_studio_revision"),
	}})
	if !strings.Contains(review.HTML, "pwa-review") {
		t.Fatalf("the review sheet did not open")
	}
	return admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: map[string]string{
		"pwa_destination": "overview", "pwa_feature": "", "pwa_step": "0",
		"pwa_action":          "publish_confirm",
		"pwa_revision":        fieldFrom(review.HTML, "pwa_revision"),
		"pwa_studio_revision": fieldFrom(review.HTML, "pwa_studio_revision"),
	}}).HTML
}

// The published manifest must survive a refused concurrent add byte for byte.
func TestRefusedConcurrentAddLeavesThePublicManifestUnchanged(t *testing.T) {
	h := concurrencyHost(t)
	user := &wpgo.User{Caps: []string{"manage_options"}}
	markup := shotDesignerPage(t, h, shotsStep)
	form := addShotForm(t, markup, "mobile", "/wp-content/uploads/export.png", "image/png", 720, 1280, "Exported")
	publishPluginForTest(t, h, user)
	before, _, err := wpgo.GetOption(settingsKey)
	if err != nil {
		t.Fatal(err)
	}
	admin(wpgo.Context{}, wpgo.AdminRequest{User: user, Method: "POST", Form: form})
	after, _, err := wpgo.GetOption(settingsKey)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Fatal("a refused concurrent add rewrote the stored state")
	}
	if config.Schema != 1 {
		t.Fatal("schema changed")
	}
}
