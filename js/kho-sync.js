/* =====================================================================
   KhoSync — nối tab Shopee/TikTok với kho chung:
   1. loadForRun: tải kho chung mới nhất ngay khi bấm "Tiến hành đối soát".
   2. offerKhop: sau khi có kết quả, hỏi "Sẽ chuyển N mã sang Đã khớp.
      Đồng ý?" rồi gửi DANH SÁCH MÃ ĐÃ KHỚP kèm gian hàng / loại file (không
      gửi cả kho), nên người khác tải thêm mã cùng lúc cũng không bị đè.
      Mã không bị xoá khỏi kho; chỉ đổi trạng thái 'cho' -> 'khop'.
   ===================================================================== */
var KhoSync = (function () {
  var esc = Common.escapeHtml, fmtNum = Common.fmtNum;
  var SAN_LABEL = { shopee: 'Shopee', tiktok: 'TikTok' };

  function loadForRun() {
    if (!Api.configured()) {
      UI.alert('Chưa cấu hình máy chủ kho chung', UI.guideHtml());
      return Promise.resolve(null);
    }
    return Kho.refresh().then(function () { return Kho.rows(); }, function (err) {
      UI.alert('Không đọc được kho chung', esc(err.message) + '<br><br>Chưa đối soát, kho chung không thay đổi. Các file bạn đã chọn vẫn còn, bấm lại khi mạng ổn.');
      return null;
    });
  }

  function banner(pfx, kind, html, retry) {
    var box = document.getElementById(pfx + '_syncBox');
    box.className = 'sync-banner show ' + kind;
    box.innerHTML = '<span>' + html + '</span>';
    if (retry) {
      var b = document.createElement('button');
      b.className = 'btn-export';
      b.textContent = retry.label;
      b.onclick = retry.fn;
      box.appendChild(b);
    }
  }
  function hide(pfx) {
    var box = document.getElementById(pfx + '_syncBox');
    box.className = 'sync-banner';
    box.innerHTML = '';
    setNote(pfx, null);
  }

  /* ---------- Ghi chú trạng thái ghi kho cho tab con "Đã khớp kho" ----------
     note: null | { ok: bool, text: chuỗi, ngay: 'dd/mm/yyyy' }                */
  var notes = {}, noteFns = {};
  function onNote(pfx, fn) { noteFns[pfx] = fn; }
  function setNote(pfx, note) { notes[pfx] = note; if (noteFns[pfx]) noteFns[pfx](note); }
  function markVuaKhop(pfx, ok, text, ngay) {
    var cur = notes[pfx] || {};
    setNote(pfx, { ok: ok, text: text, ngay: ngay || cur.ngay || '' });
  }

  /* items: [{ ma, gian, loai }] — mã 'cho' khớp chứng từ của sàn đang chạy.
     daKhopTruoc: số mã trong chứng từ đã 'khop' từ trước (không gửi lại). */
  function offerKhop(pfx, san, items, daKhopTruoc) {
    var label = SAN_LABEL[san];
    var truoc = daKhopTruoc ? ' ' + fmtNum(daKhopTruoc) + ' mã khác đã khớp từ trước, giữ nguyên.' : '';
    setNote(pfx, items.length ? { ok: false, text: 'Chờ xác nhận ghi vào kho chung', ngay: '' } : null);
    if (!items.length) {
      banner(pfx, 'done', esc('Không có mã Chờ đối soát nào khớp chứng từ ' + label + '; kho chung không đổi.' + truoc));
      return Promise.resolve();
    }
    return UI.confirm('Cập nhật kho chung',
      'Sẽ chuyển <b>' + fmtNum(items.length) + '</b> mã sang Đã khớp. Đồng ý?' +
      '<br><span style="font-size:13px">Chỉ đổi trạng thái mã có trong chứng từ ' + label + ' vừa nạp; mã vẫn nằm trong kho (xem ở tab Đã đối soát). Mã kho còn lệch giữ nguyên với ngày đối soát cũ.' + esc(truoc) + '</span>',
      'Chuyển ' + fmtNum(items.length) + ' mã').then(function (ok) {
      if (!ok) return pending(pfx, san, items, 'Chưa ghi kết quả: ' + fmtNum(items.length) + ' mã khớp ' + label + ' vẫn đang Chờ đối soát.');
      return send(pfx, san, items);
    });
  }

  function pending(pfx, san, items, msg) {
    markVuaKhop(pfx, false, 'Chưa ghi vào kho chung');
    banner(pfx, 'pending', esc(msg), { label: 'Chuyển ' + fmtNum(items.length) + ' mã sang Đã khớp', fn: function () { send(pfx, san, items); } });
  }

  function send(pfx, san, items) {
    banner(pfx, 'pending', 'Đang ghi kết quả vào kho chung…');
    var payload = items.map(function (it) { return { ma: it.ma, gian: it.gian, loai: it.loai }; });
    return Api.reconcile(san, payload).then(function (st) {
      Kho.apply(st);
      var k = st.ketQua || {};
      var x = k.khop !== undefined ? k.khop : items.length;
      var msg = 'Đã chuyển ' + fmtNum(x) + ' mã ' + SAN_LABEL[san] + ' sang Đã khớp. Kho còn ' + fmtNum(st.info.soCho) + ' mã Chờ đối soát.';
      if (x < items.length) msg += ' (' + fmtNum(items.length - x) + ' mã đã được chuyển trước đó hoặc không còn trong kho.)';
      banner(pfx, 'done', esc(msg));
      markVuaKhop(pfx, true, 'Đã chuyển sang Đã khớp', k.ngayKhop);
      UI.toast(msg, null, 'ok');
    }, function (err) {
      pending(pfx, san, items, 'Chưa ghi được kết quả vào kho chung: ' + err.message);
    });
  }

  /* ---------- Theo dõi "Sàn báo, kho chưa nhận" qua các tuần ----------
     Tự gửi danh sách thiếu của lần đối soát vừa chạy (không đổi kho, không cần
     xác nhận). Lỗi mạng chỉ báo + nút gửi lại, không chặn bước chuyển Đã khớp. */
  function guiTheoDoi(pfx, san, missA) {
    var box = document.getElementById(pfx + '_tdBox');
    var items = TheoDoi.payload(missA);
    function ve(kind, text, retry) {
      box.innerHTML = '<span class="chip ' + kind + '">' + esc(text) + '</span>' +
        (retry ? '<button class="btn-export" type="button">Gửi lại</button>' : '');
      if (retry) box.querySelector('button').onclick = function () { guiTheoDoi(pfx, san, missA); };
    }
    if (!items.length || !Api.configured()) { box.innerHTML = ''; return Promise.resolve(); }
    ve('chip-warn', 'Đang lưu danh sách theo dõi…');
    return Api.theoDoi(san, items).then(function (st) {
      Kho.apply(st);
      var k = st.ketQua || {};
      ve('chip-ok', 'Đã lưu theo dõi: ' + fmtNum(k.them || 0) + ' mã mới, ' + fmtNum(k.vanThieu || 0) + ' mã vẫn thiếu từ trước' +
        (k.khac ? ', ' + fmtNum(k.khac) + ' mã đã về kho / đã xử lý' : '') + '. Xem ở tab Đã đối soát › Sàn báo thiếu.');
    }, function (err) {
      ve('chip-warn', 'Chưa lưu được danh sách theo dõi: ' + err.message, true);
    });
  }

  return { loadForRun: loadForRun, offerKhop: offerKhop, hide: hide, onNote: onNote, guiTheoDoi: guiTheoDoi };
})();
