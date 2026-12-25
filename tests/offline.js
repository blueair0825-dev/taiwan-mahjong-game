#!/usr/bin/env node
/* 沒網路測試：語音自動關、連上自動開；完全離線真的點牌打單人麻將。
   用法：node tests/offline.js    OLD=1 用模擬的舊 iPad 跑 */
'use strict';
var T = require('./banqi-online.js'), bad = 0;
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : ' — ' + JSON.stringify(m))); if (!c) bad++; }
async function voice(phone) {
  var P = await phone('語音', 768, 1004, 8, true);
  await P.pre('localStorage.removeItem("catmj-voice-blocked");(function(){var on=true;Object.defineProperty(navigator,"onLine",{get:function(){return on}});window.setNet=function(v){on=v;window.dispatchEvent(new Event(v?"online":"offline"))}})()');
  await P.go();
  await P.ev('__T.enter("媽媽")'); var V = function () { return P.ev('__voiceDebug()'); }, D = function (f) { return T.until(async function () { return f(await V()); }, 9000); };
  ok(await D(function (v) { return v.on; }), '有網路：進大廳語音自動打開', await V());
  await P.ev('document.querySelector("#voice-bar-hall [data-voice-act=mute]").click()');
  await P.ev('setNet(false)'); await T.sleep(150); ok((await V()).on, '剛斷一下（約 1 秒）還不會關');
  await P.ev('setNet(true)'); await T.sleep(900); ok((await V()).on && (await V()).muted, '馬上恢復：語音沒有中斷');
  await P.ev('setNet(false);__T.net(false)'); ok(await D(function (v) { return !v.on; }), '沒網路：語音自動關掉');
  var v = await V(), s = await P.ev('document.getElementById("voice-bar-hall").innerText'); ok(!v.micTracks.length && /沒有網路/.test(s), '麥克風也關掉、有文字說明', [v, s]);
  await P.ev('document.querySelector("#voice-bar-hall [data-voice-act=enable]").click()'); await T.sleep(300); ok(!(await V()).on, '沒網路時按開啟：不會打開，等連上');
  await P.ev('setNet(true);__T.net(true)'); ok(await D(function (v) { return v.on; }), '連上網路：語音自動打開', await V());
  await P.ev('document.querySelector("#voice-bar-hall [data-voice-act=mute]").click()');
  await P.ev('__T.net(false)'); await T.sleep(1200); ok((await V()).on, '連得到 Wi-Fi 但伺服器斷約 10 秒：先不關');
  ok(await D(function (v) { return !v.on; }), '連得到 Wi-Fi 但沒有網路：20 秒後關掉');
  await P.ev('__T.net(true)'); ok(await D(function (v) { return v.on && v.muted; }), '恢復後自動打開，原本靜音的還是靜音', await V());
  await P.ev('document.querySelector("#voice-bar-hall [data-voice-act=leave]").click()'); await P.ev('setNet(false);__T.net(false)'); await T.sleep(1200); await P.ev('setNet(true);__T.net(true)'); await T.sleep(1200);
  ok(!(await V()).on, '自己按離開語音的：連上也不會自動打開', await V());
  ok(!(await P.ev('__errs.length')), '沒有程式錯誤', await P.ev('__errs'));
}
async function play(phone, w, h) {
  var P = await phone('離線', w, h, 8, true), tag = '離線單人麻將 ' + w + '×' + h + '：';
  await P.pre('window.EventSource=function(){this.close=function(){}};Object.defineProperty(navigator,"onLine",{get:function(){return false}})'); await P.go(); await P.ev('__T.enter("媽媽")');
  ok(await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000), tag + '進得了大廳');
  var tap = function (id) { return P.ev('(function(){var b=document.getElementById("' + id + '");b.scrollIntoView({block:"center"});var q=b.getBoundingClientRect(),e=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);if(e!==b&&!b.contains(e))return false;b.click();return true})()'); };
  ok(await tap('btn-enter-mahjong') === true, tag + '按得到台灣麻將'); await T.sleep(100); ok(await tap('btn-hall-single') === true, tag + '按得到單人遊玩'); await T.sleep(150); ok(await tap('btn-single-start') === true, tag + '設定視窗在畫面上，按得到開始打牌');
  ok(await T.until(function () { return P.ev('__mjPerf.state.screen==="game"'); }, 9000), tag + '開始打牌');
  await P.slow(4);
  var n = 0, worst = 0, t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    var r = await P.ev(`(function(){var vis=function(e){return e&&e.offsetParent!==null},t=performance.now(),b=[].filter.call(document.querySelectorAll('#action-bar button'),vis),did=0;
      var hit=function(e){var q=e.getBoundingClientRect(),x=document.elementFromPoint(q.left+q.width/2,q.top+q.height/2);return x===e||e.contains(x)};
      var d=b.filter(function(x){return /act-discard/.test(x.className)})[0], c=b.filter(function(x){return /act-(hu|pong|chi|kong)/.test(x.className)})[0], p=b.filter(function(x){return /act-pass/.test(x.className)})[0];
      var st=document.getElementById('settle-overlay'); if(vis(st)||(st&&!st.classList.contains('hidden'))){var nx=[].filter.call(st.querySelectorAll('button'),vis)[0];if(nx)nx.click();return {next:1}}
      if(d){if(!hit(d))return {miss:'打出這張'};d.click();did=1}else if(c||p){var a=c||p;if(!hit(a))return {miss:a.innerText};a.click()}else{var h=[].filter.call(document.querySelectorAll('#hand .tile'),vis);if(h.length%3===2){var k=h[Math.floor(Math.random()*h.length)];k.click()}}
      return {did:did,ms:performance.now()-t}})()`);
    if (r && r.miss) { ok(false, tag + '按鈕被蓋住：' + r.miss); break; } if (r && r.did) n++; if (r && r.ms > worst) worst = r.ms; await T.sleep(60);
  }
  await P.slow(1); ok(n >= 3, tag + '連續打出 ' + n + ' 張牌', n); console.log('    慢速處理器（慢 4 倍）單次操作最久 ' + Math.round(worst) + ' 毫秒');
  await P.shot('play-' + w); ok(!(await P.ev('__errs.length')), tag + '沒有程式錯誤', await P.ev('__errs'));
}
T.main(async function (phone) { await Promise.all([voice(phone), play(phone, 1024, 748), play(phone, 768, 1004)]); }).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
