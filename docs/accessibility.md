# Accessibility

Automated and harness-level checks exist for the admin and public surfaces. This
page states exactly what was exercised and what was not; it is not a WCAG
conformance claim.

## Automated (axe-core)

Run in real Chromium against a disposable Pursae fixture with `csp_mode=enforce`,
inside the browser harnesses, at the sizes noted:

| Surface | Harness | Result |
| --- | --- | --- |
| Plugin admin screen, all eleven sections at 1440 px | `tests/studio-visual-browser.mjs` (Phase 7) | **0 serious/critical** violations on every section (axe WCAG 2 A/AA, 2.1 A/AA, 2.2 AA) |
| Installation Designer admin preview, public dialog, all five templates at 390 px, dark variants | `tests/studio-designer-browser.mjs` (Phase 2) | 0 violations, 0 serious/critical |
| Landing page (templates, widths, no-JS, Turkish) | `tests/studio-landing-browser.mjs` (Phase 4) | 0 violations in the recorded run |
| Smart Install Banner, every placement at 390 px | `tests/studio-banner-browser.mjs` (Phase 6) | 0 serious/critical |
| Plugin admin steps 0–6 (7 pages; step 6 is the Installation Designer in rc.3, the last rc.2 tab is step 5) | `tests/release/axe.mjs` | 7 pages scanned, 0 failing pages in the rc.3 run |
| Public install dialog, light and dark, at 390 px | `tests/studio-visual-browser.mjs` (Phase 7) | 0 serious/critical |

The Phase 7 harness also fails on document/screen horizontal overflow and on
`overflow: hidden|clip` boxes whose content is wider than the box (an intentional
single-line clamp is reported and excluded). Phase 7 fixed a real
`aria-hidden-focus` finding on the promotion previews by making them `inert`.

## Manual keyboard/interaction checks exercised by the harnesses

* Tab order through the admin sections and the public dialog; visible
  `:focus-visible` rings.
* Modal focus trap (Tab/Shift+Tab), initial focus on the primary action,
  `Escape` close, and focus restored to the trigger on close.
* The rc.2 help dialog: native `<dialog>` close and focus restoration; the
  no-`dialog` fallback replaces the link with a `role="status"` message.
* Screenshot reordering via the visible arrow buttons (not drag-only), plus
  Enter/Space activation of buttons and links.
* Status and errors are text, not colour-only; save/publish/upload/live-check
  results are announced through polite live regions.
* Publish/unpublish confirmation; destructive unpublish requires confirmation.
* The promotion banner never takes focus; only an explicitly opened dialog does.
* Touch targets: public Install / Details / persistent link / `×` are ≥ 44 px in
  the compact row; several compact admin icon actions are 34–41 px (below the
  44 px ideal, unchanged from rc.2).
* `prefers-reduced-motion` disables transitions; captures include 200 % text
  scaling, Turkish strings at 390 px without clipping, and an RTL smoke pair for
  the banner and the install dialog.

## Not tested

* **Real screen-reader testing** (NVDA, JAWS, VoiceOver, TalkBack) — external,
  not performed. This is the largest open accessibility item.
* Forced-colours / high-contrast mode, switch access, voice control.
* A formal WCAG 2.2 AA conformance audit by an independent auditor.
* Physical-device zoom and keyboard on iOS/Android.
* Full RTL mirroring of the admin (only a banner/dialog smoke capture exists).

These remain mandatory before a stable/public accessibility claim. See also
[known limitations](release/known-limitations.md) and the historical rc.2 audit
in [docs/release/accessibility-audit.md](release/accessibility-audit.md).
