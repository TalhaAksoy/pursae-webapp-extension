package studio

// rc.4 compatibility of the stored Studio option (RC.5 §18 A).
//
// rc.5 adds exactly one field to the stored option: `core_rev` on the top level
// of `State`. Everything else — the schema version, the draft/live section
// structures, the field names and the JSON tags — is unchanged, because the
// binding must live in the Studio option and the core rc.2 state must stay
// byte-compatible (internal/config/config_compat_test.go).
//
// The rc.4 shape below is a frozen copy of the top level rc.4 wrote
// (`git show v0.1.0-rc.4:internal/studio/studio.go`). The section payloads are
// carried as raw JSON on purpose: rc.5 did not change any of them, and the point
// of this test is the OPTION ENCODING around them — that rc.4 decodes an
// rc.5-written value, and that an rc.4 rewrite (which ignores unknown fields and
// therefore drops `core_rev`) still decodes in rc.5 with every section intact
// and no binding. That is the rollback rc.5 → rc.4 → rc.5 path.

import (
	"encoding/json"
	"testing"
	"time"
)

type rc4State struct {
	Schema      int             `json:"studio_schema"`
	Draft       json.RawMessage `json:"draft"`
	Live        json.RawMessage `json:"live,omitempty"`
	Updated     string          `json:"updated,omitempty"`
	LiveUpdated string          `json:"live_updated,omitempty"`
}

// rc5Option is a realistic published rc.5 option: every module populated, a
// generated artifact and a recorded binding.
func rc5Option(t *testing.T) State {
	t.Helper()
	st := Defaults()
	st.Draft.Design.Enabled = true
	st.Draft.Design.Benefits = []string{"Read the news"}
	st.Draft.ScreenshotDesigns = []ScreenshotDesign{DefaultScreenshotDesign()}
	st.Draft.Landing = Landing{Enabled: true, Template: "showcase", Path: "/app/", Headline: "Get the app", FAQ: []FAQEntry{{Q: "Q?", A: "A."}}}
	st.Draft.QR = QR{Enabled: true, Level: "M", FG: "#000000", BG: "#ffffff", Size: 512, Margin: 4, Target: "landing"}
	st.Draft.Promotion.Enabled = true
	published := Publish(st, time.Unix(1700000000, 0).UTC())
	published.Live.QR.Generated = Generated{
		URL: "https://example.test/app/", SVG: "<svg></svg>", Size: 512, Level: "M",
		Margin: 4, Home: "https://example.test", Fallback: false,
	}
	published.CoreRev = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	return published
}

// TestRC4DecodesRC5Option is the upgrade claim: rc.4 decodes an rc.5-written
// option without an error and keeps every value it knows.
func TestRC4DecodesRC5Option(t *testing.T) {
	raw, err := Encode(rc5Option(t))
	if err != nil {
		t.Fatal(err)
	}
	var frozen rc4State
	if err := json.Unmarshal([]byte(raw), &frozen); err != nil {
		t.Fatalf("rc.4 cannot decode the rc.5 Studio option: %v", err)
	}
	if frozen.Schema != Schema || frozen.LiveUpdated == "" || len(frozen.Live) == 0 || len(frozen.Draft) == 0 {
		t.Fatalf("rc.4 view lost required fields: %+v", frozen)
	}
	// The sections rc.4 knows are exactly the rc.5 sections.
	var live Sections
	if err := json.Unmarshal(frozen.Live, &live); err != nil {
		t.Fatalf("rc.4 view of the live sections: %v", err)
	}
	want := rc5Option(t)
	if Changed(live, *want.Live) {
		t.Fatal("rc.4 decoded different live sections than rc.5 wrote")
	}
	if !live.Landing.Enabled || !live.QR.Enabled || !live.Promotion.Enabled || !live.Design.Enabled {
		t.Fatalf("rc.4 view lost a module: %+v", live)
	}
}

// TestRC4RewriteStillDecodesInRC5 is the rollback claim: an rc.4 save drops the
// unknown `core_rev` field, and rc.5 accepts that value with no binding and with
// every section intact, so public rendering continues (the binding rule treats a
// missing binding as "published before the binding existed").
func TestRC4RewriteStillDecodesInRC5(t *testing.T) {
	encoded, err := Encode(rc5Option(t))
	if err != nil {
		t.Fatal(err)
	}
	var frozen rc4State
	if err := json.Unmarshal([]byte(encoded), &frozen); err != nil {
		t.Fatal(err)
	}
	frozen.Updated = "2026-01-01T00:00:00Z"
	rewritten, err := json.Marshal(frozen)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(rewritten); len(got) == 0 || json.Valid(rewritten) == false {
		t.Fatalf("rc.4 rewrite is not valid JSON: %s", got)
	}
	if hasCoreRev(t, rewritten) {
		t.Fatal("the rc.4 rewrite kept core_rev; the compatibility claim is wrong")
	}
	back, err := Decode(string(rewritten))
	if err != nil {
		t.Fatalf("rc.5 cannot decode the rc.4-rewritten option: %v", err)
	}
	if back.CoreRev != "" {
		t.Fatalf("rc.5 found a binding in the rc.4 rewrite: %q", back.CoreRev)
	}
	if back.Live == nil || Changed(*back.Live, *rc5Option(t).Live) {
		t.Fatal("rc.5 decoded different live sections after the rc.4 rewrite")
	}
	if _, err := Encode(back); err != nil {
		t.Fatalf("rc.5 cannot re-encode the rc.4-rewritten option: %v", err)
	}
}

func hasCoreRev(t *testing.T, raw []byte) bool {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	_, present := fields["core_rev"]
	return present
}
