# Web App Studio — Phase 7 (unified product experience, spec §5, §37–§39, §42–§43)

Status: implemented on `feat/web-app-studio` on top of Phases 0–6; not signed, not
released, version still `0.1.0-rc.2`. Nothing in `ARCHITECTURE.md` §10 is changed:
no new permission, the all-off public output stays byte-identical to rc.2, the
draft/publish split and every nonce/revision rule are untouched.

The phase is a product-experience pass: it groups eleven ad-hoc tabs, gives the
Manage group a real overview, compacts the Phase 6 banner, and makes the eleven
sections share one visual and interaction vocabulary. It adds no new module.

## 1. Navigation: three destinations, one secondary nav

The eleven sections keep their stable step numbers (`0`–`10`), because those are
the form contract, the revision flow and every stored deep link. Two navigation
rows are rendered instead of one:

```
Build    · Identity (1) · Branding (2) · Screenshots (3) · Screenshot designer (7) · Installation (4)
Promote  · Install experience (6) · Landing page (8) · QR code (9) · Install promotion (10)
Manage   · Dashboard (0, default) · Publish (5, also holds the live check)
```

| Old (Phase 1–6) | New group | Section | Deep link |
| --- | --- | --- | --- |
| Dashboard (0) | Manage | Dashboard | `?step=0`, `?tab=0`, `?tab=dashboard` |
| Identity (1) | Build | Identity | `?step=1`, `?tab=1`, `?tab=identity` |
| Branding (2) | Build | Branding | `?step=2`, `?tab=branding` |
| Screenshots (3) | Build | Screenshots | `?step=3`, `?tab=screenshots` |
| Installation (4) | Build | Installation | `?step=4`, `?tab=installation` |
| Publish (5) | Manage | Publish | `?step=5`, `?tab=publish` |
| Install experience (6) | Promote | Install experience | `?step=6`, `?tab=design`, `?tab=experience` |
| Screenshot designer (7) | Build | Screenshot designer | `?step=7`, `?tab=designer` |
| Landing page (8) | Promote | Landing page | `?step=8`, `?tab=landing` |
| QR code (9) | Promote | QR code | `?step=9`, `?tab=qr` |
| Install promotion (10) | Promote | Install promotion | `?step=10`, `?tab=promotion` |

* `?step=` keeps winning over `?tab=` and `?section=`; all three accept a number
  or one of the names above (`internal` file `admin_nav.go`, `parseTab`).
* Both rows are real `<button name="pwa_tab" value="…">` inside the existing
  form, with `aria-current="page"` on the destination and on the active section.
  The primary row is `Build · Promote · Manage`; the secondary row only lists the
  active group, so no section is duplicated and a screen reader does not hear the
  same eleven items twice. There is one pattern for both levels, matching what
  the six rc.2 tabs already used (native buttons, not an emulated ARIA tablist
  with hidden panels).
* A group button posts the group's default step (`Build` → 1, `Promote` → 6,
  `Manage` → 0), so switching a group uses the same field and the same
  "switching tabs saves the draft" behaviour as before. `pwa_step`,
  `pwa_revision`, `pwa_studio_revision`, `pwa_action` and every form field name
  are unchanged.
* **Installation** keeps the manifest/display-option content it always had
  (install label, categories, shortcuts, browser compatibility) and is the last
  Build section; it is not a second "Publish" surface.
* The **live check** lives where it always did: inside Publish. The Manage row
  therefore lists `Dashboard · Publish`; Publish starts with an in-section
  `Live check` jump link to `#pwa-live-check-panel`. This is honest about the
  existing information architecture instead of inventing a duplicate section.
* Lazy asset loading is unchanged: `assets/js/admin.js` still inserts the
  designer, screenshot-designer, landing, QR and promotion assets only when that
  section's element is on the page, and `admin-live-check.js` remains a global
  admin asset (it was before).

`admin_nav_test.go` pins the mapping (numbers and names), the group membership
for all eleven steps, the single active destination/section, and the
`pwa_tab`-only form contract.

## 2. Dashboard (Manage › Dashboard)

The default view of the plugin page now answers four questions, in this order:

1. **Published identity and state** — icon, name, description, origin, display
   mode, and a status pill: `Published` / `Unpublished changes pending` /
   `Not published`, with the last publication date.
2. **Native install readiness** — the existing checklist (identity, icons,
   manifest, screenshots, HTTPS, installation settings, browser gate), read from
   the published snapshot once there is one.
3. **One compact row per module** — Install experience (on/off + template),
   Screenshot gallery (`n mobile · n desktop` + the published image warnings),
   Landing page (on/off + stored path + absolute URL + "page not verified in this
   browser"), QR code (on/off + encoded target, plus the durable home-change and
   home-fallback warnings), Install promotion (on/off + placement), and Live
   verification (the last result of this browser + a link to the check). A
   disabled optional module is a neutral `Off — Set up` row with a set-up button,
   never an error. Each row carries the action the module needs: *Edit install
   design*, *Design screenshots* / *Manage gallery*, *View landing page* /
   *Landing page settings*, *Download QR* (opens the QR section's export),
   *Configure promotion*.
4. **Optional enhancements** — after the core app is published and while at
   least one module is off, a dismissible checklist links to the five modules
   (design, screenshots, landing, QR, promotion). It never blocks publishing;
   without JavaScript it simply stays visible. Dismissal is a per-browser
   `localStorage` convenience, not a site setting.
5. A `Publish changes` action appears only while core or Studio changes are
   pending; it opens the Publish tab. No vanity statistics are shown.

The first-run flow is unchanged: a fresh site still starts at the Dashboard with
`Start setup`, then Identity → Branding → Screenshots → Installation → Publish
with the same progress bar, and can be published without opening any Studio
module.

The live-check result is stored by `admin-live-check.js` in
`localStorage["pwa-studio-live-check-result-v1"]` **with the UI language**, and
the Dashboard shows it only in the same language and browser; otherwise the
neutral localized text stays. Nothing is stored on the site.

## 3. Phase 6 banner compaction

The top, bottom, sheet and inline surfaces are now one compact row built by the
same `renderPromotion`:

```
icon | name + one-line message + "Install via your browser" | Install | Details | Don't show again | ×
```

* `×` is a 44 × 44 icon button with `aria-label` and performs the new
  administrator setting **`promotion.dismiss_action`**: `page` (this page view
  only), `session` (this browser session), or `cooldown` (start the configured
  wait). Default `cooldown`; existing stored promotions normalize to it.
* The small, low-emphasis **Don't show again** text link is always visible, is
  the only persistent choice, keeps a 44 px target, and is placed before `×`.
* **Details** is a text button (no box) and still opens the designed install
  interface; **Install** is the only element that can call `prompt()`.
* Measured height (harness): **80 px at 390 px** (target ≤ 88) and ≤ 72 px at
  1280 px. On phones the row becomes two 44 px lines inside the same surface:
  identity/message, then the four controls; the decorative icon and the repeated
  "via your browser" line are hidden below 640 px, and the honest label remains
  in the opened interface and on wider screens. This is the one visible
  deviation needed to satisfy both the height target and the 44 px touch target.
* The top surface only appears after the configured delay, is dismissible,
  sits below `#wpadminbar` (offset read at show time), and never pushes or
  permanently covers the site header.
* Dismissal behaviour is now distinct per choice (previously every choice also
  started the cooldown): `page` stores nothing, `session` writes the session
  marker, `cooldown` writes `dismissedUntil`, `never` writes `never`. The
  floating placement keeps its three-choice menu; it was not part of the
  "compact row" requirement.
* Go: `studio.Promotion.DismissAction`, `PromotionDismissActions`, normalization
  and `ValidatePromotion` (`promotion.dismiss_action`); the public island carries
  it; the admin tab exposes *What the × button does* next to the device choice
  and documents the persistent link.

`tests/promotion.test.mjs` covers normalization/defaulting; the Phase 6 browser
harness was adapted (see §8) and now checks each `dismiss_action` separately.

## 4. Consistency pass

* One section header (`title + one-line description`), one spacing scale, one
  notice style (`.pwa-alert`, accent/warn/error), one action bar
  (`Save draft · Review & publish`) at the end of every Studio section. The
  promotion tab's duplicate action bar was removed — the shared bar already
  renders for it.
* Template/placement cards share one base rule set in `admin.css` (loaded on
  every admin screen). Before this phase the promotion tab borrowed the picker
  from `designer.css`, which is not loaded there, so its thumbnails, radios and
  descriptions rendered as an unstyled stack (seen in the first visual pass and
  fixed). Landing template cards now use a `minmax(260px, 1fr)` grid and a
  flexible text column, which removes the cramped three-column wrap at 1440 px.
* Empty/loading/error states: the module-off dashboard, the empty screenshot
  designer, the empty landing FAQ (only the first empty row is shown; the rest
  are revealed by *Add question* or by filling the previous row), the promotion
  "off" preview note, the live-check "not checked yet" and the shared inline
  field errors.
* Progressive disclosure: `Advanced QR options` (error-correction level, PNG
  export size, quiet zone), `Advanced timing, paths and rules` (promotion delay,
  page views, visits, cooldown, impression cap, include/exclude paths),
  `Advanced options` in the screenshot designer (scale, X/Y offsets, font size,
  padding, JPEG quality) are `<details>` disclosures. Colours, template, copy and
  the logo/close toggles stay visible. The screenshot designer's duplicated
  "2. Output size" label was reduced to the fieldset legend plus an accessible
  name on the select.
* The screenshot reorder already had keyboard `Move earlier/later` buttons next
  to drag-and-drop (rc.2); this phase keeps them, adds the same 34 px minimum
  target as the rest of the small tools, and documents the alternative in the
  title/`aria-label`. No drag-only interaction remains.

## 5. Localisation and RTL

* Every new admin string exists in EN and TR in the Go `u.l(...)`/`u.say(...)`
  calls or in the JS `t(en, tr)` catalogue; the promotion placement labels were
  the last English-only labels and are now localized. A heuristic scan of the
  admin Go templates found no literal English text or attribute left outside the
  translation helpers; the JS files use `t()` for every user-visible string
  (`admin.js`, `admin-experience.js`, `admin-landing.js`, `admin-live-check.js`,
  `admin-screenshot-designer.js`).
* Long Turkish strings are captured at 390 px (Dashboard, Install promotion,
  Identity) and pass the same "no horizontal overflow, no clipped text" check as
  the English captures. The compact banner's fixed strings ("Yükleme",
  "Ayrıntılar", "Bir daha gösterme") are measured in the Phase 6 harness.
* New CSS uses logical properties (`margin-inline`, `padding-inline`,
  `inset-inline`, `border-inline-start`, `text-align: start/end`) in
  `admin.css` and `studio.css`. An RTL smoke capture (banner + dialog, `dir=rtl`
  on `<html>`) shows the row mirroring without leaving the viewport.
* **Honest RTL gaps:** the public landing page's own dark/light surfaces are
  RTL-safe but its optional FAQ/carousel arrows were not re-audited; the admin
  screen itself is not captured in RTL (only the public surfaces are, as the
  brief asked); mixed-direction text (an English app name in a Turkish page,
  and vice versa) relies on the browser's bidi algorithm and is not forced with
  `dir="auto"` on every field; the floating placement's menu is not mirrored in
  this pass beyond its logical `inset-inline-end`.

## 6. Accessibility

* Both navigation rows are native buttons with `aria-current`, visible
  `:focus-visible` rings, 44 px targets and a logical order.
* Save/publish results: the shared `.pwa-alert` is `role=status`/`role=alert`;
  server-side page notices are mirrored into a visually hidden polite live
  region by `admin-experience.js`; the live check keeps its polite live region.
* Public touch targets: Install, Details, the persistent link and `×` are each
  ≥ 44 px in the compact row. The banner never takes focus; only the opened
  dialog focuses its primary action.
* Axe (WCAG 2 A/AA, 2.1 A/AA, 2.2 AA) reports **0 serious/critical** violations
  on all eleven admin sections at 1440 px (17 checks pass, including the lazy-asset assertion), on the light install
  dialog, and on the public banner/dialog origin (the Phase 6 harness scans every
  placement at 390 px). The promotion *previews* are now `inert` with
  `tabindex=-1` controls; before that fix axe reported `aria-hidden-focus` on the
  five preview surfaces.
* Contrast: the compact row's Details control now uses the design text colour
  instead of the accent, so a dark design does not render `#184dab` on `#101010`
  (found in the dark capture).

## 7. Visual evidence

`tests/studio-visual-browser.mjs` (new) + `tests/studio/run-phase7.sh` produce
`docs/studio/evidence/phase7/` (`studio-visual-browser.log`,
`.result.json`, `live-prerequisite.log`, `screens/` — 59 PNG captures in the
recorded run).

What it does:

* a lazy-asset assertion (no section asset on the Dashboard, only the promotion script on its section);
* all eleven sections at 1440 and 390 px (22 captures), axe on every 1440 pass;
* Dashboard, Identity (Build), Install experience (Promote) and Publish (Manage)
  at 1920, 1440, 1280, 1024, 768, 390 and 320 px (28, overlapping the first set);
* empty states (module-off dashboard, empty screenshot designer, promotion off),
  a validation-error Publish view, the published dashboard with modules on, the
  live-check result on the Dashboard, Turkish Dashboard/Promotion/Identity at
  390 px, the unpublished dashboard;
* light and dark public banner and install dialog at 390 px, light and dark
  landing page at 1440 px, and an RTL banner + dialog smoke pair;
* for every admin capture: document/screen horizontal overflow and elements with
  `overflow: hidden|clip` whose content is wider than the box. An intentional
  single-line clamp (`-webkit-line-clamp`) is reported as a clamp and excluded;
  the visually hidden live region is excluded. A single overflow or clip fails
  the run.
* public banner: measured height (≤ 88 at 390, ≤ 72 at 1280) and every primary
  control ≥ 44 px; light dialog axe scan with 0 serious/critical.

### What I saw and fixed

The first pass failed honestly, and the captures were inspected one by one:

1. The promotion placement picker rendered as an unstyled stack (thumbnails and
   text on separate lines, radios out of place) because its base CSS lived in
   the lazily-loaded `designer.css`. Fixed by moving the shared picker base into
   `admin.css`, and by making one placement card per row.
2. The promotion tab showed **two** action bars. Removed its local bar (the
   shared one already renders) and kept the same button order everywhere.
3. `#pwa-live-check` was on both the panel (new anchor target) and the button;
   `querySelector` returned the panel, and the first run replaced the panel's own
   markup (empty status, no rows). Renamed the panel to
   `pwa-live-check-panel`; a Go test now pins one id per element and the sub-nav
   anchor.
4. The dark banner's *Details* link used the accent colour (`#184dab` on
   `#101010`); it now uses the design text colour.
5. The landing page template cards wrapped into narrow columns at 1440 px; the
   grid minimum is now 260 px and the text column flexes.
6. The landing FAQ rendered eight empty questions; only the first empty row is
   shown until it is filled or *Add question* is pressed.
7. The screenshot designer printed "2. Output size" twice; the select keeps only
   an accessible name.
8. The Turkish promotion capture still showed English placement names; those
   labels are localized.
9. The phase 6 harness's compact-row and dismissal expectations were adapted;
   see §8.

Every capture was also inspected through contact sheets (1440 px and 390 px
sets) in addition to the full-size images listed above. No misalignment,
overflow, clipped label or unreadable contrast remained in the recorded run; the
honest trade-offs are listed in §5 and §9.

## 8. Regression: every runnable harness

Run on a disposable fixture from the working tree (unsigned), with PostgreSQL 17
and Chromium 158. Every harness below was executed after the final code change:

| Harness | Result |
| --- | --- |
| `make lint GO=…` | gofmt clean, `go vet ./...`, `node --check` on every JS/MJS, shell and Python syntax |
| `make test GO=…` (Go) | 184 top-level tests across 6 packages, all pass |
| `make test` (Node `tests/*.test.mjs`) | 150 pass, 0 fail |
| `tests/studio/run-phase2.sh` (designer) | 47 checks pass |
| `tests/studio/run-phase3.sh` (screenshot designer) | 39 checks pass |
| `tests/studio/run-phase4.sh` (landing) | 18 checks pass |
| `tests/studio/run-phase5.sh` (QR) | 10 checks pass |
| `tests/studio/run-phase6.sh` (banner) | **40 checks pass** (was 39 documented; the adapted run has one more assertion, the compact-row target/height check) |
| `tests/studio/run-phase7.sh` (visual pass) | 17 checks pass |
| `tests/admin-browser.mjs` (rc.2 admin flow) | 17 checks pass |
| `tests/browser.mjs` (installability) | 8 checks pass |
| `tests/live-check-browser.mjs` | 7 result rows, 8 requests, normal+fresh pass, no internal stop/cookies |
| `tests/admin-visual.mjs after` | 36 overflow checks pass |
| `tests/release/axe.mjs` | 0 violations on steps 0–6 |

### Harness changes and why

| File | Change | Reason |
| --- | --- | --- |
| `tests/admin-browser.mjs` | `step(n)` now posts `pwa_tab` through `requestSubmit` instead of clicking a `.pwa-tabs [value]` element; the first assertion checks 3 group buttons + 2 Manage sections | Only the active group's secondary nav exists now, but tab switching must still save the draft; a GET deep link would silently skip that |
| `tests/admin-browser.mjs` | same file, no other assertions changed | form fields, uploads, publish/unpublish semantics unchanged |
| `tests/studio-screenshot-browser.mjs` | opens the designer's `Advanced options` disclosures after readiness | Phase 7 moved scale/offsets/font size/padding/quality behind the disclosure |
| `tests/studio-qr-browser.mjs` | opens the QR `Advanced QR options` disclosure on the QR tab | level/export size/quiet zone moved behind it |
| `tests/studio-banner-browser.mjs` | `configure` sets `promotion_dismiss_action` and opens the Advanced disclosure; dismissal scenarios click `×` and *Don't show again* per configured action; expected dismiss kinds/height/controls updated | Phase 7 replaced the three dismiss buttons with the configured default + persistent link and compacted the row |
| `tests/release/live_matrix.mjs` | `goTab` navigates to the stable `?step=` URL | cross-group section jump while only one group's nav is rendered (this harness needs the TLS proxy and was not part of the required run) |
| `tests/studio-visual-browser.mjs` | new | Phase 7 visual pass |
| `tests/studio/run-phase7.sh` | new | builds/packs unsigned, starts the fixture, publishes, enables the modules and records evidence |

`tests/live-check-browser.mjs`, `tests/browser.mjs`, `tests/admin-visual.mjs`,
`tests/release/axe.mjs`, the Phase 2/4 harnesses and all Node/Go tests needed no
change.

## 9. Not done / limitations

* **Landing page verification on the Dashboard** is not performed server-side
  (it cannot be: no `posts:read`). The dashboard states honestly that the page is
  "not verified in this browser" and links to the Landing page, where the
  browser-side check runs.
* **Live verification "last run"** is per browser and per language, not stored on
  the site. A different browser sees the neutral text.
* **Screenshot gallery warnings** reuse the published configuration's image
  checks; they are not a second validation engine.
* The **true never-installed first-run capture** is not in the visual evidence:
  the fixture is published before the pass so the module sections and public
  surfaces can be captured. The first-run flow itself is pinned by Go tests and
  the rc.2 `admin-browser` harness (which starts unpublished), and the
  unpublished Dashboard is captured at the end of the visual pass. This is a
  coverage gap in the screenshots, not in the behaviour.
* **RTL** is a smoke capture (banner + dialog), not a full mirrored admin audit;
  see §5 for the specific gaps.
* The **floating** promotion keeps its three-choice menu and was not part of the
  compact-row redesign; it was not measured against the 88 px target.
* The public landing page still carries the theme's own comment form and footer
  (the fixture page is a normal page); the captures show the landing component,
  not a custom page template.
* Version stayed `0.1.0-rc.2` during Phase 7; Phase 8a bumped it to
  `0.1.0-rc.3` as the release step
  (ARCHITECTURE §10.9). Nothing is signed, tagged or pushed.

## 10. Reproduce

```sh
GO=$HOME/.local/opt/go1.27.4/bin/go \
PG_BIN=$HOME/.local/opt/pg17/opt/pgsql-17/bin \
AXE_SOURCE=/path/to/axe.min.js \
bash tests/studio/run-phase7.sh
```

The script builds `plugin.wasm` from the working tree, packs it **unsigned**
(`pursae plugin pack` without `-key`), starts `tests/release/fixture.sh` with
`PURSAE_DEV_UNSIGNED=1` (the two unsigned switches are set for that disposable
instance only), publishes with `tests/live.py`, creates the `/app/` landing page,
flushes the cache and records the browser run. It never signs, never touches
`dist/`, `release/` or the signing key, and removes its temporary work directory.
