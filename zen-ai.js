/* ============================================================
   ZenAI v1 — لایهٔ جامع ارتباط با هوش مصنوعی (Gemini API)
   معماری ماژولار مستقل از UI — مطابق طراحی استاندارد:
     §1  کلاینت HTTP مرکزی + Connection Pool (۸ اتصال، عمر ۵ دقیقه)
     §2  Secret Store — کلید API با AES-256-GCM (IV ۱۲بایتی، تگ ۱۲۸بیتی، پیشوند v1:)
         در اندروید: Android Keystore از طریق پل بومی؛ در وب: WebCrypto
         با کلید غیرقابل‌استخراج در IndexedDB (بدون fallback ناامن)
     §3  حالت‌های اتصال DIRECT / PROXY + نرمال‌سازی آدرس پایه
         کلید فقط و فقط در هدر x-goog-api-key (هرگز در URL/Query)
     §4  مدیریت مدل‌ها: کاتالوگ پیش‌فرض آفلاین، فیلتر سخت‌گیرانهٔ نسخهٔ ۳+،
         کش نسخه‌دار، بروزرسانی از سرور، بازگشت به پیش‌فرض، Reactive State
     §5  تست واقعی ارتباط (:generateContent — "Reply with OK") با اندازه‌گیری
         دقیق latency و ترجمهٔ کدهای خطا به پیام فارسی
     §6  ساختار Payload استاندارد + پنجرهٔ تاریخچهٔ مکالمه (۱۴ نوبت / ۱۲۰هزار نویسه)
     §7  پایپلاین پیوست‌ها + بودجهٔ حجم (۵ فایل / ۱۸MB / تصویر ۱۲۸۰px JPEG-۸۲)
     §8  استریم SSE خط‌به‌خط + فیلتر تفکر مدل + Retry محدود + لغو + حفظ متن ناتمام
     §9  ماشین وضعیت UI + generateShortJsonText (خروجی JSON قطعی)
     §10 توابع خالی (Pure Functions) مستقل از UI برای تست واحد
   ============================================================ */
(function (global) {
  "use strict";

  var Z = {};
  Z.VERSION = "1.0.0";
  var PURE = {};
  Z.pure = PURE;

  /* ============================================================
     ثابت‌های معماری
     ============================================================ */
  var DIRECT_BASE = "https://generativelanguage.googleapis.com";
  var API_PREFIX = "/v1beta/models";

  var CATALOG_SCHEMA_VERSION = 1;      /* با تغییر قواعد فیلتر افزایش می‌یابد → کش‌های قدیمی خودکار ریست می‌شوند */
  var HISTORY_MAX_TURNS = 14;          /* سقف نوبت‌های ارسالی از تاریخچه */
  var HISTORY_MAX_CHARS = 120000;      /* سقف کل نویسه‌های تاریخچه */
  var HISTORY_TURN_TRUNC = 16000;      /* سقف نویسهٔ هر نوبت قدیمی (آخرین پیام کاربر کامل می‌ماند) */

  var ATTACH_MAX_COUNT = 5;
  var ATTACH_MAX_TOTAL_BYTES = 18 * 1024 * 1024;
  var ATTACH_MAX_PDF_BYTES = 14 * 1024 * 1024;
  var ATTACH_MAX_TEXT_CHARS = 35000;
  var IMAGE_MAX_SIDE = 1280;
  var IMAGE_JPEG_QUALITY = 0.82;
  /* کیفیت بالاتر مخصوص اسکن فاکتور — متن فارسیِ نام کالا در ۱۲۸۰px ناخوانا می‌شد
     و مدل ستون نام را اشتباه می‌نوشت؛ اعداد بولد سالم می‌ماندند. */
  var IMAGE_MAX_SIDE_SCAN = 2048;
  var IMAGE_JPEG_QUALITY_SCAN = 0.92;
  Z.SCAN_IMAGE_PRESETS = { maxSide: IMAGE_MAX_SIDE_SCAN, quality: IMAGE_JPEG_QUALITY_SCAN };

  var CHUNK_THROTTLE_MS = 130;         /* نرخ بروزرسانی UI استریم */
  var RETRY_DELAYS_MS = [1500, 3000];  /* تاخیرهای افزایشی تلاش مجدد */
  var PROXY_502_RETRY_MS = 1500;       /* تلاش مجدد خودکار پس از ۵۰۲ در حالت پروکسی */
  var POOL_MAX_CONNECTIONS = 8;        /* سقف اتصالات همزمان مشترک */
  var POOL_IDLE_TTL_MS = 5 * 60 * 1000;/* عمر مفید نشست اتصال (بازاستفادهٔ سوکت‌های keep-alive) */

  /* پروفایل‌های Timeout — §1
     fetch فازهای connect/write/read را جدا نمی‌کند؛ نگاشت عملی:
       connectMs  = سقف زمانِ دریافت هدر پاسخ
       readMs     = سقف سکوت بین تکه‌های بدنه (Read Timeout واقعی، در استریم per-chunk)
       writeMs    = سقف ارسال بدنه + در سقف کل لحاظ می‌شود
       hardDeadline = connect + write + read                                       */
  var TIMEOUT_PROFILES = {
    stream_direct: { connectMs: 20000, writeMs: 45000, readMs: 45000 },
    stream_proxy:  { connectMs: 25000, writeMs: 60000, readMs: 60000 },
    control:       { connectMs: 20000, writeMs: 20000, readMs: 25000 }
  };

  /* کاتالوگ پیش‌فرض آفلاین — فقط شناسه‌های واقعی و متنی (نسخهٔ ۳ به بالا، متناظر
     با سایت رسمی)؛ مدل پیش‌فرض در صدر و بقیه نزولی. با بروزرسانی از سرور جایگزین می‌شود. */
  var DEFAULT_MODEL = "gemini-3.8-flash";
  var DEFAULT_CATALOG = [
    DEFAULT_MODEL,            /* پیش‌فرض سیستم — مدل فلش عمومی با سهمیهٔ رایگان */
    "gemini-4-neon",
    "gemini-4-hydrogen",
    "gemini-4-carbon",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview"
  ];

  var MODEL_ID_RE = /^gemini-[a-zA-Z0-9._-]{1,70}$/;

  /* مدل‌های پولی/سازمانی، غیرمتنی/رسانه‌ای و منسوخ — تطبیق توکن‌به‌توکن
     روی شناسه و نام نمایشی (§4-بند۳). pro/ultra = پولی؛ live/tts/image/… = رسانه‌ای؛
     argon/learnlm/… = منسوخ. (preview مجاز است — زیررشتهٔ «pro» را ندارد) */
  var BLOCKED_TOKENS = [
    "pro", "ultra", "paid", "enterprise", "billing",
    "image", "imagen", "veo", "video", "audio", "tts", "speech", "transcribe",
    "live", "dialog", "vision", "embedding", "embed", "aqa", "robotics",
    "computer", "research", "customtools", "lyria", "music", "tuning", "tuned",
    /* موارد منسوخ‌شده */
    "argon", "omni", "banana", "learnlm", "antigravity", "deep-research", "native-audio"
  ];

  /* ============================================================
     ابزارهای کمکی عمومی
     ============================================================ */
  function now() { return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }
  function sleep(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  function utf8Encode(s) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
    var out = [], i, c;
    for (i = 0; i < s.length; i++) { c = s.charCodeAt(i); if (c < 128) out.push(c); else out.push.apply(out, unescape(encodeURIComponent(s.charAt(i))).split("").map(function (ch) { return ch.charCodeAt(0) & 0xff; })); }
    return new Uint8Array(out);
  }
  function utf8Decode(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(bytes);
    return decodeURIComponent(escape(String.fromCharCode.apply(null, bytes)));
  }
  function bytesToB64(bytes) {
    /* Base64 بدون شکست خط — تکه‌تکه برای جلوگیری از سرریز پشتهٔ apply */
    var bin = "", CH = 0x8000, i;
    for (i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin);
  }
  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length), i;
    for (i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function isArray(x) { return Object.prototype.toString.call(x) === "[object Array]"; }

  /* برش امن روی مرز کاراکترهای چندبایتی UTF-8 (ناحیهٔ جفت‌های جایگزین UTF-16) */
  function safeSlice(str, maxChars) {
    if (!str || str.length <= maxChars) return String(str || "");
    var cut = maxChars;
    var c = str.charCodeAt(cut - 1);
    if (c >= 0xD800 && c <= 0xDBFF) cut = Math.max(0, cut - 1); /* نیمهٔ اول یک جفت جایگزین را نگه ندار */
    return str.slice(0, cut);
  }
  PURE.safeSlice = safeSlice;

  /* ============================================================
     §3-الف  نرمال‌سازی و اعتبارسنجی آدرس پایهٔ پروکسی (Pure)
     ============================================================ */
  PURE.normalizeBaseUrl = function (raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return { ok: false, url: "", error: "آدرس پایهٔ پروکسی وارد نشده است" };
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) s = "https://" + s;
    var m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^\/?#]+)(.*)$/.exec(s);
    if (!m) return { ok: false, url: "", error: "قالب آدرس پروکسی نامعتبر است" };
    var scheme = m[1].toLowerCase();
    var host = m[2];
    var rest = m[3] || "";
    if (scheme !== "https" && scheme !== "http")
      return { ok: false, url: "", error: "فقط پروتکل https (و http برای localhost) مجاز است" };
    var bareHost = host.replace(/^\[([0-9a-fA-F:]+)\]$/, "$1").toLowerCase();
    var bareNoPort = bareHost.replace(/:\d+$/, "");
    if (scheme === "http" && bareNoPort !== "localhost" && bareNoPort !== "127.0.0.1")
      return { ok: false, url: "", error: "پروتکل http فقط برای localhost مجاز است — برای آدرس عمومی از https استفاده کنید" };
    if (!/^[a-zA-Z0-9._~:-]+$/.test(bareNoPort) && bareNoPort.indexOf(":") < 0 && bareNoPort.indexOf("localhost") !== 0)
      return { ok: false, url: "", error: "نام میزبان پروکسی نامعتبر است" };
    var path = rest.split(/[?#]/)[0].replace(/\/+$/, "");
    /* پاک‌سازی پسوندهای تکراری انتهایی: /v1beta/models ، /v1/models ، /v1beta ، /v1 */
    var guard = 8;
    while (guard-- > 0 && /(\/v1beta|\/v1)(\/models)?$/i.test(path)) {
      path = path.replace(/(\/v1beta|\/v1)(\/models)?$/i, "");
    }
    var url = scheme + "://" + host + path;
    return { ok: true, url: url, error: "" };
  };

  /* مسیرهای استاندارد در هر دو حالت (§3) — پایه بدون اسلش انتهایی فرض می‌شود */
  PURE.buildPaths = function (baseUrl, modelId) {
    var b = String(baseUrl || "").replace(/\/+$/, "");
    var mid = encodeURIComponent(String(modelId || ""));
    return {
      list: b + API_PREFIX + "?pageSize=100",
      generate: b + API_PREFIX + "/" + mid + ":generateContent",
      stream: b + API_PREFIX + "/" + mid + ":streamGenerateContent?alt=sse"
    };
  };

  /* ============================================================
     §4-الف  پارس نسخهٔ مدل، فیلتر سخت‌گیرانه و مرتب‌سازی (Pure)
     ============================================================ */
  PURE.parseModelVersion = function (id) {
    var s = String(id || "").replace(/^models\//, "");
    var m = /^gemini-(\d+)(?:\.(\d+))?(?:\.(\d+))?/i.exec(s);
    if (!m) return null;
    return { major: parseInt(m[1], 10), minor: parseInt(m[2] || "0", 10), patch: parseInt(m[3] || "0", 10) };
  };

  PURE.isBlockedModel = function (id, displayName) {
    /* توکن‌به‌توکن روی شناسه + نام نمایشی؛ جداکننده‌ها: - . _ فاصله */
    var hay = String(id || "") + " " + String(displayName || "");
    var toks = hay.toLowerCase().split(/[^a-zA-Z0-9]+/);
    for (var i = 0; i < BLOCKED_TOKENS.length; i++) {
      var b = BLOCKED_TOKENS[i];
      var bparts = b.split("-");
      for (var t = 0; t < toks.length; t++) {
        if (toks[t] === b) return true;
        /* توکن‌های چندجزئی مثل deep-research به‌صورت دنبالهٔ پیوسته بررسی می‌شوند */
        if (bparts.length > 1) {
          var ok = true, k;
          for (k = 0; k < bparts.length; k++) if (toks[t + k] !== bparts[k]) { ok = false; break; }
          if (ok) return true;
        }
      }
    }
    return false;
  };

  PURE.isAllowedModel = function (m) {
    var id = String((m && m.name) || "").replace(/^models\//, "");
    if (!MODEL_ID_RE.test(id)) return false;
    var v = PURE.parseModelVersion(id);
    if (!v || v.major < 3) return false;                 /* حذف نسل‌های قدیمی */
    var methods = (m && m.supportedGenerationMethods) || [];
    if (isArray(methods) ? methods.indexOf("generateContent") < 0 : true) return false;
    if (PURE.isBlockedModel(id, m && m.displayName)) return false;
    return true;
  };

  PURE.parseModelList = function (serverModels, defaultId) {
    var out = [], seen = {}, rejected = 0, i;
    var list = isArray(serverModels) ? serverModels : [];
    for (i = 0; i < list.length; i++) {
      var m = list[i] || {};
      var id = String(m.name || "").replace(/^models\//, "");
      if (!id || seen[id]) { if (id) rejected++; continue; }
      if (!PURE.isAllowedModel(m)) { rejected++; continue; }
      seen[id] = 1;
      out.push(id);
    }
    var def = String(defaultId || "");
    out.sort(function (a, b) {
      var va = PURE.parseModelVersion(a) || { major: 0, minor: 0, patch: 0 };
      var vb = PURE.parseModelVersion(b) || { major: 0, minor: 0, patch: 0 };
      if (va.major !== vb.major) return vb.major - va.major;
      if (va.minor !== vb.minor) return vb.minor - va.minor;
      if (va.patch !== vb.patch) return vb.patch - va.patch;
      return a > b ? -1 : (a < b ? 1 : 0);              /* نزولی */
    });
    /* مدل پیش‌فرض همیشه در صدر */
    var di = out.indexOf(def);
    if (di > 0) { out.splice(di, 1); out.unshift(def); }
    return { list: out, rejected: rejected };
  };

  /* ============================================================
     §8-الف  پارسر خط‌به‌خط SSE (Pure) — بافر شده، UTF-8، بدون وابستگی به DOM
     داده‌های data: متوالی تا خط خالی جمع می‌شوند؛ کامنت‌ها (:…) و خطوط کنترلی
     (event:/id:/retry:) نادیده گرفته می‌شوند؛ [DONE] توقف است.
     ============================================================ */
  PURE.createSseParser = function (onEvent) {
    var buf = "", dataLines = [];
    function dispatch() {
      if (!dataLines.length) return;
      var data = dataLines.join("\n");
      dataLines = [];
      try { onEvent(data); } catch (e) { /* خطای مصرف‌کننده جریان را نمی‌شکند */ }
    }
    function handleLine(line) {
      if (line.charAt(line.length - 1) === "\r") line = line.slice(0, -1);
      if (line === "") { dispatch(); return; }
      if (line.charAt(0) === ":") return;                 /* کامنت */
      if (/^(event|id|retry)\s*:/i.test(line)) return;    /* خطوط کنترلی */
      if (/^data\s*:/i.test(line)) dataLines.push(line.replace(/^data\s*:/i, "").replace(/^ /, ""));
    }
    return {
      feed: function (chunk) {
        buf += String(chunk);
        var idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          var line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          handleLine(line);
        }
      },
      end: function () {
        /* فلش نهایی: خط آخر بدون newline هم پردازش می‌شود تا هیچ داده‌ای گم نشود */
        if (buf !== "") {
          var rest = buf.split("\n");
          buf = "";
          for (var i = 0; i < rest.length; i++) handleLine(rest[i]);
        }
        dispatch();
      },
      buffered: function () { return buf; }
    };
  };

  /* استخراج متن فقط از Partهایی که thought=true نیستند (§8) */
  PURE.extractStreamText = function (rawData) {
    if (rawData == null) return { text: "", done: false, error: null };
    var s = String(rawData).trim();
    if (s === "[DONE]") return { text: "", done: true, error: null };
    if (!s) return { text: "", done: false, error: null };
    var j = null;
    try { j = JSON.parse(s); } catch (e) { return { text: "", done: false, error: null }; }
    if (j && j.error) return { text: "", done: false, error: j.error };
    var cands = (j && j.candidates) || [];
    var c = cands[0];
    var text = "";
    if (c && c.content && isArray(c.content.parts)) {
      for (var i = 0; i < c.content.parts.length; i++) {
        var p = c.content.parts[i];
        if (p && p.thought === true) continue;   /* فیلتر تفکر داخلی مدل */
        if (p && typeof p.text === "string") text += p.text;
      }
    }
    return { text: text, done: false, error: null, finishReason: (c && c.finishReason) || null };
  };

  /* ============================================================
     §5/§8  طبقه‌بندی خطاها: موقتی (قابل Retry) در برابر قطعی (Pure)
     + ترجمهٔ کدها به پیام روشن فارسی
     ============================================================ */
  var RETRYABLE_STATUS = { 429: 1, 500: 1, 502: 1, 503: 1, 504: 1 };
  var RETRYABLE_CODES = { RESOURCE_EXHAUSTED: 1, UNAVAILABLE: 1, INTERNAL: 1 };

  PURE.isRetryableError = function (status, code, message) {
    var msg = String(message || "");
    if (RETRYABLE_STATUS[status]) return true;
    if (code && RETRYABLE_CODES[String(code).toUpperCase()]) return true;
    if (/high demand|overloaded|server is busy|rate.?limit/i.test(msg)) return true;
    /* خطاهای شبکهٔ موقتی — timeout و قطع ناگهانی سوکت/EOF قابل تلاش مجددند */
    if (/timeout|timed out|socket hang up|network|econnreset|eof|fetch failed/i.test(msg)) return true;
    return false;
  };

  PURE.translateError = function (status, code, message, context) {
    var msg = String(message || "");
    var ctx = context === "proxy" ? "proxy" : "direct";
    var loc = /user location is not supported|not supported for .*region|country .*not supported/i.test(msg);
    var keyInvalid = /api key not valid|api_key_invalid|api key invalid|invalid api key/i.test(msg);
    if (loc)
      return "منطقهٔ جغرافیایی شما برای استفادهٔ مستقیم پشتیبانی نمی‌شود — حالت اتصال را روی «پروکسی واسط» بگذارید و آدرس دروازهٔ شخصی خود را ثبت کنید";
    if (status === 401 || status === 403 || keyInvalid) {
      if (ctx === "proxy")
        return "احراز هویت ناموفق بود (کد " + status + ") — کلید ثبت‌شده نامعتبر است یا کلید محیطی سمت سرور واسط تنظیم نشده است";
      return "کلید API نامعتبر است یا دسترسی به این مدل ندارد (کد " + status + ") — کلید رایگان را از aistudio.google.com/app/apikey بررسی کنید";
    }
    if (status === 404 || code === "NOT_FOUND")
      return "مدل یا مسیر یافت نشد (کد ۴۰۴) — مدل دیگری انتخاب کنید یا فهرست مدل‌ها را بروزرسانی کنید";
    if (status === 413)
      return "حجم درخواست بیش از حد مجاز است (کد ۴۱۳) — تصویر یا فایل را کوچک‌تر کنید";
    if (status === 429 || code === "RESOURCE_EXHAUSTED")
      return "سهمیهٔ درخواست به پایان رسید یا سرور شلوغ است (کد ۴۲۹) — کمی بعد دوباره تلاش کنید";
    if (status === 500 || code === "INTERNAL")
      return "خطای داخلی سرور گوگل (کد ۵۰۰) — دوباره تلاش کنید";
    if (status === 502)
      return "سرور واسط در حال بیدار شدن است (کد ۵۰۲) — تلاش مجدد به‌صورت خودکار انجام شد؛ کمی بعد دوباره امتحان کنید";
    if (status === 503 || code === "UNAVAILABLE")
      return "سرویس موقتاً در دسترس نیست (کد ۵۰۳) — چند لحظه بعد تلاش کنید";
    if (status === 504)
      return "مهلت پاسخ دروازه به پایان رسید (کد ۵۰۴) — دوباره تلاش کنید";
    if (status === 400 || code === "INVALID_ARGUMENT")
      return "درخواست نامعتبر است (کد ۴۰۰) — نام مدل و تنظیمات را بررسی کنید: " + safeSlice(msg, 140);
    if (status === 0 || status == null)
      return "ارتباط شبکه برقرار نشد — اتصال اینترنت، DNS یا گواهی امنیتی (TLS) را بررسی کنید" + (/fetch|network|load failed/i.test(msg) ? "" : ": " + safeSlice(msg, 120)) + (ctx === "direct" ? " — اگر در ایران هستید، اتصال مستقیم به سرورهای گوگل مسدود است؛ در تنظیمات هوش مصنوعی حالت «پروکسی واسط» را انتخاب کنید" : "");
    return "خطای ارتباط با سرور (کد " + status + "): " + safeSlice(msg, 160);
  };

  PURE.mapAbort = function (kind) {
    if (kind === "timeout") return "مهلت درخواست به پایان رسید (Timeout) — سرور کند است یا اینترنت قطع است";
    return "عملیات توسط کاربر لغو شد";
  };

  /* ============================================================
     §6  پنجرهٔ تاریخچهٔ مکالمه + ادغام نوبت‌های هم‌نقش (Pure)
     ============================================================ */
  function partTextLen(p) { return p && typeof p.text === "string" ? p.text.length : 0; }
  function turnTextLen(t) {
    var n = 0, parts = (t && t.parts) || [];
    for (var i = 0; i < parts.length; i++) n += partTextLen(parts[i]);
    return n;
  }
  /* برچسب سبک پیوست — در تاریخچه فقط فراداده نگه داشته می‌شود، نه بایت فایل (§7) */
  function isBadge(p) { return !!p && !!p.zen_badge; }

  PURE.compactHistoryTurn = function (turn) {
    /* جایگزینی inline_data با برچسب سبک (نام، نوع، حجم) برای ذخیرهٔ تاریخچه */
    var role = (turn && turn.role) === "model" ? "model" : "user";
    var parts = [], partsIn = (turn && turn.parts) || [];
    for (var i = 0; i < partsIn.length; i++) {
      var p = partsIn[i];
      if (p && p.inline_data) {
        parts.push({ zen_badge: { name: p.zen_name || "پیوست", mime: p.inline_data.mime_type || "", bytes: Math.round((String(p.inline_data.data || "").length * 3) / 4) } });
        continue;
      }
      if (p && typeof p.text === "string") { parts.push({ text: p.text }); continue; }
      /* functionCall/functionResponse و امضای تفکر باید در تاریخچه بمانند —
         بازپخش Function Calling چندمرحله‌ای بدون آن‌ها خطای ۴۰۰ می‌دهد */
      if (p && (p.functionCall || p.functionResponse || p.function_call || p.function_response || p.thoughtSignature || p.thought_signature)) { parts.push(p); continue; }
      if (p && p.zen_badge) { parts.push({ zen_badge: p.zen_badge }); }
    }
    return { role: role, parts: parts };
  };

  PURE.windowHistory = function (history, lastUserComplete) {
    /* ۱) فقط نوبت‌های معتبر user/model — ۲) ۱۴ نوبت آخر — ۳) بودجهٔ نویسه —
        ۴) ادغام نوبت‌های متوالی هم‌نقش با حفظ پیوست‌ها */
    var turns = [];
    var src = isArray(history) ? history : [];
    for (var i = 0; i < src.length; i++) {
      var t = src[i];
      if (!t || (t.role !== "user" && t.role !== "model")) continue;
      turns.push({ role: t.role, parts: isArray(t.parts) ? t.parts.slice() : [] });
    }
    if (turns.length > HISTORY_MAX_TURNS) turns = turns.slice(turns.length - HISTORY_MAX_TURNS);

    /* بودجهٔ کل: از نو به قدیم می‌شماریم؛ نوبت‌های قدیمیِ بلند بریده می‌شوند؛
       آخرین پیام کاربر همیشه کامل می‌ماند؛ اگر باز هم تنگ بود قدیمی‌ها حذف می‌شوند */
    var total = 0, k;
    for (k = 0; k < turns.length; k++) total += turnTextLen(turns[k]);
    var lastUserIdx = -1;
    for (k = turns.length - 1; k >= 0; k--) if (turns[k].role === "user") { lastUserIdx = k; break; }
    for (k = 0; k < turns.length; k++) {
      if (k === lastUserIdx && lastUserComplete !== false) continue;
      if (turnTextLen(turns[k]) > HISTORY_TURN_TRUNC) {
        var parts = turns[k].parts, acc = 0, newParts = [];
        for (var q = 0; q < parts.length; q++) {
          var p = parts[q];
          if (p && typeof p.text === "string") {
            var remain = HISTORY_TURN_TRUNC - acc;
            if (remain <= 0) { newParts.push({ zen_badge: { name: "متن حذف‌شده", mime: "text", bytes: p.text.length } }); continue; }
            var cut = safeSlice(p.text, remain);
            acc += cut.length;
            newParts.push({ text: cut + (cut.length < p.text.length ? " …[بریده شد]" : "") });
          } else newParts.push(p);
        }
        turns[k].parts = newParts;
      }
    }
    /* total پس از برش از نو جمع می‌شود — مقدار کهنه نوبت‌های مفید را حذف می‌کرد */
    total = 0;
    for (k = 0; k < turns.length; k++) total += turnTextLen(turns[k]);
    while (total > HISTORY_MAX_CHARS && turns.length > 1) {
      total -= turnTextLen(turns[0]);
      turns.shift();
      /* پس از حذف، آخرین کاربر ممکن است جابه‌جا شود — دوباره محاسبه */
      lastUserIdx = -1;
      for (k = turns.length - 1; k >= 0; k--) if (turns[k].role === "user") { lastUserIdx = k; break; }
    }

    /* حذف برچسب‌های سبک از ارسال به سرور + ادغام نوبت‌های متوالی هم‌نقش */
    var merged = [];
    for (k = 0; k < turns.length; k++) {
      var parts2 = [], inParts = turns[k].parts;
      for (var w = 0; w < inParts.length; w++) {
        if (isBadge(inParts[w])) continue;          /* فرادادهٔ سبک به سرور نمی‌رود */
        if (inParts[w] && typeof inParts[w].text === "string" && inParts[w].text === "") continue;
        parts2.push(inParts[w]);
      }
      if (!parts2.length) continue;
      var prev = merged[merged.length - 1];
      if (prev && prev.role === turns[k].role) { prev.parts = prev.parts.concat(parts2); }
      else merged.push({ role: turns[k].role, parts: parts2 });
    }
    return merged;
  };

  /* ============================================================
     §6/§7  ساخت Payload استاندارد (Pure)
     ============================================================ */
  /* نرمال‌سازی ابزارها — اگر اعلامیه‌های تابع به‌صورت تخت پاس داده شده باشند
     (اشیای دارای name/description بدون پوشش رسمی)، به‌صورت
     [{ functionDeclarations: [...] }] درمی‌آیند؛ در غیر این صورت سرور گوگل
     درخواست را با خطای ۴۰۰ «Unknown name 'name' at 'tools[0]'» رد می‌کند.
     فرم رسمی (دارای functionDeclarations یا ابزارهای داخلی) دست‌نخورده می‌ماند. */
  PURE.normalizeToolsPayload = function (tools) {
    var arr = isArray(tools) ? tools : [];
    if (!arr.length) return arr;
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i];
      if (t && (t.functionDeclarations || t.googleSearch || t.codeExecution || t.googleSearchRetrieval)) return arr;
    }
    return [{ functionDeclarations: arr }];
  };

  PURE.buildRequestPayload = function (o) {
    o = o || {};
    /* حالت محتویات خام — Function Calling چندمرحله‌ای (ZenVoice):
       windowing/ادغام اعمال نمی‌شود و ترتیب و محتوای دقیق بخش‌ها
       (thought، thoughtSignature، functionCall و functionResponse)
       عیناً به سرور بازتاب داده می‌شود — الزام مدل‌های جدید (خطای ۴۰۰) */
    if (isArray(o.rawContents) && o.rawContents.length) {
      var gcR = {};
      if (o.temperature != null) gcR.temperature = o.temperature;
      if (o.maxOutputTokens != null) gcR.maxOutputTokens = o.maxOutputTokens;
      if (o.jsonMode) gcR.responseMimeType = "application/json";
      if (o.thinkingLevel) gcR.thinkingConfig = { thinkingLevel: o.thinkingLevel };
      var bodyR = { contents: o.rawContents, generationConfig: gcR };
      if (o.system && String(o.system).trim() !== "")
        bodyR.system_instruction = { parts: [{ text: String(o.system) }] };
      if (isArray(o.tools) && o.tools.length) bodyR.tools = PURE.normalizeToolsPayload(o.tools);
      if (o.toolConfig && typeof o.toolConfig === "object" && !isArray(o.toolConfig)) bodyR.toolConfig = o.toolConfig;
      return bodyR;
    }
    var contents = PURE.windowHistory(o.history || [], true);
    var userParts = [];
    var atts = isArray(o.attachments) ? o.attachments : [];
    for (var i = 0; i < atts.length; i++) {
      var a = atts[i] || {};
      if (a.name) userParts.push({ text: "پیوست " + (i + 1) + ": " + a.name + (a.mime ? " (" + a.mime + ")" : "") });
      userParts.push({ inline_data: { mime_type: a.mime || "application/octet-stream", data: String(a.base64 || "") } });
    }
    if (o.message != null && String(o.message) !== "") userParts.push({ text: String(o.message) });
    if (!userParts.length) userParts.push({ text: "ادامه بده" });
    contents.push({ role: "user", parts: userParts });

    var gc = {};
    if (o.temperature != null) gc.temperature = o.temperature;
    if (o.maxOutputTokens != null) gc.maxOutputTokens = o.maxOutputTokens;
    if (o.jsonMode) gc.responseMimeType = "application/json";
    if (o.thinkingLevel) gc.thinkingConfig = { thinkingLevel: o.thinkingLevel };

    var body = { contents: contents, generationConfig: gc };
    if (o.system && String(o.system).trim() !== "")
      body.system_instruction = { parts: [{ text: String(o.system) }] };
    if (isArray(o.tools) && o.tools.length) body.tools = PURE.normalizeToolsPayload(o.tools);
    if (o.toolConfig && typeof o.toolConfig === "object" && !isArray(o.toolConfig)) body.toolConfig = o.toolConfig;
    return body;
  };

  /* ============================================================
     §7  بودجهٔ پیوست‌ها (Pure) — ۵ فایل / ۱۸MB کل / ۱۴MB هر PDF / ۳۵هزار نویسهٔ متن
     ============================================================ */
  PURE.checkAttachmentBudget = function (items) {
    var arr = isArray(items) ? items : [];
    if (arr.length > ATTACH_MAX_COUNT)
      return { ok: false, error: "حداکثر " + ATTACH_MAX_COUNT + " پیوست در هر پیام مجاز است (" + arr.length + " فایل انتخاب شده)" };
    var total = 0, i;
    for (i = 0; i < arr.length; i++) {
      var a = arr[i] || {};
      var bytes = Number(a.bytes || 0);
      total += bytes;
      if (a.mime === "application/pdf" && bytes > ATTACH_MAX_PDF_BYTES)
        return { ok: false, error: "حجم فایل PDF بیش از حد مجاز است (حداکثر ۱۴ مگابایت): " + (a.name || "") };
      var tc = Number(a.textChars || 0);
      if (tc > ATTACH_MAX_TEXT_CHARS)
        return { ok: false, error: "متن استخراج‌شدهٔ فایل بیش از سقف " + ATTACH_MAX_TEXT_CHARS + " نویسه است: " + (a.name || "") };
    }
    if (total > ATTACH_MAX_TOTAL_BYTES)
      return { ok: false, error: "مجموع حجم پیوست‌ها بیش از سقف ۱۸ مگابایت است (" + Math.round(total / 1048576) + "MB)" };
    return { ok: true, total: total, error: "" };
  };

  /* ============================================================
     §2  Secret Store — AES-256-GCM با پیشوند v1: (IV ۱۲بایتی + تگ ۱۲۸بیتی)
     اولویت: پل بومی Android Keystore → WebCrypto غیرقابل‌استخراج در IndexedDB
     هیچ fallback ناامنی وجود ندارد؛ خطا واقعی برمی‌گردد (Boolean درست).
     ============================================================ */
  var Vault = (function () {
    var LS_BLOB = "zen.vault.blob.v1";          /* مخزن جدا از تنظیمات معمولی */
    var enc = new Promise(function (res) { res(); }); /* صف همگام‌سازی عملیات (اتمیک) */
    function locked(fn) {
      var run = function () { return Promise.resolve().then(fn); };
      var p = enc.then(run, run);
      enc = p.then(function () {}, function () {});
      return p;
    }

    /* ---------- مسیر بومی: Android Keystore از طریق پل ---------- */
    function nativeBridge() {
      var b = global.AndroidBridge;
      if (b && typeof b.zenSecurePut === "function" && typeof b.zenSecureGet === "function" && typeof b.zenSecureDel === "function") return b;
      return null;
    }

    /* ---------- مسیر وب: WebCrypto + IndexedDB (کلید غیرقابل‌استخراج) ---------- */
    var DB_NAME = "zen-vault", DB_STORE = "keys", DB_KEY = "wrap-aes-256-gcm";
    var dbP = null;
    function idb() {
      if (dbP) return dbP;
      dbP = new Promise(function (res, rej) {
        if (!global.indexedDB) { rej(new Error("IndexedDB در دسترس نیست")); return; }
        var rq = global.indexedDB.open(DB_NAME, 1);
        rq.onupgradeneeded = function () { var db = rq.result; if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE); };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { rej(rq.error || new Error("IndexedDB open failed")); };
        rq.onblocked = function () { rej(new Error("IndexedDB blocked")); };
      });
      dbP.catch(function () { dbP = null; });
      return dbP;
    }
    function idbGet(key) {
      return idb().then(function (db) {
        return new Promise(function (res, rej) {
          var tx = db.transaction(DB_STORE, "readonly");
          var rq = tx.objectStore(DB_STORE).get(key);
          rq.onsuccess = function () { res(rq.result); };
          rq.onerror = function () { rej(rq.error || new Error("IndexedDB get failed")); };
        });
      });
    }
    function idbPut(key, val) {
      return idb().then(function (db) {
        return new Promise(function (res, rej) {
          var tx = db.transaction(DB_STORE, "readwrite");
          tx.objectStore(DB_STORE).put(val, key);
          tx.oncomplete = function () { res(true); };
          tx.onerror = function () { rej(tx.error || new Error("IndexedDB put failed")); };
        });
      });
    }
    function subtle() {
      var c = global.crypto && global.crypto.subtle;
      if (!c) throw new Error("WebCrypto در دسترس نیست");
      return c;
    }
    function ensureWrapKey() {
      return idbGet(DB_KEY).then(function (existing) {
        if (existing && existing.algorithm && existing.type === "secret") return existing;
        var key = subtle().generateKey({ name: "AES-GCM", length: 256 }, false /* extractable=false — معادل Keystore در وب */, ["encrypt", "decrypt"]);
        return Promise.resolve(key).then(function (k) { return idbPut(DB_KEY, k).then(function () { return k; }); });
      });
    }
    function webEncrypt(plain) {
      return ensureWrapKey().then(function (key) {
        var iv = global.crypto.getRandomValues(new Uint8Array(12));
        return subtle().encrypt({ name: "AES-GCM", iv: iv, tagLength: 128 }, key, utf8Encode(plain)).then(function (ct) {
          return "v1:" + bytesToB64(iv) + ":" + bytesToB64(new Uint8Array(ct));
        });
      });
    }
    function webDecrypt(blob) {
      var m = /^v1:([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/.exec(String(blob || ""));
      if (!m) throw new Error("قالب مخزن نامعتبر است");
      return ensureWrapKey().then(function (key) {
        return subtle().decrypt({ name: "AES-GCM", iv: b64ToBytes(m[1]), tagLength: 128 }, key, b64ToBytes(m[2]));
      }).then(function (plain) { return utf8Decode(new Uint8Array(plain)); });
    }

    function lsGet() { try { return global.localStorage.getItem(LS_BLOB); } catch (e) { return null; } }
    function lsSet(v) { global.localStorage.setItem(LS_BLOB, v); }
    function lsDel() { global.localStorage.removeItem(LS_BLOB); }
    function verifyBlob() { var b = lsGet(); return typeof b === "string" && b.charAt(0) === "v" && b.indexOf("v1:") === 0; }

    function encryptTo(plain) {
      var nb = nativeBridge();
      if (nb) {
        var ok = false;
        try { ok = nb.zenSecurePut(LS_BLOB, plain) === true; } catch (e) { ok = false; }
        return ok ? Promise.resolve(true) : Promise.reject(new Error("ذخیرهٔ امن بومی (Keystore) ناموفق بود"));
      }
      return webEncrypt(plain).then(function (blob) {
        lsSet(blob);                                   /* نوشتن اتمیک */
        if (!verifyBlob()) { try { lsDel(); } catch (e2) {} throw new Error("صحه‌گذاری نوشتن مخزن ناموفق بود"); }
        return true;
      });
    }
    function decryptFrom() {
      var nb = nativeBridge();
      if (nb) {
        var v = null;
        try { v = nb.zenSecureGet(LS_BLOB); } catch (e) { v = null; }
        return Promise.resolve(v == null || v === "" ? null : String(v));
      }
      var blob = lsGet();
      if (!blob) return Promise.resolve(null);
      return webDecrypt(blob).catch(function (e) {
        /* مخزن غیرقابل رمزگشایی (کلید دستگاه از دست رفته) → پاکسازی صادقانه؛
           هرگز مقدار کاذب برنمی‌گردانیم */
        try { lsDel(); } catch (e2) {}
        warn("مخزن کلید قابل رمزگشایی نبود و پاک شد — کلید را دوباره ثبت کنید: " + (e && e.message ? e.message : e));
        return null;
      });
    }

    function warn(msg) { try { global.console && global.console.warn("[ZenAI] " + msg); } catch (e) {} }

    return {
      has: function () {
        var nb = nativeBridge();
        if (nb) { try { var v = nb.zenSecureGet(LS_BLOB); return Promise.resolve(!!(v && v !== "")); } catch (e) { return Promise.resolve(false); } }
        return Promise.resolve(!!lsGet());
      },
      get: function () {
        return locked(function () { return decryptFrom(); });
      },
      set: function (plain) {
        return locked(function () {
          if (plain == null || String(plain).trim() === "") return Promise.resolve(false);
          return encryptTo(String(plain).trim()).then(function () { return true; }, function (e) { warn(e && e.message); return false; });
        });
      },
      remove: function () {
        return locked(function () {
          var nb = nativeBridge();
          if (nb) {
            try { return Promise.resolve(nb.zenSecureDel(LS_BLOB) === true); } catch (e) { return Promise.resolve(false); }
          }
          try { lsDel(); } catch (e) { return Promise.resolve(false); }
          return Promise.resolve(lsGet() == null);
        });
      },
      init: function () { return Promise.resolve(true); }
    };
  })();
  Z.vault = Vault;

  /* مهاجرت یک‌باره از ذخیرهٔ سادهٔ قدیمی (بدون از دست رفتن کلید کاربر) */
  function readLsJson(k) { try { var v = global.localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function migrateLegacy() {
    return Vault.has().then(function (has) {
      if (has) { purgeLegacy(); return; }
      var old = readLsJson("zen_scan_cloud");
      var key = old && typeof old.key === "string" ? old.key.trim() : "";
      if (!key) { purgeLegacy(); return; }
      return Vault.set(key).then(function (ok) {
        if (ok) {
          /* مدل قدیمی هم منتقل می‌شود اگر با قواعد فعلی سازگار بود */
          var om = String((old && old.model) || "").trim();
          if (om && MODEL_ID_RE.test(om) && PURE.isAllowedModel({ name: "models/" + om, supportedGenerationMethods: ["generateContent"] })) {
            state.model = om; persistSettings();
          }
          warn("کلید از ذخیرهٔ قدیمی به مخزن امن منتقل شد");
          /* پاک‌سازی نسخهٔ قدیمی فقط پس از انتقال موفق — در غیر این صورت
             تنها نسخهٔ کلید کاربر از بین می‌رفت */
          purgeLegacy();
        } else {
          warn("انتقال کلید به مخزن امن ناموفق بود — نسخهٔ قدیمی حفظ شد؛ دوباره تلاش کنید");
        }
      });
    });
  }
  function purgeLegacy() {
    try {
      var c = readLsJson("zen_scan_cloud");
      global.localStorage.removeItem("zen_scan_cloud");
      global.localStorage.removeItem("zen_ai_models");
      if (c && typeof c.model === "string" && !readLsJson("zen.ai.settings.v1")) {
        /* مدل قدیمی بدون کلید — فقط اگر تنظیمات جدید هنوز ساخته نشده */
      }
    } catch (e) {}
  }

  /* ============================================================
     §1  کلاینت HTTP پایه (Singleton) + Pool مشترک
     سوکت/TLS/Thread Pool مرورگر به‌صورت بومی مشترک است؛ این لایه
     سقف ۸ اتصال همزمان، پروفایل‌های Timeout و لغو یکپارچه را اعمال می‌کند.
     ============================================================ */
  var Http = (function () {
    var active = 0, queue = [];
    function acquire() {
      if (active < POOL_MAX_CONNECTIONS) { active++; return Promise.resolve(); }
      return new Promise(function (res) { queue.push(res); });
    }
    function release() {
      active = Math.max(0, active - 1);
      if (queue.length && active < POOL_MAX_CONNECTIONS) { active++; queue.shift()(); }
    }
    function stats() { return { active: active, queued: queue.length, max: POOL_MAX_CONNECTIONS, ttlMs: POOL_IDLE_TTL_MS }; }

    /* خطای داخلی ساختارمند */
    function zenErr(kind, status, code, message) {
      var e = new Error(message || kind);
      e.zenKind = kind;               /* cancel | timeout | network | http */
      e.zenStatus = status || 0;
      e.zenCode = code || "";
      return e;
    }

    /* هسته: fetch با پروفایل Timeout و لغو — خروجی پس از دریافت هدرها می‌آید */
    function open(opts) {
      var profile = TIMEOUT_PROFILES[opts.profile] || TIMEOUT_PROFILES.control;
      var aborter = typeof AbortController !== "undefined" ? new AbortController() : null;
      var abortedBy = "";
      var ext = opts.signal;
      var onExt = null;
      if (ext && aborter) {
        if (ext.aborted) return Promise.reject(zenErr("cancel", 0, "", PURE.mapAbort("cancel")));
        onExt = function () { abortedBy = "cancel"; try { aborter.abort(); } catch (e2) {} };
        ext.addEventListener("abort", onExt);
      }
      var hardTimer = setTimeout(function () { abortedBy = "timeout"; try { aborter.abort(); } catch (e2) {} }, profile.connectMs + profile.writeMs + profile.readMs);
      var headerTimer = setTimeout(function () { abortedBy = "timeout"; try { aborter.abort(); } catch (e2) {} }, profile.connectMs);
      var t0 = now();

      return acquire().then(function () {
        return fetch(opts.url, {
          method: opts.method || "GET",
          headers: opts.headers || {},
          body: opts.body == null ? undefined : opts.body,
          signal: aborter ? aborter.signal : undefined,
          cache: "no-cache"
        }).then(function (res) {
          clearTimeout(headerTimer);
          release();
          return {
            res: res,
            rttMs: Math.round(now() - t0),
            aborter: aborter,
            profile: profile,
            abortedBy: function () { return abortedBy; },
            cleanup: function () { clearTimeout(hardTimer); if (ext && onExt) ext.removeEventListener("abort", onExt); },
            clearHard: function () { clearTimeout(hardTimer); } /* پس از اولین تکهٔ استریم — ددلاین سخت به idle واگذار می‌شود */
          };
        }, function (err) {
          clearTimeout(headerTimer); clearTimeout(hardTimer);
          release();
          if (ext && onExt) try { ext.removeEventListener("abort", onExt); } catch (e3) {}
          if (abortedBy === "cancel" || (err && err.name === "AbortError" && abortedBy === "cancel")) throw zenErr("cancel", 0, "", PURE.mapAbort("cancel"));
          if (err && err.name === "AbortError") throw zenErr("timeout", 0, "", PURE.mapAbort(abortedBy === "timeout" ? "timeout" : "cancel"));
          throw zenErr("network", 0, "", "ارتباط با سرور برقرار نشد — اینترنت، DNS یا گواهی امنیتی را بررسی کنید (" + ((err && err.message) || "network error") + ")");
        });
      }, function (e) { clearTimeout(hardTimer); clearTimeout(headerTimer); throw e; });
    }

    /* خواندن کامل بدنه JSON با سقف Read Timeout */
    function readJson(opened) {
      var profile = opened.profile;
      var idle = setTimeout(function () { try { opened.aborter.abort(); } catch (e2) {} }, profile.readMs);
      return opened.res.text().then(function (txt) {
        clearTimeout(idle); opened.cleanup();
        var j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
        return { text: txt || "", json: j, status: opened.res.status, ok: opened.res.ok, rttMs: opened.rttMs };
      }, function (err) {
        clearTimeout(idle); opened.cleanup();
        if (err && err.name === "AbortError") {
          /* تفکیک «کاربر لغو کرد» از «Timeout واقعی» — هر دو AbortError اند
             ولی اگر لغو کاربر بود، گزارش Timeout پیام گمراه‌کننده می‌دهد */
          var why = "";
          try { why = opened.abortedBy(); } catch (e0) {}
          if (why === "cancel") throw zenErr("cancel", 0, "", PURE.mapAbort("cancel"));
          throw zenErr("timeout", 0, "", PURE.mapAbort("timeout"));
        }
        throw zenErr("network", 0, "", "خواندن پاسخ ناموفق بود: " + ((err && err.message) || err));
      });
    }

    return { open: open, readJson: readJson, stats: stats, zenErr: zenErr };
  })();
  Z.httpStats = Http.stats;

  /* ============================================================
     §3  حالت اتصال، وضعیت Reactive و ماندگاری (بدون هیچ مواد کلیدی)
     ============================================================ */
  var LS_SETTINGS = "zen.ai.settings.v1";
  var LS_CATALOG = "zen.ai.catalog.v1";
  var listeners = [];
  var state = {
    mode: "DIRECT",                /* DIRECT | PROXY */
    proxyUrl: "",
    model: DEFAULT_MODEL,
    hasKey: false,
    list: DEFAULT_CATALOG.slice(),
    listSource: "default",         /* default | server */
    listUpdatedAt: 0,
    test: { status: "idle", model: "", latencyMs: 0, message: "", httpCode: 0 }
  };
  function snapshot() {
    return {
      mode: state.mode, proxyUrl: state.proxyUrl, model: state.model, hasKey: state.hasKey,
      list: state.list.slice(), listSource: state.listSource, listUpdatedAt: state.listUpdatedAt,
      test: { status: state.test.status, model: state.test.model, latencyMs: state.test.latencyMs, message: state.test.message, httpCode: state.test.httpCode },
      defaultModel: DEFAULT_MODEL, catalogSchema: CATALOG_SCHEMA_VERSION
    };
  }
  function emit() {
    var s = snapshot();
    for (var i = 0; i < listeners.length; i++) { try { listeners[i](s); } catch (e) {} }
    try {
      if (typeof global.CustomEvent === "function" && global.dispatchEvent)
        global.dispatchEvent(new CustomEvent("zen-ai-change", { detail: s }));
    } catch (e) {}
  }
  Z.subscribe = function (fn) { listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; };
  Z.getState = snapshot;

  function persistSettings() {
    try {
      global.localStorage.setItem(LS_SETTINGS, JSON.stringify({ v: 1, mode: state.mode, proxyUrl: state.proxyUrl, model: state.model }));
    } catch (e) {}
  }
  function loadSettings() {
    var s = readLsJson(LS_SETTINGS);
    if (!s) return;
    if (s.mode === "DIRECT" || s.mode === "PROXY") state.mode = s.mode;
    if (typeof s.proxyUrl === "string") state.proxyUrl = s.proxyUrl;
    if (typeof s.model === "string" && s.model) state.model = s.model;
  }

  /* لغو تست جاری و ریست وضعیت آن — با هر تغییر کلید/مدل/پروکسی/حالت (§5) */
  var testAbort = null;
  function invalidateTest() {
    if (testAbort) { try { testAbort.abort(); } catch (e) {} testAbort = null; }
    if (state.test.status !== "idle") {
      state.test = { status: "idle", model: "", latencyMs: 0, message: "", httpCode: 0 };
      emit();
    }
  }

  Z.setMode = function (mode) {
    if (mode !== "DIRECT" && mode !== "PROXY") return { ok: false, error: "حالت اتصال نامعتبر است" };
    if (state.mode !== mode) { state.mode = mode; persistSettings(); invalidateTest(); emit(); }
    return { ok: true };
  };
  Z.setProxyUrl = function (raw) {
    var n = PURE.normalizeBaseUrl(raw);
    if (!n.ok) return { ok: false, error: n.error, url: "" };
    var changed = state.proxyUrl !== n.url;
    state.proxyUrl = n.url;
    if (changed) { persistSettings(); invalidateTest(); emit(); }
    return { ok: true, url: n.url };
  };
  Z.setSelectedModel = function (id) {
    var s = String(id || "").trim();
    if (!MODEL_ID_RE.test(s)) return { ok: false, error: "شناسهٔ مدل نامعتبر است" };
    var changed = state.model !== s;
    state.model = s;
    if (changed) { persistSettings(); invalidateTest(); emit(); }
    return { ok: true };
  };
  Z.setKey = function (plain) {
    return Vault.set(plain).then(function (ok) {
      state.hasKey = !!ok;
      if (ok) invalidateTest();
      emit();
      return ok;
    });
  };
  Z.clearKey = function () {
    return Vault.remove().then(function (ok) {
      state.hasKey = false; /* انتساب قبلی بی‌درنگ بازنویسی می‌شد — کد مرده حذف شد */
      invalidateTest(); emit();
      return ok === true;
    });
  };
  Z.getKey = function () { return Vault.get(); };

  /* بررسی آمادگی پیش از ارسال (§4) */
  Z.validateConnectionReady = function () {
    if (state.mode === "DIRECT") {
      return Vault.has().then(function (has) {
        if (!has) return { ok: false, message: "در حالت اتصال مستقیم، ثبت کلید API الزامی است — ابتدا کلید را در تنظیمات ثبت کنید" };
        return { ok: true, message: "آمادهٔ ارسال" };
      });
    }
    var n = PURE.normalizeBaseUrl(state.proxyUrl);
    if (!n.ok) return Promise.resolve({ ok: false, message: "در حالت پروکسی، آدرس پایهٔ معتبر ثبت نشده است — " + (n.error || "") });
    return Promise.resolve({ ok: true, message: "آمادهٔ ارسال" });
  };

  function activeBase() {
    if (state.mode === "DIRECT") return DIRECT_BASE;
    var n = PURE.normalizeBaseUrl(state.proxyUrl);
    return n.ok ? n.url : "";
  }
  function authHeaders(key) {
    /* کلید فقط در هدر x-goog-api-key — هرگز در URL/Query (§3) */
    var h = { "Content-Type": "application/json" };
    if (key) h["x-goog-api-key"] = String(key);
    return h;
  }
  Z.baseInfo = function () {
    return { mode: state.mode, base: activeBase() || "(آدرس پروکسی نامعتبر)", directBase: DIRECT_BASE };
  };

  /* ============================================================
     §4-ب  کش کاتالوگ، بروزرسانی از سرور و بازگشت به پیش‌فرض
     ============================================================ */
  function loadCatalogCache() {
    var c = readLsJson(LS_CATALOG);
    if (c && c.schema === CATALOG_SCHEMA_VERSION && isArray(c.list) && c.list.length) {
      state.list = c.list.filter(function (id) { return MODEL_ID_RE.test(id); });
      state.listSource = c.source === "server" ? "server" : "default";
      state.listUpdatedAt = Number(c.updatedAt) || 0;
      if (state.list.indexOf(state.model) < 0 && state.listSource === "server") state.model = state.list[0] || DEFAULT_MODEL;
    }
    /* کش با نسخهٔ دیگر یا خراب → نادیده گرفته می‌شود (ریست خودکار) */
  }
  function saveCatalogCache(list, source) {
    try {
      global.localStorage.setItem(LS_CATALOG, JSON.stringify({ schema: CATALOG_SCHEMA_VERSION, list: list, source: source, updatedAt: Date.now() }));
    } catch (e) {}
  }
  Z.resetCatalogToDefaults = function () {
    try { global.localStorage.removeItem(LS_CATALOG); } catch (e) {}
    state.list = DEFAULT_CATALOG.slice();
    state.listSource = "default";
    state.listUpdatedAt = 0;
    if (state.list.indexOf(state.model) < 0) state.model = DEFAULT_MODEL;
    persistSettings();
    invalidateTest();
    emit();
    return { ok: true, count: state.list.length };
  };

  function listModelsPage(key, token) {
    var paths = PURE.buildPaths(activeBase(), DEFAULT_MODEL);
    var url = paths.list + (token ? "&pageToken=" + encodeURIComponent(token) : "");
    return Http.open({ url: url, method: "GET", headers: authHeaders(key), profile: "control" })
      .then(function (opened) {
        return Http.readJson(opened).then(function (r) {
          if (!r.ok) {
            var j = r.json || {};
            var e = j.error || {};
            throw Http.zenErr("http", r.status, e.status || e.code || "", e.message || ("HTTP " + r.status));
          }
          return r.json || {};
        });
      });
  }

  Z.refreshAvailableModelsFromApi = function () {
    return Z.validateConnectionReady().then(function (ready) {
      if (!ready.ok) return { ok: false, message: ready.message, count: 0 };
      return Vault.get().then(function (key) {
        var acc = [], token = null, pages = 0;
        function loop() {
          return listModelsPage(key, token).then(function (j) {
            acc = acc.concat(j.models || []);
            token = j.nextPageToken || null;
            pages++;
            if (token && pages < 3) return loop();
          });
        }
        return loop().then(function () {
          var parsed = PURE.parseModelList(acc, DEFAULT_MODEL);
          if (!parsed.list.length) {
            /* اگر خروجی پس از فیلتر خالی بود: فهرست فعلی دست‌نخورده می‌ماند (§4) */
            return { ok: false, message: "هیچ مدل متنیِ سازگار (نسخهٔ ۳ به بالا) در حساب شما یافت نشد — فهرست فعلی بدون تغییر ماند" + (parsed.rejected ? " (" + parsed.rejected + " مورد فیلتر شد)" : ""), count: 0 };
          }
          state.list = parsed.list;
          state.listSource = "server";
          state.listUpdatedAt = Date.now();
          if (state.list.indexOf(state.model) < 0) { state.model = state.list[0]; persistSettings(); }
          saveCatalogCache(parsed.list, "server");
          invalidateTest();
          emit();
          return { ok: true, message: parsed.list.length + " مدل دریافت شد", count: parsed.list.length };
        }).catch(function (e) {
          var msg = e && e.zenKind === "http"
            ? PURE.translateError(e.zenStatus, e.zenCode, e.message, state.mode === "PROXY" ? "proxy" : "direct")
            : (e && e.message ? e.message : String(e));
          if (e && e.zenKind === "timeout") msg = PURE.mapAbort("timeout");
          if (e && e.zenKind === "network") msg = e.message;
          return { ok: false, message: msg, count: 0, httpCode: e ? e.zenStatus : 0 };
        });
      });
    });
  };

  /* ============================================================
     §5  تست واقعی ارتباط — مسیر کامل App → [Proxy] → Model
     ============================================================ */
  Z.cancelConnectionTest = function () {
    if (testAbort) { try { testAbort.abort(); } catch (e) {} testAbort = null; }
    state.test = { status: "idle", model: "", latencyMs: 0, message: "", httpCode: 0 };
    emit();
  };

  Z.testConnection = function (modelId) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    if (testAbort) { try { testAbort.abort(); } catch (e) {} }
    testAbort = ctrl;
    var model = String(modelId || state.model || DEFAULT_MODEL);
    state.test = { status: "testing", model: model, latencyMs: 0, message: "", httpCode: 0 };
    emit();

    function finish(ok, latencyMs, message, httpCode) {
      if (testAbort === ctrl) testAbort = null;
      state.test = { status: ok ? "success" : "error", model: model, latencyMs: latencyMs || 0, message: message || "", httpCode: httpCode || 0 };
      emit();
      return ok
        ? { ok: true, model: model, latencyMs: latencyMs || 0 }
        : { ok: false, model: model, message: message || "خطای ناشناخته", httpCode: httpCode || 0 };
    }

    return Z.validateConnectionReady().then(function (ready) {
      if (!ready.ok) return finish(false, 0, ready.message, 0);
      return Vault.get().then(function (key) {
        var paths = PURE.buildPaths(activeBase(), model);
        var body = {
          contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
          generationConfig: { maxOutputTokens: 4, temperature: 0.0 }
        };
        var ctx = state.mode === "PROXY" ? "proxy" : "direct";
        var attempt502 = 0, dropTemp = false, triedNoTemp = false;
        var t0 = 0;

        function send() {
          t0 = now();
          var b = body;
          if (dropTemp) {
            b = JSON.parse(JSON.stringify(body));
            delete b.generationConfig.temperature;
          }
          return Http.open({
            url: paths.generate, method: "POST",
            headers: authHeaders(key), body: JSON.stringify(b),
            profile: "control", signal: ctrl ? ctrl.signal : undefined
          }).then(function (opened) { return Http.readJson(opened); });
        }

        function loop() {
          return send().then(function (r) {
            var rtt = Math.round(now() - t0);
            if (!r.ok) {
              var j = (r.json && r.json.error) || {};
              var code = j.status || j.code || "";
              var msg = j.message || "";
              /* پروکسی سرد: یک بار خودکار پس از ۱۵۰۰ms تکرار (§5) */
              if (r.status === 502 && ctx === "proxy" && attempt502 === 0) {
                attempt502++;
                return sleep(PROXY_502_RETRY_MS).then(loop);
              }
              /* سازگاری نسل‌های جدید: اگر پارامتر منسوخ رد شد، بدون آن تلاش کن */
              if (r.status === 400 && !triedNoTemp && /temperature/i.test(msg)) {
                triedNoTemp = true; dropTemp = true;
                return loop();
              }
              return finish(false, rtt, PURE.translateError(r.status, code, msg, ctx), r.status);
            }
            var cands = (r.json && r.json.candidates) || [];
            if (!isArray(cands) || cands.length < 1) {
              var block = (r.json && r.json.promptFeedback && r.json.promptFeedback.blockReason) || "";
              return finish(false, rtt, block
                ? "درخواست توسط فیلتر ایمنی رد شد (" + block + ") — پرامپت تست را بررسی کنید"
                : "پاسخ سرور بدون هیچ نامزد (candidate) بود — مدل پاسخ نداد", r.status);
            }
            var txt = "";
            try {
              var parts = (cands[0].content && cands[0].content.parts) || [];
              for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].thought !== true && typeof parts[i].text === "string") txt += parts[i].text;
            } catch (e2) {}
            return finish(true, rtt, txt.trim().slice(0, 40), 0);
          }, function (e) {
            if (e && e.zenKind === "cancel") return finish(false, 0, PURE.mapAbort("cancel"), 0);
            if (e && e.zenKind === "timeout") return finish(false, 0, PURE.mapAbort("timeout"), 0);
            return finish(false, 0, e && e.message ? e.message : String(e), 0);
          });
        }
        return loop();
      });
    });
  };

  /* ============================================================
     §6/§9  درخواست غیر استریم عمومی + خروجی JSON قطعی کوتاه
     ============================================================ */
  Z.generateContent = function (opts) {
    opts = opts || {};
    var model = String(opts.model || state.model || DEFAULT_MODEL);
    var ctx = state.mode === "PROXY" ? "proxy" : "direct";
    return Z.validateConnectionReady().then(function (ready) {
      if (!ready.ok) return { ok: false, message: ready.message, httpCode: 0, model: model };
      return Vault.get().then(function (key) {
        var paths = PURE.buildPaths(activeBase(), model);
        var body = PURE.buildRequestPayload(opts);
        var signal = opts.signal || null;
        var attempt502 = 0, dropTemp = false, triedNoTemp = false;
        var retryCount = 0;
        var t0 = 0;

        function send() {
          t0 = now();
          var b = body;
          if (dropTemp) { b = JSON.parse(JSON.stringify(body)); delete b.generationConfig.temperature; }
          return Http.open({
            url: paths.generate, method: "POST",
            headers: authHeaders(key), body: JSON.stringify(b),
            profile: ctx === "proxy" ? "stream_proxy" : "stream_direct",
            signal: signal
          }).then(function (opened) { return Http.readJson(opened); });
        }
        function loop() {
          return send().then(function (r) {
            if (!r.ok) {
              var j = (r.json && r.json.error) || {};
              var code = j.status || j.code || "";
              var msg = j.message || "";
              if (r.status === 502 && ctx === "proxy" && attempt502 === 0) { attempt502++; return sleep(PROXY_502_RETRY_MS).then(loop); }
              if (r.status === 400 && !triedNoTemp && /temperature/i.test(msg) && body.generationConfig && body.generationConfig.temperature != null) {
                triedNoTemp = true; dropTemp = true; return loop();
              }
              /* خطاهای موقتی سرور (۴۲۹ سهمیه / ۵۰۰‌ها) — با تاخیر افزایشی تا ۲ بار
                 تکرار می‌شود؛ در اسکن چندصفحه‌ای، شکست یک صفحه به‌خاطر ۴۲۹ گذرا
                 نباید کل اسکن را خراب کند (§8) */
              if (RETRYABLE_STATUS[r.status] && retryCount < RETRY_DELAYS_MS.length &&
                  !(signal && signal.aborted) &&
                  (code === "" || PURE.isRetryableError(0, String(code).toUpperCase(), msg))) {
                var delay = RETRY_DELAYS_MS[Math.min(retryCount, RETRY_DELAYS_MS.length - 1)];
                retryCount++;
                return sleep(delay).then(loop);
              }
              return { ok: false, model: model, httpCode: r.status, message: PURE.translateError(r.status, code, msg, ctx) };
            }
            var cands = (r.json && r.json.candidates) || [];
            if (!isArray(cands) || !cands.length) {
              var block = (r.json && r.json.promptFeedback && r.json.promptFeedback.blockReason) || "";
              return { ok: false, model: model, httpCode: r.status, message: block ? "پاسخ مدل توسط فیلتر ایمنی بلاک شد (" + block + ")" : "پاسخ سرور بدون candidate بود" };
            }
            var txt = "";
            var parts = (cands[0].content && cands[0].content.parts) || [];
            for (var i = 0; i < parts.length; i++) {
              var p = parts[i];
              if (p && p.thought !== true && typeof p.text === "string") txt += p.text;
            }
            /* فراخوانی‌های ابزار + بخش‌های خام (ZenVoice Function Calling):
               parts عیناً همان آبجکت‌های پارس‌شدهٔ سرور است — شامل thought:true،
               thoughtSignature/thought_signature و functionCall بدون هیچ دخل‌وتصرفی */
            var fcs = [];
            for (var j = 0; j < parts.length; j++) {
              var pj = parts[j];
              if (pj && pj.functionCall) fcs.push(pj.functionCall);
            }
            return {
              ok: true, model: model, text: txt, finishReason: cands[0].finishReason || "",
              parts: parts, functionCalls: fcs,
              latencyMs: Math.round(now() - t0),
              usage: r.json && r.json.usageMetadata ? r.json.usageMetadata : null
            };
          }, function (e) {
            if (e && e.zenKind === "cancel") return { ok: false, model: model, httpCode: 0, message: PURE.mapAbort("cancel"), cancelled: true };
            if (e && e.zenKind === "timeout") return { ok: false, model: model, httpCode: 0, message: PURE.mapAbort("timeout") };
            return { ok: false, model: model, httpCode: 0, message: e && e.message ? e.message : String(e) };
          });
        }
        return loop();
      });
    });
  };

  /* خروجی JSON قطعی کوتاه — temperature=0، responseMimeType=json، خروجی با parse-check اعتبارسنجی می‌شود */
  Z.generateShortJsonText = function (prompt, opts) {
    opts = opts || {};
    var maxTok = Math.min(2048, Math.max(64, parseInt(opts.maxOutputTokens, 10) || 256)); /* سقف ۵۱۲ JSON چندردیفی را وسط آبجکت می‌برید */
    return Z.generateContent({
      message: String(prompt || ""),
      system: opts.system || "",
      history: opts.history || [],
      jsonMode: true,
      temperature: 0.0,
      maxOutputTokens: maxTok,
      signal: opts.signal
    }).then(function (r) {
      if (!r.ok) return r;
      var txt = String(r.text || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
      /* «JSON قطعی» بدون parse-check معنا ندارد — خروجی نامعتبر ok:false برمی‌گردد */
      try { JSON.parse(txt); } catch (pErr) {
        return { ok: false, text: txt, model: r.model, latencyMs: r.latencyMs, message: "خروجی JSON مدل نامعتبر بود — احتمالاً ناتمام؛ دوباره تلاش کنید" };
      }
      return { ok: true, text: txt, model: r.model, latencyMs: r.latencyMs };
    });
  };

  /* ============================================================
     §8  استریم زندهٔ SSE — Retry محدود، فیلتر تفکر، Throttle، لغو، ناتمام
     ============================================================ */
  var streamAbort = null;   /* Task Manager مستقل از صفحهٔ فعلی — فقط دستور صریح متوقفش می‌کند */
  var streamUserCancelled = false; /* فقط cancelStream ست می‌کند — timeout/خطای جریان «لغو کاربر» نیست */

  Z.cancelStream = function () {
    if (streamAbort) { streamUserCancelled = true; try { streamAbort.abort(); } catch (e) {} return true; }
    return false;
  };
  Z.isStreaming = function () { return !!streamAbort; };

  Z.streamMessage = function (opts) {
    opts = opts || {};
    var model = String(opts.model || state.model || DEFAULT_MODEL);
    var ctx = state.mode === "PROXY" ? "proxy" : "direct";
    var profile = ctx === "proxy" ? "stream_proxy" : "stream_direct";
    var onChunk = typeof opts.onChunk === "function" ? opts.onChunk : null;
    var onRetryStatus = typeof opts.onRetryStatus === "function" ? opts.onRetryStatus : null;
    var totalRetries = RETRY_DELAYS_MS.length;

    return Z.validateConnectionReady().then(function (ready) {
      if (!ready.ok) return { ok: false, finished: false, text: "", message: ready.message, model: model };
      return Vault.get().then(function (key) {
        var paths = PURE.buildPaths(activeBase(), model);
        var body = PURE.buildRequestPayload(opts);
        var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        streamAbort = ctrl;
        streamUserCancelled = false;
        var lastFinishReason = "";

        function headers() {
          var h = authHeaders(key);
          h["Accept"] = "text/event-stream";
          h["Cache-Control"] = "no-cache";
          return h;
        }

        function pump(opened, parser, pstate, resolve) {
          var reader = opened.res.body && opened.res.body.getReader ? opened.res.body.getReader() : null;
          if (!reader) {
            /* WebView قدیمی بدون ReadableStream — یک‌باره کامل خوانده می‌شود */
            return opened.res.text().then(function (txt) {
              opened.cleanup(); /* ددلاین سخت و شنوندهٔ لغو آزاد شوند */
              parser.feed(txt); parser.end();
              resolve(null);
            }, function (err) {
              opened.cleanup();
              if (err && err.name === "AbortError") {
                if (streamUserCancelled) resolve(null);
                else { pstate.abortKind = "timeout"; resolve(null); }
                return;
              }
              pstate.abortKind = "network";
              pstate.abortErr = err && err.message ? err.message : String(err);
              resolve(null);
            });
          }
          var idleTimer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opened.profile.readMs);
          var decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
          function resetIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opened.profile.readMs); }
          function finish() { clearTimeout(idleTimer); opened.cleanup(); }
          var hardCleared = false;
          function read() {
            return reader.read().then(function (chunk) {
              if (chunk.done) { finish(); parser.end(); resolve(null); return; }
              resetIdle();
              /* استریم فعالاً در حال دریافت است — ددلاین سختِ ۱۱۰ثانیه‌ای پاسخ‌های بلند
                 را حتی هنگام دریافت فعال قطع می‌کرد؛ از این‌جا به idle واگذار می‌شود */
              if (!hardCleared) { hardCleared = true; opened.clearHard(); }
              var text = decoder ? decoder.decode(chunk.value, { stream: true }) : utf8Decode(chunk.value);
              parser.feed(text);
              return read();
            }, function (err) {
              finish();
              if (err && err.name === "AbortError") {
                if (streamUserCancelled) resolve(null);
                else { pstate.abortKind = "timeout"; resolve(null); }
                return;
              }
              pstate.abortKind = "network";
              pstate.abortErr = err && err.message ? err.message : String(err);
              resolve(null);
            });
          }
          return read();
        }

        function attempt(attemptNo) {
          /* نکته: receivedAny و partialText متغیرهای بیرونی (scope استریم) هستند
             تا متن جمع‌شده در هر تلاش به لایهٔ بالاتر و خروجی نهایی برسد */
          return new Promise(function (resolve, reject) {
            var pstate = { lastText: "", abortKind: "", abortErr: "", streamError: null, receivedAny: false, lastEmit: 0 };
            var parser = PURE.createSseParser(function (rawData) {
              var ex = PURE.extractStreamText(rawData);
              if (ex.finishReason) lastFinishReason = String(ex.finishReason); /* پایان نیمه‌قطع (SAFETY/RECITATION) گم نشود */
              if (ex.error) { pstate.streamError = ex.error; try { ctrl.abort(); } catch (e) {} return; }
              if (ex.text) {
                pstate.receivedAny = true;
                partialText += ex.text;
                pstate.lastText = partialText;
                /* کنترل نرخ بروزرسانی UI (~۱۳۰ms) برای جلوگیری از فشار رندر (§8) */
                if (onChunk) {
                  var tn = now();
                  if (tn - pstate.lastEmit >= CHUNK_THROTTLE_MS) { pstate.lastEmit = tn; try { onChunk(partialText); } catch (e2) {} }
                }
              }
            });

            var t0 = now();
            Http.open({
              url: paths.stream, method: "POST",
              headers: headers(), body: JSON.stringify(body),
              profile: profile, signal: ctrl ? ctrl.signal : undefined
            }).then(function (opened) {
              if (!opened.res.ok) {
                return Http.readJson(opened).then(function (r) {
                  var j = (r.json && r.json.error) || {};
                  throw Http.zenErr("http", r.status, j.status || j.code || "", j.message || ("HTTP " + r.status));
                });
              }
              return pump(opened, parser, pstate, function () {
                /* ارسال متن نهایی Trim‌شده در پایان استریم (§8) */
                if (onChunk && pstate.lastText) { try { onChunk(String(pstate.lastText).trim()); } catch (e4) {} }
                resolve({
                  receivedAny: receivedAny || pstate.receivedAny,
                  partialText: partialText || pstate.lastText,
                  abortKind: pstate.abortKind,
                  abortErr: pstate.abortErr,
                  streamError: pstate.streamError,
                  rttMs: Math.round(now() - t0)
                });
              });
            }).catch(function (e) {
              reject(e);
            });
          }).then(function (r) {
            receivedAny = r.receivedAny;
            partialText = r.partialText;
            if (streamUserCancelled) return { stop: true, reason: "cancel" };
            if (r.abortKind === "network" || r.abortKind === "timeout") {
              if (receivedAny) return { stop: true, reason: r.abortKind, detail: r.abortErr };
              if (attemptNo < totalRetries) return { retry: true, reason: r.abortKind };
              return { stop: true, reason: r.abortKind, detail: r.abortErr };
            }
            if (r.streamError) {
              var code = r.streamError.status || r.streamError.code || "";
              var msg = r.streamError.message || "";
              if (receivedAny) return { stop: true, reason: "stream-error", detail: msg };
              if (PURE.isRetryableError(0, String(code).toUpperCase(), msg) && attemptNo < totalRetries) return { retry: true, reason: "stream-error" };
              return { stop: true, reason: "stream-error", detail: msg, code: code };
            }
            return { stop: false };
          });
        }

        var receivedAny = false, partialText = "";
        function run(attemptNo) {
          return attempt(attemptNo, receivedAny, partialText).then(function (r) {
            if (r.stop || !r.retry) {
              var finalText = String(partialText || "").trim();
              if (r.reason === "stream-error" && !finalText && r.detail) {
                var code = String(r.code || "").toUpperCase();
                return {
                  ok: false, finished: false, text: "", model: model,
                  message: PURE.translateError(0, code, r.detail, ctx),
                  cancelled: false
                };
              }
              if (r.reason === "network" || r.reason === "timeout") {
                return {
                  ok: !!(finalText && r.reason !== "cancel"), finished: false,
                  text: finalText, model: model, cancelled: false,
                  message: finalText
                    ? "جریان نیمه‌کاره قطع شد — متن دریافت‌شده با برچسب «ناتمام» نگه داشته شد"
                    : (r.reason === "timeout" ? PURE.mapAbort("timeout") : "ارتباط حین استریم قطع شد: " + (r.detail || ""))
                };
              }
              if (r.reason === "cancel") {
                return {
                  ok: !!finalText, finished: false, text: finalText, model: model,
                  cancelled: true,
                  message: finalText ? "عملیات لغو شد — متن دریافت‌شده با برچسب «ناتمام» نگه داشته شد" : PURE.mapAbort("cancel")
                };
              }
              var fr = lastFinishReason || "";
              var complete = !fr || fr === "STOP";
              return {
                ok: true, finished: complete, text: finalText, model: model, cancelled: false,
                finishReason: fr,
                message: complete ? "" : ("پاسخ مدل با " + fr + " نیمه‌قطع شد — ناتمام")
              };
            }
            /* تلاش مجدد — فقط پیش از اولین تکهٔ متنی */
            var delay = RETRY_DELAYS_MS[Math.min(attemptNo, RETRY_DELAYS_MS.length - 1)];
            if (onRetryStatus) { try { onRetryStatus(attemptNo + 1, totalRetries, Math.round(delay / 1000)); } catch (e2) {} }
            return sleep(delay).then(function () { return run(attemptNo + 1); });
          }).catch(function (e) {
            if (e && e.zenKind === "cancel") return { ok: !!partialText.trim(), finished: false, text: partialText.trim(), model: model, cancelled: true, message: PURE.mapAbort("cancel") };
            if (e && e.zenKind === "http") {
              var msg2 = PURE.translateError(e.zenStatus, e.zenCode, e.message, ctx);
              if (!receivedAny && PURE.isRetryableError(e.zenStatus, String(e.zenCode).toUpperCase(), e.message) && attemptNo < totalRetries) {
                var delay2 = RETRY_DELAYS_MS[Math.min(attemptNo, RETRY_DELAYS_MS.length - 1)];
                if (onRetryStatus) { try { onRetryStatus(attemptNo + 1, totalRetries, Math.round(delay2 / 1000)); } catch (e3) {} }
                return sleep(delay2).then(function () { return run(attemptNo + 1); });
              }
              return { ok: false, finished: false, text: partialText.trim(), model: model, message: msg2, httpCode: e.zenStatus };
            }
            if (e && e.zenKind === "timeout") return { ok: false, finished: false, text: partialText.trim(), model: model, message: PURE.mapAbort("timeout") };
            return { ok: false, finished: false, text: partialText.trim(), model: model, message: e && e.message ? e.message : String(e) };
          }).then(function (result) {
            if (streamAbort === ctrl) streamAbort = null;
            return result;
          });
        }
        return run(0);
      });
    });
  };

  /* ============================================================
     §7  آماده‌سازی پیوست‌ها — تصویر، متن/جدول، PDF و صوت با بودجهٔ حجم
     ============================================================ */
  function imageToCanvas(fileOrBlob) {
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(fileOrBlob).then(function (bmp) {
        return { w: bmp.width, h: bmp.height,
          /* dw/dh مقصد الزامی است — کشیدن در اندازهٔ طبیعی با canvas کوچکتر
             یعنی «برش» گوشهٔ تصویر و از دست رفتن ستون نام کالا/ردیف‌های پایین */
          draw: function (c, dw, dh) { c.drawImage(bmp, 0, 0, dw || bmp.width, dh || bmp.height); }, src: bmp };
      });
    }
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(fileOrBlob);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        res({ w: img.naturalWidth, h: img.naturalHeight,
          draw: function (c, dw, dh) { c.drawImage(img, 0, 0, dw || img.naturalWidth, dh || img.naturalHeight); }, src: img });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("تصویر قابل خواندن نبود")); };
      img.src = url;
    });
  }
  Z.prepareImageBlob = function (blob, name, opts) {
    var maxSide = Number(opts && opts.maxSide) || IMAGE_MAX_SIDE;
    var quality = (opts && opts.quality != null) ? Number(opts.quality) : IMAGE_JPEG_QUALITY;
    return imageToCanvas(blob).then(function (im) {
      var scale = Math.min(1, maxSide / Math.max(im.w, im.h));
      var cw = Math.max(1, Math.round(im.w * scale)), ch = Math.max(1, Math.round(im.h * scale));
      var c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      var cx = c.getContext("2d");
      cx.fillStyle = "#ffffff"; cx.fillRect(0, 0, cw, ch);
      cx.imageSmoothingEnabled = true;
      im.draw(cx, cw, ch);
      /* آزادسازی حافظهٔ ImageBitmap پس از کشیدن (کش یکپارچه است) */
      try { if (im.src && typeof im.src.close === "function") im.src.close(); } catch (e0) {}
      return new Promise(function (res, rej) {
        c.toBlob(function (b) {
          if (!b) { rej(new Error("فشرده‌سازی تصویر ناموفق بود")); return; }
          return blobToArrayBuffer(b).then(function (ab) {
            var bytes = new Uint8Array(ab);
            res({ name: name || "تصویر", mime: "image/jpeg", bytes: bytes.length, base64: bytesToB64(bytes), width: cw, height: ch });
          }).catch(rej);
        }, "image/jpeg", quality);
      });
    });
  };
  Z.prepareImageDataUrl = function (dataUrl, name, opts) {
    /* برای اسکن: ورودی dataURL پیش‌پردازش‌شده — پیش‌فرض ۱۲۸۰px/JPEG-۸۲؛
       مسیر اسکن فاکتور با opts={maxSide:2048,quality:0.92} کیفیت بالاتر می‌گیرد */
    var m = /^data:([^;]+);base64,(.*)$/.exec(String(dataUrl || ""));
    if (!m) return Promise.reject(new Error("dataURL نامعتبر است"));
    var bytes = b64ToBytes(m[2]);
    var blob = new Blob([bytes], { type: m[1] });
    return Z.prepareImageBlob(blob, name || "تصویر اسکن", opts);
  };
  function blobToText(blob) {
    /* fallback برای WebView قدیمی‌تر از Chrome 76 — Blob.text وجود ندارد */
    if (blob && typeof blob.text === "function") return blob.text();
    return new Promise(function (res, rej) {
      try {
        var fr = new FileReader();
        fr.onload = function () { res(String(fr.result || "")); };
        fr.onerror = function () { rej(fr.error || new Error("خواندن فایل ناموفق بود")); };
        fr.readAsText(blob);
      } catch (e) { rej(e); }
    });
  }
  function blobToArrayBuffer(blob) {
    if (blob && typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
    return new Promise(function (res, rej) {
      try {
        var fr = new FileReader();
        fr.onload = function () { res(fr.result); };
        fr.onerror = function () { rej(fr.error || new Error("خواندن فایل ناموفق بود")); };
        fr.readAsArrayBuffer(blob);
      } catch (e) { rej(e); }
    });
  }
  function csvToMarkdown(text) {
    var all = String(text || "").split(/\r?\n/).filter(function (l) { return l.trim() !== ""; });
    var lines = all.slice(0, 400);
    /* برش بی‌صدا ممنوع — مدل باید بداند جدول ناقص است وگرنه جمع‌ها را کامل جلوه می‌دهد */
    if (all.length > lines.length) lines.push("…(" + (all.length - lines.length) + " سطر حذف شد)");
    if (!lines.length) return "";
    var rows = lines.map(function (l) { return l.split(/\t|[,;]/).map(function (c) { return String(c).replace(/^\s*"|"\s*$/g, "").replace(/\|/g, "\\|").trim(); }); });
    var head = rows.shift() || [];
    var md = "| " + head.join(" | ") + " |\n| " + head.map(function () { return "---"; }).join(" | ") + " |\n";
    rows.forEach(function (r) { md += "| " + r.join(" | ") + " |\n"; });
    return md;
  }
  Z.prepareTextBlob = function (blob, name) {
    return blobToText(blob).then(function (txt) {
      var isTable = /\.(csv|tsv)$/i.test(String(name || ""));
      var body = isTable ? csvToMarkdown(txt) : txt;
      var cut = safeSlice(body, ATTACH_MAX_TEXT_CHARS);
      if (body.length > ATTACH_MAX_TEXT_CHARS) cut += "\n…[متن از سقف ۳۵هزار نویسه بریده شد]";
      var bytes = utf8Encode(cut);
      return { name: name || "متن", mime: "text/plain", bytes: bytes.length, textChars: cut.length, text: cut };
    });
  };
  Z.prepareBinaryBlob = function (blob, name, mime) {
    return blobToArrayBuffer(blob).then(function (ab) {
      var bytes = new Uint8Array(ab);
      return { name: name || "فایل", mime: mime || blob.type || "application/octet-stream", bytes: bytes.length, base64: bytesToB64(bytes) };
    });
  };
  Z.prepareAttachment = function (file) {
    var name = (file && file.name) || "فایل";
    var type = (file && file.type) || "";
    if (/^image\//i.test(type)) return Z.prepareImageBlob(file, name);
    if (/pdf/i.test(type) || /\.pdf$/i.test(name)) {
      if (file.size > ATTACH_MAX_PDF_BYTES) return Promise.reject(new Error("حجم PDF بیش از سقف ۱۴ مگابایت است: " + name));
      return Z.prepareBinaryBlob(file, name, "application/pdf");
    }
    if (/^text\//i.test(type) || /\.(txt|csv|tsv|md|json|log)$/i.test(name)) return Z.prepareTextBlob(file, name);
    if (/^audio\//i.test(type)) return Z.prepareBinaryBlob(file, name, type);
    return Promise.reject(new Error("نوع فایل پشتیبانی نمی‌شود: " + name + (type ? " (" + type + ")" : "")));
  };
  Z.prepareAttachments = function (files) {
    var arr = Array.prototype.slice.call(files || []);
    if (arr.length > ATTACH_MAX_COUNT) return Promise.reject(new Error("حداکثر " + ATTACH_MAX_COUNT + " پیوست در هر پیام مجاز است"));
    return Promise.all(arr.map(function (f) { return Z.prepareAttachment(f); })).then(function (items) {
      var budget = PURE.checkAttachmentBudget(items);
      if (!budget.ok) throw new Error(budget.error);
      return items;
    });
  };

  /* ============================================================
     ماشین وضعیت UI گفتگو (§9): Idle | Loading | Streaming | Success | Error
     ============================================================ */
  var UIStates = { IDLE: "idle", LOADING: "loading", STREAMING: "streaming", SUCCESS: "success", ERROR: "error" };
  var uiState = { state: UIStates.IDLE, partialText: "", resultText: "", message: "" };
  function setUi(s, extra) {
    uiState = { state: s, partialText: (extra && extra.partialText) || "", resultText: (extra && extra.resultText) || "", message: (extra && extra.message) || "" };
    emit();
  }
  Z.uiStates = UIStates;
  Z.getUiState = function () { return { state: uiState.state, partialText: uiState.partialText, resultText: uiState.resultText, message: uiState.message }; };

  /* جریان کامل گفتگو با مدیریت وضعیت — متن ناتمام با برچسب حفظ می‌شود (§8) */
  Z.sendChatMessage = function (opts) {
    setUi(UIStates.LOADING);
    return Z.streamMessage(opts).then(function (r) {
      if (r.finished && r.ok) { setUi(UIStates.SUCCESS, { resultText: r.text }); }
      else if (r.text) { setUi(UIStates.SUCCESS, { resultText: r.text + "  ⋯[ناتمام]", message: r.message || "" }); }
      else { setUi(UIStates.ERROR, { message: r.message || "پاسخی دریافت نشد" }); }
      return r;
    }, function (e) {
      setUi(UIStates.ERROR, { message: e && e.message ? e.message : String(e) });
      throw e;
    });
  };

  /* ============================================================
     راه‌اندازی — فقط در محیط مرورگر/WebView (در Node برای تست واحد خاموش)
     ============================================================ */
  var booted = false;
  Z.ready = Promise.resolve(true);
  function boot() {
    if (booted) return Z.ready;
    booted = true;
    Z.ready = Promise.resolve()
      .then(function () { loadSettings(); loadCatalogCache(); return Vault.init(); })
      .then(function () { return migrateLegacy(); })
      .then(function () { return Vault.has().then(function (has) { state.hasKey = has; emit(); }); })
      .catch(function (e) { warn("راه‌اندازی ZenAI با خطا ادامه یافت: " + (e && e.message ? e.message : e)); return Vault.has().then(function (has) { state.hasKey = has; }); });
    return Z.ready;
  }
  function warn(msg) { try { global.console && global.console.warn("[ZenAI] " + msg); } catch (e) {} }

  Z.defaultModel = DEFAULT_MODEL;
  Z.DIRECT_BASE = DIRECT_BASE;
  Z.CATALOG_SCHEMA_VERSION = CATALOG_SCHEMA_VERSION;

  if (typeof document !== "undefined") boot();

  global.ZenAI = Z;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
