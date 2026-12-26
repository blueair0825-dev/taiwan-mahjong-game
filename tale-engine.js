/* 妙語說書人 tale-engine.js — 規則、發牌、計分（沒有畫面，node 也能跑）。房間在 tale-net.js，畫面在 tale.js
   phase：tell 說書人選圖說提示 → play 其他人出牌 → vote 投票 → show 公布 →（下一位說書人 或 over 結束） */
(function (root) {
  'use strict';
  var MIN = 3, MAX = 8, CARDS = 168, GOAL = 30, HAND = 6;
  var TIMES = { normal: { name: '普通', tell: 90, play: 60, vote: 45, show: 20 }, slow: { name: '慢慢來', tell: 180, play: 120, vote: 90, show: 35 }, free: { name: '不限時', tell: 0, play: 0, vote: 0, show: 0 } };
  function normTime(t) { return TIMES.hasOwnProperty(t) ? t : 'normal'; }
  function seconds(t, phase) { return TIMES[normTime(t)][phase] || 0; }
  function fill(n, v) { var a = []; for (var i = 0; i < n; i++) a.push(typeof v === 'function' ? v(i) : v); return a; }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function handSize(n) { return n === 3 ? 7 : HAND; } // 3 個人：手牌 7 張，每人出 2 張
  function need(n) { return n === 3 ? 2 : 1; }

  function newGame(n, time) {
    if (!(n >= MIN && n <= MAX) || n % 1) return null;
    var g = { n: n, time: normTime(time), phase: 'tell', ply: 0, round: 1, st: Math.floor(Math.random() * n), d: 0, skip: -1, deck: shuffle(fill(CARDS, function (i) { return i + 1; })), disc: [],
      hands: fill(n, function () { return []; }), score: fill(n, 0) };
    clear(g); deal(g); return g;
  }
  function clear(g) { g.card = 0; g.plays = fill(g.n, function () { return []; }); g.table = []; g.votes = fill(g.n, -1); g.gain = null; }
  function deal(g) {
    var size = handSize(g.n); g.d++; // d：第幾次發牌，手機用來確認手牌是不是最新的
    for (var k = 0; k < size; k++) for (var i = 0; i < g.n; i++) if (g.hands[i].length < size) {
      if (!g.deck.length) { g.deck = shuffle(g.disc); g.disc = []; } if (g.deck.length) g.hands[i].push(g.deck.pop());
    }
  }
  function inGame(g, i) { return i >= 0 && i < g.n && i % 1 === 0; }
  function take(g, i, c) { var k = g.hands[i].indexOf(c); if (k < 0) return false; g.hands[i].splice(k, 1); return true; }

  function tell(g, i, c) {
    if (g.phase !== 'tell' || i !== g.st || !inGame(g, i) || !take(g, i, c)) return false;
    g.card = c; g.plays[i] = [c]; g.skip = -1; g.phase = 'play'; g.ply++; return true;
  }
  /* 說書人想太久：這輪不計分、手牌不變，換下一位 */
  function pass(g) { if (g.phase !== 'tell') return false; g.skip = g.st; g.st = (g.st + 1) % g.n; g.round++; g.ply++; return true; }
  function left(g, i) { return i === g.st ? 0 : need(g.n) - g.plays[i].length; }
  function play(g, i, c) { if (g.phase !== 'play' || !inGame(g, i) || left(g, i) < 1 || !take(g, i, c)) return false; g.plays[i].push(c); return true; }
  function done(g, i) { return g.phase === 'tell' ? i !== g.st : g.phase === 'play' ? left(g, i) < 1 : g.phase === 'vote' ? i === g.st || g.votes[i] >= 0 : true; }
  function closePlay(g) { // 還沒出的人隨機出
    if (g.phase !== 'play') return false;
    for (var i = 0; i < g.n; i++) while (left(g, i) > 0 && g.hands[i].length) play(g, i, g.hands[i][Math.floor(Math.random() * g.hands[i].length)]);
    g.plays.forEach(function (a, i) { a.forEach(function (c) { g.table.push({ c: c, by: i }); }); }); shuffle(g.table); g.phase = 'vote'; g.ply++; return true;
  }
  /* 投票結束前可以改投；不能投自己的圖，說書人不投 */
  function vote(g, i, k) { if (g.phase !== 'vote' || !inGame(g, i) || i === g.st || typeof k !== 'number' || !(k >= 0 && k < g.table.length) || k % 1 || g.table[k].by === i) return false; g.votes[i] = k; return true; }
  /* 計分：全部猜中或全部沒猜中，說書人 0 分、有投票的人各 2 分；否則說書人和猜中的人各 3 分。自己的圖每騙到一票多 1 分。
     沒投票的人不算進「全部」，也拿不到猜題的分數。 */
  function gains(g) {
    var out = fill(g.n, 0), voters = [], hits = [];
    g.votes.forEach(function (k, i) { if (k < 0) return; voters.push(i); var by = g.table[k].by; if (by === g.st) hits.push(i); else out[by]++; });
    if (!voters.length) return out;
    if (!hits.length || hits.length === voters.length) voters.forEach(function (i) { out[i] += 2; }); else { out[g.st] += 3; hits.forEach(function (i) { out[i] += 3; }); }
    return out;
  }
  function closeVote(g) { if (g.phase !== 'vote') return false; g.gain = gains(g); g.gain.forEach(function (p, i) { g.score[i] += p; }); g.phase = 'show'; g.ply++; return true; }
  function next(g) {
    if (g.phase !== 'show') return false; g.ply++;
    if (Math.max.apply(null, g.score) >= GOAL) { g.phase = 'over'; return true; }
    g.table.forEach(function (t) { g.disc.push(t.c); }); clear(g); deal(g); g.st = (g.st + 1) % g.n; g.round++; g.phase = 'tell'; return true;
  }
  function ranks(score) { return score.map(function (p) { return 1 + score.filter(function (q) { return q > p; }).length; }); } // 同分並列

  /* 公開畫面：公布前看不到哪張是誰的、誰投了哪張；手牌不在裡面 */
  function view(g) {
    var v = { n: g.n, time: g.time, phase: g.phase, ply: g.ply, round: g.round, st: g.st, d: g.d, skip: g.skip, score: g.score.slice(), done: fill(g.n, function (i) { return done(g, i) ? 1 : 0; }), table: g.phase === 'vote' || g.phase === 'show' || g.phase === 'over' ? g.table.map(function (t) { return t.c; }) : [] };
    if (g.phase === 'show' || g.phase === 'over') { v.by = g.table.map(function (t) { return t.by; }); v.votes = g.votes.slice(); v.gain = g.gain.slice(); }
    return v;
  }
  function mine(g, i) { return { hand: g.hands[i].slice(), out: g.plays[i].slice(), vote: g.votes[i] }; }
  /* 收到的畫面先檢查，壞掉的不要拿來畫 */
  function goodView(v, n) {
    var int = function (x, a, b) { return typeof x === 'number' && x >= a && x < b && x % 1 === 0; }, list = function (a, len, lo, hi) { return Array.isArray(a) && a.length === len && a.every(function (x) { return int(x, lo, hi); }); };
    if (!v || v.n !== n || n < MIN || n > MAX || ['tell', 'play', 'vote', 'show', 'over'].indexOf(v.phase) < 0 || !int(v.ply, 0, 1e6) || !int(v.round, 1, 1e6) || !int(v.st, 0, n) || !int(v.d, 1, 1e6) || !int(v.skip, -1, n) || !list(v.score, n, 0, 1000) || !list(v.done, n, 0, 2) || !Array.isArray(v.table)) return false;
    var t = v.table.length; if (!list(v.table, t, 1, CARDS + 1) || t > MAX) return false;
    if (v.phase === 'tell' || v.phase === 'play') return t === 0; if (!t) return false;
    return v.phase === 'vote' || (list(v.by, t, 0, n) && list(v.votes, n, -1, t) && list(v.gain, n, 0, 100));
  }
  function goodCards(a) { return Array.isArray(a) && a.length <= 7 && a.every(function (c) { return c >= 1 && c <= CARDS && c % 1 === 0; }); }

  /* 錄音分段傳：每段不超過 PART 個字，總共最多 PARTS 段 */
  var PART = 30000, PARTS = 14;
  function cut(s) { var a = []; for (var i = 0; i < s.length; i += PART) a.push(s.slice(i, i + PART)); return a; }
  function goodClip(m) { return !!m && /^[\w-]{6,40}$/.test(m.k) && m.n >= 1 && m.n <= PARTS && m.n % 1 === 0 && /^audio\/(mp4|webm|wav|ogg|aac)$/.test(m.t); }
  function goodPart(d) { return typeof d === 'string' && d.length > 0 && d.length <= PART && /^[A-Za-z0-9+\/]+=*$/.test(d); }

  var api = { MIN: MIN, MAX: MAX, CARDS: CARDS, GOAL: GOAL, TIMES: TIMES, PARTS: PARTS, normTime: normTime, seconds: seconds, handSize: handSize, need: need, newGame: newGame, tell: tell, pass: pass, left: left, play: play, done: done, closePlay: closePlay, vote: vote, gains: gains,
    closeVote: closeVote, next: next, ranks: ranks, view: view, mine: mine, goodView: goodView, goodCards: goodCards, cut: cut, goodClip: goodClip, goodPart: goodPart };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.TaleEngine = api;
})(typeof window !== 'undefined' ? window : this);
