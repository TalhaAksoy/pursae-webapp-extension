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

// ---------------------------------------------------------------- RC.5 S5 ---
//
// The "Another page on my site" QR destination adds two things to the stored
// option: the target value "page" and the field `qr.page_path`. Both are inside
// the `qr` section, so the top-level rc.4 view above is unchanged; this test
// freezes the rc.4 QR section and its target enum and pins what a rollback does.
//
// Frozen from `git show v0.1.0-rc.4:internal/studio/studio.go` and
// `validate.go`: the rc.4 QR struct has no page_path field and its QRTargets list
// is exactly {"landing","home"}.
type rc4QR struct {
	Enabled   bool      `json:"enabled"`
	Level     string    `json:"level"`
	FG        string    `json:"fg"`
	BG        string    `json:"bg"`
	Size      int       `json:"size"`
	Margin    int       `json:"margin"`
	Logo      bool      `json:"logo"`
	Target    string    `json:"target"`
	Generated Generated `json:"generated"`
}

var rc4QRTargets = []string{"landing", "home"}

func rc4TargetAllowed(target string) bool {
	for _, value := range rc4QRTargets {
		if value == target {
			return true
		}
	}
	return false
}

// rc4TargesURL is the rc.4 resolver (qr.go qrTargetURL before S5): every target
// except "landing" resolves to the website home.
func rc4TargetURL(target, home, landing string) string {
	if target == "landing" && landing != "" {
		return landing
	}
	return home
}

func TestRC4RollbackWithAPageTargetNeverRendersABrokenQR(t *testing.T) {
	st := rc5Option(t)
	st.Draft.QR = QR{Enabled: true, Level: "M", FG: "#000000", BG: "#ffffff", Size: 512, Margin: 4, Target: "page", PagePath: "/contact/"}
	encoded, err := Encode(st)
	if err != nil {
		t.Fatal(err)
	}

	// 1. rc.4 decodes the option and keeps the section it knows.
	var frozen rc4State
	if err := json.Unmarshal([]byte(encoded), &frozen); err != nil {
		t.Fatalf("rc.4 cannot decode an rc.5 option with a page target: %v", err)
	}
	var draft Sections
	if err := json.Unmarshal(frozen.Draft, &draft); err != nil {
		t.Fatalf("rc.4 view of the draft sections: %v", err)
	}
	if draft.QR.Target != "page" {
		t.Fatalf("rc.4 lost the stored target: %q", draft.QR.Target)
	}
	if draft.QR.PagePath != "/contact/" {
		t.Fatalf("the rc.5 decoder lost the page path: %q", draft.QR.PagePath)
	}

	// 2. rc.4's own view of the section ignores page_path (it has no such field),
	// and its enum does not contain "page", so its admin reports the field instead
	// of silently republishing something else.
	var rc4View rc4QR
	rawQR, err := json.Marshal(draft.QR)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(rawQR, &rc4View); err != nil {
		t.Fatal(err)
	}
	if rc4TargetAllowed(rc4View.Target) {
		t.Fatal("the frozen rc.4 enum accepts the rc.5 page target; the rollback claim is wrong")
	}
	// The frozen rc.4 resolver can therefore never return the page path: whatever
	// an rc.4 republish writes is the address its own radio card shows as
	// selected ("My website"), so an rc.4 admin never claims one address and
	// encodes another.
	home := "https://example.test/"
	if got := rc4TargetURL(rc4View.Target, home, ""); got != home {
		t.Fatalf("the frozen rc.4 resolver produced %q for a page target", got)
	}

	// 3. An rc.4 save rewrites the section and drops page_path. rc.5 accepts the
	// value (no schema error) but Validate reports the field, so the next publish
	// asks for a page again instead of encoding an unverified destination.
	rewritten, err := json.Marshal(rc4View)
	if err != nil {
		t.Fatal(err)
	}
	var afterRollback QR
	if err := json.Unmarshal(rewritten, &afterRollback); err != nil {
		t.Fatal(err)
	}
	if afterRollback.PagePath != "" {
		t.Fatalf("the rc.4 rewrite kept the unknown path: %q", afterRollback.PagePath)
	}
	if afterRollback.Target != "page" {
		t.Fatalf("the rc.4 rewrite changed the stored target: %q", afterRollback.Target)
	}
	errs := ValidateQR(afterRollback, "https://example.test")
	if len(errs) == 0 || errs[0].Field != "qr.page_path" {
		t.Fatalf("a page target without a path did not report the field: %+v", errs)
	}
	if ValidQRPagePath(afterRollback.PagePath) {
		t.Fatal("an empty path is reported as a valid page destination")
	}
}
