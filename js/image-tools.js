/* ═══════════════════════════════════════════════════════════
   PLAYTA — Image tools   js/image-tools.js   (window.PlaytaImage)

   compress(file, options) -> Promise<{ dataUrl, bytes, width, height, type }>
     Shrinks a picked image in the browser (HTML5 canvas) and saves it as
     WebP (JPEG on old browsers that cannot make WebP). Small files = fast
     pages on budget phones and a small localStorage footprint.

     options: maxW, maxH   largest size in pixels (default 800 x 800)
              quality      0.1 - 1 (default 0.8), lowered automatically
              maxBytes     target size (default 150 KB)

   Used in Admin -> Games (logo) and Admin -> Content (banner image).
   Today the picture is stored as text inside localStorage. When Firebase
   Storage is connected, upload the same compressed result instead.
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var MAX_INPUT_BYTES = 10 * 1024 * 1024;   /* refuse files above 10 MB */

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('This file is not a picture.')); };
      img.src = url;
    });
  }

  function approxBytes(dataUrl) {
    var i = dataUrl.indexOf(',');
    return Math.round((dataUrl.length - i - 1) * 0.75);
  }

  function formatBytes(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function compress(file, options) {
    var o = options || {};
    var maxW = o.maxW || 800, maxH = o.maxH || 800;
    var quality = o.quality || 0.8;
    var maxBytes = o.maxBytes || 150 * 1024;

    if (!file || !/^image\//.test(file.type || '')) return Promise.reject(new Error('Please choose a picture (PNG, JPG or WebP).'));
    if (file.size > MAX_INPUT_BYTES) return Promise.reject(new Error('Picture is too big (max 10 MB).'));

    return loadImage(file).then(function (img) {
      var scale = Math.min(1, maxW / img.width, maxH / img.height);
      var w = Math.max(1, Math.round(img.width * scale));
      var h = Math.max(1, Math.round(img.height * scale));
      var canvas = document.createElement('canvas');
      var out = null, type = 'image/webp', q = quality;

      for (var attempt = 0; attempt < 8; attempt++) {
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('This phone cannot resize pictures.');
        ctx.drawImage(img, 0, 0, w, h);

        out = canvas.toDataURL('image/webp', q);
        type = 'image/webp';
        if (out.indexOf('data:image/webp') !== 0) {      /* browser has no WebP */
          out = canvas.toDataURL('image/jpeg', q);
          type = 'image/jpeg';
        }
        if (approxBytes(out) <= maxBytes) break;
        if (q > 0.45) q -= 0.15;                          /* first lower the quality ... */
        else { w = Math.max(1, Math.round(w * 0.8)); h = Math.max(1, Math.round(h * 0.8)); }   /* ... then the size */
      }
      return { dataUrl: out, bytes: approxBytes(out), width: w, height: h, type: type };
    });
  }

  window.PlaytaImage = { compress: compress, formatBytes: formatBytes };
}());
