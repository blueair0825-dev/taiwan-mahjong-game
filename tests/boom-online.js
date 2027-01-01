#!/usr/bin/env node
/* 爆炸貓實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕出牌、摸牌、喊休想、放炸彈。
   用法：node tests/boom-online.js [2～5（幾個人玩一整局）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜solo（跟電腦玩）｜slow（看牌時間，真實速度）｜board（排行榜）｜view0～view3（各種螢幕）｜all]
   各部分互不相干，可以同時跑。SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線和雲端都是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
var http = require('http'), DB = {}, down = false, fb = http.createServer(function (q, r) {
  var b = '', cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  q.on('data', function (d) { b += d; }).on('end', function () {
    if (q.method === 'OPTIONS') { r.writeHead(200, cors); r.end(); return; } if (down) { r.writeHead(503, cors); r.end(); return; }
    var p = decodeURIComponent(q.url.split('?')[0]).replace(/^\/|\.json$/g, '').split('/'), o = DB, k;
    if (q.method === 'GET') { p.forEach(function (x) { o = o == null ? null : o[x]; }); r.writeHead(200, cors); r.end(JSON.stringify(o == null ? null : o)); return; }
    for (k = 0; k < p.length - 1; k++) o = o[p[k]] = o[p[k]] || {}; o[p[k]] = JSON.parse(b); r.writeHead(200, cors); r.end(b);
  });
});
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper(port) {
  var f0 = window.fetch; window.fetch = function (u, o) { return f0.call(window, String(u).replace(/^https:\/\/[^\/]*firebasedatabase\.app/, 'http://127.0.0.1:' + port), o); };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0; window.__leak = [];
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) {
      __pub.push([Date.now(), String(m).length]); var o = JSON.parse(m), S = BoomNet.state;
      if (o.game === 'boom' && S.g && o.type === 'view' && o.v.g && ['hands', 'peek', 'note', 'stats'].some(function (k) { return k in o.v.g && !(k === 'stats' && o.v.g.phase === 'over'); })) __leak.push('公開畫面有秘密');
      if (o.game === 'boom' && S.g && o.type === 'hand') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || (o.r === S.round && o.s.sv === S.g.sv[i] && JSON.stringify(o.s.hand) !== JSON.stringify(S.g.hands[i]))) __leak.push('手牌送錯人'); }
      if (window.__loss && o.game === 'boom' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  var q = function (s) { return [].slice.call(document.querySelectorAll(s)).filter(function (x) { return vis(x) && !x.disabled; }); };
  window.D = {
    i: function () { var s = Boom.debug(), n = BoomNet.state, v = n.v || {}; return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('bm-panel')) ? $('bm-panel').innerText : '', phase: n.phase, gp: v.phase, ply: v.ply, cnt: v.cnt, alive: v.alive, deck: v.deck, turn: v.turn, left: v.left, winner: v.winner, me: n.me, round: n.round, joined: n.joined, hand: n.sec && n.sec.hand, need: BoomNet.needHand(), same: !!(n.sec && v.sv && n.sec.sv === v.sv[n.me]),
      seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), ai: n.ai, foot: vis($('bm-foot')) ? $('bm-foot').innerText : '', msg: $('bm-msg').innerText.replace(/\s+/g, ' '), acts: q('#bm-acts button').map(function (b) { return b.dataset.a; }), errs: __errs.concat(__leak) }; },
    press: function (a, v) { var b = q('#bm-panel [data-bm="' + a + '"]').filter(function (x) { return v == null || x.dataset.v === String(v); })[0]; if (!b) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    a: function (a, v) { var b = q('#bm-acts [data-a="' + a + '"],#bm-pick [data-a="' + a + '"]').filter(function (x) { return v == null || x.dataset.v === String(v); })[0]; if (!b) return false; b.click(); return true; },
    sel: function (k) { if (Boom.debug().sel === k) return true; var b = q('#bm-hand [data-k="' + k + '"]')[0]; if (!b) return false; b.click(); return true; },
    /* 真的按按鈕：照電腦的想法玩 */
    step: function () {
      var n = BoomNet.state, v = n.v, E = BoomEngine, a = function (x, y) { if (!D.a(x, y)) { __errs.push('按不到 ' + x + ' ' + y + ' ' + v.phase + ' 選了' + Boom.debug().sel); return false; } return true; };
      if (n.phase !== 'playing' || !v || !n.sec || vis($('bm-panel')) || BoomNet.needHand() || (n.sent && Date.now() - n.sent < 3000) || n.me < 0 || !v.alive[n.me]) return false;
      if (v.phase === 'nope') { if (E.wantNope(v, n.sec.hand, n.me, 'normal')) { a('nope'); return 'nope'; } return false; }
      if (E.actor(v) !== n.me || (v.phase !== 'bomb' && v.phase !== 'give' && !q('#bm-acts button').length)) return false; // 還寫著「送出中」（給牌的按鈕要先點牌才會亮）
      if (v.phase === 'give') { D.sel(E.cheapest(n.sec.hand)); if (!q('#bm-acts [data-a="give"]').length) return false; a('give'); return 'give'; }
      if (v.phase === 'bomb') { if (Math.random() < 0.3) a('any'); else { a('at', Math.random() < 0.5 ? 0 : v.deck); a('put'); } return 'place'; }
      var t = E.think(v, n.sec, n.me, 'normal'), c = t.cards; if (t.draw) { a('draw'); return 'draw'; }
      D.sel(c[0]); if (!a(c.length === 1 ? 'one' : c.length === 2 ? 'pair' : 'three')) return false;
      if (E.needsTarget(E.combo(c)) && v.alive.filter(function (x, i) { return x && i !== n.me && v.cnt[i]; }).length > 1) a('who', t.to); if (c.length === 3) a('want', t.want); return 'play';
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], ids = ['bm-seats', 'bm-tab', 'bm-info', 'bm-hand', 'bm-acts', 'bm-pick', 'bm-foot', 'bm-menu'].map($).filter(vis);
      if (vis($('bm-panel'))) { var card = document.querySelector('#bm-panel .st-card'); [].forEach.call(card.querySelectorAll('button,span,small,p,b'), function (e) { var q = r(e), c = r(card); if (q.width && !e.closest('.bm-card') && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); }); [].forEach.call(card.querySelectorAll('.host-av'), function (h) { var k = r(h.querySelector('.host-tag')), n = h.parentNode.querySelector('span:not(.host-av)'); if (k.top < r(h.querySelector('.avatar')).bottom - 0.5 || n && k.bottom > r(n).top + 1) bad.push('房間裡牌子蓋到頭像或名字'); }); return bad; }
      ids.forEach(function (e, i) { var q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(e.id + ' 超出畫面 ' + Math.round(q.bottom) + '/' + H);
        ids.slice(i + 1).forEach(function (o) { var p = r(o); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) bad.push(e.id + ' 蓋到 ' + o.id); }); });
      var t = r($('bm-tab')); [].forEach.call(document.querySelectorAll('#bm-cards>div,#bm-msg,#bm-msg p,#bm-msg .bm-peek'), function (e) { var q = r(e); if (q.width && (q.top < t.top - 2 || q.bottom > t.bottom + 2 || q.left < t.left - 1 || q.right > t.right + 1)) bad.push('牌桌放不下 ' + (e.id || e.className) + [q.top - t.top, t.bottom - q.bottom, q.left - t.left, t.right - q.right].map(Math.round)); });
      [].forEach.call(document.querySelectorAll('.bm-seat'), function (s) { var a = r(s); [].forEach.call(s.querySelectorAll('b,small,mark'), function (e) { var q = r(e); if (q.left < a.left - 1 || q.right > a.right + 1 || q.top < a.top - 2 || q.bottom > a.bottom + 2 || (e.tagName === 'SMALL' && e.scrollWidth > e.clientWidth + 1)) bad.push('座位裡超出 ' + e.textContent); }); [].forEach.call(s.querySelectorAll('mark'), function (m, i, all) { var q = r(m), z = r(s); if (q.top < z.top || q.bottom > z.bottom || m.scrollHeight > m.clientHeight + 1 || i && q.top < r(all[i - 1]).bottom - 0.5) bad.push('兩個牌子放不下 ' + [q.top - z.top, z.bottom - q.bottom].map(Math.round)); }); var mk = s.querySelector('mark'), av = s.querySelector('.avatar'), b = s.querySelector('b'); if (mk && (!vis(mk) || r(mk).top < r(av).bottom - 0.5 || r(mk).right > r(b).left + 1 || mk.scrollHeight > mk.clientHeight + 1)) bad.push('牌子蓋到頭像、名字或字被切到'); if (r(b).width < 20) bad.push('名字太窄 ' + b.textContent); });
      q('#bm-acts button,#bm-pick button').forEach(function (b) { if (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 2 || r(b).height < 38) bad.push('按鈕太小 ' + b.textContent + Math.round(r(b).height)); });
      [].forEach.call(document.querySelectorAll('#bm-hand .bm-card'), function (c) { var b = c.querySelector('b'); if (b.scrollWidth > b.clientWidth + 1 || r(b).bottom > r(c).bottom + 1) bad.push('牌名放不下 ' + b.textContent); });
      return bad;
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; await P.pre('(' + helper + ')(' + fb.address().port + ')'); await P.pre(STORM.inject);
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-boom").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
async function room(ps) {
  var A = ps[0]; await A.do('press("rooms")'); await A.do('press("create")');
  for (var k = 1; k < ps.length; k++) { await ps[k].do('press("rooms")'); await until(function () { return ps[k].do('press("join")'); }); await until(async function () { return (await A.i()).seats.length === k + 1; }); } // 依序進房，座位才跟手機同順序
  return until(async function () { return (await infos(ps)).every(function (x) { return x.joined && x.seats.length === ps.length; }); });
}
/* 照畫面玩到 f 成立；順便檢查每支手機看到的都一樣 */
async function play(ps, f, ms, wrong) {
  return until(async function () {
    var is = await infos(ps), x = await f(is); if (x) return x;
    if (wrong) is.forEach(function (a) { if (a.err) return; if (a.hand && a.same && a.me >= 0 && a.alive && a.alive[a.me] && a.gp !== 'boom' && a.hand.length !== a.cnt[a.me]) wrong.push(['手牌張數不對', a]);
      is.forEach(function (b) { if (a.ply === b.ply && a.round === b.round && JSON.stringify([a.cnt, a.gp, a.turn, a.deck, a.left]) !== JSON.stringify([b.cnt, b.gp, b.turn, b.deck, b.left])) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step()'); }); return null;
  }, ms || 60000);
}
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、手牌沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明'];

async function full(mk, n) {
  var tag = n + ' 人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], wrong = [], seen = {};
  ok(await room(ps), tag + '大家都進得了房間', await infos(ps)); if (n === 2) await A.do('press("ai","1")');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.ai === (n === 2 ? 1 : 0); }); }), tag + '電腦數量同步'); await A.shot('room-' + n);
  ok(!(await ps[1].do('press("net-start")')), tag + '只有房主能開始'); ok(await A.do('press("net-start")'), tag + '房主開始');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && !x.panel && x.hand && x.hand.length === 8; }); }), tag + '每個人都拿到 8 張', await infos(ps));
  var early = await infos(ps); ok(early.every(function (x) { return x.gp !== 'play' || (x.acts.indexOf('draw') >= 0) === (x.turn === x.me); }), tag + '還沒輪到不能摸牌', early);
  var over = await play(ps, async function (is) {
    var g = is[0].gp; if (!seen[g]) { seen[g] = 1; await all(ps.slice(0, 2), function (p, k) { return p.shot(g + '-' + n + '-' + k); }); }
    return is.every(function (x) { return x.phase === 'over' && /贏了/.test(x.panel); });
  }, 100000, wrong);
  ok(over, tag + '玩到剩一個人（出現過 ' + Object.keys(seen).join('、') + '）', await infos(ps)); ok(!wrong.length, tag + '每支手機同步、手牌張數正確', wrong.slice(0, 2)); await A.shot('over-' + n);
  var g = await infos(ps); ok(g.every(function (x) { return x.winner === g[0].winner && x.alive.filter(Boolean).length === 1; }), tag + '每支手機的贏家一樣');
  var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則（上限 10），最大一則 ' + Math.ceil(rate.big / 1024) + ' KB', rate);
  ok(await until(function () { return DB.leaderboard && DB.leaderboard.boom && Object.keys(DB.leaderboard.boom.games).length === 1; }), tag + '成績存了一次');
  await A.do('press("net-start")'); ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.round === 2 && x.phase === 'playing' && !x.panel && x.hand; }); }), tag + '可以再玩一局'); await clean(ps, tag);
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], X = ps[3], i, h, seats = function (p) { return p.ev('document.getElementById("bm-seats").innerText'); };
  await room([A, B, C]); await A.do('press("net-start")'); await until(async function () { return (await infos([A, B, C])).every(function (x) { return x.hand; }); });
  await X.do('press("rooms")'); await until(function () { return X.do('press("join")'); }); ok(await until(async function () { i = await X.i(); return i.phase === 'playing' && i.me === -1 && /觀戰/.test(i.foot) && !i.hand; }), tag + '中途進來先觀戰、看不到手牌', i); await X.shot('watch');
  await B.reload(); await B.do('press("rooms")'); await until(function () { return B.do('press("join")'); }); ok(await until(async function () { i = await B.i(); h = await A.ev('BoomNet.state.g.hands[1]'); return i.phase === 'playing' && i.me === 1 && JSON.stringify(i.hand) === JSON.stringify(h); }), tag + '客人重新整理，回到原位、手牌一樣', [h, i]);
  await A.reload(); ok(await A.do('press("resume-net")'), tag + '房主重新整理後可以回房間'); ok(await until(async function () { var is = await infos([A, B, C]); return is.every(function (x) { return x.phase === 'playing' && x.ply === is[0].ply && x.hand && !x.need; }); }), tag + '房主回來，大家接著玩', await infos([A, B, C]));
  await B.ev('__T.net(false)'); ok(await until(async function () { return /斷線/.test(await seats(A)); }, 6000), tag + '有人斷線，畫面寫斷線'); await A.shot('away'); await A.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); 
  i = (await A.i()).ply; ok(await play([A, C], async function (is) { return is[0].ply >= i + 6 || is[0].phase === 'over'; }, 30000), tag + '房主按不等了，電腦代打，不會卡住'); await A.ev('clearInterval(window.__m)'); await B.ev('__T.net(true)');
  ok(await until(async function () { return !/代打|斷線/.test(await seats(A)) && !(await B.i()).need; }, 8000), tag + '連回來就自己玩');
  await A.ev('__T.net(false)'); ok(await until(async function () { return C.ev('BoomNet.state.lost==="host"'); }, 6000), tag + '房主斷線，客人知道'); await A.ev('__T.net(true)'); ok(await until(async function () { return !(await C.ev('BoomNet.state.lost')); }, 6000), tag + '房主回來就恢復');
  if ((await A.i()).phase === 'over') { await A.do('press("net-start")'); await until(async function () { return (await C.i()).phase === 'playing'; }); }
  await C.do('click("bm-menu")'); await C.do('press("hall")'); ok(/再按一次/.test((await C.i()).panel), tag + '離開先問一次'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 3; }), tag + '客人離開回大廳');
  i = (await A.i()).ply; ok(await play([A, B], async function (is) { return is[0].ply > i + 4 || is[0].phase === 'over'; }, 30000), tag + '離開的人由電腦代打，遊戲繼續');
  if ((await A.i()).phase === 'playing') { await A.do('click("bm-menu")'); await A.shot('menu'); await A.do('press("stop")'); await A.do('press("stop")'); ok(await until(async function () { return (await infos([A, B, X])).every(function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }); }), tag + '房主結束這局，大家回到房間', await infos([A, B, X])); }
  await A.do('press("net-start")'); ok(await until(async function () { return (await X.i()).me >= 0; }), tag + '觀戰的人下一局就能玩');
  await A.do('click("bm-menu")'); await A.do('press("hall")'); await A.do('press("hall")'); ok(await until(async function () { var is = await infos([B, X]); return (await A.i()).screen === 'hall' && is.every(function (x) { return x.joined && x.seats.length === 2; }) && (await all([B, X], function (p) { return p.ev('BoomNet.isHost()'); })).filter(function (h) { return h === true; }).length === 1; }), tag + '房主離開，換別人當房主，房間還在', await infos([B, X])); await clean(ps, tag);
}
var STORM = require('./storm.js');
/* 整局亂斷線 */
async function storm(mk) {
  var tag = '亂斷線：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), wrong = [], over = async function (is) { return is.every(function (x) { return x.phase === 'over'; }); };
  await room(ps); await ps[0].do('press("net-start")'); await until(async function () { return (await infos(ps)).every(function (x) { return x.hand; }); });
  await STORM.test({ ps: ps, net: 'BoomNet', home: async function (P, k) { if (await P.ev('BoomNet.state.phase&&BoomNet.state.phase!=="room"&&BoomNet.state.joined') === true) return true; if (k === 0) await P.do('press("resume-net")'); else if (!await P.do('press("join")')) await P.do('press("rooms")'); return false; }, ok: ok, tag: tag, rest: 70000, play: function (ms) { return play(ps, over, ms, wrong); }, info: function () { return infos(ps); } });
  ok(!wrong.length, tag + '每支手機看到的都一樣', wrong.slice(0, 2)); var is = await infos(ps); ok(is.every(function (x) { return x.phase === 'over' && JSON.stringify(x.alive) === JSON.stringify(is[0].alive); }), tag + '大家的結果一樣'); await clean(ps, tag);
}
async function lossy(mk) {
  var tag = '訊號差：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x); }), A = ps[0], i;
  await room(ps); await A.do('press("net-start")'); await until(async function () { return (await infos(ps)).every(function (x) { return x.hand; }); });
  i = await A.i(); ok(await until(async function () { return (await A.i()).ply > i.ply; }, 9000), tag + '30 秒沒按，自動摸牌'); await all(ps, function (p) { return p.ev('__loss=0.25'); });
  ok(await play(ps, async function (is) { return is.every(function (x) { return x.phase === 'over'; }); }, 110000), tag + '掉四分之一的訊息也能玩完', await infos(ps)); await clean(ps, tag);
}
async function solo(mk) {
  var tag = '單人：', P = await phone(mk, '單人'), i, h, put = function (g) { return P.ev('(function(){var N=BoomNet.state,g=N.g;clearTimeout(N.stepTimer);clearTimeout(N.nopeTimer);' + g + ';N.v=BoomEngine.view(g);N.sec=BoomEngine.secret(g,0);N.onChange()})()'); };
  await P.do('press("setup")'); await P.shot('solo-setup'); for (var k = 0; k < 3; k++) await P.do('press("ai","-1")'); ok(!(await P.do('press("ai","-1")')), tag + '最少一個電腦'); await P.do('press("ai","1")'); ok(await P.do('press("solo")'), tag + '開始'); i = await P.i(); ok(i.cnt && i.cnt.length === 3 && i.hand.length === 8, tag + '兩個電腦、8 張牌', i);
  ok(await play([P], async function (x) { return x[0].ply >= 8; }), tag + '電腦會玩'); h = await P.i(); await P.reload(); ok(await P.do('press("resume")'), tag + '重新整理後可以繼續'); i = await P.i(); ok(i.ply >= h.ply && i.phase === 'playing', tag + '接著上一局', [h, i]);
  /* 指定局面，一個一個按 */
  await put('g.phase="play";g.pend=null;g.give=null;g.alive=[1,1,1];g.turn=0;g.left=1;g.hands=[["defuse","cat1","cat1","cat1","skip","nope","favor","future"],["nope","skip"],["attack"]];g.pile=["defuse"];g.deck=["cat5","bomb","bomb","cat4"]');
  ok(await P.do('sel("cat2")') === false && await P.do('sel("cat1")') && JSON.stringify((await P.i()).acts) === '["pair","three","draw"]', tag + '點三張一樣的貓，有出 2 張和出 3 張', (await P.i()).acts);
  await P.do('a("three")'); await P.shot('pick-who'); await P.do('a("who",1)'); await P.shot('pick-want'); ok(await P.do('a("want","skip")') && /跟 張飛 要「跳過」|跟 .* 要「跳過」/.test((await P.i()).msg), tag + '三張一樣可以指定要哪張', (await P.i()).msg);
  await put('g.phase="play";g.pend=null;g.turn=0;g.left=1;g.hands[0]=["defuse","cat1","cat2","cat3","skip","nope"];g.pile=["attack","favor"]'); await P.do('sel("cat1")'); await P.do('sel("cat1")'); await P.ev('Boom.debug().sel="";BoomNet.state.onChange()'); ok(await P.do('a("five")'), tag + '有出 5 張不同'); for (var c of ['cat1', 'cat2', 'cat3', 'skip', 'nope']) await P.do('a("mark","' + c + '")'); ok(await P.do('a("marked")') && await P.do('a("want","attack")') && (await P.i()).gp === 'nope', tag + '五張不同可以拿回出過的牌');
  await put('g.phase="play";g.pend=null;g.turn=0;g.left=1;g.hands[0]=["defuse","cat2"];g.deck=["bomb","cat1","cat2","cat3","bomb"]'); await P.do('a("draw")'); i = await P.i(); ok(i.gp === 'bomb', tag + '摸到爆炸貓', i); await sleep(3000); ok((await P.i()).gp === 'bomb', tag + '跟電腦玩不限時間'); await P.do('a("down")'); await P.do('a("down")'); await P.shot('place'); ok(/第 3 張/.test(await P.ev('document.getElementById("bm-pick").innerText')), tag + '可以選第幾張'); await P.do('a("put")'); ok(await P.ev('BoomNet.state.g.deck[2]') === 'bomb', tag + '炸彈放在第 3 張');
  ok(await play([P], async function (x) { return x[0].phase === 'over' && /贏了/.test(x[0].panel); }, 70000), tag + '玩到結束', await P.i()); await P.shot('solo-over');
  ok(await P.do('press("solo")') && (await P.i()).phase === 'playing', tag + '再玩一局'); await P.do('click("bm-menu")'); await P.do('press("help")'); await P.shot('help'); await P.do('press("menu")'); await P.do('press("hall")'); ok((await P.i()).screen === 'hall', tag + '回大廳'); ok(!DB.leaderboard || !DB.leaderboard.boom, tag + '單人的成績不上榜'); await clean([P], tag);
}
/* 看牌時間：真實速度，量電腦每一步停多久 */
async function slow(mk) {
  await all([1, 2, 3], async function (n) {
    var tag = '看牌時間多 ' + n + ' 秒：', P = await phone(mk, '看牌' + n, 393, 659, 1), t;
    await P.do('press("setup")'); if (n === 2) ok(await P.ev('document.querySelector("[data-bm=slow][aria-pressed=true]").dataset.v') === '2', tag + '沒選過就是 2 秒');
    if (n === 1) await P.do('press("slow","1")'); await P.do('press("solo")');
    if (n === 3) { await P.do('click("bm-menu")'); ok(await P.do('press("slow","3")') && /看牌\s*時間/.test((await P.i()).panel), tag + '玩到一半可以改'); await P.do('press("close")'); }
    await P.ev('(function(){var N=BoomNet.state,E=BoomEngine,last=null;window.__t=[];setInterval(function(){var g=N.g;if(!g||N.phase!=="playing")return;if(!last||last.ply!==g.ply){var now=Date.now();if(last)__t.push([last.ph,last.who,now-last.at,last.prev]);last={prev:last?last.who:0,ply:g.ply,ph:g.phase,who:g.phase==="nope"?g.pend.last:E.actor(g),at:now};}if(g.phase==="play"&&g.turn===0){g.hands[0]=["defuse","cat1"];BoomNet.act("draw");}else if(g.phase==="bomb"&&g.turn===0)BoomNet.act("place",{at:-1});else if(g.phase==="give"&&g.give.p===0)BoomNet.act("give",{c:g.hands[0][0]})},20)})()');
    await sleep(40000); await until(function () { return P.ev('__t.slice(1).some(function(x){return x[1]>0&&x[0]==="play"&&x[3]===0})'); }, 45000); t = await P.ev('__t.slice(1)'); // 牌運不好會很久沒輪到真人，等到有為止
    var ai = t.filter(function (x) { return x[1] > 0 && x[0] !== 'boom'; }), play = ai.filter(function (x) { return x[0] === 'play'; }), nope = ai.filter(function (x) { return x[0] === 'nope'; });
    console.log('    ' + tag + JSON.stringify(ai.map(function (x) { return (x[3] === 0 ? '真人後 ' : '') + x[0] + ' ' + (x[2] / 1000).toFixed(1); })));
    var me = play.filter(function (x) { return x[3] === 0; }), pc = play.filter(function (x) { return x[3] !== 0; });
    ok(pc.length && pc.every(function (x) { return x[2] >= 1650 + n * 1000 && x[2] <= 3000 + n * 1000; }), tag + '電腦動作完都有多停', pc);
    ok(me.length && me.every(function (x) { return x[2] >= 1650 && x[2] <= 3000; }), tag + '真人動作完不多停', me);
    ok(nope.every(function (x) { return x[2] >= 750 + n * 1000 && x[2] <= 4300 + n * 1000; }), tag + '電腦出的牌都有多停', nope); await P.reload(); await P.do('press("setup")');
    ok(await P.ev('document.querySelector("[data-bm=slow][aria-pressed=true]").dataset.v') === String(n), tag + '關掉重開還記得'); await clean([P], tag);
  });
}
async function board(mk) {
  var tag = '排行榜：', P = await phone(mk, '阿公', 393, 659), one = function (ts, w) { return { ts: ts, n: 3, ps: [{ n: '阿公', a: 'uncle', w: w ? 0 : 1, d: 2, x: 1 }, { n: '阿嬤<b>', a: 'aunt', w: w, d: 1, x: 0 }] }; }, n = Date.now(), t;
  await P.ev('BoomNet.state.onOver(' + JSON.stringify(one(n, 1)) + ')'); await until(function () { return DB.leaderboard; }); await sleep(200); down = true; await P.ev('BoomNet.state.onOver(' + JSON.stringify(one(n + 1, 1)) + ')'); await sleep(300); ok(await P.ev('Object.keys(BoomBoard.debug().queue).length') === 1, tag + '連不上先留在手機'); down = false;
  DB.leaderboard.boom.games.x = one(n + 2, 0); DB.leaderboard.boom.games.bad = { ts: 'x', ps: 5 }; await P.do('press("hall")'); await P.shot('hall'); await P.ev('document.getElementById("btn-hall-leaderboard").click()'); await P.ev('document.querySelector("[data-lb-game=boom]").click()');
  ok(await until(async function () { t = String(await P.ev('document.getElementById("lb-body").innerText')).replace(/\s+/g, ' '); return /阿嬤<b> 玩 3 局・拆彈 3 次・喊休想 0 次 2 勝.*阿公 你 玩 3 局・拆彈 6 次・喊休想 3 次 1 勝/.test(t); }), tag + '補送、排名和次數正確，壞資料不影響', t);
  for (var s of [[393, 659], [342, 573], [852, 345], [768, 954]]) { await P.size(s[0], s[1]); await sleep(200); var r = await P.ev('(function(){return [].filter.call(document.querySelectorAll(".lb-tabs button"),function(b){var q=b.getBoundingClientRect();return b.scrollWidth>b.clientWidth+1||q.left<0||q.right>innerWidth||q.height<28}).map(function(b){return b.innerText})})()'); ok(Array.isArray(r) && !r.length, tag + s.join('×') + ' 分頁都放得下', r); await P.shot('board-' + s[0]); }
  await clean([P], tag);
}
/* 100%、115%、iPhone 直橫、iPad */
var SIZES = [[393, 659], [342, 573], [375, 553], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1366, 768], [320, 454], [430, 880], [374, 765], [430, 739], [374, 643]]; // 後四個是使用者手機 100%、115%
async function view(mk, part) {
  await all(SIZES.filter(function (_, k) { return k % 4 === part; }), async function (s) {
    var tag = '畫面 ' + s.join('×') + '：', P = await phone(mk, '帥氣的阿公', s[0], s[1], 1), out = [], put = function (g) { return P.ev('(function(){var N=BoomNet.state,g=N.g;clearTimeout(N.stepTimer);clearTimeout(N.nopeTimer);Boom.debug().sel="";Boom.debug().ask=null;' + g + ';N.v=BoomEngine.view(g);N.sec=BoomEngine.secret(g,0);N.onChange()})()'); }, look = async function (l) { await sleep(40); var f = await P.do('fit()'); if (!Array.isArray(f) || f.length) out.push([l, f && f.slice ? f.slice(0, 3) : f]); if (/^(\d代打|\d房主代打|4輪到我|5選牌|3休想|4放炸彈|5爆炸|3結果|設定|選單|房間有電腦)$/.test(l) || (f && f.length)) await P.shot('v' + s[0] + 'x' + s[1] + '-' + l); };
    await look('首頁'); await P.do('press("setup")'); await look('設定'); await P.do('press("ready")'); await P.do('press("help")'); await look('說明'); await P.do('press("ready")'); await P.do('press("rooms")'); await P.do('press("create")'); await look('房間'); await P.do('press("ai","1")'); await look('房間有電腦');
    for (var n of [2, 3, 4, 5]) {
      await P.do('press("hall")'); if ((await P.i()).screen === 'hall') await P.enter(); await P.ev('localStorage.setItem("catmj-boom-pref",JSON.stringify({ai:' + (n - 1) + '}))'); await P.do('press("setup")'); await P.do('press("solo")');
      await put('N.mode="host";N.who.forEach(function(w,i){if(i)w.name=["張飛","家裡最會唬爛的人","關公"][i%3]});g.turn=0;g.left=4;g.atk=true;g.phase="play";g.pend=null;g.hands[0]=BoomEngine.KINDS.slice(1).concat("cat1","cat1");g.peek[0]=["bomb","defuse","cat5"];g.pile=BoomEngine.KINDS.slice(1);g.log=[[1,"did",1,0,"favor"],[2,"defused",1,-1,""]];g.seq=2'); await look(n + '輪到我'); await P.ev('window.__off=BoomNet.off;BoomNet.off=function(i){return i>0};BoomNet.state.onChange()'); await look(n + '代打'); await P.ev('window.__ha=__boomBridge.hostAvatar;__boomBridge.hostAvatar=function(s,y,o){return __ha(s,y,y||o)};BoomNet.state.onChange()'); await look(n + '房主代打'); await P.ev('BoomNet.off=window.__off;BoomNet.state.onChange()'); await look(n + '房主代打輪到我'); await P.ev('__boomBridge.hostAvatar=window.__ha;BoomNet.state.onChange()');
      await P.do('sel("cat1")'); await look(n + '選貓'); if (n === 2) { await P.do('click("bm-menu")'); await look('選單'); await P.do('press("close")'); } await P.do('a("three")'); if (n > 2) { await look(n + '選人'); await P.do('a("who",1)'); } await look(n + '選牌'); await P.do('a("back")');
      await put('g.phase="nope";g.pend={p:1,t:"three",cards:["cat1","cat1","cat1"],to:0,want:"future",n:0,last:1}'); await look(n + '休想');
      await put('g.phase="give";g.pend=null;g.give={p:0,to:1}'); await look(n + '恩惠'); await put('g.phase="bomb";g.give=null'); await look(n + '放炸彈'); await put('g.phase="boom"'); await look(n + '爆炸');
      if (n > 2) { await put('g.phase="play";g.alive[0]=0;g.turn=1'); await look(n + '出局'); }
      await put('g.alive=g.alive.map(function(x,i){return i===0?1:0});g.out=N.who.map(function(_,i){return i}).slice(1);g.winner=0;g.phase="over";N.phase="over"'); await look(n + '結果'); await P.do('press("setup")'); await P.do('press("ready")');
    }
    ok(!out.length, tag + '全部放得下、沒有互相蓋到', out.slice(0, 6)); await clean([P], tag); await P.close();
  });
}
fb.listen(0, '127.0.0.1', function () {
  T.main(async function (mk) {
    for (var n = 2; n < 6; n++) if (WHAT === 'all' || WHAT === String(n)) { DB = {}; await full(mk, n); }
    for (var x of [['trouble', trouble], ['lossy', lossy], ['storm', storm], ['solo', solo], ['slow', slow], ['board', board]]) if (WHAT === 'all' || WHAT === x[0]) { DB = {}; await x[1](mk); }
    for (var v = 0; v < 4; v++) if (WHAT === 'all' || WHAT === 'view' + v) await view(mk, v);
    console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
  }).catch(function (e) { console.error(e); process.exit(1); });
});
