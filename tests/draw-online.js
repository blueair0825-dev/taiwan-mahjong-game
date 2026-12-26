#!/usr/bin/env node
/* 傳情畫意實際操作測試：用 Chrome 開好幾支模擬手機，用手指畫圖、打字猜題、傳本、翻本。
   用法：node tests/draw-online.js [all｜3～8（幾個人玩一整局）｜dice（擲骰子抓位）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜view（各種螢幕）]   SHOTS=資料夾 會存截圖
   可以同時開好幾個一起跑。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0;
  window.mqtt.connect = function () { // 記下每一則傳了多大、什麼時候；也可以故意掉訊息
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) { __pub.push([Date.now(), String(m).length, (/"type":"([\w-]+)"/.exec(m) || [])[1]]); if (window.__loss && /"game":"draw"/.test(m) && Math.random() < window.__loss) return; return p.apply(c, arguments); }; return c;
  };
  /* 其他測試要知道誰是第幾個：順序固定成進房間的先後（骰子照擲），「dice」那組才用真的 */
  document.addEventListener('DOMContentLoaded', function () { var E = window.DrawEngine; E.__roll = E.roll; E.roll = function (n) { var r = E.__roll(n); r.order.sort(function (a, b) { return a - b; }); return r; }; });
  window.D = {
    i: function () { var s = DrawGame.debug(), n = DrawNet.state; return { screen: __mjPerf.state.screen, mode: s.mode, wait: !!s.wait, panel: vis($('dw-panel')) ? $('dw-panel').innerText : '', phase: n.phase, step: n.v && n.v.step, me: n.me, joined: n.joined, seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }),
      done: n.v && n.v.done, pos: n.v && n.v.pos, task: $('dw-task').innerText, body: vis($('dw-body')) ? $('dw-body').innerText : '', cap: vis($('dw-cap')) ? $('dw-cap').innerText : '', ans: vis($('dw-ans')) ? $('dw-ans').innerText : '', big: vis($('dw-big')) ? $('dw-big').innerText : '', ink: s.ink.length, note: vis($('dw-note')), time: $('dw-time').innerText, errs: __errs.slice() }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#draw [data-dw="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    pick: function (k) { var b = document.querySelectorAll('[data-pick]')[k]; if (!vis(b)) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    rect: function () { var r = $('dw-canvas').getBoundingClientRect(); return [r.left, r.top, r.width]; },
    own: function (t, only) { var e = $('dw-own'); if (!vis(e)) return false; e.value = t; if (!only) e.form.querySelector('button').click(); return true; },
    guess: function (t) { if (!vis($('dw-input'))) return false; $('dw-input').value = t; $('dw-input').dispatchEvent(new Event('input')); $('dw-send').click(); return true; },
    dots: function () { var c = $('dw-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = 0; for (var i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 700) n++; return n; },
    book: function () { var g = DrawNet.state.v; return JSON.stringify([g.choices, g.picks, g.ver.map(function (r, b) { return r.map(function (_, s) { var p = DrawNet.page(b, s); return p && (p.skip ? 'skip' : p.d || p.t); }); })]); },
    rate: function () { var m = 0, w = ''; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; if (n > m) { m = n; w = __pub.slice(i, i + n).map(function (x) { return x[2]; }).join(' '); } }); return { what: w, max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.start = async function () { await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.hall(); };
  P.hall = async function () { ok(await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000), name + '：進得了大廳'); await P.ev('document.getElementById("btn-enter-draw").click()'); };
  P.reload = async function () { await P.go(); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-draw").click()'); };
  P.touch = function (type, x, y) { return P.send('Input.dispatchTouchEvent', { type: type, touchPoints: type === 'touchEnd' ? [] : [{ x: x, y: y, id: 1 }] }); };
  P.stroke = async function (pts) { var r = await P.do('rect()'), at = function (p) { return [r[0] + p[0] * r[2], r[1] + p[1] * r[2]]; }, a = at(pts[0]); await P.touch('touchStart', a[0], a[1]); for (var p of pts.slice(1)) { a = at(p); await P.touch('touchMove', a[0], a[1]); } await P.touch('touchEnd'); };
  await P.start(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
async function room(ps, time) {
  var A = ps[0]; await A.do('press("create")'); if (time) await A.do('press("time","' + time + '")');
  for (var k = 1; k < ps.length; k++) { await until(function () { return ps[k].do('press("join")'); }); await until(async function () { return (await A.i()).seats.length === k + 1; }); }
  return until(async function () { var i = await A.i(); return i.seats.length === ps.length && (await all(ps, function (p) { return p.i(); })).every(function (x) { return x.joined; }); });
}
function rnd() { return 0.1 + Math.random() * 0.8; }
/* 每支手機照畫面上的指示做一步 */
async function act(P, note) {
  var i = await P.i(); if (i.err || i.panel) return;
  if (i.mode === 'pick' && P.name === '阿公') await P.do('own("阿公<b>的題目")'); else if (i.mode === 'pick') await P.do('pick(' + Math.floor(Math.random() * 3) + ')');
  else if (i.mode === 'draw' && !i.wait) { if (note) note(P, i); await P.stroke([[rnd(), rnd()], [rnd(), rnd()], [rnd(), rnd()], [rnd(), rnd()]]); await P.stroke([[rnd(), rnd()], [rnd(), rnd()]]); await P.do('click("dw-done")'); }
  else if (i.mode === 'guess' && !i.wait) { if (note) note(P, i, await P.do('dots()')); await P.do('guess("' + P.name + '猜' + i.step + '")'); }
}
function playUntil(ps, f, ms, note) { return until(async function () { var x = await f(); if (x) return x; await all(ps, function (p) { return act(p, note); }); return null; }, ms || 40000); }
function phaseIs(P, ph) { return async function () { return (await P.i()).phase === ph; }; }
function allAt(ps, f, ms) { return until(async function () { return (await all(ps, function (p) { return p.i(); })).every(f); }, ms || 6000); }
async function sameBooks(ps) { return until(async function () { var b = await all(ps, function (p) { return p.do('book()'); }); return b.every(function (x) { return x === b[0] && !/null/.test(x); }) && b[0]; }, 8000); }
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(!i.errs.length, tag + p.name + ' 沒有程式錯誤', i.errs); } }

async function full(mk, n) {
  var tag = n + ' 人：', names = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'].slice(0, n), ps = await all(names, function (x) { return phone(mk, x); }), A = ps[0], seen = [];
  ok(await room(ps), tag + '大家都進得了房間'); await A.shot('room-' + n);
  ok(await A.do('press("start")'), tag + '房主按得到開始'); ok(await allAt(ps, function (i) { return i.mode === 'pick' && !i.panel; }), tag + '大家都在選題目'); await A.shot('pick-' + n);
  var x = await playUntil(ps, phaseIs(A, 'show'), 60000, function (P, i, dots) { seen.push([i.mode, i.task, dots]); });
  ok(x, tag + '傳到最後一棒', await A.i()); var st = n % 2 ? n - 1 : n;
  ok(seen.filter(function (s) { return s[0] === 'draw'; }).length === n * st / 2 && seen.filter(function (s) { return s[0] === 'guess'; }).length === n * st / 2, tag + '每一棒都是自己交的，沒有人被跳過', seen.length);
  ok(seen.every(function (s) { return s[0] === 'draw' ? s[1].length > 8 : s[2] > 50; }), tag + '畫的人看得到題目、猜的人看得到圖');
  var b = await sameBooks(ps); ok(b, tag + '每支手機拿到的本子完全一樣'); b = JSON.parse(b || '[[],[],[]]');
  ok(b[0][0][b[1][0]] === '阿公<b>的題目' && b[1][0] === 3, tag + '自己出的題目有用到', b[0][0]);
  ok(b[2].every(function (r, k) { return r.every(function (p, s) { return s % 2 ? p === names[(k + s + n % 2) % n] + '猜' + s : Array.isArray(p) && p.length === 2; }); }), tag + '每一頁都是對的人交的', b[2].map(function (r) { return r.map(function (p) { return typeof p === 'string' ? p : 'D'; }); }));
  var turns = 0, wrong = [], want = names.map(function () { return 0; }), judged = 0, cheat = 0;
  for (; turns < n * (st + 1); turns++) {
    var is = null; if (!(await until(async function () { is = await all(ps, function (p) { return p.i(); }); return is.every(function (i) { return i.task === is[0].task && i.cap === is[0].cap && i.ans === is[0].ans && i.big === is[0].big && !/收圖/.test(i.big); }); }, 4000))) wrong.push(turns);
    var k = Math.floor(turns / (st + 1)), pg = turns % (st + 1), w = b[0][k][b[1][k]], i0 = is[0];
    if (i0.task.indexOf(names[k]) < 0 || (pg === 0 ? i0.big.indexOf(w) < 0 : pg % 2 ? !i0.cap : i0.ans.indexOf(b[2][k][pg - 1]) < 0) || (pg === 1 && i0.cap.indexOf(w) < 0) || (pg === st && i0.ans.indexOf(w) < 0)) wrong.push([turns, i0.task, i0.cap, i0.ans, i0.big]);
    if (pg && pg % 2 === 0) { // 評分：偶數本大家都投猜對，奇數本都投沒猜對
      var s0 = pg - 1, dr = (k + s0 - 1 + n % 2) % n, gu = (k + s0 + n % 2) % n, yes = k % 2 === 0, can = await all(ps, function (p) { return p.ev('!!(function(){var b=document.querySelector("#dw-vote [data-y=\\"' + (yes ? 1 : -1) + '\\"]");if(!b||b.offsetParent===null)return 0;b.click();return 1})()'); });
      if (can.some(function (c, x) { return c !== (x !== dr && x !== gu); })) cheat++;
      if (await until(async function () { return (await all(ps, function (p) { return p.ev('(function(){var w=DrawNet.state.v.now;return w&&w.yes+w.no})()'); })).every(function (x) { return x === n - 2; }); }, 4000)) judged++;
      if (yes) { want[dr]++; want[gu]++; }
    }
    if (turns < 3 || turns === st) await ps[1].shot('show-' + n + '-' + turns);
    if (turns === 1) { await ps[1].ev('document.querySelector("#dw-react [data-e]").click()'); ok(await until(function () { return A.ev('document.querySelectorAll("#dw-emos i").length'); }, 2000), tag + '表情傳得到'); }
    await A.do('click("dw-next")');
  }
  ok(!wrong.length, tag + '翻完 ' + turns + ' 頁，每支手機都同步、內容正確', wrong.slice(0, 3));
  ok(await allAt(ps, function (i) { return i.phase === 'over' && /全部看完/.test(i.panel); }), tag + '看完顯示結果');
  ok(judged === n * st / 2 && !cheat, tag + '每次評分大家都同步，畫的和猜的不能投', [judged, cheat]); var sc = await all(ps, function (p) { return p.ev('JSON.stringify([DrawNet.state.v.score,DrawNet.state.who.map(function(w){return DrawNet.state.total[w.id]})])'); }); ok(sc.every(function (x) { return x === JSON.stringify([want, want]); }), tag + '分數正確、每支手機一樣：' + want.join(' '), sc[0]); ok((await ps[1].i()).panel.indexOf('🏆') >= 0, tag + '顯示最高分'); await A.shot('over-' + n);
  await ps[1].do('press("look")'); await ps[1].do('click("dw-next")'); ok(/畫「/.test((await ps[1].i()).cap), tag + '自己可以再看一次');
  var r = await A.do('rate()'); ok(r.max <= 10, tag + '房主每秒最多 ' + r.max + ' 則（上限 10），最大一則 ' + Math.round(r.big / 1024) + ' KB', r);
  ok(await A.do('press("start")') && await allAt(ps, function (i) { return i.mode === 'pick' && !i.panel; }), tag + '可以再玩一局'); await playUntil(ps, async function () { var i = await A.i(); return i.phase === 'play' && i.step >= 1; }); ok(JSON.parse(await A.do('book()'))[0][0].join() !== b[0][0].join(), tag + '第二局題目不一樣');
  await clean(ps, tag);
}

async function trouble(mk) {
  var tag = '狀況：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], M = ps[3], i;
  await room(ps, 'free'); await A.do('press("start")'); await until(async function () { return (await B.i()).mode === 'pick'; }); await B.do('own(" ")'); await sleep(200); ok((await B.i()).mode === 'pick', tag + '自己出題空白的不能送'); await playUntil(ps, phaseIs(A, 'play')); ok((await A.i()).time === '', tag + '不限時沒有倒數');
  await until(async function () { return (await B.i()).mode === 'draw'; });
  // 工具：復原、清除、清除後救回
  await B.stroke([[0.2, 0.2], [0.8, 0.8]]); await B.stroke([[0.2, 0.8], [0.8, 0.2]]); var d2 = await B.do('dots()'); await B.do('click("dw-undo")'); var d1 = await B.do('dots()'); await B.do('click("dw-clear")'); var d0 = await B.do('dots()'); await B.do('click("dw-undo")');
  ok(d2 > d1 && d1 > 0 && d0 === 0 && await B.do('dots()') === d1, tag + '復原、清除、救回都正常', [d2, d1, d0]); ok(!(await B.ev('window.scrollY')), tag + '畫圖時頁面沒有滑動');
  await B.do('click("dw-clear")'); await B.do('click("dw-done")'); ok((await B.i()).mode === 'draw', tag + '空白的不能交'); await B.do('click("dw-undo")');
  await B.reload(); ok(await B.do('press("rejoin")'), tag + '客人重新整理後有「回到剛剛的房間」'); ok(await until(async function () { i = await B.i(); return i.mode === 'draw' && i.ink >= 1 && !i.panel; }) && await B.do('dots()') === d1, tag + '回來接著畫，草稿還在', i);
  await B.do('click("dw-done")'); ok(await until(async function () { return /交出去/.test((await B.i()).task); }), tag + '交出去'); await B.shot('wait'); await B.do('press("reopen")'); ok(await until(async function () { i = await B.i(); return i.mode === 'draw' && i.ink >= 1; }), tag + '可以拿回來再改'); await B.stroke([[0.1, 0.5], [0.9, 0.5]]); await B.do('click("dw-done")'); ok(await until(async function () { return (await A.i()).done[1]; }), tag + '改完再交');
  // 斷線時交
  await until(async function () { return (await C.i()).mode === 'draw'; }); await C.ev('__T.net(false)'); await C.stroke([[0.3, 0.3], [0.7, 0.6]]); await C.do('click("dw-done")'); await sleep(300); ok(!(await A.i()).done[2], tag + '斷線時房主還沒收到'); await C.ev('__T.net(true)'); ok(await until(async function () { return (await A.i()).done[2]; }, 6000), tag + '連上後自動補送');
  // 房主重新整理
  await A.reload(); ok(await A.do('press("resume")'), tag + '房主重新整理後可以回來'); ok(await until(async function () { i = await A.i(); return i.phase === 'play' && i.seats.length === 4 && i.done[1] && i.done[2]; }), tag + '房主回來，大家交的都還在', i);
  await playUntil(ps, async function () { return (await A.i()).step >= 1; }); ok((await A.i()).step === 1, tag + '接著傳下一棒');
  // 有人斷線 + 房主不等了
  await M.ev('__T.net(false)'); await playUntil([A, B, C], async function () { return (await A.i()).done.join('') === '1110'; }); ok(await until(async function () { return (await A.i()).seats[3] === '媽媽斷'; }, 6000), tag + '看得出誰斷線'); await A.shot('offline');
  await A.do('press("hurry")'); ok((await A.i()).step === 1, tag + '不等了：第一下先問'); await A.do('press("hurry")'); ok(await until(async function () { return (await B.i()).step === 2; }), tag + '不等了：跳過斷線的人'); await M.ev('__T.net(true)'); ok(await until(async function () { i = await M.i(); return i.step === 2 && i.mode === 'draw'; }, 6000), tag + '斷線的人回來接下一棒', i);
  // 中途進來的人先看；有人離開
  var L = await phone(mk, '小明'); await until(function () { return L.do('press("join")'); }); ok(await until(async function () { return /先看/.test((await L.i()).task); }), tag + '中途進來的先看');
  await playUntil([A, B, C], async function () { return (await A.i()).done.join('') === '1110'; }); await M.do('click("dw-menu")'); await M.shot('menu'); await M.do('press("leave")'); await M.do('press("leave")'); ok((await M.i()).screen === 'hall' && await until(async function () { return (await A.i()).step === 3; }, 6000), tag + '有人離開，自動跳過他');
  ok(await playUntil([A, B, C], phaseIs(A, 'show')), tag + '少一個人也玩得完'); var four = [A, B, C, L]; ok(await sameBooks(four), tag + '中途進來的人也拿得到全部的圖');
  // 翻本時房主斷線、重新整理
  await A.ev('__T.net(false)'); ok(await until(async function () { return (await B.i()).note; }, 6000), tag + '房主斷線會提示'); await A.ev('__T.net(true)'); ok(await until(async function () { return !(await B.i()).note; }, 6000), tag + '房主回來就恢復');
  await A.do('click("dw-next")'); await A.reload(); await A.do('press("resume")'); ok(await until(async function () { i = await A.i(); return i.phase === 'show' && i.pos.join() === '0,1'; }), tag + '翻本時房主重新整理，停在同一頁', i);
  for (var k = 0; k < 20; k++) { await A.do('click("dw-next")'); await sleep(20); }
  ok(await allAt(four, function (x) { return x.phase === 'over'; }), tag + '看完'); await B.reload(); ok(await until(function () { return B.do('press("join")'); }), tag + '結束後重新整理還進得來'); await until(async function () { return (await A.i()).seats.length === 4; });
  await clean(four.concat(M), tag);
}
/* 擲骰子抓位：每支手機順序一樣、每局重抓、還沒抓完不能選題目 */
async function dice(mk) {
  var tag = '抓位：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x, 390, 700, 2); }), A = ps[0], B = ps[1], i, got = [], bad1 = [], real = function (P) { return P.ev('(function(){DrawEngine.roll=DrawEngine.__roll})()'); };
  await room(ps, 'normal'); await real(A);
  var look = function () { return all(ps, function (p) { return p.ev('(function(){var n=DrawNet.state,b=document.getElementById("dw-body");return {who:n.who.map(function(w){return w.name}),me:n.me,dice:n.dice,roll:DrawNet.rolling(),mode:document.getElementById("draw").dataset.mode,rows:[].map.call(b.querySelectorAll(".dw-roll-list>div"),function(d){return d.innerText.replace(/\\s+/g," ")}),die:[].map.call(b.querySelectorAll(".dw-die"),function(d){return [Number(d.dataset.v),d.querySelectorAll("u.on").length]}),pick:b.querySelectorAll("[data-pick]").length,time:document.getElementById("dw-time").offsetParent!==null,skip:b.querySelectorAll("[data-dw=skip-roll]").length,left:n.deadline-Date.now(),task:document.getElementById("dw-task").innerText}})()'); }); };
  for (var r = 0; r < 5; r++) {
    if (r) await A.ev('DrawNet.state.phase="over";DrawNet.start()'); else await A.do('press("start")');
    if (!r) { ok(await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'roll'; }); }, 2500), tag + '按開始後，大家都先看到擲骰子', i); ok(i.every(function (x) { return !x.pick && !x.time && x.rows.length === 4; }), tag + '抓位時不能選題目、沒有倒數', i[1]); ok(i[0].skip === 1 && !i[1].skip, tag + '只有房主有「馬上開始」'); await B.shot('dice-0'); }
    ok(await until(async function () { i = await look(); return i.every(function (x) { return /^1 /.test(x.rows[0] || ''); }); }, 5000), tag + '第 ' + (r + 1) + ' 局：順序排好', i); if (!r) await B.shot('dice-2');
    var w = i[0].who, sums = i[0].dice.map(function (d) { return d[0] + d[1]; }); got.push(w.join());
    if (!i.every(function (x) { return x.who.join() === w.join() && JSON.stringify(x.dice) === JSON.stringify(i[0].dice) && x.die.every(function (d, k) { return d[0] === d[1] && d[0] === i[0].dice[k >> 1][k % 2]; }) && x.rows.every(function (t, k) { return t === (k + 1) + ' ' + (k === x.me ? '你' : w[k]) + ' ' + sums[k] + '點'; }) && x.task.indexOf('傳給 ' + w[(x.me + 1) % 4]) >= 0; })) bad1.push(i);
    if (r === 1) { await B.reload(); await B.do('press("rejoin")'); }
    if (r === 3) { ok(await A.do('press("skip-roll")') && await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'pick'; }); }, 1500), tag + '房主按「馬上開始」，大家一起跳過', i); }
    else ok(await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'pick'; }); }, 5000), tag + '第 ' + (r + 1) + ' 局：抓完一起選題目', i);
    if (!i.every(function (x) { return x.pick >= 3 && x.time && x.left > 40000; })) bad1.push(['時間', i.map(function (x) { return [x.pick, x.time, x.left]; })]);
  }
  ok(!bad1.length, tag + '每支手機的順序、點數、提示都一樣，選題目的時間沒有少', bad1[0]); ok(new Set(got).size > 1, tag + '每局重新抓', got); await clean(ps, tag);
}
/* 時間到自動交、掉三成訊息、房主離開 */
async function lossy(mk) {
  var tag = '掉訊息：', four = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), A = four[0], B = four[1], C = four[2], i;
  await room(four, 'normal'); await all(four, function (p) { return p.ev('__loss=0.3'); }); await until(async function () { return (await A.i()).seats.length === 4; }); await A.do('press("start")'); await until(async function () { return (await B.i()).mode === 'pick'; }); await B.do('own("打到一半",true)'); ok(await until(async function () { return (await A.i()).phase === 'play'; }, 12000), tag + '沒選題目，時間到幫忙選'); i = JSON.parse(await A.do('book()')); ok(i[0][1][3] === '打到一半' && i[1][1] === 3, tag + '題目打到一半時間到，就用打好的', i[0][1]);
  await until(async function () { return (await C.i()).mode === 'draw'; }); await C.stroke([[0.3, 0.3], [0.7, 0.6]]); await C.shot('draw'); ok(/⏰/.test((await C.i()).time), tag + '有倒數');
  ok(await until(async function () { return (await A.i()).step === 1; }, 20000), tag + '時間到自動換下一棒'); var bk = JSON.parse(await A.do('book()'))[2].map(function (r) { return r[0]; }); ok(bk.filter(Array.isArray).length === 1 && bk.filter(function (x) { return x === 'skip'; }).length === 3, tag + '畫一半的自動交，空白的算沒交', bk);
  await until(async function () { return (await A.i()).mode === 'guess'; }); await A.shot('guess'); i = await all(four, function (p) { return p.i(); }); ok(i.some(function (x) { return /自己編/.test(x.task); }), tag + '上一棒沒交，請他自己編');
  ok(await playUntil(four, phaseIs(A, 'show'), 60000), tag + '掉三成訊息也玩得完', await A.i()); await all(four, function (p) { return p.ev('__loss=0'); }); ok(await sameBooks(four), tag + '掉的圖都補齊');
  var rs = await all(four, function (p) { return p.do('rate()'); }); ok(rs.every(function (r) { return r.max <= 10; }), tag + '每支手機每秒都不超過 10 則', rs);
  await clean(four, tag); await A.do('click("dw-menu")'); await A.do('press("leave")'); await A.do('press("leave")'); ok((await A.i()).screen === 'hall' && await until(async function () { return /傳情畫意/.test((await B.i()).panel); }), tag + '房主離開，大家回到房間清單');
}

/* 擺出最擠的畫面：8 人、名字很長、題目很長 */
function pose(m, host) {
  var E = DrawEngine, N = DrawNet.state, S = DrawGame.debug(), n = 8, who = [], i, ink = [[0, 1, E.enc([[60, 60], [940, 60], [940, 940], [60, 940], [60, 60]])], [1, 2, E.enc([[200, 700], [500, 200], [800, 700]])]];
  for (i = 0; i < n; i++) who.push({ id: i ? 'p' + i : __mjPerf.state.clientId, name: '很長的名字測試看' + i, avatar: 'handsome', on: i !== 5 });
  if (__mjPerf.state.screen !== 'draw') DrawGame.open(); S.net = true; S.key = ''; S.browse = false; S.panel = false;
  var W = '天上掉下來的禮物', g = { n: n, step: m === 'guess' ? 1 : 2, steps: 8, choices: who.map(function () { return [W, '癩蛤蟆吃天鵝肉', '熱鍋上的螞蟻']; }), picks: who.map(function () { return 0; }), pos: [0, m === 'word' ? 0 : m === 'last' ? 8 : 1], score: who.map(function (_, k) { return m === 'over' ? 16 - k : 0; }), now: m === 'last' ? { by: host ? [3, 4] : [0, 4], yes: host ? 5 : 0, no: host ? 2 : 0, votes: {}, ok: !!host } : null, done: who.map(function (_, k) { return m === 'wait' ? +(k < 3) : 0; }), ver: [], pages: [] };
  N.pages = {}; for (var b = 0; b < n; b++) { g.ver.push([]); g.pages.push([]); for (var s = 0; s < 8; s++) { g.ver[b].push(1); var p = g.pages[b][s] = s % 2 ? { v: 1, t: '一二三四五六七八九十一二三四五六' } : { v: 1, d: ink }; N.pages[b + '-' + s] = p; } }
  N.mode = host ? 'host' : 'guest'; N.joined = true; N.roomName = '很長的名字測試看的房間'; N.hostId = who[host ? 0 : 1].id; N.who = who; N.seats = who; N.me = 0; N.round = 1; N.v = g; N.g = g; N.lastHost = Date.now() + 1e9; N.deadline = Date.now() + 9e5;
  N.phase = { room: 'room', roll: 'pick', pick: 'pick', over: 'over' }[m] || (m === 'word' || m === 'pic' || m === 'last' ? 'show' : 'play'); N.hostOff = m === 'wait' && !host; N.dice = m === 'roll' ? E.roll(n).dice : null; N.rollEnd = Date.now() + 3300; N.onChange(); return true;
}
function check(m) {
  var out = [], W = innerWidth, H = innerHeight, r = function (e) { return e.getBoundingClientRect(); }, vis = function (e) { return e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden'; }, pn = document.getElementById('dw-panel'), panel = vis(pn), root = panel ? pn : document.getElementById('draw');
  var els = [].slice.call(root.querySelectorAll('button,input,canvas,#dw-task b,#dw-cap,#dw-ans,#dw-big b')).filter(vis), scroller = panel ? pn : document.getElementById('dw-body');
  els.forEach(function (e) {
    var q = r(e), id = e.id || e.textContent.slice(0, 8), roll = scroller.contains(e); if (q.left < -1 || q.right > W + 1 || (!roll && (q.top < -1 || q.bottom > H + 1))) out.push(id + ' 超出 ' + [q.left, q.top, q.right, q.bottom].map(Math.round));
    if (e.tagName === 'BUTTON') { if (q.height < 31 || q.width < 31) out.push(id + ' 太小 ' + Math.round(q.width) + 'x' + Math.round(q.height)); if (e.scrollWidth > e.clientWidth + 1) out.push(id + ' 字被切掉'); }
    if (e.scrollHeight > e.clientHeight + 3 && /cap|ans/.test(id)) out.push(id + ' 字太高');
  });
  for (var i = 0; i < els.length; i++) for (var j = i + 1; j < els.length; j++) { var a = r(els[i]), b = r(els[j]); if (els[i].contains(els[j]) || els[j].contains(els[i])) continue; if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) out.push((els[i].id || els[i].textContent.slice(0, 6)) + ' 壓到 ' + (els[j].id || els[j].textContent.slice(0, 6))); }
  if (m === 'roll') { var bx = document.getElementById('dw-body'); if (bx.scrollHeight > bx.clientHeight + 1) out.push('要捲動才看得完 ' + bx.scrollHeight + '/' + bx.clientHeight); if (bx.querySelectorAll('.dw-roll-list>div').length !== 8) out.push('沒有 8 個人'); [].forEach.call(bx.querySelectorAll('.dw-roll-list>div'), function (d) { var q = r(d), s = r(d.querySelector('small')); if (s.right > q.right - 1 || d.querySelector('b').clientWidth < 40) out.push('格子太擠 ' + Math.round(s.right - q.right) + ' ' + d.querySelector('b').clientWidth); }); }
  if (scroller.scrollWidth > scroller.clientWidth + 1) out.push('可以左右捲'); var de = document.scrollingElement; if (de.scrollHeight > H + 1 || de.scrollWidth > W + 1) out.push('整頁可以捲動');
  var cv = document.getElementById('dw-canvas'), side = vis(cv) && !panel ? Math.round(r(cv).width) : 0; if (side && Math.abs(r(cv).width - r(cv).height) > 1) out.push('畫布不是正方形'); if (!panel && m === 'draw' && side < Math.min(W, H) * 0.62) out.push('畫布太小 ' + side);
  return { bad: out, side: side };
}
async function view(mk, part) {
  var P = await phone(mk, '版面' + part, 390, 760, 1), list = [['iPhone 直', 393, 659], ['iPhone 直 115%', 342, 573], ['iPhone App', 393, 759], ['iPhone App 115%', 342, 660], ['115% 記錄值', 374, 810], ['小手機', 360, 560], ['小手機 115%', 320, 500], ['大手機', 440, 780], ['手機橫', 852, 345], ['手機橫 115%', 741, 300], ['小手機橫', 667, 320],
    ['iPad 直', 768, 954], ['iPad 橫', 1024, 698], ['iPad App 直', 768, 1004], ['iPad App 橫', 1024, 748], ['電腦', 1366, 768], ['iPhone 打字', 393, 400], ['iPhone 打字 115%', 342, 330]].filter(function (_, i) { return i % 4 === part; });
  for (var x of list) {
    await P.size(x[1], x[2]); await sleep(200); var res = [], modes = /打字/.test(x[0]) ? ['guess', 'pick'] : ['room', 'roll', 'pick', 'draw', 'guess', 'wait', 'word', 'pic', 'last', 'over'], side = 0;
    for (var m of modes) for (var host of [0, 1]) {
      var e = await P.ev('(' + pose + ')("' + m + '",' + host + ')'); await sleep(110); var f = await P.ev('(' + check + ')("' + m + '")'); if (e !== true || !f || f.err) res.push(m + ' ' + JSON.stringify([e, f])); else { f.bad.forEach(function (t) { res.push(m + (host ? '(房主)' : '') + ' ' + t); }); if (m === 'draw' || m === 'guess') side = f.side; }
      if (host || /pic|draw|guess/.test(m)) await P.shot('v-' + x[1] + 'x' + x[2] + '-' + m + host);
    }
    ok(!res.length, '版面 ' + x[0] + ' ' + x[1] + '×' + x[2] + '：畫布 ' + side, res.slice(0, 8));
  }
  await clean([P], '版面：');
}
async function hall(mk) {
  var P = await mk('大廳', 393, 659, 1, true); await P.go(); await P.ev('__T.enter("大廳")'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  for (var x of [[393, 659], [342, 573], [852, 345], [768, 954]]) { await P.size(x[0], x[1]); await sleep(250);
    var r = await P.ev('["btn-enter-mahjong","btn-enter-big2","btn-enter-banqi","btn-enter-idiot2","btn-enter-stairs","btn-enter-draw","btn-hall-leaderboard","btn-hall-chat"].map(function(i){var e=document.getElementById(i);e.scrollIntoView({block:"center"});var q=e.getBoundingClientRect(),t=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return !!t&&(t===e||e.contains(t))})');
    ok(Array.isArray(r) && r.every(Boolean), '大廳 ' + x.join('×') + '：每個遊戲都捲得到、按得到', r); await P.shot('hall-' + x[0]); }
}
T.main(async function (mk) {
  if (WHAT === 'all' || WHAT === 'view') await Promise.all([hall(mk)].concat([0, 1, 2, 3].map(function (p) { return view(mk, p); })));
  if (WHAT === 'all' || WHAT === 'dice') await dice(mk);
  if (WHAT === 'all' || WHAT === 'trouble') await trouble(mk);
  if (WHAT === 'all' || WHAT === 'lossy') await lossy(mk);
  for (var n = 3; n <= 8; n++) if (WHAT === 'all' || WHAT === String(n)) await full(mk, n);
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
