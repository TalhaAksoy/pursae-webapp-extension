package main

import (
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// designStep is the admin tab index of the install-experience designer. The six
// rc.2 tabs keep their numbers 0-5 so existing links and harnesses stay valid.
const designStep = 6

// formDesign builds the submitted design value. It only maps form fields to the
// stored shape: cleaning, defaulting and every limit check happen in
// internal/studio (Normalize/Validate), so the server never trusts the browser.
func formDesign(f map[string]string, current studio.Design) studio.Design {
	get := func(key string) string { return strings.TrimSpace(f[key]) }
	on := func(key string) bool { return f[key] == "1" || f[key] == "on" }
	d := current
	d.Enabled = on("design_enabled")
	d.Template = get("design_template")
	d.Theme = get("design_theme")
	d.Align = get("design_align")
	d.MobileTemplate = get("design_mobile_template")
	d.DesktopTemplate = get("design_desktop_template")
	d.Colors = studio.Colors{
		Background: get("design_background"),
		Text:       get("design_text"),
		Accent:     get("design_accent"),
		Button:     get("design_button"),
		ButtonText: get("design_button_text"),
	}
	d.ButtonLabel = get("design_button_label")
	if radius, err := strconv.Atoi(get("design_radius")); err == nil {
		d.Radius = radius
	} else {
		d.Radius = -1 // reports the range error instead of silently keeping a value
	}
	d.ShowScreenshots = on("design_show_screenshots")
	d.ShowDescription = on("design_show_description")
	d.ShowOrigin = on("design_show_origin")
	d.ShowClose = on("design_show_close")
	benefits := make([]string, 0, studio.MaxBenefits)
	for i := 1; i <= studio.MaxBenefits+1; i++ {
		// Read one slot past the limit so a tampered form is reported, never
		// truncated silently.
		benefits = append(benefits, get("design_benefit_"+strconv.Itoa(i)))
	}
	d.Benefits = benefits
	return d
}

// designFieldErrors filters the module errors down to the fields this tab owns;
// the rest of Validate covers disabled modules and the screenshot-design list.
func designFieldErrors(errs []studio.FieldError) []studio.FieldError {
	out := make([]studio.FieldError, 0, len(errs))
	for _, e := range errs {
		if strings.HasPrefix(e.Field, "design.") {
			out = append(out, e)
		}
	}
	return out
}

// designerMessage is the admin-string bridge for client-side contrast feedback.
// The words come from internal/studio, so the browser shows exactly the message
// the server would return (the server check stays authoritative).
type designerMessage struct {
	EN string `json:"en"`
	TR string `json:"tr"`
}

type designerPayload struct {
	App        studioApp                  `json:"app"`
	Strings    studioStrings              `json:"strings"`
	Design     studio.Design              `json:"design"`
	Defaults   studio.Design              `json:"defaults"`
	Messages   map[string]designerMessage `json:"messages"`
	Breakpoint int                        `json:"breakpoint"`
	// RC.5 phase 3: the merged Installation screen and its Site Preview read
	// these. Nothing here is stored; the payload only describes this page.
	Shortcode string `json:"shortcode"`
	StudioCSS string `json:"studio_css"`
	Home      string `json:"home"`
	Published bool   `json:"published"`
}

// fieldMessage joins the EN/TR message of one field error, or returns "" when
// the field has no error. Joining the two message halves unconditionally is what
// produced the rc.4 owner bug: every valid colour pair rendered a red border and
// a stray " / " separator, because the empty message was still non-empty.
func fieldMessage(e studio.FieldError) string {
	en, tr := strings.TrimSpace(e.EN), strings.TrimSpace(e.TR)
	switch {
	case en == "" && tr == "":
		return ""
	case en == "":
		return tr
	case tr == "":
		return en
	}
	return en + " / " + tr
}

// previewApp projects the administrator's own draft configuration into the
// renderer's view model, reusing the public projection rules (config.Upload for
// every URL, no off-site or data: URL).
func previewApp(c config.Config, site string) studioApp {
	app := studioApp{Origin: safeSiteURL(site)}
	app.Name = c.Name
	app.ShortName = c.ShortName
	app.Description = c.Description
	for _, icon := range []config.Image{c.Icon512, c.Icon192, c.Apple} {
		if src, err := config.Upload(icon.Src, site); err == nil && src != "" {
			app.Icon = src
			break
		}
	}
	for _, group := range []struct {
		items []config.Image
		out   *[]studioShot
	}{{c.Mobile, &app.Screenshots.Narrow}, {c.Desktop, &app.Screenshots.Wide}} {
		for _, i := range group.items {
			if shot, ok := safeShot(i, site); ok {
				*group.out = append(*group.out, shot)
			}
		}
	}
	return app
}

// u.siteConfig is the administrator's saved draft app, set for the duration of
// one render so the designer preview shows real app data.
func checked(v bool) string { return isChecked(v) }
func isChecked(v bool) string {
	if v {
		return " checked"
	}
	return ""
}

func designShow(d studio.Design, name string) bool {
	switch name {
	case "design_show_screenshots":
		return d.ShowScreenshots
	case "design_show_description":
		return d.ShowDescription
	case "design_show_origin":
		return d.ShowOrigin
	}
	return false
}

// colorField renders the shared colour control (native picker + hex text) with
// the field-scoped server message underneath when the value was rejected.
func colorField(name, labelText, value, fallback, message string) string {
	valid := false
	if len(value) == 7 && value[0] == '#' {
		_, err := strconv.ParseUint(value[1:], 16, 24)
		valid = err == nil
	}
	if !valid || len(value) != 7 {
		value = fallback
	}
	bad := message != ""
	return `<div class="pwa-color-card` + map[bool]string{true: " pwa-field-invalid"}[bad] + `"><label for="pwa_` + name + `">` + esc(labelText) + `</label><div class="pwa-color-row" data-reset="` + esc(fallback) + `"><input type="color" id="pwa_` + name + `" name="` + name + `" value="` + esc(strings.ToLower(value)) + `"><input type="text" class="pwa-hex" aria-label="` + esc(labelText+" HEX") + `" maxlength="7" value="` + esc(strings.ToUpper(value)) + `"><button type="button" class="button pwa-reset-color" aria-label="` + esc(labelText) + `" hidden>↺</button></div>` + map[bool]string{true: `<p class="pwa-field-error" role="alert">` + esc(message) + `</p>`}[bad] + `</div>`
}
