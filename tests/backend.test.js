'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mock.js');

const up = (items, extra) => Object.assign({ action: 'upload', cheDo: 'gop', items }, extra);
const rec = (san, khop, extra) => Object.assign({ action: 'reconcile', san, khop }, extra);
const k = (ma, gian, loai) => ({ ma, gian: gian || 'Gian A', loai: loai || 'Giao KTC' });
const codesOf = (st) => st.kho.map((r) => r[0]).sort();
const byCode = (st) => Object.fromEntries(st.kho.map((r) => [r[0], r]));
const status = (st) => Object.fromEntries(st.kho.map((r) => [r[0], r[3]]));
const KHO_HEADER = ['ma_sach', 'ma_goc', 'ngay_doi_soat', 'trang_thai', 'san', 'gian_hang', 'loai_file', 'ngay_khop'];

test('GET kho trống: tự tạo sheet 8 cột, chưa có lần tải', () => {
  const g = createGas();
  const st = g.get();
  assert.equal(st.ok, true);
  assert.deepEqual(st.kho, []);
  assert.equal(st.info.lanTaiCuoi, null);
  assert.deepEqual([st.info.soMa, st.info.soCho, st.info.soKhop, st.info.giuNgay], [0, 0, 0, 60]);
  assert.deepEqual(g.sheets.KHO.data[0], KHO_HEADER);
});

test('Tải kho (gộp): mã mới vào "cho" với ngày hôm nay, giữ mã có số 0 đầu dạng chữ', () => {
  const g = createGas();
  const st = g.post(up([{ ma: '012345678901', goc: '012345678901' }, { ma: 'spxvn-0001', goc: 'SPXVN-0001' }, { ma: 'AB' }]));
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(st.ketQua, { them: 2, daCo: 0, bo: 0, daKhop: 0, loai: 1 });
  assert.deepEqual(byCode(st)['012345678901'], ['012345678901', '012345678901', '27/10/2026', 'cho', '', '', '', '']);
  assert.equal(byCode(st).SPXVN0001[1], 'SPXVN-0001');
  assert.equal(st.info.lanTaiCuoi.soMa, 2);
});

test('Gộp lần 2: mã "cho" đã có giữ ngày đối soát cũ', () => {
  const g = createGas();
  g.post(up([{ ma: '862330000001' }]));
  g.state.now = new Date('2026-11-03T03:00:00Z');
  const st = g.post(up([{ ma: '862330000001' }, { ma: '862330000002' }]));
  assert.equal(byCode(st)['862330000001'][2], '27/10/2026');
  assert.equal(byCode(st)['862330000002'][2], '03/11/2026');
});

test('Ngày mang theo (chuyển Sổ mã cũ): chỉ nhận ngày hợp lệ, không tương lai, không quá cũ', () => {
  const g = createGas();
  const st = g.post(up([
    { ma: 'AAAA1111', ngay: '03/10/2026' }, { ma: 'AAAA2222', ngay: '31/02/2026' },
    { ma: 'AAAA3333', ngay: '01/12/2026' }, { ma: 'AAAA4444', ngay: '01/01/2020' }, { ma: 'AAAA5555', ngay: '<script>' }
  ]));
  const d = Object.fromEntries(st.kho.map((r) => [r[0], r[2]]));
  assert.deepEqual(d, { AAAA1111: '03/10/2026', AAAA2222: '27/10/2026', AAAA3333: '27/10/2026', AAAA4444: '27/10/2026', AAAA5555: '27/10/2026' });
  const st2 = g.post(up([{ ma: 'AAAA2222', ngay: '20/10/2026' }]));
  assert.equal(byCode(st2).AAAA2222[2], '20/10/2026');
});

test('Đối soát: chuyển sang "khop" + ghi sàn/gian/loại/ngày khớp, KHÔNG xoá khỏi kho', () => {
  const g = createGas();
  g.post(up(['862330000001', '862330000002', 'SPXVN00000004'].map((ma) => ({ ma }))));
  g.state.now = new Date('2026-10-29T03:00:00Z');
  const st = g.post(rec('shopee', [k('862330000001', 'Shop A', 'Đơn hàng'), k('KHONGCOTRONGKHO'), { ma: '!!' }]));
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(st.ketQua, { khop: 1, daKhop: 0, khongCo: 1, gui: 2, ngayKhop: '29/10/2026' });
  assert.deepEqual(codesOf(st), ['862330000001', '862330000002', 'SPXVN00000004'], 'không mã nào bị xoá');
  assert.deepEqual(byCode(st)['862330000001'], ['862330000001', '862330000001', '27/10/2026', 'khop', 'shopee', 'Shop A', 'Đơn hàng', '29/10/2026']);
  assert.deepEqual(status(st), { 862330000001: 'khop', 862330000002: 'cho', SPXVN00000004: 'cho' });
  assert.deepEqual([st.info.soCho, st.info.soKhop], [2, 1]);
  assert.equal(st.lichSu[0].hanhDong, 'Đối soát Shopee');
  assert.match(st.lichSu[0].chiTiet, /chuyển 1 mã sang Đã khớp/);
  assert.equal(g.post(rec('lazada', [])).loi, 'BAD_SAN');
  assert.equal(g.post({ action: 'reconcile', san: 'shopee', xoa: ['862330000002'] }).loi, 'OLD_CLIENT', 'trang cũ gửi "xoa" bị chặn');
  assert.equal(status(g.get())['862330000002'], 'cho');
});

test('Loại file lạ -> "Khác"; gian hàng được làm sạch', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  const st = g.post(rec('tiktok', [{ ma: 'AAAA1111', gian: '<b>Gian\u0007 X</b>' + 'y'.repeat(100), loai: 'Xoá kho' }]));
  const r = byCode(st).AAAA1111;
  assert.equal(r[6], 'Khác');
  assert.ok(!/[<>\u0007]/.test(r[5]) && r[5].length <= 60);
});

test('Đối soát lại: mã đã "khop" giữ nguyên ngay_khop, sàn, gian, loại file cũ', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }, { ma: 'BBBB2222' }]));
  g.post(rec('shopee', [k('AAAA1111', 'Gian cũ', 'Khiếu nại')]));
  g.state.now = new Date('2026-11-05T03:00:00Z');
  const st = g.post(rec('tiktok', [k('AAAA1111', 'Gian mới', 'Trả hàng'), k('BBBB2222', 'Gian T', 'Giao KTC')]));
  assert.deepEqual(st.ketQua, { khop: 1, daKhop: 1, khongCo: 0, gui: 2, ngayKhop: '05/11/2026' });
  assert.deepEqual(byCode(st).AAAA1111.slice(3), ['khop', 'shopee', 'Gian cũ', 'Khiếu nại', '27/10/2026']);
  assert.deepEqual(byCode(st).BBBB2222.slice(3), ['khop', 'tiktok', 'Gian T', 'Giao KTC', '05/11/2026']);
});

test('Chống nạp trùng: mã đã "khop" không bị đưa về "cho" khi nạp lại', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }, { ma: 'BBBB2222' }]));
  g.post(rec('shopee', [k('AAAA1111')]));
  g.state.now = new Date('2026-11-01T03:00:00Z');
  const st = g.post(up([{ ma: 'AAAA1111' }, { ma: 'CCCC3333' }]));
  assert.deepEqual(st.ketQua, { them: 1, daCo: 0, bo: 0, daKhop: 1, loai: 0 });
  assert.equal(status(st).AAAA1111, 'khop');
  assert.equal(byCode(st).AAAA1111[7], '27/10/2026');
  assert.match(st.lichSu[0].chiTiet, /bỏ qua 1 mã đã khớp trước đó/);
});

test('Thay thế: chỉ thay phần "cho", mã "khop" giữ nguyên; cần đúng phiên bản', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }, { ma: 'BBBB2222' }, { ma: 'KKKK0000' }]));
  const s1 = g.post(rec('shopee', [k('KKKK0000')]));
  g.state.now = new Date('2026-11-01T03:00:00Z');
  assert.equal(g.post(up([{ ma: 'CCCC3333' }], { cheDo: 'thay', phienBan: '0' })).loi, 'STALE');
  const st = g.post(up([{ ma: 'BBBB2222' }, { ma: 'CCCC3333' }, { ma: 'KKKK0000' }], { cheDo: 'thay', phienBan: s1.info.phienBan }));
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(codesOf(st), ['BBBB2222', 'CCCC3333', 'KKKK0000']);
  assert.deepEqual(status(st), { BBBB2222: 'cho', CCCC3333: 'cho', KKKK0000: 'khop' });
  assert.equal(byCode(st).BBBB2222[2], '27/10/2026');
  assert.deepEqual(st.ketQua, { them: 1, daCo: 1, bo: 1, daKhop: 1, loai: 0 });
});

test('Đối soát không đổi mã nào: không ghi đè bản Hoàn tác', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  g.post(up([{ ma: 'BBBB2222' }]));
  const st = g.post(rec('tiktok', [k('ZZZZ9999')]));
  const u = g.post({ action: 'undo', phienBan: st.info.phienBan });
  assert.deepEqual(codesOf(u), ['AAAA1111']);
});

test('Hoàn tác khôi phục cả trạng thái và nhãn; bấm lần nữa để làm lại', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }, { ma: 'BBBB2222' }]));
  const s2 = g.post(rec('tiktok', [k('AAAA1111', 'Gian T', 'Trả hàng')]));
  assert.equal(status(s2).AAAA1111, 'khop');
  const u1 = g.post({ action: 'undo', phienBan: s2.info.phienBan });
  assert.equal(u1.ok, true, u1.thongBao);
  assert.deepEqual(byCode(u1).AAAA1111.slice(3), ['cho', '', '', '', '']);
  const u2 = g.post({ action: 'undo', phienBan: u1.info.phienBan });
  assert.deepEqual(byCode(u2).AAAA1111.slice(3), ['khop', 'tiktok', 'Gian T', 'Trả hàng', '27/10/2026']);
  assert.equal(g.post({ action: 'undo', phienBan: '999' }).loi, 'STALE');
  assert.equal(createGas().post({ action: 'undo', phienBan: '0' }).loi, 'NO_UNDO');
});

test('Dọn kho: "cho" quá 60 ngày từ ngày đối soát, "khop" quá 60 ngày từ ngày khớp', () => {
  const g = createGas();
  g.state.now = new Date('2026-08-01T03:00:00Z');
  g.post(up([{ ma: 'CHO0000001' }, { ma: 'KHOP000001' }, { ma: 'KHOP000002' }]));   // ngày đối soát 01/08
  g.state.now = new Date('2026-09-10T03:00:00Z');
  g.post(rec('shopee', [k('KHOP000001')]));                                         // khớp 10/09
  g.state.now = new Date('2026-09-30T03:00:00Z');
  g.post(up([{ ma: 'CHO0000002' }]));                                               // ngày đối soát 30/09
  g.post(rec('tiktok', [k('KHOP000002')]));                                         // khớp 30/09 (đối soát 01/08)

  g.state.now = new Date('2026-09-30T20:00:00Z');   // 01/10 giờ VN: CHO0000001 đúng 61 ngày
  let r = g.ctx.donKho();
  assert.deepEqual([r.cho, r.khop], [1, 0]);
  assert.deepEqual(codesOf(g.get()), ['CHO0000002', 'KHOP000001', 'KHOP000002']);
  // 09/11: KHOP000001 khớp 10/09 -> 60 ngày, chưa dọn
  g.state.now = new Date('2026-11-09T03:00:00Z');
  r = g.ctx.donKho();
  assert.deepEqual([r.cho, r.khop], [0, 0]);
  // 10/11: KHOP000001 = 61 ngày -> dọn. KHOP000002 (đối soát 01/08, khớp 30/09) vẫn giữ: tính từ ngày khớp
  g.state.now = new Date('2026-11-10T03:00:00Z');
  r = g.ctx.donKho();
  assert.deepEqual([r.cho, r.khop], [0, 1]);
  const st = g.get();
  assert.deepEqual(codesOf(st), ['CHO0000002', 'KHOP000002']);
  assert.equal(st.lichSu[0].hanhDong, 'Dọn kho');
  assert.match(st.lichSu[0].chiTiet, /xoá 0 mã Chờ đối soát, 1 mã Đã khớp/);
  // Dọn xong vẫn hoàn tác được
  const u = g.post({ action: 'undo', phienBan: st.info.phienBan });
  assert.deepEqual(codesOf(u), ['CHO0000002', 'KHOP000001', 'KHOP000002']);
  g.state.lockFree = false;
  assert.throws(() => g.ctx.donKho(), /đang ghi kho/);
});

test('taoTriggerDonKho: một trigger hằng ngày 2 giờ sáng giờ VN, chạy lại không nhân đôi', () => {
  const g = createGas();
  g.ctx.taoTriggerDonKho();
  g.ctx.taoTriggerDonKho();
  assert.equal(g.state.triggers.length, 1);
  assert.deepEqual([g.state.triggers[0].fn, g.state.triggers[0].everyDays, g.state.triggers[0].atHour, g.state.triggers[0].tz],
    ['donKho', 1, 2, 'Asia/Ho_Chi_Minh']);
});

test('Migrate: kho cũ 5 cột -> "cho", giữ ngày; chạy lại nhiều lần vẫn an toàn', () => {
  const g = createGas();
  const old = ['ma_sach', 'ma_goc', 'ngay_doi_soat', 'nguoi_tai', 'thoi_gian_tai'];
  for (const name of ['KHO', 'KHO_TRUOC']) {
    const sh = g.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet(name);
    sh.getRange(1, 1, 1, 5).setValues([old]);
    sh.getRange(2, 1, 2, 5).setNumberFormat('@');
    sh.getRange(2, 1, 2, 5).setValues([['012345678901', '012345678901', '03/10/2026', 'Lan', '2026-10-03T01:00:00Z'],
      ['SPXVN0001', 'SPXVN-0001', '20/10/2026', 'Minh', '2026-10-20T01:00:00Z']]);
  }
  const m1 = g.ctx.migrate();
  assert.equal(m1.daChuyen, 2);
  const m2 = g.ctx.migrate();
  assert.equal(m2.daChuyen, 0, 'lần 2 không làm gì');
  const st = g.get();
  assert.deepEqual(g.sheets.KHO.data[0].slice(0, 8), KHO_HEADER);
  assert.deepEqual(st.kho.sort(), [['012345678901', '012345678901', '03/10/2026', 'cho', '', '', '', ''],
    ['SPXVN0001', 'SPXVN-0001', '20/10/2026', 'cho', '', '', '', '']]);
  assert.ok(!JSON.stringify(g.sheets.KHO.data).includes('Lan'), 'cột người tải cũ đã bỏ');
  assert.equal(st.lichSu.filter((h) => h.hanhDong === 'Chuyển đổi dữ liệu').length, 1);
  assert.deepEqual(g.sheets.KHO_TRUOC.data[0].slice(0, 8), KHO_HEADER);
});

test('Migrate tự chạy ở lần gọi đầu (GET), mọi mã cũ thành "cho"', () => {
  const g = createGas();
  const sh = g.ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('KHO');
  sh.getRange(1, 1, 1, 5).setValues([['ma_sach', 'ma_goc', 'ngay_doi_soat', 'nguoi_tai', 'thoi_gian_tai']]);
  sh.getRange(2, 1, 1, 5).setNumberFormat('@');
  sh.getRange(2, 1, 1, 5).setValues([['AAAA1111', 'AAAA1111', '01/10/2026', 'Lan', 'x']]);
  const st = g.get();
  assert.deepEqual(st.kho, [['AAAA1111', 'AAAA1111', '01/10/2026', 'cho', '', '', '', '']]);
  assert.equal(st.info.soCho, 1);
});

test('Kho lớn (12.000 mã): ghi theo lô ≤ 2.000 dòng mỗi lần', () => {
  const g = createGas();
  const items = Array.from({ length: 12000 }, (_, i) => ({ ma: 'MA' + String(i).padStart(8, '0') }));
  const st = g.post(up(items));
  assert.equal(st.ok, true, st.thongBao);
  assert.equal(st.info.soMa, 12000);
  assert.ok(g.sheets.KHO.maxRowsPerWrite <= 2000);
  const r = g.post(rec('tiktok', items.slice(0, 5000).map((x) => k(x.ma))));
  assert.equal(r.ketQua.khop, 5000);
  assert.equal(r.info.soKhop, 5000);
  assert.ok(g.sheets.KHO_TRUOC.maxRowsPerWrite <= 2000);
});

test('Kiểm tra đầu vào: JSON hỏng, quá lớn, hành động lạ, khoá bận', () => {
  const g = createGas();
  assert.equal(g.post('{không phải json').loi, 'BAD_JSON');
  assert.equal(g.post('[1,2]').loi, 'BAD_JSON');
  assert.equal(g.post(up([{ ma: 'AAAA1111' }], { cheDo: 'xoa_het' })).loi, 'BAD_MODE');
  assert.equal(g.post(up('AAAA1111')).loi, 'BAD_ITEMS');
  assert.equal(g.post(up([{ ma: '!!' }])).loi, 'NO_ITEMS');
  assert.equal(g.post(rec('shopee', 'AAAA1111')).loi, 'BAD_ITEMS');
  assert.equal(g.post({ action: 'drop' }).loi, 'BAD_ACTION');
  assert.equal(g.post('x'.repeat(4000001)).loi, 'TOO_BIG');
  const many = Array.from({ length: 20001 }, (_, i) => ({ ma: 'MA' + String(i).padStart(6, '0') }));
  assert.equal(g.post(up(many)).loi, 'TOO_MANY');
  assert.equal(g.post(rec('shopee', many)).loi, 'TOO_MANY');
  g.state.lockFree = false;
  assert.equal(g.post(up([{ ma: 'AAAA1111' }])).loi, 'BUSY');
  assert.equal(g.get().loi, 'BUSY');
});

test('Lịch sử chỉ giữ 500 dòng gần nhất, GET trả 30 dòng mới nhất trước', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  for (let i = 0; i < 510; i++) g.post(rec('tiktok', [k('ZZZZ' + String(i).padStart(4, '0'))]));
  assert.equal(g.sheets.LICH_SU.getLastRow() - 1, 500);
  assert.equal(g.get().lichSu.length, 30);
});

test('Không còn chỗ nào lưu / trả tên người: lịch sử 3 cột, thông tin không có khoá tên', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }], { nguoi: 'Lan' }));            // trang cũ gửi kèm tên: bỏ qua
  g.post(rec('shopee', [k('AAAA1111')], { nguoi: 'Lan' }));
  const st = g.get();
  assert.deepEqual(g.sheets.LICH_SU.data[0], ['thoi_gian', 'hanh_dong', 'chi_tiet']);
  assert.deepEqual(Object.keys(st.lichSu[0]).sort(), ['chiTiet', 'hanhDong', 'thoiGian']);
  assert.deepEqual(Object.keys(st.info.lanTaiCuoi).sort(), ['soMa', 'thoiGian']);
  assert.deepEqual(Object.keys(st.info.ghiCuoi).sort(), ['hanhDong', 'thoiGian']);
  const all = JSON.stringify(st) + JSON.stringify(Object.values(g.sheets).map((x) => x.data));
  assert.ok(!all.includes('Lan') && !/nguoi/.test(all), 'không lưu tên người ở đâu cả');
});

test('Migrate lịch sử cũ có cột người: bỏ cột người, giữ thời gian / hành động / chi tiết; chạy lại an toàn', () => {
  const g = createGas();
  const ss = g.ctx.SpreadsheetApp.getActiveSpreadsheet();
  const ls = ss.insertSheet('LICH_SU');
  ls.getRange(1, 1, 1, 4).setValues([['thoi_gian', 'nguoi', 'hanh_dong', 'chi_tiet']]);
  ls.getRange(2, 1, 1, 4).setNumberFormat('@');
  ls.getRange(2, 1, 1, 4).setValues([['2026-10-20T01:00:00Z', 'Lan', 'Tải kho (gộp)', 'gửi 3 mã']]);
  const info = ss.insertSheet('THONG_TIN');
  info.getRange(1, 1, 3, 2).setNumberFormat('@');
  info.getRange(1, 1, 3, 2).setValues([['khoa', 'gia_tri'], ['nguoi_tai_cuoi', 'Lan'], ['lan_tai_cuoi', '2026-10-20T01:00:00Z']]);
  g.get(); g.get();
  assert.deepEqual(g.sheets.LICH_SU.data.slice(0, 2).map((r) => r.slice(0, 3)),
    [['thoi_gian', 'hanh_dong', 'chi_tiet'], ['2026-10-20T01:00:00Z', 'Tải kho (gộp)', 'gửi 3 mã']]);
  g.post(up([{ ma: 'AAAA1111' }]));
  const all = JSON.stringify(Object.values(g.sheets).map((x) => x.data));
  assert.ok(!all.includes('Lan'), 'tên cũ đã được xoá khỏi Sheet');
  assert.equal(g.get().info.lanTaiCuoi.soMa, 1);
});

/* ---------------- Sao lưu hằng tuần ---------------- */
const slSheets = (g) => Object.keys(g.sheets).filter((n) => /^SL_/.test(n)).sort();

test('Sao lưu: chép KHO (đủ 8 cột) vào sheet ẩn SL_yyyy-mm-dd_KHO, ghi lịch sử và thời gian sao lưu', () => {
  const g = createGas();
  g.post(up([{ ma: '012345678901' }, { ma: 'AAAA1111' }]));
  g.post(rec('shopee', [k('AAAA1111', 'Shop A', 'Đơn hàng')]));
  const r = g.ctx.saoLuuKho();
  assert.deepEqual([r.sheet, r.soMa, r.xoa], ['SL_2026-10-27_KHO', 2, 0]);
  const sh = g.sheets['SL_2026-10-27_KHO'];
  assert.equal(sh.hidden, true, 'sheet sao lưu được ẩn');
  assert.deepEqual(sh.data[0], KHO_HEADER);
  const rows = sh.getRange(2, 1, 2, 8).getDisplayValues();
  assert.deepEqual(rows.find((x) => x[0] === '012345678901').slice(0, 4), ['012345678901', '012345678901', '27/10/2026', 'cho'], 'giữ số 0 đầu, dạng chữ');
  assert.deepEqual(rows.find((x) => x[0] === 'AAAA1111').slice(3, 6), ['khop', 'shopee', 'Shop A']);
  const st = g.get();
  assert.equal(st.info.saoLuuCuoi, '2026-10-27T03:00:00.000Z');
  assert.deepEqual(st.info.saoLuu, [{ ngay: '2026-10-27', soMa: 2 }]);
  assert.equal(st.lichSu[0].hanhDong, 'Sao lưu');
  // Sao lưu lại cùng ngày: ghi đè, không nhân đôi
  g.post(up([{ ma: 'BBBB2222' }]));
  g.ctx.saoLuuKho();
  assert.deepEqual(slSheets(g), ['SL_2026-10-27_KHO', 'SL_2026-10-27_THEO_DOI'], 'kèm bản sao lưu theo dõi');
  assert.equal(g.get().info.saoLuu[0].soMa, 3);
});

test('Sao lưu: chỉ giữ 8 bản gần nhất', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  for (let i = 0; i < 10; i++) {
    g.state.now = new Date(Date.UTC(2026, 9, 4 + 7 * i, 20));   // Chủ nhật 3 giờ sáng giờ VN
    g.ctx.saoLuuKho();
  }
  const list = g.get().info.saoLuu.map((b) => b.ngay);
  assert.equal(list.length, 8);
  assert.equal(list[0], '2026-12-07', 'mới nhất trước');
  assert.equal(list[7], '2026-10-19');
  assert.equal(slSheets(g).filter((n) => /_KHO$/.test(n)).length, 8);
  assert.equal(slSheets(g).filter((n) => /_THEO_DOI$/.test(n)).length, 8, 'bản theo dõi cũ cũng được dọn');
  assert.match(g.get().lichSu[0].chiTiet, /xoá 1 bản cũ/);
});

test('Sao lưu ngay từ trang (action saoLuu) và trigger hằng tuần không nhân đôi', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  const st = g.post({ action: 'saoLuu' });
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(st.info.saoLuu, [{ ngay: '2026-10-27', soMa: 1 }]);
  g.ctx.taoTriggerSaoLuu(); g.ctx.taoTriggerSaoLuu(); g.ctx.taoTriggerDonKho();
  const sl = g.state.triggers.filter((t) => t.fn === 'saoLuuKho');
  assert.equal(sl.length, 1);
  assert.deepEqual([sl[0].weekDay, sl[0].atHour, sl[0].tz], ['SUNDAY', 3, 'Asia/Ho_Chi_Minh']);
  assert.equal(g.state.triggers.length, 2, 'trigger dọn kho vẫn còn');
  g.state.lockFree = false;
  assert.throws(() => g.ctx.saoLuuKho(), /đang ghi kho/);
});

test('Khôi phục từ sao lưu: đúng trạng thái + nhãn, cần đúng phiên bản, Hoàn tác được', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }, { ma: 'BBBB2222' }]));
  g.post(rec('tiktok', [k('AAAA1111', 'Gian T', 'Trả hàng')]));
  g.ctx.saoLuuKho();
  g.state.now = new Date('2026-10-28T03:00:00Z');
  const lo = g.post(up([{ ma: 'CCCC3333' }, { ma: 'DDDD4444' }], { cheDo: 'thay', phienBan: g.get().info.phienBan }));
  assert.deepEqual(codesOf(lo), ['AAAA1111', 'CCCC3333', 'DDDD4444'], 'lỡ thay thế nhầm');
  assert.equal(g.post({ action: 'khoiPhuc', ngay: '2026-10-27', phienBan: '0' }).loi, 'STALE');
  assert.equal(g.post({ action: 'khoiPhuc', ngay: '2026-01-01', phienBan: lo.info.phienBan }).loi, 'NO_BACKUP');
  assert.equal(g.post({ action: 'khoiPhuc', ngay: '../KHO', phienBan: lo.info.phienBan }).loi, 'BAD_DATE');
  const st = g.post({ action: 'khoiPhuc', ngay: '2026-10-27', phienBan: lo.info.phienBan });
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(codesOf(st), ['AAAA1111', 'BBBB2222']);
  assert.deepEqual(byCode(st).AAAA1111.slice(3), ['khop', 'tiktok', 'Gian T', 'Trả hàng', '27/10/2026']);
  assert.equal(st.lichSu[0].hanhDong, 'Khôi phục sao lưu');
  const u = g.post({ action: 'undo', phienBan: st.info.phienBan });
  assert.deepEqual(codesOf(u), ['AAAA1111', 'CCCC3333', 'DDDD4444'], 'Hoàn tác quay về trước khi khôi phục');
});

/* ---------------- Theo dõi "Sàn báo, kho chưa nhận" ---------------- */
const td = (ma, extra) => Object.assign({ ma, goc: ma, gian: 'Shop A', loai: 'Khiếu nại', ten: 'Tranh', phanLoai: 'Đỏ', kho: '', dvvc: 'SPX Express', lyDo: 'Đổi ý' }, extra);
const tdRow = (st, ma, san) => (st.theoDoi || []).find((r) => r[0] === ma && r[2] === (san || 'shopee'));
const TD_HEADER = ['ma_sach', 'ma_goc', 'san', 'gian_hang', 'loai_file', 'ten_sp', 'phan_loai', 'kho', 'dvvc', 'ly_do', 'ghi_chu',
  'trang_thai', 'lan_dau_bao', 'lan_cuoi_bao', 'so_tuan_bao', 'tuan_cuoi', 'ngay_ve', 'ngay_xu_ly'];

test('Theo dõi: ghi mã sàn báo thiếu; chạy lại cùng tuần không tăng số tuần, sang tuần sau thì tăng', () => {
  const g = createGas();
  let st = g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('862330000001'), td('SPXVN0001', { kho: 'Chưa rõ' }), { ma: '!!' }] });
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(st.ketQua, { gui: 2, them: 2, vanThieu: 0, khac: 0 });
  assert.deepEqual(g.sheets.THEO_DOI.data[0], TD_HEADER);
  assert.deepEqual(tdRow(st, '862330000001'), ['862330000001', '862330000001', 'shopee', 'Shop A', 'Khiếu nại', 'Tranh', 'Đỏ', '', 'SPX Express',
    'Đổi ý', '', 'thieu', '27/10/2026', '27/10/2026', '1', '2026-W44', '', '']);
  assert.equal(tdRow(st, 'SPXVN0001')[7], '', '"Chưa rõ" không lưu thành KHO');
  assert.match(st.lichSu[0].chiTiet, /Shopee báo thiếu 2 mã: 2 mã mới, 0 mã vẫn thiếu/);
  g.state.now = new Date('2026-10-29T03:00:00Z');   // cùng tuần 44
  st = g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('862330000001')] });
  assert.deepEqual(st.ketQua, { gui: 1, them: 0, vanThieu: 1, khac: 0 });
  assert.deepEqual(tdRow(st, '862330000001').slice(12, 16), ['27/10/2026', '29/10/2026', '1', '2026-W44']);
  g.state.now = new Date('2026-11-04T03:00:00Z');   // tuần 45
  st = g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('862330000001', { gian: 'Shop A2' })] });
  assert.deepEqual(tdRow(st, '862330000001').slice(12, 16), ['27/10/2026', '04/11/2026', '2', '2026-W45']);
  assert.equal(tdRow(st, '862330000001')[3], 'Shop A2', 'thông tin sàn lấy bản mới');
  // Cùng mã nhưng sàn khác là một dòng riêng
  st = g.post({ action: 'theoDoi', san: 'tiktok', thieu: [td('862330000001', { gian: 'Gian T' })] });
  assert.equal(st.theoDoi.length, 3);
  assert.equal(g.post({ action: 'theoDoi', san: 'lazada', thieu: [] }).loi, 'BAD_SAN');
  assert.equal(g.post({ action: 'theoDoi', san: 'shopee', thieu: 'x' }).loi, 'BAD_ITEMS');
});

test('Theo dõi: KHO ghi tay không bị file sau đè mất; ghi chú, đánh dấu đã xử lý, mở lại', () => {
  const g = createGas();
  g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('AAAA1111')] });
  let st = g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'aaaa-1111', kho: 'NVS', ghiChu: '<b>Đã khiếu nại</b> 05/11' });
  assert.equal(st.ok, true, st.thongBao);
  assert.deepEqual(tdRow(st, 'AAAA1111').slice(7, 12), ['NVS', 'SPX Express', 'Đổi ý', 'bĐã khiếu nại/b 05/11', 'thieu']);
  g.state.now = new Date('2026-11-04T03:00:00Z');
  st = g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('AAAA1111', { kho: 'TSN' })] });
  assert.equal(tdRow(st, 'AAAA1111')[7], 'NVS', 'KHO đã ghi tay được giữ');
  st = g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'AAAA1111', trangThai: 'xong' });
  assert.deepEqual(tdRow(st, 'AAAA1111').slice(11), ['xong', '27/10/2026', '04/11/2026', '2', '2026-W45', '', '04/11/2026']);
  assert.match(st.lichSu[0].chiTiet, /Đánh dấu đã xử lý: AAAA1111/);
  st = g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('AAAA1111')] });
  assert.equal(tdRow(st, 'AAAA1111')[11], 'xong', 'đã xử lý thì sàn báo lại vẫn giữ');
  assert.deepEqual(st.ketQua.khac, 1);
  st = g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'AAAA1111', trangThai: 'thieu' });
  assert.deepEqual(tdRow(st, 'AAAA1111').slice(11, 12).concat(tdRow(st, 'AAAA1111').slice(17)), ['thieu', '']);
  assert.equal(g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'ZZZZ9999', ghiChu: 'x' }).loi, 'NOT_FOUND');
  assert.equal(g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'AAAA1111', trangThai: 've' }).loi, 'BAD_STATUS');
});

test('Theo dõi: mã đang thiếu được nạp vào kho -> "Đã về kho"; Hoàn tác gỡ đúng dấu đó, làm lại thì đánh dấu lại', () => {
  const g = createGas();
  g.post(up([{ ma: 'KHAC0001' }]));
  g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('862330000001'), td('862330000002')] });
  g.post({ action: 'theoDoi', san: 'tiktok', thieu: [td('862330000001')] });
  g.state.now = new Date('2026-11-02T03:00:00Z');
  let st = g.post(up([{ ma: '862330000001' }]));
  assert.deepEqual(tdRow(st, '862330000001').slice(11, 17), ['ve', '27/10/2026', '27/10/2026', '1', '2026-W44', '02/11/2026']);
  assert.equal(tdRow(st, '862330000001', 'tiktok')[11], 've', 'cả dòng của sàn kia');
  assert.equal(tdRow(st, '862330000002')[11], 'thieu');
  assert.match(st.lichSu[0].chiTiet, /2 mã sàn báo thiếu đang theo dõi đã về kho/);
  const u1 = g.post({ action: 'undo', phienBan: st.info.phienBan });
  assert.deepEqual(tdRow(u1, '862330000001').slice(11).filter((x, i) => i === 0 || i === 5), ['thieu', ''], 'Hoàn tác gỡ dấu Đã về kho');
  assert.equal(tdRow(u1, '862330000001', 'tiktok')[11], 'thieu');
  const u2 = g.post({ action: 'undo', phienBan: u1.info.phienBan });
  assert.equal(tdRow(u2, '862330000001')[11], 've', 'làm lại thì đánh dấu lại');
  // Đối soát (chuyển sang Đã khớp) không gỡ dấu: mã vẫn trong kho
  const r = g.post(rec('shopee', [k('862330000001')]));
  assert.equal(tdRow(r, '862330000001')[11], 've');
});

test('Theo dõi: dọn sau 60 ngày (thiếu: từ lần cuối sàn báo; đã về: từ ngày về; đã xử lý: từ ngày xử lý)', () => {
  const g = createGas();
  g.state.now = new Date('2026-08-01T03:00:00Z');
  g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('THIEU001'), td('VE000001'), td('XONG0001'), td('VANBAO01')] });
  g.post(up([{ ma: 'VE000001' }]));
  g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'XONG0001', trangThai: 'xong' });
  g.state.now = new Date('2026-09-20T03:00:00Z');
  g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('VANBAO01')] });   // sàn vẫn báo -> lần cuối 20/09
  g.state.now = new Date('2026-10-01T03:00:00Z');                         // 61 ngày sau 01/08
  const r = g.ctx.donKho();
  assert.equal(r.theoDoi, 3);
  const st = g.get();
  assert.deepEqual(st.theoDoi.map((x) => x[0]), ['VANBAO01']);
  assert.match(st.lichSu[0].chiTiet, /Theo dõi sàn báo thiếu: xoá 3 dòng/);
});

test('Theo dõi: sao lưu kèm sheet SL_yyyy-mm-dd_THEO_DOI; Khôi phục chỉ đổi KHO', () => {
  const g = createGas();
  g.post(up([{ ma: 'AAAA1111' }]));
  g.post({ action: 'theoDoi', san: 'shopee', thieu: [td('BBBB2222')] });
  g.ctx.saoLuuKho();
  const sh = g.sheets['SL_2026-10-27_THEO_DOI'];
  assert.equal(sh.hidden, true);
  assert.deepEqual(sh.data[0], TD_HEADER);
  assert.equal(sh.getRange(2, 1, 1, 1).getDisplayValues()[0][0], 'BBBB2222');
  g.post({ action: 'suaTheoDoi', san: 'shopee', ma: 'BBBB2222', ghiChu: 'sau sao lưu' });
  const st = g.post({ action: 'khoiPhuc', ngay: '2026-10-27', phienBan: g.get().info.phienBan });
  assert.equal(tdRow(st, 'BBBB2222')[10], 'sau sao lưu', 'khôi phục không đè ghi chú theo dõi');
});
