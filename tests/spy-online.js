#!/usr/bin/env node
/* 誰是臥底實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕講完、投票。
   用法：node tests/spy-online.js [all｜4～8（幾個人玩）｜guess（猜詞反敗、認定、斷線）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜words（自己寫題目）｜board（排行榜）｜view0～view3（各種螢幕）]
   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線和雲端都是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
var http = require('http'), DB = {}, down = false, fb = http.createServer(function (q, r) {
  var b = '', cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
  q.on('data', function (d) { b += d; }).on('end', function () {
    if (q.method === 'OPTIONS') { r.writeHead(200, cors); r.end(); return; } if (down) { r.writeHead(503, cors); r.end(); return; }
    var p = decodeURIComponent(q.url.split('?')[0]).replace(/^\/|\.json$/g, '').split('/'), o = DB, k;
    if (q.method === 'GET') { p.forEach(function (x) { o = o == null ? null : o[x]; }); r.writeHead(200, cors); r.end(JSON.stringify(o == null ? null : o)); return; }
    for (k = 0; k < p.length - 1; k++) o = o[p[k]] = o[p[k]] || {}; if (q.method === 'DELETE') delete o[p[k]]; else o[p[k]] = JSON.parse(b); r.writeHead(200, cors); r.end(b || 'null');
  });
});
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper(port) {
  var f0 = window.fetch; window.fetch = function (u, o) { return f0.call(window, String(u).replace(/^https:\/\/[^\/]*firebasedatabase\.app/, 'http://127.0.0.1:' + port), o); };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0; window.__leak = [];
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) {
      __pub.push([Date.now(), String(m).length]); var o = JSON.parse(m), S = SpyNet.state;
      if (o.game === 'spy' && S.g) { if (o.type === 'view' && o.v.g && o.v.g.phase !== 'over' && (S.g.words.some(function (w) { return JSON.stringify(o.v.g).indexOf('"' + w + '"') >= 0; }) || 'spy' in o.v.g || 'votes' in o.v.g)) __leak.push('公開畫面有答案');
        if (o.type === 'word') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || (o.r === S.game && o.w !== SpyEngine.word(S.g, i))) __leak.push('詞送錯人'); } }
      if (window.__loss && o.game === 'spy' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  window.D = {
    i: function () { var s = Spy.debug(), n = SpyNet.state, v = n.v || {}, t = function (e) { return vis($(e)) ? $(e).innerText.replace(/\s+/g, ' ') : ''; }; return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('sp-panel')) ? $('sp-panel').innerText : '', phase: n.phase, gp: v.phase, ply: v.ply, round: v.round, again: v.again, alive: v.alive, at: v.at, order: v.order, done: v.done, show: v.show, winner: v.winner, spy: v.spy, words: v.words, me: n.me, game: n.game, joined: n.joined, word: n.word, score: n.score, theme: n.theme,
      seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), act: t('sp-act'), foot: t('sp-foot'), mid: t('sp-mid'), card: t('sp-word'), guess: v.guess, wait: n.wait, host: n.hostId, errs: __errs.concat(__leak) }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#sp-panel [data-sp="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    seat: function (i) { var b = document.querySelector('[data-seat="' + i + '"]'); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    add: function (a, b) { $('sp-a').value = a; $('sp-b').value = b; document.querySelector('.sp-form button').click(); },
    guess: function (txt) { var i = $('sp-guess'); if (!i || !vis(i)) return false; i.value = txt; return D.click('sp-act'); },
    judge: function (ok) { var b = document.querySelector('[data-judge="' + ok + '"]'); if (!b || !vis(b) || b.disabled) return false; b.click(); return true; },
    /* 真的按按鈕：輪到就講完，投票投 to（不能投就投第一個能投的） */
    step: function (to) {
      var n = SpyNet.state, v = n.v; if (n.phase !== 'playing' || !v || vis($('sp-panel'))) return false; if (v.phase === 'talk') return v.order[v.at] === n.me && D.click('sp-act');
      if (v.phase === 'guess') return !window.__holdGuess && n.me === v.show.out && D.guess(n.word); // 一般流程：臥底猜自己的詞，猜錯結束
      if (v.phase === 'judge') return !window.__holdGuess && n.me >= 0 && n.me !== v.show.out && !v.guess.judgeDone[n.me] && D.judge(0);
      if (v.phase !== 'vote' || n.me < 0 || !v.alive[n.me] || v.done[n.me] || n.myVote != null) return false; var c = document.querySelectorAll('.sp-seat.can'); if (!c.length) return false; if (!D.seat(to)) c[Math.floor(Math.random() * c.length)].click(); return D.click('sp-act');
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], ids = ['sp-seats', 'sp-mid', 'sp-word', 'sp-foot', 'sp-act', 'sp-skip', 'sp-menu'].map($).filter(vis);
      if (vis($('sp-panel'))) { var card = document.querySelector('#sp-panel .st-card'); [].forEach.call(card.querySelectorAll('button,span,small,p,b,input'), function (e) { var q = r(e), c = r(card); if (q.width && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push('按鈕字太長 ' + e.textContent); }); [].forEach.call(card.querySelectorAll('.host-av'), function (h) { var k = r(h.querySelector('.host-tag')), n = h.parentNode.querySelector('span:not(.host-av):not(.avatar)'); if (k.top < r(h.querySelector('.avatar')).bottom - 0.5 || k.bottom > r(n).top + 1 && k.right > r(n).left + 1) bad.push('房間裡牌子蓋到頭像或名字'); }); return bad; }
      ids.forEach(function (e, i) { var q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(e.id + ' 超出畫面 ' + Math.round(q.bottom) + '/' + H); if (e.scrollWidth > e.clientWidth + 2 || ((e.id === 'sp-mid' || e.id === 'sp-word') && e.scrollHeight > e.clientHeight + 2)) bad.push(e.id + ' 內容放不下 ' + [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]);
        ids.slice(i + 1).forEach(function (o) { var p = r(o); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) bad.push(e.id + ' 蓋到 ' + o.id); }); });
      [].forEach.call(document.querySelectorAll('.sp-seat'), function (s) { var a = r(s); [].forEach.call(s.querySelectorAll('b,small,em,mark'), function (e) { var q = r(e); if (q.left < a.left - 1 || q.right > a.right + 1 || q.top < a.top - 1 || q.bottom > a.bottom + 1) bad.push('座位裡超出 ' + e.textContent); }); [].forEach.call(s.querySelectorAll('mark'), function (m, i, all) { var q = r(m), z = r(s); if (q.top < z.top || q.bottom > z.bottom || m.scrollHeight > m.clientHeight + 1 || i && q.top < r(all[i - 1]).bottom - 0.5) bad.push('兩個牌子放不下 ' + [q.top - z.top, z.bottom - q.bottom].map(Math.round)); }); var b = s.querySelector('b'), mk = s.querySelector('mark'), av = s.querySelector('.avatar'), em = s.querySelector('em'), hit = function (x, y) { x = r(x); y = r(y); return Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1; }; if (em && !vis(av) && hit(em, b)) bad.push('票數蓋到名字 ' + b.textContent); if (mk && (!vis(mk) || vis(av) && r(mk).top < r(av).bottom - 0.5 || hit(mk, b) || hit(mk, s.querySelector('small')) || em && (hit(em, mk) || hit(em, b)))) bad.push('牌子蓋到頭像、名字或票數'); if (r(b).width < 45 && b.scrollWidth > b.clientWidth + 1) bad.push('名字太窄 ' + b.textContent); });
      return bad;
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; await P.pre('(' + helper + ')(' + fb.address().port + ')'); await P.pre(STORM.inject);
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-spy").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
function when(ps, f, ms) { return until(async function () { var is = await infos(ps); return is.every(function (x) { return !x.err && f(x); }) && is; }, ms); }
async function room(ps) {
  await ps[0].do('press("rooms")'); await ps[0].do('press("create")');
  for (var k = 1; k < ps.length; k++) { await ps[k].do('press("rooms")'); await until(function () { return ps[k].do('press("join")'); }); await when([ps[0]], function (x) { return x.seats.length === k + 1; }); } return when(ps, function (x) { return x.joined && x.seats.length === ps.length; });
}
async function begin(ps) { for (var p of ps) if (await p.do('press("start")')) break; return when(ps, function (x) { return x.phase === 'playing' && !x.panel && x.word; }); }
/* 玩到 f 成立。to(is) 決定大家投誰；順便檢查每支手機一樣 */
async function play(ps, f, to, ms, wrong) {
  return until(async function () {
    var is = await infos(ps); if (await f(is)) return true; if (wrong) is.forEach(function (a) { is.forEach(function (b) { if (a.ply === b.ply && a.game === b.game && JSON.stringify([a.alive, a.order, a.at, a.show]) !== JSON.stringify([b.alive, b.order, b.at, b.show])) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step(' + (to ? to(is) : -1) + ')'); }); if (is[0].gp === 'show') await all(ps, function (p) { return p.do('click("sp-act")'); }); return null;
  }, ms || 45000);
}
function over(is) { return is.every(function (x) { return x.phase === 'over' && /臥底是/.test(x.panel); }); }
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、答案沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'];

async function full(mk, n) {
  var tag = n + ' 人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], wrong = [], is, spy, x, count = {};
  if (n === 4) { await room(ps.slice(0, 3)); ok(!(await A.do('press("start")')) && /還差 1 個人/.test((await A.i()).panel), tag + '3 個人還不能開始'); await ps[3].do('press("rooms")'); await until(function () { return ps[3].do('press("join")'); }); ok(await when(ps, function (x) { return x.joined && x.seats.length === 4; }), tag + '大家都進得了房間'); }
  else ok(await room(ps), tag + '大家都進得了房間'); await A.do('press("theme","food")'); ok(await when(ps, function (x) { return x.theme === 'food'; }), tag + '房主選題目，大家都看到'); await A.shot('room-' + n);
  ok(!(await ps[1].do('press("start")')), tag + '只有房主能開始'); is = await begin(ps); ok(is, tag + '每個人都拿到詞', await infos(ps)); if (!is) return;
  is.forEach(function (x) { count[x.word] = (count[x.word] || 0) + 1; }); ok(JSON.stringify(Object.keys(count).map(function (k) { return count[k]; }).sort()) === JSON.stringify([1, n - 1].sort()), tag + '剛好一個人的詞不一樣', count); spy = is.findIndex(function (x) { return count[x.word] === 1; });
  ok(is.every(function (x) { return !/臥底/.test(x.card + x.mid + x.foot) && x.card.indexOf(x.word) >= 0; }), tag + '看得到自己的詞，沒說誰是臥底', is[spy]);
  await A.do('click("sp-word")'); ok((await A.i()).card.indexOf(is[0].word) < 0, tag + '點一下可以蓋住詞'); await A.do('click("sp-word")');
  var sp = is[0].order[0], quiet = (sp + 1) % n; ok(!/講完了/.test((await ps[quiet].i()).act), tag + '還沒輪到，沒有「我講完了」'); await ps[sp].shot('talk-' + n);
  await play(ps, function (is) { return is.every(function (x) { return x.gp === 'vote'; }); }); await ps[1].shot('vote-' + n); ok(!(await ps[1].do('seat(1)')), tag + '不能投自己');
  // 第一次：故意投成同票
  await all(ps, function (p, j) { return n % 2 && j === n - 1 ? 0 : p.do('step(' + (j % 2 ? 0 : 1) + ')'); }); if (n % 2) { await ps[n - 1].do('seat(2)'); await ps[n - 1].do('click("sp-act")'); }
  x = await when(ps, function (x) { return x.gp === 'show'; }); ok(x && x.every(function (i) { return i.show.tie.join() === '0,1' && /同票/.test(i.mid); }), tag + '同票，大家看到一樣的結果', x && x[0]); await ps[1].shot('tie-' + n); await A.do('click("sp-act")');
  ok(await when(ps, function (x) { return x.gp === 'talk' && x.again && x.order.length === 2; }), tag + '同票的兩個人再講一句');
  // 先投掉一個不是臥底的，之後投臥底（偶數人）或亂投
  var wrongOne = spy === 0 ? 1 : 0; ok(await play(ps, function (is) { return is.every(function (x) { return x.gp === 'show' && x.show.out === wrongOne; }); }, function () { return wrongOne; }, 20000, wrong) && !(await A.i()).show.spy, tag + '重投，票多的出局，寫不是臥底'); await A.shot('out-' + n);
  await A.do('click("sp-act")'); is = await when(ps, function (x) { return x.round === 2; }); ok(is && is[wrongOne].order.indexOf(wrongOne) < 0 && /你出局了/.test(is[wrongOne].foot), tag + '出局的人不用講、不能投');
  ok(await play(ps, over, n === 7 ? null : function () { return n % 2 ? [0, 1, 2, 3, 4, 5, 6, 7].filter(function (k) { return k !== spy && k !== wrongOne && k < n; })[0] : spy; }, 60000, wrong), tag + '玩到結束', await infos(ps)); ok(!wrong.length, tag + '每支手機同步', wrong.slice(0, 3)); await ps[1].shot('over-' + n);
  is = await infos(ps); var pt = is[0].winner === 'spy' ? 3 : 1, sum = Object.values(is[0].score).reduce(function (a, b) { return a + b; }, 0); ok(is.every(function (x) { return x.spy === spy && x.words && x.panel.indexOf(x.words[0]) >= 0 && x.panel.indexOf(x.words[1]) >= 0 && JSON.stringify(x.score) === JSON.stringify(is[0].score); }) && sum === (pt === 3 ? 3 : n - 1), tag + '公布臥底、兩個詞和分數（' + (pt === 3 ? '臥底贏' : '抓到臥底') + '）', is[0]);
  if (n !== 7) ok(is[0].winner === (n % 2 ? 'spy' : 'people') || (n % 2 && n > 5), tag + '贏的一方正確', is[0].winner);
  ok(await until(function () { var g = DB.leaderboard && DB.leaderboard.spy && DB.leaderboard.spy.games; return g && Object.keys(g).length === 1 && g[Object.keys(g)[0]].ps.length === n && g[Object.keys(g)[0]].ps.reduce(function (a, p) { return a + p.p; }, 0) === sum; }), tag + '成績存了一次，分數一樣', DB); DB = {}; var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則（上限 10）', rate); var old = is[0].words; is = await begin(ps); ok(is && is.every(function (x) { return x.game === 2 && old.indexOf(x.word) < 0; }), tag + '再玩一局，換新題目'); await clean(ps, tag);
}

async function guess(mk) {
  var tag = '猜詞反敗：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x); }), A = ps[0], spy, peopleWord, spyWord, is;
  await room(ps);
  async function hostPhone() { var hs = await all(ps, function (p) { return p.ev('SpyNet.isHost()'); }); return ps[hs.findIndex(Boolean)]; }
  async function fresh(notHost) { // 開新局，找出臥底與兩個詞（只在測試裡看）；ps 依座位順序排，spy 是座位編號
    for (var t = 0; t < 12; t++) {
      is = await begin(ps); if (!is) return false;
      var byMe = ps.map(function (p, i) { return [is[i].me, p]; }).sort(function (a, b) { return a[0] - b[0]; }); ps = byMe.map(function (x) { return x[1]; }); is = await infos(ps); A = ps[0];
      var count = {}; is.forEach(function (x) { count[x.word] = (count[x.word] || 0) + 1; });
      spy = is.findIndex(function (x) { return count[x.word] === 1; }); spyWord = is[spy].word; peopleWord = is.find(function (x, i) { return i !== spy; }).word;
      var hp = await hostPhone(), hostIdx = ps.indexOf(hp);
      if (!notHost || spy !== hostIdx) return true;
      await hp.do('click("sp-menu")'); await hp.do('press("stop")'); await hp.do('press("stop")'); await when(ps, function (x) { return x.phase === 'room'; });
    } return false;
  }
  async function caught() { // 講完、投票投臥底、公布後進猜詞（先擋住自動猜詞，免得搶先送出）
    await all(ps, function (p) { return p.ev('window.__holdGuess=1'); });
    ok(await play(ps, function (x) { return x.every(function (i) { return i.gp === 'guess'; }); }, function () { return spy; }, 30000), tag + '臥底被投出局，進猜詞階段', await infos(ps));
    await all(ps, function (p) { return p.ev('window.__holdGuess=0'); });
  }
  async function ended(winner, label, subset) { // 還在等斷線的人：房主按「不等了」
    await all(ps, function (p) { return p.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); }); var r = await when(subset || ps, function (x) { return x.phase === 'over' && x.winner === winner; }, 30000);
    await all(ps, function (p) { return p.ev('clearInterval(window.__m)'); }); ok(r, tag + label, await infos(ps)); return r;
  }
  // 1 猜中完全一致，翻盤
  await fresh(false); await caught();
  await ps[spy].shot('guess-spy'); await ps[(spy + 1) % 5].shot('guess-civilian');
  is = await infos(ps); ok(/最後機會/.test(is[spy].mid) && is.every(function (x, i) { return i === spy || /先不要出聲/.test(x.mid + x.foot); }), tag + '臥底看到輸入框，平民被提醒不要出聲', is[spy]);
  await ps[spy].do('guess(' + JSON.stringify(peopleWord) + ')'); await ended('spy', '猜中大家的詞，臥底翻盤贏'); await ps[spy].shot('over-right');
  is = await infos(ps); ok(is.every(function (x) { return /臥底猜/.test(x.panel) && x.panel.indexOf(peopleWord) >= 0; }), tag + '結算公布猜的詞與兩個詞', is[0].panel);
  // 2 接近答案進認定：通過；含重複投、平民投完斷線、未投斷線不卡
  await fresh(false); await caught(); await ps[spy].do('guess("差不多")');
  ok(await when(ps, function (x) { return x.gp === 'judge' && /差不多/.test(x.mid); }), tag + '接近答案進平民認定，大家看到猜的詞');
  var civ = [0, 1, 2, 3, 4].filter(function (i) { return i !== spy; });
  await ps[civ[0]].shot('judge-civilian'); await ps[civ[0]].size(852, 345); await sleep(250); await ps[civ[0]].shot('judge-landscape'); await ps[civ[0]].size(390, 700);
  await ps[civ[0]].do('judge(1)'); await until(async function () { return (await ps[civ[0]].i()).guess.judgeDone[civ[0]] === 1; });
  await ps[civ[0]].ev('SpyNet.act("judge",{ok:0})'); await sleep(400);
  ok((await A.i()).guess.judgeDone[civ[0]] === 1 && /你投了「算對」/.test((await ps[civ[0]].i()).mid), tag + '認定票只收第一次，回來看到自己投的');
  await ps[civ[1]].do('judge(1)'); await until(async function () { return (await A.i()).guess.judgeDone[civ[1]] === 1; }); await ps[civ[1]].ev('__T.net(false)');
  await ps[civ[2]].do('judge(0)'); await ps[civ[3]].ev('__T.net(false)');
  await ended('spy', '認定算對多數通過（投完斷線照算、未投斷線不卡）', ps.filter(function (_, i) { return i !== civ[1] && i !== civ[3]; }));
  await ps[civ[1]].ev('__T.net(true)'); await ps[civ[3]].ev('__T.net(true)'); await when(ps, function (x) { return x.phase === 'over'; });
  // 3 認定同票不通過
  await fresh(false); await caught(); await ps[spy].do('guess("差不多")'); await when(ps, function (x) { return x.gp === 'judge'; });
  civ = [0, 1, 2, 3, 4].filter(function (i) { return i !== spy; });
  await ps[civ[0]].do('judge(1)'); await ps[civ[1]].do('judge(0)'); await ps[civ[2]].ev('__T.net(false)'); await ps[civ[3]].ev('__T.net(false)');
  await ended('people', '認定同票不通過，平民贏', ps.filter(function (_, i) { return i !== civ[2] && i !== civ[3]; })); await ps[civ[0]].shot('over-wrong');
  await ps[civ[2]].ev('__T.net(true)'); await ps[civ[3]].ev('__T.net(true)'); await when(ps, function (x) { return x.phase === 'over'; });
  // 4 臥底斷線回來接續猜
  await fresh(true); await caught(); await ps[spy].ev('__T.net(false)');
  var hp4 = await hostPhone(); ok(await until(async function () { var x = await hp4.i(); return /等他回來/.test(x.mid); }, 15000), tag + '臥底斷線，暫停等他回來', await hp4.i());
  await ps[(spy + 1) % 5].shot('spy-wait'); await ps[spy].ev('__T.net(true)');
  ok(await until(async function () { return !/等他回來/.test((await hp4.i()).mid) && (await ps[spy].i()).gp === 'guess'; }, 15000), tag + '臥底回來，接續猜詞');
  await ps[spy].do('guess(' + JSON.stringify(peopleWord) + ')'); await ended('spy', '臥底回來猜中翻盤');
  // 5 臥底斷線不回來，算猜錯
  await fresh(true); await caught(); await ps[spy].ev('__T.net(false)');
  await ended('people', '臥底斷線不回來，房主按不等了，算猜錯平民贏', ps.filter(function (_, i) { return i !== spy; })); await ps[spy].ev('__T.net(true)'); await when(ps, function (x) { return x.phase === 'over'; });
  // 6 房主在猜詞時斷線，換房主接續
  await fresh(true); await caught(); var hp6 = await hostPhone(), rest6 = ps.filter(function (p) { return p !== hp6; }); await hp6.ev('__T.net(false)');
  ok(await until(async function () { var x = await infos(rest6); return x.every(function (i) { return i.gp === 'guess'; }) && (await all(rest6, function (p) { return p.ev('SpyNet.isHost()'); })).filter(Boolean).length === 1; }, 30000), tag + '房主猜詞時斷線，換房主同階段接續', await infos(ps));
  await ps[spy].shot('host-takeover-guess');
  await ps[spy].do('guess(' + JSON.stringify(peopleWord) + ')');
  ok(await until(async function () { return (await infos(rest6)).every(function (i) { return i.phase === 'over' && i.winner === 'spy'; }); }, 20000), tag + '換房主後臥底猜中，照樣翻盤');
  await hp6.ev('__T.net(true)'); ok(await until(async function () { var x = await hp6.i(); return x.phase === 'over' && !(await hp6.ev('SpyNet.isHost()')); }, 20000), tag + '舊房主回來變一般玩家、同步結算', await hp6.i());
  // 7 房主在認定時斷線，換房主接續認定
  // 先把房主換回 A：現任房主離開交棒，或直接用現任房主當斷線者
  await fresh(true); await caught(); await ps[spy].do('guess("差不多")'); await when(ps, function (x) { return x.gp === 'judge'; });
  civ = [0, 1, 2, 3, 4].filter(function (i) { return i !== spy; });
  var hostIdx = (await all(ps, function (p) { return p.ev('SpyNet.isHost()'); })).findIndex(Boolean);
  var voter = civ.filter(function (i) { return i !== hostIdx; })[0];
  await ps[voter].do('judge(1)'); await until(async function () { return (await ps[hostIdx].i()).guess.judgeDone[voter] === 1; });
  await ps[hostIdx].ev('__T.net(false)');
  var rest = ps.filter(function (_, i) { return i !== hostIdx; });
  ok(await until(async function () { return (await infos(rest)).every(function (i) { return i.gp === 'judge' && i.guess.judgeDone[voter] === 1; }) && (await all(rest, function (p) { return p.ev('SpyNet.isHost()'); })).filter(Boolean).length === 1; }, 30000), tag + '房主認定時斷線，換房主接續、已投的票保留', await infos(ps));
  await rest[0].shot('host-takeover-judge');
  for (var i of civ) if (i !== voter && i !== hostIdx) await ps[i].do('judge(1)');
  await all(rest, function (p) { return p.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)'); });
  ok(await until(async function () { return (await infos(rest)).every(function (x) { return x.phase === 'over' && x.winner === 'spy'; }); }, 20000), tag + '換房主後認定通過，臥底翻盤'); await all(rest, function (p) { return p.ev('clearInterval(window.__m)'); });
  await ps[hostIdx].ev('__T.net(true)'); await when(ps, function (x) { return x.phase === 'over'; });
  // 8 猜詞超時
  await fresh(false); await caught(); await ended('people', '猜詞 60 秒超時，平民贏');
  await clean(ps, tag);
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(NAMES.slice(0, 6), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], five = ps.slice(0, 5), X = ps[5], h, i;
  await room(five); await begin(five); await X.do('press("rooms")'); await until(function () { return X.do('press("join")'); }); ok(await when([X], function (x) { return x.phase === 'playing' && x.me === -1 && /觀戰/.test(x.foot) && !x.word && !x.card; }), tag + '中途進來先觀戰，看不到詞', await X.i()); await X.shot('watch');
  h = await B.i(); await B.reload(); await B.do('press("rooms")'); await until(function () { return B.do('press("join")'); }); ok(await when([B], function (x) { return x.phase === 'playing' && x.word === h.word && x.me === 1; }), tag + '客人重新整理，詞一樣', await B.i());
  h = await A.i(); await A.reload(); ok(await A.do('press("resume")'), tag + '房主重新整理後可以回房間'); ok(await when(five, function (x) { return x.phase === 'playing' && x.word; }) && (await A.i()).word === h.word, tag + '房主回來，大家接著玩');
  await C.ev('__T.net(false)'); ok(await until(async function () { return /斷線/.test(await A.ev('document.getElementById("sp-seats").innerText')); }, 6000), tag + '有人斷線，畫面寫斷線'); await A.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)');  var spy = await A.ev('SpyNet.state.g.spy'), hit = process.env.HITSPY ? spy : spy === 0 ? 1 : 0, four = five.filter(function (p) { return p !== C; });
  ok(await play(four, function (is) { return is.every(function (x) { return x.gp === 'show'; }); }, function () { return hit; }, 25000), tag + '房主按不等了，跳過他，不會卡住'); await A.ev('clearInterval(window.__m)'); await C.ev('__T.net(true)'); ok(await until(async function () { return !/不在|斷線/.test(await A.ev('document.getElementById("sp-seats").innerText')) && (await C.i()).ply === (await A.i()).ply; }, 8000), tag + '連回來就能繼續玩');
  await A.ev('__T.net(false)'); ok(await until(async function () { return /房主斷線/.test((await C.i()).foot); }, 6000), tag + '房主斷線，客人看得到提示'); await A.ev('__T.net(true)'); ok(await until(async function () { return !/房主斷線/.test((await C.i()).foot); }, 6000), tag + '房主回來就恢復');
  if ((await A.i()).phase === 'playing') { await A.do('click("sp-menu")'); await A.shot('menu'); await A.do('press("help")'); await A.shot('help'); await A.do('press("menu")'); await A.do('press("stop")'); await A.do('press("stop")'); ok(await when(ps, function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }), tag + '房主結束這局，大家回到房間', await infos(ps)); }
  ok(await until(async function () { return (await A.i()).seats.length === 6; }), tag + '房主回來後，大家自動回到房間'); ok(await begin(ps) && (await X.i()).me >= 0, tag + '觀戰的人下一局就能玩', (await infos(ps)).map(function (x) { return [x.phase, x.page, x.me, x.seats]; })); await play(ps, function (is) { return is[0].gp === 'talk' && is[0].order[is[0].at] !== is[0].me; }); i = await A.i(); ok(await A.do('click("sp-skip")') && (await A.i()).ply > i.ply, tag + '講的人忘了按，房主可以換下一位');
  await C.do('click("sp-menu")'); await C.do('press("hall")'); ok(/再按一次/.test((await C.i()).panel), tag + '離開先問一次'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 5; }), tag + '客人離開回大廳'); var rest = ps.filter(function (p) { return p !== C; });
  ok(await play(rest, over, null, 60000), tag + '有人離開也玩得完', await infos(rest)); await A.do('press("hall")'); ok(await when(rest.slice(1), function (x) { return x.joined && x.seats.length === 4; }) && (await all(rest.slice(1), function (p) { return p.ev('SpyNet.isHost()'); })).filter(function (x) { return x === true; }).length === 1, tag + '房主離開，換別人當房主，房間還在', await infos(rest)); await clean(ps, tag);
}
var STORM = require('./storm.js');
/* 整局亂斷線 */
async function storm(mk) {
  var tag = '亂斷線：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x); }), wrong = []; await room(ps); await begin(ps);
  await STORM.test({ ps: ps, net: 'SpyNet', slow: 0.97, home: async function (P, k) { if (await P.ev('SpyNet.state.phase&&SpyNet.state.phase!=="room"&&SpyNet.state.joined') === true) return true; if (k === 0) await P.do('press("resume")'); else if (!await P.do('press("join")')) await P.do('press("rooms")'); return false; }, ok: ok, tag: tag, play: function (ms) { return play(ps, over, null, ms, wrong); }, info: function () { return infos(ps); } }); ok(!wrong.length, tag + '每支手機看到的都一樣', wrong.slice(0, 2)); await clean(ps, tag);
}
async function lossy(mk) {
  var tag = '訊號差：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), A = ps[0], i; await room(ps); await begin(ps); i = await A.i(); ok(await until(async function () { return (await A.i()).ply > i.ply; }, 12000), tag + '60 秒沒按，自動換下一位');
  await play(ps, function (is) { return is[0].gp === 'vote'; }); ok(await until(async function () { return (await A.i()).gp === 'show'; }, 12000) && /沒有人投票/.test((await A.i()).mid), tag + '沒人投票，時間到也會繼續'); await all(ps, function (p) { return p.ev('__loss=0.25'); });
  ok(await play(ps, over, null, 80000), tag + '掉四分之一的訊息也能玩完', await infos(ps)); await clean(ps, tag);
}
async function words(mk) {
  var tag = '寫題目：', ps = await all(NAMES.slice(0, 5), function (x) { return phone(mk, x); }), A = ps[0], Z = ps[4], four = ps.slice(0, 4), is; await Z.do('press("words")'); await Z.do('add("阿公<b>","阿公<i>")'); ok(await until(async function () { return /阿公<b>／阿公<i>/.test((await Z.i()).panel); }), tag + '加得進去', await Z.i()); await Z.shot('words');
  await Z.do('add("阿公<i>","阿公<b>")'); await sleep(300); ok(Object.keys(DB.leaderboard.spy.words).length === 1, tag + '一樣的不能重複加'); await Z.do('add("甲","")'); down = true; await Z.do('add("甲","乙")'); await sleep(300); ok(!/甲／乙/.test((await Z.i()).panel), tag + '連不上會說沒加成功'); down = false;
  await A.do('press("words")'); await sleep(400); ok(/全家共有 1 題/.test((await A.i()).panel) && !/阿公</.test((await A.i()).panel), tag + '別人看得到題數、看不到內容'); await A.do('press("back")'); await room(four); await A.do('press("theme","home")'); ok(/能用的有 1 題/.test((await A.i()).panel), tag + '選我們家'); is = await begin(four); ok(is && is.every(function (x) { return /^阿公<[bi]>$/.test(x.word) && x.card.indexOf(x.word) >= 0; }), tag + '抽到家人寫的題目', is && is[0]);
  await A.do('click("sp-menu")'); await A.do('press("stop")'); await A.do('press("stop")'); await Z.do('press("back")'); await Z.do('press("rooms")'); await until(function () { return Z.do('press("join")'); }); ok(await until(async function () { return /能用的有 0 題/.test((await A.i()).panel); }), tag + '寫的人在場就不抽他寫的'); is = await begin(ps); ok(is && !is.some(function (x) { return /阿公</.test(x.word); }), tag + '沒有能用的就用綜合題');
  await A.do('click("sp-menu")'); await A.do('press("stop")'); await A.do('press("stop")'); await when([Z], function (x) { return x.phase === 'room'; }); await Z.do('press("words")'); await sleep(300); await Z.do('press("del")'); await Z.do('press("del")'); ok(await until(async function () { return /你還沒寫題目/.test((await Z.i()).panel); }) && !Object.keys(DB.leaderboard.spy.words).length, tag + '自己寫的刪得掉（先問一次）'); await clean(ps, tag);
}
async function board(mk) {
  var tag = '排行榜：', P = await phone(mk, '阿公', 393, 659), n = Date.now(), t, one = function (ts, w) { return { ts: ts, n: 4, ps: [{ n: '阿公', a: 'uncle', p: w ? 3 : 0, s: 1, h: 0 }, { n: '阿嬤<b>', a: 'aunt', p: w ? 0 : 1, s: 0, h: 2 }, { n: '爸爸', a: 'cat', p: w ? 0 : 1, s: 0, h: 1 }, { n: '媽媽', a: 'dog', p: w ? 0 : 1, s: 0, h: 0 }] }; };
  await P.ev('SpyNet.state.onOver(' + JSON.stringify(one(n, 1)) + ')'); await until(function () { return DB.leaderboard; }); await sleep(200); down = true; await P.ev('SpyNet.state.onOver(' + JSON.stringify(one(n + 1, 0)) + ')'); await sleep(300); ok(await P.ev('Object.keys(SpyBoard.debug().queue).length') === 1, tag + '連不上先留在手機'); down = false; DB.leaderboard.spy.games.bad = { ts: 'x', ps: 5 };
  await P.do('press("hall")'); await P.ev('document.getElementById("btn-hall-leaderboard").click()'); await P.ev('document.querySelector("[data-lb-game=spy]").click()');
  ok(await until(async function () { t = String(await P.ev('document.getElementById("lb-body").innerText')).replace(/\s+/g, ' '); return /阿公 你 玩 2 局・投中臥底 0 次 當臥底 2 次，贏 1 次 3 分.*阿嬤<b> 玩 2 局・投中臥底 4 次 當臥底 0 次，贏 0 次 1 分/.test(t); }), tag + '補送、排名和次數正確，壞資料不影響', t); ok(Object.keys(DB.leaderboard.spy.games).length === 3, tag + '補送成功，沒有重複');
  for (var s of [[393, 659], [342, 573], [852, 345], [768, 954], [320, 454]]) { await P.size(s[0], s[1]); await sleep(200); var r = await P.ev('(function(){return [].filter.call(document.querySelectorAll(".lb-tabs button,.lb-wl,.lb-pts"),function(b){var q=b.getBoundingClientRect();return b.scrollWidth>b.clientWidth+1||q.left<0||q.right>innerWidth||(b.tagName==="BUTTON"&&q.height<28)}).map(function(b){return b.innerText})})()'); ok(Array.isArray(r) && !r.length, tag + s.join('×') + ' 七個分頁和成績都放得下', r); await P.shot('spyboard-' + s[0]); }
  await P.ev('document.querySelector("[data-lb-game=bluff]").click()'); var say = String(await P.ev('(function(){document.querySelector("#lb-body .lb-info-btn").click();var t=document.querySelector("#lb-body .lb-tabs .on").dataset.lbGame+" "+document.getElementById("lb-info-body").textContent;document.getElementById("lb-info-ok").click();return t})()')); ok(/^bluff .*計分說明.*跟電腦單人玩的不算/.test(say), tag + '切到吹牛正常，計分說明正確', say); await P.ev('document.querySelector("[data-lb-game=mahjong]").click()'); ok(await P.ev('!!document.querySelector("[data-lb-type=human]")'), tag + '切回麻將正常'); await clean([P], tag);
}
var SIZES = [[393, 659], [342, 573], [375, 553], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1366, 768], [320, 454], [430, 880], [374, 765], [430, 739], [374, 643]]; // 後四個是使用者手機 100%、115%
async function view(mk, part) {
  for (var s of SIZES.filter(function (_, k) { return k % 4 === part; })) {
    var tag = '畫面 ' + s.join('×') + '：', P = await phone(mk, '帥氣的阿公', s[0], s[1], 1), out = [], look = async function (l) { await sleep(120); var f = await P.do('fit()'); if (!Array.isArray(f) || f.length) out.push([l, f && f.slice ? f.slice(0, 3) : f]); await P.shot('v' + s[0] + 'x' + s[1] + '-' + l); };
    var put = function (g) { return P.ev('(function(){var N=SpyNet.state,E=SpyEngine;clearTimeout(N.stepTimer);clearInterval(N.timer);var show=function(){N.v=E.view(N.g);N.due=Date.now()+40000;N.onChange()};' + g + '})()'); };
    await look('首頁'); await P.do('press("help")'); await look('說明'); await P.do('press("back")'); await P.ev('localStorage.setItem("x",1)'); await P.do('press("words")'); await sleep(200); await look('寫題目'); await P.do('press("back")'); await P.do('press("rooms")'); await P.do('press("create")'); await sleep(100);
    for (var n of [4, 6, 8]) {
      await put('N.phase="room";N.v=null;N.g=null;N.theme="home";N.seats=N.seats.slice(0,1);for(var i=1;i<' + n + ';i++)N.seats.push({id:"p"+i,name:["家裡最會唬爛的人","阿嬤","小明"][i%3],avatar:"uncle",on:true,seen:9e15});N.onChange()'); await look(n + '人房間');
      await put('N.who=N.seats.map(function(s){return {id:s.id,name:s.name,avatar:s.avatar}});N.me=0;N.game++;N.g=E.newGame(' + n + ',["白雪公主哈哈哈哈","灰姑娘哈哈哈哈哈"]);N.g.spy=1;N.g.order=N.who.map(function(_,i){return i});N.word=N.g.words[0];N.phase="playing";show()'); await look(n + '人我講');
      await put('N.g.at=1;show()'); await look(n + '人別人講'); await put('N.g.phase="vote";N.g.votes[2]=0;N.g.ply++;show()'); await P.do('seat(1)'); await look(n + '人投票');
      await put('N.g.votes=N.who.map(function(_,i){return i%2?0:1});var k=N.g.votes.length;if(k%2===0)N.g.votes[3]=1;N.g.phase="vote";E.close(N.g);show()'); await look(n + '人公布');
      await put('E.next(N.g);N.phase="over";N.who.forEach(function(w,i){N.score[w.id]=i*5});show()'); await look(n + '人結果');
      await put('N.phase="playing";N.g=E.newGame(' + n + ',["冰箱","冰櫃"]);N.g.words=["冰箱","冰櫃"];N.g.spy=0;N.g.alive[0]=0;N.g.phase="guess";N.g.guess={text:null,result:""};N.g.show={count:N.who.map(function(){return 1}),votes:N.who.map(function(){return 0}),out:0,spy:true,tie:[],again:false};N.word="冰櫃";N.game++;show()'); await look(n + '人猜詞');
      await put('N.g.phase="judge";N.g.guess={text:"摩托車",result:"judge"};N.g.judge=N.who.map(function(){return -1});N.me=1;show()'); await look(n + '人認定'); await put('N.me=0;show()');
      await put('N.phase="playing";N.g=E.newGame(' + n + ',["甲","乙"]);N.g.spy=2;N.g.alive[0]=0;N.g.round=3;N.g.again=true;N.g.cands=[1,3];N.g.order=[1,3];N.game++;show()'); await look(n + '人出局同票'); await put('N.hostId=N.who[1].id;N.g.phase="vote";N.g.votes=N.who.map(function(){return 1});N.g.votes[1]=3;E.close(N.g);show()'); await look(n + '人房主被投'); await P.ev('window.__ha=__spyBridge.hostAvatar;__spyBridge.hostAvatar=function(s,y,o){return __ha(s,y,y||o)};SpyNet.state.onChange()'); await look(n + '人房主代打'); await P.ev('__spyBridge.hostAvatar=window.__ha;SpyNet.state.onChange()'); await P.ev('SpyNet.state.hostId=SpyNet.state.who[0].id');
    }
    ok(!out.length, tag + '全部放得下、沒有互相蓋到', out.slice(0, 5)); await clean([P], tag); await P.close();
  }
}
fb.listen(0, '127.0.0.1', function () {
  T.main(async function (mk) {
    if (/^\d$/.test(WHAT)) await full(mk, Number(WHAT)); if (WHAT === 'all') for (var n = 4; n < 9; n++) await full(mk, n);
    for (var x of [['guess', guess], ['trouble', trouble], ['lossy', lossy], ['storm', storm], ['words', words], ['board', board]]) if (WHAT === 'all' || WHAT === x[0]) await x[1](mk);
    for (var v = 0; v < 4; v++) if (WHAT === 'all' || WHAT === 'view' + v) await view(mk, v);
    console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
  }).catch(function (e) { console.error(e); process.exit(1); });
});
