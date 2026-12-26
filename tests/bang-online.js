#!/usr/bin/env node
/* 砰砰大作戰連線測試：好幾支模擬手機開房、加入、一起玩。連線是本機假的，碰不到家人的大廳。
   用法：node tests/bang-online.js net|slow|drop|host|watch|view    SHOTS=資料夾 會存截圖    OLD=1 模擬舊 iPad
   net 手機直連打完兩局；slow 直連不通走備用線路；drop 斷線代打再回來；host 房主離開；watch 中途進來看；view 版面 */
'use strict';
var T = require('./banqi-online.js'), sleep = T.sleep, until = T.until, bad = 0, WHAT = process.argv[2] || 'net';
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : ' — ' + JSON.stringify(m))); if (!c) bad++; }
var DBG = '(function(){var n=BangNet.state,g=BangNet.game();return {phase:n.phase,me:n.me,who:n.who.map(function(w){return w.name}),seats:n.seats.map(function(s){return s.name+(s.on?"":"斷")}),wins:n.wins,res:n.result,round:n.round,t:g&&g.time,ps:g&&g.players.map(function(p){return [Math.round(p.x*100)/100,Math.round(p.y*100)/100,p.alive,p.ai||!!p.bot]}),bombs:g&&g.bombs.length,soft:g&&g.g.filter(function(c){return c===2}).length,link:n.mode==="guest"?BangNet.linked(n.hostId):n.seats.map(function(s){return BangNet.linked(s.id)}),text:document.getElementById("bg-panel").classList.contains("hidden")?"":document.getElementById("bg-panel").innerText,errs:__errs}})()';
async function phone(mk, name, w, h) {
  var P = await mk(name, w || 390, h || 760, 1, true); if (WHAT === 'slow') await P.pre('delete window.RTCPeerConnection;window.RTCPeerConnection=undefined;');
  await P.go(); await P.ev('__T.enter("' + name + '")'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 20000);
  P.d = function () { return P.ev(DBG); }; P.tap = function (a, sure) { return P.ev('(function(){var b=document.querySelector("#bang:not(.hidden) #bg-panel:not(.hidden) [data-bg=\'' + a + '\']")||document.querySelector("#bg-home:not(.hidden) [data-bg=\'' + a + '\']");if(!b||b.disabled)return false;b.click();' + (sure ? 'b.click();' : '') + 'return true})()'); };
  P.enter = async function () { await P.ev('document.getElementById("btn-enter-bang").click();0'); };
  P.key = function (code, down) { return P.ev('window.dispatchEvent(new KeyboardEvent("' + (down === false ? 'keyup' : 'keydown') + '",{code:"' + code + '"}));0'); };
  return P;
}
/* 讓手機自己亂玩：避不避得開都沒關係 */
var BOT = 'window.__bot=setInterval(function(){var K=["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"];K.forEach(function(k){dispatchEvent(new KeyboardEvent("keyup",{code:k}))});dispatchEvent(new KeyboardEvent("keydown",{code:K[Math.floor(Math.random()*4)]}));if(Math.random()<.25)dispatchEvent(new KeyboardEvent("keydown",{code:"Space"}))},350);0';
async function room(mk, names) {
  var ps = await Promise.all(names.map(function (n) { return phone(mk, n); })), A = ps[0];
  await A.enter(); await A.tap('rooms'); await A.tap('create');
  for (var P of ps.slice(1)) {
    await P.enter(); await P.tap('rooms'); ok(await until(function () { return P.ev('!!document.querySelector("#bg-panel [data-bg=join]")'); }, 9000), P.name + ' 看得到房間');
    await P.tap('join'); ok(await until(async function () { var d = await P.d(); return d.seats.indexOf(P.name) >= 0 && d.phase === 'room'; }, 9000), P.name + ' 進了房間', await P.d());
  }
  return ps;
}
async function started(ps) { ok(await ps[0].tap('start'), '房主按開始'); for (var P of ps) ok(await until(async function () { var d = await P.d(); return d.phase === 'playing' && d.t > 0.3; }, 9000), P.name + ' 開始玩', await P.d()); }
async function clean(ps) { for (var P of ps) { var d = await P.d(); ok(!d.errs.length, P.name + ' 沒有程式錯誤', d.errs); } }
async function net(mk) {
  var ps = await room(mk, ['媽媽', '阿公', '妹妹']), A = ps[0], B = ps[1], d = await A.d(); ok(/電腦/.test(d.text) && /1 個・/.test(d.text), '3 個真人自動補 1 個電腦', d.text); await A.shot('room-host'); await B.shot('room-guest');
  if (WHAT === 'net') ok(await until(async function () { return (await B.d()).link && (await ps[2].d()).link; }, 12000), '手機直連接上');
  await started(ps); d = await B.d(); ok(d.who.join() === '媽媽,阿公,妹妹,阿汪' && d.me === 1, '名單和位子對', d);
  /* 阿公在右上角，往左走一格半，兩邊看到的要一樣 */
  await B.key('ArrowLeft'); await sleep(450); await B.key('ArrowLeft', false); var near = await B.d(); ok(near.ps[1][0] < 8.6 || !near.ps[1][2], '客人按了馬上動', near.ps);
  await sleep(WHAT === 'slow' ? 900 : 500); var a = await A.d(), b = await B.d(); ok(Math.abs(a.ps[1][0] - b.ps[1][0]) + Math.abs(a.ps[1][1] - b.ps[1][1]) < 0.05, '停下來後兩邊位置一樣', [a.ps[1], b.ps[1]]);
  await B.key('Space'); await sleep(WHAT === 'slow' ? 700 : 300); a = await A.d(); ok(a.bombs > 0 && (await B.d()).bombs > 0, '客人放炸彈，房主也看到', a.bombs); await B.shot('play-guest'); await A.shot('play-host');
  for (var P of ps) await P.ev(BOT);
  if (WHAT === 'net') { await sleep(3000); a = await A.d(); b = await ps[2].d(); if (a.phase === 'playing') ok(Math.abs(a.soft - b.soft) <= 6, '箱子數差不多（送來送去有一點時間差）', [a.soft, b.soft]); }
  ok(await until(async function () { return (await A.d()).phase === 'over'; }, 160000), '玩到分出勝負'); await sleep(800);
  var all = await Promise.all(ps.map(function (P) { return P.d(); })); ok(all.every(function (x) { return x.phase === 'over' && JSON.stringify(x.res) === JSON.stringify(all[0].res) && JSON.stringify(x.wins) === JSON.stringify(all[0].wins); }), '每支手機的結果和勝場一樣', all.map(function (x) { return [x.phase, x.res, x.wins]; }));
  ok(/等房主按開始/.test(all[1].text) && /再玩一局/.test(all[0].text), '結果畫面'); await A.shot('over-host'); await B.shot('over-guest');
  for (P of ps) await P.ev('clearInterval(__bot);["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].forEach(function(k){dispatchEvent(new KeyboardEvent("keyup",{code:k}))});0');
  await A.tap('start'); for (P of ps) ok(await until(async function () { var x = await P.d(); return x.round === 2 && x.phase === 'playing' && x.t > 0.1; }, 9000), P.name + ' 第二局開始', await P.d());
  await A.ev('document.getElementById("bg-btn-menu").click();0'); await A.shot('menu-host'); await A.tap('stop', true); ok(await until(async function () { var x = await B.d(); return x.phase === 'over' && x.res.aborted && /不算/.test(x.text); }, 5000), '房主結束這一局，不算輸贏', await B.d()); await clean(ps);
}
async function drop(mk) {
  var ps = await room(mk, ['媽媽', '阿公']), A = ps[0], B = ps[1]; for (var i = 0; i < 2; i++) await A.ev('document.querySelector("#bg-panel [data-bg=ai]").click();0'); ok(/等家人|開始玩/.test((await A.d()).text) && !/🤖/.test((await A.d()).text), '電腦可以減到 0', (await A.d()).text);
  await started(ps); ok((await A.d()).ps.length === 2, '兩個人單挑');
  await B.send('Page.navigate', { url: 'about:blank' }); ok(await until(async function () { return (await A.d()).ps[1][3]; }, 15000), '關掉遊戲：先等一下，再由電腦代打', await A.d());
  await sleep(300); await B.go(); await B.ev('document.getElementById("btn-enter-hall").offsetParent&&__T.enter("阿公");0'); await until(function () { return B.ev('__mjPerf.state.screen==="hall"'); }, 9000); await B.enter(); await B.tap('rooms'); await until(function () { return B.ev('!!document.querySelector("#bg-panel [data-bg=join]")'); }, 9000); await B.tap('join');
  var back = await until(async function () { var a = await A.d(); return a.phase === 'over' || !a.ps[1][3]; }, 12000), d = await A.d(); ok(back, '回來後自己接手（' + d.phase + '）', d);
  if (d.phase === 'playing') { await B.ev('document.getElementById("bg-btn-menu").click();0'); ok(/電腦幫你玩/.test((await B.d()).text), '離開前說明電腦會代打'); await B.tap('leave', true); ok(await B.ev('__mjPerf.state.screen') === 'hall', '離開回大廳'); ok(await until(async function () { var a = await A.d(); return a.phase === 'over' || a.ps[1][3]; }, 5000), '離開後電腦接手'); }
  await clean(ps);
}
async function host(mk) {
  var ps = await room(mk, ['媽媽', '阿公']), A = ps[0], B = ps[1]; await started(ps); await A.ev('document.getElementById("bg-btn-menu").click();0'); await A.tap('leave', true); ok(await A.ev('__mjPerf.state.screen') === 'hall', '房主回大廳');
  ok(await until(async function () { return /房主離開了/.test((await B.d()).text); }, 8000), '客人看到房主離開了', await B.d()); await B.shot('host-gone'); await B.tap('leave'); ok(await B.ev('__mjPerf.state.screen') === 'hall' && !(await B.ev('!!Bang.debug()')), '客人也回得了大廳');
  /* 單人還是好的 */
  await B.enter(); await B.ev('document.getElementById("bg-btn-start").click();0'); await sleep(2500); ok(await B.ev('Bang.debug().time>0.3&&Bang.debug().players.length===4&&!Bang.debug().players[0].ai'), '之後自己跟電腦玩也正常'); await clean(ps);
}
async function watch(mk) {
  var ps = await room(mk, ['媽媽', '阿公']), A = ps[0], C; await started(ps); C = await phone(mk, '弟弟'); await C.enter(); await C.tap('rooms'); await until(function () { return C.ev('!!document.querySelector("#bg-panel [data-bg=join]")'); }, 9000); await C.tap('join');
  ok(await until(async function () { var d = await C.d(); return d.phase === 'playing' && d.me === -1 && d.t > 0.5; }, 12000), '中途進來先看', await C.d()); await sleep(700); await C.shot('watch');
  await A.ev('document.getElementById("bg-btn-menu").click();0'); await A.tap('stop', true); await sleep(600); await A.tap('start'); ok(await until(async function () { var d = await C.d(); return d.me === 2 && d.t > 0.2; }, 9000), '下一局一起玩', await C.d()); await clean(ps.concat(C));
}
async function view(mk) {
  var ps = await room(mk, ['超級長的名字十個字', '阿公']), A = ps[0], B = ps[1], S = process.env.OLD ? [[768, 1004], [1024, 748]] : [[390, 760], [326, 704], [326, 560], [812, 375], [706, 326], [768, 1024], [1280, 760]];
  var FIT = '(function(){var p=document.querySelector("#bg-panel .st-card"),q=p.getBoundingClientRect(),o=[],W=innerWidth;if(q.left<0||q.right>W)o.push("面板超出");[].forEach.call(p.querySelectorAll("button,span,small"),function(e){var r=e.getBoundingClientRect();if(r.width&&(r.left<q.left||r.right>q.right))o.push(e.textContent)});var s=document.getElementById("bg-panel");return {bad:o,scroll:s.scrollHeight-s.clientHeight}})()';
  var PLAY = '(function(){var o=[],W=innerWidth,H=innerHeight;["bg-faces","bg-cv","bg-stick","bg-btn-bomb","bg-hud"].forEach(function(i){var q=document.getElementById(i).getBoundingClientRect();if(q.width&&(q.left<0||q.right>W||q.bottom>H||q.top<0))o.push(i)});[].forEach.call(document.querySelectorAll("#bg-faces div:not(.hidden)"),function(e){var q=e.getBoundingClientRect();if(q.left<0||q.right>W)o.push(e.textContent)});return o})()';
  async function each(tag, js) { for (var z of S) { await B.size(z[0], z[1]); await A.size(z[0], z[1]); await sleep(350); for (var P of [A, B]) { var f = await P.ev(js); ok(f && !f.err && !(f.bad || f).length, tag + ' ' + P.name.slice(0, 2) + ' ' + z.join('×') + (f.scroll > 0 ? '（可捲 ' + f.scroll + '）' : ''), f); await P.shot('v-' + tag + '-' + (P === A ? 'host' : 'guest') + '-' + z.join('x')); } } }
  await each('房間', FIT); await started(ps); await each('玩', PLAY); await A.ev('document.getElementById("bg-btn-menu").click();0'); await B.ev('document.getElementById("bg-btn-menu").click();0'); await each('選單', FIT); await A.tap('stop', true); await sleep(500); await each('結果', FIT); await clean(ps);
}
T.main({ net: net, slow: net, drop: drop, host: host, watch: watch, view: view }[WHAT]).then(function () { console.log(bad ? bad + ' 項有問題 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
