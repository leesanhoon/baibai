/* BàiBài UI */
(function () {
  'use strict';
  const B = window.BB;
  const KEY = 'baibai.v1';
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pct = (x, d) => (x * 100).toFixed(d == null ? 1 : d).replace('.', ',') + '%';
  const view = $('#view');

  // ---------- state ----------
  const DEF = {
    poker: { players: 4, hero: [], board: [], dead: [], pot: 0, call: 0, mem: 'auto' },
    xd: { rule: 'vn', decks: 1, player: [], up: [], seen: [] },
    ledger: { game: 'poker', players: 4, heroSeat: 0, names: [] },
    rounds: [],
    quiz: { n: 0, err: 0, best: null },
    sim: { players: 4, trials: 1500 }
  };
  let S;
  try { S = Object.assign({}, DEF, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = Object.assign({}, DEF); }
  for (const k of Object.keys(DEF)) if (typeof DEF[k] === 'object' && !Array.isArray(DEF[k])) S[k] = Object.assign({}, DEF[k], S[k]);
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  // Data carried over from the old address (baibai.tanninh.id.vn → thanbai): #nhan=<base64 JSON>&to=<hash>
  let movedNote = false;
  (function importMoved() {
    const m = location.hash.match(/^#nhan=([^&]+)(?:&to=(.*))?$/);
    if (!m) return;
    const to = m[2] ? decodeURIComponent(m[2]) : '#/poker';
    try {
      const d = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1])))));
      const localRounds = (S.rounds || []).length;
      if (d && typeof d === 'object' && (d.rounds || []).length >= localRounds) {
        for (const k of Object.keys(DEF)) if (d[k] != null) S[k] = typeof DEF[k] === 'object' && !Array.isArray(DEF[k]) ? Object.assign({}, DEF[k], d[k]) : d[k];
        save(); movedNote = true;
      }
    } catch (e) { /* ignore bad payload */ }
    history.replaceState(null, '', location.pathname + location.search + (to || '#/poker'));
  })();

  // ---------- card rendering ----------
  function pc(c, size) {
    const l = B.label(c);
    const r = l.slice(0, -1), s = l.slice(-1);
    return `<span class="pc ${size || ''} ${B.isRed(c) ? 'red' : ''}" role="img" aria-label="${esc(cardName(c))}"><span class="r">${r}</span><span class="s">${s}</span></span>`;
  }
  const SUIT_VN = ['Bích', 'Cơ', 'Rô', 'Chuồn'];
  function cardName(c) { const l = B.label(c); return l.slice(0, -1) + ' ' + SUIT_VN[B.suitOf(c)]; }
  function cardsRow(list, size) { return list.length ? list.map((c) => pc(c, size)).join('') : '<span class="muted small">chưa có</span>'; }
  function slots(id, list, max, label) {
    let h = `<div class="cards" data-slots="${id}">`;
    for (let i = 0; i < max; i++) {
      h += list[i] != null
        ? `<button class="slot filled" data-slot="${id}" aria-label="${esc(label)} lá ${i + 1}: ${esc(cardName(list[i]))}, bấm để đổi">${pc(list[i])}</button>`
        : `<button class="slot" data-slot="${id}" aria-label="Chọn ${esc(label)} lá ${i + 1}">+</button>`;
    }
    return h + '</div>';
  }

  // ---------- picker ----------
  const dlg = $('#picker');
  function openPicker(opts) {
    return new Promise((resolve) => {
      const max = opts.max;
      const sel = opts.selected.slice();
      const dis = new Set(opts.disabled || []);
      $('#pickerTitle').textContent = opts.title || 'Chọn lá bài';
      const grid = $('#pickerGrid');
      const order = [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
      let h = '';
      for (let s = 0; s < 4; s++) for (const r of order) {
        const c = B.card(r, s);
        h += `<button type="button" class="pcard ${B.isRed(c) ? 'red' : ''}" data-c="${c}" aria-label="${esc(cardName(c))}" ${dis.has(c) ? 'disabled' : ''}>${B.label(c).slice(0, -1)}<br>${B.SUIT_SYM[s]}</button>`;
      }
      grid.innerHTML = h;
      const paint = () => {
        grid.querySelectorAll('.pcard').forEach((b) => { const on = sel.includes(+b.dataset.c); b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on); });
        $('#pickerInfo').textContent = `Đã chọn ${sel.length}/${max}`;
      };
      grid.onclick = (e) => {
        const b = e.target.closest('.pcard'); if (!b || b.disabled) return;
        const c = +b.dataset.c, i = sel.indexOf(c);
        if (i >= 0) sel.splice(i, 1);
        else if (sel.length < max) sel.push(c);
        else if (max === 1) { sel[0] = c; }
        paint();
        if (max === 1 && sel.length === 1) dlg.close('ok');
      };
      paint();
      dlg.onclose = () => resolve(dlg.returnValue === 'ok' ? sel : null);
      dlg.returnValue = '';
      dlg.showModal();
    });
  }

  // ---------- camera ----------
  const camDlg = $('#cam');
  let camStream = null, camFacing = 'environment', camLoop = 0;
  function stopCam() {
    camLoop++;
    if (camStream) camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
  /**
   * targets: [{label, max}] → resolves to array of card arrays, or null if cancelled.
   * Cards already used anywhere in the scan are not assigned twice.
   */
  function scanCards(targets, opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const result = targets.map(() => []);
      const banned = new Set(opts.exclude || []);
      let ti = 0, holdStatus = 0;
      const video = $('#camVideo'), ov = $('#camOverlay'), status = $('#camStatus');
      const stab = window.CardDetector.Stabilizer(5, 3);
      const used = () => new Set([...banned, ...result.flat()]);
      const paint = () => {
        const t = targets[ti];
        $('#camTarget').innerHTML = `<span>${esc(t.label)}</span> <span class="muted small">(${result[ti].length}/${t.max} lá${targets.length > 1 ? ` · bước ${ti + 1}/${targets.length}` : ''})</span>`;
        $('#camFound').innerHTML = result[ti].map((c) => pc(c, 'sm')).join('') || '<span class="muted small">Giơ bài vào khung, máy tự ghi lá khi thấy rõ ở góc bài.</span>';
        $('#camNext').textContent = ti === targets.length - 1 ? 'Xong' : 'Người tiếp theo';
      };
      const addCards = (cards) => {
        const u = used(); let changed = false;
        for (const c of cards) {
          if (u.has(c)) continue;
          if (result[ti].length >= targets[ti].max) {
            if (ti < targets.length - 1 && opts.autoNext !== false) { ti++; stab.reset(); } else break;
          }
          result[ti].push(c); u.add(c); changed = true;
        }
        if (result[ti].length >= targets[ti].max && ti < targets.length - 1 && opts.autoNext !== false) { ti++; stab.reset(); changed = true; }
        if (changed) { paint(); if (navigator.vibrate) navigator.vibrate(30); }
      };
      const draw = (dets) => {
        const vw = video.videoWidth, vh = video.videoHeight;
        ov.width = vw; ov.height = vh;
        const g = ov.getContext('2d');
        g.clearRect(0, 0, vw, vh);
        g.lineWidth = Math.max(2, vw / 320); g.font = `600 ${Math.max(14, vw / 40)}px Be Vietnam Pro, sans-serif`;
        for (const d of dets) {
          g.strokeStyle = '#e3b456'; g.strokeRect(d.x1, d.y1, d.x2 - d.x1, d.y2 - d.y1);
          const t = B.label(d.card) + ' ' + Math.round(d.conf * 100) + '%';
          const w = g.measureText(t).width + 10, hgt = Math.max(18, vw / 34);
          g.fillStyle = '#e3b456'; g.fillRect(d.x1, d.y1 - hgt, w, hgt);
          g.fillStyle = '#1b1405'; g.fillText(t, d.x1 + 5, d.y1 - hgt * 0.25);
        }
      };
      const finish = (ok) => {
        stopCam();
        camDlg.close();
        resolve(ok ? result : null);
      };
      $('#camClose').onclick = () => finish(false);
      camDlg.oncancel = (e) => { e.preventDefault(); finish(false); };
      $('#camNext').onclick = () => { if (ti < targets.length - 1) { ti++; stab.reset(); paint(); } else finish(true); };
      $('#camUndo').onclick = () => { result[ti].pop(); paint(); };
      $('#camAi').onclick = async () => {
        const btn = $('#camAi');
        const src = video.videoWidth ? video : null;
        if (!src) { status.textContent = 'Chưa có hình từ camera.'; return; }
        btn.disabled = true; holdStatus = performance.now() + 60000; status.textContent = 'AI đang đọc ảnh (10–30 giây)…';
        try {
          const cv = document.createElement('canvas'); const sc = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
          cv.width = Math.round(video.videoWidth * sc); cv.height = Math.round(video.videoHeight * sc);
          cv.getContext('2d').drawImage(video, 0, 0, cv.width, cv.height);
          const d = await ai('/api/read-cards', { image: cv.toDataURL('image/jpeg', 0.85) });
          const cards = d.cards.map(B.parse).filter((c) => c >= 0);
          addCards(cards);
          status.textContent = cards.length ? `AI đọc được: ${cards.map(B.label).join(' ')}` : 'AI không thấy lá nào rõ.';
        } catch (err) { status.textContent = err.message; }
        holdStatus = performance.now() + 5000; btn.disabled = false;
      };
      $('#camFile').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        status.textContent = 'Đang đọc ảnh…';
        const img = new Image(); img.src = URL.createObjectURL(f);
        await img.decode();
        const dets = await window.CardDetector.detect(img, 0.4);
        addCards(dets.map((d) => d.card));
        const uniq = new Set(dets.map((d) => d.card)).size;
        holdStatus = performance.now() + 5000;
        status.textContent = uniq ? `Ảnh: thấy ${uniq} lá` : 'Ảnh: không thấy lá nào, thử ảnh rõ góc bài hơn';
        e.target.value = '';
      };
      const start = async () => {
        stopCam();
        const my = ++camLoop;
        status.textContent = 'Đang mở camera…';
        try {
          await window.CardDetector.load((m) => { status.textContent = m; });
          camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: camFacing, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false });
          video.srcObject = camStream; await video.play();
        } catch (err) {
          status.textContent = 'Không mở được camera (' + (err.name || err.message) + '). Bạn vẫn có thể chọn "Dùng ảnh có sẵn".';
          return;
        }
        if (performance.now() > holdStatus) status.textContent = 'Đang nhận bài…';
        const tick = async () => {
          if (my !== camLoop || !camDlg.open) return;
          const t0 = performance.now();
          try {
            const dets = await window.CardDetector.detect(video, 0.5);
            draw(dets);
            addCards(stab.push(dets));
            if (performance.now() > holdStatus) status.textContent = `Thấy ${new Set(dets.map((d) => d.card)).size} lá · ${Math.round(performance.now() - t0)} ms/khung`;
          } catch (err) { status.textContent = 'Lỗi nhận bài: ' + err.message; }
          setTimeout(tick, 120);
        };
        tick();
      };
      $('#camFlip').onclick = () => { camFacing = camFacing === 'environment' ? 'user' : 'environment'; start(); };
      paint();
      camDlg.showModal();
      start();
    });
  }

  // ---------- helpers ----------
  function bars(items) {
    return `<div class="bars">${items.map((it) => `<div class="bar"><span>${it.title ? `<abbr title="${esc(it.title)}">${esc(it.label)}</abbr>` : esc(it.label)}</span><span class="track"><span class="fill" style="width:${Math.min(100, it.p * 100).toFixed(2)}%;display:block"></span></span><span class="pct">${it.p > 0 && it.p < 0.001 ? '&lt;0,1%' : pct(it.p)}</span></div>`).join('')}</div>`;
  }
  function seg(name, opts, cur) {
    return `<div class="seg" role="group" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(v) === String(cur) ? 'on' : ''}" aria-pressed="${String(v) === String(cur)}">${l}</button>`).join('')}</div>`;
  }
  const later = (fn) => setTimeout(fn, 30);

  // ---------- AI (Claude qua máy chủ Hermes của Ninh) ----------
  const API = location.hostname === '127.0.0.1' || location.hostname === 'localhost' ? 'http://127.0.0.1:8102' : 'https://thanbai-api.tanninh.id.vn';
  async function ai(path, body) {
    let r;
    try {
      r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { throw new Error('Không kết nối được máy chủ AI (máy chủ có thể đang tắt). Các phần tính toán vẫn dùng bình thường.'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'AI lỗi ' + r.status);
    return d;
  }
  function md(t) { // tiny safe markdown: headings, bold, bullets, paragraphs
    const lines = esc(t).split('\n');
    let h = '', inList = false;
    for (let ln of lines) {
      ln = ln.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      const li = ln.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
      if (li) { if (!inList) { h += '<ul class="ailist">'; inList = true; } h += `<li>${li[1]}</li>`; continue; }
      if (inList) { h += '</ul>'; inList = false; }
      const hd = ln.match(/^#{1,4}\s+(.*)$/);
      if (hd) h += `<h4>${hd[1]}</h4>`;
      else if (ln.trim()) h += `<p>${ln}</p>`;
    }
    return h + (inList ? '</ul>' : '');
  }
  function aiBox(id, label, run) {
    return { html: `<div class="sec aibox"><div class="row between"><h3>AI phân tích</h3><button class="btn ghost sm" id="${id}Btn">${label}</button></div>
      <div class="row" style="margin-top:8px"><input type="text" id="${id}Q" placeholder="Hỏi thêm (tuỳ chọn), vd: có nên tố không?" aria-label="Câu hỏi thêm cho AI" style="flex:1;min-width:0" maxlength="300"></div>
      <div id="${id}Out" class="aiout" aria-live="polite"></div></div>`,
      bind() {
        const btn = $('#' + id + 'Btn'), out = $('#' + id + 'Out');
        if (!btn) return;
        btn.onclick = async () => {
          btn.disabled = true; out.innerHTML = '<p class="muted small">AI đang suy nghĩ, thường mất 10–30 giây…</p>';
          try { const d = await run(($('#' + id + 'Q') || {}).value || ''); out.innerHTML = md(d.text) + '<p class="muted small">Trả lời bởi Claude, dựa trên các con số ở trên.</p>'; }
          catch (e) { out.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
          btn.disabled = false;
        };
      } };
  }
  const cardsTxt = (l) => l.map(B.label).join(' ');

  // =============== POKER ===============
  function renderPoker() {
    const P = S.poker;
    const known = P.hero.concat(P.board, P.dead);
    view.innerHTML = `
      <h1>Poker · xác suất theo 2 lá trên tay</h1>
      <div class="grid">
        <section class="panel" aria-labelledby="pk-in">
          <h2 id="pk-in">Bài của bạn</h2>
          <div class="field"><span>Số người chơi cả bàn (kể cả bạn): <b id="pkN">${P.players}</b></span>
            <input type="range" min="2" max="10" value="${P.players}" id="pkPlayers" aria-label="Số người chơi"></div>
          <div class="field"><span>2 lá trên tay</span>${slots('hero', P.hero, 2, 'Bài tay')}</div>
          <div class="field"><span>Bài chung trên bàn (flop 3 · turn 1 · river 1)</span>${slots('board', P.board, 5, 'Bài chung')}</div>
          <div class="field"><span>Lá đã lộ khác <span class="muted small">(ai đó lật ngửa, tuỳ chọn)</span></span>
            <div class="row"><div class="cards">${cardsRow(P.dead, 'xs')}</div><button class="btn ghost sm" id="pkDead">Sửa</button></div></div>
          <div class="field"><span>Tiền cược <span class="muted small">(tuỳ chọn, để máy tính có đáng theo không)</span></span>
            <div class="row"><label class="mini">Trên bàn đang có<input type="number" min="0" step="any" inputmode="decimal" id="pkPot" value="${P.pot || ''}" placeholder="0"></label>
            <label class="mini">Bạn phải bỏ thêm<input type="number" min="0" step="any" inputmode="decimal" id="pkCall" value="${P.call || ''}" placeholder="0"></label></div></div>
          <div class="field"><span>Dùng dữ liệu ván trước trong Sổ <span class="muted small">(bàn xào bài kiểu nào?)</span></span>
            ${seg('mem', [['auto', 'Máy tự đoán'], ['1', 'Xào 1 lần'], ['2', 'Xào 2–3 lần'], ['7', 'Xào kỹ'], ['off', 'Không dùng']], P.mem || 'auto')}</div>
          <div class="row">
            <button class="btn" id="pkCam">Quét bằng camera</button>
            <button class="btn ghost" id="pkClear">Ván mới</button>
          </div>
        </section>
        <section class="panel" aria-labelledby="pk-out" aria-live="polite">
          <h2 id="pk-out">Kết quả</h2>
          <div id="pkRes">${P.hero.length < 2 ? '<p class="empty">Chọn 2 lá trên tay để bắt đầu.</p>' : '<p class="muted">Đang tính…</p>'}</div>
        </section>
      </div>`;
    $('#pkPlayers').oninput = (e) => { P.players = +e.target.value; $('#pkN').textContent = P.players; };
    $('#pkPlayers').onchange = () => { save(); computePoker(); };
    view.querySelectorAll('[data-slot]').forEach((b) => (b.onclick = async () => {
      const which = b.dataset.slot;
      const cur = P[which];
      const max = which === 'hero' ? 2 : 5;
      const r = await openPicker({ max, selected: cur, disabled: known.filter((c) => !cur.includes(c)), title: which === 'hero' ? 'Chọn 2 lá trên tay' : 'Chọn bài chung (3–5 lá)' });
      if (r) { P[which] = r; save(); renderPoker(); }
    }));
    $('#pkDead').onclick = async () => {
      const r = await openPicker({ max: 30, selected: P.dead, disabled: P.hero.concat(P.board), title: 'Lá đã lộ (không còn trong bộ)' });
      if (r) { P.dead = r; save(); renderPoker(); }
    };
    $('#pkCam').onclick = async () => {
      const r = await scanCards([{ label: '2 lá trên tay bạn', max: 2 }, { label: 'Bài chung trên bàn (nếu có)', max: 5 }], { exclude: P.dead });
      if (r) { P.hero = r[0]; P.board = r[1]; save(); renderPoker(); }
    };
    $('#pkClear').onclick = () => { P.hero = []; P.board = []; P.dead = []; P.pot = 0; P.call = 0; save(); renderPoker(); };
    const money = () => { P.pot = Math.max(0, +$('#pkPot').value || 0); P.call = Math.max(0, +$('#pkCall').value || 0); save(); computePoker(); };
    $('#pkPot').onchange = money; $('#pkCall').onchange = money;
    view.querySelector('[data-seg="mem"]').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { P.mem = b.dataset.v; save(); renderPoker(); } });
    if (P.hero.length === 2) later(computePoker);
  }
  const fmtN = (x) => (+x).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  function lastPokerRound(players) {
    for (let i = S.rounds.length - 1; i >= 0; i--) {
      const r = S.rounds[i];
      if (r.game === 'poker') return r.players === players ? r : { mismatch: r };
    }
    return null;
  }
  function memoryAnalysis(P) {
    if (P.mem === 'off') return null;
    const prev = lastPokerRound(P.players);
    const head = '<div class="sec"><h3>Dự đoán từ ván trước</h3>';
    if (!prev) return { html: head + '<p class="small muted">Chưa có ván Poker nào trong Sổ. Ghi ván vừa chơi vào Sổ (quét camera bài mọi người khi lật) thì ván sau máy sẽ dùng được.</p></div>', summary: 'chưa có ván trước' };
    if (prev.mismatch) return { html: head + `<p class="small muted">Ván gần nhất trong Sổ có ${prev.mismatch.players} người, khác số người hiện tại (${P.players}), nên chưa dùng được.</p></div>`, summary: 'ván trước khác số người' };
    const known = P.hero.concat(P.board);
    const seen = new Set(prev.hands.flat().concat(prev.board || []));
    if (!known.some((c) => seen.has(c))) return { html: head + '<p class="small muted">Các lá bạn đang thấy không có lá nào xuất hiện ở ván trước, nên ván trước không giúp được gì. Máy dùng xác suất chuẩn.</p></div>', summary: 'không lá nào trùng ván trước' };
    let R, how;
    if (P.mem === 'auto') {
      const est = B.estimateRiffles(S.rounds.filter((r) => r.game === 'poker'));
      if (est.best == null || est.pairs < 3) { R = 2; how = `Sổ mới có ${est.pairs} cặp ván liền nhau đủ bài, chưa đủ để máy tự đoán cách xào (cần từ 3). Tạm giả sử bàn xào 2–3 lần.`; }
      else { R = est.best; how = `Từ ${est.pairs} cặp ván trong Sổ, máy đoán bàn này xào khoảng <b>${R >= 7 ? '7 lần trở lên (kỹ)' : R + ' lần'}</b>.`; }
    } else { R = +P.mem; how = R >= 7 ? 'Bạn chọn: bài xào kỹ.' : `Bạn chọn: xào ${R === 1 ? '1 lần' : '2–3 lần'}.`; if (R === 2) R = 2; }
    if (R >= 7) return { html: head + `<p class="small">${how}</p><p class="small">Bài xào kỹ thì ván trước <b>không giúp đoán được gì</b>. Mọi lá còn lại có khả năng ra như nhau. Máy dùng xác suất chuẩn.</p></div>`, summary: 'bài xào kỹ, dữ liệu cũ vô dụng' };
    const bl = Math.min(4, P.board.length);
    if (P.board.length === 5) return { html: head + '<p class="small muted">Đã đủ 5 lá chung, không còn lá nào để đoán.</p></div>', summary: 'đã đủ bài chung' };
    const model = B.memoryModel({ players: P.players, boardLen: bl === 1 || bl === 2 ? 0 : bl, riffles: R, heroSeat: 0, trials: 12000 });
    const w = B.memoryWeights(model, prev, known.slice(0, model.board.length));
    const eqm = B.equityWeighted({ hero: P.hero, board: P.board, dead: P.dead, opponents: P.players - 1, iters: 8000, weights: w });
    const un = B.remainingDeck(known.concat(P.dead));
    const tot = un.reduce((a, c) => a + w.board[c], 0);
    const top = un.map((c) => ({ c, p: w.board[c] / tot })).sort((a, b) => b.p - a.p);
    const base = 1 / un.length;
    const next = ['flop', '', '', 'turn', 'river'][P.board.length];
    const hot = top.filter((x) => x.p / base >= 1.5).slice(0, 8);
    const cold = top.filter((x) => x.p / base <= 0.35);
    const pHot = hot.reduce((a, x) => a + x.p, 0);
    const pCold = cold.reduce((a, x) => a + x.p, 0);
    const nowEq = B.equity({ hero: P.hero, board: P.board, dead: P.dead, opponents: P.players - 1, iters: 8000, seed: 7 }).equity;
    const d = eqm.equity - nowEq;
    const nextName = next === 'flop' ? 'đầu tiên của flop' : next;
    let html = head + `<p class="small">${how}</p>`;
    if (hot.length) html += `<p class="small">Lá ${nextName} <b>dễ ra hơn</b> theo ván trước (mỗi lá bình thường chỉ ${pct(base)}):</p>
      <ul class="list">${hot.map((x) => `<li><span>${pc(x.c, 'xs')} <span class="muted small">gấp ${(x.p / base).toFixed(1)} lần bình thường</span></span><b>${pct(x.p)}</b></li>`).join('')}</ul>
      <p class="small">${hot.length} lá này cộng lại: <b>${pct(pHot)}</b> (bình thường ${pct(hot.length * base)}).</p>`;
    else html += `<p class="small">Không có lá nào nổi bật dễ ra hơn hẳn cho lá ${nextName}.</p>`;
    if (cold.length) html += `<p class="small"><b>Khó ra</b> ở lá ${nextName} (${cold.length} lá, cộng lại chỉ ${pct(pCold)} thay vì ${pct(cold.length * base)}):</p>
      <div class="cards">${cold.slice(0, 16).map((x) => pc(x.c, 'xs')).join('')}${cold.length > 16 ? '<span class="muted small">…</span>' : ''}</div>`;
    html += `<p class="small">Phần ăn của bạn khi tính cả ván trước: <b>${pct(eqm.equity)}</b> (xác suất chuẩn: ${pct(nowEq)}, ${Math.abs(d) < 0.01 ? 'gần như không đổi' : d > 0 ? 'tăng ' + pct(d) : 'giảm ' + pct(-d)}).</p>
      <p class="muted small">Đây chỉ là nghiêng xác suất, không phải biết chắc. Kiểm chứng trên giả lập (bàn 4 người, xào 2 lần): sau flop, 5 lá máy chọn chứa đúng lá turn khoảng 23% số lần, đoán bừa chỉ 11%. Xào từ 5 lần trở lên thì gần như hết tác dụng.</p></div>`;
    return { html, eq: eqm, summary: `${how.replace(/<[^>]+>/g, '')} Lá kế dễ ra hơn: ${hot.slice(0, 5).map((x) => B.label(x.c) + ' ' + pct(x.p)).join(', ') || 'không có lá nổi bật'}; khó ra: ${cold.length} lá (bình thường ${pct(base)}/lá). Phần ăn tính cả ván trước ${pct(eqm.equity)} so với chuẩn ${pct(nowEq)}.` };
  }
  function computePoker() {
    const P = S.poker, el = $('#pkRes');
    if (!el || P.hero.length < 2) return;
    if (P.board.length > 0 && P.board.length < 3) { el.innerHTML = '<p class="note">Bài chung cần đủ 3 lá (flop) trở lên.</p>'; return; }
    const opp = P.players - 1;
    const iters = opp >= 6 ? 12000 : 20000;
    const eq = B.equity({ hero: P.hero, board: P.board, dead: P.dead, opponents: opp, iters });
    const dist = P.board.length >= 3 ? B.riverDistribution(P.hero, P.board, P.dead) : null;
    const atLeast = dist ? dist.atLeast : eq.atLeast;
    const stage = ['Trước flop', '', '', 'Sau flop', 'Sau turn', 'Sau river'][P.board.length];
    let h = `
      <p class="muted small">${stage} · ${opp} đối thủ · ${eq.iters.toLocaleString('vi-VN')} ván giả lập</p>
      <div class="kpis">
        <div class="kpi"><div class="lbl">Thắng</div><div class="val win">${pct(eq.win)}</div></div>
        <div class="kpi"><div class="lbl">Hoà</div><div class="val tie">${pct(eq.tie)}</div></div>
        <div class="kpi"><div class="lbl">Thua</div><div class="val lose">${pct(eq.lose)}</div></div>
      </div>
      <div class="stack" style="margin:12px 0" aria-hidden="true"><i style="width:${eq.win * 100}%;background:var(--ok)"></i><i style="width:${eq.tie * 100}%;background:var(--warn)"></i><i style="width:${eq.lose * 100}%;background:var(--bad)"></i></div>
      <p class="small">Phần chia trung bình bạn ăn được: <b>${pct(eq.equity)}</b> (chia đều nếu hoà). Đánh ngẫu nhiên thì mỗi người được ${pct(1 / P.players)}.</p>
      <div class="sec"><h3>Khả năng lên bộ khi đủ 5 lá chung</h3>
      ${bars(B.CATS.map((c, i) => ({ label: c, title: B.CATS_EXPLAIN[i], p: i === 0 ? atLeast[0] - atLeast[1] : atLeast[i] })).slice(1).reverse())}
      <p class="muted small">Mỗi dòng là xác suất có được bộ đó <b>hoặc mạnh hơn</b>. ${dist ? 'Tính chính xác bằng cách duyệt hết các lá còn lại.' : 'Tính bằng giả lập.'}</p></div>`;
    if (P.board.length === 0) {
      const f = B.holeFacts(P.hero, P.dead);
      h += `<div class="sec"><h3>Các lá cần ra để khớp 2 lá trên tay</h3><ul class="list">${f.map((x) => `<li><span>${esc(x.text)}</span><b>${pct(x.p)}</b></li>`).join('')}</ul></div>`;
    }
    const o = B.outs(P.hero, P.board, P.dead);
    if (o) {
      const groups = {};
      o.outs.forEach((x) => { (groups[x.cat] = groups[x.cat] || []).push(x.card); });
      h += `<div class="sec"><h3>Lá giúp bạn mạnh lên ở lá kế tiếp</h3>
        <p>Hiện có: <b>${B.CATS[o.nowCat]}</b>. Còn <b>${o.outs.length}</b>/${o.unseen} lá chưa thấy giúp bạn lên bộ cao hơn.</p>
        <ul class="list"><li><span>Ra ngay lá kế tiếp</span><b>${pct(o.pNext)}</b></li>${P.board.length === 3 ? `<li><span>Ra trong 2 lá còn lại (turn hoặc river)</span><b>${pct(o.pByRiver)}</b></li>` : ''}</ul>
        ${Object.keys(groups).sort((a, b) => b - a).map((k) => `<div style="margin-top:10px"><div class="small muted">→ ${B.CATS[k]} (${groups[k].length} lá)</div><div class="cards">${groups[k].map((c) => pc(c, 'xs')).join('')}</div></div>`).join('')}
        <p class="muted small">Đây là các lá giúp bạn mạnh hơn bài trên bàn. Đối thủ vẫn có thể mạnh hơn.</p></div>`;
    }
    // ---- Dự đoán từ ván trước + đi tiếp hay dừng ----
    const mem = memoryAnalysis(P);
    const eqUse = mem && mem.eq ? mem.eq.equity : eq.equity;
    const dc = B.decide(eqUse, P.players, P.pot || 0, P.call || 0);
    const ACT = { to: ['Đi tiếp mạnh (tố)', 'ok'], theo: ['Đi tiếp (theo)', 'ok'], xem: ['Đi tiếp nếu không phải bỏ thêm tiền', 'warn'], bo: ['Dừng (bỏ bài)', 'bad'] };
    const [actTxt, actCls] = ACT[dc.action];
    let dh = `<div class="sec decide ${actCls}"><h3>Nên đi tiếp hay dừng?</h3><p class="big">${actTxt}</p>`;
    if (dc.mode === 'pot') {
      dh += `<p class="small">Bạn bỏ thêm ${fmtN(P.call)} để tranh ${fmtN(P.pot + P.call)}. Cần ăn được ít nhất <b>${pct(dc.need)}</b> mới có lời, bạn đang có <b>${pct(eqUse)}</b>.
        Trung bình mỗi lần theo như vậy bạn ${dc.ev >= 0 ? 'lời' : 'lỗ'} khoảng <b>${fmtN(Math.abs(dc.ev))}</b>.</p>`;
    } else {
      dh += `<p class="small">Bạn đang ăn được <b>${pct(eqUse)}</b>, mức chia đều của bàn ${P.players} người là ${pct(dc.fair)}. Nhập tiền cược ở bên trái để máy tính chính xác có đáng theo không.</p>`;
    }
    dh += `<p class="muted small">${mem && mem.eq ? 'Đã tính cả dữ liệu ván trước.' : 'Tính theo xác suất chuẩn (bài xào ngẫu nhiên).'} Gợi ý chỉ dựa trên bài, chưa tính cách người khác đặt cược.</p></div>`;
    h = h.replace('<div class="kpis">', dh + '<div class="kpis">');
    if (mem) h += mem.html;
    const box = aiBox('pkAi', 'Hỏi AI', (q) => {
      const grp = {};
      if (o) o.outs.forEach((x) => { (grp[B.CATS[x.cat]] = grp[B.CATS[x.cat]] || []).push(B.label(x.card)); });
      return ai('/api/advice', { game: 'poker', question: q, state: {
        'Gợi ý của máy': actTxt, 'Tiền trên bàn': P.pot || 'không nhập', 'Phải bỏ thêm': P.call || 'không nhập',
        'Cần ăn được tối thiểu để có lời': dc.mode === 'pot' ? pct(dc.need) : null,
        'Dữ liệu ván trước': mem ? mem.summary : 'không dùng',
        'Bài trên tay': cardsTxt(P.hero), 'Bài chung đang có': cardsTxt(P.board) || 'chưa ra', 'Lá đã lộ khác': cardsTxt(P.dead) || 'không',
        'Số người cả bàn (kể cả mình)': P.players, 'Vòng': stage,
        'Tỉ lệ THẮNG cả ván nếu chơi tới cuối': pct(eq.win), 'Tỉ lệ HOÀ': pct(eq.tie), 'Tỉ lệ THUA': pct(eq.lose),
        'Phần ăn trung bình (equity)': pct(eq.equity), 'Phần ăn nếu mọi người ngang nhau': pct(1 / P.players),
        'Khả năng có bộ này HOẶC MẠNH HƠN khi đủ 5 lá chung': Object.fromEntries(B.CATS.map((c, i) => [c, pct(atLeast[i])]).slice(1)),
        'Bộ đang có bây giờ': o ? B.CATS[o.nowCat] : (P.board.length ? null : 'chưa có bài chung'),
        'Lá mà nếu ra ở lá KẾ TIẾP thì mình lên NGAY bộ đó (đã thành bộ, không phải chờ thêm)': o ? grp : null,
        'Xác suất lá kế tiếp là 1 trong các lá trên': o ? pct(o.pNext) : null,
        'Xác suất ít nhất 1 lá như vậy ra trong 2 lá còn lại (turn+river) — đây KHÔNG phải tỉ lệ thắng': o && P.board.length === 3 ? pct(o.pByRiver) : null
      } });
    });
    el.innerHTML = h + box.html;
    box.bind();
  }

  // =============== XÌ DÁCH ===============
  const KIND_VN = { xiban: 'Xì bàn (2 lá A)', xidach: 'Xì dách (A + 10/J/Q/K)', nguLinh: 'Ngũ linh (5 lá ≤ 21)', quac: 'Quắc (quá 21)', non: 'Non (dưới 16, chưa được dằn)', ok: 'Đủ tuổi', bj: 'Blackjack' };
  function renderXd() {
    const X = S.xd;
    const known = X.player.concat(X.up);
    view.innerHTML = `
      <h1>Xì dách · rút hay dằn?</h1>
      <div class="grid">
        <section class="panel" aria-labelledby="xd-in">
          <h2 id="xd-in">Ván hiện tại</h2>
          <div class="field"><span>Luật chơi</span>${seg('rule', [['vn', 'Xì dách Việt Nam'], ['intl', 'Blackjack quốc tế']], X.rule)}</div>
          <div class="field"><span>Số bộ bài trộn chung</span>${seg('decks', [[1, '1 bộ'], [2, '2 bộ'], [4, '4 bộ'], [6, '6 bộ']], X.decks)}</div>
          <div class="field"><span>Bài của bạn (tối đa 5 lá)</span>${slots('player', X.player, Math.min(5, Math.max(2, X.player.length + 1)), 'Bài của bạn')}</div>
          <div class="field"><span>Lá ngửa của nhà cái <span class="muted small">(nếu có)</span></span>${slots('up', X.up, 1, 'Lá nhà cái')}</div>
          <div class="field"><span>Lá đã lật công khai từ đầu bộ <span class="muted small">(${X.seen.length} lá)</span></span>
            <div class="row"><div class="cards">${cardsRow(X.seen.slice(-14), 'xs')}${X.seen.length > 14 ? '<span class="muted small">…</span>' : ''}</div></div>
            <div class="row"><button class="btn ghost sm" id="xdSeen">Thêm/bớt</button><button class="btn ghost sm" id="xdSeenCam">Quét lá đã lật</button><button class="btn ghost sm" id="xdShuffle">Xào bộ mới (xoá)</button></div></div>
          <div class="row"><button class="btn" id="xdCam">Quét bài bằng camera</button><button class="btn ghost" id="xdNext">Ván kế (cất bài vào lá đã lật)</button></div>
        </section>
        <section class="panel" aria-live="polite"><h2>Phân tích</h2><div id="xdRes">${X.player.length < 2 ? '<p class="empty">Chọn ít nhất 2 lá của bạn.</p>' : '<p class="muted">Đang tính…</p>'}</div></section>
      </div>
      <section class="panel"><h2>Luật Xì dách Việt Nam dùng ở đây</h2>
        <p class="small">Xì bàn (2 lá A) &gt; Xì dách (A + lá 10/J/Q/K) &gt; Ngũ linh (5 lá không quá 21) &gt; điểm cao hơn. Dưới 16 điểm là <b>non</b>, không được dằn. Quá 21 là <b>quắc</b>. Lá A tính 11 hoặc 10 khi có 2 lá, 10 hoặc 1 khi có 3 lá, 1 khi từ 4 lá. Nhà cái rút tới khi đủ 15 điểm. Luật từng nhà mỗi khác; đây là luật phổ biến.</p></section>`;
    view.querySelectorAll('[data-seg]').forEach((g) => g.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      X[g.dataset.seg] = g.dataset.seg === 'decks' ? +b.dataset.v : b.dataset.v; save(); renderXd();
    }));
    view.querySelectorAll('[data-slot]').forEach((b) => (b.onclick = async () => {
      const w = b.dataset.slot, cur = X[w];
      const r = await openPicker({ max: w === 'up' ? 1 : 5, selected: cur, disabled: X.decks === 1 ? known.concat(X.seen).filter((c) => !cur.includes(c)) : [], title: w === 'up' ? 'Lá ngửa nhà cái' : 'Bài của bạn' });
      if (r) { X[w] = r; save(); renderXd(); }
    }));
    $('#xdSeen').onclick = async () => {
      const r = await openPicker({ max: 52, selected: X.seen, disabled: X.decks === 1 ? known : [], title: 'Lá đã lật công khai' });
      if (r) { X.seen = r; save(); renderXd(); }
    };
    $('#xdSeenCam').onclick = async () => {
      const r = await scanCards([{ label: 'Các lá đã lật ngửa trên bàn', max: 40 }], { exclude: X.decks === 1 ? X.seen.concat(known) : [] });
      if (r) { X.seen = X.seen.concat(r[0]); save(); renderXd(); }
    };
    $('#xdShuffle').onclick = () => { X.seen = []; save(); renderXd(); };
    $('#xdCam').onclick = async () => {
      const r = await scanCards([{ label: 'Bài của bạn', max: 5 }, { label: 'Lá ngửa nhà cái (nếu có)', max: 1 }], { exclude: X.decks === 1 ? X.seen : [] });
      if (r) { X.player = r[0]; X.up = r[1]; save(); renderXd(); }
    };
    $('#xdNext').onclick = () => { X.seen = X.seen.concat(X.player, X.up); X.player = []; X.up = []; save(); renderXd(); };
    if (X.player.length >= 2) later(computeXd);
  }
  function computeXd() {
    const X = S.xd, el = $('#xdRes'); if (!el) return;
    const up = X.up[0] != null ? X.up[0] : null;
    const sc = B.bjScore(X.player, X.rule);
    const nx = B.bjNext(X.player, X.rule, X.decks, X.seen.concat(X.up));
    const adv = B.bjAdvise({ player: X.player, dealerUp: up, rule: X.rule, decks: X.decks, seen: X.seen, iters: 12000 });
    const hl = B.hiLo(X.seen.concat(X.up), X.decks);
    const final = ['quac', 'xiban', 'xidach', 'nguLinh', 'bj'].includes(sc.kind) || X.player.length >= 5;
    const vals = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    el.innerHTML = `
      <div class="row between"><div><div class="muted small">Điểm hiện tại</div><div class="big">${sc.total}</div></div>
        <div style="text-align:right"><div class="muted small">Tình trạng</div><div><b>${KIND_VN[sc.kind]}</b>${sc.soft ? ' <span class="chip">mềm (A = 11)</span>' : ''}</div></div></div>
      ${final ? '' : `
      <div class="sec"><div class="muted small">Gợi ý</div><div class="advice ${adv.advice === 'rut' ? 'win' : 'tie'}">${adv.advice === 'rut' ? 'Nên rút thêm' : 'Nên dằn'}</div>
        <p class="small muted">${X.rule === 'vn' && sc.kind === 'non' ? 'Dưới 16 thì bắt buộc rút.' : `So sánh ${(12000).toLocaleString('vi-VN')} ván giả lập với nhà cái.`}</p></div>
      <div class="sec"><h3>Nếu rút 1 lá</h3>
        <ul class="list"><li><span>Bị quắc</span><b class="lose">${pct(nx.pBust)}</b></li><li><span>An toàn</span><b class="win">${pct(nx.pSafe)}</b></li></ul>
        ${bars(vals.map((v) => ({ label: v === 1 ? 'Lá A' : v === 10 ? '10, J, Q, K' : 'Lá ' + v, p: (nx.byVal[v] || 0) / nx.total })))}
        <p class="muted small">Còn ${nx.total} lá chưa thấy trong ${X.decks} bộ.</p></div>
      <div class="sec"><h3>Dằn ngay hay rút 1 lá rồi dằn</h3>
        <div class="tablewrap"><table><thead><tr><th></th><th>Thắng</th><th>Hoà</th><th>Thua</th></tr></thead><tbody>
        <tr><td>Dằn ngay</td><td>${pct(adv.stand.win)}</td><td>${pct(adv.stand.push)}</td><td>${pct(adv.stand.lose)}</td></tr>
        <tr><td>Rút 1 lá</td><td>${pct(adv.hit1.win)}</td><td>${pct(adv.hit1.push)}</td><td>${pct(adv.hit1.lose)}</td></tr></tbody></table></div></div>`}
      <div class="sec"><h3>Đếm bài công khai (Hi-Lo)</h3>
        <p class="small">Lá 2–6 cộng 1, lá 10/J/Q/K/A trừ 1, lá 7–9 không tính. Điểm đếm hiện tại: <b>${hl.running > 0 ? '+' : ''}${hl.running}</b>, chia theo số bộ còn lại: <b>${hl.trueCount.toFixed(1).replace('.', ',')}</b>.</p>
        <p class="small muted">${hl.trueCount >= 2 ? 'Còn nhiều lá to: rút dễ quắc hơn, nhà cái cũng dễ quắc hơn.' : hl.trueCount <= -2 ? 'Còn nhiều lá nhỏ: rút thêm ít rủi ro hơn bình thường.' : 'Bộ bài đang cân bằng.'}</p></div>`;
    const box = aiBox('xdAi', 'Hỏi AI', (q) => ai('/api/advice', { game: 'xidach', question: q, state: {
      luat: X.rule === 'vn' ? 'Xì dách Việt Nam: xì bàn > xì dách > ngũ linh > điểm; dưới 16 là non phải rút; quá 21 quắc; nhà cái rút tới 15' : 'Blackjack quốc tế, nhà cái rút tới 17',
      so_bo: X.decks, bai_toi: cardsTxt(X.player), la_ngua_nha_cai: cardsTxt(X.up), diem: sc.total, tinh_trang: KIND_VN[sc.kind],
      goi_y_may: final ? 'ván đã chốt' : (adv.advice === 'rut' ? 'rút' : 'dằn'),
      rut_1_la: final ? null : { quac: pct(nx.pBust), an_toan: pct(nx.pSafe) },
      dan_ngay: final ? null : { thang: pct(adv.stand.win), hoa: pct(adv.stand.push), thua: pct(adv.stand.lose) },
      rut_roi_dan: final ? null : { thang: pct(adv.hit1.win), hoa: pct(adv.hit1.push), thua: pct(adv.hit1.lose) },
      dem_hilo: hl.running, dem_chia_bo: +hl.trueCount.toFixed(1), so_la_da_lat: X.seen.length
    } }));
    el.insertAdjacentHTML('beforeend', box.html);
    box.bind();
  }

  // =============== SỔ GHI BÀI ===============
  function seatName(i) { return S.ledger.names[i] || (i === S.ledger.heroSeat ? 'Bạn' : 'Người ' + (i + 1)); }
  function renderSo() {
    const L = S.ledger;
    const rs = S.rounds;
    view.innerHTML = `
      <h1>Sổ ghi bài</h1>
      <p class="muted">Quay một vòng quanh bàn khi mọi người lật bài, máy ghi lại từng người. Dữ liệu này dùng cho trang Nhớ bài và kiểm tra xào bài.</p>
      <div class="grid">
        <section class="panel" aria-labelledby="so-set">
          <h2 id="so-set">Cài đặt bàn</h2>
          <div class="field"><span>Trò chơi</span>${seg('game', [['poker', 'Poker'], ['xidach', 'Xì dách']], L.game)}</div>
          <div class="field"><span>Số người chơi: <b id="soN">${L.players}</b></span><input type="range" min="2" max="10" value="${L.players}" id="soPlayers" aria-label="Số người chơi"></div>
          <div class="field"><span>Thứ tự chỗ ngồi theo chiều chia bài</span>
            ${Array.from({ length: L.players }, (_, i) => `<div class="row" style="margin-bottom:6px"><input type="text" data-name="${i}" value="${esc(L.names[i] || '')}" placeholder="${i === L.heroSeat ? 'Bạn' : 'Người ' + (i + 1)}" aria-label="Tên chỗ ${i + 1}" style="flex:1;min-width:0"><label class="small"><input type="radio" name="hero" value="${i}" ${i === L.heroSeat ? 'checked' : ''}> là tôi</label></div>`).join('')}
          </div>
        </section>
        <section class="panel" aria-labelledby="so-new">
          <h2 id="so-new">Ghi ván mới</h2>
          <p class="small">Bấm quét, rồi lia camera lần lượt qua bài của từng người theo thứ tự chỗ ngồi${L.game === 'poker' ? ', cuối cùng là bài chung' : ''}. Mỗi người đủ lá thì máy tự sang người kế. Người úp bài không lật thì bấm "Người tiếp theo".</p>
          <div class="row"><button class="btn" id="soCam">Quét một vòng</button><button class="btn ghost" id="soManual">Nhập tay</button></div>
          <div class="sec small muted">Đã ghi <b>${rs.length}</b> ván.
            <div class="row" style="margin-top:8px"><button class="btn ghost sm" id="soExport" ${rs.length ? '' : 'disabled'}>Tải dữ liệu (JSON)</button>
            <label class="btn ghost sm filebtn">Nạp dữ liệu<input type="file" accept="application/json" id="soImport" hidden></label>
            <button class="btn ghost sm" id="soDemo">Thêm 20 ván mẫu</button>
            <button class="btn ghost sm" id="soWipe" ${rs.length ? '' : 'disabled'}>Xoá hết</button></div></div>
        </section>
      </div>
      <section class="panel"><h2>Lịch sử ván</h2>${rs.length ? `<div class="tablewrap"><table><thead><tr><th>#</th><th>Trò</th><th>Bài từng người</th>${L.game === 'poker' ? '<th>Bài chung</th>' : ''}<th></th></tr></thead><tbody>
        ${rs.slice().reverse().map((r) => `<tr><td>${r.id}</td><td>${r.game === 'poker' ? 'Poker' : 'Xì dách'}</td>
          <td>${r.hands.map((h, i) => `<div class="row" style="gap:6px;margin:2px 0"><span class="small" style="min-width:64px">${esc(r.names ? r.names[i] : 'Người ' + (i + 1))}${i === r.heroSeat ? ' ★' : ''}</span><span class="cards">${h.length ? h.map((c) => pc(c, 'xs')).join('') : '<span class="muted small">úp</span>'}</span></div>`).join('')}</td>
          ${L.game === 'poker' ? `<td><span class="cards">${(r.board || []).map((c) => pc(c, 'xs')).join('')}</span></td>` : ''}
          <td><button class="btn ghost sm" data-del="${r.id}" aria-label="Xoá ván ${r.id}">Xoá</button></td></tr>`).join('')}
        </tbody></table></div>` : '<p class="empty">Chưa có ván nào.</p>'}</section>`;
    $('#soPlayers').oninput = (e) => { $('#soN').textContent = e.target.value; };
    $('#soPlayers').onchange = (e) => { L.players = +e.target.value; if (L.heroSeat >= L.players) L.heroSeat = 0; save(); renderSo(); };
    view.querySelectorAll('[data-seg]').forEach((g) => g.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { L.game = b.dataset.v; save(); renderSo(); } }));
    view.querySelectorAll('[data-name]').forEach((i) => (i.onchange = () => { L.names[+i.dataset.name] = i.value.trim(); save(); }));
    view.querySelectorAll('input[name=hero]').forEach((r) => (r.onchange = () => { L.heroSeat = +r.value; save(); renderSo(); }));
    const targets = () => {
      const t = Array.from({ length: L.players }, (_, i) => ({ label: seatName(i), max: L.game === 'poker' ? 2 : 5 }));
      if (L.game === 'poker') t.push({ label: 'Bài chung', max: 5 });
      return t;
    };
    const commit = (res) => {
      const id = (S.rounds.reduce((m, r) => Math.max(m, r.id), 0) || 0) + 1;
      const hands = res.slice(0, L.players);
      S.rounds.push({ id, at: Date.now(), game: L.game, players: L.players, heroSeat: L.heroSeat, names: Array.from({ length: L.players }, (_, i) => seatName(i)), hands, board: L.game === 'poker' ? res[L.players] || [] : [] });
      save(); renderSo();
    };
    $('#soCam').onclick = async () => { const r = await scanCards(targets()); if (r) commit(r); };
    $('#soManual').onclick = async () => {
      const t = targets(); const res = []; const used = [];
      for (const x of t) {
        const r = await openPicker({ max: x.max, selected: [], disabled: used, title: x.label + ` (tối đa ${x.max} lá, bỏ trống nếu úp)` });
        if (r == null) return;
        res.push(r); used.push(...r);
      }
      commit(res);
    };
    $('#soExport').onclick = () => {
      const blob = new Blob([JSON.stringify({ app: 'baibai', v: 1, rounds: S.rounds }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'baibai-so-bai.json'; a.click();
    };
    $('#soImport').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); if (!Array.isArray(d.rounds)) throw 0; S.rounds = d.rounds; save(); renderSo(); }
      catch (err) { alertBox('Tệp không đúng định dạng sổ bài.'); }
    };
    $('#soDemo').onclick = () => { addDemoRounds(20, 2); renderSo(); };
    $('#soWipe').onclick = () => confirmBox('Xoá toàn bộ ' + S.rounds.length + ' ván đã ghi?', () => { S.rounds = []; save(); renderSo(); });
    view.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { S.rounds = S.rounds.filter((r) => r.id !== +b.dataset.del); save(); renderSo(); }));
  }
  /** Sample data: a sloppy home game (gather + `riffles` riffles + cut), all hands revealed. */
  function addDemoRounds(n, riffles) {
    const L = S.ledger, rand = Math.random;
    const players = L.game === 'poker' ? L.players : L.players;
    let deck = B.shuffleInPlace(B.FULL.slice(), rand);
    let id = S.rounds.reduce((m, r) => Math.max(m, r.id), 0);
    for (let k = 0; k < n; k++) {
      const rd = B.dealRound(deck, players, true, true);
      S.rounds.push({ id: ++id, at: Date.now(), game: 'poker', players, heroSeat: L.heroSeat, names: Array.from({ length: players }, (_, i) => seatName(i)), hands: rd.hands, board: rd.board, demo: true });
      deck = B.gather(rd);
      for (let i = 0; i < riffles; i++) deck = B.riffle(deck, rand);
      deck = B.cutDeck(deck, rand);
    }
    save();
  }

  // =============== NHỚ BÀI ===============
  let nhoMine = [];
  function renderNho() {
    const pokerRounds = S.rounds.filter((r) => r.game === 'poker');
    const prev = pokerRounds[pokerRounds.length - 1];
    view.innerHTML = `
      <h1>Nhớ bài · AI đoán từ ván trước</h1>
      <div class="note" style="margin-bottom:20px"><strong>Chế độ cả bàn cùng biết.</strong> Trang này dành cho đồ án và chơi vui khi mọi người đều đồng ý và cùng nhìn màn hình. Nó đoán dựa trên việc bài xào chưa kỹ thì các lá ván trước còn dính cụm. Phần "AI đoán đúng bao nhiêu" bên dưới cho biết cách đoán này có thật sự tốt hơn đoán mò không.</div>
      <div class="grid">
        <section class="panel" aria-labelledby="nho-in">
          <h2 id="nho-in">Ván mới</h2>
          ${prev ? `<p class="small">Dựa trên ván #${prev.id} (${prev.players} người).</p>
            <div class="field"><span>2 lá bạn đang cầm</span>${slots('mine', nhoMine, 2, 'Bài của bạn')}</div>
            <div class="row"><button class="btn" id="nhoCam">Quét bằng camera</button><button class="btn ghost" id="nhoBig">Màn hình lớn cho cả bàn</button></div>
            <div class="sec"><h3>Ván trước (#${prev.id})</h3>${prev.hands.map((h, i) => `<div class="seat"><span class="who">${esc(prev.names ? prev.names[i] : 'Người ' + (i + 1))}</span><span class="cards">${h.map((c) => pc(c, 'xs')).join('') || '<span class="muted small">úp</span>'}</span></div>`).join('')}
            <div class="seat"><span class="who">Bài chung</span><span class="cards">${(prev.board || []).map((c) => pc(c, 'xs')).join('')}</span></div></div>`
            : '<p class="empty">Cần ít nhất 1 ván Poker trong Sổ ghi bài. <a href="#/so">Mở Sổ ghi bài</a></p>'}
        </section>
        <section class="panel" aria-live="polite"><h2>AI đoán</h2><div id="nhoRes">${prev ? (nhoMine.length ? '' : '<p class="empty">Chọn 2 lá bạn đang cầm.</p>') : ''}</div></section>
      </div>
      <section class="panel" aria-labelledby="nho-acc"><h2 id="nho-acc">AI đoán đúng bao nhiêu? (trên dữ liệu thật của bạn)</h2><div id="nhoAcc"></div></section>`;
    if (!prev) { renderAcc(); return; }
    view.querySelectorAll('[data-slot]').forEach((b) => (b.onclick = async () => {
      const r = await openPicker({ max: 2, selected: nhoMine, title: '2 lá bạn đang cầm' });
      if (r) { nhoMine = r; renderNho(); }
    }));
    $('#nhoCam').onclick = async () => { const r = await scanCards([{ label: '2 lá bạn đang cầm', max: 2 }]); if (r) { nhoMine = r[0]; renderNho(); } };
    $('#nhoBig').onclick = () => { const el = $('#nhoRes').closest('.panel'); if (el.requestFullscreen) el.requestFullscreen(); };
    if (nhoMine.length) renderPred(prev);
    renderAcc();
  }
  function renderPred(prev) {
    const groups = prev.hands.concat([prev.board || []]);
    const names = (prev.names || prev.hands.map((_, i) => 'Người ' + (i + 1))).concat(['Bài chung']);
    const pr = B.predict(groups, nhoMine, [], 8);
    const found = nhoMine.filter((c) => groups.some((g) => g.includes(c)));
    const el = $('#nhoRes');
    if (!found.length) { el.innerHTML = '<p class="note">Cả 2 lá của bạn đều không xuất hiện trong ván trước (hoặc nằm trong bài úp). AI không có gì để dựa vào, lúc này chỉ đoán mò được.</p>'; return; }
    const max = pr.length ? pr[0].score : 1;
    const whereOf = (c) => { const gi = groups.findIndex((g) => g.includes(c)); return names[gi]; };
    el.innerHTML = `
      <p class="small">Ván trước: ${found.map((c) => `${pc(c, 'xs')} ở <b>${esc(whereOf(c))}</b>`).join(' · ')}</p>
      <p class="small muted">Các lá dưới đây nằm cạnh lá của bạn trong ván trước. Nếu bài xào ẩu, chúng có khả năng đang ở tay người ngồi gần bạn.</p>
      ${pr.map((p) => `<div class="pred">${pc(p.card, 'sm')}<div style="flex:1;min-width:0"><div class="small">${p.reasons.map((r) => `${r.same ? 'cùng chỗ với' : 'cạnh'} ${B.label(r.from)}`).join(', ')} · ván trước ở ${esc(whereOf(p.card))}</div><div class="meter"><i style="width:${(p.score / max) * 100}%"></i></div></div></div>`).join('')}
      <p class="muted small">Đoán mò: mỗi lá chưa thấy có ${pct((2 * (prev.players - 1)) / 50)} khả năng nằm trong tay một đối thủ nào đó.</p>`;
  }
  function renderAcc() {
    const el = $('#nhoAcc'); if (!el) return;
    const rs = S.rounds.filter((r) => r.game === 'poker');
    const ev = B.evaluateRecords(rs, 4);
    const st = B.stickiness(rs);
    if (ev.preds < 1) { el.innerHTML = '<p class="muted">Cần ít nhất 2 ván Poker liền nhau có lật bài người khác để chấm điểm. Bạn có thể bấm "Thêm 20 ván mẫu" ở Sổ ghi bài để thử.</p>'; return; }
    const verdict = ev.preds < 30 ? 'Dữ liệu còn ít, chưa kết luận được. Nên ghi thêm khoảng 30 ván.'
      : ev.pValue < 0.05 ? `AI đoán tốt hơn đoán mò ${ev.lift.toFixed(1).replace('.', ',')} lần, khó là do may (p = ${ev.pValue.toFixed(3).replace('.', ',')}). Bài ở bàn này đang xào chưa kỹ.`
        : `AI không tốt hơn đoán mò một cách rõ rệt (p = ${ev.pValue.toFixed(2).replace('.', ',')}). Bài đang được xào đủ kỹ, nhớ ván trước không giúp gì.`;
    el.innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="lbl">AI đoán trúng</div><div class="val">${pct(ev.hitRate)}</div></div>
        <div class="kpi"><div class="lbl">Đoán mò trúng</div><div class="val">${pct(ev.baseline)}</div></div>
        <div class="kpi"><div class="lbl">Số lần đoán</div><div class="val">${ev.preds}</div></div>
      </div>
      <p style="margin-top:12px"><b>${verdict}</b></p>
      <div class="sec"><h3>Kiểm tra xào bài</h3>
        <p class="small">Trong ${st.pairs} cặp lá từng ở cùng một tay, có <b>${pct(st.rate)}</b> ván sau lại rơi vào cùng người hoặc hai người ngồi cạnh nhau. Nếu xào kỹ thì con số này khoảng <b>${pct(st.baseRate)}</b>.</p>
        <p class="small muted">${st.pairs < 15 ? 'Chưa đủ dữ liệu.' : st.rate > st.baseRate * 1.4 ? 'Bài đang dính cụm: nên xào chẻ đôi khoảng 7 lần cho công bằng.' : 'Bài xào ổn.'}</p></div>
      <p class="muted small">Cách chấm: với mỗi ván, AI chỉ nhìn ván ngay trước và 2 lá của bạn, đưa ra 4 lá đoán. Đúng khi lá đó nằm trong bài đã lật của người khác. "Đoán mò" là tỉ lệ đúng nếu chọn 4 lá bất kỳ.</p>
      <div class="sec"><div class="row between"><h3>Báo cáo đồ án bằng AI</h3><button class="btn" id="repBtn">Viết báo cáo</button></div>
        <p class="small muted">AI đọc toàn bộ sổ bài (tối đa 120 ván gần nhất) cùng các số liệu trên rồi viết báo cáo ngắn. Mất khoảng 20–60 giây.</p>
        <div id="repOut" class="aiout" aria-live="polite"></div>
        <div class="row" id="repTools" hidden><button class="btn ghost sm" id="repCopy">Chép báo cáo</button><button class="btn ghost sm" id="repDl">Tải về (.md)</button></div></div>`;
    let repText = '';
    $('#repBtn').onclick = async () => {
      const btn = $('#repBtn'), out = $('#repOut');
      btn.disabled = true; out.innerHTML = '<p class="muted small">AI đang đọc sổ bài…</p>';
      try {
        const d = await ai('/api/report', { rounds: rs.slice(-120).map((r) => ({ id: r.id, names: r.names, heroSeat: r.heroSeat, hands: r.hands.map(cardsTxt), board: cardsTxt(r.board || []), mau: !!r.demo })),
          stats: { so_van: rs.length, ai_doan_trung: pct(ev.hitRate), doan_mo: pct(ev.baseline), so_lan_doan: ev.preds, gap_lan: +ev.lift.toFixed(2), p_value: +ev.pValue.toFixed(4),
            cap_la_dinh_cum: pct(st.rate), muc_neu_xao_ky: pct(st.baseRate), so_cap_xet: st.pairs } });
        repText = d.text; out.innerHTML = md(d.text); $('#repTools').hidden = false;
      } catch (e) { out.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
      btn.disabled = false;
    };
    $('#repCopy').onclick = () => navigator.clipboard && navigator.clipboard.writeText(repText);
    $('#repDl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([repText], { type: 'text/markdown' })); a.download = 'bao-cao-than-bai.md'; a.click(); };
  }

  // =============== MÔ PHỎNG ===============
  function renderSim() {
    const M = S.sim;
    view.innerHTML = `
      <h1>Mô phỏng · xào bài bao nhiêu lần thì "nhớ bài" hết tác dụng?</h1>
      <p class="muted">Máy tự chia hàng nghìn ván: gom bài theo từng tay, xào chẻ đôi (kiểu xào bài thường thấy) một số lần, cắt bài, rồi chia lại. Sau đó cho AI đoán như ở trang Nhớ bài và đếm số lần trúng.</p>
      <section class="panel">
        <div class="row" style="gap:20px">
          <label class="field" style="margin:0"><span>Số người chơi</span><select id="smP">${[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `<option ${n === M.players ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="field" style="margin:0"><span>Số ván mỗi mức</span><select id="smT">${[500, 1500, 4000].map((n) => `<option value="${n}" ${n === M.trials ? 'selected' : ''}>${n.toLocaleString('vi-VN')}</option>`).join('')}</select></label>
          <button class="btn" id="smRun">Chạy mô phỏng</button>
        </div>
        <div id="smRes" class="sec" aria-live="polite"><p class="muted">Bấm "Chạy mô phỏng".</p></div>
      </section>`;
    $('#smP').onchange = (e) => { M.players = +e.target.value; save(); };
    $('#smT').onchange = (e) => { M.trials = +e.target.value; save(); };
    $('#smRun').onclick = () => {
      $('#smRes').innerHTML = '<p class="muted">Đang chạy…</p>';
      later(() => {
        const t0 = performance.now();
        const res = B.simulateMemory({ players: M.players, trials: M.trials, riffles: [0, 1, 2, 3, 4, 5, 6, 7, 9] });
        $('#smRes').innerHTML = chart(res) + `
          <div class="tablewrap"><table><thead><tr><th>Số lần xào</th><th>AI trúng</th><th>Đoán mò</th><th>Gấp mấy lần</th></tr></thead><tbody>
          ${res.map((r) => `<tr><td>${r.riffles === 0 ? 'Không xào (chỉ cắt)' : r.riffles}</td><td>${pct(r.hitRate)}</td><td>${pct(r.baseline)}</td><td>${r.lift.toFixed(2).replace('.', ',')}×</td></tr>`).join('')}</tbody></table></div>
          <p class="small" style="margin-top:12px"><b>Kết luận:</b> xào ít (1–3 lần) thì AI đoán trúng gấp nhiều lần đoán mò. Từ khoảng 5–7 lần xào chẻ đôi, AI gần như chỉ còn đoán mò. Đây là kết quả toán học quen thuộc: cần khoảng 7 lần xào chẻ đôi để bộ 52 lá thật sự ngẫu nhiên (Bayer & Diaconis, 1992).</p>
          <p class="muted small">Chạy ${Math.round(performance.now() - t0)} ms.</p>`;
      });
    };
  }
  function chart(res) {
    const W = 640, H = 220, pad = 36, bw = (W - pad * 2) / res.length;
    const max = Math.max(...res.map((r) => r.hitRate), 0.2);
    const y = (v) => H - pad - (v / max) * (H - pad * 2);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ tỉ lệ đoán trúng theo số lần xào">`;
    res.forEach((r, i) => {
      const x = pad + i * bw + bw * 0.2;
      s += `<rect x="${x}" y="${y(r.hitRate)}" width="${bw * 0.6}" height="${H - pad - y(r.hitRate)}" rx="4" fill="#e3b456"/>`;
      s += `<text x="${x + bw * 0.3}" y="${H - pad + 18}" fill="#a3b4aa" font-size="13" text-anchor="middle">${r.riffles}</text>`;
    });
    const by = y(res[0].baseline);
    s += `<line x1="${pad}" x2="${W - pad}" y1="${by}" y2="${by}" stroke="#ff8a7a" stroke-dasharray="6 5" stroke-width="2"/><text x="${W - pad}" y="${by - 6}" fill="#ff8a7a" font-size="13" text-anchor="end">đoán mò</text>`;
    s += `<text x="${pad}" y="16" fill="#a3b4aa" font-size="13">AI đoán trúng (cột) theo số lần xào (trục ngang)</text></svg>`;
    return s;
  }

  // =============== LUYỆN TẬP ===============
  let quiz = null;
  function newQuiz() {
    const deck = B.shuffleInPlace(B.FULL.slice(), Math.random);
    const opp = 1 + Math.floor(Math.random() * 4);
    const bl = [0, 0, 3, 3, 4][Math.floor(Math.random() * 5)];
    quiz = { hero: deck.slice(0, 2), board: deck.slice(2, 2 + bl), opp, guess: 50, answer: null };
  }
  function renderLuyen() {
    if (!quiz) newQuiz();
    const Q = S.quiz;
    view.innerHTML = `
      <h1>Luyện tập · đoán khả năng thắng</h1>
      <div class="grid">
        <section class="panel">
          <p>Bạn cầm 2 lá này, gặp <b>${quiz.opp} đối thủ</b>${quiz.board.length ? `, bài chung đang có ${quiz.board.length} lá` : ', chưa ra bài chung'}.</p>
          <div class="field"><span>Bài tay</span><div class="cards">${quiz.hero.map((c) => pc(c)).join('')}</div></div>
          ${quiz.board.length ? `<div class="field"><span>Bài chung</span><div class="cards">${quiz.board.map((c) => pc(c)).join('')}</div></div>` : ''}
          <div class="field"><span>Bạn đoán phần thắng: <b id="qzV">${quiz.guess}%</b></span><input type="range" min="0" max="100" value="${quiz.guess}" id="qzG" aria-label="Phần thắng bạn đoán" ${quiz.answer != null ? 'disabled' : ''}></div>
          <div class="row">${quiz.answer == null ? '<button class="btn" id="qzOk">Xem đáp án</button>' : '<button class="btn" id="qzNew">Câu tiếp</button>'}</div>
        </section>
        <section class="panel" aria-live="polite"><h2>Kết quả</h2>
          ${quiz.answer != null ? `<div class="big">${pct(quiz.answer, 0)}</div><p>Bạn đoán ${quiz.guess}%, lệch <b>${Math.abs(Math.round(quiz.answer * 100) - quiz.guess)} điểm</b>.</p>` : '<p class="muted">Kéo thanh trượt rồi bấm Xem đáp án.</p>'}
          <div class="sec small">Đã làm <b>${Q.n}</b> câu · lệch trung bình <b>${Q.n ? (Q.err / Q.n).toFixed(1).replace('.', ',') : '–'}</b> điểm.</div>
          <div class="sec small muted">Mẹo nhanh: sau flop, số lá giúp bạn lên bộ × 4 ≈ % ra được tới river; sau turn thì × 2.</div>
        </section>
      </div>`;
    const g = $('#qzG');
    g.oninput = () => { quiz.guess = +g.value; $('#qzV').textContent = g.value + '%'; };
    if ($('#qzOk')) $('#qzOk').onclick = () => {
      quiz.answer = B.equity({ hero: quiz.hero, board: quiz.board, opponents: quiz.opp, iters: 15000 }).equity;
      Q.n++; Q.err += Math.abs(Math.round(quiz.answer * 100) - quiz.guess); save(); renderLuyen();
    };
    if ($('#qzNew')) $('#qzNew').onclick = () => { newQuiz(); renderLuyen(); };
  }

  // =============== GIỚI THIỆU ===============
  function renderAbout() {
    view.innerHTML = `
      <h1>Cách tính và giới hạn</h1>
      <section class="panel">
        <h2>Xác suất Poker</h2>
        <p>Khả năng thắng được tính bằng cách chia thử hàng chục nghìn ván với bài còn lại trong bộ (giả lập Monte Carlo), sai số khoảng ±0,5%. Khả năng lên bộ sau flop và turn được tính chính xác bằng cách thử hết mọi lá còn lại.</p>
        <h2 class="sec">Xì dách</h2>
        <p>Xác suất quắc khi rút thêm được đếm chính xác từ số lá còn lại. Gợi ý rút hay dằn dựa trên giả lập ván đấu với nhà cái theo luật đã chọn.</p>
        <h2 class="sec">Nhận bài bằng camera</h2>
        <p>Dùng mô hình YOLOv8 nhỏ, nhận 52 lá qua số và chất ở góc lá, chạy ngay trong trình duyệt nên ảnh không rời khỏi máy. Lá chỉ được ghi khi thấy rõ trong 3 trên 5 khung hình liền nhau. Bài nghiêng mạnh, tối, lá bị che góc hoặc kiểu bài lạ có thể nhận sai, nên bạn luôn kiểm lại và sửa được bằng tay.</p>
        <h2 class="sec">Nhớ bài</h2>
        <p>AI chỉ có thể đoán khi bài xào chưa kỹ, vì khi đó các lá gần nhau ở ván trước vẫn còn gần nhau. Trang Mô phỏng cho thấy sau khoảng 7 lần xào chẻ đôi, cách đoán này không hơn đoán mò. Đó cũng là câu trả lời cho câu hỏi của đồ án: AI không "nhìn xuyên" được bài, nó chỉ khai thác được độ ngẫu nhiên kém của việc xào bài.</p>
        <p class="muted small">Dùng để học và chơi vui khi cả bàn cùng biết. Không dùng trong ván có cược tiền.</p>
      </section>`;
  }

  // ---------- small dialogs ----------
  function alertBox(msg) { confirmBox(msg, null); }
  function confirmBox(msg, onYes) {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog" class="picker"><p>${esc(msg)}</p><div class="picker-foot"><span></span><div class="row">${onYes ? '<button class="btn ghost" value="no">Huỷ</button>' : ''}<button class="btn" value="yes">${onYes ? 'Đồng ý' : 'Đóng'}</button></div></div></form>`;
    document.body.appendChild(d);
    d.onclose = () => { if (d.returnValue === 'yes' && onYes) onYes(); d.remove(); };
    d.showModal();
  }

  // ---------- router ----------
  const ROUTES = { poker: renderPoker, xidach: renderXd, so: renderSo, nho: renderNho, mophong: renderSim, luyen: renderLuyen, gioithieu: renderAbout };
  function route() {
    const r = (location.hash.replace(/^#\/?/, '') || 'poker').split('?')[0];
    const fn = ROUTES[r] || renderPoker;
    document.querySelectorAll('.tabs a').forEach((a) => { const on = a.dataset.r === r; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    fn();
    view.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
  if (movedNote) {
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status');
    t.textContent = 'Đã chuyển dữ liệu từ địa chỉ cũ baibai sang thanbai';
    document.body.appendChild(t); setTimeout(() => t.remove(), 5000);
  }
  if ('serviceWorker' in navigator && !/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.BBApp = { S, save, route, scanCards };
})();
