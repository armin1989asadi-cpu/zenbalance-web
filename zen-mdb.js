/* zen-mdb — پارسر سبک پایگاه‌دادهٔ Microsoft Access (Jet 4.x) روی ArrayBuffer
 * ---------------------------------------------------------------
 * هدف: خواندن فایل‌های پشتیبان (.bak) نرم‌افزار «حسابداری آسان پلاس» که در
 * واقع فایل DB.mdb با فرمت Jet 4 هستند، بدون نیاز به موتور Access.
 * پورتِ منطق پارسر مرجع access_parser (پایتون) به جاوااسکریپت خالص —
 * همان ساختارها: صفحهٔ ۴۰۹۶ بایتی، TDEF، صفحهٔ داده، رکورد با جدول null،
 * ستون‌های ثابت/متغیر، MEMO/LVAL و انواع داده (متن UTF-16، تاریخ OLE و …).
 * فقط فرمت بدون رمز پشتیبانی می‌شود؛ فایل رمزدار با پیام روشن رد می‌شود.
 *
 * API:
 *   parseMdb(ArrayBuffer) -> { version, page, tables: { name: { cols:[...], rows:[[...]] } }, warnings:[...] }
 *   هر مقدار: bool/number/string/null  (تاریخ‌ها به شکل "YYYY-MM-DD HH:MM:SS")
 */
(function (root) {
  "use strict";

  var DATA_MAGIC = 0x0101; /* بایت‌های 01 01 — getUint16 LE */
  var TDEF_MAGIC = 0x0102; /* بایت‌های 02 01 — getUint16 LE */

  var T_BOOLEAN = 1, T_INT8 = 2, T_INT16 = 3, T_INT32 = 4, T_MONEY = 5,
      T_FLOAT32 = 6, T_FLOAT64 = 7, T_DATETIME = 8, T_BINARY = 9,
      T_TEXT = 10, T_OLE = 11, T_MEMO = 12, T_GUID = 15, T_NUMERIC = 16, T_COMPLEX = 18;

  /* Access (OLE Automation) epoch: 1899-12-30 */
  var ACCESS_EPOCH_UTC = Date.UTC(1899, 11, 30);

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }

  /* Windows-1256 برای متن فشردهٔ Jet4 (حروف فارسی/عربی بایت‌تکی) */
  var CP1256 = {};
  (function () {
    var map = "0x80:0x20ac,0x81:0x067e,0x82:0x201a,0x83:0x0192,0x84:0x201e,0x85:0x2026,0x86:0x2020,0x87:0x2021,0x88:0x02c6,0x89:0x2030,0x8a:0x0679,0x8b:0x2039,0x8c:0x0152,0x8d:0x0686,0x8e:0x0698,0x8f:0x0688,0x90:0x06af,0x91:0x2018,0x92:0x2019,0x93:0x201c,0x94:0x201d,0x95:0x2022,0x96:0x2013,0x97:0x2014,0x98:0x06a9,0x99:0x2122,0x9a:0x0691,0x9b:0x203a,0x9c:0x0153,0x9d:0x200c,0x9e:0x200d,0x9f:0x06ba,0xa0:0x00a0,0xa1:0x060c,0xa2:0x00a2,0xa3:0x00a3,0xa4:0x00a4,0xa5:0x00a5,0xa6:0x00a6,0xa7:0x00a7,0xa8:0x00a8,0xa9:0x00a9,0xaa:0x06be,0xab:0x00ab,0xac:0x00ac,0xad:0x00ad,0xae:0x00ae,0xaf:0x00af,0xb0:0x00b0,0xb1:0x00b1,0xb2:0x00b2,0xb3:0x00b3,0xb4:0x00b4,0xb5:0x00b5,0xb6:0x00b6,0xb7:0x00b7,0xb8:0x00b8,0xb9:0x00b9,0xba:0x061b,0xbb:0x00bb,0xbc:0x00bc,0xbd:0x00bd,0xbe:0x00be,0xbf:0x061f,0xc0:0x06c1,0xc1:0x0621,0xc2:0x0622,0xc3:0x0623,0xc4:0x0624,0xc5:0x0625,0xc6:0x0626,0xc7:0x0627,0xc8:0x0628,0xc9:0x0629,0xca:0x062a,0xcb:0x062b,0xcc:0x062c,0xcd:0x062d,0xce:0x062e,0xcf:0x062f,0xd0:0x0630,0xd1:0x0631,0xd2:0x0632,0xd3:0x0633,0xd4:0x0634,0xd5:0x0635,0xd6:0x0636,0xd7:0x00d7,0xd8:0x0637,0xd9:0x0638,0xda:0x0639,0xdb:0x063a,0xdc:0x0640,0xdd:0x0641,0xde:0x0642,0xdf:0x0643,0xe0:0x00e0,0xe1:0x0644,0xe2:0x00e2,0xe3:0x0645,0xe4:0x0646,0xe5:0x0647,0xe6:0x0648,0xe7:0x00e7,0xe8:0x00e8,0xe9:0x00e9,0xea:0x00ea,0xeb:0x00eb,0xec:0x0649,0xed:0x064a,0xee:0x00ee,0xef:0x00ef,0xf0:0x064b,0xf1:0x064c,0xf2:0x064d,0xf3:0x064e,0xf4:0x00f4,0xf5:0x064f,0xf6:0x0650,0xf7:0x00f7,0xf8:0x0651,0xf9:0x00f9,0xfa:0x0652,0xfb:0x00fb,0xfc:0x00fc,0xfd:0x200e,0xfe:0x200f,0xff:0x06d2";
    map.split(",").forEach(function (kv) {
      var p = kv.split(":");
      CP1256[parseInt(p[0], 16)] = String.fromCharCode(parseInt(p[1], 16));
    });
  })();

  function mdbDateToString(qword) {
    /* qword: uint64 از دو خواندن ۳۲ بیتی — تفسیر به‌عنوان double روز */
    if (!qword.hi && !qword.lo) return "";
    var dbl = qword.dbl; /* از تفسیر بیت‌ها محاسبه شده */
    if (!isFinite(dbl)) return "";
    var whole = Math.floor(dbl), frac = dbl - whole;
    var ms = Math.round((whole + frac) * 86400000);
    var d = new Date(ACCESS_EPOCH_UTC + ms);
    if (isNaN(d.getTime())) return "";
    var s = d.getUTCFullYear() + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate()) +
            " " + pad2(d.getUTCHours()) + ":" + pad2(d.getUTCMinutes()) + ":" + pad2(d.getUTCSeconds());
    if (s.indexOf("1899-12-30 00:00:00") === 0) return ""; /* تاریخ خالی */
    return s;
  }

  /* کمکی‌ها */
  function warn(store, msg) { if (store && store.length < 60) store.push(msg); }

  function utf16Decode(bytes, start, end) {
    /* UTF-16LE با مدیریت BOM — منطبق بر منطق مرجع */
    if (end <= start) return "";
    var b0 = bytes[start], b1 = bytes[start + 1];
    if ((b0 === 0xfe && b1 === 0xff) || (b0 === 0xff && b1 === 0xfe)) { start += 2; }
    var len = end - start;
    if (len <= 0) return "";
    var s = "";
    var i = start;
    while (i + 1 < end) {
      var u = bytes[i] | (bytes[i + 1] << 8);
      s += String.fromCharCode(u);
      i += 2;
    }
    return s.replace(/\x00+$/g, "").replace(/\x00/g, "");
  }

  /* متن Jet4: اگر با FF FE شروع شود = فشرده (هر کاراکتر یک بایت؛ 0x80+ با CP1256)
     وگرنه = UTF-16LE خام */
  function jetTextDecode(bytes, start, end) {
    if (end <= start) return "";
    if (bytes[start] === 0xff && bytes[start + 1] === 0xfe) {
      var s = "";
      for (var i = start + 2; i < end; i++) {
        var b = bytes[i];
        if (b === 0) break;
        s += (b < 0x80) ? String.fromCharCode(b) : (CP1256[b] || "?");
      }
      return s;
    }
    return utf16Decode(bytes, start, end);
  }

  function uint64ToDouble(hi, lo) {
    var sign = (hi & 0x80000000) ? -1 : 1;
    var exp = (hi >>> 20) & 0x7ff;
    var frac = hi & 0xfffff;
    var ihi = (hi & 0x800fffff) | 0; /* for building */
    var mant;
    if (exp === 0) {
      mant = (frac * 4294967296) + lo;
      return sign * mant * Math.pow(2, -1074);
    }
    mant = ((frac | 0x100000) * 4294967296) + lo;
    return sign * mant * Math.pow(2, exp - 1075);
  }

  function readS64AsParts(bytes, off) {
    var lo = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24);
    var hi = bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24);
    return { lo: lo >>> 0, hi: hi >>> 0, dbl: uint64ToDouble(hi >>> 0, lo >>> 0) };
  }

  function readI64(bytes, off) {
    var lo = bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24);
    var hi = bytes[off + 4] | (bytes[off + 5] << 8) | (bytes[off + 6] << 16) | (bytes[off + 7] << 24);
    return hi * 4294967296 + (lo >>> 0);
  }

  function guidToString(bytes, off) {
    var hex = "";
    for (var i = 0; i < 16; i++) {
      var b = bytes[off + i];
      hex += (b >> 4).toString(16) + (b & 15).toString(16);
    }
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" +
           hex.slice(16, 20) + "-" + hex.slice(20, 32);
  }

  function numericToString(bytes, off, len, scale) {
    if (len < 17) return null;
    var neg = bytes[off];
    var num1 = (bytes[off + 1] | (bytes[off + 2] << 8) | (bytes[off + 3] << 16) | (bytes[off + 4] << 24)) >>> 0;
    var num2 = (bytes[off + 5] | (bytes[off + 6] << 8) | (bytes[off + 7] << 16) | (bytes[off + 8] << 24)) >>> 0;
    var num3 = (bytes[off + 9] | (bytes[off + 10] << 8) | (bytes[off + 11] << 16) | (bytes[off + 12] << 24)) >>> 0;
    var num4 = (bytes[off + 13] | (bytes[off + 14] << 8) | (bytes[off + 15] << 16) | (bytes[off + 16] << 24)) >>> 0;
    var full = (BigInt(num1) << 96n) + (BigInt(num2) << 64n) + (BigInt(num3) << 32n) + BigInt(num4);
    var s = full.toString();
    scale = (scale === undefined || scale === null) ? 6 : scale;
    if (s.length > scale) {
      var dot = s.length - scale;
      s = s.slice(0, dot) + "." + s.slice(dot);
    }
    return (neg ? "-" : "") + s;
  }

  /* ---------------- پارسر اصلی ---------------- */

  function parseMdb(buffer) {
    var bytes = new Uint8Array(buffer);
    var warnings = [];
    var dv = new DataView(buffer);

    /* --- هدر --- */
    if (bytes.length < 4096) throw new Error("فایل خیلی کوتاه است و شبیه پایگاه‌دادهٔ Access نیست");
    if (bytes[0] !== 0x00 || bytes[1] !== 0x01 || bytes[2] !== 0x00 || bytes[3] !== 0x00)
      throw new Error("امضای فایل Access شناسایی نشد (این فایل .bak از این نوع نیست)");
    /* رشتهٔ jet بعد از ۴ بایت تا \0 */
    var z = 4;
    while (z < 64 && bytes[z] !== 0) z++;
    var jetName = "";
    for (var k = 4; k < z; k++) jetName += String.fromCharCode(bytes[k]);
    if (jetName.indexOf("Standard Jet DB") === -1)
      throw new Error("فایل Access نیست («" + jetName + "»)");
    var ver = dv.getUint32(z + 1, true);
    var pageSize = ver >= 1 ? 4096 : 2048; /* v3 = ۲۰۴۸، v4/v5/2010 = ۴۰۹۶ */
    if (ver === 0) throw new Error("فایل‌های Access 97 (Jet 3) پشتیبانی نمی‌شوند");

    /* --- دسته‌بندی صفحه‌ها --- */
    var nPages = Math.floor(bytes.length / pageSize);
    var tdefPages = {}, dataPages = {};
    for (var p = 1; p < nPages; p++) {
      var off = p * pageSize;
      var m = dv.getUint16(off, true);
      if (m === DATA_MAGIC) dataPages[p] = off;
      else if (m === TDEF_MAGIC) tdefPages[p] = off;
    }
    if (!tdefPages[2]) throw new Error("ساختار کاتالوگ پایگاه‌داده یافت نشد — فایل ناقص یا رمزدار است");

    /* --- اتصال صفحه‌های داده به تعریف جدول (owner) --- */
    var linked = {}; /* tdefPage -> [dataPage...] */
    for (var dp in dataPages) {
      var doff = dataPages[dp];
      var owner = dv.getUint32(doff + 4, true);
      if (tdefPages[owner]) {
        (linked[owner] = linked[owner] || []).push(+dp);
      }
    }

    /* --- خواندن جدول‌ها --- */
    function tdefDef(pageNum) {
      var off = tdefPages[pageNum];
      var view = {
        dv: dv, bytes: bytes, off: off, pageSize: pageSize,
        next: dv.getUint32(off + 4, true)
      };
      return view;
    }

    function mergedTdefData(pageNum) {
      /* دادهٔ تعریف جدول از انتهای هدر + صفحه‌های ادامه (next_page_ptr) */
      var out = [];
      var cur = pageNum, guard = 0;
      var headerLen = 63; /* tdef_header_end ثابت برای v4 */
      while (cur && tdefPages[cur] && guard++ < 64) {
        var off = tdefPages[cur];
        var nx = dv.getUint32(off + 4, true);
        out.push(bytes.subarray(off + headerLen, off + pageSize));
        cur = nx;
      }
      var total = 0;
      for (var i = 0; i < out.length; i++) total += out[i].length;
      var merged = new Uint8Array(total);
      var pos = 0;
      for (i = 0; i < out.length; i++) { merged.set(out[i], pos); pos += out[i].length; }
      return merged;
    }

    /* هدر TDEF و ستون‌ها */
    function readTableDef(pageNum) {
      var off = tdefPages[pageNum];
      var p = off + 8; /* پس از magic+ver+next */
      var defLen = dv.getUint32(p, true); p += 4;
      p += 4; /* ver4_unknown */
      var numRows = dv.getUint32(p, true); p += 4;
      p += 4; /* autonumber */
      p += 4; /* autonumber_increment */
      p += 4; /* complex_autonumber */
      p += 4; /* ver4_unknown_1 */
      p += 4; /* ver4_unknown_2 */
      var tableType = dv.getUint8(p); p += 1;
      var nextColId = dv.getUint16(p, true); p += 2;
      var variableColumns = dv.getUint16(p, true); p += 2;
      var columnCount = dv.getUint16(p, true); p += 2;
      var indexCount = dv.getUint32(p, true); p += 4;
      var realIndexCount = dv.getUint32(p, true); p += 4;
      p += 4; /* row_page_map */
      p += 4; /* free_space_page_map */
      var headerEnd = p - off; /* باید ۶۳ باشد */

      var data = mergedTdefData(pageNum);
      var q = 0; /* موقعیت در data */

      /* real_index */
      q += realIndexCount * 12;
      if (q > data.length) throw new Error("تعریف جدول ناقص");

      /* ستون‌ها */
      var cols = [];
      for (var c = 0; c < columnCount; c++) {
        var type = data[q]; q += 1;
        q += 4; /* ver4_unknown_3 */
        var colId = dv ? (data[q] | (data[q + 1] << 8)) : 0; q += 2;
        var varColNo = data[q] | (data[q + 1] << 8); q += 2;
        var colIndex = data[q] | (data[q + 1] << 8); q += 2;
        /* various — هر نوع ۴ بایت */
        var various = null;
        if (type >= 1 && type <= 8) {
          various = { scale: data[q + 1] }; /* max_digits, num_dec(scale), unk2 */
        } else if (type >= 9 && type <= 12) {
          various = null; /* متن — collation */
        } else if (type === 16) {
          various = { scale: data[q + 1] };
        }
        q += 4;
        /* column_flags: ۲ بایت بیت‌فلگ */
        var flagsLo = data[q], flagsHi = data[q + 1]; q += 2;
        /* construct BitStruct نخستین فیلد را از MSB می‌خواند؛ fixed_length هشتمین فیلد = بیت LSB */
        var fixedLength = !!(flagsLo & 0x01);
        /* BitStruct مرجع (LSB→MSB): hyperlink, auto_GUID, unk1, replication, unk2,
           autonumber, can_be_null, fixed_length, unk3, unk4, unk5, modern, unk6, unk7, unk8, compressed */
        q += 4; /* ver4_unknown_4 */
        var fixedOffset = data[q] | (data[q + 1] << 8); q += 2;
        var length = data[q] | (data[q + 1] << 8); q += 2;
        cols.push({
          type: type, colId: colId, varColNo: varColNo, colIndex: colIndex,
          fixed: fixedLength, fixedOffset: fixedOffset, length: length,
          scale: various ? various.scale : 6
        });
      }

      /* نام ستون‌ها */
      var names = [];
      for (c = 0; c < columnCount; c++) {
        var nl = data[q] | (data[q + 1] << 8); q += 2;
        var nm = utf16Decode(data, q, q + nl);
        q += nl;
        names.push(nm);
      }

      /* نام‌ها به ترتیب تعریف ستون‌ها در TDEF هستند — خروجی هم همین ترتیب را دارد */
      for (c = 0; c < cols.length && c < names.length; c++) cols[c].name = names[c];

      /* ترتیب اسلات ستون‌های متغیر در رکورد (طبق مرجع):
         اگر column_index یکتا باشد مرتب بر اساس آن، وگرنه بر اساس column_id */
      var idxSet = {};
      var uniqIdx = true;
      for (c = 0; c < cols.length; c++) {
        if (idxSet[cols[c].colIndex] !== undefined) { uniqIdx = false; break; }
        idxSet[cols[c].colIndex] = 1;
      }
      var varCols = cols.filter(function (col) { return !col.fixed; });
      var sortKey = uniqIdx ? "colIndex" : "colId";
      varCols = varCols.slice().sort(function (a, b) { return a[sortKey] - b[sortKey]; });

      /* ترتیب خروجی ستون‌ها (طبق مرجع): اول ستون‌های ثابت به ترتیب تعریف،
         بعد ستون‌های متغیر به ترتیب اسلات — چون مرجع در پیمایش رکورد همین
         ترتیب را می‌سازد و خروجی آن به همین شکل مرتب می‌شود */
      var outOrder = [];
      for (c = 0; c < cols.length; c++) if (cols[c].fixed) outOrder.push(c);
      for (c = 0; c < varCols.length; c++) outOrder.push(cols.indexOf(varCols[c]));

      return {
        pageNum: pageNum, numRows: numRows, columnCount: columnCount,
        variableColumns: variableColumns, cols: cols, varCols: varCols,
        names: names, headerEnd: headerEnd, defLen: defLen, outOrder: outOrder
      };
    }

    /* صفحهٔ داده: رکوردها */
    function pageRecords(pageNum) {
      var off = dataPages[pageNum];
      var count = dv.getUint16(off + 12, true);
      var offsets = [];
      for (var i = 0; i < count; i++) offsets.push(dv.getUint16(off + 14 + i * 2, true));
      return offsets;
    }

    function overflowRecord(ptr) {
      var recOffset = ptr & 0xff;
      var pageNum = ptr >>> 8;
      var off = dataPages[pageNum];
      if (!off) return null;
      var count = dv.getUint16(off + 12, true);
      if (recOffset > count) return null;
      var start = dv.getUint16(off + 14 + recOffset * 2, true);
      if (start & 0x8000) start = start & 0xfff;
      var end;
      if (recOffset === 0) {
        end = pageSize;
      } else {
        end = dv.getUint16(off + 14 + (recOffset - 1) * 2, true);
        if ((end & 0x8000) && (end & 0xff) !== 0) end = end & 0xfff;
      }
      return bytes.subarray(off + start, off + end);
    }

    function memoDecode(relData) {
      if (!relData || relData.length < 12) return null;
      var mlen = relData[0] | (relData[1] << 8) | (relData[2] << 16) | (relData[3] << 24);
      mlen = mlen >>> 0;
      var ptr = (relData[4] | (relData[5] << 8) | (relData[6] << 16) | (relData[7] << 24)) >>> 0;
      var data;
      if (mlen & 0x80000000) {
        var inlineLen = mlen & 0x3fffffff;
        if (inlineLen === 0) return null; /* memo خالی = null (طبق مرجع) */
        if (relData.length < 12 + inlineLen) data = relData.subarray(12);
        else data = relData.subarray(12, 12 + inlineLen);
        var s0 = jetTextDecode(data, 0, data.length);
        return s0 === "" ? null : s0;
      }
      if (mlen & 0x40000000) {
        data = overflowRecord(ptr);
        if (!data || !data.length) return null;
        var s1 = jetTextDecode(data, 0, data.length);
        return s1 === "" ? null : s1;
      }
      /* LVAL type 2 — زنجیرهٔ صفحه‌ها */
      var out = "", rec = overflowRecord(ptr), guard = 0;
      if (!rec) return null;
      var nextPage = (rec[0] | (rec[1] << 8) | (rec[2] << 16) | (rec[3] << 24)) >>> 0;
      while (nextPage && guard++ < 4096) {
        out += jetTextDecode(rec, 4, rec.length);
        rec = overflowRecord(nextPage);
        if (!rec) break;
        nextPage = (rec[0] | (rec[1] << 8) | (rec[2] << 16) | (rec[3] << 24)) >>> 0;
      }
      if (rec) out += jetTextDecode(rec, 4, rec.length);
      return out === "" ? null : out;
    }

    /* دادهٔ خام OLE به‌صورت بایت (برای خروجی hex) */
    function memoRawBytes(relData) {
      if (!relData || relData.length < 12) return null;
      var mlen = relData[0] | (relData[1] << 8) | (relData[2] << 16) | (relData[3] << 24);
      mlen = mlen >>> 0;
      var ptr = (relData[4] | (relData[5] << 8) | (relData[6] << 16) | (relData[7] << 24)) >>> 0;
      if (mlen & 0x80000000) {
        var inlineLen = mlen & 0x3fffffff;
        if (inlineLen === 0) return null;
        return relData.subarray(12, Math.min(relData.length, 12 + inlineLen));
      }
      if (mlen & 0x40000000) {
        return overflowRecord(ptr);
      }
      var out = [], rec = overflowRecord(ptr), guard = 0;
      if (!rec) return null;
      var nextPage = (rec[0] | (rec[1] << 8) | (rec[2] << 16) | (rec[3] << 24)) >>> 0;
      while (nextPage && guard++ < 4096) {
        out.push(rec.subarray(4));
        rec = overflowRecord(nextPage);
        if (!rec) break;
        nextPage = (rec[0] | (rec[1] << 8) | (rec[2] << 16) | (rec[3] << 24)) >>> 0;
      }
      if (rec) out.push(rec.subarray(4));
      var total = 0;
      out.forEach(function (u) { total += u.length; });
      var merged = new Uint8Array(total);
      var pos = 0;
      out.forEach(function (u) { merged.set(u, pos); pos += u.length; });
      return merged;
    }

    function bytesToHex(u8) {
      var s = "";
      for (var i = 0; i < u8.length; i++) {
        var b = u8[i];
        s += (b >> 4).toString(16) + (b & 15).toString(16);
      }
      return s;
    }

    function decodeFixed(col, rec, off) {
      switch (col.type) {
        case T_INT8: return (rec[off] << 24) >> 24;
        case T_INT16: return (rec[off] | (rec[off + 1] << 8)) << 16 >> 16;
        case T_INT32: case T_COMPLEX: {
          var v = rec[off] | (rec[off + 1] << 8) | (rec[off + 2] << 16) | (rec[off + 3] << 24);
          return v | 0;
        }
        case T_MONEY: return readI64(rec, off);
        case T_FLOAT32: {
          var b = rec.subarray(off, off + 4);
          var tmp = new DataView(b.buffer, b.byteOffset, 4);
          return tmp.getFloat32(0, true);
        }
        case T_FLOAT64: {
          var b2 = rec.subarray(off, off + 8);
          var tmp2 = new DataView(b2.buffer, b2.byteOffset, 8);
          return tmp2.getFloat64(0, true);
        }
        case T_DATETIME: {
          var parts = readS64AsParts(rec, off);
          return mdbDateToString({ dbl: parts.dbl, hi: parts.hi, lo: parts.lo });
        }
        case T_BINARY: {
          var hx = "";
          for (var i = 0; i < col.length && off + i < rec.length; i++) {
            var bb = rec[off + i];
            hx += (bb >> 4).toString(16) + (bb & 15).toString(16);
          }
          return hx;
        }
        case T_GUID: return guidToString(rec, off);
        case T_TEXT: return jetTextDecode(rec, off, off + col.length);
        default: return null;
      }
    }

    /* رکورد → آرایهٔ مقادیر به ترتیب تعریف ستون‌ها (def.cols) */
    function parseRow(def, record) {
      var cols = def.cols;
      var colCount = def.columnCount;
      var nullLen = Math.ceil(colCount / 8);
      if (!nullLen || nullLen >= record.length) { warn(warnings, "رکورد ناقص (null table)"); return null; }
      /* جدول null از انتهای رکورد — بیت i برای column_id=i */
      var nullTable = [];
      var ntStart = record.length - nullLen;
      for (var i = 0; i < nullLen * 8; i++) {
        nullTable.push(((record[ntStart + (i >> 3)] >> (i & 7)) & 1) !== 0);
      }
      var out = new Array(cols.length);
      var ci;

      /* ستون‌های ثابت — فاصلهٔ مطلق پس از ۲ بایت field_count */
      for (ci = 0; ci < cols.length; ci++) {
        var col = cols[ci];
        var hasValue = col.colId < nullTable.length ? nullTable[col.colId] : true;
        if (col.type === T_BOOLEAN) { out[ci] = hasValue; continue; }
        if (!hasValue) { out[ci] = null; continue; }
        if (col.fixed) {
          if (2 + col.fixedOffset + col.length > record.length) { out[ci] = null; continue; }
          out[ci] = decodeFixed(col, record, 2 + col.fixedOffset);
          if (col.type === T_TEXT && out[ci]) out[ci] = out[ci].replace(/\x00/g, "");
        }
      }

      /* ستون‌های متغیر — اسلات‌ها به ترتیب varCols (مرتب‌شده در readTableDef) */
      var varCount = def.varCols.length;
      if (varCount) {
        /* متادیتای ستون‌های متغیر — از انتهای رکورد (معکوس‌شده)، اعداد ۱۶بیتی Big-Endian */
        var reversed = record.slice().reverse();
        var rp = nullLen;
        function rbe16() { var v = (reversed[rp] << 8) | reversed[rp + 1]; rp += 2; return v; }
        var declared = rbe16() & 0xff;
        var offsets = [];
        for (i = 0; i < declared; i++) offsets.push(rbe16());
        var varLenCount = rbe16();
        for (i = 0; i < varCount; i++) {
          ci = cols.indexOf(def.varCols[i]);
          var col2 = def.varCols[i];
          var hasValue2 = col2.colId < nullTable.length ? nullTable[col2.colId] : true;
          if (!hasValue2) { out[ci] = null; continue; }
          var relStart = i < offsets.length ? offsets[i] : 0;
          var relEnd = (i + 1 === offsets.length || offsets.length === 0) ? varLenCount : offsets[i + 1];
          if (i >= offsets.length) { out[ci] = ""; continue; }
          if (relStart === relEnd) { out[ci] = ""; continue; }
          var seg = record.subarray(relStart, relEnd);
          if (col2.type === T_MEMO) {
            out[ci] = memoDecode(seg);
          } else if (col2.type === T_OLE) {
            var raw = memoRawBytes(seg);
            out[ci] = raw ? bytesToHex(raw) : null;
          } else if (col2.type === T_NUMERIC) {
            out[ci] = numericToString(seg, 0, seg.length, col2.scale);
          } else if (col2.type === T_TEXT) {
            out[ci] = jetTextDecode(seg, 0, seg.length).replace(/\x00/g, "");
          } else if (col2.type === T_DATETIME) {
            out[ci] = decodeFixed(col2, seg, 0);
          } else if (col2.type === T_BOOLEAN) {
            out[ci] = hasValue2;
          } else {
            out[ci] = decodeFixed(col2, seg, 0);
          }
        }
      }
      return out;
    }

    function readTable(pageNum) {
      var def;
      try { def = readTableDef(pageNum); }
      catch (e) { warn(warnings, "خطا در تعریف جدول صفحهٔ " + pageNum + ": " + e.message); return null; }
      var rows = [];
      var pages = linked[pageNum] || [];
      for (var pi = 0; pi < pages.length; pi++) {
        var offsets = pageRecords(pages[pi]);
        var off = dataPages[pages[pi]];
        var lastOffset = null;
        for (var ri = 0; ri < offsets.length; ri++) {
          var ro = offsets[ri];
          if (ro & 0x8000) { lastOffset = ro & 0xfff; continue; } /* رکورد حذف‌شده */
          if (ro & 0x4000) {
            /* overflow */
            var masked = ro & 0xfff;
            lastOffset = masked;
            if (masked + 4 <= pageSize) {
              var ptr = dv.getUint32(off + masked, true);
              var rec = overflowRecord(ptr);
              if (rec && rec.length > 2) {
                var row2 = parseRow(def, rec);
                if (row2) rows.push(row2);
              }
            }
            continue;
          }
          var record;
          if (lastOffset === null || lastOffset === undefined) {
            record = bytes.subarray(off + ro, off + pageSize);
          } else {
            record = bytes.subarray(off + ro, off + lastOffset);
          }
          lastOffset = ro;
          if (record.length > 2) {
            var row = parseRow(def, record);
            if (row) rows.push(row);
          }
        }
      }
      /* بازچینش خروجی به ترتیب outOrder (ثابت‌ها سپس متغیرها) */
      var outNames = def.outOrder.map(function (i) { return def.names[i]; });
      var outRows = rows.map(function (r) { return def.outOrder.map(function (i) { return r[i]; }); });
      return { cols: outNames, rows: outRows };
    }

    /* --- کاتالوگ: جدول MSysObjects در صفحهٔ ۲ --- */
    function parseCatalogTable() {
      var t = readTable(2);
      if (!t || !t.rows.length) throw new Error("کاتالوگ خوانده نشد — فایل رمزدار یا مخدوش است");
      var nameIdx = t.cols.indexOf("Name"), idIdx = t.cols.indexOf("Id"),
          typeIdx = t.cols.indexOf("Type"), flagsIdx = t.cols.indexOf("Flags");
      if (nameIdx === -1 || idIdx === -1 || typeIdx === -1)
        throw new Error("ستون‌های کاتالوگ یافت نشد");
      var list = [];
      for (var i = 0; i < t.rows.length; i++) {
        var r = t.rows[i];
        list.push({ name: r[nameIdx], id: r[idIdx], type: r[typeIdx], flags: flagsIdx >= 0 ? r[flagsIdx] : 0 });
      }
      return list;
    }

    var SYSTEM_FLAGS = {};
    [-0x80000000, -0x00000002, 0x80000000, 0x00000002].forEach(function (f) { SYSTEM_FLAGS[f] = 1; SYSTEM_FLAGS[(f >>> 0)] = 1; });

    var catalog;
    try { catalog = parseCatalogTable(); }
    catch (e1) { throw e1; }

    var tables = {};
    for (var ci2 = 0; ci2 < catalog.length; ci2++) {
      var e = catalog[ci2];
      if (!e.name) continue;
      var isSystem = (e.flags !== null && SYSTEM_FLAGS[e.flags]) || (e.flags !== null && SYSTEM_FLAGS[e.flags | 0]);
      if (e.name === "MSysObjects") { tables[e.name] = readTable(e.id); continue; }
      if (e.type === 1 && !isSystem) {
        tables[e.name] = readTable(e.id);
      }
    }

    return { version: ver, page: pageSize, tables: tables, warnings: warnings, __catalog: catalog, __linked: linked };
  }

  root.zenMdb = { parse: parseMdb };
  if (typeof module !== "undefined" && module.exports) module.exports = { parse: parseMdb };
})(typeof window !== "undefined" ? window : globalThis);
