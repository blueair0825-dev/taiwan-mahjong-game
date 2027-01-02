/* 超級猜一猜 sketch-engine.js — 規則：各自畫自己的題目，再一張一張給大家猜，由畫的人決定誰猜對（畫面在 sketch.js，房間在 sketch-net.js）
   圖的壓縮、發題、題庫沿用 draw-engine.js、draw-words.js。瀏覽器與 Node 共用。 */
(function (root) {
  'use strict';
  var D = typeof module !== 'undefined' && module.exports ? require('./draw-engine.js') : root.DrawEngine;
  var MIN = 3, MAX = 8, ALL_HIT = 2, ALL_MISS = -1, FUNNY = 1, ART = 1, WORDS = 200; // 全部猜對畫的人加幾分、全部猜錯扣幾分、最好笑獎加幾分
  var TIMES = { normal: { name: '普通', pick: 45, draw: 90, guess: 45, judge: 60, vote: 45 }, slow: { name: '慢慢來', pick: 90, draw: 180, guess: 90, judge: 90, vote: 90 }, free: { name: '不限時', pick: 0, draw: 0, guess: 0, judge: 0, vote: 0 } };
  function seconds(time, phase) { return TIMES[D.normTime(time)][phase === 'vote2' ? 'vote' : phase] || 0; }

  /* phase：pick 選題目 → draw 大家同時畫 →（每張圖）guess 其他人同時猜 → judge 畫的人評分 → reveal 公布 → vote 投最好笑的 → vote2 投畫得最好的 → over
     at：正在猜誰的圖。pages[人] = [{ v, d } 或 { v, skip: 1 }]；guesses[圖][人] = 字，'' 是沒猜；marks[圖][人] = 1 猜對；votes[人] = 最好笑投給誰的圖、votes2[人] = 畫得最好投給誰的圖，-1 沒投 */
  function newGame(n, time, words) {
    if (n < MIN || n > MAX) return null;
    var row = function () { var a = []; for (var i = 0; i < n; i++) a.push([]); return a; };
    return { n: n, time: D.normTime(time), phase: 'pick', at: 0, choices: words, picks: words.map(function () { return -1; }), pages: row(), low: {}, guesses: words.map(function () { return blank(n); }), marks: words.map(function () { return zeros(n); }), votes: blank(n), votes2: blank(n) };
  }
  function blank(n) { var a = []; for (var i = 0; i < n; i++) a.push(null); return a; }
  function zeros(n) { return blank(n).map(function () { return 0; }); }
  function stage(g) { return g.phase + '/' + g.at; } // 動作都帶著它，晚到的上一段動作不會算進來
  function word(g, i) { return g.choices[i][Math.max(0, g.picks[i])]; }
  function inGame(g, i) { return i >= 0 && i < g.n; }
  function done(g, i) {
    if (g.phase === 'pick') return g.picks[i] >= 0;
    if (g.phase === 'draw') return !!g.pages[i][0];
    if (g.phase === 'guess') return i === g.at || g.guesses[g.at][i] !== null;
    if (g.phase === 'judge') return i !== g.at;
    if (g.phase === 'vote') return g.votes[i] !== null;
    if (g.phase === 'vote2') return (g.votes2 || [])[i] !== null && g.votes2[i] !== undefined;
    return true;
  }
  function pick(g, i, c) {
    if (g.phase !== 'pick' || !inGame(g, i) || !(c >= 0 && c < g.choices[i].length) || c % 1) return false;
    g.picks[i] = c; return true;
  }
  function own(g, i, text) {
    var t = D.cleanText(text); if (g.phase !== 'pick' || !inGame(g, i) || !t) return false;
    g.choices[i] = g.choices[i].slice(0, 3).concat(t); g.picks[i] = 3; return true;
  }
  function submit(g, i, m) {
    if (g.phase !== 'draw' || !inGame(g, i)) return false;
    var old = g.pages[i][0], v = Math.floor(m.v) || 1;
    if ((old && old.v >= v) || v <= (g.low[i] || 0) || !D.goodInk(m.d)) return false; // 拿回來之前那一份（重送、晚到）不能再算
    g.pages[i][0] = D.hasInk(m.d) ? { v: v, d: m.d } : { v: v, skip: 1 }; return true;
  }
  function reopen(g, i) {
    if (g.phase !== 'draw' || !inGame(g, i) || !g.pages[i][0]) return false;
    g.low[i] = g.pages[i][0].v; g.pages[i][0] = null; return true;
  }
  /* 每人只能猜一次；畫的人不能猜 */
  function guess(g, i, text) {
    if (g.phase !== 'guess' || !inGame(g, i) || done(g, i)) return false;
    g.guesses[g.at][i] = D.cleanText(text); return true;
  }
  /* 畫的人評分：marks 是每個人 1／0。沒猜的人不能給分 */
  function judge(g, i, marks) {
    if (g.phase !== 'judge' || i !== g.at || !Array.isArray(marks) || marks.length !== g.n) return false;
    g.marks[g.at] = marks.map(function (x, k) { return x === 1 && k !== g.at && g.guesses[g.at][k] ? 1 : 0; });
    g.phase = 'reveal'; return true;
  }
  /* 最好笑、畫得最好：一人一票，不能投自己，也不能投沒畫的；同階段可改票，覆寫只算最後一票 */
  function drawn(g, i) { var p = g.pages[i][0]; return !!p && (!!p.d || (!!p.lost && !p.skip)); } // lost：剛換房主，這張正在跟大家要
  function vote(g, i, b) {
    if ((g.phase !== 'vote' && g.phase !== 'vote2') || !inGame(g, i) || b % 1 || !inGame(g, b) || b === i || !drawn(g, b)) return false;
    (g.phase === 'vote' ? g.votes : (g.votes2 = g.votes2 || blank(g.n)))[i] = b; return true;
  }
  function tally(votes, n) { var out = zeros(n); (votes || []).forEach(function (b) { if (b >= 0 && b !== null) out[b]++; }); return out; }
  function funny(g) { return tally(g.votes, g.n); } // 每張圖幾票
  function art(g) { return tally(g.votes2, g.n); }
  function best(votes) { var top = Math.max.apply(null, votes); return votes.map(function (_, i) { return i; }).filter(function (i) { return top > 0 && votes[i] === top; }); } // 最高票，同票都算
  function skip(g, i) {
    if (!inGame(g, i) || done(g, i)) return false;
    if (g.phase === 'pick') g.picks[i] = Math.floor(Math.random() * g.choices[i].length);
    else if (g.phase === 'draw') g.pages[i][0] = { v: 999, skip: 1 };
    else if (g.phase === 'guess') g.guesses[g.at][i] = '';
    else if (g.phase === 'vote') g.votes[i] = -1;
    else if (g.phase === 'vote2') (g.votes2 = g.votes2 || blank(g.n))[i] = -1;
    else judge(g, i, g.marks[g.at]); // 沒評分：照電腦先勾好的公布
    return true;
  }
  function same(a, b) { var f = function (t) { return String(t).toLowerCase().replace(/[\s，。！？、!?.,~～…]/g, ''); }; return f(a) === f(b) && f(a) !== ''; }
  function allDone(g) { for (var i = 0; i < g.n; i++) if (!done(g, i)) return false; return true; }
  function show(g, at) { g.at = at; g.phase = g.pages[at][0].skip ? 'reveal' : 'guess'; } // 沒畫到的直接公布，不用猜
  function advance(g) {
    if (['pick', 'draw', 'guess', 'vote', 'vote2'].indexOf(g.phase) < 0 || !allDone(g)) return false;
    if (g.phase === 'pick') g.phase = 'draw';
    else if (g.phase === 'draw') show(g, 0);
    else if (g.phase === 'vote') g.phase = 'vote2';
    else if (g.phase === 'vote2') g.phase = 'over';
    else {
      g.marks[g.at] = g.guesses[g.at].map(function (t) { return t && same(t, word(g, g.at)) ? 1 : 0; }); // 字一樣的先勾好
      g.phase = g.guesses[g.at].some(Boolean) ? 'judge' : 'reveal'; // 都沒人猜就不用評分
    }
    return true;
  }
  /* 公布完，換下一張 */
  function next(g) {
    if (g.phase !== 'reveal') return false;
    if (g.at + 1 < g.n) show(g, g.at + 1); else g.phase = g.pages.filter(function (_, i) { return drawn(g, i); }).length > 1 ? 'vote' : 'over'; // 只有一張圖就不用投
    return true;
  }
  /* 畫的人這張幾分：有猜的人全對加分、全錯扣分，有對有錯是 0。沒猜的人（斷線、空白）不算進去，都沒人猜也是 0 */
  function artist(guesses, marks) {
    var said = 0, hit = 0; guesses.forEach(function (t, i) { if (t) { said++; hit += marks[i] === 1 ? 1 : 0; } });
    return !said ? 0 : hit === said ? ALL_HIT : hit ? 0 : ALL_MISS;
  }
  /* 已經公布的才算分 */
  function scores(g) {
    var out = zeros(g.n), upto = ['over', 'vote', 'vote2'].indexOf(g.phase) >= 0 ? g.n : g.phase === 'reveal' ? g.at + 1 : ['guess', 'judge'].indexOf(g.phase) >= 0 ? g.at : 0;
    for (var p = 0; p < upto; p++) { g.marks[p].forEach(function (x, i) { out[i] += x; }); out[p] += artist(g.guesses[p], g.marks[p]); }
    if (g.phase === 'over') { best(funny(g)).forEach(function (i) { out[i] += FUNNY; }); best(art(g)).forEach(function (i) { out[i] += ART; }); }
    return out;
  }
  /* 家人自己寫的題目優先：每人先分一題，還有就再分；不夠的用題庫補 */
  function dealOwn(n, list, own, used, rng) {
    rng = rng || Math.random; used = used || [];
    var mine = own.filter(function (w) { return used.indexOf(w) < 0; }); if (mine.length < n) mine = own.slice();
    for (var i = mine.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)), t = mine[i]; mine[i] = mine[j]; mine[j] = t; }
    var out = D.deal(n, list.filter(function (w) { return own.indexOf(w) < 0; }), used, rng);
    mine.slice(0, n * 3).forEach(function (w, k) { out[k % n][Math.floor(k / n)] = w; });
    return out;
  }
  /* 雲端的家人題目 { id: { t, ts } } → [{ id, t }]，舊的在前，重複和壞的不要 */
  function normWords(d) {
    var seen = []; if (!d || typeof d !== 'object') return seen;
    return Object.keys(d).map(function (id) { var x = d[id] || {}; return { id: id, t: typeof x.t === 'string' ? D.cleanText(x.t) : '', ts: Number(x.ts) || 0 }; })
      .sort(function (a, b) { return a.ts - b.ts; }).filter(function (x) { if (!x.t || seen.indexOf(x.t) >= 0) return false; seen.push(x.t); return true; }).slice(0, WORDS);
  }
  /* ---------- 存起來的一局：items[i] 是第 i 個人的圖，w 題目、pic 有沒有圖、g 每個人猜的、m 猜對 1、v 最好笑幾票、a 畫得最好幾票 ---------- */
  function record(g, who, ts) {
    if (!g.pages.some(function (p) { return p[0] && p[0].d; })) return null;
    var fun = funny(g), av = art(g);
    return { ts: ts, players: who.map(function (w) { return { name: w.name, avatar: w.avatar }; }),
      items: g.pages.map(function (p, i) { return { w: word(g, i), pic: p[0] && p[0].d ? 1 : 0, g: g.guesses[i].map(function (t) { return t || ''; }), m: g.marks[i].slice(), v: fun[i], a: av[i] }; }) };
  }
  /* 雲端拿回來的先檢查，壞的整局不要 */
  function normGame(r) {
    var n = r && Array.isArray(r.players) ? r.players.length : 0; if (n < MIN || n > MAX || !(r.ts > 0) || !Array.isArray(r.items) || r.items.length !== n) return null;
    var out = { ts: Number(r.ts), players: [], items: [], score: zeros(n) };
    for (var i = 0; i < n; i++) {
      var p = r.players[i], it = r.items[i]; if (!p || !it || !D.cleanText(p.name)) return null;
      out.players.push({ name: D.cleanText(p.name), avatar: String(p.avatar || '') });
      var gs = [], ms = []; for (var k = 0; k < n; k++) { var t = k === i ? '' : D.cleanText(it.g && it.g[k]); gs.push(t); ms.push(t && it.m && it.m[k] === 1 ? 1 : 0); out.score[k] += ms[k]; }
      out.score[i] += artist(gs, ms);
      out.items.push({ w: D.cleanText(it.w), pic: it.pic === 1 ? 1 : 0, g: gs, m: ms, v: it.v > 0 && it.v < n ? Math.floor(it.v) : 0, a: it.a > 0 && it.a < n ? Math.floor(it.a) : 0, best: 0, artBest: 0 });
    }
    best(out.items.map(function (x) { return x.v; })).forEach(function (k) { out.items[k].best = 1; out.score[k] += FUNNY; });
    best(out.items.map(function (x) { return x.a; })).forEach(function (k) { out.items[k].artBest = 1; out.score[k] += ART; });
    return out;
  }
  /* 用名字認人。pts 總分（含畫的加減分）、hits 猜對、tries 猜過、fun 得幾次最好笑獎、got 自己的圖被猜中、asked 自己的圖被猜過；list 要新的在前（頭像用最新的） */
  function standings(list) {
    var by = Object.create(null), out = [];
    list.forEach(function (g) {
      var seen = Object.create(null);
      g.players.forEach(function (p, i) {
        var r = by[p.name]; if (!r) { r = by[p.name] = { name: p.name, avatar: p.avatar, games: 0, pts: 0, hits: 0, tries: 0, fun: 0, art: 0, got: 0, asked: 0 }; out.push(r); }
        if (!seen[p.name]) { seen[p.name] = 1; r.games++; } r.pts += g.score[i]; r.fun += g.items[i].best; r.art += g.items[i].artBest || 0;
        g.items.forEach(function (it, b) { if (it.g[i]) r.tries++; r.hits += it.m[i]; if (b === i) it.g.forEach(function (t, k) { if (t) r.asked++; r.got += it.m[k]; }); });
      });
    });
    out.sort(function (a, b) { return b.pts - a.pts || b.hits / (b.tries || 1) - a.hits / (a.tries || 1) || (a.name < b.name ? -1 : 1); });
    out.forEach(function (r) { r.rank = 1 + out.filter(function (x) { return x.pts > r.pts; }).length; });
    return out;
  }
  var api = Object.assign({}, D, { MIN: MIN, MAX: MAX, ALL_HIT: ALL_HIT, ALL_MISS: ALL_MISS, FUNNY: FUNNY, ART: ART, WORDS: WORDS, vote: vote, funny: funny, art: art, drawn: drawn, best: best, dealOwn: dealOwn, normWords: normWords, artist: artist, TIMES: TIMES, seconds: seconds, newGame: newGame, stage: stage, word: word, done: done, pick: pick, own: own, submit: submit, reopen: reopen, guess: guess, judge: judge,
    skip: skip, same: same, record: record, normGame: normGame, standings: standings, allDone: allDone, advance: advance, next: next, scores: scores });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SketchEngine = api;
})(typeof window !== 'undefined' ? window : this);
