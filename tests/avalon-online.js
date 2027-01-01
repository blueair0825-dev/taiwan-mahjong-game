#!/usr/bin/env node
/* 阿瓦隆實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕挑人、投票、出任務、刺殺。
   用法：node tests/avalon-online.js [all｜solo（自己加電腦）｜5～8（幾個真人）｜drop（自動重連、斷線提示、螢幕不關）｜trouble（斷線、重新整理、離開）｜lossy（掉訊息）｜view0～view3（各種螢幕）]
   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), E = require('../avalon-engine.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
var http = require('http'), DB = {}, down = false, fb = http.createServer(function (q, r) {
  var b = '', cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  q.on('data', function (d) { b += d; }).on('end', function () {
    if (q.method === 'OPTIONS') { r.writeHead(200, cors); r.end(); return; } if (down) { r.writeHead(503, cors); r.end(); return; }
    var p = decodeURIComponent(q.url.split('?')[0]).replace(/^\/|\.json$/g, '').split('/'), o = DB, k;
    if (q.method === 'GET') { p.forEach(function (x) { o = o == null ? null : o[x]; }); r.writeHead(200, cors); r.end(JSON.stringify(o == null ? null : o)); return; }
    for (k = 0; k < p.length - 1; k++) o = o[p[k]] = o[p[k]] || {}; if (q.method === 'DELETE') delete o[p[k]]; else o[p[k]] = JSON.parse(b); r.writeHead(200, cors); r.end(b || 'null');
  });
});
function games() { var g = DB.leaderboard && DB.leaderboard.avalon && DB.leaderboard.avalon.games || {}; return Object.keys(g).map(function (k) { return g[k]; }); }
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper(port) {
  var f0 = window.fetch; window.fetch = function (u, o) { return f0.call(window, String(u).replace(/^https:\/\/[^\/]*firebasedatabase\.app/, 'http://127.0.0.1:' + port), o); };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__deaf = 0; window.__subs = 0; window.__cuts = 0; window.__wake = [];
  if (window.__noWake) Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
  else Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: function () { var h = [], l = { addEventListener: function (k, f) { h.push(f); }, release: function () { __wake.push('放'); h.forEach(function (f) { f(); }); } }; window.__lock = l; __wake.push('要'); return Promise.resolve(l); } } });
  window.__pub = []; window.__loss = 0; window.__leak = [];
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish, on = c.on, sub = c.subscribe;
    /* __deaf：房間的消息都收不到，大廳的正常。1 重新登記就好，2 要整條重連才好 */
    c.on = function (k, f) { return on.call(c, k, k === 'message' ? function (t) { if (window.__deaf && /\/(guest|tohost)/.test(t)) return; return f.apply(this, arguments); } : f); };
    c.subscribe = function (t) { if (window.__deaf === 1 && /\/guest\//.test(t)) window.__deaf = 0; __subs++; return sub.apply(c, arguments); };
    c.stream = { destroy: function () { __cuts++; if (window.__deaf === 2) window.__deaf = 0; c.drop(); setTimeout(function () { c.go(); }, 2000); } };
    c.publish = function (t, m) {
      __pub.push([Date.now(), String(m).length]); var o = JSON.parse(m), S = AvalonNet.state;
      if (o.game === 'avalon' && S.g) {
        if (o.type === 'view' && o.v.g) { var g = o.v.g; if (g.phase !== 'over' && ('roles' in g || (g.phase !== 'kill' && 'evils' in g) || 'acts' in g || /merlin|morgana/.test(JSON.stringify(g)))) __leak.push('公開畫面有身分'); }
        if (o.type === 'card') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || (o.r === S.game && o.s.role !== S.g.roles[i])) __leak.push('身分送錯人'); }
      }
      if (window.__loss && o.game === 'avalon' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  window.D = {
    i: function () {
      var s = Avalon.debug(), n = AvalonNet.state, v = n.v || {}, t = function (e) { return vis($(e)) ? $(e).innerText.replace(/\s+/g, ' ') : ''; };
      return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('av-panel')) ? $('av-panel').innerText : '', phase: n.phase, gp: v.phase, ply: v.ply, game: n.game, me: n.me, card: n.card, v: n.v, who: n.who.map(function (w) { return w.name; }), joined: n.joined,
        seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), yes: t('av-yes'), foot: t('av-foot'), mid: t('av-mid'), ring: t('av-seats'), errs: __errs.concat(__leak) };
    },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#av-panel [data-av="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    seat: function (i) { var b = document.querySelector('[data-seat="' + i + '"]'); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    /* 真的按按鈕；mode：no=全部反對，good=壞人也出成功，其他照電腦的想法 */
    step: function (mode) {
      var n = AvalonNet.state, v = n.v, A = AvalonEngine; if (n.phase !== 'playing' || !v || n.me < 0 || !n.card) return false; if (Avalon.debug().page === 'card') return D.press('seen'); if (vis($('av-panel'))) return false;
      if (v.phase === 'look') return D.click('av-yes');
      if (v.phase === 'pick') { if (v.leader === n.me && !Avalon.debug().team.length) A.think(v, n.me, n.card).forEach(function (i) { D.seat(i); }); return D.click('av-yes'); }
      if (v.phase === 'vote') return D.click(mode === 'no' ? 'av-no' : mode === 'good' || A.think(v, n.me, n.card) ? 'av-yes' : 'av-no');
      if (v.phase === 'quest') return D.click(mode === 'good' || A.think(v, n.me, n.card) ? 'av-yes' : 'av-no');
      if (v.phase === 'kill') { if (v.killer !== n.me) return false; D.seat(A.think(v, n.me, n.card)); return D.click('av-yes'); }
      return AvalonNet.isHost() && D.click('av-yes');
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], ids = ['av-track', 'av-ring', 'av-mid', 'av-foot', 'av-id', 'av-yes', 'av-no', 'av-menu', 'av-log'].map($).filter(vis);
      var hits = function (p, q) { return Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1; };
      if (vis($('av-panel'))) {
        var card = document.querySelector('#av-panel .st-card'), c = r(card); [].forEach.call(card.querySelectorAll('.host-av'), function (h) { var k = r(h.querySelector('.host-tag')), n = h.parentNode.querySelector('span:not(.host-av):not(.avatar)'); if (k.top < r(h.querySelector('.avatar')).bottom - 0.5 || k.bottom > r(n).top + 1) bad.push('房間裡牌子蓋到頭像或名字'); });
        [].forEach.call(card.querySelectorAll('button,span,small,p,b'), function (e) { if (e.closest('.av-votes')) return; var q = r(e); if (q.width && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push('按鈕字太長 ' + e.textContent); if (e.dataset.av === 'seen' && q.bottom > H + 1) bad.push('「記住了」看不到 ' + Math.round(q.bottom) + '/' + H); }); return bad;
      }
      ids.forEach(function (e, i) {
        if (e.id === "av-track") [].forEach.call(e.children, function (x) { if (x.scrollWidth > x.clientWidth + 1) bad.push("任務列的字超出 " + x.innerText); });
        var q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(e.id + ' 超出畫面 ' + Math.round(q.bottom) + '/' + H);
        if (e.id !== 'av-ring' && (e.scrollWidth > e.clientWidth + 2 || (e.id === 'av-mid' && e.scrollHeight > e.clientHeight + 2))) bad.push(e.id + ' 放不下 ' + [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]);
        ids.slice(i + 1).forEach(function (o) { if (hits(r(o), q)) bad.push(e.id + ' 蓋到 ' + o.id); });
      });
      var R = r($('av-ring')), list = [].slice.call(document.querySelectorAll('.av-seat'));
      [].forEach.call(document.querySelectorAll('.av-acts button span'), function (e) { if (vis(e) && e.scrollWidth > e.clientWidth) bad.push('按鈕的字被切掉 ' + e.textContent); });
      var cw = document.querySelector('.av-seat .crown'); if (cw) { var z = r(cw), own = cw.parentNode; if (z.left < 0 || z.right > W || z.top < R.top - 2 || cw.scrollWidth > cw.clientWidth + 1 || z.width > r(own).width + 6) bad.push('隊長布條放不下 ' + Math.round(z.top - R.top)); list.forEach(function (s) { if (s === own) return; if (hits(z, r(s))) bad.push('隊長布條蓋到 ' + s.innerText); }); [].forEach.call(own.querySelectorAll('b,small'), function (e) { if (hits(z, r(e))) bad.push('隊長布條蓋到自己的字'); }); }
      list.forEach(function (s, i) {
        var a = r(s); if (a.left < R.left - 2 || a.right > R.right + 2 || a.top < R.top - 2 || a.bottom > R.bottom + 2) bad.push('座位出圈 ' + s.innerText); [].forEach.call(s.querySelectorAll('b,small,mark,.avatar'), function (e) { var q = r(e); if (q.width && (q.left < a.left - 1 || q.right > a.right + 1 || q.top < a.top - 1 || q.bottom > a.bottom + 1)) bad.push('座位放不下 ' + e.textContent + [q.top - a.top, a.bottom - q.bottom].map(Math.round)); }); [].forEach.call(s.querySelectorAll('b,small'), function (e) { if (r(e).height < parseFloat(getComputedStyle(e).fontSize) * 1.15 - 1.5) bad.push('字被壓扁 ' + e.textContent + [e.scrollHeight, e.clientHeight]); }); [].forEach.call(s.querySelectorAll('mark'), function (m, j, l) { var q = r(m), v = s.querySelector('.avatar'), c = s.querySelector('.crown'); if (!q.width || m.scrollHeight > m.clientHeight + 1 || vis(v) && r(v).width && q.top < r(v).bottom - 0.5 || j && q.top < r(l[j - 1]).bottom - 0.5 || c && hits(r(c), q) || hits(r(s.querySelector('b')), q)) bad.push('牌子蓋到別的 ' + m.textContent); var w = s.querySelector('.sword'); if (w && hits(r(w), q)) bad.push('劍蓋到牌子 ' + m.textContent); });
        list.slice(i + 1).forEach(function (o) { if (hits(r(o), a)) bad.push('座位重疊'); });
      });
      return bad;
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k, pre) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; if (pre) await P.pre(pre); await P.pre('(' + helper + ')(' + fb.address().port + ')'); await P.pre(STORM.inject);
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-avalon").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
function brief(is) { return is.map(function (x) { return [x.phase, x.gp, x.page, x.ply, x.foot]; }); }
function when(ps, f, ms) { return until(async function () { var is = await infos(ps); return is.every(function (x) { return !x.err && f(x); }) && is; }, ms || 8000); }
async function join(P) { await P.do('press("rooms")'); return until(function () { return P.do('press("join")'); }, 8000); }
async function room(ps) {
  await ps[0].do('press("rooms")'); await ps[0].do('press("create")');
  for (var k = 1; k < ps.length; k++) { await join(ps[k]); await when([ps[0]], function (x) { return x.seats.length === k + 1; }); } return when(ps, function (x) { return x.joined && x.seats.length === ps.length; });
}
async function begin(ps) { await ps[0].do('press("start")'); return when(ps, function (x) { return x.phase === 'playing' && x.card; }); }
async function play(ps, f, mode, ms, wrong) {
  return until(async function () {
    var is = await infos(ps); if (await f(is)) return true; var sig = function (x) { return JSON.stringify([x.v.log, x.v.results, x.v.leader]); };
    if (wrong) is.forEach(function (a) { is.forEach(function (b) { if (a.v && b.v && a.ply === b.ply && a.game === b.game && sig(a) !== sig(b)) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step(' + JSON.stringify(mode || '') + ')'); }); return null;
  }, ms || 50000);
}
function at(gp) { return function (is) { return is.every(function (x) { return x.gp === gp; }); }; }
function over(is) { return is.every(function (x) { return x.phase === 'over' && /(好人|壞人)贏了/.test(x.panel); }); }
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、身分沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'];

async function full(mk, n) {
  DB = {};
  var tag = n + ' 個真人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], wrong = [], is;
  ok(await room(ps), tag + '大家都進得了房間'); await A.shot('room-' + n); ok(!(await B.do('press("start")')), tag + '只有房主能開始'); is = await begin(ps); ok(is, tag + '每個人都拿到身分', brief(await infos(ps))); if (!is) return;
  var roles = is.map(function (x) { return x.card.role; }).sort().join(); ok(roles === E.CAST.slice(0, n).sort().join(), tag + '角色數量正確', roles);
  var by = function (r) { return is.filter(function (x) { return x.card.role === r; })[0]; }, evils = is.filter(function (x) { return E.ROLES[x.card.role].evil; }).map(function (x) { return x.me; }).sort().join();
  ok(by('merlin').card.see.join() === evils && by('percival').card.see.slice().sort().join() === [by('merlin').me, by('morgana').me].sort().join() && !by('loyal').card.see.length && by('assassin').card.see.concat(by('assassin').me).sort().join() === evils, tag + '各角色看到的人正確'); await B.shot('card-' + n);
  if (n === 5) { ok(await play(ps, over, 'no', 50000, wrong) && (await A.i()).v.why === 'reject', tag + '連續否決五次，壞人贏'); await A.do('press("start")'); await when(ps, function (x) { return x.game === 2 && x.card; }); }
  if (n === 6) { ok(await play(ps, at('kill'), 'good', 50000, wrong), tag + '好人完成三個任務，進入刺殺', brief(await infos(ps))); await ps[2].shot('kill'); }
  else for (var gp of ['pick', 'vote', 'voted', 'quested']) { ok(await play(ps, at(gp), 'good'), tag + '走到 ' + gp, brief(await infos(ps))); await B.shot(gp + '-' + n); }
  ok(await play(ps, over, '', 60000, wrong), tag + '玩到結束', brief(await infos(ps))); ok(!wrong.length, tag + '每支手機同步', wrong.slice(0, 3)); await B.shot('over-' + n);
  var last = await A.i(), want = n === 5 ? 2 : 1; ok(await until(function () { return games().length === want; }) && games().every(function (g) { return g.ps.length === n; }) && games().some(function (g) { return g.w === last.v.winner && g.y === last.v.why && g.ps.every(function (p, i) { return p.n === last.who[i] && p.r === last.v.roles[i]; }); }), tag + '成績每局存一次，名字、身分和輸贏正確', [games(), last.v]);
  var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則、最大 ' + rate.big + ' 字', rate); await clean(ps, tag);
}
async function solo(mk) {
  DB = {};
  var tag = '自己加電腦：', P = await phone(mk, '阿公'), i; await P.do('press("rooms")'); await P.do('press("create")'); i = await P.i(); ok(/補 4 個/.test(i.panel), tag + '自動補滿 5 個人', i.panel); await P.shot('solo-room');
  for (var n of [5, 7, 8]) {
    await P.do('press("total",' + n + ')'); await P.do('press("start")'); i = (await when([P], function (x) { return x.phase === 'playing' && x.card; }) || [])[0]; ok(i && i.who.length === n, tag + n + ' 人局開始', i); ok(await play([P], over, '', 40000), tag + n + ' 人局玩到結束', brief([await P.i()]));
  }
  await sleep(300); ok(!games().length && await P.ev('Object.keys(AvalonBoard.debug().queue).length') === 0, tag + '一個人玩的不記成績', games()); await clean([P], tag);
}
async function trouble(mk) {
  DB = {};
  var tag = '狀況：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], X = ps[4], four = ps.slice(0, 4), h, i;
  await room(four); await begin(four); ok((await A.i()).who.length === 5, tag + '4 個真人補 1 個電腦'); await join(X); ok(await when([X], function (x) { return x.phase === 'playing' && x.me === -1 && !x.card && /觀戰/.test(x.foot); }), tag + '中途進來先觀戰，看不到身分', await X.i());
  h = await B.i(); await B.reload(); await join(B); ok(await when([B], function (x) { return x.card && x.card.role === h.card.role && x.me === h.me; }), tag + '客人重新整理，身分一樣', await B.i());
  h = await A.i(); await A.reload(); ok(await A.do('press("resume")'), tag + '房主重新整理後可以回房間'); ok(await when(four, function (x) { return x.phase === 'playing' && x.card; }) && (await A.i()).card.role === h.card.role, tag + '房主回來，大家接著玩');
  await C.ev('__T.net(false)'); ok(await until(async function () { return /代打/.test((await A.i()).ring); }, 8000), tag + '有人斷線，畫面寫代打'); var rest = [A, B, ps[3]];
  ok(await play(rest, function (is) { return is[0].v.log.length > 0; }, '', 40000), tag + '斷線的人由電腦代打，不會卡住', brief(await infos(ps)));
  await C.ev('__T.net(true)'); ok(await until(async function () { return !/代打/.test((await A.i()).ring) && (await C.i()).ply === (await A.i()).ply; }, 8000), tag + '連回來就能繼續玩');
  await play([A], function (is) { return is[0].gp === 'vote' && is[0].v.done[is[0].me]; }, '', 15000); i = await A.i(); await A.do('click("av-menu")'); await A.shot('menu'); ok(!/在等/.test((await A.i()).panel) || ((await A.do('press("hurry")')) && (await A.i()).ply > i.ply), tag + '房主可以請電腦幫沒動的人按');
  await A.do('click("av-menu")'); await A.do('press("stop")'); await A.do('press("stop")'); ok(await when(ps, function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }), tag + '房主結束這局，大家回到房間', brief(await infos(ps)));
  ok(!games().length, tag + '中途結束的不記成績', games()); ok(await begin(ps) && (await X.i()).me >= 0, tag + '觀戰的人下一局就能玩'); await C.do('press("seen")'); await C.do('click("av-menu")'); await C.do('press("hall")'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 4; }), tag + '客人離開回大廳');
  rest = ps.filter(function (p) { return p !== C; }); ok(await play(rest, over, '', 60000), tag + '有人離開也玩得完', brief(await infos(rest))); ok(await until(function () { return games().length === 1; }) && games()[0].ps.length === 4 && !games()[0].ps.some(function (p) { return p.n === C.name; }), tag + '離開的人不記成績，其他人有記', games()); await A.do('press("hall")'); ok(await when(rest.slice(1), function (x) { return x.joined && x.seats.length === 3; }) && (await all(rest.slice(1), function (p) { return p.ev('AvalonNet.isHost()'); })).filter(function (x) { return x === true; }).length === 1, tag + '房主離開，換別人當房主，房間還在', brief(await infos(rest))); await clean(ps, tag);
}
/* 斷線：自己修好、說清楚是誰斷、房主看得到、房主自己斷網時不會叫電腦代打、螢幕不自動關 */
async function drop(mk) {
  var tag = '斷線：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x, 390, 700, 4, x === '阿公' ? 'window.__noWake=1' : ''); }), A = ps[0], B = ps[1], C = ps[2], i, seen;
  var foot = function (P, re, ms) { return until(async function () { return re.test((await P.i()).foot); }, ms || 6000); }, fine = async function (l) { ok(!(await infos(l)).some(function (x) { return /斷線/.test(x.foot); }), tag + '其他人的畫面沒有亂說斷線', (await infos(l)).map(function (x) { return x.foot; })); };
  await room(ps); ok(/自動鎖定/.test((await A.i()).panel), tag + '不支援不關螢幕的手機，會提醒房主去設定'); await A.shot('drop-room'); ok(await B.ev('__wake.join("")') === '要', tag + '進房間就不讓螢幕自動關'); await B.ev('__lock.release();document.dispatchEvent(new Event("visibilitychange"))'); ok(await B.ev('__wake.join("")') === '要放要', tag + '切出去再回來會再要一次', await B.ev('__wake.join("")'));
  await begin(ps); await all(ps, function (p) { return p.do('press("seen")'); });
  for (var k of [1, 2]) {
    await B.ev('(function(){var f=document.getElementById("av-foot");window.__foots=[];if(window.__mo)__mo.disconnect();window.__mo=new MutationObserver(function(){__foots.push(f.textContent)});__mo.observe(f,{childList:true,characterData:true,subtree:true})})();__cuts=0;__deaf=' + k); /* 修得快時提示一閃就過，所以全部記下來 */ ok(await until(async function () { return /你的連線斷了/.test(await B.ev('__foots.join()')); }, 6000) && !/房主/.test(await B.ev('__foots.join()')), tag + '（收不到房間消息 ' + k + '）他的畫面寫自己斷線，不怪房主', await B.ev('__foots.join()')); if (k === 2) { await B.shot('drop-me'); }
    ok(await until(async function () { return await B.ev('!__deaf') && !/斷/.test((await B.i()).foot); }, 9000), tag + (k === 1 ? '重新登記房間就修好' : '整條重連修好'), await B.i()); ok(await B.ev('__cuts') === k - 1, tag + '該不該整條重連是對的', await B.ev('__cuts')); await sleep(800); await fine(ps); ok((await B.i()).ply === (await A.i()).ply, tag + '修好後跟大家同步');
  }
  await C.ev('__T.net(false)'); ok(await foot(C, /你的連線斷了/), tag + '網路斷的人看到自己斷線'); ok(await foot(A, /爸爸 斷線了/, 8000), tag + '房主看得到誰斷線', (await A.i()).foot); await A.shot('drop-host'); i = await A.do('fit()'); ok(Array.isArray(i) && !i.length, tag + '房主的提示放得下', i);
  await C.ev('__T.net(true)'); ok(await until(async function () { return !(await A.i()).foot && !(await C.i()).foot; }), tag + '回來後兩邊都恢復', [(await A.i()).foot, (await C.i()).foot]);
  // 房主自己斷網：不是大家斷線，電腦不能亂代打
  i = await A.i(); await A.ev('__T.net(false)'); ok(await foot(A, /你的連線斷了/), tag + '房主斷網，房主看到自己斷線'); ok(await foot(B, /房主斷線了/, 9000), tag + '真的是房主斷線，大家才寫房主斷線', (await B.i()).foot); await B.shot('drop-boss'); await sleep(7000);
  seen = await A.i(); ok(!/代打/.test(seen.ring), tag + '房主斷網時不會把大家當成不在', seen.ring); await A.ev('__T.net(true)'); ok(await until(async function () { return (await infos(ps)).every(function (x) { return !/斷/.test(x.foot); }); }), tag + '房主回來，大家都恢復', (await infos(ps)).map(function (x) { return x.foot; }));
  // 房主手機睡著
  await A.send('Page.setWebLifecycleState', { state: 'frozen' }); ok(await foot(B, /房主斷線了/, 9000), tag + '房主手機睡著，寫房主斷線'); await A.send('Page.setWebLifecycleState', { state: 'active' }); await sleep(300); ok(!/代打/.test((await A.i()).ring), tag + '剛醒來不會說大家不在', (await A.i()).ring); ok(await until(async function () { return (await infos(ps)).every(function (x) { return !/斷/.test(x.foot); }); }), tag + '醒來就恢復');
  ok(await play(ps, over, '', 60000), tag + '最後玩得完', brief(await infos(ps))); await B.do('press("hall")'); ok(await until(async function () { return /放$/.test(await B.ev('__wake.join("")')); }), tag + '離開房間，螢幕恢復會自動關'); await clean(ps, tag);
}
var STORM = require('./storm.js');
/* 整局亂斷線：三個真人加電腦 */
async function storm(mk) {
  var tag = '亂斷線：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), wrong = []; await room(ps); await begin(ps);
  await STORM.test({ ps: ps, net: 'AvalonNet', slow: 0.95, home: async function (P, k) { if (await P.ev('AvalonNet.state.phase&&AvalonNet.state.phase!=="room"&&AvalonNet.state.joined') === true) return true; if (k === 0) await P.do('press("resume")'); else if (!await P.do('press("join")')) await P.do('press("rooms")'); return false; }, ok: ok, tag: tag, rest: 70000, play: function (ms) { return play(ps, over, '', ms, wrong); }, info: async function () { return brief(await infos(ps)); } });
  ok(!wrong.length, tag + '每支手機看到的都一樣', wrong.slice(0, 2)); await clean(ps, tag);
}
async function lossy(mk) {
  var tag = '訊號差：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x); }); await room(ps); await begin(ps); await all(ps, function (p) { return p.ev('__loss=0.25'); });
  ok(await play(ps, over, '', 75000), tag + '掉四分之一的訊息也能玩完', brief(await infos(ps))); await clean(ps, tag);
}
var SIZES = [[393, 659], [342, 573], [375, 553], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1366, 768], [320, 454], [430, 880], [374, 765], [430, 739], [374, 643]]; // 後四個是使用者手機 100%、115%
async function board(mk) {
  DB = {}; var tag = '排行榜：', P = await phone(mk, '阿公', 393, 659), n = Date.now(), t, one = function (ts, w, y) { return { ts: ts, n: 5, w: w, y: y, ps: [{ n: '阿公', a: 'uncle', r: 'merlin' }, { n: '阿嬤<b>', a: 'aunt', r: 'assassin' }, { n: '家裡最會唬爛的人喔', a: 'cat', r: 'loyal' }] }; }, send = function (x) { return P.ev('AvalonNet.state.onOver(' + JSON.stringify(x) + ')'); };
  await send(one(n, 'good', 'miss')); await until(function () { return games().length === 1; }); await sleep(200); down = true; await send(one(n + 1, 'evil', 'kill')); await sleep(300); ok(await P.ev('Object.keys(AvalonBoard.debug().queue).length') === 1, tag + '連不上先留在手機'); down = false; await send(one(n + 2, 'good', 'miss')); DB.leaderboard.avalon.games.bad = { ts: 'x', ps: 5 };
  await P.do('press("hall")'); await P.ev('document.getElementById("btn-hall-leaderboard").click()'); await P.ev('document.querySelector("[data-lb-game=avalon]").click()');
  ok(await until(async function () { t = String(await P.ev('document.getElementById("lb-body").innerText')).replace(/\s+/g, ' '); return /1 阿公 你 玩 3 局 贏 2 局 好人贏 2 壞人贏 0 梅林躲過 2 次 刺客猜中 0 次 6 分.*阿嬤<b> 玩 3 局 贏 1 局 好人贏 0 壞人贏 1 梅林躲過 0 次 刺客猜中 1 次 3 分/.test(t); }), tag + '補送、排名和次數正確，壞資料不影響', t); ok(games().length === 4, tag + '補送成功，沒有重複');
  for (var s of [[393, 659], [342, 573], [852, 345], [768, 954], [320, 454]]) { await P.size(s[0], s[1]); await sleep(200); var r = await P.ev('(function(){return [].filter.call(document.querySelectorAll(".lb-tabs button,.lb-wl,.lb-pts"),function(b){var q=b.getBoundingClientRect();return b.scrollWidth>b.clientWidth+1||q.left<0||q.right>innerWidth||(b.tagName==="BUTTON"&&q.height<28)}).map(function(b){return b.innerText})})()'); ok(Array.isArray(r) && !r.length, tag + s.join('×') + ' 分頁和成績都放得下', r); await P.shot('board-' + s[0]); }
  for (var x of [['spy', '抓到臥底每人 1 分'], ['boom', '兩個真人以上'], ['bluff', '跟電腦單人玩的不算']]) { await P.ev('document.querySelector("[data-lb-game=' + x[0] + ']").click()'); var say = String(await P.ev('(function(){document.querySelector("#lb-body .lb-info-btn").click();var t=document.querySelector("#lb-body .lb-tabs .on").dataset.lbGame+" "+document.getElementById("lb-info-body").textContent;document.getElementById("lb-info-ok").click();return t})()')); ok(say.indexOf(x[0] + ' ') === 0 && say.indexOf(x[1]) >= 0, tag + '切到 ' + x[0] + ' 正常，計分說明正確', say); }
  await P.ev('document.querySelector("[data-lb-game=mahjong]").click()'); ok(await P.ev('!!document.querySelector("[data-lb-type=human]")'), tag + '切回麻將正常'); await clean([P], tag);
}
async function music(mk) {
  var tag = '配樂：', P = await phone(mk, '阿公', 393, 659), d = function () { return P.ev('AvalonMusic.debug()'); }, to = function (x) { return until(async function () { var m = await d(); return m.playing && m.to === x && Math.abs(m.gain - x) < 0.004; }, 9000); };
  var heard = function () { return P.ev('(async function(){var a=MJSound.output();if(!a)return -99;var n=a.ctx.createAnalyser(),q=0,c=0,b=new Float32Array(2048);n.fftSize=2048;a.out.connect(n);for(var i=0;i<40;i++){await new Promise(function(r){(window.__st||setTimeout)(r,400)});n.getFloatTimeDomainData(b);b.forEach(function(v){q+=v*v;c++})}a.out.disconnect(n);return Math.round(10*Math.log10(q/c+1e-12))})()'); };
  await P.ev('MJSound.ensureAudio()'); ok(await P.ev('AvalonMusic.on()') === false, tag + '大廳音樂關著，這裡也先不播'); await P.ev('localStorage.setItem("catmj-avalon-music","1");__avalonBridge.state.musicOn=true'); await P.do('press("rooms")'); await P.do('press("create")'); await sleep(500); ok(!(await d()).playing, tag + '還沒開局不播'); await P.do('press("start")'); if (!ok(await until(async function () { return (await d()).playing; }, 8000), tag + '開局後自己播出來', await d())) return; ok(await P.ev('AvalonMusic.debug().sec') > 59.9, tag + '長度夠循環');
  var gap = await P.ev('fetch("avalon-song.mp3?v=1").then(function(r){return r.arrayBuffer()}).then(function(b){return MJSound.output().ctx.decodeAudioData(b)}).then(function(x){var c=x.getChannelData(0),a=Math.round(0.3*x.sampleRate),z=Math.round(59.82*x.sampleRate),e=0,q=0;for(var i=-2000;i<2000;i++){e+=Math.pow(c[a+i]-c[z+i],2);q+=c[a+i]*c[a+i]}return Math.sqrt(e/q)})'); ok(gap < 0.25, tag + '循環的地方接得起來（差 ' + Math.round(gap * 100) + '%）', gap);
  ok(await to(0.18), tag + '慢慢變大到平常的音量', await d()); var a = await heard(); ok(a < -30 && a > -46, tag + '平常真的很輕：' + a + ' dB'); 
  await P.ev('__avalonBridge.state.voice.on=true'); ok(await to(0.12), tag + '開語音小一點', await d()); await P.ev('__avalonBridge.state.voice.peers.zz={speaking:true}'); ok(await to(0.04), tag + '有人講話更小聲', await d()); var b = await heard(); ok(b < a - 8, tag + '講話時：' + b + ' dB'); await P.ev('delete __avalonBridge.state.voice.peers.zz;__avalonBridge.state.voice.on=false'); ok(await to(0.18), tag + '講完慢慢回來', await d());
  await P.do('press("seen")'); await P.do('click("av-menu")'); await P.shot('music-menu'); ok(/音樂：開/.test((await P.i()).panel) && await P.do('press("music")') && /音樂：關/.test((await P.i()).panel), tag + '選單可以關'); ok(await until(async function () { return !(await d()).playing; }) && (await sleep(1200), await heard()) < -80, tag + '關掉就沒聲音'); ok(await P.ev('__avalonBridge.state.musicOn') === true, tag + '不影響別的遊戲的音樂');
  await P.do('press("music")'); ok(await to(0.18), tag + '再按就打開', await d()); await P.do('press("music")'); ok(await P.ev('localStorage.getItem("catmj-avalon-music")') === '0', tag + '開關會記住'); await P.do('press("music")'); await to(0.18); await P.do('press("hall")'); await P.do('press("hall")'); ok(await until(async function () { return !(await d()).playing; }), tag + '離開阿瓦隆就停'); await clean([P], tag);
}
async function view(mk, part) {
  for (var s of SIZES.filter(function (_, k) { return k % 4 === part; })) {
    var tag = '畫面 ' + s.join('×') + '：', P = await phone(mk, '帥氣的阿公', s[0], s[1], 1), out = [];
    var look = async function (l) { await sleep(80); var f = await P.do('fit()'); if (!Array.isArray(f) || f.length) out.push([l, f && f.slice ? f.slice(0, 3) : f]); await P.shot('v' + s[0] + 'x' + s[1] + '-' + l); };
    var put = function (g) { return P.ev('(function(){var N=AvalonNet.state,E=AvalonEngine;clearTimeout(N.stepTimer);clearInterval(N.timer);var G=N.g,wipe=function(){G.acts=G.acts.map(function(){return -1})},show=function(){G=N.g;G.ply++;N.v=E.view(G);N.card=E.secret(G,0);N.onChange()};' + g + '})()'); };
    await look('首頁'); await P.do('press("help")'); await look('說明'); await P.do('press("back")'); await P.do('press("rooms")'); await P.do('press("create")'); await look('房間');
    for (var n of [5, 8]) {
      await put('N.seats=N.seats.slice(0,1);for(var i=1;i<' + n + ';i++)N.seats.push({id:"p"+i,name:["家裡最會唬爛的人","阿嬤","小明"][i%3],avatar:"uncle",on:true,seen:9e15});N.phase="room";N.v=null;N.g=null;N.onChange()'); await look(n + '人房間');
      await put('N.who=N.seats.map(function(s){return {id:s.id,name:s.name,avatar:s.avatar}});N.me=0;N.game++;N.g=E.newGame(' + n + ');N.g.roles=E.CAST.slice(0,' + n + ');N.g.leader=0;N.phase="playing";show()'); await look(n + '人身分'); await P.ev('document.querySelector("[data-av=seen]").click();clearTimeout(AvalonNet.state.stepTimer)');
      await put('wipe();G.phase="pick";show()'); await P.do('seat(0)'); await P.do('seat(1)'); await look(n + '人我挑'); for (var ld = 1; ld < n; ld++) { await put('G.leader=' + ld + ';wipe();show()'); await sleep(30); var lf = await P.do('fit()'); if (!Array.isArray(lf) || lf.length) out.push([n + '人隊長在第 ' + ld + ' 位', lf && lf.slice ? lf.slice(0, 3) : lf]); if (await P.ev('document.querySelectorAll(".av-seat.lead .crown").length') !== 1) out.push('沒有隊長布條'); } await put('G.team=[0,1,2,3,4].slice(0,E.size(G));G.leader=1;G.rejects=4;wipe();G.phase="vote";show()'); await look(n + '人投票'); await put('N.seats[1].on=false;show()'); await look(n + '人有人斷線'); await P.ev('window.__ha=__avalonBridge.hostAvatar;__avalonBridge.hostAvatar=function(s,y,o){return __ha(s,y,true)}'); for (ld = 0; ld < n; ld++) { await put('G.leader=' + ld + ';N.hostId=N.who[(' + ld + '+(' + ld + '%2))%' + n + '].id;show()'); if (ld < 2) await look(n + '人房主代打' + ld); else { await sleep(30); lf = await P.do('fit()'); if (!Array.isArray(lf) || lf.length) out.push([n + '人都代打、隊長第 ' + ld + ' 位', lf && lf.slice ? lf.slice(0, 3) : lf]); } } await P.ev('__avalonBridge.hostAvatar=window.__ha'); await put('G.leader=1;N.hostId=N.who[0].id;show()'); await put('N.lost="me";show()'); await look(n + '人自己斷線'); await put('N.lost="";N.seats[1].on=true;show()');
      await put('for(var i=0;i<G.n;i++)E.vote(G,i,i%3>0);show()'); await look(n + '人票數'); await put('G.phase="quest";wipe();show()'); await look(n + '人任務'); await put('G.team.forEach(function(i){E.act(G,i,!E.ROLES[G.roles[i]].evil)});show()'); await look(n + '人結果');
      await put('while(G.log.length<8)G.log.push(JSON.parse(JSON.stringify(G.log[0])));show()'); await P.do('click("av-log")'); await look(n + '人紀錄'); await P.do('press("back")'); await put('G.phase="kill";G.team=[];G.roles[0]="assassin";G.roles[2]="merlin";show()'); await P.do('seat(1)'); await look(n + '人刺殺'); await put('E.kill(G,0,1);N.phase="over";show()'); await look(n + '人結束');
    }
    ok(!out.length, tag + '全部放得下、沒有互相蓋到', out.slice(0, 6)); await clean([P], tag); await P.close();
  }
}
fb.listen(0, '127.0.0.1', function () { T.main(async function (mk) {
  if (/^\d$/.test(WHAT)) await full(mk, Number(WHAT)); if (WHAT === 'all') for (var n = 5; n < 9; n++) await full(mk, n);
  for (var x of [['solo', solo], ['drop', drop], ['trouble', trouble], ['lossy', lossy], ['storm', storm], ['board', board], ['music', music]]) if (WHAT === 'all' || WHAT === x[0]) await x[1](mk);
  for (var v = 0; v < 4; v++) if (WHAT === 'all' || WHAT === 'view' + v) await view(mk, v);
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); }); });
