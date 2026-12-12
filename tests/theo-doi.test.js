'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const TheoDoi = require('../js/core/theo-doi.js');
const { XLSX, roundTrip } = require('./helpers.js');

// [ma, goc, san, gian, loai, ten, phan_loai, kho, dvvc, ly_do, ghi_chu, trang_thai, lan_dau, lan_cuoi, so_tuan, tuan_cuoi, ngay_ve, ngay_xu_ly]
const row = (ma, san, tt, lanDau, extra) => Object.assign(
  [ma, ma, san, 'Shop A', 'Khiếu nại', 'Tranh', 'Đỏ', '', 'SPX Express', 'Đổi ý', '', tt, lanDau, lanDau, '1', '2026-W44', '', ''], extra || {});

test('payload: dòng "Sàn báo, kho chưa nhận" -> dữ liệu gửi lên, bỏ "Chưa rõ"', () => {
  const p = TheoDoi.payload([
    { cleanTid: 'SPXVN0001', tid: 'spxvn-0001', shop: 'Shop A', kind: 'khieunai', loai: 'Khiếu nại', prod: 'Tranh', variant: 'Đỏ',
      kho: 'Chưa rõ', dvvcTen: 'SPX Express', lyDo: 'Đổi ý' },
    { cleanTid: '862330000077', tid: '862330000077', shop: 'Gian T', type: 'giao', loai: 'Giao KTC', prod: 'Lịch', kho: 'VL', dvvcTen: 'Chưa rõ' }
  ]);
  assert.deepEqual(p[0], { ma: 'SPXVN0001', goc: 'spxvn-0001', gian: 'Shop A', loai: 'Khiếu nại', ten: 'Tranh', phanLoai: 'Đỏ', kho: '', dvvc: 'SPX Express', lyDo: 'Đổi ý' });
  assert.deepEqual([p[1].kho, p[1].dvvc, p[1].loai], ['VL', '', 'Giao KTC']);
});

test('list: đang thiếu trước, thiếu lâu nhất lên đầu; số ngày thiếu tính đến ngày về / xử lý', () => {
  const rows = [
    row('VE000001', 'shopee', 've', '01/10/2026', { 16: '11/10/2026' }),
    row('MOI00001', 'shopee', 'thieu', '01/12/2026'),
    row('CU000001', 'tiktok', 'thieu', '01/11/2026', { 14: '5' }),
    row('XONG0001', 'shopee', 'xong', '01/10/2026', { 17: '06/10/2026' })
  ];
  const all = TheoDoi.list(rows);
  assert.deepEqual(all.map((x) => x.ma), ['CU000001', 'MOI00001', 'VE000001', 'XONG0001']);
  assert.deepEqual([all[2].soNgay, all[3].soNgay], [10, 5]);
  assert.deepEqual([all[0].nhan, all[0].soTuan, all[0].sanLabel], ['Đang thiếu', 5, 'TikTok']);
  assert.deepEqual(TheoDoi.dem(all), { thieu: 2, ve: 1, xong: 1, lau: all[1].soNgay >= 14 ? 2 : 1 });
  assert.deepEqual(TheoDoi.filter(all, { trangThai: 'thieu', san: 'shopee' }).map((x) => x.ma), ['MOI00001']);
  assert.deepEqual(TheoDoi.filter(all, { q: 've-0000' }).map((x) => x.ma), ['VE000001']);
  assert.equal(TheoDoi.filter(all, {}).length, 4);
});

test('boSung: KHO đã ghi ở danh sách theo dõi điền vào chỗ "Chưa rõ", không đè KHO đọc từ file', () => {
  const m = TheoDoi.map([row('SPXVN0001', 'shopee', 'thieu', '01/12/2026', { 7: 'NVS' })]);
  const a = TheoDoi.boSung({ cleanTid: 'SPXVN0001', kho: 'Chưa rõ', khoNguon: '' }, m, 'shopee');
  assert.deepEqual([a.kho, a.khoNguon, a.td.kho], ['NVS', 'lưu', 'NVS']);
  const b = TheoDoi.boSung({ cleanTid: 'SPXVN0001', kho: 'TSN', khoNguon: 'file' }, m, 'shopee');
  assert.deepEqual([b.kho, b.khoNguon], ['TSN', 'file']);
  const c = TheoDoi.boSung({ cleanTid: 'SPXVN0001', kho: 'Chưa rõ' }, m, 'tiktok');
  assert.deepEqual([c.kho, c.td], ['Chưa rõ', null], 'theo dõi tách theo sàn');
});

test('nhanNgan: Mới / Mới tuần này / Thiếu từ … · N tuần / Đã về kho', () => {
  assert.equal(TheoDoi.nhanNgan(null), 'Mới');
  const t = new Date(), hom = String(t.getDate()).padStart(2, '0') + '/' + String(t.getMonth() + 1).padStart(2, '0') + '/' + t.getFullYear();
  assert.equal(TheoDoi.nhanNgan(TheoDoi.toInfo(row('A', 'shopee', 'thieu', hom))), 'Mới tuần này');
  assert.equal(TheoDoi.nhanNgan(TheoDoi.toInfo(row('A', 'shopee', 'thieu', '01/10/2026', { 14: '3' }))), 'Thiếu từ 01/10/2026 · 3 tuần');
  assert.equal(TheoDoi.nhanNgan(TheoDoi.toInfo(row('A', 'shopee', 've', '01/10/2026'))), 'Đã về kho');
});

test('Xuất Excel theo dõi: đủ cột, mã khoá Text, KHO trống ghi "Chưa rõ"', () => {
  const items = TheoDoi.list([row('012345678901', 'shopee', 'thieu', '01/12/2026', { 10: 'Đã khiếu nại' })]);
  const back = roundTrip(TheoDoi.buildWorkbook(items));
  const ws = back.Sheets[back.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1 });
  assert.deepEqual(aoa[0], TheoDoi.HEADER);
  assert.deepEqual(aoa[1].slice(1, 13), ['012345678901', 'Shopee', 'Shop A', 'Khiếu nại', 'Tranh', 'Đỏ', 'Chưa rõ', 'SPX Express', 'Đổi ý', 'Đã khiếu nại', 'Đang thiếu', '01/12/2026']);
  assert.equal(ws.B2.t, 's');
  assert.equal(ws.B2.z, '@');
});
