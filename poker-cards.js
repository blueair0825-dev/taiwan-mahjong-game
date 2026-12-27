/* 撲克牌牌面 poker-cards.js — 遊戲館的撲克牌遊戲共用。圖是維基共享資源的英式標準牌面（Dmitry Fomin，CC0），用 tools/make-cards.js 產生。
   cards/s01.webp 桌上的小牌（角落數字放大）、cards/big-s01.webp 咪牌用的大牌。s h d c＝♠♥♦♣，01＝A、13＝K。
   換圖時 ART 加 1，sw.js 的 CARD_CACHE 也要換名字。 */
(function () {
  'use strict';
  var ART = 1, kept = {}, small = false, large = false;
  function url(file, big) { return 'cards/' + (big ? 'big-' : '') + file + '.webp?v=' + ART; }
  function img(file, big) { var k = url(file, big); if (!kept[k]) { kept[k] = new Image(); kept[k].decoding = 'async'; kept[k].src = k; } return kept[k]; } // 留著，重畫時才不會閃
  function ready(im) { return im.complete && im.naturalWidth > 0; }
  /* 先抓全部小牌，再慢慢抓大牌：全部都抓，所以看不出誰拿到哪一張 */
  function preload(big) {
    var list = [];
    [false, true].forEach(function (b) { if (b ? !big || large : small) return; if (b) large = true; else small = true; 'shdc'.split('').forEach(function (s) { for (var i = 1; i < 14; i++) list.push([s + ('0' + i).slice(-2), b]); }); });
    var at = 0; function next() { if (at >= list.length) return; var x = list[at++], im = img(x[0], x[1]); if (ready(im)) next(); else { im.onload = next; im.onerror = function () { delete kept[url(x[0], x[1])]; setTimeout(next, 300); }; } }
    next(); next(); next(); next();
  }
  /* 小牌：圖蓋在字上面，圖還沒到或沒網路時看得到字 */
  function html(c, cls) { img(c.file); return '<span class="pk-card' + (c.red ? ' red' : '') + (cls ? ' ' + cls : '') + '" role="img" aria-label="' + c.suit + c.label + '"><b>' + c.label + '</b><i>' + c.suit + '</i><img src="' + url(c.file) + '" alt="" draggable="false" onerror="this.style.display=\'none\'"></span>'; }
  /* 大老二：蓋在原本的字上面的一層圖（字留著當備用）。label＝A 2…K，suit＝♠♥♦♣ */
  var SUIT = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' }, HIGH = { A: 1, J: 11, Q: 12, K: 13 };
  function face(label, suit) { var f = SUIT[suit] + ('0' + (HIGH[label] || label)).slice(-2); img(f); return '<img class="pk-face" src="' + url(f) + '" alt="" decoding="sync" draggable="false" onerror="this.style.display=\'none\'">'; }
  /* 開遊戲館一陣子後，在背景把牌面一張張存起來：平常沒網路的 iPad 也有圖。存齊一次就不再抓 */
  var GOT = 'catmj-cards-got';
  function keep() {
    try { if (localStorage.getItem(GOT) === String(ART)) return; } catch (e) { return; }
    if (!window.fetch || !navigator.serviceWorker || !navigator.serviceWorker.controller || navigator.onLine === false) return;
    var list = []; [false, true].forEach(function (b) { 'shdc'.split('').forEach(function (s) { for (var i = 1; i < 14; i++) list.push(url(s + ('0' + i).slice(-2), b)); }); });
    (function next() { if (!list.length) { try { localStorage.setItem(GOT, String(ART)); } catch (e) {} return; } fetch(list.shift()).then(function (r) { if (r.ok) setTimeout(next, 120); }, function () {}); })(); // 中間失敗就算了，下次開再抓
  }
  setTimeout(keep, 20000);
  window.PokerCards = { url: url, img: img, ready: ready, preload: preload, html: html, face: face };
})();
