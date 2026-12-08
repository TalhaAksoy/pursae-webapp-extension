// RC.5 phase 4 — the Screenshots gallery (blueprint §6).
//
// The server renders one card per stored screenshot with the rc.4 field names
// (`mobile_1_src` …). This script only re-arranges those same cards: a reorder
// or a removal renames the hidden inputs, so the existing destination save path
// stores the new manifest order without a new route or a new stored shape.
//
// It also owns the two focused workspaces: it hides the gallery, opens the
// capture workspace (assets/js/shot-capture.js) or the design editor
// (assets/js/studio-screenshot-designer.js), and returns on Esc or Back.
//
// Exposed as window.PursaeShots for the browser harness.
(function (root) {
  'use strict';

  var host = document.querySelector('#pwa-gallery');
  var screen = document.querySelector('#pwa-admin-screen');
  var designer = document.querySelector('#pwa-shot-designer');
  var capture = document.querySelector('#pwa-capture');
  if (!host || !screen) return;
  var lib = root.PursaeShotLib;
  var previewLib = root.PursaePreviewLib;
  if (!lib) return;

  var payload = {};
  try { payload = JSON.parse((designer && designer.dataset.pwaShots) || '{}'); } catch { payload = {}; }
  var strings = payload.strings || {};
  var tr = designer && designer.dataset.pwaLang === 'tr';
  var S = function (key) {
    var value = strings[key];
    return typeof value === 'string' ? value : key;
  };
  var t = function (en, turkish) { return tr ? turkish : en; };
  var mediaLayout = root.pursaeMediaURL && root.pursaeMediaURL.create({
    home: screen.dataset.pwaHome, uploads: screen.dataset.pwaUploads, rest: screen.dataset.pwaRest,
  });
  var uploader = root.PursaeShotMedia && root.PursaeShotMedia.create({ media: mediaLayout, strings: strings });
  var limits = Object.assign({ minSide: 320, maxSide: 3840, maxRatio: 2.3, displayTotal: 8 }, payload.limits || {});

  var statusBox = host.querySelector('[data-pwa-gallery-status]');
  var countBox = host.querySelector('[data-pwa-gallery-count]');
  var addButton = host.querySelector('[data-pwa-add-open]');
  var addMenu = host.querySelector('[data-pwa-add-menu]');
  var fileInput = host.querySelector('[data-pwa-add-files]');
  var activeGroup = 'mobile';
  var busy = false;

  function say(text, error) {
    if (!statusBox) return;
    statusBox.textContent = text || '';
    statusBox.classList.toggle('pwa-media-error', !!error);
  }

  function grid(group) {
    return host.querySelector('[data-pwa-gallery-grid="' + group + '"]');
  }
  function pane(group) {
    return host.querySelector('[data-pwa-gallery-pane="' + group + '"]');
  }
  function cards(group) {
    return grid(group) ? Array.from(grid(group).querySelectorAll('[data-pwa-shot]')) : [];
  }
  function cardData(card) {
    var fields = card.querySelectorAll('input[type="hidden"]');
    var src = fields[0] || null;
    var width = fields[1] || null;
    var height = fields[2] || null;
    var label = card.querySelector('input[data-pwa-shot-label-input]') || card.querySelector('input[type="text"]');
    return {
      card: card,
      src: src ? src.value : '',
      width: Number(width ? width.value : 0),
      height: Number(height ? height.value : 0),
      label: label ? label.value : '',
      labelInput: label,
    };
  }

  function setPressed(group) {
    host.querySelectorAll('[data-pwa-gallery-group]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.pwaGalleryGroup === group));
    });
    ['mobile', 'desktop'].forEach(function (key) {
      var element = pane(key);
      if (element) element.hidden = key !== group;
    });
  }

  // A structural change (add, remove, reorder, replace) is a draft edit: the
  // shell's dirty tracking and its Save draft button listen for this event.
  function markDirty() {
    host.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function refresh() {
    var counts = { mobile: cards('mobile').length, desktop: cards('desktop').length };
    host.querySelectorAll('[data-pwa-tab-count]').forEach(function (node) {
      node.textContent = String(counts[node.dataset.pwaTabCount] || 0);
    });
    if (countBox) {
      var total = counts.mobile + counts.desktop;
      countBox.textContent = total <= limits.displayTotal
        ? t(total + ' of ' + limits.displayTotal + ' shown by browsers', total + ' / ' + limits.displayTotal + ' tarayıcıda gösterilir')
        : t(total + ' screenshots — browsers show only the first ' + limits.displayTotal,
          total + ' ekran görüntüsü — tarayıcılar yalnızca ilk ' + limits.displayTotal + ' tanesini gösterir');
    }
    ['mobile', 'desktop'].forEach(function (group) {
      var list = cards(group);
      list.forEach(function (card, index) {
        card.dataset.pwaIndex = String(index + 1);
        var names = lib.slotNames(group, list.length)[index];
        var data = cardData(card);
        var src = data.card.querySelectorAll('input[type="hidden"]')[0];
        var width = data.card.querySelectorAll('input[type="hidden"]')[1];
        var height = data.card.querySelectorAll('input[type="hidden"]')[2];
        if (src && names) src.name = names.src;
        if (width && names) width.name = names.width;
        if (height && names) height.name = names.height;
        if (data.labelInput && names) {
          data.labelInput.name = names.label;
          data.labelInput.id = 'pwa_' + names.label;
          var label = data.labelInput.closest('.pwa-shot-body')?.querySelector('label');
          if (label) label.htmlFor = data.labelInput.id;
        }
        card.querySelectorAll('[data-pwa-shot-move]').forEach(function (button) {
          var direction = Number(button.dataset.pwaShotMove);
          var blocked = direction < 0 ? index === 0 : index === list.length - 1;
          button.setAttribute('aria-disabled', String(blocked));
        });
        card.querySelector('[data-pwa-shot-handle]').hidden = list.length < 2;
        var size = card.querySelector('[data-pwa-shot-size]');
        if (size) {
          var mime = /\.png($|\?)/i.test(data.src) ? 'PNG' : /\.jpe?g($|\?)/i.test(data.src) ? 'JPEG' : '';
          size.textContent = data.width + ' × ' + data.height + (mime ? ' · ' + mime : '');
        }
      });
      var empty = pane(group)?.querySelector('[data-pwa-gallery-empty]');
      if (empty) empty.hidden = list.length !== 0;
    });
  }

  // ------------------------------------------------------------- add menu
  function closeMenus() {
    if (!addMenu) return;
    addMenu.hidden = true;
    addButton?.setAttribute('aria-expanded', 'false');
  }
  function toggleMenu() {
    if (!addMenu) return;
    var open = addMenu.hidden;
    addMenu.hidden = !open;
    addButton?.setAttribute('aria-expanded', String(open));
    if (open) addMenu.querySelector('button')?.focus();
  }
  addButton?.addEventListener('click', toggleMenu);
  document.addEventListener('click', function (event) {
    if (!addMenu || addMenu.hidden) return;
    if (addMenu.contains(event.target) || event.target === addButton) return;
    closeMenus();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') closeMenus();
  });

  host.querySelectorAll('[data-pwa-add]').forEach(function (button) {
    button.addEventListener('click', function () {
      var action = button.dataset.pwaAdd;
      closeMenus();
      if (action === 'capture') {
        openWorkspace('capture');
        return;
      }
      if (action === 'upload') {
        fileInput?.click();
        return;
      }
      if (action === 'library') {
        openLibrary();
      }
    });
  });

  fileInput?.addEventListener('change', function () {
    var files = fileInput.files ? Array.from(fileInput.files) : [];
    fileInput.value = '';
    if (files.length) void addFiles(files);
  });

  function openLibrary() {
    var api = root.pursaeAdminMedia;
    if (!api) {
      say(S('gallery_choose_image'), true);
      return;
    }
    api.openLibrary({
      icon: 0,
      trigger: addButton,
      eligible: function (icon, width, height, mime) {
        return ['image/png', 'image/jpeg'].indexOf(mime) >= 0 && width >= limits.minSide && height >= limits.minSide
          && width <= limits.maxSide && height <= limits.maxSide && lib.ratioOk(width, height);
      },
      choose: function (src, width, height) {
        var mime = /\.png($|\?)/i.test(src) ? 'image/png' : 'image/jpeg';
        insert({ src: src, width: width, height: height, mime: mime, label: '' });
      },
      upload: function () { fileInput?.click(); },
    });
  }

  // ---------------------------------------------------------- add one card
  function cardTemplate() {
    var card = document.createElement('li');
    card.className = 'pwa-shot-card';
    card.setAttribute('data-pwa-shot', '');
    card.setAttribute('data-pwa-group', activeGroup);
    var thumb = document.createElement('div');
    thumb.className = 'pwa-shot-preview';
    var handle = document.createElement('span');
    handle.className = 'pwa-shot-handle';
    handle.setAttribute('data-pwa-shot-handle', '');
    handle.setAttribute('draggable', 'true');
    handle.setAttribute('aria-hidden', 'true');
    handle.textContent = '⠿';
    var image = document.createElement('img');
    image.alt = '';
    thumb.append(handle, image);
    var body = document.createElement('div');
    body.className = 'pwa-shot-body';
    var label = document.createElement('label');
    label.className = 'pwa-sr-only';
    label.textContent = t('Screenshot label', 'Ekran görüntüsü etiketi');
    var input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 100;
    input.setAttribute('data-pwa-shot-label-input', '');
    var size = document.createElement('span');
    size.className = 'pwa-muted pwa-shot-size';
    size.setAttribute('data-pwa-shot-size', '');
    var problems = document.createElement('p');
    problems.className = 'pwa-shot-problems pwa-shot-ok';
    problems.setAttribute('data-pwa-shot-problems', '');
    problems.textContent = t('Looks good to browsers.', 'Tarayıcılar için uygun.');
    body.append(label, input, size, problems);
    var actions = document.createElement('div');
    actions.className = 'pwa-shot-actions';
    var movers = document.createElement('span');
    movers.className = 'pwa-shot-movers';
    [['-1', '↑', t('Move up', 'Yukarı taşı')], ['1', '↓', t('Move down', 'Aşağı taşı')]].forEach(function (entry) {
      var move = document.createElement('button');
      move.type = 'button';
      move.className = 'button pwa-shot-move';
      move.setAttribute('data-pwa-shot-move', entry[0]);
      move.setAttribute('aria-label', entry[2]);
      move.textContent = entry[1];
      movers.append(move);
    });
    var replace = document.createElement('button');
    replace.type = 'button';
    replace.className = 'button';
    replace.setAttribute('data-pwa-shot-replace', '');
    replace.textContent = t('Replace', 'Değiştir');
    var edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'button';
    edit.setAttribute('data-pwa-shot-edit', '');
    edit.textContent = t('Edit design', 'Tasarımı düzenle');
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button pwa-shot-remove';
    remove.setAttribute('data-pwa-shot-remove', '');
    remove.textContent = t('Remove', 'Kaldır');
    actions.append(movers, replace, edit, remove);
    card.append(thumb, body, actions);
    var src = document.createElement('input');
    src.type = 'hidden';
    var width = document.createElement('input');
    width.type = 'hidden';
    var height = document.createElement('input');
    height.type = 'hidden';
    card.append(src, width, height);
    return card;
  }

  function insert(item) {
    var list = cards(activeGroup);
    var limit = Number(grid(activeGroup).dataset.pwaGroupLimit || (activeGroup === 'mobile' ? 5 : 8));
    if (list.length >= limit) {
      say(S('gallery_group_full'), true);
      return null;
    }
    var first = list.length ? cardData(list[0]) : null;
    if (first && first.width > 0 && first.height > 0 && first.width * item.height !== first.height * item.width) {
      say(S('gallery_group_ratio'), true);
      return null;
    }
    var card = cardTemplate();
    var data = cardData(card);
    var fields = card.querySelectorAll('input[type="hidden"]');
    fields[0].value = item.src;
    fields[1].value = String(item.width);
    fields[2].value = String(item.height);
    data.labelInput.value = item.label || '';
    card.querySelector('img').src = item.src;
    card.querySelector('img').alt = item.label || '';
    grid(activeGroup).append(card);
    bindCard(card);
    refresh();
    markDirty();
    say(S('gallery_added'));
    return card;
  }

  // ------------------------------------------------------- card behaviour
  function bindCard(card) {
    if (card.dataset.pwaBound === '1') return;
    card.dataset.pwaBound = '1';
    card.querySelectorAll('[data-pwa-shot-move]').forEach(function (button) {
      button.addEventListener('click', function () {
        var list = Array.from(grid(activeGroup).children);
        var index = list.indexOf(card);
        var to = index + Number(button.dataset.pwaShotMove);
        if (to < 0 || to >= list.length) return;
        grid(activeGroup).insertBefore(card, Number(button.dataset.pwaShotMove) < 0 ? list[to] : list[to].nextSibling);
        refresh();
        markDirty();
        say(S('gallery_moved'));
        card.focus?.();
      });
    });
    card.querySelector('[data-pwa-shot-remove]').addEventListener('click', function () {
      confirmDialog(S('gallery_remove_confirm'), t('Remove', 'Kaldır'), t('Cancel', 'İptal'), function () {
        card.remove();
        refresh();
        markDirty();
        say(S('gallery_removed'));
        host.querySelector('[data-pwa-add-open]').focus();
      });
    });
    card.querySelector('[data-pwa-shot-replace]').addEventListener('click', function () {
      var api = root.pursaeAdminMedia;
      if (!api) return;
      api.openLibrary({
        icon: 0,
        trigger: card.querySelector('[data-pwa-shot-replace]'),
        eligible: function (icon, width, height, mime) {
          return ['image/png', 'image/jpeg'].indexOf(mime) >= 0 && width >= limits.minSide && height >= limits.minSide
            && width <= limits.maxSide && height <= limits.maxSide && lib.ratioOk(width, height);
        },
        choose: function (src, width, height) {
          replaceCard(card, { src: src, width: width, height: height });
        },
        upload: function () {
          pickFile(function (file) { void replaceWithFile(card, file); });
        },
      });
    });
    card.querySelector('[data-pwa-shot-edit]').addEventListener('click', function () {
      var data = cardData(card);
      openWorkspace('editor');
      root.PursaeShotDesigner?.open({ source: data.src, group: activeGroup, label: data.label });
    });
    card.addEventListener('dragstart', function (event) {
      if (!event.target.closest('[data-pwa-shot-handle]')) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', 'pwa-shot');
      card.classList.add('pwa-shot-dragging');
    });
    card.addEventListener('dragend', function () { card.classList.remove('pwa-shot-dragging'); clearDropMarks(); });
    card.addEventListener('dragover', function (event) {
      if (!grid(activeGroup).querySelector('.pwa-shot-dragging')) return;
      event.preventDefault();
      clearDropMarks();
      card.classList.add('pwa-shot-drop');
    });
    card.addEventListener('drop', function (event) {
      event.preventDefault();
      var draggingCard = grid(activeGroup).querySelector('.pwa-shot-dragging');
      if (!draggingCard || draggingCard === card) return;
      var list = Array.from(grid(activeGroup).children);
      if (list.indexOf(draggingCard) < list.indexOf(card)) card.after(draggingCard);
      else card.before(draggingCard);
      clearDropMarks();
      refresh();
      markDirty();
      say(S('gallery_moved'));
    });
  }

  function clearDropMarks() {
    host.querySelectorAll('.pwa-shot-drop').forEach(function (node) { node.classList.remove('pwa-shot-drop'); });
  }

  function replaceCard(card, item) {
    var inputs = card.querySelectorAll('input[type="hidden"]');
    inputs[0].value = item.src;
    inputs[1].value = String(item.width);
    inputs[2].value = String(item.height);
    var image = card.querySelector('img');
    image.src = item.src;
    refresh();
    markDirty();
    say(S('gallery_replaced'));
    // A replaced image may break the group's one-shape rule; say so immediately.
    checkShape(card);
  }

  function checkShape(card) {
    var first = cards(activeGroup)[0];
    var problems = card.querySelector('[data-pwa-shot-problems]');
    var data = cardData(card);
    var firstData = first ? cardData(first) : null;
    var messages = [];
    var css = lib.validate(data.width, data.height);
    if (!css.ok) messages.push(t('Does not follow the browser rules (320–3840 px, at most 2.3:1).', 'Tarayıcı kurallarına uymuyor (320–3840 piksel, en fazla 2,3:1).'));
    if (firstData && firstData !== data && firstData.width > 0 && firstData.height > 0 && firstData.width * data.height !== firstData.height * data.width) {
      messages.push(t('Its shape differs from the first screenshot in this group.', 'Şekli bu gruptaki ilk ekran görüntüsünden farklı.'));
    }
    if (!problems) return;
    problems.replaceChildren();
    if (!messages.length) {
      problems.className = 'pwa-shot-problems pwa-shot-ok';
      problems.textContent = t('Looks good to browsers.', 'Tarayıcılar için uygun.');
      return;
    }
    problems.className = 'pwa-shot-problems';
    messages.forEach(function (message) {
      var item = document.createElement('li');
      item.textContent = message;
      problems.append(item);
    });
  }

  function pickFile(callback) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg';
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (file) callback(file);
    });
    input.click();
  }

  async function readHeader(file) {
    var view = root.PursaeScreenshotLayout;
    for (var size of [65536, 262144, 1048576]) {
      var buffer = await file.slice(0, Math.min(size, file.size)).arrayBuffer();
      var header = view && view.parseImageHeader ? view.parseImageHeader(buffer) : null;
      if (header || file.size <= size) return header;
    }
    return null;
  }

  async function uploadOne(file) {
    if (!uploader) throw Error('forbidden');
    var header = await readHeader(file);
    var attachment = await uploader.uploadFile(file, header);
    return attachment;
  }

  async function addFiles(files) {
    if (busy) return;
    busy = true;
    try {
      for (var file of files) {
        say(S('gallery_uploading'));
        try {
          var attachment = await uploadOne(file);
          insert({ src: attachment.url, width: attachment.width, height: attachment.height, mime: attachment.mime, label: file.name.replace(/\\.[^.]+$/, '').slice(0, 100) });
        } catch (error) {
          say(uploader ? uploader.describe(error) : S('upload_failed'), true);
        }
      }
    } finally {
      busy = false;
    }
  }

  async function replaceWithFile(card, file) {
    try {
      say(S('gallery_uploading'));
      var attachment = await uploadOne(file);
      replaceCard(card, { src: attachment.url, width: attachment.width, height: attachment.height });
    } catch (error) {
      say(uploader ? uploader.describe(error) : S('upload_failed'), true);
    }
  }

  // ------------------------------------------------------------ drag/drop
  ['dragover', 'dragenter'].forEach(function (type) {
    host.addEventListener(type, function (event) {
      if (!event.dataTransfer || Array.prototype.indexOf.call(event.dataTransfer.types || [], 'Files') < 0) return;
      event.preventDefault();
      host.classList.add('pwa-gallery-drag');
    });
  });
  host.addEventListener('dragleave', function (event) {
    if (!host.contains(event.relatedTarget)) host.classList.remove('pwa-gallery-drag');
  });
  host.addEventListener('drop', function (event) {
    if (!event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) return;
    event.preventDefault();
    host.classList.remove('pwa-gallery-drag');
    void addFiles(Array.from(event.dataTransfer.files));
  });

  // Paste: only while the gallery view is on screen, so a paste inside the editor
  // never adds an unrelated image.
  document.addEventListener('paste', function (event) {
    if (host.closest('[hidden]')) return;
    var items = event.clipboardData ? Array.from(event.clipboardData.items || []) : [];
    var files = event.clipboardData ? Array.from(event.clipboardData.files || []) : [];
    if (!files.length) {
      items.forEach(function (item) {
        if (item.kind === 'file') {
          var file = item.getAsFile();
          if (file) files.push(file);
        }
      });
    }
    if (!files.length) return;
    event.preventDefault();
    void addFiles(files);
  });

  // ---------------------------------------------------------- workspaces
  function openWorkspace(name) {
    closeMenus();
    screen.classList.add('pwa-workspace-open');
    screen.dataset.pwaWorkspace = name;
    host.hidden = true;
    var panel = host.closest('.pwa-panel');
    if (panel) panel.classList.add('pwa-panel-focused');
    if (capture) capture.hidden = name !== 'capture';
    if (designer) designer.hidden = name !== 'editor';
    document.documentElement.classList.add('pwa-workspace');
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    if (name === 'capture') root.PursaeShotCapture?.open({ target: activeGroup });
    if (name === 'editor') root.PursaeShotDesigner?.open();
    (name === 'capture' ? capture : designer)?.querySelector('h2')?.focus();
  }

  function closeWorkspace() {
    if (!screen.classList.contains('pwa-workspace-open')) return;
    screen.classList.remove('pwa-workspace-open');
    delete screen.dataset.pwaWorkspace;
    host.hidden = false;
    var panel = host.closest('.pwa-panel');
    if (panel) panel.classList.remove('pwa-panel-focused');
    document.documentElement.classList.remove('pwa-workspace');
    if (capture) capture.hidden = true;
    if (designer) designer.hidden = true;
    root.PursaeShotCapture?.close();
    root.PursaeShotDesigner?.close();
    addButton?.focus();
  }

  host.closest('.pwa-panel')?.addEventListener('click', function (event) {
    if (!event.target.closest('[data-pwa-workspace-back]')) return;
    closeWorkspace();
  });
  document.querySelectorAll('[data-pwa-workspace-back]').forEach(function (back) {
    back.addEventListener('click', closeWorkspace);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (!screen.classList.contains('pwa-workspace-open')) return;
    if (document.querySelector('dialog[open], .pwa-library[open]')) return;
    event.preventDefault();
    closeWorkspace();
  });

  // -------------------------------------------------------------- dialog
  function confirmDialog(message, confirmLabel, cancelLabel, onConfirm) {
    var dialog = document.createElement('dialog');
    dialog.className = 'pwa-confirm-dialog';
    var text = document.createElement('p');
    text.textContent = message;
    var bar = document.createElement('div');
    bar.className = 'pwa-toolbar';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'button';
    cancel.textContent = cancelLabel;
    var confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'button pwa-danger';
    confirm.textContent = confirmLabel;
    bar.append(confirm, cancel);
    dialog.append(text, bar);
    cancel.addEventListener('click', function () { dialog.close(); });
    confirm.addEventListener('click', function () { dialog.close(); onConfirm(); });
    dialog.addEventListener('close', function () { dialog.remove(); });
    screen.append(dialog);
    dialog.showModal();
    cancel.focus();
  }

  host.querySelectorAll('[data-pwa-gallery-group]').forEach(function (button) {
    button.addEventListener('click', function () {
      activeGroup = button.dataset.pwaGalleryGroup === 'desktop' ? 'desktop' : 'mobile';
      setPressed(activeGroup);
      closeMenus();
    });
  });
  host.querySelectorAll('[data-pwa-shot]').forEach(bindCard);

  setPressed('mobile');
  refresh();
  screen.dataset.pwaGalleryReady = 'true';

  root.PursaeShots = {
    ready: true,
    group: function (value) {
      if (value) { activeGroup = value === 'desktop' ? 'desktop' : 'mobile'; setPressed(activeGroup); }
      return activeGroup;
    },
    openWorkspace: openWorkspace,
    closeWorkspace: closeWorkspace,
    closeMenus: closeMenus,
    addFiles: addFiles,
    insert: insert,
    state: function () {
      return {
        group: activeGroup,
        mobile: cards('mobile').map(function (card) { var data = cardData(card); return { src: data.src, width: data.width, height: data.height, label: data.label }; }),
        desktop: cards('desktop').map(function (card) { var data = cardData(card); return { src: data.src, width: data.width, height: data.height, label: data.label }; }),
        workspace: screen.classList.contains('pwa-workspace-open') ? screen.dataset.pwaWorkspace : '',
        menuOpen: addMenu ? !addMenu.hidden : false,
      };
    },
  };
  void previewLib;
})(globalThis);
