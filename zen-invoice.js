/* zen-invoice — مشاهدهٔ فاکتور و اسناد از هر نقطهٔ برنامه + منوی کشویی دسکتاپ
 * =====================================================================
 * ۱) هر جای برنامه که شمارهٔ فاکتور دیده می‌شود (همهٔ گزارش‌ها، دفاتر،
 *    داشبورد و جدول‌ها) با کلیک، فاکتور اصلی به‌طور کامل باز می‌شود:
 *    ردیف‌ها، جمع، تخفیف، مالیات، شخص، بانک و چاپ A4 / حرارتی ۸۰mm.
 * ۲) شمارهٔ چک، شمارهٔ سند انبار و شمارهٔ سند مالی هم در جدول‌ها کلیک‌پذیر
 *    هستند و سند اصلی را نشان می‌دهند — هیچ شمارهٔ بی‌مرجعی در برنامه نیست.
 *    تشخیص نوع شماره از سه راه انجام می‌شود: سرستون («شماره فاکتور»،
 *    «شماره چک»)، ستون «نوع» همان ردیف، و برچسب بخش فعال در منوی کنار.
 * ۳) در وب و ویندوز (عرض ≥ ۱۰۲۴px) منوی کنار برنامه به‌صورت کشوی باز و
 *    بسته‌شونده با حرکت نرم نمایش داده می‌شود و وضعیت آن ذخیره می‌شود.
 *
 * نکتهٔ معماری: داده‌ها فقط از API محلی خود برنامه (/api/… — fetch
 * رهگیری‌شده داخل همان صفحه) خوانده می‌شود؛ هیچ درخواستی به بیرون نمی‌رود.
 */
(function () {
  "use strict";
  if (window.__zenInvoice) return;
  window.__zenInvoice = 1;

  var doc = document;

  /* ================= ابزارهای پایه ================= */

  function apiGet(url) {
    return fetch(url).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j && j.error ? j.error : "خطا در خواندن اطلاعات");
        return j;
      });
    });
  }

  function toast(msg, isErr) {
    try { if (window.AndroidBridge && window.AndroidBridge.toast) { window.AndroidBridge.toast(msg); return; } } catch (e) {}
    var t = doc.createElement("div");
    t.style.cssText = "position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:" + (isErr ? "#dc2626" : "#111827") + ";color:#fff;padding:9px 16px;border-radius:12px;font-size:13px;z-index:99999;box-shadow:0 8px 24px rgba(0,0,0,.25);max-width:88vw;text-align:center;direction:rtl";
    t.textContent = msg;
    doc.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4200);
  }

  function faToEn(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/[۰-۹]/g, function (d) { return String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)); })
      .replace(/[٠-٩]/g, function (d) { return String("٠١٢٣٤٥٦٧٨٩".indexOf(d)); })
      .replace(/[,٬\s،]/g, "").trim();
  }
  function isNumberish(s) {
    var t = faToEn(s);
    return /^\d{1,9}$/.test(t);
  }
  function toNumber(s) {
    var t = faToEn(s);
    if (!/^\d{1,9}$/.test(t)) return null;
    return parseInt(t, 10);
  }
  function money(n) {
    try {
      var v = Math.round(Number(n) || 0);
      return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
    } catch (e) { return String(n); }
  }
  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function nm(x) { return x && x.name ? x.name : (x == null ? null : String(x)); }

  /* ================= حافظهٔ نهان داده ================= */

  var cache = { ts: 0, invoices: [], items: [], persons: [], banks: [], stores: [], settings: {} };
  var loading = null;

  function ensureData(force) {
    if (!force && cache.invoices.length && Date.now() - cache.ts < 20000) {
      return Promise.resolve(cache);
    }
    if (loading) return loading;
    /* دادهٔ فاکتور فقط از مسیر رسمی برنامهٔ مبنا: /api/invoices
       (مسیر /api/crud/invoice در API محلی وجود ندارد و «موجودیت نامعتبر» می‌داد) */
    loading = Promise.all([
      apiGet("/api/invoices"),
      apiGet("/api/crud/person"),
      apiGet("/api/crud/bank"),
      apiGet("/api/crud/store"),
      apiGet("/api/settings").catch(function () { return { settings: {} }; })
    ]).then(function (res) {
      var invRows = (res[0].rows || []).slice();
      cache.invoices = invRows;
      /* ردیف‌ها داخل هر فاکتور می‌آیند (include items) — تخت می‌شوند */
      var flat = [];
      invRows.forEach(function (inv) {
        (inv && inv.items ? inv.items : []).forEach(function (it) {
          if (!it.invoiceId) it.invoiceId = inv.id;
          flat.push(it);
        });
      });
      cache.items = flat;
      cache.persons = (res[1].rows || []).slice();
      cache.banks = (res[2].rows || []).slice();
      cache.stores = (res[3].rows || []).slice();
      cache.settings = res[4].settings || {};
      cache.ts = Date.now();
      loading = null;
      return cache;
    }).catch(function (e) {
      loading = null;
      throw e;
    });
    return loading;
  }

  /* بارگذاری تنبل برای چک، سند انبار و سند مالی — فقط وقتی لازم شد */
  var lazyCache = { checks: null, storeDocs: null, financeDocs: null };
  var lazyLoading = {};
  function ensureLazy(key, url) {
    if (lazyCache[key] && Date.now() - lazyCache[key].ts < 20000) return Promise.resolve(lazyCache[key].rows);
    if (lazyLoading[key]) return lazyLoading[key];
    lazyLoading[key] = apiGet(url).then(function (j) {
      lazyCache[key] = { rows: j.rows || [], ts: Date.now() };
      lazyLoading[key] = null;
      return lazyCache[key].rows;
    }).catch(function (e) {
      lazyLoading[key] = null;
      throw e;
    });
    return lazyLoading[key];
  }

  function personName(id) {
    for (var i = 0; i < cache.persons.length; i++) if (cache.persons[i].id === id) return cache.persons[i].name;
    return null;
  }
  function bankName(id) {
    for (var i = 0; i < cache.banks.length; i++) if (cache.banks[i].id === id) return cache.banks[i].name;
    return null;
  }
  function storeName(id) {
    for (var i = 0; i < cache.stores.length; i++) if (cache.stores[i].id === id) return cache.stores[i].name;
    return null;
  }

  var KIND_LABELS = {
    SELL: "فاکتور فروش", SELL_PRE: "پیش‌فاکتور فروش", SELL_BACK: "فاکتور برگشت از فروش",
    BUY: "فاکتور خرید", BUY_BACK: "فاکتور برگشت از خرید"
  };
  function kindLabel(k) { return KIND_LABELS[k] || (k === "SELL" || k === "SELL_PRE" || k === "SELL_BACK" ? "فروش" : "خرید"); }
  function kindFamily(k) {
    return (k === "BUY" || k === "BUY_BACK") ? "buy" : "sell";
  }

  /* برچسب انواع سند انبار و سند مالی — هم‌ارز نقشهٔ انواع در خود برنامه */
  var STORE_KINDS = {
    ENTER: "ورود کالا", EXIT: "خروج کالا", ENTER_BACK: "برگشت از ورود کالا", EXIT_BACK: "برگشت از خروج کالا",
    TRANSIT: "انتقال بین انبارها", REQUEST: "درخواست خرید کالا", MANUFACTURE: "تولید کالا", DISSOCIATE: "تجزیه کالا"
  };
  var FINANCE_KINDS = {
    PAY: "پرداخت", RECEIVE: "دریافت", COST: "هزینه", INCOME: "درآمد", CAPITAL: "سرمایه", FUND: "برداشت",
    DEBTOR: "ثبت بدهکار", CREDITOR: "ثبت بستانکار", VAT: "پرداخت ارزش افزوده", COMMISSION: "حق بازاریابی"
  };
  var CHECK_KINDS = { RECEIVE: "چک دریافتی", PAY: "چک پرداختی" };
  function storeKindLabel(k) { return STORE_KINDS[k] || k || "سند انبار"; }
  function financeKindLabel(k) { return FINANCE_KINDS[k] || k || "سند مالی"; }
  function checkKindLabel(k) { return CHECK_KINDS[k] || (String(k || "").indexOf("PAY") >= 0 ? "چک پرداختی" : "چک دریافتی"); }

  /* ================= مسیریابی نوع شماره از متن =================
   * ترتیب بررسی اهمیت دارد: چک، بعد سند انبار (چون «درخواست خرید کالا»
   * هم «خرید» دارد ولی سند انبار است)، بعد فاکتور، بعد سند مالی. */

  function routeFromText(t) {
    t = String(t || "");
    if (t.indexOf("چک") >= 0) {
      return { ent: "check", hint: t.indexOf("پرداخت") >= 0 ? "PAY" : (t.indexOf("دریافت") >= 0 ? "RECEIVE" : null) };
    }
    var storeWords = ["ورود کالا", "خروج کالا", "برگشت از ورود", "برگشت از خروج", "انتقال بین انبار", "انتقال کالا",
      "درخواست خرید کالا", "تولید کالا", "تجزیه کالا", "اسناد انبار", "کاردکس", "انبارگردانی", "حواله"];
    for (var i = 0; i < storeWords.length; i++) {
      if (t.indexOf(storeWords[i]) >= 0) return { ent: "store", hint: storeKindCodeFromText(t) };
    }
    if (t.indexOf("فاکتور") >= 0 || t.indexOf("فروش") >= 0 || t.indexOf("خرید") >= 0) {
      return { ent: "invoice", hint: t.indexOf("خرید") >= 0 ? "buy" : (t.indexOf("فروش") >= 0 ? "sell" : null) };
    }
    var finWords = ["دریافت", "پرداخت", "هزینه", "درآمد", "سرمایه", "برداشت", "بدهکار", "بستانکار",
      "ارزش افزوده", "بازاریابی", "سند مالی", "انتقال بین حساب"];
    for (var j = 0; j < finWords.length; j++) {
      if (t.indexOf(finWords[j]) >= 0) return { ent: "finance", hint: financeKindCodeFromText(t) };
    }
    return null;
  }

  function storeKindCodeFromText(t) {
    t = String(t || "");
    for (var k in STORE_KINDS) {
      if (STORE_KINDS.hasOwnProperty(k) && t.indexOf(STORE_KINDS[k]) >= 0) return k;
    }
    return null;
  }
  function financeKindCodeFromText(t) {
    t = String(t || "");
    for (var k in FINANCE_KINDS) {
      if (FINANCE_KINDS.hasOwnProperty(k) && t.indexOf(FINANCE_KINDS[k]) >= 0) return k;
    }
    return null;
  }

  /* برچسب بخش فعال منوی کنار — سیگنال سطح صفحه برای جدول‌های بدون ستون «نوع» */
  function activeNavLabel() {
    try {
      var b = doc.querySelector("aside.bg-sidebar nav button.bg-primary") ||
              doc.querySelector("aside nav button.bg-primary");
      return b ? (b.textContent || "").trim() : "";
    } catch (e) { return ""; }
  }

  /* ================= پنجرهٔ عمومی سند ================= */

  var openSheetEl = null;
  function closeSheet() {
    if (openSheetEl && openSheetEl.parentNode) openSheetEl.parentNode.removeChild(openSheetEl);
    openSheetEl = null;
  }

  function docSheet(cfg) {
    closeSheet();
    var ov = doc.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = doc.createElement("div");
    sheet.style.cssText = "background:#fff;border-radius:16px;width:680px;max-width:96vw;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3)";
    var head = doc.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none";
    head.innerHTML = '<div style="font-size:14px;font-weight:700;color:#111827">' + esc(cfg.title) +
      (cfg.subtitle ? ' — <span style="color:#2563eb">' + esc(cfg.subtitle) + "</span>" : "") + "</div>";
    var x = doc.createElement("button");
    x.type = "button";
    x.style.cssText = "border:none;background:transparent;font-size:18px;cursor:pointer;color:#6b7280;padding:2px 6px";
    x.textContent = "×";
    x.addEventListener("click", closeSheet);
    head.appendChild(x);

    var body = doc.createElement("div");
    body.style.cssText = "flex:1;overflow:auto;padding:14px 16px";

    if (cfg.meta && cfg.meta.length) {
      var meta = doc.createElement("div");
      meta.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px 18px;margin:0 0 12px 0;font-size:12.5px";
      cfg.meta.forEach(function (m) {
        var d = doc.createElement("div");
        d.style.cssText = "display:flex;gap:6px";
        d.innerHTML = '<span style="color:#6b7280;min-width:76px">' + esc(m[0]) + ":</span>" +
          '<span style="color:#111827;font-weight:600">' + (m[1] === null || m[1] === undefined || m[1] === "" ? "—" : m[1]) + "</span>";
        meta.appendChild(d);
      });
      body.appendChild(meta);
    }

    if (cfg.itemsTable) {
      body.appendChild(cfg.itemsTable);
    }

    if (cfg.totals && cfg.totals.length) {
      var totals = doc.createElement("div");
      totals.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin:0 0 10px 0";
      cfg.totals.forEach(function (t) {
        var d = doc.createElement("div");
        d.style.cssText = "background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:6px 12px;font-size:12.5px;color:#111827" + (t[2] ? ";background:#eff6ff;border-color:#bfdbfe;font-weight:700" : "");
        d.innerHTML = esc(t[0]) + ": <b>" + esc(t[1]) + "</b>";
        totals.appendChild(d);
      });
      body.appendChild(totals);
    }

    if (cfg.desc) {
      var dd = doc.createElement("div");
      dd.style.cssText = "font-size:12px;color:#374151;background:#f9fafb;border-radius:10px;padding:8px 12px;margin:0 0 4px 0";
      dd.textContent = "توضیحات: " + cfg.desc;
      body.appendChild(dd);
    }

    var foot = doc.createElement("div");
    foot.style.cssText = "display:flex;gap:8px;justify-content:flex-start;padding:10px 16px;border-top:1px solid #e5e7eb;flex:none;background:#fafafa";
    function footBtn(label, primary, onClick) {
      var b = doc.createElement("button");
      b.type = "button";
      b.style.cssText = (primary ? "border:1px solid #2563eb;background:#2563eb;color:#fff;" : "border:1px solid #e5e7eb;background:#fff;color:#111827;") + "border-radius:10px;padding:8px 14px;font-size:13px;cursor:pointer";
      b.textContent = label;
      b.addEventListener("click", onClick);
      foot.appendChild(b);
      return b;
    }
    if (cfg.onPrint) footBtn("چاپ", true, cfg.onPrint);
    footBtn("بستن", false, closeSheet);

    sheet.appendChild(head); sheet.appendChild(body); sheet.appendChild(foot);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);
    openSheetEl = ov;
  }

  function itemsTable(cols, rows) {
    var tbl = doc.createElement("table");
    tbl.style.cssText = "width:100%;border-collapse:collapse;font-size:12.5px;margin:0 0 12px 0";
    var thead = "<thead><tr>" + cols.map(function (hh) {
      return '<th style="background:#f1f5f9;color:#334155;padding:7px 8px;text-align:right;border:1px solid #e2e8f0;font-size:11.5px">' + esc(hh) + "</th>";
    }).join("") + "</tr></thead>";
    var rowsHtml = rows.map(function (r) {
      return "<tr>" + r.map(function (c, j) {
        return '<td style="padding:6px 8px;border:1px solid #e2e8f0;text-align:' + (j === 0 ? "right" : "left") + ';color:#111827">' + c + "</td>";
      }).join("") + "</tr>";
    }).join("");
    tbl.innerHTML = thead + "<tbody>" + (rowsHtml || '<tr><td colspan="' + cols.length + '" style="padding:10px;text-align:center;color:#6b7280">ردیفی ثبت نشده است</td></tr>') + "</tbody>";
    return tbl;
  }

  /* ================= پنجرهٔ مشاهدهٔ فاکتور ================= */

  function computeTotals(items) {
    var sub = 0, tax = 0, disc = 0, qty = 0;
    (items || []).forEach(function (it) {
      var c = Number(it.count) || 0, p = Number(it.unitPrice) || 0, d = Number(it.discount) || 0, t = Number(it.tax) || 0;
      sub += c * p;
      disc += d;
      tax += (c * p - d) * t / 100;
      qty += c;
    });
    return { sub: Math.round(sub), disc: Math.round(disc), tax: Math.round(tax), qty: Math.round(qty * 1000) / 1000 };
  }

  function openInvoiceSheet(inv) {
    var items = cache.items.filter(function (x) { return x.invoiceId === inv.id; });
    var tot = computeTotals(items);
    var isBuy = kindFamily(inv.kind) === "buy";

    var meta = [
      ["تاریخ", inv.date],
      ["شخص", esc(personName(inv.personId) || (isBuy ? "فروشنده" : "مشتری"))],
      ["نوع پرداخت", esc(inv.payType)],
      ["بانک/صندوق", esc(bankName(inv.bankId))],
      ["انبار", esc(storeName(inv.storeId))],
      ["بازاریاب", inv.visitorId ? esc(personName(inv.visitorId)) : null]
    ];
    if (inv.isPre) meta.push(["وضعیت", "پیش‌فاکتور"]);
    if (inv.converted) meta.push(["تبدیل‌شده", "بله"]);

    var cols = ["#", "کالا / شرح", "تعداد", "قیمت واحد", "تخفیف", "مالیات٪", "جمع"];
    var rows = items.map(function (it, i) {
      var c = Number(it.count) || 0, p = Number(it.unitPrice) || 0, d = Number(it.discount) || 0, t = Number(it.tax) || 0;
      var sum = c * p - d;
      return [String(i + 1), esc(it.title) + (it.text ? '<span style="color:#6b7280"> — ' + esc(it.text) + "</span>" : ""),
        money(c), money(p), money(d), t ? money(t) : "—", money(sum)];
    });

    var totals = [["جمع اقلام", money(tot.sub)]];
    if (tot.disc) totals.push(["تخفیف ردیف‌ها", money(tot.disc)]);
    if (inv.discount) totals.push(["تخفیف فاکتور", money(inv.discount)]);
    if (tot.tax) totals.push(["مالیات", money(tot.tax)]);
    totals.push(["مبلغ نهایی (" + esc(cache.settings.currency || "ریال") + ")", money(inv.price), true]);

    docSheet({
      title: kindLabel(inv.kind),
      subtitle: "شماره " + (inv.number === null || inv.number === undefined ? "—" : inv.number),
      meta: meta,
      itemsTable: itemsTable(cols, rows.length ? rows : [[1, "ردیفی ثبت نشده است", "—", "—", "—", "—", "—"]]),
      totals: totals,
      desc: inv.desc,
      onPrint: function () { printInvoice(inv, items, "a4"); }
    });
  }

  /* انتخابگر وقتی چند سند با یک شماره وجود دارد */
  function openPicker(matches, kindTextOf) {
    closeSheet();
    var ov = doc.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = doc.createElement("div");
    sheet.style.cssText = "background:#fff;border-radius:16px;width:520px;max-width:94vw;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3)";
    var head = doc.createElement("div");
    head.style.cssText = "padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none;font-size:14px;font-weight:700;color:#111827";
    head.textContent = "چند سند با این شماره پیدا شد — انتخاب کنید:";
    var body = doc.createElement("div");
    body.style.cssText = "flex:1;overflow:auto;padding:10px 12px";
    matches.slice(0, 30).forEach(function (inv) {
      var row = doc.createElement("button");
      row.type = "button";
      row.style.cssText = "display:flex;justify-content:space-between;align-items:center;width:100%;border:1px solid #e5e7eb;background:#fff;border-radius:10px;padding:9px 12px;margin:0 0 6px 0;cursor:pointer;font-size:12.5px;font-family:inherit;text-align:right";
      row.innerHTML = '<span style="font-weight:700;color:#111827">' + esc(kindTextOf(inv)) + "</span>" +
        '<span style="color:#6b7280">' + esc(inv.date || "—") + " — " + esc(nm(inv.person) || personName(inv.personId) || "—") + "</span>" +
        '<span style="color:#2563eb;font-weight:700">' + (inv.price !== undefined && inv.price !== null ? money(inv.price) : "—") + "</span>";
      row.addEventListener("click", function () {
        closeSheet();
        matches.__open(inv);
      });
      body.appendChild(row);
    });
    var foot = doc.createElement("div");
    foot.style.cssText = "padding:10px 16px;border-top:1px solid #e5e7eb;flex:none;background:#fafafa";
    var bx = doc.createElement("button");
    bx.type = "button";
    bx.style.cssText = "border:1px solid #e5e7eb;background:#fff;color:#111827;border-radius:10px;padding:8px 14px;font-size:13px;cursor:pointer";
    bx.textContent = "انصراف";
    bx.addEventListener("click", closeSheet);
    foot.appendChild(bx);
    sheet.appendChild(head); sheet.appendChild(body); sheet.appendChild(foot);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);
    openSheetEl = ov;
  }

  /* ================= ورودی عمومی: باز کردن فاکتور ================= */

  function openById(id) {
    return ensureData(false).then(function () {
      var inv = null;
      for (var i = 0; i < cache.invoices.length; i++) if (cache.invoices[i].id === id) { inv = cache.invoices[i]; break; }
      if (!inv) { toast("فاکتور پیدا نشد — تلاش با دادهٔ تازه", true); return ensureData(true).then(function () { throw new Error("notfound"); }); }
      openInvoiceSheet(inv);
    });
  }

  function openByNumber(number, kindHint) {
    function find(rows) {
      var matches = rows.filter(function (inv) {
        if (inv.deleted) return false;
        var n = toNumber(inv.number);
        if (n === null || n !== number) return false;
        if (kindHint === "sell" && kindFamily(inv.kind) === "buy") return false;
        if (kindHint === "buy" && kindFamily(inv.kind) === "sell") return false;
        return true;
      });
      if (!matches.length) {
        matches = rows.filter(function (inv) { return !inv.deleted && toNumber(inv.number) === number; });
      }
      return matches;
    }
    function show(m) {
      if (!m.length) { toast("فاکتوری با شماره " + money(number) + " پیدا نشد", true); return; }
      if (m.length === 1) openInvoiceSheet(m[0]);
      else { m.__open = openInvoiceSheet; openPicker(m, function (x) { return kindLabel(x.kind); }); }
    }
    return ensureData(false).then(function () {
      var m = find(cache.invoices);
      if (m.length) { show(m); return; }
      return ensureData(true).then(function () { show(find(cache.invoices)); });
    });
  }

  /* ================= مشاهدهٔ چک ================= */

  function openCheckSheet(ch) {
    docSheet({
      title: checkKindLabel(ch.kind),
      subtitle: "شماره " + (ch.number === null || ch.number === undefined ? "—" : ch.number),
      meta: [
        ["شخص", esc(nm(ch.person) || personName(ch.personId) || "—")],
        ["تاریخ", esc(ch.date || "—")],
        ["سررسید", esc(ch.dueDate || ch.date || "—")],
        ["بانک", esc(nm(ch.bank) || bankName(ch.bankId) || ch.bankName || "—")],
        ["شعبه", esc(ch.branch || "—")],
        ["وضعیت", esc(ch.status || "—")],
        ["صیادی", ch.sayyad ? "بله" : "خیر"]
      ],
      totals: [["مبلغ", money(ch.price), true]],
      desc: ch.desc
    });
  }

  function openCheckByNumber(number, kindHint) {
    function find(rows) {
      var m = rows.filter(function (c) {
        if (c.deleted) return false;
        if (toNumber(c.number) !== number) return false;
        if (kindHint && c.kind && c.kind !== kindHint) return false;
        return true;
      });
      if (!m.length) m = rows.filter(function (c) { return !c.deleted && toNumber(c.number) === number; });
      return m;
    }
    function show(m) {
      if (!m.length) { toast("چکی با شماره " + money(number) + " پیدا نشد", true); return; }
      if (m.length === 1) openCheckSheet(m[0]);
      else { m.__open = openCheckSheet; openPicker(m, function (x) { return checkKindLabel(x.kind); }); }
    }
    return ensureLazy("checks", "/api/checks").then(function (rows) {
      var m = find(rows);
      if (m.length) { show(m); return; }
      return ensureLazy("checks", "/api/checks").then(function (rows2) { show(find(rows2)); });
    });
  }

  /* ================= مشاهدهٔ سند انبار ================= */

  function openStoreSheet(sd) {
    var its = sd.items || [];
    var cols = ["#", "کالا", "تعداد", "قیمت واحد", "جمع"];
    var rows = its.map(function (it, i) {
      var c = Number(it.count) || 0, p = Number(it.price != null ? it.price : it.unitPrice) || 0;
      return [String(i + 1), esc(nm(it.product) || it.title || "—"), money(c), money(p), money(c * p)];
    });
    var tot = 0;
    its.forEach(function (it) { tot += (Number(it.count) || 0) * (Number(it.price != null ? it.price : it.unitPrice) || 0); });
    docSheet({
      title: storeKindLabel(sd.kind),
      subtitle: "شماره " + (sd.number === null || sd.number === undefined ? "—" : sd.number),
      meta: [
        ["تاریخ", esc(sd.date || "—")],
        ["شخص", esc(nm(sd.person) || personName(sd.personId) || "—")],
        ["انبار", esc(nm(sd.store) || storeName(sd.storeId) || "—")],
        sd.store2 ? ["انبار مقصد", esc(nm(sd.store2) || "—")] : null,
        ["تعداد ردیف", money(its.length)]
      ].filter(Boolean),
      itemsTable: itemsTable(cols, rows),
      totals: [["جمع کل", money(tot), true]],
      desc: sd.desc
    });
  }

  function openStoreByNumber(number) {
    function find(rows) {
      var m = rows.filter(function (d) { return !d.deleted && toNumber(d.number) === number; });
      return m;
    }
    function show(m) {
      if (!m.length) { toast("سند انباری با شماره " + money(number) + " پیدا نشد", true); return; }
      if (m.length === 1) openStoreSheet(m[0]);
      else { m.__open = openStoreSheet; openPicker(m, function (x) { return storeKindLabel(x.kind); }); }
    }
    return ensureLazy("storeDocs", "/api/store-docs").then(function (rows) {
      var m = find(rows);
      if (m.length) { show(m); return; }
      return ensureLazy("storeDocs", "/api/store-docs").then(function (rows2) { show(find(rows2)); });
    });
  }

  /* ================= مشاهدهٔ سند مالی ================= */

  function openFinanceSheet(fd) {
    docSheet({
      title: financeKindLabel(fd.kind) + (fd.typeName ? " (" + fd.typeName + ")" : ""),
      subtitle: "شماره " + (fd.number === null || fd.number === undefined ? "—" : fd.number),
      meta: [
        ["تاریخ", esc(fd.date || "—")],
        ["شخص", esc(nm(fd.person) || personName(fd.personId) || "—")],
        ["نوع پرداخت", esc(fd.payType || "—")],
        ["بانک/صندوق", esc(nm(fd.bank) || bankName(fd.bankId) || "—")],
        ["شماره پیگیری", esc(fd.peygiri || "—")]
      ],
      totals: [["مبلغ", money(fd.price), true]],
      desc: fd.desc
    });
  }

  function openFinanceByNumber(number) {
    function find(rows) {
      return rows.filter(function (d) { return !d.deleted && toNumber(d.number) === number; });
    }
    function show(m) {
      if (!m.length) { toast("سند مالی با شماره " + money(number) + " پیدا نشد", true); return; }
      if (m.length === 1) openFinanceSheet(m[0]);
      else { m.__open = openFinanceSheet; openPicker(m, function (x) { return financeKindLabel(x.kind); }); }
    }
    return ensureLazy("financeDocs", "/api/finance-docs").then(function (rows) {
      var m = find(rows);
      if (m.length) { show(m); return; }
      return ensureLazy("financeDocs", "/api/finance-docs").then(function (rows2) { show(find(rows2)); });
    });
  }

  /* ================= مسیر عمومی باز کردن ================= */

  function openRef(ent, number, hint) {
    if (ent === "check") return openCheckByNumber(number, hint);
    if (ent === "store") return openStoreByNumber(number);
    if (ent === "finance") return openFinanceByNumber(number);
    return openByNumber(number, hint);
  }

  window.zenOpenInvoice = function (opts) {
    if (!opts) return Promise.resolve();
    try {
      if (opts.id) return openById(String(opts.id)).catch(function (e) {
        if (e && e.message !== "notfound") toast(e.message || "خطا", true);
        else toast("فاکتور یافت نشد", true);
      });
      var n = toNumber(opts.number);
      if (n === null) { toast("شمارهٔ فاکتور نامعتبر است", true); return Promise.resolve(); }
      return openByNumber(n, opts.kindHint).catch(function (e) { toast(e.message || "خطا در باز کردن فاکتور", true); });
    } catch (e) { toast(e.message || "خطا", true); return Promise.resolve(); }
  };
  window.zenOpenRef = function (ent, number, hint) {
    try {
      var n = toNumber(number);
      if (n === null) return Promise.resolve();
      return openRef(ent, n, hint).catch(function (e) { toast(e.message || "خطا در باز کردن سند", true); });
    } catch (e) { toast(e.message || "خطا", true); return Promise.resolve(); }
  };

  /* ================= چاپ فاکتور ================= */

  function printInvoice(inv, items, mode) {
    var isBuy = kindFamily(inv.kind) === "buy";
    var tot = computeTotals(items);
    var co = cache.settings || {};
    var thermal = mode === "thermal";
    var rowsHtml = items.map(function (it, i) {
      var c = Number(it.count) || 0, p = Number(it.unitPrice) || 0, d = Number(it.discount) || 0, t = Number(it.tax) || 0;
      var sum = c * p - d;
      if (thermal) {
        return "<tr><td>" + (i + 1) + "</td><td>" + esc(it.title) + "</td><td>" + money(c) + "</td><td>" + money(sum) + "</td></tr>";
      }
      return "<tr><td>" + (i + 1) + "</td><td>" + esc(it.title) + (it.text ? " — " + esc(it.text) : "") + "</td><td>" + money(c) + "</td><td>" + money(p) + "</td><td>" + money(d) + "</td><td>" + (t ? money(t) : "—") + "</td><td>" + money(sum) + "</td></tr>";
    }).join("");
    var html = '<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>' +
      kindLabel(inv.kind) + " " + (inv.number === null || inv.number === undefined ? "" : inv.number) + "</title><style>" +
      "body{font-family:Vazirmatn,Tahoma,sans-serif;margin:" + (thermal ? "4px" : "24px") + ";color:#111;font-size:" + (thermal ? "12px" : "13px") + "}" +
      ".hd{text-align:center;margin-bottom:14px}.hd h1{font-size:" + (thermal ? "15px" : "18px") + ";margin:0 0 4px 0}" +
      ".hd .sub{font-size:" + (thermal ? "10.5px" : "11.5px") + ";color:#555}" +
      "table{width:100%;border-collapse:collapse;margin:10px 0}" +
      "th,td{border:" + (thermal ? "none" : "1px solid #cbd5e1") + ";padding:" + (thermal ? "3px 4px" : "6px 8px") + ";text-align:right}" +
      (thermal ? "th{border-bottom:1px dashed #999}tr{border-bottom:1px dashed #ddd}" : "th{background:#f1f5f9}") +
      ".tot{margin-top:10px;font-size:" + (thermal ? "12.5px" : "13.5px") + "}" +
      ".tot div{display:flex;justify-content:space-between;padding:2px 0}" +
      ".grand{font-weight:700;border-top:" + (thermal ? "1px dashed #333" : "2px solid #334155") + ";margin-top:4px;padding-top:4px}" +
      ".meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;font-size:" + (thermal ? "11px" : "12.5px") + ";margin-bottom:8px}" +
      ".ft{margin-top:18px;text-align:center;font-size:" + (thermal ? "10.5px" : "11.5px") + ";color:#666}" +
      "@media print{body{margin:" + (thermal ? "2mm" : "12mm") + "}}" +
      "</style></head><body>" +
      '<div class="hd"><h1>' + esc(cache.settings.companyName || "Zenbalance") + "</h1>" +
      '<div class="sub">' + esc(cache.settings.companyAddress || "") + (cache.settings.companyTel ? " — تلفن: " + esc(cache.settings.companyTel) : "") + "</div>" +
      '<div class="sub"><b>' + kindLabel(inv.kind) + "</b>" + (inv.number !== null && inv.number !== undefined ? " شماره " + inv.number : "") + "</div></div>" +
      '<div class="meta">' +
      "<div>تاریخ: " + esc(inv.date || "—") + "</div>" +
      "<div>" + (isBuy ? "فروشنده" : "مشتری") + ": " + esc(personName(inv.personId) || "—") + "</div>" +
      "<div>نوع پرداخت: " + esc(inv.payType || "—") + "</div>" +
      "<div>بانک/صندوق: " + esc(bankName(inv.bankId) || "—") + "</div>" +
      "</div>" +
      "<table><thead><tr>" + (thermal
        ? "<th>#</th><th>کالا</th><th>تعداد</th><th>جمع</th>"
        : "<th>#</th><th>کالا / شرح</th><th>تعداد</th><th>قیمت واحد</th><th>تخفیف</th><th>مالیات٪</th><th>جمع</th>") +
      "</tr></thead><tbody>" + rowsHtml + "</tbody></table>" +
      '<div class="tot">' +
      "<div><span>جمع اقلام</span><span>" + money(tot.sub) + "</span></div>" +
      (tot.disc ? "<div><span>تخفیف ردیف‌ها</span><span>" + money(tot.disc) + "</span></div>" : "") +
      (inv.discount ? "<div><span>تخفیف فاکتور</span><span>" + money(inv.discount) + "</span></div>" : "") +
      (tot.tax ? "<div><span>مالیات</span><span>" + money(tot.tax) + "</span></div>" : "") +
      '<div class="grand"><span>مبلغ نهایی (' + esc(cache.settings.currency || "ریال") + ")</span><span>" + money(inv.price) + "</span></div>" +
      "</div>" +
      (inv.desc ? '<div style="margin-top:10px;font-size:' + (thermal ? "11px" : "12px") + '">توضیحات: ' + esc(inv.desc) + "</div>" : "") +
      '<div class="ft">' + esc(cache.settings.printFooter || "از خرید شما سپاسگزاریم") + "</div>" +
      "</body></html>";

    try {
      if (window.AndroidBridge && window.AndroidBridge.printHtml) {
        window.AndroidBridge.printHtml(html, "");
        return;
      }
    } catch (e) {}
    /* وب: پنجرهٔ چاپ */
    var w = window.open("", "_blank");
    if (!w) { toast("اجازهٔ باز شدن پنجرهٔ چاپ داده نشد", true); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
    try { w.focus(); setTimeout(function () { w.print(); }, 250); } catch (e) {}
  }

  /* ================= لینک‌ساز شمارهٔ فاکتور/سند در همهٔ جدول‌ها =================
   * ستون‌های هدف:
   *  - قوی: سرستون شامل «فاکتور» → همیشه شمارهٔ فاکتور
   *  - قوی: سرستون «شماره چک» → همیشه شمارهٔ چک
   *  - ضعیف: سرستون دقیقاً «شماره» → نوع از ستون «نوع» ردیف، متن ردیف،
   *    یا برچسب بخش فعال منو تعیین می‌شود؛ اگر نوع شناخته نشد، کلیک ندارد
   *    تا شمارهٔ چک/سند اشتباهی به‌جای فاکتور باز نشود. */

  function linkifyTable(table) {
    if (!table || table.dataset.zenInvLink) return;
    var ths = table.querySelectorAll("thead th");
    if (!ths.length) return;
    var heads = [], i;
    for (i = 0; i < ths.length; i++) heads.push((ths[i].textContent || "").trim());

    var invCols = [], checkCols = [], weakCols = [], kindCols = [];
    for (i = 0; i < heads.length; i++) {
      var t = heads[i];
      if (t.indexOf("فاکتور") >= 0) { invCols.push(i); continue; }
      if (t.indexOf("شماره چک") >= 0) { checkCols.push(i); continue; }
      if (t === "شماره" || t === "شمارهٔ") { weakCols.push(i); continue; }
      if (t.indexOf("نوع") === 0) kindCols.push(i);
    }
    if (!invCols.length && !checkCols.length && !weakCols.length) { table.dataset.zenInvLink = "0"; return; }

    var navRoute = routeFromText(activeNavLabel());
    table.dataset.zenInvLink = "1";
    table.dataset.zenInvWeak = weakCols.length ? "1" : "0";
    table.dataset.zenInvNav = activeNavLabel();

    var tbody = table.tBodies[0];
    if (!tbody) return;

    function bindCell(td, ent, hint, numText) {
      td.dataset.zenInvCell = "1";
      td.style.cursor = "pointer";
      td.style.color = "#2563eb";
      td.style.textDecoration = "underline dotted";
      td.title = "مشاهدهٔ سند شماره " + numText;
      td.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (window.zenOpenRef) window.zenOpenRef(ent, numText, hint);
      });
    }

    function processRow(tr) {
      var cells = tr.children, k;
      /* نوع ردیف: اول ستون «نوع»، بعد متن کل ردیف */
      var rowRoute = null;
      for (k = 0; k < kindCols.length; k++) {
        var kc = cells[kindCols[k]];
        if (kc) {
          var r1 = routeFromText(kc.textContent);
          if (r1) { rowRoute = r1; break; }
        }
      }
      if (!rowRoute) rowRoute = routeFromText(tr.textContent);

      for (k = 0; k < invCols.length; k++) {
        var td1 = cells[invCols[k]];
        if (!td1 || td1.dataset.zenInvCell) continue;
        var txt1 = (td1.textContent || "").trim();
        if (!isNumberish(txt1)) continue;
        var hint1 = (rowRoute && rowRoute.ent === "invoice" && rowRoute.hint) ? rowRoute.hint :
                    (navRoute && navRoute.ent === "invoice" ? navRoute.hint : null);
        bindCell(td1, "invoice", hint1, txt1);
      }
      for (k = 0; k < checkCols.length; k++) {
        var td2 = cells[checkCols[k]];
        if (!td2 || td2.dataset.zenInvCell) continue;
        var txt2 = (td2.textContent || "").trim();
        if (!isNumberish(txt2)) continue;
        var hint2 = (rowRoute && rowRoute.ent === "check" && rowRoute.hint) ? rowRoute.hint :
                    (navRoute && navRoute.ent === "check" ? navRoute.hint : null);
        bindCell(td2, "check", hint2, txt2);
      }
      for (k = 0; k < weakCols.length; k++) {
        var td3 = cells[weakCols[k]];
        if (!td3 || td3.dataset.zenInvCell) continue;
        var txt3 = (td3.textContent || "").trim();
        if (!isNumberish(txt3)) continue;
        var route = rowRoute || navRoute;
        if (!route) continue; /* نوع نامعلوم — بدون کلیک تا اشتباه باز نشود */
        bindCell(td3, route.ent, route.hint || null, txt3);
      }
    }

    var trs = tbody.rows;
    for (var r = 0; r < trs.length; r++) processRow(trs[r]);
    /* ردیف‌هایی که بعداً اضافه می‌شوند */
    if (!table.__zenInvRowObs) {
      table.__zenInvRowObs = new MutationObserver(function () {
        var trs2 = tbody.rows;
        for (var r2 = 0; r2 < trs2.length; r2++) processRow(trs2[r2]);
      });
      table.__zenInvRowObs.observe(tbody, { childList: true });
    }
  }

  function scanTables(root) {
    var scope = root && root.querySelectorAll ? root : doc;
    var tables = scope.querySelectorAll("table");
    for (var i = 0; i < tables.length; i++) linkifyTable(tables[i]);
    if (root && root.tagName === "TABLE") linkifyTable(root);
  }

  var scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = null;
      try { scanTables(doc.body); } catch (e) {}
      try { ensureSidebarChip(); } catch (e) {}
      try { updateHandle(); } catch (e) {}
    }, 300);
  }

  /* ================= منوی کشویی دسکتاپ (وب / ویندوز) =================
   * منوی کنار برنامه (aside.bg-sidebar) با حرکت نرم به‌صورت کشوی باز و
   * بسته‌شونده در می‌آید؛ دستگیرهٔ لبهٔ منو همیشه دیده می‌شود و وضعیت
   * باز/بسته در حافظهٔ محلی ذخیره می‌شود. فقط در عرض ≥ ۱۰۲۴px فعال است؛
   * در موبایل منوی خود برنامه (شیت) به قوت خود باقی است. */

  var DRAWER_KEY = "zen_drawer_v1"; /* 'open' | 'closed' */

  function injectDrawerCss() {
    if (doc.getElementById("zen-drawer-css")) return;
    var st = doc.createElement("style");
    st.id = "zen-drawer-css";
    st.textContent =
      "@media (min-width:1024px){" +
      /* حرکت نرم کشو — فقط منوی کنار برنامه (aside.bg-sidebar)، نه هر aside دیگری */
      " aside.bg-sidebar{transition:margin-right .26s ease;}" +
      " html.zen-drawer-closed aside.bg-sidebar{margin-right:-15rem !important;}" +
      " html.zen-drawer-closed body{overflow-x:hidden !important;}" +
      /* دستگیرهٔ لبهٔ کشو — چسبیده به لبهٔ منو، همیشه دیده می‌شود */
      " .zen-drawer-handle{position:fixed;top:50%;right:15rem;transform:translateY(-50%);z-index:66;" +
      "  width:30px;min-height:92px;border:1px solid #cbd5e1;border-left:none;border-radius:12px 0 0 12px;" +
      "  background:#fff;color:#334155;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;" +
      "  box-shadow:0 4px 14px rgba(0,0,0,.14);padding:6px 0;transition:right .26s ease;font-family:inherit;}" +
      " .zen-drawer-handle:hover{background:#f1f5f9;color:#2563eb;}" +
      " .zen-drawer-handle .zen-drawer-ic{font-size:16px;line-height:1;}" +
      " .zen-drawer-handle .zen-drawer-lbl{font-size:10px;letter-spacing:1px;writing-mode:vertical-rl;}" +
      " html.zen-drawer-closed .zen-drawer-handle{right:0;}" +
      "}" +
      /* موبایل و عرض‌های کمتر: دستگیرهٔ کوچک‌تر روی لبهٔ راست، همیشه دیده می‌شود؛
         کلیک آن منوی موبایل خود برنامه را باز و بسته می‌کند */
      "@media (max-width:1023.9px){" +
      " .zen-drawer-handle{position:fixed;top:50%;right:0;transform:translateY(-50%);z-index:80;" +
      "  width:26px;min-height:72px;border:1px solid #cbd5e1;border-left:none;border-radius:12px 0 0 12px;" +
      "  background:rgba(255,255,255,.92);color:#334155;cursor:pointer;display:flex;flex-direction:column;" +
      "  align-items:center;justify-content:center;box-shadow:0 2px 10px rgba(0,0,0,.18);padding:4px 0;font-family:inherit;}" +
      " .zen-drawer-handle .zen-drawer-ic{font-size:14px;line-height:1;}" +
      " .zen-drawer-handle .zen-drawer-lbl{display:none;}" +
      "}";
    doc.head.appendChild(st);
  }

  function drawerClosed() {
    try { return localStorage.getItem(DRAWER_KEY) === "closed"; } catch (e) { return false; }
  }
  function setDrawer(closed) {
    try { localStorage.setItem(DRAWER_KEY, closed ? "closed" : "open"); } catch (e) {}
    doc.documentElement.classList.toggle("zen-drawer-closed", closed);
    updateHandle();
  }
  /* منوی موبایل خود برنامه: پس‌زمینهٔ نیمه‌شفاف = باز بودن؛ دکمهٔ همبرگری هدر = کلید باز/بسته */
  function mobileMenuOpen() {
    try { return !!doc.querySelector('div[class*="bg-black/40"][class*="inset-0"]'); } catch (e) { return false; }
  }
  function mobileDrawerToggle() {
    var bd = null;
    try { bd = doc.querySelector('div[class*="bg-black/40"][class*="inset-0"]'); } catch (e) {}
    if (bd) { try { bd.click(); } catch (e) {} return; }
    var ham = null;
    try { ham = doc.querySelector('button[class*="lg:hidden"][class*="text-sidebar-foreground"]'); } catch (e) {}
    if (ham) { try { ham.click(); } catch (e) {} return; }
    try { doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); } catch (e) {}
  }
  function updateHandle() {
    var hd = doc.querySelector(".zen-drawer-handle");
    if (!hd) return;
    var mobile = false;
    try { mobile = window.innerWidth < 1024; } catch (e) {}
    var closed = mobile ? !mobileMenuOpen()
                        : doc.documentElement.classList.contains("zen-drawer-closed");
    var ic = hd.querySelector(".zen-drawer-ic");
    if (ic) ic.textContent = closed ? "☰" : "×";
    var lb = hd.querySelector(".zen-drawer-lbl");
    if (lb) lb.textContent = "منو";
    hd.title = closed ? "باز کردن منوی کنار برنامه" : "بستن منوی کنار برنامه";
  }

  function initDrawer() {
    injectDrawerCss();
    if (drawerClosed()) doc.documentElement.classList.add("zen-drawer-closed");
    if (!doc.querySelector(".zen-drawer-handle")) {
      var hd = doc.createElement("button");
      hd.type = "button";
      hd.className = "zen-drawer-handle";
      hd.setAttribute("aria-label", "باز و بسته کردن منوی کنار برنامه");
      var ic = doc.createElement("span");
      ic.className = "zen-drawer-ic";
      var lb = doc.createElement("span");
      lb.className = "zen-drawer-lbl";
      hd.appendChild(ic);
      hd.appendChild(lb);
      hd.addEventListener("click", function () {
        var mobile = false;
        try { mobile = window.innerWidth < 1024; } catch (e) {}
        if (mobile) { mobileDrawerToggle(); updateHandle(); return; }
        var closed = doc.documentElement.classList.contains("zen-drawer-closed");
        setDrawer(!closed);
      });
      doc.body.appendChild(hd);
    }
    updateHandle();
  }

  /* ================= راه‌اندازی ================= */

  /* ================= نشان نسخهٔ در حال اجرا =================
   * شمارهٔ نسخه از همین اسکریپت (?v=NN در index.html) خوانده می‌شود؛
   * در دو جا نمایش داده می‌شود: گوشهٔ پایین صفحه و بالای خود منوی کنار —
   * کاربر همیشه می‌تواند ببیند نسخهٔ برنامه چیست. هیچ‌کدام کلیک‌پذیر نیستند. */
  function assetVer() {
    try {
      var s = doc.querySelector('script[src*="zen-invoice.js"]');
      if (s) { var m = /v=(\d+)/.exec(s.getAttribute("src") || ""); if (m) return m[1]; }
    } catch (e) {}
    return "";
  }
  function initVersionBadge() {
    if (doc.getElementById("zen-ver-badge")) return;
    var v = assetVer();
    if (!v) return;
    var el = doc.createElement("div");
    el.id = "zen-ver-badge";
    el.textContent = "v" + v;
    el.style.cssText = "position:fixed;left:6px;bottom:6px;z-index:60;pointer-events:none;" +
      "font-size:10px;line-height:1;padding:3px 7px;border-radius:8px;direction:ltr;" +
      "background:rgba(37,99,235,.10);color:#2563eb;font-family:inherit";
    doc.body.appendChild(el);
  }
  /* نشان نسخه داخل خود منوی کنار (قبل از سربرگ منو) — روی موبایل هم دیده می‌شود */
  function ensureSidebarChip() {
    var aside = doc.querySelector("aside.bg-sidebar");
    if (!aside || aside.querySelector("#zen-aside-ver")) return;
    var v = assetVer();
    if (!v) return;
    var el = doc.createElement("div");
    el.id = "zen-aside-ver";
    el.textContent = "Zenbalance v" + v;
    el.style.cssText = "direction:ltr;text-align:center;font-size:10px;color:#64748b;" +
      "padding:4px 0 2px;letter-spacing:.4px;pointer-events:none";
    aside.insertBefore(el, aside.firstChild);
  }

  /* ================= به‌روزرسانی خودکار نسخه =================
   * بارگذاری اجباری نسخهٔ تازه از سمت خود سرویس‌ورکر انجام می‌شود
   * (activate → navigate همهٔ صفحه‌های باز — حتی صفحه‌های قدیمی گیرکرده).
   * اینجا فقط هنگام مراجعهٔ مجدد به تب، بررسی نسخه در پس‌زمینه صدا زده
   * می‌شود تا زنجیرهٔ نصب→فعال‌سازی→هدایت هرچه زودتر شروع شود. */
  function initSwAutoUpdate() {
    try {
      if (!navigator.serviceWorker) return;
      doc.addEventListener("visibilitychange", function () {
        if (doc.visibilityState !== "visible") return;
        navigator.serviceWorker.getRegistration().then(function (r) {
          if (r && r.update) try { r.update(); } catch (e) {}
        }).catch(function () {});
      });
    } catch (e) {}
  }

  function boot() {
    if (!doc.body) { setTimeout(boot, 300); return; }
    initDrawer();
    initVersionBadge();
    initSwAutoUpdate();
    ensureSidebarChip();
    var mo = new MutationObserver(scheduleScan);
    mo.observe(doc.documentElement, { childList: true, subtree: true });
    scheduleScan();
    /* دکمهٔ بستن سند با کلید Esc */
    doc.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && openSheetEl) closeSheet();
    });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
