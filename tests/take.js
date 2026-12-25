#!/usr/bin/env node
/* 別人打牌後按「碰、吃、胡」：不用等「每家打完停頓」，只動作一次；按「不要」照舊等停頓。
   平板輪到誰牌桌都一樣大，按鈕不蓋到門前牌、手牌、棄牌。
   用法：node tests/take.js   OLD=1 模擬舊 iPad   MJ_ROOT=別的版本資料夾 */
'use strict';
var T = require('./banqi-online.js'), OLD = !!process.env.OLD, bad = 0;
function ok(c, n, d) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || d === undefined ? '' : ' — ' + JSON.stringify(d))); if (!c) bad++; }
// 停頓還有 3 秒時按下去，連按 3 下
var PRESS = function (kind) { return `(async function(){
  var W=function(ms){return new Promise(function(r){setTimeout(r,ms)})},s=__mjPerf.state,g=s.game;
  s.annGate={id:'t1',createdAt:Date.now(),startedAt:Date.now(),pauseMs:3000,pauseAfterDiscard:true,pauseUntil:Date.now()+3000,lastAnyWaiting:null,lastBroadcastAt:0};s.discardPauseMs=3000;
  __mjPerf.render();await W(500);var o=g.claimOptions[0],calls=0,real=g.respondClaim;g.respondClaim=function(a){var y=real.apply(this,arguments);if(a===0&&y)calls++;return y};
  var b=document.querySelector('#action-bar .act-${kind}');if(!b)return {none:document.getElementById('action-bar').innerText};
  var t=performance.now(),at=0;for(var i=0;i<3;i++){b.click();var c=document.querySelector('#chi-options:not(.hidden) .chi-opt');if(c)c.click()}
  var hit=!!document.querySelector('.act-hit,.early-picked')||!s.view.claimOptions;
  for(var k=0;k<80&&!at;k++){if(calls)at=performance.now()-t;else await W(10)}await W(300);
  return {ms:Math.round(at),calls:calls,hit:hit,phase:g.phase,melds:g.players[0].melds.length,settle:g.settlement&&g.settlement.winner,bar:document.getElementById('action-bar').className}})()`; };
async function press(phone, w, h, demo, kind, setup) {
  var P = await phone('按' + kind + w, w, h, 1, true), at = w + '×' + h + ' 停頓中按「' + kind + '」：'; await P.go('?demo=' + demo); await T.sleep(1200);
  if (setup) await P.ev(setup); await P.slow(4);
  var r = await P.ev(PRESS(kind)); await P.slow(1);
  if (kind === 'pass') { ok(r.calls === 0 && r.hit, at + '照舊先記住、等停頓完（送出由 tests/offline.js 測）', r); }
  else { ok(r.calls === 1 && r.ms < 700, at + '馬上動作、只算一次（' + r.ms + ' 毫秒）', r); ok(r.hit, at + '按下去按鈕就有反應', r); ok(kind === 'hu' ? r.settle === 0 : r.phase === 'discard' && r.melds > 0, at + '結果正確', r); ok(!/act-sent/.test(r.bar), at + '之後的按鈕正常', r); }
  ok(!(await P.ev('__errs.length')), at + '沒有程式錯誤', await P.ev('__errs'));
}
var HU = '(function(){var g=__mjPerf.state.game,c=__mjPerf.state.view.claimTile;g.players[0].hand=[0,1,2,3,4,5,9,10,11,18,19,20,27,27,27,c].sort(function(a,b){return a-b});g.players[0].melds=[];g.claimOptions={0:{hu:true}};g.claimResponses={};var s=__mjPerf.state,q=g.viewFor(0);["matchId","annGate","next"].forEach(function(k){q[k]=s.view[k]});s.view=q;__mjPerf.render()})()';
/* 牌桌大小與按鈕位置 */
async function layout(phone, w, h) {
  var P = await phone('排' + w, w, h, 1, true), size = null, at = w + '×' + h + ' ', D = ['hutsumo', 'action', 'selected', 'tingdiscard', 'ankong', 'manymelds', 'tingclaim', 'tingclaim2', 'layout45claim', 'layout45many'];
  for (var i = 0; i < D.length; i++) {
    await P.go('?demo=' + D[i]); await T.sleep(900);
    var r = await P.ev(`(async function(){var s=__mjPerf.state;if(s.view.myTurn&&s.selectedTileIdx<0){document.querySelectorAll('#hand .tile')[2].click();await new Promise(function(r){setTimeout(r,500)})}
      var R=function(q){return [].map.call(document.querySelectorAll(q),function(e){return e.getBoundingClientRect()}).filter(function(r){return r.width>2&&r.height>2})},b=R('#action-bar button'),o=[];
      ['#own-melds .tile','#hand .tile','#field .pool .tile','#own-plate','#wait-hint','#voice-bar-game>*','.side-opp .tile'].forEach(function(q){if(R(q).some(function(x){return b.some(function(y){return x.left<y.right-3&&x.right>y.left+3&&x.top<y.bottom-3&&x.bottom>y.top+3})}))o.push(q)});
      var c=document.querySelector('.act-chi');if(c){c.click();await new Promise(function(r){setTimeout(r,200)})}
      var t=document.getElementById('table').getBoundingClientRect();return {t:Math.round(t.height),over:o,small:Math.round(Math.min.apply(null,b.map(function(x){return x.height}).concat(99))),out:b.some(function(x){return x.right>innerWidth||x.left<0})}})()`);
    if (r.err) { ok(false, at + D[i], r); continue; } if (size == null) size = r.t;
    ok(Math.abs(r.t - size) <= 1 && !r.over.length && r.small >= 40 && !r.out, at + D[i] + '：牌桌一樣大、按鈕沒蓋到東西', [size, r]);
  }
}
T.main(async function (phone) {
  var jobs = []; (OLD ? [[1024, 748], [768, 1004]] : [[1024, 748], [390, 760]]).forEach(function (s) {
    jobs.push(press(phone, s[0], s[1], 'tingclaim', 'pong'), press(phone, s[0], s[1], 'tingclaim2', 'chi'), press(phone, s[0], s[1], 'tingclaim', 'pass'), press(phone, s[0], s[1], 'tingclaim', 'hu', HU)); if (OLD) jobs.push(layout(phone, s[0], s[1]));
  }); await Promise.all(jobs);
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
