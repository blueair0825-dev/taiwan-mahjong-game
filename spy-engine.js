/* 誰是臥底 spy-engine.js — 規則：發詞、輪流講、投票、輸贏、計分。瀏覽器與 Node 共用。
   talk 輪流講 → vote 投票 →（同票：同票的人再講一句、重投一次；還是同票就沒人出局）→ show 公布 → 下一輪；臥底出局→guess 猜大家的詞→（接近）judge 平民認定→over */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.SpyEngine = make(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MIN = 4, MAX = 8, LEN = 8, WORDS = 200, WIN = 1, SPYWIN = 3;
  function living(g) { var a = []; g.alive.forEach(function (x, i) { if (x) a.push(i); }); return a; }
  function limit(n) { return n < 5 ? 2 : 3; } // 剩這麼多人臥底還在，臥底贏
  function newGame(n, pair, rnd) {
    rnd = rnd || Math.random; var flip = rnd() < 0.5, g = { n: n, words: flip ? [pair[1], pair[0]] : [pair[0], pair[1]], spy: Math.floor(rnd() * n), alive: [], round: 1, ply: 0, winner: '', hits: [], guess: null, judge: [], first: Math.floor(rnd() * n), outs: [] };
    for (var i = 0; i < n; i++) { g.alive.push(1); g.hits.push(0); g.judge.push(-1); } talk(g, orderFrom(g, g.first), false); return g;
  }
  function orderFrom(g, p) { var a = []; for (var i = 0; i < g.n; i++) { var k = (p + i) % g.n; if (g.alive[k]) a.push(k); } return a; }
  function talk(g, order, again) { g.phase = 'talk'; g.order = order; g.at = 0; g.again = again; g.cands = again ? order.slice() : living(g); g.votes = g.alive.map(function () { return -1; }); g.show = null; g.ply++; }
  function speaker(g) { return g.phase === 'talk' ? g.order[g.at] : -1; }
  function said(g, p) { if (speaker(g) !== p || p < 0) return false; g.at++; g.ply++; if (g.at >= g.order.length) g.phase = 'vote'; return true; }
  function canVote(g, p, to) { return g.phase === 'vote' && !!g.alive[p] && g.votes[p] < 0 && p !== to && g.cands.indexOf(to) >= 0; }
  function vote(g, p, to) { if (!canVote(g, p, to)) return false; g.votes[p] = to; return true; }
  function tally(g) { return g.alive.map(function (_, i) { return g.votes.filter(function (v) { return v === i; }).length; }); }
  function close(g) { // 投票結束
    if (g.phase !== 'vote') return false;
    var c = tally(g), top = Math.max.apply(null, c), tie = c.map(function (x, i) { return x === top ? i : -1; }).filter(function (i) { return i >= 0; });
    g.show = { count: c, votes: g.votes.slice(), out: -1, spy: false, tie: [], again: g.again }; g.phase = 'show'; g.ply++;
    g.votes.forEach(function (v, p) { if (v === g.spy) g.hits[p]++; });
    if (!top) return true; // 都沒投
    if (tie.length > 1) { g.show.tie = tie; return true; }
    g.show.out = tie[0]; g.show.spy = tie[0] === g.spy; g.alive[tie[0]] = 0; g.outs.push(tie[0]); return true;
  }
  function next(g) { // 看完結果
    if (g.phase !== 'show') return false; var s = g.show;
    if (s.spy) { g.phase = 'guess'; g.guess = { text: null, result: '' }; g.judge = g.alive.map(function () { return -1; }); g.ply++; return true; } // 抓到臥底還沒完：猜中大家的詞就翻盤
    if (living(g).length <= limit(g.n)) g.winner = 'spy';
    if (g.winner) { g.phase = 'over'; g.ply++; return true; }
    if (s.tie.length && !g.again) { talk(g, s.tie.slice(), true); return true; }
    g.round++; g.first = orderFrom(g, (g.first + 1) % g.n)[0]; talk(g, orderFrom(g, g.first), false); return true;
  }
  function cleanWord(s) { return String(s == null ? '' : s).replace(/[\s，。、；：？！·・,.!?;:'"「」『』（）()【】\[\]{}<>《》\-—_~`@#$%^&*+=|\\/]/g, ''); }
  function finishGuess(g, result) { g.guess.result = result; g.winner = result === 'right' || result === 'pass' ? 'spy' : 'people'; g.phase = 'over'; g.ply++; return true; }
  function guessWord(g, p, text) { // 臥底猜大家的詞，只收第一次
    if (g.phase !== 'guess' || p !== g.spy || !g.guess || g.guess.text != null) return false;
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 16), x = cleanWord(t), a = cleanWord(g.words[0]), b = cleanWord(g.words[1]);
    g.guess.text = t;
    if (!x || x === b) return finishGuess(g, 'wrong'); // 空白、猜到自己的詞
    if (x === a) return finishGuess(g, 'right');
    var short = x.length < a.length ? x : a;
    if (short.length >= 2 && (x.indexOf(a) >= 0 || a.indexOf(x) >= 0) && x.indexOf(b) < 0) return finishGuess(g, 'right'); // 電冰箱/冰箱
    g.guess.result = 'judge'; g.phase = 'judge'; g.ply++; return true; // 接近的給平民認定
  }
  function guessTimeout(g) { if (g.phase !== 'guess' || !g.guess || g.guess.text != null) return false; g.guess.text = ''; return finishGuess(g, 'timeout'); }
  function judgeVote(g, p, ok) { // 平民認定，只投一次，出局的平民也能投
    if (g.phase !== 'judge' || p === g.spy || p < 0 || p >= g.n || g.judge[p] >= 0 || (ok !== 0 && ok !== 1)) return false;
    g.judge[p] = ok; return true;
  }
  function judgeClose(g) {
    if (g.phase !== 'judge') return false;
    var yes = g.judge.filter(function (x) { return x === 1; }).length, no = g.judge.filter(function (x) { return x === 0; }).length;
    return finishGuess(g, yes > no ? 'pass' : 'fail'); // 有投票的多數決定，同票/沒人投不通過
  }
  function points(g) { return g.alive.map(function (_, i) { return !g.winner ? 0 : g.winner === 'spy' ? (i === g.spy ? SPYWIN : 0) : i === g.spy ? 0 : WIN; }); }
  function word(g, i) { return g.words[i === g.spy ? 1 : 0]; }
  /* 給大家看的：結束前沒有詞、也沒有誰是臥底；投票時只看得到誰投了 */
  function view(g) {
    var v = { n: g.n, alive: g.alive, phase: g.phase, round: g.round, ply: g.ply, order: g.order, at: g.at, again: g.again, cands: g.cands, done: g.votes.map(function (x) { return x >= 0 ? 1 : 0; }), show: g.show, winner: g.winner, guess: null };
    if (g.guess && (g.phase === 'judge' || g.phase === 'over')) // 猜的詞認定/結算才給大家看；認定中只給誰投好了，不給投什麼
      v.guess = { text: g.guess.text, result: g.guess.result, judgeDone: g.judge.map(function (x) { return x >= 0 ? 1 : 0; }) };
    else if (g.phase === 'guess') v.guess = { text: null, result: '' };
    if (g.phase === 'over') { v.words = g.words; v.spy = g.spy; if (v.guess) v.guess.judge = g.judge.slice(); } return JSON.parse(JSON.stringify(v));
  }
  /* 排行榜：整局玩完才記。p 分數、s 是不是臥底、h 投中臥底幾次 */
  function record(g, who, ts) {
    if (g.phase !== 'over') return null; var pt = points(g);
    return { ts: ts, n: g.n, ps: who.map(function (w, i) { return { n: w.name, a: w.avatar, p: pt[i], s: i === g.spy ? 1 : 0, h: g.hits[i] }; }) };
  }
  function normRecord(r) {
    if (!r || typeof r !== 'object' || !(r.ts > 0) || !Array.isArray(r.ps)) return null;
    var ps = r.ps.slice(0, MAX).map(function (p) { return p && typeof p.n === 'string' && p.n.trim() ? { n: p.n.trim().slice(0, 10), a: String(p.a || '').slice(0, 60), p: p.p === WIN || p.p === SPYWIN ? p.p : 0, s: p.s ? 1 : 0, h: p.h > 0 ? Math.min(99, Math.floor(p.h)) : 0 } : null; }).filter(Boolean);
    return ps.length >= MIN ? { ts: r.ts, ps: ps } : null;
  }
  function standings(list) {
    var by = Object.create(null);
    list.slice().sort(function (a, b) { return a.ts - b.ts; }).forEach(function (r) { r.ps.forEach(function (p) {
      var x = by[p.n] = by[p.n] || { name: p.n, games: 0, points: 0, spies: 0, spyWins: 0, hits: 0 };
      x.avatar = p.a; x.games++; x.points += p.p; x.hits += p.h; x.spies += p.s; if (p.s && p.p) x.spyWins++; }); });
    var rows = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.points - a.points || a.games - b.games || b.hits - a.hits || (a.name < b.name ? -1 : 1); });
    rows.forEach(function (r, i) { var p = rows[i - 1]; r.rank = p && p.points === r.points && p.games === r.games ? p.rank : i + 1; }); return rows;
  }
  function normWord(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, LEN); }
  function normPairs(d) { // 家人寫的題目
    return !d || typeof d !== 'object' ? [] : Object.keys(d).map(function (k) { var x = d[k]; if (!x || typeof x !== 'object') return null; var a = normWord(x.a), b = normWord(x.b); return a && b && a !== b ? { id: k, a: a, b: b, by: String(x.by || '').trim().slice(0, 10), ts: x.ts > 0 ? x.ts : 0 } : null; })
      .filter(Boolean).sort(function (a, b) { return b.ts - a.ts; }).slice(0, WORDS);
  }
  function key(p) { return p.slice().sort().join('/'); }
  function pick(list, used, rnd) { // 先挑最近沒玩過的；都玩過就挑最久以前的
    var fresh = list.filter(function (p) { return used.indexOf(key(p)) < 0; }); if (fresh.length) return fresh[Math.floor((rnd || Math.random)() * fresh.length)];
    return list.slice().sort(function (a, b) { return used.lastIndexOf(key(a)) - used.lastIndexOf(key(b)); })[0];
  }
  return { MIN: MIN, MAX: MAX, LEN: LEN, WORDS: WORDS, WIN: WIN, SPYWIN: SPYWIN, limit: limit, living: living, newGame: newGame, speaker: speaker, said: said, canVote: canVote, vote: vote, close: close, next: next, guessWord: guessWord, guessTimeout: guessTimeout, judgeVote: judgeVote, judgeClose: judgeClose, cleanWord: cleanWord, points: points, word: word, view: view, record: record, normRecord: normRecord, standings: standings, normWord: normWord, normPairs: normPairs, key: key, pick: pick };
});
