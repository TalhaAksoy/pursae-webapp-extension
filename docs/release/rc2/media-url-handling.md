# Media URLs and the cache-version query (`?v=`)

Scope: how the plugin validates icon and screenshot URLs after Task 8, and why it now
accepts exactly one query parameter. Evidence is from the Pursae core tree at `../pursae`
(read-only) and from this plugin's `internal/config/config.go`.

## Investigation result

**Pursae's Media Library does serve and return image URLs with a version query.** The
parameter is `v`, it is the only one, and its value is a base-36 millisecond timestamp.

| Finding | Evidence (`../pursae`) |
| --- | --- |
| Every attachment URL is built by `uploadURL`, which appends `?v=<file version>` when the file has a version | `internal/server/media.go:188-203` (`u += "?v=" + v`) |
| The version is looked up per uploads path; an empty version means "no query" | `internal/server/media_replace.go:94-100` |
| A version is stored on every file replacement or re-crop (`meta file_version`) | `internal/server/media_replace.go:34-36, :38-41`, `:521` |
| The value format is exactly `strconv.FormatInt(time.Now().UnixMilli(), 36)` — lowercase base 36, currently 8 characters | `internal/server/media_replace.go:264-265` |
| The Media Library screen shows this URL to the administrator, so it is what a picker can store | `internal/server/admin_media.go:175` (`FileURL: s.uploadURL(...)`) |
| Serving side: a request whose `v` does **not** match the current version is answered `public, no-cache`; a matching one is `immutable` | `internal/server/media_front.go:23-39` |
| The reason for the parameter: uploads are cached as immutable, so a changed file needs a URL of its own | `internal/server/media_replace.go:34-36` |

The other query-bearing URL in the core is the image service
`/cdn-img/<path>?w=&h=&fit=&q=&fm=&s=` (`internal/server/gocdn_img.go:30`). It is a different
path outside `/wp-content/uploads/`, so the plugin's path prefix check already rejects it; it
is not a Media Library URL and is not accepted.

### Consequence for the plugin

Because a real, single, well-formed version parameter exists, the "no such parameter" branch
of the task (a distinct `image_query` error message) does **not** apply: unknown query strings
keep their existing generic rejection instead of gaining a new error code. The task's first
branch is implemented instead.

## What the plugin accepts now

`config.Upload` (`internal/config/config.go`) accepts either no query at all, or exactly one
`v` parameter whose raw value matches `^[A-Za-z0-9._-]{1,40}$`:

- the check runs on `u.RawQuery`, never on the decoded form, so `%76=1` or `%31` cannot be
  decoded into an accepted name or value;
- the parameter appears once (`v=1&v=2` fails), the name is case-sensitive (`V=1` fails),
  a bare `?` (`ForceQuery`) and an empty value fail;
- the version is **kept** in the normalized URL — stripping it would point at a different
  version of the file — while everything else about the URL is normalized as before
  (path-only output, escaped path, no fragment, no credentials);
- `config.MIME` ignores `?`/`#` before reading the extension, so a versioned `.png` still
  yields `image/png` in the manifest.

Everything else is still rejected with the same codes as before: multiple or unknown
parameters (`?auth=token`, `?X-Amz-Signature=…`, `?token=…`), duplicated `v`, external
origins, protocol-relative URLs, `javascript:`/`data:`, credentials in the URL, fragments,
path traversal, encoded `%2f`, backslashes and non-PNG/JPEG files. An external origin keeps
its distinct `invalid_image_origin` code.

### One shared rule for the browser and the server

The admin UI no longer re-implements the rule in three places. `assets/js/media-url.js` is the
single browser validator, created from the site layout the server renders on
`#pwa-admin-screen` (`data-pwa-home`, `data-pwa-uploads`, `data-pwa-rest`):

| Consumer | Before | Now |
| --- | --- | --- |
| `assets/js/admin.js` (picker, upload, icon generation) | hard-coded `/wp-content/uploads/`, `/wp-json/wp/v2/media`, `/wp-admin/admin-ajax` | `media.upload()`, `media.rest`, `media.adminAjax('rest-nonce')` |
| `assets/js/admin-experience.js` (live preview) | hard-coded `/wp-content/uploads/` | `media.upload()` |
| `assets/js/admin-live-check.js` (published-snapshot image check) | own query regex + `pathname.startsWith(uploads)` | `media.upload()` |

`admin_ui.go` (`layoutFor`) derives the layout from the configured site URL with the same
prefix rule as the live check, so an install at `https://host/sub` gets
`/sub/wp-content/uploads/` and `/sub/wp-json/wp/v2/media`. A site URL that cannot be parsed
renders empty attributes and the scripts stay in their no-JavaScript mode instead of guessing
the root.

Because the browser cannot see the decoded form the Go side works on, the script parses the
**raw** input: it refuses control characters, whitespace (raw or percent-encoded), backslashes,
`%2f`, `%00`, a bare trailing `?`, dot segments (literal or percent-encoded) and `//` before any
URL object normalizes them away. It then decodes once, applies the same segment charset as
`config.segment`, the same uploads prefix rule, the same `.png/.jpg/.jpeg` extension rule, and
returns the identical escaped path with `?v=` kept. Nothing is stripped or repaired.

One behaviour was *tightened* in Go to make the two sides agree, since a browser URL parser
strips a raw tab/newline and decodes `%20` into a space: `Upload` now rejects any decoded
whitespace or control character in the path (`unicode.IsSpace`/`unicode.IsControl`). Pursae's
own importer never produces such filenames, so no previously valid Media Library URL is lost;
the regression is pinned by `TestUploadRejectsWhitespaceAndControlCharacters`.

## Tests

The contract is one file: **`tests/fixtures/media-urls.json`** (45 vectors: accepted
root-relative/absolute/versioned/subdirectory/UTF-8/40-character-version cases and every
rejection family, including the divergent ones an independent audit found — bare `?`, `%2f`,
`%2F`, `%00`, `;`, `//`, `..`, `%2e%2e`, `.`, `%20`, raw space, `%09`, raw newline, `%23`,
`%3F`, backslash, non-image extension, wrong prefix, other origin, protocol-relative, empty).
Each vector carries `home`, `uploads`, `rest`, `input`, `accept`, `normalized` and `error`, and
the expected values are the actual output of the Go validator.

- `internal/config/media_urls_test.go` runs every vector through `config.Upload`, checks the
  normalized value is stable when re-validated, checks the vector's layout equals the prefix
  `layoutFor`/`Normalize` derive from `home`, and asserts the accepted set has not changed size
  (11 accept, 34 reject).
- `tests/media-url.test.mjs` runs the **actual module** (`assets/js/media-url.js`) through the
  same vectors, plus a broken-layout suite and the `adminAjax` prefix check. A divergence in
  either implementation fails its own suite.
- `TestAdminScreenRendersSiteLayout` / `TestAdminScreenLayoutRejectsUnusableSiteURL` pin the
  rendered `data-pwa-*` attributes for root, `/sub` and `/sub/` homes.
- `internal/config`: `TestUploadMediaVersionQuery` (37 table cases) and
  `TestMediaVersionSurvivesNormalizeAndBuild` remain unchanged; `TestUnsafeInputs` keeps its
  `?auth=token` case.
- `tests/live-check.test.mjs`: "a Media Library file version is accepted on image URLs and
  nothing more is" now loads the shared module and asserts the same accept/reject list through
  the live check's image gate.
- Browser-level: `tests/admin-browser.mjs` (picker, upload, icon generation) and
  `tests/live-check-browser.mjs` run against a rebuilt package on a disposable fixture; the
  subdirectory layout is exercised at the server boundary by the Go tests above and, where the
  fixture supports it, by an admin check (see the rc.2 test results).

## Measured on a disposable fixture

A real replacement was performed with rc.2 active: the Media Library's own
replace form was posted for `icon192.png`, the returned `source_url` carried
`?v=mx7esi4w`, that URL was selected in the Branding step, and the published
manifest contained `/wp-content/uploads/2026/12/icon192.png?v=mx7esi4w`. The
served bytes matched the uploaded file
(`evidence/upgrade-media-replace.log`), the response was
`Cache-Control: public, max-age=31536000, immutable`, and the real-engine live
check accepted the versioned image (`evidence/live-check-versioned-media.log`).

**Downgrade:** a build older than rc.2 rejects every query string, so rolling back
after such a publication leaves the older build's manifest at `503
web_app_invalid` until the images are re-saved without the version; the stored
state is not damaged. See [../upgrade-and-rollback.md](../upgrade-and-rollback.md).

## Not verified

- No production Media Library file replacement was performed on a live site (the
  evidence above is from a disposable local fixture under the same core code).
- Whether a future core release keeps base 36 for `newMediaVersion` is unknown. The accepted
  pattern is deliberately wider than base 36 (but still 1–40 characters of
  letters/digits/dot/underscore/dash) so a format change does not break published
  configurations, while none of the rejected parameter families become acceptable.
- Private uploads (`media_private.go`) return a different, signed admin URL; such URLs are
  outside the public uploads contract and are rejected by the plugin, unchanged.
