/* 吹牛骰子 bluff-engine.js — 規則、電腦對手、成績整理（沒有畫面，node 也能跑）
   每人蓋著骰子，輪流喊「全部加起來至少有 q 個 f」，越喊越大；不信就抓。1 點可以當任何數字，所以只喊 2～6。 */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.BluffEngine = make(); })(this, function () {
  'use strict';
  var MAX = 8, LEVELS = ['easy', 'normal', 'hard'];
  function normPer(v) { return Number(v) === 3 ? 3 : 5; }
  function normLevel(v) { return LEVELS.indexOf(v) >= 0 ? v : 'normal'; }
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function total(g) { return sum(g.left); }
  function alive(g) { return g.left.filter(function (n) { return n > 0; }).length; }
  function after(g, p) { for (var i = 1; i <= g.n; i++) { var k = (p + i) % g.n; if (g.left[k] > 0) return k; } return p; }
  function roll(g, rnd) {
    g.dice = g.left.map(function (n) { var d = []; while (d.length < n) d.push(1 + Math.floor((rnd || Math.random)() * 6)); return d.sort(); });
  }
  function newGame(n, per, rnd) {
    var g = { n: n, per: normPer(per), left: [], dice: [], bid: null, hist: [], turn: 0, hand: 1, ply: 0, phase: 'bid', show: null, winner: -1, out: [], stats: [] };
    for (var i = 0; i < n; i++) { g.left.push(g.per); g.stats.push({ calls: 0, hits: 0, bluffs: 0 }); }
    g.turn = Math.floor((rnd || Math.random)() * n); roll(g, rnd); return g;
  }
  function count(dice, f) { return sum(dice.map(function (d) { return d.filter(function (x) { return x === 1 || x === f; }).length; })); }
  function legal(g, q, f) {
    if (g.phase !== 'bid' || q % 1 || f % 1 || f < 2 || f > 6 || q < 1 || q > total(g)) return false;
    return !g.bid || q > g.bid.q || (q === g.bid.q && f > g.bid.f);
  }
  function minBid(g) { // 能喊的最小一個；不能再大就 null
    var b = !g.bid ? [1, 2] : g.bid.f < 6 ? [g.bid.q, g.bid.f + 1] : [g.bid.q + 1, 2];
    return legal(g, b[0], b[1]) ? { q: b[0], f: b[1] } : null;
  }
  function bid(g, p, q, f) {
    if (g.turn !== p || !legal(g, q, f)) return false;
    if (g.bid && count(g.dice, g.bid.f) < g.bid.q) g.stats[g.bid.p].bluffs++; // 上一個人唬人沒被抓
    g.bid = { q: q, f: f, p: p }; g.hist.push([p, q, f]); g.turn = after(g, p); g.ply++; return true;
  }
  function call(g, p) {
    if (g.phase !== 'bid' || g.turn !== p || !g.bid) return false;
    var c = count(g.dice, g.bid.f), hit = c < g.bid.q, loser = hit ? g.bid.p : p;
    g.stats[p].calls++; if (hit) g.stats[p].hits++;
    g.show = { by: p, p: g.bid.p, q: g.bid.q, f: g.bid.f, count: c, hit: hit, loser: loser };
    g.left[loser]--; if (!g.left[loser]) g.out.push(loser);
    g.phase = 'show'; g.ply++; return true;
  }
  function next(g, rnd) { // 看完骰子：重搖，輸的人先喊
    if (g.phase !== 'show') return false;
    g.ply++;
    if (alive(g) < 2) { g.phase = 'over'; g.left.forEach(function (n, i) { if (n) g.winner = i; }); return true; }
    var l = g.show.loser; g.turn = g.left[l] ? l : after(g, l);
    g.phase = 'bid'; g.bid = null; g.hist = []; g.show = null; g.hand++; roll(g, rnd); return true;
  }
  function auto(g, p) { var b = minBid(g); return b ? bid(g, p, b.q, b.f) : call(g, p); } // 時間到
  /* 給大家看的：骰子只有開的時候才有，統計等整局結束才有（不然看得出誰在唬） */
  function view(g) {
    var v = { n: g.n, per: g.per, left: g.left, bid: g.bid, hist: g.hist.slice(-g.n), turn: g.turn, hand: g.hand, ply: g.ply, phase: g.phase, show: g.show, winner: g.winner, out: g.out };
    if (g.phase !== 'bid') v.dice = g.dice; if (g.phase === 'over') v.stats = g.stats;
    return JSON.parse(JSON.stringify(v));
  }
  /* 只給某一個人看的：自己的；出局的人看得到全部 */
  function secret(g, p) { return g.dice.map(function (d, i) { return i === p || !g.left[p] ? d.slice() : null; }); }

  /* ---------- 電腦：只看自己的骰子、大家剩幾顆、喊過什麼 ---------- */
  function atLeast(n, k, p) { // n 顆裡至少 k 顆中的機會
    if (k <= 0) return 1; if (k > n) return 0;
    var s = 0, c = Math.pow(1 - p, n); for (var i = 0; i < k; i++) { s += c; c = c * (n - i) / (i + 1) * p / (1 - p); } return Math.max(0, 1 - s);
  }
  function chance(v, mine, me, q, f, read) {
    var own = count([mine], f), rest = sum(v.left) - mine.length, lift = 0;
    if (read) v.hist.forEach(function (h) { if (h[0] !== me && h[2] === f) lift += read; }); // 別人喊過這個點數，多半手上有
    return atLeast(rest, q - own, Math.min(0.6, 1 / 3 + (rest ? lift / rest : 0)));
  }
  function think(v, mine, me, level, rnd) {
    rnd = rnd || Math.random; level = normLevel(level);
    var read = level === 'hard' ? 0.9 : level === 'normal' ? 0.5 : 0, brave = level === 'hard' ? 0.42 : level === 'normal' ? 0.3 : 0.45, fuzz = level === 'hard' ? 0.05 : level === 'normal' ? 0.12 : 0.4;
    brave /= 1 + 0.3 * (v.left.filter(function (n) { return n > 0; }).length - 2); // 人多的時候大家都敢喊會沒完沒了
    var all = sum(v.left), best = null, from = v.bid ? v.bid.q : 1, open = v.bid ? 0 : Math.floor(all / 3);
    for (var q = Math.max(1, v.bid ? from : open - 1); q <= Math.min(all, v.bid ? from + 2 : open + 2); q++) for (var f = 2; f < 7; f++) {
      if (v.bid && !(q > v.bid.q || f > v.bid.f)) continue;
      var c = chance(v, mine, me, q, f, read), s = c + (1 - c) * brave * (all > 2 ? 1 : 0.6) + (c > 0.75 ? q / all * 0.3 : 0) + (rnd() - 0.5) * fuzz;
      if (!best || s > best.s) best = { q: q, f: f, s: s };
    }
    if (!v.bid) return { q: best.q, f: best.f };
    var doubt = 1 - chance(v, mine, me, v.bid.q, v.bid.f, read) + (rnd() - 0.5) * fuzz;
    return !best || doubt > best.s ? { call: true } : { q: best.q, f: best.f };
  }

  /* ---------- 排行榜 ---------- */
  function record(g, who, ts) { // 至少兩個真人一起玩、整局玩完才算
    if (g.phase !== 'over') return null;
    var ps = who.map(function (w, i) { return { ai: w.ai, n: w.name, a: w.avatar, w: i === g.winner ? 1 : 0, c: g.stats[i].calls, h: g.stats[i].hits, b: g.stats[i].bluffs }; }).filter(function (p) { return !p.ai; });
    if (ps.length < 2) return null; ps.forEach(function (p) { delete p.ai; }); return { ts: ts, n: g.n, ps: ps };
  }
  function num(v) { return typeof v === 'number' && isFinite(v) && v > 0 ? Math.min(999, Math.floor(v)) : 0; }
  function normRecord(r) {
    if (!r || typeof r !== 'object' || !(r.ts > 0) || !Array.isArray(r.ps)) return null;
    var ps = r.ps.slice(0, MAX).map(function (p) { return p && typeof p.n === 'string' && p.n.trim() ? { n: p.n.trim().slice(0, 10), a: String(p.a || '').slice(0, 60), w: p.w ? 1 : 0, c: num(p.c), h: num(p.h), b: num(p.b) } : null; }).filter(Boolean);
    return ps.length > 1 ? { ts: r.ts, ps: ps } : null;
  }
  function standings(list) {
    var by = Object.create(null);
    list.slice().sort(function (a, b) { return a.ts - b.ts; }).forEach(function (r) { r.ps.forEach(function (p) {
      var x = by[p.n] = by[p.n] || { name: p.n, games: 0, wins: 0, calls: 0, hits: 0, bluffs: 0 };
      x.avatar = p.a; x.games++; x.wins += p.w; x.calls += p.c; x.hits += p.h; x.bluffs += p.b; }); });
    var rows = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.wins - a.wins || b.wins / b.games - a.wins / a.games || b.hits - a.hits || (a.name < b.name ? -1 : 1); });
    rows.forEach(function (r, i) { var p = rows[i - 1]; r.rank = p && p.wins === r.wins && p.games === r.games ? p.rank : i + 1; }); return rows;
  }
  return { MAX: MAX, normPer: normPer, normLevel: normLevel, total: total, alive: alive, newGame: newGame, count: count, legal: legal, minBid: minBid, bid: bid, call: call, next: next, auto: auto, view: view, secret: secret, chance: chance, think: think, record: record, normRecord: normRecord, standings: standings };
});
