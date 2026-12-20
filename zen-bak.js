/* zen-bak — پشتیبان‌گیری و بازیابی فقط از طریق فایل .bak
 * =====================================================================
 * قالب‌های پذیرفته‌شده (تشخیص خودکار):
 *   ۱) نسخهٔ پشتیبان خود برنامه (متنی با امضای ZENBAK1) — بازیابی کامل
 *      از طریق API محلی برنامه (/api/backup).
 *   ۲) پایگاه‌دادهٔ Access برنامهٔ مبدأ (Jet 4 / ACE) — مستقیم یا با هر
 *      سرآیند اضافه در ابتدای فایل (اسکن تا ۶۴KB).
 *   ۳) ظرف ZIP (خروجی Ionic.Zip برنامهٔ مبدأ) — عادی، رمزدار ZipCrypto
 *      و رمزدار WinZip-AES (با پنجرهٔ رمز)؛ داخل آن MDB یا JSON.
 *   ۴) ظرف GZip — باز و سپس تشخیص مجدد.
 *   ۵) 7z / RAR / SQLite — با پیام فارسی روشن رد می‌شود (پشتیبانی نمی‌شود).
 * خواندن Access با موتور zen-mdb (پارسر Jet 4) انجام و با نگاشت کامل به
 * ساختار Zenbalance تبدیل و ثبت می‌کند.
 *
 * دو حالت انتقال برای نوع دوم:
 *   • جایگزینی کامل — اطلاعات فعلی پاک و فقط داده‌های فایل .bak ثبت می‌شود
 *     (کاربران و تنظیمات فعلی دست‌نخورده می‌مانند).
 *   • ادغام — رکوردهای تکراری (با کلید طبیعی هر جدول) نادیده گرفته می‌شوند
 *     و بقیه به اطلاعات فعلی اضافه می‌شود.
 *
 * بازیابی از فایل JSON به‌کلی حذف شده است — تنها راهِ پشتیبان‌گیری و
 * بازیابی در برنامه، فایل .bak است.
 *
 * بخش خالص (بدون DOM) روی zenBakCore منتشر می‌شود تا در تست Node قابل اجرا باشد.
 */
(function (root) {
  "use strict";

  /* ============================================================
     بخش ۱ — ابزارهای خالص (تاریخ، عدد، نرمال‌سازی)
     ============================================================ */

  var CORE = {};

  function div(a, b) { return ~~(a / b); }
  function mod(a, b) { return a - ~~(a / b) * b; }

  /* تبدیل میلادی → جلالی با تقویم ICU مرورگر — همان روش خود برنامه (zen-link)
     و با fallback ریاضی jalaali برای محیط‌های بدون Intl فارسی */
  function jalCal(jy) {
    var breaks = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];
    var bl = breaks.length, gy = jy + 621, leapJ = -14, jp = breaks[0], jm, jump = 0, leap, n, i;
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
    var leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    var march = 20 + leapJ - leapG;
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
    return { leap: leap, gy: gy, march: march };
  }
  function g2d(gy, gm, gd) {
    var d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4)
      + div(153 * mod(gm + 9, 12) + 2, 5)
      + gd - 34840408
      - div(div(gy + div(gm - 8, 6) + 100100, 100) * 3, 4)
      + 752;
    return d;
  }
  function d2g(jdn) {
    var j = 4 * jdn + 139361631;
    j = j + div((4 * jdn + 183187720), 146097) * 3 / 4 * 4 - 3908;
    var i = div(mod(j, 1461), 4) * 5 + 308;
    var gd = div(mod(i, 153), 5) + 1;
    var gm = mod(div(i, 153), 12) + 1;
    var gy = div(j, 1461) - 100100 + div(8 - gm, 6);
    return { gy: gy, gm: gm, gd: gd };
  }
  function d2j(jdn) {
    var gy = d2g(jdn).gy, jy = gy - 621, r = jalCal(jy), jdn1f = g2d(gy, 3, r.march), jd, jm, k;
    k = jdn - jdn1f;
    if (k >= 0) {
      if (k <= 185) { jm = 1 + div(k, 31); jd = mod(k, 31) + 1; return { jy: jy, jm: jm, jd: jd }; }
      k -= 186;
    } else {
      jy -= 1; k += 179;
      if (r.leap === 1) k += 1;
    }
    jm = 7 + div(k, 30);
    jd = mod(k, 30) + 1;
    return { jy: jy, jm: jm, jd: jd };
  }
  CORE.gregorianToJalali = function (gy, gm, gd) {
    /* مسیر اصلی: تقویم ICU (منطبق با تقویم نمایش برنامه) */
    try {
      var dt = new Date(Date.UTC(gy, gm - 1, gd, 12, 0, 0));
      var p = new Intl.DateTimeFormat("en-US-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(dt);
      var a = String(p).split("/");
      if (a.length >= 3) {
        var y = parseInt(String(a[2]).replace(/[^0-9]/g, ""), 10);
        var mo = parseInt(String(a[0]).replace(/[^0-9]/g, ""), 10);
        var d = parseInt(String(a[1]).replace(/[^0-9]/g, ""), 10);
        if (y > 1200 && y < 1600 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return { jy: y, jm: mo, jd: d };
      }
    } catch (e) { /* fallback ریاضی */ }
    return d2j(g2d(gy, gm, gd));
  };

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }

  /* ارقام فارسی/عربی و جداکنندهٔ هزارگان → عدد */
  CORE.num = function (v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    var s = String(v)
      .replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/[,٬\s]/g, "").trim();
    if (!s) return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  };
  CORE.intVal = function (v) {
    var n = CORE.num(v);
    return n === null ? null : Math.round(n);
  };

  /* نرمال‌سازی متن فارسی برای کلید مقایسه — فاصله‌ها و نیم‌فاصله‌ها حذف می‌شوند
     تا «کالای یک»، «کالای‌یک» و «کالاییک» همه یک کلید باشند */
  CORE.normName = function (s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/[ي]/g, "ی").replace(/[ك]/g, "ک")
      .replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/[\u200c\u200f\u200e]/g, "")
      .replace(/\s+/g, "").trim();
  };

  /* نرمال‌سازی برای «نمایش» — فاصله‌ها حفظ می‌شوند، فقط یکدست‌سازی حروف */
  CORE.normText = function (s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/[ي]/g, "ی").replace(/[ك]/g, "ک")
      .replace(/\u200c/g, " ").replace(/[\u200f\u200e]/g, "")
      .replace(/\s+/g, " ").trim();
  };

  /* تاریخ‌های اپ اصلی → «jy/mm/dd» جلالی
     انواع ورودی: ۱۴۰۳/۰۵/۱۲ (جلالی متنی)، 2022-07-17 10:46:14 (میلادی)، 1900-01-01 (خالی) */
  CORE.toJalaliDate = function (v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    if (!s) return null;
    /* ارقام فارسی/عربی → لاتین */
    s = s.replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
         .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); });
    var m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (m) {
      var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
      if (y >= 1200 && y <= 1600) return y + "/" + pad2(mo) + "/" + pad2(d); /* جلالی متنی */
      if (y >= 1900 && y <= 2200) { var j = CORE.gregorianToJalali(y, mo, d); return j.jy + "/" + pad2(j.jm) + "/" + pad2(j.jd); }
      return null;
    }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      var y2 = parseInt(m[1], 10), mo2 = parseInt(m[2], 10), d2 = parseInt(m[3], 10);
      if (y2 >= 1900 && y2 <= 2200) {
        if (y2 === 1900 && mo2 === 1 && d2 === 1) return null; /* تاریخ خالی اپ اصلی */
        if (y2 === 1899 || (y2 === 1900 && mo2 === 1 && d2 <= 2)) return null;
        var j2 = CORE.gregorianToJalali(y2, mo2, d2);
        return j2.jy + "/" + pad2(j2.jm) + "/" + pad2(j2.jd);
      }
      return null;
    }
    return null;
  };

  /* برچسب فارسی انواع سند برای پیش‌نمایش */
  CORE.KIND_LABELS = {
    SELL: "فاکتور فروش", SELL_PRE: "پیش‌فاکتور", SELL_BACK: "برگشت از فروش",
    BUY: "فاکتور خرید", BUY_BACK: "برگشت از خرید",
    ENTER: "ورود کالا", EXIT: "خروج کالا", ENTER_BACK: "برگشت به انبار", EXIT_BACK: "خروج برگشتی",
    TRANSIT: "حواله انبار", REQUEST: "سفارش خرید", MANUFACTURE: "تولید", DISSOCIATE: "تفکیک",
    RECEIVE: "دریافت", PAY: "پرداخت", INCOME: "درآمد", COST: "هزینه", VAT: "مالیات",
    CAPITAL: "سرمایه / برداشت", FUND: "صندوق", DEBTOR: "بدهکاری اول دوره", CREDITOR: "بستانکاری اول دوره",
    COMMISSION: "پورسانت بازاریاب"
  };

  /* ============================================================
     بخش ۲ — موتور نگاشت جدول‌های اپ اصلی → جداول Zenbalance
     ============================================================ */

  /* کمکی‌های دسترسی به جدول خام پارسر */
  function T(tbls, name) {
    var t = tbls[name];
    if (!t || !t.cols) return null;
    return t;
  }
  function colIdx(t, col) { return t.cols.indexOf(col); }
  /* جدول خام → آرایهٔ رکوردهای شیءگرا */
  function rows(tbls, name) {
    var t = T(tbls, name);
    if (!t) return [];
    return t.rows.map(function (r) {
      var o = {};
      for (var i = 0; i < t.cols.length; i++) o[t.cols[i]] = r[i];
      return o;
    }).filter(function (o) {
      /* ردیف‌های خالی کامل حذف می‌شوند (صفحه‌های آزاد) */
      return o && Object.keys(o).length > 0;
    });
  }
  function deleted(v) { return v === true || v === 1 || v === "1" || v === "true"; }
  function notDeleted(v) { return !deleted(v); }

  /* payType اپ اصلی → گزینه‌های شناخته‌شدهٔ Zenbalance */
  function mapPayType(v) {
    if (v === null || v === undefined || v === "") return "نقدی";
    var s = CORE.normName(v);
    if (["نقدی", "نسیه", "چک", "کارتخوان", "کارت به کارت"].indexOf(s) >= 0) return s;
    var n = CORE.intVal(v);
    if (n === 1) return "نقدی";
    if (n === 2) return "نسیه";
    if (n === 3) return "چک";
    if (n === 4) return "کارت به کارت";
    return "نقدی";
  }

  /* وضعیت چک اپ اصلی → وضعیت‌های Zenbalance */
  function mapCheckStatus(v) {
    if (v === null || v === undefined || v === "") return "درجریان";
    var s = CORE.normName(v);
    if (["درجریان", "پاس شده", "برگشتی", "باطل شده"].indexOf(s) >= 0) return s;
    var n = CORE.intVal(v);
    if (n === 1) return "درجریان";
    if (n === 2) return "پاس شده";
    if (n === 3) return "برگشتی";
    if (n === 4) return "باطل شده";
    return "درجریان";
  }

  /* نوع فاکتور مرتبط در پرداخت/دریافت */
  function mapFactorType(v) {
    if (v === null || v === undefined || v === "") return null;
    var s = CORE.normName(v);
    if (s === "فروش" || s === "sell" || s === "SELL") return "sell";
    if (s === "خرید" || s === "buy" || s === "BUY") return "buy";
    return s;
  }

  /**
   * نگاشت اصلی.
   * @param tbls   خروجی zenMdb.parse().tables
   * @param opts   { mode: 'merge'|'replace' }
   * @param ctx    { current: جداول فعلی از GET /api/backup (برای ادغام)،
   *                 today: 'jy/mm/dd'، userId: شناسهٔ کاربر جاری }
   * @returns { tables, stats, warnings }
   */
  CORE.mapBak = function (tbls, opts, ctx) {
    opts = opts || {};
    ctx = ctx || {};
    var mode = opts.mode === "replace" ? "replace" : "merge";
    var warnings = [];
    var stats = {};
    function stat(k, v) { stats[k] = v; }

    /* --- شناسه‌ها و نگاشت‌ها --- */
    function mkId(tag, orig) {
      return "bak_" + tag + "_" + orig;
    }
    var idSeq = 0;
    function newId(tag) { idSeq += 1; return "bak_" + tag + "_" + idSeq; }

    var out = {};
    function put(key, rowsArr) { out[key] = rowsArr; }

    /* جداول فعلی برای ادغام */
    var cur = {};
    if (mode === "merge" && ctx.current) {
      var curKeys = ["users", "userAccesses", "personGroups", "persons", "banks", "units", "stores",
        "costTypes", "incomeTypes", "assets", "checkbooks", "productGroups", "productSubs", "products",
        "services", "storeProducts", "formulas", "formulaItems", "invoices", "invoiceItems",
        "storeDocs", "storeDocItems", "financeDocs", "checks", "bankTransfers", "personDealings",
        "tells", "reminders", "logs", "settings"];
      curKeys.forEach(function (k) { cur[k] = (ctx.current[k] || []).slice(); });
    }
    function curRows(key, pred) {
      return (cur[key] || []).filter(pred || function () { return true; });
    }

    /* ایندکس‌های جداول فعلی برای ادغام */
    function indexBy(key, fn) {
      var m = {};
      (cur[key] || []).forEach(function (r) {
        var k = fn(r);
        if (k !== null && k !== undefined && k !== "") { if (!m[k]) m[k] = r; }
      });
      return m;
    }

    /* ---------- گروه اشخاص / کالا / انواع (یکتا بر اساس نام) ---------- */
    var personGroupsMap = {}; /* origId → newId */
    var pgIndex = indexBy("personGroups", function (r) { return CORE.normName(r.name); });
    var pgRows = curRows("personGroups").slice();
    var pgSeen = {};
    pgRows.forEach(function (r) { pgSeen[CORE.normName(r.name)] = 1; });
    var pgCount = 0;
    rows(tbls, "PersonGroupList").forEach(function (r) {
      var nm = CORE.normText(r.PersonGroupName);
      var nk = CORE.normName(r.PersonGroupName);
      if (!nm) return;
      var orig = CORE.intVal(r.PersonGroupID);
      if (pgSeen[nk]) {
        if (orig !== null) personGroupsMap[orig] = pgIndex[nk].id;
        return;
      }
      pgSeen[nk] = 1;
      var id = orig !== null ? mkId("pg", orig) : newId("pg");
      if (orig !== null) personGroupsMap[orig] = id;
      pgRows.push({ id: id, name: nm });
      pgCount++;
    });
    put("personGroups", pgRows);
    stat("personGroups", pgCount);

    var unitMap = {};
    var uIndex = indexBy("units", function (r) { return CORE.normName(r.name); });
    var uRows = curRows("units").slice();
    var uSeen = {};
    uRows.forEach(function (r) { uSeen[CORE.normName(r.name)] = 1; });
    var uCount = 0;
    rows(tbls, "UnitList").forEach(function (r) {
      var nm = CORE.normText(r.UnitName);
      var nk = CORE.normName(r.UnitName);
      if (!nm) return;
      var orig = CORE.intVal(r.UnitID);
      if (uSeen[nk]) { if (orig !== null) unitMap[orig] = uIndex[nk].id; return; }
      uSeen[nk] = 1;
      var id = orig !== null ? mkId("u", orig) : newId("u");
      if (orig !== null) unitMap[orig] = id;
      uRows.push({ id: id, name: nm, status: r.UnitStatus !== false });
      uCount++;
    });
    if (!uRows.length) { /* واحد پیش‌فرض */
      uRows.push({ id: newId("u"), name: "عدد", status: true });
      uCount++;
    }
    put("units", uRows);
    stat("units", uCount);

    var storeMap = {};
    var stIndex = indexBy("stores", function (r) { return CORE.normName(r.name); });
    var stRows = curRows("stores").slice();
    var stSeen = {};
    stRows.forEach(function (r) { stSeen[CORE.normName(r.name)] = 1; });
    var stCount = 0, anyDefault = stRows.some(function (r) { return r.isDefault; });
    var firstStoreOrig = null;
    rows(tbls, "StoreList").forEach(function (r) {
      var nm = CORE.normText(r.StoreName);
      var nk = CORE.normName(r.StoreName);
      if (!nm) return;
      var orig = CORE.intVal(r.StoreID);
      if (firstStoreOrig === null && orig !== null && r.StoreStatus !== false) firstStoreOrig = orig;
      if (stSeen[nk]) { if (orig !== null) storeMap[orig] = stIndex[nk].id; return; }
      stSeen[nk] = 1;
      var isDef = deleted(r.StoreDefault);
      if (isDef) anyDefault = true;
      var id = orig !== null ? mkId("st", orig) : newId("st");
      if (orig !== null) storeMap[orig] = id;
      stRows.push({ id: id, name: nm, tel: r.StoreTel == null ? null : String(r.StoreTel), address: r.StoreAddress == null ? null : String(r.StoreAddress), isDefault: isDef, deleted: r.StoreStatus === false });
      stCount++;
    });
    var defaultStoreId = null;
    if (!anyDefault && stRows.length) {
      /* هیچ انبار پیش‌فرض نیست — انبار فعال اول */
      for (var si = 0; si < stRows.length; si++) {
        if (!stRows[si].deleted) { stRows[si].isDefault = true; break; }
      }
    }
    stRows.forEach(function (r) { if (r.isDefault && !r.deleted && !defaultStoreId) defaultStoreId = r.id; });
    if (!defaultStoreId && stRows.length) defaultStoreId = stRows[0].id;
    put("stores", stRows);
    stat("stores", stCount);

    var costTypeMap = {};
    var ctIndex = indexBy("costTypes", function (r) { return CORE.normName(r.name); });
    var ctRows = curRows("costTypes").slice();
    var ctSeen = {}; ctRows.forEach(function (r) { ctSeen[CORE.normName(r.name)] = 1; });
    var ctCount = 0;
    rows(tbls, "CostTypeList").forEach(function (r) {
      var nm = CORE.normText(r.CostTypeName);
      var nk = CORE.normName(r.CostTypeName);
      if (!nm) return;
      var orig = CORE.intVal(r.CostTypeID);
      if (ctSeen[nk]) { if (orig !== null) costTypeMap[orig] = ctIndex[nk].id; return; }
      ctSeen[nk] = 1;
      var id = orig !== null ? mkId("ct", orig) : newId("ct");
      if (orig !== null) costTypeMap[orig] = id;
      ctRows.push({ id: id, name: nm });
      ctCount++;
    });
    if (!ctRows.length) { ctRows.push({ id: newId("ct"), name: "متفرقه" }); ctCount++; }
    put("costTypes", ctRows);
    stat("costTypes", ctCount);

    var incomeTypeMap = {};
    var itIndex = indexBy("incomeTypes", function (r) { return CORE.normName(r.name); });
    var itRows = curRows("incomeTypes").slice();
    var itSeen = {}; itRows.forEach(function (r) { itSeen[CORE.normName(r.name)] = 1; });
    var itCount = 0;
    rows(tbls, "IncomeTypeList").forEach(function (r) {
      var nm = CORE.normText(r.IncomeTypeName);
      var nk = CORE.normName(r.IncomeTypeName);
      if (!nm) return;
      var orig = CORE.intVal(r.IncomeTypeID);
      if (itSeen[nk]) { if (orig !== null) incomeTypeMap[orig] = itIndex[nk].id; return; }
      itSeen[nk] = 1;
      var id = orig !== null ? mkId("it", orig) : newId("it");
      if (orig !== null) incomeTypeMap[orig] = id;
      itRows.push({ id: id, name: nm });
      itCount++;
    });
    if (!itRows.length) { itRows.push({ id: newId("it"), name: "متفرقه" }); itCount++; }
    put("incomeTypes", itRows);
    stat("incomeTypes", itCount);

    /* ---------- بانک‌ها و دفتر چک ---------- */
    var bankMap = {};
    var bIndex = indexBy("banks", function (r) { return CORE.normName(r.name) + "|" + CORE.normName(r.kind); });
    var bRows = curRows("banks").slice();
    var bSeen = {}; bRows.forEach(function (r) { bSeen[CORE.normName(r.name) + "|" + CORE.normName(r.kind)] = 1; });
    var bCount = 0;
    rows(tbls, "BankList").forEach(function (r) {
      var nm = CORE.normText(r.BankName);
      var nk = CORE.normName(r.BankName);
      if (!nm) return;
      var kind = nm === "صندوق" ? "صندوق" : "بانک";
      var orig = CORE.intVal(r.BankID);
      var key = nm + "|" + kind;
      if (bSeen[key]) { if (orig !== null) bankMap[orig] = bIndex[key].id; return; }
      bSeen[key] = 1;
      var id = orig !== null ? mkId("b", orig) : newId("b");
      if (orig !== null) bankMap[orig] = id;
      bRows.push({
        id: id, name: nm, kind: kind,
        firstAmount: CORE.num(r.BankFirstAmount) || 0,
        bankName: nm === "صندوق" ? null : nm,
        accountNo: r.BankNo == null ? null : String(r.BankNo),
        cardNo: r.BankCart == null ? null : String(r.BankCart),
        shaba: r.BankShaba == null ? null : String(r.BankShaba),
        desc: r.BankDesc == null ? null : String(r.BankDesc),
        isDefault: deleted(r.BankDefault) || orig === 0,
        deleted: deleted(r.BankDeleted) || r.BankStatus === false
      });
      bCount++;
    });
    put("banks", bRows);
    stat("banks", bCount);

    var checkbookMap = {};
    var cbIndex = indexBy("checkbooks", function (r) { return CORE.normName(r.name); });
    var cbRows = curRows("checkbooks").slice();
    var cbSeen = {}; cbRows.forEach(function (r) { cbSeen[CORE.normName(r.name)] = 1; });
    var cbCount = 0;
    rows(tbls, "CheckbookList").forEach(function (r) {
      var nm = CORE.normText(r.CheckbookName);
      var nk = CORE.normName(r.CheckbookName);
      if (!nm) return;
      var orig = CORE.intVal(r.CheckbookID);
      if (cbSeen[nk]) { if (orig !== null) checkbookMap[orig] = cbIndex[nk].id; return; }
      cbSeen[nk] = 1;
      var id = orig !== null ? mkId("cb", orig) : newId("cb");
      if (orig !== null) checkbookMap[orig] = id;
      cbRows.push({
        id: id, name: nm,
        bankName: r.CheckbookBank == null ? null : String(r.CheckbookBank),
        accountNo: r.CheckbookNo == null ? null : String(r.CheckbookNo),
        cardNo: r.CheckbookCart == null ? null : String(r.CheckbookCart),
        shaba: r.CheckbookShaba == null ? null : String(r.CheckbookShaba),
        desc: r.CheckbookDesc == null ? null : String(r.CheckbookDesc),
        status: r.CheckbookStatus !== false
      });
      cbCount++;
    });
    put("checkbooks", cbRows);
    stat("checkbooks", cbCount);

    /* ---------- گروه و زیرگروه کالا ---------- */
    var productGroupMap = {};
    var prgIndex = indexBy("productGroups", function (r) { return CORE.normName(r.name); });
    var prgRows = curRows("productGroups").slice();
    var prgSeen = {}; prgRows.forEach(function (r) { prgSeen[CORE.normName(r.name)] = 1; });
    var prgCount = 0;
    rows(tbls, "ProductGroupList").forEach(function (r) {
      var nm = CORE.normText(r.ProductGroupName);
      var nk = CORE.normName(r.ProductGroupName);
      if (!nm) return; /* گروه صفر بدون نام */
      var orig = CORE.intVal(r.ProductGroupID);
      if (prgSeen[nk]) { if (orig !== null) productGroupMap[orig] = prgIndex[nk].id; return; }
      prgSeen[nk] = 1;
      var id = orig !== null ? mkId("prg", orig) : newId("prg");
      if (orig !== null) productGroupMap[orig] = id;
      prgRows.push({ id: id, name: nm });
      prgCount++;
    });
    put("productGroups", prgRows);
    stat("productGroups", prgCount);

    var productSubMap = {};
    var prsIndex = indexBy("productSubs", function (r) { return CORE.normName(r.groupId) + ">" + CORE.normName(r.name); });
    var prsRows = curRows("productSubs").slice();
    var prsSeen = {}; prsRows.forEach(function (r) { prsSeen[CORE.normName(r.groupId) + ">" + CORE.normName(r.name)] = 1; });
    var prsCount = 0;
    rows(tbls, "ProductSubList").forEach(function (r) {
      var nm = CORE.normText(r.ProductSubName);
      var nk = CORE.normName(r.ProductSubName);
      if (!nm) return; /* زیرگروه صفر */
      var orig = CORE.intVal(r.ProductSubID);
      var gid = productGroupMap[CORE.intVal(r.ProductGroupID)] || null;
      var key = (gid || "?") + ">" + nm;
      if (prsSeen[key]) { if (orig !== null) productSubMap[orig] = prsIndex[key].id; return; }
      prsSeen[key] = 1;
      var id = orig !== null ? mkId("prs", orig) : newId("prs");
      if (orig !== null) productSubMap[orig] = id;
      prsRows.push({ id: id, groupId: gid, name: nm });
      prsCount++;
    });
    put("productSubs", prsRows);
    stat("productSubs", prsCount);

    /* ---------- اشخاص ---------- */
    var personMap = {}; /* origId → newId */
    var pIndexName = indexBy("persons", function (r) { return CORE.normName(r.name); });
    var pRows = curRows("persons").slice();
    var pSeen = {}; pRows.forEach(function (r) { pSeen[CORE.normName(r.name)] = 1; });
    var pCount = 0;
    var today = ctx.today || null;
    rows(tbls, "PersonList").forEach(function (r) {
      var nm = CORE.normText(r.PersonName);
      var nk = CORE.normName(r.PersonName);
      if (!nm && r.PersonLastName) nm = CORE.normName(r.PersonLastName);
      if (!nm) return;
      var orig = CORE.intVal(r.PersonID);
      if (pSeen[nk]) { if (orig !== null) personMap[orig] = pIndexName[nk].id; return; }
      pSeen[nk] = 1;
      var id = orig !== null ? mkId("p", orig) : newId("p");
      if (orig !== null) personMap[orig] = id;
      pRows.push({
        id: id,
        groupId: personGroupsMap[CORE.intVal(r.PersonGroupID)] || null,
        code: r.PersonCode == null ? null : String(r.PersonCode),
        name: nm,
        type: CORE.normName(r.PersonType) === "حقوقی" ? "حقوقی" : "حقیقی",
        tel: r.PersonTel == null ? null : String(r.PersonTel),
        mobile: r.PersonMobile == null ? null : String(r.PersonMobile),
        email: r.PersonEmail == null ? null : String(r.PersonEmail),
        address: r.PersonAddress == null ? null : String(r.PersonAddress),
        postalCode: r.PersonPostalCode == null ? null : String(r.PersonPostalCode),
        nationalCode: r.PersonNationalCode == null ? null : String(r.PersonNationalCode),
        economicalCode: r.PersonEconomical == null ? null : String(r.PersonEconomical),
        shaba: r.PersonShaba == null ? null : String(r.PersonShaba),
        cardNumber: r.PersonCardNumber == null ? null : String(r.PersonCardNumber),
        bankName: r.PersonBankName == null ? null : String(r.PersonBankName),
        accountNumber: r.PersonBankNumber == null ? null : String(r.PersonBankNumber),
        desc: r.PersonDesc == null ? null : String(r.PersonDesc),
        visitor: r.PersonVisitor === true || r.PersonVisitor === 1,
        visitPercent: CORE.num(r.PersonVisitPercent) || 0,
        deleted: deleted(r.PersonDeleted)
      });
      pCount++;
    });
    put("persons", pRows);
    stat("persons", pCount);

    /* ---------- کالاها ---------- */
    var productMap = {};
    var prodIndex = indexBy("products", function (r) {
      var k = r.serial || r.barcode || r.barcode2 || CORE.normName(r.name);
      return k ? String(k) : null;
    });
    var prodRows = curRows("products").slice();
    var prodSeen = {};
    prodRows.forEach(function (r) {
      var k = r.serial || r.barcode || r.barcode2 || CORE.normName(r.name);
      if (k) prodSeen[String(k)] = 1;
    });
    var prCount = 0;
    /* موجودی انبار اپ اصلی — برای min/max کالا و ردیف‌های انبار */
    var storeProductsSrc = rows(tbls, "StoreProductList");
    var spByProduct = {};
    storeProductsSrc.forEach(function (r) {
      var pid = CORE.intVal(r.ProductID);
      if (pid === null) return;
      if (!spByProduct[pid]) spByProduct[pid] = [];
      spByProduct[pid].push(r);
    });
    rows(tbls, "ProductList").forEach(function (r) {
      var nm = CORE.normText(r.ProductName);
      var nk = CORE.normName(r.ProductName);
      if (!nm) return;
      var orig = CORE.intVal(r.ProductID);
      var key = String(r.ProductSerial || r.ProductBarcode2 || nm);
      if (prodSeen[key]) { if (orig !== null) productMap[orig] = prodIndex[key].id; return; }
      prodSeen[key] = 1;
      var id = orig !== null ? mkId("pr", orig) : newId("pr");
      if (orig !== null) productMap[orig] = id;
      var sps = orig !== null ? (spByProduct[orig] || []) : [];
      var minA = null, maxA = null;
      if (sps.length === 1) {
        minA = CORE.num(sps[0].StoreProductMin);
        maxA = CORE.num(sps[0].StoreProductMax);
      }
      prodRows.push({
        id: id,
        subId: productSubMap[CORE.intVal(r.ProductSubID)] || null,
        unitId: unitMap[CORE.intVal(r.UnitID)] || null,
        name: nm,
        serial: r.ProductSerial == null ? null : String(r.ProductSerial),
        barcode: null,
        barcode2: r.ProductBarcode2 == null ? null : String(r.ProductBarcode2),
        priceDate: new Date().toISOString(),
        buyPrice: CORE.num(r.ProductBuyPrice) || 0,
        sellPrice: CORE.num(r.ProductPrice) || 0,
        buyDiscount: CORE.num(r.ProductBuyDiscount) || 0,
        sellDiscount: CORE.num(r.ProductSellDiscount) || 0,
        taxPercent: CORE.num(r.ProductTaxPercent) || 0,
        initialAmount: CORE.num(r.ProductAmount) || 0,
        minAmount: minA === null ? 0 : minA,
        maxAmount: maxA === null ? 0 : maxA,
        desc: r.ProductDesc == null ? null : String(r.ProductDesc),
        status: r.ProductStatus !== false,
        deleted: deleted(r.ProductDeleted)
      });
      prCount++;
    });
    put("products", prodRows);
    stat("products", prCount);

    /* ---------- موجودی انبار ---------- */
    var spRows = curRows("storeProducts").slice();
    var spSeen = {};
    spRows.forEach(function (r) { spSeen[String(r.storeId) + ">" + String(r.productId)] = 1; });
    var spCount = 0;
    storeProductsSrc.forEach(function (r) {
      var sid = storeMap[CORE.intVal(r.StoreID)], pid = productMap[CORE.intVal(r.ProductID)];
      if (!sid || !pid) return;
      var key = sid + ">" + pid;
      if (spSeen[key]) return;
      spSeen[key] = 1;
      spRows.push({
        id: newId("sp"),
        storeId: sid, productId: pid,
        amount: CORE.num(r.StoreProductAmount) || 0,
        min: CORE.num(r.StoreProductMin) || 0,
        max: CORE.num(r.StoreProductMax) || 0,
        loc: r.StoreProductLoc == null ? null : String(r.StoreProductLoc)
      });
      spCount++;
    });
    put("storeProducts", spRows);
    stat("storeProducts", spCount);

    /* ---------- دارایی‌ها ---------- */
    var asRows = curRows("assets").slice();
    var asSeen = {}; asRows.forEach(function (r) { asSeen[CORE.normName(r.name) + "|" + CORE.normName(r.serial)] = 1; });
    var asCount = 0;
    rows(tbls, "AssetList").forEach(function (r) {
      var nm = CORE.normText(r.AssetName);
      var nk = CORE.normName(r.AssetName);
      if (!nm) return;
      var key = nm + "|" + CORE.normName(r.AssetSerial);
      if (asSeen[key]) return;
      asSeen[key] = 1;
      asRows.push({
        id: newId("as"), name: nm,
        number: r.AssetNumber == null ? null : String(r.AssetNumber),
        serial: r.AssetSerial == null ? null : String(r.AssetSerial),
        barcode: r.AssetBarcode == null ? null : String(r.AssetBarcode),
        amount: CORE.intVal(r.AssetAmount) || 0,
        price: CORE.num(r.AssetPrice) || 0,
        desc: r.AssetDesc == null ? null : String(r.AssetDesc),
        deleted: deleted(r.AssetDeleted)
      });
      asCount++;
    });
    put("assets", asRows);
    stat("assets", asCount);

    /* ---------- فرمول‌ها (تولید) و قواعد تفکیک ---------- */
    var formulaMap = {};  /* FormulaID → id */
    var ruleFormulaMap = {}; /* RuleID → id */
    var fRows = curRows("formulas").slice();
    var fSeen = {}; fRows.forEach(function (r) { fSeen[CORE.normName(r.kind) + ">" + CORE.normName(r.name)] = 1; });
    var fCount = 0;
    rows(tbls, "FormulaList").forEach(function (r) {
      var nm = CORE.normText(r.FormulaName);
      var nk = CORE.normName(r.FormulaName);
      if (!nm) return;
      var key = "تولید>" + nm;
      var orig = CORE.intVal(r.FormulaID);
      var id;
      if (fSeen[key]) { if (orig !== null) formulaMap[orig] = null; return; }
      fSeen[key] = 1;
      id = newId("f");
      if (orig !== null) formulaMap[orig] = id;
      fRows.push({
        id: id, name: nm, kind: "تولید",
        productId: productMap[CORE.intVal(r.ProductID)] || null,
        desc: r.FormulaDesc == null ? null : String(r.FormulaDesc),
        deleted: deleted(r.FormulaDeleted)
      });
      fCount++;
    });
    rows(tbls, "RuleList").forEach(function (r) {
      var nm = CORE.normText(r.RuleName);
      var nk = CORE.normName(r.RuleName);
      if (!nm) return;
      var key = "تفکیک>" + nm;
      var orig = CORE.intVal(r.RuleID);
      if (fSeen[key]) { if (orig !== null) ruleFormulaMap[orig] = null; return; }
      fSeen[key] = 1;
      var id = newId("rf");
      if (orig !== null) ruleFormulaMap[orig] = id;
      fRows.push({
        id: id, name: nm, kind: "تفکیک",
        productId: productMap[CORE.intVal(r.ProductID)] || null,
        desc: r.RuleDesc == null ? null : String(r.RuleDesc),
        deleted: deleted(r.RuleDeleted)
      });
      fCount++;
    });
    put("formulas", fRows);
    stat("formulas", fCount);

    var fiRows = curRows("formulaItems").slice();
    var fiCount = 0;
    rows(tbls, "FormulaDetailList").forEach(function (r) {
      var fid = formulaMap[CORE.intVal(r.FormulaID)], pid = productMap[CORE.intVal(r.ProductID)];
      if (!fid || !pid) return;
      fiRows.push({ id: newId("fi"), formulaId: fid, productId: pid, count: CORE.num(r.ProductCount) || 0, text: r.ProductText == null ? null : String(r.ProductText) });
      fiCount++;
    });
    rows(tbls, "RuleDetailList").forEach(function (r) {
      var fid = ruleFormulaMap[CORE.intVal(r.RuleID)], pid = productMap[CORE.intVal(r.ProductID)];
      if (!fid || !pid) return;
      fiRows.push({ id: newId("rfi"), formulaId: fid, productId: pid, count: CORE.num(r.ProductCount) || 0, text: r.ProductText == null ? null : String(r.ProductText) });
      fiCount++;
    });
    put("formulaItems", fiRows);
    stat("formulaItems", fiCount);

    /* ---------- فاکتورها (فروش/خرید/برگشت) ---------- */
    var invoiceMap = {}; /* origId (SellID/BuyID/BackID) → id */
    var invKey = {}; /* کلید یکتا برای ادغام */
    if (mode === "merge") {
      curRows("invoices").forEach(function (r) {
        invKey[String(r.kind) + "|" + (r.number === null || r.number === undefined ? "?" : Math.round(Number(r.number) || 0)) + "|" + (r.personId || "?") + "|" + r.date + "|" + Math.round(Number(r.price) || 0)] = 1;
      });
    }
    var invRows = curRows("invoices").slice();
    var iiRows = curRows("invoiceItems").slice();
    var invCount = 0, iiCount = 0, invSkip = 0;
    function addInvoice(srcTable, kind, rowsArr, itemsTable, idCol, numCol, dateCol, priceCol, discCol, taxCol, typeCol, bankCol, descCol, isPreCol, deletedCol, itemsIdCol) {
      rows(tbls, srcTable).forEach(function (r) {
        var orig = CORE.intVal(r[idCol]);
        var number = CORE.intVal(r[numCol]);
        var date = CORE.toJalaliDate(r[dateCol]) || today || "1300/01/01";
        var pid = personMap[CORE.intVal(r.PersonID)] || null;
        var price = Math.round(CORE.num(r[priceCol]) || 0);
        var key = kind + "|" + (number === null ? "?" : number) + "|" + (pid || "?") + "|" + date + "|" + price;
        if (mode === "merge" && invKey[key]) { if (orig !== null) invoiceMap[orig] = null; invSkip++; return; }
        invKey[key] = 1;
        var id = newId("inv");
        if (orig !== null) invoiceMap[orig] = id;
        var isPre = isPreCol ? deleted(r[isPreCol]) : false;
        invRows.push({
          id: id,
          kind: kind,
          number: number === null ? 0 : number,
          personId: pid,
          date: date,
          price: price,
          discount: Math.round(CORE.num(r[discCol]) || 0),
          tax: Math.round(CORE.num(r[taxCol]) || 0),
          payType: mapPayType(r[typeCol]),
          bankId: bankMap[CORE.intVal(r[bankCol])] || null,
          visitorId: null,
          desc: r[descCol] == null ? null : String(r[descCol]),
          storeId: defaultStoreId,
          inStore: !isPre && (kind === "SELL" || kind === "BUY"),
          isPre: isPre,
          converted: 0,
          deleted: deletedCol ? deleted(r[deletedCol]) : false
        });
        invCount++;
        /* ردیف‌های فاکتور */
        rows(tbls, itemsTable).forEach(function (ir) {
          if (CORE.intVal(ir[itemsIdCol]) !== orig) return;
          var title = CORE.normText(ir.ProductName);
          if (!title) return;
          iiRows.push({
            id: newId("ii"),
            invoiceId: id,
            productId: productMap[CORE.intVal(ir.ProductID)] || null,
            title: title,
            count: CORE.num(ir.ProductCount) || 0,
            unitPrice: CORE.num(ir.ProductUnitPrice) || 0,
            discount: CORE.num(ir.ProductDiscount) || 0,
            tax: CORE.num(ir.ProductTax) || 0,
            text: ir.ProductText == null ? null : String(ir.ProductText)
          });
          iiCount++;
        });
      });
    }
    addInvoice("SellList", "SELL", null, "SellDetailList", "SellID", "SellNumber", "SellDate", "SellPrice", "SellDiscount", "SellTax", "SellType", "BankID", "SellDesc", "IsPreFactor", "SellDeleted", "SellID");
    addInvoice("BuyList", "BUY", null, "BuyDetailList", "BuyID", "BuyNumber", "BuyDate", "BuyPrice", "BuyDiscount", "BuyTax", "BuyType", "BankID", "BuyDesc", null, "BuyDeleted", "BuyID");
    addInvoice("BackList", "SELL_BACK", null, "BackDetailList", "BackID", "BackNumber", "BackDate", "BackPrice", "BackDiscount", "BackTax", "BackType", "BankID", "BackDesc", null, "BackDeleted", "BackID");
    stat("invoices", invCount);
    stat("invoiceItems", iiCount);
    stat("invoicesSkipped", invSkip);
    put("invoices", invRows);
    put("invoiceItems", iiRows);

    /* پورسانت بازاریاب — VisitorList به فاکتور و FinanceDoc COMMISSION */
    var visitorBySell = {};
    rows(tbls, "VisitorList").forEach(function (r) {
      var sid = CORE.intVal(r.SellID);
      if (sid !== null && !visitorBySell[sid]) visitorBySell[sid] = r;
    });
    invRows.forEach(function (inv) {
      /* invoice id → orig id پیدا نمی‌شود مستقیم؛ نگاشت وارونه می‌سازیم */
    });
    (function () {
      /* visitorId روی فاکتورهای فروش */
      Object.keys(invoiceMap).forEach(function (orig) {
        var iid = invoiceMap[orig];
        var v = visitorBySell[orig];
        if (!iid || !v) return;
        for (var i = 0; i < invRows.length; i++) {
          if (invRows[i].id === iid) { invRows[i].visitorId = personMap[CORE.intVal(v.PersonID)] || null; break; }
        }
      });
    })();

    /* ---------- اسناد انبار ---------- */
    var storeDocMap = {}; /* origId → id */
    var sdRows = curRows("storeDocs").slice();
    var sdiRows = curRows("storeDocItems").slice();
    var sdKey = {};
    if (mode === "merge") {
      curRows("storeDocs").forEach(function (r) {
        sdKey[String(r.kind) + "|" + (r.number === null || r.number === undefined ? "?" : Math.round(Number(r.number) || 0)) + "|" + r.date + "|" + (r.storeId || "?") + "|" + (r.store2Id || "-")] = 1;
      });
    }
    var sdCount = 0, sdiCount = 0, sdSkip = 0;
    function addStoreDoc(srcTable, kind, itemsTable, idCol, numCol, dateCol, descCol, storeCol, store2Col, invoiceCol, formulaCol, deletedCol, itemsIdCol, formulaKind) {
      rows(tbls, srcTable).forEach(function (r) {
        var orig = CORE.intVal(r[idCol]);
        var number = CORE.intVal(r[numCol]);
        var date = CORE.toJalaliDate(r[dateCol]) || today || "1300/01/01";
        var sid = storeMap[CORE.intVal(r[storeCol])] || defaultStoreId;
        var sid2 = store2Col ? (storeMap[CORE.intVal(r[store2Col])] || null) : null;
        var pid = personMap[CORE.intVal(r.PersonID)] || null;
        var key = kind + "|" + (number === null ? "?" : number) + "|" + date + "|" + (sid || "?") + "|" + (sid2 || "-");
        if (mode === "merge" && sdKey[key]) { if (orig !== null) storeDocMap[orig] = null; sdSkip++; return; }
        sdKey[key] = 1;
        var id = newId("sd");
        if (orig !== null) storeDocMap[orig] = id;
        var invId = invoiceCol ? (invoiceMap[CORE.intVal(r[invoiceCol])] || null) : null;
        sdRows.push({
          id: id, kind: kind,
          number: number === null ? 0 : number,
          personId: pid,
          date: date,
          storeId: sid || null,
          store2Id: sid2,
          formulaId: formulaCol ? (formulaKind === "rule" ? (ruleFormulaMap[CORE.intVal(r[formulaCol])] || null) : (formulaMap[CORE.intVal(r[formulaCol])] || null)) : null,
          price: 0,
          desc: r[descCol] == null ? null : String(r[descCol]),
          invoiceId: invId,
          deleted: deletedCol ? deleted(r[deletedCol]) : false
        });
        sdCount++;
        rows(tbls, itemsTable).forEach(function (ir) {
          if (CORE.intVal(ir[itemsIdCol]) !== orig) return;
          var prId = productMap[CORE.intVal(ir.ProductID)];
          if (!prId) return;
          sdiRows.push({
            id: newId("sdi"),
            docId: id,
            productId: prId,
            count: CORE.num(ir.ProductCount) || 0,
            text: ir.ProductText == null ? null : String(ir.ProductText)
          });
          sdiCount++;
        });
      });
    }
    addStoreDoc("EnterList", "ENTER", "EnterDetailList", "EnterID", "EnterNumber", "EnterDate", "EnterDesc", "StoreID", null, "FactorID", null, "EnterDeleted", "EnterID");
    addStoreDoc("ExitList", "EXIT", "ExitDetailList", "ExitID", "ExitNumber", "ExitDate", "ExitDesc", "StoreID", null, "FactorID", null, "ExitDeleted", "ExitID");
    addStoreDoc("InBackList", "ENTER_BACK", "InBackDetailList", "InBackID", "InBackNumber", "InBackDate", "InBackDesc", null, null, "FactorID", null, "InBackDeleted", "InBackID");
    addStoreDoc("OutBackList", "EXIT_BACK", "OutBackDetailList", "OutBackID", "OutBackNumber", "OutBackDate", "OutBackDesc", null, null, "FactorID", null, "OutBackDeleted", "OutBackID");
    addStoreDoc("TransitList", "TRANSIT", "TransitDetailList", "TransitID", "TransitNumber", "TransitDate", "TransitDesc", "StoreID1", "StoreID2", null, null, "TransitDeleted", "TransitID");
    addStoreDoc("RequestList", "REQUEST", "RequestDetailList", "RequestID", "RequestNumber", "RequestDate", "RequestDesc", null, null, null, null, "RequestDeleted", "RequestID");
    addStoreDoc("ManufactureList", "MANUFACTURE", "ManufactureDetailList", "ManufactureID", "ManufactureNumber", "ManufactureDate", "ManufactureDesc", "StoreID", null, null, "FormulaID", "ManufactureDeleted", "ManufactureID");
    addStoreDoc("DissociationList", "DISSOCIATE", "DissociationDetailList", "DissociationID", null, "DissociationDate", "DissociationDesc", "StoreID", null, null, "RuleID", "DissociationDeleted", "DissociationID", "rule");
    stat("storeDocs", sdCount);
    stat("storeDocItems", sdiCount);
    stat("storeDocsSkipped", sdSkip);
    put("storeDocs", sdRows);
    put("storeDocItems", sdiRows);

    /* ---------- امور مالی ---------- */
    var finKey = {};
    if (mode === "merge") {
      curRows("financeDocs").forEach(function (r) {
        finKey[String(r.kind) + "|" + r.date + "|" + Math.round(Number(r.price) || 0) + "|" + (r.personId || "?") + "|" + (r.bankId || "-")] = 1;
      });
    }
    var finRows = curRows("financeDocs").slice();
    var finCount = 0, finSkip = 0;
    function addFinance(srcTable, kind, idCol, dateCol, priceCol, descCol, typeCol, bankCol, extra) {
      rows(tbls, srcTable).forEach(function (r) {
        var date = CORE.toJalaliDate(r[dateCol]) || today || "1300/01/01";
        var pid = personMap[CORE.intVal(r.PersonID)] || null;
        var price = Math.round(CORE.num(r[priceCol]) || 0);
        var bid = bankMap[CORE.intVal(r[bankCol])] || null;
        var key = kind + "|" + date + "|" + price + "|" + (pid || "?") + "|" + (bid || "-");
        if (mode === "merge" && finKey[key]) { finSkip++; return; }
        finKey[key] = 1;
        var row = {
          id: newId("fd"),
          kind: kind,
          personId: pid,
          typeId: null, typeName: null,
          date: date,
          price: price,
          payType: mapPayType(r.PayType || r.ReceiveType || r.IncomeType || r.FundType || r.HarvestType || r.CostType || r.PayTaxType),
          bankId: bid,
          factorType: mapFactorType(r.FactorType),
          factorId: null,
          desc: r[descCol] == null ? null : String(r[descCol]),
          peygiri: r.CostPeygiri || r.IncomePeygiri || r.PayPeygiri || r.ReceivePeygiri || r.FundPeygiri || r.HarvestPeygiri || null,
          deleted: deleted(r[extra && extra.deletedCol])
        };
        if (extra && extra.typeMap) {
          var tid = extra.typeMap[CORE.intVal(r[extra.typeCol])];
          if (tid) { row.typeId = tid; row.typeName = null; }
        }
        if (extra && extra.withFactor) {
          var ft = mapFactorType(r.FactorType);
          var mapped = null;
          if (ft === "sell" || ft === "buy") mapped = invoiceMap[CORE.intVal(r.FactorID)] || null;
          row.factorId = mapped;
        }
        finRows.push(row);
        finCount++;
      });
    }
    addFinance("ReceiveList", "RECEIVE", "ReceiveID", "ReceiveDate", "ReceivePrice", "ReceiveDesc", null, "BankID", { deletedCol: "ReceiveDeleted", withFactor: true });
    addFinance("PayList", "PAY", "PayID", "PayDate", "PayPrice", "PayDesc", null, "BankID", { deletedCol: "PayDeleted", withFactor: true });
    addFinance("CostList", "COST", "CostID", "CostDate", "CostPrice", "CostDesc", null, "BankID", { deletedCol: "CostDeleted", typeMap: costTypeMap, typeCol: "CostTypeID" });
    addFinance("IncomeList", "INCOME", "IncomeID", "IncomeDate", "IncomePrice", "IncomeDesc", null, "BankID", { deletedCol: "IncomeDeleted", typeMap: incomeTypeMap, typeCol: "IncomeTypeID" });
    addFinance("PayTaxList", "VAT", "PayTaxID", "PayTaxDate", "PayTaxPrice", "PayTaxDesc", null, "BankID", { deletedCol: "PayTaxDeleted" });
    addFinance("FundList", "FUND", "FundID", "FundDate", "FundPrice", "FundDesc", null, "BankID", { deletedCol: "FundDeleted" });
    addFinance("HarvestList", "CAPITAL", "HarvestID", "HarvestDate", "HarvestPrice", "HarvestDesc", null, "BankID", { deletedCol: "HarvestDeleted" });
    addFinance("DebtorList", "DEBTOR", "DebtorID", "DebtorDate", "DebtorPrice", "DebtorDesc", null, null, { deletedCol: "DebtorDeleted" });
    addFinance("CreditorList", "CREDITOR", "CreditorID", "CreditorDate", "CreditorPrice", "CreditorDesc", null, null, { deletedCol: "CreditorDeleted" });
    stat("financeDocs", finCount);
    stat("financeDocsSkipped", finSkip);
    put("financeDocs", finRows);

    /* پورسانت بازاریاب — از VisitorList */
    (function () {
      var vc = 0;
      rows(tbls, "VisitorList").forEach(function (r) {
        var pid = personMap[CORE.intVal(r.PersonID)];
        if (!pid) return;
        var date = CORE.toJalaliDate(r.VisitorDate) || today || "1300/01/01";
        finRows.push({
          id: newId("fvc"),
          kind: "COMMISSION",
          personId: pid,
          typeId: null, typeName: null,
          date: date,
          price: Math.round(CORE.num(r.VisitorPrice) || 0),
          payType: "نقدی",
          bankId: null,
          factorType: "invoice",
          factorId: invoiceMap[CORE.intVal(r.SellID)] || null,
          desc: r.VisitorDesc == null ? "پورسانت بازاریاب" : String(r.VisitorDesc),
          peygiri: null,
          deleted: deleted(r.VisitorDeleted)
        });
        vc++;
      });
      stat("commissions", vc);
      finCount += vc;
    })();

    /* ---------- چک‌ها ---------- */
    var checkKey = {};
    if (mode === "merge") {
      curRows("checks").forEach(function (r) {
        checkKey[String(r.kind) + "|" + (r.number || "?") + "|" + r.date + "|" + Math.round(Number(r.price) || 0) + "|" + (r.personId || "?")] = 1;
      });
    }
    var chRows = curRows("checks").slice();
    var chCount = 0, chSkip = 0;
    function addCheck(srcTable, kind, idCol, numCol, dateCol, regCol, deletedCol, sayyadCol) {
      rows(tbls, srcTable).forEach(function (r) {
        var date = CORE.toJalaliDate(r.CheckDate) || today || "1300/01/01";
        var number = r[numCol] === null || r[numCol] === undefined ? null : String(r[numCol]);
        var pid = personMap[CORE.intVal(r.PersonID)] || null;
        var price = Math.round(CORE.num(r.CheckPrice) || 0);
        var key = kind + "|" + (number || "?") + "|" + date + "|" + price + "|" + (pid || "?");
        if (mode === "merge" && checkKey[key]) { chSkip++; return; }
        checkKey[key] = 1;
        var sayyad = sayyadCol ? (deleted(r[sayyadCol]) || CORE.normName(r.CheckType) === "صیادی") : CORE.normName(r.CheckType) === "صیادی";
        chRows.push({
          id: newId("chk"),
          kind: kind,
          number: number,
          personId: pid,
          date: date,
          regDate: CORE.toJalaliDate(r[regCol]) || date,
          price: price,
          bankName: r.CheckBank == null ? null : String(r.CheckBank),
          branch: r.CheckBranch == null ? null : String(r.CheckBranch),
          checkTo: r.CheckTo == null ? null : String(r.CheckTo),
          status: mapCheckStatus(r.CheckStatus),
          payType: null,
          bankId: bankMap[CORE.intVal(r.BankID)] || null,
          checkbookId: checkbookMap[CORE.intVal(r.CheckbookID)] || null,
          desc: r.CheckDesc == null ? null : String(r.CheckDesc),
          factorType: mapFactorType(r.FactorType),
          factorId: null,
          sayyad: sayyad,
          deleted: deleted(r[deletedCol])
        });
        chCount++;
      });
    }
    addCheck("SellCheckList", "RECEIVE", "SellCheckID", "SellCheckNumber", "CheckDate", "SellCheckRegTime", "SellCheckDeleted", "SellCheckSayyad");
    addCheck("BuyCheckList", "PAY", "BuyCheckID", "BuyCheckNumber", "CheckDate", "BuyCheckRegTime", "BuyCheckDeleted", "BuyCheckSayyad");
    stat("checks", chCount);
    stat("checksSkipped", chSkip);
    put("checks", chRows);

    /* ---------- انتقال بین حساب‌ها و تعامل اشخاص ---------- */
    var btKey = {};
    var btRows = curRows("bankTransfers").slice();
    var btCount = 0;
    rows(tbls, "TransferList").forEach(function (r) {
      var date = CORE.toJalaliDate(r.TransferDate) || today || "1300/01/01";
      var price = Math.round(CORE.num(r.TransferPrice) || 0);
      var f = bankMap[CORE.intVal(r.BankID1)] || null, t2 = bankMap[CORE.intVal(r.BankID2)] || null;
      var key = date + "|" + (f || "?") + "|" + (t2 || "?") + "|" + price;
      if (mode === "merge" && btKey[key]) return;
      btKey[key] = 1;
      btRows.push({ id: newId("bt"), date: date, fromBankId: f, toBankId: t2, price: price, desc: r.TransferDesc == null ? null : String(r.TransferDesc), deleted: deleted(r.TransferDeleted) });
      btCount++;
    });
    put("bankTransfers", btRows);
    stat("bankTransfers", btCount);

    var pdKey = {};
    var pdRows = curRows("personDealings").slice();
    var pdCount = 0;
    rows(tbls, "DealingList").forEach(function (r) {
      var date = CORE.toJalaliDate(r.DealingDate) || today || "1300/01/01";
      var p1 = personMap[CORE.intVal(r.PersonID1)] || null, p2 = personMap[CORE.intVal(r.PersonID2)] || null;
      var price = Math.round(CORE.num(r.DealingPrice) || 0);
      var key = date + "|" + (p1 || "?") + "|" + (p2 || "?") + "|" + price;
      if (mode === "merge" && pdKey[key]) return;
      pdKey[key] = 1;
      pdRows.push({ id: newId("pd"), date: date, person1Id: p1, person2Id: p2, price: price, desc: r.DealingDesc == null ? null : String(r.DealingDesc), deleted: deleted(r.DealingDeleted) });
      pdCount++;
    });
    put("personDealings", pdRows);
    stat("personDealings", pdCount);

    /* ---------- تلفن‌ها و یادآوری‌ها ---------- */
    var tRows = curRows("tells").slice();
    var tSeen = {}; tRows.forEach(function (r) { tSeen[CORE.normName(r.name) + "|" + CORE.normName(r.phone)] = 1; });
    var tCount = 0;
    rows(tbls, "TellList").forEach(function (r) {
      var nm = CORE.normText(r.TellName);
      var nk = CORE.normName(r.TellName);
      if (!nm) return;
      var key = nm + "|" + CORE.normName(r.TellPhone);
      if (tSeen[key]) return;
      tSeen[key] = 1;
      tRows.push({
        id: newId("tl"), name: nm,
        phone: r.TellPhone == null ? null : String(r.TellPhone),
        mobile: r.TellMobile == null ? null : String(r.TellMobile),
        fax: r.TellFax == null ? null : String(r.TellFax),
        desc: null
      });
      tCount++;
    });
    put("tells", tRows);
    stat("tells", tCount);

    var rRows = curRows("reminders").slice();
    var rSeen = {}; rRows.forEach(function (r) { rSeen[CORE.normName(r.date) + "|" + CORE.normName(r.desc)] = 1; });
    var rCount = 0;
    rows(tbls, "ReminderList").forEach(function (r) {
      var date = CORE.toJalaliDate(r.ReminderDate) || today || "1300/01/01";
      var key = date + "|" + CORE.normName(r.ReminderDesc);
      if (rSeen[key]) return;
      rSeen[key] = 1;
      rRows.push({
        id: newId("rm"), date: date,
        desc: r.ReminderDesc == null ? "یادآوری" : String(r.ReminderDesc),
        number: r.ReminderNumber == null ? null : String(r.ReminderNumber),
        status: r.ReminderStatus === true || r.ReminderStatus === 1
      });
      rCount++;
    });
    put("reminders", rRows);
    stat("reminders", rCount);

    /* ---------- تنظیمات از ItemList (نام/تلفن/آدرس شرکت) ---------- */
    var setRows = (cur.settings || []).slice();
    var setSeen = {}; setRows.forEach(function (r) { setSeen[r.key] = 1; });
    var setCount = 0;

    rows(tbls, "ItemList").forEach(function (r) {
      var iname = CORE.normName(r.ItemName);
      var ival = r.ItemValue;
      if (!iname || ival === null || ival === undefined || ival === "") return;
      /* نگاشت فقط برای کلیدهای شناخته‌شدهٔ شرکت */
      var target = null;
      if (iname === "Name") target = "companyName";
      else if (iname === "Tel") target = "companyTel";
      else if (iname === "Address") target = "companyAddress";
      if (!target) return;
      if (setSeen[target]) return; /* تنظیم فعلی مقدم است */
      setSeen[target] = 1;
      setRows.push({ key: target, value: String(ival) });
      setCount++;
    });
    put("settings", setRows);
    stat("settings", setCount);

    /* ---------- لاگ‌ها ---------- */
    var logRows = curRows("logs").slice();
    var logCount = 0;
    var adminId = ctx.userId || ((cur.users && cur.users[0]) ? cur.users[0].id : null);
    rows(tbls, "LogList").forEach(function (r) {
      var date = CORE.toJalaliDate(r.LogDate) || today || "1300/01/01";
      var time = "00:00";
      if (r.LogDate && /^\d{4}-\d{2}-\d{2} (\d{2}):(\d{2})/.test(String(r.LogDate))) {
        time = String(r.LogDate).slice(11, 16);
      }
      logRows.push({
        id: newId("lg"),
        date: date, time: time,
        type: r.LogType == null ? "انتقال" : String(r.LogType),
        name: r.LogName == null ? "" : String(r.LogName),
        desc: r.LogDesc == null ? "" : String(r.LogDesc),
        userId: adminId || "bak_admin"
      });
      logCount++;
    });
    put("logs", logRows);
    stat("logs", logCount);

    /* ---------- کاربران و دسترسی‌ها: دست‌نخورده ---------- */
    put("users", cur.users || []);
    put("userAccesses", cur.userAccesses || []);
    if (mode === "replace") {
      /* کاربر فعلی باید باقی بماند — اگر جداول فعلی خالی بود شناسهٔ لاگ ساختگی می‌ماند */
    }

    /* خدمات — اپ اصلی جدول خدمت ندارد */
    put("services", cur.services || []);

    return { tables: out, stats: stats, warnings: warnings, mode: mode };
  };

  /* ============================================================
     بخش ۲٫۵ — تشخیص نوع فایل .bak (خالص — در Node هم قابل اجرا)
     امضای نسخهٔ پشتیبان خود برنامه: بایت‌های «ZENBAK1\n» در ابتدای فایل
     (یا فایل‌های قدیمی متنی JSON با همان ساختار) — در غیر این صورت اگر
     امضای پایگاه‌دادهٔ Access (Standard Jet DB / Standard ACE DB) بود،
     نوع دوم است؛ هیچ نوع دیگری پذیرفته نمی‌شود.
     ============================================================ */
  var ZENBAK_MAGIC = [0x5A, 0x45, 0x4E, 0x42, 0x41, 0x4B, 0x31, 0x0A]; /* ZENBAK1\n */

  function latin1At(u8, off, len) {
    var s = "";
    for (var i = off; i < off + len && i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return s;
  }

  function utf8Bytes(s) {
    if (typeof TextEncoder === "function") return new TextEncoder().encode(s);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 128) out.push(c);
      else if (c < 2048) { out.push(192 | (c >> 6), 128 | (c & 63)); }
      else if (c >= 55296 && c < 57344 && i + 1 < s.length) {
        c = 65536 + ((c - 55296) << 10) + (s.charCodeAt(++i) - 57344);
        out.push(240 | (c >> 18), 128 | ((c >> 12) & 63), 128 | ((c >> 6) & 63), 128 | (c & 63));
      } else out.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
    }
    return new Uint8Array(out);
  }

  function utf8DecodeFrom(u8, a, b) {
    try { return new TextDecoder("utf-8").decode(u8.subarray(a, b)); } catch (e) {}
    var s = "", i = a;
    while (i < b) {
      var c = u8[i];
      if (c < 128) { s += String.fromCharCode(c); i++; }
      else if ((c & 224) === 192) { s += String.fromCharCode(((c & 31) << 6) | (u8[i + 1] & 63)); i += 2; }
      else if ((c & 240) === 224) { s += String.fromCharCode(((c & 15) << 12) | ((u8[i + 1] & 63) << 6) | (u8[i + 2] & 63)); i += 3; }
      else {
        var cp = ((c & 7) << 18) | ((u8[i + 1] & 63) << 12) | ((u8[i + 2] & 63) << 6) | (u8[i + 3] & 63);
        s += String.fromCharCode(55296 + ((cp - 65536) >> 10), 56320 + ((cp - 65536) & 1023)); i += 4;
      }
    }
    return s;
  }

  function bytesHex(u8, n) {
    var s = "", i, m = Math.min(n || 16, u8.length);
    for (i = 0; i < m; i++) s += (u8[i] < 16 ? "0" : "") + u8[i].toString(16) + (i % 2 ? " " : "");
    return s.trim();
  }

  /* ============================================================
     بخش ۲٫۶ — بازکردن جریان DEFLATE خام (RFC 1951) — خالص، بدون وابستگی
     ============================================================ */
  function puffInflate(u8, inStart, inEnd) {
    var pos = inStart || 0, end = (inEnd === undefined || inEnd > u8.length) ? u8.length : inEnd;
    var bitbuf = 0, bitcnt = 0;
    var out = new Uint8Array(Math.max(4096, u8.length));
    var outLen = 0;
    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

    function grow(need) {
      if (outLen + need <= out.length) return;
      var cap = out.length;
      while (cap < outLen + need) cap *= 2;
      var nout = new Uint8Array(cap);
      nout.set(out.subarray(0, outLen));
      out = nout;
    }
    function bits(need) {
      var val = bitbuf;
      while (bitcnt < need) {
        if (pos >= end) throw new Error("inflate: out of input");
        val |= u8[pos++] << bitcnt;
        bitcnt += 8;
      }
      bitbuf = val >>> need;
      bitcnt -= need;
      return val & ((1 << need) - 1);
    }
    function buildHuff(lengths, n) {
      var count = new Array(16);
      for (var i = 0; i < 16; i++) count[i] = 0;
      var sym = [];
      for (i = 0; i < n; i++) count[lengths[i]]++;
      if (count[0] === n) return { count: count, symbol: sym };
      var left = 1, l;
      for (l = 1; l <= 15; l++) { left <<= 1; left -= count[l]; if (left < 0) throw new Error("inflate: over-subscribed code"); }
      var offs = new Array(16);
      offs[1] = 0;
      for (l = 1; l < 15; l++) offs[l + 1] = offs[l] + count[l];
      for (i = 0; i < n; i++) if (lengths[i]) sym[offs[lengths[i]]++] = i;
      return { count: count, symbol: sym };
    }
    function decodeSym(h) {
      var code = 0, first = 0, index = 0, l, cnt;
      for (l = 1; l <= 15; l++) {
        code |= bits(1);
        cnt = h.count[l];
        if (code - first < cnt) return h.symbol[index + (code - first)];
        index += cnt;
        first = (first + cnt) << 1;
        code <<= 1;
      }
      throw new Error("inflate: bad code");
    }
    var litHuff = null, distHuff = null;
    function makeFixed() {
      var ll = new Array(288), i;
      for (i = 0; i < 144; i++) ll[i] = 8;
      for (; i < 256; i++) ll[i] = 9;
      for (; i < 280; i++) ll[i] = 7;
      for (; i < 288; i++) ll[i] = 8;
      litHuff = buildHuff(ll, 288);
      var dl = new Array(30);
      for (i = 0; i < 30; i++) dl[i] = 5;
      distHuff = buildHuff(dl, 30);
    }
    function makeDynamic() {
      var order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      var nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      if (nlen > 286 || ndist > 30) throw new Error("inflate: bad counts");
      var cl = new Array(19);
      for (var i = 0; i < 19; i++) cl[i] = 0;
      for (i = 0; i < ncode; i++) cl[order[i]] = bits(3);
      var clH = buildHuff(cl, 19);
      var ll = new Array(nlen + ndist), idx = 0;
      while (idx < nlen + ndist) {
        var s = decodeSym(clH);
        if (s < 16) { ll[idx++] = s; continue; }
        var rep = 0, val = 0;
        if (s === 16) { if (idx === 0) throw new Error("inflate: no last len"); val = ll[idx - 1]; rep = 3 + bits(2); }
        else if (s === 17) { val = 0; rep = 3 + bits(3); }
        else { val = 0; rep = 11 + bits(7); }
        while (rep-- && idx < nlen + ndist) ll[idx++] = val;
      }
      if (ll[256] === 0) throw new Error("inflate: missing EOB code");
      litHuff = buildHuff(ll, nlen);
      distHuff = buildHuff(ll.slice(nlen), ndist);
    }
    function stored() {
      bitbuf = 0; bitcnt = 0;
      if (pos + 4 > end) throw new Error("inflate: bad stored block");
      var len = u8[pos] | (u8[pos + 1] << 8);
      if (pos + 4 + len > end) throw new Error("inflate: stored overflow");
      grow(len);
      out.set(u8.subarray(pos + 4, pos + 4 + len), outLen);
      outLen += len;
      pos += 4 + len;
    }
    function codes() {
      while (true) {
        var sym = decodeSym(litHuff);
        if (sym < 256) { grow(1); out[outLen++] = sym; }
        else if (sym === 256) return;
        else {
          sym -= 257;
          if (sym >= 29) throw new Error("inflate: bad length code");
          var len = LBASE[sym] + (LEXT[sym] ? bits(LEXT[sym]) : 0);
          var ds = decodeSym(distHuff);
          if (ds >= 30) throw new Error("inflate: bad distance code");
          var dist = DBASE[ds] + (DEXT[ds] ? bits(DEXT[ds]) : 0);
          if (dist > outLen) throw new Error("inflate: distance too far");
          grow(len);
          var from = outLen - dist;
          while (len--) { out[outLen++] = out[from++]; }
        }
      }
    }
    do {
      var last = bits(1), type = bits(2);
      if (type === 0) stored();
      else if (type === 1) { makeFixed(); codes(); }
      else if (type === 2) { makeDynamic(); codes(); }
      else throw new Error("inflate: bad block type");
    } while (!last);
    return out.subarray(0, outLen);
  }

  /* --- GZip (RFC 1952) --- */
  function gunzipBytes(u8) {
    if (u8.length < 18 || u8[0] !== 0x1f || u8[1] !== 0x8b || u8[2] !== 8) throw new Error("gzip: header mismatch");
    var flg = u8[3], p = 10;
    if (flg & 4) { p += 2 + (u8[p] | (u8[p + 1] << 8)); }
    if (flg & 8) { while (p < u8.length && u8[p]) p++; p++; }
    if (flg & 16) { while (p < u8.length && u8[p]) p++; p++; }
    if (flg & 2) p += 2;
    if (p >= u8.length) throw new Error("gzip: truncated header");
    return puffInflate(u8, p, u8.length);
  }

  /* --- ZIP (PK — خروجی Ionic.Zip اپ مبدأ) --- */
  function zipReadEntries(u8) {
    var i = u8.length - 22, minPos = Math.max(0, u8.length - 22 - 65557), eocd = -1;
    for (; i >= minPos; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("zip: EOCD not found");
    function u16(o) { return u8[o] | (u8[o + 1] << 8); }
    function u32(o) { return ((u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0); }
    var total = u16(eocd + 10);
    var cdSize = u32(eocd + 12), cdOff = u32(eocd + 16);
    var delta = eocd - cdSize - cdOff;
    if (delta < 0) delta = 0;
    var p = cdOff + delta, entries = [];
    for (var k = 0; k < total && p + 46 <= u8.length; k++) {
      if (!(u8[p] === 0x50 && u8[p + 1] === 0x4b && u8[p + 2] === 0x01 && u8[p + 3] === 0x02)) break;
      var flags = u16(p + 8), method = u16(p + 10);
      var csize = u32(p + 20), usize = u32(p + 24);
      var nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32);
      var lho = u32(p + 42), crc = u32(p + 16), modT = u16(p + 12);
      var name = utf8DecodeFrom(u8, p + 46, p + 46 + nameLen);
      var aes = null, q = p + 46 + nameLen, qEnd = q + extraLen;
      while (q + 4 <= qEnd) {
        var hid = u16(q), hsz = u16(q + 2);
        if (hid === 0x9901 && hsz >= 7) aes = { strength: u8[q + 8], realMethod: u16(q + 9) };
        q += 4 + hsz;
      }
      entries.push({ name: name, flags: flags, method: method, csize: csize, usize: usize, lho: lho + delta, crc: crc, modT: modT, aes: aes });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /* رمزگذاری سنتی ZIP (ZipCrypto) — همگام */
  function zipCryptoDecrypt(data, password, crc, modT) {
    var keys = [0x12345678, 0x23456789, 0x34567890];
    /* به‌روزرسانی کامل PKWARE — هر سه کلید */
    function upd(c) {
      keys[0] = ((keys[0] >>> 8) ^ CRC32_TAB[(keys[0] ^ c) & 0xff]) >>> 0;
      keys[1] = (keys[1] + (keys[0] & 0xff)) >>> 0;
      keys[1] = (Math.imul(keys[1], 134775817) + 1) >>> 0;
      keys[2] = ((keys[2] >>> 8) ^ CRC32_TAB[(keys[2] ^ ((keys[1] >>> 24) & 0xff)) & 0xff]) >>> 0;
    }
    var pw = utf8Bytes(password);
    for (var i = 0; i < pw.length; i++) upd(pw[i]);
    var out = new Uint8Array(data.length);
    for (i = 0; i < data.length; i++) {
      /* بایت کلید مطابق ZIP: t = keys[1]|2 ؛ kb = ((t*(t^1))>>>8)&0xff */
      var t = (keys[1] & 0xffff) | 2;
      var kb = ((t * (t ^ 1)) >>> 8) & 0xff;
      var d = data[i] ^ kb;
      upd(d);
      out[i] = d;
    }
    /* صحت سرآیند ۱۲ بایتی: بایت آخر با CRC یا ساعت فایل */
    var chk = out[11];
    var a = (crc >>> 24) & 0xff, b = (modT >> 8) & 0xff;
    if (chk !== a && chk !== b) throw new Error("zip: wrong password");
    return out.subarray(12);
  }
  var CRC32_TAB = (function () {
    var t = new Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  /* رمزگذاری AES وین‌زیپ — خالص JS با شمارندهٔ لیتل‌اندین (مطابق Ionic.Zip/WinZip واقعی) */
  var AES_SBOX = (function () {
    function rotl8(x, b) { return (((x << b) | (x >>> (8 - b))) & 0xff); }
    var s = new Uint8Array(256);
    var p = 1, q = 1;
    do {
      p = (p ^ ((p << 1) & 0xff) ^ ((p & 0x80) ? 0x1b : 0)) & 0xff; /* p *= 3 */
      q = (q ^ ((q << 1) & 0xff)) & 0xff;
      q = (q ^ ((q << 2) & 0xff)) & 0xff;
      q = (q ^ ((q << 4) & 0xff)) & 0xff;
      if (q & 0x80) q = (q ^ 0x09) & 0xff; /* q *= 254 */
      var x = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4)) & 0xff;
      s[p] = (x ^ 0x63) & 0xff;
    } while (p !== 1);
    s[0] = 0x63;
    return s;
  })();
  function aesExpandKey(key) {
    var nk = key.length >> 2;
    var nr = nk + 6;
    var w = new Uint32Array(4 * (nr + 1));
    for (var i = 0; i < nk; i++) {
      w[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    }
    var rcon = 1;
    function xt(a) { return ((a << 1) ^ ((a & 0x80) ? 0x11b : 0)) & 0xff; }
    for (i = nk; i < 4 * (nr + 1); i++) {
      var t = w[i - 1];
      if (i % nk === 0) {
        t = ((t << 8) | (t >>> 24)) >>> 0;
        t = ((AES_SBOX[(t >>> 24) & 0xff] << 24) | (AES_SBOX[(t >>> 16) & 0xff] << 16) | (AES_SBOX[(t >>> 8) & 0xff] << 8) | AES_SBOX[t & 0xff]) >>> 0;
        t = (t ^ ((rcon << 24) >>> 0)) >>> 0;
        rcon = xt(rcon);
      } else if (nk > 6 && (i % nk) === 4) {
        t = ((AES_SBOX[(t >>> 24) & 0xff] << 24) | (AES_SBOX[(t >>> 16) & 0xff] << 16) | (AES_SBOX[(t >>> 8) & 0xff] << 8) | AES_SBOX[t & 0xff]) >>> 0;
      }
      w[i] = ((w[i - nk] ^ t) >>> 0);
    }
    return { w: w, nr: nr };
  }
  function aesAddRoundKey(st, w, round) {
    for (var c = 0; c < 4; c++) {
      var k = w[round * 4 + c];
      st[4 * c] ^= (k >>> 24) & 0xff;
      st[4 * c + 1] ^= (k >>> 16) & 0xff;
      st[4 * c + 2] ^= (k >>> 8) & 0xff;
      st[4 * c + 3] ^= k & 0xff;
    }
  }
  function aesSubBytes(st) {
    for (var i = 0; i < 16; i++) st[i] = AES_SBOX[st[i]];
  }
  function aesShiftRows(st) {
    var t;
    /* سطر ۱: چرخش به چپ ۱ */
    t = st[1]; st[1] = st[5]; st[5] = st[9]; st[9] = st[13]; st[13] = t;
    /* سطر ۲: چرخش به چپ ۲ */
    t = st[2]; st[2] = st[10]; st[10] = t;
    t = st[6]; st[6] = st[14]; st[14] = t;
    /* سطر ۳: چرخش به چپ ۳ (راست ۱) */
    t = st[3]; st[3] = st[15]; st[15] = st[11]; st[11] = st[7]; st[7] = t;
  }
  function aesMixColumns(st) {
    function xt(a) { return ((a << 1) ^ ((a & 0x80) ? 0x11b : 0)) & 0xff; }
    for (var c = 0; c < 4; c++) {
      var a = st[4 * c], b = st[4 * c + 1], d = st[4 * c + 2], e = st[4 * c + 3];
      /* [2 3 1 1; 1 2 3 1; 1 1 2 3; 3 1 1 2] × [a b d e] */
      st[4 * c] = (xt(a) ^ (xt(b) ^ b) ^ d ^ e) & 0xff;
      st[4 * c + 1] = (a ^ xt(b) ^ (xt(d) ^ d) ^ e) & 0xff;
      st[4 * c + 2] = (a ^ b ^ xt(d) ^ (xt(e) ^ e)) & 0xff;
      st[4 * c + 3] = ((xt(a) ^ a) ^ b ^ d ^ xt(e)) & 0xff;
    }
  }
  function aesEncryptBlock(ctx, input, out, outOff) {
    var st = new Uint8Array(16);
    st.set(input.subarray ? input.subarray(0, 16) : input);
    aesAddRoundKey(st, ctx.w, 0);
    for (var round = 1; round < ctx.nr; round++) {
      aesSubBytes(st);
      aesShiftRows(st);
      aesMixColumns(st);
      aesAddRoundKey(st, ctx.w, round);
    }
    aesSubBytes(st);
    aesShiftRows(st);
    aesAddRoundKey(st, ctx.w, ctx.nr);
    out.set(st, outOff);
  }
  function aesCtrXor(key, data, start, end) {
    /* شمارندهٔ ۱۲۸بیت لیتل‌اندین از ۱ — مطابق Counter.new(nbits=128, little_endian=True) پایتون و Ionic.Zip */
    var ctx = aesExpandKey(key);
    var cnt = new Uint8Array(16);
    cnt[0] = 1;
    var out = new Uint8Array(end - start);
    var ks = new Uint8Array(16);
    for (var off = start; off < end; off += 16) {
      aesEncryptBlock(ctx, cnt, ks, 0);
      var n = Math.min(16, end - off);
      for (var i = 0; i < n; i++) out[off - start + i] = data[off + i] ^ ks[i];
      /* افزایش لیتل‌اندین */
      for (var c = 0; c < 16; c++) {
        cnt[c] = (cnt[c] + 1) & 0xff;
        if (cnt[c] !== 0) break;
      }
    }
    return out;
  }
  /* PBKDF2-HMAC-SHA1 — ۱۰۰۰ تکرار */
  function deriveAesKey(pw, salt, dkLen) {
    return Promise.resolve().then(function () {
      var blockCount = Math.ceil(dkLen / 20);
      var out = new Uint8Array(dkLen);
      for (var blk = 1; blk <= blockCount; blk++) {
        var acc = new Uint8Array(salt.length + 4);
        acc.set(salt);
        acc[salt.length] = 0; acc[salt.length + 1] = 0; acc[salt.length + 2] = 0; acc[salt.length + 3] = blk;
        var prev = hmacSha1Sync(pw, acc);
        var x = new Uint8Array(20);
        x.set(prev);
        for (var it = 1; it < 1000; it++) {
          prev = hmacSha1Sync(pw, prev);
          for (var t = 0; t < 20; t++) x[t] ^= prev[t];
        }
        var off = (blk - 1) * 20;
        for (var j = 0; j < 20 && off + j < dkLen; j++) out[off + j] = x[j];
      }
      return out;
    });
  }
  /* SHA-1 همگام (پیاده‌سازی کلاسیک) */
  function sha1Sync(msg) {
    function rol(n, b) { return ((n << b) | (n >>> (32 - b))) >>> 0; }
    var h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
    var len = msg.length;
    var padded = new Uint8Array((((len + 8) >> 6) + 1) * 64);
    padded.set(msg);
    padded[len] = 0x80;
    var bitLen = len * 8;
    padded[padded.length - 4] = (bitLen >>> 24) & 0xff;
    padded[padded.length - 3] = (bitLen >>> 16) & 0xff;
    padded[padded.length - 2] = (bitLen >>> 8) & 0xff;
    padded[padded.length - 1] = bitLen & 0xff;
    var w = new Array(80);
    for (var i = 0; i < padded.length; i += 64) {
      for (var j = 0; j < 16; j++) {
        w[j] = ((padded[i + 4 * j] << 24) | (padded[i + 4 * j + 1] << 16) | (padded[i + 4 * j + 2] << 8) | padded[i + 4 * j + 3]) >>> 0;
      }
      for (j = 16; j < 80; j++) w[j] = rol(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
      var a = h0, b = h1, c = h2, d = h3, e = h4, f, k, temp;
      for (j = 0; j < 80; j++) {
        if (j < 20) { f = (b & c) | (~b & d); k = 0x5A827999; }
        else if (j < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; }
        else if (j < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; }
        else { f = b ^ c ^ d; k = 0xCA62C1D6; }
        temp = (rol(a, 5) + (f >>> 0) + e + k + w[j]) >>> 0;
        e = d; d = c; c = rol(b, 30); b = a; a = temp;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
    }
    var out = new Uint8Array(20);
    [h0, h1, h2, h3, h4].forEach(function (v, idx) {
      out[idx * 4] = (v >>> 24) & 0xff; out[idx * 4 + 1] = (v >>> 16) & 0xff; out[idx * 4 + 2] = (v >>> 8) & 0xff; out[idx * 4 + 3] = v & 0xff;
    });
    return out;
  }
  function hmacSha1Sync(key, msg) {
    var blockLen = 64;
    var k0 = key.length > blockLen ? sha1Sync(key) : key;
    var k = new Uint8Array(blockLen);
    k.set(k0); /* صفر-padding — کلید هرگز چرخه‌ای تکرار نمی‌شود */
    var ipad = new Uint8Array(blockLen), opad = new Uint8Array(blockLen);
    for (var i = 0; i < blockLen; i++) {
      ipad[i] = (k[i] ^ 0x36) & 0xff;
      opad[i] = (k[i] ^ 0x5c) & 0xff;
    }
    var innerMsg = new Uint8Array(blockLen + msg.length);
    innerMsg.set(ipad); innerMsg.set(msg, blockLen);
    var inner = sha1Sync(innerMsg);
    var outerMsg = new Uint8Array(blockLen + 20);
    outerMsg.set(opad); outerMsg.set(inner, blockLen);
    return sha1Sync(outerMsg);
  }
  function aesZipDecrypt(u8, e, password) {
    var keyBits = e.aes.strength === 1 ? 128 : e.aes.strength === 2 ? 192 : 256;
    var keyLen = keyBits >> 3;
    function lhOffsets() {
      var lh = e.lho;
      function u16(o) { return u8[o] | (u8[o + 1] << 8); }
      var nameLen = u16(lh + 26), extraLen = u16(lh + 28);
      return lh + 30 + nameLen + extraLen;
    }
    var start = lhOffsets();
    var raw = u8.subarray(start, start + e.csize);
    var saltLen = keyLen >> 1;
    var salt = raw.subarray(0, saltLen);
    var verify = raw.subarray(saltLen, saltLen + 2);
    var data = raw.subarray(saltLen + 2, raw.length - 10);
    var authStored = raw.subarray(raw.length - 10);
    var dkLen = 2 * keyLen + 2;
    return deriveAesKey(utf8Bytes(password), salt, dkLen).then(function (kv) {
      var aesKey = kv.subarray(0, keyLen);
      var macKey = kv.subarray(keyLen, 2 * keyLen);
      var pwVerify = kv.subarray(2 * keyLen, 2 * keyLen + 2);
      if (pwVerify[0] !== verify[0] || pwVerify[1] !== verify[1]) throw new Error("zip-aes: wrong password");
      var mac = hmacSha1Sync(macKey, data); /* روی متن رمز شده */
      for (var i = 0; i < 10; i++) if (mac[i] !== authStored[i]) throw new Error("zip-aes: auth mismatch");
      return aesCtrXor(aesKey, data, 0, data.length);
    });
  }

  /* --- امضای پایگاه‌دادهٔ Access در هر جابه‌جایی --- */
  function sniffMdbOffset(u8, limit) {
    var m = Math.min(limit || 8192, u8.length - 19);
    for (var i = 0; i <= m; i++) {
      if (u8[i] === 0x00 && u8[i + 1] === 0x01 && u8[i + 2] === 0x00 && u8[i + 3] === 0x00 &&
          u8[i + 4] === 0x53 && u8[i + 5] === 0x74 && u8[i + 6] === 0x61) {
        var t = latin1At(u8, i + 4, 15);
        if (/^Standard (Jet DB|ACE DB)/.test(t)) return i;
      }
    }
    return -1;
  }

  function zenBakDetect(buf) {
    var u8 = new Uint8Array(buf);
    var hasMagic = u8.length > ZENBAK_MAGIC.length;
    if (hasMagic) {
      for (var i = 0; i < ZENBAK_MAGIC.length; i++) {
        if (u8[i] !== ZENBAK_MAGIC[i]) { hasMagic = false; break; }
      }
    }
    function tryZenbak(from) {
      try {
        var txt = "";
        if (typeof TextDecoder === "function") {
          txt = new TextDecoder("utf-8").decode(new Uint8Array(u8.buffer, u8.byteOffset + from, u8.length - from));
        } else {
          txt = decodeURIComponent(escape(latin1At(u8, from, u8.length - from)));
        }
        var j = JSON.parse(txt);
        if (j && j.tables && Array.isArray(j.tables.users)) return { type: "zenbak", tables: j.tables };
      } catch (e) {}
      return null;
    }
    if (hasMagic) {
      var z = tryZenbak(ZENBAK_MAGIC.length);
      if (z) return z;
      return null;
    }
    /* فایل‌های متنی قدیمی (بدون امضا) — فقط اگر JSON معتبر خود برنامه باشد */
    if (u8.length && (u8[0] === 0x7B || u8[0] === 0xEF)) {
      var z2 = tryZenbak(u8[0] === 0xEF ? 3 : 0); /* BOM */
      if (z2) return z2;
    }
    /* امضای پایگاه‌دادهٔ Access در ابتدای فایل (سرآیند استاندارد در بایت ۰ است) */
    var sig4 = latin1At(u8, 4, 15), sig0 = latin1At(u8, 0, 15);
    if (/^Standard (Jet DB|ACE DB)/.test(sig4) || /^Standard (Jet DB|ACE DB)/.test(sig0)) {
      return { type: "mdb", offset: 0 };
    }
    /* ZIP — خروجی Ionic.Zip اپ مبدأ */
    if (u8.length > 4 && u8[0] === 0x50 && u8[1] === 0x4b && (u8[2] === 3 || u8[2] === 5 || u8[2] === 7)) {
      return { type: "zip", offset: 0 };
    }
    /* GZip */
    if (u8.length > 10 && u8[0] === 0x1f && u8[1] === 0x8b && u8[2] === 8) {
      return { type: "gzip", offset: 0 };
    }
    /* اسکن عمیق: سرآیند اضافه پیش از دادهٔ اصلی (تا ۶۴KB) */
    var deep = Math.min(65536, u8.length);
    var mo = sniffMdbOffset(u8, deep);
    if (mo >= 0) return { type: "mdb", offset: mo };
    for (i = 0; i + 4 < deep; i++) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && (u8[i + 2] === 3 || u8[i + 2] === 5 || u8[i + 2] === 7) && (u8[i + 3] === 4 || u8[i + 3] === 6 || u8[i + 3] === 8)) {
        return { type: "zip", offset: i };
      }
      if (u8[i] === 0x1f && u8[i + 1] === 0x8b && u8[i + 2] === 8) {
        return { type: "gzip", offset: i };
      }
    }
    /* قالب‌های فشردهٔ شناخته‌شدهٔ غیرقابل پشتیبانی */
    if (u8.length > 6 && u8[0] === 0x37 && u8[1] === 0x7a && u8[2] === 0xbc && u8[3] === 0xaf) return { type: "7z" };
    if (u8.length > 7 && u8[0] === 0x52 && u8[1] === 0x61 && u8[2] === 0x72 && u8[3] === 0x21) return { type: "rar" };
    if (u8.length > 16 && latin1At(u8, 0, 16) === "SQLite format 3\0") return { type: "sqlite" };
    return null;
  }
  CORE.zenBakDetect = zenBakDetect;
  root.zenBakDetect = zenBakDetect;

  /* ============================================================
     بخش ۲٫۷ — بازکردن ظرف‌های پشتیبان (نامتقارن): ZIP / GZip / MDB
     خروجی: {kind:"zenbak", tables} | {kind:"mdb", u8}
            | {kind:"needpassword", reason}  | خطا با توضیح فارسی
     ============================================================ */
  function diagOf(u8, f) {
    return "حجم فایل: " + u8.length + " بایت" + (f ? "، نام: " + f : "") + "، بایت‌های آغازین: " + bytesHex(u8, 16);
  }
  function mdbSized(u8, offset) {
    return { kind: "mdb", u8: u8.subarray(offset || 0), container: (offset ? "mdb-prefixed" : "mdb") };
  }
  function pickZipEntry(entries) {
    var cands = entries.filter(function (e) { return !e.name.endsWith("/") && (e.usize > 0 || e.csize > 0); });
    /* اولویت: پسوند پایگاه‌داده / پشتیبان، سپس بزرگ‌ترین */
    cands.sort(function (a, b) {
      function score(e) {
        var n = e.name.toLowerCase();
        if (/\.mdb$/.test(n) || /\.accdb$/.test(n)) return 0;
        if (/\.bak$/.test(n)) return 1;
        if (/\.dat$/.test(n)) return 2;
        return 5;
      }
      return (score(a) - score(b)) || (b.usize - a.usize);
    });
    return cands[0] || null;
  }
  function zipEntryBytes(u8, e, password) {
    if ((e.flags & 1) && !e.aes && !password) throw new Error("NEEDPW");
    function u16(o) { return u8[o] | (u8[o + 1] << 8); }
    var lh = e.lho;
    if (!(u8[lh] === 0x50 && u8[lh + 1] === 0x4b && u8[lh + 2] === 0x03 && u8[lh + 3] === 0x04)) throw new Error("zip: bad local header");
    var nameLen = u16(lh + 26), extraLen = u16(lh + 28);
    var dataStart = lh + 30 + nameLen + extraLen;
    var data = u8.subarray(dataStart, dataStart + e.csize);
    if (e.aes && (e.flags & 1)) {
      /* نامتقارن — فقط از مسیر aesZipDecrypt */
      return null;
    }
    if (e.flags & 1) {
      if (!password) throw new Error("NEEDPW");
      var d = zipCryptoDecrypt(data, password, e.crc, e.modT);
      return (e.method === 8) ? puffInflate(d, 0, d.length) : d;
    }
    if (e.method === 0) return data;
    if (e.method === 8) return puffInflate(u8, dataStart, dataStart + e.csize);
    throw new Error("zip: روش فشرده‌سازی پشتیبانی نمی‌شود (method=" + e.method + ")");
  }
  function unwrapOne(u8, offset, password, depth) {
    var seg = offset ? u8.subarray(offset) : u8;
    var det = zenBakDetect(seg.buffer.slice(seg.byteOffset, seg.byteOffset + seg.length));
    if (!det) throw new Error("UNKNOWN " + diagOf(seg, ""));
    if (det.type === "zenbak") return { kind: "zenbak", tables: det.tables };
    if (det.type === "mdb") return mdbSized(seg, det.offset || 0);
    if (det.type === "gzip") {
      if (depth >= 2) throw new Error("DEPTH");
      var inner = gunzipBytes(seg);
      return unwrapOne(inner, 0, password, depth + 1);
    }
    if (det.type === "zip") {
      if (depth >= 2) throw new Error("DEPTH");
      var entries = zipReadEntries(seg);
      if (!entries.length) throw new Error("zip: فایل خالی است — " + diagOf(seg, ""));
      var anyEnc = entries.some(function (e) { return (e.flags & 1) !== 0; });
      var anyAes = entries.some(function (e) { return e.aes && (e.flags & 1); });
      var e = pickZipEntry(entries);
      if (!e) throw new Error("zip: ردیف معتبر پیدا نشد — " + entries.map(function (x) { return x.name; }).slice(0, 8).join("، "));
      if (anyEnc && !password) return { kind: "needpassword", reason: anyAes ? "aes" : "zip", names: entries.map(function (x) { return x.name; }) };
      if (e.aes && (e.flags & 1)) {
        if (typeof crypto === "undefined" || !crypto.subtle) {
          /* crypto.subtle لازم نیست — AES خالص JS است؛ فقط محیط بدون Uint8Array نباید برسد */
        }
        return aesZipDecrypt(seg, e, password).then(function (plain) {
          /* روش فشرده‌سازی واقعی داخل فیلد AES است (۹۹ در سرآیند، روش اصلی جدا) */
          var bytes = (e.aes.realMethod === 8) ? puffInflate(plain, 0, plain.length) : plain;
          return unwrapOne(bytes, 0, password, depth + 1);
        });
      }
      var bytes = zipEntryBytes(seg, e, password);
      return unwrapOne(bytes, 0, password, depth + 1);
    }
    throw new Error("FORMAT " + det.type + " — " + diagOf(seg, ""));
  }
  function zenBakUnwrap(buf, password) {
    var u8 = new Uint8Array(buf);
    return Promise.resolve().then(function () {
      return unwrapOne(u8, 0, password || null, 0);
    }).catch(function (e) {
      if (e && /^NEEDPW/.test(e.message)) return { kind: "needpassword", reason: "zip" };
      var msg = (e && e.message) || "خواندن فایل ناموفق بود";
      if (/^UNKNOWN/.test(msg)) {
        throw new Error("این فایل یک نسخهٔ پشتیبان معتبر .bak نیست — " + diagOf(u8, "") + " — فایل پشتیبان (.bak) را از برنامهٔ مبدأ تهیه کنید");
      }
      if (/^FORMAT 7z/.test(msg)) throw new Error("فایل پشتیبان با فشرده‌ساز 7-Zip ساخته شده و در این نسخه پشتیبانی نمی‌شود — لطفاً نسخهٔ پشتیبان را بدون 7z تهیه کنید");
      if (/^FORMAT rar/.test(msg)) throw new Error("فایل پشتیبان با RAR ساخته شده و در این نسخه پشتیبانی نمی‌شود");
      if (/^FORMAT sqlite/.test(msg)) throw new Error("فایل از نوع پایگاه‌دادهٔ SQLite است — نسخهٔ پشتیبان این برنامه از نوع Access یا ZIP آن است");
      if (/^DEPTH/.test(msg)) throw new Error("فایل پشتیبان چندلایه است و باز نشد — " + diagOf(u8, ""));
      if (/wrong password/.test(msg)) return { kind: "needpassword", reason: "zip", wrong: true };
      throw e;
    });
  }
  CORE.zenBakUnwrap = zenBakUnwrap;
  CORE.__test = {
    sha1Sync: sha1Sync,
    hmacSha1Sync: hmacSha1Sync,
    deriveAesKey: deriveAesKey,
    aesCtrXor: aesCtrXor,
    aesExpandKey: aesExpandKey,
    aesEncryptBlock: aesEncryptBlock,
    zipCryptoDecrypt: zipCryptoDecrypt
  };
  root.zenBakUnwrap = zenBakUnwrap;
  CORE.puffInflate = puffInflate;
  CORE.gunzipBytes = gunzipBytes;
  CORE.zipReadEntries = zipReadEntries;
  CORE.zipEntryBytes = zipEntryBytes;
  CORE.sniffMdbOffset = sniffMdbOffset;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = CORE;
  }


  /* ============================================================
     بخش ۳ — رابط کاربری (فقط در مرورگر)
     ============================================================ */
  if (typeof document === "undefined" || !root) {
    if (typeof module !== "undefined" && module.exports) module.exports = CORE;
    return;
  }

  var doc = document;

  function h(tag, style, text) {
    var e = doc.createElement(tag);
    if (style) e.style.cssText = style;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function toast(msg, isErr) {
    try { if (window.AndroidBridge && window.AndroidBridge.toast) { window.AndroidBridge.toast(msg); return; } } catch (e) {}
    var t = h("div", "position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:" + (isErr ? "#dc2626" : "#111827") + ";color:#fff;padding:9px 16px;border-radius:12px;font-size:13px;z-index:99999;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:88vw;text-align:center", msg);
    doc.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4200);
  }

  /* ذخیرهٔ فایل — مسیر بومی اندروید یا دانلود مرورگر */
  function saveFile(name, blob) {
    if (window.AndroidBridge && window.AndroidBridge.saveFile && blob.arrayBuffer) {
      return blob.arrayBuffer().then(function (buf) {
        var u8 = new Uint8Array(buf), s = "";
        for (var i = 0; i < u8.length; i += 32768) {
          s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 32768)));
        }
        window.AndroidBridge.saveFile(name, btoa(s));
        return true;
      });
    }
    var a = doc.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    return Promise.resolve(true);
  }

  function api(method, url, body) {
    var opt = { method: method };
    if (body !== undefined) {
      opt.headers = { "Content-Type": "application/json" };
      opt.body = JSON.stringify(body);
    }
    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : "خطا در ارتباط با موتور برنامه");
        return j;
      });
    });
  }

  /* ---------- پنل پشتیبان‌گیری و بازیابی ---------- */
  var openSheetEl = null;
  function closeSheet() {
    if (openSheetEl && openSheetEl.parentNode) openSheetEl.parentNode.removeChild(openSheetEl);
    openSheetEl = null;
  }
  function openSheet(title, build, wide) {
    closeSheet();
    var ov = h("div", "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px");
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = h("div", "background:#fff;border-radius:16px;width:" + (wide ? "640px" : "560px") + ";max-width:96vw;max-height:88vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3);direction:rtl");
    var head = h("div", "display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none");
    head.appendChild(h("div", "font-size:14px;font-weight:700;color:#111827", title));
    var x = h("button", "border:none;background:transparent;font-size:18px;cursor:pointer;color:#6b7280;padding:2px 6px", "×");
    x.addEventListener("click", closeSheet);
    head.appendChild(x);
    var body = h("div", "flex:1;overflow:auto;padding:14px 16px");
    var foot = h("div", "display:flex;gap:8px;justify-content:flex-start;padding:10px 16px;border-top:1px solid #e5e7eb;flex:none;background:#fafafa");
    sheet.appendChild(head); sheet.appendChild(body); sheet.appendChild(foot);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);
    openSheetEl = ov;
    build(body, foot);
    return { body: body, foot: foot, close: closeSheet };
  }

  var BTN = "border:1px solid #e5e7eb;background:#fff;color:#111827;border-radius:10px;padding:8px 14px;font-size:13px;cursor:pointer";
  var BTN_P = "border:1px solid #2563eb;background:#2563eb;color:#fff;border-radius:10px;padding:8px 14px;font-size:13px;cursor:pointer";

  function btn(foot, label, primary, onClick) {
    var b = h("button", primary ? BTN_P : BTN, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    foot.appendChild(b);
    return b;
  }

  function card(container, titleText, descText) {
    var c = h("div", "border:1px solid #e5e7eb;border-radius:14px;padding:14px;margin:0 0 12px 0;background:#fff");
    c.appendChild(h("div", "font-size:13px;font-weight:700;color:#111827;margin:0 0 4px 0", titleText));
    c.appendChild(h("div", "font-size:11.5px;color:#6b7280;line-height:1.7;margin:0 0 10px 0", descText));
    container.appendChild(c);
    return c;
  }

  function primaryBtn(container, label, onClick) {
    var b = h("button", BTN_P + ";width:100%", label);
    b.type = "button";
    b.addEventListener("click", function () {
      if (b.getAttribute("data-busy")) return;
      b.setAttribute("data-busy", "1");
      b.textContent = "لطفاً صبور باشید…";
      Promise.resolve().then(onClick).then(function () {
        b.removeAttribute("data-busy");
        b.textContent = label;
      }).catch(function (e) {
        b.removeAttribute("data-busy");
        b.textContent = label;
        toast((e && e.message) ? e.message : "عملیات ناموفق بود", true);
      });
    });
    container.appendChild(b);
    return b;
  }

  function todayJalaliStr() {
    try {
      var p = new Intl.DateTimeFormat("en-US-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      var a = String(p).split("/");
      return a[2].replace(/[^0-9]/g, "") + "/" + a[0] + "/" + a[1];
    } catch (e) { return null; }
  }

  /* شمارندهٔ فارسی */
  function faNum(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
  }

  /* ورودی فایل پنهان */
  function pickFile(accept, onPick) {
    var inp = doc.createElement("input");
    inp.type = "file";
    inp.accept = accept;
    inp.style.display = "none";
    doc.body.appendChild(inp);
    inp.addEventListener("change", function () {
      var f = inp.files && inp.files[0];
      doc.body.removeChild(inp);
      if (f) onPick(f);
    });
    inp.click();
  }

  function readAsArrayBuffer(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(new Error("خواندن فایل ناموفق بود")); };
      fr.readAsArrayBuffer(file);
    });
  }
  /* ---------- پیش‌نمایش و اجرای انتقال ---------- */
  function showBakPreview(parsed, fileName) {
    var res = CORE.mapBak(parsed.tables, { mode: "replace" }, { today: todayJalaliStr(), current: null });
    var labels = [
      ["persons", "اشخاص (مشتری/فروشنده)"],
      ["products", "کالاها و خدمات"],
      ["invoices", "فاکتورها (فروش/خرید/برگشتی)"],
      ["invoiceItems", "ردیف فاکتورها"],
      ["storeDocs", "اسناد انبار"],
      ["storeDocItems", "ردیف اسناد انبار"],
      ["financeDocs", "اسناد مالی (دریافت/پرداخت/هزینه/…)"],
      ["checks", "چک‌ها"],
      ["banks", "صندوق‌ها و حساب‌های بانکی"],
      ["checkbooks", "دفترهای چک"],
      ["bankTransfers", "انتقال بین حساب‌ها"],
      ["personDealings", "تعامل بین اشخاص"],
      ["commissions", "پورسانت بازاریابان"],
      ["formulas", "فرمول‌ها و قواعد تفکیک"],
      ["storeProducts", "موجودی انبار"],
      ["personGroups", "گروه اشخاص"],
      ["productGroups", "گروه و زیرگروه کالا"],
      ["units", "واحدهای شمارش"],
      ["costTypes", "عناوین هزینه"],
      ["incomeTypes", "عناوین درآمد"],
      ["assets", "دارایی‌ها"],
      ["tells", "دفترچه تلفن"],
      ["reminders", "یادآوری‌ها"],
      ["logs", "تاریخچه عملیات"]
    ];
    openSheet("بازیابی از فایل «" + fileName + "»", function (body, foot) {
      body.appendChild(h("div", "font-size:12px;color:#374151;margin:0 0 10px 0;line-height:1.8",
        "این فایل پشتیبان با موفقیت خوانده شد. اطلاعات زیر شناسایی و آمادهٔ انتقال است:"));
      var list = h("div", "border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;margin:0 0 12px 0");
      var any = false;
      labels.forEach(function (pair) {
        var n = res.stats[pair[0]] || 0;
        if (!n) return;
        any = true;
        var row = h("div", "display:flex;justify-content:space-between;padding:7px 12px;border-bottom:1px solid #f1f5f9;font-size:12.5px");
        row.appendChild(h("span", "color:#111827", pair[1]));
        row.appendChild(h("span", "color:#2563eb;font-weight:700", faNum(n)));
        list.appendChild(row);
      });
      if (!any) {
        body.appendChild(h("div", "font-size:12.5px;color:#dc2626;margin:0 0 10px 0", "در این فایل هیچ دادهٔ قابل انتقالی پیدا نشد."));
      } else {
        body.appendChild(list);
      }
      /* انتخاب حالت */
      var modeWrap = h("div", "margin:0 0 6px 0");
      modeWrap.appendChild(h("div", "font-size:12.5px;font-weight:700;color:#111827;margin:0 0 6px 0", "روش انتقال:"));
      var modeVal = "replace";
      function mkRadio(label, desc, val) {
        var w = h("label", "display:flex;gap:8px;align-items:flex-start;padding:9px 10px;border:1px solid #e5e7eb;border-radius:10px;margin:0 0 6px 0;cursor:pointer;background:#f9fafb");
        var r = doc.createElement("input");
        r.type = "radio"; r.name = "zenbak-mode"; r.value = val; r.checked = val === modeVal;
        r.style.cssText = "width:16px;height:16px;margin-top:2px;accent-color:#2563eb;flex:none";
        r.addEventListener("change", function () { if (r.checked) modeVal = val; });
        var tx = h("div", "flex:1");
        tx.appendChild(h("div", "font-size:12.5px;color:#111827", label));
        tx.appendChild(h("div", "font-size:11px;color:#6b7280;margin-top:2px;line-height:1.6", desc));
        w.appendChild(r); w.appendChild(tx);
        modeWrap.appendChild(w);
        return w;
      }
      mkRadio("جایگزینی کامل اطلاعات", "اطلاعات فعلی برنامه پاک می‌شود و فقط اطلاعات این فایل ثبت می‌گردد؛ کاربران و تنظیمات فعلی باقی می‌مانند.", "replace");
      mkRadio("ادغام با اطلاعات فعلی", "رکوردهای تکراری (هم‌نام/هم‌شماره) نادیده گرفته می‌شوند و بقیه به داده‌های فعلی اضافه می‌شود.", "merge");
      body.appendChild(modeWrap);
      body.appendChild(h("div", "font-size:11px;color:#9ca3af;line-height:1.7;margin:6px 0 0 0",
        "پیشنهاد: پیش از ادامه، از اطلاعات فعلی برنامه یک نسخهٔ پشتیبان .bak تهیه کنید."));

      btn(foot, "انصراف", false, function () { closeSheet(); });
      var go = null;
      if (any) {
        go = btn(foot, "شروع انتقال اطلاعات", true, function () {
          runImport(parsed, modeVal, fileName);
        });
      }
    }, true);
  }

  function runImport(parsed, mode, fileName) {
    closeSheet();
    var busy = h("div", "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99995;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px");
    var box = h("div", "background:#fff;border-radius:14px;padding:18px 22px;text-align:center;max-width:88vw");
    box.appendChild(h("div", "font-size:13.5px;font-weight:700;color:#111827", "در حال انتقال اطلاعات…"));
    box.appendChild(h("div", "font-size:12px;color:#6b7280;margin-top:6px", "این عملیات بسته به حجم اطلاعات ممکن است چند دقیقه طول بکشد؛ برنامه را نبندید."));
    busy.appendChild(box);
    doc.body.appendChild(busy);

    var steps = [];
    steps.push(function () { return api("GET", "/api/backup"); });
    steps.push(function (current) {
      var ctx = {
        today: todayJalaliStr(),
        current: mode === "merge" ? current.tables : { users: current.tables.users, userAccesses: current.tables.userAccesses, settings: current.tables.settings, services: current.tables.services, logs: current.tables.logs },
        userId: current && current.tables && current.tables.users && current.tables.users[0] ? current.tables.users[0].id : null
      };
      if (mode === "merge") {
        /* شناسهٔ کاربر جاری برای لاگ‌ها — کاربر admin یا اولین کاربر */
        ctx.userId = (current.tables.users || []).filter(function (u) { return u.role === "admin"; })[0] ? (current.tables.users.filter(function (u) { return u.role === "admin"; })[0].id) : ctx.userId;
      }
      var res = CORE.mapBak(parsed.tables, { mode: mode }, ctx);
      var tables = res.tables;
      /* در حالت جایگزینی، کاربران/دسترسی/تنظیمات فعلی حفظ می‌شوند */
      tables.users = current.tables.users || [];
      tables.userAccesses = current.tables.userAccesses || [];
      tables.settings = res.tables.settings;
      tables.services = current.tables.services || [];
      return api("POST", "/api/backup", { tables: tables }).then(function () { return res; });
    });

    var p = steps[0]();
    for (var i = 1; i < steps.length; i++) (function (fn) { p = p.then(fn); })(steps[i]);
    p.then(function (res) {
      if (busy.parentNode) busy.parentNode.removeChild(busy);
      var s = res.stats;
      var parts = [];
      if (s.persons) parts.push(faNum(s.persons) + " شخص");
      if (s.products) parts.push(faNum(s.products) + " کالا");
      if (s.invoices) parts.push(faNum(s.invoices) + " فاکتور");
      if (s.storeDocs) parts.push(faNum(s.storeDocs) + " سند انبار");
      if (s.financeDocs) parts.push(faNum(s.financeDocs) + " سند مالی");
      if (s.checks) parts.push(faNum(s.checks) + " چک");
      if (s.banks) parts.push(faNum(s.banks) + " حساب");
      if (!parts.length) parts.push("بدون رکورد جدید");
      toast("انتقال کامل شد: " + parts.join("، "));
      setTimeout(function () { location.reload(); }, 1600);
    }).catch(function (e) {
      if (busy.parentNode) busy.parentNode.removeChild(busy);
      toast("خطا در انتقال: " + (e && e.message ? e.message : "نامعلوم"), true);
    });
  }

  /* بازیابی نسخهٔ پشتیبان خود برنامه — جایگزینی کامل از طریق /api/backup */
  function restoreZenbak(tables, fileName) {
    var busy = h("div", "position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:99995;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px");
    var box = h("div", "background:#fff;border-radius:14px;padding:18px 22px;text-align:center;max-width:88vw");
    box.appendChild(h("div", "font-size:13.5px;font-weight:700;color:#111827", "در حال بازیابی اطلاعات…"));
    box.appendChild(h("div", "font-size:12px;color:#6b7280;margin-top:6px", "این عملیات ممکن است چند دقیقه طول بکشد؛ برنامه را نبندید."));
    busy.appendChild(box);
    doc.body.appendChild(busy);
    return api("POST", "/api/backup", { tables: tables }).then(function () {
      if (busy.parentNode) busy.parentNode.removeChild(busy);
      toast("بازیابی از «" + fileName + "» کامل شد — در حال بارگذاری مجدد…");
      setTimeout(function () { location.reload(); }, 1500);
    }).catch(function (e) {
      if (busy.parentNode) busy.parentNode.removeChild(busy);
      throw e;
    });
  }

  /* ---------- نصب پنل در تب پشتیبان‌گیری تنظیمات ----------
   * تنها روش پشتیبان‌گیری و بازیابی در برنامه: فایل .bak
   * (هم نسخهٔ پشتیبان خود برنامه و هم پایگاه‌دادهٔ Access برنامهٔ مبدأ) */
  root.zenBakMount = function (container) {
    while (container.firstChild) container.removeChild(container.firstChild);

    var intro = h("div", "font-size:12px;color:#6b7280;margin:0 0 12px 0;line-height:1.8",
      "پشتیبان‌گیری و بازیابی اطلاعات فقط از طریق فایل .bak انجام می‌شود: تهیهٔ نسخهٔ پشتیبان از همهٔ اطلاعات برنامه، بازیابی آن، و همچنین بازیابی مستقیم فایل پشتیبان (.bak) برنامهٔ مبدأ با تبدیل کامل ساختار داده‌ها. نوع فایل به‌طور خودکار تشخیص داده می‌شود.");

    /* کارت تهیهٔ نسخهٔ پشتیبان .bak */
    var c1 = card(container, "تهیهٔ نسخهٔ پشتیبان (.bak)",
      "همهٔ اطلاعات فعلی — اشخاص، کالاها، فاکتورها، اسناد انبار و مالی، چک‌ها و… — در یک فایل .bak ذخیره می‌شود که فقط با همین برنامه قابل بازیابی است.");
    primaryBtn(c1, "تهیهٔ فایل پشتیبان .bak و ذخیره", function () {
      return api("GET", "/api/backup").then(function (j) {
        var now = new Date();
        var stamp = todayJalaliStr() || now.getFullYear() + "-" + (now.getMonth() + 1) + "-" + now.getDate();
        var payload = JSON.stringify({ version: 1, backupTime: j.backupTime || null, tables: j.tables }, null, 1);
        var blob = new Blob([ZENBAK_MAGIC.map(function (b) { return String.fromCharCode(b); }).join(""), payload], { type: "application/octet-stream" });
        return saveFile("zenbalance-backup-" + stamp.replace(/\//g, "-") + ".bak", blob).then(function () {
          toast("فایل پشتیبان .bak ذخیره شد");
        });
      });
    });

    /* کارت بازیابی .bak — تشخیص خودکار نوع فایل */
    var c2 = card(container, "بازیابی از فایل .bak",
      "فایل پشتیبان .bak را انتخاب کنید — نسخهٔ پشتیبان خود برنامه به‌طور کامل بازیابی می‌شود و فایل پایگاه‌دادهٔ Access برنامهٔ مبدأ با تبدیل کامل جدول‌ها (اشخاص، کالاها، فاکتورهای فروش و خرید و برگشتی، اسناد انبار و امور مالی، چک‌ها، بانک‌ها، فرمول‌ها و موجودی) وارد همین برنامه می‌شود.");
    var hint = h("div", "font-size:11px;color:#9ca3af;line-height:1.7;margin:8px 0 0 0",
      "خواندن فایل کاملاً داخل همین صفحه و بدون ارسال به هیچ سروری انجام می‌شود؛ فایل‌های غیر از نسخهٔ پشتیبان معتبر .bak پذیرفته نمی‌شوند.");
    c2.appendChild(hint);

    /* پنجرهٔ کوچک رمز نسخهٔ پشتیبان (وقتی فایل ZIP رمزدار باشد) */
    function askBakPassword(wrong, cb) {
      var ov = doc.createElement("div");
      ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl";
      var box = doc.createElement("div");
      box.style.cssText = "background:#fff;border-radius:16px;width:420px;max-width:92vw;padding:18px;box-shadow:0 18px 60px rgba(0,0,0,.3)";
      var ttl = h("div", "font-size:14px;font-weight:700;color:#111827;margin-bottom:6px", wrong ? "رمز نادرست بود — دوباره وارد کنید" : "رمز نسخهٔ پشتیبان");
      var dsc = h("div", "font-size:12px;color:#6b7280;line-height:1.8;margin-bottom:10px", "این فایل .bak با رمز محافظت شده است؛ رمزِ همان هنگام تهیهٔ پشتیبان را وارد کنید.");
      var inp = doc.createElement("input");
      inp.type = "password";
      inp.dir = "ltr";
      inp.style.cssText = "width:100%;box-sizing:border-box;border:1px solid #d1d5db;border-radius:10px;padding:9px 12px;font-size:13px;font-family:inherit";
      var row = doc.createElement("div");
      row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:12px";
      var cancel = doc.createElement("button");
      cancel.type = "button";
      cancel.textContent = "انصراف";
      cancel.style.cssText = "border:1px solid #e5e7eb;background:#fff;color:#111827;border-radius:10px;padding:8px 14px;font-size:13px;cursor:pointer";
      var okb = doc.createElement("button");
      okb.type = "button";
      okb.textContent = "بازیابی";
      okb.style.cssText = "border:0;background:#2563eb;color:#fff;border-radius:10px;padding:8px 16px;font-size:13px;cursor:pointer";
      cancel.addEventListener("click", function () { if (ov.parentNode) ov.parentNode.removeChild(ov); cb(null); });
      okb.addEventListener("click", function () { var v = inp.value || ""; if (ov.parentNode) ov.parentNode.removeChild(ov); cb(v || null); });
      inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") okb.click(); });
      row.appendChild(cancel); row.appendChild(okb);
      box.appendChild(ttl); box.appendChild(dsc); box.appendChild(inp); box.appendChild(row);
      ov.appendChild(box);
      doc.body.appendChild(ov);
      setTimeout(function () { try { inp.focus(); } catch (e) {} }, 60);
    }

    function runRestore(buf, fname, password) {
      return root.zenBakUnwrap(buf, password).then(function (res) {
        if (res && res.kind === "needpassword") {
          return new Promise(function (res2) {
            askBakPassword(!!res.wrong, function (pw) {
              if (!pw) { res2(null); return; }
              runRestore(buf, fname, pw).then(res2, function (e) { toast(e && e.message ? e.message : "بازیابی ناموفق بود", true); res2(null); });
            });
          });
        }
        if (res && res.kind === "zenbak") {
          return restoreZenbak(res.tables, fname);
        }
        if (res && res.kind === "mdb") {
          if (!root.zenMdb || !root.zenMdb.parse) throw new Error("موتور خواندن پایگاه‌داده بارگذاری نشده است");
          var ab = res.u8.buffer.slice(res.u8.byteOffset, res.u8.byteOffset + res.u8.byteLength);
          var parsed = root.zenMdb.parse(ab);
          showBakPreview(parsed, fname);
          return null;
        }
        return null;
      });
    }

    primaryBtn(c2, "انتخاب فایل .bak و بازیابی", function () {
      return new Promise(function (resolve) {
        pickFile(".bak,.mdb,.accdb,application/octet-stream", function (f) {
          Promise.resolve().then(function () {
            return readAsArrayBuffer(f);
          }).then(function (buf) {
            return runRestore(buf, f.name, null);
          }).then(function (r) {
            resolve(r);
          }).catch(function (e) {
            var msg = e && e.message ? e.message : "خواندن فایل ناموفق بود";
            toast(msg, true);
            resolve(null);
          });
        });
        resolve(null);
      });
    });

    container.insertBefore(intro, container.firstChild);
  };

})(typeof window !== "undefined" ? window : globalThis);
