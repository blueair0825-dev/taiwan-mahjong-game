#!/usr/bin/env node
/* 吹牛骰子實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕喊、抓、開骰子。
   用法：node tests/bluff-online.js [all｜2～8（幾個人玩一整局）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜solo（跟電腦玩）｜board（排行榜）｜pause1～pause3（輪到的人斷線，停下來等他）｜pauseview（等人的框，各種螢幕）｜view0～view3（各種螢幕）]
   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線和雲端都是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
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
      __pub.push([Date.now(), String(m).length]); var o = JSON.parse(m), S = BluffNet.state;
      if (o.game === 'bluff' && S.g && o.type === 'view' && o.v.g && o.v.g.phase === 'bid' && (o.v.g.dice || o.v.g.stats)) __leak.push('公開畫面有骰子');
      if (o.game === 'bluff' && S.g && o.type === 'dice') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || (S.g.left[i] && o.h === S.g.hand && o.d.some(function (d, k) { return k !== i && d; }))) __leak.push('骰子送錯人'); }
      if (window.__loss && o.game === 'bluff' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  window.D = {
    i: function () { var s = Bluff.debug(), n = BluffNet.state, v = n.v || {}; return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('bl-panel')) ? $('bl-panel').innerText : '', phase: n.phase, gp: v.phase, hand: v.hand, ply: v.ply, left: v.left, turn: v.turn, bid: v.bid, show: v.show, winner: v.winner, me: n.me, round: n.round, joined: n.joined, dice: n.dice,
      seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), ai: n.ai, per: n.per, pad: vis($('bl-pad')), foot: vis($('bl-foot')) ? $('bl-foot').innerText : '', mid: $('bl-mid').innerText.replace(/\s+/g, ' '), errs: __errs.concat(__leak) }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#bl-panel [data-bl="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    /* 真的按按鈕：照電腦的想法喊，或抓 */
    step: function () {
      var n = BluffNet.state, v = n.v; if (n.phase !== 'playing' || !v || v.phase !== 'bid' || v.turn !== n.me || !vis($('bl-pad')) || vis($('bl-panel')) || !n.dice) return false;
      var t = BluffEngine.think(v, n.dice[n.me], n.me, 'normal'); if (t.call) { $('bl-call').click(); return 'call'; }
      document.querySelector('#bl-faces [data-f="' + t.f + '"]').click(); for (var k = 0; k < 45 && parseInt($('bl-q').textContent, 10) !== t.q; k++) $(parseInt($('bl-q').textContent, 10) < t.q ? 'bl-more' : 'bl-less').click();
      if ($('bl-say').textContent !== '喊 ' + t.q + ' 個 ' + t.f) __errs.push('按鈕的字不對 ' + $('bl-say').textContent + JSON.stringify(t)); $('bl-say').click(); return 'bid';
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], ids = ['bl-seats', 'bl-mid', 'bl-mine', 'bl-pad', 'bl-foot', 'bl-next', 'bl-menu'].map($).filter(vis);
      if (vis($('bl-panel'))) { var card = document.querySelector('#bl-panel .st-card'); [].forEach.call(card.querySelectorAll('button,span,small,p,b'), function (e) { var q = r(e), c = r(card); if (q.width && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); }); [].forEach.call(card.querySelectorAll('.host-av'), function (h) { var k = r(h.querySelector('.host-tag')), n = h.parentNode.querySelector('span:not(.host-av)'); if (k.top < r(h.querySelector('.avatar')).bottom - 0.5 || n && k.bottom > r(n).top + 1) bad.push('房間裡牌子蓋到頭像或名字'); }); return bad; }
      ids.forEach(function (e, i) { var q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(e.id + ' 超出畫面 ' + Math.round(q.bottom) + '/' + H); if (e.scrollWidth > e.clientWidth + 2 || (e.id === 'bl-mid' && e.scrollHeight > e.clientHeight + 2)) bad.push(e.id + ' 內容放不下 ' + [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]);
        ids.slice(i + 1).forEach(function (o) { var p = r(o); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) bad.push(e.id + ' 蓋到 ' + o.id); }); });
      [].forEach.call(document.querySelectorAll('.bl-seat'), function (s) { var a = r(s); [].forEach.call(s.querySelectorAll('b,small,em,mark,.bl-die'), function (e) { var q = r(e); if (q.width && (q.left < a.left - 1 || q.right > a.right + 1 || q.top < a.top - 2 || q.bottom > a.bottom + 2)) bad.push('座位裡超出 ' + e.textContent); });
        [].forEach.call(s.querySelectorAll('mark'), function (m, i, all) { var q = r(m), z = r(s); if (q.top < z.top || q.bottom > z.bottom || m.scrollHeight > m.clientHeight + 1 || i && q.top < r(all[i - 1]).bottom - 0.5) bad.push('兩個牌子放不下 ' + [q.top - z.top, z.bottom - q.bottom].map(Math.round)); }); var em = s.querySelector('em'), w = s.querySelector('.bl-who'); if (em && r(w).right > r(em).left + 1) bad.push('喊的字蓋到名字'); var b = s.querySelector('b'), mk = s.querySelector('mark'); var av = s.querySelector('.host-av .avatar'); if (mk && av && r(av).width && r(mk).top < r(av).bottom - 0.5) bad.push('牌子蓋到頭像'); if (mk && mk.scrollHeight > mk.clientHeight + 1) bad.push('牌子的字被切到'); if (mk && (!vis(mk) || r(mk).width < 24 || r(mk).right > r(b).left + 1)) bad.push('房主牌子看不清楚或蓋到名字 ' + [r(mk).width, r(mk).right, r(b).left].map(Math.round)); if (r(b).width < 26 && b.scrollWidth > b.clientWidth + 1) bad.push('名字太窄 ' + b.textContent); });
      if (vis($('bl-pad'))) [].forEach.call($('bl-pad').querySelectorAll('button'), function (b) { if (b.scrollWidth > b.clientWidth + 1 || r(b).height < 34) bad.push('按鈕太小 ' + b.textContent + Math.round(r(b).height)); });
      return bad;
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; await P.pre('(' + helper + ')(' + fb.address().port + ')'); await P.pre(STORM.inject);
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-bluff").click()'); };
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
/* 照畫面玩到 f 成立；順便檢查每支手機看到的都一樣、看不到別人的骰子 */
async function play(ps, f, ms, wrong) {
  return until(async function () {
    var is = await infos(ps), x = await f(is); if (x) return x;
    if (wrong) is.forEach(function (a) { if (a.err) return; if (a.gp === 'bid' && a.me >= 0 && a.left[a.me] && a.dice && a.dice.some(function (d, k) { return d && k !== a.me; })) wrong.push('看得到別人的骰子');
      if (a.dice && a.gp === 'bid' && a.me >= 0 && a.dice[a.me] && a.dice[a.me].length !== a.left[a.me]) wrong.push('骰子數不對');
      is.forEach(function (b) { if (a.ply === b.ply && a.round === b.round && JSON.stringify([a.left, a.bid, a.turn, a.show]) !== JSON.stringify([b.left, b.bid, b.turn, b.show])) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step()'); }); if (is[0].gp === 'show') await ps[0].do('click("bl-next")'); return null;
  }, ms || 60000);
}
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、骰子沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'];

async function full(mk, n) {
  var tag = n + ' 人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], wrong = [], shots = 0, hands = 0, last = 0;
  ok(await room(ps), tag + '大家都進得了房間', await infos(ps)); await A.do('press("per","3")'); if (n < 4) await A.do('press("ai","1")');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.per === 3 && x.ai === (n < 4 ? 1 : 0); }); }), tag + '房主改設定，大家都看到'); await A.shot('room-' + n);
  ok(!(await ps[1].do('press("net-start")')), tag + '只有房主能開始'); ok(await A.do('press("net-start")'), tag + '房主開始');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && !x.panel && x.dice && x.dice[x.me]; }); }), tag + '每個人都拿到自己的骰子', await infos(ps));
  var early = await all(ps, function (p) { return p.ev('(function(){var n=BluffNet.state,p=document.getElementById("bl-pad");return n.v.phase==="bid"&&n.v.turn!==n.me&&p.offsetParent!==null})()'); }); ok(early.every(function (x) { return x === false; }), tag + '還沒輪到不能喊', early);
  var over = await play(ps, async function (is) {
    if (is[0].gp === 'show' && is[0].hand !== last) { last = is[0].hand; hands++; var s = is[0].show, r = await A.ev('(function(){var g=BluffNet.state.g,s=g.show,c=0;g.dice.forEach(function(d){d.forEach(function(x){if(x===1||x===s.f)c++})});return [c,s.count,s.hit===(c<s.q),s.loser===(c<s.q?s.p:s.by)]})()'); if (Array.isArray(r) && (r[0] !== r[1] || !r[2] || !r[3])) wrong.push(['算錯', r, s]); if (hands === 1) { await sleep(700); await ps[1].shot('show-' + n); } }
    if (is[0].gp === 'bid' && is[0].bid && shots++ === 1) await all(ps.slice(0, 2), function (p, k) { return p.shot('play-' + n + '-' + k); });
    return is.every(function (x) { return x.phase === 'over' && /贏了/.test(x.panel); });
  }, 100000, wrong);
  ok(over, tag + '玩到剩一個人（' + hands + ' 輪）', await infos(ps)); ok(!wrong.length, tag + '算數正確、每支手機同步、看不到別人的骰子', wrong.slice(0, 3)); await A.shot('over-' + n);
  var g = await infos(ps); ok(g.every(function (x) { return x.winner === g[0].winner && x.left.filter(Boolean).length === 1 && x.left[x.winner] > 0; }), tag + '每支手機的贏家一樣');
  var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則（上限 10），最大一則 ' + Math.ceil(rate.big / 1024) + ' KB', rate);
  ok(await until(function () { return DB.leaderboard && DB.leaderboard.bluff && Object.keys(DB.leaderboard.bluff.games).some(function (k) { return DB.leaderboard.bluff.games[k].ps.length === n; }); }), tag + '成績存了一次');
  await A.do('press("net-start")'); ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.round === 2 && x.phase === 'playing' && !x.panel && x.dice; }); }), tag + '可以再玩一局'); await clean(ps, tag);
}

async function trouble(mk) {
  var tag = '狀況：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], X = ps[3], i, h;
  await room([A, B, C]); await A.do('press("net-start")'); await until(async function () { return (await infos([A, B, C])).every(function (x) { return x.dice; }); });
  await X.do('press("rooms")'); await until(function () { return X.do('press("join")'); }); ok(await until(async function () { i = await X.i(); return i.phase === 'playing' && i.me === -1 && /觀戰/.test(i.foot) && !i.dice; }), tag + '中途進來先觀戰、看不到骰子', i); await X.shot('watch');
  h = await B.i(); await B.reload(); await B.do('press("rooms")'); await until(function () { return B.do('press("join")'); }); ok(await until(async function () { i = await B.i(); return i.phase === 'playing' && i.me === 1 && i.dice && (i.hand !== h.hand || JSON.stringify(i.dice[1]) === JSON.stringify(h.dice[1])); }), tag + '客人重新整理，回到原位、骰子一樣', [h, i]);
  h = await A.i(); await A.reload(); ok(await A.do('press("resume-net")'), tag + '房主重新整理後可以回房間'); ok(await until(async function () { var is = await infos([A, B, C]); return is.every(function (x) { return x.phase === 'playing' && JSON.stringify(x.left) === JSON.stringify(is[0].left) && (x.dice || x.gp !== 'bid'); }); }), tag + '房主回來，大家接著玩', await infos([A, B, C]));
  await B.ev('__T.net(false)'); ok(await until(async function () { return /斷線/.test(await A.ev('document.getElementById("bl-seats").innerText')); }, 6000), tag + '有人斷線，畫面寫斷線'); await A.shot('away');
  ok(await until(async function () { await all([A, C], function (p) { return p.do('step()'); }); if ((await A.i()).gp === 'show') await A.do('click("bl-next")'); return A.ev('!!(function(){var b=document.querySelector("#wait-box [data-wait=more]");if(!b||!b.offsetHeight)return 0;b.click();return 1})()'); }, 30000), tag + '輪到斷線的人會停下來，房主按不等了');
  i = (await A.i()).hand; ok(await play([A, C], async function (is) { return is[0].hand >= i + 2; }, 30000), tag + '不等了之後由電腦幫他玩，不會再問、不會卡住'); await B.ev('__T.net(true)');
  ok(await until(async function () { return !/代打|斷線/.test(await A.ev('document.getElementById("bl-seats").innerText')) && (await B.i()).hand === (await A.i()).hand; }, 8000), tag + '連回來就自己玩');
  await A.ev('__T.net(false)'); ok(await until(async function () { return /房主斷線/.test((await C.i()).foot); }, 6000), tag + '房主斷線，客人看得到提示'); await A.ev('__T.net(true)'); ok(await until(async function () { return !/房主斷線/.test((await C.i()).foot); }, 6000), tag + '房主回來就恢復');
  await C.do('click("bl-menu")'); await C.do('press("hall")'); ok(/再按一次/.test((await C.i()).panel), tag + '離開先問一次'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 3; }), tag + '客人離開回大廳');
  i = (await A.i()).hand; ok(await play([A, B], async function (is) { return is[0].hand > i || is[0].phase === 'over'; }, 30000), tag + '離開的人由電腦代打，遊戲繼續');
  if ((await A.i()).phase === 'playing') { await A.do('click("bl-menu")'); await A.shot('menu'); await A.do('press("stop")'); await A.do('press("stop")'); } else await A.do('press("net-start")');
  if ((await A.i()).phase === 'room') ok(await until(async function () { return (await infos([A, B, X])).every(function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }); }), tag + '房主結束這局，大家回到房間', await infos([A, B, X]));
  if ((await A.i()).phase === 'room') await A.do('press("net-start")'); ok(await until(async function () { return (await X.i()).me >= 0; }), tag + '觀戰的人下一局就能玩');
  await A.do('click("bl-menu")'); await A.do('press("hall")'); await A.do('press("hall")'); ok(await until(async function () { var is = await infos([B, X]); return (await A.i()).screen === 'hall' && is.every(function (x) { return x.joined && x.seats.length === 2; }) && (await all([B, X], function (p) { return p.ev('BluffNet.isHost()'); })).filter(function (h) { return h === true; }).length === 1; }), tag + '房主離開，換別人當房主，房間還在', await infos([B, X])); await clean(ps, tag);
}
var STORM = require('./storm.js');
/* 整局亂斷線 */
async function storm(mk) {
  var tag = '亂斷線：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), wrong = [], over = async function (is) { return is.every(function (x) { return x.phase === 'over'; }); };
  await room(ps); await ps[0].do('press("net-start")'); await until(async function () { return (await infos(ps)).every(function (x) { return x.dice; }); });
  await STORM.test({ ps: ps, net: 'BluffNet', home: async function (P, k) { if (await P.ev('BluffNet.state.phase&&BluffNet.state.phase!=="room"&&BluffNet.state.joined') === true) return true; if (k === 0) await P.do('press("resume-net")'); else if (!await P.do('press("join")')) await P.do('press("rooms")'); return false; }, ok: ok, tag: tag, rest: 90000, play: function (ms) { return play(ps, over, ms, wrong); }, info: function () { return infos(ps); } });
  ok(!wrong.length, tag + '每支手機看到的都一樣', wrong.slice(0, 2)); await clean(ps, tag);
}
/* 輪到的人斷線：停住倒數等他，回來接著數；房主可以按「不等了」 */
function box(P) { return P.ev('(function(){var e=document.getElementById("wait-box");if(!e||!e.offsetHeight)return null;var k=e.firstChild.children,b=k[3];return {title:k[0].textContent,more:b.offsetHeight?b.textContent:""}})()'); }
function more(P) { return P.ev('(function(){var b=document.querySelector("#wait-box [data-wait=more]");if(!b||!b.offsetHeight)return false;var q=b.getBoundingClientRect();if(document.elementFromPoint(q.left+q.width/2,q.top+q.height/2)!==b)return false;b.click();return true})()'); }
function secs(P) { return P.ev('BluffNet.left()/1000'); }
function offs(P) { return P.ev('BluffNet.state.who.map(function(w,i){return BluffNet.off(i)}).join("")'); }
/* 玩到輪到第 k 個人（who：現在會自己按的手機）。avoid：不可以跳框 */
async function turnOf(ps, k, who, avoid) {
  return until(async function () { var i = await ps[0].i(); if (i.phase === 'over') { await ps[0].do('press("net-start")'); return false; } if (i.gp === 'bid' && i.turn === k) return true;
    if (avoid && await box(ps[0])) avoid.push(i.turn); await all(who || ps, function (p) { return p.do('step()'); }); if (i.gp === 'show') await ps[0].do('click("bl-next")'); return false; }, 40000);
}
async function table(mk, tag, names) {
  var ps = await all(names, function (x) { return phone(mk, x); }); await room(ps); await ps[0].do('press("net-start")'); ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.dice; }); }), tag + '開始了'); return ps;
}
async function pause1(mk) {
  var tag = '停住：', ps = await table(mk, tag, NAMES.slice(0, 3)), A = ps[0], B = ps[1], C = ps[2], a, b, t, i;
  await turnOf(ps, 1); await until(async function () { return (await secs(A)) < 24; }); t = await secs(A); await B.ev('__T.net(false)'); i = await A.i();
  ok(await until(async function () { return (a = await box(A)) && (b = await box(C)); }, 5000), tag + '大家都跳框'); ok(a && a.title === '阿嬤 斷線了，等他回來…' && a.more === '不等了，電腦幫他玩' && b.title === a.title && !b.more, tag + '只有房主有「不等了」', [a, b]); await A.shot('pause-host'); await C.shot('pause-guest');
  ok(await offs(A) === '020' && await offs(C) === '020', tag + '牌子寫斷線', [await offs(A), await offs(C)]); await sleep(12000); var j = await A.i(); ok(j.ply === i.ply && j.turn === 1 && !(await secs(A)) && !(await secs(C)) && await box(A), tag + '等了一分半還是停著，不會自己跳過', [i, j]);
  await B.ev('__T.net(true)'); ok(await until(async function () { return !await box(A) && !await box(C) && !await box(B); }, 5000), tag + '回來就收框'); a = [await secs(A), await secs(B), await secs(C)]; ok(a.every(function (x) { return x > t - 7 && x < t + 3; }), tag + '從斷線時剩的 ' + Math.round(t) + ' 秒接著數', a);
  ok(await until(function () { return B.do('step()'); }, 2000) && await until(async function () { return (await A.i()).ply > i.ply; }, 3000), tag + '回來可以自己喊');
  await turnOf(ps, 1); i = await A.i(); await until(async function () { var x = await secs(A); return x > 0 && x < 9; }); await B.ev('__T.net(false)'); // 剩不到 9 秒才斷線：時間到的時候還沒確定斷線
  ok(await until(function () { return box(A); }, 5000) && (await A.i()).ply === i.ply, tag + '快到時間才斷線，沒有被亂喊'); await B.ev('__T.net(true)'); ok(await until(async function () { return !await box(A); }, 5000), tag + '第二次回來'); t = await secs(A); ok(t > 7 && t <= 11.5, tag + '剩不到 10 秒，給他 10 秒', t);
  /* 別人斷線又回來，不會動到正在想的人的倒數 */
  await B.do('step()'); await turnOf(ps, 2); await turnOf(ps, 1); i = await A.i(); await C.ev('__T.net(false)'); ok(await until(async function () { return await offs(A) === '002'; }, 5000) && !await box(A), tag + '沒輪到的人斷線，不跳框'); t = await secs(A); await C.ev('__T.net(true)'); await until(async function () { return await offs(A) === '000'; }, 5000); a = await secs(A); ok(a > 0 && a < t && (await A.i()).ply === i.ply, tag + '別人回來，正在想的人不會重拿 30 秒', [t, a]); await clean(ps, tag);
}
async function pause2(mk) {
  var tag = '不等了：', ps = await table(mk, tag, NAMES.slice(0, 4)), A = ps[0], B = ps[1], C = ps[2], X = ps[3], here = [A, B, X], i, bad2 = [];
  await turnOf(ps, 0); await C.ev('__T.net(false)'); await until(async function () { return await offs(A) === '0020'; }, 5000); ok(await turnOf(ps, 2, here) && await until(function () { return box(A); }, 2000), tag + '輪到他才停'); i = await A.i();
  ok(!await more(B) && await more(A), tag + '房主按「不等了」'); ok(await until(async function () { return !await box(A) && !await box(B) && await offs(B) === '0010'; }, 2000), tag + '框收掉，牌子改代打'); ok(await until(async function () { return (await A.i()).ply > i.ply; }, 4000), tag + '電腦幫他玩');
  for (var k = 0; k < 2; k++) { await turnOf(ps, 3, here, bad2); await turnOf(ps, 2, here, bad2); await sleep(300); if (await box(A)) bad2.push('又問'); } ok(!bad2.length, tag + '之後輪到他不會再問', bad2);
  await C.ev('__T.net(true)'); ok(await until(async function () { return await offs(A) === '0000'; }, 5000), tag + '他回來就恢復'); ok(await turnOf(ps, 2, here) && await until(async function () { return (await C.i()).pad; }, 3000), tag + '換他自己玩');
  await C.ev('__T.net(false)'); ok(await until(function () { return box(A); }, 5000), tag + '再斷線會再等他'); await C.ev('__T.net(true)'); await until(async function () { return !await box(A); }, 5000);
  await turnOf(ps, 1); await B.ev('BluffNet.setAuto(true)'); await until(async function () { return (await offs(A)).charAt(1) === '1'; }, 3000); await B.ev('__T.net(false)'); bad2 = []; await turnOf(ps, 2, [A, C, X], bad2); await turnOf(ps, 1, [A, C, X], bad2); await turnOf(ps, 2, [A, C, X], bad2); ok(!bad2.length, tag + '自己開代打的人斷線不用等', bad2); await B.ev('__T.net(true)'); await until(async function () { return (await A.i()).seats.join().indexOf('斷') < 0; }, 5000);
  await turnOf(ps, 3, [A, C, X]); i = await A.i(); await X.ev('BluffNet.leave()'); ok(await until(async function () { return (await A.i()).ply > i.ply; }, 4000) && !await box(A), tag + '輪到的人自己離開，電腦馬上接'); await clean([A, B, C], tag);
}
async function pause3(mk) {
  var tag = '房主斷線：', ps = await table(mk, tag, NAMES.slice(0, 3)), A = ps[0], B = ps[1], C = ps[2], W = await phone(mk, '媽媽'), b, i, t;
  await W.do('press("rooms")'); await until(function () { return W.do('press("join")'); }); await until(async function () { return (await W.i()).joined; }); await turnOf(ps, 1); await B.reload(); ok(await until(async function () { return (await B.i()).screen && await B.do('press("rooms")'); }, 5000), tag + '輪到的人重新整理');
  await sleep(2600); b = await box(W); ok(b && /阿嬤 斷線了/.test(b.title) && !b.more, tag + '觀戰的人也看得到框，沒有「不等了」', b); i = await A.i(); await until(function () { return B.do('press("join")'); }, 5000); ok(await until(async function () { var x = await B.i(); return x.me === 1 && x.pad && !await box(A) && !await box(W); }, 5000) && (await A.i()).ply === i.ply, tag + '進來就接著玩', await B.i());
  await turnOf(ps, 0); i = await A.i(); t = await secs(A); await A.ev('__T.net(false)'); ok(await until(async function () { return await B.ev('BluffNet.isHost()'); }, 12000), tag + '輪到房主時他斷線，60 秒後換人'); b = await until(function () { return box(B); }, 3000); ok(b && b.title === '阿公 斷線了，等他回來…' && b.more, tag + '新房主看到框和「不等了」', b); b = await box(C); ok(b && !b.more && (await B.i()).ply === i.ply, tag + '沒有幫舊房主亂喊', b);
  await A.ev('__T.net(true)'); ok(await until(async function () { return !await box(B) && (await A.i()).joined && (await A.i()).pad; }, 9000), tag + '舊房主回來，還是他喊', await A.i()); b = await secs(B); ok(b > Math.min(9, t - 7) && b < t + 3, tag + '舊房主也是接著剛剛的時間數', [t, b]); ok(await A.do('step()') && await until(async function () { return (await B.i()).ply > i.ply; }, 3000), tag + '舊房主喊得出去');
  ps = [B, A, C]; await turnOf(ps, 2, ps); await C.ev('__T.net(false)'); await until(function () { return box(B); }, 5000); await more(B); await until(async function () { return (await B.i()).turn !== 2 || (await B.i()).gp !== 'bid'; }, 4000); await B.ev('__T.net(false)'); ok(await until(async function () { return A.ev('BluffNet.isHost()'); }, 14000), tag + '再換一次房主'); ps = [A]; b = [];
  await B.ev('__T.net(true)'); await until(async function () { return (await B.i()).joined && (await offs(A)).charAt(1) === '0'; }, 9000); ps = [A, B]; await turnOf(ps, 1, ps); await turnOf(ps, 2, ps); await sleep(400); ok(!await box(A), tag + '換了房主，「不等了」還算數', await box(A)); await clean([A, B, W], tag);
}
/* 框和按鈕每種螢幕都放得下、按得到 */
async function pauseview(mk) {
  var P = await phone(mk, '阿公', 393, 659), out = []; await P.do('press("rooms")'); await P.do('press("create")'); await P.do('press("ai","1")'); await P.do('press("net-start")');
  await P.ev('(function(){var N=BluffNet.state;clearTimeout(N.stepTimer);N.seats.push({id:"zz",name:"家裡最會唬爛的人啦",avatar:"aunt",on:false,seen:0});N.who[1]={id:"zz",name:"家裡最會唬爛的人啦",avatar:"aunt"};N.g.turn=1;N.v=BluffEngine.view(N.g);N.due=0;N.onChange()})()');
  for (var s of SIZES) { await P.size(s[0], s[1]); await until(function () { return box(P); }, 2000); await sleep(150); var r = await P.ev('(function(){var c=document.querySelector("#wait-box .wait-card"),q=c.getBoundingClientRect(),o=[];if(q.left<0||q.top<0||q.right>innerWidth||q.bottom>innerHeight)o.push("框超出");if(c.scrollHeight>c.clientHeight+1)o.push("框裡要捲");[].forEach.call(c.querySelectorAll("button"),function(b){if(!b.offsetHeight)return;var z=b.getBoundingClientRect();if(b.scrollWidth>b.clientWidth+1||z.height<40||document.elementFromPoint(z.left+z.width/2,z.top+z.height/2)!==b)o.push("按不到 "+b.textContent)});return o.concat(c.querySelectorAll("button").length<2?["沒按鈕"]:[])})()'); if (!r || r.length) out.push(s.join('x') + ' ' + r); var f = await P.do('fit()'); if (f.length) out.push(s.join('x') + ' 桌面 ' + f.slice(0, 2)); if (s[0] === 430 || s[0] === 320 || s[0] === 667) await P.shot('pausebox-' + s.join('x')); }
  ok(!out.length, '等人的框：' + SIZES.length + ' 種螢幕都放得下', out);
}
async function lossy(mk) {
  var tag = '訊號差：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x); }), A = ps[0], i;
  await room(ps); await A.do('press("per","3")'); await A.do('press("net-start")'); await until(async function () { return (await infos(ps)).every(function (x) { return x.dice; }); });
  i = await A.i(); ok(await until(async function () { return (await A.i()).ply > i.ply; }, 9000), tag + '30 秒沒按，自動喊'); await all(ps, function (p) { return p.ev('__loss=0.25'); });
  ok(await play(ps, async function (is) { return is.every(function (x) { return x.phase === 'over'; }); }, 90000), tag + '掉四分之一的訊息也能玩完', await infos(ps)); await clean(ps, tag);
}
async function solo(mk) {
  var tag = '單人：', P = await phone(mk, '單人'), i, h; await P.do('press("setup")'); await P.shot('solo-setup'); await P.do('press("per","3")'); await P.do('press("level","easy")'); for (var k = 0; k < 3; k++) await P.do('press("ai","-1")');
  ok(!(await P.do('press("ai","-1")')), tag + '最少一個電腦'); await P.do('press("ai","1")'); ok(await P.do('press("solo")'), tag + '開始'); i = await P.i(); ok(i.left && i.left.length === 3 && i.left[0] === 3, tag + '兩個電腦、每人 3 顆', i);
  ok(await play([P], async function (x) { return x[0].hand >= 2; }), tag + '電腦會喊、會抓'); h = await P.i(); await P.reload(); ok(await P.do('press("resume")'), tag + '重新整理後可以繼續'); i = await P.i(); ok(i.hand >= h.hand && i.phase === 'playing', tag + '接著上一局', [h, i]);
  ok(await play([P], async function (x) { return x[0].phase === 'over' && /贏了/.test(x[0].panel); }, 70000), tag + '玩到結束'); await P.shot('solo-over'); ok(await P.do('press("peek")') && await P.do('click("bl-next")') && /贏了/.test((await P.i()).panel), tag + '可以看骰子再回來看結果');
  ok(await P.do('press("solo")') && (await P.i()).phase === 'playing', tag + '再玩一局'); await until(async function () { return (await P.i()).pad; }, 20000); i = await P.i(); if (i.bid) { await P.ev('(function(){var i=0;while(i++<45)document.getElementById("bl-less").click()})()'); await P.do('click("bl-say")'); ok((await P.i()).ply === i.ply, tag + '喊太小會擋下來'); }
  await sleep(5000); ok((await P.i()).ply === i.ply, tag + '跟電腦玩不限時間'); await P.do('click("bl-menu")'); await P.do('press("help")'); await P.shot('help'); await P.do('press("menu")'); await P.do('press("hall")'); ok((await P.i()).screen === 'hall', tag + '回大廳'); ok(!DB.leaderboard || !DB.leaderboard.bluff, tag + '單人的成績不上榜'); await clean([P], tag);
}
async function board(mk) {
  var tag = '排行榜：', P = await phone(mk, '阿公', 393, 659), one = function (ts, w) { return { ts: ts, n: 3, ps: [{ n: '阿公', a: 'uncle', w: w ? 0 : 1, c: 3, h: 2, b: 4 }, { n: '阿嬤<b>', a: 'aunt', w: w, c: 1, h: 0, b: 1 }] }; }, n = Date.now(), t;
  await P.ev('BluffNet.state.onOver(' + JSON.stringify(one(n, 1)) + ')'); await until(function () { return DB.leaderboard; }); await sleep(200); down = true; await P.ev('BluffNet.state.onOver(' + JSON.stringify(one(n + 1, 1)) + ')'); await sleep(300); ok(await P.ev('Object.keys(BluffBoard.debug().queue).length') === 1, tag + '連不上先留在手機'); down = false;
  DB.leaderboard.bluff.games.x = one(n + 2, 0); DB.leaderboard.bluff.games.bad = { ts: 'x', ps: 5 }; await P.do('press("hall")'); await P.ev('document.getElementById("btn-hall-leaderboard").click()'); await P.ev('document.querySelector("[data-lb-game=bluff]").click()');
  ok(await until(async function () { t = String(await P.ev('document.getElementById("lb-body").innerText')).replace(/\s+/g, ' '); return /阿嬤<b> 玩 3 局・抓中 0 次・唬過 3 次 2 勝.*阿公 你 玩 3 局・抓中 6 次・唬過 12 次 1 勝/.test(t); }), tag + '補送、排名和次數正確，壞資料不影響', t); ok(Object.keys(DB.leaderboard.bluff.games).length === 4, tag + '補送成功，沒有重複');
  for (var s of [[393, 659], [342, 573], [852, 345], [768, 954]]) { await P.size(s[0], s[1]); await sleep(200); var r = await P.ev('(function(){return [].filter.call(document.querySelectorAll(".lb-tabs button"),function(b){var q=b.getBoundingClientRect();return b.scrollWidth>b.clientWidth+1||q.left<0||q.right>innerWidth||q.height<28}).map(function(b){return b.innerText})})()'); ok(Array.isArray(r) && !r.length, tag + s.join('×') + ' 七個分頁都放得下', r); await P.shot('board-' + s[0]); }
  await P.ev('document.querySelector("[data-lb-game=mahjong]").click()'); ok(await P.ev('!!document.querySelector("[data-lb-type=human]")'), tag + '切回麻將正常'); await clean([P], tag);
}
/* 100%、115%、iPhone 直橫、iPad：人少人多、輪到我、開骰子、結果 */
var SIZES = [[393, 659], [342, 573], [375, 553], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1366, 768], [320, 454], [430, 880], [374, 765], [430, 739], [374, 643]]; // 後四個是使用者手機 100%、115%
async function view(mk, part) {
  for (var s of SIZES.filter(function (_, k) { return k % 4 === part; })) {
    var tag = '畫面 ' + s.join('×') + '：', P = await phone(mk, '帥氣的阿公', s[0], s[1], 1), out = [], put = function (g) { return P.ev('(function(){var N=BluffNet.state;clearTimeout(N.stepTimer);' + g + '})()'); }, look = async function (l) { await sleep(120); var f = await P.do('fit()'); if (!Array.isArray(f) || f.length) out.push([l, f && f.slice ? f.slice(0, 3) : f]); await P.shot('v' + s[0] + 'x' + s[1] + '-' + l); };
    await look('首頁'); await P.do('press("setup")'); await look('設定'); await P.do('press("ready")'); await P.do('press("rooms")'); await P.do('press("create")'); await look('房間');
    for (var n of [2, 4, 6, 8]) {
      await P.do('press("hall")'); if ((await P.i()).screen === 'hall') await P.enter(); await P.ev('localStorage.setItem("catmj-bluff-pref",JSON.stringify({ai:' + (n - 1) + ',per:5}))'); await P.do('press("setup")'); await P.do('press("solo")');
      await put('var g=N.g;g.turn=0;g.bid={q:' + (n * 5 - 2) + ',f:4,p:' + (n - 1) + '};g.hist=N.who.map(function(_,i){return [i,' + (n * 5 - 2) + ',4]});g.left[1]=' + (n > 2 ? 0 : 5) + ';if(!g.left[1])g.dice[1]=[];g.ply=3;N.mode="host";N.who.forEach(function(w,i){if(i)w.name=["張飛","家裡最會唬爛的人","關公"][i%3]});N.v=BluffEngine.view(g);N.dice=BluffEngine.secret(g,0);N.onChange()'); await look(n + '人輪到我');
      await P.ev('window.__off=BluffNet.off;BluffNet.off=function(i){return i>0};BluffNet.state.onChange()'); var hit = await P.ev('(function(){return [].map.call(document.querySelectorAll("#bl-seats .bl-seat"),function(x){var a=x.querySelector("small"),e=x.querySelector("em"),g=document.createRange();if(!e||!e.offsetWidth)return 0;g.selectNodeContents(a);return Math.round(g.getBoundingClientRect().right-e.getBoundingClientRect().left)}).filter(function(d){return d>0})})()'); if (!Array.isArray(hit) || hit.length) out.push([n + '人代打蓋到喊的數字', hit]); await look(n + '人代打'); await P.ev('window.__ha=__bluffBridge.hostAvatar;__bluffBridge.hostAvatar=function(s,y,o){return __ha(s,y,y||o)};BluffNet.state.onChange()'); await look(n + '人房主代打'); await P.ev('__bluffBridge.hostAvatar=window.__ha;BluffNet.state.onChange()'); await P.ev('BluffNet.off=window.__off;BluffNet.state.onChange()');
      await put('N.v.turn=2%N.v.n;N.onChange()'); if (n > 2) await look(n + '人等別人');
      if (n > 2) { await put('var g=N.g;N.v.left[0]=0;N.dice=g.dice;N.onChange()'); await look(n + '人我出局'); await put('N.v.left[0]=5'); }
      await put('var g=N.g;g.turn=0;BluffEngine.call(g,0);N.due=Date.now()+99999;N.v=BluffEngine.view(g);N.onChange()'); await until(function () { return P.do('click("nope")||document.querySelector(".bl-lose")!==null'); }, 12000); await look(n + '人開骰子'); await P.ev('BluffNet.off=function(i){return i>0};BluffNet.state.onChange()'); await look(n + '人開骰子代打'); await P.ev('window.__ha=__bluffBridge.hostAvatar;__bluffBridge.hostAvatar=function(s,y,o){return __ha(s,y,y||o)};BluffNet.state.onChange()'); await look(n + '人開骰子房主代打'); await P.ev('__bluffBridge.hostAvatar=window.__ha;BluffNet.state.onChange()'); await P.ev('BluffNet.off=window.__off;BluffNet.state.onChange()');
      await put('var g=N.g;g.left=g.left.map(function(x,i){return i?0:1});g.out=N.who.map(function(_,i){return i}).slice(1);BluffEngine.next(g);N.phase="over";N.v=BluffEngine.view(g);N.onChange()'); await look(n + '人結果'); await P.do('press("setup")'); await P.do('press("ready")');
    }
    ok(!out.length, tag + '全部放得下、沒有互相蓋到', out.slice(0, 5)); await clean([P], tag); await P.close();
  }
}
fb.listen(0, '127.0.0.1', function () {
  T.main(async function (mk) {
    if (/^\d$/.test(WHAT)) await full(mk, Number(WHAT));
    if (WHAT === 'all') for (var n = 2; n < 9; n++) await full(mk, n);
    for (var x of [['trouble', trouble], ['lossy', lossy], ['pause1', pause1], ['pause2', pause2], ['pause3', pause3], ['pauseview', pauseview], ['storm', storm], ['solo', solo], ['board', board]]) if (WHAT === 'all' || WHAT === x[0]) { if (WHAT === 'all') DB = {}; await x[1](mk); }
    for (var v = 0; v < 4; v++) if (WHAT === 'all' || WHAT === 'view' + v) await view(mk, v);
    console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
  }).catch(function (e) { console.error(e); process.exit(1); });
});
