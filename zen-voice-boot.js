/* ZenVoice boot — نقطهٔ ورود عمومی «فرمان صوتی سریع» (رفع پیام «بارگیری نشده»)
   منوی zen-ui دکمهٔ فرمان صوتی را با window.zenOpenVoice باز می‌کند؛ این ماژول
   همان نام را به‌محض آماده شدن ZenVoice.openVoice منتشر می‌کند تا حتی اگر
   initUi با تاخیر اجرا شود، منو هرگز پیام «ماژول فرمان صوتی بارگیری نشده» ندهد. */
(function (w, d) {
  "use strict";
  var tries = 0;
  var timer = setInterval(function () {
    tries += 1;
    var V = w.ZenVoice;
    if (V && typeof V.openVoice === "function") {
      if (!w.zenOpenVoice) w.zenOpenVoice = V.openVoice;
      clearInterval(timer);
      return;
    }
    if (tries > 250) clearInterval(timer);
  }, 40);
  if (d.addEventListener) {
    d.addEventListener("DOMContentLoaded", function () {
      var V = w.ZenVoice;
      if (V && typeof V.openVoice === "function" && !w.zenOpenVoice) w.zenOpenVoice = V.openVoice;
    });
  }
})(window, document);
