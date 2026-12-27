#!/usr/bin/env node
/* 大老二、白癡大老二的標準牌面：每張圖都對、有載入、手牌疊著時角落的數字和花色露得出來；沒有圖時看得到原本的字。
   用法：node tests/big2-cards.js [0～2]   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad */
'use strict';
var T = require('./banqi-online.js'), PART = process.argv[2], bad = 0;
var SIZES = [[430, 739], [374, 643], [320, 454], [430, 880], [374, 765], [342, 573], [852, 345], [741, 300], [667, 331], [932, 380], [768, 954], [1024, 698]];
function look(noArt) {
  var out = [], n = 0, r = function (e) { return e.getBoundingClientRect(); }, SU = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' }, HI = { A: 1, J: 11, Q: 12, K: 13 };
  [].forEach.call(document.querySelectorAll('#big2 .b2-card'), function (c) {
    if (!r(c).width) return; n++; var l = c.querySelector('.r').textContent, s = c.querySelector('.s').textContent, im = c.querySelector('.pk-face'), want = 'cards/' + SU[s] + ('0' + (HI[l] || l)).slice(-2) + '.webp';
    if (noArt) { if (im && r(im).width) out.push('壞掉的圖還蓋著字 ' + s + l); return; }
    if (!im || im.getAttribute('src').indexOf(want) !== 0) out.push('圖不對 ' + s + l); else if (!im.complete || !im.naturalWidth) out.push('圖沒出來 ' + s + l);
    else if (Math.abs(r(im).width - c.clientWidth) > 1 || Math.abs(r(im).height - c.clientHeight) > 1) out.push('圖沒貼滿 ' + s + l);
  });
  var h = [].slice.call(document.querySelectorAll('#b2-hand .b2-card')), min = 99, low = 999;
  h.forEach(function (a) { var q = r(a), f = a.clientWidth, x = q.left + f * 0.3, y = q.top + f * 0.42, p = document.elementFromPoint(x, y); if (!p || !a.contains(p) && p !== a) out.push('角落被蓋住 ' + a.querySelector('.r').textContent); });
  if (h.length !== 13) out.push('手牌 ' + h.length); return { out: out.filter(function (x, i) { return out.indexOf(x) === i; }).slice(0, 8), n: n };
}
T.main(async function (mk) {
  for (var k = 0; k < SIZES.length; k++) { if (PART != null && k % 3 !== Number(PART)) continue; var s = SIZES[k];
    for (var idiot of [0, 1]) for (var none of [0, 1]) {
      if (none && (idiot || k % 3)) continue; var P = await mk('x', s[0], s[1], 1, true); if (none) await P.pre('Object.defineProperty(HTMLImageElement.prototype,"src",{set:function(){},get:function(){return ""}});document.addEventListener("DOMContentLoaded",function(){var f=PokerCards.face;PokerCards.face=function(a,b){return f(a,b).replace("cards/","nocards/")}})');
      await P.go('?demo=' + (idiot ? 'big2-idiot' : 'big2-open')); await T.until(function () { return P.ev('!!(window.Big2&&Big2._state.view)'); }, 6000); var bads = [], seen = 0;
      for (var t = 0; t < 5; t++) { // 發不同的牌多看幾次
        await P.ev('(function(){var s=Big2._state,D=Big2Engine.buildDeck(),E=Big2Engine;s.drawing=false;s.game.hands=[0,1,2,3].map(function(i){return D.slice(i*13,i*13+13)});var f=E.classify([E.cardId(' + (3 + t) + ',0),E.cardId(' + (4 + t) + ',1),E.cardId(' + (5 + t) + ',2),E.cardId(' + (6 + t) + ',3),E.cardId(' + (7 + t) + ',1)]);s.game.current=f;s.game.currentSeat=1;clearTimeout(s.aiTimer);Big2._refresh();Big2._render()})();0'); await T.sleep(180); var x = await P.ev('(' + look + ')(' + !!none + ')'); if (x.out) { seen += x.n; bads = bads.concat(x.out); } else bads.push(x); }
      await P.shot('cards-' + s.join('x') + (idiot ? 'i' : '') + (none ? '-沒圖' : '')); if (seen < 65) bads.push('只看到 ' + seen + ' 張'); if (bads.length) bad++; console.log((bads.length ? '  ✗ ' : '  ✓ ') + s.join('×') + (idiot ? ' 白癡大老二' : ' 大老二') + (none ? '（沒有圖）' : '') + ' ' + seen + ' 張' + (bads.length ? ' — ' + JSON.stringify(bads.slice(0, 6)) : '')); await P.close();
    }
  }
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
