package main

// Phase 6: the Smart Install Banner (spec module 5).
//
// The promotion is disabled by default and never triggers the browser's install
// prompt on its own. This file only renders the *inline* placement's placeholder
// from the PUBLISHED Studio state: the inline card can only appear where the
// administrator put the [pursae_web_app_banner] shortcode, the editor block or
// the builder widget, so the page reserves its space and nothing is inserted
// into a page that did not ask for it.
//
// The banner itself (rules, storage, rendering, dismissal) lives in the lazily
// loaded assets/js/promotion.js, because a plugin callback receives no URL and
// cannot make path/device/modal decisions on the server (ARCHITECTURE §1e).

import (
	"html"

	"example.org/pursae-web-app/internal/studio"
	"wpgo/sdk/go/wpgo"
)

// inlinePromotionReserve is the space the placeholder reserves so the late
// inline card cannot cause layout shift (CLS). It only exists when the published
// promotion is enabled and uses the inline placement; the card's real height can
// be larger on narrow screens and the slot grows once the card is inserted.
const inlinePromotionReserve = "9rem"

// promotionPlaceholder returns the inline slot markup, or "" when the published
// state has no inline promotion. Draft data is never read: publishing is the
// only way to make the slot appear, and disabling/unpublishing removes it.
// publishedStudio also requires a complete publication, so a half-written
// publish or a failed withdrawal removes the slot immediately.
func promotionPlaceholder() string {
	live, _, ok := publishedStudio()
	if !ok || !live.Promotion.Enabled {
		return ""
	}
	p := live.Promotion
	if p.Placement != "inline" {
		return ""
	}
	// A hand-edited, unpublishable value must not reserve space for a banner the
	// browser would refuse to render.
	if len(studio.ValidatePromotion(p)) > 0 {
		return ""
	}
	label := html.EscapeString(langs("Install this site as an app", "Bu siteyi uygulama olarak yükleyin"))
	return `<div class="pwa-promo-inline-slot" data-pwa-promo-inline="" role="region" aria-label="` + label + `" style="min-height:` + inlinePromotionReserve + `"></div>`
}

// promotionShortcode is the per-page opt-in for the inline card.
func promotionShortcode(_ wpgo.Context, _ map[string]string, _ string) string {
	return promotionPlaceholder()
}

// promotionBlock is the shared renderer for the editor block and the builder
// widget. Like the landing page it carries no attributes, so stale editor data
// can never change the published output.
func promotionBlock(_ wpgo.Context, _ map[string]any, _ string) string {
	return promotionPlaceholder()
}
