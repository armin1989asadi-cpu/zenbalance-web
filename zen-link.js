/* ============================================================
   Zenbalance — ZenLink v20: اتصال بخش‌ها به سبک اپ‌های حرفه‌ای
   (سپیدار/هولو/Xero/Zoho — افزوده در نسخهٔ ۵.۴.۰)
   ------------------------------------------------------------
   این فایل با ۵ قلابِ کوچکِ نصب‌شده در zen-ui.js (پچ زمان-بیلد
   scripts/patch_zen_ui.py) به پوستهٔ اصلی وصل می‌شود:
   ۱) zenSmartItemsExt  → حالت هوشمند دکمهٔ شناور: پیوندهای واقعاً مرتبط
      با هر بخش (نه تکرار دکمه‌های همان صفحه)، فیلترشده با مجوز کاربر
   ۲) zenQuickAction    → «کالای جدید (سریع)» و «شخص جدید (سریع)»
   ۳) zenCatalogExtras  → همین دو گزینه در شخصی‌سازی دکمهٔ شناور
   ۴) zenMenuContextGroup → گروه «مرتبط با همین بخش» در منوی برنامه
   ۵) zenToast          → توست یکدست پوسته
   و خودش مستقیم فراهم می‌کند:
   • تعریف سریع کالا در میانهٔ کار (حتی حین صدور فاکتور) با موجودی اولیه
     و سند ورود انبار — و به‌روزرسانی «زندهٔ» فهرست کالاهای فرم فاکتور از
     طریق فایبر React (بدون هیچ تغییری در باندل)
   • ثبت سریع شخص کنار انتخاب شخص فاکتور
   • دکمه‌های میانبر «+ کالای جدید» و «+ شخص جدید» داخل فرم فاکتور
   • Back اندروید: اول پنجرهٔ باز بسته می‌شود، بعد اپ خارج می‌شود
     (هماهنگ با onBackPressed در MainActivity)
   ============================================================ */
(function () {
  "use strict";
  if (window.__zenLinkMod) return;
  window.__zenLinkMod = 1;

  /* ---------- ابزارهای پایه ---------- */
  function api(method, url, body) {
    var opt = { method: method };
    if (body !== undefined) {
      opt.headers = { "Content-Type": "application/json" };
      opt.body = JSON.stringify(body);
    }
    return fetch(url, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : "خطا در اجرای عملیات");
        return j;
      });
    });
  }
  /* ارقام فارسی/عربی و جداکنندهٔ هزارگان → عدد */
  function faToEn(s) {
    return String(s == null ? "" : s)
      .replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/[,٬\s]/g, "").trim();
  }
  function num(v) {
    if (v == null || String(v).trim() === "") return undefined;
    var t = Number(faToEn(v));
    return isFinite(t) ? t : undefined;
  }
  function norm(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function allowed(mod) {
    try { return !window.zenModuleAllowed || !!window.zenModuleAllowed(mod); } catch (e) { return true; }
  }
  /* تاریخ جلالی امروز با تقویم ICU — دقیق و منطبق با تقویم خود برنامه */
  function todayJalali() {
    try {
      var p = new Intl.DateTimeFormat("en-US-u-ca-persian", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      var a = String(p).split("/");
      return a[2].replace(/[^0-9]/g, "") + "/" + a[0] + "/" + a[1];
    } catch (e) {
      /* تبدیل دستی جلالی — تاریخ میلادی در فیلد جلالی معنایی ندارد
         و سند را با سال اشتباه ثبت می‌کرد */
      var d = new Date();
      var gy = d.getFullYear(), gm = d.getMonth() + 1, gd = d.getDate();
      var g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
      var gy2 = (gm > 2) ? (gy + 1) : gy;
      var days = 355666 + (365 * gy) + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) + gd + g_d_m[gm - 1];
      var jy = -1595 + (33 * Math.floor(days / 12053));
      days %= 12053;
      jy += 4 * Math.floor(days / 1461);
      days %= 1461;
      if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
      var jm, jd;
      if (days < 186) { jm = 1 + Math.floor(days / 31); jd = 1 + (days % 31); }
      else { jm = 7 + Math.floor((days - 186) / 30); jd = 1 + ((days - 186) % 30); }
      function p2(n) { return n < 10 ? "0" + n : "" + n; }
      return jy + "/" + p2(jm) + "/" + p2(jd);
    }
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function toast(text) {
    try { if (window.zenToast) { window.zenToast(text); return; } } catch (e) {}
    try { if (window.AndroidBridge && window.AndroidBridge.toast) { window.AndroidBridge.toast(text); return; } } catch (e2) {}
    /* fallback محلی — بدون آن پیام‌های خطا کاملاً بی‌صدا بودند (zenToast هیچ‌جا تعریف نشده) */
    try {
      var t = document.getElementById("zen-link-toast");
      if (!t) {
        t = document.createElement("div");
        t.id = "zen-link-toast";
        t.style.cssText = "position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:8px 14px;border-radius:10px;font-size:13px;z-index:99999;max-width:80vw;box-shadow:0 6px 20px rgba(0,0,0,.35);transition:opacity .25s;opacity:0;pointer-events:none";
        document.body.appendChild(t);
      }
      t.textContent = String(text || "");
      t.style.opacity = "1";
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { t.style.opacity = "0"; }, 2400);
    } catch (e3) {}
  }

  /* ---------- ناوبری مستقل (هم‌منطق با runAction پوسته) ---------- */
  var SECTION_NAMES = {
    dashboard: "داشبورد", sales: "فاکتورهای فروش", buy: "فاکتورهای خرید",
    goods: "کالاها", persons: "اشخاص", inventory: "انبارداری",
    checks: "چک‌ها", reports: "گزارش‌ها و دفاتر", reminders: "یادآوری‌ها",
    login: "صفحه ورود", other: "این بخش"
  };
  /* کلید مجوز هر عنوانِ مقصد (مطابق کلیدهای ماژول‌های باندل) */
  var ACTION_MODULE = {
    "ثبت سریع فروش": "quick-sell", "فاکتور فروش": "inv-sell", "فاکتور خرید": "inv-buy",
    "دریافت": "fin-receive", "پرداخت": "fin-pay", "ورود کالا": "doc-enter", "خروج کالا": "doc-exit",
    "مانده اشخاص": "rep-persons", "کالاها": "products", "اشخاص": "persons"
  };
  function mainEl() { return document.querySelector("main") || document.body; }
  function btnByText(label, root) {
    root = root || mainEl();
    var list = root.querySelectorAll("button");
    var loose = null;
    for (var i = 0; i < list.length; i++) {
      var t = norm(list[i].textContent);
      if (!t || t.length > 40) continue;
      if (t === label) return list[i];
      if (!loose && t.indexOf(label) >= 0) loose = list[i];
    }
    return loose;
  }
  function asideBtnByTitle(t) {
    var aside = document.querySelector("aside");
    if (!aside) return null;
    var list = aside.querySelectorAll("button,a");
    for (var i = 0; list && i < list.length; i++) {
      if (norm(list[i].textContent) === t) return list[i];
    }
    return null;
  }
  function tabBtnByTitle(t) {
    var list = document.querySelectorAll("[class*=rounded-t-lg]");
    for (var i = 0; i < list.length; i++) {
      if (norm(list[i].textContent) === t) return list[i];
    }
    return null;
  }
  function resolveTarget(label) {
    if (label === "داشبورد") { var d0 = asideBtnByTitle("داشبورد"); if (d0) { d0.click(); return true; } }
    var aside = asideBtnByTitle(label);
    if (aside) { aside.click(); return true; }
    var tab = tabBtnByTitle(label);
    if (tab) { tab.click(); return true; }
    var btn = btnByText(label);
    if (btn) { btn.click(); return true; }
    return false;
  }
  /* اجرای یک مقصد: اگر دکمهٔ آن در داشبورد باشد، اول به داشبورد برو */
  var DASH_LABELS = ["ثبت سریع فروش", "فاکتور فروش", "فاکتور خرید", "دریافت", "پرداخت", "ورود کالا", "خروج کالا", "مانده اشخاص"];
  function zenRun(label) {
    var mk = ACTION_MODULE[label];
    if (mk && !allowed(mk)) { toast("به این بخش دسترسی ندارید"); return false; }
    if (resolveTarget(label)) return true;
    if (DASH_LABELS.indexOf(label) >= 0) {
      var d = asideBtnByTitle("داشبورد");
      if (d) {
        d.click();
        /* polling تا ظهور دکمه — تأخیر ثابت ۵۰۰ms روی دستگاه کند بی‌صدا شکست می‌خورد */
        var tries = 0;
        var poll = setInterval(function () {
          tries++;
          var b = btnByText(label);
          if (b) { clearInterval(poll); b.click(); }
          else if (tries >= 20) { clearInterval(poll); }
        }, 150);
        return true;
      }
    }
    toast("«" + label + "» در این صفحه یافت نشد");
    return false;
  }

  /* ---------- تشخیص بخش فعلی (هم‌منطق با پوسته) ---------- */
  function activeTabText() {
    var act = document.querySelector("[class*=rounded-t-lg].bg-background");
    return act ? norm(act.textContent) : "";
  }
  function detectSection() {
    if (!document.querySelector("header")) return "login";
    var act = activeTabText();
    if (act.indexOf("فاکتورهای فروش") >= 0) return "sales";
    if (act.indexOf("فاکتورهای خرید") >= 0) return "buy";
    if (act === "کالاها" || act === "کالا") return "goods";
    if (act === "اشخاص") return "persons";
    if (act === "داشبورد") return "dashboard";
    var mt = (mainEl().innerText || "").slice(0, 6000);
    if (mt.indexOf("دفتر روزنامه") >= 0 || mt.indexOf("تراز آزمایشی") >= 0 || mt.indexOf("دفتر کل") >= 0) return "reports";
    if (mt.indexOf("وضعیت چک") >= 0 || mt.indexOf("چک‌های دریافتی") >= 0 || mt.indexOf("چک‌های پرداختی") >= 0) return "checks";
    if (mt.indexOf("کالاهای انبار") >= 0 || mt.indexOf("انبارگردانی") >= 0 || mt.indexOf("گردش انبار") >= 0) return "inventory";
    if (mt.indexOf("یادآوری") >= 0) return "reminders";
    return "other";
  }

  /* ============================================================
     ۱) حالت هوشمند زمینه‌ای — پیوندهای بین‌بخشی هر بخش
     ============================================================ */
  function scanItem(items) {
    if (window.zenOpenScanner && allowed("doc-enter")) {
      items.push({ label: "اسکن فاکتور خرید", hint: "شناسایی هوشمند تصویر فاکتور و ثبت خرید/انبار", run: function () { window.zenOpenScanner(); }, kind: "act" });
    }
  }
  function qaItem(items, label, hint, mk) {
    if (mk && !allowed(mk)) return false;
    if (label === "کالای جدید (سریع)" && !window.zenQuickAddProduct) return false;
    if (label === "شخص جدید (سریع)" && !window.zenQuickAddPerson) return false;
    items.push({ label: label, hint: hint, kind: "act", run: function () {
      /* اول اکشن سریع واقعی (شیت ZenLink) — دکمهٔ هم‌نام صفحه فقط پشتیبان */
      try { if (window.zenQuickAction && window.zenQuickAction(label)) return; } catch (e) {}
      zenRun(label);
    } });
    return true;
  }
  function push(items, label, hint, run, kind) { items.push({ label: label, hint: hint, run: run, kind: kind || "act" }); }
  function dest(items, label, hint, mk) {
    if (mk && !allowed(mk)) return;
    push(items, label, hint || "بخش مرتبط", function () { zenRun(label); });
  }

  function zenSmartItemsExt(sec) {
    var items = [];
    if (sec === "login") {
      push(items, "ورود به برنامه", "با حساب پیش‌فرض admin", function () { toast("نام کاربری و رمز را وارد کنید"); }, "next");
      return { sec: sec, items: items };
    }

    if (sec === "dashboard") {
      scanItem(items);
      if (allowed("inv-sell")) push(items, "صدور فاکتور فروش", "مرحله بعد: فروش جدید", function () { zenRun("فاکتور فروش"); }, "next");
      if (allowed("quick-sell")) push(items, "ثبت سریع فروش", "سریع‌ترین راه ثبت فروش", function () { zenRun("ثبت سریع فروش"); });
      if (allowed("inv-buy")) push(items, "ثبت فاکتور خرید", "خرید جدید", function () { zenRun("فاکتور خرید"); });
      if (allowed("fin-receive")) push(items, "دریافت از مشتری", "امور مالی", function () { zenRun("دریافت"); });
      if (allowed("fin-pay")) push(items, "پرداخت به فروشنده", "امور مالی", function () { zenRun("پرداخت"); });
      if (allowed("doc-enter")) push(items, "ورود کالا به انبار", "انبارداری", function () { zenRun("ورود کالا"); });
      if (allowed("rep-low-stock")) push(items, "کالاهای کم موجود", "قبل از فروش، موجودی را چک کنید", function () { zenRun("کالاهای کم موجود"); });
      if (allowed("reminders")) push(items, "یادآوری‌ها", "سرسید چک‌ها و کارهای عقب‌افتاده", function () { zenRun("یادآوری‌ها"); });
      return { sec: sec, items: items };
    }

    /* ---- فاکتورهای فروش: گام بعد + بخش‌های مرتبط ---- */
    if (sec === "sales") {
      mainBtnAny(items, ["فاکتور جدید", "جدید"], "مرحله بعد: صدور فاکتور جدید", "next");
      qaItem(items, "کالای جدید (سریع)", "تعریف کالا بدون خروج از فاکتور", "products");
      qaItem(items, "شخص جدید (سریع)", "ثبت مشتری بدون خروج از فاکتور", "persons");
      if (allowed("fin-receive")) push(items, "دریافت از مشتری", "ثبت مبلغ دریافت‌شده", function () { zenRun("دریافت"); });
      dest(items, "پیش‌فاکتورهای فروش", "استعلام/رزرو قبل از فروش", "inv-pre-sell");
      dest(items, "فروش به تفکیک کالا", "پرفروش‌ترین کالاها را ببینید", "rep-sales-product");
      dest(items, "گزارش مانده اشخاص", "بدهی مشتریان", "rep-persons");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- فاکتورهای خرید: اسکن + تعریف کالا + پرداخت ---- */
    if (sec === "buy") {
      mainBtnAny(items, ["فاکتور جدید", "جدید"], "مرحله بعد: ثبت فاکتور خرید جدید", "next");
      scanItem(items);
      qaItem(items, "کالای جدید (سریع)", "تعریف کالا بدون خروج از فاکتور", "products");
      qaItem(items, "شخص جدید (سریع)", "ثبت فروشنده بدون خروج از فاکتور", "persons");
      if (allowed("fin-pay")) push(items, "پرداخت به فروشنده", "ثبت مبلغ پرداخت‌شده", function () { zenRun("پرداخت"); });
      dest(items, "گزارش موجودی کالاها", "اثر خرید در موجودی انبار", "rep-inventory");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- کالاها: گردش کالا از انبار تا فروش ---- */
    if (sec === "goods") {
      mainBtnAny(items, ["جدید"], "مرحله بعد: ثبت کالای جدید", "next");
      if (allowed("doc-enter")) push(items, "ورود کالا به انبار", "موجودی اولیه یا خرید بدون فاکتور", function () { zenRun("ورود کالا"); });
      scanItem(items);
      dest(items, "فاکتورهای خرید", "ثبت خرید این کالا", "inv-buy");
      dest(items, "گروه کالاها", "سازمان‌دهی گروه‌ها و زیرگروه‌ها", "product-groups");
      dest(items, "تولید بارکد کالا", "چاپ برچسب بارکد", "barcode-maker");
      dest(items, "کالاهای کم موجود", "هشدار نقطهٔ سفارش", "rep-low-stock");
      dest(items, "کاردکس کالا", "گردش کامل هر کالا", "rep-kardex");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- اشخاص: از تعریف تا مالی و سابقه ---- */
    if (sec === "persons") {
      mainBtnAny(items, ["جدید"], "مرحله بعد: ثبت شخص جدید", "next");
      dest(items, "فاکتورهای فروش و خدمات", "فروش به این مشتری", "inv-sell");
      if (allowed("fin-receive")) push(items, "دریافت از مشتری", "ثبت مبلغ دریافت‌شده", function () { zenRun("دریافت"); });
      dest(items, "گزارش مانده اشخاص", "بدهی/طلب هر شخص", "rep-persons");
      dest(items, "دفتر معین اشخاص", "ریز حساب هر شخص", "book-person-subsidiary");
      dest(items, "انتقال بین اشخاص", "حوالهٔ بدهی بین اشخاص", "person-dealings");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- انبارداری: اسناد و گزارش‌های مرتبط ---- */
    if (sec === "inventory") {
      mainBtnAny(items, ["سند جدید", "جدید"], "مرحله بعد: ثبت سند انبار جدید", "next");
      qaItem(items, "کالای جدید (سریع)", "تعریف کالا بدون خروج از فرم", "products");
      if (allowed("doc-enter")) push(items, "ورود کالا به انبار", "سند ورود جدید", function () { zenRun("ورود کالا"); });
      if (allowed("doc-exit")) push(items, "خروج کالا از انبار", "سند خروج جدید", function () { zenRun("خروج کالا"); });
      dest(items, "انتقال کالا بین انبارها", "جابه‌جایی بین انبارها", "doc-transit");
      dest(items, "کالاهای کم موجود", "کالاهایی که باید بخرید", "rep-low-stock");
      dest(items, "کاردکس کالا", "گردش کامل هر کالا", "rep-kardex");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- چک‌ها ---- */
    if (sec === "checks") {
      mainBtnAny(items, ["جدید"], "مرحله بعد: ثبت چک جدید", "next");
      dest(items, "رأس‌گیری چک", "چک‌های سرسیدشده", "checks-due");
      dest(items, "دسته چک‌ها", "مدیریت دسته چک", "checkbooks");
      dest(items, "فرم چاپ چک", "چاپ چک صیادی", "check-print");
      dest(items, "گزارش چک‌ها", "وضعیت همهٔ چک‌ها", "rep-checks");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- گزارش‌ها و دفاتر: بعد از دیدن گزارش، مستقیم اقدام کنید ---- */
    if (sec === "reports") {
      if (allowed("inv-sell")) push(items, "ثبت فاکتور فروش", "از گزارش به اقدام: فروش جدید", function () { zenRun("فاکتور فروش"); }, "next");
      if (allowed("fin-receive")) push(items, "دریافت از مشتری", "وصول مطالبات", function () { zenRun("دریافت"); });
      if (allowed("fin-pay")) push(items, "پرداخت به فروشنده", "تسویه بدهی‌ها", function () { zenRun("پرداخت"); });
      qaItem(items, "کالای جدید (سریع)", "تعریف سریع کالا", "products");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    if (sec === "reminders") {
      mainBtnAny(items, ["جدید"], "مرحله بعد: ثبت یادآوری جدید", "next");
      dest(items, "رأس‌گیری چک", "چک‌های در جریان", "checks-due");
      push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
      return { sec: sec, items: items };
    }

    /* ---- سایر بخش‌ها: پیوندهای همیشه مرتبط + گام بعد همین صفحه ---- */
    scanItem(items);
    mainBtnAny(items, ["جدید"], "گام بعد در همین بخش", "next");
    qaItem(items, "کالای جدید (سریع)", "تعریف سریع کالا", "products");
    qaItem(items, "شخص جدید (سریع)", "ثبت سریع شخص", "persons");
    if (allowed("inv-sell")) push(items, "ثبت فاکتور فروش", "فروش جدید", function () { zenRun("فاکتور فروش"); });
    push(items, "داشبورد", "مرحله قبل", function () { zenRun("داشبورد"); }, "prev");
    return { sec: sec, items: items };
  }

  /* دکمهٔ گام بعد: اولین برچسبِ موجود از میان مترادف‌های هر صفحه */
  function mainBtnAny(items, labels, hint, kind) {
    for (var i = 0; i < labels.length; i++) {
      var b = btnByText(labels[i]);
      if (b) { push(items, labels[i], hint, function (bb) { return function () { bb.click(); }; }(b), kind); return true; }
    }
    return false;
  }

  /* ============================================================
     ۲) قلاب‌های پوسته
     ============================================================ */
  window.zenSmartItemsExt = zenSmartItemsExt;
  /* برای کارت «باز کردن سند» فرمان صوتی — ناوبری استاندارد ماژول‌ها */
  window.zenRun = zenRun;
  window.zenCatalogExtras = function () { return ["کالای جدید (سریع)", "شخص جدید (سریع)"]; };
  window.zenQuickAction = function (label) {
    if (label === "کالای جدید (سریع)") {
      if (!allowed("products")) { toast("به بخش کالاها دسترسی ندارید"); return true; }
      if (typeof window.zenQuickAddProduct === "function") window.zenQuickAddProduct({});
      return true;
    }
    if (label === "شخص جدید (سریع)") {
      if (!allowed("persons")) { toast("به بخش اشخاص دسترسی ندارید"); return true; }
      if (typeof window.zenQuickAddPerson === "function") window.zenQuickAddPerson({});
      return true;
    }
    return false;
  };
  /* گروه «مرتبط با همین بخش» در منوی برنامه — با ردیف‌سازِ خود پوسته */
  window.zenMenuContextGroup = function (menuItemRow, normFn) {
    try {
      var sm = zenSmartItemsExt(detectSection());
      if (!sm.items.length) return null;
      var g = el("div", "zen-ui-menu-group");
      g.setAttribute("data-search", "مرتبط با این بخش " + (SECTION_NAMES[sm.sec] || ""));
      var gt = el("div", "zen-ui-menu-group-title", "مرتبط با همین بخش: " + (SECTION_NAMES[sm.sec] || ""));
      g.appendChild(gt);
      sm.items.forEach(function (it) {
        g.appendChild(menuItemRow(it.label, it.hint, it.run,
          it.kind === "next" ? "zen-row-next" : (it.kind === "prev" ? "zen-row-prev" : "")));
      });
      return g;
    } catch (e) { return null; }
  };

  /* ============================================================
     ۳) شیت فرم (هم‌سبک با بقیهٔ پوسته)
     ============================================================ */
  var uidSeq = 0;
  function formSheet(title, desc) {
    var ov = el("div", "zen-ui-sheet-overlay zen-ui-menu-overlay");
    var sheet = el("div", "zen-ui-sheet zen-ui-sheet-menu");
    sheet.addEventListener("click", function (e) { e.stopPropagation(); });

    var head = el("div", "zen-ui-menu-head");
    var ttl = el("div", "zen-ui-menu-title", title);
    var x = el("button", "zen-ui-menu-close");
    x.type = "button";
    x.setAttribute("aria-label", "بستن");
    x.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
    head.appendChild(ttl);
    head.appendChild(x);
    sheet.appendChild(head);

    if (desc) sheet.appendChild(el("div", "zen-ui-menu-hint", desc));

    var list = el("div", "zen-ui-menu-list zen-qa-list");
    sheet.appendChild(list);

    ov.appendChild(sheet);
    ov.addEventListener("click", function () { close(); });
    x.addEventListener("click", function () { close(); });
    function onEsc(e) { if (e.key === "Escape") close(); }
    document.addEventListener("keydown", onEsc);
    function close() {
      document.removeEventListener("keydown", onEsc);
      if (ov.isConnected) ov.remove();
    }
    ov.__zenClose = close; /* برای زنجیرهٔ Back اندروید */
    document.body.appendChild(ov);
    return { ov: ov, sheet: sheet, list: list, close: close };
  }
  function fieldRow(labelText, ctl) {
    var row = el("div", "zen-qa-row");
    var lab = el("label", "zen-qa-label", labelText);
    lab.setAttribute("for", ctl.id);
    row.appendChild(lab);
    row.appendChild(ctl);
    return row;
  }
  function mkText(opts) {
    opts = opts || {};
    var inp = el("input", "zen-qa-field");
    inp.type = opts.type || "text";
    inp.id = "zen-qa-f" + (++uidSeq);
    if (opts.value) inp.value = opts.value;
    if (opts.ph) inp.placeholder = opts.ph;
    if (opts.dir) inp.setAttribute("dir", opts.dir);
    if (opts.inputmode) inp.setAttribute("inputmode", opts.inputmode);
    if (opts.list) inp.setAttribute("list", opts.list);
    inp.setAttribute("autocomplete", "off");
    return inp;
  }
  function mkDatalist(id, items) {
    var dl = el("datalist");
    dl.id = id;
    (items || []).forEach(function (t) {
      var o = el("option");
      o.value = String(t);
      dl.appendChild(o);
    });
    return dl;
  }
  function refreshDatalist(id, items) {
    var old = document.getElementById(id);
    if (old && old.isConnected) {
      var nw = mkDatalist(id, items);
      old.replaceWith(nw);
    }
  }
  function mkSelectField(options, valueId, ph) {
    var sel = el("select", "zen-qa-field");
    sel.id = "zen-qa-f" + (++uidSeq);
    var phOpt = el("option");
    phOpt.value = "";
    phOpt.textContent = ph || "انتخاب کنید";
    sel.appendChild(phOpt);
    (options || []).forEach(function (o) {
      var op = el("option");
      op.value = String(o.id);
      op.textContent = String(o.name);
      sel.appendChild(op);
    });
    if (valueId != null) sel.value = String(valueId);
    return sel;
  }
  function mkChips(options, initial) {
    var wrap = el("div", "zen-qa-chips");
    var cur = initial || options[0].id;
    options.forEach(function (o) {
      var c = el("button", "zen-qa-chip-opt" + (o.id === cur ? " zen-qa-chip-on" : ""), o.name);
      c.type = "button";
      c.addEventListener("click", function () {
        cur = o.id;
        Array.prototype.slice.call(wrap.children).forEach(function (b) { b.classList.remove("zen-qa-chip-on"); });
        c.classList.add("zen-qa-chip-on");
      });
      wrap.appendChild(c);
    });
    wrap.getValue = function () { return cur; };
    return wrap;
  }
  function saveBtn(label, fn) {
    var b = el("button", "zen-qa-save", label);
    b.type = "button";
    b.addEventListener("click", function () {
      if (b.getAttribute("data-busy")) return;
      b.setAttribute("data-busy", "1");
      b.textContent = "در حال ذخیره…";
      Promise.resolve().then(fn).then(function () {
        b.removeAttribute("data-busy");
        b.textContent = label;
      }).catch(function (e) {
        b.removeAttribute("data-busy");
        b.textContent = label;
        toast((e && e.message) ? e.message : "خطا در ذخیره — دوباره تلاش کنید");
      });
    });
    return b;
  }
  /* یافتن یا ساخت موجودیت نام‌دار (گروه/واحد/زیرگروه) — عدم موفقیت، ثبت را نبند */
  function findOrCreate(name, cache, entity, extraBody) {
    var nm = norm(name);
    if (!nm) return Promise.resolve(null);
    for (var i = 0; i < cache.length; i++) {
      if (norm(cache[i].name) === nm) return Promise.resolve(cache[i].id);
    }
    var body = { name: nm };
    if (extraBody) for (var k in extraBody) body[k] = extraBody[k];
    return api("POST", "/api/crud/" + entity, body).then(function (r) {
      var row = r && r.row ? r.row : r;
      if (row && row.id) { cache.push(row); return row.id; }
      return null;
    }).catch(function () { return null; });
  }

  /* ============================================================
     ۴) تعریف سریع کالا
     ============================================================ */
  function zenQuickAddProduct(opts) {
    opts = opts || {};
    if (!allowed("products")) { toast("به بخش کالاها دسترسی ندارید"); return false; }

    var ui = formSheet("تعریف سریع کالا",
      "کالا بلافاصله در فاکتور، انبار و گزارش‌ها در دسترس قرار می‌گیرد — بدون ترک فرم فعلی.");

    var groups = [], units = [], stores = [], defaultStore = null;
    api("GET", "/api/crud/productGroup").then(function (r) {
      groups = (r && r.rows) || [];
      refreshDatalist("zen-dl-groups", groups.map(function (g) { return g.name; }));
    }).catch(function () {});
    api("GET", "/api/crud/unit").then(function (r) {
      units = (r && r.rows) || [];
      refreshDatalist("zen-dl-units", units.map(function (u) { return u.name; }));
    }).catch(function () {});
    api("GET", "/api/crud/store").then(function (r) {
      stores = (r && r.rows) || [];
      for (var i = 0; i < stores.length; i++) if (stores[i].isDefault) { defaultStore = stores[i]; break; }
      if (!defaultStore && stores.length) defaultStore = stores[0];
      if (stores.length) {
        var nw = mkSelectField(stores.map(function (s) { return { id: s.id, name: s.name }; }),
          defaultStore ? defaultStore.id : null, "انبار پیش‌فرض");
        nw.id = fStore.id;
        fStore.replaceWith(nw);
        fStore = nw;
      }
    }).catch(function () {});

    var fName = mkText({ value: opts.name || "", ph: "مثلاً روغن موتور ۴ لیتری" });
    var fSerial = mkText({ ph: "خالی = کد خودکار", dir: "ltr" });
    var fBarcode = mkText({ ph: "اختیاری", dir: "ltr" });
    var fGroup = mkText({ ph: "از فهرست انتخاب یا جدید بنویسید", list: "zen-dl-groups" });
    var fSub = mkText({ ph: "اختیاری" });
    var fUnit = mkText({ ph: "عدد، کیلوگرم، …", list: "zen-dl-units" });
    var fBuy = mkText({ ph: "۰", inputmode: "numeric", dir: "ltr" });
    var fSell = mkText({ ph: "۰", inputmode: "numeric", dir: "ltr" });
    var fDisc = mkText({ ph: "۰", inputmode: "decimal", dir: "ltr" });
    var fTax = mkText({ ph: "۰", inputmode: "decimal", dir: "ltr" });
    var fQty = mkText({ ph: "خالی = بدون موجودی اولیه", inputmode: "decimal", dir: "ltr" });
    var fStore = mkSelectField([], null, "در حال دریافت انبارها…");
    var fDesc = mkText({ ph: "اختیاری" });

    ui.list.appendChild(mkDatalist("zen-dl-groups", []));
    ui.list.appendChild(mkDatalist("zen-dl-units", []));
    ui.list.appendChild(fieldRow("نام کالا *", fName));
    ui.list.appendChild(fieldRow("کد کالا", fSerial));
    ui.list.appendChild(fieldRow("بارکد", fBarcode));
    var two1 = el("div", "zen-qa-grid");
    two1.appendChild(fieldRow("گروه کالا", fGroup));
    two1.appendChild(fieldRow("زیرگروه", fSub));
    ui.list.appendChild(two1);
    ui.list.appendChild(fieldRow("واحد شمارش", fUnit));
    var two2 = el("div", "zen-qa-grid");
    two2.appendChild(fieldRow("قیمت خرید (ریال)", fBuy));
    two2.appendChild(fieldRow("قیمت فروش (ریال)", fSell));
    ui.list.appendChild(two2);
    var two3 = el("div", "zen-qa-grid");
    two3.appendChild(fieldRow("تخفیف فروش (٪)", fDisc));
    two3.appendChild(fieldRow("مالیات (٪)", fTax));
    ui.list.appendChild(two3);
    var two4 = el("div", "zen-qa-grid");
    two4.appendChild(fieldRow("موجودی اولیه", fQty));
    two4.appendChild(fieldRow("انبار موجودی اولیه", fStore));
    ui.list.appendChild(two4);
    ui.list.appendChild(fieldRow("توضیحات", fDesc));

    ui.list.appendChild(saveBtn("ثبت کالا", function () {
      var name = norm(fName.value);
      if (!name) throw new Error("نام کالا الزامی است");
      /* ورودی پولی نامعتبر به صفر نرمال نمی‌شود — قیمت صفرِ بی‌صدا خطرناک است */
      function money(v, label) {
        var s = norm(v);
        if (!s) return 0;
        var t = num(s);
        if (t == null || !isFinite(t) || t < 0) throw new Error(label + " نامعتبر است: «" + s + "»");
        return t;
      }
      var created = null;
      var body = {
        name: name,
        serial: norm(fSerial.value),
        barcode: norm(fBarcode.value),
        buyPrice: money(fBuy.value, "قیمت خرید"),
        sellPrice: money(fSell.value, "قیمت فروش"),
        sellDiscount: money(fDisc.value, "درصد تخفیف"),
        taxPercent: money(fTax.value, "درصد مالیات"),
        desc: norm(fDesc.value),
        status: true
      };
      var subName = norm(fSub.value);
      var qty = num(fQty.value) || 0;
      return findOrCreate(fGroup.value, groups, "productGroup").then(function (gid) {
        return findOrCreate(fUnit.value || "عدد", units, "unit").then(function (uid) {
          if (uid) body.unitId = uid;
          var subP = (subName && gid)
            ? findOrCreate(subName, [], "productSub", { groupId: gid }).then(function (sid) { if (sid) body.subId = sid; })
            : Promise.resolve();
          return subP.then(function () {
            return api("POST", "/api/crud/product", body).then(function (res) {
              created = res && res.row ? res.row : res;
              /* پاسخ خالی/بدون id = موفقیت جعلی ممنوع — سند با productId تعریف‌نشده POST می‌شد */
              if (!created || !created.id) throw new Error("ثبت کالا در سرور تأیید نشد — شناسهٔ کالا برگشت نشد");
              var storeId = fStore.value || (defaultStore && defaultStore.id) || null;
              if (qty > 0 && storeId) {
                return api("POST", "/api/store-docs", {
                  kind: "ENTER",
                  date: todayJalali(),
                  storeId: storeId,
                  desc: "موجودی اولیهٔ کالای «" + name + "» (تعریف سریع)",
                  items: [{ productId: created.id, count: qty }]
                }).then(function () {
                  toast("کالای «" + name + "» ثبت شد + موجودی اولیه در انبار");
                }).catch(function (e2) {
                  toast("کالا ثبت شد؛ اما ثبت موجودی اولیه ناموفق بود" + (e2 && e2.message ? " — " + e2.message : ""));
                });
              }
              if (qty > 0 && !storeId) {
                /* موجودی اولیهٔ کاربر بی‌صدا skip نمی‌شود */
                toast("کالای «" + name + "» ثبت شد؛ اما موجودی اولیه ثبت نشد — فهرست انبارها بارگیری نشده بود. بعداً از بخش انبارداری موجودی را ثبت کنید");
                return null;
              }
              toast("کالای «" + name + "» ثبت شد");
              return null;
            });
          });
        });
      }).then(function () {
        ui.close();
        if (opts.onDone && created) { try { opts.onDone(created); } catch (e3) {} }
      });
    }));
    return true;
  }

  /* ============================================================
     ۵) ثبت سریع شخص (مشتری / فروشنده)
     ============================================================ */
  function zenQuickAddPerson(opts) {
    opts = opts || {};
    if (!allowed("persons")) { toast("به بخش اشخاص دسترسی ندارید"); return false; }

    var ui = formSheet("ثبت سریع شخص",
      "مشتری/فروشنده بلافاصله در فاکتور و امور مالی در دسترس است — بدون ترک فرم فعلی.");

    var fName = mkText({ value: opts.name || "", ph: "نام و نام خانوادگی یا نام شرکت" });
    var fType = mkChips([{ id: "حقیقی", name: "حقیقی" }, { id: "حقوقی", name: "حقوقی" }], "حقیقی");
    var fMobile = mkText({ ph: "مثلاً ۰۹۱۲…", dir: "ltr", inputmode: "tel" });
    var fTel = mkText({ ph: "اختیاری", dir: "ltr", inputmode: "tel" });
    var fDesc = mkText({ ph: "اختیاری" });

    ui.list.appendChild(fieldRow("نام شخص *", fName));
    ui.list.appendChild(fieldRow("نوع شخصیت", fType));
    ui.list.appendChild(fieldRow("موبایل", fMobile));
    ui.list.appendChild(fieldRow("تلفن", fTel));
    ui.list.appendChild(fieldRow("توضیحات", fDesc));

    ui.list.appendChild(saveBtn("ثبت شخص", function () {
      var name = norm(fName.value);
      if (!name) throw new Error("نام شخص الزامی است");
      return api("POST", "/api/crud/person", {
        name: name,
        type: fType.getValue(),
        mobile: norm(fMobile.value),
        tel: norm(fTel.value),
        desc: norm(fDesc.value)
      }).then(function (res) {
        var row = res && res.row ? res.row : res;
        ui.close();
        toast("شخص «" + name + "» ثبت شد");
        if (opts.onDone) { try { opts.onDone(row); } catch (e2) {} }
      });
    }));
    return true;
  }

  /* ============================================================
     ۶) فرم فاکتور: دکمه‌های میانبر + به‌روزرسانی زندهٔ فهرست‌ها
     ============================================================ */
  var PRODUCT_PH = "نام کالا یا بارکد را وارد و Enter بزنید";

  function findProductInput() {
    var list = document.querySelectorAll('input[placeholder*="' + PRODUCT_PH + '"]');
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return list[i];
    }
    return null;
  }
  function chipButton(text, title, kind) {
    var b = el("button", "zen-qa-chip", text);
    b.type = "button";
    b.title = title;
    b.setAttribute("data-zen-inj", "1");
    b.setAttribute("data-zen-chip", kind);
    return b;
  }
  /* تزریق مقدار به input کنترل‌شدهٔ React تا فهرست نتایج زنده شود */
  function reactSetValue(inp, value) {
    try {
      var d = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
      if (d && d.set) d.set.call(inp, value); else inp.value = value;
      inp.dispatchEvent(new Event("input", { bubbles: true }));
    } catch (e) { inp.value = value; }
  }

  /* به‌روزرسانی زندهٔ فهرست فرم فاکتور از طریق فایبر React — بدون هیچ تغییری
     در باندل: کامپوننت فرم با فایبر والد دیالوگ (props: kind/onSaved/onClose)
     شناسایی می‌شود؛ ترتیب هوک‌های آرایه‌ای قطعی است: [۰] گزینه‌های اشخاص
     ({value,label}) و [۱] کالاهای خام (با buyPrice) — شکل داده‌ها وقتی
     غیرخالی‌اند وارسی می‌شود تا هرگز state اشتباه ست نشود. */
  function findInvoiceFormState() {
    var dlg = document.querySelector('[role="dialog"][data-state="open"]');
    if (!dlg) return null;
    var key = null, k;
    for (k in dlg) {
      if (k.indexOf("__reactFiber") === 0) { key = k; break; }
    }
    if (!key) return null;
    var f = dlg[key], hops = 0, cand = null;
    while (f && hops < 60) {
      var p = f.memoizedProps || {};
      if (("onSaved" in p) && ("onClose" in p) && ("kind" in p) && typeof f.type === "function") { cand = f; break; }
      f = f.return; hops++;
    }
    if (!cand) return null;
    var arrayHooks = [];
    var st = cand.memoizedState, guard = 0;
    while (st && guard++ < 80) {
      if (Array.isArray(st.memoizedState)) arrayHooks.push(st);
      st = st.next;
    }
    if (arrayHooks.length < 2) return null;
    var persons = arrayHooks[0], products = arrayHooks[1];
    try {
      var pv = persons.memoizedState;
      if (pv.length > 0 && !("value" in pv[0] && "label" in pv[0])) persons = null;
    } catch (e1) {}
    try {
      var dv = products.memoizedState;
      if (dv.length > 0 && !("buyPrice" in dv[0])) products = null;
    } catch (e2) {}
    return { persons: persons, products: products };
  }
  function reactSetArray(st, rows) {
    try {
      if (st && st.queue && typeof st.queue.dispatch === "function") { st.queue.dispatch(rows); return true; }
    } catch (e) {}
    return false;
  }
  function refreshInvoiceLive(kind) {
    var st = findInvoiceFormState();
    if (!st) return Promise.resolve(false);
    var jobs = [];
    if (kind === "product" && st.products) {
      jobs.push(api("GET", "/api/crud/product").then(function (r) {
        return reactSetArray(st.products, (r && r.rows) || []);
      }).catch(function () { return false; }));
    }
    if (kind === "person" && st.persons) {
      jobs.push(api("GET", "/api/crud/person").then(function (r) {
        var mapped = ((r && r.rows) || []).map(function (p) {
          return { value: p.id, label: String(p.name) };
        });
        return reactSetArray(st.persons, mapped);
      }).catch(function () { return false; }));
    }
    return Promise.all(jobs).then(function (res) {
      return res.length > 0 && res.every(function (x) { return x === true; });
    });
  }
  function afterQuickAdd(kind, row) {
    refreshInvoiceLive(kind).then(function (ok) {
      /* شاخهٔ قبلی window.__zenInvoiceSync مرده بود — هیچ‌جا تعریف نشده */
      return ok ? "fiber" : "none";
    }).then(function (how) {
      var reopen = "برای نمایش در فهرست، فرم را یک بار ببندید و دوباره باز کنید";
      if (kind === "product") {
        if (row && row.name) {
          var inp = findProductInput();
          if (inp) reactSetValue(inp, String(row.name));
        }
        toast(how === "none" ? ("کالا ثبت شد — " + reopen)
                             : "کالا ثبت شد — از فهرست نتایج زیر انتخابش کنید");
      } else {
        toast(how === "none" ? ("شخص ثبت شد — " + reopen)
                             : "شخص ثبت شد و به فهرست فرم اضافه شد");
      }
    });
  }

  function enhanceInvoiceForm() {
    var dlg = document.querySelector('[role="dialog"][data-state="open"]');
    if (!dlg) return;

    /* دکمهٔ «+ کالای جدید» کنار «پنجره انتخاب کالا» */
    try {
      var pInp = findProductInput();
      if (pInp) {
        var box = pInp.closest('[class*="space-y"]') || pInp.parentElement;
        if (box && !box.querySelector('[data-zen-chip="prod"]')) {
          var btnPick = null;
          var bs = box.querySelectorAll("button");
          for (var i = 0; i < bs.length; i++) {
            if ((bs[i].textContent || "").indexOf("پنجره انتخاب کالا") >= 0) { btnPick = bs[i]; break; }
          }
          if (btnPick) {
            var cb = chipButton("+ کالای جدید", "تعریف سریع کالا همین‌جا — بدون خروج از فاکتور", "prod");
            cb.addEventListener("click", function () {
              window.zenQuickAddProduct({ onDone: function (row) { afterQuickAdd("product", row); } });
            });
            if (btnPick.parentElement) btnPick.parentElement.insertBefore(cb, btnPick);
          }
        }
      }
    } catch (e1) {}

    /* دکمهٔ «+ شخص جدید» کنار انتخاب شخص فاکتور (برچسب «شخص» یا «شخص *») */
    try {
      var labs = dlg.querySelectorAll("label");
      for (var j = 0; j < labs.length; j++) {
        var lt = norm(labs[j].textContent);
        if (lt !== "شخص" && lt !== "شخص *" && lt.indexOf("شخص") !== 0) continue;
        var pbox = labs[j].closest('[class*="space-y"]') || labs[j].parentElement;
        if (pbox && !pbox.querySelector('[data-zen-chip="person"]')) {
          var pb = chipButton("+ شخص جدید", "ثبت سریع شخص همین‌جا — بدون خروج از فاکتور", "person");
          pb.addEventListener("click", function () {
            window.zenQuickAddPerson({ onDone: function (row) { afterQuickAdd("person", row); } });
          });
          var combo = pbox.querySelector("button");
          if (combo && combo.nextSibling) pbox.insertBefore(pb, combo.nextSibling);
          else pbox.appendChild(pb);
        }
        break;
      }
    } catch (e2) {}

    /* راهنمای حالت خالیِ جستجوی کالا — اگر React پاکش کرد، ناظر دوباره اضافه می‌کند */
    try {
      var all = dlg.querySelectorAll("div");
      for (var m = 0; m < all.length; m++) {
        var t2 = all[m].textContent || "";
        if (t2.indexOf("کالایی یافت نشد") < 0 || all[m].children.length > 1) continue;
        var r2 = all[m].getBoundingClientRect();
        if (r2.width === 0) continue;
        if (!all[m].querySelector('[data-zen-empty-hint]')) {
          var hint = el("div", "zen-qa-empty-hint", "کالای جدید دارید؟ با دکمهٔ «+ کالای جدید» همین‌جا ثبتش کنید");
          hint.setAttribute("data-zen-empty-hint", "1");
          all[m].appendChild(hint);
        }
        break;
      }
    } catch (e3) {}
  }

  /* ============================================================
     ۷) Back هوشمند — اول پنجرهٔ باز بسته می‌شود، بعد اپ خارج می‌شود
     ============================================================ */
  window.__zenBack = function () {
    try {
      /* ۱) پنجره‌های خود اپ (به ترتیب لایه) — با closer درست (پاک‌سازی شنونده‌ها) */
      var sels = [".zen-dock-bk", ".zen-fab-pop-ov", ".zen-ui-sheet-overlay", ".zen-scan-overlay"];
      for (var i = 0; i < sels.length; i++) {
        var list = document.querySelectorAll(sels[i]);
        if (list.length) {
          if (sels[i] === ".zen-scan-overlay" && window.zenCloseScanner) { window.zenCloseScanner(); return true; }
          var top = list[list.length - 1];
          if (!top) continue;
          if (typeof top.__zenClose === "function") { top.__zenClose(); return true; }
          if (top.remove) { top.remove(); return true; }
        }
      }
      /* ۲) پنجره‌های React (Radix) — ESC شبیه‌سازی می‌شود تا React خودش درست ببندد */
      var dlg = document.querySelector('[role="dialog"][data-state="open"]');
      if (dlg) {
        var ev = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true });
        (dlg.ownerDocument || document).dispatchEvent(ev);
        return true;
      }
    } catch (e) {}
    return false;
  };

  /* ---------- API عمومی + ناظر DOM ---------- */
  window.zenQuickAddProduct = zenQuickAddProduct;
  window.zenQuickAddPerson = zenQuickAddPerson;

  var tPending = null;
  function schedule() {
    if (tPending) return;
    tPending = setTimeout(function () {
      tPending = null;
      try { enhanceInvoiceForm(); } catch (e) {}
    }, 180);
  }
  function boot() {
    if (window.__zenLinkOn) return;
    window.__zenLinkOn = 1;
    try {
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    schedule();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
