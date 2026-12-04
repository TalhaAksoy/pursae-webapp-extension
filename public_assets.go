package main

// Phase 8b (F2): server-rendered stylesheets for the Studio public surfaces.
//
// Before this file the landing page and the QR code shipped no stylesheet of
// their own: install.js noticed the server-rendered markup and inserted
// landing.css/qr.css afterwards. On a cold cache that meant the markup painted
// unstyled and was re-laid out when the stylesheet arrived (CLS 0.088 median /
// 0.185 max on an all-on `/`, docs/studio/perf/README.md). A shortcode cannot
// enqueue an asset (Pursae has no per-request conditional enqueue), but it can
// emit the same `<link>` tag the host would emit for it: content:html allows
// literal markup and the CSP (`style-src 'self'`) allows a same-origin
// stylesheet.
//
// The tag is written immediately before the markup it styles and at most once
// per page render. The guard is reset by the wp_head filter, which runs once per
// front-end page before any content is rendered. install.js keeps its lazy
// insertion as a no-duplicate fallback: it looks for the same marker attribute
// and returns early when the server already emitted the tag (a builder/editor
// render without wp_head, or a theme that renders content before the head).

import (
	_ "embed"
	"encoding/json"
	"html"
	"net/url"
)

// pluginManifest is the packaged plugin.json. Only the version is read: Pursae
// serves a package asset as
//
//	/wp-content/plugins/<slug>/assets/<file>?ver=<plugin version>
//
// (pursae/internal/server/plugins_host.go, pluginAssetURL), so the server-side
// tag must carry exactly the same cache-buster as the tags the host emits for
// install.js and install.css. Embedding the packaged manifest keeps the version
// in its single declared place (plugin.json) instead of a second copy in Go.
//
//go:embed plugin.json
var pluginManifest []byte

// pluginVersion is the "version" field of the packaged plugin.json, or "" when
// the manifest cannot be read (then the URL is emitted without a cache-buster
// rather than with a wrong one).
func pluginVersion() string {
	var manifest struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(pluginManifest, &manifest); err != nil {
		return ""
	}
	return manifest.Version
}

// pluginAssetURL builds the URL Pursae serves one packaged asset from.
func pluginAssetURL(src string) string {
	target := "/wp-content/plugins/" + slug + "/assets/" + src
	if version := pluginVersion(); version != "" {
		target += "?ver=" + url.QueryEscape(version)
	}
	return target
}

// emittedPublicStyles records the Studio stylesheets already written in the
// current page render. The wasm module instance outlives one request, so this
// guard must be reset for every page (see resetPublicStyles).
var emittedPublicStyles = map[string]bool{}

// resetPublicStyles starts a new page render. It is called from the wp_head
// filter, which the host runs once per front-end page before the content.
func resetPublicStyles() { emittedPublicStyles = map[string]bool{} }

// publicStyleTag returns the stylesheet tag for one Studio sheet, or "" when it
// was already emitted for this page. marker is the attribute install.js looks
// for, so the lazy fallback never inserts a second copy.
func publicStyleTag(file, marker string) string {
	if emittedPublicStyles[file] {
		return ""
	}
	emittedPublicStyles[file] = true
	return `<link rel="stylesheet" href="` + html.EscapeString(pluginAssetURL("css/"+file)) + `" ` + marker + `>` + "\n"
}
