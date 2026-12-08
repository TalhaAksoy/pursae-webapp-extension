// Package studio holds the Web App Studio option: its schema, safe defaults,
// tolerant decoding, validation/normalization and publish semantics.
//
// The Studio data lives in its own option (plugin_pursae_web_app_studio) and is
// deliberately independent of internal/config: RC.2 re-marshals its own
// config.State on every save and would silently drop unknown sections, while a
// separate key survives a rollback untouched (docs/studio/ARCHITECTURE.md §3/R4).
package studio

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// Schema is the Studio option schema version. It is independent of
// config.Schema and must never be bumped for a core compatibility reason.
const Schema = 1

// OptionKey is the plugin option that stores the Studio state.
const OptionKey = "plugin_pursae_web_app_studio"

// MaxBytes is the whole-option budget. It leaves room for the RC.2 state inside
// the plugin's 96,000 B read cap and stays far below the host's 1 MiB option
// cap (ARCHITECTURE §4).
const MaxBytes = 64 * 1024

// Per-record budgets from ARCHITECTURE §4.
const (
	MaxScreenshotDesigns = 8
	MaxDesignBytes       = 8 * 1024
	MaxDesignTexts       = 2
	MaxDesignTextRunes   = 140
	MaxQRSVGBytes        = 8 * 1024
	MaxBenefits          = 4
	MaxBenefitRunes      = 80
	MaxButtonLabelRunes  = 40
	MaxFAQ               = 8
	MaxLandingFullRunes  = 2000
	MaxLandingPathRunes  = 320
	MaxQRPagePathRunes   = 320
	MaxSupportURLRunes   = 512
	MaxPaths             = 16
	MaxPathRunes         = 128
	// MaxPromoMessageRunes bounds the administrator's own promotion line. The
	// copy is plain text (the renderer only ever uses textContent) and an empty
	// value means "use the shipped honest default".
	MaxPromoMessageRunes = 140
)

// Screenshot designer bounds. They are enforced in Go (ValidateScreenshotDesigns)
// and mirrored by assets/js/screenshot-layout.js so the preview can never show a
// value the server would reject. Output side length, ratio and format limits are
// the Chromium richer-install rules (320-3840 px per side, at most 2.3:1, PNG or
// JPEG).
const (
	MinScreenshotSide   = 320
	MaxScreenshotSide   = 3840
	MaxScreenshotRatio  = 2.3
	MaxDesignRadius     = 64
	MaxDesignShadow     = 3
	MinDesignScale      = 10
	MaxDesignScale      = 400
	MaxDesignOffset     = 4096
	MinDesignFontSize   = 12
	MaxDesignFontSize   = 240
	MaxDesignPadding    = 240
	LocalScreenshotFile = "local"
)

// State is the stored option. Draft is what the administrator edits; Live is
// what public rendering reads and is only written by a publish action. Live is
// nil until the first publish, which is distinct from "published with every
// module disabled".
type State struct {
	Schema int       `json:"studio_schema"`
	Draft  Sections  `json:"draft"`
	Live   *Sections `json:"live,omitempty"`
	// CoreRev binds Live to the core publication it was published with: a digest
	// of the canonical (normalized) encoding of the core `Live` value, written by
	// the publish path in package main. The core state itself is unchanged, so
	// rc.2/rc.4 keep decoding it byte-for-byte (internal/config/config_compat_test.go).
	//
	// A publish is two UpdateOption calls and the SDK has no multi-option
	// transaction, so this binding is how a public surface tells a complete
	// publication from a half-written one. Public rendering requires Live to
	// match the stored core publication. An EMPTY binding is accepted while a
	// valid core publication exists: that is the rc.4 upgrade case (rc.4 wrote no
	// binding and ignores this field when it rewrites the option on a rollback).
	CoreRev     string `json:"core_rev,omitempty"`
	Updated     string `json:"updated,omitempty"`
	LiveUpdated string `json:"live_updated,omitempty"`
}

// Sections is the per-module Studio configuration. Every module is off by
// default and an off module emits no public output at all.
type Sections struct {
	Design            Design             `json:"design"`
	ScreenshotDesigns []ScreenshotDesign `json:"screenshot_designs"`
	Landing           Landing            `json:"landing"`
	QR                QR                 `json:"qr"`
	Promotion         Promotion          `json:"promotion"`
}

type Colors struct {
	Background string `json:"background"`
	Text       string `json:"text"`
	Accent     string `json:"accent"`
	Button     string `json:"button"`
	ButtonText string `json:"button_text"`
}

type Design struct {
	Enabled         bool     `json:"enabled"`
	Template        string   `json:"template"`
	Theme           string   `json:"theme"`
	Colors          Colors   `json:"colors"`
	Radius          int      `json:"radius"`
	Align           string   `json:"align"`
	ShowScreenshots bool     `json:"show_screenshots"`
	ShowDescription bool     `json:"show_description"`
	ShowOrigin      bool     `json:"show_origin"`
	ShowClose       bool     `json:"show_close"`
	Benefits        []string `json:"benefits"`
	ButtonLabel     string   `json:"button_label"`
	MobileTemplate  string   `json:"mobile_template"`
	DesktopTemplate string   `json:"desktop_template"`
}

type TextBlock struct {
	Text string `json:"text"`
}

// ScreenshotDesign is one versioned screenshot-designer document. Output is the
// exported image size, Source the (validated) media URL of the screenshot or the
// "local" marker: a local file that was never uploaded and whose bytes are
// deliberately not stored anywhere.
//
// The Phase 3 fields are optional so a document stored by the Phase 1 schema
// still validates; Normalize fills their shipped defaults and clamps every
// visual number before a save. Text holds up to two blocks: headline first,
// supporting text second (MaxDesignTexts).
type ScreenshotDesign struct {
	ID         string      `json:"id"`
	Version    int         `json:"version"`
	Template   string      `json:"template"`
	Output     Size        `json:"output"`
	Format     string      `json:"format"`
	Quality    float64     `json:"quality"`
	Background string      `json:"background"`
	Gradient   string      `json:"gradient,omitempty"`
	Radius     int         `json:"radius,omitempty"`
	Shadow     int         `json:"shadow,omitempty"`
	Frame      bool        `json:"frame,omitempty"`
	Fit        string      `json:"fit,omitempty"`
	Scale      int         `json:"scale,omitempty"`
	OffsetX    int         `json:"x,omitempty"`
	OffsetY    int         `json:"y,omitempty"`
	FontSize   int         `json:"font_size,omitempty"`
	Weight     int         `json:"weight,omitempty"`
	Align      string      `json:"align,omitempty"`
	TextColor  string      `json:"text_color,omitempty"`
	TextPos    string      `json:"text_pos,omitempty"`
	Padding    int         `json:"padding,omitempty"`
	Text       []TextBlock `json:"text"`
	Source     string      `json:"source"`
}

type Size struct {
	W int `json:"w"`
	H int `json:"h"`
}

type FAQEntry struct {
	Q string `json:"q"`
	A string `json:"a"`
}

type Landing struct {
	Enabled  bool   `json:"enabled"`
	Template string `json:"template"`
	Path     string `json:"path"`
	Headline string `json:"headline"`
	Intro    string `json:"intro"`
	// FullDescription is the landing-only long text. Empty means "use the
	// published manifest description", so there is one source for the app text.
	FullDescription string `json:"full_description,omitempty"`
	// Benefits is the landing override list. Empty means "use the Install
	// experience benefits", the single source the spec asks for.
	Benefits    []string   `json:"benefits,omitempty"`
	FAQ         []FAQEntry `json:"faq"`
	SupportURL  string     `json:"support_url"`
	ShowQR      bool       `json:"show_qr"`
	OwnedPageID int        `json:"owned_page_id"`
}

// Generated is the QR artifact produced by the Go generator at publish time. It
// is never authored by the admin browser: URL and SVG are written only by the
// publish path (package main), and the public renderer refuses any value that
// does not match the generator's own SVG grammar and matrix (ARCHITECTURE §4,
// §10.6). Home is the site home the code was generated for, so the dashboard can
// warn when the site address changed since.
type Generated struct {
	URL  string `json:"url"`
	SVG  string `json:"svg"`
	Size int    `json:"size"`
	// Level is the error correction actually used (H when Logo is on).
	Level string `json:"level"`
	// Margin is the quiet zone in modules the SVG was generated with.
	Margin int `json:"margin"`
	// Home is the site home (origin + base path) the code was generated for.
	Home string `json:"home"`
	Logo bool   `json:"logo"`
	// Fallback is true when target=landing was requested but the landing page
	// was disabled or not publishable, so the home URL was encoded instead.
	Fallback bool `json:"fallback_home,omitempty"`
}

// GeneratedEqual reports whether two generated artifacts are the same value.
// The publish path uses it to detect a QR code that no longer matches the
// current site address or landing destination, so the artifact is regenerated by
// the next publish instead of being reused from the stored live copy.
func GeneratedEqual(a, b Generated) bool { return a == b }

type QR struct {
	Enabled bool   `json:"enabled"`
	Level   string `json:"level"`
	FG      string `json:"fg"`
	BG      string `json:"bg"`
	Size    int    `json:"size"`
	Margin  int    `json:"margin"`
	Logo    bool   `json:"logo"`
	Target  string `json:"target"`
	// PagePath is the same-site path of the "page" target (RC.5 S5). It is only
	// encoded when it passes the same path rule as the landing page, so the
	// server never writes a code for an address it cannot vouch for.
	PagePath  string    `json:"page_path,omitempty"`
	Generated Generated `json:"generated"`
}

type Promotion struct {
	Enabled bool `json:"enabled"`
	// Message is the optional administrator copy for the banner/card. Empty
	// means the localized default from studioStrings.PromotionMessage.
	Message        string   `json:"message"`
	Placement      string   `json:"placement"`
	OpensTemplate  string   `json:"opens_template"`
	DelayS         int      `json:"delay_s"`
	MinPageviews   int      `json:"min_pageviews"`
	MinVisits      int      `json:"min_visits"`
	Devices        string   `json:"devices"`
	OnlyNative     bool     `json:"only_native"`
	IncludePaths   []string `json:"include_paths"`
	ExcludePaths   []string `json:"exclude_paths"`
	CooldownDays   int      `json:"cooldown_days"`
	MaxImpressions int      `json:"max_impressions"`
	// DismissAction is what the compact row's × button does (Phase 7):
	// "page" hides it for this page view, "session" for this browser session and
	// "cooldown" starts the configured cooldown. The small "Don't show again"
	// link is the only persistent choice and is always available.
	DismissAction string `json:"dismiss_action"`
}

// Explicit allowlists. Nothing outside these lists is accepted.
var (
	DesignTemplates     = []string{"minimal", "appstore", "sheet", "dialog", "banner"}
	DesignThemes        = []string{"auto", "light", "dark"}
	DesignAligns        = []string{"start", "center", "end"}
	ScreenshotTemplates = []string{"pure", "device", "feature", "split", "fullbleed"}
	ScreenshotFormats   = []string{"png", "jpeg"}
	ScreenshotFits      = []string{"fit", "fill"}
	ScreenshotAligns    = []string{"start", "center", "end"}
	ScreenshotTextPos   = []string{"top", "bottom"}
	ScreenshotWeights   = []int{400, 600, 700}
	LandingTemplates    = []string{"minimal", "showcase", "editorial"}
	QRLevels            = []string{"L", "M", "Q", "H"}
	QRPlacements        = []string{"top", "bottom", "floating", "inline", "sheet"}
	// QRTargets are the destinations a QR code may encode. "page" (RC.5 S5) is a
	// validated same-site path the administrator picked from their own pages; the
	// browser verifies that it answers before a publish is allowed.
	QRTargets        = []string{"landing", "home", "page"}
	PromotionDevices = []string{"all", "mobile", "desktop"}
	// PromotionDismissActions are the × dismissal behaviours (Phase 7).
	PromotionDismissActions = []string{"page", "session", "cooldown"}
	// PromotionPlacements are the five respectful surfaces of spec module 5:
	// minimal top banner, bottom banner, compact floating button, inline card
	// (only into a [pursae_web_app_banner] placeholder) and mobile bottom sheet.
	PromotionPlacements = []string{"top", "bottom", "floating", "inline", "sheet"}
)

// QRSizes are the PNG export presets. The stored value is the default raster
// size in the admin export; the SVG itself is scalable and its intrinsic size
// does not depend on this list.
var QRSizes = []int{256, 512, 1024, 2048}

// QRMinSize/QRMaxSize bound the export preset (mirrored by
// assets/js/admin-qr.js so a hand-built request cannot offer a value the server
// would refuse).
const (
	QRMinSize = 256
	QRMaxSize = 2048
)

// QRPresets are the shipped colour pairs. Each one passes the >=4.5:1 contrast
// rule and keeps the foreground darker than the background; the admin offers
// them plus a custom colour with live contrast feedback.
var QRPresets = []struct {
	ID, Label, FG, BG string
}{
	{"black", "Black on white", "#000000", "#ffffff"},
	{"navy", "Dark blue on white", "#123a6b", "#ffffff"},
	{"forest", "Dark green on white", "#14532d", "#ffffff"},
	{"warm", "Dark green on light yellow", "#14532d", "#fdf6d8"},
	{"plum", "Deep plum on white", "#4a1259", "#ffffff"},
}

// AutoTemplate is the extra design.template value that means "pick by viewport":
// MobileTemplate below AutoBreakpoint, DesktopTemplate from it on. It is not a
// template of its own and never appears in DesignTemplates, so a promotion or
// preference field can never select it.
const AutoTemplate = "auto"

// AutoBreakpoint is the CSS width (px) that separates "narrow" from "wide" for
// AutoTemplate. The renderer uses the same number in assets/js/renderer.js.
const AutoBreakpoint = 768

// DesignTemplateChoices is the full picker for design.template.
var DesignTemplateChoices = append(append([]string{}, DesignTemplates...), AutoTemplate)

// ModalTemplates use role=dialog, aria-modal and a focus trap. The bottom sheet
// and the compact banner are non-modal regions (ARCHITECTURE §7.1): they must
// keep the page usable, so they never take focus away on their own.
var ModalTemplates = []string{"minimal", "appstore", "dialog"}

// IsModal reports whether template is rendered as a modal dialog.
func IsModal(template string) bool { return Allowed(template, ModalTemplates) }

// ResolveTemplate returns the template that is actually rendered at width.
// Narrow means "below AutoBreakpoint", matching matchMedia(
// "(max-width: 767px)") in the renderer and the admin preview.
func ResolveTemplate(d Design, width int) string {
	template := d.Template
	if template != AutoTemplate {
		if !Allowed(template, DesignTemplates) {
			return "minimal"
		}
		return template
	}
	mobile := d.MobileTemplate
	if !Allowed(mobile, DesignTemplates) {
		mobile = "sheet"
	}
	desktop := d.DesktopTemplate
	if !Allowed(desktop, DesignTemplates) {
		desktop = "dialog"
	}
	if width > 0 && width < AutoBreakpoint {
		return mobile
	}
	return desktop
}

// Allowed reports whether v is in one of the explicit allowlists above.
func Allowed(v string, list []string) bool {
	for _, x := range list {
		if v == x {
			return true
		}
	}
	return false
}

// DefaultColors are the shipped palette. Both text pairs pass the WCAG AA
// contrast requirement enforced by Validate (see contrast.go).
var DefaultColors = Colors{Background: "#ffffff", Text: "#181818", Accent: "#184dab", Button: "#184dab", ButtonText: "#ffffff"}

// DefaultDesign is the shipped install-interface design. It is also what the
// admin "reset to template defaults" action restores.
func DefaultDesign() Design {
	return Design{
		Template: "minimal", Theme: "auto", Colors: DefaultColors, Radius: 12, Align: "start",
		ShowScreenshots: true, ShowDescription: true, ShowOrigin: true, ShowClose: true,
		Benefits: []string{}, ButtonLabel: "", MobileTemplate: "sheet", DesktopTemplate: "dialog",
	}
}

// DefaultScreenshotDesign is the shipped starting document for a new design.
// Every value is inside the validated bounds; the output uses the first mobile
// preset and can be changed to any preset or a custom size.
func DefaultScreenshotDesign() ScreenshotDesign {
	return ScreenshotDesign{
		Version: 1, Template: "pure", Output: Size{W: 720, H: 1280},
		Format: "png", Quality: 0.92, Background: "#184dab",
		Radius: 24, Shadow: 2, Frame: true, Fit: "fill", Scale: 100,
		FontSize: 64, Weight: 700, Align: "center", TextColor: "#ffffff",
		TextPos: "bottom", Padding: 64,
		Text: []TextBlock{}, Source: "",
	}
}

// DefaultSections is the safe "everything off" state. Enabled modules are never
// implied; every default keeps the public output byte-identical to RC.2.
func DefaultSections() Sections {
	return Sections{
		Design:            DefaultDesign(),
		ScreenshotDesigns: []ScreenshotDesign{},
		Landing:           Landing{Template: "minimal", Path: "/", FAQ: []FAQEntry{}},
		QR:                QR{Level: "M", FG: "#000000", BG: "#ffffff", Size: 256, Margin: 4, Target: "home"},
		Promotion: Promotion{
			Placement: "bottom", OpensTemplate: "minimal", Devices: "all",
			// Opt-in and respectful defaults: five seconds after the page view,
			// at least one page view and one visit, native-install browsers only,
			// three impressions and a one-week cooldown after a dismissal.
			DelayS: 5, MinPageviews: 1, MinVisits: 1, OnlyNative: true,
			IncludePaths: []string{}, ExcludePaths: []string{}, CooldownDays: 7, MaxImpressions: 3,
			DismissAction: "cooldown",
		},
	}
}

// Defaults is the missing-option state: defaults for the draft and no published
// studio data, so a site that never opened Studio publishes exactly as RC.2.
func Defaults() State {
	return State{Schema: Schema, Draft: DefaultSections()}
}

// Errors Decode returns for data it refuses to read. Callers fall back to
// Defaults for public rendering and show an admin error, but never overwrite the
// stored raw value because of one of these.
var (
	ErrTooLarge = errors.New("studio configuration exceeds size limit")
	ErrSchema   = errors.New("unsupported studio schema")
	ErrJSON     = errors.New("studio configuration is not valid JSON")
)

// Decode reads the stored option. An empty value (missing option) is not an
// error: it returns Defaults. Any other unreadable value returns Defaults plus
// an error so the caller can surface it without losing the stored bytes.
func Decode(raw string) (State, error) {
	if strings.TrimSpace(raw) == "" {
		return Defaults(), nil
	}
	if len(raw) > MaxBytes {
		return Defaults(), ErrTooLarge
	}
	var s State
	if err := json.Unmarshal([]byte(raw), &s); err != nil {
		return Defaults(), ErrJSON
	}
	if s.Schema != Schema {
		return Defaults(), ErrSchema
	}
	return s, nil
}

// Encode marshals the state and enforces the whole-option budget. A value that
// cannot be stored is never partially written.
func Encode(s State) (string, error) {
	if s.Schema == 0 {
		s.Schema = Schema
	}
	if s.Schema != Schema {
		return "", ErrSchema
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return "", err
	}
	if len(raw) > MaxBytes {
		return "", ErrTooLarge
	}
	return string(raw), nil
}

// PublicEnabled reports whether at least one Studio module renders on the public
// site. Only the design dialog and the promotion banner have public output in
// phase 1+; the landing module renders through its own shortcode/block.
func (s Sections) PublicEnabled() bool {
	return s.Design.Enabled || s.Promotion.Enabled
}

// Publish returns a copy of s with the draft copied to live. The copy is deep
// so later draft edits can never mutate the published state in memory.
//
// The core binding is cleared: only the caller that knows the core
// configuration being published may set it (State.CoreRev), and an empty
// binding is the safe value (it never suppresses rendering).
func Publish(s State, now time.Time) State {
	next := s
	next.Schema = Schema
	next.Draft = deepCopy(s.Draft)
	live := deepCopy(s.Draft)
	next.Live = &live
	next.CoreRev = ""
	if now.IsZero() {
		now = time.Now()
	}
	next.LiveUpdated = now.UTC().Format(time.RFC3339)
	return next
}

// Changed reports whether a and b differ as stored values. Nil and empty slices
// compare equal, so a round trip through JSON or a defaults copy never looks
// like an edit that needs a publish.
func Changed(a, b Sections) bool {
	x, _ := json.Marshal(canonical(a))
	y, _ := json.Marshal(canonical(b))
	return string(x) != string(y)
}

// canonical makes empty lists nil so `null` and `[]` store the same meaning,
// and drops the generated QR artifact: it is derived output written by the
// publish path, so a published section and its draft must still compare equal
// (otherwise every publish would look like an unpublished draft change).
func canonical(s Sections) Sections {
	out := deepCopy(s)
	out.QR.Generated = Generated{}
	if len(out.Design.Benefits) == 0 {
		out.Design.Benefits = nil
	}
	if len(out.ScreenshotDesigns) == 0 {
		out.ScreenshotDesigns = nil
	}
	if len(out.Landing.FAQ) == 0 {
		out.Landing.FAQ = nil
	}
	if len(out.Landing.Benefits) == 0 {
		out.Landing.Benefits = nil
	}
	if len(out.Promotion.IncludePaths) == 0 {
		out.Promotion.IncludePaths = nil
	}
	if len(out.Promotion.ExcludePaths) == 0 {
		out.Promotion.ExcludePaths = nil
	}
	return out
}

func deepCopy(s Sections) Sections {
	out := s
	out.Design.Benefits = append([]string{}, s.Design.Benefits...)
	out.ScreenshotDesigns = nil
	for _, d := range s.ScreenshotDesigns {
		cp := d
		cp.Text = append([]TextBlock{}, d.Text...)
		out.ScreenshotDesigns = append(out.ScreenshotDesigns, cp)
	}
	out.Landing.Benefits = append([]string{}, s.Landing.Benefits...)
	out.Landing.FAQ = append([]FAQEntry{}, s.Landing.FAQ...)
	out.Promotion.IncludePaths = append([]string{}, s.Promotion.IncludePaths...)
	out.Promotion.ExcludePaths = append([]string{}, s.Promotion.ExcludePaths...)
	return out
}
