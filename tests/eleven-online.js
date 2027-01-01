#!/usr/bin/env node
/* 十一點半實際操作測試：用 Chrome 開好幾支模擬手機，按畫面上的按鈕押注、補牌、用手指咪牌。
   用法：node tests/eleven-online.js [all｜2～6（幾個人玩）｜solo（跟電腦玩）｜peek（咪牌手勢）｜trouble（斷線、重新整理、離開）｜lossy（時間到、掉訊息）｜view0～view3（各種螢幕）]
   SHOTS=資料夾 會存截圖   OLD=1 模擬舊 iPad。連線是本機假的，碰不到家人的大廳。時間加速。 */
'use strict';
var T = require('./banqi-online.js'), WHAT = process.argv[2] || 'all', bad = 0, until = T.until, sleep = T.sleep;
function ok(c, name, more) { console.log((c ? '  ✓ ' : '  ✗ ') + name + (c || more == null ? '' : ' — ' + JSON.stringify(more).slice(0, 700))); if (!c) bad++; return !!c; }
function helper() {
  var $ = function (i) { return document.getElementById(i); }, vis = function (e) { return !!e && e.offsetParent !== null; }, c0 = window.mqtt.connect; window.__pub = []; window.__loss = 0; window.__leak = [];
  window.mqtt.connect = function () {
    var c = c0.apply(this, arguments), p = c.publish;
    c.publish = function (t, m) {
      __pub.push([Date.now(), String(m).length]); var o = JSON.parse(m), S = ElevenNet.state, g = S.g;
      if (o.game === 'eleven' && g && o.type === 'view' && o.v.g && o.v.round === S.round && o.v.g.phase === 'play') o.v.g.hands.forEach(function (h, i) { if (h[0] >= 0 && i !== g.dealer && ElevenEngine.kind(g.hands[i]) !== 'bust') __leak.push('公開畫面有暗牌'); });
      if (o.game === 'eleven' && g && o.type === 'view' && g.pend && o.v.g.hands.some(function (h) { return h.indexOf(g.pend.c) >= 0; })) __leak.push('還在咪的牌先公開了');
      if (o.game === 'eleven' && g && o.type === 'mine') { var i = S.who.map(function (w) { return w.id; }).indexOf(t.split('/').pop()); if (i < 0 || (o.r === S.round && o.s.a !== g.hands[i][0]) || (o.s.c >= 0 && (!g.pend || g.pend.p !== i))) __leak.push('暗牌送錯人'); }
      if (window.__loss && o.game === 'eleven' && Math.random() < window.__loss) return; return p.apply(c, arguments);
    }; return c;
  };
  window.D = {
    i: function () { var s = Eleven.debug(), n = ElevenNet.state, v = n.v || {}; return { screen: __mjPerf.state.screen, page: s.page, panel: vis($('ev-panel')) ? $('ev-panel').innerText : '', phase: n.phase, gp: v.phase, ply: v.ply, turn: v.turn, dealer: v.dealer, pend: v.pend, hands: v.hands, money: v.money, bets: v.bets, results: v.results, me: n.me, round: n.round, joined: n.joined, mine: n.mine, rank: n.rank,
      seats: n.seats.map(function (x) { return x.name + (x.on ? '' : '斷'); }), who: n.who.map(function (w) { return w.name; }), ai: n.ai, msg: $('ev-msg').innerText, acts: [].map.call($('ev-acts').querySelectorAll('button:not([disabled])'), function (b) { return b.textContent; }), count: s.count, table: $('ev-seats').innerText, errs: __errs.concat(__leak), peek: ElevenPeek.debug() }; },
    press: function (a, v) { var b = [].slice.call(document.querySelectorAll('#ev-panel [data-evp="' + a + '"]')).filter(function (x) { return vis(x) && !x.disabled && (v == null || x.dataset.v === String(v)); })[0]; if (!b) return false; b.click(); return true; },
    act: function (a) { var b = document.querySelector('#ev-acts [data-ev="' + a + '"]'); if (!vis(b) || b.disabled) return false; b.click(); return true; },
    tapCard: function () { var p = ElevenPeek.debug(); if (!p || !p.mine || !p.ready || p.open || p.held) return false; var a = $('ev-area').getBoundingClientRect(), o = { clientX: a.left + p.x, clientY: a.top + p.y, pointerId: 7, bubbles: true, cancelable: true }; $('ev-cv').dispatchEvent(new PointerEvent('pointerdown', o)); $('ev-cv').dispatchEvent(new PointerEvent('pointerup', o)); return true; },
    /* 真的按按鈕：該押就押、該補就補、咪牌點一下翻開 */
    step: function (slowReady) {
      var n = ElevenNet.state, v = n.v, E = ElevenEngine; if (n.phase !== 'playing' || !v || n.me < 0) return false; if (D.tapCard()) return 'tap'; if (ElevenPeek.busy()) return false;
      if (vis($('ev-panel'))) { if (Eleven.debug().page === 'rank') return D.press('rank-go'); return false; }
      if (D.act('refill')) return 'refill'; if (D.act('go')) return 'go'; if (v.phase === 'bet' && v.dealer !== n.me && !v.bets[n.me]) return D.act('bet-' + [100, 50, 10][Math.floor(Math.random() * 3)]) || D.act('bet-10');
      if (v.phase === 'over' && n.rank) return false; if (v.phase === 'over') return !slowReady && D.act('ready'); if (v.phase !== 'play' || v.turn !== n.me || !n.mine) return false;
      var h = v.hands[n.me].slice(); h[0] = n.mine.a; return D.act(E.points(h) <= 15 ? 'hit' : 'stand');
    },
    fit: function () {
      var r = function (e) { return e.getBoundingClientRect(); }, W = innerWidth, H = innerHeight, bad = [], hit = function (p, q) { return Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1.5; };
      if (vis($('ev-panel'))) { var card = document.querySelector('#ev-panel .st-card'); [].forEach.call(card.querySelectorAll('button,span,small,p,b'), function (e) { var q = r(e), c = r(card); if (q.width && (q.left < c.left - 1 || q.right > c.right + 1)) bad.push('面板裡超出 ' + e.textContent.slice(0, 12)); }); return bad; }
      var parts = []; var tx = function (e) { var g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
      [].forEach.call(document.querySelectorAll('.ev-seat'), function (s) { [].forEach.call(s.querySelectorAll('.pk-card:not(.slot),.ev-av,.host-tag,.ev-id b,.ev-chip,.ev-id i,.ev-hand u'), function (e) { var q = e.tagName === 'U' ? tx(e) : r(e); if (q.width && q.height && (e.textContent || !/^(U|I|B)$/.test(e.tagName))) parts.push([s.id, e.className || e.tagName, e.textContent, q]); }); });
      ['ev-deck', 'ev-left', 'ev-menu', 'ev-msg', 'ev-acts', 'ev-round', 'ev-time'].forEach(function (i) { if ($(i).textContent || i === 'ev-deck') parts.push([i, i, '', r($(i))]); });
      parts.forEach(function (a, i) { var q = a[3]; if (q.left < -1 || q.top < -1 || q.right > W + 1 || q.bottom > H + 1) bad.push(a.slice(0, 3).join() + ' 超出畫面 ' + [q.left, q.top, q.right, q.bottom].map(Math.round)); parts.slice(i + 1).forEach(function (b) { if (a[0] !== b[0] && hit(q, b[3])) bad.push(a.slice(0, 3).join() + ' 蓋到 ' + b.slice(0, 3).join()); }); });
      [].forEach.call(document.querySelectorAll('.ev-seat .pk-card:not(.slot)'), function (e, i, all) { [].slice.call(all, i + 1).forEach(function (o) { if (!document.querySelector('.short') && e.parentNode === o.parentNode && hit(r(e), r(o))) bad.push('同一家的牌疊到'); }); });
      [].forEach.call(document.querySelectorAll('.ev-seat'), function (s) { var v = s.querySelector('.ev-av .avatar'), last = v && r(v).width ? r(v).bottom : 0, em = s.querySelector('.ev-av em'); [].forEach.call(s.querySelectorAll('.host-tag'), function (m) { var q = r(m); if (q.height < 15 || q.top < last - 0.5) bad.push('牌子蓋到上面 ' + s.id + m.textContent); last = q.bottom; if (em && hit(q, r(em))) bad.push('「莊」蓋到牌子 ' + s.id); [].forEach.call(s.querySelectorAll('.ev-id b,.ev-chip,.ev-id i,.pk-card:not(.slot),.ev-hand u'), function (e) { var z = e.tagName === 'U' ? tx(e) : r(e); if (z.width && e.textContent && hit(q, z)) bad.push('牌子蓋到 ' + s.id + e.textContent); }); }); if (v && r(v).width && r(v).width < 14.5) bad.push('頭像太小 ' + s.id + r(v).width); });
      if ($('ev-msg').scrollWidth > $('ev-msg').clientWidth + 1) bad.push('字放不下 ' + $('ev-msg').textContent); [].forEach.call($('ev-acts').querySelectorAll('button'), function (b) { if (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1 || r(b).height < 44) bad.push('按鈕太小 ' + b.textContent + Math.round(r(b).height)); });
      return bad.slice(0, 8);
    },
    rate: function () { var m = 0; __pub.forEach(function (x, i) { var n = 0; for (var j = i; j < __pub.length && __pub[j][0] < x[0] + 1000; j++) n++; m = Math.max(m, n); }); return { max: m, big: Math.max.apply(null, __pub.map(function (x) { return x[1]; })) }; }
  };
}
async function phone(mk, name, w, h, k) {
  var P = await mk(name, w || 390, h || 700, k || 6, true); P.name = name; await P.pre('(' + helper + ')()');
  P.i = function () { return P.ev('D.i()'); }; P.do = function (f) { return P.ev('D.' + f); };
  P.enter = async function () { await until(function () { return P.ev('__mjPerf.state.screen==="hall"'); }, 9000); await P.ev('document.getElementById("btn-enter-eleven").click()'); };
  P.reload = async function () { await P.go(); await P.enter(); };
  await P.go(); await P.ev('__T.enter(' + JSON.stringify(name) + ')'); await P.enter(); return P;
}
function all(ps, f) { return Promise.all(ps.map(f)); }
function infos(ps) { return all(ps, function (p) { return p.i(); }); }
async function room(ps) {
  var A = ps[0]; await A.do('press("rooms")'); await A.do('press("create")');
  for (var k = 1; k < ps.length; k++) { await ps[k].do('press("rooms")'); await until(function () { return ps[k].do('press("join")'); }); await until(async function () { return (await A.i()).seats.length === k + 1; }); }
  return until(async function () { return (await infos(ps)).every(function (x) { return x.joined && x.seats.length === ps.length; }); });
}
async function play(ps, f, ms, wrong) {
  return until(async function () {
    var is = await infos(ps), x = await f(is); if (x) return x;
    if (wrong) is.forEach(function (a) { if (a.err || !a.hands) return; if (a.gp === 'play') a.hands.forEach(function (h, i) { if (h[0] >= 0 && i !== a.dealer && a.turn !== a.dealer && h.length < 2) wrong.push('看得到別人的暗牌'); });
      is.forEach(function (b) { if (a.ply === b.ply && a.round === b.round && a.gp === b.gp && a.gp !== 'bet' && JSON.stringify([a.hands, a.bets, a.turn, a.money, a.dealer]) !== JSON.stringify([b.hands, b.bets, b.turn, b.money, b.dealer])) wrong.push('畫面不同步'); }); });
    await all(ps, function (p) { return p.do('step()'); }); return null;
  }, ms || 60000);
}
async function clean(ps, tag) { for (var p of ps) { var i = await p.i(); ok(i.errs && !i.errs.length, tag + p.name + ' 沒有程式錯誤、暗牌沒外漏', i.errs || i); } }
var NAMES = ['阿公', '阿嬤', '爸爸', '媽媽', '小明', '小美'];

async function full(mk, n) {
  var tag = n + ' 人：', ps = await all(NAMES.slice(0, n), function (x) { return phone(mk, x); }), A = ps[0], wrong = [], dealers = {}, seenRank = 0, shot = {};
  ok(await room(ps), tag + '大家都進得了房間', await infos(ps)); if (n < 5) await A.do('press("ai","1")'); await sleep(200); await A.shot('room-' + n); var size = n + (n < 5 ? 1 : 0);
  ok(!(await ps[1].do('press("net-start")')), tag + '只有房主能開始'); ok(await A.do('press("net-start")'), tag + '房主開始');
  ok(await until(async function () { return (await infos(ps)).every(function (x) { return x.phase === 'playing' && !x.panel && x.who.length === size; }); }), tag + '大家都上桌', await infos(ps));
  var over = await play(ps, async function (is) {
    var a = is[0]; if (a.gp) dealers[a.round] = a.who[a.dealer]; if (is.some(function (x) { return x.page === 'rank'; })) { if (!seenRank++) await A.shot('rank-' + n); }
    if (a.gp === 'over' && a.results && !shot[a.round]) { shot[a.round] = 1; var w = await A.ev('(function(){var g=ElevenNet.state.g,E=ElevenEngine;return g.results.every(function(r,i){return i===g.dealer||(r.times===E.outcome(g.hands[i],g.hands[g.dealer])&&r.chips===r.times*g.bets[i])})&&g.money.every(function(m){return m>=0})})()'); if (w !== true) wrong.push('算錯 ' + JSON.stringify(a.results)); }
    if (a.gp === 'play' && a.pend >= 0 && !shot.p) { shot.p = 1; await sleep(120); await all(ps.slice(0, 2), function (p, k) { return p.shot('peek-' + n + '-' + k); }); }
    return a.round >= size + 2 && is.every(function (x) { return x.round === a.round; });
  }, 150000, wrong);
  ok(over, tag + '一局接一局，玩超過一圈', (await infos(ps)).map(function (x) { return [x.round, x.gp, x.turn, x.pend, x.msg, x.panel, x.acts]; })); ok(!wrong.length, tag + '輸贏算對、每支手機同步、看不到別人的暗牌', wrong.slice(0, 3));
  var ds = Object.keys(dealers).sort(function (a, b) { return a - b; }).slice(0, size).map(function (k) { return dealers[k]; }); ok(new Set(ds).size === size, tag + '一圈裡每個人都當過一次莊', ds); ok(seenRank, tag + '輪完一圈看得到排名');
  var rate = await A.do('rate()'); ok(rate.max <= 10, tag + '房主每秒最多 ' + rate.max + ' 則（上限 10），最大一則 ' + Math.ceil(rate.big / 1024) + ' KB', rate); await clean(ps, tag);
}
async function solo(mk) {
  var tag = '單人：', P = await phone(mk, '阿公', 390, 700, 6), i, saw = {}; await P.shot('ready'); await P.do('press("setup")'); await P.do('press("ai","-1")'); await P.shot('setup'); ok(/2 個/.test((await P.i()).panel), tag + '可以選電腦人數'); await P.do('press("solo")');
  ok(await until(async function () { i = await P.i(); return i.phase === 'playing' && i.who.length === 3; }), tag + '開始', i);
  ok(await play([P], async function (is) { var a = is[0]; saw[a.dealer === a.me ? 'me' : 'ai'] = 1; if (a.gp === 'over' && a.count === 3 && !saw.o) { saw.o = 1; await P.shot('over'); } return a.round >= 7; }, 90000), tag + '一局接一局', await P.i()); ok(saw.me && saw.ai, tag + '我和電腦輪流當莊', saw);
  ok(await play([P], async function (is) { return is[0].gp === 'play' && is[0].turn === is[0].me && is[0].pend < 0; }, 30000), tag + '輪到我'); i = await P.i(); await sleep(1500); ok((await P.i()).turn === i.me, tag + '自己玩可以慢慢想');
  await P.reload(); ok(await P.do('press("resume")'), tag + '重新整理可以繼續上一局'); var j = await until(async function () { var x = await P.i(); return x.gp && x; }); ok(j && j.round === i.round && JSON.stringify(j.hands) === JSON.stringify(i.hands) && JSON.stringify(j.money) === JSON.stringify(i.money), tag + '牌和籌碼都一樣', [i.hands, j && j.hands]);
  await P.ev('ElevenNet.state.g.money=ElevenNet.state.g.money.map(function(m,k){return k===ElevenNet.state.me?0:m})'); ok(await play([P], async function (is) { return is[0].round > i.round && is[0].gp !== 'bet' && is[0].money[is[0].me] >= 0; }, 30000), tag + '輸光可以再領 1000', await P.i());
  await P.do('press("close")'); await P.ev('document.getElementById("ev-menu").click()'); await P.shot('menu'); await P.do('press("hall")'); ok(await until(async function () { return (await P.i()).screen === 'hall'; }), tag + '回大廳'); await clean([P], tag);
}
async function peek(mk) {
  var tag = '咪牌：', P = await phone(mk, '阿公', 390, 700, 1), d; await P.do('press("setup")'); await P.do('press("solo")');
  async function turn() { return until(async function () { var i = await P.i(); if (i.gp === 'play' && i.turn === i.me && i.pend < 0 && !i.peek && i.acts.indexOf('補牌') >= 0) { await P.ev('(function(){var N=ElevenNet.state;N.g.hands[N.me]=[13*0+0];N.mine={a:0,c:-1};N.v.hands[N.me]=[-1];Eleven.debug().peek=0})()'); return true; } if (i.gp !== 'play' || i.turn !== i.me) await P.do('step()'); return false; }, 90000); }
  function mouse(type, x, y) { return P.ev('(function(){var a=document.getElementById("ev-area").getBoundingClientRect(),p=ElevenPeek.debug();if(!p)return false;document.getElementById("ev-cv").dispatchEvent(new PointerEvent(' + JSON.stringify(type) + ',{clientX:a.left+p.x+(' + x + ')*p.k,clientY:a.top+p.y+(' + y + ')*p.k,pointerId:5,bubbles:true,cancelable:true}));return ElevenPeek.debug()})()'); }
  ok(await turn(), tag + '輪到我'); await sleep(450); await P.do('act("hit")'); ok(await until(async function () { d = (await P.i()).peek; return d && d.mine && d.ready; }), tag + '大牌滑到中間', d); await sleep(1300); await P.shot('peek-back');
  await mouse('pointerdown', 90, 140); for (var k = 1; k <= 6; k++) { await mouse('pointermove', 90 - k * 10, 140 - k * 14); await sleep(20); } await P.shot('peek-corner'); d = (await P.i()).peek; ok(d && !d.open && d.held, tag + '從牌角掀起一點，還沒翻開', d);
  await mouse('pointerup', 30, 56); await sleep(500); d = (await P.i()).peek; ok(d && !d.open && Math.abs(d.p.x - 200) < 2, tag + '放手會蓋回去', d); var pl = (await P.i()).ply;
  await mouse('pointerdown', 0, 145); for (k = 1; k <= 14; k++) { await mouse('pointermove', 0, 145 - k * 16); await sleep(16); if (k === 6) await P.shot('peek-edge'); } ok(await until(async function () { return (await P.i()).ply > pl; }), tag + '掀過一半就整張翻開');
  await sleep(300); await P.shot('peek-open'); ok(await until(async function () { return !(await P.i()).peek; }), tag + '飛回門前'); await sleep(200); await P.shot('peek-done');
  ok(await turn(), tag + '再輪到我'); await sleep(450); await P.do('act("hit")'); pl = (await P.i()).ply; ok(await until(async function () { return (await P.i()).ply > pl; }, 14000), tag + '放著不動會自己慢慢掀開', [pl, (await P.i()).peek]); await clean([P], tag);
}
async function trouble(mk) {
  var tag = '狀況：', ps = await all(NAMES.slice(0, 4), function (x) { return phone(mk, x); }), A = ps[0], B = ps[1], C = ps[2], X = ps[3], i, h, r;
  await room([A, B, C]); await A.do('press("net-start")'); await play([A, B, C], async function (is) { return is.every(function (x) { return x.gp === 'play' && x.mine; }); });
  await X.do('press("rooms")'); await until(function () { return X.do('press("join")'); }); ok(await until(async function () { i = await X.i(); return i.phase === 'playing' && i.me === -1 && /觀戰/.test(i.msg) && !i.mine; }), tag + '中途進來先觀戰、看不到暗牌', i); await X.shot('watch');
  h = await B.i(); await B.reload(); await B.do('press("rooms")'); await until(function () { return B.do('press("join")'); }); ok(await until(async function () { i = await B.i(); return i.phase === 'playing' && i.me === h.me && (i.round !== h.round || (i.mine && i.mine.a === h.mine.a)); }), tag + '客人重新整理，回到原位、暗牌一樣', [h, i]);
  h = await A.i(); await A.reload(); ok(await A.do('press("resume-net")'), tag + '房主重新整理後可以回房間'); ok(await until(async function () { var is = await infos([A, B, C]); return is.every(function (x) { return x.phase === 'playing' && x.round === is[0].round && x.ply === is[0].ply; }); }), tag + '房主回來，大家接著玩', (await infos([A, B, C])).map(function (x) { return [x.round, x.ply]; }));
  r = (await A.i()).round; ok(await play([A, B, C, X], async function (is) { return is[3].me >= 0 && is[0].who.length === 4; }, 40000), tag + '觀戰的人下一局就上桌');
  await B.ev('__T.net(false)'); ok(await until(async function () { return /斷線/.test((await A.i()).table); }, 8000), tag + '有人斷線，畫面寫斷線', (await A.i()).table); await A.shot('away'); await A.ev('window.__m=setInterval(function(){var b=document.querySelector("#wait-box .wait-more");if(b&&b.offsetHeight)b.click()},150)');  r = (await A.i()).round;
  ok(await play([A, C, X], async function (is) { return is[0].round >= r + 2; }, 60000), tag + '房主按不等了，電腦代打，不會卡住', (await infos([A, C])).map(function (x) { return [x.round, x.gp, x.msg, x.turn]; })); await A.ev('clearInterval(window.__m)'); await B.ev('__T.net(true)'); ok(await until(async function () { var a = await A.i(); return !/代打|斷線/.test(a.table) && (await B.i()).round === a.round; }, 9000), tag + '連回來就自己玩');
  await A.ev('__T.net(false)'); ok(await until(async function () { return /房主斷線/.test((await C.i()).msg); }, 8000), tag + '房主斷線，客人看得到提示', (await C.i()).msg); await A.ev('__T.net(true)'); ok(await until(async function () { return !/斷/.test((await C.i()).msg) && !/斷/.test((await A.i()).msg); }, 9000), tag + '房主回來就恢復', (await C.i()).msg);
  await C.ev('document.getElementById("ev-menu").click()'); await C.do('press("hall")'); ok(/再按一次/.test((await C.i()).panel), tag + '離開先問一次'); await C.do('press("hall")'); ok(await until(async function () { return (await C.i()).screen === 'hall' && (await A.i()).seats.length === 3; }), tag + '客人離開回大廳');
  ok(await play([A, B, X], async function (is) { return is[0].who.length === 3; }, 40000), tag + '離開的人這局代打，下一局就不在桌上', (await A.i()).who); await A.do('press("close")'); await A.ev('document.getElementById("ev-menu").click()'); await A.shot('menu-net'); await A.do('press("stop")'); await A.do('press("stop")');
  ok(await until(async function () { return (await infos([A, B, X])).every(function (x) { return x.phase === 'room' && /的房間/.test(x.panel); }); }), tag + '房主結束這桌，大家回到房間', (await infos([A, B, X])).map(function (x) { return x.panel; }));
  await A.do('press("hall")'); ok(await until(async function () { return (await infos([B, X])).every(function (x) { return x.joined && x.seats.length === 2; }) && (await all([B, X], function (p) { return p.ev('ElevenNet.isHost()'); })).filter(function (x) { return x === true; }).length === 1; }), tag + '房主離開，換別人當房主，房間還在', await infos([B, X])); await clean(ps, tag);
}
async function lossy(mk) {
  var tag = '掉訊息：', ps = await all(NAMES.slice(0, 3), function (x) { return phone(mk, x, 0, 0, 8); }), A = ps[0], r; await room(ps); await A.do('press("net-start")'); await all(ps, function (p) { return p.ev('window.__loss=0.2'); });
  ok(await play(ps, async function (is) { return is[0].round >= 5; }, 120000), tag + '兩成訊息不見也玩得下去', (await infos(ps)).map(function (x) { return [x.round, x.gp, x.ply, x.msg, x.turn, x.pend]; })); await all(ps, function (p) { return p.ev('window.__loss=0'); });
  r = (await A.i()).round; ok(await until(async function () { return (await A.i()).round >= r + 2; }, 90000), tag + '大家都不按，時間到會自己往下走', (await infos(ps)).map(function (x) { return [x.round, x.gp, x.msg]; })); await clean(ps, tag);
}
var SIZES = [[390, 700], [339, 609], [320, 454], [342, 573], [374, 765], [430, 880], [844, 390], [667, 331], [734, 339], [768, 954], [1024, 700], [1280, 750], [430, 739], [374, 643]];
async function view(mk, part) {
  var P = await phone(mk, '超級長的名字阿公', 390, 700, 1); await P.do('press("setup")'); await P.do('press("solo")'); await until(async function () { return (await P.i()).gp; });
  for (var x of SIZES.filter(function (_, i) { return i % 4 === part; })) {
    await P.size(x[0], x[1]); await sleep(250); var tag = x.join('×') + '：';
    for (var tg of [0, 1, 2]) for (var n of [2, 3, 4, 5, 6]) for (var st of ['bet', 'play', 'over']) { // tg：0 別人都代打、1 我是房主、2 每個人都是房主＋代打（最擠）
      await P.ev('window.__ha=window.__ha||__elevenBridge.hostAvatar;window.__c=0;__elevenBridge.hostAvatar=function(s,y,o){return __ha(s,' + tg + '===2||' + tg + '===1&&!o,' + tg + '===2||o)};Eleven.debug().html={}');
      await P.ev(`(function(){var N=ElevenNet.state,E=ElevenEngine,n=${n},st=${JSON.stringify(st)};clearTimeout(N.stepTimer);N.stepTimer=0;N.lost='';N.who=['超級長的名字阿公','超級長的名字阿嬤','關公','劉備劉備劉備','阿嬤','哥哥哥哥'].slice(0,n).map(function(a,i){return{id:i?'x'+i:N.hostId,name:a,avatar:['uncle','cat','guangong','liubei','aunt','brother'][i]}});N.me=0;N.round=${n}*10+${st.length};
        var hs=[[3,10,14,27],[5,12,25,0,14],[9,20,35],[8,7+13],[26,1,13],[36,11,40,41,1]].slice(0,n).map(function(h){return h.slice()});if(st==='over')hs[0]=[3,10,14,27,9];N.mine={a:3,c:-1};N.g=null;
        N.v={n:n,dealer:1,money:[12350,980,1000,20,1000,0].slice(0,n),bets:(st==='bet'?[0,0,0,0,0,0]:[100,0,50,10,100,10]).slice(0,n),left:23,turn:st==='play'?0:-1,phase:st,ply:1,done:hs.map(function(){return true}),results:st==='over'?hs.map(function(h,i){return{times:1,chips:[300,-1130,100,-10,-100,10][i]}}):null,pend:-1,hands:hs.map(function(h,i){return st==='bet'?[]:st==='over'||i===5?h:[-1].concat(h.slice(1))})};
        N.onChange();var S=Eleven.debug();if(st==='over'){clearInterval(S.counter);S.counter=-1;S.count=n;N.onChange()}})()`); await sleep(90);
      var f = await P.do('fit()'); ok(Array.isArray(f) && !f.length, tag + n + ' 家 ' + st + ['', '（房主）', '（房主代打）'][tg], f); if (tg && (n === 6 || n === 4 || (n === 5 && st === 'play'))) await P.shot('v-' + x.join('x') + '-' + n + '-' + st + '-' + tg);
    }
  }
  await clean([P], '版面：');
}
T.main(async function (mk) {
  if (WHAT === 'all' || WHAT === 'solo') await solo(mk); if (WHAT === 'all' || WHAT === 'peek') await peek(mk);
  for (var n = 2; n <= 6; n++) if (WHAT === 'all' || WHAT === String(n)) await full(mk, n);
  if (WHAT === 'all' || WHAT === 'trouble') await trouble(mk); if (WHAT === 'all' || WHAT === 'lossy') await lossy(mk);
  for (var k = 0; k < 4; k++) if (WHAT === 'all' || WHAT === 'view' + k) await view(mk, k);
}).then(function () { console.log(bad ? bad + ' 項沒過' : '全部通過'); process.exit(bad ? 1 : 0); }, function (e) { console.log(e); process.exit(1); });
