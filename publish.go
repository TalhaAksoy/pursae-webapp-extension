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
//  2. the Studio state is written second and only when its draft differs from
//     its live copy, so an untouched Studio never causes a second write and the
//     rc.2 publish path stays a single UpdateOption call.
//
// Why core first: if the second write fails, the public site still serves a
// complete, valid app with the *previous* published Studio state (the failed
// write left the stored Studio value untouched). Writing Studio first would
// publish a new banner/dialog against an old manifest on the same failure,
// which is the more visible inconsistency. A failed Studio write is reported to
// the administrator as a publish that needs a retry; no rollback write is
// attempted because a second failure could leave both stores split again.
var (
	errStudioWrite = errors.New("studio state could not be saved")
	errStudioState = errors.New("studio state could not be encoded")
	errCoreWrite   = errors.New("core state could not be saved")
)

// studioPending reports whether publishing would change the Studio live copy.
// An untouched Studio (draft == defaults, never published) stays a no-op so
// rc.2 sites never get a second option written for no reason.
func studioPending(st studio.State) bool {
	if st.Live == nil {
		return studio.Changed(st.Draft, studio.DefaultSections())
	}
	return studio.Changed(st.Draft, *st.Live)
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
