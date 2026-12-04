package config

// rc.2 compatibility of the stored core state.
//
// The Studio work kept `State`/`Config`/`Image`/`Shortcut` field-for-field and
// tag-for-tag identical to rc.2 (`git show v0.1.0-rc.2:internal/config/config.go`).
// The structs below are a FROZEN copy of exactly that rc.2 definition; they must
// never be "updated to match" the current types. If a future change adds,
// removes, renames or re-tags a field, TestRC2CanReadCurrentState fails and the
// change has to be treated as a state migration instead of a silent edit.
//
// This is a Go type copy, not the British "frozen" spelling of the field order:
// the JSON encoder writes fields in declaration order, so the byte comparison
// in the test also pins the order rc.2 itself would produce.

import (
	"encoding/json"
	"testing"
)

type rc2Shortcut struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Target      string `json:"url"`
}

type rc2Image struct {
	Src    string `json:"src"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Label  string `json:"label,omitempty"`
}

type rc2Config struct {
	ID                      string `json:"id"`
	Name                    string `json:"name"`
	ShortName               string `json:"short_name"`
	Description             string `json:"description,omitempty"`
	Start                   string `json:"start_url"`
	Scope                   string `json:"scope"`
	Display                 string `json:"display"`
	Orientation             string `json:"orientation"`
	Theme                   string `json:"theme_color"`
	Background              string `json:"background_color"`
	Lang                    string `json:"lang"`
	Dir                     string `json:"dir"`
	InstallLabel            string `json:"install_label,omitempty"`
	Icon192, Icon512, Apple rc2Image
	Mobile                  []rc2Image    `json:"mobile,omitempty"`
	Desktop                 []rc2Image    `json:"desktop,omitempty"`
	Categories              string        `json:"categories_input,omitempty"`
	Shortcuts               []rc2Shortcut `json:"shortcuts,omitempty"`
}

type rc2State struct {
	Schema      int        `json:"schema"`
	InlineMedia bool       `json:"inline_media,omitempty"`
	Draft       rc2Config  `json:"draft"`
	Live        *rc2Config `json:"live,omitempty"`
	Identity    string     `json:"identity,omitempty"`
	Updated     string     `json:"updated,omitempty"`
}

// sampleState exercises every field the current code can write, including the
// optional ones, so a shape change cannot hide behind `omitempty`.
func sampleState() State {
	live := Config{
		ID: "/", Name: "Example & <App>", ShortName: "Example", Description: "An \"example\" app.",
		Start: "/", Scope: "/", Display: "standalone", Orientation: "any",
		Theme: "#181818", Background: "#ffffff", Lang: "en", Dir: "auto",
		InstallLabel: "Get the app",
		Icon192:      Image{Src: "/wp-content/uploads/icon-192.png", Width: 192, Height: 192},
		Icon512:      Image{Src: "/wp-content/uploads/icon-512.png?v=1a2b3c", Width: 512, Height: 512},
		Apple:        Image{Src: "/wp-content/uploads/apple-180.png", Width: 180, Height: 180},
		Mobile:       []Image{{Src: "/wp-content/uploads/m1.png", Width: 720, Height: 1280, Label: "Home"}},
		Desktop:      []Image{{Src: "/wp-content/uploads/d1.jpg", Width: 1280, Height: 720}},
		Categories:   "news, weather",
		Shortcuts:    []Shortcut{{Name: "Latest", Target: "/latest/", Description: "Newest posts"}},
	}
	draft := live
	draft.Name = "Draft name only"
	return State{Schema: Schema, InlineMedia: true, Draft: draft, Live: &live, Identity: "/", Updated: "2026-01-02T03:04:05Z"}
}

func TestRC2StateShapeIsUnchanged(t *testing.T) {
	state := sampleState()
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}

	// What an rc.2 host would decode from an rc.3-written option.
	var frozen rc2State
	if err := json.Unmarshal(raw, &frozen); err != nil {
		t.Fatalf("rc.2 State cannot decode the current state: %v", err)
	}
	if frozen.Schema != Schema || frozen.Live == nil {
		t.Fatalf("rc.2 view lost schema/live: %+v", frozen)
	}
	if frozen.Identity != state.Identity || frozen.Updated != state.Updated || frozen.InlineMedia != state.InlineMedia {
		t.Fatalf("rc.2 view lost state fields: %+v", frozen)
	}
	draftWant, err := json.Marshal(state.Draft)
	if err != nil {
		t.Fatal(err)
	}
	draftGot, err := json.Marshal(frozen.Draft)
	if err != nil {
		t.Fatal(err)
	}
	if string(draftGot) != string(draftWant) {
		t.Fatalf("rc.2 draft view differs:\n got: %s\nwant: %s", draftGot, draftWant)
	}
	liveWant, err := json.Marshal(*state.Live)
	if err != nil {
		t.Fatal(err)
	}
	liveGot, err := json.Marshal(*frozen.Live)
	if err != nil {
		t.Fatal(err)
	}
	if string(liveGot) != string(liveWant) {
		t.Fatalf("rc.2 live view differs:\n got: %s\nwant: %s", liveGot, liveWant)
	}

	// Equal round trip: rc.2's own copy re-encodes to the exact bytes rc.3 wrote.
	again, err := json.Marshal(frozen)
	if err != nil {
		t.Fatal(err)
	}
	if string(again) != string(raw) {
		t.Fatalf("rc.2 round trip changed the bytes:\n rc.3: %s\n rc.2: %s", raw, again)
	}

	// And the current reader accepts the rc.2 round trip unchanged.
	decoded, err := Decode(string(again))
	if err != nil {
		t.Fatalf("current Decode rejects the rc.2 round trip: %v", err)
	}
	decodedBytes, err := json.Marshal(decoded)
	if err != nil {
		t.Fatal(err)
	}
	if string(decodedBytes) != string(raw) {
		t.Fatalf("current Decode changed the state:\n got: %s\nwant: %s", decodedBytes, raw)
	}
	t.Logf("rc.2-compatible state bytes: %d; sha of the field shape is pinned by this round trip", len(again))
}

func TestRC2StateFieldOrderIsPinned(t *testing.T) {
	// The byte comparison above only sees fields that are set. Marshalling the
	// zero values pins the complete field/tag/order list (all non-omitempty
	// fields are printed even when empty).
	want, err := json.Marshal(rc2State{})
	if err != nil {
		t.Fatal(err)
	}
	got, err := json.Marshal(State{})
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatalf("State JSON shape changed; rc.2 would not read an rc.3 state:\n rc.3: %s\n rc.2: %s", got, want)
	}
}
