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

The browser live check enforces the same rule independently
(`assets/js/admin-live-check.js`, `imageQuery`): an image URL from the published snapshot is
requested only when its origin is the site origin, its path starts with the snapshot uploads
prefix and its query is either absent or exactly `?v=<same pattern>`. Anything else is
reported without a request, exactly like the other rejected image cases.

The admin media picker applies the same rule at both places that accept a Media Library URL, so a
versioned URL can actually be selected: `assets/js/admin.js` (`safeMediaURL`/`mediaPath`, which
now keeps `?v=` instead of rejecting or stripping it) and `assets/js/admin-experience.js`
(`imagePath`, used for the live preview). Both still require the page's own origin and the
`/wp-content/uploads/` prefix, and reject fragments and every other parameter.

## Tests

- `internal/config`: `TestUploadMediaVersionQuery` (37 table cases: plain, `?v=123`, base 36,
  allowed alphabet, JPEG; multiple parameters, unknown/signed/token parameters, empty value,
  bare `?`, encoded value/key, uppercase key, space, over-long value, `;` separator, external
  origin, scheme mismatch, protocol-relative, `javascript:`, `data:`, credentials, traversal,
  encoded traversal, fragment, backslash, SVG, no extension) and
  `TestMediaVersionSurvivesNormalizeAndBuild` (the version reaches the manifest `src` and does
  not hide the declared type). The pre-existing rejection list in
  `TestUnsafeInputs` is unchanged — its `?auth=token` case stays rejected, so no existing case
  needed the new allowance.
- `tests/live-check.test.mjs`: "a Media Library file version is accepted on image URLs and
  nothing more is" asserts the accepted/rejected query list, that a versioned icon is really
  requested (never stripped), and that a tampered parameter is rejected without any request.
- The two admin picker scripts have no offline harness (they need the Media REST API and a real
  DOM), so their change is only syntax-checked; the browser test (`tests/admin-browser.mjs`)
  would have to be run against a rebuilt package on a fixture (not run for this change).

## Not verified

- No production Media Library file replacement was performed on a live site; the evidence is
  the core source above, not a captured HTTP transcript from a real replacement.
- Whether a future core release keeps base 36 for `newMediaVersion` is unknown. The accepted
  pattern is deliberately wider than base 36 (but still 1–40 characters of
  letters/digits/dot/underscore/dash) so a format change does not break published
  configurations, while none of the rejected parameter families become acceptable.
- Private uploads (`media_private.go`) return a different, signed admin URL; such URLs are
  outside the public uploads contract and are rejected by the plugin, unchanged.
