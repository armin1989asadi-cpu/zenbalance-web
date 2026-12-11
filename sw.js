/* Service Worker — Zenbalance (PWA آفلاین) */
const CACHE = "zenbalance-v19";

/* فایل‌های پوسته برنامه که در نصب اول پیش‌بارگذاری می‌شوند */
const PRECACHE = [
  "/",
  "/zenbalance-web/offline.html",
  "/zenbalance-web/manifest.json",
  "/zenbalance-web/zen-modern.css",
  "/zenbalance-web/zen-ai.js",
  "/zenbalance-web/zen-ui.js",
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
  );
});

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

  // ۲) دارایی‌های استاتیک Next.js و آیکون‌ها: اول کش (غیرقابل تغییر)
  if (url.pathname.startsWith("/zenbalance-web/_next/static") || url.pathname.startsWith("/zenbalance-web/icons") || url.pathname.includes("/zenbalance-web/ocr/") || url.pathname.includes("/ppocr/") || /\.(png|jpg|jpeg|svg|webp|woff2?|ttf)$/.test(url.pathname)) {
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

  // ۳) فراخوانی‌های API (GET): اول شبکه؛ آفلاین → آخرین نسخه کش‌شده (مشاهده فقط‌خواندنی)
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

  // ۴) سایر درخواست‌ها: شبکه با پشتیبان کش
  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req))
  );
});
