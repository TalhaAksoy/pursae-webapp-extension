# RC.5 phase 2 — harness port map

The shell changed from eleven sections in three groups (Build · Promote · Manage)
to five destinations (Overview · App · Screenshots · Installation · Share &
Promote). No rc.4 section was deleted: every section still renders, inside the
destination that now owns it, at a stable `#panel-<name>` anchor. Every harness
keeps the intent of its rc.4 check; this file records what changed and why.

Legend: **old** → **new** (file: check).

## tests/admin-browser.mjs (first-run + publication workflow)

| rc.4 check | RC.5 check |
| --- | --- |
| "three group destinations + the Manage secondary nav + shared preview" | "five destinations and the global action bar": five `.pwa-destination` buttons, `#pwa-status-pill`, `#pwa-actionbar`. The shared install preview now lives in the App editor column (`#pwa-editor-preview` → `#pwa-app-preview`), not beside every section. |
| navigation helper posts a numeric `pwa_tab` and waits for `input[name=pwa_step]` | the helper opens the panel deep link (`?step=N`), then asserts BOTH `data-pwa-dest` and the panel anchor exist. The historical value must keep landing on the owning destination (blueprint §2). |
| "first-time setup bar + collapsed advanced + language select" | split: the stepper is asserted on the Overview (`?step=0`, "Step 1 of 3"), the language select and collapsed `Advanced` on the App screen. The wizard no longer renders on the identity tab. |
| "Discard changes" button (`.pwa-discard`) with a confirmation dialog | the in-page dirty dialog (`dialog.pwa-dialog`): Save draft / Discard / Stay. Discard posts `pwa_action=navigate` and writes nothing; the check reopens App and asserts the stored name is unchanged. |
| "switching tabs saves the draft" (numeric `pwa_tab` submit) | a destination click with unsaved edits opens the dialog; choosing **Save draft** stores the rendered panels and then switches screens (`Draft saved.` + new destination). |
| publish with `button[value=publish]` (immediate) | first publication is the last first-run stage (`&setup=3`, one `Publish app`); later publications open the review sheet and publish only after `publish_confirm`. Both paths are checked. |
| install label preview on the Installation tab (`#pwa-install-preview` there) | the label is saved on Installation and verified in the App preview column (the only place the shared simulation is rendered now). |
| Overview readiness/publish check via the Publish tab | Overview readiness rows (`.pwa-readiness`) + the global publish action. |
| — (new) | the generated icon is also checked in the maskable preview (`.pwa-mask-preview img`), because one source image must preview both shapes (§2/§5). |

## tests/studio-visual-browser.mjs (section captures, axe, public surfaces)

| rc.4 check | RC.5 check |
| --- | --- |
| 11 sections × 1440/390 with no overflow/clip | unchanged: each section is still reached by `?step=N`; the capture now shows the destination shell + the panel. Two new elements were added to the visually-hidden allow list by using the existing `.pwa-sr-only` class (segmented-control `legend`). |
| `publish()` clicked Publish on the Publish tab | `publish()` opens the action bar's Publish, then confirms in the review sheet (or publishes directly from first-run stage 3). |
| validation error state on the Publish tab | the blocking errors are rendered in the review sheet (`#pwa-review .pwa-alert.pwa-error`), which is where the same `validationList` output lives now. |
| dashboard live-check result (`[data-pwa-live-result]`) | unchanged selector: the readiness row carries it; the live check itself is inside the Overview's Diagnostics disclosure. |
| everything else (lazy per-section assets, empty states, public banner/dialog/landing/RTL/TR) | unchanged — the public surfaces are untouched in this phase. |

## tests/live.py (rc.2 fixture workflow)

| rc.4 check | RC.5 check |
| --- | --- |
| publish success text "Your Web App configuration has been published." | "Your app is published." (the success panel copy). The legacy `pwa_action=publish` + `pwa_step=5` request still publishes directly, so the script's form posts stay valid. |

## Go tests

| rc.4 test | RC.5 test |
| --- | --- |
| `TestParseTabMapsEveryDeepLink`, `TestGroupNavigationRendersEverySection`, `TestDashboardGroupSwitchingKeepsTheFormContract` | replaced by `admin_nav_test.go`: a table over every rc.4 value (`?step=0…10`, every named alias, every group name, `?tab=`/`?section=`) asserting destination + panel anchor + active destination; plus `?destination=`, `navTarget`, per-destination panel rendering and the Share feature switch. |
| designer/screenshot/promotion panel tests counted `.pwa-group`/`.pwa-tab` | they assert the five destinations, the active destination and the panel anchor instead; the section content assertions are unchanged. |
| `TestRedesignKeepsModesAndEscapesDraft` expected the setup bar on step 1 and a "Discard changes" button | setup is asserted on the Overview (step 0); the managed view is asserted through the action bar (`data-save-draft`) and the locked app id. |
| `TestLiveCheckPanelAndButtonHaveDistinctIDs` expected the Publish sub-nav link | the readiness "Check now" control carries `aria-controls="pwa-live-check-panel"`; the ids are still unique. |
| `TestIdentityHelpExplainsDomainChange` | unchanged text requirement: the domain-change help lives in the App screen's `Advanced` disclosure. |
| — (new) | `admin_shell_test.go`: action-bar state table (every state + priority), "Step N of 3" by construction, first-run stage content, App save does not reset other screens, Overview offers no action for a missing resource, publish needs confirmation, discard navigation writes nothing. |
| — (new) | `tests/admin-shell.test.mjs`: dirty tracking, dialog choices, pill state precedence (pure functions from `assets/js/admin-shell.js`). |

## Genuinely obsolete assertions (with reason)

1. **"three group pills" / "the active group's secondary nav"** — the blueprint
   removes the second navigation tier. Replaced by five destinations + panel
   anchors; the content assertions stay.
2. **`.pwa-discard` button visible on each section** — replaced by the in-page
   dialog (blueprint §4: Save draft / Discard / Stay on tab change) and by
   `pwa_action=navigate`, which is covered instead.
3. **per-section "Save draft"/"Review & publish" footers** — removed by design
   ("Remove every per-section Save draft / Review & publish footer"); every
   assertion that used them now uses the global action bar, so no workflow
   coverage was lost.
4. **"Step N of 5" progress bar on steps 1-5** — the wizard was replaced by three
   first-run stages; the old numbering was the bug being fixed.

Everything else in the rc.4 harnesses was ported, not deleted.
