#!/usr/bin/env node
/* 妙語說書人實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕選圖、錄音（假的麥克風）、出圖、投票。
   用法：node tests/tale-online.js [3～8（幾個人玩）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜voice（語音開著時錄音和重聽）｜long（10 秒錄音）｜maps（每個遊戲都有連線圖）｜view0～view3（各種螢幕）]
   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線是本機假的，碰不到家人的大廳。時間加速 8 倍。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 900))); if (!c) bad++; return !!c; }
function helper() {
  var f0 = window.fetch; window.fetch = function (u, o) { return /firebasedatabase/.test(String(u)) ? Promise.reject(new Error('擋掉')) : f0.call(window, u, o); };
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect;
  window.__pub = []; window.__loss = 0; window.__leak = [];
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) {
      var o = JSON.parse(m), S = TaleNet.state; if (!/hall/.test(t)) __pub.push([Date.now(), String(m).length, o.type]);
      if (o.game === 'tale' && S.g) { if (o.type === 'view' && o.v.g && (/hand|deck|plays|"card"/.test(JSON.stringify(o.v.g)) || (o.v.g.phase !== 'show' && o.v.g.phase !== 'over' && ('by' in o.v.g || 'votes' in o.v.g)))) __leak.push('公開畫面有答案');
        if (o.type === 'mine') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || JSON.stringify(o.h.hand) !== JSON.stringify(S.g.hands[i])) __leak.push('手牌送錯人'); } }
      if (window.__loss && o.game === 'tale' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  window.D = {
    i: function () { var s = Tale.debug(), n = TaleNet.state, v = n.v || {}, r = TaleRec.state, t = function (e) { return vis($(e)) ? $(e).innerText.replace(/\s+/g, ' ') : ''; }; return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('tl-panel')) ? $('tl-panel').innerText : '', phase: n.phase, gp: v.phase, ply: v.ply, round: v.round, st: v.st, skip: v.skip, done: v.done, table: v.table, by: v.by, votes: v.votes, gain: v.gain, score: v.score, me: n.me, game: n.game, joined: n.joined, time: n.time, talk: n.talk,
      hand: n.mine && n.mine.hand, out: n.mine && n.mine.out, vote: n.mine && n.mine.vote, clip: !!(n.clip && n.clip.url), clipK: n.clip && n.clip.k, clipN: n.clip && n.clip.n, clipT: n.clip && n.clip.t, rec: r.state, play: !!r.playing, left: TaleNet.left(), seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), clue: t('tl-clue'), foot: t('tl-foot'), big: t('tl-big'), who: t('tl-who'), clock: t('tl-time'), cards: [].map.call(document.querySelectorAll('.tl-card'), function (c) { return Number(c.dataset.c); }), errs: __errs.concat(__leak) }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#tl-panel [data-tp="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    tap: function (a) { var b = [].slice.call(document.querySelectorAll('#tl-big [data-tl="' + a + '"],#tl-foot [data-tl="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled; })[0]; if (!b) return false; b.click(); return true; },
    click: function (id) { var b = $(id); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    card: function (c) { var b = document.querySelector('.tl-card[data-c="' + c + '"]'); if (!vis(b)) return false; b.click(); return true; },
    /* 真的按按鈕走一步：説書人選圖、錄音、送出；其他人出圖、投票。how='good' 盡量猜對一半 */
    step: function (right) {
      var n = TaleNet.state, v = n.v, h = n.mine, r = TaleRec.state, any = function (a) { return a[Math.floor(Math.random() * a.length)]; }; if (n.phase !== 'playing' || !v || n.me < 0 || vis($('tl-panel')) || !TaleNet.fresh() || TaleNet.sending()) return false;
      if (v.phase === 'tell') { if (v.st !== n.me) return false; if (!Tale.debug().speak) { D.card(any(h.hand)); return D.tap('yes'); } if (r.state === '') return D.tap('talk'); if (r.state === 'on') { if (Date.now() - r.at < 1500) return false; return D.tap('stop'); } return D.tap('send'); }
      if (v.done[n.me] || v.st === n.me) return false; if (v.phase === 'play') { D.card(any(h.hand)); return D.tap('yes'); }
      if (v.phase === 'vote') { var c = right && n.g ? 0 : any(v.table.filter(function (x) { return h.out.indexOf(x) < 0; })); D.card(c); return D.tap('yes'); } return false;
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], big = vis($('tl-big')), ids = (big ? ['tl-pic', 'tl-one'] : ['tl-round', 'tl-time', 'tl-voice', 'tl-menu', 'tl-who', 'tl-clue', 'tl-cards', 'tl-foot']).map($).filter(vis);
      if (vis($('tl-panel'))) { var card = document.querySelector('#tl-panel .st-card'); [].forEach.call(card.querySelectorAll('button,span,small,p,b,h2'), function (e) { var q = r(e), c = r(card); if (q.width && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) bad.push('按鈕字太長 ' + e.textContent); }); return bad; }
      var all = big ? ids.concat([].slice.call(document.querySelectorAll('#tl-big h3,#tl-big .tl-say,#tl-big .tl-row'))) : ids, nm = function (e) { return e.id || e.className || e.tagName; };
      all.forEach(function (e, i) { var q = r(e); if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(nm(e) + ' 超出畫面 ' + Math.round(q.bottom) + '/' + H); if (e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 2) bad.push(nm(e) + ' 內容放不下 ' + [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]);
        all.slice(i + 1).forEach(function (o) { if (e.contains(o) || o.contains(e)) return; var p = r(o); if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) bad.push(nm(e) + ' 蓋到 ' + nm(o)); }); });
      var a = big ? $('tl-pic') : $('tl-cards'); if (big) { var o1 = r($('tl-one')), pc = r(a); if (o1.top < pc.top - 1 || o1.bottom > pc.bottom + 1) bad.push('大圖超出 ' + [o1.height, pc.height].map(Math.round)); if (o1.width < 110) bad.push('大圖太小 ' + Math.round(o1.width)); [].forEach.call(document.querySelectorAll('#tl-big button'), function (b) { var q = r(b); if (b.scrollWidth > b.clientWidth + 1 || q.height < 40) bad.push('按鈕 ' + b.textContent + ' ' + Math.round(q.height)); }); return bad; }
      var A = r(a), cs = document.querySelectorAll('.tl-card'); [].forEach.call(cs, function (c) { var q = r(c); if (q.left < A.left - 1 || q.right > A.right + 1 || q.top < A.top - 1 || q.bottom > A.bottom + 1) bad.push('圖卡超出'); [].forEach.call(c.querySelectorAll('.tl-tag,.tl-got,.avatar'), function (e) { var z = r(e); if (z.top < q.top || z.bottom > q.bottom + 1) bad.push('卡上的字超出'); }); }); if (cs.length && r(cs[0]).width < 62) bad.push('圖太小 ' + Math.round(r(cs[0]).width));
      [].forEach.call(document.querySelectorAll('.tl-p'), function (s) { var a = r(s); [].forEach.call(s.querySelectorAll('small,u,em'), function (e) { var q = r(e); if (q.left < a.left - 1 || q.right > a.right + 1 || q.bottom > a.bottom + 1) bad.push('座位裡超出 ' + e.textContent); }); if (r(s).width < 36) bad.push('座位太窄'); });
      [].forEach.call(document.querySelectorAll('#tl-foot button,.tl-head button'), function (b) { var q = r(b); if (b.scrollWidth > b.clientWidth + 1 || q.height < 37 || q.right > W + 1) bad.push('按鈕 ' + b.textContent); }); return bad;
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 8, true); P.name = name; await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-tale").click()'); };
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
async function begin(ps) { await ps[0].do('press("start")'); return when(ps, function (x) { return x.phase === 'playing' && !x.panel && (x.me < 0 || x.hand && x.cards.length); }); }
async function play(ps, f, ms, wrong) {
  return until(async function () {
    var is = await infos(ps); if (await f(is)) return true; if (wrong) is.forEach(function (a) { is.forEach(function (b) { if (a.ply === b.ply && a.game === b.game && JSON.stringify([a.st, a.table, a.score, a.by]) !== JSON.stringify([b.st, b.table, b.score, b.by])) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step()'); }); if (is[0].gp === 'show') await ps[0].do('tap("next")'); return null;
  }, ms || 45000);
}
function at(gp) { return function (is) { return is.every(function (x) { return x.gp === gp; }); }; }
function over(is) { return is.every(function (x) { return x.phase === 'over' && /贏了/.test(x.panel); }); }
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、答案沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美', '姑姑', '舅舅'];

async function full(mk, n) {
  var tag = n + ' 人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], wrong = [], is, x, i, need = n === 3 ? 2 : 1;
  if (n === 3) { await room(ps.slice(0, 2)); ok(!(await A.do('press("start")')) && /還差 1 個人/.test((await A.i()).panel), tag + '2 個人還不能開始'); await ps[2].do('press("rooms")'); await until(function () { return ps[2].do('press("join")'); }); ok(await when(ps, function (x) { return x.joined && x.seats.length === 3; }), tag + '大家都進得了房間'); } else ok(await room(ps), tag + '大家都進得了房間');
  await A.do('press("time","slow")'); ok(await when(ps, function (x) { return x.time === 'slow'; }), tag + '房主選時間，大家都看到'); await A.shot('room-' + n); await A.do('press("time","normal")'); ok(!(await ps[1].do('press("start")')), tag + '只有房主能開始');
  is = await begin(ps); if (!ok(is, tag + '每個人都拿到手牌', await infos(ps))) return; var cards = [].concat.apply([], is.map(function (x) { return x.hand; })); ok(is.every(function (x) { return x.hand.length === (n === 3 ? 7 : 6) && x.cards.join() === x.hand.join(); }) && new Set(cards).size === cards.length, tag + '張數正確、沒有重複');
  var st = is[0].st, S = ps[st], o = ps[(st + 1) % n], oi = (st + 1) % n; ok(/輪到你說故事/.test(is[st].clue) && /在想提示/.test(is[oi].clue) && !is[oi].clock, tag + '說書人和其他人看到的提示不同', is[oi]);
  await o.do('card(' + is[oi].hand[1] + ')'); x = await o.i(); ok(/第 2 張/.test(x.big) && !/用這張|出這張/.test(x.big), tag + '等待時可以放大看，但不能出'); await o.do('tap("more")'); ok(/第 3 張/.test((await o.i()).big), tag + '可以看下一張'); await o.do('tap("shut")');
  var pick = is[st].hand[2]; await S.do('card(' + pick + ')'); await S.shot('zoom-' + n); await S.do('tap("yes")'); await S.shot('speak-' + n); await S.do('tap("talk")'); ok(await when([S], function (x) { return x.rec === 'on' && /正在錄音/.test(x.big); }), tag + '開始錄音', await S.i()); ok(await when([o], function (x) { return /正在說/.test(x.clue); }), tag + '大家看到他正在說'); await S.shot('rec-' + n);
  ok(await when([S], function (x) { return x.rec === 'done' && /說好了/.test(x.big); }, 4000), tag + '說滿 10 秒自動停'); await S.shot('sayok-' + n); await S.do('tap("hear")'); ok((await S.i()).play, tag + '說書人可以先聽'); await S.do('tap("redo")'); await when([S], function (x) { return x.rec === 'on' && !x.play; }); await sleep(250); await S.do('tap("stop")'); await when([S], function (x) { return x.rec === 'done'; });
  await S.do('tap("send")'); is = await when(ps, function (x) { return x.gp === 'play' && x.clip; }, 9000); if (!ok(is, tag + '送出後大家都收到錄音', (await infos(ps)).map(function (x) { return [x.gp, x.clip, x.clipK, x.clipN, x.rec, x.foot]; }))) return; ok(is.every(function (x) { return x.clipK === is[0].clipK; }) && is[st].out.join() === String(pick) && /再聽一次/.test(is[oi].foot), tag + '有「再聽一次」（' + is[0].clipN + ' 段，' + is[0].clipT + '）', is[oi]);
  await o.do('tap("again")'); x = await o.i(); ok(x.play && /正在重聽/.test(x.foot), tag + '按了會播', x); await o.shot('play-' + n); await o.do('tap("again")'); x = await o.i(); ok(!x.play, tag + '再按一次就停');
  await o.do('card(' + is[oi].hand[0] + ')'); await o.do('tap("yes")'); x = await when([o], function (x) { return x.out.length === 1; }); ok(x && x[0].out[0] === is[oi].hand[0] && (need === 1 ? /出好了/ : /還差 1 張/).test(x[0].clue), tag + '出圖成功', x);
  ok(await play(ps, at('vote'), 15000, wrong), tag + '大家出完就投票'); is = await infos(ps); ok(is.every(function (x) { return x.table.length === (n - 1) * need + 1 && !x.by && x.table.join() === is[0].table.join() && x.cards.join() === x.table.join(); }), tag + '桌上張數和順序大家一樣', is[0]);
  x = is[oi]; await o.do('card(' + x.out[0] + ')'); ok(!(await o.do('tap("yes")')) && /自己的不能投/.test((await o.i()).big), tag + '不能投自己的'); await o.do('tap("shut")'); ok(!(await S.do('card(' + x.table[0] + ')') && await S.do('tap("yes")')), tag + '說書人不能投'); await S.do('tap("shut")');
  var can = x.table.filter(function (c) { return x.out.indexOf(c) < 0; }); for (var c of can.slice(0, 2)) { await o.do('card(' + c + ')'); await o.do('tap("yes")'); await sleep(60); } ok(await when([o], function (x) { return x.gp !== 'vote' || x.table[x.vote] === can[1]; }), tag + '可以改投', await o.i()); await o.shot('vote-' + n);
  await until(async function () { is = await infos(ps); if (at('show')(is)) return true; await all(ps, function (p) { return p.do('step()'); }); }); is = await when(ps, function (x) { return x.gp === 'show'; }); ok(is && is.every(function (x) { return JSON.stringify([x.by, x.votes, x.gain, x.score]) === JSON.stringify([is[0].by, is[0].votes, is[0].gain, is[0].score]); }) && is[0].table[is[0].by.indexOf(st)] === pick && /是 我 的圖/.test(is[st].clue), tag + '公布結果大家一樣', is && is[0]); await o.shot('show-' + n);
  await A.do('tap("next")'); is = await when(ps, function (x) { return x.round === 2 && x.gp === 'tell' && x.hand.length === (n === 3 ? 7 : 6); }); ok(is && is[0].st === (st + 1) % n && is.every(function (x) { return !x.clipK; }), tag + '補牌、換下一位說書人、錄音刪掉', await infos(ps));
  ok(await play(ps, over, 110000, wrong), tag + '玩到有人 30 分', await infos(ps)); ok(!wrong.length, tag + '每支手機同步', wrong.slice(0, 3)); await o.shot('over-' + n); is = await infos(ps); ok(Math.max.apply(null, is[0].score) >= 30 && is.every(function (x) { return x.score.join() === is[0].score.join(); }), tag + '分數一樣（' + is[0].score + '，' + is[0].round + ' 輪）');
  var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則、最大 ' + rate.big + ' 字', rate); is = await begin(ps); ok(is && is.every(function (x) { return Math.max.apply(null, x.score) === 0 && x.game === 2; }), tag + '再玩一局，分數歸零'); await clean(ps, tag);
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(NAMES.slice(0, 6), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], five = ps.slice(0, 5), X = ps[5], h, i, is;
  await room(five); await begin(five); await X.do('press("rooms")'); await until(function () { return X.do('press("join")'); }); ok(await when([X], function (x) { return x.phase === 'playing' && x.me === -1 && !x.hand && !x.cards.length; }), tag + '中途進來先觀戰，看不到手牌', await X.i()); await X.shot('watch');
  h = await B.i(); await B.reload(); await B.do('press("rooms")'); await until(function () { return B.do('press("join")'); }); ok(await when([B], function (x) { return x.phase === 'playing' && x.hand && x.hand.join() === h.hand.join() && x.me === 1; }), tag + '客人重新整理，手牌一樣', await B.i());
  h = await A.i(); await A.reload(); ok(await A.do('press("resume")'), tag + '房主重新整理後可以回房間'); ok(await when(five, function (x) { return x.phase === 'playing' && x.hand; }) && (await A.i()).hand.join() === h.hand.join(), tag + '房主回來，大家接著玩');
  // 說書人不在
  await until(async function () { is = await infos(five); if (is[0].gp === 'tell' && is[0].st !== 0) return true; await all(five, function (p) { return p.do('step()'); }); if (is[0].gp === 'show') await A.do('tap("next")'); }, 20000); is = await infos(five); var st = is[0].st, S = five[st], sc = is[0].score.join(), hands = is[0].hand.join(); await S.ev('__T.net(false)'); var rest = five.filter(function (p) { return p !== S; });
  ok(await when(rest, function (x) { return x.gp === 'tell' && x.st !== st && x.skip === st && x.score.join() === sc; }, 9000) && (await A.i()).hand.join() === hands, tag + '說書人斷線，自動換下一位，不算分', await A.i()); ok(await play(rest, function (is) { return is[0].gp === 'show'; }, 15000), tag + '不在的人自動出圖、不算投票'); i = await A.i(); ok(i.votes[st] === -1 && i.table.length === 5 && /不在/.test(i.who), tag + '名單寫不在'); await S.ev('__T.net(true)'); ok(await when([S], function (x) { return x.gp === 'show' && x.cards.length === 5; }), tag + '連回來看到同一輪', await S.i());
  await A.do('tap("next")'); await until(async function () { is = await infos(five); if (is[0].gp === 'tell' && is[0].st === 0) return true; await all(five, function (p) { return p.do('step()'); }); if (is[0].gp === 'show') await A.do('tap("next")'); }, 40000);
  await A.ev('__T.net(false)'); ok(await when([B], function (x) { return /房主斷線/.test(x.foot); }, 6000), tag + '房主斷線，客人看得到提示'); await A.ev('__T.net(true)'); ok(await when([B], function (x) { return !/房主斷線/.test(x.foot); }, 6000), tag + '房主回來就恢復');
  if ((await A.i()).phase === 'playing') { await A.do('click("tl-menu")'); await A.shot('menu'); await A.do('press("help")'); await A.shot('help'); await A.do('press("menu")'); await A.do('press("stop")'); await A.do('press("stop")'); ok(await when(ps, function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }), tag + '房主結束這局，大家回到房間', await infos(ps)); }
  // 不限時＋不給麥克風
  await A.do('press("time","free")'); ok(await until(async function () { return (await A.i()).seats.length === 6; }) && await begin(ps) && (await X.i()).me >= 0, tag + '觀戰的人下一局就能玩'); i = await A.i(); ok(!i.left && !i.clock, tag + '不限時沒有倒數'); if (i.st === 0) { await A.do('tap("skip")'); ok((await A.i()).st === 0, tag + '自己是說書人時沒有跳過'); } else { await A.do('tap("skip")'); ok(/再按一次/.test((await A.i()).foot), tag + '跳過先問一次'); await A.do('tap("skip")'); ok(await when(ps, function (x) { return x.skip === i.st; }), tag + '房主可以跳過'); }
  is = await infos(ps); S = ps[is[0].st]; await S.ev('navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException("x","NotAllowedError"))}'); await S.do('card(' + is[is[0].st].hand[0] + ')'); await S.do('tap("yes")'); await S.do('tap("talk")'); ok(await when([S], function (x) { return x.rec === 'free' && /直接大聲說/.test(x.big); }), tag + '不給麥克風，直接說', await S.i()); await S.do('tap("send")'); ok(await when(ps, function (x) { return x.gp === 'play' && !x.clipK; }), tag + '沒有錄音也能繼續', await infos(ps)); var other = ps.filter(function (p) { return p !== S; })[0]; ok(/沒有錄音/.test((await other.i()).foot), tag + '畫面說明這輪沒有錄音');
  var C = ps[3]; await C.do('click("tl-menu")'); await C.do('press("hall")'); ok(/再按一次/.test((await C.i()).panel), tag + '離開先問一次'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 5; }), tag + '客人離開回大廳'); rest = ps.filter(function (p) { return p !== C; });
  ok(await play(rest, over, 90000), tag + '有人離開也玩得完', await infos(rest)); await A.do('press("hall")'); ok(await when(rest.slice(1), function (x) { return x.page === 'ready' && !x.phase; }), tag + '房主關房間，客人回到首頁'); await clean(ps, tag);
}
async function lossy(mk) {
  var tag = '訊號差：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), A = ps[0], i, is, S, st; await room(ps); is = await begin(ps); st = is[0].st; S = ps[st]; var o = ps[(st + 1) % 4];
  ok(await when([S], function (x) { return /快想一個提示/.test(x.clue); }, 9500), tag + '說書人剩 30 秒有提醒'); await S.shot('hurry'); ok(await when([o], function (x) { return Number(x.clock) > 0 && Number(x.clock) <= 10; }, 5000), tag + '最後 10 秒大家都看得到'); ok(await when(ps, function (x) { return x.skip === st && x.gp === 'tell'; }, 5000), tag + '90 秒沒出題，換下一位', await A.i());
  // 錄好沒送：時間到自動送
  is = await infos(ps); st = is[0].st; S = ps[st]; await S.do('card(' + is[st].hand[0] + ')'); await S.do('tap("yes")'); await S.do('tap("talk")'); await when([S], function (x) { return x.rec === 'on'; }); await sleep(300); await S.do('tap("stop")'); ok(await when(ps, function (x) { return x.gp === 'play' && x.clip; }, 16000), tag + '錄好忘了送，時間到自動送出', await infos(ps));
  ok(await when(ps, function (x) { return x.gp === 'vote' && x.table.length === 4; }, 12000), tag + '60 秒沒出，隨機幫他出'); ok(await when(ps, function (x) { return x.gp === 'show' && x.score.join() === '0,0,0,0'; }, 10000), tag + '45 秒沒投，當作沒投'); ok(await when(ps, function (x) { return x.gp === 'tell'; }, 6000), tag + '房主沒按，也會自動換下一輪');
  // 錄到一半時間到：讓他說完
  is = await infos(ps); st = is[0].st; S = ps[st]; await S.do('card(' + is[st].hand[0] + ')'); await S.do('tap("yes")'); await until(async function () { return (await S.i()).left < 3500; }, 14000); await S.do('tap("talk")'); i = await when(ps, function (x) { return x.gp === 'play' && x.clip; }, 9000); ok(i && i[0].skip < 0, tag + '錄到一半時間到，讓他說完再送', await infos(ps));
  await all(ps, function (p) { return p.ev('__loss=0.25'); }); var clips = 0, seen = {}; ok(await play(ps, function (is) { is.forEach(function (x, k) { if (x.clip) seen[x.clipK + k] = 1; }); return over(is); }, 110000), tag + '掉四分之一的訊息也能玩完', await infos(ps)); clips = Object.keys(seen).length; ok(clips > 8, tag + '掉訊息時錄音也補得齊（' + clips + ' 份）'); await clean(ps, tag);
}
/* 語音開著：錄音時別人的聲音先關、重聽時聊天和自己的麥克風先停，結束都恢復原本的設定。時間不加速 */
async function voice(mk) {
  var tag = '語音：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x, 390, 700, 2); }), V = function (p) { return p.ev('(function(){var d=__voiceDebug();return {on:d.on,muted:d.muted,mic:d.micEnabled,track:d.micTracks.map(function(t){return t.enabled+t.readyState}).join(),con:d.peers.filter(function(x){return x.connectionState==="connected"}).length,quiet:d.peers.map(function(x){return x.audioMuted}).join(),n:d.peers.length}})()'); }, i, is, v;
  await all(ps, function (p) { return p.ev('localStorage.setItem("catmj-voice-blocked","0")'); }); await room(ps); await all(ps, function (p) { return p.ev('document.querySelector("#voice-bar-tale [data-voice-act=enable]").click()'); }); ok(await until(async function () { return (await all(ps, V)).every(function (v) { return v.on && v.con === 2; }); }, 25000), tag + '三支手機語音都接通', await all(ps, V));
  is = await begin(ps); var st = is[0].st, S = ps[st], L = ps[(st + 1) % 3], M = ps[(st + 2) % 3]; await M.ev('document.querySelector("#voice-bar-tale [data-voice-act=mute]").click()'); ok((await V(M)).muted, tag + '一個人先按靜音');
  await L.do('click("tl-voice")'); ok(await until(function () { return L.ev('!document.getElementById("voice-check-overlay").classList.contains("hidden") && /阿公/.test(document.getElementById("voice-map-box").innerText)'); }), tag + '遊戲中按「語音」看得到連線圖'); await sleep(600); await L.shot('voicemap'); ok(await L.ev('(function(){var b=document.getElementById("btn-voice-check-close"),q=b.getBoundingClientRect();return b.contains(document.elementFromPoint(q.left+q.width/2,q.top+q.height/2))})()'), tag + '連線圖蓋在最上面、按得到關閉'); await L.ev('document.getElementById("btn-voice-check-close").click()');
  await S.do('card(' + is[st].hand[0] + ')'); await S.do('tap("yes")'); await S.do('tap("talk")'); await when([S], function (x) { return x.rec === 'on'; }); v = await V(S); ok(v.quiet === 'true,true' && v.mic && (await V(L)).quiet === 'false,false', tag + '錄音中：說書人聽不到別人（不會錄進去），別人聽得到他', v); await sleep(1500); await S.do('tap("stop")'); await when([S], function (x) { return x.rec === 'done'; }); v = await V(S); ok(v.quiet === 'false,false' && v.mic && v.track === 'truelive' && v.con === 2, tag + '錄完馬上恢復，通話沒斷', v); await S.do('tap("send")'); ok(await when(ps, function (x) { return x.clip; }), tag + '錄音送到');
  var loud = await L.ev('(async function(){var c=new OfflineAudioContext(1,1,44100),b=await c.decodeAudioData(await TaleNet.state.clip.blob.arrayBuffer()),d=b.getChannelData(0),m=0;for(var i=0;i<d.length;i++)m=Math.max(m,Math.abs(d[i]));return [b.duration,m]})()'); ok(loud[0] > 1 && loud[1] > 0.2, tag + '錄音真的有聲音（' + loud.map(function (x) { return Math.round(x * 100) / 100; }) + '）', loud);
  await L.do('tap("again")'); v = await V(L); ok(v.quiet === 'true,true' && !v.mic && /聊天先靜音/.test((await L.i()).foot), tag + '重聽中：聊天和自己的麥克風都停', v); ok((await V(M)).quiet === 'false,false', tag + '不影響其他人'); ok(await when([L], function (x) { return !x.play; }, 9000), tag + '播完自己停'); v = await V(L); ok(v.quiet === 'false,false' && v.mic && v.con === 2, tag + '聽完自動恢復', v);
  for (i = 0; i < 7; i++) await L.do('tap("again")'); v = await V(L); ok(v.quiet === 'true,true' && !v.mic, tag + '連按 7 次：正在播'); await L.do('tap("again")'); v = await V(L); ok(v.quiet === 'false,false' && v.mic, tag + '連按 8 次：停下來也恢復', v);
  await M.do('tap("again")'); await sleep(200); await M.do('tap("again")'); v = await V(M); ok(v.muted && !v.mic && v.quiet === 'false,false', tag + '本來按靜音的，聽完還是靜音', v);
  await L.do('tap("again")'); await L.ev('Object.defineProperty(document,"hidden",{configurable:true,get:function(){return true}});document.dispatchEvent(new Event("visibilitychange"))'); v = await V(L); ok(!(await L.i()).play && v.quiet === 'false,false', tag + '縮到背景就停播並恢復', v); await L.ev('delete document.hidden;document.dispatchEvent(new Event("visibilitychange"))');
  await L.ev('window.__p0=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){return this.srcObject?__p0.call(this):Promise.reject(new Error("x"))}'); await L.do('tap("again")'); await sleep(400); ok((await L.i()).play, tag + '一種播法不行會換另一種'); await when([L], function (x) { return !x.play; }, 9000); await L.ev('TaleNet.state.clip.blob=new Blob(["壞掉"])'); await L.do('tap("again")'); ok(await when([L], function (x) { return !x.play; }), tag + '播不出來也會恢復'); v = await V(L); ok(v.quiet === 'false,false' && v.mic, tag + '播不出來，聊天照樣恢復', v); await L.ev('HTMLMediaElement.prototype.play=__p0');
  await play(ps, at('show'), 20000); await L.do('tap("again")'); ok((await L.i()).play, tag + '公布時也能重聽'); await ps[0].do('tap("next")'); await when(ps, function (x) { return x.gp === 'tell'; }); v = await V(L); ok(!(await L.i()).play && v.quiet === 'false,false' && v.mic, tag + '聽到一半換下一輪，停播並恢復', v);
  is = await infos(ps); var T2 = ps[is[0].st], k = is[0].st; await T2.do('card(' + is[k].hand[0] + ')'); await T2.do('tap("yes")'); await T2.do('tap("talk")'); await when([T2], function (x) { return x.rec === 'on'; }); await sleep(900); await T2.do('tap("stop")'); await when([T2], function (x) { return x.rec === 'done'; }); await T2.do('tap("send")'); await when(ps, function (x) { return x.clip; });
  var Q = ps[(k + 1) % 3]; if (Q === ps[0]) Q = ps[(k + 2) % 3]; var was = await V(Q); await Q.do('tap("again")'); await Q.do('click("tl-menu")'); await Q.do('press("hall")'); await Q.do('press("hall")'); await sleep(600); v = await V(Q); ok((await Q.i()).screen === 'hall' && !(await Q.i()).play && v.on && v.muted === was.muted && v.mic === !was.muted, tag + '重聽到一半離開房間，語音恢復原本的設定', [was, v]); await clean(ps, tag);
}
/* 說滿 10 秒的錄音要分很多段，掉訊息也要補得齊。時間不加速 */
async function long(mk) {
  var tag = '長錄音：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x, 390, 700, 1); }), is, st, S, t; await room(ps); is = await begin(ps); st = is[0].st || 1; if (!is[0].st) { await ps[0].ev('TaleNet.skip()'); is = await when(ps, function (x) { return x.st === 1 && x.gp === 'tell'; }); } S = ps[st];
  await S.do('card(' + is[st].hand[0] + ')'); await S.do('tap("yes")'); await S.do('tap("talk")'); await when([S], function (x) { return x.rec === 'on'; }); t = Date.now(); ok(await when([S], function (x) { return x.rec === 'done'; }, 13000) && Date.now() - t > 9000, tag + '10 秒自動停'); await all(ps, function (p) { return p.ev('__loss=0.2'); }); t = Date.now(); await S.do('tap("send")'); is = await when(ps, function (x) { return x.clip; }, 30000);
  ok(is && is[0].clipN > 5, tag + '分 ' + (is && is[0].clipN) + ' 段，掉兩成訊息也收齊（' + (Date.now() - t) + ' 毫秒）', await infos(ps)); ok(await ps[0].ev('new Promise(function(r){var a=new Audio(TaleNet.state.clip.url);a.onloadedmetadata=function(){r(a.duration)};a.onerror=function(){r(-1)}})') > 9, tag + '長度是完整的 10 秒'); await clean(ps, tag);
}
/* 每個連線遊戲的房間，語音列都要有連線圖 */
async function maps(mk) {
  var tag = '連線圖：', list = { big2: 'Big2', stairs: 'StairsNet', banqi: 'BanqiNet', draw: 'DrawNet', sketch: 'SketchNet', bluff: 'BluffNet', spy: 'SpyNet', boom: 'BoomNet', avalon: 'AvalonNet', tale: 'TaleNet' };
  await all(Object.keys(list), async function (g) {
    var P = await phone(mk, '阿公', 360, 640, 4); await P.do('press("hall")'); await P.ev('document.getElementById("btn-enter-' + g + '").click()'); await sleep(200); var key = { stairs: 'st', banqi: 'bq', draw: 'dw', sketch: 'dw' }[g]; if (key) for (var act of ['rooms', 'create']) { await P.ev('(function(){var b=[].filter.call(document.querySelectorAll("#' + g + ' [data-' + key + '=' + act + ']"),function(x){return x.offsetParent})[0];if(b)b.click()})()'); await sleep(200); } else if (g !== 'big2') await P.ev(list[g] + '.create()'); await sleep(300);
    if (g === 'big2') { console.log('  （大老二原本就有，另外看）'); await P.close(); return; }
    var see = function (a) { return P.ev('(function(){var b=document.querySelector("#voice-bar-' + g + ' [data-voice-act=' + a + ']");if(!b||b.offsetParent===null)return 0;b.scrollIntoView({block:"center"});var q=b.getBoundingClientRect();if(!b.contains(document.elementFromPoint(q.left+q.width/2,q.top+q.height/2)))return 0;b.click();return 1})()'); };
    await see('enable'); var hit = await until(function () { return see('map'); }, 6000); await sleep(150); ok(hit && await P.ev('!document.getElementById("voice-check-overlay").classList.contains("hidden")'), tag + g + ' 的房間按得到，會打開', hit); await P.shot('map-' + g); await clean([P], tag + g + ' '); await P.close();
  });
}
var SIZES = [[393, 659], [374, 700], [342, 573], [326, 481], [360, 560], [852, 345], [741, 300], [667, 331], [768, 954], [1024, 698], [1180, 750], [374, 810], [320, 454]];
async function view(mk, part) {
  for (var s of SIZES.filter(function (_, k) { return (k > 9 ? k + 3 : k) % 4 === part; })) {
    var tag = '畫面 ' + s.join('×') + '：', P = await phone(mk, '帥氣的阿公', s[0], s[1], 1), out = [], look = async function (l) { await sleep(130); var f = await P.do('fit()'); if (!Array.isArray(f) || f.length) out.push([l, f && f.slice ? f.slice(0, 3) : f]); await P.shot('v' + s[0] + 'x' + s[1] + '-' + l); };
    var put = function (g) { return P.ev('(function(){var N=TaleNet.state,E=TaleEngine;clearTimeout(N.stepTimer);clearInterval(N.timer);var show=function(){N.v=E.view(N.g);N.mine=N.me<0?null:Object.assign({r:N.game,d:N.g.d},E.mine(N.g,N.me));N.due=Date.now()+180000;N.onChange()};' + g + '})()'); };
    await look('首頁'); await P.do('press("help")'); await look('說明'); await P.do('press("back")'); await P.do('press("rooms")'); await P.do('press("create")'); await sleep(100);
    for (var n of [3, 5, 8]) {
      await put('N.phase="room";N.v=null;N.g=null;N.seats=N.seats.slice(0,1);for(var i=1;i<' + n + ';i++)N.seats.push({id:"p"+i,name:["家裡最會唬爛的人","阿嬤","小明"][i%3],avatar:"uncle",on:true,seen:9e15});N.onChange()'); await look(n + '人房間');
      await put('N.who=N.seats.map(function(s){return {id:s.id,name:s.name,avatar:s.avatar}});N.me=0;N.game++;N.g=E.newGame(' + n + ');N.g.st=0;N.phase="playing";show()'); await look(n + '人我出題'); await P.ev('document.querySelector(".tl-card").click()'); await look(n + '人放大'); await P.do('tap("yes")'); await look(n + '人說提示'); await P.do('tap("talk")'); await sleep(500); await look(n + '人錄音'); await sleep(400); await P.do('tap("stop")'); await sleep(500); await look(n + '人錄好');
      await put('E.tell(N.g,0,N.g.hands[0][0]);N.clip={k:"x",n:1,t:"audio/wav",parts:["A"],url:"blob:x"};show()'); await look(n + '人等出圖');
      await put('N.g=E.newGame(' + n + ');N.game++;N.g.st=1;N.g.score=N.g.score.map(function(){return 27});show()'); await look(n + '人別人想'); await put('E.tell(N.g,1,N.g.hands[1][0]);show()'); await look(n + '人出圖'); await put('E.play(N.g,0,N.g.hands[0][0]);E.closePlay(N.g);show()'); await look(n + '人投票'); await P.ev('document.querySelector(".tl-card.own").click()'); await look(n + '人自己的'); await P.do('tap("shut")');
      await put('var a=N.g.table.map(function(t,k){return t.by===1?k:-1}).filter(function(k){return k>=0})[0];N.who.forEach(function(_,i){E.vote(N.g,i,a)});E.closeVote(N.g);show()'); await look(n + '人公布全中'); await P.ev('document.querySelector(".tl-card.ans").click()'); await look(n + '人公布放大'); await P.do('tap("shut")');
      await put('E.next(N.g);N.g.phase="over";N.g.score=N.g.score.map(function(x,i){return i%3?20+i:33});N.g.table=[{c:1,by:0}];N.g.gain=N.g.score.map(function(){return 3});N.phase="over";show()'); await look(n + '人結果'); await P.do('press("peek")');
    }
    ok(!out.length, tag + '全部放得下、沒有互相蓋到', out.slice(0, 6)); await clean([P], tag); await P.close();
  }
}
T.main(async function (mk) {
  if (/^\d$/.test(WHAT)) await full(mk, Number(WHAT)); if (WHAT === 'all') for (var n = 3; n < 9; n++) await full(mk, n);
  for (var x of [['trouble', trouble], ['lossy', lossy], ['voice', voice], ['long', long], ['maps', maps]]) if (WHAT === 'all' || WHAT === x[0]) await x[1](mk);
  for (var v = 0; v < 4; v++) if (WHAT === 'all' || WHAT === 'view' + v) await view(mk, v);
  console.log(bad ? '有 ' + bad + ' 項失敗 ✗' : '全部通過 ✔'); process.exit(bad ? 1 : 0);
}).catch(function (e) { console.error(e); process.exit(1); });
