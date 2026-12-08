// Pure helpers for the Phase 4 "Landing page" tab.
//
// No DOM, no network: the slug/path rules and the core REST page response
// handling live here so they can be tested with `node --test`
// (tests/landing-admin.test.mjs), while assets/js/admin-landing.js does the DOM
// and fetch work. The server keeps its own validators (internal/config.Internal,
// internal/studio.ValidateLanding); these helpers only prepare a request and
// explain what the admin's own REST response contains.
(function (root) {
  'use strict';

  const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const REST_MEDIA = /^(.*)\/wp-json\/wp\/v2\/media$/;
  const SHORTCODE = /\[pursae_web_app_landing\b/i;
  const BLOCK = /wp:pursae-web-app\/landing\b/i;
  const RENDERED = /class="pwa-landing(?:\s|"|$)/;

  // slug normalizes a typed slug: lowercase, spaces/underscores to single
  // hyphens, no leading/trailing hyphen. It returns '' when the result is not a
  // valid WordPress-style slug (lowercase letters, digits, single hyphens).
  function slug(value) {
    const raw = typeof value === 'string' ? value : '';
    const clean = raw.trim().toLowerCase()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!clean || clean.length > 96 || !SLUG.test(clean)) return '';
    return clean;
  }

  // slugFromPath returns the last path segment (decoded), or ''.
  function slugFromPath(value) {
    const path = typeof value === 'string' ? value : '';
    const parts = path.split('#')[0].split('?')[0].split('/').filter(Boolean);
    if (!parts.length) return '';
    let last = parts[parts.length - 1];
    try { last = decodeURIComponent(last); } catch { return ''; }
    return slug(last);
  }

  // pathPrefix extracts the site path prefix from the REST media URL
  // ("/sub/wp-json/wp/v2/media" -> "/sub"; "/wp-json/wp/v2/media" -> "").
  function pathPrefix(rest) {
    const match = REST_MEDIA.exec(typeof rest === 'string' ? rest : '');
    return match ? match[1] : '';
  }

  // pathForSlug builds the same-site landing path for a slug. A site installed
  // in a subdirectory keeps its prefix (the Go validator requires it).
  function pathForSlug(value, prefix) {
    const clean = slug(value);
    if (!clean) return '';
    const base = typeof prefix === 'string' && prefix.startsWith('/') ? prefix.replace(/\/+$/g, '') : '';
    if (base.includes('?') || base.includes('#')) return '';
    return base + '/' + clean + '/';
  }

  // pagesEndpoint derives the core pages collection from the REST media URL the
  // admin page already renders.
  function pagesEndpoint(rest) {
    const match = REST_MEDIA.exec(typeof rest === 'string' ? rest : '');
    return match ? match[1] + '/wp-json/wp/v2/pages' : '';
  }

  function containsShortcode(content) {
    if (!content || typeof content !== 'object') return false;
    return [content.raw, content.rendered, content.block_version].some(value =>
      typeof value === 'string' && (SHORTCODE.test(value) || BLOCK.test(value) || RENDERED.test(value)));
  }

  // containsLanding is the raw-content test used by "Connect existing page":
  // the shortcode, the block or the rendered component class.
  function containsLanding(raw) {
    return typeof raw === 'string' && (SHORTCODE.test(raw) || BLOCK.test(raw) || RENDERED.test(raw));
  }

  // parsePages explains a GET /wp/v2/pages?slug= response. It never throws:
  // anything unexpected is reported as not found with the raw status.
  function parsePages(json) {
    if (!Array.isArray(json) || json.length === 0) return { found: false, id: 0, link: '', status: '', hasShortcode: false, ambiguous: false };
    const page = json[0] && typeof json[0] === 'object' ? json[0] : {};
    const id = Number(page.id);
    return {
      found: Number.isFinite(id) && id > 0,
      id: Number.isFinite(id) && id > 0 ? id : 0,
      link: typeof page.link === 'string' ? page.link : '',
      status: typeof page.status === 'string' ? page.status : '',
      hasShortcode: containsShortcode(page.content),
      ambiguous: json.length > 1,
    };
  }

  // pageMessage maps one verification result to a stable status key the admin
  // script renders in the page language.
  function pageMessage(result) {
    if (!result || !result.found) return { state: 'warn', key: 'not_found' };
    if (!result.hasShortcode) return { state: 'warn', key: 'missing_shortcode' };
    if (result.status === 'draft' || result.status === 'pending' || result.status === 'private') return { state: 'warn', key: 'not_public' };
    return { state: 'ok', key: 'found' };
  }

  const api = { slug, slugFromPath, pathPrefix, pathForSlug, pagesEndpoint, containsShortcode, containsLanding, parsePages, pageMessage };
  root.PursaeLandingLib = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
