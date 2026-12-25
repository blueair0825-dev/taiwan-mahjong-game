#!/usr/bin/env node
/* 大老二、白癡大老二：出完牌先看最後一手再結算、「我過」按鈕、輪到自己的提醒。單人、連線、各種螢幕。
   用法：node tests/big2-end.js   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線是本機假的，時間加速 4 倍。 */
'use strict';
var T = require('./banqi-online.js'), until = T.until, sleep = T.sleep, bad = 0;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; };
  window.G = {
    i: function () { var b = Big2._state, v = b.view, f = $('b2-finish'), p = $('b2-btn-pass'); return { phase: b.phase, turn: v && v.turn, me: b.mySeat, draw: !!(v && v.draw), settle: vis($('b2-settle')), finish: vis(f) ? f.innerText : '', cards: document.querySelectorAll('#b2-center .b2-center-card').length, status: $('b2-status').innerText,
      list: vis($('b2-settle')) ? $('b2-settle-list').innerText : '', last: document.querySelectorAll('.b2-last .b2-card').length, pass: p.innerText, off: p.disabled, color: getComputedStyle(p).backgroundImage, mine: document.querySelector('.b2-actions').classList.contains('mine'), nudges: b.nudges || 0, errs: __errs.slice() }; },
    solo: function (k) { $(k === 'i2' ? 'hall-idiot2' : 'hall-big2').querySelector('button[id*=single],button[id*=solo]').click(); },
    /* 擺牌：每家只剩一點牌，座位 who 輪到、一手出完 */
    rig: function (who, cards, cur) { var b = Big2._state, g = b.game, E = Big2Engine, rest = E.buildDeck().filter(function (c) { return cards.indexOf(c) < 0 && !(cur && cur.indexOf(c) >= 0); }); g.hands = [0, 1, 2, 3].map(function (s) { return s === who ? cards.slice() : rest.splice(0, 5); }); g.firstPlay = false; g.turn = who; g.leader = cur ? (who + 3) % 4 : who; g.current = cur ? E.classify(cur) : null; g.currentSeat = cur ? (who + 3) % 4 : -1; g.passCount = 0; g.lastTrick = null; b.selected = {}; }
  };
}
async function phone(mk, name, w, h) {
  var P = await mk(name, w || 390, h || 700, 4, true); await P.pre('(' + helper + ')()'); await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); P.i = function () { return P.ev('G.i()'); }; return P;
}
function ready(P) { return until(async function () { var i = await P.i(); return i.phase === 'playing' && !i.draw && await P.ev('!Big2._state.drawing') && i; }, 9000); }
async function solo(mk, kind, label) {
  var P = await phone(mk, label), i; await P.ev('__big2Bridge.setHallView("' + (kind === 'i2' ? 'idiot2' : 'big2') + '")'); await P.ev('G.solo("' + kind + '")'); i = await ready(P); if (!ok(i, label + '：開得起來', await P.i())) return;
  ok(i.pass === '我過', label + '：按鈕寫「我過」');
  // 還沒輪到我：暗的；輪到我：亮紅色、金框、8 秒提醒一次
  await P.ev('(function(){var b=Big2._state;clearTimeout(b.aiTimer);G.rig((b.mySeat+3)%4,[0,1,2,3,4,5],null);Big2.powerSave(false)})()'); ok(await until(async function () { i = await P.i(); return i.turn === (i.me + 3) % 4; }, 500) ? i.off && !/255, 90, 74/.test(i.color) && !i.mine : true, label + '：還沒輪到我是暗的', i);
  await until(async function () { i = await P.i(); return i.turn === i.me && !i.off; }, 9000);
  ok(i.turn === i.me && !i.off && /255, 90, 74/.test(i.color) && i.mine, label + '：輪到我時亮紅色、整排有金框', i); await P.shot(kind + '-mine');
  ok(await until(async function () { return (await P.i()).nudges === 1; }, 4000), label + '：8 秒沒動會再提醒'); await sleep(2300); ok((await P.i()).nudges === 1, label + '：只提醒一次');
  await P.ev('document.getElementById("b2-btn-pass").click()'); i = await P.i(); ok(i.off && !/255, 90, 74/.test(i.color) && !i.mine, label + '：按完變暗、金框不見', i);
}
/* 自己真的按「出牌」出掉最後一對 */
function playLast(P) { return P.ev('(function(){var b=Big2._state,E=Big2Engine,d=E.buildDeck(),l=E.cardOf(d[0]).label,p=d.filter(function(c){return E.cardOf(c).label===l}).slice(0,2),v=b.view;clearTimeout(b.aiTimer);G.rig(b.mySeat,p,null);v.hand=p;v.turn=b.mySeat;v.current=null;v.firstPlay=false;p.forEach(function(c){b.selected[c]=true});var x=document.getElementById("b2-btn-play");x.disabled=false;x.click()})()'); }
/* 用真的出牌流程結束：看得到最後一手、3 秒後結算、點桌子提早看、下一局乾淨 */
async function endings(mk, kind, label) {
  var P = await phone(mk, label + '結束'), i, t; await P.ev('__big2Bridge.setHallView("' + (kind === 'i2' ? 'idiot2' : 'big2') + '")'); await P.ev('G.solo("' + kind + '")'); if (!ok(await ready(P), label + '：開局')) return;
  await playLast(P); t = Date.now();
  i = await P.i(); ok(i.phase === 'settled' && !i.settle && /出完牌了/.test(i.finish) && i.cards === 2 && /看結算/.test(i.status), label + '：出完牌先留在牌桌，看得到最後一手', i); await P.shot(kind + '-end');
  await sleep(400); ok(!(await P.i()).settle, label + '：還沒 3 秒不會蓋掉'); ok(await until(async function () { i = await P.i(); return i.settle; }, 3000), label + '：之後自動出結算'); t = (Date.now() - t) * 4; ok(t > 2700 && t < 5500, label + '：大約 3 秒', t); ok(/最後一手：對/.test(i.list) && i.last === 2, label + '：結算表也有最後一手', i.list); await P.shot(kind + '-settle');
  await P.ev('document.getElementById("b2-btn-next").click()'); ok(await until(async function () { i = await P.i(); return i.phase === 'playing' && !i.settle && !i.finish; }), label + '：下一局正常開始', i); await ready(P);
  // 電腦贏、點牌桌提早看
  await P.ev('(function(){var b=Big2._state,E=Big2Engine,d=E.buildDeck();clearTimeout(b.aiTimer);G.rig((b.mySeat+1)%4,[d[d.length-1]],null);Big2.powerSave(false)})()'); ok(await until(async function () { i = await P.i(); return i.finish; }), label + '：電腦贏也看得到最後一手', i); await P.ev('document.getElementById("b2-center").click()'); await sleep(180); await P.ev('document.getElementById("b2-center").click()'); i = await P.i(); ok(i.settle && !i.finish && !(await P.ev('!document.getElementById("b2-history").classList.contains("hidden")')), label + '：點牌桌馬上看結算，不會跳出棄牌', i);
  // 停留時離開，不會又跳出來
  await P.ev('document.getElementById("b2-btn-next").click()'); await ready(P); await P.ev('(function(){var b=Big2._state,E=Big2Engine,d=E.buildDeck();clearTimeout(b.aiTimer);G.rig((b.mySeat+1)%4,[d[d.length-1]],null);Big2.powerSave(false)})()'); await until(async function () { return (await P.i()).finish; }); await P.ev('document.getElementById("b2-menu-leave").click()'); await sleep(100); await P.ev('(function(){var b=[].filter.call(document.querySelectorAll("button"),function(x){return x.offsetParent&&/確定|離開|回大廳|回首頁/.test(x.textContent)&&!x.closest("#b2-menu,#b2-settle")})[0];if(b)b.click()})()'); await sleep(1200); i = await P.i(); ok(!i.settle || await P.ev('__mjPerf.state.screen') !== 'hall', label + '：看最後一手時離開，結算不會跳出來');
  ok(!i.errs.length, label + '：沒有程式錯誤', i.errs);
}
async function net(mk) {
  var A = await phone(mk, '阿公'), B = await phone(mk, '阿嬤'), i, j, L = '連線：'; for (var P of [A, B]) await P.ev('__big2Bridge.setHallView("idiot2")');
  await A.ev('document.getElementById("hall-idiot2").querySelector("button[id*=create]").click()'); await until(function () { return B.ev('(function(){var b=document.querySelector("#hall-idiot2-rooms button");if(!b)return false;b.click();return true})()'); }); ok(await until(function () { return A.ev('Big2._state.seats.filter(function(s){return s&&!s.ai}).length===2'); }), L + '兩個人進房間'); await A.ev('document.getElementById("b2-btn-start").click()'); ok(await ready(A) && await until(async function () { i = await B.i(); return i.phase === 'playing' && !i.draw; }), L + '開打');
  await playLast(A); ok(await until(async function () { i = await A.i(); j = await B.i(); return i.finish && j.finish && !i.settle && !j.settle; }, 6000), L + '兩支手機都先看最後一手', [i, j]); ok(i.cards === 2 && j.cards === 2 && i.finish === j.finish, L + '看到的一樣', [i, j]); await B.shot('net-end');
  ok(await until(async function () { i = await A.i(); j = await B.i(); return i.settle && j.settle; }), L + '兩支都出結算'); ok(/最後一手/.test(j.list), L + '客人的結算也有最後一手'); await A.ev('document.getElementById("b2-btn-next").click()'); await B.ev('document.getElementById("b2-btn-next").click()'); ok(await until(async function () { i = await A.i(); j = await B.i(); return i.phase === 'playing' && j.phase === 'playing' && !j.settle && !j.finish; }), L + '都按再來一局就開始', [i, j]); ok(!i.errs.length && !j.errs.length, L + '沒有程式錯誤', [i.errs, j.errs]);
}
async function view(mk) {
  var P = await phone(mk, '很長的名字測試看看'); await P.ev('__big2Bridge.setHallView("idiot2")'); await P.ev('G.solo("i2")'); await ready(P);
  for (var x of [[393, 659], [342, 573], [320, 500], [360, 560], [440, 780], [852, 345], [741, 300], [667, 320], [768, 1004], [1024, 748], [1366, 768]]) {
    await P.size(x[0], x[1]); var out = []; for (var m of ['mine', 'end', 'settle']) {
      await P.ev('Big2.demo("big2-' + (m === 'settle' ? 'settle' : 'play') + '")'); await P.ev('(function(m){var b=Big2._state,E=Big2Engine,d=E.buildDeck();clearTimeout(b.holdTimer);b.holdTimer=null;b.variant="idiot";if(m==="end"){var five=d.slice(40,45);b.view.phase=b.phase="settled";b.view.winner=1;b.view.seats[1].name="很長的名字測試看看啊";b.view.currentSeat=1;b.view.current={cards:five,label:"葫蘆",detail:"葫蘆 K 帶 A"};b.holdAt=0;b.holdTimer=setTimeout(function(){},9e8)}window.dispatchEvent(new Event("resize"))})("' + m + '")'); await P.ev('Big2._render()'); await sleep(120);
      var e = await P.ev('(function(m){var o=[],q=function(s){return document.querySelector(s).getBoundingClientRect()},c=q(m==="end"?"#b2-center":m==="mine"?".b2-actions":"#b2-settle");if(c.left<-1||c.top<-1||c.right>innerWidth+1||c.bottom>innerHeight+1)o.push("超出 "+[c.left,c.top,c.right,c.bottom].map(Math.round));if(m==="end"){var t=q("#b2-table"),b=q(".b2-actions");if(c.top<t.top-2)o.push("超出牌桌 "+Math.round(c.top-t.top));if(c.bottom>b.top&&c.right>b.left+4&&c.left<b.right)o.push("蓋到按鈕")}[].forEach.call(document.querySelectorAll(".b2-actions .b2-abtn"),function(b){if(b.offsetParent&&(b.scrollWidth>b.clientWidth+1||b.offsetHeight<34))o.push(b.textContent+" 太擠")});if(document.scrollingElement.scrollWidth>innerWidth+1)o.push("可以左右捲");return o})("' + m + '")'); if (!e || e.err || e.length) out.push([m, e]); await P.shot('b2-' + x[0] + '-' + m);
    } ok(!out.length, '版面 ' + x.join('×'), out);
  }
}
T.main(async function (mk) { await Promise.all([solo(mk, 'i2', '白癡大老二'), endings(mk, 'i2', '白癡大老二'), endings(mk, 'b2', '大老二'), net(mk), view(mk)]); })
  .then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
