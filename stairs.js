/* 小朋友下樓梯 stairs.js — 畫面、左右按鈕、選單、人物（規則在 stairs-engine.js）
   只透過 app.js 的 window.__stairsBridge 使用大廳功能；排行榜與後台在 stairs-board.js。
   畫面可以放 1～4 人，me 是自己的位置（-1＝在旁邊看）。連線對戰的房間與傳輸在 stairs-net.js。 */
(function () {
  'use strict';
  var E = window.StairsEngine, BR = window.__stairsBridge, BD = window.StairsBoard, NET = window.StairsNet;
  if (!E || !BR || !BD || !NET) return;
  var BEST_KEY = 'catmj-stairs-best-v2'; // 各速度的最高紀錄，存在自己的手機
  var S = {
    active: false, phase: 'ready', // ready | count | playing | paused | over
    game: null, raf: 0, last: 0, acc: 0, held: [], // held：按著的方向，最後按的優先
    scale: 1, css: 1, hudSig: '', walk: 0, landscape: null,
    me: 0, who: [], test: false, timer: 0, bigTimer: 0,
    net: false, page: '', note: '', noteEnd: 0, round: 0, count: -1, alive: 0 // net：在連線房間裡；page：rooms＝看房間清單
  };
  function $(id) { return document.getElementById(id); }
  function myName() { return BR.state.nickname || '家人'; }

  /* ---------- 自己手機上的最高紀錄 ---------- */
  function bests() { try { return JSON.parse(localStorage.getItem(BEST_KEY)) || {}; } catch (e) { return {}; } }
  function best(speed) { return Math.max(0, Math.floor(Number(bests()[speed])) || 0); }
  function saveBest(speed, n) {
    var b = bests(); b[speed] = n;
    try { localStorage.setItem(BEST_KEY, JSON.stringify(b)); } catch (e) {}
  }

  /* ---------- 人物：沿用大廳頭像的頭，身體另外畫 ---------- */
  var ANIMAL_SHIRT = { cat: '#00897b', dog: '#c62828', panda: '#43a047', rabbit: '#ec407a' };
  var PHOTO_SHIRT = ['#e05545', '#1565c0', '#2e7d32', '#ef8a17', '#7b4bb3', '#00897b'];
  var looks = {}; // 頭像 id → {head, shirt}
  function look(id, ready) {
    var k = looks[id];
    var photo = window.MJPhotos && MJPhotos.valid(id) ? MJPhotos.get(id) : null; // null＝不是照片、''＝圖還沒到
    if (k && k.noPhoto && photo) k = null; // 照片到了，換上去
    if (k) { if (!k.head && ready) k.wait.push(ready); return k; }
    k = looks[id] = { head: null, wait: ready ? [ready] : [], noPhoto: photo === '' };
    var bird = window.MJBirds && window.MJBirds[id];
    var svg = BR.avatarSVG(id, 100), shirt = /<path d="M13 100[^>]*fill="(#[0-9a-fA-F]+)"/.exec(svg);
    k.shirt = (bird && bird.shirt) || ANIMAL_SHIRT[id] || (photo !== null && PHOTO_SHIRT[id.charCodeAt(id.length - 1) % PHOTO_SHIRT.length]) || (shirt && shirt[1]) || '#e05545';
    // 拿掉圓形底色與反光，只留頭
    svg = svg.replace(/<circle cx="50" cy="50" r="48"[^>]*\/>/, '')
      .replace(/<ellipse cx="38" cy="28" rx="25" ry="16"[^>]*\/>/, '')
      .replace('viewBox="0 0 100 100"', 'xmlns="http://www.w3.org/2000/svg" viewBox="8 0 84 84"')
      .replace(/width="\d+" height="\d+"/, 'width="168" height="168"');
    var img = new Image();
    img.onload = function () {
      var c = document.createElement('canvas'); c.width = c.height = 168; // 先轉成點陣，手機每格重畫才快
      var g = c.getContext('2d');
      if (photo) { // 自己的照片：裁成圓形、加白邊當頭
        g.fillStyle = '#fff'; g.beginPath(); g.arc(84, 84, 82, 0, 7); g.fill();
        g.beginPath(); g.arc(84, 84, 77, 0, 7); g.clip();
      }
      g.drawImage(img, 0, 0, 168, 168);
      k.head = c; k.wait.splice(0).forEach(function (fn) { fn(); });
    };
    img.src = photo ? photo : bird ? bird.img : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    return k;
  }

  /* ---------- 畫面大小 ---------- */
  function resize() {
    if (!S.active || !S.game) return;
    var land = window.innerWidth > window.innerHeight;
    if (S.landscape !== null && S.landscape !== land) pause(); // 轉手機時先暫停
    S.landscape = land;
    var cv = $('st-canvas'), box = $('st-stage').getBoundingClientRect(), size = S.game.size;
    // 橫向時中間欄寬由畫布決定，所以只看高度；直向兩邊都看
    var short = window.matchMedia('(orientation:landscape) and (max-height:600px)').matches;
    var k = (box.height - 10) / size.h;
    if (!short) k = Math.min(k, (box.width - 10) / size.w);
    k = Math.max(0.2, k);
    var dpr = Math.min(3, window.devicePixelRatio || 1), w = Math.floor(size.w * k), h = Math.floor(size.h * k);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    S.scale = cv.width / size.w; S.css = w / size.w;
    draw();
  }

  /* ---------- 繪圖 ---------- */
  function rr(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function spikes(c, x, y, w, h, n) {
    c.beginPath();
    for (var i = 0; i < n; i++) {
      c.moveTo(x + i * w / n, y); c.lineTo(x + (i + 0.5) * w / n, y + h); c.lineTo(x + (i + 1) * w / n, y);
    }
    c.fill();
  }
  function drawPlatform(c, p, time) {
    var x = p.x - p.w / 2, y = p.y, w = p.w, i;
    if (p.gone) return;
    if (p.type === 'spike') {
      c.fillStyle = '#e9eef2'; spikes(c, x + 2, y + 5, w - 4, -11, 8);
      c.fillStyle = '#7b8794'; rr(c, x, y + 4, w, 9, 3); c.fill();
    } else if (p.type === 'spring') {
      var squash = p.t > 0 ? 5 : 0;
      c.strokeStyle = '#ffe1ea'; c.lineWidth = 2.5; c.beginPath();
      for (i = 0; i < 3; i++) { // 三個直立線圈
        var sx = x + 16 + i * 28, top = y + 5 + squash, dh = (20 - 5 - squash) / 4;
        c.moveTo(sx - 6, top);
        for (var j = 1; j <= 4; j++) c.lineTo(sx + (j % 2 ? 6 : -6), top + j * dh);
      }
      c.stroke();
      c.fillStyle = '#ff6f91'; rr(c, x, y + squash, w, 6, 3); c.fill();
      c.fillStyle = '#a83253'; rr(c, x, y + 19, w, 4, 2); c.fill();
    } else if (p.type === 'left' || p.type === 'right') {
      var s = p.type === 'left' ? -1 : 1, off = (time * 40) % 16;
      c.save(); c.fillStyle = '#28527a'; rr(c, x, y, w, 14, 7); c.fill(); c.clip();
      c.strokeStyle = '#8fd3ff'; c.lineWidth = 3; c.beginPath();
      for (i = -1; i < 7; i++) {
        var ax = s > 0 ? x + i * 16 + off : x + w - i * 16 - off;
        c.moveTo(ax - 3 * s, y + 3); c.lineTo(ax + 2 * s, y + 7); c.lineTo(ax - 3 * s, y + 11);
      }
      c.stroke(); c.restore();
    } else if (p.type === 'flip') {
      var tilt = Math.min(1, p.t / E.FLIP_DELAY);
      c.save(); c.translate(p.x, y + 5); c.rotate(tilt * 0.12 * Math.sin(p.t * 50));
      c.fillStyle = '#f3d488'; rr(c, -w / 2, -5, w, 10, 3); c.fill();
      c.strokeStyle = '#a0641c'; c.lineWidth = 2; c.setLineDash([7, 5]); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#a0641c'; c.beginPath(); c.arc(0, 0, 3.5, 0, 7); c.fill();
      c.restore();
    } else {
      c.fillStyle = '#57a86f'; rr(c, x, y, w, 12, 4); c.fill();
      c.fillStyle = '#a5e0b0'; c.fillRect(x + 3, y + 1, w - 6, 3);
    }
  }
  function drawBody(c, p, avatar, walk) {
    var air = p.air, moving = p.dir !== 0, k = look(avatar);
    if (p.hurt > 0 && Math.floor(p.hurt * 14) % 2) return; // 受傷閃爍
    var sw = air ? 5 : moving ? Math.sin(walk) * 6 : 0;
    c.save(); c.translate(p.x, p.y); c.scale(0.86, 0.86);
    c.lineCap = 'round';
    c.strokeStyle = '#5d86c9'; c.lineWidth = 5; c.beginPath(); // 腳
    c.moveTo(-4, -10); c.lineTo(-5 - sw, -2.5); c.moveTo(4, -10); c.lineTo(5 + sw, -2.5); c.stroke();
    c.strokeStyle = '#ffd3ab'; c.lineWidth = 4; c.beginPath(); // 手，往下掉時舉起來
    c.moveTo(-7, -17); c.lineTo(-13, air ? -25 : -11 + sw / 2);
    c.moveTo(7, -17); c.lineTo(13, air ? -25 : -11 - sw / 2); c.stroke();
    c.fillStyle = k.shirt; rr(c, -8, -21, 16, 13, 5); c.fill();
    if (k.head) c.drawImage(k.head, -18, -53, 36, 36);
    else { c.fillStyle = '#ffd3ab'; c.beginPath(); c.arc(0, -33, 13, 0, 7); c.fill(); }
    c.restore();
  }
  /* 頭上的箭頭牌子，數字在裡面；用螢幕大小算，四人時不會跟著變小 */
  function drawTag(c, p, no, mine, css, time) {
    var r = (mine ? 11.5 : 10) / css, tip = p.y - 47 - (mine ? (1 + Math.sin(time * 7)) * 1.5 : 0);
    var y = Math.max(E.SPIKE_H + r + 1, tip - r * 1.55);
    tip = y + r * 1.55;
    c.beginPath(); c.arc(p.x, y, r, Math.PI * 0.8, Math.PI * 0.2); c.lineTo(p.x, tip); c.closePath();
    c.fillStyle = mine ? '#ffd23f' : '#ffffff'; c.fill();
    c.strokeStyle = mine ? '#7a4a00' : '#37474f'; c.lineWidth = 1.6 / css; c.stroke();
    c.fillStyle = '#2b1a08'; c.font = '900 ' + r * 1.5 + 'px "Noto Sans TC","PingFang TC",sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(no, p.x, y + r * 0.08); c.textBaseline = 'alphabetic';
  }
  function paintWorld(c, scale, size, scroll, time, plats) {
    var i, W = size.w, H = size.h;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.fillStyle = '#12261f'; c.fillRect(0, 0, W, H);
    c.strokeStyle = '#1d3a30'; c.lineWidth = 1.5; c.beginPath(); // 磚牆背景慢慢往上捲
    var off = (scroll * 0.5) % 56;
    for (i = 0; i * 28 - off < H; i++) {
      var y = i * 28 - off;
      c.moveTo(0, y); c.lineTo(W, y);
      for (var x = i % 2 ? 0 : 30; x < W; x += 60) { c.moveTo(x, y); c.lineTo(x, y + 28); }
    }
    c.stroke();
    c.font = '900 15px "Noto Sans TC","PingFang TC",sans-serif'; c.textAlign = 'center';
    plats.forEach(function (p) {
      drawPlatform(c, p, time);
      if (p.floor && p.floor % 10 === 0 && !p.gone) { c.fillStyle = '#ffd75e'; c.fillText(p.floor + ' 層', p.x, p.y + 31); }
    });
  }
  function paintCeiling(c, W) {
    c.fillStyle = '#7b8794'; c.fillRect(0, 0, W, 5);
    c.fillStyle = '#e9eef2'; spikes(c, 0, 4, W, E.SPIKE_H - 3, Math.round(W / 18));
  }
  function draw() {
    var g = S.game, c = $('st-canvas').getContext('2d'); if (!g) return;
    paintWorld(c, S.scale, g.size, g.scroll, g.time, g.platforms);
    var alive = g.players.filter(function (p) { return !p.dead; })
      .sort(function (a, b) { return (a.i === S.me) - (b.i === S.me); }); // 自己畫在最上面
    if (S.net) alive = alive.map(function (p) { var at = NET.shown(p.i); return at ? Object.assign({}, p, at) : p; });
    alive.forEach(function (p) {
      drawBody(c, { x: p.x, y: p.y, dir: p.dir, air: p.on < 0, hurt: p.hurt }, S.who[p.i].avatar, S.walk);
    });
    paintCeiling(c, g.size.w);
    if (g.n > 1) alive.forEach(function (p) { drawTag(c, p, p.i + 1, p.i === S.me, S.css, g.time); });
  }
  /* 排行榜的最後畫面：用存下來的位置重畫 */
  function paintSnap(cv, s) {
    var size = E.sizeFor(s.n), dpr = Math.min(3, window.devicePixelRatio || 1);
    var w = Math.min(cv.parentNode.clientWidth - 40, window.innerHeight * 0.42 * size.w / size.h), k = w / size.w;
    cv.style.width = w + 'px'; cv.style.height = size.h * k + 'px';
    cv.width = Math.round(w * dpr); cv.height = Math.round(size.h * k * dpr);
    var plats = s.plats.map(function (q) { return { floor: q[0], x: q[1], y: q[2], type: E.TYPES[q[3]], w: size.plat, t: 0 }; });
    function paint() {
      var c = cv.getContext('2d');
      paintWorld(c, cv.width / size.w, size, s.scroll, 0, plats);
      drawBody(c, { x: s.x, y: s.y, dir: 0, air: s.air, hurt: 0 }, s.avatar, 0);
      paintCeiling(c, size.w);
      c.fillStyle = '#ffd75e'; c.font = '900 24px sans-serif'; c.textAlign = 'right'; c.fillText('地下 ' + s.floor + ' 層', size.w - 10, 46);
      for (var i = 0; i < 5; i++) heart(c, 12 + i * 26, 28, 22, Math.max(0, Math.min(2, s.hp - i * 2)));
    }
    look(s.avatar, paint); paint();
  }
  function heartPath(c, x, y, s) {
    c.beginPath(); c.moveTo(x + s / 2, y + s * 0.95); c.bezierCurveTo(x - s * 0.35, y + s * 0.4, x + s * 0.15, y - s * 0.25, x + s / 2, y + s * 0.2);
    c.bezierCurveTo(x + s * 0.85, y - s * 0.25, x + s * 1.35, y + s * 0.4, x + s / 2, y + s * 0.95); c.closePath();
  }
  function heart(c, x, y, s, halves) {
    heartPath(c, x, y, s); c.fillStyle = '#4a3524'; c.fill();
    if (!halves) return;
    c.save(); c.beginPath(); c.rect(x - s, y - s, s + (halves === 2 ? s * 2 : s / 2), s * 3); c.clip();
    heartPath(c, x, y, s); c.fillStyle = '#ff4d5e'; c.fill(); c.restore();
  }

  /* ---------- 上面的愛心區 ---------- */
  var HEART = '<svg viewBox="0 0 24 24"><path d="M12 21.5C4.5 15.5 1.5 11.8 1.5 8A5.6 5.6 0 0 1 12 5.4 5.6 5.6 0 0 1 22.5 8C22.5 11.8 19.5 15.5 12 21.5Z"/></svg>';
  function heartsHTML(hp) {
    var html = '';
    for (var i = 0; i < S.game.maxHp / 2; i++) {
      var v = hp - i * 2;
      html += '<i class="' + (v >= 2 ? 'full' : v === 1 ? 'half' : '') + '">' + HEART + (v > 0 ? HEART : '') + '</i>';
    }
    return '<span class="st-hearts' + (hp <= 2 && hp < S.game.maxHp ? ' low' : '') + '" role="img" aria-label="愛心 ' + hp / 2 + ' 顆">' + html + '</span>';
  }
  /* 遊戲中的提示寫在上面層數那裡，不擋地板和人物；沒有字就只閃一下層數 */
  function note(text, ms) {
    S.note = text; S.noteEnd = performance.now() + ms; S.hudSig = '';
    var el = $('st-floor'); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
  }
  function hud() {
    if (S.note && performance.now() > S.noteEnd) { S.note = ''; S.hudSig = ''; }
    var g = S.game, multi = g.n > 1;
    var sig = g.players.map(function (p) { return p.hp + (p.dead ? 'x' : '') + (p.hurt > 0 ? 'h' : ''); }).join() + '|' + g.players.map(function (p) { return p.floor; }).join();
    if (sig === S.hudSig) return;
    S.hudSig = sig;
    $('st-players').innerHTML = g.players.map(function (p) {
      return '<div class="st-pl' + (p.i === S.me ? ' me' : '') + (p.dead ? ' dead' : '') + (p.hurt > 0 ? ' hit' : '') + '">' +
        (multi ? '<div class="st-pl-name"><b>' + (p.i + 1) + '</b>' + BR.avatarSVG(S.who[p.i].avatar, 20) + '<span>' + BR.esc(S.who[p.i].name) + '</span></div>' : '') +
        (p.dead && multi ? '<span class="st-out">出局 ' + p.floor + ' 層</span>' : heartsHTML(p.hp)) + '</div>';
    }).join('');
    $('st-floor').textContent = S.note || '地下 ' + (g.players[S.me] || g).floor + ' 層';
  }

  /* ---------- 主迴圈 ---------- */
  /* 測試用的電腦玩家：往下一塊地板走，偶爾發呆 */
  function botDir(g, p) {
    if (p.dead || (p.i * 7 + Math.floor(g.time * 2)) % 9 === 0) return 0;
    var on = p.on >= 0 ? g.platforms.filter(function (q) { return q.floor === p.on; })[0] : null;
    var next = g.platforms.filter(function (q) { return !q.gone && q !== on && q.floor !== p.drop && q.y > p.y + (on ? 1 : 0); })[0];
    if (!next || next.y > g.size.h - 20) return 0;
    if (on) return next.x > on.x ? 1 : -1;
    return Math.abs(next.x - p.x) > 20 ? (next.x > p.x ? 1 : -1) : 0;
  }
  function dirs() {
    var mine = S.held.length ? S.held[S.held.length - 1].dir : 0;
    return S.game.players.map(function (p) { return p.i === S.me ? mine : botDir(S.game, p); });
  }
  function dupOf(i) { // 第幾個選到相同人物的人
    return S.who.slice(0, i).filter(function (w) { return BD.voiceOf(w.avatar) === BD.voiceOf(S.who[i].avatar); }).length;
  }
  function onEvent(ev) {
    if (ev.type === 'emo') { showEmo(ev); return; }
    if (!S.who[ev.i]) return;
    if (ev.type === 'hurt' || ev.type === 'fall' || ev.type === 'dead') BD.scream(ev.type, S.who[ev.i].avatar, dupOf(ev.i), ev.i);
    else if (ev.type === 'bump') BR.sfx('st-bump');
    else if (ev.i === S.me && (ev.type === 'land' || ev.type === 'spring' || ev.type === 'flip')) BR.sfx('st-' + ev.type);
    else if (ev.i === S.me && ev.type === 'ten') { BR.sfx('st-ten'); note(ev.heal ? '補半顆愛心' : '', 1500); }
    if (S.game.n > 1 && !S.game.over && ev.i === S.me && (ev.type === 'fall' || ev.type === 'dead')) big('你出局了', '看大家繼續玩', 1800);
  }
  function frame(now) {
    S.raf = 0;
    if (S.phase !== 'playing') return;
    if (S.net) { netFrame(now); return; }
    S.acc += Math.min(0.1, (now - S.last) / 1000); S.last = now;
    while (S.acc >= E.STEP && !S.game.over) { E.step(S.game, dirs()); S.acc -= E.STEP; S.walk += 0.28; }
    E.takeEvents(S.game).forEach(onEvent);
    hud(); draw();
    if (S.game.over) { gameOver(); return; }
    S.raf = requestAnimationFrame(frame);
  }
  function big(text, sub, ms) {
    clearTimeout(S.bigTimer);
    $('st-big').innerHTML = '<b>' + text + '</b>' + (sub ? '<span>' + sub + '</span>' : '');
    $('st-big').classList.remove('hidden');
    S.bigTimer = setTimeout(hideBig, ms);
  }
  function hideBig() { clearTimeout(S.bigTimer); $('st-big').classList.add('hidden'); }
  /* 倒數 3、2、1 才開始動；繼續遊戲時也倒數 */
  function countdown(n) {
    S.phase = 'count'; hidePanel();
    if (n === 0) {
      hideBig(); BR.sfx('st-go');
      S.phase = 'playing'; S.last = performance.now(); S.acc = 0;
      if (!S.raf) S.raf = requestAnimationFrame(frame);
      return;
    }
    big(n, '', 2000); BR.sfx('st-tick');
    S.timer = setTimeout(function () { countdown(n - 1); }, 750);
  }
  function stop() {
    clearTimeout(S.timer); hideBig();
    if (S.raf) cancelAnimationFrame(S.raf);
    S.raf = 0; releaseAll();
  }
  function newGame() {
    S.who = [{ name: myName(), avatar: BR.state.avatarId }];
    if (S.test) [0, 1, 2].forEach(function (i) { S.who.push({ name: BR.AI_NAMES[i], avatar: BR.AI_AVATARS[i] }); });
    S.who.forEach(function (w) { look(w.avatar, function () { if (S.active) draw(); }); });
    S.game = E.create({ players: S.who.length, speed: BD.mySpeed(), hearts: BD.config().hearts, heal: BD.config().heal });
    $('stairs').classList.toggle('multi', S.who.length > 1);
    S.hudSig = ''; S.walk = 0; hud(); resize();
  }

  /* ---------- 開始／選單／結束 ---------- */
  function hidePanel() { $('st-panel').classList.add('hidden'); $('st-menu').classList.remove('hidden'); }
  function showPanel(html, menu) {
    var bar = $('voice-bar-stairs'); $('st-voice-home').appendChild(bar); // 語音列只有一份，先收好再換畫面
    $('st-panel').innerHTML = '<div class="st-card">' + html + '</div>';
    var slot = $('st-panel').querySelector('.st-voice'); if (slot) slot.appendChild(bar);
    $('st-panel').classList.remove('hidden'); $('st-menu').classList.toggle('hidden', !menu);
    $('stairs').classList.toggle('covered', !menu);
  }
  function whoHTML(size) {
    return '<div class="st-who">' + BR.avatarSVG(BR.state.avatarId, size) + '<span>' + BR.esc(myName()) + '</span></div>';
  }
  var SUB = '<div class="st-sub"><button data-st="avatar">換人物</button><button data-st="hall">回大廳</button></div>';
  function myBest(speed) {
    var mine = BD.rows('solo', speed).filter(function (r) { return r.name === myName(); })[0];
    return Math.max(best(speed), mine ? mine.floor : 0);
  }
  /* 慢／普通／快三個按鈕，開始玩之前選 */
  function speedHTML(now) {
    return '<div class="st-speed"><b>速度</b><div class="st-choices">' + Object.keys(E.SPEEDS).map(function (s) {
      return '<button data-st="speed" data-v="' + s + '" aria-pressed="' + (s === now) + '">' + E.SPEED_LABELS[s] + '</button>';
    }).join('') + '</div></div>';
  }
  function pickSpeed(b) {
    var s = b.dataset.v; BD.setSpeed(s);
    if (S.net) { NET.setSpeed(s); return; }          // 名單有變會自己重畫
    if (S.phase === 'ready') { newGame(); showReady(); return; }
    b.parentNode.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
  }
  function rulesText(c) { return '愛心 ' + c.hearts + ' 顆，' + (c.heal ? '每 ' + c.heal + ' 層補半顆' : '不會補'); }
  function showReady() {
    S.phase = 'ready'; S.page = '';
    var speed = BD.mySpeed(), top = BD.rows('solo', speed)[0], n = myBest(speed);
    showPanel('<h2>小朋友下樓梯</h2>' + whoHTML(76) +
      (S.test ? '<p>測試四人互推：你是 1 號，跟三個電腦一起玩，不計入排行榜。</p>' :
        '<p>我的最高紀錄：<b>' + (n ? '地下 ' + n + ' 層' : '還沒有') + '</b><br>全家第一：<b>' +
        (top ? BR.esc(top.name) + ' ' + top.floor + ' 層' : '還沒有人') + '</b><br>' + rulesText(BD.config()) + '</p>' + speedHTML(speed)) +
      (S.test ? '<button class="btn btn-pink" data-st="start">開始遊戲</button>' :
        '<button class="btn btn-pink btn-solo" data-st="start">單人遊玩</button><button class="btn btn-mint btn-multi" data-st="rooms">多人遊玩</button>') + SUB, true);
  }
  function menu() {
    if (S.net) { netMenu(); return; }
    var ready = S.phase === 'ready';
    if (S.phase === 'playing' || S.phase === 'count') { S.phase = 'paused'; stop(); }
    showPanel('<h2>' + (ready ? '選單' : '暫停中') + '</h2>' +
      '<button class="btn btn-pink" data-st="' + (ready ? 'ready' : 'resume') + '">' + (ready ? '關閉選單' : '繼續') + '</button>' +
      '<div class="st-sub"><button data-st="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button>' +
      '<button data-st="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-st="help">玩法說明</button>' + (ready ? '' : '<button data-st="start">重新開始</button>') + '</div>' +
      '<div class="st-sub"><button data-st="hall">回大廳</button></div>');
  }
  function help() {
    showPanel('<h2>玩法說明</h2><div class="st-help"><p>按住 ← → 走路，走出地板就會往下掉，下得越深越好。</p>' +
      '<p><b>' + S.game.maxHp / 2 + ' 顆愛心</b>：踩到尖刺或碰到頂端扣半顆，' + (S.game.heal ? '每往下 ' + S.game.heal + ' 層補半顆' : '不會補回來') + '。扣完就結束。</p>' +
      '<p><b>掉到最底下</b>沒踩到地板，馬上結束。</p>' +
      '<p><b>地板</b>：綠色普通、灰色有刺、粉紅色會彈起來、藍色會帶著你走、黃色站一下就翻掉。</p>' +
      '<p><b>多人遊玩</b>：走過去就能推人，對方按反方向可以頂住。先出局的人可以按表情加油，活到最後的人贏。</p></div>' +
      '<button class="btn btn-pink" data-st="menu">知道了</button>');
  }
  function pause() {
    if (S.net) { releaseAll(); return; } // 連線對戰不能暫停，只放開按鍵
    if (S.phase === 'playing' || S.phase === 'count') menu();
  }
  function gameOver() {
    S.phase = 'over'; stop();
    var g = S.game, html = '', record = false;
    if (g.n > 1) {
      html = '<h2>🏆 ' + BR.esc(S.who[g.winner].name) + ' 贏了！</h2><div class="st-rank">' + E.ranking(g).map(function (p, i) {
        return '<div><i>' + (i + 1) + '</i>' + BR.avatarSVG(S.who[p.i].avatar, 30) + '<span>' + BR.esc(S.who[p.i].name) + '</span><b>' + p.floor + ' 層</b></div>';
      }).join('') + '</div>';
      record = g.winner === S.me;
    } else {
      var n = g.players[0].floor, old = myBest(g.speed), name = myName();
      record = n > old;
      if (n > best(g.speed)) saveBest(g.speed, n);
      if (n > 0) {
        var snap = Object.assign({ name: name, avatar: S.who[0].avatar }, g.snap);
        BD.submit({ game: 'stairs', type: 'solo', speed: g.speed, ts: Date.now(), name: name, avatar: S.who[0].avatar, floor: n, snap: snap });
      }
      var rank = BD.rankOf('solo', g.speed, name);
      html = '<h2>' + (record ? '🎉 新紀錄！' : '遊戲結束') + '</h2><p>' + BD.WHY[g.players[0].why] + '</p>' +
        '<div class="st-result">地下 ' + n + ' 層</div>' +
        '<p>最高紀錄：地下 ' + Math.max(n, old) + ' 層' + (rank ? '<br><b>全家第 ' + rank + ' 名</b>（' + E.SPEED_LABELS[g.speed] + '）' : '') + '</p>';
    }
    S.timer = setTimeout(function () { if (S.phase === 'over' && S.active) BR.sfx(record ? 'st-record' : 'st-over'); }, 1300); // 等慘叫完
    showPanel(html + (S.test ? '' : speedHTML(BD.mySpeed())) + '<button class="btn btn-pink" data-st="start">再玩一次</button>' + SUB);
  }
  function open(test) {
    S.active = true; S.landscape = null; S.test = test === true; S.me = 0;
    BR.showScreen('stairs');
    newGame(); showReady();
    BD.loadCries();
    BD.refresh().then(onConfig); // 拿最新的後台設定和排行榜
  }
  function onConfig() { // 還沒開始才換，不影響正在玩的這一局
    if (!S.active || S.net || S.phase !== 'ready' || !$('st-panel').querySelector('[data-st=avatar]')) return;
    newGame(); showReady();
  }
  function leave() { stop(); if (S.net) { S.net = false; NET.leave(); } emoPads(false); S.active = false; S.phase = 'ready'; BR.backToHall(); }
  function onAvatarChange() {
    if (!S.active) return;
    if (S.net) { NET.updateMe(); return; }
    if (S.phase === 'ready') { newGame(); showReady(); }
  }

  /* ---------- 跟家人玩：房間清單、等待房間、遊戲中、結果 ---------- */
  function showRooms() {
    S.phase = 'ready'; S.page = 'rooms';
    var list = NET.rooms();
    showPanel('<h2>多人遊玩</h2><p>2～4 個人，同一張地圖互推，活到最後的人贏。</p><div class="st-rooms">' +
      (list.length ? list.map(function (r) {
        var full = r.humans >= 4;
        return '<div><span><b>' + BR.esc(r.name) + '</b>' + r.humans + ' 人・' + (r.playing ? '遊戲中，可以先看' : '等人加入') + '</span>' +
          '<button data-st="join" data-room="' + BR.esc(r.roomId) + '"' + (full ? ' disabled' : '') + '>' + (full ? '滿了' : r.playing ? '進去看' : '加入') + '</button></div>';
      }).join('') : '<p>現在沒有房間，開一間等家人進來吧。</p>') + '</div>' +
      '<button class="btn btn-mint" data-st="create">開新房間</button><div class="st-sub"><button data-st="ready">返回</button></div>');
  }
  function onRooms() {
    var n = NET.rooms().length, el = $('hall-stairs-meta');
    if (el) el.textContent = n ? n + ' 間房間・可以加入' : '';
    if (!S.active || S.net || S.page !== 'rooms') return;
    var sig = JSON.stringify(NET.rooms().map(function (r) { return [r.roomId, r.name, r.humans, r.playing]; }));
    if (sig !== S.roomSig) { S.roomSig = sig; showRooms(); }
  }
  function startNet() { S.net = true; S.page = 'room'; S.round = 0; S.test = false; }
  function seatsHTML() {
    var st = NET.state, html = '';
    for (var i = 0; i < 4; i++) {
      var s = st.seats[i];
      html += s ? '<div class="' + (s.on ? '' : 'off') + '">' + BR.avatarSVG(s.avatar, 44) + '<span>' + BR.esc(s.name) + '</span><small>' +
        (s.id === st.hostId ? '房主' : s.on ? '準備好了' : '斷線') + '</small></div>' : '<div class="empty"><span>空位</span></div>';
    }
    return '<div class="st-seats">' + html + '</div>';
  }
  function startHTML(text) {
    var st = NET.state, n = st.seats.filter(function (s) { return s.on; }).length;
    if (st.gone) return '<p>房主不見了，這個房間不能再玩了。</p>';
    if (!NET.isHost()) return (st.joined ? '<p>速度：<b>' + E.SPEED_LABELS[st.speed] + '</b>（房主選的）</p>' : '') + '<p class="st-wait">' + (st.lost ? BR.lostText(st.lost) : st.result && st.result.local ? '等房主回來…' : st.joined ? '等房主按開始' : '正在進房間…') + '</p>';
    return speedHTML(st.speed) + '<button class="btn btn-pink" data-st="net-start"' + (n < 2 ? ' disabled' : '') + '>' + (n < 2 ? '等家人進來' : text + '（' + n + ' 人）') + '</button>';
  }
  var ROOM_SUB = '<div class="st-voice"></div><div class="st-sub"><button data-st="avatar">換人物</button><button data-st="hall">離開房間</button></div>';
  function showRoom() {
    showPanel('<h2>' + BR.esc(NET.state.roomName) + '</h2>' + seatsHTML() + startHTML('開始遊戲') + ROOM_SUB);
  }
  function showNetOver() {
    var st = NET.state, r = st.result, win = st.who[r.winner], first = S.phase !== 'over' || S.overRound !== st.round;
    S.phase = 'over'; S.overRound = st.round;
    showPanel('<h2>' + (win ? '🏆 ' + BR.esc(win.name) + ' 贏了！' : '這局提早結束') + '</h2>' +
      (win ? '' : '<p>房主斷線了，不算誰贏，層數照記。</p>') + '<div class="st-rank">' + r.rank.map(function (i, k) {
        var w = st.who[i];
        return '<div' + (i === st.me ? ' class="me"' : '') + '><i>' + (k + 1) + '</i>' + BR.avatarSVG(w.avatar, 30) + '<span>' + BR.esc(w.name) + '</span><b>' + r.floors[i] + ' 層</b></div>';
      }).join('') + '</div>' + waitingHTML() + startHTML('再玩一局') + ROOM_SUB);
    if (first) S.timer = setTimeout(function () { if (S.net && S.phase === 'over') BR.sfx(win && r.winner === st.me ? 'st-record' : 'st-over'); }, 1300);
  }
  /* 結束後才進來、下一局一起玩的人 */
  function waitingHTML() {
    var st = NET.state, more = st.seats.filter(function (s) { return s.on && !st.who.some(function (w) { return w.id === s.id; }); });
    return more.length ? '<p>下一局加入：' + more.map(function (s) { return BR.esc(s.name); }).join('、') + '</p>' : '';
  }
  /* 房間有變化時由 stairs-net.js 呼叫 */
  function onNet(why) {
    if (!S.active || !S.net) return;
    if (why === 'closed') { stop(); S.net = false; NET.leave(); emoPads(false); newGame(); showRooms(); return; }
    var st = NET.state;
    if (st.phase === 'playing') {
      if (S.phase === 'playing' && S.round === st.round) { if (S.game !== NET.game()) S.game = NET.game(); return; }
      stop(); S.round = st.round; S.me = st.me; S.who = st.who; S.game = NET.game(); S.phase = 'playing';
      S.count = -1; S.hudSig = ''; S.walk = 0; S.alive = S.who.length; S.last = performance.now();
      S.who.forEach(function (w) { look(w.avatar, function () { if (S.active) draw(); }); });
      $('stairs').classList.add('multi'); emoPads(S.me < 0);
      hidePanel(); hud(); resize();
      if (S.me < 0) big('先看他們玩', '下一局一起玩', 2500);
      S.raf = requestAnimationFrame(frame);
    } else if (st.phase === 'over') {
      if (S.phase === 'playing') { NET.tail().forEach(onEvent); stop(); emoPads(false); hud(); draw(); }
      showNetOver();
    } else { if (S.phase === 'playing') { stop(); emoPads(false); } S.phase = 'ready'; showRoom(); }
  }
  function netFrame(now) {
    var dt = Math.max(0, (now - S.last) / 1000); S.last = now; S.walk += Math.min(0.1, dt) * 16.8;
    var evs = NET.frame(dt, S.held.length ? S.held[S.held.length - 1].dir : 0);
    if (!S.net || S.phase !== 'playing') return;              // 這一格剛好結束，畫面已經換掉
    evs.forEach(onEvent);
    var t = NET.tick(), n = t === null ? 0 : t < 0 ? Math.ceil(-t / 45) : -2;
    if (n !== S.count && S.count !== -2) {
      if (n > 0) { big(n, S.me < 0 ? '先看他們玩' : '', 3000); BR.sfx('st-tick'); }
      else if (n === -2) { if (S.count > 0) { hideBig(); BR.sfx('st-go'); } }
      S.count = n;
    }
    var alive = S.game.players.filter(function (p) { return !p.dead; });
    if (alive.length === 1 && S.alive > 1 && S.count === -2 && alive[0].i === S.me) note('你贏了！繼續衝', 2600); // 他還在玩，不能擋畫面
    else if (alive.length === 1 && S.alive > 1 && S.count === -2) big(BR.esc(S.who[alive[0].i].name) + ' 贏了！', '繼續衝，看能到第幾層', 2600);
    if (S.count === -2) S.alive = Math.min(S.alive, alive.length);
    if (S.me >= 0) emoPads(S.game.players[S.me].dead);
    hud(); draw();
    S.raf = requestAnimationFrame(frame);
  }
  function netMenu() {
    if (S.phase !== 'playing') return;
    releaseAll();
    showPanel('<h2>選單</h2><p>遊戲還在進行，不會暫停喔。</p><button class="btn btn-pink" data-st="net-close">繼續玩</button>' +
      '<div class="st-voice"></div><div class="st-sub"><button data-st="music">音樂：' + (BR.state.musicOn ? '開' : '關') + '</button>' +
      '<button data-st="sfx">音效：' + (BR.state.sfxOn ? '開' : '關') + '</button></div>' +
      '<div class="st-sub"><button data-st="help">玩法說明</button><button data-st="hall">離開房間</button></div>');
  }
  function netAct(act, b) {
    if (act === 'rooms') { NET.rooms(); S.roomSig = ''; showRooms(); return true; }
    if (act === 'create') { startNet(); NET.create(); return true; }
    if (act === 'join') {
      var room = NET.rooms().filter(function (r) { return r.roomId === b.dataset.room; })[0];
      if (!room) { BR.toast('這個房間剛剛關掉了'); showRooms(); } else { startNet(); NET.join(room); }
      return true;
    }
    if (act === 'net-start') { NET.start(); return true; }
    if (act === 'net-close') { hidePanel(); return true; }
    return false;
  }
  /* 出局或觀看時，左右按鈕換成表情 */
  function emoPads(on) {
    if ($('stairs').classList.contains('watching') === on) return;
    $('stairs').classList.toggle('watching', on); $('st-emos').classList.toggle('hidden', !on);
    if (on) releaseAll();
    requestAnimationFrame(resize);
  }
  function showEmo(ev) {
    if (!NET.EMOS[ev.e]) return;
    var el = document.createElement('div'); el.className = 'st-emo';
    el.style.left = 12 + (ev.id * 37) % 60 + '%';
    el.innerHTML = '<b>' + NET.EMOS[ev.e] + '</b><span>' + BR.esc(ev.n) + '</span>';
    $('st-stage').appendChild(el); BR.sfx('chat');
    setTimeout(function () { el.remove(); }, 2300);
  }
  function bindNet() {
    $('st-emos').innerHTML = NET.EMOS.map(function (e, i) {
      return '<button data-emo="' + i + '" aria-label="' + ['加油', '哈哈', '好棒', '小心', '愛心', '搞怪'][i] + '">' + e + '</button>';
    }).join('');
    $('st-emos').addEventListener('click', function (e) { var b = e.target.closest('[data-emo]'); if (b) NET.emo(Number(b.dataset.emo)); });
    NET.state.onChange = onNet; NET.state.onRooms = onRooms;
    setInterval(onRooms, 4000);
  }

  /* ---------- 操作：只有左右按鈕和鍵盤，點遊戲畫面沒有反應 ---------- */
  function syncPads() {
    var dir = S.held.length ? S.held[S.held.length - 1].dir : 0;
    $('st-left').classList.toggle('down', dir < 0);
    $('st-right').classList.toggle('down', dir > 0);
  }
  function press(key, dir) { release(key); S.held.push({ key: key, dir: dir }); syncPads(); }
  function release(key) { S.held = S.held.filter(function (h) { return h.key !== key; }); syncPads(); }
  function releaseAll() { S.held = []; syncPads(); }
  function bindPad(id, dir) {
    var el = $(id);
    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
      press('p' + e.pointerId, dir);
    });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (ev) {
      el.addEventListener(ev, function (e) { release('p' + e.pointerId); });
    });
    // iPhone：長按不選字、連點不放大
    el.addEventListener('touchstart', function (e) { e.preventDefault(); }, { passive: false });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  }
  function bind() {
    bindPad('st-left', -1); bindPad('st-right', 1);
    $('btn-enter-stairs').addEventListener('click', function () { BR.ensureAudio(); BR.sfx('click'); open(); });
    $('btn-test-stairs').addEventListener('click', function () { BR.closeTestMenu(); BR.ensureAudio(); BR.sfx('click'); open(true); });
    $('st-menu').addEventListener('click', function () { BR.sfx('click'); menu(); });
    $('st-panel').addEventListener('click', function (e) {
      var b = e.target.closest('[data-st]'); if (!b) return;
      var act = b.dataset.st;
      if (act === 'avatar') { BR.openAvatarPicker(); return; }
      if (act === 'music') { BR.toggleMusic(); menu(); return; }
      if (act === 'sfx') { BR.toggleSfx(); menu(); return; }
      BR.ensureAudio(); BR.sfx('click');
      if (act === 'speed') { pickSpeed(b); return; }
      if (netAct(act, b)) return;
      if (act === 'start') { stop(); newGame(); countdown(3); }
      else if (act === 'resume') countdown(3);
      else if (act === 'ready') showReady();
      else if (act === 'menu') menu();
      else if (act === 'help') help();
      else if (act === 'hall') leave();
    });
    document.addEventListener('keydown', function (e) {
      if (!S.active || (S.phase !== 'playing' && S.phase !== 'count')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (!e.repeat) press(e.key, e.key === 'ArrowLeft' ? -1 : 1);
      } else if (e.key === 'Escape') { if (S.net) menu(); else pause(); }
    });
    document.addEventListener('keyup', function (e) { release(e.key); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) pause(); });
    window.addEventListener('blur', pause);
    window.addEventListener('resize', function () { requestAnimationFrame(resize); });
    if (window.ResizeObserver) new ResizeObserver(function () { resize(); }).observe($('st-stage'));
  }
  bind(); bindNet();
  window.Stairs = { open: open, joinRoom: function (id) { open(); netAct('join', { dataset: { room: id } }); }, back: function () { open(); netAct('create'); }, pause: pause, onAvatarChange: onAvatarChange, onConfig: onConfig, paintSnap: paintSnap,
    debug: function () { return S; } };
})();
