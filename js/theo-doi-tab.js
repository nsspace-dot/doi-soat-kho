/* =====================================================================
   TdTab — tab con "Sàn báo thiếu" trong tab Đã đối soát: theo dõi mã
   "Sàn báo, kho chưa nhận" qua các tuần. Lọc trạng thái / sàn / gian / tìm
   mã, sửa KHO + ghi chú tại chỗ, đánh dấu đã xử lý / mở lại, xuất Excel.
   ===================================================================== */
var TdTab = (function () {
  var esc = Common.escapeHtml, fmtNum = Common.fmtNum;
  var pageSize = 20, page = 1, all = [], shown = [];
  function $(id) { return document.getElementById(id); }

  function current() {
    return { trangThai: $('td_tt').value, san: $('td_san').value, gian: $('td_gian').value, q: $('td_q').value };
  }

  function load() {
    all = TheoDoi.list(Kho.theoDoi());
    var keep = $('td_gian').value, gian = TheoDoi.options(all).gian;
    $('td_gian').innerHTML = '<option value="">Tất cả gian hàng</option>' +
      gian.map(function (g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join('');
    $('td_gian').value = gian.indexOf(keep) >= 0 ? keep : '';
    render();
  }

  function render() {
    var ready = Kho.status === 'ok';
    var d = TheoDoi.dem(all);
    $('ds_cntB').textContent = ready ? '(' + fmtNum(d.thieu) + ')' : '';
    $('td_empty').hidden = !ready || all.length > 0;
    $('td_body').hidden = ready && !all.length;
    shown = TheoDoi.filter(all, current());
    $('td_count').textContent = ready
      ? 'Đang thiếu ' + fmtNum(d.thieu) + (d.lau ? ' (' + fmtNum(d.lau) + ' mã thiếu từ ' + TheoDoi.LAU + ' ngày trở lên)' : '') +
        ' · Đã về kho ' + fmtNum(d.ve) + ' · Đã xử lý ' + fmtNum(d.xong) + ' — đang hiện ' + fmtNum(shown.length) + ' mã.'
      : (Kho.status === 'loading' ? 'Đang tải…' : 'Chưa đọc được kho chung');
    $('td_export').disabled = !shown.length;
    var totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
    if (page > totalPages) page = totalPages;
    var start = (page - 1) * pageSize;
    $('td_tbody').innerHTML = shown.length ? shown.slice(start, start + pageSize).map(function (x, i) {
      var k = esc(x.san) + '|' + esc(x.ma);
      var lau = x.trangThai === TheoDoi.THIEU && (x.soNgay || 0) >= TheoDoi.LAU;
      var chip = x.trangThai === TheoDoi.THIEU ? (lau ? 'badge-red' : 'badge-amber') : x.trangThai === TheoDoi.VE ? 'badge-green' : 'type-tag';
      var nut = x.trangThai === TheoDoi.XONG ? '<button class="btn-export" data-act="thieu" data-k="' + k + '">Mở lại</button>'
        : x.trangThai === TheoDoi.THIEU ? '<button class="btn-export" data-act="xong" data-k="' + k + '">Đã xử lý</button>' : '';
      return '<tr><td>' + (start + i + 1) + '</td><td><code>' + esc(x.maGoc) + '</code></td><td>' + esc(x.sanLabel) + '</td>' +
        '<td>' + esc(x.gian || '—') + '</td><td class="nd-lydo" title="' + esc(x.ten) + '">' + esc(x.ten || '—') + '</td>' +
        '<td><input class="td-in td-kho" data-k="' + k + '" data-f="kho" value="' + esc(x.kho) + '" placeholder="Chưa rõ" maxlength="30" aria-label="KHO của mã ' + esc(x.maGoc) + '"></td>' +
        '<td><input class="td-in td-ghi" data-k="' + k + '" data-f="ghiChu" value="' + esc(x.ghiChu) + '" placeholder="Ghi chú…" maxlength="300" aria-label="Ghi chú của mã ' + esc(x.maGoc) + '"></td>' +
        '<td>' + esc(x.lanDau) + '</td><td class="' + (lau ? 'days-old' : 'days-new') + '">' + (x.soNgay === null ? '—' : x.soNgay + ' ngày') + '</td>' +
        '<td>' + x.soTuan + '</td>' +
        '<td><span class="' + chip + '">' + esc(x.nhan) + (x.ngayVe ? ' ' + esc(x.ngayVe) : x.ngayXong ? ' ' + esc(x.ngayXong) : '') + '</span></td>' +
        '<td>' + nut + '</td></tr>';
    }).join('') : '<tr class="empty-row"><td colspan="12">Không có mã nào khớp bộ lọc.</td></tr>';
    UI.renderPager($('td_pager'), page, totalPages, function (p) { page = p; render(); });
  }

  // Lưu một thay đổi lên server; lỗi thì báo, ô nhập giữ nguyên chữ vừa gõ.
  async function luu(k, patch, el) {
    var p = k.split('|');
    if (el) el.disabled = true;
    try {
      Kho.apply(await Api.suaTheoDoi(p[0], p[1], patch));
      UI.toast(patch.trangThai === 'xong' ? 'Đã đánh dấu đã xử lý: ' + p[1] : patch.trangThai === 'thieu' ? 'Đã mở lại: ' + p[1] : 'Đã lưu ' + p[1], 3000, 'ok');
    } catch (err) {
      UI.alert('Chưa lưu được', esc(err.message) + '<br><br>Chữ bạn vừa gõ vẫn còn trong ô; thử lại khi mạng ổn.');
    } finally { if (el) el.disabled = false; }
  }

  function exportExcel() {
    if (!shown.length) { UI.toast('Không có mã nào để xuất'); return; }
    var t = new Date();
    UI.downloadWb(TheoDoi.buildWorkbook(shown), 'Theo_doi_san_bao_thieu_' + t.getFullYear() + '-' + Common.pad(t.getMonth() + 1) + '-' + Common.pad(t.getDate()) + '.xlsx');
  }

  function init() {
    ['td_tt', 'td_san', 'td_gian'].forEach(function (id) { $(id).addEventListener('change', function () { page = 1; render(); }); });
    $('td_q').addEventListener('input', function () { page = 1; render(); });
    $('td_tbody').addEventListener('change', function (e) {
      var el = e.target.closest('.td-in');
      if (!el) return;
      var patch = {}; patch[el.getAttribute('data-f')] = el.value;
      luu(el.getAttribute('data-k'), patch, el);
    });
    $('td_tbody').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]');
      if (b) luu(b.getAttribute('data-k'), { trangThai: b.getAttribute('data-act') }, b);
    });
    Kho.onChange(load);
    load();
  }

  return { init: init, exportExcel: exportExcel, render: render };
})();
