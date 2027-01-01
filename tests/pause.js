#!/usr/bin/env node
/* 斷線暫停測試：只剩斷線的人還沒做，就停下來等他；回來接著數；房主可以按「不等了」。9 款遊戲共用。
   用法：node tests/pause.js 遊戲 [stop（停住、回來）｜skip（不等了）｜host（房主斷線換人）｜free（不限時）｜view（各種螢幕）]   SHOTS=資料夾 會存截圖
   遊戲：bluff camel richman boom eleven spy tale draw sketch。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2], PART = process.argv[3] || 'all', G = require('./games.js')[WHAT], bad = 0, until = T.until, sleep = T.sleep;
if (!G || !G.holds) { console.error('沒有這款：' + WHAT); process.exit(1); }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽'], ROBOT = ['bluff', 'boom', 'eleven', 'camel', 'richman'].indexOf(WHAT) >= 0, BTN = '不等了，' + (ROBOT ? '電腦幫他玩' : '跳過他');
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 900))); if (!c) bad++; return !!c; }
function all(ps, f) { return Promise.all(ps.map(f)); }
function helper() {
  var f0 = window.fetch; window.fetch = function (u, o) { return /firebasedatabase/.test(String(u)) ? Promise.reject(new Error('擋掉')) : f0.call(window, u, o); };
  window.__box = function () { var e = document.getElementById('wait-box'), b; if (!e || !e.offsetHeight) return null; b = e.querySelector('.wait-more'); return { title: e.querySelector('.wait-card').firstChild.textContent + '', text: e.innerText, more: b && b.offsetHeight ? b.textContent : '' }; };
  window.__more = function () { var b = document.querySelector('#wait-box .wait-more'); if (!b || !b.offsetHeight) return false; var q = b.getBoundingClientRect(); if (document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2) !== b) return false; b.click(); return true; };
}
async function phone(mk, name, w, h) {
  var P = await mk(name, w || 390, h || 700, 8, true); P.name = name; await P.pre('(' + helper + ')()');
  P.x = function (code) { return P.ev('(function(){var NET=' + G.net + ',N=NET.state,v=N.v,a=N.who.map(function(_,i){return i});return ' + code + '})()'); };
  P.box = function () { return P.ev('__box()'); }; P.todo = function () { return P.x('N.v?(' + G.todo + ').map(function(i){return N.who[i].name}):[]'); }; P.key = function () { return P.x('N.v?JSON.stringify(' + G.key + '):""'); };
  P.auto = function () { return P.x(G.auto); }; P.secs = function () { return P.x('(function(d){return d?(d-Date.now())/1000:0})(N.due||N.deadline||0)'); };
  P.hall = function () { return until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); };
  P.back = async function () { await P.go(); await P.hall(); return until(function () { return P.ev('(function(){var b=document.querySelector("#hall-again [data-again=go]:not([disabled])");if(!b)return false;b.click();return true})()'); }, 9000); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.hall(); return P;
}
async function table(mk, n, set) {
  var ps = await all(NAMES.slice(0, n || 4), function (x) { return phone(mk, x); }), A = ps[0], id; await A.ev(G.ui + '.back(false)'); await until(function () { return A.x('N.token'); }, 5000); id = await A.x('N.token');
  for (var P of ps.slice(1)) await until(async function () { if (await P.x('N.joined')) return true; if (!await P.x('!!N.mode') && await P.x('NET.rooms().some(function(r){return r.roomId===' + JSON.stringify(id) + '})')) await P.ev(G.ui + '.joinRoom(' + JSON.stringify(id) + ')'); return false; }, 9000);
  ok(await until(async function () { return (await A.x('N.seats.length')) === ps.length; }, 9000), '（準備）大家都進房間'); if (ROBOT) await A.x('NET.setRoom({ai:0})'); if (set) await A.x(set);
  await A.x(G.start || 'NET.start()'); await until(async function () { return (await all(ps, function (p) { return p.x('N.joined&&!!N.v&&N.me>=0'); })).every(function (x) { return x === true; }); }, 9000); return ps;
}
/* 大家照玩，直到只在等 name；skip 的人不動 */
async function waitFor(ps, name, skip, extra, ms) {
  var H = ps[0]; for (var p of ps) if (await p.x('NET.isHost()') === true) H = p;
  return until(async function () { var t = await H.todo(); if (t.length === 1 && t[0] === name) { if (!extra || await extra(H)) return true; } await all(ps, function (p) { return skip.indexOf(p.name) >= 0 && (t.length !== 1 || t[0] === p.name) && !(extra && t.length === 1) ? 0 : p.auto(); }); await sleep(90); return false; }, ms || 60000);
}
function boxed(P, name, ms) { var b; return until(async function () { b = await P.box(); return b && b.text.indexOf(name + ' 斷線了') >= 0 && !/當房主/.test(b.text) && b; }, ms || 5000); }
function clear(ps, ms) { return until(async function () { return !(await all(ps, function (p) { return p.box(); })).some(Boolean); }, ms || 5000); }
async function clean(ps, tag) { for (var p of ps) { var e = await p.ev('window.__errs||[]'); ok(Array.isArray(e) && !e.length, tag + p.name + ' 沒有程式錯誤', e); } }
async function goes(ps, H, k, ms) { return until(async function () { return (await H.key()) !== k; }, ms || 5000); }
/* 阿嬤斷線：停住、只有房主有按鈕、回來接著數、快到時間才斷也不會被亂做、別人斷線不影響 */
async function stop(mk) {
  var tag = '停住：', ps = await table(mk, 4), A = ps[0], B = ps[1], C = ps[2], D = ps[3], a, b, k, t, l;
  ok(await waitFor(ps, '阿嬤', ['阿嬤']), tag + '玩到只等阿嬤', await A.todo()); k = await A.key(); await sleep(400);
  /* 爸爸斷一下又回來，阿嬤還在想：不跳框、阿嬤的時間不重來 */
  t = await A.secs(); await C.ev('__T.net(false)'); await sleep(900); await C.ev('__T.net(true)'); await sleep(500); l = await A.secs(); ok(await A.key() === k && l > 0 && l < t - 5 && !await A.box(), tag + '別人斷一下，正在想的人不會重拿時間', [t, l]);
  await until(async function () { await B.auto(); return (await A.todo()).join() !== '阿嬤' || await A.key() !== k; }, 4000); await waitFor(ps, '阿嬤', ['阿嬤']); k = await A.key(); await sleep(300); // 重新等一輪，剩的時間才夠
  t = await A.secs(); await B.ev('__T.net(false)');
  a = await boxed(A, '阿嬤'); b = await boxed(C, '阿嬤'); ok(a && b && /等他回來/.test(a.text) && a.more === BTN && !b.more, tag + '大家跳框，只有房主有「不等了」', [a, b]); await A.shot('pause-' + WHAT + '-host'); await C.shot('pause-' + WHAT + '-guest');
  await sleep(11000); ok(await A.key() === k && !await A.secs() && !await C.secs() && await A.box() && (await A.todo()).join() === '阿嬤', tag + '等了一分半還停著', [k, await A.key(), await A.secs(), await A.todo()]);
  await B.ev('__T.net(true)'); ok(await clear(ps), tag + '回來就收框', await all(ps, function (p) { return p.box(); })); l = await all([A, B, C], function (p) { return p.secs(); }); ok(l.every(function (x) { return x > Math.max(7, t - 8) && x < Math.max(12, t + 3); }), tag + '斷線時剩 ' + Math.round(t) + ' 秒，接著數', l);
  ok(await until(async function () { await B.auto(); return (await A.todo()).join() !== '阿嬤' || await A.key() !== k; }, 4000), tag + '回來可以自己做', await A.todo());
  /* 剩不到 9 秒才斷線：時間到的時候還沒確定他斷線，不能亂幫他做 */
  ok(await waitFor(ps, '阿嬤', ['阿嬤']), tag + '又等阿嬤', await A.todo()); k = await A.key(); await until(async function () { var x = await A.secs(); return x > 0 && x < 9; }, 25000); await B.ev('__T.net(false)');
  ok(await boxed(A, '阿嬤', 6000) && await A.key() === k && (await A.todo()).join() === '阿嬤', tag + '快到時間才斷線，沒被亂做', [k, await A.key()]); await B.ev('__T.net(true)'); ok(await clear(ps), tag + '第二次回來'); t = await A.secs(); if (/draw|sketch/.test(WHAT) && await A.key() !== k) ok(true, tag + '他的手機時間到已經自動交了，一回來就送到'); else ok(t > 6 && t < 13, tag + '剩不到 10 秒，給他 10 秒', t);
  await until(async function () { await B.auto(); return await A.key() !== k || (await A.todo()).join() !== '阿嬤'; }, 4000); await clean(ps, tag);
}
/* 不等了：電腦幫他玩／跳過他；之後不再問；回來又能玩；再斷線會再等 */
async function skip(mk) {
  var tag = '不等了：', ps = await table(mk, 4), A = ps[0], B = ps[1], C = ps[2], D = ps[3], here = [A, C, D], k, seen = [], n = 0, r;
  ok(await waitFor(ps, '阿嬤', ['阿嬤']), tag + '玩到只等阿嬤'); k = await A.key(); await B.ev('__T.net(false)'); ok(await boxed(A, '阿嬤'), tag + '跳框'); ok(!await C.ev('__more()') && await A.ev('__more()'), tag + '房主按得到「不等了」');
  ok(await clear(here, 2500), tag + '框收掉', await A.box()); ok(await until(async function () { return await A.key() !== k || (await A.todo()).join() !== '阿嬤'; }, 5000), tag + (ROBOT ? '電腦幫他玩' : '跳過他'), [k, await A.key(), await A.todo()]);
  var ks = {}; await until(async function () { await all(here, function (p) { return p.auto(); }); var b = await A.box(); if (b && /阿嬤/.test(b.text)) seen.push(b.text); ks[await A.key()] = 1; await sleep(60); return Object.keys(ks).length > (ROBOT ? 9 : 4) || await A.x('N.phase==="over"'); }, 22000); ok(!seen.length && Object.keys(ks).length > 2, tag + '接著玩了 ' + Object.keys(ks).length + ' 步，不會再問、不會卡住', [seen.slice(0, 2), Object.keys(ks)]);
  await B.ev('__T.net(true)'); ok(await until(async function () { return A.x('N.seats.filter(function(s){return s.name==="阿嬤"})[0].on===true&&!N.seats.filter(function(s){return s.name==="阿嬤"})[0].skip'); }, 5000), tag + '他回來就恢復');
  if (!await A.x('N.phase==="over"') && !(WHAT === 'spy' && !await A.x('v.alive[N.who.findIndex(function(w){return w.name==="阿嬤"})]')) && await waitFor(ps, '阿嬤', ['阿嬤'], null, 25000)) { await B.ev('__T.net(false)'); ok(await boxed(A, '阿嬤'), tag + '再斷線會再等他'); k = await A.key(); await B.x('NET.leave()'); await B.ev('__T.net(true)'); await sleep(200); } else console.log('  － 這局沒再輪到他');
  await clean(ps, tag);
}
/* 輪到他時自己按離開：不用等。房主斷線換人：新房主看到框和按鈕，舊房主回來接著玩 */
async function host(mk) {
  var tag = '房主斷線：', ps = await table(mk, 4), A = ps[0], B = ps[1], C = ps[2], D = ps[3], k, b, t;
  ok(await waitFor(ps, '阿公', ['阿公']), tag + '玩到只等阿公', await A.todo()); k = await B.key(); t = await B.secs(); await A.ev('__T.net(false)'); ok(await until(function () { return B.x('NET.isHost()'); }, 13000), tag + '60 秒後換阿嬤當房主'); b = await boxed(B, '阿公', 4000); ok(b && b.more === BTN && await B.key() === k, tag + '新房主看到框和「不等了」，沒幫他亂做', [b, k, await B.key()]); b = await boxed(C, '阿公', 3000); ok(b && !b.more, tag + '其他人沒有按鈕', b);
  await A.ev('__T.net(true)'); ok(await until(async function () { return await A.x('N.joined&&N.mode==="guest"') && !await B.box() && !await A.box(); }, 9000), tag + '舊房主回來收框', await B.box()); b = await B.secs(); ok(b > 6 && b < Math.max(13, t + 4), tag + '接著剛剛的時間（' + Math.round(t) + '→' + Math.round(b) + '）'); ok(await until(async function () { await A.auto(); return await B.key() !== k || (await B.todo()).join() !== '阿公'; }, 5000), tag + '舊房主做得到', await B.todo());
  ok(await waitFor(ps, '爸爸', ['爸爸']), tag + '玩到等爸爸', await B.todo()); k = await B.key(); await C.x('NET.leave()'); ok(await until(async function () { return await B.key() !== k || (await B.todo()).join() !== '爸爸'; }, 6000) && !await B.box(), tag + '自己離開的人不用等', await B.todo()); await clean([A, B, D], tag);
}
/* 不限時也一樣停下來等，回來還是不限時 */
async function free(mk) {
  var set = WHAT === 'richman' ? 'NET.setRoom({turnSecs:0})' : 'NET.setTime("free")', tag = '不限時：', ps = await table(mk, 4, set), A = ps[0], B = ps[1], C = ps[2], k;
  ok(await waitFor(ps, '阿嬤', ['阿嬤']) && !await A.secs(), tag + '沒有倒數', await A.secs()); k = await A.key(); await B.ev('__T.net(false)'); ok(await boxed(A, '阿嬤') && await boxed(C, '阿嬤'), tag + '跳框'); await sleep(2500); ok(await A.key() === k, tag + '沒有被跳過');
  await B.ev('__T.net(true)'); ok(await clear(ps) && !await A.secs() && !await B.secs(), tag + '回來還是不限時', await A.secs()); await until(async function () { await B.auto(); return (await A.todo()).join() !== '阿嬤' || await A.key() !== k; }, 4000);
  ok(await waitFor(ps, '阿嬤', ['阿嬤']), tag + '又等阿嬤'); k = await A.key(); await B.ev('__T.net(false)'); await boxed(A, '阿嬤'); ok(await A.ev('__more()') && await until(async function () { return await A.key() !== k || (await A.todo()).join() !== '阿嬤'; }, 5000), tag + '按不等了就繼續'); await clean(ps, tag);
}
/* 大家一起做的：還有人在做就不跳框，他做完才跳；兩個人斷線一起寫 */
async function both(mk) {
  var tag = '一起做：', ps = await table(mk, 4), A = ps[0], B = ps[1], C = ps[2], D = ps[3], b, k, t; 
  ok(await until(async function () { t = await A.todo(); if (t.indexOf('阿嬤') >= 0 && t.indexOf('爸爸') >= 0) return true; await all(ps, function (p) { return p.auto(); }); await sleep(90); }, 40000), tag + '阿嬤、爸爸都還沒做', t); k = await A.key(); await B.ev('__T.net(false)'); await sleep(3200); ok(!await A.box() && await A.secs() > 0 && await A.key() === k, tag + '爸爸還在做：不跳框、照樣倒數', [await A.box(), await A.secs()]);
  await all([A, D], function (p) { return p.auto(); }); await until(async function () { await all([A, D], function (p) { return p.auto(); }); return (await A.todo()).length === 2; }, 4000); ok(!await A.box(), tag + '爸爸沒做完還是不跳'); await until(async function () { await C.auto(); return (await A.todo()).join() === '阿嬤'; }, 4000); b = await boxed(A, '阿嬤', 3000); ok(b && b.more === BTN && await A.key() === k, tag + '只剩阿嬤才跳框', [b, await A.todo()]);
  await B.ev('__T.net(true)'); ok(await clear(ps), tag + '回來收框'); await until(async function () { await B.auto(); return await A.key() !== k; }, 4000);
  ok(await until(async function () { t = await A.todo(); if (t.indexOf('阿嬤') >= 0 && t.indexOf('爸爸') >= 0) return true; await all(ps, function (p) { return p.auto(); }); await sleep(90); }, 40000), tag + '又到一起做'); k = await A.key(); await all([B, C], function (p) { return p.ev('__T.net(false)'); }); await until(async function () { await all([A, D], function (p) { return p.auto(); }); return (await A.todo()).length === 2; }, 4000);
  b = await until(async function () { var x = await A.box(); return x && /阿嬤/.test(x.text) && /爸爸/.test(x.text) && x; }, 5000); ok(b && /等他們回來/.test(b.text) && b.more === BTN.replace('他', '他們'), tag + '兩個人都寫', b); await A.shot('pause-' + WHAT + '-two'); await B.ev('__T.net(true)'); ok(await until(async function () { return !await A.box(); }, 5000) && await A.secs() > 5, tag + '阿嬤回來：先讓她做', await A.secs()); await until(async function () { await B.auto(); return (await A.todo()).join() === '爸爸'; }, 4000); ok(await boxed(A, '爸爸', 3000), tag + '她做完，再等爸爸', await A.box());
  ok(await A.ev('__more()') && await until(async function () { return await A.key() !== k; }, 5000), tag + '不等了就進下一步'); await clean(ps, tag);
}
async function view(mk) {
  var ps = await table(mk, 4), A = ps[0], B = ps[1], out = []; await waitFor(ps, '阿嬤', ['阿嬤']); await B.ev('__T.net(false)'); await boxed(A, '阿嬤');
  for (var z of [[320, 454], [342, 573], [326, 481], [374, 643], [374, 765], [430, 739], [430, 880], [667, 331], [741, 300], [852, 345], [768, 954], [1024, 698]]) { await A.size(z[0], z[1]); await sleep(200);
    var r = await A.ev('(function(){var o=[],c=document.querySelector("#wait-box .wait-card"),q=c.getBoundingClientRect(),n=0;if(q.top<0||q.bottom>innerHeight||q.left<0||q.right>innerWidth||c.scrollHeight>c.clientHeight+1)o.push("放不下");[].forEach.call(c.querySelectorAll("button"),function(b){if(!b.offsetHeight)return;n++;var z=b.getBoundingClientRect();if(b.scrollWidth>b.clientWidth+1||z.height<40||document.elementFromPoint(z.left+z.width/2,z.top+z.height/2)!==b)o.push("按不到 "+b.textContent)});[].forEach.call(document.querySelectorAll(".host-tag"),function(t){if(!t.offsetHeight||t.scrollWidth<=t.clientWidth+1)return;o.push("牌子字被切 "+t.textContent)});return n<2?o.concat("少按鈕"):o})()');
    if (!Array.isArray(r) || r.length) out.push([z.join('×'), r]); if (z[0] === 374 || z[0] === 430) await A.shot('pause-' + WHAT + '-' + z.join('x')); }
  ok(!out.length, '等人的框 12 種螢幕都放得下、按得到', out); await clean(ps, '畫面：');
}
var PARTS = { stop: stop, skip: skip, host: host, view: view }; if (/^(richman|tale|draw|sketch)$/.test(WHAT)) PARTS.free = free; if (/^(tale|draw|sketch)$/.test(WHAT)) PARTS.both = both;
T.main(async function (mk) { for (var k of Object.keys(PARTS)) if (PART === 'all' || PART === k) await PARTS[k](mk); if (PART !== 'all' && !PARTS[PART]) console.log('這款沒有 ' + PART); console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
