package studio

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/qr"
)

// FieldError is a field-scoped validation error the admin UI can render next to
// the control. Field is a dotted path ("design.colors.text",
// "promotion.exclude_paths[2]") and Code is stable for tests and for CSS.
type FieldError struct {
	Field string `json:"field"`
	Code  string `json:"code"`
	EN    string `json:"en"`
	TR    string `json:"tr"`
}

// Error makes a single FieldError usable as an error and keeps %v readable.
func (e FieldError) Error() string { return e.Field + ": " + e.Code }

var messages = map[string][2]string{
	"required": {"This field is required.", "Bu alan zorunludur."},
	"length":   {"Too long, empty, or contains unsupported control characters.", "Çok uzun, boş veya desteklenmeyen kontrol karakteri içeriyor."},
	"color":    {"Use a #rrggbb colour.", "#rrggbb biçiminde bir renk kullanın."},
	"enum":     {"Choose one of the offered values.", "Sunulan değerlerden birini seçin."},
	"range":    {"The value is outside the allowed range.", "Değer izin verilen aralığın dışında."},
	"url":      {"Use a same-site path that starts with / and stays on this site.", "Bu sitede / ile başlayan bir yol kullanın."},
	"upload":   {"Use a valid Media Library PNG or JPEG URL.", "Geçerli bir Medya Kitaplığı PNG veya JPEG adresi kullanın."},
	"contrast": {"Text and background need a contrast of at least 4.5:1.", "Metin ve arka plan en az 4,5:1 kontrast gerektirir."},
	"order":    {"The foreground colour must be darker than the background.", "Ön plan rengi arka plandan daha koyu olmalı."},
	"count":    {"Too many entries.", "Çok fazla kayıt."},
	"size":     {"Each side must be between 320 and 3,840 pixels.", "Her kenar 320–3.840 piksel arasında olmalı."},
	"ratio":    {"The longer side must be at most 2.3 times the shorter side.", "Uzun kenar kısa kenarın en fazla 2,3 katı olabilir."},
	"format":   {"Choose PNG or JPEG.", "PNG veya JPEG seçin."},
	"quality":  {"Quality must be between 0.5 and 1.", "Kalite 0,5 ile 1 arasında olmalı."},
	"json":     {"This design exceeds its 8 KiB limit.", "Bu tasarım 8 KiB sınırını aşıyor."},
	"svg":      {"The generated QR code is missing or exceeds 8 KiB.", "Oluşturulan QR kod yok veya 8 KiB sınırını aşıyor."},
}

// Message is one EN/TR pair of the field-scoped catalogue.
type Message struct {
	EN string
	TR string
}

// Messages returns a copy of the catalogue. The admin designer embeds it so the
// browser can show the same wording before a submit; the server-side Validate
// call stays authoritative and is what a save depends on.
func Messages() map[string]Message {
	out := make(map[string]Message, len(messages))
	for code, m := range messages {
		out[code] = Message{EN: m[0], TR: m[1]}
	}
	return out
}

func fe(field, code string) FieldError {
	m := messages[code]
	if m[0] == "" {
		m = messages["enum"]
	}
	return FieldError{Field: field, Code: code, EN: m[0], TR: m[1]}
}

func hexColor(s string) bool {
	if len(s) != 7 || s[0] != '#' {
		return false
	}
	for _, r := range s[1:] {
		if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f' || r >= 'A' && r <= 'F') {
			return false
		}
	}
	return true
}

// clean removes Unicode control characters and bidirectional overrides (which
// would otherwise reach CSS/DOM text nodes or spoof surrounding text) and trims
// surrounding space. Zero-width joiners are kept: they are legitimate inside
// emoji sequences.
func clean(s string) string {
	if !utf8.ValidString(s) {
		// Invalid UTF-8 cannot be cleaned rune-by-rune; turn it into the empty
		// string so validation reports the field instead of storing mojibake.
		return ""
	}
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || bidiControl(r) {
			return -1
		}
		return r
	}, s)
	return strings.TrimSpace(s)
}

// bidiControl matches the explicit bidirectional formatting characters that can
// reorder unrelated text: LRM/RLM/ALM, embeddings/overrides and isolates.
func bidiControl(r rune) bool {
	switch r {
	case '\u200e', '\u200f', '\u061c', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069':
		return true
	}
	return false
}

func text(s string, max int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= max &&
		!strings.ContainsFunc(s, func(r rune) bool { return unicode.IsControl(r) || bidiControl(r) })
}

func sitePrefix(home string) string {
	site, err := url.Parse(home)
	if err != nil || site.Path == "" {
		return "/"
	}
	return strings.TrimRight(site.Path, "/") + "/"
}

func internalPath(s string) bool { return config.Internal(s) }

// ValidQRPagePath reports whether a "page" QR target may be encoded: a same-site
// path that answers without a redirect (the browser verifies the answer). It is
// exported so qr.go uses exactly the rule Validate applies, and so a rollback
// test can prove an invalid path never reaches the encoder.
func ValidQRPagePath(s string) bool {
	return internalPath(s) && len(s) <= MaxQRPagePathRunes
}

// Normalize returns a cleaned copy: control characters removed, strings
// trimmed, empty enum/number defaults filled, empty list entries dropped and
// duplicate paths removed. It never invents an enabled module and never clamps
// a number; out-of-range numbers are reported by Validate.
func Normalize(s Sections, home string) Sections {
	out := deepCopy(s)
	d := &out.Design
	d.Template = clean(d.Template)
	d.Theme = clean(d.Theme)
	d.Align = clean(d.Align)
	d.Colors = Colors{
		Background: clean(d.Colors.Background),
		Text:       clean(d.Colors.Text),
		Accent:     clean(d.Colors.Accent),
		Button:     clean(d.Colors.Button),
		ButtonText: clean(d.Colors.ButtonText),
	}
	d.ButtonLabel = clean(d.ButtonLabel)
	d.MobileTemplate = clean(d.MobileTemplate)
	d.DesktopTemplate = clean(d.DesktopTemplate)
	if d.Template == "" {
		d.Template = "minimal"
	}
	if d.Theme == "" {
		d.Theme = "auto"
	}
	if d.Align == "" {
		d.Align = "center"
	}
	if d.MobileTemplate == "" {
		d.MobileTemplate = "sheet"
	}
	if d.DesktopTemplate == "" {
		d.DesktopTemplate = "dialog"
	}
	// A modal template cannot hide its close control: Escape alone is not a
	// discoverable way out, and the admin control is disabled for it. Repairing
	// in Normalize (instead of rejecting) keeps a hand-edited or older value
	// usable and still leaves banner/sheet free to omit the button.
	if !d.ShowClose && (IsModal(d.Template) || d.Template == AutoTemplate && (IsModal(d.MobileTemplate) || IsModal(d.DesktopTemplate))) {
		d.ShowClose = true
	}
	benefits := make([]string, 0, len(d.Benefits))
	for _, b := range d.Benefits {
		if b = clean(b); b != "" {
			benefits = append(benefits, b)
		}
	}
	d.Benefits = benefits

	designs := NormalizeScreenshotDesigns(out.ScreenshotDesigns, home)
	out.ScreenshotDesigns = designs

	l := &out.Landing
	l.Template = clean(l.Template)
	l.Path = clean(l.Path)
	l.Headline = clean(l.Headline)
	l.Intro = clean(l.Intro)
	l.SupportURL = clean(l.SupportURL)
	l.FullDescription = clean(l.FullDescription)
	landingBenefits := make([]string, 0, len(l.Benefits))
	for _, b := range l.Benefits {
		if b = clean(b); b != "" {
			landingBenefits = append(landingBenefits, b)
		}
	}
	l.Benefits = landingBenefits
	if l.Template == "" {
		l.Template = "minimal"
	}
	if l.Path == "" {
		l.Path = "/"
	}
	faq := make([]FAQEntry, 0, len(l.FAQ))
	for _, entry := range l.FAQ {
		entry.Q = clean(entry.Q)
		entry.A = clean(entry.A)
		if entry.Q != "" || entry.A != "" {
			faq = append(faq, entry)
		}
	}
	l.FAQ = faq

	q := &out.QR
	q.Level = strings.ToUpper(clean(q.Level))
	q.FG = strings.ToLower(clean(q.FG))
	q.BG = strings.ToLower(clean(q.BG))
	q.Target = clean(q.Target)
	q.PagePath = clean(q.PagePath)
	q.Generated.URL = clean(q.Generated.URL)
	q.Generated.Level = strings.ToUpper(clean(q.Generated.Level))
	q.Generated.Home = clean(q.Generated.Home)
	if q.Level == "" {
		q.Level = "M"
	}
	if q.Target == "" {
		q.Target = "home"
	}
	if q.Margin == 0 {
		q.Margin = qr.MinMargin
	}
	if q.Size == 0 {
		q.Size = 256
	}
	// A logo forces level H: the reserved square must sit on top of the highest
	// redundancy the standard offers (ARCHITECTURE §10.6). Repairing it here
	// keeps a value that was saved before the rule usable and is what the admin
	// lock states; Validate still reports a hand-edited combination.
	if q.Logo {
		q.Level = "H"
	}

	p := &out.Promotion
	p.Message = clean(p.Message)
	p.Placement = clean(p.Placement)
	p.OpensTemplate = clean(p.OpensTemplate)
	p.Devices = clean(p.Devices)
	p.DismissAction = clean(p.DismissAction)
	if p.Placement == "" {
		p.Placement = "bottom"
	}
	if p.OpensTemplate == "" {
		p.OpensTemplate = "minimal"
	}
	if p.Devices == "" {
		p.Devices = "all"
	}
	if p.DismissAction == "" {
		p.DismissAction = "cooldown"
	}
	p.IncludePaths = cleanPaths(p.IncludePaths)
	p.ExcludePaths = cleanPaths(p.ExcludePaths)
	return out
}

func cleanPaths(list []string) []string {
	out := make([]string, 0, len(list))
	seen := map[string]bool{}
	for _, item := range list {
		item = clean(item)
		if item == "" || seen[item] {
			continue
		}
		seen[item] = true
		out = append(out, item)
	}
	return out
}

func clampInt(v, min, max int) int {
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}

// NormalizeScreenshotDesigns cleans one screenshot-design list: control
// characters are removed, empty enumerations and numbers are filled with the
// shipped defaults, and every visual number is clamped into its documented
// range (scale, offsets, radius, shadow, font size, padding). The output size,
// format, quality and template are deliberately not repaired here - an
// out-of-range value must be reported by Validate, not silently replaced.
func NormalizeScreenshotDesigns(list []ScreenshotDesign, home string) []ScreenshotDesign {
	out := make([]ScreenshotDesign, 0, len(list))
	for _, item := range list {
		item.ID = clean(item.ID)
		item.Template = clean(item.Template)
		item.Format = strings.ToLower(clean(item.Format))
		item.Background = clean(item.Background)
		item.Gradient = clean(item.Gradient)
		item.Fit = clean(item.Fit)
		item.Align = clean(item.Align)
		item.TextColor = clean(item.TextColor)
		item.TextPos = clean(item.TextPos)
		if item.Template == "" {
			item.Template = "pure"
		}
		if item.Format == "" {
			item.Format = "png"
		}
		if item.Version == 0 {
			item.Version = 1
		}
		if item.Quality == 0 {
			item.Quality = 0.92
		}
		if item.Background == "" {
			item.Background = "#184dab"
		}
		if item.Fit == "" {
			// Framed templates (pure, feature, split and the device frame) look
			// wrong letterboxed: the card/device frame would show empty bands next
			// to the screenshot. The default placement is therefore cover; "fit"
			// stays selectable for screenshots that must stay whole.
			item.Fit = "fill"
		}
		if item.Align == "" {
			item.Align = "center"
		}
		if item.TextColor == "" {
			item.TextColor = "#ffffff"
		}
		if item.TextPos == "" {
			item.TextPos = "bottom"
		}
		if item.Weight == 0 {
			item.Weight = 700
		} else if !allowedInt(item.Weight, ScreenshotWeights) {
			// A hand-edited weight is repaired to the nearest offered value; the
			// validator still reports an unknown *string* enumeration.
			if item.Weight < 500 {
				item.Weight = 400
			} else if item.Weight < 650 {
				item.Weight = 600
			} else {
				item.Weight = 700
			}
		}
		if item.Scale == 0 {
			item.Scale = 100
		} else {
			item.Scale = clampInt(item.Scale, MinDesignScale, MaxDesignScale)
		}
		if item.FontSize == 0 {
			item.FontSize = 64
		} else {
			item.FontSize = clampInt(item.FontSize, MinDesignFontSize, MaxDesignFontSize)
		}
		item.Radius = clampInt(item.Radius, 0, MaxDesignRadius)
		item.Shadow = clampInt(item.Shadow, 0, MaxDesignShadow)
		item.Padding = clampInt(item.Padding, 0, MaxDesignPadding)
		item.OffsetX = clampInt(item.OffsetX, -MaxDesignOffset, MaxDesignOffset)
		item.OffsetY = clampInt(item.OffsetY, -MaxDesignOffset, MaxDesignOffset)
		texts := make([]TextBlock, 0, len(item.Text))
		for _, t := range item.Text {
			if t.Text = clean(t.Text); t.Text != "" {
				texts = append(texts, t)
			}
		}
		item.Text = texts
		item.Source = clean(item.Source)
		if item.Source != LocalScreenshotFile {
			if normalized, err := config.Upload(item.Source, home); err == nil {
				item.Source = normalized
			}
		}
		out = append(out, item)
	}
	return out
}

func allowedInt(v int, list []int) bool {
	for _, x := range list {
		if v == x {
			return true
		}
	}
	return false
}

// ValidateScreenshotDesigns checks one screenshot-design list against every
// limit. It is split out of Validate so the admin screenshot designer validates
// exactly the list it saves, without also validating unrelated modules.
func ValidateScreenshotDesigns(list []ScreenshotDesign, home string) []FieldError {
	var errs []FieldError
	if len(list) > MaxScreenshotDesigns {
		errs = append(errs, fe("screenshot_designs", "count"))
	}
	for i, item := range list {
		field := fieldIndex("screenshot_designs", i)
		if item.ID == "" || !text(item.ID, 64) {
			errs = append(errs, fe(field+".id", "length"))
		}
		if item.Version < 1 || item.Version > 1000 {
			errs = append(errs, fe(field+".version", "range"))
		}
		if !Allowed(item.Template, ScreenshotTemplates) {
			errs = append(errs, fe(field+".template", "enum"))
		}
		if item.Output.W < MinScreenshotSide || item.Output.W > MaxScreenshotSide || item.Output.H < MinScreenshotSide || item.Output.H > MaxScreenshotSide {
			errs = append(errs, fe(field+".output", "size"))
		} else if item.Output.W*10 > item.Output.H*23 || item.Output.H*10 > item.Output.W*23 {
			errs = append(errs, fe(field+".output", "ratio"))
		}
		if !Allowed(item.Format, ScreenshotFormats) {
			errs = append(errs, fe(field+".format", "format"))
		}
		if item.Quality < 0.5 || item.Quality > 1 {
			errs = append(errs, fe(field+".quality", "quality"))
		}
		if !hexColor(item.Background) {
			errs = append(errs, fe(field+".background", "color"))
		}
		if item.Gradient != "" && !hexColor(item.Gradient) {
			errs = append(errs, fe(field+".gradient", "color"))
		}
		if item.Fit != "" && !Allowed(item.Fit, ScreenshotFits) {
			errs = append(errs, fe(field+".fit", "enum"))
		}
		if item.Align != "" && !Allowed(item.Align, ScreenshotAligns) {
			errs = append(errs, fe(field+".align", "enum"))
		}
		if item.TextPos != "" && !Allowed(item.TextPos, ScreenshotTextPos) {
			errs = append(errs, fe(field+".text_pos", "enum"))
		}
		if item.TextColor != "" && !hexColor(item.TextColor) {
			errs = append(errs, fe(field+".text_color", "color"))
		}
		if item.Radius < 0 || item.Radius > MaxDesignRadius {
			errs = append(errs, fe(field+".radius", "range"))
		}
		if item.Shadow < 0 || item.Shadow > MaxDesignShadow {
			errs = append(errs, fe(field+".shadow", "range"))
		}
		if item.Scale != 0 && (item.Scale < MinDesignScale || item.Scale > MaxDesignScale) {
			errs = append(errs, fe(field+".scale", "range"))
		}
		if item.OffsetX < -MaxDesignOffset || item.OffsetX > MaxDesignOffset || item.OffsetY < -MaxDesignOffset || item.OffsetY > MaxDesignOffset {
			errs = append(errs, fe(field+".offset", "range"))
		}
		if item.FontSize != 0 && (item.FontSize < MinDesignFontSize || item.FontSize > MaxDesignFontSize) {
			errs = append(errs, fe(field+".font_size", "range"))
		}
		if item.Weight != 0 && !allowedInt(item.Weight, ScreenshotWeights) {
			errs = append(errs, fe(field+".weight", "enum"))
		}
		if item.Padding < 0 || item.Padding > MaxDesignPadding {
			errs = append(errs, fe(field+".padding", "range"))
		}
		if len(item.Text) > MaxDesignTexts {
			errs = append(errs, fe(field+".text", "count"))
		}
		for j, t := range item.Text {
			if t.Text == "" || !text(t.Text, MaxDesignTextRunes) {
				errs = append(errs, fe(fieldIndex(field+".text", j), "length"))
			}
		}
		if item.Source != "" && item.Source != LocalScreenshotFile {
			if _, err := config.Upload(item.Source, home); err != nil {
				errs = append(errs, fe(field+".source", "upload"))
			}
		}
		if raw, err := json.Marshal(item); err != nil || len(raw) > MaxDesignBytes {
			errs = append(errs, fe(field, "json"))
		}
	}
	return errs
}

// ValidateLanding checks one landing section against every limit. It is split
// out of Validate so the landing renderer and the admin preview can validate
// exactly the section they use, without an unrelated module blocking it.
func ValidateLanding(l Landing, home string) []FieldError {
	var errs []FieldError
	prefix := sitePrefix(home)
	if !l.Enabled {
		// A disabled landing module emits no public output, so a leftover value
		// (for example a pre-migration path) must not block anything.
		return errs
	}
	if !Allowed(l.Template, LandingTemplates) {
		errs = append(errs, fe("landing.template", "enum"))
	}
	if !internalPath(l.Path) || !strings.HasPrefix(l.Path, prefix) || len(l.Path) > MaxLandingPathRunes {
		errs = append(errs, fe("landing.path", "url"))
	}
	if !text(l.Headline, 120) {
		errs = append(errs, fe("landing.headline", "length"))
	}
	if !text(l.Intro, 500) {
		errs = append(errs, fe("landing.intro", "length"))
	}
	if !text(l.FullDescription, MaxLandingFullRunes) {
		errs = append(errs, fe("landing.full_description", "length"))
	}
	if len(l.Benefits) > MaxBenefits {
		errs = append(errs, fe("landing.benefits", "count"))
	}
	for i, b := range l.Benefits {
		if b == "" || !text(b, MaxBenefitRunes) {
			errs = append(errs, fe(fieldIndex("landing.benefits", i), "length"))
		}
	}
	if len(l.FAQ) > MaxFAQ {
		errs = append(errs, fe("landing.faq", "count"))
	}
	for i, entry := range l.FAQ {
		field := fieldIndex("landing.faq", i)
		if entry.Q == "" || !text(entry.Q, 120) {
			errs = append(errs, fe(field+".q", "length"))
		}
		if entry.A == "" || !text(entry.A, 500) {
			errs = append(errs, fe(field+".a", "length"))
		}
	}
	if len(l.SupportURL) > MaxSupportURLRunes || !config.SupportURL(l.SupportURL, home) {
		errs = append(errs, fe("landing.support_url", "url"))
	}
	if l.OwnedPageID < 0 || l.OwnedPageID > 1<<31-1 {
		errs = append(errs, fe("landing.owned_page_id", "range"))
	}

	return errs
}

// ValidateDesign checks one install-design section against every limit. It is
// split out of Validate so the public JSON island can re-check the published
// design with the same rules the admin save uses (and so the designer tab can
// validate exactly the section it saves). A disabled section is never validated:
// it emits no public output, so a leftover value cannot block anything.
func ValidateDesign(d Design) []FieldError {
	var errs []FieldError
	if !d.Enabled {
		return errs
	}
	for _, field := range []struct{ name, value string }{
		{"design.colors.background", d.Colors.Background},
		{"design.colors.text", d.Colors.Text},
		{"design.colors.accent", d.Colors.Accent},
		{"design.colors.button", d.Colors.Button},
		{"design.colors.button_text", d.Colors.ButtonText},
	} {
		if !hexColor(field.value) {
			errs = append(errs, fe(field.name, "color"))
		}
	}
	if !Allowed(d.Template, DesignTemplateChoices) {
		errs = append(errs, fe("design.template", "enum"))
	}
	if !Allowed(d.Theme, DesignThemes) {
		errs = append(errs, fe("design.theme", "enum"))
	}
	if !Allowed(d.Align, DesignAligns) {
		errs = append(errs, fe("design.align", "enum"))
	}
	if d.MobileTemplate != "" && !Allowed(d.MobileTemplate, DesignTemplates) {
		errs = append(errs, fe("design.mobile_template", "enum"))
	}
	if d.DesktopTemplate != "" && !Allowed(d.DesktopTemplate, DesignTemplates) {
		errs = append(errs, fe("design.desktop_template", "enum"))
	}
	if d.Radius < 0 || d.Radius > 32 {
		errs = append(errs, fe("design.radius", "range"))
	}
	if len(d.Benefits) > MaxBenefits {
		errs = append(errs, fe("design.benefits", "count"))
	}
	for i, b := range d.Benefits {
		if b == "" || !text(b, MaxBenefitRunes) {
			errs = append(errs, fe(fieldIndex("design.benefits", i), "length"))
		}
	}
	if !text(d.ButtonLabel, MaxButtonLabelRunes) {
		errs = append(errs, fe("design.button_label", "length"))
	}
	if ratio, ok := ContrastRatio(d.Colors.Text, d.Colors.Background); ok && ratio < MinBodyContrast {
		errs = append(errs, fe("design.colors.text", "contrast"))
	}
	if ratio, ok := ContrastRatio(d.Colors.ButtonText, d.Colors.Button); ok && ratio < MinBodyContrast {
		errs = append(errs, fe("design.colors.button_text", "contrast"))
	}
	return errs
}

// Validate checks an already normalized value against every limit. It returns
// one error per offending field and never mutates the input.
//
// Only enabled modules are validated: a disabled module emits no public output,
// so a leftover value in it (for example a pre-migration landing path) must not
// block an unrelated publish. The screenshot-design list is always validated
// because it is a record list, not a toggle.
func Validate(s Sections, home string) []FieldError {
	var errs []FieldError

	errs = append(errs, ValidateDesign(s.Design)...)

	errs = append(errs, ValidateScreenshotDesigns(s.ScreenshotDesigns, home)...)

	errs = append(errs, ValidateLanding(s.Landing, home)...)

	errs = append(errs, ValidateQR(s.QR, home)...)

	if p := s.Promotion; p.Enabled {
		errs = append(errs, ValidatePromotion(p)...)
	}
	return errs
}

// ValidatePromotion checks one promotion section against every limit. It is
// split out of Validate so the admin promotion tab validates exactly the
// section it saves, without an unrelated module blocking it.
func ValidatePromotion(p Promotion) []FieldError {
	var errs []FieldError
	if !p.Enabled {
		// A disabled promotion emits nothing publicly, so leftover values (for
		// example a path saved before a move) must not block anything.
		return errs
	}
	if !Allowed(p.Placement, PromotionPlacements) {
		errs = append(errs, fe("promotion.placement", "enum"))
	}
	if !Allowed(p.OpensTemplate, DesignTemplates) {
		errs = append(errs, fe("promotion.opens_template", "enum"))
	}
	if !Allowed(p.Devices, PromotionDevices) {
		errs = append(errs, fe("promotion.devices", "enum"))
	}
	if !Allowed(p.DismissAction, PromotionDismissActions) {
		errs = append(errs, fe("promotion.dismiss_action", "enum"))
	}
	if !text(p.Message, MaxPromoMessageRunes) {
		errs = append(errs, fe("promotion.message", "length"))
	}
	for _, field := range []struct {
		name  string
		value int
		max   int
	}{
		{"promotion.delay_s", p.DelayS, 600},
		{"promotion.min_pageviews", p.MinPageviews, 50},
		{"promotion.min_visits", p.MinVisits, 50},
		{"promotion.cooldown_days", p.CooldownDays, 365},
		{"promotion.max_impressions", p.MaxImpressions, 20},
	} {
		if field.value < 0 || field.value > field.max {
			errs = append(errs, fe(field.name, "range"))
		}
	}
	for _, group := range []struct {
		field string
		list  []string
	}{{"promotion.include_paths", p.IncludePaths}, {"promotion.exclude_paths", p.ExcludePaths}} {
		if len(group.list) > MaxPaths {
			errs = append(errs, fe(group.field, "count"))
		}
		for i, item := range group.list {
			if !utf8.ValidString(item) || utf8.RuneCountInString(item) > MaxPathRunes || !internalPath(item) {
				errs = append(errs, fe(fieldIndex(group.field, i), "url"))
			}
		}
	}
	return errs
}

// ValidateQR checks one QR section against every limit. It is split out of
// Validate so the admin QR tab validates exactly the section it saves, without
// an unrelated module blocking it. A disabled section is never validated: it
// emits no public output, so a leftover generated value must not block a save.
func ValidateQR(q QR, home string) []FieldError {
	var errs []FieldError
	if !q.Enabled {
		return errs
	}
	if !Allowed(q.Level, QRLevels) {
		errs = append(errs, fe("qr.level", "enum"))
	}
	if q.Logo && q.Level != "H" {
		errs = append(errs, fe("qr.level", "enum"))
	}
	if !Allowed(q.Target, QRTargets) {
		errs = append(errs, fe("qr.target", "enum"))
	}
	// The "page" target encodes an administrator-chosen same-site path. An empty,
	// absolute, traversing or over-long path is rejected here, so the generator
	// (qr.go qrTargetURL) never has to guess and no code is ever written for an
	// address this server cannot vouch for.
	if q.Target == "page" && !ValidQRPagePath(q.PagePath) {
		errs = append(errs, fe("qr.page_path", "url"))
	}
	if !hexColor(q.FG) {
		errs = append(errs, fe("qr.fg", "color"))
	}
	if !hexColor(q.BG) {
		errs = append(errs, fe("qr.bg", "color"))
	}
	if fg, ok := Luminance(q.FG); ok {
		if bg, ok := Luminance(q.BG); ok && fg >= bg {
			errs = append(errs, fe("qr.fg", "order"))
		}
	}
	if ratio, ok := ContrastRatio(q.FG, q.BG); ok && ratio < MinBodyContrast {
		errs = append(errs, fe("qr.fg", "contrast"))
	}
	validSize := false
	for _, size := range QRSizes {
		validSize = validSize || q.Size == size
	}
	if !validSize {
		errs = append(errs, fe("qr.size", "enum"))
	}
	if q.Margin < qr.MinMargin || q.Margin > qr.MaxMargin {
		errs = append(errs, fe("qr.margin", "range"))
	}
	errs = append(errs, ValidateGenerated(q.Generated)...)
	return errs
}

// ValidateGenerated checks a stored QR artifact. It is defence in depth: the
// public renderer refuses a value that fails here, so a hand-edited option can
// never inline foreign markup or a code that does not decode to the stored URL.
// Re-encoding the stored URL and comparing the matrix is the rule from
// ARCHITECTURE §4 ("generated only by Go, validated by re-encoding and comparing
// the matrix").
func ValidateGenerated(g Generated) []FieldError {
	var errs []FieldError
	if g.URL == "" && g.SVG == "" {
		return errs
	}
	u, err := url.Parse(g.URL)
	if err != nil || !u.IsAbs() || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || len(g.URL) > 1024 {
		errs = append(errs, fe("qr.generated.url", "url"))
	}
	if !Allowed(g.Level, QRLevels) {
		errs = append(errs, fe("qr.generated.level", "enum"))
	}
	if g.Margin < qr.MinMargin || g.Margin > qr.MaxMargin {
		errs = append(errs, fe("qr.generated.margin", "range"))
	}
	validSize := false
	for _, size := range QRSizes {
		validSize = validSize || g.Size == size
	}
	if !validSize {
		errs = append(errs, fe("qr.generated.size", "enum"))
	}
	if len(g.SVG) == 0 || len(g.SVG) > MaxQRSVGBytes || !qr.Allowed(g.SVG) {
		errs = append(errs, fe("qr.generated.svg", "svg"))
		return errs
	}
	if level, err := qr.ParseLevel(g.Level); err == nil {
		if err := qr.Verify(g.SVG, g.URL, level); err != nil {
			errs = append(errs, fe("qr.generated.svg", "svg"))
		}
	}
	if g.Home != "" {
		if site, perr := url.Parse(g.Home); perr != nil || site.Host == "" || (site.Scheme != "https" && site.Scheme != "http") {
			errs = append(errs, fe("qr.generated.home", "url"))
		}
	}
	return errs
}

// Warnings are advisory. The accent colour is decorative; below 3:1 it is
// reported but a save is not blocked.
func Warnings(s Sections) []FieldError {
	var out []FieldError
	if !s.Design.Enabled {
		return out
	}
	if ratio, ok := ContrastRatio(s.Design.Colors.Accent, s.Design.Colors.Background); ok && ratio < MinDecorativeContrast {
		out = append(out, fe("design.colors.accent", "contrast"))
	}
	return out
}

func fieldIndex(field string, i int) string {
	return field + "[" + strconv.Itoa(i) + "]"
}
