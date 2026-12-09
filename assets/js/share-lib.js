// RC.5 phase 5 — Share & Promote helpers (shared by the admin scripts and by
// tests/share-lib.test.mjs).
//
// Pure functions only: no DOM, no storage, no network. The server computes the
// feature lifecycle (admin_share.go); these functions refine the one state the
// server cannot know (does the page answer, and does it contain the landing
// component) and mirror the timing-preset table so the browser and the server
// always map the same preset onto the same rule fields.
(function (root) {
  'use strict';

  // timingPresets mirrors admin_share.go timingPresets exactly. A mismatch
  // would make the preview show a different rule than the save writes, so
  // tests/share-lib.test.mjs pins both tables to the same values.
  var TIMING = [
    { id: 'seconds', delay_s: 5, min_pageviews: 0, min_visits: 0, only_native: false },
    { id: 'pages', delay_s: 3, min_pageviews: 2, min_visits: 0, only_native: false },
    { id: 'return', delay_s: 0, min_pageviews: 0, min_visits: 2, only_native: false },
    { id: 'native', delay_s: 5, min_pageviews: 0, min_visits: 0, only_native: true },
  ];

  function timingPreset(id) {
    for (var i = 0; i < TIMING.length; i += 1) {
      if (TIMING[i].id === id) return TIMING[i];
    }
    return null;
  }

  // timingValue returns the preset a stored rule set matches, or 'custom'.
  function timingValue(promotion) {
    var p = promotion && typeof promotion === 'object' ? promotion : {};
    for (var i = 0; i < TIMING.length; i += 1) {
      var preset = TIMING[i];
      if (Number(p.delay_s) === preset.delay_s && Number(p.min_pageviews) === preset.min_pageviews &&
        Number(p.min_visits) === preset.min_visits && !!p.only_native === preset.only_native) {
        return preset.id;
      }
    }
    return 'custom';
  }

  // addressKey canonicalises a URL the way a visitor experiences it, so the two
  // normalisations a multilingual site applies are NOT treated as a different
  // destination (R-b):
  //   * a trailing slash may be added or dropped (/app vs /app/);
  //   * the path may be returned in another case (/app/ -> /App/), which the
  //     common servers treat as the same resource when they redirect to it.
  // Origin (scheme/host/port) must match and a query or fragment is a real
  // difference: neither is normalised here, because a query can select another
  // language and must never be adopted silently.
  function addressKey(value) {
    var text = typeof value === 'string' ? value.trim() : '';
    if (!text) return '';
    try {
      var url = new URL(text);
      var path = url.pathname.replace(/\/+$/, '');
      if (path === '') path = '/';
      return (url.origin + path).toLowerCase() + (url.search || '') + (url.hash || '');
    } catch {
      return text;
    }
  }

  // sameAddress reports whether two URLs name the same destination under that
  // rule. Both the live check and this module use it, and
  // tests/share-lib.test.mjs pins the vectors for both.
  function sameAddress(expected, finalURL) {
    if (!expected || !finalURL) return true;
    return addressKey(expected) === addressKey(finalURL);
  }

  // redirectAddress returns the same-site path a redirect ends at, or '' when
  // the final address is another origin (or unparsable). Used to say exactly
  // which address the owner should paste instead of guessing.
  function redirectAddress(expected, finalURL) {
    if (!expected || !finalURL || sameAddress(expected, finalURL)) return '';
    var a, b;
    try {
      a = new URL(expected);
      b = new URL(finalURL);
    } catch {
      return '';
    }
    if (a.origin !== b.origin) return '';
    return b.pathname + (b.search || '') + (b.hash || '');
  }

  // landingOutcome is the phase-1 landing destination rule (assets/js/
  // admin-live-check.js verifyLanding), reduced to one verdict:
  //   * unreachable — the request failed or timed out;
  //   * status     — the page did not answer 200 (deleted, still a draft, …);
  //   * redirect   — the page ends at another address (trailing-slash and
  //                  case-only differences are the same address, see
  //                  addressKey);
  //   * no-component — it answers but lacks the landing marker;
  //   * ok.
  function landingOutcome(input) {
    var state = input && typeof input === 'object' ? input : {};
    if (state.failure) return 'unreachable';
    if (Number(state.status) !== 200) return 'status';
    if (state.finalURL && state.expected && !sameAddress(state.expected, state.finalURL)) return 'redirect';
    if (!state.hasMarker) return 'no-component';
    return 'ok';
  }

  // landingState refines the server state. The enumerated state line of the
  // blueprint has exactly these values, so an unverifiable "Published" claim
  // becomes "Missing/deleted" (or "Page lacks the app component") instead of
  // staying a claim.
  function landingState(serverState, outcome) {
    if (serverState === 'published') {
      if (outcome === 'ok') return 'published';
      if (outcome === 'no-component') return 'lacks-component';
      if (outcome === 'taken') return 'taken';
      return 'missing';
    }
    return serverState;
  }

  // pageSlug is the last path segment of a same-site path, without slashes.
  function pageSlug(path) {
    var text = typeof path === 'string' ? path.trim() : '';
    var parts = text.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  // availability classifies the authenticated wp/v2/pages?slug= answer:
  //   * free    — no page with that slug;
  //   * owned   — the page this plugin created (owned id);
  //   * taken   — another page already uses the address.
  function availability(rows, slug, ownedId) {
    if (!Array.isArray(rows) || !slug) return 'free';
    var match = null;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i] && rows[i].slug === slug) { match = rows[i]; break; }
    }
    if (!match) return 'free';
    return Number(match.id) === Number(ownedId) ? 'owned' : 'taken';
  }

  // rowIndexes returns the 1-based indexes of the rendered list, so a new row
  // never reuses an index that still has a value.
  function nextIndex(inputs, max) {
    var used = 0;
    for (var i = 0; i < inputs.length; i += 1) {
      var name = inputs[i].getAttribute('name') || '';
      var match = /_(\d+)$/.exec(name);
      if (match) used = Math.max(used, Number(match[1]));
    }
    return used >= max ? 0 : used + 1;
  }

  // qrFallback says, in one sentence, what a draft code will encode when the
  // chosen destination cannot be published yet. Shown BEFORE any download.
  function qrFallback(fallback, url) {
    if (!fallback) return '';
    return 'This draft code opens ' + (url || 'your website home') + ' because the app download page is not published yet.';
  }

  root.PursaeShareLib = {
    timingPresets: TIMING,
    timingPreset: timingPreset,
    timingValue: timingValue,
    landingOutcome: landingOutcome,
    addressKey: addressKey,
    sameAddress: sameAddress,
    redirectAddress: redirectAddress,
    landingState: landingState,
    pageSlug: pageSlug,
    availability: availability,
    nextIndex: nextIndex,
    qrFallback: qrFallback,
  };
})(globalThis);
