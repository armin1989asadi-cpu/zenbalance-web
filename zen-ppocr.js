/* ============================================================
   Zenbalance — موتور OCR فارسی (PP-OCRv5 + onnxruntime-web)
   - تشخیص متن (det): PP-OCRv5 mobile — باندل محلی، کاملاً آفلاین
   - بازشناسی متن (rec): arabic_PP-OCRv5_mobile — پوشش کامل فارسی
   - خروجی: کلمات با مختصات + ترتیب منطقی RTL
   - سازگار با مرورگر (XHR + blob) و Node (تست)
   ============================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.zenPPOcr = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- بارگذاری بایت‌ها (XHR — سازگار با file:// در WebView) ---------- */
  function xhrBytes(url) {
    return new Promise(function (res, rej) {
      try {
        var x = new XMLHttpRequest();
        x.open("GET", url, true);
        x.responseType = "arraybuffer";
        x.onload = function () {
          if ((x.status >= 200 && x.status < 300) || x.status === 0) {
            var u8 = x.response ? new Uint8Array(x.response) : null;
            /* پاسخ خالی (مثلاً dict گم‌شده در باندل) نباید «موفق» حساب شود —
               دیکشنری خالی به‌صورت بی‌صدا متن خالی تولید می‌کرد */
            if (!u8 || !u8.length) { rej(new Error("فایل خالی یا یافت نشد: " + url)); return; }
            res(u8);
            return;
          }
          rej(new Error("خطای بارگیری " + url + " (" + x.status + ")"));
        };
        x.onerror = function () { rej(new Error("بارگیری ناموفق: " + url)); };
        x.send();
      } catch (e) { rej(e); }
    });
  }
  function xhrText(url) {
    return xhrBytes(url).then(function (u8) { return new TextDecoder("utf-8").decode(u8); });
  }
  function loadScriptOnce(src) {
    return new Promise(function (res, rej) {
      if (window.ort) { res(); return; }
      var s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = res;
      s.onerror = function () { rej(new Error("بارگیری onnxruntime ناموفق بود")); };
      document.head.appendChild(s);
    });
  }

  /* ---------- تغییر اندازه LANCZOS3 (سازگار با PIL/PaddleOCR) ----------
     ورودی RGBA، خروجی Float32 RGB (۳ کاناله)؛ mode: "bgr" | "rgb" */
  function lanczos3Resize(src, sw, sh, dw, dh, mode) {
    function sinc(x) { return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x); }
    function lz(x) {
      x = Math.abs(x);
      if (x < 1e-8) return 1;
      if (x >= 3) return 0;
      return sinc(x) * sinc(x / 3);
    }
    /* ضرایب دقیقاً مطابق PIL (libImaging/Resample.c) */
    function weights(sl, dl) {
      var scale = sl / dl;
      var filterscale = scale < 1 ? 1 : scale;
      var sup = 3 * filterscale;
      var inv = 1 / filterscale;
      var out = new Array(dl);
      for (var i = 0; i < dl; i++) {
        var center = (i + 0.5) * scale;
        var xmin = Math.trunc(center - sup + 0.5);
        if (xmin < 0) xmin = 0;
        var xmax = Math.trunc(center + sup + 0.5);
        if (xmax > sl) xmax = sl;
        var n = xmax - xmin;
        var ws = new Float64Array(Math.max(1, n)), sum = 0;
        for (var x = 0; x < n; x++) {
          var w = lz((x + xmin - center + 0.5) * inv);
          ws[x] = w; sum += w;
        }
        if (sum !== 0) for (var k = 0; k < n; k++) ws[k] /= sum;
        out[i] = [xmin, ws];
      }
      return out;
    }
    /* گذر افقی: RGBA → RGB float (شاخص منبع در لبه‌ها بریده می‌شود) */
    var wx = weights(sw, dw);
    var tmp = new Float64Array(dw * sh * 3);
    for (var y = 0; y < sh; y++) {
      var row = y * sw;
      for (var x = 0; x < dw; x++) {
        var wv = wx[x], lo = wv[0], ws = wv[1];
        var r = 0, g = 0, b = 0;
        for (var j = 0; j < ws.length; j++) {
          var sx = lo + j;
          if (sx < 0) sx = 0; else if (sx >= sw) sx = sw - 1;
          var o = (row + sx) * 4;
          r += src[o] * ws[j]; g += src[o + 1] * ws[j]; b += src[o + 2] * ws[j];
        }
        var t = (y * dw + x) * 3;
        tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b;
      }
    }
    /* گذر عمودی */
    var wy = weights(sh, dh);
    var out = new Float32Array(dw * dh * 3);
    for (var yy = 0; yy < dh; yy++) {
      var wyv = wy[yy], lo2 = wyv[0], ws2 = wyv[1];
      for (var xx = 0; xx < dw; xx++) {
        var rr = 0, gg = 0, bb = 0;
        for (var j2 = 0; j2 < ws2.length; j2++) {
          var sy = lo2 + j2;
          if (sy < 0) sy = 0; else if (sy >= sh) sy = sh - 1;
          var t2 = (sy * dw + xx) * 3;
          rr += tmp[t2] * ws2[j2]; gg += tmp[t2 + 1] * ws2[j2]; bb += tmp[t2 + 2] * ws2[j2];
        }
        var o2 = (yy * dw + xx) * 3;
        /* محدودسازی به بازهٔ مجاز (هم‌ارز خروجی uint8 در PIL) */
        var vr = rr < 0 ? 0 : rr > 255 ? 255 : rr;
        var vg = gg < 0 ? 0 : gg > 255 ? 255 : gg;
        var vb = bb < 0 ? 0 : bb > 255 ? 255 : bb;
        if (mode === "bgr") { out[o2] = vb; out[o2 + 1] = vg; out[o2 + 2] = vr; }
        else { out[o2] = vr; out[o2 + 1] = vg; out[o2 + 2] = vb; }
      }
    }
    return out;
  }
  var resizeBoxSample = lanczos3Resize;

  /* ---------- اجزای متصل روی نقشهٔ احتمال ---------- */
  function components(binary, W, H) {
    var visited = new Uint8Array(W * H);
    var stack = new Int32Array(W * H);
    var boxes = [];
    for (var i = 0; i < W * H; i++) {
      if (!binary[i] || visited[i]) continue;
      var sp = 0;
      stack[sp++] = i;
      visited[i] = 1;
      var x0 = i % W, x1 = x0, y0 = (i / W) | 0, y1 = y0, area = 0;
      while (sp > 0) {
        var cur = stack[--sp];
        var cx = cur % W, cy = (cur / W) | 0;
        area++;
        if (cx < x0) x0 = cx; if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
        for (var dy = -1; dy <= 1; dy++) {
          var ny = cy + dy;
          if (ny < 0 || ny >= H) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var nx = cx + dx;
            if (nx < 0 || nx >= W) continue;
            var ni = ny * W + nx;
            if (binary[ni] && !visited[ni]) { visited[ni] = 1; stack[sp++] = ni; }
          }
        }
      }
      boxes.push([x0, y0, x1, y1, area]);
    }
    return boxes;
  }

  /* ---------- پس‌پردازش DB: آستانه + اجزا + بسط معادل unclip ---------- */
  function dbPost(prob, W, H, thresh, boxThresh, unclipRatio) {
    var binary = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) binary[i] = prob[i] > thresh ? 1 : 0;
    var comps = components(binary, W, H);
    var out = [];
    for (var c = 0; c < comps.length; c++) {
      var b = comps[c];
      var x0 = b[0], y0 = b[1], x1 = b[2], y1 = b[3], area = b[4];
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (bw < 3 || bh < 3 || area < 10) continue;
      if (area < 0.25 * bw * bh) continue; /* نویز پراکنده */
      var s = 0, n = 0;
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { s += prob[y * W + x]; n++; }
      var mean = s / Math.max(1, n);
      if (mean < boxThresh) continue;
      var dist = area * unclipRatio / (2 * (bw + bh));
      var ux0 = Math.max(0, x0 - dist), uy0 = Math.max(0, y0 - dist);
      var ux1 = Math.min(W - 1, x1 + dist), uy1 = Math.min(H - 1, y1 + dist);
      if (ux1 - ux0 < 2 || uy1 - uy0 < 2) continue;
      out.push([ux0, uy0, ux1, uy1, mean]);
    }
    return out;
  }

  /* ---------- decode خروجی rec (CTC) ---------- */
  function makeDecoder(dictLines) {
    var chars = dictLines;
    return function (logits, T, C) {
      var out = "", confSum = 0, confN = 0, prev = 0;
      for (var t = 0; t < T; t++) {
        var base = t * C, best = 0, bv = -1;
        for (var c = 1; c < C; c++) { var v = logits[base + c]; if (v > bv) { bv = v; best = c; } }
        if (best !== 0 && best !== prev) {
          /* نگاشت کلاس‌های مدل: ۰=blank، ۱..N=دیکشنری، N+1=فاصلهٔ کلمه
             (مدل PP-OCRv5 با use_space_char یک کلاس «فاصله» هم دارد؛
              قبلاً همین کلاس حذف می‌شد و همهٔ کلمات به‌هم می‌چسبیدند) */
          var ch;
          if (best <= chars.length) ch = chars[best - 1] || "";
          else if (best === chars.length + 1) ch = " ";
          else ch = "";
          out += ch;
          confSum += bv; confN++;
        }
        prev = best;
      }
      return { text: out, conf: confN ? confSum / confN : 0 };
    };
  }

  /* ---------- ترتیب منطقی RTL از ترتیب دیداری ---------- */
  var RE_RTL = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
  var RE_LTRTOK = /^[0-9\u06F0-\u06F9\u0660-\u0669.,\u060C\u066B\u066C:/\-(%)A-Za-z]+$/;
  var RE_TOKSPLIT = /([0-9\u06F0-\u06F9\u0660-\u0669.,\u060C\u066B\u066C:/\-(%)A-Za-z]+|[^0-9\u06F0-\u06F9\u0660-\u0669.,\u060C\u066B\u066C:/\-(%)A-Za-z]+)/g;
  function visualToLogical(s) {
    s = String(s == null ? "" : s);
    if (!RE_RTL.test(s)) return s;
    var toks = s.match(RE_TOKSPLIT) || [];
    var out = "";
    for (var i = toks.length - 1; i >= 0; i--) {
      var t = toks[i];
      out += RE_LTRTOK.test(t) ? t : t.split("").reverse().join("");
    }
    return out;
  }

  /* ---------- موتور ---------- */
  function createEngine(opts) {
    opts = opts || {};
    var ort = opts.ort;
    var readBytes = opts.readBytes || xhrBytes;
    var onLog = opts.onLog || function () {};
    var detUrl = opts.detUrl, recUrl = opts.recUrl, dictUrl = opts.dictUrl;
    var wasmMjsUrl = opts.wasmMjsUrl, wasmBinaryUrl = opts.wasmBinaryUrl;
    var loadOrt = opts.loadOrt || Promise.resolve();

    var ready = null;

    function prepare() {
      if (ready) return ready;
      ready = (async function () {
        onLog("آماده‌سازی موتور شناسایی…");
        await loadOrt;
        if (!ort) throw new Error("onnxruntime در دسترس نیست");
        onLog("بارگذاری مدل‌های تشخیص و بازشناسی…");
        var pW = wasmBinaryUrl ? readBytes(wasmBinaryUrl).catch(function () { return null; }) : Promise.resolve(null);
        var mjsTxt = wasmMjsUrl ? readBytes(wasmMjsUrl).then(function (u8) { return new TextDecoder("utf-8").decode(u8); }).catch(function () { return null; }) : Promise.resolve(null);
        var results = await Promise.all([readBytes(detUrl), readBytes(recUrl), readBytes(dictUrl), pW, mjsTxt]);
        var detU8 = results[0], recU8 = results[1], dictText = new TextDecoder("utf-8").decode(results[2]), wasmU8 = results[3], mjs = results[4];
        try {
          if (ort.env && ort.env.wasm) {
            ort.env.wasm.numThreads = 1;
            if (mjs && typeof URL !== "undefined" && URL.createObjectURL) {
              /* پایهٔ URL معتبر برای import.meta.url داخل ماژول (blob پایهٔ نامعتبر است) */
              var safeBase = __scriptBase;
              if (/^https?:/i.test(typeof location !== "undefined" ? location.protocol : "http:")) {
                try { safeBase = new URL(__scriptBase, location.href).href; } catch (e) {}
              }
              var patched = mjs.split("import.meta.url").join(JSON.stringify(safeBase + "ort-wasm-simd-threaded.mjs"));
              var blobUrl = URL.createObjectURL(new Blob([patched], { type: "text/javascript" }));
              ort.env.wasm.wasmPaths = { mjs: blobUrl };
            }
            if (wasmU8) ort.env.wasm.wasmBinary = wasmU8;
          }
        } catch (e) { /* تنظیمات اختیاری — محیط‌های Node نادیده گرفته می‌شود */ }
        detSession = await ort.InferenceSession.create(detU8, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
        recSession = await ort.InferenceSession.create(recU8, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
        var lines = dictText.split("\n");
        while (lines.length && lines[lines.length - 1] === "") lines.pop();
        decode = makeDecoder(lines);
        onLog("موتور شناسایی آماده است");
        return true;
      })();
      /* یک بار شکست نباید engine را برای همیشه مسدود کند — retry از نو بارگیری می‌کند */
      ready = ready.catch(function (e) { ready = null; throw e; });
      return ready;
    }

    var detSession = null, recSession = null, decode = null;

    async function runDet(rgba, sw, sh) {
      var ratio = 960 / Math.max(sw, sh);
      var dw = Math.max(32, Math.round(sw * ratio / 32) * 32);
      var dh = Math.max(32, Math.round(sh * ratio / 32) * 32);
      var bgr = resizeBoxSample(rgba, sw, sh, dw, dh, "bgr");
      var mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
      var plane = dw * dh;
      var nchw = new Float32Array(3 * plane);
      for (var i = 0; i < plane; i++) {
        nchw[i] = (bgr[i * 3] / 255 - mean[0]) / std[0];
        nchw[plane + i] = (bgr[i * 3 + 1] / 255 - mean[1]) / std[1];
        nchw[2 * plane + i] = (bgr[i * 3 + 2] / 255 - mean[2]) / std[2];
      }
      var t = new ort.Tensor("float32", nchw, [1, 3, dh, dw]);
      var res = await detSession.run({ x: t });
      var pk = Object.keys(res)[0];
      var probT = res[pk];
      return { prob: probT.data, W: probT.dims[3], H: probT.dims[2], dw: dw, dh: dh };
    }

    async function runRec(cropRGBA, cw, ch) {
      var h = 48;
      var nw = Math.min(3200, Math.max(16, Math.round(cw * h / ch)));
      var small = resizeBoxSample(cropRGBA, cw, ch, nw, h, "rgb");
      /* پدینگ به ۳۲۰ مثل نسخهٔ اعتبارسنجی‌شدهٔ پایتونی */
      var fedW = nw < 320 ? 320 : nw;
      var plane = h * fedW;
      var arr = new Float32Array(3 * plane);
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < fedW; x++) {
          var on = x < nw;
          var si = (y * nw + x) * 3; /* گام مطابق عرض واقعی محتوا */
          arr[y * fedW + x] = on ? (small[si] / 255 - 0.5) / 0.5 : 0;
          arr[plane + y * fedW + x] = on ? (small[si + 1] / 255 - 0.5) / 0.5 : 0;
          arr[2 * plane + y * fedW + x] = on ? (small[si + 2] / 255 - 0.5) / 0.5 : 0;
        }
      }
      var t = new ort.Tensor("float32", arr, [1, 3, h, fedW]);
      var res = await recSession.run({ x: t });
      var pk = Object.keys(res)[0];
      var out = res[pk];
      var T = out.dims[1], C = out.dims[2];
      var Treal = Math.max(1, Math.round(T * nw / fedW));
      return decode(out.data, Treal, C);
    }

    async function recognize(src, onProgress, isCancelled) {
      await prepare();
      var rgba, sw, sh;
      if (src && src.width && src.height && src.data && (src.data instanceof Uint8Array || src.data instanceof Uint8ClampedArray)) {
        rgba = src.data instanceof Uint8ClampedArray
          ? new Uint8Array(src.data.buffer, src.data.byteOffset, src.data.length) /* byteOffset نادیده گرفته نمی‌شود */
          : src.data;
        sw = src.width; sh = src.height;
      } else {
        var maxSide = 2000;
        var w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
        if (!w || !h) throw new Error("تصویر نامعتبر یا بارگیری‌نشده برای بازشناسی"); /* شکست بی‌صدای ۱×۱ ممنوع */
        var sc = Math.min(1, maxSide / Math.max(w, h));
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(w * sc)); cv.height = Math.max(1, Math.round(h * sc));
        var cx = cv.getContext("2d", { willReadFrequently: true });
        cx.drawImage(src, 0, 0, cv.width, cv.height);
        var id = cx.getImageData(0, 0, cv.width, cv.height);
        rgba = new Uint8Array(id.data.buffer); sw = cv.width; sh = cv.height;
      }
      onLog("تشخیص نواحی متنی…");
      var d = await runDet(rgba, sw, sh);
      var sx = sw / d.dw, sy = sh / d.dh;
      var boxes = dbPost(d.prob, d.W, d.H, 0.3, 0.45, 1.5);
      boxes.sort(function (a, b) { return (a[1] - b[1]) || (b[0] - a[0]); });
      var words = [];
      for (var i = 0; i < boxes.length; i++) {
        /* لغو هم‌زمان: بین جعبه‌ها بررسی می‌شود تا CPU بیهوده نسوزاند */
        if (typeof isCancelled === "function" && isCancelled()) {
          var ce = new Error("scan-cancelled"); ce.zenCancel = true; throw ce;
        }
        var b = boxes[i];
        var X0 = Math.max(0, Math.floor(b[0] * sx) + 1), Y0 = Math.max(0, Math.floor(b[1] * sy) - 2);
        var X1 = Math.min(sw, Math.ceil(b[2] * sx) - 1), Y1 = Math.min(sh, Math.ceil(b[3] * sy) + 2);
        var cw = X1 - X0, ch = Y1 - Y0;
        if (cw < 4 || ch < 4) continue;
        var crop = new Uint8Array(cw * ch * 4);
        for (var y = 0; y < ch; y++) {
          var srcRow = (Y0 + y) * sw * 4 + X0 * 4;
          crop.set(rgba.subarray(srcRow, srcRow + cw * 4), y * cw * 4);
        }
        var dec = await runRec(crop, cw, ch);
        words.push({
          text: dec.text,
          logical: visualToLogical(dec.text),
          conf: Math.round(dec.conf * 100) / 100,
          score: Math.round(b[4] * 100) / 100,
          x0: X0, y0: Y0, x1: X1, y1: Y1
        });
        if (onProgress && i % 5 === 0) onProgress(i + 1, boxes.length);
      }
      return words;
    }

    return {
      recognize: recognize,
      prepare: prepare,
      /* بازشناسی نقطه‌ای یک برش RGBA — برای واریانت‌های پردازش سلول‌های عددی */
      recognizeCrop: function (cropRGBA, cw, ch) {
        return prepare().then(function () { return runRec(cropRGBA, cw, ch); })
          .then(function (dec) {
            return { text: dec.text, logical: visualToLogical(dec.text), conf: dec.conf };
          });
      }
    };
  }

  /* ---------- بارگذاری در مرورگر — مسیر نسبت به محل همین اسکریپت
     (در زمان اجرای خودِ ماژول گرفته می‌شود، نه هنگام ensure) ---------- */
  var __scriptBase = "/";
  try {
    if (typeof document !== "undefined") {
      var __el = document.currentScript || document.querySelector('script[src*="zen-ppocr"]');
      if (__el && __el.src) __scriptBase = __el.src.replace(/zen-ppocr\.js.*$/, "");
    }
  } catch (e) { __scriptBase = "/"; }
  if (!/^https?:/i.test(typeof location !== "undefined" ? location.protocol : "http:") && __scriptBase === "/") {
    /* file:// در WebView — مسیر نسبی سند */
    try {
      if (typeof document !== "undefined" && document.currentScript && document.currentScript.src) {
        __scriptBase = document.currentScript.src.replace(/zen-ppocr\.js.*$/, "");
      }
    } catch (e) {}
  }

  return {
    createEngine: createEngine,
    visualToLogical: visualToLogical,
    dbPost: dbPost,
    resizeBoxSample: resizeBoxSample,
    makeDecoder: makeDecoder,
    browserLoader: function () {
      var O = __scriptBase + "ppocr/";
      var engine = null;
      return {
        ensure: function (onLog) {
          if (engine) return Promise.resolve(engine);
          return loadScriptOnce(O + "ort.min.js").then(function () {
            return createEngine({
              ort: window.ort,
              wasmMjsUrl: O + "ort-wasm-simd-threaded.mjs",
              wasmBinaryUrl: O + "ort-wasm-simd-threaded.wasm",
              detUrl: O + "det.onnx",
              recUrl: O + "rec.onnx",
              dictUrl: O + "dict.txt",
              readBytes: xhrBytes,
              onLog: onLog
            });
          }).then(function (e) { engine = e; return e; });
        }
      };
    },
    scriptBase: function () { return __scriptBase; }
  };
});
