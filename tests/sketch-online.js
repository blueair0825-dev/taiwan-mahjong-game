#!/usr/bin/env node
/* 超級猜一猜實際操作測試：用 Chrome 開好幾支模擬手機，用手指畫圖、打字猜、評分、公布。
   用法：node tests/sketch-online.js [all｜3～8（幾個人玩一整局）｜dice（擲骰子抓位）｜left（還沒好的人）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜board（存成績、排行榜、畫廊）｜extra（重播、最好笑獎、主題題庫）｜view（各種螢幕）]   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad
   可以同時開好幾個一起跑。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
/* 假的雲端：跟 Firebase 一樣用路徑存取，全部手機共用；down 可以假裝連不上 */
var http = require('http'), DB = {}, down = false, hits = [], fb = http.createServer(function (q, r) {
  var b = '', cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  q.on('data', function (d) { b += d; }).on('end', function () {
    if (q.method === 'OPTIONS') { r.writeHead(200, cors); r.end(); return; } if (down) { r.writeHead(503, cors); r.end(); return; }
    var p = decodeURIComponent(q.url.split('?')[0]).replace(/^\/|\.json$/g, '').split('/'), o = DB, k; hits.push(q.method + ' ' + p.join('/'));
    if (q.method === 'GET') { p.forEach(function (x) { o = o == null ? null : o[x]; }); r.writeHead(200, cors); r.end(JSON.stringify(o == null ? null : o)); return; }
    for (k = 0; k < p.length - 1; k++) o = o[p[k]] = o[p[k]] || {}; if (q.method === 'DELETE') delete o[p[k]]; else o[p[k]] = JSON.parse(b); r.writeHead(200, cors); r.end(b || 'null');
  });
});
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper(port) {
  var f0 = window.fetch; window.fetch = function (u, o) { return f0.call(window, String(u).replace(/^https:\/\/[^\/]*firebasedatabase\.app/, 'http://127.0.0.1:' + port), o); };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0;
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) { __pub.push([Date.now(), String(m).length]); if (window.__loss && /"game":"sketch"/.test(m) && Math.random() < window.__loss) return; return p.apply(c, arguments); }; return c;
  };
  /* 其他測試要知道誰是第幾個：順序固定成進房間的先後（骰子照擲），「dice」那組才用真的 */
  document.addEventListener('DOMContentLoaded', function () { var E = window.SketchEngine; E.__roll = E.roll; E.roll = function (n) { var r = E.__roll(n); r.order.sort(function (a, b) { return a - b; }); return r; }; });
  window.D = {
    i: function () { var s = SketchGame.debug(), n = SketchNet.state; return { screen: __mjPerf.state.screen, mode: s.mode, wait: !!s.wait, panel: vis($('sk-panel')) ? $('sk-panel').innerText : '', phase: n.phase, at: n.v && n.v.at, me: n.me, joined: n.joined, seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }),
      done: n.v && n.v.done, score: n.v && n.v.score, len: vis($('sk-len')) ? $('sk-len').innerText : '', task: $('sk-task').innerText, body: vis($('sk-body')) ? $('sk-body').innerText : '', cap: vis($('sk-cap')) ? $('sk-cap').innerText : '', list: vis($('sk-list')) ? $('sk-list').innerText.replace(/\s+/g, ' ') : '', big: vis($('sk-big')) ? $('sk-big').innerText : '', ink: s.ink.length, note: !!$('sk-task').dataset.lost, time: $('sk-time').innerText, errs: __errs.slice() }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#sketch [data-dw="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    left: function () { var e = $('sk-left'), n = SketchNet.state; return { t: vis(e) ? e.innerText : '', want: n.v ? n.v.done.filter(function (x) { return !x; }).length : 0, mine: !!n.v && n.me >= 0 && !n.v.done[n.me] }; },
    pick: function (k) { var b = document.querySelectorAll('#sketch [data-pick]')[k]; if (!vis(b)) return false; b.click(); return true; },
    vote: function (k) { var b = document.querySelector('#sketch [data-vote' + (k == null ? ']:not(:disabled)' : '="' + k + '"]') + ''); if (!vis(b) || b.disabled) return false; b.click(); var c = document.querySelector('#sketch [data-dw="vote-confirm"]'); if (!vis(c) || c.disabled) return false; c.click(); return true; },
    sel: function (k) { var b = document.querySelector('#sketch [data-vote="' + k + '"]'); if (!vis(b) || b.disabled) return false; b.click(); return document.querySelector('#sketch [data-vote="' + k + '"]').classList.contains('sel'); },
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
  var P = await mk(name, w || 390, h || Number(process.env.TEST_H || 700), k || 8, true), hall = function () { return until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); }; P.name = name; await P.pre('(' + helper + ')(' + fb.address().port + ')'); await P.pre(STORM.inject);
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
  var i = await P.i(); if (i.err || (i.panel && i.mode !== 'vote' && i.mode !== 'vote2')) return;
  if (i.mode === 'pick') await P.do('pick(' + Math.floor(Math.random() * 3) + ')');
  else if (i.mode === 'draw') { await paint(P); await P.do('click("sk-done")'); }
  else if (i.mode === 'guess' && !i.wait) await P.do('guess("' + P.name + '猜")');
  else if (i.mode === 'judge') await P.do('click("sk-publish")');
  else if (i.mode === 'vote' || i.mode === 'vote2') await P.do('vote()');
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
    var wl = Array.from(words[k].replace(/\s/g, '')).length;
    if (is.some(function (i, j) { return j === k ? i.len !== '' : i.len !== '題目 ' + wl + ' 個字'; })) wrong.push([k, '字數牌不對', is.map(function (i) { return i.len; })]);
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
    names.forEach(function (_, j) { if (j !== k && j % 3 !== 1) want[j]++; }); var good = names.filter(function (_, j) { return j !== k && j % 3 !== 1; }).length; want[k] += good === n - 1 ? 2 : good ? 0 : -1; await ps[k].do('click("sk-publish")');
    if (!(await allAt(ps, function (i) { return i.phase === 'reveal' && i.mode === 'show' && i.cap.indexOf(words[k]) >= 0 && JSON.stringify(i.score) === JSON.stringify(want); }))) wrong.push([k, '公布或分數不對', want, (await ps[1].i()).score]);
    if (/全部猜對/.test((await ps[1].i()).cap) !== (good === n - 1)) wrong.push([k, '全部猜對的字不對']);
    is = await all(ps, function (p) { return p.i(); }); if (is.some(function (i) { return i.list !== is[0].list || (i.list.match(/\+1/g) || []).length !== ms.filter(function (m) { return m[0] % 3 !== 1; }).length; })) wrong.push([k, '公布的答案不同步', is[0].list]);
    if (!k) { await ps[1].shot('reveal-' + n); await ps[1].ev('document.querySelector("#sk-react [data-e]").click()'); ok(await until(function () { return A.ev('document.querySelectorAll("#sk-emos i").length'); }, 2000), tag + '表情傳得到'); ok(!(await ps[1].do('click("sk-next")')), tag + '只有房主能換下一張'); }
    await A.do('click("sk-next")');
  }
  ok(!wrong.length, tag + n + ' 張圖都對：看得到圖、題目和答案不外漏、畫的人評分、同步公布', wrong.slice(0, 3));
  ok(await allAt(ps, function (i) { return i.phase === 'vote' && i.mode === 'vote' && JSON.stringify(i.score) === JSON.stringify(want); }), tag + '看完一起投最好笑的'); x = await all(ps, function (p) { return p.ev('[].map.call(document.querySelectorAll("[data-vote]"),function(b){var c=b.querySelector("canvas"),d=c.getContext("2d").getImageData(0,0,240,240).data,n=0;for(var i=0;i<d.length;i+=4)if(d[i]<100)n++;return [Number(b.dataset.vote),n>20,b.disabled,b.innerText]})'); }); ok(x.every(function (l, j) { return l.length === n && l.every(function (v) { return v[1] && (v[0] === j ? v[2] && /不能投自己/.test(v[3]) : !v[2]); }); }), tag + '看得到大家的圖、自己那張不能投有標明', x); await A.shot('vote-' + n);
  ok(!(await A.do('vote(0)')), tag + '自己那張按不下去');
  ok(await A.do('sel(2)') && !(await A.i()).done[0], tag + '點圖只選中、還沒投'); await A.shot('vote-sel-' + n);
  await A.do('vote(2)'); ok(await until(async function () { var i = await A.i(); return i.mode === 'wait' && /你投了/.test(i.body) && /改投別張/.test(i.body); }), tag + '按就投這張才送出，等待頁顯示投了哪張＋改投鈕'); await A.shot('vote-wait-' + n);
  await A.do('press("vote-change")'); ok(await until(async function () { var i = await A.i(); return i.mode === 'vote' && /你目前投這張/.test(i.body); }), tag + '改投回列圖、目前投的那張有標明'); await A.shot('vote-change-' + n);
  await A.do('vote(1)'); await all(ps.slice(1), function (p) { return p.do('vote(0)'); }); want[0]++;
  ok(await allAt(ps, function (i) { return i.phase === 'vote2' && i.mode === 'vote2' && /誰畫得最好/.test(i.task); }), tag + '投完最好笑換畫得最好'); await A.shot('vote2-' + n);
  await all(ps.slice(1), function (p, j) { return p.do('vote(' + (j === 0 ? 2 : 1) + ')'); });
  ok(await A.do('sel(1)'), tag + '最後一人先選中畫得最好'); await A.ev('SketchNet.state.deadline=Date.now()-1');
  ok(await until(async function () { return (await A.i()).phase === 'over'; }), tag + '逾時照選中的投出、直接結算'); want[1]++;
  ok(await allAt(ps, function (i) { return i.phase === 'over' && /最好笑：阿公/.test(i.panel) && /畫得最好：阿嬤/.test(i.panel) && /全部看完/.test(i.panel); }), tag + '看完顯示名次和兩獎'); await A.shot('over-' + n);
  var sc = await all(ps, function (p) { return p.ev('JSON.stringify([SketchNet.state.v.score,SketchNet.state.who.map(function(w){return SketchNet.state.total[w.id]})])'); }); ok(sc.every(function (s) { return s === JSON.stringify([want, want]); }), tag + '分數正確、每支手機一樣：' + want.join(' '), sc[0]);
  var pc = await all(ps, function (p) { return p.do('pics()'); }); ok(pc.every(function (s) { return s === pc[0]; }) && !/null|skip/.test(pc[0]), tag + '每支手機的圖都一樣');
  await ps[1].do('press("look")'); await ps[1].do('click("sk-next")'); is = await ps[1].i(); ok(is.cap.indexOf(words[1]) >= 0 && !is.panel && (await A.i()).panel, tag + '自己可以再看一次', is); for (k = 0; k < n; k++) await ps[1].do('click("sk-next")'); ok(/全部看完/.test((await ps[1].i()).panel), tag + '看完回到結果');
  var r = await A.do('rate()'); ok(r.max <= 10, tag + '房主每秒最多 ' + r.max + ' 則（上限 10），最大一則 ' + Math.round(r.big / 1024) + ' KB', r);
  ok(await A.do('press("start")') && await playUntil(ps, async function () { var i = await A.i(); return i.phase === 'over'; }, 60000), tag + '可以再玩一整局'); sc = await A.ev('SketchNet.state.who.map(function(w){return SketchNet.state.total[w.id]})'); ok(JSON.stringify(sc) === JSON.stringify(want.map(function (x, j) { return x + (j ? -1 : 1); })), tag + '累計分數有留著（第二局大家都猜錯各扣 1 分，阿公兩獎都拿 +2）', [sc, want]);
  await clean(ps, tag);
}
/* 還沒好的人：選題目、畫圖、猜、投票都看得到；最後一個人知道大家在等他 */
async function left(mk) {
  var tag = '還沒好：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), B = ps[1], one = async function (P, word, shot) {
    ok(await until(async function () { var l = await P.do('left()'); return l.want > 1 && l.t.indexOf('還沒' + word + ' ' + l.want + ' 人：你、') === 0; }), tag + word + '：列出還沒好的人', await P.do('left()'));
    await until(async function () { var l = await P.do('left()'); if (l.want === 1) return true; await all(ps.filter(function (p) { return p !== P; }), act); return null; }, 20000);
    ok(await until(async function () { return (await P.do('left()')).t === '只剩你還沒' + word + '，大家在等你'; }), tag + word + '：最後一個人知道大家在等他', await P.do('left()')); if (shot) await P.shot(shot); await act(P);
  };
  await room(ps, 'free'); await ps[0].do('press("start")'); await one(B, '選題目'); await one(B, '畫好', 'left-draw'); await one(B, '猜', 'left-guess');
  ok(await playUntil(ps, phaseIs(B, 'vote'), 40000), tag + '玩到投票'); await one(B, '投票', 'left-vote'); await one(B, '投票', 'left-vote2'); ok(await allAt(ps, function (x) { return x.phase === 'over'; }), tag + '兩獎都投完就結束'); ok(!(await B.do('left()')).t, tag + '結束後不再顯示'); for (var p of ps) { var i = await p.i(); ok(!i.errs.length, tag + p.name + ' 沒有程式錯誤', i.errs); }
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
async function board(mk) {
  var tag = '畫廊：', ps = await all(['阿公', '阿嬤', '爸爸'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], S = function () { return DB.leaderboard && DB.leaderboard.sketch || {}; }, n = function () { return Object.keys(S().games || {}).length; }, i, k;
  var tap = function (P, q) { return P.ev('(function(){var e=document.querySelector(' + JSON.stringify(q) + ');if(!e||e.offsetParent===null)return false;e.click();return true})()'); }, txt = function (P) { return P.ev('document.getElementById("sk-gallery").classList.contains("hidden")?"":document.querySelector(".sk-gcard").innerText'); };
  var dark = function (P, q) { return P.ev('[].map.call(document.querySelectorAll(' + JSON.stringify(q) + '),function(c){var d=c.getContext("2d").getImageData(0,0,c.width,c.height).data,n=0;for(var i=0;i<d.length;i+=4)if(d[i]<100)n++;return n})'); };
  await room(ps, 'free'); await A.do('press("start")'); ok(await playUntil(ps, phaseIs(A, 'over')), tag + '玩完第一局'); i = await B.i(); ok(JSON.stringify(i.score) === '[1,-1,-1]' && /最好笑：阿公/.test(i.panel) && /畫得最好：阿公/.test(i.panel) && /-1 分/.test(i.panel), tag + '全部猜錯畫的人扣 1 分，阿公兩獎都拿', [i.score, i.panel, i.phase, i.mode, i.body]); ok(await until(function () { return n() === 1; }), tag + '房主自動存一次'); var id = Object.keys(S().games)[0]; ok(Object.keys(S().pics[id]).length === 3, tag + '三張圖都存了');
  ok(await A.do('press("gallery")') && await until(async function () { return /阿公[\s\S]*阿嬤[\s\S]*爸爸/.test(await txt(A)); }), tag + '結算可以打開畫廊'); ok(await until(async function () { var d = await dark(A, '.sk-thumb canvas'); return d.length === 3 && d.every(function (x) { return x > 20; }); }), tag + '縮圖都有畫出來'); await A.shot('gallery'); await tap(A, '#sk-g-back'); ok(!(await txt(A)) && /全部看完/.test((await A.i()).panel), tag + '關掉回到結算');
  // 雲端連不上：留在手機，重新整理後補送
  down = true; await A.do('press("start")'); await playUntil(ps, phaseIs(A, 'over')); await sleep(400); ok(n() === 1 && Object.keys(await A.ev('JSON.parse(localStorage.getItem("catmj-sketch-queue"))')).length === 1, tag + '連不上時先留在手機'); await A.do('press("gallery")'); await sleep(300); ok((await A.ev('document.querySelectorAll(".sk-game").length')) === 2, tag + '還沒上傳的自己先看得到'); down = false; await A.reload(); ok(await until(function () { return n() === 2; }), tag + '連上後自動補送，沒有重複'); await sleep(300); ok(!Object.keys(await A.ev('JSON.parse(localStorage.getItem("catmj-sketch-queue"))')).length, tag + '補送完清掉');
  // 進大廳不會下載圖
  hits.length = 0; await B.reload(); await sleep(500); ok(!hits.some(function (h) { return /sketch/.test(h); }), tag + '進大廳不會下載畫廊的東西', hits);
  // 排行榜
  await B.ev('document.getElementById("btn-hall-leaderboard").click()'); await B.do('press("hall")'); await B.ev('document.getElementById("btn-hall-leaderboard").click()'); await tap(B, '[data-lb-game="sketch"]'); ok(await until(async function () { return (await B.ev('document.querySelectorAll("#lb-overlay [data-lb-sketch]").length')) === 3; }), tag + '排行榜有三個人'); await B.shot('rank'); ok(!hits.some(function (h) { return /pics/.test(h); }), tag + '看排行榜不會下載圖');
  var want = {}; Object.keys(S().games).forEach(function (g) { var x = require('../sketch-engine.js').normGame(S().games[g]); x.players.forEach(function (p, j) { want[p.name] = (want[p.name] || 0) + x.score[j]; }); }); i = await B.ev('[].map.call(document.querySelectorAll("#lb-overlay [data-lb-sketch]"),function(e){return [e.dataset.lbSketch,Number(e.querySelector(".lb-pts b").textContent)]})'); ok(i.every(function (r) { return want[r[0]] === r[1]; }), tag + '累計分數正確', [i, want]);
  ok(await tap(B, '[data-lb-sketch="阿嬤"]') && await until(async function () { return (await B.ev('document.querySelectorAll(".sk-thumb").length')) === 2; }), tag + '點名字看他畫過的圖'); ok(/玩過 2 局/.test(await txt(B)), tag + '有局數'); await until(async function () { return (await dark(B, '.sk-thumb canvas')).every(function (x) { return x > 20; }); }); await B.shot('person');
  await tap(B, '.sk-thumb'); ok(await until(async function () { return /題目是/.test(await txt(B)) && (await dark(B, '.sk-big canvas'))[0] > 100; }), tag + '點圖放大，看得到題目和答案'); await B.shot('pic');
  // 圖不能刪，自己的也一樣；雲端上沒有圖的那格要寫清楚
  ok(!/刪/.test(await txt(B)) && Object.keys(S().pics).every(function (g) { return S().pics[g].p1; }), tag + '自己的圖也沒有刪除按鈕'); S().games[id].items[1].pic = 0;
  await tap(B, '#sk-g-back'); await tap(B, '#sk-g-back'); await tap(B, '[data-lb-gallery]'); ok(await until(async function () { return (await B.ev('document.querySelectorAll(".sk-thumb").length')) === 6 && /沒有圖/.test(await txt(B)); }), tag + '排行榜也能進畫廊，沒有圖的會寫'); await tap(B, '.sk-thumb'); ok(!/刪/.test(await txt(B)), tag + '別人的圖也不能刪');
  // 很多局、壞資料
  await tap(B, '#sk-g-back'); await tap(B, '#sk-g-back'); var g0 = JSON.stringify(S().games[id]); for (k = 0; k < 20; k++) { DB.leaderboard.sketch.games['old' + k] = Object.assign(JSON.parse(g0), { ts: 1e12 + k }); } DB.leaderboard.sketch.games.bad = { ts: 5, players: 'x' }; DB.leaderboard.sketch.pics.old19 = { p0: [[0, 1, '壞掉']] }; hits.length = 0;
  await tap(B, '[data-lb-gallery]'); ok(await until(async function () { return (await B.ev('document.querySelectorAll(".sk-game").length')) === 6 && await B.ev('!!document.querySelector(".sk-more")'); }), tag + '很多局先顯示 6 局'); await sleep(300); ok(hits.filter(function (h) { return /pics/.test(h); }).length < 14, tag + '沒看到的圖先不下載', hits.length); await B.ev('document.querySelector(".sk-more").scrollIntoView()'); await tap(B, '.sk-more'); ok((await B.ev('document.querySelectorAll(".sk-game").length')) === 12, tag + '可以看更早的'); ok(await until(function () { return B.ev('document.querySelectorAll(".sk-pic.fail").length'); }), tag + '圖壞掉或不見會說圖載不到');
  for (var x of [[393, 659], [342, 573], [320, 500], [741, 300], [852, 345], [768, 1004], [1024, 748]]) { // 版面
    await B.size(x[0], x[1]); var bad = []; for (var v of ['rank', 'list', 'person', 'pic']) {
      await B.ev('SketchBoard.close()'); if (v === 'person') await B.ev('SketchBoard.open("阿公")'); else if (v !== 'rank') await B.ev('SketchBoard.open()'); if (v === 'pic') { await sleep(150); await B.ev('document.querySelectorAll(".sk-thumb")[1].click()'); } await sleep(200);
      var e = await B.ev('(function(v){var o=[],c=document.querySelector(v==="rank"?"#lb-overlay .lb-card":".sk-gcard"),s=document.querySelector(v==="rank"?"#lb-overlay .lb-list":"#sk-g-body"),r=c.getBoundingClientRect();if(r.left<-1||r.top<-1||r.right>innerWidth+1||r.bottom>innerHeight+1)o.push("卡片超出");if(s.scrollWidth>s.clientWidth+1)o.push("可以左右捲");var ft=document.querySelector("#lb-overlay .lb-foot");if(v==="rank"&&ft&&ft.getBoundingClientRect().bottom>r.bottom+1&&c.scrollHeight<=c.clientHeight+1)o.push("說明被切掉");if(s.clientHeight<78)o.push("太矮 "+s.clientHeight);[].forEach.call(c.querySelectorAll("button"),function(b){if(b.offsetParent&&getComputedStyle(b).visibility!=="hidden"&&(b.scrollWidth>b.clientWidth+1||b.getBoundingClientRect().height<30))o.push("按鈕太擠 "+b.textContent.slice(0,8)+" "+b.scrollWidth+">"+b.clientWidth+" 高"+b.offsetHeight)});return o})("' + v + '")'); if (!e || e.err || e.length) bad.push([v, e]); await B.shot('g-' + x[0] + '-' + v);
    } ok(!bad.length, tag + '版面 ' + x.join('×'), bad);
  }
  await clean(ps, tag);
}
/* 重播、主題、我們家的題目、投票時的狀況 */
async function extra(mk) {
  var tag = '新玩法：', ps = await all(['阿公', '阿嬤', '爸爸'], function (x) { return phone(mk, x, 390, 700, x === '爸爸' ? 1 : 8); }), A = ps[0], B = ps[1], C = ps[2], i, W = function () { return Object.values((DB.leaderboard && DB.leaderboard.sketch || {}).words || {}).map(function (x) { return x.t; }); };
  var add = async function (P, t) { await P.ev('document.getElementById("sk-word").value=' + JSON.stringify(t)); await P.ev('document.querySelector("#sk-panel form button").click()'); };
  await C.do('press("words")'); await add(C, '爸爸釣到鞋子'); ok(await until(function () { return W().length === 1; }), tag + '房間清單可以寫題目'); await add(C, '爸爸釣到鞋子'); await add(C, '  '); await sleep(300); ok(W().length === 1, tag + '重複、空白的不收');
  down = true; await add(C, '沒網路的題目'); await sleep(400); ok(W().length === 1 && await C.ev('document.getElementById("sk-word").value') === '沒網路的題目', tag + '連不上時字還在'); down = false; await add(C, '阿嬤<b>跳舞'); await until(function () { return W().length === 2; }); await until(async function () { return (await C.i()).panel.indexOf('阿嬤<b>跳舞') >= 0; }); await C.shot('words'); ok(await C.do('press("back")') && /開新房間/.test((await C.i()).panel), tag + '回到房間清單');
  await room(ps, 'free'); ok(await A.do('press("theme")'), tag + '房主可以換主題'); await A.shot('theme'); await A.do('press("set-theme","animal")'); ok(await until(async function () { return /題目：\s*動物/.test((await B.i()).panel); }) && !(await B.do('press("theme")')), tag + '大家看得到主題，只有房主能換');
  await A.do('press("theme")'); await A.do('press("set-theme","home")'); ok(await until(async function () { return B.do('press("words")'); }), tag + '選我們家，每個人都能寫題目'); await A.do('press("time","slow")'); await A.do('press("time","free")'); await sleep(300); ok(/我們家的題目/.test((await B.i()).panel), tag + '寫題目時不會被打斷'); await add(B, '阿公釣到輪胎'); ok(await until(function () { return W().length === 3; }), tag + '客人也加得進去');
  await A.do('press("start")'); ok(await allAt(ps, function (x) { return x.mode === 'pick' && !x.panel; }), tag + '開始後大家都進去選題目', await all(ps, function (p) { return p.i(); })); i = await A.ev('SketchNet.state.v.choices'); ok(i.every(function (c) { return W().indexOf(c[0]) >= 0; }), tag + '三個人都抽到家人寫的，剛加的也有', i);
  await all(ps, function (p) { return p.do('pick(0)'); }); await allAt(ps, function (x) { return x.mode === 'draw'; }); await all(ps, async function (p) { await paint(p); await p.do('click("sk-done")'); }); await until(async function () { return (await C.i()).mode === 'guess'; }); var whole = await C.do('dots()'); await B.do('guess("甲")'); await C.do('guess("乙")'); await until(async function () { return (await A.i()).mode === 'judge'; }); await A.do('click("sk-publish")'); await until(async function () { return (await C.i()).phase === 'reveal'; });
  var part = []; for (var k = 0; k < 40; k++) { part.push(await C.do('dots()')); await sleep(80); if (k > 5 && !(await C.ev('!!document.getElementById("sk-canvas")._play'))) break; } part.push(await C.do('dots()')); var last = part[part.length - 1]; ok(part[0] < last * 0.6 && Math.abs(last - whole) < whole * 0.25 && part.every(function (x, j) { return !j || x >= part[j - 1] - last * 0.05; }), tag + '公布時一筆一筆畫出來，最後是完整的圖', [whole, part]); await C.do('click("sk-replay")'); await sleep(100); ok(await C.do('dots()') < last * 0.6, tag + '按重播再看一次'); await C.size(700, 390); ok(await until(async function () { return !(await C.ev('!!document.getElementById("sk-canvas")._play')) && (await C.do('dots()')) > 20; }, 9000), tag + '重播時轉方向也會畫完'); await C.size(390, 700);
  await playUntil(ps, phaseIs(A, 'vote')); await until(async function () { return (await B.i()).mode === 'vote'; }); await B.ev('__T.net(false)'); await B.do('vote(2)'); await sleep(200); ok(!(await A.i()).done[1], tag + '斷線時投的還沒到'); await B.ev('__T.net(true)'); ok(await until(async function () { return (await A.i()).done[1]; }, 6000), tag + '連上後補送');
  await A.reload(); await A.do('press("resume")'); ok(await until(async function () { i = await A.i(); return i.mode === 'vote' && i.done[1]; }), tag + '投票時房主重新整理，票還在', i); await C.ev('__T.net(false)'); await until(async function () { return /斷/.test((await A.i()).seats[2]); }, 6000); await A.do('vote(2)'); await A.do('press("hurry")'); await A.do('press("hurry")'); ok(await until(async function () { i = await A.i(); return i.phase === 'vote2'; }), tag + '不等斷線的人，進畫得最好', i);
  await A.do('vote(2)'); await until(async function () { return (await B.i()).mode === 'vote2'; }); await B.do('vote(2)'); await A.do('press("hurry")'); await A.do('press("hurry")'); ok(await until(async function () { i = await A.i(); return i.phase === 'over' && /最好笑：爸爸/.test(i.panel) && /畫得最好：爸爸/.test(i.panel); }), tag + '不等斷線的人，兩獎都選出來', i); await A.shot('fun'); await C.ev('__T.net(true)');
  ok(await until(function () { var g = Object.values(DB.leaderboard.sketch.games || {})[0]; return g && g.items[2].v === 2 && g.items[2].a === 2; }), tag + '兩獎票數有存', DB.leaderboard && DB.leaderboard.sketch && DB.leaderboard.sketch.games); await until(async function () { return (await C.i()).phase === 'over'; }, 9000); ok(await A.do('press("gallery")') && await until(async function () { return /🏅 /.test(await A.ev('document.querySelector(".sk-gcard").innerText')); }), tag + '畫廊有掛獎牌'); await A.ev('document.querySelectorAll(".sk-thumb")[2].click()'); ok(await A.ev('(function(){var b=document.querySelector("[data-a=play]");b.click();return !!b})()') && await until(function () { return A.ev('!!document.querySelector(".sk-big canvas")._play'); }), tag + '畫廊可以重播'); ok(await A.ev('(async function(){var c=document.querySelector(".sk-big canvas"),b=document.querySelector("[data-a=play]");document.getElementById("sk-g-back").click();document.querySelectorAll(".sk-thumb")[2].click();c=document.querySelector(".sk-big canvas");document.querySelector("[data-a=play]").click();await new Promise(function(r){setTimeout(r,800)});return !!c._play})()'), tag + '剛點開就按重播，也不會被蓋掉'); await A.shot('gplay');
  await A.do('press("start")'); ok(await until(async function () { return (await A.i()).mode === 'pick' && await A.ev('document.getElementById("sk-gallery").classList.contains("hidden")'); }), tag + '下一局開始，畫廊會收起來');
  var before = W().length; await A.do('click("sk-menu")'); await A.do('press("leave")'); await A.do('press("leave")'); await A.enter(); await A.do('press("words")'); await until(async function () { return A.ev('!!document.querySelector("[data-dw=del-word]")'); }); await A.do('press("del-word")'); await sleep(150); ok(W().length === before, tag + '刪題目第一下只問'); await A.do('press("del-word")'); ok(await until(function () { return W().length === before - 1; }), tag + '再按一次才刪');
  await clean(ps, tag);
}
var STORM = require('./storm.js');
/* 整局亂斷線 */
async function storm(mk) {
  var tag = '亂斷線：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x); }), A = ps[0]; await room(ps, 'normal'); await A.do('press("start")'); await until(async function () { return (await A.i()).mode === 'pick'; });
  var over = async function () { return (await all(ps, function (p) { return p.i(); })).every(function (x) { return x.phase === 'over'; }); };
  await STORM.test({ ps: ps, net: 'SketchNet', home: async function (P, k) { if (await P.ev('SketchNet.state.phase&&SketchNet.state.phase!=="room"&&SketchNet.state.joined') === true) return true; await P.do(k ? 'press("rejoin")' : 'press("resume")'); return false; }, ok: ok, tag: tag, play: function (ms) { return playUntil(ps, over, ms); }, info: function () { return all(ps, function (p) { return p.i(); }); } });
  ok(await until(async function () { var p = await all(ps, function (x) { return x.do('pics()'); }); return p.every(function (x) { return x === p[0] && !/null/.test(x); }); }, 8000), tag + '每支手機的圖都一樣、沒有缺'); var sc = await all(ps, function (p) { return p.ev('JSON.stringify(SketchNet.state.v.score)'); }); ok(sc.every(function (x) { return x === sc[0]; }), tag + '大家的分數一樣', sc); await clean(ps, tag);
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
  await A.do('click("sk-menu")'); await A.do('press("leave")'); await A.do('press("leave")'); ok((await A.i()).screen === 'hall' && await until(async function () { return (await all(ps.slice(1), function (p) { return p.ev('[SketchNet.isHost()?1:0,SketchNet.state.joined,SketchNet.state.seats.length].join()'); })).sort().join('/') === '0,true,3/0,true,3/1,true,3'; }), tag + '房主離開，換別人當房主，大家還在房間');
}
/* 擺出最擠的畫面：8 人、名字很長、題目和答案很長 */
/* 擲骰子抓位：每支手機順序一樣、每局重抓、還沒抓完不能選題目 */
async function dice(mk) {
  var tag = '抓位：', ps = await all(['阿公', '阿嬤', '爸爸', '媽媽'], function (x) { return phone(mk, x, 390, 700, 2); }), A = ps[0], B = ps[1], i, got = [], bad1 = [], real = function (P) { return P.ev('(function(){SketchEngine.roll=SketchEngine.__roll})()'); };
  await room(ps, 'normal'); await real(A);
  var look = function () { return all(ps, function (p) { return p.ev('(function(){var n=SketchNet.state,b=document.getElementById("sk-body");return {who:n.who.map(function(w){return w.name}),me:n.me,dice:n.dice,roll:SketchNet.rolling(),mode:document.getElementById("sketch").dataset.mode,rows:[].map.call(b.querySelectorAll(".dw-roll-list>div"),function(d){return d.innerText.replace(/房主|代打/g," ").replace(/\\s+/g," ")}),die:[].map.call(b.querySelectorAll(".dw-die"),function(d){return [Number(d.dataset.v),d.querySelectorAll("u.on").length]}),pick:b.querySelectorAll("[data-pick]").length,time:document.getElementById("sk-time").offsetParent!==null,skip:b.querySelectorAll("[data-dw=skip-roll]").length,left:n.deadline-Date.now(),task:document.getElementById("sk-task").innerText}})()'); }); };
  for (var r = 0; r < 5; r++) {
    if (r) await A.ev('SketchNet.state.phase="over";SketchNet.start()'); else await A.do('press("start")');
    if (!r) { ok(await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'roll'; }); }, 2500), tag + '按開始後，大家都先看到擲骰子', i); ok(i.every(function (x) { return !x.pick && !x.time && x.rows.length === 4; }), tag + '抓位時不能選題目、沒有倒數', i[1]); ok(i[0].skip === 1 && !i[1].skip, tag + '只有房主有「馬上開始」'); await B.shot('dice-0'); }
    ok(await until(async function () { i = await look(); return i.every(function (x) { return /^1 /.test(x.rows[0] || ''); }); }, 5000), tag + '第 ' + (r + 1) + ' 局：順序排好', i); if (!r) await B.shot('dice-2');
    var w = i[0].who, sums = i[0].dice.map(function (d) { return d[0] + d[1]; }); got.push(w.join());
    if (!i.every(function (x) { return x.who.join() === w.join() && JSON.stringify(x.dice) === JSON.stringify(i[0].dice) && x.die.every(function (d, k) { return d[0] === d[1] && d[0] === i[0].dice[k >> 1][k % 2]; }) && x.rows.every(function (t, k) { return t === (k + 1) + ' ' + (k === x.me ? '你' : w[k]) + ' ' + sums[k] + '點'; }) && x.task.indexOf('第 ' + (x.me + 1) + ' 位') >= 0; })) bad1.push(i);
    if (r === 1) { await B.reload(); await B.do('press("rejoin")'); }
    if (r === 3) { ok(await A.do('press("skip-roll")') && await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'pick'; }); }, 1500), tag + '房主按「馬上開始」，大家一起跳過', i); }
    else ok(await until(async function () { i = await look(); return i.every(function (x) { return x.mode === 'pick'; }); }, 5000), tag + '第 ' + (r + 1) + ' 局：抓完一起選題目', i);
    if (!i.every(function (x) { return x.pick >= 3 && x.time && x.left > 40000; })) bad1.push(['時間', i.map(function (x) { return [x.pick, x.time, x.left]; })]);
  }
  ok(!bad1.length, tag + '每支手機的順序、點數、提示都一樣，選題目的時間沒有少', bad1[0]); ok(new Set(got).size > 1, tag + '每局重新抓', got); await clean(ps, tag);
}
function pose(m, host) {
  var E = SketchEngine, N = SketchNet.state, S = SketchGame.debug(), n = 8, who = [], i, ink = [[0, 1, E.enc([[60, 60], [940, 60], [940, 940], [60, 940], [60, 60]])], [1, 2, E.enc([[200, 700], [500, 200], [800, 700]])]];
  for (i = 0; i < n; i++) who.push({ id: i ? 'p' + i : __mjPerf.state.clientId, name: '很長的名字測試看' + i, avatar: 'handsome', on: i !== 5 });
  if (__mjPerf.state.screen !== 'sketch') SketchGame.open(); S.net = true; S.key = ''; S.browse = m === 'look'; S.panel = false;
  var W = '一二三四五六七八九十一二三四五六', at = m === 'judge' || m === 'artist' ? 0 : 1, ph = { room: 'room', roll: 'pick', artist: 'guess', wait: 'judge', show: 'reveal', look: 'over', theme: 'room', words: 'room' }[m] || m, z = who.map(function () { return 0; });
  var g = { n: n, phase: ph, at: at, choices: who.map(function () { return ['天上掉下來的禮物', '癩蛤蟆吃天鵝肉', '熱鍋上的螞蟻', W]; }), picks: who.map(function () { return ph === 'pick' ? -1 : 3; }), guesses: who.map(function (_, b) { return who.map(function (_, k) { return k === b ? null : k === 6 ? '' : W; }); }), marks: who.map(function () { return who.map(function (_, k) { return k % 2; }); }), done: who.map(function (_, k) { return ph === 'judge' ? +(k !== at) : ph === 'guess' && m === 'artist' ? +(k < 3) : 0; }), score: z.map(function (_, k) { return 7 - k; }), votes: z.map(function () { return null; }), fun: z.map(function (_, k) { return m === 'over' || m === 'look' ? 1 : 0; }), art: z.map(function (_, k) { return m === 'over' || m === 'look' ? (k === 1 ? 2 : 0) : 0; }), ver: who.map(function () { return [1]; }), pages: who.map(function () { return [{ v: 1, d: ink }]; }) };
  if (m === 'show' || m === 'look') g.marks = g.marks.map(function (_, b) { return who.map(function (_, k) { return k !== b && k !== 6 ? 1 : 0; }); }); if (m === 'wait') g.at = 1; N.pages = {}; who.forEach(function (_, b) { N.pages[b + '-0'] = g.pages[b][0]; }); N.total = {}; who.forEach(function (w) { N.total[w.id] = 28; });
  N.mode = host ? 'host' : 'guest'; N.joined = true; N.mine = null; N.roomName = '很長的名字測試看的房間'; N.hostId = who[host ? 0 : 1].id; N.who = who; N.seats = who; N.me = 0; N.round = 1; N.v = g; N.g = g; N.lastHost = Date.now() + 1e9; N.deadline = Date.now() + 9e5; N.phase = ph; N.lost = "";
  S.page = ''; N.theme = 'home'; if (m === 'words') { var ws = {}; for (i = 0; i < 30; i++) ws['w' + i] = { t: W, ts: i }; SketchBoard.debug().setWords(ws); }
  if (m === 'look') { S.look = 0; S.key = [N.token, 1, 'over/1'].join('/'); document.getElementById('sk-panel').classList.add('hidden'); S.page = ''; } SketchGame.debug().active = true; N.dice = m === 'roll' ? E.roll(n).dice : null; N.rollEnd = Date.now() + 3300; N.onChange(); if (m === 'look') { S.browse = true; document.getElementById('sk-panel').classList.add('hidden'); S.panel = false; N.onChange('page'); } if (m === 'theme' || m === 'words') { var bt = document.createElement('button'); bt.dataset.dw = m; document.getElementById('sk-panel').appendChild(bt); bt.click(); } return true;
}
function check(m) {
  var out = [], W = innerWidth, H = innerHeight, r = function (e) { var q = e.getBoundingClientRect(), g = e.closest && e.closest('.sk-grid'); if (!g || g === e) return q; var c = g.getBoundingClientRect(); return { left: Math.max(q.left, c.left), right: Math.min(q.right, c.right), top: Math.max(q.top, c.top), bottom: Math.min(q.bottom, c.bottom), width: q.width, height: q.height }; }, vis = function (e) { return e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden'; }, pn = document.getElementById('sk-panel'), panel = vis(pn), root = panel ? pn : document.getElementById('sketch'), list = document.getElementById('sk-list'), body = document.getElementById('sk-body');
  var els = [].slice.call(root.querySelectorAll('button,input,canvas,#sk-left,#sk-list,#sk-list>div,#sk-task b,#sk-cap,#sk-big b')).filter(vis), roll = function (e) { return panel ? pn : list.contains(e) && e !== list ? list : body.contains(e) ? body : null; };
  els.forEach(function (e) {
    var q = r(e), id = e.id || e.textContent.slice(0, 8); if (q.left < -1 || q.right > W + 1 || (!roll(e) && (q.top < -1 || q.bottom > H + 1))) out.push(id + ' 超出 ' + [q.left, q.top, q.right, q.bottom].map(Math.round));
    if (e.tagName === 'BUTTON') { if (q.height < 31 || q.width < 31) out.push(id + ' 太小 ' + Math.round(q.width) + 'x' + Math.round(q.height)); if (e.scrollWidth > e.clientWidth + 1) out.push(id + ' 字被切掉'); }
    if (e.parentNode === list && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2)) out.push(id + ' 答案被切掉');
  });
  for (var i = 0; i < els.length; i++) for (var j = i + 1; j < els.length; j++) { var x = els[i], y = els[j]; if (x.contains(y) || y.contains(x) || (roll(x) !== roll(y))) continue; var a = r(x), b = r(y); if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) out.push((x.id || x.textContent.slice(0, 6)) + ' 壓到 ' + (y.id || y.textContent.slice(0, 6))); }
  if (m === 'roll') { var bx = document.getElementById('sk-body'); if (bx.scrollHeight > bx.clientHeight + 1) out.push('要捲動才看得完 ' + bx.scrollHeight + '/' + bx.clientHeight); if (bx.querySelectorAll('.dw-roll-list>div').length !== 8) out.push('沒有 8 個人'); [].forEach.call(bx.querySelectorAll('.dw-roll-list>div'), function (d) { var q = r(d), s = r(d.querySelector('small')); if (s.right > q.right - 1 || d.querySelector('b').clientWidth < 40) out.push('格子太擠 ' + Math.round(s.right - q.right) + ' ' + d.querySelector('b').clientWidth); }); }
  [panel ? pn : body, list].forEach(function (s) { if (vis(s) && s.scrollWidth > s.clientWidth + 1) out.push('可以左右捲'); }); var de = document.scrollingElement; if (de.scrollHeight > H + 1 || de.scrollWidth > W + 1) out.push('整頁可以捲動');
  __tags(root, m, out); if (m === 'wait' && body.scrollHeight > body.clientHeight + 1 && H > 640) out.push('等待畫面要捲 ' + body.scrollHeight + '/' + body.clientHeight);
  if (!panel && vis(list) && list.clientHeight < 80) out.push('答案清單太矮 ' + list.clientHeight);
  var cv = document.getElementById('sk-canvas'), side = vis(cv) && !panel ? Math.round(r(cv).width) : 0; if (side && Math.abs(r(cv).width - r(cv).height) > 1) out.push('畫布不是正方形'); if (!panel && m === 'draw' && side < Math.min(W, H) * 0.62) out.push('畫布太小 ' + side); if (!panel && /judge|show|look/.test(m) && side < 100) out.push('圖太小 ' + side);
  return { bad: out, side: side };
}
async function view(mk, part) {
  var P = await phone(mk, '版面' + part, 390, 760, 1), list = [['iPhone 直', 393, 659], ['iPhone 直 115%', 342, 573], ['iPhone App', 393, 759], ['iPhone App 115%', 342, 660], ['115% 記錄值', 374, 810], ['小手機', 360, 560], ['小手機 115%', 320, 500], ['大手機', 440, 780], ['手機橫', 852, 345], ['手機橫 115%', 741, 300], ['小手機橫', 667, 320],
    ['iPad 直', 768, 954], ['iPad 橫', 1024, 698], ['iPad App 直', 768, 1004], ['iPad App 橫', 1024, 748], ['電腦', 1366, 768], ['iPhone 打字', 393, 400], ['iPhone 打字 115%', 342, 330], ['你的手機', 430, 739], ['你的手機 115%', 374, 643], ['你的手機 App', 430, 880], ['你的手機 App 115%', 374, 765]].filter(function (_, i) { return i % 4 === part; });
  for (var x of list) {
    await P.size(x[1], x[2]); await sleep(200); var res = [], modes = /打字/.test(x[0]) ? ['guess', 'pick', 'words'] : ['room', 'roll', 'pick', 'draw', 'guess', 'artist', 'judge', 'wait', 'show', 'vote', 'vote2', 'over', 'look', 'theme', 'words'], sides = [];
    for (var m of modes) for (var host of /^(room|wait|roll|over)$/.test(m) ? [0, 1, 2] : [0, 1]) { // 2：每個人都是房主＋代打（最擠）
      await P.ev('window.__tags=' + require('./host-tag.js') + ';window.__ha=window.__ha||__sketchBridge.hostAvatar;__sketchBridge.hostAvatar=' + (host === 2 ? 'function(s){return __ha(s,true,true)}' : '__ha'));
      var e = await P.ev('(' + pose + ')("' + m + '",' + host + ')'); await sleep(110); var f = await P.ev('(' + check + ')("' + m + '")'); if (e !== true || !f || f.err) res.push(m + ' ' + JSON.stringify([e, f])); else { f.bad.forEach(function (t) { res.push(m + ['', '(房主)', '(房主代打)'][host] + ' ' + t); }); if (host === 1 && f.side) sides.push(m + f.side); }
      if (host) await P.shot('v-' + x[1] + 'x' + x[2] + '-' + m + (host === 2 ? 2 : ''));
    }
    ok(!res.length, '版面 ' + x[0] + ' ' + x[1] + '×' + x[2] + '：' + sides.join(' '), res.slice(0, 8));
  }
  await P.ev('__sketchBridge.hostAvatar=__ha'); await clean([P], '版面：');
}
async function hall(mk) {
  var P = await mk('大廳', 393, 659, 1, true); await P.go(); await P.ev('__T.enter("大廳")'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  for (var x of [[393, 659], [342, 573], [852, 345], [768, 954]]) { await P.size(x[0], x[1]); await sleep(250);
    var r = await P.ev('["btn-enter-mahjong","btn-enter-big2","btn-enter-banqi","btn-enter-idiot2","btn-enter-stairs","btn-enter-draw","btn-enter-sketch","btn-hall-leaderboard","btn-hall-chat"].map(function(i){var e=document.getElementById(i);e.scrollIntoView({block:"center"});var q=e.getBoundingClientRect(),t=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return !!t&&(t===e||e.contains(t))})');
    ok(Array.isArray(r) && r.every(Boolean), '大廳 ' + x.join('×') + '：每個遊戲都捲得到、按得到', r); await P.shot('hall-' + x[0]); }
}
T.main(async function (mk) {
  await new Promise(function (r) { fb.listen(0, '127.0.0.1', r); });
  if (WHAT === 'all' || WHAT === 'view') await Promise.all([hall(mk)].concat([0, 1, 2, 3].map(function (p) { return view(mk, p); })));
  if (/^view\d$/.test(WHAT)) await view(mk, Number(WHAT[4]));
  if (WHAT === 'all' || WHAT === 'dice') await dice(mk);
  if (WHAT === 'all' || WHAT === 'left') await left(mk);
  if (WHAT === 'all' || WHAT === 'trouble') await trouble(mk);
  if (WHAT === 'all' || WHAT === 'board') await board(mk);
  if (WHAT === 'all' || WHAT === 'extra') await extra(mk);
  if (WHAT === 'all' || WHAT === 'lossy') await lossy(mk);
  if (WHAT === 'all' || WHAT === 'storm') await storm(mk);
  for (var n = 3; n <= 8; n++) if (WHAT === 'all' || WHAT === String(n)) await full(mk, n);
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
