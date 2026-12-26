/* 砰砰大作戰 bang-draw.js — 全部用畫布畫：地圖、人物、炸彈、火焰、道具。自己的頭用大廳頭像，電腦是動物 */
(function () {
  'use strict';
  var B = window.BangEngine, PAD = 0.55; /* 外圍牆只露出半格，手機上格子才夠大 */
  var WHO = [
    { n: '你', c: '#ffb35c', e: 'cat', s: '#e0527f' }, { n: '阿汪', c: '#b98560', e: 'dog', s: '#3f8fd2' },
    { n: '小兔', c: '#fff4f6', e: 'rabbit', s: '#3d9b7f' }, { n: '大熊', c: '#8d6e97', e: 'bear', s: '#d99a1c' }
  ];
  var LINE = '#5a4038';
  function rr(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function oval(g, x, y, a, b, f, line, rot) {
    g.beginPath(); g.ellipse(x, y, a, b, rot || 0, 0, 7); if (f) { g.fillStyle = f; g.fill(); } if (line) g.stroke();
  }
  /* ---------- 真人：頭像當頭（往上走也看得到臉），身體另外畫 ---------- */
  var ANIMAL = { cat: ['#00897b', '#ffa726'], dog: ['#c62828', '#d7a86e'], panda: ['#43a047', '#ffffff'], rabbit: ['#ec407a', '#fafafa'] };
  var SHIRT = ['#e05545', '#1565c0', '#2e7d32', '#ef8a17', '#7b4bb3', '#00897b'];
  /* 每個位子的樣子：真人是 make 做好的那份，電腦是 WHO 的第幾隻 */
  var seats = [0, 1, 2, 3];
  function seat(i, who) { seats[i] = who; }
  function sheet(fn) { var c = document.createElement('canvas'); c.width = c.height = 220; fn(c.getContext('2d')); return c; }
  /* svg：大廳的頭像；bird：小鳥狗狗的資料；photo：自己的照片（沒有就 null） */
  function make(id, svg, bird, photo, done) {
    var round = !!photo || /^dog[a-o]$/.test(id), shirt = /<path d="M13 100[^>]*fill="(#[0-9a-fA-F]+)"/.exec(svg), skin = /rx="25" ry="27" fill="(#[0-9a-fA-F]+)"/.exec(svg);
    var m = { shirt: bird ? bird.shirt : ANIMAL[id] ? ANIMAL[id][0] : shirt ? shirt[1] : SHIRT[id.charCodeAt(id.length - 1) % SHIRT.length],
      skin: ANIMAL[id] ? ANIMAL[id][1] : skin ? skin[1] : '#ffd9a8', size: round || bird ? 0.98 : 1.16, flip: !!bird && !round };
    /* 拿掉圓底、反光、衣服、脖子，只留頭 */
    [/<circle cx="50" cy="50" r="48"[^>]*\/>/, /<ellipse cx="38" cy="28" rx="25" ry="16"[^>]*\/>/, /<path d="M13 100[^>]*\/>/, /<path d="M42 76[^>]*\/>/, /<rect x="43" y="64"[^>]*\/>/,
      /<path d="M3[46] (92|88) L[^>]*\/>/, /<path d="M28 88 Q50 98[^>]*\/><circle cx="50" cy="93"[^>]*\/>/, /<path d="M27 90 Q50 100[^>]*\/><circle cx="50" cy="95"[^>]*\/>/, /<path d="M24 100 Q30 84[^>]*\/>/]
      .forEach(function (x) { svg = svg.replace(x, ''); });
    svg = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/width="\d+" height="\d+"/, 'width="200" height="200"');
    var im = new Image();
    im.onload = function () {
      var pure = sheet(function (g) {
        if (round) { g.fillStyle = '#fff'; g.beginPath(); g.arc(110, 110, 98, 0, 7); g.fill(); g.beginPath(); g.arc(110, 110, 91, 0, 7); g.clip(); }
        g.drawImage(im, 10, 10, 200, 200);
      });
      var dark = sheet(function (g) { g.drawImage(pure, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = LINE; g.fillRect(0, 0, 220, 220); });
      m.head = sheet(function (g) { for (var i = 0; i < 24; i++) g.drawImage(dark, Math.cos(i * Math.PI / 12) * 5, Math.sin(i * Math.PI / 12) * 5); g.drawImage(pure, 0, 0); });
      done(m);
    };
    im.src = photo || (bird ? bird.img : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
  }
  function person(g, m, dir, step, moving, mood) {
    var sx = dir === 'left' ? -1 : dir === 'right' ? 1 : 0, k = moving ? Math.sin(step * 9) : 0;
    g.lineWidth = 0.045; g.strokeStyle = LINE;
    oval(g, 0, 0.4, 0.3, 0.09, 'rgba(70,60,50,.22)');
    oval(g, -0.13 + sx * 0.04, 0.36 - Math.max(0, k) * 0.1, 0.1, 0.075, m.skin, 1); oval(g, 0.13 + sx * 0.04, 0.36 - Math.max(0, -k) * 0.1, 0.1, 0.075, m.skin, 1);
    g.save(); g.translate(0, -Math.abs(k) * 0.05);
    g.fillStyle = m.shirt; rr(g, -0.23, 0.02, 0.46, 0.32, 0.13); g.fill(); g.stroke();
    if (sx <= 0) oval(g, -0.27, 0.16 + k * 0.05, 0.075, 0.075, m.skin, 1);
    if (sx >= 0) oval(g, 0.27, 0.16 - k * 0.05, 0.075, 0.075, m.skin, 1);
    if (sx) oval(g, -sx * 0.02, 0.18 + k * 0.05, 0.075, 0.075, m.skin, 1);
    g.translate(sx * 0.05, -0.25); g.rotate(sx * 0.08 + (mood === 'x' ? 0.3 : 0)); if (m.flip && sx > 0) g.scale(-1, 1);
    g.drawImage(m.head, -m.size / 2, -m.size / 2, m.size, m.size); g.restore();
  }
  /* 角色：原點在腳下那格的中心，單位是一格 */
  function animal(g, i, dir, step, moving, mood) {
    var q = seats[i]; if (typeof q !== 'number') { person(g, q, dir, step, moving, mood); return; }
    var w = WHO[q], sx = dir === 'left' ? -1 : dir === 'right' ? 1 : 0, back = dir === 'up', k = moving ? Math.sin(step * 9) : 0;
    g.lineWidth = 0.045; g.strokeStyle = LINE; g.lineJoin = 'round';
    oval(g, 0, 0.4, 0.3, 0.09, 'rgba(70,60,50,.22)');
    oval(g, -0.13, 0.36 - Math.max(0, k) * 0.1, 0.1, 0.075, w.c, 1);
    oval(g, 0.13, 0.36 - Math.max(0, -k) * 0.1, 0.1, 0.075, w.c, 1);
    g.save(); g.translate(0, -Math.abs(k) * 0.05);
    g.fillStyle = w.s; rr(g, -0.23, 0.02, 0.46, 0.32, 0.13); g.fill(); g.stroke();
    oval(g, -0.27, 0.16 + k * 0.05, 0.075, 0.075, w.c, 1); oval(g, 0.27, 0.16 - k * 0.05, 0.075, 0.075, w.c, 1);
    g.translate(0, -0.2);
    [-1, 1].forEach(function (s) {
      g.fillStyle = w.c;
      if (w.e === 'cat') {
        g.beginPath(); g.moveTo(s * 0.36, -0.08); g.lineTo(s * 0.33, -0.46); g.lineTo(s * 0.06, -0.27); g.closePath(); g.fill(); g.stroke();
        if (!back) { g.fillStyle = '#ff9fb4'; g.beginPath(); g.moveTo(s * 0.3, -0.2); g.lineTo(s * 0.29, -0.36); g.lineTo(s * 0.17, -0.27); g.fill(); }
      } else if (w.e === 'rabbit') { oval(g, s * 0.16, -0.42, 0.085, 0.24, w.c, 1, s * 0.15); if (!back) oval(g, s * 0.16, -0.4, 0.035, 0.15, '#ff9fb4', 0, s * 0.15); }
      else if (w.e === 'bear') { oval(g, s * 0.27, -0.25, 0.12, 0.12, w.c, 1); if (!back) oval(g, s * 0.27, -0.24, 0.06, 0.06, '#e8c9ee'); }
    });
    oval(g, 0, 0, 0.38, 0.31, w.c, 1);
    if (w.e === 'dog') [-1, 1].forEach(function (s) { oval(g, s * 0.35, 0, 0.1, 0.22, '#7d5237', 1, -s * 0.2); });
    if (!back) {
      var o = sx * 0.1;
      [-1, 1].forEach(function (s) {
        var ex = o + s * 0.13;
        if (mood === 'x') {
          g.beginPath(); g.moveTo(ex - 0.05, -0.05); g.lineTo(ex + 0.05, 0.05); g.moveTo(ex + 0.05, -0.05); g.lineTo(ex - 0.05, 0.05); g.stroke();
        } else { oval(g, ex, 0, 0.042, 0.06, '#3b2a26'); oval(g, ex + 0.012, -0.022, 0.016, 0.02, '#fff'); }
        oval(g, o + s * 0.23, 0.1, 0.055, 0.035, 'rgba(255,120,140,.55)');
      });
      oval(g, o, 0.12, 0.1, 0.065, 'rgba(255,255,255,.75)'); oval(g, o, 0.085, 0.032, 0.024, '#3b2a26');
      g.lineWidth = 0.025; g.beginPath(); g.arc(o, 0.115, 0.035, 0.2, 2.9); g.stroke();
    }
    g.restore();
  }
  function bomb(g, t, pulse, o) {
    o = o || {};
    var s = 1 + (pulse || 0);
    g.save(); g.scale(s, 2 - s);
    oval(g, 0, 0.36, 0.3, 0.08, 'rgba(70,60,50,.22)');
    oval(g, 0, 0.06, 0.34, 0.33, t < 0.6 && Math.floor(t * 12) % 2 ? '#d8433f' : o.ice ? '#58b4e6' : o.pierce ? '#8a4fb5' : '#4a4458');
    oval(g, -0.12, -0.07, 0.09, 0.06, 'rgba(255,255,255,.55)', 0, -0.6);
    g.fillStyle = '#7a7189'; g.fillRect(-0.08, -0.34, 0.16, 0.1);
    if (o.remote) {
      g.strokeStyle = '#7a7189'; g.lineWidth = 0.05; g.beginPath(); g.moveTo(0, -0.32); g.lineTo(0, -0.5); g.stroke();
      oval(g, 0, -0.52, 0.08, 0.08, Math.floor(t * 4) % 2 ? '#ff4d4d' : '#9c2f38');
      oval(g, 0, 0.08, 0.13, 0.13, '#fff'); oval(g, 0, 0.08, 0.08, 0.08, '#ff4d4d'); g.restore(); return;
    }
    g.strokeStyle = '#b98a57'; g.lineWidth = 0.05; g.beginPath(); g.moveTo(0, -0.33); g.quadraticCurveTo(0.05, -0.47, 0.18, -0.42); g.stroke();
    oval(g, 0.2, -0.42, 0.07 + Math.abs(Math.sin(t * 20)) * 0.04, 0.07, '#ffb52e'); oval(g, 0.2, -0.42, 0.035, 0.035, '#fff5c4');
    g.restore();
  }
  var ITEM = { bomb: ['#8fc7ee', '多一顆'], fire: ['#ffb08a', '炸更遠'], shoe: ['#9edcb9', '跑更快'], kick: ['#d4b9f0', '踢炸彈'], shield: ['#ffe08a', '擋一次'],
    remote: ['#ffb3b3', '遙控彈'], throw: ['#b8e07a', '丟炸彈'], pierce: ['#e0b0ea', '穿透火'], ghost: ['#f0cfa0', '穿箱子'], ice: ['#c4ecfb', '冰凍彈'], skull: ['#b9b3c4', '骷髏'] };
  function skull(g) {
    oval(g, 0, -0.05, 0.2, 0.18, '#fff'); g.fillStyle = '#fff'; g.fillRect(-0.11, 0.05, 0.22, 0.15);
    oval(g, -0.08, -0.03, 0.055, 0.065, '#4b3f5c'); oval(g, 0.08, -0.03, 0.055, 0.065, '#4b3f5c');
    g.fillStyle = '#4b3f5c'; g.fillRect(-0.05, 0.12, 0.025, 0.08); g.fillRect(0.025, 0.12, 0.025, 0.08);
  }
  function item(g, k) {
    g.fillStyle = '#fff'; rr(g, -0.36, -0.36, 0.72, 0.72, 0.16); g.fill();
    g.fillStyle = ITEM[k][0]; rr(g, -0.31, -0.31, 0.62, 0.62, 0.12); g.fill();
    if (k === 'bomb') { g.save(); g.scale(0.68, 0.68); bomb(g, 1); g.restore(); }
    if (k === 'fire') { flameDrop(g, 0.25, '#e4482f'); g.save(); g.translate(0, 0.08); flameDrop(g, 0.14, '#ffd45c'); g.restore(); }
    if (k === 'shoe' || k === 'kick') {
      g.save(); if (k === 'kick') { g.translate(-0.05, -0.02); g.rotate(-0.45); }
      g.fillStyle = k === 'kick' ? '#7d4fc0' : '#2f8f64';
      g.beginPath(); g.moveTo(-0.17, -0.2); g.lineTo(0.02, -0.2); g.lineTo(0.03, -0.02); g.quadraticCurveTo(0.24, 0, 0.23, 0.13); g.lineTo(-0.17, 0.13); g.closePath(); g.fill();
      g.fillStyle = '#fff'; g.fillRect(-0.18, 0.12, 0.42, 0.06); g.restore();
      if (k === 'kick') oval(g, 0.2, 0.14, 0.08, 0.08, '#4a4458');
    }
    if (k === 'remote' || k === 'ice') { var o = {}; o[k] = true; g.save(); g.translate(0, k === 'remote' ? 0.06 : 0); g.scale(0.62, 0.62); bomb(g, 1.05, 0, o); g.restore(); }
    if (k === 'throw') {
      g.save(); g.translate(0.12, 0.07); g.scale(0.4, 0.4); bomb(g, 1.05); g.restore();
      g.strokeStyle = '#4e7d1a'; g.lineWidth = 0.06; g.beginPath(); g.arc(-0.02, 0.1, 0.24, 3.3, 5.2); g.stroke();
      g.fillStyle = '#4e7d1a'; g.beginPath(); g.moveTo(0.2, -0.02); g.lineTo(0.02, -0.06); g.lineTo(0.14, -0.21); g.fill();
    }
    if (k === 'pierce') {
      g.fillStyle = '#8a4fb5'; g.fillRect(-0.25, -0.06, 0.32, 0.12); g.beginPath(); g.moveTo(0.27, 0); g.lineTo(0.03, -0.18); g.lineTo(0.03, 0.18); g.fill();
      g.fillStyle = '#e8b271'; g.fillRect(-0.17, -0.22, 0.09, 0.14); g.fillRect(-0.17, 0.08, 0.09, 0.14);
    }
    if (k === 'ghost') {
      g.save(); g.scale(0.52, 0.52); crate(g); g.restore();
      g.strokeStyle = '#fff'; g.lineWidth = 0.08; g.beginPath(); g.moveTo(-0.17, 0); g.lineTo(0.15, 0); g.moveTo(0.04, -0.11); g.lineTo(0.16, 0); g.lineTo(0.04, 0.11); g.stroke();
    }
    if (k === 'skull') skull(g);
    if (k === 'shield') {
      g.beginPath(); g.moveTo(0, -0.23); g.lineTo(0.2, -0.15); g.quadraticCurveTo(0.2, 0.13, 0, 0.24); g.quadraticCurveTo(-0.2, 0.13, -0.2, -0.15); g.closePath();
      g.fillStyle = '#3f8fd2'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 0.045; g.stroke();
    }
  }
  function flameDrop(g, r, c) {
    g.beginPath(); g.moveTo(0, -r); g.bezierCurveTo(r * 1.1, -r * 0.1, r * 0.9, r, 0, r); g.bezierCurveTo(-r * 0.9, r, -r * 1.1, -r * 0.1, 0, -r); g.fillStyle = c; g.fill();
  }
  function wall(g) {
    g.fillStyle = '#6fae9a'; rr(g, -0.49, -0.49, 0.98, 0.98, 0.14); g.fill();
    g.fillStyle = '#a5d9c6'; rr(g, -0.49, -0.49, 0.98, 0.8, 0.14); g.fill();
    g.fillStyle = '#c3eadb'; rr(g, -0.36, -0.39, 0.5, 0.13, 0.06); g.fill();
  }
  function crate(g) {
    g.fillStyle = '#b97c47'; rr(g, -0.46, -0.46, 0.92, 0.92, 0.1); g.fill();
    g.fillStyle = '#e8b271'; rr(g, -0.46, -0.46, 0.92, 0.8, 0.1); g.fill();
    g.strokeStyle = '#b97c47'; g.lineWidth = 0.06; g.beginPath(); g.moveTo(-0.44, -0.2); g.lineTo(0.44, -0.2); g.moveTo(-0.44, 0.09); g.lineTo(0.44, 0.09); g.stroke();
    g.fillStyle = '#f4cb94'; g.fillRect(-0.32, -0.46, 0.13, 0.8); g.fillRect(0.19, -0.46, 0.13, 0.8);
  }

  var bg = document.createElement('canvas'), key = '';
  function at(g, u, x, y) { g.setTransform(u, 0, 0, u, Math.round((x + PAD - 0.5) * u), Math.round((y + PAD - 0.5) * u)); }
  /* st.me：自己是第幾位（沒寫就是 0，-1 是在旁邊看）；fx.names：要寫在頭上的名字 */
  function scene(cv, u, st, fx, now) {
    var g = cv.getContext('2d'), x, y, i, me = st.me == null ? 0 : st.me;
    /* 不會動的地圖先畫好一張，有變才重畫，手機才不會卡 */
    var k = u + '|' + st.g.join('');
    if (k !== key) {
      key = k; bg.width = cv.width; bg.height = cv.height;
      var b = bg.getContext('2d');
      for (y = 0; y < B.H; y++) for (x = 0; x < B.W; x++) {
        at(b, u, x, y); b.fillStyle = (x + y) % 2 ? '#fff3dc' : '#fbe9c8'; b.fillRect(-0.53, -0.53, 1.06, 1.06);
        var c = st.g[B.id(x, y)];
        if (c === B.HARD) wall(b); else if (c === B.SOFT) crate(b);
      }
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(bg, 0, 0);
    var shake = fx.shake > 0 ? Math.sin(now * 90) * fx.shake * 0.12 : 0;
    function put(px, py) { at(g, u, px + shake, py); }
    for (i = st.fallN; i < st.falls.length; i++) {
      var t = B.fallAt(st, i) - st.time; if (t > 1.6) break;
      put(st.falls[i][0], st.falls[i][1]); g.fillStyle = 'rgba(200,40,50,' + (0.18 + 0.2 * Math.abs(Math.sin(now * 9))) + ')'; g.fillRect(-0.5, -0.5, 1, 1);
      if (t < 0.35) { put(st.falls[i][0], st.falls[i][1] - t * 8); wall(g); }
    }
    Object.keys(st.items).forEach(function (n) { put(n % B.W, Math.floor(n / B.W) + Math.sin(now * 4 + +n) * 0.03); item(g, st.items[n]); });
    st.bombs.forEach(function (q) { if (q.fly > 0) return; put(q.x, q.y); bomb(g, q.t, Math.sin(q.t * 9) * 0.07, q); });
    var F = [['#f2692e', 0.47, '#4aa8de'], ['#ffb52e', 0.34, '#a5dff7'], ['#fff3b8', 0.19, '#ffffff']];
    F.forEach(function (f) {
      Object.keys(st.flames).forEach(function (n) {
        var q = st.flames[n], r = f[1] * Math.min(1, q.t / B.CFG.flame * 1.8) * (0.95 + Math.sin(now * 40 + +n) * 0.05);
        put(n % B.W, Math.floor(n / B.W)); g.fillStyle = q.ice ? f[2] : f[0];
        if (q.k !== 'v') { rr(g, -0.52, -r, 1.04, r * 2, Math.min(r, 0.12)); g.fill(); }
        if (q.k !== 'h') { rr(g, -r, -0.52, r * 2, 1.04, Math.min(r, 0.12)); g.fill(); }
      });
    });
    /* 重疊時自己永遠在最上面，其他人照前後位置 */
    st.players.slice().sort(function (a, b) { return (a.i === me) - (b.i === me) || a.y - b.y; }).forEach(function (p) {
      var dead = st.time - p.diedAt + (fx.after || 0);
      if (!p.alive) {
        if (dead > 1.2) return;
        put(p.x, p.y - Math.sin(Math.min(1, dead / 1.2) * 3.14) * 1.2); g.rotate(dead * 9); g.globalAlpha = Math.max(0, 1.2 - dead); animal(g, p.i, 'down', 0, false, 'x'); g.globalAlpha = 1; return;
      }
      put(p.x, p.y);
      if (p.safe > 0 && Math.floor(now * 14) % 2) g.globalAlpha = 0.4;
      else if (p.ghost > 0) g.globalAlpha = p.ghost < 3 && Math.floor(now * 8) % 2 ? 1 : 0.62;
      animal(g, p.i, p.dir, p.step, p.moving); g.globalAlpha = 1;
      if (p.shield) { g.strokeStyle = 'rgba(63,143,210,.75)'; g.lineWidth = 0.05; g.beginPath(); g.ellipse(0, -0.05, 0.48, 0.5, 0, 0, 7); g.stroke(); }
      if (p.frozen > 0) {
        g.fillStyle = 'rgba(150,220,248,.6)'; g.strokeStyle = '#fff'; g.lineWidth = 0.05; rr(g, -0.46, -0.6, 0.92, 1.06, 0.12); g.fill(); g.stroke();
        g.beginPath(); g.moveTo(-0.32, -0.3); g.lineTo(-0.14, -0.48); g.moveTo(-0.32, -0.12); g.lineTo(-0.06, -0.38); g.stroke();
      }
      if (p.curse) {
        g.save(); g.translate(0.36, -0.52 + Math.sin(now * 8) * 0.04); oval(g, 0, 0, 0.27, 0.27, '#7a5b9c'); skull(g); g.restore();
      }
      if (p.i === me) { g.translate(0, -0.78 + Math.sin(now * 5) * 0.04); g.fillStyle = '#d93f75'; g.strokeStyle = '#fff'; g.lineWidth = 0.05; g.beginPath(); g.moveTo(-0.15, -0.1); g.lineTo(0.15, -0.1); g.lineTo(0, 0.1); g.closePath(); g.stroke(); g.fill(); }
    });
    if (fx.names) st.players.forEach(function (p) {
      if (!p.alive || !fx.names[p.i]) return;
      var X = (p.x + PAD - 0.5) * u, Y = (p.y + PAD + 0.06) * u; g.setTransform(1, 0, 0, 1, 0, 0); g.font = '900 ' + Math.round(u * 0.36) + 'px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      var half = g.measureText(fx.names[p.i]).width / 2 + 2; X = Math.max(half, Math.min(cv.width - half, X));
      g.strokeStyle = p.i === me ? '#d93f75' : LINE; g.lineWidth = u * 0.14; g.strokeText(fx.names[p.i], X, Y); g.fillStyle = '#fff'; g.fillText(fx.names[p.i], X, Y);
    });
    st.bombs.forEach(function (q) {
      if (!(q.fly > 0)) return;
      var k = 1 - q.fly / B.CFG.flyTime, fx0 = q.fx + (q.x - q.fx) * k, fy0 = q.fy + (q.y - q.fy) * k;
      put(q.x, q.y); oval(g, 0, 0.3, 0.26, 0.1, 'rgba(70,60,50,.25)');
      put(fx0, fy0 - Math.sin(k * 3.14) * 1.3); bomb(g, 1, 0, q);
    });
    fx.bits.forEach(function (q) { put(q.x, q.y); g.rotate(q.r); g.globalAlpha = Math.max(0, q.t / 0.5); g.fillStyle = '#d89a5b'; g.fillRect(-0.1, -0.05, 0.2, 0.1); });
    g.globalAlpha = 1;
  }
  /* 小圖示：size 是 CSS 像素 */
  function icon(cv, size, fn, zoom, dy) {
    var r = Math.min(3, window.devicePixelRatio || 1); cv.width = cv.height = size * r;
    var g = cv.getContext('2d'), u = size * r * (zoom || 1); g.setTransform(u, 0, 0, u, size * r / 2, size * r * (0.5 + (dy || 0))); fn(g);
  }
  function poster(cv) {
    var w = cv.clientWidth, h = cv.clientHeight, r = Math.min(3, window.devicePixelRatio || 1); if (!w) return;
    cv.width = w * r; cv.height = h * r;
    var g = cv.getContext('2d'), u = 74 * r;
    g.fillStyle = '#9ed7ee'; g.fillRect(0, 0, cv.width, cv.height);
    g.save(); g.translate(cv.width / 2, h * 0.56 * r); g.fillStyle = '#c3e9f5';
    for (var i = 0; i < 9; i++) { g.rotate(Math.PI * 2 / 9); g.beginPath(); g.moveTo(0, 0); g.lineTo(-60 * r, -400 * r); g.lineTo(60 * r, -400 * r); g.fill(); }
    g.restore();
    g.fillStyle = '#fbe9c8'; g.fillRect(0, h * 0.8 * r, cv.width, h * r);
    function p(x, y, z, f) { g.setTransform(u * z, 0, 0, u * z, cv.width / 2 + x * r, y * r); f(g); }
    p(-w * 0.43, 98, 0.75, crate); p(w * 0.43, 98, 0.75, crate); p(w * 0.43, 45, 0.7, crate);
    p(-94, 95, 0.95, function (c) { animal(c, 1, 'right', 0); }); p(94, 95, 0.95, function (c) { animal(c, 3, 'left', 0); });
    p(47, 103, 0.95, function (c) { animal(c, 2, 'left', 0); }); p(-38, 94, 1.25, function (c) { animal(c, 0, 'down', 0); }); p(12, 121, 0.6, function (c) { bomb(c, 1.05); });
  }
  window.BangDraw = { make: make, seat: seat, PAD: PAD, WHO: WHO, ITEM: ITEM, scene: scene, animal: animal, bomb: bomb, item: item, icon: icon, poster: poster };
})();
