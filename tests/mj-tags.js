#!/usr/bin/env node
/* 麻將「房主」「代打」牌子的版面檢查：在頭像正下方，不蓋頭像、名牌、牌、按鈕，也不會把別的東西擠出牌桌。
   用法：node tests/mj-tags.js [0～9（各種螢幕分十份）]   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad */
'use strict';
var T = require('./banqi-online.js'), PART = process.argv[2], bad = 0;
var SIZES = [[393, 659], [374, 700], [342, 573], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1180, 750], [374, 810], [320, 454], [430, 739], [374, 643], [430, 880], [374, 765], [932, 380], [810, 374]];
var DEMOS = ['layout45portrait', 'layout45many', 'layout54pools20'];
/* 牌子：k 房主坐哪、off 誰在代打。最擠的是四個人都兩個牌子（both） */
var TAGS = [{ n: '沒牌子' }, { n: '房主是我', k: 0 }, { n: '房主左邊', k: 3 }, { n: '房主對面', k: 2 }, { n: '房主右邊', k: 1 }, { n: '房主我＋代打', k: 0, off: '0' }, { n: '房主左＋代打', k: 3, off: '3' }, { n: '房主對面＋代打', k: 2, off: '2' }, { n: '房主右＋代打', k: 1, off: '1' }, { n: '全部代打', k: 0, off: '0123' }];
function look() { // 在瀏覽器裡量
  var r = function (e) { return e.getBoundingClientRect(); }, out = [], clip = [], T = r(document.getElementById('table')), W = innerWidth, H = innerHeight, hit = function (a, b) { return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5; };
  var things = [].filter.call(document.querySelectorAll('#game .tile,#game .tile-back,#game .nameplate,#btn-game-menu,#btn-float-chat,#voice-bar-game>*,#status-line,#center-badge,#action-bar button,#btn-autodraw'), function (e) { return r(e).width > 1 && r(e).height > 1 && getComputedStyle(e).visibility !== 'hidden'; });
  var tn = 0; [].forEach.call(document.querySelectorAll('#game .host-av'), function (h) {
    var seat = h.querySelector('.avatar-wrap').dataset.seat, a = r(h.querySelector('.avatar')), last = a.height ? a.bottom : 0, box = h.closest('#table') ? T : { left: 0, top: 0, right: W, bottom: H }; if (a.width && a.width < 18) out.push(seat + ' 頭像太小 ' + Math.round(a.width));
    [].forEach.call(h.querySelectorAll('.host-tag'), function (t) {
      tn++; var q = r(t), w = seat + ' ' + t.textContent; if (q.height < (H <= 490 ? 12.5 : 15)) out.push(w + ' 太小'); if (q.top < last - 0.6) out.push(w + ' 蓋到上面'); last = q.bottom; if (q.left < box.left - 1 || q.right > box.right + 1 || q.top < box.top || q.bottom > box.bottom + 1) out.push(w + ' 出格');
      things.forEach(function (e) { if (hit(q, r(e))) out.push(w + ' 碰到 ' + (e.id || e.className || e.tagName).slice(0, 22)); });
      var p = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2), p2 = document.elementFromPoint(q.left + q.width / 2, q.bottom - 2); var no = [p, p2].filter(function (e) { return !(e && e.closest('.host-tag') && h.contains(e)); }); if (no.length) out.push(w + ' 被蓋住 ' + (no[0] || {}).className);
    });
  });
  things.forEach(function (e, i) { var q = r(e), p = e.closest('.side-opp,.opp-bar,#own-bar'); if (!p) return; var b = p.id === 'own-bar' ? { right: W, bottom: H } : r(p), y = Math.round(Math.max(0, q.bottom - (p.id === 'own-bar' ? H : p.id === 'opp-top' ? b.bottom : T.bottom - 4))); if (y > 1) clip.push([p.id, (e.className || e.id).split(' ')[0], y]); });
  var hand = document.querySelector('#hand .tile'), bk = [].filter.call(document.querySelectorAll('#game .side-opp .meld,#game .side-opp .nameplate'), function (e) { return r(e).height > 1; }).length;
  return { out: out.filter(function (x, i) { return out.indexOf(x) === i; }), clip: clip, n: tn, hand: hand ? Math.round(r(hand).width) : 0, table: Math.round(T.height), field: Math.round(r(document.getElementById('field')).height), blocks: bk };
}
async function size(mk, s) {
  for (var d of DEMOS) {
    var P = await mk('x', s[0], s[1], 1, true), base = null, out = []; await P.go('?demo=' + d); await T.until(function () { return P.ev('!!(__mjPerf.state.view&&__mjPerf.state.game)'); }, 6000);
    for (var turn of [1, 0]) for (var t of TAGS) {
      await P.ev('(function(){var s=__mjPerf.state,g=s.game,k=' + (t.k || 0) + ',off=' + JSON.stringify(t.off || '') + ';s.mode="host";var B=window.__stairsBridge;B.ha0=B.ha0||B.hostAvatar;B.hostAvatar=' + (t.k == null ? 'function(v){return v}' : 'B.ha0') + ';s.inMatch=true;s.gameSeatOfIdentity=[0,1,2,3];s.gameSeatOfIdentity[0]=k;s.gameSeatOfIdentity[k]=0;s.identityOfGameSeat=s.gameSeatOfIdentity.slice();g.phase="discard";g.current=' + (turn ? 0 : 'k||1') + ';g.players.forEach(function(p,i){p.isAI=false;p.connected=true;p.autoplay=off.indexOf(String(i))>=0});s.myAutoplay=false;s.view=g.viewFor(0);s.selectedTileIdx=-1;document.getElementById("chat-panel").classList.remove("open");__mjPerf.render()})()');
      await T.sleep(110); var x = await P.ev('(' + look + ')()'), l = []; if (x.err) l.push(x.err); else { if (t.k == null) base = x; l = x.out;
        x.clip.forEach(function (c) { var b = base.clip.filter(function (y) { return y[0] === c[0] && y[1] === c[1]; }).reduce(function (m, y) { return Math.max(m, y[2]); }, 0); if (c[2] > b + 1) l.push(c[0] + ' 的 ' + c[1] + ' 被擠出去 ' + c[2] + '（原本 ' + b + '）'); });
        var want = t.k == null ? 0 : 1 + (t.off || '').length; if (x.n !== want) l.push('牌子數量 ' + x.n + '，應該 ' + want); if (x.hand < base.hand - 1) l.push('手牌變小 ' + base.hand + '→' + x.hand); if (x.field < base.field - 24) l.push('牌桌中間變矮 ' + base.field + '→' + x.field); }
      if (l.length) out.push([turn ? '輪我' : '輪他', t.n, l.filter(function (y, i) { return l.indexOf(y) === i; }).slice(0, 5)]); if (turn || t.off) await P.shot('mj' + s.join('x') + '-' + d + '-' + t.n + (turn ? '' : '-他'));
    }
    if (out.length) bad++; console.log((out.length ? '  ✗ ' : '  ✓ ') + s.join('×') + ' ' + d + (out.length ? ' — ' + JSON.stringify(out.slice(0, Number(process.env.MORE) || 4)) : '')); await P.close();
  }
}
T.main(async function (mk) { for (var k = 0; k < SIZES.length; k++) if (PART == null || k % 10 === Number(PART)) await size(mk, SIZES[k]); })
  .then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
