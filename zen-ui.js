/* ============================================================
   Zenbalance — سیستم دو طرح رابط کاربری (کلاسیک / مدرن) + پوسته موبایل
   - انتخاب کاربر در localStorage با کلید zen_ui_mode ذخیره می‌شود
   - طرح مدرن = کلاس zen-modern روی تگ html
   - نوار ناوبری پایینِ قابل شخصی‌سازی + دکمه شناور (لوگوی اپ) با
     دو حالت «هوشمند» (زمینه‌ای) و «شخصی» + درگ + نمایش/عدم نمایش
   - دسترسی سریع داشبورد: همیشه اولین پنل + قابل شخصی‌سازی
   ============================================================ */
(function () {
  "use strict";

  var KEY = "zen_ui_mode";
  var THEME_COLOR = { classic: "#131428", modern: "#f4f6f9" };
  var cur = null; // حالت فعلی (null یعنی هنوز انتخاب نشده)

  /* ---------- ذخیره‌سازی ساده و JSON ---------- */
  function storageGet() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "modern" || v === "classic" ? v : null;
    } catch (e) { return null; }
  }
  function storageSet(v) {
    try { localStorage.setItem(KEY, v); } catch (e) {}
  }
  function jget(k, d) {
    try {
      var v = localStorage.getItem(k);
      if (!v) return JSON.parse(JSON.stringify(d));
      var p = JSON.parse(v);
      return (p && typeof p === "object") ? p : JSON.parse(JSON.stringify(d));
    } catch (e) { return JSON.parse(JSON.stringify(d)); }
  }
  function jset(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {}
  }

  function applyClass(mode) {
    document.documentElement.classList.toggle("zen-modern", mode === "modern");
    var m = document.querySelector('meta[name="theme-color"]');
    if (m && THEME_COLOR[mode]) m.setAttribute("content", THEME_COLOR[mode]);
  }

  function getMode() { return cur || storageGet() || "classic"; }

  function setMode(mode, save) {
    cur = mode;
    applyClass(mode);
    if (save) storageSet(mode);
    try { document.dispatchEvent(new CustomEvent("zen-ui-mode", { detail: mode })); } catch (e) {}
  }

  window.zenGetUIMode = getMode;
  window.zenSetUIMode = function (mode) {
    setMode(mode, true);
    showToast(mode === "modern" ? "طرح مدرن فعال شد" : "طرح کلاسیک فعال شد");
  };
  window.zenToggleUIMode = function () {
    window.zenSetUIMode(getMode() === "modern" ? "classic" : "modern");
  };

  /* هم‌گام‌سازی بین تب‌ها */
  window.addEventListener("storage", function (e) {
    if (e.key === KEY && (e.newValue === "modern" || e.newValue === "classic")) {
      cur = e.newValue;
      applyClass(cur);
    }
  });

  /* وضعیت اولیه — اسکریپت درون index.html کلاس را از قبل گذاشته است */
  cur = storageGet();
  if (cur) applyClass(cur);

  /* ---------- توست کوچک ---------- */
  var toastTimer = null;
  function showToast(text) {
    var old = document.getElementById("zen-ui-toast");
    if (old) old.remove();
    var el = document.createElement("div");
    el.id = "zen-ui-toast";
    el.className = "zen-ui-toast";
    el.textContent = text;
    document.body.appendChild(el);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.remove(); }, 2200);
  }

  /* ---------- آیکون (نیم‌دایره) ---------- */
  function iconSvg() {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    var c = document.createElementNS(svg.namespaceURI, "circle");
    c.setAttribute("cx", "12"); c.setAttribute("cy", "12"); c.setAttribute("r", "9");
    svg.appendChild(c);
    var p = document.createElementNS(svg.namespaceURI, "path");
    p.setAttribute("d", "M12 3a9 9 0 0 1 0 18z");
    p.setAttribute("fill", "currentColor");
    p.setAttribute("stroke", "none");
    svg.appendChild(p);
    return svg;
  }

  function optionButton(mode, label, hint, active, onPick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-ui-opt" + (active ? " zen-ui-opt-active" : "");
    var body = document.createElement("span");
    body.className = "zen-ui-opt-body";
    var pv = document.createElement("span");
    pv.className = "zen-ui-preview zen-ui-preview-" + mode;
    var txt = document.createElement("span");
    txt.textContent = label;
    var h = document.createElement("span");
    h.className = "zen-ui-opt-hint";
    h.textContent = hint;
    txt.appendChild(h);
    body.appendChild(pv);
    body.appendChild(txt);
    if (active) {
      var chk = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      chk.setAttribute("viewBox", "0 0 24 24");
      chk.setAttribute("width", "16"); chk.setAttribute("height", "16");
      chk.setAttribute("fill", "none");
      chk.setAttribute("stroke", "currentColor");
      chk.setAttribute("stroke-width", "2.2");
      chk.setAttribute("class", "zen-ui-opt-check");
      var path = document.createElementNS(chk.namespaceURI, "path");
      path.setAttribute("d", "M20 6 9 17l-5-5");
      chk.appendChild(path);
      body.appendChild(chk);
    }
    b.appendChild(body);
    b.addEventListener("click", function () {
      closePops();
      if (onPick) onPick(mode);
      else window.zenSetUIMode(mode);
    });
    return b;
  }

  /* ---------- منوی بازشو دکمه هدر ---------- */
  function closePops() {
    var p = document.getElementById("zen-ui-pop");
    if (p) p.remove();
  }
  function openHeaderPop(btn) {
    closePops();
    var pop = document.createElement("div");
    pop.id = "zen-ui-pop";
    pop.className = "zen-ui-pop";
    var r = btn.getBoundingClientRect();
    pop.style.top = (r.bottom + 6) + "px";
    pop.style.insetInlineStart = "auto";
    var left = Math.min(r.left, window.innerWidth - 260);
    pop.style.left = Math.max(8, left) + "px";
    var t = document.createElement("div");
    t.className = "zen-ui-pop-title";
    t.textContent = "طرح رابط کاربری";
    pop.appendChild(t);
    var mode = getMode();
    pop.appendChild(optionButton("modern", "طرح مدرن (جدید)", "روشن، مینیمال و کاربردی", mode === "modern"));
    pop.appendChild(optionButton("classic", "طرح کلاسیک (فعلی)", "سرمه‌ای و طلایی", mode === "classic"));
    document.body.appendChild(pop);
  }

  document.addEventListener("click", function (e) {
    var pop = document.getElementById("zen-ui-pop");
    if (pop && !pop.contains(e.target) && e.target.closest && !e.target.closest(".zen-ui-header-btn")) closePops();
  }, true);
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closePops();
  });

  /* ---------- دکمه هدر + برگه اولین اجرا ---------- */
  var headerBtn = null;

  function ensureHeaderButton() {
    var header = document.querySelector("header");
    if (!header) { headerBtn = null; return; }
    var row = header.querySelector("div.flex.items-center") || header.firstElementChild;
    if (!row) return;
    if (headerBtn && headerBtn.isConnected && header.contains(headerBtn)) return;

    headerBtn = document.createElement("button");
    headerBtn.type = "button";
    headerBtn.className = "zen-ui-header-btn";
    headerBtn.title = "تغییر طرح رابط کاربری";
    headerBtn.setAttribute("aria-label", "تغییر طرح رابط کاربری");
    headerBtn.appendChild(iconSvg());
    headerBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var pop = document.getElementById("zen-ui-pop");
      if (pop) { closePops(); return; }
      openHeaderPop(headerBtn);
    });

    var msAuto = row.querySelector(".ms-auto");
    if (msAuto) msAuto.insertBefore(headerBtn, msAuto.firstChild);
    else row.appendChild(headerBtn);

    /* نشان ثابت هدر: دایره‌ای کوچک با لوگوی واقعی اپ (به جای مربع آبی حرف Z) */
    var zEl = null;
    var zCand = header.querySelectorAll("div");
    for (var zi = 0; zi < zCand.length; zi++) {
      var cz = zCand[zi];
      if (cz.childElementCount === 0 && cz.textContent.trim() === "Z" && cz.className.indexOf("bg-primary") >= 0) { zEl = cz; break; }
    }
    if (zEl && !zEl.classList.contains("zen-app-badge")) {
      zEl.classList.add("zen-app-badge");
      zEl.textContent = "";
      var zimg = document.createElement("img");
      zimg.className = "zen-app-badge-img";
      zimg.src = "/zenbalance-web/icons/icon-192.png";
      zimg.alt = "Z";
      zimg.draggable = false;
      zEl.appendChild(zimg);
    }

    if (storageGet() === null && !document.getElementById("zen-ui-sheet-overlay")) {
      setTimeout(showFirstRunSheet, 350);
    }
  }

  function showFirstRunSheet() {
    var ov = document.createElement("div");
    ov.id = "zen-ui-sheet-overlay";
    ov.className = "zen-ui-sheet-overlay";
    var sheet = document.createElement("div");
    sheet.className = "zen-ui-sheet";
    sheet.addEventListener("click", function (e) { e.stopPropagation(); });

    var title = document.createElement("div");
    title.className = "zen-ui-sheet-title";
    title.textContent = "طرح نمایش برنامه را انتخاب کنید";
    var desc = document.createElement("div");
    desc.className = "zen-ui-sheet-desc";
    desc.textContent = "طرح جدید «مدرن» به برنامه اضافه شده است؛ طرح فعلی حذف نشده و در هر زمان می‌توانید بین دو طرح جابه‌جا شوید.";
    sheet.appendChild(title);
    sheet.appendChild(desc);

    var mode = getMode();
    sheet.appendChild(optionButton("modern", "طرح مدرن (جدید)", "روشن، مینیمال و کاربردی", mode === "modern", function (m) {
      ov.remove();
      window.zenSetUIMode(m);
    }));
    sheet.appendChild(optionButton("classic", "طرح کلاسیک (فعلی)", "سرمه‌ای و طلایی", mode === "classic", function (m) {
      ov.remove();
      window.zenSetUIMode(m);
    }));

    var note = document.createElement("div");
    note.className = "zen-ui-sheet-note";
    note.textContent = "بعداً می‌توانید از دکمه دایره در نوار بالا یا از بخش تنظیمات، طرح را تغییر دهید.";
    sheet.appendChild(note);

    ov.appendChild(sheet);
    ov.addEventListener("click", function () {
      ov.remove();
      setMode("classic", true);
    });
    document.body.appendChild(ov);
  }

  /* ============================================================
     پوسته موبایل «طرح مدرن»: نوار ناوبری پایینِ شخصی‌سازی‌پذیر
     + دکمه شناور (لوگوی اپ) با حالت هوشمند/شخصی
     ============================================================ */

  var QUICK_TITLES = ["فاکتور فروش", "فاکتور خرید", "ثبت سریع", "اشخاص", "کالاها"];
  var MENU_GROUP_TITLES = ["تعاریف", "محصولات", "انبارداری", "فاکتورها", "امور مالی", "اسناد", "گزارشات و دفاتر", "امکانات", "پشتیبانی"];

  /* مقصدهای ثابت برای نوار پایین و ناوبری */
  var DEST = {
    dash:    { label: "داشبورد",        tab: "داشبورد" },
    sales:   { label: "فروش",           tab: "فاکتورهای فروش و خدمات", quick: "فاکتور فروش" },
    buy:     { label: "خرید",           tab: "فاکتورهای خرید", quick: "فاکتور خرید" },
    goods:   { label: "کالاها",         tab: "کالاها", quick: "کالاها" },
    persons: { label: "اشخاص",          quick: "اشخاص" },
    quick:   { label: "ثبت سریع فروش",  quick: "ثبت سریع" }
  };
  var DEST_KEYS = ["dash", "sales", "buy", "goods", "persons", "quick"];
  var NAV_DEFAULT = ["dash", "sales", "buy", "goods"];
  var NAV_MAX = 5; /* + «بیشتر» همیشه آخر */

  /* کلیدهای تنظیمات */
  var K_NAV = "zen_nav_cfg";
  var K_QA = "zen_qa_cfg";
  var K_FAB = "zen_fab_cfg";
  var K_FAB_POS = "zen_fab_pos";

  function getNavCfg() {
    var c = jget(K_NAV, NAV_DEFAULT);
    if (!Array.isArray(c)) return NAV_DEFAULT.slice();
    var out = [];
    c.forEach(function (k) { if (DEST_KEYS.indexOf(k) >= 0 && out.indexOf(k) < 0) out.push(k); });
    if (!out.length) out = NAV_DEFAULT.slice();
    return out.slice(0, NAV_MAX);
  }

  /* ---------- اکشن‌های داشبورد (دکمه‌های دسترسی سریع برنامه) ---------- */
  var DASH_ACTIONS = [
    { label: "ثبت سریع فروش", icon: "⚡" },
    { label: "فاکتور فروش", icon: "🧾" },
    { label: "فاکتور خرید", icon: "📥" },
    { label: "دریافت", icon: "💰" },
    { label: "پرداخت", icon: "💸" },
    { label: "ورود کالا", icon: "📦" },
    { label: "خروج کالا", icon: "📤" },
    { label: "مانده اشخاص", icon: "📊" }
  ];

  /* ---------- یافتن دکمه‌ها ---------- */
  function headerBtnByTitle(t) {
    var h = document.querySelector("header");
    if (!h) return null;
    var list = h.querySelectorAll("button");
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if ((b.title || b.textContent.trim()) === t) return b;
    }
    return null;
  }
  function tabBtnByTitle(t) {
    var list = document.querySelectorAll("[class*=rounded-t-lg]");
    for (var i = 0; i < list.length; i++) {
      if (list[i].textContent.trim() === t) return list[i];
    }
    return null;
  }
  function asideBtnByTitle(t) {
    var aside = document.querySelector("aside");
    if (!aside) return null;
    var list = aside.querySelectorAll("button,a");
    for (var i = 0; list && i < list.length; i++) {
      if (list[i].textContent.trim() === t) return list[i];
    }
    return null;
  }
  function mainEl() {
    return document.querySelector("main") || document.body;
  }
  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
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
  function activeTabText() {
    var act = document.querySelector("[class*=rounded-t-lg].bg-background");
    return act ? norm(act.textContent) : "";
  }

  /* اجرای یک مقصد: تب باز → دکمه سریع هدر → منوی کناری → دکمه در صفحه */
  function resolveTarget(label) {
    if (label === "داشبورد") { var d0 = asideBtnByTitle("داشبورد"); if (d0) { d0.click(); return true; } }
    var qb = headerBtnByTitle(label);
    if (qb) { qb.click(); return true; }
    var ab = asideBtnByTitle(label);
    if (ab) { ab.click(); return true; }
    var tb = tabBtnByTitle(label);
    if (tb) { tb.click(); return true; }
    var mb = btnByText(label);
    if (mb) { mb.click(); return true; }
    return false;
  }
  /* اجرای مقصد نوار پایین با کلید (tab/quick دقیق‌تر از برچسب است) */
  function runDest(key) {
    var d = DEST[key];
    if (!d) return runAction(key);
    var tb = d.tab && tabBtnByTitle(d.tab);
    if (tb) { tb.click(); return true; }
    var qb = d.quick && headerBtnByTitle(d.quick);
    if (qb) { qb.click(); return true; }
    var ab = (d.tab || d.quick) && asideBtnByTitle(d.tab || d.quick);
    if (ab) { ab.click(); return true; }
    if (key === "dash") {
      var a = asideBtnByTitle("داشبورد");
      if (a) { a.click(); return true; }
    }
    return runAction(d.label);
  }
  /* اگر مستقیم نبود: برای اکشن‌های داشبورد اول به داشبورد برو بعد کلیک کن */
  function runAction(label) {
    if (resolveTarget(label)) return true;
    var isDashAction = DASH_ACTIONS.some(function (a) { return a.label === label; });
    if (isDashAction) {
      var d = asideBtnByTitle("داشبورد");
      if (d) {
        d.click();
        setTimeout(function () {
          var b = btnByText(label);
          if (b) b.click();
        }, 500);
        return true;
      }
    }
    showToast("«" + label + "» در این صفحه یافت نشد");
    return false;
  }

  /* ---------- آیکون‌ها ---------- */
  function svgIcon(d, extra) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    var ds = Array.isArray(d) ? d : [d];
    ds.forEach(function (p) {
      var el = document.createElementNS(svg.namespaceURI, "path");
      el.setAttribute("d", p);
      svg.appendChild(el);
    });
    (extra || []).forEach(function (c) {
      var el = document.createElementNS(svg.namespaceURI, c.tag || "circle");
      for (var k in c) {
        if (k !== "tag") el.setAttribute(k, c[k]);
      }
      svg.appendChild(el);
    });
    return svg;
  }
  var ICONS = {
    dash: [function () { return svgIcon(["m3 9.5 9-7 9 7V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20Z", "M9.5 21.5v-7h5v7"]); }],
    sales: [function () { return svgIcon(["M4 2.5h16v19l-2.3-1.4-2.3 1.4-2.3-1.4-2.3 1.4-2.3-1.4L6.3 22 4 20.6Z", "M8 7.5h8", "M8 11h8"]); }],
    buy: [function () { return svgIcon(["M2.5 3h2l2.5 12.4a1.8 1.8 0 0 0 1.8 1.4h8.5a1.8 1.8 0 0 0 1.8-1.4L21 7H6"], [{ tag: "circle", cx: "9.5", cy: "20.5", r: "1.4" }, { tag: "circle", cx: "17.5", cy: "20.5", r: "1.4" }]); }],
    goods: [function () { return svgIcon(["M21 8.2a1.8 1.8 0 0 0-.9-1.55l-7.2-4.1a1.8 1.8 0 0 0-1.8 0l-7.2 4.1A1.8 1.8 0 0 0 3 8.2v7.6a1.8 1.8 0 0 0 .9 1.55l7.2 4.1a1.8 1.8 0 0 0 1.8 0l7.2-4.1a1.8 1.8 0 0 0 .9-1.55Z", "m3.4 7.1 8.6 4.9 8.6-4.9", "M12 21.6V12"]); }],
    more: [function () { return svgIcon([], [{ tag: "rect", x: "3", y: "3", width: "7.5", height: "7.5", rx: "1.8" }, { tag: "rect", x: "13.5", y: "3", width: "7.5", height: "7.5", rx: "1.8" }, { tag: "rect", x: "3", y: "13.5", width: "7.5", height: "7.5", rx: "1.8" }, { tag: "rect", x: "13.5", y: "13.5", width: "7.5", height: "7.5", rx: "1.8" }]); }],
    persons: [function () { return svgIcon(["M15.5 21v-2a3.5 3.5 0 0 0-3.5-3.5H7A3.5 3.5 0 0 0 3.5 19v2", "M9.5 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M17 11l2 2 4-4.5"]); }],
    quick: [function () { return svgIcon(["m13 2-4.5 8h5L9 20l9-11h-5l1.5-7Z"]); }],
    gear: [function () { return svgIcon(["M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z", "m19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.01A1.7 1.7 0 0 0 10.1 3V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.01a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.03Z"]); }],
    up: [function () { return svgIcon(["m18 15-6-6-6 6"]); }],
    down: [function () { return svgIcon(["m6 9 6 6 6-6"]); }],
    search: [function () { return svgIcon([], [{ tag: "circle", cx: "11", cy: "11", r: "7" }, { tag: "path", d: "m20 20-3.2-3.2" }]); }],
    close: [function () { return svgIcon(["M18 6 6 18", "m6 6 12 12"]); }],
    eyeOff: [function () { return svgIcon(["M10.7 5.2c.4-.1.9-.2 1.3-.2 5 0 8.6 4.2 9.5 6.3.2.4.2.9 0 1.3-.5 1.2-1.4 2.5-2.6 3.6M6.7 6.7C4.4 8 2.9 9.9 2.5 10.7a1.5 1.5 0 0 0 0 1.3C3.4 14.2 7 18.5 12 18.5c1.5 0 2.9-.4 4.1-1M9.9 9.9a3 3 0 1 0 4.2 4.2", "m3 3 18 18"]); }],
    spark: [function () { return svgIcon(["M12 2v4", "m12 18 0 4", "m4.9 4.9 2.9 2.9", "m16.2 16.2 2.9 2.9", "M2 12h4", "m18 12 4 0", "m4.9 19.1 2.9-2.9", "m16.2 7.8 2.9-2.9"]); }]
  };

  /* ============================================================
     نوار ناوبری پایین (قابل شخصی‌سازی)
     ============================================================ */
  var bottomNav = null;
  var bottomNavCfgStr = "";

  function navItemButton(key) {
    var d = DEST[key];
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-nav-item";
    b.setAttribute("data-key", key);
    b.setAttribute("data-tab", (d && d.tab) || "");
    b.appendChild(svgIcon(ICONS[key][0]()));
    var s = document.createElement("span");
    s.textContent = d ? d.label : "";
    b.appendChild(s);
    b.addEventListener("click", function () { runDest(key); });
    return b;
  }
  function moreButton() {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-nav-item";
    b.setAttribute("data-key", "more");
    b.setAttribute("data-tab", "");
    b.appendChild(ICONS.more[0]());
    var s = document.createElement("span");
    s.textContent = "بیشتر";
    b.appendChild(s);
    b.addEventListener("click", function () { openMenuSheet(); });
    return b;
  }

  function renderBottomNav() {
    var cfg = getNavCfg();
    var str = JSON.stringify(cfg);
    if (bottomNav && bottomNav.isConnected && str === bottomNavCfgStr) return;
    bottomNavCfgStr = str;
    if (!bottomNav || !bottomNav.isConnected) {
      bottomNav = document.createElement("nav");
      bottomNav.id = "zen-bottom-nav";
      bottomNav.setAttribute("aria-label", "ناوبری اصلی");
      document.body.appendChild(bottomNav);
    }
    while (bottomNav.firstChild) bottomNav.removeChild(bottomNav.firstChild);
    cfg.forEach(function (k) { bottomNav.appendChild(navItemButton(k)); });
    bottomNav.appendChild(moreButton());
    var edit = document.createElement("button");
    edit.type = "button";
    edit.className = "zen-nav-edit";
    edit.title = "شخصی‌سازی نوار پایین";
    edit.setAttribute("aria-label", "شخصی‌سازی نوار پایین");
    edit.appendChild(ICONS.gear[0]());
    edit.querySelector("svg").setAttribute("width", "14");
    edit.querySelector("svg").setAttribute("height", "14");
    edit.addEventListener("click", function (e) {
      e.stopPropagation();
      openNavCustomizer();
    });
    bottomNav.appendChild(edit);
    syncNavActive();
  }

  function ensureBottomNav() {
    if (!document.body) return;
    var loggedIn = !!document.querySelector("header");
    if (!loggedIn) {
      if (bottomNav && bottomNav.isConnected) { bottomNav.remove(); bottomNav = null; bottomNavCfgStr = ""; }
      ensureFab();
      return;
    }
    renderBottomNav();
    ensureFab();
    syncNavActive();
  }

  function syncNavActive() {
    if (!bottomNav || !bottomNav.isConnected) return;
    var t = activeTabText();
    var sec = detectSection();
    var matched = false;
    Array.prototype.slice.call(bottomNav.querySelectorAll(".zen-nav-item")).forEach(function (it) {
      var key = it.getAttribute("data-key") || "";
      var tab = it.getAttribute("data-tab") || "";
      var on = (!!tab && tab === t) || (!!key && key === sec);
      it.classList.toggle("zen-nav-active", on);
      if (on) matched = true;
    });
    var more = bottomNav.querySelector('[data-key="more"]');
    if (more) more.classList.toggle("zen-nav-active", !matched);
  }

  /* ---------- شخصی‌سازی نوار پایین ---------- */
  function openNavCustomizer() {
    var cfg = getNavCfg();
    var ui = buildSheet("شخصی‌سازی نوار پایین", false);
    var hint = document.createElement("div");
    hint.className = "zen-ui-menu-hint";
    hint.textContent = "حداکثر " + NAV_MAX + " گزینه + «بیشتر». با فلش‌ها ترتیب را عوض کنید.";
    ui.sheet.appendChild(hint);

    var saved;
    function commit() {
      saved = cfg.slice(0, NAV_MAX);
      jset(K_NAV, saved);
      bottomNavCfgStr = "";
      renderBottomNav();
      showToast("نوار پایین به‌روزرسانی شد");
    }

    function row(key) {
      var d = DEST[key];
      var r = document.createElement("div");
      r.className = "zen-cfg-row";
      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = cfg.indexOf(key) >= 0;
      chk.addEventListener("change", function () {
        if (chk.checked) {
          if (cfg.length >= NAV_MAX) { chk.checked = false; showToast("حداکثر " + NAV_MAX + " گزینه"); return; }
          cfg.push(key);
        } else {
          cfg = cfg.filter(function (k) { return k !== key; });
        }
        commit();
      });
      var lab = document.createElement("span");
      lab.className = "zen-cfg-label";
      lab.textContent = d.label;
      r.appendChild(chk);
      r.appendChild(lab);
      var act = document.createElement("span");
      act.className = "zen-cfg-actions";
      var up = document.createElement("button");
      up.type = "button";
      up.className = "zen-cfg-arrow";
      up.appendChild(ICONS.up[0]());
      up.querySelector("svg").setAttribute("width", "14");
      up.querySelector("svg").setAttribute("height", "14");
      up.addEventListener("click", function () {
        var i = cfg.indexOf(key);
        if (i > 0) { cfg.splice(i - 1, 0, cfg.splice(i, 1)[0]); commit(); }
      });
      var dn = document.createElement("button");
      dn.type = "button";
      dn.className = "zen-cfg-arrow";
      dn.appendChild(ICONS.down[0]());
      dn.querySelector("svg").setAttribute("width", "14");
      dn.querySelector("svg").setAttribute("height", "14");
      dn.addEventListener("click", function () {
        var i = cfg.indexOf(key);
        if (i >= 0 && i < cfg.length - 1) { cfg.splice(i + 1, 0, cfg.splice(i, 1)[0]); commit(); }
      });
      act.appendChild(up);
      act.appendChild(dn);
      r.appendChild(act);
      return r;
    }

    DEST_KEYS.forEach(function (k) { ui.listWrap.appendChild(row(k)); });
    var locked = document.createElement("div");
    locked.className = "zen-cfg-row zen-cfg-locked";
    var lab = document.createElement("span");
    lab.className = "zen-cfg-label";
    lab.textContent = "بیشتر (منوی کامل — ثابت)";
    locked.appendChild(lab);
    ui.listWrap.appendChild(locked);

    var reset = document.createElement("button");
    reset.type = "button";
    reset.className = "zen-ui-menu-item zen-cfg-reset";
    reset.textContent = "بازنشانی به پیش‌فرض";
    reset.addEventListener("click", function () {
      jset(K_NAV, NAV_DEFAULT);
      bottomNavCfgStr = "";
      renderBottomNav();
      showToast("نوار پایین به حالت پیش‌فرض بازگشت");
      ui.ov.remove();
    });
    ui.sheet.appendChild(reset);

    document.body.appendChild(ui.ov);
  }

  /* ============================================================
     برگه‌ها (منو / ناوبری شناور)
     ============================================================ */
  function buildSheet(titleText, withSearch) {
    var ov = document.createElement("div");
    ov.className = "zen-ui-sheet-overlay zen-ui-menu-overlay";
    var sheet = document.createElement("div");
    sheet.className = "zen-ui-sheet zen-ui-sheet-menu";
    sheet.addEventListener("click", function (e) { e.stopPropagation(); });

    var head = document.createElement("div");
    head.className = "zen-ui-menu-head";
    var ttl = document.createElement("div");
    ttl.className = "zen-ui-menu-title";
    ttl.textContent = titleText;
    var x = document.createElement("button");
    x.type = "button";
    x.className = "zen-ui-menu-close";
    x.setAttribute("aria-label", "بستن");
    x.appendChild(ICONS.close[0]());
    x.addEventListener("click", function () { ov.remove(); });
    head.appendChild(ttl);
    head.appendChild(x);
    sheet.appendChild(head);

    var listWrap = document.createElement("div");
    listWrap.className = "zen-ui-menu-list";
    sheet.appendChild(listWrap);

    var search = null;
    if (withSearch) {
      search = document.createElement("input");
      search.type = "text";
      search.className = "zen-ui-menu-search";
      search.placeholder = "جستجو در منو…";
      search.setAttribute("aria-label", "جستجو در منو");
      sheet.insertBefore(search, listWrap);
    }

    ov.appendChild(sheet);
    ov.addEventListener("click", function () { ov.remove(); });
    document.addEventListener("keydown", function esc(e) {
      if (e.key === "Escape") { ov.remove(); document.removeEventListener("keydown", esc); }
    });
    return { ov: ov, sheet: sheet, listWrap: listWrap, search: search };
  }

  function menuItemRow(text, hint, onClick, extraClass) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-ui-menu-item" + (extraClass ? " " + extraClass : "");
    var body = document.createElement("span");
    body.className = "zen-ui-menu-item-txt";
    body.textContent = text;
    b.appendChild(body);
    if (hint) {
      var h = document.createElement("span");
      h.className = "zen-ui-menu-item-hint";
      h.textContent = hint;
      b.appendChild(h);
    }
    b.addEventListener("click", function () {
      closePops();
      var s = document.querySelectorAll(".zen-ui-menu-overlay");
      for (var i = 0; i < s.length; i++) s[i].remove();
      onClick();
    });
    return b;
  }

  function closeAllSheets() {
    var s = document.querySelectorAll(".zen-ui-menu-overlay");
    for (var i = 0; i < s.length; i++) s[i].remove();
  }

  function extractAsideMenu() {
    var aside = document.querySelector("aside");
    if (!aside) return null;
    var groups = [];
    var g = null;
    Array.prototype.slice.call(aside.querySelectorAll("button,a")).forEach(function (b) {
      var t = norm(b.textContent);
      if (!t) return;
      if (MENU_GROUP_TITLES.indexOf(t) >= 0) {
        if (g && g.items.length) groups.push(g);
        g = { title: t, items: [] };
      } else if (t !== "داشبورد") {
        if (!g) { g = { title: "سایر", items: [] }; groups.push(g); }
        var dup = g.items.some(function (it) { return it.t === t; });
        if (!dup) g.items.push({ t: t, el: b });
      }
    });
    if (g && g.items.length) groups.push(g);
    return groups.length ? groups : null;
  }

  /* فهرست برچسب‌های قابل افزودن (منوی واقعی برنامه + اکشن‌های داشبورد) */
  function buildCatalog() {
    var labels = [];
    function add(t) { if (t && labels.indexOf(t) < 0) labels.push(t); }
    add("داشبورد");
    DASH_ACTIONS.forEach(function (a) { add(a.label); });
    var groups = extractAsideMenu() || [];
    groups.forEach(function (gp) { gp.items.forEach(function (it) { add(it.t); }); });
    return labels;
  }

  function openMenuSheet() {
    var ui = buildSheet("منوی برنامه", true);
    var listWrap = ui.listWrap;

    var tabs = Array.prototype.slice.call(document.querySelectorAll("[class*=rounded-t-lg]"))
      .map(function (t) { return { t: norm(t.textContent), el: t }; });
    if (tabs.length > 0) {
      var secT = document.createElement("div");
      secT.className = "zen-ui-menu-group";
      var gt = document.createElement("div");
      gt.className = "zen-ui-menu-group-title";
      gt.textContent = "تب‌های باز";
      secT.appendChild(gt);
      tabs.forEach(function (tb) {
        secT.appendChild(menuItemRow(tb.t, null, function () { tb.el.click(); }));
      });
      listWrap.appendChild(secT);
    }

    var groups = extractAsideMenu() || [];
    groups.forEach(function (g) {
      var sec = document.createElement("div");
      sec.className = "zen-ui-menu-group";
      sec.setAttribute("data-search", (g.title + " " + g.items.map(function (it) { return it.t; }).join(" ")));
      var gt = document.createElement("div");
      gt.className = "zen-ui-menu-group-title";
      gt.textContent = g.title;
      sec.appendChild(gt);
      g.items.forEach(function (it) {
        sec.appendChild(menuItemRow(it.t, null, function () {
          try { it.el.click(); } catch (e) {}
        }));
      });
      listWrap.appendChild(sec);
    });

    /* پانوشت: تنظیمات پوسته */
    var foot = document.createElement("div");
    foot.className = "zen-ui-menu-group zen-ui-menu-foot";
    var ft = document.createElement("div");
    ft.className = "zen-ui-menu-group-title";
    ft.textContent = "نمایش و طرح";
    foot.appendChild(ft);
    var fabCfg = jget(K_FAB, {});
    if (fabCfg.visible === false) {
      foot.appendChild(menuItemRow("نمایش دکمه شناور ناوبری", "دکمه شناور در همه صفحات", function () {
        fabCfg.visible = true;
        jset(K_FAB, fabCfg);
        ensureFab();
        showToast("دکمه شناور نمایش داده شد");
      }));
    }
    foot.appendChild(menuItemRow("شخصی‌سازی نوار پایین", "انتخاب و ترتیب گزینه‌ها", function () {
      openNavCustomizer();
    }));
    foot.appendChild(menuItemRow("تغییر طرح رابط کاربری", getMode() === "modern" ? "طرح فعلی: مدرن" : "طرح فعلی: کلاسیک", function () {
      window.zenToggleUIMode();
    }));
    listWrap.appendChild(foot);

    if (ui.search) {
      ui.search.addEventListener("input", function () {
        var q = norm(ui.search.value);
        Array.prototype.slice.call(listWrap.querySelectorAll(".zen-ui-menu-group")).forEach(function (sec) {
          var hay = norm(sec.getAttribute("data-search") || "");
          var isFoot = sec.className.indexOf("zen-ui-menu-foot") >= 0;
          sec.style.display = (!q || isFoot || hay.indexOf(q) >= 0) ? "" : "none";
        });
      });
    }

    document.body.appendChild(ui.ov);
    if (ui.search) setTimeout(function () { try { ui.search.focus(); } catch (e) {} }, 60);
  }

  /* ============================================================
     حالت هوشمند — تشخیص بخش فعلی و پیشنهاد اقدامات زمینه‌ای
     ============================================================ */
  var SECTION_NAMES = {
    dashboard: "داشبورد", sales: "فاکتورهای فروش", buy: "فاکتورهای خرید",
    goods: "کالاها", persons: "اشخاص", inventory: "انبارداری",
    checks: "چک‌ها", reports: "گزارش‌ها و دفاتر", reminders: "یادآوری‌ها",
    login: "صفحه ورود", other: "این بخش"
  };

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

  function smartItems() {
    var sec = detectSection();
    var items = []; /* {label, hint, run, kind: next|prev|act} */
    function push(label, hint, run, kind) { items.push({ label: label, hint: hint, run: run, kind: kind || "act" }); }
    function mainBtn(label, hint, kind) {
      var b = btnByText(label);
      if (b) push(label, hint || "در همین صفحه", function () { b.click(); }, kind);
      return !!b;
    }
    function dest(label, hint, kind) {
      push(label, hint || "پیمایش", function () { runAction(label); }, kind);
    }

    if (sec === "login") {
      push("ورود به برنامه", "با حساب پیش‌فرض admin", function () { showToast("نام کاربری و رمز را وارد کنید"); }, "next");
      return { sec: sec, items: items };
    }

    if (sec === "dashboard") {
      push("صدور فاکتور فروش", "مرحله بعد: فروش جدید", function () { runAction("فاکتور فروش"); }, "next");
      push("ثبت سریع فروش", "سریع‌ترین راه ثبت فروش", function () { runAction("ثبت سریع فروش"); });
      push("ثبت فاکتور خرید", "خرید جدید", function () { runAction("فاکتور خرید"); });
      push("دریافت از مشتری", "امور مالی", function () { runAction("دریافت"); });
      push("پرداخت به فروشنده", "امور مالی", function () { runAction("پرداخت"); });
      push("ورود کالا به انبار", "انبارداری", function () { runAction("ورود کالا"); });
      push("کالاها", "مدیریت کالاها", function () { runAction("کالاها"); });
      push("اشخاص", "مدیریت مشتریان و فروشندگان", function () { runAction("اشخاص"); });
      return { sec: sec, items: items };
    }

    if (sec === "sales" || sec === "buy") {
      mainBtn("جدید", "مرحله بعد: ثبت فاکتور جدید", "next");
      mainBtn("چاپ", "چاپ فاکتور انتخاب‌شده");
      mainBtn("خروجی اکسل", "دریافت فایل اکسل");
      mainBtn("ستون‌ها", "تنظیم ستون‌های جدول");
      dest("داشبورد", "مرحله قبل", "prev");
      return { sec: sec, items: items };
    }

    if (sec === "goods") {
      mainBtn("جدید", "مرحله بعد: ثبت کالای جدید", "next");
      mainBtn("ورود از اکسل", "ورود گروهی کالاها");
      mainBtn("خروجی اکسل", "دریافت فایل اکسل");
      mainBtn("قالب اکسل", "دانلود قالب ۱۸ ستونه");
      mainBtn("ستون‌ها", "تنظیم ستون‌های جدول");
      dest("کالاهای انبار", "موجودی انبار", "act");
      dest("داشبورد", "مرحله قبل", "prev");
      return { sec: sec, items: items };
    }

    if (sec === "persons") {
      mainBtn("جدید", "مرحله بعد: ثبت شخص جدید", "next");
      mainBtn("خروجی اکسل", "دریافت فایل اکسل");
      mainBtn("ستون‌ها", "تنظیم ستون‌های جدول");
      dest("داشبورد", "مرحله قبل", "prev");
      return { sec: sec, items: items };
    }

    /* بخش‌های دیگر: اقدامات واقعیِ همین صفحه + رفتن به داشبورد */
    var seen = {};
    var pool = mainEl().querySelectorAll("button");
    Array.prototype.slice.call(pool).forEach(function (b) {
      if (items.length >= 6) return;
      var t = norm(b.textContent);
      if (!t || t.length > 20 || seen[t]) return;
      var r = b.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      seen[t] = 1;
      var isNavLike = (t === "داشبورد");
      push(t, "در همین صفحه", function () { b.click(); }, isNavLike ? "prev" : "act");
    });
    if (sec !== "dashboard") dest("داشبورد", "مرحله قبل", "prev");
    return { sec: sec, items: items };
  }

  /* ============================================================
     دکمه شناور (لوگوی اپ) — درگ + نمایش/عدم نمایش + دو حالت منو
     ============================================================ */
  var fab = null;
  var fabPos = null;
  var fabDrag = null;
  var suppressFabClick = false;
  var FAB_SIZE = 40;

  function getFabCfg() {
    var c = jget(K_FAB, { visible: true, mode: "smart", items: DASH_ACTIONS.map(function (a) { return a.label; }).concat(["کالاها", "اشخاص"]) });
    if (typeof c.visible !== "boolean") c.visible = true;
    if (c.mode !== "smart" && c.mode !== "custom") c.mode = "smart";
    if (!Array.isArray(c.items)) c.items = [];
    return c;
  }
  function defaultFabPos() {
    return { x: 34, y: window.innerHeight - 100 };
  }
  function clampPos(p) {
    var m = 26;
    return {
      x: Math.min(Math.max(p.x, m), window.innerWidth - m),
      y: Math.min(Math.max(p.y, m), window.innerHeight - m)
    };
  }
  function applyFabPos() {
    if (!fab || !fabPos) return;
    fab.style.left = (fabPos.x - FAB_SIZE / 2) + "px";
    fab.style.top = (fabPos.y - FAB_SIZE / 2) + "px";
    fab.style.insetInlineStart = "auto";
    fab.style.bottom = "auto";
    fab.style.right = "auto";
  }

  function ensureFab() {
    if (!document.body) return;
    var cfg = getFabCfg();
    if (cfg.visible === false) {
      if (fab && fab.isConnected) fab.remove();
      return;
    }
    if (fab && fab.isConnected) return;
    fab = document.createElement("button");
    fab.type = "button";
    fab.id = "zen-fab";
    fab.title = "ناوبری سریع";
    fab.setAttribute("aria-label", "ناوبری سریع");
    /* لوگوی واقعی اپ — دایره کوچک با تصویر آیکون برنامه */
    var logo = document.createElement("img");
    logo.className = "zen-fab-logo";
    logo.src = "/zenbalance-web/icons/icon-192.png";
    logo.alt = "Z";
    logo.draggable = false;
    logo.addEventListener("error", function () {
      var s = document.createElement("span");
      s.className = "zen-fab-logo";
      s.textContent = "Z";
      logo.replaceWith(s);
    });
    fab.appendChild(logo);

    /* درگ با Pointer Events — حرکت > ۶px = جابه‌جایی، کمتر = باز کردن منو */
    fab.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      fabDrag = { sx: e.clientX, sy: e.clientY, ox: fabPos.x, oy: fabPos.y, moved: false };
      try { fab.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    fab.addEventListener("pointermove", function (e) {
      if (!fabDrag) return;
      var dx = e.clientX - fabDrag.sx;
      var dy = e.clientY - fabDrag.sy;
      if (!fabDrag.moved && Math.sqrt(dx * dx + dy * dy) > 6) {
        fabDrag.moved = true;
        fab.classList.add("zen-fab-drag");
      }
      if (fabDrag.moved) {
        fabPos = clampPos({ x: fabDrag.ox + dx, y: fabDrag.oy + dy });
        applyFabPos();
        e.preventDefault();
      }
    });
    function endDrag(e) {
      if (!fabDrag) return;
      if (fabDrag.moved) {
        jset(K_FAB_POS, fabPos);
      } else {
        suppressFabClick = true;
        setTimeout(function () { suppressFabClick = false; }, 80);
        openFabMenu();
      }
      fab.classList.remove("zen-fab-drag");
      fabDrag = null;
    }
    fab.addEventListener("pointerup", endDrag);
    fab.addEventListener("pointercancel", function () {
      fab.classList.remove("zen-fab-drag");
      fabDrag = null;
    });
    fab.addEventListener("click", function (e) {
      if (suppressFabClick) { e.preventDefault(); e.stopPropagation(); return; }
    });

    document.body.appendChild(fab);
    fabPos = clampPos(jget(K_FAB_POS, defaultFabPos()));
    applyFabPos();
  }

  window.addEventListener("resize", function () {
    if (fabPos) { fabPos = clampPos(fabPos); applyFabPos(); }
  });

  /* منوی دکمه شناور — پاپ‌آپ مینیمال: سوییچ کوچک + لیست اقدامات + دو آیکون */
  function openFabMenu() {
    closeAllSheets();
    var cfg = getFabCfg();

    var ov = document.createElement("div");
    ov.className = "zen-ui-sheet-overlay zen-ui-menu-overlay zen-fab-pop-ov";
    var pop = document.createElement("div");
    pop.className = "zen-fab-pop";
    pop.addEventListener("click", function (e) { e.stopPropagation(); });

    /* سرِ مینیمال: سوییچ کوچک هوشمند/من + دو آیکون ابزار */
    var head = document.createElement("div");
    head.className = "zen-fab-pop-head";
    var tabs = document.createElement("div");
    tabs.className = "zen-ui-mode-tabs zen-fab-pop-tabs";
    var bSmart = document.createElement("button");
    bSmart.type = "button";
    bSmart.className = "zen-ui-mode-tab" + (cfg.mode === "smart" ? " zen-ui-mode-tab-active" : "");
    bSmart.textContent = "هوشمند";
    var bCustom = document.createElement("button");
    bCustom.type = "button";
    bCustom.className = "zen-ui-mode-tab" + (cfg.mode === "custom" ? " zen-ui-mode-tab-active" : "");
    bCustom.textContent = "گزینه‌های من";
    bSmart.addEventListener("click", function () {
      cfg.mode = "smart"; jset(K_FAB, cfg);
      bSmart.classList.add("zen-ui-mode-tab-active");
      bCustom.classList.remove("zen-ui-mode-tab-active");
      renderList();
    });
    bCustom.addEventListener("click", function () {
      cfg.mode = "custom"; jset(K_FAB, cfg);
      bCustom.classList.add("zen-ui-mode-tab-active");
      bSmart.classList.remove("zen-ui-mode-tab-active");
      renderList();
    });
    tabs.appendChild(bSmart);
    tabs.appendChild(bCustom);
    head.appendChild(tabs);

    var tools = document.createElement("div");
    tools.className = "zen-fab-pop-tools";
    var gear = document.createElement("button");
    gear.type = "button";
    gear.className = "zen-fab-pop-tool";
    gear.title = "شخصی‌سازی گزینه‌ها";
    gear.setAttribute("aria-label", "شخصی‌سازی گزینه‌ها");
    gear.appendChild(ICONS.gear[0]());
    gear.addEventListener("click", function () { openFabCustomizer(cfg); });
    var hide = document.createElement("button");
    hide.type = "button";
    hide.className = "zen-fab-pop-tool";
    hide.title = "مخفی کردن دکمه شناور";
    hide.setAttribute("aria-label", "مخفی کردن دکمه شناور");
    hide.appendChild(ICONS.eyeOff[0]());
    hide.addEventListener("click", function () {
      cfg.visible = false;
      jset(K_FAB, cfg);
      ov.remove();
      if (fab && fab.isConnected) fab.remove();
      showToast("دکمه شناور مخفی شد — از منوی «بیشتر» می‌توانید نمایشش دهید");
    });
    tools.appendChild(gear);
    tools.appendChild(hide);
    head.appendChild(tools);
    pop.appendChild(head);

    var listWrap = document.createElement("div");
    listWrap.className = "zen-fab-pop-list";
    pop.appendChild(listWrap);

    function renderList() {
      while (listWrap.firstChild) listWrap.removeChild(listWrap.firstChild);
      if (cfg.mode === "smart") {
        var sm = smartItems();
        var cap = document.createElement("div");
        cap.className = "zen-fab-pop-cap";
        cap.textContent = SECTION_NAMES[sm.sec] ? ("این بخش: " + SECTION_NAMES[sm.sec]) : "";
        if (cap.textContent) listWrap.appendChild(cap);
        if (!sm.items.length) {
          listWrap.appendChild(menuItemRow("اقدامی در این بخش یافت نشد", null, function () { openMenuSheet(); }));
        }
        sm.items.forEach(function (it) {
          var cls = it.kind === "next" ? "zen-row-next" : (it.kind === "prev" ? "zen-row-prev" : "");
          listWrap.appendChild(menuItemRow(it.label, null, it.run, cls));
        });
      } else {
        if (!cfg.items.length) {
          var cap2 = document.createElement("div");
          cap2.className = "zen-fab-pop-cap";
          cap2.textContent = "گزینه‌ای اضافه نشده — با چرخ‌دنده اضافه کنید";
          listWrap.appendChild(cap2);
        }
        cfg.items.forEach(function (label) {
          listWrap.appendChild(menuItemRow(label, null, function () { runAction(label); }));
        });
      }
    }
    renderList();

    ov.appendChild(pop);
    ov.addEventListener("click", function () { ov.remove(); });
    document.addEventListener("keydown", function esc(e) {
      if (e.key === "Escape") { ov.remove(); document.removeEventListener("keydown", esc); }
    });
    document.body.appendChild(ov);
  }

  /* شخصی‌سازی گزینه‌های دکمه شناور (حالت شخصی) */
  function openFabCustomizer(cfg) {
    closeAllSheets();
    var ui = buildSheet("گزینه‌های دکمه شناور", false);
    var hint = document.createElement("div");
    hint.className = "zen-ui-menu-hint";
    hint.textContent = "این گزینه‌ها در حالت «گزینه‌های من» نمایش داده می‌شوند. با فلش‌ها ترتیب را عوض کنید.";
    ui.sheet.appendChild(hint);

    var catalog = buildCatalog();
    var list = cfg.items.slice();

    function commit() {
      cfg.items = list;
      jset(K_FAB, cfg);
    }

    function row(label) {
      var r = document.createElement("div");
      r.className = "zen-cfg-row";
      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = list.indexOf(label) >= 0;
      chk.addEventListener("change", function () {
        if (chk.checked) list.push(label);
        else list = list.filter(function (l) { return l !== label; });
        commit();
      });
      var lab = document.createElement("span");
      lab.className = "zen-cfg-label";
      lab.textContent = label;
      r.appendChild(chk);
      r.appendChild(lab);
      var act = document.createElement("span");
      act.className = "zen-cfg-actions";
      var up = document.createElement("button");
      up.type = "button";
      up.className = "zen-cfg-arrow";
      up.appendChild(ICONS.up[0]());
      up.querySelector("svg").setAttribute("width", "14");
      up.querySelector("svg").setAttribute("height", "14");
      up.addEventListener("click", function () {
        var i = list.indexOf(label);
        if (i > 0) { list.splice(i - 1, 0, list.splice(i, 1)[0]); commit(); }
      });
      var dn = document.createElement("button");
      dn.type = "button";
      dn.className = "zen-cfg-arrow";
      dn.appendChild(ICONS.down[0]());
      dn.querySelector("svg").setAttribute("width", "14");
      dn.querySelector("svg").setAttribute("height", "14");
      dn.addEventListener("click", function () {
        var i = list.indexOf(label);
        if (i >= 0 && i < list.length - 1) { list.splice(i + 1, 0, list.splice(i, 1)[0]); commit(); }
      });
      act.appendChild(up);
      act.appendChild(dn);
      r.appendChild(act);
      return r;
    }

    catalog.forEach(function (label) { ui.listWrap.appendChild(row(label)); });

    document.body.appendChild(ui.ov);
  }

  /* ============================================================
     داشبورد: دسترسی سریع — همیشه اولین پنل + شخصی‌سازی
     ============================================================ */
  function getQaCfg() {
    var c = jget(K_QA, { hidden: [], extra: [] });
    if (!Array.isArray(c.hidden)) c.hidden = [];
    if (!Array.isArray(c.extra)) c.extra = [];
    return c;
  }

  function enhanceDashboard() {
    if (!document.documentElement.classList.contains("zen-modern")) return;
    if (!document.querySelector("header")) return;

    /* کارت‌های آمار (مطابق قبل) */
    var grids = document.querySelectorAll("main .grid.grid-cols-2");
    Array.prototype.slice.call(grids).forEach(function (g) {
      if (g.children.length < 4) return;
      Array.prototype.slice.call(g.children).forEach(function (c) {
        if (!(c instanceof HTMLElement)) return;
        if (c.getAttribute("data-slot") !== "card") return;
        var t = c.textContent;
        if (t.indexOf("فروش امروز") >= 0 || t.indexOf("فروش این ماه") >= 0) c.classList.add("zen-hero");
        else c.classList.add("zen-mini");
      });
    });

    /* پنل دسترسی سریع */
    var titles = document.querySelectorAll("main div");
    var qaTitle = null;
    for (var i = 0; i < titles.length; i++) {
      if (titles[i].childElementCount === 0 && norm(titles[i].textContent) === "دسترسی سریع") { qaTitle = titles[i]; break; }
    }
    if (!qaTitle) return;
    var panel = qaTitle.closest('[data-slot="card"]') || qaTitle.parentElement;
    if (!panel || !(panel instanceof HTMLElement)) return;

    /* ۱) همیشه اولین پنل داشبورد */
    var statsGrid = document.querySelector("main .grid.grid-cols-2");
    if (statsGrid && statsGrid.parentElement && statsGrid.parentElement.contains(panel)) {
      var cont = statsGrid.parentElement;
      if (cont.firstElementChild !== panel) cont.insertBefore(panel, cont.firstChild);
    } else {
      var pg = panel.parentElement;
      if (pg && pg.firstElementChild !== panel) pg.insertBefore(panel, pg.firstChild);
    }
    panel.classList.add("zen-qa-panel");
    if (panel.style.order && panel.style.order !== "0") panel.style.order = "";

    /* ۲) دکمه شخصی‌سازی */
    if (!panel.querySelector(".zen-qa-gear")) {
      var gear = document.createElement("button");
      gear.type = "button";
      gear.className = "zen-qa-gear";
      gear.title = "شخصی‌سازی دسترسی سریع";
      gear.setAttribute("aria-label", "شخصی‌سازی دسترسی سریع");
      gear.appendChild(ICONS.gear[0]());
      gear.querySelector("svg").setAttribute("width", "15");
      gear.querySelector("svg").setAttribute("height", "15");
      gear.addEventListener("click", function () { openQaCustomizer(); });
      panel.appendChild(gear);
    }

    /* ۳) اعمال پنهان/نمایش + گزینه‌های اضافه */
    var cfg = getQaCfg();
    var inner = panel.querySelectorAll("button");
    Array.prototype.slice.call(inner).forEach(function (b) {
      if (b.classList.contains("zen-qa-gear") || b.getAttribute("data-zen-qa-extra")) return;
      b.setAttribute("data-zen-qa-label", norm(b.textContent));
      var hidden = cfg.hidden.indexOf(norm(b.textContent)) >= 0;
      b.style.display = hidden ? "none" : "";
    });
    Array.prototype.slice.call(panel.querySelectorAll("[data-zen-qa-extra]")).forEach(function (b) { b.remove(); });
    if (cfg.extra.length) {
      var grid = qaTitle.nextElementSibling;
      var target = (grid && grid.tagName === "DIV" && grid.className.indexOf("grid") >= 0) ? grid : panel;
      cfg.extra.forEach(function (label) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm hover:bg-muted transition-colors text-right";
        b.setAttribute("data-zen-qa-extra", label);
        var ic = document.createElement("span");
        ic.className = "text-lg";
        ic.textContent = "✦";
        b.appendChild(ic);
        var sp = document.createElement("span");
        sp.textContent = " " + label;
        b.appendChild(sp);
        b.addEventListener("click", function () { runAction(label); });
        target.appendChild(b);
      });
    }
  }

  /* شخصی‌سازی پنل دسترسی سریع داشبورد */
  function openQaCustomizer() {
    closeAllSheets();
    var cfg = getQaCfg();
    var ui = buildSheet("دسترسی سریع داشبورد", false);
    var hint = document.createElement("div");
    hint.className = "zen-ui-menu-hint";
    hint.textContent = "تیک = نمایش. گزینه‌های اضافه از منوی برنامه هم می‌توانید اضافه کنید.";
    ui.sheet.appendChild(hint);

    /* گزینه‌های فعلی پنل */
    var current = [];
    var panel = document.querySelector(".zen-qa-panel");
    if (panel) {
      Array.prototype.slice.call(panel.querySelectorAll("button")).forEach(function (b) {
        if (b.classList.contains("zen-qa-gear") || b.getAttribute("data-zen-qa-extra")) return;
        var l = norm(b.textContent);
        if (l && current.indexOf(l) < 0) current.push(l);
      });
    }

    function mkRow(label, checked, onToggle, withArrows, listRef) {
      var r = document.createElement("div");
      r.className = "zen-cfg-row";
      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = checked;
      chk.addEventListener("change", function () { onToggle(chk.checked); });
      var lab = document.createElement("span");
      lab.className = "zen-cfg-label";
      lab.textContent = label;
      r.appendChild(chk);
      r.appendChild(lab);
      if (withArrows && listRef) {
        var act = document.createElement("span");
        act.className = "zen-cfg-actions";
        var up = document.createElement("button");
        up.type = "button";
        up.className = "zen-cfg-arrow";
        up.appendChild(ICONS.up[0]());
        up.querySelector("svg").setAttribute("width", "14");
        up.querySelector("svg").setAttribute("height", "14");
        up.addEventListener("click", function () {
          var i = listRef.indexOf(label);
          if (i > 0) { listRef.splice(i - 1, 0, listRef.splice(i, 1)[0]); commit(); }
        });
        var dn = document.createElement("button");
        dn.type = "button";
        dn.className = "zen-cfg-arrow";
        dn.appendChild(ICONS.down[0]());
        dn.querySelector("svg").setAttribute("width", "14");
        dn.querySelector("svg").setAttribute("height", "14");
        dn.addEventListener("click", function () {
          var i = listRef.indexOf(label);
          if (i >= 0 && i < listRef.length - 1) { listRef.splice(i + 1, 0, listRef.splice(i, 1)[0]); commit(); }
        });
        act.appendChild(up);
        act.appendChild(dn);
        r.appendChild(act);
      }
      return r;
    }

    var groups = document.createElement("div");
    groups.className = "zen-ui-menu-group";
    var gt1 = document.createElement("div");
    gt1.className = "zen-ui-menu-group-title";
    gt1.textContent = "گزینه‌های فعلی";
    groups.appendChild(gt1);
    current.forEach(function (label) {
      groups.appendChild(mkRow(label, cfg.hidden.indexOf(label) < 0, function (on) {
        cfg.hidden = cfg.hidden.filter(function (l) { return l !== label; });
        if (!on) cfg.hidden.push(label);
        commit();
      }, false, null));
    });
    ui.listWrap.appendChild(groups);

    /* افزودن از منوی برنامه */
    var catalog = buildCatalog().filter(function (l) {
      return current.indexOf(l) < 0 && DASH_ACTIONS.every(function (a) { return a.label !== l; }) ? true : (current.indexOf(l) < 0 && !DASH_ACTIONS.some(function (a) { return a.label === l; }));
    });
    var add = document.createElement("div");
    add.className = "zen-ui-menu-group";
    var gt2 = document.createElement("div");
    gt2.className = "zen-ui-menu-group-title";
    gt2.textContent = "افزودن از منوی برنامه";
    add.appendChild(gt2);
    catalog.forEach(function (label) {
      add.appendChild(mkRow(label, cfg.extra.indexOf(label) >= 0, function (on) {
        cfg.extra = cfg.extra.filter(function (l) { return l !== label; });
        if (on) cfg.extra.push(label);
        commit();
      }, true, cfg.extra));
    });
    ui.listWrap.appendChild(add);

    function commit() {
      jset(K_QA, cfg);
      enhanceDashboard();
    }

    document.body.appendChild(ui.ov);
  }

  /* ---------- هدر سبک: پنهان‌سازی عناصر اضافی (فقط مدرن) ---------- */
  function slimHeader() {
    if (!document.documentElement.classList.contains("zen-modern")) return;
    var h = document.querySelector("header");
    if (!h) return;
    var btns = h.querySelectorAll("button");
    Array.prototype.slice.call(btns).forEach(function (b) {
      var t = b.title || b.textContent.trim();
      if (QUICK_TITLES.indexOf(t) >= 0) b.classList.add("zen-hide-ui");
    });
    var first = h.querySelector("button");
    if (first && !first.textContent.trim() && !(first.title || first.getAttribute("aria-label"))) {
      first.classList.add("zen-hide-ui");
    }
    var tabRow = h.querySelector("[class*=overflow-x-auto]");
    if (tabRow) tabRow.classList.add("zen-hide-ui");
  }

  /* ---------- ناظر DOM ---------- */
  var mo = new MutationObserver(function () {
    ensureHeaderButton();
    slimHeader();
    ensureBottomNav();
    enhanceDashboard();
  });
  function start() {
    ensureHeaderButton();
    slimHeader();
    ensureBottomNav();
    enhanceDashboard();
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
