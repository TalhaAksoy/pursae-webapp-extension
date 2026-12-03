package main

import (
	"encoding/json"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"example.org/pursae-web-app/internal/config"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

// identityFixture is a published Web App with a locked identity ("/") and a
// draft that already differs, so every save below is a real change.
func identityFixture() config.State {
	published := config.Config{ID: "/", Name: "Published name", ShortName: "Published", Start: "/", Scope: "/",
		Display: "standalone", Orientation: "any", Theme: "#222222", Background: "#ffffff", Lang: "en", Dir: "auto",
		Icon192: config.Image{Src: "/wp-content/uploads/icon192.png"}, Icon512: config.Image{Src: "/wp-content/uploads/icon512.png"}}
	draft := published
	draft.Name = "Draft name"
	return config.State{Schema: config.Schema, InlineMedia: true, Draft: draft, Live: &published, Identity: "/", Updated: "2026-01-01T00:00:00Z"}
}

func identityHost(t *testing.T) *wpgotest.Host {
	t.Helper()
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	return h
}

func identityUser() *wpgo.User { return &wpgo.User{Caps: []string{"manage_options"}} }

// identityRevision reads the stale-form revision the admin form renders.
func identityRevision(t *testing.T) string {
	t.Helper()
	page := admin(wpgo.Context{}, wpgo.AdminRequest{User: identityUser(), Query: map[string]string{"step": "1"}})
	const marker = `name="pwa_revision" value="`
	_, tail, ok := strings.Cut(page.HTML, marker)
	revision, _, ends := strings.Cut(tail, `"`)
	if !ok || !ends || len(revision) != 64 {
		t.Fatal("revision not rendered")
	}
	return revision
}

// identityStep1 is a complete Identity form; applyStep overwrites every field
// it owns, so a partial form would look like a draft change of its own.
func identityStep1(overrides map[string]string) map[string]string {
	form := map[string]string{"name": "Draft name", "short_name": "Published", "description": "", "app_id": "/",
		"start": "/", "scope": "/", "lang": "en", "dir": "auto"}
	for k, v := range overrides {
		form[k] = v
	}
	return form
}

func identityPost(t *testing.T, step int, action string, form map[string]string) wpgo.AdminResponse {
	t.Helper()
	if form == nil {
		form = map[string]string{}
	}
	form["pwa_revision"] = identityRevision(t)
	form["pwa_step"] = strconv.Itoa(step)
	form["pwa_action"] = action
	return admin(wpgo.Context{}, wpgo.AdminRequest{User: identityUser(), Method: "POST", Form: form})
}

func identityState(t *testing.T) config.State {
	t.Helper()
	s, err := load()
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func seed(t *testing.T, s config.State) {
	t.Helper()
	raw, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	identityHost(t).SetOption(settingsKey, json.RawMessage(raw))
}

// TestDraftSavesAfterPublicationKeepIdentityAndLiveState: no draft step, in any
// tab, may rewrite the locked identity or the published snapshot.
func TestDraftSavesAfterPublicationKeepIdentityAndLiveState(t *testing.T) {
	for _, tc := range []struct {
		name string
		step int
		form map[string]string
	}{
		{"identity", 1, identityStep1(map[string]string{"name": "Edited name", "app_id": "/news/"})},
		{"branding", 2, map[string]string{"theme": "#123456", "background": "#ffffff", "display": "standalone", "orientation": "any"}},
		{"screenshots", 3, map[string]string{"mobile_1_src": "/wp-content/uploads/shot.png", "mobile_1_w": "720", "mobile_1_h": "1280", "mobile_1_label": "Home"}},
		{"installation", 4, map[string]string{"install_label": "Get the app", "categories": "news"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			seed(t, identityFixture())
			before := identityState(t)
			saved := identityPost(t, tc.step, "save", tc.form)
			if len(saved.Notices) != 1 || saved.Notices[0].Message != "Draft saved." {
				t.Fatalf("save notice: %+v", saved.Notices)
			}
			after := identityState(t)
			if after.Identity != before.Identity {
				t.Fatalf("draft save changed the identity: %q -> %q", before.Identity, after.Identity)
			}
			if before.Live == nil || after.Live == nil || !equalPublication(*before.Live, *after.Live) {
				t.Fatalf("draft save changed the publication: %#v -> %#v", before.Live, after.Live)
			}
			if reflect.DeepEqual(before.Draft, after.Draft) {
				t.Fatal("the draft did not change, so the guard was not exercised")
			}
		})
	}
}

// TestDraftIdentityChangeAfterPublicationIsIgnoredAndManifestStable: a draft
// app_id change is dropped on save, and the manifest endpoint keeps returning
// exactly the same bytes.
func TestDraftIdentityChangeAfterPublicationIsIgnoredAndManifestStable(t *testing.T) {
	seed(t, identityFixture())
	beforeManifest := manifest(wpgo.Context{}, nil)
	if beforeManifest.Status != 200 {
		t.Fatalf("fixture is not published: %d", beforeManifest.Status)
	}
	beforeBody := string(beforeManifest.Body)

	saved := identityPost(t, 1, "save", identityStep1(map[string]string{"app_id": "/other/", "name": "Renamed"}))
	if len(saved.Notices) != 1 || saved.Notices[0].Message != "Draft saved." {
		t.Fatalf("save notice: %+v", saved.Notices)
	}
	after := identityState(t)
	if after.Draft.ID != "/" {
		t.Fatalf("draft app_id change was kept: %q", after.Draft.ID)
	}
	if after.Draft.Name != "Renamed" {
		t.Fatalf("an unrelated draft field was lost: %q", after.Draft.Name)
	}
	if after.Identity != "/" || after.Live == nil || after.Live.ID != "/" {
		t.Fatalf("publication identity changed: %#v", after)
	}
	afterManifest := manifest(wpgo.Context{}, nil)
	if afterManifest.Status != 200 || string(afterManifest.Body) != beforeBody {
		t.Fatalf("manifest output changed after a draft save:\n%s\n%s", beforeBody, afterManifest.Body)
	}
	if !strings.Contains(beforeBody, `"id":"/"`) {
		t.Fatalf("manifest does not carry the locked id: %s", beforeBody)
	}

	// A stale draft whose ID was written before the lock (older schema or a
	// direct option edit) is rejected at publication, never silently applied.
	stale := identityFixture()
	stale.Draft.ID = "/other/"
	seed(t, stale)
	rejected := identityPost(t, 5, "publish", nil)
	if !strings.Contains(rejected.HTML, "The published application identity cannot be changed.") {
		t.Fatal("a changed identity was not rejected at publication")
	}
	locked := identityState(t)
	if locked.Identity != "/" || locked.Live == nil || locked.Live.ID != "/" {
		t.Fatalf("rejected publication changed the state: %#v", locked)
	}
}

// TestPublishKeepsLockedIdentity: publishing an otherwise-changed draft
// updates the publication but never the identity.
func TestPublishKeepsLockedIdentity(t *testing.T) {
	seed(t, identityFixture())
	published := identityPost(t, 5, "publish", nil)
	if len(published.Notices) != 0 {
		t.Fatalf("unexpected notices: %+v", published.Notices)
	}
	s := identityState(t)
	if s.Identity != "/" || s.Live == nil || s.Live.ID != "/" || s.Live.Name != "Draft name" {
		t.Fatalf("publish did not keep the identity or apply the draft: %#v", s)
	}
	r := manifest(wpgo.Context{}, nil)
	if r.Status != 200 || !strings.Contains(string(r.Body), `"name":"Draft name"`) || !strings.Contains(string(r.Body), `"id":"/"`) {
		t.Fatalf("manifest after publish: %d %s", r.Status, r.Body)
	}
}

// TestIdentityHelpExplainsDomainChange guards the bilingual Identity-step help
// text near the ID field (no new field, no redesign).
func TestIdentityHelpExplainsDomainChange(t *testing.T) {
	identityHost(t)
	for _, tc := range []struct {
		lang string
		want []string
	}{
		{"en", []string{"locks after first publication", "Moving the site to another address or subdirectory", "visitors must install again"}},
		{"tr", []string{"İlk yayından sonra kilitlenir", "başka bir adrese veya alt dizine taşımak", "yeniden yüklemesi gerekir"}},
	} {
		markup := renderAdmin(identityFixture(), 1, nil, false, false, func(en, tr string) string {
			if tc.lang == "tr" {
				return tr
			}
			return en
		})
		for _, want := range tc.want {
			if !strings.Contains(markup, want) {
				t.Fatalf("%s help text is missing %q", tc.lang, want)
			}
		}
		if !strings.Contains(markup, `id="help_app_id"`) || !strings.Contains(markup, `aria-describedby="help_app_id"`) {
			t.Fatalf("%s identity help is not wired to the field", tc.lang)
		}
	}
}

// TestRepublishWithoutChangesIsAnExplicitNoOp: publishing a draft identical to
// the live configuration must not look like a silent failure. It writes nothing
// and returns one bilingual info notice.
func TestRepublishWithoutChangesIsAnExplicitNoOp(t *testing.T) {
	for _, tc := range []struct{ lang, want, banner string }{
		{"en", "Already published; nothing changed.", "Your Web App configuration has been published"},
		{"tr", "Zaten yayımlandı; değişiklik yok.", "Web App yapılandırmanız yayımlandı"},
	} {
		t.Run(tc.lang, func(t *testing.T) {
			draft := config.Config{ID: "/", Name: "Published name", ShortName: "Published", Start: "/", Scope: "/",
				Display: "standalone", Orientation: "any", Theme: "#222222", Background: "#ffffff", Lang: "en", Dir: "auto",
				Icon192: config.Image{Src: "/wp-content/uploads/icon192.png"},
				Icon512: config.Image{Src: "/wp-content/uploads/icon512.png"}}
			raw, err := json.Marshal(config.State{Schema: config.Schema, InlineMedia: true, Draft: draft})
			if err != nil {
				t.Fatal(err)
			}
			h := wpgotest.New(t)
			h.SetOption("home", "https://example.test")
			h.SetOption("WPLANG", tc.lang)
			h.SetOption(settingsKey, json.RawMessage(raw))

			// The first publication really changes state, so it is the baseline
			// for the no-op below.
			first := admin(wpgo.Context{}, wpgo.AdminRequest{User: identityUser(), Method: "POST",
				Form: map[string]string{"pwa_revision": identityRevision(t), "pwa_step": "5", "pwa_action": "publish"}})
			if len(first.Notices) != 0 || !strings.Contains(first.HTML, tc.banner) {
				t.Fatalf("first publish did not happen: notices=%+v", first.Notices)
			}
			published := identityState(t)
			if published.Live == nil {
				t.Fatal("first publish stored no live configuration")
			}

			second := admin(wpgo.Context{}, wpgo.AdminRequest{User: identityUser(), Method: "POST",
				Form: map[string]string{"pwa_revision": identityRevision(t), "pwa_step": "5", "pwa_action": "publish"}})
			if len(second.Notices) != 1 || second.Notices[0].Type != "info" || second.Notices[0].Message != tc.want {
				t.Fatalf("%s notice: %+v", tc.lang, second.Notices)
			}
			if strings.Contains(second.HTML, tc.banner) {
				t.Fatal("an unchanged publish rendered the success banner")
			}
			if after := identityState(t); !reflect.DeepEqual(after, published) {
				t.Fatalf("an unchanged publish modified the stored state: %+v -> %+v", published, after)
			}
		})
	}
}
