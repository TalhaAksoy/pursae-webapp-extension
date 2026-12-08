package main

// RC.5 §18 A/B: publication consistency between the two stored options.
//
// A publish writes two independent options through the SDK's single-option
// `UpdateOption` (../../pursae/sdk/go/wpgo/api.go:82 — one host call per option,
// there is no multi-option or transactional variant in the ABI):
//
//	plugin_pursae_web_app_state    the core publication (manifest, install)
//	plugin_pursae_web_app_studio   the Studio live copy (island, landing, QR, banner)
//
// The second write can fail after the first one succeeded, and an unpublish can
// leave a Studio live copy behind. Neither state is allowed to render, so every
// public Studio surface goes through publishedStudio(), which requires
//
//  1. a stored core publication that still normalizes (config.Normalize), and
//  2. a Studio live copy whose recorded core binding matches that publication —
//     or no recorded binding at all, which is the rc.4 upgrade/rollback case.
//
// The binding lives only in the Studio option (`core_rev`), so the core state
// stays byte-compatible with rc.2 (internal/config/config_compat_test.go).

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// coreBinding is the stable digest of a published core configuration: one
// sha256 over the JSON encoding of the value AS STORED (the decoded core Live
// struct, before normalization). It deliberately does not depend on the site
// address or on config.Normalize: a changed site URL or a future plugin version
// whose normalization differs must not make every Studio surface vanish until
// an administrator republishes. The digest changes only when the core
// publication itself is rewritten. The core struct is frozen by
// internal/config/config_compat_test.go, so its encoding is stable.
//
// A value that does not normalize has no binding: it is not publishable, and
// every Studio surface is suppressed anyway (validity is checked separately).
func coreBinding(app config.Config, site string) string {
	if _, errs := config.Normalize(app, site); len(errs) > 0 {
		return ""
	}
	raw, err := json.Marshal(app)
	if err != nil {
		return ""
	}
	digest := sha256.Sum256(raw)
	return hex.EncodeToString(digest[:])
}

// studioBindingOK reports whether the Studio live copy belongs to the core
// publication with binding rev.
//
// An empty recorded binding is accepted: rc.4 stored no binding, and rc.4 also
// drops an unknown `core_rev` field when it rewrites the option on a rollback, so
// "no binding" must keep rendering exactly as before. A recorded binding that
// does not match — or a live copy with no core publication at all — is a
// half-written publication and renders nothing.
func studioBindingOK(st studio.State, rev string) bool {
	if st.Live == nil {
		return false
	}
	return st.CoreRev == "" || st.CoreRev == rev
}

// publishedStudio returns the Studio live copy and the core configuration it is
// allowed to render against. The boolean is false whenever a public Studio
// surface must render nothing at all: no Studio publication, no core
// publication, an unpublishable core state, or a binding mismatch.
func publishedStudio() (studio.Sections, config.Config, bool) {
	st, err := loadStudio()
	if err != nil || st.Live == nil {
		return studio.Sections{}, config.Config{}, false
	}
	s, err := load()
	if err != nil || s.Live == nil {
		return studio.Sections{}, config.Config{}, false
	}
	app, errs := config.Normalize(*s.Live, home())
	if len(errs) > 0 {
		return studio.Sections{}, config.Config{}, false
	}
	if !studioBindingOK(st, coreBinding(*s.Live, home())) {
		return studio.Sections{}, config.Config{}, false
	}
	return *st.Live, app, true
}

// studioPublicationStale reports whether the stored Studio live copy no longer
// belongs to the stored core publication, which is what the admin reports as an
// incomplete publication and repairs with the idempotent retry.
//
// It is deliberately narrower than !studioBindingOK: a missing binding is not
// "stale" (rc.4 compatibility), and a site that never published Studio data has
// nothing to repair.
func studioPublicationStale(st studio.State, core *config.Config, site string) bool {
	if st.Live == nil {
		return false
	}
	if core == nil {
		return true
	}
	if st.CoreRev == "" {
		return false
	}
	return st.CoreRev != coreBinding(*core, site)
}

// studioBindingFor is the binding a publish must record for the core
// configuration that is live now (or about to be). It returns "" when the value
// cannot be published, in which case nothing is written.
func studioBindingFor(live *config.Config, site string) string {
	if live == nil {
		return ""
	}
	return coreBinding(*live, site)
}
