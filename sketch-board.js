/* 超級猜一猜 sketch-board.js — 存成績和圖、排行榜那一頁、畫廊
   雲端和 leaderboard.js 同一個，另外放在 /leaderboard/sketch：games 是題目、答案、分數（小），pics 是圖（大，看到才下載），words 是家人自己寫的題目。
   整局看完由房主存一次；沒網路先留在手機，之後補送。資料檢查和排名在 sketch-engine.js */
(function () {
  'use strict';
  var E = window.SketchEngine, NET = window.SketchNet, GAME = window.SketchGame, BR = window.__sketchBridge, LB = window.MJLeaderboard;
  if (!E || !NET || !GAME || !BR || !LB) return;
  var QUEUE = 'catmj-sketch-queue', CACHE = 'catmj-sketch-games', WORDS = 'catmj-sketch-words', PAGE = 6, PICS = 24;
  var G = { open: false, view: 'list', stack: [], more: 1, sure: 0 }, games = read(CACHE), queue = read(QUEUE), own = read(WORDS), pics = {}, loading = {}, sending = null, state = '';
  function $(id) { return document.getElementById(id); }
  function esc(t) { return BR.esc(t); }
  function read(k) { try { var v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } // 手機空間滿了：先留在記憶體
  function cloud(path, method, body) {
    var o = { method: method || 'GET' }; if (body !== undefined) { o.headers = { 'Content-Type': 'application/json' }; o.body = JSON.stringify(body); }
    return LB.lbFetchJSON(LB.LB_URL + '/leaderboard/sketch/' + path + '.json', o);
  }

  /* ---------- 存 ---------- */
  function save(g, who) {
    var rec = E.record(g, who, Date.now()); if (!rec) return; // 大家都沒畫就不存
    var id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), p = {};
    g.pages.forEach(function (x, i) { if (x[0] && x[0].d) { p['p' + i] = x[0].d; pics[id + '/' + i] = x[0].d; } });
    queue[id] = { game: rec, pics: p }; write(QUEUE, queue); flush();
  }
  /* 圖先送、成績最後送：看得到成績就一定有圖。一張一張送，慢的網路才不會逾時 */
  function flush() {
    if (sending) return sending;
    var chain = Promise.resolve();
    Object.keys(queue).forEach(function (id) {
      var q = queue[id]; if (!q || !q.game) { delete queue[id]; return; }
      Object.keys(q.pics || {}).forEach(function (k) { chain = chain.then(function () { return cloud('pics/' + id + '/' + k, 'PUT', q.pics[k]).then(function () { delete q.pics[k]; }); }); });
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

  /* ---------- 我們家的題目 ---------- */
  function words() { return E.normWords(own); }
  function loadWords(then) { cloud('words').then(function (d) { own = d && typeof d === 'object' ? d : {}; write(WORDS, own); }, function () {}).then(function () { if (then) then(); }); }
  function addWord(t, then) {
    var id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), x = { t: t, ts: Date.now() };
    cloud('words/' + id, 'PUT', x).then(function () { own[id] = x; write(WORDS, own); return true; }, function () { return false; }).then(then);
  }
  function delWord(id, then) { cloud('words/' + encodeURIComponent(id), 'DELETE').then(function () { delete own[id]; write(WORDS, own); return true; }, function () { return false; }).then(then); }

  /* ---------- 排行榜那一頁（畫面外框在 leaderboard.js） ---------- */
  function rate(a, b) { return b ? Math.round(a / b * 100) + '%' : '－'; }
  function face(r, size) { return BR.avatarSVG(r.name === LB.lbMyName() ? BR.state.avatarId : r.avatar, size, r.name); }
  function empty() { return '<div class="lb-empty">' + (state === 'wait' ? '下載中…' : state === 'off' ? '現在連不上，等一下再看' : '還沒有紀錄<br>玩完一整局就會記在這裡') + '</div>'; }
  function listHTML(myName) {
    var rows = E.standings(list()); if (!rows.length) return empty();
    return rows.map(function (r) {
      return '<button class="lb-row' + (r.name === myName ? ' me' : '') + '" data-lb-sketch="' + esc(r.name) + '"><span class="lb-rank">' + r.rank + '</span><span class="lb-avatar">' + face(r, 52) + '</span>' +
        '<span class="lb-mid"><span class="lb-nameline"><span class="lb-name">' + esc(r.name) + '</span>' + (r.name === myName ? '<span class="lb-you">你</span>' : '') + '</span>' +
        '<span class="lb-wl">玩過 ' + r.games + ' 局・猜中 ' + rate(r.hits, r.tries) + (r.fun ? '・🏅' + r.fun : '') + '</span></span><span class="lb-pts"><b>' + r.pts + '</b><span>分</span></span></button>';
    }).join('');
  }

  /* ---------- 畫廊 ---------- */
  function day(ts) { var d = new Date(ts); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); }
  function thumb(g, i, sub) {
    var it = g.items[i]; return '<button type="button" class="sk-thumb" data-g="' + esc(g.id) + '" data-i="' + i + '"><span class="sk-pic">' + (it.pic ? '<canvas width="240" height="240"></canvas>' : '<i>沒有圖</i>') + '</span><b>' + (it.best ? '🏅 ' : '') + esc(it.w) + '</b><small>' + esc(sub) + '</small></button>';
  }
  function render() {
    var all = list(), h = '', title = '🎨 畫廊';
    if (G.view === 'pic') {
      var g = all.filter(function (x) { return x.id === G.id; })[0], it = g && g.items[G.i]; if (!it) { back(); return; }
      var who = g.players[G.i], hit = it.m.reduce(function (a, b) { return a + b; }, 0); title = who.name + ' 畫的';
      h = '<p class="sk-day">' + day(g.ts) + '</p><div class="sk-big">' + (it.pic ? '<canvas width="700" height="700" data-g="' + esc(g.id) + '" data-i="' + G.i + '"></canvas>' : '<i>沒有圖</i>') + '</div>' + (it.pic ? '<button type="button" class="sk-more" data-a="play">▶ 看他怎麼畫的</button>' : '') + '<p class="sk-ans">題目是「<b>' + esc(it.w) + '</b>」<br>' + (GAME.artistText(who.name, it.g, it.m) || hit + ' 個人猜中') + (it.best ? '<br>🏅 最好笑獎（' + it.v + ' 票）' : '') + '</p><div class="sk-list">' +
        g.players.map(function (p, k) { var t = it.g[k], ok = it.m[k]; return k === G.i ? '' : '<div class="' + (ok ? 'yes' : t ? '' : 'none') + '"><span><small>' + esc(p.name) + '</small><b>' + (t ? esc(t) : '沒有猜') + '</b></span>' + (t ? '<i>' + (ok ? '⭕' : '❌') + '<small>' + (ok ? '+1 分' : '沒中') + '</small></i>' : '') + '</div>'; }).join('') + '</div>' +
        (it.pic && who.name === LB.lbMyName() ? '<button type="button" class="sk-del" data-a="del">' + (G.sure ? '刪了救不回來，再按一次就刪' : '刪掉我這張圖') + '</button>' : '');
    } else if (G.view === 'person') {
      var r = E.standings(all).filter(function (x) { return x.name === G.name; })[0], mine = []; title = G.name;
      all.forEach(function (g) { g.players.forEach(function (p, i) { if (p.name === G.name && g.items[i].pic) mine.push([g, i]); }); });
      if (r) h = '<div class="sk-hero"><span class="lb-avatar">' + face(r, 64) + '</span><div><b>' + r.pts + ' 分・第 ' + r.rank + ' 名</b><small>玩過 ' + r.games + ' 局・猜 ' + r.tries + ' 次中 ' + r.hits + ' 次</small><small>他的圖被猜中 ' + r.got + ' 次（' + rate(r.got, r.asked) + '）' + (r.fun ? '・🏅 最好笑獎 ' + r.fun + ' 次' : '') + '</small></div></div>';
      h += mine.length ? '<div class="sk-grid">' + mine.slice(0, G.more * PICS).map(function (x) { return thumb(x[0], x[1], day(x[0].ts)); }).join('') + '</div>' : r ? '<div class="lb-empty">還沒有圖</div>' : empty();
      if (mine.length > G.more * PICS) h += more();
    } else {
      h = all.length ? all.slice(0, G.more * PAGE).map(function (g) {
        return '<div class="sk-game"><h3>' + day(g.ts) + '<small>' + g.players.map(function (p, i) { return { t: p.name + ' ' + g.score[i], n: g.score[i] }; }).sort(function (a, b) { return b.n - a.n; }).map(function (x) { return esc(x.t); }).join('・') + '</small></h3><div class="sk-grid">' + g.players.map(function (p, i) { return thumb(g, i, p.name); }).join('') + '</div></div>';
      }).join('') + (all.length > G.more * PAGE ? more() : '') : empty();
    }
    $('sk-g-title').textContent = title; $('sk-g-back').textContent = G.stack.length ? '← 返回' : '✕ 關閉'; $('sk-g-body').innerHTML = h; watch();
  }
  function more() { return '<button type="button" class="sk-more" data-a="more">看更早的</button>'; }
  /* 捲到看得見才下載圖 */
  var eye = window.IntersectionObserver ? new IntersectionObserver(function (l) { l.forEach(function (x) { if (x.isIntersecting) { eye.unobserve(x.target); fill(x.target); } }); }, { rootMargin: '200px' }) : null;
  function watch() {
    if (eye) eye.disconnect();
    [].forEach.call($('sk-g-body').querySelectorAll('canvas'), function (c) { GAME.paint(c, []); if (eye) eye.observe(c); else fill(c); });
  }
  function fill(c) {
    var b = c.closest('[data-g]'), key = b.dataset.g + '/' + b.dataset.i;
    load(b.dataset.g, b.dataset.i).then(function () { if (c.isConnected) GAME.paint(c, pics[key]); }, function () { if (c.isConnected) c.parentNode.classList.add('fail'); });
  }
  function load(id, i) {
    var key = id + '/' + i, q = queue[id] && queue[id].pics && queue[id].pics['p' + i]; if (q && !pics[key]) pics[key] = q;
    if (pics[key]) return Promise.resolve();
    return loading[key] || (loading[key] = cloud('pics/' + encodeURIComponent(id) + '/p' + i).then(function (d) { delete loading[key]; if (!E.goodInk(d)) throw new Error('壞圖'); pics[key] = d; }, function (e) { delete loading[key]; throw e; }));
  }
  function go(v) { // 進下一層，記住捲到哪
    G.stack.push({ view: G.view, name: G.name, id: G.id, i: G.i, more: G.more, top: $('sk-g-body').scrollTop });
    G.view = v.view; G.name = v.name; G.id = v.id; G.i = v.i; G.more = 1; G.sure = 0; render(); $('sk-g-body').scrollTop = 0;
  }
  function back() {
    var p = G.stack.pop(); G.sure = 0; if (!p) { close(); return; }
    G.view = p.view; G.name = p.name; G.id = p.id; G.i = p.i; G.more = p.more; render(); $('sk-g-body').scrollTop = p.top;
  }
  function close() { G.open = false; if (eye) eye.disconnect(); $('sk-gallery').classList.add('hidden'); $('sk-g-body').innerHTML = ''; }
  function openGallery(name) {
    G.open = true; G.stack = []; G.view = name ? 'person' : 'list'; G.name = name; G.more = 1; G.sure = 0;
    $('sk-gallery').classList.remove('hidden'); state = 'wait'; render(); $('sk-g-body').scrollTop = 0;
    refresh(function () { if (G.open && G.view !== 'pic') { var t = $('sk-g-body').scrollTop; render(); $('sk-g-body').scrollTop = t; } });
  }
  function del() {
    if (!G.sure) { G.sure = 1; render(); $('sk-g-body').scrollTop = 1e6; return; }
    var id = G.id, i = G.i, at = 'games/' + id + '/items/' + i + '/pic'; G.sure = 0;
    if (queue[id]) { BR.toast('這一局還在上傳，等一下再刪'); flush(); return; }
    cloud('pics/' + id + '/p' + i, 'DELETE').then(function () { return cloud(at, 'PUT', 0); }).then(function () {
      delete pics[id + '/' + i]; if (games[id] && games[id].items && games[id].items[i]) games[id].items[i].pic = 0; write(CACHE, games);
      BR.toast('刪掉了，分數還在'); if (G.open && G.view === 'pic' && G.id === id) back();
    }, function () { BR.toast('連不上，沒有刪成功，等一下再試'); if (G.open) render(); });
  }
  $('sk-gallery').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (e.target === $('sk-gallery')) { close(); return; } if (!b) return;
    BR.ensureAudio(); BR.sfx('click');
    if (b.id === 'sk-g-back') back();
    else if (b.dataset.a === 'more') { G.more++; var t = $('sk-g-body').scrollTop; render(); $('sk-g-body').scrollTop = t; }
    else if (b.dataset.a === 'del') del();
    else if (b.dataset.a === 'play') { var key = G.id + '/' + G.i, c = document.querySelector('.sk-big canvas'); load(G.id, G.i).then(function () { if (c.isConnected) GAME.play(c, pics[key]); }, function () { BR.toast('圖載不到，等一下再試'); }); }
    else if (b.dataset.g) go({ view: 'pic', id: b.dataset.g, i: Number(b.dataset.i) });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && G.open) back(); });
  window.addEventListener('online', function () { flush(); });
  if (Object.keys(queue).length) setTimeout(flush, 4000);
  NET.state.onOver = save;
  window.SketchBoard = { words: words, loadWords: loadWords, addWord: addWord, delWord: delWord, listHTML: listHTML, refresh: refresh, open: openGallery, close: close, debug: function () { return { setWords: function (w) { own = w; },  games: games, queue: queue, G: G }; } };
})();
