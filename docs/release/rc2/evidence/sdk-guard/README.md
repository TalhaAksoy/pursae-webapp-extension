# SDK-guard negative runs

`make build` (and therefore `make package` and `make verify-beta`) runs
`scripts/check-sdk.sh` first. These runs prove the guard **fails** instead of
silently building against the wrong SDK. They were executed in a scratch copy of
this tree (`/tmp/plugtest`) with a local clone of the SDK (`/tmp/sdkfix/sdk`) so
the real checkout was never modified.

| Log | Situation | Result |
| --- | --- | --- |
| `0-control-correct-sdk.log` | pinned commit, clean tree, `go.work` correct | builds (exit 0) |
| `1-dirty-sdk.log` | one untracked file in the SDK checkout | refused (exit 2) |
| `2-wrong-commit.log` | one extra commit on top of the pin | refused (exit 2) |
| `3-missing-directory.log` | `PURSAE_SOURCE=/tmp/does-not-exist` | refused (exit 2) |
| `4-go-work-points-elsewhere.log` | `go.work` uses a different SDK clone | refused (exit 2) |
| `5-missing-go-work-lint.log` | no `go.work`, `make lint` | refused, says run `make bootstrap` |
| `6-missing-go-work-test.log` | no `go.work`, `make test` | refused, says run `make bootstrap` |

Each log contains the exact command, the full output and the make exit code.
These are deliberate negative runs, so they live in this subdirectory:
`scripts/report_tests.py` only reads `*.result.json` at the top of the evidence
directory, and no waiver is involved.
