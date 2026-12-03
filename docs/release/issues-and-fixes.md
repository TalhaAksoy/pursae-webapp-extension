# Issues and fixes

| ID | Severity | Problem / root cause | Reproduction | Fix and regression | Final result |
| --- | --- | --- | --- | --- | --- |
| B-01 | P0 | Cached HTML can omit `rel="manifest"` while endpoint is 200; admin had no public verification | Publish on warm stock Pursae Cache, open normal `/`, inspect HTML | Added anonymous Publish-tab live check; real endpoint vs HTML separated; cache/withdrawal diagnostics. 23-case real Chromium/TLS matrix + 3 real-cache cases + 22 Node tests | Fixed; stale condition detected and actionable. Auto-purge remains a host limitation |
| B-02 | P1 | Concurrent admins: a stale tab could overwrite newer saved state with last-write-wins | Open two forms, save in A, submit stale B | SHA-256 saved-state revision hidden field; stale saves/publications rejected and re-rendered. Dedicated Go test + `tests/live.py --stale` | Fixed in single instance; not distributed CAS |
| B-03 | P1 | Prior reviewer: stale-form guard had no automated unit test | Remove revision guard and all release gates still passed | Added `TestStaleAdminFormDoesNotOverwriteDraft`, asserting persistence, rejection and unchanged stored state; independent re-review confirmed | Fixed |
| B-04 | P2 | axe: `aria-prohibited-attr` on icon sample container | axe-core audit of Branding | `role="group"`; all 6 pages re-audited | Fixed; 0 violations |
| B-05 | P2 | Images rejected as outside uploads were also counted as "skipped for limits" | Unit test snapshot outside uploads | Increment checked before rejection; explicit test | Fixed |
| B-06 | P2 | Lookalike MIME like `application/jsonp` passed the `startsWith('application/json')` test | Node test with `jsonp` | Exact media-type comparison; regression test | Fixed |
| B-07 | P2 | Misleading copy: publishing the current draft / unpublishing could not fix identity differences | Manual UI review | Rewrote identity guidance; publication never claimed to purge | Fixed |
| B-08 | P2 | Browser cache not named; stale results could blame Pursae Cache | Review finding | Panel and error copy name browser/Pursae/proxy caches | Fixed |
| B-09 | P2 | ui alpha.4 empty extra screenshot slots could not be removed; layout horizontal | Manual browser test | Remove always available for extra slots; stacked layout; regression in browser suite | Fixed before rc.1 |
| B-10 | P2 | Media Library picker opened OS file chooser first | Manual browser test | Library first, upload/drop inside; drag and drop preserved | Fixed before rc.1 |

Not fixed (documented): replaced media with `?v=` rejected; no-JS validation can block tab navigation; no automatic cache purge; permanent identity lock; real screen-reader/device evidence pending.
