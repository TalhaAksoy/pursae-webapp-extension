// RC.5 phase 2: the admin shell behaviour.
//
// The shell is server-rendered first: every destination, the review sheet, the
// first-run stages, Save draft and Publish are ordinary form submissions, so
// the screen stays usable without JavaScript. This file only adds:
//
//   * client dirty tracking against the rendered form (the status pill becomes
//     "Unsaved changes"),
//   * the in-page Save draft / Discard / Stay dialog when a destination tab is
//     clicked with unsaved edits,
//   * beforeunload for full unloads,
//   * the anchor scroll/focus for legacy deep links (?step=/?tab=/?section=),
//   * the mobile preview sheet and the manual cache purge.
//
// The pure decision functions are exported as globalThis.pursaeShell so
// tests/admin-shell.test.mjs can run them in Node without a DOM.
(function (root) {
  'use strict';

  // Pill states, in the server's priority order (admin_shell.go actionBarStatus).
  var PILL_STATES = ['failed', 'incomplete', 'unsaved', 'saved', 'unpublished', 'pending', 'published'];

  // shellPill decides which state the pill shows. The server state is
  // authoritative except for "unsaved", which only the browser can know.
  function shellPill(input) {
    var server = input && input.server ? String(input.server) : '';
    if (server === 'failed' || server === 'incomplete') return server;
    if (input && input.dirty) return 'unsaved';
    if (PILL_STATES.indexOf(server) < 0) return 'published';
    return server;
  }

  // navigationNeedsDialog: a destination click with unsaved edits must ask
  // before it discards them. Everything else navigates directly.
  function navigationNeedsDialog(dirty) {
    return !!dirty;
  }

  // dialogChoices is the single source of the in-page dialog's three answers.
  function dialogChoices() {
    return ['save', 'discard', 'stay'];
  }

  // draftTracker compares a serialized form with the baseline captured when the
  // page was rendered.
  function draftTracker(serialize) {
    if (typeof serialize !== 'function') throw new TypeError('serialize is required');
    var baseline = serialize();
    return {
      baseline: function () { return baseline; },
      reset: function () { baseline = serialize(); return baseline; },
      dirty: function () { return serialize() !== baseline; },
    };
  }

  // serializeForm keeps every field the server would receive, in document
  // order, so an untouched form is always equal to its baseline.
  function serializeForm(form) {
    var parts = [];
    if (!form) return '';
    var entries = new FormData(form);
    entries.forEach(function (value, key) {
      parts.push(key + '=' + (typeof value === 'string' ? value : '<file>'));
    });
    return parts.join('\u0000');
  }

  var api = {
    PILL_STATES: PILL_STATES,
    shellPill: shellPill,
    navigationNeedsDialog: navigationNeedsDialog,
    dialogChoices: dialogChoices,
    draftTracker: draftTracker,
    serializeForm: serializeForm,
  };
  root.pursaeShell = api;

  // ------------------------------------------------------------- DOM wiring
  if (typeof document === 'undefined') return;
  var screen = document.querySelector('#pwa-admin-screen');
  if (!screen) return;
  if (new URLSearchParams(location.search).get('page') !== 'pursae-web-app') return;
  var form = screen.closest('form');
  if (!form) return;

  var t = function (en, tr) { return screen.dataset.lang === 'tr' ? tr : en; };
  var tracker = draftTracker(function () { return serializeForm(form); });
  var pill = document.getElementById('pwa-status-pill');
  // The desktop Save draft and its phone copy inside the overflow menu (R5) are
  // the same action; both stay in sync or one of them would lie about the state.
  var saveButtons = [...form.querySelectorAll('[data-save-draft], [data-save-draft-mobile]')];
  // The server disables Save draft when the draft already matches the published
  // app; editing must re-enable it, and going back to the baseline must not.
  var saveLocked = saveButtons.length > 0 && saveButtons.every(button => button.disabled);
  var submitted = false;
  var dirty = false;

  function paintPill() {
    var state = shellPill({ dirty: dirty, server: pill ? pill.dataset.state : '' });
    if (!pill) return;
    var label = pill.dataset['label' + state.charAt(0).toUpperCase() + state.slice(1)];
    var kind = pill.dataset['kind' + state.charAt(0).toUpperCase() + state.slice(1)];
    if (label) pill.textContent = label;
    if (kind) {
      PILL_STATES.forEach(function (name) { pill.classList.remove('pwa-' + name); });
      pill.classList.add('pwa-' + kind);
      pill.classList.add('pwa-state-' + state);
    }
    pill.dataset.state = state;
  }

  function refresh() {
    dirty = tracker.dirty();
    screen.classList.toggle('pwa-dirty', dirty);
    for (var i = 0; i < saveButtons.length; i += 1) saveButtons[i].disabled = saveLocked && !dirty;
    var origin = screen.querySelector('[data-preview-origin]');
    if (origin) origin.textContent = dirty ? t('Unsaved draft', 'Kaydedilmemiş taslak') : origin.dataset.pwaOrigin || origin.textContent;
    paintPill();
  }

  // Remember the rendered origin label so un-dirtying the form restores it.
  screen.querySelectorAll('[data-preview-origin]').forEach(function (node) {
    node.dataset.pwaOrigin = node.textContent;
  });

  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  screen.addEventListener('pwa:media', refresh);

  // ------------------------------------------------------------ the dialog
  function openDialog(onChoice) {
    var dialog = document.createElement('dialog');
    dialog.className = 'pwa-dialog';
    var heading = document.createElement('h2');
    heading.id = 'pwa-dirty-title';
    heading.textContent = t('Save your changes?', 'Değişiklikler kaydedilsin mi?');
    var body = document.createElement('p');
    body.textContent = t('You have unsaved changes. Save the draft before leaving this screen, discard them, or stay here.', 'Kaydedilmemiş değişiklikleriniz var. Bu ekrandan ayrılmadan önce taslağı kaydedin, değişiklikleri geri alın veya burada kalın.');
    var bar = document.createElement('div');
    bar.className = 'pwa-toolbar';
    dialog.setAttribute('aria-labelledby', heading.id);
    var choices = dialogChoices();
    var labels = {
      save: t('Save draft', 'Taslağı kaydet'),
      discard: t('Discard', 'Vazgeç'),
      stay: t('Stay', 'Burada kal'),
    };
    var nodes = {};
    choices.forEach(function (choice) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = choice === 'save' ? 'button button-primary' : 'button';
      button.textContent = labels[choice];
      button.dataset.choice = choice;
      button.addEventListener('click', function () {
        dialog.close();
        onChoice(choice);
      });
      nodes[choice] = button;
      bar.append(button);
    });
    dialog.addEventListener('close', function () {
      dialog.remove();
      if (nodes.stay) nodes.stay.focus();
    }, { once: true });
    dialog.append(heading, body, bar);
    screen.append(dialog);
    dialog.showModal();
    nodes.stay.focus();
    return dialog;
  }

  // submitWith runs the form the way the clicked button would, with one extra
  // field so the server knows what the dialog decided.
  function submitWith(button, extra) {
    var hidden = [];
    Object.keys(extra || {}).forEach(function (name) {
      var input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = extra[name];
      form.append(input);
      hidden.push(input);
    });
    submitted = true;
    if (button && button.name) form.requestSubmit(button);
    else form.requestSubmit();
    hidden.forEach(function (input) { input.remove(); });
  }

  form.addEventListener('submit', function (event) {
    if (submitted || event.defaultPrevented) return;
    var trigger = event.submitter;
    var navigating = !!trigger && trigger.name === 'pwa_tab';
    if (!navigating || !navigationNeedsDialog(dirty)) {
      submitted = true;
      return;
    }
    event.preventDefault();
    openDialog(function (choice) {
      if (choice === 'stay') return;
      if (choice === 'save') submitWith(trigger, { pwa_action: 'save' });
      else submitWith(trigger, { pwa_action: 'navigate' });
    });
  });

  window.addEventListener('beforeunload', function (event) {
    if (dirty && !submitted) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  window.addEventListener('pageshow', function () { submitted = false; });

  // -------------------------------------------------- preview sheet / anchor
  function openPreview(trigger) {
    var aside = document.getElementById('pwa-editor-preview') || document.getElementById('pwa-overview-preview');
    if (!aside) {
      // No simulation on this screen: open the App screen, which has one.
      var hidden = document.createElement('input');
      hidden.type = 'hidden';
      hidden.name = 'pwa_tab';
      hidden.value = 'app';
      form.append(hidden);
      submitted = true;
      form.requestSubmit();
      return;
    }
    var dialog = document.createElement('dialog');
    dialog.className = 'pwa-preview-sheet';
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'button';
    close.textContent = t('Close preview', 'Önizlemeyi kapat');
    close.addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('close', function () {
      aside.classList.remove('pwa-preview-sheet-body');
      // The Overview's simulation goes back to being hidden; the App screen's
      // preview column is part of the layout and stays.
      if (aside.id === 'pwa-overview-preview') aside.hidden = true;
      dialog.remove();
      trigger.focus();
    }, { once: true });
    aside.classList.add('pwa-preview-sheet-body');
    aside.hidden = false;
    dialog.append(close, aside);
    screen.append(dialog);
    dialog.showModal();
    close.focus();
  }

  document.querySelectorAll('[data-pwa-preview-open], [data-pwa-preview-open-mobile]').forEach(function (button) {
    button.addEventListener('click', function () { openPreview(button); });
  });

  // The sticky offset depends on the admin bar and on the action bar's own
  // height, which changes when it wraps on narrow screens. Measuring it keeps
  // the anchor scroll and the sticky preview clear of both bars.
  function syncStickyOffset() {
    var bar = document.getElementById('pwa-actionbar');
    if (!bar) return;
    var adminBar = document.getElementById('wpadminbar');
    var offset = (adminBar ? adminBar.offsetHeight : 32) + bar.offsetHeight + 8;
    document.getElementById('pwa-admin-screen').style.setProperty('--sticky-top', offset + 'px');
  }
  syncStickyOffset();
  window.addEventListener('resize', syncStickyOffset);

  // R5: the destination row scrolls sideways on a phone. Center the active tab
  // so the current screen is always visible without a swipe.
  function revealActiveDestination() {
    var bar = screen.querySelector('.pwa-destinations');
    var current = screen.querySelector('.pwa-destination[aria-current="page"]');
    if (!bar || !current) return;
    if (bar.scrollWidth <= bar.clientWidth + 1) return;
    var target = current.offsetLeft - (bar.clientWidth - current.offsetWidth) / 2;
    bar.scrollLeft = Math.max(0, target);
  }
  revealActiveDestination();
  window.addEventListener('resize', revealActiveDestination);

  // Only an explicit panel target scrolls. A destination click (?tab=app) keeps
  // the page at the top, where the tabs, the purpose line and the action bar are.
  var anchor = screen.dataset.pwaFocus;
  var searched = /[?&](step|feature)=/.test(location.search);
  if (anchor && searched) {
    var target = document.getElementById(anchor);
    if (target) {
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    }
  }

  // ------------------------------------------------------------- cache purge
  var purge = document.getElementById('pwa-cache-purge');
  if (purge) {
    purge.hidden = false;
    purge.addEventListener('click', function () {
      var note = document.getElementById('pwa-cache-purge-status');
      var layout = screen.dataset;
      var api = globalThis.pursaeMediaURL && globalThis.pursaeMediaURL.create({
        home: layout.pwaHome, uploads: layout.pwaUploads, rest: layout.pwaRest,
      });
      if (!api || !api.rest) return;
      purge.disabled = true;
      (async function () {
        try {
          var nonceResponse = await fetch(api.adminAjax('rest-nonce'), { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
          var nonce = (await nonceResponse.text()).trim();
          if (!nonceResponse.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(nonce)) throw Error('nonce');
          var prefix = api.rest.replace(/\/wp-json\/wp\/v2\/media$/, '');
          var response = await fetch(prefix + '/wp-json/pursae/v1/cache/purge', {
            method: 'POST', credentials: 'same-origin', redirect: 'error',
            headers: { 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' }, body: '{"all":true}',
          });
          if (!response.ok) throw Error('purge');
          if (note) note.textContent = t('Page cache purged.', 'Sayfa önbelleği temizlendi.');
        } catch (error) {
          if (note) note.textContent = t('The page cache could not be purged. Use Pursae Cache → Toolbox → Purge All.', 'Sayfa önbelleği temizlenemedi. Pursae Cache → Araçlar → Tümünü temizle yolunu kullanın.');
        } finally {
          purge.disabled = false;
        }
      })();
    });
  }

  refresh();
})(globalThis);
