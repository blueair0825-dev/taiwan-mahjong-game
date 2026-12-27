#!/usr/bin/env node
/* 換房主測試：房主不見滿 60 秒換下一個人、第 30 秒開始倒數、回來不會有兩個房主、自己離開馬上換、離開先問一次。
   用法：node tests/heir.js bluff [all｜gone｜back｜leave｜tie｜room｜chaos｜view]   SHOTS=資料夾 會存截圖，SEED=數字 重演同一種亂斷。
   連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), STORM = require('./storm.js'), WHAT = process.argv[2] || 'bluff', PART = process.argv[3] || 'all', bad = 0, until = T.until, sleep = T.sleep, K = 8;
/* auto：輪到我就用合規則的動作走一步；same：每支手機應該一樣的東西 */
var G = {
  bluff: { net: 'BluffNet', ui: 'Bluff', seats: 'bl-seats', seat: 'bl-seat', n: 4, same: '[N.round,N.v&&[N.v.left,N.v.bid,N.v.turn,N.v.ply]]', mine: 'JSON.stringify(N.dice&&N.dice[N.me])', set: 'NET.setRoom({ai:1,per:3})',
    auto: '(function(){var v=N.v;if(N.phase!=="playing"||!v)return 0;if(v.phase==="show"){NET.skip();return 1}if(v.turn!==N.me||!N.dice)return 0;var t=BluffEngine.think(v,N.dice[N.me],N.me,"normal");return t.call?NET.act("call"):NET.act("bid",{q:t.q,f:t.f})})()' }
,
  boom: { net: 'BoomNet', ui: 'Boom', seats: 'bm-seats', seat: 'bm-seat', n: 4, same: '[N.round,N.v&&[N.v.cnt,N.v.alive,N.v.turn,N.v.phase,N.v.ply]]', mine: 'JSON.stringify(N.sec&&N.sec.hand)', set: 'NET.setRoom({ai:1})',
    auto: '(function(){var v=N.v,E=BoomEngine,t;if(N.phase!=="playing"||!v||!N.sec||N.me<0||NET.needHand()||!v.alive[N.me])return 0;if(v.phase==="nope")return E.wantNope(v,N.sec.hand,N.me,"normal")?NET.act("nope"):0;if(E.actor(v)!==N.me)return 0;if(v.phase==="give")return NET.act("give",{c:E.cheapest(N.sec.hand)});if(v.phase==="bomb")return NET.act("place",{at:-1});if(v.phase!=="play")return 0;t=E.think(v,N.sec,N.me,"normal");return t.draw?NET.act("draw"):NET.act("play",{c:t.cards,to:t.to,want:t.want})})()' }
}[WHAT];
if (!G) { console.error('還沒接換房主：' + WHAT); process.exit(1); }
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 900))); if (!c) bad++; return !!c; }
function all(ps, f) { return Promise.all(ps.map(f)); }
function helper() {
  var f0 = window.fetch; window.fetch = function (u, o) { return /firebasedatabase/.test(String(u)) ? Promise.reject(new Error('擋掉')) : f0.call(window, u, o); };
  window.__toasts = []; document.addEventListener('DOMContentLoaded', function () { var t = document.getElementById('toast'); if (t) new MutationObserver(function () { __toasts.push(t.textContent); }).observe(t, { childList: true, characterData: true, subtree: true }); }); window.__box = function () { var e = document.getElementById('wait-box'); if (!e || !e.offsetHeight) return null; var c = e.firstChild.children, t = function (x) { return x.offsetHeight ? x.textContent : ''; }; return { title: t(c[0]), num: Number(t(c[1])) || 0, sub: t(c[2]), ask: !!e.lastChild.offsetHeight }; };
  window.__wait = function (k) { var b = document.querySelector('#wait-box [data-wait=' + k + ']'); if (!b || !b.offsetHeight) return false; var q = b.getBoundingClientRect(); if (document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2) !== b) return false; b.click(); return true; };
}
async function phone(mk, name, w, h) {
  var P = await mk(name, w || 390, h || 700, K, true); P.name = name; await P.pre('(' + helper + ')()'); await P.pre(STORM.inject);
  P.x = function (code) { return P.ev('(function(){var NET=' + G.net + ',N=NET.state;return ' + code + '})()'); }; P.box = function () { return P.ev('__box()'); };
  P.s = function () { return P.x('{mode:N.mode,host:(N.seats.filter(function(s){return s.id===N.hostId})[0]||{}).name,epoch:N.epoch,phase:N.phase,joined:N.joined,lost:N.lost,me:N.me,seats:N.seats.map(function(s){return s.name+(s.on?"":"斷")}),same:' + G.same + ',screen:__mjPerf.state.screen,quiet:Date.now()-N.lastHost}'); };
  P.hall = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); };
  P.kill = function () { return P.send('Page.navigate', { url: 'about:blank' }); }; await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.hall(); return P;
}
async function room(ps, start) {
  await ps[0].ev(G.ui + '.back(false)'); for (var k = 1; k < ps.length; k++) { var id = await ps[0].x('N.token'); await until(async function () { if (await ps[k].x('!!N.mode')) return true; if (await ps[k].x('NET.rooms().some(function(r){return r.roomId===' + JSON.stringify(id) + '})')) await ps[k].ev(G.ui + '.joinRoom(' + JSON.stringify(id) + ')'); return false; }, 9000); await until(function () { return ps[0].x('N.seats.length===' + (k + 1)); }, 9000); }
  var sat = await until(async function () { return (await all(ps, function (p) { return p.x('N.joined&&N.seats.length===' + ps.length); })).every(function (x) { return x === true; }); }, 9000); ok(sat, '（準備）大家都進房間', [await states(ps), await all(ps, function (p) { return p.ev('__toasts'); })]);
  if (G.set) await ps[0].x(G.set); if (start) { await ps[0].x('NET.start()'); await until(async function () { return (await all(ps, function (p) { return p.x('N.phase==="playing"&&!!N.v'); })).every(function (x) { return x === true; }); }, 9000); await sleep(400); }
}
function states(ps) { return all(ps, function (p) { return p.s(); }); }
function oneHost(ps, name, ms) { // 只有一個房主、大家都知道是誰、沒人卡在斷線、畫面一樣
  return until(async function () { var s = await states(ps); return s.every(function (x) { return x.joined && !x.lost && x.host && (!name || x.host === name) && x.host === s[0].host && x.epoch === s[0].epoch && JSON.stringify(x.same) === JSON.stringify(s[0].same); }) && s.filter(function (x) { return x.mode === 'host'; }).length === 1 && s; }, ms || 6000);
}
function finish(ps, ms) { return until(async function () { var s = await states(ps); if (s.every(function (x) { return x.phase === 'over'; })) return true; await all(ps, function (p) { return p.x(G.auto); }); return false; }, ms || 60000); }
async function clean(ps, tag) { for (var p of ps) { var e = await p.ev('window.__errs||[]'); ok(Array.isArray(e) && !e.length, tag + p.name + ' 沒有程式錯誤', e); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽'];

/* 房主整個不見：倒數、換人、玩到完、舊房主回來 */
async function gone(mk) {
  var tagged = function (list) { return all(list, function (p) { return p.ev('[].map.call(document.querySelectorAll("#' + G.seats + ' .host-av:not(.off-av) mark"),function(m){return m.closest(".' + G.seat + '").querySelector("b").textContent}).join()'); }); }, tag = '房主不見：', ps = await all(NAMES, function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], D = ps[3], rest = [B, C, D], b, first = null, num = null, at = null, n = 0, s;
  await room(ps, true); s = await tagged(ps); ok(s.join('/') === '我/阿公/阿公/阿公', tag + '每支手機的「房主」牌子都在阿公', s); await A.kill();
  await until(async function () { // 記下框和倒數第一次出現的時間
    var q = await B.x('N.mode==="host"?-1:Date.now()-N.lastHost'); b = await B.box(); if (q < 0) return true; if (b && first === null) { first = q; ok(/阿公 斷線了，等他回來/.test(b.title) && !b.num, tag + '先寫等他回來，還沒有數字', b); await B.shot(WHAT + '-wait'); } if (b && b.num && num === null) { num = q; at = b; await sleep(700); await B.shot(WHAT + '-count'); await C.shot(WHAT + '-count-2'); } n = Math.max(n, q); return false;
  }, 14000);
  ok(first >= 14000 && first < 20000, tag + '約 15 秒才跳框（' + Math.round(first / 1000) + ' 秒）'); ok(num >= 29000 && num < 34000 && at.num > 25 && at.num <= 30, tag + '第 30 秒開始從 30 倒數', [num, at]); ok(at && /秒後換你當房主/.test(at.sub), tag + '要接手的人看到「換你」', at); ok(n >= 56000, tag + '不到 60 秒不會換（最後一次看到 ' + Math.round(n / 1000) + ' 秒）');
  s = await oneHost(rest, '阿嬤'); ok(s, tag + '換下一位阿嬤，只有一個房主、大家一樣', await states(rest)); ok(await until(async function () { return !(await all(rest, function (p) { return p.box(); })).some(Boolean); }, 400), tag + '換好框就不見'); s = await until(async function () { var x = await tagged(rest); return x.join('/') === '我/阿嬤/阿嬤' && x; }, 1500); ok(s, tag + '換人後牌子跟著到阿嬤', await tagged(rest)); s = await all(rest, function (p) { return p.ev('[].map.call(document.querySelectorAll("#' + G.seats + ' .off-av"),function(m){return m.textContent+m.closest(".' + G.seat + '").querySelector("b").textContent}).join()'); }); ok(s.join('/') === '代打阿公/代打阿公/代打阿公', tag + '斷線的阿公頭像貼「代打」', s); await sleep(500); await C.shot(WHAT + '-tag'); await B.shot(WHAT + '-after'); s = await oneHost(rest, '阿嬤');
  ok(s && s[0].seats.indexOf('阿公斷') >= 0 && s[0].epoch === 1, tag + '阿公的位子留著', s && s[0]);
  await A.go(); await A.hall(); ok(await until(function () { return A.ev('(function(){var b=document.querySelector("#hall-again [data-again=go]:not([disabled])");if(!b)return false;b.click();return true})()'); }, 9000), tag + '舊房主從大廳卡片回來'); s = await oneHost(ps, '阿嬤', 9000); ok(s && s[0].mode === 'guest' && s[0].me >= 0, tag + '舊房主變一般玩家、位子還在，沒有兩個房主', await states(ps));
  ok(await A.x(G.mine) !== 'null', tag + '舊房主拿得到自己的牌'); ok(await finish(ps), tag + '換人後玩得完', await states(ps)); await clean(ps, tag);
}
/* 斷網很久再回來、時間內回來、第一個接手的也不在、確認視窗 */
async function back(mk) {
  var tag = '回來：', ps = await all(NAMES, function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], D = ps[3], b, s;
  await room(ps, true); await A.ev('__T.net(false)'); ok(await until(async function () { b = await C.box(); return b && b.num; }, 9000) && /秒後換 阿嬤 當房主/.test(b.sub), tag + '別人看到換阿嬤', b); b = await A.box(); ok(b && /你的連線斷了/.test(b.title) && !b.num, tag + '斷線的房主看到自己斷線，沒有倒數', b);
  ok(await C.ev('__wait("ask")') && (await C.box()).ask, tag + '按離開先問一次'); await C.shot(WHAT + '-ask'); b = (await C.box()).num; await sleep(500); ok((await C.box()).num < b, tag + '問的時候照樣倒數'); ok(await C.ev('__wait("stay")') && !(await C.box()).ask, tag + '按繼續等就回去等'); await C.ev('__wait("ask")');
  await A.ev('__T.net(true)'); ok(await until(async function () { return !await C.box(); }, 4000), tag + '房主時間內回來，框和確認視窗都收掉', await C.box()); s = await oneHost(ps, '阿公'); ok(s && s[0].epoch === 0, tag + '還是阿公當房主', await states(ps));
  ok(!await C.ev('__wait("go")') && (await C.s()).joined, tag + '收掉後按不到離開');
  await A.ev('__T.net(false)'); s = await oneHost([B, C, D], '阿嬤', 12000); ok(s, tag + '斷網太久，換阿嬤', await states([B, C, D])); await sleep(500); await A.ev('__T.net(true)'); s = await oneHost(ps, '阿嬤', 6000); ok(s && s[0].mode === 'guest', tag + '阿公的網路回來，自己變一般玩家', await states(ps)); ok(await A.ev('localStorage.getItem("catmj-' + WHAT + '-room")') === null, tag + '舊的房主紀錄清掉');
  await B.ev('__T.net(false)'); await C.kill(); s = await oneHost([A, D], '阿公', 12000); ok(s && s[0].epoch === 2, tag + '再換一次，照座位輪回阿公', await states([A, D])); await A.kill(); s = await oneHost([D], '媽媽', 12000); ok(s, tag + '前面的人都不在，換到還在的媽媽', await states([D]));
  await B.ev('__T.net(true)'); s = await oneHost([B, D], '媽媽', 9000); ok(s, tag + '阿嬤回來跟著媽媽', await states([B, D])); await clean([B, D], tag);
  // 只有自己收不到：不能搶當房主
  await B.ev('window.__stop=setInterval(function(){__mute=2},20)'); b = await until(async function () { var x = await B.box(); return x; }, 5000); await sleep(9500); s = (await states([B, D])); ok(b && /你的連線斷了/.test((await B.box() || {}).title) && s[0].mode === 'guest' && s[1].mode === 'host', tag + '自己收不到消息的人，不會搶當房主', [b, s]); await B.ev('clearInterval(__stop)'); ok(await oneHost([B, D], '媽媽', 9000), tag + '修好就恢復', await states([B, D]));
  await clean([B, D], tag);
}
/* 房主自己離開；在框裡按離開 */
async function leave(mk) {
  var tag = '離開：', ps = await all(NAMES, function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], D = ps[3], s;
  await room(ps, true); await A.x('NET.leave()'); s = await oneHost([B, C, D], '阿嬤', 1500); ok(s && s[0].epoch === 1 && s[0].seats.join() === '阿嬤,爸爸,媽媽', tag + '房主按離開，馬上換阿嬤，不用等', await states([B, C, D])); ok(!(await all([B, C, D], function (p) { return p.box(); })).some(Boolean), tag + '不會跳框');
  await B.ev('__T.net(false)'); await until(async function () { return await C.box(); }, 5000); await C.ev('__wait("ask")'); ok(await C.ev('__wait("go")'), tag + '在框裡確定離開'); ok(await until(async function () { var x = await C.s(); return x.screen === 'hall' && !x.mode && !await C.box(); }, 3000), tag + '回到大廳、框不見', await C.s());
  s = await oneHost([D], '媽媽', 12000); ok(s, tag + '剩下的人照樣換到房主', await states([D])); ok(await finish([D], 60000), tag + '剩一個真人也玩得完', await states([D])); await clean([C, D], tag);
}
/* 兩個人同時接手，最後要變回一個；房主收不到大家的消息時按離開，也要交得出去 */
async function tie(mk) {
  var tag = '同時接手：', ps = await all(NAMES, function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], D = ps[3], s, two = false, left;
  await room(ps, true); await all([B, C], function (p) { return p.ev('(function(){var f=' + G.net + '.onMessage;' + G.net + '.onMessage=function(t,m){if(m.type==="here"&&m.id!==__mjPerf.state.clientId||window.__noNew&&m.he>0&&m.hid!==__mjPerf.state.clientId&&m.type!=="here")return;return f(t,m)};window.__noNew=1})()'); });
  await A.kill(); two = await until(async function () { var x = await states([B, C]); return x.every(function (y) { return y.mode === 'host'; }); }, 12000); ok(two, tag + '真的弄出兩個房主', await states([B, C, D])); await all([B, C], function (p) { return p.ev('window.__noNew=0'); });
  s = await oneHost([B, C, D], null, 6000); ok(s, tag + '自己變回一個房主，大家一樣', await states([B, C, D])); var rest = [B, C, D], h = rest[s ? s.findIndex(function (x) { return x.mode === 'host'; }) : 0]; left = rest.filter(function (p) { return p !== h; });
  await h.ev('window.__stop=setInterval(function(){__mute=2},20)'); ok(await until(function () { return h.x('N.lost==="all"||N.lost==="me"'); }, 5000), tag + '房主收不到大家'); await until(function () { return h.ev('__mjPerf.state.mqtt.connected'); }, 4000); await h.x('NET.leave()'); s = await oneHost(left, null, 3000); ok(s && s[0].epoch === 2, tag + '這時按離開，也馬上換人', await states(left)); await clean(rest, tag);
}
/* 還沒開始、和打完看結果的時候 */
async function waitRoom(mk) {
  var tag = '等待中：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], s, id;
  await room(ps); id = await A.x('N.token'); await A.kill(); await sleep(5000); s = await states([B, C]); ok(s.every(function (x) { return x.joined && x.phase === 'room'; }), tag + '房主不見 40 秒，大家還在房間等', s); await B.shot(WHAT + '-room-wait');
  s = await oneHost([B, C], '阿嬤', 8000); ok(s && s[0].seats.indexOf('阿公斷') < 0, tag + '換阿嬤當房主', await states([B, C])); await B.shot(WHAT + '-room-after'); await A.go(); await A.hall(); await until(function () { return A.ev('(function(){var b=document.querySelector("#hall-again [data-again=go]:not([disabled])");if(!b)return false;b.click();return true})()'); }, 9000);
  s = await oneHost(ps, '阿嬤', 9000); ok(s && await A.x('N.token') === id, tag + '阿公回到同一間，阿嬤還是房主', await states(ps));
  await B.go(); await B.hall(); await until(function () { return B.ev('(function(){var b=document.querySelector("#hall-again [data-again=go]:not([disabled])");if(!b)return false;b.click();return true})()'); }, 9000); s = await oneHost(ps, '阿嬤', 9000); ok(s && s[0].epoch === 1, tag + '新房主重新整理，還是他當房主', await states(ps));
  await B.x('NET.start()'); ok(await finish(ps), tag + '新房主開得了局、玩得完', await states(ps)); await B.kill(); s = await oneHost([A, C], null, 12000); ok(s, tag + '看結果時房主不見，也會換人', await states([A, C])); var h = s && s[0].mode === 'host' ? A : C; await h.x('NET.start()'); ok(await until(async function () { return (await states([A, C])).every(function (x) { return x.phase === 'playing'; }); }, 5000), tag + '新房主可以再開一局', await states([A, C])); await clean([A, C], tag);
}
/* 隨機亂斷，很多次超過 60 秒：最後一定只有一個房主、大家一樣、玩得完 */
async function chaos(mk) {
  var seed = Number(process.env.SEED) || Math.floor(Math.random() * 1e6), x = seed, tag = '亂斷（編號 ' + seed + '）：', ps = await all(NAMES, function (n) { return phone(mk, n); }), log = [], swaps = 0, t0 = Date.now(), down = {}, s;
  function rnd() { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }
  await room(ps, true); var play = true, player = (async function () { while (play) { await all(ps, function (p, i) { return Promise.race([p.x('Math.random()<0.15&&' + G.auto), sleep(1500)]); }); await sleep(120); } })();
  async function one(i, r, long) {
    var P = ps[i], ms = long ? 8200 + rnd() * 3000 : 600 + rnd() * 5500, w; down[i] = 1;
    if (r < 0.4) { w = '斷網'; await P.ev('__down=1;__T.net(false)'); await sleep(ms); await P.ev('__down=0;__T.net(true)'); }
    else if (r < 0.6) { w = '睡著'; await P.send('Page.setWebLifecycleState', { state: 'frozen' }); await sleep(ms); await P.send('Page.setWebLifecycleState', { state: 'active' }); }
    else if (r < 0.75) { w = '收不到'; await P.ev('__mute=2'); }
    else { w = '關掉重開'; await P.kill(); await sleep(ms); await P.go(); await P.hall(); if (!await until(function () { return P.ev('(function(){if(' + G.net + '.state.joined)return true;if(!' + G.net + '.state.mode&&__mjPerf.state.screen!=="hall"){var h=[].filter.call(document.querySelectorAll("[data-bm=hall],[data-bl=hall]"),function(e){return e.offsetHeight})[0];if(h)h.click();return false}var b=document.querySelector("#hall-again [data-again=go]:not([disabled])");if(b)b.click();return false})()'); }, 50000)) w += '（回不了房間）'; }
    log.push(((Date.now() - t0) / 1000).toFixed(1) + ' ' + P.name + ' ' + w + ' ' + Math.round(ms * K / 1000) + '秒'); down[i] = 0;
  }
  var jobs = []; while (Date.now() - t0 < (Number(process.env.MS) || 40000)) {
    var h = -1; for (var i = 0; i < ps.length; i++) if (!down[i] && await Promise.race([ps[i].x('N.mode==="host"'), sleep(1000)]) === true) h = i;
    var up = ps.map(function (_, k) { return k; }).filter(function (k) { return !down[k]; }); if (up.length > 1) { i = h >= 0 && rnd() < 0.6 ? h : up[Math.floor(rnd() * up.length)]; jobs.push(one(i, rnd(), rnd() < (i === h ? 0.85 : 0.2))); } await sleep(1500 + rnd() * 2500);
  }
  await Promise.all(jobs); play = false; await player; s = await oneHost(ps, null, 15000); swaps = s && s[0].epoch; ok(s, tag + '斷 ' + log.length + ' 次、換了 ' + swaps + ' 次房主，最後只有一個房主、大家一樣', [await states(ps), log.slice(-12)]); ok(!log.some(function (l) { return /回不了/.test(l); }), tag + '關掉重開都回得了房間', log.filter(function (l) { return /回不了/.test(l); }));
  ok(await finish(ps, 90000), tag + '玩得完', [await states(ps), log.slice(-12)]); ok(!(await all(ps, function (p) { return p.box(); })).some(Boolean), tag + '沒有人的框收不掉'); await clean(ps, tag);
}
/* 各種螢幕：框和確認視窗都放得下、按得到 */
async function view(mk) {
  var ps = await all(['超級無敵長的名字十', '阿嬤也是很長的名字'], function (x) { return phone(mk, x); }), B = ps[1], f = '(function(){var o=[],W=innerWidth,H=innerHeight;[].forEach.call(document.querySelectorAll("#wait-box .wait-card"),function(c){if(!c.offsetHeight)return;var q=c.getBoundingClientRect();if(q.left<0||q.top<0||q.right>W||q.bottom>H)o.push("超出畫面 "+[q.left,q.top,q.right,q.bottom].map(Math.round));if(c.scrollHeight>c.clientHeight+1)o.push("要捲動 "+c.scrollHeight+"/"+c.clientHeight);if(Math.abs(q.left+q.right-W)>3||Math.abs(q.top+q.bottom-H)>3)o.push("沒有在正中間");[].forEach.call(c.children,function(e){if(e.offsetHeight&&e.scrollWidth>e.clientWidth+1)o.push("字超出 "+e.textContent)})});return o})()';
  await room(ps, true); await ps[0].kill(); await until(async function () { var b = await B.box(); return b && b.num; }, 9000); await B.ev('(function(){var d=Date.now(),N=' + G.net + '.state;setInterval(function(){N.lastHost=Date.now()-35000},50)})()');
  for (var z of [[320, 454], [342, 573], [375, 553], [326, 481], [390, 700], [430, 880], [667, 331], [741, 300], [852, 345], [768, 954], [1024, 698], [1366, 768]]) {
    await B.size(z[0], z[1]); await sleep(250); var r = await B.ev(f); ok(Array.isArray(r) && !r.length, '框 ' + z.join('×'), r); await B.shot(WHAT + '-v-' + z.join('x')); ok(await B.ev('__wait("ask")'), '離開按得到 ' + z.join('×')); await sleep(80); r = await B.ev(f); ok(Array.isArray(r) && !r.length, '確認視窗 ' + z.join('×'), r); await B.shot(WHAT + '-va-' + z.join('x')); ok(await B.ev('__wait("stay")'), '繼續等按得到 ' + z.join('×'));
  }
}
var PARTS = { gone: gone, back: back, leave: leave, tie: tie, room: waitRoom, chaos: chaos, view: view };
T.main(async function (mk) { for (var k of PART === 'all' ? Object.keys(PARTS) : [PART]) await PARTS[k](mk); console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
