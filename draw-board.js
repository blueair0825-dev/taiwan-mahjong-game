/* 傳情畫意 draw-board.js — 存每一局的本子、排行榜那一頁、畫廊。做法和 sketch-board.js 一樣，兩邊都有的毛病要一起改
   雲端和 leaderboard.js 同一個，另外放在 /leaderboard/draw：games 是題目、猜的字、有沒有猜中（小），pics 是圖（大，看到才下載）。
   整局翻完由房主存一次；沒網路先留在手機，之後補送。資料檢查和排名在 draw-engine.js；畫圖、重播借用 sketch.js 的 */
(function () {
  'use strict';
  var E = window.DrawEngine, NET = window.DrawNet, INK = window.SketchGame, BR = window.__drawBridge, LB = window.MJLeaderboard;
  if (!E || !NET || !INK || !BR || !LB) return;
  var QUEUE = 'catmj-draw-queue', CACHE = 'catmj-draw-games', PAGE = 6, PICS = 24;
  var G = { open: false, view: 'list', stack: [], more: 1 }, games = read(CACHE), queue = read(QUEUE), pics = {}, loading = {}, sending = null, state = '';
  function $(id) { return document.getElementById(id); }
  function esc(t) { return BR.esc(t); }
  function read(k) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } // 手機空間滿了：先留在記憶體
  function cloud(path, method, body) {
    var o = { method: method || 'GET' }; if (body !== undefined) { o.headers = { 'Content-Type': 'application/json' }; o.body = JSON.stringify(body); }
    return LB.lbFetchJSON(LB.LB_URL + '/leaderboard/draw/' + path + '.json', o);
  }

  /* ---------- 存 ---------- */
  function save(g, who) {
    var rec = E.record(g, who, Date.now()); if (!rec) return; // 大家都沒畫就不存
    var id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), p = {};
    g.pages.forEach(function (book, b) { book.forEach(function (x, s) { if (x && x.d) { p['p' + b + '-' + s] = x.d; pics[id + '/' + b + '-' + s] = x.d; } }); });
    queue[id] = { game: rec, pics: p }; write(QUEUE, queue); flush();
  }
  /* 圖先送、成績最後送：看得到成績就一定有圖。一張一張送，慢的網路才不會逾時。送成功一張就記下來，關掉再開不用整局重送 */
  function flush() {
    if (sending) return sending;
    var chain = Promise.resolve();
    Object.keys(queue).forEach(function (id) {
      var q = queue[id]; if (!q || !q.game) { delete queue[id]; return; }
      Object.keys(q.pics || {}).forEach(function (k) { chain = chain.then(function () { return cloud('pics/' + id + '/' + k, 'PUT', q.pics[k]).then(function () { delete q.pics[k]; write(QUEUE, queue); }); }); });
      chain = chain.then(function () { return cloud('games/' + id, 'PUT', q.game); }).then(function () { games[id] = q.game; delete queue[id]; write(QUEUE, queue); write(CACHE, games); });
    });
    sending = chain.then(function () { sending = null; return true; }, function () { sending = null; return false; });
    return sending;
  }
  function refresh(then) {
    state = 'wait';
    return flush().then(function () { return cloud('games'); }).then(function (d) { games = d && typeof d === 'object' ? d : {}; write(CACHE, games); state = ''; }, function () { state = 'off'; }).then(function () { if (then) then(); });
  }
  function list() { // 新的在前面
    var all = {}, k; for (k in games) all[k] = games[k]; for (k in queue) all[k] = queue[k].game;
    return Object.keys(all).map(function (id) { var g = E.normGame(all[id]); if (g) g.id = id; return g; }).filter(Boolean).sort(function (a, b) { return b.ts - a.ts; });
  }

  /* ---------- 排行榜那一頁（畫面外框在 leaderboard.js） ---------- */
  function rate(a, b) { return b ? Math.round(a / b * 100) + '%' : '－'; }
  function face(r, size) { return BR.avatarSVG(r.name === LB.lbMyName() ? BR.state.avatarId : r.avatar, size, r.name); }
  function empty() { return '<div class="lb-empty">' + (state === 'wait' ? '下載中…' : state === 'off' ? '現在連不上，等一下再看' : '還沒有紀錄<br>玩完一整局就會記在這裡') + '</div>'; }
  function listHTML(myName) {
    var rows = E.standings(list()); if (!rows.length) return empty();
    return rows.map(function (r) {
      return '<button class="lb-row' + (r.name === myName ? ' me' : '') + '" data-lb-draw="' + esc(r.name) + '"><span class="lb-rank">' + r.rank + '</span><span class="lb-avatar">' + face(r, 52) + '</span>' +
        '<span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + esc(r.name) + '</span>' + (r.name === myName ? '<span class="lb-you">你</span>' : '') + '</span>' +
        '<span class="lb-wl">玩過 ' + r.games + ' 局・猜中 ' + rate(r.hits, r.tries) + '・圖被猜中 ' + rate(r.got, r.asked) + '</span></span><span class="lb-pts"><b>' + r.pts + '</b><span>分</span></span></button>';
    }).join('');
  }

  /* ---------- 畫廊：list 一局一局、book 一整本、person 某個人畫的、pic 放大 ---------- */
  function day(ts) { var d = new Date(ts); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); }
  function cv(g, b, s, size) { return '<canvas width="' + size + '" height="' + size + '" data-g="' + esc(g.id) + '" data-p="' + b + '-' + s + '"></canvas>'; }
  function said(bk) { var l = bk.pages.filter(function (p) { return p.k === 't'; }); return l.length ? l[l.length - 1].t : '？'; } // 這本最後變成什麼
  function cover(g, b) {
    var bk = g.books[b], s = -1; bk.pages.some(function (p, i) { if (p.k === 'd') s = i; return p.k === 'd'; });
    return '<button type="button" class="sk-thumb dw-cover" data-a="book" data-id="' + esc(g.id) + '" data-b="' + b + '"><span class="sk-pic">' + (s >= 0 ? cv(g, b, s, 240) : '<i>沒有圖</i>') + '</span><b>' + esc(bk.w) + '</b><em>↓</em><b class="end">' + esc(said(bk)) + '</b><small>' + esc(g.players[b].name) + ' 的本子</small></button>';
  }
  function bookHTML(g) {
    var bk = g.books[G.b], h = '<p class="sk-day">' + day(g.ts) + '・第 ' + (G.b + 1) + '／' + g.books.length + ' 本</p><div class="dw-page word"><small>題目是</small><b>' + esc(bk.w) + '</b></div>';
    bk.pages.forEach(function (p, s) {
      var who = esc(g.players[p.by].name);
      h += '<p class="dw-arrow">▼</p>' + (p.k === 'd' ? '<button type="button" class="dw-page pic" data-a="pic" data-id="' + esc(g.id) + '" data-p="' + G.b + '-' + s + '"><small><u>' + who + '</u> 畫「' + esc(p.task) + '」</small><span class="sk-big">' + cv(g, G.b, s, 480) + '</span><small>點圖可以放大、看他怎麼畫的</small></button>'
        : p.k === 't' ? '<div class="dw-page ' + (p.ok ? 'yes' : '') + '"><small><u>' + who + '</u> 猜</small><b>' + esc(p.t) + '</b>' + (p.from >= 0 ? '<small>' + (p.ok ? '⭕ 猜對了，兩人各 +1 分' : '❌ 沒猜對') + '</small>' : '<small>沒有圖，用編的</small>') + '</div>'
        : '<div class="dw-page none"><small><u>' + who + '</u> ' + (s % 2 ? '沒有猜' : '沒畫到') + ' 😅</small></div>');
    });
    return h + '<div class="dw-turn"><button type="button" class="sk-more" data-a="turn" data-d="-1"' + (G.b ? '' : ' disabled') + '>◀ 上一本</button><button type="button" class="sk-more" data-a="turn" data-d="1"' + (G.b < g.books.length - 1 ? '' : ' disabled') + '>下一本 ▶</button></div>';
  }
  function picHTML(g, b, s) {
    var bk = g.books[b], p = bk.pages[s], h = '<p class="sk-day">' + day(g.ts) + '</p><div class="sk-big">' + cv(g, b, s, 700) + '</div><button type="button" class="sk-more" data-a="play">▶ 看他怎麼畫的</button><p class="sk-ans">他要畫的是「<b>' + esc(p.task) + '</b>」';
    bk.pages.forEach(function (x) { if (x.k === 't' && x.from === s) h += '<br>' + esc(g.players[x.by].name) + ' 猜「<b>' + esc(x.t) + '</b>」' + (x.ok ? '⭕' : '❌'); });
    return h + '</p><button type="button" class="sk-more" data-a="book" data-id="' + esc(g.id) + '" data-b="' + b + '">📖 看這一整本</button>';
  }
  function render() {
    var all = list(), h = '', title = '🎨 傳情畫意畫廊', g = G.id && all.filter(function (x) { return x.id === G.id; })[0];
    if (G.view === 'book') {
      if (!g || !g.books[G.b]) { back(); return; } title = g.players[G.b].name + ' 的本子'; h = bookHTML(g);
    } else if (G.view === 'pic') {
      var k = String(G.p).split('-').map(Number), pg = g && g.books[k[0]] && g.books[k[0]].pages[k[1]]; if (!pg || pg.k !== 'd') { back(); return; }
      title = g.players[pg.by].name + ' 畫的'; h = picHTML(g, k[0], k[1]);
    } else if (G.view === 'person') {
      var r = E.standings(all).filter(function (x) { return x.name === G.name; })[0], mine = []; title = G.name;
      all.forEach(function (x) { x.books.forEach(function (bk, b) { bk.pages.forEach(function (p, s) { if (p.k === 'd' && x.players[p.by].name === G.name) mine.push([x, b, s, p]); }); }); });
      if (r) h = '<div class="sk-hero"><span class="lb-avatar">' + face(r, 64) + '</span><div><b>' + r.pts + ' 分・第 ' + r.rank + ' 名</b><small>玩過 ' + r.games + ' 局・猜 ' + r.tries + ' 次中 ' + r.hits + ' 次</small><small>他的圖被猜 ' + r.asked + ' 次中 ' + r.got + ' 次</small></div></div>';
      h += mine.length ? '<div class="sk-grid">' + mine.slice(0, G.more * PICS).map(function (x) { return '<button type="button" class="sk-thumb" data-a="pic" data-id="' + esc(x[0].id) + '" data-p="' + x[1] + '-' + x[2] + '"><span class="sk-pic">' + cv(x[0], x[1], x[2], 240) + '</span><b>' + esc(x[3].task) + '</b><small>' + day(x[0].ts) + '</small></button>'; }).join('') + '</div>' : r ? '<div class="lb-empty">還沒有圖</div>' : empty();
      if (mine.length > G.more * PICS) h += more();
    } else {
      h = all.length ? all.slice(0, G.more * PAGE).map(function (x) {
        return '<div class="sk-game"><h3>' + day(x.ts) + '<small>' + x.players.map(function (p, i) { return { t: p.name + ' ' + x.score[i], n: x.score[i] }; }).sort(function (a, b) { return b.n - a.n; }).map(function (y) { return esc(y.t); }).join('・') + '</small></h3><div class="sk-grid">' + x.books.map(function (_, b) { return cover(x, b); }).join('') + '</div></div>';
      }).join('') + (all.length > G.more * PAGE ? more() : '') : empty();
    }
    $('dw-g-title').textContent = title; $('dw-g-back').textContent = G.stack.length ? '← 返回' : '✕ 關閉'; $('dw-g-body').innerHTML = h; watch();
  }
  function more() { return '<button type="button" class="sk-more" data-a="more">看更早的</button>'; }
  /* 捲到看得見才下載圖 */
  var eye = window.IntersectionObserver ? new IntersectionObserver(function (l) { l.forEach(function (x) { if (x.isIntersecting) { eye.unobserve(x.target); fill(x.target); } }); }, { rootMargin: '200px' }) : null;
  function watch() {
    if (eye) eye.disconnect();
    [].forEach.call($('dw-g-body').querySelectorAll('canvas'), function (c) { INK.paint(c, []); if (eye) eye.observe(c); else fill(c); });
  }
  function fill(c) {
    var key = c.dataset.g + '/' + c.dataset.p;
    load(c.dataset.g, c.dataset.p).then(function () { if (c.isConnected && !c._play) INK.paint(c, pics[key]); }, function () { if (c.isConnected) c.parentNode.classList.add('fail'); });
  }
  function load(id, p) {
    var key = id + '/' + p, q = queue[id] && queue[id].pics && queue[id].pics['p' + p]; if (q && !pics[key]) pics[key] = q;
    if (pics[key]) return Promise.resolve();
    return loading[key] || (loading[key] = cloud('pics/' + encodeURIComponent(id) + '/p' + p).then(function (d) { delete loading[key]; if (!E.goodInk(d)) throw new Error('壞圖'); pics[key] = d; }, function (e) { delete loading[key]; throw e; }));
  }
  function copy(p) { G.view = p.view; G.name = p.name; G.id = p.id; G.b = p.b; G.p = p.p; G.more = p.more || 1; render(); $('dw-g-body').scrollTop = p.top || 0; }
  function go(v) { G.stack.push({ view: G.view, name: G.name, id: G.id, b: G.b, p: G.p, more: G.more, top: $('dw-g-body').scrollTop }); copy(v); } // 進下一層，記住捲到哪
  function back() { var p = G.stack.pop(); if (p) copy(p); else close(); }
  function close() { G.open = false; if (eye) eye.disconnect(); $('dw-gallery').classList.add('hidden'); $('dw-g-body').innerHTML = ''; }
  function openGallery(name) {
    G.open = true; G.stack = []; state = 'wait'; $('dw-gallery').classList.remove('hidden'); copy({ view: name ? 'person' : 'list', name: name });
    refresh(function () { if (G.open && (G.view === 'list' || G.view === 'person')) { var t = $('dw-g-body').scrollTop; render(); $('dw-g-body').scrollTop = t; } });
  }
  $('dw-gallery').addEventListener('click', function (e) {
    var b = e.target.closest('button'), a; if (e.target === $('dw-gallery')) { close(); return; } if (!b) return;
    BR.ensureAudio(); BR.sfx('click'); a = b.dataset.a;
    if (b.id === 'dw-g-back') back();
    else if (a === 'more') { G.more++; var t = $('dw-g-body').scrollTop; render(); $('dw-g-body').scrollTop = t; }
    else if (a === 'play') { var key = G.id + '/' + G.p, c = document.querySelector('#dw-g-body .sk-big canvas'); load(G.id, G.p).then(function () { if (c.isConnected) INK.play(c, pics[key]); }, function () { BR.toast('圖載不到，等一下再試'); }); }
    else if (a === 'turn') { G.b += Number(b.dataset.d); render(); $('dw-g-body').scrollTop = 0; }
    else if (a === 'book') go({ view: 'book', id: b.dataset.id, b: Number(b.dataset.b) });
    else if (a === 'pic') go({ view: 'pic', id: b.dataset.id, p: b.dataset.p });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && G.open) back(); });
  window.addEventListener('online', function () { flush(); });
  if (Object.keys(queue).length) setTimeout(flush, 4000);
  NET.state.onOver = save;
  window.DrawBoard = { listHTML: listHTML, refresh: refresh, open: openGallery, close: close, debug: function () { return { games: games, queue: queue, G: G }; } };
})();
