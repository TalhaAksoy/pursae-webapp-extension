# Changelog

## 0.1.0-rc.1

- Added an anonymous Publish-tab live check for normal public HTML, manifest content, and published image types and dimensions, including stale cache and withdrawal diagnostics.
- Reject stale admin forms instead of silently overwriting newer saved state. This is not distributed compare-and-swap.
- Fixed the accessible name of the Branding icon group and added reproducible release verification checks.

## 0.1.0-alpha.5

- Redesigned all six admin sections, with separate initial setup and editing, simulated live previews, and clear draft/publication states.
- Added single-source icon generation via Pursae Media REST and a compact screenshot gallery with bulk upload, ordering and accessible alternatives.

## 0.1.0-alpha.4

- Stack screenshot slots vertically and allow removing additional slots even when empty.
- Open a searchable picker for public Pursae Media Library images first; new uploads are available from the picker or by dropping a file on a slot.

## 0.1.0-alpha.3

- Added a persistent Publish-tab note for missing install options on mobile, with Pursae Cache purge steps and an Android Chrome cross-check.

## 0.1.0-alpha.2

- Reorganized setup into button tabs, with identity help tooltips, branded color controls and an installation-button preview.
- Removed the separate Media settings page. Branding and screenshots now upload via the built-in Media Library API, with file selection, drag and drop, dimensions, previews and optional additional screenshot slots. Migrates old draft image choices.
- Added row-level publishing diagnostics with buttons to go straight to the relevant tab.
- New explicit `admin:scripts` grant is required; deactivate (do not delete), replace and reactivate when upgrading.

## 0.1.0-alpha.1

- Initial signed installation-only alpha for Pursae v0.6.6.
- Bilingual setup and installation guidance, draft/publication workflow, dynamic manifest and mobile/desktop screenshots via Pursae media settings.
- Scoped app launch paths, categories and basic shortcuts; install shortcode, editor block and server-side Web Builder widget registration.
- No automatic promotions, analytics, visitor caching or worker registration. Separate offline feasibility patch for review.
