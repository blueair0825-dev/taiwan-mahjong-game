#!/usr/bin/env node
/* 大廳上方「加入主畫面」按鈕：各種螢幕不跑版、該藏的時候有藏、iPhone／安卓／LINE 按下去出現對的內容。
   用法：node tests/install-btn.js    OLD=1 模擬舊 iPad    SHOTS=資料夾 存截圖 */
'use strict';
var T = require('./banqi-online.js'), bad = 0;
var UA = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  and: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  lineios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0',
  lineand: 'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 Line/14.9.0/IAB'
};
var SIZES = process.env.OLD ? [[768, 1004], [1024, 748], [768, 954], [1024, 698]] : // 手機（含 115%）、平板、電腦，直橫都有
  [[430, 932], [430, 800], [374, 810], [374, 696], [390, 760], [375, 667], [360, 640], [320, 568], [932, 430], [811, 374], [811, 330], [740, 360], [667, 375], [568, 320], [768, 1024], [1024, 768], [1280, 800]];
function ok(c, n, m) { if (!c) bad++; console.log((c ? '  ✓ ' : '  ✗ ') + n + (c || m == null ? '' : ' — ' + JSON.stringify(m))); }
function look() { // 按鈕有沒有跑出去、蓋到別人、字斷行
  var $ = function (i) { return document.getElementById(i); }, r = function (e) { return e.getBoundingClientRect(); }, b = $('btn-install-hall'), q = r(b), out = [];
  if (!q.width) return ['看不到']; if (q.left < 0 || q.right > innerWidth || q.top < 0 || q.bottom > innerHeight) out.push('超出畫面'); if (q.height < 30) out.push('太矮 ' + q.height); if (q.height > 60) out.push('斷行 ' + q.height); if (b.scrollWidth > b.clientWidth + 1) out.push('字放不下');
  var c = document.createRange(); c.selectNodeContents($('hall-title'));
  [['標題', c], ['改姓名', $('btn-hall-profile')], ['選單', $('btn-hall-menu')], ['你是', $('hall-me')], ['大廳的人', $('hall-people')], ['語音', $('voice-bar-hall')], ['分類', $('hall-cats')]].forEach(function (p) { var x = p[1].getBoundingClientRect(); if (x.width && x.left < q.right - 1 && x.right > q.left + 1 && x.top < q.bottom - 1 && x.bottom > q.top + 1) out.push('蓋到' + p[0]); });
  var hit = document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2); if (hit !== b) out.push('按不到'); if (document.scrollingElement.scrollWidth > innerWidth + 1) out.push('整頁可以左右捲');
  return out;
}
var ON = '(function(){var v=function(i){var e=document.getElementById(i);return !!e&&e.offsetHeight>0};return {btn:v("btn-install-hall"),box:v("install-overlay"),ios:v("install-ios"),and:v("install-android"),inapp:v("install-inapp"),now:v("btn-install-now"),text:document.getElementById("install-inapp").innerText,errs:__errs.slice()}})()';
var TAP = 'document.getElementById("btn-install-hall").click()';
T.main(async function (phone) {
  async function open(name, w, h, pre) {
    var P = await phone(name, w, h, 1, true); await P.ev('0'); if (pre) await P.pre(pre); await P.go(); await P.ev('__T.enter("阿公")');
    if (!await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 12000)) ok(false, name + ' 進不了大廳'); await T.sleep(500); return P;
  }
  for (var z of SIZES) {
    var P = await open('v', z[0], z[1]), n = z.join('×'), x = await P.ev('(' + look + ')()'); ok(Array.isArray(x) && !x.length, n + ' 大廳', x); await P.shot('hall-' + n);
    await P.ev(TAP); x = await P.ev('(function(){var c=document.querySelector(".install-card"),b=document.getElementById("btn-install-close");document.getElementById("install-ios").classList.remove("hidden");document.getElementById("install-android").classList.add("hidden");document.getElementById("install-inapp").classList.remove("hidden");b.scrollIntoView({block:"nearest"});var q=c.getBoundingClientRect(),k=b.getBoundingClientRect();return q.left>=0&&q.right<=innerWidth&&k.bottom<=innerHeight+1&&k.top>=0||[q,k]})()');
    ok(x === true, n + ' 教學視窗關得掉', x); await P.close();
  }
  if (!process.env.OLD) for (var k of Object.keys(UA)) {
    P = await open(k, 430, 800, 'Object.defineProperty(navigator,"userAgent",{get:function(){return ' + JSON.stringify(UA[k]) + '}});Object.defineProperty(navigator,"platform",{get:function(){return "x"}})'); await P.ev(TAP); var s = await P.ev(ON), line = /line/.test(k), ios = /ios/.test(k);
    ok(s.box && s.ios === (k === 'ios') && s.and === (k === 'and') && s.inapp === line && !s.now && (!line || s.text.indexOf(ios ? 'Safari' : 'Chrome') > 0), k + ' 按下去出現對的內容', s); await P.shot('tap-' + k);
    await P.ev('document.getElementById("btn-install-close").click()'); ok(!(await P.ev(ON)).box, k + ' 按「知道了」會關掉');
    if (k === 'and') { // 安卓可以直接安裝
      await P.ev('window.__n=0;var e=new Event("beforeinstallprompt",{cancelable:true});e.prompt=function(){__n++};e.userChoice=Promise.resolve({});window.dispatchEvent(e);' + TAP); s = await P.ev(ON); ok(s.now && !s.and && !s.inapp, '安卓出現「現在就安裝」', s); await P.shot('tap-and-now');
      await P.ev('document.getElementById("btn-install-now").click()'); await T.sleep(200); ok(await P.ev('__n') === 1 && !(await P.ev(ON)).box, '安卓按「現在就安裝」會叫出手機的安裝');
      await P.ev('window.dispatchEvent(new Event("appinstalled"))'); ok(!(await P.ev(ON)).errs.length, '安裝完沒有程式錯誤');
    }
    for (var g of ['mahjong', 'big2', 'idiot2']) { await P.ev('document.getElementById("btn-enter-' + g + '").click()'); await T.sleep(150); ok(!(await P.ev(ON)).btn, k + ' 進到 ' + g + ' 清單不顯示'); await P.ev('document.getElementById("btn-hall-back").click()'); await T.sleep(150); ok((await P.ev(ON)).btn, k + ' 回大廳又看得到'); }
    s = await P.ev(ON); ok(!s.errs.length, k + ' 沒有程式錯誤', s.errs); await P.close();
  }
  P = await open('app', 430, 900, 'Object.defineProperty(navigator,"standalone",{get:function(){return true}})'); s = await P.ev(ON); ok(!s.btn && !s.errs.length, '從主畫面圖示打開：看不到按鈕', s); await P.shot('app');
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔');
}).then(function () { process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
