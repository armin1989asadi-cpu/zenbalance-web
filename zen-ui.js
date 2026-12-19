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

  /* ---------- موبایل: صفحه‌کلید مجازی فقط با لمس مستقیم کاربر ----------
     هیچ‌جا فوکوسِ خودکار نباید کیبورد را باز کند؛ کیبورد فقط زمانی باز
     می‌شود که خود کاربر روی فیلد تایپ لمس/کلیک کرده باشد. این گارد در
     index.html هم به‌صورت inline نصب می‌شود (اولین اسکریپت صفحه)؛ اینجا
     به‌عنوان نسخهٔ پشتیبان و idempotent تکرار می‌شود. */
  if (!window.__zenKbGuard) {
    window.__zenKbGuard = 1;
    window.__zenAllowFocus = null;
    (function () {
      /* فقط روی دستگاه‌های لمسی اجرا شود؛ در دسکتاپ ناوبری با Tab و کلیک
         موس دست‌نخورده می‌ماند. */
      var COARSE = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
      if (!COARSE) return;
      var lastTapAt = 0, lastTapEl = null;
      function editable(el) {
        if (!el || !el.tagName) return false;
        var t = el.tagName.toLowerCase();
        if (t === "input") {
          var ty = (el.getAttribute("type") || "text").toLowerCase();
          if (ty === "button" || ty === "submit" || ty === "reset" || ty === "checkbox" ||
              ty === "radio" || ty === "file" || ty === "range" || ty === "color" ||
              ty === "date" || ty === "time" || ty === "datetime-local" ||
              ty === "month" || ty === "week") return false;
          return !(el.readOnly || el.disabled);
        }
        if (t === "textarea") return !(el.readOnly || el.disabled);
        if (t === "select") return false;
        return !!(el.isContentEditable);
      }
      function mark(e) {
        var el = e.target;
        if (!el || !el.closest) return;
        var f = el.closest("input,textarea,[contenteditable=\"true\"]");
        if (f && editable(f)) { lastTapAt = Date.now(); lastTapEl = f; }
      }
      document.addEventListener("pointerdown", mark, true);
      document.addEventListener("touchend", mark, true);
      document.addEventListener("focusin", function (e) {
        var el = e.target;
        if (!editable(el)) return;
        /* فوکوسِ برنامه‌ایِ هدف‌مند (پس از خطای اعتبارسنجی و…) مجاز است */
        if (window.__zenAllowFocus &&
            (el === window.__zenAllowFocus ||
             (window.__zenAllowFocus.contains && window.__zenAllowFocus.contains(el)))) {
          window.__zenAllowFocus = null;
          lastTapAt = Date.now(); lastTapEl = el;
          return;
        }
        /* لمس مستقیم خود کاربر روی همین فیلد → کیبورد مجاز است
           (پنجرهٔ ۱۶۰۰ms — در WebViewهای کندِ دستگاه ضعیف، فاصلهٔ
            pointerdown تا focusin گاهی از ۹۰۰ms فراتر می‌رفت و فیلد
            قفل می‌شد) */
        if (Date.now() - lastTapAt < 1600 &&
            (el === lastTapEl || (lastTapEl && lastTapEl.contains && lastTapEl.contains(el)))) return;
        /* فوکوسِ برنامه‌ای/خودکار → بلافاصله لغو تا کیبورد باز نشود */
        try { el.blur(); } catch (x) {}
      }, true);
    })();
  }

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

  /* ناوبری به تنظیمات — از پنجرهٔ اسکن و شیت هوش مصنوعی استفاده می‌شود.
     تنها ورودی تنظیمات، پنجرهٔ یکپارچهٔ تب‌بندی‌شده است؛ اگر بارگیری نشده بود
     به صفحهٔ تنظیمات خود برنامه برمی‌گردیم (رفتار قدیمی به‌عنوان fallback). */
  window.zenGoSettings = function () {
    if (typeof window.zenOpenSettings === "function") { window.zenOpenSettings(); return true; }
    var labels = ["تنظیمات پایه", "تنظیمات"];
    for (var i = 0; i < labels.length; i++) {
      var ab = asideBtnByTitle(labels[i]);
      if (ab) { ab.click(); return true; }
    }
    var mb = btnByText("تنظیمات پایه") || btnByText("تنظیمات");
    if (mb) { mb.click(); return true; }
    showToast("بخش «تنظیمات» در برنامه یافت نشد");
    return false;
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
    /* گارد تکرار — هر mutation وقتی storage خالی است تایمر می‌سازد؛ بدون این
       گارد چندین شیت روی هم انباشته می‌شد */
    if (showFirstRunSheet._shown) return;
    showFirstRunSheet._shown = true;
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
  var MENU_GROUP_TITLES = ["تعاریف", "محصولات", "انبارداری", "فاکتورها", "امور مالی", "اسناد", "گزارشات و دفاتر", "امکانات", "تنظیمات"];

  /* ---------- سرویس دسترسی کاربر (مطابق مجوزهای تعریف‌شده توسط ادمین) ----------
     باندل اصلی نقش و سطوح دسترسی را در localStorage با کلید zen_access
     ذخیره می‌کند؛ اینجا همان منبع حقیقت خوانده می‌شود تا نوار پایین، دکمه
     شناور و پنل دسترسی سریع هم دقیقاً مثل منو فیلتر شوند. */
  function getAccessInfo() {
    try {
      var v = JSON.parse(localStorage.getItem("zen_access") || "null");
      if (v && typeof v === "object") return v;
    } catch (e) {}
    return { role: "admin", access: {} };
  }
  function accessLevel(key) {
    var a = getAccessInfo();
    if (a.role === "admin") return 3;
    if (key === "dashboard" || key === "change-password") return 3;
    /* هم‌راستا با نقشهٔ مجوز خود باندل: ثبت سریع فروش با مجوز inv-sell کنترل می‌شود */
    if (key === "quick-sell") key = "inv-sell";
    return Number((a.access || {})[key] || 0);
  }
  function moduleAllowed(key) { return accessLevel(key) >= 1; }
  window.zenAccessLevel = accessLevel;
  window.zenModuleAllowed = moduleAllowed;
  var NAV_MODULE = { dash: "dashboard", sales: "inv-sell", buy: "inv-buy", goods: "products", persons: "persons", quick: "quick-sell" };
  var ACTION_MODULE = {
    "ثبت سریع فروش": "quick-sell", "فاکتور فروش": "inv-sell", "فاکتور خرید": "inv-buy",
    "دریافت": "fin-receive", "پرداخت": "fin-pay", "ورود کالا": "doc-enter", "خروج کالا": "doc-exit",
    "مانده اشخاص": "rep-persons", "کالاها": "products", "اشخاص": "persons"
  };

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
    var saved = null;
    try { var v = localStorage.getItem(K_NAV); if (v) saved = JSON.parse(v); } catch (e) {}
    var base = (Array.isArray(saved) && saved.length) ? saved
      : ((window.zenCxNavDefault && window.zenCxNavDefault()) || NAV_DEFAULT.slice());
    var out = [];
    base.forEach(function (k) {
      if (DEST_KEYS.indexOf(k) >= 0 && out.indexOf(k) < 0 && (!NAV_MODULE[k] || moduleAllowed(NAV_MODULE[k]))) out.push(k);
    });
    if (!out.length) {
      DEST_KEYS.forEach(function (k) {
        if (out.indexOf(k) < 0 && (!NAV_MODULE[k] || moduleAllowed(NAV_MODULE[k]))) out.push(k);
      });
    }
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
    var mk = NAV_MODULE[key];
    if (mk && !moduleAllowed(mk)) { showToast("به این بخش دسترسی ندارید"); return false; }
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
    var amk = ACTION_MODULE[label];
    if (amk && !moduleAllowed(amk)) { showToast("به این بخش دسترسی ندارید"); return false; }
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

    DEST_KEYS.forEach(function (k) {
      if (NAV_MODULE[k] && !moduleAllowed(NAV_MODULE[k])) return;
      ui.listWrap.appendChild(row(k));
    });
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
    x.addEventListener("click", function () { closeSheet(); });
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
    function closeSheet() {
      document.removeEventListener("keydown", esc);
      if (ov.isConnected) ov.remove();
    }
    var esc = function (e) { if (e.key === "Escape") closeSheet(); };
    document.addEventListener("keydown", esc);
    ov.__zenClose = closeSheet; /* برای زنجیرهٔ Back اندروید (window.__zenBack) */
    ov.addEventListener("click", function () { closeSheet(); });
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
      for (var i = 0; i < s.length; i++) { if (s[i].__zenClose) s[i].__zenClose(); else s[i].remove(); }
      onClick();
    });
    return b;
  }

  function closeAllSheets() {
    var s = document.querySelectorAll(".zen-ui-menu-overlay");
    for (var i = 0; i < s.length; i++) { if (s[i].__zenClose) s[i].__zenClose(); else s[i].remove(); }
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

    /* گروه‌ها — هر گروه دکمه «عدم نمایش زیرگروه‌ها» روی خود نام گروه دارد؛
       وضعیت باز/بسته هر گروه در localStorage ذخیره می‌شود. */
    var colKey = "zen_menu_collapsed";
    function colMap() {
      try { var v = JSON.parse(localStorage.getItem(colKey) || "{}"); return (v && typeof v === "object") ? v : {}; } catch (e) { return {}; }
    }
    function colSave(title, collapsed) {
      var m = colMap();
      if (collapsed) m[title] = 1; else delete m[title];
      try { localStorage.setItem(colKey, JSON.stringify(m)); } catch (e) {}
    }
    function chevron() {
      var s = document.createElement("span");
      s.className = "zen-menu-chev";
      s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
      return s;
    }
    var groups = extractAsideMenu() || [];
    groups.forEach(function (g) {
      var sec = document.createElement("div");
      sec.className = "zen-ui-menu-group";
      sec.setAttribute("data-group", g.title);
      /* گروه «تنظیمات» — تنها یک ورودی: پنجرهٔ یکپارچهٔ تنظیمات (تب‌بندی‌شده).
         همهٔ گزینه‌های پراکندهٔ صفحهٔ تنظیمات برنامه (کاربران، شخصی‌سازی،
         تنظیمات پایه، پشتیبان‌گیری، تغییر رمز، تاریخچه عملیات) تب‌های همان
         پنجره هستند و دیگر به‌صورت آیتم جدا در منو نمایش داده نمی‌شوند. */
      if (g.title === "تنظیمات") {
        sec.setAttribute("data-search", "تنظیمات پنجرهٔ یکپارچه عمومی فروش انبار فرمان صوتی هوش مصنوعی اسکن کاربران شخصی‌سازی پشتیبان‌گیری بازیابی تغییر رمز عبور تاریخچه عملیات");
        var gtS = document.createElement("button");
        gtS.type = "button";
        gtS.className = "zen-ui-menu-group-title zen-menu-group-toggle";
        gtS.setAttribute("aria-expanded", "true");
        gtS.title = "نمایش / عدم نمایش زیرگروه‌ها";
        gtS.appendChild(chevron());
        var lblS = document.createElement("span");
        lblS.className = "zen-menu-group-label";
        lblS.textContent = "تنظیمات";
        gtS.appendChild(lblS);
        var cntS = document.createElement("span");
        cntS.className = "zen-menu-count";
        cntS.textContent = "(1)";
        gtS.appendChild(cntS);
        function applyColS(c) {
          sec.classList.toggle("zen-collapsed", !!c);
          gtS.setAttribute("aria-expanded", c ? "false" : "true");
        }
        gtS.addEventListener("click", function () {
          var now = !sec.classList.contains("zen-collapsed");
          applyColS(now);
          colSave("تنظیمات", now);
        });
        sec.appendChild(gtS);
        var wrapS = document.createElement("div");
        wrapS.className = "zen-menu-items";
        wrapS.appendChild(menuItemRow("تنظیمات", "پنجرهٔ یکپارچهٔ تنظیمات همهٔ بخش‌ها", function () {
          if (typeof window.zenOpenSettings === "function") window.zenOpenSettings();
          else showToast("پنجرهٔ تنظیمات بارگیری نشده است");
        }));
        sec.appendChild(wrapS);
        if (colMap()["تنظیمات"]) applyColS(true); /* applyCol روی gt تعریف‌نشده کرش می‌کرد — منو هرگز باز نمی‌شد */
        listWrap.appendChild(sec);
        return;
      }
      sec.setAttribute("data-search", (g.title + " " + g.items.map(function (it) { return it.t; }).join(" ")));
      var gt = document.createElement("button");
      gt.type = "button";
      gt.className = "zen-ui-menu-group-title zen-menu-group-toggle";
      gt.setAttribute("aria-expanded", "true");
      gt.title = "نمایش / عدم نمایش زیرگروه‌ها";
      gt.appendChild(chevron());
      var lbl = document.createElement("span");
      lbl.className = "zen-menu-group-label";
      lbl.textContent = g.title;
      gt.appendChild(lbl);
      var cnt = document.createElement("span");
      cnt.className = "zen-menu-count";
      cnt.textContent = "(" + g.items.length + ")";
      gt.appendChild(cnt);
      function applyCol(c) {
        sec.classList.toggle("zen-collapsed", !!c);
        gt.setAttribute("aria-expanded", c ? "false" : "true");
      }
      gt.addEventListener("click", function () {
        var now = !sec.classList.contains("zen-collapsed");
        applyCol(now);
        colSave(g.title, now);
      });
      sec.appendChild(gt);
      var wrap = document.createElement("div");
      wrap.className = "zen-menu-items";
      g.items.forEach(function (it) {
        wrap.appendChild(menuItemRow(it.t, null, function () {
          try { it.el.click(); } catch (e) {}
        }));
      });
      sec.appendChild(wrap);
      if (colMap()[g.title]) applyCol(true);
      listWrap.appendChild(sec);
    });

    /* ZenLink v20 — گروه «مرتبط با همین بخش»: پیوندهای بین‌بخشیِ واقعیِ
       بخش فعلی (فروش → دریافت/پیش‌فاکتور/فروش به تفکیک کالا؛ خرید → اسکن/ورود
       کالا؛ کالاها → کاردکس/کم‌موجود و…) — جایگزین گزینه‌های تکراریِ همان صفحه */
    try {
      if (window.zenMenuContextGroup) {
        var cg = window.zenMenuContextGroup(menuItemRow, norm);
        if (cg) listWrap.appendChild(cg);
      }
    } catch (eCg) {}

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
    } else {
      foot.appendChild(menuItemRow("مخفی کردن دکمه شناور", "از همین منو می‌توانید دوباره نمایشش دهید", function () {
        fabCfg.visible = false;
        jset(K_FAB, fabCfg);
        if (typeof closeZenDock === "function") closeZenDock();
        if (fab && fab.isConnected) fab.remove();
        showToast("دکمه شناور مخفی شد");
      }));
    }
    foot.appendChild(menuItemRow("اسکن فاکتور خرید", "تبدیل تصویر فاکتور به ورود انبار", function () {
      ui.ov.remove();
      if (typeof window.zenOpenScanner === "function") window.zenOpenScanner();
      else showToast("موتور اسکن بارگیری نشده — صفحه را بروزرسانی کنید");
    }));
    foot.appendChild(menuItemRow("فرمان صوتی سریع", "فاکتور، انبار، قیمت و گزارش فقط با گفتار", function () {
      ui.ov.remove();
      if (typeof window.zenOpenVoice === "function") window.zenOpenVoice();
      else if (window.ZenVoice && typeof window.ZenVoice.openVoice === "function") window.ZenVoice.openVoice();
      else showToast("ماژول فرمان صوتی بارگیری نشده — صفحه را بروزرسانی کنید");
    }));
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
        var cm = colMap();
        Array.prototype.slice.call(listWrap.querySelectorAll(".zen-ui-menu-group")).forEach(function (sec) {
          var hay = norm(sec.getAttribute("data-search") || "");
          var isFoot = sec.className.indexOf("zen-ui-menu-foot") >= 0;
          sec.style.display = (!q || isFoot || hay.indexOf(q) >= 0) ? "" : "none";
          /* در حالت جستجو همه نتایج باید دیده شوند؛ با خالی‌کردن جستجو
             وضعیت باز/بسته ذخیره‌شدهٔ هر گروه برمی‌گردد */
          var grp = sec.getAttribute("data-group");
          if (grp) sec.classList.toggle("zen-collapsed", q ? false : !!cm[grp]);
        });
      });
    }

    document.body.appendChild(ui.ov);
    /* توجه: فیلد جستجو به‌صورت خودکار فوکوس نمی‌شود — روی موبایل صفحه‌کلید
       مجازی فقط وقتی باز شود که خود کاربر روی فیلد لمس کند. */
  }
  /* برای آزمون‌های شیم و بازکردن منو از بیرون */
  window.zenOpenMenuSheet = openMenuSheet;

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
      function can(label) { var m = ACTION_MODULE[label]; return !m || moduleAllowed(m); }
      /* اسکن فاکتور — اکشن هوشمند همیشه اول */
      if (window.zenOpenScanner) push("اسکن فاکتور خرید", "شناسایی هوشمند تصویر فاکتور و ثبت در انبار", function () { window.zenOpenScanner(); });
      if (can("فاکتور فروش")) push("صدور فاکتور فروش", "مرحله بعد: فروش جدید", function () { runAction("فاکتور فروش"); }, "next");
      if (can("ثبت سریع فروش")) push("ثبت سریع فروش", "سریع‌ترین راه ثبت فروش", function () { runAction("ثبت سریع فروش"); });
      if (can("فاکتور خرید")) push("ثبت فاکتور خرید", "خرید جدید", function () { runAction("فاکتور خرید"); });
      if (can("دریافت")) push("دریافت از مشتری", "امور مالی", function () { runAction("دریافت"); });
      if (can("پرداخت")) push("پرداخت به فروشنده", "امور مالی", function () { runAction("پرداخت"); });
      if (can("ورود کالا")) push("ورود کالا به انبار", "انبارداری", function () { runAction("ورود کالا"); });
      if (can("کالاها")) push("کالاها", "مدیریت کالاها", function () { runAction("کالاها"); });
      if (can("اشخاص")) push("اشخاص", "مدیریت مشتریان و فروشندگان", function () { runAction("اشخاص"); });
      push("تنظیمات", "پنجرهٔ یکپارچهٔ تنظیمات همه بخش‌ها", function () {
        if (typeof window.zenOpenSettings === "function") window.zenOpenSettings();
        else showToast("پنجرهٔ تنظیمات بارگیری نشده است");
      });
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
      if (window.zenOpenScanner) push("اسکن فاکتور خرید", "شناسایی هوشمند تصویر فاکتور و ثبت در انبار", function () { window.zenOpenScanner(); });
      mainBtn("جدید", "مرحله بعد: ثبت کالای جدید", "next");
      mainBtn("ورود از اکسل", "ورود گروهی کالاها");
      mainBtn("خروجی اکسل", "دریافت فایل اکسل");
      mainBtn("قالب اکسل", "دانلود قالب ۱۸ ستونه");
      mainBtn("ستون‌ها", "تنظیم ستون‌های جدول");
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
    if (window.zenOpenScanner) push("اسکن فاکتور خرید", "شناسایی هوشمند تصویر فاکتور و ثبت در انبار", function () { window.zenOpenScanner(); });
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
        if (zenDockOpen()) closeZenDock(); /* درگ با داک باز — داک بسته شود تا جای‌گذاری کهنه نماند */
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
        toggleZenDock();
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

  /* ============================================================
     داک شناور مینیمال — نسخهٔ بازسازی‌شده طبق مشخصات کاربر:
     • کلیک روی دکمهٔ شناور دیگر «پنجره» باز نمی‌کند
     • یک کادر متنی + دکمهٔ ارسال + آیکون میکروفن به‌صورت عرضی کنار دکمهٔ شناور
     • بالای دکمهٔ شناور یک پنل عمودی مینیمال با ارتفاع ثابت (مستقل از تعداد گزینه‌ها)
       برای دسترسی هوشمند به بخش‌ها + گزینه‌های شخصی
     • فقط یک آیکون چرخ‌دنده کوچک: افزودن/حذف گزینه‌های شخصی در همان باکس عمودی
       (بدون تب، بدون برگهٔ جدا، بدون متن و توضیح اضافه)
     ============================================================ */
  var dock = null;
  var DOCK_ICONS = {
    mic: function () {
      return svgIcon(
        ["M5 10v1a7 7 0 0 0 14 0v-1", "M12 18v4", "M8 22h8"],
        [{ tag: "rect", x: 9, y: 2, width: 6, height: 12, rx: 3 }]
      );
    },
    send: function () { return svgIcon(["M22 2 11 13", "M22 2 15 22 11 13 2 9 22 2"]); }
  };

  function dockV() { return window.ZenVoice; }
  function zenDockOpen() { return !!(dock && dock.el && dock.el.isConnected); }

  function closeZenDock() {
    if (!dock) return;
    var d = dock;
    dock = null;
    d.unsub.forEach(function (u) { try { u(); } catch (e) {} });
    if (d.timer) { try { clearTimeout(d.timer); } catch (e) {} }
    try {
      if (d.phase === "listening") {
        var V = dockV(), s = V ? V.getSettings() : null;
        if (s && s.method === "DEVICE_SPEECH_RECOGNIZER") { if (V.stopDeviceSpeech) V.stopDeviceSpeech(); }
        else if (V && V.stopMicRecording) V.stopMicRecording(true);
      }
    } catch (e) {}
    document.removeEventListener("keydown", d.esc);
    if (d.el && d.el.isConnected) d.el.remove();
  }

  function dockClear() {
    while (dock.list.firstChild) dock.list.removeChild(dock.list.firstChild);
    dock.status = null;
    dock.statusText = null;
  }

  function dockDot(kind) {
    var s = document.createElement("span");
    s.className = "zen-dock-dot" + (kind ? " " + kind : "");
    return s;
  }

  /* checked === undefined → ردیف عادی منو؛ true/false → ردیف چک‌دار حالت ویرایش */
  function dockItem(label, onClick, kind, checked) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-dock-item" + (kind === "next" ? " zen-row-next" : (kind === "prev" ? " zen-row-prev" : ""));
    if (checked) b.classList.add("on");
    b.appendChild(dockDot(kind));
    var t = document.createElement("span");
    t.className = "zen-dock-t";
    t.textContent = label;
    t.title = label;
    b.appendChild(t);
    if (checked === true || checked === false) {
      var chk = document.createElement("span");
      chk.className = "zen-dock-chk";
      chk.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
      b.appendChild(chk);
    }
    b.addEventListener("click", onClick);
    return b;
  }

  /* ---------- حالت منو: هوشمند + شخصی، بدون هیچ سرنویس ---------- */
  function dockRunSmart(it) {
    closeZenDock();
    try { it.run(); } catch (e) {}
  }
  function dockRunCustom(label) {
    closeZenDock();
    try { if (window.zenQuickAction && window.zenQuickAction(label)) return; } catch (eQa) {}
    runAction(label);
  }
  function renderDockMenu() {
    if (!dock) return;
    dock.mode = "menu";
    dock.gear.classList.remove("on");
    dockClear();
    var sm = null;
    try { sm = window.zenSmartItemsExt ? window.zenSmartItemsExt(detectSection()) : null; } catch (eExt) { sm = null; }
    if (!sm || !sm.items || !sm.items.length) sm = smartItems();
    sm.items.forEach(function (it) {
      dock.list.appendChild(dockItem(it.label, function () { dockRunSmart(it); }, it.kind));
    });
    var cfg = getFabCfg();
    cfg.items.forEach(function (label) {
      dock.list.appendChild(dockItem(label, function () { dockRunCustom(label); }, "act"));
    });
  }

  /* ---------- حالت ویرایش با همان چرخ‌دنده: افزودن/حذف در همان باکس ---------- */
  function renderDockEdit() {
    if (!dock) return;
    dock.mode = "edit";
    dock.gear.classList.add("on");
    dockClear();
    var cfg = getFabCfg();
    var catalog = buildCatalog();
    try {
      if (window.zenCatalogExtras) window.zenCatalogExtras().forEach(function (t) {
        if (catalog.indexOf(t) < 0) catalog.push(t);
      });
    } catch (eEx) {}
    catalog.forEach(function (label) {
      var m2 = ACTION_MODULE[label];
      if (m2 && !moduleAllowed(m2)) return;
      dock.list.appendChild(dockItem(label, function () {
        var c = getFabCfg();
        var i = c.items.indexOf(label);
        if (i >= 0) c.items.splice(i, 1);
        else c.items.push(label);
        jset(K_FAB, c);
        renderDockEdit();
      }, "act", cfg.items.indexOf(label) >= 0));
    });
  }

  /* ---------- حالت نتیجه: اجرای فرمان متنی/صوتی در همان باکس ---------- */
  function renderDockBusy() {
    if (!dock) return;
    dock.mode = "busy";
    dock.gear.classList.remove("on");
    dockClear();
    var st = document.createElement("div");
    st.className = "zen-dock-status";
    var sp = document.createElement("span");
    sp.className = "zen-dock-spin";
    st.appendChild(sp);
    var tx = document.createElement("span");
    st.appendChild(tx);
    dock.status = st;
    dock.statusText = tx;
    dock.list.appendChild(st);
  }
  function dockStatus(msg) {
    if (!dock || !dock.status || !dock.status.isConnected) return;
    dock.statusText.textContent = msg || "";
    dock.status.style.display = msg ? "flex" : "none";
    if (msg) dock.list.scrollTop = dock.list.scrollHeight;
  }
  function dockBubble(text, cls) {
    if (!dock) return null;
    dockStatus("");
    var b = document.createElement("div");
    b.className = "zen-dock-bubble" + (cls ? " " + cls : "");
    b.textContent = text;
    dock.list.appendChild(b);
    dock.list.scrollTop = dock.list.scrollHeight;
    return b;
  }

  function dockSetBusy(on) {
    if (!dock) return;
    if (dock.send) dock.send.disabled = !!on;
    if (dock.mic) dock.mic.disabled = !!on;
  }

  function dockHandleRes(res) {
    if (!dock) return;
    dock.phase = "idle";
    dockSetBusy(false);
    dockStatus("");
    if (!res) { dockBubble("پاسخی دریافت نشد", "err"); return; }
    if (!res.ok) { dockBubble(res.message || "دستور اجرا نشد", "err"); return; }
    var t = String(res.text || "").trim();
    if (t) dockBubble(t);
    else dockBubble("انجام شد", "ok");
  }
  function dockHandleErr(e) {
    if (!dock) return;
    dock.phase = "idle";
    dockSetBusy(false);
    dockStatus("");
    dockBubble((e && e.message) ? e.message : String(e), "err");
  }

  function dockRunText(text) {
    if (!dock) return;
    var V = dockV();
    if (!(V && typeof V.runCommand === "function")) {
      showToast("ماژول فرمان بارگیری نشده — صفحه را بروزرسانی کنید");
      return;
    }
    dock.phase = "processing";
    if (dock.mic) dock.mic.classList.remove("rec");
    dockSetBusy(true);
    renderDockBusy();
    dockStatus("در حال اجرا…");
    V.runCommand({ text: text }).then(dockHandleRes, dockHandleErr);
  }

  function dockRunAudio(rec) {
    if (!dock) return;
    var V = dockV();
    if (!(V && V.PURE && typeof V.PURE.pcm16ToWavBase64 === "function")) {
      dockBubble("پل صدا در دسترس نیست", "err");
      return;
    }
    dock.phase = "processing";
    if (dock.mic) dock.mic.classList.remove("rec");
    dockSetBusy(true);
    renderDockBusy();
    dockStatus("در حال اجرا…");
    var wav = V.PURE.pcm16ToWavBase64(rec.pcmBase64, 16000, 1);
    V.runCommand({ audioBase64: wav }).then(dockHandleRes, dockHandleErr);
  }

  function dockMicClick() {
    if (!dock || dock.phase === "processing") return;
    var V = dockV();
    if (!(V && V.getSettings)) {
      showToast("ماژول فرمان بارگیری نشده — صفحه را بروزرسانی کنید");
      return;
    }
    if (dock.phase === "listening") {
      var s0 = V.getSettings();
      if (s0.method === "DEVICE_SPEECH_RECOGNIZER") V.stopDeviceSpeech();
      else V.stopMicRecording(false);
      return;
    }
    dock.phase = "listening";
    dockSetBusy(false);
    if (dock.mic) dock.mic.classList.add("rec");
    renderDockBusy();
    dockStatus("در حال شنیدن…");
    var s = V.getSettings();
    if (s.method === "DEVICE_SPEECH_RECOGNIZER") {
      V.startDeviceSpeech().then(function (r) {
        if (!dock) return;
        if (!r || !r.ok) {
          dock.phase = "idle";
          if (dock.mic) dock.mic.classList.remove("rec");
          dockBubble((r && r.message) || "شروع تشخیص گفتار ناموفق بود", "err");
        }
      });
    } else {
      V.recordCommandAudio().then(function (rec) {
        if (!dock) return;
        if (rec && rec.ok) { dockRunAudio(rec); return; }
        if (dock.phase === "listening") {
          dock.phase = "idle";
          if (dock.mic) dock.mic.classList.remove("rec");
          dockBubble((rec && rec.message) || "ضبط ناموفق", "err");
        }
      });
      var sec = Number(s.maxSeconds) || (V.MAX_RECORD_SECONDS || 35);
      /* تایمر باقی‌ماندهٔ جلسهٔ قبل ضبط جدید را زودهنگام قطع می‌داد */
      if (dock.timer) { clearTimeout(dock.timer); dock.timer = null; }
      dock.timer = setTimeout(function () {
        dock.timer = null;
        if (dock && dock.phase === "listening") V.stopMicRecording(false);
      }, sec * 1000);
    }
  }

  /* ---------- پیش‌نویس و ثبت نهایی — همان زنجیرهٔ V.Pending ---------- */
  function dockPending(draft) {
    if (!dock || !draft) return;
    dockStatus("");
    /* ویرایش پیش‌نویس → رویداد pending دوباره می‌آید — کارت قبلی همان id حذف می‌شود */
    if (draft.id) {
      if (!dock.cards) dock.cards = {};
      if (dock.cards[draft.id] && dock.cards[draft.id].parentNode) dock.cards[draft.id].parentNode.removeChild(dock.cards[draft.id]);
    }
    var c = document.createElement("div");
    c.className = "zen-dock-card";
    var t = document.createElement("div");
    t.className = "zen-dock-card-t";
    t.textContent = draft.title || "پیش‌نویس";
    c.appendChild(t);
    (draft.lines || []).forEach(function (l) {
      var kv = document.createElement("div");
      kv.className = "zen-dock-kv";
      var k = document.createElement("span");
      k.className = "k";
      k.textContent = l.label || "";
      var v = document.createElement("span");
      v.className = "v";
      v.textContent = (l.value === null || l.value === undefined) ? "" : String(l.value);
      kv.appendChild(k);
      kv.appendChild(v);
      c.appendChild(kv);
    });
    var btns = document.createElement("div");
    btns.className = "zen-dock-btns";
    var ok = document.createElement("button");
    ok.type = "button";
    ok.className = "p";
    ok.textContent = "ثبت";
    var no = document.createElement("button");
    no.type = "button";
    no.className = "g";
    no.textContent = "لغو";
    var ed = document.createElement("button");
    ed.type = "button";
    ed.className = "g";
    ed.textContent = "ویرایش";
    ed.addEventListener("click", function () {
      if (typeof window.zenOpenDraftEditor === "function") window.zenOpenDraftEditor(draft.id);
      else showToast("ویرایشگر پیش‌نویس بارگیری نشده است");
    });
    ok.addEventListener("click", function () {
      ok.disabled = true;
      no.disabled = true;
      ed.disabled = true;
      var V = dockV();
      if (!(V && V.Pending && V.Pending.confirm)) return;
      V.Pending.confirm(draft.id).then(function (res) {
        if (dock && (!res || !res.ok)) {
          ok.disabled = false;
          no.disabled = false;
          ed.disabled = false;
          dockBubble((res && res.message) || "ثبت ناموفق", "err");
        }
      }).catch(function (e) {
        /* بدون catch، دکمه‌ها برای همیشه غیرفعال می‌ماندند */
        if (dock) {
          ok.disabled = false;
          no.disabled = false;
          ed.disabled = false;
          dockBubble("ثبت ناموفق: " + ((e && e.message) || e), "err");
        }
      });
    });
    no.addEventListener("click", function () {
      ok.disabled = true;
      no.disabled = true;
      ed.disabled = true;
      var V = dockV();
      if (V && V.Pending && V.Pending.cancel) V.Pending.cancel(draft.id);
      c.style.opacity = ".5";
    });
    btns.appendChild(ok);
    btns.appendChild(no);
    btns.appendChild(ed);
    c.appendChild(btns);
    dock.list.appendChild(c);
    if (draft.id) dock.cards[draft.id] = c;
    dock.list.scrollTop = dock.list.scrollHeight;
  }

  function dockPrice(n) {
    try { return (Number(n) || 0).toLocaleString("fa-IR"); } catch (e) { return String(n); }
  }
  function dockCommitted(res) {
    if (!dock || !res) return;
    dockStatus("");
    var rows = [];
    if (res.action === "invoice") {
      rows.push(["فاکتور", res.kindLabel || ""]);
      rows.push(["شماره", res.invoiceNumber ? String(res.invoiceNumber) : "—"]);
      rows.push(["طرف‌حساب", res.person || ""]);
      rows.push(["جمع کل", dockPrice(res.total) + " تومان"]);
      rows.push(["تاریخ", res.date || ""]);
    } else if (res.action === "store") {
      rows.push(["سند", res.kindLabel || ""]);
      rows.push(["کالا", res.product || ""]);
      rows.push(["مقدار", (res.count == null ? "—" : String(res.count))]);
      rows.push(["تاریخ", res.date || ""]);
    } else if (res.action === "price") {
      rows.push(["کالا", res.product || ""]);
      rows.push(["قیمت " + (res.priceType || ""), dockPrice(res.oldPrice) + " ← " + dockPrice(res.newPrice)]);
    } else {
      rows.push(["وضعیت", res.summary || "ثبت شد"]);
    }
    var c = document.createElement("div");
    c.className = "zen-dock-card ok";
    var t = document.createElement("div");
    t.className = "zen-dock-card-t";
    t.textContent = "ثبت شد";
    c.appendChild(t);
    rows.forEach(function (r) {
      var kv = document.createElement("div");
      kv.className = "zen-dock-kv";
      var k = document.createElement("span");
      k.className = "k";
      k.textContent = r[0];
      var v = document.createElement("span");
      v.className = "v";
      v.textContent = r[1];
      kv.appendChild(k);
      kv.appendChild(v);
      c.appendChild(kv);
    });
    var openLabel = null;
    if (res.action === "invoice") openLabel = (res.kind === "BUY" || res.kind === "BUY_BACK") ? "فاکتورهای خرید" : "فاکتورهای فروش";
    if (res.action === "store") openLabel = (res.kind === "ENTER" || res.kind === "ENTER_BACK") ? "ورود کالا" : "خروج کالا";
    if (res.action === "price") openLabel = "کالاها";
    if (openLabel && typeof window.zenRun === "function") {
      var btns = document.createElement("div");
      btns.className = "zen-dock-btns";
      var ob = document.createElement("button");
      ob.type = "button";
      ob.className = "g";
      ob.textContent = openLabel;
      ob.addEventListener("click", function () {
        closeZenDock();
        try { window.zenRun(openLabel); } catch (e) {}
      });
      btns.appendChild(ob);
      c.appendChild(btns);
    }
    dock.list.appendChild(c);
    dock.list.scrollTop = dock.list.scrollHeight;
  }

  /* ---------- جای‌گذاری دقیق کنار دکمهٔ شناور ---------- */
  function positionZenDock() {
    if (!dock || !dock.el || !dock.el.isConnected) return;
    var fr = (fab && fab.isConnected)
      ? fab.getBoundingClientRect()
      : { left: fabPos.x - FAB_SIZE / 2, top: fabPos.y - FAB_SIZE / 2, right: fabPos.x + FAB_SIZE / 2, bottom: fabPos.y + FAB_SIZE / 2, width: FAB_SIZE, height: FAB_SIZE };
    var mg = 8, gp = 10;
    var vw = window.innerWidth, vh = window.innerHeight;
    var panel = dock.panel, bar = dock.bar;
    var pw = panel.offsetWidth, ph = panel.offsetHeight;
    var bw = bar.offsetWidth, bh = bar.offsetHeight;
    /* پنل عمودی — همیشه بالای دکمهٔ شناور */
    var pTop = fr.top - gp - ph;
    if (pTop < mg) pTop = Math.min(fr.bottom + gp, Math.max(mg, vh - ph - mg));
    if (pTop < mg) pTop = mg;
    var pLeft = fr.left + fr.width / 2 - pw / 2;
    pLeft = Math.min(Math.max(pLeft, mg), Math.max(mg, vw - pw - mg));
    panel.style.left = Math.round(pLeft) + "px";
    panel.style.top = Math.round(pTop) + "px";
    /* نوار فرمان — عرضی، در امتدادِ دکمهٔ شناور، سمت فضای خالی‌تر */
    var bTop = fr.top + fr.height / 2 - bh / 2;
    bTop = Math.min(Math.max(bTop, mg), Math.max(mg, vh - bh - mg));
    var bLeft;
    var fabCx = fr.left + fr.width / 2;
    if (fabCx >= vw / 2) {
      bLeft = fr.left - gp - bw;
      if (bLeft < mg) bLeft = fr.right + gp;
    } else {
      bLeft = fr.right + gp;
      if (bLeft + bw > vw - mg) bLeft = fr.left - gp - bw;
    }
    bLeft = Math.min(Math.max(bLeft, mg), Math.max(mg, vw - bw - mg));
    bar.style.left = Math.round(bLeft) + "px";
    bar.style.top = Math.round(bTop) + "px";
  }

  function openZenDock() {
    if (!document.body) return;
    var V = dockV();

    var bk = document.createElement("div");
    bk.className = "zen-dock-bk";
    bk.__zenClose = closeZenDock; /* زنجیرهٔ Back اندروید */

    var panel = document.createElement("div");
    panel.className = "zen-dock-panel";
    panel.addEventListener("click", function (e) { e.stopPropagation(); });
    var list = document.createElement("div");
    list.className = "zen-dock-list";
    panel.appendChild(list);
    var colbar = document.createElement("div");
    colbar.className = "zen-dock-colbar";
    var gear = document.createElement("button");
    gear.type = "button";
    gear.className = "zen-dock-gear";
    gear.setAttribute("aria-label", "شخصی‌سازی گزینه‌ها");
    gear.appendChild(ICONS.gear[0]());
    gear.addEventListener("click", function () {
      if (!dock) return;
      if (dock.mode === "edit") renderDockMenu();
      else renderDockEdit();
    });
    colbar.appendChild(gear);
    panel.appendChild(colbar);

    var bar = document.createElement("div");
    bar.className = "zen-dock-bar";
    bar.addEventListener("click", function (e) { e.stopPropagation(); });
    var input = document.createElement("input");
    input.type = "text";
    input.className = "zen-dock-input";
    input.placeholder = "دستور…";
    input.setAttribute("aria-label", "دستور متنی");
    input.setAttribute("enterkeyhint", "send");
    var send = document.createElement("button");
    send.type = "button";
    send.className = "zen-dock-btn send";
    send.setAttribute("aria-label", "ارسال");
    send.appendChild(DOCK_ICONS.send());
    var mic = document.createElement("button");
    mic.type = "button";
    mic.className = "zen-dock-btn";
    mic.setAttribute("aria-label", "دستور صوتی");
    mic.appendChild(DOCK_ICONS.mic());
    bar.appendChild(input);
    bar.appendChild(send);
    bar.appendChild(mic);

    bk.appendChild(panel);
    bk.appendChild(bar);
    bk.addEventListener("click", function () { closeZenDock(); });
    document.body.appendChild(bk);

    dock = {
      el: bk, panel: panel, list: list, bar: bar,
      input: input, send: send, mic: mic, gear: gear,
      mode: "menu", phase: "idle", timer: null,
      unsub: [], status: null, statusText: null, esc: null
    };

    send.addEventListener("click", function () {
      if (!dock || send.disabled) return;
      var t = String(input.value || "").trim();
      if (!t) return;
      input.value = "";
      dockRunText(t);
    });
    input.addEventListener("keydown", function (e) {
      if (e && e.key === "Enter") {
        e.preventDefault();
        if (send && !send.disabled) send.click();
      }
    });
    mic.addEventListener("click", dockMicClick);

    var esc = function (e) { if (e && e.key === "Escape" && dock) closeZenDock(); };
    dock.esc = esc;
    document.addEventListener("keydown", esc);

    var onResize = function () { if (dock) positionZenDock(); };
    window.addEventListener("resize", onResize);
    dock.unsub.push(function () { window.removeEventListener("resize", onResize); });

    /* شنونده‌های پل صوت + رخدادهای مدل — تا لحظهٔ بستن داک */
    if (V && typeof V.addBridgeHandler === "function") {
      dock.unsub.push(V.addBridgeHandler(function (ev) {
        if (!dock || !ev) return;
        if (ev.type === "speechPartial") {
          input.value = ev.text || "";
        } else if (ev.type === "speechFinal") {
          input.value = "";
          var t = String(ev.text || "").trim();
          if (t) dockRunText(t);
        } else if (ev.type === "speechError") {
          dock.phase = "idle";
          mic.classList.remove("rec");
          dockBubble(ev.message || "خطا در تشخیص گفتار", "err");
        } else if (ev.type === "micError") {
          if (dock.phase === "listening") {
            dock.phase = "idle";
            mic.classList.remove("rec");
            dockBubble(ev.message || "خطا در ضبط صدا", "err");
          }
        }
      }));
    }
    if (V && typeof V.subscribe === "function") {
      dock.unsub.push(V.subscribe(function (ev) {
        if (!dock || !ev) return;
        if (ev.type === "pending") dockPending(ev.draft);
        else if (ev.type === "committed") { if (ev.result && ev.result.ok) dockCommitted(ev.result); }
        else if (ev.type === "toolCall") dockStatus("اجرای " + (ev.name || "") + "…");
        else if (ev.type === "toolResult") {
          if (ev.result && ev.result.preview) dockStatus("پیش‌نویس آماده — منتظر تایید");
          else if (ev.result && ev.result.ok) dockStatus("انجام شد");
        }
      }));
    }

    renderDockMenu();
    positionZenDock();
  }

  function toggleZenDock() {
    if (zenDockOpen()) { closeZenDock(); return; }
    closeAllSheets();
    closePops();
    openZenDock();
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
      var lbl = norm(b.textContent);
      var hidden = cfg.hidden.indexOf(lbl) >= 0;
      var amk2 = ACTION_MODULE[lbl];
      if (amk2 && !moduleAllowed(amk2)) hidden = true;
      b.style.display = hidden ? "none" : "";
    });
    /* گزینه‌های اضافه فقط وقتی با پیکربندی فرق دارند بازسازی می‌شوند —
       حذف/افزودن همیشه‌شمول، حلقهٔ بی‌پایان MutationObserver می‌ساخت */
    var extras = Array.prototype.slice.call(panel.querySelectorAll("[data-zen-qa-extra]"));
    var extrasSame = extras.length === cfg.extra.length && extras.every(function (b, idx) {
      return norm(b.getAttribute("data-zen-qa-extra") || "") === norm(cfg.extra[idx]);
    });
    if (!extrasSame) {
      extras.forEach(function (b) { b.remove(); });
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
    /* نوار تب‌های باز دیگر مخفی نمی‌شود — نمایش/مخفی‌سازی آن از
       پنل شخصی‌سازی ادمین (zenTabsRefresh) کنترل می‌شود */
  }

  /* ============================================================
     نوار تب‌های باز — هر بخش هنگام ورود یک تب می‌شود (جایگزین قبلی نمی‌شود)
     + دکمه بستن هر تب؛ حداکثر تعداد از پنل شخصی‌سازی ادمین (پیش‌فرض ۵)،
     در صورت باز شدن تب بیشتر، قدیمی‌ترین تب به‌طور خودکار بسته می‌شود.
     ============================================================ */
  function cxTabsCfg() {
    try {
      if (window.zenCxTabs) {
        var c = window.zenCxTabs();
        if (c && typeof c === "object") return { visible: c.visible !== false, max: Number(c.max) || 5 };
      }
    } catch (e) {}
    return { visible: true, max: 5 };
  }
  function tabStoreState() {
    try { if (window.__zenTabStore) return window.__zenTabStore.getState(); } catch (e) {}
    return null;
  }
  function enhanceTabStrip() {
    var h = document.querySelector("header");
    if (!h) return;
    var strip = h.querySelector("[class*=overflow-x-auto]");
    if (!strip) return;
    var cfg = cxTabsCfg();
    window.__zenTabMax = cfg.max;
    strip.style.display = cfg.visible ? "" : "none";
    if (!cfg.visible) return;
    var st = tabStoreState();
    if (!st || !Array.isArray(st.tabs)) return;
    var kids = Array.prototype.slice.call(strip.children);
    kids.forEach(function (tabEl, idx) {
      if (!(tabEl instanceof HTMLElement)) return;
      /* هم‌ترازی ایندکسی فقط وقتی معتبر است که عنوان تب با متن DOM بخواند؛
         وگرنه کلید از روی عنوان پیدا می‌شود — بستن تب اشتباه ممنوع */
      var meta = st.tabs[idx] || null;
      if (meta) {
        var t = (tabEl.textContent || "").trim();
        var mt = String(meta.title || "").trim();
        if (mt && t && t.indexOf(mt) < 0) {
          var foundKey = null;
          for (var ti = 0; ti < st.tabs.length; ti++) {
            var tt = String((st.tabs[ti] || {}).title || "").trim();
            if (tt && t.indexOf(tt) >= 0) { foundKey = st.tabs[ti].key; break; }
          }
          meta = foundKey ? { key: foundKey } : null;
        }
      }
      var key = meta && meta.key;
      if (!key) return;
      if (tabEl.getAttribute("data-zen-tabkey") === key && tabEl.querySelector(".zen-tab-x")) return;
      var old = tabEl.querySelector(".zen-tab-x");
      if (old) old.remove();
      tabEl.setAttribute("data-zen-tabkey", key);
      var x = document.createElement("button");
      x.type = "button";
      x.className = "zen-tab-x";
      x.title = "بستن این تب";
      x.setAttribute("aria-label", "بستن این تب");
      var sv = ICONS.close[0]();
      sv.setAttribute("width", "9");
      sv.setAttribute("height", "9");
      x.appendChild(sv);
      x.addEventListener("pointerdown", function (e) { e.stopPropagation(); });
      x.addEventListener("click", function (e) {
        e.stopPropagation();
        try { window.__zenTabStore.getState().closeTab(key); } catch (err) {}
      });
      tabEl.appendChild(x);
    });
  }
  window.zenTabsRefresh = enhanceTabStrip;

  /* ---------- ناظر DOM ---------- */
  /* با rAF فشرده‌سازی شده — هر جهش React نباید پنج اسکن کامل صفحه را راه بیندازد */
  var moRaf = 0;
  function moSchedule() {
    if (moRaf) return;
    moRaf = requestAnimationFrame(function () {
      moRaf = 0;
      ensureHeaderButton();
      slimHeader();
      ensureBottomNav();
      enhanceDashboard();
      enhanceTabStrip();
    });
  }
  var mo = new MutationObserver(moSchedule);
  function start() {
    ensureHeaderButton();
    slimHeader();
    ensureBottomNav();
    enhanceDashboard();
    enhanceTabStrip();
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();

/* ============================================================
   Zenbalance — پنل شخصی‌سازی ادمین (تنظیمات ریز به ریز همه بخش‌ها)
   - پیکربندی در دیتابیس (‏/api/settings‏ با کلید zen_customization) ذخیره
     می‌شود و فقط ادمین اصلی اجازه تغییرش را دارد (کنترل سمت موتور).
   - پس از ذخیره برای همه کاربران اعمال می‌شود: رنگ‌ها، فونت، نام بخش‌ها،
     مخفی/نمایان بودن قابلیت‌ها، ستون‌های جدول، داشبورد، صفحه ورود و…
   ============================================================ */
(function () {
  "use strict";
  var CX_KEY = "zen_customization";
  var CACHE_KEY = "zen_cx_cache";
  var SAVE_VER = "zen_cx_save";

  /* ---------- کاتالوگ ماژول‌ها (کلید → برچسب اصلی) ---------- */
  var MODULES = [
    ["persons", "اشخاص"], ["person-groups", "گروه اشخاص"], ["banks", "حساب‌ها"],
    ["units", "واحدها"], ["stores", "انبارها"], ["cost-types", "انواع هزینه‌ها"],
    ["income-types", "انواع درآمدها"], ["assets", "اموال و دارایی‌های ثابت"],
    ["product-groups", "گروه کالاها"], ["product-subs", "زیرگروه کالاها"], ["products", "کالاها"],
    ["services", "خدمات"], ["formulas", "فرمول تولید و تجزیه"], ["barcode-maker", "تولید بارکد کالا"],
    /* بخش «کالاهای انبار» در بخش «کالاها» ادغام شد */
    ["doc-enter", "ورود کالا"], ["doc-exit", "خروج کالا"], ["doc-enter-back", "برگشت از ورود کالا"],
    ["doc-exit-back", "برگشت از خروج کالا"], ["doc-transit", "انتقال کالا بین انبارها"],
    ["doc-manufacture", "تولید کالا"], ["doc-dissociate", "تجزیه کالا"], ["doc-request", "درخواست خرید کالا"],
    ["inv-buy", "فاکتورهای خرید"], ["inv-pre-sell", "پیش‌فاکتورهای فروش"], ["inv-sell", "فاکتورهای فروش و خدمات"],
    ["inv-buy-back", "فاکتورهای برگشت از خرید"], ["inv-sell-back", "فاکتورهای برگشت از فروش"],
    ["quick-sell", "ثبت سریع فاکتور فروش"],
    ["fin-pay", "پرداخت‌ها"], ["fin-receive", "دریافت‌ها"], ["fin-cost", "هزینه‌ها"], ["fin-income", "درآمدها"],
    ["fin-capital", "سرمایه‌ها"], ["fin-fund", "برداشت‌ها"], ["fin-debtor", "ثبت بدهکار"], ["fin-creditor", "ثبت بستانکار"],
    ["fin-vat", "پرداخت ارزش افزوده"], ["fin-commission", "حق بازاریابی"],
    ["checks-receive", "چک‌های دریافتی"], ["checks-pay", "چک‌های پرداختی"], ["checkbooks", "دسته چک‌ها"],
    ["bank-transfers", "انتقال بین حساب‌ها"], ["person-dealings", "انتقال بین اشخاص"], ["check-print", "فرم چاپ چک"],
    ["rep-persons", "گزارش مانده اشخاص"], ["rep-inventory", "گزارش موجودی کالاها"], ["rep-kardex", "کاردکس کالا"],
    ["rep-banks", "گزارش مانده حساب‌ها"], ["rep-profit", "گزارش سود و زیان"], ["rep-summary", "خلاصه عملکرد"],
    ["rep-invoices", "گزارش فاکتورها"], ["rep-finance", "گزارش امور مالی"], ["rep-checks", "گزارش چک‌ها"],
    ["rep-store-docs", "گزارش اسناد انبار"], ["rep-sales-product", "فروش به تفکیک کالا"], ["rep-low-stock", "کالاهای کم موجود"],
    ["book-journal", "دفتر روزنامه"], ["book-ledger", "دفتر کل"], ["book-person-subsidiary", "دفتر معین اشخاص"],
    ["book-bank-subsidiary", "دفتر معین حساب‌ها"], ["book-trial-balance", "تراز آزمایشی"],
    ["book-electronic", "دفاتر تجاری الکترونیکی"], ["chart-invoices", "نمودار فاکتورها"], ["chart-finance", "نمودار امور مالی"],
    ["phonebook", "دفترچه تلفن"], ["reminders", "یادآوری‌ها"], ["checks-due", "رأس‌گیری چک"]
  ];
  var ADMIN_ONLY = ["users", "customization", "settings", "backup", "logs", "change-password"];
  var LABEL2KEY = {}, MODULE_LABEL = {};
  MODULES.forEach(function (m) { LABEL2KEY[m[1]] = m[0]; MODULE_LABEL[m[0]] = m[1]; });

  var STAT_TITLES = ["فروش امروز", "فروش این ماه", "خرید این ماه", "موجودی حساب‌ها",
    "جمع مطالبات (بدهکاران)", "جمع بدهی ما (بستانکاران)", "چک‌های دریافتی در جریان", "چک‌های پرداختی در جریان"];
  var DASH_ACTIONS_LABELS = ["ثبت سریع فروش", "فاکتور فروش", "فاکتور خرید", "دریافت", "پرداخت", "ورود کالا", "خروج کالا", "مانده اشخاص"];
  var NAV_DEST_LABELS = { dash: "داشبورد", sales: "فروش", buy: "خرید", goods: "کالاها", persons: "اشخاص", quick: "ثبت سریع فروش" };

  /* ---------- پیکربندی پیش‌فرض ---------- */
  function defaults() {
    return {
      version: 1,
      general: { appTitle: "", accent: "", headerBg: "", navBg: "", fabBg: "", fontScale: 100, radiusScale: 100, density: "normal", poweredBy: true },
      login: { title: "", subtitle: "", logo: true },
      dashboard: {
        stats: (function () { var o = {}; STAT_TITLES.forEach(function (t) { o[t] = true; }); return o; })(),
        quickAccess: true, reminders: true, hideActions: []
      },
      menu: { labels: {}, hidden: [] },
      tables: { hideBuyPrice: false, hideSellPrice: false, hideStock: false, hideDiscount: false, hideTax: false },
      bottomBar: { items: [], style: "solid", labels: true },
      fab: { size: 40, desktop: true },
      tabs: { visible: true, max: 5 }
    };
  }
  function deepMerge(base, over) {
    if (over === null || over === undefined) return base;
    if (Array.isArray(base) || typeof base !== "object") return over;
    var out = base;
    Object.keys(over).forEach(function (k) {
      out[k] = (typeof base[k] === "object" && base[k] && !Array.isArray(base[k])) ? deepMerge(base[k], over[k]) : over[k];
    });
    return out;
  }
  var _cfg = null;
  function cx() {
    if (_cfg) return _cfg;
    _cfg = defaults();
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (raw) _cfg = deepMerge(_cfg, JSON.parse(raw));
    } catch (e) {}
    return _cfg;
  }
  function isAdmin() {
    try {
      var v = JSON.parse(localStorage.getItem("zen_access") || "null");
      return !v || v.role === "admin";
    } catch (e) { return true; }
  }
  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
  function toast(text) {
    try {
      var old = document.getElementById("zen-ui-toast");
      if (old) old.remove();
      var el = document.createElement("div");
      el.id = "zen-ui-toast";
      el.className = "zen-ui-toast";
      el.textContent = text;
      document.body.appendChild(el);
      setTimeout(function () { el.remove(); }, 2400);
    } catch (e) {}
  }

  /* ---------- بارگیری / ذخیره پیکربندی ----------
     نکته: موتور API محلی فقط fetch را رهگیری می‌کند؛ پس همیشه از fetch
     استفاده می‌شود (نه XHR هم‌گام). */
  var _cxLastRaw = null;
  function loadCx() {
    fetch("/api/settings", { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        try {
          var raw = d && d.settings && d.settings[CX_KEY];
          if (raw) {
            /* فقط در تغییر واقعی پیکربندی اعمال شود — هر poll یک refreshAll کامل نباشد */
            if (raw === _cxLastRaw) return;
            _cxLastRaw = raw;
            var parsed = JSON.parse(raw);
            localStorage.setItem(CACHE_KEY, JSON.stringify(parsed));
            _cfg = deepMerge(defaults(), parsed);
            applyCx();
          }
        } catch (e) {}
      }).catch(function () {});
  }
  function saveCx(cfg, cb) {
    fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ zen_customization: JSON.stringify(cfg) })
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error(res.j && res.j.error || "خطا در ذخیره");
        localStorage.setItem(CACHE_KEY, JSON.stringify(cfg));
        _cfg = deepMerge(defaults(), cfg);
        applyCx();
        toast("تنظیمات شخصی‌سازی ذخیره شد و برای همه کاربران اعمال گردید");
        if (cb) cb(true);
      })
      .catch(function (e) { toast(e.message || "خطا در ذخیره"); if (cb) cb(false); });
  }

  /* ---------- اعمال پیکربندی ---------- */
  function setColorVar(varName, value, cls) {
    var h = document.documentElement;
    if (value) { h.style.setProperty(varName, value); h.classList.add(cls); }
    else { h.style.removeProperty(varName); h.classList.remove(cls); }
  }
  function applyCx() {
    var c = cx();
    var g = c.general;
    setColorVar("--primary", g.accent || "", "zen-cx-accent");
    setColorVar("--ring", g.accent || "", "zen-cx-accent");
    setColorVar("--sidebar-primary", g.accent || "", "zen-cx-accent");
    setColorVar("--zen-header-bg", g.headerBg || "", "zen-cx-headerbg");
    setColorVar("--zen-nav-bg", g.navBg || "", "zen-cx-navbg");
    setColorVar("--zen-fab-bg", g.fabBg || "", "zen-cx-fabbg");
    var h = document.documentElement;
    if (g.fontScale && g.fontScale !== 100) h.style.fontSize = (16 * g.fontScale / 100) + "px";
    else h.style.removeProperty("font-size");
    if (g.radiusScale && g.radiusScale !== 100) h.style.setProperty("--radius", (0.5 * g.radiusScale / 100) + "rem");
    else h.style.removeProperty("--radius");
    h.classList.toggle("zen-density-compact", g.density === "compact");
    h.classList.toggle("zen-density-roomy", g.density === "roomy");
    h.classList.toggle("zen-cx-fab-nodesktop", !c.fab.desktop);
    refreshAll();
  }
  function refreshAll() {
    applyHeaderTitle();
    applyPoweredBy();
    applyLogin();
    applySidebar();
    applyTabs();
    applyDashboard();
    applyTables();
    applyFabSize();
    applyNavStyle();
    if (window.zenTabsRefresh) window.zenTabsRefresh();
  }

  /* عنوان نرم‌افزار در نوار بالا */
  function applyHeaderTitle() {
    var h = document.querySelector("header");
    if (!h) return;
    var want = cx().general.appTitle;
    var divs = h.querySelectorAll("div");
    for (var i = 0; i < divs.length; i++) {
      var d = divs[i];
      if (d.childElementCount > 0) continue;
      var t = norm(d.textContent);
      if (t === "Zenbalance" || d.getAttribute("data-zen-orig-title")) {
        if (want) {
          if (!d.getAttribute("data-zen-orig-title")) d.setAttribute("data-zen-orig-title", t);
          d.textContent = want;
        } else if (d.getAttribute("data-zen-orig-title")) {
          d.textContent = d.getAttribute("data-zen-orig-title");
          d.removeAttribute("data-zen-orig-title");
        }
        break;
      }
    }
  }
  /* پانوشت Powered by */
  function applyPoweredBy() {
    var on = cx().general.poweredBy;
    var f = document.querySelector("footer");
    if (!f) return;
    var spans = f.querySelectorAll("span,div");
    for (var i = 0; i < spans.length; i++) {
      if ((spans[i].textContent || "").indexOf("Powered by") >= 0) {
        spans[i].style.display = on ? "" : "none";
        break;
      }
    }
  }
  /* صفحه ورود */
  function applyLogin() {
    var u = document.querySelector("input#username");
    if (!u) return;
    var card = u.closest('[class*="rounded"]') || u.form;
    if (!card) return;
    var c = cx().login;
    var root = document.querySelector("main") || document.body;
    var divs = root.querySelectorAll("div");
    for (var i = 0; i < divs.length; i++) {
      var d = divs[i];
      if (d.childElementCount > 0) continue;
      var t = norm(d.textContent);
      if (t === "Zenbalance" && c.title) { d.textContent = c.title; d.setAttribute("data-zen-login-title", "1"); }
      else if (t === "Zenbalance" && !c.title && d.getAttribute("data-zen-login-title")) {
        d.textContent = "Zenbalance"; d.removeAttribute("data-zen-login-title");
      }
      if (t === "بدون نیاز به دانش حسابداری، امور مالی، انبار و فاکتور فروش خود را مدیریت کنید.") {
        if (c.subtitle) { if (!d.getAttribute("data-zen-orig-sub")) d.setAttribute("data-zen-orig-sub", t); d.textContent = c.subtitle; }
        else if (d.getAttribute("data-zen-orig-sub")) { d.textContent = d.getAttribute("data-zen-orig-sub"); d.removeAttribute("data-zen-orig-sub"); }
      }
    }
    var logo = u.closest("form");
    var cardRoot = u.closest('[class*="rounded-xl"],[class*="rounded-lg"]');
    var imgs = (cardRoot || root).querySelectorAll("img");
    for (var j = 0; j < imgs.length; j++) {
      if ((imgs[j].getAttribute("src") || "").indexOf("/zenbalance-web/icons/") >= 0) imgs[j].style.display = c.logo ? "" : "none";
    }
  }
  /* منوی کناری: تغییر نام بخش‌ها + مخفی‌کردن برای کاربران غیرادمین */
  function applySidebar() {
    var aside = document.querySelector("aside");
    if (!aside) return;
    var admin = isAdmin();
    var labels = cx().menu.labels, hidden = cx().menu.hidden;
    var btns = aside.querySelectorAll("button");
    Array.prototype.slice.call(btns).forEach(function (b) {
      var t = norm(b.textContent);
      if (!t) return;
      var key = b.getAttribute("data-zen-mod") || LABEL2KEY[t];
      if (!key) {
        var origL = b.getAttribute("data-zen-orig-label");
        if (origL && norm(b.textContent) !== norm(origL)) {
          b.textContent = origL;
        }
        b.removeAttribute("data-zen-orig-label");
        b.removeAttribute("data-zen-mod");
        return;
      }
      if (!b.getAttribute("data-zen-orig-label")) b.setAttribute("data-zen-orig-label", MODULE_LABEL[key] || t);
      var orig = b.getAttribute("data-zen-orig-label");
      /* نوشتن مشروط — textContent همیشه‌نویس، حلقهٔ بی‌پایان MutationObserver
         می‌ساخت (عامل اصلی «قفل شدن» رابط، لرزش و مصرف باتری) */
      var want = (labels[key] && norm(labels[key]) !== orig) ? labels[key] : orig;
      if (norm(b.textContent) !== norm(want)) b.textContent = want;
      b.setAttribute("data-zen-mod", key);
      var li = b.closest("li");
      var hide = !admin && hidden.indexOf(key) >= 0;
      var disp = hide ? "none" : "";
      if (li) { if (li.style.display !== disp) li.style.display = disp; }
      else if (b.style.display !== disp) b.style.display = disp;
    });
  }
  /* عنوان تب‌های باز */
  function applyTabs() {
    var labels = cx().menu.labels;
    var tabs = document.querySelectorAll("[class*=rounded-t-lg]");
    Array.prototype.slice.call(tabs).forEach(function (tb) {
      var t = norm(tb.textContent);
      var key = tb.getAttribute("data-zen-mod") || LABEL2KEY[t];
      if (!key && !tb.getAttribute("data-zen-orig-tab")) return;
      if (!tb.getAttribute("data-zen-orig-tab")) tb.setAttribute("data-zen-orig-tab", t);
      var orig = tb.getAttribute("data-zen-orig-tab");
      var want = (key && labels[key] && norm(labels[key]) !== orig) ? labels[key] : orig;
      if (norm(tb.textContent) !== norm(want)) {
        var el = tb.querySelector("span") || tb;
        el.textContent = want;
        if (el !== tb) tb.setAttribute("data-zen-tab-done", "1");
      }
      if (key) tb.setAttribute("data-zen-mod", key);
    });
  }
  /* داشبورد: کارت‌های آمار، پنل‌ها و اکشن‌ها */
  function applyDashboard() {
    var main = document.querySelector("main");
    if (!main) return;
    var d = cx().dashboard;
    var cards = main.querySelectorAll('[class*="rounded-xl"]');
    Array.prototype.slice.call(cards).forEach(function (card) {
      var t = norm(card.textContent);
      STAT_TITLES.forEach(function (title) {
        if (t.indexOf(title) === 0 || (t.length < 90 && t.indexOf(title) >= 0)) {
          var on = d.stats[title] !== false;
          if (card.style.display !== (on ? "" : "none") && t.length < 140) card.style.display = on ? "" : "none";
        }
      });
      if (t.indexOf("دسترسی سریع") >= 0 && t.length < 400) card.style.display = d.quickAccess ? "" : "none";
      if (t.indexOf("یادآوری‌های انجام‌نشده") >= 0 && t.length < 400) card.style.display = d.reminders ? "" : "none";
    });
    var btns = main.querySelectorAll("button");
    Array.prototype.slice.call(btns).forEach(function (b) {
      if (b.getAttribute("data-zen-qa-extra")) return;
      var l = norm(b.textContent);
      if (d.hideActions.indexOf(l) >= 0 && DASH_ACTIONS_LABELS.indexOf(l) >= 0) b.style.display = "none";
      else if (b.getAttribute("data-zen-cx-hidden") === l) { b.style.display = ""; b.removeAttribute("data-zen-cx-hidden"); }
    });
  }
  /* ستون‌های جدول برای کاربران غیرادمین */
  function applyTables() {
    var admin = isAdmin();
    var t = cx().tables;
    var hide = [];
    if (!admin) {
      if (t.hideBuyPrice) hide.push("قیمت خرید");
      if (t.hideSellPrice) hide.push("قیمت فروش");
      if (t.hideStock) hide.push("موجودی");
    }
    if (t.hideDiscount) hide.push("تخفیف");
    if (t.hideTax) hide.push("مالیات");
    var tables = document.querySelectorAll("main table");
    Array.prototype.slice.call(tables).forEach(function (tb) {
      var heads = tb.querySelectorAll("thead th");
      Array.prototype.slice.call(heads).forEach(function (th) {
        var title = norm(th.textContent);
        var idx = Array.prototype.slice.call(th.parentNode.children).indexOf(th);
        var shouldHide = hide.indexOf(title) >= 0;
        var marked = th.getAttribute("data-zen-colhidden") === "1";
        if (shouldHide === marked) return;
        th.style.display = shouldHide ? "none" : "";
        if (shouldHide) th.setAttribute("data-zen-colhidden", "1");
        else th.removeAttribute("data-zen-colhidden");
        var rows = tb.querySelectorAll("tbody tr");
        Array.prototype.slice.call(rows).forEach(function (tr) {
          var td = tr.children[idx];
          if (td) td.style.display = shouldHide ? "none" : "";
        });
      });
    });
  }
  /* اندازه دکمه شناور */
  function applyFabSize() {
    var fab = document.getElementById("zen-fab");
    if (!fab) return;
    var s = Number(cx().fab.size) || 40;
    fab.style.width = s + "px";
    fab.style.height = s + "px";
  }
  /* استایل و برچسب‌های نوار پایین */
  function applyNavStyle() {
    var nav = document.getElementById("zen-bottom-nav");
    if (!nav) return;
    var bb = cx().bottomBar;
    nav.classList.toggle("zen-nav-blur", bb.style === "blur");
    nav.classList.toggle("zen-nav-clear", bb.style === "clear");
    nav.classList.toggle("zen-nav-nolabels", bb.labels === false);
  }

  /* پیش‌فرض نوار پایین برای کاربران بدون تنظیم شخصی */
  window.zenCxNavDefault = function () {
    var items = cx().bottomBar.items;
    return (Array.isArray(items) && items.length) ? items.slice() : null;
  };
  /* پیکربندی تب‌ها (خوانده‌شده توسط لایه UI — window.zenTabsRefresh) */
  window.zenCxTabs = function () { return cx().tabs; };

  /* ---------- پنل شخصی‌سازی (صفحه ادمین) ---------- */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function mkSwitch(labelText, checked, onChange) {
    var row = el("label", "zen-cx-row");
    var lab = el("span", "zen-cx-lab", labelText);
    var sw = el("span", "zen-cx-switch");
    var inp = document.createElement("input");
    inp.type = "checkbox";
    inp.checked = !!checked;
    inp.addEventListener("change", function () { onChange(inp.checked); });
    sw.appendChild(inp);
    var kn = el("span", "zen-cx-knob");
    sw.appendChild(kn);
    row.appendChild(lab);
    row.appendChild(sw);
    row._input = inp;
    return row;
  }
  function mkText(labelText, value, placeholder, onChange) {
    var row = el("label", "zen-cx-row");
    row.appendChild(el("span", "zen-cx-lab", labelText));
    var inp = document.createElement("input");
    inp.type = "text";
    inp.className = "zen-cx-input";
    inp.value = value || "";
    inp.placeholder = placeholder || "";
    inp.addEventListener("input", function () { onChange(inp.value); });
    row.appendChild(inp);
    return row;
  }
  function mkColor(labelText, value, onChange) {
    var row = el("label", "zen-cx-row");
    row.appendChild(el("span", "zen-cx-lab", labelText));
    var wrap = el("span", "zen-cx-colorwrap");
    var inp = document.createElement("input");
    inp.type = "color";
    inp.className = "zen-cx-color";
    inp.value = value || "#6d5df6";
    var clear = el("button", "zen-cx-colorclear", "پیش‌فرض");
    clear.type = "button";
    clear.addEventListener("click", function () { inp.value = "#6d5df6"; onChange(""); });
    inp.addEventListener("input", function () { onChange(inp.value); });
    wrap.appendChild(inp);
    wrap.appendChild(clear);
    row.appendChild(wrap);
    return row;
  }
  function mkRange(labelText, value, min, max, step, suffix, onChange) {
    var row = el("label", "zen-cx-row");
    var lab = el("span", "zen-cx-lab", labelText + " — " + value + suffix);
    var inp = document.createElement("input");
    inp.type = "range";
    inp.className = "zen-cx-range";
    inp.min = min; inp.max = max; inp.step = step; inp.value = value;
    inp.addEventListener("input", function () {
      lab.textContent = labelText + " — " + inp.value + suffix;
      onChange(Number(inp.value));
    });
    row.appendChild(lab);
    row.appendChild(inp);
    return row;
  }
  function mkSelect(labelText, value, options, onChange) {
    var row = el("label", "zen-cx-row");
    row.appendChild(el("span", "zen-cx-lab", labelText));
    var sel = document.createElement("select");
    sel.className = "zen-cx-select";
    options.forEach(function (o) {
      var op = document.createElement("option");
      op.value = o[0]; op.textContent = o[1];
      sel.appendChild(op);
    });
    sel.value = value;
    sel.addEventListener("change", function () { onChange(sel.value); });
    row.appendChild(sel);
    return row;
  }

  function buildPanel(root) {
    var c = JSON.parse(JSON.stringify(cx())); /* نسخه کاری — با «ذخیره» اعمال می‌شود */
    var panel = el("div", "zen-cx-panel");
    var head = el("div", "zen-cx-head");
    head.appendChild(el("div", "zen-cx-head-title", "شخصی‌سازی برنامه"));
    head.appendChild(el("div", "zen-cx-head-desc", "تمام بخش‌ها و قابلیت‌های برنامه — تنظیمات پس از ذخیره برای همه کاربران اعمال می‌شود"));
    var save = el("button", "zen-cx-save", "ذخیره تنظیمات");
    save.type = "button";
    save.addEventListener("click", function () { saveCx(c); });
    var reset = el("button", "zen-cx-reset", "بازنشانی");
    reset.type = "button";
    reset.addEventListener("click", function () {
      if (confirm("همه تنظیمات شخصی‌سازی به حالت پیش‌فرض بازگردد؟")) { saveCx(defaults()); buildPanelInto(root, true); }
    });
    head.appendChild(save);
    head.appendChild(reset);
    panel.appendChild(head);

    function section(title) {
      var s = el("div", "zen-cx-sec");
      s.appendChild(el("div", "zen-cx-sec-title", title));
      panel.appendChild(s);
      return s;
    }

    /* ۱) ظاهر عمومی */
    var s1 = section("ظاهر عمومی");
    s1.appendChild(mkText("عنوان برنامه در نوار بالا", c.general.appTitle, "Zenbalance", function (v) { c.general.appTitle = v; }));
    s1.appendChild(mkColor("رنگ اصلی (لهجه)", c.general.accent, function (v) { c.general.accent = v; }));
    s1.appendChild(mkColor("رنگ نوار بالا و منوی کناری", c.general.headerBg, function (v) { c.general.headerBg = v; }));
    s1.appendChild(mkColor("رنگ نوار پایین", c.general.navBg, function (v) { c.general.navBg = v; }));
    s1.appendChild(mkColor("رنگ دکمه شناور", c.general.fabBg, function (v) { c.general.fabBg = v; }));
    s1.appendChild(mkRange("اندازه فونت", c.general.fontScale, 80, 130, 5, "٪", function (v) { c.general.fontScale = v; }));
    s1.appendChild(mkRange("گردی گوشه‌ها", c.general.radiusScale, 0, 200, 10, "٪", function (v) { c.general.radiusScale = v; }));
    s1.appendChild(mkSelect("تراکم صفحه", c.general.density, [["normal", "معمولی"], ["compact", "فشرده"], ["roomy", "جادار"]], function (v) { c.general.density = v; }));
    s1.appendChild(mkSwitch("نمایش «Powered by OSYAN NEURAL INTELLIGENCE»", c.general.poweredBy, function (v) { c.general.poweredBy = v; }));

    /* ۲) صفحه ورود */
    var s2 = section("صفحه ورود");
    s2.appendChild(mkText("عنوان صفحه ورود", c.login.title, "Zenbalance", function (v) { c.login.title = v; }));
    s2.appendChild(mkText("توضیح زیر عنوان", c.login.subtitle, "", function (v) { c.login.subtitle = v; }));
    s2.appendChild(mkSwitch("نمایش لوگوی برنامه", c.login.logo, function (v) { c.login.logo = v; }));

    /* ۳) داشبورد */
    var s3 = section("داشبورد");
    Object.keys(c.dashboard.stats).forEach(function (title) {
      s3.appendChild(mkSwitch("نمایش کارت «" + title + "»", c.dashboard.stats[title], function (v) { c.dashboard.stats[title] = v; }));
    });
    s3.appendChild(mkSwitch("پنل «دسترسی سریع»", c.dashboard.quickAccess, function (v) { c.dashboard.quickAccess = v; }));
    s3.appendChild(mkSwitch("پنل «یادآوری‌های انجام‌نشده»", c.dashboard.reminders, function (v) { c.dashboard.reminders = v; }));
    s3.appendChild(el("div", "zen-cx-sub", "اکشن‌های دسترسی سریع:"));
    DASH_ACTIONS_LABELS.forEach(function (a) {
      var row = mkSwitch(a, c.dashboard.hideActions.indexOf(a) < 0, function (v) {
        c.dashboard.hideActions = c.dashboard.hideActions.filter(function (x) { return x !== a; });
        if (!v) c.dashboard.hideActions.push(a);
      });
      s3.appendChild(row);
    });

    /* ۴) منو و بخش‌ها */
    var s4 = section("منو و بخش‌ها (نام و دسترسی عمومی)");
    s4.appendChild(el("div", "zen-cx-sub", "نام دلخواه هر بخش را بنویسید و/یا برای همه کاربران غیرادمین مخفی‌اش کنید. دسترسی هر کاربر جداگانه از صفحه «کاربران» کنترل می‌شود."));
    var filter = document.createElement("input");
    filter.type = "text";
    filter.className = "zen-cx-input zen-cx-filter";
    filter.placeholder = "جستجوی بخش…";
    s4.appendChild(filter);
    var modList = el("div", "zen-cx-modlist");
    s4.appendChild(modList);
    MODULES.forEach(function (m) {
      var key = m[0], orig = m[1];
      var row = el("div", "zen-cx-modrow");
      row.setAttribute("data-search", orig + " " + (c.menu.labels[key] || ""));
      var inp = document.createElement("input");
      inp.type = "text";
      inp.className = "zen-cx-input";
      inp.placeholder = orig;
      inp.value = c.menu.labels[key] || "";
      inp.addEventListener("input", function () {
        if (inp.value && norm(inp.value) !== orig) c.menu.labels[key] = inp.value;
        else delete c.menu.labels[key];
      });
      var sw = el("label", "zen-cx-hide");
      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = c.menu.hidden.indexOf(key) >= 0;
      chk.addEventListener("change", function () {
        c.menu.hidden = c.menu.hidden.filter(function (x) { return x !== key; });
        if (chk.checked) c.menu.hidden.push(key);
      });
      sw.appendChild(chk);
      sw.appendChild(el("span", null, "مخفی"));
      row.appendChild(inp);
      row.appendChild(sw);
      modList.appendChild(row);
    });
    filter.addEventListener("input", function () {
      var q = norm(filter.value);
      Array.prototype.slice.call(modList.children).forEach(function (r) {
        r.style.display = (!q || norm(r.getAttribute("data-search") || "").indexOf(q) >= 0) ? "" : "none";
      });
    });

    /* ۵) جداول */
    var s5 = section("جداول و ستون‌ها");
    s5.appendChild(mkSwitch("مخفی‌کردن ستون «قیمت خرید» برای کاربران غیرادمین", c.tables.hideBuyPrice, function (v) { c.tables.hideBuyPrice = v; }));
    s5.appendChild(mkSwitch("مخفی‌کردن ستون «قیمت فروش» برای کاربران غیرادمین", c.tables.hideSellPrice, function (v) { c.tables.hideSellPrice = v; }));
    s5.appendChild(mkSwitch("مخفی‌کردن ستون «موجودی» برای کاربران غیرادمین", c.tables.hideStock, function (v) { c.tables.hideStock = v; }));
    s5.appendChild(mkSwitch("مخفی‌کردن ستون «تخفیف» در جدول فاکتورها", c.tables.hideDiscount, function (v) { c.tables.hideDiscount = v; }));
    s5.appendChild(mkSwitch("مخفی‌کردن ستون «مالیات» در جدول فاکتورها", c.tables.hideTax, function (v) { c.tables.hideTax = v; }));

    /* ۶) نوار پایین */
    var s6 = section("نوار ناوبری پایین");
    s6.appendChild(el("div", "zen-cx-sub", "پیش‌فرض کاربرانی که نوار پایین را هنوز شخصی‌سازی نکرده‌اند:"));
    Object.keys(NAV_DEST_LABELS).forEach(function (k) {
      var row = mkSwitch(NAV_DEST_LABELS[k], c.bottomBar.items.indexOf(k) >= 0, function (v) {
        c.bottomBar.items = c.bottomBar.items.filter(function (x) { return x !== k; });
        if (v) c.bottomBar.items.push(k);
      });
      s6.appendChild(row);
    });
    s6.appendChild(mkSelect("استایل نوار پایین", c.bottomBar.style, [["solid", "توپر"], ["blur", "شیشه‌ای"], ["clear", "شفاف"]], function (v) { c.bottomBar.style = v; }));
    s6.appendChild(mkSwitch("نمایش برچسب آیکون‌ها", c.bottomBar.labels, function (v) { c.bottomBar.labels = v; }));

    /* ۷) دکمه شناور */
    var s7 = section("دکمه شناور (لوگوی اپ)");
    s7.appendChild(mkRange("اندازه دکمه", c.fab.size, 36, 64, 2, "px", function (v) { c.fab.size = v; }));
    s7.appendChild(mkSwitch("نمایش در صفحه‌های بزرگ (دسکتاپ)", c.fab.desktop, function (v) { c.fab.desktop = v; }));

    /* ۸) تب‌های باز */
    var s8 = section("تب‌های باز (ناوبری)");
    s8.appendChild(mkSwitch("نمایش نوار تب‌ها در بالای صفحه", c.tabs.visible, function (v) { c.tabs.visible = v; }));
    s8.appendChild(mkRange("حداکثر تعداد تب باز", c.tabs.max, 3, 8, 1, "", function (v) { c.tabs.max = v; }));
    s8.appendChild(el("div", "zen-cx-sub", "با ورود به هر بخش یک تب جدید باز می‌شود (تب قبلی حذف نمی‌شود و می‌توانید بین تب‌ها جابه‌جا شوید). اگر تعداد تب‌ها از حد بگذرد، قدیمی‌ترین تب به‌طور خودکار بسته می‌شود."));

    panel.appendChild(el("div", "zen-cx-foot", "Zenbalance v5.4.0 — شخصی‌سازی کامل برنامه"));
    return panel;
  }

  function buildPanelInto(root) {
    if (!root) return;
    if (root.firstElementChild && root.firstElementChild.classList.contains("zen-cx-panel")) return;
    root.textContent = "";
    root.appendChild(buildPanel(root));
  }
  /* برای پنجرهٔ یکپارچهٔ تنظیمات — تب «شخصی‌سازی» همان پنل کامل را درون خودش می‌سازد */
  window.zenBuildCxPanel = buildPanelInto;

  /* ---------- ناظر DOM ---------- */
  var pending = null;
  var mo = new MutationObserver(function () {
    if (pending) return;
    pending = requestAnimationFrame(function () {
      pending = null;
      var rootEl = document.getElementById("zen-customize-root");
      if (rootEl) buildPanelInto(rootEl);
      /* کارت تنظیمات هوش مصنوعی در صفحهٔ تنظیمات برنامه (کارت React فقط ظرف خالی است) */
      var aiRoot = document.getElementById("zen-ai-root");
      if (aiRoot && window.zenBuildAiPanel && !aiRoot.firstElementChild) {
        try { window.zenBuildAiPanel(aiRoot); } catch (e) {}
      }
      /* کارت «تنظیمات فروش» — حاشیهٔ سود قیمت فروش، جدا از تنظیمات هوش مصنوعی */
      var salesRoot = document.getElementById("zen-sales-root");
      if (salesRoot && window.zenBuildSalesPanel && !salesRoot.firstElementChild) {
        try { window.zenBuildSalesPanel(salesRoot); } catch (e) {}
      }
      refreshAll();
    });
  });
  function start() {
    mo.observe(document.documentElement, { childList: true, subtree: true });
    loadCx();
    /* هم‌گام‌سازی ادواری با دیتابیس (تغییرات ادمین روی سایر دستگاه‌ها) */
    setInterval(function () { if (document.querySelector("header")) loadCx(); }, 60000);
    window.addEventListener("focus", function () { if (document.querySelector("header")) loadCx(); });
    /* پس از ورود یا راه‌اندازی نشست: بارگیری پیکربندی کاربر جاری */
    document.addEventListener("zen-login-done", function () { setTimeout(loadCx, 120); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

/* =====================================================================
   تغییر اندازهٔ دستی ستون‌ها — همهٔ جدول‌های برنامه (نسخهٔ سبک — ضدکرش)
   لبهٔ انتهایی هر ستون را نگه دارید و بکشید؛ دوبار کلیک = بازنشانی ستون.
   نکات کارایی (رفع کرش APK بعد از ورود):
   - هر جدول فقط یک‌بار پردازش می‌شود (dataset.zenW)؛ بعد از رندر مجدد React
     دوباره پردازش می‌شود (پرچم با نودهای جدید از بین می‌رود).
   - عرض ستون با th و <colgroup><col> اعمال می‌شود؛ هیچ style روی سلول‌های
     بدنه نوشته نمی‌شود (قبلاً برای هزاران سلول style نوشته می‌شد = OOM).
   - شناسهٔ جدول و کلید ستون‌ها یک‌بار در dataset کش می‌شود؛ fiber React در
     هر چرخه پیمایش نمی‌شود.
   - MutationObserver با debounce انتهایی (mutation-stream نباید اجرای
     انتهایی را لغو کند) و گارد busy.
   ===================================================================== */
(function () {
  if (window.__zenColResize) return;
  window.__zenColResize = 1;
  var SHADOW = "zen_tblw_v1";
  var NAME_MIN = 210; /* ستون «نام کالا» — حداقل عرض پیش‌فرض */
  var MINW = 46;
  var shadow = {};
  try { shadow = JSON.parse(localStorage.getItem(SHADOW) || "{}") || {}; } catch (e) { shadow = {}; }
  var saveT = null;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(function () { try { localStorage.setItem(SHADOW, JSON.stringify(shadow)); } catch (e) {} }, 300);
  }

  function fiberOf(node) {
    if (!node) return null;
    for (var k in node) { if (k.indexOf("__reactFiber$") === 0) return node[k]; }
    return null;
  }
  function tableProps(fiber) {
    var f = fiber, i = 0;
    while (f && i < 30) {
      var mp = f.memoizedProps;
      if (mp && Array.isArray(mp.columns) && mp.columns.length && mp.columns[0] && mp.columns[0].key !== undefined) return mp;
      f = f.return; i++;
    }
    return null;
  }
  /* شناسهٔ پایدار جدول — یک‌بار محاسبه و در dataset کش می‌شود */
  function tableId(table) {
    if (table.dataset.zenWid) return table.dataset.zenWid;
    var id = null;
    try {
      var fi = fiberOf(table);
      if (fi) {
        var mp = tableProps(fi);
        if (mp) {
          var base = mp.tableKey || mp.csvName;
          if (!base && mp.columns) { base = mp.columns.map(function (c) { return c.key; }).join("|"); }
          if (base) id = "app:" + String(base);
        }
      }
    } catch (e) {}
    if (!id) {
      var ths = table.querySelectorAll("thead th");
      var sig = [];
      for (var i = 0; i < ths.length; i++) sig.push((ths[i].textContent || "").trim());
      id = "dom:" + (location.hash || location.pathname).split("?")[0] + ":" + sig.join("|").slice(0, 220);
    }
    try { table.dataset.zenWid = id; } catch (e) {}
    return id;
  }
  function colKeyOf(th) {
    if (th.dataset.zenKey !== undefined) return th.dataset.zenKey || null;
    var k = null;
    try {
      var fi = fiberOf(th);
      k = fi && fi.key != null ? String(fi.key) : null;
    } catch (e) {}
    try { th.dataset.zenKey = k || ""; } catch (e) {}
    return k;
  }
  function isNameCol(th) {
    var t = (th.textContent || "").trim();
    return t.indexOf("نام") === 0 || t.indexOf("شرح") === 0 || t === "کالا";
  }
  function widthsFor(table) {
    var id = tableId(table);
    if (!shadow[id]) shadow[id] = {};
    return { id: id, w: shadow[id] };
  }

  /* colgroup پایدار — درخت <col> هم‌اندازهٔ ستون‌های thead */
  function colOf(table, idx, create) {
    var ths = table.querySelectorAll("thead th");
    var n = ths.length;
    var cg = table.querySelector("colgroup");
    if (cg) {
      var cols = cg.querySelectorAll("col");
      if (cols.length !== n) {
        if (cg.parentNode === table) table.removeChild(cg);
        cg = null;
      } else if (cols[idx]) {
        return cols[idx];
      }
    }
    if (!create || !n) return null;
    cg = document.createElement("colgroup");
    for (var i = 0; i < n; i++) cg.appendChild(document.createElement("col"));
    /* colgroup باید قبل از thead باشد */
    if (table.tHead && table.tHead.parentNode === table) table.insertBefore(cg, table.tHead);
    else table.insertBefore(cg, table.firstChild);
    return cg.querySelectorAll("col")[idx] || null;
  }

  function applyWidths(table) {
    var ths = table.querySelectorAll("thead th");
    if (!ths.length) return;
    var ref = widthsFor(table);
    for (var i = 0; i < ths.length; i++) {
      var th = ths[i];
      var ck = colKeyOf(th) || String(i);
      var w = ref.w[ck] != null ? Number(ref.w[ck]) : null;
      var nameCol = isNameCol(th);
      var col = colOf(table, i, w != null);
      if (w != null && w >= MINW) {
        th.style.width = w + "px";
        th.style.minWidth = w + "px";
        th.style.maxWidth = "none";
        if (col) { col.style.width = w + "px"; col.style.minWidth = w + "px"; }
      } else {
        if (col) { col.style.width = ""; col.style.minWidth = ""; }
        if (nameCol) {
          th.style.minWidth = NAME_MIN + "px";
          if (col) col.style.minWidth = NAME_MIN + "px";
        }
      }
      if (nameCol) th.classList.add("zen-namecol");
    }
  }

  function setCol(table, th, w) {
    th.style.width = w + "px";
    th.style.minWidth = w + "px";
    th.style.maxWidth = "none";
    var col = colOf(table, th.cellIndex, true);
    if (col) { col.style.width = w + "px"; col.style.minWidth = w + "px"; }
  }

  function commitCol(table, th, w) {
    var ref = widthsFor(table);
    var ck = colKeyOf(th) || String(th.cellIndex);
    ref.w[ck] = w;
    save();
    /* هم‌گام‌سازی با تنظیمات ستون‌های خود برنامه (zen-cols) */
    try {
      if (ref.id.indexOf("app:") === 0) {
        var key = "zen-cols:" + encodeURIComponent(ref.id.slice(4));
        var entry = null;
        try { entry = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) {}
        if (!entry || typeof entry !== "object") entry = { hidden: [], order: [], widths: {} };
        if (!entry.widths || typeof entry.widths !== "object") entry.widths = {};
        entry.widths[ck] = w;
        localStorage.setItem(key, JSON.stringify(entry));
      }
    } catch (e) {}
    applyWidths(table);
  }

  function resetCol(table, th) {
    var ref = widthsFor(table);
    var ck = colKeyOf(th) || String(th.cellIndex);
    delete ref.w[ck];
    save();
    try {
      if (ref.id.indexOf("app:") === 0) {
        var key = "zen-cols:" + encodeURIComponent(ref.id.slice(4));
        var entry = null;
        try { entry = JSON.parse(localStorage.getItem(key) || "null"); } catch (e) {}
        if (entry && entry.widths) { delete entry.widths[ck]; localStorage.setItem(key, JSON.stringify(entry)); }
      }
    } catch (e) {}
    th.style.width = ""; th.style.minWidth = ""; th.style.maxWidth = "";
    var col = colOf(table, th.cellIndex, true);
    if (col) { col.style.width = ""; col.style.minWidth = ""; }
    applyWidths(table);
  }

  function addGrip(table, th) {
    if (th.dataset.zenGrip) return;
    th.dataset.zenGrip = "1";
    if (getComputedStyle(th).position === "static") th.style.position = "relative";
    var rtl = getComputedStyle(th).direction !== "ltr";
    var g = document.createElement("div");
    g.className = "zen-col-grip";
    if (!rtl) { g.style.right = "-6px"; g.style.left = "auto"; }
    th.appendChild(g);
    g.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var startX = e.clientX;
      var startW = th.getBoundingClientRect().width;
      var lastW = Math.max(MINW, Math.round(startW));
      var moved = false;
      if (g.setPointerCapture) { try { g.setPointerCapture(e.pointerId); } catch (x) {} }
      document.body.classList.add("zen-colresizing");
      function mv(ev) {
        var dx = rtl ? (startX - ev.clientX) : (ev.clientX - startX);
        if (Math.abs(ev.clientX - startX) > 3) moved = true;
        if (!moved) return;
        lastW = Math.max(MINW, Math.round(startW + dx));
        setCol(table, th, lastW);
      }
      function up() {
        window.removeEventListener("pointermove", mv, true);
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        document.body.classList.remove("zen-colresizing");
        if (moved) commitCol(table, th, lastW); else applyWidths(table);
      }
      window.addEventListener("pointermove", mv, true);
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    });
    g.addEventListener("click", function (ce) { ce.stopPropagation(); }, true);
    g.addEventListener("dblclick", function (e) { e.stopPropagation(); resetCol(table, th); });
  }

  /* هر جدول فقط یک‌بار؛ خطای یک جدول بقیه را نمی‌کند */
  function enhance(root) {
    if (!root || !root.querySelectorAll) return;
    var tables = root.querySelectorAll("table");
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      try {
        if (t.dataset.zenW === "1") continue;
        var ths = t.querySelectorAll("thead th");
        if (ths.length < 2) continue;
        for (var j = 0; j < ths.length; j++) addGrip(t, ths[j]);
        applyWidths(t);
        t.dataset.zenW = "1";
      } catch (e) {}
    }
  }

  /* زمان‌بندی با rAF + گارد فاصلهٔ زمانی — بدون تایمر زنجیره‌ای؛ تایمرهای
     متعدد در صفحهٔ پنهان با throttling سنگین کروم عملاً از کار می‌افتند
     (۱ فراخوانی در دقیقه) و enhance می‌مُرد. rAF در پس‌زمینه متوقف می‌شود
     و با visibilitychange دوباره راه می‌افتد. */
  var rafPending = false, lastRun = 0, busy = false, again = false;
  function rafFn(f) {
    if (window.requestAnimationFrame) return window.requestAnimationFrame(f);
    return setTimeout(f, 120);
  }
  function schedule() {
    if (busy) { again = true; return; }
    if (rafPending) return;
    rafPending = true;
    rafFn(function tick() {
      rafPending = false;
      if (busy) { again = true; return; }
      var now = Date.now();
      if (now - lastRun < 220) { schedule(); return; } /* از طریق rAF صبر می‌کند */
      lastRun = now;
      busy = true;
      try { enhance(document.body); } catch (e) {}
      busy = false;
      if (again) { again = false; schedule(); }
    });
  }
  function boot() {
    if (window.__zenColResizeOn) return;
    window.__zenColResizeOn = 1;
    try {
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
    schedule();
    try { document.addEventListener("visibilitychange", function () { if (!document.hidden) schedule(); }); } catch (e) {}
    window.addEventListener("resize", schedule);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();

/* ============================================================
   پنجرهٔ یکپارچهٔ تنظیمات (یک ورودی، تب‌بندی‌شده) + ویرایشگر دستی پیش‌نویس
   — تمام موارد هر پیش‌نویس (فاکتور/سند انبار/قیمت/کالا/طرف‌حساب)
     در پنجرهٔ جدید قابل تغییر یا ورود دستی است.
   — تنظیمات همهٔ بخش‌ها (عمومی/فروش و انبار، فرمان صوتی، هوش مصنوعی و اسکن)
     در یک پنجره با تب‌های مرتبط به هر بخش.
   ============================================================ */
(function () {
  "use strict";
  if (window.__zenSettingsDraftsOn) return;
  window.__zenSettingsDraftsOn = 1;

  var doc = document;

  function toast(msg) {
    try {
      var t = doc.createElement("div");
      t.textContent = String(msg || "");
      t.style.cssText = "position:fixed;bottom:64px;left:50%;transform:translateX(-50%);background:#111827;color:#fff;padding:8px 14px;border-radius:10px;font-size:13px;z-index:100000;box-shadow:0 4px 14px rgba(0,0,0,.25);max-width:80vw;text-align:center";
      doc.body.appendChild(t);
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2400);
    } catch (e) {}
  }

  /* ---------- سازنده‌های مینیمال ---------- */
  function h(tag, css, text) {
    var e = doc.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  }
  var INP = "flex:1;min-width:0;padding:7px 9px;border:1px solid #d1d5db;border-radius:8px;font-size:13px;background:#fff;color:#111827";
  var BTN = "padding:8px 14px;border-radius:9px;border:1px solid #d1d5db;background:#f3f4f6;color:#111827;font-size:13px;cursor:pointer";
  var BTN_P = "padding:8px 16px;border-radius:9px;border:none;background:#2563eb;color:#fff;font-size:13px;cursor:pointer";
  function inp(value, placeholder, extra) {
    var e = doc.createElement("input");
    e.type = "text";
    e.value = value == null ? "" : String(value);
    if (placeholder) e.placeholder = placeholder;
    e.style.cssText = INP + (extra ? ";" + extra : "");
    return e;
  }
  function num(value, extra) {
    var e = inp(value == null ? "" : value, "", extra);
    e.type = "number";
    e.inputMode = "numeric";
    e.dir = "ltr";
    e.style.textAlign = "left";
    return e;
  }
  function sel(options, value, css) {
    var s = doc.createElement("select");
    s.style.cssText = (css || INP);
    for (var i = 0; i < options.length; i++) {
      var o = doc.createElement("option");
      o.value = options[i][0];
      o.textContent = options[i][1];
      if (String(value) === String(options[i][0])) o.selected = true;
      s.appendChild(o);
    }
    return s;
  }
  function fieldRow(labelText, control) {
    var r = h("div", "display:flex;gap:8px;align-items:center;margin:0 0 8px 0");
    var lab = h("span", "width:104px;flex:none;font-size:12px;color:#6b7280", labelText);
    r.appendChild(lab);
    r.appendChild(control);
    return r;
  }
  function switchRow(labelText, hint, checked, onChange) {
    var box = h("div", "display:flex;gap:10px;align-items:flex-start;margin:0 0 12px 0;padding:10px 12px;border:1px solid #e5e7eb;border-radius:12px;background:#f9fafb");
    var sw = doc.createElement("input");
    sw.type = "checkbox";
    sw.checked = !!checked;
    sw.style.cssText = "width:18px;height:18px;flex:none;margin-top:2px;accent-color:#2563eb;cursor:pointer";
    sw.addEventListener("change", function () { onChange(!!sw.checked); });
    var txt = h("div", "flex:1");
    txt.appendChild(h("div", "font-size:13px;color:#111827", labelText));
    if (hint) txt.appendChild(h("div", "font-size:11px;color:#6b7280;margin-top:3px", hint));
    box.appendChild(sw);
    box.appendChild(txt);
    return box;
  }

  /* ---------- اسکلت پنجره (شیٹ مودال) ---------- */
  var openSheetEl = null;
  function closeSheet() {
    if (openSheetEl && openSheetEl.parentNode) openSheetEl.parentNode.removeChild(openSheetEl);
    openSheetEl = null;
  }
  function openSheet(titleText, build, opts) {
    closeSheet();
    opts = opts || {};
    var ov = h("div", "position:fixed;inset:0;background:rgba(15,23,42,.45);z-index:99990;display:flex;align-items:center;justify-content:center;padding:14px");
    ov.addEventListener("click", function (e) { if (e.target === ov) closeSheet(); });
    var sheet = h("div", "background:#fff;border-radius:16px;width:" + (opts.wide ? "640px" : "560px") + ";max-width:96vw;max-height:86vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 60px rgba(0,0,0,.3);direction:rtl");
    var headBar = h("div", "display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e5e7eb;flex:none");
    headBar.appendChild(h("div", "font-size:14px;font-weight:700;color:#111827", titleText));
    var x = h("button", "border:none;background:transparent;font-size:18px;cursor:pointer;color:#6b7280;padding:2px 6px", "✕");
    x.addEventListener("click", closeSheet);
    headBar.appendChild(x);
    var body = h("div", "flex:1;overflow:auto;padding:14px 16px;font-family:inherit");
    var foot = h("div", "display:flex;gap:8px;justify-content:flex-start;padding:10px 16px;border-top:1px solid #e5e7eb;flex:none;background:#fafafa");
    sheet.appendChild(headBar);
    sheet.appendChild(body);
    sheet.appendChild(foot);
    ov.appendChild(sheet);
    doc.body.appendChild(ov);
    openSheetEl = ov;
    build(body, foot, closeSheet);
    return { body: body, foot: foot, close: closeSheet };
  }
  function sheetButton(foot, label, primary, onClick) {
    var b = h("button", primary ? BTN_P : BTN, label);
    b.type = "button";
    b.addEventListener("click", onClick);
    foot.appendChild(b);
    return b;
  }

  /* ============================================================
     ۱) ویرایشگر دستی پیش‌نویس — پنجرهٔ جدید با امکان تغییر همهٔ موارد
     ============================================================ */
  function fmtP(n) {
    try { var v = Math.round(Number(n) || 0); return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, "٬"); } catch (e) { return String(n); }
  }
  function computeTotals(items, discount) {
    var sub = 0, tax = 0;
    (items || []).forEach(function (it) {
      var c = Number(it.count) || 0, p = Number(it.unitPrice) || 0, dd = Number(it.discount) || 0, tx = Number(it.tax) || 0;
      sub += c * p - dd;
      tax += (c * p - dd) * tx / 100;
    });
    sub = Math.round(sub); tax = Math.round(tax);
    return { sub: sub, taxAmount: tax, total: Math.max(0, sub + tax - (Number(discount) || 0)) };
  }

  /* جدول ردیف‌ها — ستون‌ها بر اساس نوع سند */
  function itemsTable(container, items, columns, onDirty) {
    function render() {
      while (container.firstChild) container.removeChild(container.firstChild);
      var headR = h("div", "display:flex;gap:6px;margin:0 0 4px 0");
      columns.forEach(function (c) {
        headR.appendChild(h("span", "flex:" + (c.flex || 1) + ";font-size:11px;color:#6b7280;text-align:right", c.label));
      });
      headR.appendChild(h("span", "width:30px;flex:none"));
      container.appendChild(headR);
      items.forEach(function (it, idx) {
        var r = h("div", "display:flex;gap:6px;align-items:center;margin:0 0 6px 0");
        columns.forEach(function (c) {
          var ctl;
          if (c.type === "num") {
            ctl = num(it[c.key], "flex:" + (c.flex || 1));
            ctl.addEventListener("input", function () {
              it[c.key] = (ctl.value === "" ? null : Number(ctl.value));
              if (onDirty) onDirty();
            });
          } else {
            ctl = inp(it[c.key], c.ph || "", "flex:" + (c.flex || 1));
            ctl.addEventListener("input", function () { it[c.key] = ctl.value; if (onDirty) onDirty(); });
          }
          r.appendChild(ctl);
        });
        var del = h("button", "width:30px;height:30px;flex:none;border:1px solid #fca5a5;background:#fef2f2;color:#dc2626;border-radius:8px;cursor:pointer;font-size:13px", "✕");
        del.type = "button";
        del.addEventListener("click", function () {
          items.splice(idx, 1);
          render();
          if (onDirty) onDirty();
        });
        r.appendChild(del);
        container.appendChild(r);
      });
      var add = h("button", BTN, "+ افزودن ردیف");
      add.type = "button";
      add.addEventListener("click", function () {
        var row0 = {};
        columns.forEach(function (c) { row0[c.key] = (c.type === "num") ? (c.key === "count" ? 1 : 0) : ""; });
        if (columns.some(function (c) { return c.key === "tax"; })) row0.tax = 0;
        items.push(row0);
        render();
        if (onDirty) onDirty();
      });
      container.appendChild(add);
    }
    render();
    return { render: render };
  }

  function buildInvoiceEditor(body, data, saveState) {
    var personId = inp(data.personId, "شناسه طرف‌حساب");
    personId.addEventListener("input", function () { data.personId = personId.value.trim(); saveState(); });
    body.appendChild(fieldRow("شناسه طرف", personId));
    var personName = inp(data.personName, "نام طرف‌حساب");
    personName.addEventListener("input", function () { data.personName = personName.value; saveState(); });
    body.appendChild(fieldRow("نام طرف", personName));
    var date = inp(data.date, "۱۴۰۴/۰۱/۰۱");
    date.addEventListener("input", function () { data.date = date.value.trim(); saveState(); });
    body.appendChild(fieldRow("تاریخ", date));
    var pay = sel([["نقدی", "نقدی"], ["نسیه", "نسیه"], ["کارت", "کارت"]], data.payType || "نقدی");
    pay.addEventListener("change", function () { data.payType = pay.value; saveState(); });
    body.appendChild(fieldRow("تسویه", pay));
    var disc = num(data.discount);
    disc.addEventListener("input", function () { data.discount = (disc.value === "" ? 0 : Number(disc.value)); saveState(); updateTot(); });
    body.appendChild(fieldRow("تخفیف کل", disc));
    var desc = inp(data.desc, "توضیح فاکتور");
    desc.addEventListener("input", function () { data.desc = desc.value; saveState(); });
    body.appendChild(fieldRow("توضیح", desc));

    body.appendChild(h("div", "font-size:12px;font-weight:700;color:#111827;margin:14px 0 6px 0", "ردیف‌های فاکتور"));
    var tableBox = h("div");
    body.appendChild(tableBox);
    var cols = [
      { key: "productId", label: "شناسه کالا", flex: 1.2 },
      { key: "title", label: "نام کالا", flex: 1.6 },
      { key: "count", label: "تعداد", type: "num", flex: 0.8 },
      { key: "unitPrice", label: "قیمت واحد", type: "num", flex: 1.2 },
      { key: "discount", label: "تخفیف", type: "num", flex: 0.9 },
      { key: "tax", label: "مالیات٪", type: "num", flex: 0.7 }
    ];
    var totalsLine = h("div", "font-size:13px;color:#111827;font-weight:700;margin:10px 0");
    function updateTot() {
      var t = computeTotals(data.items, data.discount);
      totalsLine.textContent = "جمع اقلام: " + fmtP(t.sub) + " — مالیات: " + fmtP(t.taxAmount) + " — تخفیف کل: " + fmtP(Number(data.discount) || 0) + " — جمع نهایی: " + fmtP(t.total) + " تومان";
    }
    itemsTable(tableBox, data.items, cols, updateTot);
    body.appendChild(totalsLine);
    updateTot();
  }

  function buildStoreEditor(body, data, saveState) {
    var renderItems = null; /* بعداً مقداردهی می‌شود */
    var kindSel = sel([["ENTER", "ورود کالا"], ["EXIT", "خروج کالا"], ["ENTER_BACK", "برگشت ورود"], ["EXIT_BACK", "برگشت خروج"]], data.kind);
    kindSel.addEventListener("change", function () {
      data.kind = kindSel.value;
      data.invoiceId = "";
      data.invoiceNumber = "";
      invInfo.textContent = "فاکتور مبنا انتخاب نشده";
      saveState();
      if (renderItems) renderItems();
    });
    body.appendChild(fieldRow("نوع سند", kindSel));

    /* انتخاب فاکتور باز مبنای سند */
    var invWrap = h("div", "display:flex;gap:8px;align-items:center;margin:0 0 8px 0");
    var invSel = sel([["", "— انتخاب فاکتور —"]], "", "flex:1;min-width:0;padding:7px 9px;border:1px solid #d1d5db;border-radius:8px;font-size:13px;background:#fff");
    var invBtn = h("button", BTN, "نمایش فاکتورهای باز");
    invBtn.type = "button";
    var invInfo = h("span", "font-size:11px;color:#6b7280;flex:none", data.invoiceNumber ? ("فاکتور شماره " + data.invoiceNumber) : "فاکتور مبنا انتخاب نشده");
    var INVOICE_KIND_FOR_DOC = { ENTER: "BUY", EXIT: "SELL", ENTER_BACK: "BUY_BACK", EXIT_BACK: "SELL_BACK" };
    invBtn.addEventListener("click", function () {
      var V = window.ZenVoice;
      if (!V || !V.runToolNow) { toast("ماژول فرمان بارگیری نشده است"); return; }
      invBtn.disabled = true;
      invBtn.textContent = "در حال دریافت…";
      V.runToolNow("list_open_invoices", { kind: INVOICE_KIND_FOR_DOC[String(data.kind)] || "SELL" }).then(function (res) {
        invBtn.disabled = false;
        invBtn.textContent = "نمایش فاکتورهای باز";
        while (invSel.options.length > 1) invSel.remove(1);
        if (!res || !res.ok || !(res.invoices || []).length) {
          toast((res && res.message) || "فاکتوری برای این نوع سند یافت نشد");
          return;
        }
        res.invoices.forEach(function (iv) {
          var o = doc.createElement("option");
          o.value = String(iv.id || "");
          o.textContent = "شماره " + (iv.number != null ? iv.number : "—") + " — " + (iv.date || "") + " — " + fmtP(iv.total) + " تومان";
          o.setAttribute("data-idx", String(invSel.options.length));
          o.__inv = iv;
          invSel.appendChild(o);
        });
        toast(res.count + " فاکتور یافت شد");
      }).catch(function (e) {
        /* بدون catch، دکمه با متن «در حال دریافت…» قفل می‌ماند */
        invBtn.disabled = false;
        invBtn.textContent = "نمایش فاکتورهای باز";
        toast("دریافت فاکتورهای باز ناموفق بود: " + ((e && e.message) || e));
      });
    });
    invSel.addEventListener("change", function () {
      var o = invSel.options[invSel.selectedIndex];
      var iv = o && o.__inv;
      if (!iv) return;
      data.invoiceId = String(iv.id || "");
      data.invoiceNumber = iv.number != null ? String(iv.number) : "";
      data.personId = String(iv.personId || "");
      data.desc = "سند انبار بر اساس فاکتور شماره " + data.invoiceNumber;
      data.items = (iv.items || []).map(function (b) {
        return { productId: String(b.productId || ""), title: String(b.title || ""), count: Number(b.count) || 1 };
      });
      if (!data.items.length) data.items = [{ productId: "", title: "", count: 1 }];
      invInfo.textContent = "فاکتور شماره " + data.invoiceNumber + " (" + data.items.length + " ردیف)";
      saveState();
      if (renderItems) renderItems();
      toast("ردیف‌ها از فاکتور شماره " + data.invoiceNumber + " پر شد — قابل ویرایش");
    });
    invWrap.appendChild(invSel);
    invWrap.appendChild(invBtn);
    body.appendChild(invWrap);
    body.appendChild(invInfo);

    var storeId = inp(data.storeId, "خالی = انبار پیش‌فرض");
    storeId.addEventListener("input", function () { data.storeId = storeId.value.trim(); saveState(); });
    body.appendChild(fieldRow("انبار", storeId));
    var dateS = inp(data.date, "۱۴۰۴/۰۱/۰۱");
    dateS.addEventListener("input", function () { data.date = dateS.value.trim(); saveState(); });
    body.appendChild(fieldRow("تاریخ", dateS));
    var descS = inp(data.desc, "توضیح سند");
    descS.addEventListener("input", function () { data.desc = descS.value; saveState(); });
    body.appendChild(fieldRow("توضیح", descS));

    body.appendChild(h("div", "font-size:12px;font-weight:700;color:#111827;margin:14px 0 6px 0", "ردیف‌های سند انبار"));
    var tableBox = h("div");
    body.appendChild(tableBox);
    var cols = [
      { key: "productId", label: "شناسه کالا", flex: 1.2 },
      { key: "title", label: "نام کالا", flex: 2 },
      { key: "count", label: "مقدار", type: "num", flex: 0.9 }
    ];
    itemsTable(tableBox, data.items, cols, null);
    renderItems = function () {
      while (tableBox.firstChild) tableBox.removeChild(tableBox.firstChild);
      itemsTable(tableBox, data.items, cols, null);
    };
  }

  window.zenOpenDraftEditor = function (id) {
    var V = window.ZenVoice;
    if (!V || !V.Pending || !V.Pending.get) { toast("ماژول فرمان بارگیری نشده است — صفحه را بروزرسانی کنید"); return; }
    var d = V.Pending.get(id);
    if (!d || !d.data) { toast("پیش‌نویس یافت نشد یا قبلاً ثبت/لغو شده است"); return; }
    /* نسخهٔ کاری — با ذخیره اعمال می‌شود */
    var data = JSON.parse(JSON.stringify(d.data));
    if (!Array.isArray(data.items) || !data.items.length) data.items = [{ productId: "", title: "", count: 1, unitPrice: 0, discount: 0, tax: 0 }];

    var sheet = openSheet("ویرایش دستی پیش‌نویس — " + (d.title || ""), function (body, foot) {
      var kind = String(d.kind || "");
      if (kind === "invoice") buildInvoiceEditor(body, data, function () {});
      else if (kind === "store") {
        buildStoreEditor(body, data, function () {});
      } else if (kind === "price") {
        var np = num(data.newPrice);
        np.addEventListener("input", function () { data.newPrice = (np.value === "" ? null : Number(np.value)); });
        body.appendChild(fieldRow("قیمت جدید", np));
        body.appendChild(h("div", "font-size:12px;color:#6b7280", "کالا: " + (data.productName || data.productId || "—")));
      } else if (kind === "create-product") {
        var nameI = inp(data.name, "نام کالا/خدمت");
        nameI.addEventListener("input", function () { data.name = nameI.value; });
        body.appendChild(fieldRow("نام", nameI));
        var kindI = sel([["product", "کالا"], ["service", "خدمت"]], data.kind || "product");
        kindI.addEventListener("change", function () { data.kind = kindI.value; });
        body.appendChild(fieldRow("نوع", kindI));
        var sp = num(data.sellPrice);
        sp.addEventListener("input", function () { data.sellPrice = (sp.value === "" ? 0 : Number(sp.value)); });
        body.appendChild(fieldRow("قیمت فروش", sp));
        var bp = num(data.buyPrice);
        bp.addEventListener("input", function () { data.buyPrice = (bp.value === "" ? 0 : Number(bp.value)); });
        body.appendChild(fieldRow("قیمت خرید", bp));
        var un = inp(data.unitName || "عدد");
        un.addEventListener("input", function () { data.unitName = un.value.trim(); });
        body.appendChild(fieldRow("واحد", un));
        var ser = inp(data.serial);
        ser.addEventListener("input", function () { data.serial = ser.value.trim(); });
        body.appendChild(fieldRow("کد", ser));
        var bar = inp(data.barcode);
        bar.addEventListener("input", function () { data.barcode = bar.value.trim(); });
        body.appendChild(fieldRow("بارکد", bar));
        var ma = num(data.minAmount);
        ma.addEventListener("input", function () { data.minAmount = (ma.value === "" ? null : Number(ma.value)); });
        body.appendChild(fieldRow("حد هشدار", ma));
        var de = inp(data.desc);
        de.addEventListener("input", function () { data.desc = de.value; });
        body.appendChild(fieldRow("توضیح", de));
      } else if (kind === "create-person") {
        var nm = inp(data.name, "نام شخص یا شرکت");
        nm.addEventListener("input", function () { data.name = nm.value; });
        body.appendChild(fieldRow("نام", nm));
        var ty = sel([["حقیقی", "حقیقی"], ["حقوقی", "حقوقی"]], data.type || "حقیقی");
        ty.addEventListener("change", function () { data.type = ty.value; });
        body.appendChild(fieldRow("نوع", ty));
        var cd = inp(data.code);
        cd.addEventListener("input", function () { data.code = cd.value.trim(); });
        body.appendChild(fieldRow("کد", cd));
        var mo = inp(data.mobile);
        mo.addEventListener("input", function () { data.mobile = mo.value.trim(); });
        body.appendChild(fieldRow("موبایل", mo));
        var te = inp(data.tel);
        te.addEventListener("input", function () { data.tel = te.value.trim(); });
        body.appendChild(fieldRow("تلفن", te));
        var de2 = inp(data.desc);
        de2.addEventListener("input", function () { data.desc = de2.value; });
        body.appendChild(fieldRow("توضیح", de2));
      } else {
        body.appendChild(h("div", "font-size:13px;color:#6b7280", "این پیش‌نویس فیلد قابل ویرایش ندارد"));
      }
      sheetButton(foot, "ذخیره ویرایش", true, function () {
        var res = V.Pending.update(id, { data: data });
        if (res && res.ok) { toast("ویرایش ذخیره شد — کارت پیش‌نویس به‌روزرسانی شد"); closeSheet(); }
        else toast((res && res.message) || "ذخیرهٔ ویرایش ناموفق بود");
      });
      sheetButton(foot, "بستن بدون ذخیره", false, closeSheet);
    }, { wide: (String(d.kind) === "invoice" || String(d.kind) === "store") });
  };

  /* ============================================================
     ۲) پنجرهٔ یکپارچهٔ تنظیمات — تنها پنجرهٔ تنظیمات برنامه، تب‌بندی‌شده
     ============================================================ */
  window.zenOpenSettings = function (startTab) {
    var V = window.ZenVoice;
    var Z = window.ZenAI;
    if (!V && !Z) { toast("ماژول‌های تنظیمات بارگیری نشده‌اند"); return; }

    var TABS = [
      ["general", "عمومی و فروش/انبار"],
      ["voice", "فرمان صوتی"],
      ["ai", "هوش مصنوعی و اسکن"],
      ["users", "کاربران"],
      ["cx", "شخصی‌سازی"],
      ["backup", "پشتیبان‌گیری و بازیابی"],
      ["password", "تغییر رمز عبور"],
      ["history", "تاریخچه عملیات"]
    ];
    var sheet = openSheet("تنظیمات", function (body, foot) {
      body.appendChild(h("div", "font-size:11px;color:#6b7280;margin:0 0 10px 0", "تنها ورودی تنظیمات برنامه همین پنجره است — هر بخش یک تب دارد"));
      var tabBar = h("div", "display:flex;gap:6px;margin:0 0 14px 0;flex-wrap:wrap");
      var content = h("div");
      body.appendChild(tabBar);
      body.appendChild(content);

      function tabBtn(key, label) {
        var b = h("button", BTN, label);
        b.type = "button";
        b.addEventListener("click", function () { render(key); });
        return b;
      }
      TABS.forEach(function (t) { tabBar.appendChild(tabBtn(t[0], t[1])); });
      var activeBtns = Array.prototype.slice.call(tabBar.children);

      function markActive(key) {
        activeBtns.forEach(function (b, i) {
          b.style.background = (TABS[i][0] === key) ? "#2563eb" : "#f3f4f6";
          b.style.color = (TABS[i][0] === key) ? "#fff" : "#111827";
          b.style.border = (TABS[i][0] === key) ? "none" : "1px solid #d1d5db";
        });
      }

      /* --- تب عمومی و فروش/انبار --- */
      function renderGeneral() {
        while (content.firstChild) content.removeChild(content.firstChild);
        /* گارد هر تب — باز شدن پنجره با فقط ZenAI نباید روی undefined کرش کند */
        if (!V || !V.getPrefs) { content.appendChild(h("div", "font-size:13px;color:#dc2626", "ماژول فرمان صوتی بارگیری نشده است — صفحه را بروزرسانی کنید")); return; }
        var p = V.getPrefs();
        content.appendChild(h("div", "font-size:12px;color:#6b7280;margin:0 0 10px 0", "این تنظیمات روی ثبت فاکتور و سند انبار (صوتی و متنی) اعمال می‌شود"));
        content.appendChild(switchRow(
          "اجازهٔ فروش کالای فاقد موجودی",
          "روشن = رفتار فعلی برنامه (فروش هر مقدار). خاموش = فروش فقط بر اساس موجودی هر کالا مجاز است و از فروش بیش از موجودی جلوگیری می‌شود.",
          p.sellWithoutStock,
          function (v) { V.updatePrefs({ sellWithoutStock: v }); toast(v ? "اجازهٔ فروش بدون موجودی فعال شد" : "فروش فقط بر اساس موجودی مجاز شد"); }
        ));
        content.appendChild(switchRow(
          "سند انبار خودکار پس از فاکتور",
          "روشن = پس از ثبت فاکتور خرید، سند ورود کالا و پس از فاکتور فروش، سند خروج کالا به‌صورت خودکار بر اساس همان فاکتور ثبت می‌شود.",
          p.autoStoreDocs,
          function (v) { V.updatePrefs({ autoStoreDocs: v }); toast(v ? "سند انبار خودکار فعال شد" : "سند انبار خودکار خاموش شد"); }
        ));
      }

      /* --- تب فرمان صوتی --- */
      function renderVoice() {
        while (content.firstChild) content.removeChild(content.firstChild);
        if (!V || !V.getSettings) { content.appendChild(h("div", "font-size:13px;color:#dc2626", "ماژول فرمان صوتی بارگیری نشده است — صفحه را بروزرسانی کنید")); return; }
        var s = V.getSettings();
        var methodSel = sel([
          ["GEMINI_AUDIO_HTTP", "ضبط و ارسال به مدل — بالاترین دقت برای فارسی"],
          ["DEVICE_SPEECH_RECOGNIZER", "تبدیل گفتار روی خود گوشی"]
        ], s.method);
        methodSel.addEventListener("change", function () { V.updateSettings({ method: methodSel.value }); toast("روش ضبط ذخیره شد"); });
        content.appendChild(fieldRow("روش دریافت صدا", methodSel));
        var sec = num(s.maxSeconds || 35);
        sec.addEventListener("change", function () { V.updateSettings({ maxSeconds: Number(sec.value) || 35 }); toast("سقف ضبط ذخیره شد"); });
        content.appendChild(fieldRow("سقف ضبط (ثانیه)", sec));
        var cmSel = sel([
          ["PREVIEW_BEFORE_COMMIT", "پیش‌نمایش و تایید قبل از ثبت (پیشنهادی)"],
          ["AUTO_COMMIT", "ثبت مستقیم بدون تایید"]
        ], s.commitMode);
        cmSel.addEventListener("change", function () { V.updateSettings({ commitMode: cmSel.value }); toast("حالت تایید ذخیره شد"); });
        content.appendChild(fieldRow("حالت ثبت", cmSel));
        var scSel = sel([
          ["ALL", "همه عملیات مجاز"],
          ["READ_ONLY", "فقط استعلام و گزارش"],
          ["INVOICES_ONLY", "فقط فاکتور فروش/خرید"],
          ["STORE_PRICE_ONLY", "فقط انبار و قیمت"]
        ], s.taskScope);
        scSel.addEventListener("change", function () { V.updateSettings({ taskScope: scSel.value }); toast("محدودهٔ مجاز ذخیره شد"); });
        content.appendChild(fieldRow("محدودهٔ مجاز", scSel));
        var clr = h("button", BTN, "پاک‌سازی حافظهٔ مکالمه");
        clr.type = "button";
        clr.addEventListener("click", function () {
          if (V.clearConversationMemory) { V.clearConversationMemory(); toast("حافظهٔ مکالمه پاک شد"); }
        });
        content.appendChild(fieldRow("حافظهٔ گفتگو", clr));
      }

      /* --- تب هوش مصنوعی و اسکن --- */
      function renderAi() {
        while (content.firstChild) content.removeChild(content.firstChild);
        if (!Z) { content.appendChild(h("div", "font-size:13px;color:#6b7280", "ماژول هوش مصنوعی بارگیری نشده است")); return; }
        var st = Z.getState();
        var keyRow = h("div", "display:flex;gap:8px;align-items:center;margin:0 0 10px 0");
        keyRow.appendChild(h("span", "width:104px;flex:none;font-size:12px;color:#6b7280", "کلید API"));
        keyRow.appendChild(h("span", "flex:1;font-size:13px;color:" + (st.hasKey ? "#059669" : "#dc2626"), st.hasKey ? "ثبت شده (ذخیرهٔ امن — نمایش داده نمی‌شود)" : "ثبت نشده"));
        var setK = h("button", BTN, st.hasKey ? "تغییر کلید" : "ثبت کلید");
        setK.type = "button";
        setK.addEventListener("click", function () {
          var k = window.prompt("کلید API هوش مصنوعی را وارد کنید (Gemini):", "");
          if (k && k.trim()) {
            var p = null;
            try { p = Z.setKey(k.trim()); } catch (e) { p = null; }
            Promise.resolve(p).then(function () { renderAi(); toast("کلید ذخیره شد"); }).catch(function () { toast("ذخیرهٔ کلید ناموفق بود"); });
          }
        });
        keyRow.appendChild(setK);
        if (st.hasKey) {
          var delK = h("button", BTN, "حذف");
          delK.type = "button";
          delK.addEventListener("click", function () {
            var p = null;
            try { p = Z.clearKey(); } catch (e) { p = null; }
            Promise.resolve(p).then(function () { renderAi(); toast("کلید حذف شد"); }).catch(function () {});
          });
          keyRow.appendChild(delK);
        }
        content.appendChild(keyRow);

        var modeSel = sel([["DIRECT", "اتصال مستقیم"], ["PROXY", "از طریق پروکسی"]], st.mode || "DIRECT");
        modeSel.addEventListener("change", function () { Z.setMode(modeSel.value); toast("حالت اتصال ذخیره شد"); });
        content.appendChild(fieldRow("حالت اتصال", modeSel));
        var px = inp(st.proxyUrl || "", "آدرس پروکسی");
        px.dir = "ltr";
        px.addEventListener("change", function () { Z.setProxyUrl(px.value.trim()); toast("آدرس پروکسی ذخیره شد"); });
        content.appendChild(fieldRow("پروکسی", px));

        var modelSel = sel((st.list || []).map(function (m) { return [m.id, m.id]; }), st.model, INP + ";direction:ltr;text-align:left");
        modelSel.addEventListener("change", function () { Z.setSelectedModel(modelSel.value); toast("مدل ذخیره شد"); });
        content.appendChild(fieldRow("مدل", modelSel));
        var btnRow = h("div", "display:flex;gap:8px;margin:0 0 10px 0");
        var refM = h("button", BTN, "بروزرسانی فهرست مدل‌ها");
        refM.type = "button";
        refM.addEventListener("click", function () {
          refM.disabled = true;
          var p = null;
          try { p = Z.refreshAvailableModelsFromApi(); } catch (e) { p = null; }
          Promise.resolve(p).then(function () { refM.disabled = false; renderAi(); }).catch(function () { refM.disabled = false; renderAi(); });
        });
        var testBtn = h("button", BTN_P, "تست ارتباط");
        testBtn.type = "button";
        var testLine = h("div", "font-size:12px;color:#6b7280;margin:0 0 10px 0", st.test && st.test.status ? ("آخرین تست: " + (st.test.message || st.test.status) + (st.test.latencyMs ? (" — " + st.test.latencyMs + "ms") : "")) : "تست انجام نشده");
        testBtn.addEventListener("click", function () {
          testBtn.disabled = true;
          testLine.textContent = "در حال تست…";
          var p = null;
          try { p = Z.testConnection(st.model); } catch (e) { p = null; }
          Promise.resolve(p).then(function (r) {
            testBtn.disabled = false;
            testLine.textContent = (r && r.ok) ? ("ارتباط موفق — مدل " + st.model + (r.latencyMs ? (" — " + r.latencyMs + "ms") : "")) : ("ارتباط ناموفق: " + ((r && r.message) || "نامشخص"));
          }).catch(function (e) {
            testBtn.disabled = false;
            testLine.textContent = "ارتباط ناموفق: " + ((e && e.message) || "نامشخص");
          });
        });
        btnRow.appendChild(refM);
        btnRow.appendChild(testBtn);
        content.appendChild(btnRow);
        content.appendChild(testLine);

        var adv = h("button", BTN, "تنظیمات پیشرفتهٔ موتور اسکن");
        adv.type = "button";
        adv.addEventListener("click", function () {
          if (typeof window.zenOpenScanEngineSettings === "function") { closeSheet(); window.zenOpenScanEngineSettings(); }
          else toast("موتور اسکن بارگیری نشده است");
        });
        content.appendChild(adv);
      }

      /* --- تب‌های صفحه‌های خود برنامه: کاربران، پشتیبان‌گیری، تغییر رمز، تاریخچه --- */
      function openHostPage(label) {
        var aside = doc.querySelector("aside");
        var target = null;
        if (aside) {
          var list = aside.querySelectorAll("button,a");
          for (var i = 0; i < list.length; i++) {
            var t = (list[i].textContent || "").replace(/\s+/g, " ").trim();
            if (t === label) { target = list[i]; break; }
          }
        }
        if (!target) { toast("صفحهٔ «" + label + "» در برنامه یافت نشد"); return; }
        closeSheet();
        try { target.click(); } catch (e) { toast("بازکردن صفحهٔ «" + label + "» ناموفق بود"); }
      }
      function renderHostTab(label, desc) {
        while (content.firstChild) content.removeChild(content.firstChild);
        content.appendChild(h("div", "font-size:13px;color:#374151;line-height:1.9;margin:0 0 12px 0", desc));
        var b = h("button", BTN_P, "باز کردن صفحهٔ «" + label + "»");
        b.type = "button";
        b.addEventListener("click", function () { openHostPage(label); });
        content.appendChild(b);
        content.appendChild(h("div", "font-size:11px;color:#6b7280;margin:10px 0 0 0", "این بخش صفحهٔ خود برنامه است؛ پس از باز شدن، همهٔ امکانات آن صفحه در دسترس خواهد بود."));
      }

      /* --- تب شخصی‌سازی — همان پنل کامل ادمین، درون همین تب --- */
      function renderCx() {
        while (content.firstChild) content.removeChild(content.firstChild);
        content.appendChild(h("div", "font-size:12px;color:#6b7280;margin:0 0 10px 0", "ظاهر، نام بخش‌ها، ستون‌ها و نوار پایین — پس از ذخیره برای همهٔ کاربران اعمال می‌شود"));
        if (typeof window.zenBuildCxPanel === "function") {
          try { window.zenBuildCxPanel(content); return; } catch (e) {}
        }
        renderHostTab("شخصی‌سازی", "پنل شخصی‌سازی بارگیری نشده است — می‌توانید صفحهٔ اصلی آن را باز کنید.");
      }

      function render(key) {
        markActive(key);
        if (key === "general") renderGeneral();
        else if (key === "voice") renderVoice();
        else if (key === "ai") renderAi();
        else if (key === "cx") renderCx();
        else if (key === "users") renderHostTab("کاربران", "مدیریت کاربران برنامه: افزودن کاربر، تعیین نقش و سطح دسترسی هر بخش، ویرایش یا حذف کاربر.");
        else if (key === "backup") {
          if (typeof window.zenBakMount === "function") {
            while (content.firstChild) content.removeChild(content.firstChild);
            window.zenBakMount(content);
          } else {
            renderHostTab("پشتیبان‌گیری و بازیابی", "تهیهٔ نسخهٔ پشتیبان از دیتابیس و بازیابی اطلاعات در زمان نیاز.");
          }
        }
        else if (key === "password") renderHostTab("تغییر رمز عبور", "تغییر رمز ورود کاربر جاری برای حفظ امنیت حساب.");
        else if (key === "history") renderHostTab("تاریخچه عملیات", "مشاهدهٔ گردش عملیات: ثبت، ویرایش و حذف اسناد به تفکیک کاربر و زمان.");
      }
      var start = "general";
      for (var i = 0; i < TABS.length; i++) if (TABS[i][0] === startTab) start = startTab;
      render(start);
    }, { wide: true });
  };
})();
