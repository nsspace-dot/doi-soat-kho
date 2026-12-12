/* =====================================================================
   KHO CHUNG ĐỐI SOÁT — Google Apps Script (Web app)
   Triển khai: Deploy > New deployment > Web app
     Execute as: Me   ·   Who has access: Anyone
   Script phải GẮN với một Google Sheet riêng (Extensions > Apps Script).

   MÔ HÌNH "KHÔNG XOÁ, CHỈ ĐỔI TRẠNG THÁI":
     mỗi mã có trang_thai 'cho' (Chờ đối soát) hoặc 'khop' (Đã khớp).
     Đối soát chuyển mã 'cho' -> 'khop' và ghi sàn / gian hàng / loại file /
     ngày khớp. Mã chỉ rời kho khi bị dọn tự động (donKho) sau 60 ngày.

   Sheet (tự tạo / tự chuyển đổi khi cần):
     KHO        ma_sach | ma_goc | ngay_doi_soat | trang_thai | san | gian_hang | loai_file | ngay_khop
     KHO_TRUOC  bản sao KHO trước lần ghi gần nhất (để Hoàn tác)
     THONG_TIN  khoa | gia_tri  (lần tải cuối, phiên bản, ...)
     LICH_SU    thoi_gian | hanh_dong | chi_tiet  (giữ ~500 dòng mới nhất)
     THEO_DOI   mã "Sàn báo, kho chưa nhận" theo dõi qua các tuần (xem TD_HEADER):
                trạng thái 'thieu' (đang thiếu) | 've' (đã về kho) | 'xong' (đã xử lý),
                ngày sàn báo lần đầu / gần nhất, số tuần sàn báo, KHO + ghi chú ghi tay.
   Không đăng nhập, không ghi tên người: lịch sử chỉ có thời gian + hành động + số lượng.

   Hàm chạy tay trong trình soạn Apps Script:
     migrate()           chuyển kho cũ sang mô hình trạng thái (cũng tự chạy ở lần gọi đầu)
     donKho()            dọn mã quá 60 ngày (trigger hằng ngày gọi hàm này)
     taoTriggerDonKho()  tạo trigger chạy donKho mỗi ngày khoảng 2-3 giờ sáng (chạy MỘT lần)
     saoLuuKho()         sao lưu KHO vào sheet ẩn SL_yyyy-mm-dd_KHO, giữ 8 bản gần nhất
     taoTriggerSaoLuu()  tạo trigger chạy saoLuuKho mỗi Chủ nhật khoảng 3-4 giờ sáng (chạy MỘT lần)

   API (không xác thực, không tin dữ liệu gửi lên):
     GET  ?               -> { ok, kho, info, lichSu, homNay }
     POST text/plain JSON -> { action: 'upload' | 'reconcile' | 'undo' | 'saoLuu' | 'khoiPhuc' |
                                       'theoDoi' | 'suaTheoDoi', ... }
   ===================================================================== */

var TZ = 'Asia/Ho_Chi_Minh';
var SHEET_KHO = 'KHO', SHEET_KHO_TRUOC = 'KHO_TRUOC', SHEET_INFO = 'THONG_TIN', SHEET_LS = 'LICH_SU';
var KHO_HEADER = ['ma_sach', 'ma_goc', 'ngay_doi_soat', 'trang_thai', 'san', 'gian_hang', 'loai_file', 'ngay_khop'];
var C = { MA: 0, GOC: 1, NGAY: 2, TT: 3, SAN: 4, GIAN: 5, LOAI: 6, NGAY_KHOP: 7 };
var CHO = 'cho', KHOP = 'khop';
var INFO_HEADER = ['khoa', 'gia_tri'];
var LS_HEADER = ['thoi_gian', 'hanh_dong', 'chi_tiet'];
var INFO_BO = ['nguoi_tai_cuoi', 'nguoi_ghi_cuoi'];   // khoá cũ có tên người -> bỏ
var LIMITS = {
  BODY_CHARS: 4000000,   // ~4 MB JSON
  ITEMS: 20000,          // số mã tối đa mỗi lần tải / mỗi lần đối soát
  KHO_ROWS: 60000,       // số mã tối đa trong kho
  GIAN: 60,
  LICH_SU: 500,
  LICH_SU_TRA_VE: 30,
  NGAY_CU_NHAT: 3,       // năm: ngày đối soát mang theo không được cũ hơn
  BATCH: 2000            // số dòng mỗi lần ghi vào Sheet
};
var SHEET_TD = 'THEO_DOI';
var TD_HEADER = ['ma_sach', 'ma_goc', 'san', 'gian_hang', 'loai_file', 'ten_sp', 'phan_loai', 'kho', 'dvvc', 'ly_do', 'ghi_chu',
  'trang_thai', 'lan_dau_bao', 'lan_cuoi_bao', 'so_tuan_bao', 'tuan_cuoi', 'ngay_ve', 'ngay_xu_ly'];
var TD = { MA: 0, GOC: 1, SAN: 2, GIAN: 3, LOAI: 4, TEN: 5, PL: 6, KHO: 7, DVVC: 8, LYDO: 9, GHI: 10,
  TT: 11, DAU: 12, CUOI: 13, SOTUAN: 14, TUAN: 15, VE: 16, XONG: 17 };
var TD_THIEU = 'thieu', TD_VE = 've', TD_XONG = 'xong';
var TD_ROWS = 20000;
var CHUA_RO = 'Chưa rõ';
var SAO_LUU_GIU = 8;     // giữ 8 bản sao lưu gần nhất (8 tuần nếu chạy hằng tuần)
var SAO_LUU_RE = /^SL_(\d{4}-\d{2}-\d{2})_(KHO)$/;
var GIU_NGAY = 60;       // dọn mã 'cho' quá 60 ngày kể từ ngay_doi_soat, mã 'khop' quá 60 ngày kể từ ngay_khop
var CODE_RE = /^[A-Z0-9]{4,40}$/;
var SAN = { shopee: 'Shopee', tiktok: 'TikTok' };
var LOAI_FILE = ['Giao KTC', 'Trả hàng', 'Đơn hàng', 'Khiếu nại', 'Khác'];

/* ============================== HTTP =============================== */

function doGet(e) {
  return out_(safely_(function () {
    return withLock_(function () { ensureModel_(); return readState_(); });
  }));
}

function doPost(e) {
  return out_(safely_(function () {
    var body = parseBody_(e);
    return withLock_(function () { ensureModel_(); return dispatch_(body); });
  }));
}

function dispatch_(body) {
  switch (body.action) {
    case 'upload': return actionUpload_(body);
    case 'reconcile': return actionReconcile_(body);
    case 'undo': return actionUndo_(body);
    case 'saoLuu': saoLuu_(); return readState_();
    case 'khoiPhuc': return actionKhoiPhuc_(body);
    case 'theoDoi': return actionTheoDoi_(body);
    case 'suaTheoDoi': return actionSuaTheoDoi_(body);
    default: throw userError_('BAD_ACTION', 'Hành động không hợp lệ.');
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function safely_(fn) {
  try {
    return fn();
  } catch (err) {
    if (err && err.userCode) return { ok: false, loi: err.userCode, thongBao: err.message };
    return { ok: false, loi: 'SERVER', thongBao: 'Lỗi máy chủ: ' + (err && err.message ? err.message : err) };
  }
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw userError_('BUSY', 'Có người khác đang ghi kho. Đợi vài giây rồi thử lại.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function userError_(code, msg) {
  var e = new Error(msg);
  e.userCode = code;
  return e;
}

function parseBody_(e) {
  var raw = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
  if (!raw) throw userError_('BAD_JSON', 'Không có dữ liệu gửi lên.');
  if (raw.length > LIMITS.BODY_CHARS) throw userError_('TOO_BIG', 'Dữ liệu gửi lên quá lớn.');
  var body;
  try { body = JSON.parse(raw); } catch (err) { throw userError_('BAD_JSON', 'Dữ liệu gửi lên không đúng định dạng.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw userError_('BAD_JSON', 'Dữ liệu gửi lên không đúng định dạng.');
  return body;
}

function now_() { return new Date(); }

/* ======================= LOGIC THUẦN (có test) ===================== */

function cleanCode_(v) {
  return String(v === null || v === undefined ? '' : v).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cleanText_(v, max) {
  return String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Mã gốc chỉ để hiển thị; nếu lạ thì dùng mã sạch.
function validGoc_(goc, ma) {
  var s = String(goc === null || goc === undefined ? '' : goc).trim();
  if (!s || s.length > 64 || /[\s<>"'&`]/.test(s) || cleanCode_(s) !== ma) return ma;
  return s;
}

function validLoai_(v) {
  var s = cleanText_(v, 20);
  return LOAI_FILE.indexOf(s) >= 0 ? s : 'Khác';
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

// dd/mm/yyyy hợp lệ -> số yyyymmdd, ngược lại null.
function dateKey_(s) {
  var m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  var d = +m[1], mo = +m[2], y = +m[3];
  var t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return y * 10000 + mo * 100 + d;
}

function fmtKey_(k) {
  return pad2_(k % 100) + '/' + pad2_(Math.floor(k / 100) % 100) + '/' + Math.floor(k / 10000);
}

// Số ngày từ ngày a đến ngày b (cả hai là yyyymmdd).
function daysBetween_(a, b) {
  var ta = Date.UTC(Math.floor(a / 10000), Math.floor(a / 100) % 100 - 1, a % 100);
  var tb = Date.UTC(Math.floor(b / 10000), Math.floor(b / 100) % 100 - 1, b % 100);
  return Math.round((tb - ta) / 86400000);
}

function todayStr_(now) { return Utilities.formatDate(now, TZ, 'dd/MM/yyyy'); }

/* Kiểm tra danh sách mã gửi lên. Ngày mang theo (chuyển từ Sổ mã cũ) chỉ được
   nhận khi hợp lệ, không ở tương lai và không quá cũ.                       */
function sanitizeItems_(items, today) {
  if (!Array.isArray(items)) throw userError_('BAD_ITEMS', 'Danh sách mã không hợp lệ.');
  if (items.length > LIMITS.ITEMS) throw userError_('TOO_MANY', 'Mỗi lần tối đa ' + LIMITS.ITEMS + ' mã.');
  var tk = dateKey_(today), minK = tk - LIMITS.NGAY_CU_NHAT * 10000;
  var seen = {}, out = [], rejected = 0;
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var ma = cleanCode_(it && typeof it === 'object' ? it.ma : it);
    if (!CODE_RE.test(ma)) { rejected++; continue; }
    if (seen[ma]) continue;
    seen[ma] = true;
    var ngay = null;
    if (it && typeof it === 'object' && it.ngay) {
      var k = dateKey_(it.ngay);
      if (k !== null && k <= tk && k >= minK) ngay = fmtKey_(k);
    }
    out.push({ ma: ma, goc: validGoc_(it && it.goc, ma), ngay: ngay });
  }
  return { items: out, rejected: rejected };
}

function olderDate_(a, b) {
  var ka = dateKey_(a), kb = dateKey_(b);
  if (ka === null) return b;
  if (kb === null) return a;
  return kb < ka ? b : a;
}

function newRow_(ma, goc, ngay) { return [ma, goc, ngay, CHO, '', '', '', '']; }

/* Gộp / thay thế phần "Chờ đối soát" của kho.
   - Mã đã 'khop' KHÔNG BAO GIỜ bị đưa về 'cho' (chống nạp trùng): bỏ qua.
   - gop:  mã 'cho' đã có giữ nguyên ngày đối soát (lấy ngày cũ hơn nếu file
           mang ngày sớm hơn), mã mới vào 'cho' với ngày hôm nay (hoặc ngày mang theo).
   - thay: phần 'cho' chỉ còn đúng các mã gửi lên (mã đã có giữ ngày cũ);
           mọi mã 'khop' giữ nguyên.                                         */
function mergeKho_(current, items, mode, today) {
  var byCode = {};
  current.forEach(function (r) { byCode[r[C.MA]] = r; });
  var rows = (mode === 'thay' ? current.filter(function (r) { return r[C.TT] === KHOP; }) : current)
    .map(function (r) { return r.slice(); });
  var idx = {};
  rows.forEach(function (r, i) { idx[r[C.MA]] = i; });
  var added = 0, existed = 0, keptCho = {}, daKhop = [];
  items.forEach(function (it) {
    var old = byCode[it.ma];
    if (old && old[C.TT] === KHOP) { daKhop.push({ ma: it.ma, ngayKhop: old[C.NGAY_KHOP] }); return; }
    if (old) {
      existed++;
      keptCho[it.ma] = true;
      var keep = old.slice();
      if (it.ngay) keep[C.NGAY] = olderDate_(keep[C.NGAY], it.ngay);
      if (mode === 'thay') rows.push(keep); else rows[idx[it.ma]] = keep;
    } else {
      added++;
      rows.push(newRow_(it.ma, it.goc, it.ngay || today));
    }
  });
  var removed = 0;
  if (mode === 'thay') current.forEach(function (r) { if (r[C.TT] !== KHOP && !keptCho[r[C.MA]]) removed++; });
  return { rows: rows, added: added, existed: existed, removed: removed, daKhop: daKhop };
}

/* Đối soát: chuyển mã 'cho' có trong danh sách sang 'khop' và ghi nhãn.
   Mã đã 'khop' giữ nguyên (KHÔNG đổi ngay_khop, sàn, gian, loại file cũ).
   Mã không có trong kho bị bỏ qua.                                          */
function reconcileKho_(current, khop, san, today) {
  var map = {};
  khop.forEach(function (it) { if (!map[it.ma]) map[it.ma] = it; });
  var changed = [], already = 0, found = {};
  var rows = current.map(function (r) {
    var it = map[r[C.MA]];
    if (!it) return r;
    found[r[C.MA]] = true;
    if (r[C.TT] === KHOP) { already++; return r; }
    changed.push(r[C.MA]);
    return [r[C.MA], r[C.GOC], r[C.NGAY], KHOP, san, it.gian, it.loai, today];
  });
  var notInKho = Object.keys(map).filter(function (m) { return !found[m]; }).length;
  return { rows: rows, changed: changed, already: already, notInKho: notInKho };
}

/* Dọn kho: 'cho' quá GIU_NGAY ngày kể từ ngay_doi_soat, 'khop' quá GIU_NGAY
   ngày kể từ ngay_khop. "Quá 60 ngày" = đã qua hơn 60 ngày (ngày thứ 61 trở đi).
   Ngày không đọc được thì giữ lại (không xoá thứ không xác định được tuổi). */
function cleanupKho_(current, today, days) {
  var tk = dateKey_(today), cho = 0, khop = 0;
  var rows = current.filter(function (r) {
    var isKhop = r[C.TT] === KHOP;
    var k = dateKey_(isKhop ? (r[C.NGAY_KHOP] || r[C.NGAY]) : r[C.NGAY]);
    if (k === null || daysBetween_(k, tk) <= days) return true;
    if (isKhop) khop++; else cho++;
    return false;
  });
  return { rows: rows, cho: cho, khop: khop };
}

// Dòng kho kiểu cũ (5 cột, có người tải) -> dòng mới 'cho', giữ ngày đối soát.
function migrateRows_(oldRows) {
  return oldRows.filter(function (r) { return r[0]; }).map(function (r) {
    return newRow_(String(r[0]), String(r[1] || r[0]), String(r[2] || ''));
  });
}

/* ----------------- Theo dõi "Sàn báo, kho chưa nhận" ----------------- */

function tdKey_(ma, san) { return ma + '|' + san; }

// Tuần ISO của ngày dd/mm/yyyy: '2026-W44'. Dùng để đếm số TUẦN sàn báo thiếu (chạy lại cùng tuần không tăng).
function tuanIso_(ddmmyyyy) {
  var k = dateKey_(ddmmyyyy);
  var d = new Date(Date.UTC(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100));
  var day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  var y = d.getUTCFullYear();
  var w = Math.ceil(((d - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return y + '-W' + pad2_(w);
}

function boChuaRo_(v, max) { var s = cleanText_(v, max); return s === CHUA_RO ? '' : s; }

// Kiểm tra danh sách mã sàn báo thiếu gửi lên.
function sanitizeTheoDoi_(items) {
  if (!Array.isArray(items)) throw userError_('BAD_ITEMS', 'Danh sách mã sàn báo thiếu không hợp lệ.');
  if (items.length > LIMITS.ITEMS) throw userError_('TOO_MANY', 'Mỗi lần tối đa ' + LIMITS.ITEMS + ' mã.');
  var seen = {}, out = [];
  items.forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    var ma = cleanCode_(it.ma);
    if (!CODE_RE.test(ma) || seen[ma]) return;
    seen[ma] = true;
    out.push({ ma: ma, goc: validGoc_(it.goc, ma), gian: cleanText_(it.gian, LIMITS.GIAN), loai: validLoai_(it.loai),
      ten: cleanText_(it.ten, 300), phanLoai: cleanText_(it.phanLoai, 200), kho: boChuaRo_(it.kho, 30),
      dvvc: boChuaRo_(it.dvvc, 40), lyDo: cleanText_(it.lyDo, 200) });
  });
  return out;
}

/* Ghi nhận một lần đối soát: các mã sàn báo nhưng kho chưa nhận.
   - Mã mới: trạng thái 'thieu', lần đầu = lần cuối = hôm nay, 1 tuần.
   - Mã đã theo dõi: cập nhật lần cuối; sang tuần mới thì +1 tuần; thông tin
     sàn (gian, sản phẩm, ĐVVC, lý do) lấy bản mới nếu có. KHO chỉ điền khi
     đang trống: KHO ghi tay trên trang không bị file sau đè mất.
     Mã 'xong' / 've' giữ trạng thái.                                        */
function mergeTheoDoi_(rows, items, san, today) {
  var tuan = tuanIso_(today), idx = {};
  var out = rows.map(function (r) { return r.slice(); });
  out.forEach(function (r, i) { idx[tdKey_(r[TD.MA], r[TD.SAN])] = i; });
  var them = 0, vanThieu = 0, khac = 0;
  items.forEach(function (it) {
    var i = idx[tdKey_(it.ma, san)];
    if (i === undefined) {
      them++;
      out.push([it.ma, it.goc, san, it.gian, it.loai, it.ten, it.phanLoai, it.kho, it.dvvc, it.lyDo, '',
        TD_THIEU, today, today, '1', tuan, '', '']);
      return;
    }
    var r = out[i];
    if (r[TD.TT] === TD_THIEU) vanThieu++; else khac++;
    r[TD.CUOI] = today;
    if (r[TD.TUAN] !== tuan) { r[TD.SOTUAN] = String((parseInt(r[TD.SOTUAN], 10) || 0) + 1); r[TD.TUAN] = tuan; }
    [[TD.GOC, it.goc], [TD.GIAN, it.gian], [TD.LOAI, it.loai], [TD.TEN, it.ten], [TD.PL, it.phanLoai],
     [TD.DVVC, it.dvvc], [TD.LYDO, it.lyDo]].forEach(function (p) { if (p[1]) r[p[0]] = p[1]; });
    if (!r[TD.KHO] && it.kho) r[TD.KHO] = it.kho;
  });
  return { rows: out, them: them, vanThieu: vanThieu, khac: khac };
}

// Mã đang thiếu mà nay có trong kho -> 'Đã về kho' (ngày về = hôm nay). Trả về khoá các dòng vừa đổi.
function markVe_(rows, khoSet, today) {
  var keys = [];
  var out = rows.map(function (r) {
    if (r[TD.TT] !== TD_THIEU || !khoSet[r[TD.MA]]) return r;
    var x = r.slice(); x[TD.TT] = TD_VE; x[TD.VE] = today;
    keys.push(tdKey_(x[TD.MA], x[TD.SAN]));
    return x;
  });
  return { rows: out, keys: keys };
}

/* Hoàn tác: các dòng do lần ghi bị hoàn tác đánh dấu 'Đã về kho' (vuaVe) mà mã
   không còn trong kho -> trở lại 'thieu'; các dòng đã gỡ ở lần hoàn tác trước
   (hoanTac) mà mã có lại trong kho -> 'Đã về kho' (làm lại).                */
function undoVe_(rows, khoSet, vuaVe, hoanTac, today) {
  var a = {}, b = {}, goLai = [], lamLai = [];
  vuaVe.forEach(function (k) { a[k] = true; });
  hoanTac.forEach(function (k) { b[k] = true; });
  var out = rows.map(function (r) {
    var key = tdKey_(r[TD.MA], r[TD.SAN]), x;
    if (a[key] && r[TD.TT] === TD_VE && !khoSet[r[TD.MA]]) {
      x = r.slice(); x[TD.TT] = TD_THIEU; x[TD.VE] = ''; goLai.push(key); return x;
    }
    if (b[key] && r[TD.TT] === TD_THIEU && khoSet[r[TD.MA]]) {
      x = r.slice(); x[TD.TT] = TD_VE; x[TD.VE] = today; lamLai.push(key); return x;
    }
    return r;
  });
  return { rows: out, goLai: goLai, lamLai: lamLai };
}

/* Dọn: 'thieu' khi sàn KHÔNG báo lại quá GIU_NGAY ngày (tính từ lần cuối sàn báo),
   'Đã về kho' quá GIU_NGAY ngày từ ngày về, 'Đã xử lý' quá GIU_NGAY ngày từ ngày xử lý. */
function cleanupTheoDoi_(rows, today, days) {
  var tk = dateKey_(today), n = 0;
  var out = rows.filter(function (r) {
    var moc = r[TD.TT] === TD_VE ? r[TD.VE] : r[TD.TT] === TD_XONG ? r[TD.XONG] : r[TD.CUOI];
    var k = dateKey_(moc);
    if (k === null || daysBetween_(k, tk) <= days) return true;
    n++;
    return false;
  });
  return { rows: out, xoa: n };
}

/* Sửa một dòng theo dõi từ trang: KHO, ghi chú, hoặc trạng thái
   ('xong' = đánh dấu đã xử lý, 'thieu' = mở lại một dòng đã xử lý).        */
function suaTheoDoi_(rows, ma, san, patch, today) {
  var found = null, doiTT = '';
  var out = rows.map(function (r) {
    if (r[TD.MA] !== ma || r[TD.SAN] !== san) return r;
    var x = r.slice();
    if (patch.kho !== undefined) x[TD.KHO] = boChuaRo_(patch.kho, 30);
    if (patch.ghiChu !== undefined) x[TD.GHI] = cleanText_(patch.ghiChu, 300);
    if (patch.trangThai === TD_XONG && x[TD.TT] !== TD_XONG) { x[TD.TT] = TD_XONG; x[TD.XONG] = today; doiTT = TD_XONG; }
    if (patch.trangThai === TD_THIEU && x[TD.TT] === TD_XONG) { x[TD.TT] = TD_THIEU; x[TD.XONG] = ''; doiTT = TD_THIEU; }
    found = x;
    return x;
  });
  return { rows: out, row: found, doiTT: doiTT };
}

function khoSet_(rows) { var o = {}; rows.forEach(function (r) { o[r[C.MA]] = true; }); return o; }

/* ============================ HÀNH ĐỘNG ============================ */

function actionUpload_(body) {
  var mode = body.cheDo === 'thay' ? 'thay' : (body.cheDo === 'gop' ? 'gop' : null);
  if (!mode) throw userError_('BAD_MODE', 'Chế độ lưu phải là "gop" hoặc "thay".');
  var now = now_(), today = todayStr_(now), nowIso = now.toISOString();
  var s = sanitizeItems_(body.items, today);
  if (!s.items.length) throw userError_('NO_ITEMS', 'Không có mã hợp lệ nào để lưu.');

  var info = readInfo_();
  if (mode === 'thay') checkVersion_(info, body.phienBan);
  var before = readKho_(SHEET_KHO);
  var res = mergeKho_(before, s.items, mode, today);
  if (res.rows.length > LIMITS.KHO_ROWS) throw userError_('KHO_FULL', 'Kho vượt quá ' + LIMITS.KHO_ROWS + ' mã.');

  info.lan_tai_cuoi = nowIso;
  info.so_ma_tai_cuoi = String(s.items.length);
  var detail = (mode === 'thay' ? 'Thay thế phần Chờ đối soát' : 'Gộp vào kho') + ': gửi ' + s.items.length + ' mã, thêm mới ' + res.added +
    ', đã có ' + res.existed + (mode === 'thay' ? ', bỏ ' + res.removed : '') +
    (res.daKhop.length ? ', bỏ qua ' + res.daKhop.length + ' mã đã khớp trước đó' : '') +
    (s.rejected ? ', loại ' + s.rejected + ' mã sai' : '') + '. Kho còn ' + res.rows.length + ' mã.';
  commit_(info, before, res.rows, mode === 'thay' ? 'Tải kho (thay thế)' : 'Tải kho (gộp)', detail, now);
  var st = readState_();
  st.ketQua = { them: res.added, daCo: res.existed, bo: res.removed, daKhop: res.daKhop.length, loai: s.rejected };
  return st;
}

function actionReconcile_(body) {
  var sanKey = body.san;
  if (!SAN[sanKey]) throw userError_('BAD_SAN', 'Sàn không hợp lệ.');
  if (body.xoa !== undefined) throw userError_('OLD_CLIENT', 'Trang đang mở là bản cũ. Hãy tải lại trang (Ctrl+F5) rồi đối soát lại.');
  if (!Array.isArray(body.khop)) throw userError_('BAD_ITEMS', 'Danh sách mã đã khớp không hợp lệ.');
  if (body.khop.length > LIMITS.ITEMS) throw userError_('TOO_MANY', 'Mỗi lần tối đa ' + LIMITS.ITEMS + ' mã.');
  var khop = [];
  body.khop.forEach(function (it) {
    if (!it || typeof it !== 'object') return;
    var ma = cleanCode_(it.ma);
    if (CODE_RE.test(ma)) khop.push({ ma: ma, gian: cleanText_(it.gian, LIMITS.GIAN), loai: validLoai_(it.loai) });
  });
  var now = now_(), today = todayStr_(now);
  var info = readInfo_();
  var before = readKho_(SHEET_KHO);
  var res = reconcileKho_(before, khop, sanKey, today);
  var detail = 'Đối soát ' + SAN[sanKey] + ': chuyển ' + res.changed.length + ' mã sang Đã khớp (gửi ' + khop.length +
    (res.already ? ', ' + res.already + ' mã đã khớp từ trước giữ nguyên' : '') +
    (res.notInKho ? ', ' + res.notInKho + ' mã không có trong kho' : '') + ').';
  if (res.changed.length) {
    commit_(info, before, res.rows, 'Đối soát ' + SAN[sanKey], detail, now);
  } else {
    // Kho không đổi -> không ghi đè bản Hoàn tác, chỉ ghi lịch sử.
    addHistory_(now, 'Đối soát ' + SAN[sanKey], detail);
  }
  var st = readState_();
  st.ketQua = { khop: res.changed.length, daKhop: res.already, khongCo: res.notInKho, gui: khop.length, ngayKhop: today };
  return st;
}

function actionUndo_(body) {
  var info = readInfo_();
  if (info.co_ban_truoc !== '1') throw userError_('NO_UNDO', 'Không có bản trước để hoàn tác.');
  checkVersion_(info, body.phienBan);
  var now = now_();
  var cur = readKho_(SHEET_KHO), prev = readKho_(SHEET_KHO_TRUOC);
  var prevInfo = {};
  try { prevInfo = JSON.parse(info.ban_truoc_thong_tin || '{}') || {}; } catch (err) { prevInfo = {}; }
  var curUpload = uploadInfo_(info);

  // Hoán đổi cả 8 cột (gồm trạng thái, sàn, gian, loại file, ngày khớp).
  writeKho_(SHEET_KHO_TRUOC, cur);
  writeKho_(SHEET_KHO, prev);
  ['lan_tai_cuoi', 'so_ma_tai_cuoi'].forEach(function (k) { info[k] = prevInfo[k] || ''; });
  info.ban_truoc_thong_tin = JSON.stringify(curUpload);
  var vuaVe = [], hoanTac = [];
  try { vuaVe = JSON.parse(info.td_vua_ve || '[]'); hoanTac = JSON.parse(info.td_hoan_tac || '[]'); } catch (err) { vuaVe = []; hoanTac = []; }
  var u = undoVe_(readTd_(), khoSet_(prev), vuaVe, hoanTac, todayStr_(now));
  if (u.goLai.length || u.lamLai.length) writeTd_(u.rows);
  info.td_vua_ve = JSON.stringify(u.lamLai);
  info.td_hoan_tac = JSON.stringify(u.goLai);
  bumpWrite_(info, 'Hoàn tác', now);
  writeInfo_(info);
  addHistory_(now, 'Hoàn tác', 'Đưa kho về bản trước lần ghi gần nhất: ' + cur.length + ' -> ' + prev.length +
    ' mã. Bấm Hoàn tác lần nữa để làm lại.');
  var st = readState_();
  st.ketQua = { truoc: cur.length, sau: prev.length };
  return st;
}

function actionTheoDoi_(body) {
  var sanKey = body.san;
  if (!SAN[sanKey]) throw userError_('BAD_SAN', 'Sàn không hợp lệ.');
  var items = sanitizeTheoDoi_(body.thieu);
  var now = now_(), today = todayStr_(now);
  var res = mergeTheoDoi_(readTd_(), items, sanKey, today);
  if (res.rows.length > TD_ROWS) throw userError_('TD_FULL', 'Danh sách theo dõi vượt quá ' + TD_ROWS + ' mã.');
  if (items.length) {
    writeTd_(res.rows);
    addHistory_(now, 'Theo dõi ' + SAN[sanKey], SAN[sanKey] + ' báo thiếu ' + items.length + ' mã: ' + res.them + ' mã mới, ' +
      res.vanThieu + ' mã vẫn thiếu từ trước' + (res.khac ? ', ' + res.khac + ' mã đã về kho / đã xử lý' : '') + '.');
  }
  var st = readState_();
  st.ketQua = { gui: items.length, them: res.them, vanThieu: res.vanThieu, khac: res.khac };
  return st;
}

function actionSuaTheoDoi_(body) {
  var sanKey = body.san, ma = cleanCode_(body.ma);
  if (!SAN[sanKey]) throw userError_('BAD_SAN', 'Sàn không hợp lệ.');
  if (!CODE_RE.test(ma)) throw userError_('BAD_CODE', 'Mã vận đơn không hợp lệ.');
  var patch = {};
  if (body.kho !== undefined) patch.kho = body.kho;
  if (body.ghiChu !== undefined) patch.ghiChu = body.ghiChu;
  if (body.trangThai !== undefined) {
    if (body.trangThai !== TD_XONG && body.trangThai !== TD_THIEU) throw userError_('BAD_STATUS', 'Trạng thái không hợp lệ.');
    patch.trangThai = body.trangThai;
  }
  var now = now_();
  var res = suaTheoDoi_(readTd_(), ma, sanKey, patch, todayStr_(now));
  if (!res.row) throw userError_('NOT_FOUND', 'Mã ' + ma + ' không có trong danh sách theo dõi ' + SAN[sanKey] + '.');
  writeTd_(res.rows);
  if (res.doiTT) addHistory_(now, 'Theo dõi ' + SAN[sanKey], (res.doiTT === TD_XONG ? 'Đánh dấu đã xử lý: ' : 'Mở lại: ') + ma + '.');
  return readState_();
}

/* ===================== HÀM CHẠY TAY / TRIGGER ===================== */

// Chuyển kho cũ sang mô hình trạng thái. Chạy lại nhiều lần vẫn an toàn.
function migrate() {
  return withLock_(function () { return ensureModel_(); });
}

// Dọn mã quá 60 ngày. Trigger hằng ngày gọi hàm này; cũng có thể chạy tay.
function donKho() {
  return withLock_(function () {
    ensureModel_();
    var now = now_(), today = todayStr_(now);
    var info = readInfo_();
    var before = readKho_(SHEET_KHO);
    var res = cleanupKho_(before, today, GIU_NGAY);
    var td = cleanupTheoDoi_(readTd_(), today, GIU_NGAY);
    if (td.xoa) writeTd_(td.rows);
    var tdNote = td.xoa ? ' Theo dõi sàn báo thiếu: xoá ' + td.xoa + ' dòng quá ' + GIU_NGAY + ' ngày.' : '';
    if (res.cho + res.khop) {
      commit_(info, before, res.rows, 'Dọn kho', 'Dọn mã quá ' + GIU_NGAY + ' ngày: xoá ' + res.cho +
        ' mã Chờ đối soát, ' + res.khop + ' mã Đã khớp. Kho còn ' + res.rows.length + ' mã.' + tdNote, now);
    } else if (td.xoa) {
      addHistory_(now, 'Dọn kho', tdNote.trim());
    }
    return { ok: true, cho: res.cho, khop: res.khop, conLai: res.rows.length, theoDoi: td.xoa };
  });
}

// Chạy MỘT lần: tạo trigger gọi donKho mỗi ngày trong khung 2-3 giờ sáng (giờ Việt Nam).
function taoTriggerDonKho() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'donKho') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('donKho').timeBased().everyDays(1).atHour(2).inTimezone(TZ).create();
  return 'Đã tạo trigger: donKho chạy mỗi ngày khoảng 2-3 giờ sáng.';
}

// Sao lưu hằng tuần: chép KHO vào sheet ẩn SL_yyyy-mm-dd_KHO, giữ SAO_LUU_GIU bản gần nhất.
// Trigger gọi hàm này; cũng chạy tay được (hoặc bấm "Sao lưu ngay" trên trang).
function saoLuuKho() {
  return withLock_(function () { ensureModel_(); return saoLuu_(); });
}

// Chạy MỘT lần: tạo trigger gọi saoLuuKho mỗi Chủ nhật trong khung 3-4 giờ sáng (giờ Việt Nam).
function taoTriggerSaoLuu() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'saoLuuKho') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('saoLuuKho').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).inTimezone(TZ).create();
  return 'Đã tạo trigger: saoLuuKho chạy mỗi Chủ nhật khoảng 3-4 giờ sáng.';
}

function saoLuu_() {
  var now = now_(), ngay = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  var kho = readKho_(SHEET_KHO);
  var ten = 'SL_' + ngay + '_KHO';
  ghiSaoLuu_(ten, KHO_HEADER, kho);
  ghiSaoLuu_('SL_' + ngay + '_THEO_DOI', TD_HEADER, readTd_());   // để tra / chép tay; Khôi phục chỉ đổi KHO
  var xoa = donSaoLuu_(SAO_LUU_GIU);
  var info = readInfo_();
  info.sao_luu_cuoi = now.toISOString();
  writeInfo_(info);
  addHistory_(now, 'Sao lưu', 'Sao lưu ' + kho.length + ' mã kho vào sheet ' + ten + ' (giữ ' + SAO_LUU_GIU + ' bản gần nhất' +
    (xoa ? ', xoá ' + xoa + ' bản cũ' : '') + ').');
  return { ok: true, sheet: ten, soMa: kho.length, xoa: xoa };
}

// Ghi đè một sheet sao lưu (ẩn khỏi thanh tab để không rối mắt).
function ghiSaoLuu_(name, header, rows) {
  var ss = ss_();
  var old = ss.getSheetByName(name);
  if (old) ss.deleteSheet(old);
  var sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, header.length).setValues([header]);
  writeRows_(sh, rows, header.length);
  sh.hideSheet();
}

// Các bản sao lưu hiện có, mới nhất trước: [{ ngay: 'yyyy-mm-dd', soMa }]
function danhSachSaoLuu_() {
  var out = [];
  ss_().getSheets().forEach(function (sh) {
    var m = sh.getName().match(SAO_LUU_RE);
    if (m) out.push({ ngay: m[1], soMa: Math.max(sh.getLastRow() - 1, 0) });
  });
  return out.sort(function (a, b) { return a.ngay < b.ngay ? 1 : a.ngay > b.ngay ? -1 : 0; });
}

// Xoá bản sao lưu cũ, chỉ giữ `giu` bản mới nhất. Trả về số bản đã xoá.
function donSaoLuu_(giu) {
  var ss = ss_(), list = danhSachSaoLuu_(), xoa = 0;
  list.slice(giu).forEach(function (b) {
    var sh = ss.getSheetByName('SL_' + b.ngay + '_KHO');
    if (sh) { ss.deleteSheet(sh); xoa++; }
    var td = ss.getSheetByName('SL_' + b.ngay + '_THEO_DOI');
    if (td) ss.deleteSheet(td);
  });
  return xoa;
}

/* Khôi phục KHO từ một bản sao lưu. Ghi như mọi lần ghi khác (lưu bản trước),
   nên bấm "Hoàn tác" ngay sau đó là quay về như trước khi khôi phục.         */
function actionKhoiPhuc_(body) {
  var ngay = String(body.ngay || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) throw userError_('BAD_DATE', 'Ngày sao lưu không hợp lệ.');
  var sh = ss_().getSheetByName('SL_' + ngay + '_KHO');
  if (!sh) throw userError_('NO_BACKUP', 'Không có bản sao lưu ngày ' + ngay + '.');
  var info = readInfo_();
  checkVersion_(info, body.phienBan);
  var last = sh.getLastRow();
  var rows = (last >= 2 ? sh.getRange(2, 1, last - 1, KHO_HEADER.length).getDisplayValues() : [])
    .filter(function (r) { return CODE_RE.test(String(r[C.MA])); })
    .map(function (r) { var row = r.map(String); if (row[C.TT] !== KHOP) row[C.TT] = CHO; return row; });
  var now = now_();
  var before = readKho_(SHEET_KHO);
  commit_(info, before, rows, 'Khôi phục sao lưu', 'Khôi phục kho từ bản sao lưu ngày ' + ngay + ': ' + before.length + ' -> ' +
    rows.length + ' mã. Bấm Hoàn tác để quay lại như trước khi khôi phục.', now);
  var st = readState_();
  st.ketQua = { truoc: before.length, sau: rows.length, ngay: ngay };
  return st;
}

/* ============================ GHI CHUNG ============================ */

function checkVersion_(info, phienBan) {
  if (String(phienBan) !== String(info.phien_ban || '0')) {
    throw userError_('STALE', 'Kho vừa được người khác thay đổi. Bấm "Làm mới" để xem bản mới nhất rồi thử lại.');
  }
}

function uploadInfo_(info) {
  return { lan_tai_cuoi: info.lan_tai_cuoi || '', so_ma_tai_cuoi: info.so_ma_tai_cuoi || '' };
}

function bumpWrite_(info, hanhDong, now) {
  info.phien_ban = String((parseInt(info.phien_ban, 10) || 0) + 1);
  info.ghi_cuoi = now.toISOString();
  info.hanh_dong_cuoi = hanhDong;
}

// Lưu bản sao trước khi ghi (để Hoàn tác) rồi ghi kho mới + thông tin + lịch sử.
// info.__goc là thông tin lần tải cuối lúc vừa đọc (trước khi hành động sửa info).
function commit_(info, before, after, hanhDong, detail, now) {
  // Mã sàn báo thiếu nay đã có trong kho -> 'Đã về kho'. Nhớ khoá để Hoàn tác gỡ đúng các dòng này.
  var ve = markVe_(readTd_(), khoSet_(after), todayStr_(now));
  if (ve.keys.length) {
    writeTd_(ve.rows);
    detail += ' ' + ve.keys.length + ' mã sàn báo thiếu đang theo dõi đã về kho.';
  }
  info.td_vua_ve = JSON.stringify(ve.keys);
  info.td_hoan_tac = '[]';
  writeKho_(SHEET_KHO_TRUOC, before);
  info.ban_truoc_thong_tin = JSON.stringify(info.__goc);
  info.co_ban_truoc = '1';
  writeKho_(SHEET_KHO, after);
  bumpWrite_(info, hanhDong, now);
  writeInfo_(info);
  addHistory_(now, hanhDong, detail);
}

/* ============================ SHEET I/O ============================ */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name, header) {
  var ss = ss_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.setFrozenRows(1);
  }
  return sh;
}

/* Chuyển một sheet kho kiểu cũ (ma_sach | ma_goc | ngay_doi_soat | nguoi_tai |
   thoi_gian_tai) sang 8 cột mới. Sheet đã đúng cấu trúc thì không làm gì.  */
function migrateSheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) return 0;
  var width = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, width).getDisplayValues()[0];
  if (head[C.TT] === 'trang_thai') return 0;
  var last = sh.getLastRow();
  var old = last >= 2 ? sh.getRange(2, 1, last - 1, width).getDisplayValues() : [];
  var rows = migrateRows_(old);
  sh.getRange(1, 1, Math.max(last, 1), Math.max(width, KHO_HEADER.length)).clearContent();
  sh.getRange(1, 1, 1, KHO_HEADER.length).setValues([KHO_HEADER]);
  writeRows_(sh, rows);
  return rows.length;
}

// Gọi ở đầu mọi lần đọc/ghi (trong khoá). Chỉ tốn 1 lần đọc dòng tiêu đề khi đã đúng cấu trúc.
function ensureModel_() {
  var n = migrateSheet_(SHEET_KHO);
  migrateSheet_(SHEET_KHO_TRUOC);
  migrateHistory_();
  if (n) addHistory_(now_(), 'Chuyển đổi dữ liệu', 'Chuyển kho sang mô hình trạng thái: ' + n + ' mã -> Chờ đối soát, giữ nguyên ngày đối soát.');
  return { ok: true, daChuyen: n };
}

/* Lịch sử kiểu cũ (thoi_gian | nguoi | hanh_dong | chi_tiet) -> bỏ cột người.
   Đã đúng cấu trúc thì không làm gì.                                        */
function migrateHistory_() {
  var sh = ss_().getSheetByName(SHEET_LS);
  if (!sh) return 0;
  var head = sh.getRange(1, 1, 1, 4).getDisplayValues()[0];
  if (head[1] !== 'nguoi') return 0;
  var last = sh.getLastRow();
  var old = last >= 2 ? sh.getRange(2, 1, last - 1, 4).getDisplayValues() : [];
  sh.getRange(1, 1, Math.max(last, 1), 4).clearContent();
  sh.getRange(1, 1, 1, LS_HEADER.length).setValues([LS_HEADER]);
  if (old.length) {
    var rg = sh.getRange(2, 1, old.length, LS_HEADER.length);
    rg.setNumberFormat('@');
    rg.setValues(old.map(function (r) { return [r[0], r[2], r[3]]; }));
  }
  return old.length;
}

function readKho_(name) {
  var sh = sheet_(name, KHO_HEADER);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, KHO_HEADER.length).getDisplayValues()
    .filter(function (r) { return r[C.MA]; })
    .map(function (r) {
      var row = r.map(function (v) { return String(v); });
      if (row[C.TT] !== KHOP) row[C.TT] = CHO;
      return row;
    });
}

// Ghi theo lô LIMITS.BATCH dòng để kho chục nghìn mã vẫn nhanh và không vượt giới hạn.
function writeRows_(sh, rows, width) {
  width = width || KHO_HEADER.length;
  for (var i = 0; i < rows.length; i += LIMITS.BATCH) {
    var chunk = rows.slice(i, i + LIMITS.BATCH);
    var rg = sh.getRange(2 + i, 1, chunk.length, width);
    rg.setNumberFormat('@');   // giữ mã và ngày dạng chữ (không mất số 0 đầu, không đổi thành ngày)
    rg.setValues(chunk);
  }
}

function writeKho_(name, rows) {
  var sh = sheet_(name, KHO_HEADER);
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, KHO_HEADER.length).clearContent();
  writeRows_(sh, rows);
}

function readTd_() {
  var sh = sheet_(SHEET_TD, TD_HEADER);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, TD_HEADER.length).getDisplayValues()
    .filter(function (r) { return r[TD.MA]; })
    .map(function (r) { return r.map(function (v) { return String(v); }); });
}

function writeTd_(rows) {
  var sh = sheet_(SHEET_TD, TD_HEADER);
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, TD_HEADER.length).clearContent();
  writeRows_(sh, rows, TD_HEADER.length);
}

function readInfo_() {
  var sh = sheet_(SHEET_INFO, INFO_HEADER);
  var last = sh.getLastRow(), info = {};
  if (last >= 2) sh.getRange(2, 1, last - 1, 2).getDisplayValues().forEach(function (r) {
    if (r[0] && INFO_BO.indexOf(r[0]) < 0) info[r[0]] = String(r[1]);
  });
  info.__goc = uploadInfo_(info);
  return info;
}

function writeInfo_(info) {
  var sh = sheet_(SHEET_INFO, INFO_HEADER);
  var keys = Object.keys(info).filter(function (k) { return k.indexOf('__') !== 0; }).sort();
  var last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, 2).clearContent();
  if (!keys.length) return;
  var rg = sh.getRange(2, 1, keys.length, 2);
  rg.setNumberFormat('@');
  rg.setValues(keys.map(function (k) { return [k, info[k]]; }));
}

function addHistory_(now, hanhDong, detail) {
  var sh = sheet_(SHEET_LS, LS_HEADER);
  var last = sh.getLastRow();
  var rg = sh.getRange(last + 1, 1, 1, LS_HEADER.length);
  rg.setNumberFormat('@');
  rg.setValues([[now.toISOString(), hanhDong, detail]]);
  var count = last;   // số dòng dữ liệu sau khi thêm = (last + 1) - 1
  if (count > LIMITS.LICH_SU) sh.deleteRows(2, count - LIMITS.LICH_SU);
}

function readHistory_(n) {
  var sh = sheet_(SHEET_LS, LS_HEADER);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var from = Math.max(2, last - n + 1);
  return sh.getRange(from, 1, last - from + 1, LS_HEADER.length).getDisplayValues().reverse()
    .map(function (r) { return { thoiGian: r[0], hanhDong: r[1], chiTiet: r[2] }; });
}

function readState_() {
  var kho = readKho_(SHEET_KHO);
  var info = readInfo_();
  var soKhop = kho.filter(function (r) { return r[C.TT] === KHOP; }).length;
  return {
    ok: true,
    homNay: todayStr_(now_()),
    kho: kho,
    info: {
      phienBan: info.phien_ban || '0',
      soMa: kho.length,
      soCho: kho.length - soKhop,
      soKhop: soKhop,
      giuNgay: GIU_NGAY,
      lanTaiCuoi: info.lan_tai_cuoi ? { thoiGian: info.lan_tai_cuoi, soMa: +info.so_ma_tai_cuoi || 0 } : null,
      ghiCuoi: info.ghi_cuoi ? { thoiGian: info.ghi_cuoi, hanhDong: info.hanh_dong_cuoi || '' } : null,
      coBanTruoc: info.co_ban_truoc === '1',
      saoLuuCuoi: info.sao_luu_cuoi || '',
      saoLuu: danhSachSaoLuu_()
    },
    lichSu: readHistory_(LIMITS.LICH_SU_TRA_VE),
    theoDoi: readTd_()
  };
}
