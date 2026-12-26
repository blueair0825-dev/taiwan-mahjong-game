/* 砰砰大作戰 bang.js — 畫面流程、操作、音效。單人跟電腦玩，或連線跟家人玩（房間在 bang-net.js），不進排行榜 */
(function () {
  'use strict';
  var B = window.BangEngine, D = window.BangDraw, M = window.BangMusic, BR = window.__bangBridge, NET = window.BangNet, N = NET.state, SND = window.MJSound, root = document.getElementById('bang');
  var $ = function (i) { return document.getElementById('bg-' + i); };
  var save = { lv: 'easy', swap: false };
  try { Object.assign(save, JSON.parse(localStorage.getItem('catmj-bang') || '{}')); } catch (e) { /* 沒有存檔空間也能玩 */ }
  /* 開語音時音樂變小，有人講話再更小 */
  function level() {
    var v = BR.state.voice; if (!v || !v.on) return 1;
    var p = v.peers || {};
    return v.speakingSelf || Object.keys(p).some(function (k) { return p[k] && (p[k].speaking || p[k].pttSpeaking); }) ? 0.25 : 0.6;
  }
  function music() {
    var a = st && !st.over && !halt && BR.state.musicOn && !(net && N.phase !== 'playing') && BR.state.screen === 'bang' && !document.hidden ? SND.output() : null;
    if (M.on && (!a || M.ctx !== a.ctx)) M.stop(st && st.over ? 0.6 : 0.15);
    if (a) { M.start(a.ctx, a.out); M.level(level()); M.mood(B.CFG.limit - st.time, st.final); }
  }
  function keep() { try { localStorage.setItem('catmj-bang', JSON.stringify(save)); } catch (e) { /* 同上 */ } }
  var halt = false, net = false, me = 0, names = [], tagged = false, page = '', st = null, fx = null, wins = [0, 0, 0, 0], ready = 0, acc = 0, last = 0, clock = 0, unit = 30, raf = 0, shown = false, watch = false, endT = 0, toastT = 0;

  /* ---------- 音效（即時合成） ---------- */
  var ac = null, dest = null;
  function audio() { SND.ensureAudio(); }
  function ready2() { var a = BR.state.sfxOn ? SND.output() : null; ac = a && a.ctx; dest = a && a.out; return !!a; }
  function tone(f, to, len, type, vol, wait) {
    if (!ready2()) return;
    var t = ac.currentTime + (wait || 0), o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol || 0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + len);
  }
  var noise = null, lastBoom = 0;
  function boom() {
    if (!ready2() || (ac.currentTime >= lastBoom && ac.currentTime - lastBoom < 0.05)) return;
    lastBoom = ac.currentTime;
    if (!noise || noise.sampleRate !== ac.sampleRate) { noise = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate); var d = noise.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2); }
    var s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise; f.type = 'lowpass'; f.frequency.value = 900; g.gain.value = 0.5;
    s.connect(f); f.connect(g); g.connect(dest); s.start();
    tone(130, 40, 0.35, 'sine', 0.35);
  }

  /* ---------- 首頁 ---------- */
  function home() {
    root.querySelectorAll('#bg-levels button').forEach(function (b) { b.classList.toggle('on', b.dataset.lv === save.lv); b.setAttribute('aria-pressed', b.dataset.lv === save.lv); });
    $('btn-swap').textContent = '方向盤：' + (save.swap ? '右手' : '左手');
    $('pad').classList.toggle('swap', save.swap);
    $('menu-swap').textContent = $('btn-swap').textContent;
    $('music').textContent = '音樂：' + (BR.state.musicOn ? '開' : '關'); $('sfx').textContent = '音效：' + (BR.state.sfxOn ? '開' : '關');
  }
  function chip(box, size, fn, text, zoom, dy) {
    var e = document.createElement(box.id === 'bg-legend' ? 'span' : 'div'), c = document.createElement('canvas'), b = document.createElement('b');
    D.icon(c, size, fn, zoom, dy); b.textContent = text; e.appendChild(c); e.appendChild(b); box.appendChild(e); return e;
  }
  Object.keys(D.ITEM).forEach(function (k) { chip($('legend'), 38, function (g) { D.item(g, k); }, D.ITEM[k][1], 1.3); });
  D.icon($('bomb-ico'), 60, function (g) { D.bomb(g, 1.05); }, 1, 0.05);
  var faces = D.WHO.map(function (w, i) { return chip($('faces'), 28, function (g) { D.animal(g, i, 'down', 0); }, w.n, 0.72, 0.13); });
  var stat = {}; Object.keys(D.ITEM).forEach(function (k) { stat[k] = chip($('stats'), 23, function (g) { D.item(g, k); }, '', 1.3); });

  var TIP = { remote: '遙控彈！再按一次引爆', throw: '站在炸彈上再按，丟出去！', pierce: '火焰穿透箱子！', ghost: '可以走過箱子！', ice: '下一顆是冰凍彈！' };
  var CURSE = { flip: '中招！左右相反', slow: '中招！走超慢', spew: '中招！一直亂放炸彈' }, MODE = { drop: '放炸彈', fire: '引爆！', throw: '丟出去' };
  var statIn = document.createElement('div'); statIn.id = 'bg-powers'; $('stats').appendChild(statIn);
  Object.keys(D.ITEM).slice(3).forEach(function (k) { stat[k].lastChild.remove(); if (k === 'skull') stat[k].remove(); else statIn.appendChild(stat[k]); });

  /* 大家的樣子：頭像 id → 畫好的頭，做一次就記住 */
  var looks = {};
  function lookOf(id, done) {
    id = BR.normalizeAvatarId(id, 'handsome');
    var photo = window.MJPhotos && MJPhotos.valid(id) ? MJPhotos.get(id) : '', key = id + (photo ? '+' : ''), k = looks[key];
    if (k) { if (k.m) done(k.m); else k.wait.push(done); return key; }
    k = looks[key] = { m: null, wait: [done] };
    D.make(id, BR.avatarSVG(id, 100), window.MJBirds && window.MJBirds[id], photo || null, function (m) { k.m = m; k.wait.splice(0).forEach(function (f) { f(m); }); });
    return key;
  }
  function chipFace(i) { D.icon(faces[i].firstChild, 28, function (g) { D.animal(g, i, 'down', 0); }, 0.72, 0.13); }
  /* 連線：每個位子換成各人的頭像，電腦是動物；照片晚到會自己換上 */
  var seatSig = '';
  function dress() {
    var sig = N.round + '|' + N.who.map(function (w) { var id = BR.normalizeAvatarId(w.avatar, 'handsome'); return w.ai ? 'ai' + w.ai : id + (window.MJPhotos && MJPhotos.valid(id) && MJPhotos.get(id) ? '+' : ''); }).join();
    if (sig === seatSig) return; seatSig = sig; look = '';
    names = N.who.map(function (w) { return w.name; });
    var ids = N.who.map(function (w) { return w.ai ? 'ai' + w.ai : w.avatar; }); tagged = ids.some(function (x, i) { return ids.indexOf(x) !== i; }); // 有人頭像一樣：名字一直寫在頭上
    faces.forEach(function (f, i) { f.classList.toggle('hidden', i >= N.who.length); f.classList.toggle('me', i === N.me); });
    N.who.forEach(function (w, i) { D.seat(i, w.ai || 0); chipFace(i); if (!w.ai) lookOf(w.avatar, function (m) { if (net && seatSig === sig) { D.seat(i, m); chipFace(i); } }); });
  }
  /* 單人：自己的樣子。進遊戲時照大廳目前的頭像；照片晚一點到會自己換上 */
  var look = '';
  function face() {
    var id = BR.normalizeAvatarId(BR.state.avatarId, 'handsome'), photo = window.MJPhotos && MJPhotos.valid(id) && MJPhotos.get(id), key = id + (photo ? '+' : '');
    if (net || key === look) return; look = key; seatSig = ''; me = 0; names = D.WHO.map(function (w) { return w.n; }); tagged = false;
    faces.forEach(function (f, i) { f.classList.remove('hidden', 'me'); if (i) { D.seat(i, i); chipFace(i); } });
    lookOf(id, function (m) { if (net || look !== key) return; D.seat(0, m); chipFace(0); if (!st) D.poster($('poster')); });
  }

  /* ---------- 一局 ---------- */
  function start() {
    audio(); net = false; face(); halt = false;
    st = B.create(save.lv); fx = { bits: [], shake: 0, after: 0 };
    ready = 1.6; acc = 0; last = 0; shown = false; watch = false; endT = 0; inp.bomb = false;
    $('home').classList.add('hidden'); $('overlay').classList.add('hidden'); $('play').classList.remove('hidden');
    release(); size(); toast('預備', 1.1); hud();
    M.stop(); music(); /* 每局從頭播 */
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function quit() {
    cancelAnimationFrame(raf); net = false; inp.bomb = false; hidePanel(); st = null; music(); wins = [0, 0, 0, 0];
    halt = false; $('menu').classList.add('hidden'); $('play').classList.add('hidden'); $('overlay').classList.add('hidden'); $('home').classList.remove('hidden'); face(); D.poster($('poster'));
  }
  function size() {
    if (!st) return;
    var s = $('stage'), w = B.W - 2 + D.PAD * 2, h = B.H - 2 + D.PAD * 2, r = Math.min(2, window.devicePixelRatio || 1);
    unit = Math.max(8, Math.floor(Math.min((s.clientWidth - 4) / w, (s.clientHeight - 4) / h) * r));
    var c = $('cv'); c.width = Math.round(w * unit); c.height = Math.round(h * unit);
    c.style.width = c.width / r + 'px'; c.style.height = c.height / r + 'px';
  }
  function toast(t, sec) { $('toast').textContent = t; $('toast').classList.toggle('long', t.length > 6); $('toast').classList.add('show'); toastT = sec; }
  function txt(e, t) { if (e.textContent !== t) e.textContent = t; }
  function hud() {
    var p = st.players[me] || st.players[0], left = Math.ceil(B.CFG.limit - st.time);
    txt($('clock'), left > 0 ? Math.floor(left / 60) + ':' + ('0' + left % 60).slice(-2) : st.final ? '決戰！' : '石頭來了！');
    $('clock').classList.toggle('hot', left <= 30);
    $('stats').classList.toggle('watch', me < 0); $('btn-bomb').classList.toggle('watch', me < 0); $('stick').classList.toggle('watch', me < 0);
    st.players.forEach(function (q, i) { txt(faces[i].lastChild, names[i] + (wins[i] ? ' ' + wins[i] + '勝' : '')); faces[i].classList.toggle('out', !q.alive); });
    txt(stat.bomb.lastChild, B.left(st, p) + '/' + p.bombs); txt(stat.fire.lastChild, '' + p.fire);
    txt(stat.shoe.lastChild, '' + Math.round((p.speed - B.CFG.speed) / B.CFG.speedUp + 1));
    var has = { kick: p.kick, shield: p.shield, remote: p.power === 'remote', throw: p.power === 'throw', pierce: p.pierce > 0, ghost: p.ghost > 0, ice: p.ice > 0 };
    Object.keys(has).forEach(function (k) {
      var soon = (k === 'pierce' || k === 'ghost') && p[k] < 3 && Math.floor(clock * 6) % 2;
      stat[k].classList.toggle('no', !has[k] || !!soon);
    });
    stat.remote.classList.toggle('hidden', has.throw); stat.throw.classList.toggle('hidden', !has.throw); /* 兩種只能帶一種，共用一格 */
    var m = B.mode(st, p); txt($('btn-bomb').lastChild, MODE[m]); $('btn-bomb').setAttribute('aria-label', MODE[m]);
    $('btn-bomb').classList.toggle('none', !p.alive || p.frozen > 0 || (m === 'drop' && B.left(st, p) <= 0));
    $('btn-bomb').classList.toggle('go', p.alive && m !== 'drop');
  }
  function events(list) {
    list.forEach(function (e) {
      if (e.t === 'boom') { if (e.ice) { tone(1500, 500, 0.35, 'triangle', 0.14); tone(2100, 900, 0.3, 'sine', 0.1, 0.05); } else { boom(); fx.shake = 0.5; } }
      if (e.t === 'break') for (var i = 0; i < 6; i++) fx.bits.push({ x: e.x, y: e.y, vx: (Math.random() - 0.5) * 5, vy: -Math.random() * 4, r: Math.random() * 6, t: 0.5 });
      if (e.t === 'drop') tone(320, 180, 0.09, 'triangle', e.p !== me ? 0.06 : 0.2);
      if (e.t === 'kick') tone(200, 500, 0.1, 'square', 0.06);
      if (e.t === 'item' && e.p === me && D.ITEM[e.k] && e.k !== 'skull') { tone(660, 670, 0.08, 'triangle', 0.18); tone(990, 1000, 0.14, 'triangle', 0.18, 0.08); toast(TIP[e.k] || D.ITEM[e.k][1] + '！', TIP[e.k] ? 1.5 : 0.6); }
      if (e.t === 'curse') { tone(300, 90, 0.4, 'sawtooth', e.p !== me ? 0.04 : 0.1); if (e.p === me && CURSE[e.k]) toast(CURSE[e.k], 1.5); else if (me >= 0 && e.from === me) toast('傳給' + names[e.p] + '了！', 1); }
      if (e.t === 'freeze') { tone(1200, 1900, 0.2, 'sine', 0.1); if (e.p === me) toast('結冰了！', 1); }
      if (e.t === 'throw') tone(260, 700, 0.18, 'triangle', e.p !== me ? 0.06 : 0.15);
      if (e.t === 'fire' && e.p === me) tone(1000, 1010, 0.06, 'square', 0.08);
      if (e.t === 'shield') tone(900, 300, 0.25, 'triangle', 0.15);
      if (e.t === 'fall') tone(110, 60, 0.12, 'square', 0.06);
      if (e.t === 'final') { toast('最後決戰！火力全開', 1.6); music(); }
      if (e.t === 'over') music();
      if (e.t === 'die') { tone(e.p !== me ? 600 : 500, 120, e.p !== me ? 0.25 : 0.6, 'sawtooth', e.p !== me ? 0.06 : 0.12); if (net && e.p === me) toast('你被' + (e.why === 'wall' ? '石頭壓扁' : '炸飛') + '了，看大家玩', 2); }
    });
  }
  function paint(dt) {
    if (st.over) fx.after += dt;
    fx.shake = Math.max(0, fx.shake - dt * 2.5);
    fx.bits = fx.bits.filter(function (b) { b.vy += 14 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += 8 * dt; return (b.t -= dt) > 0; });
    hud(); D.scene($('cv'), unit, st, fx, clock);
  }
  /* 倒數、30 秒、石頭提醒：連線時照房主的時間 */
  function netFrame(dt) {
    if (N.phase !== 'playing') return;
    var evs = NET.frame(dt, input()); if (N.took) inp.bomb = false;
    if (N.phase !== 'playing') return; // 剛好這一刻結束，結果畫面由 onNet 開
    var g = NET.game(), k = NET.tick(); if (!g) return;
    st = g; st.me = me; dress();
    if (k > -900 && ready > 0 && k > 0) { ready = 0; toast('開始！', 0.6); tone(520, 780, 0.2, 'triangle', 0.18); }
    events(evs);
    var rest = B.CFG.limit - st.time; M.mood(rest, st.final);
    if (rest <= 30 && rest > 25 && !fx.rush) toast('剩 30 秒！', 1.2); if (rest <= 30) fx.rush = true;
    if (rest < 4 && rest > 1 && !fx.stone) { fx.stone = true; toast('石頭要掉下來了！', 1.4); }
    fx.names = tagged || st.time < 4 ? names.map(function (n) { return n.length > 5 ? n.slice(0, 4) + '…' : n; }) : null; wins = N.who.map(function (w) { return Math.floor(N.wins[w.id]) || 0; });
    paint(dt);
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min(0.1, last ? (t - last) / 1000 : 0); last = t; clock += dt;
    if (halt || BR.state.screen !== 'bang') return;
    if (toastT > 0 && (toastT -= dt) <= 0) $('toast').classList.remove('show');
    if (net) { netFrame(dt); return; }
    if (ready > 0) { if ((ready -= dt) <= 0) { toast('開始！', 0.6); tone(520, 780, 0.2, 'triangle', 0.18); } }
    else if (!st.over) {
      acc += dt * (watch ? 3 : 1);
      while (acc >= 1 / 60 && !st.over) { acc -= 1 / 60; B.step(st, input(), 1 / 60); inp.bomb = false; }
      var evs = st.events; st.events = []; events(evs);
      var rest = B.CFG.limit - st.time;
      M.mood(rest, st.final);
      if (rest <= 30 && !fx.rush) { fx.rush = true; toast('剩 30 秒！', 1.2); }
      if (st.time > B.CFG.limit - 4 && st.time < B.CFG.limit - 3.9) toast('石頭要掉下來了！', 1.4);
    }
    paint(dt);
    if (st.over) { if ((endT += dt) > 1.3 && shown !== 'end') { shown = 'end'; finish(); } }
    else if (!st.players[0].alive && !shown && (endT += dt) > 1.3) { shown = 'out'; endT = 0; result(false); }
  }
  function finish() { if (st.winner >= 0) wins[st.winner]++; hud(); result(true); }
  function btn(text, cls, fn) { var b = document.createElement('button'); b.className = cls; b.textContent = text; b.onclick = fn; $('dialog').appendChild(b); return b; }
  function result(done) {
    var d = $('dialog'), me = st.players[0], won = done && st.winner === 0; d.textContent = '';
    var c = document.createElement('canvas'), h = document.createElement('h2'), p = document.createElement('p');
    c.style.cssText = 'width:110px;height:110px'; D.icon(c, 110, function (g) { D.animal(g, done && st.winner > 0 ? st.winner : 0, 'down', 0, false, won || (done && st.winner > 0) ? '' : 'x'); }, 0.72, 0.13);
    h.textContent = won ? '你贏了！' : done ? (st.winner > 0 ? D.WHO[st.winner].n + '贏了' : '平手，一起被炸飛') : '你被' + (st.players[0].diedBy === 'wall' ? '石頭壓扁' : '炸飛') + '了！';
    p.textContent = won ? '活了 ' + Math.floor(st.time) + ' 秒，撐到最後！' : '你是第 ' + me.rank + ' 名，活了 ' + Math.floor(me.diedAt) + ' 秒';
    d.appendChild(c); d.appendChild(h); d.appendChild(p);
    btn('再來一局', 'big', start);
    if (!done) btn('快轉看完這局', 'plain', function () { watch = true; $('overlay').classList.add('hidden'); });
    btn('回首頁', 'plain', quit);
    $('overlay').classList.remove('hidden');
    if (won) [523, 659, 784, 1047].forEach(function (f, i) { tone(f, f * 1.01, 0.22, 'triangle', 0.2, i * 0.13); });
  }

  /* ---------- 操作 ---------- */
  var inp = { bomb: false }, keys = [], stick = { id: null, d: null, d2: null };
  var KEY = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right' };
  function input() {
    var n = keys.length;
    return n ? { d: KEY[keys[n - 1]], d2: n > 1 ? KEY[keys[n - 2]] : null, bomb: inp.bomb } : { d: stick.d, d2: stick.d2, bomb: inp.bomb };
  }
  function release() { keys = []; stick.id = stick.d = stick.d2 = null; knob(0, 0); $('btn-bomb').classList.remove('on'); }
  function knob(x, y) {
    $('knob').style.transform = 'translate(' + x + 'px,' + y + 'px)';
    root.querySelectorAll('#bg-stick path').forEach(function (p) { p.classList.toggle('on', p.dataset.d === stick.d); });
  }
  function aim(e) {
    var r = $('stick').getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2, ax = Math.abs(x), ay = Math.abs(y), len = Math.sqrt(x * x + y * y);
    if (len < 12) stick.d = stick.d2 = null;
    else {
      /* 接近斜角時維持原方向，不會左右亂跳；另一個方向當備用，遇到路口自動轉 */
      var was = stick.d === 'left' || stick.d === 'right' ? 1.25 : stick.d ? 0.8 : 1, hor = ax * was > ay;
      var h = x > 0 ? 'right' : 'left', v = y > 0 ? 'down' : 'up';
      stick.d = hor ? h : v; stick.d2 = Math.min(ax, ay) > len * 0.38 ? (hor ? v : h) : null;
    }
    var k = Math.min(1, r.width * 0.3 / (len || 1)); knob(x * k, y * k);
  }
  $('play').addEventListener('pointerdown', function (e) {
    if (!st || halt || e.target.closest('#bg-hud')) return;
    e.preventDefault(); audio();
    if (e.target.closest('#bg-btn-bomb')) { inp.bomb = true; $('btn-bomb').classList.add('on'); return; }
    /* 按到方向盤旁邊也算，不用低頭找 */
    var r = $('stick').getBoundingClientRect();
    if (stick.id === null && r.width && e.clientX > r.left - 30 && e.clientX < r.right + 30 && e.clientY > r.top - 40) { stick.id = e.pointerId; aim(e); }
  });
  window.addEventListener('pointermove', function (e) { if (e.pointerId === stick.id) aim(e); });
  ['pointerup', 'pointercancel'].forEach(function (n) {
    window.addEventListener(n, function (e) {
      if (e.pointerId === stick.id) { stick.id = stick.d = stick.d2 = null; knob(0, 0); } else $('btn-bomb').classList.remove('on');
    });
  });
  $('play').addEventListener('touchstart', function (e) { if (!e.target.closest('#bg-hud')) e.preventDefault(); }, { passive: false });
  $('play').addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (!st || halt || BR.state.screen !== 'bang' || !$('overlay').classList.contains('hidden') || (net && page)) return;
    if (KEY[e.code]) { e.preventDefault(); if (keys.indexOf(e.code) < 0) keys.push(e.code); }
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { audio(); inp.bomb = true; } }
  });
  window.addEventListener('keyup', function (e) { keys = keys.filter(function (k) { return k !== e.code; }); });
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', function () { last = 0; release(); music(); });
  window.addEventListener('resize', function () { if (BR.state.screen !== 'bang') return; size(); if (!st) D.poster($('poster')); });
  if (window.ResizeObserver) new ResizeObserver(function () { size(); }).observe($('stage')); // 玩到一半轉手機：等版面換好再重算地圖大小
  $('btn-start').onclick = start; $('btn-back').onclick = function () { if (net) { release(); showMenu(); } else quit(); };
  $('btn-swap').onclick = $('menu-swap').onclick = function () { save.swap = !save.swap; keep(); home(); };
  $('levels').onclick = function (e) { var b = e.target.closest('button'); if (b) { save.lv = b.dataset.lv; keep(); home(); } };

  /* ---------- 連線：房間、選單、結果 ---------- */
  var LV = { easy: '輕鬆', normal: '普通', hard: '厲害' }, roomSig = '', shownRound = 0;
  function showPanel(html) {
    var bar = document.getElementById('voice-bar-bang'), panel = $('panel'); $('voice-home').appendChild(bar);
    panel.innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = panel.querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    panel.classList.remove('hidden'); if (slot) BR.updateVoiceUI();
  }
  function hidePanel() { $('voice-home').appendChild(document.getElementById('voice-bar-bang')); $('panel').classList.add('hidden'); page = ''; }
  function sub(list) { return '<div class="st-sub">' + list.map(function (b) { return '<button type="button" data-bg="' + b[0] + '">' + b[1] + '</button>'; }).join('') + '</div>'; }
  function showRooms() {
    page = 'rooms'; var list = NET.rooms();
    showPanel('<h2>連線跟家人玩</h2><p>最多 4 個人，人不夠電腦會補。</p><div class="st-rooms">' + (list.length ? list.map(function (r) {
      var full = r.humans >= NET.MAX;
      return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '正在玩' : '等人加入') + '</span><button type="button" data-bg="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
    }).join('') : BR.linked() ? '<p>現在沒有房間，開一間等家人進來吧。<br>房主的手機要停在房間畫面、不要關螢幕，這裡才看得到。</p>' : '<p><b>連線中，等一下…</b><br>連上後房間會自己出現；等很久都沒有，請把遊戲關掉重開。</p>') +
      '</div><button type="button" class="btn btn-pink" data-bg="create">開新房間</button>' + sub([['home', '返回']]));
  }
  function onRooms() {
    var list = NET.rooms(), el = document.getElementById('hall-bang-meta'); if (el) el.textContent = list.length ? list.length + ' 間房間・可以加入' : '';
    if (BR.state.screen !== 'bang' || page !== 'rooms' || N.mode) return;
    var sig = JSON.stringify(list.map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }).concat(BR.linked())); if (sig !== roomSig) { roomSig = sig; showRooms(); }
  }
  function seatsHTML() {
    var ai = NET.isHost() ? NET.aiNow() : N.ai;
    return '<div class="st-seats">' + N.seats.map(function (s) {
      var n = Math.floor(N.wins[s.id]) || 0;
      return '<div class="' + (s.on ? '' : 'off') + '">' + BR.avatarSVG(s.avatar, 38, s.name) + '<span>' + BR.esc(s.name) + '</span><small>' + (!s.on ? '斷線' : s.id === N.hostId ? '房主' : '準備好了') + (n ? '・贏 ' + n + ' 局' : '') + '</small></div>';
    }).join('') + (ai ? '<div><i>🤖</i><span>電腦</span><small>' + ai + ' 個・' + LV[N.level] + '</small></div>' : '') + (N.seats.length + ai < 2 ? '<div class="empty"><span>空位</span></div>' : '') + '</div>';
  }
  function startHTML(text) {
    if (!NET.isHost()) return '<p class="st-wait">' + (N.gone ? '房主離開了，這間房間不能再玩' : !N.joined ? '正在進房間…' : N.lost ? BR.lostText(N.lost) : N.result && N.result.local ? '等房主回來…' : '等房主按開始') + '</p>';
    var ai = NET.aiNow(), max = NET.MAX - N.seats.length, n = N.seats.length + ai;
    return (max ? '<div class="bg-ai"><b>電腦</b><button type="button" data-bg="ai" data-v="' + (ai - 1) + '" aria-label="少一個電腦"' + (ai <= 0 ? ' disabled' : '') + '>−</button><span>' + ai + ' 個</span><button type="button" data-bg="ai" data-v="' + (ai + 1) + '" aria-label="多一個電腦"' + (ai >= max ? ' disabled' : '') + '>+</button></div>' : '') +
      (ai ? '<div class="st-choices">' + Object.keys(LV).map(function (k) { return '<button type="button" data-bg="level" data-v="' + k + '" aria-pressed="' + (N.level === k) + '">' + LV[k] + '</button>'; }).join('') + '</div>' : '') +
      '<button type="button" class="btn btn-pink" data-bg="start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : text) + '</button>';
  }
  function showRoom() { page = 'room'; showPanel('<h2>' + BR.esc(N.roomName) + '</h2>' + seatsHTML() + startHTML('開始玩') + '<div class="st-voice"></div>' + sub([['avatar', '換人物'], ['leave', '離開房間']])); }
  function showOver() {
    var v = N.result, w = N.who[v.winner]; page = 'over';
    showPanel('<h2>' + (v.aborted ? (N.gone ? '房主離開了' : '這局不算') : v.winner === N.me && w ? '🎉 你贏了！' : w ? '🏆 ' + BR.esc(w.name) + ' 贏了' : '平手，一起被炸飛') + '</h2><div class="st-rank">' + v.rank.map(function (i, k) {
      var p = N.who[i], n = Math.floor(N.wins[p.id]) || 0;
      return '<div><i>' + (v.aborted ? '・' : !w && k < 2 ? '平' : k + 1) + '</i>' + (p.ai ? '<i>🤖</i>' : BR.avatarSVG(p.avatar, 32, p.name)) + '<span>' + BR.esc(p.name) + (i === N.me ? '（我）' : '') + '</span><small>' + (n ? '贏 ' + n + ' 局' : '') + '</small></div>';
    }).join('') + '</div>' + startHTML('再玩一局') + '<div class="st-voice"></div>' + sub([['leave', '離開房間']]));
  }
  function showMenu() {
    page = 'menu';
    showPanel('<h2>選單</h2><p>連線時遊戲不會停下來。</p><button type="button" class="btn btn-pink" data-bg="close">繼續玩</button><div class="st-voice"></div>' + sub([['music', '音樂：' + (BR.state.musicOn ? '開' : '關')], ['sfx', '音效：' + (BR.state.sfxOn ? '開' : '關')]]) +
      sub([['swap', '方向盤：' + (save.swap ? '右手' : '左手')]].concat(NET.isHost() ? [['stop', '結束這一局']] : [])) + sub([['leave', NET.isHost() ? '關閉房間' : me >= 0 ? '離開（電腦幫你玩）' : '離開房間']]));
  }
  /* 房間有變動：換到該看的畫面 */
  function onNet(why) {
    if (BR.state.screen !== 'bang' || !N.mode) return;
    if (why === 'closed') { NET.leave(); quit(); showRooms(); return; }
    if (N.phase === 'playing') {
      if (!net || shownRound !== N.round) netStart(); else if (page === 'over') { hidePanel(); music(); }
      me = N.me; return;
    }
    if (N.phase === 'over' && N.result) { release(); if (page !== 'over' && !N.result.aborted) { if (N.result.winner === N.me && N.me >= 0) [523, 659, 784, 1047].forEach(function (f, i) { tone(f, f * 1.01, 0.22, 'triangle', 0.2, i * 0.13); }); } M.stop(0.6); showOver(); return; }
    if (N.phase === 'room') { if (net) quit(); showRoom(); }
  }
  function netStart() {
    net = true; shownRound = N.round; me = N.me; halt = false; hidePanel(); release(); inp.bomb = false;
    st = B.create('easy', null, false, { n: N.who.length, humans: N.who.length }); st.me = me; st.g = st.g.map(function (c) { return c === B.SOFT ? B.EMPTY : c; }); // 房主的地圖馬上就到
    fx = { bits: [], shake: 0, after: 0 }; ready = 1; acc = 0; last = 0; shown = false; watch = false; endT = 0; wins = [0, 0, 0, 0];
    $('home').classList.add('hidden'); $('overlay').classList.add('hidden'); $('menu').classList.add('hidden'); $('play').classList.remove('hidden');
    dress(); size(); hud(); toast(me < 0 ? '先看這局，下一局一起玩' : '預備', me < 0 ? 2.5 : 1.5); M.stop(); music();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
  }
  function onPanel(b) {
    var a = b.dataset.bg;
    if (a === 'avatar') { BR.openAvatarPicker(); return; }
    if (a === 'music') { BR.toggleMusic(); showMenu(); return; } if (a === 'sfx') { BR.toggleSfx(); showMenu(); return; }
    BR.ensureAudio(); BR.sfx('click');
    if (a === 'rooms') { roomSig = ''; showRooms(); }
    else if (a === 'home') hidePanel();
    else if (a === 'create') NET.create(save.lv);
    else if (a === 'join') { var r = NET.rooms().filter(function (x) { return x.roomId === b.dataset.room; })[0]; if (r) NET.join(r); else { BR.toast('這個房間剛剛關掉了'); showRooms(); } }
    else if (a === 'ai') NET.setRoom({ ai: +b.dataset.v }); else if (a === 'level') NET.setRoom({ level: b.dataset.v });
    else if (a === 'start') NET.start(); else if (a === 'close') hidePanel();
    else if (a === 'swap') { save.swap = !save.swap; keep(); home(); showMenu(); }
    else if (a === 'stop' || a === 'leave') {
      if (N.phase === 'playing' && !b.dataset.sure) { b.dataset.sure = '1'; b.textContent = a === 'stop' ? '不算輸贏，再按一次' : NET.isHost() ? '大家都會離開，再按一次' : '確定離開？再按一次'; return; }
      if (a === 'stop') NET.stop(); else leave();
    }
  }
  $('panel').addEventListener('click', function (e) { var b = e.target.closest('[data-bg]'); if (b && !b.disabled) onPanel(b); });
  $('rooms').onclick = function () { onPanel($('rooms')); };
  N.onChange = onNet; N.onRooms = onRooms;
  setInterval(function () { if (!N.mode) onRooms(); }, 2000);

  /* ---------- 選單、進出 ---------- */
  function menu(on) {
    halt = on; last = 0; release(); home(); $('menu').classList.toggle('hidden', !on); music();
  }
  function enter() { NET.leave(); BR.showScreen('bang'); menu(false); quit(); home(); face(); }
  function leave() { NET.leave(); quit(); BR.backToHall(); }
  document.getElementById('btn-enter-bang').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); enter(); });
  $('btn-menu').onclick = function () { BR.sfx('click'); if (net) { release(); showMenu(); } else menu(true); };
  $('close').onclick = function () { BR.sfx('click'); menu(false); };
  $('music').onclick = function () { BR.toggleMusic(); home(); };
  $('sfx').onclick = function () { BR.toggleSfx(); home(); };
  $('hall').onclick = $('menu-hall').onclick = function () { BR.sfx('click'); leave(); };
  setInterval(function () { if (BR.state.screen === 'bang') { music(); if (net) dress(); else if (!st) face(); } }, 300);
  home();
  window.Bang = { open: enter, leave: leave, joinRoom: function (id) { enter(); onPanel({ dataset: { bg: 'join', room: id } }); }, back: function () { enter(); onPanel({ dataset: { bg: 'create' } }); }, onAvatarChange: function () { if (BR.state.screen === 'bang' && N.mode) NET.updateMe(); }, debug: function () { return st; } };
})();
