/* ============================================================
   Zenbalance — اسکن فاکتور خرید (OCR آفلاین) → ورود خودکار به انبار
   - موتور اصلی OCR: PP-OCRv5 (تشخیص + بازشناسی عربی/فارسی) روی onnxruntime-web — باندل محلی، کاملاً آفلاین
   - موتور پشتیبان: tesseract.js (اگر onnxruntime در دسترس نباشد)
   - تصویر با دوربین/گالری → پیش‌پردازش (بزرگ‌نمایی + سیاه‌وسفید هوشمند Otsu)
   - استخراج هوشمند ردیف‌ها: نام کالا، تعداد، فی خرید، مبلغ کل
     (پشتیبانی از ارقام فارسی/عربی/انگلیسی، جداکننده هزارگان، × و *)
   - تطبیق فازی نام کالاها با کالاهای موجود (میانگین دیسی روی بای‌گرام)
   - جدول بازبینی قابل ویرایش → «ثبت در انبار» (سند ورود کالا + به‌روزرسانی
     قیمت خرید کالاهای موجود + ساخت کالاهای جدید) و «خروجی اکسل»
   - مسیر موتور نسبت به محل همین اسکریپت ساخته می‌شود؛ روی GitHub Pages
     (زیر‌مسیر)، داخل APK و روی لوکال‌هاست بدون تغییر کار می‌کند.
   ============================================================ */
(function () {
  "use strict";

  /* ابزار دیباگ فقط با ?zen-debug فعال می‌شود — متغیرهای سراسری __zen* و
     ارسال محمولهٔ دیباگ به URLها (ناشی از لاگ‌شدن دادهٔ فاکتور) در تولید خاموش‌اند */
  var ZEN_DEBUG = false;
  try { ZEN_DEBUG = /(^|[?&])zen-debug/.test(location.search); } catch (e0) {}

  /* ---------- مسیر پایه (نسبت به خود اسکریپت) ---------- */
  var scriptEl = document.currentScript || document.querySelector('script[src*="zen-scan"]');
  var BASE = "/";
  try {
    if (scriptEl && scriptEl.src) BASE = scriptEl.src.replace(/zen-scan\.js.*$/, "");
    if (!/^https?:/i.test(location.protocol) && !BASE) BASE = "/";
  } catch (e) { BASE = "/"; }
  var OCR_ROOT = BASE + "ocr";
  var LANG_PATH = OCR_ROOT + "/lang";
  var CORE_PATH = OCR_ROOT + "/core";
  var WORKER_PATH = OCR_ROOT + "/worker.min.js";
  var MAIN_PATH = OCR_ROOT + "/tesseract.min.js";

  /* ---------- ابزار ذخیره ---------- */
  function jget(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  /* ---------- دسترسی کاربر (مطابق سامانه دسترسی ادمین) ---------- */
  function accessLevel(key) {
    var v = jget("zen_access", null);
    if (!v) return 3; /* بدون دادهٔ دسترسی = ورود پیش‌فرض ادمین */
    if (v.role === "admin") return 3;
    var a = v.access || {};
    var x = a[key] !== undefined ? a[key] : a[key.replace(/-/g, "_")];
    if (typeof x === "number") return x;
    if (x && typeof x === "object" && typeof x.level === "number") return x.level;
    return 0;
  }
  function canScan() { return accessLevel("doc-enter") >= 2 || accessLevel("products") >= 2; }
  function isAdmin() { var v = jget("zen_access", null); return !v || v.role === "admin"; }

  /* ---------- API کمکی ---------- */
  function api(method, url, body) {
    return fetch(url, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : "خطای ارتباط با موتور محلی");
        return j;
      });
    });
  }

  /* ---------- تاریخ جلالی (الگوریتم استاندارد) ---------- */
  function div(a, b) { return ~~(a / b); }
  function mod(a, b) { return a - ~~(a / b) * b; }
  function g2j(gy, gm, gd) {
    var g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    var gy2 = (gm > 2) ? (gy + 1) : gy;
    var days = 355666 + (365 * gy) + ~~div(gy2 + 3, 4) - ~~div(gy2 + 99, 100) + ~~div(gy2 + 399, 400) + gd + g_d_m[gm - 1];
    var jy = -1595 + (33 * ~~div(days, 12053));
    days %= 12053;
    jy += 4 * ~~div(days, 1461);
    days %= 1461;
    if (days > 365) { jy += ~~div(days - 1, 365); days = (days - 1) % 365; }
    var jm, jd;
    if (days < 186) { jm = 1 + ~~div(days, 31); jd = 1 + mod(days, 31); }
    else { jm = 7 + ~~div(days - 186, 30); jd = 1 + mod(days - 186, 30); }
    return { jy: jy, jm: jm, jd: jd };
  }
  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function todayJalaliStr() {
    var d = new Date();
    var j = g2j(d.getFullYear(), d.getMonth() + 1, d.getDate());
    return j.jy + "/" + pad2(j.jm) + "/" + pad2(j.jd);
  }
  function isJalaliLeap(jy) {
    /* چرخهٔ ۳۳سالهٔ تقویم جلالی — سال‌های کبیسه برای اسفند ۳۰ روزه */
    var r = jy % 33;
    return (r === 1 || r === 5 || r === 9 || r === 13 || r === 17 || r === 22 || r === 26 || r === 30);
  }
  function validJalaliStr(s) {
    var m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(String(s || "").trim());
    if (!m) return false;
    var mo = +m[2], dy = +m[3];
    if (mo < 1 || mo > 12 || dy < 1) return false;
    /* طول واقعی ماه‌های جلالی — «۳۱ روز برای همهٔ ماه‌ها» تاریخ بی‌اعتبار می‌پذیرفت */
    var maxD = (mo <= 6) ? 31 : (mo <= 11) ? 30 : (isJalaliLeap(+m[1]) ? 30 : 29);
    return dy <= maxD;
  }

  /* ============================================================
     نویسه‌گردانی و نرمال‌سازی
     ============================================================ */
  var FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹", AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
  function normalizeDigits(s) {
    return String(s)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  }
  function normText(s) {
    return normalizeDigits(String(s || ""))
      .replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/[ۀة]/g, "ه")
      .replace(/[أإآ]/g, "ا").replace(/[ؤ]/g, "و").replace(/[ئ]/g, "ی")
      .replace(/\u200c/g, " ")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function normName(s) {
    return normText(s)
      .replace(/[«»"()\[\]{}.,،؛:;!\-_=+*\/\\|#@$%^&~<>؟?]/g, " ")
      .replace(/\b(عدد|دانگی|بسته|کارتن|کیلو|کیلومتر|گرم|لیتر|متر|حجم|واحد)\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }
  function toNumber(s) {
    var t = normalizeDigits(String(s == null ? "" : s))
      .replace(/[,٬،\s\u066c\u066b]/g, "")
      .replace(/[٫]/g, ".");
    if (!/^-?\d+(\.\d+)?$/.test(t)) return NaN;
    return parseFloat(t);
  }
  function fmt(n) {
    if (!isFinite(n)) return "—";
    return n.toLocaleString("en-US");
  }

  /* ============================================================
     بازیابی هوشمند اعداد فاکتور — #15
     خطاهای رایج OCR روی ارقام بولد فارسی: جا/اضافه‌شدن صفر،
     جابجایی دو رقم مجاور، حذف یک رقم، اشتباه ۳/۴، ۴/۶، ۲/۷، ۵/۹.
     برای هر جعبهٔ عددی چند واریانت پردازش (خاکستری/باینری/کنتراست)
     بازشناسی می‌شود؛ سپس جفت (فی، مبلغ) که «فی×تعداد=مبلغ» را دقیق
     برآورده کند از میان کاندیدها انتخاب می‌شود.
     ============================================================ */
  var CONF_SUBS = {
    "0": ["6", "4"], "1": ["7"], "2": ["7", "4"], "3": ["4", "2"],
    "4": ["3", "2", "6", "0"], "5": ["9", "7"], "6": ["4", "0"],
    "7": ["3", "2"], "8": ["6"], "9": ["5", "1"]
  };

  function digitsOf(s) {
    return normalizeDigits(String(s == null ? "" : s)).replace(/[^0-9]/g, "");
  }
  function candSet() { return { map: {}, order: [] }; }
  function pushCand(cs, ds, ops) {
    if (!ds || !/^\d+$/.test(ds)) return;
    while (ds.length > 1 && ds.charAt(0) === "0") ds = ds.slice(1);
    if (ds.length < 3 || ds.length > 12) return;
    var v = parseFloat(ds);
    if (!isFinite(v) || v <= 0 || v > 999999999999) return;
    if (cs.map[ds] === undefined) { cs.map[ds] = { v: v, ops: ops }; cs.order.push(ds); }
    else if (ops < cs.map[ds].ops) cs.map[ds].ops = ops;
  }
  function expandCandidates(cs, digits) {
    if (!digits || !/^\d+$/.test(digits)) return cs;
    var i, k, s = digits;
    pushCand(cs, s, 0);
    /* واریانت صفر — رایج‌ترین خطا: جاافتادن/اضافه‌شدن صفر */
    for (k = 1; k <= 3; k++) pushCand(cs, s + Array(k + 1).join("0"), 1);
    for (k = 1; k <= 3; k++) {
      if (s.length - k >= 4 && /^0+$/.test(s.slice(s.length - k))) pushCand(cs, s.slice(0, s.length - k), 1);
    }
    /* جابجایی دو رقم مجاور */
    for (i = 0; i + 1 < s.length; i++) {
      if (s.charAt(i) !== s.charAt(i + 1)) {
        pushCand(cs, s.slice(0, i) + s.charAt(i + 1) + s.charAt(i) + s.slice(i + 2), 1);
      }
    }
    /* حذف یک رقم */
    if (s.length >= 6) {
      for (i = 0; i < s.length; i++) pushCand(cs, s.slice(0, i) + s.slice(i + 1), 1);
    }
    /* جایگزینی یک رقم با نویسه‌های پرآشوب */
    var subbed = [];
    if (s.length >= 6) {
      for (i = 0; i < s.length; i++) {
        var subs = CONF_SUBS[s.charAt(i)] || [];
        for (k = 0; k < subs.length; k++) {
          var sd = s.slice(0, i) + subs[k] + s.slice(i + 1);
          pushCand(cs, sd, 2);
          subbed.push(sd);
        }
      }
    }
    /* زنجیره: جایگزینی + صفر (مثل ۸۵۰۰۰۰→۸۵۴۰۰۰→۸۵۴۰۰۰۰) */
    subbed.forEach(function (sd) {
      for (k = 1; k <= 2; k++) pushCand(cs, sd + Array(k + 1).join("0"), 3);
      for (k = 1; k <= 2; k++) {
        if (sd.length - k >= 5 && /^0+$/.test(sd.slice(sd.length - k))) pushCand(cs, sd.slice(0, sd.length - k), 3);
      }
    });
    return cs;
  }
  function cmpScore(a, b) {
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0, y = b[i] || 0;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }
  function solveRowNumbers(qty, P, T, colLogMed) {
    var q = (qty != null && isFinite(qty) && qty > 0) ? Math.round(qty) : null;
    if (!q) return null;
    /* واریانت‌های تعداد: جابجایی دو رقم مجاور (۸۱→۱۸، ۵۱→۱۵) — فقط اگر
       با «فی×تعداد=مبلغ» دقیق جور درآید پذیرفته می‌شود (#15) */
    var qVariants = [{ v: q, ops: 0 }];
    try {
      var qs = String(q);
      for (var qi = 0; qi + 1 < qs.length; qi++) {
        if (qs.charAt(qi) !== qs.charAt(qi + 1)) {
          var qv = parseFloat(qs.slice(0, qi) + qs.charAt(qi + 1) + qs.charAt(qi) + qs.slice(qi + 2));
          if (isFinite(qv) && qv > 0 && qv <= 100000) qVariants.push({ v: qv, ops: 1 });
        }
      }
    } catch (e) {}
    var last = null;
    for (var vi = 0; vi < qVariants.length; vi++) {
      var r2 = solveRowNumbersQ(qVariants[vi].v, P, T, colLogMed);
      if (r2) {
        r2.qOps = qVariants[vi].ops; r2.qtyUsed = qVariants[vi].v;
        if (qVariants[vi].ops === 0) return r2;
        if (!last || cmpScore(r2.score, last.score) < 0) last = r2;
      }
    }
    return last;
  }
  function solveRowNumbersQ(q, P, T, colLogMed) {
    if (!colLogMed) colLogMed = 6.9;
    var pOrig = null, i, j;
    for (i = 0; i < P.order.length; i++) {
      if (P.map[P.order[i]].ops === 0) { pOrig = P.map[P.order[i]].v; break; }
    }
    function magPen(v) { return Math.abs(Math.log(v + 1) / Math.LN10 - colLogMed); }
    /* گرد کردن به گام ۰٫۰۵ — اختلاف‌های ریز مقیاس نویز هستند */
    function magQ(v) { return Math.round(magPen(v) * 20) / 20; }
    /* قیمت‌های واقعی فاکتور تقریباً همیشه مضرب ۱۰۰۰ یا ۱۰۰۰۰ ریال‌اند */
    function granPen(v) {
      var r = Math.round(v);
      if (r % 10000 === 0) return 0;
      if (r % 1000 === 0) return 1;
      return 2;
    }
    /* فاحش‌تر از ~۵٫۶ برابر انحراف از مقیاس معمول ستون → جفت نامعتبر */
    var MAG_MAX = 0.75;
    var best = null;
    /* ۱) جفت دقیق — هر دو سمت از شواهد OCR (بدون استنتاج حلقه‌ای) */
    for (i = 0; i < P.order.length; i++) {
      var pc = P.map[P.order[i]];
      if (magPen(pc.v) > MAG_MAX) continue;
      for (j = 0; j < T.order.length; j++) {
        var tc = T.map[T.order[j]];
        if (pc.v * q === tc.v) {
          var sc = { price: pc.v, total: tc.v, ok: true,
            score: [0, granPen(pc.v), pc.ops, magQ(pc.v), pc.ops + tc.ops, tc.ops,
              pOrig ? Math.abs(pc.v - pOrig) / pOrig : 0] };
          if (!best || cmpScore(sc.score, best.score) < 0) best = sc;
        }
      }
    }
    if (best) return best;
    /* ۲) جفت با خطای ≤۰٫۵٪ — فقط کاندیدهای کم‌دستکاری */
    for (i = 0; i < P.order.length; i++) {
      var pc2 = P.map[P.order[i]];
      if (pc2.ops > 1 || magPen(pc2.v) > MAG_MAX) continue;
      /* جفت «حدوداً سازگار» فقط در مقیاس خام یا زنجیرهٔ صفرِ آن معتبر است
         (خطای رایج: جاافتادن/اضافه‌شدن صفر) — جایگزینی رقم در این لایه ممنوع */
      if (pOrig) {
        var lr = Math.log((pc2.v + 1) / (pOrig + 1)) / Math.LN10;
        var isZeroChain = Math.abs(lr - Math.round(lr)) < 0.02 && Math.abs(Math.round(lr)) <= 3;
        if (!isZeroChain && Math.abs(lr) > 0.6) continue;
      }
      for (j = 0; j < T.order.length; j++) {
        var tc2 = T.map[T.order[j]];
        if (tc2.ops > 1) continue;
        var err = Math.abs(pc2.v * q - tc2.v) / Math.max(1, tc2.v);
        if (err <= 0.005) {
          var sc2 = { price: pc2.v, total: pc2.v * q, ok: true,
            score: [1, granPen(pc2.v), pc2.ops, magQ(pc2.v), err, pc2.ops + tc2.ops] };
          if (!best || cmpScore(sc2.score, best.score) < 0) best = sc2;
        }
      }
    }
    return best;
  }
  function cleanOcrName(s) {
    var t = normText(s);
    if (!t) return "";
    /* فروپاشی توهم‌های تکراری OCR مثل «هاهاهاها» */
    var prev;
    do {
      prev = t;
      t = t.replace(/(..+)\1+/g, "$1").replace(/(.)\1{2,}/g, "$1");
    } while (t !== prev);
    /* حذف لقمه‌های لاتین کوتاه زائد وقتی متن فارسی موجود است */
    /* اتصال وندهای جداشده + نیم‌فاصلهٔ استاندارد فارسی (خروجی موتور جدید
       فاصله‌های واقعی دارد؛ «فیلتر ها» → «فیلترها»، «می شود» → «می‌شود») */
    t = t.replace(/(\S) (\u0647\u0627|\u0647\u0627\u06CC|\u062A\u0631|\u062A\u0631\u06CC\u0646)(?=$| )/g, "$1$2");
    t = t.replace(/(\u0645\u06CC|\u0646\u0645\u06CC|\u0628\u06CC) /g, "$1\u200c");
    var toks = t.split(" ").filter(Boolean);
    if (toks.length > 1) {
      var hasFa = toks.some(function (w) { return /[\u0600-\u06FF]/.test(w); });
      if (hasFa) toks = toks.filter(function (w) {
        /* لقمهٔ لاتین کوتاه زائد (leo/Foo) و توکن‌های رقم/علامهٔ ستون کد و ردیف */
        if (/^[^\u0600-\u06FF]*[A-Za-z]{1,4}[^\u0600-\u06FF]*$/.test(w)) return false;
        var fa1 = (w.match(/[\u0600-\u06FF]/g) || []).length;
        if (fa1 === 0 && /[0-9\u06F0-\u06F9$%+×=;:،,.\-()\[\]|√]/.test(w)) return false;
        /* سرریز ستون «وضعیت بازبینی» به نام کالا */
        if (/^با?ز\s*بي|^با?ز\s*بی/.test(w)) return false;
        return true;
      });
    }
    /* توکن‌های عددی زباله هرگز در نام کالا نمی‌آیند («۳۰۴۱ ۲ ۱ ۰ ۷۳۰،۰»)؛
       توکن‌های تک‌حرفی هم («ا» جداافتادهٔ رديف) */
    toks = toks.filter(function (w) {
      var d = w.replace(/[^0-9]/g, "").length;
      var l = w.replace(/[^A-Za-z\u0600-\u06FF]/g, "").length;
      if (d > 0 && l < 2) return false;
      if (l <= 1) return false;
      return true;
    });
    return toks.join(" ").trim();
  }

  /* ---------- Otsu کل صفحه (یک‌بار برای هر تصویر) ---------- */
  function pageOtsu(canvas) {
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var im = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    var hist = new Float64Array(256), n = 0, i;
    for (i = 0; i < im.length; i += 16) {
      hist[(im[i] * 0.299 + im[i + 1] * 0.587 + im[i + 2] * 0.114) | 0]++; n++;
    }
    var sumAll = 0;
    for (i = 0; i < 256; i++) sumAll += i * hist[i];
    var sumB = 0, wB = 0, best = -1, thr = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = n - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sumAll - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = i; }
    }
    return thr;
  }

  /* ---------- بازشناسی چند واریانت یک برش عددی ---------- */
  function cropVariantsRec(engine, canvas, box, thr) {
    var padY = Math.max(2, Math.round((box[3] - box[1]) * 0.18));
    var padX = Math.max(2, Math.round((box[2] - box[0]) * 0.05));
    var x0 = Math.max(0, box[0] - padX), y0 = Math.max(0, box[1] - padY);
    var w = Math.min(canvas.width, box[2] + padX) - x0;
    var h = Math.min(canvas.height, box[3] + padY) - y0;
    if (w < 4 || h < 4) return Promise.resolve([]);
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var im;
    try { im = ctx.getImageData(x0, y0, w, h); } catch (e) { return Promise.resolve([]); }
    var d = im.data, n = w * h, i, g;
    var gray = new Uint8Array(n);
    for (i = 0; i < n; i++) {
      g = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) | 0;
      gray[i] = g;
    }
    function grayToRgba(arr) {
      var out = new Uint8Array(n * 4);
      for (var j = 0; j < n; j++) {
        var v = arr[j];
        out[j * 4] = v; out[j * 4 + 1] = v; out[j * 4 + 2] = v; out[j * 4 + 3] = 255;
      }
      return out;
    }
    var bin = new Uint8Array(n);
    for (i = 0; i < n; i++) bin[i] = gray[i] < thr ? 0 : 255;
    /* باینری ۲× — مدل rec ورودی پهن‌تر را متفاوت می‌خواند */
    var z2 = 2, bw = w * z2, bh = h * z2, bin2 = new Uint8Array(bw * bh);
    for (var yy = 0; yy < bh; yy++) {
      var sy0 = (yy / z2) | 0;
      for (var xx = 0; xx < bw; xx++) bin2[yy * bw + xx] = bin[sy0 * w + ((xx / z2) | 0)] ? 255 : 0;
    }
    var lo = 255, hi = 0;
    for (i = 0; i < n; i++) { if (gray[i] < lo) lo = gray[i]; if (gray[i] > hi) hi = gray[i]; }
    var jobs = [
      { d: grayToRgba(gray), w: w, h: h },
      { d: grayToRgba(bin), w: w, h: h },
      { d: bin2, w: bw, h: bh }
    ];
    if (hi - lo > 40) {
      var cst = new Uint8Array(n);
      for (i = 0; i < n; i++) cst[i] = ((gray[i] - lo) * 255 / (hi - lo)) | 0;
      jobs.push({ d: grayToRgba(cst), w: w, h: h });
    }
    /* مهم: فراخوانی‌های rec باید «ترتیبی» باشند — اجرای موازی روی یک session
       wasm (بدون worker) قفل/سکوت می‌کند. */
    var p = Promise.resolve();
    var out = [];
    jobs.forEach(function (jb) {
      p = p.then(function () {
        return engine.recognizeCrop(jb.d, jb.w, jb.h).then(function (r) {
          var ds = digitsOf(r && r.text);
          if (ds) out.push(ds);
        }).catch(function () {});
      });
    });
    return p.then(function () { return out; });
  }

  /* ---------- حل یک ردیف با کاندیدهای واریانت ---------- */
  function solveEnrichedRow(r, pVariants, tVariants, medLen) {
    r._pv = pVariants; r._tv = tVariants;
    var P = candSet(), T = candSet();
    expandCandidates(P, digitsOf(r.pd));
    expandCandidates(T, digitsOf(r.td));
    (pVariants || []).forEach(function (ds) { expandCandidates(P, ds); });
    (tVariants || []).forEach(function (ds) { expandCandidates(T, ds); });
    /* برای اجماع بین‌ردیفی قیمت — فهرست کاندیدهای عددی همین ردیف */
    r._pvals = P.order.map(function (k) { return P.map[k]; });
    r._tvals = T.order.map(function (k) { return T.map[k]; });
    var best = solveRowNumbers(r.qty, P, T, medLen);
    var bestQty = r.qty, bestQOps = 0;
    /* #15: جای‌جایی رقم‌های تعداد (۸۱↔۱۸، ۲۴۱↔۲۱۴) — فقط وقتی حل «دقیق»
       price×qty=total حاصل شود پذیرفته می‌شود؛ در غیر این صورت تعداد خام می‌ماند */
    var qs = (r.qty != null && isFinite(r.qty) && r.qty > 0 && Math.abs(r.qty - Math.round(r.qty)) < 0.01)
      ? String(Math.round(r.qty)) : null;
    var qVariants = [];
    if (qs && qs.length === 2) {
      var sw = qs[1] + qs[0];
      if (sw !== qs) qVariants.push(parseInt(sw, 10));
    } else if (qs && qs.length === 3) {
      [qs[1] + qs[0] + qs[2], qs[0] + qs[2] + qs[1]].forEach(function (s) {
        if (s !== qs) qVariants.push(parseInt(s, 10));
      });
    }
    if (!best || !best.ok) {
      qVariants.forEach(function (qv) {
        if (!(qv > 0)) return;
        var b = solveRowNumbers(qv, P, T, medLen);
        if (b && b.ok && (!best || !best.ok || cmpScore(b.score, best.score) < 0)) { best = b; bestQty = qv; bestQOps = 1; }
      });
    }
    if (best) {
      if (best.price > 0) r.price = best.price;
      if (best.total > 0) r.total = best.total;
      if (best.qOps === 1 && best.qtyUsed > 0) r.qty = best.qtyUsed; /* ۸۱→۱۸ */
      r.ok = !!best.ok;
      if (bestQOps === 1 && bestQty > 0) r.qty = bestQty;
    } else if (r.pd && /^\d+$/.test(r.pd)) {
      /* جفت سازگار نشد — بازگرداندن همان مقدار خام خوانده‌شده و علامت بازبینی
         (هرگز مقدار جهش‌یافتهٔ «مبلغ÷تعداد» باقی نمی‌ماند) */
      var pv = parseFloat(r.pd);
      if (pv > 0) r.price = pv;
      r.ok = false;
    } else if ((r.price == null || r.price <= 0) && r.total > 0 && r.qty > 0 && r.total % r.qty === 0) {
      r.price = Math.round(r.total / r.qty);
    }
  }
  function solveRowValues(r) {
    /* مسیر متنی (Tesseract) — بدون جعبه، فقط مقدار */
    var P = candSet(), T = candSet();
    expandCandidates(P, r.price > 0 ? String(Math.round(r.price)) : null);
    expandCandidates(T, r.total > 0 ? String(Math.round(r.total)) : null);
    var best = solveRowNumbers(r.qty, P, T, 6.9);
    if (best) { r.price = best.price; r.total = best.total; r.ok = !!best.ok; }
  }

  /* اجماع بین‌ردیفی قیمت (#15): قیمت چاپ‌شدهٔ یکسان در چند ردیف باید یکی
     بماند. اگر حل فردی ردیف‌ها قیمت‌های متفاوت نوشت اما رأی چندردیفی در
     کاندیدهای همان ردیف هم هست و با مبلغ خود ردیف سازگار است → اصلاح */
  function consensusPrices(rows) {
    if (!rows || rows.length < 2) return;
    var votes = {};
    rows.forEach(function (r) {
      (r._pvals || []).forEach(function (c) {
        var w = c.ops === 0 ? 4 : (c.ops === 1 ? 2 : 1);
        var k = String(c.v);
        if (!votes[k]) votes[k] = { v: c.v, w: 0, rows: {} };
        votes[k].w += w;
        votes[k].rows[r.name || ("#" + (r.y || 0))] = 1;
      });
    });
    var cons = Object.keys(votes).map(function (k) { return votes[k]; })
      .filter(function (x) { return Object.keys(x.rows).length >= 2; })
      .sort(function (a, b) { return b.w - a.w; });

    /* بازمقیاس ستون فی/مبلغ (#15): OCR صفرهای انتهای قیمت چاپی را می‌خورد
       (۱۳٬۳۰۰٬۰۰۰ ← ۱۳۳۰۰). اگر جفتِ «فی×تعداد=مبلغ» در مقیاس خام سازگار است
       ولی زنجیرهٔ صفرِ آن هم سازگار می‌ماند و به بازهٔ معقول ریال (≥۱۰۰٬۰۰۰)
       می‌رسد، با رأی اکثریت ردیف‌ها کل ستون بازمقیاس می‌شود. */
    var scaleVotes = {};
    rows.forEach(function (r) {
      if (!(r.qty > 0) || !(r.price > 0) || !(r.total > 0)) return;
      if (Math.abs(r.price * Math.round(r.qty) - r.total) > Math.max(2, r.total * 0.02)) return;
      var ps = String(Math.round(r.price)), ts = String(Math.round(r.total));
      for (var k = 1; k <= 3; k++) {
        var P2 = parseFloat(ps + Array(k + 1).join("0"));
        var T2 = parseFloat(ts + Array(k + 1).join("0"));
        if (P2 >= 100000 && Math.abs(P2 * Math.round(r.qty) - T2) <= Math.max(2, T2 * 0.02)) {
          scaleVotes[k] = (scaleVotes[k] || 0) + 1;
          /* فقط ردیف‌هایی که خودشان رأی داده‌اند مجاز به بازمقیاس‌اند */
          if (!r._scaleKs) r._scaleKs = [];
          if (r._scaleKs.indexOf(k) < 0) r._scaleKs.push(k);
        }
      }
    });
    var bestK = 0, bestV = 0;
    Object.keys(scaleVotes).forEach(function (k) { if (scaleVotes[k] > bestV) { bestV = scaleVotes[k]; bestK = parseInt(k, 10); } });
    if (bestK && bestV >= Math.max(2, Math.ceil(rows.length * 0.5))) {
      var zpad = Array(bestK + 1).join("0");
      rows.forEach(function (r) {
        if (!r._scaleKs || r._scaleKs.indexOf(bestK) < 0) return; /* ردیف سالمِ بی‌رأی دست‌نخورده می‌ماند */
        if (!(r.price > 0) || !(r.total > 0)) return;
        if (r.price >= 100000) return;
        var P2 = parseFloat(String(Math.round(r.price)) + zpad);
        var T2 = parseFloat(String(Math.round(r.total)) + zpad);
        if (!isFinite(P2) || !isFinite(T2)) return;
        r.price = P2; r.total = T2;
        /* ok قبلی دست‌نخورده — ردیف حدسی ⚠ می‌ماند تا کاربر تأیید کند */
      });
    }
    if (!cons.length) return;
    rows.forEach(function (r) {
      if (!(r.qty > 0)) return;
      var my = {};
      (r._pvals || []).forEach(function (c) { my[String(c.v)] = c.ops; });
      var cur = (r.price != null && my[String(r.price)] !== undefined) ? r.price : null;
      for (var i = 0; i < cons.length; i++) {
        var K = cons[i].v;
        if (cur === K) break; /* همین مقدار — کاری لازم نیست */
        if (my[String(K)] === undefined) continue; /* در کاندیدهای این ردیف نیست */
        var q = Math.round(r.qty);
        var tOk = false;
        if (r.total > 0) tOk = Math.abs(K * q - r.total) <= Math.max(2, r.total * 0.015);
        if (!tOk) {
          tOk = (r._tvals || []).some(function (c) {
            return Math.abs(c.v - K * q) <= Math.max(2, K * q * 0.001);
          });
        }
        if (!tOk && r.total > 0) continue; /* با مبلغ خود ردیف نمی‌سازد */
        r.price = K;
        if (r.total > 0 && Math.abs(K * q - r.total) > Math.max(2, r.total * 0.015)) r.total = K * q;
        r.ok = true;
        break;
      }
    });
  }

  function enrichRows(rows, canvas, engine, isCancelled) {
    if (!rows || !rows.length || !engine || !engine.recognizeCrop || !canvas) return Promise.resolve(rows);
    var thr = 128;
    try { thr = pageOtsu(canvas); } catch (e) {}
    var logs = [];
    rows.forEach(function (r) {
      var ds = digitsOf(r.pd);
      if (ds && ds.length >= 5) logs.push(Math.log(parseFloat(ds) + 1) / Math.LN10);
    });
    logs.sort(function (a, b) { return a - b; });
    var colLogMed = logs.length ? logs[Math.floor(logs.length / 2)] : 6.9;
    /* ترتیبی: هر ردیف، اول فی بعد مبلغ — موازی‌سازی روی session wasm ممنوع */
    var chain = Promise.resolve();
    rows.forEach(function (r) {
      if (!r.pb && !r.tb) return;
      chain = chain.then(function () {
        /* لغو کاربر — بین هر ردیف بررسی می‌شود تا زنجیرهٔ ۳-۴ پاس×۲ ستون×هر ردیف
           پس از «اسکن لغو شد» ادامه پیدا نکند */
        if (typeof isCancelled === "function" && isCancelled()) return;
        var pP = r.pb ? cropVariantsRec(engine, canvas, r.pb, thr) : Promise.resolve([]);
        var tP = r.tb ? cropVariantsRec(engine, canvas, r.tb, thr) : Promise.resolve([]);
        return pP.then(function (pv) {
          return tP.then(function (tv) {
            solveEnrichedRow(r, pv, tv, colLogMed);
          });
        });
      });
    });
    return chain.then(function () {
      try { consensusPrices(rows); } catch (e) {}
      return rows;
    });
  }


  /* ============================================================
     نویسه‌گر بای‌گرام برای تطبیق فازی نام کالاها
     ============================================================ */
  function bigrams(s) {
    s = normName(s).replace(/\s+/g, "");
    var out = [];
    for (var i = 0; i < s.length - 1; i++) out.push(s.substr(i, 2));
    return out;
  }
  function dice(a, b) {
    var A = bigrams(a), B = bigrams(b);
    if (!A.length || !B.length) return 0;
    var map = {};
    A.forEach(function (g) { map[g] = (map[g] || 0) + 1; });
    var hit = 0;
    B.forEach(function (g) { if (map[g] > 0) { hit++; map[g]--; } });
    return (2 * hit) / (A.length + B.length);
  }

  /* ============================================================
     موتور OCR (باندل محلی — کاملاً آفلاین)
     ============================================================ */
  var tessWorker = null, tessLangs = "fas+eng";
  function loadScriptOnce(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = res; s.onerror = function () { rej(new Error("بارگیری موتور OCR ناموفق بود: " + src)); };
      document.head.appendChild(s);
    });
  }
  function ensureOcr(onLog) {
    var p = Promise.resolve();
    if (!window.Tesseract) p = p.then(function () { onLog && onLog("آماده‌سازی موتور شناسایی…"); return loadScriptOnce(MAIN_PATH); });
    return p.then(function () {
      if (tessWorker) return tessWorker;
      onLog && onLog("راه‌اندازی موتور شناسایی فارسی…");
      return window.Tesseract.createWorker(tessLangs, 1, {
        workerPath: WORKER_PATH,
        corePath: CORE_PATH,
        langPath: LANG_PATH,
        gzip: true,
        logger: function (m) {
          if (m && m.status && onLog) {
            if (m.status.indexOf("recognizing") >= 0) onLog("در حال شناسایی متن… " + Math.round((m.progress || 0) * 100) + "٪");
            else if (m.status.indexOf("loading") >= 0) onLog("بارگیری دادهٔ زبان… " + Math.round((m.progress || 0) * 100) + "٪");
            else if (m.status.indexOf("initializing") >= 0) onLog("آماده‌سازی موتور…");
          }
        }
      }).then(function (w) {
        tessWorker = w;
        return w.setParameters({
          tessedit_pageseg_mode: "6", /* یک بلوک یکنواخت متن — مناسب جدول فاکتور */
          user_defined_dpi: "300"     /* بدون DPI، موتور متن را به‌هم‌ریخته می‌خواند؛
                                         فاصله‌های اینتروردی دست‌نخورده می‌ماند (۰) */
        }).then(function () { return w; });
      });
    });
  }

  /* ---------- موتور جدید PP-OCRv5 (onnxruntime-web — کاملاً آفلاین) ---------- */
  var ppEngine = null, ppLoader = null;
  function ensurePpOcr(onLog) {
    if (ppEngine) return Promise.resolve(ppEngine);
    if (!window.zenPPOcr || !window.zenPPOcr.browserLoader) return Promise.reject(new Error("nopocr"));
    if (!ppLoader) ppLoader = window.zenPPOcr.browserLoader();
    return ppLoader.ensure(function (t) { if (onLog) onLog(t); }).then(function (e) { ppEngine = e; return e; });
  }

  /* ---------- پیش‌پردازش تصویر: مقیاس‌بندی + خاکستری ----------
     توجه: باینری‌سازی دستی طبق مستندات رسمی Tesseract کیفیت را کم می‌کند
     (Tesseract خودش آستانه‌گذاری داخلی انجام می‌دهد)؛ فقط خاکستری + مقیاس. */
  function preprocess(img) {
    var maxW = 1800, minW = 1000;
    var w = img.naturalWidth || img.width || 800;
    var h = img.naturalHeight || img.height || 600;
    var scale = w < minW ? (minW / w) : (w > maxW ? maxW / w : 1);
    /* سقف پیکسل کل — رسید چندصفحه‌ای خیلی بلند (مثلاً ۹۰۰×۸۰۰۰) قبلاً
       بوم ~۳۶MB و dataURL چندمیلی‌بایتی برای «هر» صفحه می‌ساخت و در
       اسکن چندصفحه‌ای باعث کمبود حافظه می‌شد */
    var MAX_PX = 6e6;
    if (w * h * scale * scale > MAX_PX) scale = Math.sqrt(MAX_PX / (w * h));
    var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    var c = document.createElement("canvas");
    c.width = cw; c.height = ch;
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cw, ch);
    try {
      var im = ctx.getImageData(0, 0, cw, ch);
      var d = im.data;
      for (var i = 0; i < d.length; i += 4) {
        var g = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) | 0;
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(im, 0, 0);
    } catch (e) { /* اگر خواندن پیکسل ممکن نشد، تصویر اصلی استفاده می‌شود */ }
    return c;
  }

  function fileToImage(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () { res(img); };
        img.onerror = function () { rej(new Error("باز کردن تصویر ناموفق بود")); };
        img.src = fr.result;
      };
      fr.onerror = function () { rej(new Error("خواندن فایل ناموفق بود")); };
      fr.readAsDataURL(file);
    });
  }

  /* ============================================================
     تحلیل‌گر متن فاکتور — استخراج ردیف‌ها با الگو و استدلال
     ============================================================ */
  var NOISE_WORDS = ["شرح کالا", "شرح جنس", "شرح اجناس", "نام کالا", "شرح", "ردیف", "تعداد", "مقدار", "فی", "قیمت واحد", "قیمت کل", "مبلغ کل", "مبلغ فاکتور",
    "جمع کل", "جمع فاکتور", "جمع", "قابل پرداخت", "مبلغ قابل پرداخت", "مانده", "پرداخت شد", "نقدی", "اعتباری", "تخفیف", "مالیات", "ارزش افزوده",
    "فاکتور فروش", "فاکتور خرید", "فاکتور", "صورتحساب", "رسید", "خریدار", "فروشنده", "تامین", "تأمین", "امضا", "امضاء", "مهر",
    "شماره فاکتور", "شماره", "سریال", "تاریخ", "ساعت", "تلفن", "همراه", "موبایل", "آدرس", "نشانی", "کد پستی", "کدملی", "کد ملی",
    "فروشگاه", "فروشگاهی", "هایپر", "مارکت", "سوپر", "با تشکر", "تشکر", "خوش آمدید", "مرسی", "لطفا", "وارونگی", "بااحتساب", "بدون احتساب",
    "واحد", "فی واحد", "مقدار بسته", "بارکد", "بانک", "کارت", "نام مشتری", "مشتری", "تحویل", "راننده", "پلاک", "شماره بار"];
  var TOTAL_WORDS = ["جمع کل", "جمع فاکتور", "مبلغ قابل پرداخت", "قابل پرداخت", "مبلغ نهایی", "جمع نهایی", "مبلغ کل فاکتور", "مبلغ فاکتور", "جمع کل فاکتور"];
  var SUBTOTAL_WORDS = ["جمع اقلام", "جمع کل اقلام"];
  var TAX_WORDS = ["مالیات", "ارزش افزوده"], DISCOUNT_WORDS = ["تخفیف"];
  /* خطوط اطلاعات سرصفحهٔ فاکتور — هرگز ردیف کالا نیستند (حتی اگر عدد دارند).
     واژه‌های مبهمی که می‌توانند نام کالا باشند (میز، صندوق، سری…) عمداً حذف شده‌اند. */
  var META_WORDS = ["شماره فاکتور", "شماره", "سریال", "تاریخ", "ساعت", "تلفن", "همراه", "موبایل", "فکس",
    "کد پستی", "کدملی", "کد ملی", "کد کاربر", "پیگیری", "خریدار", "فروشنده", "مشتری", "تأمین‌کننده", "تامین کننده",
    "آدرس", "نشانی", "تحویل", "راننده", "اپراتور", "شماره بار"];

  function isNoiseLine(line) {
    var t = normText(line);
    if (!t) return true;
    if (t.length < 4 && !/\d/.test(t)) return true;
    var low = t.toLowerCase();
    for (var i = 0; i < NOISE_WORDS.length; i++) {
      var w = NOISE_WORDS[i];
      if (t.indexOf(w) >= 0 && !/\d/.test(t.replace(/[۰-۹٠-٩]/g, function (d) { return FA_DIGITS.indexOf(d) >= 0 ? String(FA_DIGITS.indexOf(d)) : d; }))) {
        /* خط فقط کلمات کلیدی بدون ردیف عددی جدول */
        var nums = extractNumbers(t);
        if (nums.length === 0) return true;
      }
    }
    return false;
  }

  function extractNumbers(line) {
    /* اعداد با جداکنندهٔ هزارگان (فارسی/انگلیسی) — جدا از اعشار */
    var out = [], re = /(\d{1,3}(?:[,٬]\d{3})+(?:\.\d+)?|\d+\.\d+|\d+)/g;
    var t = normalizeDigits(line);
    var m;
    while ((m = re.exec(t))) {
      var v = toNumber(m[1]);
      if (isFinite(v)) out.push({ raw: m[1], v: v, idx: m.index });
    }
    return out;
  }

  function looksLikeDate(line) {
    return /\b1[234]\d{2}\s*\/\s*\d{1,2}\s*\/\s*\d{1,2}\b/.test(normalizeDigits(line).replace(/\s+/g, ""));
  }
  function looksLikePhone(n) { return n >= 9000000000 && n <= 9999999999; }

  /* تشخیص «تعداد × فی = مبلغ» در ردیف‌های عددی */
  function inferRow(nums) {
    /* nums: [{v, idx}] به ترتیب ظهور؛ خروجی شامل firstUsed = اندیسِ نخستین عددِ
       مصرف‌شده در ردیف تا نام کالا قبل از آن بریده شود */
    if (!nums.length) return null;
    var n = nums;
    var eq = function (a, b) { return Math.abs(a - b) <= Math.max(2, b * 0.03); };
    function tryTriple(q, p, tt) { return q > 0 && p > 0 && tt > 0 && eq(q * p, tt); }
    /* بازیابی هوشمند: اگر مبلغ بر فی بخش‌پذیر باشد، تعداد = مبلغ ÷ فی
       (حالت رایج وقتی دو ستون عدد در OCR به هم چسبیده‌اند) */
    function recoverQty(p, tt) {
      if (p > 0 && tt > 0 && tt % p === 0) {
        var q = tt / p;
        if (q > 0 && q <= 1000) return q;
      }
      return null;
    }
    if (n.length >= 3) {
      var last3 = n.slice(-3);
      if (tryTriple(last3[0].v, last3[1].v, last3[2].v)) return { qty: last3[0].v, price: last3[1].v, total: last3[2].v, ok: true, firstUsed: n.length - 3 };
      if (tryTriple(last3[1].v, last3[2].v, last3[0].v)) return { qty: last3[1].v, price: last3[2].v, total: last3[0].v, ok: true, firstUsed: n.length - 3 };
      var rq = recoverQty(last3[1].v, last3[2].v);
      if (rq !== null) return { qty: rq, price: last3[1].v, total: last3[2].v, ok: false, recovered: true, firstUsed: n.length - 3 };
      rq = recoverQty(last3[2].v, last3[0].v);
      if (rq !== null) return { qty: rq, price: last3[2].v, total: last3[0].v, ok: false, recovered: true, firstUsed: n.length - 3 };
      /* سه عدد بدون تطابق: تعداد، فی، مبلغ را همان‌طور می‌پذیریم */
      return { qty: last3[0].v, price: last3[1].v, total: last3[2].v, ok: false, firstUsed: n.length - 3 };
    }
    if (n.length === 2) {
      var a = n[0].v, b = n[1].v;
      if (a > 0 && b > 0 && eq(a * b, b)) return { qty: a, price: b / a, total: b, ok: true, firstUsed: 0 };
      if (a > 0 && b > 0 && eq(a * b, a)) return { qty: b, price: a / b, total: a, ok: true, firstUsed: 0 };
      if (b > a) {
        /* دو عدد: «فی، مبلغ کل» چسبیده یا جدا — تعداد = مبلغ ÷ فی */
        var q2 = recoverQty(a, b);
        if (q2 !== null) {
          /* تعداد از تقسیم بازیابی شده — حدسی است و باید در بازبینی تأیید شود */
          if (a >= 100) return { qty: q2, price: a, total: b, ok: false, recovered: true, firstUsed: 0 };
          return { qty: a, price: b / a, total: b, ok: false, recovered: true, firstUsed: 0 };
        }
        return { qty: 1, price: a, total: b, ok: false, firstUsed: 0 };
      }
      var q3 = recoverQty(b, a);
      if (q3 !== null) return { qty: q3, price: b, total: a, ok: false, recovered: true, firstUsed: 0 };
      return { qty: 1, price: b, total: a, ok: false, firstUsed: 0 };
    }
    var v0 = n[0].v;
    if (v0 > 0) return { qty: 1, price: v0, total: v0, ok: false, firstUsed: 0 };
    return null;
  }

  /* نام کالا = متنِ پیش از نخستین عددِ مصرف‌شدهٔ ردیف
     (اعداد داخل نام — مثل «۲۵۰ گرمی» یا «۱۰ کیلویی» — حفظ می‌شوند) */
  function nameFrom(line, nums, firstUsed) {
    var t = normalizeDigits(line);
    var cut = (nums.length && nums.length > (firstUsed || 0)) ? nums[Math.max(0, firstUsed || 0)].idx : t.length;
    var nm = normText(t.slice(0, cut));
    nm = nm.replace(/[|│┌┐└┘─═]+/g, " ").replace(/\s+/g, " ").trim();
    nm = nm.replace(/^[\s×x*.\-—ـ:،,]+/, "").replace(/[\s×x*:،,]+$/, "").trim();
    /* حذف لقمه‌های لاتین کوتاهِ زائد (خرابی OCR مثل leo/Foo) وقتی متن فارسی موجود است */
    var toks = nm.split(" ").filter(Boolean);
    if (toks.length > 1) {
      var hasFa = toks.some(function (w) { return /[\u0600-\u06FF]/.test(w); });
      if (hasFa) {
        toks = toks.filter(function (w) {
          if (/^[A-Za-z]{1,4}$/.test(w)) return false;
          return true;
        });
      }
      nm = toks.join(" ");
    }
    return nm;
  }

  function splitNameQty(line) {
    /* نام از ابتدای خط جدا می‌شود؛ اگر خط با «تعداد واحد نام …» شروع شود تعداد ابتدایی است */
    var t = normalizeDigits(line);
    var m = /^(\d{1,4}(?:\.\d+)?)\s*[x×*]\s*(.+)$/.exec(t.trim());
    if (m) return { leadingQty: parseFloat(m[1]), rest: m[2] };
    m = /^(\d{1,4}(?:\.\d+)?)\s+(?:عدد|دانه|قلم|بسته|کارتن|جین)\s+(.+)$/.exec(t.trim());
    if (m) return { leadingQty: parseFloat(m[1]), rest: m[2] };
    return null;
  }

  function cleanItemName(line, nums) {
    var t = normText(line);
    /* حذف اعداد و علامت‌های جدول از انتهای خط */
    var name = t;
    if (nums.length) {
      var lastIdx = nums[nums.length - 1].idx;
      var end = lastIdx;
      /* شروع نام: بعد از آخرین عددِ پیش از بلوک عددی انتهایی */
      var firstNumIdx = nums[0].idx;
      var head = t.slice(0, firstNumIdx).replace(/[\s×x*=\-:،,|.]+$/g, "");
      name = head;
    }
    name = name.replace(/[|│┌┐└┘─═]+/g, " ").replace(/\s+/g, " ").trim();
    name = name.replace(/^[\d\s×x*.\-—ـ]+/, "").trim();
    if (name.length < 2) name = "";
    return name;
  }

  function parseInvoiceText(text) {
    var lines = String(text || "").split(/\r?\n/);
    var items = [], invoiceTotal = null, subtotal = null, tax = null, discount = null;
    var seen = new Set();
    lines.forEach(function (raw) {
      if (!raw || !raw.trim()) return;
      var line = normText(raw);
      if (!line) return;
      /* تاریخ سرصفحه — کل خط نادیده گرفته می‌شود */
      if (looksLikeDate(line)) return;
      /* خطوط اطلاعاتی (شماره فاکتور، تلفن، خریدار و…) حتی با عدد ردیف نیستند */
      for (var wi = 0; wi < META_WORDS.length; wi++) {
        if (line.indexOf(META_WORDS[wi]) >= 0) return;
      }
      var isTotalLine = TOTAL_WORDS.some(function (w) { return line.indexOf(w) >= 0; });
      var isSubLine = SUBTOTAL_WORDS.some(function (w) { return line.indexOf(w) >= 0; });
      var isTax = TAX_WORDS.some(function (w) { return line.indexOf(w) >= 0; });
      var isDisc = DISCOUNT_WORDS.some(function (w) { return line.indexOf(w) >= 0; });
      var nums = extractNumbers(line).filter(function (x) { return !looksLikePhone(x.v); });
      if (isTotalLine && nums.length) {
        var last = nums[nums.length - 1].v;
        if (invoiceTotal === null || last > invoiceTotal) invoiceTotal = last;
        return;
      }
      if (isSubLine && nums.length) { subtotal = nums[nums.length - 1].v; return; }
      /* «جمع اقلام» با متن خراب‌شده (مثلاً «go> اقلام») — واژهٔ اقلام + تک‌عدد */
      if (!isSubLine && line.indexOf("اقلام") >= 0 && nums.length === 1 && !isTotalLine) {
        subtotal = nums[0].v;
        return;
      }
      if (isTax && nums.length && !isTotalLine) { tax = (tax || 0) + nums[nums.length - 1].v; return; }
      if (isDisc && nums.length && !isTotalLine) { discount = (discount || 0) + nums[nums.length - 1].v; return; }
      if (isNoiseLine(line)) return;
      if (!nums.length) return;
      var lead = splitNameQty(line);
      var row;
      if (lead && lead.rest) {
        var rn = extractNumbers(lead.rest).filter(function (x) { return !looksLikePhone(x.v); });
        var inf = inferRow(rn);
        row = inf ? { name: nameFrom(lead.rest, rn, inf.firstUsed), qty: lead.leadingQty, price: inf.price, total: inf.qty * lead.leadingQty, ok: inf.ok } : null;
        if (row && !rn.length) row = { name: normText(lead.rest), qty: lead.leadingQty, price: 0, total: 0, ok: false };
      } else {
        var inf2 = inferRow(nums);
        if (!inf2) return;
        var nm = nameFrom(line, nums, inf2.firstUsed);
        if (!nm) return;
        row = { name: nm, qty: inf2.qty, price: inf2.price, total: inf2.total, ok: inf2.ok };
      }
      if (!row || !row.name || row.name.length < 2) return;
      /* نام تکراری → فقط با فی یکسان جمع می‌شود؛ فی متفاوت = ردیف جدا */
      var key = normName(row.name).toLowerCase();
      if (seen.has(key)) {
        var prev = items.filter(function (r) { return normName(r.name).toLowerCase() === key; })[0];
        if (prev && (!(prev.price > 0) || prev.price === row.price)) {
          prev.qty += row.qty;
          if (!(prev.price > 0) && row.price > 0) prev.price = row.price;
          prev.total = prev.qty * (prev.price > 0 ? prev.price : 0);
          return;
        }
        /* فی متفاوت — ادغام مبلغ ردیف دوم را نابود می‌کرد؛ ردیف جدا نگه داشته می‌شود */
      }
      seen.add(key);
      items.push(row);
    });
    return { items: items, invoiceTotal: invoiceTotal, subtotal: subtotal, tax: tax, discount: discount };
  }

  /* ============================================================
     تحلیل‌گر هندسی ردیف‌های فاکتور از کلمات OCR (PP-OCRv5)
     - خوشه‌بندی ستون‌های عددی بر اساس مختصات (x) و لنگر ردیف‌ها (y)
     - نقش ستون‌ها: ردیف / تعداد / فی / مبلغ کل + جبر راستی‌آزمایی
     ============================================================ */
  "use strict";

  var RE_RTL = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
  function hasDigit(s) { return /[0-9\u06F0-\u06F9\u0660-\u0669]/.test(s); }
  function numericTok(raw) {
    /* اعراب و کشیده را حذف می‌کنیم — OCR روی ارقام فارسی اعراب اضافه می‌گذارد
       (مثل «۳َ۲») و قبلاً همین توکن‌ها از ستون عددی به نام کالا می‌رفتند (#15) */
    var t = normalizeDigits(raw)
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      .replace(/[\u066B\u066C\u060C\u066D]/g, ",");
    if (!hasDigit(t)) return null;
    if (!/^[0-9.,٪:/\-\s]+$/.test(t)) return null; /* رقم و جداکنندهٔ هزارگان */
    /* موتور جدید OCR فاصلهٔ کلمه را حفظ می‌کند؛ توکنی که «دو گروه رقم جدا» دارد
       (مثل ۳۹۹٬۰۰۰ ۳) عدد واحد نیست — ادغام آن رقم ساختگی می‌سازد */
    if (/\d\s+\d/.test(t)) return null;
    var v = toNumber(t);
    if (!isFinite(v)) return null;
    return { v: v, digits: t.replace(/[^0-9.]/g, "") };
  }

  /* کلیدواژه‌های خطوط متادیتا (سرصفحه/ته‌صفحه) */
  var META_KEYS = ["جمع", "مبلغ", "ريال", "ریال", "مانده", "بدهكار", "بدهکار", "توضيح", "توضیح",
    "مهر", "امضاء", "امضا", "خريدار", "خریدار", "فروشنده", "شماره", "سريال", "تاريخ", "تاریخ", "ساعت",
    "تلفن", "همراه", "موبايل", "آدرس", "نشاني", "فروشگاه", "فروش", "خريد", "خرید", "كدپستي", "کدپستی",
    "پرداخت", "تخفيف", "تخفیف", "ماليات", "مالیات", "ارزش", "وصول", "ضمانت", "حواله", "رسيد", "رسید",
    "نامكالا", "نامکالا", "شرح", "رديف", "ردیف", "بهاي", "بهای", "واحد", "تعداد", "مقدار", "في", "فی",
    "باركد", "بارکد", "نرخ", "مجموع", "جمعكل", "كرمت", "تأييد", "فاکتور", "فاكتور"];
  /* تطبیق واژه‌به‌واژه (exact) برای حذف کلیدواژه‌ها از نام کالا — indexOf در سطح
     واژه واژه‌هایی مثل «کلاه» (شامل «کل») را می‌کشت؛ اینجا فقط واژهٔ کامل */
  var META_WORD_EXTRA = ["کل", "كل", "نام", "فاکتور", "فاكتور", "کالا", "جنس"];
  var META_WORD_SET = null;
  function metaWordKey(s) {
    return String(s || "")
      .replace(/[\u064B-\u065F\u0670\u0640\u200c]/g, "")
      .replace(/[ى]/g, "ی").replace(/[ك]/g, "ک").replace(/[ۀة]/g, "ه").trim();
  }
  function isMetaKeywordWord(s) {
    if (META_WORD_SET === null) {
      META_WORD_SET = {};
      META_KEYS.concat(META_WORD_EXTRA).forEach(function (k) {
        var t2 = metaWordKey(k);
        if (t2) META_WORD_SET[t2] = 1;
      });
    }
    var t2 = metaWordKey(s);
    return !!t2 && META_WORD_SET[t2] === 1;
  }
  function isMetaLine(text) {
    /* تطبیق واژه‌به‌واژه (exact) — تطبیق زیررشته‌ای قبلی هر ردیفی که نامش حاوی
       «فی» (فیلتر/فیوز/فیبر)، «فروش»، «مقدار»، «نرخ» و… بود را بی‌رحمانه حذف
       می‌کرد. اینجا فقط واژهٔ کاملِ متادیتا شمرده می‌شود و یک خط فقط وقتی
       متادیتاست که غالب واژه‌هایش متا باشند (سرصفحه/ته‌صفحه واقعی). */
    var t = normalizeDigits(String(text || "")).replace(/[\u0640\u200c]/g, "");
    t = t.replace(/[ىي]/g, "ی").replace(/[ك]/g, "ک").replace(/[ةۀ]/g, "ه");
    t = t.replace(/[.,،؛:()()\[\]{}«»\/\\|\-_=+*#@$%^&!؟?~«»]/g, " ");
    var words = t.split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    var meta = 0, hasNum = false;
    for (var i = 0; i < words.length; i++) {
      if (isMetaKeywordWord(words[i])) meta++;
      if (/\d/.test(words[i])) hasNum = true;
    }
    if (meta === 0) return false;                 /* نام خالص — هرگز حذف نشود */
    var nonMeta = words.length - meta;
    if (nonMeta === 0) return true;               /* همهٔ واژه‌ها متا */
    if (meta >= 2 && nonMeta <= 1) return true;   /* سرصفحه با حداکثر یک واژهٔ اضافه */
    if (meta === 1 && hasNum && nonMeta <= 2) return true; /* تاریخ/شماره/جمع + عدد */
    return false;
  }

  function groupLines(words) {
    var ws = words.slice();
    if (!ws.length) return [];
    /* ارتفاع میانهٔ جعبه‌ها — جدول‌های فشرده با جعبه‌های بلند */
    var hs = ws.map(function (w) { return w.y1 - w.y0; }).sort(function (a, b) { return a - b; });
    var medH = hs[Math.floor(hs.length / 2)] || 30;
    var band = Math.max(9, medH * 0.55);
    ws.sort(function (a, b) { return (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2; });
    var lines = [];
    ws.forEach(function (w) {
      var cy = (w.y0 + w.y1) / 2;
      var L = lines.length ? lines[lines.length - 1] : null;
      if (L && Math.abs(cy - L.cy) <= band) {
        L.words.push(w);
        L.cy = (L.cy * (L.words.length - 1) + cy) / L.words.length;
        if (w.y0 < L.top) L.top = w.y0;
        if (w.y1 > L.bot) L.bot = w.y1;
      } else {
        lines.push({ top: w.y0, bot: w.y1, cy: cy, words: [w] });
      }
    });
    lines.sort(function (a, b) { return a.cy - b.cy; });
    lines.forEach(function (L) {
      L.words.sort(function (a, b) { return b.x0 - a.x0; }); /* راست به چپ */
    });
    return lines;
  }

  /* #15 — مدل det گاهی «کل خط» را یک جعبه می‌دهد و متن rec چند کلمه دارد.
     چنین جعبه‌ای به کلمه‌های منطقی شکسته می‌شود؛ عرض هر کلمه به نسبت طول
     نویسه‌ها از عرض جعبه تخصیص می‌یابد (ترتیب منطقی rec = چپ → راست،
     تجربه‌شده روی فاکتور واقعی). boxX و tokIdx کلیدهای ترتیب‌سازی‌اند. */
  function splitWordBoxes(words) {
    var out = [];
    (words || []).forEach(function (w) {
      /* متن «منطقی» (بازچینش‌شده) مبنای شکستن است — text خامِ مدل دیداری و
         وارونه است؛ logical هر واژه را درست می‌کند */
      var txt = String(w.logical || w.text || "");
      var parts = txt.split(" ").filter(Boolean);
      if (parts.length <= 1) { out.push(w); return; }
      var bw = (w.x1 - w.x0) || 1;
      var totalLen = parts.reduce(function (a, p) { return a + p.length; }, 0) || 1;
      var off = 0;
      parts.forEach(function (p, pi) {
        var lx = w.x0 + (off / totalLen) * bw;
        off += p.length + 1; /* +۱ برای فاصلهٔ بین کلمه‌ها */
        var rx = w.x0 + (Math.min(off, totalLen) / totalLen) * bw;
        out.push({
          text: p, logical: p,
          x0: lx, x1: Math.max(rx, lx + 1),
          y0: w.y0, y1: w.y1,
          conf: w.conf,
          boxX: w.x0, tokIdx: pi
        });
      });
    });
    return out;
  }

  function parseWordsToRows(words, imgW) {
    words = splitWordBoxes(words || []);
    try { window.__zenWords = words; } catch (e) {}
    imgW = imgW || 1700;

    /* det مدل گاهی «کل خط» را یک جعبه می‌دهد و خروجی rec آن چند کلمه با
       فاصلهٔ واقعی دارد. اینجا هر جعبهٔ چندکلمه‌ای به توکن‌های جدا با موقعیت
       متناسب پهنای نویسه‌ها شکسته می‌شود. بدون این شکستن، ستون‌های عددی
       خوشه نمی‌شوند و ردیف‌ها گم می‌شوند (#15). */
    var split = [];
    words.forEach(function (w) {
      /* متن منطقی (خوانا) مبنای شکستن است — text خام ترتیب دیداری دارد */
      var txt = String(w.logical || w.text || "").replace(/\s+/g, " ").trim();
      var parts = txt.split(" ").filter(Boolean);
      if (parts.length <= 1) { split.push(w); return; }
      var total = parts.reduce(function (a, p) { return a + p.length; }, 0);
      if (!total) { split.push(w); return; }
      var bw = (w.x1 - w.x0) || 1;
      var off = 0;
      parts.forEach(function (p, pi) {
        var frac = p.length / total;
        var lx = w.x0 + (off / total) * bw;
        var rx = lx + frac * bw;
        off += p.length + 1;
        /* boxX = ترتیب جعبه در صفحه، tokIdx = جای توکن در رشتهٔ منطقیِ جعبه؛
           ترتیب نمایش نام کالا با همین دو ساخته می‌شود (هندسهٔ درون‌جعبه‌ای
           det/rec قابل اتکا نیست) */
        split.push({ text: p, logical: p, x0: lx, x1: rx, y0: w.y0, y1: w.y1, conf: w.conf,
          boxX: w.x0, tokIdx: pi });
      });
    });
    words = split;

    var tol = Math.max(24, imgW * 0.022);
    var lines = groupLines(words);

    function faLetters(s) {
      return String(s || "").replace(/[\u064B-\u065F\u0670\u0640\u200c]/g, "").replace(/[^\u0600-\u06FF]/g, "").length;
    }

    /* واژه‌های زبالهٔ سرصفحه — کلیدواژه‌های متا هرگز در نام کالا/خوشهٔ عددی
       نمی‌آیند («شرح کالا»، «واحد»، «تلفن» و...). توکن‌های عددیِ یک خطِ متا
       فقط وقتی کنار گذاشته می‌شوند که آن خط هیچ «واژهٔ نام‌مانند»ی ندارد —
       تا خط اول جدول که با سرستون چسبیده، عددهایش از دست نرود. */
    var metaWords = {}, wordSeq = 0;
    lines.forEach(function (L) {
      var hasNameWord = false;
      L.words.forEach(function (w) {
        var s = String(w.logical || w.text || "");
        if (numericTok(s) || faLetters(s) < 3) return;
        if (isMetaKeywordWord(s)) return;
        hasNameWord = true;
      });
      L.words.forEach(function (w) {
        var s = String(w.logical || w.text || "");
        if (isMetaKeywordWord(s) || (!hasNameWord && numericTok(s))) {
          if (!w.__zenId) w.__zenId = "w" + (++wordSeq);
          metaWords[w.__zenId] = 1;
        }
      });
    });

    /* برچسب‌گذاری توکن‌ها */
    lines.forEach(function (L) {
      L.textAll = L.words.map(function (w) { return w.logical || w.text || ""; }).join(" ");
      L.meta = isMetaLine(L.textAll);
      L.tokens = L.words.map(function (w) {
        var num = numericTok(w.text);
        return { w: w, num: num, cx: (w.x0 + w.x1) / 2, txt: w.logical || w.text || "" };
      });
    });

    /* خوشه‌بندی ستون‌های عددی از همهٔ کلمات (مستقل از خط) */
    var numTokens = [];
    words.forEach(function (w) {
      if (w.__zenId && metaWords[w.__zenId]) return;
      var num = numericTok(String(w.text || ""));
      if (!num) return;
      /* شمارهٔ تلفن/کد ملی خطوط سرصفحه — اصلاً ستون نیستند */
      if (num.v >= 9000000000 && num.v <= 9999999999) return;
      numTokens.push({ w: w, num: num, cx: (w.x0 + w.x1) / 2, txt: w.logical || w.text || "" });
    });
    numTokens.sort(function (a, b) { return a.cx - b.cx; });
    var clusters = [];
    numTokens.forEach(function (tk) {
      var c = null;
      for (var i = clusters.length - 1; i >= 0; i--) {
        if (Math.abs(clusters[i].cx - tk.cx) <= tol) { c = clusters[i]; break; }
      }
      if (!c) {
        c = { cx: tk.cx, x0: tk.w.x0, x1: tk.w.x1, items: [] };
        clusters.push(c);
      }
      c.items.push(tk);
      c.cx = (c.cx * (c.items.length - 1) + tk.cx) / c.items.length;
      if (tk.w.x0 < c.x0) c.x0 = tk.w.x0;
      if (tk.w.x1 > c.x1) c.x1 = tk.w.x1;
    });
    clusters.forEach(function (c) {
      c.vals = c.items.map(function (tk) { return tk.num.v; });
      c.n = c.items.length;
    });
    clusters.sort(function (a, b) { return b.cx - a.cx; }); /* راست → چپ */

    /* ستون نام کالا = مرکز توکن‌های فارسیِ ۲+ حرف — ستون تعداد همیشه «چپِ»
       نام است (چیدمان RTL: رديف | کد | نام | تعداد | في | مبلغ). ستون کد/ردیف
       که راستِ نام است دیگر هرگز به‌عنوان تعداد انتخاب نمی‌شود (#15). */
    var faCxs = [];
    words.forEach(function (w) {
      var s = String(w.logical || w.text || "");
      if (w.__zenId && metaWords[w.__zenId]) return;
      if (numericTok(s)) return;
      if (faLetters(s) >= 2) faCxs.push((w.x0 + w.x1) / 2);
    });
    faCxs.sort(function (a, b) { return a - b; });
    var nameCx = faCxs.length ? faCxs[Math.floor(faCxs.length / 2)] : null;

    function isSeq1N(vals) {
      if (vals.length < 3) return false;
      if (Math.abs(vals[0] - 1) > 0.01) return false; /* ستون ردیف دقیقاً از ۱ شروع می‌شود */
      var ok = 0;
      for (var i = 0; i < vals.length; i++) {
        var v = vals[i];
        if (Math.abs(v - (i + 1)) <= 1 && Math.abs(v - Math.round(v)) < 0.01) ok++;
      }
      return ok >= Math.max(2, Math.ceil(vals.length * 0.7));
    }
    function allSmallInt(c) {
      if (c.n < 3) return false;
      for (var i = 0; i < c.vals.length; i++) {
        var v = c.vals[i];
        if (v < 0.5 || v > 9999 || Math.abs(v - Math.round(v)) > 0.01) return false;
      }
      return true;
    }

    /* ردیف: ستون شمارهٔ ردیف — فقط وقتی «دو» خوشهٔ ترتیبی هست (ردیف + تعداد
       ۱..N)، راست‌ترین ردیف است و حذف می‌شود؛ تک‌خوشهٔ ترتیبی همان تعداد است */
    var seqClusters = clusters.filter(function (c) { return isSeq1N(c.vals); })
      .sort(function (a, b) { return b.cx - a.cx; }); /* راست → چپ */
    var rowIdxClusters = seqClusters.length >= 2 ? [seqClusters[0]] : [];
    var workClusters = clusters.filter(function (c) { return rowIdxClusters.indexOf(c) < 0; });
    /* واژه‌های ستون شمارهٔ ردیف — در بازیابی ردیف بدون لنگر هرگز «تعداد» برداشته نمی‌شوند */
    var rowIdxWordIds = {};
    rowIdxClusters.forEach(function (c) {
      (c.items || []).forEach(function (tk2) {
        if (!tk2.w.__zenId) tk2.w.__zenId = "w" + (++wordSeq);
        rowIdxWordIds[tk2.w.__zenId] = 1;
      });
    });

    /* شناسایی بهترین سه‌گانهٔ (تعداد، فی، مبلغ) — فقط اگر حداقل ۲ ردیف سازگار باشد */
    var eq = function (a, b) { return Math.abs(a - b) <= Math.max(2, Math.abs(b) * 0.02); };
    /* توجه: nameCx فقط «یک بار» و همان بالا (با فیلتر واژه‌های متا و w.logical)
       محاسبه می‌شود — نسخهٔ تکراری قبلی بدون فیلتر متا، مرکز ستون نام را با
       واژه‌های سرصفحه (شرح کالا/تعداد/فی/مبلغ) به اشتباه جابه‌جا می‌کرد و
       ستون ردیف/کد می‌توانست به‌عنوان «تعداد» انتخاب شود */
    var best = null;
    var smallClusters = workClusters.filter(allSmallInt)
      .filter(function (c) { return nameCx == null || c.cx < nameCx; });
    smallClusters.forEach(function (qc) {
      /* ستون تعداد باید چپِ ستون نام باشد */
      if (nameCx != null && qc.cx > nameCx) return;
      var bigs = workClusters.filter(function (c) {
        if (c === qc) return false;
        var big = 0;
        for (var i = 0; i < c.vals.length; i++) if (c.vals[i] >= 1000) big++;
        return big >= Math.max(2, Math.ceil(c.vals.length * 0.6)) && c.cx < qc.cx;
      });
      bigs.sort(function (a, b) { return b.cx - a.cx; }); /* نزدیک‌ترین به تعداد اول */
      for (var pi = 0; pi < Math.min(3, bigs.length); pi++) {
        for (var tj = pi + 1; tj < Math.min(3, bigs.length); tj++) {
          /* pi ستون نزدیک‌تر (فی)، tj چپ‌تر (مبلغ) — و برعکس هم آزمایش می‌شود */
          [[bigs[pi], bigs[tj]], [bigs[tj], bigs[pi]]].forEach(function (pair) {
            var pc = pair[0], tc = pair[1];
            var score = 0;
            function near(items, tk) {
              var bi = null, bd = 1e9;
              items.forEach(function (a) {
                var d = Math.abs((a.w.y0 + a.w.y1) / 2 - (tk.w.y0 + tk.w.y1) / 2);
                if (d < bd) { bd = d; bi = a; }
              });
              return bd <= 18 ? bi : null;
            }
            pc.items.forEach(function (a) {
              var q = near(qc.items, a), t = near(tc.items, a);
              if (q && t && eq(q.num.v * a.num.v, t.num.v)) { score++; }
            });
            if (score >= 2 && (!best || score > best.score)) best = { score: score, qty: qc, price: pc, total: tc };
          });
        }
      }
    });

    /* اگر سه‌گانهٔ سازگار پیدا نشد: تعداد = خوشهٔ عدد صحیح کوچکِ پرتکرار؛
       فی/مبلغ = دو خوشهٔ عددی بزرگِ چپِ تعداد (چیدمان استاندارد فاکتور RTL) */
    var qtyC, priceC, totalC;
    if (best) { qtyC = best.qty; priceC = best.price; totalC = best.total; }
    else {
      qtyC = null;
      /* ترجیح: خوشه‌های چپِ ستون نام، با بیشترین توکن */
      smallClusters.slice().sort(function (a, b) { return b.n - a.n; }).some(function (c) {
        if (nameCx != null && c.cx > nameCx) return false;
        qtyC = c; return true;
      });
      if (!qtyC) qtyC = smallClusters.length ? smallClusters[0] : null;
      var bigs2 = workClusters.filter(function (c) {
        if (qtyC && c === qtyC) return false;
        var big = 0;
        for (var i = 0; i < c.vals.length; i++) if (c.vals[i] >= 100) big++;
        return big >= Math.max(2, Math.ceil(c.vals.length * 0.6));
      }).sort(function (a, b) { return b.cx - a.cx; });
      if (qtyC) bigs2 = bigs2.filter(function (c) { return c.cx < qtyC.cx; });
      priceC = bigs2.length ? bigs2[0] : null;
      totalC = bigs2.length > 1 ? bigs2[1] : null;
    }

    /* مرز نام کالا: راستِ ستون تعداد تا کد/ردیف */
    /* مرز راست سخت‌گیرانه حذف شد — ستون‌های کد/ردیف خودشان عددی‌اند و با
       numericTok حذف می‌شوند؛ مرز قبلی با خوشه‌های زبالهٔ بین نام و کد،
       کل ستون نام را حذف می‌کرد (#15) */
    var codeBound = Infinity;

    /* ---------- ساخت ردیف‌ها با لنگرِ توکن‌های ستون تعداد ----------
       جدول‌های کج/فشرده خط‌بندی یکدست ندارند؛ هر توکنِ تعداد یک ردیف است
       و بقیهٔ توکن‌ها به نزدیک‌ترین لنگر (در پنجرهٔ عمودی) می‌روند. */
    var rows = [];
    var rowPitch = Math.max(30, imgW * 0.028);
    if (qtyC && qtyC.items.length) {
      var anchors = qtyC.items.slice().sort(function (a, b) {
        return (a.w.y0 + a.w.y1) / 2 - (b.w.y0 + b.w.y1) / 2;
      }).map(function (tk) { return { cy: (tk.w.y0 + tk.w.y1) / 2, qtyTk: tk, priceTk: null, totalTk: null, nameToks: [] }; });
      var win = Math.min(rowPitch * 0.75, 34);
      function nearestAnchor(obj) {
        var w = obj.w || obj;
        var cy = (w.y0 + w.y1) / 2;
        var bi = null, bd = 1e9;
        anchors.forEach(function (a) {
          var d = Math.abs(cy - a.cy);
          if (d < bd) { bd = d; bi = a; }
        });
        return bd <= win ? bi : null;
      }
      /* فی و مبلغ — تخصیص ترتیبی: توکن‌های هر ستون بر اساس y مرتب و یک‌به‌یک
         به لنگرها (ردیف‌ها) متناظر می‌شوند. نسخهٔ قبلی با «کوچک‌ترین برای فی /
         بزرگ‌ترین برای مبلغ» توکن ردیف مجاور را به ردیف اشتباه می‌داد و
         قیمت‌های یکسان را متفاوت می‌نوشت (#15) */
      function assignColumn(col, key) {
        if (!col || !col.items || !col.items.length) return;
        var toks = col.items.slice().sort(function (x, y) {
          return (x.w.y0 + x.w.y1) / 2 - (y.w.y0 + y.w.y1) / 2;
        });
        var used = new Array(anchors.length).fill(false);
        toks.forEach(function (tk) {
          var cy = (tk.w.y0 + tk.w.y1) / 2;
          var bi = -1, bd = 1e9;
          for (var i = 0; i < anchors.length; i++) {
            if (used[i]) continue;
            var d = Math.abs(cy - anchors[i].cy);
            if (d < bd) { bd = d; bi = i; }
          }
          if (bi < 0 || bd > win) return;
          used[bi] = true;
          anchors[bi][key] = tk;
        });
      }
      assignColumn(priceC, "priceTk");
      assignColumn(totalC, "totalTk");
      /* نام کالا — بر اساس هندسه از همهٔ کلمات (مستقل از خط)؛
         واژه‌های سرصفحه و توکن‌های عددی/زباله هرگز در نام نمی‌آیند */
      words.forEach(function (w) {
        var raw = String(w.text || "");
        if (w.__zenId && metaWords[w.__zenId]) return;
        if (numericTok(raw)) return;
        var dgt = raw.replace(/[^0-9\u06F0-\u06F9\u0660-\u0669]/g, "").length;
        var ltr = faLetters(raw) + raw.replace(/[^A-Za-z]/g, "").length;
        if (dgt > 0 && ltr < 2) return;
        if (ltr === 1) return; /* توکن تک‌حرفی («ا»/«۲ـا» جداافتادهٔ رديف) زباله است */
        var cx = (w.x0 + w.x1) / 2;
        if (qtyC && cx < qtyC.x1 - 4) return;
        if (cx > codeBound) return;
        var a = nearestAnchor(w);
        if (a) a.nameToks.push({ w: w, txt: w.logical || w.text || "" });
      });
      anchors.forEach(function (a) {
        /* ترتیب نام: اول جعبهٔ راست‌تر، بعد ترتیب منطقی داخل جعبه — نام
           دقیقاً همان‌طور که چاپ شده خوانده می‌شود، نه واژگون */
        a.nameToks.sort(function (x, y) {
          var bx = (x.w.boxX != null) ? x.w.boxX : x.w.x0;
          var by = (y.w.boxX != null) ? y.w.boxX : y.w.x0;
          if (bx !== by) return by - bx;
          return (x.w.tokIdx || 0) - (y.w.tokIdx || 0);
        });
        var name = a.nameToks.map(function (tk) { return (tk.txt || "").trim(); }).filter(Boolean).join(" ")
          .replace(/[\u0640]+/g, " ").replace(/\s+/g, " ").trim();
        if (!name || name.length < 2) return;
        /* خطوط متادیتا (جمع کل فاکتور، شماره، تاریخ و...) ردیف نیستند */
        if (isMetaLine(name)) return;
        if (!hasDigit(normalizeDigits(name)) && name.replace(/[^A-Za-z\u0600-\u06FF]/g, "").length < 2) return;
        /* نام بدون هیچ حرف فارسی فقط اگر لاتینِ معنادار (۳+ حرف بدون رقم) باشد */
        if (!/[\u0600-\u06FF]/.test(name) && (name.replace(/[^A-Za-z]/g, "").length < 3 || hasDigit(name))) return;
        rows.push({ name: name, qtyTk: a.qtyTk, priceTk: a.priceTk, totalTk: a.totalTk, y: a.cy });
      });

      /* بازیابی ردیف‌های بدون لنگر (#15 — «تعداد کمتر شناسایی می‌شود»):
         هر خطی که نام + عدد دارد ولی هیچ لنگری در پنجرهٔ عمودی‌اش نیست،
         یک ردیف مستقل است — لنگرِ تعداد آن خط را OCR ناخوانا کرده. */
      var assigned = {};
      anchors.forEach(function (a) {
        [a.qtyTk, a.priceTk, a.totalTk].forEach(function (tk) {
          if (tk && tk.w) { if (!tk.w.__zenId) tk.w.__zenId = "w" + (++wordSeq); assigned[tk.w.__zenId] = 1; }
        });
        a.nameToks.forEach(function (nt) {
          if (nt.w) { if (!nt.w.__zenId) nt.w.__zenId = "w" + (++wordSeq); assigned[nt.w.__zenId] = 1; }
        });
      });
      lines.forEach(function (L) {
        if (L.meta) return;
        var cy = (L.top + L.bot) / 2;
        for (var ai = 0; ai < anchors.length; ai++) {
          if (Math.abs(anchors[ai].cy - cy) <= win) return; /* این خط مال یک ردیف لنگردار است */
        }
        var nums = [], nms = [];
        L.tokens.forEach(function (tk) {
          if (!tk.w.__zenId) tk.w.__zenId = "w" + (++wordSeq);
          if (assigned[tk.w.__zenId]) return;
          if (tk.w.__zenId && rowIdxWordIds[tk.w.__zenId]) return; /* ستون شمارهٔ ردیف ≠ تعداد */
          if (tk.w.__zenId && metaWords[tk.w.__zenId]) return;
          if (tk.num) nums.push(tk);
          else if (RE_RTL.test(tk.txt) && faLetters(tk.txt) >= 2) nms.push(tk);
        });
        if (!nums.length || !nms.length) return;
        var ns = nums.slice().sort(function (a, b) { return b.cx - a.cx; }); /* راست → چپ */
        var qtyTk = null;
        for (var qi = 0; qi < ns.length; qi++) {
          var vq = ns[qi].num.v;
          if (vq >= 1 && vq <= 999 && Math.abs(vq - Math.round(vq)) < 0.01) { qtyTk = ns[qi]; break; }
        }
        if (!qtyTk) qtyTk = ns[0];
        var priceTk = null, totalTk = null;
        for (var ri = 0; ri < ns.length; ri++) {
          if (ns[ri] === qtyTk) continue;
          if (ns[ri].num.v >= 1000) { priceTk = ns[ri]; break; }
        }
        if (priceTk) {
          for (var rj = ri + 1; rj < ns.length; rj++) {
            if (ns[rj].num.v >= 1000) { totalTk = ns[rj]; break; }
          }
        }
        nms.sort(function (x, y) {
          var bx = (x.w.boxX != null) ? x.w.boxX : x.w.x0;
          var by = (y.w.boxX != null) ? y.w.boxX : y.w.x0;
          if (bx !== by) return by - bx;
          return (x.w.tokIdx || 0) - (y.w.tokIdx || 0);
        });
        var nm = nms.map(function (tk) { return (tk.txt || "").trim(); }).filter(Boolean).join(" ")
          .replace(/[\u0640]+/g, " ").replace(/\s+/g, " ").trim();
        if (!nm || nm.length < 2) return;
        rows.push({ name: nm, qtyTk: qtyTk, priceTk: priceTk, totalTk: totalTk, y: cy, fb: 1 });
      });
      rows.sort(function (a, b) { return a.y - b.y; });
    } else {
      /* حالت بدون ستون تعداد — خط‌محور */
      lines.forEach(function (L) {
        if (L.meta) return;
        var nums = L.tokens.filter(function (tk) { return tk.num; });
        var nameToks = L.tokens.filter(function (tk) { return !tk.num && RE_RTL.test(tk.txt); });
        if (!nums.length || !nameToks.length) return;
        nameToks.sort(function (x, y) {
          var bx = (x.w.boxX != null) ? x.w.boxX : x.w.x0;
          var by = (y.w.boxX != null) ? y.w.boxX : y.w.x0;
          if (bx !== by) return by - bx;
          return (x.w.tokIdx || 0) - (y.w.tokIdx || 0);
        });
        var name = nameToks.map(function (tk) { return (tk.txt || "").trim(); }).filter(Boolean).join(" ")
          .replace(/[\u0640]+/g, " ").replace(/\s+/g, " ").trim();
        if (!name || name.length < 2) return;
        rows.push({ name: name, qtyTk: nums[0] || null, priceTk: nums[1] || null, totalTk: nums[2] || null, y: L.cy });
      });
    }

    /* تبدیل به ردیف نهایی + جبر راستی‌آزمایی و اصلاح */
    var eq = function (a, b) { return Math.abs(a - b) <= Math.max(2, Math.abs(b) * 0.02); };
    var items = [];
    rows.forEach(function (rw) {
      var qty = rw.qtyTk ? rw.qtyTk.num.v : null;
      var price = rw.priceTk ? rw.priceTk.num.v : null;
      var total = rw.totalTk ? rw.totalTk.num.v : null;
      var ok = false;
      if (qty != null && price != null && total != null) {
        /* مقدار خام حفظ می‌شود — بازیابی کامل با کاندیدها در enrichRows انجام می‌شود
           (نسخهٔ قبلی اینجا «مبلغ÷تعداد» را جایگزین فی می‌کرد و فی درست را خراب می‌کرد) */
        ok = eq(qty * price, total);
      } else if (qty != null && total != null && (price == null || price <= 0)) {
        var u2 = total / qty;
        if (u2 > 0 && Math.abs(u2 - Math.round(u2)) <= 0.02) { price = Math.round(u2); ok = true; }
        else if (u2 > 0) { price = u2; }
      } else if (price != null && total != null && (qty == null || qty <= 0)) {
        var q2 = total / price;
        if (q2 > 0 && Math.abs(q2 - Math.round(q2)) <= 0.02) { qty = Math.round(q2); ok = true; }
      } else if (price != null && qty == null && total == null) {
        qty = 1; total = price;
      } else if (total != null && qty == null && price == null) {
        qty = 1; price = total;
      } else if (qty != null && price != null && total == null) {
        total = qty * price;
      }
      if (qty != null && qty > 100000) qty = null;
      if (price != null && (price > 999999999999 || price < 0)) price = null;
      if (total != null && (total > 999999999999 || total < 0)) total = null;
      if (qty == null || qty <= 0) qty = 0;
      if (price == null || price < 0) price = 0;
      if (total == null || total < 0) total = 0;
      if (!qty && !price && !total) return;
      items.push({
        name: rw.name,
        qty: qty,
        price: price,
        total: total || qty * price,
        ok: ok,
        y: rw.y,
        pb: rw.priceTk && rw.priceTk.w ? [rw.priceTk.w.x0, rw.priceTk.w.y0, rw.priceTk.w.x1, rw.priceTk.w.y1] : null,
        tb: rw.totalTk && rw.totalTk.w ? [rw.totalTk.w.x0, rw.totalTk.w.y0, rw.totalTk.w.x1, rw.totalTk.w.y1] : null,
        pd: rw.priceTk && rw.priceTk.num ? rw.priceTk.num.digits : null,
        td: rw.totalTk && rw.totalTk.num ? rw.totalTk.num.digits : null
      });
    });
    rows = items;

    /* جمع کل فاکتور از خطوط متادیتا — نزدیک‌ترین به Σمبلغ کل ردیف‌ها */
    var sumTotals = rows.reduce(function (a, r) { return a + r.total; }, 0);
    var candidates = [];
    lines.forEach(function (L) {
      if (!L.meta) return;
      L.tokens.forEach(function (tk) {
        if (tk.num && tk.num.v >= 1000) candidates.push(tk.num.v);
      });
    });
    var invoiceTotal = null;
    if (candidates.length && sumTotals > 0) {
      var bd = 1e18, bv = null;
      candidates.forEach(function (v) {
        var d = Math.abs(v - sumTotals);
        if (d < bd) { bd = d; bv = v; }
      });
      /* فقط مقدار نزدیک به جمع ردیف‌ها معتبر است */
      if (bv != null && bd <= Math.max(5000, sumTotals * 0.12)) invoiceTotal = bv;
    }

    /* تعداد کل اقلام فاکتور (مثل ۱۳۵) — فقط برای نمایش/مقایسه.
       کوتاه‌سازی تعداد ردیف‌ها با این عدد ممنوع است — ارقام درست را خراب می‌کرد (#15).
       اختلاف با جمع تعداد در enrichRows فقط با جای‌جایی رقمیِ اثبات‌شده حل می‌شود. */
    var itemCount = null;
    var icCands = [];
    lines.forEach(function (L) {
      if (!L.meta) return;
      var t = normalizeDigits(L.textAll).replace(/[\u0640]/g, "");
      if (t.indexOf("جمع") < 0 && t.indexOf("كل") < 0 && t.indexOf("کل") < 0) return;
      L.tokens.forEach(function (tk) {
        if (tk.num && tk.num.v >= 1 && tk.num.v <= 9999 && Math.abs(tk.num.v - Math.round(tk.num.v)) < 0.01) icCands.push(Math.round(tk.num.v));
      });
    });
    /* تعداد کل اقلام فقط برای نمایش/پشتیبان استفاده می‌شود — هرگز مقدار تعداد
       ردیف‌ها دستکاری نمی‌شود (#15: «کوتاه‌سازی» قبلی تعداد صحیح را خراب می‌کرد) */
    /* بلوک کوتاه‌سازی تعداد با تعداد اقلام اعلام‌شده — حذف کامل شد:
       هم کد مرده بود (&& false) و هم اگر روشن می‌شد، تعدادها را از «چپ»
       می‌برید (۱۳۵۱→۱۳) که با قصد سندشدهٔ «حذف رقم آخر» در تضاد بود.
       تعداد دیگر فقط با تبدیل رقم اثبات‌شدهٔ جبری تغییر می‌کند. */

    var __dbg = { rows: rows, invoiceTotal: invoiceTotal, itemCount: itemCount, sumTotals: sumTotals,
      debug: { qtyC: qtyC ? { cx: qtyC.cx, vals: qtyC.vals } : null,
        priceC: priceC ? { cx: priceC.cx, vals: priceC.vals } : null,
        totalC: totalC ? { cx: totalC.cx, vals: totalC.vals } : null,
        clusters: clusters.map(function (c) { return { cx: Math.round(c.cx), n: c.n, vals: c.vals.map(function (v) { return Math.round(v); }) }; }),
        nameCx: nameCx } };
    try { if (ZEN_DEBUG) window.__zenParseDbg = __dbg; } catch (e) {}
    return __dbg;
  }


  /* ============================================================
     سازندهٔ XLSX (بدون وابستگی — ZIP ذخیره‌شده + XML شیت RTL)
     ============================================================ */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(buf) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    var enc = new TextEncoder();
    var chunks = [], central = [], offset = 0;
    files.forEach(function (f) {
      var nameB = enc.encode(f.name);
      var dataB = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data);
      var crc = crc32(dataB);
      /* سرآیند محلی (۳۰ بایت) + نام + داده */
      var head = new Uint8Array(30 + nameB.length);
      var dv = new DataView(head.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);        /* نسخهٔ لازم */
      dv.setUint16(6, 0x0800, true);    /* نام‌های UTF-8 */
      dv.setUint16(8, 0, true);         /* روش ذخیره (بدون فشرده‌سازی) */
      dv.setUint16(10, 0, true);        /* زمان */
      dv.setUint16(12, 0, true);        /* تاریخ */
      dv.setUint32(14, crc, true);
      dv.setUint32(18, dataB.length, true);
      dv.setUint32(22, dataB.length, true);
      dv.setUint16(26, nameB.length, true);
      dv.setUint16(28, 0, true);
      head.set(nameB, 30);
      var raw = new Uint8Array(head.length + dataB.length);
      raw.set(head, 0); raw.set(dataB, head.length);
      chunks.push(raw);
      /* سرآیند مرکزی (۴۶ بایت) + نام */
      var c = new Uint8Array(46 + nameB.length);
      var dv2 = new DataView(c.buffer);
      dv2.setUint32(0, 0x02014b50, true);
      dv2.setUint16(4, 20, true);
      dv2.setUint16(6, 20, true);
      dv2.setUint16(8, 0x0800, true);
      dv2.setUint16(10, 0, true);
      dv2.setUint16(12, 0, true);
      dv2.setUint16(14, 0, true);
      dv2.setUint32(16, crc, true);
      dv2.setUint32(20, dataB.length, true);
      dv2.setUint32(24, dataB.length, true);
      dv2.setUint16(28, nameB.length, true);
      dv2.setUint16(30, 0, true);
      dv2.setUint16(32, 0, true);
      dv2.setUint16(34, 0, true);
      dv2.setUint16(36, 0, true);
      dv2.setUint32(38, 0, true);
      dv2.setUint32(42, offset, true);
      c.set(nameB, 46);
      central.push(c);
      offset += raw.length;
    });
    var centralLen = 0;
    central.forEach(function (c) { centralLen += c.length; });
    var end = new Uint8Array(22);
    var dv3 = new DataView(end.buffer);
    dv3.setUint32(0, 0x06054b50, true);
    dv3.setUint16(8, files.length, true);
    dv3.setUint16(10, files.length, true);
    dv3.setUint32(12, centralLen, true);
    dv3.setUint32(16, offset, true);
    var all = chunks.concat(central, [end]);
    var total = 0; all.forEach(function (c) { total += c.length; });
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (c) { out.set(c, pos); pos += c.length; });
    return out;
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function colRef(i) {
    var s = "";
    i++;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = ~~((i - 1) / 26); }
    return s;
  }
  function sheetXml(rows) {
    var maxC = 0;
    rows.forEach(function (r) { if (r.length > maxC) maxC = r.length; });
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="18"/>' +
      '<sheetData>';
    rows.forEach(function (r, ri) {
      xml += '<row r="' + (ri + 1) + '">';
      for (var c = 0; c < r.length; c++) {
        var v = r[c], ref = colRef(c) + (ri + 1);
        if (typeof v === "number" && isFinite(v)) {
          xml += '<c r="' + ref + '"><v>' + v + '</v></c>';
        } else {
          xml += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
        }
      }
      xml += '</row>';
    });
    xml += '</sheetData></worksheet>';
    return xml;
  }
  function buildXlsx(sheets) {
    var enc = new TextEncoder();
    var files = [];
    files.push({ name: "[Content_Types].xml", data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join("") + '</Types>') });
    files.push({ name: "_rels/.rels", data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') });
    files.push({ name: "xl/workbook.xml", data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map(function (s, i) { return '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join("") + '</sheets></workbook>') });
    files.push({ name: "xl/_rels/workbook.xml.rels", data: enc.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join("") + '</Relationships>') });
    sheets.forEach(function (s, i) {
      files.push({ name: "xl/worksheets/sheet" + (i + 1) + ".xml", data: enc.encode(sheetXml(s.rows)) });
    });
    return new Blob([zipStore(files)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  function downloadBlob(blob, name) {
    if (window.AndroidBridge && window.AndroidBridge.saveFile) {
      blob.arrayBuffer().then(function (ab) {
        var b = new Uint8Array(ab), out = "";
        for (var i = 0; i < b.length; i += 32768) out += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 32768)));
        window.AndroidBridge.saveFile(name, btoa(out));
      });
      return;
    }
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  /* ============================================================
     رابط کاربری اسکن
     ============================================================ */
  var ov = null;
  var state = { images: [], rows: [], products: [], stores: [], persons: [], meta: null, rawText: "",
    mode: jget("zen_scan_mode", "local") === "cloud" ? "cloud" : "local" };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function toast(msg, bad) {
    var t = el("div", "zen-scan-toast" + (bad ? " bad" : ""), msg);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add("show"); }, 20);
    setTimeout(function () { t.classList.remove("show"); setTimeout(function () { t.remove(); }, 400); }, 3400);
  }
  /* فوکوس برنامه‌ای مجاز — گارد کیبورد (kbGuard) فوکوس‌های بدون لمس را blur
     می‌کند؛ با __zenAllowFocus، فوکوسِ هدف‌مند پس از خطای اعتبارسنجی هم
     صفحه‌کلید را باز می‌کند (باگ «فیلد کلید قفل است» در دستگاه لمسی) */
  function focusEditable(inp) {
    try { window.__zenAllowFocus = inp; } catch (e) {}
    try { inp.focus(); } catch (e2) {}
  }

  function buildOverlay() {
    var o = el("div", "zen-scan-overlay");
    var sheet = el("div", "zen-scan-sheet");
    o.appendChild(sheet);

    var head = el("div", "zen-scan-head");
    var ttl = el("div", "zen-scan-title", "اسکن فاکتور خرید");
    var x = el("button", "zen-scan-close");
    x.type = "button"; x.setAttribute("aria-label", "بستن");
    x.textContent = "✕";
    x.addEventListener("click", function () { closeScanner(); });
    head.appendChild(ttl); head.appendChild(x);
    sheet.appendChild(head);

    var prog = el("div", "zen-scan-progress");
    prog.style.display = "none";
    var progBar = el("div", "zen-scan-progress-bar");
    var progText = el("div", "zen-scan-progress-text", "");
    var progCancel = el("button", "zen-scan-btn zen-scan-cancelbtn", "✕ لغو اسکن");
    progCancel.type = "button";
    progCancel.style.display = "none";
    progCancel.addEventListener("click", function () { scanCancel(); });
    prog.appendChild(progBar); prog.appendChild(progText); prog.appendChild(progCancel);
    sheet.appendChild(prog);

    var body = el("div", "zen-scan-body");
    sheet.appendChild(body);

    o.addEventListener("click", function (e) { if (e.target === o) closeScanner(); });
    document.body.appendChild(o);
    return { ov: o, sheet: sheet, body: body, prog: prog, progBar: progBar, progText: progText, progCancel: progCancel };
  }

  function setProgress(text, pct) {
    if (!ui) return;
    if (text == null) { ui.prog.style.display = "none"; return; }
    ui.prog.style.display = "";
    ui.progText.textContent = text;
    ui.progBar.style.width = (pct == null ? 8 : Math.max(4, Math.min(100, pct))) + "%";
  }

  /* ---------- کنترل لغو اسکن — دکمهٔ «لغو» در حین اسکن + توقف واقعی کار ----------
     هر اسکن با scanBegin یک شناسهٔ نوبت (seq) می‌گیرد؛ لغو، نوبت را باطل می‌کند،
     درخواست HTTP جاری با AbortController قطع می‌شود و حلقهٔ صفحات بعدی ادامه
     پیدا نمی‌کند. بستن پنجرهٔ اسکن هم اسکن جاری را لغو می‌کند. */
  var scanCtl = { seq: 0, active: false, aborter: null };
  function scanBegin() {
    scanCtl.seq++;
    scanCtl.active = true;
    scanCtl.aborter = (typeof AbortController !== "undefined") ? new AbortController() : null;
    setScanCancelVisible(true);
    return scanCtl.seq;
  }
  function scanActive(seq) { return scanCtl.active && scanCtl.seq === seq; }
  function scanSignal(seq) { return (scanActive(seq) && scanCtl.aborter) ? scanCtl.aborter.signal : null; }
  function scanEnd(seq) { if (scanCtl.seq === seq) { scanCtl.active = false; setScanCancelVisible(false); } }
  function scanCancel(silent) {
    if (!scanCtl.active) return false;
    scanCtl.active = false;
    scanCtl.seq++;
    if (scanCtl.aborter) { try { scanCtl.aborter.abort(); } catch (e) {} }
    /* کارگر تسرکت در حال کار هم آزاد می‌شود — پشتیبان بعدی کارگر تازه می‌سازد */
    try { if (tessWorker) { tessWorker.terminate(); tessWorker = null; } } catch (eT) {}
    setProgress(null);
    setScanCancelVisible(false);
    if (!silent) toast("اسکن لغو شد", true);
    if (ui) renderPicker();
    return true;
  }
  function setScanCancelVisible(v) { if (ui && ui.progCancel) ui.progCancel.style.display = v ? "" : "none"; }

  /* ---------- صفحهٔ ۱: انتخاب تصویر ---------- */
  function renderPicker() {
    if (!ui) return; /* پنجره بسته شده — رندر بدون پنجره ممنوع */
    var b = ui.body;
    b.innerHTML = "";
    state.images.forEach(function (im, i) {
      var thumb = el("div", "zen-scan-thumb");
      var img = el("img");
      img.src = im.dataUrl;
      thumb.appendChild(img);
      var rm = el("button", "zen-scan-thumb-rm");
      rm.type = "button"; rm.textContent = "✕";
      rm.addEventListener("click", function () { state.images.splice(i, 1); renderPicker(); });
      thumb.appendChild(rm);
      b.appendChild(thumb);
    });

    /* دو دکمهٔ مستقل: دوربین و انتخاب از حافظه — روی وب و اندروید هر دو موجود است */
    var pickrow = el("div", "zen-scan-pickrow");
    var pick = el("button", "zen-scan-btn zen-scan-primary");
    pick.type = "button";
    pick.innerHTML = "📷 عکس با دوربین";
    pick.addEventListener("click", function () { ensureInput(); camInput.click(); });
    pickrow.appendChild(pick);
    var pickFile = el("button", "zen-scan-btn");
    pickFile.type = "button";
    pickFile.innerHTML = "📁 انتخاب از حافظه / گالری";
    pickFile.addEventListener("click", function () { ensureInput(); fileInput.click(); });
    pickrow.appendChild(pickFile);
    b.appendChild(pickrow);

    var hint = el("div", "zen-scan-hint", "تصویر باید واضح، صاف و پرنور باشد؛ همهٔ ردیف‌ها داخل کادر تصویر باشند. هر تعداد صفحه می‌توانید اضافه کنید.");
    b.appendChild(hint);

    /* انتخاب موتور: محلی (پیش‌فرض، آفلاین) یا ابری Gemini (اختیاری، دقیق‌تر) */
    var modewrap = el("div", "zen-scan-modewrap");
    var modelbl = el("div", "zen-scan-modelbl", "موتور شناسایی:");
    modewrap.appendChild(modelbl);
    var modebtns = el("div", "zen-scan-moderow");
    var btnLocal = el("button", "zen-scan-mode" + (state.mode === "cloud" ? "" : " on"));
    btnLocal.type = "button";
    btnLocal.textContent = "⚙ محلی (آفلاین)";
    var btnCloud = el("button", "zen-scan-mode" + (state.mode === "cloud" ? " on" : ""));
    btnCloud.type = "button";
    btnCloud.textContent = "☁ ابری (Gemini — دقیق‌تر)";
    modebtns.appendChild(btnLocal); modebtns.appendChild(btnCloud);
    modewrap.appendChild(modebtns);

    /* پیکربندی موتور ابری — انتخاب مدل در زمان اسکن + بروزرسانی فهرست + تست ارتباط
       همه‌چیز از لایهٔ مرکزی ZenAI (zen-ai.js) خوانده می‌شود: یک وضعیت مشترک برای
       تنظیمات، پنجرهٔ اسکن و هر مصرف‌کنندهٔ دیگر؛ کلید فقط از مخزن امن. */
    var cloudcfg = el("div", "zen-scan-cloudcfg");
    cloudcfg.style.display = state.mode === "cloud" ? "" : "none";
    var zenai = window.ZenAI;

    var chip = el("div", "zen-ai-row");
    var chipLbl = el("span", "zen-ai-status");
    chip.appendChild(chipLbl);
    var goAi = el("button", "zen-scan-btn small");
    goAi.type = "button";
    goAi.textContent = "⚙ تنظیمات هوش مصنوعی";
    goAi.addEventListener("click", function () {
      if (window.zenOpenAiSettings) window.zenOpenAiSettings();
      else if (window.zenGoSettings) { closeScanner(); window.zenGoSettings(); }
    });
    chip.appendChild(goAi);
    cloudcfg.appendChild(chip);

    var mdlF = el("div", "zen-scan-field");
    mdlF.appendChild(el("label", null, "مدل ابری این اسکن:"));
    var mdlRow = el("div", "zen-ai-row");
    var mdlSel = el("select", "zen-scan-in");
    mdlSel.dir = "ltr";
    var refBtn = el("button", "zen-scan-btn small");
    refBtn.type = "button";
    refBtn.textContent = "🔄";
    refBtn.title = "بروزرسانی فهرست مدل‌ها از سرور گوگل";
    var tstBtn = el("button", "zen-scan-btn small");
    tstBtn.type = "button";
    tstBtn.textContent = "🔌 تست ارتباط";
    tstBtn.title = "ارسال پیام آزمایشی واقعی به مدل انتخابی و نمایش زمان رفت‌وبرگشت";
    mdlRow.appendChild(mdlSel); mdlRow.appendChild(refBtn); mdlRow.appendChild(tstBtn);
    mdlF.appendChild(mdlRow);
    var mdlStatus = el("div", "zen-ai-status");
    mdlF.appendChild(mdlStatus);
    cloudcfg.appendChild(mdlF);

    function refreshChip(st) {
      chipLbl.className = "zen-ai-status " + (st.hasKey ? "zen-ai-ok" : "zen-ai-bad");
      chipLbl.textContent = st.hasKey
        ? "کلید API ثبت شده ✓ (مخزن رمزنگاری‌شده)"
        : "کلید API ثبت نشده ✗ — از تنظیمات هوش مصنوعی ثبت کنید";
    }
    function fillModels(st) {
      mdlSel.innerHTML = "";
      (st.list || []).forEach(function (m) {
        var o = el("option", null, m);
        o.value = m;
        mdlSel.appendChild(o);
      });
      if (st.model) mdlSel.value = st.model;
      mdlStatus.className = "zen-ai-status";
      mdlStatus.textContent = st.listSource === "server"
        ? ((st.list || []).length + " مدل از سرور — آخرین بروزرسانی: " + fmtTime(st.listUpdatedAt))
        : "فهرست پیش‌فرض — با دکمهٔ 🔄 مدل‌های موجود در حساب شما از سرور گرفته می‌شود";
    }
    function paintAi(st) { refreshChip(st); fillModels(st); }
    if (zenai) {
      zenai.ready.then(function () { paintAi(zenai.getState()); });
      /* هر renderPicker از اشتراک قبلی آزاد می‌شود — نشتی شنونده روی DOM جدا */
      if (ui) {
        if (ui.zenAiUnsub) { try { ui.zenAiUnsub(); } catch (eU1) {} }
        ui.zenAiUnsub = zenai.subscribe(function (st) { paintAi(st); });
      }
      mdlSel.addEventListener("change", function () { zenai.setSelectedModel(mdlSel.value); });
      refBtn.addEventListener("click", function () {
        refBtn.disabled = true; refBtn.textContent = "…";
        mdlStatus.className = "zen-ai-status";
        mdlStatus.textContent = "در حال دریافت فهرست مدل‌ها از سرور…";
        zenai.refreshAvailableModelsFromApi().then(function (r) {
          if (r.ok) { toast(r.message); paintAi(zenai.getState()); }
          else { mdlStatus.className = "zen-ai-status zen-ai-bad"; mdlStatus.textContent = "✗ " + r.message; }
        }).then(function () { refBtn.disabled = false; refBtn.textContent = "🔄"; });
      });
      tstBtn.addEventListener("click", function () {
        var model = mdlSel.value;
        if (!model) { toast("مدلی انتخاب نشده است", true); return; }
        tstBtn.disabled = true;
        mdlStatus.className = "zen-ai-status";
        mdlStatus.textContent = "در حال تست ارتباط با " + model + " …";
        zenai.testConnection(model).then(function (res) {
          mdlStatus.className = "zen-ai-status " + (res.ok ? "zen-ai-ok" : "zen-ai-bad");
          mdlStatus.textContent = res.ok
            ? "✓ ارتباط موفق با " + res.model + " — زمان رفت‌وبرگشت: " + res.latencyMs + " میلی‌ثانیه (" + (res.latencyMs / 1000).toFixed(2) + " ثانیه)"
            : "✗ ارتباط ناموفق: " + res.message;
        }).then(function () { tstBtn.disabled = false; });
      });
    } else {
      mdlStatus.className = "zen-ai-status zen-ai-bad";
      mdlStatus.textContent = "✗ لایهٔ ZenAI بارگیری نشده است — صفحه را بروزرسانی کنید";
      chipLbl.className = "zen-ai-status zen-ai-bad";
      chipLbl.textContent = "کلید API: وضعیت نامشخص";
    }

    var cloudhint = el("div", "zen-scan-hint",
      "مدل را همین‌جا برای این اسکن انتخاب کنید؛ فهرست با 🔄 از سرور گوگل بروزرسانی می‌شود و «تست ارتباط» پیش از اسکن، سلامت مدل و سهمیه را با زمان‌سنجی واقعی نشان می‌دهد.");
    cloudcfg.appendChild(cloudhint);
    modewrap.appendChild(cloudcfg);
    b.appendChild(modewrap);

    function persistMode() {
      jset("zen_scan_mode", state.mode);
    }
    btnLocal.addEventListener("click", function () {
      state.mode = "local"; persistMode(); renderPicker();
    });
    btnCloud.addEventListener("click", function () {
      state.mode = "cloud"; persistMode(); renderPicker();
    });

    var start = el("button", "zen-scan-btn zen-scan-go");
    start.type = "button";
    start.textContent = state.mode === "cloud" ? "شروع شناسایی با موتور ابری" : "شروع شناسایی هوشمند";
    start.disabled = !state.images.length;
    start.addEventListener("click", function () { runScan().catch(function (e) { setProgress(null); toast(e.message || String(e), true); }); });
    b.appendChild(start);
    b.appendChild(el("div", "zen-scan-hint", state.images.length
      ? ("تصاویر آماده: " + state.images.length)
      : "ابتدا تصویر فاکتور را با دوربین یا از حافظه اضافه کنید تا دکمهٔ شروع فعال شود."));
  }

  var fileInput = null, camInput = null;
  function handleFiles(fs) {
    if (!fs || !fs.length) return;
    Promise.all(Array.prototype.slice.call(fs).map(function (f) {
      return fileToImage(f).then(function (img) {
        var c = preprocess(img);
        return { dataUrl: c.toDataURL("image/jpeg", 0.92), canvas: c };
      });
    })).then(function (imgs) {
      state.images = state.images.concat(imgs);
      renderPicker();
    }).catch(function (e) { toast(e.message || String(e), true); });
  }
  function ensureInput() {
    if (fileInput) return;
    /* ورودی گالری/حافظه — بدون capture؛ هم فایل هم دوربین در همهٔ پلتفرم‌ها */
    fileInput = el("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    fileInput.multiple = true;
    fileInput.style.display = "none";
    fileInput.addEventListener("change", function () {
      var fs = Array.prototype.slice.call(fileInput.files || []);
      fileInput.value = "";
      handleFiles(fs);
    });
    document.body.appendChild(fileInput);
    /* ورودی دوربین — capture=environment دوربین را باز می‌کند (وب موبایل + اندروید) */
    camInput = el("input");
    camInput.type = "file";
    camInput.accept = "image/*";
    camInput.style.display = "none";
    camInput.setAttribute("capture", "environment");
    camInput.addEventListener("change", function () {
      var fs = Array.prototype.slice.call(camInput.files || []);
      camInput.value = "";
      handleFiles(fs);
    });
    document.body.appendChild(camInput);
  }

  /* ---------- اجرای OCR روی همهٔ تصاویر ---------- */
  function runScan() {
    if (!state.images.length) return Promise.resolve();
    if (scanCtl.active) { toast("یک اسکن در حال اجراست — ابتدا آن را لغو کنید", true); return Promise.resolve(); }
    var seq = scanBegin();
    /* شمارنده‌های مالی هر دستهٔ اسکن تازه — تجمیع مالیات/تخفیف فاکتور قبلی ممنوع */
    state.tax = null;
    state.discount = null;
    state.subtotal = null;
    state.invoiceTotal = null;
    state.itemCount = null;
    var job = (state.mode === "cloud") ? runScanCloud(seq) : runScanLocal(seq);
    return job.then(function (r) { scanEnd(seq); return r; }, function (e) { scanEnd(seq); throw e; });
  }

  function runScanLocal(seq) {
    /* موتور انتخابی کاربر: ابری (Gemini) یا محلی (آفلاین) — دو مسیر کاملاً مجزا */
    return ensurePpOcr(function (t) { setProgress(t, 6); })
      .catch(function () { return null; })
      .then(function (engine) {
        if (!scanActive(seq)) return null;
        if (!engine) return runScanTesseract(seq);
        var allRows = [], allWords = [], i = 0;
        var tessTookOver = false; /* پس از واگذاری به تسرکت، حلقهٔ محلی ادامه نکند */
        function next() {
          if (tessTookOver || !scanActive(seq)) return Promise.resolve();
          if (i >= state.images.length) return Promise.resolve();
          var img = state.images[i];
          i++;
          var base = 8 + ((i - 1) / state.images.length) * 84;
          var span = 84 / state.images.length;
          setProgress("تشخیص نواحی متنی صفحهٔ " + i + " از " + state.images.length + "…", base + span * 0.15);
          var cancelledFn = function () { return !scanActive(seq); };
          return engine.recognize(img.canvas, function (done, total) {
            setProgress("بازشناسی متن " + done + "/" + total + "…", base + span * (0.15 + 0.8 * done / Math.max(1, total)));
          }, cancelledFn).catch(function (e) {
            /* لغو وسط استنتاج → خاموش؛ خطای واقعی wasm/OOM → موتور پشتیبان
               تسرکت برای «بقیهٔ» صفحات — نه از دست رفتن کل اسکن */
            if (e && e.zenCancel) return null;
            if (!scanActive(seq)) return null;
            ppEngine = null;
            tessTookOver = true;
            toast("موتور پردازش تصویر خطا داد — ادامه با موتور پشتیبان…", true);
            return runScanTesseract(seq).then(function () { return "__tess_done__"; });
          }).then(function (words) {
            if (words === "__tess_done__") return null; /* مسیر پشتیبان خودش UI را ساخت */
            if (!scanActive(seq)) return null;
            if (!words) return null;
            var parsed = parseWordsToRows(words, img.canvas.width);
            allWords = allWords.concat(words);
            try { if (ZEN_DEBUG) { window.__zenWords = allWords; window.__zenParseDbg = parsed.debug; } } catch (e) {}
            if (parsed.invoiceTotal != null) {
              /* اسکن چندصفحه‌ای: عددی نگه داشته می‌شود که به جمع ردیف‌ها نزدیک‌تر است */
              var rs = 0;
              allRows.forEach(function (x) { rs += (x.qty || 0) * (x.price || 0); });
              if (state.invoiceTotal == null || Math.abs(parsed.invoiceTotal - rs) < Math.abs(state.invoiceTotal - rs)) state.invoiceTotal = parsed.invoiceTotal;
            }
            if (parsed.itemCount != null) state.itemCount = parsed.itemCount;
            setProgress("بازیابی هوشمند اعداد و راستی‌آزمایی جبری…", base + span * 0.96);
            return enrichRows(parsed.rows, img.canvas, engine, cancelledFn).then(function (fixed) {
              if (!scanActive(seq)) return null;
              allRows = allRows.concat(fixed);
              try { if (ZEN_DEBUG) window.__zenEnrichDebug = fixed; } catch (e) {}
              return next();
            });
          });
        }
        return next().then(function () {
          /* مسیر پشتیبان تسرکت خودش تمام مراحل (متن، تطبیق، رندر) را انجام داده */
          if (tessTookOver || !scanActive(seq)) return null;
          /* متن خام برای نمایش/پشتیبان — خط‌بندی با همان لنگرها */
          try {
            var ls = groupLines(allWords);
            state.rawText = ls.map(function (L) {
              return L.words.slice().sort(function (a, b) { return b.x0 - a.x0; })
                .map(function (w) { return w.logical || w.text || ""; }).join(" ");
            }).join("\n");
          } catch (e) { state.rawText = ""; }
          if (!allRows.length && state.rawText) {
            /* پشتیبان: تحلیلگر متنی قدیمی روی متن موتور جدید */
            var legacy = parseInvoiceText(state.rawText);
            if (legacy.items && legacy.items.length) allRows = legacy.items;
            if (legacy.invoiceTotal != null && state.invoiceTotal == null) state.invoiceTotal = legacy.invoiceTotal;
          }
          setProgress("تطبیق کالاها با انبار…", 94);
          return loadContext();
        }).then(function () {
          if (tessTookOver || !scanActive(seq)) return null;
          var keep = (state.rows || []).filter(function (r) { return r && r._pending; }); /* ردیف‌های ثبت‌نشدهٔ دور قبل */
          var rows = allRows.map(function (r) { return buildRow(r); });
          matchRows(rows);
          state.rows = keep.concat(rows);
          setProgress(null);
          if (!rows.length || keep.length) {
            toast("ردیف قابل شناسایی پیدا نشد — تصویر واضح‌تر بگیرید یا دستی وارد کنید", true);
            renderRaw();
          } else {
            renderReview();
          }
        });
      });
  }

  function runScanTesseract(seq) {
    return ensureOcr(function (t) { setProgress(t, 10); }).then(function (worker) {
      var allRows = [], allText = "";
      var i = 0;
      function next() {
        if (!scanActive(seq)) return Promise.resolve();
        if (i >= state.images.length) return Promise.resolve();
        var img = state.images[i];
        i++;
        setProgress("شناسایی صفحهٔ " + i + " از " + state.images.length + "…", 10 + (i / state.images.length) * 80);
        return worker.recognize(img.canvas).catch(function (e) {
          /* پس از لغو، terminate کارگر این وعده را می‌شکند — خاموش بلعیده می‌شود */
          if (!scanActive(seq)) return null;
          throw e;
        }).then(function (res) {
          if (!scanActive(seq)) return null;
          if (!res) return next();
          var d = res && res.data ? res.data : {};
          allText += (d.text || "") + "\n";
          var parsed = parseInvoiceText(d.text || "");
          parsed.items.forEach(function (r) { solveRowValues(r); });
          allRows = allRows.concat(parsed.items);
          if (parsed.invoiceTotal != null) {
            var rs = 0;
            allRows.forEach(function (x) { rs += (x.qty || 0) * (x.price || 0); });
            if (state.invoiceTotal == null || Math.abs(parsed.invoiceTotal - rs) < Math.abs(state.invoiceTotal - rs)) state.invoiceTotal = parsed.invoiceTotal;
          }
          if (parsed.subtotal != null) state.subtotal = parsed.subtotal;
          if (parsed.tax != null) state.tax = (state.tax || 0) + parsed.tax;
          if (parsed.discount != null) state.discount = (state.discount || 0) + parsed.discount;
          return next();
        });
      }
      return next().then(function () {
        if (!scanActive(seq)) return null;
        state.rawText = allText;
        setProgress("تطبیق کالاها با انبار…", 92);
        return loadContext();
      }).then(function () {
        if (!scanActive(seq)) return null;
        var keep = (state.rows || []).filter(function (r) { return r && r._pending; }); /* ردیف‌های ثبت‌نشدهٔ دور قبل */
        var rows = allRows.map(function (r) { return buildRow(r); });
        matchRows(rows);
        state.rows = keep.concat(rows);
        setProgress(null);
        if (!rows.length || keep.length) {
          toast("ردیف قابل شناسایی پیدا نشد — تصویر واضح‌تر بگیرید یا از «خروجی اکسل» دستی استفاده کنید", true);
          renderRaw();
        } else {
          renderReview();
        }
      });
    });
  }

  /* ============================================================
     موتور ابری Gemini — حالت اختیاری و کاملاً مجزا از اسکن محلی
     کلید API در localStorage ذخیره می‌شود؛ بدون کلید اجرا نمی‌شود.
     ============================================================ */
  var GEMINI_PROMPT = [
    "تصویر یک فاکتور خرید است. فقط اطلاعات را استخراج کن؛ هیچ عددی را محاسبه، تکمیل یا حدس نزن.",
    "خروجی فقط و فقط JSON با این ساختار باشد:",
    '{"items":[{"name":"نام کامل کالا","qty":0,"unit_price":0,"total":0}],"invoice_total":0}',
    "قواعد:",
    "- name: نام کالا را حرف‌به‌حرف و کلمه‌به‌کلمه دقیقاً همان‌طور که در تصویر چاپ شده کپی کن؛ هیچ کلمه‌ای را کم یا زیاد نکن و خلاصه‌سازی، ترجمه، فینگلیش‌نویسی یا بازنویسی از حفظ نکن.",
    "- نام را از ستون متنی «شرح کالا/نام کالا/جنس» جدول بردار (در فاکتورهای فارسی معمولاً سمت راستِ جدول است)؛ هرگز کد کالا، بارکد یا شمارهٔ ردیف را داخل name ننویس و نام را با آن‌ها میکس نکن.",
    "- حروف مشابه فارسی را با دقت از هم تشخیص بده (ی/ئ، ک/گ، م/ن، و/ر، ب/پ/ت، ح/خ/ج، س/ص/ث)؛ اعراب و نویسه‌های زائد را حذف کن و بین کلمات فقط یک فاصله بگذار؛ کلمات یک نام هرگز به هم نچسبند.",
    "- اگر نام چندکلمه‌ای است، همهٔ کلماتش را کامل بیاور؛ نام را کوتاه یا طولانی نکن.",
    "- اعداد را فقط با رقم لاتین بنویس (ارقام فارسی/عربی را تبدیل کن) و جداکنندهٔ هزارگان را حذف کن.",
    "- qty فقط مقدار ستون «تعداد»؛ unit_price فقط ستون «فی/قیمت واحد»؛ total فقط ستون «مبلغ کل/مبلغ».",
    "- اگر ستونی برای یک ردیف در فاکتور نیست، null بگذار؛ هیچ مقداری از ستون دیگر کپی نکن.",
    "- خطوط سرصفحه/ته‌صفحه (جمع، تخفیف، مالیات، مهر، آدرس و...) در items نیاور.",
    "- invoice_total: عدد جمع کل نهایی فاکتور اگر چاپ شده، وگرنه null.",
    "- هیچ متنی خارج از JSON ننویس."
  ].join("\n");

  /* تحلیل پاسخ JSON مدل — حذف حصار ```json و استخراج اولین شیء */
  function parseCloudJson(txt) {
    var s = String(txt || "").trim().replace(/^```(json)?/i, "").replace(/```$/, "").trim();
    var data = null;
    try { data = JSON.parse(s); } catch (e) {
      var m = s.match(/\{[\s\S]*\}/);
      if (m) { try { data = JSON.parse(m[0]); } catch (e2) {} }
    }
    return data;
  }

  function runScanCloud(seq) {
    var zenai = window.ZenAI;
    if (!zenai) {
      toast("لایهٔ ارتباط با هوش مصنوعی بارگیری نشده است — صفحه را بروزرسانی کنید", true);
      return Promise.resolve();
    }
    return zenai.ready.then(function () {
      if (!scanActive(seq)) return null;
      return zenai.validateConnectionReady();
    }).then(function (ready) {
      if (!scanActive(seq)) return null;
      if (!ready.ok) {
        toast(ready.message, true);
        if (window.zenOpenAiSettings) window.zenOpenAiSettings();
        return null;
      }
      var st = zenai.getState();
      var model = st.model || zenai.defaultModel;
      setProgress("بارگیری انبار و آماده‌سازی ارسال به مدل " + model + "…", 8);
      return loadContext().then(function () {
        if (!scanActive(seq)) return null;
        var allRows = [];
        var n = state.images.length;
        var chain = Promise.resolve();
        state.images.forEach(function (im, idx) {
          chain = chain.then(function () {
            if (!scanActive(seq)) return null;
            var base = 10 + (idx / n) * 72;
            setProgress("آماده‌سازی تصویر صفحهٔ " + (idx + 1) + " از " + n + " (فشرده‌سازی ۲۰۴۸px/JPEG)…", base + 8);
            /* پایپلاین پیوست اسکن: تفکیک‌پذیری بالا برای خوانایی متن فارسیِ نام کالا */
            return zenai.prepareImageDataUrl(im.dataUrl, "فاکتور-" + (idx + 1) + ".jpg", zenai.SCAN_IMAGE_PRESETS || { maxSide: 2048, quality: 0.92 }).then(function (img) {
              if (!scanActive(seq)) return null;
              setProgress("ارسال صفحهٔ " + (idx + 1) + " به " + model + " و انتظار برای پاسخ…", base + 16);
              return zenai.generateContent({
                model: model,
                message: GEMINI_PROMPT,
                attachments: [img],
                jsonMode: true,
                temperature: 0.0,
                maxOutputTokens: 8192,
                signal: scanSignal(seq)
              });
            }).then(function (r) {
              if (!scanActive(seq)) return null;
              if (r && r.cancelled) return null; /* لغو شده — بی‌صدا تمام کن */
              if (!r.ok) {
                toast("خطای موتور ابری: " + r.message, true);
                return;
              }
              setProgress("دریافت و تحلیل پاسخ صفحهٔ " + (idx + 1) + "…", base + 62);
              var data = parseCloudJson(r.text);
              if (!data) {
                toast("پاسخ مدل قابل تحلیل نبود" + (r.finishReason ? " (پایان: " + r.finishReason + ")" : ""), true);
                return;
              }
              var items = (data && data.items) || [];
              items.forEach(function (it) {
                var name = String(it && it.name == null ? "" : it.name).trim();
                if (!name) return;
                var qty = Number(it.qty == null ? NaN : it.qty);
                var price = Number(it.unit_price == null ? NaN : it.unit_price);
                var total = Number(it.total == null ? NaN : it.total);
                if (!isFinite(qty) || qty <= 0) qty = 0;
                if (!isFinite(price) || price < 0) price = 0;
                if (!isFinite(total) || total < 0) total = 0;
                /* مقدارهای استخراج‌شده از هم دیگر (تعداد از تقسیم و…) حدسی‌اند و ⚠ می‌گیرند */
                var derived = false;
                if (!total && qty && price) { total = qty * price; derived = true; }
                if (!price && qty && total && total % qty === 0) { price = Math.round(total / qty); derived = true; }
                if (!qty && price && total && price > 0) { var q2 = total / price; if (Math.abs(q2 - Math.round(q2)) < 0.01) { qty = Math.round(q2); derived = true; } }
                var okAlg = (qty > 0 && price > 0 && total > 0 && !derived)
                  ? Math.abs(qty * price - total) <= Math.max(2, total * 0.03)
                  : false;
                allRows.push({ name: name, qty: qty, price: price, total: total, ok: okAlg, cloud: true, y: allRows.length });
              });
              if (data && data.invoice_total) {
                var rs = 0;
                allRows.forEach(function (x) { rs += (x.qty || 0) * (x.price || 0); });
                if (state.invoiceTotal == null || Math.abs(data.invoice_total - rs) < Math.abs(state.invoiceTotal - rs)) state.invoiceTotal = data.invoice_total;
              }
            });
          });
        });
        return chain.then(function () {
          if (!scanActive(seq)) return null;
          state.rawText = "";
          if (!allRows.length) {
            setProgress(null);
            toast("موتور ابری ردیفی برنگرداند — «تست ارتباط» را بزنید، مدل دیگری انتخاب کنید یا موتور محلی را برگزینید", true);
            renderPicker();
            return;
          }
          setProgress("تطبیق کالاها با انبار…", 94);
          var keep = (state.rows || []).filter(function (r) { return r && r._pending; }); /* ردیف‌های ثبت‌نشدهٔ دور قبل */
          var rows = allRows.map(function (r) { return buildRow(r); });
          matchRows(rows);
          state.rows = keep.concat(rows);
          setProgress(null);
          renderReview();
        });
      });
    }).catch(function (e) {
      if (!scanActive(seq)) return null; /* لغو شده — خطای Abort را نشان نده */
      setProgress(null);
      toast("خطای موتور ابری: " + (e && e.message ? e.message : e), true);
      renderPicker();
    });
  }

  /* ============================================================
     تنظیمات هوش مصنوعی — لایهٔ مرکزی ZenAI (zen-ai.js)
     کلید رمزنگاری‌شده (AES-256-GCM/Keystore)، حالت مستقیم/پروکسی،
     فهرست مدل‌ها با کش نسخه‌دار و تست واقعی ارتباط — همه از یک وضعیت Reactive.
     این توابع برای سازگاری نام‌های قبلی، فقط روی ZenAI پیچ می‌خورند.
     ============================================================ */
  function aiState() {
    var zenai = window.ZenAI;
    return zenai ? zenai.getState() : {
      mode: "DIRECT", proxyUrl: "", model: "", hasKey: false,
      list: [], listSource: "default", listUpdatedAt: 0,
      test: { status: "idle", model: "", latencyMs: 0, message: "", httpCode: 0 }
    };
  }
  function filterGeminiModels(list) {
    /* فیلتر سخت‌گیرانهٔ معماری — فقط نسخهٔ ۳ به بالا، متنی، غیرپولی (Pure) */
    var zenai = window.ZenAI;
    if (!zenai) return [];
    return zenai.pure.parseModelList(list, zenai.defaultModel).list;
  }
  function fetchGeminiModels() {
    var zenai = window.ZenAI;
    if (!zenai) return Promise.reject(new Error("ZenAI بارگیری نشده است"));
    return zenai.refreshAvailableModelsFromApi().then(function (r) {
      if (!r.ok) throw new Error(r.message);
      var st = zenai.getState();
      return { list: st.list, ts: st.listUpdatedAt, fallback: st.listSource === "default" };
    });
  }
  function geminiTest(key, model) {
    /* تست واقعی مسیر کامل — key پارامتر قدیمی است و از مخزن امن خوانده می‌شود */
    var zenai = window.ZenAI;
    if (!zenai) return Promise.reject(new Error("ZenAI بارگیری نشده است"));
    return zenai.testConnection(model).then(function (r) {
      if (!r.ok) throw new Error(r.message);
      return { ms: r.latencyMs, text: r.message };
    });
  }

  function fmtTime(ts) {
    try {
      var d = new Date(ts);
      var hh = String(d.getHours()).padStart(2, "0"), mm = String(d.getMinutes()).padStart(2, "0");
      return todayJalaliStr() + " — " + hh + ":" + mm;
    } catch (e) { return ""; }
  }

  function getMargin() {
    var v = Number(jget("zen_scan_margin", 25));
    return (isFinite(v) && v >= 0) ? v : 25;
  }

  /* ساخت کارت تنظیمات هوش مصنوعی — در صفحهٔ تنظیمات (#zen-ai-root) و شیت مستقل.
     مطابق معماری ZenAI: حالت اتصال، مخزن کلید امن، پروکسی با نرمال‌سازی زنده،
     فهرست مدل با کش نسخه‌دار + بروزرسانی + بازگشت به پیش‌فرض، تست واقعی ارتباط.
     هر تغییر کلید/مدل/پروکسی/حالت، وضعیت تست قبلی را ریست و تست جاری را لغو می‌کند. */
  function buildAiPanel(root) {
    var zenai = window.ZenAI;
    /* اشتراک قبلی این ریشه آزاد شود — در غیر این صورت هر بازساخت پنل یک
       شنوندهٔ تازه می‌سازد که DOM جدا‌شده را نقاشی می‌کند (نشتی) */
    if (root && root.__zenUnsub) { try { root.__zenUnsub(); } catch (eU) {} root.__zenUnsub = null; }
    root.innerHTML = "";
    var card = el("div", "zen-ai-card");

    if (!zenai) {
      card.appendChild(el("div", "zen-ai-note",
        "لایهٔ ارتباط با هوش مصنوعی (ZenAI) بارگیری نشده است — صفحه را بروزرسانی کنید یا کش برنامه را پاک کنید."));
      root.appendChild(card);
      return card;
    }

    /* --- ۱) حالت اتصال: مستقیم / پروکسی واسط --- */
    var modeF = el("div", "zen-scan-field");
    modeF.appendChild(el("label", null, "حالت اتصال به سرویس هوش مصنوعی:"));
    var modeRow = el("div", "zen-scan-moderow");
    var btnDirect = el("button", "zen-scan-mode");
    btnDirect.type = "button";
    btnDirect.textContent = "مستقیم (گوگل)";
    var btnProxy = el("button", "zen-scan-mode");
    btnProxy.type = "button";
    btnProxy.textContent = "پروکسی واسط";
    modeRow.appendChild(btnDirect); modeRow.appendChild(btnProxy);
    modeF.appendChild(modeRow);
    var modeHint = el("div", "zen-ai-note");
    modeF.appendChild(modeHint);
    card.appendChild(modeF);
    function paintModeHint(st) {
      modeHint.textContent = st.mode === "DIRECT"
        ? "اتصال مستقیم به سرور گوگل (generativelanguage.googleapis.com) — ثبت کلید API الزامی است؛ کلید فقط در هدر امن x-goog-api-key ارسال می‌شود و هرگز در URL نمی‌آید."
        : "اتصال از طریق دروازهٔ واسط شخصی (بدون نیاز به فیلترشکن) — اگر کلید ثبت نکنید، هدر کلید ارسال نمی‌شود و سرور واسط باید از کلید محیطی خودش استفاده کند.";
    }

    /* --- ۲) کلید API — مخزن امن رمزنگاری‌شده، جدا از تنظیمات معمولی --- */
    var keyF = el("div", "zen-scan-field");
    var keyHead = el("div", "zen-ai-row");
    keyHead.appendChild(el("label", null, "کلید API گوگل (Google AI Studio):"));
    var keyBadge = el("span", "zen-ai-status");
    keyHead.appendChild(keyBadge);
    keyF.appendChild(keyHead);
    var keyRow = el("div", "zen-ai-row");
    /* فیلد همیشه قابل تایپ است — readonly + حذف آن در focus با نگهبان کیبورد
       (kbGuard در index.html) تداخل داشت: focusin روی فیلد readonly کور بود و
       بلافاصله blur می‌کرد ⇒ فیلد عملاً قفل می‌شد. جلوگیری از autofill با
       autocomplete=new-password انجام می‌شود، نه با readonly. */
    var keyIn = el("input", "zen-scan-in");
    keyIn.type = "password";
    keyIn.dir = "ltr";
    keyIn.autocomplete = "new-password";
    keyIn.spellcheck = false;
    keyIn.setAttribute("name", "zen-ai-key");
    keyIn.placeholder = "AIza… — کلید رایگان از aistudio.google.com/app/apikey";
    var keySave = el("button", "zen-scan-btn small");
    keySave.type = "button";
    keySave.textContent = "💾 ذخیره کلید";
    var keyDel = el("button", "zen-scan-btn small");
    keyDel.type = "button";
    keyDel.textContent = "حذف";
    keyRow.appendChild(keyIn); keyRow.appendChild(keySave); keyRow.appendChild(keyDel);
    keyF.appendChild(keyRow);
    keyF.appendChild(el("div", "zen-ai-note",
      "کلید با AES-256-GCM (IV ۱۲بایتی، تگ ۱۲۸بیتی) رمزنگاری و در مخزن امن دستگاه ذخیره می‌شود (اندروید: Android Keystore — وب: WebCrypto غیرقابل‌استخراج). مقدار کلید هرگز به‌صورت ساده نگهداری نمی‌شود، در حافظهٔ نمایش بازنویسی نمی‌شود و از پشتیبان‌گیری ابری مستثنی است. برای تعویض، کلید جدید را وارد و ذخیره کنید."));
    card.appendChild(keyF);
    function refreshKeyBadge(st) {
      keyBadge.textContent = st.hasKey ? "ذخیره شده ✓ (رمزنگاری‌شده)" : "ثبت نشده ✗";
      keyBadge.className = "zen-ai-status " + (st.hasKey ? "zen-ai-ok" : "zen-ai-bad");
    }
    keyIn.addEventListener("focus", function () { try { keyIn.select(); } catch (e) {} });
    keySave.addEventListener("click", function () {
      var v = keyIn.value.trim();
      if (!v) { toast("ابتدا کلید را وارد کنید", true); focusEditable(keyIn); return; }
      keySave.disabled = true;
      zenai.setKey(v).then(function (ok) {
        if (ok) { keyIn.value = ""; keyIn.blur(); toast("کلید با رمزنگاری AES-256 ذخیره شد ✓"); }
        else toast("ذخیرهٔ کلید ناموفق بود — مخزن امن در دسترس نیست", true);
      }).then(function () { keySave.disabled = false; });
    });
    keyDel.addEventListener("click", function () {
      zenai.clearKey().then(function (ok) {
        keyIn.value = "";
        toast(ok ? "کلید از مخزن امن حذف شد" : "حذف کلید ناموفق بود", !ok);
      });
    });

    /* --- ۳) آدرس پایهٔ پروکسی (فقط حالت PROXY) — نرمال‌سازی زنده --- */
    var proxyF = el("div", "zen-scan-field");
    proxyF.appendChild(el("label", null, "آدرس پایهٔ پروکسی واسط:"));
    var proxyIn = el("input", "zen-scan-in");
    proxyIn.type = "text";
    proxyIn.dir = "ltr";
    proxyIn.autocomplete = "off";
    proxyIn.placeholder = "https://my-gateway.example.com";
    proxyF.appendChild(proxyIn);
    var proxyHint = el("div", "zen-ai-status");
    proxyF.appendChild(proxyHint);
    proxyF.appendChild(el("div", "zen-ai-note",
      "https:// در نبود پروتکل خودکار اضافه می‌شود، پسوندهای انتهایی /v1beta/models و /v1 پاک می‌شوند و http فقط برای localhost پذیرفته می‌شود. مسیرهای استاندارد (استریم SSE، تست، لیست مدل‌ها) خودکار روی همین پایه ساخته می‌شوند."));
    card.appendChild(proxyF);
    function paintProxy(st) {
      proxyF.style.display = st.mode === "PROXY" ? "" : "none";
      var n = zenai.pure.normalizeBaseUrl(proxyIn.value);
      if (proxyIn.value.trim() === "") {
        proxyHint.className = "zen-ai-status";
        proxyHint.textContent = st.proxyUrl ? ("آدرس ثبت‌شده: " + st.proxyUrl) : "آدرس دروازهٔ واسط ثبت نشده است";
      } else if (n.ok) {
        proxyHint.className = "zen-ai-status zen-ai-ok";
        proxyHint.textContent = "آدرس معتبر ✓ — نرمال‌شده: " + n.url;
      } else {
        proxyHint.className = "zen-ai-status zen-ai-bad";
        proxyHint.textContent = "✗ " + n.error;
      }
    }
    proxyIn.addEventListener("change", function () {
      var r = zenai.setProxyUrl(proxyIn.value);
      if (!r.ok) toast(r.error, true);
      paintProxy(zenai.getState());
    });

    /* --- ۴) مدل + بروزرسانی فهرست از سرور + بازگشت به پیش‌فرض --- */
    var mdlF = el("div", "zen-scan-field");
    mdlF.appendChild(el("label", null, "مدل هوش مصنوعی:"));
    var mdlRow = el("div", "zen-ai-row");
    var mdlSel = el("select", "zen-scan-in");
    mdlSel.dir = "ltr";
    var refreshBtn = el("button", "zen-scan-btn small");
    refreshBtn.type = "button";
    refreshBtn.textContent = "🔄 بروزرسانی لیست";
    var resetBtn = el("button", "zen-scan-btn small");
    resetBtn.type = "button";
    resetBtn.textContent = "↺ پیش‌فرض";
    resetBtn.title = "پاک کردن کش سرور و بازگشت فوری به فهرست پیش‌فرض آفلاین";
    mdlRow.appendChild(mdlSel); mdlRow.appendChild(refreshBtn); mdlRow.appendChild(resetBtn);
    mdlF.appendChild(mdlRow);
    var mdlStatus = el("div", "zen-ai-status");
    mdlF.appendChild(mdlStatus);
    mdlF.appendChild(el("div", "zen-ai-note",
      "هنگام دریافت از سرور فقط مدل‌های متنیِ نسل ۳ به بالا با متد generateContent پذیرفته می‌شوند؛ نسخه‌های پولی/سازمانی (pro، ultra، enterprise…) و غیرمتنی/رسانه‌ای (image، veo، tts، embedding…) حذف می‌شوند. تکراری‌ها یک‌بار می‌آیند، مدل پیش‌فرض صدر و بقیه نزولی مرتب می‌شوند. اگر خروجی فیلترشده خالی باشد، فهرست فعلی دست‌نخورده می‌ماند."));
    card.appendChild(mdlF);
    function fillModels(st) {
      mdlSel.innerHTML = "";
      (st.list || []).forEach(function (m) {
        var o = el("option", null, m);
        o.value = m;
        mdlSel.appendChild(o);
      });
      if (st.model) mdlSel.value = st.model;
      mdlStatus.className = "zen-ai-status";
      mdlStatus.textContent = st.listSource === "server"
        ? (st.list.length + " مدل از سرور — آخرین بروزرسانی: " + fmtTime(st.listUpdatedAt))
        : ("فهرست پیش‌فرض آفلاین (" + st.list.length + " مدل) — برای مدل‌های موجود در حساب خود 🔄 را بزنید");
    }
    mdlSel.addEventListener("change", function () { zenai.setSelectedModel(mdlSel.value); });
    refreshBtn.addEventListener("click", function () {
      refreshBtn.disabled = true;
      refreshBtn.textContent = "در حال دریافت…";
      mdlStatus.className = "zen-ai-status";
      mdlStatus.textContent = "در حال دریافت فهرست مدل‌ها از سرور…";
      zenai.refreshAvailableModelsFromApi().then(function (r) {
        if (r.ok) toast(r.message);
        else { mdlStatus.className = "zen-ai-status zen-ai-bad"; mdlStatus.textContent = "✗ " + r.message; }
      }).then(function () { refreshBtn.disabled = false; refreshBtn.textContent = "🔄 بروزرسانی لیست"; });
    });
    resetBtn.addEventListener("click", function () {
      zenai.resetCatalogToDefaults();
      toast("کش سرور پاک شد — بازگشت به فهرست پیش‌فرض");
    });

    /* --- ۵) تست واقعی ارتباط با اندازه‌گیری دقیق latency --- */
    var testF = el("div", "zen-scan-field");
    testF.appendChild(el("label", null, "تست واقعی ارتباط (App → [پروکسی] → مدل):"));
    var testRow = el("div", "zen-ai-row");
    var testBtn = el("button", "zen-scan-btn small");
    testBtn.type = "button";
    testBtn.textContent = "🔌 تست ارتباط";
    testRow.appendChild(testBtn);
    testF.appendChild(testRow);
    var testOut = el("div", "zen-ai-status", "پیام آزمایشی «Reply with OK» روی مسیر واقعی ارسال می‌شود و زمان رفت‌وبرگشت دقیق (میلی‌ثانیه) نشان داده می‌شود. در حالت پروکسی، خطای ۵۰۲ بیدارشدن سرور یک‌بار به‌طور خودکار تکرار می‌شود.");
    testF.appendChild(testOut);
    card.appendChild(testF);
    testBtn.addEventListener("click", function () {
      var st = zenai.getState();
      if (st.mode === "DIRECT" && !st.hasKey) { toast("ابتدا کلید API را ذخیره کنید", true); focusEditable(keyIn); return; }
      if (st.mode === "PROXY" && !zenai.pure.normalizeBaseUrl(st.proxyUrl).ok) { toast("ابتدا آدرس پروکسی معتبر ثبت کنید", true); focusEditable(proxyIn); return; }
      testBtn.disabled = true;
      testOut.className = "zen-ai-status";
      testOut.textContent = "در حال ارسال پیام آزمایشی به " + (mdlSel.value || st.model) + " …";
      zenai.testConnection(mdlSel.value || st.model).then(function (res) {
        if (res.ok) {
          testOut.className = "zen-ai-status zen-ai-ok";
          testOut.textContent = "✓ ارتباط موفق با " + res.model + " — زمان رفت‌وبرگشت: " + res.latencyMs + " میلی‌ثانیه (" + (res.latencyMs / 1000).toFixed(2) + " ثانیه)";
        } else {
          testOut.className = "zen-ai-status zen-ai-bad";
          testOut.textContent = "✗ " + res.message + (res.httpCode ? " (HTTP " + res.httpCode + ")" : "");
        }
      }).then(function () { testBtn.disabled = false; });
    });

    /* --- ۶) اطلاعات مسیر فعال --- */
    var infoF = el("div", "zen-ai-note");
    card.appendChild(infoF);
    function paintInfo(st) {
      var b = zenai.baseInfo();
      infoF.textContent = "مسیر فعال: " + b.mode + " → " + b.base +
        " | مدل انتخابی: " + st.model + " | مدل پیش‌فرض: " + zenai.defaultModel +
        " | نسخهٔ قواعد کاتالوگ: " + zenai.CATALOG_SCHEMA_VERSION;
    }

    root.appendChild(card);

    /* نقاشی همگام با وضعیت Reactive — هر تغییر از هر نقطهٔ برنامه اینجا اعمال می‌شود */
    function paint(st) {
      btnDirect.className = "zen-scan-mode" + (st.mode === "DIRECT" ? " on" : "");
      btnProxy.className = "zen-scan-mode" + (st.mode === "PROXY" ? " on" : "");
      paintModeHint(st);
      refreshKeyBadge(st);
      paintProxy(st);
      fillModels(st);
      paintInfo(st);
      /* وضعیت تست زنده */
      if (st.test && st.test.status !== "idle") {
        if (st.test.status === "testing") testOut.className = "zen-ai-status", testOut.textContent = "در حال تست " + st.test.model + " …";
        else if (st.test.status === "success") testOut.className = "zen-ai-status zen-ai-ok", testOut.textContent = "✓ ارتباط موفق با " + st.test.model + " — " + st.test.latencyMs + " میلی‌ثانیه";
        else if (st.test.status === "error") testOut.className = "zen-ai-status zen-ai-bad", testOut.textContent = "✗ " + st.test.message;
      }
    }
    btnDirect.addEventListener("click", function () { zenai.setMode("DIRECT"); });
    btnProxy.addEventListener("click", function () { zenai.setMode("PROXY"); });
    zenai.ready.then(function () { paint(zenai.getState()); });
    if (root) root.__zenUnsub = zenai.subscribe(function (st) { paint(st); });
    paint(zenai.getState());
    return card;
  }

  /* ============================================================
     کارت «تنظیمات فروش» در صفحهٔ تنظیمات — جدا از تنظیمات هوش مصنوعی.
     شامل درصد حاشیهٔ سود پیش‌فرض قیمت فروش هنگام ثبت اقلام اسکن‌شده در انبار.
     ============================================================ */
  function buildSalesPanel(root) {
    if (root && root.__zenUnsub) { try { root.__zenUnsub(); } catch (eU) {} root.__zenUnsub = null; }
    root.innerHTML = "";
    var card = el("div", "zen-ai-card");
    var head = el("div", "zen-ai-row");
    head.appendChild(el("div", "zen-ai-title", "تنظیمات فروش"));
    card.appendChild(head);

    var mF = el("div", "zen-scan-field");
    mF.appendChild(el("label", null, "درصد حاشیهٔ سود پیش‌فرض قیمت فروش (٪):"));
    var mRow = el("div", "zen-ai-row");
    var mIn = el("input", "zen-scan-in");
    mIn.type = "number";
    mIn.dir = "ltr";
    mIn.min = "0"; mIn.step = "any";
    mIn.value = String(getMargin());
    mRow.appendChild(mIn);
    mF.appendChild(mRow);
    mF.appendChild(el("div", "zen-ai-note",
      "هنگام ثبت اقلام اسکن‌شدهٔ فاکتور خرید در انبار، قیمت فروش کالای جدید به‌صورت خودکار = قیمت خرید × (۱ + این درصد) ثبت می‌شود؛ پیش از ثبت، در جدول بازبینی اسکن هم برای هر ردیف قابل تغییر است. این تنظیم مربوط به هوش مصنوعی نیست و در همین بخش انجام می‌شود."));
    mIn.addEventListener("change", function () {
      var v = parseFloat(mIn.value);
      if (!isFinite(v) || v < 0) v = 25;
      jset("zen_scan_margin", v);
      toast("حاشیهٔ سود فروش ذخیره شد: " + v + "٪");
    });
    card.appendChild(mF);

    root.appendChild(card);
    return card;
  }

  /* شیت مستقل تنظیمات هوش مصنوعی — از پنجرهٔ اسکن و منوها قابل باز شدن */
  function openAiSheet() {
    var ov = el("div", "zen-ai-ov");
    var sheet = el("div", "zen-ai-sheet");
    var head = el("div", "zen-ai-head");
    head.appendChild(el("div", "zen-ai-title", "⚙ تنظیمات هوش مصنوعی (اسکن ابری)"));
    var x = el("button", "zen-scan-close");
    x.type = "button";
    x.setAttribute("aria-label", "بستن");
    x.textContent = "✕";
    x.addEventListener("click", function () { ov.remove(); });
    head.appendChild(x);
    sheet.appendChild(head);
    var bodyEl = el("div", "zen-ai-body");
    sheet.appendChild(bodyEl);
    buildAiPanel(bodyEl);
    ov.appendChild(sheet);
    ov.addEventListener("click", function (e) { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
  }

  /* ---------- بارگیری انبار، اشخاص و کالاها ---------- */
  function loadContext() {
    return Promise.all([
      api("GET", "/api/crud/store").catch(function () { return { rows: [] }; }),
      api("GET", "/api/crud/person").catch(function () { return { rows: [] }; }),
      api("GET", "/api/crud/product").catch(function () { return { rows: [] }; }),
      api("GET", "/api/crud/productGroup").catch(function () { return { rows: [] }; }),
      api("GET", "/api/crud/productSub").catch(function () { return { rows: [] }; })
    ]).then(function (res) {
      state.stores = (res[0].rows || []).filter(function (s) { return !s.deleted; });
      state.persons = (res[1].rows || []).filter(function (p) { return !p.deleted; });
      state.products = (res[2].rows || []).filter(function (p) { return !p.deleted; });
      state.groups = (res[3].rows || []).filter(function (g) { return !g.deleted; });
      state.subs = (res[4].rows || []).filter(function (s) { return !s.deleted; });
      state.meta = state.meta || {
        date: todayJalaliStr(),
        storeId: (state.stores.find(function (s) { return s.isDefault; }) || state.stores[0] || {}).id || "",
        personId: ""
      };
    });
  }

  /* تأمین‌کنندهٔ پیش‌فرض فاکتور خرید اسکن‌شده — قرینهٔ «مشتری متفرقه» فروش؛
     بدون تأمین‌کنندهٔ انتخابی، رکورد «تأمین‌کنندهٔ متفرقه» ساخته/بازیابی می‌شود */
  var SCAN_SUPPLIER_NAME = "تأمین‌کننده متفرقه";
  var scanSupplierInflight = null;
  function resolveScanSupplier() {
    if (state.meta.personId) {
      var p = null;
      (state.persons || []).forEach(function (x) { if (x.id === state.meta.personId) p = x; });
      if (p) return Promise.resolve({ ok: true, id: p.id });
    }
    if (scanSupplierInflight) return scanSupplierInflight;
    scanSupplierInflight = api("GET", "/api/crud/person").then(function (res) {
      var rows = res.rows || [];
      var want = normName(SCAN_SUPPLIER_NAME).toLowerCase().replace(/\s+/g, "");
      for (var i = 0; i < rows.length; i++) {
        var nm = normName(String(rows[i].name == null ? "" : rows[i].name)).toLowerCase().replace(/\s+/g, "");
        if (nm && nm === want) { scanSupplierInflight = null; return { ok: true, id: rows[i].id }; }
      }
      return api("POST", "/api/crud/person", {
        name: SCAN_SUPPLIER_NAME, type: "حقیقی",
        desc: "ثبت خودکار — اسکن فاکتور خرید بدون انتخاب تأمین‌کننده"
      }).then(function (c) {
        scanSupplierInflight = null;
        var row = (c && (c.row || c.person)) || null;
        if (!row || !row.id) return { ok: false, message: "ساخت تأمین‌کنندهٔ پیش‌فرض ناموفق بود" };
        return { ok: true, id: row.id, created: true };
      });
    }, function (e) {
      scanSupplierInflight = null;
      return { ok: false, message: (e && e.message) ? e.message : "دریافت فهرست اشخاص ناموفق بود" };
    });
    return scanSupplierInflight;
  }

  function buildRow(r) {
    return {
      /* نام ردیف ابری از موتور مدل می‌آید و تمیز است — فقط نویسه‌های عربی/ارقام
         نرمال می‌شوند؛ پاکسازی تهاجمی OCR (حذف سایز ۳۸/xl و…) فقط برای ردیف محلی */
      name: r.cloud ? normText(r.name) : cleanOcrName(r.name),
      qty: r.qty,
      price: r.price,
      /* مبلغ کل خوانده‌شده گم نشود — وقتی qty خوانده نشد ولی مبلغ کل روشن است،
         همان نمایش داده می‌شود (قبلاً qty×price جایگزین کامل می‌شد) */
      total: ((r.qty > 0 && r.price > 0) ? r.qty * r.price : (r.total || 0)),
      ok: !!r.ok,
      matchId: "",
      matchKind: "",   /* exact | fuzzy | new */
      candidates: [],
      include: true,
      sell: null,        /* قیمت فروش — پیش‌فرض از حاشیهٔ سود، قبل از ثبت قابل تغییر */
      sellTouched: false,
      groupName: "",
      subName: ""
    };
  }

  function matchRows(rows) {
    var norm = state.products.map(function (p) {
      return { id: p.id, name: String(p.name || ""), key: normName(p.name).toLowerCase() };
    });
    rows.forEach(function (r) {
      var key = normName(r.name).toLowerCase();
      var scored = [];
      for (var i = 0; i < norm.length; i++) {
        var p = norm[i];
        if (!p.key) continue;
        var s;
        if (p.key === key) s = 1;
        else if (p.key.indexOf(key) >= 0 || key.indexOf(p.key) >= 0) s = 0.85;
        else s = dice(key, p.key);
        if (s >= 0.42) scored.push({ id: p.id, name: p.name, score: s });
      }
      scored.sort(function (a, b) { return b.score - a.score; });
      r.candidates = scored.slice(0, 4);
      r.fuzzyLow = false;
      /* فقط تطابق کامل (نرمال یکسان) = exact — زیررشته/دایس هرگز exact جا زده نمی‌شود */
      if (scored.length && scored[0].score >= 1) { r.matchId = scored[0].id; r.matchKind = "exact"; }
      else if (scored.length && scored[0].score >= 0.9) {
        /* تطبیق تقریبی بسیار بالا — انتخاب می‌شود اما «تقریبی» اعلام و قابل تغییر است */
        r.matchId = scored[0].id; r.matchKind = "fuzzy";
      }
      else if (scored.length) {
        /* تطبیق ضعیف (۰٫۴۲–۰٫۹) — هیچ انتخاب خودکاری انجام نمی‌شود؛
           کاربر از فهرست کاندیدها انتخاب می‌کند یا «کالای جدید» می‌سازد */
        r.matchId = ""; r.matchKind = "new"; r.fuzzyLow = true;
      }
      else { r.matchId = ""; r.matchKind = "new"; }
    });
  }

  /* ---------- صفحهٔ ۲: جدول بازبینی و ثبت ---------- */
  function renderReview() {
    if (!ui) return; /* پنجره بسته شده — رندر بدون پنجره ممنوع */
    var b = ui.body;
    b.innerHTML = "";

    /* انتخاب‌های سند */
    var metaBox = el("div", "zen-scan-meta");
    function field(labelText, node) {
      var w = el("div", "zen-scan-field");
      w.appendChild(el("label", null, labelText));
      w.appendChild(node);
      metaBox.appendChild(w);
      return node;
    }
    var dateIn = el("input", "zen-scan-in");
    dateIn.type = "text";
    dateIn.dir = "ltr";
    dateIn.value = state.meta.date;
    dateIn.placeholder = "1404/01/01";
    dateIn.addEventListener("change", function () {
      if (!validJalaliStr(dateIn.value)) { toast("تاریخ نامعتبر است — قالب: 1404/09/16", true); dateIn.value = state.meta.date; return; }
      state.meta.date = dateIn.value.trim();
    });
    field("تاریخ سند (جلالی)", dateIn);

    var storeSel = el("select", "zen-scan-in");
    state.stores.forEach(function (s) {
      var o = el("option", null, s.name + (s.isDefault ? " (پیش‌فرض)" : ""));
      o.value = s.id;
      if (s.id === state.meta.storeId) o.selected = true;
      storeSel.appendChild(o);
    });
    storeSel.addEventListener("change", function () { state.meta.storeId = storeSel.value; });
    field("انبار", storeSel);

    var personSel = el("select", "zen-scan-in");
    var po = el("option", null, "— بدون تأمین‌کننده —"); po.value = ""; personSel.appendChild(po);
    state.persons.forEach(function (p) {
      var o = el("option", null, p.name || "");
      o.value = p.id;
      if (p.id === state.meta.personId) o.selected = true;
      personSel.appendChild(o);
    });
    personSel.addEventListener("change", function () { state.meta.personId = personSel.value; });
    field("تأمین‌کننده (اختیاری)", personSel);

    /* حاشیهٔ سود پیش‌فرض قیمت فروش — تغییرش، قیمت فروش ردیف‌های دست‌نخورده را هم به‌روز می‌کند */
    var marginIn = el("input", "zen-scan-in");
    marginIn.type = "number";
    marginIn.dir = "ltr";
    marginIn.min = "0"; marginIn.step = "any";
    marginIn.value = String(getMargin());
    marginIn.addEventListener("change", function () {
      var v = parseFloat(marginIn.value);
      if (!isFinite(v) || v < 0) v = 25;
      jset("zen_scan_margin", v);
      state.rows.forEach(function (r) { if (!r.sellTouched) r.sell = null; });
      renderReview();
    });
    field("حاشیهٔ سود قیمت فروش (٪)", marginIn);
    b.appendChild(metaBox);

    /* جدول ردیف‌ها */
    var tblWrap = el("div", "zen-scan-table-wrap");
    var tbl = el("table", "zen-scan-table");
    var thead = el("thead");
    var hr = el("tr");
    ["", "نام کالا", "وضعیت", "تطبیق", "تعداد", "فی خرید", "قیمت فروش", "گروه / زیرگروه", "مبلغ کل"].forEach(function (h) {
      var th = el("th", null, h);
      hr.appendChild(th);
    });
    var thDel = el("th", null, ""); hr.appendChild(thDel);
    thead.appendChild(hr);
    tbl.appendChild(thead);
    var tbody = el("tbody");
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    b.appendChild(tblWrap);

    function refreshTotals() {
      var sum = 0, qsum = 0, bad = 0;
      state.rows.forEach(function (r) {
        if (r.include) {
          sum += (r.qty || 0) * (r.price || 0);
          qsum += (r.qty || 0);
          /* تطبیق تقریبی هم «نیاز به بازبینی» است — تطبیق اشتباهِ ۴۵٪
             نباید مثل ردیف سالم دیده شود */
          if (!r.ok || r.fuzzyLow || r.matchKind === "fuzzy") bad++;
        }
      });
      var parts = ["جمع اقلام ثبت‌شده: " + fmt(sum)];
      if (state.itemCount != null) parts.push("تعداد اقلام فاکتور: " + fmt(state.itemCount) + " / شناسایی‌شده: " + fmt(qsum));
      if (state.invoiceTotal != null) parts.push("جمع کل فاکتور (OCR): " + fmt(state.invoiceTotal));
      if (state.invoiceTotal != null && sum > 0 && Math.abs(sum - state.invoiceTotal) > Math.max(1000, state.invoiceTotal * 0.05)) parts.push("⚠ اختلاف با جمع کل فاکتور");
      if (bad > 0) parts.push("⚠ " + bad + " ردیف نیاز به بازبینی دارد");
      totRows.textContent = parts.join("  |  ");
    }

    state.rows.forEach(function (r, ri) {
      var tr = el("tr");
      var cb = el("input"); cb.type = "checkbox"; cb.checked = r.include;
      cb.addEventListener("change", function () { r.include = cb.checked; refreshTotals(); });
      var td0 = el("td"); td0.appendChild(cb); tr.appendChild(td0);

      var nameIn = el("input", "zen-scan-in name");
      nameIn.type = "text";
      nameIn.value = r.name;
      nameIn.addEventListener("change", function () {
        r.name = nameIn.value.trim();
        matchRows([r]);
        renderMatchCell();
        paintStatus();
        refreshTotals();
      });
      var td1 = el("td"); td1.appendChild(nameIn); tr.appendChild(td1);

      var tdS = el("td", "zen-scan-status");
      function paintStatus() {
        tdS.innerHTML = "";
        if (r.fuzzyLow) tdS.appendChild(el("span", "zen-scan-badge warn", "≈ تطبیق تقریبی"));
        tdS.appendChild(el("span", "zen-scan-badge " + (r.ok ? "ok" : "warn"), r.ok ? "✓" : "⚠ بازبینی"));
      }
      paintStatus();
      tr.appendChild(tdS);

      var td2 = el("td", "zen-scan-match");
      function renderMatchCell() {
        td2.innerHTML = "";
        var sel = el("select", "zen-scan-in match");
        function opt(val, label, kind) {
          var o = el("option", null, label);
          o.value = val;
          sel.appendChild(o);
        }
        opt("", "＋ کالای جدید", "new");
        r.candidates.forEach(function (c) {
          opt(c.id, c.name + " (" + Math.round(c.score * 100) + "٪)", "fuzzy");
        });
        var known = null;
        state.products.forEach(function (p) { if (p.id === r.matchId) known = p; });
        if (r.matchId && !known) {
          var oo = el("option", null, "شناسهٔ نامعتبر"); oo.value = r.matchId; sel.appendChild(oo);
        } else if (r.matchId && known) {
          var cur = el("option", null, known.name + (r.matchKind === "fuzzy" ? " — تطبیق تقریبی (بررسی کنید)" : " — موجود")); cur.value = r.matchId; sel.appendChild(cur);
        }
        sel.value = r.matchId;
        sel.addEventListener("change", function () {
          r.matchId = sel.value;
          r.matchKind = sel.value ? "exact" : "new";
          /* با تغییر تطبیق، قیمت فروش و گروه از نو بر اساس وضعیت جدید تنظیم می‌شود */
          if (!r.sellTouched) { r.sell = null; sellIn.value = sellDefault() || ""; }
          gsWrap.style.display = r.matchId ? "none" : "";
        });
        td2.appendChild(sel);
      }
      tr.appendChild(td2);

      var qtyIn = el("input", "zen-scan-in num");
      qtyIn.type = "number"; qtyIn.min = "0"; qtyIn.step = "any"; qtyIn.dir = "ltr";
      qtyIn.value = r.qty;
      qtyIn.addEventListener("change", function () { r.qty = parseFloat(qtyIn.value) || 0; calcTotal(); refreshTotals(); });
      var td3 = el("td"); td3.appendChild(qtyIn); tr.appendChild(td3);

      var priceIn = el("input", "zen-scan-in num");
      priceIn.type = "number"; priceIn.min = "0"; priceIn.step = "any"; priceIn.dir = "ltr";
      priceIn.value = r.price;
      priceIn.addEventListener("change", function () {
        r.price = parseFloat(priceIn.value) || 0;
        calcTotal();
        refreshTotals();
        /* قیمت خرید عوض شد → قیمت فروشِ دست‌نخورده خودکار به‌روز می‌شود */
        if (!r.sellTouched) { r.sell = null; sellIn.value = sellDefault() || ""; }
      });
      var td4 = el("td"); td4.appendChild(priceIn); tr.appendChild(td4);

      /* قیمت فروش — پیش‌فرض = فی خرید × (۱ + حاشیهٔ سود٪)؛ برای کالای موجود، فی فروش فعلی */
      var sellIn = el("input", "zen-scan-in num");
      sellIn.type = "number"; sellIn.min = "0"; sellIn.step = "any"; sellIn.dir = "ltr";
      sellIn.placeholder = "قیمت فروش";
      function sellDefault() {
        if (r.matchId) {
          var p = null;
          state.products.forEach(function (pp) { if (pp.id === r.matchId) p = pp; });
          if (p && Number(p.sellPrice) > 0) return Math.round(Number(p.sellPrice));
          return null;
        }
        return Math.round((r.price || 0) * (1 + getMargin() / 100));
      }
      if (r.sell == null) r.sell = sellDefault();
      sellIn.value = (r.sell != null && r.sell > 0) ? r.sell : "";
      sellIn.addEventListener("change", function () {
        var v = parseFloat(sellIn.value);
        r.sell = (isFinite(v) && v > 0) ? Math.round(v) : null;
        r.sellTouched = r.sell != null;
        if (r.sell == null) { r.sell = sellDefault(); sellIn.value = (r.sell != null && r.sell > 0) ? r.sell : ""; }
      });
      var tdSell = el("td"); tdSell.appendChild(sellIn); tr.appendChild(tdSell);

      /* گروه و زیرگروه — فقط برای کالای جدید (در ثبت، گروه جدید هم ساخته می‌شود) */
      var tdGs = el("td");
      var gsWrap = el("div", "zen-scan-gs");
      gsWrap.style.display = r.matchId ? "none" : "";
      var gIn = el("input", "zen-scan-in gs");
      gIn.type = "text"; gIn.placeholder = "گروه";
      gIn.value = r.groupName || "";
      var sIn = el("input", "zen-scan-in gs");
      sIn.type = "text"; sIn.placeholder = "زیرگروه";
      sIn.value = r.subName || "";
      var gdls = el("div"), sdls = el("div");
      gsWrap.appendChild(gIn); gsWrap.appendChild(sIn); gsWrap.appendChild(gdls); gsWrap.appendChild(sdls);
      tdGs.appendChild(gsWrap);
      tr.appendChild(tdGs);
      function uniqNames(arr) {
        var seen = {}, out = [];
        (arr || []).forEach(function (x) {
          x = String(x || "").trim();
          if (x && !seen[x]) { seen[x] = 1; out.push(x); }
        });
        return out;
      }
      function groupNameById(gid) {
        var n = "";
        (state.groups || []).forEach(function (g) { if (g.id === gid) n = String(g.name || ""); });
        return n;
      }
      function fillGdl() {
        gdls.innerHTML = "";
        var dl = el("datalist"); dl.id = "zen-gdl-" + ri;
        uniqNames((state.groups || []).map(function (g) { return g.name; })).forEach(function (n) {
          var o = el("option"); o.value = n; dl.appendChild(o);
        });
        gdls.appendChild(dl);
        gIn.setAttribute("list", dl.id);
      }
      function fillSdl() {
        sdls.innerHTML = "";
        var dl = el("datalist"); dl.id = "zen-sdl-" + ri;
        var gn = String(r.groupName || "").trim();
        uniqNames((state.subs || []).filter(function (s) {
          if (!gn) return true;
          var gid = s.groupId || (s.group && s.group.id);
          return String(groupNameById(gid) || "").trim() === gn;
        }).map(function (s) { return s.name; })).forEach(function (n) {
          var o = el("option"); o.value = n; dl.appendChild(o);
        });
        sdls.appendChild(dl);
        sIn.setAttribute("list", dl.id);
      }
      fillGdl(); fillSdl();
      gIn.addEventListener("change", function () { r.groupName = gIn.value.trim(); fillSdl(); });
      sIn.addEventListener("change", function () { r.subName = sIn.value.trim(); });
      /* پر کردن سلول تطبیق بعد از آماده شدن sellIn/gsWrap (شنوندهٔ تغییر به آن‌ها ارجاع دارد) */
      renderMatchCell();

      var totCell = el("td", "zen-scan-linenum", fmt(r.qty * r.price));
      function calcTotal() { totCell.textContent = fmt((r.qty || 0) * (r.price || 0)); }
      tr.appendChild(totCell);

      var del = el("button", "zen-scan-rowdel");
      del.type = "button"; del.textContent = "حذف";
      del.addEventListener("click", function () { state.rows.splice(ri, 1); renderReview(); });
      var td6 = el("td"); td6.appendChild(del); tr.appendChild(td6);
      tbody.appendChild(tr);
    });

    var addRow = el("button", "zen-scan-btn small");
    addRow.type = "button"; addRow.textContent = "＋ افزودن ردیف دستی";
    addRow.addEventListener("click", function () {
      state.rows.push({ name: "", qty: 1, price: 0, total: 0, matchId: "", matchKind: "new", candidates: [], include: true,
        sell: null, sellTouched: false, groupName: "", subName: "" });
      renderReview();
    });
    b.appendChild(addRow);

    var totRows = el("div", "zen-scan-totals");
    b.appendChild(totRows);
    refreshTotals();

    var warn = el("div", "zen-scan-warn");
    if (!isAdmin()) warn.textContent = "توجه: تغییر قیمت خرید فقط برای ادمین اصلی ثبت می‌شود؛ برای سایر کاربران فقط تعداد در انبار ثبت خواهد شد.";
    if (warn.textContent) b.appendChild(warn);

    /* دکمه‌های اقدام */
    var acts = el("div", "zen-scan-actions");
    var commit = el("button", "zen-scan-btn zen-scan-primary");
    commit.type = "button"; commit.textContent = "📥 ثبت فاکتور خرید + ورود کالا به انبار";
    commit.addEventListener("click", function () {
      if (commit.getAttribute("data-busy")) return;
      commit.setAttribute("data-busy", "1");
      commit.classList.add("zen-busy");
      commitToStore().catch(function (e) { setProgress(null); toast(e.message || String(e), true); })
        .then(function () { commit.removeAttribute("data-busy"); commit.classList.remove("zen-busy"); });
    });
    acts.appendChild(commit);

    var xl = el("button", "zen-scan-btn");
    xl.type = "button"; xl.textContent = "📊 خروجی اکسل";
    xl.addEventListener("click", exportExcel);
    acts.appendChild(xl);

    var raw = el("button", "zen-scan-btn");
    raw.type = "button"; raw.textContent = "🔤 متن خام OCR";
    raw.addEventListener("click", renderRaw);
    acts.appendChild(raw);

    var again = el("button", "zen-scan-btn");
    again.type = "button"; again.textContent = "＋ تصویر بیشتر";
    again.addEventListener("click", function () { fileInput.click(); });
    acts.appendChild(again);

    b.appendChild(acts);
  }

  /* ---------- نمایش متن خام ---------- */
  function renderRaw() {
    if (!ui) return; /* پنجره بسته شده — رندر بدون پنجره ممنوع */
    var b = ui.body;
    b.innerHTML = "";
    var pre = el("pre", "zen-scan-raw");
    pre.dir = "rtl";
    pre.textContent = state.rawText || "(متنی شناسایی نشد)";
    b.appendChild(pre);
    var back = el("button", "zen-scan-btn zen-scan-primary");
    back.type = "button"; back.textContent = "بازگشت";
    back.addEventListener("click", function () { state.rows.length ? renderReview() : renderPicker(); });
    b.appendChild(back);
  }

  /* ---------- ثبت در انبار ---------- */
  var committing = false; /* گارد ثبت مضاعف — دو ضربهٔ سریع = دو سند/دو کالای تکراری */
  function commitToStore() {
    if (committing) return Promise.resolve();
    var rows = state.rows.filter(function (r) { return r.include && r.name && r.qty > 0; });
    if (!rows.length) { toast("هیچ ردیف معتبری برای ثبت وجود ندارد", true); return Promise.resolve(); }
    if (!state.meta.storeId) { toast("انبار را انتخاب کنید", true); return Promise.resolve(); }
    committing = true;
    setProgress("در حال ثبت…", 20);

    var newRows = rows.filter(function (r) { return !r.matchId; });
    var importPromise = newRows.length
      ? api("POST", "/api/products-import", {
          rows: newRows.map(function (r) {
            var sell = (r.sell != null && r.sell > 0) ? Math.round(r.sell)
              : Math.round((r.price || 0) * (1 + getMargin() / 100));
            return {
              name: r.name,
              unit: "",
              buyPrice: r.price || 0,
              /* قیمت فروش خودکار = قیمت خرید × (۱ + حاشیهٔ سود٪) — در جدول بازبینی قابل تغییر بود */
              sellPrice: sell,
              group: r.groupName || "",
              sub: r.subName || "",
              initialAmount: 0, /* موجودی از طریق سند ورود کالا اضافه می‌شود */
              desc: "ایجادشده با اسکن فاکتور"
            };
          })
        })
      : Promise.resolve({ ok: true, created: 0, updated: 0 });

    var run = importPromise.then(function (imp) {
      setProgress("همگام‌سازی کالاها…", 50);
      return api("GET", "/api/crud/product").then(function (res) {
        state.products = res.rows || [];
        var map = {};
        state.products.forEach(function (p) { map[normName(p.name).toLowerCase()] = p.id; });
        var items = [], priceUpdates = [], sellUpdates = [], missing = [], itemRows = [];
        rows.forEach(function (r) {
          var pid = r.matchId;
          if (!pid) pid = map[normName(r.name).toLowerCase()] || "";
          if (!pid) { missing.push(r.name); r._missing = true; return; }
          items.push({ productId: pid, count: r.qty, text: "اسکن فاکتور — فی " + fmt(r.price) });
          itemRows.push({ row: r, productId: pid });
          if (r.price > 0) priceUpdates.push({ id: pid, name: r.name, price: r.price });
          /* قیمت فروش کالای موجود — فقط برای ادمین اصلی و فقط اگر کاربر تغییرش داده باشد */
          if (r.sell != null && r.sell > 0 && r.sellTouched) sellUpdates.push({ id: pid, price: Math.round(r.sell) });
        });
        if (missing.length) {
          toast("برای " + missing.length + " ردیف کالای متناظر پیدا نشد — این ردیف‌ها پس از ثبت باقی می‌مانند: " + missing.slice(0, 3).join("، "), true);
        }
        if (!items.length) { setProgress(null); return null; }
        setProgress("به‌روزرسانی قیمت کالاهای موجود…", 70);
        var updates = isAdmin()
          ? Promise.all(priceUpdates.map(function (u) {
              return api("PUT", "/api/crud/product", { id: u.id, buyPrice: u.price }).catch(function () { return null; });
            }).concat(sellUpdates.map(function (u) {
              return api("PUT", "/api/crud/product", { id: u.id, sellPrice: u.price }).catch(function () { return null; });
            })))
          : Promise.resolve([]);
        return updates.then(function () {
          /* ──── فاکتور خرید + سند ورود پیوند‌دار ────
             افزودن موجودی بدون بهای تمام‌شده ممنوع: ابتدا فاکتور خرید ثبت می‌شود،
             سپس سند ENTER با ارجاع متنی به شمارهٔ فاکتور ساخته می‌شود تا
             سود و زیان قابل محاسبه بماند. شکست فاکتور = بدون سند انبار. */
          setProgress("ثبت فاکتور خرید…", 80);
          var invItems = itemRows.map(function (x) {
            return { productId: x.productId, title: x.row.name, count: x.row.qty, unitPrice: x.row.price || 0, discount: 0, tax: 0, text: "" };
          });
          return resolveScanSupplier().then(function (sup) {
            if (!sup.ok) {
              setProgress(null);
              toast("فاکتور خرید ثبت نشد: " + sup.message + " — سند انباری ساخته نشد تا موجودی بدون بهای تمام‌شده اضافه شود", true);
              return null;
            }
            return api("POST", "/api/invoices", {
              kind: "BUY",
              personId: sup.id,
              date: state.meta.date,
              discount: 0,
              payType: "نقدی",
              desc: "ثبت خودکار از اسکن فاکتور",
              items: invItems
            }).then(function (invRes) {
              var inv = (invRes && (invRes.invoice || invRes.row)) || null;
              if (!inv || inv.id == null) {
                setProgress(null);
                toast("فاکتور خرید ثبت نشد" + (invRes && invRes.error ? (" — " + invRes.error) : "") + " — سند انبار ساخته نشد تا بهای تمام‌شده بی‌سند نماند", true);
                return null;
              }
              setProgress("ثبت سند ورود کالا…", 90);
              return api("POST", "/api/store-docs", {
                kind: "ENTER",
                date: state.meta.date,
                storeId: state.meta.storeId,
                personId: sup.id,
                desc: "سند خودکار بر اساس فاکتور خرید شمارهٔ " + (inv.number != null ? inv.number : "—") + (inv.id ? (" (#" + inv.id + ")") : "") + " — ثبت خودکار از اسکن فاکتور",
                items: items
              }).then(function (docRes) {
                setProgress(null);
                var num = docRes && docRes.doc ? docRes.doc.number : "";
                toast("فاکتور خرید شمارهٔ " + (inv.number != null ? inv.number : "—") + " و سند ورود کالا شمارهٔ " + num + " ثبت شد — " + items.length + " ردیف" + (imp && imp.created ? "، " + imp.created + " کالای جدید ساخته شد" : ""));
                /* فقط ردیف‌های واقعاً ثبت‌شده پاک می‌شوند؛ ردیف‌های بدون تطبیق با فلگ _pending باقی می‌مانند */
                itemRows.forEach(function (x) { x.row._committed = true; });
                state.rows.forEach(function (r) { if (r._missing) r._pending = true; });
                state.rows = state.rows.filter(function (r) { return !r._committed; });
                if (state.rows.length) {
                  renderReview();
                } else {
                  /* شروع تازه برای فاکتور بعدی — تصاویر قبلی پاک می‌شوند تا دوباره اسکن نشوند */
                  state.images = [];
                  state.rawText = "";
                  state.invoiceTotal = null;
                  state.subtotal = null;
                  state.tax = null;
                  state.discount = null;
                  closeScanner();
                }
                try { window.dispatchEvent(new Event("zen-scan-done")); } catch (e) {}
                return docRes;
              });
            });
          }).catch(function (e) {
            /* شکست در هر مرحله — ردیف‌ها نگه داشته می‌شوند تا کاربر دوباره تلاش کند */
            setProgress(null);
            toast("ثبت خودکار ناموفق: " + (e && e.message ? e.message : String(e)) + " — ردیف‌ها در جدول بازبینی باقی ماندند", true);
            state.rows.forEach(function (r) { if (r._missing) r._pending = true; });
            renderReview();
            return null;
          });
        });
      });
    });
    /* آزاد کردن گارد در هر دو مسیر موفقیت/خطا — و انتشار خطا برای نمایش */
    return run.then(function (res) { committing = false; return res; }, function (e) { committing = false; throw e; });
  }

  /* ---------- خروجی اکسل ---------- */
  function exportExcel() {
    var rows = state.rows.filter(function (r) { return r.include; });
    if (!rows.length) { toast("ردیفی برای خروجی وجود ندارد", true); return; }
    /* شیت ۱: قالب ورود کالاها (قابل استفاده در «ورود گروهی کالاها») */
    var s1 = [["ردیف", "سریال", "نام کالا", "گروه", "زیرگروه", "واحد", "قیمت خرید", "قیمت فروش", "تخفیف خرید %", "تخفیف فروش %", "مالیات %", "بارکد", "بارکد ۲", "موجودی اولیه", "حداقل موجودی", "حداکثر موجودی", "فعال", "توضیحات"]];
    rows.forEach(function (r, i) {
      var sell = (r.sell != null && r.sell > 0) ? r.sell : Math.round((r.price || 0) * (1 + getMargin() / 100));
      s1.push([i + 1, "", r.name, r.groupName || "", r.subName || "", "", r.price || 0, sell, "", "", "", "", "", r.qty || 0, "", "", "فعال", "اسکن فاکتور"]);
    });
    /* شیت ۲: گزارش اقلام فاکتور */
    var s2 = [["تاریخ سند", state.meta.date], ["انبار", (state.stores.find(function (s) { return s.id === state.meta.storeId; }) || {}).name || ""], ["تأمین‌کننده", (state.persons.find(function (p) { return p.id === state.meta.personId; }) || {}).name || "—"], [], ["ردیف", "نام کالا", "تطبیق", "گروه", "زیرگروه", "تعداد", "فی خرید", "قیمت فروش", "مبلغ کل"]];
    rows.forEach(function (r, i) {
      var kind = r.matchId ? "موجود در انبار" : "کالای جدید";
      var sell = (r.sell != null && r.sell > 0) ? r.sell : "";
      s2.push([i + 1, r.name, kind, r.groupName || "", r.subName || "", r.qty || 0, r.price || 0, sell, (r.qty || 0) * (r.price || 0)]);
    });
    var sum = rows.reduce(function (a, r) { return a + (r.qty || 0) * (r.price || 0); }, 0);
    s2.push([], ["جمع اقلام", sum]);
    if (state.invoiceTotal != null) s2.push(["جمع کل فاکتور (OCR)", state.invoiceTotal]);
    try {
      downloadBlob(buildXlsx([{ name: "کالاها", rows: s1 }, { name: "اقلام فاکتور", rows: s2 }]),
        "اسکن-فاکتور-" + todayJalaliStr().replace(/\//g, "-") + ".xlsx");
      toast("فایل اکسل ساخته شد");
    } catch (e) {
      toast("ساخت اکسل ناموفق بود: " + (e.message || e), true);
    }
  }

  /* ---------- باز/بستن ---------- */
  var ui = null;
  function openScanner() {
    if (!canScan()) { toast("دسترسی لازم برای اسکن فاکتور را ندارید", true); return; }
    if (ui) return;
    ui = buildOverlay();
    ensureInput();
    if (state.rows.length) renderReview();
    else if (state.images.length) renderPicker();
    else renderPicker();
  }
  function closeScanner() {
    /* بستن پنجره در حین اسکن = لغو اسکن (درخواست HTTP قطع و حلقه متوقف می‌شود) */
    scanCancel(true);
    if (ui) {
      if (ui.zenAiUnsub) { try { ui.zenAiUnsub(); } catch (eU) {} ui.zenAiUnsub = null; }
      ui.ov.remove();
      ui = null;
    }
  }

  /* ---------- API عمومی ---------- */
  window.zenOpenScanner = openScanner;
  window.zenCloseScanner = closeScanner;
  window.zenOpenAiSettings = openAiSheet;
  /* نام‌گذاری کامل شیت موتور اسکن — پنجرهٔ یکپارچهٔ تنظیمات (تب هوش مصنوعی و اسکن)
     از این مسیر برای «تنظیمات پیشرفتهٔ موتور» استفاده می‌کند */
  window.zenOpenScanEngineSettings = openAiSheet;
  window.zenBuildAiPanel = buildAiPanel;
  window.zenBuildSalesPanel = buildSalesPanel;
  /* ابزار تست/اشکال‌زدایی */
  window.zenScanDebug = {
    parseInvoiceText: parseInvoiceText,
    getState: function () { return state; },
    parseWordsToRows: parseWordsToRows,
    groupLines: groupLines,
    buildXlsx: buildXlsx,
    zipStore: zipStore,
    preprocess: preprocess,
    matchRows: matchRows,
    normName: normName,
    todayJalaliStr: todayJalaliStr,
    expandCandidates: expandCandidates,
    solveRowNumbers: solveRowNumbers,
    enrichRows: enrichRows,
    solveRowValues: solveRowValues,
    cleanOcrName: cleanOcrName,
    digitsOf: digitsOf,
    numericTok: numericTok,
    consensusPrices: consensusPrices,
    filterGeminiModels: filterGeminiModels,
    geminiTest: geminiTest,
    fetchGeminiModels: fetchGeminiModels,
    getMargin: getMargin,
    /* فقط برای تست خودکار: اسکن یک تصویر با URL */
    scanFileUrl: function (url) {
      return fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
        var f = new File([b], "test-invoice.jpg", { type: b.type || "image/jpeg" });
        openScanner();
        ensureInput();
        handleFiles([f]);
        return new Promise(function (res) {
          var n = 0;
          var iv = setInterval(function () {
            n++;
            if (window.zenScanDebug.getState().images.length || n > 100) { clearInterval(iv); res(true); }
          }, 100);
        });
      }).then(function () {
        return runScan().then(function (v) {
          /* ارسال محمولهٔ دیباگ فقط با ?zen-debug — بدون فلگ، دادهٔ فاکتور
             (نام‌ها/قیمت‌ها/برش‌ها) به هیچ URLی فرستاده نمی‌شود */
          if (!ZEN_DEBUG) return v;
          try {
            var dbg = window.__zenEnrichDebug || [];
            var payload = JSON.stringify(dbg.map(function (r) {
              return { n: r.name, q: r.qty, p: r.price, t: r.total, ok: r.ok, pd: r.pd, td: r.td, pv: r._pv || [], tv: r._tv || [] };
            }));
            var b = new Image();
            b.src = "/zen-scan-result?r=" + encodeURIComponent(payload);
            /* دیباگ: برش pb/tb سه ردیف اول */
            var cv2 = state.images[0] && state.images[0].canvas;
            if (cv2) {
              dbg.slice(0, 3).forEach(function (r, i) {
                ["pb", "tb"].forEach(function (k) {
                  var bx = r[k];
                  if (!bx) return;
                  var x0 = Math.max(0, bx[0] - 3), y0 = Math.max(0, bx[1] - 4);
                  var w2 = Math.min(cv2.width, bx[2] + 3) - x0, h2 = Math.min(cv2.height, bx[3] + 4) - y0;
                  if (w2 < 4 || h2 < 4) return;
                  var c2 = document.createElement("canvas");
                  c2.width = w2 * 2; c2.height = h2 * 2;
                  var cx2 = c2.getContext("2d");
                  cx2.fillStyle = "#fff"; cx2.fillRect(0, 0, c2.width, c2.height);
                  cx2.drawImage(cv2, x0, y0, w2, h2, 0, 0, w2 * 2, h2 * 2);
                  var u = c2.toDataURL("image/png");
                  for (var off = 0; off < u.length; off += 3600) {
                    new Image().src = "/c?" + k + i + "-" + off + "=" + encodeURIComponent(u.slice(off, off + 3600));
                  }
                });
              });
            }
          } catch (e) {}
          return v;
        }).catch(function () { return false; });
      });
    }
  };

  /* تمیزکاری هنگام خروج از صفحه */
  window.addEventListener("beforeunload", function () {
    try { if (tessWorker) tessWorker.terminate(); } catch (e) {}
  });
})();
