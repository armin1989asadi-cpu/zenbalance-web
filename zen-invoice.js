/* zen-invoice — مشاهدهٔ فاکتور از هر نقطهٔ برنامه + منوی کشویی دسکتاپ
 * =====================================================================
 * ۱) هر جای برنامه که «شماره فاکتور» نمایش داده می‌شود (همهٔ گزارش‌ها،
 *    دفاتر، داشبورد و…) با کلیک، فاکتور اصلی به‌طور کامل باز می‌شود:
 *    ردیف‌ها، جمع، تخفیف، مالیات، شخص، بانک و چاپ A4 / حرارتی ۸۰mm.
 * ۲) در وب و ویندوز (عرض ≥ ۱۰۲۴px) منوی کنار برنامه به‌صورت کشوی
 *    باز و بسته‌شونده در می‌آید و وضعیت آن ذخیره می‌شود.
 *
 * نکتهٔ معماری: داده‌ها فقط از API محلی خود برنامه (/api/crud/… — fetch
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
      .replace(/[,٬\s]/g, "").trim();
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

  /* ================= حافظهٔ نهان داده ================= */

  var cache = { ts: 0, invoices: [], items: [], persons: [], banks: [], stores: [], settings: {} };
  var loading = null;

  function ensureData(force) {
    if (!force && cache.invoices.length && Date.now() - cache.ts < 20000) {
      return Promise.resolve(cache);
    }
    if (loading) return loading;
    loading = Promise.all([
      apiGet("/api/crud/invoice"),
      apiGet("/api/crud/invoiceItem"),
      apiGet("/api/crud/person"),
      apiGet("/api/crud/bank"),
      apiGet("/api/crud/store"),
      apiGet("/api/settings").catch(function () { return { settings: {} }; })
    ]).then(function (res) {
      cache.invoices = (res[0].rows || []).slice();
      cache.items = (res[1].rows || []).slice();
      cache.persons = (res[2].rows || []).slice();
      cache.banks = (res[3].rows || []).slice();
      cache.stores = (res[4].rows || []).slice();
      cache.settings = res[5].settings || {};
      cache.ts = Date.now();
      loading = null;
      return cache;
    }).catch(function (e) {
      loading = null;
      throw e;
    });
    return loading;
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
    SELL: "فاکتور فروش", SELL_PRE: "پیش‌فاکتور فروش", SELL_BACK: "برگشت از فروش",
    BUY: "فاکتور خرید", BUY_BACK: "برگشت از خرید"
  };
  function kindLabel(k) { return KIND_LABELS[k] || (k === "SELL" || k === "SELL_PRE" || k === "SELL_BACK" ? "فروش" : "خرید"); }
  function kindFamily(k) {
    return (k === "BUY" || k === "BUY_BACK") ? "buy" : "sell";
  }

  /* ================= پنجرهٔ مشاهدهٔ فاکتور ================= */

  var openSheetEl = null;
  function closeSheet() {
    if (openSheetEl && openSheetEl.parentNode) openSheetEl.parentNode.removeChild(openSheetEl);
    openSheetEl = null;
  }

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
    closeSheet();
    var items = cache.items.filter(function (x) { return x.invoiceId === inv.id; });
    var tot = computeTotals(items);
    var isBuy = kindFamily(inv.kind) === "buy";

    var ov = doc.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = doc.createElement("div");
    sheet.style.cssText = "background:#fff;border-radius:16px;width:680px;max-width:96vw;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3)";
    var head = doc.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none";
    head.innerHTML = '<div style="font-size:14px;font-weight:700;color:#111827">' +
      kindLabel(inv.kind) + ' — شماره <span style="color:#2563eb">' + (inv.number === null || inv.number === undefined ? "—" : inv.number) + "</span></div>";
    var x = doc.createElement("button");
    x.type = "button";
    x.style.cssText = "border:none;background:transparent;font-size:18px;cursor:pointer;color:#6b7280;padding:2px 6px";
    x.textContent = "×";
    x.addEventListener("click", closeSheet);
    head.appendChild(x);

    var body = doc.createElement("div");
    body.style.cssText = "flex:1;overflow:auto;padding:14px 16px";

    /* خلاصهٔ فاکتور */
    var meta = doc.createElement("div");
    meta.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px 18px;margin:0 0 12px 0;font-size:12.5px";
    function metaRow(label, value) {
      var d = doc.createElement("div");
      d.style.cssText = "display:flex;gap:6px";
      d.innerHTML = '<span style="color:#6b7280;min-width:76px">' + label + ":</span>" +
        '<span style="color:#111827;font-weight:600">' + (value === null || value === undefined || value === "" ? "—" : value) + "</span>";
      meta.appendChild(d);
    }
    metaRow("تاریخ", inv.date);
    metaRow("شخص", personName(inv.personId) || (isBuy ? "فروشنده" : "مشتری"));
    metaRow("نوع پرداخت", inv.payType);
    metaRow("بانک/صندوق", bankName(inv.bankId));
    metaRow("انبار", storeName(inv.storeId));
    metaRow("بازاریاب", inv.visitorId ? personName(inv.visitorId) : null);
    if (inv.isPre) metaRow("وضعیت", "پیش‌فاکتور");
    if (inv.converted) metaRow("تبدیل‌شده", "بله");
    body.appendChild(meta);

    /* جدول ردیف‌ها */
    var tbl = doc.createElement("table");
    tbl.style.cssText = "width:100%;border-collapse:collapse;font-size:12.5px;margin:0 0 12px 0";
    var thead = "<thead><tr>" +
      ["#", "کالا / شرح", "تعداد", "قیمت واحد", "تخفیف", "مالیات٪", "جمع"].map(function (hh) {
        return '<th style="background:#f1f5f9;color:#334155;padding:7px 8px;text-align:right;border:1px solid #e2e8f0;font-size:11.5px">' + hh + "</th>";
      }).join("") + "</tr></thead>";
    var rowsHtml = items.map(function (it, i) {
      var c = Number(it.count) || 0, p = Number(it.unitPrice) || 0, d = Number(it.discount) || 0, t = Number(it.tax) || 0;
      var sum = c * p - d;
      return "<tr>" + [
        String(i + 1),
        it.title + (it.text ? '<span style="color:#6b7280"> — ' + it.text + "</span>" : ""),
        money(c), money(p), money(d), t ? money(t) : "—", money(sum)
      ].map(function (td, j) {
        var align = j >= 2 ? "left" : "right";
        return '<td style="padding:6px 8px;border:1px solid #e2e8f0;text-align:' + align + ';color:#111827">' + td + "</td>";
      }).join("") + "</tr>";
    }).join("");
    tbl.innerHTML = thead + "<tbody>" + (rowsHtml || '<tr><td colspan="7" style="padding:10px;text-align:center;color:#6b7280">ردیفی ثبت نشده است</td></tr>') + "</tbody>";
    body.appendChild(tbl);

    /* جمع‌ها */
    var totals = doc.createElement("div");
    totals.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin:0 0 10px 0";
    function chip(label, value, strong) {
      var d = doc.createElement("div");
      d.style.cssText = "background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:6px 12px;font-size:12.5px;color:#111827" + (strong ? ";background:#eff6ff;border-color:#bfdbfe;font-weight:700" : "");
      d.innerHTML = label + ": <b>" + money(value) + "</b>";
      return d;
    }
    totals.appendChild(chip("جمع اقلام", tot.sub));
    if (tot.disc) totals.appendChild(chip("تخفیف ردیف‌ها", tot.disc));
    if (inv.discount) totals.appendChild(chip("تخفیف فاکتور", inv.discount));
    if (tot.tax) totals.appendChild(chip("مالیات", tot.tax));
    totals.appendChild(chip("مبلغ نهایی", inv.price, true));
    body.appendChild(totals);

    if (inv.desc) {
      var dd = doc.createElement("div");
      dd.style.cssText = "font-size:12px;color:#374151;background:#f9fafb;border-radius:10px;padding:8px 12px;margin:0 0 4px 0";
      dd.textContent = "توضیحات: " + inv.desc;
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
    footBtn("چاپ A4", true, function () { printInvoice(inv, items, "a4"); });
    footBtn("چاپ حرارتی ۸۰mm", false, function () { printInvoice(inv, items, "thermal"); });
    footBtn("بستن", false, closeSheet);

    sheet.appendChild(head); sheet.appendChild(body); sheet.appendChild(foot);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);
    openSheetEl = ov;
  }

  /* انتخابگر وقتی چند فاکتور با یک شماره وجود دارد */
  function openPicker(matches) {
    closeSheet();
    var ov = doc.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl";
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = doc.createElement("div");
    sheet.style.cssText = "background:#fff;border-radius:16px;width:520px;max-width:94vw;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3)";
    var head = doc.createElement("div");
    head.style.cssText = "padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none;font-size:14px;font-weight:700;color:#111827";
    head.textContent = "چند فاکتور با این شماره پیدا شد — انتخاب کنید:";
    var body = doc.createElement("div");
    body.style.cssText = "flex:1;overflow:auto;padding:10px 12px";
    matches.slice(0, 30).forEach(function (inv) {
      var row = doc.createElement("button");
      row.type = "button";
      row.style.cssText = "display:flex;justify-content:space-between;align-items:center;width:100%;border:1px solid #e5e7eb;background:#fff;border-radius:10px;padding:9px 12px;margin:0 0 6px 0;cursor:pointer;font-size:12.5px;font-family:inherit;text-align:right";
      row.innerHTML = '<span style="font-weight:700;color:#111827">' + kindLabel(inv.kind) + "</span>" +
        '<span style="color:#6b7280">' + inv.date + " — " + (personName(inv.personId) || "—") + "</span>" +
        '<span style="color:#2563eb;font-weight:700">' + money(inv.price) + "</span>";
      row.addEventListener("click", function () { openInvoiceSheet(inv); });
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
    return ensureData(false).then(function () {
      var matches = cache.invoices.filter(function (inv) {
        if (inv.deleted) return false;
        var n = Number(inv.number);
        if (n !== number) return false;
        if (kindHint === "sell" && kindFamily(inv.kind) === "buy") return false;
        if (kindHint === "buy" && kindFamily(inv.kind) === "sell") return false;
        return true;
      });
      if (!matches.length) {
        /* بدون صافی نوع دوباره جستجو می‌کنیم */
        matches = cache.invoices.filter(function (inv) { return !inv.deleted && Number(inv.number) === number; });
      }
      if (!matches.length) {
        return ensureData(true).then(function () {
          matches = cache.invoices.filter(function (inv) { return !inv.deleted && Number(inv.number) === number; });
          if (!matches.length) { toast("فاکتوری با شماره " + money(number) + " پیدا نشد", true); return; }
          showMatches(matches);
        });
      }
      showMatches(matches);
      function showMatches(m) {
        if (m.length === 1) openInvoiceSheet(m[0]);
        else openPicker(m);
      }
    });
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

  /* ================= چاپ ================= */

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
    function esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }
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

  /* ================= لینک‌ساز شمارهٔ فاکتور در همهٔ جدول‌ها ================= */

  function linkifyTable(table) {
    if (!table || table.dataset.zenInvLink) return;
    var ths = table.querySelectorAll("thead th");
    if (!ths.length) return;
    /* ستون‌های «شماره فاکتور»: سرستون شامل فاکتور + شماره، یا فقط شمارهٔ فاکتور */
    var cols = [];
    for (var i = 0; i < ths.length; i++) {
      var t = (ths[i].textContent || "").trim();
      var isInvNum = (t.indexOf("فاکتور") >= 0 && t.indexOf("شماره") >= 0) ||
                     t === "شماره فاکتور" || t === "شمارهٔ فاکتور" ||
                     (t.indexOf("فاکتور") >= 0 && t.indexOf("شماره") < 0 && t.length <= 24 && t !== "فاکتورهای فروش و خدمات" && t !== "فاکتورهای خرید");
      if (isInvNum) cols.push(i);
    }
    if (!cols.length) { table.dataset.zenInvLink = "0"; return; }
    table.dataset.zenInvLink = "1";
    var tbody = table.tBodies[0];
    if (!tbody) return;
    function processRow(tr) {
      var cells = tr.children;
      for (var c = 0; c < cols.length; c++) {
        var td = cells[cols[c]];
        if (!td || td.dataset.zenInvCell) continue;
        td.dataset.zenInvCell = "1";
        var txt = (td.textContent || "").trim();
        if (!isNumberish(txt)) continue;
        var rowText = (tr.textContent || "");
        var hint = rowText.indexOf("خرید") >= 0 ? "buy" : (rowText.indexOf("برگشتی") >= 0 || rowText.indexOf("برگشت") >= 0 ? null : "sell");
        td.style.cursor = "pointer";
        td.style.color = "#2563eb";
        td.style.textDecoration = "underline dotted";
        td.title = "مشاهدهٔ فاکتور شماره " + txt;
        td.addEventListener("click", function (ev) {
          ev.stopPropagation();
          window.zenOpenInvoice({ number: this.textContent, kindHint: hint });
        });
      }
    }
    var trs = tbody.rows;
    for (var r = 0; r < trs.length; r++) processRow(trs[r]);
    /* ردیف‌هایی که بعداً اضافه می‌شوند */
    if (!table.__zenInvRowObs) {
      table.__zenInvRowObs = new MutationObserver(function () {
        var trs2 = tbody.rows;
        for (var r2 = 0; r2 < trs2.length; r2++) {
          var cells = trs2[r2].children;
          var done = cells.length && cells[cols[0]] && cells[cols[0]].dataset.zenInvCell;
          if (!done) processRow(trs2[r2]);
        }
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
    }, 300);
  }

  /* ================= منوی کشویی دسکتاپ (وب / ویندوز) ================= */

  var DRAWER_KEY = "zen_drawer_v1"; /* 'open' | 'closed' */

  function injectDrawerCss() {
    if (doc.getElementById("zen-drawer-css")) return;
    var st = doc.createElement("style");
    st.id = "zen-drawer-css";
    st.textContent =
      "@media (min-width:1024px){" +
      " html.zen-drawer-closed aside{display:none !important;}" +
      " .zen-drawer-handle{position:fixed;top:50%;right:0;transform:translateY(-50%);z-index:64;" +
      "  width:30px;height:56px;border:1px solid #cbd5e1;border-left:none;border-radius:12px 0 0 12px;" +
      "  background:#fff;color:#334155;font-size:15px;cursor:pointer;display:flex;align-items:center;justify-content:center;" +
      "  box-shadow:0 4px 14px rgba(0,0,0,.14);padding:0;}" +
      " .zen-drawer-handle:hover{background:#f1f5f9;color:#2563eb;}" +
      "}" +
      "@media (max-width:1023.9px){ .zen-drawer-handle{display:none !important;} }";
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
  function updateHandle() {
    var hd = doc.querySelector(".zen-drawer-handle");
    if (!hd) return;
    var closed = doc.documentElement.classList.contains("zen-drawer-closed");
    hd.textContent = closed ? "☰" : "»";
    hd.title = closed ? "باز کردن منو" : "بستن منو";
  }

  function initDrawer() {
    injectDrawerCss();
    if (drawerClosed()) doc.documentElement.classList.add("zen-drawer-closed");
    var hd = doc.createElement("button");
    hd.type = "button";
    hd.className = "zen-drawer-handle";
    hd.addEventListener("click", function () {
      var closed = doc.documentElement.classList.contains("zen-drawer-closed");
      setDrawer(!closed);
    });
    doc.body.appendChild(hd);
    updateHandle();
  }

  /* ================= راه‌اندازی ================= */

  function boot() {
    if (!doc.body) { setTimeout(boot, 300); return; }
    initDrawer();
    var mo = new MutationObserver(scheduleScan);
    mo.observe(doc.documentElement, { childList: true, subtree: true });
    scheduleScan();
    /* دکمهٔ بستن فاکتور با کلید Esc */
    doc.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && openSheetEl) closeSheet();
    });
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
