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

## RC.5 phase 3 — Installation merge, Site Preview and the shell fixes

Phase 3 changed the Installation destination, added the shared Site Preview and
fixed the reviewer's R1–R6 findings. Every ported check keeps its intent; this
section records what moved and where the coverage now lives.

### tests/rc5-shell-browser.mjs (extended, same file)

| check | RC.5 change |
| --- | --- |
| dark appearance was captured, not measured | captured **and** run through axe for Overview, App, Installation and Share (`colorScheme: 'dark'` context). This is the check that catches R1 (dark tokens on the host's light admin background). |
| — (new) | **R2**: each `.pwa-feature` row is one compact row; the state pill and the contextual action share a line, the action label is `Set up` for Off and `Edit` otherwise, and the row is ≤ 80 px tall. |
| — (new) | **R3**: the App behaviour control is a 2×2 grid with no orphan line at 1440/1024/390 and never overflows its column. |
| — (new) | **R4**: the install preview panel fills its sticky column, the device frame fills the panel and the screenshot is ≥ 200 px wide. |
| — (new) | **R5**: at 390/320 the destination row is one row (scrollable, active tab in view), the action bar is one row with the overflow menu, and the publication date is not an orphan line. |
| — (new) | **R6**: exactly one state pill; with nothing pending the primary action is a disabled `Publish changes` with `aria-describedby="pwa-publish-reason"` ("No changes to publish"). |
| the first-run screenshots stage was never exercised | the flow now uploads one real mobile screenshot through the media group before publishing, so the App preview is measured with real content. |
| `< 1024px` preview sheet opened from the desktop Preview menu | below 782 px the secondary actions live in the overflow menu (R5), so the sheet is opened from there. |
| the overflow detector flagged the horizontal destination row | elements inside a horizontal scroll container (or an overlay) are excluded; the layout check keeps its meaning. |

### tests/rc5-installation-browser.mjs (new)

The merged Installation screen and the shared Site Preview had no coverage
before. This harness owns: the two choice cards ↔ `design.enabled` mapping, the
six real template thumbnails, the credentialless visitor view, the draft
component rendered in the framed document (with an anonymous control request
proving no draft is ever served), Published mode, the exact viewport presets,
Light/Dark, "Open larger", blocked off-site navigation, the confirmed
"Add to a page" flow (no write before the confirm, duplicate refused), the colour
fields with the owner-reported values, admin-only asset loading and dark axe.

### tests/studio-designer-browser.mjs (ported to the merged screen)

The phase-7 designer harness targeted the pre-merge "Install experience" screen.
It now drives the merged Installation destination: the preview it asserts on is
the Site Preview's component view (opened through the new **Component preview**
button, the blueprint §8 fallback), the Advanced disclosure is opened first, and
benefits are created through `Add benefit` because empty rows are no longer
rendered. Two behavioural expectations changed with the redesign:

1. the save notice is the shell's `Draft saved.` and a refused save reports in
   the screen's own alert (`#panel-installation .pwa-alert.pwa-error`);
2. publishing goes through the action bar's review sheet, like every other
   screen.

New assertions: a **rejected** save keeps every submitted value in the form
(this caught a server bug: the rejected candidate was thrown away, so the next
save posted defaults and the design was lost silently — fixed in
`admin_dest.go`).

### Go / Node tests

| check | RC.5 change |
| --- | --- |
| designer colour fields had no test | `TestColourFieldsHaveNoErrorWhenValuesAreValid` is the fail-before test for the owner's owner-4.png bug (the empty EN/TR messages were joined into a stray `" / "` and marked the field invalid). |
| — (new) | `TestInstallationModeMapsToDesignEnabled`, `TestInstallationScreenCoversTheBlueprintContract`, `TestOverviewFeatureRowsAreCompactAndHonest`, `TestFeatureActionLabelMatchesTheState`, `TestFeatureOffOnlyDisablesTheDraft`, `TestNothingPendingShowsExactlyOneState`, `TestReadinessNeverClaimsVerifiedInstallation`, `TestRejectedInstallationSaveKeepsTheSubmittedValues`, `TestSitePreviewAssetsAreAdminOnly`. |
| — (new) | `tests/preview-lib.test.mjs`: same-origin URL rule (other origin, credentials, `/wp-admin`, `/wp-login`, subdirectory installs), scaled-to-fit factor, the three mode labels, the add-to-page safety rule (needs a confirmation, refuses a duplicate, appends once) and the colour validator. |
| the shell test did not pin the state list | `R6` case: the pill state list is the single source (no `up-to-date`, no `manual`) and a failed/incomplete publication is never hidden by editor state. |

### Genuinely obsolete in this phase

1. **`#pwa-design-surface` as the primary preview** — the merged screen has ONE
   preview (the Site Preview). The component view is still rendered and is
   reachable through the "Component preview" button, so the designer harness
   keeps every template/colour assertion.
2. **"Simulated browser prompt" placeholder block** — replaced by the labelled
   native-window simulation in Browser installation mode, which the new harness
   checks by name.
3. **The fixed four benefit rows** — empty rows are no longer rendered; `Add
   benefit` creates them, so the reorder/remove checks add rows first.

## RC.5 phase 4 — Screenshots destination, capture and the focused editor

Phase 4 rebuilt the Screenshots destination (gallery + capture workspace + design
editor) and compacted the shared Site Preview toolbar (P1) and fixed its bezel
clipping (P2). The stored shape and every rc.4 field name are unchanged, so the
existing harnesses keep their intent; what moved is recorded here.

### tests/rc5-screenshots-browser.mjs (new — the phase's primary evidence)

Owns, on a real Chromium through the browser's own share prompt:

| check | what it proves |
| --- | --- |
| empty gallery | one compact bar, one sentence, the three acquisition cards, the "0 of 8 shown by browsers" counter |
| Add menu | one primary → Capture from my website · Media Library · Upload images; Esc closes |
| stored card | real thumbnail, label, size + MIME, plain-language problems, manifest order |
| reorder | keyboard Move down **and** a drag of the handle change the stored order (same `mobile_N_*` fields) |
| remove | confirmation dialog, only the draft entry removed, the original file still 200 |
| capture workspace | focused mode, iframe exactly 390×844, `isolation:isolate`, scale note, **Element Capture** label, no page scroll |
| visitor view | credentialless frame: no admin bar, no cookies |
| real capture | exactly 390×844 of the **page** at DPR 1 (left-edge sample rejects the admin sidebar), one frame, every track `ended`, no open stream |
| DPR 2 | the request is 780×1688 (CSS × DPR); Element Capture measures 390×844 CSS px and the panel reports the real size (see the deviation in the phase report) |
| region | keyboard move + Shift-resize, numeric fields agree; a drag is validated before upload with the rule in plain words, Add stays disabled and "Use the suggested area" fixes it |
| add to Mobile | exactly one media POST, and only after the click; the captured crop lands in the draft; nothing is published |
| denied permission | calm inline message, no capture, no upload, no draft change (emulated with a rejecting `getDisplayMedia`) |
| insecure context | "Capture needs HTTPS — upload or paste a screenshot instead" + upload/paste, mode detected as `unavailable/insecure` (emulated `isSecureContext=false`) |
| editor | 240 px rail with six template thumbnails rendered from the user's own screenshot, 300 px inspector showing only the selected object, no page scroll at 1440×900 and 1024×700 |
| templates | Original, Pure, Device, Feature, Split, Full bleed apply through the same renderer |
| Use in my app | export → upload → add, never publishes; an injected upload failure stops the progress line at the failed step and **Retry resumes there** (export is not repeated) |
| axe | gallery and editor, light and dark |
| captures | gallery + capture workspace at 1920/1440/1280/1024/768/390/320 |

### tests/studio-screenshot-browser.mjs (ported to the focused editor)

The rc.4 harness drove the designer inline on `&step=7`. The editor is now a
focused workspace opened by a gallery card's **Edit design**, its secondary
operations live in the toolbar overflow, and templates are visual cards:

| rc.4 check | phase-4 check |
| --- | --- |
| open `&step=7`, designer visible | open `&tab=screenshots`, ensure one screenshot, click **Edit design**, wait for the workspace + bitmap |
| "the designer renders controls, preview and an empty saved list" | the workspace has a rail, canvas, inspector, six template cards and the saved-design list (same intent) |
| `page.check('#pwa_shot_template_x')` | `page.click('[data-pwa-template="x"]')` (rendered with the user's screenshot) |
| `#pwa-shot-export` click → exported state | `PursaeShotDesigner.export()` — the export **step** of the one primary ("Use in my app"); the same Blob is measured |
| `#pwa-shot-download` / `-upload` / `-add` clicks | the same ids inside the toolbar overflow (opened first); the add submit is `#pwa-shot-add-submit` |
| `#pwa-shot-*` numeric fields | the same fields, in the inspector panel of their object (screenshot/headline/background/frame/export) |
| draft save via `[data-save-draft]` | the editor's own "Save draft" in the overflow (the focused workspace covers the global bar) — the same `pwa_action=save` submit |
| "a local file asks to be re-selected" | the design style round-trips and the source is the gallery screenshot the editor was opened from; the stored list never contains image bytes |
| public page loads exactly `install.css`/`install.js` | no editor/capture/gallery asset loads publicly; the public set is the documented `install`/`studio` bundle |
| all other assertions (invalid inputs, presets, gradients, templates × presets, undo/redo, keyboard, upload failure, 403, batch, cancel, batch retry, 320px layout) | unchanged in intent; the last one measures page-level sideways scrolling instead of a container's `scrollWidth` (the component preview contains a carousel by design) |

### tests/studio-designer-browser.mjs / tests/rc5-installation-browser.mjs (Site Preview P1/P2)

| rc.4/phase-3 check | phase-4 check |
| --- | --- |
| Scheme/state/Open larger/Component preview were visible buttons | they live in the Site Preview overflow menu (`[data-pwa-preview-menu]`), which the harness opens first — the documented consequence of the one-row toolbar |
| page picker `<select>` + address field | one address combobox (`<input list>` + `<datalist>`) |
| — (new, P2) | in the 390×844 frame the draft dialog's box is inside the frame viewport and the scaled iframe is not clipped by the device bezel (measured) |
| — (new) | the 360×800 capture preset is a real 360 px viewport with no horizontal overflow and no clipped frame |
| public "no Studio island" (anonymous) | published Studio content is public by design; the check asserts the **draft** marker is absent |
| "draft design leaked into the island" | a unique per-run marker proves the draft is not public (the fixture may already have a published design) |

### Go / Node

| check | change |
| --- | --- |
| `TestScreenshotDesignerTabRendersShellAndPayload` expected the old static buttons | now pins the workspace shell (`#pwa-shot-rail`, `#pwa-shot-templates`), the add contract (`#pwa-shot-add-submit`, `pwa_shot_items`) and the no-JS notice |
| — (new) | `tests/shot-lib.test.mjs`: capability ladder (element/region/tab/unavailable, insecure, missing `getDisplayMedia`), constraints (CSS × DPR), stream guard (stop on success/cancel/error/unload, double stop, malformed streams), region maths (drag, keyboard move/resize + clamping, numeric, DPR), mode-3 rect × scale crop, web.dev validation + crop suggestion, gallery reorder model, "Use in my app" step machine incl. resume after a failure at each step |
| — (new) | `tests/screenshot-layout.test.mjs`: `cropTransform` (the editor's double-click crop) keeps the stored shape |

### Genuinely obsolete in this phase

1. **The rc.2 fixed-slot media groups on the Screenshots destination** — replaced
   by the gallery. The groups still render in the first-run stage 2, where they
   belong, and the first-run harness is unchanged.
2. **`#pwa-shot-export` as a separate primary** — the owner's "three separate
   export operations" become one **Use in my app** (export → upload → add);
   Download and Save to Media Library stay in the overflow.
3. **The old designer's six stacked fieldsets** — replaced by object selection in
   a 300 px inspector; the same stored fields.

### Not ported (stated gap)

`tests/release/regression-audit-rc3.mjs` is ported for its editor entry point, the
object inspectors and the overflow menu; **D1 and D5 pass**, while **D6** (batch
retry) does not reach its success state in this fixture and needs further porting.
The behaviour D6 protects (all-or-nothing batch add + retry that resumes) is
covered by `tests/studio-screenshot-browser.mjs` checks 33–35 on both host
versions, and the renderer/export/batch code is unchanged.

## RC.5 phase 5 — Share & Promote, public components and the carried-over polish

Phase 5 rebuilt the three Share & Promote feature screens (two-column editor with
the shared Site Preview, a compact Off card, the real lifecycle states, the
confirmed page actions, the draft QR and the placement/timing cards), hardened
the public components against hostile theme CSS, and fixed the reviewer's E1–E4.
Every earlier check kept its intent; this section records what moved and what
new evidence covers it.

### tests/rc5-share-browser.mjs (new — the phase's primary evidence, 0.6.9 and 0.6.6)

| check | what it proves |
| --- | --- |
| three-row summary | one compact row per feature (≤ 80 px) with the real state, `Off` + `Set up` on a fresh site, and `Edit` otherwise |
| compact Off card | an off feature renders no settings, and `Set up` opens the editor without writing anything |
| fallback before download | the QR fallback for an unpublished destination is a real element placed *before* the download buttons in the DOM |
| landing lifecycle | confirmed `Create page` (no write before the confirm, exactly one draft page through core REST), the offered confirmed `Publish page` path, then the browser-verified `Published` state and an HTTP 200 page that contains the component |
| QR draft | the draft code is generated without publishing; the downloaded PNG **and** SVG→PNG both decode with `zbarimg` to exactly the landing URL; the draft is not on the public page |
| banner | five distinct placement wireframes, the timing preset stored as the rule fields (delay 3 / 2 page views), and the banner measured at the bottom of the framed page; simulated Install makes zero prompt calls |
| anonymous context | a fresh anonymous context sees neither the draft marker nor a draft QR |
| public components | Twenty Twenty-Five and the blueprint §11 aggressive-CSS fixture, light and dark, 390 and 1440: axe contrast, no horizontal clipping, ≥ 44 px targets, the install dialog opens and Esc dismisses it |
| bytes | public asset transfer sizes recorded in the report |

### Ported expectations (same intent, new DOM)

| rc.4 / phase 4 check | phase-5 change |
| --- | --- |
| promotion `#pwa-promotion-previews` with five stages | the five *placement cards* plus ONE framed preview in the Site Preview (`studio-banner-browser.mjs` now asserts the wireframes, the framed message and that switching placement re-renders the banner) |
| `#pwa_qr_target` `<select>` | destination radio cards; `setQR` checks the radio |
| landing customization always visible | the `Customize` disclosure is opened first, and highlights/FAQ rows are created with `Add highlight` / `Add question` (empty placeholder rows no longer exist) |
| "Landing page draft saved" alert | the shell reports `Draft saved.` / the landing-specific save is now the same draft save path |
| publish clicked once | every publication goes through the review sheet; the studio harnesses confirm it, and the regression audit's `publish()` does the same |
| design mode was `#pwa_design_enabled` | the two Installation mode cards (`#pwa-install-mode input[name=design_enabled]`); the banner harness sets colours in custom mode and switches back |
| install button preview stage | unchanged (Installation), but the Site Preview payload key is `studio_css`, which the shared script now accepts |

### Go / Node tests

| check | new/changed |
| --- | --- |
| — (new) | `admin_share_test.go`: the landing lifecycle across off / not-created / draft / published / turned-off-in-draft, the QR fallback lifecycle, the promotion lifecycle, the timing-preset ↔ rule-field mapping (and `formPromotion` applying it), five distinct placement wireframes, the Site Preview on every Share feature, and the compact Off card + `share_setup:` (no write) |
| — (new) | `tests/share-lib.test.mjs`: the landing outcome (the phase-1 rule), the refined `Published → Missing/deleted / Page lacks the app component` mapping, address availability, the timing table parity and the fallback sentence |
| `TestAdminQRSelectsTheStoredTarget`, `TestQRTabExplainsTheLandingDestinationCheck` | ported to the radio cards and the new fallback wording; they still pin "the stored choice is the selected one" and "the fallback is explained before download" |
| `TestLandingAdminTab…`, `TestPromotionTab…`, `TestAdminQRTab…` | ported strings: lifecycle line, `Add highlight`, `Add question`, `Connect existing page`, placement cards, draft QR island (asserts `qr.Verified` on the draft SVG) |

### Public-component fixes found by the new harness (fail-before evidence)

`studio.css` used `opacity: 0.85 / 0.72` for secondary text. On a white banner
that composited to 3.89:1 (`Install via your browser`) and 3.03:1
(`Don't show again`), both below 4.5:1. The opacity was removed and those lines
inherit the (validated) text colour. The harness now scans every public surface
(landing, QR block, banner, install dialog) on both themes, light and dark, and
reports the axe violations it found before the fix.

### The reviewer's E1–E4

| item | fix | evidence |
| --- | --- | --- |
| E1 rail path overflow | the rail card shows the file name and keeps the full upload path in `title`; the line is ellipsized | `editor-headline-1440.png`, `editor-1440-dark.png` |
| E2 inspector numbering / wrapped tabs | section titles lost the `1.`–`5.` numbering and the five object tabs are one row of icon tabs with accessible names | same captures |
| E3 capture review width | the review is a centred 1180 px grid with a centred frozen frame and a 320–400 px controls column; the canvas uses the real column width | `capture-review-1440.png` |
| E4 D6 batch retry | the overflow menu is closed before the inspector is touched and the saved design is opened by a DOM click; the retry then reaches "Screenshots added to the draft in batch order" with a net +2 | `regression-audit-rc3.mjs` D6 on 0.6.9 (full audit: 17 checks) |

### Not ported / remaining gap (stated)

`tests/studio-screenshot-browser.mjs` still fails at its **add-to-draft** step on
this fixture: the click navigates back to the gallery and no notice is rendered,
while the same behaviour passes in `rc5-screenshots-browser.mjs` checks 22–23
(“Use in my app” export→upload→add) and in the phase-4 captures. The Add control
is likely blocked by a nested form in the focused editor; it is not a regression
of the stored shape (the draft list and the manifest are unchanged). This is the
only earlier harness that does not yet pass.

## RC.5 phase 6 — the reviewer's S1–S5, the §18 audit items and the final evidence set

This phase fixed the five findings from the phase-5 review (S1–S5), worked the
remaining RC.5 §18 audit items (E concurrency, F browser installation behaviour,
G maintainability, H documentation and CI) and wired every RC.5 harness into the
one evidence runner. Nothing here changes a stored shape except the two new QR
fields (`qr.target = "page"`, `qr.page_path`), which are additive and documented
for rollback.

### S1 — one download group on the QR screen

| Before | After |
| --- | --- |
| Two download groups: the draft group (PNG/SVG/Copy link) and a second published group (SVG, PNG size, PNG, Copy link, Copy image) | The draft group is the only download UI. The published code is one line of status ("Your site shows: <URL> · Level M"); a single compact **Download published code** menu appears **only when the published pattern differs from the draft** |

Tests: `TestQRPublishedCodeIsOneLineUnlessItDiffers` (equal → no second group;
differing → exactly one menu with the ids), `TestAdminQRTabRendersPreviewAndPublishedPanel`
(equal case now asserts the absence of the published group) and
`tests/studio-qr-browser.mjs` (ported: the equal case downloads from the draft
group; a changed draft colour produces the one menu, whose 512/1024 PNG and SVG
decode to the published URL).

### S2 — Share & Promote structure

| Before | After |
| --- | --- |
| The three-row summary was repeated above every feature editor | The summary is the Share **landing view** only (`?tab=share`, no feature); a feature screen starts with the sub-switch |
| Purpose/facts sat on the page background, outside a card | Share & Promote renders inside the same `pwa-panel` card as every other destination, so the sub-switch, purpose, facts and editor share one padding edge |
| A blue outline surrounded the whole section | The panel is a scroll target, not a control: its focus ring is suppressed (`[id^="panel-"]:focus{outline:none}`). Chrome treats script focus as `:focus-visible`, which is why the old `:not(:focus-visible)` rule did not help |

The landing view needed a real URL shape: `?tab=share` / `pwa_tab=share` /
`?destination=share` open the summary (`shareLandingRequest`), while `?step=8`,
`?tab=landing`, `?feature=qr`, `?tab=share:qr` and every other historical value
still open the feature they name. `parseFeature`'s first-feature fallback no
longer applies to Share.

Tests: `TestShareFeatureScreensStartWithTheSubSwitch` (summary only on the
landing view, sub-switch before purpose on all three features, one panel card, the
CSS rule pinned), the ported `TestNavTargetPrefersTheClickedDestination` /
`TestEveryRc4ValueMapsToADestinationAndPanel` cases, and the screenshots in
`.build/rc5-p6/screens/` at 1440 and 390.

### S3 — every simulate button leaves a visible result in the frame

`site-preview.js`'s `simulate()` now puts the **real designed install window**
over the framed page for `Details` and `Install (simulated)` (the same element a
visitor gets, built by the same renderer), expands the banner's own manual steps
when the custom window is off, hides the banner plus an in-frame note for
`Dismiss`, and labels every result as a simulation in the frame. The framed
page's own promotion handlers are intercepted for the draft surface, so a click
inside the frame can never open a real prompt from the admin. The two dead
`.pwa-promo-preview-*` outline rules were removed.

Tests: `tests/rc5-share-browser.mjs` (a frame-state probe after every button:
banner visible/hidden, the simulated window's height and label, the note, and
`promptCalls === 0`; plus a designed-window check after the custom installation
is published).

### S4 — the Add-to-draft dead end (root cause of the earlier harness failure)

The suspected nested form does not exist: the page has exactly one `<form>` and
`#pwa-shot-add-submit.form` is that form. The real chain was:

1. The harness resets the draft screenshots and then adds the **first** Media
   Library image, which is the landscape 1280×720 one, to the **Mobile** group
   (the gallery adds to the active tab).
2. It then exports a 720×1280 design and clicks **Add to draft**: the web.dev
   one-shape rule refuses it — correctly.
3. The refusal was only written into `#pwa-shot-add-status`, which lived *after*
   the whole focused-editor layout, outside the visible area; and the message's
   own advice ("choose the other group") pointed at a `hidden` select. From the
   user's side the button did nothing.

Fixes: the target group is a **visible** labelled control (`Save to`), the add
status is inside the visible centre column, a refused add is repeated in the
visible status line, and a group mismatch focuses the group control. The harness
now picks a portrait image deliberately and asserts the visible group control.

Tests: `TestEditorTargetGroupAndAddRefusalAreVisible` (fail-before: the group
select was `hidden` and the status sat after the inspector),
`tests/studio-screenshot-browser.mjs` (now passes on both Pursae versions).

### S5 — "Another page on my site"

`qr.target = "page"` + `qr.page_path` (same-site path), with a page picker
(authenticated `wp/v2/pages`) and a typed path as the no-JS source of truth. The
server encodes only a path that passes the shared rule; an invalid path is a field
error and **no** code, never a silent home fallback. The Publish live check now
covers this destination too (anonymous GET, 200, final URL equals the expected
one; the landing target additionally needs its component marker) and blocks that
form's publish control until it passes.

Rollback: `TestRC4RollbackWithAPageTargetNeverRendersABrokenQR` freezes the rc.4
QR struct, enum and resolver and pins the three directions (rc.4 decodes and keeps
the artifact, an rc.4 republish resolves to the address its own UI shows, an rc.4
rewrite drops `page_path` and rc.5 then reports the field). See
`docs/release/upgrade-and-rollback.md#qr-page-destination`.

### E, F, G, H

* **E (concurrency).** `concurrency_test.go` covers two tabs, two administrators,
  simultaneous requests (through the new write-time re-read), core and Studio
  saves, a publication during a media upload or a screenshot export, and an
  unpublish during a concurrent save. `docs/security.md` states what the guard is
  and is not; nothing claims compare-and-swap.
* **F (browser installation).** `tests/install.test.mjs` adds: prompt() inside the
  gesture, one-shot prompt, several entry points sharing one event, honest
  installed detection, the custom dialog not blocking the native path, and a
  capability-first platform table (iOS Safari, Android Chrome, Samsung Internet,
  Firefox, Edge, desktop, in-app browsers) in `install-help.js`.
* **G (maintainability).** Removed the dead `shareSummary`, the phase-6 per-stage
  promotion preview (and its duplicate payload attribute and renderer preload),
  and the CSS of the replaced rc.4 layouts. `assets/js/admin-promotion.js` is 109
  lines (from 206); the promotion screen no longer requests `renderer.js` twice.
  The Site Preview's lazy renderer request was broken by that removal and is now
  resolved from the script's own captured URL.
* **H (documentation, CI, evidence).** The guides were rewritten for the new
  destinations; the new link checker (`tests/link-check.test.mjs`) validates every
  relative link and anchor under `docs/**` and `readme.md`; `.github/workflows/ci.yml`
  pins action commit SHAs and runs gofmt/vet/race/node, a wasm build, a package
  signed with a disposable in-job key, `plugin verify` and the reproducibility
  check; `scripts/ci-sdk.sh` mirrors `make bootstrap`; and
  `scripts/run-studio-evidence.sh` now runs the RC.5 harnesses
  (`run-rc5-p3.sh`, `run-rc5-p4.sh`, `run-rc5-p5.sh`) and the regression audit in
  addition to phases 2–7 and the rc.2 harnesses.
