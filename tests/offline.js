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
/* 一開始就沒網路才進來：dead=true 是飛航，false 是有 Wi-Fi 但上不了網 */
async function enterOffline(phone, dead) {
  var P = await phone('沒網路進來', 768, 1004, 8, true), tag = dead ? '一開始就沒網路進來：' : '有 Wi-Fi 但上不了網進來：', V = function () { return P.ev('__voiceDebug()'); };
  await P.pre('localStorage.removeItem("catmj-voice-blocked");' + (dead ? 'Object.defineProperty(navigator,"onLine",{get:function(){return !!window.__on}});' : '') + 'window.__startOffline=true');
  await P.go(); await P.ev('__T.enter("' + (dead ? '阿公' : '阿嬤') + '")'); await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  if (dead) { await T.sleep(1500); ok(!(await V()).on, tag + '語音不會打開'); }
  var t = Date.now(); ok(await T.until(async function () { var v = await V(); return !v.on && !v.enabling && /沒有網路/.test(await P.ev('document.getElementById("voice-bar-hall").innerText')); }, 13000), tag + '語音是關的、有寫沒有網路（' + Math.round((Date.now() - t) / 1000) + ' 秒）', await V());
  ok(!(await V()).micTracks.length, tag + '麥克風沒開');
  await P.ev('window.__on=true;__T.net(true);window.dispatchEvent(new Event("online"))'); ok(await T.until(async function () { return (await V()).on; }, 12000), tag + '連上後自動打開', await V());
  ok(!(await P.ev('__errs.length')), tag + '沒有程式錯誤', await P.ev('__errs'));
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
      var d=b.filter(function(x){return /act-discard/.test(x.className)&&!x.closest('.pick-wait')})[0], c=b.filter(function(x){return /act-(hu|pong|chi|kong)/.test(x.className)})[0], p=b.filter(function(x){return /act-pass/.test(x.className)})[0];
      var st=document.getElementById('settle-overlay'); if(vis(st)||(st&&!st.classList.contains('hidden'))){var nx=[].filter.call(st.querySelectorAll('button'),vis)[0];if(nx)nx.click();return {next:1}}
      if(d){if(!hit(d))return {miss:'打出這張'};d.click();did=1}else if(c||p){var a=c||p;if(!hit(a))return {miss:a.innerText};a.click()}else{var h=[].filter.call(document.querySelectorAll('#hand .tile'),vis);if(h.length%3===2){var k=h[Math.floor(Math.random()*h.length)];k.click()}}
      return {did:did,ms:performance.now()-t}})()`);
    if (r && r.miss) { ok(false, tag + '按鈕被蓋住：' + r.miss); break; } if (r && r.did) n++; if (r && r.ms > worst) worst = r.ms; await T.sleep(60);
  }
  await P.slow(1); ok(n >= 3, tag + '連續打出 ' + n + ' 張牌', n); console.log('    慢速處理器（慢 4 倍）單次操作最久 ' + Math.round(worst) + ' 毫秒');
  await P.shot('play-' + w); ok(!(await P.ev('__errs.length')), tag + '沒有程式錯誤', await P.ev('__errs'));
}
/* 每家打完停 3 秒：停頓中按鈕要是亮的、可以先按，停完自動送出 */
async function early(phone) {
  var P = await phone('先按', 1024, 748, 4, true), done = 0, bad1 = null, seen = 0, lost = [];
  await P.pre('localStorage.setItem("catmj-discard-pause","3000")'); await P.go(); await P.ev('__T.enter("媽媽")'); await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  await P.ev('["btn-enter-mahjong","btn-hall-single","btn-single-start"].forEach(function(i){document.getElementById(i).click()})'); await T.until(function () { return P.ev('__mjPerf.state.screen==="game"'); }, 9000);
  for (var t0 = Date.now(); Date.now() - t0 < 45000 && done < 4 && !bad1;) {
    var r = await P.ev(`(function(){var s=__mjPerf.state,v=s.view,b=document.querySelector('#action-bar .act-pass'),d=document.querySelector('#action-bar:not(.pick-wait) .act-discard');if(!v)return 0;
      if(v.claimOptions&&b){if(document.getElementById('game').dataset.annGate==='waiting'){s.annGate.pauseUntil=Date.now()+6000;var c=getComputedStyle(b);return {wait:1,lit:!b.disabled&&c.opacity==='1',key:v.wallRemaining+'|'+v.claimTile+'|'+v.current}}b.click();return 0}
      var st=document.getElementById('settle-overlay');if(!st.classList.contains('hidden')){var n=st.querySelector('button');if(n)n.click();return 0}
      if(d)d.click();else if(v.myTurn){var h=document.querySelectorAll('#hand .tile');h[Math.floor(Math.random()*h.length)].click()}return 0})()`);
    if (r && r.wait) {
      seen++;
      if (!r.lit) { bad1 = '按鈕是暗的'; break; } await T.sleep(130);
      var q = await P.ev('(function(){var g=document.getElementById("game").dataset.annGate,b=document.querySelector("#action-bar .act-pass");if(g!=="waiting"||!b)return null;b.click();return {picked:document.querySelector("#action-bar .act-pass").classList.contains("early-picked"),text:document.getElementById("status-line").innerText,early:!!__mjPerf.state.earlyAction}})()');
      if (!q || q.err) { lost.push(q); continue; } if (!q.picked || !q.early || !/好，馬上跳過/.test(q.text)) { bad1 = q; break; }
      var gone = await T.until(function () { return P.ev('(function(){var v=__mjPerf.state.view;return !v.claimOptions||(v.wallRemaining+"|"+v.claimTile+"|"+v.current)!==' + JSON.stringify(r.key) + '})()'); }, 6000);
      if (!gone) { bad1 = '停完沒有自動送出'; break; } done++;
    }
    await T.sleep(40);
  }
  ok(!bad1 && done >= 1, '停頓中先按「不要」：按鈕亮著、停完自動送出（' + done + ' 次）', bad1 || [done, seen, lost.slice(0, 3), await P.ev('(function(){var s=__mjPerf.state,v=s.view||{};return {phase:v.phase,my:v.myTurn,wall:v.wallRemaining,dice:!!s.dicePending,peek:s.peek.active,auto:s.myAutoplay,bar:document.getElementById("action-bar").innerText,gate:__speechDebug().gate}})()')]);
  ok(!(await P.ev('__errs.length')), '先按：沒有程式錯誤', await P.ev('__errs'));
  /* 開代打：每張牌不能又等 2 秒；選單隨時打得開，整個在畫面裡 */
  var A = await phone('代打', 1024, 748, 1, true); await A.go(); await A.ev('__T.enter("代打")'); await T.until(function () { return A.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  await A.ev('["btn-enter-mahjong","btn-hall-single","btn-single-start"].forEach(function(i){document.getElementById(i).click()})'); await T.until(function () { return A.ev('__mjPerf.state.screen==="game"&&!!__mjPerf.state.view'); }, 15000);
  await A.ev('window.__d=[];(function(){var l=0;setInterval(function(){var g=__mjPerf.state.game;if(g&&g.discardCount!==l){l=g.discardCount;__d.push(performance.now())}},20)})();document.getElementById("btn-autoplay").click()'); await T.sleep(9000);
  var gap = await A.ev('(function(){var a=__d.slice(1).map(function(x,i){return x-__d[i]}).sort(function(x,y){return x-y});return Math.round(a[a.length>>1])})()'); ok(gap > 0 && gap < 1800, '開代打：每張牌間隔 ' + gap + ' 毫秒', gap);
  var mn = await A.ev('(function(){document.getElementById("btn-game-menu").click();var a=document.getElementById("game-menu").getBoundingClientRect(),b=document.getElementById("btn-game-menu").getBoundingClientRect();return [a.height>100,a.bottom<=innerHeight+1,a.top>=b.bottom-6]})()'); ok(Array.isArray(mn) && mn.every(Boolean), '選單：按了就打開、整個在畫面裡、沒蓋到按鈕', mn);
  /* 聽牌：自動摸牌按鈕要在，重畫幾次也不能不見 */
  var Q = await phone('聽牌', 1024, 748, 1, true); await Q.go('?demo=tenpai'); await T.sleep(700); await Q.ev('for(var i=0;i<3;i++)__mjPerf.render()'); await T.sleep(200); await Q.ev('__mjPerf.render()');
  ok(await Q.ev('document.getElementById("btn-autodraw").offsetHeight>30'), '聽牌：重畫幾次後自動摸牌按鈕還在');
  await Q.ev('document.getElementById("btn-autodraw").click()'); await T.sleep(200); await Q.ev('__mjPerf.render();__mjPerf.render()'); ok(await Q.ev('__autoDrawTest()') === true, '聽牌：打開自動摸牌後不會自己關掉');
}
T.main(async function (phone) { await Promise.all([early(phone), voice(phone).then(function () { return Promise.all([enterOffline(phone, true), enterOffline(phone, false)]); }), play(phone, 1024, 748), play(phone, 768, 1004)]); }).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
