# Package-overwrite negative runs

`make package` builds into `.build/repro/dist/` first and then decides whether it
may replace `dist/pursae-web-app-<version>.zip` (`scripts/pack.sh`). These runs
prove it never replaces a candidate silently. Executed in the scratch copy
`/tmp/plugtest` (the real `dist/` was not used).

| Log | Situation | Result |
| --- | --- | --- |
| `0-first-build.log` | no existing ZIP | written (exit 0) |
| `1-identical-bytes-keep-file.log` | existing ZIP, identical bytes | kept, "unchanged" (exit 0) |
| `2-different-bytes-refused.log` | existing ZIP, one byte-different README | **refused**, exit 2, new build left in `.build/` |
| `3-force-replaces.log` | same as above with `FORCE=1` | replaced deliberately (exit 0) |
| `4-read-only-artifact-refused.log` | existing ZIP is read-only (as a preserved release artifact) | **refused** even with `FORCE=1` (exit 2) |

`make verify-beta` goes through the same path (`$(MAKE) package verify`), so it
cannot overwrite a candidate either.
