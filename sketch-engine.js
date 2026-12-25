/* 超級猜一猜 sketch-engine.js — 規則：各自畫自己的題目，再一張一張給大家猜，由畫的人決定誰猜對（畫面在 sketch.js，房間在 sketch-net.js）
   圖的壓縮、發題、題庫沿用 draw-engine.js、draw-words.js。瀏覽器與 Node 共用。 */
(function (root) {
  'use strict';
  var D = typeof module !== 'undefined' && module.exports ? require('./draw-engine.js') : root.DrawEngine;
  var MIN = 3, MAX = 8;
  var TIMES = { normal: { name: '普通', pick: 45, draw: 90, guess: 45, judge: 60 }, slow: { name: '慢慢來', pick: 90, draw: 180, guess: 90, judge: 90 }, free: { name: '不限時', pick: 0, draw: 0, guess: 0, judge: 0 } };
  function seconds(time, phase) { return TIMES[D.normTime(time)][phase] || 0; }

  /* phase：pick 選題目 → draw 大家同時畫 →（每張圖）guess 其他人同時猜 → judge 畫的人評分 → reveal 公布 → over
     at：正在猜誰的圖。pages[人] = [{ v, d } 或 { v, skip: 1 }]；guesses[圖][人] = 字，'' 是沒猜；marks[圖][人] = 1 猜對 */
  function newGame(n, time, words) {
    if (n < MIN || n > MAX) return null;
    var row = function () { var a = []; for (var i = 0; i < n; i++) a.push([]); return a; };
    return { n: n, time: D.normTime(time), phase: 'pick', at: 0, choices: words, picks: words.map(function () { return -1; }), pages: row(), low: {}, guesses: words.map(function () { return blank(n); }), marks: words.map(function () { return zeros(n); }) };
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
  function skip(g, i) {
    if (!inGame(g, i) || done(g, i)) return false;
    if (g.phase === 'pick') g.picks[i] = Math.floor(Math.random() * g.choices[i].length);
    else if (g.phase === 'draw') g.pages[i][0] = { v: 999, skip: 1 };
    else if (g.phase === 'guess') g.guesses[g.at][i] = '';
    else judge(g, i, g.marks[g.at]); // 沒評分：照電腦先勾好的公布
    return true;
  }
  function same(a, b) { var f = function (t) { return String(t).toLowerCase().replace(/[\s，。！？、!?.,~～…]/g, ''); }; return f(a) === f(b) && f(a) !== ''; }
  function allDone(g) { for (var i = 0; i < g.n; i++) if (!done(g, i)) return false; return true; }
  function show(g, at) { g.at = at; g.phase = g.pages[at][0].skip ? 'reveal' : 'guess'; } // 沒畫到的直接公布，不用猜
  function advance(g) {
    if (['pick', 'draw', 'guess'].indexOf(g.phase) < 0 || !allDone(g)) return false;
    if (g.phase === 'pick') g.phase = 'draw';
    else if (g.phase === 'draw') show(g, 0);
    else {
      g.marks[g.at] = g.guesses[g.at].map(function (t) { return t && same(t, word(g, g.at)) ? 1 : 0; }); // 字一樣的先勾好
      g.phase = g.guesses[g.at].some(Boolean) ? 'judge' : 'reveal'; // 都沒人猜就不用評分
    }
    return true;
  }
  /* 公布完，換下一張 */
  function next(g) {
    if (g.phase !== 'reveal') return false;
    if (g.at + 1 < g.n) show(g, g.at + 1); else g.phase = 'over';
    return true;
  }
  /* 已經公布的才算分 */
  function scores(g) {
    var out = zeros(g.n), upto = g.phase === 'over' ? g.n : g.phase === 'reveal' ? g.at + 1 : ['guess', 'judge'].indexOf(g.phase) >= 0 ? g.at : 0;
    for (var p = 0; p < upto; p++) g.marks[p].forEach(function (x, i) { out[i] += x; });
    return out;
  }
  var api = Object.assign({}, D, { MIN: MIN, MAX: MAX, TIMES: TIMES, seconds: seconds, newGame: newGame, stage: stage, word: word, done: done, pick: pick, own: own, submit: submit, reopen: reopen, guess: guess, judge: judge,
    skip: skip, same: same, allDone: allDone, advance: advance, next: next, scores: scores });
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SketchEngine = api;
})(typeof window !== 'undefined' ? window : this);
