'use strict';
/* Kiểm thử đầu-cuối trên trình duyệt thật (Playwright + Chromium):
   chạy index.html với một máy chủ giả lập Web app (dùng chính Code.gs qua
   tests/gas-mock.js). Thư viện CDN được thay bằng bản trong node_modules để
   chạy được không cần Internet.
   Chạy: npm run test:e2e   (cần cài playwright + chromium)                 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { chromium } = require('playwright');
const XLSX = require('xlsx');
const { createGas } = require('../gas-mock.js');

const ROOT = path.join(__dirname, '..', '..');
const OUT = process.env.E2E_OUT || path.join(ROOT, 'tests', 'e2e', 'out');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function startServer() {
  const gas = createGas();
  gas.state.now = new Date();
  const ctl = { breakPost: false, gas };
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/exec') {
      gas.state.now = new Date();
      if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(gas.get())); }
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        if (ctl.breakPost) { res.writeHead(500, { 'Content-Type': 'text/html', 'Access-Control-Allow-Origin': '*' }); return res.end('<html>Lỗi</html>'); }
        ctl.lastContentType = req.headers['content-type'];
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify(gas.post(body)));
      });
      return;
    }
    const f = path.join(ROOT, decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, () => r({ srv, ctl, port: srv.address().port })));
}

async function newPage(browser, port, configured, viewport) {
  const page = await browser.newPage({ viewport: viewport || { width: 1280, height: 900 }, acceptDownloads: true });
  page.on('pageerror', (e) => { throw e; });
  await page.route('https://cdnjs.cloudflare.com/**', (route) => {
    const u = route.request().url();
    const file = u.includes('xlsx') ? path.join(ROOT, 'node_modules/xlsx/dist/xlsx.full.min.js')
      : u.includes('html2canvas') ? path.join(ROOT, 'node_modules/html2canvas/dist/html2canvas.min.js')
      : path.join(ROOT, 'node_modules/chart.js/dist/chart.umd.js');
    route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' });
  });
  await page.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '', contentType: 'text/css' }));
  // Luôn thay js/config.js: không bao giờ gọi Web app thật khi chạy test.
  await page.route('**/js/config.js', (r) => r.fulfill({
    body: "var API_URL = '" + (configured ? 'http://localhost:' + port + '/exec' : '') + "';", contentType: 'text/javascript' }));
  await page.goto('http://localhost:' + port + '/');
  return page;
}

function xlsxFile(name, aoa) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'S');
  return { name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) };
}

async function readDownload(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  const p = await dl.path();
  return { name: dl.suggestedFilename(), wb: XLSX.read(fs.readFileSync(p), { type: 'buffer', cellNF: true }) };
}

async function modalClick(page, label) {
  await page.locator('.modal').waitFor();
  await page.locator('.modal-actions button', { hasText: label }).click();
}

const codes = (ctl) => ctl.gas.get().kho.map((r) => r[0]).sort();
const cho = (ctl) => ctl.gas.get().kho.filter((r) => r[3] === 'cho').map((r) => r[0]).sort();
const row = (ctl, ma) => ctl.gas.get().kho.find((r) => r[0] === ma);

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const { srv, ctl, port } = await startServer();
  const browser = await chromium.launch();
  const steps = [];
  const step = (s) => { steps.push(s); console.log('✓ ' + s); };
  try {
    /* ---- Chưa cấu hình API_URL: hiện hướng dẫn, không lỗi ---- */
    let page = await newPage(browser, port, false);
    await page.locator('#khoStatus .guide-box').waitFor();
    assert.match(await page.locator('#khoStatus').innerText(), /js\/config\.js/);
    await page.screenshot({ path: path.join(OUT, '0-chua-cau-hinh.png'), fullPage: false });
    await page.close();
    step('Chưa cấu hình: hiện hướng dẫn thay vì lỗi');

    /* ---- Đã cấu hình ---- */
    page = await newPage(browser, port, true);
    await page.locator('#st_lastTime', { hasText: 'Chưa có' }).waitFor();
    assert.equal(await page.textContent('#st_count'), '0');
    assert.match(await page.locator('#st_week').innerText(), /Chưa tải kho tuần này/);
    step('Kho trống: nhãn vàng "Chưa tải kho tuần này"');

    // Tab Kho: dán Zalo + file
    await page.fill('#kho_input', [
      '[20/10/2026 09:15:02] Kho HN: mã hoàn',
      '[QR]: 862330000001', '[C128] 862330000002', '[QR]: SPXVN00000004', '[QR]: 862330000001', '[QR]: ABC', 'rác'
    ].join('\n'));
    await page.setInputFiles('#kho_inp', [xlsxFile('scan.xlsx', [['Báo cáo'], [], ['Symbology', 'Code', 'Timestamp'], ['QR', 'VNGH00000003', 1729500000000], ['QR', 'XOAMANAY01', 1]])]);
    assert.ok(await page.locator('#kho_step2.is-idle').count(), 'bước 2 mờ khi chưa xử lý');
    assert.ok(await page.locator('#kho_step3.is-idle').count(), 'bước 3 mờ khi chưa xử lý');
    await page.click('text=Xử lý & xem trước');
    await page.locator('#kho_step2:not(.is-idle) #kho_results').waitFor();
    await page.locator('#kho_step3:not(.is-idle)').waitFor();
    assert.equal(await page.textContent('#kho_sUnique'), '5');
    assert.equal(await page.textContent('#kho_sDup'), '1');
    assert.equal(await page.textContent('#kho_sNew'), '5');
    await page.click('.del-btn[data-code="XOAMANAY01"]');
    assert.equal(await page.textContent('#kho_sUnique'), '4');
    await page.screenshot({ path: path.join(OUT, '1-kho-xem-truoc.png'), fullPage: true });
    await page.click('#kho_btnSave');
    await page.locator('#st_lastTime', { hasText: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ }).waitFor();
    assert.equal(await page.textContent('#st_count'), '4');
    assert.equal(await page.textContent('#st_lastSub'), '4 mã trong kho');
    assert.match(await page.locator('#st_week').innerText(), /Đã có người tải kho/);
    assert.equal(await page.textContent('#st_old'), '0');
    assert.ok(!(await page.locator('#st_oldCard.is-warn').count()));
    assert.ok(await page.locator('#kho_step2.is-idle').count(), 'lưu xong thì bước 2 về trạng thái chờ');
    assert.equal(ctl.lastContentType, 'text/plain;charset=utf-8');
    assert.deepEqual(codes(ctl), ['862330000001', '862330000002', 'SPXVN00000004', 'VNGH00000003']);
    assert.equal(await page.inputValue('#kho_input'), '', 'lưu xong thì xoá bản nháp');
    step('Tab Kho: tách Zalo + file, xoá mã sai, gộp trùng, lưu, dòng trạng thái xanh');

    // Lưu lần 2 khi kho đã có dữ liệu -> hỏi Gộp / Thay thế
    await page.fill('#kho_input', '[QR]: 862330000001\n[QR]: GYABC123');
    await page.click('text=Xử lý & xem trước');
    assert.equal(await page.textContent('#kho_sNew'), '1');
    await page.click('#kho_btnSave');
    await page.locator('.modal', { hasText: 'Gộp thêm vào kho' }).waitFor();
    await page.screenshot({ path: path.join(OUT, '2-hoi-gop-thay.png') });
    await modalClick(page, 'Gộp thêm vào kho');
    await page.locator('#st_count', { hasText: '5' }).waitFor();
    step('Kho có dữ liệu: hỏi Gộp/Thay thế, gộp giữ mã cũ');

    // Lỗi máy chủ: báo rõ, giữ nguyên dữ liệu vừa nhập
    ctl.breakPost = true;
    await page.fill('#kho_input', '[QR]: MOIMOI0001');
    await page.click('text=Xử lý & xem trước');
    await page.click('#kho_btnSave');
    await modalClick(page, 'Gộp thêm vào kho');
    await page.locator('.modal', { hasText: 'Chưa lưu được' }).waitFor();
    assert.match(await page.locator('.modal').innerText(), /trang web thay vì dữ liệu/);
    await modalClick(page, 'Đã hiểu');
    assert.equal(await page.inputValue('#kho_input'), '[QR]: MOIMOI0001');
    assert.equal(await page.textContent('#kho_sUnique'), '1');
    ctl.breakPost = false;
    await page.click('text=Xoá hết');
    step('API lỗi: báo rõ, không mất dữ liệu vừa nhập');

    /* ---- Tab Shopee ---- */
    await page.click('#platBtn_sp');
    const tpl = await readDownload(page, () => page.click('#pane_sp >> text=Tải file mẫu'));
    const tplRows = XLSX.utils.sheet_to_json(tpl.wb.Sheets[tpl.wb.SheetNames[0]], { header: 1, blankrows: false }).filter((r) => r.some((v) => v !== ''));
    assert.deepEqual(tplRows[0], ['Tuần đối soát', 'KHO', 'Mã vận đơn', 'Gian hàng Shopee', 'Loại tệp tin', 'Tên sản phẩm', 'Phân loại']);
    assert.equal(tplRows.length, 2);
    step('Shopee: tải file mẫu đúng bộ cột');

    await page.setInputFiles('#sp_inp1', [xlsxFile('Shop_A.xlsx', [
      ['Mã đơn hàng', 'Mã vận đơn', 'Đơn vị vận chuyển', 'Tên sản phẩm', 'Tên phân loại hàng', 'Tổng giá trị đơn hàng', 'Tỉnh/Thành phố', 'Ngày đặt hàng'],
      ['DH1', '862330000001', 'J&T', 'Lịch 2027', 'Đỏ', '135150.00', 'Hà Nội', '2026-11-02 09:00'],
      ['DH2', 'SPXVN00000004', 'SPX', 'Áo', 'M', '50000.00', 'HCM', '2026-11-05 09:00'],
      ['DH3', 'SPXVN99999999', 'Nhanh-SPX Express', 'Quần', 'L', '70000.00', 'HCM', '2026-11-08 09:00']
    ])]);
    // Nhãn của file: gian đoán từ tên file, loại file đoán sẵn — sửa được
    assert.equal(await page.inputValue('#sp_list1 .file-gian'), 'Shop A');
    assert.equal(await page.inputValue('#sp_list1 .file-loai'), 'Đơn hàng');
    assert.deepEqual(await page.$$eval('#sp_list1 .file-loai option', (o) => o.map((x) => x.textContent)),
      ['Giao KTC', 'Trả hàng', 'Đơn hàng', 'Khiếu nại', 'Khác']);
    assert.ok(await page.isVisible('#sp_empty'), 'chưa đối soát: hiện trạng thái rỗng');
    assert.ok(!(await page.isVisible('#sp_results')));
    await page.click('#sp_btnRun');
    await page.locator('.modal', { hasText: 'Sẽ chuyển 2 mã sang Đã khớp. Đồng ý?' }).waitFor();
    await page.screenshot({ path: path.join(OUT, '3-shopee-xac-nhan.png') });
    await modalClick(page, 'Chuyển 2 mã');
    await page.locator('#sp_syncBox.done').waitFor();
    assert.deepEqual(cho(ctl), ['862330000002', 'GYABC123', 'VNGH00000003']);
    assert.equal(codes(ctl).length, 5, 'mã khớp KHÔNG bị xoá khỏi kho');
    assert.deepEqual(row(ctl, '862330000001').slice(3, 7), ['khop', 'shopee', 'Shop A', 'Đơn hàng']);
    assert.equal(await page.textContent('#sp_mMissA'), '1');
    assert.ok(!(await page.isVisible('#sp_empty')), 'có kết quả: ẩn trạng thái rỗng');
    assert.deepEqual(await Promise.all(['Matched', 'MissA', 'MissB', 'Old'].map((k) => page.textContent('#sp_sum' + k))), ['2', '1', '3', '0']);
    assert.ok(!(await page.locator('#sp_sumOldCard.is-warn').count()));
    const ls = ctl.gas.get().lichSu[0];
    assert.equal(ls.hanhDong, 'Đối soát Shopee');
    assert.deepEqual(Object.keys(ls).sort(), ['chiTiet', 'hanhDong', 'thoiGian'], 'lịch sử không có tên người');
    assert.match(ls.chiTiet, /chuyển 2 mã sang Đã khớp/);
    await page.screenshot({ path: path.join(OUT, '4-shopee-ket-qua.png'), fullPage: true });
    // Tab con "Đã khớp kho (N)" thay cho khối "Vừa khớp lần này" cũ
    assert.equal(await page.locator('#sp_vkCard').count(), 0, 'đã bỏ khối Vừa khớp riêng');
    assert.equal(await page.locator('#sp_btn-tabC').innerText(), 'Đã khớp kho (2)');
    await page.click('#sp_btn-tabC');
    assert.deepEqual(await page.$$eval('#sp_tabC thead th', (t) => t.map((x) => x.textContent)), ['STT', 'Gian hàng', 'Loại file', 'Mã vận đơn', 'Ngày đối soát']);
    assert.equal(await page.locator('#sp_tbodyC tr').count(), 2);
    assert.match(await page.locator('#sp_tbodyC tr').first().innerText(), /^1\s+Shop A\s+Đơn hàng\s+862330000001\s*Vừa khớp\s+\d{2}\/\d{2}\/\d{4}$/);
    assert.match(await page.textContent('#sp_kcNote'), /^Đã chuyển sang Đã khớp ngày \d{2}\/\d{2}\/\d{4}$/);
    assert.match(await page.textContent('#sp_kcSummary'), /2 mã khớp kho: 2 vừa khớp lần này, 0 đã khớp từ trước/);
    await page.fill('#sp_searchC', 'spxvn-0000');
    assert.equal(await page.locator('#sp_tbodyC tr').count(), 1);
    const exC = await readDownload(page, () => page.click('#sp_btnExportC'));
    const exCws = exC.wb.Sheets[exC.wb.SheetNames[0]];
    assert.deepEqual(XLSX.utils.sheet_to_json(exCws, { header: 1 }).map((r) => r.slice(0, 4)),
      [['STT', 'Gian hàng', 'Loại file', 'Mã vận đơn'], [1, 'Shop A', 'Đơn hàng', 'SPXVN00000004']], 'xuất theo ô tìm');
    assert.equal(exCws.D2.z, '@');
    await page.fill('#sp_searchC', 'khongco');
    assert.match(await page.locator('#sp_tbodyC').innerText(), /Không có mã nào khớp ô tìm/);
    await page.fill('#sp_searchC', '');
    await page.screenshot({ path: path.join(OUT, '4b-shopee-da-khop-kho.png'), fullPage: false });
    await page.click('#sp_btn-tabA');
    step('Shopee: xác nhận "Sẽ chuyển N mã sang Đã khớp", mã khớp chuyển trạng thái (không xoá), tab con "Đã khớp kho (2)" có tìm, phân trang, xuất Excel theo ô tìm, lịch sử không tên');

    // Bảng "Sàn báo, kho chưa nhận" có thêm cột ĐVVC + Lý do
    assert.deepEqual(await page.$$eval('#sp_tabA thead th', (t) => t.map((x) => x.textContent)),
      ['STT', 'Gian hàng', 'Loại file', 'Mã vận đơn', 'Mã đơn hàng', 'Tên sản phẩm', 'Tỉnh/Thành', 'KHO', 'ĐVVC', 'Lý do', 'Theo dõi']);
    assert.match(await page.locator('#sp_tbodyA tr').first().innerText(), /SPXVN99999999.*Chưa rõ\s+SPX Express\s+Giao thất bại\s+Mới tuần này/s);
    // Theo dõi qua các tuần: mã thiếu đã tự lưu lên server
    assert.match(await page.textContent('#sp_tdBox'), /Đã lưu theo dõi: 1 mã mới, 0 mã vẫn thiếu từ trước/);
    assert.deepEqual(ctl.gas.get().theoDoi.map((r) => [r[0], r[2], r[11]]), [['SPXVN99999999', 'shopee', 'thieu']]);
    // Nút xuất hỏi "Tuần đối soát": điền sẵn theo ngày trong file, sửa được
    await page.click('#sp_btnExportA');
    await page.locator('.modal', { hasText: 'Tuần đối soát' }).waitFor();
    assert.equal(await page.inputValue('.modal-input'), '02/11 - 08/11', 'điền sẵn theo khoảng ngày trong file');
    await page.screenshot({ path: path.join(OUT, '4c-hoi-tuan-doi-soat.png') });
    await page.fill('.modal-input', '03/11 - 09/11');
    const exA = await readDownload(page, () => modalClick(page, 'Xuất Excel'));
    const exRows = XLSX.utils.sheet_to_json(exA.wb.Sheets[exA.wb.SheetNames[0]], { header: 1, defval: '' });
    assert.deepEqual(exRows[0], ['Tuần đối soát', 'KHO', 'Mã vận đơn', 'Gian hàng', 'Loại tệp tin', 'Tên sản phẩm', 'Phân loại',
      'Thời gian trả trên hệ thống', 'ĐVVC', 'Lý do']);
    assert.deepEqual(exRows[1], ['03/11 - 09/11', 'Chưa rõ', 'SPXVN99999999', 'Shop A', 'Đơn hàng', 'Quần', 'L', '2026-11-08 09:00', 'SPX Express', 'Giao thất bại']);
    assert.equal(exA.wb.Sheets[exA.wb.SheetNames[0]].C2.z, '@');
    // Chép bảng: TSV có tiêu đề, nhớ tuần vừa nhập
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.click('#sp_btnCopyA');
    assert.equal(await page.inputValue('.modal-input'), '03/11 - 09/11', 'nhớ tuần vừa nhập');
    await modalClick(page, 'Chép bảng');
    await page.locator('#toast.show', { hasText: 'Đã chép 1 dòng' }).waitFor();
    const tsv = (await page.evaluate(() => navigator.clipboard.readText())).split('\n').map((l) => l.split('\t'));
    assert.deepEqual(tsv, exRows.slice(0, 2), 'TSV giống hệt file Excel');
    step('Shopee: bảng có cột ĐVVC + Lý do; xuất hỏi "Tuần đối soát", file đúng 10 cột của bảng theo dõi; "Chép bảng" ra TSV có tiêu đề');

    // Đối soát lại cùng file: mã đã khớp vẫn tính là khớp, không hỏi, không đổi ngày khớp / nhãn cũ
    const before1 = row(ctl, '862330000001').join('|');
    await page.locator('#sp_list1 .file-gian').fill('Shop A sửa tên');
    await page.click('#sp_btnRun');
    await page.locator('#sp_syncBox.done', { hasText: 'Không có mã Chờ đối soát nào khớp' }).waitFor();
    assert.equal(await page.locator('.modal').count(), 0, 'không hỏi khi không có gì để chuyển');
    assert.equal(await page.textContent('#sp_sumMatched'), '2');
    assert.equal(await page.textContent('#sp_mRate'), '67%');
    assert.equal(row(ctl, '862330000001').join('|'), before1, 'không đổi ngày khớp, gian, loại file cũ');
    assert.equal(await page.locator('#sp_btn-tabC').innerText(), 'Đã khớp kho (2)', 'mã đã khớp từ trước vẫn tính');
    await page.click('#sp_btn-tabC');
    assert.equal(await page.locator('#sp_tbodyC tr').count(), 2);
    assert.equal(await page.locator('#sp_tbodyC .kc-tag', { hasText: 'Đã khớp từ trước' }).count(), 2);
    assert.match(await page.locator('#sp_tbodyC').innerText(), /Shop A sửa tên/, 'gian theo nhãn file vừa gán');
    assert.ok(!(await page.isVisible('#sp_kcNote')), 'không có mã nào vừa khớp');
    await page.click('#sp_btn-tabA');
    step('Đối soát lại: mã đã khớp vẫn tính là khớp, không báo lỗi, không đổi ngày khớp / nhãn cũ');

    /* ---- Tab TikTok ---- */
    await page.click('#platBtn_tt');
    await page.setInputFiles('#tt_inp1', [xlsxFile('TIKTOK_Gian_1_giao.xlsx', [
      ['Order ID', 'Tracking ID', 'Product Name', 'Variation', 'Shipping Provider', 'Order Amount', 'Payment Method'],
      ['O1', '862330000002', 'Lịch', 'Xanh', 'J&T', '50000', 'Cash on delivery'],
      ['O2', 'GYABC123', 'Lịch', 'Xanh', 'GHN', '50000', 'Cash on delivery'],
      ['O3', '862330000077', 'Lịch', 'Vàng', 'J&T', '50000', 'Cash on delivery']
    ])]);
    assert.equal(await page.inputValue('#tt_list1 .file-gian'), 'Gian 1 giao');
    assert.equal(await page.inputValue('#tt_list1 .file-loai'), 'Giao KTC');
    await page.locator('#tt_list1 .file-gian').fill('Gian Một');
    await page.selectOption('#tt_list1 .file-loai', 'Giao KTC');
    await page.click('#tt_btnRun');
    await page.locator('.modal', { hasText: 'Sẽ chuyển 1 mã sang Đã khớp. Đồng ý?' }).waitFor();
    await modalClick(page, 'Huỷ');
    await page.locator('#tt_syncBox.pending').waitFor();
    assert.equal(cho(ctl).length, 3, 'huỷ thì kho không đổi');
    await page.click('#tt_syncBox button');
    await page.locator('#tt_syncBox.done').waitFor();
    assert.deepEqual(cho(ctl), ['GYABC123', 'VNGH00000003'], 'GY bị lọc vẫn Chờ đối soát');
    assert.deepEqual(row(ctl, '862330000002').slice(3, 7), ['khop', 'tiktok', 'Gian Một', 'Giao KTC'], 'gian sửa tay đi theo mã');
    assert.equal(await page.textContent('#tt_mFiltered'), '1');
    assert.equal(await page.locator('#tt_btn-tabC').innerText(), 'Đã khớp kho (1)', 'GY bị lọc và mã không có trong kho không tính');
    await page.click('#tt_btn-tabC');
    assert.match(await page.locator('#tt_tbodyC').innerText(), /^1\s+Gian Một\s+Giao KTC\s+862330000002\s*Vừa khớp/);
    await page.click('#tt_btn-tabA');
    step('TikTok: huỷ không đổi kho; ghi lại chỉ chuyển mã TikTok, GY bị lọc vẫn Chờ đối soát, gian sửa tay đi theo mã');

    assert.deepEqual(await page.$$eval('#tt_tabA thead th', (t) => t.map((x) => x.textContent)),
      ['STT', 'Gian hàng', 'Loại file', 'Mã vận đơn (Tracking ID)', 'KHO', 'ĐVVC', 'Lý do', 'Theo dõi']);
    assert.match(await page.locator('#tt_tbodyA tr').first().innerText(), /862330000077\s+VL\s*đoán\s+J&T Express/);
    await page.click('#tt_btnExportA');
    await page.locator('.modal', { hasText: 'Tuần đối soát' }).waitFor();
    assert.match(await page.inputValue('.modal-input'), /^\d{2}\/\d{2} - \d{2}\/\d{2}$/, 'file không có ngày: lấy tuần T2-CN vừa qua');
    const ttA = await readDownload(page, () => modalClick(page, 'Xuất Excel'));
    const ttRows = XLSX.utils.sheet_to_json(ttA.wb.Sheets[ttA.wb.SheetNames[0]], { header: 1, defval: '' });
    assert.equal(ttRows[0].length, 10);
    assert.deepEqual(ttRows[1].slice(1), ['VL', '862330000077', 'Gian Một', 'Giao KTC', 'Lịch', 'Vàng', '', 'J&T Express', '']);
    step('TikTok: bảng có cột ĐVVC + Lý do, xuất đúng 10 cột (kho đoán theo tên SP)');

    // Đòi ĐVVC: file Excel + nút chép tin nhắn từng kho × ĐVVC
    const dv = await readDownload(page, () => page.click('#tt_btnDvvc'));
    assert.match(dv.name, /^Doi_DVVC_TikTok_\d{4}-\d{2}-\d{2}\.xlsx$/);
    assert.deepEqual(dv.wb.SheetNames, ['Tổng hợp', 'Kho VL', 'Tin nhắn']);
    assert.deepEqual(XLSX.utils.sheet_to_json(dv.wb.Sheets['Tổng hợp'], { header: 1 }).slice(0, 3), [['KHO \\ ĐVVC', 'J&T Express', 'Tổng'], ['VL', 1, 1], ['Tổng', 1, 1]]);
    assert.deepEqual(XLSX.utils.sheet_to_json(dv.wb.Sheets['Kho VL'], { header: 1, defval: '' })[1].slice(0, 7), [1, '862330000077', 'J&T Express', 'Gian Một', 'Giao KTC', 'O3', 'Lịch']);
    assert.equal(dv.wb.Sheets['Kho VL'].B2.z, '@');
    await page.click('#tt_dvvcBox summary');
    assert.match(await page.locator('#tt_dvvcBox .dvvc-row').innerText(), /KHO VL · J&T Express · 1 kiện \(1 giao KTC, 0 trả hàng\)/);
    await page.click('#tt_dvvcBox .dvvc-copy');
    await page.locator('#toast.show', { hasText: 'Đã chép tin nhắn [J&T Express] KHO VL' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()),
      '[J&T Express] KHO VL – nhờ kiểm tra & hoàn trả 1 kiện chưa về kho (1 giao không thành công, 0 trả hàng):\n862330000077');
    step('Đòi ĐVVC (TikTok): file có Tổng hợp + sheet từng kho + Tin nhắn, nút "Chép tin nhắn" theo kho × ĐVVC');

    /* ---- Tab Đã đối soát ---- */
    await page.click('#platBtn_ds');
    await page.locator('#ds_count', { hasText: '3 / 3 mã đã khớp' }).waitFor();
    assert.match(await page.textContent('#ds_giu'), /Giữ 60 ngày rồi tự dọn/);
    assert.deepEqual(await page.$$eval('#ds_subA thead th', (t) => t.map((x) => x.textContent)),
      ['STT', 'Mã vận đơn', 'Sàn', 'Gian hàng', 'Loại file', 'Ngày đối soát', 'Ngày khớp']);
    await page.selectOption('#ds_san', 'tiktok');
    assert.equal(await page.textContent('#ds_count'), '1 / 3 mã đã khớp');
    assert.match(await page.locator('#ds_tbody').innerText(), /862330000002\s+TikTok\s+Gian Một\s+Giao KTC/);
    const dsx = await readDownload(page, () => page.click('#ds_export'));
    const dsRows = XLSX.utils.sheet_to_json(dsx.wb.Sheets[dsx.wb.SheetNames[0]], { header: 1 });
    assert.equal(dsRows.length, 2, 'xuất đúng bộ lọc đang chọn');
    assert.equal(dsRows[1][1], '862330000002');
    assert.equal(dsx.wb.Sheets[dsx.wb.SheetNames[0]].B2.z, '@');
    await page.selectOption('#ds_san', '');
    const weeks = await page.$$eval('#ds_tuan option', (o) => o.map((x) => x.textContent));
    assert.match(weeks[1], /^Tuần \d+\/\d{4}$/);
    await page.selectOption('#ds_tuan', { index: 1 });
    assert.equal(await page.textContent('#ds_count'), '3 / 3 mã đã khớp');
    await page.selectOption('#ds_gian', 'Shop A');
    assert.equal(await page.textContent('#ds_count'), '2 / 3 mã đã khớp');
    await page.fill('#ds_q', 'spxvn');
    assert.equal(await page.textContent('#ds_count'), '1 / 3 mã đã khớp');
    await page.fill('#ds_q', ''); await page.selectOption('#ds_gian', ''); await page.selectOption('#ds_tuan', '');
    await page.screenshot({ path: path.join(OUT, '5a-da-doi-soat.png'), fullPage: true });
    step('Tab Đã đối soát: bảng mã đã khớp (không cột người), lọc sàn / gian / tuần ISO / tìm mã, xuất Excel theo bộ lọc');

    // Ô "Tìm một mã" ở đầu trang
    await page.fill('#lookupInput', '862330000001');
    assert.equal(await page.textContent('#lookupStatus'), 'Đã khớp');
    assert.match(await page.locator('#lookupResult').innerText(), /Ngày đối soát: \d{2}\/\d{2}\/\d{4}.*Ngày khớp: \d{2}\/\d{2}\/\d{4}.*Sàn: Shopee.*Gian hàng: Shop A.*Loại file: Đơn hàng/s);
    await page.fill('#lookupInput', 'vngh-00000003');
    assert.equal(await page.textContent('#lookupStatus'), 'Chờ đối soát');
    await page.fill('#lookupInput', 'ZZZZ99999');
    assert.equal(await page.textContent('#lookupStatus'), 'Không có trong kho');
    await page.fill('#lookupInput', '');
    step('Tìm một mã: Đã khớp / Chờ đối soát / Không có trong kho kèm ngày, sàn, gian, loại file');

    // Chống nạp trùng: mã đã khớp nạp lại -> báo và bỏ qua
    await page.click('#platBtn_kho');
    await page.fill('#kho_input', '[QR]: 862330000001\n[QR]: MOI0000001');
    await page.click('text=Xử lý & xem trước');
    await page.locator('#kho_daKhopBox', { hasText: '1 mã đã khớp trước đó (ngày' }).waitFor();
    assert.match(await page.textContent('#kho_saveHint'), /Sẽ gửi 1 mã hợp lệ/);
    assert.match(await page.locator('#kho_tbody').innerText(), /Đã khớp trước đó \(\d{2}\/\d{2}\/\d{4}\) — bỏ qua/);
    await page.click('text=Xoá hết');
    step('Nạp lại mã đã khớp: xem trước báo "N mã đã khớp trước đó (ngày …), bỏ qua"');

    // Không còn chỗ nào hiện tên người
    const pageText = await page.evaluate(() => document.body.innerText);
    assert.ok(!/Tên người|Người tải|Người gửi/.test(pageText));
    assert.deepEqual(await page.$$eval('#kho_history', (t) => t.map((x) => x.closest('table').querySelector('thead').innerText.split(/\t|\n/).filter(Boolean))),
      [['Thời gian', 'Hành động', 'Chi tiết']]);
    assert.equal(await page.locator('#kho_name').count(), 0);

    /* ---- Hoàn tác ---- */
    await page.click('#platBtn_kho');
    await page.click('#kho_btnUndo');
    await page.locator('.modal', { hasText: 'Đối soát TikTok' }).waitFor();
    await modalClick(page, 'Hoàn tác');
    await page.locator('#st_count', { hasText: '3' }).waitFor();
    assert.equal(row(ctl, '862330000002')[3], 'cho', 'Hoàn tác khôi phục trạng thái');
    await page.locator('#kho_history tr', { hasText: 'Hoàn tác' }).first().waitFor();
    await page.screenshot({ path: path.join(OUT, '5-lich-su.png'), fullPage: true });
    step('Hoàn tác: kho về trước lần ghi gần nhất, lịch sử hiện trên trang');

    const kx = await readDownload(page, () => page.click('text=Tải kho về Excel'));
    const kxRows = XLSX.utils.sheet_to_json(kx.wb.Sheets[kx.wb.SheetNames[0]], { header: 1 });
    assert.deepEqual(kxRows[0], ['STT', 'Mã vận đơn', 'Trạng thái', 'Ngày đối soát', 'Số ngày tồn', 'Sàn', 'Gian hàng', 'Loại file', 'Ngày khớp']);
    assert.equal(kxRows.length, 6, '5 mã: 3 Chờ đối soát + 2 Đã khớp');
    const khopRow = kxRows.find((r) => r[1] === '862330000001');
    assert.deepEqual(khopRow.slice(2, 3).concat(khopRow.slice(5, 8)), ['Đã khớp', 'Shopee', 'Shop A', 'Đơn hàng']);
    step('Tải kho về Excel để sao lưu');

    // Sao lưu ngay -> lỡ thay thế kho -> khôi phục từ bản sao lưu (đủ trạng thái)
    await page.click('#kho_btnSaoLuu');
    await page.locator('#kho_slBody tr button', { hasText: 'Khôi phục bản này' }).waitFor();
    assert.match(await page.textContent('#kho_slNote'), /^Lần cuối: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/);
    const truocSL = ctl.gas.get().kho.map((r) => r.join('|')).sort();
    ctl.gas.post({ action: 'upload', cheDo: 'thay', phienBan: ctl.gas.get().info.phienBan, items: [{ ma: 'NHAM00000001' }] });
    await page.click('#st_refresh');
    await page.locator('#st_count', { hasText: /^1$/ }).waitFor();
    await page.click('#kho_slBody button[data-ngay]');
    await page.locator('.modal', { hasText: 'Khôi phục kho từ bản sao lưu' }).waitFor();
    await modalClick(page, 'Khôi phục');
    await page.locator('#kho_history tr', { hasText: 'Khôi phục sao lưu' }).first().waitFor();
    assert.deepEqual(ctl.gas.get().kho.map((r) => r.join('|')).sort(), truocSL, 'khôi phục đúng cả trạng thái và nhãn');
    step('Sao lưu ngay + khôi phục từ bản sao lưu: kho quay về đủ trạng thái Chờ / Đã khớp');

    /* ---- Theo dõi "Sàn báo, kho chưa nhận" qua các tuần ---- */
    const tdRow = (ma) => ctl.gas.get().theoDoi.find((r) => r[0] === ma);
    await page.click('#platBtn_ds');
    await page.click('#ds_btnB');
    assert.equal(await page.textContent('#ds_cntB'), '(2)', 'Shopee 1 mã + TikTok 1 mã đang thiếu');
    assert.deepEqual(await page.$$eval('#ds_subB thead th', (t) => t.map((x) => x.textContent)),
      ['STT', 'Mã vận đơn', 'Sàn', 'Gian hàng', 'Tên sản phẩm', 'KHO', 'Ghi chú', 'Sàn báo lần đầu', 'Số ngày', 'Số tuần sàn báo', 'Trạng thái', 'Thao tác']);
    assert.equal(await page.locator('#td_tbody tr').count(), 2);
    const spRow = page.locator('#td_tbody tr', { hasText: 'SPXVN99999999' });
    assert.match(await spRow.innerText(), /SPXVN99999999\s+Shopee\s+Shop A sửa tên.*\d{2}\/\d{2}\/\d{4}\s+0 ngày\s+1\s+Đang thiếu/s);
    // KHO + ghi chú gõ tay được lưu lên server
    await spRow.locator('.td-kho').fill('NVS');
    await spRow.locator('.td-kho').press('Tab');
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Đã lưu SPXVN99999999'));
    await page.locator('#td_tbody tr', { hasText: 'SPXVN99999999' }).locator('.td-ghi').fill('Đã khiếu nại 05/11');
    await page.locator('#td_tbody tr', { hasText: 'SPXVN99999999' }).locator('.td-ghi').press('Tab');
    await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('Đã lưu SPXVN99999999') && !document.querySelector('.td-ghi:disabled'));
    await page.waitForTimeout(300);
    assert.deepEqual([tdRow('SPXVN99999999')[7], tdRow('SPXVN99999999')[10]], ['NVS', 'Đã khiếu nại 05/11']);
    // KHO đã lưu điền vào chỗ "Chưa rõ" ở bảng Sàn báo, kho chưa nhận của tab Shopee
    await page.click('#platBtn_sp');
    assert.match(await page.locator('#sp_tbodyA tr').first().innerText(), /SPXVN99999999.*NVS\s*đã lưu\s+SPX Express/s);
    // Mã đang thiếu được nạp vào kho -> tự "Đã về kho"
    await page.click('#platBtn_kho');
    await page.fill('#kho_input', '[QR]: 862330000077');
    await page.click('text=Xử lý & xem trước');
    await page.click('#kho_btnSave');
    await modalClick(page, 'Gộp thêm vào kho');
    await page.locator('#kho_history tr', { hasText: 'mã sàn báo thiếu đang theo dõi đã về kho' }).first().waitFor();
    assert.deepEqual(tdRow('862330000077').slice(11, 12), ['ve']);
    await page.click('#platBtn_ds');
    assert.equal(await page.textContent('#ds_cntB'), '(1)');
    await page.selectOption('#td_tt', 've');
    assert.match(await page.locator('#td_tbody').innerText(), /862330000077\s+TikTok.*Đã về kho \d{2}\/\d{2}\/\d{4}/s);
    // Đánh dấu đã xử lý / mở lại
    await page.selectOption('#td_tt', 'thieu');
    await page.locator('#td_tbody tr', { hasText: 'SPXVN99999999' }).locator('button', { hasText: 'Đã xử lý' }).click();
    await page.locator('#ds_cntB', { hasText: '(0)' }).waitFor();
    assert.equal(tdRow('SPXVN99999999')[11], 'xong');
    await page.selectOption('#td_tt', 'xong');
    await page.locator('#td_tbody button', { hasText: 'Mở lại' }).click();
    await page.locator('#ds_cntB', { hasText: '(1)' }).waitFor();
    assert.deepEqual([tdRow('SPXVN99999999')[11], tdRow('SPXVN99999999')[7]], ['thieu', 'NVS'], 'mở lại vẫn giữ KHO đã ghi');
    // Xuất Excel theo bộ lọc
    await page.selectOption('#td_tt', '');
    const tdx = await readDownload(page, () => page.click('#td_export'));
    const tdws = tdx.wb.Sheets[tdx.wb.SheetNames[0]];
    const tdRows = XLSX.utils.sheet_to_json(tdws, { header: 1 });
    assert.equal(tdRows.length, 3);
    assert.deepEqual(tdRows[0].slice(0, 12), ['STT', 'Mã vận đơn', 'Sàn', 'Gian hàng', 'Loại file', 'Tên sản phẩm', 'Phân loại', 'KHO', 'ĐVVC', 'Lý do', 'Ghi chú', 'Trạng thái']);
    assert.equal(tdws.B2.z, '@');
    await page.selectOption('#td_tt', 'thieu');
    await page.screenshot({ path: path.join(OUT, '5b-theo-doi-thieu.png'), fullPage: false });
    await page.click('#ds_btnA');
    step('Theo dõi "Sàn báo thiếu": tự lưu sau đối soát, sửa KHO + ghi chú, KHO đã lưu điền lại ở tab sàn, nạp kho -> Đã về kho, Đã xử lý / Mở lại, xuất Excel');

    /* ---- Chủ đề (theme) ---- */
    assert.equal(await page.getAttribute('html', 'data-theme'), 'meo-light', 'mặc định: Mèo con, Sáng');
    assert.equal(await page.locator('#theme-toggle').count(), 0, 'đã bỏ nút sáng/tối cũ');
    assert.ok(await page.isVisible('#platBtn_kho .tab-ico'), 'Mèo con: tab có con vật');
    assert.match(await page.locator('#toast').innerText(), /^Xong rồi nè 🐻 /, 'Mèo con: thông báo thành công có con vật');

    /* ---- Tab Báo cáo hình (dữ liệu giả) ---- */
    await page.click('#platBtn_bc');
    assert.ok(await page.isVisible('#bc_empty'));
    const BC_H = ['Tuần đối soát', 'KHO', 'Mã vận đơn', 'Gian hàng', 'Loại tệp tin', 'Tên sản phẩm', 'Phân loại', 'Lý do'];
    const BC_ROWS = [BC_H,
      ['2/11 - 8/11', 'NVS', '860000000001', 'TikTok Tường Vip', 'Trả hàng hoàn tiền', 'Tranh treo tường A', 'Đỏ', 'Đổi ý'],
      ['2/11 - 8/11', 'NVS', '860000000002', 'TƯỜNG VIP', 'Giao không thành công', 'Tranh treo tường A', '', 'Giao thất bại'],
      ['2/11 - 8/11', 'NVS', '860000000007', 'TƯỜNG VIP', 'Trả hàng', 'Khung tranh C', '', 'Khác mô tả'],
      ['2/11 - 8/11', 'VL', 'VTPVN00000003', 'NHÀ SÁCH', 'Trả hàng', 'Sách B\nbản đặc biệt', '', 'Lỗi/hỏng'],
      ['2/11 - 8/11', 'VL', 'VTPVN00000003', 'TikTok Nhà Sách', 'Trả hàng', 'Sách B', '', 'Lỗi/hỏng'],
      ['26/10 - 1/11', 'TSN', '530000000004', 'TikTok Nhà Sách', 'Giao KTC', 'Sách B', '', ''],
      ['26/10 - 1/11', 'NVS', '860000000008', 'Tường Vip', 'Trả hàng', 'Tranh treo tường A', '', 'Hàng mẫu KOC'],
      ['5/10 - 11/10', 'VL', 'SPXVN00000005', 'Tiktok Tranh Lịch', 'Trả hàng', 'Lịch D', '', 'Gửi sai hàng']];
    const tsvOf = (rows) => rows.map((r) => r.map((v) => (/["\t\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)).join('\t')).join('\n');
    // Thiếu tiêu đề -> báo lỗi dễ hiểu
    await page.fill('#bc_input', tsvOf(BC_ROWS.slice(1)));
    await page.locator('#bc_err', { hasText: 'Không thấy dòng tiêu đề' }).waitFor();
    assert.ok(!(await page.isVisible('#bc_out')));
    await page.fill('#bc_input', tsvOf([BC_H, ['Tuần 44/2026', 'VL', '860000000001', 'G', 'Trả hàng', '', '', '']]));
    await page.locator('#bc_err', { hasText: 'Không đọc được cột Tuần đối soát' }).waitFor();
    // Dán bảng đúng -> tự vẽ
    await page.fill('#bc_input', tsvOf(BC_ROWS));
    await page.locator('#bc_card .bc-title').waitFor();
    assert.ok(!(await page.isVisible('#bc_err')));
    assert.equal(await page.textContent('#bc_info'), 'Đã đọc 8 dòng · 7 mã vận đơn · bỏ qua 1 mã trùng');
    assert.equal(await page.textContent('#bc_card .bc-title'), '📦 BÁO CÁO ĐỐI SOÁT TIKTOK');
    assert.equal(await page.textContent('#bc_card .bc-sub'), 'Tuần 02/11 - 08/11 · 2 gian hàng');
    assert.deepEqual(await page.$$eval('#bc_card .bc-num', (e) => e.map((x) => x.innerText.replace(/\n+/g, '|'))),
      ['Tuần này thiếu|4|3 Trả hàng / 1 Giao KTC', 'Tồn các tuần trước|3|2 Trả hàng / 1 Giao KTC', 'Tổng còn treo|7|5 Trả hàng / 2 Giao KTC']);
    assert.deepEqual(await page.$$eval('#bc_card .bc-table tr', (trs) => trs.map((tr) => [...tr.children].map((c) => c.textContent))), [
      ['Gian hàng', 'NVS', 'TSN', 'VL', 'Tổng'], ['TƯỜNG VIP', '3', '–', '–', '3'], ['NHÀ SÁCH', '–', '–', '1', '1'], ['Tổng theo kho', '3', '–', '1', '4']]);
    assert.equal(await page.locator('#bc_card .bc-table td.heat').count(), 2);
    assert.deepEqual(await page.$$eval('#bc_card .bc-ton-row', (e) => e.map((x) => x.querySelector('.bc-ton-w').textContent + '|' + x.querySelector('.bc-ton-n').textContent + '|' + [...x.querySelectorAll('.bc-chip')].map((c) => c.textContent).join(','))),
      ['Tuần 26/10 - 01/11|2|NVS 1,TSN 1', 'Tuần 05/10 - 11/10|1|VL 1']);
    assert.match(await page.locator('#bc_card .bc-ton-late').first().textContent(), /^quá \d+ ngày$/);
    const sizes = await page.evaluate(() => {
      const c = document.getElementById('bc_card'), cs = getComputedStyle(c);
      const chip = (t) => getComputedStyle([...c.querySelectorAll('.bc-chip')].find((x) => x.textContent.startsWith(t))).borderTopColor;
      return { w: c.offsetWidth, radius: cs.borderTopLeftRadius, head: getComputedStyle(c.querySelector('.bc-head')).backgroundImage,
        nvs: chip('NVS'), tsn: chip('TSN'), vl: chip('VL'), body: getComputedStyle(c.querySelector('.bc-body')).backgroundColor };
    });
    assert.equal(sizes.w, 1240);
    assert.equal(sizes.radius, '20px');
    assert.match(sizes.head, /rgb\(0, 0, 0\).*rgb\(255, 0, 80\)/, 'TikTok: đen -> hồng #ff0050');
    assert.deepEqual([sizes.nvs, sizes.tsn, sizes.vl], ['rgb(249, 115, 22)', 'rgb(37, 99, 235)', 'rgb(124, 58, 237)'], 'NVS cam, TSN xanh dương, VL tím');
    const cardText = await page.locator('#bc_card').innerText();
    assert.match(cardText, /Tổng còn treo theo kho \(7 đơn\)/);
    assert.match(cardText, /Lý do[\s\S]*Giao thất bại\s+2 \(29%\)/);
    assert.match(cardText, /Sản phẩm còn treo nhiều nhất[\s\S]*1\.\s*Tranh treo tường A\s*3 đơn · 2 Trả hàng, 1 Giao KTC · NVS 3/);
    assert.match(cardText, /👉 Ưu tiên kho NVS: 4\/7 đơn \(57%\)\. Đơn cũ nhất từ tuần 05\/10 - 11\/10\./);
    assert.match(cardText, /🚚 Theo ĐVVC: J&T Express 4 · /);
    await page.locator('#bc_card').screenshot({ path: path.join(OUT, 'bc-the-tiktok.png') });
    // Bản chữ
    await page.click('#bc_btnCopyText');
    await page.locator('#toast.show', { hasText: 'Đã chép bản chữ' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
      'Báo cáo kết quả đối soát 02/11 - 08/11 tiktok',
      'TIKTOK TƯỜNG VIP THIẾU 3 ĐƠN: 3 đơn kho NVS',
      'TIKTOK NHÀ SÁCH THIẾU 1 ĐƠN: 1 đơn kho VL',
      'Tồn các tuần trước: 3 đơn',
      '- Tuần 26/10 - 01/11: 2 đơn (1 đơn kho NVS; 1 đơn kho TSN)',
      '- Tuần 05/10 - 11/10: 1 đơn (1 đơn kho VL)',
      'Tổng còn treo: 7 đơn (4 đơn kho NVS; 1 đơn kho TSN; 2 đơn kho VL)'].join('\n'));
    // Tải PNG: scale 2 -> rộng 1640px
    const [png] = await Promise.all([page.waitForEvent('download'), page.click('#bc_btnPng')]);
    assert.equal(png.suggestedFilename(), 'Bao_cao_doi_soat_TikTok_02-11-08-11.png');
    const pngBuf = fs.readFileSync(await png.path());
    assert.equal(pngBuf.slice(1, 4).toString(), 'PNG');
    assert.equal(pngBuf.readUInt32BE(16), 2480, 'PNG scale 2');
    fs.writeFileSync(path.join(OUT, 'bc-tai-ve.png'), pngBuf);
    // Đòi ĐVVC từ bảng đã dán
    // 2 cột: tuần này | các tuần trước
    assert.deepEqual(await page.$$eval('#bc_card .bc-cols:first-child > .bc-col .bc-col-h', (e) => e.map((x) => x.textContent)), ['TUẦN NÀY · 02/11 - 08/11', 'CÁC TUẦN TRƯỚC · 2 tuần']);
    const cols = await page.evaluate(() => [...document.querySelectorAll('#bc_card .bc-cols:first-child > .bc-col')].map((c) => { const r = c.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
    assert.ok(cols[1][0] > cols[0][0] + 400 && Math.abs(cols[1][1] - cols[0][1]) <= 1, 'hai cột nằm ngang hàng, không xếp dọc');
    const dvB = await readDownload(page, () => page.click('#bc_btnDvvc2'));
    assert.deepEqual(dvB.wb.SheetNames, ['Tổng hợp', 'J&T Express', 'J&T Cargo', 'SPX Express', 'Viettel Post', 'Tin nhắn']);
    assert.equal(XLSX.utils.sheet_to_json(dvB.wb.Sheets['J&T Express'], { header: 1 }).length, 5, 'sheet ĐVVC: 4 kiện + tiêu đề');
    const bdv = await readDownload(page, () => page.click('#bc_btnDvvc'));
    assert.deepEqual(bdv.wb.SheetNames, ['Tổng hợp', 'Kho NVS', 'Kho TSN', 'Kho VL', 'Tin nhắn']);
    assert.equal(XLSX.utils.sheet_to_json(bdv.wb.Sheets['Tin nhắn'], { header: 1 }).length, 5, '4 nhóm kho × ĐVVC');
    assert.equal(await page.locator('#bc_dvvcBox .dvvc-copy').count(), 4);
    await page.click('#bc_dvvcBox summary');
    await page.locator('#bc_dvvcBox .dvvc-copy').first().click();
    await page.locator('#toast.show', { hasText: 'Đã chép tin nhắn [J&T Express] KHO NVS (4 kiện)' }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()),
      /^\[J&T Express\] KHO NVS – nhờ kiểm tra & hoàn trả 4 kiện chưa về kho \(1 giao không thành công, 3 trả hàng\):\n860000000001\n860000000002\n860000000007\n860000000008$/);
    await page.screenshot({ path: path.join(OUT, 'bc-toan-tab.png'), fullPage: true });
    // Chép hình vào bộ nhớ tạm
    await page.click('#bc_btnCopyImg');
    await page.locator('#toast.show', { hasText: /Đã chép hình|đã tải file PNG/ }).waitFor();
    // Đổi sàn -> đổi màu đầu thẻ; nhớ dữ liệu + sàn sau khi tải lại trang
    await page.click('.bc-san-btn[data-san="shopee"]');
    assert.equal(await page.textContent('#bc_card .bc-title'), '📦 BÁO CÁO ĐỐI SOÁT SHOPEE');
    assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('#bc_card .bc-head')).backgroundImage), /rgb\(242, 112, 29\).*rgb\(196, 0, 26\)/, 'Shopee: cam -> đỏ');
    await page.locator('#bc_card').screenshot({ path: path.join(OUT, 'bc-the-shopee.png') });
    const nho = JSON.parse(await page.evaluate(() => localStorage.getItem('doiSoat_baoCao_v1')));
    assert.equal(nho.san, 'shopee');
    assert.equal(nho.text, tsvOf(BC_ROWS), 'nhớ bảng dán gần nhất trên máy');
    // Chọn file xlsx (cột đảo thứ tự, không có Lý do / Tên sản phẩm)
    await page.setInputFiles('#bc_file', [xlsxFile('theo_doi.xlsx', BC_ROWS.map((r) => [r[2], r[0], r[4], r[3], r[1]]))]);
    await page.locator('#bc_info', { hasText: 'Đã đọc 8 dòng · 7 mã vận đơn' }).waitFor();
    const noOpt = await page.locator('#bc_card').innerText();
    assert.ok(!/Lý do|Sản phẩm còn treo/.test(noOpt), 'không có cột thì không vẽ khối đó');
    await page.click('.bc-san-btn[data-san="tiktok"]');
    await page.fill('#bc_input', tsvOf(BC_ROWS));
    await page.locator('#bc_card .bc-top').waitFor();
    step('Báo cáo hình: báo lỗi thiếu tiêu đề / tuần, dán bảng tự vẽ thẻ 820px (gian × kho, tồn, lý do, top SP, ghi chú), bản chữ đúng mẫu, tải PNG scale 2, đổi sàn đổi màu, nhớ dữ liệu, đọc file xlsx');

    await page.click('#platBtn_kho');

    // Thẻ "Tồn từ 7 ngày" tô cảnh báo khi có mã cũ
    ctl.gas.post({ action: 'upload', cheDo: 'gop', items: [{ ma: 'CU0000000001', ngay: '01/10/2026' }] });
    await page.click('#st_refresh');
    await page.locator('#st_oldCard.is-warn').waitFor();
    assert.equal(await page.textContent('#st_old'), '1');
    step('Mặc định Mèo con Sáng, có con vật; thẻ "Tồn từ 7 ngày" tô cảnh báo khi > 0');

    // Màu nhấn đổi theo tab đang xem
    for (const t of ['kho', 'sp', 'tt', 'ds']) {
      await page.click('#platBtn_' + t);
      const c = await page.evaluate((t) => {
        const probe = document.createElement('div');
        probe.style.background = 'var(--' + t + ')';
        document.body.appendChild(probe);
        const want = getComputedStyle(probe).backgroundColor; probe.remove();
        return { want, tab: getComputedStyle(document.getElementById('platBtn_' + t)).backgroundColor,
          btn: document.querySelector('#pane_' + t + ' .btn-main') ? getComputedStyle(document.querySelector('#pane_' + t + ' .btn-main')).backgroundColor : want,
          cardTop: getComputedStyle(document.querySelector('#pane_' + t + ' .card')).borderTopColor,
          accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() };
      }, t);
      assert.equal(c.tab, c.want, 'tab ' + t + ' tô màu riêng');
      assert.equal(c.btn, c.want, 'nút chính tab ' + t + ' lấy màu tab');
      assert.equal(c.cardTop, c.want, 'viền thẻ tab ' + t + ' lấy màu tab');
    }
    const colours = await page.evaluate(() => ['kho', 'sp', 'tt', 'ds'].map((t) => getComputedStyle(document.getElementById('platBtn_' + t)).getPropertyValue('--c').trim()));
    assert.equal(new Set(colours).size, 4);
    step('Tab đang chọn tô màu riêng, nút chính đổi màu theo tab');

    // Chuẩn bị trang để quét: tab Kho có bảng xem trước, Shopee/TikTok có kết quả
    await page.click('#platBtn_kho');
    await page.fill('#kho_input', '[QR]: 862330000099\n[QR]: AB1');
    await page.click('text=Xử lý & xem trước');
    await page.locator('#kho_step3:not(.is-idle)').waitFor();

    const ANIMALS = /[\u{1F400}-\u{1F43F}\u{1F980}-\u{1F9AE}]/u;
    const visibleText = (p) => p.evaluate(() => {
      const t = document.getElementById('toast'); const keep = t.textContent; t.textContent = '';
      const out = document.body.innerText; t.textContent = keep; return out;
    });
    const scanContrast = (p) => p.evaluate(() => {
      const parse = (c) => { const n = c.match(/[\d.]+/g).map(Number); return { r: n[0], g: n[1], b: n[2], a: n.length > 3 ? n[3] : 1 }; };
      const lum = (c) => [c.r, c.g, c.b].map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const blend = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
      const bgOf = (el) => {
        const layers = [];
        for (let e = el; e; e = e.parentElement) {
          const c = parse(getComputedStyle(e).backgroundColor);
          if (c.a > 0) { layers.push(c); if (c.a >= 1) break; }
        }
        let base = layers.length && layers[layers.length - 1].a >= 1 ? layers.pop() : { r: 255, g: 255, b: 255, a: 1 };
        while (layers.length) base = blend(layers.pop(), base);
        return base;
      };
      const fails = []; let checked = 0;
      for (const el of document.querySelectorAll('body *')) {
        if (['SCRIPT', 'STYLE', 'svg', 'CANVAS'].includes(el.tagName) || el.closest('svg, .sr-only')) continue;
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own || !el.getClientRects().length) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility !== 'visible') continue;
        let op = 1; for (let e = el; e; e = e.parentElement) op *= +getComputedStyle(e).opacity;
        if (op === 0) continue;
        const fg = parse(cs.color), bg = bgOf(el);
        const a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        checked++;
        if (ratio < 4.5) fails.push(el.tagName + '.' + el.className + ' "' + el.textContent.trim().slice(0, 30) + '" ' + ratio.toFixed(2));
      }
      return { fails, checked };
    });

    const VARIANTS = [['meo', 'sang'], ['meo', 'toi'], ['vintage', 'sang'], ['vintage', 'toi'], ['toigian', 'sang'], ['toigian', 'toi']];
    for (const [chuDe, cheDo] of VARIANTS) {
      const name = chuDe + '-' + (cheDo === 'toi' ? 'dark' : 'light');
      await page.click('#themeBtn');
      await page.locator('#themePanel').waitFor();
      assert.equal(await page.locator('#themePanel .theme-opt').count(), 3);
      assert.equal(await page.locator('#themePanel .theme-opt .sw').count(), 12, 'mỗi chủ đề có ô màu xem trước');
      await page.click('#themePanel .theme-opt[data-chu-de="' + chuDe + '"]');
      if (await page.isChecked('#themeDark') !== (cheDo === 'toi')) await page.click('#themePanel .mode-switch');
      assert.equal(await page.getAttribute('html', 'data-theme'), name);
      const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('doiSoat_chuDe_v1')));
      assert.deepEqual(saved, { chuDe, cheDo });
      const panelScan = await scanContrast(page);
      assert.deepEqual(panelScan.fails, [], name + ' hộp chọn chủ đề');
      await page.keyboard.press('Escape');
      await page.locator('#themePanel').waitFor({ state: 'hidden' });

      for (const t of ['kho', 'sp', 'tt', 'ds', 'bc']) {
        await page.click('#platBtn_' + t);
        const r = await scanContrast(page);
        assert.ok(r.checked > 40, name + ' ' + t + ' quét ' + r.checked + ' phần tử');
        assert.deepEqual(r.fails, [], name + ' tab ' + t);
        const text = await visibleText(page);
        if (chuDe !== 'meo') assert.ok(!ANIMALS.test(text), name + ' ' + t + ': không được có con vật');
        // Thẻ báo cáo hình (màu + biểu tượng cố định để gửi Zalo) được miễn quy định không emoji.
        if (chuDe === 'toigian') assert.ok(!/\p{Extended_Pictographic}/u.test(t === 'bc' ? text.replace(/[📦👉🚚]/gu, '') : text), name + ' ' + t + ': không emoji');
        if (chuDe === 'meo') {
          const tables = await page.evaluate((t) => [...document.querySelectorAll('#pane_' + t + ' table, #pane_' + t + ' .chart-card')].map((e) => e.innerText).join(' '), t);
          assert.ok(!ANIMALS.test(tables), name + ': không con vật trong bảng/biểu đồ');
        }
        if (t === 'sp' || t === 'tt') {
          const chart = await page.evaluate((t) => {
            const ch = Chart.getChart(document.getElementById(t + '_chartShip'));
            return { got: ch.options.plugins.legend.labels.color, want: getComputedStyle(document.documentElement).getPropertyValue('--chart-text').trim() };
          }, t);
          assert.equal(chart.got.toLowerCase(), chart.want.toLowerCase(), name + ': màu nhãn biểu đồ theo theme');
          // Tab con "Đã khớp kho" cũng đạt tương phản, không con vật / emoji ngoài quy định
          await page.click('#' + t + '_btn-tabC');
          const rc = await scanContrast(page);
          assert.deepEqual(rc.fails, [], name + ' tab ' + t + ' / Đã khớp kho');
          const tc = await visibleText(page);
          if (chuDe !== 'meo') assert.ok(!ANIMALS.test(tc), name + ' Đã khớp kho: không con vật');
          if (chuDe === 'toigian') assert.ok(!/\p{Extended_Pictographic}/u.test(tc), name + ' Đã khớp kho: không emoji');
          assert.ok(!ANIMALS.test(await page.locator('#' + t + '_tabC table').innerText()), 'không con vật trong bảng');
          await page.click('#' + t + '_btn-tabA');
        }
        if (t === 'ds') {
          // Tab con "Sàn báo thiếu" (ô nhập KHO / ghi chú, nhãn trạng thái)
          await page.click('#ds_btnB');
          await page.selectOption('#td_tt', '');
          const rb = await scanContrast(page);
          assert.deepEqual(rb.fails, [], name + ' Đã đối soát / Sàn báo thiếu');
          const tb = await visibleText(page);
          if (chuDe !== 'meo') assert.ok(!ANIMALS.test(tb), name + ' Sàn báo thiếu: không con vật');
          if (chuDe === 'toigian') assert.ok(!/\p{Extended_Pictographic}/u.test(tb), name + ' Sàn báo thiếu: không emoji');
          await page.selectOption('#td_tt', 'thieu');
          await page.click('#ds_btnA');
        }
      }
      // Hộp xác nhận
      await page.click('#platBtn_kho');
      await page.click('#kho_btnUndo');
      await page.locator('.modal').waitFor();
      assert.deepEqual((await scanContrast(page)).fails, [], name + ' hộp xác nhận');
      await modalClick(page, 'Huỷ');
      await page.screenshot({ path: path.join(OUT, 'theme-' + name + '.png'), fullPage: true });
    }
    step('6 biến thể: chọn qua 🎨, lưu localStorage, tương phản ≥ 4.5:1 trên mọi chữ (cả hộp thoại), không con vật ở Vintage/Tối giản, không emoji ở Tối giản, nhãn biểu đồ đổi màu');

    // Lưu và khôi phục sau khi tải lại trang
    await page.reload();
    assert.equal(await page.getAttribute('html', 'data-theme'), 'toigian-dark');
    await page.click('#platBtn_bc');
    await page.locator('#bc_card .bc-title', { hasText: 'TIKTOK' }).waitFor();
    assert.match(await page.inputValue('#bc_input'), /^Tuần đối soát\tKHO\tMã vận đơn/, 'Báo cáo hình: nhớ bảng dán gần nhất sau khi tải lại trang');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#bc_card .bc-body')).backgroundColor), 'rgb(255, 255, 255)', 'thẻ báo cáo màu cố định, không theo chủ đề tối');
    step('Tải lại trang: giữ chủ đề đã chọn');

    // Áp theme trước khi vẽ: data-theme đã có ngay khi DOM bắt đầu dựng
    const early = await browser.newPage();
    await early.addInitScript(() => {
      localStorage.setItem('doiSoat_chuDe_v1', JSON.stringify({ chuDe: 'vintage', cheDo: 'toi' }));
      document.addEventListener('readystatechange', () => {
        if (document.readyState === 'interactive') window.__themeAtInteractive = document.documentElement.getAttribute('data-theme');
      });
      new MutationObserver((ms, obs) => {
        if (document.body) { window.__themeAtBody = document.documentElement.getAttribute('data-theme'); obs.disconnect(); }
      }).observe(document, { childList: true, subtree: true });
    });
    await early.route('**/js/config.js', (r) => r.fulfill({ body: "var API_URL = '';", contentType: 'text/javascript' }));
    await early.route('https://cdnjs.cloudflare.com/**', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
    await early.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '', contentType: 'text/css' }));
    await early.goto('http://localhost:' + port + '/');
    assert.equal(await early.evaluate(() => window.__themeAtBody), 'vintage-dark', 'theme có trước khi dựng <body>');
    await early.close();
    step('Áp theme đã lưu trước khi vẽ <body> (không nháy màu)');

    // Giá trị lưu sai -> Mèo con, Sáng
    for (const bad of ['{"chuDe":"hong","cheDo":"sang"}', '{"chuDe":"meo","cheDo":"tim"}', 'không phải json', '[]', 'null']) {
      const p = await browser.newPage();
      await p.addInitScript((v) => localStorage.setItem('doiSoat_chuDe_v1', v), bad);
      await p.route('**/js/config.js', (r) => r.fulfill({ body: "var API_URL = '';", contentType: 'text/javascript' }));
      await p.route('https://cdnjs.cloudflare.com/**', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
      await p.route('https://fonts.googleapis.com/**', (r) => r.fulfill({ body: '', contentType: 'text/css' }));
      await p.goto('http://localhost:' + port + '/');
      assert.equal(await p.getAttribute('html', 'data-theme'), 'meo-light', 'giá trị sai: ' + bad);
      await p.close();
    }
    step('Giá trị lưu sai -> về mặc định Mèo con, Sáng');

    /* ---- Điện thoại: cả 6 biến thể, cả 3 tab ---- */
    const mobile = await newPage(browser, port, true, { width: 390, height: 844 });
    await mobile.locator('#st_count', { hasText: /^\d+$/ }).waitFor();
    for (const [chuDe, cheDo] of VARIANTS) {
      await mobile.evaluate((t) => Theme.set(t), { chuDe, cheDo });
      for (const t of ['kho', 'sp', 'tt', 'ds', 'bc']) {
        await mobile.click('#platBtn_' + t);
        const over = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(over <= 0, chuDe + '-' + cheDo + ' tab ' + t + ' tràn ngang ' + over + 'px');
      }
      await mobile.click('#themeBtn');
      const box = await mobile.locator('#themePanel').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390, 'hộp chọn chủ đề nằm trong màn hình');
      await mobile.keyboard.press('Escape');
      await mobile.click('#platBtn_kho');
      await mobile.screenshot({ path: path.join(OUT, 'dien-thoai-' + chuDe + '-' + cheDo + '.png'), fullPage: false });
    }
    step('Điện thoại 390px: 6 biến thể × 4 tab không tràn ngang, hộp chọn chủ đề vừa màn hình');
  } finally {
    await browser.close();
    srv.close();
  }
  console.log('\nE2E: ' + steps.length + ' bước đều đạt. Ảnh chụp ở ' + path.relative(ROOT, OUT));
}

main().catch((e) => { console.error(e); process.exit(1); });
