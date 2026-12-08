// RC.5 phase 4 — Media Library integration for the Screenshots destination.
//
// One place that turns a produced Blob into a real attachment through the core
// media REST path, and one place that reads the REST nonce. The upload happens
// only after an explicit click in the UI; this module never runs on its own.
//
// Exposed as window.PursaeShotMedia.
(function (root) {
  'use strict';

  function create(options) {
    var o = options && typeof options === 'object' ? options : {};
    var media = o.media;
    var strings = o.strings && typeof o.strings === 'object' ? o.strings : {};
    var noncePromise = null;

    function message(code) {
      return typeof strings[code] === 'string' ? strings[code] : code;
    }

    function nonce() {
      if (!media || typeof media.adminAjax !== 'function') return Promise.reject(Error('forbidden'));
      if (!noncePromise) {
        noncePromise = fetch(media.adminAjax('rest-nonce'), {
          credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        }).then(function (response) {
          return response.text().then(function (text) {
            var token = (text || '').trim();
            if (!response.ok || !/^[A-Za-z0-9_-]{6,100}$/.test(token)) throw Error('forbidden');
            return token;
          });
        }).catch(function (error) {
          noncePromise = null;
          throw error;
        });
      }
      return noncePromise;
    }

    // upload sends one image and checks that the attachment the server created
    // really is the image we produced: a different size or MIME means the draft
    // entry would not match the manifest rules, so it is refused.
    async function upload(blob, meta, filename) {
      if (!media || !media.rest) throw Error('forbidden');
      if (!blob || !meta) throw Error('upload');
      var token = await nonce();
      var body = new FormData();
      body.append('file', new File([blob], filename || 'screenshot.png', { type: meta.mime }));
      var response = await fetch(media.rest, {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'X-WP-Nonce': token }, body: body,
      });
      if (response.status === 401 || response.status === 403) throw Error('forbidden');
      if (!response.ok) throw Error('upload');
      var payload = await response.json();
      var details = payload.media_details || {};
      if (payload.mime_type !== meta.mime || details.width !== meta.width || details.height !== meta.height) throw Error('metadata');
      var src = media.upload(payload.source_url);
      if (!src) throw Error('metadata');
      return { url: src, id: payload.id, width: details.width, height: details.height, mime: payload.mime_type };
    }

    // uploadFile validates a user-chosen file before it is decoded, using the
    // shared header reader, then uploads the bytes unchanged.
    async function uploadFile(file, header) {
      if (!file) throw Error('upload');
      if (file.size > 25 * 1024 * 1024) throw Error('size');
      if (!header) throw Error('type');
      if (header.mime !== 'image/png' && header.mime !== 'image/jpeg') throw Error('type');
      if (header.width < 320 || header.height < 320 || header.width > 3840 || header.height > 3840) throw Error('size');
      if (header.width * 10 > header.height * 23 || header.height * 10 > header.width * 23) throw Error('ratio');
      return upload(file, { mime: header.mime, width: header.width, height: header.height, size: file.size }, file.name);
    }

    function describe(error) {
      var code = String(error && error.message ? error.message : error);
      if (code === 'forbidden') return message('upload_forbidden');
      if (code === 'metadata') return message('metadata_mismatch');
      if (code === 'size') return message('too_large');
      if (code === 'type') return message('bad_type');
      if (code === 'ratio') return message('bad_output');
      return message('upload_failed');
    }

    return { nonce: nonce, upload: upload, uploadFile: uploadFile, describe: describe };
  }

  root.PursaeShotMedia = { create: create };
  if (typeof module === 'object' && module && module.exports) module.exports = { create: create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
