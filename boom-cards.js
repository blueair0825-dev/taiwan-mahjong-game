/* 爆炸貓 boom-cards.js — 把牌拼起來。圖在 boom-art.js（用 tools/make-boom-art.js 從原圖產生）；沒有圖的牌用這裡簡單畫的代替。
   代號：bomb 爆炸貓、defuse 拆除、attack 攻擊、skip 跳過、favor 恩惠、shuffle 洗混、future 預見未來、nope 休想、
   cat1 瓜貓、cat2 塔可貓、cat3 毛茸茸馬鈴薯貓、cat4 鬍子貓、cat5 口吐彩虹貓、back 牌背 */
(function () {
  'use strict';
  var PICS = window.BoomArt || {};
  /* [底色, 符號]；貓咪多一個毛色 */
  var LOOK = { bomb: ['#2b2b33', '💣'], defuse: ['#2e9e4f', '✂️'], attack: ['#e8641b', '⚔️'], skip: ['#2478c8', '⏭️'], favor: ['#6b5b4b', '🙏'], shuffle: ['#8a5a2b', '🔀'], future: ['#c23b8f', '🔮'], nope: ['#c62020', '✋'],
    cat1: ['#ffd9d9', '🍉', '#f08a8a'], cat2: ['#fff0b8', '🌮', '#e9b23a'], cat3: ['#e3e8f5', '🥔', '#93a3c9'], cat4: ['#ece6dd', '🧔', '#6d6a72'], cat5: ['#d9f2d6', '🌈', '#63b36a'] };
  function cat(fur, mad) { // 一顆簡單的貓頭
    return '<path d="M20 44 L17 14 L38 27 Q50 22 62 27 L83 14 L80 44 Q88 60 76 74 Q50 92 24 74 Q12 60 20 44Z" fill="' + fur + '" stroke="#2a1a12" stroke-width="3" stroke-linejoin="round"/>' +
      '<circle cx="37" cy="50" r="9" fill="#fff" stroke="#2a1a12" stroke-width="2"/><circle cx="63" cy="50" r="9" fill="#fff" stroke="#2a1a12" stroke-width="2"/><circle cx="39" cy="51" r="4" fill="#2a1a12"/><circle cx="61" cy="51" r="4" fill="#2a1a12"/>' +
      (mad ? '<path d="M26 37 L45 43 M74 37 L55 43" stroke="#2a1a12" stroke-width="4" stroke-linecap="round"/>' : '') +
      '<path d="M46 62 L54 62 L50 67Z" fill="#e0607a"/><path d="M50 67 Q44 76 38 70 M50 67 Q56 76 62 70 M8 58 L24 61 M8 70 L24 67 M92 58 L76 61 M92 70 L76 67" fill="none" stroke="#2a1a12" stroke-width="2.5" stroke-linecap="round"/>';
  }
  function draw(k) {
    var l = LOOK[k], sym = function (x, y, s) { return '<text x="' + x + '" y="' + y + '" font-size="' + s + '" text-anchor="middle">' + l[1] + '</text>'; };
    if (k === 'back') return '<svg viewBox="0 0 100 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="100" height="120" fill="#b3261e"/><rect x="7" y="7" width="86" height="106" rx="8" fill="none" stroke="#ffd75e" stroke-width="3"/><g transform="translate(10 18) scale(.8)">' + cat('#2b2b33', true) + '</g></svg>';
    return '<svg viewBox="0 0 100 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="100" height="120" fill="' + l[0] + '"/>' + (k === 'bomb' ? '<g transform="translate(0 2)">' + cat('#6b6b78', true) + '</g>' + sym(50, 110, 34) : l[2] ? cat(l[2]) + sym(50, 110, 30) : '<circle cx="50" cy="60" r="42" fill="#fff" opacity=".9"/>' + sym(50, 80, 56)) + '</svg>';
  }
  function art(k) { return PICS[k] ? '<img src="' + PICS[k] + '" alt="" draggable="false">' : draw(k); }
  /* 整張牌；more 是手上有幾張一樣的 */
  function card(k, cls, more) {
    var name = k === 'back' ? '' : window.BoomEngine.CARDS[k][0];
    return '<span class="bm-card ' + (cls || '') + '" data-c="' + k + '"><span class="bm-art">' + art(k) + '</span>' + (name ? '<b' + (name.length > 6 ? ' class="two"' : name.length > 4 ? ' class="long"' : '') + '>' + name.replace('毛茸茸', '毛茸茸<br>') + '</b>' : '') + (more > 1 ? '<i>×' + more + '</i>' : '') + '</span>';
  }
  window.BoomCards = { PICS: PICS, card: card, art: art };
})();
