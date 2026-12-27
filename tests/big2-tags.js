#!/usr/bin/env node
/* 大老二、白癡大老二「房主」「代打」牌子的版面檢查：在頭像正下方，不蓋頭像、名牌、牌、按鈕，座位也不會變高壓到桌上的牌。
   用法：node tests/big2-tags.js [0～5]   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad */
'use strict';
var T = require('./banqi-online.js'), PART = process.argv[2], bad = 0;
var SIZES = [[320, 454], [374, 643], [374, 765], [430, 739], [430, 880], [342, 573], [326, 481], [852, 345], [741, 300], [667, 331], [932, 380], [810, 374], [768, 954], [1024, 698], [1180, 750], [374, 810], [393, 659], [360, 560]];
/* k 房主坐哪、off 誰在代打、pass 誰剛喊過、talk 誰在說話、spec 有人觀戰 */
var TAGS = [{ n: '沒牌子' }, { n: '房主是我', k: 0 }, { n: '房主右邊', k: 1 }, { n: '房主對面', k: 2 }, { n: '房主左邊', k: 3 }, { n: '房主我＋代打', k: 0, off: '0' }, { n: '房主右＋代打', k: 1, off: '1' }, { n: '房主對面＋代打', k: 2, off: '2' }, { n: '房主左＋代打', k: 3, off: '3' }, { n: '全部代打', k: 0, off: '0123' }];
function set(t, turn, busy) {
  var s = Big2._state, st = __mjPerf.state, g = s.game, B = window.__stairsBridge; B.ha0 = B.ha0 || B.hostAvatar; B.hostAvatar = t.k == null ? function (v) { return v; } : B.ha0;
  s.mode = 'guest'; s.phase = 'playing'; s.roomName = '阿公的房間'; s.statusMsg = ''; s.holdTimer = null; clearTimeout(s.aiTimer);
  var ids = [0, 1, 2, 3].map(function (i) { return i ? 'p' + i : st.clientId; }), D = Big2Engine.buildDeck(); s.seats = [0, 1, 2, 3].map(function (i) { return { clientId: ids[i], name: ['主人', '超級阿公', '媽媽', '爸爸'][i], avatar: ['handsome', 'liubei', 'zhangfei', 'guangong'][i], ai: false, connected: true, auto: (t.off || '').indexOf(i) >= 0, money: [100, -50, -1230, -20][i] }; });
  g.hands = [0, 1, 2, 3].map(function (i) { return D.slice(i * 13, i * 13 + 13); }); g.turn = turn; g.winner = -1; g.finished = false; g.lastTrick = null; g.firstPlay = false; var five = Big2Engine.classify([Big2Engine.cardId(3, 0), Big2Engine.cardId(4, 1), Big2Engine.cardId(5, 2), Big2Engine.cardId(6, 3), Big2Engine.cardId(7, 1)]); g.current = five; g.currentSeat = 0; var P = { pass: true }; g.history = busy ? [[{ cards: five.cards, label: '順子' }], [P], [P], [P]] : [[], [], [], []];
  s.specs = busy ? [1, 2, 3].map(function (i) { return { clientId: 's' + i, name: '觀戰' + i, avatar: 'cat', connected: true, watch: i % 4 }; }) : [];
  s.view = null; s.settle = null;
  s.mode = 'host'; Big2._refresh(); s.mode = 'guest'; s.view.hostId = t.k == null ? 'x' : ids[t.k]; s.active = true; Big2._render();
  if (busy) [].forEach.call(document.querySelectorAll('#big2 .b2-seat .b2-face'), function (e) { e.classList.add('speaking'); });
}
function look() {
  var r = function (e) { return e.getBoundingClientRect(); }, out = [], W = innerWidth, H = innerHeight, hit = function (a, b) { return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5; };
  var vis = function (e) { return r(e).width > 1 && r(e).height > 1; }, things = [].filter.call(document.querySelectorAll('#b2-game .b2-card,#b2-game .b2-back,#b2-game .b2-plate,#b2-game .b2-status,#b2-game .b2-pass,#b2-game .b2-watchers,#b2-game button,#b2-center .who,#big2 .b2-head button'), vis), n = 0, box = r(document.getElementById('b2-table'));
  [].forEach.call(document.querySelectorAll('#b2-game .host-av'), function (h) {
    var a = r(h.querySelector('.avatar')), last = a.bottom || 0, who = (h.closest('.b2-seat') || { id: '我' }).id; if (a.width && a.width < 18) out.push(who + ' 頭像太小');
    [].forEach.call(h.querySelectorAll('.host-tag'), function (t) { n++; var q = r(t), w = who + ' ' + t.textContent, c = h.closest('.b2-seat') ? box : { left: 0, top: 0, right: W, bottom: H }; if (q.top < last - 0.6) out.push(w + ' 蓋到上面'); last = q.bottom; if (q.left < c.left || q.right > c.right || q.top < c.top || q.bottom > c.bottom) out.push(w + ' 出格'); if (q.height < 12.5) out.push(w + ' 太小');
      things.forEach(function (e) { if (hit(q, r(e))) out.push(w + ' 碰到 ' + (e.id || e.className).slice(0, 24)); }); var p = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); if (!p || p.id !== 'b2-center' && (!h.contains(p) || !p.closest('.host-tag'))) out.push(w + ' 被蓋住 ' + ((p || {}).className || (p || {}).id)); });
  });
  var hits = 0, seats = [].filter.call(document.querySelectorAll('.b2-seat .avatar.b2-face,.b2-seat .b2-plate,.b2-seat .b2-back,.b2-seat .b2-pass'), vis), mid = [].filter.call(document.querySelectorAll('#b2-center .b2-card,#b2-center .who'), vis), clash = [];
  seats.forEach(function (a) { mid.forEach(function (b) { if (hit(r(a), r(b))) { hits++; clash.push(a.className.slice(0, 16) + '×' + b.className.slice(0, 16)); } }); if (r(a).bottom > box.bottom + 1 || r(a).top < box.top - 12) { hits++; clash.push(a.className.slice(0, 16) + ' 出桌'); } });
  /* 極小的螢幕（320×454）桌上的牌本來就蓋住對手，跟牌子無關：那裡只比有沒有更糟 */
  var tiny = W < H && H < 520; if (tiny) out = out.filter(function (x) { return x.indexOf('b2-seat') < 0; });
  return { tiny: tiny, out: out.filter(function (x, i) { return out.indexOf(x) === i; }), n: n, hits: hits, clash: clash.filter(function (x, i) { return clash.indexOf(x) === i; }), me: Math.round(r(document.getElementById('b2-me-row')).height), hand: Math.round(r(document.getElementById('b2-hand')).top) };
}
T.main(async function (mk) {
  for (var k = 0; k < SIZES.length; k++) { if (PART != null && k % 6 !== Number(PART)) continue; var s = SIZES[k]; for (var idiot of [0, 1]) {
    var P = await mk('x', s[0], s[1], 1, true), out = [], base; await P.go('?demo=' + (idiot ? 'big2-idiot' : 'big2-open')); await T.until(function () { return P.ev('!!(window.Big2&&Big2._state.view)'); }, 6000);
    for (var turn of [0, 1, 2, 3]) for (var busy of [0, 1]) for (var t of TAGS) {
      var e = await P.ev('(' + set + ')(' + JSON.stringify(t) + ',' + turn + ',' + busy + ')'); await T.sleep(25); var x = await P.ev('(' + look + ')()'), l; if (e && e.err || x.err) l = [e, x]; else { if (t.k == null) base = x; l = x.out.slice(); var want = t.k == null ? 0 : 1 + (t.off || '').length; if (x.n !== want) l.push('牌子 ' + x.n + ' 應該 ' + want); if (!x.tiny && x.hits > base.hits) l.push('座位多碰到 ' + x.clash.join()); if (x.me !== base.me || x.hand !== base.hand) l.push('版面跳動'); }
      if (l.length) out.push([(busy ? '忙' : '') + '輪' + turn, t.n, l.slice(0, 5)]); if (busy && (turn === 1 || turn === 0)) await P.shot('b2' + s.join('x') + (idiot ? 'i-' : '-') + t.n + '-' + turn);
    }
    if (out.length) bad++; console.log((out.length ? '  ✗ ' : '  ✓ ') + s.join('×') + (idiot ? ' 白癡大老二' : ' 大老二') + (out.length ? ' ' + out.length + ' — ' + JSON.stringify(out.slice(0, Number(process.env.MORE) || 5)) : '')); await P.close();
  } }
}).then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }).catch(function (e) { console.error(e); process.exit(1); });
