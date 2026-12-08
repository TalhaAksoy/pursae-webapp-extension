package main

// Phase 4: the public App Landing Page (spec module 3).
//
// The landing page is rendered server-side from the PUBLISHED core
// configuration and the PUBLISHED Studio landing section. It is placed by the
// administrator as [pursae_web_app_landing], the pursae-web-app/landing block or
// the builder widget on a normal Pursae page; the plugin creates no routes and
// holds no posts:write permission (ARCHITECTURE §3/R1).
//
// Nothing here reads the draft: a draft-only change cannot appear publicly, and
// a disabled or missing published landing section returns "" so a shortcode
// left on a page renders nothing at all.

import (
	"net/url"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/landing"
	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

// landingMarker is the attribute every landing component renders, whichever
// template is selected. The admin's browser check (assets/js/admin-live-check.js)
// looks for it to tell "a page answers" from "the page contains the landing
// component" — the plugin has no server-side page lookup (no `posts:read`).
const landingMarker = "data-pwa-landing-template"

// landingHTML renders the landing section for the current published state.
func landingHTML() string {
	live, app, ok := publishedStudio()
	if !ok || !live.Landing.Enabled {
		return ""
	}
	// The landing section must itself be valid: a hand-edited value that would
	// not have been publishable must not degrade the page. Only the landing
	// section is checked, so an unrelated module cannot hide it.
	if len(studio.ValidateLanding(live.Landing, home())) > 0 {
		return ""
	}

	data := buildLandingData(app, live, live.Landing)
	// F2: the stylesheet travels with the markup, before it paints, at most once
	// per page (public_assets.go). The landing page's own QR slot is styled by
	// landing.css (.pwa-landing__qr), not by qr.css, which belongs to the
	// [pursae_web_app_qr] shortcode.
	return publicStyleTag("landing.css", "data-pwa-landing-css") + landing.Render(data)
}

// buildLandingData projects one app configuration and one Studio section set
// into the renderer input. It is shared by the public renderer (published data)
// and the admin draft preview (draft data); it never reads storage itself.
func buildLandingData(app config.Config, sections studio.Sections, l studio.Landing) landing.Data {
	data := landing.Data{
		Template:   l.Template,
		Headline:   l.Headline,
		Intro:      l.Intro,
		Full:       l.FullDescription,
		SupportURL: l.SupportURL,
		ShowQR:     l.ShowQR,
		Strings:    landing.Strings(option("WPLANG")),
		Manual:     landingManual(),
		Benefits:   landingBenefits(l, sections.Design),
		FAQ:        landingFAQ(l.FAQ),
		Site: landing.Site{
			Name:        app.Name,
			Description: app.Description,
			Start:       app.Start,
			Install:     landingInstallLabel(app),
			Home:        safeSiteURL(home()),
			HomeLabel:   landingHomeLabel(home()),
			Icon:        landingIcon(app, home()),
			IconW:       landingIconSize(app),
			IconH:       landingIconSize(app),
			Mobile:      landingShots(app.Mobile, home()),
			Desktop:     landingShots(app.Desktop, home()),
		},
	}
	// The full description falls back to the manifest description — one source
	// for the app text (the spec's "else manifest description").
	if strings.TrimSpace(data.Full) == "" {
		data.Full = app.Description
	}
	// The QR slot is wired for Phase 5: render only a QR the server generated for
	// the PUBLISHED settings. The landing renderer re-validates the SVG and the
	// caption shows the URL text, so the code is also readable without scanning.
	if data.ShowQR && sections.QR.Enabled {
		data.QR = sections.QR.Generated.SVG
		data.QRURL = sections.QR.Generated.URL
		data.QRLevel = sections.QR.Generated.Level
	}
	return data
}

// landingManual projects the shared manual table into the ordered renderer
// list. The strings are the same ones the JavaScript install dialog receives.
func landingManual() []landing.ManualStep {
	manual := publicStrings().Manual
	labels := landing.PlatformLabels(option("WPLANG"))
	steps := make([]landing.ManualStep, 0, len(landing.ManualOrder))
	for _, key := range landing.ManualOrder {
		text := strings.TrimSpace(manual[key])
		if text == "" {
			continue
		}
		steps = append(steps, landing.ManualStep{Key: key, Label: labels[key], Text: text})
	}
	return steps
}

// landingBenefits applies the documented single-source rule: an explicit landing
// list overrides, an empty one inherits the Install experience benefits.
func landingBenefits(l studio.Landing, d studio.Design) []string {
	list := l.Benefits
	if len(list) == 0 {
		list = d.Benefits
	}
	out := make([]string, 0, len(list))
	for _, benefit := range list {
		if benefit = strings.TrimSpace(benefit); benefit != "" {
			out = append(out, benefit)
		}
	}
	return out
}

func landingFAQ(list []studio.FAQEntry) []landing.FAQ {
	out := make([]landing.FAQ, 0, len(list))
	for _, entry := range list {
		if strings.TrimSpace(entry.Q) == "" || strings.TrimSpace(entry.A) == "" {
			continue
		}
		out = append(out, landing.FAQ{Q: entry.Q, A: entry.A})
	}
	return out
}

// landingShots reuses the manifest projection rules: only same-site upload
// URLs and only entries the manifest itself would accept.
func landingShots(list []config.Image, site string) []landing.Shot {
	out := make([]landing.Shot, 0, len(list))
	for _, image := range list {
		shot, ok := safeShot(image, site)
		if !ok {
			continue
		}
		out = append(out, landing.Shot{Src: shot.Src, Width: shot.Width, Height: shot.Height, Label: shot.Label})
	}
	return out
}

func landingIcon(app config.Config, site string) string {
	for _, icon := range []config.Image{app.Icon512, app.Icon192, app.Apple} {
		if src, err := config.Upload(icon.Src, site); err == nil && src != "" {
			return src
		}
	}
	return ""
}

// landingIconSize returns the first known square size of the chosen icon slot.
// The published icon must be square, so one value is used for both dimensions.
func landingIconSize(app config.Config) int {
	for _, slot := range []struct {
		image config.Image
		size  int
	}{{app.Icon512, 512}, {app.Icon192, 192}, {app.Apple, 180}} {
		if slot.image.Src != "" {
			if slot.image.Width > 0 {
				return slot.image.Width
			}
			return slot.size
		}
	}
	return 0
}

func landingInstallLabel(app config.Config) string {
	if config.Text(app.InstallLabel, 80) && strings.TrimSpace(app.InstallLabel) != "" {
		return app.InstallLabel
	}
	return langs("Install app", "Uygulamayı yükle")
}

// landingHomeLabel is the visible text of the website link: the host, which is
// stable, readable and never a bare URL with a scheme.
func landingHomeLabel(site string) string {
	u, err := url.Parse(site)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Host
}

// landingShortcode is the shortcode callback. Attributes are deliberately
// ignored: the landing page is configured in the Studio tab, not per placement.
func landingShortcode(_ wpgo.Context, _ map[string]string, _ string) string { return landingHTML() }

// landingBlock is the shared renderer for the editor block and the builder
// widget. Both carry no attributes so a stale attribute can never change the
// published content.
func landingBlock(_ wpgo.Context, _ map[string]any, _ string) string { return landingHTML() }
