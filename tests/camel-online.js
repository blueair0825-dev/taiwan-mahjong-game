#!/usr/bin/env node
/* 駱駝大賽實際操作測試：Chrome 模擬手機按畫面按鈕玩。
   用法：node tests/camel-online.js [all|solo|2|trouble|shots]  SHOTS=資料夾 存截圖。連線本機假的，時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 600))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; };
  window.__acts = [];
  window.D = {
    i: function () { var n = CamelNet.state, v = n.v || {};
      return { screen: __mjPerf.state.screen, phase: n.phase, gp: v.phase, leg: v.leg, ply: v.ply, turn: v.turn, me: n.me, coins: v.coins,
        stacks: v.stacks, ranking: v.ranking, reveal: n.reveal && { stage: n.reveal.stage, mode: n.reveal.mode, idx: n.reveal.idx },
        seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), joined: n.joined, host: CamelNet.isHost(),
        panel: vis($('cm-panel')) ? $('cm-panel').innerText.replace(/\s+/g, ' ') : '',
        root: $('cm-root').innerText.replace(/\s+/g, ' ').slice(0, 400), errs: __errs.slice() }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('[data-cm="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v) || x.dataset.camel === String(v)); })[0];
      if (!b) return false; b.click(); return true; },
    /* 照畫面走一步：結算揭曉房主推進、段結算房主下一段、輪到我用引擎 think 選動作點按鈕 */
    step: function () {
      var n = CamelNet.state, v = n.v; if (!v) return false;
      if (n.phase === 'over' && v.phase === 'final' && n.reveal) {
        if (n.reveal.stage === 'choice') return D.press('reveal', 'champFirst') && 'reveal';
        if (n.reveal.stage === 'flip') return D.press('flip') && 'flip';
        return false;
      }
      if (v.phase === 'legEnd') return D.press('leg-ack') && 'leg-ack';
      if (n.phase !== 'playing' || v.phase !== 'play' || v.turn !== n.me || CamelNet.auto()) return false;
      D.press('sheet-open'); /* 行動卡預設縮小：先按浮動行動鈕打開 */
      var t; try { t = CamelEngine.think(v, n.me, 'normal'); } catch (e) { t = { type: 'roll' }; }
      __acts.push(t.type);
      if (t.type === 'bet' && D.press('bet-open')) return D.press('bet', t.camel) ? 'bet' : (D.press('sheet-actions'), D.press('roll') && 'roll');
      if (t.type === 'tile' && D.press('tile-open')) { D.press('tile-dir', t.dir);
        var cell = document.querySelector('[data-cm="cell"][data-pos="' + t.pos + '"]');
        if (cell) { cell.click(); return 'tile'; } D.press('sheet-actions'); return D.press('roll') && 'roll'; }
      if (t.type === 'guess' && D.press('guess-open')) { D.press('guess-kind', t.kind);
        if (D.press('guess-camel', t.camel) && D.press('guess-confirm-yes')) return 'guess'; /* 猜冠軍/墊底多一步確認 */
        D.press('guess-confirm-no'); D.press('sheet-actions'); return D.press('roll') && 'roll'; }
      return D.press('roll') && 'roll';
    },
    fit: function () { var out = [], W = innerWidth, H = innerHeight;
      [].slice.call(document.querySelectorAll('#camel button')).forEach(function (b) { if (!vis(b)) return; var q = b.getBoundingClientRect();
        if (q.left < -1 || q.right > W + 1) out.push('按鈕超出左右 ' + b.textContent.slice(0, 10)); });
      var board = document.querySelector('.cm-board'); if (board && vis(board)) { var r = board.getBoundingClientRect();
        if (r.left < -1 || r.right > W + 1 || r.top < -1) out.push('地圖超出 ' + [r.left, r.top, r.right].map(Math.round)); }
      return out; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 780, k || 8, true); P.name = name;
  await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
    await P.ev('document.getElementById("btn-enter-camel").scrollIntoView();document.getElementById("btn-enter-camel").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
async function play(ps, f, ms, wrong) {
  return until(async function () {
    var is = await infos(ps), x = await f(is); if (x) return x;
    if (wrong) is.forEach(function (a) { is.forEach(function (b) {
      if (a.ply != null && a.ply === b.ply && a.leg === b.leg && JSON.stringify([a.coins, a.stacks]) !== JSON.stringify([b.coins, b.stacks])) wrong.push('畫面不同步 ply=' + a.ply);
    }); });
    await all(ps, function (p) { return p.do('step()'); }); return null;
  }, ms || 120000);
}
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤', i.errs); } }
var done = function (is) { return is.every(function (x) { return x.phase === 'over' && x.reveal && x.reveal.stage === 'done'; }); };

async function solo(mk) {
  var tag = '單人：', P = await phone(mk, '單人'), wrong = [];
  await P.shot('entry'); ok(await P.do('press("setup")'), tag + '進設定'); await P.shot('setup');
  ok(await P.do('press("solo")'), tag + '開始（預設電腦數）');
  ok(await until(async function () { var i = await P.i(); return i.phase === 'playing' && i.gp === 'play'; }), tag + '開局');
  await until(async function () { return (await P.i()).turn === 0; }, 30000); await P.shot('act');
  ok(await play([P], done, 180000, wrong), tag + '完整一局到結算完成', await P.i());
  await P.shot('settle-done');
  var acts = await P.ev('__acts'); ok(acts.length > 3, tag + '我有實際行動 ' + acts.length + ' 次（' + acts.join(',') + '）');
  ok(!wrong.length, tag + '同步檢查', wrong.slice(0, 2));
  ok(await P.do('press("again")') || await P.do('press("solo")'), tag + '再來一局');
  ok(await until(async function () { return (await P.i()).phase === 'playing'; }), tag + '新局開始');
  await clean([P], tag);
}
async function duo(mk) {
  var tag = '雙人：', ps = await all(['阿公', '阿嬤'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], wrong = [];
  await A.do('press("rooms")'); await A.do('press("create")'); await A.shot('room-wait');
  ok(await A.do('press("invite")'), tag + '邀請 Muse 面板'); await sleep(300); await A.shot('invite');
  var txt = await A.ev('document.querySelector("#cm-panel textarea") ? document.querySelector("#cm-panel textarea").value : ""');
  ok(/--game camel/.test(txt) && /駱駝大賽/.test(txt) && /--pace/.test(txt), tag + '邀請提示詞正確', txt.slice(0, 200));
  await A.do('press("invite-back")');
  await B.do('press("rooms")'); ok(await until(function () { return B.do('press("join")'); }), tag + '客人找到房間加入');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.joined && x.seats.length === 2; }); }), tag + '兩人同房');
  await A.do('press("net-start")');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && x.gp === 'play'; }); }), tag + '開始比賽');
  ok(await play(ps, done, 240000, wrong), tag + '雙人完整一局＋揭曉完成', await infos(ps));
  ok(!wrong.length, tag + '兩支手機畫面同步', wrong.slice(0, 2));
  await A.shot('duo-settle'); await B.shot('duo-settle-guest');
  await clean(ps, tag);
  for (var Q of ps) await Q.close(); /* 關掉手機，舊房間廣告不再干擾下一段加入 */
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(['阿公', '阿嬤', '爸爸'], function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2];
  await A.do('press("rooms")'); await A.do('press("create")');
  for (var P of [B, C]) { await P.do('press("rooms")'); await until(function () { return P.do('press("join")'); }); }
  ok(await until(async function () { return (await A.i()).seats.length === 3; }), tag + '三人同房', await infos(ps));
  await A.do('press("net-start")');
  await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing'; }); });
  await play(ps, async function (is) { return is[0].ply >= 3; }, 60000);
  await B.ev('__T.net(false)');
  ok(await until(async function () { return /斷線/.test((await A.i()).root); }, 8000), tag + '客人斷線畫面寫斷線', (await A.i()).root); await A.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); 
  var ply = (await A.i()).ply;
  ok(await play([A, C], async function (is) { return is[0].ply >= ply + 3 || is[0].phase === 'over'; }, 90000), tag + '房主按不等了，電腦代打不卡住'); await A.ev('clearInterval(window.__m)'); 
  await B.ev('__T.net(true)');
  ok(await until(async function () { var is = await infos(ps); return is[1].joined && is[1].ply === is[0].ply; }, 10000), tag + '斷線重連同步', await infos(ps));
  /* 房主離開換房主 */
  await A.do('press("menu")'); await A.do('press("hall")'); await A.do('press("hall")');
  ok(await until(async function () { var is = await infos([B, C]); return (await A.i()).screen === 'hall' &&
    is.filter(function (x) { return x.host; }).length === 1 && is.every(function (x) { return x.joined; }); }, 15000),
    tag + '房主離開換別人當房主、房間還在', await infos([B, C]));
  ok(await play([B, C], done, 240000), tag + '換房主後打完整局＋揭曉', await infos([B, C]));
  await clean(ps, tag);
}
async function shots(mk) {
  var tag = '截圖：', P = await phone(mk, '隆隆', 390, 780, 1);
  await P.shot('hall-card'); /* 已在 camel 入口 */
  await P.do('press("rooms")'); await sleep(400); await P.shot('rooms');
  await P.do('press("create")'); await sleep(400); await P.shot('waiting');
  await P.do('press("ai","1")'); await P.do('press("ai","1")'); await P.do('press("ai","1")');
  await P.do('press("net-start")');
  await until(async function () { return (await P.i()).phase === 'playing'; }, 8000);
  await until(async function () { return (await P.i()).turn === 0; }, 60000);
  await P.shot('act-drawer'); /* 預設大地圖＋浮動行動鈕 */
  await P.do('press("sheet-open")'); await sleep(300); await P.shot('act-sheet');
  await P.do('press("bet-open")'); await sleep(300); await P.shot('bet');
  await P.do('press("sheet-actions")'); await P.do('press("tile-open")'); await sleep(300); await P.shot('tile');
  await P.do('press("sheet-actions")'); await P.do('press("guess-open")'); await sleep(300); await P.shot('guess');
  await P.do('press("sheet-actions")');
  /* 擲骰神秘骰動畫中截圖 */
  await P.do('press("roll")'); await sleep(500); await P.shot('mystery-dice'); await sleep(1600); await P.shot('after-roll');
  /* 強制段結算與結算揭曉畫面截圖（真流程已在 solo/duo 跑完） */
  await P.ev('(function(){var N=CamelNet.state,g=N.g;clearTimeout(N.stepTimer);g.phase="legEnd";g.legResult={leader:"purple",second:"red",ranking:["purple","red","blue","green","yellow"],delta:[5,1,-1,0],rollCoins:[1,0,2,0],tileCoins:[0,1,0,0],coins:g.coins.slice(),detail:[{p:0,camel:"purple",value:5,delta:5},{p:1,camel:"red",value:3,delta:1},{p:2,camel:"blue",value:2,delta:-1}]};N.v=CamelEngine.view(g);N.onChange()})()');
  await sleep(400); await P.shot('leg-end');
  await P.ev('(function(){var N=CamelNet.state,g=N.g;g.phase="final";g.champ=[{p:0,camel:"purple"},{p:1,camel:"red"}];g.loser=[{p:0,camel:"blue"},{p:2,camel:"blue"}];g.final={champ:"purple",loser:"blue",ranking:["purple","red","green","yellow","blue"],legDelta:[0,0,0,0],champBets:[{p:0,camel:"purple",delta:8,hit:true,hitOrder:1},{p:1,camel:"red",delta:-1,hit:false,hitOrder:0}],loserBets:[{p:0,camel:"blue",delta:8,hit:true,hitOrder:1},{p:2,camel:"blue",delta:5,hit:true,hitOrder:2}],coins:[24,9,15,12],winner:0,order:[0,2,3,1]};N.phase="over";N.reveal={stage:"choice",mode:null,idx:0,list:[]};N.v=CamelEngine.view(g);N.onChange()})()');
  await sleep(400); await P.shot('settle-choice');
  await P.do('press("reveal","champFirst")'); await sleep(400);
  await P.do('press("flip")'); await sleep(300); await P.shot('settle-flip');
  var fit = await P.do('fit()'); ok(Array.isArray(fit) && !fit.length, tag + '直向版面不超出', fit);
  await P.size(780, 390); await sleep(400); await P.shot('landscape');
  var rot = await P.ev('document.getElementById("cm-root").innerText'); ok(/直向/.test(rot), tag + '橫向顯示請轉直向', rot.slice(0, 80));
  await P.size(390, 780); await sleep(300);
  await clean([P], tag);
}
T.main(async function (mk) {
  if (WHAT === 'all' || WHAT === 'solo') await solo(mk);
  if (WHAT === 'all' || WHAT === '2') await duo(mk);
  if (WHAT === 'all' || WHAT === 'trouble') await trouble(mk);
  if (WHAT === 'all' || WHAT === 'shots') await shots(mk);
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); });
