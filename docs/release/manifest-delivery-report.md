# Manifest delivery and live verification

## Original defect

Reproduced on stock Pursae v0.6.6 with real Pursae Cache: publish succeeded and `/wp-json/pursae-web-app/v1/manifest` returned 200, while a warmed homepage served `X-Wpgo-Cache: hit` with **no** `rel="manifest"` link. The administrator saw only a generic cache note. After a cache flush the same URL returned exactly one link.

## Implemented check

The Publish tab renders a snapshot of the **published** configuration only (not the draft): the trusted configured site origin/path, expected manifest URL, uploads prefix, withdrawal state and the exact expected manifest. The browser then performs anonymous same-origin GETs with `credentials:'omit'`, `cache:'default'` and `redirect:'error'` — no new permission, no server-side fetch, no arbitrary URL input. rc.2 adds a second pass over the same page and manifest URLs with `cache:'no-cache'` (revalidation, still no cache-buster query) so a stale browser copy and a stale server-side copy are reported separately; this report describes the rc.1 pass that was measured.

- Public HTML is parsed in an inert detached template, `rel` tokens are split, `<base href>` is honoured, and the link must resolve exactly to the expected manifest URL (including query).
- The endpoint is fetched separately even when HTML is stale, so "endpoint works" and "visitors are linked" are never conflated.
- JSON is parsed and compared structurally with the published manifest (identity, name, description, start, scope, icons, screenshots, labels and other owned fields).
- Images come only from the published snapshot, must resolve under that site's `/wp-content/uploads/`, and are checked for HTTP status, image MIME, magic bytes, PNG IHDR/JPEG SOF dimensions, declared size, count/byte limits and optional decode.
- Withdrawal distinguishes a clean 404 from a cached page/old manifest still linked.
- Errors are textual, translated and actionable; the panel labels browser/Pursae/proxy caching and never claims native installation.

## Verification

| Scenario | Result |
| --- | --- |
| Clean public HTML + matching manifest + 4 images | Pass |
| HTML has no link while endpoint is 200 | **Failed row**, endpoint still checked |
| Duplicate link; foreign/different link | Distinct failure |
| Manifest name or scope differs from published | Field-specific failure |
| Malformed JSON, 404, 500 | Graceful failure |
| Icon/screenshot 404, wrong bytes, wrong real dimensions | Exact row identifies image |
| Unexpected redirect | Refused and reported |
| Oversized page, timeout | Bounded and reported; no crash |
| Withdrawn app, clean page + 404 | Pass, no warnings |
| Withdrawn app with cached old link + old manifest | Both stale signals reported |
| Independent proxy caches A, publish B, cached A | Detects A while B is published |
| Purge host + proxy through same public URL | Passes with B |
| Real Pursae Cache warm before publish | Detects missing public link; same URL recovers after flush |

Evidence: `evidence/final-matrix.jsonl` (23 real HTTPS/Chromium proxy cases), `evidence/final-stock-cache.jsonl` (3 real Pursae Cache cases), `tests/live-check.test.mjs` (22 offline unit tests, including lookalike MIME rejection). A full TLS proxy simulation is not proof of behaviour in every commercial CDN.

## Remaining limitation

Pursae v0.6.6 exposes no host API for a Wasm plugin to purge the page cache. Publication therefore cannot guarantee immediate delivery to a visitor with an older cached page; the live check detects it and instructs the owner to purge Pursae Cache and any proxy/CDN cache. Automatic invalidation would require an approved core change; no broad permission or security bypass was added.
