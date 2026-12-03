/* ============================================================
   Zenbalance — سیستم دو طرح رابط کاربری (کلاسیک / مدرن)
   - انتخاب کاربر در localStorage با کلید zen_ui_mode ذخیره می‌شود
   - طرح مدرن = کلاس zen-modern روی تگ html
   - دکمه دسترسی سریع در نوار بالا + برگه انتخاب در اولین اجرا
   ============================================================ */
(function () {
  "use strict";

  var KEY = "zen_ui_mode";
  var THEME_COLOR = { classic: "#131428", modern: "#f4f6f9" };
  var cur = null; // حالت فعلی (null یعنی هنوز انتخاب نشده)

  function storageGet() {
    try {
      var v = localStorage.getItem(KEY);
      return v === "modern" || v === "classic" ? v : null;
    } catch (e) { return null; }
  }
  function storageSet(v) {
    try { localStorage.setItem(KEY, v); } catch (e) {}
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
    refreshHeaderBtn();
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
      refreshHeaderBtn();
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
    /* نزدیک به دکمه، بدون خروج از صفحه */
    var left = Math.min(r.left, window.innerWidth - 260);
    pop.style.left = Math.max(8, left) + "px";
    var t = document.createElement("div");
    t.className = "zen-ui-pop-title";
    t.textContent = "طرح رابط کاربری";
    pop.appendChild(t);
    var mode = getMode();
    pop.appendChild(optionButton("modern", "طرح مدرن (جدید)", "روشن، مینیمال و کاربردی", mode === "modern"));
    pop.appendChild(optionButton("classic", "طرح کلاسیک (فعلی)", "سرمه‌ای و طلایی", mode === "classic"));
    /* گزینه‌ها با onPick پیش‌فرضِ optionButton کار می‌کنند */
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

  function refreshHeaderBtn() {
    if (!headerBtn) return;
    /* وضعیت فعال در منوی بازشو هنگام باز شدن خوانده می‌شود؛ اینجا فقط جهت آینده */
  }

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

    /* برگه انتخاب اولین اجرا — فقط وقتی هنوز انتخابی ثبت نشده */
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
      /* بستن بدون انتخاب = ادامه با طرح کلاسیک و عدم نمایش مجدد */
      ov.remove();
      setMode("classic", true);
    });
    document.body.appendChild(ov);
  }

  /* ============================================================
     پوسته موبایل «طرح مدرن»: نوار ناوبری پایین + دکمه اقدام سریع
     + برگه «بیشتر» (منوی کامل جستجودار). در طرح کلاسیک هیچ‌کدام
     از این‌ها نمایش داده نمی‌شوند (کنترل با CSS و کلاس zen-modern).
     ============================================================ */

  var QUICK_TITLES = ["فاکتور فروش", "فاکتور خرید", "ثبت سریع", "اشخاص", "کالاها"];
  var MENU_GROUP_TITLES = ["تعاریف", "محصولات", "انبارداری", "فاکتورها", "امور مالی", "اسناد", "گزارشات و دفاتر", "امکانات", "پشتیبانی"];
  var NAV = [
    { key: "dash",  label: "داشبورد", tab: "داشبورد", quick: null },
    { key: "sales", label: "فروش",    tab: "فاکتورهای فروش و خدمات", quick: "فاکتور فروش" },
    { key: "buy",   label: "خرید",    tab: "فاکتورهای خرید", quick: "فاکتور خرید" },
    { key: "goods", label: "کالاها",  tab: "کالاها", quick: "کالاها" },
    { key: "more",  label: "بیشتر",   tab: null, quick: null }
  ];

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
  function navigate(target) {
    /* ترجیح: تب باز موجود → دکمه سریع هدر → آیتم منوی کناری */
    var tb = target.tab && tabBtnByTitle(target.tab);
    if (tb) { tb.click(); return true; }
    var qb = target.quick && headerBtnByTitle(target.quick);
    if (qb) { qb.click(); return true; }
    var ab = (target.tab || target.quick) && asideBtnByTitle(target.tab || target.quick);
    if (ab) { ab.click(); return true; }
    if (target.key === "dash") {
      ab = asideBtnByTitle("داشبورد");
      if (ab) { ab.click(); return true; }
    }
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
    plus: [function () { return svgIcon(["M5 12h14", "M12 5v14"]); }],
    search: [function () { return svgIcon([], [{ tag: "circle", cx: "11", cy: "11", r: "7" }, { tag: "path", d: "m20 20-3.2-3.2" }]); }],
    close: [function () { return svgIcon(["M18 6 6 18", "m6 6 12 12"]); }]
  };

  /* ---------- نوار ناوبری پایین ---------- */
  var bottomNav = null;
  function ensureBottomNav() {
    if (!document.body) return;
    var loggedIn = !!document.querySelector("header");
    if (!loggedIn) {
      if (bottomNav && bottomNav.isConnected) bottomNav.remove();
      var f = document.getElementById("zen-fab");
      if (f && f.isConnected) f.remove();
      bottomNav = null;
      return;
    }
    if (!bottomNav || !bottomNav.isConnected) {
      bottomNav = document.createElement("nav");
      bottomNav.id = "zen-bottom-nav";
      bottomNav.setAttribute("aria-label", "ناوبری اصلی");
      NAV.forEach(function (item) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "zen-nav-item";
        b.setAttribute("data-tab", item.tab || "");
        b.appendChild(svgIcon(ICONS[item.key][0]()));
        var s = document.createElement("span");
        s.textContent = item.label;
        b.appendChild(s);
        b.addEventListener("click", function () {
          if (item.key === "more") { openMenuSheet(); return; }
          navigate(item);
        });
        bottomNav.appendChild(b);
      });
      document.body.appendChild(bottomNav);
    }
    /* دکمه اقدام سریع */
    var fab = document.getElementById("zen-fab");
    if (!fab || !fab.isConnected) {
      fab = document.createElement("button");
      fab.type = "button";
      fab.id = "zen-fab";
      fab.title = "اقدام سریع";
      fab.setAttribute("aria-label", "اقدام سریع");
      fab.appendChild(svgIcon(ICONS.plus[0](), []));
      fab.addEventListener("click", function (e) { e.stopPropagation(); openQuickSheet(); });
      document.body.appendChild(fab);
    }
    syncNavActive();
  }

  function syncNavActive() {
    if (!bottomNav) return;
    var act = document.querySelector("[class*=rounded-t-lg].bg-background");
    var t = act ? act.textContent.trim() : "";
    var matched = false;
    Array.from(bottomNav.children).forEach(function (it) {
      var key = it.getAttribute("data-tab") || "";
      var on = !!key && key === t;
      it.classList.toggle("zen-nav-active", on);
      if (on) matched = true;
    });
    var more = bottomNav.querySelector('[data-tab=""]');
    if (more) more.classList.toggle("zen-nav-active", !matched);
  }

  /* ---------- برگه‌ها (منو / اقدام سریع) ---------- */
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
    x.appendChild(svgIcon(ICONS.close[0]()));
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

  function menuItemRow(text, hint, onClick) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "zen-ui-menu-item";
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

  function extractAsideMenu() {
    var aside = document.querySelector("aside");
    if (!aside) return null;
    var groups = [];
    var cur = null;
    Array.prototype.slice.call(aside.querySelectorAll("button,a")).forEach(function (b) {
      var t = (b.textContent || "").trim().replace(/\s+/g, " ");
      if (!t) return;
      if (MENU_GROUP_TITLES.indexOf(t) >= 0) {
        if (cur && cur.items.length) groups.push(cur);
        cur = { title: t, items: [] };
      } else if (t !== "داشبورد") {
        if (!cur) { cur = { title: "سایر", items: [] }; groups.push(cur); }
        var dup = cur.items.some(function (it) { return it.t === t; });
        if (!dup) cur.items.push({ t: t, el: b });
      }
    });
    if (cur && cur.items.length) groups.push(cur);
    return groups.length ? groups : null;
  }

  function openMenuSheet() {
    var ui = buildSheet("منوی برنامه", true);
    var listWrap = ui.listWrap;

    /* تب‌های باز */
    var tabs = Array.prototype.slice.call(document.querySelectorAll("[class*=rounded-t-lg]"))
      .map(function (t) { return { t: t.textContent.trim(), el: t }; });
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

    /* گروه‌های منو (خوانده‌شده از منوی واقعی برنامه) */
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

    /* پانوشت: تغییر طرح */
    var foot = document.createElement("div");
    foot.className = "zen-ui-menu-group zen-ui-menu-foot";
    var ft = document.createElement("div");
    ft.className = "zen-ui-menu-group-title";
    ft.textContent = "نمایش و طرح";
    foot.appendChild(ft);
    foot.appendChild(menuItemRow("تغییر طرح رابط کاربری", getMode() === "modern" ? "طرح فعلی: مدرن" : "طرح فعلی: کلاسیک", function () {
      window.zenToggleUIMode();
    }));
    listWrap.appendChild(foot);

    /* جستجو */
    if (ui.search) {
      ui.search.addEventListener("input", function () {
        var q = ui.search.value.trim();
        Array.prototype.slice.call(listWrap.querySelectorAll(".zen-ui-menu-group")).forEach(function (sec) {
          var hay = sec.getAttribute("data-search") || "";
          var isFoot = sec.className.indexOf("zen-ui-menu-foot") >= 0;
          sec.style.display = (!q || isFoot || hay.indexOf(q) >= 0) ? "" : "none";
        });
      });
    }

    document.body.appendChild(ui.ov);
    if (ui.search) setTimeout(function () { try { ui.search.focus(); } catch (e) {} }, 60);
  }

  function openQuickSheet() {
    var ui = buildSheet("اقدام سریع", false);
    var defs = [
      { t: "فاکتور فروش", h: "فروش و خدمات" },
      { t: "فاکتور خرید", h: "خرید" },
      { t: "ثبت سریع", h: "ثبت سریع فاکتور فروش" },
      { t: "اشخاص", h: "تعاریف" },
      { t: "کالاها", h: "محصولات" }
    ];
    defs.forEach(function (d) {
      ui.listWrap.appendChild(menuItemRow(d.t, d.h, function () {
        var qb = headerBtnByTitle(d.t);
        if (qb) { qb.click(); return; }
        var ab = asideBtnByTitle(d.t);
        if (ab) ab.click();
      }));
    });
    document.body.appendChild(ui.ov);
  }

  /* ---------- هدر سبک: پنهان‌سازی عناصر اضافی (فقط مدرن) ---------- */
  function slimHeader() {
    var h = document.querySelector("header");
    if (!h) return;
    var btns = h.querySelectorAll("button");
    Array.prototype.slice.call(btns).forEach(function (b) {
      var t = b.title || b.textContent.trim();
      if (QUICK_TITLES.indexOf(t) >= 0) b.classList.add("zen-hide-ui");
    });
    /* همبرگر: اولین دکمه بدون متن و عنوان */
    var first = h.querySelector("button");
    if (first && !first.textContent.trim() && !(first.title || first.getAttribute("aria-label"))) {
      first.classList.add("zen-hide-ui");
    }
    /* ردیف تب‌های افقی */
    var tabRow = h.querySelector("[class*=overflow-x-auto]");
    if (tabRow) tabRow.classList.add("zen-hide-ui");
  }

  /* ---------- سلسله‌مراتب داشبورد: کارت‌های شاخص ---------- */
  function restyleDashboard() {
    if (!document.documentElement.classList.contains("zen-modern")) return;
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
  }

  /* ---------- ناظر DOM: ورود به برنامه → تزریق دکمه ---------- */
  var mo = new MutationObserver(function () {
    ensureHeaderButton();
    slimHeader();
    ensureBottomNav();
    restyleDashboard();
  });
  function start() {
    ensureHeaderButton();
    slimHeader();
    ensureBottomNav();
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
