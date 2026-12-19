/* ============================================================
   ZenVoice v1 — فرمان صوتی سریع هوشمند (Quick Voice Command)
   معماری ماژولار مطابق طراحی:
     §1  QuickVoicePreferences — روش ضبط، حالت تایید مالی، محدودهٔ مجاز
     §2  نرمال‌ساز عدد فارسی/عربی — رقم‌ها و عددواژه‌ها → Double/Long استاندارد
     §3  WAVE Encoder — PCM16 → هدر RIFF/WAVE استاندارد ۴۴ بایتی (audio/wav)
     §4  تقویم جلالی Pure — تاریخ/ساعت دقیق دستگاه برای تاریخ‌گذاری اسناد
     §5  ابزارهای واقعی حسابداری و انبارداری — متصل به API محلی برنامه
         (بدون هیچ دادهٔ ساختگی؛ همان مسیری که خود رابط کاربری استفاده می‌کند)
     §6  الگوی ایمنی اسناد مالی — PREVIEW_BEFORE_COMMIT / AUTO_COMMIT + TaskScope
         + PendingActionStore (تایید/لغو پیش‌نویس)
     §7  QuickVoiceRestRunner — حلقهٔ Function Calling چندمرحله‌ای (MAX_TOOL_HOPS=5)
         روی ZenAI (:generateContent — مستقیم یا پروکسی) با حفظ عیناً بخش‌های مدل
         (thought، thoughtSignature/thought_signature، functionCall بدون ساخت id)
     §8  دریافت صدا — GEMINI_AUDIO_HTTP (پل بومی AudioRecord → audio/wav)
         و DEVICE_SPEECH_RECOGNIZER (پل بومی SpeechRecognizer fa-IR با partial)
     §9  رابط کاربری — BottomSheet سبک هم‌طراز پوسته (ویزوالایزر دایره‌ای،
         کارت پیش‌نمایش تایید، کارت سند ثبت‌شده، ورود متن جایگزین)
     §10 توابع خالی (Pure) — قابل تست واحد در Node
   ------------------------------------------------------------
   این ماژول به ZenAI v1 (zen-ai.js) وابسته است و هیچ HTTP جداگانه‌ای
   نمی‌سازد؛ کلید و اتصال از همان تنظیمات تأییدشدهٔ کاربر خوانده می‌شود.
   ============================================================ */
(function (global) {
  "use strict";

  var V = {};
  V.VERSION = "1.0.0";
  var PURE = {};
  V.pure = PURE;

  var MAX_TOOL_HOPS = 5;          /* سقف گام‌های Function Calling */
  var MAX_RECORD_SECONDS = 35;    /* سقف مدت ضبط صدا */
  var MIN_VALID_SECONDS = 0.8;    /* حداقل طول معتبر ضبط */
  var SEARCH_LIMIT = 15;          /* سقف نتایج جستجو در پاسخ ابزار */
  var MAX_INVOICE_ITEMS = 40;

  function isArr(x) { return Object.prototype.toString.call(x) === "[object Array]"; }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function now() { return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }
  function round0(n) { return Math.max(0, Math.round(Number(n) || 0)); }

  /* ============================================================
     §1  QuickVoicePreferences — ذخیره‌سازی و اعتبارسنجی تنظیمات
     ============================================================ */
  var LS_KEY = "zen.voice.settings.v1";

  var METHODS = ["GEMINI_AUDIO_HTTP", "DEVICE_SPEECH_RECOGNIZER"];
  var COMMIT_MODES = ["PREVIEW_BEFORE_COMMIT", "AUTO_COMMIT"];
  var TASK_SCOPES = ["ALL", "READ_ONLY", "INVOICES_ONLY", "STORE_PRICE_ONLY"];

  var METHOD_LABELS = {
    GEMINI_AUDIO_HTTP: "ضبط صدا و ارسال به مدل — بالاترین دقت برای فارسی و نام کالاها",
    DEVICE_SPEECH_RECOGNIZER: "تبدیل گفتار به متن روی خود گوشی"
  };
  var COMMIT_LABELS = {
    PREVIEW_BEFORE_COMMIT: "پیش‌نمایش و تایید قبل از ثبت نهایی (پیشنهادی)",
    AUTO_COMMIT: "ثبت مستقیم — سریع، بدون تایید (برای کاربران حرفه‌ای)"
  };
  var SCOPE_LABELS = {
    ALL: "همه عملیات مجاز",
    READ_ONLY: "فقط استعلام و گزارش — بدون هیچ تغییری",
    INVOICES_ONLY: "فقط فاکتور فروش/خرید",
    STORE_PRICE_ONLY: "فقط انبار و قیمت"
  };
  V.METHOD_LABELS = METHOD_LABELS;
  V.COMMIT_LABELS = COMMIT_LABELS;
  V.SCOPE_LABELS = SCOPE_LABELS;

  /* محدودهٔ مجاز — فهرست ابزارهای مجاز به تفکیک محدوده */
  var SCOPE_RULES = {
    ALL: null, /* همه */
    READ_ONLY: ["search_inventory_and_parties", "get_stock_and_price_report", "get_financial_report", "get_today_jalali_info", "list_open_invoices"],
    INVOICES_ONLY: ["search_inventory_and_parties", "get_stock_and_price_report", "get_financial_report", "get_today_jalali_info", "list_open_invoices", "create_invoice_draft_or_commit", "create_product", "create_person"],
    STORE_PRICE_ONLY: ["search_inventory_and_parties", "get_stock_and_price_report", "get_today_jalali_info", "list_open_invoices", "update_product_price", "create_stock_movement", "create_product"]
  };
  PURE.SCOPE_RULES = SCOPE_RULES;

  var settings = null;

  PURE.validateSettings = function (s) {
    var out = {};
    var errs = [];
    s = s || {};
    out.method = METHODS.indexOf(s.method) >= 0 ? s.method : "GEMINI_AUDIO_HTTP";
    if (s.method && METHODS.indexOf(s.method) < 0) errs.push("روش ضبط نامعتبر است");
    out.commitMode = COMMIT_MODES.indexOf(s.commitMode) >= 0 ? s.commitMode : "PREVIEW_BEFORE_COMMIT";
    if (s.commitMode && COMMIT_MODES.indexOf(s.commitMode) < 0) errs.push("حالت تایید مالی نامعتبر است");
    out.taskScope = TASK_SCOPES.indexOf(s.taskScope) >= 0 ? s.taskScope : "ALL";
    if (s.taskScope && TASK_SCOPES.indexOf(s.taskScope) < 0) errs.push("محدودهٔ مجاز نامعتبر است");
    var ms = Number(s.maxSeconds);
    out.maxSeconds = (ms >= 5 && ms <= 60) ? ms : MAX_RECORD_SECONDS;
    return { ok: errs.length === 0, errors: errs, normalized: out };
  };

  function lsGet(k) {
    try { return (typeof global.localStorage !== "undefined" && global.localStorage) ? global.localStorage.getItem(k) : null; } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { if (typeof global.localStorage !== "undefined" && global.localStorage) global.localStorage.setItem(k, v); } catch (e) {}
  }

  function loadSettings() {
    var raw = lsGet(LS_KEY);
    var parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    var v = PURE.validateSettings(parsed ? parsed : {}).normalized;
    settings = v;
    return v;
  }
  function persistSettings() {
    try { lsSet(LS_KEY, JSON.stringify(settings)); } catch (e) {}
    try {
      if (typeof global.dispatchEvent === "function" && typeof global.CustomEvent === "function")
        global.dispatchEvent(new global.CustomEvent("zen-voice-change", { detail: clone(settings) }));
    } catch (e) {}
  }
  V.getSettings = function () { if (!settings) loadSettings(); return clone(settings); };
  V.updateSettings = function (patch) {
    if (!settings) loadSettings();
    var merged = {};
    for (var k in settings) if (Object.prototype.hasOwnProperty.call(settings, k)) merged[k] = settings[k];
    patch = patch || {};
    for (var p in patch) if (Object.prototype.hasOwnProperty.call(patch, p)) merged[p] = patch[p];
    var res = PURE.validateSettings(merged);
    if (!res.ok) return { ok: false, errors: res.errors, settings: clone(settings) };
    settings = res.normalized;
    persistSettings();
    return { ok: true, settings: clone(settings) };
  };
  /* فقط برای تست واحد — بارگذاری دوبارهٔ تنظیمات از مخزن */
  V._reloadSettings = function () { return clone(loadSettings()); };

  /* ============================================================
     §1-ب  ZenPrefs — تنظیمات کسب‌وکار (مستقل از تنظیمات صوتی)
     sellWithoutStock: اجازهٔ فروش کالای بدون موجودی (پیش‌فرض: بله = رفتار فعلی)
        وقتی خاموش باشد، فروش فقط تا مقدار موجودی هر کالا مجاز است.
     autoStoreDocs: سند ورود/خروج انبار به‌صورت خودکار پس از ثبت
        فاکتور خرید/فروش (پیش‌فرض: خاموش = دستی)
     ============================================================ */
  var PREFS_LS_KEY = "zen.prefs.v1";
  var prefs = null;

  PURE.validatePrefs = function (p) {
    var out = {};
    p = p || {};
    out.sellWithoutStock = (p.sellWithoutStock === false) ? false : true;
    out.autoStoreDocs = (p.autoStoreDocs === true) ? true : false;
    return out;
  };

  function loadPrefs() {
    var raw = lsGet(PREFS_LS_KEY);
    var parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    prefs = PURE.validatePrefs(parsed ? parsed : {});
    return prefs;
  }
  V.getPrefs = function () { if (!prefs) loadPrefs(); return clone(prefs); };
  V.updatePrefs = function (patch) {
    if (!prefs) loadPrefs();
    prefs = PURE.validatePrefs(Object.assign({}, prefs, patch || {}));
    lsSet(PREFS_LS_KEY, JSON.stringify(prefs));
    fire({ type: "prefsChanged", prefs: clone(prefs) });
    return clone(prefs);
  };
  /* برچسب‌ها برای پنجرهٔ تنظیمات یکپارچه */
  V.PREFS_LABELS = {
    sellWithoutStock: "اجازهٔ فروش کالای فاقد موجودی (رفتار فعلی)",
    sellWithoutStockOff: "فروش فقط بر اساس موجودی هر کالا مجاز است",
    autoStoreDocs: "سند ورود/خروج انبار به‌صورت خودکار پس از ثبت فاکتور خرید/فروش"
  };

  function toolAllowed(name) {
    if (!settings) loadSettings();
    var rules = SCOPE_RULES[settings.taskScope];
    if (!rules) return true;
    return rules.indexOf(name) >= 0;
  }
  PURE.toolAllowed = toolAllowed;

  /* ============================================================
     §2  نرمال‌ساز عدد فارسی/عربی (Pure)
     رقم‌ها (۰-۹ / ٠-٩)، جداکننده‌ها و عددواژه‌ها تا تریلیون
     ============================================================ */
  var FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  var AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

  PURE.toLatinDigits = function (s) {
    return String(s == null ? "" : s)
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); });
  };

  /* ارقام لاتین → فارسی — برای متن‌های رو‌به‌کاربر مثل «۳ روز پیش» */
  PURE.toPersianDigits = function (s) {
    return String(s == null ? "" : s).replace(/[0-9]/g, function (d) { return FA_DIGITS[Number(d)]; });
  };

  /* نرمال‌سازی عبارت جستجو — بی‌توجهی به حروف بزرگ/کوچک لاتین،
     ی/ك عربی در برابر فارسی، همزه، نیم‌فاصله و فاصله‌های اضافه */
  PURE.normSearch = function (s) {
    return String(s == null ? "" : s)
      .toLowerCase()
      .replace(/[\u200c\u200e\u200f\uFEFF]/g, "")
      .replace(/ي/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/ة/g, "ه")
      .replace(/[أإ]/g, "ا")
      .replace(/\s+/g, " ")
      .trim();
  };

  var UNIT_WORDS = {
    "صفر": 0, "یک": 1, "یکی": 1, "یه": 1, "دو": 2, "سه": 3, "چهار": 4, "چار": 4, "پنج": 5,
    "شش": 6, "شیش": 6, "هفت": 7, "هشت": 8, "نه": 9,
    "ده": 10, "یازده": 11, "دوازده": 12, "سیزده": 13, "چهارده": 14, "پانزده": 15, "پونزده": 15,
    "شانزده": 16, "شونزده": 16, "هفده": 17, "هجده": 18, "هیجده": 18, "نوزده": 19,
    "بیست": 20, "سی": 30, "چهل": 40, "پنجاه": 50, "شصت": 60, "هفتاد": 70, "هشتاد": 80, "نود": 90,
    "صد": 100, "یکصد": 100, "دویست": 200, "سیصد": 300, "چهارصد": 400, "پانصد": 500, "ششصد": 600,
    "هفتصد": 700, "هشتصد": 800, "نهصد": 900
  };
  var SCALE_WORDS = { "هزار": 1e3, "میلیون": 1e6, "میلیارد": 1e9, "تریلیون": 1e12 };
  var CURRENCY_WORDS = ["تومان", "تومن", "ریال", "تومانی", "ریالی"];
  var NOISE_WORDS = ["و", "حدوداً", "حدود", "تقریبا", "تقریباً", "مبلغ"];

  function stripCurrency(tokens) {
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (CURRENCY_WORDS.indexOf(t) >= 0) continue;
      out.push(t);
    }
    return out;
  }

  /* عددواژهٔ پیوسته را به عدد استاندارد تبدیل می‌کند؛ ورودی: توکن‌های فارسی */
  PURE.parseNumberWords = function (tokens) {
    var total = 0, current = -1;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (NOISE_WORDS.indexOf(t) >= 0) continue;
      if (Object.prototype.hasOwnProperty.call(SCALE_WORDS, t)) {
        var scale = SCALE_WORDS[t];
        if (current < 0) current = 1;
        current *= scale;
        total += current;
        current = -1;
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(UNIT_WORDS, t)) {
        if (current < 0) current = 0;
        current += UNIT_WORDS[t];
        continue;
      }
      if (t === "نیم") { /* «نیم» — مثلاً «یک و نیم» = ۱٫۵ */
        if (current < 0) current = 0;
        current += 0.5;
        continue;
      }
      /* توکن ناشناخته در میانهٔ عددواژه — عدد تا همین‌جا معتبر است */
      if (current >= 0) { total += current; current = -1; }
    }
    if (current >= 0) total += current;
    return total > 0 || total === 0 && tokens.length && tokens[0] === "صفر" ? total : (total || null);
  };

  /* اولین عدد قابل‌اتکای متن را برمی‌گرداند — عدد، رقم فارسی یا عددواژه */
  PURE.parseAmount = function (text) {
    var s = PURE.toLatinDigits(text == null ? "" : String(text)).replace(/\u066B/g, "."); /* «٫» اعشار عربی → نقطه */
    s = s.replace(/[,٬\s\u066C]/g, function (m, off, whole) {
      /* جداکنندهٔ هزارگان فقط بین رقم‌ها حذف می‌شود */
      var before = /\d$/.test(whole.slice(0, off));
      var after = /^\d/.test(whole.slice(off + m.length));
      return (before && after) ? "" : " ";
    });
    /* ۱) عدد لاتین مستقیم */
    var m = s.match(/-?\d+(?:\.\d+)?/);
    if (m) {
      var n = parseFloat(m[0]);
      if (isFinite(n)) {
        /* پس از عدد، ضریب مقیاس می‌تواند بیاید: «2.5 میلیون» */
        var tail = s.slice(m.index + m[0].length).trim();
        var tw = tail.split(/\s+/).filter(function (x) { return x && x !== "و"; });
        var mult = 1;
        for (var i = 0; i < tw.length; i++) {
          if (Object.prototype.hasOwnProperty.call(SCALE_WORDS, tw[i])) { mult = SCALE_WORDS[tw[i]]; break; }
          if (Object.prototype.hasOwnProperty.call(UNIT_WORDS, tw[i]) || /^\d/.test(tw[i])) break;
        }
        return n * mult;
      }
    }
    /* ۲) عددواژه فارسی */
    var words = s.toLowerCase().split(/\s+/);
    words = stripCurrency(words);
    var best = null;
    for (var start = 0; start < words.length; start++) {
      if (!Object.prototype.hasOwnProperty.call(UNIT_WORDS, words[start]) &&
          !Object.prototype.hasOwnProperty.call(SCALE_WORDS, words[start])) continue;
      var seq = [];
      var end = start;
      while (end < words.length) {
        var w = words[end];
        if (w === "و") { /* «و» فقط بین عددواژه‌ها معتبر است */
          if (end + 1 < words.length &&
              (Object.prototype.hasOwnProperty.call(UNIT_WORDS, words[end + 1]) ||
               Object.prototype.hasOwnProperty.call(SCALE_WORDS, words[end + 1]) ||
               words[end + 1] === "نیم")) { seq.push(w); end++; continue; }
          break;
        }
        if (w === "نیم") { seq.push(w); end++; continue; }
        if (Object.prototype.hasOwnProperty.call(UNIT_WORDS, w) || Object.prototype.hasOwnProperty.call(SCALE_WORDS, w)) {
          seq.push(w); end++; continue;
        }
        break;
      }
      var val = PURE.parseNumberWords(seq.filter(function (x) { return x !== "و"; }));
      if (val != null) {
        /* چند دنبالهٔ عددی متفاوت = عدد مبهم — حدسِ «بزرگ‌ترین» ممنوع */
        if (best == null) best = val;
        else if (best !== val) return null;
      }
      start = end - 1;
    }
    return best;
  };

  /* نرمال‌سازی آرگومان عددی ابزار — عدد، رشتهٔ رقم‌دار یا عددواژه */
  PURE.normalizeNumericArg = function (v) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (typeof v === "boolean") return null;
    var s = String(v).trim();
    if (!s) return null;
    var norm = PURE.toLatinDigits(s).replace(/\u066B/g, ".").replace(/[,٬\s\u066C]/g, "");
    var direct = parseFloat(norm);
    if (isFinite(direct) && /^\d+(\.\d+)?$/.test(norm)) return direct;
    return PURE.parseAmount(s);
  };

  /* ============================================================
     §3  WAVE Encoder (Pure) — PCM16 → RIFF/WAVE با هدر ۴۴ بایتی
     ============================================================ */
  function b64ToBytes(b64) {
    var atobFn = (typeof global.atob === "function") ? global.atob : null;
    if (atobFn) {
      var bin = atobFn(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof global.Buffer === "function") return new Uint8Array(global.Buffer.from(b64, "base64"));
    throw new Error("بدون decoder base64");
  }
  function bytesToB64(bytes) {
    var btoaFn = (typeof global.btoa === "function") ? global.btoa : null;
    if (btoaFn) {
      var bin = "";
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoaFn(bin);
    }
    if (typeof global.Buffer === "function") return global.Buffer.from(bytes).toString("base64");
    throw new Error("بدون encoder base64");
  }
  PURE.bytesToB64 = bytesToB64;
  PURE.b64ToBytes = b64ToBytes;

  /* هدر استاندارد ۴۴ بایتی WAV — PCM little-endian */
  PURE.wavHeader = function (dataBytes, sampleRate, channels, bitsPerSample) {
    channels = channels || 1;
    bitsPerSample = bitsPerSample || 16;
    var byteRate = sampleRate * channels * (bitsPerSample >> 3);
    var blockAlign = channels * (bitsPerSample >> 3);
    var h = new Uint8Array(44);
    function wstr(off, str) { for (var i = 0; i < str.length; i++) h[off + i] = str.charCodeAt(i); }
    function w32(off, v) { h[off] = v & 255; h[off + 1] = (v >> 8) & 255; h[off + 2] = (v >> 16) & 255; h[off + 3] = (v >>> 24) & 255; }
    function w16(off, v) { h[off] = v & 255; h[off + 1] = (v >> 8) & 255; }
    wstr(0, "RIFF");
    w32(4, 36 + dataBytes);      /* ChunkSize */
    wstr(8, "WAVE");
    wstr(12, "fmt ");
    w32(16, 16);                 /* Subchunk1Size (PCM) */
    w16(20, 1);                  /* AudioFormat = PCM */
    w16(22, channels);
    w32(24, sampleRate);
    w32(28, byteRate);
    w16(32, blockAlign);
    w16(34, bitsPerSample);
    wstr(36, "data");
    w32(40, dataBytes);
    return h;
  };

  /* PCM16 base64 → WAV base64 آمادهٔ inlineData با mime_type "audio/wav" */
  PURE.pcm16ToWavBase64 = function (pcmBase64, sampleRate, channels) {
    var pcm = b64ToBytes(String(pcmBase64 || ""));
    var header = PURE.wavHeader(pcm.length, sampleRate || 16000, channels || 1, 16);
    var wav = new Uint8Array(header.length + pcm.length);
    wav.set(header, 0);
    wav.set(pcm, header.length);
    return bytesToB64(wav);
  };

  /* RMS لحظه‌ای از نمونه‌های PCM16 — همان منطق پل بومی (Pure برای تست) */
  PURE.rmsOfPcm16 = function (samples) {
    var sum = 0, n = 0;
    for (var i = 0; i < samples.length; i++) { var v = samples[i]; sum += v * v; n++; }
    if (!n) return 0;
    return Math.sqrt(sum / n) / 32768;
  };

  /* ============================================================
     §4  تقویم جلالی (Pure) — دقیق، بدون حدس؛ هم‌قالب با موتور محلی
     nowJalaliFull: {date:"1404/09/21", time:"HH:MM:SS"}
     پیاده‌سازی استاندارد (jalaali-js — الگوریتم Khayyam/Birashk 33ساله)
     ============================================================ */
  var J_MONTH_NAMES = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
                       "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
  var J_WEEK_NAMES = ["یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه", "شنبه"];

  function div(a, b) { return ~~(a / b); }
  function mod(a, b) { return a - ~~(a / b) * b; }

  /* jalCal — دقیقاً بر اساس ماژول تقویم خود موتور برنامه (هم‌خوانی تضمینی
     با تاریخ‌هایی که خود اپ نمایش می‌دهد): leapJ += div(jump,33)*8 + div(mod(jump,33),4) */
  function jalCal(jy) {
    var breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210,
                  1638, 2061, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
    var bl = breaks.length, gy = jy + 621, leapJ = -14, jp = breaks[0], jm, jump = 0, leap, leapG, march, n, i;
    if (jy < jp || jy >= breaks[bl - 1]) throw new Error("سال جلالی نامعتبر: " + jy);
    for (i = 1; i < bl; i += 1) {
      jm = breaks[i];
      jump = jm - jp;
      if (jy < jm) break;
      leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
      jp = jm;
    }
    n = jy - jp;
    leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
    if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
    leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    march = 20 + leapJ - leapG;
    /* تعداد سال از آخرین سال کبیسه */
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap: leap, gy: gy, march: march };
  }

  function g2d(gy, gm, gd) {
    var d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
        + div(153 * mod(gm + 9, 12) + 2, 5)
        + gd - 34840408;
    d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
    return d;
  }

  function d2g(jdn) {
    var j = 4 * jdn + 139361631;
    j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    var i = div(mod(j, 1461), 4) * 5 + 308;
    var gd = div(mod(i, 153), 5) + 1;
    var gm = mod(div(i, 153), 12) + 1;
    var gy = div(j, 1461) - 100100 + div(8 - gm, 6);
    return { gy: gy, gm: gm, gd: gd };
  }

  function d2j(jdn) {
    var gy = d2g(jdn).gy;
    var jy = gy - 621;
    var r = jalCal(jy);
    var jdn1f = g2d(gy, 3, r.march);
    var k = jdn - jdn1f, jm, jd;
    if (k >= 0) {
      if (k <= 185) {
        jm = 1 + div(k, 31);
        jd = mod(k, 31) + 1;
        return { jy: jy, jm: jm, jd: jd };
      }
      k -= 186;
    } else {
      jy -= 1;
      k += 179;
      if (r.leap === 1) k += 1;
    }
    jm = 7 + div(k, 30);
    jd = mod(k, 30) + 1;
    return { jy: jy, jm: jm, jd: jd };
  }

  PURE.toJalali = function (date) {
    var d = date instanceof Date ? date : new Date();
    return d2j(g2d(d.getFullYear(), d.getMonth() + 1, d.getDate()));
  };

  function pad2(n) { return n < 10 ? "0" + n : String(n); }

  /* اطلاعات کامل امروز — منبع یگانهٔ تاریخ‌گذاری اسناد صوتی.
     dayOffset اختیاری: ۱ = دیروز، ۲ = پریروز، منفی = آینده (فردا …).
     مدل هرگز تاریخ جلالی را خودش کم/زیاد نمی‌کند (مرز ماه خطا می‌سازد)؛
     جابه‌جایی روز اینجا با Date انجام می‌شود و نتیجه دقیق است. */
  PURE.todayJalaliInfo = function (nowDate, dayOffset) {
    var off = (dayOffset === undefined || dayOffset === null || isNaN(Number(dayOffset))) ? 0 : Math.round(Number(dayOffset));
    var d = nowDate instanceof Date ? new Date(nowDate.getTime()) : new Date();
    if (off !== 0) d.setDate(d.getDate() - off);
    var j = PURE.toJalali(d);
    var greg = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
    var dayLabel = off === 0 ? "امروز"
      : off === 1 ? "دیروز"
      : off === 2 ? "پریروز"
      : off > 0 ? (PURE.toPersianDigits(off) + " روز پیش")
      : (PURE.toPersianDigits(-off) + " روز بعد");
    return {
      date: j.jy + "/" + pad2(j.jm) + "/" + pad2(j.jd),
      dateLatinDigits: j.jy + "/" + pad2(j.jm) + "/" + pad2(j.jd),
      time: pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()),
      jy: j.jy, jm: j.jm, jd: j.jd,
      dayOffset: off,
      monthName: J_MONTH_NAMES[j.jm - 1] || "",
      weekdayName: J_WEEK_NAMES[d.getDay()] || "",
      gregorian: greg,
      summary: dayLabel + " " + (J_WEEK_NAMES[d.getDay()] || "") + " " + j.jd + " " +
               (J_MONTH_NAMES[j.jm - 1] || "") + " " + j.jy + " — ساعت " +
               pad2(d.getHours()) + ":" + pad2(d.getMinutes())
    };
  };

  /* ============================================================
     §5  اعلامیهٔ ابزارها (Tool Declarations) — طرح‌وارگی رسمی Gemini
     ============================================================ */
  PURE.toolDeclarations = [
    {
      name: "search_inventory_and_parties",
      description: "جستجوی کالا/خدمت یا مشتری/تامین‌کننده در دیتابیس واقعی برنامه. قبل از هر ثبت فاکتور، ورود/خروج کالا یا تغییر قیمت، ابتدا با همین ابزار وجود کالا و طرف‌حساب را بررسی کن و id دقیق را بگیر. اگر چند مورد مشابه بود یا پیدا نشد، هیچ چیزی حدسی ثبت نکن و از کاربر توضیح بخواه.",
      parameters: {
        type: "OBJECT",
        properties: {
          query: { type: "STRING", description: "نام یا کد کالا / نام مشتری یا تامین‌کننده (بخشی از نام هم کافی است)" },
          kind: { type: "STRING", description: "نوع جستجو", enum: ["product", "service", "person", "all"] }
        },
        required: ["query"]
      }
    },
    {
      name: "get_stock_and_price_report",
      description: "استعلام موجودی فعلی، قیمت خرید/فروش، حد هشدار کمبود و ارزش کالا. برای یک کالای مشخص یا فهرست کالاهای کم‌موجود.",
      parameters: {
        type: "OBJECT",
        properties: {
          productId: { type: "STRING", description: "شناسهٔ دقیق کالا (در صورت داشتن)" },
          productName: { type: "STRING", description: "نام یا بخشی از نام کالا (وقتی شناسه نیست)" },
          lowOnly: { type: "BOOLEAN", description: "فقط کالاهای کم‌موجود" }
        },
        required: []
      }
    },
    {
      name: "get_financial_report",
      description: "گزارش مالی: سود و زیان، خلاصهٔ عملکرد فروش/خرید/دریافت/پرداخت در بازه، یا مانده اشخاص.",
      parameters: {
        type: "OBJECT",
        properties: {
          report: { type: "STRING", description: "نوع گزارش", enum: ["profit_loss", "summary", "persons_balance"] },
          from: { type: "STRING", description: "از تاریخ شمسی YYYY/MM/DD (اختیاری)" },
          to: { type: "STRING", description: "تا تاریخ شمسی YYYY/MM/DD (اختیاری)" }
        },
        required: ["report"]
      }
    },
    {
      name: "update_product_price",
      description: "تغییر قیمت فروش یا خرید یک کالای مشخص. همیشه قیمت قبلی و جدید را در پاسخ نهایی اعلام کن.",
      parameters: {
        type: "OBJECT",
        properties: {
          productId: { type: "STRING", description: "شناسهٔ دقیق کالا از جستجو" },
          priceType: { type: "STRING", description: "نوع قیمت", enum: ["SELL", "BUY"] },
          newPrice: { type: "NUMBER", description: "قیمت جدید به تومان (عدد خالص)" }
        },
        required: ["productId", "priceType", "newPrice"]
      }
    },
    {
      name: "create_stock_movement",
      description: "ثبت سند انبار: ورود کالا (ENTER)، خروج/تعدیل کالا (EXIT)، برگشت ورود (ENTER_BACK) یا برگشت خروج (EXIT_BACK). دو روش: ۱) با کالای مشخص (productId+count)؛ ۲) بر اساس یک فاکتور ثبت‌شده (invoiceId یا invoiceNumber) — در این حالت ردیف‌ها، طرف‌حساب و توضیح سند از خود فاکتور پر می‌شود و سند بر اساس مدرک ثبت می‌شود.",
      parameters: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", description: "نوع سند انبار", enum: ["ENTER", "EXIT", "ENTER_BACK", "EXIT_BACK"] },
          productId: { type: "STRING", description: "شناسهٔ دقیق کالا (وقتی فاکتور داده نمی‌شود الزامی است)" },
          count: { type: "NUMBER", description: "مقدار (عدد مثبت) — فقط در حالت بدون فاکتور" },
          invoiceId: { type: "STRING", description: "شناسهٔ (id) فاکتور مبنا — ردیف‌های سند از فاکتور پر می‌شود" },
          invoiceNumber: { type: "STRING", description: "شمارهٔ فاکتور مبنا (جایگزین id)" },
          storeId: { type: "STRING", description: "شناسهٔ انبار — اگر خالی باشد انبار پیش‌فرض استفاده می‌شود" },
          desc: { type: "STRING", description: "توضیح سند" }
        },
        required: ["kind"]
      }
    },
    {
      name: "list_open_invoices",
      description: "فهرست فاکتورهای ثبت‌شدهٔ یک نوع (فروش/خرید/برگشتی) برای انتخاب فاکتور مبنای سند انبار — شناسه (id) و شمارهٔ هر فاکتور را برای create_stock_movement برگردان.",
      parameters: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", description: "نوع فاکتور", enum: ["SELL", "BUY", "SELL_BACK", "BUY_BACK"] }
        },
        required: ["kind"]
      }
    },
    {
      name: "create_invoice_draft_or_commit",
      description: "ثبت فاکتور فروش یا خرید: نوع فاکتور، طرف‌حساب، ردیف‌ها (شناسهٔ کالا، تعداد، قیمت واحد، تخفیف) و نوع تسویه. جمع کل دقیق محاسبه و در پیش‌نمایش نشان داده می‌شود. قبل از فراخوانی حتماً همهٔ کالاها و طرف‌حساب را با search_inventory_and_parties بررسی کن. توجه: در فاکتور فروش اگر کاربر نام مشتری را نگفته بود، personId را خالی بگذار — سیستم خودکار طرف‌حساب «مشتری متفرقه» را ثبت می‌کند؛ فقط برای خرید نام تامین‌کننده الزامی است.",
      parameters: {
        type: "OBJECT",
        properties: {
          kind: { type: "STRING", description: "نوع فاکتور", enum: ["SELL", "BUY", "SELL_BACK", "BUY_BACK"] },
          personId: { type: "STRING", description: "شناسهٔ دقیق مشتری/تامین‌کننده — در فاکتور فروش اگر نام مشتری گفته نشده بود خالی بگذار تا «مشتری متفرقه» خودکار ثبت شود" },
          items: {
            type: "ARRAY",
            description: "ردیف‌های فاکتور",
            items: {
              type: "OBJECT",
              properties: {
                productId: { type: "STRING", description: "شناسهٔ دقیق کالا" },
                count: { type: "NUMBER", description: "تعداد" },
                unitPrice: { type: "NUMBER", description: "قیمت واحد — اگر خالی باشد قیمت فعلی کالا استفاده می‌شود" },
                discount: { type: "NUMBER", description: "تخفیف ردیف" },
                tax: { type: "NUMBER", description: "درصد مالیات ردیف" }
              },
              required: ["productId", "count"]
            }
          },
          payType: { type: "STRING", description: "نوع تسویه", enum: ["نقدی", "نسیه", "کارت"] },
          discount: { type: "NUMBER", description: "تخفیف کل فاکتور" },
          desc: { type: "STRING", description: "توضیح فاکتور" }
        },
        required: ["kind", "items"]
      }
    },
    {
      name: "get_today_jalali_info",
      description: "دریافت تاریخ و ساعت دقیق شمسی دستگاه — برای تاریخ‌گذاری هر سند همیشه از این ابزار استفاده کن و هرگز تاریخ را حدس نزن. برای «دیروز» dayOffset=۱ و «پریروز» dayOffset=۲ بفرست.",
      parameters: { type: "OBJECT", properties: { dayOffset: { type: "NUMBER", description: "اختیاری — ۰ یا خالی = امروز، ۱ = دیروز، ۲ = پریروز، ۳ = سه روز پیش؛ عدد منفی = روزهای آینده" } }, required: [] }
    },
    {
      name: "create_product",
      description: "ثبت کالا یا خدمت جدید وقتی در جستجو پیدا نشد. هرگز به کاربر نگو «امکان ثبت کالای جدید نیست» — همین ابزار کار را انجام می‌دهد. نام الزامی است؛ قیمت‌ها به تومان. قبل از فراخوانی نام دقیق و قیمت‌ها را از کاربر تایید کن.",
      parameters: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "نام دقیق کالا یا خدمت" },
          kind: { type: "STRING", description: "کالا یا خدمت", enum: ["product", "service"] },
          sellPrice: { type: "NUMBER", description: "قیمت فروش به تومان" },
          buyPrice: { type: "NUMBER", description: "قیمت خرید به تومان (فقط برای کالا)" },
          unitName: { type: "STRING", description: "نام واحد شمارش مثل عدد، کیلوگرم، بسته — پیش‌فرض عدد" },
          serial: { type: "STRING", description: "کد کالا (اختیاری)" },
          barcode: { type: "STRING", description: "بارکد (اختیاری)" },
          minAmount: { type: "NUMBER", description: "حد هشدار کمبود موجودی (اختیاری)" },
          desc: { type: "STRING", description: "توضیح (اختیاری)" }
        },
        required: ["name"]
      }
    },
    {
      name: "create_person",
      description: "ثبت مشتری یا تامین‌کنندهٔ جدید وقتی در جستجو پیدا نشد — مثلاً «مشتری عادی» برای فروش نقدی یا شخصی که هنوز در برنامه ثبت نشده. نام الزامی است.",
      parameters: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "نام شخص یا شرکت" },
          type: { type: "STRING", description: "نوع شخص", enum: ["حقیقی", "حقوقی"] },
          code: { type: "STRING", description: "کد طرف‌حساب (اختیاری)" },
          mobile: { type: "STRING", description: "شمارهٔ موبایل (اختیاری)" },
          tel: { type: "STRING", description: "شمارهٔ تلفن (اختیاری)" },
          desc: { type: "STRING", description: "توضیح (اختیاری)" }
        },
        required: ["name"]
      }
    }
  ];

  /* ---------- دستورالعمل سیستم (قانون اجباری جستجوی پیش از ثبت) ---------- */
  PURE.buildSystemInstruction = function (prefs) {
    prefs = prefs || {};
    var scope = SCOPE_LABELS[prefs.taskScope] || SCOPE_LABELS.ALL;
    var commit = (prefs.commitMode === "AUTO_COMMIT")
      ? "حالت ثبت مستقیم فعال است: پس از ابزارهای تغییردهنده، عملیات بلافاصله ثبت می‌شود."
      : "حالت پیش‌نمایش فعال است: ابزارهای تغییردهنده (فاکتور، ورود/خروج کالا، تغییر قیمت) فقط پیش‌نویس می‌سازند و ثبت نهایی با دکمهٔ تایید کاربر انجام می‌شود. تو باید به کاربر بگویی پیش‌نویس آماده است و او باید در کارت نمایش‌داده‌شده دکمهٔ «تایید و ثبت نهایی» را بزند.";
    return [
      "تو دستیار صوتی برنامهٔ حسابداری و انبارداری Zenbalance هستی و به دستورهای گفتاری فارسی کاربر عمل می‌کنی.",
      "قواعد حیاتی:",
      "۱) پیش از ثبت فاکتور، ورود/خروج کالا یا تغییر قیمت، ابتدا با search_inventory_and_parties وجود کالا و طرف‌حساب را بررسی کن و فقط از id دقیق برگشتی استفاده کن. اگر کالا/شخص پیدا نشد یا چند مورد مشابه بود، هیچ چیزی حدسی ثبت نکن؛ گزینه‌ها را بگو و از کاربر انتخاب بخواه.",
      "۱-ب) ثبت کالای جدید، خدمت و مشتری/تامین‌کنندهٔ جدید کاملاً پشتیبانی می‌شود: اگر جستجو نتیجه نداد و کاربر خواست چیز جدیدی ثبت شود، با create_product یا create_person انجامش بده و هرگز نگو «امکانش نیست» یا «باید در خود برنامه ثبت کنید». این ثبت‌ها هم پیش‌نویس و تایید کاربر دارند.",
      "۱-ج) جستجو با شناسهٔ (id) هم جواب می‌دهد: اگر در پاسخ قبلی ابزار id داد یا کاربر شناسه را گفت، همان را عیناً با search_inventory_and_parties جستجو کن. اگر خالی برگشت، پیش از اعلام «یافت نشد» حداقل یک بار دیگر با واژهٔ کوتاه‌تر (فقط یک کلمهٔ مهم نام) یا شکل دیگر نام جستجو کن. اگر کالا با id پیدا شد، همان id را در فاکتور/سند استفاده کن.",
      "۱-د) فاکتور فروش بدون نام خریدار: اگر کاربر هنگام فروش نام مشتری را نگفته بود، هیچ‌وقت ثبت را متوقف نکن و نام نپرس؛ personId را خالی بگذار — سیستم خودکار طرف‌حساب «مشتری متفرقه» را ثبت می‌کند و در پاسخ فقط بگو فاکتور به نام مشتری متفرقه ثبت شد. فقط برای فاکتور خرید، نام تامین‌کننده لازم است.",
      "۲) برای تاریخ‌گذاری هر سند فقط از get_today_jalali_info استفاده کن و هرگز تاریخ را حدس نزن. اگر کاربر گفت «دیروز» dayOffset=۱، «پریروز» dayOffset=۲ و «N روز پیش» dayOffset=N بفرست؛ تاریخ را هرگز خودت کم و زیاد نکن.",
      "۳) اعداد را دقیق نگه دار؛ اگر کاربر عدد را با واژه گفت («دویست هزار»)، ابزارها آن را نرمال می‌کنند — مقدار نهایی را در پاسخت عیناً اعلام کن.",
      "۴) پاسخ نهایی را فارسی، کوتاه و شفاف بده؛ برای عملیات ثبت‌شده، نوع سند، طرف‌حساب، ردیف‌ها و جمع کل را ذکر کن.",
      "۵) محدودهٔ مجاز دستورهای فعلی: " + scope + ". اگر کاربر چیزی خارج از این محدوده خواست، مودبانه توضیح بده که در تنظیمات فرمان صوتی محدوده را می‌تواند تغییر دهد.",
      "۶) " + commit,
      "۷) اگر ابزاری خطا برگرداند (مثلاً تغییر قیمت فقط توسط ادمین اصلی مجاز است)، عین دلیل فنی را به کاربر بگو و راه‌حل پیشنهاد بده.",
      "۸) حافظهٔ گفتگو: تا ۶ مکالمهٔ قبلی همراه درخواست به تو بازگردانده می‌شود؛ اگر کاربر در پاسخ به پرسش قبلی‌ات اطلاعات تکمیلی داد (مثلاً نام کالا برای قیمت‌های اعلام‌شده)، همان درخواست قبلی را با اطلاعات تازه ادامه بده و هرگز نگو اطلاعاتی که خودت درخواست کرده بودی «موجود نیست» — مکالمه را از صفر شروع نکن."
    ].join("\n");
  };

  /* ============================================================
     §7-الف  بازتاب عیناً بخش‌های مدل (الزام Gemini 3 — جلوگیری از 400)
     ترتیب، thought:true، thoughtSignature/thought_signature و functionCall
     بدون هیچ تغییر یا ساخت id بازتاب داده می‌شوند.
     ============================================================ */
  PURE.mirrorModelParts = function (parts) {
    var out = [];
    if (!isArr(parts)) return out;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p == null || typeof p !== "object") continue;
      out.push(clone(p)); /* کپی عمیق با حفظ ترتیب کلیدها و همهٔ فیلدها */
    }
    return out;
  };

  /* ساخت بخش functionResponse متناظر با functionCall — id فقط اگر خود مدل فرستاده باشد */
  PURE.buildFunctionResponsePart = function (call, resultObj) {
    call = call || {};
    var fr = {
      functionResponse: {
        name: String(call.name || ""),
        response: { result: resultObj == null ? {} : resultObj }
      }
    };
    if (call.id != null && String(call.id) !== "") fr.functionResponse.id = String(call.id);
    return fr;
  };

  /* جداکردن functionCallها از پاسخ (هم‌منبع با Z.generateContent.functionCalls) */
  PURE.extractFunctionCalls = function (parts) {
    var out = [];
    if (!isArr(parts)) return out;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p && p.functionCall) out.push(p.functionCall);
    }
    return out;
  };

  /* جمع کل فاکتور — دقیقاً همان فرمول موتور محلی برنامه */
  PURE.computeInvoiceTotals = function (items, discount) {
    var sub = 0, tax = 0, i;
    var arr = isArr(items) ? items : [];
    for (i = 0; i < arr.length; i++) {
      var it = arr[i] || {};
      var count = Number(it.count) || 0;
      var price = Number(it.unitPrice) || 0;
      var disc = Number(it.discount) || 0;
      var tx = Number(it.tax) || 0;
      sub += count * price - disc;
      tax += (count * price - disc) * tx / 100;
    }
    return { sub: round0(sub), taxAmount: round0(tax), total: round0(sub + tax - (Number(discount) || 0)) };
  };

  V.MAX_TOOL_HOPS = MAX_TOOL_HOPS;
  V.MAX_RECORD_SECONDS = MAX_RECORD_SECONDS;
  V.PURE = PURE; /* دسترسی عمومی به ابزارهای خالص (تبدیل WAV و…) برای ماژول‌های دیگر مثل داک شناور */
  V.MIN_VALID_SECONDS = MIN_VALID_SECONDS;

  /* ============================================================
     §5-الف  لایهٔ دسترسی به دادهٔ واقعی برنامه (بدون Mock)
     همان مسیر fetch که رابط کاربری خود برنامه استفاده می‌کند —
     موتور محلی sql.js در APK و نسخهٔ وب هر دو از /api پشتیبانی می‌کنند
     و احراز هویت/سطح دسترسی از نشست فعلی کاربر اعمال می‌شود.
     ============================================================ */
  function apiFetch(method, url, body) {
    var f = (typeof global.fetch === "function") ? global.fetch : null;
    if (!f) return Promise.resolve({ ok: false, status: 0, json: { error: "دسترسی شبکه در دسترس نیست" } });
    var init = { method: String(method || "GET"), headers: {} };
    if (body != null) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return Promise.resolve().then(function () { return f.call(global, url, init); }).then(function (res) {
      return (res && typeof res.json === "function" ? res.json() : Promise.resolve({})).catch(function () { return {}; }).then(function (j) {
        return { ok: !!(res && res.ok), status: res ? res.status : 0, json: j || {} };
      });
    }, function (e) {
      return { ok: false, status: 0, json: { error: (e && e.message) ? e.message : String(e) } };
    });
  }

  function errMsg(r, fallback) {
    return (r && r.json && r.json.error) ? String(r.json.error) : (r && r.message) ? r.message : (fallback || "خطا در ارتباط با موتور داده");
  }

  function capList(list, noteKey) {
    var arr = isArr(list) ? list : [];
    if (arr.length <= 30) return arr;
    return arr.slice(0, 30);
  }

  /* کاوش محصول از گزارش موجودی (دارای موجودی فعلی + قیمت‌ها) با fallback به crud */
  function fetchProducts(query) {
    var q = String(query || "").trim();
    var url = "/api/reports/inventory" + (q ? ("?q=" + encodeURIComponent(q)) : "");
    return apiFetch("GET", url).then(function (r) {
      if (r.ok && r.json && isArr(r.json.rows)) {
        return { rows: r.json.rows.map(function (row) {
          return {
            id: row.id, name: row.name, code: row.code || "", barcode: row.barcode || "",
            unit: row.unit || "", sellPrice: Number(row.sellPrice) || 0, buyPrice: Number(row.buyPrice) || 0,
            amount: (row.amount == null ? null : Number(row.amount)), min: Number(row.min) || 0, low: !!row.low
          };
        }), source: "report" };
      }
      /* fallback — crud ساده (بدون موجودی) */
      return apiFetch("GET", "/api/crud/product" + (q ? ("?q=" + encodeURIComponent(q)) : "")).then(function (c) {
        if (!c.ok) return { rows: [], error: errMsg(c) };
        var rows = isArr(c.json.rows) ? c.json.rows : [];
        return { rows: rows.map(function (row) {
          return {
            id: row.id, name: row.name, code: row.serial || row.barcode || "", barcode: row.barcode || "",
            unit: "", sellPrice: Number(row.sellPrice) || 0, buyPrice: Number(row.buyPrice) || 0,
            amount: null, min: Number(row.minAmount) || 0, low: false
          };
        }), source: "crud" };
      });
    });
  }

  function fetchProductById(id) {
    return apiFetch("GET", '/api/crud/product?filter=' + encodeURIComponent(JSON.stringify({ id: id }))).then(function (r) {
      if (!r.ok) return { ok: false, message: errMsg(r) };
      var row = (isArr(r.json.rows) && r.json.rows[0]) || null;
      if (!row) return { ok: false, notFound: true, message: "کالای موردنظر در دیتابیس یافت نشد" };
      return { ok: true, row: row };
    });
  }

  function fetchPersonById(id) {
    return apiFetch("GET", '/api/crud/person?filter=' + encodeURIComponent(JSON.stringify({ id: id }))).then(function (r) {
      if (!r.ok) return { ok: false, message: errMsg(r) };
      var row = (isArr(r.json.rows) && r.json.rows[0]) || null;
      if (!row) return { ok: false, notFound: true, message: "طرف‌حساب موردنظر در دیتابیس یافت نشد" };
      return { ok: true, row: row };
    });
  }

  /* ---------- مشتری متفرقه — فاکتور فروش بدون ذکر نام خریدار ----------
     بار اول: طرف‌حساب «مشتری متفرقه» در دیتابیس ساخته می‌شود؛ دفعات بعد:
     همان سابقه بازیابی و فاکتور به نام او ثبت می‌شود. تطبیق نام نرم است
     (بی‌توجهی به نیم‌فاصله/فاصله و ی/ك عربی) تا رکورد تکراری نسازد. */
  var WALKIN_CUSTOMER_NAME = "مشتری متفرقه";
  var walkinInflight = null; /* درخواست در جریان — دو اجرای هم‌زمان دو رکورد نسازد؛
    نتیجه کش نمی‌شود تا اگر کاربر رکورد را حذف کرد، شناسهٔ کهنه استفاده نشود */
  function resolveWalkinCustomer() {
    if (walkinInflight) return walkinInflight;
    walkinInflight = apiFetch("GET", "/api/crud/person").then(function (r) {
      var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
      var want = PURE.normSearch(WALKIN_CUSTOMER_NAME).replace(/\s+/g, "");
      for (var i = 0; i < rows.length; i++) {
        var nm = PURE.normSearch(rows[i].name == null ? "" : rows[i].name).replace(/\s+/g, "");
        if (nm && nm === want) { return { ok: true, row: rows[i], created: false }; }
      }
      return apiFetch("POST", "/api/crud/person", {
        name: WALKIN_CUSTOMER_NAME, type: "حقیقی",
        desc: "ثبت خودکار — فروش بدون ذکر نام خریدار"
      }).then(function (r2) {
        if (!r2.ok) return { ok: false, message: errMsg(r2) || "ساخت طرف‌حساب «" + WALKIN_CUSTOMER_NAME + "» ناموفق بود" };
        return { ok: true, row: (r2.json && r2.json.row) || { id: "", name: WALKIN_CUSTOMER_NAME }, created: true };
      });
    }).then(function (res) { walkinInflight = null; return res; }, function (e) {
      walkinInflight = null;
      return { ok: false, message: (e && e.message) ? String(e.message) : "بازیابی «مشتری متفرقه» ناموفق بود" };
    });
    return walkinInflight;
  }

  function fetchDefaultStore() {
    return apiFetch("GET", '/api/crud/store?filter=' + encodeURIComponent(JSON.stringify({ isDefault: true }))).then(function (r) {
      var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
      if (rows.length) return { ok: true, id: rows[0].id, name: rows[0].name };
      return apiFetch("GET", "/api/crud/store").then(function (r2) {
        var rows2 = (r2.ok && isArr(r2.json.rows)) ? r2.json.rows : [];
        if (rows2.length) return { ok: true, id: rows2[0].id, name: rows2[0].name };
        return { ok: false, message: "هیچ انباری در برنامه تعریف نشده است" };
      });
    });
  }

  /* نقشهٔ موجودی فعلی همهٔ کالاها از گزارش موجودی — برای گیت «فروش بدون موجودی»
     اگر گزارش در دسترس نبود null برمی‌گردد (مانع ثبت نمی‌شود) */
  function fetchInventoryAmounts() {
    return apiFetch("GET", "/api/reports/inventory").then(function (r) {
      if (!r.ok || !(r.json && isArr(r.json.rows))) return null;
      var map = {};
      r.json.rows.forEach(function (row) {
        map[String(row.id)] = (row.amount == null ? null : Number(row.amount));
      });
      return map;
    }).catch(function () { return null; });
  }

  /* گیت موجودی — فقط برای فاکتورهای خروجی (فروش/برگشت از فروش) وقتی مجاز نیست */
  function stockGateFor(d) {
    var p = V.getPrefs();
    if (p.sellWithoutStock) return Promise.resolve(null);
    var k = String(d.kind || "");
    if (k !== "SELL" && k !== "SELL_BACK") return Promise.resolve(null);
    return fetchInventoryAmounts().then(function (map) {
      if (!map) return null; /* گزارش در دسترس نبود — مانع نشو */
      var problems = [];
      var items = isArr(d.items) ? d.items : [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i] || {};
        var have = map[String(it.productId)];
        if (have == null) continue; /* موجودی نامعلوم */
        var want = PURE.normalizeNumericArg(it.count) || 0;
        if (want > have) problems.push({ title: String(it.title || it.productId), want: want, have: have });
      }
      return problems.length ? problems : null;
    });
  }

  /* فهرست فاکتورهای ثبت‌شدهٔ یک نوع — برای انتخاب فاکتور مبنا در سند انبار */
  function fetchInvoicesByKind(kind) {
    return apiFetch("GET", "/api/invoices?kind=" + encodeURIComponent(kind)).then(function (r) {
      if (!r.ok) return { ok: false, message: errMsg(r, "فهرست فاکتورها در دسترس نیست") };
      return { ok: true, rows: isArr(r.json.rows) ? r.json.rows : [] };
    });
  }

  /* سند انبار خودکار متناظر با فاکتور تازه‌ثبت‌شده (وقتی autoStoreDocs فعال است) */
  var AUTO_DOC_KIND = { SELL: "EXIT", BUY: "ENTER", SELL_BACK: "ENTER_BACK", BUY_BACK: "EXIT_BACK" };
  var DOC_KIND_LABELS = { ENTER: "ورود کالا", EXIT: "خروج کالا", ENTER_BACK: "برگشت ورود", EXIT_BACK: "برگشت خروج" };
  function autoStoreDocForInvoice(d, inv, rows, res) {
    var dk = AUTO_DOC_KIND[String(d.kind)];
    if (!dk) return Promise.resolve(res);
    return fetchDefaultStore().then(function (st) {
      if (!st.ok) {
        res.autoDoc = { ok: false, message: st.message };
        res.summary += " — سند انبار خودکار ساخته نشد: " + st.message;
        return res;
      }
      return apiFetch("POST", "/api/store-docs", {
        kind: dk,
        personId: d.personId || null,
        date: String(d.date || ""),
        storeId: st.id,
        desc: "سند خودکار بر اساس فاکتور شماره " + (inv && inv.number != null ? inv.number : "—") + (inv && inv.id ? (" (#" + inv.id + ")") : ""),
        items: rows.map(function (v) { return { productId: v.productId, count: v.count, text: String(v.title || "") }; })
      }).then(function (r2) {
        if (!r2.ok) {
          res.autoDoc = { ok: false, message: errMsg(r2) };
          res.summary += " — سند انبار خودکار ناموفق: " + errMsg(r2);
          return res;
        }
        var doc = (r2.json && (r2.json.doc || r2.json.row)) || {};
        res.autoDoc = { ok: true, kind: dk, kindLabel: DOC_KIND_LABELS[dk], number: doc.number != null ? doc.number : null, id: doc.id || null };
        res.summary += " — سند انبار متناظر (" + DOC_KIND_LABELS[dk] + " بر اساس فاکتور شماره " + (inv && inv.number != null ? inv.number : "—") + ") خودکار ثبت شد";
        return res;
      });
    });
  }

  function fmtPrice(n) {
    var v = Number(n) || 0;
    return v.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
  }

  /* ============================================================
     §5-ب  اجراکننده‌های سطح ماژول — منطق ثبت از کلوژر ابزارها جدا شده تا
     پیش‌نویس‌های بازیابی‌شده از جلسهٔ قبل (ماندگاری Pending) هم اجرا شوند.
     ============================================================ */
  var INV_KIND_LABELS = { SELL: "فروش", BUY: "خرید", SELL_BACK: "برگشت از فروش", BUY_BACK: "برگشت از خرید" };
  var DOC_KIND_LABELS2 = { ENTER: "ورود کالا", EXIT: "خروج کالا", ENTER_BACK: "برگشت ورود", EXIT_BACK: "برگشت خروج" };

  function invoiceRunCommit(d) {
    if (!isArr(d.items) || !d.items.length) return Promise.resolve({ ok: false, message: "حداقل یک ردیف کالا لازم است" });
    var rows = [];
    for (var i = 0; i < d.items.length; i++) {
      var it = d.items[i] || {};
      var pid = String(it.productId || "");
      var cnt = PURE.normalizeNumericArg(it.count);
      var pr = PURE.normalizeNumericArg(it.unitPrice);
      if (!pid) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": شناسهٔ کالا نامعتبر است" });
      if (cnt == null || cnt <= 0) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": تعداد نامعتبر است" });
      if (pr == null || pr <= 0) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": قیمت واحد نامعتبر است" });
      var tax = PURE.normalizeNumericArg(it.tax);
      tax = (tax == null || tax < 0 || tax > 100) ? 0 : tax;
      rows.push({ productId: pid, title: String(it.title || "کالا"), count: cnt, unitPrice: pr, discount: PURE.normalizeNumericArg(it.discount) || 0, tax: tax });
    }
    var disc = PURE.normalizeNumericArg(d.discount) || 0;
    var pay = ["نقدی", "نسیه", "کارت"].indexOf(String(d.payType || "")) >= 0 ? d.payType : "نقدی";
    return stockGateFor(d).then(function (problems) {
      if (problems) {
        var lines = problems.map(function (x) { return "«" + x.title + "» درخواست " + x.want + " / موجودی " + x.have; }).join(" — ");
        return { ok: false, stockBlocked: true, message: "اجازهٔ فروش بیش از موجودی نیست (" + lines + "). مقدار را کاهش دهید یا در تنظیمات، اجازهٔ فروش بدون موجودی را فعال کنید." };
      }
      return apiFetch("POST", "/api/invoices", {
        kind: d.kind, personId: d.personId, date: String(d.date || PURE.todayJalaliInfo().date), discount: disc,
        payType: pay, desc: String(d.desc || ""),
        items: rows.map(function (v) {
          return { productId: v.productId, title: v.title, count: v.count, unitPrice: v.unitPrice, discount: v.discount, tax: v.tax, text: "" };
        })
      }).then(function (r) {
        if (!r.ok) return { ok: false, message: errMsg(r) };
        var inv = (r.json && r.json.invoice) || {};
        var totals = PURE.computeInvoiceTotals(rows, disc);
        var assumedN = 0;
        for (var ai = 0; ai < d.items.length; ai++) { if (d.items[ai] && d.items[ai].priceAssumed) assumedN++; }
        var res = {
          ok: true, committed: true, action: "invoice", kind: d.kind, kindLabel: d.kindLabel || INV_KIND_LABELS[d.kind],
          person: d.personName || "", itemsCount: rows.length, total: totals.total,
          invoiceNumber: inv.number || null, invoiceId: inv.id || null, date: d.date, payType: pay,
          summary: "فاکتور " + (d.kindLabel || INV_KIND_LABELS[d.kind]) + " شماره " + (inv.number || "—") + (d.walkin ? " بدون نام خریدار (مشتری متفرقه)" : " برای «" + (d.personName || d.personId) + "»") + " با جمع کل " + fmtPrice(totals.total) + " تومان ثبت شد" + (assumedN ? " — هشدار: قیمت " + assumedN + " ردیف از قیمت ثبت‌شدهٔ کالا فرض شده بود" : "")
        };
        if (!V.getPrefs().autoStoreDocs) return res;
        return autoStoreDocForInvoice(d, inv, rows, res);
      });
    });
  }

  function storeRunCommit(d) {
    if (!isArr(d.items) || !d.items.length) return Promise.resolve({ ok: false, message: "حداقل یک ردیف کالا لازم است" });
    for (var i = 0; i < d.items.length; i++) {
      var it = d.items[i] || {};
      if (!String(it.productId || "")) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": شناسهٔ کالا نامعتبر است" });
      var cnt = PURE.normalizeNumericArg(it.count);
      if (cnt == null || cnt <= 0) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": تعداد نامعتبر است" });
    }
    var first = d.items[0];
    var totalQty = 0;
    d.items.forEach(function (x) { totalQty += (PURE.normalizeNumericArg(x.count) || 0); });
    return apiFetch("POST", "/api/store-docs", {
      kind: d.kind,
      personId: d.personId || null,
      date: String(d.date || PURE.todayJalaliInfo().date),
      storeId: d.storeId,
      desc: String(d.desc || "") + (d.invoiceNumber ? (" — بر اساس فاکتور شماره " + d.invoiceNumber + (d.invoiceId ? (" (#" + d.invoiceId + ")") : "")) : ""),
      items: d.items.map(function (v) { return { productId: String(v.productId), count: PURE.normalizeNumericArg(v.count), text: String(v.title || "") }; })
    }).then(function (r) {
      if (!r.ok) return { ok: false, message: errMsg(r) };
      var doc = (r.json && (r.json.doc || r.json.row)) || {};
      var productLabel = String(first.title || first.productId);
      if (d.items.length > 1) productLabel += " +" + (d.items.length - 1) + " ردیف دیگر";
      return {
        ok: true, committed: true, action: "store", kind: d.kind, kindLabel: d.kindLabel || DOC_KIND_LABELS2[d.kind],
        product: productLabel, count: d.items.length > 1 ? totalQty : (PURE.normalizeNumericArg(first.count) || 0),
        itemsCount: d.items.length,
        date: d.date, store: d.storeName || d.storeId, docNumber: doc.number || null,
        invoiceRef: d.invoiceNumber ? ("فاکتور شماره " + d.invoiceNumber) : "",
        summary: "سند " + (d.kindLabel || DOC_KIND_LABELS2[d.kind]) + (d.invoiceNumber ? (" بر اساس فاکتور شماره " + d.invoiceNumber) : "") + " با " + d.items.length + " ردیف در تاریخ " + d.date + " ثبت شد"
      };
    });
  }

  function priceRunCommit(d) {
    var np = PURE.normalizeNumericArg(d.newPrice);
    if (np == null || np <= 0) return Promise.resolve({ ok: false, message: "قیمت جدید نامعتبر است" });
    var fld = d.priceType === "BUY" ? "buyPrice" : "sellPrice";
    function commit(oldPrice) {
      var body = { id: d.productId };
      body[fld] = np;
      return apiFetch("PUT", "/api/crud/product", body).then(function (r) {
        if (!r.ok) return { ok: false, message: errMsg(r) };
        return { ok: true, committed: true, action: "price", product: d.productName, priceType: d.priceType === "BUY" ? "خرید" : "فروش", oldPrice: oldPrice, newPrice: np, summary: "قیمت " + (d.priceType === "BUY" ? "خرید" : "فروش") + " «" + d.productName + "» به " + fmtPrice(np) + " تومان تغییر کرد" };
      });
    }
    if (d.oldPrice != null) return commit(d.oldPrice);
    /* پیش‌نویس بازیابی‌شده — قیمت قبلی از دیتابیس گرفته می‌شود */
    return fetchProductById(String(d.productId || "")).then(function (p) {
      return commit(p.ok && p.row ? (Number(p.row[fld]) || 0) : null);
    });
  }

  /* ماندگاری پیش‌نویس‌ها — رفرش/kill شدن WebView نباید پیش‌نویس مالی را پاک کند */
  var PENDING_LS_KEY = "zen_pending_drafts_v1";
  var PENDING_TTL_MS = 24 * 60 * 60 * 1000;
  var PENDING_MAX = 10;
  var PERSISTABLE_KINDS = { invoice: 1, store: 1, price: 1 };

  function runRestoredCommit(d) {
    if (d.kind === "invoice") return invoiceRunCommit(d.data);
    if (d.kind === "store") return storeRunCommit(d.data);
    if (d.kind === "price") return priceRunCommit(d.data);
    return Promise.resolve({ ok: false, message: "اجرای این پیش‌نویس بازیابی‌شده پشتیبانی نمی‌شود — آن را لغو و دوباره بسازید" });
  }

  function restoreRefresh(dft) {
    var d = dft.data || {};
    if (dft.kind === "invoice") {
      var rows = (isArr(d.items) ? d.items : []).map(function (it) {
        var cnt = PURE.normalizeNumericArg(it.count) || 0;
        var pr = PURE.normalizeNumericArg(it.unitPrice) || 0;
        var dd = PURE.normalizeNumericArg(it.discount) || 0;
        return { productId: String(it.productId || ""), title: String(it.title || "کالا"), count: cnt, unitPrice: pr, discount: dd, tax: Number(it.tax) || 0, rowTotal: round0(cnt * pr - dd) };
      });
      var disc = PURE.normalizeNumericArg(d.discount) || 0;
      var totals = PURE.computeInvoiceTotals(rows, disc);
      dft.totals = totals;
      dft.title = "فاکتور " + (d.kindLabel || "") + " — " + (d.personName || d.personId || "");
      dft.lines = rows.map(function (v, idx) {
        return { label: "ردیف " + (idx + 1), value: v.title + " — " + v.count + " × " + fmtPrice(v.unitPrice) + (v.discount ? " (تخفیف " + fmtPrice(v.discount) + ")" : "") + " = " + fmtPrice(v.rowTotal) };
      }).concat([
        { label: "طرف‌حساب", value: (d.personName || d.personId || "—") + (d.walkin ? " (بدون نام خریدار — ثبت خودکار)" : "") },
        { label: "تاریخ", value: String(d.date || "") },
        { label: "تسویه", value: String(d.payType || "") },
        { label: "جمع کل نهایی", value: fmtPrice(totals.total) + " تومان" }
      ]);
    } else if (dft.kind === "store") {
      var its = isArr(d.items) ? d.items : [];
      dft.lines = its.map(function (it, idx) {
        return { label: "ردیف " + (idx + 1), value: String(it.title || it.productId) + " — مقدار " + (PURE.normalizeNumericArg(it.count) || 0) };
      }).concat([
        { label: "فاکتور مبنا", value: d.invoiceNumber ? ("شماره " + d.invoiceNumber) : "—" },
        { label: "تاریخ", value: String(d.date || "") }
      ]);
    } else if (dft.kind === "price") {
      var np = PURE.normalizeNumericArg(d.newPrice);
      dft.lines = [
        { label: "کالا", value: String(d.productName || d.productId || "") },
        { label: "قیمت جدید", value: fmtPrice(np == null ? 0 : np) + " تومان" }
      ];
    }
  }

  function persistPending() {
    var out = [];
    for (var k in Pending.map) {
      if (!Object.prototype.hasOwnProperty.call(Pending.map, k)) continue;
      var d = Pending.map[k];
      if (!d || !PERSISTABLE_KINDS[d.kind] || !d.data) continue;
      out.push({ id: d.id, seq: Pending.seq, kind: d.kind, title: d.title, summary: d.summary, lines: clone(d.lines || []), totals: d.totals || null, createdAt: d.createdAt, savedAt: Date.now(), data: clone(d.data) });
    }
    lsSet(PENDING_LS_KEY, JSON.stringify(out.slice(-PENDING_MAX)));
  }

  function restorePending() {
    var raw = lsGet(PENDING_LS_KEY);
    if (!raw) return;
    var arr;
    try { arr = JSON.parse(raw); } catch (e) { return; }
    if (!isArr(arr)) return;
    var revived = [];
    arr.forEach(function (p) {
      if (!p || !p.id || !PERSISTABLE_KINDS[p.kind] || !p.data) return;
      if (Pending.map[p.id]) return;
      if (Date.now() - (Number(p.savedAt) || 0) > PENDING_TTL_MS) return;
      Pending.seq = Math.max(Pending.seq, Number(p.seq) || 0);
      var d = { id: p.id, kind: p.kind, title: p.title, summary: p.summary, lines: [], totals: p.totals || null, createdAt: p.createdAt, data: p.data, restored: true };
      d.refresh = function (x) { restoreRefresh(x || d); };
      d.execute = function () { return runRestoredCommit(d); };
      try { d.refresh(d); } catch (e) {}
      Pending.map[p.id] = d;
      revived.push(d);
    });
    if (revived.length) {
      /* کارت‌ها پس از اتصال رابط‌های کاربری (داک/پنجرهٔ صوتی) رندر می‌شوند */
      setTimeout(function () {
        revived.forEach(function (d) { fire({ type: "pending", draft: publicDraft(d) }); });
      }, 1500);
    }
  }

  /* ============================================================
     §6  PendingActionStore — پیش‌نویس‌های در انتظار تایید کاربر
     ثبت نهایی فقط با لمس دکمهٔ تایید در کارت رابط کاربری انجام می‌شود.
     ============================================================ */
  var Pending = {
    seq: 0,
    map: {},
    create: function (draft) {
      Pending.seq += 1;
      var id = "pd" + Pending.seq + "-" + Date.now();
      draft.id = id;
      draft.createdAt = now();
      Pending.map[id] = draft;
      persistPending();
      return draft;
    },
    get: function (id) { return Pending.map[id] || null; },
    /* ویرایش دستی پیش‌نویس — دادهٔ جدید اعمال، نمایش بازسازی و رویداد صادر می‌شود */
    update: function (id, patch) {
      var d = Pending.map[id];
      if (!d) return { ok: false, message: "پیش‌نویس یافت نشد" };
      if (patch && patch.data) {
        if (!d.data) d.data = {};
        var merged = Object.assign({}, d.data, patch.data);
        if (isArr(patch.data.items)) merged.items = clone(patch.data.items);
        if (isArr(patch.data.fields)) merged.fields = clone(patch.data.fields);
        d.data = merged;
      }
      if (typeof d.refresh === "function") { try { d.refresh(d); } catch (e) {} }
      persistPending();
      fire({ type: "pending", draft: publicDraft(d) });
      return { ok: true, draft: publicDraft(d) };
    },
    confirm: function (id) {
      var d = Pending.map[id];
      if (!d) return Promise.resolve({ ok: false, message: "این پیش‌نویس قبلاً ثبت یا لغو شده است" });
      if (d._busy) return Promise.resolve({ ok: false, message: "ثبت این پیش‌نویس در حال انجام است" });
      var fn = d.execute || null;
      if (typeof fn !== "function") return Promise.resolve({ ok: false, message: "عملیات اجرایی این پیش‌نویس نامعتبر است" });
      d._busy = true;
      /* حذف فقط پس از موفقیت — یک خطای شبکه نباید پیش‌نویس مالی را نابود کند */
      return Promise.resolve().then(fn).then(function (res) {
        d._busy = false;
        if (res && res.ok === false) {
          return Object.assign({ retained: true }, res); /* پیش‌نویس حفظ می‌شود؛ کاربر می‌تواند دوباره تایید کند */
        }
        delete Pending.map[id];
        persistPending();
        fire({ type: "committed", draft: publicDraft(d), result: res });
        return res;
      }, function (err) {
        d._busy = false;
        var msg = (err && (err.message || err.error)) ? String(err.message || err.error) : "خطای نامشخص در ثبت نهایی";
        return { ok: false, retained: true, message: "ثبت نهایی ناموفق — پیش‌نویس حفظ شد: " + msg };
      });
    },
    cancel: function (id) {
      var d = Pending.map[id];
      if (!d) return Promise.resolve({ ok: false, message: "پیش‌نویس یافت نشد" });
      delete Pending.map[id];
      persistPending();
      fire({ type: "cancelled", draft: publicDraft(d) });
      return Promise.resolve({ ok: true, cancelled: true });
    },
    activeCount: function () { var n = 0; for (var k in Pending.map) if (Object.prototype.hasOwnProperty.call(Pending.map, k)) n++; return n; }
  };
  V.Pending = {
    confirm: Pending.confirm,
    cancel: Pending.cancel,
    get: function (id) { var d = Pending.get(id); return d ? publicDraft(d) : null; },
    update: Pending.update,
    activeCount: Pending.activeCount
  };

  restorePending();

  function publicDraft(d) {
    return { id: d.id, kind: d.kind, title: d.title, summary: d.summary, lines: clone(d.lines || []), totals: clone(d.totals || null), createdAt: d.createdAt, data: clone(d.data || null) };
  }

  /* رویدادهای داخلی برای رابط کاربری */
  var listeners = [];
  V.subscribe = function (fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; };
  function fire(ev) {
    ev = ev || {};
    for (var i = 0; i < listeners.length; i++) { try { listeners[i](ev); } catch (e) {} }
    try {
      if (typeof global.dispatchEvent === "function" && typeof global.CustomEvent === "function")
        global.dispatchEvent(new global.CustomEvent("zen-voice-event", { detail: ev }));
    } catch (e) {}
  }

  /* ============================================================
     §5-ب  مجری ابزارها (Tool Executors) — دادهٔ واقعی، بدون Mock
     ============================================================ */
  function fmtP(row) { return row ? (row.name || "") + (row.code ? " (کد: " + row.code + ")" : "") : ""; }

  var EXEC = {

    /* ---------- جستجوی کالا/خدمت/طرف‌حساب ----------
       سه لایه: ۱) شناسهٔ مستقیم (id)  ۲) جستجوی سروری با q
       ۳) جستجوی نرم سمت کاربر — بی‌توجهی به حروف بزرگ/کوچک، ی/ك عربی،
       نیم‌فاصله و فاصله‌ها (گزارش انبار خود برنامه String.includes حساس
       به حروف دارد و id را هم چک نمی‌کند — اینجا جبران می‌شود) */
    search_inventory_and_parties: function (args) {
      args = args || {};
      var q = String(args.query == null ? "" : args.query).trim();
      if (!q) return Promise.resolve({ ok: false, message: "عبارت جستجو خالی بود" });
      var kind = String(args.kind || "all").toLowerCase();
      if (["product", "service", "person", "all"].indexOf(kind) < 0) kind = "all";
      var qAlt = PURE.toLatinDigits(q);
      var qN = PURE.normSearch(q);
      var isId = /^[a-z0-9]{16,}$/i.test(q.replace(/[\s\-_.]/g, ""));
      var out = { ok: true, query: q, products: [], services: [], persons: [], note: "" };

      function softMatch(row, fields) {
        var nq = qN.replace(/ /g, "");
        if (!nq) return false;
        for (var i = 0; i < fields.length; i++) {
          var v = PURE.normSearch(row[fields[i]] == null ? "" : row[fields[i]]).replace(/ /g, "");
          if (v && v.indexOf(nq) >= 0) return true;
        }
        return false;
      }

      function productsOnce(query2) {
        if (kind !== "product" && kind !== "all") return Promise.resolve();
        return fetchProducts(query2).then(function (r) {
          if ((r.rows || []).length) {
            out.products = r.rows.slice(0, SEARCH_LIMIT);
            if (query2 !== q) out.note = "با واریانت «" + query2 + "» یافت شد";
          }
          if (r.error && !out.note) out.note = r.error;
          return null;
        });
      }

      function productsSoft() {
        if ((kind !== "product" && kind !== "all") || out.products.length) return Promise.resolve();
        return fetchProducts("").then(function (r) {
          var hits = (r.rows || []).filter(function (row) {
            return softMatch(row, ["name", "serial", "code", "barcode"]);
          }).slice(0, SEARCH_LIMIT);
          if (hits.length) {
            out.products = hits;
            out.note = "با جستجوی نرم (بی‌توجهی به حروف بزرگ/کوچک و فاصله) یافت شد";
          }
          return null;
        });
      }

      function servicesOnce() {
        if (kind !== "service" && kind !== "all") return Promise.resolve();
        return apiFetch("GET", "/api/crud/service?q=" + encodeURIComponent(q)).then(function (r) {
          var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
          out.services = rows.slice(0, SEARCH_LIMIT).map(function (row) {
            return { id: row.id, name: row.name, price: Number(row.price) || 0 };
          });
          return null;
        });
      }

      function personsOnce(query2) {
        if (kind !== "person" && kind !== "all") return Promise.resolve();
        return apiFetch("GET", "/api/crud/person?q=" + encodeURIComponent(query2)).then(function (r) {
          var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
          if (rows.length) {
            out.persons = rows.slice(0, SEARCH_LIMIT).map(function (row) {
              return { id: row.id, name: row.name, code: row.code || "", type: row.type || "", mobile: row.mobile || row.tel || "" };
            });
            if (query2 !== q) out.note = "با واریانت «" + query2 + "» یافت شد";
          }
          return null;
        });
      }

      function personsSoft() {
        if ((kind !== "person" && kind !== "all") || out.persons.length) return Promise.resolve();
        return apiFetch("GET", "/api/crud/person").then(function (r) {
          var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
          var hits = rows.filter(function (row) {
            return softMatch(row, ["name", "code", "mobile", "tel"]);
          }).slice(0, SEARCH_LIMIT);
          if (hits.length) {
            out.persons = hits.map(function (row) {
              return { id: row.id, name: row.name, code: row.code || "", type: row.type || "", mobile: row.mobile || row.tel || "" };
            });
            out.note = out.note || "با جستجوی نرم (بی‌توجهی به حروف بزرگ/کوچک) یافت شد";
          }
          return null;
        });
      }

      function idLookup() {
        if (!isId) return Promise.resolve();
        var jobs = [];
        if (kind === "product" || kind === "all") {
          jobs.push(fetchProductById(q).then(function (p) {
            if (p.ok) {
              var row = p.row;
              out.products = [{
                id: row.id, name: row.name, code: row.serial || "", barcode: row.barcode || "",
                unit: "", sellPrice: Number(row.sellPrice) || 0, buyPrice: Number(row.buyPrice) || 0,
                amount: null, min: Number(row.minAmount) || 0, low: false
              }];
              out.note = "با شناسهٔ مستقیم یافت شد — همان id را در ثبت استفاده کن";
            }
            return null;
          }));
        }
        if (kind === "person" || kind === "all") {
          jobs.push(fetchPersonById(q).then(function (p) {
            if (p.ok) {
              var row = p.row;
              out.persons = [{ id: row.id, name: row.name, code: row.code || "", type: row.type || "", mobile: row.mobile || row.tel || "" }];
              out.note = "با شناسهٔ مستقیم یافت شد — همان id را در ثبت استفاده کن";
            }
            return null;
          }));
        }
        return Promise.all(jobs).then(function () { return null; });
      }

      return idLookup().then(function () {
        if (out.products.length || out.persons.length) return null;
        return productsOnce(q).then(function () {
          return Promise.all([servicesOnce(), personsOnce(q)]);
        }).then(function () {
          if (out.products.length || out.persons.length) return null;
          if (qAlt !== q) {
            return productsOnce(qAlt).then(function () {
              if (out.products.length) return null;
              return personsOnce(qAlt);
            });
          }
          return null;
        }).then(function () {
          if (out.products.length || out.persons.length) return null;
          return Promise.all([productsSoft(), personsSoft()]);
        });
      }).then(function () {
        out.matchedAny = !!(out.products.length || out.services.length || out.persons.length);
        if (!out.matchedAny) out.note = out.note || "موردی یافت نشد — اگر کالای جدید است با create_product و اگر مشتری جدید است با create_person ثبت کن (با تایید کاربر)";
        return out;
      });
    },

    /* ---------- استعلام موجودی و قیمت ---------- */
    get_stock_and_price_report: function (args) {
      args = args || {};
      var lowOnly = args.lowOnly === true || args.lowOnly === "true";
      if (lowOnly) {
        return apiFetch("GET", "/api/reports/low-stock").then(function (r) {
          if (!r.ok) return { ok: false, message: errMsg(r) };
          return { ok: true, report: "low-stock", rows: capList(r.json.rows || []), note: "کالاهای کم‌موجود" };
        });
      }
      var pid = args.productId ? String(args.productId) : "";
      var pname = String(args.productName || "").trim();
      var url = "/api/reports/inventory" + (pname ? ("?q=" + encodeURIComponent(pname)) : "");
      return apiFetch("GET", url).then(function (r) {
        if (!r.ok) return { ok: false, message: errMsg(r) };
        var rows = isArr(r.json.rows) ? r.json.rows : [];
        if (pid) rows = rows.filter(function (row) { return String(row.id) === pid; });
        if (!rows.length && pid) {
          /* با شناسه جستجو نتیجه نداد — از crud مستقیم */
          return fetchProductById(pid).then(function (p) {
            if (!p.ok) return { ok: false, message: p.message };
            return { ok: true, rows: [{ id: p.row.id, name: p.row.name, sellPrice: Number(p.row.sellPrice) || 0, buyPrice: Number(p.row.buyPrice) || 0, amount: null, min: Number(p.row.minAmount) || 0, low: false }], note: "موجودی فعلی از گزارش انبار در دسترس نبود" };
          });
        }
        return { ok: true, rows: capList(rows), note: rows.length ? "" : "کالایی با این مشخصات یافت نشد" };
      });
    },

    /* ---------- گزارش مالی ---------- */
    get_financial_report: function (args) {
      args = args || {};
      var kind = String(args.report || "summary");
      var qs = [];
      if (args.from) qs.push("from=" + encodeURIComponent(String(args.from)));
      if (args.to) qs.push("to=" + encodeURIComponent(String(args.to)));
      var map = { profit_loss: "profit-loss", summary: "summary-report", persons_balance: "persons-balance" };
      var path = map[kind] || "summary-report";
      return apiFetch("GET", "/api/reports/" + path + (qs.length ? ("?" + qs.join("&")) : "")).then(function (r) {
        if (!r.ok) return { ok: false, message: errMsg(r) };
        var j = r.json || {};
        var out = { ok: true, report: path };
        for (var k in j) {
          if (!Object.prototype.hasOwnProperty.call(j, k)) continue;
          if (isArr(j[k])) { out[k] = capList(j[k]); out[k + "Count"] = j[k].length; }
          else out[k] = j[k];
        }
        return out;
      });
    },

    /* ---------- تغییر قیمت (تغییردهنده) ---------- */
    update_product_price: function (args) {
      args = args || {};
      var pid = String(args.productId || "");
      /* نوع قیمت نامعتبر = خطای صریح؛ حدسِ بی‌صدای SELL ممنوع (خطر تغییر فیلد اشتباه) */
      var ptypeRaw = String(args.priceType == null ? "" : args.priceType).trim().toUpperCase();
      var ptype;
      if (!ptypeRaw) { ptype = "SELL"; } /* غایب = پیش‌فرض فروش */
      else if (ptypeRaw === "BUY" || ptypeRaw === "خرید") { ptype = "BUY"; }
      else if (ptypeRaw === "SELL" || ptypeRaw === "فروش") { ptype = "SELL"; }
      else return Promise.resolve({ ok: false, message: "نوع قیمت نامعتبر: «" + String(args.priceType) + "» — فقط BUY (خرید) یا SELL (فروش) مجاز است" });
      var newPrice = PURE.normalizeNumericArg(args.newPrice);
      if (!pid) return Promise.resolve({ ok: false, message: "شناسهٔ کالا داده نشد — ابتدا کالا را جستجو کن" });
      if (newPrice == null || newPrice <= 0) return Promise.resolve({ ok: false, message: "قیمت جدید نامعتبر است: " + String(args.newPrice) });
      var field = ptype === "SELL" ? "sellPrice" : "buyPrice";
      var fieldLabel = ptype === "SELL" ? "فروش" : "خرید";
      return fetchProductById(pid).then(function (p) {
        if (!p.ok) return { ok: false, message: p.message };
        var row = p.row;
        var oldPrice = Number(row[field]) || 0;
        var data = { productId: pid, productName: row.name, priceType: ptype, newPrice: newPrice };
        function refresh(dft) {
          var d = dft.data || data;
          var np = PURE.normalizeNumericArg(d.newPrice);
          dft.title = "تغییر قیمت " + (d.priceType === "BUY" ? "خرید" : "فروش");
          dft.lines = [
            { label: "کالا", value: String(d.productName || d.productId) },
            { label: "قیمت جدید", value: fmtPrice(np == null ? 0 : np) + " تومان" }
          ];
          dft.summary = "پیش‌نویس تغییر قیمت " + (d.priceType === "BUY" ? "خرید" : "فروش") + " «" + (d.productName || d.productId) + "» به " + fmtPrice(np == null ? 0 : np) + " تومان";
        }
        function runCommit(d) {
          /* منطق ثبت در سطح ماژول است (priceRunCommit)؛ قیمت قبلی زنده از کلوژر پاس می‌شود */
          return priceRunCommit(Object.assign({}, d, { oldPrice: oldPrice }));
        }
        var draft = {
          title: "تغییر قیمت " + fieldLabel,
          lines: [
            { label: "کالا", value: row.name },
            { label: "قیمت قبلی " + fieldLabel, value: fmtPrice(oldPrice) + " تومان" },
            { label: "قیمت جدید " + fieldLabel, value: fmtPrice(newPrice) + " تومان" }
          ],
          data: data,
          refresh: refresh,
          execute: function () { return runCommit(draft.data); }
        };
        var details = {
          ok: true, preview: true, action: "price", productId: pid,
          product: row.name, priceType: fieldLabel, oldPrice: oldPrice, newPrice: newPrice,
          summary: "تغییر قیمت " + fieldLabel + " «" + row.name + "»: " + fmtPrice(oldPrice) + " ← " + fmtPrice(newPrice) + " تومان"
        };
        return finishMutating("price", details, draft);
      });
    },

    /* ---------- سند انبار (تغییردهنده) — با کالای مشخص یا بر اساس فاکتور مبنا ---------- */
    create_stock_movement: function (args) {
      args = args || {};
      var kind = String(args.kind || "").toUpperCase();
      var kindLabels = { ENTER: "ورود کالا", EXIT: "خروج کالا", ENTER_BACK: "برگشت ورود", EXIT_BACK: "برگشت خروج" };
      if (!kindLabels[kind]) return Promise.resolve({ ok: false, message: "نوع سند انبار نامعتبر است: " + String(args.kind) });
      var pid = String(args.productId || "");
      var count = PURE.normalizeNumericArg(args.count);
      var desc = String(args.desc || "").trim();
      var invId = String(args.invoiceId || "").trim();
      var invNumber = String(args.invoiceNumber || "").trim();
      var stArg = String(args.storeId || "").trim();

      /* فاکتور مبنا — نوع فاکتور متناظر با جهت سند انبار */
      var INVOICE_KIND_FOR_DOC = { ENTER: "BUY", EXIT: "SELL", ENTER_BACK: "BUY_BACK", EXIT_BACK: "SELL_BACK" };
      function fetchBasisInvoice() {
        if (!invId && !invNumber) return Promise.resolve({ ok: true, invoice: null });
        var ik = INVOICE_KIND_FOR_DOC[kind];
        return fetchInvoicesByKind(ik).then(function (r) {
          if (!r.ok) return r;
          var rows = r.rows, found = null;
          for (var i = 0; i < rows.length; i++) {
            var row = rows[i] || {};
            if (invId && String(row.id) === invId) { found = row; break; }
            if (!found && invNumber && String(row.number) === invNumber) found = row;
          }
          if (!found) return { ok: false, message: "فاکتور با این " + (invId ? "شناسه" : "شماره") + " در فاکتورهای «" + ik + "» یافت نشد — ابتدا با list_open_invoices فاکتور را پیدا کن" };
          return { ok: true, invoice: found };
        });
      }

      return Promise.all([
        fetchBasisInvoice(),
        (stArg ? Promise.resolve({ ok: true, id: stArg, name: "" }) : fetchDefaultStore())
      ]).then(function (rs) {
        var inv = rs[0], st = rs[1];
        if (!inv.ok) return { ok: false, message: inv.message };
        if (!st.ok) return { ok: false, message: st.message };
        var basis = inv.invoice;
        var today = PURE.todayJalaliInfo().date;

        /* ردیف‌های سند: از فاکتور مبنا یا از کالای مشخص */
        var items = [];
        if (basis) {
          var bItems = isArr(basis.items) ? basis.items : [];
          if (!bItems.length) return { ok: false, message: "فاکتور مبنا ردیفی ندارد" };
          items = bItems.map(function (b) {
            return { productId: String(b.productId || b.id || ""), title: String(b.title || b.text || b.productId || ""), count: PURE.normalizeNumericArg(b.count) };
          });
        } else {
          if (!pid) return Promise.resolve({ ok: false, message: "شناسهٔ کالا داده نشد — ابتدا کالا را جستجو کن یا فاکتور مبنا را انتخاب کن" });
          if (count == null || count <= 0) return Promise.resolve({ ok: false, message: "مقدار نامعتبر است: " + String(args.count) });
          items = [{ productId: pid, title: "", count: count }];
        }

        var data = {
          kind: kind, kindLabel: kindLabels[kind],
          items: items,
          personId: basis ? String(basis.personId || "") : null,
          storeId: st.id, storeName: st.name || "",
          date: today,
          desc: desc || (basis ? ("سند انبار بر اساس فاکتور شماره " + (basis.number != null ? basis.number : "—")) : ("سند صوتی " + kindLabels[kind])),
          invoiceId: basis ? String(basis.id || "") : "",
          invoiceNumber: basis && basis.number != null ? String(basis.number) : ""
        };

        /* اگر عنوان ردیف‌ها خالی است (فقط productId از فاکتور)، نام کالا را بگیر */
        function fillTitles(i) {
          if (i >= items.length) return Promise.resolve(null);
          if (String(items[i].title || "").trim() && items[i].count != null && items[i].count > 0) return fillTitles(i + 1);
          return fetchProductById(String(items[i].productId || "")).then(function (p) {
            if (p.ok && p.row && p.row.name && !String(items[i].title || "").trim()) items[i].title = p.row.name;
            if (items[i].count == null || items[i].count <= 0) {
              /* تعداد حدسی «۱» ممنوع — ردیف باید با تعداد مشخص اصلاح شود */
              return { error: "ردیف " + (i + 1) + ": تعداد در فاکتور مبنا نامعتبر است («" + String(items[i].count == null ? "" : items[i].count) + "») — تعداد را مشخص کنید" };
            }
            return fillTitles(i + 1);
          });
        }

          function runCommit(d) {
            /* منطق ثبت در سطح ماژول است (storeRunCommit) تا پیش‌نویس‌های
               بازیابی‌شده از جلسهٔ قبل هم بدون کلوژر قابل اجرا باشند */
            return storeRunCommit(d);
          }

        function refresh(dft) {
          var d = dft.data || data;
          var its = isArr(d.items) ? d.items : [];
          dft.title = "سند " + (d.kindLabel || kindLabels[d.kind]) + (d.invoiceNumber ? (" — فاکتور " + d.invoiceNumber) : "");
          dft.lines = its.map(function (it, idx) {
            return { label: "ردیف " + (idx + 1), value: String(it.title || it.productId) + " — مقدار " + (PURE.normalizeNumericArg(it.count) || 0) };
          }).concat([
            { label: "فاکتور مبنا", value: d.invoiceNumber ? ("شماره " + d.invoiceNumber) : "—" },
            { label: "انبار", value: d.storeName || d.storeId || "پیش‌فرض" },
            { label: "تاریخ", value: String(d.date || today) },
            { label: "توضیح", value: String(d.desc || "—") }
          ]);
          dft.summary = "پیش‌نویس سند " + (d.kindLabel || kindLabels[d.kind]) + (d.invoiceNumber ? (" بر اساس فاکتور شماره " + d.invoiceNumber) : "") + " با " + its.length + " ردیف";
        }

        return fillTitles(0).then(function (err) {
          if (err) return err;
          var draft = {
            title: "سند " + kindLabels[kind] + (data.invoiceNumber ? (" — فاکتور " + data.invoiceNumber) : ""),
            lines: [],
            data: data,
            refresh: refresh,
            execute: function () { return runCommit(draft.data); }
          };
          refresh(draft);
          var details = {
            ok: true, preview: true, action: "store",
            kindLabel: kindLabels[kind], product: String(data.items[0].title || data.items[0].productId),
            count: data.items.length > 1 ? ("+" + data.items.length + " ردیف") : data.items[0].count,
            date: data.date, store: data.storeName || data.storeId,
            invoiceRef: data.invoiceNumber ? ("فاکتور شماره " + data.invoiceNumber) : "",
            summary: draft.summary
          };
          return finishMutating("store", details, draft);
        });
      });
    },

    /* ---------- فهرست فاکتورهای ثبت‌شده (فقط خواندن) ---------- */
    list_open_invoices: function (args) {
      args = args || {};
      var KINDS = ["SELL", "BUY", "SELL_BACK", "BUY_BACK"];
      var kind = String(args.kind || "SELL").toUpperCase();
      if (KINDS.indexOf(kind) < 0) return Promise.resolve({ ok: false, message: "نوع فاکتور نامعتبر است: " + String(args.kind) });
      return fetchInvoicesByKind(kind).then(function (r) {
        if (!r.ok) return { ok: false, message: r.message };
        var rows = r.rows;
        var out = rows.slice(0, 20).map(function (v) {
          v = v || {};
          return {
            id: String(v.id || ""), number: v.number != null ? v.number : null,
            date: String(v.date || ""), personId: String(v.personId || ""),
            total: Number(v.total) || 0,
            itemsCount: isArr(v.items) ? v.items.length : 0,
            items: isArr(v.items) ? v.items.slice(0, 30).map(function (b) {
              b = b || {};
              return { productId: String(b.productId || b.id || ""), title: String(b.title || b.text || b.productId || ""), count: PURE.normalizeNumericArg(b.count) };
            }) : []
          };
        });
        return {
          ok: true, kind: kind, count: rows.length, invoices: capList(out),
          summary: "فاکتورهای " + kind + ": " + rows.length + " مورد" + (out.length ? (" — اولین مورد: شماره " + (out[0].number != null ? out[0].number : "—") + " (id: " + out[0].id + ")") : "")
        };
      });
    },

    /* ---------- فاکتور فروش/خرید (تغییردهنده) ---------- */
    create_invoice_draft_or_commit: function (args) {
      args = args || {};
      var KINDS = ["SELL", "BUY", "SELL_BACK", "BUY_BACK"];
      var KIND_LABELS = { SELL: "فروش", BUY: "خرید", SELL_BACK: "برگشت از فروش", BUY_BACK: "برگشت از خرید" };
      var kind = String(args.kind || "SELL").toUpperCase();
      if (KINDS.indexOf(kind) < 0) return Promise.resolve({ ok: false, message: "نوع فاکتور نامعتبر است: " + String(args.kind) });
      var kindLabel = KIND_LABELS[kind];
      var personId = String(args.personId || "");
      var walkinUsed = false;
      var items = isArr(args.items) ? args.items : [];
      /* فاکتور فروش بدون نام خریدار → طرف‌حساب «مشتری متفرقه» خودکار ثبت می‌شود؛
         برای خرید همچنان نام تامین‌کننده لازم است. */
      function resolvePerson() {
        if (personId) return fetchPersonById(personId);
        if (kind === "SELL") {
          return resolveWalkinCustomer().then(function (wr) {
            if (!wr.ok) return wr;
            walkinUsed = true;
            personId = String((wr.row && wr.row.id) || "");
            if (!personId) return { ok: false, message: "ثبت خودکار «" + WALKIN_CUSTOMER_NAME + "» ناموفق بود — شناسه‌ای برگشت نشد" };
            return fetchPersonById(personId);
          });
        }
        return Promise.resolve({ ok: false, message: "طرف‌حساب داده نشد — برای فاکتور خرید نام تامین‌کننده لازم است (فقط فروش بدون نام با «مشتری متفرقه» ثبت می‌شود)" });
      }
      if (!items.length) return Promise.resolve({ ok: false, message: "حداقل یک ردیف کالا لازم است" });
      if (items.length > MAX_INVOICE_ITEMS) return Promise.resolve({ ok: false, message: "حداکثر " + MAX_INVOICE_ITEMS + " ردیف در یک فاکتور صوتی مجاز است" });
      var invDiscount = PURE.normalizeNumericArg(args.discount) || 0;
      var payRaw = String(args.payType == null ? "" : args.payType).trim();
      var payType;
      if (!payRaw) { payType = "نقدی"; } /* غایب = پیش‌فرض نقدی */
      else if (["نقدی", "نسیه", "کارت"].indexOf(payRaw) >= 0) { payType = payRaw; }
      else return Promise.resolve({ ok: false, message: "نوع تسویهٔ نامعتبر: «" + payRaw + "» — فقط نقدی، نسیه یا کارت مجاز است" });
      var desc = String(args.desc || "").trim();

      /* اعتبارسنجی واقعی همهٔ ردیف‌ها (ترتیبی — کوچک و مطمئن) */
      var validated = [];
      function validateItem(i) {
        if (i >= items.length) return Promise.resolve(null);
        var it = items[i] || {};
        var pid = String(it.productId || "");
        var count = PURE.normalizeNumericArg(it.count);
        if (!pid) return Promise.resolve({ error: "ردیف " + (i + 1) + ": شناسهٔ کالا داده نشد" });
        if (count == null || count <= 0) return Promise.resolve({ error: "ردیف " + (i + 1) + ": تعداد نامعتبر («" + String(it.count) + "»)" });
        return fetchProductById(pid).then(function (p) {
          if (!p.ok) return { error: "ردیف " + (i + 1) + ": " + p.message };
          var row = p.row;
          var price = PURE.normalizeNumericArg(it.unitPrice);
          var priceAssumed = false;
          if (price == null || price <= 0) {
            /* قیمت داده نشد — قیمت ثبت‌شدهٔ کالا فرض می‌شود و صریحاً اعلام می‌شود */
            priceAssumed = true;
            price = (kind === "SELL" || kind === "SELL_BACK") ? (Number(row.sellPrice) || 0) : (Number(row.buyPrice) || 0);
          }
          var disc = PURE.normalizeNumericArg(it.discount) || 0;
          var tax = PURE.normalizeNumericArg(it.tax);
          tax = (tax == null || tax < 0 || tax > 100) ? 0 : tax;
          validated.push({
            productId: pid, title: row.name, count: count, unitPrice: price,
            discount: disc, tax: tax, priceAssumed: priceAssumed,
            rowTotal: round0(count * price - disc)
          });
          return validateItem(i + 1);
        });
      }
      return resolvePerson().then(function (pr) {
        if (!pr.ok) return { ok: false, message: pr.message };
        var person = pr.row;
        return validateItem(0).then(function (err) {
          if (err) return { ok: false, message: err.error };
          var today = PURE.todayJalaliInfo();

          /* دادهٔ ویرایش‌پذیر پیش‌نویس — execute و refresh از همین می‌خوانند؛
             ویرایش دستی در پنجرهٔ پیش‌نویس همین داده را تغییر می‌دهد */
          var data = {
            kind: kind, kindLabel: kindLabel,
            personId: personId, personName: person.name,
            walkin: walkinUsed,
            date: today.date,
            payType: payType,
            desc: desc || ("ثبت صوتی فاکتور " + kindLabel),
            discount: invDiscount,
            items: validated.map(function (v) {
              return { productId: v.productId, title: v.title, count: v.count, unitPrice: v.unitPrice, discount: v.discount, tax: v.tax, priceAssumed: !!v.priceAssumed };
            })
          };

          function runCommit(d) {
            /* اعتبارسنجی مجدد همهٔ ردیف‌ها از دادهٔ (احتمالاً ویرایش‌شدهٔ) پیش‌نویس */
            if (!isArr(d.items) || !d.items.length) return Promise.resolve({ ok: false, message: "حداقل یک ردیف کالا لازم است" });
            var rows = [];
            for (var i = 0; i < d.items.length; i++) {
              var it = d.items[i] || {};
              var pid = String(it.productId || "");
              var cnt = PURE.normalizeNumericArg(it.count);
              var pr = PURE.normalizeNumericArg(it.unitPrice);
              if (!pid) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": شناسهٔ کالا نامعتبر است" });
              if (cnt == null || cnt <= 0) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": تعداد نامعتبر است" });
              if (pr == null || pr <= 0) return Promise.resolve({ ok: false, message: "ردیف " + (i + 1) + ": قیمت واحد نامعتبر است" });
              var tax = PURE.normalizeNumericArg(it.tax);
              tax = (tax == null || tax < 0 || tax > 100) ? 0 : tax;
              rows.push({ productId: pid, title: String(it.title || "کالا"), count: cnt, unitPrice: pr, discount: PURE.normalizeNumericArg(it.discount) || 0, tax: tax });
            }
            var disc = PURE.normalizeNumericArg(d.discount) || 0;
            var pay = ["نقدی", "نسیه", "کارت"].indexOf(String(d.payType || "")) >= 0 ? d.payType : "نقدی";
            return stockGateFor(d).then(function (problems) {
              if (problems) {
                var lines = problems.map(function (x) { return "«" + x.title + "» درخواست " + x.want + " / موجودی " + x.have; }).join(" — ");
                return { ok: false, stockBlocked: true, message: "اجازهٔ فروش بیش از موجودی نیست (" + lines + "). مقدار را کاهش دهید یا در تنظیمات، اجازهٔ فروش بدون موجودی را فعال کنید." };
              }
              return apiFetch("POST", "/api/invoices", {
                kind: d.kind, personId: d.personId, date: String(d.date || today.date), discount: disc,
                payType: pay, desc: String(d.desc || ""),
                items: rows.map(function (v) {
                  return { productId: v.productId, title: v.title, count: v.count, unitPrice: v.unitPrice, discount: v.discount, tax: v.tax, text: "" };
                })
              }).then(function (r) {
                if (!r.ok) return { ok: false, message: errMsg(r) };
                var inv = (r.json && r.json.invoice) || {};
                var totals = PURE.computeInvoiceTotals(rows, disc);
                var res = {
                  ok: true, committed: true, action: "invoice", kind: d.kind, kindLabel: d.kindLabel || KIND_LABELS[d.kind],
                  person: d.personName || "", itemsCount: rows.length, total: totals.total,
                  invoiceNumber: inv.number || null, invoiceId: inv.id || null, date: d.date, payType: pay,
                  summary: "فاکتور " + (d.kindLabel || KIND_LABELS[d.kind]) + " شماره " + (inv.number || "—") + (d.walkin ? " بدون نام خریدار (مشتری متفرقه)" : " برای «" + (d.personName || d.personId) + "»") + " با جمع کل " + fmtPrice(totals.total) + " تومان ثبت شد"
                };
                if (!V.getPrefs().autoStoreDocs) return res;
                return autoStoreDocForInvoice(d, inv, rows, res);
              });
            });
          }

          /* بازسازی نمایش کارت پیش‌نویس از دادهٔ ویرایش‌شده */
          function refresh(dft) {
            var d = dft.data || data;
            var rows = (isArr(d.items) ? d.items : []).map(function (it) {
              var cnt = PURE.normalizeNumericArg(it.count) || 0;
              var pr = PURE.normalizeNumericArg(it.unitPrice) || 0;
              var disc = PURE.normalizeNumericArg(it.discount) || 0;
              return { productId: String(it.productId || ""), title: String(it.title || "کالا"), count: cnt, unitPrice: pr, discount: disc, tax: Number(it.tax) || 0, rowTotal: round0(cnt * pr - disc) };
            });
            var disc = PURE.normalizeNumericArg(d.discount) || 0;
            var totals = PURE.computeInvoiceTotals(rows, disc);
            dft.totals = totals;
            dft.title = "فاکتور " + (d.kindLabel || kindLabel) + " — " + (d.personName || d.personId || "");
            dft.lines = rows.map(function (v, idx) {
              return { label: "ردیف " + (idx + 1), value: v.title + " — " + v.count + " × " + fmtPrice(v.unitPrice) + (v.discount ? " (تخفیف " + fmtPrice(v.discount) + ")" : "") + " = " + fmtPrice(v.rowTotal) };
            }).concat([
              { label: "طرف‌حساب", value: (d.personName || d.personId || "—") + (d.walkin ? " (بدون نام خریدار — ثبت خودکار)" : "") },
              { label: "تاریخ", value: String(d.date || today.date) },
              { label: "تسویه", value: String(d.payType || payType) },
              { label: "جمع اقلام", value: fmtPrice(totals.sub) + " تومان" },
              { label: "مالیات", value: fmtPrice(totals.taxAmount) + " تومان" },
              { label: "تخفیف کل", value: fmtPrice(disc) + " تومان" },
              { label: "جمع کل نهایی", value: fmtPrice(totals.total) + " تومان" }
            ]);
            var assumedN = 0;
            var srcItems = isArr(d.items) ? d.items : [];
            for (var ai = 0; ai < srcItems.length; ai++) { if (srcItems[ai] && srcItems[ai].priceAssumed) assumedN++; }
            dft.summary = "پیش‌نویس فاکتور " + (d.kindLabel || kindLabel) + (d.walkin ? " بدون نام خریدار (مشتری متفرقه)" : " برای «" + (d.personName || d.personId) + "»") + " با " + rows.length + " ردیف — جمع کل " + fmtPrice(totals.total) + " تومان" + (assumedN ? " — هشدار: قیمت " + assumedN + " ردیف از قیمت ثبت‌شدهٔ کالا فرض شده است" : "");
          }

          /* گیت موجودی در لحظهٔ ساخت پیش‌نویس (و دوباره در لحظهٔ ثبت) */
          return stockGateFor(data).then(function (problems) {
            if (problems) {
              var lines = problems.map(function (x) { return "«" + x.title + "» درخواست " + x.want + " / موجودی " + x.have; }).join(" — ");
              return { ok: false, stockBlocked: true, message: "اجازهٔ فروش بیش از موجودی نیست (" + lines + "). مقدار را کاهش دهید یا در تنظیمات، اجازهٔ فروش بدون موجودی را فعال کنید." };
            }
            var totals = PURE.computeInvoiceTotals(validated, invDiscount);
            var draft = {
              title: "فاکتور " + kindLabel + " — " + person.name,
              lines: [],
              totals: totals,
              data: data,
              refresh: refresh,
              execute: function () { return runCommit(draft.data); }
            };
            refresh(draft);
            var details = {
              ok: true, preview: true, action: "invoice", kind: kind, kindLabel: kindLabel,
              person: person.name, itemsCount: validated.length, totals: totals, payType: payType, date: today.date,
              summary: draft.summary
            };
            return finishMutating("invoice", details, draft);
          });
        });
      });
    },

    /* ---------- تاریخ و ساعت شمسی دستگاه ---------- */
    get_today_jalali_info: function (args) {
      args = args || {};
      return Promise.resolve(Object.assign({ ok: true }, PURE.todayJalaliInfo(null, args.dayOffset)));
    },

    /* ---------- ثبت کالا/خدمت جدید (تغییردهنده) ---------- */
    create_product: function (args) {
      args = args || {};
      var name = String(args.name || "").trim();
      if (!name) return Promise.resolve({ ok: false, message: "نام کالا یا خدمت داده نشد" });
      var kind = String(args.kind || "product").toLowerCase() === "service" ? "service" : "product";
      var sellPrice = PURE.normalizeNumericArg(args.sellPrice);
      if (sellPrice == null || sellPrice < 0) sellPrice = 0;
      var buyPrice = PURE.normalizeNumericArg(args.buyPrice);
      if (buyPrice == null || buyPrice < 0) buyPrice = 0;
      var serial = String(args.serial || args.code || "").trim();
      var barcode = String(args.barcode || "").trim();
      var minAmount = PURE.normalizeNumericArg(args.minAmount);
      var desc = String(args.desc || "").trim();
      var unitName = String(args.unitName || "عدد").trim() || "عدد";
      var kindLabel = kind === "product" ? "کالا" : "خدمت";

      /* یافتن واحد شمارش؛ اگر نبود ساخته می‌شود */
      function resolveUnit(unitNameOverride) {
        var un = String(unitNameOverride || unitName);
        if (kind !== "product") return Promise.resolve({ ok: true, id: null, name: "" });
        return apiFetch("GET", "/api/crud/unit?q=" + encodeURIComponent(un)).then(function (r) {
          var rows = (r.ok && isArr(r.json.rows)) ? r.json.rows : [];
          for (var i = 0; i < rows.length; i++) {
            if (PURE.normSearch(rows[i].name) === PURE.normSearch(un)) return { ok: true, id: rows[i].id, name: rows[i].name };
          }
          if (rows.length) {
            /* حدسِ بی‌صدای اولین نتیجهٔ فازی ممنوع — گزینه‌ها اعلام می‌شود */
            var opts = rows.slice(0, 4).map(function (x) { return "«" + (x.name == null ? "" : x.name) + "»"; }).join("، ");
            return { ok: false, message: "واحد «" + un + "» دقیقاً یافت نشد. واحدهای موجود: " + opts + " — نام دقیق واحد را بگویید یا با ویرایش دستی اصلاح کنید" };
          }
          return apiFetch("POST", "/api/crud/unit", { name: un, status: true }).then(function (c) {
            if (!c.ok || !(c.json && c.json.row)) return { ok: false, message: errMsg(c) || "ساخت واحد شمارش ناموفق بود" };
            return { ok: true, id: c.json.row.id, name: c.json.row.name || un };
          });
        });
      }

      var data = { kind: kind, name: name, sellPrice: sellPrice, buyPrice: buyPrice, serial: serial, barcode: barcode, minAmount: minAmount, unitName: unitName, desc: desc };
      function refresh(dft) {
        var d = dft.data || data;
        var kl = d.kind === "service" ? "خدمت" : "کالا";
        dft.title = "ثبت " + kl + " جدید";
        dft.lines = [
          { label: "نام", value: String(d.name || "") },
          { label: "نوع", value: kl },
          { label: "قیمت فروش", value: fmtPrice(Number(d.sellPrice) || 0) + " تومان" },
          { label: "قیمت خرید", value: d.kind === "product" ? (fmtPrice(Number(d.buyPrice) || 0) + " تومان") : "—" },
          { label: "واحد", value: d.kind === "product" ? String(d.unitName || "عدد") : "—" },
          { label: "کد/بارکد", value: (d.serial || d.barcode) ? (d.serial + (d.barcode ? " / " + d.barcode : "")) : "—" },
          { label: "توضیح", value: String(d.desc || "—") }
        ];
        dft.summary = "پیش‌نویس ثبت " + kl + " جدید «" + (d.name || "") + "»" + (d.kind === "product" ? (" — فروش " + fmtPrice(Number(d.sellPrice) || 0) + " / خرید " + fmtPrice(Number(d.buyPrice) || 0) + " تومان، واحد " + (d.unitName || "عدد")) : (" — قیمت " + fmtPrice(Number(d.sellPrice) || 0) + " تومان")) + (d.kind !== "service" && !(Number(d.sellPrice) > 0) ? " — هشدار: قیمت فروش صفر است" : "");
      }
      function runCommit(d) {
        if (!String(d.name || "").trim()) return Promise.resolve({ ok: false, message: "نام کالا/خدمت نامعتبر است" });
        return resolveUnit(d.unitName).then(function (u) {
          if (!u.ok) return { ok: false, message: u.message };
          var body = { name: String(d.name), status: true };
          if (d.kind === "product") {
            if (u.id) body.unitId = u.id;
            body.sellPrice = Number(d.sellPrice) || 0;
            body.buyPrice = Number(d.buyPrice) || 0;
            if (d.serial) body.serial = String(d.serial);
            if (d.barcode) body.barcode = String(d.barcode);
            if (d.minAmount != null) body.minAmount = PURE.normalizeNumericArg(d.minAmount);
          } else {
            body.price = Number(d.sellPrice) || 0;
          }
          if (d.desc) body.desc = String(d.desc);
          return apiFetch("POST", d.kind === "product" ? "/api/crud/product" : "/api/crud/service", body).then(function (r) {
            if (!r.ok) return { ok: false, message: errMsg(r) };
            var row = (r.json && r.json.row) || {};
            var extra = d.kind === "product" ? (" — فروش " + fmtPrice(Number(d.sellPrice) || 0) + " / خرید " + fmtPrice(Number(d.buyPrice) || 0) + " تومان، واحد " + (u.name || d.unitName)) : (" — قیمت " + fmtPrice(Number(d.sellPrice) || 0) + " تومان");
            return { ok: true, committed: true, action: "create-product", kind: d.kind, id: row.id || "", name: row.name || d.name,
              summary: (d.kind === "service" ? "خدمت" : "کالا") + " جدید «" + (row.name || d.name) + "» ثبت شد (شناسه: " + (row.id || "—") + ")" + extra };
          });
        });
      }
      var draft = {
        title: "ثبت " + kindLabel + " جدید",
        lines: [],
        data: data,
        refresh: refresh,
        execute: function () { return runCommit(draft.data); }
      };
      refresh(draft);
      var details = {
        ok: true, preview: true, action: "create-product", name: name, kind: kind,
        summary: draft.summary
      };
      return finishMutating("create-product", details, draft);
    },

    /* ---------- ثبت مشتری/تامین‌کنندهٔ جدید (تغییردهنده) ---------- */
    create_person: function (args) {
      args = args || {};
      var name = String(args.name || "").trim();
      if (!name) return Promise.resolve({ ok: false, message: "نام طرف‌حساب داده نشد" });
      var type = String(args.type || "حقیقی").trim();
      if (["حقیقی", "حقوقی"].indexOf(type) < 0) type = "حقیقی";
      var code = String(args.code || "").trim();
      var mobile = String(args.mobile || "").trim();
      var tel = String(args.tel || "").trim();
      var desc = String(args.desc || "").trim();

      var data = { name: name, type: type, code: code, mobile: mobile, tel: tel, desc: desc };
      function refresh(dft) {
        var d = dft.data || data;
        dft.title = "ثبت طرف‌حساب جدید";
        dft.lines = [
          { label: "نام", value: String(d.name || "") },
          { label: "نوع", value: String(d.type || "حقیقی") },
          { label: "کد", value: String(d.code || "—") },
          { label: "موبایل", value: String(d.mobile || "—") },
          { label: "تلفن", value: String(d.tel || "—") },
          { label: "توضیح", value: String(d.desc || "—") }
        ];
        dft.summary = "پیش‌نویس ثبت طرف‌حساب جدید «" + (d.name || "") + "» (" + (d.type || "حقیقی") + ")";
      }
      function runCommit(d) {
        if (!String(d.name || "").trim()) return Promise.resolve({ ok: false, message: "نام طرف‌حساب نامعتبر است" });
        var body = { name: String(d.name), type: String(d.type || "حقیقی") };
        if (d.code) body.code = String(d.code);
        if (d.mobile) body.mobile = String(d.mobile);
        if (d.tel) body.tel = String(d.tel);
        if (d.desc) body.desc = String(d.desc);
        return apiFetch("POST", "/api/crud/person", body).then(function (r) {
          if (!r.ok) return { ok: false, message: errMsg(r) };
          var row = (r.json && r.json.row) || {};
          return { ok: true, committed: true, action: "create-person", id: row.id || "", name: row.name || d.name,
            summary: "طرف‌حساب «" + (row.name || d.name) + "» (" + (d.type || "حقیقی") + ") ثبت شد (شناسه: " + (row.id || "—") + ") — اکنون می‌توانی فاکتور را با همین id ثبت کنی" };
        });
      }
      var draft = {
        title: "ثبت طرف‌حساب جدید",
        lines: [],
        data: data,
        refresh: refresh,
        execute: function () { return runCommit(draft.data); }
      };
      refresh(draft);
      var details = {
        ok: true, preview: true, action: "create-person", name: name, type: type,
        summary: draft.summary
      };
      return finishMutating("create-person", details, draft);
    }
  };

  /* مسیر مشترک ابزارهای تغییردهنده — احترام به حالت تایید مالی */
  function finishMutating(kind, details, draft) {
    if (!settings) loadSettings();
    if (settings.commitMode === "AUTO_COMMIT") {
      return Promise.resolve().then(draft.execute).then(function (res) {
        fire({ type: "committed", draft: { id: null, kind: kind, title: draft.title, summary: draft.summary, lines: clone(draft.lines || []), totals: clone(draft.totals || null) }, result: res });
        return res;
      });
    }
    draft.kind = kind;
    var pending = Pending.create(draft);
    fire({ type: "pending", draft: publicDraft(pending) });
    return Promise.resolve({
      ok: true, preview: true, draftId: pending.id, action: kind,
      summary: details.summary, needsConfirmation: true,
      note: "پیش‌نویس ساخته شد؛ ثبت نهایی پس از تایید کاربر در کارت پیش‌نمایش انجام می‌شود."
    });
  }

  /* نرمال‌سازی آرگومان‌های عددی هر ابزار پیش از اجرا */
  var NUMERIC_ARGS = {
    update_product_price: ["newPrice"],
    create_stock_movement: ["count"],
    create_product: ["sellPrice", "buyPrice", "minAmount"],
    create_invoice_draft_or_commit: [],
    get_stock_and_price_report: []
  };
  function normalizeArgs(name, args) {
    args = args || {};
    if (name === "create_invoice_draft_or_commit" && isArr(args.items)) {
      /* برش بی‌صدای ردیف‌ها ممنوع — گارد سقف ۴۰ ردیف در خود ابزار خطای صریح می‌دهد */
      return args;
    }
    var fields = NUMERIC_ARGS[name] || [];
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (f in args) args[f] = PURE.normalizeNumericArg(args[f]);
    }
    return args;
  }

  /* نقطهٔ ورود عمومی اجرای ابزار — با گیت محدودهٔ مجاز */
  V.runToolNow = function (name, args) {
    if (!settings) loadSettings();
    if (!EXEC[name]) return Promise.resolve({ ok: false, unknownTool: true, message: "ابزار ناشناخته: " + name });
    if (!toolAllowed(name)) {
      return Promise.resolve({
        ok: false, scopeBlocked: true,
        message: "اجرای «" + name + "» در محدودهٔ مجاز فعلی («" + (SCOPE_LABELS[settings.taskScope] || settings.taskScope) + "») مجاز نیست."
      });
    }
    return Promise.resolve().then(function () { return EXEC[name](normalizeArgs(name, args)); });
  };

  /* ============================================================
     §7  QuickVoiceRestRunner — حلقهٔ Function Calling چندمرحله‌ای
     روی ZenAI v1 (:generateContent — مستقیم/پروکسی، همان کلید کاربر)
     MAX_TOOL_HOPS = 5 + بازتاب عیناً بخش‌های مدل (الزام Gemini 3)
     ============================================================ */
  var runnerAbort = null;

  V.isRunning = function () { return !!V._running; };

  V.cancelRun = function () {
    if (runnerAbort) { try { runnerAbort.abort(); } catch (e) {} return true; }
    return false;
  };

  function buildUserParts(opts) {
    var parts = [];
    if (opts.audioBase64) {
      parts.push({ inline_data: { mime_type: "audio/wav", data: String(opts.audioBase64) } });
      parts.push({ text: String(opts.text || "این فایل صوتی WAV یک دستور حسابداری فارسی است؛ دقیقاً همان خواستهٔ کاربر را اجرا کن.").trim() });
      return parts;
    }
    var t = String(opts.text || "").trim();
    parts.push({ text: t || "سلام" });
    return parts;
  }

  /* پیش‌بررسی: اتصال AI + ورود کاربر به برنامهٔ حسابداری */
  function preflight(ai) {
    return ai.validateConnectionReady().then(function (ready) {
      if (!ready || !ready.ok) {
        return { ok: false, needAiSetup: true, message: (ready && ready.message) ? ready.message : "اتصال هوش مصنوعی تنظیم نشده است" };
      }
      return apiFetch("GET", "/api/crud/unit?q=").then(function (r) {
        if (r.ok) return { ok: true };
        if (r.status === 401 || (r.json && /ورود|login|احراز/i.test(String(r.json.error || "")))) {
          return { ok: false, needLogin: true, message: "ابتدا وارد برنامهٔ حسابداری شوید (ورود با کاربر برنامه)، سپس دوباره دستور صوتی بدهید." };
        }
        return { ok: true }; /* خطای دیگر را خود حلقهٔ ابزارها گزارش می‌کند */
      });
    });
  }

  /* ============================================================
     §7-ب  حافظهٔ مکالمه — بازگرداندن تا ۶ مکالمهٔ قبلی به مدل
     هدف: پیوستگی گفتگو. وقتی مدل برای ادامهٔ کار اطلاعات بیشتری می‌خواهد
     (مثلاً «این قیمت‌ها برای چه کالا یا خدماتی است؟»)، پاسخ بعدی کاربر
     باید به همان درخواست قبلی بچسبد و مدل فراموش نکند برای چه پرسیده بود.
     هر تبادل موفق = نوبت کاربر + پاسخ نهایی مدل + یادداشت کوتاه نتایج
     ابزارها؛ همه فقط متن، ذخیره در localStorage، پنجرهٔ ۶ مکالمهٔ آخر.
     ============================================================ */
  var CONV_LS_KEY = "zen_conv_history_v1";
  var CONV_MAX_EXCHANGES = 6;          /* حداکثر ۶ مکالمهٔ قبلی به مدل برگردانده می‌شود */
  var CONV_USER_MAX_CHARS = 2400;      /* سقف متن هر نوبت کاربر */
  var CONV_MODEL_MAX_CHARS = 2200;     /* سقف متن پاسخ نهایی مدل */
  var CONV_TOOLNOTE_MAX_CHARS = 900;   /* سقف یادداشت خلاصهٔ نتایج ابزارها */

  function clampText(s, max) {
    var t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    if (t.length <= max) return t;
    return t.slice(0, max) + " …";
  }
  PURE.clampConvText = clampText;

  /* برش تاریخچه به آخرین «مکالمه‌ها» (هر مکالمه = یک نوبت واقعی کاربر) —
     نوبت‌های سیستمی (یادداشت ابزارها) در شمارش مکالمه نمی‌آیند و
     دنبالهٔ همیشه از نوبت کاربر شروع می‌شود */
  PURE.trimConversation = function (turns, maxExchanges) {
    var arr = [], src = isArr(turns) ? turns : [];
    for (var i = 0; i < src.length; i++) {
      var t = src[i];
      if (t && (t.role === "user" || t.role === "model") && typeof t.text === "string" && t.text !== "")
        arr.push({ role: t.role, text: t.text, sys: !!t.sys });
    }
    var n = Math.max(1, Number(maxExchanges) || CONV_MAX_EXCHANGES);
    var seen = 0, start = 0, found = false;
    for (var k = arr.length - 1; k >= 0; k--) {
      if (arr[k].role === "user" && !arr[k].sys) {
        seen++;
        if (seen === n) { start = k; found = true; break; }
      }
    }
    if (!found) start = 0;
    return arr.slice(start);
  };

  /* ساخت contents ابتدایی حلقهٔ Function Calling:
     تاریخچهٔ ۶ مکالمهٔ آخر + پیام فعلی کاربر؛ نوبت‌های هم‌نقشِ مجاور
     ادغام می‌شوند تا همیشه یک‌درمیان user/model باشد (الزام Gemini) */
  PURE.buildInitialContents = function (turns, userParts) {
    var out = [];
    var src = PURE.trimConversation(turns);
    for (var i = 0; i < src.length; i++) {
      var prev = out.length ? out[out.length - 1] : null;
      if (prev && prev.role === src[i].role) prev.parts.push({ text: src[i].text });
      else out.push({ role: src[i].role, parts: [{ text: src[i].text }] });
    }
    if (out.length && out[0].role === "model") out.shift(); /* گفتگو با user آغاز شود */
    var parts = (isArr(userParts) && userParts.length) ? clone(userParts) : [{ text: "سلام" }];
    var lastTurn = out.length ? out[out.length - 1] : null;
    if (lastTurn && lastTurn.role === "user") lastTurn.parts = lastTurn.parts.concat(parts);
    else out.push({ role: "user", parts: parts });
    return out;
  };

  function loadConversation() {
    var raw = lsGet(CONV_LS_KEY);
    if (!raw) return [];
    try { return PURE.trimConversation(JSON.parse(raw)); } catch (e) { return []; }
  }
  function saveConversation(turns) { lsSet(CONV_LS_KEY, JSON.stringify(turns)); }

  V.getConversationTurns = function () { return loadConversation(); };
  V.clearConversationMemory = function () { saveConversation([]); return true; };

  /* ثبت یک تبادل کامل — در پایان هر فرمان موفق صدا زده می‌شود */
  V.noteConversationExchange = function (userText, modelText, toolNote) {
    var turns = loadConversation();
    var u = clampText(userText, CONV_USER_MAX_CHARS);
    var m = clampText(modelText, CONV_MODEL_MAX_CHARS);
    var n = clampText(toolNote, CONV_TOOLNOTE_MAX_CHARS);
    if (u) turns.push({ role: "user", text: u });
    if (m) turns.push({ role: "model", text: m });
    if (n) turns.push({ role: "user", text: "(سیستم — یادآوری نتایج ابزارهای همین درخواست: " + n + ")", sys: true });
    saveConversation(PURE.trimConversation(turns));
    return true;
  };

  V.runCommand = function (opts) {
    opts = opts || {};
    /* گارد اجرای هم‌زمان — دو speechFinal پشت‌سرهم یا دو ارسال = دو فاکتور تکراری */
    if (V._running) {
      return Promise.resolve({ ok: false, busy: true, message: "دستور قبلی هنوز در حال اجراست — چند لحظه صبر کنید یا آن را لغو کنید" });
    }
    if (!settings) loadSettings();
    var ai = global.ZenAI;
    if (!ai || typeof ai.generateContent !== "function") {
      return Promise.resolve({ ok: false, message: "ماژول هوش مصنوعی (ZenAI) بارگیری نشده است — صفحه را بروزرسانی کنید" });
    }
    var t0 = now();
    var hops = 0;
    V._running = true;
    runnerAbort = (typeof AbortController === "function") ? new AbortController() : null;
    var signal = runnerAbort ? runnerAbort.signal : null;

    fire({ type: "runStart", hasAudio: !!opts.audioBase64, hasText: !!opts.text });

    /* حافظهٔ مکالمه — ۶ مکالمهٔ قبلی + پیام فعلی؛ و ردپای متنی فرمان برای ثبت در پایان اجرا */
    var userEcho = opts.audioBase64 ? "(دستور صوتی کاربر)" : clampText(String(opts.text || ""), CONV_USER_MAX_CHARS);
    var contents = PURE.buildInitialContents(V.getConversationTurns(), buildUserParts(opts));
    var toolNotes = [];
    var decls = PURE.toolDeclarations;
    var sys = PURE.buildSystemInstruction(settings);

    function finish(res) {
      V._running = false;
      res = res || {};
      res.latencyMs = Math.round(now() - t0);
      res.hops = hops;
      /* ثبت تبادل موفق در حافظهٔ مکالمه — فقط پاسخ نهایی مدل، نه گام‌های میانی */
      if (res.ok && !res.cancelled) {
        var mt = String(res.finalText != null ? res.finalText : (res.text || "")).trim();
        var note = toolNotes.length ? toolNotes.join(" | ") : "";
        if (mt || note) V.noteConversationExchange(userEcho, mt, note);
      }
      fire({ type: "runEnd", ok: !!res.ok, message: res.message || res.text || "" });
      return res;
    }

    function callModel(useTools) {
      var o = {
        rawContents: contents,
        system: sys,
        temperature: 0.2,
        signal: signal
      };
      /* فرم رسمی Gemini: اعلامیه‌های تابع باید داخل functionDeclarations باشند —
         ارسال تخت باعث خطای ۴۰۰ «Unknown name 'name' at 'tools[0]'» می‌شود */
      if (useTools) o.tools = [{ functionDeclarations: decls }];
      return ai.generateContent(o);
    }

    function executeCalls(calls) {
      var frParts = [];
      var chain = Promise.resolve();
      calls.forEach(function (call) {
        chain = chain.then(function () {
          fire({ type: "toolCall", name: call && call.name, args: clone(call && call.args) });
          return V.runToolNow(call && call.name, call && call.args).then(function (res) {
            fire({ type: "toolResult", name: call && call.name, result: clone(res) });
            /* خلاصهٔ متنی نتیجهٔ ابزار برای حافظهٔ مکالمه — تا مدل در فرمان بعدی داده‌ها را فراموش نکند */
            try { toolNotes.push(String((call && call.name) || "?") + " → " + JSON.stringify(res)); } catch (e) {}
            frParts.push(PURE.buildFunctionResponsePart(call, res));
          });
        });
      });
      return chain.then(function () { return frParts; });
    }

    function loop() {
      if (signal && signal.aborted) return Promise.resolve(finish({ ok: false, cancelled: true, message: "اجرای دستور لغو شد" }));
      return callModel(true).then(function (r) {
        if (!r.ok) return finish({ ok: false, message: r.message || "خطا در ارتباط با مدل" });
        var calls = (isArr(r.functionCalls) && r.functionCalls.length)
          ? r.functionCalls
          : PURE.extractFunctionCalls(r.parts);
        if (!calls.length) {
          return finish({ ok: true, text: String(r.text || "").trim(), finalText: String(r.text || "").trim() });
        }
        hops += 1;
        fire({ type: "hop", hop: hops, tools: calls.map(function (c) { return c && c.name; }) });
        if (hops >= MAX_TOOL_HOPS) {
          /* سقف گام‌ها — جمع‌بندی نهایی بدون ابزار */
          contents.push({ role: "model", parts: PURE.mirrorModelParts(r.parts) });
          contents.push({ role: "user", parts: [{ text: "(سیستم: سقف گام‌های ابزار به پایان رسید. اکنون بدون فراخوانی هیچ ابزاری، وضعیت کنونی را به فارسی و کوتاه جمع‌بندی کن و اگر چیزی ناتمام مانده بگو.)" }] });
          return callModel(false).then(function (r2) {
            if (!r2.ok) return finish({ ok: false, message: r2.message || "پس از سقف گام‌های ابزار، جمع‌بندی مدل هم ناموفق بود" });
            return finish({ ok: true, text: String(r2.text || "").trim(), hopsLimitReached: true });
          });
        }
        contents.push({ role: "model", parts: PURE.mirrorModelParts(r.parts) });
        return executeCalls(calls).then(function (frParts) {
          if (!frParts.length) return finish({ ok: false, message: "پاسخ ابزارها خالی بود" });
          contents.push({ role: "user", parts: frParts });
          return loop();
        });
      }, function (e) {
        return finish({ ok: false, message: (e && e.message) ? e.message : String(e) });
      });
    }

    return preflight(ai).then(function (pre) {
      if (!pre.ok) return finish(pre);
      return loop();
    }, function () {
      return finish({ ok: false, message: "پیش‌بررسی اتصال ناموفق بود" });
    });
  };

  /* ============================================================
     §8  پل دریافت صدا — دو روش قابل‌انتخاب در تنظیمات
     GEMINI_AUDIO_HTTP: AudioRecord بومی ۱۶kHz Mono PCM16 → audio/wav → inlineData
     DEVICE_SPEECH_RECOGNIZER: SpeechRecognizer بومی fa-IR با نتایج لحظه‌ای
     ============================================================ */
  var bridgeState = { recording: false, speaking: false, micLevel: 0, elapsed: 0, partial: "", lastSource: "" };
  V.getBridgeState = function () { return clone(bridgeState); };

  function bridgeReady(method) {
    var b = global.AndroidBridge;
    if (!b) return null;
    if (method === "DEVICE_SPEECH_RECOGNIZER") {
      return (typeof b.zenSpeechStart === "function") ? b : null;
    }
    return (typeof b.zenVoiceStartRecording === "function") ? b : null;
  }

  V.hasNativeBridge = function () { return !!(global.AndroidBridge && global.AndroidBridge.zenVoiceStartRecording); };

  /* درخواست مجوز میکروفون — نتیجه با رویداد permission برمی‌گردد */
  var permissionWaiters = [];
  V.requestMicPermission = function () {
    var b = global.AndroidBridge;
    if (!b || typeof b.zenVoiceRequestMicPermission !== "function") return Promise.resolve({ granted: false, noBridge: true });
    return new Promise(function (resolve) {
      permissionWaiters.push(resolve);
      try { b.zenVoiceRequestMicPermission(); } catch (e) {
        var i = permissionWaiters.indexOf(resolve);
        if (i >= 0) permissionWaiters.splice(i, 1);
        resolve({ granted: false, message: String(e) });
      }
    });
  };
  V.hasMicPermission = function () {
    var b = global.AndroidBridge;
    try { return !!(b && typeof b.zenVoiceHasMicPermission === "function" && b.zenVoiceHasMicPermission()); } catch (e) { return false; }
  };

  function ensureMicPermission() {
    if (V.hasMicPermission()) return Promise.resolve(true);
    return V.requestMicPermission().then(function (r) { return !!r.granted; });
  }

  /* شروع ضبط PCM — سطح صدا با رویداد micLevel لحظه‌ای می‌رسد؛ توقف با V.stopMic */
  V.startMicRecording = function () {
    var b = bridgeReady("GEMINI_AUDIO_HTTP");
    if (!b) {
      return Promise.resolve({ ok: false, noBridge: true, message: "پل ضبط صدا فقط در اپ اندروید فعال است؛ از روش «تبدیل گفتار روی گوشی» یا ورود متنی استفاده کنید." });
    }
    return ensureMicPermission().then(function (granted) {
      if (!granted) return { ok: false, message: "مجوز میکروفون داده نشده است" };
      var res = b.zenVoiceStartRecording();
      if (res === true) { bridgeState.recording = true; bridgeState.micLevel = 0; bridgeState.elapsed = 0; fire({ type: "recordingStart" }); return { ok: true }; }
      return { ok: false, message: "شروع ضبط ناموفق بود (ممکن است میکروفون اشغال باشد)" };
    });
  };

  V.stopMicRecording = function (cancelOnly) {
    var b = bridgeReady("GEMINI_AUDIO_HTTP");
    if (!b) return { ok: false };
    try {
      if (cancelOnly && typeof b.zenVoiceCancelRecording === "function") { b.zenVoiceCancelRecording(); bridgeState.recording = false; return { ok: true, cancelled: true }; }
      b.zenVoiceStopRecording();
    } catch (e) { return { ok: false, message: String(e) }; }
    return { ok: true };
  };

  /* شروع تشخیص گفتار دستگاه — partialها با speechPartial می‌آیند */
  V.startDeviceSpeech = function () {
    var b = bridgeReady("DEVICE_SPEECH_RECOGNIZER");
    if (!b) {
      return Promise.resolve({ ok: false, noBridge: true, message: "سرویس تشخیص گفتار دستگاه در دسترس نیست — روش ضبط را به «ضبط صدا و ارسال به مدل» تغییر دهید یا از ورود متنی استفاده کنید." });
    }
    return ensureMicPermission().then(function (granted) {
      if (!granted) return { ok: false, message: "مجوز میکروفون داده نشده است" };
      var avail = true;
      try { if (typeof b.zenSpeechIsAvailable === "function") avail = b.zenSpeechIsAvailable() === true; } catch (e) {}
      if (!avail) {
        return { ok: false, noService: true, message: "سرویس گفتار روی این گوشی نصب نیست — روش ضبط را به «ضبط صدا و ارسال به مدل» تغییر دهید." };
      }
      var res = b.zenSpeechStart();
      if (res === true) { bridgeState.speaking = true; bridgeState.partial = ""; fire({ type: "speechStart" }); return { ok: true }; }
      return { ok: false, message: "شروع تشخیص گفتار ناموفق بود" };
    });
  };
  V.stopDeviceSpeech = function () {
    var b = bridgeReady("DEVICE_SPEECH_RECOGNIZER");
    try { if (b && typeof b.zenSpeechStop === "function") b.zenSpeechStop(); } catch (e) {}
    bridgeState.speaking = false;
    return { ok: true };
  };

  /* نقاط ورود بومی به JS — از Java با evaluateJavascript صدا زده می‌شود */
  var bridgeHandlers = [];
  V.addBridgeHandler = function (fn) { bridgeHandlers.push(fn); return function () { var i = bridgeHandlers.indexOf(fn); if (i >= 0) bridgeHandlers.splice(i, 1); }; };
  function dispatchBridge(ev) {
    for (var i = 0; i < bridgeHandlers.length; i++) { try { bridgeHandlers[i](ev); } catch (e) {} }
    fire({ type: "bridge", event: ev });
  }

  var audioWaiter = null;
  /* نقطهٔ ورود بومی به JS — از Java با evaluateJavascript فراخوانی می‌شود؛
     ورودی می‌تواند رشتهٔ JSON یا خود آبجکت باشد (پل بومی آبجکت literal می‌فرستد) */
  global.zenVoiceBridgeEvent = function (jsonText) {
    var ev = null;
    try { ev = (typeof jsonText === "string") ? JSON.parse(jsonText) : jsonText; } catch (e) { return; }
    if (!ev || !ev.type) return;
    if (ev.type === "micLevel") {
      bridgeState.micLevel = Math.max(0, Math.min(1, Number(ev.level) || 0));
      bridgeState.elapsed = Number(ev.seconds) || 0;
      bridgeState.lastSource = ev.source || bridgeState.lastSource;
    } else if (ev.type === "micPcm") {
      bridgeState.recording = false;
      bridgeState.micLevel = 0;
      var secs = Number(ev.seconds) || 0;
      var pcmB64 = String(ev.base64 || "");
      if (audioWaiter) { var w = audioWaiter; audioWaiter = null; w({ ok: true, seconds: secs, pcmBase64: pcmB64 });
        dispatchBridge({ type: "micReady", seconds: secs, source: ev.source || "" });
      } else if (secs < MIN_VALID_SECONDS) {
        dispatchBridge({ type: "micError", message: "صدایی ضبط نشد — دوباره و کمی طولانی‌تر بگویید" });
      } else {
        /* بدون waiter (مثلاً توقف خودکار بومی) — داده همراه رویداد می‌آید */
        dispatchBridge({ type: "micReady", seconds: secs, source: ev.source || "", pcmBase64: pcmB64 });
      }
    } else if (ev.type === "micError") {
      bridgeState.recording = false;
      if (audioWaiter) { var w2 = audioWaiter; audioWaiter = null; w2({ ok: false, message: ev.message || "خطا در ضبط صدا" }); }
      dispatchBridge({ type: "micError", message: ev.message || "خطا در ضبط صدا" });
    } else if (ev.type === "speechPartial") {
      bridgeState.partial = String(ev.text || "");
      dispatchBridge({ type: "speechPartial", text: bridgeState.partial });
    } else if (ev.type === "speechFinal") {
      bridgeState.speaking = false;
      var text = String(ev.text || "").trim() || bridgeState.partial;
      bridgeState.partial = "";
      dispatchBridge({ type: "speechFinal", text: text });
    } else if (ev.type === "speechError") {
      bridgeState.speaking = false;
      dispatchBridge({ type: "speechError", code: ev.code, message: ev.message || "خطا در تشخیص گفتار" });
    } else if (ev.type === "permission") {
      var granted = ev.granted === true;
      while (permissionWaiters.length) {
        var w3 = permissionWaiters.shift();
        try { w3({ granted: granted }); } catch (e) {}
      }
      dispatchBridge({ type: "permission", granted: granted });
    }
  };

  /* ضبط → WAV base64 آمادهٔ مدل */
  V.recordCommandAudio = function () {
    return V.startMicRecording().then(function (st) {
      if (!st.ok) return st;
      return new Promise(function (resolve) {
        audioWaiter = function (r) { resolve(r); };
      });
    });
  };

  /* ============================================================
     §9  رابط کاربری — BottomSheet فرمان صوتی (هم‌طراز پوستهٔ Zen)
     ============================================================ */
  function initUi() {
    if (typeof document === "undefined") return;
    var doc = document;
    if (doc.getElementById("zen-voice-style")) return;

    var style = doc.createElement("style");
    style.id = "zen-voice-style";
    style.textContent = [
      ".zv-overlay{position:fixed;inset:0;background:rgba(9,14,26,.55);z-index:99990;display:flex;align-items:flex-end;justify-content:center;backdrop-filter:blur(2px)}",
      ".zv-sheet{width:100%;max-width:560px;max-height:94vh;overflow-y:auto;background:var(--background,#ffffff);color:var(--foreground,#0f172a);border-radius:20px 20px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.28);padding:14px 16px 18px;direction:rtl;font-family:inherit;-webkit-overflow-scrolling:touch}",
      ".zv-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}",
      ".zv-title{font-weight:800;font-size:16px;flex:1}",
      ".zv-pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;padding:4px 9px;border-radius:999px;background:var(--muted,#f1f5f9);color:var(--muted-foreground,#475569);white-space:nowrap;max-width:52%;overflow:hidden;text-overflow:ellipsis}",
      ".zv-dot{width:7px;height:7px;border-radius:50%;background:#22c55e;flex:none}",
      ".zv-dot.off{background:#94a3b8}.zv-dot.err{background:#ef4444}",
      ".zv-icon-btn{border:none;background:var(--muted,#f1f5f9);color:inherit;border-radius:10px;width:34px;height:34px;display:flex;align-items:center;justify-content:center;cursor:pointer;font-size:16px;flex:none}",
      ".zv-viz{display:flex;flex-direction:column;align-items:center;gap:8px;padding:8px 0 2px}",
      ".zv-canvas{width:132px;height:132px}",
      ".zv-hint{font-size:12px;color:var(--muted-foreground,#64748b);text-align:center;min-height:16px}",
      ".zv-partial{width:100%;min-height:38px;font-size:13px;line-height:1.7;text-align:center;color:var(--foreground,#0f172a);background:var(--muted,#f8fafc);border:1px dashed var(--border,#e2e8f0);border-radius:12px;padding:8px 10px;display:none}",
      ".zv-status{font-size:12px;color:var(--muted-foreground,#64748b);text-align:center;min-height:18px;margin:2px 0}",
      ".zv-mic{width:74px;height:74px;border-radius:50%;border:none;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#fff;background:#2563eb;box-shadow:0 6px 18px rgba(37,99,235,.4);transition:transform .12s ease,box-shadow .2s}",
      ".zv-mic:active{transform:scale(.95)}",
      ".zv-mic.listening{background:#ef4444;box-shadow:0 0 0 10px rgba(239,68,68,.14),0 6px 18px rgba(239,68,68,.4);animation:zv-pulse 1.4s ease-in-out infinite}",
      ".zv-mic.processing{background:#64748b;opacity:.85;pointer-events:none}",
      "@keyframes zv-pulse{0%,100%{box-shadow:0 0 0 8px rgba(239,68,68,.12)}50%{box-shadow:0 0 0 16px rgba(239,68,68,.05)}}",
      ".zv-cards{display:flex;flex-direction:column;gap:10px;margin-top:10px}",
      ".zv-card{border:1px solid var(--border,#e2e8f0);border-radius:14px;padding:10px 12px;font-size:12.5px;line-height:1.9;background:var(--card,#fff)}",
      ".zv-card .zv-card-title{font-weight:800;font-size:13px;margin-bottom:4px;display:flex;gap:6px;align-items:center}",
      ".zv-card.info{border-color:#bfdbfe}.zv-card.info .zv-card-title{color:#1d4ed8}",
      ".zv-card.ok{border-color:#86efac;background:#f0fdf4}.zv-card.ok .zv-card-title{color:#15803d}",
      ".zv-card.warn{border-color:#fcd34d;background:#fffbeb}.zv-card.warn .zv-card-title{color:#b45309}",
      ".zv-card.err{border-color:#fecaca;background:#fef2f2}.zv-card.err .zv-card-title{color:#b91c1c}",
      ".zv-row{display:flex;justify-content:space-between;gap:10px}",
      ".zv-row .zv-k{color:var(--muted-foreground,#64748b);flex:none}",
      ".zv-row .zv-v{font-weight:600;text-align:left;word-break:break-word}",
      ".zv-btns{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}",
      ".zv-btn{flex:1;min-width:130px;border:none;border-radius:12px;padding:11px 12px;font-size:13px;font-weight:700;cursor:pointer}",
      ".zv-btn.primary{background:#16a34a;color:#fff;box-shadow:0 4px 12px rgba(22,163,74,.3)}",
      ".zv-btn.ghost{background:var(--muted,#f1f5f9);color:var(--foreground,#0f172a)}",
      ".zv-btn.blue{background:#2563eb;color:#fff}",
      ".zv-btn:disabled{opacity:.55;pointer-events:none}",
      ".zv-settings{display:none;border:1px solid var(--border,#e2e8f0);border-radius:14px;padding:10px 12px;margin-bottom:10px;font-size:12px}",
      ".zv-settings.open{display:block}",
      ".zv-set-title{font-weight:800;font-size:12px;margin:8px 0 6px;color:var(--muted-foreground,#475569)}",
      ".zv-seg{display:flex;flex-direction:column;gap:6px}",
      ".zv-seg-btn{border:1px solid var(--border,#e2e8f0);background:var(--card,#fff);color:inherit;border-radius:10px;padding:8px 10px;text-align:right;font-size:12px;cursor:pointer;line-height:1.7}",
      ".zv-seg-btn.sel{border-color:#2563eb;background:#eff6ff;font-weight:700}",
      ".zv-inputrow{display:flex;gap:8px;margin-top:12px}",
      ".zv-input{flex:1;border:1px solid var(--border,#e2e8f0);border-radius:12px;padding:11px 12px;font-size:13px;font-family:inherit;background:var(--card,#fff);color:inherit;direction:rtl}",
      ".zv-send{border:none;border-radius:12px;background:#2563eb;color:#fff;padding:0 16px;font-weight:700;cursor:pointer;font-size:13px}",
      ".zv-toolslog{font-size:11px;color:var(--muted-foreground,#64748b);margin-top:6px;min-height:14px;text-align:center}"
    ].join("\n");
    doc.head.appendChild(style);

    var ov = doc.createElement("div");
    ov.className = "zv-overlay";
    ov.style.display = "none";
    ov.id = "zen-voice-overlay";

    var sheet = doc.createElement("div");
    sheet.className = "zv-sheet";
    sheet.dir = "rtl";

    /* ---------- سربرگ: عنوان + وضعیت اتصال/مدل + تنظیمات ---------- */
    var head = doc.createElement("div");
    head.className = "zv-head";
    var title = doc.createElement("div");
    title.className = "zv-title";
    title.textContent = "فرمان صوتی سریع";
    var pill = doc.createElement("div");
    pill.className = "zv-pill";
    var dot = doc.createElement("span");
    dot.className = "zv-dot";
    var pillText = doc.createElement("span");
    pill.appendChild(dot);
    pill.appendChild(pillText);
    var gear = doc.createElement("button");
    gear.className = "zv-icon-btn";
    gear.type = "button";
    gear.title = "تنظیمات فرمان صوتی";
    gear.textContent = "⚙";
    var closeBtn = doc.createElement("button");
    closeBtn.className = "zv-icon-btn";
    closeBtn.type = "button";
    closeBtn.title = "بستن";
    closeBtn.textContent = "✕";
    head.appendChild(title);
    head.appendChild(pill);
    head.appendChild(gear);
    head.appendChild(closeBtn);

    /* ---------- تنظیمات (روش ضبط / حالت تایید مالی / محدوده) ---------- */
    var settingsBox = doc.createElement("div");
    settingsBox.className = "zv-settings";

    function segGroup(title2, options, getKey, setKey) {
      var t = doc.createElement("div");
      t.className = "zv-set-title";
      t.textContent = title2;
      settingsBox.appendChild(t);
      var seg = doc.createElement("div");
      seg.className = "zv-seg";
      var buttons = [];
      function refresh() {
        var cur = V.getSettings()[getKey()];
        buttons.forEach(function (b) { b.classList.toggle("sel", b.getAttribute("data-val") === cur); });
      }
      options.forEach(function (op) {
        var b = doc.createElement("button");
        b.type = "button";
        b.className = "zv-seg-btn";
        b.setAttribute("data-val", op.value);
        b.textContent = op.label;
        b.addEventListener("click", function () {
          var r = V.updateSettings((function (k, v) { var p = {}; p[k] = v; return p; })(setKey(), op.value));
          if (r.ok) refresh();
        });
        seg.appendChild(b);
        buttons.push(b);
      });
      settingsBox.appendChild(seg);
      refresh();
      return refresh;
    }

    var methodOpts = [
      { value: "GEMINI_AUDIO_HTTP", label: "ضبط صدا و ارسال به مدل (پیش‌فرض) — بالاترین دقت برای فارسی و نام کالاها" },
      { value: "DEVICE_SPEECH_RECOGNIZER", label: "تبدیل گفتار به متن روی خود گوشی — سریع‌تر، نیازمند سرویس گفتار" }
    ];
    var commitOpts = [
      { value: "PREVIEW_BEFORE_COMMIT", label: "پیش‌نمایش و تایید قبل از ثبت نهایی (امن — پیشنهادی)" },
      { value: "AUTO_COMMIT", label: "ثبت مستقیم و فوری (سریع — بدون پیش‌نمایش)" }
    ];
    var scopeOpts = [
      { value: "ALL", label: "همه عملیات" },
      { value: "READ_ONLY", label: "فقط استعلام و گزارش — بدون تغییر" },
      { value: "INVOICES_ONLY", label: "فقط فاکتور فروش/خرید" },
      { value: "STORE_PRICE_ONLY", label: "فقط انبار و قیمت" }
    ];
    segGroup("روش دریافت صدا", methodOpts, function () { return "method"; }, function () { return "method"; });
    segGroup("حالت ثبت مالی", commitOpts, function () { return "commitMode"; }, function () { return "commitMode"; });
    segGroup("محدودهٔ مجاز دستورها", scopeOpts, function () { return "taskScope"; }, function () { return "taskScope"; });

    /* ---------- ویزوالایزر دایره‌ای + دکمهٔ بزرگ + متن لحظه‌ای ---------- */
    var viz = doc.createElement("div");
    viz.className = "zv-viz";
    var canvas = doc.createElement("canvas");
    canvas.className = "zv-canvas";
    canvas.width = 264; canvas.height = 264;
    var hint = doc.createElement("div");
    hint.className = "zv-hint";
    hint.textContent = "دکمه را بزنید و دستور را بگویید";
    var partial = doc.createElement("div");
    partial.className = "zv-partial";
    var mic = doc.createElement("button");
    mic.className = "zv-mic";
    mic.type = "button";
    mic.title = "شروع/توقف";
    mic.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><path d="M12 18v4"/><path d="M8 22h8"/></svg>';
    viz.appendChild(canvas);
    viz.appendChild(mic);
    viz.appendChild(partial);
    viz.appendChild(hint);

    var status = doc.createElement("div");
    status.className = "zv-status";
    var toolsLog = doc.createElement("div");
    toolsLog.className = "zv-toolslog";

    /* ---------- کارت‌های نتیجه ---------- */
    var cards = doc.createElement("div");
    cards.className = "zv-cards";

    /* ---------- ورود متن جایگزین ---------- */
    var inputRow = doc.createElement("div");
    inputRow.className = "zv-inputrow";
    var input = doc.createElement("input");
    input.className = "zv-input";
    input.type = "text";
    input.placeholder = "یا دستور را تایپ کنید… مثلاً: موجودی چای خاور را نشان بده";
    var send = doc.createElement("button");
    send.className = "zv-send";
    send.type = "button";
    send.textContent = "ارسال";
    inputRow.appendChild(input);
    inputRow.appendChild(send);

    sheet.appendChild(settingsBox);
    sheet.appendChild(head);
    sheet.appendChild(viz);
    sheet.appendChild(status);
    sheet.appendChild(toolsLog);
    sheet.appendChild(cards);
    sheet.appendChild(inputRow);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);

    /* ---------- وضعیت و ویزوالایزر ---------- */
    var uiState = { phase: "idle" }; /* idle | listening | processing */

    function refreshPill() {
      var ai = global.ZenAI;
      var s = ai && typeof ai.getState === "function" ? ai.getState() : null;
      if (!s) { dot.className = "zv-dot off"; pillText.textContent = "ZenAI بارگیری نشده"; return; }
      var hasKey = s.hasKey === true;
      var mode = s.mode === "PROXY" ? "پروکسی" : "مستقیم";
      dot.className = "zv-dot" + (hasKey ? "" : " off");
      pillText.textContent = (hasKey ? "متصل" : "بدون کلید") + " — " + mode + " — " + (s.model || "");
    }
    function refreshHint() {
      var s = V.getSettings();
      if (uiState.phase === "listening") {
        hint.textContent = s.method === "DEVICE_SPEECH_RECOGNIZER"
          ? "در حال شنیدن (تبدیل روی گوشی)… دوباره لمس کنید تا بندازید"
          : "در حال ضبط… دوباره لمس کنید تا ارسال شود (سقف " + s.maxSeconds + " ثانیه)";
      } else if (uiState.phase === "processing") {
        hint.textContent = "در حال پردازش دستور…";
      } else {
        hint.textContent = "دکمه را بزنید و دستور را بگویید — روش فعلی: " + (s.method === "DEVICE_SPEECH_RECOGNIZER" ? "گفتار روی گوشی" : "ضبط و ارسال به مدل");
      }
    }

    var rafId = 0;
    function draw() {
      var ctx = canvas.getContext && canvas.getContext("2d");
      if (ctx) {
        var w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2;
        ctx.clearRect(0, 0, w, h);
        var lvl = uiState.phase === "listening" ? bridgeState.micLevel : 0;
        var base = 46 + lvl * 40;
        var t = (Date.now() % 1600) / 1600;
        var ripple = uiState.phase === "listening" ? (12 + 26 * (1 - t)) * (0.35 + lvl) : 0;
        ctx.lineWidth = 3;
        if (ripple > 0) {
          ctx.beginPath();
          ctx.arc(cx, cy, base + ripple, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(239,68,68," + (0.34 * (1 - t) * (0.3 + lvl)).toFixed(3) + ")";
          ctx.stroke();
        }
        var g = ctx.createRadialGradient(cx, cy, 8, cx, cy, base + 6);
        var listening = uiState.phase === "listening";
        g.addColorStop(0, listening ? "rgba(239,68,68,.85)" : "rgba(37,99,235,.8)");
        g.addColorStop(1, listening ? "rgba(239,68,68,.12)" : "rgba(37,99,235,.08)");
        ctx.beginPath();
        ctx.arc(cx, cy, base + lvl * 14, 0, Math.PI * 2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy, base + 6, 0, Math.PI * 2);
        ctx.strokeStyle = listening ? "rgba(239,68,68,.7)" : "rgba(37,99,235,.55)";
        ctx.stroke();
        ctx.fillStyle = listening ? "#ef4444" : "#2563eb";
        ctx.font = "700 30px Vazirmatn, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (uiState.phase === "listening" && bridgeState.elapsed > 0) {
          ctx.fillText(Math.floor(bridgeState.elapsed) + "s", cx, cy);
        } else {
          ctx.fillText("🎙", cx, cy);
        }
      }
      rafId = (ov && ov.style.display === "none") ? 0 : requestAnimationFrame(draw); /* حلقه فقط وقتی پنجرهٔ صوتی باز است */
    }
    rafId = requestAnimationFrame(draw);

    function setPhase(p) {
      uiState.phase = p;
      mic.classList.toggle("listening", p === "listening");
      mic.classList.toggle("processing", p === "processing");
      partial.style.display = (p === "listening" && V.getSettings().method === "DEVICE_SPEECH_RECOGNIZER") ? "block" : "none";
      refreshHint();
    }

    /* ---------- اجرای دستور متن/صوت ---------- */
    function showStatus(msg) { status.textContent = msg || ""; }

    function addCard(cls, title2, rows, buttons) {
      var card = doc.createElement("div");
      card.className = "zv-card " + (cls || "info");
      var t = doc.createElement("div");
      t.className = "zv-card-title";
      t.textContent = title2;
      card.appendChild(t);
      (rows || []).forEach(function (r) {
        var row = doc.createElement("div");
        row.className = "zv-row";
        var k = doc.createElement("span");
        k.className = "zv-k";
        k.textContent = r.label;
        var v = doc.createElement("span");
        v.className = "zv-v";
        v.textContent = r.value;
        row.appendChild(k);
        row.appendChild(v);
        card.appendChild(row);
      });
      if (buttons && buttons.length) {
        var bar = doc.createElement("div");
        bar.className = "zv-btns";
        buttons.forEach(function (b) {
          var btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "zv-btn " + (b.cls || "ghost");
          btn.textContent = b.label;
          btn.addEventListener("click", function () { b.onClick(btn); });
          bar.appendChild(btn);
        });
        card.appendChild(bar);
      }
      cards.appendChild(card);
      cards.scrollTop = cards.scrollHeight;
      return card;
    }

    function navigate(label) {
      try {
        if (typeof window.zenRun === "function") { window.zenRun(label); return; }
      } catch (e) {}
      try { if (typeof window.toast === "function") window.toast("برای مشاهده به بخش «" + label + "» بروید"); } catch (e) {}
    }

    function renderPending(draft) {
      var btns = [
        {
          label: "ویرایش دستی", cls: "ghost",
          onClick: function () {
            if (typeof window !== "undefined" && typeof window.zenOpenDraftEditor === "function") {
              window.zenOpenDraftEditor(draft.id);
              return;
            }
            showStatus("ویرایشگر پیش‌نویس بارگیری نشده است — صفحه را بروزرسانی کنید");
          }
        },
        {
          label: "تایید و ثبت نهایی در سیستم", cls: "primary",
          onClick: function (btn) {
            btn.disabled = true;
            showStatus("در حال ثبت نهایی…");
            V.Pending.confirm(draft.id).then(function (res) {
              if (!res || !res.ok) {
                btn.disabled = false;
                showStatus("");
                addCard("err", "ثبت ناموفق", [{ label: "دلیل", value: (res && res.message) || "نامشخص" }], null);
                return;
              }
              showStatus("ثبت شد");
            });
          }
        },
        {
          label: "لغو", cls: "ghost",
          onClick: function (btn) {
            btn.disabled = true;
            V.Pending.cancel(draft.id);
            showStatus("پیش‌نویس لغو شد");
            btn.closest(".zv-card").style.opacity = "0.5";
          }
        }
      ];
      addCard("warn", "پیش‌نویس آمادهٔ ثبت — " + (draft.title || "") + " (برای تغییر کامل موارد، ویرایش دستی را بزنید)", (draft.lines || []).map(function (l) { return { label: l.label, value: l.value }; }), btns);
    }

    function renderCommitted(res) {
      var rows = [];
      if (res.action === "invoice") {
        rows.push({ label: "فاکتور", value: res.kindLabel || "" });
        rows.push({ label: "شماره", value: res.invoiceNumber ? String(res.invoiceNumber) : "—" });
        rows.push({ label: "طرف‌حساب", value: res.person || "" });
        rows.push({ label: "جمع کل", value: fmtPrice(res.total) + " تومان" });
        rows.push({ label: "تاریخ", value: res.date || "" });
      } else if (res.action === "store") {
        rows.push({ label: "سند", value: res.kindLabel || "" });
        rows.push({ label: "کالا", value: res.product || "" });
        rows.push({ label: "مقدار", value: String(res.count) });
        rows.push({ label: "تاریخ", value: res.date || "" });
      } else if (res.action === "price") {
        rows.push({ label: "کالا", value: res.product || "" });
        rows.push({ label: "قیمت " + (res.priceType || ""), value: fmtPrice(res.oldPrice) + " ← " + fmtPrice(res.newPrice) + " تومان" });
      } else {
        rows.push({ label: "وضعیت", value: res.summary || "ثبت شد" });
      }
      var openLabel = null;
      if (res.action === "invoice") openLabel = (res.kind === "BUY" || res.kind === "BUY_BACK") ? "فاکتورهای خرید" : "فاکتورهای فروش";
      if (res.action === "store") openLabel = (res.kind === "ENTER" || res.kind === "ENTER_BACK") ? "ورود کالا" : "خروج کالا";
      if (res.action === "price") openLabel = "کالاها";
      var btns = [];
      if (openLabel && typeof window.zenRun === "function") {
        btns.push({ label: "باز کردن سند (" + openLabel + ")", cls: "blue", onClick: function () { navigate(openLabel); } });
      }
      addCard("ok", "ثبت شد ✓", rows, btns);
    }

    function renderFinal(text) {
      if (!text) return;
      addCard("info", "پاسخ دستیار", [{ label: "", value: text }], null);
      /* متن پاسخ در کارت تک‌سلولی خواناتر است */
      var last = cards.lastChild;
      if (last) {
        var rowsBox = last.querySelectorAll(".zv-row");
        for (var i = 0; i < rowsBox.length; i++) {
          rowsBox[i].style.display = "block";
          var v = rowsBox[i].querySelector(".zv-v");
          if (v) { v.style.fontWeight = "500"; v.style.whiteSpace = "pre-wrap"; }
        }
      }
    }

    function renderBridgeError(msg, suggestMethod) {
      var rows = [{ label: "پیام", value: msg }];
      var btns = [];
      if (suggestMethod) {
        btns.push({
          label: "تغییر روش به «ضبط و ارسال به مدل»", cls: "blue",
          onClick: function () {
            V.updateSettings({ method: "GEMINI_AUDIO_HTTP" });
            rebuildSettings();
            addCard("info", "روش ضبط تغییر کرد", [{ label: "وضعیت", value: "اکنون دکمهٔ میکروفون را بزنید" }], null);
          }
        });
      }
      addCard("err", "خطا", rows, btns);
    }

    function rebuildSettings() {
      while (settingsBox.firstChild) settingsBox.removeChild(settingsBox.firstChild);
      segGroup("روش دریافت صدا", methodOpts, function () { return "method"; }, function () { return "method"; });
      segGroup("حالت ثبت مالی", commitOpts, function () { return "commitMode"; }, function () { return "commitMode"; });
      segGroup("محدودهٔ مجاز دستورها", scopeOpts, function () { return "taskScope"; }, function () { return "taskScope"; });
    }

    /* ---------- جریان میکروفون/گفتار/متن ---------- */
    function runFromAudio(rec) {
      setPhase("processing");
      showStatus("در حال ارسال صدا به مدل و اجرای دستور…");
      var wav = PURE.pcm16ToWavBase64(rec.pcmBase64, 16000, 1);
      V.runCommand({ audioBase64: wav }).then(handleResult);
    }

    function runFromText(text) {
      setPhase("processing");
      showStatus("در حال اجرای دستور…");
      toolsLog.textContent = "";
      V.runCommand({ text: text }).then(handleResult);
    }

    function handleResult(res) {
      setPhase("idle");
      showStatus("");
      if (!res) { renderBridgeError("پاسخی دریافت نشد"); return; }
      if (!res.ok) {
        addCard("err", "دستور اجرا نشد", [{ label: "دلیل", value: res.message || "نامشخص" }], null);
        return;
      }
      renderFinal(res.text || "");
      if (!res.text) showStatus("پاسخ متنی از مدل دریافت نشد");
    }

    function onMicButton() {
      if (uiState.phase === "processing") return;
      if (uiState.phase === "listening") {
        var s = V.getSettings();
        if (s.method === "DEVICE_SPEECH_RECOGNIZER") {
          V.stopDeviceSpeech();
        } else {
          var b = bridgeReady("GEMINI_AUDIO_HTTP");
          if (!audioWaiter && b) {
            /* هنوز PCM نرسیده — توقف و انتظار برای micPcm */
            var got = { done: false };
            audioWaiter = function (r) { got.done = true; if (r.ok) runFromAudio(r); else { setPhase("idle"); showStatus(""); renderBridgeError(r.message || "ضبط ناموفق"); } };
            V.stopMicRecording(false);
            setTimeout(function () {
              if (!got.done && audioWaiter) { audioWaiter = null; setPhase("idle"); showStatus(""); renderBridgeError("پاسخی از میکروفون دریافت نشد"); }
            }, 2500);
          } else {
            V.stopMicRecording(false);
          }
        }
        return;
      }
      /* شروع */
      cards.innerHTML = "";
      toolsLog.textContent = "";
      setPhase("listening");
      showStatus("");
      var s = V.getSettings();
      if (s.method === "DEVICE_SPEECH_RECOGNIZER") {
        V.startDeviceSpeech().then(function (r) {
          if (!r.ok) { setPhase("idle"); renderBridgeError(r.message, true); }
        });
      } else {
        audioWaiter = null;
        V.startMicRecording().then(function (r) {
          if (!r.ok) { setPhase("idle"); renderBridgeError(r.message, true); return; }
          /* سقف مدت ضبط — auto stop */
          var sec = Number(s.maxSeconds) || V.MAX_RECORD_SECONDS;
          setTimeout(function () {
            if (uiState.phase === "listening" && bridgeState.recording) {
              var waiter = audioWaiter;
              audioWaiter = function (r) { if (r.ok) runFromAudio(r); else { setPhase("idle"); renderBridgeError(r.message || "ضبط ناموفق"); } };
              V.stopMicRecording(false);
              setTimeout(function () {
                if (audioWaiter === waiter) { audioWaiter = null; setPhase("idle"); renderBridgeError("پاسخ ضبط دریافت نشد"); }
              }, 2500);
            }
          }, sec * 1000);
        });
      }
    }

    mic.addEventListener("click", onMicButton);
    send.addEventListener("click", function () {
      var t = String(input.value || "").trim();
      if (!t) return;
      input.value = "";
      runFromText(t);
    });
    input.addEventListener("keydown", function (e) {
      if (e && e.key === "Enter") { e.preventDefault(); send.click(); }
    });
    gear.addEventListener("click", function () {
      /* تنظیمات یکپارچه — همهٔ بخش‌ها در یک پنجرهٔ تب‌دار */
      if (typeof global.zenOpenSettings === "function") {
        try { V.closeVoice(); } catch (e) {}
        global.zenOpenSettings("voice");
        return;
      }
      settingsBox.classList.toggle("open"); /* fallback — اگر پنجرهٔ یکپارچه نبود */
    });
    closeBtn.addEventListener("click", function () { V.closeVoice(); });
    ov.addEventListener("click", function (e) {
      if (e.target === ov) V.closeVoice();
    });

    /* ---------- رویدادهای پل بومی و داخلی ---------- */
    V.addBridgeHandler(function (ev) {
      if (!ev) return;
      if (ev.type === "micLevel") { /* ویزوالایزر از bridgeState می‌خواند */ }
      else if (ev.type === "micReady") {
        /* توقف خودکار بومی بدون waiter — مستقیم اجرا شود */
        if (uiState.phase === "listening" && ev.pcmBase64) runFromAudio({ ok: true, seconds: ev.seconds, pcmBase64: ev.pcmBase64 });
      }
      else if (ev.type === "speechPartial") {
        partial.textContent = ev.text || "";
      } else if (ev.type === "speechFinal") {
        partial.textContent = "";
        if (ev.text) runFromText(ev.text);
      } else if (ev.type === "speechError") {
        setPhase("idle");
        renderBridgeError(ev.message + " — می‌توانید روش ضبط را تغییر دهید یا دستور را تایپ کنید.", true);
      } else if (ev.type === "micError") {
        setPhase("idle");
        showStatus("");
        renderBridgeError(ev.message, false);
      }
    });

    V.subscribe(function (ev) {
      if (!ev) return;
      if (ev.type === "pending") { renderPending(ev.draft); }
      else if (ev.type === "committed") { if (ev.result && ev.result.ok) renderCommitted(ev.result); }
      else if (ev.type === "toolCall") {
        toolsLog.textContent = "اجرای: " + (ev.name || "") + "…";
      } else if (ev.type === "toolResult") {
        if (ev.result && ev.result.preview) toolsLog.textContent = "پیش‌نویس آماده است — منتظر تایید شما";
        else if (ev.result && ev.result.ok) toolsLog.textContent = "انجام شد: " + (ev.name || "");
      } else if (ev.type === "hop") {
        toolsLog.textContent = "گام " + ev.hop + " از " + V.MAX_TOOL_HOPS + (ev.tools && ev.tools.length ? (" — " + ev.tools.join("، ")) : "");
      }
    });

    /* بروزرسانی وضعیت اتصال از ZenAI */
    if (global.ZenAI && typeof global.ZenAI.subscribe === "function") {
      global.ZenAI.subscribe(function () { refreshPill(); });
    }
    refreshPill();
    setPhase("idle");

    V.openVoice = function () {
      ov.style.display = "flex";
      if (!rafId) rafId = requestAnimationFrame(draw); /* راه‌اندازی دوبارهٔ ویزوالایزر */
      refreshPill();
      refreshHint();
      cards.innerHTML = "";
      var s = V.getSettings();
      addCard("info", "راهنمای سریع", [
        { label: "روش ضبط", value: METHOD_LABELS[s.method] },
        { label: "ثبت مالی", value: COMMIT_LABELS[s.commitMode] },
        { label: "محدوده", value: SCOPE_LABELS[s.taskScope] },
        { label: "مثال", value: "«موجودی چای خاور را بگو» — «فاکتور فروش برای احمدی، ده عدد چای دویست هزار تومان، نسیه» — «ثبت کالای جدید پوشک ببی، فروش نود و خرید هفتاد هزار» — «قیمت فروش کالفن را بکن سیصد هزار»" }
      ], null);
    };
    V.closeVoice = function () {
      ov.style.display = "none";
      if (uiState.phase === "listening") {
        var s = V.getSettings();
        if (s.method === "DEVICE_SPEECH_RECOGNIZER") V.stopDeviceSpeech();
        else V.stopMicRecording(true);
        setPhase("idle");
      }
    };
    V.isOpenVoice = function () { return ov.style.display !== "none"; };

    /* نقطهٔ ورود عمومی — هم‌تراز zenOpenScanner در zen-scan.js.
       منوی zen-ui دکمهٔ «فرمان صوتی سریع» را با zenOpenVoice باز می‌کند؛
       بدون این نام‌گذاری، هر بار پیام «ماژول فرمان صوتی بارگیری نشده» نمایش داده می‌شد. */
    global.zenOpenVoice = V.openVoice;

    /* تنظیمات هوش مصنوعی — پس از این ماژول (بارگیری بعد از zen-scan) همهٔ
       ورودی‌های «تنظیمات هوش مصنوعی» به پنجرهٔ یکپارچهٔ تنظیمات (تب هوش مصنوعی
       و اسکن) هدایت می‌شوند تا فقط یک پنجرهٔ تنظیمات در برنامه وجود داشته باشد.
       ورگهٔ پشتیبان: شیت کامل موتور اسکن (zenOpenScanEngineSettings از zen-scan). */
    try {
      if (typeof global.zenOpenAiSettings !== "function" || !global.__zenAiSettingsUnified) {
        global.__zenAiSettingsUnified = 1;
        global.zenOpenAiSettings = function () {
          if (typeof global.zenOpenSettings === "function") { global.zenOpenSettings("ai"); return; }
          if (typeof global.zenOpenScanEngineSettings === "function") global.zenOpenScanEngineSettings();
        };
      }
    } catch (e) {}
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initUi);
    } else {
      initUi();
    }
  }

  global.ZenVoice = V;
  return V;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
