// Shared Media Library URL validator for the admin UI.
//
// This file exists so the administrator-facing picker, the preview and the
// Publish-tab live check accept exactly the same URLs as the Go validator in
// internal/config/config.go (Upload / Internal / uploadQuery). Both sides are
// pinned by one vector file, tests/fixtures/media-urls.json, executed by
// internal/config/media_urls_test.go and tests/media-url.test.mjs.
//
// create({home, uploads, rest}) returns a small API bound to one site layout:
//   home     the site URL, e.g. https://example.test or https://example.test/sub
//   uploads  the decoded uploads prefix, e.g. /sub/wp-content/uploads/
//   rest     the REST media collection, e.g. /sub/wp-json/wp/v2/media
//
// upload(raw) returns the normalized site-relative path (with ?v= kept) or null.
// Nothing is ever stripped: an input the Go validator rejects returns null.
(function (root) {
  'use strict';
  // internal/config/config.go mediaVersion
  var VERSION = /^[A-Za-z0-9._-]{1,40}$/;
  // internal/config/config.go segment (no whitespace: Upload rejects any
  // decoded space or control character separately, so both sides agree).
  var SEGMENT = /^[\p{L}\p{N}._~@-]+$/u;
  var CONTROL = /[\u0000-\u001f\u007f]/;
  var WHITESPACE = /\s/;
  var SCHEME = /^[a-z][a-z0-9+.-]*:/i;
  var ABSOLUTE = /^[a-z][a-z0-9+.-]*:\/\//i;

  function escapePath(path) {
    return path.split('/').map(function (segment) {
      // encodeURIComponent escapes exactly what Go's URL.EscapedPath escapes for
      // this charset, except '@', which Go keeps in a path.
      return encodeURIComponent(segment).replace(/%40/gi, '@');
    }).join('/');
  }

  function create(options) {
    var config = options || {};
    var home = String(config.home || '');
    var uploads = String(config.uploads || '');
    var rest = String(config.rest || '');
    var origin;
    try {
      origin = new URL(home).origin;
    } catch (error) {
      return null;
    }
    // The server computes this prefix from the site's own path; a prefix that is
    // not a plain absolute path with the uploads suffix is a broken page.
    if (!uploads.startsWith('/') || !uploads.endsWith('/wp-content/uploads/') ||
        uploads.indexOf('?') >= 0 || uploads.indexOf('#') >= 0 || CONTROL.test(uploads)) {
      return null;
    }
    // rest is optional: the live check only validates published image URLs and
    // never calls the REST API, while the admin pages require it explicitly.
    if (rest !== '' && (!rest.startsWith('/') || rest.indexOf('?') >= 0 || rest.indexOf('#') >= 0 || CONTROL.test(rest))) {
      return null;
    }

    function upload(raw) {
      if (typeof raw !== 'string' || raw === '') return null;
      if (raw.startsWith('//')) return null;            // Go: protocol-relative is refused
      if (CONTROL.test(raw) || WHITESPACE.test(raw)) return null; // a browser parser would strip these
      if (raw.indexOf('\\') >= 0) return null;           // a browser parser turns these into '/'
      var hash = raw.indexOf('#');
      var beforeHash = hash >= 0 ? raw.slice(0, hash) : raw;
      var mark = beforeHash.indexOf('?');
      var query = mark >= 0 ? beforeHash.slice(mark + 1) : '';
      var rawPath = mark >= 0 ? beforeHash.slice(0, mark) : beforeHash;
      if (ABSOLUTE.test(rawPath)) rawPath = rawPath.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
      if (hash >= 0 && beforeHash.slice(mark + 1).indexOf('#') >= 0) return null; // unreachable, keeps intent explicit

      if (query !== '') {
        var match = /^v=([A-Za-z0-9._-]{1,40})$/.exec(query);
        if (!match || !VERSION.test(match[1])) return null;
      } else if (mark >= 0) {
        return null; // bare trailing '?': Go's ForceQuery is refused
      }

      // Go compares against the decoded path, so decode once. A malformed escape
      // sequence, an encoded separator or an encoded NUL is refused.
      if (/%2f/i.test(rawPath) || /%00/i.test(rawPath)) return null;
      var decoded;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch (error) {
        return null;
      }
      if (!decoded.startsWith('/') || decoded.length > 512) return null;
      if (CONTROL.test(decoded) || WHITESPACE.test(decoded)) return null;
      if (decoded.indexOf('//') >= 0) return null;
      if (decoded.slice(1, -1).split('/').some(function (segment) {
        return segment === '.' || segment === '..';
      })) return null;
      if (segments(decoded).some(function (segment) { return !SEGMENT.test(segment); })) return null;
      if (!decoded.startsWith(uploads)) return null;
      if (!/\.(png|jpe?g)$/i.test(decoded)) return null;

      var url;
      try {
        url = new URL(raw, home);
      } catch (error) {
        return null;
      }
      if (url.origin !== origin || url.username || url.password || url.hash) return null;
      return escapePath(decoded) + (query === '' ? '' : '?' + query);
    }

    function segments(path) {
      var parts = path.replace(/^\/+/, '').replace(/\/+$/, '');
      return parts === '' ? [] : parts.split('/');
    }

    return {
      home: home,
      origin: origin,
      uploads: uploads,
      rest: rest,
      upload: upload,
      // The REST nonce endpoint lives beside the admin pages, in the same site
      // prefix as the uploads directory.
      adminAjax: function (action) {
        return uploads.replace(/\/wp-content\/uploads\/$/, '') + '/wp-admin/admin-ajax?action=' + encodeURIComponent(action);
      }
    };
  }

  var api = {create: create};
  root.pursaeMediaURL = api;
  if (typeof module === 'object' && module && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
