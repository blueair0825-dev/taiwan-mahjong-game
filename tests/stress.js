#!/usr/bin/env node
/* 大量自動對打：找當機、卡住、牌數不對、算錯錢。只測規則程式，不連線、不改任何檔案。
   用法：node tests/stress.js                 跑約 50 秒
         node tests/stress.js 300             跑 300 秒
         node tests/stress.js replay mj 123   重打編號 123 的那一局，印出最後幾步
   種類：mj 麻將對打、score 台數、b2 大老二對打、combo 大老二牌型、seat 大老二換位
   台數、胡牌、大老二牌型都另外照 README 寫了一份（下面 ref 開頭），跟遊戲互相對答案。 */
'use strict';
var path = require('path'), os = require('os');
var W = require('worker_threads');
var MJ = require(path.join(process.env.GAME_DIR || path.join(__dirname, '..'), 'engine.js'));
var B2 = require(path.join(process.env.GAME_DIR || path.join(__dirname, '..'), 'big2-engine.js'));

function seeded(a) {
  a = Math.imul(a ^ 0x9E3779B9, 0x85EBCA6B);
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function Bad(kind, detail) { this.kind = kind; this.detail = detail; }
function need(ok, kind, detail) { if (!ok) throw new Bad(kind, typeof detail === 'function' ? detail() : detail); }
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function pick(r, a) { return a[Math.floor(r() * a.length)]; }
function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
function names(ts) { return ts.map(MJ.tileName).join(' '); }

/* ============ 另外寫的麻將規則 ============ */
function refCounts(ts) { var c = new Array(34).fill(0); ts.forEach(function (t) { c[t]++; }); return c; }
function refSplits(c, n, start) { // 拆成 n 組面子的所有拆法
  while (start < 34 && !c[start]) start++;
  if (start === 34) return n === 0 ? [[]] : [];
  if (!n) return [];
  var out = [], t = start;
  if (c[t] >= 3) {
    c[t] -= 3; refSplits(c, n - 1, t).forEach(function (r) { out.push([['T', t]].concat(r)); }); c[t] += 3;
  }
  if (t < 27 && t % 9 < 7 && c[t + 1] && c[t + 2]) {
    c[t]--; c[t + 1]--; c[t + 2]--;
    refSplits(c, n - 1, t).forEach(function (r) { out.push([['S', t]].concat(r)); });
    c[t]++; c[t + 1]++; c[t + 2]++;
  }
  return out;
}
function refDecomp(hand, meldN) {
  var c = refCounts(hand), out = [];
  if (hand.length !== (5 - meldN) * 3 + 2) return out;
  for (var p = 0; p < 34; p++) if (c[p] >= 2) {
    c[p] -= 2;
    refSplits(c, 5 - meldN, 0).forEach(function (s) { out.push({ pair: p, sets: s }); });
    c[p] += 2;
  }
  return out;
}
function refWin(hand, meldN) { return refDecomp(hand, meldN).length > 0; }
function refWaits(hand, meldN) {
  var c = refCounts(hand), out = [];
  for (var t = 0; t < 34; t++) if (c[t] < 4 && refWin(hand.concat([t]), meldN)) out.push(t);
  return out;
}
function refScore(o) { // 照 README 台數表
  var before = o.handTiles.slice(); before.splice(before.indexOf(o.winTile), 1);
  var single = refWaits(before, o.melds.length).length === 1, best = -1;
  refDecomp(o.handTiles, o.melds.length).forEach(function (d) {
    var all = d.sets.map(function (s) { return { k: s[0], t: s[1], dark: true }; }), tai = 0;
    o.melds.forEach(function (m) {
      all.push({ k: m.type === 'chi' ? 'S' : 'T', t: Math.min.apply(null, m.tiles), dark: m.type === 'ankong' });
    });
    var open = o.melds.filter(function (m) { return m.type !== 'ankong'; }).length;
    if (o.isDealer || o.dealerTai) tai += 1 + 2 * o.dealerStreak;
    if (o.tianHu || o.diHu || o.renHu) tai += 8;
    else if (!open && o.selfDraw) tai += 3;
    else tai += (o.selfDraw ? 1 : 0) + (!open ? 1 : 0);
    if (o.melds.length === 5 && open >= 4) tai += o.selfDraw ? 1 : 2;
    var seat = 27 + o.seatWind, round = 27 + o.prevailingWind;
    var trips = all.filter(function (s) { return s.k === 'T'; }).map(function (s) { return s.t; });
    function has(t) { return trips.indexOf(t) >= 0; }
    if (!trips.length && !single && d.pair < 31 && d.pair !== seat && d.pair !== round) tai += 2;
    if (trips.length === 5) tai += 4;
    var kinds = new Set(all.map(function (s) { return s.t >= 27 ? 'z' : Math.floor(s.t / 9); }));
    kinds.add(d.pair >= 27 ? 'z' : Math.floor(d.pair / 9));
    var z = kinds.delete('z');
    if (!kinds.size) tai += 8; else if (kinds.size === 1) tai += z ? 4 : 8;
    var dr = [31, 32, 33].filter(has).length;
    tai += dr === 3 ? 8 : dr === 2 && d.pair >= 31 ? 4 : dr;
    var wd = [27, 28, 29, 30].filter(has).length;
    if (wd === 4) tai += 8;
    else if (wd === 3 && d.pair >= 27 && d.pair < 31) tai += 4;
    else tai += (has(seat) ? 1 : 0) + (has(round) ? 1 : 0);
    o.flowers.forEach(function (f) { if ((f - 34) % 4 === o.seatWind) tai++; });
    var sp = o.flowers.filter(function (f) { return f < 38; }).length;
    if (sp === 4 || o.flowers.length - sp === 4) tai += 2;
    // 暗刻：胡別人的牌，那張若非靠它才成刻就仍算暗刻（有別的面子或將眼可以放那張）
    var dark = all.filter(function (s) { return s.k === 'T' && s.dark; }).length;
    if (!o.selfDraw && d.sets.some(function (s) { return s[0] === 'T' && s[1] === o.winTile; }) &&
        refCounts(o.handTiles)[o.winTile] === 3) dark--;
    tai += dark >= 5 ? 8 : dark === 4 ? 5 : dark === 3 ? 2 : 0;
    if (single) tai++;
    ['haitei', 'houtei', 'kongDraw', 'robKong'].forEach(function (k) { if (o[k]) tai++; });
    best = Math.max(best, tai);
  });
  return best;
}

/* ============ 麻將對打 ============ */
function mjCheck(g, ctx) {
  var bag = g.wall.slice(), active = g.phase === 'discard' || g.phase === 'claim' || g.phase === 'robkong';
  g.players.forEach(function (p) {
    bag = bag.concat(p.hand, p.flowers, p.discards);
    p.melds.forEach(function (m) { bag = bag.concat(m.tiles); });
  });
  need(bag.length === 144, '牌數不是 144', '共 ' + bag.length + ' 張');
  var c = new Array(42).fill(0); bag.forEach(function (t) { c[t]++; });
  for (var t = 0; t < 42; t++) need(c[t] === (t < 34 ? 4 : 1), '某種牌張數不對', MJ.tileName(t) + ' 有 ' + c[t] + ' 張');
  need(g.wall.length >= 16, '摸進保留的 16 張', '剩 ' + g.wall.length);
  need(sum(g.players.map(function (p) { return p.score; })) === ctx.total, '四家金額加起來不對',
    function () { return g.players.map(function (p) { return p.score; }).join(','); });
  g.players.forEach(function (p, s) {
    need(!p.hand.some(MJ.isFlower), '花牌留在手上沒補', p.name);
    if (!active) return;
    var n = p.hand.length + p.melds.length * 3, want = 16 + (s === g.current && g.phase !== 'claim' ? 1 : 0);
    need(n === want, '手牌張數不對', p.name + ' 換算 ' + n + ' 張，應該 ' + want + '（' + g.phase + '）');
  });
  if (active) for (var s = 0; s < 4; s++) {
    var v = JSON.stringify(g.viewFor(s));
    var o = JSON.parse(v);
    need(!o.settlement && !/"hand":|"wall":|"reveal":/.test(v), '畫面資料洩漏別人的牌', '座位 ' + s);
    o.players.forEach(function (p, i) {
      if (i !== s) p.melds.forEach(function (m) {
        need(m.type !== 'ankong' || m.tiles.every(function (x) { return x === null; }), '別人看得到暗槓', '座位 ' + i);
      });
    });
    need(!(o.lastEvent && o.lastEvent.type === 'ankong' && o.lastEvent.seat !== s && o.lastEvent.tile !== null), '別人看得到暗槓', '事件');
    need(o.claimOptions === null || g.phase !== 'discard', '不該有吃碰按鈕', g.phase);
  }
}
function mjClaims(g) { // 有人打牌後，誰能吃碰槓胡，跟另外寫的規則比
  if (g.phase !== 'claim') return;
  var t = g.lastDiscard.tile, from = g.lastDiscard.from, c;
  for (var s = 0; s < 4; s++) {
    var o = g.claimOptions[s] || {}, h = g.players[s].hand, n = g.players[s].melds.length;
    if (s === from) { need(!Object.keys(o).length, '自己打的牌自己能吃碰', ''); continue; }
    c = refCounts(h);
    var left = g.wall.length - 16 > 0, next = s === (from + 1) % 4;
    need(!!o.hu === refWin(h.concat([t]), n), '能不能胡判斷錯', names(h) + ' + ' + MJ.tileName(t));
    need(!!o.pong === c[t] >= 2, '能不能碰判斷錯', names(h));
    need(!!o.kong === (c[t] >= 3 && left && !next && !refWaits(h, n).length), '能不能槓判斷錯', names(h) + ' + ' + MJ.tileName(t));
    var chi = [];
    if (next && t < 27) [[-2, -1], [-1, 1], [1, 2]].forEach(function (d) {
      var a = t + d[0], b = t + d[1], base = t - t % 9;
      if (a >= base && b < base + 9 && c[a] && c[b]) chi.push([a, b]);
    });
    need(same(o.chi || [], chi), '能不能吃判斷錯', names(h) + ' + ' + MJ.tileName(t));
  }
}
function mjSettle(g, before, ctx) {
  var st = g.settlement, d = g.players.map(function (p, i) { return p.score - before[i]; });
  need(st && same(d, st.payments), '結算金額沒加對', d + ' / ' + (st && st.payments));
  if (st.type === 'draw') { need(same(d, [0, 0, 0, 0]), '流局有輸贏', d.join()); need(g.wall.length === 16, '還有牌就流局', g.wall.length); return; }
  var w = st.winner, p = g.players[w];
  need(refWin(p.hand, p.melds.length), '沒胡卻算胡', names(p.hand));
  need(st.totalTai === sum(st.items.map(function (x) { return x.tai; })), '台數加總不對', '');
  need(st.amount === g.money.base + st.totalTai * g.money.perTai, '底＋台 金額不對', st.amount);
  if (!st.selfDraw) need(st.payments[st.discarder] === -st.amount && st.payments[w] === st.amount, '放槍付錢不對', st.payments.join());
  else for (var s = 0; s < 4; s++) if (s !== w) {
    var extra = s === g.dealer ? (1 + 2 * g.dealerStreak) * g.money.perTai : 0;
    need(st.payments[s] === -(st.amount + extra), '自摸付錢不對', st.payments.join() + ' 莊 ' + g.dealer);
  }
  var nm = st.items.map(function (x) { return x.name; });
  function on(n) { return nm.indexOf(n) >= 0; }
  var tai = refScore({ handTiles: p.hand, melds: p.melds, flowers: p.flowers, seatWind: (w - g.dealer + 4) % 4,
    prevailingWind: g.prevailingWind, isDealer: w === g.dealer, dealerTai: !st.selfDraw && st.discarder === g.dealer,
    dealerStreak: g.dealerStreak, selfDraw: st.selfDraw, winTile: st.winTile, tianHu: on('天胡'), diHu: on('地胡'), renHu: on('人胡'),
    haitei: st.selfDraw && g.wall.length === 16 && ctx.lastDrawn, houtei: !st.selfDraw && !ctx.rob && g.wall.length === 16,
    kongDraw: ctx.kong && st.selfDraw, robKong: ctx.rob });
  need(tai === st.totalTai, '台數跟說明書不同', function () {
    return '遊戲 ' + st.totalTai + '（' + st.items.map(function (x) { return x.name + x.tai; }).join('+') + '）、另算 ' + tai +
      '；手牌 ' + names(p.hand) + '｜門前 ' + p.melds.map(function (m) { return m.type + ':' + names(m.tiles); }).join(' ') + '｜胡 ' + MJ.tileName(st.winTile);
  });
  need(same(st.reveal.wall, g.wall.slice().reverse()), '結算公開的牌牆不對', '');
}
function cloneGame(g, rng) { // 跟換房主同一種做法：整桌存成文字再讀回來
  var s = JSON.parse(JSON.stringify(g));
  var n = new MJ.Game({ players: s.players, roundsTotal: s.roundsTotal, aiLevel: s.aiLevel, money: s.money, rng: rng });
  return Object.assign(n, s);
}
function mjGame(seed, log, stat) {
  var r = seeded(seed), wild = r() < 0.5, level = pick(r, ['easy', 'easy', 'normal', 'normal', 'hard']);
  var money = { base: pick(r, [0, 50, 100]), perTai: pick(r, [1, 20, 100]) };
  var g = new MJ.Game({ players: ['甲', '乙', '丙', '丁'].map(function (n, i) { return { name: n, isAI: !wild || r() < 0.4 }; }),
    roundsTotal: r() < 0.15 ? 4 : 1, startDealer: Math.floor(r() * 4), rng: seeded(seed + 7e6), money: money, aiLevel: level });
  var ctx = { total: 4 * g.money.startScore, kong: false, rob: false, lastDrawn: false }, hands = 0;
  g.startHand();
  if (g.phase === 'discard') need(g.players[g.dealer].hand.length === 17, '莊家不是 17 張', '');
  for (;;) {
    var before = g.players.map(function (p) { return p.score; }), steps = 0;
    ctx.kong = ctx.rob = ctx.lastDrawn = false;
    mjCheck(g, ctx);
    while (g.phase !== 'over') {
      need(++steps < 1500, '牌局卡住', g.phase);
      if (r() < 0.02) { g = cloneGame(g, seeded(seed + steps)); log.push('換房主'); stat.swap++; }
      if (r() < 0.03) { var x = pick(r, g.players), k = pick(r, ['autoplay', 'away']); x[k] = !x[k]; stat.away++; log.push(x.name + ' ' + k + '=' + x[k]); }
      if (r() < 0.05) mjCheat(g, r, stat);
      var wall = g.wall.length, ph = g.phase, evBefore = g.lastEvent, meldsBefore = sum(g.players.map(function (p) { return p.melds.filter(function (m) { return /kong/.test(m.type); }).length; }));
      var wasRob = g.phase === 'robkong', drew;
      mjStep(g, r, log);
      var kongs = sum(g.players.map(function (p) { return p.melds.filter(function (m) { return /kong/.test(m.type); }).length; }));
      if (g.phase === 'over') { ctx.rob = wasRob && g.settlement.type === 'win'; }
      else {
        if (kongs > meldsBefore) ctx.kong = true; // 槓後補牌
        else if (g.lastEvent !== evBefore && ['discard', 'draw', 'pong', 'chi'].indexOf(g.lastEvent.type) >= 0) ctx.kong = false;
        if (g.phase === 'discard') ctx.lastDrawn = g.drawnTile !== null && g.wall.length === 16;
      }
      mjCheck(g, ctx); mjClaims(g);
      if (g.phase === 'discard' && r() < 0.01) mjHint(g, stat);
    }
    mjSettle(g, before, ctx); hands++; stat.hands++; stat[g.settlement.type === 'draw' ? 'draws' : 'wins']++;
    var dl = g.dealer, st = g.dealerStreak, stay = g.settlement.type === 'draw' || g.settlement.winner === dl;
    var res = g.nextHand();
    need(g.dealer === (stay ? dl : (dl + 1) % 4) && g.dealerStreak === (stay ? st + 1 : 0), '換莊連莊不對', '');
    if (res === 'matchOver') { need(g.prevailingWind === g.roundsTotal, '比賽太早結束', ''); break; }
    need(hands < 400, '比賽打不完', '');
  }
}
function mjStep(g, r, log) {
  function act(seat, a, ok) { log.push(g.players[seat] .name + ' ' + a); need(ok, '合法動作被拒絕', g.players[seat].name + ' ' + a); }
  if (g.phase === 'claim' || g.phase === 'robkong') {
    var wait = Object.keys(g.claimOptions).map(Number).filter(function (s) { return !g.claimResponses[s]; });
    need(wait.length, '沒人能動作', g.phase);
    var s = pick(r, wait), o = g.claimOptions[s];
    if (MJ.isAutoSeat(g, s) || r() < 0.4) {
      var a = MJ.aiClaimResponse(g, s); act(s, '電腦回應 ' + JSON.stringify(a), g.respondClaim(s, a));
    } else {
      var ch = [{ kind: 'pass' }];
      if (o.hu) ch.push({ kind: 'hu' }, { kind: 'hu' });
      if (o.pong) ch.push({ kind: 'pong' }); if (o.kong) ch.push({ kind: 'kong' });
      (o.chi || []).forEach(function (c) { ch.push({ kind: 'chi', chiTiles: c }); });
      var b = pick(r, ch); act(s, JSON.stringify(b), g.respondClaim(s, b));
    }
    return;
  }
  need(g.phase === 'discard', '奇怪的階段', g.phase);
  var c = g.current, so = g.selfOptions(c), p = g.players[c];
  if (g.drawnTile !== null) need(so.hu === refWin(p.hand, p.melds.length), '能不能自摸判斷錯', names(p.hand));
  if (MJ.isAutoSeat(g, c)) { log.push(p.name + ' 電腦打 ' + names(p.hand)); need(MJ.stepAI(g), '電腦不動作', p.name); return; }
  if (so.hu && r() < 0.8) { act(c, '自摸', g.declareSelfHu(c)); return; }
  if (so.ankong.length && r() < 0.7) { act(c, '暗槓', g.declareAnkong(c, pick(r, so.ankong))); return; }
  if (so.addkong.length && r() < 0.7) { act(c, '加槓', g.declareAddkong(c, pick(r, so.addkong))); return; }
  var t = r() < 0.75 ? MJ.aiChooseDiscard(g, c) : pick(r, p.hand);
  act(c, '打 ' + MJ.tileName(t), g.discard(c, t));
}
function mjCheat(g, r, stat) { // 網路亂送、連按兩下、不是自己的回合：都不能有作用
  var s = Math.floor(r() * 4), was = JSON.stringify(g), did = [];
  if (g.phase !== 'discard' || g.current !== s) did.push(['不是自己的回合打牌', g.discard(s, g.players[s].hand[0])], ['不是自己的回合自摸', g.declareSelfHu(s)]);
  else {
    var not = -1; for (var t = 0; t < 34; t++) if (g.players[s].hand.indexOf(t) < 0) not = t;
    did.push(['打出沒有的牌', g.discard(s, not)], ['暗槓沒有的牌', g.declareAnkong(s, not)], ['亂加槓', g.declareAddkong(s, 9)]);
    if (!g.selfOptions(s).hu) did.push(['沒胡喊自摸', g.declareSelfHu(s)]);
  }
  var o = g.claimOptions[s] || {};
  if (g.phase !== 'discard') ['hu', 'pong', 'kong'].forEach(function (k) { if (!o[k]) did.push(['不能' + k + '卻' + k, g.respondClaim(s, { kind: k })]); });
  if (g.phase !== 'discard' && o.chi) did.push(['吃錯牌', g.respondClaim(s, { kind: 'chi', chiTiles: [40, 41] })], ['吃沒帶牌', g.respondClaim(s, { kind: 'chi' })]);
  did.forEach(function (x) { need(!x[1], '不合法動作被接受', x[0]); });
  need(JSON.stringify(g) === was, '不合法動作改到牌局', did.map(function (x) { return x[0]; }).join('、'));
  stat.cheat += did.length;
}
function mjHint(g, stat) {
  var was = JSON.stringify(g), h = MJ.discardHint(g.viewFor(g.current));
  need(JSON.stringify(g) === was, '提示改到牌局', '');
  if (h && h.tile != null) need(g.players[g.current].hand.indexOf(h.tile) >= 0, '提示叫人打沒有的牌', '');
  stat.hints++;
}
function mjScore(seed, log) { // 直接湊出胡牌（大牌也常出現），比台數和聽牌
  var r = seeded(seed), left = new Array(34).fill(4), hand = [], melds = [];
  var pool = pick(r, [[0, 34], [0, 34], [0, 9], [9, 18], [27, 34], [18, 34]]), tripBias = r();
  function rnd() { return pool[0] + Math.floor(r() * (pool[1] - pool[0])); }
  var open = Math.floor(r() * 6), n = 0, guard = 0, lastSet = null;
  while (n < 5 && guard++ < 400) {
    var t = rnd(), trip = r() < tripBias || t >= 27, ts = trip ? [t, t, t] : [t, t + 1, t + 2];
    if (!trip && t % 9 > 6) continue;
    var kong = trip && n < open && r() < 0.3; if (kong) ts.push(t);
    ts.forEach(function (x) { left[x]--; });
    if (ts.some(function (x) { return left[x] < 0; })) { ts.forEach(function (x) { left[x]++; }); continue; }
    if (n < open) melds.push({ type: kong ? pick(r, ['kong', 'ankong', 'addkong']) : trip ? 'pong' : 'chi', tiles: ts, from: 1, claimed: t });
    else hand = hand.concat(ts);
    n++;
  }
  for (guard = 0; guard < 100; guard++) { var p = rnd(); if (left[p] >= 2) { hand.push(p, p); break; } }
  if (n < 5 || guard >= 100) return;
  var win = pick(r, hand), self = r() < 0.5, dealer = r() < 0.3, sw = dealer ? 0 : 1 + Math.floor(r() * 3);
  var fl = [34, 35, 36, 37, 38, 39, 40, 41].filter(function () { return r() < 0.35; });
  var o = { handTiles: hand.sort(function (a, b) { return a - b; }), melds: melds, flowers: fl, seatWind: sw, prevailingWind: Math.floor(r() * 4), isDealer: dealer,
    dealerTai: dealer || (!self && r() < 0.3), dealerStreak: Math.floor(r() * 4), selfDraw: self, winTile: win,
    haitei: self && r() < 0.1, houtei: !self && r() < 0.1, kongDraw: self && r() < 0.1, robKong: false };
  log.push(JSON.stringify(o));
  var a = MJ.scoreHand(o), b = refScore(o);
  need(a && a.total === b, '台數跟說明書不同', function () {
    return '遊戲 ' + (a && a.total + '（' + a.items.map(function (x) { return x.name + x.tai; }).join('+') + '）') + '、另算 ' + b + '；手牌 ' + names(o.handTiles) +
      '｜門前 ' + melds.map(function (m) { return m.type + ':' + names(m.tiles); }).join(' ') + '｜' + (self ? '自摸 ' : '胡 ') + MJ.tileName(win) + '｜花 ' + names(fl);
  });
  var bf = hand.slice(); bf.splice(bf.indexOf(win), 1);
  need(same(MJ.waitingTiles(bf, melds.length), refWaits(bf, melds.length)), '聽牌算錯', function () {
    return names(bf) + '：遊戲 ' + names(MJ.waitingTiles(bf, melds.length)) + '、另算 ' + names(refWaits(bf, melds.length));
  });
  var x = hand.slice(); x[Math.floor(r() * x.length)] = rnd(); // 換掉一張，多半不能胡
  need(MJ.isWinningHand(x, melds.length) === refWin(x, melds.length), '胡牌判定錯', names(x));
}

/* ============ 另外寫的大老二規則 ============ */
var SEQ = [[14, 15, 3, 4, 5]]; for (var q = 3; q <= 10; q++) SEQ.push([q, q + 1, q + 2, q + 3, q + 4]); SEQ.push([15, 3, 4, 5, 6]);
function rk(c) { return Math.floor(c / 4) + 3; }
function refCombo(cs) { // [種類, 大小…]；同種類比後面的數字
  var by = {}, i; cs.forEach(function (c) { by[rk(c)] = (by[rk(c)] || 0) + 1; });
  var ks = Object.keys(by).map(Number).sort(function (a, b) { return by[b] - by[a]; }), n = cs.length;
  if (n === 1) return ['1', cs[0]];
  if (n === 2) return ks.length === 1 ? ['2', ks[0], Math.max(cs[0] % 4, cs[1] % 4)] : null;
  if (n === 3) return ks.length === 1 ? ['3', ks[0]] : null;
  if (n !== 5) return null;
  if (by[ks[0]] === 4) return ['four', ks[0]];
  if (by[ks[0]] === 3) return by[ks[1]] === 2 ? ['full', ks[0]] : null;
  var key = ks.slice().sort().join();
  for (i = 0; i < SEQ.length; i++) if (SEQ[i].slice().sort().join() === key) break;
  if (i === SEQ.length) return null;
  var flush = cs.every(function (c) { return c % 4 === cs[0] % 4; });
  var top = i === SEQ.length - 1 ? 15 : SEQ[i][4]; // 23456 比老二，其他比最後一張
  var s = cs.filter(function (c) { return rk(c) === top; })[0] % 4;
  return [flush ? 'sf' : 'st', i, s];
}
function refBeats(a, b) { // b=桌上
  if (!a) return false; if (!b) return true;
  var bomb = { four: 1, sf: 2 };
  if (bomb[a[0]] && !bomb[b[0]]) return true;
  if (bomb[a[0]] && bomb[b[0]] && a[0] !== b[0]) return bomb[a[0]] > bomb[b[0]];
  if (a[0] !== b[0]) return false;
  for (var i = 1; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function refPlayOk(hand, sel, table, first) {
  if (!sel.length || (first && sel.indexOf(0) < 0)) return false;
  var c = refCombo(sel); if (!c) return false;
  if (sel.length === 3 && hand.length !== 3) return false;
  if (sel.length === 3 && table) return false; // 三條只能領出
  return refBeats(c, table);
}
function refConnectOk(hand, sel, tableCards) {
  var all = tableCards.concat(sel);
  if (!sel.length || all.length > 5 || !refCombo(all)) return false;
  return all.length !== 3 || sel.length === hand.length;
}
function subsets(h, n) {
  var out = []; (function go(i, a) { if (a.length === n) { out.push(a); return; } for (; i < h.length; i++) go(i + 1, a.concat(h[i])); })(0, []); return out;
}
function key(cs) { return cs.slice().sort(function (a, b) { return a - b; }).join(); }
function b2Check(g) {
  var all = [].concat.apply([], g.hands);
  g.history.forEach(function (h) { h.forEach(function (e) { all = all.concat(e.cards); }); });
  need(all.length === 52 && new Set(all).size === 52, '大老二不是 52 張', all.length);
}
function b2Game(seed, log, stat) {
  var r = seeded(seed), v = r() < 0.5 ? 'idiot' : 'normal', noise = pick(r, [0, 0.3, 1]);
  var g = B2.createGame(B2.deal(r), { variant: v }), steps = 0;
  need(g.hands[g.turn].indexOf(0) >= 0, '不是梅花 3 先出', '');
  while (!g.finished) {
    need(++steps < 600, '大老二卡住', '');
    if (r() < 0.05) { g = JSON.parse(JSON.stringify(g)); stat.swap++; }
    var s = g.turn, h = g.hands[s], tb = g.current && refCombo(g.current.cards), can = v === 'idiot' && B2.connectAllowed(g.current, g.currentSeat, s);
    need(!g.current || g.currentSeat !== s, '輪到自己壓自己的牌', '');
    if (r() < 0.12) { // 全部出法逐一核對
      var mine = {}, his = {};
      [1, 2, 3, 5].forEach(function (n) { subsets(h, n).forEach(function (c) { if (refPlayOk(h, c, tb, g.firstPlay)) mine[key(c)] = 1; }); });
      B2.legalPlays(h, g.current, g.firstPlay).forEach(function (c) { his[key(c.cards)] = 1; });
      need(same(Object.keys(mine).sort(), Object.keys(his).sort()), '可以出的牌算錯', function () {
        return '手牌 ' + h.map(B2.cardName) + '｜桌上 ' + (g.current ? g.current.cards.map(B2.cardName) : '無') + '｜遊戲 ' + Object.keys(his).length + ' 種、另算 ' + Object.keys(mine).length + ' 種'; });
      if (can) {
        mine = {}; his = {};
        [1, 2, 3, 4].forEach(function (n) { subsets(h, n).forEach(function (c) { if (refConnectOk(h, c, g.current.cards)) mine[key(c)] = 1; }); });
        B2.legalConnects(h, g.current).forEach(function (c) { his[key(c.connect.added)] = 1; });
        need(same(Object.keys(mine).sort(), Object.keys(his).sort()), '可以接的牌算錯', function () {
          return '手牌 ' + h.map(B2.cardName) + '｜桌上 ' + g.current.cards.map(B2.cardName) + '｜遊戲 ' + Object.keys(his).length + ' 種、另算 ' + Object.keys(mine).length + ' 種'; });
      }
      stat.legal++;
    }
    for (var k = 0; k < 2; k++) { // 亂選牌：接受與否要跟規則一致
      var sel = h.filter(function () { return r() < 0.3; }).slice(0, 5), was = JSON.stringify(g), t2 = JSON.parse(was);
      var ok = B2.applyPlay(t2, s, sel).ok;
      need(ok === refPlayOk(h, sel, tb, g.firstPlay), '出牌檢查錯', sel.map(B2.cardName) + ' 壓 ' + (g.current ? g.current.cards.map(B2.cardName) : '無') + ' 遊戲說' + ok);
      if (!ok) need(JSON.stringify(t2) === was, '不能出的牌改到牌局', '');
      need(!B2.applyPlay(t2 = JSON.parse(was), (s + 1) % 4, [g.hands[(s + 1) % 4][0]]).ok && JSON.stringify(t2) === was, '不是自己的回合能出牌', '');
      stat.cheat += 2;
    }
    var left = g.hands.map(function (x) { return x.length; }), c = null, res;
    if (r() < noise) {
      var a = B2.legalPlays(h, g.current, g.firstPlay), b = can ? B2.legalConnects(h, g.current) : [];
      c = r() < 0.15 && g.current ? null : pick(r, a.concat(b)) || null;
    } else c = B2.aiChoose(h, g.current, g.firstPlay, { oppMinRemaining: Math.min.apply(null, left.filter(function (_, i) { return i !== s; })),
      nextRemaining: left[(s + 1) % 4], canConnect: can });
    log.push('座位' + s + (c ? (c.connect ? ' 接 ' + c.connect.added.map(B2.cardName) : ' 出 ' + c.cards.map(B2.cardName)) : ' 不要'));
    if (!c && !g.current) need(false, '領出時電腦不出牌', h.map(B2.cardName).join());
    if (c && !c.connect) need(refPlayOk(h, c.cards, tb, g.firstPlay), '電腦出不合規則的牌', c.cards.map(B2.cardName).join());
    var had = g.current, hadSeat = g.currentSeat, passes = g.passCount;
    res = !c ? B2.applyPass(g, s) : B2.applyPlay(g, s, c.connect ? c.connect.added : c.cards, c.connect ? { connect: true } : null);
    need(res.ok, '合法出牌被拒絕', res.reason);
    if (!c && passes === 2) need(g.turn === hadSeat && !g.current, '三家不要後不是原來那家領出', '');
    else if (!g.finished) need(g.turn === (s + 1) % 4, '輪到的人不對', '');
    b2Check(g);
  }
  need(g.hands[g.winner].length === 0, '還有牌就贏了', '');
  stat.b2++;
  var amt = pick(r, [[50, 30, 20], [100, 50, 10], [0, 0, 0], [7, 7, 7]]), st = B2.settle(g.hands, g.winner, amt), pays = 0;
  var ls = [0, 1, 2, 3].filter(function (x) { return x !== g.winner; }).sort(function (a, b) {
    return g.hands[b].length - g.hands[a].length || Math.max.apply(null, g.hands[b]) - Math.max.apply(null, g.hands[a]); });
  ls.forEach(function (seat, i) {
    var hd = g.hands[seat], times = (hd.length >= 8) + (hd.length >= 10) + hd.filter(function (x) { return rk(x) === 15; }).length;
    var pay = amt[i] * (1 + times); pays += pay;
    need(st.losers[i].seat === seat && st.losers[i].pay === pay, '大老二付錢不對', '座位' + seat + ' 剩 ' + hd.map(B2.cardName) + ' 應付 ' + pay + ' 遊戲算 ' + (st.bySeat[seat] || {}).pay);
  });
  need(st.winnerGain === pays, '贏家收的錢不對', st.winnerGain + '/' + pays);
  var pt = MJ.lbBig2Points(g.winner, st.losers).points;
  need(sum(pt) === 0 && pt[g.winner] === 30 && pt[ls[0]] === -15 && pt[ls[2]] === -5, '大老二排行榜分數不對', pt.join());
}
function b2Combo(seed, log) { // 任意兩組 5 張比大小；小→大不能互相矛盾
  var r = seeded(seed), d = B2.buildDeck(r), n = pick(r, [1, 2, 5, 5, 5]);
  function make() {
    if (n < 5) return subsets(d.slice(0, 14), n).filter(refCombo)[0];
    var a = pick(r, SEQ), s = Math.floor(r() * 4), fl = r() < 0.4, k = pick(r, [0, 1, 2]);
    if (k === 0) return a.map(function (x) { return (x - 3) * 4 + (fl ? s : Math.floor(r() * 4)); });
    var x = Math.floor(r() * 13), y = (x + 1 + Math.floor(r() * 12)) % 13;
    return k === 1 ? [x * 4, x * 4 + 1, x * 4 + 2, y * 4 + 1, y * 4 + 3] : [x * 4, x * 4 + 1, x * 4 + 2, x * 4 + 3, y * 4 + s];
  }
  var a = make(), b = make(); if (!a || !b || a.some(function (x) { return b.indexOf(x) >= 0; })) return; // 同一張牌不會在兩家
  log.push(a.map(B2.cardName) + ' / ' + b.map(B2.cardName));
  need(B2.beats(B2.classify(a), B2.classify(b)) === refBeats(refCombo(a), refCombo(b)), '牌型大小比錯', log[log.length - 1]);
  var z = d.slice(0, pick(r, [1, 2, 3, 4, 5, 6]));
  need(!!B2.classify(z) === !!refCombo(z), '牌型判斷錯', z.map(B2.cardName).join());
}
function b2Seat(seed) { // 觀戰換位、換房主順序：人不能不見、不能重複、不能擠掉別人
  var r = seeded(seed), id = 0;
  var seats = [0, 1, 2, 3].map(function (i) {
    if (r() < 0.1) return null; if (r() < 0.3) return { clientId: 'ai-' + i, name: '電腦' + i, ai: true, connected: true, money: 5 };
    return { clientId: 'p' + id++, name: '人' + i, ai: false, connected: r() < 0.8, rest: r() < 0.25, left: r() < 0.15, gone: r() < 0.15, auto: r() < 0.2, money: i * 10 };
  });
  var specs = []; for (var i = Math.floor(r() * 5); i > 0; i--) specs.push({ clientId: 'p' + id++, name: '觀' + i, connected: r() < 0.8, watch: 0, want: r() < 0.6 ? i : 0, money: -i });
  var was = JSON.stringify([seats, specs]), o = B2.rotateSeats(seats, specs), all = {};
  need(JSON.stringify([seats, specs]) === was, '換位改到原本資料', '');
  need(o.seats.length === 4, '座位不是 4 個', '');
  o.seats.concat(o.specs).forEach(function (s) { if (s && !s.ai) { need(!all[s.clientId], '同一人出現兩次', was); all[s.clientId] = s; } });
  seats.concat(specs).forEach(function (s) {
    if (!s || s.ai) return;
    need(all[s.clientId] || s.left, '有人換位後不見了', was);
    if (all[s.clientId]) need((all[s.clientId].money || 0) === s.money, '換位後金額不見', was);
  });
  seats.forEach(function (s, k) { if (s && !s.ai && !s.rest && !s.left && !s.gone) need(o.seats[k] && o.seats[k].clientId === s.clientId, '正在打的人被擠掉', was); });
  var able = {}; seats.concat(specs).forEach(function (s) { if (s && r() < 0.8) able[s.clientId] = 1; });
  B2.heirOrder(seats, specs, 'p0', able).forEach(function (c, k, arr) {
    var s = seats.concat(specs).filter(function (x) { return x && x.clientId === c; })[0];
    need(c !== 'p0' && s && !s.ai && s.connected && !s.left && able[c] && arr.indexOf(c) === k, '接手房主的人不對', was);
  });
}

var KINDS = { mj: mjGame, score: mjScore, b2: b2Game, combo: b2Combo, seat: b2Seat };
function newStat() { return { hands: 0, wins: 0, draws: 0, swap: 0, away: 0, cheat: 0, hints: 0, legal: 0, b2: 0 }; }
function one(kind, seed, stat) {
  var log = [];
  try { KINDS[kind](seed, log, stat || newStat()); return null; }
  catch (e) {
    return { game: kind, seed: seed, kind: e instanceof Bad ? e.kind : '程式當掉', detail: e instanceof Bad ? String(e.detail) : String(e.stack).split('\n').slice(0, 4).join(' ← '), log: log };
  }
}
if (!W.isMainThread) {
  var d = W.workerData, stat = newStat(), runs = {}, found = {}, end = Date.now() + d.ms, i = 0;
  var plan = ['mj', 'score', 'b2', 'combo', 'seat'], batch = { mj: 1, score: 150, b2: 6, combo: 300, seat: 150 };
  while (Date.now() < end) {
    plan.forEach(function (k) {
      for (var j = 0; j < batch[k]; j++) {
        var seed = d.id * 1e7 + (runs[k] = (runs[k] || 0) + 1), b = one(k, seed, stat);
        if (b) { var f = found[k + b.kind] = found[k + b.kind] || { n: 0, first: b }; f.n++; f.first.log = f.first.log.slice(-6); }
      }
    }); i++;
  }
  W.parentPort.postMessage({ stat: stat, runs: runs, found: found });
} else if (process.argv[2] === 'replay') {
  var x = one(process.argv[3], Number(process.argv[4]));
  if (!x) console.log('這一局沒有問題'); else { console.log(x.kind + '：' + x.detail + '\n最後幾步：\n  ' + x.log.slice(-25).join('\n  ')); process.exit(1); }
} else {
  var secs = Number(process.argv[2]) || 50, n = Math.max(1, Math.min(14, Math.floor(os.cpus().length / 2))), done = 0, T = newStat(), R = {}, F = {};
  for (var w = 1; w <= n; w++) new W.Worker(__filename, { workerData: { id: w, ms: secs * 1000 } }).on('message', function (m) {
    Object.keys(m.stat).forEach(function (k) { T[k] += m.stat[k]; });
    Object.keys(m.runs).forEach(function (k) { R[k] = (R[k] || 0) + m.runs[k]; });
    Object.keys(m.found).forEach(function (k) { if (F[k]) F[k].n += m.found[k].n; else F[k] = m.found[k]; });
    if (++done < n) return;
    console.log('麻將：' + R.mj + ' 場比賽、' + T.hands + ' 局（胡 ' + T.wins + '、流局 ' + T.draws + '）｜中途換房主 ' + T.swap + '、代打切換 ' + T.away + '、不合法動作 ' + T.cheat + '、提示 ' + T.hints);
    console.log('台數對答案 ' + R.score + ' 副｜大老二 ' + T.b2 + ' 局（所有出法逐一核對 ' + T.legal + ' 手）｜牌型比大小 ' + R.combo + '｜換位 ' + R.seat);
    var ks = Object.keys(F);
    if (!ks.length) { console.log('沒有發現問題 ✔'); return; }
    console.log('發現 ' + ks.length + ' 類問題：');
    ks.forEach(function (k) { var f = F[k].first; console.log('✗ [' + f.game + '] ' + f.kind + ' × ' + F[k].n + '（編號 ' + f.seed + '）\n    ' + f.detail); });
    process.exitCode = 1;
  }).on('error', function (e) { console.error(e); process.exitCode = 1; });
}
