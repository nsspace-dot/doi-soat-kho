/* =====================================================================
   TheoDoi — theo dõi "Sàn báo, kho chưa nhận" qua các tuần (sheet THEO_DOI
   trên server). Dòng: [ma_sach, ma_goc, san, gian_hang, loai_file, ten_sp,
   phan_loai, kho, dvvc, ly_do, ghi_chu, trang_thai, lan_dau_bao, lan_cuoi_bao,
   so_tuan_bao, tuan_cuoi, ngay_ve, ngay_xu_ly]; trang_thai 'thieu'|'ve'|'xong'.
   Không đụng DOM; dùng cho tab Shopee / TikTok và tab Đã đối soát.
   ===================================================================== */
(function (root, factory) {
  var req = typeof require === 'function' ? require : null;
  var api = factory(root.Common || req('./common.js'), root.TrangThai || req('./trang-thai.js'));
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TheoDoi = api;
})(typeof self !== 'undefined' ? self : this, function (Common, TrangThai) {
  'use strict';

  var COL = { MA: 0, GOC: 1, SAN: 2, GIAN: 3, LOAI: 4, TEN: 5, PL: 6, KHO: 7, DVVC: 8, LYDO: 9, GHI: 10,
    TT: 11, DAU: 12, CUOI: 13, SOTUAN: 14, TUAN: 15, VE: 16, XONG: 17 };
  var THIEU = 'thieu', VE = 've', XONG = 'xong';
  var TT_LABEL = { thieu: 'Đang thiếu', ve: 'Đã về kho', xong: 'Đã xử lý' };
  var CHUA_RO = 'Chưa rõ';
  var LAU = 14;   // thiếu từ 14 ngày trở lên: tô cảnh báo

  function parseVn(s) {
    var m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }
  function soNgay(tu, den) {
    var a = parseVn(tu), b = den ? parseVn(den) : null;
    if (!a) return null;
    if (!b) { var t = new Date(); b = new Date(t.getFullYear(), t.getMonth(), t.getDate()); }
    return Math.round((b - a) / 86400000);
  }
  function key(ma, san) { return ma + '|' + san; }

  // Dòng "Sàn báo, kho chưa nhận" của một lần đối soát -> dữ liệu gửi lên server.
  function payload(missA) {
    return (missA || []).map(function (r) {
      return { ma: r.cleanTid, goc: r.tid, gian: r.shop || '', loai: TrangThai.loaiCuaDong(r), ten: r.prod || '',
        phanLoai: r.variant || '', kho: r.kho && r.kho !== CHUA_RO ? r.kho : '',
        dvvc: r.dvvcTen && r.dvvcTen !== CHUA_RO ? r.dvvcTen : '', lyDo: r.lyDo || '' };
    });
  }

  function toInfo(r) {
    var tt = r[COL.TT] === VE || r[COL.TT] === XONG ? r[COL.TT] : THIEU;
    var den = tt === VE ? r[COL.VE] : tt === XONG ? r[COL.XONG] : '';
    return {
      ma: r[COL.MA], maGoc: r[COL.GOC] || r[COL.MA], san: r[COL.SAN], sanLabel: TrangThai.SAN_LABEL[r[COL.SAN]] || r[COL.SAN],
      gian: r[COL.GIAN], loai: r[COL.LOAI], ten: r[COL.TEN], phanLoai: r[COL.PL], kho: r[COL.KHO], dvvc: r[COL.DVVC],
      lyDo: r[COL.LYDO], ghiChu: r[COL.GHI], trangThai: tt, nhan: TT_LABEL[tt], lanDau: r[COL.DAU], lanCuoi: r[COL.CUOI],
      soTuan: parseInt(r[COL.SOTUAN], 10) || 1, ngayVe: r[COL.VE], ngayXong: r[COL.XONG],
      // số ngày thiếu: từ lần đầu sàn báo đến ngày về kho / ngày xử lý / hôm nay
      soNgay: soNgay(r[COL.DAU], den)
    };
  }

  // Đang thiếu trước, thiếu lâu nhất lên đầu.
  var THU_TU = { thieu: 0, ve: 1, xong: 2 };
  function list(rows) {
    return (rows || []).map(toInfo).sort(function (a, b) {
      return THU_TU[a.trangThai] - THU_TU[b.trangThai] || (b.soNgay || 0) - (a.soNgay || 0) || (a.ma < b.ma ? -1 : a.ma > b.ma ? 1 : 0);
    });
  }
  function map(rows) {
    var m = new Map();
    (rows || []).forEach(function (r) { m.set(key(r[COL.MA], r[COL.SAN]), toInfo(r)); });
    return m;
  }

  /* Bổ sung cho một dòng kết quả đối soát (bản sao): KHO đã ghi tay / đã lưu
     ở lần trước điền vào chỗ "Chưa rõ" (nguồn 'lưu'), kèm thông tin theo dõi. */
  function boSung(rec, m, san) {
    var info = m && m.get(key(rec.cleanTid, san));
    var x = Object.assign({}, rec, { td: info || null });
    if (info && info.kho && (!rec.kho || rec.kho === CHUA_RO)) { x.kho = info.kho; x.khoNguon = 'lưu'; }
    return x;
  }

  // Chữ ngắn cho cột "Theo dõi" ở bảng Sàn báo, kho chưa nhận.
  function nhanNgan(info) {
    if (!info) return 'Mới';
    if (info.trangThai !== THIEU) return info.nhan;
    return info.soTuan > 1 || (info.soNgay || 0) > 0
      ? 'Thiếu từ ' + info.lanDau + ' · ' + info.soTuan + ' tuần' : 'Mới tuần này';
  }

  function options(items) {
    var gian = {};
    items.forEach(function (x) { if (x.gian) gian[x.gian] = true; });
    return { gian: Object.keys(gian).sort(function (a, b) { return a.localeCompare(b, 'vi'); }) };
  }

  // f: { san, gian, trangThai ('' = tất cả), q }
  function filter(items, f) {
    f = f || {};
    var q = Common.sanitizeTrackingId(f.q || '');
    return items.filter(function (x) {
      if (f.san && x.san !== f.san) return false;
      if (f.gian && x.gian !== f.gian) return false;
      if (f.trangThai && x.trangThai !== f.trangThai) return false;
      if (q && x.ma.indexOf(q) < 0) return false;
      return true;
    });
  }

  function dem(items) {
    var d = { thieu: 0, ve: 0, xong: 0, lau: 0 };
    items.forEach(function (x) { d[x.trangThai]++; if (x.trangThai === THIEU && (x.soNgay || 0) >= LAU) d.lau++; });
    return d;
  }

  var HEADER = ['STT', 'Mã vận đơn', 'Sàn', 'Gian hàng', 'Loại file', 'Tên sản phẩm', 'Phân loại', 'KHO', 'ĐVVC', 'Lý do',
    'Ghi chú', 'Trạng thái', 'Sàn báo lần đầu', 'Sàn báo gần nhất', 'Số tuần sàn báo', 'Số ngày thiếu', 'Ngày về kho / xử lý'];
  var CODE_COL = 1;

  function buildWorkbook(items) {
    var XL = Common.xlsx();
    var aoa = [HEADER].concat(items.map(function (x, i) {
      return [i + 1, String(x.maGoc || x.ma), x.sanLabel, x.gian, x.loai, x.ten, x.phanLoai, x.kho || CHUA_RO, x.dvvc, x.lyDo,
        x.ghiChu, x.nhan, x.lanDau, x.lanCuoi, x.soTuan, x.soNgay === null ? '' : x.soNgay, x.ngayVe || x.ngayXong || ''];
    }));
    var ws = XL.utils.aoa_to_sheet(aoa);
    Common.forceTextCol(ws, CODE_COL);
    ws['!cols'] = [{ wch: 6 }, { wch: 24 }, { wch: 9 }, { wch: 22 }, { wch: 12 }, { wch: 36 }, { wch: 18 }, { wch: 9 }, { wch: 14 },
      { wch: 22 }, { wch: 28 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
    var wb = XL.utils.book_new();
    XL.utils.book_append_sheet(wb, ws, 'Theo_doi_san_bao_thieu');
    return wb;
  }

  return { COL: COL, THIEU: THIEU, VE: VE, XONG: XONG, TT_LABEL: TT_LABEL, LAU: LAU, HEADER: HEADER, key: key,
           payload: payload, toInfo: toInfo, list: list, map: map, boSung: boSung, nhanNgan: nhanNgan,
           options: options, filter: filter, dem: dem, buildWorkbook: buildWorkbook };
});
