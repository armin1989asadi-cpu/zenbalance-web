/* ZenVoice Web Bridge — شبیه‌سازی پل بومی اندروید در مرورگر
   ============================================================
   در اپ اندروید (WebView) پل واقعی window.AndroidBridge وجود دارد و این
   ماژول با گارد اول بی‌اثر می‌ماند. در نسخهٔ وب، پل ضبط صدا و تشخیص گفتار
   وجود نداشت و دو پیام «پل ضبط صدا فقط در اپ اندروید فعال است» و
   «سرویس تشخیص گفتار دستگاه در دسترس نیست» نمایش داده می‌شد. این ماژول همان
   قرارداد پل بومی را با APIهای استاندارد مرورگر پیاده می‌کند:
   - zenVoiceStartRecording/Stop/Cancel → getUserMedia + AudioContext:
     Float32 → downsmaple خطی به 16kHz → Int16 PCM → base64 → رویداد micPcm
     (خود zen-voice.js هدر WAV ۴۴بایتی را می‌سازد و به مدل می‌فرستد)
   - سطح صدا با micLevel هر ۱۰۰ms برای ویزوالایزر و تایمر
   - zenSpeechStart/Stop/IsAvailable → Web Speech API (Chrome دسکتاپ) با
     fa-IR و نتایج لحظه‌ای؛ در مرورگرهای موبایل که Web Speech ندارند،
     zenSpeechIsAvailable false برمی‌گردد و پیام «سرویس گفتار نصب نیست» با
     پیشنهاد روش «ضبط و ارسال به مدل» نمایش داده می‌شود — که اکنون در وب کار می‌کند.
   قرارداد رویدادها دقیقاً همان zenVoiceBridgeEvent است؛ هیچ تغییری در
   zen-voice.js لازم نیست.
   ============================================================ */
(function (w, d) {
  "use strict";
  /* گارد: در اپ اندروید پل واقعی هست — کاری نکن */
  if (w.AndroidBridge && typeof w.AndroidBridge.zenVoiceStartRecording === "function") return;

  var TARGET_RATE = 16000;
  var HARD_CAP_SECONDS = 65;      /* ایمنی — تایمر اصلی ۳۵ثانیه‌ای در zen-voice.js است */
  var LEVEL_EVERY_MS = 100;

  function emit(ev) {
    try { if (typeof w.zenVoiceBridgeEvent === "function") w.zenVoiceBridgeEvent(ev); } catch (e) {}
  }
  function stopTracks(stream) {
    try {
      var ts = stream && stream.getTracks ? stream.getTracks() : [];
      for (var i = 0; i < ts.length; i++) { try { ts[i].stop(); } catch (e) {} }
    } catch (e) {}
  }

  /* ---------- تبدیل‌های صوت ---------- */
  function floatToInt16(f32) {
    var out = new Int16Array(f32.length);
    for (var i = 0; i < f32.length; i++) {
      var s = f32[i];
      if (s > 1) s = 1; else if (s < -1) s = -1;
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  function downsampleTo16k(f32, rate) {
    if (rate === TARGET_RATE) return f32;
    /* فیلتر پایین‌گذر ساده (میانگین متحرک) قبل از decimate —
       بدون آن aliasing کیفیت تشخیص مدل را می‌کاهد */
    if (rate > TARGET_RATE) {
      var k = Math.max(1, Math.round(rate / TARGET_RATE));
      var flt = new Float32Array(f32.length);
      var acc = 0;
      for (var j = 0; j < f32.length; j++) {
        acc += f32[j];
        if (j >= k) acc -= f32[j - k];
        flt[j] = acc / Math.min(j + 1, k);
      }
      f32 = flt;
    }
    var outLen = Math.max(1, Math.round(f32.length * TARGET_RATE / rate));
    var out = new Float32Array(outLen);
    var ratio = rate / TARGET_RATE;
    for (var i = 0; i < outLen; i++) {
      var pos = i * ratio;
      var i0 = Math.floor(pos);
      var i1 = i0 + 1 < f32.length ? i0 + 1 : f32.length - 1;
      var frac = pos - i0;
      out[i] = f32[i0] * (1 - frac) + f32[i1] * frac;
    }
    return out;
  }
  function base64FromInt16(int16) {
    var bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
    var bin = "";
    var CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) {
      var end = i + CH < bytes.length ? i + CH : bytes.length;
      bin += String.fromCharCode.apply(null, bytes.subarray(i, end));
    }
    return btoa(bin);
  }

  /* ---------- میکروفون: ضبط PCM برای «ارسال به مدل» ---------- */
  var cap = null;
  var capPending = false; /* getUserMedia در جریان است — هنوز cap ساخته نشده */
  var stopQueued = 0;     /* ۱ = stop، ۲ = cancel — قبل از آماده شدن cap درخواست شده */

  function finish(cancelled) {
    var c = cap;
    cap = null;
    if (!c) return;
    try { if (c.timer) clearTimeout(c.timer); } catch (e) {}
    try { if (c.levelTimer) clearInterval(c.levelTimer); } catch (e) {}
    try { c.node.onaudioprocess = null; c.node.disconnect(); } catch (e) {}
    try { c.src.disconnect(); } catch (e) {}
    try { c.ctx.close(); } catch (e) {}
    stopTracks(c.stream);
    if (cancelled) return;
    var total = 0;
    for (var i = 0; i < c.chunks.length; i++) total += c.chunks[i].length;
    if (!total) {
      emit({ type: "micError", message: "صدایی ضبط نشد — دوباره و کمی طولانی‌تر بگویید" });
      return;
    }
    try {
      var all = new Float32Array(total);
      var off = 0;
      for (var j = 0; j < c.chunks.length; j++) { all.set(c.chunks[j], off); off += c.chunks[j].length; }
      var ds = downsampleTo16k(all, c.rate);
      var seconds = Math.round((ds.length / TARGET_RATE) * 10) / 10;
      var b64 = base64FromInt16(floatToInt16(ds));
      emit({ type: "micPcm", base64: b64, seconds: seconds, source: "web" });
    } catch (e) {
      emit({ type: "micError", message: "پردازش صدا در مرورگر ناموفق بود" });
    }
  }

  function startCapture() {
    if (!(w.navigator && w.navigator.mediaDevices && w.navigator.mediaDevices.getUserMedia)) {
      emit({ type: "micError", message: "مرورگر به میکروفون دسترسی ندارد — با HTTPS و مرورگر به‌روز امتحان کنید" });
      return false;
    }
    if (cap) return true; /* در حال ضبط */
    capPending = true;
    stopQueued = 0;
    var chunks = [];
    w.navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true }
    }).then(function (stream) {
      capPending = false;
      var Ctx = w.AudioContext || w.webkitAudioContext;
      if (!Ctx) { stopTracks(stream); emit({ type: "micError", message: "AudioContext در این مرورگر پشتیبانی نمی‌شود" }); return; }
      var ctx;
      try { ctx = new Ctx({ sampleRate: TARGET_RATE }); } catch (e) { ctx = new Ctx(); }
      if (ctx.state === "suspended" && ctx.resume) { try { ctx.resume(); } catch (e) {} }
      var src = ctx.createMediaStreamSource(stream);
      var node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = function (e) {
        if (!cap) return;
        var inp = e.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(inp));
        var sum = 0;
        for (var i = 0; i < inp.length; i++) sum += inp[i] * inp[i];
        var level = Math.min(1, Math.sqrt(sum / inp.length) * 4);
        cap.level = cap.level * 0.6 + level * 0.4;
      };
      src.connect(node);
      node.connect(ctx.destination);
      cap = { stream: stream, ctx: ctx, src: src, node: node, chunks: chunks, rate: ctx.sampleRate, startedAt: Date.now(), level: 0 };
      /* stop/cancel قبل از آماده شدن cap درخواست شده بود — اکنون اعمال شود تا ضبط گم نشود */
      if (stopQueued === 1) { finish(false); return; }
      if (stopQueued === 2) { finish(true); return; }
      var levelTimerId = setInterval(function () {
        if (!cap) { clearInterval(levelTimerId); return; }
        emit({
          type: "micLevel",
          level: Math.round(cap.level * 100) / 100,
          seconds: Math.round(((Date.now() - cap.startedAt) / 1000) * 10) / 10,
          source: "web"
        });
      }, LEVEL_EVERY_MS);
      cap.levelTimer = levelTimerId;
      cap.timer = setTimeout(function () { finish(false); }, HARD_CAP_SECONDS * 1000);
    }).catch(function (err) {
      capPending = false;
      stopQueued = 0;
      var name = err && err.name ? err.name : "";
      var msg =
        (name === "NotAllowedError" || name === "SecurityError") ? "مجوز میکروفون در مرورگر رد شد — از نوار آدرس اجازهٔ میکروفون را بدهید" :
        (name === "NotFoundError" || name === "DevicesNotFoundError") ? "میکروفونی در این دستگاه یافت نشد" :
        (name === "NotReadableError") ? "میکروفون توسط برنامهٔ دیگری اشغال است" :
        "شروع ضبط در مرورگر ناموفق بود";
      emit({ type: "micError", message: msg });
    });
    return true;
  }

  /* ---------- تشخیص گفتار مرورگر (Web Speech API) ---------- */
  var SR = w.SpeechRecognition || w.webkitSpeechRecognition || null;
  var rec = null;
  var recFinal = "";
  var recInterim = "";

  function stopRec() {
    try { if (rec) rec.stop(); } catch (e) { rec = null; }
  }

  function speechStart() {
    if (!SR) return false;
    stopRec();
    try {
      rec = new SR();
      rec.lang = "fa-IR";
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      recFinal = "";
      recInterim = "";
      rec.onresult = function (e) {
        var fin = "", interim = "";
        for (var i = 0; i < e.results.length; i++) {
          var r = e.results[i];
          if (r.isFinal) fin += r[0].transcript;
          else interim += r[0].transcript;
        }
        recFinal = fin;
        recInterim = interim;
        var cur = (fin + " " + interim).replace(/\s+/g, " ").trim();
        if (cur) emit({ type: "speechPartial", text: cur });
      };
      rec.onerror = function (e) {
        var code = e && e.error ? e.error : "";
        if (code === "no-speech" || code === "aborted") return; /* onend تصمیم می‌گیرد */
        var msg =
          code === "not-allowed" ? "مجوز میکروفون برای تشخیص گفتار رد شد" :
          code === "network" ? "تشخیص گفتار مرورگر به اینترنت نیاز دارد" :
          code === "audio-capture" ? "میکروفون در دسترس نیست" :
          "خطا در تشخیص گفتار مرورگر";
        rec = null;
        emit({ type: "speechError", message: msg });
      };
      rec.onend = function () {
        /* نتیجهٔ نهایی ملاک است؛ interim فقط وقتی هیچ نهایی‌ای نیامده —
           چسباندن هر دو متن تکراری/دوباره‌نویسی تولید می‌کرد */
        var text = String(recFinal || "").replace(/\s+/g, " ").trim() || String(recInterim || "").replace(/\s+/g, " ").trim();
        rec = null;
        if (text) emit({ type: "speechFinal", text: text });
        else emit({ type: "speechError", message: "صدایی شنیده نشد — کمی بلندتر و نزدیک‌تر به میکروفون صحبت کنید" });
      };
      rec.start();
      return true;
    } catch (e) {
      rec = null;
      return false;
    }
  }

  /* ---------- پل عمومی — همان نام و قرارداد AndroidBridge بومی ---------- */
  w.AndroidBridge = {
    zenVoiceStartRecording: function () { return startCapture(); },
    zenVoiceStopRecording: function () {
      /* رقابت stop با getUserMedia در جریان — درخواست صف می‌شود نه این‌که بی‌صدا گم شود */
      if (!cap && capPending) { stopQueued = 1; return true; }
      finish(false);
    },
    zenVoiceCancelRecording: function () {
      if (!cap && capPending) { stopQueued = 2; return true; }
      finish(true);
    },
    /* مرورگر مجوز را خودش هنگام getUserMedia می‌پرسد — همیشه اجازه بده تا
       startCapture پرامپت مرورگر را باز کند؛ رد شدن با micError پیام شفاف می‌گیرد */
    zenVoiceHasMicPermission: function () { return true; },
    zenVoiceRequestMicPermission: function () { emit({ type: "permission", granted: true }); },
    zenSpeechIsAvailable: function () { return !!SR; },
    zenSpeechStart: function () { return speechStart(); },
    zenSpeechStop: function () { stopRec(); }
  };
})(window, document);
