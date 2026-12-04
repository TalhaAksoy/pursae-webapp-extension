# Accessibility audit

> rc.3 keeps this rc.2 record. The current scope and results are in
> [docs/accessibility.md](../accessibility.md).

Automated: axe-core 4.10.3 (WCAG 2.0/2.1/2.2 A/AA tags) against the real admin DOM for all six tabs, Chromium 158, 1440 px and 390 px visual review. Result: **6/6 pages, 0 violations**; 1–2 incomplete checks per page remain for manual review. One earlier real finding — `aria-prohibited-attr` from `aria-label` on a role-less icon sample div — was fixed with `role="group"`.

Manual keyboard/interaction checks implemented and exercised: tab order and buttons; visible focus; `Escape`/native dialog close; focus restoration after library, image and confirmation dialogs; screenshot reordering via visible arrow buttons as the non-drag alternative; enter/space activation; textual (not colour-only) status and errors; live `role="status"` regions for upload, save, publication and live check; labels and descriptions tied to fields; destructive unpublish confirmation; reduced-motion safe UI (no required animation).

Responsive/visual checks: 36 overflow assertions at 1920, 1440, 1280, 1024, 768 and 390 px across six tabs, plus screenshots inspected. Touch targets are generally ≥34–44 px; some compact icon actions are 34–41 px, below the 44 px ideal.

Not performed: real screen-reader testing (NVDA/VoiceOver/TalkBack), 200% text zoom with a device, forced-colours/high-contrast, switch access or a formal WCAG 2.2 AA conformance audit. These remain mandatory before a stable/public claim.
