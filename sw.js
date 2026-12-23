/* Service Worker — Zenbalance (PWA آفلاین) */
const CACHE = "zenbalance-v37";

/* نسخهٔ اسکریپت‌های پوسته — باید با ?v= در index.html یکی باشد */
const V = "?v=37";

/* فایل‌های پوسته برنامه که در نصب اول پیش‌بارگذاری می‌شوند.
   URLها دقیقاً با همان ?v= که index.html درخواست می‌کند ذخیره می‌شوند
   تا اولین بازدید آفلاین هم اسکریپت‌های پوسته را داشته باشد. */
const PRECACHE = [
  "/zenbalance-web/",
  "/zenbalance-web/offline.html",
  "/zenbalance-web/manifest.json",
  "/zenbalance-web/zen-modern.css" + V,
  "/zenbalance-web/zen-link.css" + V,
  "/zenbalance-web/zen-ai.js" + V,
  "/zenbalance-web/zen-ui.js" + V,
  "/zenbalance-web/zen-ppocr.js" + V,
  "/zenbalance-web/zen-scan.js" + V,
  "/zenbalance-web/zen-voice.js" + V,
  "/zenbalance-web/zen-voice-boot.js" + V,
  "/zenbalance-web/zen-voice-web.js" + V,
  "/zenbalance-web/zen-link.js" + V,
  "/zenbalance-web/zen-mdb.js" + V,
  "/zenbalance-web/zen-bak.js" + V,
  "/zenbalance-web/zen-invoice.js" + V,
  "/zenbalance-web/icons/icon-192.png",
  "/zenbalance-web/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      /* نسخهٔ تازه کنترل را گرفت: همهٔ صفحه‌های بازِ همین مبدأ یک بار به
         نسخهٔ تازه هدایت می‌شوند — حتی صفحه‌هایی که با نسخهٔ قدیمیِ گیرکرده
         بار شده بودند و هیچ مکانیزم به‌روزرسانی نداشتند */
      .then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .then((cs) => {
        for (const c of cs) {
          if (c.url && c.url.indexOf(self.location.origin) === 0) {
            try { c.navigate(c.url); } catch (e) {}
          }
        }
      })
  );
});

/* stale-while-revalidate: پاسخ کش فوراً برمی‌گردد و نسخهٔ تازه در پس‌زمینه
   ذخیره می‌شود — برای مدل‌های OCR و آیکون‌ها که حجیم‌اند و به‌روزرسانی
   درجای‌شان قبلاً هرگز به کاربر نمی‌رسد. */
function event_swr(req) {
  return caches.match(req).then(
    (cached) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || net;
    }
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // عملیات ثبت/ویرایش همیشه آنلاین
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // ۱) ناوبری صفحات: اول شبکه، در نبود اینترنت → کش یا صفحه آفلاین
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (!res.ok) return res; // پاسخ خطا کش نمی‌شود
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          return cached || caches.match("/zenbalance-web/offline.html");
        })
    );
    return;
  }

  // ۲) باندل‌های Next.js با هش محتوا — تغییرناپذیر: اول کش
  if (url.pathname.startsWith("/zenbalance-web/_next/static")) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (!res.ok) return res; // پاسخ خطا کش نمی‌شود تا کش مسموم نشود
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
            return res;
          })
      )
    );
    return;
  }

  // ۳) مدل‌های OCR و آیکون‌ها: کش اول + بروزرسانی پس‌زمینه (stale-while-revalidate)
  if (url.pathname.startsWith("/zenbalance-web/icons") || url.pathname.includes("/zenbalance-web/ocr/") || url.pathname.includes("/ppocr/") || /\.(png|jpg|jpeg|svg|webp|woff2?|ttf)$/.test(url.pathname)) {
    event.respondWith(event_swr(req));
    return;
  }

  // ۴) فراخوانی‌های API (GET): اول شبکه؛ آفلاین → آخرین نسخه کش‌شده (مشاهده فقط‌خواندنی)
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          return (
            cached ||
            new Response(JSON.stringify({ error: "آفلاین هستید — ثبت اطلاعات به اینترنت نیاز دارد" }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            })
          );
        })
    );
    return;
  }

  // ۵) سایر درخواست‌ها: شبکه با پشتیبان کش — فقط پاسخ سالم کش می‌شود
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (!res || !res.ok) return res; // ۴۰۴/۵xx کش نمی‌شود تا کش مسموم نشود
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req))
  );
});
