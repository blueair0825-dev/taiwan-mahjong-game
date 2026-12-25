#!/usr/bin/env node
/* 超級猜一猜實際操作測試：用 Chrome 開好幾支模擬手機，用手指畫圖、打字猜、評分、公布。
   用法：node tests/sketch-online.js [all｜3～8（幾個人玩一整局）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜view（各種螢幕）]   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad
   可以同時開好幾個一起跑。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0;
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) { __pub.push([Date.now(), String(m).length]); if (window.__loss && /"game":"sketch"/.test(m) && Math.random() < window.__loss) return; return p.apply(c, arguments); }; return c;
  };
  window.D = {
    i: function () { var s = SketchGame.debug(), n = SketchNet.state; return { screen: __mjPerf.state.screen, mode: s.mode, wait: !!s.wait, panel: vis($('sk-panel')) ? $('sk-panel').innerText : '', phase: n.phase, at: n.v && n.v.at, me: n.me, joined: n.joined, seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }),
      done: n.v && n.v.done, score: n.v && n.v.score, task: $('sk-task').innerText, body: vis($('sk-body')) ? $('sk-body').innerText : '', cap: vis($('sk-cap')) ? $('sk-cap').innerText : '', list: vis($('sk-list')) ? $('sk-list').innerText.replace(/\s+/g, ' ') : '', big: vis($('sk-big')) ? $('sk-big').innerText : '', ink: s.ink.length, note: vis($('sk-note')), time: $('sk-time').innerText, errs: __errs.slice() }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#sketch [data-dw="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    pick: function (k) { var b = document.querySelectorAll('#sketch [data-pick]')[k]; if (!vis(b)) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    rect: function () { var r = $('sk-canvas').getBoundingClientRect(); return [r.left, r.top, r.width]; },
    own: function (t, only) { var e = $('sk-own'); if (!vis(e)) return false; e.value = t; if (!only) e.form.querySelector('button').click(); return true; },
    guess: function (t, only) { if (!vis($('sk-input'))) return false; $('sk-input').value = t; $('sk-input').dispatchEvent(new Event('input')); if (!only) $('sk-send').click(); return true; },
    marks: function () { return [].map.call(document.querySelectorAll('#sk-list [data-m]'), function (b) { return [Number(b.dataset.m), b.classList.contains('yes')]; }); },
    mark: function (i) { var b = document.querySelector('#sk-list [data-m="' + i + '"]'); if (!vis(b)) return false; b.click(); return true; },
    dots: function () { var c = $('sk-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = 0; for (var i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 700) n++; return n; },
    pics: function () { var g = SketchNet.state.v; return JSON.stringify(g.ver.map(function (_, b) { var p = SketchNet.page(b, 0); return p && (p.skip ? 'skip' : p.d); })); },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true), hall = function () { return until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); }; P.name = name; await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await hall(); await P.ev('document.getElementById("btn-enter-sketch").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  P.touch = function (type, x, y) { return P.send('Input.dispatchTouchEvent', { type: type, touchPoints: type === 'touchEnd' ? [] : [{ x: x, y: y, id: 1 }] }); };
  P.stroke = async function (pts) { var r = await P.do('rect()'), at = function (p) { return [r[0] + p[0] * r[2], r[1] + p[1] * r[2]]; }, a = at(pts[0]); await P.touch('touchStart', a[0], a[1]); for (var p of pts.slice(1)) { a = at(p); await P.touch('touchMove', a[0], a[1]); } await P.touch('touchEnd'); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function phaseIs(P, ph) { return async function () { return (await P.i()).phase === ph; }; }
function allAt(ps, f, ms) { return until(async function () { return (await all(ps, function (p) { return p.i(); })).every(f); }, ms || 6000); }
async function room(ps, time) {
  var A = ps[0]; await A.do('press("create")'); if (time) await A.do('press("time","' + time + '")');
  for (var k = 1; k < ps.length; k++) { await until(function () { return ps[k].do('press("join")'); }); await until(async function () { return (await A.i()).seats.length === k + 1; }); }
  return allAt(ps, function (x) { return x.joined; });
}
function rnd() { return 0.1 + Math.random() * 0.8; }
async function paint(P) { await P.stroke([[rnd(), rnd()], [rnd(), rnd()], [rnd(), rnd()]]); await P.stroke([[rnd(), rnd()], [rnd(), rnd()]]); }
/* 每支手機照畫面上的指示做一步（評分照電腦勾好的）；房主看到公布就按下一張 */
async function act(P) {
  var i = await P.i(); if (i.err || i.panel) return;
  if (i.mode === 'pick') await P.do('pick(' + Math.floor(Math.random() * 3) + ')');
  else if (i.mode === 'draw') { await paint(P); await P.do('click("sk-done")'); }
  else if (i.mode === 'guess' && !i.wait) await P.do('guess("' + P.name + '猜")');
  else if (i.mode === 'judge') await P.do('click("sk-publish")');
  else if (i.phase === 'reveal') await P.do('click("sk-next")');
}
function playUntil(ps, f, ms) { return until(async function () { var x = await f(); if (x) return x; await all(ps, act); return null; }, ms || 40000); }
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(!i.errs.length, tag + p.name + ' 沒有程式錯誤', i.errs); } }

async function full(mk, n) {
  var tag = n + ' 人：', names = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'].slice(0, n), ps = await all(names, function (x) { return phone(mk, x); }), A = ps[0], wrong = [], want = names.map(function () { return 0; }), is, k, x;
  ok(await room(ps), tag + '大家都進得了房間'); await A.shot('room-' + n);
  ok(await A.do('press("start")') && await allAt(ps, function (i) { return i.mode === 'pick' && !i.panel; }), tag + '大家都在選題目');
  await all(ps, function (p, j) { return p.do(j ? 'pick(' + j % 3 + ')' : 'own("阿公<b>的題目")'); });
  ok(await allAt(ps, function (i) { return i.mode === 'draw'; }), tag + '大家同時畫自己的題目'); var words = await A.ev('SketchNet.state.v.choices.map(function(c,i){return c[SketchNet.state.v.picks[i]]})');
  is = await all(ps, function (p) { return p.i(); }); ok(words[0] === '阿公<b>的題目' && is.every(function (i, j) { return i.task.indexOf(words[j]) >= 0; }), tag + '每個人看到自己的題目（含自己出題）', is.map(function (i) { return i.task; }));
  await all(ps, async function (p) { await paint(p); await p.do('click("sk-done")'); });
  for (k = 0; k < n; k++) {
    if (!(await allAt(ps, function (i) { return i.phase === 'guess' && i.at === k && (i.me === k ? i.mode === 'wait' : i.mode === 'guess' && !i.wait); }))) { wrong.push([k, '沒有一起開始猜']); break; }
    is = await all(ps, function (p) { return p.i(); });
    var dots = await all(ps, function (p, j) { return j === k ? 99 : p.do('dots()'); }); if (!dots.every(function (d) { return d > 50; })) wrong.push([k, '猜的人看不到圖', dots]);
    if (is.some(function (i, j) { return j !== k && (i.task + i.body + i.cap + i.list).indexOf(words[k]) >= 0; })) wrong.push([k, '題目先漏出來了']);
    if (!k) await ps[1].shot('guess-' + n);
    // 照題目猜、多打標點、猜錯各有；第一個先交，其他人不能看到他的答案
    var say = function (j) { return j % 3 === 0 ? words[k] : j % 3 === 1 ? '猜錯' + j : '很像' + j; }, first = (k + 1) % n; await ps[first].do('guess(' + JSON.stringify(say(first)) + ')');
    await until(async function () { return (await A.i()).done[first]; }); is = await all(ps, function (p) { return p.i(); }); if (is.some(function (i, j) { return j !== first && (i.task + i.body + i.list).indexOf(say(first)) >= 0 && j !== k; })) wrong.push([k, '看得到別人的答案']);
    if (!k) { await A.shot('artist-' + n); await ps[1].shot('said-' + n); }
    await all(ps, function (p, j) { return j === k || j === first ? 0 : p.do('guess(' + JSON.stringify(say(j)) + ')'); });
    if (!(await until(async function () { return (await ps[k].i()).mode === 'judge'; }))) { wrong.push([k, '沒有輪到他評分']); break; }
    if (!(await allAt(ps, function (i) { return i.phase === 'judge' && (i.me === k ? i.mode === 'judge' : i.mode === 'wait' && !i.list); }))) wrong.push([k, '評分畫面不對']);
    var ms = await ps[k].do('marks()'); if (ms.length !== n - 1 || ms.some(function (m) { return m[1] !== (say(m[0]) === words[k]); })) wrong.push([k, '先勾的不對', ms]);
    for (x of ms) if (/很像/.test(say(x[0]))) await ps[k].do('mark(' + x[0] + ')'); // 畫的人覺得「很像」也算
    if (!k) await A.shot('judge-' + n);
    names.forEach(function (_, j) { if (j !== k && j % 3 !== 1) want[j]++; }); await ps[k].do('click("sk-publish")');
    if (!(await allAt(ps, function (i) { return i.phase === 'reveal' && i.mode === 'show' && i.cap.indexOf(words[k]) >= 0 && JSON.stringify(i.score) === JSON.stringify(want); }))) wrong.push([k, '公布或分數不對', want, (await ps[1].i()).score]);
    is = await all(ps, function (p) { return p.i(); }); if (is.some(function (i) { return i.list !== is[0].list || (i.list.match(/\+1/g) || []).length !== ms.filter(function (m) { return m[0] % 3 !== 1; }).length; })) wrong.push([k, '公布的答案不同步', is[0].list]);
    if (!k) { await ps[1].shot('reveal-' + n); await ps[1].ev('document.querySelector("#sk-react [data-e]").click()'); ok(await until(function () { return A.ev('document.querySelectorAll("#sk-emos i").length'); }, 2000), tag + '表情傳得到'); ok(!(await ps[1].do('click("sk-next")')), tag + '只有房主能換下一張'); }
    await A.do('click("sk-next")');
  }
  ok(!wrong.length, tag + n + ' 張圖都對：看得到圖、題目和答案不外漏、畫的人評分、同步公布', wrong.slice(0, 3));
  ok(await allAt(ps, function (i) { return i.phase === 'over' && /全部看完/.test(i.panel); }), tag + '看完顯示名次'); await A.shot('over-' + n);
  var sc = await all(ps, function (p) { return p.ev('JSON.stringify([SketchNet.state.v.score,SketchNet.state.who.map(function(w){return SketchNet.state.total[w.id]})])'); }); ok(sc.every(function (s) { return s === JSON.stringify([want, want]); }), tag + '分數正確、每支手機一樣：' + want.join(' '), sc[0]);
  var pc = await all(ps, function (p) { return p.do('pics()'); }); ok(pc.every(function (s) { return s === pc[0]; }) && !/null|skip/.test(pc[0]), tag + '每支手機的圖都一樣');
  await ps[1].do('press("look")'); await ps[1].do('click("sk-next")'); is = await ps[1].i(); ok(is.cap.indexOf(words[1]) >= 0 && !is.panel && (await A.i()).panel, tag + '自己可以再看一次', is); for (k = 0; k < n; k++) await ps[1].do('click("sk-next")'); ok(/全部看完/.test((await ps[1].i()).panel), tag + '看完回到結果');
  var r = await A.do('rate()'); ok(r.max <= 10, tag + '房主每秒最多 ' + r.max + ' 則（上限 10），最大一則 ' + Math.round(r.big / 1024) + ' KB', r);
  ok(await A.do('press("start")') && await playUntil(ps, async function () { var i = await A.i(); return i.phase === 'over'; }, 60000), tag + '可以再玩一整局'); sc = await A.ev('SketchNet.state.who.map(function(w){return SketchNet.state.total[w.id]})'); ok(JSON.stringify(sc) === JSON.stringify(want), tag + '累計分數有留著', [sc, want]);
  await clean(ps, tag);
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], M = ps[3], i;
  await room(ps, 'free'); await A.do('press("start")'); await until(async function () { return (await B.i()).mode === 'pick'; }); await B.do('own(" ")'); await sleep(200); ok((await B.i()).mode === 'pick', tag + '自己出題空白的不能送');
  await all(ps, function (p) { return p.do('pick(0)'); }); ok(await allAt(ps, function (x) { return x.mode === 'draw' && !x.time; }), tag + '不限時沒有倒數');
  await B.stroke([[0.2, 0.2], [0.8, 0.8]]); await B.stroke([[0.2, 0.8], [0.8, 0.2]]); var d2 = await B.do('dots()'); await B.do('click("sk-undo")'); var d1 = await B.do('dots()'); await B.do('click("sk-clear")'); var d0 = await B.do('dots()'); await B.do('click("sk-done")'); ok((await B.i()).mode === 'draw', tag + '空白的不能交'); await B.do('click("sk-undo")');
  ok(d2 > d1 && d1 > 0 && d0 === 0 && await B.do('dots()') === d1, tag + '復原、清除、救回都正常', [d2, d1, d0]);
  await B.reload(); ok(await B.do('press("rejoin")') && await until(async function () { i = await B.i(); return i.mode === 'draw' && i.ink >= 1 && !i.panel; }) && await B.do('dots()') === d1, tag + '客人重新整理回來，草稿還在', i);
  await B.do('click("sk-done")'); ok(await until(async function () { return /交出去/.test((await B.i()).task); }), tag + '交出去'); await B.do('press("reopen")'); ok(await until(async function () { i = await B.i(); return i.mode === 'draw' && i.ink >= 1; }), tag + '可以拿回來再改'); await B.do('click("sk-done")'); ok(await until(async function () { return (await A.i()).done[1]; }), tag + '改完再交');
  await C.ev('__T.net(false)'); await paint(C); await C.do('click("sk-done")'); await sleep(300); ok(!(await A.i()).done[2], tag + '斷線時房主還沒收到'); await C.ev('__T.net(true)'); ok(await until(async function () { return (await A.i()).done[2]; }, 6000), tag + '連上後自動補送');
  await A.reload(); ok(await A.do('press("resume")') && await until(async function () { i = await A.i(); return i.phase === 'draw' && i.seats.length === 4 && i.done[1] && i.done[2]; }), tag + '房主重新整理回來，大家交的都還在', i);
  await paint(A); await A.do('click("sk-done")'); await paint(M); await M.do('click("sk-done")'); ok(await until(async function () { return (await B.i()).mode === 'guess'; }), tag + '開始猜第一張');
  // 猜的時候：斷線補送、有人一直斷線由房主跳過
  await B.do('guess("打一半",true)'); await B.reload(); await B.do('press("rejoin")'); ok(await until(async function () { i = await B.i(); return i.mode === 'guess' && !i.wait && await B.ev('document.getElementById("sk-input").value') === '打一半'; }), tag + '猜到一半重新整理，字還在');
  await B.ev('__T.net(false)'); await B.do('guess("斷線猜的")'); await sleep(200); await B.ev('__T.net(true)'); ok(await until(async function () { return (await A.i()).done[1]; }, 6000), tag + '斷線時猜的也會補送'); await C.do('guess("爸爸猜")');
  await M.ev('__T.net(false)'); ok(await until(async function () { return (await A.i()).seats[3] === '媽媽斷'; }, 6000), tag + '看得出誰斷線'); await A.do('press("hurry")'); ok((await A.i()).phase === 'guess', tag + '不等了：第一下先問'); await A.do('press("hurry")'); ok(await until(async function () { return (await A.i()).mode === 'judge'; }), tag + '不等了：跳過斷線的人'); ok(/媽媽 沒有猜/.test((await A.i()).list), tag + '沒猜的人看得出來', (await A.i()).list);
  // 房主評分時重新整理
  await A.reload(); await A.do('press("resume")'); ok(await until(async function () { return (await A.i()).mode === 'judge'; }), tag + '評分時房主重新整理，回來繼續評'); await A.do('mark(1)'); await A.do('click("sk-publish")'); ok(await until(async function () { i = await B.i(); return i.phase === 'reveal' && i.score[1] === 1; }), tag + '公布後加分', i); await M.ev('__T.net(true)'); await until(async function () { return (await M.i()).phase === 'reveal'; });
  await A.reload(); await A.do('press("resume")'); ok(await until(async function () { i = await A.i(); return i.phase === 'reveal' && i.at === 0 && i.score[1] === 1; }), tag + '公布時房主重新整理，停在同一張', i);
  // 中途進來的先看；輪到評分的人離開，自動公布
  var L = await phone(mk, '小明'); await until(function () { return L.do('press("join")'); }); ok(await until(async function () { return (await L.i()).phase === 'reveal' && (await L.do('dots()')) > 50; }, 8000), tag + '中途進來的人看得到圖'); await A.do('click("sk-next")'); ok(await until(async function () { return /先看/.test((await L.i()).task); }), tag + '中途進來的先看');
  await all([A, C, M], function (p) { return p.do('guess("' + p.name + '猜")'); }); await until(async function () { return (await B.i()).mode === 'judge'; }); await B.do('click("sk-menu")'); await B.shot('menu'); await B.do('press("leave")'); await B.do('press("leave")'); ok((await B.i()).screen === 'hall' && await until(async function () { i = await A.i(); return i.phase === 'reveal' && i.at === 1; }, 6000), tag + '評分的人離開，自動公布', i);
  await A.ev('__T.net(false)'); ok(await until(async function () { return (await C.i()).note; }, 6000), tag + '房主斷線會提示'); await A.ev('__T.net(true)'); ok(await until(async function () { return !(await C.i()).note; }, 6000), tag + '房主回來就恢復');
  ok(await playUntil([A, C, M], phaseIs(A, 'over')), tag + '少一個人也玩得完'); ok(await allAt([A, C, M, L], function (x) { return x.phase === 'over'; }), tag + '大家都看到結果'); ok(await A.do('press("start")') && await allAt([A, C, M, L], function (x) { return x.mode === 'pick'; }), tag + '下一局新來的人一起玩');
  await clean(ps.concat(L), tag);
}
async function lossy(mk) {
  var tag = '掉訊息：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], i;
  await room(ps, 'normal'); await A.do('press("start")'); await until(async function () { return (await B.i()).mode === 'pick'; }); await B.do('own("打到一半",true)'); ok(await until(async function () { return (await A.i()).phase === 'draw'; }, 12000), tag + '沒選題目，時間到幫忙選'); i = await A.ev('[SketchNet.state.v.choices[1][3],SketchNet.state.v.picks[1]]'); ok(i[0] === '打到一半' && i[1] === 3, tag + '題目打到一半時間到，就用打好的', i);
  await until(async function () { return (await C.i()).mode === 'draw'; }); await paint(A); await paint(C); ok(/⏰/.test((await C.i()).time), tag + '有倒數'); await C.shot('draw'); ok(await until(async function () { return (await A.i()).phase === 'guess'; }, 20000), tag + '時間到自動交，開始猜'); i = JSON.parse(await A.do('pics()')); ok(Array.isArray(i[0]) && i[1] === 'skip' && Array.isArray(i[2]) && i[3] === 'skip', tag + '畫一半的自動交，空白的算沒交', i);
  await until(async function () { return (await B.i()).mode === 'guess'; }); await B.do('guess("沒按送出",true)'); ok(await until(async function () { return (await A.i()).mode === 'judge'; }, 12000), tag + '猜到一半時間到，自動送出'); ok(/沒按送出/.test((await A.i()).list), tag + '打好的字有算', (await A.i()).list); await A.do('mark(1)');
  ok(await until(async function () { i = await C.i(); return i.phase === 'reveal' && i.score[1] === 1; }, 14000), tag + '評分時間到，照勾的公布', i); await A.do('click("sk-next")'); ok(await until(async function () { i = await C.i(); return i.at === 1 && i.phase === 'reveal' && /沒畫到/.test(i.big); }), tag + '沒畫到的直接公布', i); await C.shot('nopic');
  await all(ps, function (p) { return p.ev('__loss=0.3'); }); ok(await playUntil(ps, phaseIs(A, 'over'), 60000), tag + '掉三成訊息也玩得完', await A.i()); await A.do('press("start")'); ok(await playUntil(ps, async function () { i = await A.i(); return i.phase === 'reveal' && i.at === 3; }, 70000), tag + '第二局從頭掉三成也玩得完', i);
  await all(ps, function (p) { return p.ev('__loss=0'); }); ok(await until(async function () { var p = await all(ps, function (x) { return x.do('pics()'); }); return p.every(function (x) { return x === p[0] && !/null/.test(x); }); }, 8000), tag + '掉的圖都補齊');
  var rs = await all(ps, function (p) { return p.do('rate()'); }); ok(rs.every(function (r) { return r.max <= 10; }), tag + '每支手機每秒都不超過 10 則', rs); await clean(ps, tag);
  await A.do('click("sk-menu")'); await A.do('press("leave")'); await A.do('press("leave")'); ok((await A.i()).screen === 'hall' && await until(async function () { return /超級猜一猜/.test((await B.i()).panel); }), tag + '房主離開，大家回到房間清單');
}
/* 擺出最擠的畫面：8 人、名字很長、題目和答案很長 */
function pose(m, host) {
  var E = SketchEngine, N = SketchNet.state, S = SketchGame.debug(), n = 8, who = [], i, ink = [[0, 1, E.enc([[60, 60], [940, 60], [940, 940], [60, 940], [60, 60]])], [1, 2, E.enc([[200, 700], [500, 200], [800, 700]])]];
  for (i = 0; i < n; i++) who.push({ id: i ? 'p' + i : __mjPerf.state.clientId, name: '很長的名字測試看' + i, avatar: 'handsome', on: i !== 5 });
  if (__mjPerf.state.screen !== 'sketch') SketchGame.open(); S.net = true; S.key = ''; S.browse = m === 'look'; S.panel = false;
  var W = '一二三四五六七八九十一二三四五六', at = m === 'judge' || m === 'artist' ? 0 : 1, ph = { room: 'room', artist: 'guess', wait: 'judge', show: 'reveal', look: 'over' }[m] || m, z = who.map(function () { return 0; });
  var g = { n: n, phase: ph, at: at, choices: who.map(function () { return ['天上掉下來的禮物', '癩蛤蟆吃天鵝肉', '熱鍋上的螞蟻', W]; }), picks: who.map(function () { return ph === 'pick' ? -1 : 3; }), guesses: who.map(function () { return who.map(function (_, k) { return k === 6 ? '' : W; }); }), marks: who.map(function () { return who.map(function (_, k) { return k % 2; }); }), done: who.map(function (_, k) { return ph === 'judge' ? +(k !== at) : ph === 'guess' && m === 'artist' ? +(k < 3) : 0; }), score: z.map(function (_, k) { return 7 - k; }), ver: who.map(function () { return [1]; }), pages: who.map(function () { return [{ v: 1, d: ink }]; }) };
  if (m === 'wait') g.at = 1; N.pages = {}; who.forEach(function (_, b) { N.pages[b + '-0'] = g.pages[b][0]; }); N.total = {}; who.forEach(function (w) { N.total[w.id] = 28; });
  N.mode = host ? 'host' : 'guest'; N.joined = true; N.mine = null; N.roomName = '很長的名字測試看的房間'; N.hostId = who[host ? 0 : 1].id; N.who = who; N.seats = who; N.me = 0; N.round = 1; N.v = g; N.g = g; N.lastHost = Date.now() + 1e9; N.deadline = Date.now() + 9e5; N.phase = ph; N.hostOff = (m === 'wait' || m === 'show') && !host;
  if (m === 'look') { S.look = 0; S.key = [N.token, 1, 'over/1'].join('/'); document.getElementById('sk-panel').classList.add('hidden'); S.page = ''; } SketchGame.debug().active = true; N.onChange(); if (m === 'look') { S.browse = true; document.getElementById('sk-panel').classList.add('hidden'); S.panel = false; N.onChange('page'); } return true;
}
function check(m) {
  var out = [], W = innerWidth, H = innerHeight, r = function (e) { return e.getBoundingClientRect(); }, vis = function (e) { return e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden'; }, pn = document.getElementById('sk-panel'), panel = vis(pn), root = panel ? pn : document.getElementById('sketch'), list = document.getElementById('sk-list'), body = document.getElementById('sk-body');
  var els = [].slice.call(root.querySelectorAll('button,input,canvas,#sk-list,#sk-list>div,#sk-task b,#sk-cap,#sk-big b')).filter(vis), roll = function (e) { return panel ? pn : list.contains(e) && e !== list ? list : body.contains(e) ? body : null; };
  els.forEach(function (e) {
    var q = r(e), id = e.id || e.textContent.slice(0, 8); if (q.left < -1 || q.right > W + 1 || (!roll(e) && (q.top < -1 || q.bottom > H + 1))) out.push(id + ' 超出 ' + [q.left, q.top, q.right, q.bottom].map(Math.round));
    if (e.tagName === 'BUTTON') { if (q.height < 31 || q.width < 31) out.push(id + ' 太小 ' + Math.round(q.width) + 'x' + Math.round(q.height)); if (e.scrollWidth > e.clientWidth + 1) out.push(id + ' 字被切掉'); }
    if (e.parentNode === list && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2)) out.push(id + ' 答案被切掉');
  });
  for (var i = 0; i < els.length; i++) for (var j = i + 1; j < els.length; j++) { var x = els[i], y = els[j]; if (x.contains(y) || y.contains(x) || (roll(x) !== roll(y))) continue; var a = r(x), b = r(y); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) out.push((x.id || x.textContent.slice(0, 6)) + ' 壓到 ' + (y.id || y.textContent.slice(0, 6))); }
  [panel ? pn : body, list].forEach(function (s) { if (vis(s) && s.scrollWidth > s.clientWidth + 1) out.push('可以左右捲'); }); var de = document.scrollingElement; if (de.scrollHeight > H + 1 || de.scrollWidth > W + 1) out.push('整頁可以捲動');
  if (!panel && vis(list) && list.clientHeight < 80) out.push('答案清單太矮 ' + list.clientHeight);
  var cv = document.getElementById('sk-canvas'), side = vis(cv) && !panel ? Math.round(r(cv).width) : 0; if (side && Math.abs(r(cv).width - r(cv).height) > 1) out.push('畫布不是正方形'); if (!panel && m === 'draw' && side < Math.min(W, H) * 0.62) out.push('畫布太小 ' + side); if (!panel && /judge|show|look/.test(m) && side < 100) out.push('圖太小 ' + side);
  return { bad: out, side: side };
}
async function view(mk, part) {
  var P = await phone(mk, '版面' + part, 390, 760, 1), list = [['iPhone 直', 393, 659], ['iPhone 直 115%', 342, 573], ['iPhone App', 393, 759], ['iPhone App 115%', 342, 660], ['115% 記錄值', 374, 810], ['小手機', 360, 560], ['小手機 115%', 320, 500], ['大手機', 440, 780], ['手機橫', 852, 345], ['手機橫 115%', 741, 300], ['小手機橫', 667, 320],
    ['iPad 直', 768, 954], ['iPad 橫', 1024, 698], ['iPad App 直', 768, 1004], ['iPad App 橫', 1024, 748], ['電腦', 1366, 768], ['iPhone 打字', 393, 400], ['iPhone 打字 115%', 342, 330]].filter(function (_, i) { return i % 4 === part; });
  for (var x of list) {
    await P.size(x[1], x[2]); await sleep(200); var res = [], modes = /打字/.test(x[0]) ? ['guess', 'pick'] : ['room', 'pick', 'draw', 'guess', 'artist', 'judge', 'wait', 'show', 'over', 'look'], sides = [];
    for (var m of modes) for (var host of [0, 1]) {
      var e = await P.ev('(' + pose + ')("' + m + '",' + host + ')'); await sleep(110); var f = await P.ev('(' + check + ')("' + m + '")'); if (e !== true || !f || f.err) res.push(m + ' ' + JSON.stringify([e, f])); else { f.bad.forEach(function (t) { res.push(m + (host ? '(房主)' : '') + ' ' + t); }); if (host && f.side) sides.push(m + f.side); }
      if (host) await P.shot('v-' + x[1] + 'x' + x[2] + '-' + m);
    }
    ok(!res.length, '版面 ' + x[0] + ' ' + x[1] + '×' + x[2] + '：' + sides.join(' '), res.slice(0, 8));
  }
  await clean([P], '版面：');
}
async function hall(mk) {
  var P = await mk('大廳', 393, 659, 1, true); await P.go(); await P.ev('__T.enter("大廳")'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  for (var x of [[393, 659], [342, 573], [852, 345], [768, 954]]) { await P.size(x[0], x[1]); await sleep(250);
    var r = await P.ev('["btn-enter-mahjong","btn-enter-big2","btn-enter-banqi","btn-enter-idiot2","btn-enter-stairs","btn-enter-draw","btn-enter-sketch","btn-hall-leaderboard","btn-hall-chat"].map(function(i){var e=document.getElementById(i);e.scrollIntoView({block:"center"});var q=e.getBoundingClientRect(),t=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return !!t&&(t===e||e.contains(t))})');
    ok(Array.isArray(r) && r.every(Boolean), '大廳 ' + x.join('×') + '：每個遊戲都捲得到、按得到', r); await P.shot('hall-' + x[0]); }
}
T.main(async function (mk) {
  if (WHAT === 'all' || WHAT === 'view') await Promise.all([hall(mk)].concat([0, 1, 2, 3].map(function (p) { return view(mk, p); })));
  if (WHAT === 'all' || WHAT === 'trouble') await trouble(mk);
  if (WHAT === 'all' || WHAT === 'lossy') await lossy(mk);
  for (var n = 3; n <= 8; n++) if (WHAT === 'all' || WHAT === String(n)) await full(mk, n);
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
