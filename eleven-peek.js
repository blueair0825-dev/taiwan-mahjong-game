/* 十一點半 eleven-peek.js — 咪牌動畫：自己用手指掀大牌、別人門前那張小小地掀。只管動畫，牌是哪張、輪到誰都由 eleven.js 給 */
(function () {
  'use strict';
  var E = window.ElevenEngine, PC = window.PokerCards, IDLE = 8000;
  var area, cv, tip, g, off, og, dpr = 1, VW = 0, VH = 0, S = null, W = 200, H = 300, IX = 28, IY = 78; // 牌的座標都用 200×300，左上角是 0,0；IX、IY 是角落數字的大小
  function init(a, c, t) {
    area = a; cv = c; tip = t; g = cv.getContext('2d'); off = document.createElement('canvas'); og = off.getContext('2d');
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  }
  function size() {
    var w = area.clientWidth, h = area.clientHeight, d = Math.min(2, window.devicePixelRatio || 1); if (w === VW && h === VH && d === dpr) return;
    dpr = d; VW = w; VH = h; [cv, off].forEach(function (c) { c.width = VW * dpr; c.height = VH * dpr; });
    if (S && S.mine && S.ready && !S.open) { S.k = bigK(); S.x = VW / 2; S.y = VH * 0.47; } paint();
  }
  function bigK() { return Math.min(VW * 0.56 / W, VH * 0.6 / H); }
  /* ---------- 畫牌 ---------- */
  function rr(x, a, b, w, h, r) { x.beginPath(); x.moveTo(a + r, b); x.arcTo(a + w, b, a + w, b + h, r); x.arcTo(a + w, b + h, a, b + h, r); x.arcTo(a, b + h, a, b, r); x.arcTo(a, b, a + w, b, r); x.closePath(); }
  function face(x, c, idx) { // idx：角落數字的深淺；咪牌時蓋住，只看得到花色排列
    var o = E.cardOf(c), im = PC.img(o.file, true); if (!PC.ready(im)) im = PC.img(o.file);
    x.save(); rr(x, 0, 0, W, H, 14); x.clip(); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    if (PC.ready(im)) x.drawImage(im, 0, 0, W, H);
    else { x.fillStyle = o.red ? '#d2182b' : '#191919'; x.textAlign = 'center'; x.font = '700 90px Arial,sans-serif'; x.fillText(o.suit + '\uFE0E', W / 2, 235); if (idx > 0) { x.globalAlpha = idx; x.fillText(o.label, W / 2, 125); x.globalAlpha = 1; } x.restore(); return; }
    if (idx < 1) { x.globalAlpha = 1 - idx; x.fillStyle = '#fff'; x.fillRect(0, 0, IX, IY); x.fillRect(W - IX, H - IY, IX, IY); } x.restore();
  }
  function back(x) {
    x.fillStyle = '#fffdf6'; rr(x, 0, 0, W, H, 14); x.fill(); x.save(); rr(x, 9, 9, W - 18, H - 18, 8); x.clip(); x.fillStyle = '#a92d39'; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#8a212c'; x.lineWidth = 7; for (var i = -H; i < W + H; i += 20) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H, H); x.moveTo(i, 0); x.lineTo(i - H, H); x.stroke(); } x.restore();
  }
  function half(x, m, n) { var k = 900, tx = -n.y * k, ty = n.x * k; x.beginPath(); x.moveTo(m.x + tx, m.y + ty); x.lineTo(m.x - tx, m.y - ty); x.lineTo(m.x - tx + n.x * k, m.y - ty + n.y * k); x.lineTo(m.x + tx + n.x * k, m.y + ty + n.y * k); x.closePath(); }
  function fold(c, p) { var dx = p.x - c.x, dy = p.y - c.y, d = Math.sqrt(dx * dx + dy * dy); if (d < 1) return null; return { n: { x: dx / d, y: dy / d }, m: { x: (p.x + c.x) / 2, y: (p.y + c.y) / 2 }, d: d / 2 }; }
  function place(x, s) { x.setTransform(dpr, 0, 0, dpr, 0, 0); x.translate(s.x, s.y); x.scale(s.k, s.k); x.translate(-W / 2, -H / 2); if (s.shift) x.translate(s.shift.x, s.shift.y); }
  function paint() {
    if (!g) return; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); if (!S) return;
    if (S.dim) { g.fillStyle = 'rgba(12,20,15,' + S.dim + ')'; g.fillRect(0, 0, cv.width, cv.height); }
    var f = S.up ? null : fold(S.c, S.p); place(g, S);
    g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 16 * dpr * S.k; g.shadowOffsetY = 6 * dpr * S.k;
    if (S.up || !f) { rr(g, 0, 0, W, H, 14); g.fillStyle = '#fff'; g.fill(); g.restore(); if (S.up) face(g, S.card, S.idx); else back(g); return; }
    g.restore(); g.save(); half(g, f.m, f.n); g.clip(); back(g); g.restore();
    /* 掀起來的那一片：先畫在另一張畫布，再連影子一起貼上 */
    og.setTransform(1, 0, 0, 1, 0, 0); og.clearRect(0, 0, off.width, off.height); place(og, S);
    var nx = f.n.x, ny = f.n.y, mn = f.m.x * nx + f.m.y * ny; og.save(); og.transform(1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny, 2 * mn * nx, 2 * mn * ny);
    half(og, f.m, { x: -nx, y: -ny }); og.clip(); og.save(); og.translate(W, 0); og.scale(-1, 1); if (S.rot) { og.translate(W, H); og.rotate(Math.PI); }
    if (S.card >= 0) face(og, S.card, 0); else { rr(og, 0, 0, W, H, 14); og.fillStyle = '#fff'; og.fill(); } og.restore(); // 別人的牌還不知道是什麼：掀起來是白的
    var w = Math.min(60, f.d), gr = og.createLinearGradient(f.m.x, f.m.y, f.m.x - nx * w, f.m.y - ny * w), a = 1 - (S.flat || 0);
    gr.addColorStop(0, 'rgba(60,40,20,' + 0.42 * a + ')'); gr.addColorStop(0.35, 'rgba(60,40,20,' + 0.1 * a + ')'); gr.addColorStop(0.6, 'rgba(255,255,255,0)'); og.save(); rr(og, 0, 0, W, H, 14); og.clip(); og.fillStyle = gr; og.fillRect(-10, -10, W + 20, H + 20); og.restore(); og.restore();
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 14 * dpr * S.k; g.shadowOffsetY = 3 * dpr * S.k; g.drawImage(off, 0, 0); g.restore();
  }
  /* ---------- 動畫 ---------- */
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(2 - 2 * t, 2) / 2; }
  function lerp(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
  function run(ms, step, done) { // S 換掉或手指按下就停；畫面切到背景時用計時器補，不會卡住
    var s = S, id = s.job = (s.job || 0) + 1, t0 = Date.now(), stopAt = setTimeout(function () { tick(true); }, ms + 400);
    function tick(end) {
      if (S !== s || s.job !== id || s.end0 === id) { clearTimeout(stopAt); return; } var t = end === true ? 1 : Math.min(1, (Date.now() - t0) / ms); step(t); paint();
      if (t < 1) requestAnimationFrame(tick); else { s.end0 = id; clearTimeout(stopAt); if (done) done(); }
    } tick();
  }
  function grip(x, y) { // 摸到角落就掀角，不然掀最近的那一邊
    var cx = x < W * 0.33 ? 0 : x > W * 0.67 ? W : -1, cy = y < H * 0.3 ? 0 : y > H * 0.7 ? H : -1; S.edge = null; S.rot = true;
    if (cx >= 0 && cy >= 0) { S.c = { x: cx, y: cy }; S.end = { x: cx, y: cy ? -H : 2 * H }; S.back = { x: 0, y: cy ? H : -H }; }
    else if (cx >= 0) { S.c = { x: cx, y: H / 2 }; S.edge = { x: cx ? -1 : 1, y: 0 }; S.end = { x: cx ? -W : 2 * W, y: H / 2 }; S.back = { x: cx ? W : -W, y: 0 }; S.rot = false; }
    else { if (cy < 0) cy = H; S.c = { x: W / 2, y: cy }; S.edge = { x: 0, y: cy ? -1 : 1 }; S.end = { x: W / 2, y: cy ? -H : 2 * H }; S.back = { x: 0, y: cy ? H : -H }; }
    S.p = { x: S.c.x, y: S.c.y };
  }
  function flip(ms) { // 整張翻開
    if (!S || S.open) return; S.open = true; S.held = false; clearTimeout(S.idle); tip.textContent = ''; var a = S.p; if (S.onOpen) S.onOpen(); if (!S) return;
    run(ms || 420, function (t) { var e = ease(t); S.p = lerp(a, S.end, e); S.shift = lerp({ x: 0, y: 0 }, S.back, e); S.flat = e; }, function () {
      S.up = true; S.shift = null; run(220, function (t) { S.idx = t; }, function () { var s = S; setTimeout(function () { if (S === s) fly(); }, s.wait); });
    });
  }
  function spot(el) { var r = el.getBoundingClientRect(), a = area.getBoundingClientRect(); return { x: r.left - a.left + r.width / 2, y: r.top - a.top + r.height / 2, k: r.width / W }; }
  function fly() {
    var el = S.slot(), a = { x: S.x, y: S.y, k: S.k, dim: S.dim }, b = el ? spot(el) : a, done = S.done;
    run(300, function (t) { var e = ease(t); S.x = a.x + (b.x - a.x) * e; S.y = a.y + (b.y - a.y) * e; S.k = a.k + (b.k - a.k) * e; S.dim = a.dim * (1 - e); }, function () { clear(); done(); });
  }
  function clear() { if (S) clearTimeout(S.idle); S = null; if (tip) tip.textContent = ''; if (cv) cv.style.pointerEvents = 'none'; paint(); }
  function idle() { var s = S; clearTimeout(s.idle); s.idle = setTimeout(function () { if (S !== s || s.held || s.open) return; grip(W / 2, H); run(2600, function (t) { S.p = { x: W / 2, y: H - H * 0.8 * ease(t) }; }, function () { flip(); }); }, IDLE); }
  /* 自己咪：o = { seat, card, from 牌堆, slot() 飛回哪裡, onOpen() 翻開時, done() 放好後 } */
  function mine(o) {
    size(); var k = bigK(), a = spot(o.from); clear();
    S = { seat: o.seat, card: o.card, x: a.x, y: a.y, k: a.k, dim: 0, idx: 0, mine: true, wait: 700, slot: o.slot, onOpen: o.onOpen, done: o.done };
    cv.style.pointerEvents = 'auto'; PC.img(E.cardOf(o.card).file, true); grip(W, H); tip.textContent = '用手指從牌角或牌邊慢慢掀開\n點一下就直接翻開';
    run(320, function (t) { var e = ease(t); S.x = a.x + (VW / 2 - a.x) * e; S.y = a.y + (VH * 0.47 - a.y) * e; S.k = a.k + (k - a.k) * e; S.dim = 0.55 * e; }, function () {
      S.ready = true; idle(); var s = S; run(1100, function (t) { var q = Math.sin(t * Math.PI) * 34; s.p = { x: W - q, y: H - q }; });
    });
  }
  /* 別人咪：在他門前小小地掀，等 show 給牌才翻開 */
  function watch(o) {
    size(); clear(); var el = o.slot(); if (!el) return; var b = spot(el); S = { seat: o.seat, card: -1, x: b.x + 4, y: b.y + 4, k: b.k * 1.3, dim: 0, idx: 0, wait: 350, slot: o.slot, done: o.done }; grip(W, H);
    (function loop() { run(1500, function (t) { var q = Math.sin(t * Math.PI) * 0.45; S.p = { x: W - W * 0.55 * q, y: H - H * q }; }, loop); })();
  }
  function show(card) { if (!S || S.open) return; S.card = card; if (S.mine) { flip(); return; } flip(320); }
  /* ---------- 手指 ---------- */
  function local(e) { var a = area.getBoundingClientRect(); return { x: (e.clientX - a.left - S.x) / S.k + W / 2, y: (e.clientY - a.top - S.y) / S.k + H / 2 }; }
  function down(e) {
    if (!S || !S.mine || !S.ready || S.open || S.held) return; var q = local(e); if (q.x < -45 || q.y < -45 || q.x > W + 45 || q.y > H + 45) return;
    e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (x) {} S.job++; clearTimeout(S.idle); S.held = true; S.pid = e.pointerId; S.from = q; S.moved = false; grip(q.x, q.y); paint();
  }
  function move(e) {
    if (!S || !S.held || e.pointerId !== S.pid) return; var q = local(e), dx = (q.x - S.from.x) * 1.25, dy = (q.y - S.from.y) * 1.25; if (Math.abs(dx) + Math.abs(dy) > 9) S.moved = true; if (!S.moved) return;
    if (S.edge) { var v = Math.max(0, dx * S.edge.x + dy * S.edge.y); S.p = { x: S.c.x + S.edge.x * v, y: S.c.y + S.edge.y * v }; }
    else S.p = { x: S.c.x + (S.c.x ? Math.min(0, dx) : Math.max(0, dx)), y: S.c.y + (S.c.y ? Math.min(0, dy) : Math.max(0, dy)) };
    var f = fold(S.c, S.p); if (f && (W / 2 - f.m.x) * f.n.x + (H / 2 - f.m.y) * f.n.y < 32) { flip(); return; } paint();
  }
  function up(e) {
    if (!S || !S.held || e.pointerId !== S.pid) return; S.held = false; if (!S.moved && e.type === 'pointerup') { flip(520); return; }
    var a = S.p; run(240, function (t) { S.p = lerp(a, S.c, ease(t)); }); idle();
  }
  window.ElevenPeek = { init: init, size: size, mine: mine, watch: watch, show: show, clear: clear, seat: function () { return S ? S.seat : -1; }, busy: function () { return !!S; }, opened: function () { return !!(S && S.open); },
    debug: function () { return S && { seat: S.seat, mine: !!S.mine, ready: !!S.ready, open: !!S.open, held: !!S.held, x: S.x, y: S.y, k: S.k, p: S.p, card: S.card }; } };
})();
