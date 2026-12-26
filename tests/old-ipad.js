#!/usr/bin/env node
/* 舊 iPad（iPadOS 14.4）版面測試：同一個畫面用新瀏覽器和模擬的舊 Safari 各開一次，逐一比對每個元件的位置和大小。
   用法：node tests/old-ipad.js [畫面名稱開頭]    SHOTS=資料夾 會存兩邊的截圖
   BASE=舊版資料夾 改成比對「舊版」和「現在」在新瀏覽器的樣子（確認手機版面沒被改到），搭配 SIZES='[[390,760]]'
   尺寸是 iPad 直拿、橫拿，用 Safari 開和加到主畫面兩種都測。 */
'use strict';
process.env.SAME_LOOK = '1';
var cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
var ONLY = process.argv[2] || '', PART = (process.env.PART || '0/1').split('/'), SIZES = process.env.SIZES ? JSON.parse(process.env.SIZES) : [[1024, 748], [768, 1004], [1024, 698], [768, 954]];
var DEMOS = ('entry hall hallrooms hallbig2 avatar records leaderboard lb-b lb-c lb-d lb-e singlesetup lobbyvq voiceptt spectator spectatorpeek roundlabel pools20 tingdiscard tingdiscardsel tingclaim tingclaim2 selected ' +
  'layout45claim layout45discard layout45many voicestatus voicestatusoff ainames handsort spectakehuman spectakeai ownmelds5 convertai layout54pools20 layout56pools15 layout56pools5 layout58voiceexpanded layout58voicemuted layout58voiceon ' +
  'action ankong autoplay avatargame backs chat claim3 claim5 dealertai dice discard hu hutsumo info infoall manymelds peek peekopen peektsumo pong reveal revealguest revealspec settle sticker streak tenpai voice windsettle game big2').split(' ');
var VIEWS = { // 沒有 demo 的畫面：自己開
  'x-大廳麻將': 'hall(1);C("btn-enter-mahjong")', 'x-大廳白癡': 'hall(1);C("btn-enter-idiot2")', 'x-大廳選單': 'hall(1);C("btn-hall-menu")',
  'x-單人麻將': 'solo()', 'x-單人選單': 'solo();C("btn-game-menu")', 'x-單人聊天': 'solo();C("btn-menu-chat")', 'x-下樓梯': 'hall(1);C("btn-enter-stairs")', 'x-暗棋選單': 'hall(1);C("btn-enter-banqi")', 'x-暗棋': 'hall(1);C("btn-enter-banqi");__T.press("solo")', 'x-大老二單人': 'hall(1);C("btn-enter-big2");C("btn-hall-big2-single")',
  'x-砰砰首頁': 'hall(1);C("btn-enter-bang")', 'x-砰砰選單': 'hall(1);C("btn-enter-bang");C("bg-btn-start");C("bg-btn-menu")', 'x-砰砰玩': 'hall(1);C("btn-enter-bang");C("bg-btn-start")',
  'x-離開確認': 'solo();U("leave-confirm-overlay")', 'x-回大廳確認': 'solo();U("home-confirm-overlay")', 'x-轉向': 'solo();U("orientation-overlay")'
};
['photo', 'rules', 'install', 'test', 'layout-test', 'voice-check', 'kick', 'single-setup', 'st-board', 'lb-promo'].forEach(function (n) { VIEWS['x-窗' + n] = 'hall(1);U("' + n + '-overlay")'; });
var NAMES = DEMOS.concat(Object.keys(VIEWS)).filter(function (n) { return n.indexOf(ONLY) === 0; }).filter(function (n, i) { return i % PART[1] === +PART[0]; });

function prep() { // 固定亂數、關動畫，兩邊才比得起來
  /* 每一頁自己一個假連線，互相看不到 */
  var bus = null; window.EventSource = function () { var s = this; bus = s; s.close = function () { bus = null; }; setTimeout(function () { s.onopen && s.onopen(); }, 50); };
  var rf = window.fetch.bind(window); window.fetch = function (u, o) { if (u !== '/pub') return rf(u, o); setTimeout(function () { if (bus) bus.onmessage({ data: o.body }); }, 5); return Promise.resolve(new Response('')); };
  var a = 7; Math.random = function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function dump() {
  var out = {}, W = innerWidth, H = innerHeight, bad = [];
  (function walk(e, p) {
    var i = 0; for (var c = e.firstElementChild; c; c = c.nextElementSibling) {
      i++; if (/^(SCRIPT|STYLE|LINK)$/.test(c.tagName)) continue; var cs = getComputedStyle(c); if (cs.display === 'none') continue;
      var k = p + '/' + (c.id ? '#' + c.id : c.tagName.toLowerCase() + ((c.getAttribute('class') || '').replace(/ ?old-has\d+/g, '').trim().split(/ +/).filter(Boolean).slice(0, 2).map(function (x) { return '.' + x; }).join('')) + '[' + i + ']');
      var q = c.getBoundingClientRect(); if (q.width && q.height && cs.visibility !== 'hidden') out[k] = [q.left, q.top, q.width, q.height].map(function (x) { return Math.round(x * 10) / 10; });
      if (c.namespaceURI !== 'http://www.w3.org/2000/svg') walk(c, k);
    }
  })(document.body, '');
  /* 平板：左右兩家的牌不能被桌邊切掉，也不能壓到棄牌 */
  var tb = document.querySelector('#table'), box = function (s) { return [].map.call(document.querySelectorAll(s), function (e) { return e.getBoundingClientRect(); }).filter(function (q) { return q.width; }); };
  if (tb && tb.offsetWidth && innerWidth > 700) { var t = tb.getBoundingClientRect(), pool = box('#field .pool .tile'); box('.side-opp .tile,.side-opp .tile-back').forEach(function (q) { if (q.left < t.left || q.right > t.right || q.bottom > t.bottom) bad.push('左右家的牌被桌邊切掉'); if (pool.some(function (p) { return p.left < q.right - 2 && p.right > q.left + 2 && p.top < q.bottom - 2 && p.bottom > q.top + 2; })) bad.push('左右家的牌壓到棄牌'); });
    box('#hand .tile').forEach(function (q) { if (q.left < 0 || q.right > W || q.bottom > H + 1) bad.push('手牌超出畫面'); }); }
  if (document.scrollingElement.scrollWidth > W + 1) bad.push('整頁可以左右捲動');
  return { bad: bad.filter(function (x, i) { return bad.indexOf(x) === i; }), rects: out, errs: (window.__errs || []).slice(), old: !!document.querySelector('link[href*="old-ipad"]') };
}
async function child(file) {
  var T = require('./banqi-online.js'), res = {}, jobs = [];
  SIZES.forEach(function (z) { NAMES.forEach(function (n) { jobs.push([n, z]); }); });
  await T.main(async function (phone) {
    await Promise.all(Array.from({ length: +process.env.SLOTS || 8 }, async function (_, slot) {
      await T.sleep(slot * 60);
      for (var j; (j = jobs.shift());) {
        var n = j[0], z = j[1], P = await phone(n, z[0], z[1], 1, true);
        await P.ev('0'); await P.pre('(' + prep + ')()');
        await P.go(VIEWS[n] ? '' : '?demo=' + n);
        if (VIEWS[n]) {
          await P.ev('window.C=function(i){document.getElementById(i).click()};window.U=function(i){document.getElementById(i).classList.remove("hidden")};window.hall=function(){};window.solo=function(){C("btn-enter-mahjong");C("btn-hall-single");C("btn-single-start")};__T.enter("媽媽");0');
          await T.until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
          if (/^solo/.test(VIEWS[n])) { await P.ev('solo()'); await T.until(function () { return P.ev('__mjPerf.state.screen==="game"'); }, 9000); }
          var r = await P.ev(VIEWS[n].replace('solo()', '0') + ';0'); if (r && r.err) console.log('  ✗ ' + n + ' 開不起來：' + r.err);
        }
        await T.sleep(1100);
        await P.ev('(function(){var s=document.createElement("style");s.textContent="*,*::before,*::after{animation:none!important;transition:none!important}";document.head.appendChild(s);[].forEach.call(document.querySelectorAll(".tile-sprite"),function(e){e.className="tile-sprite"});window.dispatchEvent(new Event("resize"))})()');
        await T.sleep(450);
        res[n + ' ' + z.join('×')] = await P.ev('(' + dump + ')()'); await P.shot(n + '-' + z.join('x') + (process.env.OLD ? '-old' : '-new')); await P.close();
      }
    }));
  });
  fs.writeFileSync(file, JSON.stringify(res));
}
if (process.env.OI_FILE) child(process.env.OI_FILE).then(function () { process.exit(0); }, function (e) { console.error(e); process.exit(1); });
else (async function () {
  var fl = ['new', 'old'].map(function (k) { return path.join(os.tmpdir(), 'oi-' + k + '-' + process.pid + '.json'); });
  await Promise.all(fl.map(function (f, i) { return new Promise(function (go) { var e = Object.assign({}, process.env, { OI_FILE: f }); delete e.OLD; if (process.env.BASE) { if (!i) e.MJ_ROOT = process.env.BASE; } else if (i) e.OLD = '1'; cp.spawn(process.execPath, [__filename, ONLY], { env: e, stdio: 'inherit' }).on('exit', go); }); }));
  var A = JSON.parse(fs.readFileSync(fl[0])), B = JSON.parse(fs.readFileSync(fl[1])), bad = 0, n = 0, TOL = +process.env.TOL || 2.5; fl.forEach(function (f) { fs.unlinkSync(f); });
  Object.keys(A).forEach(function (k) {
    var a = A[k], b = B[k], d = []; n++;
    if (!a.rects || !b || !b.rects) { bad++; console.log('  ✗ ' + k + ' 沒有結果 ' + JSON.stringify([a && a.err, b && b.err])); return; }
    if (a.old || (!b.old && !process.env.BASE)) d.push('樣式載錯');
    (a.bad || []).concat(b.bad || []).forEach(function (e) { d.push(e); });
    a.errs.concat(b.errs).forEach(function (e) { d.push('錯誤 ' + e); });
    Object.keys(a.rects).forEach(function (p) { if (/plate-overlay|#toast/.test(p)) return; /* 幾秒就消失的泡泡，時間差一點就不同 */ var x = a.rects[p], y = b.rects[p]; if (!y) { if (!/^x-暗棋 /.test(k)) d.push('少了 ' + p); } // 暗棋電腦走哪一步不固定
      else if (x.some(function (v, i) { return Math.abs(v - y[i]) > TOL; })) d.push(p.split('/').slice(-2).join('/') + ' ' + x + ' → ' + y); });
    if (d.length) { bad++; console.log('  ✗ ' + k + '：' + d.length + ' 處不同（共 ' + Object.keys(a.rects).length + '）\n      ' + d.slice(0, +process.env.MORE || 3).join('\n      ')); }
  });
  console.log(n + ' 個畫面，' + (bad ? bad + ' 個不同 ✗' : (process.env.BASE ? '跟舊版完全一致 ✔' : '舊 iPad 與新瀏覽器完全一致 ✔'))); process.exit(bad ? 1 : 0);
})();
