/* 排行榜：12 款遊戲 × 各種螢幕，長名字、大分數都放得下；頭銜說明、計分說明內容正確。
   用法：node tests/board-view.js [0～3（哪一組螢幕，沒寫就全部）]   SHOTS=資料夾 會存截圖；OLD=1 用舊 iPad 的樣式。連線是本機假的，碰不到家人的榜。 */
'use strict';
var T = require('./banqi-online.js'), until = T.until, sleep = T.sleep, bad = 0;
var GROUPS = [[[393, 659], [390, 760], [374, 648]], [[339, 660], [342, 573], [320, 568]], [[852, 345], [640, 345], [568, 320]], [[768, 954], [1024, 698]]];
var GAMES = ['mahjong', 'big2', 'idiot2', 'stairs', 'sketch', 'draw', 'bluff', 'boom', 'spy', 'avalon', 'richman', 'camel'], TITLED = ['mahjong', 'big2', 'idiot2', 'camel'];
function ok(v, name, more) { if (!v) bad++; console.log((v ? '  ✓ ' : '  ✗ ') + name + (v ? '' : ' — ' + JSON.stringify(more))); return v; }
/* 在網頁裡執行：放假成績 */
function seed() {
  var names = ['累低卡卡', '吃不到也要GOGO', '測試的我', '啊哈哈哈哈哈', '阿純', '十個字的名字長長的', '媽媽', '小羊', '隆隆'], M = {}, n = 0;
  function put(game, type, diff, name, win, small, big) {
    [[1, win], [4, small], [2, big]].forEach(function (x) { for (var i = 0; i < x[1]; i++) { var rest = [1, 2, 3, 4].filter(function (r) { return r !== x[0]; }); M['t' + (n++)] = { ts: 1e12 + n, game: game, type: type, difficulty: diff, players: [{ name: name, human: true, avatar: 'cat', money: x[0] === 1 ? 50 : -50, points: x[0] === 1 ? 15 : -8, rank: x[0], champHits: 2, loserHits: 1, coins: 30 }].concat(rest.map(function (r, j) { return { name: '電腦' + j, human: false, money: 0, points: 0, rank: r }; })) }; } });
  }
  ['mahjong', 'big2', 'idiot2', 'camel'].forEach(function (g) { ['human', 'solo'].forEach(function (t) { names.forEach(function (x, i) { put(g, t, g === 'mahjong' || g === 'camel' ? 'hard' : null, x, [112, 53, 21, 14, 9, 6, 3, 1, 0][i], [67, 20, 7, 5, 3, 2, 1, 1, 0][i], [100, 31, 5, 9, 2, 3, 0, 0, 2][i]); }); }); });
  window.MJLeaderboard.demoSeed(M, Date.now(), { game: 'big2', type: 'solo', difficulty: 'hard', person: null, speed: 'fast' });
  var rows = names.map(function (x, i) { return { rank: i + 1, name: x, avatar: 'cat', games: 138 - i, wins: 99 - i, good: 45, evil: 38, hid: 12, hits: 127, points: 1288 - i, pts: 1288 - i, spies: 36, spyWins: 21, bluffs: 152, defused: 118, nopes: 127, tries: 9, got: 7, asked: 9, fun: 18, avgRank: 2.4, floor: 128 - i, ts: Date.now(), type: 'human', speed: 'fast', mates: [{ name: '吃不到也要GOGO' }, { name: '累低卡卡' }, { name: '阿純' }] }; });
  ['AvalonEngine', 'SpyEngine', 'BluffEngine', 'BoomEngine', 'DrawEngine', 'SketchEngine', 'SketchGame', 'RichmanEngine', 'StairsEngine'].forEach(function (e) { if (window[e] && window[e].standings) window[e].standings = function () { return rows; }; });
  document.getElementById('btn-hall-leaderboard').click(); return n;
}
/* 在網頁裡執行：量目前這個榜 */
function look() {
  var o = [], W = innerWidth, H = innerHeight, $ = function (q) { return document.querySelector('#lb-overlay ' + q); }, all = function (q) { return [].slice.call(document.querySelectorAll('#lb-overlay ' + q)).filter(function (e) { return e.offsetWidth; }); }, r = function (e) { return e.getBoundingClientRect(); };
  var card = r($('.lb-card')), list = r($('.lb-list')), rows = all('.lb-row'), seen = 0;
  if (card.left < 0 || card.top < 0 || card.right > W + 1 || card.bottom > H + 1) o.push('卡片超出');
  all('button:not(.lb-row)').forEach(function (b) { var q = r(b); if (b.scrollWidth > b.clientWidth + 1 || q.left < card.left || q.right > card.right || q.bottom > card.bottom || q.height < 33) o.push('按鈕 ' + b.textContent + ' ' + [b.scrollWidth, b.clientWidth, Math.round(q.height)]); });
  var bt = r($('.lb-info-btn')); all('.lb-tabs button,.lb-filters button,.lb-back,#lb-title').forEach(function (b) { var q = r(b); if (q.left < bt.right && q.right > bt.left && q.top < bt.bottom && q.bottom > bt.top && !(b.id === 'lb-title' && b.scrollWidth <= bt.left - q.left)) o.push('蓋到 ' + b.textContent); });
  if ($('.lb-list').scrollWidth > $('.lb-list').clientWidth + 1) o.push('名單可以左右捲');
  rows.forEach(function (w) {
    var q = r(w); if (q.bottom <= list.bottom + 1) seen++;
    var nm = w.querySelector('.lb-name'); if (nm.scrollWidth > nm.clientWidth + 1 && nm.textContent.length < 10 && !/字的名字/.test(nm.textContent)) o.push('名字切到 ' + nm.textContent);
    var wl = r(w.querySelector('.lb-wl,.lb-line2 .lb-badge')), ct = w.querySelector('.lb-cnt'), g = w.querySelector('.lb-gap'), p = w.querySelector('.lb-pts');
    if (g && (r(g).left < wl.right + 1 || r(g).right > q.right - 3)) o.push('擠在一起 ' + w.textContent);
    if (ct && (r(ct.lastChild).right > q.right - 6 || !/^贏\d+小\d+中\d+大\d+$/.test(ct.textContent))) o.push('小中大 ' + ct.textContent);
    if (p && (r(p).right > q.right - 2 || wl.right > r(p).left + 1)) o.push('分數擠到 ' + w.textContent);
    [].forEach.call(w.querySelectorAll('span,b'), function (e) { var z = r(e); if (z.width && (z.bottom > q.bottom + 1 || z.top < q.top - 1)) o.push('超出那一列 ' + e.textContent); });
  });
  return { bad: o.slice(0, 4), cnt: all('.lb-cnt').length, rows: rows.length, seen: seen, h: rows[0] && Math.round(r(rows[0]).height), btn: $('.lb-info-btn').textContent };
}
/* 在網頁裡執行：打開說明來量，再關掉 */
function info() {
  document.querySelector('#lb-overlay .lb-info-btn').click(); var ov = document.getElementById('lb-info-overlay'), c = ov.querySelector('.lb-info'), q = c.getBoundingClientRect(), me = ov.querySelector('li.me'), ok = document.getElementById('lb-info-ok').getBoundingClientRect();
  var x = { open: !!c.offsetWidth, scroll: c.scrollHeight - c.clientHeight, out: q.top < 0 || q.bottom > innerHeight + 1 || q.left < 0 || q.right > innerWidth + 1, side: c.scrollWidth > c.clientWidth + 1, tiers: ov.querySelectorAll('li').length, me: me && me.textContent, text: c.textContent, on: document.elementFromPoint(ok.left + 20, Math.min(innerHeight - 15, ok.top + 10)) === document.getElementById('lb-info-ok') };
  return x;
}
async function group(mk, gi) {
  var P = await mk('測試的我', 390, 760, 1, true); await P.go(); await P.ev('__T.enter("測試的我")'); await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000);
  await P.ev('(' + seed + ')()'); await sleep(300);
  for (var z of GROUPS[gi]) {
    await P.size(z[0], z[1]); await sleep(250); var tag = z.join('×') + ' ', bads = [], seen = {}, wrong = [];
    for (var g of GAMES) for (var type of (TITLED.indexOf(g) >= 0 ? ['solo', 'human'] : [''])) {
      await P.ev('document.querySelector("#lb-overlay [data-lb-game=' + g + ']").click()'); if (type) await P.ev('document.querySelector("#lb-overlay [data-lb-type=' + type + ']").click()');
      var a = await P.ev('(' + look + ')()'); if (!a || a.err || a.bad.length || a.rows !== 9 || a.cnt !== (/big2|idiot2/.test(g) ? 9 : 0)) bads.push([g, type, a]); if (type !== 'human') seen[g] = a && a.seen;
      if (type !== 'human') await P.shot('bd-' + z.join('x') + '-' + g);
      var titled = TITLED.indexOf(g) >= 0, b = await P.ev('(' + info + ')()'); if (type !== 'human' && /^(big2|spy|camel)$/.test(g)) await P.shot('bd-' + z.join('x') + '-' + g + '-info');
      if (!b || b.err || !b.open || b.out || b.side || !b.on || (z[1] > 340 && b.scroll > 1) || b.tiers !== (titled ? 9 : 0) || titled !== /頭銜說明/.test(a.btn) || titled !== /你在這裡/.test(b.me || '')) wrong.push([g, type, b]);
      if (/big2|idiot2/.test(g) && !/贏 \+15・小頭 \+5・中頭 0・大頭 -10中途離開扣 10 分・點名字看戰績小中大＝當過幾次/.test(b.text)) wrong.push([g, '計分文字', b.text]); if (g === 'mahjong' && !/扣 2 分/.test(b.text)) wrong.push([g, b.text]);
      await P.ev('document.getElementById("lb-info-ok").click()'); if (!await P.ev('document.getElementById("lb-info-overlay").classList.contains("hidden")&&!document.getElementById("lb-overlay").classList.contains("hidden")')) wrong.push([g, '關不掉']);
    }
    ok(!bads.length, tag + '12 款都放得下，沒有切到、蓋到（看得到幾個人：' + GAMES.map(function (g) { return seen[g]; }).join('、') + '）', bads); ok(!wrong.length, tag + '頭銜說明、計分說明正確，關得掉', wrong);
  }
  await P.ev('document.querySelector("#lb-overlay [data-lb-game=big2]").click()'); await P.ev('document.querySelector("#lb-overlay .lb-row").click()'); ok(/累低卡卡的戰績/.test(await P.ev('document.getElementById("lb-title").textContent')), '點名字還是看得到戰績'); await P.shot('bd-person-' + gi);
  await P.ev('document.getElementById("lb-back").click()'); await P.ev('document.querySelector("#lb-overlay .lb-info-btn").click()'); await P.ev('document.getElementById("lb-info-overlay").click()'); ok(await P.ev('document.getElementById("lb-info-overlay").classList.contains("hidden")'), '點旁邊也關得掉說明');
  var er = await P.ev('JSON.stringify(window.__errs||[])'); ok(!er || er === '[]', '沒有程式錯誤', er);
}
T.main(async function (mk) { var w = process.argv[2], l = w === undefined ? [0, 1, 2, 3] : [Number(w)]; await Promise.all(l.map(function (i) { return group(mk, i); })); })
  .then(function () { console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0); }, function (e) { console.error(e); process.exit(1); });
