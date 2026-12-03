# Application identity, domain changes and migration

Scope: why the application ID is locked, what a domain or path change does to installed apps and
to the published configuration, what stays editable, what unpublish and plugin lifecycle actions
do, and which safe migration mechanisms the Pursae core actually offers. **No migration is
implemented in this release.** Evidence is from `../pursae` (read-only) and from this plugin's Go
source; each claim is marked as verified (read in the source and, where stated, covered by a test)
or inferred.

## 1. Why the ID locks after the first publication

The manifest `id` is what a browser uses to recognise "the same app" across page loads, and it is
resolved against the origin of `start_url`. If it could change, a published change would create a
different app instead of an update: installed users would keep the old app, and nobody would see
the new settings. So the plugin locks it:

- **Verified.** On the first publication the reviewed draft's normalized ID becomes the lock:
  `s.Live = &app; s.Identity = app.ID` (`admin.go`, publish branch).
- **Verified.** Every later draft save re-applies the lock before storing:
  `if s.Identity != "" { candidate.ID = s.Identity }` (`admin.go`, draft branch). The Identity
  step therefore renders the field read-only after the lock (`admin_ui.go`, `u.input("app_id", …,
  locked)`), without hiding it.
- **Verified.** A publication whose normalized ID differs from the lock is refused with "The
  published application identity cannot be changed." and changes nothing (`admin.go`).
- **Verified.** Unpublish only clears the published snapshot (`s.Live = nil`); `s.Identity` is not
  touched, so withdrawal does not unlock the ID (`admin.go`, `unpublish_confirm`).
- **Verified by test.** `TestDraftSavesAfterPublicationKeepIdentityAndLiveState`,
  `TestDraftIdentityChangeAfterPublicationIsIgnoredAndManifestStable`,
  `TestPublishKeepsLockedIdentity`, plus the pre-existing `TestStaleAdminFormDoesNotOverwriteDraft`.
- **Inferred (browser specification, not re-measured here).** The concrete identity rule
  (`id` resolved against the `start_url` origin) is the web-platform manifest rule, not a Pursae
  feature; the plugin cannot change how browsers key installed apps.

There is no reset control, no host API to migrate an installed identity, and this release does not
add one.

## 2. What happens on a domain change

Two different cases, with different consequences:

### 2.1 Same paths, new host or scheme (`https://old.example` → `https://new.example`)

- **Verified.** The plugin's path rules only compare paths: `config.Normalize` derives its prefix
  from the `home` option's *path*, and every stored value (ID, start page, scope, shortcut
  targets) is a site-relative path. A host or scheme change therefore still normalizes, and the
  manifest endpoint keeps answering 200 with the same `id` and `start_url`.
- **Inferred (browser rule).** Browsers resolve that `id` against the `start_url` origin. A new
  origin means a **different app**: visitors install again, and the browser does not update the
  installation that pointed at the old origin. Old installs keep launching the old address; whether
  that address still serves them, redirects or fails is outside this plugin's control and was not
  measured in this release.
- Nothing in the plugin, and nothing in Pursae, can reach into a visitor's device to retarget an
  existing installation.

### 2.2 New subdirectory or path (`https://example.com/` → `https://example.com/sub/`)

- **Verified.** This case is stricter. `config.Normalize` requires ID, start page and scope to
  start with the current site path (`internal/config/config.go`, the `paths` rule), and the
  manifest handler re-normalizes the published snapshot against the current `home` option on every
  request (`main.go`, `manifest`). With a locked ID `/`, the new prefix `/sub/` no longer matches,
  so the endpoint answers **503 `web_app_invalid`** ("Published configuration needs attention")
  and the Publish tab reports `paths`.
- **Verified.** Because the ID cannot be edited after the lock, the UI cannot repair this: the
  only ways out are to restore the original path, or to delete and reinstall the plugin (which
  removes its saved state — see §5). This is the reason to decide the public origin *before* the
  first publication.

## 3. What stays editable after publication

**Verified** (`admin.go` `applyStep` and `config.Normalize`): every step except the ID — name,
short name, description, language and text direction, start page and scope (within the site
prefix), display mode and orientation, theme and background colors, the 192/512/Apple icons,
mobile and desktop screenshots (order, labels, files), installation button label, categories and
shortcuts. Draft edits never touch the published snapshot until "Publish changes" is pressed, and a
pending draft does not affect the live manifest.

## 4. What unpublish does

- **Verified.** `s.Live = nil`: the manifest endpoint answers 404 `web_app_not_published` with
  `Cache-Control: no-store`, and the head hook no longer prints a manifest link (the printed link
  is gated on `s.Live != nil` in `main.go`). The draft and the identity lock are kept.
- **Verified.** Existing installations are *not* removed, changed or notified: the server cannot
  reach them. The confirmation text says exactly that ("The saved draft and existing installations
  are kept.").
- **Verified.** A warm page cache can still serve the old HTML and the old manifest until Pursae
  Cache and any proxy cache are purged; the live check reports exactly that state and never claims
  a withdrawal has taken effect on devices (`assets/js/admin-live-check.js`, withdrawal rows).

## 5. Plugin deactivate, update and delete: does the option survive?

The plugin's whole state (draft, publication, identity lock) is one option,
`plugin_pursae_web_app_state`, stored by the core as `wasm:<slug>:plugin_pursae_web_app_state`
(`internal/server/plugins.go:438-443`).

- **Verified — deactivate keeps the state.** The deactivate action fires the plugin's `deactivate`
  hook, marks the plugin `inactive`, unloads the package and purges the page cache; it does not
  delete settings (`internal/server/plugins.go:1187-1196`). Reactivating the same package brings
  the same draft, publication and locked identity back.
- **Verified — update keeps the state.** Uploading a package with the same slug replaces the
  package; no data purge runs on install/update (`internal/server/plugins.go`, install path;
  upstream: `docs/developer/plugins/your-first-plugin.md:126`).
- **Verified — delete removes it.** The delete action runs `purgePluginData`, which deletes
  scheduled events, transients (`plugin:<slug>:*`) and **all** `settings` keys of
  `wasm:<slug>:*` — including this plugin's state (`internal/server/plugins.go:1197-1222`,
  `:1274-1283`). Upstream states the same for the `uninstall` hook
  (`docs/developer/plugins/hooks.md:102-103`).
- **Consequence (verified by the code path above, not exercised end-to-end here).** After
  delete + reinstall the Identity step is unlocked again, so a different ID/origin can be chosen —
  but this is a *new* app for browsers, and the previous installations are unaffected.
- **Inferred.** A Hub/marketplace reinstall behaves like an upload of the same slug because it
  goes through the same install path; a future core version could change the purge semantics.

## 6. Migration mechanisms the core actually offers (documented, not implemented here)

- **The address itself** is two options, `siteurl` and `home`. They are editable in
  Settings › General, which validates scheme and host and trims a trailing slash
  (`internal/server/admin_options.go:239-248`), and from the CLI with
  `pursae option update home <url>` / `option update siteurl <url>`
  (`internal/server/cli_option_site.go:815-840`). `PURSAE_SITE_URL` only seeds them at install
  time (`docs/developer/operations/configuration.md:26`).
- **`pursae search-replace <old> <new>`** rewrites a string in every text/varchar/char/json/jsonb
  column, `settings` included (except `auth_secret` and `siteurl` unless `--all-options`), in one
  transaction, and the help text names moving the site to a new URL as its purpose
  (`internal/server/cli_option_site.go:815-840`, `:895-916`). The WordPress-import docs point to
  it after a domain move (`docs/developer/operations/migrate-from-wordpress.md:105-106`).
- **Why this plugin does not need that rewrite for its own state (verified):** it persists only
  site-relative paths — `config.Internal` for ID/start/scope/shortcut targets, and
  `config.Upload` returns an escaped path, never an origin — and it derives every public URL from
  the current `home` option when it renders (the live-check snapshot in `admin_ui.go`,
  `liveCheckFor`). A host change therefore does not corrupt the stored configuration. It still
  changes the browser-side app identity (§2.1).
- **Nothing in the core can migrate an installed app's identity.** No CLI, option or host API
  target installed devices; that state lives in visitors' browsers.

## 7. What this release does and does not do

- **Does:** explains the lock and the domain consequence next to the ID field in both languages
  (`admin_ui.go`, Identity step help text: locks after first publication, cannot be edited or
  reset, a moved site means a different app and visitors must install again), and keeps the lock
  enforced by tests.
- **Does not:** add a migration, an identity reset, a domain-change wizard, or any automatic
  republish. `docs/release/known-limitations.md` item 4 points here.
