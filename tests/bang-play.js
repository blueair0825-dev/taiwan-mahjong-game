#!/usr/bin/env node
/* 砰砰大作戰實際操作測試：從大廳進去、開局、選單暫停、方向盤和炸彈鈕、打完一局、回大廳，並檢查各種螢幕的版面和頭像。
   用法：node tests/bang-play.js    SHOTS=資料夾 會存截圖    OLD=1 用模擬的舊 iPad 跑 */
'use strict';
var T = require('./banqi-online.js'), bad = 0;
function ok(c, n, m) { console.log((c ? '  ✓ ' : '  ✗ ') + n + (c ? '' : ' — ' + JSON.stringify(m))); if (!c) bad++; }
var C = function (id) { return 'document.getElementById("' + id + '").click();0'; };
async function open(phone, name, w, h, k) {
  var P = await phone(name, w, h, k || 1, true); await P.go(); await P.ev('__T.enter("' + name + '")');
  await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 20000); return P;
}
var FIT = '(' + function () {
  var out = [], W = innerWidth, H = innerHeight, r = function (i) { var q = document.getElementById(i).getBoundingClientRect(); return q.width ? q : null; };
  ['bg-hud', 'bg-faces', 'bg-cv', 'bg-stick', 'bg-btn-bomb', 'bg-stats', 'bg-btn-menu', 'bg-btn-back'].forEach(function (i) { var q = r(i); if (q && (q.left < 0 || q.top < 0 || q.right > W || q.bottom > H)) out.push(i + ' 超出畫面'); });
  [].forEach.call(document.querySelectorAll('#bg-faces div'), function (e) { var q = e.getBoundingClientRect(); if (q.left < 0 || q.right > W) out.push('名牌超出'); });
  [['bg-stick', 'bg-stats'], ['bg-stats', 'bg-btn-bomb'], ['bg-cv', 'bg-stick'], ['bg-cv', 'bg-btn-bomb'], ['bg-cv', 'bg-hud'], ['bg-cv', 'bg-faces']].forEach(function (x) { var a = r(x[0]), b = r(x[1]); if (a && b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) out.push(x.join(' 碰到 ')); });
  if (document.scrollingElement.scrollWidth > W + 1 || document.scrollingElement.scrollHeight > H + 1) out.push('整頁可以捲動');
  var c = r('bg-cv'); return { bad: out, cv: [Math.round(c.width), Math.round(c.height)], stick: !!r('bg-stick'), errs: __errs };
} + ')()';
async function view(phone, w, h) {
  var P = await open(phone, '版面' + w + 'x' + h, w, h), tag = w + '×' + h + '：'; await P.ev(C('btn-enter-bang')); await T.sleep(500); await P.shot('home-' + w + 'x' + h);
  var o = await P.ev('(function(){var h=document.getElementById("bg-home");return [h.scrollWidth-h.clientWidth,h.scrollHeight-h.clientHeight]})()'); ok(o[0] <= 1, tag + '首頁不會左右跑（上下可捲 ' + o[1] + '）', o);
  await P.ev(C('bg-btn-start')); await T.sleep(2600); var f = await P.ev(FIT); ok(f.bad && !f.bad.length && !f.errs.length, tag + '玩的畫面 地圖' + f.cv + ' 方向盤' + f.stick, f); await P.shot('play-' + w + 'x' + h);
  await P.ev(C('bg-btn-menu')); await T.sleep(300); await P.shot('menu-' + w + 'x' + h); await P.close();
}
async function play(phone) {
  var P = await open(phone, '爸爸', 390, 760, 1), S = function (x) { return P.ev('(function(s){return ' + x + '})(Bang.debug())'); };
  await P.ev(C('btn-enter-bang')); ok(await P.ev('__mjPerf.state.screen') === 'bang', '從大廳進得去'); await P.ev(C('bg-btn-start')); await T.sleep(2300);
  var fire = function (id, type, dx, dy) { return P.ev('(function(){var q=document.getElementById("' + id + '"),r=q.getBoundingClientRect();q.dispatchEvent(new PointerEvent("' + type + '",{bubbles:true,cancelable:true,pointerId:5,clientX:r.left+r.width/2+' + dx + ',clientY:r.top+r.height/2+' + dy + '}))})();0'); };
  var a = await S('[s.players[0].x,s.players[0].y]');
  await fire('bg-stick', 'pointerdown', 0, 50); await T.sleep(250); await fire('bg-stick', 'pointermove', 50, 0); await T.sleep(400); await fire('bg-stick', 'pointerup', 0, 0);
  var b = await S('[s.players[0].x,s.players[0].y]'); ok(a[0] !== b[0] || a[1] !== b[1], '方向盤推得動', [a, b]);
  await fire('bg-btn-bomb', 'pointerdown', 0, 0); await T.sleep(120); ok(await S('s.bombs.some(function(b){return b.owner===0||b.p===0||b.by===0})||s.bombs.length>0'), '按了有放炸彈'); await fire('bg-btn-bomb', 'pointerup', 0, 0);
  await P.ev(C('bg-btn-menu')); var t = await S('s.time'); await T.sleep(700); ok(await S('s.time') === t, '開選單會暫停'); await P.ev(C('bg-close')); await T.sleep(400); ok(await S('s.time') > t, '繼續玩會接著走');
  /* 不動等被炸死或石頭壓，快轉看完 */
  ok(await T.until(function () { return P.ev('!document.getElementById("bg-overlay").classList.contains("hidden")'); }, 140000), '輸了會跳結果'); await P.shot('result');
  await P.ev('var b=[].filter.call(document.querySelectorAll("#bg-dialog button"),function(x){return /快轉/.test(x.textContent)})[0];b&&b.click();0');
  ok(await T.until(function () { return S('s.over'); }, 90000), '快轉看完這局'); await T.sleep(1800); await P.shot('end');
  await P.ev('document.querySelector("#bg-dialog .big").click();0'); await T.sleep(400); ok(await S('!s.over&&s.time<1'), '再來一局'); await P.ev(C('bg-btn-menu')); await P.ev(C('bg-menu-hall'));
  ok(await P.ev('__mjPerf.state.screen') === 'hall' && !(await P.ev('!!Bang.debug()')), '回大廳，遊戲停掉'); ok(!(await P.ev('__errs.length')), '沒有程式錯誤', await P.ev('__errs')); await P.close();
}
/* 每個頭像都要畫得出頭：截一張全部的圖 */
async function heads(phone) {
  var P = await open(phone, '頭像', 1100, 900);
  var n = await P.ev('(' + async function () {
    var BR = __stairsBridge, ids = BR.AVATAR_IDS, box = document.createElement('div'); box.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:#dff0d0;z-index:999;overflow:hidden'; document.body.appendChild(box); var made = 0;
    for (var i = 0; i < ids.length; i++) await new Promise(function (go) {
      var id = ids[i], t = setTimeout(go, 3000), ph = window.MJPhotos && MJPhotos.valid(id) ? MJPhotos.get(id) : ''; BangDraw.make(id, BR.avatarSVG(id, 100), window.MJBirds && MJBirds[id], ph || null, function (m) { BangDraw.seat(0, m);
        clearTimeout(t); made++; ['down', 'right', 'up'].forEach(function (d, k) { var c = document.createElement('canvas'); c.style.cssText = 'width:44px;height:44px' + (k === 2 ? ';margin-right:12px' : ''); box.appendChild(c); BangDraw.icon(c, 44, function (g) { BangDraw.animal(g, 0, d, 0.2, k > 0); }, 0.75, 0.13); }); go(); });
    });
    return [made, ids.length];
  } + ')()'); ok(n[0] === n[1] && n[0] > 10, '每個頭像都畫得出來 ' + n, n); await P.shot('heads'); await P.close();
}
/* 音樂：進遊戲只有自己的音樂，關掉就停，回大廳也停 */
async function sound(phone) {
  var P = await open(phone, '聲音', 390, 760); await P.ev('__mjPerf.state.musicOn=true;__mjPerf.state.sfxOn=true;MJSound.ensureAudio();0'); await P.ev(C('btn-enter-bang')); await P.ev(C('bg-btn-start'));
  ok(await T.until(function () { return P.ev('MJSound.isRunning()&&BangMusic.on'); }, 5000), '開局有音樂', await P.ev('MJSound.debug()')); await T.sleep(400); ok(await P.ev('MJSound.debug().nextNoteTime===0'), '麻將音樂沒有一起響', await P.ev('MJSound.debug()'));
  await P.ev(C('bg-btn-menu')); await T.sleep(200); ok(!(await P.ev('BangMusic.on')), '暫停時音樂停'); await P.ev(C('bg-music')); await P.ev(C('bg-close')); await T.sleep(500); ok(!(await P.ev('BangMusic.on')), '關掉音樂就不響');
  await P.ev(C('bg-btn-menu')); await P.ev(C('bg-music')); await P.ev(C('bg-close')); ok(await T.until(function () { return P.ev('BangMusic.on'); }, 3000), '再打開又有'); await P.ev(C('bg-btn-menu')); await P.ev(C('bg-menu-hall')); await T.sleep(300); ok(!(await P.ev('BangMusic.on')), '回大廳音樂停'); ok(!(await P.ev('__errs.length')), '聲音沒有錯誤', await P.ev('__errs')); await P.close();
}
T.main(async function (phone) {
  var V = process.env.OLD ? [[768, 1004], [1024, 748]] : [[390, 760], [375, 667], [326, 704], [326, 580], [812, 375], [706, 326], [768, 1024], [1024, 748], [1280, 760]];
  await Promise.all([play(phone), heads(phone), sound(phone)].concat(V.map(function (v) { return view(phone, v[0], v[1]); })));
}).then(function () { console.log(bad ? bad + ' 項有問題 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
