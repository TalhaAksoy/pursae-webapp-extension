# RC.5 UX blueprint — binding design for the product overhaul

Status: binding for RC.5 implementation phases. Author: reviewer (Claude), from the
owner's product feedback (RC.5 spec §3, §16), the rc.4 "before" captures
(`.build/before-rc4-069/screens/`, Pursae 0.6.9) and two verified feasibility spikes
(§9). Where an implementation discovers that something here is impossible, it must
say so with evidence and propose the closest working alternative — never silently drop it.

**Principle: the simplest path is the most obvious path. Feature count never sets
interface complexity.** Every screen answers, in order: *what is this for* (one
sentence), *what is its state*, *what is the one next action*. Everything else is
behind progressive disclosure.

---

## 1. Problems seen in rc.4 (reproduced on 0.6.9, not only reported)

- Eleven sections in three groups (Build / Promote / Manage) — split by
  implementation, not by goal.
- First-time setup bar reads "Step 7 of 5", "Step 8 of 5" (`admin_ui.go:310`).
- Screenshot designer: six stacked fieldsets (~2,600 px tall at 1440 px), canvas in
  the right column with ~1,200 px of empty space below it; export, saved designs
  and undo far from the canvas; three "Advanced options" disclosures.
- Landing page: four permanently empty "Highlight" rows with ↑ ↓ × buttons, an empty
  FAQ row shown before any FAQ is wanted, a full-paragraph implementation
  explanation, a QR checkbox saying the QR generator is "a later release" (it
  ships), verification block at the very bottom.
- Dashboard: readiness list + Modules list repeat the same information; "Download QR"
  offered when no QR exists; seven outlined-blue buttons compete.
- Previews are isolated components on grey rectangles — top banner, bottom banner
  and bottom sheet look identical.

Owner screenshots (real site on Pursae 0.6.9 with other plugins active — multi-language,
custom fields, headless, SEO; private copies in `.build/owner-feedback-rc4/owner-1..8.png`,
not committed because the repository is public) additionally show:

- Install experience colour fields: every colour pair (picker + hex) has a red
  border and a stray red "/" under it although the values (#FFFFFF, #181818, #184DAB)
  are valid (owner-4). Reproduce with a published design + these colours; find the
  cause (invalid-state CSS, an error element rendering a separator, host plugin CSS) and fix it.
- Landing draft preview: the app name heading and the "Screenshots" heading are
  near-black on the dark template background — unreadable (owner-5).
- Installation preview: the screenshot is a ~90 px wide thumbnail inside a large card,
  with a 1/4 pager (owner-1, -3, -8).
- Dashboard says "Your app is installable" in Optional enhancements — an overclaim
  from configuration alone — and offers "Download QR" while the QR module is Off (owner-8).
- Long implementation paragraphs on the QR, banner and landing screens (owner-5..7);
  banner placement list as full-width radio rows with identical icons (owner-7).

## 2. Information architecture

Primary navigation (one row of tabs under the page title; no second tier of group pills):

| Destination | Purpose (shown under the title, one sentence) | Contains (rc.4 steps) |
| --- | --- | --- |
| **Overview** | "Your app at a glance." | 0 Dashboard, 5 Publish/live check (folded into readiness + global bar) |
| **App** | "Name, icon and how your app looks." | 1 Identity, 2 Branding, app-behaviour parts of 4 (display mode, orientation, start page) |
| **Screenshots** | "Pictures of your site shown when people install." | 3 Screenshots, 7 Screenshot designer |
| **Installation** | "How visitors install your app." | install-button parts of 4, 6 Install experience |
| **Share & Promote** | "Optional ways to bring visitors to your app." | 8 Landing → *App download page*, 9 QR code, 10 Install promotion → *Install banner* |

TR labels: Genel bakış · Uygulama · Ekran görüntüleri · Kurulum · Paylaş ve tanıt.

- **Compatibility:** every historical `?step=N`, `?tab=N|name`, `?section=` and the
  `pwa_tab`/`pwa_step` form fields keep working and land on the destination that now
  owns that content, scrolled/focused to the matching panel (`#panel-<name>`).
  Stored option shapes do not change for the redesign. Form field names stay the
  same wherever the field still exists, so the server parsers and rc.4 harness
  assertions stay valid; a merged screen submits the fields of all the rc.4 steps it
  contains (server: parse every step a screen owns — never reset a field that the
  screen did not render).
- **Share & Promote** is one destination with a segmented sub-switch
  `Download page · QR code · Install banner` (URL `?tab=share&feature=qr`); its
  landing view is a three-row summary (each row: icon, name, one-sentence benefit,
  On/Off state, contextual action).
- **Advanced**: every screen has at most one `Advanced` disclosure at the end of its
  controls column, closed by default, holding developer settings (App: id, scope,
  start URL override, categories, shortcuts, orientation, display override, language
  tag, dir; Installation: individual colours, radius, alignment, layout overrides;
  QR: error correction, quiet zone; Banner: custom delays, path rules, frequency caps,
  session/cooldown). Diagnostics (live check, manifest JSON, cache purge) live in a
  disclosure on Overview.

## 3. Page shell and visual system

**Use Pursae's own admin look** (see the 0.6.9 Dashboard): white surfaces on the
admin wash, 1px `#dcdcde` borders, 12px card radius, the admin accent
(`var(--wp-admin-theme-color)`), soft tinted icon tiles, pill-shaped primary buttons.

- Spacing scale 4 / 8 / 12 / 16 / 24 / 32 px only. Body 14px/1.5, secondary text
  13px muted, section title 15px 600, screen title 20px 600. No paragraph longer than
  two lines in the primary UI; implementation explanations go to the guides.
- **Buttons:** exactly one primary (filled accent) per view = the action bar's main
  action or the screen's single next step. Secondary = neutral (white, grey border,
  ink text). Tertiary = text button. Stop using outlined-accent buttons as the
  default style. Destructive = text button in red, always confirmed.
- **Controls:** segmented controls for 2–4 short choices (never full-width radio
  rows); toggles for on/off; visual cards only where the choice is visual
  (templates, placements); selects for long lists.
- **Lists of optional items** (benefits, highlights, FAQ, shortcuts): show only the
  filled items + an `Add …` text button. Never render empty placeholder rows.
- **Editor layout** (App, Installation, Share & Promote features): two columns at
  ≥1024 px — controls column 420–480 px, preview column fills the rest and is
  `position: sticky` (top = admin bar + tabs + action bar) with
  `max-height: calc(100vh - offset)`; the preview never leaves the viewport while
  controls scroll. <1024 px: single column, preview becomes a `Preview` button that
  opens a full-screen sheet.
- **Dark appearance:** honour `prefers-color-scheme` / Pursae admin colour scheme via
  CSS custom properties; contrast ≥ 4.5:1 for text in both.
- Icons: inline SVG (no icon font, no external request), 16/20px, `aria-hidden`.

## 4. Global action bar

One bar, sticky at the top of the content area under the tabs, on every screen:

`[status pill]  ·  last published 3 Dec 14:02            [Preview ▾] [Save draft] [Publish changes]`

- Status pill (single source of truth, text + colour, never colour alone):
  `Unsaved changes` (client dirty-tracking) · `Draft saved` · `Unpublished changes`
  (draft ≠ live, server-computed for core AND Studio) · `Published` · `Publication
  incomplete — Retry` (the RC.5 §18 A/B binding mismatch) · `Publish failed`.
- `Publish changes` is the only primary button; it opens a compact review sheet
  (what will change, validation results, blocking errors with links to the field) →
  Confirm. Never publishes on navigation.
- Remove every per-section `Save draft` / `Review & publish` footer.
- Dirty tracking: navigating tabs with unsaved changes shows an in-page dialog
  (Save draft / Discard / Stay) and `beforeunload` for full unloads. Tab switches
  that submit the form (rc.4 `pwa_tab`) save the draft explicitly and say so.
- Editing the draft vs viewing live: Preview menu = `Preview draft on site` /
  `View published site`. The pill makes the draft/live state unambiguous.

## 5. First-run setup (≤ 3 stages, replaces the 5-step wizard)

Shown when no app has ever been published (rc.4 first-run condition). A slim stepper
`1 Create your app · 2 Screenshots (optional) · 3 Preview & publish`. Fix the
"Step N of 5" bug by construction.

1. **Create your app** — prefilled from the site: name (blogname), short name
   (derived, ≤12 chars suggestion), description (blogdescription), icon (site
   icon/logo if set), theme colour (theme.json/customizer accent when readable,
   else Pursae accent), language (site locale), start page = home. One "App icon"
   drop zone: one ≥512 px source image → the browser resizes to the required sizes
   (192, 512, maskable with safe-zone preview) and uploads them through the existing
   core media REST path. No manifest terms visible; `Advanced` closed.
2. **Screenshots (optional)** — the three acquisition actions (§6) + `Skip for now`.
   A one-line note: "Screenshots make the install window richer on Android and
   desktop."
3. **Preview & publish** — icon/name/description/screenshots summary, mobile and
   desktop install *simulations* (labelled "Simulation — your browser's real window
   may differ"), validation list, one `Publish app` button. After publishing: a
   success panel with "Visit website" and the optional features list (Overview §7).

Measure: time-to-publish on a prepared fixture with a scripted run AND with fresh
reviewer agents (report both, agent ≠ human).

## 6. Screenshots destination

Default view: segmented `Mobile | Desktop`, a gallery grid of the screenshots in
manifest order (drag to reorder + keyboard ↑/↓ buttons revealed on focus/hover,
remove, replace, `Edit design`), counters "3 of 8 shown by browsers", web.dev
constraint problems shown per card in plain words ("Too narrow — at least 320 px").
One primary `Add screenshots` button → menu: **Capture from my website** ·
**Media Library** · **Upload images** (also paste from clipboard and drop).
Originals are never modified.

### 6.1 Capture from my website (verified feasible — spikes on Chromium 158, Pursae 0.6.9)

Verified facts: public pages send `frame-ancestors 'self'` + `X-Frame-Options:
SAMEORIGIN`, so the admin can frame same-site pages; an `<iframe credentialless>`
loads the page **as an anonymous visitor** (no cookies, no admin bar) and stays
same-origin script-accessible; `getDisplayMedia({preferCurrentTab:true})` +
`track.restrictTo(await RestrictionTarget.fromElement(iframe))` (Element Capture)
yields exactly the iframe pixels at the iframe's CSS size (390×844 observed) once
the iframe forms a stacking context (`isolation:isolate`); without it Chromium
refuses ("Element is not eligible"). Default constraints scale to CSS px even at
DPR 2 — request `width/height` = CSS size × devicePixelRatio and verify.

Workspace (full-width focused mode, Esc/`Done` returns to the gallery):
- Top bar: page picker (Pursae pages via authenticated `wp/v2/pages` + URL field,
  same-origin only, refuse `/wp-admin`, `/wp-login`, URLs with credentials/tokens),
  Reload, viewport presets `Mobile 390×844 · Mobile 360×800 · Tablet 768×1024 ·
  Desktop 1440×900 · Desktop 1280×720`, `Visitor view` (credentialless) vs
  `Signed-in view` toggle (default visitor; signed-in clearly badged), output target
  `Mobile screenshots | Desktop screenshots`.
- Centre: the iframe at the exact preset CSS size, scaled-to-fit with a visible
  "Shown at 62 %" note (capture is always at 100 %). The user scrolls/navigates
  inside it; navigation that leaves the site is blocked and explained.
- `Capture` → the browser's own share prompt (real user activation; we never
  pretend it is silent) → one frame → tracks stopped immediately → review panel with
  the frozen frame, `Select area` (drag rectangle; keyboard: arrows move, Shift+arrows
  resize, numeric fields in Advanced), crop handles, `Retake`, `Add to Mobile/Desktop`
  (uploads via core media REST only after this explicit click), `Capture another`
  keeps the workspace open.
- Capability ladder (feature-detect, label which one is active):
  1. Element Capture (`RestrictionTarget`) — exact element pixels.
  2. Region Capture (`CropTarget`) — crop to the iframe's bounding box.
  3. Plain tab/window capture (Firefox, Safari where available) — the user picks the
     tab; we crop by the iframe rect × scale, then show the region tool so the user
     can correct it.
  4. No `getDisplayMedia` or not a secure context (plain-http admin): the button
     reads "Capture needs HTTPS — upload or paste a screenshot instead" and the
     workspace offers upload/paste with the viewport preset as the target size hint.
  Permission denied / cancelled → calm inline message, nothing uploaded.
- Never: server-side URL fetching, a screenshot service, DOM-to-canvas rendering
  claims, auto-upload, capture without the browser prompt.

### 6.2 Design editor (optional `Edit design`)

Focused workspace that fits the viewport (no page scroll at ≥1024×700):
- Top toolbar: Back, Undo, Redo, Zoom (fit / 100 %), output size, `Use in my app`
  (primary), overflow menu (Download image, Save to Media Library, Duplicate,
  Delete, Batch…).
- Left rail (240 px): this form factor's screenshots + **template thumbnails rendered
  with the user's own screenshot** through the real canvas renderer at thumbnail
  scale: Original, Minimal, Device frame, Feature highlight, Split, Full bleed.
- Centre: canvas fit to available height; click selects object (background,
  screenshot, headline, frame); drag moves the screenshot, corner handles resize,
  double-click enters crop.
- Right inspector (300 px): only the selected object's controls (text → typography;
  screenshot → crop/scale/position/fit; background → colour/gradient; frame →
  radius/shadow/device; export → size/format/JPEG quality). Numeric fields behind
  `Advanced` inside the inspector.
- `Use in my app` = export → upload to Media Library → add to the draft screenshot
  list, one progress line with per-step status and a Retry that resumes from the
  failed step; never publishes; originals and published screenshots untouched on
  failure. Batch and undo/redo from rc.4 are kept.

## 7. Overview

- Header card: app icon (64 px), app name, site address, status pill, last published,
  pending-changes line; actions `Edit app` (secondary), `Preview installation`
  (secondary), `Visit website` (tertiary/external).
- Readiness (three rows, honest): **Configuration** valid/invalid (server) ·
  **Public manifest** verified/not checked/failed (live check result, with
  `Check now`) · **Browser installation** "Not verified here — test on a device"
  unless a result is recorded. Never say "installable" from config alone.
- **Optional features** — one compact list (replaces Modules + Optional
  enhancements): Custom installation · App download page · QR code · Install banner.
  Each row: icon tile, name, one-sentence benefit, real state (Off / Draft / On /
  Needs attention + reason), contextual actions (`Set up` / `Edit` / `Preview` /
  `Turn off`). Actions that need a resource that does not exist are not shown
  (no `Download QR` without a published QR).
- `Diagnostics` disclosure: live check, manifest JSON, cache purge, publication
  details, unpublish (destructive, confirmed).

## 8. Site Preview (shared component, mandatory for all promotional features)

- Frame: same-origin page in an iframe at the chosen viewport (Mobile 390×844,
  Tablet 768×1024, Desktop 1440×900), scaled-to-fit, device chrome minimal; page
  picker + URL field (same-origin, validated), Reload, Light/Dark (sets
  `color-scheme` on the framed document where the theme supports it, otherwise the
  toggle only affects the component and says so), `Draft | Published` switch,
  `Open larger` (full-screen sheet).
- Visitor view by default (`credentialless`, Chromium); where unsupported, load
  normally, hide the admin bar inside the frame with injected CSS and badge it
  "Signed-in view".
- **Draft rendering without exposing drafts:** the admin page (already holding the
  draft) renders the component into the framed document from the admin side: inject
  the plugin's public CSS (`<link>` to the shipped asset URL) and call the real
  public renderer functions with the frame's `document`/`window` (or inject the
  public scripts as non-parser-inserted elements, which the page CSP's
  `strict-dynamic` permits — verify) together with a draft island object passed in
  memory. Nothing is stored, no route is added, no anonymous request ever sees the
  draft. `Published` mode simply shows the page as served.
- Mode labels on the frame, always visible: `Your site · draft preview`,
  `Your site · published`, `Simulation of the browser's install window`.
  A simulated native window must never look like a verified result.
- Fallback when framing fails (theme/CDN sends `DENY`): say so, offer `Open in new
  tab` (published only) and a component-only preview labelled
  "Component preview — not your live page".
- Admin-only code: Site Preview, capture and editor JS load only on the screens that
  use them; zero bytes added to visitor pages.

## 9. Installation (merges Installation + Install experience)

Title question: **How should visitors install your app?** Two large choice cards
with small visual examples:
- **Browser installation** (Recommended) — "Visitors use their browser's own install
  window. It shows your icon, name, description and screenshots."
- **Custom installation window** — "Show a branded window first. Helps on browsers
  whose install window has no screenshots."
(= `design.enabled` false/true; no new stored field.)

Custom selected → Template gallery (real rendered thumbnails), Appearance
(Automatic / Light / Dark segmented), Button text, Show screenshots toggle,
Benefits (`Add benefit`). Advanced: individual colours, radius, alignment, layout
overrides. Template-specific settings are visible only for the selected template.
Fix: colour inputs showing red outlines/stray "/" with valid values (find the
CSS/validation cause; do not just hide errors).

**Where the install button appears** (both modes): explain in one line; options
`Install banner` (links to Share & Promote), `Add to a page` (page picker → preview
of the page with the button → explicit `Add button to page` confirm → appends the
shortcode through authenticated REST; never edits without that confirm; never
removes anything), `Editor block` (how-to), `Copy shortcode` `[pursae_web_app_install]`.
Install button label/size/style controls live here.

Preview: Site Preview with Mobile/Desktop and Light/Dark; Custom mode shows the
real dialog over the real page; Browser mode shows the labelled native-window
simulation.

## 10. Share & Promote

### App download page (`landing`)
One-line purpose: "A page on your site where visitors learn about your app and
install it — e.g. `https://example.com/app`." Small facts row: Optional · a normal
page on your site · shareable · QR codes can point to it · no app store needed.
Flow: toggle → address (`/app` default, availability checked via authenticated
`wp/v2/pages?slug=`) → template cards → preview (Site Preview of that page, or the
real landing renderer inside the site frame) → `Create page` (explicit confirm;
creates a draft page containing the block/shortcode) / `Connect existing page`.
Lifecycle state line, one of: Not created · Draft page (→ `Open page editor`,
`Publish page` with confirm if REST allows) · Published (URL, Visit, Copy link,
Share QR) · Missing/deleted · Address used by another page · Page lacks the app
component · Feature off. Never overwrite a page. Customize disclosure: headline,
intro, long description, highlights (`Add highlight`), FAQ (`Add question`),
support link. Fix the dark-heading contrast in preview AND public render: landing
CSS must set its own text colours (scoped, `color` + `background` on the component
root and headings) so host theme heading colours cannot make text unreadable;
verify on Twenty Twenty-Five (0.6.9 block theme) and an aggressive-CSS test theme.
Remove the "QR generator is a later release" text.

### QR code
Title "Create a QR code for your app", sentence "People scan it with their phone to
open your website or app download page." Left: Destination (My website / My app
download page — only offered as recommended when verified published — / Another
page on my site), Style (colours with contrast guard, rounded/square), App icon
toggle. Right: large real scannable QR (draft, labelled "Draft — not on your site
yet"), destination URL in full, `Download PNG`, `Download SVG`, `Copy link`. Draft
QR is generated without publishing (server-rendered draft preview refreshed via a
background draft save, or an equivalent admin-only path) and is always decodable
(same `qr.Verified` gate). Separate section "Show this QR code on my website": On
the app download page / Inside a page (page picker + confirmed insert) / Editor
block / Shortcode `[pursae_web_app_qr]`, with a context preview; one line: "Creating
a QR code does not put it on your site by itself." Advanced: error correction, quiet
zone, size.

### Install banner (`promotion`)
"Invite visitors to install your app while they browse." Controls: Enable toggle
(off by default) · Placement as visual cards with mini website wireframes showing
WHERE: Top of site · Bottom of site · Floating corner button · Inline card in a
page · Mobile bottom sheet · When to show (presets: After a few seconds / After a few
pages / On a return visit / Only when the browser can install — each mapped onto
existing rule fields; conservative default) · Message. Advanced: custom delays, path
rules (keep sensitive-path exclusions; payment/auth/recovery paths excludable),
frequency caps, session/cooldown. Preview: the banner inside the Site Preview at
its real position; buttons `Show banner`, `Dismiss`, `Details`, `Install
(simulated)`, `Manual steps`; never calls the real `prompt()` from admin.

## 11. Public components

Install dialog, landing page, banners and QR block share one public token set
(font inherit, spacing, radius, buttons, focus ring) with scoped colours on their
roots; screenshots sized by aspect ratio; ≥44 px touch targets; safe-area insets;
modal max sizes; Esc/outside-click/close-button dismissal. Verify on Twenty
Twenty-Five and a test theme with aggressive global CSS (`h1,h2,h3{color:#111}`,
`button{all:unset}`, `img{width:100%}`, dark `body` background). No global overrides
of site styles. Public weight vs rc.4 measured, not assumed.

## 12. Copy rules (EN / TR)

Plain words, no manifest jargon in primary UI. Vocabulary: Screenshots → Ekran
görüntüleri; App download page → Uygulama indirme sayfası; Install banner → Kurulum
banner'ı; Preview on site → Sitede önizle; Capture from my website → Siteden ekran
görüntüsü al; Use in my app → Uygulamamda kullan; Publish changes → Değişiklikleri
yayınla; Save draft → Taslağı kaydet; Custom installation window → Özel kurulum
penceresi; Browser installation → Tarayıcı ile kurulum.
