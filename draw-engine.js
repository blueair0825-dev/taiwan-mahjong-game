/* 傳情畫意 draw-engine.js — 規則：誰拿哪一本、傳幾次、圖怎麼壓縮（畫面在 draw.js，房間在 draw-net.js，題目在 draw-words.js）
   每人一本。雙數人：先畫自己的題目；單數人：題目直接給下一位畫。這樣每一本都是「畫→猜→…→猜」，最後一棒一定是猜，
   而且同一本不會經過同一個人兩次。瀏覽器與 Node 共用。 */
(function (root) {
  'use strict';
  var MIN = 3, MAX = 8, SIZE = 1000, TEXT = 16;
  var COLORS = ['#111111', '#e02020', '#ff8c00', '#ffd400', '#1f9d3a', '#1e66e0', '#c04be0', '#8a5a2b', '#ffffff']; // 最後一個是橡皮擦
  var WIDTHS = [10, 24, 54], ERASE = 8, INK_MAX = 48000; // 一張圖最多幾個字（傳輸用）
  var TIMES = { normal: { name: '普通', draw: 90, guess: 45, pick: 45 }, slow: { name: '慢慢來', draw: 180, guess: 90, pick: 90 }, free: { name: '不限時', draw: 0, guess: 0, pick: 0 } };

  function normTime(t) { return Object.prototype.hasOwnProperty.call(TIMES, t) ? t : 'normal'; }
  function steps(n) { return n % 2 ? n - 1 : n; }
  function kind(step) { return step % 2 ? 'guess' : 'draw'; }
  function shift(n, step) { return step + (n % 2); }
  function bookOf(n, step, player) { return ((player - shift(n, step)) % n + n) % n; }   // 這一輪，這個人手上是誰的本子
  function playerOf(n, step, book) { return (book + shift(n, step)) % n; }                // 這一輪，這一本在誰手上
  function seconds(time, phase, step) { var t = TIMES[normTime(time)]; return phase === 'pick' ? t.pick : t[kind(step)]; }

  /* 開局擲骰子抓位：每人兩顆，點數大的排前面，點數不會重複。
     order[新位置] = 原本第幾個人；dice[新位置] = 他的兩顆骰子。先決定順序再配點數，每種順序機會一樣 */
  function roll(n, rng) {
    rng = rng || Math.random; var order = [], sums = [], i, j, t;
    function mix(a) { for (i = a.length - 1; i > 0; i--) { j = Math.floor(rng() * (i + 1)); t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
    for (i = 0; i < n; i++) order.push(i); for (i = 2; i <= 12; i++) sums.push(i);
    return { order: mix(order), dice: mix(sums).slice(0, n).sort(function (a, b) { return b - a; }).map(function (s) {
      var lo = Math.max(1, s - 6), hi = Math.min(6, s - 1), a = lo + Math.floor(rng() * (hi - lo + 1)); return [a, s - a]; }) };
  }
  function goodDice(d, n) { return Array.isArray(d) && d.length === n && d.every(function (x) { return Array.isArray(x) && x.length === 2 && x.every(function (v) { return v % 1 === 0 && v >= 1 && v <= 6; }); }); }

  /* ---------- 圖：一張圖是很多筆 [顏色, 粗細, 座標字串]，座標 0～999，每點 4 個字 ---------- */
  function p2(v) { v = Math.max(0, Math.min(SIZE - 1, Math.round(v))); return (v < 36 ? '0' : '') + v.toString(36); }
  function enc(pts) { var s = ''; for (var i = 0; i < pts.length; i++) s += p2(pts[i][0]) + p2(pts[i][1]); return s; }
  function dec(s) { var out = []; for (var i = 0; i + 3 < s.length; i += 4) out.push([parseInt(s.substr(i, 2), 36), parseInt(s.substr(i + 2, 2), 36)]); return out; }
  /* 拿掉幾乎在同一條直線上的點（看不出差別） */
  function thin(pts, tol) {
    if (pts.length < 3) return pts.slice();
    var keep = pts.map(function () { return false; }), todo = [[0, pts.length - 1]]; keep[0] = keep[pts.length - 1] = true;
    while (todo.length) {
      var r = todo.pop(), a = pts[r[0]], b = pts[r[1]], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy, far = 0, at = -1;
      for (var i = r[0] + 1; i < r[1]; i++) {
        var t = len ? Math.max(0, Math.min(1, ((pts[i][0] - a[0]) * dx + (pts[i][1] - a[1]) * dy) / len)) : 0;
        var x = pts[i][0] - a[0] - t * dx, y = pts[i][1] - a[1] - t * dy, d = x * x + y * y;
        if (d > far) { far = d; at = i; }
      }
      if (at > 0 && far > tol * tol) { keep[at] = true; todo.push([r[0], at], [at, r[1]]); }
    }
    return pts.filter(function (_, i) { return keep[i]; });
  }
  function inkSize(ink) { return ink.reduce(function (s, x) { return s + x[2].length + 10; }, 0); }
  /* 交出去之前：清掉「全部清除」之前的筆畫；太大就再簡化，還是太大才丟掉最早的筆畫 */
  function pack(ink) {
    var from = 0; ink.forEach(function (s, i) { if (s[0] === -1) from = i + 1; });
    var out = ink.slice(from);
    for (var tol = 2; inkSize(out) > INK_MAX && tol <= 16; tol *= 2) out = out.map(function (s) { return [s[0], s[1], enc(thin(dec(s[2]), tol))]; });
    while (inkSize(out) > INK_MAX) out.shift();
    return out;
  }
  function hasInk(ink) { return ink.some(function (s) { return s[0] !== ERASE; }); }
  function goodInk(ink) {
    return Array.isArray(ink) && ink.length <= 5000 && ink.every(function (s) {
      return Array.isArray(s) && s.length === 3 && s[0] >= 0 && s[0] < COLORS.length && s[0] % 1 === 0 && s[1] >= 0 && s[1] < WIDTHS.length && s[1] % 1 === 0 &&
        typeof s[2] === 'string' && s[2].length >= 4 && s[2].length % 4 === 0 && /^(?:[0-9a-r][0-9a-z])+$/.test(s[2]);
    }) && inkSize(ink) <= INK_MAX + 10;
  }
  function cleanText(t) { return Array.from(String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, TEXT).join(''); }

  /* ---------- 一局 ----------
     pages[本子][第幾棒] = { v: 第幾次交, d: 圖 } 或 { v, t: 字 } 或 { v, skip: 1 }（沒交） */
  function newGame(n, time, words) {
    if (n < MIN || n > MAX) return null;
    var pages = []; for (var i = 0; i < n; i++) pages.push([]);
    return { n: n, time: normTime(time), phase: 'pick', step: 0, steps: steps(n), choices: words, picks: words.map(function () { return -1; }), pages: pages, low: {}, votes: {}, pos: [0, 0] };
  }
  function done(g, player) {
    if (g.phase === 'pick') return g.picks[player] >= 0;
    if (g.phase === 'play') return !!g.pages[bookOf(g.n, g.step, player)][g.step];
    return true;
  }
  function word(g, book) { return g.choices[book][Math.max(0, g.picks[book])]; }
  function pick(g, player, c) {
    if (g.phase !== 'pick' || !(player >= 0 && player < g.n) || !(c >= 0 && c < g.choices[player].length) || c % 1) return false;
    g.picks[player] = c; return true;
  }
  /* 自己出題：放在推薦的 3 個後面，當作選了第 4 個 */
  function own(g, player, text) {
    var t = cleanText(text);
    if (g.phase !== 'pick' || !(player >= 0 && player < g.n) || !t) return false;
    g.choices[player] = g.choices[player].slice(0, 3).concat(t); g.picks[player] = 3; return true;
  }
  /* m：{ step, v, d | t }。同一棒只收比較新的一次；空白的不收（時間到用 skip） */
  function submit(g, player, m) {
    if (g.phase !== 'play' || !(player >= 0 && player < g.n) || m.step !== g.step) return false;
    var b = bookOf(g.n, g.step, player), old = g.pages[b][g.step], v = Math.floor(m.v) || 1, page;
    if ((old && old.v >= v) || v <= (g.low[player] || 0)) return false; // 拿回來之前那一份（重送、晚到）不能再算
    if (kind(g.step) === 'draw') { if (!goodInk(m.d)) return false; page = hasInk(m.d) ? { v: v, d: m.d } : { v: v, skip: 1 }; }
    else { var t = cleanText(m.t); page = t ? { v: v, t: t } : { v: v, skip: 1 }; }
    g.pages[b][g.step] = page; return true;
  }
  /* 「再改一下」：這一棒還沒結束就可以拿回來 */
  function reopen(g, player, step) {
    if (g.phase !== 'play' || step !== g.step || !(player >= 0 && player < g.n)) return false;
    var b = bookOf(g.n, g.step, player); if (!g.pages[b][g.step]) return false;
    g.low[player] = g.pages[b][g.step].v; g.pages[b][g.step] = null; return true;
  }
  function skip(g, player) {
    if (done(g, player)) return false;
    if (g.phase === 'pick') g.picks[player] = Math.floor(Math.random() * g.choices[player].length);
    else g.pages[bookOf(g.n, g.step, player)][g.step] = { v: 999, skip: 1 };
    return true;
  }
  function allDone(g) { for (var i = 0; i < g.n; i++) if (!done(g, i)) return false; return true; }
  /* 大家都交了：換本，或開始翻本 */
  function advance(g) {
    if ((g.phase !== 'pick' && g.phase !== 'play') || !allDone(g)) return false;
    if (g.phase === 'pick') { g.phase = 'play'; g.step = 0; }
    else if (g.step + 1 < g.steps) g.step++;
    else { g.phase = 'show'; g.pos = [0, 0]; }
    g.low = {}; return true;
  }
  /* 這一棒該看到什麼：猜的人看最近一張圖、畫的人看最近一句話。上一棒沒交就往前找。
     get(book, step) 回傳那一頁（可能還沒收到） */
  function prompt(book, step, theWord, get) {
    var want = kind(step) === 'guess' ? 'd' : 't';
    for (var s = step - 1; s >= 0; s--) { var p = get(book, s); if (p && p[want]) return { from: s, d: p.d, t: p.t }; }
    return want === 't' ? { from: -1, t: theWord } : null; // null：一張圖都沒有，讓他自己編
  }
  /* ---------- 計分 ----------
     猜中他看到的那張圖「在畫什麼」：猜的人、畫的人各 1 分。由其他玩家投票，畫的和猜的不能投；沒人投或平手就看字一不一樣。 */
  function same(a, b) { var f = function (t) { return String(t).toLowerCase().replace(/[\s，。！？、!?.,~～…]/g, ''); }; return f(a) === f(b) && f(a) !== ''; }
  function judge(g, b, step) { // 不能算分的回 null
    if (!(step >= 0 && step < g.steps) || kind(step) !== 'guess' || !g.pages[b]) return null;
    var get = function (x, s) { return g.pages[x][s]; }, p = get(b, step), pic = p && p.t && prompt(b, step, word(g, b), get); if (!pic) return null;
    var by = [playerOf(g.n, pic.from, b), playerOf(g.n, step, b)], v = (g.votes || {})[b + '-' + step] || {}, yes = 0, no = 0;
    for (var i = 0; i < g.n; i++) if (v[i] === 1) yes++; else if (v[i] === -1) no++;
    return { by: by, yes: yes, no: no, votes: v, ok: yes === no ? same(prompt(b, pic.from, word(g, b), get).t, p.t) : yes > no };
  }
  function vote(g, player, b, step, y) {
    if (g.phase !== 'show' || g.pos[0] !== b || g.pos[1] !== step + 1 || !(player >= 0 && player < g.n) || (y !== 1 && y !== -1)) return false;
    var j = judge(g, b, step); if (!j || j.by.indexOf(player) >= 0) return false;
    if (!g.votes) g.votes = {}; var k = b + '-' + step; (g.votes[k] = g.votes[k] || {})[player] = y; return true;
  }
  /* 目前翻到的地方為止的分數（還沒翻到的不算，免得先知道答案） */
  function scores(g) {
    var out = []; for (var i = 0; i < g.n; i++) out.push(0);
    if (g.phase !== 'show' && g.phase !== 'over') return out;
    for (var b = 0; b < g.n; b++) for (var s = 1; s < g.steps; s += 2) {
      if (g.phase === 'show' && (b > g.pos[0] || (b === g.pos[0] && s >= g.pos[1]))) continue;
      var j = judge(g, b, s); if (j && j.ok) { out[j.by[0]]++; out[j.by[1]]++; }
    }
    return out;
  }
  /* ---------- 存起來的一局：books[b] 是第 b 個人的本子，w 題目，p 每一棒：{ d: 1 } 有圖、{ t 猜的字, ok 猜對 1 }、{ x: 1 } 沒交 ---------- */
  function record(g, who, ts) {
    if (!g.pages.some(function (b) { return b.some(function (p) { return p && p.d; }); })) return null;
    return { ts: ts, players: who.map(function (w) { return { name: w.name, avatar: w.avatar }; }),
      books: g.pages.map(function (pages, b) {
        var l = []; for (var s = 0; s < g.steps; s++) { var p = pages[s], j; if (p && p.d) l.push({ d: 1 }); else if (p && p.t) { j = judge(g, b, s); l.push({ t: p.t, ok: j && j.ok ? 1 : 0 }); } else l.push({ x: 1 }); }
        return { w: word(g, b), p: l };
      }) };
  }
  /* 雲端拿回來的先檢查，壞的整局不要。每一頁補上：by 誰做的、k 種類、task 他要畫什麼、from 他猜的是第幾棒的圖（-1 沒有圖） */
  function normGame(r) {
    var n = r && Array.isArray(r.players) ? r.players.length : 0, st = steps(n), i, b, s; if (n < MIN || n > MAX || !(r.ts > 0) || !Array.isArray(r.books) || r.books.length !== n) return null;
    var out = { ts: Number(r.ts), players: [], books: [], score: [] };
    for (i = 0; i < n; i++) { var p = r.players[i]; if (!p || !cleanText(p.name)) return null; out.players.push({ name: cleanText(p.name), avatar: String(p.avatar || '') }); out.score.push(0); }
    for (b = 0; b < n; b++) {
      var bk = r.books[b], w = bk && cleanText(bk.w), list = [], pic = -1; if (!w || !Array.isArray(bk.p) || bk.p.length !== st) return null; var task = w;
      for (s = 0; s < st; s++) {
        var x = bk.p[s] || {}, by = playerOf(n, s, b), t = cleanText(x.t);
        if (kind(s) === 'draw') { if (x.d === 1) { list.push({ k: 'd', by: by, task: task }); pic = s; } else list.push({ k: 'x', by: by }); }
        else if (!t) list.push({ k: 'x', by: by });
        else { var ok = pic >= 0 && x.ok === 1 ? 1 : 0; list.push({ k: 't', by: by, t: t, ok: ok, from: pic }); if (ok) { out.score[by]++; out.score[list[pic].by]++; } task = t; }
      }
      out.books.push({ w: w, pages: list });
    }
    return out;
  }
  /* 用名字認人。pts 總分、hits 猜對、tries 猜過、got 自己的圖被猜中、asked 自己的圖被猜過；list 要新的在前（頭像用最新的） */
  function standings(list) {
    var by = Object.create(null), out = [];
    list.forEach(function (g) {
      var seen = Object.create(null), row = g.players.map(function (p) { var r = by[p.name]; if (!r) { r = by[p.name] = { name: p.name, avatar: p.avatar, games: 0, pts: 0, hits: 0, tries: 0, got: 0, asked: 0 }; out.push(r); } return r; });
      row.forEach(function (r, i) { if (!seen[r.name]) { seen[r.name] = 1; r.games++; } r.pts += g.score[i]; });
      g.books.forEach(function (bk) { bk.pages.forEach(function (p) { if (p.k !== 't' || p.from < 0) return; var a = row[bk.pages[p.from].by]; row[p.by].tries++; row[p.by].hits += p.ok; a.asked++; a.got += p.ok; }); });
    });
    out.sort(function (a, b) { return b.pts - a.pts || b.hits / (b.tries || 1) - a.hits / (a.tries || 1) || (a.name < b.name ? -1 : 1); });
    out.forEach(function (r) { r.rank = 1 + out.filter(function (x) { return x.pts > r.pts; }).length; });
    return out;
  }
  /* 翻本：每本第 0 頁是題目，後面一棒一頁 */
  function turn(pos, dir, n) {
    var last = steps(n), b = pos[0], p = pos[1] + dir;
    if (p > last) { b++; p = 0; } else if (p < 0) { b--; p = last; }
    return b < 0 || b >= n ? null : [b, p];
  }
  /* 從題庫抽題：每人 3 個，全場不重複，避開最近玩過的（used 舊的在前、新的在後）。
     沒玩過的不夠時，只回收 used 裡最舊、且還在目前題庫的題目補足，不整池重置，
     免得剛玩過的馬上又出現。題庫本身比需要還小時才重複使用（不會出現 undefined）。 */
  function deal(n, list, used, rng) {
    rng = rng || Math.random; used = used || []; list = list || [];
    var need = n * 3, seen = {}, fresh = [], i, w;
    list.forEach(function (x) { if (!seen[x]) { seen[x] = 1; if (used.indexOf(x) < 0) fresh.push(x); } });
    for (i = 0; i < used.length && fresh.length < need; i++) { w = used[i]; if (seen[w] && fresh.indexOf(w) < 0) fresh.push(w); }
    for (i = 0; i < Math.min(need, fresh.length); i++) { var j = i + Math.floor(rng() * (fresh.length - i)), t = fresh[i]; fresh[i] = fresh[j]; fresh[j] = t; }
    var pool = fresh.slice(0, need);
    while (pool.length && pool.length < need) pool = pool.concat(fresh); // 題庫太小才會走到這裡
    var out = []; for (var k = 0; k < n; k++) out.push(pool.slice(k * 3, k * 3 + 3));
    return out;
  }
  var api = { record: record, normGame: normGame, standings: standings, roll: roll, goodDice: goodDice, MIN: MIN, MAX: MAX, SIZE: SIZE, TEXT: TEXT, COLORS: COLORS, WIDTHS: WIDTHS, ERASE: ERASE, INK_MAX: INK_MAX, TIMES: TIMES, normTime: normTime, steps: steps, kind: kind, bookOf: bookOf, playerOf: playerOf,
    seconds: seconds, enc: enc, dec: dec, thin: thin, pack: pack, inkSize: inkSize, hasInk: hasInk, goodInk: goodInk, cleanText: cleanText, newGame: newGame, done: done, word: word, pick: pick, own: own, submit: submit,
    reopen: reopen, skip: skip, allDone: allDone, advance: advance, prompt: prompt, judge: judge, vote: vote, scores: scores, turn: turn, deal: deal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DrawEngine = api;
})(typeof window !== 'undefined' ? window : this);
