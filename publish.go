package main

import (
	"errors"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// Write order for a publish action (ARCHITECTURE §3/R4, §10.3):
//
//  1. the core rc.2 state is written first — it is the primary published
//     artifact (manifest, install button, app identity);
//  2. the Studio state is written second, and it is rewritten whenever a Studio
//     live copy already exists (or its draft changed), so the published Studio
//     data is always a fresh copy of the current draft carrying the binding of
//     the core publication that is live now, and its QR artifact is regenerated
//     for the current site address.
//
// Why core first: if the second write fails, the public site still serves a
// complete, valid app with the *previous* published Studio state (the failed
// write left the stored Studio value untouched) and the binding now no longer
// matches, so every public Studio surface is suppressed instead of rendering
// new Studio data against an older manifest. Writing Studio first would publish
// a new banner/dialog against an old manifest on the same failure, which is the
// more visible inconsistency. A failed Studio write is reported to the
// administrator as an incomplete publication with an idempotent retry; no
// rollback write is attempted because a second failure could leave both stores
// split again.
//
// The two writes are not atomic: the SDK exposes one host call per option
// (../pursae/sdk/go/wpgo/api.go:82) and no multi-option transaction, so this
// ordering plus the recorded binding is the strongest guarantee available.
var (
	errStudioWrite = errors.New("studio state could not be saved")
	errStudioState = errors.New("studio state could not be encoded")
	errCoreWrite   = errors.New("core state could not be saved")
)

// studioPending reports whether publishing would write the Studio option.
// rev is the binding of the core publication that is (or is about to be) live.
//
// A publish writes the Studio option when the draft differs from the live copy,
// or when the recorded binding does not match (a half-written publication, an
// rc.4 option without a binding, or a live copy that outlived a withdrawal).
// An existing live copy is always rewritten from the current draft, never
// revived as-is, so a stale copy cannot silently reappear after a publish.
func studioPending(st studio.State, rev string) bool {
	if st.Live == nil {
		return studio.Changed(st.Draft, studio.DefaultSections()) || st.CoreRev != ""
	}
	return studio.Changed(st.Draft, *st.Live) || st.CoreRev != rev
}

// studioPendingFor is studioPending against the stored core publication.
func studioPendingFor(st studio.State, live *config.Config, site string) bool {
	return studioPending(st, studioBindingFor(live, site))
}

// publishOrder performs the ordered writes through update. It is split out so a
// test can inject a writer that fails on the first or the second call.
func publishOrder(core config.State, st studio.State, writeCore, writeStudio bool, update func(string, any) error) error {
	// Pre-flight the Studio value before the first write: Encode proves the stored
	// bytes stay within the option budget, and a value that cannot be stored must
	// not leave a half publish behind (core written, Studio rejected).
	if writeStudio {
		if _, err := studio.Encode(st); err != nil {
			return errors.Join(errStudioState, err)
		}
	}
	if writeCore {
		if err := update(settingsKey, core); err != nil {
			return errors.Join(errCoreWrite, err)
		}
	}
	if !writeStudio {
		return nil
	}
	if err := update(studio.OptionKey, st); err != nil {
		return errors.Join(errStudioWrite, err)
	}
	return nil
}
