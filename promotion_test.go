package main

// Phase 6 public-side tests: the promotion only reaches the island from the
// published copy, its copy stays plain JSON text, and the inline placeholder is
// the only server-rendered promotion surface.

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
	"wpgo/sdk/go/wpgo/wpgotest"
)

func livePromotion(t *testing.T) studio.State {
	t.Helper()
	st := studio.Defaults()
	st.Draft = studio.DefaultSections()
	st.Draft.Promotion.Enabled = true
	st.Draft.Promotion.Message = "Install <this> site & keep it handy."
	st.Draft.Promotion.Placement = "bottom"
	return studio.Publish(st, timeForTest())
}

func TestPromotionIslandOnlyFromPublishedCopy(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	// A draft-only promotion must not create an island at all.
	draft := studio.Defaults()
	draft.Draft.Promotion.Enabled = true
	draft.Draft.Promotion.Message = "DRAFT ONLY"
	seedStudio(t, h, draft)
	if got := head(wpgo.Context{}, "", nil); strings.Contains(got, "pwa-studio-data") {
		t.Fatalf("draft-only promotion emitted public data: %q", got)
	}

	// When another public module forces the island, the promotion section must
	// still report the published (off) value, never the draft.
	draft.Draft.Design.Enabled = false
	draft.Live = &studio.Sections{Design: studio.DefaultDesign()}
	draft.Live.Design.Enabled = true
	seedStudio(t, h, draft)
	payload := studioHeadPayload(t, head(wpgo.Context{}, "", nil))
	promo, ok := payload["promotion"].(map[string]any)
	if !ok {
		t.Fatal("island has no promotion section")
	}
	if promo["enabled"] != false || strings.Contains(strings.Join([]string{promo["message"].(string)}, ""), "DRAFT") {
		t.Fatalf("draft promotion leaked into the island: %#v", promo)
	}

	// A published promotion is present, with the site base for path matching and
	// the honest default strings.
	seedStudio(t, h, livePromotion(t))
	payload = studioHeadPayload(t, head(wpgo.Context{}, "", nil))
	promo, ok = payload["promotion"].(map[string]any)
	if !ok || promo["enabled"] != true {
		t.Fatalf("published promotion missing: %#v", payload)
	}
	if payload["base"] != "" {
		t.Fatalf("root install base = %#v", payload["base"])
	}
	stringsPayload, ok := payload["strings"].(map[string]any)
	if !ok {
		t.Fatal("island has no strings")
	}
	for _, key := range []string{"promotion_message", "later", "never", "details", "dismiss_choices"} {
		if value, _ := stringsPayload[key].(string); value == "" {
			t.Fatalf("island is missing the promotion string %q", key)
		}
	}
}

func TestPromotionCopyIsJSONEscapedInTheIsland(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))
	st := livePromotion(t)
	st.Draft.Promotion.Message = `</script><script>alert("x")</script>`
	seedStudio(t, h, studio.Publish(st, timeForTest()))

	markup := head(wpgo.Context{}, "", nil)
	if strings.Count(markup, "</script>") != 1 {
		t.Fatalf("the copy closed the data element: %q", markup)
	}
	if !strings.Contains(markup, `\u003c/script\u003e`) {
		t.Fatalf("the copy was not JSON-escaped: %q", markup)
	}
	payload := studioHeadPayload(t, markup)
	promo := payload["promotion"].(map[string]any)
	if !strings.Contains(promo["message"].(string), "<script>") {
		t.Fatalf("the copy is not plain text after decoding: %#v", promo["message"])
	}
}

func TestInlinePromotionPlaceholder(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	raw, _ := json.Marshal(publishedCore(t))
	h.SetOption(settingsKey, json.RawMessage(raw))

	// Disabled ⇒ no placeholder, whatever the draft says.
	if got := promotionShortcode(wpgo.Context{}, nil, ""); got != "" {
		t.Fatalf("disabled promotion emitted %q", got)
	}
	// Enabled with a non-inline placement ⇒ still nothing.
	st := livePromotion(t)
	seedStudio(t, h, st)
	if got := promotionShortcode(wpgo.Context{}, nil, ""); got != "" {
		t.Fatalf("bottom placement emitted an inline slot: %q", got)
	}
	// Inline ⇒ a reserved slot with an accessible name, and no visitor data.
	pub := st
	pub.Live.Promotion.Placement = "inline"
	seedStudio(t, h, pub)
	got := promotionShortcode(wpgo.Context{}, nil, "")
	for _, want := range []string{`class="pwa-promo-inline-slot"`, `data-pwa-promo-inline`, `min-height:9rem`, `role="region"`, `aria-label="Install this site as an app"`} {
		if !strings.Contains(got, want) {
			t.Fatalf("inline slot is missing %q: %q", want, got)
		}
	}
	if strings.Contains(got, "<script") || strings.Contains(got, "onclick") {
		t.Fatalf("inline slot introduced script: %q", got)
	}
	// The builder widget and editor block share the same renderer.
	if block := promotionBlock(wpgo.Context{}, nil, ""); block != got {
		t.Fatalf("block and shortcode differ: %q vs %q", block, got)
	}
}

func TestPromotionOffKeepsPublicBytesIdentical(t *testing.T) {
	h := wpgotest.New(t)
	h.SetOption("home", "https://example.test")
	h.SetOption("WPLANG", "en_US")
	s := goldenState()
	raw, _ := json.Marshal(s)
	h.SetOption(settingsKey, json.RawMessage(raw))

	off := head(wpgo.Context{}, "", nil)
	// A staged draft (the state after an admin save, before publishing) must not
	// change one byte of the public head or shortcode output.
	draft := studio.Defaults()
	draft.Draft.Promotion.Enabled = true
	draft.Draft.Promotion.Message = "draft"
	seedStudio(t, h, draft)
	if got := head(wpgo.Context{}, "", nil); got != off {
		t.Fatalf("draft promotion changed the public head:\n got: %q\nwant: %q", got, off)
	}
	if got := promotionShortcode(wpgo.Context{}, nil, ""); got != "" {
		t.Fatalf("draft promotion emitted a placeholder: %q", got)
	}
}

// timeForTest keeps the publish timestamps deterministic without depending on
// the wall clock in assertions.
func timeForTest() time.Time { return time.Date(2026, 12, 3, 13, 0, 0, 0, time.UTC) }
